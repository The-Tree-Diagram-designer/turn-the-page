/**
 * Unified local-first, browser-cache-second, remote-CDN-third V3 model loader.
 * - Full offline build (~481 MB): reads directly from same-origin extension files (0 network calls).
 * - Public lightweight shell (~7-15 MB): downloads weights once on first run with live progress,
 *   verifies SHA-256 against bundle.json, and persists them in Cache Storage ('pgs-v3-models-v1').
 */
const CACHE_NAME = 'pgs-v3-models-v1'
let inflightEnsure = null
let cachedManifest = undefined

export async function sha256Hex(buffer) {
  const hash = await crypto.subtle.digest('SHA-256', buffer)
  return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('')
}

function cacheKey(name, expectedSha) {
  const tag = expectedSha ? expectedSha.slice(0, 24) : encodeURIComponent(name)
  return `https://pgs-model-cache.local/${tag}/${encodeURIComponent(name)}`
}

async function openModelCache() {
  if (typeof caches === 'undefined') return null
  try {
    return await caches.open(CACHE_NAME)
  } catch {
    return null
  }
}

async function readLocalBytes(base, name) {
  const url = new URL(name, base)
  if (typeof location !== 'undefined' && url.origin !== location.origin) {
    throw Error('仅接受同源模型')
  }
  try {
    const r = await fetch(url, { redirect: 'error', credentials: 'omit' })
    if (!r.ok) return null
    return await r.arrayBuffer()
  } catch {
    return null
  }
}

async function hasLocalFile(base, name) {
  const url = new URL(name, base)
  if (typeof location !== 'undefined' && url.origin !== location.origin) return false
  try {
    const r = await fetch(url, { method: 'HEAD', redirect: 'error', credentials: 'omit' })
    return r.ok
  } catch {
    return false
  }
}

async function readRemoteManifest(base) {
  if (cachedManifest !== undefined) return cachedManifest
  const buf = await readLocalBytes(base, 'remote-manifest.json')
  if (!buf) { cachedManifest = null; return null }
  try {
    cachedManifest = JSON.parse(new TextDecoder().decode(buf))
    return cachedManifest
  } catch {
    cachedManifest = null
    return null
  }
}

async function getMirrorUrls(base, manifest) {
  const mirrors = []
  try {
    if (typeof localStorage !== 'undefined') {
      const ls = String(localStorage.getItem('pgs_model_mirror_override') ?? '').trim()
      if (/^https?:\/\//i.test(ls)) mirrors.push(ls.replace(/\/+$/, '') + '/')
    }
  } catch {}
  try {
    if (typeof chrome !== 'undefined' && chrome.storage?.local?.get) {
      const saved = await chrome.storage.local.get('pgs_model_mirror_override')
      const custom = String(saved?.pgs_model_mirror_override ?? '').trim()
      if (/^https?:\/\//i.test(custom) && !mirrors.includes(custom.replace(/\/+$/, '') + '/')) {
        mirrors.push(custom.replace(/\/+$/, '') + '/')
      }
    }
  } catch {}
  for (const m of manifest?.mirrors ?? []) {
    const u = String(m || '').trim()
    if (/^https?:\/\//i.test(u) && !u.includes('<YOUR_')) {
      mirrors.push(u.replace(/\/+$/, '') + '/')
    }
  }
  return mirrors
}

export function requiredV3Files(bundle) {
  const list = []
  const add = (name, sha) => {
    if (!name || list.some(x => x.name === name)) return
    list.push({ name, sha: sha || null })
  }
  for (const [name, sha] of Object.entries(bundle?.ranker?.files ?? {})) add(name, sha)
  if (bundle?.policy?.scheduler?.sha) add('scheduler.onnx', bundle.policy.scheduler.sha)
  if (bundle?.policy?.exploration?.sha) add('exploration.onnx', bundle.policy.exploration.sha)
  if (bundle?.experts?.enabled) {
    for (const [name, sha] of Object.entries(bundle.experts.files ?? {})) add(name, sha)
  }
  add('tokenizer.json', null)
  add('tokenizer_config.json', null)
  return list
}

async function downloadWithProgress(url, onChunk) {
  const res = await fetch(url, { credentials: 'omit', redirect: 'follow' })
  if (!res.ok) throw Error(`HTTP ${res.status}`)
  const total = Number(res.headers.get('content-length')) || 0
  if (!res.body?.getReader) {
    const buf = await res.arrayBuffer()
    onChunk?.(buf.byteLength, total || buf.byteLength)
    return buf
  }
  const reader = res.body.getReader()
  const chunks = []
  let received = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    chunks.push(value)
    received += value.byteLength
    onChunk?.(received, total)
  }
  const out = new Uint8Array(received)
  let offset = 0
  for (const c of chunks) {
    out.set(c, offset)
    offset += c.byteLength
  }
  return out.buffer
}

export async function readV3Bytes(base, name, expectedSha = null) {
  // 1. Local extension asset (fast path for full 481 MB offline package)
  const local = await readLocalBytes(base, name)
  if (local) {
    if (expectedSha) {
      const hex = await sha256Hex(local)
      if (hex !== expectedSha) throw Error(`模型校验失败: ${name}`)
    }
    return local
  }
  // 2. Persistent Cache Storage (public lightweight shell after first download)
  const cache = await openModelCache()
  if (cache) {
    const manifest = expectedSha ? null : await readRemoteManifest(base)
    const sha = expectedSha || manifest?.files?.[name]?.sha256 || null
    const hit = await cache.match(cacheKey(name, sha))
    if (hit?.ok) {
      const buf = await hit.arrayBuffer()
      if (!sha || (await sha256Hex(buf)) === sha) return buf
      await cache.delete(cacheKey(name, sha)).catch(() => {})
    }
  }
  throw Error(`模型文件缺失: ${name}`)
}

export async function readV3Json(base, name, expectedSha = null) {
  const buf = await readV3Bytes(base, name, expectedSha)
  return JSON.parse(new TextDecoder().decode(buf))
}

export async function ensureV3Models(base, bundle, onProgress = null) {
  if (inflightEnsure) return inflightEnsure
  inflightEnsure = (async () => {
    const files = requiredV3Files(bundle)
    let manifest = null
    let manifestLoaded = false
    const getManifest = async () => {
      if (!manifestLoaded) {
        manifest = await readRemoteManifest(base)
        manifestLoaded = true
      }
      return manifest
    }
    const cache = await openModelCache()
    const missing = []
    for (const f of files) {
      if (await hasLocalFile(base, f.name)) continue
      const m = await getManifest()
      const sha = f.sha || m?.files?.[f.name]?.sha256 || null
      if (cache) {
        const hit = await cache.match(cacheKey(f.name, sha))
        if (hit?.ok) continue
      }
      missing.push({ name: f.name, sha, size: m?.files?.[f.name]?.size ?? 0 })
    }
    if (!missing.length) {
      onProgress?.({ stage: 'ready', pct: 100, loadedBytes: 0, totalBytes: 0, file: '' })
      return { downloaded: 0, totalBytes: 0 }
    }
    const mirrors = await getMirrorUrls(base, await getManifest())
    if (!mirrors.length || !cache) {
      throw Error('MODEL_DOWNLOAD_UNAVAILABLE: 未配置可用的模型下载源或浏览器缓存不可用')
    }
    const totalBytes = missing.reduce((a, f) => a + (f.size || 0), 0)
    let completedBytes = 0
    for (let i = 0; i < missing.length; i++) {
      const f = missing[i]
      let buf = null
      let lastErr = null
      for (const mirror of mirrors) {
        try {
          buf = await downloadWithProgress(mirror + f.name, (rec, fileTotal) => {
            const loaded = completedBytes + rec
            const denom = totalBytes || fileTotal || 1
            onProgress?.({
              stage: 'downloading',
              file: f.name,
              doneFiles: i,
              totalFiles: missing.length,
              loadedBytes: loaded,
              totalBytes: denom,
              pct: Math.min(99, Math.round((loaded / denom) * 100)),
            })
          })
          if (f.sha) {
            const hex = await sha256Hex(buf)
            if (hex !== f.sha) throw Error(`SHA-256 校验失败: ${f.name}`)
          }
          break
        } catch (err) {
          lastErr = err
          buf = null
        }
      }
      if (!buf) {
        throw Error(`MODEL_DOWNLOAD_FAILED: 下载 ${f.name} 失败 (${lastErr?.message ?? lastErr})`)
      }
      await cache.put(
        cacheKey(f.name, f.sha),
        new Response(buf, { headers: { 'content-type': 'application/octet-stream', 'content-length': String(buf.byteLength) } }),
      )
      completedBytes += f.size || buf.byteLength
    }
    onProgress?.({ stage: 'ready', pct: 100, loadedBytes: completedBytes, totalBytes: totalBytes || completedBytes, file: '' })
    return { downloaded: missing.length, totalBytes: completedBytes }
  })().finally(() => {
    inflightEnsure = null
  })
  return inflightEnsure
}

export async function getV3ModelStatus(base) {
  const bundleBuf = await readLocalBytes(base, 'bundle.json')
  if (!bundleBuf) return { mode: 'none', cachedBytes: 0, missingFiles: 0 }
  const bundle = JSON.parse(new TextDecoder().decode(bundleBuf))
  const files = requiredV3Files(bundle)
  let manifest = null
  let manifestLoaded = false
  const cache = await openModelCache()
  let localCount = 0, cachedCount = 0, cachedBytes = 0, missingCount = 0
  for (const f of files) {
    if (await hasLocalFile(base, f.name)) {
      localCount++
      continue
    }
    if (!manifestLoaded) {
      manifest = await readRemoteManifest(base)
      manifestLoaded = true
    }
    const sha = f.sha || manifest?.files?.[f.name]?.sha256 || null
    const hit = cache ? await cache.match(cacheKey(f.name, sha)) : null
    if (hit?.ok) {
      cachedCount++
      cachedBytes += Number(hit.headers.get('content-length')) || manifest?.files?.[f.name]?.size || 0
    } else {
      missingCount++
    }
  }
  const mode = localCount === files.length ? 'bundled' : (missingCount === 0 ? 'cached' : 'remote')
  return { mode, localCount, cachedCount, cachedBytes, missingCount, totalFiles: files.length }
}

export async function clearV3ModelCache() {
  if (typeof caches === 'undefined') return false
  return caches.delete(CACHE_NAME)
}
