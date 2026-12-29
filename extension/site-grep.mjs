import {fetchPage, reducedHostLimit} from './crawler.mjs'
import {pageUrl} from './parse.mjs'
import {documentKind, classifyLinkResource, isUtilityPath} from './resource-types.mjs'
import {openRedirects} from './site-redirects.mjs'
import {matchPages} from './site-match.mjs'
import {annotateGroups} from './site-group.mjs'

const limit = 32 * 1024 ** 2
let active, regexJob

export class SnapshotCache extends Map {
  bytes=0
  drop(id) {
    const c=this.get(id)
    if (!c) return
    c.abort.abort()
    if (regexJob?.cache === c) regexJob.stop()
    this.bytes-=c.stats.bytes
    this.delete(id)
    c.pages.length=0
    c.linkLabels?.clear()
  }
  touch(c) {
    this.delete(c.stats.scanId)
    this.set(c.stats.scanId,c)
  }
  reserve(c,size) {
    const s=c.stats
    if (this.get(s.scanId)!==c || c.abort.signal.aborted) return false
    if (size>limit-s.bytes) {
      s.cacheLimitReached=true
      s.truncated++
      c.abort.abort('capacity')
      return false
    }
    this.touch(c)
    while (this.bytes+size>limit && this.size>1) this.drop(this.keys().next().value)
    this.bytes+=size
    s.bytes+=size
    return true
  }
}
const caches = new SnapshotCache()

function int(value, fallback, min, max) {
  const n = value ?? fallback
  if (!Number.isSafeInteger(n) || n < min || n > max) throw Error(`Expected integer ${min}–${max}`)
  return n
}

export function scopeOf(url, prefix) {
  if (typeof url !== 'string' || !pageUrl(url)) throw Error('Invalid HTTP(S) seed')
  const seed = new URL(pageUrl(url))
  if (prefix != null && (typeof prefix !== 'string' || !/^(?:\/|https?:\/\/)/i.test(prefix) ||
      /(?:^|\/)(?:\.|%2e){1,2}(?:\/|$)|[\\?#]/i.test(prefix))) throw Error('Invalid scope path')
  const scope = new URL(prefix ?? '/', seed.origin)
  if (scope.origin !== seed.origin || scope.username || scope.password || scope.search || scope.hash)
    throw Error('Use a same-origin path')
  const path = scope.pathname.replace(/\/+$/, '')
  function checkSafe(raw, base, allowDocument, requirePrefix) {
    const href = pageUrl(raw, base)
    if (!href || href.length > 2048) return
    const u = new URL(href)
    if (u.origin !== seed.origin) return
    if (requirePrefix && u.pathname !== path && !u.pathname.startsWith(path+'/')) return
    if (/%(?:2f|5c|25|00)|;|\/\//i.test(u.pathname)) return
    let decoded
    try { decoded = decodeURIComponent(u.pathname + u.search) } catch { return }
    if (/\/(?:login|log-in|signin|sign-in|sso|oauth2?|auth|launch|external_tools)(?:[/?;.]|$)/i.test(decoded) ||
        isUtilityPath(href) || (classifyLinkResource(href).skipFetch && !(allowDocument && documentKind(href))) ||
        /(?:^|[^a-z])(?:log[-_ ]?out|sign[-_ ]?out|delete|remove|destroy|unsubscribe|revoke|disconnect|purge|reset|logoff|terminate)(?:[^a-z]|$)/i.test(decoded) ||
        /[?&](?:access_token|token|csrf|password|auth|sessionid|signature|api_key|key)=/i.test(decoded) ||
        /\.(?:png|webp|jpe?g|gif|svg|js|css|mp[34]|woff2?)$/i.test(u.pathname)) return
    return href
  }
  function accept(raw, base = seed.href, allowDocument=false) {
    return checkSafe(raw, base, allowDocument, true)
  }
  // Same-origin direct attachment links (e.g. /files/a.pdf, /wp-content/uploads/b.docx) discovered on
  // an in-scope HTML page may sit outside scopePrefix; attachments never contribute HTML out-links.
  function acceptAttachment(raw, base = seed.href, download = false) {
    const href = checkSafe(raw, base, true, false)
    if (!href) return
    const u = new URL(href)
    if (download || documentKind(href) || /\/(?:files\/\d+|attachments?\/|download[^/]*)\/?$/i.test(u.pathname)) return href
  }
  if (!accept(seed.href)) throw Error('Seed outside scope or unsafe')
  return {url: seed.href, scopePrefix: path || '/', accept, acceptAttachment}
}

function extract(html, url, discover, linkLabels) {
  // Template contents stay inert, including images, frames and custom elements.
  const t = document.createElement('template')
  t.innerHTML = html
  const root = t.content
  const title = (root.querySelector('title')?.textContent ?? '').trim().slice(0,160)
  for (const el of root.querySelectorAll('script,style,noscript,template,textarea,select,title,[hidden]')) el.remove()
  const base = pageUrl(root.querySelector('base[href]')?.getAttribute('href'), url) || url
  if (discover) for (const a of root.querySelectorAll('a[href],area[href]')) {
    if (a.hasAttribute('data-method') || a.hasAttribute('data-turbo-method')) continue
    const rawHref = a.getAttribute('href')
    if (linkLabels && linkLabels.size < 500) {
      const resolved = pageUrl(rawHref, base)
      const label = (a.textContent || a.getAttribute('aria-label') || a.getAttribute('title') || '').replace(/\s+/g, ' ').trim().slice(0, 80)
      if (resolved && label.length >= 2) {
        try {
          const p = new URL(resolved).pathname.replace(/\/+$/, '') || '/'
          if (!linkLabels.has(p)) linkLabels.set(p, label)
        } catch {}
      }
    }
    if (!discover(rawHref, base, a.hasAttribute('download'))) break
  }
  if (discover) {
    for (const f of root.querySelectorAll('iframe[src],frame[src]')) {
      if (!discover(f.getAttribute('src'), base, false)) break
    }
    for (const el of root.querySelectorAll('[data-href],[data-url]')) {
      if (el.matches('a,area')) continue
      if (!discover(el.getAttribute('data-href') || el.getAttribute('data-url'), base, false)) break
    }
  }
  for (const el of root.querySelectorAll('p,br,li,tr,td,div,section,h1,h2,h3,h4,h5,h6,article,nav,header,footer')) el.after('\n')
  const text = title + '\n' + root.textContent.replace(/[^\S\n]+/g,' ').replace(/\n+/g,'\n').trim()
  // Copy short slices so they cannot pin a multi-megabyte backing string.
  return JSON.parse(JSON.stringify({title, text:text.slice(0,74000), truncated:text.length > 74000}))
}

async function fetchRenderedSeed(url) {
  if (typeof chrome === 'undefined' || !chrome.runtime?.sendMessage) return null
  try {
    const html = await chrome.runtime.sendMessage({action:'renderedSeed', url})
    return typeof html === 'string' && html.length ? html : null
  } catch {
    return null
  }
}

function info(c) {
  return {ok:true,...c.stats, indexed:c.pages.length, cacheBytes:caches.bytes, capacityBytes:limit, sessions:caches.size}
}

async function walk(c, scope, auth) {
  const s = c.stats, signal = c.abort.signal
  const seen = new Set([s.url])
  const claimed = new Set()
  const files = new Set()
  const jobs=[]
  function recordFile(url,kind,depth,location) {
    if (files.has(url) || files.size>=200) return
    files.add(url)
    if (kind) s.attachments[kind]++
    if (s.includeAttachments) jobs.push({url,kind,depth,location})
  }
  let frontier = [{url:s.url}]
  let redirects
  const timer = setTimeout(() => c.abort.abort('timeout'), 120000)
  try {
    redirects=await openRedirects(new URL(s.url).origin,signal)
    for (let depth=0; frontier.length && depth<=s.maxDepth && !signal.aborted; depth++) {
      const next = []
      const pending = new Set()
      let cursor=0, resume=0
      function discover(raw,base,download) {
        const url = scope.accept(raw,base,true)
        if (!url) {
          if (s.includeAttachments) {
            const attUrl = scope.acceptAttachment(raw,base,download)
            if (attUrl && !seen.has(attUrl)) recordFile(attUrl,documentKind(attUrl),depth+1)
          }
          return true
        }
        if (seen.has(url)) return true
        const kind=documentKind(url)
        if (kind || (s.includeAttachments && (download || /\/download\/?$/i.test(new URL(url).pathname)))) {
          recordFile(url,kind,depth+1)
          return true
        }
        if (download && !/\/(?:files\/\d+|download)\/?$/i.test(new URL(url).pathname)) return true
        if (s.discovered >= s.maxPages) { s.pageLimitReached=true; return s.includeAttachments && files.size<200 }
        seen.add(url); s.discovered++; next.push({url})
        return true
      }
      async function visit({url, chain=[], retry=false}) {
        if (!retry) {
          if (claimed.has(url)) return
          claimed.add(url)
          if (!chain.length) s.attempted++
        }
        s.requests++
        let limited=false
        const res = await redirects.request(url,()=>fetchPage(url,signal,12000,auth?'include':'omit',0,null,header=>{
          limited=true
          s.rateLimits++
          s.concurrency=reducedHostLimit(s.concurrency)
          const ms = header && !isNaN(header) ? Number(header)*1000 : Date.parse(header)-Date.now()
          resume=Math.max(resume,Date.now()+Math.min(120000,Math.max(500,ms||0)))
        },true))
        if (signal.aborted) return
        if (limited && !retry) { frontier.push({url,chain,retry:true}); return }
        if (res?.redirect) {
          const target=scope.accept(res.location,url,true)
          if (!target && s.includeAttachments && res.location && /\/(?:files\/\d+|download)\/?$/i.test(new URL(url).pathname)) {
            recordFile(url,null,depth,res.location)
            return
          }
          if (!target || target===url || chain.includes(target) || chain.length>=5) {
            s.failed++
            s.redirectRejected++
            return
          }
          s.redirects++
          const kind=documentKind(target)
          if (kind || (s.includeAttachments && /\/download\/?$/i.test(new URL(target).pathname))) {
            recordFile(target,kind,depth)
            return
          }
          seen.add(target)
          if (!claimed.has(target)) frontier.push({url:target,chain:[...chain,url]})
          return
        }
        const address=scope.accept(res?.address,url,!!res?.fileLeaf?.kind)
        if (address && res.fileLeaf && (res.fileLeaf.kind ||
            (s.includeAttachments && /\/files\/\d+\/?$/i.test(new URL(address).pathname)))) {
          recordFile(address,res.fileLeaf.kind,depth)
          return
        }
        if (!address || res?.html == null) {
          s.failed++
          if (res?.blockedOrAuth) s.blocked++
          return
        }
        if (address!==url && claimed.has(address)) return
        claimed.add(address)
        seen.add(address)
        let page=extract(res.html,address,depth<s.maxDepth?discover:null,c.linkLabels)
        // If the seed URL is currently open and JS-rendered in Chrome (e.g. Canvas Dashboard SPA),
        // merge links, labels, and richer text from the live tab without extra network fetches.
        if (depth===0 && auth) {
          const renderedHtml=await fetchRenderedSeed(address)
          if (renderedHtml && !signal.aborted) {
            const renderedPage=extract(renderedHtml,address,depth<s.maxDepth?discover:null,c.linkLabels)
            if (renderedPage.text.length > page.text.length) page=renderedPage
          }
        }
        const size=1024+2*(address.length+page.text.length+page.title.length)
        if (!caches.reserve(c,size)) return
        if (page.truncated || res.truncated) s.truncated++
        c.pages.push({...page,url:address,depth})
      }
      while ((cursor<frontier.length || pending.size) && !signal.aborted) {
        while (cursor<frontier.length && pending.size<s.concurrency && Date.now()>=resume) {
          const item=frontier[cursor++]
          const p=visit(item).catch(()=>{s.failed++}).finally(()=>pending.delete(p))
          pending.add(p)
        }
        if (pending.size) await Promise.race(pending)
        else if (cursor<frontier.length) await new Promise(resolve=>{
          const finish=()=>{clearTimeout(id); signal.removeEventListener('abort',finish); resolve()}
          const id=setTimeout(finish,Math.max(0,resume-Date.now()))
          signal.addEventListener('abort',finish,{once:true})
        })
      }
      await Promise.allSettled(pending)
      frontier=next
    }
    // HTML has drained. Jobs are processed serially and never feed discovery.
    if (jobs.length && !signal.aborted) {
      const {readAttachment}=await import('./site-attachments.mjs')
      for (const job of jobs) {
        if (signal.aborted) break
        s.filePhase='downloading'
        const file=await readAttachment(job,{scope,auth,signal,redirects,stats:s})
        if (signal.aborted) break
        if (file.error) {
          s.filesSkipped++
          s.skipReasons[file.error]=(s.skipReasons[file.error]||0)+1
          continue
        }
        const {url,depth}=job
        const size=1024+2*url.length+file.segments.reduce((n,x)=>n+192+2*(x.text.length+x.locator.length),0)
        if (!caches.reserve(c,size)) break
        if (!job.kind) s.attachments[file.kind]++
        if (file.truncated) s.truncated++
        c.pages.push({...file,url,depth,title:new URL(url).pathname.split('/').pop().slice(0,160)})
        s.filesIndexed++
      }
      s.filePhase=null
    }
    s.status=s.cacheLimitReached ? 'capacity' : signal.aborted ? (signal.reason==='timeout'?'timeout':'stopped') : 'complete'
  } finally {
    redirects?.close()
    clearTimeout(timer)
    active=null
  }
  return info(c)
}

// Isolate arbitrary patterns. Never evaluate user regexes on the offscreen event loop.
function regexSearch(c,args) {
  if (regexJob) throw Error('Regex busy')
  return new Promise((resolve,reject)=>{
    const worker=new Worker(new URL('./site-regex.mjs',import.meta.url),{type:'module'})
    function finish(error,matches) {
      clearTimeout(timer)
      worker.terminate()
      regexJob=null
      if (error) reject(Error(error))
      else resolve(matches)
    }
    const timer=setTimeout(()=>finish('Regex timeout'),1000)
    regexJob={cache:c,stop:()=>finish('Cancelled')}
    worker.onmessage=({data})=>finish(data.error,data.matches)
    worker.onerror=()=>finish('Regex failed')
    worker.postMessage(args)
  })
}

// Only panel-created scans can be restored in the panel. Never infer the
// current account from a URL: require an explicit user action to read old data.
export function panelSnapshot(url,auth,includeAttachments=false) {
  const c=Array.from(caches.values()).reverse().find(entry=>
    entry.panel && entry.auth===auth && entry.stats.includeAttachments===includeAttachments && entry.stats.url===pageUrl(url) && entry.pages.length)
  if (!c) return {ok:false}
  caches.touch(c)
  return info(c)
}

export async function siteAction(action,p={},panel=false) {
  if (action==='scan_site') {
    if (active) throw Error('Another scan is running')
    if (p.includeCredentials!=null && typeof p.includeCredentials!=='boolean') throw Error('Expected boolean for includeCredentials')
    if (p.includeAttachments!==undefined && typeof p.includeAttachments!=='boolean') throw Error('Expected boolean for includeAttachments')
    const scope=scopeOf(p.url,p.scopePrefix)
    const stats={scanId:crypto.randomUUID(),url:scope.url,scopePrefix:scope.scopePrefix,
      maxPages:int(p.maxPages,100,1,500),maxDepth:int(p.maxDepth,4,0,20),
      includeAttachments:p.includeAttachments===true,filesIndexed:0,filesSkipped:0,skipReasons:{},
      attachments:{pdf:0,docx:0,pptx:0,xlsx:0},
      status:'running',cacheLimitReached:false,discovered:1,redirects:0,redirectRejected:0,attempted:0,failed:0,blocked:0,truncated:0,requests:0,rateLimits:0,concurrency:12,bytes:0}
    while (caches.size>=8) caches.drop(caches.keys().next().value)
    const c={stats,panel,auth:p.includeCredentials!==false,pages:[],linkLabels:new Map(),abort:new AbortController()}
    caches.touch(c)
    active=c
    c.done=walk(c,scope,p.includeCredentials!==false)
    return p.background ? info(c) : c.done
  }
  if (action==='clear_site_cache' && p.all===true) {
    for (const id of caches.keys()) caches.drop(id)
    return {ok:true,cacheBytes:caches.bytes}
  }
  const c=caches.get(p.scanId)
  if (!c) throw Error('Unknown or expired scanId')
  if (action==='clear_site_cache') { caches.drop(p.scanId); return {ok:true,cacheBytes:caches.bytes} }
  if (action==='stop_site_scan') { c.abort.abort(); return c.done }
  if (action==='site_status') return info(c)
  if (action==='read_cached') {
    if (typeof p.url!=='string' || !p.url.trim()) throw Error('Expected cached url')
    caches.touch(c)
    const target=p.url.split('#')[0]
    const pg=c.pages.find(x=>x.url===p.url || x.url===target)
    if (!pg) throw Error('URL not found in scan cache')
    const offset=int(p.offset,0,0,2000000)
    const maxChars=int(p.maxChars,4000,200,12000)
    const locFilter=typeof p.locator==='string' && p.locator.trim() ? p.locator.trim().toLowerCase() : ''
    let full
    if (Array.isArray(pg.segments)) {
      const segs=locFilter
        ? pg.segments.filter(seg=>String(seg.locator??'').toLowerCase().includes(locFilter))
        : pg.segments
      full=segs.map(seg=>`[${seg.locator}] ${seg.text}`).join('\n')
    } else {
      full=pg.text ?? ''
    }
    const text=full.slice(offset,offset+maxChars)
    return {ok:true,scanId:c.stats.scanId,url:pg.url,title:pg.title,depth:pg.depth,
      ...(pg.kind?{kind:pg.kind,segmentCount:pg.segments?.length??0}:{}),
      totalChars:full.length,offset,truncated:offset+text.length<full.length,text}
  }
  if (action!=='grep_cache' || typeof p.query!=='string' || !p.query.trim() || p.query.length>256)
    throw Error('Expected 1–256 characters')
  caches.touch(c)
  const args=[c.pages,p.query,p.regex===true,p.caseSensitive===true,int(p.context,120,0,400),int(p.maxMatchesPerDoc,1,1,10)]
  const summary=info(c)
  const matches=p.regex===true ? await regexSearch(c,args) : matchPages(...args)
  const groups=annotateGroups(matches,c.pages,c.stats.scopePrefix,c.linkLabels)
  return {...summary,total:matches.length,groups,matches}
}
