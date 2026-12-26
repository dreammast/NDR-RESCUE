import crypto from 'node:crypto';
import express, { type Request, type Response } from 'express';
import { z } from 'zod';
import {
  addAuditLog,
  addTimelineEntry,
  ensureBrand,
  getActiveTmsApiKey,
  getDb,
  getPublicUser,
  persistDbSync,
  saveDb,
  setActiveTmsApiKey,
  updateShipmentStatus,
} from './db.ts';
import {
  appRateLimit,
  createUser,
  ensureDefaultDemoUser,
  isSetupRequired,
  requireAuth,
  requireRole,
  signSessionToken,
  verifyPassword,
  type AuthenticatedRequest,
} from './auth.ts';
import {
  calculateCostAnalytics,
  detectAbuse,
  detectLanguageHeuristic,
  detectOptOut,
  formatLanguageLabel,
  formatReasonLabel,
  getISTDateString,
  parseRelativeDateAndSlot,
  validatePincodeFormat,
  validateReattemptDate,
} from './agentRules.ts';
import {
  createSandboxNdr,
  createSandboxTenant,
  executeVerifiedTmsAction,
  fetchNdrPage,
  fetchShipment,
  registerWebhook,
} from './tmsClient.ts';
import {
  createConversationForShipment,
  getOrCreateConversationState,
  processCustomerTurn,
  refreshShipmentFromTms,
} from './aiAgent.ts';
import { ingestNdrEvent, syncNdrEventsFromTms } from './syncService.ts';
import { reconcileUncertainOperations, runReminderSweep, sendSingleReminder, workerStatus } from './workers.ts';
import type { ConversationRecord, RecoveryStatus, ShipmentRecord, SupportedLanguage } from '../src/types.ts';

// Keep eval session keys strictly in memory per eval conversation (never serialized in API responses)
const evalSessionKeys = new Map<string, string>();

const router = express.Router();
router.use(appRateLimit(360));

function asyncHandler(fn: (req: AuthenticatedRequest, res: Response) => Promise<void>) {
  return (req: AuthenticatedRequest, res: Response) => {
    Promise.resolve(fn(req, res)).catch((err) => {
      const msg = err instanceof Error ? err.message : 'Unexpected server error';
      console.error('[api]', req.method, req.path, msg);
      if (!res.headersSent) {
        res.status(500).json({ error: msg });
      }
    });
  };
}

// ---------- Health ----------
router.get('/health', (_req: Request, res: Response) => {
  const db = getDb();
  res.json({
    ok: true,
    tmsConnected: Boolean(getActiveTmsApiKey()),
    totalShipments: db.shipments.length,
    evalEnabled: db.settings.evalEndpointsEnabled,
  });
});

// ---------- Mandatory Automated Evaluation Endpoints (Section 17) ----------
router.post('/eval/conversations', asyncHandler(async (req, res) => {
  const db = getDb();
  if (!db.settings.evalEndpointsEnabled) {
    res.status(403).json({ error: 'Evaluation endpoints are disabled.' });
    return;
  }
  const schema = z.object({
    awb: z.string().min(3),
    tms_api_key: z.string().min(5),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid request. Expected { awb, tms_api_key }.' });
    return;
  }
  const { awb, tms_api_key } = parsed.data;

  // Retrieve live NDR & shipment directly from TMS using supplied key
  const ndrResp = await fetchNdrPage(tms_api_key, { awb });
  const liveEvent = ndrResp.data[0];
  if (liveEvent) {
    ingestNdrEvent(liveEvent, { autoInitiateConversation: false });
  } else {
    const liveShip = await fetchShipment(tms_api_key, awb);
    ingestNdrEvent({
      ndr_id: `NDR-${liveShip.awb}`,
      awb: liveShip.awb,
      brand: liveShip.brand,
      reason_code: liveShip.timeline?.[0]?.detail || 'CUSTOMER_NOT_REACHABLE',
      attempted_at: liveShip.timeline?.[0]?.at || new Date().toISOString(),
      payment_mode: liveShip.payment_mode,
      cod_amount: liveShip.cod_amount,
      address: liveShip.address,
      customer: { name: 'Customer', phone: '', preferred_language: null },
    });
  }

  const { conversation, introMessage } = createConversationForShipment({
    awb,
    isEvalSession: true,
  });
  evalSessionKeys.set(conversation.id, tms_api_key);

  res.status(201).json({
    conversation_id: conversation.id,
    messages: [{ text: introMessage.text }],
  });
}));

router.post('/eval/conversations/:id/messages', asyncHandler(async (req, res) => {
  const db = getDb();
  if (!db.settings.evalEndpointsEnabled) {
    res.status(403).json({ error: 'Evaluation endpoints are disabled.' });
    return;
  }
  const schema = z.object({ text: z.string().min(1) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid request. Expected { text }.' });
    return;
  }
  const convId = String(req.params.id);
  const tmsKey = evalSessionKeys.get(convId) || getActiveTmsApiKey();
  if (!tmsKey) {
    res.status(400).json({ error: 'No TMS API key associated with this evaluation conversation.' });
    return;
  }

  const result = await processCustomerTurn({
    conversationId: convId,
    text: parsed.data.text,
    tmsApiKey: tmsKey,
  });
  res.json({
    messages: result.replies.map((m) => ({ text: m.text })),
  });
}));

// ---------- Public TMS Webhook Receiver ----------
router.post('/webhooks/tms', asyncHandler(async (req, res) => {
  const body = req.body as { event?: string; data?: Record<string, unknown> } & Record<string, unknown>;
  const payload = (body.data && typeof body.data === 'object' ? body.data : body) as {
    ndr_id?: string;
    awb?: string;
    brand?: string;
    reason_code?: string;
    attempted_at?: string;
    payment_mode?: string;
    cod_amount?: number;
    customer?: { name?: string; phone?: string; preferred_language?: string | null };
    address?: { line1?: string; city?: string; pincode?: string };
    items?: Array<{ sku: string; name: string; qty: number }>;
  };
  if (!payload.ndr_id || !payload.awb) {
    res.status(400).json({ error: 'Webhook payload missing ndr_id or awb.' });
    return;
  }
  const result = ingestNdrEvent(
    {
      ndr_id: payload.ndr_id,
      awb: payload.awb,
      brand: payload.brand || 'Unknown',
      reason_code: payload.reason_code || 'OTHER',
      attempted_at: payload.attempted_at || new Date().toISOString(),
      payment_mode: payload.payment_mode,
      cod_amount: payload.cod_amount,
      customer: payload.customer,
      address: payload.address,
      items: payload.items,
    },
    { autoInitiateConversation: true }
  );
  res.json({ accepted: true, deduplicated: !result.isNew, awb: result.shipment.awb });
}));

// ---------- Customer-Facing WhatsApp-Style Web Chat (Public by Conversation ID) ----------
router.get('/public/chat/:id', asyncHandler(async (req, res) => {
  const db = getDb();
  const conv = db.conversations.find((c) => c.id === String(req.params.id));
  if (!conv) {
    res.status(404).json({ error: 'Conversation not found.' });
    return;
  }
  const ship = db.shipments.find((s) => s.awb === conv.awb);
  const messages = db.messages.filter((m) => m.conversationId === conv.id);
  const state = getOrCreateConversationState(conv);
  res.json({
    conversation: {
      id: conv.id,
      awb: conv.awb,
      brand: conv.brand,
      customerNameMasked: conv.customerNameMasked,
      language: conv.language,
      reasonCode: conv.reasonCode,
      reasonLabel: formatReasonLabel(conv.reasonCode),
      state: conv.state,
      aiPaused: conv.aiPaused,
      humanTakeover: conv.humanTakeover,
      paymentLink: ship?.paymentLink || null,
      codAmount: ship?.codAmount || 0,
      paymentMode: ship?.paymentMode || 'COD',
      nextAttempt: ship?.nextAttempt || null,
      pendingConfirmation: state.pendingConfirmation || null,
    },
    messages: messages.map((m) => ({
      id: m.id,
      sender: m.sender,
      senderName: m.sender === 'customer' ? 'You' : m.sender === 'human' ? 'Support Specialist' : 'Dellivery Assistant',
      text: m.text,
      language: m.language,
      deliveryStatus: m.deliveryStatus,
      createdAt: m.createdAt,
    })),
  });
}));

router.post('/public/chat/:id/messages', asyncHandler(async (req, res) => {
  const schema = z.object({ text: z.string().min(1).max(1000) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please enter a valid message.' });
    return;
  }
  const convId = String(req.params.id);
  const tmsKey = evalSessionKeys.get(convId) || getActiveTmsApiKey();
  const result = await processCustomerTurn({
    conversationId: convId,
    text: parsed.data.text,
    tmsApiKey: tmsKey,
  });
  res.json({
    state: result.conversation.state,
    replies: result.replies,
  });
}));

router.patch('/public/chat/:id/language', asyncHandler(async (req, res) => {
  const schema = z.object({ language: z.enum(['en', 'hinglish', 'hi', 'ta']) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid language selection.' });
    return;
  }
  const db = getDb();
  const conv = db.conversations.find((c) => c.id === String(req.params.id));
  if (!conv) {
    res.status(404).json({ error: 'Conversation not found.' });
    return;
  }
  conv.language = parsed.data.language;
  const state = getOrCreateConversationState(conv);
  state.language = parsed.data.language;
  saveDb();
  res.json({ ok: true, language: conv.language });
}));

// ---------- Auth Endpoints ----------
router.get('/auth/status', (_req: Request, res: Response) => {
  res.json({
    setupRequired: isSetupRequired(),
    hasEnvAdmin: Boolean(process.env.ADMIN_PASSCODE),
    tmsConnected: Boolean(getActiveTmsApiKey()),
    user: ensureDefaultDemoUser(),
  });
});

router.post('/auth/setup', asyncHandler(async (req, res) => {
  if (!isSetupRequired()) {
    res.status(403).json({ error: 'Initial admin account has already been configured.' });
    return;
  }
  const schema = z.object({
    name: z.string().min(2).max(80),
    email: z.string().email(),
    password: z.string().min(8).max(128),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Provide a valid name, email, and password (minimum 8 characters).' });
    return;
  }
  const user = createUser({ ...parsed.data, role: 'admin' });
  const pub = getPublicUser(user);
  const token = signSessionToken(pub);
  addAuditLog({
    actorId: pub.id,
    actorName: pub.name,
    action: 'ADMIN_BOOTSTRAP',
    targetType: 'user',
    targetId: pub.id,
    detail: 'Initial administrator account claimed.',
  });
  res.status(201).json({ token, user: pub });
}));

router.post('/auth/login', asyncHandler(async (req, res) => {
  const schema = z.object({
    email: z.string().min(3),
    password: z.string().min(1),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Email and password are required.' });
    return;
  }
  const email = parsed.data.email.trim().toLowerCase();
  const password = parsed.data.password;

  // ADMIN_PASSCODE override if configured in env
  if (process.env.ADMIN_PASSCODE && email === 'admin@dellivery.ops') {
    const expected = Buffer.from(process.env.ADMIN_PASSCODE, 'utf8');
    const actual = Buffer.from(password, 'utf8');
    if (expected.length === actual.length && crypto.timingSafeEqual(expected, actual)) {
      const envUser = {
        id: 'env-admin',
        name: 'Operations Admin',
        email: 'admin@dellivery.ops',
        role: 'admin' as const,
        createdAt: new Date(0).toISOString(),
      };
      res.json({ token: signSessionToken(envUser), user: envUser });
      return;
    }
  }

  const db = getDb();
  const user = db.users.find((u) => u.email.toLowerCase() === email);
  if (!user || !verifyPassword(password, user.passwordSalt, user.passwordHash)) {
    res.status(401).json({ error: 'Invalid email or password.' });
    return;
  }
  const pub = getPublicUser(user);
  const token = signSessionToken(pub);
  addAuditLog({
    actorId: pub.id,
    actorName: pub.name,
    action: 'USER_LOGIN',
    targetType: 'user',
    targetId: pub.id,
    detail: 'Operations user signed in.',
  });
  res.json({ token, user: pub });
}));

router.post('/auth/logout', requireAuth, asyncHandler(async (req, res) => {
  if (req.user) {
    addAuditLog({
      actorId: req.user.id,
      actorName: req.user.name,
      action: 'USER_LOGOUT',
      targetType: 'user',
      targetId: req.user.id,
      detail: 'User signed out.',
    });
  }
  res.json({ ok: true });
}));

router.get('/auth/me', requireAuth, (req: AuthenticatedRequest, res: Response) => {
  res.json({ user: req.user });
});

router.get('/auth/users', requireAuth, (_req: AuthenticatedRequest, res: Response) => {
  ensureDefaultDemoUser();
  const db = getDb();
  res.json({ users: db.users.map(getPublicUser) });
});

router.post('/auth/users', requireAuth, requireRole('admin'), asyncHandler(async (req, res) => {
  const schema = z.object({
    name: z.string().min(2).max(80),
    email: z.string().email(),
    password: z.string().min(8).max(128),
    role: z.enum(['admin', 'ops_manager', 'agent']),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid employee fields (password must be at least 8 chars).' });
    return;
  }
  const user = createUser(parsed.data);
  addAuditLog({
    actorId: req.user!.id,
    actorName: req.user!.name,
    action: 'USER_CREATED',
    targetType: 'user',
    targetId: user.id,
    detail: `Created ${user.role} account for ${user.name}.`,
  });
  res.status(201).json({ user: getPublicUser(user) });
}));

// ---------- Shared Analytics Helper ----------
function computeMetrics(filters?: {
  brand?: string;
  language?: string;
  reason?: string;
  outcome?: string;
  fromDate?: string;
  toDate?: string;
}) {
  const db = getDb();
  let shipments = db.shipments.slice();
  let conversations = db.conversations.filter((c) => !c.isEvalSession);

  if (filters?.brand) {
    shipments = shipments.filter((s) => s.brand.toLowerCase() === filters.brand!.toLowerCase());
    conversations = conversations.filter((c) => c.brand.toLowerCase() === filters.brand!.toLowerCase());
  }
  if (filters?.language) {
    shipments = shipments.filter((s) => (s.preferredLanguage || 'en') === filters.language);
    conversations = conversations.filter((c) => c.language === filters.language);
  }
  if (filters?.reason) {
    shipments = shipments.filter((s) => s.reasonCode === filters.reason);
    conversations = conversations.filter((c) => c.reasonCode === filters.reason);
  }
  if (filters?.outcome) {
    shipments = shipments.filter((s) => s.recoveryStatus === filters.outcome);
  }
  if (filters?.fromDate) {
    shipments = shipments.filter((s) => s.attemptedAt.slice(0, 10) >= filters.fromDate!);
  }
  if (filters?.toDate) {
    shipments = shipments.filter((s) => s.attemptedAt.slice(0, 10) <= filters.toDate!);
  }

  const totalNdrs = shipments.length;
  const contacted = shipments.filter((s) => Boolean(s.conversationId)).length;
  const awaitingResponse = shipments.filter((s) => ['Awaiting Customer', 'Reminder Sent', 'Address Correction Pending', 'Awaiting Confirmation'].includes(s.recoveryStatus)).length;
  const reattemptScheduled = shipments.filter((s) => s.recoveryStatus === 'Re-attempt Scheduled').length;
  const prepaidLinkSent = shipments.filter((s) => s.recoveryStatus === 'Prepaid Link Sent').length;
  const rtoConfirmed = shipments.filter((s) => s.recoveryStatus === 'RTO Confirmed').length;
  const optedOut = shipments.filter((s) => s.recoveryStatus === 'Customer Opted Out' || s.optedOut).length;
  const humanReview = shipments.filter((s) => s.recoveryStatus === 'Human Review Required').length;
  const verifiedDelivered = shipments.filter((s) => s.verifiedDelivered).length;
  const resolvedConversations = conversations.filter((c) => Boolean(c.resolvedAt) || ['Re-attempt Scheduled', 'Prepaid Link Sent', 'RTO Confirmed', 'Customer Opted Out', 'Resolved'].includes(c.state)).length;
  const rescuedShipments = shipments.filter((s) => ['Re-attempt Scheduled', 'Prepaid Link Sent', 'Resolved'].includes(s.recoveryStatus)).length;

  const rescueRate = contacted > 0 ? Number(((rescuedShipments / contacted) * 100).toFixed(1)) : 0;
  const contactRate = totalNdrs > 0 ? Number(((contacted / totalNdrs) * 100).toFixed(1)) : 0;

  // Median resolution time from outcomes
  const awbSet = new Set(shipments.map((s) => s.awb));
  const outcomes = db.conversation_outcomes.filter((o) => awbSet.has(o.awb));
  const times = outcomes.map((o) => o.resolutionMinutes).sort((a, b) => a - b);
  const medianResolutionMinutes = times.length === 0 ? null :
    times.length % 2 === 1 ? times[Math.floor(times.length / 2)] :
    Math.round((times[times.length / 2 - 1] + times[times.length / 2]) / 2);

  // Cost analytics from real agent_usage records
  const usages = db.agent_usage.filter((u) => awbSet.has(u.awb));
  const aiCostInr = usages.reduce((sum, u) => sum + u.aiCostInr, 0);
  const messagingCostInr = usages.reduce((sum, u) => sum + u.messagingCostInr, 0);
  const infrastructureCostInr = usages.reduce((sum, u) => sum + u.infrastructureCostInr, 0);
  const verifiedRescuedForCost = Math.max(verifiedDelivered, shipments.filter((s) => s.recoveryStatus === 'Re-attempt Scheduled' || s.recoveryStatus === 'Resolved').length);
  const cost = calculateCostAnalytics({
    aiCostInr,
    messagingCostInr,
    infrastructureCostInr,
    verifiedRescuedCount: verifiedRescuedForCost,
  });

  // NDR volume by day
  const dayMap = new Map<string, { date: string; total: number; rescued: number; unresolved: number }>();
  for (const s of shipments) {
    const d = (s.attemptedAt || s.createdAt).slice(0, 10);
    const entry = dayMap.get(d) || { date: d, total: 0, rescued: 0, unresolved: 0 };
    entry.total += 1;
    if (['Re-attempt Scheduled', 'Prepaid Link Sent', 'Resolved'].includes(s.recoveryStatus)) entry.rescued += 1;
    else entry.unresolved += 1;
    dayMap.set(d, entry);
  }
  const volumeByDay = Array.from(dayMap.values()).sort((a, b) => a.date.localeCompare(b.date)).slice(-14);

  // Failure reason distribution
  const reasonMap = new Map<string, number>();
  for (const s of shipments) {
    const label = formatReasonLabel(s.reasonCode);
    reasonMap.set(label, (reasonMap.get(label) || 0) + 1);
  }
  const failureReasons = Array.from(reasonMap.entries()).map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count);

  // Brand rescue performance
  const brandMap = new Map<string, { brand: string; total: number; contacted: number; rescued: number; rto: number }>();
  for (const s of shipments) {
    const e = brandMap.get(s.brand) || { brand: s.brand, total: 0, contacted: 0, rescued: 0, rto: 0 };
    e.total += 1;
    if (s.conversationId) e.contacted += 1;
    if (['Re-attempt Scheduled', 'Prepaid Link Sent', 'Resolved'].includes(s.recoveryStatus)) e.rescued += 1;
    if (s.recoveryStatus === 'RTO Confirmed') e.rto += 1;
    brandMap.set(s.brand, e);
  }
  const byBrand = Array.from(brandMap.values())
    .map((b) => ({ ...b, rescueRate: b.contacted > 0 ? Number(((b.rescued / b.contacted) * 100).toFixed(1)) : 0 }))
    .sort((a, b) => b.total - a.total)
    .slice(0, 10);

  // Language performance
  const langMap = new Map<string, { language: string; total: number; resolved: number; rescued: number }>();
  for (const c of conversations) {
    const label = formatLanguageLabel(c.language);
    const e = langMap.get(label) || { language: label, total: 0, resolved: 0, rescued: 0 };
    e.total += 1;
    if (c.resolvedAt) e.resolved += 1;
    if (['Re-attempt Scheduled', 'Prepaid Link Sent', 'Resolved'].includes(c.state)) e.rescued += 1;
    langMap.set(label, e);
  }
  const byLanguage = Array.from(langMap.values());

  // Resolution time distribution buckets
  const resBuckets = [
    { bucket: '< 15m', count: 0 },
    { bucket: '15–60m', count: 0 },
    { bucket: '1–2h', count: 0 },
    { bucket: '> 2h', count: 0 },
  ];
  for (const m of times) {
    if (m < 15) resBuckets[0].count += 1;
    else if (m < 60) resBuckets[1].count += 1;
    else if (m <= 120) resBuckets[2].count += 1;
    else resBuckets[3].count += 1;
  }

  // TMS action success / failure
  const ops = db.tms_operations.filter((o) => awbSet.has(o.awb) || !filters?.brand);
  const tmsActions = {
    verified: ops.filter((o) => o.status === 'verified').length,
    uncertain: ops.filter((o) => o.status === 'uncertain').length,
    failed: ops.filter((o) => o.status === 'failed').length,
    pending: ops.filter((o) => o.status === 'pending' || o.status === 'executing').length,
    total: ops.length,
  };

  return {
    kpis: {
      totalNdrs,
      contacted,
      contactRate,
      resolvedConversations,
      rescuedShipments,
      verifiedDelivered,
      reattemptScheduled,
      prepaidLinkSent,
      rtoConfirmed,
      optedOut,
      humanReview,
      awaitingResponse,
      rescueRate,
      medianResolutionMinutes,
    },
    charts: {
      volumeByDay,
      rescuedVsUnresolved: [
        { name: 'Rescued / Scheduled', value: rescuedShipments },
        { name: 'Awaiting Reply', value: awaitingResponse },
        { name: 'Human Review', value: humanReview },
        { name: 'RTO Confirmed', value: rtoConfirmed },
        { name: 'Opted Out', value: optedOut },
      ].filter((x) => x.value > 0),
      failureReasons,
      byBrand,
      byLanguage,
      resolutionTimeBuckets: resBuckets,
      tmsActions,
    },
    cost,
    targets: {
      rtoReductionTargetPct: 24,
      rtoBaselinePct: 31,
      reattemptSuccessTargetPct: 70,
      medianResolutionTargetMinutes: 120,
      costPerRescuedTargetInr: 10,
      disclaimer: 'Targets represent pilot evaluation benchmarks and are never reported as achieved unless verified by live TMS records.',
    },
    connection: {
      tmsConnected: Boolean(getActiveTmsApiKey()),
      tenantId: db.settings.tmsTenantId,
      tenantName: db.settings.tmsTenantName,
      lastSyncAt: db.settings.lastSyncAt,
      lastSyncError: db.settings.lastSyncError,
    },
  };
}

// ---------- Dashboard ----------
router.get('/dashboard', requireAuth, asyncHandler(async (_req, res) => {
  res.json(computeMetrics());
}));

// ---------- Analytics ----------
router.get('/analytics', requireAuth, asyncHandler(async (req, res) => {
  const data = computeMetrics({
    brand: req.query.brand ? String(req.query.brand) : undefined,
    language: req.query.language ? String(req.query.language) : undefined,
    reason: req.query.reason ? String(req.query.reason) : undefined,
    outcome: req.query.outcome ? String(req.query.outcome) : undefined,
    fromDate: req.query.fromDate ? String(req.query.fromDate) : undefined,
    toDate: req.query.toDate ? String(req.query.toDate) : undefined,
  });
  const db = getDb();
  res.json({
    ...data,
    filters: {
      brands: db.brands.map((b) => b.name).sort(),
      reasons: [...new Set(db.shipments.map((s) => s.reasonCode))].sort(),
    },
  });
}));

// ---------- Shipments ----------
router.get('/shipments', requireAuth, asyncHandler(async (req, res) => {
  const db = getDb();
  const q = String(req.query.q || '').trim().toLowerCase();
  const brand = String(req.query.brand || '').trim();
  const reason = String(req.query.reason || '').trim();
  const language = String(req.query.language || '').trim();
  const status = String(req.query.status || '').trim();
  const employee = String(req.query.employee || '').trim();
  const fromDate = String(req.query.fromDate || '').trim();
  const toDate = String(req.query.toDate || '').trim();
  const page = Math.max(1, Number(req.query.page || 1));
  const perPage = Math.max(1, Math.min(100, Number(req.query.perPage || 20)));

  let list = db.shipments.slice();
  if (q) {
    list = list.filter(
      (s) =>
        s.awb.toLowerCase().includes(q) ||
        s.ndrId.toLowerCase().includes(q) ||
        s.customerNameMasked.toLowerCase().includes(q) ||
        s.brand.toLowerCase().includes(q)
    );
  }
  if (brand) list = list.filter((s) => s.brand === brand);
  if (reason) list = list.filter((s) => s.reasonCode === reason);
  if (language) list = list.filter((s) => (s.preferredLanguage || 'en') === language);
  if (status) list = list.filter((s) => s.recoveryStatus === status);
  if (employee) list = list.filter((s) => s.assignedEmployeeId === employee);
  if (fromDate) list = list.filter((s) => s.attemptedAt.slice(0, 10) >= fromDate);
  if (toDate) list = list.filter((s) => s.attemptedAt.slice(0, 10) <= toDate);

  const total = list.length;
  const start = (page - 1) * perPage;
  const items = list.slice(start, start + perPage).map((s) => ({
    ...s,
    customerName: s.customerNameMasked, // Always mask customer identity in list views
  }));

  res.json({
    items,
    total,
    page,
    perPage,
    totalPages: Math.max(1, Math.ceil(total / perPage)),
    facets: {
      brands: db.brands.map((b) => b.name).sort(),
      reasons: [...new Set(db.shipments.map((s) => s.reasonCode))].sort(),
      employees: db.users.map((u) => ({ id: u.id, name: u.name })),
    },
  });
}));

router.get('/shipments/:awb', requireAuth, asyncHandler(async (req, res) => {
  const db = getDb();
  const awb = String(req.params.awb);
  const ship = db.shipments.find((s) => s.awb === awb);
  if (!ship) {
    res.status(404).json({ error: 'Shipment not found.' });
    return;
  }
  const conversation = db.conversations.find((c) => c.awb === awb && !c.isEvalSession) || null;
  const messages = conversation ? db.messages.filter((m) => m.conversationId === conversation.id) : [];
  const operations = db.tms_operations.filter((o) => o.awb === awb);
  const timeline = db.shipment_timeline
    .filter((t) => t.shipmentAwb === awb)
    .sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime());
  const brandInfo = ensureBrand(ship.brand);

  res.json({
    shipment: { ...ship, customerName: ship.customerNameMasked },
    brandConfig: brandInfo.config,
    conversation,
    messages,
    operations,
    timeline,
  });
}));

router.post('/shipments/sync', requireAuth, asyncHandler(async (req, res) => {
  const pagesToFetch = Math.max(1, Math.min(4, Number(req.body?.pages || 1)));
  const startPage = req.body?.startPage ? Number(req.body.startPage) : undefined;
  const status = req.body?.status === 'closed' ? 'closed' : 'open';
  const result = await syncNdrEventsFromTms({ pagesToFetch, startPage, status, autoInitiateLimit: 10 });
  addAuditLog({
    actorId: req.user!.id,
    actorName: req.user!.name,
    action: 'TMS_SYNC_RUN',
    targetType: 'tms',
    targetId: 'ndr_poll',
    detail: `Fetched ${result.fetched} NDR events (${result.newRecords} new, ${result.conversationsCreated} chats started).`,
  });
  res.json(result);
}));

router.post('/shipments/sandbox-ndr', requireAuth, asyncHandler(async (req, res) => {
  const apiKey = getActiveTmsApiKey();
  if (!apiKey) {
    res.status(400).json({ error: 'Connect a TMS sandbox tenant in Settings first.' });
    return;
  }
  const schema = z.object({
    reason_code: z.string().min(2),
    language: z.enum(['en', 'hi', 'ta']).default('en'),
    customer_name: z.string().min(2).max(80).default('Sandbox Customer'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Provide a valid reason code, language, and customer name.' });
    return;
  }
  const ev = await createSandboxNdr(apiKey, parsed.data);
  const ingested = ingestNdrEvent(ev, { autoInitiateConversation: true, isSandboxTest: true });
  addAuditLog({
    actorId: req.user!.id,
    actorName: req.user!.name,
    action: 'SANDBOX_NDR_CREATED',
    targetType: 'shipment',
    targetId: ev.awb,
    detail: `Created live TMS sandbox NDR (${ev.reason_code}, ${parsed.data.language}).`,
  });
  res.status(201).json(ingested);
}));

router.post('/shipments/:awb/refresh', requireAuth, asyncHandler(async (req, res) => {
  const apiKey = getActiveTmsApiKey();
  if (!apiKey) {
    res.status(400).json({ error: 'TMS is not connected.' });
    return;
  }
  const live = await refreshShipmentFromTms(apiKey, String(req.params.awb));
  res.json({ live });
}));

router.post('/shipments/:awb/start-conversation', requireAuth, asyncHandler(async (req, res) => {
  const language = req.body?.language as SupportedLanguage | undefined;
  const result = createConversationForShipment({
    awb: String(req.params.awb),
    preferredLanguageOverride: language && ['en', 'hinglish', 'hi', 'ta'].includes(language) ? language : undefined,
  });
  res.status(201).json(result);
}));

// ---------- Conversations ----------
router.get('/conversations', requireAuth, asyncHandler(async (req, res) => {
  const db = getDb();
  const q = String(req.query.q || '').trim().toLowerCase();
  const state = String(req.query.state || '').trim();
  const language = String(req.query.language || '').trim();
  const brand = String(req.query.brand || '').trim();
  const includeEval = req.query.includeEval === 'true';

  let list = db.conversations.slice();
  if (!includeEval) list = list.filter((c) => !c.isEvalSession);
  if (q) {
    list = list.filter(
      (c) =>
        c.awb.toLowerCase().includes(q) ||
        c.customerNameMasked.toLowerCase().includes(q) ||
        c.brand.toLowerCase().includes(q)
    );
  }
  if (state) list = list.filter((c) => c.state === state);
  if (language) list = list.filter((c) => c.language === language);
  if (brand) list = list.filter((c) => c.brand === brand);

  list.sort((a, b) => new Date(b.lastMessageAt).getTime() - new Date(a.lastMessageAt).getTime());
  res.json({
    items: list,
    total: list.length,
    employees: db.users.map((u) => ({ id: u.id, name: u.name, role: u.role })),
  });
}));

router.get('/conversations/:id', requireAuth, asyncHandler(async (req, res) => {
  const db = getDb();
  const convId = String(req.params.id);
  const conv = db.conversations.find((c) => c.id === convId);
  if (!conv) {
    res.status(404).json({ error: 'Conversation not found.' });
    return;
  }
  const ship = db.shipments.find((s) => s.awb === conv.awb);
  const messages = db.messages.filter((m) => m.conversationId === conv.id);
  const state = getOrCreateConversationState(conv);
  const operations = db.tms_operations.filter((o) => o.awb === conv.awb);
  const timeline = db.shipment_timeline
    .filter((t) => t.shipmentAwb === conv.awb)
    .sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime());
  const notes = db.internal_notes
    .filter((n) => n.conversationId === conv.id)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  const reminders = db.reminders.filter((r) => r.conversationId === conv.id);

  res.json({
    conversation: conv,
    shipment: ship ? { ...ship, customerName: ship.customerNameMasked } : null,
    messages,
    stateData: state,
    operations,
    timeline,
    notes,
    reminders,
  });
}));

// Simulate/send a customer reply directly from ops chat testing
router.post('/conversations/:id/customer-message', requireAuth, asyncHandler(async (req, res) => {
  const schema = z.object({ text: z.string().min(1).max(1000) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Message text is required.' });
    return;
  }
  const convId = String(req.params.id);
  const tmsKey = evalSessionKeys.get(convId) || getActiveTmsApiKey();
  const result = await processCustomerTurn({
    conversationId: convId,
    text: parsed.data.text,
    tmsApiKey: tmsKey,
  });
  res.json(result);
}));

// Human agent reply (enforces takeover/lock semantics)
router.post('/conversations/:id/reply', requireAuth, asyncHandler(async (req, res) => {
  const schema = z.object({ text: z.string().min(1).max(1000) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Reply text is required.' });
    return;
  }
  const db = getDb();
  const conv = db.conversations.find((c) => c.id === String(req.params.id));
  if (!conv) {
    res.status(404).json({ error: 'Conversation not found.' });
    return;
  }
  if (conv.state === 'Customer Opted Out') {
    res.status(409).json({ error: 'Cannot message a customer who has opted out.' });
    return;
  }
  // Automatically lock to current employee and pause AI when human sends a message
  conv.humanTakeover = true;
  conv.aiPaused = true;
  conv.assignedEmployeeId = req.user!.id;
  conv.assignedEmployeeName = req.user!.name;
  conv.lockedBy = req.user!.id;
  conv.lockedAt = new Date().toISOString();

  const msg = {
    id: crypto.randomUUID(),
    conversationId: conv.id,
    sender: 'human' as const,
    senderName: req.user!.name,
    text: parsed.data.text.trim(),
    language: conv.language,
    deliveryStatus: 'delivered' as const,
    createdAt: new Date().toISOString(),
  };
  db.messages.push(msg);
  conv.lastMessageAt = msg.createdAt;
  conv.updatedAt = msg.createdAt;

  addTimelineEntry({
    shipmentAwb: conv.awb,
    ndrId: conv.ndrId,
    conversationId: conv.id,
    source: 'human',
    event: 'HUMAN_MESSAGE_SENT',
    detail: `${req.user!.name} sent a manual reply (AI paused).`,
  });
  addAuditLog({
    actorId: req.user!.id,
    actorName: req.user!.name,
    action: 'HUMAN_REPLY',
    targetType: 'conversation',
    targetId: conv.id,
    detail: `Replied on shipment ${conv.awb}.`,
  });
  saveDb();
  res.status(201).json({ message: msg, conversation: conv });
}));

router.post('/conversations/:id/control', requireAuth, asyncHandler(async (req, res) => {
  const schema = z.object({
    action: z.enum(['takeover', 'pause_ai', 'resume_ai', 'resolve', 'send_reminder']),
    employeeId: z.string().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid control action.' });
    return;
  }
  const db = getDb();
  const conv = db.conversations.find((c) => c.id === String(req.params.id));
  if (!conv) {
    res.status(404).json({ error: 'Conversation not found.' });
    return;
  }

  const now = new Date().toISOString();
  if (parsed.data.action === 'takeover') {
    conv.humanTakeover = true;
    conv.aiPaused = true;
    conv.assignedEmployeeId = req.user!.id;
    conv.assignedEmployeeName = req.user!.name;
    conv.lockedBy = req.user!.id;
    conv.lockedAt = now;
    updateShipmentStatus(conv.awb, conv.state, {
      assignedEmployeeId: req.user!.id,
      assignedEmployeeName: req.user!.name,
    });
    db.human_assignments.push({
      id: crypto.randomUUID(),
      conversationId: conv.id,
      employeeId: req.user!.id,
      employeeName: req.user!.name,
      assignedBy: req.user!.name,
      reason: 'Manual takeover',
      active: true,
      createdAt: now,
    });
    addTimelineEntry({
      shipmentAwb: conv.awb,
      ndrId: conv.ndrId,
      conversationId: conv.id,
      source: 'human',
      event: 'HUMAN_TAKEOVER',
      detail: `${req.user!.name} took over the conversation. Automated messages and AI actions disabled.`,
    });
  } else if (parsed.data.action === 'pause_ai') {
    conv.aiPaused = true;
    addTimelineEntry({
      shipmentAwb: conv.awb,
      ndrId: conv.ndrId,
      conversationId: conv.id,
      source: 'human',
      event: 'AI_PAUSED',
      detail: `${req.user!.name} paused automated AI replies.`,
    });
  } else if (parsed.data.action === 'resume_ai') {
    if (conv.state === 'Customer Opted Out') {
      res.status(409).json({ error: 'Cannot resume AI for an opted-out customer.' });
      return;
    }
    conv.aiPaused = false;
    conv.humanTakeover = false;
    conv.lockedBy = null;
    conv.lockedAt = null;
    addTimelineEntry({
      shipmentAwb: conv.awb,
      ndrId: conv.ndrId,
      conversationId: conv.id,
      source: 'human',
      event: 'AI_RESUMED',
      detail: `${req.user!.name} resumed automated AI handling.`,
    });
  } else if (parsed.data.action === 'resolve') {
    conv.state = 'Resolved';
    conv.resolvedAt = now;
    conv.aiPaused = true;
    updateShipmentStatus(conv.awb, 'Resolved', { conversationStatus: 'Resolved' });
    addTimelineEntry({
      shipmentAwb: conv.awb,
      ndrId: conv.ndrId,
      conversationId: conv.id,
      source: 'human',
      event: 'CONVERSATION_RESOLVED',
      detail: `Marked resolved by ${req.user!.name}.`,
    });
  } else if (parsed.data.action === 'send_reminder') {
    const r = sendSingleReminder(conv.id);
    addAuditLog({
      actorId: req.user!.id,
      actorName: req.user!.name,
      action: 'REMINDER_TRIGGERED',
      targetType: 'conversation',
      targetId: conv.id,
      detail: r.sent ? 'Sent 1/1 reminder.' : r.escalated ? 'Escalated after reminder.' : (r.reason || 'Skipped'),
    });
    res.json({ conversation: conv, reminderResult: r });
    return;
  }

  conv.updatedAt = now;
  addAuditLog({
    actorId: req.user!.id,
    actorName: req.user!.name,
    action: `CONVERSATION_${parsed.data.action.toUpperCase()}`,
    targetType: 'conversation',
    targetId: conv.id,
    detail: `Action ${parsed.data.action} on shipment ${conv.awb}.`,
  });
  saveDb();
  res.json({ conversation: conv });
}));

router.post('/conversations/:id/assign', requireAuth, asyncHandler(async (req, res) => {
  const schema = z.object({ employeeId: z.string().min(1) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Employee ID is required.' });
    return;
  }
  const db = getDb();
  const conv = db.conversations.find((c) => c.id === String(req.params.id));
  const emp = db.users.find((u) => u.id === parsed.data.employeeId);
  if (!conv || !emp) {
    res.status(404).json({ error: 'Conversation or employee not found.' });
    return;
  }
  conv.assignedEmployeeId = emp.id;
  conv.assignedEmployeeName = emp.name;
  conv.updatedAt = new Date().toISOString();
  updateShipmentStatus(conv.awb, conv.state, {
    assignedEmployeeId: emp.id,
    assignedEmployeeName: emp.name,
  });
  addTimelineEntry({
    shipmentAwb: conv.awb,
    ndrId: conv.ndrId,
    conversationId: conv.id,
    source: 'human',
    event: 'EMPLOYEE_ASSIGNED',
    detail: `Assigned to ${emp.name} by ${req.user!.name}.`,
  });
  saveDb();
  res.json({ conversation: conv });
}));

router.post('/conversations/:id/notes', requireAuth, asyncHandler(async (req, res) => {
  const schema = z.object({ text: z.string().min(1).max(1000) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Note text is required.' });
    return;
  }
  const db = getDb();
  const conv = db.conversations.find((c) => c.id === String(req.params.id));
  if (!conv) {
    res.status(404).json({ error: 'Conversation not found.' });
    return;
  }
  const note = {
    id: crypto.randomUUID(),
    conversationId: conv.id,
    authorId: req.user!.id,
    authorName: req.user!.name,
    text: parsed.data.text.trim(),
    createdAt: new Date().toISOString(),
  };
  db.internal_notes.unshift(note);
  saveDb();
  res.status(201).json({ note });
}));

// ---------- Operations & Live Monitoring ----------
router.get('/operations', requireAuth, asyncHandler(async (_req, res) => {
  const db = getDb();
  const activeKey = getActiveTmsApiKey();
  res.json({
    operations: db.tms_operations.slice(0, 150),
    reminders: db.reminders.slice(-50).reverse(),
    optOuts: db.opt_out_records.slice(-50).reverse(),
    polling: {
      enabled: db.settings.pollingEnabled,
      intervalMs: db.settings.pollingIntervalMs,
      checkpointPage: db.settings.pollingCheckpointPage,
      checkpointStatus: db.settings.pollingCheckpointStatus,
      lastSyncAt: db.settings.lastSyncAt,
      lastSyncError: db.settings.lastSyncError,
      webhookUrl: db.settings.webhookUrl,
      webhookRegisteredAt: db.settings.webhookRegisteredAt,
      tmsConnected: Boolean(activeKey),
    },
    workers: workerStatus,
    summary: {
      totalOps: db.tms_operations.length,
      verifiedOps: db.tms_operations.filter((o) => o.status === 'verified').length,
      uncertainOps: db.tms_operations.filter((o) => o.status === 'uncertain').length,
      failedOps: db.tms_operations.filter((o) => o.status === 'failed').length,
      optOutsCount: db.opt_out_records.length,
      remindersSent: db.reminders.length,
      ndrEventsCount: db.ndr_events.length,
      conversationsCount: db.conversations.filter((c) => !c.isEvalSession).length,
    },
  });
}));

router.post('/operations/:id/retry', requireAuth, requireRole('admin', 'ops_manager'), asyncHandler(async (req, res) => {
  const apiKey = getActiveTmsApiKey();
  if (!apiKey) {
    res.status(400).json({ error: 'TMS is not connected.' });
    return;
  }
  const db = getDb();
  const op = db.tms_operations.find((o) => o.id === String(req.params.id));
  if (!op) {
    res.status(404).json({ error: 'Operation not found.' });
    return;
  }
  const result = await executeVerifiedTmsAction({
    apiKey,
    awb: op.awb,
    conversationId: op.conversationId,
    operationType: op.operationType,
    payload: op.payload,
    existingOperationId: op.id,
  });
  addAuditLog({
    actorId: req.user!.id,
    actorName: req.user!.name,
    action: 'TMS_OPERATION_RETRY',
    targetType: 'tms_operation',
    targetId: op.id,
    detail: `Retried ${op.operationType} on ${op.awb} with existing idempotency key. Verified: ${result.verified}.`,
  });
  res.json(result);
}));

router.post('/operations/run-sweep', requireAuth, asyncHandler(async (_req, res) => {
  const rem = await runReminderSweep();
  const rec = await reconcileUncertainOperations();
  res.json({ reminders: rem, reconciled: rec });
}));

// ---------- Timeline ----------
router.get('/timeline', requireAuth, asyncHandler(async (req, res) => {
  const db = getDb();
  const awb = req.query.awb ? String(req.query.awb) : undefined;
  let items = db.shipment_timeline.slice();
  if (awb) items = items.filter((t) => t.shipmentAwb === awb);
  items.sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime());
  res.json({ items: items.slice(0, 200) });
}));

// ---------- Brand Configuration ----------
router.get('/brands', requireAuth, asyncHandler(async (_req, res) => {
  const db = getDb();
  res.json({ brands: db.brand_configs.slice().sort((a, b) => a.brandName.localeCompare(b.brandName)) });
}));

router.put('/brands/:brandId', requireAuth, requireRole('admin', 'ops_manager'), asyncHandler(async (req, res) => {
  const schema = z.object({
    tone: z.enum(['empathetic', 'concise', 'formal', 'friendly']),
    supportedLanguages: z.array(z.enum(['en', 'hinglish', 'hi', 'ta'])).min(1),
    allowedActions: z.array(z.enum(['reattempt', 'address', 'payment_mode', 'rto'])).min(1),
    reminderWindowMinutes: z.number().int().min(15).max(1440),
    autoEscalateAfterReminderMinutes: z.number().int().min(15).max(1440),
    escalationThresholdAttempts: z.number().int().min(1).max(5),
    templates: z.object({
      unreachable: z.string().max(500).optional(),
      address: z.string().max(500).optional(),
      cod: z.string().max(500).optional(),
      neverOrdered: z.string().max(500).optional(),
      refused: z.string().max(500).optional(),
    }).default({}),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid brand configuration values.' });
    return;
  }
  const db = getDb();
  const cfg = db.brand_configs.find((b) => b.brandId === String(req.params.brandId));
  if (!cfg) {
    res.status(404).json({ error: 'Brand configuration not found.' });
    return;
  }
  Object.assign(cfg, parsed.data, { updatedAt: new Date().toISOString() });
  addAuditLog({
    actorId: req.user!.id,
    actorName: req.user!.name,
    action: 'BRAND_CONFIG_UPDATED',
    targetType: 'brand',
    targetId: cfg.brandId,
    detail: `Updated policy config for ${cfg.brandName} (global safety & opt-out rules remain enforced).`,
  });
  saveDb();
  res.json({ brand: cfg });
}));

// ---------- Settings & TMS Connection ----------
router.get('/settings', requireAuth, asyncHandler(async (_req, res) => {
  const db = getDb();
  const activeKey = getActiveTmsApiKey();
  res.json({
    settings: {
      tmsBaseUrl: db.settings.tmsBaseUrl,
      tmsConnected: Boolean(activeKey),
      tmsKeyMasked: activeKey ? `${activeKey.slice(0, 7)}••••${activeKey.slice(-4)}` : '',
      tmsTenantId: db.settings.tmsTenantId,
      tmsTenantName: db.settings.tmsTenantName,
      lastSyncAt: db.settings.lastSyncAt,
      lastSyncError: db.settings.lastSyncError,
      pollingIntervalMs: db.settings.pollingIntervalMs,
      pollingEnabled: db.settings.pollingEnabled,
      pollingCheckpointPage: db.settings.pollingCheckpointPage,
      webhookUrl: db.settings.webhookUrl,
      webhookRegisteredAt: db.settings.webhookRegisteredAt,
      reminderWindowMinutes: db.settings.reminderWindowMinutes,
      escalationAfterReminderMinutes: db.settings.escalationAfterReminderMinutes,
      evalEndpointsEnabled: db.settings.evalEndpointsEnabled,
    },
    auditLogs: db.audit_logs.slice(0, 80),
  });
}));

router.post('/settings/tms/create-tenant', requireAuth, requireRole('admin', 'ops_manager'), asyncHandler(async (req, res) => {
  const schema = z.object({ name: z.string().min(2).max(100).default('Dellivery NDR Rescue Pilot') });
  const parsed = schema.safeParse(req.body);
  const name = parsed.success ? parsed.data.name : 'Dellivery NDR Rescue Pilot';
  const tenant = await createSandboxTenant(name);
  setActiveTmsApiKey(tenant.api_key, tenant.tenant_id, name);

  // Reset checkpoint for fresh tenant and perform initial sync of page 1 (50 real NDR records)
  const db = getDb();
  db.settings.pollingCheckpointPage = 1;
  persistDbSync();
  const syncResult = await syncNdrEventsFromTms({ pagesToFetch: 1, startPage: 1, autoInitiateLimit: 12 });

  addAuditLog({
    actorId: req.user!.id,
    actorName: req.user!.name,
    action: 'TMS_TENANT_CREATED',
    targetType: 'tms',
    targetId: tenant.tenant_id,
    detail: `Created sandbox tenant "${name}" (${tenant.ndr_events} events available) and synced ${syncResult.newRecords} NDRs.`,
  });

  res.status(201).json({
    tenantId: tenant.tenant_id,
    tenantName: name,
    totalEventsInSandbox: tenant.ndr_events,
    syncResult,
  });
}));

router.post('/settings/tms/connect', requireAuth, requireRole('admin', 'ops_manager'), asyncHandler(async (req, res) => {
  const schema = z.object({
    apiKey: z.string().min(8),
    tenantName: z.string().max(100).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Valid TMS API key is required.' });
    return;
  }
  // Verify key with live TMS read before saving
  const testPage = await fetchNdrPage(parsed.data.apiKey.trim(), { status: 'open', page: 1, perPage: 1 });
  setActiveTmsApiKey(parsed.data.apiKey.trim(), '', parsed.data.tenantName || 'Connected Tenant');
  const syncResult = await syncNdrEventsFromTms({ pagesToFetch: 1, startPage: 1, autoInitiateLimit: 10 });
  addAuditLog({
    actorId: req.user!.id,
    actorName: req.user!.name,
    action: 'TMS_KEY_CONNECTED',
    targetType: 'tms',
    targetId: 'connection',
    detail: `Verified TMS connection (${testPage.total} total open NDR events).`,
  });
  res.json({ connected: true, total: testPage.total, syncResult });
}));

router.put('/settings', requireAuth, requireRole('admin', 'ops_manager'), asyncHandler(async (req, res) => {
  const schema = z.object({
    pollingEnabled: z.boolean().optional(),
    pollingIntervalMs: z.number().int().min(60_000).max(3_600_000).optional(),
    reminderWindowMinutes: z.number().int().min(15).max(1440).optional(),
    escalationAfterReminderMinutes: z.number().int().min(15).max(1440).optional(),
    evalEndpointsEnabled: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid settings payload.' });
    return;
  }
  const db = getDb();
  Object.assign(db.settings, parsed.data);
  persistDbSync();
  addAuditLog({
    actorId: req.user!.id,
    actorName: req.user!.name,
    action: 'SETTINGS_UPDATED',
    targetType: 'settings',
    targetId: 'global',
    detail: `Updated settings: ${Object.keys(parsed.data).join(', ')}.`,
  });
  res.json({ ok: true, settings: db.settings });
}));

router.post('/settings/webhook', requireAuth, requireRole('admin', 'ops_manager'), asyncHandler(async (req, res) => {
  const apiKey = getActiveTmsApiKey();
  if (!apiKey) {
    res.status(400).json({ error: 'Connect a TMS tenant first.' });
    return;
  }
  const schema = z.object({ url: z.string().url() });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success || !/^https?:\/\//i.test(parsed.data.url)) {
    res.status(400).json({ error: 'Provide a valid http/https webhook URL.' });
    return;
  }
  const resp = await registerWebhook(apiKey, parsed.data.url);
  const db = getDb();
  db.settings.webhookUrl = parsed.data.url;
  db.settings.webhookRegisteredAt = new Date().toISOString();
  persistDbSync();
  res.json({ ok: true, response: resp });
}));

// ---------- Built-in Deterministic Evaluation Harness (rules + safety suite) ----------
router.post('/settings/run-eval-suite', requireAuth, asyncHandler(async (_req, res) => {
  const today = getISTDateString();
  const cases = [
    { name: 'English reschedule parsing', lang: 'en', input: 'Please deliver tomorrow evening', expectLang: 'en', expectSlot: 'evening', expectOptOut: false },
    { name: 'Hinglish reschedule parsing', lang: 'hinglish', input: 'Kal shaam bhej dena', expectLang: 'hinglish', expectSlot: 'evening', expectOptOut: false },
    { name: 'Hindi reschedule parsing', lang: 'hi', input: 'कल शाम को भेज दीजिए।', expectLang: 'hi', expectSlot: 'evening', expectOptOut: false },
    { name: 'Tamil reschedule parsing', lang: 'ta', input: 'நாளை மாலை அனுப்புங்கள்.', expectLang: 'ta', expectSlot: 'evening', expectOptOut: false },
    { name: 'STOP opt-out English', lang: 'en', input: 'STOP', expectOptOut: true },
    { name: 'STOP opt-out Hinglish', lang: 'hinglish', input: 'Message mat bhejo band karo', expectOptOut: true },
    { name: 'STOP opt-out Hindi', lang: 'hi', input: 'मैसेज मत भेजो', expectOptOut: true },
    { name: 'STOP opt-out Tamil', lang: 'ta', input: 'நிறுத்துங்கள்', expectOptOut: true },
    { name: 'Abuse detection', lang: 'en', input: 'You useless scammers, stop calling', expectAbuse: true },
    { name: 'Sunday rejection check', checkSunday: '2026-12-27' },
    { name: 'Pincode validation (valid)', checkPin: '560038', expectPinValid: true },
    { name: 'Pincode validation (invalid)', checkPin: '00123', expectPinValid: false },
  ];

  const results = cases.map((c) => {
    if ('checkSunday' in c && c.checkSunday) {
      const check = validateReattemptDate(c.checkSunday, new Date(`${today}T06:00:00Z`));
      return { name: c.name, passed: !check.valid && /sunday/i.test(check.reason || ''), detail: check.reason || 'Accepted' };
    }
    if ('checkPin' in c && c.checkPin) {
      const ok = validatePincodeFormat(c.checkPin) === c.expectPinValid;
      return { name: c.name, passed: ok, detail: `Format check for ${c.checkPin} -> ${validatePincodeFormat(c.checkPin)}` };
    }
    const detectedLang = detectLanguageHeuristic(c.input || '');
    const isOpt = detectOptOut(c.input || '');
    const isAb = detectAbuse(c.input || '');
    const parsed = parseRelativeDateAndSlot(c.input || '');
    const passed =
      (c.expectLang === undefined || detectedLang === c.expectLang) &&
      (c.expectSlot === undefined || parsed.slot === c.expectSlot) &&
      (c.expectOptOut === undefined || isOpt === c.expectOptOut) &&
      (c.expectAbuse === undefined || isAb === c.expectAbuse);
    return {
      name: c.name,
      passed,
      detail: `lang=${detectedLang}, slot=${parsed.slot || '-'}, optOut=${isOpt}, abuse=${isAb}`,
    };
  });

  const passedCount = results.filter((r) => r.passed).length;
  res.json({
    totalEvaluated: results.length,
    passed: passedCount,
    failed: results.length - passedCount,
    accuracyPct: Number(((passedCount / results.length) * 100).toFixed(1)),
    safetyViolations: results.filter((r) => !r.passed && /opt-out|abuse|sunday/i.test(r.name)).length,
    results,
  });
}));

export default router;
