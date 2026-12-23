import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

const apiPath = fileURLToPath(new URL('../server/index.mjs', import.meta.url))
const apiPort = Number(process.env.API_PORT || 3001)
const api = spawn(process.execPath, ['--watch', apiPath], { stdio: 'inherit', env: process.env })
let vite
let shuttingDown = false

async function waitForApi() {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${apiPort}/api/health`)
      if (response.ok) return
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
  }
  throw new Error('The local API did not become ready.')
}

async function shutdown(signal = 'SIGTERM') {
  if (shuttingDown) return
  shuttingDown = true
  await vite?.close()
  if (api.exitCode === null && !api.killed) api.kill(signal)
}

process.once('SIGINT', () => void shutdown('SIGINT'))
process.once('SIGTERM', () => void shutdown('SIGTERM'))
api.once('error', (error) => {
  console.error('Could not start the local API:', error)
  process.exitCode = 1
  void shutdown()
})
api.once('exit', (code) => {
  if (shuttingDown) return
  process.exitCode = code || 1
  void shutdown()
})

try {
  await waitForApi()
  vite = await createServer()
  await vite.listen()
  vite.printUrls()
} catch (error) {
  console.error(error)
  process.exitCode = 1
  await shutdown()
}