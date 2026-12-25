import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { getDb, getPublicUser, persistDbSync, type StoredUser } from './db.ts';
import type { AuthUser, UserRole } from '../src/types.ts';

// Session signing secret: env var or ephemeral in-memory randomBytes(32)
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const SESSION_TTL_MS = 1000 * 60 * 60 * 24; // 24 hours

export interface AuthenticatedRequest extends Request {
  user?: AuthUser;
}

export function hashPassword(password: string, existingSalt?: string): { hash: string; salt: string } {
  const salt = existingSalt || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return { hash: derived, salt };
}

export function verifyPassword(password: string, salt: string, expectedHash: string): boolean {
  const { hash } = hashPassword(password, salt);
  const a = Buffer.from(hash, 'hex');
  const b = Buffer.from(expectedHash, 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function signSessionToken(user: AuthUser): string {
  const payload = {
    sub: user.id,
    role: user.role,
    exp: Date.now() + SESSION_TTL_MS,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifySessionToken(token: string): { sub: string; role: UserRole; exp: number } | null {
  if (!token || !token.includes('.')) return null;
  const [encoded, sig] = token.split('.');
  if (!encoded || !sig) return null;
  const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
  const a = Buffer.from(sig, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as {
      sub: string;
      role: UserRole;
      exp: number;
    };
    if (!parsed.sub || !parsed.exp || Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function isSetupRequired(): boolean {
  const db = getDb();
  const hasAdminPasscode = Boolean(process.env.ADMIN_PASSCODE && process.env.ADMIN_PASSCODE.trim().length > 0);
  return !hasAdminPasscode && db.users.length === 0;
}

export function createUser(params: { name: string; email: string; password: string; role: UserRole }): StoredUser {
  const db = getDb();
  const normalizedEmail = params.email.trim().toLowerCase();
  if (db.users.some((u) => u.email.toLowerCase() === normalizedEmail)) {
    throw new Error('An account with this email already exists.');
  }
  const { hash, salt } = hashPassword(params.password);
  const user: StoredUser = {
    id: crypto.randomUUID(),
    name: params.name.trim(),
    email: normalizedEmail,
    role: params.role,
    passwordHash: hash,
    passwordSalt: salt,
    createdAt: new Date().toISOString(),
  };
  db.users.push(user);
  persistDbSync();
  return user;
}

export function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!token) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  const verified = verifySessionToken(token);
  if (!verified) {
    res.status(401).json({ error: 'Session expired or invalid. Please sign in again.' });
    return;
  }
  const db = getDb();
  if (verified.sub === 'env-admin' && process.env.ADMIN_PASSCODE) {
    req.user = {
      id: 'env-admin',
      name: 'Operations Admin',
      email: 'admin@dellivery.ops',
      role: 'admin',
      createdAt: new Date(0).toISOString(),
    };
    next();
    return;
  }
  const stored = db.users.find((u) => u.id === verified.sub);
  if (!stored) {
    res.status(401).json({ error: 'User account not found.' });
    return;
  }
  req.user = getPublicUser(stored);
  next();
}

export function requireRole(...roles: UserRole[]) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (!roles.includes(req.user.role)) {
      res.status(403).json({ error: 'You do not have permission to perform this action.' });
      return;
    }
    next();
  };
}

// Simple per-IP in-memory rate limiter for app endpoints
const ipHits = new Map<string, number[]>();
export function appRateLimit(maxPerMin = 120) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const ip = req.ip || req.socket.remoteAddress || 'local';
    const now = Date.now();
    const arr = (ipHits.get(ip) || []).filter((t) => now - t < 60_000);
    if (arr.length >= maxPerMin) {
      res.status(429).json({ error: 'Too many requests. Please slow down.' });
      return;
    }
    arr.push(now);
    ipHits.set(ip, arr);
    next();
  };
}
