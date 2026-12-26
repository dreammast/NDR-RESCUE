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

export function ensureDefaultDemoUser(): AuthUser {
  const db = getDb();
  const existing = db.users.find((u) => u.role === 'admin') || db.users[0];
  if (existing) return getPublicUser(existing);

  // Non-password demo operator account: unreachable random hash ensures no hardcoded credentials exist.
  const { hash, salt } = hashPassword(crypto.randomBytes(32).toString('hex'));
  const demoUser: StoredUser = {
    id: 'demo-ops-admin',
    name: 'Priya Nair',
    email: 'ops@dellivery.in',
    role: 'admin',
    passwordHash: hash,
    passwordSalt: salt,
    createdAt: new Date().toISOString(),
  };
  db.users.push(demoUser);
  persistDbSync();
  return getPublicUser(demoUser);
}

export function isSetupRequired(): boolean {
  return false;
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

export function requireAuth(req: AuthenticatedRequest, _res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (token) {
    const verified = verifySessionToken(token);
    if (verified) {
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
      const stored = getDb().users.find((u) => u.id === verified.sub);
      if (stored) {
        req.user = getPublicUser(stored);
        next();
        return;
      }
    }
  }

  // Open demo mode: automatically attach the default server-side operator session.
  req.user = ensureDefaultDemoUser();
  next();
}

export function requireRole(...roles: UserRole[]) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      req.user = ensureDefaultDemoUser();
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
export function appRateLimit(maxPerMin = 360) {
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
