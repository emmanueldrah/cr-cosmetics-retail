import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function remoteState(name = 'Remote Store', autoSync = true) {
  return {
    version: 4,
    user: { id: 'u1', name: 'Store Owner', role: 'Owner', email: 'owner@example.com' },
    store: { name, currency: 'GHS', autoSync },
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
}

function createWindow() {
  const target = new EventTarget()
  return {
    location: { pathname: '/app/overview' },
    addEventListener: target.addEventListener.bind(target),
    removeEventListener: target.removeEventListener.bind(target),
    dispatchEvent: target.dispatchEvent.bind(target),
    events: [],
    listen(type, sink = undefined) {
      target.addEventListener(type, (event) => {
        this.events.push({ type, detail: event.detail })
        if (sink) sink(event)
      })
    },
  }
}

async function setupStorage(fetchMock) {
  const windowMock = createWindow()
  Object.defineProperty(globalThis, 'window', { value: windowMock, configurable: true, writable: true })
  Object.defineProperty(globalThis, 'localStorage', { value: { removeItem() {} }, configurable: true, writable: true })
  globalThis.fetch = fetchMock
  vi.resetModules()
  const storage = await import('../src/services/storage.ts')
  await storage.initializeStorage()
  return { storage, windowMock }
}

function baseFetch({ state = remoteState('Rev 3'), revision = 3, onPut } = {}) {
  let getCount = 0
  let currentRevision = revision
  const fetchMock = vi.fn(async (url, options = {}) => {
    const target = String(url)
    const method = String(options.method || 'GET').toUpperCase()
    if (target === '/api/state' && method === 'GET') {
      getCount += 1
      return jsonResponse({ state: typeof state === 'function' ? state(getCount) : state, revision: typeof revision === 'function' ? revision(getCount) : revision, user: remoteState().user })
    }
    if (target.startsWith('/api/catalog')) return jsonResponse({ items: [], nextCursor: null })
    if (target.startsWith('/api/sales')) return jsonResponse({ items: [] })
    if (target === '/api/state' && method === 'PUT') {
      if (onPut) return await onPut(options, currentRevision)
      currentRevision += 1
      return jsonResponse({ revision: currentRevision, updatedAt: new Date().toISOString() })
    }
    if (target === '/api/auth/logout') return jsonResponse({ ok: true })
    throw new Error(`Unexpected request: ${method} ${target}`)
  })
  return { fetchMock, getCount: () => getCount }
}

function putRequests(fetchMock) {
  return fetchMock.mock.calls.filter(([, options]) => String(options?.method || 'GET').toUpperCase() === 'PUT')
}

describe('storage sync engine', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  afterEach(() => {
    vi.useRealTimers()
    delete globalThis.window
    delete globalThis.localStorage
    delete globalThis.fetch
  })

  it('hydrates from the API and flushes saves with the server revision', async () => {
    let revision = 3
    const { fetchMock } = baseFetch({
      onPut: async () => {
        revision += 1
        return jsonResponse({ revision })
      },
    })
    const { storage, windowMock } = await setupStorage(fetchMock)
    expect(storage.loadState().store.name).toBe('Rev 3')
    windowMock.listen('cr-state-change')

    storage.saveState({ ...storage.loadState(), store: { ...storage.loadState().store, name: 'First Edit' } })
    await expect(storage.syncRemoteNow()).resolves.toBe(true)
    expect(storage.getLastSyncError()).toBe('')

    storage.saveState({ ...storage.loadState(), store: { ...storage.loadState().store, name: 'Second Edit' } })
    await expect(storage.syncRemoteNow()).resolves.toBe(true)

    const puts = putRequests(fetchMock)
    expect(puts).toHaveLength(2)
    expect(puts[0][1].headers['if-match']).toBe('3')
    expect(JSON.parse(puts[0][1].body).state.store.name).toBe('First Edit')
    expect(puts[1][1].headers['if-match']).toBe('4')

    await expect(storage.syncRemoteNow()).resolves.toBe(true)
    expect(putRequests(fetchMock)).toHaveLength(2)
    expect(windowMock.events.some((event) => event.type === 'cr-state-change')).toBe(true)
  })

  it('retries transient failures with backoff and reports recovery', async () => {
    vi.useFakeTimers()
    let putCount = 0
    const { fetchMock } = baseFetch({
      onPut: async () => {
        putCount += 1
        if (putCount === 1) return jsonResponse({ error: 'Backend save failed (500).' }, 500)
        return jsonResponse({ revision: 4 })
      },
    })
    const { storage, windowMock } = await setupStorage(fetchMock)
    const events = []
    windowMock.listen('cr-sync-error', (event) => events.push({ type: 'cr-sync-error', detail: event.detail }))
    windowMock.listen('cr-sync-restored', () => events.push({ type: 'cr-sync-restored' }))

    storage.saveState({ ...storage.loadState(), store: { ...storage.loadState().store, name: 'Pending Edit' } })
    await expect(storage.syncRemoteNow()).resolves.toBe(false)
    expect(storage.getLastSyncError()).toBe('Backend save failed (500).')
    expect(events).toContainEqual({ type: 'cr-sync-error', detail: { message: 'Backend save failed (500).', retrying: true } })
    expect(putRequests(fetchMock)).toHaveLength(1)

    await vi.advanceTimersByTimeAsync(1_000)
    for (let index = 0; index < 20 && storage.getLastSyncError() !== ''; index += 1) {
      await Promise.resolve()
    }

    expect(putRequests(fetchMock)).toHaveLength(2)
    expect(storage.getLastSyncError()).toBe('')
    expect(events).toContainEqual({ type: 'cr-sync-restored' })

    storage.saveState({ ...storage.loadState(), store: { ...storage.loadState().store, name: 'After Recovery' } })
    await expect(storage.syncRemoteNow()).resolves.toBe(true)
    expect(putRequests(fetchMock)[2][1].headers['if-match']).toBe('4')
  })

  it('keeps retrying forced saves when automatic sync is turned off', async () => {
    vi.useFakeTimers()
    let putCount = 0
    const { fetchMock } = baseFetch({
      state: remoteState('Manual Store', false),
      onPut: async () => {
        putCount += 1
        if (putCount === 1) return jsonResponse({ error: 'Backend save failed (500).' }, 500)
        return jsonResponse({ revision: 4 })
      },
    })
    const { storage } = await setupStorage(fetchMock)

    storage.saveState({ ...storage.loadState(), store: { ...storage.loadState().store, name: 'Unforced Edit' } })
    await vi.advanceTimersByTimeAsync(500)
    expect(putRequests(fetchMock)).toHaveLength(0)

    storage.saveState({ ...storage.loadState(), store: { ...storage.loadState().store, name: 'Forced Edit' } }, true)
    await expect(storage.syncRemoteNow()).resolves.toBe(false)
    expect(putRequests(fetchMock)).toHaveLength(1)
    expect(storage.getLastSyncError()).toBe('Backend save failed (500).')

    await vi.advanceTimersByTimeAsync(1_000)
    for (let index = 0; index < 20 && storage.getLastSyncError() !== ''; index += 1) await Promise.resolve()
    expect(putRequests(fetchMock)).toHaveLength(2)
    expect(storage.getLastSyncError()).toBe('')
    expect(JSON.parse(putRequests(fetchMock)[1][1].body).state.store.name).toBe('Forced Edit')
  })

  it('keeps the loaded workspace when a refresh fails', async () => {
    let failGet = false
    const { fetchMock } = baseFetch()
    const original = fetchMock.getMockImplementation()
    fetchMock.mockImplementation(async (url, options = {}) => {
      if (failGet && String(url) === '/api/state' && String(options.method || 'GET').toUpperCase() === 'GET') {
        throw new Error('network down')
      }
      return original(url, options)
    })
    const { storage } = await setupStorage(fetchMock)
    expect(storage.loadState().user?.email).toBe('owner@example.com')
    failGet = true
    await storage.refreshStorage()
    expect(storage.loadState().user?.email).toBe('owner@example.com')
    expect(storage.loadState().store.name).toBe('Rev 3')
    expect(storage.getLastSyncError()).toContain('Cloud sync is unavailable')
  })

  it('stops on authentication expiry and asks the shell to sign in again', async () => {
    const { fetchMock } = baseFetch({
      onPut: async () => jsonResponse({ error: 'Authentication required.' }, 401),
    })
    const { storage, windowMock } = await setupStorage(fetchMock)
    const expired = []
    windowMock.listen('cr-auth-expired', () => expired.push(true))

    storage.saveState({ ...storage.loadState(), store: { ...storage.loadState().store, name: 'Unauthorized Edit' } })
    await expect(storage.syncRemoteNow()).resolves.toBe(false)
    expect(expired).toHaveLength(1)
    expect(storage.getLastSyncError()).toBe('')
    expect(putRequests(fetchMock)).toHaveLength(1)

    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(putRequests(fetchMock)).toHaveLength(1)
  })

  it('refreshes from the server after a revision conflict', async () => {
    const { fetchMock } = baseFetch({
      state: (call) => remoteState(call === 1 ? 'Base State' : 'Server Latest'),
      revision: (call) => (call === 1 ? 3 : 7),
      onPut: async () => jsonResponse({ error: 'This record changed elsewhere. Refresh and try again.' }, 409),
    })
    const { storage, windowMock } = await setupStorage(fetchMock)
    expect(storage.loadState().store.name).toBe('Base State')
    const conflicts = []
    windowMock.listen('cr-sync-conflict', () => conflicts.push(true))

    storage.saveState({ ...storage.loadState(), store: { ...storage.loadState().store, name: 'Local Edit' } })
    await expect(storage.syncRemoteNow()).resolves.toBe(false)
    expect(conflicts).toHaveLength(1)
    expect(storage.loadState().store.name).toBe('Server Latest')

    globalThis.fetch = vi.fn(async (url, options = {}) => {
      const target = String(url)
      const method = String(options.method || 'GET').toUpperCase()
      if (target === '/api/state' && method === 'PUT') return jsonResponse({ revision: 8 })
      if (target.startsWith('/api/catalog')) return jsonResponse({ items: [], nextCursor: null })
      if (target.startsWith('/api/sales')) return jsonResponse({ items: [] })
      throw new Error(`Unexpected request: ${method} ${target}`)
    })
    storage.saveState({ ...storage.loadState(), store: { ...storage.loadState().store, name: 'After Conflict' } })
    await expect(storage.syncRemoteNow()).resolves.toBe(true)
    const puts = putRequests(globalThis.fetch)
    expect(puts).toHaveLength(1)
    expect(puts[0][1].headers['if-match']).toBe('7')
  })

  it('drops stale writes that finish after sign-out', async () => {
    let putCount = 0
    let releaseFirstPut
    const firstPut = new Promise((resolve) => {
      releaseFirstPut = resolve
    })
    const { fetchMock } = baseFetch({
      onPut: async () => {
        putCount += 1
        if (putCount === 1) {
          await firstPut
          return jsonResponse({ revision: 99 })
        }
        return jsonResponse({ revision: 4 })
      },
    })
    const { storage } = await setupStorage(fetchMock)
    storage.saveState({ ...storage.loadState(), store: { ...storage.loadState().store, name: 'Signed-out Edit' } })
    const pendingSync = storage.syncRemoteNow()
    while (putRequests(fetchMock).length === 0) await new Promise((resolve) => setTimeout(resolve, 1))

    storage.setCurrentUser(null)
    expect(storage.loadState().user).toBeNull()
    releaseFirstPut()
    await expect(pendingSync).resolves.toBe(false)

    storage.setCurrentUser({ id: 'u1', name: 'Store Owner', role: 'Owner', email: 'owner@example.com' })
    storage.saveState({ ...storage.loadState(), store: { ...storage.loadState().store, name: 'Fresh Session Edit' } })
    await expect(storage.syncRemoteNow()).resolves.toBe(true)
    const puts = putRequests(fetchMock)
    expect(puts).toHaveLength(2)
    expect(puts[1][1].headers['if-match']).toBe('3')
  })
})
