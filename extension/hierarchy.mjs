import {terms} from './visible-inputs.mjs'

export function gain(p,seen,links,query){
  const w=terms([...p.titles,...p.headings,...p.paragraphs].join(' '))[0]
  const urls=new Set(p.links.map(x=>x[0]))
  const fresh=[...w].filter(x=>!seen.has(x))
  const output=[fresh.length/Math.max(1,w.size),[...urls].filter(u=>!links.has(u)).length/Math.max(1,urls.size),
    fresh.filter(x=>query.has(x)).length/Math.max(1,query.size)]
  for(const x of w)seen.add(x)
  for(const u of urls)links.add(u)
  return output
}

export function enrich(obs,{reports,lastReport,now,waiting,pool,past,remaining,previous,explored,information,similarities}){
  obs.system.push(Math.log1p(reports),reports?Math.max(0,now-lastReport)/1000:0,Math.max(0,...waiting)/1000,Number(reports>0))
  if(!pool){
    obs.groups=[Array(16).fill(0)]
    obs.membership=[[1]]
    obs.branches[0].push(...Array(15).fill(0))
    obs.mask.push([true,false,false],[false,true,false])
    return obs
  }
  const unique=[...new Set(pool.map(x=>x.b))]
  const info=b=>information.get(b)??[0,0,0]
  const flags=b=>[Number(b===previous),Number(explored.has(b))]
  obs.membership=pool.map(x=>unique.map(b=>Number(x.b===b)))
  for(const [i,{b}] of pool.entries()){
    obs.branches[i].push(...info(b),...flags(b),Math.max(...similarities[i]),Math.log1p(remaining.get(b)??0),...(pool[i].signals??Array(8).fill(0)))
  }
  obs.groups=unique.map(b=>{
    const rows=obs.branches.filter((_,i)=>pool[i].b===b),h=past.get(b)??[]
    return [Math.max(...rows.map(r=>r[0])),Math.max(...rows.map(r=>r[1])),rows[0][3],h.length?Math.max(...h):0,
      rows[0][5],Math.log1p(remaining.get(b)??0),...info(b),...flags(b),Math.min(...rows.map(r=>r[2])),
      Math.max(...rows.map(r=>r[17])),Math.max(...rows.map(r=>r[19])),
      rows.reduce((s,r)=>s+r[21],0)/rows.length,rows.reduce((s,r)=>s+r[24],0)/rows.length]
  })
  const allowed=pool.filter((x,i)=>obs.mask[0][i])
  obs.mask.push([true,allowed.some(x=>x.b!==previous&&explored.has(x.b)),allowed.some(x=>!explored.has(x.b))],[true,true,true])
  return obs
}

export function routeQueue(pick,valid,priorities,branches,previous,seen,similarities,route,branchFirst=false){
  const allowed=valid.filter(j=>route===0||route===1&&branches[j]!==previous&&seen.has(branches[j])||
    route===2&&!seen.has(branches[j]))
  if(!allowed.length)throw Error('不可用的分支动作')
  const max=(a,f)=>a.reduce((i,j)=>f(i)>=f(j)?i:j)
  // 多专家路径与训练时 route_queue 对齐。旧包保留原有首位路由。
  if(branchFirst&&!valid.includes(pick))throw Error('首发候选不在合法集合内')
  const first=branchFirst||allowed.includes(pick)?pick:max(allowed,i=>priorities[i])
  const queue=[first],rest=valid.filter(i=>i!==first)
  while(rest.length){
    const preferred=branchFirst&&route!==0&&queue.length===1?rest.filter(i=>allowed.includes(i)):[]
    const j=max(preferred.length?preferred:rest,i=>priorities[i]-Math.max(...queue.map(k=>similarities[i][k]))-
      .15*queue.filter(k=>branches[k]===branches[i]).length)
    rest.splice(rest.indexOf(j),1)
    queue.push(j)
  }
  return queue
}
