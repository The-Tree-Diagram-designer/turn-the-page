import { normalize, scoreSource, tokenize } from './ranking.mjs'
import { classifyLinkResource, isInteractiveUrl, isUtilityPath } from './resource-types.mjs'
import { linkStructureWeights } from './weights.mjs'

const blocks = 'p,li,td,dd,dt,blockquote,section,article,div,main,nav,footer,header,body'
const ignoredAssets = /\.(?:js|mjs|css|map|png|jpe?g|gif|webp|avif|svg|ico|woff2?|ttf|eot|mp[34]|webm|wav|ogg|m4a)$/iu
const trackingParams = /^(?:utm_[^=]+|fbclid|gclid|yclid|mc_cid|mc_eid|spm|_ga|ref_src|login_success|cc_order|cc_sort|pc_order|pc_sort|focus)$/iu
const archivePaths = /\/(?:tag|tags|category|categories|author|authors|page\/\d+)(?:\/|$)|[?&](?:page|paged|p)=\d+/iu
const socialSharePaths = /(?:facebook\.com\/sharer|twitter\.com\/intent|x\.com\/intent|linkedin\.com\/share|t\.me\/share|wa\.me\/)/iu
const boilerplate = 'nav,header,footer,aside,[role="navigation"],[role="banner"],[role="contentinfo"]'
const extraNoise = '[role="dialog"],[aria-modal="true"],[class*="cookie" i],[id*="cookie" i],[class*="consent" i],[id*="consent" i],[class*="breadcrumb" i],[aria-label*="breadcrumb" i],[class*="sidebar" i],[id*="sidebar" i],[id*="foot" i],[class*="share" i],[class*="pagination" i],[class*="pager" i]'
const uiNoiseLabels = /\((?:另開新頁|新窗口打开|opens? in (?:a )?new (?:window|tab)|external link)\)|(?:opens? in (?:a )?new (?:window|tab)|external link|skip to (?:main )?content|read more|learn more|click here)/giu
const genericHeadings = /^(?:menu|navigation|footer|header|sidebar|cookie|share|related|contents|table of contents|导航|目录|页脚|菜单|分享|相关推荐)$/iu
const pathNoiseSegs = /^(?:zh-cn|zh-tw|zh-hans|zh-hant|en-us|en-gb|de-de|fr-fr|ja-jp|ko-kr|es-es|ar-sa|ru-ru|index|default|pages|page|home|\d{5,})$/iu
const searchParamNames = /^(?:q|s|query|search|keyword|keywords|k|wd|term|terms|text|search_query)$/iu
const ignoredInputTypes = new Set(['hidden', 'submit', 'button', 'checkbox', 'radio', 'reset', 'image', 'file'])

export function isLowValuePath(address) {
  return isUtilityPath(address)
}

function isArchivePath(address) {
  try {
    const u = new URL(address)
    return archivePaths.test(u.pathname + u.search)
  } catch {
    return false
  }
}

export function urlStructureBias(address, queryYears) {
  try {
    if (socialSharePaths.test(address)) return linkStructureWeights.socialShare
    const u = new URL(address)
    let bias = isArchivePath(address) ? linkStructureWeights.archivePath : 0
    if ([...u.searchParams.keys()].length >= 3) bias += linkStructureWeights.manyQueryParams
    if (queryYears.length && queryYears.some(y => u.pathname.includes(y))) bias += linkStructureWeights.yearMatch
    return bias
  } catch {
    return 0
  }
}

function cleanLabelText(raw) {
  return raw.replace(uiNoiseLabels, ' ').replace(/\s+/g, ' ').trim()
}

function cleanPathDesc(address) {
  try {
    const u = new URL(address)
    const hostParts = u.hostname.toLowerCase().replace(/^www\d*\./, '').split('.').filter(Boolean)
    const genericSld = new Set(['co', 'com', 'org', 'net', 'gov', 'edu', 'ac', 'go', 'ne', 'or'])
    const brandIdx = hostParts.length >= 3 && genericSld.has(hostParts[hostParts.length - 2])
      ? hostParts.length - 3
      : hostParts.length - 2
    const hostTokens = []
    if (brandIdx >= 0 && hostParts[brandIdx] && !/^\d+$/.test(hostParts[brandIdx])) {
      hostTokens.push(hostParts[brandIdx])
    }
    if (brandIdx > 0) {
      for (const s of hostParts.slice(0, brandIdx)) {
        if (s && !hostTokens.includes(s)) hostTokens.push(s)
      }
    }
    const pathname = decodeURIComponent(u.pathname)
    const pathParts = pathname
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .replace(/\.(?:html?|aspx?|php|jsp)$/iu, '')
      .split('/')
      .filter(seg => seg && !pathNoiseSegs.test(seg))
      .join(' ')
      .replace(/[-_]+/g, ' ')
    const combined = [...hostTokens, pathParts]
      .filter(Boolean)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim()
    return combined.slice(0, 56)
  } catch {
    return ''
  }
}

export function isShallowNavPath(address) {
  try {
    const u = new URL(address)
    const segments = u.pathname.split('/').filter(Boolean)
    return [...u.searchParams.keys()].length <= 1 && segments.length >= 1 && segments.length <= 3
  } catch {
    return false
  }
}

export function pageUrl(value, base) {
  if (!value?.trim() || value.trim().startsWith('#')) return null
  try {
    const url = new URL(value, base)
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null
    if (/(?:\{\{|\}\}|%7b%7b|%7d%7d)/i.test(url.href)) return null
    url.hash = ''
    for (const key of [...url.searchParams.keys()]) {
      if (trackingParams.test(key)) url.searchParams.delete(key)
    }
    return url.href
  } catch {
    return null
  }
}

function sentenceAt(text, marker) {
  const index = text.indexOf(marker)
  if (index < 0) return ''
  const boundary = /[。！？!?；;\n]|\.(?=\s)/gu
  const before = [...text.slice(0, index).matchAll(boundary)].at(-1)
  const end = text.slice(index + marker.length).search(boundary)
  return text.slice(before ? before.index + 1 : 0,
    end < 0 ? undefined : index + marker.length + end).trim()
}

function extractSiteSearchUrls(root, base, query) {
  if (!query) return []
  const urls = new Set()
  let baseOrigin
  try {
    baseOrigin = new URL(base).origin
  } catch {
    return []
  }

  for (const form of root.querySelectorAll('form')) {
    const method = (form.getAttribute('method') ?? 'get').trim().toLowerCase()
    if (method && method !== 'get') continue

    const inputs = [...form.querySelectorAll('input[name]')]
    const isSearchForm = form.getAttribute('role')?.toLowerCase() === 'search' ||
      /search/iu.test(form.getAttribute('action') ?? '')
    const queryInput = inputs.find(el => el.getAttribute('type')?.toLowerCase() === 'search') ??
      inputs.find(el => !ignoredInputTypes.has((el.getAttribute('type') ?? 'text').toLowerCase()) &&
        searchParamNames.test(el.getAttribute('name') ?? '')) ??
      (isSearchForm
        ? inputs.find(el => !ignoredInputTypes.has((el.getAttribute('type') ?? 'text').toLowerCase()))
        : null)
    if (!queryInput) continue

    try {
      const target = new URL(form.getAttribute('action') || base, base)
      if (target.origin !== baseOrigin) continue
      for (const hidden of inputs) {
        if (hidden.getAttribute('type')?.toLowerCase() === 'hidden') {
          const name = hidden.getAttribute('name')
          if (name) target.searchParams.set(name, hidden.getAttribute('value') ?? '')
        }
      }
      target.searchParams.set(queryInput.getAttribute('name'), query)
      const normalized = pageUrl(target.href, base)
      if (normalized) urls.add(normalized)
      if (urls.size >= 2) break
    } catch {
      // Ignore malformed form action.
    }
  }
  return [...urls]
}

function extractRouteString(raw, allowBareRelative = false) {
  if (typeof raw !== 'string') return null
  const val = raw.trim()
  if (!val || val.length < 2 || val.length > 200) return null
  if (/[\s<>"'`${}]/.test(val)) return null
  if (/^(?:https?:\/\/|\/\/|\/|\.\.?\/)/iu.test(val)) return val
  if (allowBareRelative && /^[a-z0-9][a-z0-9\-_]*(?:\/[a-z0-9\-_.~%]+)+$/iu.test(val) && !/\.(?:js|mjs|css|png|jpe?g|svg|webp)$/iu.test(val)) {
    return `/${val}`
  }
  return null
}

const STRUCTURED_URL_KEYS = new Set(['url', 'mainEntityOfPage', '@id', 'href', 'permalink', 'route', 'canonicalUrl'])

function walkStructuredRoutes(node, add, depth = 0, allowBare = false) {
  if (!node || depth > 6) return
  if (Array.isArray(node)) {
    for (const item of node) walkStructuredRoutes(item, add, depth + 1, allowBare)
    return
  }
  if (typeof node !== 'object') return
  for (const key of STRUCTURED_URL_KEYS) {
    if (typeof node[key] === 'string') {
      const route = extractRouteString(node[key], allowBare && (key === 'permalink' || key === 'route'))
      if (route) add(route)
    }
  }
  for (const value of Object.values(node)) {
    if (value && typeof value === 'object') walkStructuredRoutes(value, add, depth + 1, allowBare)
  }
}

function detectDocsIndexUrls(root, base, html) {
  const candidates = []
  const seen = new Set()
  const push = (raw, kind) => {
    const resolved = pageUrl(raw, base)
    if (resolved && !seen.has(resolved)) {
      seen.add(resolved)
      candidates.push({ url: resolved, kind })
    }
  }
  const generator = (root.querySelector('meta[name="generator" i]')?.getAttribute('content') ?? '').toLowerCase()
  if (generator.includes('mkdocs') || /search\/search_index\.json/i.test(html)) {
    push('search/search_index.json', 'mkdocs')
    push('/search/search_index.json', 'mkdocs')
  }
  if (generator.includes('hugo') || root.querySelector('link[rel="alternate"][type="application/json" i][href]')) {
    const jsonHref = root.querySelector('link[rel="alternate"][type="application/json" i][href]')?.getAttribute('href')
    if (jsonHref) push(jsonHref, 'json')
    else if (generator.includes('hugo')) push('/index.json', 'json')
  }
  if (generator.includes('sphinx') || /searchindex\.js\b/i.test(html)) {
    push('searchindex.js', 'sphinx')
  }
  return candidates.slice(0, 2)
}

// Wiki.js stores the actual article, including navigation, in an inert slot.
// Do not expose arbitrary component blueprints or their metadata.
export function expandContentSlots(root) {
  for (const slot of root.querySelectorAll('template[slot="contents"]')) {
    if (slot.closest('[hidden],noscript,textarea,select')) continue
    for (const e of slot.content.querySelectorAll('base,meta,link,title,script,style,noscript,template,[hidden],input,textarea,[contenteditable]')) e.remove()
    slot.replaceWith(slot.content)
  }
}

export function parsePage(html, address, query) {
  const template = document.createElement('template')
  template.innerHTML = html
  const root = template.content
  expandContentSlots(root)
  const candidateBase = root.querySelector('base[href]')?.getAttribute('href')
  const base = pageUrl(candidateBase, address) ?? address
  const occurrences=[]
  const links = new Map()
  const linkBias = new Map()
  const linkDescs = new Map()
  const linkTypes = new Map()
  const mainLinks = new Set()
  const queryYears = [...String(query ?? '').matchAll(/\b(20\d{2})\b/g)].map(m => m[1])

  function add(value, computeEvidence = null, computeBias = null, fromMain = false, desc = '') {
    const url = pageUrl(value, base)
    if (!url || ignoredAssets.test(new URL(url).pathname)) return
    if (!linkTypes.has(url)) linkTypes.set(url, classifyLinkResource(url))
    const evidence = computeEvidence ? computeEvidence(url) : null
    const existing = links.get(url)
    if (!links.has(url) || (evidence?.score ?? 0) > (existing?.score ?? 0)) links.set(url, evidence)
    const baseBias = typeof computeBias === 'function' ? computeBias(url) : (computeBias ?? 0)
    const totalBias = baseBias + urlStructureBias(url, queryYears)
    if (!linkBias.has(url) || totalBias > linkBias.get(url)) linkBias.set(url, totalBias)
    if (desc && (!linkDescs.has(url) || desc.length > linkDescs.get(url).length)) {
      linkDescs.set(url, desc)
    }
    if (fromMain) mainLinks.add(url)
  }

  const siteSearchUrls = extractSiteSearchUrls(root, base, query)
  const openSearchHref = root.querySelector('link[rel~="search"][type="application/opensearchdescription+xml"][href]')
    ?.getAttribute('href')
  const openSearchUrl = openSearchHref ? pageUrl(openSearchHref, base) : null
  const feedUrls = []
  for (const linkEl of root.querySelectorAll('link[rel~="alternate"][href]')) {
    const type = (linkEl.getAttribute('type') ?? '').toLowerCase()
    if (/(?:rss|atom|xml)/i.test(type)) {
      const feed = pageUrl(linkEl.getAttribute('href'), base)
      if (feed && !feedUrls.includes(feed)) {
        feedUrls.push(feed)
        if (feedUrls.length >= 2) break
      }
    }
  }
  const docsIndexUrls = detectDocsIndexUrls(root, base, html)
  const refreshContent = root.querySelector('meta[http-equiv="refresh" i]')?.getAttribute('content') ?? ''
  const refreshTarget = refreshContent.match(/(?:^|[;\s])url\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s;>]+))/i)
  const refreshUrl = refreshTarget ? pageUrl(refreshTarget[1] || refreshTarget[2] || refreshTarget[3], base) : null
  if (refreshUrl) add(refreshUrl, u => ({ score: 16, text: u, url: u }), 12, true, refreshUrl)
  const externalScriptCount = root.querySelectorAll('script[src]').length
  const robotsMeta = (root.querySelector('meta[name="robots" i]')?.getAttribute('content') ?? '') + ' ' +
    (root.querySelector('meta[name="googlebot" i]')?.getAttribute('content') ?? '')
  const ghPrivateMeta = root.querySelector('meta[name="octolytics-dimension-repository_public" i]')?.getAttribute('content') ?? ''
  const noindex = /\bnoindex\b/i.test(robotsMeta) || /^false$/i.test(ghPrivateMeta.trim())

  for (const script of root.querySelectorAll('script[type="application/ld+json"]')) {
    if (script.textContent.length > 150_000) continue
    try {
      walkStructuredRoutes(JSON.parse(script.textContent), add, 0, false)
    } catch {
      // Ignore malformed JSON-LD.
    }
  }

  for (const script of root.querySelectorAll('script[id="__NEXT_DATA__"],script[id="__NUXT_DATA__"]')) {
    if (script.textContent.length > 180_000) continue
    try {
      walkStructuredRoutes(JSON.parse(script.textContent), add, 0, true)
    } catch {
      // Ignore non-JSON script contents.
    }
  }

  // Extract embedded SPA hydrated HTML bodies (e.g. Canvas ENV.WIKI_PAGE.body, ENV.ASSIGNMENT.description, Next.js RSC) safely without executing scripts.
  // Keep excluding generic plugin "description" to avoid pulling in LTI/plugin catalog metadata (e.g. Khan Academy/YouTube tools).
  const embeddedHtmlChunks = []
  const rscTextChunks = []
  const EMBEDDED_HTML_RE = /"(?:body|html|content|rendered_body|wiki_page_body)"\s*:\s*"((?:[^"\\]|\\.){20,120000})"/gu
  const LMS_ENTITY_DESC_RE = /"(?:ASSIGNMENT|QUIZ|DISCUSSION_TOPIC|ANNOUNCEMENT|SYLLABUS|SUBMISSION)"\s*:\s*\{[^{}]{0,600}?"description"\s*:\s*"((?:[^"\\]|\\.){20,120000})"/gu
  const RSC_PUSH_RE = /__next_f\.push\(\[\s*1\s*,\s*"((?:[^"\\]|\\.){24,180000})"\s*\]\)/gu
  for (const script of root.querySelectorAll('script:not([src])')) {
    const raw = script.textContent
    if (!raw || raw.length > 600_000) continue
    if (raw.includes('<') || raw.includes('\\u003c') || raw.includes('\\u003C')) {
      for (const re of [EMBEDDED_HTML_RE, LMS_ENTITY_DESC_RE]) {
        for (const m of raw.matchAll(re)) {
          if (!/(?:<[a-z]|\\u003[cC][a-z])/i.test(m[1])) continue
          try {
            const decoded = JSON.parse(`"${m[1]}"`)
            if (typeof decoded === 'string' && /<[a-z][^>]*>/i.test(decoded)) {
              embeddedHtmlChunks.push(decoded)
              if (embeddedHtmlChunks.length >= 24) break
            }
          } catch {}
        }
        if (embeddedHtmlChunks.length >= 24) break
      }
    }
    if (rscTextChunks.length < 40 && raw.includes('__next_f.push')) {
      for (const m of raw.matchAll(RSC_PUSH_RE)) {
        try {
          const payload = JSON.parse(`"${m[1]}"`)
          if (typeof payload !== 'string') continue
          for (const cm of payload.matchAll(/"children"\s*:\s*"((?:[^"\\]|\\.){12,2000})"/gu)) {
            try {
              const txt = JSON.parse(`"${cm[1]}"`).replace(/\s+/g, ' ').trim()
              if (txt.length >= 12 && /\s/.test(txt) && !/^[./_a-z0-9-]+$/i.test(txt)) {
                rscTextChunks.push(txt)
                if (rscTextChunks.length >= 40) break
              }
            } catch {}
          }
        } catch {}
        if (rscTextChunks.length >= 40) break
      }
    }
    if (embeddedHtmlChunks.length >= 24 && rscTextChunks.length >= 40) break
  }

  // Inline scripts and structured data can contain literal routes. Never execute them.
  // Restrict script-scraped routes to same-origin paths and defer adding them until after real <a> links.
  const JUNK_SCRIPT_URL_RE = /(?:\/api\/v\d+\/|%7b|%7d|\{|\}|\/lti\/|ie-is-not-supported|\/page_views\/|\/images\/thumbnails\/|\/external_tools\/|\/(?:edit|revisions|launch)(?:\/|$)|\\$)/i
  const scriptRoutes = []
  let baseOrigin = ''
  try { baseOrigin = new URL(base).origin } catch {}
  for (const script of root.querySelectorAll('script:not([src]):not([type="application/ld+json"]):not([type="application/json"])')) {
    if (script.textContent.length > 200_000) continue
    for (const match of script.textContent.matchAll(/["'`]((?:https?:\/\/|\/\/|\/|\.\.?\/)[^"'\s<>`\\]+)["'`]/giu)) {
      if (match[1].includes('${') || JUNK_SCRIPT_URL_RE.test(match[1])) continue
      const resolved = pageUrl(match[1], base)
      if (!resolved) continue
      try {
        if (baseOrigin && new URL(resolved).origin !== baseOrigin) continue
      } catch { continue }
      scriptRoutes.push(resolved)
    }
  }

  for (const element of root.querySelectorAll('script,style,template,noscript,[hidden],meta,link')) {
    element.remove()
  }

  if (embeddedHtmlChunks.length || rscTextChunks.length) {
    const hostContainer = root.querySelector('main,article,[role="main"]') ?? root.querySelector('body') ?? root
    const doc = root.ownerDocument
    if (doc && typeof DOMParser !== 'undefined') {
      const wrap = doc.createElement('div')
      wrap.setAttribute('data-pgs-hydrated', '1')
      for (const chunk of embeddedHtmlChunks) {
        try {
          const fragDoc = new DOMParser().parseFromString(chunk, 'text/html')
          for (const bad of fragDoc.querySelectorAll('script,style,noscript,iframe')) bad.remove()
          const sec = doc.createElement('section')
          sec.innerHTML = fragDoc.body?.innerHTML ?? ''
          wrap.appendChild(sec)
        } catch {}
      }
      if (rscTextChunks.length && (hostContainer.textContent ?? '').replace(/\s+/g, ' ').trim().length < 200) {
        for (const txt of rscTextChunks) {
          const pEl = doc.createElement('p')
          pEl.textContent = txt
          wrap.appendChild(pEl)
        }
      }
      if (wrap.childNodes.length) hostContainer.appendChild(wrap)
    }
  }

  // Extract titles and all links (including nav links) before stripping boilerplate.
  const titles = [...root.querySelectorAll('title,h1')].map(element => element.textContent)
  const scoreLinkContext = Boolean(normalize(query))
  const blockTextCache = new WeakMap()
  let currentHeading = ''
  let interactiveNavHits = 0
  let navLinkTotal = 0
  for (const element of root.querySelectorAll('h1,h2,h3,h4,a[href],area[href]')) {
    if (element.matches('h1,h2,h3,h4')) {
      if (element.closest('nav,footer,aside,[role="navigation"],[role="contentinfo"]')) continue
      const hText = element.textContent.replace(/\s+/g, ' ').trim().slice(0, 35)
      if (hText && !genericHeadings.test(hText)) currentHeading = hText
      continue
    }
    const anchor = element
    const rawText = anchor.textContent.trim()
    const text = cleanLabelText(rawText) || rawText
    const aria = cleanLabelText(anchor.getAttribute('aria-label') || '')
    const titleAttr = cleanLabelText(anchor.getAttribute('title') || '')
    const tooltip = cleanLabelText(anchor.getAttribute('data-tooltip') || anchor.getAttribute('data-title') || '')
    const svgTitle = cleanLabelText(anchor.querySelector('svg title')?.textContent || '')
    const alt = cleanLabelText(anchor.getAttribute('alt') || anchor.querySelector('img[alt]')?.getAttribute('alt') || '')
    const labelParts = []
    for (const part of [text, aria, titleAttr, tooltip, svgTitle, alt]) {
      if (part && !labelParts.some(p => normalize(p) === normalize(part))) labelParts.push(part)
    }
    const label = labelParts.join(' ').replace(/\s+/g, ' ').trim()
    const blockEl = anchor.parentElement?.closest(blocks)
    const rowEl = blockEl?.matches?.('td,th') ? anchor.closest('tr') : null
    const rowText = rowEl ? rowEl.textContent.replace(/\s+/g, ' ').trim().slice(0, 260) : ''
    const inFooterOrAside = Boolean(anchor.closest('footer,aside,[role="contentinfo"]'))
    const inNav = Boolean(anchor.closest('nav,[role="navigation"],header,[role="banner"]'))
    const inBoilerplate = inFooterOrAside || inNav
    const inMain = !inBoilerplate && Boolean(anchor.closest('main,article,[role="main"]'))
    const inHeading = Boolean(anchor.closest('h1,h2,h3'))
    const resolved = pageUrl(anchor.getAttribute('href'), base)
    if(resolved && !ignoredAssets.test(new URL(resolved).pathname))
      occurrences.push([resolved,label,Number(!inBoilerplate)])
    if (inNav && resolved) {
      navLinkTotal++
      if (isInteractiveUrl(resolved)) interactiveNavHits++
    }
    const pathPart = resolved ? cleanPathDesc(resolved) : ''
    const isSocial = resolved ? socialSharePaths.test(resolved) : false
    const headingCtx = !inBoilerplate ? currentHeading : ''
    const rowHint = rowText && rowText !== label ? rowText.slice(0, 55) : ''
    const compactDesc = isSocial ? '' : [headingCtx, label.slice(0, 96), rowHint, pathPart].filter(Boolean).join(' | ').slice(0, 160)
    let evidence = null
    if (scoreLinkContext) {
      let blockText = blockEl ? blockTextCache.get(blockEl) : label
      if (blockText === undefined) {
        blockText = blockEl.textContent.replace(/\s+/g, ' ').trim()
        blockTextCache.set(blockEl, blockText)
      }
      const context = rowText.length > blockText.length ? rowText : blockText
      const anchorSentence = rowText || (label ? sentenceAt(context, rawText || label) : '')
      evidence = url => scoreSource(query, label, anchorSentence, context, url)
    }
    add(
      anchor.getAttribute('href'),
      evidence,
      url => {
        const navBias = inFooterOrAside ? linkStructureWeights.inFooterOrAside
          : inNav ? (isShallowNavPath(url) ? linkStructureWeights.shallowNav : linkStructureWeights.deepNav)
          : 0
        return (inMain ? linkStructureWeights.inMainContent : 0) +
          (inHeading ? linkStructureWeights.inHeading : 0) + navBias
      },
      !inBoilerplate,
      compactDesc,
    )
  }

  // Same-origin <iframe> / <frame> links (common on legacy university/government portals) and clickable [data-href]/[data-url] cards.
  for (const frame of root.querySelectorAll('iframe[src],frame[src]')) {
    const rawSrc = frame.getAttribute('src')
    const resolved = pageUrl(rawSrc, base)
    if (!resolved || ignoredAssets.test(new URL(resolved).pathname)) continue
    try {
      if (baseOrigin && new URL(resolved).origin !== baseOrigin) continue
    } catch { continue }
    const label = cleanLabelText(frame.getAttribute('title') || frame.getAttribute('name') || frame.getAttribute('aria-label') || '') || cleanPathDesc(resolved)
    occurrences.push([resolved, label, 1])
    add(rawSrc, scoreLinkContext ? u => scoreSource(query, label, label, label, u) : null, linkStructureWeights.inMainContent, true, label)
  }
  for (const el of root.querySelectorAll('[data-href],[data-url]')) {
    if (el.matches('a,area')) continue
    const rawHref = el.getAttribute('data-href') || el.getAttribute('data-url')
    const resolved = pageUrl(rawHref, base)
    if (!resolved || ignoredAssets.test(new URL(resolved).pathname)) continue
    try {
      if (baseOrigin && new URL(resolved).origin !== baseOrigin) continue
    } catch { continue }
    const label = cleanLabelText(el.getAttribute('aria-label') || el.textContent || '').slice(0, 140)
    if (label) occurrences.push([resolved, label, 1])
    add(rawHref, scoreLinkContext ? u => scoreSource(query, label, label, label, u) : null, linkStructureWeights.inMainContent, true, label)
  }

  for (const route of scriptRoutes) add(route)

  const covered=new Set(occurrences.map(([u])=>u))
  for(const [u,e] of links)if(!covered.has(u))occurrences.push([u,linkDescs.get(u)||e?.text||'',Number(mainLinks.has(u))])
  // 与离线 dom_blocks 相同的父容器事件顺序。原始 HTML 不进入任务快照。
  const semanticBlocks=[]
  const events=[],trails=new Map()
  const containers='h1,h2,h3,h4,h5,h6,title,p,tr,li,dt,dd,div,nav,section,article,aside,header,footer,main,caption,summary'
  const blockWalker=document.createTreeWalker(root,NodeFilter.SHOW_ELEMENT|NodeFilter.SHOW_TEXT)
  for(let node=blockWalker.nextNode();node;node=blockWalker.nextNode()){
    const el=node.nodeType===3?node.parentElement:node
    if(!el||el.closest('script,style,noscript,template,textarea,select,option'))continue
    const crumb=el.closest('[aria-label*="breadcrumb" i],.breadcrumb,.breadcrumbs')
    const raw=node.nodeType===3?node.textContent:(el===crumb?'':el.getAttribute('aria-label'))||el.getAttribute('alt')||''
    const text=raw.replace(/\s+/g,' ').trim()
    const href=node===el&&el.matches('a[href],area[href]')?pageUrl(el.getAttribute('href'),base):null
    const url=href&&links.has(href)?href:null
    if(!text&&!url)continue
    const key=el.closest('tr')??el.closest(containers)??el
    if(crumb&&text)trails.set(crumb,[...trails.get(crumb)??[],text])
    events.push({key,crumb,text,url})
  }
  let owner=null,heading='',breadcrumb='',buf=[],targets=[],length=0
  function flush(){
    if(!owner||!buf.length&&!targets.length)return
    semanticBlocks.push({kind:owner.tagName.toLowerCase(),order:semanticBlocks.length,targets,
      text:buf.length?buf.join(' '):[...new Set(targets)].join(' '),heading,breadcrumb})
  }
  for(const {key,crumb,text,url} of events){
    if(owner!==key||length&&length+[...text].length>384||url&&length>=320){
      flush();owner=key;buf=[];targets=[];length=0
    }
    if(crumb)breadcrumb=(trails.get(crumb)??[]).join(' ')
    if(key.matches('h1,h2,h3,h4,h5,h6')&&text)heading=text
    if(url)targets.push(url)
    if(text){buf.push(text);length+=[...text].length+1}
  }
  flush()
  // Strip navigation/footer/cookie/sidebar boilerplate from content extraction, keeping a fallback if empty.
  const mainCandidate = root.querySelector('main,article,[role="main"]')
  for (const element of root.querySelectorAll(`${boilerplate},${extraNoise}`)) {
    // Named form controls can shadow inherited DOM methods.
    if (!mainCandidate || !Node.prototype.contains.call(element, mainCandidate)) {
      Element.prototype.remove.call(element)
    }
  }
  const contentRoot = mainCandidate && mainCandidate.textContent.trim() ? mainCandidate : root

  let anchorTextLen = 0
  for (const anchor of contentRoot.querySelectorAll('a[href],area[href]')) {
    anchorTextLen += anchor.textContent.trim().length
  }

  const walker = document.createTreeWalker(contentRoot, NodeFilter.SHOW_TEXT)
  const paragraphs = new Map()
  let totalTextLen = 0
  while (walker.nextNode()) {
    const node = walker.currentNode
    const text = node.textContent
    totalTextLen += text.trim().length
    const block = node.parentElement?.closest(blocks) ?? contentRoot
    paragraphs.set(block, (paragraphs.get(block) ?? '') + text)
    for (const match of text.matchAll(/https?:\/\/[^\s<>"'，。；！？]+/giu)) {
      const literal = match[0].replace(/[),.;]+$/u, '')
      const context = block.textContent
      add(literal, url => scoreSource(query, '', sentenceAt(context, literal), context, url))
    }
  }

  const cleanParagraphs = []
  const allParagraphs = []
  for (const [block, rawText] of paragraphs.entries()) {
    const text = rawText.replace(/\s+/g, ' ').trim()
    if (!text) continue
    allParagraphs.push(text)
    if (text.length < 25) continue
    let blockAnchorLen = 0
    if (block.querySelectorAll) {
      for (const a of block.querySelectorAll('a[href]')) blockAnchorLen += a.textContent.trim().length
    }
    // Exclude navigation-like link clusters from semantic page snippets.
    if (blockAnchorLen / text.length > 0.65 && text.length < 300) continue
    cleanParagraphs.push(text)
  }

  const uniqueTitles = []
  for (const t of titles) {
    const clean = t.replace(/\s+/g, ' ').trim()
    if (clean && !uniqueTitles.some(u => normalize(u) === normalize(clean))) uniqueTitles.push(clean)
  }
  const headings = [...contentRoot.querySelectorAll('h2,h3')]
    .map(el => el.textContent.replace(/\s+/g, ' ').trim())
    .filter(h => h && !genericHeadings.test(h))

  const qTerms = tokenize(query)
  const scoredParas = (cleanParagraphs.length ? cleanParagraphs : allParagraphs).map((text, idx) => {
    const norm = normalize(text)
    const hits = qTerms.filter(t => norm.includes(t)).length
    return { text, hits, idx }
  }).sort((a, b) => b.hits - a.hits || (b.text.length >= 60 ? 1 : 0) - (a.text.length >= 60 ? 1 : 0) || a.idx - b.idx)

  const bestSnippet = [
    uniqueTitles.slice(0, 2).join(' — '),
    headings.slice(0, 2).join(' · '),
    scoredParas.slice(0, 3).map(p => p.text.slice(0, 180)).join(' '),
  ].filter(Boolean).join(' — ').slice(0, 480)

  const isJsShell = links.size < 5 && allParagraphs.length < 3 && externalScriptCount >= 1
  const hasPasswordForm = Boolean(root.querySelector('form input[type="password" i]'))
  const hasCodeSample = Boolean(contentRoot.querySelector('pre, code'))
  const titleHeadText = [...uniqueTitles, ...headings.slice(0, 2)].join(' ')
  const bodySample = allParagraphs.slice(0, 4).join(' ')
  const isGuideOrDemoTitle = /(?:status\s+codes?|http\s+reference|documentation|docs|guide|tutorial|recovery|handling|troubleshoot|example|demo|playground|component|field\s+demo|how\s+to|route|handler|middleware|教程|示例|演示|指南)/i.test(titleHeadText)
  const isSoft404 = totalTextLen < 700 && !hasCodeSample && !isGuideOrDemoTitle &&
    /\b(?:404\s*(?:error|not\s+found|page\s+not\s+found|-\s*page\s+not\s+found)|error\s*404|page\s+not\s+found|file\s+not\s+found|cannot\s+be\s+found|does\s+not\s+exist|doesn'?t\s+exist|nothing\s+(?:was\s+)?found)\b|(?:找不到页面|页面不存在|网页不存在|404\s*错误)/i.test(titleHeadText + ' ' + bodySample)
  const isSoftLogin = hasPasswordForm && totalTextLen < 900 && !hasCodeSample && !isGuideOrDemoTitle &&
    /\b(?:sign\s*in\s+to|log\s*in\s+to|please\s+(?:sign|log)\s*in|enter\s+your\s+password|forgot\s+(?:your\s+)?password|single\s+sign[- ]on|sso\b|username\s+and\s+password|account\s+login|member\s+login)\b|(?:请先登录|统一身份认证|账号登录|忘记密码|请输入密码)/i.test(titleHeadText + ' ' + bodySample)

  return {
    titles,
    headings,
    paragraphs: allParagraphs,occurrences,blocks:semanticBlocks,
    bestSnippet,
    linkDensity: Math.min(1, anchorTextLen / Math.max(1, totalTextLen)),
    siteSearchUrls,
    openSearchUrl,
    feedUrls,
    docsIndexUrls,
    isJsShell,
    isSoft404,
    isSoftLogin,
    noindex,
    links,
    linkBias,
    linkDescs,
    linkTypes,
    mainLinks,
    siteSignals: {
      hasSearchForm: siteSearchUrls.length > 0 || Boolean(openSearchUrl),
      interactiveNavHits,
      navLinkTotal,
    },
  }
}
