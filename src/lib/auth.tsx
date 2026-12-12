import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import type { Session, User } from '@supabase/supabase-js';
import { errorMessage, supabase } from './supabase';
import type { Candidate } from './types';

export type Role = 'loading' | 'admin' | 'candidate' | 'none' | 'error';

interface AuthState {
  session: Session | null;
  user: User | null;
  role: Role;
  candidate: Candidate | null;
  error: string | null;
  refreshRole: () => Promise<void>;
  refreshCandidate: () => Promise<Candidate | null>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [role, setRole] = useState<Role>('loading');
  const [candidate, setCandidate] = useState<Candidate | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Track the currently resolved user & role so tab-focus token refreshes / duplicate SIGNED_IN
  // events from Supabase do not flip role back to 'loading' and unmount active pages/modals.
  const roleRef = useRef<Role>('loading');
  const resolvedUserIdRef = useRef<string | null>(null);
  const resolveSeqRef = useRef(0);

  const updateRole = useCallback((nextRole: Role, uid: string | null) => {
    roleRef.current = nextRole;
    resolvedUserIdRef.current = nextRole === 'admin' || nextRole === 'candidate' ? uid : null;
    setRole(nextRole);
  }, []);

  const resolveRole = useCallback(
    async (sess: Session | null, options?: { force?: boolean }) => {
      const seq = ++resolveSeqRef.current;
      setError(null);
      if (!sess?.user) {
        updateRole('none', null);
        setCandidate(null);
        return;
      }

      const uid = sess.user.id;
      const alreadyResolvedSameUser =
        !options?.force &&
        resolvedUserIdRef.current === uid &&
        (roleRef.current === 'admin' || roleRef.current === 'candidate');
      if (alreadyResolvedSameUser) {
        return;
      }

      updateRole('loading', null);
      try {
        const [{ data: adminRow, error: aErr }, { data: candRow, error: cErr }] = await Promise.all([
          supabase.from('admins').select('user_id').eq('user_id', uid).maybeSingle(),
          supabase.from('candidates').select('*').eq('id', uid).maybeSingle(),
        ]);
        if (seq !== resolveSeqRef.current) return;
        if (aErr || cErr) {
          setError(await errorMessage(aErr ?? cErr));
          updateRole('error', null);
          setCandidate(null);
          return;
        }
        if (adminRow) {
          updateRole('admin', uid);
          setCandidate(null);
        } else if (candRow) {
          updateRole('candidate', uid);
          setCandidate(candRow as Candidate);
        } else {
          updateRole('none', null);
          setCandidate(null);
        }
      } catch (e) {
        if (seq !== resolveSeqRef.current) return;
        setError(await errorMessage(e));
        updateRole('error', null);
        setCandidate(null);
      }
    },
    [updateRole],
  );

  useEffect(() => {
    let active = true;
    supabase.auth.getSession().then(({ data }) => {
      if (!active) return;
      setSession(data.session);
      void resolveRole(data.session);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession);
      void resolveRole(nextSession);
    });
    return () => {
      active = false;
      sub.subscription.unsubscribe();
    };
  }, [resolveRole]);

  const refreshRole = useCallback(async () => {
    const { data } = await supabase.auth.getSession();
    setSession(data.session);
    await resolveRole(data.session, { force: true });
  }, [resolveRole]);

  const refreshCandidate = useCallback(async (): Promise<Candidate | null> => {
    if (!session?.user) return null;
    const { data } = await supabase.from('candidates').select('*').eq('id', session.user.id).maybeSingle();
    const next = (data as Candidate | null) ?? null;
    setCandidate(next);
    return next;
  }, [session?.user]);

  const signOut = useCallback(async () => {
    await supabase.auth.signOut();
    setSession(null);
    updateRole('none', null);
    setCandidate(null);
  }, [updateRole]);

  return (
    <AuthContext.Provider
      value={{
        session,
        user: session?.user ?? null,
        role,
        candidate,
        error,
        refreshRole,
        refreshCandidate,
        signOut,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
