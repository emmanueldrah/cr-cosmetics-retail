import { createHash, randomBytes, randomUUID, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { neon } from '@neondatabase/serverless'

const scrypt = promisify(scryptCallback)
const SESSION_TTL_SECONDS = 60 * 60 * 12
const MAX_BODY_BYTES = 1_000_000
const WRITE_ROLES = new Set(['Owner', 'Super Admin', 'Administrator', 'Manager'])
const ADMIN_ROLES = new Set(['Owner', 'Super Admin', 'Administrator'])

function send(response, status, body, headers = {}) {
  response.statusCode = status
  response.setHeader('content-type', 'application/json; charset=utf-8')
  response.setHeader('cache-control', 'no-store')
  response.setHeader('x-content-type-options', 'nosniff')
  for (const [name, value] of Object.entries(headers)) response.setHeader(name, value)
  response.end(JSON.stringify(body))
}

function database() {
  const connectionString = process.env.DATABASE_URL
  if (!connectionString) throw new Error('DATABASE_URL is not configured.')
  return neon(connectionString)
}

async function migrate(sql) {
  await sql`CREATE TABLE IF NOT EXISTS retail_users (
    id UUID PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    role TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`
  await sql`CREATE TABLE IF NOT EXISTS retail_sessions (
    token_hash TEXT PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES retail_users(id) ON DELETE CASCADE,
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`
  await sql`CREATE TABLE IF NOT EXISTS retail_state (
    singleton BOOLEAN PRIMARY KEY DEFAULT true CHECK (singleton),
    revision BIGINT NOT NULL DEFAULT 0,
    payload JSONB NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_by UUID REFERENCES retail_users(id)
  )`
  await sql`CREATE INDEX IF NOT EXISTS retail_sessions_expiry_idx ON retail_sessions (expires_at)`
  await sql`DELETE FROM retail_sessions WHERE expires_at <= now()`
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
  return { id: row.id, email: row.email, name: row.name, role: row.role }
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
  if (password.length < 14) throw new Error('BOOTSTRAP_ADMIN_PASSWORD must be at least 14 characters.')
  const hash = await passwordHash(password)
  await sql`INSERT INTO retail_users (id, email, name, role, password_hash)
    VALUES (${randomUUID()}, ${email}, ${process.env.BOOTSTRAP_ADMIN_NAME?.trim() || 'Store Owner'}, 'Super Admin', ${hash})
    ON CONFLICT (email) DO NOTHING`
}

async function currentUser(request, sql) {
  const token = parseCookies(request).cr_session
  if (!token) return null
  const rows = await sql`SELECT u.id, u.email, u.name, u.role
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

async function handle(request, response) {
  const sql = database()
  await migrate(sql)
  await ensureBootstrapUser(sql)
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
    const rows = await sql`SELECT id, email, name, role, password_hash FROM retail_users WHERE email = ${email}`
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

  if (request.method === 'GET' && path === '/admin/users') {
    if (!canAdministerUsers(user)) return send(response, 403, { error: 'Administrator access is required.' })
    const users = await sql`SELECT id, email, name, role, created_at, updated_at FROM retail_users ORDER BY name ASC`
    return send(response, 200, { users: users.map((entry) => ({ ...publicUser(entry), createdAt: entry.created_at, updatedAt: entry.updated_at })) })
  }

  if (request.method === 'POST' && path === '/admin/users') {
    if (!canAdministerUsers(user)) return send(response, 403, { error: 'Administrator access is required.' })
    const body = await readJson(request)
    const email = String(body?.email || '').trim().toLowerCase()
    const name = String(body?.name || '').trim()
    const role = String(body?.role || '')
    const password = String(body?.password || '')
    if (!validEmail(email) || name.length < 2 || name.length > 120) return send(response, 400, { error: 'Provide a valid name and email address.' })
    if (!WRITE_ROLES.has(role)) return send(response, 400, { error: 'Only administrator and manager accounts are supported by the current server-side workflow.' })
    if (password.length < 14) return send(response, 400, { error: 'New passwords must contain at least 14 characters.' })
    const account = { id: randomUUID(), email, name, role, passwordHash: await passwordHash(password) }
    try {
      await sql`INSERT INTO retail_users (id, email, name, role, password_hash) VALUES (${account.id}, ${account.email}, ${account.name}, ${account.role}, ${account.passwordHash})`
    } catch (error) {
      if (error?.code === '23505') return send(response, 409, { error: 'An account already uses that email address.' })
      throw error
    }
    return send(response, 201, { user: publicUser(account) })
  }

  if (request.method === 'GET' && path === '/state') {
    const rows = await sql`SELECT revision, payload, updated_at FROM retail_state WHERE singleton = true`
    const row = rows[0]
    return send(response, 200, { state: stateForUser(row?.payload, user), revision: Number(row?.revision || 0), updatedAt: row?.updated_at || null, user: publicUser(user) })
  }

  if (request.method === 'PUT' && path === '/state') {
    if (!WRITE_ROLES.has(user.role)) return send(response, 403, { error: 'Your role cannot modify back-office state.' })
    const body = await readJson(request)
    if (!validateState(body?.state)) return send(response, 400, { error: 'The state payload is invalid.' })
    const expectedRevision = Number(request.headers['if-match'])
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) return send(response, 428, { error: 'An If-Match revision is required.' })
    const payload = sanitizeState(body.state, user)
    const rows = await sql`INSERT INTO retail_state (singleton, revision, payload, updated_at, updated_by)
      VALUES (true, 1, ${JSON.stringify(payload)}::jsonb, now(), ${user.id})
      ON CONFLICT (singleton) DO UPDATE SET
        revision = retail_state.revision + 1,
        payload = EXCLUDED.payload,
        updated_at = now(),
        updated_by = EXCLUDED.updated_by
      WHERE retail_state.revision = ${expectedRevision}
      RETURNING revision, updated_at`
    if (!rows[0]) return send(response, 409, { error: 'This record changed elsewhere. Refresh and try again.' })
    return send(response, 200, { revision: Number(rows[0].revision), updatedAt: rows[0].updated_at })
  }

  return send(response, 404, { error: 'Not found.' })
}

export default async function handler(request, response) {
  try {
    await handle(request, response)
  } catch (error) {
    console.error(error)
    send(response, error?.status || 500, { error: error?.status ? error.message : 'The server could not complete the request.' })
  }
}
