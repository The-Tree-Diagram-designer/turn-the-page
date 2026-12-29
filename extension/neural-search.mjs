import {contextState} from './context-session.mjs'
import {enrich,gain,routeQueue} from './hierarchy.mjs'
import {graph,prepare,terms} from './visible-inputs.mjs'
import {loadRanker} from './portable-ranker.mjs'
import {loadPolicy} from './neural-policy.mjs'
import {extractCandidateExtra,loadExpertConfig} from './expert-gate.mjs'
import {ensureV3Models,readV3Json} from './v3-model-store.mjs'

const sim=(a,b)=>[...a].filter(x=>b.has(x)).length/Math.max(1,new Set([...a,...b]).size)
const one=[true,false,false,false]
// A fan-out of sibling directories can hide all deeper evidence from the
// learned shortlist. Reserve spare fast-network slots for unseen siblings.
export function directoryPeers(seed,eligible,roots,cheap) {
  if (!seed) return []
  const base=new URL(seed.url)
  const prefix=base.pathname.replace(/\/?$/, '/')
  const links=new Set(seed.links.map(([url])=>url))
  const dirs=[]
  for (const url of links) {
    const child=new URL(url)
    if(child.origin!==base.origin || child.search || child.hash || !child.pathname.startsWith(prefix))continue
    const name=child.pathname.slice(prefix.length).replace(/\/$/,'')
    if(name && !/[./]/.test(name))dirs.push(url)
  }
  if(dirs.length<6 || dirs.length*2<links.size)return []
  return dirs.filter(u=>eligible.get(u)>0&&!roots.has(u)&&cheap.has(u))
    .sort((u,v)=>cheap.get(v)-cheap.get(u))
}

export function slotMask(pool,allowed,eligible,inflight,slots,levels=null){
  const capacity=new Map()
  pool.forEach(({u},i)=>{
    if(!allowed[i])return
    const h=new URL(u).hostname
    capacity.set(h,Math.min((capacity.get(h)??0)+1,eligible.get(u)??0))
  })
  const available=[...capacity.values()].reduce((a,b)=>a+b,0)
  const capTotal=Math.min(slots,Math.max(1,inflight+available))
  if(Array.isArray(levels)&&levels.length===4){
    return levels.map((lvl,i)=>i===0||lvl<=capTotal)
  }
  return one.map((_,i)=>i<capTotal)
}
export class ComputeQueue {
  jobs=[]
  stale=0
  add(op,run,valid,epoch=null){
    if(epoch!==null){
      const existing=this.jobs.findIndex(j=>j.op===op&&j.epoch===epoch)
      if(existing>=0){this.jobs[existing]={op,run,valid,epoch,age:this.jobs[existing].age};return}
    }
    this.jobs.push({op,run,valid,epoch,age:0})
  }
  prune(){
    const kept=[]
    for(const job of this.jobs){
      if(job.valid())kept.push(job)
      else this.stale++
    }
    this.jobs=kept
    return kept.length
  }
  async take(preferred){
    this.jobs.sort((a,b)=>(a.op===preferred?-1:a.op)-a.age-((b.op===preferred?-1:b.op)-b.age))
    while(this.jobs.length){
      const job=this.jobs.shift()
      if(!job.valid()){this.stale++;continue}
      for(const other of this.jobs)other.age++
      const value=await job.run()
      if(job.valid())return value
      this.stale++
    }
    return null
  }
}
export function controller({ranker,policy,tokenizer,query,requests,ms,window=384,cut=null,context=null,cap=6,slots=4,resume,modelId,lowSpecMode=false}){
  const timed=requests==null
  if(timed)requests=Infinity
  const lowSpec=Boolean(lowSpecMode)
  const maxPoolLimit=lowSpec?8:48
  const origin=performance.now()
  const pages=[],roots=new Map(),counts=new Map(),past=new Map(),recent=[],rtt=[]
  const configuredLevels=Array.isArray(policy?.slotLevels)&&policy.slotLevels.length===4?policy.slotLevels:null
  const isHighConc=()=>{
    if(!configuredLevels)return false
    if(!ms)return true // Continuous mode (Side Panel default): full high concurrency immediately
    if(sentCount>=16)return true // Deep expand rounds: full high concurrency
    const avgRtt=rtt.length?rtt.reduce((a,b)=>a+b,0)/rtt.length:0
    return rtt.length>=2&&avgRtt>=250 // Slow portals (e.g. Canvas): boost concurrency automatically
  }
  const activeLevels=()=>isHighConc()?configuredLevels:null
  const activeSlots=()=>activeLevels()?Math.max(...activeLevels()):slots
  let peak=0,last=null,width=lowSpec?8:(configuredLevels&&!ms?16:12),op=1,processed=0,gate=0,confidence=0,ranked=[],lastCost=0
  let expand=null
  let previous=null,reports=0,lastReport=0,lastUrl=null,lastConfidence=-Infinity,prevBertWeight=null
  const seen=new Set(),seenLinks=new Set(),queryWords=terms(query??'')[0],information=new Map()
  const caps=new Map(),explored=new Set(),departures=new Map(),firstSeenMs=new Map(),futureValues=new Map()
  const cheapTopStreak=new Map(),probedUrls=new Set(),branchSoftUsed=new Map(),probeEvents=[]
  let totalProbes=0,roundIdx=0,lastStreakSig=''
  const jobs=new ComputeQueue()
  const details=()=>{
    const now=performance.now()
    return {reports,lastReport,now,waiting:Array.from(departures.values(),t=>now-t),past,previous,explored,information}
  }
  let sentCount=0
  const bestBranch=()=>{
    let win=null,hi=-Infinity
    for(const [b,arr] of past){
      if(!arr.length)continue
      const m=Math.max(...arr)
      if(m>hi){hi=m;win=b}
    }
    return win
  }
  const count=b=>counts.get(b)??0
  const quota=b=>{
    let base
    if(policy.hierarchy)base=caps.get(b)??cap
    else{
      const h=past.get(b)??[]
      base=h.length<3?cap:Math.max(...h.slice(-2))-Math.max(...h.slice(0,-2))>.25?cap+2:Math.max(1,cap-2)
    }
    // Adaptive high concurrency (continuous, slow-RTT portal, or deep expand sent>=16):
    // scale branch quota with progress and never starve the #1 winning branch while irrelevant branches sit at 0.
    // Fast 5s timed searches keep the exact trained cap=6 branch stop-loss.
    if(isHighConc()||sentCount>=16){
      const scaled=Math.max(base,cap+Math.floor(Math.max(0,sentCount-8)/4))
      return b&&b===bestBranch()?scaled+cap:scaled
    }
    return base
  }
  const enabled=cut?.available&&Number.isFinite(cut.report)&&Number.isFinite(cut.slope)&&cut.slope>0&&Number.isFinite(cut.offset)
  const mask=()=>[true,true,false]
  const collections=[pages,roots,counts,past,recent,rtt,seen,seenLinks,information,caps,explored]
  if(resume){
    if(resume.version!==32||resume.query!==query||resume.modelId!==modelId)throw Error('恢复模型或查询不匹配')
    collections.forEach((v,i)=>{
      for(const item of resume.collections[i])Array.isArray(v)?v.push(item):v instanceof Map?v.set(...item):v.add(item)
    })
    ;({peak,last,width,op,processed,gate,confidence,ranked,lastCost,previous,reports,lastUrl,expand,prevBertWeight=null}=resume)
    lastReport=origin-resume.elapsed
    if(policy.experts){
      // 恢复时排除用户暂停期间的时间。兼容旧快照，未知年龄按刚发现处理。
      for(const [url,age] of resume.waitAges??[])if(Number.isFinite(age)&&age>=0)firstSeenMs.set(url,origin-age)
      for(const page of pages)for(const [u] of page.links)if(!firstSeenMs.has(u))firstSeenMs.set(u,origin)
    }
    lastConfidence=resume.lastConfidence??-Infinity
    if(resume.probeState){
      totalProbes=resume.probeState.totalProbes??0
      roundIdx=resume.probeState.roundIdx??0
      lastStreakSig=resume.probeState.lastStreakSig??''
      for(const [k,v] of resume.probeState.cheapTopStreak??[])cheapTopStreak.set(k,v)
      for(const u of resume.probeState.probedUrls??[])probedUrls.add(u)
      for(const [k,v] of resume.probeState.branchSoftUsed??[])branchSoftUsed.set(k,v)
      for(const ev of resume.probeState.probeEvents??[])probeEvents.push(ev)
    }
    if(resume.feedback)ranker.restore(resume.feedback)
    for(const url of resume.retry){
      const b=roots.get(url)
      if(roots.delete(url))counts.set(b,Math.max(0,count(b)-1))
    }
  }
  return {
    maxPerHost: policy?.maxPerHost ?? null,
    currentMaxPerHost(){
      if(!policy?.maxPerHost)return 2
      return isHighConc()?policy.maxPerHost:2
    },
    snapshot(retry=[]){
      const now=performance.now()
      const ages=policy.experts?{waitAges:Array.from(firstSeenMs,([u,t])=>[u,Math.max(0,now-t)])}:{}
      const probeState=(policy.conflictProbe||policy.softQuotaExtra>0)?{
        totalProbes,roundIdx,lastStreakSig,
        cheapTopStreak:[...cheapTopStreak],probedUrls:[...probedUrls],
        branchSoftUsed:[...branchSoftUsed],probeEvents:probeEvents.slice(),
      }:null
      return structuredClone({version:32,query,modelId,...ages,collections:collections.map(v=>[...v]),peak,last,width,op,
        processed,gate,confidence,ranked,lastCost,previous,reports,lastUrl,expand,lastConfidence,prevBertWeight,
        ...(probeState?{probeState}:{}),
        elapsed:performance.now()-lastReport,feedback:ranker.snapshot?.(),retry:[...retry]})
    },
    observe(page,_,p){
      if(pages.some(x=>x.url===page.url))return
      if(pages.length&&!pages.some(x=>x.links.some(([u])=>u===page.url))){
        // 真实网页 302 重定向或同站已开标签页注入时挂回父页，避免抛出“来源尚不可见”。
        const parent=pages.find(x=>x.url===page.source?.url)??pages[0]
        parent.links.push([page.url,p.titles?.[0]||page.source?.text||'',0])
      }
      const rawLinks=p.occurrences??Array.from(p.links,([u,e])=>[u,p.linkDescs?.get(u)||e?.text||'',Number(!!p.mainLinks?.has(u))])
      const rawLabels=new Map()
      for(const [u,label] of rawLinks){
        const clean=String(label??'').trim()
        if(clean&&clean.length>(rawLabels.get(u)?.length??0))rawLabels.set(u,clean)
      }
      const links=rawLinks.map(([u,label,main])=>{
        const desc=p.linkDescs?.get(u)||''
        return [u,desc&&desc.length>(label?.length??0)?desc:(label||desc),main]
      })
      let titles=p.titles??[]
      let paragraphs=p.paragraphs??[]
      let blocks=p.blocks??[]
      let bestAnchor=''
      const bodyLen=paragraphs.join(' ').trim().length
      const hasOwnHeading=(p.headings?.length??0)>0||(titles.filter(t=>String(t??'').trim()).length>=2)
      const isSpaShell=Boolean(p.isJsShell)||(!hasOwnHeading&&bodyLen<120&&!(p.mainLinks?.size))
      if(pages.length&&isSpaShell){
        // Prefer full untruncated anchor label from occurrences (prev.rawLabels) over compactDesc/page.source.text.
        for(const prev of pages){
          const clean=String(prev.rawLabels?.get(page.url)??'').trim()
          if(clean.length>bestAnchor.length)bestAnchor=clean
        }
        if(!bestAnchor){
          for(const prev of pages)for(const [u,label] of prev.links){
            const clean=String(label??'').trim()
            if(u===page.url&&clean.length>bestAnchor.length)bestAnchor=clean
          }
        }
        if(!bestAnchor)bestAnchor=String(page.source?.text??'').trim()
        if(bestAnchor){
          const parts=bestAnchor.split(' | ')
          if(parts.length>=2&&/^[a-z0-9\s]+$/.test(parts.at(-1)))parts.pop()
          const displayAnchor=parts.join(' · ').trim()||bestAnchor
          if(!paragraphs.some(t=>t.includes(displayAnchor)))paragraphs=[...paragraphs,displayAnchor]
          const title0=String(titles[0]??'').trim()
          // Feed rescued SPA anchor text into BOTH titles and semantic blocks so lexical title coverage
          // and the neural encoder (visible-inputs.mjs blocks()) actually read it instead of bare shell titles like "Canvas LMS".
          if(!titles.some(t=>t.toLowerCase().includes(displayAnchor.toLowerCase()))){
            titles=[displayAnchor,...titles]
          }
          if(!blocks.some(b=>(b.text||'').includes(displayAnchor))){
            const combinedTitle=title0&&!displayAnchor.toLowerCase().includes(title0.toLowerCase())
              ? `${displayAnchor} · ${title0}` : displayAnchor
            blocks=[
              {kind:'title',order:-1,text:combinedTitle,targets:[],heading:'',breadcrumb:''},
              ...blocks.filter(b=>b.kind!=='title'),
              {kind:'p',order:blocks.length,text:displayAnchor,targets:[],heading:displayAnchor,breadcrumb:''},
            ]
          }
          page.pageTitle=displayAnchor.slice(0,140)
          page.extractedTitle=page.pageTitle
        }
      }
      pages.push({url:page.url,titles,headings:p.headings,paragraphs,blocks,links,rawLabels})
      const nowSeen=performance.now()
      if(!firstSeenMs.has(page.url))firstSeenMs.set(page.url,nowSeen)
      for(const [u] of links)if(!firstSeenMs.has(u))firstSeenMs.set(u,nowSeen)
      context?.observe(pages.at(-1))
      jobs.prune()
      if(policy.hierarchy)information.set(roots.get(page.url),gain(pages.at(-1),seen,seenLinks,queryWords))
      const rawEvidence=[...p.titles,...p.headings,...p.paragraphs].filter(Boolean).join(' ').slice(0,480)
      if(bestAnchor&&isSpaShell){
        const parts=bestAnchor.split(' | ')
        if(parts.length>=2&&/^[a-z0-9\s]+$/.test(parts.at(-1)))parts.pop()
        const displayAnchor=parts.join(' · ').trim()||bestAnchor
        const title0=String(p.titles?.[0]??'').trim()
        page.v3Evidence=(title0&&!displayAnchor.toLowerCase().includes(title0.toLowerCase())
          ? `${displayAnchor} · ${title0}` : displayAnchor).slice(0,480)
      }else{
        page.v3Evidence=rawEvidence
      }
    },
    timing(delay,url){departures.delete(url);rtt.push(delay);if(rtt.length>5)rtt.shift()},
    async round(eligible,sent,inflight,left,valid,explorationSlots=0,publish=()=>{}){
      sentCount=sent
      if(!pages.length)return null
      const snapshot=pages.length
      const current=valid
      const score=data=>ranker.score(lowSpec?{...data,maxPool:maxPoolLimit}:data,valid)
      valid=()=>pages.length===snapshot&&current()
      const started=performance.now()
      jobs.prune()
      jobs.add(0,()=>graph(query,pages),valid,snapshot)
      const s=await jobs.take(0)
      if(!s)return null
      if(context)s.contextState=context
      const m=pages.length,n=s.urls.length-m
      const curLevels=activeLevels(), effSlots=activeSlots()
      const system=k=>[...(timed?[Math.log1p(sent),Math.log1p(sent*1000/Math.max(1,ms?ms-left+performance.now()-started:performance.now()-origin))]:[sent/requests,1-sent/requests]),ms?Math.max(0,(left-(performance.now()-started))/ms):0,
        Number(!ms),rtt.reduce((a,b)=>a+b,0)/Math.max(1,rtt.length)/1000,lastCost/1000,
        inflight/effSlots,jobs.prune(),confidence,last??0,Math.log1p(n),k/48]
      const finish=(picks=[],decision=gate,widen=false,fastLane=null)=>{
        lastCost=performance.now()-started
        const report=decision>0&&(lastUrl!==ranked[0].url||confidence>lastConfidence+.25)
        if(report){
          reports++;lastReport=performance.now();lastUrl=ranked[0].url;lastConfidence=confidence
        }
        const probability=enabled?1/(1+Math.exp(-(cut.slope*confidence+cut.offset))):null
        const highlighted=enabled&&lastUrl===ranked[0]?.url&&confidence>=cut.report
        return {picks,ranked,report:report&&highlighted,highlighted,probability,stop:false,widen,fastLane,probeEvents:probeEvents.slice()}
      }
      // 上一轮选择 P2 时，在已有 HTTP 请求的空窗内提前精排；临近截止尾部窗口优先结算已打开页。
      let early=null
      const tailSettleMs=policy.tailSettleMs??0
      const avgRttNow=rtt.length?rtt.reduce((s,v)=>s+v,0)/rtt.length:0
      const effTailSettleMs=tailSettleMs>0?(rtt.length?Math.min(tailSettleMs,Math.max(40,avgRttNow*1.25)):tailSettleMs):0
      const inTailSettle=Boolean(timed&&ms>0&&effTailSettleMs>0&&left<=effTailSettleMs)
      if(m!==processed){
        const h=recent.length?[peak,Math.max(...recent)-Math.min(...recent),1,recent.length/3]:[0,0,0,0]
        jobs.add(1,()=>score(prepare(s,true,tokenizer,width,h,window)),valid)
        if(!inTailSettle&&n&&eligible.size&&sent<requests){
          jobs.add(2,async()=>{
            const data=prepare(s,false,tokenizer,width)
            return {data,scores:await score(data)}
          },valid)
          if(op===2&&inflight>0){
            early=await jobs.take(2)
            if(!valid())return null
          }
        }
        const a=await jobs.take(1)
        if(!valid())return null
        ranked=a.pool.map((i,j)=>({url:pages[i].url,rank:a.rank[j],semantic:a.semantic[j],cheap:a.cheap[i]}))
        const sortedRanks=ranked.map(r=>r.rank).sort((x,y)=>x-y)
        const medianRank=sortedRanks[Math.floor((sortedRanks.length-1)/2)]??0
        for(const row of ranked){
          const b=roots.get(row.url)
          if(b&&pages.slice(processed).some(p=>p.url===row.url)){
            past.set(b,[...past.get(b)??[],row.rank])
            ranker.outcome?.(row.url,Math.tanh(row.rank-medianRank))
          }
        }
        ranked.sort((a,b)=>b.rank-a.rank)
        publish(ranked)
        const best=ranked[0].rank
        confidence=a.stop
        const gateObs={system:system(0),branches:[[best,0,0,0,last??0,0,0,0,0,0]],
          mask:[[true],[false,true,false,false],one,one,mask()]}
        const g=await policy.decide(policy.hierarchy?enrich(gateObs,details()):gateObs,true)
        if(!valid())return null
        gate=Math.min(1,g.action[4])
        if(!mask()[gate])throw Error('禁止未校准判停')
        last=Math.max(last??confidence,confidence)
        peak=recent.length?Math.max(peak,best):best
        recent.push(best);if(recent.length>3)recent.shift()
        processed=m
      }
      if(!n||!eligible.size||sent>=requests||inflight>=effSlots||inTailSettle)return finish()
      if(jobs.jobs.length)early=await jobs.take(2)
      if(!valid())return null
      const data=early?.data??prepare(s,false,tokenizer,expand?.epoch===m?expand.width:width)
      let a,pool
      do{
        if(!early)jobs.add(data.k>width?3:2,()=>score(data),valid)
        a=early?.scores??await jobs.take(op)
        early=null
        if(!valid())return null
        if(a.initial?.futureValue)data.urls.forEach((u,i)=>futureValues.set(u,a.initial.futureValue[i]))
        if(a.refined?.futureValue)a.pool.forEach((idx,j)=>futureValues.set(data.urls[idx],a.refined.futureValue[j]))
        pool=a.pool.map((i,j)=>({i,j,u:data.urls[i]})).filter(x=>eligible.has(x.u)&&!roots.has(x.u))
        if(pool.length||a.pool.length>=Math.min(maxPoolLimit,n))break
        data.k=Math.min(maxPoolLimit,data.k*2)
      }while(true)
      if(!pool.length)pool=data.urls.map((u,i)=>({u,i,j:null})).filter(x=>eligible.has(x.u)&&!roots.has(x.u))
        .sort((x,y)=>a.cheap[y.i]-a.cheap[x.i]).slice(0,8)
      if(!pool.length)return finish()
      const covered=terms(pages.flatMap(p=>p.titles).join(' '))[0]
      const bw=a.refined?.weights?.[14]??0
      const bwDelta=a.refined&&prevBertWeight!==null?bw-prevBertWeight:0
      if(a.refined)prevBertWeight=bw
      const otherTrust=a.refined?.trust?a.refined.trust.slice(0,14).reduce((s,v)=>s+v,0)/14:0
      for(const x of pool){
        const refs=s.refs.get(x.u)
        x.parent=pages[refs[0][0]].url
        x.b=roots.get(x.parent)??x.u
        const rawBert=x.j!==null&&a.refined?a.semantic[x.j]:0
        const conflict=x.j!==null&&a.refined?Math.tanh(rawBert-a.cheap[x.i]):0
        x.signals=x.j===null?[0,a.cheap[x.i],0,0,0,0,0,0]:[rawBert,a.rank[x.j],conflict,
          a.refined?.opposition??0,a.refined?.trust[14]??0,otherTrust,bw,bwDelta]
        x.words=terms(refs.map(r=>r[1]).join(' '))[0]
      }
      const branches=pool.map(({b,i,j,words},l)=>{
        const h=past.get(b)??[]
        return [j===null?a.cheap[i]:a.rank[j],a.cheap[i],s.scores[m+i][7],count(b)/(timed?Math.max(1,sent):requests),
          h.length?Math.max(...h):0,h.length>2?h.at(-1)-h.at(-3):0,pool.filter(x=>x.b===b).length/pool.length,
          Math.max(...pool.map((x,t)=>t===l?0:sim(words,x.words))),sim(words,covered),Number(j!==null)]
      })
      const isStrong=x=>Boolean(policy.unmaskStrong&&x.j!==null&&a.semantic[x.j]>=2&&a.rank[x.j]>0)
      // Strict Slot-1 protection: NEVER inject softExempt into `allowed` before policy.decide(obs).
      let allowed=pool.map(x=>count(x.b)<quota(x.b)||isStrong(x))
      if(!allowed.some(Boolean)){
        const min=Math.min(...pool.map(x=>count(x.b)))
        allowed=pool.map(x=>count(x.b)===min)
      }
      const obs={system:system(a.pool.length),branches,timed,slotLevelsOverride:curLevels,
        mask:[allowed,[true,true,true,a.pool.length<Math.min(maxPoolLimit,n)],slotMask(pool,allowed,eligible,inflight,effSlots,curLevels),one.map(()=>true),mask()]}
      let similarities
      if(policy.hierarchy){
        const remaining=new Map(),scored=new Set(a.pool)
        data.urls.forEach((u,i)=>{
          if(!eligible.has(u)||roots.has(u)||scored.has(i))return
          const b=roots.get(pages[s.refs.get(u)[0][0]].url)??u
          remaining.set(b,(remaining.get(b)??0)+1)
        })
        similarities=pool.map((x,i)=>pool.map((y,j)=>{
          if(i===j)return 0
          const v=a.embeddings?.[x.j],w=a.embeddings?.[y.j]
          return Math.max(sim(x.words,y.words),v&&w?Math.min(1,v.reduce((t,r,k)=>t+r*w[k],0)):0)
        }))
        enrich(obs,{...details(),pool,remaining,similarities})
      }
      if(policy.experts){
        const avgRtt=rtt.length?rtt.reduce((s,v)=>s+v,0)/rtt.length:150
        const observedAtMs=performance.now()
        const elapsedMs=ms?Math.max(0,ms-left+(observedAtMs-started)):observedAtMs-origin
        obs.extraCand=extractCandidateExtra(pool.map(x=>x.u),{
          nowMs:elapsedMs,msBudget:ms||null,rttMs:avgRtt,
          observedAtMs,firstSeenMs,
          futureValues,hasBertFlags:pool.map(x=>Number(x.j!==null)),
        })
      }
      const d=await policy.decide(obs)
      if(!valid())return null
      let [pick,compute,,,decision]=d.action
      decision=Math.min(1,decision)
      if(!allowed[pick]||!mask()[decision])throw Error('调度动作非法')
      width=lowSpec?Math.min(maxPoolLimit,d.shortlist):d.shortlist;op=compute
      const picks=[],hosts=new Map()
      const validIds=pool.map((_,i)=>i).filter(i=>allowed[i])
      let queue=[pick,...validIds.filter(i=>i!==pick).sort((i,j)=>d.priorities[j]-d.priorities[i])]
      if(policy.hierarchy&&decision!==2){
        queue=routeQueue(pick,validIds,d.priorities,pool.map(x=>x.b),previous,explored,similarities,d.action[5],policy.branchFirst)
        const half=Math.max(1,Math.floor(cap/2))
        caps.set(pool[queue[0]].b,[half,cap,cap+half][d.action[6]])
        const within=queue.filter(i=>count(pool[i].b)<quota(pool[i].b)||isStrong(pool[i]))
        if(within.length&&(!policy.branchFirst||!within.includes(queue[0])))queue=within
        pick=queue[0]
      }
      let fastLane=null
      const freeSlots=d.concurrency-inflight
      if(op===0&&freeSlots>=1){
        const scan=freeSlots>=2?queue.slice(1):queue
        const fast=scan.filter(t=>pool[t].j!==null&&a.semantic[pool[t].j]>0&&
          a.cheap.filter(v=>v>a.cheap[pool[t].i]).length>=d.concurrency)
          .sort((i,j)=>a.semantic[pool[j].j]-a.semantic[pool[i].j])[0]
        if(fast!==undefined){
          if(freeSlots>=2){
            queue.splice(queue.indexOf(fast),1);queue.splice(1,0,fast);fastLane=pool[fast].u
          }else if(a.semantic[pool[fast].j]>=1.5&&fast!==queue[0]){
            queue.splice(queue.indexOf(fast),1);queue.splice(0,0,fast);fastLane=pool[fast].u
          }
        }
      }
      // Update conflict streak ONLY after valid() passes & only on genuinely new round state (never cancelled retries).
      const softExempt=new Set()
      const conflictReady=new Set()
      if(policy.conflictProbe||policy.softQuotaExtra>0){
        const streakSig=`${m}:${sent}:${eligible.size}:${roots.size}`
        const cheapOrd=a.order??data.urls.map((_,i)=>i).sort((i,j)=>a.cheap[j]-a.cheap[i])
        const sortedCheap=[...a.cheap].sort((x,y)=>x-y)
        const medianCheap=sortedCheap[Math.floor((sortedCheap.length-1)/2)]??0
        const topNow=new Set()
        let rPos=0
        for(const idx of cheapOrd){
          const u=data.urls[idx]
          if(!eligible.has(u)||roots.has(u))continue
          rPos++
          if(rPos<=2)topNow.add(u)
          else break
        }
        if(streakSig!==lastStreakSig){
          roundIdx++
          lastStreakSig=streakSig
          for(const u of [...cheapTopStreak.keys()])if(!topNow.has(u))cheapTopStreak.delete(u)
          for(const u of topNow)cheapTopStreak.set(u,(cheapTopStreak.get(u)??0)+1)
        }
        const minStreak=policy.conflictMinStreak??2
        const maxProbes=policy.conflictMaxProbes??2
        const bestByBranch=new Map()
        for(const x of pool){
          if(x.j===null||probedUrls.has(x.u)||totalProbes>=maxProbes)continue
          const streak=cheapTopStreak.get(x.u)??0
          if(streak>=minStreak&&a.semantic[x.j]<-0.5&&a.cheap[x.i]>medianCheap){
            conflictReady.add(x.u)
            if(policy.softQuotaExtra>0&&count(x.b)>=quota(x.b)&&(branchSoftUsed.get(x.b)??0)<policy.softQuotaExtra){
              const prev=bestByBranch.get(x.b)
              if(!prev||a.cheap[x.i]>a.cheap[prev.i])bestByBranch.set(x.b,x)
            }
          }
        }
        for(const x of bestByBranch.values())softExempt.add(x.u)
      }
      let conflictProbeUrl=null
      const highConfidence=Boolean((enabled&&confidence>=cut.report)||(ranked.length&&ranked[0].semantic>=2.0&&ranked[0].rank>=1.5))
      if(policy.conflictProbe&&!fastLane&&!highConfidence&&freeSlots>=2&&totalProbes<(policy.conflictMaxProbes??2)&&conflictReady.size){
        const slot1Idx=queue[0]
        const cCand=pool.map((_,t)=>t).filter(t=>{
          if(t===slot1Idx)return false
          const x=pool[t]
          if(!conflictReady.has(x.u)||(eligible.get(x.u)??0)<=0)return false
          return count(x.b)<quota(x.b)||isStrong(x)||softExempt.has(x.u)
        }).sort((i,j)=>a.cheap[pool[j].i]-a.cheap[pool[i].i])[0]
        if(cCand!==undefined){
          const existingPos=queue.indexOf(cCand)
          if(existingPos>=0)queue.splice(existingPos,1)
          queue.splice(1,0,cCand)
          conflictProbeUrl=pool[cCand].u
        }
      }
      // On the very first wave (m === 1, seed only), cap blind depth-1 fan-out to 6 so spare slots stay ready for depth-2 hubs.
      const waveConcurrency = (m === 1 && effSlots > 6) ? Math.min(6, Math.max(1, d.concurrency)) : Math.max(1, d.concurrency)
      for(const t of queue){
        if(picks.length+inflight>=waveConcurrency||sent+picks.length>=requests)break
        const {u,b}=pool[t],host=new URL(u).hostname
        const overQuota=count(b)>=quota(b)
        const isProbe=u===conflictProbeUrl
        // Slot-1 invariant: a probe/soft-quota candidate can NEVER take Slot 1 (picks.length === 0).
        if(isProbe&&picks.length===0)continue
        const isExempt=isStrong(pool[t])||(isProbe&&softExempt.has(u))
        if((hosts.get(host)??0)>=(eligible.get(u)??0)||(t!==pick&&!isProbe&&u!==fastLane&&overQuota&&!isExempt))continue
        if(isProbe&&overQuota&&!isExempt)continue
        if(isProbe){
          probedUrls.add(u)
          totalProbes++
          if(overQuota)branchSoftUsed.set(b,(branchSoftUsed.get(b)??0)+1)
          probeEvents.push({round:roundIdx,url:u,cheap:a.cheap[pool[t].i],sem:pool[t].j!==null?a.semantic[pool[t].j]:null,softQuota:overQuota,slot:picks.length+1})
        }
        if(policy.hierarchy){if(!picks.length)previous=b;explored.add(b);departures.set(u,performance.now())}
        ranker.sent?.(u,pool[t].parent);picks.push(u);roots.set(u,b);counts.set(b,count(b)+1);hosts.set(host,(hosts.get(host)??0)+1)
      }
      let extras=0
      if(timed && !inflight && picks.length && picks.length<effSlots && left>450 &&
         rtt.length && Math.max(...rtt)<180) {
        const scores=new Map(data.urls.map((u,i)=>[u,a.cheap[i]]))
        for(const u of directoryPeers(pages[0],eligible,roots,scores)){
          if(picks.length>=effSlots)break
          const host=new URL(u).hostname
          if((hosts.get(host)??0)>=(explorationSlots||eligible.get(u)))continue
          if(policy.hierarchy){explored.add(u);departures.set(u,performance.now())}
          ranker.sent?.(u,pages[0].url)
          picks.push(u);roots.set(u,u);counts.set(u,1)
          hosts.set(host,(hosts.get(host)??0)+1)
          extras++
        }
      }
      const widen=decision!==2&&compute===3&&a.pool.length<Math.min(48,n)&&sent+picks.length<requests
      expand=widen?{epoch:m,width:Math.min(48,n,Math.max(2*a.pool.length,width))}:null
      if(widen)jobs.add(3,async()=>({data:prepare(s,false,tokenizer,expand.width),scores:await score(prepare(s,false,tokenizer,expand.width))}),valid,snapshot)
      if(typeof globalThis.__pgsDiag==='function'){
        const cheapOrder=a.order??data.urls.map((_,i)=>i).sort((i,j)=>a.cheap[j]-a.cheap[i])
        const cheapRank=new Map();cheapOrder.forEach((idx,r)=>cheapRank.set(data.urls[idx],r+1))
        const poolSet=new Set(pool.map(x=>x.u))
        globalThis.__pgsDiag({
          query,elapsedMs:performance.now()-origin,leftMs:left,openedCount:m,pendingCount:n,inflight,
          width:a.pool.length,concurrency:d.concurrency,action:d.action,picks,extras,
          cheapTop:cheapOrder.slice(0,24).map((idx,r)=>({u:data.urls[idx],rank:r+1,cheap:a.cheap[idx],inPool:poolSet.has(data.urls[idx]),eligible:eligible.has(data.urls[idx]),sent:roots.has(data.urls[idx])})),
          pool:pool.map((x,idx)=>({u:x.u,cheapRank:cheapRank.get(x.u)??null,cheap:a.cheap[x.i],rank:x.j!==null?a.rank[x.j]:null,sem:x.j!==null?a.semantic[x.j]:null,allowed:allowed[idx],prio:d.priorities[idx],qPos:queue.indexOf(idx),picked:picks.includes(x.u),branch:x.b,count:count(x.b),quota:quota(x.b)})),
          cheapRankAll:Object.fromEntries(cheapRank),
        })
      }
      return {...finish(picks,Math.max(gate,decision),widen,fastLane),extras}
    }
  }
}

let webGpuSupportPromise=null
export async function hasWebGpu(){
  if(webGpuSupportPromise)return webGpuSupportPromise
  webGpuSupportPromise=(async()=>{
    try{
      if(typeof navigator==='undefined'||!navigator.gpu?.requestAdapter)return false
      return Boolean(await navigator.gpu.requestAdapter())
    }catch{
      return false
    }
  })()
  return webGpuSupportPromise
}

async function loadBundleInner(onProgress=null){
  const {ort,PreTrainedTokenizer}=await import('./v3/lib.mjs')
  const base=new URL('./v3/',import.meta.url)
  const bundle=await readV3Json(base,'bundle.json')
  const {ranker:r,policy:p,provider,cuts}=bundle
  if(r.ranker!==p.ranker)throw Error('模型版本不一致')
  if(provider==='webgpu'&&!(await hasWebGpu())){
    const err=new Error('NO_WEBGPU: 当前设备暂不支持 WebGPU，已自动切换轻量快速模式')
    err.code='NO_WEBGPU'
    throw err
  }
  await ensureV3Models(base,bundle,onProgress)
  ort.env.wasm.numThreads=1
  ort.env.wasm.wasmPaths=new URL('./vendor/',import.meta.url).href
  ort.env.logLevel='error'
  const tokenizer=new PreTrainedTokenizer(await readV3Json(base,'tokenizer.json'),await readV3Json(base,'tokenizer_config.json'))
  tokenizer.modeBase=r.vocab[0]-2
  const experts=await loadExpertConfig(ort,base,bundle,provider)
  let ranker
  try{
    ranker=await loadRanker(ort,base,r,{provider,experts})
    const policy=await loadPolicy(ort,base,p,r.ranker,provider,experts)
    return {modelId:r.ranker+"/"+p.source+(experts?"/"+experts.fingerprint.slice(0,12):""),window:r.window,ranker,policy,tokenizer,cuts,
      close:()=>Promise.all([policy.close(),ranker.close(),experts?.close?.()])}
  }catch(e){await Promise.allSettled([ranker?.close(),experts?.close()]);throw e}
}
async function loadBundle(onProgress=null){
  if(typeof navigator!=='undefined'&&navigator.locks?.request){
    return navigator.locks.request('pgs-webgpu-session-load',()=>loadBundleInner(onProgress))
  }
  return loadBundleInner(onProgress)
}

// 仅复用空闲模型实例。任务独占实例和输入缓存，避免并发串题；支持单飞后台预热。
export function poolOf(load,ttl=120000){
  let idle,timer,warming=null,activeCount=0
  const scheduleEvict=model=>{
    clearTimeout(timer)
    timer=setTimeout(()=>{
      if(idle===model){
        idle=null
        model.close().catch(()=>{})
      }
    },ttl)
    timer.unref?.()
  }
  const open=async opts=>{
    if(!idle&&warming){
      try{await warming}catch{}
    }
    const previous=idle
    idle=null
    clearTimeout(timer)
    activeCount++
    let model
    try{
      model=previous??await load(opts?.onProgress)
    }catch(e){
      activeCount--
      throw e
    }
    const cut=model.cuts[opts.ms||'continuous']
    const context=opts.seed?contextState(opts.query,opts.seed,new Date(opts.contextAt??Date.now())):null
    const driver=controller({context,...opts,...model,cut:cut?.requests===opts.requests?cut:null})
    let released=false,poisoned=false
    return {...driver, contextInfo:context?.stats, perf:()=>model.ranker.getPerf?.()??null, invalidate(){poisoned=true}, async close(){
      if(released)return
      released=true
      activeCount=Math.max(0,activeCount-1)
      context?.flush()
      if(poisoned)return model.close().catch(()=>{})
      model.ranker.reset()
      if(idle)return model.close()
      idle=model
      scheduleEvict(model)
    }}
  }
  open.warm=async(onProgress=null)=>{
    if(idle)return {ok:true,warmed:true,reused:true,perf:idle.ranker.getPerf?.()??null}
    if(activeCount>0)return {ok:true,warmed:true,reused:true}
    if(warming)return warming
    warming=(async()=>{
      const t0=performance.now()
      const model=await load(onProgress)
      try{
        await model.ranker.warm?.()
        model.ranker.reset()
      }catch(e){
        await model.close().catch(()=>{})
        throw e
      }
      const perf=model.ranker.getPerf?.()??null
      if(idle||activeCount>0){await model.close().catch(()=>{});return {ok:true,warmed:true,reused:true,perf}}
      idle=model
      scheduleEvict(model)
      return {ok:true,warmed:true,reused:false,elapsedMs:Math.round(performance.now()-t0),perf}
    })().finally(()=>{warming=null})
    return warming
  }
  return open
}
const acquire=poolOf(loadBundle)
export async function openBundle(opts){return acquire(opts)}
export async function warmBundle(onProgress=null){return acquire.warm(onProgress)}
