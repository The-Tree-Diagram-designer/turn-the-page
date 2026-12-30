import { partition, partitionTiers, certaintyOf, report as reportProgress, evidence as getEvidence } from './delivery.mjs'
import { crawl, createTask, permissionsForUrl } from './crawler.mjs'
import { pageUrl } from './parse.mjs'
import { isSameSiteHost, rank } from './ranking.mjs'
import { normalizeTargetTypes } from './resource-types.mjs'
import { applyDocumentI18n, formatTypeLabel, getLangPref, setLangPref, t } from './i18n.mjs'
import { analyzeQueryWithSemantic, ensureSemanticReady, getSemanticBackend, scoreWithSemantic } from './semantic.mjs'
import { loadTask, saveTask } from './storage.mjs'
import { annotateGroups } from './site-group.mjs'

applyDocumentI18n()

const searchForm = document.querySelector('#searchForm')
const queryInput = document.querySelector('#queryInput')
const queryHeading = document.querySelector('#query')
const seed = document.querySelector('#seed')
const depth = document.querySelector('#depth')
const auth = document.querySelector('#auth')
const semantic = document.querySelector('#semantic')
const lowSpec = document.querySelector('#lowSpec')
const lowSpecTip = document.querySelector('#lowSpecTip')
const enableLowSpecBtn = document.querySelector('#enableLowSpecBtn')
const dismissLowSpecBtn = document.querySelector('#dismissLowSpecBtn')
if (lowSpec) {
  lowSpec.checked = localStorage.getItem('pgs-low-spec-mode') === 'on'
  lowSpec.onchange = () => {
    localStorage.setItem('pgs-low-spec-mode', lowSpec.checked ? 'on' : 'off')
    if (lowSpec.checked && lowSpecTip) lowSpecTip.hidden = true
  }
}
function maybeShowLowSpecTip(perf) {
  if (!lowSpecTip || !lowSpec) return
  if (lowSpec.checked || sessionStorage.getItem('pgs-lowspec-dismissed') === '1') {
    lowSpecTip.hidden = true
    return
  }
  lowSpecTip.hidden = !perf?.slowGpu
}
enableLowSpecBtn?.addEventListener('click', () => {
  if (lowSpec) {
    lowSpec.checked = true
    localStorage.setItem('pgs-low-spec-mode', 'on')
  }
  if (lowSpecTip) lowSpecTip.hidden = true
  progress.textContent = t('lowSpecEnabledMsg')
})
dismissLowSpecBtn?.addEventListener('click', () => {
  sessionStorage.setItem('pgs-lowspec-dismissed', '1')
  if (lowSpecTip) lowSpecTip.hidden = true
})
const start = document.querySelector('#start')
const stop = document.querySelector('#stop')
const pause = document.querySelector('#pause')
const rememberDirs=document.querySelector('#rememberDirs')
if(rememberDirs){
  const key='pgs-context-1'
  rememberDirs.checked=localStorage.getItem(key+'-mode')==='on'
  rememberDirs.onchange=()=>localStorage.setItem(key+'-mode',rememberDirs.checked?'on':'off')
  document.querySelector('#forgetDirs').onclick=()=>{
    rememberDirs.checked=false
    rememberDirs.onchange()
    localStorage.removeItem(key)
  }
}
const duration = document.querySelector('#duration')
if (duration) {
  const savedDuration = localStorage.getItem('pgs-duration-ms')
  if (savedDuration != null && [...duration.options].some(o => o.value === savedDuration)) {
    duration.value = savedDuration
  }
  duration.onchange = () => localStorage.setItem('pgs-duration-ms', duration.value)
}
const resultLimit = document.querySelector('#resultLimit')
resultLimit.onchange = () => render(true)
const uiLang = document.querySelector('#uiLang')
if (uiLang) {
  uiLang.value = getLangPref()
  uiLang.onchange = () => {
    setLangPref(uiLang.value)
    applyDocumentI18n()
    refreshAllSitesPermission().catch(() => {})
    refreshModelStoreStatus().catch(() => {})
    if (toggleFormats && formatBar) {
      toggleFormats.textContent = formatBar.hidden ? t('tabFormatsDown') : t('tabFormatsUp')
    }
    if (task) render(true)
    else refreshActiveTabSeed().catch(() => {})
  }
}
const googleFallback = document.querySelector('#googleFallback')
const googleBanner = document.querySelector('#googleBanner')
const googleBannerLink = document.querySelector('#googleBannerLink')
const progress = document.querySelector('#progress')
const modelProgress = document.querySelector('#modelProgress')
const modelStoreStatus = document.querySelector('#modelStoreStatus')
const clearModelCacheBtn = document.querySelector('#clearModelCache')
const matches = document.querySelector('#matches')
const leads = document.querySelector('#leads')
const leadsWrap = document.querySelector('#leadsWrap')
const leadsSummary = document.querySelector('#leadsSummary')
const typeBar = document.querySelector('#typeBar')
const formatBar = document.querySelector('#formatBar')
const toggleFormats = document.querySelector('#toggleFormats')
const allowAllSites = document.querySelector('#allowAllSites')
const siteAccessStatus = document.querySelector('#siteAccessStatus')
const ALL_SITE_ORIGINS = ['http://*/*', 'https://*/*']

let id = location.hash.slice(1)
const isSidePanelMode = !id
let task

function handleModelProgress(ev) {
  if (!ev) return
  if (ev.stage === 'downloading') {
    const loadedMb = (ev.loadedBytes / (1024 * 1024)).toFixed(0)
    const totalMb = Math.max(1, Math.round(ev.totalBytes / (1024 * 1024)))
    if (progress) progress.textContent = t('modelDownloading', { pct: ev.pct, loaded: loadedMb, total: totalMb })
    if (modelProgress) {
      modelProgress.hidden = false
      modelProgress.value = ev.pct
    }
  } else if (ev.stage === 'ready') {
    if (modelProgress) modelProgress.hidden = true
    refreshModelStoreStatus().catch(() => {})
  }
}

async function refreshModelStoreStatus() {
  if (!modelStoreStatus || typeof chrome === 'undefined' || !chrome.runtime?.getURL) return
  try {
    const { getV3ModelStatus } = await import('./v3-model-store.mjs')
    const st = await getV3ModelStatus(new URL('./v3/', import.meta.url))
    if (st.mode === 'bundled') {
      modelStoreStatus.textContent = t('modelStatusBundled')
      if (clearModelCacheBtn) clearModelCacheBtn.hidden = true
    } else if (st.mode === 'cached') {
      const mb = Math.round(st.cachedBytes / (1024 * 1024))
      modelStoreStatus.textContent = t('modelStatusCached', { mb })
      if (clearModelCacheBtn) clearModelCacheBtn.hidden = false
    } else if (st.mode === 'remote') {
      modelStoreStatus.textContent = t('modelStatusRemote')
      if (clearModelCacheBtn) clearModelCacheBtn.hidden = st.cachedBytes <= 0
    } else {
      modelStoreStatus.textContent = t('modelStatusRule')
      if (clearModelCacheBtn) clearModelCacheBtn.hidden = true
    }
  } catch {
    modelStoreStatus.textContent = t('modelStatusUnknown')
  }
}

clearModelCacheBtn?.addEventListener('click', async () => {
  try {
    const { clearV3ModelCache } = await import('./v3-model-store.mjs')
    await clearV3ModelCache()
    await refreshModelStoreStatus()
    if (progress) progress.textContent = t('modelCacheCleared')
  } catch {}
})

// Trigger single-flight background prewarm inside the Side Panel ONLY on real user interaction
// (focus/pointerdown on the search input) so passive results.html loads never contend with offscreen WebGPU.
let panelWarmTriggered = false
function triggerPanelPrewarm() {
  if (panelWarmTriggered || !isSidePanelMode || controller) return
  panelWarmTriggered = true
  if (typeof chrome !== 'undefined' && chrome.runtime?.getURL) {
    fetch(chrome.runtime.getURL('v3/bundle.json'), { redirect: 'error' })
      .then(r => (r.ok ? r.json() : null))
      .then(b => {
        if (b?.experts?.enabled && b.experts.prewarm === true) {
          return import('./neural-search.mjs').then(m => m.warmBundle(handleModelProgress)).then(w => maybeShowLowSpecTip(w?.perf)).catch(() => {
            if (modelProgress) modelProgress.hidden = true
          })
        }
      })
      .catch(() => {})
  }
}
queryInput?.addEventListener('focus', triggerPanelPrewarm, { once: true })
queryInput?.addEventListener('pointerdown', triggerPanelPrewarm, { once: true })
let selectedTargetTypes = ['all']
let pendingSeed = null
let controller
let activeRun = null
let hasPermission = false
let runStartedAt = 0
let isHoveringLink = false
let hoverPauseTimer = null
let lastRenderedMatchCount = 0
let lastRenderedTopRank = -Infinity
let pendingDeferredRender = false

function currentHostOrigins() {
  const url = task?.url || pendingSeed?.url || seed.href
  return permissionsForUrl(url)
}

async function hasCurrentHostPermission() {
  const origins = currentHostOrigins()
  return origins.length > 0 && chrome.permissions.contains({ origins })
}

async function requestCurrentHostPermission() {
  const origins = currentHostOrigins()
  return origins.length > 0 && chrome.permissions.request({ origins })
}

async function refreshAllSitesPermission() {
  const allowed = await chrome.permissions.contains({ origins: ALL_SITE_ORIGINS })
  allowAllSites.textContent = allowed ? t('allowedAllSites') : t('allowAllSites')
  allowAllSites.disabled = allowed
  siteAccessStatus.textContent = allowed
    ? t('siteAccessGranted')
    : t('siteAccessPrompt')
}

allowAllSites.onclick = async () => {
  // Keep this permission request directly inside the click gesture; Chrome
  // requires a user gesture before granting optional host permissions.
  allowAllSites.disabled = true
  try {
    const granted = await chrome.permissions.request({ origins: ALL_SITE_ORIGINS })
    await refreshAllSitesPermission()
    if (granted) {
      hasPermission = await hasCurrentHostPermission()
      if (task) render(true)
      progress.textContent = t('siteAccessReadyMsg')
    } else {
      siteAccessStatus.textContent = t('siteAccessDeniedMsg')
    }
  } catch (error) {
    allowAllSites.disabled = false
    report(error)
  }
}

const statusKey = {
  ready: 'statusReady',
  running: 'statusRunning',
  complete: 'statusComplete',
  depth: 'statusDepth',
  pageBudget: 'statusPageBudget',
  timeBudget: 'statusTimeBudget',
  paused: 'statusPaused',
  stepPaused: 'statusStepPaused',
  cancelled: 'statusCancelled',
  byteBudget: 'statusByteBudget',
  stopped: 'statusStopped',
  interrupted: 'statusInterrupted',
  permission: 'statusPermission',
}
const statusText = code => t(statusKey[code] ?? 'statusReady')

function isPrivateHost(host) {
  return !host || host === 'localhost' || host === '127.0.0.1' || host === '::1' ||
    /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(host) ||
    /\.(?:local|internal|lan|home)$/i.test(host)
}

function link(url, page = null) {
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.title = url
  anchor.target = '_blank'
  anchor.rel = 'noopener noreferrer'
  if (page) {
    const rawTitle = String(page.pageTitle || page.extractedTitle || '').replace(/\s+/g, ' ').trim()
    anchor.textContent = rawTitle || url.replace(/^https?:\/\//i, '')
  } else {
    try {
      const u = new URL(url)
      const sameHost = task?.url && new URL(task.url).host === u.host
      anchor.textContent = sameHost ? (u.pathname + u.search) : (u.host + u.pathname)
    } catch {
      anchor.textContent = url
    }
  }
  if (page && chrome?.runtime?.sendMessage) {
    anchor.addEventListener('click', event => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return
      event.preventDefault()
      chrome.runtime.sendMessage({
        target: 'background',
        action: 'navigate',
        params: {
          url,
          startUrl: task?.url || '',
          fastForwardSteps: Array.isArray(page.fastForwardSteps) ? page.fastForwardSteps : [],
          requiresFastForward: Boolean(page.requiresFastForward),
          active: true,
        },
      }).catch(() => {
        window.open(url, '_blank', 'noopener,noreferrer')
      })
    })
  }
  return anchor
}

function syncTypeChips() {
  const active = new Set(normalizeTargetTypes(task?.targetTypes ?? selectedTargetTypes))
  for (const btn of document.querySelectorAll('#typeFilterWrap .chip[data-type]')) {
    btn.classList.toggle('active', active.has(btn.dataset.type))
  }
}

async function applyTargetTypes(nextTypes) {
  selectedTargetTypes = normalizeTargetTypes(nextTypes)
  if (task) {
    task.targetTypes = selectedTargetTypes
    if (!controller && id) {
      await navigator.locks.request(`page-graph:${id}`, { ifAvailable: true }, async lock => {
        if (!lock) return
        const stored = await loadTask(id)
        if (stored) {
          stored.targetTypes = selectedTargetTypes
          await saveTask(stored)
          task = stored
        }
      }).catch(() => {})
    }
    render(true)
  } else {
    syncTypeChips()
  }
}

toggleFormats?.addEventListener('click', () => {
  if (!formatBar) return
  formatBar.hidden = !formatBar.hidden
  toggleFormats.textContent = formatBar.hidden ? t('tabFormatsDown') : t('tabFormatsUp')
})

document.querySelector('#typeFilterWrap')?.addEventListener('click', event => {
  const btn = event.target.closest('.chip[data-type]')
  if (!btn) return
  const type = btn.dataset.type
  const isSub = Boolean(btn.closest('#formatBar'))
  if (!isSub) {
    applyTargetTypes([type])
    return
  }
  const current = normalizeTargetTypes(task?.targetTypes ?? selectedTargetTypes).filter(t => !['all', 'interactive', 'docs', 'downloads'].includes(t))
  const set = new Set(current)
  if (set.has(type)) set.delete(type)
  else set.add(type)
  applyTargetTypes(set.size ? [...set] : ['all'])
})

const matchTypesBar = document.querySelector('#matchTypes')
const matchGroupsBar = document.querySelector('#matchGroups')
let selectedMatchType = 'all'
let selectedMatchGroups = new Set()
let selectedMatchGroupLabels = new Map()
let selectedMatchTaskId = null
let matchGroupsExpanded = false
let seenMatchGroupOrder = []
const MAX_COLLAPSED_GROUPS = 3

function matchTypeBucket(page) {
  if (page.linkFormat === 'pdf') return 'pdf'
  if (['office', 'slides', 'gdoc'].includes(page.linkFormat)) return 'office'
  if (page.linkCategory === 'downloads' && page.isLeafResource) return 'downloads'
  return 'webpage'
}

function matchTypeLabel(key) {
  if (key === 'pdf') return t('typePdf')
  if (key === 'office') return t('typeOffice')
  if (key === 'downloads') return t('tabDownloads')
  return t('typeWebpage')
}

function makeFacetPill(kind, key, label, count, active, titleText, onPick, cls = 'facet-pill') {
  const btn = document.createElement('button')
  btn.type = 'button'
  btn.className = cls + (active ? ' active' : '')
  btn.dataset[kind] = key
  btn.setAttribute('aria-pressed', String(active))
  if (titleText) btn.title = titleText
  const name = document.createElement('span')
  name.className = 'facet-pill-label'
  name.textContent = label
  const num = document.createElement('span')
  num.className = 'facet-pill-count'
  num.textContent = String(count)
  btn.append(name, num)
  btn.onclick = () => onPick(key)
  return btn
}

function renderMatchTypeBar(typeCounts, total) {
  if (!matchTypesBar) return
  matchTypesBar.replaceChildren()
  const order = ['webpage', 'pdf', 'office', 'downloads']
    .filter(k => typeCounts.has(k) || selectedMatchType === k)
  const show = order.length >= 2 || selectedMatchType !== 'all'
  matchTypesBar.hidden = !show
  if (!show) return
  const pick = key => {
    if (selectedMatchType === key) return
    selectedMatchType = key
    render(true)
  }
  matchTypesBar.append(makeFacetPill('type', 'all', t('tabAll'), total, selectedMatchType === 'all', '', pick, 'facet-tab'))
  for (const k of order) {
    matchTypesBar.append(makeFacetPill('type', k, matchTypeLabel(k), typeCounts.get(k) || 0, selectedMatchType === k, '', pick, 'facet-tab'))
  }
}

function renderMatchFacetBar(groups, groupCounts, total) {
  if (!matchGroupsBar) return
  matchGroupsBar.replaceChildren()
  const nonEmpty = groups.filter(g => (groupCounts.get(g.key) || 0) > 0 || selectedMatchGroups.has(g.key))
  const show = nonEmpty.length >= 2 || selectedMatchGroups.size > 0
  matchGroupsBar.hidden = !show
  matchGroupsBar.classList.toggle('is-expanded', matchGroupsExpanded)
  if (!show) return
  const pick = (key, label = '') => {
    if (key === 'all') {
      if (selectedMatchGroups.size === 0) return
      selectedMatchGroups.clear()
      selectedMatchGroupLabels.clear()
    } else if (selectedMatchGroups.has(key)) {
      selectedMatchGroups.delete(key)
      selectedMatchGroupLabels.delete(key)
    } else {
      selectedMatchGroups.add(key)
      if (label) selectedMatchGroupLabels.set(key, label)
    }
    render(true)
  }
  matchGroupsBar.append(makeFacetPill('group', 'all', t('tabAll'), total, selectedMatchGroups.size === 0, '', key => pick(key, '')))
  const shouldCollapse = !matchGroupsExpanded && nonEmpty.length > MAX_COLLAPSED_GROUPS
  const visibleGroups = shouldCollapse ? nonEmpty.slice(0, MAX_COLLAPSED_GROUPS) : nonEmpty
  if (shouldCollapse && selectedMatchGroups.size > 0) {
    for (const selKey of selectedMatchGroups) {
      if (!visibleGroups.some(g => g.key === selKey)) {
        const sel = nonEmpty.find(g => g.key === selKey)
        if (sel) visibleGroups.push(sel)
      }
    }
  }
  for (const g of visibleGroups) {
    matchGroupsBar.append(makeFacetPill('group', g.key, g.label, groupCounts.get(g.key) || 0, selectedMatchGroups.has(g.key), g.key, key => pick(key, g.label)))
  }
  const hiddenCount = nonEmpty.length - visibleGroups.length
  if (hiddenCount > 0 || (matchGroupsExpanded && nonEmpty.length > MAX_COLLAPSED_GROUPS)) {
    const more = document.createElement('button')
    more.type = 'button'
    more.className = 'facet-pill facet-more'
    more.textContent = matchGroupsExpanded ? t('lessBtn') : `+${hiddenCount} ▾`
    more.onclick = () => {
      matchGroupsExpanded = !matchGroupsExpanded
      render(true)
    }
    matchGroupsBar.append(more)
  }
}

function computeDisplayCeil(pages) {
  const first = pages.find(p => p?.v3)
  if (!first?.v3) return { topRank: -Infinity, ceil: 0, maxScore: 99 }
  const topRank = pages.reduce((best, p) => (Number.isFinite(p.v3?.rank) ? Math.max(best, p.v3.rank) : best), -Infinity)
  if (Number.isFinite(first.v3.confidence)) {
    const c = Math.max(1, Math.min(99, Math.round(first.v3.confidence * 100)))
    return { topRank, ceil: c, maxScore: c }
  }
  const topHasLex = Boolean(first.content?.score > 0)
  const ceil = topRank >= 4
    ? Math.min(99, Math.round(78 + 21 * (1 - Math.exp(-topRank / 12))))
    : topHasLex
      ? Math.min(94, Math.max(68, Math.round(76 + Math.max(-4, topRank) * 3)))
      : Math.max(20, Math.min(64, Math.round(50 + topRank * 3)))
  return { topRank, ceil, maxScore: ceil }
}

function displayModelScore(page, scale) {
  if (Number.isFinite(page.v3?.confidence)) {
    const c = Math.max(1, Math.min(99, Math.round(page.v3.confidence * 100)))
    return String(Math.min(scale.maxScore, c))
  }
  const r = Number(page.v3?.rank)
  if (!Number.isFinite(r) || !Number.isFinite(scale.topRank)) return '0'
  const gap = Math.max(0, scale.topRank - r)
  return String(Math.max(1, Math.min(scale.maxScore, Math.round(scale.ceil * Math.exp(-gap / 14)))))
}

function renderSection(section, pages, showGroupTag = false, keepVisible = false) {
  section.hidden = !pages.length && !keepVisible
  const displayScale = computeDisplayCeil(pages)
  section.querySelector('ol').replaceChildren(...pages.map(page => {
    const item = document.createElement('li')
    if (page.tier === 'answer') item.className = 'is-answer'
    const evidence = document.createElement('p')
    evidence.className = 'snippet'
    const {snippet} = getEvidence(page, task.label ?? task.query, 180)
    const q = task.label.trim()
    let offset = q ? snippet.toLowerCase().indexOf(q.toLowerCase()) : -1
    let matchLen = q.length
    if (q && offset < 0) {
      // Also highlight space/case-insensitive compound matches (e.g. "VEXcode" highlighting "VEX Code").
      const compact = q.replace(/[\s_-]+/g, '')
      if (compact.length >= 4 && compact.length <= 48) {
        const flexRe = new RegExp([...compact].map(c => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[\\s_-]*'), 'i')
        const m = flexRe.exec(snippet)
        if (m) { offset = m.index; matchLen = m[0].length }
      }
    }
    if (q && offset >= 0) {
      const mark = document.createElement('mark')
      mark.textContent = snippet.slice(offset, offset + matchLen)
      evidence.append(snippet.slice(0, offset), mark, snippet.slice(offset + matchLen))
    } else evidence.textContent = snippet
    const meta = document.createElement('p')
    meta.className = 'meta'
    if (showGroupTag && page.groupLabel) {
      const tag = document.createElement('span')
      tag.className = 'facet-tag'
      tag.textContent = page.groupLabel
      meta.append(tag)
    }
    if (page.linkFormat && page.linkFormat !== 'webpage') {
      const badge = document.createElement('span')
      badge.className = 'badge'
      badge.textContent = formatTypeLabel(page.linkFormat)
      meta.append(badge)
    }
    if (page.tier === 'answer' && Number.isFinite(page.v3?.confidence)) {
      const badge = document.createElement('span')
      badge.className = 'answer-badge'
      badge.textContent = t('badgeHighConf', { pct: (100 * page.v3.confidence).toFixed(0) })
      meta.append(badge)
    }
    const tierLabel = page.tier === 'answer' && Number.isFinite(page.v3?.confidence)
      ? t('tierAnswer')
      : page.tier === 'candidate' ? t('tierCandidate') : t('tierLead')
    meta.append(page.v3
      ? t('metaModel', { score: displayModelScore(page, displayScale), depth: page.depth, tier: tierLabel })
      : t('metaRule', { score: page.score, depth: page.depth, tier: tierLabel }))
    const sourceUrl = page.source?.url ?? page.parent
    if (sourceUrl) meta.append(t('metaSource'), link(sourceUrl))
    item.append(link(page.url,page), evidence, meta)
    return item
  }))
}

function render(force = false) {
  if (!task) return
  syncTypeChips()
  const pages = Object.values(task.pages)
  const ranked = rank(task)
  const pending = pages.filter(page => page.state === 'queued')
  const reached = pages.reduce((maximum, page) =>
    page.state === 'queued' ? maximum : Math.max(maximum, page.depth), 0)
  const skipped = pages.filter(page => page.state === 'skipped').length
  queryHeading.textContent = task.label
  seed.href = task.url
  seed.textContent = task.url
  depth.value = String(task.maxDepth)
  depth.disabled = Boolean(controller)
  auth.checked = task.includeCredentials ?? true
  auth.disabled = Boolean(controller)
  semantic.checked = task.useSemantic ?? true
  semantic.disabled = Boolean(controller)

  let googleUrl = ''
  try {
    const u = new URL(task.url)
    const host = u.hostname
    const seedChecked = task.pages?.[task.url]?.state === 'done'
    if (seedChecked && !isPrivateHost(host) && !task.isPrivatePage && String(task.label ?? '').trim()) {
      let siteScope = host
      if (/^(?:www\.)?github\.com$/i.test(host)) {
        const segs = u.pathname.split('/').filter(Boolean)
        const reserved = new Set(['settings', 'notifications', 'pulls', 'issues', 'explore', 'marketplace', 'sponsors', 'orgs', 'login', 'signup', 'search', 'topics', 'trending'])
        if (segs.length >= 2 && !reserved.has(segs[0].toLowerCase())) {
          siteScope = `github.com/${segs[0]}/${segs[1]}`
        }
      }
      googleUrl = `https://www.google.com/search?q=${encodeURIComponent(`site:${siteScope} ${task.label}`)}`
    }
  } catch {
    googleUrl = ''
  }
  googleFallback.href = googleUrl
  googleFallback.hidden = !googleUrl
  googleBannerLink.href = googleUrl

  start.hidden = Boolean(controller) || !pending.length || task.status === 'cancelled'
  start.disabled = hasPermission && !pending.some(page => page.depth <= task.maxDepth)
  start.textContent = hasPermission ? (task.attempts ? t('continueBtn') : t('startBtn')) : t('authorizeBtn')
  stop.hidden = !controller
  pause.hidden = !controller
  duration.disabled = Boolean(controller)
  if (task.status === 'paused') start.textContent = t('resumeBtn')

  const { answers, candidates, leads: leadMatches, excluded, matches:contentMatches } = partitionTiers(ranked)
  const incomingTopRank = contentMatches.reduce((best, p) => (Number.isFinite(p.v3?.rank) ? Math.max(best, p.v3.rank) : best), -Infinity)
  const strongBreakthrough = incomingTopRank >= 1.5 && lastRenderedTopRank < 1.5
  const inWarmup = Boolean(controller) && (Date.now() - runStartedAt < 400) && task.attempts < 3 && !strongBreakthrough
  const hoverPaused = Boolean(controller) && isHoveringLink && lastRenderedMatchCount >= 5 && !strongBreakthrough
  const message = hasPermission
    ? (task.status === 'timeBudget' && !task.attempts ? t('statusTimeBudgetEmpty') : statusText(task.status))
    : statusText('permission')
  const backendHint = (task.useSemantic ?? true) && getSemanticBackend() ? ` · ${getSemanticBackend()}` : ''
  const shellHint = task.seedIsJsShell ? t('hintJsShell') : ''
  const hoverHint = hoverPaused && pendingDeferredRender ? t('hintHoverPaused') : ''
  const certainty = certaintyOf(contentMatches)
  const certaintyText = certainty === 'reported' ? t('hintReported') : certainty === 'calibrated' ? t('hintCalibrated') : ''
  const reported = reportProgress({ matches: answers.map(p => ({ ...p, confidence: p.v3?.confidence })) }, task.notified, 0)
  task.notified = reported.results
  const fallbackHint = task.v3Fallback
    ? (task.v3FallbackReason === 'no_webgpu' ? t('hintFallbackNoGpu') : t('hintFallbackOther', { err: task.v3Error || 'load' }))
    : ''
  const excludedPart = excluded.length ? t('statsExcluded', { n: excluded.length }) : ''
  progress.textContent = t('statsLine', {
    prefix: `${message}${hoverHint}${backendHint}${certaintyText}${fallbackHint}${shellHint}`,
    attempts: task.attempts,
    depth: reached,
    skipped,
    answers: answers.length,
    candidates: candidates.length,
    leads: leadMatches.length,
    excludedPart,
    hover: '',
  })
  progress.title = progress.textContent
  googleBanner.hidden = !googleUrl

  if (!force && (inWarmup || hoverPaused)) {
    pendingDeferredRender = true
    if (hoverPaused && !hoverPauseTimer) {
      hoverPauseTimer = setTimeout(() => {
        hoverPauseTimer = null
        if (pendingDeferredRender) {
          isHoveringLink = false
          render(true)
        }
      }, 1200)
    }
    return
  }
  if (hoverPauseTimer) { clearTimeout(hoverPauseTimer); hoverPauseTimer = null }
  pendingDeferredRender = false
  if (selectedMatchTaskId !== task.id) {
    selectedMatchTaskId = task.id
    selectedMatchType = 'all'
    selectedMatchGroups = new Set()
    selectedMatchGroupLabels = new Map()
    matchGroupsExpanded = false
    seenMatchGroupOrder = []
  }
  let matchScope = '/'
  try {
    const p = new URL(task.url).pathname
    matchScope = /\.[a-z0-9]+$/i.test(p) ? new URL('.', task.url).pathname : p
  } catch {}
  const maxShown = Math.max(10, Number(resultLimit.value) || 20)
  // Discover clean facet chips from top relevant hits, but filter & preserve active selections across all relevant hits
  // so live re-ranking never evicts a user's chosen category chip or resets it back to "All".
  const allRelevant = contentMatches
    .filter(p => Boolean(p.content) || Boolean(p.v3 && p.v3.rank > 0))
  const pagesWithTitles = pages.map(p => ({
    url: p.url,
    title: p.pageTitle || p.extractedTitle || '',
    kind: p.linkFormat && p.linkFormat !== 'webpage' ? p.linkFormat : undefined,
  }))
  const matchLinkLabels = new Map()
  for (const p of pages) {
    if (!p?.url) continue
    try {
      const path = new URL(p.url).pathname.replace(/\/+$/, '') || '/'
      const raw = p.pageTitle || p.extractedTitle || p.source?.text || ''
      const anchor = raw.replace(/\s+/g, ' ').trim().slice(0, 80)
      if (anchor.length >= 2 && !/^https?:\/\//i.test(anchor) && !matchLinkLabels.has(path)) {
        matchLinkLabels.set(path, anchor)
      }
    } catch {}
  }
  const typeCounts = new Map()
  for (const p of allRelevant) {
    const b = matchTypeBucket(p)
    typeCounts.set(b, (typeCounts.get(b) || 0) + 1)
  }
  renderMatchTypeBar(typeCounts, allRelevant.length)
  const typeFiltered = selectedMatchType === 'all'
    ? allRelevant
    : allRelevant.filter(p => matchTypeBucket(p) === selectedMatchType)
  for (const p of allRelevant) {
    if (!p.title && (p.pageTitle || p.extractedTitle)) p.title = p.pageTitle || p.extractedTitle
  }
  const allGroups = annotateGroups(allRelevant, pagesWithTitles, matchScope, matchLinkLabels)
  const allGroupByKey = new Map(allGroups.map(g => [g.key, g]))
  for (const selKey of selectedMatchGroups) {
    if (allGroupByKey.has(selKey)) {
      selectedMatchGroupLabels.set(selKey, allGroupByKey.get(selKey).label)
    }
  }
  const groupCounts = new Map()
  for (const p of typeFiltered) {
    const k = p.groupKey || '/'
    groupCounts.set(k, (groupCounts.get(k) || 0) + 1)
  }
  const topForGroups = typeFiltered.slice(0, Math.max(20, maxShown))
  const topGroupCounts = new Map()
  for (const p of topForGroups) {
    const k = p.groupKey || '/'
    topGroupCounts.set(k, (topGroupCounts.get(k) || 0) + 1)
  }
  // Append-only stable chip ordering: only lock order once >=2 groups are actually visible (don't freeze seed '/' into slot 0),
  // then newly discovered groups strictly append at the end so existing chips never jump under the cursor.
  const candidateKeys = [...topGroupCounts.keys()].filter(key => allGroupByKey.has(key))
  const shouldLockOrder = seenMatchGroupOrder.length > 0 || candidateKeys.length >= 2 || selectedMatchGroups.size > 0
  if (shouldLockOrder) {
    const seenSet = new Set(seenMatchGroupOrder)
    const newcomers = candidateKeys
      .filter(key => !seenSet.has(key))
      .sort((a, b) => (topGroupCounts.get(b) - topGroupCounts.get(a)) || ((allGroupByKey.get(b)?.count || 0) - (allGroupByKey.get(a)?.count || 0)))
    for (const key of newcomers) seenMatchGroupOrder.push(key)
    for (const selKey of selectedMatchGroups) {
      if (!seenMatchGroupOrder.includes(selKey)) seenMatchGroupOrder.push(selKey)
    }
  }
  const matchGroups = (shouldLockOrder ? seenMatchGroupOrder : candidateKeys)
    .filter(key => topGroupCounts.has(key) || (groupCounts.get(key) || 0) > 0 || selectedMatchGroups.has(key))
    .map(key => allGroupByKey.get(key) || {
      key,
      label: selectedMatchGroupLabels.get(key) || key,
      count: 0,
      filesCount: 0,
    })
  renderMatchFacetBar(matchGroups, groupCounts, typeFiltered.length)
  const baseMatches = allRelevant.length ? typeFiltered : contentMatches
  const visibleMatches = selectedMatchGroups.size === 0
    ? baseMatches
    : baseMatches.filter(p => selectedMatchGroups.has(p.groupKey || '/'))
  const keepMatchesVisible = Boolean(allRelevant.length || contentMatches.length) &&
    (selectedMatchGroups.size > 0 || selectedMatchType !== 'all')
  const shownMatches = visibleMatches.slice(0, maxShown)
  lastRenderedMatchCount = shownMatches.length
  lastRenderedTopRank = shownMatches.reduce((best, p) => (Number.isFinite(p.v3?.rank) ? Math.max(best, p.v3.rank) : best), -Infinity)
  renderSection(matches, shownMatches, matchGroups.length >= 2 && selectedMatchGroups.size !== 1, keepMatchesVisible)
  const shownLeads = leadMatches.slice(0, Math.min(8, Number(resultLimit.value)))
  renderSection(leads, shownLeads)
  if (leadsWrap) leadsWrap.hidden = !shownLeads.length
  if (leadsSummary) leadsSummary.textContent = t('leadsCount', { n: shownLeads.length })
}

function releaseHoverPause() {
  isHoveringLink = false
  if (hoverPauseTimer) { clearTimeout(hoverPauseTimer); hoverPauseTimer = null }
  if (pendingDeferredRender) render(true)
}

for (const section of [matches, leads]) {
  section.addEventListener('pointermove', event => {
    const onLink = Boolean(event.target?.closest?.('li > a'))
    if (onLink) isHoveringLink = true
    else if (isHoveringLink) releaseHoverPause()
  }, { passive: true })
  section.addEventListener('mouseleave', releaseHoverPause)
}
window.addEventListener('wheel', () => { if (isHoveringLink) releaseHoverPause() }, { passive: true })

function report(error) {
  progress.textContent = t('errCannotContinue', { msg: error.message })
}

async function run(timeBudget = 0) {
  if (controller || !hasPermission || !task) return
  controller = new AbortController()
  runStartedAt = Date.now()
  render(true)
  const continuous = timeBudget === 0
  const deadline = continuous ? Infinity : runStartedAt + timeBudget - Math.min(165, Math.floor(timeBudget / 10))
  const packagedV3 = true
  const intentV3 = packagedV3 && (!task.attempts || task.neuralState) && task.useSemantic !== false
  let semanticEnabled = !packagedV3 && !intentV3 && (task.useSemantic ?? true)
  if (semanticEnabled) {
    try {
      const ready = ensureSemanticReady(msg => { if (controller) progress.textContent = msg }).then(() => true)
      semanticEnabled = await Promise.race([ready, new Promise(resolve => setTimeout(() => resolve(false), 250))])
    } catch {
      semanticEnabled = false
    }
  }
  const runPromise = (async () => {
    try {
      await navigator.locks.request(`page-graph:${id}`, { ifAvailable: true }, async lock => {
        if (!lock) throw new Error(t('errLockedOtherTab'))
        task = await loadTask(id)
        const crawlOpts = {
          timeBudget: continuous ? Infinity : Math.max(0, deadline - Date.now()),
          requestBudget: continuous ? 240 : Infinity,
          byteBudget: continuous ? 80 * 1024 * 1024 : Infinity,
          renderedSeed: task.includeCredentials === false ? null : async url => {
            const tab = (await chrome.tabs.query({})).find(t => t.url === url && !t.discarded && !t.incognito)
            const cap = await captureActiveTabSeed(tab)
            return cap?.url === url ? cap.html : null
          },
          targetTypes: task.targetTypes ?? selectedTargetTypes,
        }
        if (pendingSeed && pendingSeed.html && (!pendingSeed.url || pendingSeed.url === task.url)) {
          crawlOpts.seedHtml = pendingSeed.html
        }
        if (pendingSeed?.peerTabs?.length) {
          crawlOpts.peerTabs = pendingSeed.peerTabs
        } else {
          try {
            const seedHost = new URL(task.url).hostname
            const openTabs = await chrome.tabs.query({})
            const peers = []
            for (const t of openTabs) {
              if (!/^https?:\/\//i.test(t.url ?? '') || t.url === task.url) continue
              try {
                if (isSameSiteHost(new URL(t.url).hostname, seedHost)) {
                  peers.push({ url: t.url, title: t.title ?? '' })
                  if (peers.length >= 12) break
                }
              } catch {}
            }
            if (peers.length) crawlOpts.peerTabs = peers
          } catch {}
        }
        pendingSeed = null
        if (semanticEnabled) {
          crawlOpts.querySignals = await analyzeQueryWithSemantic(task.label).catch(() => null)
          crawlOpts.scoreLinks = items => scoreWithSemantic(task.label, items, 'desc')
          crawlOpts.scorePages = items => scoreWithSemantic(task.label, items, 'text')
        }
        if (intentV3 && (!task.attempts || task.neuralState)) {
          try {
            if (controller) progress.textContent = t('loadingModel')
            const {openBundle} = await import('./neural-search.mjs')
            crawlOpts.neural = await openBundle({seed:task.url,contextAt:task.createdAt,resume:task.neuralState,query:task.label??task.query,requests:null,ms:timeBudget,lowSpecMode:Boolean(lowSpec?.checked),onProgress:handleModelProgress})
            if (modelProgress) modelProgress.hidden = true
          } catch (err) {
            if (modelProgress) modelProgress.hidden = true
            task.v3Fallback = true
            task.v3Error = String(err?.message ?? err)
            task.v3FallbackReason = err?.code === 'NO_WEBGPU' || /NO_WEBGPU/.test(task.v3Error) ? 'no_webgpu' : 'load_error'
            if (task.v3FallbackReason === 'no_webgpu') {
              delete crawlOpts.querySignals
              delete crawlOpts.scoreLinks
              delete crawlOpts.scorePages
              if (controller) progress.textContent = t('noWebGpuFallback')
            }
            console.warn('Turn the Page neural bundle load failed, falling back:', err)
          }
        }
        crawlOpts.timeBudget = continuous ? Infinity : Math.max(0, deadline - Date.now())
        try {
          await crawl(task, controller.signal, () => render(false), crawlOpts)
        } finally {
          maybeShowLowSpecTip(crawlOpts.neural?.perf?.())
          await crawlOpts.neural?.close()
        }
      })
    } catch (error) {
      controller = null
      render(true)
      report(error)
      return
    }
    controller = null
    render(true)
  })()
  activeRun = runPromise
  try {
    await runPromise
  } finally {
    if (activeRun === runPromise) activeRun = null
  }
}

start.onclick = async () => {
  try {
    if (!hasPermission) hasPermission = await requestCurrentHostPermission()
    if (hasPermission) await run(Number(duration.value))
    else render(true)
  } catch (error) {
    report(error)
  }
}
pause.onclick = () => controller?.abort('pause')
stop.onclick = () => controller?.abort('cancel')
depth.onchange = async () => {
  if (!task) return
  try {
    await navigator.locks.request(`page-graph:${id}`, { ifAvailable: true }, async lock => {
      if (!lock) throw new Error(t('errLockedOtherTab'))
      const value = Number(depth.value)
      task = await loadTask(id)
      task.maxDepth = value
      await saveTask(task)
    })
    render(true)
  } catch (error) {
    render(true)
    report(error)
  }
}
auth.onchange = async () => {
  if (!task) return
  try {
    await navigator.locks.request(`page-graph:${id}`, { ifAvailable: true }, async lock => {
      if (!lock) throw new Error(t('errLockedOtherTab'))
      const checked = auth.checked
      task = await loadTask(id)
      task.includeCredentials = checked
      await saveTask(task)
    })
    render(true)
  } catch (error) {
    render(true)
    report(error)
  }
}
semantic.onchange = async () => {
  if (!task) return
  try {
    await navigator.locks.request(`page-graph:${id}`, { ifAvailable: true }, async lock => {
      if (!lock) throw new Error(t('errLockedOtherTab'))
      const checked = semantic.checked
      task = await loadTask(id)
      task.useSemantic = checked
      await saveTask(task)
    })
    render(true)
  } catch (error) {
    render(true)
    report(error)
  }
}
chrome.permissions.onRemoved.addListener(async () => {
  hasPermission = await hasCurrentHostPermission()
  await refreshAllSitesPermission()
  if (!hasPermission) controller?.abort('permission')
  if (task) render(true)
})

async function captureActiveTabSeed(tab) {
  if (!tab?.id || !/^https?:\/\//i.test(tab.url ?? '')) return null
  try {
    const [{ result } = {}] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => ({
        url: location.href,
        html: document.documentElement?.outerHTML?.slice(0, 1_500_000) ?? '',
      }),
    })
    if (!result?.html) return null
    const resolvedUrl = pageUrl(result.url) || pageUrl(tab.url)
    return resolvedUrl ? { url: resolvedUrl, html: result.html } : null
  } catch {
    return null
  }
}

async function findSearchableTab() {
  const tabs = await chrome.tabs.query({ lastFocusedWindow: true })
  return tabs.find(t => t.active && /^https?:\/\//i.test(t.url ?? '')) ??
    tabs.find(t => /^https?:\/\//i.test(t.url ?? '')) ??
    (await chrome.tabs.query({})).find(t => t.active && /^https?:\/\//i.test(t.url ?? '')) ??
    null
}

async function refreshActiveTabSeed() {
  if (!isSidePanelMode || controller) return
  const tab = await findSearchableTab()
  const url = pageUrl(tab?.url)
  if (url) {
    seed.href = url
    seed.textContent = url
    if (!task) progress.textContent = t('promptIdle')
  } else {
    seed.removeAttribute('href')
    seed.textContent = ''
    if (!task) progress.textContent = t('promptNeedHttp')
  }
}

if (isSidePanelMode) {
  document.body.classList.add('side-panel')
  const drawer = document.querySelector('#siteGrep')
  const modeBar = document.querySelector('#modeBar')
  const scanAtt = document.querySelector('#scanAttachments')
  drawer.hidden = false
  drawer.classList.add('mode-driven')
  if (modeBar) modeBar.hidden = false
  const syncModeButtons = () => {
    if (!modeBar) return
    const activeMode = !drawer.open ? 'smart' : (scanAtt?.checked ? 'files' : 'batch')
    for (const btn of modeBar.querySelectorAll('.mode-btn')) {
      const isActive = btn.dataset.mode === activeMode
      btn.classList.toggle('active', isActive)
      btn.setAttribute('aria-selected', String(isActive))
    }
  }
  drawer.addEventListener('toggle', async () => {
    syncModeButtons()
    if (!drawer.open) return
    const {mountScan} = await import('./site-panel.mjs')
    mountScan(drawer,auth)
  })
  scanAtt?.addEventListener('change', syncModeButtons)
  modeBar?.addEventListener('click', async event => {
    const btn = event.target.closest('.mode-btn[data-mode]')
    if (!btn) return
    const mode = btn.dataset.mode
    if (mode === 'smart') {
      drawer.open = false
      syncModeButtons()
      queryInput?.focus()
      return
    }
    const wantFiles = mode === 'files'
    drawer.open = true
    if (scanAtt && scanAtt.checked !== wantFiles) {
      scanAtt.checked = wantFiles
      scanAtt.dispatchEvent(new Event('change'))
    }
    syncModeButtons()
    const {mountScan} = await import('./site-panel.mjs')
    mountScan(drawer, auth)
  })
  searchForm.hidden = false
  chrome.tabs.onActivated?.addListener(() => { if (!task) refreshActiveTabSeed().catch(() => {}) })
  chrome.tabs.onUpdated?.addListener((_, info, tab) => {
    if (!task && tab?.active && info.url) refreshActiveTabSeed().catch(() => {})
  })
  let submitSeq = 0
  searchForm.onsubmit = async event => {
    event.preventDefault()
    const query = queryInput.value.trim()
    if (!query) return
    const mySeq = ++submitSeq
    if (controller) {
      controller.abort('cancel')
      try { await activeRun } catch {}
    }
    if (mySeq !== submitSeq) return
    const tab = await findSearchableTab()
    if (mySeq !== submitSeq) return
    let captured = await captureActiveTabSeed(tab)
    if (mySeq !== submitSeq) return
    const url = captured?.url || pageUrl(tab?.url)
    if (!url) {
      progress.textContent = t('promptNotSearchable')
      return
    }
    id = crypto.randomUUID()
    task = createTask(id, query, url, selectedTargetTypes)
    task.includeCredentials = auth.checked
    task.useSemantic = semantic.checked
    task.maxDepth = Number(depth.value) || Number.MAX_SAFE_INTEGER
    await saveTask(task)
    if (mySeq !== submitSeq) return
    hasPermission = await hasCurrentHostPermission()
    if (!hasPermission) hasPermission = await requestCurrentHostPermission()
    if (mySeq !== submitSeq) return
    if (!captured && hasPermission) captured = await captureActiveTabSeed(tab)
    if (mySeq !== submitSeq) return
    if (controller) {
      controller.abort('cancel')
      try { await activeRun } catch {}
    }
    if (mySeq !== submitSeq) return
    pendingSeed = captured && captured.url === task.url ? captured : null
    render(true)
    if (hasPermission) await run(Number(duration.value))
  }
}

async function initialize() {
  await refreshAllSitesPermission()
  refreshModelStoreStatus().catch(() => {})
  if (!id) {
    await refreshActiveTabSeed()
    return
  }
  task = await loadTask(id)
  const existing = Boolean(task)
  if (!task) {
    const launch = (await chrome.storage.session.get(id))[id]
    const url = pageUrl(launch?.url)
    if (!url) {
      depth.disabled = true
      progress.textContent = t('promptOmnibox')
      return
    }
    if (launch?.seedHtml || launch?.peerTabs?.length) {
      pendingSeed = { url, html: launch.seedHtml || '', peerTabs: launch.peerTabs || [] }
    }
    task = createTask(id, launch.query, url)
    await saveTask(task)
    await chrome.storage.session.remove(id)
  }
  if (task.status === 'running') task.status = 'interrupted'
  hasPermission = await hasCurrentHostPermission()
  render(true)
  if (!existing && hasPermission) await run(Number(duration.value))
}

initialize().catch(report)
window.addEventListener('pagehide', () => { controller?.abort('cancel') })
