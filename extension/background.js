import { createTabNavigator } from './navigation.mjs'

const NATIVE_HOST_NAME = 'com.page_graph_search.bridge'
const ALL_ORIGINS = ['http://*/*', 'https://*/*']
const navigateToTarget = createTabNavigator(chrome)

let nativePort = null
let nativeRetryDelayMs = 2_000
let nativeRetryTimer = null
let offscreenCreatePromise = null

chrome.sidePanel?.setPanelBehavior?.({ openPanelOnActionClick: true }).catch(() => {})

const uiRaw = String(chrome.i18n?.getUILanguage?.() || '').toLowerCase().replace('_', '-')
const omniboxDesc = uiRaw.startsWith('zh-tw') || uiRaw.startsWith('zh-hk') || uiRaw.startsWith('zh-hant')
  ? '在目前網頁的連結中搜尋 %s'
  : uiRaw.startsWith('zh') ? '在当前网页的链接中搜索 %s'
  : uiRaw.startsWith('es') ? 'Buscar %s en los enlaces de este sitio'
  : uiRaw.startsWith('ja') ? 'このサイトのリンク先から %s を検索'
  : uiRaw.startsWith('ko') ? '이 사이트의 링크에서 %s 검색'
  : uiRaw.startsWith('fr') ? 'Rechercher %s dans les liens de ce site'
  : uiRaw.startsWith('de') ? 'Auf verlinkten Seiten nach %s suchen'
  : uiRaw.startsWith('pt') ? 'Pesquisar %s nos links deste site'
  : uiRaw.startsWith('ru') ? 'Искать %s по ссылкам этого сайта'
  : 'Search linked pages on this site for %s'
chrome.omnibox.setDefaultSuggestion({ description: omniboxDesc })

function cleanHostForPeer(host) {
  return String(host || '').toLowerCase().replace(/^www\d*\./, '')
}

function isSameSitePeer(hostA, hostB) {
  const a = cleanHostForPeer(hostA)
  const b = cleanHostForPeer(hostB)
  if (!a || !b) return false
  if (a === b || a.endsWith('.' + b) || b.endsWith('.' + a)) return true
  const pa = a.split('.').filter(Boolean)
  const pb = b.split('.').filter(Boolean)
  return pa.length >= 2 && pb.length >= 2 && pa.slice(-2).join('.') === pb.slice(-2).join('.')
}

async function collectPeerTabs(seedUrl) {
  try {
    const seedHost = new URL(seedUrl).hostname
    const tabs = await chrome.tabs.query({})
    const peers = []
    for (const t of tabs) {
      if (!/^https?:\/\//i.test(t.url ?? '')) continue
      try {
        const h = new URL(t.url).hostname
        if (isSameSitePeer(h, seedHost) && t.url !== seedUrl) {
          peers.push({ url: t.url, title: t.title ?? '' })
          if (peers.length >= 12) break
        }
      } catch {}
    }
    return peers
  } catch {
    return []
  }
}

async function captureTabSeed(tab) {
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
    return { url: result.url || tab.url, html: result.html }
  } catch {
    return null
  }
}

chrome.omnibox.onInputEntered.addListener(async (text, disposition) => {
  ensureNativeConnected()
  const query = text.trim()
  if (!query) return

  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true })
  const captured = await captureTabSeed(tab)
  const tabUrl = captured?.url || tab?.url || ''
  const seedHtml = captured?.html || ''
  const peerTabs = tabUrl ? await collectPeerTabs(tabUrl) : []
  const id = crypto.randomUUID()
  await chrome.storage.session.set({ [id]: { query, url: tabUrl, seedHtml, peerTabs } })
  await chrome.tabs.create({
    url: chrome.runtime.getURL(`results.html#${id}`),
    windowId: tab?.windowId,
    active: disposition !== 'newBackgroundTab',
  })
})

async function ensureOffscreen(siteOnly) {
  const contexts = await chrome.runtime.getContexts?.({
    contextTypes: ['OFFSCREEN_DOCUMENT'],
  }).catch(() => null)
  if (contexts?.length) return
  if (await chrome.offscreen.hasDocument?.().catch(() => false)) return
  if (!offscreenCreatePromise) {
    offscreenCreatePromise = chrome.offscreen.createDocument({
      url: siteOnly ? 'offscreen.html#site' : 'offscreen.html',
      reasons: ['DOM_PARSER', 'WORKERS', 'BLOBS'],
      justification: 'Run Page Graph search WebGPU semantic ranking and crawl graph indexing.',
    }).finally(() => {
      offscreenCreatePromise = null
    })
  }
  await offscreenCreatePromise
}

async function sendToOffscreen(action, params) {
  await ensureOffscreen(['site_ready','scan_site','site_status','stop_site_scan','clear_site_cache','grep_cache','read_cached'].includes(action))
  for (let attempt = 0; attempt < 12; attempt++) {
    try {
      return await chrome.runtime.sendMessage({ target: 'offscreen', action, params })
    } catch (err) {
      if (!/Receiving end does not exist/i.test(String(err?.message ?? err)) || attempt === 11) throw err
      await new Promise(r => setTimeout(r, 40))
    }
  }
}

async function hasHostPermission(targetUrl) {
  if (await chrome.permissions.contains({ origins: ALL_ORIGINS })) return true
  try {
    const originPattern = `${new URL(targetUrl).origin}/*`
    return await chrome.permissions.contains({ origins: [originPattern] })
  } catch {
    return false
  }
}

// Keep the deadline on the service worker: synchronous WASM/GPU work can
// prevent timers in the offscreen document from firing on time.
const foreground = new Map()
async function timedSearch(params) {
  const ms = params.timeBudgetMs ?? 5000
  if (params.background || params.stepMode || !Number.isSafeInteger(ms) || ms <= 0 || ms > 2147483647)
    return sendToOffscreen('search', params)
  const ticket = crypto.randomUUID()
  let timer, latest
  const cutoff = new Promise(resolve => {
    const finish = () => {
      chrome.runtime.sendMessage({ target: 'offscreen', action: 'abort_ticket', params: { ticket } }).catch(() => {})
      resolve(latest ? {...latest, status:'timeBudget', deadlineSnapshot:true}
        : {ok:false,error:'搜索时间用尽，尚未收到首批结果'})
    }
    foreground.set(ticket, snapshot => { latest = snapshot })
    timer = setTimeout(finish, Math.max(0, params.startedAt + ms - Math.min(120, Math.floor(ms/15)) - Date.now()))
  })
  try {
    return await Promise.race([sendToOffscreen('search', {...params,ticket}), cutoff])
  } finally {
    clearTimeout(timer)
    foreground.delete(ticket)
  }
}

function sameTargetPageUrl(a, b) {
  try {
    const ua = new URL(a)
    const ub = new URL(b)
    return ua.origin === ub.origin && ua.pathname === ub.pathname && ua.search === ub.search
  } catch {
    return false
  }
}

async function handleNativeCommand(msg) {
  const action = msg?.action
  const params = msg?.params ?? {}

  if (['scan_site','site_status','stop_site_scan','clear_site_cache','grep_cache','read_cached'].includes(action)) {
    if (action === 'scan_site' && !(await hasHostPermission(params.url))) return {ok:false,error:'Site access required'}
    if (action === 'grep_cache' || action === 'read_cached') {
      const status = await sendToOffscreen('site_status', {scanId:params.scanId})
      if (!status?.ok) return status
      if (!(await hasHostPermission(status.url))) return {ok:false,error:'Site access required'}
    }
    return sendToOffscreen(action, params)
  }

  if (action === 'site_ready') return sendToOffscreen(action,{})
  if (action === 'ping') {
    return sendToOffscreen('ping', {})
  }

  if (action === 'list_tabs') {
    const tabs = await chrome.tabs.query({})
    const clean = tabs
      .filter(t => /^https?:\/\//i.test(t.url ?? ''))
      .map(t => ({
        tabId: t.id,
        windowId: t.windowId,
        active: Boolean(t.active),
        title: t.title ?? '',
        url: t.url ?? '',
      }))
    return { ok: true, tabs: clean }
  }

  if (action === 'navigate') {
    const targetUrl = String(params.url ?? '').trim()
    const startUrl = String(params.startUrl ?? '').trim()
    for(const checkUrl of [targetUrl,startUrl]) if (checkUrl && !(await hasHostPermission(checkUrl))) {
      return {
        ok: false,
        needsPermission: true,
        error: 'Extension lacks host permission for this site. Please authorize site access in the extension first.',
      }
    }
    return navigateToTarget(params)
  }

  if (action === 'open_tab') {
    const res = await navigateToTarget({
      url: params.url,
      active: params.active ?? true,
      tabId: params.tabId,
      preferExistingTab: params.preferExistingTab,
      startUrl: params.startUrl,
      fastForwardSteps: params.fastForwardSteps,
      requiresFastForward: params.requiresFastForward,
    })
    if (!res.ok) return res
    return { ...res, url: res.finalUrl ?? res.requestedUrl ?? String(params.url ?? '').trim() }
  }

  if (action === 'search') {
    const startedAt = Date.now()
    let seedUrl = params.url ? String(params.url).trim() : ''
    let seedHtml = params.seedHtml || null
    let targetTab = null

    if (params.tabId != null) {
      targetTab = await chrome.tabs.get(Number(params.tabId)).catch(() => null)
      if (!targetTab) return { ok: false, error: `Tab not found: ${params.tabId}` }
      if (seedUrl && targetTab.url && !sameTargetPageUrl(targetTab.url, seedUrl)) {
        return {
          ok: false,
          error: `tabId (${params.tabId}) URL (${targetTab.url}) does not match requested url (${seedUrl})`,
        }
      }
    } else if (!seedUrl) {
      const [activeTab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true })
      targetTab = activeTab ?? null
    }

    const effectiveUseActiveTabDom = params.useActiveTabDom != null
      ? Boolean(params.useActiveTabDom)
      : params.includeCredentials !== false

    if (targetTab) {
      if (!seedUrl) seedUrl = targetTab.url ?? ''
      if (!seedHtml && targetTab.url && effectiveUseActiveTabDom) {
        const cap = await captureTabSeed(targetTab)
        if (cap?.html && (!params.url || sameTargetPageUrl(cap.url, seedUrl))) {
          seedHtml = cap.html
          if (!params.url) seedUrl = cap.url
        }
      }
    }

    if (!/^https?:\/\//i.test(seedUrl)) {
      return { ok: false, error: 'No searchable http/https tab or seed url found' }
    }
    if (!(await hasHostPermission(seedUrl))) {
      return {
        ok: false,
        needsPermission: true,
        error: 'Extension lacks host permission for this site. Click "授权并搜索" once in the Page Graph search side panel, or allow site access on all sites in chrome://extensions.',
      }
    }

    const peerTabs = effectiveUseActiveTabDom ? await collectPeerTabs(seedUrl) : []
    const res = await timedSearch({
      ...params,
      useActiveTabDom: effectiveUseActiveTabDom,
      startedAt,
      url: seedUrl,
      seedHtml,
      peerTabs,
    })
    if (res?.ok && params.openUiTab && res.taskId) {
      await chrome.tabs.create({ url: chrome.runtime.getURL(`results.html#${res.taskId}`), active: false }).catch(() => {})
    }
    return res
  }

  if (action === 'read_page') {
    const rawUrl = String(params.url ?? '').trim()
    if (!/^https?:\/\//i.test(rawUrl)) return { ok: false, error: 'Valid http/https url is required' }
    if (!(await hasHostPermission(rawUrl))) {
      return {
        ok: false,
        needsPermission: true,
        error: 'Extension lacks host permission for this site. Please authorize site access in the extension first.',
      }
    }
    return sendToOffscreen('read_page', params)
  }

  if (action === 'expand_round') {
    const selectedUrls = Array.isArray(params.selectedUrls) ? params.selectedUrls : []
    for (const rawUrl of selectedUrls) {
      const url = String(rawUrl ?? '').trim()
      if (!/^https?:\/\//i.test(url)) return { ok: false, error: `Invalid selected URL: ${url}` }
      if (!(await hasHostPermission(url))) {
        return {
          ok: false,
          needsPermission: true,
          url,
          error: 'Extension lacks host permission for this URL. Allow site access in chrome://extensions, then retry this round.',
        }
      }
    }
    return sendToOffscreen(action, params)
  }

  if (action === 'control' || action === 'expand_search' || action === 'get_results' || action === 'get_frontier' || action === 'list_history' || action === 'export_task' || action === 'warm_model') {
    return sendToOffscreen(action, params)
  }

  return { ok: false, error: `Unknown bridge action: ${action}` }
}

function scheduleNativeReconnect() {
  if (nativeRetryTimer) return
  nativeRetryTimer = setTimeout(() => {
    nativeRetryTimer = null
    ensureNativeConnected()
  }, nativeRetryDelayMs)
  nativeRetryDelayMs = Math.min(30_000, nativeRetryDelayMs * 2)
}

function ensureNativeConnected() {
  if (nativePort) return nativePort
  try {
    const port = chrome.runtime.connectNative(NATIVE_HOST_NAME)
    nativePort = port
    port.onMessage.addListener(msg => {
      if (!msg?.id) return
      nativeRetryDelayMs = 2_000
      handleNativeCommand(msg)
        .then(result => port.postMessage({ id: msg.id, result }))
        .catch(err => port.postMessage({ id: msg.id, result: { ok: false, error: err?.message ?? String(err) } }))
    })
    port.onDisconnect.addListener(() => {
      const reason = chrome.runtime.lastError?.message ?? ''
      if (nativePort === port) nativePort = null
      // Stop background retries when the optional native host manifest is not installed.
      if (!/not found/i.test(reason)) {
        scheduleNativeReconnect()
      }
    })
    return port
  } catch {
    nativePort = null
    return null
  }
}

chrome.runtime.onInstalled.addListener(() => { ensureNativeConnected() })
chrome.runtime.onStartup.addListener(() => { ensureNativeConnected() })
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.action === 'deadlineSnapshot' && _sender.url?.split('#')[0] === chrome.runtime.getURL('offscreen.html')) {
    foreground.get(msg.ticket)?.(msg.snapshot)
    sendResponse(true)
    return false
  }
  if (msg?.action === 'renderedSeed' && _sender.url?.split('#')[0] === chrome.runtime.getURL('offscreen.html')) {
    // Never navigate or read a different page, even during a redirect.
    chrome.tabs.query({}).then(async tabs => {
      const tab = tabs.find(t => t.url === msg.url && !t.discarded && !t.incognito)
      if (!tab) return null
      const cap = await captureTabSeed(tab)
      return cap?.url === msg.url ? cap.html : null
    }).then(sendResponse, () => sendResponse(null))
    return true
  }
  if (msg?.target === 'background' && msg.action==='panel_snapshot') {
    if (_sender.url !== chrome.runtime.getURL('results.html')) return false
    chrome.runtime.getContexts({contextTypes:['OFFSCREEN_DOCUMENT']}).then(async contexts=>{
      if (!contexts.length || !await hasHostPermission(msg.params.url)) return {ok:false}
      return chrome.runtime.sendMessage({target:'offscreen',action:msg.action,params:msg.params})
    }).then(sendResponse,()=>sendResponse({ok:false}))
    return true
  }
  if (msg?.target === 'background') {
    handleNativeCommand({ action: msg.action, params: msg.params })
      .then(result => sendResponse(result))
      .catch(err => sendResponse({ ok: false, error: err?.message ?? String(err) }))
    return true
  }
  if (msg?.action === 'ensure_native_bridge') {
    sendResponse({ connected: Boolean(ensureNativeConnected()) })
    return true
  }
  return false
})
ensureNativeConnected()

// Revoked site access must also invalidate existing private snapshots.
chrome.permissions.onRemoved.addListener(async permissions=>{
  if (!permissions.origins?.length) return
  const contexts=await chrome.runtime.getContexts({contextTypes:['OFFSCREEN_DOCUMENT']})
  if (contexts.length) chrome.runtime.sendMessage({target:'offscreen',action:'clear_site_cache',params:{all:true}}).catch(()=>{})
})

// Manual Fetch hides Location. Observe only while this extension scan/crawl is alive.
// An absent or delayed header never grants permission to auto-follow.
chrome.runtime.onConnect.addListener(port=>{
  const senderBase = port.sender?.url?.split(/[?#]/)[0]
  const allowedSender = senderBase === chrome.runtime.getURL('offscreen.html') ||
    senderBase === chrome.runtime.getURL('results.html')
  if (port.name!=='site-redirects' || !allowedSender) return
  const event=chrome.webRequest?.onHeadersReceived
  const initiator=chrome.runtime.getURL('').slice(0,-1)
  let origin, documentId, expectedTabId=-1, closed=false
  function observe(d) {
    if (d.initiator!==initiator || d.method!=='GET' || ![301,302,303,307,308].includes(d.statusCode)) return
    if (closed || d.tabId!==expectedTabId || (documentId && d.documentId!==documentId)) return
    if (new URL(d.url).origin!==origin) return
    const locations=(d.responseHeaders??[]).filter(h=>h.name.toLowerCase()==='location')
    if (locations.length===1 && locations[0].value) port.postMessage({url:d.url,location:locations[0].value})
  }
  port.onDisconnect.addListener(()=>{closed=true; event?.removeListener(observe)})
  port.onMessage.addListener(async data=>{
    if (origin) return
    const u=new URL(data.origin)
    if (!event || !/^https?:$/.test(u.protocol)) return port.disconnect()
    origin=u.origin
    expectedTabId=port.sender?.tab?.id ?? -1
    documentId=port.sender?.documentId ?? null
    if (!documentId && senderBase === chrome.runtime.getURL('offscreen.html')) {
      const [context]=await chrome.runtime.getContexts({contextTypes:['OFFSCREEN_DOCUMENT']})
      if (closed) return
      documentId=context?.documentId ?? null
    }
    if (!documentId) return port.disconnect()
    event.addListener(observe,{urls:[u.protocol+'//'+u.hostname+'/*'],types:['xmlhttprequest']},['responseHeaders'])
    port.postMessage({ready:true})
  })
})
