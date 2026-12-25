import type { AppState, CartLine, HeldSale, Sale, StaffMember, StoreNotification, SyncEvent, User } from '../types/domain'

const API_STATE_URL = '/api/state'
const STATE_VERSION = 4
const REMOTE_WRITE_DEBOUNCE_MS = 180
const REMOTE_RETRY_BASE_MS = 1_000
const REMOTE_RETRY_MAX_MS = 30_000
// Neon/Vercel is the sole source of truth. State is kept in memory only between
// requests so sales and credentials are never persisted in browser storage.
const API_SYNC_ENABLED = true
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
let localChangeVersion = 0
let localDirty = false
let remoteWriteTimer: ReturnType<typeof setTimeout> | undefined
let remoteWriteInFlight: Promise<boolean> | undefined
let remoteWritePending = false
let remoteRetryCount = 0
let remoteWriteError = ''
let remoteForcePending = false
let syncSession = 0
let initialization: Promise<void> | undefined
let seedState: AppState | undefined
let cachedState: AppState | undefined
let backendStatus: 'unknown' | 'available' | 'unavailable' = 'unknown'
let onlineListenerAttached = false
let saleInProgress = false
let forceRemoteSync = false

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
  return {}
}

export function saveUserProfileRecord(user: User, syncRemote = true) {
  void user
  void syncRemote
}

export function getMergedUser(base: User): User {
  return base
}

/**
 * Staff is the source of truth for which accounts may sign in. Profile records
 * deliberately hold personal preferences and credentials separately, so merge
 * them here whenever an account list is shown outside the signed-in workspace.
 */
export function getProfiledStaff(): StaffMember[] {
  return loadState().staff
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
  return cachedState ?? seedState ?? EMPTY_STATE
}

function writeLocalState(state: AppState) {
  cachedState = state
  window.dispatchEvent(new CustomEvent('cr-state-change', { detail: state }))
}

function scheduleRemoteWrite(delay = REMOTE_WRITE_DEBOUNCE_MS) {
  if (remoteWriteTimer) clearTimeout(remoteWriteTimer)
  remoteWriteTimer = setTimeout(() => {
    remoteWriteTimer = undefined
    void flushRemoteWrite()
  }, delay)
}

function reportSyncError(message: string, retrying: boolean) {
  const changed = remoteWriteError !== message
  remoteWriteError = message
  if (!retrying || changed) {
    window.dispatchEvent(new CustomEvent('cr-sync-error', { detail: { message, retrying } }))
  }
}

function clearSyncError() {
  const hadError = Boolean(remoteWriteError)
  remoteWriteError = ''
  if (hadError) window.dispatchEvent(new CustomEvent('cr-sync-restored'))
}

function scheduleRemoteRetry() {
  const delay = Math.min(REMOTE_RETRY_MAX_MS, REMOTE_RETRY_BASE_MS * 2 ** Math.min(remoteRetryCount, 5))
  remoteRetryCount += 1
  scheduleRemoteWrite(delay)
}

async function performRemoteWrite(): Promise<boolean> {
  remoteWritePending = false
  const session = syncSession
  const stale = () => session !== syncSession
  const writeVersion = localChangeVersion
  try {
    const response = await fetch(API_STATE_URL, {
      method: 'PUT',
      headers: { 'content-type': 'application/json', 'if-match': String(localRevision) },
      body: JSON.stringify({ state: loadState() }),
      signal: AbortSignal.timeout(10000),
    })
    if (stale()) return false
    if (response.status === 404 || response.status === 405 || response.status === 501) {
      backendStatus = 'unavailable'
      remoteForcePending = false
      reportSyncError('Cloud saving is not available on this deployment.', false)
      return false
    }
    if (response.status === 401) {
      // The session has expired. Stop retrying and let the shell return to sign-in.
      remoteWritePending = false
      localDirty = false
      remoteRetryCount = 0
      remoteForcePending = false
      clearSyncError()
      window.dispatchEvent(new CustomEvent('cr-auth-expired'))
      return false
    }
    if (response.status === 409) {
      // The database is authoritative. Replace the in-memory snapshot rather
      // than continuing with an ambiguous, stale state.
      remoteWritePending = false
      remoteRetryCount = 0
      remoteForcePending = false
      clearSyncError()
      initialization = undefined
      await refreshStorage()
      if (stale()) return false
      window.dispatchEvent(new CustomEvent('cr-sync-conflict'))
      return false
    }
    if (response.status === 403) {
      remoteWritePending = false
      remoteRetryCount = 0
      remoteForcePending = false
      reportSyncError('Your account permissions changed. The workspace was refreshed from Neon.', false)
      initialization = undefined
      await refreshStorage()
      return false
    }
    if (!response.ok) {
      const payload = await response.json().catch(() => null) as { error?: string } | null
      if (stale()) return false
      const message = payload?.error || `Backend save failed (${response.status}).`
      const retryable = response.status === 408 || response.status === 425 || response.status === 429 || response.status >= 500
      if (retryable) {
        remoteWritePending = true
        reportSyncError(message, true)
        scheduleRemoteRetry()
      } else {
        remoteWritePending = false
        remoteRetryCount = 0
        remoteForcePending = false
        reportSyncError(message, false)
      }
      return false
    }
    let result: { revision?: number } | null = null
    try {
      result = await response.json() as { revision?: number }
    } catch {
      result = null
    }
    if (stale()) return false
    const revision = Number(result?.revision)
    if (!Number.isSafeInteger(revision) || revision < 0) {
      // The write succeeded, but the revision was unreadable; re-sync safely.
      remoteRetryCount = 0
      remoteForcePending = false
      clearSyncError()
      initialization = undefined
      await refreshStorage()
      return true
    }
    localRevision = revision
    if (localChangeVersion === writeVersion) {
      localDirty = false
      remoteForcePending = false
    }
    forceRemoteSync = false
    remoteRetryCount = 0
    clearSyncError()
    return true
  } catch {
    if (stale()) return false
    remoteWritePending = true
    reportSyncError(
      typeof navigator !== 'undefined' && navigator.onLine === false
        ? 'You are offline. Changes will retry automatically when the connection returns.'
        : 'Cloud sync failed. Retrying automatically.',
      true,
    )
    scheduleRemoteRetry()
    return false
  }
}

function flushRemoteWrite(): Promise<boolean> {
  if (remoteWriteInFlight) return remoteWriteInFlight
  if (!remoteWritePending) return Promise.resolve(true)
  if (saleInProgress) {
    scheduleRemoteWrite(120)
    return Promise.resolve(false)
  }
  if (backendStatus !== 'available') return Promise.resolve(false)
  if (loadState().store?.autoSync === false && !forceRemoteSync && !remoteForcePending) return Promise.resolve(false)
  if (remoteWriteTimer) {
    clearTimeout(remoteWriteTimer)
    remoteWriteTimer = undefined
  }
  const run = performRemoteWrite().finally(() => {
    remoteWriteInFlight = undefined
    if (
      remoteWritePending
      && backendStatus === 'available'
      && !saleInProgress
      && !remoteWriteTimer
      && (loadState().store?.autoSync !== false || forceRemoteSync || remoteForcePending)
    ) {
      scheduleRemoteWrite(0)
    }
  })
  remoteWriteInFlight = run
  return run
}

function queueRemoteWrite(force = false) {
  if (backendStatus !== 'available' || !localDirty) return
  remoteWritePending = true
  if (force) {
    forceRemoteSync = true
    remoteForcePending = true
  }
  if (loadState().store?.autoSync === false && !forceRemoteSync && !remoteForcePending) return
  scheduleRemoteWrite()
}

/**
 * Forces pending workspace writes to flush even when automatic sync is off.
 * Resolves false when the API is unavailable or the save did not complete.
 */
export async function syncRemoteNow(): Promise<boolean> {
  if (backendStatus !== 'available') return false
  forceRemoteSync = true
  try {
    if (remoteWriteInFlight) {
      const ok = await remoteWriteInFlight.catch(() => false)
      if (!ok && !(remoteWritePending && backendStatus === 'available')) return false
    }
    for (let attempt = 0; attempt < 3; attempt += 1) {
      if (!localDirty && !remoteWritePending) return true
      if (remoteWriteTimer) {
        clearTimeout(remoteWriteTimer)
        remoteWriteTimer = undefined
      }
      remoteWritePending = true
      const ok = await flushRemoteWrite()
      if (!ok) return false
      if (!localDirty && !remoteWritePending) return true
    }
    return !localDirty && !remoteWritePending
  } finally {
    forceRemoteSync = false
  }
}

export function getLastSyncError() {
  return remoteWriteError
}

async function hydrateLocalState() {
  cachedState = structuredClone(EMPTY_STATE)
}

type CatalogItem = { variantId: string; stock: number; retailPrice: number; active: boolean }

async function fetchAllCatalog(): Promise<CatalogItem[]> {
  const items: CatalogItem[] = []
  let cursor = ''
  for (let page = 0; page < 20; page += 1) {
    const query = `/api/catalog?limit=250${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`
    const response = await fetch(query, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(8000) })
    if (!response.ok) throw new Error(`Catalogue request failed (${response.status}).`)
    const payload = await response.json() as { items?: CatalogItem[]; nextCursor?: string | null }
    if (Array.isArray(payload.items)) items.push(...payload.items)
    if (!payload.nextCursor) return items
    cursor = payload.nextCursor
  }
  return items
}

async function hydrateReadModels(state: AppState): Promise<AppState> {
  try {
    const [catalog, sales] = await Promise.all([
      fetchAllCatalog(),
      fetch('/api/sales?limit=100', { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(8000) }).then(async (response) => {
        if (!response.ok) throw new Error(`Sales request failed (${response.status}).`)
        return await response.json() as { items?: Sale[] }
      }),
    ])
    const catalogById = new Map(catalog.map((item) => [item.variantId, item]))
    const localById = new Map(state.sales.map((sale) => [sale.id, sale]))
    const remoteSales = (sales.items || []).map((sale) => {
      const local = localById.get(sale.id)
      const remoteItems = Array.isArray(sale.items) ? sale.items : []
      const localItems = Array.isArray(local?.items) ? local.items : []
      return {
        ...(local || {}),
        ...sale,
        items: remoteItems.length ? remoteItems : localItems,
      } as Sale
    })
    const remoteIds = new Set(remoteSales.map((sale) => sale.id))
    const mergedSales = [
      ...remoteSales,
      ...state.sales.filter((sale) => !remoteIds.has(sale.id)),
    ].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    return {
      ...state,
      products: state.products.map((product) => ({
        ...product,
        variants: product.variants.map((variant) => {
          const remote = catalogById.get(variant.id)
          return remote ? { ...variant, stock: remote.stock, retailPrice: remote.retailPrice } : variant
        }),
      })),
      sales: mergedSales,
    }
  } catch {
    return state
  }
}

export function initializeStorage(force = false): Promise<void> {
  if (initialization) return initialization
  try {
    localStorage.removeItem('cr-cosmetics-app-v1')
    localStorage.removeItem('cr-cosmetics-profiles-v1')
    localStorage.removeItem('cr-current-user')
    localStorage.removeItem('cr-barcode-label-prefs')
  } catch {
    // Private browsing may deny storage access; server-backed operation remains safe.
  }
  const startingChangeVersion = localChangeVersion
  initialization = (async () => {
    if (!API_SYNC_ENABLED) return hydrateLocalState()
    const authOnlyRoute = ['/login', '/cashier-login', '/forgot-password', '/reset-password'].includes(window.location.pathname)
    if (authOnlyRoute && !force) {
      await hydrateLocalState()
      return
    }
    if (!onlineListenerAttached) {
      onlineListenerAttached = true
      window.addEventListener('online', () => {
        if (backendStatus === 'available') queueRemoteWrite()
        else if (backendStatus === 'unavailable') void refreshStorage().catch(() => {})
      })
    }
    try {
      const response = await fetch(API_STATE_URL, {
        headers: { accept: 'application/json' },
        signal: AbortSignal.timeout(8000),
      })
      if (response.status === 401 && cachedState?.user) {
        cachedState = { ...cachedState, user: null }
        window.dispatchEvent(new CustomEvent('cr-auth-expired'))
      }
      const contentType = response.headers.get('content-type') || ''
      if (!response.ok || !contentType.includes('application/json')) {
        throw new Error(`Backend unavailable (${response.status}).`)
      }
      const remote = (await response.json()) as {
        state?: Partial<AppState> | null
        revision?: number
        user?: User
      }
      if (!remote || typeof remote !== 'object' || !('state' in remote)) {
        throw new Error('Backend returned an unexpected response.')
      }
      backendStatus = 'available'
      localRevision = Number.isSafeInteger(remote.revision) ? remote.revision! : 0
      if (localChangeVersion !== startingChangeVersion) {
        queueRemoteWrite()
        return
      }
      if (remote.state?.version === STATE_VERSION) {
        const normalized = normalizeState(remote.state)
        writeLocalState(await hydrateReadModels(normalized))
        localDirty = false
      } else {
        const seeded = await loadSeedState()
        const signedIn = remote.user || null
        writeLocalState({
          ...seeded,
          user: signedIn,
          staff: signedIn ? [{
            id: signedIn.id,
            name: signedIn.name,
            role: signedIn.role,
            email: signedIn.email || '',
            store: seeded.store.name || 'CR Cosmetics',
            status: 'Active',
            sales: 0,
          }] : [],
        })
        localDirty = true
        queueRemoteWrite()
      }
    } catch {
      backendStatus = 'unavailable'
      if (cachedState?.user) {
        reportSyncError('Cloud sync is unavailable. Changes cannot be saved until the connection returns.', false)
      } else {
        await hydrateLocalState()
      }
    }
  })()
  return initialization
}

/** Re-hydrate the in-memory store after an authenticated session is created. */
export async function refreshStorage() {
  initialization = undefined
  await initializeStorage(true)
  return loadState()
}

export type StaffAccountSummary = {
  id: string
  name: string
  email: string
  role: string
  isActive?: boolean
  pinEnabled?: boolean
}

export async function createStaffAccount(input: { name: string; email: string; role: string; password: string }) {
  const response = await fetch('/api/admin/users', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
  })
  const payload = await response.json().catch(() => null) as { error?: string; user?: StaffAccountSummary } | null
  if (!response.ok || !payload?.user) throw new Error(payload?.error || 'Could not create the staff account.')
  return payload.user
}

export async function listStaffAccounts(): Promise<StaffAccountSummary[]> {
  const response = await fetch('/api/admin/users', { headers: { accept: 'application/json' } })
  const payload = await response.json().catch(() => null) as { error?: string; users?: StaffAccountSummary[] } | null
  if (!response.ok || !payload?.users) throw new Error(payload?.error || 'Could not load staff accounts.')
  return payload.users
}

export async function updateStaffAccount(
  id: string,
  patch: { name?: string; email?: string; role?: string; isActive?: boolean },
): Promise<StaffAccountSummary> {
  const response = await fetch(`/api/admin/users/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(patch),
  })
  const payload = await response.json().catch(() => null) as { error?: string; user?: StaffAccountSummary } | null
  if (!response.ok || !payload?.user) throw new Error(payload?.error || 'Could not update the staff account.')
  return payload.user
}

export async function deleteStaffAccount(id: string): Promise<void> {
  const response = await fetch(`/api/admin/users/${encodeURIComponent(id)}`, { method: 'DELETE' })
  const payload = await response.json().catch(() => null) as { error?: string } | null
  if (!response.ok) throw new Error(payload?.error || 'Could not delete the staff account.')
}

export function saveState(state: AppState, forceSync = false) {
  localChangeVersion += 1
  localDirty = true
  writeLocalState(state)
  queueRemoteWrite(forceSync)
}

export function updateState(updater: (state: AppState) => AppState, forceSync = false) {
  const next = updater(loadState())
  saveState(next, forceSync)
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

/** Completes a sale through Neon. Price and stock are calculated atomically by
 * the database; the browser never decides whether stock is available. */
export async function completeSaleRemote(sale: Omit<Sale, 'id' | 'receiptNumber' | 'status' | 'syncStatus'>): Promise<AppState> {
  saleInProgress = true
  try {
    // Cancel a debounced cart write and let any in-flight state write finish
    // first, so the sale and the state snapshot never race on the revision.
    if (remoteWriteTimer) {
      clearTimeout(remoteWriteTimer)
      remoteWriteTimer = undefined
    }
    remoteWritePending = false
    while (remoteWriteInFlight) await new Promise((resolve) => setTimeout(resolve, 20))
    const response = await fetch('/api/sales', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ items: sale.items, customerName: sale.customerName, discount: sale.discount, tax: sale.tax, payment: sale.payment }),
      signal: AbortSignal.timeout(15000),
    })
    const payload = await response.json().catch(() => null) as {
      error?: string
      sale?: Omit<Sale, 'items'>
      stock?: Array<{ variantId: string; stock: number }>
      revision?: number
    } | null
    if (!response.ok || !payload?.sale || !payload.stock) throw new Error(payload?.error || 'The sale could not be completed.')
    if (typeof payload.revision === 'number' && Number.isSafeInteger(payload.revision)) localRevision = payload.revision
    const quantities = new Map(payload.stock.map((entry) => [entry.variantId, entry.stock]))
    const current = loadState()
    const next: AppState = {
      ...current,
      products: current.products.map((product) => ({
        ...product,
        variants: product.variants.map((variant) => quantities.has(variant.id) ? { ...variant, stock: quantities.get(variant.id)! } : variant),
      })),
      sales: [{ ...payload.sale, items: sale.items }, ...current.sales],
      cart: [],
    }
    writeLocalState(next)
    localChangeVersion += 1
    localDirty = true
    return next
  } finally {
    saleInProgress = false
    if (localDirty) queueRemoteWrite()
  }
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
  if (!user) {
    // Signing out abandons anything that has not been confirmed by the server.
    syncSession += 1
    localDirty = false
    remoteWritePending = false
    remoteRetryCount = 0
    remoteForcePending = false
    if (remoteWriteTimer) {
      clearTimeout(remoteWriteTimer)
      remoteWriteTimer = undefined
    }
    clearSyncError()
    cachedState = structuredClone(EMPTY_STATE)
    window.dispatchEvent(new CustomEvent('cr-state-change', { detail: cachedState }))
    void fetch('/api/auth/logout', { method: 'POST' }).catch(() => {})
    return
  }
  cachedState = { ...loadState(), user }
  window.dispatchEvent(new CustomEvent('cr-state-change', { detail: cachedState }))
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

export type ProfilePatch = {
  name?: string
  email?: string
  jobTitle?: string | null
  phone?: string | null
  bio?: string | null
  defaultRoute?: '/app/overview' | '/pos'
  compactSidebar?: boolean
  notifyLowStock?: boolean
  notifySales?: boolean
}

/** Persists account details and workspace preferences in Neon, then updates memory. */
export async function saveCurrentUserProfile(patch: ProfilePatch, actionLabel = 'Profile updated'): Promise<User> {
  const response = await fetch('/api/profile', {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(patch),
    signal: AbortSignal.timeout(10000),
  })
  const payload = await response.json().catch(() => null) as { error?: string; user?: User } | null
  if (!response.ok || !payload?.user) throw new Error(payload?.error || 'The profile could not be saved.')
  updateCurrentUserProfile(payload.user, actionLabel)
  return payload.user
}

/** Sets a six-digit POS PIN after verifying the account's current password. */
export async function saveProfilePin(currentPassword: string, pin: string): Promise<User> {
  const response = await fetch('/api/profile/pin', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ currentPassword, pin }),
    signal: AbortSignal.timeout(10000),
  })
  const payload = await response.json().catch(() => null) as { error?: string; user?: User } | null
  if (!response.ok || !payload?.user) throw new Error(payload?.error || 'The POS PIN could not be saved.')
  const nextUser: User = { ...payload.user, pinEnabled: true }
  updateCurrentUserProfile(nextUser, 'POS access PIN updated')
  return nextUser
}

export async function removeProfilePin(currentPassword: string): Promise<User> {
  const response = await fetch('/api/profile/pin', {
    method: 'DELETE',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ currentPassword }),
    signal: AbortSignal.timeout(10000),
  })
  const payload = await response.json().catch(() => null) as { error?: string; user?: User } | null
  if (!response.ok || !payload?.user) throw new Error(payload?.error || 'The POS PIN could not be removed.')
  const nextUser: User = { ...payload.user, pinEnabled: false }
  updateCurrentUserProfile(nextUser, 'POS access PIN removed')
  return nextUser
}

/** Uploads a compressed profile photo to Neon and updates the signed-in account. */
export async function uploadProfileAvatar(_userId: string, dataUrl: string): Promise<string> {
  const response = await fetch('/api/profile/avatar', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ dataUrl }),
    signal: AbortSignal.timeout(15000),
  })
  const payload = await response.json().catch(() => null) as { error?: string; user?: User } | null
  if (!response.ok || !payload?.user) throw new Error(payload?.error || 'The profile photo could not be saved.')
  updateCurrentUserProfile({ ...payload.user, avatar: payload.user.avatar || dataUrl }, 'Profile photo updated')
  return payload.user.avatar || dataUrl
}

export async function removeProfileAvatar(_userId: string): Promise<void> {
  const response = await fetch('/api/profile/avatar', { method: 'DELETE', signal: AbortSignal.timeout(10000) })
  const payload = await response.json().catch(() => null) as { error?: string; user?: User } | null
  if (!response.ok || !payload?.user) throw new Error(payload?.error || 'The profile photo could not be removed.')
  updateCurrentUserProfile({ ...payload.user, avatar: undefined }, 'Profile photo removed')
}

export type RefundInput = {
  saleId?: string
  receiptNumber?: string
  items?: Array<{ variantId: string; quantity: number }>
  restock?: boolean
  reason?: string
  refundMethod?: string
}

export async function refundSaleRemote(input: RefundInput): Promise<{ refundAmount: number; unitsReturned: number }> {
  const response = await fetch('/api/sales/refund', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
    signal: AbortSignal.timeout(15000),
  })
  const payload = await response.json().catch(() => null) as {
    error?: string
    refundAmount?: number
    unitsReturned?: number
    status?: string
    stock?: Array<{ variantId: string; stock: number }>
    revision?: number
  } | null
  if (!response.ok || typeof payload?.refundAmount !== 'number') throw new Error(payload?.error || 'The refund could not be completed.')
  if (typeof payload.revision === 'number' && Number.isSafeInteger(payload.revision)) localRevision = payload.revision
  await refreshStorage()
  return { refundAmount: payload.refundAmount, unitsReturned: Number(payload.unitsReturned) || 0 }
}

export async function closeShiftRemote(input: { countedCash: number; notes?: string }): Promise<{ shift: import('../types/domain').PosShift; reportNumber: string }> {
  const response = await fetch('/api/shifts/close', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
    signal: AbortSignal.timeout(15000),
  })
  const payload = await response.json().catch(() => null) as {
    error?: string
    shift?: import('../types/domain').PosShift
    reportNumber?: string
    auditLog?: AppState['auditLogs'][number]
    revision?: number
  } | null
  if (!response.ok || !payload?.shift) throw new Error(payload?.error || 'The shift could not be closed.')
  if (typeof payload.revision === 'number' && Number.isSafeInteger(payload.revision)) localRevision = payload.revision
  const closed = payload.shift
  const current = loadState()
  const exists = current.shifts.some((entry) => entry.id === closed.id)
  const next: AppState = {
    ...current,
    shifts: exists ? current.shifts.map((entry) => (entry.id === closed.id ? closed : entry)) : [closed, ...current.shifts],
    auditLogs: payload.auditLog ? [payload.auditLog, ...current.auditLogs].slice(0, 500) : current.auditLogs,
  }
  // The API already committed this shift and audit entry to the workspace, so
  // update memory without queuing a redundant write that could clobber newer data.
  writeLocalState(next)
  return { shift: closed, reportNumber: payload.reportNumber || closed.reportNumber || '' }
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
