import { createClient, type User as SupabaseUser } from '@supabase/supabase-js';
import { apiUrl } from './apiUrl';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabaseKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

if (!supabaseUrl || !supabaseKey) {
  throw new Error('Supabase is not configured. Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.');
}

export const supabase = createClient(supabaseUrl, supabaseKey, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
});

export interface AuthUser {
  uid: string;
  email?: string;
  displayName?: string;
  photoURL?: string;
  phoneNumber?: string;
  metadata: { creationTime?: string; lastSignInTime?: string };
  getIdToken: () => Promise<string>;
}

const adaptUser = (user: SupabaseUser | null): AuthUser | null => user ? ({
  uid: user.id,
  email: user.email,
  displayName: user.user_metadata.full_name || user.user_metadata.name,
  photoURL: user.user_metadata.avatar_url,
  phoneNumber: user.phone,
  metadata: { creationTime: user.created_at, lastSignInTime: user.last_sign_in_at },
  getIdToken: async () => {
    const { data, error } = await supabase.auth.getSession();
    if (error || !data.session?.access_token) throw error || new Error('Your session has expired.');
    return data.session.access_token;
  },
}) : null;

export const auth = {
  get currentUser() { return activeUser; },
};

let activeUser: AuthUser | null = null;

export function onAuthStateChanged(_auth: typeof auth, callback: (user: AuthUser | null) => void) {
  let active = true;
  void supabase.auth.getSession().then(({ data }) => {
    if (active) {
      activeUser = adaptUser(data.session?.user ?? null);
      callback(activeUser);
    }
  }).catch((error: unknown) => {
    console.error('Could not restore the Supabase session:', error);
    if (active) {
      activeUser = null;
      callback(null);
    }
  });
  const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
    activeUser = adaptUser(session?.user ?? null);
    callback(activeUser);
  });
  return () => { active = false; subscription.unsubscribe(); };
}

export const signInWithEmailAndPassword = (_auth: typeof auth, email: string, password: string) =>
  supabase.auth.signInWithPassword({ email, password });

export const createAccountWithEmailAndPassword = (_auth: typeof auth, email: string, password: string) =>
  supabase.auth.signUp({ email, password });

export const sendPasswordResetEmail = (_auth: typeof auth, email: string) =>
  supabase.auth.resetPasswordForEmail(email, { redirectTo: `${window.location.origin}/reset-password` });

export const signOut = (_auth: typeof auth) => supabase.auth.signOut();
export async function refreshAccessToken(): Promise<string> {
  const { data, error } = await supabase.auth.refreshSession();
  if (error || !data.session?.access_token) {
    throw error || new Error('Your session has expired. Please sign in again.');
  }
  return data.session.access_token;
}
export const setPersistence = async (_auth: typeof auth, _persistence: string) => undefined;
export const browserSessionPersistence = 'session';

export const inviteUser = async (email: string) => {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error('Sign in before inviting a team member.');
  const response = await fetch(apiUrl('/api/auth/invite'), {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email }),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || 'Could not send the invitation.');
  return { success: true };
};
