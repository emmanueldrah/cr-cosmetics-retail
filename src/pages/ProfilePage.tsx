import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { CheckCircle2, Eye, EyeOff, KeyRound, LogOut, Save, ShieldCheck, SlidersHorizontal, Trash2, UserRound } from 'lucide-react'
import { loadState, removeProfileAvatar, saveCurrentUserProfile, setCurrentUser, uploadProfileAvatar } from '../services/storage'

type Section = 'account' | 'security' | 'preferences'
type Notice = { kind: 'success' | 'error'; message: string }
const MAX_PHOTO_BYTES = 6 * 1024 * 1024

function initials(value: string) {
  return value.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join('').toUpperCase() || 'CR'
}

function titleFor(role?: string, title?: string) {
  return title?.trim() || role || 'Store team member'
}

export default function ProfilePage() {
  const navigate = useNavigate()
  const [state, setState] = useState(loadState)
  const [section, setSection] = useState<Section>('account')
  const [notice, setNotice] = useState<Notice | null>(null)
  const [photoBusy, setPhotoBusy] = useState(false)
  const [showPassword, setShowPassword] = useState(false)
  const user = state.user
  const [account, setAccount] = useState(() => ({ name: user?.name ?? '', jobTitle: user?.jobTitle ?? '', email: user?.email ?? '', phone: user?.phone ?? '', bio: user?.bio ?? '' }))
  const [password, setPassword] = useState({ current: '', next: '', confirm: '' })
  const [pin, setPin] = useState({ next: '', confirm: '' })
  const [preferences, setPreferences] = useState(() => ({ defaultRoute: user?.defaultRoute ?? '/app/overview', compactSidebar: Boolean(user?.compactSidebar), notifyLowStock: user?.notifyLowStock !== false, notifySales: user?.notifySales !== false }))

  useEffect(() => {
    const sync = () => {
      const fresh = loadState()
      setState(fresh)
      const current = fresh.user
      setAccount({ name: current?.name ?? '', jobTitle: current?.jobTitle ?? '', email: current?.email ?? '', phone: current?.phone ?? '', bio: current?.bio ?? '' })
      setPreferences({ defaultRoute: current?.defaultRoute ?? '/app/overview', compactSidebar: Boolean(current?.compactSidebar), notifyLowStock: current?.notifyLowStock !== false, notifySales: current?.notifySales !== false })
    }
    window.addEventListener('cr-state-change', sync)
    return () => window.removeEventListener('cr-state-change', sync)
  }, [])

  const activity = useMemo(() => user ? state.auditLogs.filter((entry) => entry.actor === user.name).slice(0, 5) : [], [state.auditLogs, user])

  async function saveAccount(event: React.FormEvent) {
    event.preventDefault()
    const name = account.name.trim()
    const email = account.email.trim().toLowerCase()
    if (!name) return setNotice({ kind: 'error', message: 'Enter the name that should appear on receipts and activity records.' })
    if (!email) return setNotice({ kind: 'error', message: 'Enter an email address for this account.' })
    if (state.staff.some((member) => member.id !== user?.id && member.email.trim().toLowerCase() === email)) return setNotice({ kind: 'error', message: 'That email address already belongs to another staff account.' })
    try {
      await saveCurrentUserProfile({ name, email, jobTitle: account.jobTitle.trim() || null, phone: account.phone.trim() || null, bio: account.bio.trim() || null }, 'Profile details updated')
      setNotice({ kind: 'success', message: 'Your profile details have been saved.' })
    } catch (error) {
      setNotice({ kind: 'error', message: error instanceof Error ? error.message : 'The profile could not be saved.' })
    }
  }

  async function savePassword(event: React.FormEvent) {
    event.preventDefault()
    if (password.next !== password.confirm) return setNotice({ kind: 'error', message: 'The new passwords do not match.' })
    if (password.next.length < 14) return setNotice({ kind: 'error', message: 'New passwords must contain at least 14 characters.' })
    try {
      const response = await fetch('/api/profile/password', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ currentPassword: password.current, newPassword: password.next }),
      })
      const payload = await response.json().catch(() => null) as { error?: string } | null
      if (!response.ok) throw new Error(payload?.error || 'The password could not be updated.')
      setPassword({ current: '', next: '', confirm: '' })
      setNotice({ kind: 'success', message: 'Your sign-in password has been updated.' })
    } catch (error) {
      setNotice({ kind: 'error', message: error instanceof Error ? error.message : 'The password could not be updated.' })
    }
  }

  const savePin = (event: React.FormEvent) => {
    event.preventDefault()
    setPin({ next: '', confirm: '' })
    setNotice({ kind: 'error', message: 'Cashier PIN sign-in is disabled. Sign in with your email and password instead.' })
  }

  async function savePreferences(event: React.FormEvent) {
    event.preventDefault()
    try {
      await saveCurrentUserProfile(preferences, 'Profile preferences updated')
      setNotice({ kind: 'success', message: 'Your workspace preferences have been saved.' })
    } catch (error) {
      setNotice({ kind: 'error', message: error instanceof Error ? error.message : 'The preferences could not be saved.' })
    }
  }

  const changePhoto = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0]
    event.currentTarget.value = ''
    if (!file || !user) return
    if (!file.type.startsWith('image/')) return setNotice({ kind: 'error', message: 'Choose an image file in JPG, PNG, WebP, GIF, or AVIF format.' })
    if (file.size > MAX_PHOTO_BYTES) return setNotice({ kind: 'error', message: 'Choose an image smaller than 6 MB.' })
    setPhotoBusy(true)
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result))
        reader.onerror = () => reject(new Error('The selected image could not be read.'))
        reader.readAsDataURL(file)
      })
      await uploadProfileAvatar(user.id, dataUrl)
      setNotice({ kind: 'success', message: 'Your profile photo has been updated.' })
    } catch (error) {
      setNotice({ kind: 'error', message: error instanceof Error ? error.message : 'The profile photo could not be saved. Please try again.' })
    } finally {
      setPhotoBusy(false)
    }
  }

  const clearPhoto = async () => {
    if (!user) return
    setPhotoBusy(true)
    try {
      await removeProfileAvatar(user.id)
      setNotice({ kind: 'success', message: 'Your profile photo has been removed.' })
    } catch {
      setNotice({ kind: 'error', message: 'The profile photo could not be removed. Please try again.' })
    } finally {
      setPhotoBusy(false)
    }
  }

  if (!user) return null
  const avatar = user.avatar

  return <div className="profile-v2">
    <header className="profile-v2__hero">
      <div className="profile-v2__avatar">{avatar ? <img src={avatar} alt={`${user.name}'s profile`} /> : <span>{initials(user.name)}</span>}</div>
      <div><span className="profile-v2__eyebrow">My account</span><h2>{user.name}</h2><p>{titleFor(user.role, user.jobTitle)} · {user.email || 'No email saved'}</p></div>
      <button className="profile-v2__signout" type="button" onClick={() => { setCurrentUser(null); navigate('/login') }}><LogOut size={16} /> Sign out</button>
    </header>
    <div className="profile-v2__layout">
      <aside className="profile-v2__nav" aria-label="Profile sections"><button className={section === 'account' ? 'active' : ''} type="button" onClick={() => { setSection('account'); setNotice(null) }}><UserRound size={17} /> Account</button><button className={section === 'security' ? 'active' : ''} type="button" onClick={() => { setSection('security'); setNotice(null) }}><ShieldCheck size={17} /> Security</button><button className={section === 'preferences' ? 'active' : ''} type="button" onClick={() => { setSection('preferences'); setNotice(null) }}><SlidersHorizontal size={17} /> Preferences</button></aside>
      <main className="profile-v2__content">
        {notice && <div className={`profile-v2__notice ${notice.kind}`} role="status"><CheckCircle2 size={17} /> {notice.message}</div>}
        {section === 'account' && <form className="profile-v2__card" onSubmit={saveAccount}>
          <div className="profile-v2__heading"><div><h3>Personal details</h3><p>Keep your account identity current across the retail workspace.</p></div></div>
          <div className="profile-v2__photo-row"><div className="profile-v2__photo-preview">{avatar ? <img src={avatar} alt="" /> : <span>{initials(user.name)}</span>}</div><div><strong>Profile photo</strong><p>Use a clear portrait. Images are stored on this local retail system.</p><div className="profile-v2__photo-actions"><input className="profile-v2__upload-input" type="file" accept="image/jpeg,image/png,image/webp,image/gif,image/avif" aria-label="Upload profile photo" onChange={(event) => void changePhoto(event)} disabled={photoBusy} />{avatar && <button className="profile-v2__secondary" type="button" onClick={() => void clearPhoto()} disabled={photoBusy}><Trash2 size={15} /> Remove</button>}</div></div></div>
          <div className="profile-v2__fields"><label>Full name<input required value={account.name} onChange={(event) => setAccount({ ...account, name: event.target.value })} /></label><label>Job title<input value={account.jobTitle} onChange={(event) => setAccount({ ...account, jobTitle: event.target.value })} placeholder="e.g. Store manager" /></label><label>Email address<input required type="email" value={account.email} onChange={(event) => setAccount({ ...account, email: event.target.value })} /></label><label>Phone number<input type="tel" value={account.phone} onChange={(event) => setAccount({ ...account, phone: event.target.value })} placeholder="024 000 0000" /></label><label className="span-2">Shift note<textarea rows={3} value={account.bio} onChange={(event) => setAccount({ ...account, bio: event.target.value })} placeholder="A short note visible only in your profile." /></label></div>
          <footer><button className="profile-v2__primary" type="submit"><Save size={15} /> Save changes</button></footer>
        </form>}
        {section === 'security' && <div className="profile-v2__stack">
          <form className="profile-v2__card" onSubmit={savePassword}><div className="profile-v2__heading"><div><h3>Sign-in password</h3><p>Use a password of at least 14 characters for this account.</p></div><KeyRound size={22} /></div><div className="profile-v2__fields"><label className="span-2">Current password<div className="profile-v2__secret"><input required type={showPassword ? 'text' : 'password'} value={password.current} onChange={(event) => setPassword({ ...password, current: event.target.value })} /><button type="button" onClick={() => setShowPassword((visible) => !visible)} aria-label="Show or hide password">{showPassword ? <EyeOff size={17} /> : <Eye size={17} />}</button></div></label><label>New password<input required minLength={14} type={showPassword ? 'text' : 'password'} value={password.next} onChange={(event) => setPassword({ ...password, next: event.target.value })} /></label><label>Confirm new password<input required minLength={14} type={showPassword ? 'text' : 'password'} value={password.confirm} onChange={(event) => setPassword({ ...password, confirm: event.target.value })} /></label></div><footer><button className="profile-v2__primary" type="submit"><Save size={15} /> Update password</button></footer></form>
          <form className="profile-v2__card" onSubmit={savePin}><div className="profile-v2__heading"><div><h3>POS access PIN</h3><p>Set a separate six-digit PIN for fast register access.</p></div><ShieldCheck size={22} /></div><div className="profile-v2__fields"><label>New six-digit PIN<input required inputMode="numeric" pattern="[0-9]{6}" maxLength={6} type="password" value={pin.next} onChange={(event) => setPin({ ...pin, next: event.target.value.replace(/\D/g, '').slice(0, 6) })} /></label><label>Confirm PIN<input required inputMode="numeric" pattern="[0-9]{6}" maxLength={6} type="password" value={pin.confirm} onChange={(event) => setPin({ ...pin, confirm: event.target.value.replace(/\D/g, '').slice(0, 6) })} /></label></div><footer><button className="profile-v2__primary" type="submit"><Save size={15} /> Update POS PIN</button></footer></form>
        </div>}
        {section === 'preferences' && <form className="profile-v2__card" onSubmit={savePreferences}><div className="profile-v2__heading"><div><h3>Workspace preferences</h3><p>These choices follow your account on this shared terminal.</p></div></div><label className="profile-v2__select">Open after sign-in<select value={preferences.defaultRoute} onChange={(event) => setPreferences({ ...preferences, defaultRoute: event.target.value as '/app/overview' | '/pos' })}><option value="/app/overview">Shop overview</option><option value="/pos">Point of sale</option></select></label><label className="profile-v2__toggle"><span><strong>Compact sidebar</strong><small>Start with a narrower navigation rail.</small></span><input type="checkbox" checked={preferences.compactSidebar} onChange={(event) => setPreferences({ ...preferences, compactSidebar: event.target.checked })} /></label><label className="profile-v2__toggle"><span><strong>Low-stock alerts</strong><small>Show stock threshold warnings in your notification list.</small></span><input type="checkbox" checked={preferences.notifyLowStock} onChange={(event) => setPreferences({ ...preferences, notifyLowStock: event.target.checked })} /></label><label className="profile-v2__toggle"><span><strong>Sales alerts</strong><small>Show sale-completion updates in your notification list.</small></span><input type="checkbox" checked={preferences.notifySales} onChange={(event) => setPreferences({ ...preferences, notifySales: event.target.checked })} /></label><footer><button className="profile-v2__primary" type="submit"><Save size={15} /> Save preferences</button></footer></form>}
      </main>
    </div>
    {activity.length > 0 && <section className="profile-v2__activity"><h3>Recent account activity</h3>{activity.map((entry) => <div key={entry.id}><span>{entry.action}</span><time>{new Date(entry.createdAt).toLocaleString('en-GH', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}</time></div>)}</section>}
  </div>
}
