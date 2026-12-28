import { partition, partitionTiers, certaintyOf, report as reportProgress, evidence as getEvidence } from './delivery.mjs'
import { crawl, createTask, permissionsForUrl } from './crawler.mjs'
import { pageUrl } from './parse.mjs'
import { isSameSiteHost, rank } from './ranking.mjs'
import { formatLabel, normalizeTargetTypes } from './resource-types.mjs'
import { analyzeQueryWithSemantic, ensureSemanticReady, getSemanticBackend, scoreWithSemantic } from './semantic.mjs'
import { loadTask, saveTask } from './storage.mjs'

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
  if (perf?.slowGpu) lowSpecTip.hidden = false
}
enableLowSpecBtn?.addEventListener('click', () => {
  if (lowSpec) {
    lowSpec.checked = true
    localStorage.setItem('pgs-low-spec-mode', 'on')
  }
  if (lowSpecTip) lowSpecTip.hidden = true
  progress.textContent = '已开启低配加速模式，下次搜索或点击「继续深入」将自动生效。'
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
    if (progress) progress.textContent = `首次下载本地语义模型（${ev.pct}% · ${loadedMb} / ${totalMb} MB）…`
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
      modelStoreStatus.textContent = '模型状态：已内置本地模型（离线可用）'
      if (clearModelCacheBtn) clearModelCacheBtn.hidden = true
    } else if (st.mode === 'cached') {
      const mb = Math.round(st.cachedBytes / (1024 * 1024))
      modelStoreStatus.textContent = `模型状态：已缓存到本地（约 ${mb} MB）`
      if (clearModelCacheBtn) clearModelCacheBtn.hidden = false
    } else if (st.mode === 'remote') {
      modelStoreStatus.textContent = '模型状态：首次搜索时自动下载并缓存（约 426 MB）'
      if (clearModelCacheBtn) clearModelCacheBtn.hidden = st.cachedBytes <= 0
    } else {
      modelStoreStatus.textContent = '模型状态：轻量规则模式'
      if (clearModelCacheBtn) clearModelCacheBtn.hidden = true
    }
  } catch {
    modelStoreStatus.textContent = '模型状态：未知'
  }
}

clearModelCacheBtn?.addEventListener('click', async () => {
  try {
    const { clearV3ModelCache } = await import('./v3-model-store.mjs')
    await clearV3ModelCache()
    await refreshModelStoreStatus()
    if (progress) progress.textContent = '已清除本地模型缓存，下次搜索将自动重新下载。'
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
let isHoveringResults = false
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
  allowAllSites.textContent = allowed ? '已允许访问所有网站' : '允许 PGS 访问所有网站'
  allowAllSites.disabled = allowed
  siteAccessStatus.textContent = allowed
    ? 'PGS 可以搜索从当前页发现的跨站链接。'
    : '点击后由 Chrome 确认，允许 PGS 搜索跨站链接。'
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
      progress.textContent = '已允许 PGS 访问所有网站。现在可以搜索跨站链接。'
    } else {
      siteAccessStatus.textContent = 'Chrome 没有授予权限；可以稍后再点一次。'
    }
  } catch (error) {
    allowAllSites.disabled = false
    report(error)
  }
}

const status = {
  ready: '准备搜索',
  running: '正在搜索',
  complete: '已搜索所有已发现的页面',
  depth: '已达到最大深度',
  pageBudget: '已达到本轮页面数量上限',
  timeBudget: '已完成本轮极速搜索',
  paused: '已暂停，可以恢复',
  stepPaused: '逐轮搜索等待选择',
  cancelled: '已取消',
  byteBudget: '本轮网页正文额度已用尽',
  stopped: '已停止',
  interrupted: '搜索已中断，可以继续',
  permission: '需要授权访问网站',
}

function isPrivateHost(host) {
  return !host || host === 'localhost' || host === '127.0.0.1' || host === '::1' ||
    /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(host) ||
    /\.(?:local|internal|lan|home)$/i.test(host)
}

function link(url, page = null) {
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.textContent = url
  anchor.target = '_blank'
  anchor.rel = 'noopener noreferrer'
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
  toggleFormats.textContent = formatBar.hidden ? '细分格式 ▾' : '细分格式 ▴'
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

function renderSection(section, pages) {
  section.hidden = !pages.length
  section.querySelector('ol').replaceChildren(...pages.map(page => {
    const item = document.createElement('li')
    if (page.tier === 'answer') item.className = 'is-answer'
    const evidence = document.createElement('p')
    const {snippet} = getEvidence(page, task.label ?? task.query)
    const q = task.label.trim()
    const offset = snippet.toLowerCase().indexOf(q.toLowerCase())
    if (q && offset >= 0) {
      const mark = document.createElement('mark')
      mark.textContent = snippet.slice(offset, offset + q.length)
      evidence.append(snippet.slice(0, offset), mark, snippet.slice(offset + q.length))
    } else evidence.textContent = snippet
    const meta = document.createElement('p')
    meta.className = 'meta'
    if (page.linkFormat && page.linkFormat !== 'webpage') {
      const badge = document.createElement('span')
      badge.className = 'badge'
      badge.textContent = formatLabel(page.linkFormat)
      meta.append(badge)
    }
    if (page.tier === 'answer' && Number.isFinite(page.v3?.confidence)) {
      const badge = document.createElement('span')
      badge.className = 'answer-badge'
      badge.textContent = `高置信 ${(100 * page.v3.confidence).toFixed(0)}%`
      meta.append(badge)
    }
    const tierLabel = page.tier === 'answer' && Number.isFinite(page.v3?.confidence)
      ? '高置信答案'
      : page.tier === 'candidate' ? '候选' : '线索'
    meta.append(page.v3 ? `模型分 ${page.v3.rank.toFixed(2)} · 第 ${page.depth} 层 · ${tierLabel}` :
      `${page.score} 分 · 第 ${page.depth} 层 · ${tierLabel}`)
    const sourceUrl = page.source?.url ?? page.parent
    if (sourceUrl) meta.append(' · 来源 ', link(sourceUrl))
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
    const host = new URL(task.url).hostname
    if (!isPrivateHost(host) && !task.isPrivatePage) {
      googleUrl = `https://www.google.com/search?q=${encodeURIComponent(`site:${host} ${task.label}`)}`
    }
  } catch {
    googleUrl = ''
  }
  googleFallback.href = googleUrl
  googleFallback.hidden = !googleUrl
  googleBannerLink.href = googleUrl

  start.hidden = Boolean(controller) || !pending.length || task.status === 'cancelled'
  start.disabled = hasPermission && !pending.some(page => page.depth <= task.maxDepth)
  start.textContent = hasPermission ? (task.attempts ? '继续深入' : '开始搜索') : '授权并搜索'
  stop.hidden = !controller
  pause.hidden = !controller
  duration.disabled = Boolean(controller)
  if (task.status === 'paused') start.textContent = '恢复搜索'

  const inWarmup = Boolean(controller) && (Date.now() - runStartedAt < 1200) && task.attempts < 8
  const message = hasPermission
    ? (task.status === 'timeBudget' && !task.attempts ? '本轮未抓取到页面，请重试或延长搜索时长' : status[task.status])
    : status.permission
  const backendHint = (task.useSemantic ?? true) && getSemanticBackend() ? ` · ${getSemanticBackend()}` : ''
  const shellHint = task.seedIsJsShell ? ' · 检测到动态渲染页面' : ''
  const hoverHint = isHoveringResults && pendingDeferredRender ? ' · 已暂停刷新以防误触' : ''
  const { answers, candidates, leads: leadMatches, excluded, matches:contentMatches } = partitionTiers(ranked)
  const certainty = certaintyOf(contentMatches)
  const certaintyText = certainty === 'reported' ? ' · 高置信报告' : certainty === 'calibrated' ? ' · 已校准' : ''
  const reported = reportProgress({ matches: answers.map(p => ({ ...p, confidence: p.v3?.confidence })) }, task.notified, 0)
  task.notified = reported.results
  const fallbackHint = task.v3Fallback ? ` · 神经回退(${task.v3Error || 'load'})` : ''
  progress.textContent = `${message}${backendHint}${certaintyText}${fallbackHint}${shellHint} · 已尝试 ${task.attempts} 页 · 第 ${reached} 层 · 跳过 ${skipped} 页 · 答案 ${answers.length} / 候选 ${candidates.length} / 线索 ${leadMatches.length}${excluded.length ? ` / 排除 ${excluded.length}` : ''}${hoverHint}`
  googleBanner.hidden = !googleUrl

  if (!force && (inWarmup || isHoveringResults)) {
    pendingDeferredRender = true
    return
  }
  pendingDeferredRender = false
  renderSection(matches, contentMatches.slice(0, Number(resultLimit.value)))
  const shownLeads = leadMatches.slice(0, Math.min(8, Number(resultLimit.value)))
  renderSection(leads, shownLeads)
  if (leadsWrap) leadsWrap.hidden = !shownLeads.length
  if (leadsSummary) leadsSummary.textContent = `待验证线索（${shownLeads.length}）`
}

for (const section of [matches, leads]) {
  section.addEventListener('mouseenter', () => { isHoveringResults = true })
  section.addEventListener('mouseleave', () => {
    isHoveringResults = false
    if (pendingDeferredRender) render(true)
  })
}

function report(error) {
  progress.textContent = `无法继续搜索：${error.message}`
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
  let semanticEnabled = !intentV3 && (task.useSemantic ?? true)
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
        if (!lock) throw new Error('该搜索已在另一个结果页运行')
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
            if (controller) progress.textContent = '正在加载 Turn the Page 神经模型…'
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
              if (controller) progress.textContent = '当前设备暂不支持 WebGPU，已自动切换轻量快速模式…'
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
      if (!lock) throw new Error('该搜索已在另一个结果页运行')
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
      if (!lock) throw new Error('该搜索已在另一个结果页运行')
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
      if (!lock) throw new Error('该搜索已在另一个结果页运行')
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
    if (!task) progress.textContent = '输入关键词，按回车持续深入搜索（结果实时刷新，随时可点停）。'
  } else {
    seed.removeAttribute('href')
    seed.textContent = ''
    if (!task) progress.textContent = '请先切换到普通网页（http/https）再搜索。'
  }
}

if (isSidePanelMode) {
  searchForm.hidden = false
  chrome.tabs.onActivated?.addListener(() => { if (!task) refreshActiveTabSeed().catch(() => {}) })
  chrome.tabs.onUpdated?.addListener((_, info, tab) => {
    if (!task && tab?.active && info.url) refreshActiveTabSeed().catch(() => {})
  })
  searchForm.onsubmit = async event => {
    event.preventDefault()
    const query = queryInput.value.trim()
    if (!query) return
    if (controller) {
      controller.abort('cancel')
      try { await activeRun } catch {}
    }
    const tab = await findSearchableTab()
    let captured = await captureActiveTabSeed(tab)
    const url = captured?.url || pageUrl(tab?.url)
    if (!url) {
      progress.textContent = '当前标签页不是可搜索的 http/https 网页。'
      return
    }
    id = crypto.randomUUID()
    task = createTask(id, query, url, selectedTargetTypes)
    task.includeCredentials = auth.checked
    task.useSemantic = semantic.checked
    task.maxDepth = Number(depth.value) || Number.MAX_SAFE_INTEGER
    await saveTask(task)
    hasPermission = await hasCurrentHostPermission()
    if (!hasPermission) hasPermission = await requestCurrentHostPermission()
    if (!captured && hasPermission) captured = await captureActiveTabSeed(tab)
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
      progress.textContent = '请在普通网页的地址栏输入 pgs 并提交关键词。'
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
