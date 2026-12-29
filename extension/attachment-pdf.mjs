import {getDocument, PDFWorker} from './vendor/attachments/pdf.mjs'

// Only packaged resources; never resolve a URL provided by the PDF.
function localAssets(signal) {
  return class {
    async fetch({kind,filename}) {
      const dir=kind==='cMapUrl'?'cmaps':kind==='standardFontDataUrl'?'standard_fonts':null
      if(!dir || !/^[a-zA-Z0-9_-]+\.(bcmap|ttf|pfb)$/.test(filename)) throw Error('unknown-resource')
      const url=new URL('./vendor/attachments/'+dir+'/'+filename,import.meta.url)
      const r=await fetch(url,{signal,redirect:'error',credentials:'omit'})
      if(!r.ok) throw Error('missing-resource')
      return new Uint8Array(await r.arrayBuffer())
    }
  }
}

export async function readPdf(bytes,signal) {
  signal.throwIfAborted()
  const port=new Worker(new URL('./vendor/attachments/pdf.worker.mjs',import.meta.url),{type:'module'})
  let worker,task,stop
  const cancelled=new Promise((_,reject)=>{
    stop=()=>reject(Error('cancelled'))
    signal.addEventListener('abort',stop,{once:true})
    port.onerror=()=>reject(Error('pdf-worker'))
  })
  async function extract() {
    worker=new PDFWorker({port,verbosity:0})
    task=getDocument({data:bytes,worker,verbosity:0,useWorkerFetch:false,
      BinaryDataFactory:localAssets(signal),isEvalSupported:false,useWasm:false,
      disableFontFace:true,useSystemFonts:false,enableXfa:false,disableAutoFetch:true,
      disableRange:true,disableStream:true,isImageDecoderSupported:false,
      isOffscreenCanvasSupported:false,maxImageSize:0})
    const doc=await task.promise
    const {info}=await doc.getMetadata()
    if(info?.EncryptFilterName) return {error:'encrypted'}
    const segments=[]
    let remaining=2000000,truncated=doc.numPages>100
    for(let i=1;i<=Math.min(100,doc.numPages);i++){
      signal.throwIfAborted()
      const page=await doc.getPage(i)
      try {
        let text=''
        for await(const chunk of page.streamTextContent({disableNormalization:false})){
          for(const item of chunk.items){
            if(!item.str) continue
            const part=item.str+(item.hasEOL?'\n':'')
            text+=part.slice(0,remaining)
            remaining-=Math.min(part.length,remaining)
            if(!remaining) break
          }
          if(!remaining) break
        }
        if(text.trim()) segments.push({locator:String(i),text:text.trim()})
        if(!remaining){truncated=true;break}
      } finally {page.cleanup()}
    }
    return segments.length?{kind:'pdf',segments,truncated}:{error:'image-only'}
  }
  try {
    return await Promise.race([extract(),cancelled])
  } catch(e) {
    if(signal.aborted) throw e
    return {error:e.name==='PasswordException'?'encrypted':'invalid-pdf'}
  } finally {
    if(!signal.aborted && task) {
      try { await Promise.race([task.destroy(),cancelled]) } catch {}
    }
    signal.removeEventListener('abort',stop)
    port.terminate()
    worker?.destroy()
    signal.throwIfAborted()
  }
}
