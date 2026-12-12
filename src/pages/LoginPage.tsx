import { useState, type FormEvent } from 'react';
import { errorMessage, isSupabaseConfigured, supabase } from '../lib/supabase';
import LoginBackdrop from '../components/LoginBackdrop';
import { Alert, Button } from '../components/ui';

export default function LoginPage() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    const { error: authErr } = await supabase.auth.signInWithPassword({
      email: email.trim().toLowerCase(),
      password,
    });
    setSubmitting(false);
    if (authErr) {
      // Map ONLY invalid credentials to the friendly message so misconfiguration errors stay visible.
      if (/invalid login credentials/i.test(authErr.message)) {
        setError('Incorrect email or password.');
      } else {
        setError(await errorMessage(authErr));
      }
    }
  };

  return (
    <LoginBackdrop>
      <div className="mb-6 text-center">
        <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-500/20 ring-1 ring-emerald-300/40">
          <span className="text-lg font-bold tracking-tight text-emerald-200">365</span>
        </div>
        <h1 className="text-2xl font-bold tracking-tight text-white">Healthy 365 Tech Assessment</h1>
        <p className="mt-1 text-sm text-white/75">HPB CDOO Data Engineering Assessment Portal</p>
      </div>

      <div className="rounded-2xl border border-white/15 bg-surface p-6 text-slate-800 shadow-2xl">
        {!isSupabaseConfigured && (
          <div className="mb-4">
            <Alert tone="amber">
              Supabase environment variables (<code>VITE_SUPABASE_URL</code>, <code>VITE_SUPABASE_ANON_KEY</code>) are not configured yet.
            </Alert>
          </div>
        )}
        {error && (
          <div className="mb-4">
            <Alert tone="rose">{error}</Alert>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="email" className="block text-sm font-medium text-slate-700">
              Email address
            </label>
            <input
              id="email"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@example.com"
              className="mt-1 w-full rounded-lg border border-slate-300 bg-surface px-3 py-2 text-sm text-slate-800 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/30"
            />
          </div>

          <div>
            <label htmlFor="password" className="block text-sm font-medium text-slate-700">
              Password
            </label>
            <input
              id="password"
              type="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Issued password"
              className="mt-1 w-full rounded-lg border border-slate-300 bg-surface px-3 py-2 text-sm text-slate-800 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/30"
            />
          </div>

          <Button type="submit" className="w-full" disabled={submitting}>
            {submitting ? 'Signing in…' : 'Sign in'}
          </Button>
        </form>

        <p className="mt-4 text-center text-xs text-slate-500">
          Candidate accounts are issued by the hiring team. Contact your recruiter if you need a password reset.
        </p>
      </div>
    </LoginBackdrop>
  );
}
