import {documentKind} from './resource-types.mjs'

const limit=12*1024**2
function fail(reason){throw Error(reason)}

// Only a manual redirect from an explicitly recognized local file route may
// supply this URL. Never persist or display signed destinations.
export function storageTarget(location,base) {
  if(!location) return
  try {
    const u=new URL(location,base)
    if(u.origin===new URL(base).origin || u.protocol!=='https:' || u.username || u.password) return
    const h=u.hostname.replace(/\.$/,'')
    if(!h.includes('.') || h.includes(':') || /^\d+(?:\.\d+){3}$/.test(h) || /\.(?:localhost|local|internal|home|lan)$/i.test(h)) return
    return u.href
  }catch{}
}

async function body(response,signal) {
  if(!response.ok) fail('http')
  if(Number(response.headers.get('content-length'))>limit) fail('file-size')
  const reader=response.body?.getReader()
  if(!reader) fail('invalid-header')
  const chunks=[]
  const signature=new Uint8Array(5)
  let size=0,format
  try {
    for(;;) {
      signal.throwIfAborted()
      const {done,value}=await reader.read()
      if(done) break
      if(size+value.length>limit) fail('file-size')
      if(size<5) signature.set(value.subarray(0,5-size),size)
      size+=value.length
      if(!format && size>=5){
        const head=String.fromCharCode(...signature)
        if(head==='%PDF-') format='pdf'
        else if(head.startsWith('PK\x03\x04')) format='office'
        else fail('invalid-header')
      }
      chunks.push(value)
    }
    if(!format) fail('invalid-header')
    const bytes=new Uint8Array(size)
    let offset=0
    for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length}
    return {format,bytes}
  } finally {reader.releaseLock()}
}

async function download(job,ctx,signal) {
  let url=job.url,external=false
  if(job.location){
    url=storageTarget(job.location,url)
    if(!url) fail('blocked-redirect')
    external=true
  }
  for(let hop=0;hop<=5;hop++){
    signal.throwIfAborted()
    const request=async()=>{
      ctx.stats.requests++
      const r=await fetch(url,{signal,credentials:external||!ctx.auth?'omit':'include',
        redirect:external?'error':'manual',referrerPolicy:'no-referrer',cache:'no-store'})
      if(r.type==='opaqueredirect')return {redirect:true}
      return r
    }
    const r=external?await request():await ctx.redirects.request(url,request)
    if(r.redirect){
      const local=ctx.scope.accept(r.location,url,true) || ctx.scope.acceptAttachment?.(r.location,url)
      if(local) url=local
      else {
        const target=storageTarget(r.location,url)
        if(!target) fail('blocked-redirect')
        url=target
        external=true
      }
      continue
    }
    const data=await body(r,signal)
    const hint=job.kind || documentKind(url,r.headers.get('content-type')||'',r.headers.get('content-disposition')||'')
    if(hint && (hint==='pdf')!==(data.format==='pdf')) fail('invalid-header')
    return data
  }
  fail('blocked-redirect')
}

function office(bytes,signal){
  return new Promise((resolve,reject)=>{
    const worker=new Worker(new URL('./attachment-office-worker.mjs',import.meta.url),{type:'module'})
    const stop=()=>finish('cancelled')
    function finish(error,data){
      worker.terminate()
      signal.removeEventListener('abort',stop)
      if(error) reject(Error(error))
      else resolve(data)
    }
    signal.addEventListener('abort',stop,{once:true})
    worker.onmessage=({data})=>finish(data.error,data)
    worker.onerror=()=>finish('office-worker')
    try {worker.postMessage(bytes,[bytes.buffer])} catch {finish('office-worker')}
  })
}

export async function readAttachment(job,ctx) {
  const ctl=new AbortController()
  const timer=setTimeout(()=>ctl.abort('timeout'),10000)
  const signal=AbortSignal.any([ctx.signal,ctl.signal])
  try {
    const {bytes,format}=await download(job,ctx,signal)
    signal.throwIfAborted()
    ctx.stats.filePhase='parsing'
    if(format==='pdf'){
      const {readPdf}=await import('./attachment-pdf.mjs')
      return await readPdf(bytes,signal)
    }
    return await office(bytes,signal)
  } catch(e) {
    if(ctl.signal.aborted) return {error:'timeout'}
    return {error:/^[a-z]+(?:-[a-z]+)*$/.test(e.message)?e.message:'download'}
  } finally {
    clearTimeout(timer)
    ctl.abort()
  }
}
