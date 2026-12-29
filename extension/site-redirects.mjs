// Correlate only in-flight manual requests. Never store redirects in the cache.
export async function openRedirects(origin,signal) {
  const port=chrome.runtime.connect({name:'site-redirects'})
  const pending=new Map()
  let ready
  const initialized=new Promise(resolve=>{ready=resolve})
  const timer=setTimeout(ready,1500)
  function close() {
    clearTimeout(timer)
    ready()
    for (const resolve of pending.values()) resolve(null)
    pending.clear()
    signal.removeEventListener('abort',close)
    port.disconnect()
  }
  port.onDisconnect.addListener(close)
  signal.addEventListener('abort',close,{once:true})
  port.onMessage.addListener(({ready:ok,url,location})=>{
    if (ok) ready()
    else pending.get(url)?.(location)
  })
  port.postMessage({origin})
  await initialized
  clearTimeout(timer)
  return {
    close,
    async request(url,fetchOne) {
      // Single-flight per exact URL is enforced in the scan queue.
      const target=new Promise(resolve=>pending.set(url,resolve))
      let timeout
      try {
        const res=await fetchOne()
        if (!res?.redirect) return res
        const location=await Promise.race([target,new Promise(resolve=>{timeout=setTimeout(resolve,750)})])
        return {redirect:true,location}
      } finally {
        clearTimeout(timeout)
        pending.delete(url)
      }
    }
  }
}
