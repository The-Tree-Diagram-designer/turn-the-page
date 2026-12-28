#!/usr/bin/env node
/**
 * Registers the Chrome Native Messaging Host (`com.page_graph_search.bridge`) on macOS/Linux
 * and generates a node-path-pinned launcher so Chrome GUI launches work reliably even when
 * node is installed via Homebrew or nvm.
 */
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const HOST_NAME = 'com.page_graph_search.bridge'
const EXT_DIR = resolve(__dirname, '../Page Graph search')
const NATIVE_HOST_JS = resolve(__dirname, 'native-host.mjs')
const LAUNCHER_SH = resolve(__dirname, 'native-host-launcher.sh')

function parseArgs(argv) {
  const ids = []
  let userDataDir = null
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--id' && argv[i + 1]) ids.push(argv[++i].trim())
    else if (argv[i] === '--user-data-dir' && argv[i + 1]) userDataDir = resolve(argv[++i])
  }
  return { ids, userDataDir }
}

function browserAppSupportDirs() {
  const home = homedir()
  if (process.platform === 'darwin') {
    return [
      join(home, 'Library/Application Support/Google/Chrome'),
      join(home, 'Library/Application Support/Google/Chrome Beta'),
      join(home, 'Library/Application Support/Google/Chrome Canary'),
      join(home, 'Library/Application Support/Chromium'),
      join(home, 'Library/Application Support/BraveSoftware/Brave-Browser'),
      join(home, 'Library/Application Support/Microsoft Edge'),
      join(home, 'Library/Application Support/Arc/User Data'),
    ]
  }
  return [
    join(home, '.config/google-chrome'),
    join(home, '.config/chromium'),
    join(home, '.config/BraveSoftware/Brave-Browser'),
    join(home, '.config/microsoft-edge'),
  ]
}

function findExtensionIdsInProfileDir(baseDir) {
  const found = new Set()
  if (!existsSync(baseDir)) return found
  let entries = []
  try { entries = readdirSync(baseDir) } catch { return found }
  for (const profile of entries) {
    for (const prefName of ['Preferences', 'Secure Preferences']) {
      const prefPath = join(baseDir, profile, prefName)
      if (!existsSync(prefPath)) continue
      try {
        const data = JSON.parse(readFileSync(prefPath, 'utf8'))
        const settings = data?.extensions?.settings ?? {}
        for (const [extId, info] of Object.entries(settings)) {
          const pathMatch = info?.path && resolve(info.path) === EXT_DIR
          const nameMatch = info?.manifest?.name === 'Page Graph search'
          if (pathMatch || nameMatch) found.add(extId)
        }
      } catch {
        // Ignore unreadable profile JSON.
      }
    }
  }
  return found
}

function main() {
  const { ids, userDataDir } = parseArgs(process.argv.slice(2))
  const launcherContent = `#!/bin/sh\nexec "${process.execPath}" "${NATIVE_HOST_JS}" "$@"\n`
  writeFileSync(LAUNCHER_SH, launcherContent, 'utf8')
  chmodSync(LAUNCHER_SH, 0o755)
  chmodSync(NATIVE_HOST_JS, 0o755)

  const targetBaseDirs = userDataDir ? [userDataDir] : browserAppSupportDirs()
  const detectedIds = new Set(ids)
  for (const dir of targetBaseDirs) {
    for (const id of findExtensionIdsInProfileDir(dir)) detectedIds.add(id)
  }

  if (!detectedIds.size) {
    console.error(`Could not auto-detect installed "Page Graph search" extension ID.\nLoad "${EXT_DIR}" unpacked in chrome://extensions first, or pass --id <EXTENSION_ID>.`)
    process.exit(1)
  }

  const allowedOrigins = [...detectedIds].map(id => `chrome-extension://${id}/`)
  const manifest = {
    name: HOST_NAME,
    description: 'Page Graph search local MCP & CLI bridge',
    path: LAUNCHER_SH,
    type: 'stdio',
    allowed_origins: allowedOrigins,
  }

  const installedPaths = []
  for (const baseDir of targetBaseDirs) {
    if (!userDataDir && !existsSync(baseDir)) continue
    const hostsDir = join(baseDir, 'NativeMessagingHosts')
    mkdirSync(hostsDir, { recursive: true })
    const outPath = join(hostsDir, `${HOST_NAME}.json`)
    writeFileSync(outPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8')
    installedPaths.push(outPath)
  }

  console.log('Installed Native Messaging Host:', HOST_NAME)
  console.log('Extension IDs:', [...detectedIds].join(', '))
  console.log('Manifests written:')
  for (const p of installedPaths) console.log('  -', p)
  console.log('\nMCP client config snippet (Claude / Cursor / Antigravity / pi-mcp-adapter):')
  console.log(JSON.stringify({
    mcpServers: {
      'page-graph-search': {
        command: process.execPath,
        args: [resolve(__dirname, 'mcp-server.mjs')],
      },
    },
  }, null, 2))
}

main()
