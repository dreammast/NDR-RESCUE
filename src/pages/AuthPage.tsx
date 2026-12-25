import { useState, type FormEvent } from 'react';
import { ShieldCheck } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { ErrorBanner } from '../components/ui';

export function AuthPage() {
  const { setupRequired, login, setupAdmin } = useAuth();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      if (setupRequired) {
        await setupAdmin(name, email, password);
      } else {
        await login(email, password);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-center items-center p-4">
      <div className="w-full max-w-md bg-white border border-slate-200 rounded-md p-7">
        <div className="flex items-center gap-2.5 mb-5">
          <div className="w-8 h-8 rounded bg-slate-900 text-white flex items-center justify-center font-display font-bold text-sm">
            D
          </div>
          <div>
            <div className="font-display text-sm font-bold tracking-tight text-slate-900">DELLIVERY</div>
            <div className="text-xs text-slate-500">NDR Rescue Operations Platform</div>
          </div>
        </div>

        <h1 className="text-lg font-semibold text-slate-900">
          {setupRequired ? 'Create Administrator Account' : 'Sign in to Operations'}
        </h1>
        <p className="mt-1 text-sm text-slate-500">
          {setupRequired
            ? 'First-run workspace setup. Claim your administrator account to connect the TMS sandbox and manage NDR recoveries.'
            : 'Enter your operations credentials to access shipment recovery and customer conversations.'}
        </p>

        {error ? (
          <div className="mt-4">
            <ErrorBanner message={error} />
          </div>
        ) : null}

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          {setupRequired ? (
            <div>
              <label htmlFor="auth-name" className="block text-xs font-medium text-slate-700 mb-1">
                Full Name
              </label>
              <input
                id="auth-name"
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Priya Nair"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-700"
              />
            </div>
          ) : null}

          <div>
            <label htmlFor="auth-email" className="block text-xs font-medium text-slate-700 mb-1">
              Work Email
            </label>
            <input
              id="auth-email"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="ops@dellivery.in"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-700"
            />
          </div>

          <div>
            <label htmlFor="auth-password" className="block text-xs font-medium text-slate-700 mb-1">
              Password
            </label>
            <input
              id="auth-password"
              type="password"
              required
              minLength={setupRequired ? 8 : 1}
              autoComplete={setupRequired ? 'new-password' : 'current-password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={setupRequired ? 'Minimum 8 characters' : 'Enter password'}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-700"
            />
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full py-2.5 px-4 bg-blue-700 hover:bg-blue-800 disabled:opacity-60 text-white text-sm font-medium rounded-md transition-colors"
          >
            {submitting
              ? (setupRequired ? 'Creating Account...' : 'Signing in...')
              : (setupRequired ? 'Complete Setup & Open Dashboard' : 'Sign in')}
          </button>
        </form>

        <div className="mt-5 pt-4 border-t border-slate-100 flex items-start gap-2 text-xs text-slate-500">
          <ShieldCheck className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" aria-hidden="true" />
          <span>Passwords are hashed with scrypt on the server and sessions use short-lived in-memory bearer tokens.</span>
        </div>
      </div>
    </div>
  );
}
