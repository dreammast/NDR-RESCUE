import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import type {
  AuthUser,
  AuditLogEntry,
  BrandConfigRecord,
  ConversationMessage,
  ConversationRecord,
  ConversationStateData,
  InternalNote,
  RecoveryStatus,
  ShipmentRecord,
  SupportedLanguage,
  TimelineEntry,
  TmsOperation,
  UserRole,
} from '../src/types.ts';

export interface StoredUser extends AuthUser {
  passwordHash: string;
  passwordSalt: string;
}

export interface StoredBrand {
  id: string;
  name: string;
  createdAt: string;
}

export interface StoredCustomer {
  id: string;
  nameEncrypted: string;
  nameMasked: string;
  phoneHash: string;
  phoneEncrypted: string;
  phoneMasked: string;
  preferredLanguage: SupportedLanguage | null;
  optedOut: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface StoredNdrEvent {
  id: string;
  ndrId: string;
  awb: string;
  brand: string;
  reasonCode: string;
  courierRemark: string;
  attemptNo: number;
  attemptedAt: string;
  paymentMode: string;
  codAmount: number;
  rawPayloadRedacted: Record<string, unknown>;
  createdAt: string;
}

export interface StoredReminder {
  id: string;
  conversationId: string;
  awb: string;
  reminderNumber: number;
  status: 'sent' | 'escalated_no_reply';
  sentAt: string;
  escalatedAt?: string | null;
}

export interface StoredOptOut {
  id: string;
  phoneHash: string;
  awb: string;
  conversationId?: string | null;
  reason: string;
  tmsSynced: boolean;
  createdAt: string;
}

export interface StoredAgentUsage {
  id: string;
  conversationId: string;
  awb: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  aiCostInr: number;
  messagingCostInr: number;
  infrastructureCostInr: number;
  createdAt: string;
}

export interface StoredHumanAssignment {
  id: string;
  conversationId: string;
  employeeId: string;
  employeeName: string;
  assignedBy: string;
  reason: string;
  active: boolean;
  createdAt: string;
}

export interface StoredOutcome {
  id: string;
  conversationId: string;
  awb: string;
  outcome: 'reattempt_scheduled' | 'prepaid_link_sent' | 'address_updated' | 'rto_confirmed' | 'opted_out' | 'human_escalated' | 'abuse_closed' | 'delivered_verified';
  verifiedByTms: boolean;
  resolutionMinutes: number;
  language: SupportedLanguage;
  brand: string;
  reasonCode: string;
  createdAt: string;
}

export interface StoredSettings {
  tmsBaseUrl: string;
  tmsApiKeyEncrypted: string;
  tmsTenantId: string;
  tmsTenantName: string;
  tmsConnected: boolean;
  lastSyncAt: string | null;
  lastSyncError: string | null;
  pollingIntervalMs: number;
  pollingEnabled: boolean;
  pollingCheckpointPage: number;
  pollingCheckpointStatus: 'open' | 'closed';
  webhookUrl: string | null;
  webhookRegisteredAt: string | null;
  reminderWindowMinutes: number;
  escalationAfterReminderMinutes: number;
  evalEndpointsEnabled: boolean;
}

export interface DatabaseSchema {
  users: StoredUser[];
  roles: Array<{ id: UserRole; label: string; permissions: string[] }>;
  brands: StoredBrand[];
  brand_configs: BrandConfigRecord[];
  customers: StoredCustomer[];
  shipments: ShipmentRecord[];
  ndr_events: StoredNdrEvent[];
  conversations: ConversationRecord[];
  messages: ConversationMessage[];
  conversation_states: ConversationStateData[];
  conversation_outcomes: StoredOutcome[];
  tms_operations: TmsOperation[];
  shipment_timeline: TimelineEntry[];
  reminders: StoredReminder[];
  opt_out_records: StoredOptOut[];
  human_assignments: StoredHumanAssignment[];
  internal_notes: InternalNote[];
  agent_usage: StoredAgentUsage[];
  audit_logs: AuditLogEntry[];
  settings: StoredSettings;
}

const IS_SERVERLESS = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);
const DATA_DIR = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : IS_SERVERLESS
    ? path.join(os.tmpdir(), 'dellivery-ndr-data')
    : path.resolve(process.cwd(), 'data');
const DB_FILE = path.join(DATA_DIR, 'dellivery-ndr-db.json');

// Server-only symmetric key for encrypting sensitive stored PII fields (ephemeral fallback if env unset)
const ENCRYPTION_KEY = (() => {
  const fromEnv = process.env.PII_ENCRYPTION_KEY;
  if (fromEnv && fromEnv.length >= 16) {
    return crypto.createHash('sha256').update(fromEnv).digest();
  }
  const keyFile = path.join(DATA_DIR, 'pii-key.hex');
  const legacyKeyFile = path.join(DATA_DIR, '.pii-key');
  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    if (fs.existsSync(keyFile)) {
      return Buffer.from(fs.readFileSync(keyFile, 'utf8').trim(), 'hex');
    }
    if (fs.existsSync(legacyKeyFile)) {
      const legacyHex = fs.readFileSync(legacyKeyFile, 'utf8').trim();
      if (legacyHex.length === 64) {
        fs.writeFileSync(keyFile, legacyHex, { mode: 0o600 });
        return Buffer.from(legacyHex, 'hex');
      }
    }
    const generated = crypto.randomBytes(32);
    fs.writeFileSync(keyFile, generated.toString('hex'), { mode: 0o600 });
    return generated;
  } catch (err) {
    console.warn('[db] Using ephemeral in-memory encryption key:', err instanceof Error ? err.message : 'unknown');
    return crypto.randomBytes(32);
  }
})();

export function encryptSensitive(plain: string): string {
  if (!plain) return '';
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', ENCRYPTION_KEY, iv);
  const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptSensitive(cipherText: string): string {
  if (!cipherText || !cipherText.includes(':')) return '';
  try {
    const [ivHex, tagHex, encHex] = cipherText.split(':');
    const decipher = crypto.createDecipheriv('aes-256-gcm', ENCRYPTION_KEY, Buffer.from(ivHex, 'hex'));
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    const dec = Buffer.concat([decipher.update(Buffer.from(encHex, 'hex')), decipher.final()]);
    return dec.toString('utf8');
  } catch {
    return '';
  }
}

export function hashLookup(value: string): string {
  return crypto.createHmac('sha256', ENCRYPTION_KEY).update(String(value).replace(/\D/g, '')).digest('hex');
}

function createInitialDb(): DatabaseSchema {
  return {
    users: [],
    roles: [
      { id: 'admin', label: 'Administrator', permissions: ['*'] },
      { id: 'ops_manager', label: 'Operations Manager', permissions: ['shipments:read', 'conversations:manage', 'analytics:read', 'brands:write', 'operations:retry'] },
      { id: 'agent', label: 'Support Agent', permissions: ['shipments:read', 'conversations:manage'] },
    ],
    brands: [],
    brand_configs: [],
    customers: [],
    shipments: [],
    ndr_events: [],
    conversations: [],
    messages: [],
    conversation_states: [],
    conversation_outcomes: [],
    tms_operations: [],
    shipment_timeline: [],
    reminders: [],
    opt_out_records: [],
    human_assignments: [],
    internal_notes: [],
    agent_usage: [],
    audit_logs: [],
    settings: {
      tmsBaseUrl: process.env.TMS_BASE_URL || 'https://d2fx6o52qv8n2b.cloudfront.net',
      tmsApiKeyEncrypted: process.env.TMS_API_KEY ? encryptSensitive(process.env.TMS_API_KEY) : '',
      tmsTenantId: '',
      tmsTenantName: '',
      tmsConnected: Boolean(process.env.TMS_API_KEY),
      lastSyncAt: null,
      lastSyncError: null,
      pollingIntervalMs: Number(process.env.NDR_POLL_INTERVAL_MS || 120000),
      pollingEnabled: true,
      pollingCheckpointPage: 1,
      pollingCheckpointStatus: 'open',
      webhookUrl: null,
      webhookRegisteredAt: null,
      reminderWindowMinutes: 60,
      escalationAfterReminderMinutes: 60,
      evalEndpointsEnabled: process.env.ENABLE_EVAL_ENDPOINTS !== 'false',
    },
  };
}

let memoryDb: DatabaseSchema | null = null;
let flushTimer: ReturnType<typeof setTimeout> | null = null;

function ensureDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

export function getDb(): DatabaseSchema {
  if (memoryDb) return memoryDb;
  ensureDir();
  if (fs.existsSync(DB_FILE)) {
    try {
      const raw = fs.readFileSync(DB_FILE, 'utf8');
      const parsed = JSON.parse(raw) as Partial<DatabaseSchema>;
      memoryDb = {
        ...createInitialDb(),
        ...parsed,
        settings: {
          ...createInitialDb().settings,
          ...(parsed.settings || {}),
        },
      };
      return memoryDb;
    } catch {
      memoryDb = createInitialDb();
      return memoryDb;
    }
  }
  memoryDb = createInitialDb();
  persistDbSync();
  return memoryDb;
}

export function persistDbSync(): void {
  if (!memoryDb) return;
  try {
    ensureDir();
    const tmpFile = `${DB_FILE}.${process.pid}.tmp`;
    fs.writeFileSync(tmpFile, JSON.stringify(memoryDb, null, 2), { mode: 0o600 });
    fs.renameSync(tmpFile, DB_FILE);
  } catch (err) {
    console.warn('[db] failed to persist database:', err instanceof Error ? err.message : 'unknown');
  }
}

export function saveDb(): void {
  if (IS_SERVERLESS) {
    persistDbSync();
    return;
  }
  if (flushTimer) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    persistDbSync();
  }, 40);
}

let warnedKeyMismatch = false;

export function getActiveTmsApiKey(): string {
  const db = getDb();
  if (db.settings.tmsApiKeyEncrypted) {
    const decrypted = decryptSensitive(db.settings.tmsApiKeyEncrypted);
    if (decrypted) return decrypted;
    if (!warnedKeyMismatch) {
      warnedKeyMismatch = true;
      console.warn('[db] Stored TMS API key could not be decrypted with current encryption key (re-connect key in Settings or set TMS_API_KEY env var).');
    }
  }
  return process.env.TMS_API_KEY || '';
}

export function setActiveTmsApiKey(key: string, tenantId?: string, tenantName?: string): void {
  const db = getDb();
  db.settings.tmsApiKeyEncrypted = key ? encryptSensitive(key) : '';
  if (tenantId !== undefined) db.settings.tmsTenantId = tenantId;
  if (tenantName !== undefined) db.settings.tmsTenantName = tenantName;
  db.settings.tmsConnected = Boolean(key);
  persistDbSync();
}

export function addTimelineEntry(entry: Omit<TimelineEntry, 'id' | 'at'> & { at?: string }): TimelineEntry {
  const db = getDb();
  const record: TimelineEntry = {
    id: crypto.randomUUID(),
    at: entry.at || new Date().toISOString(),
    shipmentAwb: entry.shipmentAwb,
    ndrId: entry.ndrId ?? null,
    conversationId: entry.conversationId ?? null,
    source: entry.source,
    event: entry.event,
    detail: entry.detail,
  };
  db.shipment_timeline.push(record);
  saveDb();
  return record;
}

export function addAuditLog(entry: Omit<AuditLogEntry, 'id' | 'at'>): AuditLogEntry {
  const db = getDb();
  const record: AuditLogEntry = {
    id: crypto.randomUUID(),
    at: new Date().toISOString(),
    ...entry,
  };
  db.audit_logs.unshift(record);
  if (db.audit_logs.length > 500) db.audit_logs.length = 500;
  saveDb();
  return record;
}

export function ensureBrand(brandName: string): { brand: StoredBrand; config: BrandConfigRecord } {
  const db = getDb();
  const trimmed = (brandName || 'Unknown Brand').trim();
  let brand = db.brands.find((b) => b.name.toLowerCase() === trimmed.toLowerCase());
  if (!brand) {
    brand = { id: crypto.randomUUID(), name: trimmed, createdAt: new Date().toISOString() };
    db.brands.push(brand);
  }
  let config = db.brand_configs.find((c) => c.brandId === brand!.id);
  if (!config) {
    config = {
      id: crypto.randomUUID(),
      brandId: brand.id,
      brandName: brand.name,
      tone: 'empathetic',
      supportedLanguages: ['en', 'hinglish', 'hi', 'ta'],
      allowedActions: ['reattempt', 'address', 'payment_mode', 'rto'],
      reminderWindowMinutes: db.settings.reminderWindowMinutes || 60,
      autoEscalateAfterReminderMinutes: db.settings.escalationAfterReminderMinutes || 60,
      templates: {},
      escalationThresholdAttempts: 2,
      updatedAt: new Date().toISOString(),
    };
    db.brand_configs.push(config);
  }
  return { brand, config };
}

export function isPhoneOptedOut(phoneHash: string): boolean {
  const db = getDb();
  return db.opt_out_records.some((r) => r.phoneHash === phoneHash);
}

export function updateShipmentStatus(awb: string, status: RecoveryStatus, extra?: Partial<ShipmentRecord>): ShipmentRecord | null {
  const db = getDb();
  const ship = db.shipments.find((s) => s.awb === awb);
  if (!ship) return null;
  ship.recoveryStatus = status;
  if (extra) Object.assign(ship, extra);
  ship.lastUpdated = new Date().toISOString();
  saveDb();
  return ship;
}

export function getPublicUser(user: StoredUser): AuthUser {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    createdAt: user.createdAt,
  };
}
