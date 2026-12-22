import React, { useState } from 'react';
import { Mail, Lock, ArrowRight, CheckCircle2, Eye, EyeOff } from 'lucide-react';
import { auth, signInWithEmailAndPassword, createAccountWithEmailAndPassword, sendPasswordResetEmail, setPersistence, browserSessionPersistence } from '../supabase';
import { apiUrl } from '../apiUrl';
import { SmartBrokerLogo } from './SmartBrokerLogo';

export const LoginView: React.FC = () => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [isResetMode, setIsResetMode] = useState(false);
  const [isSignUpMode, setIsSignUpMode] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    setMessage('');
    
    try {
      if (isResetMode) {
        await sendPasswordResetEmail(auth, email);
        setMessage('Password reset email sent. Please check your inbox.');
        setIsResetMode(false);
      } else if (isSignUpMode) {
        const { data, error: signUpError } = await createAccountWithEmailAndPassword(auth, email, password);
        if (signUpError) throw signUpError;
        if (data.session) {
          setMessage('Account created. Set up your brokerage workspace to continue.');
        } else {
          setMessage('Account created. Confirm your email, then sign in to set up your workspace.');
          setIsSignUpMode(false);
        }
      } else {
        await setPersistence(auth, browserSessionPersistence);
        const { error: supabaseSignInError } = await signInWithEmailAndPassword(auth, email, password);
        if (supabaseSignInError) {
          const migrationResponse = await fetch(apiUrl('/api/auth/migrate-firebase-login'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email, password }),
          });
          const migrationResult = await migrationResponse.json().catch(() => ({}));
          if (!migrationResponse.ok) throw new Error(migrationResult.error || 'Sign-in failed.');
          const { error: migratedSignInError } = await signInWithEmailAndPassword(auth, email, password);
          if (migratedSignInError) throw migratedSignInError;
        }
      }
    } catch (err: any) {
      setError(err.message || 'An error occurred.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col justify-center bg-[radial-gradient(ellipse_at_top,_#ecfdf5_0%,_#f8fafc_48%,_#f1f5f9_100%)] px-4 py-12 sm:px-6 lg:px-8">
      <div className="sm:mx-auto sm:w-full sm:max-w-md text-center">
        <div className="mb-6 flex justify-center">
          <SmartBrokerLogo size="lg" />
        </div>
        <p className="mt-2 text-sm text-slate-600">
          {isResetMode ? 'Reset your password' : isSignUpMode ? 'Create your insurance workspace account' : 'Sign in to your insurance workspace'}
        </p>
      </div>

      <div className="mt-8 sm:mx-auto sm:w-full sm:max-w-md">
        <div className="rounded-3xl border border-emerald-100 bg-white/95 px-4 py-8 shadow-[0_24px_64px_-32px_rgba(6,78,59,0.28)] backdrop-blur sm:px-10">
          <form className="space-y-6" onSubmit={handleSubmit}>
            <div>
              <label htmlFor="email" className="block text-sm font-medium text-slate-700">
                Email address
              </label>
              <div className="mt-2 relative">
                <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                  <Mail className="h-5 w-5 text-slate-400" />
                </div>
                <input
                  id="email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="appearance-none block w-full pl-10 px-3 py-3 border border-slate-200 rounded-xl shadow-sm placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-[#0e9f6e]/20 focus:border-[#0e9f6e] sm:text-sm"
                  placeholder="you@company.com"
                />
              </div>
            </div>

            {!isResetMode && (
              <div>
                <label htmlFor="password" className="block text-sm font-medium text-slate-700">
                  Password
                </label>
                <div className="mt-2 relative">
                  <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                    <Lock className="h-5 w-5 text-slate-400" />
                  </div>
                  <input
                    id="password"
                    name="password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="appearance-none block w-full pl-10 pr-10 px-3 py-3 border border-slate-200 rounded-xl shadow-sm placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-[#0e9f6e]/20 focus:border-[#0e9f6e] sm:text-sm"
                    placeholder="••••••••"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute inset-y-0 right-0 pr-3 flex items-center text-slate-400 hover:text-slate-600 transition-colors"
                  >
                    {showPassword ? (
                      <EyeOff className="h-5 w-5" />
                    ) : (
                      <Eye className="h-5 w-5" />
                    )}
                  </button>
                </div>
              </div>
            )}

            <div className="flex items-center justify-between">
              <div className="text-sm">
                <button
                  type="button"
                    onClick={() => {
                    setIsResetMode(!isResetMode);
                      setIsSignUpMode(false);
                    setError('');
                    setMessage('');
                  }}
                  className="font-semibold text-[#087a56] hover:text-[#065f46]"
                >
                  {isResetMode ? 'Back to sign in' : 'Forgot your password?'}
                </button>
              </div>
              {!isResetMode && <button type="button" onClick={() => { setIsSignUpMode(!isSignUpMode); setError(''); setMessage(''); }} className="text-sm font-semibold text-[#087a56] hover:text-[#065f46]">
                {isSignUpMode ? 'Already have an account?' : 'Create workspace account'}
              </button>}
            </div>

            {error && (
              <div className="text-sm text-rose-600 bg-rose-50 p-3 rounded-lg border border-rose-100">
                {error}
              </div>
            )}
            
            {message && (
              <div className="text-sm text-emerald-700 bg-emerald-50 p-3 rounded-lg border border-emerald-100 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-500" />
                {message}
              </div>
            )}

            <div>
              <button
                type="submit"
                disabled={loading}
                className="w-full flex justify-center py-3 px-4 border border-transparent rounded-xl shadow-sm shadow-emerald-900/15 text-sm font-semibold text-white bg-gradient-to-r from-[#0e9f6e] to-[#087a56] hover:from-[#0b8e63] hover:to-[#06664a] focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-[#0e9f6e] disabled:opacity-50 disabled:cursor-not-allowed transition-all"
              >
                {loading ? 'Processing...' : (isResetMode ? 'Send reset link' : isSignUpMode ? 'Create account' : 'Sign in')}
                {!loading && <ArrowRight className="ml-2 w-4 h-4" />}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};
