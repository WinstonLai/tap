import { useState, type FormEvent } from 'react';
import { errorMessage, isSupabaseConfigured, supabase } from '../lib/supabase';
import { toggleTheme, useTheme } from '../lib/theme';
import BrandMark from '../components/BrandMark';
import LoginBackdrop from '../components/LoginBackdrop';
import { Alert, Button } from '../components/ui';

export default function LoginPage() {
  const theme = useTheme();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [catFlipped, setCatFlipped] = useState(false);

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
        <div className="relative mx-auto mb-3 h-14 w-14">
          <button
            type="button"
            onClick={() => setCatFlipped((prev) => !prev)}
            aria-pressed={catFlipped}
            aria-label={
              catFlipped
                ? 'Cat waving hi! Click to flip back to Healthy 365 logo'
                : 'Healthy 365 logo'
            }
            className="brand-flip-scene group block h-14 w-14 cursor-pointer rounded-[25%] transition-transform duration-200 hover:scale-105 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2 focus-visible:ring-offset-[#f4fbf8] dark:focus-visible:ring-emerald-300 dark:focus-visible:ring-offset-[#041114]"
          >
            <span
              className="brand-flip-card block"
              data-flipped={catFlipped ? 'true' : 'false'}
            >
              <span className="brand-flip-face block">
                <BrandMark
                  className="h-14 w-14 shadow-[0_10px_28px_rgba(5,150,105,0.22)] dark:shadow-[0_0_32px_rgba(52,211,153,0.35)]"
                  animated
                />
              </span>
              <span
                aria-hidden="true"
                className="brand-flip-face brand-flip-back flex items-center justify-center rounded-[25%] bg-gradient-to-br from-[#052e2b] via-[#073b3a] to-[#0a2540] shadow-[0_10px_28px_rgba(5,150,105,0.26)] ring-1 ring-inset ring-emerald-300/45 select-none dark:shadow-[0_0_32px_rgba(52,211,153,0.4)]"
              >
                <span className="-translate-x-1.5 translate-y-0.5 text-[28px] leading-none">
                  🐱
                </span>
                <span
                  className={`${catFlipped ? 'brand-cat-wave' : ''} absolute right-1 bottom-2 text-[17px] leading-none`}
                >
                  👋
                </span>
              </span>
            </span>
          </button>

          {catFlipped && (
            <span
              role="status"
              aria-live="polite"
              className="pointer-events-none absolute top-1/2 left-full ml-2.5 -translate-y-1/2"
            >
              <span className="brand-hi-pop relative inline-flex items-center whitespace-nowrap rounded-full border border-emerald-500/25 bg-surface-raised px-2.5 py-1 text-xs font-semibold text-emerald-700 shadow-md dark:border-emerald-300/30 dark:bg-emerald-950 dark:text-emerald-300 dark:shadow-[0_0_20px_rgba(52,211,153,0.28)]">
                <span
                  aria-hidden="true"
                  className="absolute top-1/2 -left-1 h-2 w-2 -translate-y-1/2 rotate-45 border-b border-l border-emerald-500/25 bg-surface-raised dark:border-emerald-300/30 dark:bg-emerald-950"
                />
                Hi!
              </span>
            </span>
          )}
        </div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
          Healthy 365 Tech Assessment
        </h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-white/75">
          HPB CDOO Data Engineering Assessment Portal
        </p>
      </div>

      <div className="rounded-2xl border border-emerald-900/10 bg-surface/90 p-6 text-slate-800 shadow-[0_20px_60px_-15px_rgba(15,23,42,0.14)] ring-1 ring-emerald-500/10 backdrop-blur-xl dark:border-white/15 dark:bg-surface/95 dark:shadow-[0_24px_80px_-16px_rgba(0,0,0,0.65)] dark:ring-emerald-300/15">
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

      <div className="mt-5 flex justify-center">
        <button
          type="button"
          onClick={() => toggleTheme()}
          aria-label="Toggle color theme"
          title="Switch light or dark theme"
          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-emerald-900/10 bg-white/75 px-3 text-xs font-medium text-slate-700 shadow-sm backdrop-blur-md transition hover:bg-white dark:border-white/15 dark:bg-white/[0.08] dark:text-white/85 dark:hover:bg-white/[0.14]"
        >
          {theme === 'dark' ? '☀ Switch to light mode' : '☾ Switch to dark mode'}
        </button>
      </div>
    </LoginBackdrop>
  );
}
