import {calendar,timeSignal} from './local-context.mjs'
import {matching,bestHistory,joint,predict} from './context-features.mjs'
import weights from './context-weights.mjs'
const sites=new Set(['http://127.0.0.1:18306','http://127.0.0.1:18307'])
const key='pgs-context-1'
export function allowed(s){
 try{const u=new URL(s);return sites.has(u.origin)&&!u.search&&!u.hash&&!u.username&&!u.password}catch{return false}
}
function title(s){const a=s.split(/\s+\|\s+/);return (a.length>=3?a[1]:s).slice(0,96)}
export function directoryScore(ctx,match,label,labels){
 const live=match(title(label)),h=bestHistory(match,labels)
 const baseline=joint(live,{x:Array(7).fill(0)})
 const gain=predict(joint(live,h),weights)-predict(baseline,weights)
 const alpha=Math.min(.85,Math.max(0,gain)/(2+Math.abs(gain)))*Math.min(1,h.x[0]*2)
 return {gain,alpha,text:h.text}
}
export function contextState(query,seed,now=new Date(),store=globalThis.localStorage){
 const ctx=calendar(query,now),match=matching(ctx)
 const values=new Map(),cache=new Map(),pending=new Map()
 const scope=allowed(seed)?new URL(seed).origin:null
 const valid=u=>allowed(u)&&new URL(u).origin===scope
 let mode='off'
 if(scope&&store)try{
  mode=store.getItem(key+'-mode')||'off'
  if(['read','on'].includes(mode)){
   const data=JSON.parse(store.getItem(key)||'{}')
   for(const [u,v] of Object.entries(data))if(valid(u)&&v.now<=+now&&+now-v.now<86400000&&Array.isArray(v.labels))
    cache.set(u,v.labels.filter(s=>typeof s==='string'&&s.length<=96).slice(0,128))
  }
 }catch{cache.clear();mode='off'}
 const state={ctx,values,stats:{date:ctx.date,resolved:ctx.key,history:mode,entries:cache.size,signals:0},
  observe(p){
   if(!valid(p.url))return
   const labels=new Set()
   for(const [u,a] of p.links){
    if(!valid(u)||u===p.url)continue
    const label=title(a)
    if(label.length>=2&&!/https?:\/\//i.test(label))labels.add(label)
    if(cache.has(u)&&!values.has(u)){
     const score=directoryScore(ctx,match,a,cache.get(u))
     values.set(u,score)
     if(score.alpha>.1)state.stats.signals++
    }
   }
   if(mode==='on'&&labels.size>=3)pending.set(p.url,{now:+now,labels:[...labels].slice(0,128)})
  },
  flush(){
   if(!pending.size||mode!=='on')return
   try{
    if(store.getItem(key+'-mode')!=='on')return
    const entries=Object.entries({...JSON.parse(store.getItem(key)||'{}'),...Object.fromEntries(pending)})
     .filter(([u,v])=>allowed(u)&&Date.now()-v.now<86400000).sort((a,b)=>b[1].now-a[1].now).slice(0,256)
    let size=0
    store.setItem(key,JSON.stringify(Object.fromEntries(entries.filter(e=>(size+=JSON.stringify(e).length)<1500000))))
   }catch{state.stats.writeFailed=true}
  },
  time:text=>timeSignal(ctx,text)
 }
 return state
}
