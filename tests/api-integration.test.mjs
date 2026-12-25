import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { createSql } from './helpers/pglite-sql.mjs'

const harness = vi.hoisted(() => ({ sql: null }))
vi.mock('@neondatabase/serverless', () => ({ neon: () => harness.sql }))

const savedEnv = {}
function setEnv(values) {
  for (const [key, value] of Object.entries(values)) {
    if (!(key in savedEnv)) savedEnv[key] = process.env[key]
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
}
function restoreEnv() {
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
    delete savedEnv[key]
  }
}

function createRequest({ method = 'GET', url = '/api/health', headers = {}, body } = {}) {
  const payload = body === undefined ? null : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))
  return {
    method,
    url,
    headers: { host: 'retail.example.com', 'x-forwarded-for': '203.0.113.10', ...headers },
    async *[Symbol.asyncIterator]() {
      if (payload) yield payload
    },
  }
}

function createResponse() {
  const headers = {}
  let rawBody = ''
  const response = {
    statusCode: 200,
    headersSent: false,
    writableEnded: false,
    headers,
    setHeader(name, value) {
      headers[String(name).toLowerCase()] = value
    },
    getHeader(name) {
      return headers[String(name).toLowerCase()]
    },
    end(chunk = '') {
      if (chunk) rawBody += String(chunk)
      response.writableEnded = true
    },
    get body() {
      return rawBody ? JSON.parse(rawBody) : null
    },
  }
  return response
}

async function call(options) {
  const response = createResponse()
  await handler(createRequest(options), response)
  return { status: response.statusCode, headers: response.headers, body: response.body }
}

function sessionCookieFrom(headers) {
  const raw = String(headers['set-cookie'] || '')
  const match = raw.match(/cr_session=([^;]+)/)
  if (!match) throw new Error('Missing session cookie in response.')
  return `cr_session=${match[1]}`
}

function sampleState() {
  return {
    version: 4,
    user: {},
    store: { name: 'Integration Store', currency: 'GHS', autoSync: true },
    cart: [],
    heldSales: [],
    products: [
      {
        id: 'p1',
        name: 'Product 1',
        brand: 'Brand',
        category: 'Cat',
        minStock: 5,
        status: 'Active',
        variants: [
          { id: 'v1', name: 'V1', sku: 'SKU1', barcode: '111', stock: 10, retailPrice: 12.5 },
          { id: 'v2', name: 'V2', sku: 'SKU2', barcode: '222', stock: 4, retailPrice: 20 },
        ],
      },
      {
        id: 'p2',
        name: 'Product 2',
        brand: 'Brand',
        category: 'Cat',
        minStock: 2,
        status: 'Inactive',
        variants: [{ id: 'v3', name: 'V3', sku: 'SKU3', barcode: '333', stock: 7, retailPrice: 5 }],
      },
    ],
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

let db
let handler
let ownerCookie

beforeAll(async () => {
  db = new PGlite()
  harness.sql = createSql(db)
  setEnv({
    DATABASE_URL: 'postgresql://integration:test@localhost:5432/retail',
    BOOTSTRAP_ADMIN_EMAIL: 'owner@example.com',
    BOOTSTRAP_ADMIN_PASSWORD: 'correct-horse-battery-staple',
    BOOTSTRAP_ADMIN_NAME: 'Store Owner',
    BOOTSTRAP_ORGANIZATION_NAME: 'Integration Cosmetics',
  })
  const module = await import('../api/index.mjs')
  handler = module.default
})

afterAll(async () => {
  restoreEnv()
  await db.close()
})

describe('Vercel function HTTP flows', () => {
  it('bootstraps the database, rejects bad credentials, and authenticates a session', async () => {
    const health = await call({ url: '/api/health' })
    expect(health.status).toBe(200)
    expect(health.body).toEqual({ status: 'ok', database: 'neon' })

    const badLogin = await call({
      method: 'POST',
      url: '/api/auth/login',
      body: { email: 'owner@example.com', password: 'wrong-password-1234' },
    })
    expect(badLogin.status).toBe(401)

    const login = await call({
      method: 'POST',
      url: '/api/auth/login',
      body: { email: 'owner@example.com', password: 'correct-horse-battery-staple' },
    })
    expect(login.status).toBe(200)
    expect(login.body.user).toMatchObject({ email: 'owner@example.com', role: 'Super Admin', isActive: true })
    expect(String(login.headers['set-cookie'])).toContain('HttpOnly')
    ownerCookie = sessionCookieFrom(login.headers)

    expect((await call({ url: '/api/state' })).status).toBe(401)

    const stateResponse = await call({ url: '/api/state', headers: { cookie: ownerCookie } })
    expect(stateResponse.status).toBe(200)
    expect(stateResponse.body).toMatchObject({ state: null, revision: 0 })

    const users = await call({ url: '/api/admin/users', headers: { cookie: ownerCookie } })
    expect(users.status).toBe(200)
    expect(users.body.users).toHaveLength(1)
  })

  it('saves workspace snapshots with revision checks and paginates the catalogue', async () => {
    const state = sampleState()
    const save = await call({
      method: 'PUT',
      url: '/api/state',
      headers: { cookie: ownerCookie, 'if-match': '0' },
      body: { state },
    })
    expect(save.status).toBe(200)
    expect(save.body.revision).toBe(1)

    const stale = await call({
      method: 'PUT',
      url: '/api/state',
      headers: { cookie: ownerCookie, 'if-match': '0' },
      body: { state },
    })
    expect(stale.status).toBe(409)

    const missingRevision = await call({
      method: 'PUT',
      url: '/api/state',
      headers: { cookie: ownerCookie },
      body: { state },
    })
    expect(missingRevision.status).toBe(428)

    const invalid = await call({
      method: 'PUT',
      url: '/api/state',
      headers: { cookie: ownerCookie, 'if-match': '1' },
      body: { state: { version: 4, store: {}, cart: [] } },
    })
    expect(invalid.status).toBe(400)

    const unsupportedVersion = await call({
      method: 'PUT',
      url: '/api/state',
      headers: { cookie: ownerCookie, 'if-match': '1' },
      body: { state: { ...state, version: 5 } },
    })
    expect(unsupportedVersion.status).toBe(400)

    const loaded = await call({ url: '/api/state', headers: { cookie: ownerCookie } })
    expect(loaded.status).toBe(200)
    expect(loaded.body.revision).toBe(1)
    expect(loaded.body.state.store.name).toBe('Integration Store')
    expect(loaded.body.user.email).toBe('owner@example.com')

    const catalog = await call({ url: '/api/catalog?limit=250', headers: { cookie: ownerCookie } })
    expect(catalog.status).toBe(200)
    expect(catalog.body.items).toHaveLength(3)
    expect(catalog.body.items.find((item) => item.variantId === 'v3')).toMatchObject({ active: false, stock: 7, retailPrice: 5 })

    const firstPage = await call({ url: '/api/catalog?limit=1', headers: { cookie: ownerCookie } })
    expect(firstPage.body.items.map((item) => item.variantId)).toEqual(['v1'])
    expect(firstPage.body.nextCursor).toBe('v1')
    const secondPage = await call({ url: '/api/catalog?limit=1&cursor=v1', headers: { cookie: ownerCookie } })
    expect(secondPage.body.items.map((item) => item.variantId)).toEqual(['v2'])
  })

  it('completes a sale, updates workspace stock, and processes a refund', async () => {
    const saleResponse = await call({
      method: 'POST',
      url: '/api/sales',
      headers: { cookie: ownerCookie },
      body: {
        items: [{ variantId: 'v1', quantity: 2 }],
        payment: { method: 'Cash', amount: 100 },
        customerName: 'Walk-in Customer',
      },
    })
    expect(saleResponse.status).toBe(201)
    expect(saleResponse.body.sale).toMatchObject({ total: 25, status: 'Completed', receiptNumber: expect.stringMatching(/^CR-/) })
    expect(saleResponse.body.stock).toEqual([{ variantId: 'v1', stock: 8 }])
    expect(saleResponse.body.revision).toBe(2)

    const afterSale = await call({ url: '/api/state', headers: { cookie: ownerCookie } })
    expect(afterSale.body.revision).toBe(2)
    expect(afterSale.body.state.cart).toEqual([])
    expect(afterSale.body.state.products[0].variants.find((variant) => variant.id === 'v1').stock).toBe(8)

    const salesFeed = await call({ url: '/api/sales?limit=50', headers: { cookie: ownerCookie } })
    expect(salesFeed.status).toBe(200)
    expect(salesFeed.body.items).toHaveLength(1)
    expect(salesFeed.body.items[0]).toMatchObject({ id: saleResponse.body.sale.id, total: 25, status: 'Completed' })
    expect(salesFeed.body.items[0].items[0]).toMatchObject({ variantId: 'v1', quantity: 2, lineTotal: 25 })

    const outOfStock = await call({
      method: 'POST',
      url: '/api/sales',
      headers: { cookie: ownerCookie },
      body: { items: [{ variantId: 'v1', quantity: 99 }], payment: { method: 'Cash', amount: 1000 } },
    })
    expect(outOfStock.status).toBe(409)
    expect(outOfStock.body.error).toMatch(/Insufficient stock/)

    const invalidSales = [
      { items: [{ variantId: 'v1', quantity: 1.5 }], payment: { method: 'Cash', amount: 100 } },
      { items: [{ variantId: 'v1', quantity: 1e20 }], payment: { method: 'Cash', amount: 100 } },
      { items: [{ variantId: 'v1', quantity: 1 }], payment: { method: 'Cash', amount: 100 }, discount: -1 },
      { items: [{ variantId: 'v1', quantity: 1 }], payment: { method: 'Cash', amount: 100 }, discount: 1e20 },
      { items: [{ variantId: 'v1', quantity: 1 }], payment: { method: 'Cash', amount: 1e20 } },
      { items: Array.from({ length: 501 }, () => ({ variantId: 'v1', quantity: 1 })), payment: { method: 'Cash', amount: 100 } },
    ]
    for (const body of invalidSales) {
      const rejected = await call({ method: 'POST', url: '/api/sales', headers: { cookie: ownerCookie }, body })
      expect(rejected.status).toBe(400)
    }

    const refund = await call({
      method: 'POST',
      url: '/api/sales/refund',
      headers: { cookie: ownerCookie },
      body: { saleId: saleResponse.body.sale.id, restock: true, reason: 'Customer return', refundMethod: 'Cash' },
    })
    expect(refund.status).toBe(200)
    expect(refund.body).toMatchObject({ refundAmount: 25, unitsReturned: 2, status: 'Refunded' })
    expect(refund.body.stock).toEqual([{ variantId: 'v1', stock: 10 }])
    expect(refund.body.revision).toBe(3)

    const afterRefund = await call({ url: '/api/state', headers: { cookie: ownerCookie } })
    expect(afterRefund.body.revision).toBe(3)
    expect(afterRefund.body.state.products[0].variants.find((variant) => variant.id === 'v1').stock).toBe(10)

    const refundedFeed = await call({ url: '/api/sales?limit=50', headers: { cookie: ownerCookie } })
    expect(refundedFeed.body.items[0]).toMatchObject({ status: 'Refunded', refundAmount: 25 })

    const invalidRefund = await call({
      method: 'POST',
      url: '/api/sales/refund',
      headers: { cookie: ownerCookie },
      body: { saleId: saleResponse.body.sale.id, items: [{ variantId: 'v1', quantity: 1e20 }] },
    })
    expect(invalidRefund.status).toBe(400)

    const duplicateRefund = await call({
      method: 'POST',
      url: '/api/sales/refund',
      headers: { cookie: ownerCookie },
      body: { saleId: saleResponse.body.sale.id, restock: false },
    })
    expect(duplicateRefund.status).toBe(409)
  })

  it('updates profiles, manages staff accounts, and enforces role boundaries', async () => {
    const profile = await call({
      method: 'PATCH',
      url: '/api/profile',
      headers: { cookie: ownerCookie },
      body: { name: 'Owner Updated', phone: '0240000000', compactSidebar: true, role: 'Cashier', unknownField: 'ignored' },
    })
    expect(profile.status).toBe(200)
    expect(profile.body.user).toMatchObject({
      name: 'Owner Updated',
      phone: '0240000000',
      compactSidebar: true,
      role: 'Super Admin',
    })
    expect(profile.body.user).not.toHaveProperty('unknownField')

    const created = await call({
      method: 'POST',
      url: '/api/admin/users',
      headers: { cookie: ownerCookie },
      body: { name: 'Staff One', email: 'staff1@example.com', role: 'Cashier', password: 'staff-password-1234' },
    })
    expect(created.status).toBe(201)
    const staffId = created.body.user.id

    const staffLogin = await call({
      method: 'POST',
      url: '/api/auth/login',
      body: { email: 'staff1@example.com', password: 'staff-password-1234' },
    })
    expect(staffLogin.status).toBe(200)
    const staffCookie = sessionCookieFrom(staffLogin.headers)
    expect((await call({ url: '/api/admin/users', headers: { cookie: staffCookie } })).status).toBe(403)
    expect((await call({ url: '/api/state', headers: { cookie: staffCookie } })).status).toBe(200)

    const deactivated = await call({
      method: 'PATCH',
      url: `/api/admin/users/${staffId}`,
      headers: { cookie: ownerCookie },
      body: { isActive: false },
    })
    expect(deactivated.status).toBe(200)
    expect(deactivated.body.user.isActive).toBe(false)
    expect((await call({ url: '/api/state', headers: { cookie: staffCookie } })).status).toBe(401)

    const reactivated = await call({
      method: 'PATCH',
      url: `/api/admin/users/${staffId}`,
      headers: { cookie: ownerCookie },
      body: { isActive: true, role: 'Manager' },
    })
    expect(reactivated.status).toBe(200)
    expect(reactivated.body.user).toMatchObject({ isActive: true, role: 'Manager' })

    const deleted = await call({
      method: 'DELETE',
      url: `/api/admin/users/${staffId}`,
      headers: { cookie: ownerCookie },
    })
    expect(deleted.status).toBe(200)
    const users = await call({ url: '/api/admin/users', headers: { cookie: ownerCookie } })
    expect(users.body.users.map((user) => user.email)).toEqual(['owner@example.com'])
  })

  it('emails a password reset link, consumes the token once, and revokes old sessions', async () => {
    setEnv({
      APP_URL: 'https://shop.example.com/base?ignored=1',
      RESEND_API_KEY: 're_test_key',
      RECEIPT_FROM_EMAIL: 'receipts@example.com',
    })
    const sent = []
    const originalFetch = globalThis.fetch
    globalThis.fetch = vi.fn(async (url, options = {}) => {
      sent.push({ url: String(url), body: JSON.parse(String(options.body || '{}')) })
      return { ok: true, status: 200 }
    })
    try {
      const forgot = await call({
        method: 'POST',
        url: '/api/auth/forgot-password',
        body: { email: 'owner@example.com' },
      })
      expect(forgot.status).toBe(200)
      expect(sent).toHaveLength(1)
      expect(sent[0].url).toBe('https://api.resend.com/emails')
      expect(sent[0].body.to).toEqual(['owner@example.com'])
      expect(sent[0].body.html).toContain('https://shop.example.com/reset-password?token=')

      const tokenMatch = sent[0].body.html.match(/reset-password\?token=([A-Za-z0-9_-]+)/)
      expect(tokenMatch).not.toBeNull()
      const token = tokenMatch[1]

      const reset = await call({
        method: 'POST',
        url: '/api/auth/reset-password',
        body: { token, password: 'new-owner-password-123' },
      })
      expect(reset.status).toBe(200)
      expect((await call({
        method: 'POST',
        url: '/api/auth/reset-password',
        body: { token, password: 'another-owner-password-123' },
      })).status).toBe(400)

      const oldPassword = await call({
        method: 'POST',
        url: '/api/auth/login',
        body: { email: 'owner@example.com', password: 'correct-horse-battery-staple' },
      })
      expect(oldPassword.status).toBe(401)

      const newLogin = await call({
        method: 'POST',
        url: '/api/auth/login',
        body: { email: 'owner@example.com', password: 'new-owner-password-123' },
      })
      expect(newLogin.status).toBe(200)
      expect((await call({ url: '/api/state', headers: { cookie: ownerCookie } })).status).toBe(401)
      ownerCookie = sessionCookieFrom(newLogin.headers)
      expect((await call({ url: '/api/state', headers: { cookie: ownerCookie } })).status).toBe(200)
    } finally {
      globalThis.fetch = originalFetch
      restoreEnv()
    }
  })

  it('signs out and invalidates the session cookie', async () => {
    const logout = await call({ method: 'POST', url: '/api/auth/logout', headers: { cookie: ownerCookie } })
    expect(logout.status).toBe(200)
    expect(String(logout.headers['set-cookie'])).toContain('Max-Age=0')
    expect((await call({ url: '/api/state', headers: { cookie: ownerCookie } })).status).toBe(401)
  })
})
