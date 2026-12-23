import React, { useEffect, useState } from 'react';
import { CheckCircle2, Eye, EyeOff, Lock } from 'lucide-react';
import { auth, onAuthStateChanged, setAccountPassword, type AuthUser } from '../supabase';
import { SmartBrokerLogo } from './SmartBrokerLogo';

export const InviteAcceptanceView: React.FC = () => {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [sessionLoading, setSessionLoading] = useState(true);
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);

  useEffect(() => onAuthStateChanged(auth, (nextUser) => {
    setUser(nextUser);
    setSessionLoading(false);
  }), []);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError('');
    if (password.length < 12) {
      setError('Choose a password with at least 12 characters.');
      return;
    }
    if (password !== confirmPassword) {
      setError('The passwords do not match.');
      return;
    }

    setLoading(true);
    try {
      const { error: updateError } = await setAccountPassword(password);
      if (updateError) throw updateError;
      setSaved(true);
      window.setTimeout(() => window.location.assign('/'), 900);
    } catch (passwordError) {
      setError(passwordError instanceof Error ? passwordError.message : 'Could not set your password. Request a new invitation and try again.');
    } finally {
      setLoading(false);
    }
  };

  return <main className="flex min-h-screen flex-col justify-center bg-[radial-gradient(ellipse_at_top,_#ecfdf5_0%,_#f8fafc_48%,_#f1f5f9_100%)] px-4 py-12 sm:px-6 lg:px-8">
    <div className="mx-auto w-full max-w-md text-center">
      <div className="mb-6 flex justify-center"><SmartBrokerLogo size="lg" /></div>
      <h1 className="text-xl font-semibold text-slate-900">Set your account password</h1>
      <p className="mt-2 text-sm text-slate-600">Complete your invitation to InsurePhelo.</p>
    </div>
    <section className="mx-auto mt-8 w-full max-w-md rounded-3xl border border-emerald-100 bg-white/95 px-5 py-8 shadow-xl sm:px-9">
      {sessionLoading ? <p className="text-center text-sm text-slate-600">Verifying your invitation…</p> : !user ? <div className="text-center">
        <p className="text-sm text-rose-700">This invitation link is invalid or has expired.</p>
        <p className="mt-2 text-sm text-slate-600">Ask your administrator to resend the invitation, then open the newest link.</p>
      </div> : saved ? <div className="flex items-center justify-center gap-2 text-sm font-medium text-emerald-700"><CheckCircle2 size={18} />Password saved. Opening your account…</div> : <>
        <p className="mb-5 text-sm text-slate-600">Invited account: <span className="font-medium text-slate-800">{user.email}</span></p>
        <form className="space-y-4" onSubmit={handleSubmit}>
          <label className="block text-sm font-medium text-slate-700" htmlFor="invite-password">New password</label>
          <div className="relative">
            <Lock className="pointer-events-none absolute left-3 top-3 h-5 w-5 text-slate-400" />
            <input id="invite-password" type={showPassword ? 'text' : 'password'} autoComplete="new-password" required minLength={12} value={password} onChange={(event) => setPassword(event.target.value)} className="w-full rounded-xl border border-slate-200 py-3 pl-10 pr-12 text-sm focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/15" />
            <button type="button" aria-label={showPassword ? 'Hide password' : 'Show password'} onClick={() => setShowPassword(!showPassword)} className="absolute right-3 top-3 text-slate-400 hover:text-slate-600">{showPassword ? <EyeOff size={19} /> : <Eye size={19} />}</button>
          </div>
          <label className="block text-sm font-medium text-slate-700" htmlFor="invite-password-confirm">Confirm password</label>
          <input id="invite-password-confirm" type={showPassword ? 'text' : 'password'} autoComplete="new-password" required minLength={12} value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} className="w-full rounded-xl border border-slate-200 px-3 py-3 text-sm focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/15" />
          {error && <p className="rounded-lg border border-rose-100 bg-rose-50 p-3 text-sm text-rose-700" role="alert">{error}</p>}
          <button type="submit" disabled={loading} className="w-full rounded-xl bg-gradient-to-r from-[#0e9f6e] to-[#087a56] px-4 py-3 text-sm font-semibold text-white disabled:cursor-wait disabled:opacity-60">{loading ? 'Saving password…' : 'Set password and continue'}</button>
        </form>
      </>}
    </section>
  </main>;
};
