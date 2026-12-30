import { MAX_HTML_BYTES as maxBody, decodeHtmlResponse } from './html-response.mjs'
import { diversifyFrontier, extraLexicalSignals, graphSignals, lexicalSignals, scoreFrontier } from './search-signals.mjs'
import { pageUrl, parsePage } from './parse.mjs'
import { QUERY_PROBE_META } from './query-intent-weights.mjs'
import { analyzeUrlShape, classifyQueryIntent, isSameSiteHost, normalize, scoreContent, scoreSource, scoreUrl, tokenize, urlCoverage } from './ranking.mjs'
import { documentKind, classifyLinkResource, isInteractiveUrl, isUtilityPath, normalizeTargetTypes } from './resource-types.mjs'
import { openRedirects } from './site-redirects.mjs'
import { saveTask } from './storage.mjs'
import { crawlModulation, crawlWeights, extractModulationGates, resolveModulatedWeights } from './weights.mjs'
import { CRAWL_TREES_ENABLED, crawlTreeCorrection } from './crawl-trees.mjs'

const roundTime = 240_000
const maxConcurrent = 24
const maxConcurrentPerHost = 12
const checkpointInterval = 250
const PRIVACY_LEGAL_PATH_RE = /\/(?:privacy|cookie|cookies|terms|tos|legal|gdpr|imprint|disclaimer)(?:\/|$)/i
const PRIVACY_LEGAL_QUERY_RE = /\b(?:privacy|cookie|cookies|terms|tos|gdpr|legal|consent)\b|(?:隐私|条款|协议|声明|法律|クッキー|プライバシー|개인정보|약관|confidentialit|privacidad|datenschutz|конфиденциальност|الخصوصية)/iu
const EXTERNAL_SOCIAL_HOST_RE = /(?:^|\.)(?:facebook\.com|twitter\.com|x\.com|linkedin\.com|instagram\.com|bsky\.app|tiktok\.com|youtube\.com)$/i
const SOCIAL_QUERY_RE = /\b(?:facebook|twitter|linkedin|instagram|bsky|bluesky|tiktok|youtube|social)\b|(?:微博|推特|领英|youtube|油管|social)/iu
const AUTH_LINK_PATH_RE = /\/(?:login|signin|sign-in|logout|signout|sign-out|sso|oauth|auth\/login|page_views|external_tools|images\/thumbnails)(?:\/|$)|\/(?:edit|revisions|launch)(?:\/|$)/i
const AUTH_LINK_QUERY_RE = /\b(?:login|log\s*in|signin|sign\s*in|logout|sign\s*out|sso|oauth|auth|password|account)\b|(?:登录|登陆|注销|退出|账号|密码|认证)/iu
const TRAP_PATH_RE = /\/(?:\.within\.website|honeypot|tarpit|cdn-cgi)(?:\/|$)/i
const PRINT_DUMP_PATH_RE = /\/(?:_print|singlehtml)(?:\/|$)|\/print\.html$/i
const PRINT_QUERY_RE = /\bprint\b|打印/iu
const LOCALE_SUBDOMAIN_RE = /^(zh-[a-z-]+|zh|cn|tw|ja|jp|ko|kr|es|fr|de|pt|ru|it|ar|nl|pl|tr|vi|uk|id|fa|he|hi|th|sv|cs|ro|hu|el|da|fi|no|pt-br|bn|ca|eu|gl|hy|ka|km|lo|ml|mr|ms|my|ne|pa|si|sk|sl|sq|sr|ta|te|tl|ur)\./i
const LOCALE_PATH_SEG_SET = new Set(['zh','zh-cn','zh-tw','zh-hans','zh-hant','cn','tw','ja','jp','ko','kr','es','es-es','fr','fr-fr','de','de-de','pt','pt-br','pt-pt','ru','it-it','ar','nl','pl','tr','vi','uk','id-id','fa','he','hi','th','sv','cs','ro','hu','el','da','fi','no'])
const LEGACY_NODE_VER_RE = /\/latest-v\d+(?:\.\d+)*(?:\.x)?(?:\/|$)/i
const TRAILING_SEMVER_RE = /\/\d+\.\d+\.\d+(?:\/)?$/
const VERSION_SUBDOMAIN_RE = /^(?:v\d+(?:\.\d+)?|main|next|canary|nightly|beta)\./i
const CURRENT_DOC_RE = /\/(?:current|latest|stable)(?:\/|$)/i
const NUMERIC_DOC_VER_RE = /\/docs\/(?:\d+(?:\.\d+)?|devel|nightly|next|beta)(?:\/|$)/i
const NON_STABLE_PATH_RE = /\/(?:nightly|canary|devel)(?:\/|$)/i
const BETA_ALPHA_PATH_RE = /\/(?:beta|alpha)(?:\/|$)/i
const VERSIONED_DOC_SEED_RE = /\/(?:current|latest|stable|v\d+(?:\.\d+)?)(?:\/|$)/i
const SEMVER_SEG_RE = /\/v\d+\.\d+\.\d+(?:\/|$)/i
const QUERY_VERSION_RE = /\b(?:v?\d+\.\d+|node\s*\d+|version\s*\d+|beta|nightly|canary|devel|alpha)\b/i

function queryMatchesLocale(code, query) {
  if (!query) return false
  if ((code.startsWith('zh') || code === 'cn' || code === 'tw') && /[\u4e00-\u9fff]/.test(query)) return true
  if ((code === 'ja' || code === 'jp') && /[\u3040-\u30ff]/.test(query)) return true
  if ((code === 'ko' || code === 'kr') && /[\uac00-\ud7af]/.test(query)) return true
  if (code === 'ru' && /[\u0400-\u04ff]/.test(query)) return true
  if (code === 'ar' && /[\u0600-\u06ff]/.test(query)) return true
  return false
}

export function isForeignLocaleSubdomain(candHost, seedHost, query = '') {
  if (!candHost || !seedHost) return false
  const ch = candHost.toLowerCase(), sh = seedHost.toLowerCase()
  if (ch === sh || !isSameSiteHost(ch, sh)) return false
  const cm = ch.match(LOCALE_SUBDOMAIN_RE)
  if (!cm) return false
  const sm = sh.match(LOCALE_SUBDOMAIN_RE)
  if (sm && sm[1] === cm[1]) return false
  // If user is already on a localized subdomain (e.g. zh.wikipedia.org), don't drift to a sibling variant (e.g. zh-yue.wikipedia.org).
  if (sm && cm[1] !== sm[1]) return true
  return !queryMatchesLocale(cm[1], query)
}

export function isForeignLocalePath(candUrl, seedUrl, query = '') {
  if (!candUrl || !seedUrl) return false
  try {
    const cu = new URL(candUrl), su = new URL(seedUrl)
    const cSegs = cu.pathname.split('/').filter(Boolean).map(s => s.toLowerCase().replace(/_/g, '-'))
    const sSegs = su.pathname.split('/').filter(Boolean).map(s => s.toLowerCase().replace(/_/g, '-'))
    if (!cSegs.length) return false
    const seedLocs = new Set(sSegs.filter(s => LOCALE_PATH_SEG_SET.has(s)))
    const candidates = [cSegs[0]]
    if (cSegs.length >= 2) candidates.push(cSegs[cSegs.length - 1])
    for (const seg of candidates) {
      if (LOCALE_PATH_SEG_SET.has(seg) && !seedLocs.has(seg) && !queryMatchesLocale(seg, query)) {
        return true
      }
    }
    return false
  } catch {
    return false
  }
}

export function isLegacyDocVersion(candUrl, seedUrl, query = '') {
  if (!candUrl || !seedUrl || QUERY_VERSION_RE.test(query)) return false
  try {
    const cu = new URL(candUrl)
    const su = new URL(seedUrl)
    const cp = cu.pathname
    const sp = su.pathname
    if (VERSION_SUBDOMAIN_RE.test(cu.hostname) && !VERSION_SUBDOMAIN_RE.test(su.hostname)) return true
    if (CURRENT_DOC_RE.test(sp) && NUMERIC_DOC_VER_RE.test(cp) && !NUMERIC_DOC_VER_RE.test(sp)) return true
    if (SEMVER_SEG_RE.test(cp) && !SEMVER_SEG_RE.test(sp)) return true
    if (LEGACY_NODE_VER_RE.test(cp) && !LEGACY_NODE_VER_RE.test(sp)) return true
    if (NON_STABLE_PATH_RE.test(cp) && !NON_STABLE_PATH_RE.test(sp)) return true
    if (BETA_ALPHA_PATH_RE.test(cp) && !BETA_ALPHA_PATH_RE.test(sp) && VERSIONED_DOC_SEED_RE.test(sp)) return true
    if (TRAILING_SEMVER_RE.test(cp) && !TRAILING_SEMVER_RE.test(sp)) return true
    return false
  } catch {
    return false
  }
}

const CONTENT_SUBDOMAIN_SET = new Set(['wiki', 'docs', 'doc', 'guide', 'book', 'learn', 'help', 'kb', 'support'])
const SIBLING_APP_SUBDOMAIN_SET = new Set(['packages', 'bugs', 'bugzilla', 'forums', 'forum', 'lists', 'git', 'gitlab', 'status', 'shop', 'store', 'careers', 'jobs', 'community', 'discuss', 'mail', 'issues', 'blog'])
const WIKI_META_NS_RE = /\/(?:wiki|title)\/(?:talk|user|user_talk|wikipedia|wikipedia_talk|special|template|template_talk|module|mediawiki|draft|help_talk|category_talk|file_talk|特別|特殊|利用者|ノート|テンプレート|讨论|討論|用户|用戶|模板|spezial|spécial|especial|служебная|특수|토론|사용자):/iu

const ACADEMIC_NON_CONTENT_SUBDOMAIN_SET = new Set([
  'canvas', 'lms', 'mail', 'webmail', 'login', 'sso', 'auth', 'idp',
  'alumni', 'giving', 'donate', 'athletics', 'sports', 'news', 'events',
  'jobs', 'hr', 'careers', 'apply', 'admissions', 'shop', 'store',
  'directory', 'map', 'parking', 'dining', 'housing', 'portal', 'my',
])

export function isVendorMarketingHost(candHost, seedHost, query = '') {
  if (!candHost || !seedHost) return false
  const ch = candHost.toLowerCase(), sh = seedHost.toLowerCase()
  if (ch === sh || !isSameSiteHost(ch, sh)) return false
  const chClean = ch.replace(/^www\d*\./, '')
  const shClean = sh.replace(/^www\d*\./, '')
  if (chClean === shClean) return false
  const sParts = shClean.split('.').filter(Boolean)
  const cParts = chClean.split('.').filter(Boolean)
  const isAcademic = /\.(?:edu|ac\.[a-z]{2}|edu\.[a-z]{2})$/i.test(shClean)
  const minSubParts = /\.(?:co|com|org|net|gov|edu|ac)\.[a-z]{2}$/i.test(shClean) ? 4 : 3
  // 1. Academic department/course subdomain (e.g. missing.csail.mit.edu, cs.cmu.edu): allow legitimate
  // academic content subdomains (catalog.*, courses.*, docs.*, wiki.*, library.*) and child subdomains,
  // while blocking unrelated campus admin/portal/marketing subdomains and the bare university apex.
  if (isAcademic && sParts.length >= minSubParts) {
    if (!chClean.endsWith('.' + shClean)) {
      if (cParts.length < minSubParts) return true
      if (ACADEMIC_NON_CONTENT_SUBDOMAIN_SET.has(cParts[0])) {
        if (!query || !query.toLowerCase().includes(cParts[0])) return true
      }
    }
  }
  // 2. Dedicated content subdomain (e.g. wiki.gentoo.org, docs.foo.com) must not drift to unrelated sibling app subdomains (packages.*, bugs.*, forums.*, blog.*).
  if (sParts.length >= minSubParts && cParts.length >= minSubParts && CONTENT_SUBDOMAIN_SET.has(sParts[0]) && SIBLING_APP_SUBDOMAIN_SET.has(cParts[0])) {
    if (!query || !query.toLowerCase().includes(cParts[0])) return true
  }
  // 2b. Docs path on apex (e.g. nginx.org/en/docs/) must not drift onto blog.* subdomain unless query asks for blog.
  if (cParts.length >= minSubParts && cParts[0] === 'blog' && sParts[0] !== 'blog') {
    if (!query || !/\bblog\b|博客/i.test(query)) return true
  }
  // 3. Subdomain -> parent marketing apex drift (e.g. docs.foo.com -> foo.com or www.foo.com).
  if (sParts.length < minSubParts) return false
  const apex = sParts.slice(1).join('.')
  if (chClean !== apex) return false
  const brand = sParts[1]
  if (brand && query && query.toLowerCase().includes(brand)) return false
  return true
}

export function isWikiMetaNamespace(candUrl, seedUrl, query = '') {
  if (!candUrl) return false
  try {
    const cp = decodeURIComponent(new URL(candUrl).pathname)
    if (!WIKI_META_NS_RE.test(cp)) return false
    if (seedUrl && WIKI_META_NS_RE.test(decodeURIComponent(new URL(seedUrl).pathname))) return false
    if (/\b(?:wikipedia|talk|special|template|mediawiki)\b/i.test(query)) return false
    return true
  } catch {
    return false
  }
}

const WIKI_JUNK_ACTIONS = new Set(['edit', 'history', 'raw', 'info', 'watch', 'unwatch', 'delete', 'purge', 'submit', 'protect', 'credits', 'revert'])
const CALENDAR_MONTH_RE = /(?:^|\/)(?:cal(?:endar)?|events?|archive|schedule|diary)\/(?:19|20)\d{2}\/(?:0?[1-9]|1[0-2])(?:\/|$)|(?:^|\/)(?:19|20)\d{2}\/(?:0?[1-9]|1[0-2])\/(?:0?[1-9]|[12]\d|3[01])(?:\/|$)/i
const QUERY_DATE_OR_CAL_RE = /\b(?:19|20)\d{2}\b|\b(?:calendar|schedule|january|february|march|april|may|june|july|august|september|october|november|december)\b|(?:日历|日程|月历)/i
const SORT_PARAM_KEYS = ['sort', 'order', 'orderby', 'sort_by', 'dir', 'direction']

export function isUnwantedAuthLink(urlStr, query = '') {
  if (!urlStr) return false
  try {
    const u = new URL(urlStr)
    const path = u.pathname
    if (TRAP_PATH_RE.test(path)) return true
    if (!PRINT_QUERY_RE.test(query) && PRINT_DUMP_PATH_RE.test(path)) return true
    const sp = u.searchParams
    if (sp.get('redlink') === '1' || sp.has('oldid') || sp.has('diff')) return true
    if (!PRINT_QUERY_RE.test(query) && /^(?:yes|1|true)$/i.test(sp.get('printable') || '')) return true
    const act = (sp.get('action') || sp.get('veaction') || '').toLowerCase()
    if (act && WIKI_JUNK_ACTIONS.has(act) && !/\b(?:edit|history|revision)\b|编辑|历史/i.test(query)) return true
    if (AUTH_LINK_QUERY_RE.test(query)) return false
    return AUTH_LINK_PATH_RE.test(path)
  } catch {
    return false
  }
}

export function isInfiniteCrawlTrap(candUrl, parentUrl, seedUrl, query = '', task = null) {
  if (!candUrl) return false
  try {
    const cu = new URL(candUrl)
    const su = seedUrl ? new URL(seedUrl) : null
    // 1. Calendar month-to-month / day-to-day chaining (e.g. /cal/2026/01 -> /cal/2026/02 -> ...)
    if (!QUERY_DATE_OR_CAL_RE.test(query) && CALENDAR_MONTH_RE.test(cu.pathname)) {
      if (parentUrl && CALENDAR_MONTH_RE.test(new URL(parentUrl).pathname)) return true
    }
    // 2. Deep pagination trap: NEVER treat ?p=123 (WordPress post ID) as pagination.
    // Allow direct links from non-paginated pages to normal pages like ?page=4; only block
    // chained pagination (?page=k -> ?page=k+1 on the same path when page >= 4) or extreme depth (page >= 10).
    const readPageParam = u => u.searchParams.get('page') ?? u.searchParams.get('paged') ?? u.searchParams.get('pg') ?? u.searchParams.get('pageNum')
    const seedHasPage = Boolean(su && (readPageParam(su) != null || /\/page\/\d+(?:\/|$)/i.test(su.pathname)))
    const pageParam = readPageParam(cu)
    const pathPageMatch = cu.pathname.match(/\/page\/(\d+)(?:\/|$)/i)
    const pageNum = Number(pageParam ?? pathPageMatch?.[1] ?? 0)
    const queryMentionsPage = Number.isInteger(pageNum) && pageNum > 0 &&
      new RegExp(`(?:^|[^0-9a-z])(?:page\\s*)?${pageNum}(?:$|[^0-9a-z])`, 'i').test(String(query))
    if (!seedHasPage && Number.isInteger(pageNum) && pageNum >= 4 && !queryMentionsPage) {
      let chainedSamePath = false
      if (parentUrl) {
        try {
          const pu = new URL(parentUrl)
          const parentHasPage = readPageParam(pu) != null || /\/page\/\d+(?:\/|$)/i.test(pu.pathname)
          const normBase = p => p.replace(/\/page\/\d+\/?$/i, '').replace(/\/+$/, '') || '/'
          chainedSamePath = parentHasPage && pu.origin === cu.origin && normBase(pu.pathname) === normBase(cu.pathname)
        } catch {}
      }
      if (chainedSamePath || pageNum >= 10) return true
    }
    // 3. Faceted sort/order permutation trap (e.g. ?sort=asc&page=2 / ?sort=desc&page=1)
    const hasSort = SORT_PARAM_KEYS.some(k => cu.searchParams.has(k))
    const seedHasSort = Boolean(su && SORT_PARAM_KEYS.some(k => su.searchParams.has(k)))
    if (hasSort && !seedHasSort) {
      if (pageNum >= 2) return true
      if (task?.pages) {
        const basePath = cu.origin + cu.pathname
        for (const existingUrl of Object.keys(task.pages)) {
          if (existingUrl === candUrl) continue
          if (existingUrl.startsWith(basePath + '?') || existingUrl === basePath) return true
        }
      }
    }
    return false
  } catch {
    return false
  }
}

function trailingSlashTwin(urlStr) {
  try {
    const u = new URL(urlStr)
    if (u.pathname === '/') return null
    u.pathname = u.pathname.endsWith('/') ? u.pathname.slice(0, -1) : u.pathname + '/'
    return u.href
  } catch {
    return null
  }
}

function sameExternalOwnerScope(pageUrlStr, parentUrlStr) {
  try {
    const a = new URL(pageUrlStr)
    const b = new URL(parentUrlStr)
    if (!isSameSiteHost(a.hostname, b.hostname)) return false
    const bSegs = b.pathname.split('/').filter(Boolean)
    if (!bSegs.length) return true
    const aSegs = a.pathname.split('/').filter(Boolean)
    return aSegs[0]?.toLowerCase() === bSegs[0].toLowerCase()
  } catch {
    return false
  }
}

// Request only the host the user is searching from. The optional manifest
// permission remains broad so cross-site crawling can be enabled deliberately.
export function permissionsForUrl(url) {
  try {
    const parsed = new URL(url)
    if (!['http:', 'https:'].includes(parsed.protocol)) return []
    return [`${parsed.origin}/*`]
  } catch {
    return []
  }
}

export function createTask(id, query, url, targetTypes = ['all']) {
  return { id, query: normalize(query), label: query, url, maxDepth: Number.MAX_SAFE_INTEGER,
    targetTypes: normalizeTargetTypes(targetTypes),
    includeCredentials: true, useSemantic: true, stepMode: false, createdAt: Date.now(), attempts: 0, status: 'ready',
    pages: { [url]: { url, depth: 0, state: 'queued', ...classifyLinkResource(url) } } }
}

function addPage(task, url, depth, source, parent, bias = 0, fromMain = false, linkMeta = null, linkDesc = '') {
  const meta = linkMeta || classifyLinkResource(url)
  let canonicalUrl = url
  if (!task.pages[canonicalUrl]) {
    const twin = trailingSlashTwin(canonicalUrl)
    if (twin && task.pages[twin] && task.pages[twin].state !== 'skipped') {
      canonicalUrl = twin
    }
  }
  const page = task.pages[canonicalUrl] ??= {
    url: canonicalUrl,
    depth,
    parent,
    state: meta.skipFetch && depth > 0 ? 'done' : 'queued',
    ...meta,
  }
  const target = page.alias ? task.pages[page.alias] : page
  if (!target.linkCategory) Object.assign(target, meta)
  if (depth < target.depth) {
    target.depth = depth
    target.parent = parent
  }
  if (source && (source.score > (target.source?.score ?? 0))) target.source = source
  if (bias > (target.crawlBias ?? -Infinity)) target.crawlBias = bias
  if (linkDesc && (!target.linkDesc || linkDesc.length > target.linkDesc.length)) target.linkDesc = linkDesc
  if (fromMain) target.inMainHits = (target.inMainHits ?? 0) + 1
  if (parent) {
    const parentContentScore = task.pages[parent]?.content?.score ?? 0
    if (parentContentScore > 0) {
      target.weightedInScore = (target.weightedInScore ?? 0) + parentContentScore * (fromMain ? 1 : 0.4)
    }
  }
  return target
}

async function fetchText(url, signal, timeoutMs, credentials = 'omit') {
  try {
    const response = await fetch(url, {
      credentials,
      referrerPolicy: credentials === 'include' ? 'same-origin' : 'no-referrer',
      signal: AbortSignal.any([signal, AbortSignal.timeout(Math.max(1, Math.min(6000, timeoutMs)))]),
    })
    if (!response.ok) {
      await response.body?.cancel()
      return null
    }
    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let size = 0
    let text = ''
    while (true) {
      const { done, value } = await reader.read()
      if (done) return { url: response.url, text: text + decoder.decode(), contentType: response.headers.get('content-type') ?? '' }
      size += value.byteLength
      if (size > maxBody) {
        await reader.cancel()
        return null
      }
      text += decoder.decode(value, { stream: true })
    }
  } catch {
    return null
  }
}

function extractLocs(xml) {
  const locs = []
  for (const match of xml.matchAll(/<loc>\s*(?:<!\[CDATA\[)?\s*(https?:\/\/[^<\s]+?)\s*(?:\]\]>)?\s*<\/loc>/giu)) {
    locs.push(match[1])
    if (locs.length >= 10_000) break
  }
  return locs
}

function cleanXmlText(raw) {
  return String(raw ?? '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
}

function slugTextFromUrl(address) {
  try {
    const u = new URL(address)
    const cleanHost = u.hostname.replace(/^www\d*\./i, '').split('.').slice(0, -1).join(' ')
    const path = decodeURIComponent(u.pathname)
      .replace(/\.[a-z0-9]{1,5}$/i, '')
      .replace(/[-_/]+/g, ' ')
      .trim()
    return `${cleanHost} ${path}`.trim().slice(0, 140)
  } catch {
    return ''
  }
}

async function discoverFromSitemap(origin, task, signal, remaining, { scoreLinks = null, conceptActivations = null } = {}) {
  const robots = await fetchText(`${origin}/robots.txt`, signal, Math.min(1_200, remaining))
  let sitemapUrls = [`${origin}/sitemap.xml`, `${origin}/sitemap_index.xml`]
  if (robots?.text) {
    const listed = [...robots.text.matchAll(/^sitemap:\s*(https?:\/\/\S+)/gimu)].map(m => m[1])
    if (listed.length) sitemapUrls = listed.slice(0, 3)
  }

  let xmlRes = null
  for (const smUrl of sitemapUrls) {
    xmlRes = await fetchText(smUrl, signal, Math.min(2_500, Math.max(400, remaining)))
    if (xmlRes?.text && xmlRes.text.includes('<loc>')) break
    xmlRes = null
  }
  if (!xmlRes) return { matched: [], shallowFallback: [] }

  let sitemapUrl = xmlRes.url || sitemapUrls[0]
  let locs = extractLocs(xmlRes.text)
  if (xmlRes.text.includes('<sitemapindex') && locs.length) {
    const childRe = /(?:docs|help|kb|support|guide|article|post|blog|page|wiki|manual|learn)/i
    const topChildren = locs
      .map(loc => ({
        loc,
        score: scoreUrl(task.query, loc, conceptActivations) + (childRe.test(loc) ? 3 : 0),
      }))
      .sort((a, b) => b.score - a.score)
      .slice(0, 4)
      .map(x => x.loc)
    const childResults = await Promise.all(
      topChildren.map(loc => fetchText(loc, signal, Math.min(2_200, Math.max(400, remaining))))
    )
    const mergedLocs = []
    for (let i = 0; i < childResults.length; i++) {
      const childRes = childResults[i]
      if (childRes?.text && childRes.text.includes('<loc>')) {
        if (!mergedLocs.length) sitemapUrl = childRes.url || topChildren[i]
        mergedLocs.push(...extractLocs(childRes.text))
      }
    }
    if (mergedLocs.length) locs = mergedLocs
  }

  const cleanUrls = [...new Set(locs.map(raw => pageUrl(raw)).filter(Boolean))]
  const scored = cleanUrls.map(url => ({ url, urlScore: scoreUrl(task.query, url, conceptActivations) }))
  const matched = scored
    .filter(entry => entry.urlScore > 0)
    .sort((a, b) => b.urlScore - a.urlScore)
    .slice(0, 25)
    .map(entry => ({
      url: entry.url,
      linkDesc: slugTextFromUrl(entry.url),
      source: { score: Math.round(12 + entry.urlScore * 4), text: slugTextFromUrl(entry.url) || entry.url, url: sitemapUrl },
    }))

  // Semantic pass over unmatched sitemap slugs only when lexical matches are scarce (avoids blocking large crawls).
  if (scoreLinks && remaining > 900 && matched.length < 6 && Object.keys(task.pages).length < 180 && scored.length) {
    const matchedSet = new Set(matched.map(m => m.url))
    const slugCands = []
    for (const entry of scored) {
      if (matchedSet.has(entry.url) || isUtilityPath(entry.url)) continue
      const desc = slugTextFromUrl(entry.url)
      if (!desc || desc.length < 4) continue
      slugCands.push({ url: entry.url, desc })
      if (slugCands.length >= 36) break
    }
    if (slugCands.length) {
      try {
        const sims = await scoreLinks(slugCands)
        if (sims) {
          for (const item of slugCands) {
            const sim = sims.get(item.url)
            if (sim != null && sim >= 0.78) {
              matched.push({
                url: item.url,
                semanticLinkScore: sim,
                linkDesc: item.desc,
                source: { score: Math.round(sim * 22), text: item.desc, url: sitemapUrl },
              })
            }
          }
        }
      } catch {
        // Semantic sitemap scoring is best-effort.
      }
    }
  }

  const shallowFallback = cleanUrls
    .map(url => {
      try {
        const segs = new URL(url).pathname.split('/').filter(Boolean)
        return { url, depth: segs.length }
      } catch {
        return { url, depth: 99 }
      }
    })
    .filter(entry => entry.depth <= 2)
    .sort((a, b) => a.depth - b.depth)
    .slice(0, 15)
    .map(entry => ({
      url: entry.url,
      source: { score: 8, text: slugTextFromUrl(entry.url) || entry.url, url: sitemapUrl },
    }))
  return { matched, shallowFallback }
}

async function discoverFromFeeds(feedUrls, task, signal, remaining) {
  if (!feedUrls?.length || remaining < 500) return { matched: [], shallowFallback: [] }
  const matched = []
  const shallowFallback = []
  const seen = new Set()
  const results = await Promise.all(
    feedUrls.slice(0, 2).map(u => fetchText(u, signal, Math.min(2_000, Math.max(400, remaining)))),
  )
  for (const res of results) {
    if (!res?.text || !/(?:<rss|<feed|<item\b|<entry\b)/i.test(res.text)) continue
    const items = res.text.match(/<(?:item|entry)\b[\s\S]*?<\/(?:item|entry)>/giu) ?? []
    for (const block of items.slice(0, 150)) {
      const atomLink = block.match(/<link\b[^>]*href=["']([^"']+)["'][^>]*>/i)?.[1]
      const rssLink = block.match(/<link\b[^>]*>([\s\S]*?)<\/link>/i)?.[1]
      const linkUrl = pageUrl(cleanXmlText(atomLink || rssLink || ''), res.url)
      if (!linkUrl || seen.has(linkUrl)) continue
      seen.add(linkUrl)
      const title = cleanXmlText(block.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? '')
      const summary = cleanXmlText(block.match(/<(?:description|summary|content)\b[^>]*>([\s\S]*?)<\/(?:description|summary|content)>/i)?.[1] ?? '').slice(0, 240)
      const urlHit = scoreUrl(task.query, linkUrl, task.querySignals?.conceptActivations ?? null)
      const ev = scoreSource(task.query, title, summary, `${title} ${summary}`, linkUrl)
      if (ev || urlHit > 0) {
        matched.push({
          url: linkUrl,
          linkDesc: `${title} | ${summary}`.slice(0, 130),
          source: ev ? { ...ev, url: res.url } : { score: Math.round(10 + urlHit * 4), text: title || linkUrl, url: res.url },
        })
      } else if (shallowFallback.length < 6) {
        shallowFallback.push({
          url: linkUrl,
          linkDesc: title.slice(0, 120),
          source: { score: 8, text: title || linkUrl, url: res.url },
        })
      }
    }
  }
  matched.sort((a, b) => (b.source?.score ?? 0) - (a.source?.score ?? 0))
  return { matched: matched.slice(0, 25), shallowFallback }
}

async function discoverFromLlmsAndDocsIndex(origin, docsIndexUrls, probeLlms, seedHost, task, signal, remaining) {
  if (remaining < 600) return { matched: [], shallowFallback: [] }
  const matched = []
  const shallowFallback = []
  const conceptActs = task.querySignals?.conceptActivations ?? null

  const targets = []
  if (probeLlms) targets.push({ url: `${origin}/llms.txt`, kind: 'llms' })
  for (const idx of docsIndexUrls ?? []) targets.push(idx)
  if (!targets.length) return { matched, shallowFallback }

  const responses = await Promise.all(
    targets.slice(0, 3).map(async t => ({
      ...t,
      res: await fetchText(t.url, signal, Math.min(2_000, Math.max(400, remaining))),
    })),
  )

  for (const { url: srcUrl, kind, res } of responses) {
    if (!res?.text) continue
    const ctype = (res.contentType || '').toLowerCase()
    if (ctype.includes('text/html') || /^\s*<!doctype|^\s*<html/i.test(res.text)) continue

    if (kind === 'llms') {
      const seen = new Set()
      for (const m of res.text.matchAll(/\[([^\]]{1,120})\]\((https?:\/\/[^)\s]+|\/[^)\s]+)\)(?:[:\s\-–—]+([^\n]{0,180}))?/g)) {
        const title = m[1].trim()
        const resolved = pageUrl(m[2], res.url || origin)
        const desc = (m[3] ?? '').trim()
        if (!resolved || seen.has(resolved)) continue
        try {
          if (!isSameSiteHost(new URL(resolved).hostname, seedHost)) continue
        } catch { continue }
        seen.add(resolved)
        const ev = scoreSource(task.query, title, desc, `${title} ${desc}`, resolved)
        const uScore = scoreUrl(task.query, resolved, conceptActs)
        if (ev || uScore > 0) {
          matched.push({
            url: resolved,
            linkDesc: `${title}${desc ? ` | ${desc}` : ''}`.slice(0, 130),
            source: ev ? { ...ev, url: srcUrl } : { score: Math.round(12 + uScore * 4), text: title || resolved, url: srcUrl },
          })
        } else if (shallowFallback.length < 10) {
          shallowFallback.push({
            url: resolved,
            linkDesc: title.slice(0, 120),
            source: { score: 10, text: title || resolved, url: srcUrl },
          })
        }
      }
      continue
    }

    if (kind === 'mkdocs' || kind === 'json' || kind === 'sphinx') {
      let entries = []
      try {
        if (kind === 'sphinx') {
          const m = res.text.match(/Search\.setIndex\((\{[\s\S]*\})\)/)
          if (m) {
            const idx = JSON.parse(m[1])
            const docnames = idx.docnames ?? []
            const titles = idx.titles ?? []
            entries = docnames.map((dn, i) => ({
              href: `${dn}.html`,
              title: String(titles[i] ?? dn),
              text: '',
            }))
          }
        } else {
          const parsedJson = JSON.parse(res.text)
          const rawArr = Array.isArray(parsedJson) ? parsedJson : (parsedJson?.docs ?? parsedJson?.items ?? parsedJson?.pages ?? [])
          if (Array.isArray(rawArr)) {
            entries = rawArr.map(it => ({
              href: it?.location ?? it?.permalink ?? it?.url ?? it?.href ?? '',
              title: String(it?.title ?? ''),
              text: String(it?.text ?? it?.summary ?? it?.content ?? '').slice(0, 240),
            }))
          }
        }
      } catch {
        entries = []
      }
      const seenIdx = new Set()
      for (const item of entries.slice(0, 800)) {
        if (!item.href) continue
        const resolved = pageUrl(item.href.split('#')[0], res.url || srcUrl)
        if (!resolved || seenIdx.has(resolved)) continue
        seenIdx.add(resolved)
        const ev = scoreSource(task.query, item.title, item.text, `${item.title} ${item.text}`, resolved)
        const uScore = scoreUrl(task.query, resolved, conceptActs)
        if (ev || uScore > 0) {
          matched.push({
            url: resolved,
            linkDesc: `${item.title} | ${item.text}`.slice(0, 130),
            source: ev ? { ...ev, url: srcUrl } : { score: Math.round(12 + uScore * 4), text: item.title || resolved, url: srcUrl },
          })
        }
      }
    }
  }

  matched.sort((a, b) => (b.source?.score ?? 0) - (a.source?.score ?? 0))
  return { matched: matched.slice(0, 25), shallowFallback }
}

export function reducedHostLimit(current) {
  return Math.max(2, Math.floor(current / 2))
}

export async function fetchPage(url, signal, timeoutMs, credentials = 'omit', retries = 2, allowance = null, onRateLimit = null, scoped = false) {
  const startedAt = Date.now()
  const maxTotalMs = Math.max(1, timeoutMs)
  for (let attempt = 0; attempt <= retries; attempt++) {
    const remaining = maxTotalMs - (Date.now() - startedAt)
    if (signal.aborted || remaining <= 0) return null
    try {
      const response = await fetch(url, {
        credentials,
        ...(scoped ? { redirect: 'manual', cache: 'no-store' } : {}),
        headers: { Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' },
        referrerPolicy: credentials === 'include' ? 'same-origin' : 'no-referrer',
        signal: AbortSignal.any([signal, AbortSignal.timeout(remaining)]),
      })
      if (scoped && response.type === 'opaqueredirect') return {redirect:true}
      const address = pageUrl(response.url)
      const ct = response.headers.get('content-type') ?? ''
      const cd = response.headers.get('content-disposition') ?? ''
      const isCfChallenge = /^challenge$/i.test(response.headers.get('cf-mitigated') ?? '')
      const authPathRe = /\/(?:login|signin|sign-in|sso|oauth|auth)(?:\/|$)/i
      const authRedirect = response.redirected && authPathRe.test(response.url) && !authPathRe.test(url)
      if (isCfChallenge || response.status === 401 || response.status === 403 || authRedirect) {
        await response.body?.cancel()
        return { blockedOrAuth: true, challenge: isCfChallenge }
      }
      const deadRedirectRe = /\/(?:launch|external_tools)(?:\/|$)/i
      if (response.redirected && deadRedirectRe.test(response.url) && !deadRedirectRe.test(url)) {
        await response.body?.cancel()
        return null
      }
      if (response.status === 429) onRateLimit?.(response.headers.get('retry-after'))
      if ((response.status === 429 || response.status >= 500) && attempt < retries) {
        await response.body?.cancel()
        const delayMs = Math.min(400 * (attempt + 1), maxTotalMs - (Date.now() - startedAt) - 300)
        if (delayMs > 50) {
          await new Promise(r => setTimeout(r, delayMs))
          continue
        }
        return null
      }
      if (!address || !response.ok) {
        await response.body?.cancel()
        return null
      }
      if (!/^(?:text\/html|application\/xhtml\+xml)(?:;|$)/i.test(ct)) {
        await response.body?.cancel()
        const fileLeaf = classifyResponseFileLeaf(ct, cd, address)
        return fileLeaf ? { address, fileLeaf } : null
      }
      const reader = response.body.getReader()
      const chunks = []
      let size = 0
      let truncated = false
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        if (allowance) {
          const consumed = Math.min(allowance.left, value.byteLength)
          allowance.left -= consumed
          allowance.used += consumed
          if (consumed < value.byteLength) {
            chunks.push(value.subarray(0, Math.min(consumed, maxBody - size)))
            truncated = true
            await reader.cancel()
            break
          }
        }
        if (size + value.byteLength > maxBody) {
          const keep = maxBody - size
          if (keep > 0) chunks.push(value.subarray(0, keep))
          truncated = true
          await reader.cancel()
          break
        }
        chunks.push(value)
        size += value.byteLength
      }
      const merged = new Uint8Array(chunks.reduce((acc, c) => acc + c.byteLength, 0))
      let offset = 0
      for (const c of chunks) {
        merged.set(c, offset)
        offset += c.byteLength
      }
      const html = decodeHtmlResponse(merged, ct)
      if (html.length < 30_000 && /Just a moment\.\.\.|Verify you are human|Checking your browser|Making sure you'?re not a bot|anubis_challenge/i.test(html.slice(0, 6144))) {
        return { blockedOrAuth: true, challenge: true }
      }
      const cc = response.headers.get('cache-control') ?? ''
      const xRobots = response.headers.get('x-robots-tag') ?? ''
      const isPrivateHeader = /\b(?:private|no-store)\b/i.test(cc) || /\bnoindex\b/i.test(xRobots)
      return { address, html, truncated, isPrivateHeader }
    } catch {
      const left = maxTotalMs - (Date.now() - startedAt)
      if (signal.aborted || attempt >= retries || left < 400) return null
      await new Promise(r => setTimeout(r, Math.min(250 * (attempt + 1), left - 250)))
    }
  }
  return null
}

async function discoverOpenSearch(openSearchUrl, query, baseOrigin, signal, remaining) {
  const res = await fetchText(openSearchUrl, signal, Math.min(4_000, remaining))
  if (!res?.text) return null
  const templateMatch = res.text.match(/<Url\b[^>]*type=["']text\/html["'][^>]*template=["']([^"']+)["']/iu) ??
    res.text.match(/<Url\b[^>]*template=["']([^"']+)["'][^>]*type=["']text\/html["']/iu)
  if (!templateMatch) return null
  const filled = templateMatch[1].replace(/\{searchTerms\??\}/giu, encodeURIComponent(query))
  const url = pageUrl(filled, openSearchUrl)
  if (!url) return null
  try {
    return new URL(url).origin === baseOrigin ? url : null
  } catch {
    return null
  }
}

function classifyResponseFileLeaf(contentType, contentDisposition, address) {
  const kind=documentKind(address,contentType,contentDisposition)
  if (kind) {
    const linkFormat=kind==='pdf'?'pdf':kind==='pptx'?'slides':'office'
    return {kind,linkCategory:'docs',linkFormat,skipFetch:true,isLeafResource:true}
  }
  const ct = contentType.toLowerCase()
  if (/^application\/pdf(?:;|$)/.test(ct)) {
    return { linkCategory: 'docs', linkFormat: 'pdf', skipFetch: true, isLeafResource: true }
  }
  if (/^application\/(?:vnd\.ms-powerpoint|vnd\.openxmlformats-officedocument\.presentationml)/.test(ct)) {
    return { linkCategory: 'docs', linkFormat: 'slides', skipFetch: true, isLeafResource: true }
  }
  if (/^application\/(?:msword|vnd\.ms-excel|vnd\.openxmlformats-officedocument\.(?:wordprocessingml|spreadsheetml))/.test(ct)) {
    return { linkCategory: 'docs', linkFormat: 'office', skipFetch: true, isLeafResource: true }
  }
  if (
    /^application\/(?:octet-stream|zip|x-zip-compressed|x-gzip|gzip|x-tar|x-apple-diskimage|vnd\.android\.package-archive|x-msdownload)(?:;|$)/.test(ct) ||
    /\battachment\b/i.test(contentDisposition)
  ) {
    return { linkCategory: 'downloads', linkFormat: 'archive', skipFetch: true, isLeafResource: true }
  }
  return null
}


function recordPage(task, original, response, observePage, signal, deadline, pageSnippets, onSeedParsed = null) {
  if (!response || response.blockedOrAuth) {
    if (response?.blockedOrAuth && original.depth === 0) task.isPrivatePage = true
    original.state = 'skipped'
    return null
  }

  const page = addPage(task, response.address, original.depth, original.source, original.parent)
  if (page !== original) {
    original.alias = page.url
    original.state = 'done'
  }
  if (response.fileLeaf) {
    page.linkCategory = response.fileLeaf.linkCategory
    page.linkFormat = response.fileLeaf.linkFormat
    page.skipFetch = true
    page.isLeafResource = true
    page.state = 'done'
    return null
  }
  if (page.state === 'done') return null
  page.state = 'done'
  const parsed = response.parsed ?? parsePage(response.html, page.url, task.label ?? task.query)
  if (page.depth > 0) {
    const qStr = task.label ?? task.query ?? ''
    const skipSoft404 = parsed.isSoft404 && !/\b404\b|not\s+found|不存在/i.test(qStr)
    const skipSoftLogin = parsed.isSoftLogin && !AUTH_LINK_QUERY_RE.test(qStr)
    if (skipSoft404 || skipSoftLogin) {
      page.state = 'skipped'
      page.content = null
      return null
    }
  }
  if (page.depth === 0) {
    if (parsed.siteSignals) {
      task.siteSignals = parsed.siteSignals
      onSeedParsed?.()
    }
    if (parsed.isJsShell) task.seedIsJsShell = true
  }
  page.pageTitle = (parsed.titles.find(Boolean) || parsed.headings.find(Boolean) || '').slice(0, 160)
  page.content = scoreContent(
    task.query, parsed.titles, parsed.paragraphs, parsed.headings, page.url, parsed.linkDensity,
  )
  if (task.stepMode || task.keepCleaned) {
    page.extractedTitle = parsed.titles.find(Boolean) || parsed.headings.find(Boolean) || ''
    page.extractedText = [
      ...parsed.titles,
      ...parsed.headings,
      ...parsed.paragraphs,
    ].filter(Boolean).join('\n').slice(0, 12_000)
  }
  if (pageSnippets && !page.source?.siteSearch) {
    const snippet = parsed.bestSnippet || [parsed.titles.join(' '), parsed.paragraphs.slice(0, 2).join(' ')].filter(Boolean).join(' — ').slice(0, 480)
    if (snippet) pageSnippets.set(page.url, snippet)
  }
  const newLinkDescs = []
  let sameSiteLinks = 0
  const fromSiteSearch = Boolean(page.source?.siteSearch)
  let pageHost = ''
  try {
    pageHost = new URL(page.url).hostname
  } catch {
    pageHost = ''
  }
  const effCw = task._effCrawlWeights ?? crawlWeights
  const suppressSiteSearch = Boolean(task._suppressSiteSearch)
  const siteSearchFactor = task._siteSearchFactor ?? (suppressSiteSearch ? (effCw.siteSearchActionDampen ?? 0.15) : 1)
  const keptUrls = new Set()
  const filteredLinks = new Map()
  const urlRewrite = new Map()
  for (const [url, evidence] of parsed.links) {
    const fromMain = parsed.mainLinks?.has(url) ?? false
    const linkMeta = parsed.linkTypes?.get(url) ?? null
    const linkDesc = parsed.linkDescs?.get(url) ?? ''
    const childBoost = Math.round(effCw.siteSearchChildBoost * siteSearchFactor)
    const boosted = fromSiteSearch && fromMain
      ? { score: Math.max(evidence?.score ?? 0, childBoost), text: evidence?.text ?? url, url: page.url }
      : evidence && { ...evidence, url: page.url }
    const bias = parsed.linkBias?.get(url) ?? 0
    const qStr = task.label ?? task.query
    // Known document leaves have no fetch operation. Preserve their source
    // evidence without granting permission to navigate to another site.
    if (!linkMeta?.skipFetch && !(task.allowCrossSite ?? false) && task.url) {
      try {
        const h = new URL(url).hostname
        const sh = new URL(task.url).hostname
        if (h && sh && !isSameSiteHost(h, sh)) continue
        if (isVendorMarketingHost(h, sh, qStr)) continue
        if (isForeignLocaleSubdomain(h, sh, qStr)) continue
        if (isForeignLocalePath(url, task.url, qStr)) continue
        if (isLegacyDocVersion(url, task.url, qStr)) continue
      } catch {}
    }
    if (!linkMeta?.skipFetch && isUnwantedAuthLink(url, qStr)) continue
    if (!linkMeta?.skipFetch && isWikiMetaNamespace(url, task.url, qStr)) continue
    if (!linkMeta?.skipFetch && isInfiniteCrawlTrap(url, page.url, task.url, qStr, task)) continue
    const target = addPage(task, url, page.depth + 1, boosted, page.url, bias, fromMain, linkMeta, linkDesc)
    const canonUrl = target.url
    if (canonUrl !== url) urlRewrite.set(url, canonUrl)
    keptUrls.add(canonUrl)
    if (!filteredLinks.has(canonUrl)) filteredLinks.set(canonUrl, evidence)
    if (target.url !== page.url) {
      target.observedParents ??= []
      if (target.observedParents.length < 8 && !target.observedParents.includes(page.url)) {
        target.observedParents.push(page.url)
      }
    }
    if (!isUtilityPath(canonUrl)) {
      try {
        if (isSameSiteHost(new URL(canonUrl).hostname, pageHost)) sameSiteLinks++
      } catch {}
    }
    if ((target.state === 'queued' || target.skipFetch) && target.semanticLinkScore == null) {
      if (linkDesc) newLinkDescs.push({ url: canonUrl, desc: linkDesc })
    }
  }
  if (observePage) {
    const mapUrl = u => urlRewrite.get(u) ?? u
    const filteredOccurrences = parsed.occurrences
      ? parsed.occurrences.map(([u, lbl, m]) => [mapUrl(u), lbl, m]).filter(([u]) => keptUrls.has(u))
      : undefined
    const filteredBlocks = parsed.blocks
      ? parsed.blocks.map(b => (b.targets?.length ? { ...b, targets: [...new Set(b.targets.map(mapUrl).filter(u => keptUrls.has(u)))] } : b))
      : undefined
    observePage(page, response.html, {
      ...parsed,
      links: filteredLinks,
      occurrences: filteredOccurrences,
      blocks: filteredBlocks,
    })
  }

  if (page.depth === 0) {
    if (parsed.noindex || response.isPrivateHeader) task.isPrivatePage = true
    const searchUrlScore = Math.max(4, Math.round(effCw.siteSearchUrlScore * siteSearchFactor))
    if (parsed.siteSearchUrls?.length && !task._disableSiteSearch) {
      task.siteSearchDetected = true
      for (const searchUrl of parsed.siteSearchUrls) {
        addPage(task, searchUrl, 1, { score: searchUrlScore, text: searchUrl, url: page.url, siteSearch: true }, page.url)
      }
    } else if (!task.stepMode && parsed.openSearchUrl && signal) {
      try {
        const origin = new URL(page.url).origin
        discoverOpenSearch(parsed.openSearchUrl, task.label ?? task.query, origin, signal, Math.max(1, deadline - Date.now()))
          .then(searchUrl => {
            if (searchUrl) {
              task.siteSearchDetected = true
              addPage(task, searchUrl, 1, { score: searchUrlScore, text: searchUrl, url: page.url, siteSearch: true }, page.url)
            }
          })
          .catch(() => {})
      } catch {
        // Ignore malformed URL.
      }
    }
  }
  return {
    depth: page.depth,
    newLinkDescs,
    sameSiteLinks,
    feedUrls: parsed.feedUrls ?? [],
    docsIndexUrls: parsed.docsIndexUrls ?? [],
    links: parsed.links,
  }
}

async function fetchPageGuarded(url, signal, timeoutMs, credentials = 'omit', retries = 2, allowance = null, onRateLimit = null, { redirects = null, seedOrigin = '', seedHost = '', allowCrossSite = false } = {}) {
  const startedAt = Date.now()
  const maxTotalMs = Math.max(1, timeoutMs)
  const checkAllowedFinal = res => {
    if (!res || res.blockedOrAuth || !res.address) return res
    if (!allowCrossSite && seedHost) {
      try {
        if (!isSameSiteHost(new URL(res.address).hostname, seedHost)) return null
      } catch {
        return null
      }
    }
    return res
  }
  // Enforce hop-by-hop origin verification whenever credentials='include' so a same-origin
  // 301/302/307/308 redirect can NEVER silently send cookies to a different origin or expand
  // search scope into an unrelated authenticated site.
  if (credentials === 'include' && redirects) {
    let curUrl = url
    const visited = new Set([curUrl])
    const authPathRe = /\/(?:login|signin|sign-in|sso|oauth|auth)(?:\/|$)/i
    const deadRedirectRe = /\/(?:launch|external_tools)(?:\/|$)/i
    for (let hop = 0; hop <= 5; hop++) {
      const rem = maxTotalMs - (Date.now() - startedAt)
      if (signal.aborted || rem <= 0) return null
      const res = await redirects.request(curUrl, () =>
        fetchPage(curUrl, signal, rem, 'include', retries, allowance, onRateLimit, true))
      if (!res?.redirect) return checkAllowedFinal(res)
      if (!res.location) return null
      const nextUrl = pageUrl(res.location, curUrl)
      if (!nextUrl || visited.has(nextUrl)) return null
      visited.add(nextUrl)
      if (authPathRe.test(nextUrl) && !authPathRe.test(curUrl)) return { blockedOrAuth: true, challenge: false }
      if (deadRedirectRe.test(nextUrl) && !deadRedirectRe.test(curUrl)) return null
      let nextOrigin = '', nextHost = '', curOrigin = ''
      try {
        const nu = new URL(nextUrl)
        nextOrigin = nu.origin
        nextHost = nu.hostname
        curOrigin = new URL(curUrl).origin
      } catch {
        return null
      }
      if (nextOrigin === curOrigin && (!seedOrigin || nextOrigin === seedOrigin)) {
        curUrl = nextUrl
        continue
      }
      // Cross-origin redirect: NEVER send credentials. Drop completely if cross-site is disallowed.
      if (!allowCrossSite && seedHost && !isSameSiteHost(nextHost, seedHost)) return null
      const remAfter = maxTotalMs - (Date.now() - startedAt)
      if (signal.aborted || remAfter <= 0) return null
      return checkAllowedFinal(await fetchPage(nextUrl, signal, remAfter, 'omit', retries, allowance, onRateLimit, false))
    }
    return null
  }
  return checkAllowedFinal(await fetchPage(url, signal, maxTotalMs, credentials, retries, allowance, onRateLimit, false))
}

export async function readPageContent(rawUrl, {
  includeCredentials = true,
  timeoutMs = 6_000,
  query = '',
  signal = new AbortController().signal,
} = {}) {
  const url = pageUrl(rawUrl)
  if (!url) return { ok: false, error: 'Invalid http/https URL' }
  let origin = '', host = ''
  try {
    const u = new URL(url)
    origin = u.origin
    host = u.hostname
  } catch {}
  const canGuard = includeCredentials && origin && typeof chrome !== 'undefined' && typeof chrome.runtime?.connect === 'function'
  const redirects = canGuard ? await openRedirects(origin, signal).catch(() => null) : null
  let response
  try {
    response = await fetchPageGuarded(
      url, signal, timeoutMs, includeCredentials ? 'include' : 'omit', 2, null, null,
      { redirects, seedOrigin: origin, seedHost: host, allowCrossSite: false },
    )
  } finally {
    redirects?.close()
  }
  if (!response) return { ok: false, blocked: false, url, error: 'Failed to fetch HTML page or non-HTML content' }
  if (response.blockedOrAuth) return { ok: false, blocked: true, url, error: 'Blocked or requires login/auth' }

  const parsed = parsePage(response.html, response.address, query)
  const links = []
  for (const [linkUrl, ev] of parsed.links) {
    const meta = parsed.linkTypes?.get(linkUrl) ?? classifyLinkResource(linkUrl)
    links.push({
      url: linkUrl,
      label: ev?.text || '',
      inMain: parsed.mainLinks?.has(linkUrl) ?? false,
      linkCategory: meta.linkCategory,
      linkFormat: meta.linkFormat,
    })
    if (links.length >= 40) break
  }
  return {
    ok: true,
    url: response.address,
    titles: parsed.titles.map(t => t.replace(/\s+/g, ' ').trim()).filter(Boolean),
    headings: parsed.headings,
    bestSnippet: parsed.bestSnippet,
    paragraphs: parsed.paragraphs,
    links,
  }
}

function pathPrefix(address) {
  try {
    const parts = new URL(address).pathname.split('/').filter(Boolean)
    return parts.length ? `/${parts.slice(0, 2).join('/')}` : '/'
  } catch {
    return '/'
  }
}

const urlBoostCache = new WeakMap()

function getUrlBoostEntry(task, page, seedHost, queryIntent, cw = crawlWeights) {
  const conceptsLen = task.querySignals?.conceptActivations?.length ?? 0
  const cached = urlBoostCache.get(page)
  if (cached && cached.query === task.query && cached.cwRef === cw && cached.conceptsLen === conceptsLen) {
    return cached
  }
  const { exact: urlExact, cov: urlCov, crossLingualCov } = urlCoverage(
    task.query, page.url, task.querySignals?.conceptActivations ?? null,
  )
  const urlShape = analyzeUrlShape(page.url, seedHost)
  const boost =
    (urlExact ? cw.urlExactBoost : 0) +
    urlCov * cw.urlCovBoost +
    crossLingualCov * cw.urlCrossLingualBoost +
    urlShape.navScore * queryIntent.navIntent * cw.urlNavIntentBoost +
    urlShape.answerScore * queryIntent.answerIntent * cw.urlAnswerIntentBoost +
    (urlShape.isRoot && urlShape.isSubdomain ? queryIntent.navIntent * cw.urlSubdomainRootBoost : 0)
  const entry = {
    query: task.query,
    cwRef: cw,
    conceptsLen,
    boost,
    // Raw URL features for the residual crawl trees (same definitions as ml/collect_ml_features.mjs).
    urlExact: urlExact ? 1 : 0,
    urlCov,
    crossLingualCov,
    urlNavIntent: urlShape.navScore * queryIntent.navIntent,
    urlAnswerIntent: urlShape.answerScore * queryIntent.answerIntent,
    urlSubdomainRoot: (urlShape.isRoot && urlShape.isSubdomain ? 1 : 0) * queryIntent.navIntent,
  }
  urlBoostCache.set(page, entry)
  return entry
}

function getPageUrlPriorityBoost(task, page, seedHost, queryIntent, cw = crawlWeights) {
  return getUrlBoostEntry(task, page, seedHost, queryIntent, cw).boost
}

// Feature order must match CRAWL_FEATURE_NAMES in ml/train_ml_weights.py (index 16 = actionInteractiveBoost, unused).
function crawlTreeFeatureVector(page, entry, parentScore, sourceScore, pageHost, seedHost) {
  const sem = page.semanticLinkScore ?? 0
  const x = new Array(17).fill(0)
  x[0] = sem
  x[1] = sem > 0 ? Math.pow(Math.max(0, (sem - 0.75) / 0.25), 2) : 0
  x[2] = sourceScore
  x[3] = Math.log1p(Math.max(0, sourceScore)) / Math.log1p(50)
  x[4] = Math.max(0, (page.inMainHits ?? 0) - 1)
  x[5] = parentScore
  const same = pageHost && seedHost ? isSameSiteHost(pageHost, seedHost) : false
  x[6] = same ? 1 : 0
  x[7] = same ? 0 : 1
  x[8] = page.depth
  x[9] = isUtilityPath(page.url) ? 1 : 0
  x[10] = entry.urlExact
  x[11] = entry.urlCov
  x[12] = entry.crossLingualCov
  x[13] = entry.urlNavIntent
  x[14] = entry.urlAnswerIntent
  x[15] = entry.urlSubdomainRoot
  return x
}

export function pagePriority(
  task, page, seedHost, prefixCounts,
  queryIntent = classifyQueryIntent(task.query, task.querySignals, task.siteSignals ?? null),
  cw = task._effCrawlWeights ?? crawlWeights,
) {
  const sourceScore = page.source?.score ?? 0
  const bias = page.crawlBias ?? 0
  const parentScore = page.parent ? (task.pages[page.parent]?.content?.score ?? 0) : 0
  const { exact: urlExact, cov: urlCov, crossLingualCov } = urlCoverage(
    task.query, page.url, task.querySignals?.conceptActivations ?? null,
  )
  const queryWantsPrivacy = PRIVACY_LEGAL_QUERY_RE.test(task.query)
  const queryWantsSocial = SOCIAL_QUERY_RE.test(task.query)
  let pagePath = ''
  let pageHost = ''
  try {
    const parsedPage = new URL(page.url)
    pageHost = parsedPage.hostname
    pagePath = parsedPage.pathname
  } catch {}
  const isPrivacyTrap = !queryWantsPrivacy && PRIVACY_LEGAL_PATH_RE.test(pagePath)
  const interactiveMode = normalizeTargetTypes(task.targetTypes).includes('interactive') ||
    queryIntent.actionIntent >= (QUERY_PROBE_META.thresholds?.actionSuppressSiteSearch ?? 0.55)
  const utilityMatched = urlExact || urlCov > 0 || crossLingualCov > 0 || sourceScore >= 8 ||
    (page.semanticLinkScore ?? 0) >= 0.72 || (interactiveMode && !isPrivacyTrap)
  const lowValuePenalty = (!utilityMatched && isUtilityPath(page.url)) ? cw.lowValuePathPenalty : 0
  const actionBoost = (!isPrivacyTrap && isInteractiveUrl(page.url))
    ? queryIntent.actionIntent * (cw.actionInteractiveBoost ?? 24)
    : 0
  let hostBonus = 0
  if (pageHost) {
    const sameSeedSite = isSameSiteHost(pageHost, seedHost)
    const isExtSocialNoise = !sameSeedSite && !queryWantsSocial && EXTERNAL_SOCIAL_HOST_RE.test(pageHost)
    if (sameSeedSite) {
      hostBonus = cw.sameSiteBonus
    } else if (isExtSocialNoise) {
      hostBonus = cw.crossSitePenalty - (page.depth >= 2 ? 25 : 0)
    } else {
      let sameParentSite = false
      let sameParentOwner = false
      if (page.parent) {
        try {
          sameParentSite = isSameSiteHost(pageHost, new URL(page.parent).hostname)
          sameParentOwner = sameParentSite && sameExternalOwnerScope(page.url, page.parent)
        } catch {}
      }
      const citedFromMain = (page.inMainHits ?? 0) > 0 && page.depth <= 2
      const strongCrossMatch = urlExact || urlCov >= 0.35 || crossLingualCov >= 0.45 ||
        sourceScore >= 8 || (page.semanticLinkScore ?? 0) >= 0.74 ||
        (!isPrivacyTrap && queryIntent.actionIntent >= 0.55 && isInteractiveUrl(page.url))
      if (sameParentOwner && strongCrossMatch) {
        hostBonus = cw.sameSiteBonus * 0.55
      } else if (page.depth === 1 ? (citedFromMain || strongCrossMatch) : strongCrossMatch) {
        hostBonus = 0
      } else {
        hostBonus = cw.crossSitePenalty
      }
    }
  }
  const seenPrefix = prefixCounts.get(pathPrefix(page.url)) ?? 0
  const diversityPenalty = seenPrefix >= 2
    ? Math.min(cw.diversityMax, (seenPrefix - 1) * cw.diversityPerSeen)
    : 0
  const inDegreeBoost = Math.min(cw.inDegreeMax, Math.max(0, (page.inMainHits ?? 0) - 1) * cw.inDegreePerHit)
  const depthPenalty = page.depth * cw.depthDecay

  // Step-3 URL structure, query-intent, and cross-lingual concept priority boost (memoized per page+query+cw).
  const urlEntry = getUrlBoostEntry(task, page, seedHost, queryIntent, cw)
  const urlPriorityBoost = urlEntry.boost + actionBoost
  const crawlSourceLogBoost = (Math.log1p(Math.max(0, sourceScore)) / Math.log1p(50)) * cw.crawlSourceLog

  if (page.semanticLinkScore != null) {
    const semanticLinkPeak = page.semanticLinkScore > 0
      ? Math.pow(Math.max(0, (page.semanticLinkScore - 0.75) / 0.25), 2)
      : 0
    const treeAdjust = CRAWL_TREES_ENABLED
      ? crawlTreeCorrection(crawlTreeFeatureVector(page, urlEntry, parentScore, sourceScore, pageHost, seedHost))
      : 0
    return page.semanticLinkScore * cw.semanticLinkMultiplier +
      semanticLinkPeak * cw.semanticLinkPeak +
      sourceScore * cw.semanticSourceFactor + crawlSourceLogBoost + inDegreeBoost + urlPriorityBoost +
      parentScore * cw.parentScoreFactor + hostBonus - depthPenalty - lowValuePenalty - diversityPenalty +
      treeAdjust
  }
  return sourceScore + bias + crawlSourceLogBoost + inDegreeBoost + urlPriorityBoost +
    parentScore * cw.parentScoreFactor + hostBonus - depthPenalty - lowValuePenalty - diversityPenalty
}

function queuedPages(task, inFlight, seedHost, queryIntent, cw = task._effCrawlWeights ?? crawlWeights, includeSignals = false) {
  const prefixCounts = new Map()
  for (const page of Object.values(task.pages)) {
    if (page.state !== 'queued' || inFlight.has(page.url)) {
      const prefix = pathPrefix(page.url)
      prefixCounts.set(prefix, (prefixCounts.get(prefix) ?? 0) + 1)
    }
  }
  // Compute priorities once per queued page instead of O(N log N) inside sort comparators.
  const ranked = Object.values(task.pages)
    .filter(page => page.state === 'queued' && page.depth <= task.maxDepth && !inFlight.has(page.url))
    .map(page => ({ page, prio: pagePriority(task, page, seedHost, prefixCounts, queryIntent, cw) }))
    .sort((a, b) => b.prio - a.prio || a.page.depth - b.page.depth || a.page.url.localeCompare(b.page.url))

  if (ranked.length < 2 && !includeSignals) return ranked.map(entry => entry.page)
  const head = ranked.slice(0, 96)
  const graphUrls = new Set([task.url, ...head.map(({ page }) => page.url)])
  for (const url of graphUrls) {
    for (const parent of task.pages[url]?.observedParents ?? []) {
      if (graphUrls.size < 512 && task.pages[parent]) graphUrls.add(parent)
    }
  }
  const graph = graphSignals(task.pages, [...graphUrls].filter(url => task.pages[url]), task.url)
  const lexical = lexicalSignals(head, task.query, tokenize)
  const extraLexical = extraLexicalSignals(head, task.query)
  const scored = scoreFrontier(head.map(({ page, prio }, index) => ({
    page,
    signals: {
      baseline: Number.isFinite(prio) ? prio : 0,
      lexical: lexical[index],
      pageRank: 0,
      personalized: 0,
      citations: 0,
      proximity: 1 / (1 + Math.max(0, page.depth ?? 0)),
      ...graph.get(page.url),
      ...extraLexical[index],
    },
  })), task._frontierWeights)
  return [
    ...scored.map(({ page, signals }) => includeSignals ? { ...page, frontierSignals: signals } : page),
    ...ranked.slice(head.length).map(({ page }) => page),
  ]
}

export function getStepFrontier(task, { includeSignals = false } = {}) {
  const seedHost = new URL(task.url).hostname
  const intent = classifyQueryIntent(task.query, task.querySignals, task.siteSignals ?? null)
  return queuedPages(task, new Set(), seedHost, intent, undefined, includeSignals)
    .filter(page => !page.alias && !page.skipFetch)
}

function seedFallbackUrls(seedUrl) {
  const candidates = []
  try {
    const u = new URL(seedUrl)
    const rootUrl = pageUrl(`${u.origin}/`)
    const segs = u.pathname.split('/').filter(Boolean)
    if (segs.length >= 2) {
      const parentUrl = pageUrl(`${u.origin}/${segs.slice(0, -1).join('/')}/`)
      if (parentUrl && parentUrl !== seedUrl && parentUrl !== rootUrl) candidates.push(parentUrl)
    }
    if (rootUrl && rootUrl !== seedUrl) candidates.push(rootUrl)
  } catch {
    // Ignore malformed seed URL.
  }
  return candidates
}

export async function crawl(task, signal, update, {
  requestBudget = Infinity,
  byteBudget = Infinity,
  timeBudget = roundTime,
  fetchTimeoutMs = timeBudget <= 10_000 ? 4_500 : 6_000,
  includeCredentials = task.includeCredentials ?? true,
  seedHtml = null, renderedSeed = null,
  peerTabs = null,
  targetTypes = null,
  querySignals = null,
  scoreLinks,
  scorePages,
  observePage,
  neural = null,
  selectedUrls = null,
  stepMode = false,
  allowSiteSearch = false,
  allowCrossSite = task.allowCrossSite ?? false,
} = {}) {
  task.allowCrossSite = Boolean(allowCrossSite)
  if (targetTypes != null) task.targetTypes = normalizeTargetTypes(targetTypes)
  if (querySignals != null) task.querySignals = querySignals
  const deadline = Date.now() + timeBudget
  if ((byteBudget !== Infinity && !Number.isSafeInteger(byteBudget)) || byteBudget < 1 || (requestBudget !== Infinity && !Number.isSafeInteger(requestBudget)) || requestBudget < 1)
    throw Error('请求或正文预算非法')
  const allowance = {left: byteBudget, used: 0}
  const stopRequests = new AbortController()
  const networkSignal = neural ? AbortSignal.any([signal, stopRequests.signal]) : signal
  let autoStopped = false, completedEpoch = 0
  if (neural) {observePage = neural.observe;task.v3Fallback=false}
  else if(!task.neuralState) for (const p of Object.values(task.pages)) if (p.v3) p.v3 = null
  const lastAttempt = task.attempts + requestBudget
  const selectedUrlSet = Array.isArray(selectedUrls)
    ? new Set(selectedUrls.map(url => String(url ?? '').trim()).filter(Boolean))
    : null
  task.stepMode = Boolean(stepMode)
  task._disableSiteSearch = !allowSiteSearch
  let seedHost = ''
  let seedOrigin = ''
  let seedDepthSegs = 0
  try {
    const parsedSeed = new URL(task.url)
    seedHost = parsedSeed.hostname
    seedOrigin = parsedSeed.origin
    seedDepthSegs = parsedSeed.pathname.split('/').filter(Boolean).length
  } catch {
    seedHost = ''
  }
  task.status = 'running'
  await saveTask(task)
  update()
  let collectUntil = 0
  const inFlight = new Map()
  const perHost = new Map()
  const hostRateCap = new Map()
  const onHostRateLimit = host => {
    const cur = hostRateCap.get(host) ?? maxConcurrentPerHost
    hostRateCap.set(host, reducedHostLimit(cur))
  }
  const pageSnippets = scorePages ? new Map() : null
  let semanticLinksScored = 0
  let lastCheckpoint = Date.now()
  let seedFallbackTried = false
  const extraFallbacks = []
  const discoveryPromises = new Set()
  const probedSubdomains = new Set(seedOrigin ? [seedOrigin] : [])
  const subdomainDiscoveryRe = /^(?:docs|help|support|developer|dev|kb|wiki|guides|learn|resources)\./i

  function trackDiscovery(promise) {
    if (!promise) return
    const p = Promise.resolve(promise)
      .catch(() => {})
      .finally(() => { discoveryPromises.delete(p) })
    discoveryPromises.add(p)
  }

  function injectDiscoveredEntries(entries) {
    for (const entry of entries ?? []) {
      if (!entry?.url) continue
      const target = addPage(task, entry.url, 1, entry.source, task.url, 0, false, null, entry.linkDesc || '')
      if (entry.semanticLinkScore != null && (target.semanticLinkScore == null || entry.semanticLinkScore > target.semanticLinkScore)) {
        target.semanticLinkScore = entry.semanticLinkScore
      }
    }
  }

  // Inject same-site open browser tabs passed from extension callers as zero-cost pre-discovered seeds.
  if (Array.isArray(peerTabs) && peerTabs.length) {
    for (const tab of peerTabs.slice(0, 12)) {
      const tabUrl = pageUrl(tab?.url)
      if (!tabUrl || tabUrl === task.url) continue
      const title = String(tab?.title ?? '').trim()
      const ev = title ? scoreSource(task.query, title, title, title, tabUrl) : null
      addPage(
        task,
        tabUrl,
        1,
        ev ? { ...ev, url: task.url } : { score: 8, text: title || tabUrl, url: task.url },
        task.url,
        0,
        false,
        null,
        title.slice(0, 120),
      )
    }
  }

  async function maybeScoreLinks(info, isSeedOrSearch) {
    if (!scoreLinks || !info?.newLinkDescs?.length || signal.aborted) return
    const shouldScore = isSeedOrSearch ||
      (info.depth === 1 && semanticLinksScored < 400 && Date.now() < deadline - 1200)
    if (!shouldScore) return
    try {
      semanticLinksScored += info.newLinkDescs.length
      const scoresMap = await scoreLinks(info.newLinkDescs)
      if (scoresMap) {
        for (const [url, sim] of scoresMap) {
          const target = task.pages[url]
          if (target && (target.semanticLinkScore == null || sim > target.semanticLinkScore)) {
            target.semanticLinkScore = sim
          }
        }
      }
    } catch {
      // Semantic link scoring is best-effort; continue crawl on error.
    }
  }

  function applySeedFallback() {
    if (seedFallbackTried) return false
    seedFallbackTried = true
    let added = false
    for (const fallbackUrl of seedFallbackUrls(task.url)) {
      const before = Boolean(task.pages[fallbackUrl])
      addPage(task, fallbackUrl, 1, { score: 20, text: fallbackUrl, url: task.url }, task.url)
      if (!before) added = true
    }
    for (const entry of extraFallbacks) {
      const before = Boolean(task.pages[entry.url])
      addPage(task, entry.url, 1, entry.source, task.url, 0, false, null, entry.linkDesc || '')
      if (!before) added = true
    }
    return added
  }

  function checkSubdomainDiscovery(info) {
    if (stepMode || !info?.links || neural || requestBudget < 30 || task.attempts + 4 >= lastAttempt || probedSubdomains.size >= 3) return
    const subRe = /^(?:docs|help|support|developer|dev|kb|wiki|guides|learn|forum|community|discuss|bbs)\./i
    const skipExternalHostsRe = /(?:facebook\.com|twitter\.com|x\.com|linkedin\.com|instagram\.com|youtube\.com|tiktok\.com|wikipedia\.org|reddit\.com)$/i
    for (const [url, ev] of info.links.entries()) {
      if (probedSubdomains.size >= 3) break
      try {
        const u = new URL(url)
        if (probedSubdomains.has(u.origin) || skipExternalHostsRe.test(u.hostname)) continue
        const sameSite = isSameSiteHost(u.hostname, seedHost)
        const strongCitedExternal = !sameSite && info.depth === 0 && ((ev?.score ?? 0) >= 8 || urlCoverage(task.query, url).cov >= 0.5)
        if ((sameSite && subRe.test(u.hostname)) || strongCitedExternal) {
          probedSubdomains.add(u.origin)
          trackDiscovery(
            discoverFromSitemap(u.origin, task, signal, Math.max(1, deadline - Date.now()), {
              conceptActivations: task.querySignals?.conceptActivations ?? null,
            }).then(res => {
              injectDiscoveredEntries(res.matched)
            }),
          )
        }
      } catch {}
    }
  }

  // Probe seed origin's sitemap in parallel with initial crawl when budget allows.
  if (!neural && !stepMode && requestBudget >= 30 && task.attempts + 4 < lastAttempt && seedOrigin) {
    trackDiscovery(
      discoverFromSitemap(seedOrigin, task, signal, Math.max(1, deadline - Date.now()), {
        scoreLinks,
        conceptActivations: task.querySignals?.conceptActivations ?? null,
      }).then(res => {
        injectDiscoveredEntries(res.matched)
        for (const fb of res.shallowFallback) extraFallbacks.push(fb)
        if (seedFallbackTried) injectDiscoveredEntries(res.shallowFallback)
      }),
    )
  }

  const activeTypes = normalizeTargetTypes(task.targetTypes)
  const computeSiteSearchControl = (intent, cw) => {
    const interactiveMode = activeTypes.includes('interactive')
    const baseThresh = QUERY_PROBE_META.thresholds?.actionSuppressSiteSearch ?? 0.55
    const sSig = task.siteSignals
    const isDocsLikeSite = Boolean(sSig && (sSig.interactiveNavHits ?? 0) === 0)
    const isInteractiveSite = Boolean(
      sSig && ((sSig.hasSearchForm && (sSig.interactiveNavHits ?? 0) >= 2) ||
        ((sSig.navLinkTotal ?? 0) > 0 && (sSig.interactiveNavHits ?? 0) / sSig.navLinkTotal >= 0.25)),
    )
    const effThresh = isDocsLikeSite && !interactiveMode
      ? Math.min(0.85, baseThresh + 0.14)
      : isInteractiveSite
        ? Math.max(0.42, baseThresh - 0.06)
        : baseThresh
    const minFactor = cw.siteSearchActionDampen ?? 0.15
    if (interactiveMode || intent.actionIntent >= effThresh) {
      return { suppress: true, factor: minFactor }
    }
    const rampStart = effThresh - 0.12
    if (intent.actionIntent > rampStart) {
      const t = Math.min(1, Math.max(0, (intent.actionIntent - rampStart) / 0.12))
      return { suppress: false, factor: 1 - t * (1 - minFactor) }
    }
    return { suppress: false, factor: 1 }
  }

  let queryIntent = null
  let effCrawlWeights = crawlWeights
  const refreshCrawlRouting = () => {
    queryIntent = classifyQueryIntent(task.query, task.querySignals, task.siteSignals ?? null)
    effCrawlWeights = resolveModulatedWeights(crawlWeights, crawlModulation, extractModulationGates(queryIntent))
    const ctrl = computeSiteSearchControl(queryIntent, effCrawlWeights)
    task._suppressSiteSearch = ctrl.suppress
    task._siteSearchFactor = ctrl.factor
    task._effCrawlWeights = effCrawlWeights
  }
  refreshCrawlRouting()

  function handleSeedParsed(seedInfo) {
    if (stepMode) return
    if (!seedInfo || seedInfo.sameSiteLinks < 3 || seedDepthSegs >= 2) {
      applySeedFallback()
    }
    checkSubdomainDiscovery(seedInfo)
    if (neural || requestBudget < 30 || task.attempts + 4 >= lastAttempt || !seedOrigin) return
    const rem = Math.max(1, deadline - Date.now())
    if (seedInfo?.feedUrls?.length) {
      trackDiscovery(
        discoverFromFeeds(seedInfo.feedUrls, task, signal, rem).then(res => {
          injectDiscoveredEntries(res.matched)
          for (const fb of res.shallowFallback) extraFallbacks.push(fb)
          if (seedFallbackTried) injectDiscoveredEntries(res.shallowFallback)
        }),
      )
    }
    const docsOrSparse = Boolean(
      seedInfo?.docsIndexUrls?.length ||
      subdomainDiscoveryRe.test(seedHost) ||
      /\/(?:docs|documentation|help|kb|wiki|guide)/i.test(task.url) ||
      (seedInfo?.sameSiteLinks ?? 0) < 15 ||
      (queryIntent?.docsHint ?? 0) >= 0.6,
    )
    if (docsOrSparse || seedInfo?.docsIndexUrls?.length) {
      trackDiscovery(
        discoverFromLlmsAndDocsIndex(seedOrigin, seedInfo?.docsIndexUrls, docsOrSparse, seedHost, task, signal, rem)
          .then(res => {
            injectDiscoveredEntries(res.matched)
            for (const fb of res.shallowFallback) extraFallbacks.push(fb)
            if (seedFallbackTried) injectDiscoveredEntries(res.shallowFallback)
          }),
      )
    }
  }

  const canGuardRedirects = includeCredentials && seedOrigin &&
    typeof chrome !== 'undefined' && typeof chrome.runtime?.connect === 'function'
  const redirects = canGuardRedirects ? await openRedirects(seedOrigin, networkSignal).catch(() => null) : null
  try {
  // Step 0: If caller injected live rendered DOM from the active tab, consume it immediately at 0ms.
  const initialSeedPage = task.pages[task.url]
  if (seedHtml && initialSeedPage?.state === 'queued') {
    const seedInfo = recordPage(task, initialSeedPage, { address: task.url, html: seedHtml }, observePage, signal, deadline, pageSnippets, refreshCrawlRouting)
    handleSeedParsed(seedInfo)
    await maybeScoreLinks(seedInfo, true)
  }

  const completedQueue = []
  async function drainCompleted() {
    let drained = 0
    while (completedQueue.length) {
      const { page, response, host } = completedQueue.shift()
      inFlight.delete(page.url)
      const active = perHost.get(host)
      if (active === 1) perHost.delete(host)
      else if (active > 1) perHost.set(host, active - 1)
      drained++
      if ((!signal.aborted || response) && page.state !== 'done' && (response || allowance.left)) {
        if (renderedSeed && page.depth === 0 && response?.html && !response.blockedOrAuth && !response.fileLeaf && response.address === task.url) {
          const parse = html => parsePage(html, response.address, task.label ?? task.query)
          const initial = response.parsed = parse(response.html)
          if (initial.isJsShell && Date.now() < deadline) {
            let timer
            try {
              const html = await Promise.race([renderedSeed(response.address),
                new Promise(resolve => { timer=setTimeout(resolve, Math.min(350, deadline-Date.now())) })])
              if (html) {
                const live = parse(html)
                if ([...initial.links.keys()].every(u => live.links.has(u)) &&
                    (live.links.size > initial.links.size || live.paragraphs.length > initial.paragraphs.length)) {
                  response.html = html
                  response.parsed = live
                }
              }
            } catch { /* keep the static graph */ } finally { clearTimeout(timer) }
          }
        }
        const info = recordPage(task, page, response, observePage, signal, deadline, pageSnippets, refreshCrawlRouting)
        if (page.depth === 0) {
          handleSeedParsed(info)
        } else {
          checkSubdomainDiscovery(info)
        }
        await maybeScoreLinks(info, Boolean(info && (info.depth === 0 || page.source?.siteSearch)))
      }
    }
    return drained
  }

  let consecutiveNeuralCancels = 0
  while (true) {
    if (completedQueue.length) await drainCompleted()
    if ((!inFlight.size || Date.now() >= collectUntil) && allowance.left > 0 && !signal.aborted && Date.now() < deadline && task.attempts < lastAttempt && inFlight.size < maxConcurrent) {
      const pending = queuedPages(task, inFlight, seedHost, queryIntent, effCrawlWeights)
        .filter(page => !selectedUrlSet || selectedUrlSet.has(page.url))
      let queue = selectedUrlSet ? pending : diversifyFrontier(pending)
      let expandNow = false
      let fastLaneUrl = null
      if (neural) {
        const epoch = completedEpoch
        const live = () => !signal.aborted && Date.now()<deadline && allowance.left>0
        const allowCancel = consecutiveNeuralCancels < 1 && Date.now() < deadline - 600
        const valid = () => live() && (!allowCancel || epoch === completedEpoch)
        const desiredPerHost = neural.currentMaxPerHost ? neural.currentMaxPerHost() : (neural.maxPerHost ?? 2)
        const basePerHost = Math.min(maxConcurrentPerHost, desiredPerHost)
        const available = new Map(pending.map(p => {
          const h = new URL(p.url).hostname
          const limit = Math.min(basePerHost, hostRateCap.get(h) ?? basePerHost)
          return [p.url, limit - (perHost.get(h) ?? 0)]
        }).filter(([, n]) => n > 0))
        try {
          const result = await neural.round(available,task.attempts,inFlight.size,Math.max(1,deadline-Date.now()),valid,4,rows=>{
            if(!valid())return
            for(const row of rows){
              const p=task.pages[row.url]
              if(p?.state==='done')p.v3={...row,report:false,confidence:null}
            }
            update()
          })
          if (!live()) {
            stopRequests.abort(); break
          }
          if (!valid()) {
            queue = []
            consecutiveNeuralCancels++
            if (completedQueue.length) await drainCompleted()
            if (inFlight.size > 0) collectUntil = Math.max(collectUntil, Date.now() + 45)
            continue
          } else if (result) {
            consecutiveNeuralCancels = 0
            if (result.extras) collectUntil = Date.now()+120
            if (result.probeEvents?.length) task.conflictProbes = result.probeEvents
            expandNow = result.widen
            fastLaneUrl = result.fastLane ?? null
            const lookup = new Map(pending.map(p=>[p.url,p]))
            queue = result.picks.map(u=>lookup.get(u)).filter(Boolean)
            if (fastLaneUrl) {
              const idx = queue.findIndex(p => p.url === fastLaneUrl)
              if (idx > 0) queue.unshift(...queue.splice(idx, 1))
            }
            for (const [i,row] of result.ranked.entries()) {
              const page = task.pages[row.url]
              if (page?.state==='done') page.v3 = {...row,report:!i&&result.highlighted,confidence:i?null:result.probability}
            }
            task.neuralState??=neural.snapshot?.(inFlight.keys())
            update()
            if (result.stop) { autoStopped=true; stopRequests.abort(); break }
          }
        } catch (err) {
          task.v3Fallback = true
          task.v3Error = String(err?.message ?? err)
          console.warn('Turn the Page neural.round failed, falling back:', err)
          neural?.invalidate?.()
          neural?.close?.().catch(()=>{})
          delete task.neuralState
          for (const p of Object.values(task.pages)) if (p.v3) p.v3 = null
          neural = observePage = null
        }
      }
      const drainedAfterRound = completedQueue.length ? await drainCompleted() : 0
      for (const page of queue) {
        if (page.state !== 'queued' || inFlight.has(page.url)) continue
        const effectiveMax = fastLaneUrl && page.url === fastLaneUrl ? maxConcurrent + 1 : maxConcurrent
        if (inFlight.size >= effectiveMax ||
            task.attempts >= lastAttempt || (task.attempts > 0 && Date.now() >= deadline)) break
        const host = new URL(page.url).hostname
        const active = perHost.get(host) ?? 0
        const hostLimit = Math.min(maxConcurrentPerHost, hostRateCap.get(host) ?? maxConcurrentPerHost)
        if (active >= hostLimit) continue
        perHost.set(host, active + 1)
        task.attempts++
        const creds = includeCredentials && seedOrigin && new URL(page.url).origin === seedOrigin ? 'include' : 'omit'
        const dispatched = performance.now()
        inFlight.set(page.url, fetchPageGuarded(page.url, networkSignal, Math.min(fetchTimeoutMs, Math.max(1, deadline - Date.now())), creds, 2, allowance, () => onHostRateLimit(host), { redirects, seedOrigin, seedHost, allowCrossSite: Boolean(task.allowCrossSite) })
          .then(response => {
            if (stepMode) {
              const samples = task.timing ??= []
              samples.push({kind: 'request', ms: performance.now() - dispatched,
                ok: Boolean(response && !response.blockedOrAuth)})
              if (samples.length > 64) samples.shift()
            }
            completedEpoch++
            neural?.timing(performance.now()-dispatched,page.url)
            const item = { page, response, host }
            completedQueue.push(item)
            return item
          }))
      }
      if ((drainedAfterRound || expandNow) && task.attempts < lastAttempt && inFlight.size < 4) continue
    }
    if (completedQueue.length) {
      await drainCompleted()
      if (Date.now() - lastCheckpoint >= checkpointInterval) {
        if(neural)task.neuralState=neural.snapshot?.(inFlight.keys())
        await saveTask(task)
        update()
        lastCheckpoint = Date.now()
      }
      continue
    }
    if (!inFlight.size) {
      if (allowance.left > 0 && discoveryPromises.size && !signal.aborted && task.attempts < lastAttempt && Date.now() < deadline - 250) {
        const waitMs = Math.min(1_800, Math.max(100, deadline - Date.now() - 200))
        await Promise.race([Promise.allSettled([...discoveryPromises]), new Promise(r => setTimeout(r, waitMs))])
        if (queuedPages(task, inFlight, seedHost, queryIntent, effCrawlWeights)
          .some(page => !selectedUrlSet || selectedUrlSet.has(page.url))) continue
      }
      break
    }

    const wait = collectUntil - Date.now()
    let timer
    const next = wait>0 ? await Promise.race([...inFlight.values(),
      new Promise(resolve=>{timer=setTimeout(resolve,wait)})]).finally(()=>clearTimeout(timer))
      : await Promise.race(inFlight.values())
    if (!next && !completedQueue.length) continue
    await drainCompleted()
    if (Date.now() - lastCheckpoint >= checkpointInterval) {
      if(neural)task.neuralState=neural.snapshot?.(inFlight.keys())
      await saveTask(task)
      update()
      lastCheckpoint = Date.now()
    }
  }
  if (completedQueue.length) await drainCompleted()

  if (scoreLinks && !signal.aborted && Date.now() < deadline) {
    try {
      const unscoredLeaves = Object.values(task.pages)
        .filter(p => !p.alias && !p.source?.siteSearch && p.semanticLinkScore == null && p.linkDesc && (p.skipFetch || (p.source?.score ?? 0) >= 6))
        .sort((a, b) => Number(Boolean(b.skipFetch)) - Number(Boolean(a.skipFetch)) || (b.source?.score ?? 0) - (a.source?.score ?? 0))
        .slice(0, 64)
        .map(p => ({ url: p.url, desc: p.linkDesc }))
      if (unscoredLeaves.length) {
        const leafSims = await scoreLinks(unscoredLeaves)
        if (leafSims) {
          for (const [url, sim] of leafSims) {
            const page = task.pages[url]
            if (page && (page.semanticLinkScore == null || sim > page.semanticLinkScore)) {
              page.semanticLinkScore = sim
            }
          }
        }
      }
    } catch {
      // Best-effort semantic scoring for deep leaf resources.
    }
  }

  if (scorePages && !signal.aborted && Date.now() < deadline && pageSnippets?.size) {
    try {
      const candidates = []
      const nonContent = []
      for (const page of Object.values(task.pages)) {
        if (page.alias || page.state !== 'done' || page.source?.siteSearch) continue
        const snippet = pageSnippets.get(page.url) || page.content?.text?.slice(0, 450)
        if (!snippet) continue
        if (page.content) candidates.push({ url: page.url, text: snippet, score: page.content.score ?? 0 })
        else nonContent.push({ url: page.url, text: snippet, score: page.source?.score ?? 0 })
      }
      candidates.sort((a, b) => b.score - a.score)
      nonContent.sort((a, b) => b.score - a.score)
      const batch = [...candidates.slice(0, 96), ...nonContent.slice(0, Math.max(0, 128 - Math.min(96, candidates.length)))].slice(0, 128)
      if (batch.length) {
        const pageSims = await scorePages(batch)
        for (const item of batch) {
          const sim = pageSims?.get(item.url)
          const page = task.pages[item.url]
          if (page && sim != null) {
            page.semanticContentScore = sim
            if (!page.content && sim >= 0.75) {
              page.content = { score: Math.round(sim * 55), text: item.text }
            }
          }
        }
      }
    } catch {
      // Semantic page scoring is best-effort.
    }
  }

  const pending = Object.values(task.pages).filter(page => page.state === 'queued')
  task.bodyBytes = (task.bodyBytes ?? 0) + allowance.used
  if (signal.aborted) task.status = signal.reason === 'permission' ? 'permission' :
    signal.reason === 'pause' ? 'paused' : signal.reason === 'cancel' ? 'cancelled' : 'stopped'
  else if (autoStopped) task.status = 'complete'
  else if (!allowance.left) task.status = 'byteBudget'
  else if (!pending.length) task.status = 'complete'
  else if (!pending.some(page => page.depth <= task.maxDepth)) task.status = 'depth'
  else if (stepMode) task.status = 'stepPaused'
  else task.status = task.attempts >= lastAttempt ? 'pageBudget' : 'timeBudget'
  if(neural)task.neuralState=neural.snapshot?.([...Object.values(task.pages)].filter(p=>p.state==="queued").map(p=>p.url))
  await saveTask(task)
  update()
  } finally {
    redirects?.close()
  }
}
