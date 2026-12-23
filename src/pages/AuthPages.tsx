import { useState } from 'react'
import { refreshStorage } from '../services/storage'
import { useNavigate, useLocation } from 'react-router-dom'
import { Eye, EyeOff, LockKeyhole, ArrowLeft } from 'lucide-react'

export function LoginPage() {
  const navigate = useNavigate()
  const location = useLocation()
  const [show, setShow] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const login = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)
    setError('')
    try {
      const response = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email, password }),
      })
      if (!response.ok) {
        const payload = await response.json().catch(() => null) as { error?: string } | null
        throw new Error(payload?.error || 'Unable to sign in.')
      }
      await refreshStorage()
      const requested = (location.state as { from?: string } | null)?.from
      const destination = requested && (requested.startsWith('/app') || requested.startsWith('/pos')) ? requested : '/app/overview'
      navigate(destination, { replace: true })
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to sign in.')
    } finally {
      setLoading(false)
    }
  }
  return <div className="login-page">
    <aside className="login-aside"><div className="login-brand"><div className="brand-mark large">CR</div><div><strong>CR Cosmetics</strong><span>Retail operating system</span></div></div><div className="login-copy"><span>CR COSMETICS</span><h1>Retail operations,<br />one clear view.</h1><p>Sales, inventory, suppliers and customer records across the store.</p></div><div className="login-status"><i /> CR Cosmetics</div></aside>
    <main className="login-main"><form className="login-card" onSubmit={login}>
      <div className="login-mobile-brand"><div className="brand-mark">CR</div><strong>CR Cosmetics</strong></div>
      <h2>Welcome back</h2><p className="muted">Sign in to manage CR Cosmetics</p>
      {error && <div className="form-alert" role="alert">{error}</div>}
      <label>Email or username<input type="text" autoComplete="username" value={email} onChange={e => setEmail(e.target.value)} required /></label>
      <label>Password<div className="password-field"><input type={show ? 'text' : 'password'} autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} required /><button type="button" onClick={() => setShow(!show)} aria-label={show ? 'Hide password' : 'Show password'}>{show ? <EyeOff size={18} /> : <Eye size={18} />}</button></div></label>
      <div className="login-options"><span className="login-device-note">Secure staff access is managed by your store administrator.</span></div>
      <button className="primary-btn login-submit" disabled={loading}>{loading ? 'Signing in…' : 'Sign in'}</button>
      <button type="button" className="cashier-link" onClick={() => navigate('/cashier-login')}><LockKeyhole size={16} /> Cashier access</button>
    </form></main>
  </div>
}

export function CashierLoginPage() {
  const navigate = useNavigate()
  return <div className="cashier-login">
    <header><button className="u-icon-circle" onClick={() => navigate('/login')} aria-label="Back"><ArrowLeft size={19} /></button><div className="login-brand"><div className="brand-mark">CR</div><div><strong>CR Cosmetics</strong><span>Cashier access</span></div></div></header>
    <main><section className="pin-panel"><h2>Secure cashier access</h2><p className="muted">PIN login is disabled until sales are handled by server-side transaction endpoints. Sign in with a provisioned staff account instead.</p>
      <button className="primary-btn pin-submit" onClick={() => navigate('/login')}>Go to secure sign in</button>
    </section></main>
  </div>
}
