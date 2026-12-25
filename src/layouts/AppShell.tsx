import { Outlet, NavLink, useLocation, useNavigate } from 'react-router-dom'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  LayoutDashboard,
  ReceiptText,
  Package,
  Boxes,
  ShoppingCart,
  ClipboardList,
  Truck,
  Users,
  ContactRound,
  BarChart3,
  ScrollText,
  Settings,
  Search,
  Bell,
  Wifi,
  WifiOff,
  Menu,
  X,
  LogOut,
  RefreshCw,
  CheckCircle2,
  Crown,
  PanelLeftClose,
  PanelLeftOpen,
  Barcode,
  UserRound,
  TriangleAlert,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import {
  getLastSyncError,
  loadState,
  markAllNotificationsRead,
  markNotificationRead,
  saveCurrentUserProfile,
  setCurrentUser,
  syncPendingTransactions,
  syncRemoteNow,
} from '../services/storage'
import { canAccessPath } from '../access'

interface NavItem {
  label: string
  to: string
  icon: LucideIcon
  match: (pathname: string) => boolean
}

const storeNav: NavItem[] = [
  { label: 'Shop overview', to: '/app/overview', icon: LayoutDashboard, match: (p) => p === '/app/overview' || p === '/app' },
  { label: 'Point of sale', to: '/pos', icon: ShoppingCart, match: (p) => p === '/pos' || p.startsWith('/pos/held-sales') || p.startsWith('/pos/returns') },
  { label: 'Sales & receipts', to: '/app/sales', icon: ReceiptText, match: (p) => p.startsWith('/app/sales') || p.startsWith('/pos/sales') || p.startsWith('/pos/shift-close') },
  { label: 'Product catalogue', to: '/app/products', icon: Package, match: (p) => p.startsWith('/app/products') },
  { label: 'Barcode studio', to: '/app/barcodes', icon: Barcode, match: (p) => p.startsWith('/app/barcodes') },
  { label: 'Stock levels', to: '/app/inventory', icon: Boxes, match: (p) => p.startsWith('/app/inventory') },
  { label: 'Purchase orders', to: '/app/purchases', icon: ClipboardList, match: (p) => p.startsWith('/app/purchases') },
  { label: 'Suppliers', to: '/app/suppliers', icon: Truck, match: (p) => p.startsWith('/app/suppliers') },
  { label: 'Customers', to: '/app/customers', icon: Users, match: (p) => p.startsWith('/app/customers') },
]

const managementNav: NavItem[] = [
  { label: 'Staff', to: '/app/staff', icon: ContactRound, match: (p) => p.startsWith('/app/staff') },
  { label: 'Business reports', to: '/app/reports', icon: BarChart3, match: (p) => p.startsWith('/app/reports') },
  { label: 'Activity log', to: '/app/audit-log', icon: ScrollText, match: (p) => p.startsWith('/app/audit-log') },
  { label: 'My profile', to: '/app/profile', icon: UserRound, match: (p) => p.startsWith('/app/profile') },
  { label: 'Store settings', to: '/app/settings', icon: Settings, match: (p) => p.startsWith('/app/settings') },
]

const pageMeta: Array<{ test: (p: string) => boolean; title: string; subtitle?: string }> = [
  { test: (p) => p === '/app/overview' || p === '/app', title: 'Dashboard' },
  { test: (p) => p === '/pos', title: 'Point of sale' },
  { test: (p) => p.startsWith('/pos/held-sales'), title: 'Held sales' },
  { test: (p) => p.startsWith('/pos/returns'), title: 'Returns & exchanges' },
  { test: (p) => p.startsWith('/pos/shift-close'), title: 'Shift close' },
  { test: (p) => p.startsWith('/app/sales/') || p.startsWith('/pos/sales/'), title: 'Sale receipt' },
  { test: (p) => p.startsWith('/app/sales'), title: 'Sales & receipts' },
  { test: (p) => p.endsWith('/products/new'), title: 'Add product' },
  { test: (p) => p.startsWith('/app/products/') && p.endsWith('/edit'), title: 'Edit product' },
  { test: (p) => p.startsWith('/app/products/'), title: 'Product details' },
  { test: (p) => p.startsWith('/app/products'), title: 'Product catalogue' },
  { test: (p) => p.startsWith('/app/barcodes'), title: 'Barcode studio' },
  { test: (p) => p.startsWith('/app/inventory/movements'), title: 'Stock movements' },
  { test: (p) => p.startsWith('/app/inventory/stock-count'), title: 'Stock count' },
  { test: (p) => p.startsWith('/app/inventory/expiry'), title: 'Expiry tracking' },
  { test: (p) => p.startsWith('/app/inventory'), title: 'Stock levels' },
  { test: (p) => p.startsWith('/app/purchases'), title: 'Purchase orders' },
  { test: (p) => p.startsWith('/app/suppliers'), title: 'Suppliers' },
  { test: (p) => p.startsWith('/app/customers'), title: 'Customers' },
  { test: (p) => p.startsWith('/app/staff'), title: 'Staff' },
  { test: (p) => p.startsWith('/app/reports'), title: 'Business reports' },
  { test: (p) => p.startsWith('/app/audit-log'), title: 'Activity log' },
  { test: (p) => p.startsWith('/app/profile'), title: 'My profile' },
  { test: (p) => p.startsWith('/app/settings'), title: 'Store settings' },
]

function initials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('') || 'CR'
}

function notificationDestination(type: string) {
  const value = type.toLowerCase()
  if (value.includes('stock') || value.includes('inventory') || value.includes('expiry')) return '/app/inventory'
  if (value.includes('purchase') || value.includes('supplier')) return '/app/purchases'
  if (value.includes('customer')) return '/app/customers'
  if (value.includes('staff') || value.includes('team')) return '/app/staff'
  if (value.includes('report')) return '/app/reports'
  if (value.includes('order') || value.includes('sale') || value.includes('payment')) return '/app/sales'
  return '/app/audit-log'
}

export default function AppShell() {
  const [collapsed, setCollapsed] = useState(() => Boolean(loadState().user?.compactSidebar))
  const [mobileOpen, setMobileOpen] = useState(false)
  const [syncOpen, setSyncOpen] = useState(false)
  const [syncMessage, setSyncMessage] = useState<{ text: string; tone: 'success' | 'warn' } | null>(null)
  const [syncError, setSyncError] = useState(() => getLastSyncError())
  const [syncRetrying, setSyncRetrying] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const [notificationsOpen, setNotificationsOpen] = useState(false)
  const [globalQuery, setGlobalQuery] = useState('')
  const [searchFocused, setSearchFocused] = useState(false)
  const [offline, setOffline] = useState(!navigator.onLine)
  const [appState, setAppState] = useState(() => loadState())
  const searchRef = useRef<HTMLDivElement>(null)
  const notifRef = useRef<HTMLDivElement>(null)
  const location = useLocation()
  const navigate = useNavigate()

  useEffect(() => {
    const syncOnline = () => setOffline(!navigator.onLine)
    const onStateChange = () => {
      const next = loadState()
      setAppState(next)
      if (next.user) setCollapsed(Boolean(next.user.compactSidebar))
    }
    const onSyncConflict = () => {
      setSyncMessage({
        text: 'Another authorized user saved changes first. This view was refreshed from Neon; review your work before continuing.',
        tone: 'warn',
      })
      setSyncOpen(true)
    }
    const onSyncError = (event: Event) => {
      const detail = (event as CustomEvent<{ message?: string; retrying?: boolean }>).detail
      setSyncError(detail?.message || 'Cloud sync failed. Changes will retry automatically.')
      setSyncRetrying(Boolean(detail?.retrying))
    }
    const onSyncRestored = () => {
      setSyncError('')
      setSyncRetrying(false)
    }
    const onAuthExpired = () => {
      setCurrentUser(null)
      navigate('/login', {
        replace: true,
        state: { notice: 'Your session expired. Sign in again to continue.' },
      })
    }
    window.addEventListener('online', syncOnline)
    window.addEventListener('offline', syncOnline)
    window.addEventListener('cr-state-change', onStateChange)
    window.addEventListener('cr-sync-conflict', onSyncConflict)
    window.addEventListener('cr-sync-error', onSyncError)
    window.addEventListener('cr-sync-restored', onSyncRestored)
    window.addEventListener('cr-auth-expired', onAuthExpired)
    return () => {
      window.removeEventListener('online', syncOnline)
      window.removeEventListener('offline', syncOnline)
      window.removeEventListener('cr-state-change', onStateChange)
      window.removeEventListener('cr-sync-conflict', onSyncConflict)
      window.removeEventListener('cr-sync-error', onSyncError)
      window.removeEventListener('cr-sync-restored', onSyncRestored)
      window.removeEventListener('cr-auth-expired', onAuthExpired)
    }
  }, [navigate])

  useEffect(() => {
    const onClickOutside = (event: MouseEvent) => {
      if (searchRef.current && !searchRef.current.contains(event.target as Node)) {
        setSearchFocused(false)
      }
      if (notifRef.current && !notifRef.current.contains(event.target as Node)) {
        setNotificationsOpen(false)
      }
    }
    document.addEventListener('mousedown', onClickOutside)
    return () => document.removeEventListener('mousedown', onClickOutside)
  }, [])

  const meta = pageMeta.find((m) => m.test(location.pathname)) ?? { title: 'Workspace' }
  const isPos = location.pathname === '/pos'

  const userName = appState.user?.name || 'CR Admin'
  const userFirst = userName.split(/\s+/)[0] || 'CR'
  const userRole = appState.user?.jobTitle || (appState.user?.role === 'Manager' ? 'Store manager' : appState.user?.role || 'Staff')
  const userInitials = initials(userName)
  const userAvatar = appState.user?.avatar
  const avatarGradients = [
    'linear-gradient(145deg, #CCB3EA, #9D7CCF)',
    'linear-gradient(145deg, #EEB2C5, #CF6B8C)',
    'linear-gradient(145deg, #F4D99B, #DDA336)',
    'linear-gradient(145deg, #B8D6B2, #5E915B)',
    'linear-gradient(145deg, #B1D1EC, #5B92C4)',
  ]
  const userAvatarBg = avatarGradients[appState.user?.avatarTone ?? 0] ?? avatarGradients[0]
  const canAccess = (path: string) => canAccessPath(appState.user?.role, path)
  const visibleStoreNav = storeNav.filter((item) => canAccess(item.to))
  const visibleManagementNav = managementNav.filter((item) => canAccess(item.to))

  const lowStockCount = useMemo(
    () =>
      appState.products.reduce(
        (sum, p) => sum + p.variants.filter((v) => v.stock <= p.minStock).length,
        0,
      ),
    [appState.products],
  )

  const pendingSyncCount = useMemo(
    () => appState.syncQueue.filter((q) => q.status === 'Pending').length,
    [appState.syncQueue],
  )

  const quickResults = useMemo(() => {
    const q = globalQuery.trim().toLowerCase()
    if (!q) return []
    const prodHits = appState.products
      .filter((p) => `${p.name} ${p.brand} ${p.category}`.toLowerCase().includes(q))
      .slice(0, 3)
      .map((p) => ({
        key: `p-${p.id}`,
        title: p.name,
        meta: `Product · ${p.brand}`,
        to: `/app/products/${p.id}`,
      }))
    const custHits = appState.customers
      .filter((c) => `${c.name} ${c.phone}`.toLowerCase().includes(q))
      .slice(0, 2)
      .map((c) => ({
        key: `c-${c.id}`,
        title: c.name,
        meta: `Customer · ${c.phone}`,
        to: `/app/customers`,
      }))
    const salesHits = appState.sales
      .filter((s) => `${s.receiptNumber} ${s.customerName || ''}`.toLowerCase().includes(q))
      .slice(0, 2)
      .map((s) => ({
        key: `s-${s.id}`,
        title: s.receiptNumber,
        meta: `Sale · GH₵ ${s.total.toFixed(2)}`,
        to: `/app/sales/${s.receiptNumber}`,
      }))
    return [...prodHits, ...salesHits, ...custHits].filter((hit) => canAccessPath(appState.user?.role, hit.to))
  }, [globalQuery, appState.products, appState.customers, appState.sales, appState.user?.role])

  const handleGlobalSearchEnter = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return
    if (quickResults.length > 0) {
      navigate(quickResults[0].to)
      setSearchFocused(false)
      setGlobalQuery('')
      return
    }
    const q = globalQuery.trim().toLowerCase()
    const destination = q.includes('sale') || q.includes('receipt') ? '/app/sales'
      : q.includes('stock') || q.includes('inventory') ? '/app/inventory'
        : q.includes('customer') ? '/app/customers'
          : q.includes('supplier') ? '/app/suppliers'
            : q.includes('report') ? '/app/reports'
              : q.includes('setting') ? '/app/settings' : '/app/products'
    if (canAccess(destination)) navigate(destination)
    setSearchFocused(false)
  }

  const signOut = () => {
    setCurrentUser(null)
    navigate('/login')
  }

  const runSyncNow = async () => {
    if (syncing) return
    setSyncing(true)
    setSyncMessage(null)
    try {
      const flushed = await syncRemoteNow()
      if (!flushed) {
        setSyncMessage({
          text: getLastSyncError() || 'Cloud sync did not complete. Check your connection and try again.',
          tone: 'warn',
        })
        return
      }
      const count = syncPendingTransactions(userName)
      if (count > 0) {
        const saved = await syncRemoteNow()
        if (!saved) {
          setSyncMessage({
            text: getLastSyncError() || 'Pending transactions were updated locally but could not be saved to Neon.',
            tone: 'warn',
          })
          return
        }
      }
      setSyncMessage({
        text: count > 0
          ? `Synchronized ${count} pending transaction${count === 1 ? '' : 's'}.`
          : 'All cloud records are already up to date.',
        tone: 'success',
      })
    } finally {
      setSyncing(false)
    }
  }

  const salesTotal = appState.sales
    .filter((sale) => sale.status === 'Completed')
    .reduce((sum, sale) => sum + sale.total, 0)
  const notifyLowStock = appState.user?.notifyLowStock !== false
  const notifySales = appState.user?.notifySales !== false
  const visibleNotifications = appState.notifications.filter((notification) =>
    canAccess(notificationDestination(notification.type)) &&
    (notifySales || !notification.type.toLowerCase().includes('sale'))
  )
  const unreadNotifications = visibleNotifications.filter((notification) => !notification.isRead).length
  const notifCount = unreadNotifications

  return (
    <div className={`u-shell ${collapsed ? 'is-collapsed' : ''} ${isPos ? 'is-pos-route' : ''}`}>
      <aside className={`u-sidebar ${mobileOpen ? 'is-mobile-open' : ''}`} aria-label="Primary sidebar">
        <button
          type="button"
          className="u-sidebar-close"
          onClick={() => setMobileOpen(false)}
          aria-label="Close navigation"
        >
          <X size={18} />
        </button>

        <button
          type="button"
          className="u-rail-profile"
          onClick={() => { setMobileOpen(false); navigate('/app/profile') }}
          title="Manage my profile"
        >
          <div className="u-rail-avatar-wrap">
            {userAvatar ? (
              <img src={userAvatar} alt={userName} />
            ) : (
              <div className="u-rail-avatar-fallback" style={{ background: userAvatarBg }}>{userInitials}</div>
            )}
          </div>
          {!collapsed && (
            <>
              <strong>Hi, {userFirst}!</strong>
              <span>{userRole}</span>
            </>
          )}
        </button>

        <nav className="u-side-nav" aria-label="Main navigation">
          {!collapsed && <div className="u-nav-group-label">Store</div>}
          {visibleStoreNav.map((item) => {
            const Icon = item.icon
            const active = item.match(location.pathname)
            return (
              <NavLink
                key={item.to}
                to={item.to}
                className={() => `u-nav-link ${active ? 'active' : ''}`}
                title={collapsed ? item.label : undefined}
                onClick={() => setMobileOpen(false)}
              >
                <Icon size={17} />
                {!collapsed && <span>{item.label}</span>}
                {!collapsed && item.to === '/pos' && appState.heldSales.length > 0 && (
                  <em className="u-nav-pill">{appState.heldSales.length}</em>
                )}
              </NavLink>
            )
          })}

          {visibleManagementNav.length > 0 && !collapsed && <div className="u-nav-group-label is-second">Management</div>}
          {visibleManagementNav.map((item) => {
            const Icon = item.icon
            const active = item.match(location.pathname)
            return (
              <NavLink
                key={item.to}
                to={item.to}
                className={() => `u-nav-link ${active ? 'active' : ''}`}
                title={collapsed ? item.label : undefined}
                onClick={() => setMobileOpen(false)}
              >
                <Icon size={17} />
                {!collapsed && <span>{item.label}</span>}
              </NavLink>
            )
          })}
        </nav>

        {!collapsed && canAccess('/app/reports') && (
          <section className="u-rail-promo" aria-label="Live sales">
            <span className="u-rail-crown" aria-hidden="true">
              <Crown size={24} fill="currentColor" />
            </span>
            <strong>Live sales</strong>
            <b>GH₵ {salesTotal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</b>
            <small>{appState.sales.length} order{appState.sales.length === 1 ? '' : 's'} from the live database.</small>
            <button type="button" onClick={() => { setMobileOpen(false); navigate('/app/reports') }}>
              View reports
            </button>
          </section>
        )}

        <div className="u-rail-user">
          <button
            type="button"
            className="u-rail-user-btn"
            onClick={() => { setMobileOpen(false); navigate('/app/profile') }}
            title="Open my profile"
          >
            <div className="u-rail-initials" aria-hidden="true" style={userAvatar ? undefined : { background: userAvatarBg, color: '#fff' }}>
              {userAvatar ? <img src={userAvatar} alt="" /> : userInitials}
            </div>
            {!collapsed && (
              <div className="u-rail-user-copy">
                <strong>{userName}</strong>
                <span>{userRole}</span>
              </div>
            )}
          </button>
          <button
            type="button"
            className="u-rail-logout"
            onClick={signOut}
            title="Sign out"
            aria-label="Sign out"
          >
            <LogOut size={16} />
          </button>
        </div>
      </aside>

      {mobileOpen && (
        <button
          type="button"
          className="u-backdrop"
          aria-label="Close navigation"
          onClick={() => setMobileOpen(false)}
        />
      )}

      <div className="u-main">
        <header className="u-topbar">
          <div className="u-topbar-left">
            <button
              type="button"
              className="u-icon-circle u-mobile-only"
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation"
            >
              <Menu size={18} />
            </button>
            <button
              type="button"
              className="u-icon-circle u-desktop-only"
              onClick={() => {
                const next = !collapsed
                setCollapsed(next)
                void saveCurrentUserProfile({ compactSidebar: next }, 'Sidebar preference updated').catch(() => {})
              }}
              aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            >
              {collapsed ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}
            </button>
            <h1 className="u-page-title">{meta.title}</h1>
          </div>

          <div className="u-topbar-right">
            <div className="u-search-wrap" ref={searchRef}>
              <label className="u-search-pill">
                <Search size={16} />
                <input
                  aria-label="Search products, sales, customers"
                  value={globalQuery}
                  onFocus={() => setSearchFocused(true)}
                  onChange={(e) => setGlobalQuery(e.target.value)}
                  onKeyDown={handleGlobalSearchEnter}
                  placeholder="Search products, sales..."
                />
                {globalQuery && (
                  <button
                    type="button"
                    className="u-search-clear"
                    aria-label="Clear search"
                    onClick={() => setGlobalQuery('')}
                  >
                    <X size={14} />
                  </button>
                )}
              </label>

              {searchFocused && globalQuery.trim() && (
                <div className="u-dropdown u-search-dropdown" role="listbox">
                  {quickResults.length > 0 ? (
                    quickResults.map((hit) => (
                      <button
                        type="button"
                        key={hit.key}
                        onClick={() => {
                          navigate(hit.to)
                          setSearchFocused(false)
                          setGlobalQuery('')
                        }}
                      >
                        <strong>{hit.title}</strong>
                        <span>{hit.meta}</span>
                      </button>
                    ))
                  ) : (
                    <>
                      {canAccess('/app/products') && <button type="button" onClick={() => { navigate('/app/products'); setSearchFocused(false) }}>
                        <strong>Products</strong>
                        <span>Browse catalogue</span>
                      </button>}
                      {canAccess('/app/sales') && <button type="button" onClick={() => { navigate('/app/sales'); setSearchFocused(false) }}>
                        <strong>Sales & receipts</strong>
                        <span>View transactions</span>
                      </button>}
                      {canAccess('/app/customers') && <button type="button" onClick={() => { navigate('/app/customers'); setSearchFocused(false) }}>
                        <strong>Customers</strong>
                        <span>Open customer records</span>
                      </button>}
                    </>
                  )}
                </div>
              )}
            </div>

            <button
              type="button"
              className={`u-sync-pill ${offline || syncError ? 'is-offline' : ''}`}
              onClick={() => setSyncOpen(true)}
              aria-label="Synchronization status"
              title="View synchronization status"
            >
              {offline ? <WifiOff size={15} /> : syncError ? <TriangleAlert size={15} /> : <Wifi size={15} />}
              <span>{offline ? 'Offline' : syncError ? (syncRetrying ? 'Retrying' : 'Sync issue') : 'Online'}</span>
            </button>

            <div className="u-notif-wrap" ref={notifRef}>
              <button
                type="button"
                className="u-icon-circle u-bell-btn"
                aria-label={notifCount ? `Notifications, ${notifCount} unread` : 'Notifications'}
                onClick={() => setNotificationsOpen((o) => !o)}
              >
                <Bell size={17} />
                {notifCount > 0 && <i className="u-bell-badge">{notifCount > 99 ? '99+' : notifCount}</i>}
              </button>

              {notificationsOpen && (
                <div className="u-dropdown u-notif-dropdown">
                  <div className="u-dropdown-head">
                    <div className="u-notif-heading">
                      <strong>Notifications</strong>
                      <span>{unreadNotifications ? `${unreadNotifications} unread` : 'All caught up'}</span>
                    </div>
                    <div className="u-notif-head-actions">
                      {unreadNotifications > 0 && (
                        <button
                          type="button"
                          className="u-notif-mark-read"
                          onClick={markAllNotificationsRead}
                          aria-label="Mark all notifications as read"
                          title="Mark all as read"
                        >
                          <CheckCircle2 size={15} />
                        </button>
                      )}
                      <button type="button" onClick={() => setNotificationsOpen(false)} aria-label="Close notifications">
                        <X size={15} />
                      </button>
                    </div>
                  </div>
                  {canAccess('/app/inventory') && notifyLowStock && lowStockCount > 0 && (
                    <button
                      type="button"
                      className="u-notif-item"
                      onClick={() => { setNotificationsOpen(false); navigate('/app/inventory') }}
                    >
                      <span className="u-dot amber" />
                      <div>
                        <strong>{lowStockCount} variants need restock</strong>
                        <small>Review stock levels</small>
                      </div>
                    </button>
                  )}
                  {[...visibleNotifications]
                    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
                    .slice(0, 6)
                    .map((notification) => (
                      <button
                        key={notification.id}
                        type="button"
                        className={`u-notif-item${notification.isRead ? '' : ' is-unread'}`}
                        onClick={() => {
                          if (!notification.isRead) markNotificationRead(notification.id)
                          setNotificationsOpen(false)
                          navigate(notificationDestination(notification.type))
                        }}
                      >
                        <span className={`u-dot ${notification.isRead ? 'lilac' : 'amber'}`} />
                        <div>
                          <strong>{notification.title}</strong>
                          <small>{notification.message}</small>
                          <time dateTime={notification.createdAt}>
                            {new Date(notification.createdAt).toLocaleDateString('en-GH', { day: 'numeric', month: 'short' })}
                          </time>
                        </div>
                      </button>
                    ))}
                  {appState.heldSales.length > 0 && (
                    <button type="button" className="u-notif-item" onClick={() => { setNotificationsOpen(false); navigate('/pos/held-sales') }}>
                      <span className="u-dot lilac" />
                      <div>
                        <strong>{appState.heldSales.length} held sale waiting</strong>
                        <small>Resume from POS</small>
                      </div>
                    </button>
                  )}
                  {visibleNotifications.length === 0 && (!canAccess('/app/inventory') || !notifyLowStock || lowStockCount === 0) && appState.heldSales.length === 0 && (
                    <div className="u-sync-empty">You’re all caught up.</div>
                  )}
                </div>
              )}
            </div>

            <button
              type="button"
              className="u-avatar-btn"
              onClick={() => navigate('/app/profile')}
              title={`${userName} · My profile`}
              aria-label="Open my profile"
              style={userAvatar ? undefined : { background: userAvatarBg }}
            >
              {userAvatar ? <img src={userAvatar} alt={userName} /> : userInitials}
            </button>
          </div>
        </header>

        <main className={`u-content ${isPos ? 'is-pos-content' : ''}`}>
          <Outlet />
        </main>
      </div>

      {syncOpen && (
        <>
          <button
            type="button"
            className="u-sync-backdrop"
            aria-label="Close synchronization drawer"
            onClick={() => setSyncOpen(false)}
          />
          <aside className="u-sync-drawer" aria-label="Synchronization status">
            <div className="u-sync-drawer-head">
              <div>
                <span className="u-eyebrow">Synchronization</span>
                <h2>{offline ? 'Connection unavailable' : syncError ? 'Cloud sync needs attention' : 'Cloud workspace synchronized'}</h2>
              </div>
              <button
                type="button"
                className="u-icon-circle"
                onClick={() => setSyncOpen(false)}
                aria-label="Close"
              >
                <X size={17} />
              </button>
            </div>

            <div className="u-sync-summary">
              {offline || syncError ? <TriangleAlert size={22} /> : <CheckCircle2 size={22} />}
              <div>
                <strong>
                  {offline
                    ? 'Edits cannot be saved until the connection returns'
                    : syncError
                      ? (syncRetrying ? 'Retrying cloud sync automatically' : 'Last cloud sync did not complete')
                      : 'Neon workspace is up to date'}
                </strong>
                <span>{pendingSyncCount} pending · {appState.store.name}</span>
              </div>
            </div>

            {syncError && (
              <div className="u-alert warn" role="alert" style={{ marginBottom: 12 }}>
                <TriangleAlert size={15} /> {syncError}
              </div>
            )}

            <div className="u-sync-block">
              <h3>Pending transactions</h3>
              {pendingSyncCount === 0 ? (
                <div className="u-sync-empty">No transactions are waiting for synchronization.</div>
              ) : (
                <div className="u-sync-event">
                  <span>Queued offline sales</span>
                  <b>{pendingSyncCount} pending</b>
                  <span className="u-badge amber">Queued</span>
                </div>
              )}
            </div>

            <div className="u-sync-block">
              <h3>Recent sync event</h3>
              <div className="u-sync-event">
                <span>Completed sale</span>
                <b>{appState.sales[0]?.receiptNumber || 'No recent sale'}</b>
                <span className={`u-badge ${appState.sales[0] ? 'green' : 'neutral'}`}>{appState.sales[0] ? 'Synced' : 'Idle'}</span>
              </div>
            </div>

            <button
              type="button"
              className="u-btn u-btn-primary u-sync-btn"
              disabled={syncing}
              onClick={() => void runSyncNow()}
            >
              <RefreshCw size={16} /> {syncing ? 'Syncing…' : 'Sync now'}
            </button>
            {syncMessage && (
              <div className={`u-alert ${syncMessage.tone}`} style={{ marginTop: 8 }} role={syncMessage.tone === 'warn' ? 'alert' : 'status'}>
                {syncMessage.tone === 'warn' ? <TriangleAlert size={15} /> : <CheckCircle2 size={15} />} {syncMessage.text}
              </div>
            )}
          </aside>
        </>
      )}
    </div>
  )
}
