// 浏览器和 MCP 共享候选分组、证据与更新规则。未校准的排名分不充当概率。
export function partitionTiers(ranked) {
  const answers = [], candidates = [], leads = [], excluded = [], matches = []
  for (const page of ranked) {
    const tier = page.tier ?? (page.state === 'skipped' ? 'excluded' : ((page.isPrimaryMatch ?? (Boolean(page.content) || Boolean(page.isLeafResource && (page.score ?? 0) > 0))) ? 'candidate' : 'lead'))
    if (tier === 'answer'||tier === 'candidate') matches.push(page)
    if (tier === 'excluded') excluded.push(page)
    else if (tier === 'answer') answers.push(page)
    else if (tier === 'candidate') candidates.push(page)
    else leads.push(page)
  }
  return { answers, candidates, leads, excluded, matches }
}

export function partition(ranked) {
  const { matches, leads } = partitionTiers(ranked)
  return { matches, leads }
}

export function certaintyOf(matches) {
  const top = matches?.[0]
  if (top?.v3?.report || top?.model?.report) return 'reported'
  if (Number.isFinite(top?.v3?.confidence) || Number.isFinite(top?.confidence)) return 'calibrated'
  return 'uncalibrated'
}

export function shouldPublish(task, snapshot, progress) {
  const signature = JSON.stringify((snapshot.matches ?? []).map(p => [p.url, p.snippet, p.tier, p.confidence]))
  const statusChanged = task.lastStatus !== task.status
  if (task.neuralState) {
    if (!statusChanged && !progress.notify && task.lastSignature === signature) return { emit: false, signature }
    return { emit: true, signature }
  }
  if (!statusChanged && task.lastSignature === signature) return { emit: false, signature }
  return { emit: true, signature }
}

export function evidence(page, query, limit = 260) {
  const text = String(page.content?.text ?? page.source?.text ?? page.linkDesc ?? '')
  const hit = text.toLowerCase().indexOf(String(query ?? '').toLowerCase())
  const start = Math.max(0, hit - Math.floor(limit / 3))
  return {
    snippet: (start ? '…' : '') + text.slice(start, start + limit) + (text.length > start + limit ? '…' : ''),
    evidenceUrl: page.content?.text ? page.url : (page.source?.url ?? page.parent ?? null),
    start, end: Math.min(text.length, start + limit)
  }
}

export function report(state, previous, minConfidence, maxResults = 3) {
  if (!Number.isFinite(minConfidence) || minConfidence < 0 || minConfidence > 1)
    throw new RangeError('置信门槛无效')
  if (!Number.isInteger(maxResults) || maxResults < 1) throw new RangeError('结果上限无效')
  const results = state.matches.filter(p => Number.isFinite(p.confidence) &&
    p.confidence >= minConfidence && p.confidence <= 1).slice(0, maxResults)
  const changed = results.length !== (previous?.length ?? 0) || results.some((p, i) => p.url !== previous?.[i]?.url ||
    p.snippet !== previous?.[i]?.snippet || Math.abs(p.confidence - previous[i].confidence) >= 0.02)
  return { results, notify: changed, stopped: state.stopped === true }
}

// 轮次之间可取消、暂停和恢复。只允许选择当前已发现的候选。
export class Session {
  constructor(call, decide, budget = Infinity) {
    if ((budget!==Infinity&&!Number.isSafeInteger(budget)) || budget < 1) throw new RangeError('请求预算无效')
    Object.assign(this, { call, decide, budget, status: 'ready', busy: false })
  }
  checkpoint() {
    if (!this.taskId || this.status !== 'paused') throw Error('只能保存已暂停任务')
    return {version: 1, taskId: this.taskId, remaining: this.budget===Infinity?null:this.budget}
  }
  static restore(call, decide, snapshot) {
    if (snapshot?.version !== 1 || typeof snapshot.taskId !== 'string' || !snapshot.taskId ||
        (snapshot.remaining!==null&&(!Number.isSafeInteger(snapshot.remaining) || snapshot.remaining < 0))) throw Error('恢复状态无效')
    const s = new Session(call, decide, Math.max(1, snapshot.remaining))
    Object.assign(s, {taskId: snapshot.taskId, status: 'paused', budget: snapshot.remaining??Infinity})
    return s
  }
  pause() { if (this.status === 'running') this.status = 'paused' }
  cancel() { this.status = 'cancelled' }
  async *run(params = {}) {
    if (this.busy || !['ready', 'paused'].includes(this.status)) throw Error('当前任务不能启动')
    this.status = 'running'
    this.busy = true
    try {
      if (!this.taskId) {
        const first = await this.call('search', { ...params, stepMode: true })
        if (!first.ok || !first.taskId) throw Error(first.error ?? '启动失败')
        this.taskId = first.taskId
        this.budget--
        if (this.status !== 'cancelled') yield first
      }
      while (this.status === 'running' && this.budget > 0) {
        const view = await this.call('get_frontier', { taskId: this.taskId, topK: 500 })
        if (!view.ok || view.taskId !== this.taskId || view.stepMode === false) throw Error(view.error ?? '恢复任务不匹配')
        if (this.status !== 'running') break
        if (!view.frontier.length) break
        const allowed = new Set(view.frontier.map(p => p.url))
        const picks = [...new Set(await this.decide(view, this.budget))].slice(0, Math.min(50, this.budget))
        if (!picks.length || this.status !== 'running') break
        if (picks.some(u => !allowed.has(u))) throw Error('候选未发现')
        this.budget -= picks.length
        const next = await this.call('expand_round', { taskId: this.taskId, selectedUrls: picks, frontierTopK: 1 })
        if (!next.ok || next.taskId !== this.taskId) throw Error(next.error ?? '返回任务不匹配')
        if (this.status !== 'cancelled') yield next
      }
      if (this.status === 'running') this.status = 'finished'
    } finally {
      this.busy = false
      if (this.status === 'running') this.status = 'paused'
    }
  }
}
