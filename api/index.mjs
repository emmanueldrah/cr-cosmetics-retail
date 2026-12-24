import { createHash, randomBytes, randomUUID, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { neon } from '@neondatabase/serverless'

const scrypt = promisify(scryptCallback)
const SESSION_TTL_SECONDS = 60 * 60 * 12
const MAX_BODY_BYTES = 4_000_000
const PROTECTED_PROFILE_KEYS = new Set(['id', 'organizationId', 'email', 'name', 'role', 'pin', 'password', 'passwordHash'])
const ADMIN_ROLES = new Set(['Owner', 'Super Admin', 'Administrator'])
const ROLES = new Set(['Owner', 'Super Admin', 'Administrator', 'Manager', 'Cashier', 'Beauty Consultant', 'Inventory Staff', 'Accountant'])
const WRITE_ROLES = new Set(ROLES)
let sqlClient
let schemaReady

function send(response, status, body, headers = {}) {
  response.statusCode = status
  response.setHeader('content-type', 'application/json; charset=utf-8')
  response.setHeader('cache-control', 'no-store')
  response.setHeader('x-content-type-options', 'nosniff')
  for (const [name, value] of Object.entries(headers)) response.setHeader(name, value)
  response.end(JSON.stringify(body))
}

function database() {
  if (sqlClient) return sqlClient
  const connectionString = process.env.DATABASE_URL
  if (!connectionString) throw new Error('DATABASE_URL is not configured.')
  sqlClient = neon(connectionString)
  return sqlClient
}

async function migrate(sql) {
  await sql.transaction([
    sql`CREATE EXTENSION IF NOT EXISTS pgcrypto`,
    sql`CREATE TABLE IF NOT EXISTS retail_organizations (
      id UUID PRIMARY KEY,
      name TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`,
    sql`CREATE TABLE IF NOT EXISTS retail_users (
      id UUID PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      role TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`,
    sql`ALTER TABLE retail_users ADD COLUMN IF NOT EXISTS organization_id UUID REFERENCES retail_organizations(id)`,
    sql`ALTER TABLE retail_users ADD COLUMN IF NOT EXISTS profile JSONB NOT NULL DEFAULT '{}'::jsonb`,
    sql`CREATE TABLE IF NOT EXISTS retail_sessions (
      token_hash TEXT PRIMARY KEY,
      user_id UUID NOT NULL REFERENCES retail_users(id) ON DELETE CASCADE,
      expires_at TIMESTAMPTZ NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`,
    sql`CREATE TABLE IF NOT EXISTS retail_state (
      singleton BOOLEAN PRIMARY KEY DEFAULT true CHECK (singleton),
      revision BIGINT NOT NULL DEFAULT 0,
      payload JSONB NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_by UUID REFERENCES retail_users(id)
    )`,
    sql`CREATE TABLE IF NOT EXISTS retail_workspace_state (
      organization_id UUID PRIMARY KEY REFERENCES retail_organizations(id) ON DELETE CASCADE,
      revision BIGINT NOT NULL DEFAULT 0,
      payload JSONB NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_by UUID REFERENCES retail_users(id)
    )`,
    sql`CREATE INDEX IF NOT EXISTS retail_sessions_expiry_idx ON retail_sessions (expires_at)`,
    sql`CREATE TABLE IF NOT EXISTS retail_rate_limits (
      bucket TEXT PRIMARY KEY,
      window_started_at TIMESTAMPTZ NOT NULL,
      request_count INTEGER NOT NULL CHECK (request_count > 0)
    )`,
    sql`CREATE TABLE IF NOT EXISTS retail_variants (
      organization_id UUID NOT NULL REFERENCES retail_organizations(id) ON DELETE CASCADE,
      variant_id TEXT NOT NULL,
      product_id TEXT NOT NULL,
      product_name TEXT NOT NULL,
      brand TEXT NOT NULL DEFAULT '',
      variant_name TEXT NOT NULL,
      sku TEXT NOT NULL DEFAULT '',
      barcode TEXT NOT NULL DEFAULT '',
      retail_price NUMERIC(12,2) NOT NULL CHECK (retail_price >= 0),
      active BOOLEAN NOT NULL DEFAULT true,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (organization_id, variant_id)
    )`,
    sql`CREATE INDEX IF NOT EXISTS retail_variants_lookup_idx ON retail_variants (organization_id, sku, barcode)`,
    sql`CREATE TABLE IF NOT EXISTS retail_inventory (
      organization_id UUID NOT NULL REFERENCES retail_organizations(id) ON DELETE CASCADE,
      variant_id TEXT NOT NULL,
      stock_quantity INTEGER NOT NULL CHECK (stock_quantity >= 0),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (organization_id, variant_id),
      FOREIGN KEY (organization_id, variant_id) REFERENCES retail_variants(organization_id, variant_id) ON DELETE CASCADE
    )`,
    sql`CREATE TABLE IF NOT EXISTS retail_sales (
      id UUID PRIMARY KEY,
      organization_id UUID NOT NULL REFERENCES retail_organizations(id) ON DELETE CASCADE,
      receipt_number TEXT NOT NULL,
      cashier_id UUID NOT NULL REFERENCES retail_users(id),
      cashier_name TEXT NOT NULL,
      customer_name TEXT,
      subtotal NUMERIC(12,2) NOT NULL,
      discount NUMERIC(12,2) NOT NULL DEFAULT 0,
      tax NUMERIC(12,2) NOT NULL DEFAULT 0,
      total NUMERIC(12,2) NOT NULL,
      payment_method TEXT NOT NULL,
      payment_amount NUMERIC(12,2) NOT NULL,
      payment_reference TEXT,
      status TEXT NOT NULL DEFAULT 'Completed',
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      UNIQUE (organization_id, receipt_number)
    )`,
    sql`CREATE INDEX IF NOT EXISTS retail_sales_feed_idx ON retail_sales (organization_id, created_at DESC)`,
    sql`CREATE TABLE IF NOT EXISTS retail_sale_items (
      sale_id UUID NOT NULL REFERENCES retail_sales(id) ON DELETE CASCADE,
      variant_id TEXT NOT NULL,
      product_id TEXT NOT NULL,
      product_name TEXT NOT NULL,
      brand TEXT NOT NULL,
      variant_name TEXT NOT NULL,
      quantity INTEGER NOT NULL CHECK (quantity > 0),
      unit_price NUMERIC(12,2) NOT NULL,
      line_total NUMERIC(12,2) NOT NULL,
      PRIMARY KEY (sale_id, variant_id)
    )`,
    sql`CREATE TABLE IF NOT EXISTS retail_inventory_movements (
      id UUID PRIMARY KEY,
      organization_id UUID NOT NULL REFERENCES retail_organizations(id) ON DELETE CASCADE,
      variant_id TEXT NOT NULL,
      change_quantity INTEGER NOT NULL,
      before_quantity INTEGER NOT NULL,
      after_quantity INTEGER NOT NULL,
      movement_type TEXT NOT NULL,
      reference TEXT NOT NULL,
      actor_id UUID REFERENCES retail_users(id),
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`,
    sql`CREATE INDEX IF NOT EXISTS retail_inventory_movements_feed_idx ON retail_inventory_movements (organization_id, created_at DESC)`,
    sql`CREATE OR REPLACE FUNCTION retail_complete_sale(
      p_organization_id UUID, p_sale_id UUID, p_cashier_id UUID, p_cashier_name TEXT,
      p_receipt_number TEXT, p_customer_name TEXT, p_items JSONB, p_payment JSONB,
      p_discount NUMERIC, p_tax NUMERIC
    ) RETURNS TABLE (sale_id UUID, receipt_number TEXT, created_at TIMESTAMPTZ, subtotal NUMERIC, total NUMERIC)
    LANGUAGE plpgsql AS $$
    DECLARE item RECORD; priced RECORD; calculated_subtotal NUMERIC := 0; sale_total NUMERIC; created TIMESTAMPTZ := now();
    BEGIN
      IF jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN RAISE EXCEPTION 'A sale must contain items'; END IF;
      FOR item IN SELECT variant_id, sum(quantity)::INTEGER AS quantity FROM jsonb_to_recordset(p_items) AS x(variant_id TEXT, quantity INTEGER) WHERE quantity > 0 GROUP BY variant_id ORDER BY variant_id LOOP
        SELECT v.*, i.stock_quantity INTO priced FROM retail_variants v JOIN retail_inventory i ON i.organization_id = v.organization_id AND i.variant_id = v.variant_id
        WHERE v.organization_id = p_organization_id AND v.variant_id = item.variant_id AND v.active FOR UPDATE OF i;
        IF NOT FOUND THEN RAISE EXCEPTION 'Product is unavailable'; END IF;
        IF priced.stock_quantity < item.quantity THEN RAISE EXCEPTION 'Insufficient stock for %', priced.product_name; END IF;
        UPDATE retail_inventory SET stock_quantity = stock_quantity - item.quantity, updated_at = created WHERE organization_id = p_organization_id AND variant_id = item.variant_id;
        INSERT INTO retail_inventory_movements (id, organization_id, variant_id, change_quantity, before_quantity, after_quantity, movement_type, reference, actor_id)
        VALUES (gen_random_uuid(), p_organization_id, item.variant_id, -item.quantity, priced.stock_quantity, priced.stock_quantity - item.quantity, 'Sale', p_receipt_number, p_cashier_id);
        calculated_subtotal := calculated_subtotal + priced.retail_price * item.quantity;
      END LOOP;
      sale_total := calculated_subtotal - greatest(coalesce(p_discount, 0), 0) + greatest(coalesce(p_tax, 0), 0);
      IF sale_total < 0 THEN RAISE EXCEPTION 'Invalid sale total'; END IF;
      INSERT INTO retail_sales (id, organization_id, receipt_number, cashier_id, cashier_name, customer_name, subtotal, discount, tax, total, payment_method, payment_amount, payment_reference, created_at)
      VALUES (p_sale_id, p_organization_id, p_receipt_number, p_cashier_id, p_cashier_name, nullif(p_customer_name, ''), calculated_subtotal, greatest(coalesce(p_discount, 0), 0), greatest(coalesce(p_tax, 0), 0), sale_total, p_payment->>'method', coalesce((p_payment->>'amount')::numeric, sale_total), nullif(p_payment->>'reference', ''), created);
      INSERT INTO retail_sale_items (sale_id, variant_id, product_id, product_name, brand, variant_name, quantity, unit_price, line_total)
      SELECT p_sale_id, r.variant_id, v.product_id, v.product_name, v.brand, v.variant_name, r.quantity, v.retail_price, v.retail_price * r.quantity
      FROM (SELECT variant_id, sum(quantity)::INTEGER AS quantity FROM jsonb_to_recordset(p_items) AS x(variant_id TEXT, quantity INTEGER) GROUP BY variant_id) r
      JOIN retail_variants v ON v.organization_id = p_organization_id AND v.variant_id = r.variant_id;
      RETURN QUERY SELECT p_sale_id, p_receipt_number, created, calculated_subtotal, sale_total;
    END $$`,
    sql`DELETE FROM retail_sessions WHERE expires_at <= now()`,
    sql`DELETE FROM retail_rate_limits WHERE window_started_at <= now() - interval '1 day'`,
  ])
}

let ready

function ensureSchema(sql) {
  if (!schemaReady) {
    schemaReady = (async () => {
      const rows = await sql`SELECT to_regclass('public.retail_workspace_state') IS NOT NULL AS ready`
      if (!rows[0]?.ready) await migrate(sql)
    })().catch((error) => {
      schemaReady = undefined
      throw error
    })
  }
  return schemaReady
}

function ensureReady(sql) {
  if (!ready) {
    ready = (async () => {
      await ensureSchema(sql)
      await ensureBootstrapUser(sql)
      await ensureOrganizations(sql)
    })().catch((error) => {
      ready = undefined
      throw error
    })
  }
  return ready
}

async function passwordHash(password) {
  const salt = randomBytes(16).toString('hex')
  const derived = await scrypt(password, salt, 64)
  return `scrypt$${salt}$${Buffer.from(derived).toString('hex')}`
}

async function passwordMatches(password, encoded) {
  const [algorithm, salt, expected] = String(encoded).split('$')
  if (algorithm !== 'scrypt' || !salt || !expected) return false
  const actual = Buffer.from(await scrypt(password, salt, 64))
  const expectedBuffer = Buffer.from(expected, 'hex')
  return actual.length === expectedBuffer.length && timingSafeEqual(actual, expectedBuffer)
}

function tokenHash(token) {
  return createHash('sha256').update(token).digest('hex')
}

function clientIp(request) {
  const forwarded = request.headers['x-vercel-forwarded-for'] || request.headers['x-forwarded-for'] || request.headers['x-real-ip'] || 'unknown'
  return String(Array.isArray(forwarded) ? forwarded[0] : forwarded).split(',')[0].trim() || 'unknown'
}

async function enforceRateLimit(sql, { scope, key, limit, windowSeconds }) {
  const bucket = `${scope}:${createHash('sha256').update(String(key)).digest('hex')}`
  const rows = await sql`INSERT INTO retail_rate_limits (bucket, window_started_at, request_count)
    VALUES (${bucket}, now(), 1)
    ON CONFLICT (bucket) DO UPDATE SET
      window_started_at = CASE
        WHEN retail_rate_limits.window_started_at <= now() - (${windowSeconds} * interval '1 second') THEN now()
        ELSE retail_rate_limits.window_started_at
      END,
      request_count = CASE
        WHEN retail_rate_limits.window_started_at <= now() - (${windowSeconds} * interval '1 second') THEN 1
        ELSE retail_rate_limits.request_count + 1
      END
    RETURNING request_count, window_started_at`
  const row = rows[0]
  if (Number(row.request_count) <= limit) return
  const retryAfter = Math.max(1, Math.ceil((new Date(row.window_started_at).getTime() + windowSeconds * 1000 - Date.now()) / 1000))
  throw Object.assign(new Error('Too many requests. Please try again later.'), { status: 429, retryAfter })
}

function parseCookies(request) {
  return Object.fromEntries(String(request.headers.cookie || '').split(';').map((part) => {
    const index = part.indexOf('=')
    return index < 0 ? [] : [part.slice(0, index).trim(), decodeURIComponent(part.slice(index + 1).trim())]
  }).filter((part) => part.length === 2))
}

function sessionCookie(token, expires) {
  return `cr_session=${encodeURIComponent(token)}; Path=/api; HttpOnly; Secure; SameSite=Strict; Max-Age=${SESSION_TTL_SECONDS}; Expires=${expires.toUTCString()}`
}

const clearSessionCookie = 'cr_session=; Path=/api; HttpOnly; Secure; SameSite=Strict; Max-Age=0'

async function readJson(request) {
  const chunks = []
  let length = 0
  for await (const chunk of request) {
    length += chunk.length
    if (length > MAX_BODY_BYTES) throw Object.assign(new Error('Request body is too large.'), { status: 413 })
    chunks.push(chunk)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw Object.assign(new Error('Request body must be valid JSON.'), { status: 400 })
  }
}

function publicUser(row) {
  const raw = row.profile
  const profile = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : typeof raw === 'string' ? JSON.parse(raw) : {}
  return { ...profile, id: row.id, organizationId: row.organization_id, email: row.email, name: row.name, role: row.role }
}

function validEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)
}

function canAdministerUsers(user) {
  return ADMIN_ROLES.has(user.role)
}

async function ensureBootstrapUser(sql) {
  const email = process.env.BOOTSTRAP_ADMIN_EMAIL?.trim().toLowerCase()
  const password = process.env.BOOTSTRAP_ADMIN_PASSWORD
  if (!email || !password) return
  const [{ count }] = await sql`SELECT count(*)::int AS count FROM retail_users`
  if (count > 0) return
  if (!validEmail(email)) throw new Error('BOOTSTRAP_ADMIN_EMAIL must be a valid email address.')
  if (password.length < 14) throw new Error('BOOTSTRAP_ADMIN_PASSWORD must be at least 14 characters.')
  const hash = await passwordHash(password)
  const organizationId = randomUUID()
  await sql.transaction([
    sql`INSERT INTO retail_organizations (id, name) VALUES (${organizationId}, ${process.env.BOOTSTRAP_ORGANIZATION_NAME?.trim() || 'CR Cosmetics'})`,
    sql`INSERT INTO retail_users (id, organization_id, email, name, role, password_hash)
      VALUES (${randomUUID()}, ${organizationId}, ${email}, ${process.env.BOOTSTRAP_ADMIN_NAME?.trim() || 'Store Owner'}, 'Super Admin', ${hash})
      ON CONFLICT (email) DO NOTHING`,
  ])
}

async function ensureOrganizations(sql) {
  const [organizations, legacy] = await sql.transaction([
    sql`SELECT id FROM retail_organizations ORDER BY created_at ASC LIMIT 1`,
    sql`SELECT payload, revision, updated_at, updated_by FROM retail_state WHERE singleton = true`,
  ])
  let organizationId = organizations[0]?.id
  if (!organizationId) {
    const [created] = await sql`INSERT INTO retail_organizations (id, name) VALUES (${randomUUID()}, 'CR Cosmetics') RETURNING id`
    organizationId = created.id
  }
  const queries = [sql`UPDATE retail_users SET organization_id = ${organizationId} WHERE organization_id IS NULL`]
  if (legacy[0]) {
    queries.push(sql`INSERT INTO retail_workspace_state (organization_id, revision, payload, updated_at, updated_by)
      VALUES (${organizationId}, ${legacy[0].revision}, ${JSON.stringify(legacy[0].payload)}::jsonb, ${legacy[0].updated_at}, ${legacy[0].updated_by})
      ON CONFLICT (organization_id) DO NOTHING`)
  }
  await sql.transaction(queries)
}

async function currentUser(request, sql) {
  const token = parseCookies(request).cr_session
  if (!token) return null
  const rows = await sql`SELECT u.id, u.organization_id, u.email, u.name, u.role, u.profile
    FROM retail_sessions s JOIN retail_users u ON u.id = s.user_id
    WHERE s.token_hash = ${tokenHash(token)} AND s.expires_at > now()`
  return rows[0] || null
}

function stateForUser(payload, user) {
  const state = payload && typeof payload === 'object' ? structuredClone(payload) : null
  if (!state) return null
  state.user = publicUser(user)
  return state
}

function validateState(state) {
  const requiredArrays = ['cart', 'heldSales', 'products', 'customers', 'sales', 'purchaseOrders', 'suppliers', 'inventoryMovements', 'syncQueue', 'staff', 'auditLogs', 'notifications', 'shifts', 'promoCodes']
  return Boolean(state && typeof state === 'object' && Number.isInteger(state.version) && state.store && typeof state.store === 'object' && requiredArrays.every((key) => Array.isArray(state[key])))
}

function sanitizeState(state, user) {
  const clean = structuredClone(state)
  clean.user = publicUser(user)
  return clean
}

async function projectCatalog(sql, organizationId, state) {
  const products = Array.isArray(state?.products) ? state.products : []
  const rows = products.flatMap((product) => (Array.isArray(product.variants) ? product.variants.map((variant) => ({
    variantId: String(variant.id), productId: String(product.id), productName: String(product.name || ''), brand: String(product.brand || ''),
    variantName: String(variant.name || ''), sku: String(variant.sku || ''), barcode: String(variant.barcode || ''),
    retailPrice: Number(variant.retailPrice) || 0, stock: Math.max(0, Math.floor(Number(variant.stock) || 0)), active: product.status !== 'Inactive',
  })) : []))
  if (!rows.length) return
  const serialized = JSON.stringify(rows)
  await sql.transaction([
    sql`INSERT INTO retail_variants (organization_id, variant_id, product_id, product_name, brand, variant_name, sku, barcode, retail_price, active)
      SELECT ${organizationId}, x."variantId", x."productId", x."productName", x.brand, x."variantName", x.sku, x.barcode, x."retailPrice", x.active
      FROM jsonb_to_recordset(${serialized}::jsonb) AS x("variantId" TEXT, "productId" TEXT, "productName" TEXT, brand TEXT, "variantName" TEXT, sku TEXT, barcode TEXT, "retailPrice" NUMERIC, stock INTEGER, active BOOLEAN)
      ON CONFLICT (organization_id, variant_id) DO UPDATE SET product_id = EXCLUDED.product_id, product_name = EXCLUDED.product_name, brand = EXCLUDED.brand, variant_name = EXCLUDED.variant_name, sku = EXCLUDED.sku, barcode = EXCLUDED.barcode, retail_price = EXCLUDED.retail_price, active = EXCLUDED.active, updated_at = now()`,
    sql`INSERT INTO retail_inventory (organization_id, variant_id, stock_quantity)
      SELECT ${organizationId}, x."variantId", x.stock
      FROM jsonb_to_recordset(${serialized}::jsonb) AS x("variantId" TEXT, stock INTEGER)
      ON CONFLICT (organization_id, variant_id) DO UPDATE SET stock_quantity = EXCLUDED.stock_quantity, updated_at = now()`,
  ])
}

async function handle(request, response) {
  const sql = database()
  await ensureReady(sql)
  const url = new URL(request.url || '/', 'https://retail.local')
  const path = url.pathname.replace(/^\/api/, '') || '/'

  if (request.method === 'GET' && path === '/health') {
    await sql`SELECT 1`
    return send(response, 200, { status: 'ok', database: 'neon' })
  }

  if (request.method === 'POST' && path === '/auth/login') {
    const body = await readJson(request)
    const email = String(body?.email || '').trim().toLowerCase()
    const password = String(body?.password || '')
    if (!email || !password) return send(response, 400, { error: 'Email and password are required.' })
    await enforceRateLimit(sql, { scope: 'login-ip', key: clientIp(request), limit: 10, windowSeconds: 15 * 60 })
    await enforceRateLimit(sql, { scope: 'login-email', key: email, limit: 5, windowSeconds: 15 * 60 })
    const rows = await sql`SELECT id, organization_id, email, name, role, profile, password_hash FROM retail_users WHERE email = ${email}`
    const user = rows[0]
    if (!user || !(await passwordMatches(password, user.password_hash))) return send(response, 401, { error: 'Invalid email or password.' })
    const token = randomBytes(32).toString('base64url')
    const expires = new Date(Date.now() + SESSION_TTL_SECONDS * 1000)
    await sql`INSERT INTO retail_sessions (token_hash, user_id, expires_at) VALUES (${tokenHash(token)}, ${user.id}, ${expires.toISOString()})`
    return send(response, 200, { user: publicUser(user) }, { 'set-cookie': sessionCookie(token, expires) })
  }

  if (request.method === 'POST' && path === '/auth/logout') {
    const token = parseCookies(request).cr_session
    if (token) await sql`DELETE FROM retail_sessions WHERE token_hash = ${tokenHash(token)}`
    return send(response, 200, { ok: true }, { 'set-cookie': clearSessionCookie })
  }

  const user = await currentUser(request, sql)
  if (!user) return send(response, 401, { error: 'Authentication required.' })

  if (request.method === 'GET' && path === '/auth/session') return send(response, 200, { user: publicUser(user) })

  if (request.method === 'PATCH' && path === '/profile') {
    const body = await readJson(request)
    if (!body || typeof body !== 'object' || Array.isArray(body)) return send(response, 400, { error: 'Profile details are invalid.' })
    const existing = user.profile && typeof user.profile === 'object' && !Array.isArray(user.profile) ? user.profile : {}
    const nextProfile = Object.fromEntries(Object.entries(existing).filter(([key]) => !PROTECTED_PROFILE_KEYS.has(key)))
    let name = user.name
    let email = user.email
    if ('name' in body) {
      name = String(body.name ?? '').trim()
      if (name.length < 2 || name.length > 120) return send(response, 400, { error: 'Enter a full name between 2 and 120 characters.' })
    }
    if ('email' in body) {
      email = String(body.email ?? '').trim().toLowerCase()
      if (!validEmail(email)) return send(response, 400, { error: 'Enter a valid email address.' })
    }
    for (const [field, maxLength] of [['jobTitle', 80], ['phone', 40], ['bio', 300]]) {
      if (!(field in body)) continue
      const value = body[field]
      if (value === null || value === undefined || String(value).trim() === '') {
        delete nextProfile[field]
        continue
      }
      const text = String(value).trim()
      if (text.length > maxLength) return send(response, 400, { error: `The ${field} value is too long.` })
      nextProfile[field] = text
    }
    if ('defaultRoute' in body) {
      if (!['/app/overview', '/pos'].includes(body.defaultRoute)) return send(response, 400, { error: 'Choose a valid default landing page.' })
      nextProfile.defaultRoute = body.defaultRoute
    }
    for (const field of ['compactSidebar', 'notifyLowStock', 'notifySales']) {
      if (!(field in body)) continue
      if (typeof body[field] !== 'boolean') return send(response, 400, { error: `${field} must be true or false.` })
      nextProfile[field] = body[field]
    }
    try {
      const [updated] = await sql`UPDATE retail_users
        SET name = ${name}, email = ${email}, profile = ${JSON.stringify(nextProfile)}::jsonb, updated_at = now()
        WHERE id = ${user.id}
        RETURNING id, organization_id, email, name, role, profile`
      return send(response, 200, { user: publicUser(updated) })
    } catch (error) {
      if (error?.code === '23505') return send(response, 409, { error: 'Another account already uses that email address.' })
      throw error
    }
  }

  if (request.method === 'POST' && path === '/profile/password') {
    await enforceRateLimit(sql, { scope: 'password-change', key: user.id, limit: 10, windowSeconds: 15 * 60 })
    const body = await readJson(request)
    const currentPassword = String(body?.currentPassword || '')
    const newPassword = String(body?.newPassword || '')
    if (newPassword.length < 14) return send(response, 400, { error: 'New passwords must contain at least 14 characters.' })
    if (newPassword === currentPassword) return send(response, 400, { error: 'Choose a password different from your current one.' })
    const [row] = await sql`SELECT password_hash FROM retail_users WHERE id = ${user.id}`
    if (!row || !(await passwordMatches(currentPassword, row.password_hash))) {
      return send(response, 400, { error: 'Current password is incorrect.' })
    }
    const hash = await passwordHash(newPassword)
    const token = parseCookies(request).cr_session || ''
    await sql.transaction([
      sql`UPDATE retail_users SET password_hash = ${hash}, updated_at = now() WHERE id = ${user.id}`,
      sql`DELETE FROM retail_sessions WHERE user_id = ${user.id} AND token_hash <> ${tokenHash(token)}`,
    ])
    return send(response, 200, { ok: true })
  }

  if (request.method === 'GET' && path === '/catalog') {
    const limit = Math.min(250, Math.max(1, Number(url.searchParams.get('limit')) || 100))
    const cursor = url.searchParams.get('cursor') || ''
    const rows = await sql`SELECT v.variant_id, v.product_id, v.product_name, v.brand, v.variant_name, v.sku, v.barcode, v.retail_price, v.active, i.stock_quantity
      FROM retail_variants v JOIN retail_inventory i ON i.organization_id = v.organization_id AND i.variant_id = v.variant_id
      WHERE v.organization_id = ${user.organization_id} AND v.variant_id > ${cursor}
      ORDER BY v.variant_id ASC LIMIT ${limit}`
    return send(response, 200, { items: rows.map((row) => ({ variantId: row.variant_id, productId: row.product_id, productName: row.product_name, brand: row.brand, variantName: row.variant_name, sku: row.sku, barcode: row.barcode, retailPrice: Number(row.retail_price), active: row.active, stock: Number(row.stock_quantity) })), nextCursor: rows.length === limit ? rows.at(-1).variant_id : null })
  }

  if (request.method === 'GET' && path === '/sales') {
    const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit')) || 50))
    const cursor = url.searchParams.get('cursor') || null
    const rows = await sql`
      SELECT s.id, s.receipt_number, s.cashier_name, s.customer_name, s.subtotal, s.discount, s.tax, s.total,
             s.payment_method, s.payment_amount, s.payment_reference, s.status, s.created_at,
             COALESCE((
               SELECT json_agg(json_build_object(
                 'productId', i.product_id,
                 'variantId', i.variant_id,
                 'name', i.product_name,
                 'brand', i.brand,
                 'variant', i.variant_name,
                 'price', i.unit_price,
                 'quantity', i.quantity,
                 'lineTotal', i.line_total
               ) ORDER BY i.product_id, i.variant_id)
               FROM retail_sale_items i
               WHERE i.sale_id = s.id
             ), '[]'::json) AS items
      FROM retail_sales s
      WHERE s.organization_id = ${user.organization_id}
        AND (${cursor}::timestamptz IS NULL OR s.created_at < ${cursor}::timestamptz)
      ORDER BY s.created_at DESC
      LIMIT ${limit}`
    const itemsFor = (raw) => {
      const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? JSON.parse(raw) : []
      return list.map((item) => ({
        productId: item.productId, variantId: item.variantId, name: item.name, brand: item.brand,
        variant: item.variant, price: Number(item.price), quantity: Number(item.quantity), lineTotal: Number(item.lineTotal),
      }))
    }
    return send(response, 200, {
      items: rows.map((row) => ({
        id: row.id,
        receiptNumber: row.receipt_number,
        cashier: row.cashier_name,
        customerName: row.customer_name || undefined,
        items: itemsFor(row.items),
        subtotal: Number(row.subtotal),
        discount: Number(row.discount),
        tax: Number(row.tax),
        total: Number(row.total),
        payment: { method: row.payment_method, amount: Number(row.payment_amount), reference: row.payment_reference || undefined },
        status: row.status,
        syncStatus: 'Synced',
        createdAt: row.created_at,
      })),
      nextCursor: rows.length === limit ? rows.at(-1).created_at : null,
    })
  }

  if (request.method === 'POST' && path === '/sales') {
    await enforceRateLimit(sql, { scope: 'sale-create', key: user.id, limit: 60, windowSeconds: 60 })
    const body = await readJson(request)
    const items = Array.isArray(body?.items) ? body.items.map((item) => ({ variant_id: String(item?.variantId || ''), quantity: Math.floor(Number(item?.quantity)) })).filter((item) => item.variant_id && item.quantity > 0) : []
    const payment = body?.payment && typeof body.payment === 'object' ? body.payment : null
    const method = String(payment?.method || '')
    if (!items.length || !['Cash', 'Mobile Money', 'Card', 'Bank Transfer'].includes(method)) return send(response, 400, { error: 'A valid payment and at least one item are required.' })
    const createdAt = new Date()
    const receiptNumber = `CR-${String(createdAt.getUTCFullYear()).slice(-2)}${String(createdAt.getUTCMonth() + 1).padStart(2, '0')}${String(createdAt.getUTCDate()).padStart(2, '0')}-${randomBytes(3).toString('hex').toUpperCase()}`
    const saleId = randomUUID()
    let sale
    try {
      ;[sale] = await sql`SELECT * FROM retail_complete_sale(${user.organization_id}, ${saleId}, ${user.id}, ${user.name}, ${receiptNumber}, ${String(body?.customerName || '')}, ${JSON.stringify(items)}::jsonb, ${JSON.stringify({ method, amount: Number(payment.amount) || 0, reference: String(payment.reference || '') })}::jsonb, ${Math.max(0, Number(body?.discount) || 0)}, ${Math.max(0, Number(body?.tax) || 0)})`
    } catch (error) {
      const message = String(error?.message || '')
      if (/Product is unavailable|Insufficient stock|Invalid sale total|A sale must contain items/.test(message)) {
        return send(response, 409, { error: message })
      }
      throw error
    }
    const variantIds = items.map((item) => item.variant_id)
    const [stock, revisions] = await sql.transaction([
      sql`SELECT variant_id, stock_quantity FROM retail_inventory WHERE organization_id = ${user.organization_id} AND variant_id = ANY(${variantIds}::text[])`,
      sql`UPDATE retail_workspace_state
        SET revision = revision + 1,
            payload = CASE WHEN payload ? 'cart' THEN jsonb_set(payload, '{cart}', '[]'::jsonb) ELSE payload END,
            updated_at = now()
        WHERE organization_id = ${user.organization_id}
        RETURNING revision`,
    ])
    const revision = revisions[0]?.revision
    return send(response, 201, {
      sale: {
        id: sale.sale_id,
        receiptNumber: sale.receipt_number,
        cashier: user.name,
        customerName: body?.customerName || undefined,
        subtotal: Number(sale.subtotal),
        discount: Math.max(0, Number(body?.discount) || 0),
        tax: Math.max(0, Number(body?.tax) || 0),
        total: Number(sale.total),
        payment: { method, amount: Number(payment.amount) || Number(sale.total), reference: payment.reference || undefined },
        status: 'Completed',
        syncStatus: 'Synced',
        createdAt: sale.created_at,
      },
      stock: stock.map((entry) => ({ variantId: entry.variant_id, stock: Number(entry.stock_quantity) })),
      ...(revision !== undefined && revision !== null ? { revision: Number(revision) } : {}),
    })
  }

  if (request.method === 'GET' && path === '/admin/users') {
    if (!canAdministerUsers(user)) return send(response, 403, { error: 'Administrator access is required.' })
    const users = await sql`SELECT id, organization_id, email, name, role, profile, created_at, updated_at FROM retail_users WHERE organization_id = ${user.organization_id} ORDER BY name ASC`
    return send(response, 200, { users: users.map((entry) => ({ ...publicUser(entry), createdAt: entry.created_at, updatedAt: entry.updated_at })) })
  }

  if (request.method === 'POST' && path === '/admin/users') {
    if (!canAdministerUsers(user)) return send(response, 403, { error: 'Administrator access is required.' })
    await enforceRateLimit(sql, { scope: 'admin-create-user', key: user.id, limit: 20, windowSeconds: 60 * 60 })
    const body = await readJson(request)
    const email = String(body?.email || '').trim().toLowerCase()
    const name = String(body?.name || '').trim()
    const role = String(body?.role || '')
    const password = String(body?.password || '')
    if (!validEmail(email) || name.length < 2 || name.length > 120) return send(response, 400, { error: 'Provide a valid name and email address.' })
    if (!ROLES.has(role)) return send(response, 400, { error: 'The selected role is not valid.' })
    if (password.length < 14) return send(response, 400, { error: 'New passwords must contain at least 14 characters.' })
    const account = { id: randomUUID(), organizationId: user.organization_id, email, name, role, passwordHash: await passwordHash(password) }
    try {
      await sql`INSERT INTO retail_users (id, organization_id, email, name, role, password_hash) VALUES (${account.id}, ${account.organizationId}, ${account.email}, ${account.name}, ${account.role}, ${account.passwordHash})`
    } catch (error) {
      if (error?.code === '23505') return send(response, 409, { error: 'An account already uses that email address.' })
      throw error
    }
    return send(response, 201, { user: publicUser(account) })
  }

  if (request.method === 'GET' && path === '/state') {
    const rows = await sql`SELECT revision, payload, updated_at FROM retail_workspace_state WHERE organization_id = ${user.organization_id}`
    const row = rows[0]
    return send(response, 200, { state: stateForUser(row?.payload, user), revision: Number(row?.revision || 0), updatedAt: row?.updated_at || null, user: publicUser(user) })
  }

  if (request.method === 'PUT' && path === '/state') {
    if (!WRITE_ROLES.has(user.role)) return send(response, 403, { error: 'Your role cannot modify back-office state.' })
    await enforceRateLimit(sql, { scope: 'state-write', key: user.id, limit: 180, windowSeconds: 60 })
    const body = await readJson(request)
    if (!validateState(body?.state)) return send(response, 400, { error: 'The state payload is invalid.' })
    const expectedRevision = Number(request.headers['if-match'])
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) return send(response, 428, { error: 'An If-Match revision is required.' })
    let payload
    if (user.role === 'Cashier') {
      const rows = await sql`SELECT payload FROM retail_workspace_state WHERE organization_id = ${user.organization_id}`
      if (!rows[0]) return send(response, 409, { error: 'The workspace has not been initialised yet. Ask an administrator to sign in first.' })
      const current = typeof rows[0].payload === 'string' ? JSON.parse(rows[0].payload) : rows[0].payload
      payload = structuredClone(current)
      payload.cart = body.state.cart
      payload.heldSales = body.state.heldSales
      payload.notifications = body.state.notifications
      payload.user = publicUser(user)
    } else {
      payload = sanitizeState(body.state, user)
    }
    const rows = await sql`INSERT INTO retail_workspace_state (organization_id, revision, payload, updated_at, updated_by)
      VALUES (${user.organization_id}, 1, ${JSON.stringify(payload)}::jsonb, now(), ${user.id})
      ON CONFLICT (organization_id) DO UPDATE SET
        revision = retail_workspace_state.revision + 1,
        payload = EXCLUDED.payload,
        updated_at = now(),
        updated_by = EXCLUDED.updated_by
      WHERE retail_workspace_state.revision = ${expectedRevision}
      RETURNING revision, updated_at`
    if (!rows[0]) return send(response, 409, { error: 'This record changed elsewhere. Refresh and try again.' })
    if (user.role !== 'Cashier') await projectCatalog(sql, user.organization_id, payload)
    return send(response, 200, { revision: Number(rows[0].revision), updatedAt: rows[0].updated_at })
  }

  return send(response, 404, { error: 'Not found.' })
}

export default async function handler(request, response) {
  try {
    await handle(request, response)
  } catch (error) {
    console.error(error)
    const headers = error?.retryAfter ? { 'retry-after': String(error.retryAfter) } : undefined
    send(response, error?.status || 500, { error: error?.status ? error.message : 'The server could not complete the request.' }, headers)
  }
}
