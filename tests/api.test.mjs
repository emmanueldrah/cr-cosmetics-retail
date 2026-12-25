import { PGlite } from '@electric-sql/pglite'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import {
  boundedInt,
  deleteStaffAccountRecord,
  ensureBootstrapUser,
  ensureOrganizations,
  mergePermittedState,
  migrate,
  parseCookies,
  parseOrigin,
  parseProfile,
  publicUser,
  resolveAppOrigin,
  stateForUser,
  updateStaffAccountRecord,
  validateState,
} from '../api/index.mjs'
import { createSql } from './helpers/pglite-sql.mjs'

function sampleState() {
  return {
    version: 4,
    user: {},
    store: { name: 'Test Store', currency: 'GHS' },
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

async function createDatabase() {
  const db = new PGlite()
  const sql = createSql(db)
  await migrate(sql)
  return { db, sql }
}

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

describe('API helpers', () => {
  afterEach(() => restoreEnv())

  it('validates trusted app origins and rejects insecure ones', () => {
    setEnv({ NODE_ENV: 'production', APP_URL: 'https://shop.example.com/path?x=1', VERCEL_URL: undefined, VERCEL_PROJECT_PRODUCTION_URL: undefined })
    expect(resolveAppOrigin({ headers: { host: 'evil.example' } })).toBe('https://shop.example.com')
    expect(parseOrigin('http://shop.example.com')).toBeNull()
    expect(parseOrigin('http://localhost:5173')).toBe('http://localhost:5173')
    expect(parseOrigin('https://user:pass@shop.example.com')).toBeNull()

    setEnv({ APP_URL: undefined, VERCEL_PROJECT_PRODUCTION_URL: 'cr-shop.vercel.app' })
    expect(resolveAppOrigin({ headers: { host: 'evil.example' } })).toBe('https://cr-shop.vercel.app')

    setEnv({ VERCEL_PROJECT_PRODUCTION_URL: undefined, VERCEL_URL: 'cr-shop-preview.vercel.app' })
    expect(resolveAppOrigin({ headers: { host: 'evil.example' } })).toBe('https://cr-shop-preview.vercel.app')

    setEnv({ VERCEL_URL: undefined })
    expect(resolveAppOrigin({ headers: { host: 'evil.example' } })).toBeNull()
  })

  it('parses cookies defensively and bounds numeric input', () => {
    expect(parseCookies({ headers: { cookie: 'cr_session=a%20b; malformed=%E0%A4%A; other=1' } })).toEqual({
      cr_session: 'a b',
      other: '1',
    })
    expect(boundedInt('999', 50, 1, 100)).toBe(100)
    expect(boundedInt('abc', 50, 1, 100)).toBe(50)
    expect(boundedInt('', 50, 1, 100)).toBe(50)
    expect(boundedInt('-2', 50, 1, 100)).toBe(1)
    expect(boundedInt(12.9, 50, 1, 100)).toBe(12)
  })

  it('filters profile fields and tolerates malformed stored JSON', () => {
    expect(parseProfile(JSON.stringify({ role: 'Owner', name: 'X', phone: '123', unknown: true }))).toEqual({ phone: '123' })
    expect(parseProfile('{not json')).toEqual({})
    const user = publicUser({
      id: '1',
      organization_id: 'o',
      email: 'e@example.com',
      name: 'N',
      role: 'Cashier',
      profile: '{bad json',
      is_active: true,
    })
    expect(user).toMatchObject({ role: 'Cashier', pinEnabled: false, isActive: true })
    expect(user).not.toHaveProperty('phone')
  })

  it('validates workspace snapshots and enforces role permissions', () => {
    const state = sampleState()
    expect(validateState(state)).toBe(true)
    expect(validateState({ ...state, version: '4' })).toBe(false)
    expect(validateState({ ...state, version: 5 })).toBe(false)
    expect(validateState({ ...state, sales: 'nope' })).toBe(false)

    const cashier = { id: 'u1', role: 'Cashier', name: 'Cashier User' }
    const raw = JSON.stringify({
      ...state,
      sales: [{ id: 's1' }],
      staff: [{ id: 'x' }],
      auditLogs: [{ id: 'a' }],
      heldSales: [{ cashier: 'Cashier User' }, { cashier: 'Someone Else' }],
    })
    const visible = stateForUser(raw, cashier)
    expect(visible.sales).toEqual([])
    expect(visible.staff).toEqual([])
    expect(visible.auditLogs).toEqual([])
    expect(visible.heldSales).toEqual([{ cashier: 'Cashier User' }])
    expect(visible.user.name).toBe('Cashier User')

    const merged = mergePermittedState(
      state,
      { ...state, cart: [], products: [], customers: [{ id: 'evil' }], user: { role: 'Owner', name: 'evil' } },
      cashier,
    )
    expect(merged.products).toHaveLength(2)
    expect(merged.cart).toEqual([])
    expect(merged.customers).toEqual([])
    expect(merged.user).toMatchObject({ role: 'Cashier', name: 'Cashier User' })
  })
})

describe('Neon schema and SQL functions', () => {
  let db
  let sql

  beforeAll(async () => {
    ({ db, sql } = await createDatabase())
  })

  afterAll(async () => {
    await db.close()
  })

  it('migrates idempotently and bootstraps the first administrator once', async () => {
    await migrate(sql)
    setEnv({
      BOOTSTRAP_ADMIN_EMAIL: 'owner@example.com',
      BOOTSTRAP_ADMIN_PASSWORD: 'correct-horse-battery-staple',
      BOOTSTRAP_ADMIN_NAME: 'Store Owner',
      BOOTSTRAP_ORGANIZATION_NAME: 'Test Cosmetics',
    })
    await ensureBootstrapUser(sql)
    await ensureBootstrapUser(sql)
    await ensureOrganizations(sql)
    restoreEnv()

    const users = await sql`SELECT id, organization_id, email, role FROM retail_users`
    const orgs = await sql`SELECT id, name FROM retail_organizations`
    expect(users).toHaveLength(1)
    expect(users[0].role).toBe('Super Admin')
    expect(users[0].email).toBe('owner@example.com')
    expect(orgs).toEqual([{ id: users[0].organization_id, name: 'Test Cosmetics' }])
  })

  it('saves workspace snapshots with revision guards and catalog projection', async () => {
    const [org] = await sql`SELECT id FROM retail_organizations`
    const [owner] = await sql`SELECT id FROM retail_users`
    const state = sampleState()

    const [initial] = await sql`SELECT * FROM retail_save_workspace(${org.id}::uuid, 0::bigint, ${JSON.stringify(state)}::jsonb, ${owner.id}::uuid, true)`
    expect(Number(initial.revision)).toBe(1)

    const stale = await sql`SELECT * FROM retail_save_workspace(${org.id}::uuid, 0::bigint, ${JSON.stringify(state)}::jsonb, ${owner.id}::uuid, true)`
    expect(stale).toHaveLength(0)

    const variants = await sql`SELECT variant_id, active, retail_price FROM retail_variants WHERE organization_id = ${org.id} ORDER BY variant_id`
    expect(variants).toEqual([
      { variant_id: 'v1', active: true, retail_price: '12.50' },
      { variant_id: 'v2', active: true, retail_price: '20.00' },
      { variant_id: 'v3', active: false, retail_price: '5.00' },
    ])

    const next = sampleState()
    next.products[0].variants = [{ id: 'v1', name: 'V1', sku: 'SKU1', barcode: '111', stock: 3, retailPrice: 13 }]
    next.products[1].status = 'Active'
    next.products[1].variants[0].stock = 1e20
    next.products[1].variants[0].retailPrice = 1e20
    next.extra = { preserved: true }

    const [second] = await sql`SELECT * FROM retail_save_workspace(${org.id}::uuid, 1::bigint, ${JSON.stringify(next)}::jsonb, ${owner.id}::uuid, true)`
    expect(Number(second.revision)).toBe(2)
    const projected = await sql`SELECT v.variant_id, v.active, i.stock_quantity, v.retail_price
      FROM retail_variants v JOIN retail_inventory i USING (organization_id, variant_id)
      WHERE v.organization_id = ${org.id} ORDER BY v.variant_id`
    expect(projected).toEqual([
      { variant_id: 'v1', active: true, stock_quantity: 3, retail_price: '13.00' },
      { variant_id: 'v2', active: false, stock_quantity: 4, retail_price: '20.00' },
      { variant_id: 'v3', active: true, stock_quantity: 2147483647, retail_price: '9999999999.99' },
    ])
    const [workspace] = await sql`SELECT revision, payload->'extra' AS extra FROM retail_workspace_state WHERE organization_id = ${org.id}`
    expect(workspace.extra).toEqual({ preserved: true })

    await sql`SELECT * FROM retail_save_workspace(${org.id}::uuid, 2::bigint, ${JSON.stringify({ ...next, products: [] })}::jsonb, ${owner.id}::uuid, false)`
    const untouched = await sql`SELECT variant_id, active FROM retail_variants WHERE organization_id = ${org.id} ORDER BY variant_id`
    expect(untouched).toEqual([
      { variant_id: 'v1', active: true },
      { variant_id: 'v2', active: false },
      { variant_id: 'v3', active: true },
    ])
  })

  it('completes sales and refunds atomically with workspace stock and cart updates', async () => {
    const [org] = await sql`SELECT id FROM retail_organizations`
    const [owner] = await sql`SELECT id FROM retail_users`

    const cartState = sampleState()
    cartState.products[0].variants = [{ id: 'v1', name: 'V1', sku: 'SKU1', barcode: '111', stock: 10, retailPrice: 13 }]
    cartState.cart = [{ productId: 'p1', variantId: 'v1', name: 'Product 1', variant: 'V1', price: 13, quantity: 2, lineTotal: 26 }]
    const [seeded] = await sql`SELECT * FROM retail_save_workspace(${org.id}::uuid, 3::bigint, ${JSON.stringify(cartState)}::jsonb, ${owner.id}::uuid, true)`
    expect(Number(seeded.revision)).toBe(4)

    const saleId = crypto.randomUUID()
    const items = JSON.stringify([{ variant_id: 'v1', quantity: 2 }])
    const payment = JSON.stringify({ method: 'Cash', amount: 100, reference: '' })
    const [sale] = await sql`SELECT * FROM retail_complete_sale(${org.id}::uuid, ${saleId}::uuid, ${owner.id}::uuid, 'Store Owner', 'CR-TEST-1', '', ${items}::jsonb, ${payment}::jsonb, 0, 0)`
    expect(Number(sale.total)).toBe(26)
    expect(Number(sale.revision)).toBe(5)

    const [inventory] = await sql`SELECT stock_quantity FROM retail_inventory WHERE organization_id = ${org.id} AND variant_id = 'v1'`
    expect(inventory.stock_quantity).toBe(8)
    const [workspace] = await sql`SELECT revision, payload->'cart' AS cart, payload->'products' AS products FROM retail_workspace_state WHERE organization_id = ${org.id}`
    expect(Number(workspace.revision)).toBe(5)
    expect(workspace.cart).toEqual([])
    expect(workspace.products[0].variants.find((variant) => variant.id === 'v1').stock).toBe(8)

    const stale = await sql`SELECT * FROM retail_save_workspace(${org.id}::uuid, 4::bigint, ${JSON.stringify(cartState)}::jsonb, ${owner.id}::uuid, true)`
    expect(stale).toHaveLength(0)

    await expect(sql`SELECT * FROM retail_complete_sale(${org.id}::uuid, ${crypto.randomUUID()}::uuid, ${owner.id}::uuid, 'Store Owner', 'CR-TEST-OOS', '', ${JSON.stringify([{ variant_id: 'v1', quantity: 99 }])}::jsonb, ${payment}::jsonb, 0, 0)`).rejects.toThrow(/Insufficient stock/)

    const refundItems = JSON.stringify([{ variantId: 'v1', quantity: 2 }])
    const [refund] = await sql`SELECT * FROM retail_refund_sale(${org.id}::uuid, ${saleId}::uuid, ${owner.id}::uuid, 'Store Owner', ${refundItems}::jsonb, true, 'returned', 'Cash')`
    expect(Number(refund.refund_amount)).toBe(26)
    const [restocked] = await sql`SELECT stock_quantity FROM retail_inventory WHERE organization_id = ${org.id} AND variant_id = 'v1'`
    expect(restocked.stock_quantity).toBe(10)
    const [afterRefund] = await sql`SELECT revision, payload->'products' AS products FROM retail_workspace_state WHERE organization_id = ${org.id}`
    expect(Number(afterRefund.revision)).toBe(6)
    expect(afterRefund.products[0].variants.find((variant) => variant.id === 'v1').stock).toBe(10)

    await expect(sql`SELECT * FROM retail_refund_sale(${org.id}::uuid, ${saleId}::uuid, ${owner.id}::uuid, 'Store Owner', NULL::jsonb, false, 'again', 'Cash')`).rejects.toThrow(/already been refunded/)
  })

  it('guards staff updates and deletes against races, references, and losing the last administrator', async () => {
    const [org] = await sql`SELECT id FROM retail_organizations`
    const [owner] = await sql`SELECT id, organization_id, email, name, role, is_active FROM retail_users WHERE email = 'owner@example.com'`

    let outcome = await updateStaffAccountRecord(sql, {
      organizationId: org.id,
      target: owner,
      nextName: owner.name,
      nextEmail: owner.email,
      nextRole: 'Manager',
      nextActive: true,
    })
    expect(outcome).toMatchObject({ ok: false, status: 400 })

    outcome = await deleteStaffAccountRecord(sql, { organizationId: org.id, target: owner })
    expect(outcome).toMatchObject({ ok: false, status: 409 })
    expect(outcome.error).toMatch(/recorded sales/)

    const backup = { id: crypto.randomUUID(), email: 'admin2@example.com', name: 'Admin Two' }
    await sql`INSERT INTO retail_users (id, organization_id, email, name, role, password_hash)
      VALUES (${backup.id}, ${org.id}, ${backup.email}, ${backup.name}, 'Super Admin', 'scrypt$00$00')`

    outcome = await updateStaffAccountRecord(sql, {
      organizationId: org.id,
      target: owner,
      nextName: owner.name,
      nextEmail: owner.email,
      nextRole: 'Manager',
      nextActive: true,
    })
    expect(outcome.ok).toBe(true)
    expect(outcome.user.role).toBe('Manager')

    outcome = await updateStaffAccountRecord(sql, {
      organizationId: org.id,
      target: owner,
      nextName: 'Stale Name',
      nextEmail: owner.email,
      nextRole: owner.role,
      nextActive: true,
    })
    expect(outcome).toMatchObject({ ok: false, status: 409 })

    const [fresh] = await sql`SELECT id, organization_id, email, name, role, is_active FROM retail_users WHERE id = ${owner.id}`
    outcome = await updateStaffAccountRecord(sql, {
      organizationId: org.id,
      target: fresh,
      nextName: 'Renamed Owner',
      nextEmail: fresh.email,
      nextRole: 'Manager',
      nextActive: true,
    })
    expect(outcome.ok).toBe(true)
    expect(outcome.user.name).toBe('Renamed Owner')

    outcome = await updateStaffAccountRecord(sql, {
      organizationId: org.id,
      target: owner,
      nextName: 'Stale Email',
      nextEmail: 'other@example.com',
      nextRole: 'Manager',
      nextActive: true,
    })
    expect(outcome).toMatchObject({ ok: false, status: 409 })

    const cashier = { id: crypto.randomUUID(), email: 'cashier@example.com', name: 'Cashier' }
    await sql`INSERT INTO retail_users (id, organization_id, email, name, role, password_hash)
      VALUES (${cashier.id}, ${org.id}, ${cashier.email}, ${cashier.name}, 'Cashier', 'scrypt$00$00')`
    await sql`UPDATE retail_workspace_state SET updated_by = ${cashier.id} WHERE organization_id = ${org.id}`
    const [cashierRow] = await sql`SELECT id, organization_id, role, is_active FROM retail_users WHERE id = ${cashier.id}`
    outcome = await deleteStaffAccountRecord(sql, { organizationId: org.id, target: cashierRow })
    expect(outcome.ok).toBe(true)
    const [workspace] = await sql`SELECT updated_by FROM retail_workspace_state WHERE organization_id = ${org.id}`
    expect(workspace.updated_by).toBeNull()
  })

  it('refuses to delete the last active administrator without activity', async () => {
    const orgId = crypto.randomUUID()
    await sql`INSERT INTO retail_organizations (id, name) VALUES (${orgId}, 'Fresh Org')`
    const adminId = crypto.randomUUID()
    await sql`INSERT INTO retail_users (id, organization_id, email, name, role, password_hash)
      VALUES (${adminId}, ${orgId}, 'sole@example.com', 'Sole Admin', 'Owner', 'scrypt$00$00')`
    const [target] = await sql`SELECT id, organization_id, role, is_active FROM retail_users WHERE id = ${adminId}`
    const outcome = await deleteStaffAccountRecord(sql, { organizationId: orgId, target })
    expect(outcome).toMatchObject({ ok: false, status: 400 })
    const rows = await sql`SELECT id FROM retail_users WHERE id = ${adminId}`
    expect(rows).toHaveLength(1)
  })
})
