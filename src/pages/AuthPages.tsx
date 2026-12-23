import { useEffect, useState } from 'react'
import { getProfiledStaff, loadSavedProfiles, saveUserProfileRecord, setCurrentUser } from '../services/storage'
import { useNavigate } from 'react-router-dom'
import { CheckCircle2, Eye, EyeOff, LockKeyhole, Delete, ArrowLeft, X } from 'lucide-react'
import type { Role } from '../types/domain'

const getActiveStaff = () => getProfiledStaff().filter((member) => member.status === 'Active')

export function LoginPage() {
  const navigate = useNavigate()
  const [staff, setStaff] = useState(getActiveStaff)
  const [show, setShow] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(false)
  const [email, setEmail] = useState(() => staff.find((member) => member.role === 'Super Admin')?.email ?? staff[0]?.email ?? '')
  const [password, setPassword] = useState('manager')
  const [resetOpen, setResetOpen] = useState(false)
  const [resetEmail, setResetEmail] = useState(() => staff.find((member) => member.role === 'Super Admin')?.email ?? staff[0]?.email ?? '')
  const [resetMessage, setResetMessage] = useState<{ ok: boolean; text: string } | null>(null)
  useEffect(() => {
    const refreshStaff = () => setStaff(getActiveStaff())
    window.addEventListener('cr-state-change', refreshStaff)
    return () => window.removeEventListener('cr-state-change', refreshStaff)
  }, [])
  const handleResetPassword = (e: React.FormEvent) => {
    e.preventDefault()
    const account = staff.find((m) => m.email.toLowerCase() === resetEmail.trim().toLowerCase())
    if (!account) {
      setResetMessage({ ok: false, text: 'No staff account matches that email address on this device.' })
      return
    }
    const existing = loadSavedProfiles()[account.id]
    saveUserProfileRecord({
      id: account.id,
      name: existing?.name || account.name,
      role: account.role as Role,
      email: existing?.email || account.email,
      ...existing,
      password: 'manager',
      updatedAt: new Date().toISOString(),
    })
    setEmail(account.email)
    setPassword('manager')
    setResetMessage({ ok: true, text: `Local password for ${account.name} has been reset to the default access password (manager).` })
  }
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
      navigate(saved?.defaultRoute || '/app/overview')
    }, 650)
  }
  return <div className="login-page">
    <aside className="login-aside"><div className="login-brand"><div className="brand-mark large">CR</div><div><strong>CR Cosmetics</strong><span>Retail operating system</span></div></div><div className="login-copy"><span>CR COSMETICS</span><h1>Retail operations,<br />one clear view.</h1><p>Sales, inventory, suppliers and customer records across the store.</p></div><div className="login-status"><i /> CR Cosmetics</div></aside>
    <main className="login-main"><form className="login-card" onSubmit={login}>
      <div className="login-mobile-brand"><div className="brand-mark">CR</div><strong>CR Cosmetics</strong></div>
      <h2>Welcome back</h2><p className="muted">Sign in to manage CR Cosmetics</p>
      {error && <div className="form-alert">The username or password is incorrect. Check the details and try again.</div>}
      <label>Email or username<input type="text" value={email} onChange={e => setEmail(e.target.value)} required /></label>
      <label>Password<div className="password-field"><input type={show ? 'text' : 'password'} value={password} onChange={e => setPassword(e.target.value)} required /><button type="button" onClick={() => setShow(!show)} aria-label={show ? 'Hide password' : 'Show password'}>{show ? <EyeOff size={18} /> : <Eye size={18} />}</button></div></label>
      <div className="login-options"><label className="check"><input type="checkbox" defaultChecked /> Remember this device</label><button type="button" className="text-btn" onClick={() => { setResetEmail(email); setResetMessage(null); setResetOpen(true) }}>Forgot password?</button></div>
      <button className="primary-btn login-submit" disabled={loading}>{loading ? 'Signing in…' : 'Sign in'}</button>
      <button type="button" className="cashier-link" onClick={() => navigate('/cashier-login')}><LockKeyhole size={16} /> Open cashier PIN login</button>
    </form></main>
    {resetOpen && (
      <div className="u-modal-backdrop" onClick={() => setResetOpen(false)}>
        <section className="u-modal" onClick={(e) => e.stopPropagation()}>
          <div className="u-modal-head">
            <div>
              <span className="u-eyebrow">Local account recovery</span>
              <h2>Reset password</h2>
            </div>
            <button type="button" className="u-icon-circle" onClick={() => setResetOpen(false)} aria-label="Close"><X size={17} /></button>
          </div>
          <p style={{ margin: 0, fontSize: 12.5, color: 'var(--muted)' }}>
            Enter your staff email to restore the default local sign-in password on this terminal.
          </p>
          <form onSubmit={handleResetPassword} className="u-form-stack">
            <label className="u-field">
              Staff email address
              <input className="u-input" type="email" required value={resetEmail} onChange={(e) => setResetEmail(e.target.value)} placeholder="name@email.com" />
            </label>
            {resetMessage && (
              <div className={`u-alert ${resetMessage.ok ? 'success' : 'rose'}`}>
                {resetMessage.ok && <CheckCircle2 size={16} />} {resetMessage.text}
              </div>
            )}
            <div className="u-modal-actions">
              <button type="button" className="u-btn u-btn-soft" onClick={() => setResetOpen(false)}>Close</button>
              <button type="submit" className="u-btn u-btn-primary">Reset password</button>
            </div>
          </form>
        </section>
      </div>
    )}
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
      {error && <div className="pin-error">{attempts >= 3 ? 'Register locked after 3 unsuccessful attempts. Ask a manager to unlock it.' : pin.length === 0 ? 'Invalid PIN. Try the local access PIN 123456.' : 'Enter all 6 digits to continue.'}</div>}
      <div className="keypad">{['1', '2', '3', '4', '5', '6', '7', '8', '9'].map(n => <button key={n} onClick={() => add(n)}>{n}</button>)}<button onClick={() => setPin('')} className="key-action">Clear</button><button onClick={() => add('0')}>0</button><button onClick={() => setPin(pin.slice(0, -1))} className="key-action" aria-label="Backspace"><Delete size={22} /></button></div>
      <button className="primary-btn pin-submit" onClick={submit}>Start shift</button>
    </section></main>
  </div>
}
