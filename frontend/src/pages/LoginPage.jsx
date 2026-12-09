import { useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { api, auth } from '../api/api.js';

// Login and registration on one page (toggle between the two modes).
export default function LoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const [mode, setMode] = useState('login');
  const [form, setForm] = useState({ name: '', email: '', password: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  if (auth.token()) return <Navigate to="/" replace />;

  const update = (field) => (e) => setForm({ ...form, [field]: e.target.value });

  async function submit(e) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const result =
        mode === 'login'
          ? await api.login(form.email, form.password)
          : await api.register(form.name, form.email, form.password);
      auth.save(result);
      navigate(location.state?.from || '/', { replace: true });
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  const isLogin = mode === 'login';
  return (
    <div className="card auth-card">
      <h1>{isLogin ? 'Customer login' : 'Create an account'}</h1>
      <p className="muted">{isLogin ? 'Log in to book your movie seats.' : 'Register to start booking.'}</p>
      <form onSubmit={submit} className="form">
        {!isLogin && (
          <label>
            Name
            <input value={form.name} onChange={update('name')} required minLength={2} maxLength={80} autoComplete="name" />
          </label>
        )}
        <label>
          Email
          <input type="email" value={form.email} onChange={update('email')} required autoComplete="email" />
        </label>
        <label>
          Password
          <input
            type="password"
            value={form.password}
            onChange={update('password')}
            required
            minLength={8}
            maxLength={128}
            autoComplete={isLogin ? 'current-password' : 'new-password'}
          />
        </label>
        {error && <p className="alert alert-error" role="alert">{error}</p>}
        <button className="btn btn-primary" disabled={busy}>
          {busy ? 'Please wait…' : isLogin ? 'Log in' : 'Register'}
        </button>
      </form>
      <p className="small">
        {isLogin ? "Don't have an account? " : 'Already registered? '}
        <button type="button" className="btn-inline" onClick={() => { setMode(isLogin ? 'register' : 'login'); setError(''); }}>
          {isLogin ? 'Register' : 'Log in'}
        </button>
      </p>
      {isLogin && <p className="muted small">Demo account (after <code>npm run seed</code>): see README.</p>}
    </div>
  );
}
