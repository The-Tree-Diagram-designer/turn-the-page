import { report, partition, partitionTiers, certaintyOf, shouldPublish, evidence as getEvidence } from './delivery.mjs'
import { crawl, createTask, getStepFrontier, readPageContent } from './crawler.mjs'
import { pageUrl } from './parse.mjs'
import { rank, isSameSiteHost } from './ranking.mjs'
import { formatLabel, normalizeTargetTypes } from './resource-types.mjs'
import { analyzeQueryWithSemantic, ensureSemanticReady, getSemanticBackend, scoreWithSemantic } from './semantic.mjs'
import { listTasks, loadTask, saveTask } from './storage.mjs'

function stableCandidateId(url) {
  const value = String(url ?? '')
  let a = 0x811c9dc5
  let b = 0x9e3779b9
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i)
    a = Math.imul(a ^ code, 0x01000193)
    b = Math.imul(b ^ code, 0x85ebca6b)
  }
  return `c${(a >>> 0).toString(16).padStart(8, '0')}${(b >>> 0).toString(16).padStart(8, '0')}`
}

function extractCleanedCandidate(page, maxChars = 1000) {
  const limit = Math.max(200, Math.min(4000, Number(maxChars) || 1000))
  const cachedBody = String(page.extractedText ?? page.content?.text ?? '').replace(/\s+/g, ' ').trim()
  const cleanedTitle = String(page.extractedTitle ?? page.content?.title ?? page.title ?? '').trim()
  if (cachedBody) {
    const truncated = cachedBody.length > limit
    return {
      cleanedTitle,
      cleanedContent: truncated ? cachedBody.slice(0, limit) + '…' : cachedBody,
      contentSource: 'cached_cleaned',
      contentTruncated: truncated,
    }
  }
  const fallback = String(page.source?.text ?? page.linkDesc ?? '').replace(/\s+/g, ' ').trim()
  const truncated = fallback.length > limit
  return {
    cleanedTitle,
    cleanedContent: truncated ? fallback.slice(0, limit) + '…' : fallback,
    contentSource: fallback ? 'snippet_only' : 'empty',
    contentTruncated: truncated,
  }
}

function formatTaskResults(task, {
  topK = 15, offset = 0, semanticWarming = false, targetTypes = null,
  includeCleanedContent = false, cleanedMaxChars = 1000,
} = {}) {

  const activeTypes = normalizeTargetTypes(targetTypes ?? task.targetTypes)
  const ranked = rank(task, { targetTypes: activeTypes })
  const { answers, candidates, leads: leadMatches, excluded, matches:contentMatches } = partitionTiers(ranked)
  const limit = Math.max(1, Math.min(50, Number(topK) || 15))
  const start = Math.max(0, Number(offset) || 0)

  let seedHost = ''
  try { seedHost = new URL(task.url).hostname } catch {}
  const seedPage = task.pages?.[task.url]
  const discoveredCount = Object.keys(task.pages ?? {}).length
  const fetchedCount = Object.values(task.pages ?? {}).filter(p => p.state === 'done' && p.content && !p.alias).length
  const seedBlocked = Boolean(seedPage?.state === 'skipped' || ((task.attempts ?? 0) <= 1 && discoveredCount <= 1))

  const compact = (list, baseRank) => list.map((p, idx) => {
    let isCrossSite = false
    if (seedHost) {
      try { isCrossSite = !isSameSiteHost(new URL(p.url).hostname, seedHost) } catch {}
    }
    const row = {
      rank: baseRank + idx + 1,
      score: p.v3?.rank ?? p.score,
      ...(p.v3 ? {model:p.v3} : {}),
      depth: p.depth,
      url: p.url,
      isCrossSite,
      linkCategory: p.linkCategory ?? 'docs',
      linkFormat: p.linkFormat ?? 'webpage',
      typeLabel: formatLabel(p.linkFormat ?? 'webpage'),
      isLeafResource: Boolean(p.skipFetch),
      ...getEvidence(p, task.query),
      sourceUrl: p.source?.url ?? p.parent ?? null,
    }
    if (p.fastForwardSteps?.length) row.fastForwardSteps=p.fastForwardSteps
    if (includeCleanedContent) {
      const visible=task.neuralState?.collections?.[0]?.find(q=>q.url===p.url)
      const cleaned=visible?{...p,extractedTitle:visible.titles[0],extractedText:[...visible.titles,...visible.headings,...visible.paragraphs].join(' ')}:p
      Object.assign(row,extractCleanedCandidate(cleaned,cleanedMaxChars))
    }
    row.tier=p.tier??(p.isPrimaryMatch?'candidate':'lead')
    row.confidence=p.v3?.confidence??null
    return row
  })

  const topMatch = contentMatches[0]
  let recommendedAction = 'read_top_match'
  if (seedBlocked || (task.isPrivatePage && contentMatches.length === 0)) {
    recommendedAction = 'need_user_tab_or_auth'
  } else if (contentMatches.length === 0 && leadMatches.length > 0) {
    recommendedAction = 'expand_search'
  } else if (contentMatches.length === 0) {
    recommendedAction = 'refine_query'
  } else if (topMatch?.skipFetch) {
    recommendedAction = 'open_leaf_or_answer'
  }

  return {
    ok: true,
    taskId: task.id,
    localContext: task.localContext??null,
    query: task.label ?? task.query,
    seedUrl: task.url,
    targetTypes: activeTypes,
    status: task.status,
    semanticBackend: semanticWarmed ? (getSemanticBackend() || null) : null,
    semanticWarming,
    bodyBytes: task.bodyBytes ?? 0,
    revision: task.revision ?? 0,
    certainty: certaintyOf(contentMatches),
    fallback: Boolean(task.v3Fallback),
    v3Error: task.v3Error ?? null,
    seedBlocked,
    seedIsJsShell: Boolean(task.seedIsJsShell),
    conflictProbes: task.conflictProbes ?? [],
    lowSpecMode: Boolean(task.lowSpecMode),
    gpuPerf: task.gpuPerf ?? null,
    v3FallbackReason: task.v3FallbackReason ?? null,
    isPrivatePage: Boolean(task.isPrivatePage),
    recommendedAction,
    attempts: task.attempts ?? 0,
    discoveredCount,
    fetchedCount,
    totalMatches: contentMatches.length,
    totalAnswers: answers.length,
    totalCandidates: candidates.length,
    totalLeads: leadMatches.length,
    totalExcluded: excluded.length,
    offset: start,
    stepMode: Boolean(task.stepMode),
    frontierOrder: 'crawl_priority',
    allowSiteSearch: task.allowSiteSearch !== false,
    stepRound: task.stepRound ?? null,
    frontierCount: Object.values(task.pages ?? {}).filter(p =>
      p.state === 'queued' && !p.alias && !p.skipFetch && p.depth <= task.maxDepth).length,
    matches: compact(contentMatches.slice(start, start + limit), start),
    leads: compact(leadMatches.slice(0, Math.min(8, limit)), 0),
  }
}

function formatTaskFrontier(task, { topK = 500, offset = 0 } = {}) {
  const limit = Math.max(1, Math.min(500, Number(topK) || 500))
  const start = Math.max(0, Number(offset) || 0)
  const ranked = rank(task)
  const scoreByUrl = new Map(ranked.map(page => [page.url, page.score]))
  const pages = getStepFrontier(task, { includeSignals: true })
  return {
    ok: true,
    taskId: task.id,
    stepMode: Boolean(task.stepMode),
    order: 'crawl_priority',
    stepRound: task.stepRound ?? null,
    timing: task.timing ?? [],
    total: pages.length,
    offset: start,
    frontier: pages.slice(start, start + limit).map(page => {
      const parentUrl = page.parent ?? page.source?.url ?? null
      const parent = parentUrl ? task.pages[parentUrl] : null
      let visibleTitleHint = ''
      try {
        visibleTitleHint = decodeURIComponent(new URL(page.url).pathname.split('/').filter(Boolean).at(-1) ?? '')
          .replace(/[_-]+/g, ' ').slice(0, 240)
      } catch {}
      return {
        candidate_id: stableCandidateId(page.url),
        url: page.url,
        visible_title_hint: visibleTitleHint,
        anchor_text: String(page.linkDesc ?? page.source?.text ?? '').slice(0, 500),
        source_url: parentUrl,
        source_title: parent?.extractedTitle || parent?.content?.title || '',
        depth: page.depth ?? null,
        link_category: page.linkCategory ?? null,
        link_format: page.linkFormat ?? null,
        pgs_score: scoreByUrl.get(page.url) ?? null,
        pgs_source_score: page.source?.score ?? null,
        algorithm_scores: page.frontierSignals ?? null,
      }
    }),
  }
}

function formatTaskExport(task, { offset = 0, limit = 250, maxTextChars = 2_000 } = {}) {
  const pages = Object.values(task.pages ?? {})
  const start = Math.max(0, Number(offset) || 0)
  const pageLimit = Math.max(1, Math.min(500, Number(limit) || 250))
  const textLimit = Math.max(0, Math.min(12_000, Number(maxTextChars) || 2_000))
  const scoreByUrl = new Map(rank(task).map(page => [page.url, page.score]))
  const compact = pages.slice(start, start + pageLimit).map(page => ({
    url: page.url,
    title: page.extractedTitle || page.content?.title || page.title || '',
    depth: page.depth ?? null,
    state: page.state ?? 'unknown',
    parent: page.parent ?? null,
    alias: page.alias ?? null,
    linkCategory: page.linkCategory ?? 'docs',
    linkFormat: page.linkFormat ?? 'webpage',
    skipFetch: Boolean(page.skipFetch),
    linkDesc: String(page.linkDesc ?? '').slice(0, 1_000),
    source: page.source ? {
      url: page.source.url ?? null,
      score: page.source.score ?? null,
      text: String(page.source.text ?? '').slice(0, 1_000),
      siteSearch: Boolean(page.source.siteSearch),
    } : null,
    content: page.content || page.extractedText != null ? {
      title: page.extractedTitle || page.content?.title || page.title || '',
      text: String(page.extractedText ?? page.content?.text ?? '').slice(0, textLimit),
      score: page.content?.score ?? null,
    } : null,
    semanticLinkScore: page.semanticLinkScore ?? null,
    semanticContentScore: page.semanticContentScore ?? null,
    pgsScore: scoreByUrl.get(page.url) ?? null,
  }))
  return {
    ok: true,
    task: {
      taskId: task.id,
      query: task.label ?? task.query ?? '',
      seedUrl: task.url ?? '',
      status: task.status ?? 'unknown',
      attempts: task.attempts ?? 0,
      maxDepth: task.maxDepth ?? null,
      stepMode: Boolean(task.stepMode),
      allowSiteSearch: task.allowSiteSearch !== false,
      stepRound: task.stepRound ?? null,
      targetTypes: task.targetTypes ?? ['all'],
      createdAt: task.createdAt ?? null,
      updatedAt: task.updatedAt ?? null,
      stepRequests: task.stepRequests ?? [],
    },
    pageCount: pages.length,
    offset: start,
    pages: compact,
  }
}

let semanticWarmed = false
let lastStage = 'idle'
let lastSemanticStatus = ''

const snapshots = new WeakMap()
const live = new Map()
function publish(task) {
  const snapshot = formatTaskResults(task, {topK: task.eventLimit ?? 5})
  const sink = snapshots.get(task)
  if (sink) sink(snapshot)
  const progress = report({matches:snapshot.matches.filter(p=>p.model?.report)},task.notified,0)
  const { emit, signature } = shouldPublish(task, snapshot, progress)
  if (!emit) return
  task.notified = progress.results
  task.lastSignature = signature
  task.lastStatus = task.status
  task.revision = (task.revision ?? 0) + 1
  const events = task.events ??= []
  events.push({revision:task.revision, elapsedMs:Date.now()-task.createdAt, status:task.status,
    matches:snapshot.matches, highlights:progress.results, notify:progress.notify, certainty:snapshot.certainty})
  if (events.length>16) events.shift()
}

// Include startup and leave room for formatting, storage save, and native messaging so strict wall-clock stays <= ms.
function searchDeadline(start, ms) {
  return ms === 0 ? Infinity : start + ms - Math.min(340, Math.floor(ms / 7))
}

const packagedV3 = true
const draining = new Set()
const ticketTasks = new Map()
async function runCrawlForTask(task, options) {
  // Wait briefly for recently expired foreground searches, but never stall the next task indefinitely.
  if (packagedV3 && !options.stepMode && task.useSemantic !== false && draining.size) {
    let drainTimer
    await Promise.race([
      Promise.allSettled([...draining]),
      new Promise(r => { drainTimer = setTimeout(r, 350) }),
    ]).finally(() => clearTimeout(drainTimer))
  }
  const ctl = new AbortController()
  live.set(task.id, {ctl,task})
  try {
    return await executeCrawl(task, {...options,signal:ctl.signal})
  } finally {
    live.delete(task.id)
    publish(task)
    await saveTask(task)
  }
}

async function executeCrawl(task, {
  signal, byteBudget, startedAt = Date.now(), useActiveTabDom = true,
  timeBudgetMs = 5_000, seedHtml = null, peerTabs = null, semanticWaitMs = 8_000,
  requestBudget, selectedUrls = null, stepMode = false,
  allowSiteSearch = false,
} = {}) {
  if (!Number.isSafeInteger(timeBudgetMs) || timeBudgetMs<0) throw Error('无效时间预算')
  const deadline = searchDeadline(startedAt, timeBudgetMs)
  if (Date.now() >= deadline) { task.status = "timeBudget"; return {} }
  let neural = null

  if (packagedV3 && !stepMode && (!task.attempts || task.neuralState) && task.useSemantic !== false) {
    try {
      const {openBundle} = await import('./neural-search.mjs')
      neural = await openBundle({seed:task.url,contextAt:task.createdAt,resume:task.neuralState,query:task.label??task.query,requests:requestBudget??null,ms:timeBudgetMs,lowSpecMode:Boolean(task.lowSpecMode)})
      task.localContext=neural.contextInfo
    } catch (err) {
      task.v3Fallback = true
      task.v3Error = String(err?.message ?? err)
      task.v3FallbackReason = err?.code === 'NO_WEBGPU' || /NO_WEBGPU/.test(task.v3Error) ? 'no_webgpu' : 'load_error'
    }
  }
  // In self-contained packaged builds, NEVER fall back to legacy Hugging Face E5 downloads
  // (including stepMode, NO_WEBGPU, or neural load failure). Stay 100% offline.
  let semanticEnabled = !packagedV3 && !neural && task.v3FallbackReason !== 'no_webgpu' && (task.useSemantic ?? true)
  let semanticWarming = false
  if (semanticEnabled && !semanticWarmed) {
    lastStage = 'ensureSemanticReady'
    const readyPromise = ensureSemanticReady(status => {
      lastSemanticStatus = status
    }).then(() => {
      semanticWarmed = true
      lastSemanticStatus = 'ready'
      return true
    })
    // Allow slow cold HF downloads to continue warming inside the offscreen document
    // instead of blocking or timing out the caller beyond semanticWaitMs.
    readyPromise.catch(err => {
      lastSemanticStatus = `failed: ${err?.message ?? err}`
    })
    try {
      const waitMs = Math.min(250,Math.max(0, Number(semanticWaitMs) || 0))
      const warmed = await Promise.race([
        readyPromise,
        new Promise(resolve => setTimeout(() => resolve(false), waitMs)),
      ])
      if (!warmed) {
        semanticEnabled = false
        semanticWarming = true
      }
    } catch {
      semanticEnabled = false
    }
  }
  lastStage = 'crawl'
  const crawlOpts = {
    timeBudget: Math.max(0,deadline-Date.now()),
    byteBudget,
    requestBudget,
    includeCredentials: task.includeCredentials ?? true,
    targetTypes: task.targetTypes ?? ['all'],
    seedHtml,
    renderedSeed: useActiveTabDom && task.includeCredentials !== false && !stepMode
      ? url => chrome.runtime.sendMessage({action:'renderedSeed', url}) : null,
    peerTabs: stepMode ? null : peerTabs,
    selectedUrls,
    stepMode,
    allowSiteSearch,
  }
  if (semanticEnabled) {
    crawlOpts.querySignals = await analyzeQueryWithSemantic(task.label).catch(() => null)
    const timed = kind => async items => {
      const started = performance.now()
      const result = await scoreWithSemantic(task.label, items, kind)
      if (stepMode) {
        const samples = task.timing ??= []
        samples.push({kind, ms: performance.now() - started, count: items.length ?? items.size})
        if (samples.length > 64) samples.shift()
      }
      return result
    }
    crawlOpts.scoreLinks = timed('desc')
    crawlOpts.scorePages = timed('text')
  }
  crawlOpts.timeBudget = Math.max(0, deadline-Date.now())
  try {
    await crawl(task, signal, () => publish(task), {...crawlOpts,neural})
  } finally {
    if (neural?.perf) task.gpuPerf = neural.perf()
    await neural?.close()
  }
  lastStage = 'done'
  return { semanticWarming }
}

async function handleAction(action, params = {}) {
  if (['scan_site','site_status','stop_site_scan','clear_site_cache','grep_cache','read_cached'].includes(action)) {
    const {siteAction} = await import('./site-grep.mjs')
    return siteAction(action,params)
  }
  switch (action) {
    case 'control': {
      const {taskId,operation} = params
      if (!taskId || !['pause','cancel','resume','events'].includes(operation)) return {ok:false,error:'操作无效'}
      const active = live.get(taskId)
      if (operation === 'events') {
        const t = active?.task ?? await loadTask(taskId)
        if (!t) return {ok:false,error:'任务不存在'}
        const since = Number(params.since ?? 0)
        if (!Number.isSafeInteger(since) || since<0) return {ok:false,error:'版本非法'}
        const events = (t.events ?? []).filter(e => e.revision > since)
        return {ok:true,taskId,status:t.status,revision:t.revision ?? 0,
                reset:events.length>0 && events[0].revision>since+1,events}
      }
      if (active && operation !== 'resume') active.ctl.abort(operation)
      return navigator.locks.request('page-graph:'+taskId,async()=>{
        const t=await loadTask(taskId)
        if (active && operation==='cancel' && t?.status==='cancelled') return formatTaskResults(t,{topK:params.topK})
        if (!t || t.status==='cancelled') return {ok:false,error:'任务已取消或不存在'}
        if (operation==='resume') {
          if (t.status!=='paused' && t.status!=='interrupted') return {ok:false,error:'任务未暂停'}
          if (t.stepMode) t.status='stepPaused'
          else await runCrawlForTask(t,{timeBudgetMs:params.timeBudgetMs ?? 5000,
            byteBudget:params.byteBudget, requestBudget:params.requestBudget,allowSiteSearch:t.allowSiteSearch})
        } else t.status=operation==='pause'?'paused':'cancelled'
        publish(t)
        await saveTask(t)
        return formatTaskResults(t,{topK:params.topK})
      })
    }
    case 'site_ready': return {ok:true}
    case 'panel_snapshot': {
      const {panelSnapshot}=await import('./site-grep.mjs')
      return panelSnapshot(params.url,params.auth,params.includeAttachments)
    }
    case 'abort_ticket': {
      const tid = ticketTasks.get(params.ticket)
      if (tid) live.get(tid)?.ctl.abort('timeBudget')
      return { ok: true }
    }
    case 'ping': {
      return {
        ok: true,
        semanticBackend: semanticWarmed ? (getSemanticBackend() || null) : 'uninitialized',
        semanticReady: semanticWarmed,
        lastStage,
        lastSemanticStatus,
      }
    }
    case 'search': {
      const startedAt = params.startedAt ?? Date.now()
      const query = String(params.query ?? '').trim()
      if (!query) return { ok: false, error: 'query is required' }
      const seedUrl = pageUrl(params.url)
      if (!seedUrl) return { ok: false, error: 'Valid http/https seed url is required' }

      if (params.timeBudgetMs === 0 && !params.background && !params.stepMode)
        return {ok:false,error:'持续搜索需开启后台或逐轮模式'}
      const task = createTask(crypto.randomUUID(), query, seedUrl, params.targetTypes)
      if (params.maxDepth != null) task.maxDepth = Math.max(1, Number(params.maxDepth) || 50)
      if (params.includeCredentials != null) task.includeCredentials = Boolean(params.includeCredentials)
      if (params.useSemantic != null) task.useSemantic = Boolean(params.useSemantic)
      if (params.lowSpecMode != null) task.lowSpecMode = Boolean(params.lowSpecMode)
      task.keepCleaned=params.includeCleanedContent===true
      task.stepMode = Boolean(params.stepMode)
      task.allowSiteSearch = params.allowSiteSearch === true
      if (task.stepMode) {
        task.stepRound = 0
        task.stepRequests = []
      }
      await saveTask(task)

      task.eventLimit = Math.max(1,Math.min(10,Number(params.topK)||5))
      if (params.ticket) {
        ticketTasks.set(params.ticket, task.id)
        const { ticket, topK, offset, targetTypes, cleanedMaxChars } = params
        const includeCleanedContent = params.includeCleanedContent === true
        snapshots.set(task, current => {
          const snapshot = !offset && !includeCleanedContent && topK === task.eventLimit
            ? current : formatTaskResults(task, {topK, offset, targetTypes, includeCleanedContent, cleanedMaxChars})
          chrome.runtime.sendMessage({action:'deadlineSnapshot', ticket, snapshot}).catch(()=>{})
        })
        snapshots.get(task)(formatTaskResults(task, {topK:task.eventLimit}))
      }
      const pending = navigator.locks.request(`page-graph:${task.id}`, async () => (
        runCrawlForTask(task, {
          timeBudgetMs: params.timeBudgetMs ?? 5_000,
          startedAt, useActiveTabDom: params.useActiveTabDom ?? true,
          seedHtml: params.seedHtml || null,
          peerTabs: Array.isArray(params.peerTabs) ? params.peerTabs : null,
          requestBudget: task.stepMode ? 1 : params.requestBudget,
          byteBudget: params.byteBudget,
          selectedUrls: task.stepMode ? [seedUrl] : null,
          stepMode: task.stepMode,
          allowSiteSearch: task.allowSiteSearch,
          semanticWaitMs: params.semanticWaitMs ?? 8_000,
        })
      ))
      if (params.background) {
        pending.catch(async () => {
          task.status='interrupted'
          publish(task)
          await saveTask(task)
        })
        return {ok:true,taskId:task.id,status:'started',revision:0}
      }
      const ms = params.timeBudgetMs ?? 5000
      let timer
      const timeout = Symbol()
      // Return the current ranking even if an outstanding GPU operation cannot
      // be cancelled. Keep the lock until the controller has actually drained.
      const crawlInfo = params.stepMode || !Number.isSafeInteger(ms) || ms <= 0 || ms > 2147483647
        ? await pending
        : await Promise.race([pending, new Promise(resolve => {
            timer = setTimeout(() => resolve(timeout), Math.max(0, searchDeadline(startedAt, ms) + Math.min(40, Math.floor(ms/30)) - Date.now()))
          })]).finally(() => clearTimeout(timer))
      if (crawlInfo === timeout) {
        live.get(task.id)?.ctl.abort('timeBudget')
        draining.add(pending)
        const release = () => draining.delete(pending)
        pending.then(release, release)
      }
      if (params.ticket) ticketTasks.delete(params.ticket)
      snapshots.delete(task)
      const latest = crawlInfo === timeout ? {...task,status:'timeBudget'} : task
      return formatTaskResults(latest, {includeCleanedContent:params.includeCleanedContent===true,cleanedMaxChars:params.cleanedMaxChars,
        topK: params.topK,
        offset: params.offset,
        semanticWarming: crawlInfo?.semanticWarming,
        targetTypes: params.targetTypes,
      })
    }
    case 'expand_search': {
      const taskId = String(params.taskId ?? '').trim()
      if (!taskId) return { ok: false, error: 'taskId is required' }
      return navigator.locks.request(`page-graph:${taskId}`, async () => {
        const task = await loadTask(taskId)
        if (!task) return { ok: false, error: `Task not found: ${taskId}` }
        if (['paused','cancelled'].includes(task.status)) return {ok:false,error:'任务已暂停或取消'}
        if (task.stepMode) return { ok: false, error: 'Task is in step mode; use expand_round with selected URLs' }
        if (params.maxDepth != null) task.maxDepth = Math.max(1, Number(params.maxDepth) || 50)
        if (params.includeCredentials != null) task.includeCredentials = Boolean(params.includeCredentials)
        if (params.useSemantic != null) task.useSemantic = Boolean(params.useSemantic)
      if (params.lowSpecMode != null) task.lowSpecMode = Boolean(params.lowSpecMode)
        if (params.targetTypes != null) task.targetTypes = normalizeTargetTypes(params.targetTypes)
        await saveTask(task)
        const crawlInfo = await runCrawlForTask(task, {
          timeBudgetMs: params.timeBudgetMs ?? 30_000,
          requestBudget: params.requestBudget, byteBudget: params.byteBudget,
          allowSiteSearch: task.allowSiteSearch,
          semanticWaitMs: params.semanticWaitMs ?? 8_000,
        })
        const latest = (await loadTask(taskId)) ?? task
        return formatTaskResults(latest, {includeCleanedContent:params.includeCleanedContent===true,cleanedMaxChars:params.cleanedMaxChars,
          topK: params.topK,
          offset: params.offset,
          semanticWarming: crawlInfo?.semanticWarming,
          targetTypes: params.targetTypes,
        })
      })
    }
    case 'expand_round': {
      const taskId = String(params.taskId ?? '').trim()
      if (!taskId) return { ok: false, error: 'taskId is required' }
      return navigator.locks.request(`page-graph:${taskId}`, async () => {
        const task = await loadTask(taskId)
        if (!task) return { ok: false, error: `Task not found: ${taskId}` }
        if (['paused','cancelled'].includes(task.status)) return {ok:false,error:'任务已暂停或取消'}
        if (!task.stepMode) return { ok: false, error: 'Task was not created in step mode' }
        const requested = [...new Set((Array.isArray(params.selectedUrls) ? params.selectedUrls : [])
          .map(url => String(url ?? '').trim()).filter(Boolean))].slice(0, 50)
        if (!requested.length) return { ok: false, error: 'selectedUrls must contain at least one URL' }
        if (params.maxDepth != null) task.maxDepth = Math.max(1, Number(params.maxDepth) || task.maxDepth)
        const invalid = requested.filter(url => {
          const page = task.pages?.[url]
          return !page || page.state !== 'queued' || page.alias || page.skipFetch || page.depth > task.maxDepth
        })
        if (invalid.length) return {
          ok: false,
          error: 'selectedUrls must identify queued, fetchable frontier pages',
          invalid,
        }
        if (params.includeCredentials != null) task.includeCredentials = Boolean(params.includeCredentials)
        if (params.useSemantic != null) task.useSemantic = Boolean(params.useSemantic)
      if (params.lowSpecMode != null) task.lowSpecMode = Boolean(params.lowSpecMode)
        const roundId = Number(task.stepRound) || 0
        const crawlInfo = await runCrawlForTask(task, {
          timeBudgetMs: params.timeBudgetMs ?? 30_000,
          requestBudget: requested.length,byteBudget:params.byteBudget,
          selectedUrls: requested,
          stepMode: true,
          allowSiteSearch: task.allowSiteSearch,
          semanticWaitMs: params.semanticWaitMs ?? 8_000,
        })
        const latest = (await loadTask(taskId)) ?? task
        const requestRows = requested.map(url => ({
          url,
          state: latest.pages?.[url]?.state ?? 'unknown',
          fetched: latest.pages?.[url]?.state === 'done',
        }))
        latest.stepRound = roundId + 1
        latest.lastStep = { roundId, requested: requestRows }
        latest.stepRequests = [...(latest.stepRequests ?? []), latest.lastStep]
        await saveTask(latest)
        return {
          ...formatTaskResults(latest, {includeCleanedContent:params.includeCleanedContent===true,cleanedMaxChars:params.cleanedMaxChars, topK: params.topK, offset: params.offset }),
          semanticWarming: crawlInfo?.semanticWarming,
          lastStep: latest.lastStep,
          frontier: formatTaskFrontier(latest, { topK: params.frontierTopK }).frontier,
        }
      })
    }
    case 'get_results': {
      const taskId = String(params.taskId ?? '').trim()
      if (!taskId) return { ok: false, error: 'taskId is required' }
      const task = await loadTask(taskId)
      if (!task) return { ok: false, error: `Task not found: ${taskId}` }
      return formatTaskResults(task, {includeCleanedContent:params.includeCleanedContent===true,cleanedMaxChars:params.cleanedMaxChars,
        topK: params.topK,
        offset: params.offset,
        targetTypes: params.targetTypes,
      })
    }
    case 'get_frontier': {
      const taskId = String(params.taskId ?? '').trim()
      if (!taskId) return { ok: false, error: 'taskId is required' }
      const task = await loadTask(taskId)
      if (!task) return { ok: false, error: `Task not found: ${taskId}` }
      return formatTaskFrontier(task, { topK: params.topK, offset: params.offset })
    }
    case 'export_task': {
      const taskId = String(params.taskId ?? '').trim()
      if (!taskId) return { ok: false, error: 'taskId is required' }
      const task = await loadTask(taskId)
      if (!task) return { ok: false, error: `Task not found: ${taskId}` }
      return formatTaskExport(task, {
        offset: params.offset,
        limit: params.limit,
        maxTextChars: params.maxTextChars,
      })
    }
    case 'list_history': {
      const tasks = await listTasks(Number(params.limit) || 20)
      return { ok: true, tasks }
    }
    case 'warm_model': {
      const { warmBundle } = await import('./neural-search.mjs')
      return await warmBundle()
    }
    case 'read_page': {
      const qStr = String(params.query ?? '').trim()
      const maxChars = Math.max(500, Math.min(40_000, Number(params.maxChars) || 5_000))
      const page = await readPageContent(params.url, {
        includeCredentials: params.includeCredentials ?? true,
        timeoutMs: Math.max(1_000, Math.min(20_000, Number(params.timeoutMs) || 6_000)),
        query: qStr,
      })
      if (!page.ok) return page
      const paras = page.paragraphs ?? []
      let keptIndices = []
      if (qStr && paras.length > 0) {
        const qLow = qStr.toLowerCase()
        const qToks = [...new Set(qLow.split(/[^a-z0-9_\u4e00-\u9fff]+/i).filter(w => w.length >= 2))]
        const scored = paras.map((p, idx) => {
          const low = p.toLowerCase()
          let s = low.includes(qLow) ? 6 : 0
          for (const tok of qToks) {
            if (low.includes(tok)) s += tok.length >= 5 ? 2 : 1
          }
          return { idx, s }
        }).filter(x => x.s > 0).sort((a, b) => b.s - a.s || a.idx - b.idx)

        const picked = new Set()
        let chars = 0
        const tryAdd = idx => {
          if (idx < 0 || idx >= paras.length || picked.has(idx)) return false
          const len = Math.min(paras[idx].length, maxChars)
          if (chars + len > maxChars && picked.size > 0) return false
          picked.add(idx)
          chars += len
          return true
        }
        // Always include top-matched paragraphs + immediate neighbor context first
        for (const { idx } of scored) {
          if (!tryAdd(idx)) break
          tryAdd(idx + 1)
          tryAdd(idx - 1)
        }
        // Fill remaining budget from start of document
        for (let i = 0; i < paras.length; i++) {
          if (!tryAdd(i) && picked.size > 0 && chars >= maxChars * 0.85) break
        }
        keptIndices = [...picked].sort((a, b) => a - b)
      } else {
        let chars = 0
        for (let i = 0; i < paras.length; i++) {
          if (chars + paras[i].length > maxChars && keptIndices.length > 0) break
          keptIndices.push(i)
          chars += paras[i].length
        }
      }
      const keptParagraphs = keptIndices.map(i => paras[i].slice(0, maxChars))
      const rawLinks = Array.isArray(page.links) ? page.links : []
      return {
        ok: true,
        url: page.url,
        titles: page.titles,
        headings: page.headings.slice(0, 24),
        bestSnippet: page.bestSnippet,
        totalParagraphs: paras.length,
        truncated: keptParagraphs.length < paras.length,
        paragraphs: keptParagraphs,
        links: rawLinks.slice(0, 20),
      }
    }
    default:
      return { ok: false, error: `Unknown offscreen action: ${action}` }
  }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.target !== 'offscreen') return false
  handleAction(message.action, message.params)
    .then(result => sendResponse(result))
    .catch(err => sendResponse({ ok: false, error: err?.message ?? String(err) }))
  return true
})

// Optional background prewarm: ONLY active when bundle.experts.prewarm === true
if (location.hash !== '#site') fetch(new URL('./v3/bundle.json', import.meta.url), { redirect: 'error' })
  .then(r => (r.ok ? r.json() : null))
  .then(b => {
    if (b?.experts?.enabled && b.experts.prewarm === true) {
      return import('./neural-search.mjs').then(m => m.warmBundle()).catch(() => {})
    }
  })
  .catch(() => {})

// A panel owns only its scan. Closing it must also stop an in-flight start.
chrome.runtime.onConnect.addListener(port=>{
  if (port.name!=='site-scan' || port.sender?.url?.split('?')[0]!==chrome.runtime.getURL('results.html')) return
  let closed=false, started=false, scanId
  function cancel() {
    closed=true
    if (scanId) handleAction('stop_site_scan',{scanId}).catch(()=>{})
  }
  port.onDisconnect.addListener(cancel)
  port.onMessage.addListener(async params=>{
    if (started || closed) return
    started=true
    try {
      const {siteAction}=await import('./site-grep.mjs')
      if (closed) return
      const result=await siteAction('scan_site',{...params,background:true},true)
      scanId=result.scanId
      if (closed) cancel()
      else port.postMessage(result)
    } catch(e) {
      if (!closed) port.postMessage({ok:false,error:e.message})
    }
  })
})
