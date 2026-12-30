// 仅使用按响应顺序收集到的页面。目标正文在返回之前从不传入。
const zeros = n => new Array(n).fill(0)
const sum = xs => xs.reduce((a,b)=>a+b,0)
const match = (a,b) => [...a].filter(x=>b.has(x)).length
const coverage = (a,b) => match(a,b)/Math.max(1,a.size)
const decoded = url => { try { return decodeURIComponent(url) } catch { return url } }
const NON_ASCII_FOLD_RE = /[\u00c0-\u024f\u1e00-\u1eff\uff00-\uffef]/
const foldLatin = text => {
  const s = String(text ?? '')
  if (!NON_ASCII_FOLD_RE.test(s)) return s
  return s.normalize('NFKC').replace(/[\u00c0-\u024f\u1e00-\u1eff]/gu, ch => ch.normalize('NFD').replace(/[\u0300-\u036f]/gu, ''))
}
const lower = text => foldLatin(text).toLowerCase().replaceAll('ß','ss').replaceAll('ς','σ')
const normalizeTechSymbols = text => text
  .replace(/(^|[^a-z0-9_])c\+\+(?=$|[^a-z0-9_+])/giu, '$1 cpp ')
  .replace(/(^|[^a-z0-9_])g\+\+(?=$|[^a-z0-9_+])/giu, '$1 gpp ')
  .replace(/(^|[^a-z0-9_])c#(?=$|[^a-z0-9_#])/giu, '$1 csharp ')
  .replace(/(^|[^a-z0-9_])f#(?=$|[^a-z0-9_#])/giu, '$1 fsharp ')
  .replace(/(^|[^a-z0-9_])asp\.net(?=$|[^a-z0-9_])/giu, '$1 aspnet dotnet ')
  .replace(/(^|[^a-z0-9_])\.net(?=$|[^a-z0-9_])/giu, '$1 dotnet ')
function tokens(text) {
  const t=normalizeTechSymbols(lower(text))
  const raw=t.match(/[\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af]|(?:(?![\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af])[\p{L}\p{N}])+/gu)??[]
  const out=[]
  for(const w of raw){
    const m=w.match(/^(\d+)([a-z]{3,})$/)
    if(m){out.push(m[1],m[2])}
    else out.push(w)
  }
  return out
}
const CAMEL_WORD_RE = /\b[A-Za-z]*?(?:[a-z][A-Z]|[A-Z]{2,}[a-z]{2,})[A-Za-z]*\b/g
function camelSubtokens(text) {
  const raw = String(text ?? '')
  const matches = raw.match(CAMEL_WORD_RE)
  if (!matches) return []
  const out = []
  for (const word of matches) {
    const camel = word
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .replace(/([A-Z]{2,})([A-Z][a-z])/g, '$1 $2')
    if (camel !== word) for (const w of tokens(camel)) out.push(w)
    // Also split ALLCAPS+lowercase identifiers like "VEXcode" -> "VEX code" without losing "HTMLParser" -> "HTML Parser".
    const acro = word.replace(/([A-Z]{2,})([a-z]{2,})/g, '$1 $2')
    if (acro !== word && acro !== camel) for (const w of tokens(acro)) out.push(w)
  }
  return out
}
function docTokens(text) {
  const base = tokens(text)
  const extra = camelSubtokens(text)
  return extra.length ? base.concat(extra) : base
}
function expandDocTokens(set) {
  for(const w of [...set]){
    const sub=w.match(/^(\d{1,3})([a-z])$/)
    if(sub){set.add(sub[1]);continue}
    const pref=w.match(/^([a-z]{2,})(\d{1,3})([a-z]?)$/)
    if(pref){set.add(pref[1]);set.add(pref[2]);if(pref[3])set.add(pref[2]+pref[3])}
  }
  return set
}
export function terms(text) {
  const t=tokens(text), chars=[...t.join('')]
  return [new Set(t),new Set(chars.slice(1).map((v,i)=>chars[i]+v))]
}
function docTerms(text) {
  const t=tokens(text), chars=[...t.join('')]
  const w=new Set(t)
  for(const s of camelSubtokens(text)) w.add(s)
  return [expandDocTokens(w),new Set(chars.slice(1).map((v,i)=>chars[i]+v)),t]
}
const COMMON_COMPOUND_HALVES = new Set([
  'a', 'an', 'the', 'in', 'on', 'to', 'of', 'at', 'by', 'or', 'as', 'is', 'it', 'no', 'so', 'up', 'we', 'he', 'me', 'be', 'do', 'go', 'my',
  'now', 'here', 'there', 'where', 'when', 'what', 'with', 'out', 'for', 'from', 'into', 'onto', 'over', 'under', 'some', 'any', 'every',
  'all', 'one', 'two', 'not', 'can', 'may', 'was', 'are', 'has', 'had', 'have', 'this', 'that', 'they', 'them', 'then', 'than', 'and', 'but',
  'you', 'our', 'his', 'her', 'its', 'who', 'how', 'why', 'get', 'set', 'use', 'new', 'old', 'see', 'way', 'day', 'man', 'men', 'work', 'time',
  'part', 'back', 'down', 'just', 'only', 'very', 'more', 'most', 'much', 'such', 'well', 'also', 'even', 'still', 'both', 'each', 'same', 'own',
])
const isPlausibleCompoundPair = (a, b) => Boolean(a && b && a.length >= 2 && b.length >= 2 && !(COMMON_COMPOUND_HALVES.has(a) && COMMON_COMPOUND_HALVES.has(b)))

// Symmetric compound-word matching: matches "VEXcode" <-> "VEX Code", "vexcode" <-> "VEX Code", and "VEX code" <-> "vexcode"
// while guarding against common stop-word collisions like "now here" <-> "nowhere".
function smartMatchCount(q, qSeq, docWords, docSeq) {
  const hitSet = new Set()
  for (const qt of q) {
    if (docWords.has(qt)) { hitSet.add(qt); continue }
    if (qt.length >= 4 && docSeq && docSeq.length >= 2) {
      for (let i = 0; i < docSeq.length - 1; i++) {
        if (docSeq[i].length + docSeq[i + 1].length === qt.length && docSeq[i] + docSeq[i + 1] === qt && isPlausibleCompoundPair(docSeq[i], docSeq[i + 1])) {
          hitSet.add(qt); break
        }
      }
    }
  }
  if (qSeq && qSeq.length >= 2) {
    for (let i = 0; i < qSeq.length - 1; i++) {
      const a = qSeq[i], b = qSeq[i + 1]
      if ((!hitSet.has(a) || !hitSet.has(b)) && isPlausibleCompoundPair(a, b) && docWords.has(a + b)) {
        hitSet.add(a); hitSet.add(b)
      }
    }
  }
  return hitSet.size
}
const smartCoverage = (q, qSeq, docWords, docSeq) => smartMatchCount(q, qSeq, docWords, docSeq) / Math.max(1, q.size)
const freq = values => {
  const f=new Map()
  for(const v of values) f.set(v,(f.get(v)??0)+1)
  return f
}
const quant = (x,i) => {
  const scale = i===3 ? 256 : [8,9].includes(i)?1:65535
  return Math.min(65535,Math.floor(Math.fround(Math.fround(x)*scale)+.5))/scale
}

const pageLexCache = new WeakMap()
const pagePackCache = new WeakMap()

export function graph(query,pages) {
  const m=pages.length, order=new Map(pages.map((p,i)=>[p.url,i]))
  if(!m||order.size!==m) throw Error('页面前缀错误')
  const refs=new Map(), depth=new Map([[pages[0].url,0]]), edges=[], degree=zeros(m)
  const origins=pages.map(p=>{const u=new URL(p.url);return u.host+'/'+u.pathname.split('/')[1]})
  pages.forEach((p,j)=>{
    if(!depth.has(p.url)) throw Error('来源尚不可见')
    for(const [url,anchor,main] of p.links){
      if(!refs.has(url)) refs.set(url,[])
      refs.get(url).push([j,anchor,main])
      if(!depth.has(url)) depth.set(url,depth.get(p.url)+1)
      if(!order.has(url)) order.set(url,order.size)
      edges.push([j,order.get(url)])
      degree[j]++
    }
  })
  const n=order.size, urls=[...order.keys()], qSeq=tokens(query), [q,g]=terms(query), docs=[]
  const x=urls.map((url,i)=>{
    const u=new URL(url),[words,grams,urlSeq]=docTerms(decoded(u.pathname+' '+u.search.slice(1))), row=zeros(15)
    docs.push(words)
    row[0]=smartCoverage(q,qSeq,words,urlSeq); row[2]=coverage(g,grams)
    if(i<m){
      const p=pages[i]
      let cached=pageLexCache.get(p)
      if(!cached){
        cached={title:docTerms([...p.titles,...p.headings].join(' ')),body:docTerms(p.paragraphs.join(' '))}
        pageLexCache.set(p,cached)
      }
      const [w,b,titleSeq]=cached.title
      const [bodyW,,bodySeq]=cached.body
      row[4]=smartCoverage(q,qSeq,w,titleSeq);row[5]=smartCoverage(q,qSeq,bodyW,bodySeq)
      row[2]=Math.max(row[2],coverage(g,b)); row[14]=1
    }
    const from=refs.get(url)??[]
    for(const [,label,main] of from){
      const [w,b,lblSeq]=docTerms(label)
      row[1]=Math.max(row[1],smartCoverage(q,qSeq,w,lblSeq));row[2]=Math.max(row[2],coverage(g,b))
      row[6]=Math.max(row[6],Number(main))
    }
    row[7]=1/(1+depth.get(url));row[8]=from.length;row[9]=new Set(from.map(([j])=>origins[j])).size
    return row
  })
  const avg=Math.max(1,sum(docs.map(s=>s.size))/n)
  const count=freq(docs.flatMap(d=>[...d].filter(t=>q.has(t))))
  docs.forEach((doc,i)=>{
    for(const t of doc) if(q.has(t)){
      const f=count.get(t);x[i][3]+=Math.log1p((n-f+.5)/(f+.5))*2.2/(1+1.2*(.25+.75*doc.size/avg))
    }
  })
  const seed=x.map((a,j)=>a[4]+a[5]+Number(j===0)), total=sum(seed)
  const prior=seed.map(v=>v/total), uniform=zeros(n).fill(1/n)
  let pr=uniform,pp=prior,hub=zeros(m).fill(1),auth=zeros(n)
  const norm=v=>{const k=Math.max(1,Math.sqrt(sum(v.map(x=>x*x))));return v.map(x=>x/k)}
  function advance(a,p) {
    const mass=Math.max(0,1-sum(degree.map((d,i)=>d?a[i]:0)))
    const y=p.map(v=>(.15+.85*mass)*v)
    for(const [i,j] of edges) y[j]+=.85*a[i]/degree[i]
    return y
  }
  for(let k=0;k<6;k++) {
    pr=advance(pr,uniform);pp=advance(pp,prior)
    auth=zeros(n)
    for(const [i,j] of edges) auth[j]+=hub[i]
    hub=zeros(m)
    for(const [i,j] of edges) hub[i]+=auth[j]
    hub=norm(hub);auth=norm(auth)
  }
  x.forEach((r,i)=>{r[10]=pr[i];r[11]=pp[i];r[12]=hub[i]??0;r[13]=auth[i]})
  for(const [i,j] of edges) x[j][12]=Math.max(x[j][12],hub[i])
  return {query,pages,urls,refs,scores:x.map(r=>r.map(quant))}
}

export function views(state,opened) {
  const {scores,query,pages}=state,m=pages.length
  const x=opened?scores.slice(0,m):scores.slice(m),n=x.length
  if(!n) throw Error('没有候选')
  const phi=x.map(()=>[]),stats=[],active=[]
  for(let k=0;k<14;k++) {
    const a=x.map(r=>r[k]), b=a.slice().sort((j,l)=>j-l)
    const lo=b[0],hi=b[n-1],mu=sum(a)/n,sd=Math.sqrt(sum(a.map(v=>(v-mu)**2))/n)
    const log=v=>Math.sign(v)*Math.log1p(Math.abs(v)),span=log(hi)-log(lo), rank=new Map()
    active.push(hi>lo)
    stats.push(hi>lo?[lo,hi,mu,sd,hi-b[n-2],a.filter(v=>v>0).length/n]:zeros(6))
    for(let i=0;i<n;) {
      let j=i+1
      while(j<n && b[j]===b[i])j++
      rank.set(b[i],(i+j-1)/2/Math.max(1,n-1))
      i=j
    }
    a.forEach((v,i)=>phi[i].push(hi>lo?[(log(v)-log(lo))/span,Math.max(-3,Math.min(3,(v-mu)/sd)),rank.get(v)]:zeros(3)))
  }
  return {phi,stats,active,ctx:[Number(opened),m,scores.length-m,[...query].length,query.trim().split(/\s+/u).filter(Boolean).length,
    Number(/\p{Nd}/u.test(query)),Number(n<2)]}
}

function relevance(query,text) {
  const qSeq=tokens(query),[q,g]=terms(query),[w,b,dSeq]=docTerms(text)
  const mc=smartMatchCount(q,qSeq,w,dSeq)
  return .5*(mc/Math.max(1,q.size))+.3*coverage(g,b)+.15*mc/Math.sqrt(Math.max(w.size,1))+
    .2*Number(Boolean(query.trim())&&lower(text).includes(lower(query)))
}
function blocks(p) {
  if (p.blocks?.length) return p.blocks
  return [['title',p.titles],['heading',p.headings],['p',p.paragraphs]].flatMap(([kind,values])=>
    values.filter(t=>t.trim()).map(text=>({kind,text}))).map((v,order)=>({...v,order}))
}
function nearby(query,text,size=320){
  if(text.length<=size)return text
  let best='',score=-Infinity
  for(let i=0;i<text.length;i+=Math.floor(size/2)){
    const part=text.slice(i,i+size),s=relevance(query,part)
    if(s>score){best=part;score=s}
  }
  return best
}
function sources(query,pages){
  return pages.map(p=>{
    const grouped=new Map()
    for(const b of p.blocks??[]) for(const u of new Set(b.targets??[])){
      if(!grouped.has(u)) grouped.set(u,[])
      grouped.get(u).push([b.heading??'',b.breadcrumb??'',b.text].map(t=>nearby(query,t)))
    }
    let hint=''
    if(!p.blocks?.length){
      const best=blocks(p).map(v=>({...v,r:relevance(query,v.text)})).sort((a,b)=>b.r-a.r)[0]
      if(best && best.kind!=='title' && best.r>0) hint=nearby(query,best.text,240)
    }
    return {title:p.titles.join(' '),hint,grouped}
  })
}

function card(state,url,src){
  const texts=new Set(),query=state.query
  for(const [i,anchor] of state.refs.get(url)){
    const {title,hint,grouped}=src[i]
    for(const parts of grouped.get(url)??[hint?['来源页片段 '+hint]:[]]){
      texts.add([...new Set([anchor,title,...parts,decoded(url),decoded(state.pages[i].url)].filter(Boolean))].join(' | '))
    }
  }
  const contexts=[...texts],scores=contexts.map(t=>relevance(query,t)),high=Math.max(...scores)
  const best=contexts[scores.indexOf(high)],[q]=terms(query)
  const features=[relevance(query,decoded(url)),high,sum(scores)/scores.length,
    Number(Boolean(query)&&lower(best).includes(lower(query))),coverage(q,expandDocTokens(terms(best)[0])),
    Math.min(1,scores.length/8),Math.min(1,[...best].length/384),Number(Boolean(query)&&lower(decoded(url)).includes(lower(query)))]
  return {features,units:[{text:decoded(url),kind:'url',order:-1},
    ...contexts.map((text,order)=>({text,kind:'context',order}))]}
}

function windows(units,tokenizer,size,overlap){
  const rows=[]
  for(const b of units){
    const seq=tokenizer.encode(b.text,{add_special_tokens:false})
    for(let off=0;off<seq.length;off+=size-overlap){
      const ids=seq.slice(off,off+size)
      rows.push({...b,ids,off,text:seq.length<=size?b.text:tokenizer.decode(ids,{skip_special_tokens:true})})
      if(off+size>=seq.length)break
    }
  }
  return rows
}

function pack(tokenizer,query,opened,url,units,limit) {
  const encode=t=>tokenizer.encode(t,{add_special_tokens:false})
  const modeBase=tokenizer.modeBase??256000
  const prefix=[2,opened?modeBase+1:modeBase,...encode(query).slice(0,opened?96:48),1]
  let room=(opened?limit:128)-prefix.length-1
  const selected=[],seen=new Set()
  const add=(w,cap)=>{
    const ids=w.ids.slice(0,Math.max(0,Math.min(cap,room-Number(selected.length>0))))
    if(!ids.length)return
    room-=ids.length+Number(selected.length>0)
    selected.push({...w,ids})
  }
  const byPosition=(a,b)=>a.order-b.order||a.off-b.off
  if(opened){
    const title=units.find(v=>v.kind==='title')
    if(title) add({...title,off:0,ids:encode(title.text)},40)
    add({order:-1,off:0,ids:encode(decoded(url))},24)
    const pins=selected.length
    const bodyUnitsRaw=units.filter(b=>b!==title&&b.kind!=='url')
    // Pre-filter giant single-page dumps (e.g. 2 MB API reference pages with 2,000+ blocks)
    // before invoking the JS tokenizer so prepare() never stalls the browser main thread.
    let bodyUnits=bodyUnitsRaw
    if(bodyUnitsRaw.length>72){
      const qRawPre=tokens(query),qPre=new Set([...qRawPre,...camelSubtokens(query)])
      const qJoinedPre=new Set()
      for(let i=0;i<qRawPre.length-1;i++)if(isPlausibleCompoundPair(qRawPre[i],qRawPre[i+1]))qJoinedPre.add(qRawPre[i]+qRawPre[i+1])
      const kept=new Set()
      for(let i=0;i<Math.min(20,bodyUnitsRaw.length);i++)kept.add(i)
      const scoredIdx=[]
      let lastHeadingIdx=-1
      for(let i=0;i<bodyUnitsRaw.length;i++){
        const u=bodyUnitsRaw[i]
        if(['h2','h3','heading'].includes(u.kind)) lastHeadingIdx=i
        const d=docTokens(u.text)
        let hits=0
        for(let j=0;j<d.length;j++){
          if(qPre.has(d[j])||qJoinedPre.has(d[j])) hits++
          if(j+1<d.length&&isPlausibleCompoundPair(d[j],d[j+1])&&qPre.has(d[j]+d[j+1])) hits+=2
        }
        if(hits>0) scoredIdx.push([i,hits,lastHeadingIdx])
      }
      scoredIdx.sort((a,b)=>b[1]-a[1]||a[0]-b[0])
      for(const [idx,,hIdx] of scoredIdx.slice(0,44)){
        if(hIdx>=0)kept.add(hIdx)
        kept.add(idx)
        if(idx>0)kept.add(idx-1)
      }
      bodyUnits=[...kept].sort((a,b)=>a-b).map(i=>bodyUnitsRaw[i])
    }
    const ws=windows(bodyUnits,tokenizer,144,0)
    const qRaw=tokens(query),q=new Set([...qRaw,...camelSubtokens(query)]),n=ws.length
    const qJoined=new Set()
    for(let i=0;i<qRaw.length-1;i++)if(qRaw[i].length>=2&&qRaw[i+1].length>=2)qJoined.add(qRaw[i]+qRaw[i+1])
    const docs=ws.map(w=>{
      const d=docTokens(w.text),extra=[]
      for(let i=0;i<d.length-1;i++){
        const joined=d[i]+d[i+1]
        if(joined.length>=4&&q.has(joined))extra.push(joined)
      }
      if(qJoined.size)for(const tok of d)if(qJoined.has(tok))extra.push(tok)
      return extra.length?d.concat(extra):d
    })
    for(const jw of qJoined)q.add(jw)
    const avg=Math.max(1,sum(docs.map(d=>d.length))/Math.max(1,n))
    const df=freq(docs.flatMap(d=>[...new Set(d)]))
    let parent
    ws.forEach((w,i)=>{
      if(['h2','h3','heading'].includes(w.kind)) parent=w
      if(parent!==w)w.parent=parent
      const doc=docs[i],norm=1.2*(.25+.75*doc.length/avg)
      let bm=0
      for(const [k,c] of freq(doc))if(q.has(k)){
        const f=df.get(k);bm+=Math.log1p((n-f+.5)/(f+.5))*c*2.2/(c+norm)
      }
      w.score=.6*bm/(1+bm)+.08*(['title','heading','h2','h3'].includes(w.kind)?1:.5/(w.order+2))
      w.index=i
    })
    function take(w,cap){
      const key=w.ids.join(',')
      if(!seen.has(key)){add(w,cap);seen.add(key)}
    }
    for(const w of ws.slice().sort((a,b)=>b.score-a.score)){
      if(room<=1)break
      if(seen.has(w.ids.join(',')))continue
      if(w.parent&&room>40)take(w.parent,20)
      take(w,room)
      const prev=ws[w.index-1]
      if(prev?.kind==='p' && room>144+prev.ids.length)take(prev,room)
    }
    selected.push(...selected.splice(pins).sort(byPosition))
  } else {
    const ws=windows(units,tokenizer,64,20)
    const covered=new Set()
    const visits=ws.filter(w=>w.kind==='url').slice(0,1).map(w=>[w,24])
    visits.push(...ws.sort((a,b)=>relevance(query,b.text)-relevance(query,a.text)).map(w=>[w,room]))
    for(const [w,cap] of visits){
      const key=w.ids.join(',')
      if(seen.has(key))continue
      const free=Math.min(cap,room-Number(selected.length>0))
      if(free<=0)break
      let i=0
      while(i<w.ids.length && covered.has(w.order+':'+(w.off+i)))i++
      let j=i
      while(j<Math.min(w.ids.length,i+free)&&!covered.has(w.order+':'+(w.off+j))){
        covered.add(w.order+':'+(w.off+j));j++
      }
      if(j===i)continue
      if(j===w.ids.length)seen.add(key)
      add({...w,off:w.off+i,ids:w.ids.slice(i,j)},free)
    }
    selected.sort(byPosition)
  }
  return [...prefix,...selected.flatMap((v,i)=>i?[1,...v.ids]:v.ids),1]
}

export function prepare(state,opened,tokenizer,k=12,history=[0,0,0,0],limit=384) {
  const {pages,query}=state
  const urls=opened?state.urls.slice(0,pages.length):state.urls.slice(pages.length)
  const src=opened?[]:sources(query,pages)
  const cards=[],ids=[],dual=new Map(),temporal=[]
  const local=state.contextState,rawModelQuery=local?.ctx.modelQuery??query
  let modelQuery=rawModelQuery
    .replace(/(\d)([a-zA-Z]{3,})/g,'$1 $2')
    .replace(/([a-z])([A-Z])/g,'$1 $2')
    .replace(/([A-Z]{2,})([a-z]{2,})/g,'$1 $2')
  // Data-driven split & casing alignment for lowercase/hyphenated compound queries (e.g. "vexcode" -> "VEX Code" when "VEX Code" appears on site).
  if(pages.length){
    const qParts=modelQuery.trim().split(/\s+/u)
    const needCheck=qParts.filter(w=>/^[a-z]{5,24}$/i.test(w)||/^[a-z]{2,12}-[a-z]{2,12}$/i.test(w))
    if(needCheck.length){
      const splitMap=new Map()
      for(const w of needCheck){
        const lw=lower(w)
        let pat=''
        if(lw.includes('-')){
          const [a,b]=lw.split('-')
          pat=`\\b(${a}\\s+${b})\\b`
        }else{
          const alts=[]
          for(let i=2;i<=lw.length-2;i++)alts.push(`${lw.slice(0,i)}\\s+${lw.slice(i)}`)
          pat=`\\b(${alts.join('|')})\\b`
        }
        const re=new RegExp(pat,'i')
        let found=''
        for(const p of pages){
          const m=re.exec([...p.titles,...p.headings].join(' '))
          if(m){found=m[1].replace(/\s+/g,' ');break}
        }
        if(!found){
          outerL: for(const p of pages){
            for(const [,lbl] of p.links){
              if(!lbl)continue
              const m=re.exec(lbl)
              if(m){found=m[1].replace(/\s+/g,' ');break outerL}
            }
          }
        }
        if(!found){
          outerP: for(const p of pages){
            let scanned=0
            for(const para of p.paragraphs??[]){
              if(!para)continue
              const m=re.exec(para)
              if(m){found=m[1].replace(/\s+/g,' ');break outerP}
              scanned+=para.length
              if(scanned>=32000)break
            }
          }
        }
        if(found)splitMap.set(w,found)
      }
      if(splitMap.size){
        modelQuery=qParts.map(w=>splitMap.get(w)??w).join(' ')
      }
    }
  }
  urls.forEach((url,i)=>{
    if(opened){
      cards.push(zeros(8))
      const p=pages[i]
      const cacheKey=modelQuery+'|'+limit
      const cachedPack=pagePackCache.get(p)
      if(cachedPack?.key===cacheKey){
        ids.push(cachedPack.ids)
      }else{
        const packed=pack(tokenizer,modelQuery,true,url,blocks(p),limit)
        pagePackCache.set(p,{key:cacheKey,ids:packed})
        ids.push(packed)
      }
      temporal.push(local?local.time(p.titles.join(' ')):0)
      return
    }
    const c=card(state,url,src)
    cards.push(c.features)
    ids.push(pack(tokenizer,modelQuery,false,url,c.units,limit))
    const h=local?.values.get(url)
    if(h&&h.alpha>.1){
      const units=c.units.map(v=>v.kind==='context'?{...v,text:h.text+' | '+v.text}:v)
      dual.set(i,{alpha:h.alpha,ids:pack(tokenizer,modelQuery,false,url,units,limit)})
    }
    temporal.push(local?local.time(state.refs.get(url)?.[0]?.[1]||''):0)
  })
  return {...views(state,opened),state,opened,k,history,urls,cards,ids,dual,temporal}
}
