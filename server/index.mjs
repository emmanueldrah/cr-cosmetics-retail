import { createServer } from 'node:http'
import { existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, extname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const databasePath = process.env.RETAIL_DB_PATH || resolve(root, 'data', 'retail.sqlite')
const avatarsDir = resolve(dirname(databasePath), 'avatars')
const port = Number(process.env.API_PORT || 3001)
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('API_PORT must be a valid TCP port.')
const maxBodyBytes = 10 * 1024 * 1024
const maxAvatarBytes = 6 * 1024 * 1024
const requiredArrays = [
  'cart',
  'heldSales',
  'products',
  'customers',
  'sales',
  'purchaseOrders',
  'suppliers',
  'inventoryMovements',
  'syncQueue',
  'staff',
  'auditLogs',
  'notifications',
  'shifts',
  'promoCodes',
]

mkdirSync(dirname(databasePath), { recursive: true })
mkdirSync(avatarsDir, { recursive: true })

const database = new DatabaseSync(databasePath)
database.exec(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS app_state (
    singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
    revision INTEGER NOT NULL,
    payload TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
`)

function sendJson(response, status, body) {
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  })
  response.end(JSON.stringify(body))
}

async function readRawBody(request, limitBytes = maxBodyBytes) {
  const chunks = []
  let bytes = 0
  for await (const chunk of request) {
    bytes += chunk.length
    if (bytes > limitBytes) throw Object.assign(new Error('Request body is too large.'), { status: 413 })
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

async function readJson(request) {
  const raw = await readRawBody(request, maxBodyBytes)
  try {
    return JSON.parse(raw.toString('utf8'))
  } catch {
    throw Object.assign(new Error('Request body must be valid JSON.'), { status: 400 })
  }
}

function isAppState(state) {
  return Boolean(
    state &&
      typeof state === 'object' &&
      Number.isInteger(state.version) &&
      state.store &&
      typeof state.store === 'object' &&
      requiredArrays.every((field) => Array.isArray(state[field])),
  )
}

function isProfileMap(profiles) {
  return Boolean(profiles && typeof profiles === 'object' && !Array.isArray(profiles))
}

function sanitizeId(raw) {
  return String(raw || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80)
}

const MIME_TO_EXT = {
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/bmp': '.bmp',
  'image/avif': '.avif',
}

const EXT_TO_MIME = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
  '.avif': 'image/avif',
}

function removeOldAvatars(safeUserId) {
  const prefix = `${safeUserId}-`
  try {
    for (const file of readdirSync(avatarsDir)) {
      if (file.startsWith(prefix)) {
        try {
          unlinkSync(resolve(avatarsDir, file))
        } catch {
          // Ignore stale cleanup failure
        }
      }
    }
  } catch {
    // Directory empty or unavailable
  }
}

function updateStoredAvatar(userId, avatarUrl, actionLabel) {
  const updatedAt = new Date().toISOString()
  database.exec('BEGIN IMMEDIATE')
  try {
    const row = database.prepare('SELECT revision, payload FROM app_state WHERE singleton = 1').get()
    if (!row) {
      database.exec('COMMIT')
      return { revision: 0, updatedAt }
    }
    const snapshot = JSON.parse(row.payload)
    const state = snapshot.state
    const profiles = isProfileMap(snapshot.profiles) ? snapshot.profiles : {}
    const existing = profiles[userId] && typeof profiles[userId] === 'object' ? profiles[userId] : {}
    profiles[userId] = {
      ...existing,
      avatar: avatarUrl || undefined,
      updatedAt,
    }
    if (state && typeof state === 'object') {
      if (state.user && state.user.id === userId) {
        state.user = { ...state.user, avatar: avatarUrl || undefined, updatedAt }
      }
      if (Array.isArray(state.auditLogs)) {
        state.auditLogs.unshift({
          id: `aud-${Date.now()}`,
          createdAt: updatedAt,
          actor: state.user?.name || existing.name || 'Store user',
          action: actionLabel,
          module: 'Profile',
          entity: state.user?.name || existing.name || userId,
          device: 'Store terminal',
        })
      }
    }
    const revision = (row.revision || 0) + 1
    database.prepare(`
      UPDATE app_state SET revision = ?, payload = ?, updated_at = ? WHERE singleton = 1
    `).run(revision, JSON.stringify({ state, profiles }), updatedAt)
    database.exec('COMMIT')
    return { revision, updatedAt }
  } catch (error) {
    database.exec('ROLLBACK')
    throw error
  }
}

async function handleRequest(request, response) {
  const url = new URL(request.url || '/', 'http://127.0.0.1')

  if (request.method === 'GET' && url.pathname === '/api/health') {
    database.prepare('SELECT 1').get()
    sendJson(response, 200, { status: 'ok', database: 'sqlite' })
    return
  }

  /* Serve uploaded profile avatar images */
  if (request.method === 'GET' && url.pathname.startsWith('/api/avatars/')) {
    const fileName = url.pathname.slice('/api/avatars/'.length).replace(/[^a-zA-Z0-9._-]/g, '')
    if (!fileName || fileName.includes('..')) {
      sendJson(response, 400, { error: 'Invalid avatar filename.' })
      return
    }
    const filePath = resolve(avatarsDir, fileName)
    if (!filePath.startsWith(avatarsDir) || !existsSync(filePath)) {
      sendJson(response, 404, { error: 'Avatar not found.' })
      return
    }
    const ext = extname(fileName).toLowerCase()
    const mime = EXT_TO_MIME[ext] || 'application/octet-stream'
    const data = readFileSync(filePath)
    response.writeHead(200, {
      'content-type': mime,
      'cache-control': 'public, max-age=31536000, immutable',
      'x-content-type-options': 'nosniff',
    })
    response.end(data)
    return
  }

  /* Upload profile avatar image directly to disk + SQLite */
  if (request.method === 'POST' && url.pathname.startsWith('/api/profile/avatar/')) {
    const rawUserId = decodeURIComponent(url.pathname.slice('/api/profile/avatar/'.length))
    const safeUserId = sanitizeId(rawUserId)
    if (!safeUserId) {
      sendJson(response, 400, { error: 'Missing valid user ID.' })
      return
    }
    const contentType = (request.headers['content-type'] || '').split(';')[0].trim().toLowerCase()
    let imageBuffer
    let ext = '.jpg'

    if (contentType === 'application/json') {
      const body = await readJson(request)
      const dataUrl = String(body?.dataUrl || '')
      const match = /^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/.exec(dataUrl)
      if (!match) {
        sendJson(response, 400, { error: 'Invalid image data URL.' })
        return
      }
      ext = MIME_TO_EXT[match[1].toLowerCase()] || '.jpg'
      imageBuffer = Buffer.from(match[2], 'base64')
    } else if (contentType.startsWith('image/')) {
      ext = MIME_TO_EXT[contentType] || '.jpg'
      imageBuffer = await readRawBody(request, maxAvatarBytes)
    } else {
      sendJson(response, 415, { error: 'Unsupported content type. Upload an image file.' })
      return
    }

    if (!imageBuffer || imageBuffer.length === 0) {
      sendJson(response, 400, { error: 'Image payload is empty.' })
      return
    }
    if (imageBuffer.length > maxAvatarBytes) {
      sendJson(response, 413, { error: 'Image is too large (max 6 MB).' })
      return
    }

    removeOldAvatars(safeUserId)
    const fileName = `${safeUserId}-${Date.now()}${ext}`
    writeFileSync(resolve(avatarsDir, fileName), imageBuffer)
    const avatarUrl = `/api/avatars/${fileName}`
    const meta = updateStoredAvatar(rawUserId, avatarUrl, 'Profile photo updated')
    sendJson(response, 200, { avatarUrl, ...meta })
    return
  }

  /* Delete profile avatar */
  if (request.method === 'DELETE' && url.pathname.startsWith('/api/profile/avatar/')) {
    const rawUserId = decodeURIComponent(url.pathname.slice('/api/profile/avatar/'.length))
    const safeUserId = sanitizeId(rawUserId)
    if (!safeUserId) {
      sendJson(response, 400, { error: 'Missing valid user ID.' })
      return
    }
    removeOldAvatars(safeUserId)
    const meta = updateStoredAvatar(rawUserId, null, 'Profile photo removed')
    sendJson(response, 200, { ok: true, ...meta })
    return
  }

  if (request.method === 'GET' && url.pathname === '/api/state') {
    const row = database.prepare('SELECT revision, payload, updated_at FROM app_state WHERE singleton = 1').get()
    if (!row) {
      sendJson(response, 200, { state: null, profiles: {}, revision: 0, updatedAt: null })
      return
    }
    const snapshot = JSON.parse(row.payload)
    sendJson(response, 200, {
      state: snapshot.state ?? (isAppState(snapshot) ? snapshot : null),
      profiles: snapshot.profiles || {},
      revision: row.revision,
      updatedAt: row.updated_at,
    })
    return
  }

  if (request.method === 'PUT' && url.pathname === '/api/state') {
    const body = await readJson(request)
    if (!isAppState(body?.state)) {
      sendJson(response, 400, { error: 'The state payload is missing required application data.' })
      return
    }

    const updatedAt = new Date().toISOString()
    database.exec('BEGIN IMMEDIATE')
    try {
      const current = database.prepare('SELECT revision FROM app_state WHERE singleton = 1').get()
      const revision = (current?.revision || 0) + 1
      database.prepare(`
        INSERT INTO app_state (singleton, revision, payload, updated_at)
        VALUES (1, ?, ?, ?)
        ON CONFLICT(singleton) DO UPDATE SET
          revision = excluded.revision,
          payload = excluded.payload,
          updated_at = excluded.updated_at
      `).run(revision, JSON.stringify({
        state: body.state,
        profiles: isProfileMap(body.profiles) ? body.profiles : {},
      }), updatedAt)
      database.exec('COMMIT')
      sendJson(response, 200, { revision, updatedAt })
    } catch (error) {
      database.exec('ROLLBACK')
      throw error
    }
    return
  }

  sendJson(response, 404, { error: 'Not found.' })
}

const server = createServer((request, response) => {
  void handleRequest(request, response).catch((error) => {
    if (!response.headersSent) {
      sendJson(response, error.status || 500, {
        error: error.status ? error.message : 'The backend could not complete the request.',
      })
    } else {
      response.destroy()
    }
    if (!error.status) console.error(error)
  })
})

server.listen(port, '127.0.0.1', () => {
  console.log(`Retail API listening on http://127.0.0.1:${port}`)
})

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    server.close(() => {
      database.close()
      process.exit(0)
    })
  })
}
