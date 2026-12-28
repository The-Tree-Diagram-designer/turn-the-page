// V3.2 Multi-Expert runtime helpers for browser extension (strictly causal, zero-fallback when disabled).
// Mirrors pgs_loop/experts/features.py & export_moe.py bit-for-bit.

export function extractCandidateExtra(
  urls,
  { nowMs, observedAtMs = nowMs, msBudget, rttMs, firstSeenMs, futureValues = null, hasBertFlags = null },
) {
  const continuous = msBudget == null || msBudget <= 0
  let urgency = 0
  if (!continuous) {
    const remaining = Math.max(0, msBudget - nowMs)
    const expectedRtt = Math.max(40, rttMs > 0 ? rttMs : 150)
    urgency = Math.max(0, Math.min(1, 1 - remaining / Math.max(1, 3 * expectedRtt + 400)))
  }
  const denom = Math.log1p(20)
  return urls.map((u, idx) => {
    let fv = futureValues?.get(u) ?? 0
    if (!Number.isFinite(fv)) fv = 0
    fv = Math.tanh(fv)
    // 截止时间从搜索发起算，排队时长只从浏览器首次观察到该链接算。
    const seenAt = firstSeenMs?.get(u) ?? observedAtMs
    const waitMs = Math.max(0, observedAtMs - seenAt)
    const waitNorm = Math.min(2, Math.log1p(waitMs / 250) / denom)
    const hb = hasBertFlags ? Number(hasBertFlags[idx] ?? 0) : 0
    return [fv, waitNorm, urgency, hb]
  })
}

export function selectSafe(scores, valid) {
  if (
    !scores?.length ||
    scores.length !== valid.length ||
    !valid.every(v => typeof v === 'boolean') ||
    !scores.every(Number.isFinite)
  ) {
    throw Error('专家调度输出或掩码非法')
  }
  if (!valid.some(Boolean)) return -1
  let best = -1
  for (let i = 0; i < scores.length; i++) {
    if (valid[i] && (best < 0 || scores[i] > scores[best])) best = i
  }
  return best
}

import {readV3Bytes} from './v3-model-store.mjs'

async function verifiedBytes(base, name, expectedSha) {
  return new Uint8Array(await readV3Bytes(base, name, expectedSha))
}

export async function loadExpertConfig(ort, base, bundle, provider = 'wasm') {
  const cfg = bundle?.experts
  if (!cfg || !cfg.enabled) return null
  if (cfg.ranker_base !== bundle.ranker?.ranker || cfg.policy_base !== bundle.policy?.source) {
    throw Error('专家配置与冻结原版指纹不匹配')
  }
  // 默认沿用主模型后端。只允许明确选择支持的执行器，失败由调用方报告。
  const metaProvider = cfg.meta_provider ?? provider
  const schedulerProvider = cfg.scheduler_provider ?? provider
  for (const name of [metaProvider, schedulerProvider]) {
    if (!['webgpu', 'wasm'].includes(name)) throw Error('未知专家后端')
  }
  const sessions = {}
  const close = () => Promise.all(Object.values(sessions).map(s => s.release()))
  try {
    if (cfg.enable_ranker_moe && cfg.files?.['meta_moe.onnx']) {
      const data = await verifiedBytes(base, 'meta_moe.onnx', cfg.files['meta_moe.onnx'])
      sessions.metaMoe = await ort.InferenceSession.create(data, { executionProviders: [metaProvider] })
    }
    if (cfg.enable_scheduler_moe && cfg.files?.['scheduler_moe.onnx']) {
      const data = await verifiedBytes(base, 'scheduler_moe.onnx', cfg.files['scheduler_moe.onnx'])
      sessions.schedulerMoe = await ort.InferenceSession.create(data, { executionProviders: [schedulerProvider] })
    }
  } catch (e) {
    await close()
    throw e
  }
  const unionSlots = Number.isInteger(cfg.union_slots) ? Math.max(0, Math.min(8, cfg.union_slots)) : 3
  const unionMinFrontier = Number.isInteger(cfg.union_min_frontier) && cfg.union_min_frontier > 0 ? cfg.union_min_frontier : 0
  const tailSettleMs = Number.isFinite(cfg.tail_settle_ms) && cfg.tail_settle_ms > 0 ? Number(cfg.tail_settle_ms) : 0
  const softQuotaExtra = Number.isInteger(cfg.soft_quota_extra) ? Math.max(0, Math.min(2, cfg.soft_quota_extra)) : 0
  const conflictMinStreak = Number.isInteger(cfg.conflict_min_streak) ? Math.max(1, Math.min(5, cfg.conflict_min_streak)) : 2
  const conflictMaxProbes = Number.isInteger(cfg.conflict_max_probes) ? Math.max(0, Math.min(6, cfg.conflict_max_probes)) : 2
  const maxPerHost = Number.isInteger(cfg.max_per_host) ? Math.max(1, Math.min(12, cfg.max_per_host)) : null
  const slotLevels = Array.isArray(cfg.slot_levels) && cfg.slot_levels.length === 4 &&
    cfg.slot_levels.every((v, i, arr) => Number.isInteger(v) && v >= 1 && v <= 24 && (i === 0 || v >= arr[i - 1]))
    ? cfg.slot_levels.slice()
    : null
  return {
    enabled: true,
    fingerprint: cfg.fingerprint,
    cancelStale: cfg.cancel_stale === true,
    branchFirst: cfg.route_contract === "branch-first-v1",
    shortlistUnion: cfg.shortlist_union === true,
    unionSlots,
    unionMinFrontier,
    tailSettleMs,
    unmaskStrong: cfg.unmask_strong === true,
    conflictProbe: cfg.conflict_probe === true,
    softQuotaExtra,
    conflictMinStreak,
    conflictMaxProbes,
    maxPerHost,
    slotLevels,
    prewarm: cfg.prewarm === true,
    enableRankerMoe: Boolean(cfg.enable_ranker_moe && sessions.metaMoe),
    enableSchedulerMoe: Boolean(cfg.enable_scheduler_moe && sessions.schedulerMoe),
    protectOpened: cfg.protect_opened !== false,
    sessions,
    close,
  }
}
