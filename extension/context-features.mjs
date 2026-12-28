import {terms} from './visible-inputs.mjs'
import {timeSignal} from './local-context.mjs'
const memo=new Map()
function token(s){
 if(!memo.has(s)){if(memo.size>8192)memo.clear();memo.set(s,terms(s))}
 return memo.get(s)
}
export function matching(ctx){
 const [w,g]=terms(ctx.modelQuery),norm=t=>t.replace(/\s/g,'').toLowerCase()
 const overlaps=(a,b)=>{let n=0;for(const t of a)if(b.has(t))n++;return n}
 return text=>{
  const [v,h]=token(text),a=overlaps(w,v),b=overlaps(g,h)
  const live=.42*a/Math.max(1,w.size)+.58*b/Math.max(1,g.size)
  const exact=text.length>=2&&norm(ctx.query).includes(norm(text))
  return [live,a/Math.max(1,v.size),b/Math.max(1,h.size),timeSignal(ctx,text),Number(exact)]
 }
}
export function bestHistory(match,labels){
 let best=[0,0,0,0,0],text='',first=0,second=0
 for(const s of labels){
  const x=match(s),v=x[0]+.12*x[3]
  if(v>first){second=first;first=v;best=x;text=s}
  else if(v>second)second=v
 }
 return {text,x:[...best,first-second,Math.log1p(labels.length)/5]}
}
export function joint(live,history){
 const h=history.x
 return [...live,...h,h[0]-live[0],h[0]*live[0],live[4]*h[0]]
}
export function predict(x,w){
 let z=w.d
 for(let i=0;i<w.a.length;i++){
  let v=w.b[i]
  for(let j=0;j<x.length;j++)v+=w.a[i][j]*x[j]
  z+=Math.max(0,v)*w.c[i]
 }
 return z
}
