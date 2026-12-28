// 当深层页面主导初筛时，为有连续查询词命中的浅层候选补充语义评估。
// 原有名次和候选全部保留，不强制派发。每个来源先取一个。
export function augment(order,k,state) {
 const pool=order.slice(0,k)
 if(k>=48||order.length<=k||!pool.length)return pool
 const m=state.pages.length, row=i=>state.scores[m+i]
 const middle=pool.map(i=>row(i)[7]).sort((a,b)=>a-b)[Math.floor(pool.length/2)]
 const parents=new Set(),limit=Math.min(48,k+6)
 for(let j=k;j<order.length&&pool.length<limit;j++){
  const i=order[j],x=row(i)
  if(x[7]<=middle||x[2]<=0||x[1]<=0)continue
  const parent=state.refs.get(state.urls[m+i])?.[0]?.[0]
  if(parent==null||parents.has(parent))continue
  parents.add(parent);pool.push(i)
 }
 return pool
}
