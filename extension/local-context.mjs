// 固定本次任务的本地日历。保留用户原文，不向网站附加时间或设备信息。
const pad=n=>String(n).padStart(2,'0')
const date=d=>[d.getFullYear(),pad(d.getMonth()+1),pad(d.getDate())].join('-')
export function calendar(query,now=new Date()){
 const y=now.getFullYear(),q=1+Math.floor(now.getMonth()/3)
 const explicit=query.match(/(?:19|20)\d{2}(?!\d)/)?.[0]
 const rel=query.match(/前年|去年|今年|明年|\b(?:last|this|next) year\b/i)?.[0]?.toLowerCase()
 const quarter=query.match(/(?:第?([一二三四1234])季度|\bQ([1-4])(?!\d)|\dQ([1-4])(?!\d))/i)
 const offset=query.match(/上(?:个)?季度|本季度|这(?:个)?季度|下(?:个)?季度|\b(?:last|this|next) quarter\b/i)?.[0]?.toLowerCase()
 const day=query.match(/昨天|今天|明天|\b(?:yesterday|today|tomorrow)\b/i)?.[0]?.toLowerCase()
 let year=explicit?Number(explicit):y+({'前年':-2,'去年':-1,'明年':1,'last year':-1,'next year':1}[rel]||0)
 let part=quarter?('一二三四'.indexOf(quarter[1])+1||Number(quarter[1]||quarter[2]||quarter[3])):0
 if(offset&&!part&&!explicit&&!rel){
  const i=q-1+(/上|last/.test(offset)?-1:/下|next/.test(offset)?1:0)
  year+=Math.floor(i/4);part=(i+4)%4+1
 }
 const recent=/最新|最近|当前|\b(latest|recent|current)\b/i.test(query)
 let key=(explicit||rel||part||recent)?String(year)+(part?'Q'+part:''):''
 if(day&&!explicit&&!rel&&!part){
  const d=new Date(now);d.setDate(d.getDate()+(/昨|yesterday/.test(day)?-1:/明|tomorrow/.test(day)?1:0))
  key=date(d);year=d.getFullYear()
 }
 const expand=Boolean(!explicit&&(rel||offset||day||recent)||quarter?.[1])
 const modelQuery=expand&&key&&!query.includes(key)?query+' '+key:query
 return {date:date(now),quarter:q,year,part,key,query,modelQuery,recent}
}
export function timeSignal(ctx,text){
 const years=text.match(/(?:19|20)\d{2}(?!\d)/g)
 if(!years)return 0
 if(!ctx.key)return years.includes(String(ctx.year))?.025:0
 if(!years.includes(String(ctx.year)))return ctx.recent?0:-.5
 if(ctx.key.includes('-'))return text.includes(ctx.key)?1:.05
 if(!ctx.part)return ctx.recent?.25:.6
 const quarters=[...text.matchAll(/Q([1-4])|第?([一二三四1234])季度/gi)].map(x=>Number(x[1]||x[2])||'一二三四'.indexOf(x[2])+1)
 return !quarters.length?.2:quarters.includes(ctx.part)?1:-.3
}
