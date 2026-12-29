import {terms} from './visible-inputs.mjs'
import {gain} from './hierarchy.mjs'
const count=17
const zeros=()=>Array(count).fill(0)
const sum=a=>a.reduce((s,x)=>s+x,0)
const scripts=t=>[/[a-z]/i,/[\u3400-\u9fff]/,/[\u0400-\u04ff]/,/[\u0600-\u06ff]/,/[\u3040-\u30ff]/].flatMap((r,i)=>r.test(t)?[i]:[])
const mean=a=>sum(a)/Math.max(1,a.length)
const domain=u=>new URL(u).hostname
const words=s=>s.toLowerCase().replaceAll('ß','ss').replaceAll('ς','σ')
export function describe({pages,query},opened,fine,n){
  const q=words(query),qs=scripts(q),ds=scripts(pages.flatMap(p=>[...p.titles,...p.headings]).join(' '))
  const patterns=[/\d{2,}|[a-z]+[-_/]\d/,/\b(pdf|xlsx?|docx?|csv|pptx?)\b|下载|附件/,
    /联系人|作者|教授|姓名|\b(who|professor|staff|contact)\b/,/主页|入口|目录|登录|\b(login|directory|portal|home)\b/,
    /[?？]|如何|为什么|什么|\b(how|why|where|what)\b/]
  const edges=pages.flatMap(p=>p.links.map(([u,a,m])=>[u,m,domain(p.url)]))
  const paths=pages.map(p=>new URL(p.url).pathname)
  return [...patterns.map(r=>+r.test(q)),+(qs.length>1),+(!!qs.length&&!!ds.length&&!qs.some(x=>ds.includes(x))),
    Math.log1p(edges.length/pages.length),mean(edges.map(([,m])=>+!m)),
    mean(edges.map(([u,,h])=>+(domain(u)!==h))),
    (edges.length-new Set(edges.map(e=>e[0])).size)/Math.max(1,edges.length),
    mean(paths.map(p=>p.split('/').length-1)),Math.log1p(mean(pages.map(p=>p.paragraphs.length))),
    mean(paths.map(p=>+(/\/(issues|login|account|web|admin|projects|apps)(\/|$)/.test(p)))),
    +opened,+fine,Math.log1p(n)]
}

export function assessChannels(x,feedback){
  const n=x.length,active=zeros(),ranks=x.map(zeros),unit=[],stats=[]
  for(let k=0;k<count;k++){
    const col=x.map(r=>r[k]),ids=col.map((_,i)=>i).sort((a,b)=>col[a]-col[b])
    active[k]=+(col[ids.at(-1)]-col[ids[0]]>1e-8)
    for(let i=0,j;i<n;i=j){
      for(j=i+1;j<n&&col[ids[i]]===col[ids[j]];j++);
      for(let t=i;t<j;t++)ranks[ids[t]][k]=(i+j-1)/2/Math.max(n-1,1)
    }
    const center=mean(col),spread=Math.sqrt(mean(col.map(v=>(v-center)**2)))
    const gap=col[ids.at(-1)]-col[ids.at(-2)??0]
    const r=ranks.map(row=>row[k]-(n>1?.5:0)),norm=Math.max(1e-9,Math.sqrt(sum(r.map(v=>v*v))))
    unit.push(r.map(v=>v/norm))
    stats.push([Math.log1p(spread),gap/(1+spread),col.filter(Boolean).length/n,0,0,0,...feedback[k]])
  }
  for(let k=0;k<count;k++){
    const corr=unit.map(u=>sum(u.map((v,i)=>v*unit[k][i])))
    stats[k][5]=sum(corr.map((v,i)=>v*active[i]))/Math.max(1,sum(active))
    corr[k]=0
    stats[k][3]=sum(corr.map(v=>Math.max(0,v)))/Math.max(1,sum(active)-1)
    stats[k][4]=sum(corr.map(v=>Math.max(0,-v)))/Math.max(1,sum(active)-1)
  }
  return {active,stats,ranks}
}

export function tracker(){
  const done=new Set(),scored=new Set(),seen=new Set(),links=new Set(),pending=new Map(),acc=zeros(),counts=zeros()
  const sent=new Set(),parents=new Map(),credit=new Map()
  function propagate(url,signal){
    if(credit.has(url)){
      const [r,mask]=credit.get(url)
      r.forEach((v,i)=>{acc[i]+=mask[i]*(2*v-1)*signal;counts[i]+=mask[i]})
    }
    let parent=parents.get(url)
    for(const w of [.5,.25,.125]){
      if(!credit.has(parent))break
      const [old,valid]=credit.get(parent)
      old.forEach((v,i)=>{acc[i]+=w*valid[i]*(2*v-1)*signal;counts[i]+=w*valid[i]})
      parent=parents.get(parent)
    }
  }
  async function combine(state,opened,fine,urls,view,weights,sem,prior,delta,input,session,temporalScaled=null){
    const groups=new Map(),q=terms(state.query)[0]
    for(const p of state.pages){
      for(const [url,anchor,main] of p.links){
        if(!groups.has(url))groups.set(url,new Set())
        groups.get(url).add(JSON.stringify([domain(p.url),words(anchor).trim().replace(/\s+/gu,' '),
          main?words(p.titles.join(' ')):null]))
      }
      if(done.has(p.url))continue
      done.add(p.url)
      const [a,b,c]=gain(p,seen,links,q)
      if(pending.has(p.url)){
        const [r,mask]=pending.get(p.url)
        credit.set(p.url,[r,mask]);pending.delete(p.url)
        propagate(p.url,.5*a+.5*b+c-1)
      }
    }
    const n=urls.length
    const x=urls.map((url,i)=>{
      const v=Math.log1p(groups.get(url)?.size??0)
      return [...view.slice(i*14,i*14+14),sem?.[i]??0,Math.fround(v/(1+v)),prior?.[i]??0]
    })
    const enable=zeros().fill(1)
    enable[fine?16:14]=0
    const {active,stats,ranks}=assessChannels(x,acc.map((s,i)=>[s/(counts[i]+3),Math.log1p(counts[i])]))
    stats[fine?16:14].fill(0)
    if(!opened)urls.forEach((u,i)=>{if(!sent.has(u)){
      pending.set(u,[ranks[i],active])
      const ref=state.refs?.get(u)?.[0]
      if(ref)parents.set(u,state.pages[ref[0]].url)
    }})
    const feed={scores:input(x,n,count),base:input(weights,count),signals:input(stats,count,8),
      context:input(describe(state,opened,fine,n),17),active:input(active,17),enable:input(enable,17),
      scale:input([1]),dynamic:input([1])}
    if(session.inputNames?.includes('aux_tpl')||session.inputNames?.includes('aux_open')){
      const inTot=new Map(),inMain=new Map(),inNav=new Map(),inAnc=new Map()
      for(const p of state.pages){
        for(const [u,anchor,main] of p.links){
          inTot.set(u,(inTot.get(u)||0)+1)
          if(main)inMain.set(u,(inMain.get(u)||0)+1)
          else inNav.set(u,(inNav.get(u)||0)+1)
          let s=inAnc.get(u);if(!s){s=new Set();inAnc.set(u,s)}
          s.add(words(anchor).trim().replace(/\s+/gu,' '))
        }
      }
      const wantOpen=session.inputNames.includes('aux_open')
      const aux=urls.map((u,i)=>{
        const tot=inTot.get(u)||0,mc=inMain.get(u)||0,nc=inNav.get(u)||0,uq=inAnc.get(u)?.size||0
        const ln=Math.log1p(nc)
        const base3=[tot>0?mc/tot:0,ln/(1+ln),tot>1?Math.max(0,1-uq/tot):0]
        return wantOpen?[...base3,temporalScaled?.[i]??0]:base3
      })
      feed[wantOpen?'aux_open':'aux_tpl']=input(aux,n,wantOpen?4:3)
    }
    const out=await session.run(feed)
    const res={values:Array.from(out.total.data,(v,i)=>Math.fround(v+Math.fround((delta?.[i]??0)*(out.trust.data[17]??1)))),weights:Array.from(out.weights.data),
      trust:Array.from(out.trust.data),opposition:stats[14][4],contributions:Array.from(out.parts.data)}
    if(out.future_value)res.futureValue=Array.from(out.future_value.data)
    if(out.gate)res.gate=Array.from(out.gate.data)
    return res
  }
  combine.sent=(u,parent)=>{sent.add(u);parents.set(u,parent)}
  combine.outcome=(u,quality)=>{
    if(scored.has(u)||!credit.has(u))return
    scored.add(u)
    propagate(u,Math.max(-1,Math.min(1,Number(quality)||0)))
  }
  combine.snapshot=()=>[done,scored,seen,links,pending,acc,counts,sent,parents,credit].map(s=>[...s])
  combine.restore=state=>[done,scored,seen,links,pending,acc,counts,sent,parents,credit].forEach((s,i)=>{
    if(Array.isArray(s))s.splice(0,s.length,...state[i])
    else {s.clear();for(const v of state[i])s instanceof Map?s.set(...v):s.add(v)}
  })
  return combine
}
