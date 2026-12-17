import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Session, User } from '@supabase/supabase-js';
import { errorMessage, supabase } from './supabase';
import { safeStorage } from './safeStorage';
import type { Candidate } from './types';

export const PENDING_AUTOSAVE_PREFIX = 'h365_pending_';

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
  const candidateRef = useRef<Candidate | null>(null);
  const sessionUserIdRef = useRef<string | null>(null);
  const resolveSeqRef = useRef(0);
  const candidateFetchSeqRef = useRef(0);

  const setCandidateState = useCallback((next: Candidate | null) => {
    candidateRef.current = next;
    setCandidate(next);
  }, []);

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
        sessionUserIdRef.current = null;
        candidateFetchSeqRef.current += 1;
        updateRole('none', null);
        setCandidateState(null);
        return;
      }

      const uid = sess.user.id;
      sessionUserIdRef.current = uid;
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
          setCandidateState(null);
          return;
        }
        if (adminRow) {
          updateRole('admin', uid);
          setCandidateState(null);
        } else if (candRow) {
          updateRole('candidate', uid);
          setCandidateState(candRow as Candidate);
        } else {
          updateRole('none', null);
          setCandidateState(null);
        }
      } catch (e) {
        if (seq !== resolveSeqRef.current) return;
        setError(await errorMessage(e));
        updateRole('error', null);
        setCandidateState(null);
      }
    },
    [setCandidateState, updateRole],
  );

  useEffect(() => {
    let active = true;
    supabase.auth
      .getSession()
      .then(async ({ data, error: sessErr }) => {
        if (!active) return;
        if (sessErr) {
          setError(await errorMessage(sessErr));
          updateRole('error', null);
          setCandidateState(null);
          return;
        }
        sessionUserIdRef.current = data.session?.user?.id ?? null;
        setSession(data.session);
        void resolveRole(data.session);
      })
      .catch(async (e) => {
        if (!active) return;
        setError(await errorMessage(e));
        updateRole('error', null);
        setCandidateState(null);
      });
    const { data: sub } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      sessionUserIdRef.current = nextSession?.user?.id ?? null;
      setSession((prev) =>
        prev?.access_token === nextSession?.access_token && prev?.user?.id === nextSession?.user?.id
          ? prev
          : nextSession,
      );
      void resolveRole(nextSession);
    });
    return () => {
      active = false;
      sub.subscription.unsubscribe();
    };
  }, [resolveRole, setCandidateState, updateRole]);

  const refreshRole = useCallback(async () => {
    try {
      const { data, error: sessErr } = await supabase.auth.getSession();
      if (sessErr) {
        setError(await errorMessage(sessErr));
        updateRole('error', null);
        setCandidateState(null);
        return;
      }
      sessionUserIdRef.current = data.session?.user?.id ?? null;
      setSession(data.session);
      await resolveRole(data.session, { force: true });
    } catch (e) {
      setError(await errorMessage(e));
      updateRole('error', null);
      setCandidateState(null);
    }
  }, [resolveRole, setCandidateState, updateRole]);

  const refreshCandidate = useCallback(async (): Promise<Candidate | null> => {
    const uid = sessionUserIdRef.current;
    if (!uid) return null;
    const seq = ++candidateFetchSeqRef.current;
    try {
      const { data, error: fetchErr } = await supabase
        .from('candidates')
        .select('*')
        .eq('id', uid)
        .maybeSingle();
      if (seq !== candidateFetchSeqRef.current || sessionUserIdRef.current !== uid) {
        return candidateRef.current;
      }
      if (fetchErr) {
        // Keep existing candidate state on transient network failure to avoid / <-> /login redirect loops
        return candidateRef.current;
      }
      const next = (data as Candidate | null) ?? null;
      setCandidateState(next);
      if (!next && roleRef.current === 'candidate') {
        updateRole('none', null);
      }
      return next;
    } catch {
      return candidateRef.current;
    }
  }, [setCandidateState, updateRole]);

  const signOut = useCallback(async () => {
    // Invalidate any in-flight role/candidate lookups immediately and clear shared-browser cached answers
    resolveSeqRef.current += 1;
    candidateFetchSeqRef.current += 1;
    sessionUserIdRef.current = null;
    try {
      await supabase.auth.signOut();
    } finally {
      safeStorage.removeByPrefix(PENDING_AUTOSAVE_PREFIX);
      setSession(null);
      updateRole('none', null);
      setCandidateState(null);
    }
  }, [setCandidateState, updateRole]);

  const contextValue = useMemo<AuthState>(
    () => ({
      session,
      user: session?.user ?? null,
      role,
      candidate,
      error,
      refreshRole,
      refreshCandidate,
      signOut,
    }),
    [session, role, candidate, error, refreshRole, refreshCandidate, signOut],
  );

  return <AuthContext.Provider value={contextValue}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
