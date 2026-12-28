import { CONCEPT_VECTORS } from './concept-vectors.mjs'
import { QUERY_PROBE_HEADS, QUERY_PROBE_META, QUERY_PROBE_MLP } from './query-intent-weights.mjs'

const MODEL_ID = 'Xenova/multilingual-e5-small'
const CHUNK_SIZE = 64

let loaderPromise = null
let activeBackend = ''
let cachedQuery = ''
let cachedQueryVec = null
let cachedQueryAnalysisKey = ''
let cachedQueryAnalysis = null

async function hasWebGpu() {
  try {
    if (!navigator.gpu) return false
    const adapter = await navigator.gpu.requestAdapter()
    return Boolean(adapter)
  } catch {
    return false
  }
}

export function getSemanticBackend() {
  return activeBackend
}

export async function ensureSemanticReady(onStatus) {
  if (loaderPromise) return loaderPromise
  loaderPromise = (async () => {
    onStatus?.('正在初始化语义引擎…')
    const { env, pipeline } = await import('./vendor/transformers.min.js')
    env.backends.onnx.wasm.wasmPaths = chrome.runtime.getURL('vendor/')
    const useGpu = await hasWebGpu()
    const options = useGpu ? { device: 'webgpu', dtype: 'fp16' } : { device: 'wasm', dtype: 'q8' }
    activeBackend = useGpu ? 'WebGPU fp16' : 'WASM q8'

    let lastPercent = -1
    const extractor = await pipeline('feature-extraction', MODEL_ID, {
      ...options,
      progress_callback: info => {
        if (info?.status === 'progress' && typeof info.progress === 'number') {
          const pct = Math.floor(info.progress / 10) * 10
          if (pct !== lastPercent) {
            lastPercent = pct
            onStatus?.(`正在下载语义模型（${pct}%，仅首次需要）…`)
          }
        }
      },
    })
    // Warm up WebGPU shaders once with a tiny batch.
    await extractor(['query: warmup', 'passage: warmup'], { pooling: 'mean', normalize: true })
    return extractor
  })().catch(error => {
    loaderPromise = null
    activeBackend = ''
    throw error
  })
  return loaderPromise
}

async function embedQuery(extractor, query) {
  if (cachedQuery === query && cachedQueryVec) return cachedQueryVec
  const out = await extractor(`query: ${query}`, { pooling: 'mean', normalize: true })
  cachedQuery = query
  cachedQueryVec = Float32Array.from(out.data)
  return cachedQueryVec
}

function sigmoid(x) {
  if (x >= 20) return 1
  if (x <= -20) return 0
  return 1 / (1 + Math.exp(-x))
}

export async function embedQueryVector(query) {
  if (!query) return null
  const extractor = await ensureSemanticReady()
  return Array.from(await embedQuery(extractor, query))
}

export async function analyzeQueryWithSemantic(query) {
  if (!query) return { ready: false }
  if (cachedQueryAnalysisKey === query && cachedQueryAnalysis) return cachedQueryAnalysis
  if (!QUERY_PROBE_META.ready) {
    return { ready: false }
  }
  const extractor = await ensureSemanticReady()
  const qVec = await embedQuery(extractor, query)
  const scores = { ready: true }

  if (QUERY_PROBE_MLP?.w1?.length && QUERY_PROBE_MLP?.heads) {
    const { w1, b1, heads } = QUERY_PROBE_MLP
    const hidden = new Float32Array(b1.length)
    const dim = qVec.length
    for (let h = 0; h < b1.length; h++) {
      let acc = b1[h]
      const offset = h * dim
      for (let i = 0; i < dim; i++) acc += w1[offset + i] * qVec[i]
      hidden[h] = acc > 0 ? acc : 0
    }
    for (const [name, outHead] of Object.entries(heads)) {
      let z = outHead.bias ?? 0
      const w2 = outHead.w
      for (let h = 0; h < hidden.length; h++) z += w2[h] * hidden[h]
      scores[`${name}Prob`] = sigmoid(z)
    }
  } else {
    for (const [name, head] of Object.entries(QUERY_PROBE_HEADS)) {
      const w = head?.w
      if (!w || w.length !== qVec.length) continue
      let z = head.bias ?? 0
      for (let i = 0; i < qVec.length; i++) z += w[i] * qVec[i]
      scores[`${name}Prob`] = sigmoid(z)
    }
  }

  if (CONCEPT_VECTORS.length) {
    const scoredConcepts = []
    for (const entry of CONCEPT_VECTORS) {
      const v = entry.v
      if (!v || v.length !== qVec.length) continue
      let dot = 0
      for (let i = 0; i < qVec.length; i++) dot += qVec[i] * v[i]
      scoredConcepts.push({ id: entry.id, dot })
    }
    if (scoredConcepts.length) {
      const sortedDots = scoredConcepts.map(c => c.dot).sort((a, b) => a - b)
      const medianDot = sortedDots[Math.floor(sortedDots.length / 2)]
      const hits = scoredConcepts
        .filter(c => c.dot >= 0.84 && (c.dot - medianDot) >= 0.033)
        .map(c => ({ id: c.id, score: Math.min(1, (c.dot - medianDot - 0.025) / 0.06) }))
        .sort((a, b) => b.score - a.score)
      if (hits.length) {
        scores.conceptActivations = Object.fromEntries(hits.slice(0, 2).map(h => [h.id, h.score]))
      }
    }
  }

  cachedQueryAnalysisKey = query
  cachedQueryAnalysis = scores
  return scores
}

export async function scoreWithSemantic(query, items, textKey) {
  if (!items?.length || !query) return new Map()
  const extractor = await ensureSemanticReady()
  const qVec = await embedQuery(extractor, query)
  const dim = qVec.length
  const results = new Map()

  for (let i = 0; i < items.length; i += CHUNK_SIZE) {
    const chunk = items.slice(i, i + CHUNK_SIZE)
    const out = await extractor(
      chunk.map(item => `passage: ${String(item[textKey] ?? '').slice(0, 480)}`),
      { pooling: 'mean', normalize: true },
    )
    const data = out.data
    for (let j = 0; j < chunk.length; j++) {
      const dVec = data.subarray(j * dim, (j + 1) * dim)
      let dot = 0
      for (let k = 0; k < dim; k++) dot += qVec[k] * dVec[k]
      results.set(chunk[j].url, dot)
    }
  }
  return results
}
