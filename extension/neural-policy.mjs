// 只从本地已校验的模型载入。正式调用方必须提供与训练一致的特征及掩码。
import {selectSafe} from './expert-gate.mjs'
import {readV3Bytes} from './v3-model-store.mjs'
const widths = [8, 12, 16, 24]
const heads = ['branch', 'compute', 'slots', 'width', 'decision']
export function select(scores, valid) {
  if (scores.length !== valid.length || !scores.every(Number.isFinite) ||
      !valid.every(v => typeof v === 'boolean') || !valid.some(Boolean)) throw Error('动作掩码或输出非法')
  let best = -1
  for (let i = 0; i < scores.length; i++)
    if (valid[i] && (best < 0 || scores[i] > scores[best])) best = i
  return best
}

async function bytes(base, name, sha) {
  return new Uint8Array(await readV3Bytes(base, name + '.onnx', sha))
}

export function expertSystem(system,timed){
  const aligned=system.slice()
  if(timed){
    aligned[0]=Math.min(1,Math.max(0,system[0]/Math.log1p(160)))
    aligned[1]=Math.min(1,Math.max(0,system[1]/Math.log1p(32)))
  }
  return aligned
}
export async function loadPolicy(ort, base, manifest, ranker, provider = 'wasm', experts = null) {
  if (!ranker || manifest.ranker !== ranker) throw Error('打分器与调度器版本不匹配')
  const sessions = {}
  const close = () => Promise.all(Object.values(sessions).map(s => s.release()))
  try {
    for (const name of ['exploration', 'scheduler']) {
      const data = await bytes(base, name, manifest[name].sha)
      sessions[name] = await ort.InferenceSession.create(data, { executionProviders: [provider] })
    }
  } catch (e) {
    await close()
    throw e
  }
  const tensor = (x, shape) => new ort.Tensor('float32', Float32Array.from(x), shape)
  const hierarchy=!!manifest.hierarchy
  const names=hierarchy?[...heads,'route','quota']:heads
  const useExpertSched=Boolean(hierarchy&&experts?.enableSchedulerMoe)
  const tailSettleMs=experts?.tailSettleMs??0
  const unmaskStrong=Boolean(experts?.unmaskStrong)
  const conflictProbe=Boolean(experts?.conflictProbe)
  const softQuotaExtra=experts?.softQuotaExtra??0
  const conflictMinStreak=experts?.conflictMinStreak??2
  const conflictMaxProbes=experts?.conflictMaxProbes??2
  const maxPerHost=experts?.maxPerHost??null
  const slotLevels=experts?.slotLevels??null
  return { close,hierarchy,experts:useExpertSched,branchFirst:useExpertSched&&experts.branchFirst,tailSettleMs,unmaskStrong,conflictProbe,softQuotaExtra,conflictMinStreak,conflictMaxProbes,maxPerHost,slotLevels, async decide({system, branches, mask, groups, membership, extraCand=null, timed=true, slotLevelsOverride=null}, gate = false) {
    const levels=slotLevelsOverride??[1,2,3,4]
    const n = branches.length
    const dims=hierarchy?25:10
    if (!n || n > 48 || system.length !== (hierarchy?16:12) || branches.some(v => v.length !== dims) ||
        ![...system, ...branches.flat()].every(Number.isFinite) || mask.length !== names.length)
      throw Error('调度输入形状非法')
    const data = branches.flat()
    if (!gate) {
      const {priority} = await sessions.exploration.run({branches: tensor(branches.flatMap(row=>row.slice(0,10)), [n, 10])})
      if (priority.data.length !== n || !priority.data.every(Number.isFinite)) throw Error('分支输出非法')
      for (let i = 0; i < n; i++) data[dims*i] = priority.data[i]
    }
    const feed={system:tensor(system,[system.length]),branches:tensor(data,[n,dims])}
    if(hierarchy){
      const g=groups.length
      if(!g||g>n||groups.some(r=>r.length!==16||!r.every(Number.isFinite))||
         membership.length!==n||membership.some(r=>r.length!==g||r.filter(Boolean).length!==1||!r.includes(1))||
         groups.some((_,j)=>!membership.some(row=>row[j]===1)))throw Error('分支归属异常')
      // 与模拟器一致，分支的最大优先分也来自探索头。
      const merged=gate?groups:groups.map((row,j)=>[
        Math.max(...data.filter((_,i)=>i%dims===0&&membership[i/dims][j])),...row.slice(1)])
      feed.groups=tensor(merged.flat(),[g,16])
      feed.membership=tensor(membership.flat(),[n,g])
    }
    let out
    if(useExpertSched&&!gate){
      const ec=extraCand&&extraCand.length===n?extraCand:Array.from({length:n},()=>[0,0,0,0])
      // Align timed-mode system[0..1] scale to sim.py bounded [0,1] training contract (zero impact on Frozen A).
      const sysAligned=expertSystem(system,timed)
      out=await experts.sessions.schedulerMoe.run({...feed,system:tensor(sysAligned,[sysAligned.length]),extra_cand:tensor(ec.flat(),[n,4])})
      const action=names.map((key,i)=>selectSafe(out[key].data,mask[i]))
      if(action.some(i=>i<0))throw Error('调度动作掩码为空')
      return {action, shortlist:widths[action[3]], concurrency:levels[action[2]], value:out.value.data[0],
              benefit:out.benefit?.data[0], priorities:Array.from(out.priorities.data),
              promote:out.promote?Array.from(out.promote.data):null}
    }
    out=await sessions.scheduler.run(feed)
    const action = names.map((key, i) => select(out[key].data, mask[i]))
    return {action, shortlist: widths[action[3]], concurrency: levels[action[2]], value: out.value.data[0],
            benefit:out.benefit?.data[0],priorities: data.filter((_, i) => i % dims === 0)}
  }}
}

// 适配逐轮搜索。打分器提供有序候选与原始分支特征，禁止用网页显示分冒充语义分。
export function chooseRound(policy, score, emit = () => {}) {
  let width = 12, compute = 1
  return async (view, remaining) => {
    const known = new Set(view.frontier.map(p => p.url))
    const state = await score(view, {width, compute, remaining})
    if (state.urls.length !== state.branches.length || new Set(state.urls).size !== state.urls.length ||
        state.urls.some(url => !known.has(url))) throw Error('神经候选错位')
    if (!state.urls.length) return []
    const result = await policy.decide(state)
    const [best, op, , , decision] = result.action
    width = result.shortlist
    compute = op
    if (decision) await emit({taskId: view.taskId, stopped: false, matches: state.matches})
    const capacity = Math.min(remaining, Math.max(1, result.concurrency))
    const ids = state.urls.map((_,i) => i).filter(i => i !== best && state.mask[0][i])
    ids.sort((i,j) => result.priorities[j] - result.priorities[i])
    return [best,...ids].slice(0,capacity).map(i => state.urls[i])
  }
}
