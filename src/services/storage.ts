import type { AppState, CartLine, HeldSale, Sale, StaffMember, StoreNotification, SyncEvent, User } from '../types/domain'

const KEY = 'cr-cosmetics-app-v1'
const PROFILES_KEY = 'cr-cosmetics-profiles-v1'
const API_STATE_URL = '/api/state'
const STATE_VERSION = 4
// The Vercel deployment is a static site with no API. Only probe/sync the local
// Node API in dev, or when a production build opts in explicitly.
const API_SYNC_ENABLED = import.meta.env.DEV || import.meta.env.VITE_API_SYNC === 'true'
const EMPTY_STATE: AppState = {
  version: STATE_VERSION,
  user: null,
  store: { name: '', address: '', phone: '', email: '', businessNumber: '', receiptFooter: '' },
  cart: [],
  heldSales: [],
  products: [],
  customers: [],
  sales: [],
  purchaseOrders: [],
  suppliers: [],
  inventoryMovements: [],
  syncQueue: [],
  staff: [],
  auditLogs: [],
  notifications: [],
  shifts: [],
  promoCodes: [],
}
let localRevision = 0
let remoteWriteTimer: ReturnType<typeof setTimeout> | undefined
let remoteWriteInFlight = false
let remoteWritePending = false
let initialization: Promise<void> | undefined
let seedState: AppState | undefined
let cachedState: AppState | undefined
// 'available' only when a real JSON backend answers /api/state. Static hosting
// (e.g. the Vercel deployment) has no API, so persistence stays browser-local
// and the app makes no doomed background requests.
let backendStatus: 'unknown' | 'available' | 'unavailable' = 'unknown'

async function loadSeedState(): Promise<AppState> {
  if (!seedState) {
    const { createSeedState } = await import('../data/seed')
    seedState = createSeedState()
  }
  return structuredClone(seedState)
}

function makeReceiptNumber() {
  const d = new Date()
  const yy = String(d.getFullYear()).slice(-2)
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  const rand = Math.random().toString(16).slice(2, 8).toUpperCase().padEnd(6, '0')
  return `CR-${yy}${mm}${dd}-${rand}`
}

export function loadSavedProfiles(): Record<string, Partial<User>> {
  try {
    const raw = localStorage.getItem(PROFILES_KEY)
    return raw ? (JSON.parse(raw) as Record<string, Partial<User>>) : {}
  } catch {
    return {}
  }
}

export function saveUserProfileRecord(user: User, syncRemote = true) {
  try {
    const map = loadSavedProfiles()
    map[user.id] = {
      name: user.name,
      email: user.email,
      phone: user.phone,
      avatar: user.avatar,
      avatarTone: user.avatarTone,
      jobTitle: user.jobTitle,
      bio: user.bio,
      pin: user.pin,
      password: user.password,
      defaultRoute: user.defaultRoute,
      compactSidebar: user.compactSidebar,
      notifyLowStock: user.notifyLowStock,
      notifySales: user.notifySales,
      updatedAt: user.updatedAt,
    }
    localStorage.setItem(PROFILES_KEY, JSON.stringify(map))
    if (syncRemote && backendStatus === 'available') {
      localRevision += 1
      queueRemoteWrite()
    }
  } catch (err) {
    console.warn('Could not persist profile record locally:', err)
    throw err
  }
}

export function getMergedUser(base: User): User {
  const saved = loadSavedProfiles()[base.id]
  return saved ? { ...base, ...saved, id: base.id, role: base.role } : base
}

/**
 * Staff is the source of truth for which accounts may sign in. Profile records
 * deliberately hold personal preferences and credentials separately, so merge
 * them here whenever an account list is shown outside the signed-in workspace.
 */
export function getProfiledStaff(): StaffMember[] {
  const profiles = loadSavedProfiles()
  return loadState().staff.map((member) => {
    const profile = profiles[member.id]
    return {
      ...member,
      name: profile?.name?.trim() || member.name,
      email: profile?.email?.trim() || member.email,
    }
  })
}

function normalizeState(parsed: Partial<AppState> | null | undefined): AppState {
  const fallback = seedState ?? EMPTY_STATE
  if (!parsed || parsed.version !== STATE_VERSION) return structuredClone(fallback)
  return {
    ...fallback,
    ...parsed,
    store: parsed.store ?? fallback.store,
    cart: parsed.cart || [],
    heldSales: parsed.heldSales || [],
    sales: parsed.sales || [],
    purchaseOrders: parsed.purchaseOrders || [],
    suppliers: parsed.suppliers || [],
    inventoryMovements: parsed.inventoryMovements || [],
    syncQueue: parsed.syncQueue || [],
    staff: parsed.staff || fallback.staff,
    auditLogs: parsed.auditLogs || fallback.auditLogs,
    notifications: parsed.notifications || fallback.notifications,
    shifts: parsed.shifts || fallback.shifts,
    promoCodes: parsed.promoCodes || fallback.promoCodes,
  }
}

export function loadState(): AppState {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return cachedState ?? seedState ?? EMPTY_STATE
    cachedState = normalizeState(JSON.parse(raw) as Partial<AppState>)
    return cachedState
  } catch {
    return cachedState ?? seedState ?? EMPTY_STATE
  }
}

function writeLocalState(state: AppState) {
  cachedState = state
  localStorage.setItem(KEY, JSON.stringify(state))
  window.dispatchEvent(new CustomEvent('cr-state-change', { detail: state }))
}

function scheduleRemoteWrite(delay = 180) {
  if (remoteWriteTimer) clearTimeout(remoteWriteTimer)
  remoteWriteTimer = setTimeout(() => {
    remoteWriteTimer = undefined
    void flushRemoteWrite()
  }, delay)
}

async function flushRemoteWrite() {
  if (remoteWriteInFlight || !remoteWritePending) return
  if (backendStatus !== 'available') {
    remoteWritePending = false
    return
  }
  remoteWritePending = false
  remoteWriteInFlight = true
  let succeeded = false
  try {
    const response = await fetch(API_STATE_URL, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ state: loadState(), profiles: loadSavedProfiles() }),
      signal: AbortSignal.timeout(5000),
    })
    if (response.status === 404 || response.status === 405 || response.status === 501) {
      backendStatus = 'unavailable'
      return
    }
    if (!response.ok) throw new Error(`Backend save failed (${response.status}).`)
    succeeded = true
  } catch {
    remoteWritePending = true
  } finally {
    remoteWriteInFlight = false
    if (succeeded && remoteWritePending) scheduleRemoteWrite(0)
  }
}

function queueRemoteWrite() {
  if (backendStatus !== 'available') return
  remoteWritePending = true
  scheduleRemoteWrite()
}

async function hydrateLocalState() {
  try {
    const local = localStorage.getItem(KEY)
    if (!local || (JSON.parse(local) as Partial<AppState>).version !== STATE_VERSION) {
      writeLocalState(await loadSeedState())
    } else {
      cachedState = normalizeState(JSON.parse(local) as Partial<AppState>)
    }
  } catch {
    writeLocalState(await loadSeedState())
  }
}

export function initializeStorage(): Promise<void> {
  if (initialization) return initialization
  const startingRevision = localRevision
  initialization = (async () => {
    if (!API_SYNC_ENABLED) {
      backendStatus = 'unavailable'
      await hydrateLocalState()
      return
    }
    window.addEventListener('online', () => queueRemoteWrite())
    try {
      const response = await fetch(API_STATE_URL, {
        headers: { accept: 'application/json' },
        signal: AbortSignal.timeout(2000),
      })
      const contentType = response.headers.get('content-type') || ''
      if (!response.ok || !contentType.includes('application/json')) {
        throw new Error(`Backend unavailable (${response.status}).`)
      }
      const remote = (await response.json()) as {
        state?: Partial<AppState> | null
        profiles?: Record<string, Partial<User>>
      }
      if (!remote || typeof remote !== 'object' || !('state' in remote)) {
        throw new Error('Backend returned an unexpected response.')
      }
      backendStatus = 'available'
      if (localRevision !== startingRevision) {
        queueRemoteWrite()
        return
      }
      if (remote.state?.version === STATE_VERSION) {
        if (remote.profiles && typeof remote.profiles === 'object') {
          localStorage.setItem(PROFILES_KEY, JSON.stringify(remote.profiles))
        }
        const normalized = normalizeState(remote.state)
        const mergedUser = normalized.user ? getMergedUser(normalized.user) : null
        writeLocalState({ ...normalized, user: mergedUser })
      } else {
        const local = localStorage.getItem(KEY)
        if (!local || (JSON.parse(local) as Partial<AppState>).version !== STATE_VERSION) {
          writeLocalState(await loadSeedState())
        }
        queueRemoteWrite()
      }
    } catch {
      backendStatus = 'unavailable'
      await hydrateLocalState()
    }
  })()
  return initialization
}

export function saveState(state: AppState) {
  localRevision += 1
  writeLocalState(state)
  queueRemoteWrite()
}

export function updateState(updater: (state: AppState) => AppState) {
  const next = updater(loadState())
  saveState(next)
  return next
}

export function getCart(state: AppState) {
  return state.cart
}

export function saveCart(cart: CartLine[]) {
  updateState((s) => ({ ...s, cart }))
}

export function holdCart(customerName: string, note: string) {
  return updateState((s) => {
    if (!s.cart.length) return s
    const total = s.cart.reduce((sum, line) => sum + line.price * line.quantity, 0)
    const held: HeldSale = {
      id: `hold-${Date.now()}`,
      cashier: s.user?.name || 'CR Admin',
      customerName,
      note,
      heldAt: new Date().toISOString(),
      items: s.cart,
      total,
    }
    return { ...s, heldSales: [held, ...s.heldSales], cart: [] }
  })
}

export function resumeHeldSale(id: string) {
  updateState((s) => {
    const held = s.heldSales.find((x) => x.id === id)
    if (!held) return s
    return { ...s, cart: [...held.items], heldSales: s.heldSales.filter((x) => x.id !== id) }
  })
}

export function deleteHeldSale(id: string) {
  updateState((s) => ({ ...s, heldSales: s.heldSales.filter((x) => x.id !== id) }))
}

export function completeSale(sale: Omit<Sale, 'id' | 'receiptNumber' | 'status' | 'syncStatus'> & { offline?: boolean }) {
  return updateState((s) => {
    const receiptNumber = makeReceiptNumber()
    const id = `sale-${Date.now()}`
    const syncStatus = sale.offline ? 'Pending' : 'Synced'
    const completed: Sale = { ...sale, id, receiptNumber, status: 'Completed', syncStatus }
    const queue: SyncEvent = {
      id: `sync-${id}`,
      saleId: id,
      status: sale.offline ? 'Pending' : 'Synced',
      attempts: 0,
      createdAt: new Date().toISOString(),
    }
    const products = s.products.map((product) => ({
      ...product,
      variants: product.variants.map((variant) => {
        const line = sale.items.find((item) => item.variantId === variant.id)
        return line ? { ...variant, stock: Math.max(0, variant.stock - line.quantity) } : variant
      }),
    }))
    const saleNotification: StoreNotification | null = s.user?.notifySales === false
      ? null
      : {
          id: `notification-${id}`,
          type: 'sale',
          title: 'Sale completed',
          message: `Sale ${receiptNumber} was completed for ${s.store.currency || 'GHS'} ${completed.total.toFixed(2)}.`,
          isRead: false,
          createdAt: new Date().toISOString(),
        }
    return {
      ...s,
      products,
      sales: [completed, ...s.sales],
      cart: [],
      notifications: saleNotification ? [saleNotification, ...s.notifications].slice(0, 50) : s.notifications,
      syncQueue: sale.offline ? [queue, ...s.syncQueue] : s.syncQueue,
    }
  })
}

export function addInventoryMovement(
  productId: string,
  variantId: string,
  changed: number,
  user: string,
  reference: string,
) {
  updateState((s) => {
    const product = s.products.find((p) => p.id === productId)
    const variant = product?.variants.find((v) => v.id === variantId)
    if (!variant) return s
    const after = Math.max(0, variant.stock + changed)
    return {
      ...s,
      products: s.products.map((p) =>
        p.id !== productId
          ? p
          : {
              ...p,
              variants: p.variants.map((v) => (v.id !== variantId ? v : { ...v, stock: after })),
            },
      ),
      inventoryMovements: [
        {
          id: `mov-${Date.now()}`,
          createdAt: new Date().toISOString(),
          product: product?.name || '',
          variant: variant.name,
          type: 'Manual adjustment',
          before: variant.stock,
          changed,
          after,
          user,
          reference,
        },
        ...s.inventoryMovements,
      ],
    }
  })
}

export function setCurrentUser(user: AppState['user']) {
  const merged = user ? getMergedUser(user) : null
  updateState((s) => ({ ...s, user: merged }))
}

export function markNotificationRead(id: string) {
  updateState((state) => ({
    ...state,
    notifications: state.notifications.map((notification) =>
      notification.id === id && !notification.isRead ? { ...notification, isRead: true } : notification,
    ),
  }))
}

export function markAllNotificationsRead() {
  updateState((state) => ({
    ...state,
    notifications: state.notifications.some((notification) => !notification.isRead)
      ? state.notifications.map((notification) => (notification.isRead ? notification : { ...notification, isRead: true }))
      : state.notifications,
  }))
}

export function updateCurrentUserProfile(patch: Partial<User>, actionLabel = 'Profile updated') {
  return updateState((s) => {
    if (!s.user) return s
    const nextUser: User = {
      ...s.user,
      ...patch,
      id: s.user.id,
      role: s.user.role,
      updatedAt: new Date().toISOString(),
    }
    // Write profile map locally without queueing a stale remote write;
    // the enclosing updateState() immediately writes the fresh state + profiles atomically.
    saveUserProfileRecord(nextUser, false)
    const nextStaff = s.staff.map((member) =>
      member.id === nextUser.id
        ? {
            ...member,
            name: nextUser.name,
            email: nextUser.email ?? member.email,
          }
        : member,
    )
    const auditEntry = {
      id: `aud-${Date.now()}`,
      createdAt: new Date().toISOString(),
      actor: nextUser.name,
      action: actionLabel,
      module: 'Profile',
      entity: nextUser.name,
      device: 'Store terminal',
    }
    return {
      ...s,
      user: nextUser,
      staff: nextStaff,
      auditLogs: [auditEntry, ...s.auditLogs],
    }
  })
}

/**
 * Uploads a cropped profile photo to the local SQLite backend (saved as a real
 * image file under data/avatars/). Falls back cleanly to persisting the compact
 * JPEG data URL inside localStorage + /api/state if the avatar endpoint is not
 * yet available (e.g. offline mode or older server instance).
 */
export async function uploadProfileAvatar(userId: string, dataUrl: string): Promise<string> {
  try {
    if (backendStatus !== 'available') throw new Error('Offline avatar mode')
    const response = await fetch(`/api/profile/avatar/${encodeURIComponent(userId)}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ dataUrl }),
    })
    if (response.ok) {
      const payload = (await response.json()) as { avatarUrl?: string }
      if (payload.avatarUrl) {
        updateState((s) => {
          if (!s.user || s.user.id !== userId) return s
          const nextUser: User = { ...s.user, avatar: payload.avatarUrl, updatedAt: new Date().toISOString() }
          saveUserProfileRecord(nextUser, false)
          return { ...s, user: nextUser }
        })
        return payload.avatarUrl
      }
    }
  } catch {
    // Offline or static hosting: fall through to local data URL persistence.
  }
  updateCurrentUserProfile({ avatar: dataUrl }, 'Profile photo updated')
  return dataUrl
}

export async function removeProfileAvatar(userId: string): Promise<void> {
  if (backendStatus === 'available') {
    try {
      await fetch(`/api/profile/avatar/${encodeURIComponent(userId)}`, { method: 'DELETE' })
    } catch {
      // Still clear locally even if backend is unreachable.
    }
  }
  updateCurrentUserProfile({ avatar: undefined }, 'Profile photo removed')
}

export function syncPendingTransactions(actor?: string): number {
  let syncedCount = 0
  updateState((s) => {
    const pendingIds = new Set(s.syncQueue.filter((q) => q.status === 'Pending').map((q) => q.saleId))
    const pendingSales = s.sales.filter((sale) => sale.syncStatus === 'Pending').length
    syncedCount = Math.max(pendingIds.size, pendingSales)
    const nextSales = s.sales.map((sale) =>
      sale.syncStatus === 'Pending' || pendingIds.has(sale.id) ? { ...sale, syncStatus: 'Synced' as const } : sale,
    )
    const nextQueue = s.syncQueue.map((event) =>
      event.status === 'Pending' ? { ...event, status: 'Synced' as const, attempts: event.attempts + 1 } : event,
    )
    const auditEntry = {
      id: `aud-${Date.now()}`,
      createdAt: new Date().toISOString(),
      actor: actor || s.user?.name || 'System',
      action: syncedCount > 0 ? `Synced ${syncedCount} pending transaction${syncedCount === 1 ? '' : 's'}` : 'Manual sync checked (up to date)',
      module: 'Settings',
      entity: s.store.name,
      device: 'Store terminal',
    }
    return {
      ...s,
      sales: nextSales,
      syncQueue: nextQueue,
      auditLogs: [auditEntry, ...s.auditLogs],
    }
  })
  return syncedCount
}

export function submitStockCount(counts: Record<string, number>, user: string): number {
  let changedCount = 0
  updateState((s) => {
    const movements = [...s.inventoryMovements]
    const now = new Date().toISOString()
    const ref = `CNT-${Date.now().toString().slice(-5)}`
    const nextProducts = s.products.map((product) => {
      let modified = false
      const variants = product.variants.map((variant) => {
        if (!(variant.id in counts)) return variant
        const target = Math.max(0, Math.floor(Number(counts[variant.id]) || 0))
        if (target === variant.stock) return variant
        const diff = target - variant.stock
        changedCount += 1
        modified = true
        movements.unshift({
          id: `mov-${Date.now()}-${variant.id}`,
          createdAt: now,
          product: product.name,
          variant: variant.name,
          type: 'Stock count correction',
          before: variant.stock,
          changed: diff,
          after: target,
          user,
          reference: ref,
        })
        return { ...variant, stock: target }
      })
      return modified ? { ...product, variants } : product
    })
    if (changedCount === 0) return s
    return {
      ...s,
      products: nextProducts,
      inventoryMovements: movements,
      auditLogs: [
        {
          id: `aud-${Date.now()}`,
          createdAt: now,
          actor: user,
          action: `Stock count submitted (${changedCount} adjusted)`,
          module: 'Inventory',
          entity: ref,
          device: 'Store terminal',
        },
        ...s.auditLogs,
      ],
    }
  })
  return changedCount
}
