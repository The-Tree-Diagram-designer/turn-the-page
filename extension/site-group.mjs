// Generic cross-site section/course grouping for Site-Grep results.
// Pure deterministic logic: zero LLM cost, zero site-specific hardcoding.

const CONTAINER_SEGMENTS = new Set([
  'courses', 'course', 'classes', 'class',
  'projects', 'project', 'spaces', 'space', 'display',
  'teams', 'team', 'groups', 'group', 'orgs', 'org',
  'repos', 'repo', 'wiki', 'wikis', 'docs', 'doc',
  'departments', 'dept', 'modules', 'module', 'sections', 'section',
  'categories', 'category', 'topics', 'topic', 'workspaces', 'workspace',
  'boards', 'board', 'channels', 'channel', 'books', 'book',
])

const TITLE_SEP_RE = /\s+(?:[-–—|·»•:])\s+|:\s+/

function normPath(pathname) {
  const clean = (pathname || '/').replace(/\/+$/, '')
  return clean || '/'
}

function splitSegments(pathname) {
  return normPath(pathname).split('/').filter(Boolean)
}

export function sectionKey(url, scopePrefix = '/') {
  let u
  try {
    u = new URL(url)
  } catch {
    return '/'
  }
  const scopeSegs = splitSegments(scopePrefix)
  const urlSegs = splitSegments(u.pathname)
  const underScope = scopeSegs.length > 0 &&
    urlSegs.length >= scopeSegs.length &&
    scopeSegs.every((seg, i) => urlSegs[i] === seg)
  const rel = underScope ? urlSegs.slice(scopeSegs.length) : urlSegs
  const base = underScope ? '/' + scopeSegs.join('/') : ''
  if (!rel.length) return base || '/'
  if (rel.length >= 2 && CONTAINER_SEGMENTS.has(rel[0].toLowerCase())) {
    return `${base}/${rel[0]}/${rel[1]}`
  }
  if (rel.length === 1 && /\.[a-z0-9]{1,8}$/i.test(rel[0])) {
    return base || '/'
  }
  return `${base}/${rel[0]}`
}

function cleanLabel(raw) {
  return String(raw || '').replace(/\s+/g, ' ').trim().slice(0, 80)
}

function titleParts(title) {
  return cleanLabel(title).split(TITLE_SEP_RE).map(s => s.trim()).filter(Boolean)
}

function findGlobalSiteTokens(pages) {
  const counts = new Map()
  const total = Math.max(1, pages.length)
  for (const p of pages) {
    const parts = titleParts(p.title)
    if (parts.length < 2) continue
    const last = parts[parts.length - 1]
    counts.set(last, (counts.get(last) || 0) + 1)
  }
  const global = new Set()
  for (const [tok, n] of counts) {
    if (n >= 3 && n / total >= 0.6) global.add(tok)
  }
  return global
}

function stripGlobalSuffix(title, globalTokens) {
  const parts = titleParts(title)
  while (parts.length > 1 && globalTokens.has(parts[parts.length - 1])) parts.pop()
  return cleanLabel(parts.join(' · '))
}

function commonGroupTitleSegment(groupMatches, globalTokens) {
  const candidates = new Map()
  let htmlCount = 0
  for (const m of groupMatches) {
    if (m.kind) continue
    const parts = titleParts(m.title).filter(p => !globalTokens.has(p))
    if (parts.length < 2) continue
    htmlCount++
    const seen = new Set([parts[0], parts[parts.length - 1]])
    for (const seg of seen) {
      if (seg.length < 2 || seg.length > 64) continue
      candidates.set(seg, (candidates.get(seg) || 0) + 1)
    }
  }
  if (htmlCount < 2) return ''
  let best = ''
  let bestCount = 1
  for (const [seg, n] of candidates) {
    if (n >= 2 && n / htmlCount >= 0.5 && (n > bestCount || (n === bestCount && seg.length > best.length))) {
      best = seg
      bestCount = n
    }
  }
  return best
}

function fallbackPathLabel(key) {
  try {
    return decodeURIComponent(key)
  } catch {
    return key
  }
}

export function annotateGroups(matches, pages = [], scopePrefix = '/', linkLabels = null) {
  if (!matches.length) return []

  const globalTokens = findGlobalSiteTokens(pages)
  const rootPath = normPath(scopePrefix)
  const rootPage = pages.find(p => !p.kind && normPath(new URL(p.url).pathname) === rootPath)
  const rootTitle = rootPage ? stripGlobalSuffix(rootPage.title, globalTokens) : ''

  const pageTitleByPath = new Map()
  for (const p of pages) {
    if (p.kind) continue
    try {
      const path = normPath(new URL(p.url).pathname)
      if (!pageTitleByPath.has(path) && p.title) pageTitleByPath.set(path, p.title)
    } catch {}
  }

  const buckets = new Map()
  for (const m of matches) {
    const key = sectionKey(m.url, scopePrefix)
    m.groupKey = key
    let bucket = buckets.get(key)
    if (!bucket) {
      bucket = { key, items: [], filesCount: 0 }
      buckets.set(key, bucket)
    }
    bucket.items.push(m)
    if (m.kind) bucket.filesCount++
  }

  const groups = []
  for (const bucket of buckets.values()) {
    const { key, items, filesCount } = bucket
    let label = ''
    const cachedRoot = pageTitleByPath.get(key)
    if (cachedRoot) {
      const stripped = stripGlobalSuffix(cachedRoot, globalTokens)
      if (stripped && (key === rootPath || stripped !== rootTitle)) label = stripped
    }
    if (!label && linkLabels?.get(key)) {
      const anchor = cleanLabel(linkLabels.get(key))
      if (anchor.length >= 2) label = anchor
    }
    if (!label) {
      label = commonGroupTitleSegment(items, globalTokens)
    }
    if (!label) {
      label = fallbackPathLabel(key)
    }
    for (const m of items) m.groupLabel = label
    groups.push({ key, label, count: items.length, filesCount })
  }

  groups.sort((a, b) => b.count - a.count)
  return groups
}
