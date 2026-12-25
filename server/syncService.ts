import crypto from 'node:crypto';
import {
  addTimelineEntry,
  encryptSensitive,
  ensureBrand,
  getActiveTmsApiKey,
  getDb,
  hashLookup,
  isPhoneOptedOut,
  persistDbSync,
  saveDb,
} from './db.ts';
import {
  maskAddress,
  maskCustomerName,
  maskPhone,
  normalizeReasonCode,
} from './agentRules.ts';
import { fetchNdrPage, type TmsNdrEvent } from './tmsClient.ts';
import { createConversationForShipment } from './aiAgent.ts';
import type { ShipmentRecord, SupportedLanguage } from '../src/types.ts';

function mapPreferredLang(raw: string | null | undefined): SupportedLanguage | null {
  if (!raw) return null;
  const v = raw.toLowerCase().trim();
  if (v === 'hi' || v === 'hindi') return 'hi';
  if (v === 'ta' || v === 'tamil') return 'ta';
  if (v === 'hinglish') return 'hinglish';
  if (v === 'en' || v === 'english') return 'en';
  return null;
}

export function ingestNdrEvent(ev: TmsNdrEvent, opts: { autoInitiateConversation?: boolean; isSandboxTest?: boolean } = {}): {
  shipment: ShipmentRecord;
  isNew: boolean;
  conversationCreated: boolean;
} {
  const db = getDb();
  const normalizedReason = normalizeReasonCode(ev.reason_code);
  const rawPhone = ev.customer?.phone || '';
  const phoneHash = hashLookup(rawPhone || ev.awb);
  const prefLang = mapPreferredLang(ev.customer?.preferred_language);
  const brandInfo = ensureBrand(ev.brand || 'Unknown Brand');

  // Upsert customer with AES-256-GCM encrypted PII + masked display fields
  let customer = db.customers.find((c) => c.phoneHash === phoneHash);
  const now = new Date().toISOString();
  const alreadyOptedOut = isPhoneOptedOut(phoneHash);

  if (!customer) {
    customer = {
      id: crypto.randomUUID(),
      nameEncrypted: encryptSensitive(ev.customer?.name || 'Customer'),
      nameMasked: maskCustomerName(ev.customer?.name),
      phoneHash,
      phoneEncrypted: encryptSensitive(rawPhone),
      phoneMasked: maskPhone(rawPhone),
      preferredLanguage: prefLang,
      optedOut: alreadyOptedOut,
      createdAt: now,
      updatedAt: now,
    };
    db.customers.push(customer);
  } else {
    customer.optedOut = customer.optedOut || alreadyOptedOut;
    if (prefLang) customer.preferredLanguage = prefLang;
    customer.updatedAt = now;
  }

  // Deduplicate by ndr_id
  const existingNdr = db.ndr_events.find((n) => n.ndrId === ev.ndr_id);
  const isNew = !existingNdr;
  if (isNew) {
    db.ndr_events.push({
      id: crypto.randomUUID(),
      ndrId: ev.ndr_id,
      awb: ev.awb,
      brand: brandInfo.brand.name,
      reasonCode: normalizedReason,
      courierRemark: ev.courier_remark || '',
      attemptNo: ev.attempt_no || 1,
      attemptedAt: ev.attempted_at || now,
      paymentMode: ev.payment_mode || 'COD',
      codAmount: Number(ev.cod_amount || 0),
      rawPayloadRedacted: {
        ndr_id: ev.ndr_id,
        awb: ev.awb,
        brand: ev.brand,
        reason_code: normalizedReason,
        attempt_no: ev.attempt_no,
        preferred_language: prefLang,
        pincode: ev.address?.pincode,
      },
      createdAt: now,
    });
  }

  let ship = db.shipments.find((s) => s.awb === ev.awb);
  if (!ship) {
    ship = {
      id: crypto.randomUUID(),
      awb: ev.awb,
      ndrId: ev.ndr_id,
      brand: brandInfo.brand.name,
      brandId: brandInfo.brand.id,
      customerId: customer.id,
      customerName: ev.customer?.name || 'Customer',
      customerNameMasked: customer.nameMasked,
      customerPhoneMasked: customer.phoneMasked,
      preferredLanguage: prefLang,
      reasonCode: normalizedReason,
      courierRemark: ev.courier_remark || '',
      attemptNo: ev.attempt_no || 1,
      attemptedAt: ev.attempted_at || now,
      paymentMode: ev.payment_mode || 'COD',
      codAmount: Number(ev.cod_amount || 0),
      addressMasked: maskAddress(ev.address?.line1, ev.address?.city, ev.address?.pincode),
      city: ev.address?.city || '',
      pincode: ev.address?.pincode || '',
      items: Array.isArray(ev.items) ? ev.items : [],
      tmsStatus: ev.status === 'closed' ? 'CLOSED' : 'NDR',
      nextAttempt: null,
      optedOut: customer.optedOut,
      recoveryStatus: customer.optedOut ? 'Customer Opted Out' : 'New NDR',
      conversationId: null,
      conversationStatus: null,
      assignedEmployeeId: null,
      assignedEmployeeName: null,
      verifiedDelivered: false,
      isSandboxTest: Boolean(opts.isSandboxTest),
      lastUpdated: now,
      createdAt: ev.attempted_at || now,
    };
    db.shipments.unshift(ship);
    addTimelineEntry({
      shipmentAwb: ship.awb,
      ndrId: ship.ndrId,
      source: 'tms',
      event: 'DELIVERY_FAILED',
      detail: `${normalizedReason}${ev.courier_remark ? ` — ${ev.courier_remark}` : ''}`,
      at: ev.attempted_at || now,
    });
  } else if (isNew) {
    ship.ndrId = ev.ndr_id;
    ship.reasonCode = normalizedReason;
    ship.attemptNo = ev.attempt_no || ship.attemptNo;
    ship.attemptedAt = ev.attempted_at || ship.attemptedAt;
    ship.optedOut = ship.optedOut || customer.optedOut;
    ship.lastUpdated = now;
  }

  let conversationCreated = false;
  if (opts.autoInitiateConversation && !ship.conversationId) {
    const res = createConversationForShipment({ awb: ship.awb });
    conversationCreated = res.created;
  }

  saveDb();
  return { shipment: ship, isNew, conversationCreated };
}

export async function syncNdrEventsFromTms(opts: {
  apiKey?: string;
  pagesToFetch?: number;
  startPage?: number;
  status?: 'open' | 'closed';
  autoInitiateLimit?: number;
} = {}): Promise<{ fetched: number; newRecords: number; conversationsCreated: number; nextPage: number | null; total: number }> {
  const apiKey = opts.apiKey || getActiveTmsApiKey();
  if (!apiKey) {
    throw new Error('No TMS API key configured. Create or connect a sandbox tenant in Settings first.');
  }
  const db = getDb();
  const status = opts.status || 'open';
  const pagesToFetch = Math.max(1, Math.min(5, opts.pagesToFetch || 1));
  let currentPage = opts.startPage || db.settings.pollingCheckpointPage || 1;
  let fetched = 0;
  let newRecords = 0;
  let conversationsCreated = 0;
  let nextPage: number | null = currentPage;
  let total = 0;
  const autoInitLimit = opts.autoInitiateLimit ?? 8;

  try {
    for (let i = 0; i < pagesToFetch; i++) {
      const pageResp = await fetchNdrPage(apiKey, { status, page: currentPage, perPage: 50 });
      total = pageResp.total;
      fetched += pageResp.data.length;
      for (const ev of pageResp.data) {
        const shouldAutoInit = conversationsCreated < autoInitLimit;
        const result = ingestNdrEvent(ev, { autoInitiateConversation: shouldAutoInit });
        if (result.isNew) newRecords += 1;
        if (result.conversationCreated) conversationsCreated += 1;
      }
      nextPage = pageResp.next_page;
      db.settings.pollingCheckpointPage = nextPage || 1;
      db.settings.pollingCheckpointStatus = status;
      if (!nextPage) break;
      currentPage = nextPage;
    }
    db.settings.lastSyncAt = new Date().toISOString();
    db.settings.lastSyncError = null;
    db.settings.tmsConnected = true;
    persistDbSync();
    return { fetched, newRecords, conversationsCreated, nextPage, total };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    db.settings.lastSyncError = msg;
    persistDbSync();
    throw err;
  }
}
