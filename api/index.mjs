import { createHash, randomBytes, randomUUID, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { neon } from '@neondatabase/serverless'

const scrypt = promisify(scryptCallback)
const SESSION_TTL_SECONDS = 60 * 60 * 12
const MAX_BODY_BYTES = 4_000_000
const PROTECTED_PROFILE_KEYS = new Set(['id', 'organizationId', 'email', 'name', 'role', 'pin', 'pinEnabled', 'isActive', 'password', 'passwordHash'])
const AVATAR_DATA_URL = /^data:image\/(?:jpeg|png|webp|gif|avif);base64,[A-Za-z0-9+/]+=*$/
const AVATAR_MAX_LENGTH = 900_000
const ADMIN_ROLES = new Set(['Owner', 'Super Admin', 'Administrator'])
const MANAGER_ROLES = new Set(['Owner', 'Super Admin', 'Administrator', 'Manager'])
const ROLES = new Set(['Owner', 'Super Admin', 'Administrator', 'Manager', 'Cashier', 'Beauty Consultant', 'Inventory Staff', 'Accountant'])
const FINANCIAL_ROLES = new Set([...MANAGER_ROLES, 'Accountant'])
const POS_ROLES = new Set([...MANAGER_ROLES, 'Cashier', 'Beauty Consultant'])
const STATE_ARRAY_FIELDS = ['cart', 'heldSales', 'products', 'customers', 'sales', 'purchaseOrders', 'suppliers', 'inventoryMovements', 'syncQueue', 'staff', 'auditLogs', 'notifications', 'shifts', 'promoCodes']
const FULL_STATE_FIELDS = new Set(STATE_ARRAY_FIELDS)
const STATE_READ_FIELDS = {
  Manager: new Set(STATE_ARRAY_FIELDS.filter((field) => field !== 'staff' && field !== 'auditLogs')),
  Cashier: new Set(['cart', 'heldSales', 'products']),
  'Beauty Consultant': new Set(['cart', 'heldSales', 'products', 'customers']),
  'Inventory Staff': new Set(['products', 'purchaseOrders', 'suppliers', 'inventoryMovements']),
  Accountant: new Set(['products', 'customers', 'sales', 'purchaseOrders', 'suppliers']),
}
const STATE_WRITE_FIELDS = {
  Manager: new Set(['cart', 'heldSales', 'products', 'customers', 'purchaseOrders', 'suppliers', 'inventoryMovements', 'notifications', 'shifts', 'promoCodes']),
  Cashier: new Set(['cart', 'heldSales']),
  'Beauty Consultant': new Set(['cart', 'heldSales', 'customers']),
  'Inventory Staff': new Set(['products', 'purchaseOrders', 'suppliers', 'inventoryMovements']),
  Accountant: new Set(),
}
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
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
    sql`ALTER TABLE retail_users ADD COLUMN IF NOT EXISTS pin_hash TEXT`,
    sql`ALTER TABLE retail_users ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT true`,
    sql`CREATE TABLE IF NOT EXISTS retail_sessions (
      token_hash TEXT PRIMARY KEY,
      user_id UUID NOT NULL REFERENCES retail_users(id) ON DELETE CASCADE,
      expires_at TIMESTAMPTZ NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`,
    sql`CREATE TABLE IF NOT EXISTS retail_password_reset_tokens (
      token_hash TEXT PRIMARY KEY,
      user_id UUID NOT NULL REFERENCES retail_users(id) ON DELETE CASCADE,
      expires_at TIMESTAMPTZ NOT NULL,
      used_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`,
    sql`CREATE INDEX IF NOT EXISTS retail_password_reset_user_idx ON retail_password_reset_tokens (user_id, expires_at)`,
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
    sql`ALTER TABLE retail_sales ADD COLUMN IF NOT EXISTS refund_amount NUMERIC(12,2)`,
    sql`ALTER TABLE retail_sales ADD COLUMN IF NOT EXISTS refund_reason TEXT`,
    sql`ALTER TABLE retail_sales ADD COLUMN IF NOT EXISTS refund_method TEXT`,
    sql`ALTER TABLE retail_sales ADD COLUMN IF NOT EXISTS restocked BOOLEAN`,
    sql`ALTER TABLE retail_sales ADD COLUMN IF NOT EXISTS refunded_at TIMESTAMPTZ`,
    sql`ALTER TABLE retail_sales ADD COLUMN IF NOT EXISTS refunded_by UUID REFERENCES retail_users(id)`,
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
    sql`CREATE OR REPLACE FUNCTION retail_refund_sale(
      p_organization_id UUID, p_sale_id UUID, p_actor_id UUID,
      p_items JSONB, p_restock BOOLEAN, p_reason TEXT, p_method TEXT
    ) RETURNS TABLE (sale_id UUID, receipt_number TEXT, refund_amount NUMERIC)
    LANGUAGE plpgsql AS $$
    DECLARE
      v_sale RECORD; v_item RECORD; v_purchased RECORD; v_variant_id TEXT;
      v_total_qty INTEGER := 0; v_purchased_qty INTEGER := 0; v_refund NUMERIC := 0; v_after INTEGER;
    BEGIN
      SELECT * INTO v_sale FROM retail_sales WHERE id = p_sale_id AND organization_id = p_organization_id FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'Sale not found.'; END IF;
      IF v_sale.status <> 'Completed' THEN RAISE EXCEPTION 'This sale has already been refunded.'; END IF;
      IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
        SELECT COALESCE(sum(quantity), 0)::INTEGER INTO v_purchased_qty FROM retail_sale_items WHERE retail_sale_items.sale_id = p_sale_id;
        v_refund := v_sale.total;
        IF COALESCE(p_restock, false) THEN
          FOR v_purchased IN SELECT variant_id, quantity FROM retail_sale_items WHERE retail_sale_items.sale_id = p_sale_id ORDER BY variant_id LOOP
            UPDATE retail_inventory SET stock_quantity = stock_quantity + v_purchased.quantity, updated_at = now()
            WHERE organization_id = p_organization_id AND variant_id = v_purchased.variant_id
            RETURNING stock_quantity INTO v_after;
            IF NOT FOUND THEN RAISE EXCEPTION 'Inventory record missing for a returned item.'; END IF;
            INSERT INTO retail_inventory_movements (id, organization_id, variant_id, change_quantity, before_quantity, after_quantity, movement_type, reference, actor_id)
            VALUES (gen_random_uuid(), p_organization_id, v_purchased.variant_id, v_purchased.quantity, v_after - v_purchased.quantity, v_after, 'Return', v_sale.receipt_number, p_actor_id);
          END LOOP;
        END IF;
      ELSE
        FOR v_item IN
          SELECT x->>'variantId' AS variant_id, sum((x->>'quantity')::INTEGER)::INTEGER AS quantity
          FROM jsonb_array_elements(p_items) x GROUP BY 1 ORDER BY 1
        LOOP
          IF v_item.variant_id IS NULL OR v_item.quantity IS NULL OR v_item.quantity <= 0 THEN RAISE EXCEPTION 'Invalid return quantity.'; END IF;
          SELECT quantity, unit_price INTO v_purchased FROM retail_sale_items WHERE retail_sale_items.sale_id = p_sale_id AND retail_sale_items.variant_id = v_item.variant_id;
          IF NOT FOUND THEN RAISE EXCEPTION 'A returned item is not part of this sale.'; END IF;
          IF v_item.quantity > v_purchased.quantity THEN RAISE EXCEPTION 'Return quantity exceeds the quantity sold.'; END IF;
          v_total_qty := v_total_qty + v_item.quantity;
          v_refund := v_refund + v_purchased.unit_price * v_item.quantity;
        END LOOP;
        SELECT COALESCE(sum(quantity), 0)::INTEGER INTO v_purchased_qty FROM retail_sale_items WHERE retail_sale_items.sale_id = p_sale_id;
        IF v_total_qty >= v_purchased_qty THEN v_refund := v_sale.total; END IF;
        IF v_refund > v_sale.total THEN v_refund := v_sale.total; END IF;
        IF COALESCE(p_restock, false) THEN
          FOR v_item IN
            SELECT x->>'variantId' AS variant_id, sum((x->>'quantity')::INTEGER)::INTEGER AS quantity
            FROM jsonb_array_elements(p_items) x GROUP BY 1 ORDER BY 1
          LOOP
            UPDATE retail_inventory SET stock_quantity = stock_quantity + v_item.quantity, updated_at = now()
            WHERE organization_id = p_organization_id AND variant_id = v_item.variant_id
            RETURNING stock_quantity INTO v_after;
            IF NOT FOUND THEN RAISE EXCEPTION 'Inventory record missing for a returned item.'; END IF;
            INSERT INTO retail_inventory_movements (id, organization_id, variant_id, change_quantity, before_quantity, after_quantity, movement_type, reference, actor_id)
            VALUES (gen_random_uuid(), p_organization_id, v_item.variant_id, v_item.quantity, v_after - v_item.quantity, v_after, 'Return', v_sale.receipt_number, p_actor_id);
          END LOOP;
        END IF;
      END IF;
      UPDATE retail_sales SET status = 'Refunded', refund_amount = v_refund, refund_reason = nullif(p_reason, ''),
        refund_method = nullif(p_method, ''), restocked = COALESCE(p_restock, false), refunded_at = now(), refunded_by = p_actor_id
      WHERE id = p_sale_id;
      RETURN QUERY SELECT v_sale.id, v_sale.receipt_number, v_refund;
    END $$`,
    sql`DELETE FROM retail_sessions WHERE expires_at <= now()`,
    sql`DELETE FROM retail_rate_limits WHERE window_started_at <= now() - interval '1 day'`,
  ])
}

let ready

function ensureSchema(sql) {
  if (!schemaReady) {
    schemaReady = (async () => {
      const rows = await sql`SELECT
        to_regclass('public.retail_workspace_state') IS NOT NULL
        AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'retail_users' AND column_name = 'pin_hash')
        AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'retail_users' AND column_name = 'is_active')
        AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'retail_sales' AND column_name = 'refund_amount')
        AND to_regprocedure('public.retail_refund_sale(uuid,uuid,uuid,jsonb,boolean,text,text)') IS NOT NULL
        AND COALESCE(pg_get_functiondef(to_regprocedure('public.retail_refund_sale(uuid,uuid,uuid,jsonb,boolean,text,text)')), '') LIKE '%retail_sale_items.sale_id = p_sale_id%' AS ready`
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
  return {
    ...profile,
    id: row.id,
    organizationId: row.organization_id,
    email: row.email,
    name: row.name,
    role: row.role,
    pinEnabled: Boolean(row.pin_hash),
    isActive: row.is_active !== false,
  }
}

function validEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)
}

function canAdministerUsers(user) {
  return ADMIN_ROLES.has(user.role)
}

function roundMoney(value) {
  return Math.round((Number(value) || 0) * 100) / 100
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char])
}

function receiptEmailFrom() {
  return String(process.env.RECEIPT_FROM_EMAIL || process.env.EMAIL_FROM || '').trim()
}

function receiptEmailConfigured() {
  return Boolean(String(process.env.RESEND_API_KEY || '').trim() && receiptEmailFrom())
}

async function createSession(sql, userId) {
  const token = randomBytes(32).toString('base64url')
  const expires = new Date(Date.now() + SESSION_TTL_SECONDS * 1000)
  await sql`INSERT INTO retail_sessions (token_hash, user_id, expires_at) VALUES (${tokenHash(token)}, ${userId}, ${expires.toISOString()})`
  return { token, expires }
}

/**
 * Applies a payload mutation to the organization workspace snapshot using an
 * optimistic revision check so concurrent terminal writes are never lost.
 */
async function mutateWorkspace(sql, organizationId, userId, mutator, attempts = 5) {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const rows = await sql`SELECT revision, payload FROM retail_workspace_state WHERE organization_id = ${organizationId}`
    const row = rows[0]
    if (!row) throw Object.assign(new Error('The workspace has not been initialised yet. Ask an administrator to sign in first.'), { status: 409 })
    const payload = typeof row.payload === 'string' ? JSON.parse(row.payload) : structuredClone(row.payload)
    const result = (await mutator(payload)) || {}
    const updated = await sql`UPDATE retail_workspace_state
      SET revision = revision + 1, payload = ${JSON.stringify(payload)}::jsonb, updated_at = now(), updated_by = ${userId}
      WHERE organization_id = ${organizationId} AND revision = ${Number(row.revision)}
      RETURNING revision`
    if (updated[0]) return { ...result, revision: Number(updated[0].revision), payload }
  }
  throw Object.assign(new Error('This record changed elsewhere. Refresh and try again.'), { status: 409 })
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
  const rows = await sql`SELECT u.id, u.organization_id, u.email, u.name, u.role, u.profile, u.pin_hash, u.is_active
    FROM retail_sessions s JOIN retail_users u ON u.id = s.user_id
    WHERE s.token_hash = ${tokenHash(token)} AND s.expires_at > now() AND u.is_active = true`
  return rows[0] || null
}

function stateForUser(payload, user) {
  const state = payload && typeof payload === 'object' ? structuredClone(payload) : null
  if (!state) return null
  const readable = ADMIN_ROLES.has(user.role) ? FULL_STATE_FIELDS : STATE_READ_FIELDS[user.role] || new Set()
  for (const field of STATE_ARRAY_FIELDS) {
    if (!readable.has(field)) state[field] = []
  }
  if (user.role === 'Cashier' || user.role === 'Beauty Consultant') {
    state.heldSales = state.heldSales.filter((sale) => sale && sale.cashier === user.name)
  }
  state.user = publicUser(user)
  return state
}

function validateState(state) {
  return Boolean(state && typeof state === 'object' && Number.isInteger(state.version) && state.store && typeof state.store === 'object' && STATE_ARRAY_FIELDS.every((key) => Array.isArray(state[key])))
}

function sanitizeState(state, user) {
  const clean = structuredClone(state)
  clean.user = publicUser(user)
  return clean
}

function mergePermittedState(currentPayload, requestedState, user) {
  const current = currentPayload && typeof currentPayload === 'object' ? structuredClone(currentPayload) : null
  const writable = ADMIN_ROLES.has(user.role) ? FULL_STATE_FIELDS : STATE_WRITE_FIELDS[user.role] || new Set()
  if (!writable.size) return null
  if (ADMIN_ROLES.has(user.role)) return sanitizeState(requestedState, user)
  if (!current) return null
  for (const field of writable) {
    if (field === 'heldSales' && (user.role === 'Cashier' || user.role === 'Beauty Consultant')) {
      const others = (Array.isArray(current.heldSales) ? current.heldSales : []).filter((sale) => sale?.cashier !== user.name)
      const own = (Array.isArray(requestedState.heldSales) ? requestedState.heldSales : [])
        .filter((sale) => sale && typeof sale === 'object')
        .map((sale) => ({ ...sale, cashier: user.name }))
      current.heldSales = [...others, ...own]
      continue
    }
    current[field] = structuredClone(requestedState[field])
  }
  current.user = publicUser(user)
  return current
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
    const rows = await sql`SELECT id, organization_id, email, name, role, profile, password_hash, pin_hash, is_active FROM retail_users WHERE email = ${email}`
    const user = rows[0]
    if (!user || !(await passwordMatches(password, user.password_hash))) return send(response, 401, { error: 'Invalid email or password.' })
    if (user.is_active === false) return send(response, 401, { error: 'This account has been deactivated. Contact your store administrator.' })
    const session = await createSession(sql, user.id)
    return send(response, 200, { user: publicUser(user) }, { 'set-cookie': sessionCookie(session.token, session.expires) })
  }

  if (request.method === 'POST' && path === '/auth/pin-login') {
    const body = await readJson(request)
    const pin = String(body?.pin || '').trim()
    const email = String(body?.email || '').trim().toLowerCase()
    if (!/^\d{6}$/.test(pin)) return send(response, 400, { error: 'Enter your six-digit PIN.' })
    await enforceRateLimit(sql, { scope: 'pin-login-ip', key: clientIp(request), limit: 12, windowSeconds: 15 * 60 })
    if (email) await enforceRateLimit(sql, { scope: 'pin-login-email', key: email, limit: 6, windowSeconds: 15 * 60 })
    const rows = email
      ? await sql`SELECT id, organization_id, email, name, role, profile, pin_hash, is_active FROM retail_users WHERE email = ${email} AND is_active = true`
      : await sql`SELECT id, organization_id, email, name, role, profile, pin_hash, is_active FROM retail_users WHERE pin_hash IS NOT NULL AND is_active = true ORDER BY created_at ASC LIMIT 200`
    let user = null
    if (email) {
      const row = rows[0]
      if (row?.pin_hash && (await passwordMatches(pin, row.pin_hash))) user = row
    } else {
      const matched = []
      for (const row of rows) {
        if (row.pin_hash && (await passwordMatches(pin, row.pin_hash))) matched.push(row)
      }
      if (matched.length > 1) return send(response, 409, { error: 'This PIN matches more than one account. Sign in with your email and PIN instead.' })
      user = matched[0] || null
    }
    if (!user) return send(response, 401, { error: 'Incorrect PIN.' })
    const session = await createSession(sql, user.id)
    return send(response, 200, { user: publicUser(user) }, { 'set-cookie': sessionCookie(session.token, session.expires) })
  }

  if (request.method === 'POST' && path === '/auth/forgot-password') {
    const body = await readJson(request)
    const email = String(body?.email || '').trim().toLowerCase()
    await enforceRateLimit(sql, { scope: 'forgot-password-ip', key: clientIp(request), limit: 5, windowSeconds: 15 * 60 })
    if (email) await enforceRateLimit(sql, { scope: 'forgot-password-email', key: email, limit: 3, windowSeconds: 15 * 60 })

    if (email && receiptEmailConfigured()) {
      const rows = await sql`SELECT id, name, is_active FROM retail_users WHERE email = ${email} LIMIT 1`
      const account = rows[0]
      if (account && account.is_active !== false) {
        const token = randomBytes(32).toBase64Url()
        const expires = new Date(Date.now() + 30 * 60 * 1000)
        await sql.transaction([
          sql`DELETE FROM retail_password_reset_tokens WHERE user_id = ${account.id} OR expires_at <= now()`,
          sql`INSERT INTO retail_password_reset_tokens (token_hash, user_id, expires_at) VALUES (${tokenHash(token)}, ${account.id}, ${expires.toISOString()})`,
        ])
        const host = String(request.headers['x-forwarded-host'] || request.headers.host || 'cr-retail.vercel.app').split(',')[0].trim()
        const proto = String(request.headers['x-forwarded-proto'] || 'https').split(',')[0].trim()
        const resetUrl = `${proto}://${host}/reset-password?token=${encodeURIComponent(token)}`
        await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: { authorization: `Bearer ${String(process.env.RESEND_API_KEY || '').trim()}`, 'content-type': 'application/json' },
          body: JSON.stringify({
            from: receiptEmailFrom(),
            to: [email],
            subject: 'Reset your CR Cosmetics password',
            html: `<div style="font-family:Arial,sans-serif"><h2>Password reset</h2><p>Reset the password for ${escapeHtml(account.name || 'your CR Cosmetics account')}.</p><p><a href="${resetUrl}">Reset password</a></p><p>This link expires in 30 minutes.</p></div>`,
          }),
        }).then(async (response) => {
          if (!response.ok) throw Object.assign(new Error('The reset email could not be sent.'), { status: 502 })
        }).catch((error) => {
          throw Object.assign(error instanceof Error ? error : new Error('The reset email could not be sent.'), { status: 502 })
        })
      }
    }
    return send(response, 200, { ok: true, message: 'If that account exists and can receive email, a password reset link has been sent.' })
  }

  if (request.method === 'POST' && path === '/auth/reset-password') {
    const body = await readJson(request)
    const token = String(body?.token || '').trim()
    const password = String(body?.password || '')
    if (!token) return send(response, 400, { error: 'This password reset link is invalid.' })
    if (password.length < 14) return send(response, 400, { error: 'Passwords must contain at least 14 characters.' })
    await enforceRateLimit(sql, { scope: 'reset-password-ip', key: clientIp(request), limit: 8, windowSeconds: 15 * 60 })
    const rows = await sql`SELECT rt.user_id, rt.expires_at, rt.used_at FROM retail_password_reset_tokens rt WHERE rt.token_hash = ${tokenHash(token)} LIMIT 1`
    const reset = rows[0]
    if (!reset || reset.used_at || new Date(reset.expires_at).getTime() <= Date.now()) {
      return send(response, 400, { error: 'This password reset link is invalid or has expired.' })
    }
    const hash = await passwordHash(password)
    await sql.transaction([
      sql`UPDATE retail_users SET password_hash = ${hash}, updated_at = now() WHERE id = ${reset.user_id}`,
      sql`UPDATE retail_password_reset_tokens SET used_at = now() WHERE token_hash = ${tokenHash(token)} AND used_at IS NULL`,
      sql`DELETE FROM retail_sessions WHERE user_id = ${reset.user_id}`,
      sql`DELETE FROM retail_password_reset_tokens WHERE user_id = ${reset.user_id} AND token_hash <> ${tokenHash(token)}`,
    ])
    return send(response, 200, { ok: true })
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
        RETURNING id, organization_id, email, name, role, profile, pin_hash, is_active`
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

  if (request.method === 'POST' && path === '/profile/pin') {
    await enforceRateLimit(sql, { scope: 'pin-change', key: user.id, limit: 12, windowSeconds: 15 * 60 })
    const body = await readJson(request)
    const currentPassword = String(body?.currentPassword || '')
    const pin = String(body?.pin || '').trim()
    if (!/^\d{6}$/.test(pin)) return send(response, 400, { error: 'Enter a six-digit PIN using numbers only.' })
    if (/^(\d)\1{5}$/.test(pin) || '0123456789'.includes(pin) || '9876543210'.includes(pin)) {
      return send(response, 400, { error: 'Choose a less predictable six-digit PIN.' })
    }
    const [row] = await sql`SELECT password_hash FROM retail_users WHERE id = ${user.id}`
    if (!row || !(await passwordMatches(currentPassword, row.password_hash))) {
      return send(response, 400, { error: 'Current password is incorrect.' })
    }
    const peers = await sql`SELECT id, pin_hash FROM retail_users WHERE organization_id = ${user.organization_id} AND pin_hash IS NOT NULL AND id <> ${user.id}`
    for (const peer of peers) {
      if (peer.pin_hash && (await passwordMatches(pin, peer.pin_hash))) {
        return send(response, 409, { error: 'That PIN is already used by another team member. Choose a different PIN.' })
      }
    }
    const hash = await passwordHash(pin)
    const [updated] = await sql`UPDATE retail_users SET pin_hash = ${hash}, updated_at = now() WHERE id = ${user.id}
      RETURNING id, organization_id, email, name, role, profile, pin_hash, is_active`
    return send(response, 200, { user: publicUser(updated) })
  }

  if (request.method === 'DELETE' && path === '/profile/pin') {
    await enforceRateLimit(sql, { scope: 'pin-change', key: user.id, limit: 12, windowSeconds: 15 * 60 })
    const body = await readJson(request)
    const currentPassword = String(body?.currentPassword || '')
    const [row] = await sql`SELECT password_hash FROM retail_users WHERE id = ${user.id}`
    if (!row || !(await passwordMatches(currentPassword, row.password_hash))) {
      return send(response, 400, { error: 'Current password is incorrect.' })
    }
    const [updated] = await sql`UPDATE retail_users SET pin_hash = NULL, updated_at = now() WHERE id = ${user.id}
      RETURNING id, organization_id, email, name, role, profile, pin_hash, is_active`
    return send(response, 200, { user: publicUser(updated) })
  }

  if (request.method === 'POST' && path === '/profile/avatar') {
    await enforceRateLimit(sql, { scope: 'avatar-change', key: user.id, limit: 30, windowSeconds: 15 * 60 })
    const body = await readJson(request)
    const dataUrl = String(body?.dataUrl || '')
    if (!AVATAR_DATA_URL.test(dataUrl)) return send(response, 400, { error: 'Choose a valid image file in JPG, PNG, WebP, GIF, or AVIF format.' })
    if (dataUrl.length > AVATAR_MAX_LENGTH) return send(response, 400, { error: 'That profile photo is too large. Choose a smaller image.' })
    const existing = user.profile && typeof user.profile === 'object' && !Array.isArray(user.profile) ? user.profile : {}
    const nextProfile = { ...Object.fromEntries(Object.entries(existing).filter(([key]) => !PROTECTED_PROFILE_KEYS.has(key))), avatar: dataUrl }
    const [updated] = await sql`UPDATE retail_users SET profile = ${JSON.stringify(nextProfile)}::jsonb, updated_at = now() WHERE id = ${user.id}
      RETURNING id, organization_id, email, name, role, profile, pin_hash, is_active`
    return send(response, 200, { user: publicUser(updated) })
  }

  if (request.method === 'DELETE' && path === '/profile/avatar') {
    await enforceRateLimit(sql, { scope: 'avatar-change', key: user.id, limit: 30, windowSeconds: 15 * 60 })
    const existing = user.profile && typeof user.profile === 'object' && !Array.isArray(user.profile) ? user.profile : {}
    const nextProfile = Object.fromEntries(Object.entries(existing).filter(([key]) => !PROTECTED_PROFILE_KEYS.has(key) && key !== 'avatar'))
    const [updated] = await sql`UPDATE retail_users SET profile = ${JSON.stringify(nextProfile)}::jsonb, updated_at = now() WHERE id = ${user.id}
      RETURNING id, organization_id, email, name, role, profile, pin_hash, is_active`
    return send(response, 200, { user: publicUser(updated) })
  }

  if (request.method === 'GET' && path === '/capabilities') {
    return send(response, 200, { emailReceipts: receiptEmailConfigured(), emailReceiptsFrom: receiptEmailConfigured() ? receiptEmailFrom() : undefined })
  }

  if (request.method === 'POST' && path === '/receipts/email') {
    if (!POS_ROLES.has(user.role) && !FINANCIAL_ROLES.has(user.role)) return send(response, 403, { error: 'Your role cannot email sale receipts.' })
    if (!receiptEmailConfigured()) {
      return send(response, 503, { error: 'Email receipts are not configured yet. Add RESEND_API_KEY and RECEIPT_FROM_EMAIL to the server environment.', code: 'EMAIL_NOT_CONFIGURED' })
    }
    await enforceRateLimit(sql, { scope: 'receipt-email', key: user.id, limit: 25, windowSeconds: 60 * 60 })
    const body = await readJson(request)
    const email = String(body?.email || '').trim().toLowerCase()
    const saleId = String(body?.saleId || '').trim()
    const receiptNumber = String(body?.receiptNumber || '').trim()
    if (!validEmail(email)) return send(response, 400, { error: 'Enter a valid customer email address.' })
    if (!saleId && !receiptNumber) return send(response, 400, { error: 'Choose a receipt to email.' })
    const [sale] = await sql`SELECT s.id, s.receipt_number, s.cashier_name, s.customer_name, s.subtotal, s.discount, s.tax, s.total,
        s.payment_method, s.payment_amount, s.payment_reference, s.status, s.created_at,
        (SELECT COALESCE(json_agg(json_build_object('name', i.product_name, 'variant', i.variant_name, 'quantity', i.quantity, 'unitPrice', i.unit_price, 'lineTotal', i.line_total) ORDER BY i.product_name), '[]'::json)
         FROM retail_sale_items i WHERE i.sale_id = s.id) AS items
      FROM retail_sales s
      WHERE s.organization_id = ${user.organization_id}
        AND (${FINANCIAL_ROLES.has(user.role)} OR s.cashier_id = ${user.id})
        AND ((${saleId} <> '' AND s.id::text = ${saleId}) OR (${receiptNumber} <> '' AND s.receipt_number = ${receiptNumber}))
      LIMIT 1`
    if (!sale) return send(response, 404, { error: 'That sale receipt could not be found.' })
    const [stateRow] = await sql`SELECT payload->'store' AS store FROM retail_workspace_state WHERE organization_id = ${user.organization_id}`
    const rawStore = stateRow?.store
    const store = rawStore && typeof rawStore === 'object' ? rawStore : {}
    const storeName = String(store.name || 'CR Cosmetics and Essentials')
    const currency = String(store.currency || 'GHS') === 'GHS' ? 'GH₵' : String(store.currency || '')
    const items = Array.isArray(sale.items) ? sale.items : []
    const itemRows = items.map((item) => `<tr>
        <td style="padding:8px 0;border-bottom:1px solid #eee;">${escapeHtml(item.name)}<br><span style="color:#777;font-size:12px;">${escapeHtml(item.variant)}</span></td>
        <td style="padding:8px 0;border-bottom:1px solid #eee;text-align:center;">${Number(item.quantity)}</td>
        <td style="padding:8px 0;border-bottom:1px solid #eee;text-align:right;">${currency} ${Number(item.unitPrice).toFixed(2)}</td>
        <td style="padding:8px 0;border-bottom:1px solid #eee;text-align:right;">${currency} ${Number(item.lineTotal).toFixed(2)}</td>
      </tr>`).join('')
    const subject = `Receipt ${sale.receipt_number} from ${storeName}`
    const html = `<!doctype html><html><body style="margin:0;padding:24px;background:#f6f1f8;font-family:Arial,Helvetica,sans-serif;color:#2e2738;">
      <div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:16px;padding:28px;">
        <h1 style="margin:0 0 4px;font-size:20px;">${escapeHtml(storeName)}</h1>
        <p style="margin:0 0 16px;color:#6b6178;font-size:13px;">Receipt ${escapeHtml(sale.receipt_number)} · ${escapeHtml(new Date(sale.created_at).toLocaleString('en-GH'))}</p>
        <p style="margin:0 0 18px;font-size:13px;">Thank you for shopping with us${sale.customer_name ? `, ${escapeHtml(sale.customer_name)}` : ''}.</p>
        <table style="width:100%;border-collapse:collapse;font-size:13px;">
          <thead><tr><th align="left" style="padding:0 0 6px;border-bottom:2px solid #62485e;">Item</th><th align="center" style="padding:0 0 6px;border-bottom:2px solid #62485e;">Qty</th><th align="right" style="padding:0 0 6px;border-bottom:2px solid #62485e;">Price</th><th align="right" style="padding:0 0 6px;border-bottom:2px solid #62485e;">Total</th></tr></thead>
          <tbody>${itemRows}</tbody>
        </table>
        <table style="width:100%;margin-top:12px;font-size:13px;">
          <tr><td>Subtotal</td><td align="right">${currency} ${Number(sale.subtotal).toFixed(2)}</td></tr>
          ${Number(sale.discount) ? `<tr><td>Discount</td><td align="right">-${currency} ${Number(sale.discount).toFixed(2)}</td></tr>` : ''}
          ${Number(sale.tax) ? `<tr><td>Tax</td><td align="right">${currency} ${Number(sale.tax).toFixed(2)}</td></tr>` : ''}
          <tr><td style="padding-top:8px;font-weight:bold;font-size:15px;">Total</td><td align="right" style="padding-top:8px;font-weight:bold;font-size:15px;">${currency} ${Number(sale.total).toFixed(2)}</td></tr>
          <tr><td>Payment</td><td align="right">${escapeHtml(sale.payment_method)}${sale.payment_reference ? ` · ${escapeHtml(sale.payment_reference)}` : ''}</td></tr>
        </table>
        <p style="margin:18px 0 0;color:#6b6178;font-size:12px;">${escapeHtml(store.address || '')}${store.phone ? ` · ${escapeHtml(store.phone)}` : ''}${store.email ? ` · ${escapeHtml(store.email)}` : ''}</p>
        ${store.receiptFooter ? `<p style="margin:8px 0 0;color:#6b6178;font-size:12px;">${escapeHtml(store.receiptFooter)}</p>` : ''}
      </div></body></html>`
    const text = [
      storeName,
      `Receipt ${sale.receipt_number}`,
      new Date(sale.created_at).toLocaleString('en-GH'),
      '',
      ...items.map((item) => `${Number(item.quantity)} x ${item.name} (${item.variant}) — ${currency} ${Number(item.lineTotal).toFixed(2)}`),
      '',
      `Subtotal: ${currency} ${Number(sale.subtotal).toFixed(2)}`,
      ...(Number(sale.discount) ? [`Discount: -${currency} ${Number(sale.discount).toFixed(2)}`] : []),
      ...(Number(sale.tax) ? [`Tax: ${currency} ${Number(sale.tax).toFixed(2)}`] : []),
      `Total: ${currency} ${Number(sale.total).toFixed(2)}`,
      `Payment: ${sale.payment_method}${sale.payment_reference ? ` (${sale.payment_reference})` : ''}`,
      '',
      [store.address, store.phone, store.email].filter(Boolean).join(' · '),
      store.receiptFooter || '',
    ].join('\n')
    let providerResponse
    try {
      providerResponse = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { authorization: `Bearer ${String(process.env.RESEND_API_KEY || '').trim()}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          from: receiptEmailFrom(),
          to: [email],
          subject,
          html,
          text,
          ...(process.env.RECEIPT_REPLY_TO_EMAIL?.trim() ? { reply_to: process.env.RECEIPT_REPLY_TO_EMAIL.trim() } : {}),
        }),
        signal: AbortSignal.timeout(12000),
      })
    } catch {
      return send(response, 502, { error: 'The email provider could not be reached. Please try again.' })
    }
    if (!providerResponse.ok) {
      console.error('Receipt email provider error', providerResponse.status)
      return send(response, 502, { error: 'The email provider could not send the receipt. Please try again.' })
    }
    const delivery = await providerResponse.json().catch(() => ({}))
    return send(response, 200, { ok: true, id: delivery?.id || null })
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
    if (!FINANCIAL_ROLES.has(user.role)) return send(response, 403, { error: 'Your role cannot view store sales records.' })
    const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit')) || 50))
    const cursor = url.searchParams.get('cursor') || null
    const rows = await sql`
      SELECT s.id, s.receipt_number, s.cashier_name, s.customer_name, s.subtotal, s.discount, s.tax, s.total,
             s.payment_method, s.payment_amount, s.payment_reference, s.status, s.created_at,
             s.refund_amount, s.refund_reason, s.refund_method, s.refunded_at,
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
        ...(row.refund_amount !== null && row.refund_amount !== undefined ? {
          refundAmount: Number(row.refund_amount),
          refundReason: row.refund_reason || undefined,
          refundMethod: row.refund_method || undefined,
          refundedAt: row.refunded_at || undefined,
        } : {}),
      })),
      nextCursor: rows.length === limit ? rows.at(-1).created_at : null,
    })
  }

  if (request.method === 'POST' && path === '/sales') {
    if (!POS_ROLES.has(user.role)) return send(response, 403, { error: 'Your role cannot create POS sales.' })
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

  if (request.method === 'POST' && path === '/sales/refund') {
    if (!MANAGER_ROLES.has(user.role)) {
      return send(response, 403, { error: 'A manager or administrator must process refunds.' })
    }
    await enforceRateLimit(sql, { scope: 'sale-refund', key: user.id, limit: 60, windowSeconds: 60 })
    const body = await readJson(request)
    const saleIdInput = String(body?.saleId || '').trim()
    const receiptInput = String(body?.receiptNumber || '').trim()
    if (!saleIdInput && !receiptInput) return send(response, 400, { error: 'Choose the sale to refund.' })
    const restock = body?.restock !== false
    const reason = String(body?.reason || '').trim().slice(0, 200)
    const refundMethod = ['Original payment', 'Cash', 'Store credit'].includes(String(body?.refundMethod || '')) ? String(body.refundMethod) : 'Original payment'
    let requestedItems = []
    if (Array.isArray(body?.items) && body.items.length) {
      const quantities = new Map()
      for (const raw of body.items) {
        const variantId = String(raw?.variantId || '').trim()
        const qty = Math.floor(Number(raw?.quantity))
        if (!variantId || !Number.isFinite(qty) || qty <= 0) return send(response, 400, { error: 'Return quantities must be positive whole numbers.' })
        quantities.set(variantId, (quantities.get(variantId) || 0) + qty)
      }
      requestedItems = Array.from(quantities, ([variantId, quantity]) => ({ variantId, quantity }))
    }

    const [dbSale] = await sql`SELECT s.id, s.receipt_number, s.cashier_name, s.customer_name, s.subtotal, s.discount, s.tax, s.total,
        s.payment_method, s.status, s.created_at,
        (SELECT COALESCE(json_agg(json_build_object(
          'variantId', i.variant_id, 'productId', i.product_id, 'name', i.product_name, 'brand', i.brand,
          'variant', i.variant_name, 'price', i.unit_price, 'quantity', i.quantity, 'lineTotal', i.line_total
        ) ORDER BY i.product_id, i.variant_id), '[]'::json)
         FROM retail_sale_items i WHERE i.sale_id = s.id) AS items
      FROM retail_sales s
      WHERE s.organization_id = ${user.organization_id}
        AND ((${saleIdInput} <> '' AND s.id::text = ${saleIdInput}) OR (${receiptInput} <> '' AND s.receipt_number = ${receiptInput}))
      LIMIT 1`

    if (dbSale) {
      const items = (Array.isArray(dbSale.items) ? dbSale.items : typeof dbSale.items === 'string' ? JSON.parse(dbSale.items) : [])
      const returned = requestedItems.length ? requestedItems : items.map((item) => ({ variantId: item.variantId, quantity: Number(item.quantity) }))
      let result
      try {
        ;[result] = await sql`SELECT * FROM retail_refund_sale(${user.organization_id}, ${dbSale.id}::uuid, ${user.id}, ${JSON.stringify(requestedItems)}::jsonb, ${restock}, ${reason}, ${refundMethod})`
      } catch (error) {
        const message = String(error?.message || '')
        if (/Sale not found/.test(message)) return send(response, 404, { error: 'That sale receipt could not be found.' })
        if (/already been refunded|Invalid return quantity|not part of this sale|exceeds the quantity sold|Inventory record missing/.test(message)) {
          return send(response, 409, { error: message })
        }
        throw error
      }
      const variantIds = returned.map((item) => item.variantId)
      const stockRows = variantIds.length
        ? await sql`SELECT variant_id, stock_quantity FROM retail_inventory WHERE organization_id = ${user.organization_id} AND variant_id = ANY(${variantIds}::text[])`
        : []
      const stockMap = new Map(stockRows.map((row) => [row.variant_id, Number(row.stock_quantity)]))
      const now = new Date().toISOString()
      const refundAmount = roundMoney(result.refund_amount)
      const unitsReturned = returned.reduce((sum, item) => sum + item.quantity, 0)
      let revision
      try {
        const mutation = await mutateWorkspace(sql, user.organization_id, user.id, (payload) => {
          const movements = Array.isArray(payload.inventoryMovements) ? payload.inventoryMovements : []
          const newMovements = restock ? returned.map((item, index) => {
            let productName = ''
            let variantName = ''
            for (const product of Array.isArray(payload.products) ? payload.products : []) {
              const variant = Array.isArray(product.variants) ? product.variants.find((entry) => entry.id === item.variantId) : null
              if (variant) { productName = product.name; variantName = variant.name; break }
            }
            const after = stockMap.get(item.variantId)
            return {
              id: `mov-ret-${Date.now()}-${index}-${item.variantId}`,
              createdAt: now,
              product: productName,
              variant: variantName,
              type: 'Return',
              before: typeof after === 'number' ? after - item.quantity : 0,
              changed: item.quantity,
              after: typeof after === 'number' ? after : item.quantity,
              user: user.name,
              reference: dbSale.receipt_number,
            }
          }) : []
          payload.sales = (Array.isArray(payload.sales) ? payload.sales : []).map((sale) => (
            sale && (sale.id === dbSale.id || sale.receiptNumber === dbSale.receipt_number)
              ? { ...sale, status: 'Refunded', refundAmount, refundReason: reason, refundMethod, refundedAt: now }
              : sale
          ))
          payload.products = (Array.isArray(payload.products) ? payload.products : []).map((product) => ({
            ...product,
            variants: (Array.isArray(product.variants) ? product.variants : []).map((variant) => (
              stockMap.has(variant.id) ? { ...variant, stock: stockMap.get(variant.id) } : variant
            )),
          }))
          payload.inventoryMovements = [...newMovements, ...movements].slice(0, 5000)
          payload.auditLogs = [{
            id: randomUUID(),
            createdAt: now,
            actor: user.name,
            action: `Refund issued (${unitsReturned} unit${unitsReturned === 1 ? '' : 's'} · ${reason || 'Refund'})`,
            module: 'Sales',
            entity: dbSale.receipt_number,
            device: 'Store terminal',
          }, ...(Array.isArray(payload.auditLogs) ? payload.auditLogs : [])].slice(0, 500)
          return {}
        })
        revision = mutation.revision
      } catch (error) {
        if (error?.status !== 409) throw error
      }
      return send(response, 200, {
        saleId: dbSale.id,
        receiptNumber: dbSale.receipt_number,
        refundAmount,
        unitsReturned,
        status: 'Refunded',
        stock: Array.from(stockMap, ([variantId, stock]) => ({ variantId, stock })),
        ...(revision !== undefined ? { revision } : {}),
      })
    }

    // Historical live-export sales can exist only inside the workspace snapshot.
    const [stateRows] = await sql`SELECT payload FROM retail_workspace_state WHERE organization_id = ${user.organization_id}`
    if (!stateRows[0]) return send(response, 404, { error: 'That sale receipt could not be found.' })
    const snapshot = typeof stateRows[0].payload === 'string' ? JSON.parse(stateRows[0].payload) : stateRows[0].payload
    const wsSale = (Array.isArray(snapshot.sales) ? snapshot.sales : []).find((entry) => (
      entry && ((saleIdInput && entry.id === saleIdInput) || (receiptInput && entry.receiptNumber === receiptInput))
    ))
    console.error('[refund-debug]', JSON.stringify({ saleIdInput, receiptInput, hasState: Boolean(stateRows[0]), keys: Object.keys(snapshot || {}), salesType: Array.isArray(snapshot?.sales), salesCount: snapshot?.sales?.length }))
    if (!wsSale) return send(response, 404, { error: 'That sale receipt could not be found.' })
    if (wsSale.status !== 'Completed') return send(response, 409, { error: 'This sale has already been refunded.' })
    const wsItems = Array.isArray(wsSale.items) ? wsSale.items : []
    const purchasedById = new Map(wsItems.map((item) => [item.variantId, item]))
    const returnMap = new Map()
    if (!requestedItems.length) {
      for (const item of wsItems) returnMap.set(item.variantId, Number(item.quantity))
    } else {
      for (const item of requestedItems) {
        const purchased = purchasedById.get(item.variantId)
        if (!purchased) return send(response, 409, { error: 'A returned item is not part of this sale.' })
        if (item.quantity > Number(purchased.quantity)) return send(response, 409, { error: 'Return quantity exceeds the quantity sold.' })
        returnMap.set(item.variantId, item.quantity)
      }
    }
    const unitsReturned = Array.from(returnMap.values()).reduce((sum, quantity) => sum + quantity, 0)
    const purchasedUnits = wsItems.reduce((sum, item) => sum + Number(item.quantity), 0)
    let refundAmount = Array.from(returnMap).reduce((sum, [variantId, quantity]) => sum + Number(purchasedById.get(variantId)?.price || 0) * quantity, 0)
    if (unitsReturned >= purchasedUnits) refundAmount = Number(wsSale.total)
    refundAmount = roundMoney(Math.min(refundAmount, Number(wsSale.total) || 0))
    const now = new Date().toISOString()
    const stockMap = new Map()
    let stockUpdated = false
    if (restock && returnMap.size) {
      const updates = await sql.transaction(Array.from(returnMap, ([variantId, quantity]) => (
        sql`UPDATE retail_inventory SET stock_quantity = stock_quantity + ${quantity}, updated_at = now()
          WHERE organization_id = ${user.organization_id} AND variant_id = ${variantId}
          RETURNING variant_id, stock_quantity`
      )))
      const movementQueries = []
      for (const rows of updates) {
        const row = rows[0]
        if (!row) continue
        const after = Number(row.stock_quantity)
        const quantity = returnMap.get(row.variant_id)
        stockMap.set(row.variant_id, after)
        movementQueries.push(sql`INSERT INTO retail_inventory_movements (id, organization_id, variant_id, change_quantity, before_quantity, after_quantity, movement_type, reference, actor_id)
          VALUES (${randomUUID()}, ${user.organization_id}, ${row.variant_id}, ${quantity}, ${after - quantity}, ${after}, 'Return', ${wsSale.receiptNumber}, ${user.id})`)
      }
      if (movementQueries.length) await sql.transaction(movementQueries)
      stockUpdated = stockMap.size > 0
    }
    let revision
    try {
      const mutation = await mutateWorkspace(sql, user.organization_id, user.id, (payload) => {
        const target = (Array.isArray(payload.sales) ? payload.sales : []).find((entry) => entry && (entry.id === wsSale.id || entry.receiptNumber === wsSale.receiptNumber))
        if (!target || target.status !== 'Completed') throw Object.assign(new Error('This sale has already been refunded.'), { status: 409 })
        const movements = Array.isArray(payload.inventoryMovements) ? payload.inventoryMovements : []
        const newMovements = restock ? Array.from(returnMap, ([variantId, quantity], index) => {
          let productName = ''
          let variantName = ''
          for (const product of Array.isArray(payload.products) ? payload.products : []) {
            const variant = Array.isArray(product.variants) ? product.variants.find((entry) => entry.id === variantId) : null
            if (variant) { productName = product.name; variantName = variant.name; break }
          }
          const after = stockMap.get(variantId)
          return {
            id: `mov-ret-${Date.now()}-${index}-${variantId}`,
            createdAt: now,
            product: productName,
            variant: variantName,
            type: 'Return',
            before: typeof after === 'number' ? after - quantity : 0,
            changed: quantity,
            after: typeof after === 'number' ? after : quantity,
            user: user.name,
            reference: wsSale.receiptNumber,
          }
        }) : []
        target.status = 'Refunded'
        target.refundAmount = refundAmount
        target.refundReason = reason
        target.refundMethod = refundMethod
        target.refundedAt = now
        payload.products = (Array.isArray(payload.products) ? payload.products : []).map((product) => ({
          ...product,
          variants: (Array.isArray(product.variants) ? product.variants : []).map((variant) => (
            stockMap.has(variant.id) ? { ...variant, stock: stockMap.get(variant.id) } : variant
          )),
        }))
        payload.inventoryMovements = [...newMovements, ...movements].slice(0, 5000)
        payload.auditLogs = [{
          id: randomUUID(),
          createdAt: now,
          actor: user.name,
          action: `Refund issued (${unitsReturned} unit${unitsReturned === 1 ? '' : 's'} · ${reason || 'Refund'})`,
          module: 'Sales',
          entity: wsSale.receiptNumber,
          device: 'Store terminal',
        }, ...(Array.isArray(payload.auditLogs) ? payload.auditLogs : [])].slice(0, 500)
        return {}
      })
      revision = mutation.revision
    } catch (error) {
      if (stockUpdated) {
        await sql.transaction(Array.from(returnMap, ([variantId, quantity]) => (
          sql`UPDATE retail_inventory SET stock_quantity = GREATEST(0, stock_quantity - ${quantity}), updated_at = now()
            WHERE organization_id = ${user.organization_id} AND variant_id = ${variantId}`
        )))
      }
      throw error
    }
    return send(response, 200, {
      saleId: wsSale.id,
      receiptNumber: wsSale.receiptNumber,
      refundAmount,
      unitsReturned,
      status: 'Refunded',
      stock: Array.from(stockMap, ([variantId, stock]) => ({ variantId, stock })),
      revision,
    })
  }

  if (request.method === 'POST' && path === '/shifts/close') {
    if (!MANAGER_ROLES.has(user.role)) {
      return send(response, 403, { error: 'A manager or administrator must close the register shift.' })
    }
    await enforceRateLimit(sql, { scope: 'shift-close', key: user.id, limit: 30, windowSeconds: 60 * 60 })
    const body = await readJson(request)
    const countedCash = Number(body?.countedCash)
    if (!Number.isFinite(countedCash) || countedCash < 0) return send(response, 400, { error: 'Enter the physical cash counted in the drawer.' })
    const notes = String(body?.notes || '').trim()
    if (notes.length > 240) return send(response, 400, { error: 'Shift notes must be 240 characters or fewer.' })
    let payloadShift = null
    let reportNumber = ''
    const closedAt = new Date().toISOString()
    const outcome = await mutateWorkspace(sql, user.organization_id, user.id, async (payload) => {
      const shifts = Array.isArray(payload.shifts) ? payload.shifts : []
      const openShift = shifts.find((entry) => entry && entry.status === 'OPEN')
      const now = new Date()
      let periodStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))
      const openedAt = openShift?.openedAt ? new Date(openShift.openedAt) : null
      if (openedAt && !Number.isNaN(openedAt.getTime()) && openedAt.getTime() <= now.getTime()) {
        periodStart = openedAt
      } else if (!openShift) {
        const lastClosed = shifts
          .filter((entry) => entry && entry.closedAt && entry.status !== 'OPEN')
          .map((entry) => new Date(entry.closedAt))
          .filter((date) => !Number.isNaN(date.getTime()) && date.getTime() <= now.getTime())
          .sort((a, b) => b.getTime() - a.getTime())[0]
        if (lastClosed && lastClosed.getTime() > periodStart.getTime()) periodStart = lastClosed
      }
      const periodSales = await sql`SELECT payment_method, total FROM retail_sales
        WHERE organization_id = ${user.organization_id} AND status = 'Completed' AND created_at >= ${periodStart.toISOString()}::timestamptz`
      const byMethod = { Cash: 0, 'Mobile Money': 0, Card: 0, 'Bank Transfer': 0 }
      for (const sale of periodSales) {
        if (sale.payment_method in byMethod) byMethod[sale.payment_method] += Number(sale.total)
      }
      const grossSales = roundMoney(periodSales.reduce((sum, sale) => sum + Number(sale.total), 0))
      const openingCash = openShift ? Number(openShift.openingCash) || 0 : 0
      const expectedCash = roundMoney(openingCash + byMethod.Cash)
      const actualCash = roundMoney(countedCash)
      const difference = roundMoney(actualCash - expectedCash)
      reportNumber = `ZR-${closedAt.slice(2, 10).replace(/-/g, '')}-${randomBytes(2).toString('hex').toUpperCase()}`
      payloadShift = {
        id: openShift?.id || randomUUID(),
        deviceId: openShift?.deviceId || 'store-terminal',
        cashier: openShift?.cashier || user.name,
        status: 'CLOSED',
        openingCash: roundMoney(openingCash),
        expectedCash,
        actualCash,
        difference,
        openedAt: openShift?.openedAt || periodStart.toISOString(),
        closedAt,
        ...(notes ? { notes } : {}),
        reportNumber,
        completedSales: periodSales.length,
        grossSales,
        cashSales: roundMoney(byMethod.Cash),
        mobileMoneySales: roundMoney(byMethod['Mobile Money']),
        cardSales: roundMoney(byMethod.Card),
        bankTransferSales: roundMoney(byMethod['Bank Transfer']),
      }
      payload.shifts = openShift
        ? shifts.map((entry) => (entry?.id === openShift.id ? payloadShift : entry)).slice(0, 100)
        : [payloadShift, ...shifts].slice(0, 100)
      const audit = {
        id: randomUUID(),
        createdAt: closedAt,
        actor: user.name,
        action: `Shift closed · ${reportNumber}`,
        module: 'Sales',
        entity: reportNumber,
        device: 'Store terminal',
        detail: `Expected GH₵ ${expectedCash.toFixed(2)}, counted GH₵ ${actualCash.toFixed(2)}, variance GH₵ ${difference.toFixed(2)}`,
      }
      payload.auditLogs = [audit, ...(Array.isArray(payload.auditLogs) ? payload.auditLogs : [])].slice(0, 500)
      return { audit }
    })
    return send(response, 200, {
      shift: payloadShift,
      reportNumber,
      auditLog: outcome.audit,
      revision: outcome.revision,
    })
  }

  if (request.method === 'GET' && path === '/admin/users') {
    if (!canAdministerUsers(user)) return send(response, 403, { error: 'Administrator access is required.' })
    const users = await sql`SELECT id, organization_id, email, name, role, profile, pin_hash, is_active, created_at, updated_at FROM retail_users WHERE organization_id = ${user.organization_id} ORDER BY name ASC`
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

  const adminUserIdMatch = path.match(/^\/admin\/users\/([^/]+)$/)
  if (adminUserIdMatch) {
    const targetId = adminUserIdMatch[1]
    if (!UUID_PATTERN.test(targetId)) return send(response, 404, { error: 'Staff account not found.' })
    if (request.method === 'PATCH') {
      if (!canAdministerUsers(user)) return send(response, 403, { error: 'Administrator access is required.' })
      await enforceRateLimit(sql, { scope: 'admin-update-user', key: user.id, limit: 120, windowSeconds: 60 * 60 })
      const [target] = await sql`SELECT id, organization_id, email, name, role, profile, pin_hash, is_active
        FROM retail_users WHERE id = ${targetId} AND organization_id = ${user.organization_id}`
      if (!target) return send(response, 404, { error: 'Staff account not found.' })
      const body = await readJson(request)
      if (!body || typeof body !== 'object' || Array.isArray(body)) return send(response, 400, { error: 'The account update is invalid.' })
      let nextName = target.name
      let nextEmail = target.email
      let nextRole = target.role
      let nextActive = target.is_active !== false
      if ('name' in body) {
        nextName = String(body.name ?? '').trim()
        if (nextName.length < 2 || nextName.length > 120) return send(response, 400, { error: 'Enter a full name between 2 and 120 characters.' })
      }
      if ('email' in body) {
        nextEmail = String(body.email ?? '').trim().toLowerCase()
        if (!validEmail(nextEmail)) return send(response, 400, { error: 'Enter a valid email address.' })
      }
      if ('role' in body) {
        nextRole = String(body.role ?? '')
        if (!ROLES.has(nextRole)) return send(response, 400, { error: 'The selected role is not valid.' })
      }
      if ('isActive' in body) {
        if (typeof body.isActive !== 'boolean') return send(response, 400, { error: 'Account status must be active or inactive.' })
        nextActive = body.isActive
      }
      if (target.id === user.id && (!nextActive || !ADMIN_ROLES.has(nextRole))) {
        return send(response, 400, { error: 'You cannot deactivate or remove administrator access from your own account.' })
      }
      if (ADMIN_ROLES.has(target.role) && target.is_active !== false && (!nextActive || !ADMIN_ROLES.has(nextRole))) {
        const [admins] = await sql`SELECT count(*)::int AS count FROM retail_users
          WHERE organization_id = ${user.organization_id} AND id <> ${target.id} AND is_active = true AND role IN ('Owner', 'Super Admin', 'Administrator')`
        if (!admins?.count) return send(response, 400, { error: 'At least one active administrator account is required.' })
      }
      try {
        const [updatedRows] = await sql.transaction([
          sql`UPDATE retail_users SET name = ${nextName}, email = ${nextEmail}, role = ${nextRole}, is_active = ${nextActive}, updated_at = now()
            WHERE id = ${target.id} AND organization_id = ${user.organization_id}
            RETURNING id, organization_id, email, name, role, profile, pin_hash, is_active`,
          sql`DELETE FROM retail_sessions WHERE user_id = ${target.id} AND ${!nextActive}`,
        ])
        return send(response, 200, { user: publicUser(updatedRows[0]) })
      } catch (error) {
        if (error?.code === '23505') return send(response, 409, { error: 'Another account already uses that email address.' })
        throw error
      }
    }
    if (request.method === 'DELETE') {
      if (!canAdministerUsers(user)) return send(response, 403, { error: 'Administrator access is required.' })
      await enforceRateLimit(sql, { scope: 'admin-delete-user', key: user.id, limit: 60, windowSeconds: 60 * 60 })
      const [target] = await sql`SELECT id, organization_id, role, is_active FROM retail_users WHERE id = ${targetId} AND organization_id = ${user.organization_id}`
      if (!target) return send(response, 404, { error: 'Staff account not found.' })
      if (target.id === user.id) return send(response, 400, { error: 'You cannot delete the account you are signed in with.' })
      if (ADMIN_ROLES.has(target.role) && target.is_active !== false) {
        const [admins] = await sql`SELECT count(*)::int AS count FROM retail_users
          WHERE organization_id = ${user.organization_id} AND id <> ${target.id} AND is_active = true AND role IN ('Owner', 'Super Admin', 'Administrator')`
        if (!admins?.count) return send(response, 400, { error: 'At least one active administrator account is required.' })
      }
      const [refs] = await sql`SELECT
        EXISTS (SELECT 1 FROM retail_sales WHERE cashier_id = ${target.id})
        OR EXISTS (SELECT 1 FROM retail_sales WHERE refunded_by = ${target.id})
        OR EXISTS (SELECT 1 FROM retail_inventory_movements WHERE actor_id = ${target.id}) AS used`
      if (refs?.used) return send(response, 409, { error: 'This staff member has recorded sales or inventory activity. Deactivate the account instead of deleting it.' })
      await sql.transaction([
        sql`UPDATE retail_workspace_state SET updated_by = NULL WHERE updated_by = ${target.id}`,
        sql`UPDATE retail_state SET updated_by = NULL WHERE updated_by = ${target.id}`,
        sql`DELETE FROM retail_users WHERE id = ${target.id} AND organization_id = ${user.organization_id}`,
      ])
      return send(response, 200, { ok: true })
    }
  }

  if (request.method === 'GET' && path === '/state') {
    const [row] = await sql`SELECT revision, payload, updated_at FROM retail_workspace_state WHERE organization_id = ${user.organization_id}`
    const state = stateForUser(row?.payload, user)
    if (state && canAdministerUsers(user)) {
      const staffRows = await sql`SELECT u.id, u.name, u.email, u.role, u.is_active,
          (SELECT count(*)::int FROM retail_sales s
            WHERE s.organization_id = u.organization_id AND s.cashier_id = u.id AND s.status = 'Completed') AS sales
        FROM retail_users u
        WHERE u.organization_id = ${user.organization_id}
        ORDER BY u.name ASC`
      state.staff = staffRows.map((member) => ({
        id: member.id,
        name: member.name,
        email: member.email,
        role: member.role,
        store: state.store?.name || 'CR Cosmetics',
        status: member.is_active === false ? 'Inactive' : 'Active',
        sales: Number(member.sales) || 0,
      }))
    }
    return send(response, 200, { state, revision: Number(row?.revision || 0), updatedAt: row?.updated_at || null, user: publicUser(user) })
  }

  if (request.method === 'PUT' && path === '/state') {
    const writable = ADMIN_ROLES.has(user.role) ? FULL_STATE_FIELDS : STATE_WRITE_FIELDS[user.role] || new Set()
    if (!writable.size) return send(response, 403, { error: 'Your role cannot modify this workspace state.' })
    await enforceRateLimit(sql, { scope: 'state-write', key: user.id, limit: 180, windowSeconds: 60 })
    const body = await readJson(request)
    if (!validateState(body?.state)) return send(response, 400, { error: 'The state payload is invalid.' })
    const expectedRevision = Number(request.headers['if-match'])
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) return send(response, 428, { error: 'An If-Match revision is required.' })
    const existing = await sql`SELECT payload FROM retail_workspace_state WHERE organization_id = ${user.organization_id}`
    const current = existing[0]?.payload && typeof existing[0].payload === 'string' ? JSON.parse(existing[0].payload) : existing[0]?.payload
    const payload = mergePermittedState(current, body.state, user)
    if (!payload) return send(response, 409, { error: 'The workspace has not been initialised yet. Ask an administrator to sign in first.' })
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
    if (writable.has('products')) await projectCatalog(sql, user.organization_id, payload)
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
