import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { apiFetch, setSessionToken } from './api';
import type { AuthUser } from '../types';

interface AuthContextValue {
  user: AuthUser | null;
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
  const [user, setUser] = useState<AuthUser | null>(null);
  const [setupRequired, setSetupRequired] = useState(false);
  const [tmsConnected, setTmsConnected] = useState(false);
  const [loading, setLoading] = useState(true);

  const refreshStatus = async () => {
    try {
      const status = await apiFetch<{ setupRequired: boolean; tmsConnected: boolean }>('/api/auth/status');
      setSetupRequired(status.setupRequired);
      setTmsConnected(status.tmsConnected);
    } catch {
      // ignore transient error
    }
  };

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const status = await apiFetch<{ setupRequired: boolean; tmsConnected: boolean }>('/api/auth/status');
        if (!active) return;
        setSetupRequired(status.setupRequired);
        setTmsConnected(status.tmsConnected);
      } catch {
        // leave default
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
    setSetupRequired(false);
    await refreshStatus();
  };

  const setupAdmin = async (name: string, email: string, password: string) => {
    const res = await apiFetch<{ token: string; user: AuthUser }>('/api/auth/setup', {
      method: 'POST',
      body: JSON.stringify({ name, email, password }),
    });
    setSessionToken(res.token);
    setUser(res.user);
    setSetupRequired(false);
    await refreshStatus();
  };

  const logout = async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    setSessionToken(null);
    setUser(null);
  };

  return (
    <AuthContext.Provider value={{ user, setupRequired, tmsConnected, loading, login, setupAdmin, logout, refreshStatus }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
