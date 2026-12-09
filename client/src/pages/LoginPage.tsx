import { useState, type FormEvent } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import PageTitle from '../components/PageTitle';

export default function LoginPage() {
  const { user, loading, login, signup } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const from =
    (location.state as { from?: string } | null)?.from &&
    typeof (location.state as { from?: string }).from === 'string'
      ? (location.state as { from: string }).from
      : '/';

  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (!loading && user) {
    return <Navigate to={from || '/'} replace />;
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      if (mode === 'login') {
        await login(email.trim(), password);
      } else {
        await signup({
          username: username.trim(),
          email: email.trim(),
          displayName: displayName.trim() || undefined,
          password,
        });
      }
      navigate(from || '/', { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="page auth-page">
      <PageTitle>{mode === 'login' ? 'Log in' : 'Create account'}</PageTitle>
      <p className="muted auth-lead">
        Draft history, My Team, and survivor picks stay with your BLITZ account.
      </p>

      <form className="auth-card form-grid" onSubmit={onSubmit}>
        {mode === 'signup' && (
          <>
            <label>
              Username
              <input
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                autoComplete="username"
                required
                minLength={3}
              />
            </label>
            <label>
              Display name
              <input
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                autoComplete="nickname"
                placeholder="Optional"
              />
            </label>
          </>
        )}
        <label className="full-width">
          {mode === 'login' ? 'Email or username' : 'Email'}
          <input
            type={mode === 'signup' ? 'email' : 'text'}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete={mode === 'signup' ? 'email' : 'username'}
            required
          />
        </label>
        <label className="full-width">
          Password
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
            required
            minLength={6}
          />
        </label>

        {error && <p className="auth-error full-width">{error}</p>}

        <div className="auth-actions full-width">
          <button type="submit" className="button" disabled={busy}>
            {busy ? 'Working…' : mode === 'login' ? 'Log in' : 'Sign up'}
          </button>
          <button
            type="button"
            className="button secondary"
            disabled={busy}
            onClick={() => {
              setMode((m) => (m === 'login' ? 'signup' : 'login'));
              setError(null);
            }}
          >
            {mode === 'login' ? 'Need an account?' : 'Have an account?'}
          </button>
        </div>
      </form>

      <p className="muted auth-footer">
        <Link to="/">Back to home</Link>
      </p>
    </div>
  );
}
