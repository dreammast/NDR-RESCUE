import crypto from 'node:crypto';
import { addTimelineEntry, getDb, saveDb } from './db.ts';
import type { TmsOperation } from '../src/types.ts';

export interface TmsNdrEvent {
  ndr_id: string;
  awb: string;
  brand: string;
  reason_code: string;
  courier_remark?: string;
  attempt_no?: number;
  attempted_at: string;
  payment_mode?: string;
  cod_amount?: number;
  customer?: {
    name?: string;
    phone?: string;
    preferred_language?: string | null;
  };
  address?: {
    line1?: string;
    landmark?: string;
    city?: string;
    pincode?: string;
  };
  items?: Array<{ sku: string; name: string; qty: number }>;
  status?: string;
}

export interface TmsNdrPageResponse {
  data: TmsNdrEvent[];
  page: number;
  per_page: number;
  total: number;
  next_page: number | null;
}

export interface TmsShipmentResponse {
  awb: string;
  brand: string;
  status: string;
  payment_mode: string;
  payment_link?: string | null;
  cod_amount: number;
  address: {
    line1: string;
    landmark?: string;
    city: string;
    pincode: string;
  };
  next_attempt?: { date: string; slot: string } | null;
  opted_out: boolean;
  timeline?: Array<{ at: string; event: string; detail: string }>;
}

export interface TmsPincodeResponse {
  pincode: string;
  valid: boolean;
  serviceable: boolean;
}

// Per-API-key rate limiter enforcing <= 30 requests/minute (spacing + sliding window)
const keyRequestTimestamps = new Map<string, number[]>();
const keyQueue = new Map<string, Promise<void>>();

const MAX_REQ_PER_MIN = 28; // safety buffer below 30/min limit
const WINDOW_MS = 60_000;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function acquireRateLimitSlot(apiKey: string): Promise<void> {
  const keyHash = crypto.createHash('sha256').update(apiKey || 'anon').digest('hex').slice(0, 16);
  const prev = keyQueue.get(keyHash) || Promise.resolve();
  let release!: () => void;
  const next = new Promise<void>((res) => { release = res; });
  keyQueue.set(keyHash, prev.then(() => next));

  await prev;
  try {
    const now = Date.now();
    const list = (keyRequestTimestamps.get(keyHash) || []).filter((ts) => now - ts < WINDOW_MS);
    if (list.length >= MAX_REQ_PER_MIN) {
      const oldest = list[0];
      const waitMs = Math.max(250, WINDOW_MS - (now - oldest) + 120);
      await sleep(waitMs);
    }
    const updatedNow = Date.now();
    const cleaned = (keyRequestTimestamps.get(keyHash) || []).filter((ts) => updatedNow - ts < WINDOW_MS);
    cleaned.push(updatedNow);
    keyRequestTimestamps.set(keyHash, cleaned);
  } finally {
    release();
  }
}

export function getTmsBaseUrl(): string {
  const db = getDb();
  const base = db.settings.tmsBaseUrl || process.env.TMS_BASE_URL || 'https://d2fx6o52qv8n2b.cloudfront.net';
  return base.replace(/\/+$/, '');
}

export class TmsHttpError extends Error {
  status: number;
  body: string;
  uncertain: boolean;

  constructor(message: string, status: number, body = '', uncertain = false) {
    super(message);
    this.status = status;
    this.body = body;
    this.uncertain = uncertain;
  }
}

export interface RequestOptions {
  method?: 'GET' | 'POST';
  apiKey?: string;
  body?: Record<string, unknown>;
  idempotencyKey?: string;
  maxRetries?: number;
  timeoutMs?: number;
  skipRateLimit?: boolean;
}

export async function tmsRequest<T>(path: string, opts: RequestOptions = {}): Promise<{ status: number; data: T }> {
  const method = opts.method || 'GET';
  const maxRetries = opts.maxRetries ?? 4;
  const timeoutMs = opts.timeoutMs ?? 12_000;
  const baseUrl = getTmsBaseUrl();
  const url = `${baseUrl}${path.startsWith('/') ? path : `/${path}`}`;

  let lastErr: Error | null = null;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (opts.apiKey && !opts.skipRateLimit) {
      await acquireRateLimitSlot(opts.apiKey);
    }

    const headers: Record<string, string> = {
      Accept: 'application/json',
    };
    if (opts.apiKey) headers.Authorization = `Bearer ${opts.apiKey}`;
    if (method === 'POST') headers['Content-Type'] = 'application/json';
    if (opts.idempotencyKey) headers['Idempotency-Key'] = opts.idempotencyKey;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetch(url, {
        method,
        headers,
        body: method === 'POST' ? JSON.stringify(opts.body ?? {}) : undefined,
        signal: controller.signal,
      });
      clearTimeout(timer);

      if (response.status === 429) {
        const retryAfterHeader = response.headers.get('Retry-After');
        const waitSec = retryAfterHeader ? Number(retryAfterHeader) : 2;
        const waitMs = (Number.isFinite(waitSec) && waitSec > 0 ? waitSec * 1000 : 2000) + Math.floor(Math.random() * 400);
        if (attempt < maxRetries) {
          await sleep(Math.min(waitMs, 15_000));
          continue;
        }
        const txt = await response.text();
        throw new TmsHttpError(`TMS rate limit exceeded (429)`, 429, txt, false);
      }

      if (response.status >= 500) {
        const txt = await response.text();
        if (attempt < maxRetries) {
          const backoff = Math.min(8000, 350 * Math.pow(2, attempt)) + Math.floor(Math.random() * 250);
          await sleep(backoff);
          continue;
        }
        throw new TmsHttpError(`TMS server error (${response.status})`, response.status, txt, method === 'POST');
      }

      const rawText = await response.text();
      let parsed: unknown = {};
      try {
        parsed = rawText ? JSON.parse(rawText) : {};
      } catch {
        parsed = { raw: rawText };
      }

      if (!response.ok) {
        const errMsg = typeof parsed === 'object' && parsed !== null && 'error' in parsed
          ? JSON.stringify((parsed as { error: unknown }).error)
          : rawText.slice(0, 200);
        throw new TmsHttpError(`TMS request failed (${response.status}): ${errMsg}`, response.status, rawText, false);
      }

      return { status: response.status, data: parsed as T };
    } catch (err) {
      clearTimeout(timer);
      if (err instanceof TmsHttpError && !err.uncertain && err.status < 500 && err.status !== 429) {
        throw err;
      }
      lastErr = err instanceof Error ? err : new Error(String(err));
      if (attempt < maxRetries) {
        const backoff = Math.min(8000, 400 * Math.pow(2, attempt)) + Math.floor(Math.random() * 250);
        await sleep(backoff);
        continue;
      }
      if (method === 'POST') {
        throw new TmsHttpError(`TMS write outcome uncertain after retries: ${lastErr.message}`, 0, '', true);
      }
      throw lastErr;
    }
  }

  throw lastErr || new Error('TMS request failed');
}

export async function createSandboxTenant(name: string): Promise<{ tenant_id: string; api_key: string; ndr_events: number }> {
  const res = await tmsRequest<{ tenant_id: string; api_key: string; ndr_events: number }>('/v1/sandbox/tenants', {
    method: 'POST',
    body: { name: name || 'Dellivery NDR Rescue' },
    skipRateLimit: true,
  });
  return res.data;
}

export async function fetchNdrPage(
  apiKey: string,
  opts: { status?: 'open' | 'closed'; page?: number; perPage?: number; awb?: string } = {}
): Promise<TmsNdrPageResponse> {
  const qs = new URLSearchParams();
  if (opts.awb) {
    qs.set('awb', opts.awb);
  } else {
    qs.set('status', opts.status || 'open');
    qs.set('page', String(opts.page || 1));
    qs.set('per_page', String(opts.perPage || 50));
  }
  const res = await tmsRequest<TmsNdrPageResponse>(`/v1/ndr?${qs.toString()}`, { apiKey });
  return {
    data: Array.isArray(res.data?.data) ? res.data.data : [],
    page: res.data?.page ?? (opts.page || 1),
    per_page: res.data?.per_page ?? (opts.perPage || 50),
    total: res.data?.total ?? 0,
    next_page: res.data?.next_page ?? null,
  };
}

export async function fetchShipment(apiKey: string, awb: string): Promise<TmsShipmentResponse> {
  const res = await tmsRequest<TmsShipmentResponse>(`/v1/shipments/${encodeURIComponent(awb)}`, { apiKey });
  return res.data;
}

export async function checkPincodeServiceability(apiKey: string, pincode: string): Promise<TmsPincodeResponse> {
  const res = await tmsRequest<TmsPincodeResponse>(`/v1/pincodes/${encodeURIComponent(pincode)}`, { apiKey });
  return res.data;
}

export async function createSandboxNdr(
  apiKey: string,
  params: { reason_code: string; language?: string; customer_name?: string }
): Promise<TmsNdrEvent> {
  const res = await tmsRequest<TmsNdrEvent>('/v1/sandbox/ndr', {
    method: 'POST',
    apiKey,
    body: params,
  });
  return res.data;
}

export async function registerWebhook(apiKey: string, url: string): Promise<Record<string, unknown>> {
  const res = await tmsRequest<Record<string, unknown>>('/v1/webhooks', {
    method: 'POST',
    apiKey,
    body: { url },
  });
  return res.data;
}

// Compute a stable idempotency key for a logical operation (reused on retries!)
export function buildStableIdempotencyKey(
  operationType: TmsOperation['operationType'],
  awb: string,
  payload: Record<string, unknown>
): string {
  const canonical = JSON.stringify(Object.keys(payload).sort().reduce<Record<string, unknown>>((acc, k) => {
    acc[k] = payload[k];
    return acc;
  }, {}));
  const digest = crypto.createHash('sha256').update(`${operationType}:${awb}:${canonical}`).digest('hex').slice(0, 20);
  return `dlv-${operationType}-${awb}-${digest}`;
}

export interface ExecuteTmsActionResult {
  operation: TmsOperation;
  verified: boolean;
  shipment?: TmsShipmentResponse;
  error?: string;
}

export async function executeVerifiedTmsAction(params: {
  apiKey: string;
  awb: string;
  conversationId?: string | null;
  operationType: TmsOperation['operationType'];
  payload: Record<string, unknown>;
  existingOperationId?: string;
}): Promise<ExecuteTmsActionResult> {
  const db = getDb();
  const { apiKey, awb, conversationId, operationType, payload } = params;
  const idempotencyKey = buildStableIdempotencyKey(operationType, awb, payload);

  // Reuse existing operation record for the same idempotency key (never duplicate logical operations!)
  let op = params.existingOperationId
    ? db.tms_operations.find((o) => o.id === params.existingOperationId)
    : db.tms_operations.find((o) => o.idempotencyKey === idempotencyKey);

  if (op && op.status === 'verified') {
    const shipment = await fetchShipment(apiKey, awb).catch(() => undefined);
    return { operation: op, verified: true, shipment };
  }

  // Inspect live shipment state BEFORE issuing a new write to avoid duplicates
  let beforeShipment: TmsShipmentResponse | undefined;
  try {
    beforeShipment = await fetchShipment(apiKey, awb);
  } catch {
    // Proceed cautiously with idempotency key
  }

  if (beforeShipment) {
    const alreadyDone =
      (operationType === 'reattempt' &&
        beforeShipment.status === 'REATTEMPT_SCHEDULED' &&
        beforeShipment.next_attempt?.date === payload.date &&
        beforeShipment.next_attempt?.slot === payload.slot) ||
      (operationType === 'opt_out' && beforeShipment.opted_out === true) ||
      (operationType === 'rto' && beforeShipment.status === 'RTO_CONFIRMED') ||
      (operationType === 'payment_mode' &&
        (beforeShipment.payment_mode === 'PREPAID_PENDING' || beforeShipment.payment_mode === 'PREPAID') &&
        Boolean(beforeShipment.payment_link));

    if (alreadyDone) {
      if (!op) {
        op = {
          id: crypto.randomUUID(),
          operationType,
          awb,
          conversationId: conversationId ?? null,
          idempotencyKey,
          payload,
          status: 'verified',
          attempts: 0,
          responseSnapshot: beforeShipment as unknown as Record<string, unknown>,
          verifiedAt: new Date().toISOString(),
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };
        db.tms_operations.unshift(op);
      } else {
        op.status = 'verified';
        op.verifiedAt = new Date().toISOString();
        op.updatedAt = new Date().toISOString();
        op.responseSnapshot = beforeShipment as unknown as Record<string, unknown>;
      }
      saveDb();
      return { operation: op, verified: true, shipment: beforeShipment };
    }
  }

  if (!op) {
    op = {
      id: crypto.randomUUID(),
      operationType,
      awb,
      conversationId: conversationId ?? null,
      idempotencyKey,
      payload,
      status: 'executing',
      attempts: 0,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    db.tms_operations.unshift(op);
  } else {
    op.status = 'executing';
    op.updatedAt = new Date().toISOString();
  }
  op.attempts += 1;
  saveDb();

  const endpointMap: Record<TmsOperation['operationType'], string> = {
    reattempt: `/v1/shipments/${encodeURIComponent(awb)}/reattempt`,
    address: `/v1/shipments/${encodeURIComponent(awb)}/address`,
    payment_mode: `/v1/shipments/${encodeURIComponent(awb)}/payment-mode`,
    rto: `/v1/shipments/${encodeURIComponent(awb)}/rto`,
    opt_out: `/v1/shipments/${encodeURIComponent(awb)}/opt-out`,
  };

  let writeResponseData: Record<string, unknown> | null = null;
  let uncertainWrite = false;
  let writeError: string | null = null;

  try {
    const res = await tmsRequest<Record<string, unknown>>(endpointMap[operationType], {
      method: 'POST',
      apiKey,
      body: payload,
      idempotencyKey: op.idempotencyKey,
      maxRetries: 4,
    });
    op.lastHttpStatus = res.status;
    writeResponseData = res.data;
    op.responseSnapshot = res.data;
  } catch (err) {
    if (err instanceof TmsHttpError) {
      op.lastHttpStatus = err.status;
      uncertainWrite = err.uncertain || err.status >= 500 || err.status === 0;
      writeError = err.message;
    } else {
      uncertainWrite = true;
      writeError = err instanceof Error ? err.message : String(err);
    }
    op.lastError = writeError;
  }

  // Always verify via read-back against TMS after write (and especially if outcome was uncertain!)
  let afterShipment: TmsShipmentResponse | undefined;
  try {
    afterShipment = await fetchShipment(apiKey, awb);
  } catch {
    afterShipment = undefined;
  }

  const verified = verifyShipmentState(operationType, payload, afterShipment, writeResponseData);
  if (verified) {
    op.status = 'verified';
    op.verifiedAt = new Date().toISOString();
    op.lastError = null;
    if (writeResponseData && !op.responseSnapshot) {
      op.responseSnapshot = writeResponseData;
    }
    op.updatedAt = new Date().toISOString();
    saveDb();
    addTimelineEntry({
      shipmentAwb: awb,
      conversationId,
      source: 'tms',
      event: `TMS_${operationType.toUpperCase()}_VERIFIED`,
      detail: `Verified ${operationType} write-back on TMS (idempotency: ${op.idempotencyKey})`,
    });
    return {
      operation: op,
      verified: true,
      shipment: afterShipment || (writeResponseData as unknown as TmsShipmentResponse | undefined),
    };
  }

  op.status = uncertainWrite ? 'uncertain' : 'failed';
  op.updatedAt = new Date().toISOString();
  saveDb();
  addTimelineEntry({
    shipmentAwb: awb,
    conversationId,
    source: 'tms',
    event: `TMS_${operationType.toUpperCase()}_${op.status.toUpperCase()}`,
    detail: writeError || `Verification did not yet reflect ${operationType} state`,
  });

  return {
    operation: op,
    verified: false,
    shipment: afterShipment,
    error: writeError || 'TMS write-back could not be verified yet.',
  };
}

function verifyShipmentState(
  operationType: TmsOperation['operationType'],
  payload: Record<string, unknown>,
  shipment?: TmsShipmentResponse,
  writeResp?: Record<string, unknown> | null
): boolean {
  if (shipment) {
    switch (operationType) {
      case 'reattempt':
        return (
          shipment.status === 'REATTEMPT_SCHEDULED' &&
          (!payload.date || shipment.next_attempt?.date === payload.date) &&
          (!payload.slot || shipment.next_attempt?.slot === payload.slot)
        );
      case 'address':
        return (
          String(shipment.address?.pincode || '') === String(payload.pincode || '') &&
          String(shipment.address?.line1 || '').toLowerCase().includes(String(payload.line1 || '').toLowerCase().slice(0, 5))
        );
      case 'payment_mode':
        return (
          shipment.payment_mode === 'PREPAID_PENDING' ||
          shipment.payment_mode === 'PREPAID' ||
          Boolean(writeResp?.payment_link)
        );
      case 'rto':
        return shipment.status === 'RTO_CONFIRMED';
      case 'opt_out':
        return shipment.opted_out === true;
    }
  }
  // If read-back temporarily failed but write returned confirmed state
  if (writeResp && typeof writeResp === 'object') {
    if (operationType === 'reattempt' && writeResp.status === 'REATTEMPT_SCHEDULED') return true;
    if (operationType === 'rto' && writeResp.status === 'RTO_CONFIRMED') return true;
    if (operationType === 'opt_out' && writeResp.opted_out === true) return true;
    if (operationType === 'payment_mode' && Boolean(writeResp.payment_link)) return true;
    if (operationType === 'address' && (writeResp.address as { pincode?: string })?.pincode === payload.pincode) return true;
  }
  return false;
}
