import { useEffect, useState } from 'react'
import { getProfiledStaff, loadSavedProfiles, setCurrentUser } from '../services/storage'
import { useNavigate, useLocation } from 'react-router-dom'
import { Eye, EyeOff, LockKeyhole, Delete, ArrowLeft } from 'lucide-react'
import type { Role } from '../types/domain'

const getActiveStaff = () => getProfiledStaff().filter((member) => member.status === 'Active')

export function LoginPage() {
  const navigate = useNavigate()
  const location = useLocation()
  const [staff, setStaff] = useState(getActiveStaff)
  const [show, setShow] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(false)
  const [email, setEmail] = useState(() => staff.find((member) => member.role === 'Super Admin')?.email ?? staff[0]?.email ?? '')
  const [password, setPassword] = useState('')
  useEffect(() => {
    const refreshStaff = () => setStaff(getActiveStaff())
    window.addEventListener('cr-state-change', refreshStaff)
    return () => window.removeEventListener('cr-state-change', refreshStaff)
  }, [])
  const login = (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)
    setError(false)
    setTimeout(() => {
      const account = staff.find((member) => member.email.toLowerCase() === email.trim().toLowerCase())
      const savedProfiles = loadSavedProfiles()
      const saved = account ? savedProfiles[account.id] : undefined
      const expectedPassword = saved?.password || 'manager'
      if (!account || password !== expectedPassword) {
        setLoading(false)
        setError(true)
        return
      }
      setCurrentUser({ id: account.id, name: saved?.name || account.name, role: account.role as Role, email: saved?.email || account.email })
      setLoading(false)
      const requested = (location.state as { from?: string } | null)?.from
      const destination = requested && (requested.startsWith('/app') || requested.startsWith('/pos')) ? requested : saved?.defaultRoute || '/app/overview'
      navigate(destination, { replace: true })
    }, 650)
  }
  return <div className="login-page">
    <aside className="login-aside"><div className="login-brand"><div className="brand-mark large">CR</div><div><strong>CR Cosmetics</strong><span>Retail operating system</span></div></div><div className="login-copy"><span>CR COSMETICS</span><h1>Retail operations,<br />one clear view.</h1><p>Sales, inventory, suppliers and customer records across the store.</p></div><div className="login-status"><i /> CR Cosmetics</div></aside>
    <main className="login-main"><form className="login-card" onSubmit={login}>
      <div className="login-mobile-brand"><div className="brand-mark">CR</div><strong>CR Cosmetics</strong></div>
      <h2>Welcome back</h2><p className="muted">Sign in to manage CR Cosmetics</p>
      {error && <div className="form-alert" role="alert">The email or password is incorrect. Check the details and try again.</div>}
      <label>Email or username<input type="text" autoComplete="username" value={email} onChange={e => setEmail(e.target.value)} required /></label>
      <label>Password<div className="password-field"><input type={show ? 'text' : 'password'} autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} required /><button type="button" onClick={() => setShow(!show)} aria-label={show ? 'Hide password' : 'Show password'}>{show ? <EyeOff size={18} /> : <Eye size={18} />}</button></div></label>
      <div className="login-options"><span className="login-device-note">Staff access is local to this device. Contact your store administrator if you need help signing in.</span></div>
      <button className="primary-btn login-submit" disabled={loading}>{loading ? 'Signing in…' : 'Sign in'}</button>
      <button type="button" className="cashier-link" onClick={() => navigate('/cashier-login')}><LockKeyhole size={16} /> Open cashier PIN login</button>
    </form></main>
  </div>
}

export function CashierLoginPage() {
  const navigate = useNavigate()
  const [loginNow] = useState(() => new Date())
  const [staff, setStaff] = useState(getActiveStaff)
  const [pin, setPin] = useState('')
  const [error, setError] = useState(false)
  const [attempts, setAttempts] = useState(0)
  const [cashierId, setCashierId] = useState(() => staff.find((member) => member.role === 'Cashier')?.id ?? staff[0]?.id ?? '')
  const cashier = staff.find((member) => member.id === cashierId)?.name ?? ''
  useEffect(() => {
    const refreshStaff = () => {
      const next = getActiveStaff()
      setStaff(next)
      setCashierId((current) => next.some((member) => member.id === current) ? current : (next.find((member) => member.role === 'Cashier')?.id ?? next[0]?.id ?? ''))
    }
    window.addEventListener('cr-state-change', refreshStaff)
    return () => window.removeEventListener('cr-state-change', refreshStaff)
  }, [])
  const add = (n: string) => { if (attempts >= 3) return; if (pin.length < 6) setPin(pin + n); setError(false) }
  const submit = () => {
    if (attempts >= 3) { setError(true); return }
    const account = staff.find((member) => member.id === cashierId)
    const saved = account ? loadSavedProfiles()[account.id] : undefined
    const expectedPin = saved?.pin || '123456'
    if (pin.length === 6 && pin === expectedPin) {
      setCurrentUser(account ? { id: account.id, name: saved?.name || account.name, role: 'Cashier', email: saved?.email || account.email } : { id: 'pos-cashier', name: cashier, role: 'Cashier' })
      navigate('/pos')
    } else {
      setAttempts(attempts + 1)
      setPin('')
      setError(true)
    }
  }
  useEffect(() => { const key = (event: KeyboardEvent) => { if (/^[0-9]$/.test(event.key)) add(event.key); if (event.key === 'Backspace') setPin(pin.slice(0, -1)); if (event.key === 'Escape') setPin(''); if (event.key === 'Enter') submit() }; window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key) })
  return <div className="cashier-login">
    <header><button className="u-icon-circle" onClick={() => navigate('/login')} aria-label="Back"><ArrowLeft size={19} /></button><div className="login-brand"><div className="brand-mark">CR</div><div><strong>CR Cosmetics</strong><span>Cashier login</span></div></div><div className="pin-clock"><strong>CR Cosmetics</strong><span>{loginNow.toLocaleDateString('en-GH', { day: '2-digit', month: 'short', year: 'numeric' })} · {loginNow.toLocaleTimeString('en-GH', { hour: '2-digit', minute: '2-digit' })}</span></div></header>
    <main><section className="pin-panel"><div className="cashier-select"><span>Cashier</span><select aria-label="Cashier" value={cashierId} onChange={e => setCashierId(e.target.value)}>{staff.map((member) => <option key={member.id} value={member.id}>{member.name} · {member.role}</option>)}</select></div>
      <label>Enter your 6-digit PIN</label><div className="pin-dots" aria-label={`${pin.length} of 6 digits entered`}>{[0, 1, 2, 3, 4, 5].map(i => <i key={i} className={i < pin.length ? 'filled' : ''} />)}</div>
      {error && <div className="pin-error" role="alert">{attempts >= 3 ? 'Register locked after 3 unsuccessful attempts. Ask a manager to unlock it.' : 'Incorrect PIN. Check your PIN and try again.'}</div>}
      <div className="keypad">{['1', '2', '3', '4', '5', '6', '7', '8', '9'].map(n => <button key={n} onClick={() => add(n)}>{n}</button>)}<button onClick={() => setPin('')} className="key-action">Clear</button><button onClick={() => add('0')}>0</button><button onClick={() => setPin(pin.slice(0, -1))} className="key-action" aria-label="Backspace"><Delete size={22} /></button></div>
      <button className="primary-btn pin-submit" onClick={submit}>Start shift</button>
    </section></main>
  </div>
}
