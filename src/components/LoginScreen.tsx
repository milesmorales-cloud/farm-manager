import { Capacitor } from '@capacitor/core';
import { Glass } from 'glisse';
import { WifiOff } from 'lucide-react';
import { useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { FarmIcon } from '../lib/icons';
import { APP_BACKGROUND_IMAGE } from '../lib/farmActions';

export function LoginScreen() {
  const { signInWithGoogle } = useAuth();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isNative = Capacitor.isNativePlatform();
  const safeTop = isNative ? 'max(env(safe-area-inset-top, 0px), 2.5rem)' : undefined;

  const handleGoogleSignIn = async () => {
    setError(null);
    setSubmitting(true);

    try {
      await signInWithGoogle();
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : 'Could not start Google sign-in. Please try again.';
      setError(message);
      setSubmitting(false);
    }
  };

  return (
    <main
      data-theme="dark"
      className="relative flex min-h-svh flex-col items-center justify-center px-4 py-8 text-slate-50"
      style={{ paddingTop: safeTop }}
    >
      <img
        data-glisse-backdrop=""
        src={APP_BACKGROUND_IMAGE}
        alt=""
        aria-hidden="true"
        className="fixed inset-0 -z-20 h-full w-full object-cover object-center"
      />
      <div
        aria-hidden="true"
        className="fixed inset-0 -z-10 bg-gradient-to-b from-slate-950/65 via-emerald-950/55 to-slate-950/75"
      />

      <Glass variant="regular" className="w-full max-w-md rounded-3xl p-6 sm:p-8">
        <div className="mb-6 flex flex-col items-center text-center">
          <div
            className="mb-4 flex h-16 w-16 items-center justify-center rounded-2xl border border-emerald-300/35 bg-emerald-500/25 text-emerald-200 shadow-sm"
            aria-hidden="true"
          >
            <FarmIcon name="sprout" className="h-9 w-9" />
          </div>
          <h1 className="text-3xl font-extrabold tracking-tight text-white">
            Farm Manager
          </h1>
          <p className="mt-2 text-base font-medium text-slate-100/90">
            Track livestock, crops, sales, expenses, and reminders — built for the field.
          </p>
        </div>

        {error && (
          <div
            role="alert"
            className="mb-5 rounded-2xl border border-red-400/60 bg-red-950/75 px-4 py-3 text-sm font-semibold text-red-100"
          >
            {error}
          </div>
        )}

        <button
          type="button"
          onClick={handleGoogleSignIn}
          disabled={submitting}
          aria-label="Continue with Google"
          className="flex min-h-14 w-full cursor-pointer items-center justify-center gap-3 rounded-2xl border border-white/80 bg-white px-5 py-3.5 text-base font-extrabold text-slate-950 shadow-md transition-colors hover:bg-emerald-50 active:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-65"
        >
          <span
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-white"
            aria-hidden="true"
          >
            <svg viewBox="0 0 24 24" className="h-5 w-5">
              <path
                fill="#4285F4"
                d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.3h6.45a5.52 5.52 0 0 1-2.39 3.62v3h3.87c2.26-2.08 3.56-5.15 3.56-8.65Z"
              />
              <path
                fill="#34A853"
                d="M12 24c3.24 0 5.95-1.07 7.93-2.9l-3.87-3c-1.07.72-2.45 1.15-4.06 1.15-3.12 0-5.77-2.11-6.72-4.95H1.28v3.1A12 12 0 0 0 12 24Z"
              />
              <path
                fill="#FBBC05"
                d="M5.28 14.3a7.2 7.2 0 0 1 0-4.6V6.6H1.28a12 12 0 0 0 0 10.8l4-3.1Z"
              />
              <path
                fill="#EA4335"
                d="M12 4.75c1.76 0 3.35.61 4.6 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.28 6.6l4 3.1c.95-2.84 3.6-4.95 6.72-4.95Z"
              />
            </svg>
          </span>
          <span>{submitting ? 'Connecting to Google…' : 'Continue with Google'}</span>
        </button>

        <section
          aria-label="Offline access information"
          className="mt-6 rounded-2xl border border-white/15 bg-white/[0.08] p-4 text-left"
        >
          <div className="flex items-center gap-2 text-sm font-bold text-emerald-200">
            <WifiOff className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Works Offline After First Sign-In</span>
          </div>
          <p className="mt-1.5 text-sm leading-relaxed text-slate-100/90">
            Sign in once while connected to the internet. Your farm records stay saved locally on
            this device with zero signal and sync automatically when coverage returns.
          </p>
        </section>
      </Glass>
    </main>
  );
}
