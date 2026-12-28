#!/usr/bin/env node
/**
 * Minimal-token CLI wrapper for Pi (`bash` tool) and terminal workflows,
 * sharing the exact same Chrome Native Messaging bridge as mcp-server.mjs.
 */
import { callExtension } from './bridge-client.mjs'
import { writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'

function parseArgs(argv) {
  const pos = []
  const flags = {}
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (!a.startsWith('--')) {
      pos.push(a)
      continue
    }
    if (a.startsWith('--no-')) {
      flags[a.slice(5)] = false
      continue
    }
    const key = a.slice(2)
    const next = argv[i + 1]
    if (next == null || next.startsWith('--')) {
      flags[key] = true
    } else {
      flags[key] = next
      i++
    }
  }
  return { cmd: pos[0], args: pos.slice(1), flags }
}

function toBool(val, fallback) {
  if (val === undefined) return fallback
  if (typeof val === 'boolean') return val
  return !/^(?:false|0|no)$/i.test(String(val))
}

function usage() {
  console.error(`Usage:
  pgs-cli ping
  pgs-cli tabs
  pgs-cli search "<query>" [--url <url>] [--tab <tabId>] [--type <types>] [--budget 5000] [--depth 50] [--top 15] [--offset 0] [--step] [--no-site-search] [--no-creds] [--no-semantic] [--no-tab-dom] [--open-ui]
  pgs-cli expand <taskId> [--type <types>] [--budget 30000] [--depth <n>] [--top 15] [--offset 0] [--creds true|false] [--semantic true|false]
  pgs-cli frontier <taskId> [--top 500] [--offset 0]
  pgs-cli step <taskId> <url> [<url> ...] [--budget 30000] [--depth 50] [--no-creds] [--no-semantic]
  pgs-cli read <url> [--query "<q>"] [--chars 12000] [--no-creds]
  pgs-cli results <taskId> [--type <types>] [--top 20] [--offset 0]
  pgs-cli export <taskId> --out <file.json> [--limit 250] [--text-chars 2000]
  pgs-cli history [--limit 20]
  pgs-cli open <url> [--background]`)
}

async function main() {
  const { cmd, args, flags } = parseArgs(process.argv.slice(2))
  if (!cmd || cmd === 'help' || flags.help) {
    usage()
    process.exit(cmd ? 0 : 1)
  }

  let res
  if (cmd === 'ping') {
    res = await callExtension('ping', {})
  } else if (cmd === 'tabs') {
    res = await callExtension('list_tabs', {})
  } else if (cmd === 'search') {
    const query = args.join(' ').trim() || flags.query
    const budget = flags.budget != null ? Number(flags.budget) : 5_000
    res = await callExtension('search', {
      query,
      background: budget===0 && !flags.step,
      url: flags.url,
      tabId: flags.tab != null ? Number(flags.tab) : undefined,
      targetTypes: flags.type,
      timeBudgetMs: budget,
      maxDepth: flags.depth != null ? Number(flags.depth) : undefined,
      topK: flags.top != null ? Number(flags.top) : 15,
      offset: flags.offset != null ? Number(flags.offset) : 0,
      includeCredentials: toBool(flags.creds, true),
      useSemantic: toBool(flags.semantic, true),
      useActiveTabDom: toBool(flags['tab-dom'], true),
      stepMode: Boolean(flags.step),
      allowSiteSearch: toBool(flags['site-search'], true),
      openUiTab: Boolean(flags['open-ui']),
    }, Math.min(180_000, Math.max(90_000, budget + 45_000)))
  } else if (cmd === 'expand') {
    const budget = flags.budget != null ? Number(flags.budget) : 30_000
    res = await callExtension('expand_search', {
      taskId: args[0] || flags.id,
      targetTypes: flags.type,
      timeBudgetMs: budget,
      maxDepth: flags.depth != null ? Number(flags.depth) : undefined,
      topK: flags.top != null ? Number(flags.top) : 15,
      offset: flags.offset != null ? Number(flags.offset) : 0,
      includeCredentials: flags.creds !== undefined ? toBool(flags.creds, true) : undefined,
      useSemantic: flags.semantic !== undefined ? toBool(flags.semantic, true) : undefined,
    }, Math.min(180_000, Math.max(90_000, budget + 45_000)))
  } else if (cmd === 'frontier') {
    res = await callExtension('get_frontier', {
      taskId: args[0] || flags.id,
      topK: flags.top != null ? Number(flags.top) : 500,
      offset: flags.offset != null ? Number(flags.offset) : 0,
    })
  } else if (cmd === 'step') {
    const budget = flags.budget != null ? Number(flags.budget) : 30_000
    res = await callExtension('expand_round', {
      taskId: args[0] || flags.id,
      selectedUrls: args.slice(1),
      timeBudgetMs: budget,
      frontierTopK: flags.top != null ? Number(flags.top) : 500,
      includeCredentials: toBool(flags.creds, true),
      useSemantic: toBool(flags.semantic, true),
      maxDepth: flags.depth != null ? Number(flags.depth) : undefined,
    }, Math.min(180_000, Math.max(90_000, budget + 45_000)))
  } else if (cmd === 'read') {
    res = await callExtension('read_page', {
      url: args[0] || flags.url,
      query: flags.query ?? '',
      maxChars: flags.chars != null ? Number(flags.chars) : 12_000,
      includeCredentials: toBool(flags.creds, true),
    })
  } else if (cmd === 'results') {
    res = await callExtension('get_results', {
      taskId: args[0] || flags.id,
      targetTypes: flags.type,
      topK: flags.top != null ? Number(flags.top) : 20,
      offset: flags.offset != null ? Number(flags.offset) : 0,
    })
  } else if (cmd === 'export') {
    const taskId = args[0] || flags.id
    if (!taskId) {
      console.error(JSON.stringify({ ok: false, error: 'taskId is required' }))
      process.exit(1)
    }
    if (!flags.out) {
      console.error(JSON.stringify({ ok: false, error: 'export requires --out <file.json>' }))
      process.exit(1)
    }
    const limit = Math.max(1, Math.min(500, Number(flags.limit) || 250))
    const maxTextChars = Math.max(0, Math.min(12_000, Number(flags['text-chars']) || 2_000))
    const pages = []
    let offset = 0
    let first = null
    do {
      const chunk = await callExtension('export_task', {
        taskId, offset, limit, maxTextChars,
      }, 180_000)
      if (chunk?.ok === false) {
        res = chunk
        break
      }
      first ??= chunk
      pages.push(...(chunk.pages ?? []))
      offset += (chunk.pages ?? []).length
      if (!(chunk.pages ?? []).length) break
    } while (first && offset < first.pageCount)
    if (first && !res) res = { ...first, pages }
  } else if (cmd === 'history') {
    res = await callExtension('list_history', { limit: flags.limit != null ? Number(flags.limit) : 20 })
  } else if (cmd === 'open') {
    res = await callExtension('open_tab', {
      url: args[0] || flags.url,
      active: !flags.background,
    })
  } else {
    console.error(JSON.stringify({ ok: false, error: `Unknown command: ${cmd}` }))
    usage()
    process.exit(1)
  }

  if (cmd === 'export' && res?.ok !== false) {
    const outputPath = resolve(String(flags.out))
    await writeFile(outputPath, JSON.stringify(res, null, 2) + '\n', 'utf8')
    console.log(JSON.stringify({
      ok: true,
      output: outputPath,
      taskId: res.task?.taskId,
      pageCount: res.pageCount,
      exportedPages: res.pages?.length ?? 0,
    }, null, 2))
  } else {
    console.log(JSON.stringify(res, null, 2))
  }
  if (res?.ok === false) process.exit(1)
}

main().catch(err => {
  console.error(JSON.stringify({ ok: false, error: err?.message ?? String(err) }))
  process.exit(1)
})
