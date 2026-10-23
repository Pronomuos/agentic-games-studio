import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { authApi } from "../lib/api";
import type { Session, ViewerProfile } from "../types";

type AuthState = {
  session: Session;
  profile: ViewerProfile | null;
  loading: boolean;
  showAuth: (after?: () => void) => void;
  hideAuth: () => void;
  refresh: () => Promise<void>;
  signOut: () => Promise<void>;
  modalOpen: boolean;
  completeAuth: () => Promise<void>;
};
const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session>(null);
  const [profile, setProfile] = useState<ViewerProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [afterAuth, setAfterAuth] = useState<(() => void) | null>(null);
  const refresh = useCallback(async () => {
    try {
      const nextSession = await authApi.session();
      setSession(nextSession);
      setProfile(nextSession?.user ? await authApi.profile().catch(() => null) : null);
    } catch {
      setSession(null);
      setProfile(null);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);
  const showAuth = useCallback((after?: () => void) => {
    setAfterAuth(() => after ?? null);
    setModalOpen(true);
  }, []);
  const hideAuth = useCallback(() => {
    setModalOpen(false);
    setAfterAuth(null);
  }, []);
  const value = useMemo<AuthState>(() => ({
    session, profile, loading, modalOpen,
    showAuth, hideAuth,
    refresh,
    async completeAuth() { await refresh(); setModalOpen(false); afterAuth?.(); setAfterAuth(null); },
    async signOut() { await authApi.signOut(); setSession(null); setProfile(null); },
  }), [afterAuth, hideAuth, loading, modalOpen, profile, refresh, session, showAuth]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() { const value = useContext(AuthContext); if (!value) throw new Error("AuthProvider missing"); return value; }
