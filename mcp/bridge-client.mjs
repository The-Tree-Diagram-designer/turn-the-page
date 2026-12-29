/**
 * Shared Unix Domain Socket client communicating with Chrome's running Native Messaging host.
 */
import { createConnection } from 'node:net'
import { homedir } from 'node:os'
import { join } from 'node:path'

export function getSocketPath() {
  return process.env.PGS_SOCKET_PATH || join(homedir(), '.page-graph-search', 'bridge.sock')
}

export function callExtension(action, params = {}, timeoutMs = 70_000) {
  const socketPath = getSocketPath()
  return new Promise((resolve, reject) => {
    const reqId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    let settled = false
    let buf = ''
    const socket = createConnection(socketPath)
    socket.setEncoding('utf8')

    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      socket.destroy()
      reject(new Error(`Timed out after ${timeoutMs}ms waiting for Page Graph search extension`))
    }, timeoutMs + 2_000)

    socket.on('connect', () => {
      socket.write(JSON.stringify({ id: reqId, action, params, timeoutMs }) + '\n')
    })

    socket.on('data', chunk => {
      buf += chunk
      const idx = buf.indexOf('\n')
      if (idx === -1) return
      const line = buf.slice(0, idx).trim()
      if (settled) return
      settled = true
      clearTimeout(timer)
      socket.end()
      try {
        const msg = JSON.parse(line)
        resolve(msg.result ?? { ok: false, error: 'Malformed bridge reply' })
      } catch (err) {
        reject(err)
      }
    })

    socket.on('error', err => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (err.code === 'ENOENT' || err.code === 'ECONNREFUSED') {
        reject(new Error(
          `Page Graph search Chrome bridge is not connected (${socketPath}). ` +
          'Ensure Chrome is open with the Page Graph search extension loaded and Native Host installed (node mcp/install-native-host.mjs).'
        ))
        return
      }
      reject(err)
    })

    socket.on('close', () => {
      if (!settled) {
        settled = true
        clearTimeout(timer)
        reject(new Error('Bridge socket closed before receiving a response'))
      }
    })
  })
}
