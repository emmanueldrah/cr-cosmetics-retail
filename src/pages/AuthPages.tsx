import { useEffect, useState } from 'react'
import { loadState, refreshStorage } from '../services/storage'
import { useNavigate, useLocation } from 'react-router-dom'
import { Eye, EyeOff, LockKeyhole, ArrowLeft } from 'lucide-react'
import { canAccessPath, defaultRouteForRole } from '../access'
import type { Role } from '../types/domain'

function postLoginDestination(requested: string | undefined, role: Role | undefined, defaultRoute: string | undefined) {
  const fallback = defaultRoute === '/pos' && canAccessPath(role, '/pos') ? '/pos' : defaultRouteForRole(role)
  if (!requested || !(requested.startsWith('/app') || requested.startsWith('/pos'))) return fallback
  return canAccessPath(role, requested) ? requested : fallback
}

export function LoginPage() {
  const navigate = useNavigate()
  const location = useLocation()
  const [show, setShow] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const notice = (location.state as { notice?: string } | null)?.notice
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
      const user = loadState().user
      if (!user) throw new Error('Signed in, but the workspace could not be loaded. Please try again.')
      const requested = (location.state as { from?: string } | null)?.from
      navigate(postLoginDestination(requested, user.role, user.defaultRoute), { replace: true })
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
      {notice && <div className="form-alert" role="status">{notice}</div>}
      {error && <div className="form-alert" role="alert">{error}</div>}
      <label>Email address<input type="text" autoComplete="username" value={email} onChange={e => setEmail(e.target.value)} required /></label>
      <label>Password<div className="password-field"><input type={show ? 'text' : 'password'} autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} required /><button type="button" onClick={() => setShow(!show)} aria-label={show ? 'Hide password' : 'Show password'}>{show ? <EyeOff size={18} /> : <Eye size={18} />}</button></div></label>
      <div className="login-options"><button type="button" className="text-btn" onClick={() => navigate('/forgot-password')}>Forgot password?</button></div>
      <button className="primary-btn login-submit" disabled={loading}>{loading ? 'Signing in…' : 'Sign in'}</button>
      <button type="button" className="cashier-link" onClick={() => navigate('/cashier-login')}><LockKeyhole size={16} /> Cashier access</button>
    </form></main>
  </div>
}

export function ForgotPasswordPage() {
  const navigate = useNavigate()
  const [email, setEmail] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [sent, setSent] = useState(false)

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    setLoading(true)
    setError('')
    try {
      const response = await fetch('/api/auth/forgot-password', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email }),
      })
      const payload = await response.json().catch(() => null) as { error?: string } | null
      if (!response.ok) throw new Error(payload?.error || 'Unable to request a password reset.')
      setSent(true)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to request a password reset.')
    } finally {
      setLoading(false)
    }
  }

  return <div className="login-page">
    <aside className="login-aside"><div className="login-brand"><div className="brand-mark large">CR</div><div><strong>CR Cosmetics</strong><span>Password recovery</span></div></div></aside>
    <main className="login-main"><form className="login-card" onSubmit={submit}>
      <div className="login-mobile-brand"><div className="brand-mark">CR</div><strong>CR Cosmetics</strong></div>
      <h2>Reset your password</h2>
      {sent ? (
        <>
          <p className="muted">If that account exists and can receive email, a password reset link has been sent.</p>
          <button type="button" className="primary-btn login-submit" onClick={() => navigate('/login')}>Back to sign in</button>
        </>
      ) : (
        <>
          <p className="muted">Enter your staff email to receive a secure reset link.</p>
          {error && <div className="form-alert" role="alert">{error}</div>}
          <label>Email address<input type="email" autoComplete="email" value={email} onChange={event => setEmail(event.target.value)} required /></label>
          <button className="primary-btn login-submit" disabled={loading}>{loading ? 'Sending…' : 'Send reset link'}</button>
          <button type="button" className="cashier-link" onClick={() => navigate('/login')}>Back to sign in</button>
        </>
      )}
    </form></main>
  </div>
}

export function ResetPasswordPage() {
  const navigate = useNavigate()
  const location = useLocation()
  const token = new URLSearchParams(location.search).get('token') || ''
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [show, setShow] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState(false)

  const reset = async (event: React.FormEvent) => {
    event.preventDefault()
    setError('')
    if (password.length < 14) {
      setError('Password must contain at least 14 characters.')
      return
    }
    if (password !== confirm) {
      setError('Passwords do not match.')
      return
    }
    setLoading(true)
    try {
      const response = await fetch('/api/auth/reset-password', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token, password }),
      })
      const payload = await response.json().catch(() => null) as { error?: string } | null
      if (!response.ok) throw new Error(payload?.error || 'Unable to reset password.')
      setDone(true)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to reset password.')
    } finally {
      setLoading(false)
    }
  }

  return <div className="login-page">
    <aside className="login-aside"><div className="login-brand"><div className="brand-mark large">CR</div><div><strong>CR Cosmetics</strong><span>Password recovery</span></div></div></aside>
    <main className="login-main"><form className="login-card" onSubmit={reset}>
      <div className="login-mobile-brand"><div className="brand-mark">CR</div><strong>CR Cosmetics</strong></div>
      <h2>Choose a new password</h2>
      {done ? (
        <>
          <p className="muted">Your password has been updated. Sign in with it to continue.</p>
          <button type="button" className="primary-btn login-submit" onClick={() => navigate('/login')}>Go to sign in</button>
        </>
      ) : (
        <>
          {!token && <div className="form-alert" role="alert">This password reset link is missing or invalid.</div>}
          {error && <div className="form-alert" role="alert">{error}</div>}
          <label>New password<div className="password-field"><input type={show ? 'text' : 'password'} autoComplete="new-password" value={password} onChange={event => setPassword(event.target.value)} required minLength={14} /><button type="button" onClick={() => setShow(!show)} aria-label={show ? 'Hide password' : 'Show password'}>{show ? <EyeOff size={18} /> : <Eye size={18} />}</button></div></label>
          <label>Confirm password<input type={show ? 'text' : 'password'} autoComplete="new-password" value={confirm} onChange={event => setConfirm(event.target.value)} required minLength={14} /></label>
          <button className="primary-btn login-submit" disabled={loading || !token}>{loading ? 'Updating…' : 'Update password'}</button>
          <button type="button" className="cashier-link" onClick={() => navigate('/login')}>Back to sign in</button>
        </>
      )}
    </form></main>
  </div>
}

export function CashierLoginPage() {
  const navigate = useNavigate()
  const [pin, setPin] = useState('')
  const [email, setEmail] = useState('')
  const [showEmail, setShowEmail] = useState(false)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [now, setNow] = useState(() => new Date())

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 30000)
    return () => window.clearInterval(timer)
  }, [])

  const appendDigit = (digit: string) => {
    setError('')
    setPin((current) => (current.length < 6 ? `${current}${digit}` : current))
  }

  const backspace = () => {
    setError('')
    setPin((current) => current.slice(0, -1))
  }

  const clearPin = () => {
    setError('')
    setPin('')
  }

  const submit = async () => {
    if (loading) return
    if (pin.length !== 6) {
      setError('Enter all six digits of your PIN.')
      return
    }
    if (showEmail && email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setError('Enter a valid staff email address.')
      return
    }
    setLoading(true)
    setError('')
    try {
      const response = await fetch('/api/auth/pin-login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ pin, ...(showEmail && email.trim() ? { email: email.trim() } : {}) }),
      })
      const payload = await response.json().catch(() => null) as { error?: string } | null
      if (!response.ok) {
        if (response.status === 409) setShowEmail(true)
        throw new Error(payload?.error || 'Unable to sign in with that PIN.')
      }
      await refreshStorage()
      const user = loadState().user
      if (!user) throw new Error('Signed in, but the workspace could not be loaded. Please try again.')
      const destination = user.defaultRoute === '/pos' && canAccessPath(user.role, '/pos') ? '/pos' : defaultRouteForRole(user.role)
      setPin('')
      navigate(destination, { replace: true })
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to sign in with that PIN.')
      setPin('')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const tag = (event.target as HTMLElement | null)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
      if (/^\d$/.test(event.key)) {
        event.preventDefault()
        appendDigit(event.key)
      } else if (event.key === 'Backspace') {
        event.preventDefault()
        backspace()
      } else if (event.key === 'Escape') {
        clearPin()
      } else if (event.key === 'Enter' && tag !== 'BUTTON') {
        event.preventDefault()
        void submit()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  })

  return <div className="cashier-login">
    <header>
      <button className="u-icon-circle" onClick={() => navigate('/login')} aria-label="Back"><ArrowLeft size={19} /></button>
      <div className="login-brand"><div className="brand-mark">CR</div><div><strong>CR Cosmetics</strong><span>Cashier access</span></div></div>
      <div className="pin-clock"><strong>{now.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}</strong><span>{now.toLocaleDateString('en-GH', { day: '2-digit', month: 'short', year: 'numeric' })}</span></div>
    </header>
    <main><section className="pin-panel">
      <h2>Cashier sign in</h2>
      <p className="muted">Enter your six-digit POS PIN to open the register.</p>
      {error && <p className="pin-error" role="alert">{error}</p>}
      <div className="pin-dots" aria-label={`${pin.length} of 6 PIN digits entered`}>
        {Array.from({ length: 6 }, (_, index) => <i key={index} className={index < pin.length ? 'filled' : ''} />)}
      </div>
      <div className="keypad" role="group" aria-label="PIN keypad">
        {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((digit) => (
          <button key={digit} type="button" onClick={() => appendDigit(digit)}>{digit}</button>
        ))}
        <button type="button" className="key-action" onClick={clearPin}>Clear</button>
        <button type="button" onClick={() => appendDigit('0')}>0</button>
        <button type="button" className="key-action" onClick={backspace}>Del</button>
      </div>
      {showEmail && (
        <label className="cashier-select" style={{ marginTop: 16, marginBottom: 0 }}>
          <span>Staff email</span>
          <input
            className="u-input"
            type="email"
            autoComplete="username"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            placeholder="name@crcosmetics.com"
            aria-label="Staff email address"
          />
        </label>
      )}
      <button type="button" className="primary-btn pin-submit" onClick={() => void submit()} disabled={loading || pin.length !== 6}>
        {loading ? 'Signing in…' : 'Open register'}
      </button>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginTop: 12, flexWrap: 'wrap' }}>
        <button type="button" className="cashier-link" onClick={() => { setShowEmail((value) => !value); setError('') }}>
          {showEmail ? 'Hide email option' : 'Use email with PIN'}
        </button>
        <button type="button" className="cashier-link" onClick={() => navigate('/login')}>Password sign in</button>
      </div>
    </section></main>
  </div>
}
