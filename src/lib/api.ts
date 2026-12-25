// API client holding Bearer session token strictly in JS memory (never localStorage/sessionStorage)
let sessionToken: string | null = null;

export function setSessionToken(token: string | null) {
  sessionToken = token;
}

export function getSessionToken(): string | null {
  return sessionToken;
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export async function apiFetch<T>(path: string, opts: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...(opts.headers as Record<string, string> | undefined),
  };
  if (opts.body && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }
  if (sessionToken) {
    headers.Authorization = `Bearer ${sessionToken}`;
  }

  const res = await fetch(path, { ...opts, headers });
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }

  if (!res.ok) {
    const errMsg =
      data && typeof data === 'object' && 'error' in data && typeof (data as { error: unknown }).error === 'string'
        ? (data as { error: string }).error
        : `Request failed (${res.status})`;
    throw new ApiError(errMsg, res.status);
  }
  return data as T;
}

export function formatInr(amount: number | null | undefined): string {
  if (amount === null || amount === undefined || !Number.isFinite(amount)) return '—';
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: amount < 20 ? 2 : 0,
  }).format(amount);
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(d);
}

export function formatReason(code: string | undefined | null): string {
  const v = (code || '').toUpperCase();
  if (v.includes('NOT_REACHABLE')) return 'Customer Unreachable';
  if (v.includes('FUTURE_DELIVERY')) return 'Future Delivery Requested';
  if (v.includes('ADDRESS')) return 'Address Issue';
  if (v.includes('COD')) return 'Not Ready for COD';
  if (v.includes('DID_NOT_ORDER') || v.includes('NEVER_ORDERED')) return 'Claims Never Ordered';
  if (v.includes('REFUS')) return 'Customer Refused';
  return (code || 'Other').replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

export function formatLanguage(lang: string | null | undefined): string {
  switch (lang) {
    case 'en': return 'English';
    case 'hi': return 'Hindi';
    case 'hinglish': return 'Hinglish';
    case 'ta': return 'Tamil';
    default: return 'English';
  }
}
