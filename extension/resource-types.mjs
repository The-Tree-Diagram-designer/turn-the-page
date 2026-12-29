/**
 * Shared link/resource classification and category matching for Page Graph search.
 * Used identically across discovery (parse.mjs), crawl (crawler.mjs), ranking (ranking.mjs),
 * UI (results.mjs), and offscreen agent execution (offscreen.mjs).
 */

export const MAIN_CATEGORIES = Object.freeze(['all', 'interactive', 'docs', 'downloads'])

export const DOC_FORMATS = new Set(['webpage', 'pdf', 'slides', 'gdoc', 'office', 'colab'])
export const DOWNLOAD_FORMATS = new Set(['archive', 'repo'])
export const INTERACTIVE_FORMATS = new Set(['interactive', 'action'])

const SLIDE_EXT_RE = /\.(?:ppt|pptx|key|odp)$/i
const OFFICE_EXT_RE = /\.(?:docx?|xlsx?|csv|tsv|rtf|odt|ods|epub|md|txt)$/i
const ARCHIVE_EXT_RE = /\.(?:tar\.(?:gz|bz2|xz)|zip|tgz|7z|rar|dmg|pkg|exe|msi|deb|rpm|appimage|apk|ipa|whl|jar|iso)$/i
const PDF_EXT_RE = /\.pdf$/i

const ACTION_LEAF_PATH_RE = /\/(?:logout|log-out|signout|sign-out|logoff|disconnect|revoke)(?:\/|$)/i
const UTILITY_PATH_RE = /\/(?:login|signin|sign-in|signup|sign-up|register|logout|log-out|signout|sign-out|privacy|terms|tos|cookie|cookies|cart|checkout|wp-login|feed)(?:\/|$)/i
const INTERACTIVE_PATH_RE = /\/(?:settings?|preferences?|prefs|config|account|accounts|profile|profiles|vip|member|members|membership|subscribe|subscription|billing|payments?|invoices?|orders?|security|privacy|notifications?|console|dashboard|workspace|space|center|portal|tokens?|apikeys?|api-keys?|login|signin|sign-in|signup|sign-up|logout|log-out|signout|sign-out|cookie|cookies|cart|checkout)(?:\/|$)/i
const INTERACTIVE_HOST_RE = /^(?:account|accounts|my|vip|member|members|pay|billing|space|console|dashboard|portal|settings|auth|id|passport|center|studio|creator|mp)\./i

const COLAB_SKIP_HOST_RE = /(?:^|\.)(?:docs\.google\.com|slides\.google\.com|drive\.google\.com|figma\.com|miro\.com|docs\.qq\.com)$/i
const COLAB_HTML_HOST_RE = /(?:^|\.)(?:notion\.so|notion\.site|shimo\.im|yuque\.com|airtable\.com|coda\.io)$/i
const REPO_HOST_RE = /(?:^|\.)(?:github\.com|gitlab\.com|bitbucket\.org|huggingface\.co|pypi\.org|npmjs\.com|crates\.io)$/i

export function isUtilityPath(address) {
  try {
    return UTILITY_PATH_RE.test(new URL(address).pathname)
  } catch {
    return false
  }
}

export function isInteractiveUrl(address) {
  try {
    const u = new URL(address)
    return INTERACTIVE_HOST_RE.test(u.hostname) || INTERACTIVE_PATH_RE.test(u.pathname)
  } catch {
    return false
  }
}

export function isActionLeafUrl(address) {
  try {
    return ACTION_LEAF_PATH_RE.test(new URL(address).pathname)
  } catch {
    return false
  }
}

export function classifyLinkResource(address) {
  try {
    const u = new URL(address)
    const host = u.hostname.toLowerCase()
    const path = u.pathname

    if (ACTION_LEAF_PATH_RE.test(path)) {
      return { linkCategory: 'interactive', linkFormat: 'action', skipFetch: true, isLeafResource: true }
    }
    if (PDF_EXT_RE.test(path)) {
      return { linkCategory: 'docs', linkFormat: 'pdf', skipFetch: true, isLeafResource: true }
    }
    if (SLIDE_EXT_RE.test(path)) {
      return { linkCategory: 'docs', linkFormat: 'slides', skipFetch: true, isLeafResource: true }
    }
    if (OFFICE_EXT_RE.test(path)) {
      return { linkCategory: 'docs', linkFormat: 'office', skipFetch: true, isLeafResource: true }
    }
    if (ARCHIVE_EXT_RE.test(path)) {
      return { linkCategory: 'downloads', linkFormat: 'archive', skipFetch: true, isLeafResource: true }
    }

    if (host === 'docs.google.com') {
      if (path.startsWith('/presentation')) {
        return { linkCategory: 'docs', linkFormat: 'slides', skipFetch: true, isLeafResource: true }
      }
      return { linkCategory: 'docs', linkFormat: 'gdoc', skipFetch: true, isLeafResource: true }
    }
    if (host === 'slides.google.com') {
      return { linkCategory: 'docs', linkFormat: 'slides', skipFetch: true, isLeafResource: true }
    }
    if (host === 'drive.google.com') {
      return { linkCategory: 'docs', linkFormat: 'gdoc', skipFetch: true, isLeafResource: true }
    }
    if (COLAB_SKIP_HOST_RE.test(host)) {
      return { linkCategory: 'docs', linkFormat: 'colab', skipFetch: true, isLeafResource: true }
    }
    if (COLAB_HTML_HOST_RE.test(host) || (/(?:^|\.)feishu\.cn$/i.test(host) && /\/(?:docs|wiki|sheets|slides|docx)\//i.test(path))) {
      return { linkCategory: 'docs', linkFormat: 'colab', skipFetch: false, isLeafResource: false }
    }
    if (REPO_HOST_RE.test(host)) {
      return { linkCategory: 'downloads', linkFormat: 'repo', skipFetch: false, isLeafResource: false }
    }
    if (isInteractiveUrl(address)) {
      return { linkCategory: 'interactive', linkFormat: 'interactive', skipFetch: false, isLeafResource: false }
    }
    return { linkCategory: 'docs', linkFormat: 'webpage', skipFetch: false, isLeafResource: false }
  } catch {
    return { linkCategory: 'docs', linkFormat: 'webpage', skipFetch: false, isLeafResource: false }
  }
}

export function normalizeTargetTypes(raw) {
  if (!raw) return ['all']
  const list = (Array.isArray(raw) ? raw : String(raw).split(','))
    .map(v => String(v ?? '').trim().toLowerCase())
    .filter(Boolean)
  if (!list.length || list.includes('all')) return ['all']
  const aliases = {
    doc: 'docs',
    document: 'docs',
    documents: 'docs',
    file: 'docs',
    files: 'docs',
    download: 'downloads',
    app: 'interactive',
    action: 'interactive',
    ui: 'interactive',
    slide: 'slides',
    ppt: 'slides',
    pptx: 'slides',
    gdocs: 'gdoc',
    zip: 'archive',
    code: 'repo',
  }
  const normalized = [...new Set(list.map(t => aliases[t] || t))]
  return normalized.length ? normalized : ['all']
}

export function matchesTargetTypes(page, targetTypes = ['all']) {
  const types = normalizeTargetTypes(targetTypes)
  if (types.includes('all')) return true
  const info = page?.linkFormat && page?.linkCategory
    ? page
    : classifyLinkResource(page?.url)

  for (const t of types) {
    if (t === 'interactive') {
      if (INTERACTIVE_FORMATS.has(info.linkFormat) || info.linkCategory === 'interactive') return true
      continue
    }
    if (t === 'docs') {
      if (DOC_FORMATS.has(info.linkFormat) || info.linkCategory === 'docs') return true
      continue
    }
    if (t === 'downloads') {
      if (DOWNLOAD_FORMATS.has(info.linkFormat) || info.linkCategory === 'downloads') return true
      continue
    }
    if (info.linkFormat === t) return true
  }
  return false
}

export function formatLabel(linkFormat) {
  switch (linkFormat) {
    case 'slides': return 'Slides'
    case 'pdf': return 'PDF'
    case 'gdoc': return 'Google Docs'
    case 'office': return 'Office/文档'
    case 'colab': return '在线文档/协作'
    case 'archive': return '压缩/安装包'
    case 'repo': return '代码仓'
    case 'action': return '快捷动作'
    case 'interactive': return '功能入口'
    default: return '网页'
  }
}

// Hints for the attachment queue. Validate file signatures before parsing.
const documentMime = new Map([
  ['application/pdf','pdf'],
  ['application/vnd.openxmlformats-officedocument.wordprocessingml.document','docx'],
  ['application/vnd.openxmlformats-officedocument.presentationml.presentation','pptx'],
  ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','xlsx'],
])

function fileSuffix(name) {
  try { name=decodeURIComponent(name) } catch {}
  return /\.(pdf|docx|pptx|xlsx)$/i.exec(name.trim())?.[1].toLowerCase()
}

export function documentKind(url, contentType='', disposition='') {
  const mime=contentType.split(';',1)[0].trim().toLowerCase()
  if (documentMime.has(mime)) return documentMime.get(mime)
  // A viewer or login page with a document-looking URL is still HTML.
  if (mime==='text/html' || mime==='application/xhtml+xml') return
  const extended=/(?:^|;)\s*filename\*\s*=\s*(?:[^']*'[^']*')?([^;]+)/i.exec(disposition)
  const plain=/(?:^|;)\s*filename\s*=\s*(?:"([^"]*)"|([^;]*))/i.exec(disposition)
  const filename=extended?.[1]?.trim().replace(/^"|"$/g,'') ?? plain?.[1] ?? plain?.[2]
  return fileSuffix(filename || '') || fileSuffix(new URL(url).pathname)
}
