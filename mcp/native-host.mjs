#!/usr/bin/env node
/**
 * Chrome Native Messaging Host bridging Chrome MV3 extension (`background.js`)
 * to local MCP servers (`mcp-server.mjs`) and CLI tools (`pgs-cli.mjs`)
 * over a private 0600 Unix Domain Socket (zero TCP ports opened).
 */
import { chmodSync, mkdirSync, unlinkSync } from 'node:fs'
import { createServer } from 'node:net'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

const SOCKET_PATH = process.env.PGS_SOCKET_PATH || join(homedir(), '.page-graph-search', 'bridge.sock')

let nextReqId = 1
const pending = new Map()
let stdinBuffer = Buffer.alloc(0)
let shuttingDown = false

function writeChromeFrame(payload) {
  const jsonBuf = Buffer.from(JSON.stringify(payload), 'utf8')
  const header = Buffer.alloc(4)
  header.writeUInt32LE(jsonBuf.length, 0)
  process.stdout.write(Buffer.concat([header, jsonBuf]))
}

function handleChromeMessage(msg) {
  if (!msg || msg.id == null) return
  const entry = pending.get(msg.id)
  if (!entry) return
  pending.delete(msg.id)
  clearTimeout(entry.timer)
  if (!entry.socket.destroyed) {
    entry.socket.write(JSON.stringify({ id: entry.clientId, result: msg.result ?? { ok: false, error: 'Empty response' } }) + '\n')
  }
}

process.stdin.on('data', chunk => {
  stdinBuffer = Buffer.concat([stdinBuffer, chunk])
  while (stdinBuffer.length >= 4) {
    const msgLen = stdinBuffer.readUInt32LE(0)
    if (msgLen === 0 || msgLen > 16 * 1024 * 1024) {
      shutdown(1)
      return
    }
    if (stdinBuffer.length < 4 + msgLen) break
    const payload = stdinBuffer.subarray(4, 4 + msgLen).toString('utf8')
    stdinBuffer = stdinBuffer.subarray(4 + msgLen)
    try {
      handleChromeMessage(JSON.parse(payload))
    } catch {
      // Ignore malformed native frame.
    }
  }
})

process.stdin.on('end', () => shutdown(0))

mkdirSync(dirname(SOCKET_PATH), { recursive: true, mode: 0o700 })
try { unlinkSync(SOCKET_PATH) } catch {}

const server = createServer(socket => {
  socket.setEncoding('utf8')
  let lineBuf = ''
  socket.on('data', chunk => {
    lineBuf += chunk
    let nlIdx
    while ((nlIdx = lineBuf.indexOf('\n')) !== -1) {
      const line = lineBuf.slice(0, nlIdx).trim()
      lineBuf = lineBuf.slice(nlIdx + 1)
      if (!line) continue
      let req
      try {
        req = JSON.parse(line)
      } catch {
        socket.write(JSON.stringify({ id: null, result: { ok: false, error: 'Invalid JSON request' } }) + '\n')
        continue
      }
      const internalId = nextReqId++
      const timeoutMs = Math.max(5_000, Math.min(180_000, Number(req.timeoutMs) || 90_000))
      const timer = setTimeout(() => {
        pending.delete(internalId)
        if (!socket.destroyed) {
          socket.write(JSON.stringify({ id: req.id ?? null, result: { ok: false, error: 'Timed out waiting for Chrome extension response' } }) + '\n')
        }
      }, timeoutMs)
      pending.set(internalId, { socket, clientId: req.id ?? null, timer })
      writeChromeFrame({ id: internalId, action: req.action, params: req.params ?? {} })
    }
  })
})

server.listen(SOCKET_PATH, () => {
  try { chmodSync(SOCKET_PATH, 0o600) } catch {}
})

function shutdown(code = 0) {
  if (shuttingDown) return
  shuttingDown = true
  for (const entry of pending.values()) {
    clearTimeout(entry.timer)
    if (!entry.socket.destroyed) {
      entry.socket.write(JSON.stringify({ id: entry.clientId, result: { ok: false, error: 'Chrome native host disconnected' } }) + '\n')
      entry.socket.end()
    }
  }
  pending.clear()
  server.close(() => {
    try { unlinkSync(SOCKET_PATH) } catch {}
    process.exit(code)
  })
  setTimeout(() => {
    try { unlinkSync(SOCKET_PATH) } catch {}
    process.exit(code)
  }, 300).unref()
}

process.on('SIGINT', () => shutdown(0))
process.on('SIGTERM', () => shutdown(0))
