// 接受与训练同构的可见特征和分词结果。实例固定模型版本，缓存完整的有序 token 串。
import {augment} from './strata.mjs'
import {readV3Bytes} from './v3-model-store.mjs'
export async function loadRanker(ort, base, spec, {provider='wasm', probe=false, batch=8, experts=null}={}) {
  if (!probe && (spec.probe || spec.candidate)) throw Error('试验模型不可用于正式请求')
  if (!Number.isInteger(batch) || batch<1 || !['fp32','int8'].includes(spec.precision)) throw Error('模型配置无效')
  const [size,dim]=spec.vocab
  const compressed=spec.precision==='int8'
  const sessions={}, cache=new Map()
  const perf={provider,warmMs:null,avgBatchMs:null,batches:0,slowGpu:provider==='wasm'}
  const updateSlowGpu=()=>{
    // Never flag based on one-time cold WebGPU shader compilation (warmMs) or a single busy spike.
    // Only flag WebGPU after >=3 real multi-row batches sustainably average >=750ms (e.g. old iGPUs ~1400ms+).
    perf.slowGpu=Boolean(provider==='wasm'||(perf.batches>=3&&perf.avgBatchMs!=null&&perf.avgBatchMs>=750))
  }
  const tracker=spec.adaptive?(await import('./adaptive.mjs')).tracker:null
  let combine=tracker?.()
  let table, scales
  const close=async()=>{
    table=scales=null
    cache.clear()
    await Promise.all(Object.values(sessions).map(s=>s.release()))
  }
  const bytes=async name=>readV3Bytes(base,name,spec.files[name])
  try {
    table=new (compressed?Int8Array:Float32Array)(await bytes('embedding.bin'))
    if(compressed) scales=new Float32Array(await bytes('scales.bin'))
    if(table.length!==size*dim || compressed && scales.length!==size) throw Error('词表尺寸错误')
    for(const name of ['router','encoder','opened','pending',...(spec.adaptive?['meta','stop']:[])])
      sessions[name]=await ort.InferenceSession.create(new Uint8Array(await bytes(name+'.onnx')),{executionProviders:[provider]})
  } catch(e){await close();throw e}
  const input=(x,...shape)=>new ort.Tensor('float32',x instanceof Float32Array?x:Float32Array.from(x.flat(Infinity)),shape)
  async function encode(ids) {
    const rows=ids.length,len=Math.max(...ids.map(row=>row.length))
    const emb=new Float32Array(rows*len*dim), mask=new Float32Array(rows*len)
    ids.forEach((row,i)=>row.forEach((id,j)=>{
      if(!Number.isInteger(id)||id<0||id>=size) throw Error('词表越界')
      const start=id*dim, offset=(i*len+j)*dim
      mask[i*len+j]=Number(id!==0)
      if(compressed) for(let d=0;d<dim;d++) emb[offset+d]=table[start+d]*scales[id]
      else emb.set(table.subarray(start,start+dim),offset)
    }))
    const tEnc=performance.now()
    const {vec}=await sessions.encoder.run({emb:input(emb,rows,len,dim),mask:input(mask,rows,len)})
    const encMs=performance.now()-tEnc
    if(rows>=2){
      perf.batches++
      perf.avgBatchMs=perf.avgBatchMs==null?encMs:perf.avgBatchMs*0.7+encMs*0.3
      updateSlowGpu()
    }
    return ids.map((_,i)=>vec.data.slice(i*spec.hidden,(i+1)*spec.hidden))
  }
  return {close, getPerf:()=>({provider:perf.provider,warmMs:perf.warmMs!=null?Math.round(perf.warmMs):null,avgBatchMs:perf.avgBatchMs!=null?Math.round(perf.avgBatchMs):null,batches:perf.batches,slowGpu:perf.slowGpu}), warm:async()=>{const t0=performance.now();await encode([[1,2]]);perf.warmMs=performance.now()-t0;updateSlowGpu()}, snapshot:()=>combine?.snapshot(),restore:s=>combine?.restore(s),sent:(u,p)=>combine?.sent(u,p),outcome:(u,q)=>combine?.outcome(u,q), reset:()=>{cache.clear();combine=tracker?.()}, async score({state,urls,stats,ctx,active,phi,cards,ids,opened,k,history,dual=new Map(),temporal=[],maxPool=48},valid) {
    // 失效轮既不能发表排名也不能派发请求。保留已算向量供下一轮复用。
    const stale=()=>experts?.cancelStale && valid && !valid()
    if(stale())return null
    const n=urls.length
    if(!n || new Set(urls).size!==n || !Number.isInteger(k) || k<1 || n!==ids.length ||
       Number(opened)!==ctx[0] || ids.some(row=>!row.length||row.length>(opened?spec.window:128)))
      throw Error('打分输入无效')
    const a=input(active,14)
    const out=await sessions.router.run({stats:input(stats,14,6),ctx:input(ctx,7),active:a,
      phi:input(phi,n,14,3),cards:input(cards,n,8)})
    if(stale())return null
    let cheap=Array.from(out.cheap.data),initial,refined,unionExtra=[]
    if(combine){
      const useUnion=!opened&&experts?.enableRankerMoe&&experts?.shortlistUnion
      const metaSession=useUnion?sessions.meta:(experts?.enableRankerMoe&&(!opened||!experts.protectOpened)?experts.sessions.metaMoe:sessions.meta)
      const strength=opened||spec.card_mode!=='learned'?0:out.strength.data[0]
      const weights=[...Array.from(out.weights.data,w=>w*(1-strength)),0,0,strength]
      initial=await combine(state,opened,false,urls,out.view.data,weights,null,
        opened||spec.card_mode==='off'?null:out.prior.data,null,input,metaSession)
      cheap=initial.values
      if(useUnion&&experts.unionSlots>0){
        const moeInit=await combine(state,false,false,urls,out.view.data,weights,null,
          spec.card_mode==='off'?null:out.prior.data,null,input,experts.sessions.metaMoe)
        if(moeInit.futureValue)initial.futureValue=moeInit.futureValue
        const moeScore=moeInit.values
        unionExtra=urls.map((_,i)=>i).sort((i,j)=>((moeInit.futureValue?.[j]??0)+moeScore[j])-((moeInit.futureValue?.[i]??0)+moeScore[i])||(urls[i]<urls[j]?-1:1))
      }
    }
    if(!cheap.every(Number.isFinite)) throw Error('初筛输出异常')
    const order=urls.map((_,i)=>i).sort((i,j)=>cheap[j]-cheap[i] ||
      (!opened&&spec.card_mode==='ties'?out.prior.data[j]-out.prior.data[i]:0) ||
      (urls[i]<urls[j]?-1:1))
    const capPool=Math.max(1,Math.min(48,Number(maxPool)||48))
    const effK=Math.min(k,capPool)
    const pool=opened?order.slice():(capPool<=8?order.slice(0,effK):augment(order,effK,state))
    if(!opened&&unionExtra.length&&experts?.unionSlots>0&&urls.length>=(experts.unionMinFrontier??0)&&pool.length<capPool){
      const inPool=new Set(pool)
      let added=0
      for(const i of unionExtra){
        if(added>=experts.unionSlots||pool.length>=capPool)break
        if(!inPool.has(i)){pool.push(i);inPool.add(i);added++}
      }
    }
    if(!opened&&pool.length<capPool){
      const extras=[...dual].filter(([i])=>!pool.includes(i)).sort((a,b)=>b[1].alpha-a[1].alpha)
      for(const [i] of extras.slice(0,Math.max(0,Math.min(3,capPool-pool.length))))pool.push(i)
    }
    const keys=pool.map(i=>String(Number(opened))+'|'+ids[i].join(','))
    const found=new Map(), missing=new Map()
    keys.forEach((key,j)=>{
      if(cache.has(key)) found.set(key,cache.get(key))
      else missing.set(key,ids[pool[j]])
    })
    const extraKeys=new Map()
    for(const i of pool){
      const h=dual.get(i)
      if(!h)continue
      const key='0|'+h.ids.join(',')
      extraKeys.set(i,key)
      if(cache.has(key))found.set(key,cache.get(key))
      else missing.set(key,h.ids)
    }
    const pending=[...missing].sort((a,b)=>a[1].length-b[1].length)
    for(let i=0;i<pending.length;i+=batch){
      if(stale())return null
      const chunk=pending.slice(i,i+batch)
      const vectors=await encode(chunk.map(e=>e[1]))
      chunk.forEach(([key],j)=>{
        found.set(key,vectors[j])
        if(experts?.cancelStale){
          cache.set(key,vectors[j])
          if(cache.size>2048)cache.delete(cache.keys().next().value)
        }
      })
    }
    if(stale())return null
    const vec=new Float32Array(pool.length*spec.hidden)
    keys.forEach((key,j)=>{
      vec.set(found.get(key),j*spec.hidden)
      const i=pool[j],extra=extraKeys.get(i)
      if(extra){
        const h=dual.get(i),v=found.get(extra)
        for(let t=0;t<spec.hidden;t++){
          const idx=j*spec.hidden+t
          vec[idx]+=h.alpha*(v[t]-vec[idx])
        }
        cache.set(extra,v)
      }
      cache.set(key,found.get(key))
      while(cache.size>2048) cache.delete(cache.keys().next().value)
    })
    const args={vec:input(vec,pool.length,spec.hidden),phi:input(pool.map(i=>phi[i]),pool.length,14,3),
      active:a,context:out.context}
    if(opened) args.history=input(history,4)
    const result=await sessions[opened?'opened':'pending'].run(args)
    if(stale())return null
    let rank=Array.from(result.rank.data),semantic=Array.from(result.semantic.data)
    let stop=opened?result.stop.data[0]:null
    if(combine){
      const metaSession=experts?.enableRankerMoe&&(!opened||!experts.protectOpened)?experts.sessions.metaMoe:sessions.meta
      const poolTemp=pool.map(i=>(temporal[i]??0)*.6)
      refined=await combine(state,opened,true,pool.map(i=>urls[i]),result.view.data,
        [...result.channel.data,1,0,0],semantic,null,spec.residual==="pure"?null:spec.residual==="bounded"?Array.from(result.delta.data,v=>.1*v/(1+Math.abs(v))):result.delta.data,input,metaSession,poolTemp)
      rank=refined.values
      if(stale())return null
      if(opened)stop=(await sessions.stop.run({vec:args.vec,rank:input(rank,rank.length),
        sem:input(semantic,semantic.length),history:args.history})).stop.data[0]
    }
    rank=rank.map((value,j)=>value+(temporal[pool[j]]??0)*.6)
    if(!rank.every(Number.isFinite)||!semantic.every(Number.isFinite)||opened&&!Number.isFinite(stop))
      throw Error('语义打分异常')
    const embeddings=pool.map((_,i)=>{
      const v=vec.slice(i*spec.hidden,(i+1)*spec.hidden)
      const norm=Math.max(1e-12,Math.sqrt(v.reduce((t,x)=>t+x*x,0)))
      return v.map(x=>x/norm)
    })
    return {cheap,order,pool,rank,semantic,stop,initial,refined,embeddings,encoded:missing.size}
  }}
}
