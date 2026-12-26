import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { apiFetch, setSessionToken } from './api';
import type { AuthUser } from '../types';

const DEFAULT_LOCAL_OPERATOR: AuthUser = {
  id: 'demo-ops-admin',
  name: 'Priya Nair',
  email: 'ops@dellivery.in',
  role: 'admin',
  createdAt: new Date(0).toISOString(),
};

interface AuthContextValue {
  user: AuthUser;
  setupRequired: boolean;
  tmsConnected: boolean;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  setupAdmin: (name: string, email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  refreshStatus: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser>(DEFAULT_LOCAL_OPERATOR);
  const [tmsConnected, setTmsConnected] = useState(false);
  const [loading, setLoading] = useState(false);

  const refreshStatus = async () => {
    try {
      const status = await apiFetch<{ setupRequired: boolean; tmsConnected: boolean; user?: AuthUser }>('/api/auth/status');
      setTmsConnected(status.tmsConnected);
      if (status.user) setUser(status.user);
    } catch {
      // ignore transient error
    }
  };

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const status = await apiFetch<{ setupRequired: boolean; tmsConnected: boolean; user?: AuthUser }>('/api/auth/status');
        if (!active) return;
        setTmsConnected(status.tmsConnected);
        if (status.user) setUser(status.user);
      } catch {
        // keep local default operator label while queries retry
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, []);

  const login = async (email: string, password: string) => {
    const res = await apiFetch<{ token: string; user: AuthUser }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    setSessionToken(res.token);
    setUser(res.user);
    await refreshStatus();
  };

  const setupAdmin = async (name: string, email: string, password: string) => {
    const res = await apiFetch<{ token: string; user: AuthUser }>('/api/auth/setup', {
      method: 'POST',
      body: JSON.stringify({ name, email, password }),
    });
    setSessionToken(res.token);
    setUser(res.user);
    await refreshStatus();
  };

  const logout = async () => {
    setSessionToken(null);
    await refreshStatus();
  };

  return (
    <AuthContext.Provider value={{ user, setupRequired: false, tmsConnected, loading, login, setupAdmin, logout, refreshStatus }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
