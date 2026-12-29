import {t} from './i18n.mjs'

export function mountScan(drawer,auth) {
  if (drawer.dataset.ready) return
  drawer.dataset.ready='1'
  const el=id=>document.getElementById(id)
  const start=el('scanStart'), stop=el('scanStop'), find=el('scanFind'), regex=el('scanRegex')
  const attachments=el('scanAttachments')
  const files=r=>r.includeAttachments?' · '+t('scanFileCount',{n:r.filesIndexed,f:r.filesSkipped}):''
  const reuse=el('scanReuse')
  const stats=el('scanStats'), list=el('scanList'), hits=el('scanHits'), typeBar=el('scanTypes'), groupBar=el('scanGroups')
  let port, scanId, poll, debounce, generation=0, revision=0, source, lastResult=null, selectedType='all', selectedGroups=new Set(), selectedGroupLabels=new Map(), groupsExpanded=false, seenGroupOrder=[]
  const MAX_COLLAPSED=3
  async function call(action,params={}) {
    const r=await chrome.runtime.sendMessage({target:'background',action,params})
    if (!r?.ok) throw Error(r?.error || t('statusInterrupted'))
    return r
  }
  const kindBucket=page=>!page.kind?'webpage':page.kind==='pdf'?'pdf':'office'
  const bucketLabel=b=>b==='webpage'?t('typeWebpage'):b==='pdf'?t('typePdf'):t('typeOffice')
  function makePill(kind, key, label, count, active, titleText, cls='facet-pill') {
    const btn=document.createElement('button')
    btn.type='button'
    btn.className=cls+(active?' active':'')
    btn.dataset[kind]=key
    btn.setAttribute('aria-pressed', String(active))
    if (titleText) btn.title=titleText
    const name=document.createElement('span')
    name.className='facet-pill-label'
    name.textContent=label
    const num=document.createElement('span')
    num.className='facet-pill-count'
    num.textContent=String(count)
    btn.append(name, num)
    btn.onclick=()=>{
      if (kind==='type') {
        if (selectedType===key) return
        selectedType=key
      } else if (key==='all') {
        if (selectedGroups.size===0) return
        selectedGroups.clear()
        selectedGroupLabels.clear()
      } else if (selectedGroups.has(key)) {
        selectedGroups.delete(key)
        selectedGroupLabels.delete(key)
      } else {
        selectedGroups.add(key)
        if (label) selectedGroupLabels.set(key, label)
      }
      renderHits()
    }
    return btn
  }
  function renderHitItem(page, showTag) {
    const li=document.createElement('li'), a=document.createElement('a')
    a.href=page.url
    a.target='_blank'
    a.rel='noopener noreferrer'
    a.textContent=page.title || page.url
    if(page.kind){
      const n=page.locator
      const location=page.kind==='pdf'?t('scanPdfPage',{n}):page.kind==='pptx'?t('scanSlide',{n}):n
      a.textContent=page.kind.toUpperCase()+' · '+location+' — '+a.textContent
      if(page.kind==='pdf') a.hash='page='+n
    }
    if (showTag && page.groupLabel) {
      const tag=document.createElement('span')
      tag.className='facet-tag'
      tag.textContent=page.groupLabel
      li.append(tag)
    }
    const snip=document.createElement('p')
    snip.className='scan-snippet'
    snip.textContent=page.snippet || ''
    li.append(a,snip)
    return li
  }
  function renderHits() {
    list.replaceChildren()
    if (!lastResult) {
      if (typeBar) { typeBar.replaceChildren(); typeBar.hidden=true }
      if (groupBar) { groupBar.replaceChildren(); groupBar.hidden=true }
      return
    }
    const r=lastResult
    const typeCounts=new Map()
    for (const page of r.matches) {
      const b=kindBucket(page)
      typeCounts.set(b, (typeCounts.get(b)||0)+1)
    }
    const typeKeys=['webpage','pdf','office'].filter(k=>typeCounts.has(k) || selectedType===k)
    const hasTypes=typeKeys.length>=2 || selectedType!=='all'
    if (typeBar) {
      typeBar.replaceChildren()
      typeBar.hidden=!hasTypes
      if (hasTypes) {
        typeBar.append(makePill('type', 'all', t('tabAll'), r.total, selectedType==='all', '', 'facet-tab'))
        for (const k of typeKeys) {
          typeBar.append(makePill('type', k, bucketLabel(k), typeCounts.get(k)||0, selectedType===k, '', 'facet-tab'))
        }
      }
    }
    const afterType=selectedType==='all' ? r.matches : r.matches.filter(p=>kindBucket(p)===selectedType)
    const rawGroups=Array.isArray(r.groups) ? r.groups : []
    const byKey=new Map(rawGroups.map(g=>[g.key,g]))
    const seen=new Set(seenGroupOrder)
    for (const g of rawGroups) {
      if (!seen.has(g.key)) { seenGroupOrder.push(g.key); seen.add(g.key) }
    }
    for (const selKey of selectedGroups) {
      if (!seen.has(selKey)) { seenGroupOrder.push(selKey); seen.add(selKey) }
      const matched=byKey.get(selKey)
      if (matched) selectedGroupLabels.set(selKey, matched.label)
    }
    const groups=seenGroupOrder
      .filter(k=>byKey.has(k) || selectedGroups.has(k))
      .map(k=>byKey.get(k) || {key:k, label:selectedGroupLabels.get(k) || k, count:0, filesCount:0})
    const hasGroups=groups.length>=2 || selectedGroups.size>0
    const groupCounts=new Map()
    for (const page of afterType) {
      const key=page.groupKey || '/'
      groupCounts.set(key, (groupCounts.get(key)||0)+1)
    }
    const visible=selectedGroups.size===0
      ? afterType
      : afterType.filter(p=>selectedGroups.has(p.groupKey||'/'))
    hits.textContent=t(r.includeAttachments?'scanSources':'scanHits',{n:visible.length})+
      (hasGroups && selectedGroups.size===0 ? ' · '+t('scanGroupCount',{g:groups.length}) : '')
    if (groupBar) {
      groupBar.replaceChildren()
      const nonEmpty=hasGroups ? groups.filter(g=>(groupCounts.get(g.key)||0)>0 || selectedGroups.has(g.key)) : []
      groupBar.hidden=nonEmpty.length<2 && selectedGroups.size===0
      groupBar.classList.toggle('is-expanded', groupsExpanded)
      if (!groupBar.hidden) {
        groupBar.append(makePill('group', 'all', t('tabAll'), afterType.length, selectedGroups.size===0))
        const shouldCollapse=!groupsExpanded && nonEmpty.length>MAX_COLLAPSED+1
        const shown=shouldCollapse ? nonEmpty.slice(0, MAX_COLLAPSED) : nonEmpty
        if (shouldCollapse && selectedGroups.size>0) {
          for (const selKey of selectedGroups) {
            if (!shown.some(g=>g.key===selKey)) {
              const sel=nonEmpty.find(g=>g.key===selKey)
              if (sel) shown.push(sel)
            }
          }
        }
        for (const g of shown) {
          groupBar.append(makePill('group', g.key, g.label, groupCounts.get(g.key)||0, selectedGroups.has(g.key), g.key))
        }
        const hiddenCount=nonEmpty.length-shown.length
        if (hiddenCount>0 || (groupsExpanded && nonEmpty.length>MAX_COLLAPSED+1)) {
          const more=document.createElement('button')
          more.type='button'
          more.className='facet-pill facet-more'
          more.textContent=groupsExpanded ? t('lessBtn') : `+${hiddenCount} ▾`
          more.onclick=()=>{ groupsExpanded=!groupsExpanded; renderHits() }
          groupBar.append(more)
        }
      }
    }
    const showTag=hasGroups && selectedGroups.size!==1
    for (const page of visible) list.append(renderHitItem(page, showTag))
  }
  function filter(preserveSelection=false) {
    const id=++revision
    clearTimeout(debounce)
    if (!preserveSelection) {
      lastResult=null
      selectedType='all'
      selectedGroups=new Set()
      selectedGroupLabels=new Map()
      groupsExpanded=false
      seenGroupOrder=[]
      list.replaceChildren()
      if (typeBar) { typeBar.replaceChildren(); typeBar.hidden=true }
      if (groupBar) { groupBar.replaceChildren(); groupBar.hidden=true }
      hits.textContent=''
    }
    if (!scanId || !find.value.trim()) return
    const delay=preserveSelection ? 0 : (regex.checked?300:45)
    debounce=setTimeout(async()=>{
      try {
        const r=await call('grep_cache',{scanId,query:find.value,regex:regex.checked})
        if (id!==revision) return
        lastResult=r
        renderHits()
      } catch(e) { if (id===revision) hits.textContent=e.message }
    },delay)
  }
  function halt() {
    generation++
    clearTimeout(poll)
    port?.disconnect()
    port=null
    if (!stop.hidden) stats.textContent=t('statusStopped')
    stop.hidden=true
    start.disabled=false
  }
  function reset() {
    halt()
    reuse.hidden=true
    scanId=null
    find.disabled=true
    find.value=''
    stats.textContent=''
    filter()
  }
  function fail(e) {
    halt()
    stats.textContent=e.message
  }
  async function activeUrl() {
    const [tab]=await chrome.tabs.query({active:true,currentWindow:true})
    if (tab?.incognito || !/^https?:\/\//i.test(tab?.url)) throw Error(t('promptNeedHttp'))
    return tab.url
  }
  async function initScope(keepPrefix=false) {
    try {
      const run=generation
      const url=await activeUrl()
      if (run!==generation) return
      source=url
      const path=new URL(source).pathname
      if (!keepPrefix) el('scanPrefix').value=/\.[a-z0-9]+$/i.test(path) ? new URL('.',source).pathname : path
      const previous=await chrome.runtime.sendMessage({target:'background',action:'panel_snapshot',params:{url,auth:auth.checked,includeAttachments:attachments.checked}})
      if (run!==generation || !previous?.ok || previous.status==='running') return
      reuse.hidden=false
      reuse.onclick=()=>{
        reuse.hidden=true
        scanId=previous.scanId
        find.disabled=false
        el('scanPrefix').value=previous.scopePrefix
        stats.textContent=(previous.cacheLimitReached?t('scanFull')+' · ':'')+t('scanStats',{n:previous.indexed-previous.filesIndexed,f:previous.failed,t:previous.truncated})+files(previous)
        find.focus()
      }
    } catch { source=null }
  }
  start.onclick=async()=>{
    reset()
    const run=generation
    stop.hidden=false
    start.disabled=true
    stats.textContent=t('statusRunning')
    try {
      const url=await activeUrl()
      if (source && url!==source) throw Error(t('statusInterrupted'))
      const params={url,scopePrefix:el('scanPrefix').value,maxPages:Number(el('scanPages').value),
        maxDepth:Number(el('scanDepth').value),includeCredentials:auth.checked,includeAttachments:attachments.checked}
      if (!await chrome.permissions.contains({origins:[new URL(url).origin+'/*']})) throw Error(t('statusPermission'))
      await call('site_ready')
      if (run!==generation) return
      port=chrome.runtime.connect({name:'site-scan'})
      port.onDisconnect.addListener(()=>{if(run===generation) fail(Error(t('statusInterrupted')))})
      function show(r) {
        if (run!==generation) return
        if (!r.ok) return fail(Error(r.error))
        scanId=r.scanId
        find.disabled=false
        if (r.status==='running') {
          poll=setTimeout(()=>call('site_status',{scanId}).then(show,e=>{if(run===generation) fail(e)}),250)
        } else { halt(); filter(true) }
        stats.textContent=(r.cacheLimitReached?t('scanFull')+' · ':r.status==='running'?t('statusRunning')+' · ':r.status==='timeout'?t('statusTimeBudget')+' · ':'')+
          t('scanStats',{n:r.indexed-r.filesIndexed,f:r.failed,t:r.truncated})+files(r)+' · '+(r.bytes/1048576).toFixed(2)+' MiB'
      }
      port.onMessage.addListener(show)
      port.postMessage(params)
    } catch(e) { if (run===generation) fail(e) }
  }
  stop.onclick=halt
  el('stop').addEventListener('click',halt)
  el('searchForm').addEventListener('submit',halt)
  el('scanClear').onclick=()=>{reset(); call('clear_site_cache',{all:true}).catch(fail)}
  find.oninput=regex.onchange=()=>filter(false)
  drawer.addEventListener('toggle',()=>{if(!drawer.open) halt()})
  attachments.addEventListener('change',()=>{reset();initScope(true)})
  auth.addEventListener('change',()=>{reset();initScope()})
  window.addEventListener('pagehide',halt)
  chrome.permissions.onRemoved.addListener(p=>{if(p.origins?.length) reset()})
  chrome.tabs.onActivated.addListener(()=>{reset();initScope()})
  chrome.tabs.onUpdated.addListener((_,change,tab)=>{if(tab.active && change.url){reset();initScope()}})
  initScope()
}
