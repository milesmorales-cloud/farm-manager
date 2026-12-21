import type { User } from '@supabase/supabase-js';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { seedDefaultData } from '../lib/db';
import { supabase } from '../lib/supabase';

export interface AuthUser {
  id: string;
  email: string | null;
  full_name: string | null;
}

export interface AuthContextValue {
  user: AuthUser | null;
  loading: boolean;
  isOfflineSession: boolean;
  signInWithGoogle: () => Promise<void>;
  signOut: () => Promise<void>;
}

const CACHED_USER_STORAGE_KEY = 'farm_manager_cached_user_v1';

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

function readCachedUser(): AuthUser | null {
  try {
    const raw = window.localStorage.getItem(CACHED_USER_STORAGE_KEY);
    if (!raw) {
      return null;
    }
    const parsed: unknown = JSON.parse(raw);
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      'id' in parsed &&
      typeof (parsed as { id: unknown }).id === 'string' &&
      (parsed as { id: string }).id.length > 0
    ) {
      const candidate = parsed as {
        id: string;
        email?: unknown;
        full_name?: unknown;
      };
      return {
        id: candidate.id,
        email: typeof candidate.email === 'string' ? candidate.email : null,
        full_name: typeof candidate.full_name === 'string' ? candidate.full_name : null,
      };
    }
    return null;
  } catch {
    return null;
  }
}

function writeCachedUser(user: AuthUser): void {
  try {
    window.localStorage.setItem(CACHED_USER_STORAGE_KEY, JSON.stringify(user));
  } catch {
    // Ignore storage quota or private browsing errors
  }
}

function clearCachedUser(): void {
  try {
    window.localStorage.removeItem(CACHED_USER_STORAGE_KEY);
  } catch {
    // Ignore storage access errors
  }
}

function mapSupabaseUser(supabaseUser: User): AuthUser {
  const metadata = supabaseUser.user_metadata as Record<string, unknown> | undefined;
  const fullName =
    typeof metadata?.full_name === 'string'
      ? metadata.full_name
      : typeof metadata?.name === 'string'
        ? metadata.name
        : null;

  return {
    id: supabaseUser.id,
    email: supabaseUser.email ?? null,
    full_name: fullName,
  };
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(() => readCachedUser());
  const [loading, setLoading] = useState<boolean>(true);
  const [isOfflineSession, setIsOfflineSession] = useState<boolean>(() => {
    const cached = readCachedUser();
    return Boolean(cached) && typeof navigator !== 'undefined' && !navigator.onLine;
  });

  const explicitSignOutRef = useRef(false);
  const hasVerifiedLiveSessionRef = useRef(false);

  useEffect(() => {
    let active = true;

    async function hydrateSession() {
      const cachedUser = readCachedUser();

      try {
        const { data, error } = await supabase.auth.getSession();
        if (!active) {
          return;
        }

        if (data.session?.user) {
          const mapped = mapSupabaseUser(data.session.user);
          writeCachedUser(mapped);
          hasVerifiedLiveSessionRef.current = true;
          setUser(mapped);
          setIsOfflineSession(!navigator.onLine);
        } else if ((!navigator.onLine || error) && cachedUser) {
          // Keep owner unlocked offline against local Dexie data
          hasVerifiedLiveSessionRef.current = false;
          setUser(cachedUser);
          setIsOfflineSession(true);
        } else {
          clearCachedUser();
          hasVerifiedLiveSessionRef.current = false;
          setUser(null);
          setIsOfflineSession(false);
        }
      } catch {
        if (!active) {
          return;
        }

        if (cachedUser) {
          hasVerifiedLiveSessionRef.current = false;
          setUser(cachedUser);
          setIsOfflineSession(true);
        } else {
          setUser(null);
          setIsOfflineSession(false);
        }
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    }

    void hydrateSession();

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (!active) {
        return;
      }

      if (session?.user) {
        const mapped = mapSupabaseUser(session.user);
        writeCachedUser(mapped);
        explicitSignOutRef.current = false;
        hasVerifiedLiveSessionRef.current = true;
        setUser(mapped);
        setIsOfflineSession(!navigator.onLine);
        setLoading(false);
        return;
      }

      if (event === 'SIGNED_OUT') {
        const cachedUser = readCachedUser();
        if (!explicitSignOutRef.current && !navigator.onLine && cachedUser) {
          hasVerifiedLiveSessionRef.current = false;
          setUser(cachedUser);
          setIsOfflineSession(true);
          setLoading(false);
          return;
        }

        clearCachedUser();
        hasVerifiedLiveSessionRef.current = false;
        setUser(null);
        setIsOfflineSession(false);
        setLoading(false);
      }
    });

    const handleOffline = () => {
      if (!active) {
        return;
      }
      if (readCachedUser()) {
        setIsOfflineSession(true);
      }
    };

    const handleOnline = () => {
      if (!active) {
        return;
      }
      if (hasVerifiedLiveSessionRef.current) {
        setIsOfflineSession(false);
        return;
      }
      void supabase.auth
        .getSession()
        .then(({ data }) => {
          if (!active) {
            return;
          }
          if (data.session?.user) {
            const mapped = mapSupabaseUser(data.session.user);
            writeCachedUser(mapped);
            hasVerifiedLiveSessionRef.current = true;
            setUser(mapped);
            setIsOfflineSession(false);
          }
        })
        .catch(() => {
          // Stay in offline session until connection stabilizes
        });
    };

    window.addEventListener('offline', handleOffline);
    window.addEventListener('online', handleOnline);

    return () => {
      active = false;
      subscription.unsubscribe();
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('online', handleOnline);
    };
  }, []);

  // When launching offline, seed local profile & starter categories immediately if Dexie is empty.
  // When online, syncAll() pulls Supabase-seeded categories first and only seeds locally if still empty.
  useEffect(() => {
    if (!user) {
      return;
    }
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      void seedDefaultData(user);
    }
  }, [user]);

  const signInWithGoogle = useCallback(async () => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      throw new Error(
        'No internet connection. Connect once to sign in with Google — after that, Farm Manager works offline.',
      );
    }

    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: window.location.origin,
      },
    });

    if (error) {
      throw error;
    }
  }, []);

  const signOut = useCallback(async () => {
    explicitSignOutRef.current = true;
    hasVerifiedLiveSessionRef.current = false;
    clearCachedUser();
    setUser(null);
    setIsOfflineSession(false);

    try {
      await supabase.auth.signOut();
    } catch {
      // Allow local sign-out even while offline
    }
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      loading,
      isOfflineSession,
      signInWithGoogle,
      signOut,
    }),
    [user, loading, isOfflineSession, signInWithGoogle, signOut],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
