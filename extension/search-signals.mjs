// Frontier features are derived from links and pages observed in this task.
const linkFields = new WeakMap()
const characterFields = new WeakMap()

const FRONTIER_SIGNALS = ['baseline', 'lexical', 'pageRank', 'personalized', 'citations', 'proximity', 'charNgram', 'exactField', 'hitsHub', 'hitsAuthority', 'sourceVotes']

export function scoreFrontier(entries, weights) {
  const active = FRONTIER_SIGNALS.filter(key => key === 'baseline' || entries.some(entry => entry.signals[key] > 0))
  const weight = key => Object.hasOwn(weights ?? {}, key) ? weights[key] : 0
  const validWeights = weights && Object.keys(weights).every(key => FRONTIER_SIGNALS.includes(key)) &&
    FRONTIER_SIGNALS.every(key => Number.isFinite(weight(key)) && weight(key) >= 0 && weight(key) <= 1) &&
    weights.baseline >= 0.25 && Math.abs(FRONTIER_SIGNALS.reduce((sum, key) => sum + weight(key), 0) - 1) < 1e-6
  const fused = new Map()
  for (const key of active) {
    if (key === 'baseline' && !validWeights) continue
    const ranked = entries.filter(entry => key === 'baseline' || entry.signals[key] > 0)
      .sort((a, b) => b.signals[key] - a.signals[key] || a.page.url.localeCompare(b.page.url))
    let rank = 0
    for (const [index, entry] of ranked.entries()) {
      if (!index || entry.signals[key] < ranked[index - 1].signals[key]) rank = index
      const contribution = (validWeights ? weight(key) : 1) * 60 / (60 + rank)
      fused.set(entry, (fused.get(entry) ?? 0) + contribution)
    }
  }
  return entries.map(entry => ({
    ...entry,
    prio: validWeights && active.includes('baseline')
      ? (fused.get(entry) ?? 0)
      : entry.signals.baseline + 4 * (fused.get(entry) ?? 0) / Math.max(1, active.length),
  })).sort((a, b) => b.prio - a.prio || a.page.depth - b.page.depth || a.page.url.localeCompare(b.page.url))
}

export function graphSignals(pages, urls, root) {
  const ids = new Map(urls.map((url, index) => [url, index]))
  const edges = urls.map(url => [...new Set(pages[url].observedParents ?? [])]
    .map(parent => ids.get(parent)).filter(index => index !== undefined))
  const degrees = new Uint32Array(urls.length)
  for (const parents of edges) for (const parent of parents) degrees[parent]++
  const seeds = Float64Array.from(urls, url => {
    const page = pages[url]
    const relevance = page.state === 'done' ? page.content?.score : 0
    return (url === root ? 1 : 0) + (Number.isFinite(relevance) ? Math.min(2, Math.max(0, relevance) / 50) : 0)
  })
  const seedTotal = seeds.reduce((sum, score) => sum + score, 0)
  const propagate = personalized => {
    const prior = Float64Array.from(seeds, score => personalized && seedTotal ? score / seedTotal : 1 / urls.length)
    let scores = prior
    for (let step = 0; step < 6; step++) {
      const dangling = scores.reduce((sum, score, index) => sum + (degrees[index] ? 0 : score), 0)
      scores = Float64Array.from(edges, (parents, index) =>
        (0.15 + 0.85 * dangling) * prior[index] +
        0.85 * parents.reduce((sum, parent) => sum + scores[parent] / degrees[parent], 0))
    }
    return scores
  }
  const pageRank = propagate(false)
  const personalized = propagate(true)
  const normalize = values => {
    const norm = Math.sqrt(values.reduce((sum, value) => sum + value ** 2, 0)) || 1
    return values.map(value => value / norm)
  }
  let hubs = new Float64Array(urls.length).fill(1)
  let authorities = new Float64Array(urls.length)
  for (let step = 0; step < 6; step++) {
    authorities = normalize(Float64Array.from(edges, parents => parents.reduce((sum, parent) => sum + hubs[parent], 0)))
    const next = new Float64Array(urls.length)
    for (const [index, parents] of edges.entries()) {
      for (const parent of parents) next[parent] += authorities[index]
    }
    hubs = normalize(next)
  }
  const sections = urls.map(sectionOf)
  return new Map(urls.map((url, index) => [url, {
    pageRank: edges[index].length ? pageRank[index] : 0,
    personalized: edges[index].length ? personalized[index] : 0,
    citations: edges[index].length,
    sourceVotes: new Set(edges[index].map(parent => sections[parent])).size,
    // An unopened candidate inherits routing evidence from its observed referrers.
    hitsHub: Math.max(hubs[index], ...edges[index].map(parent => hubs[parent])),
    hitsAuthority: authorities[index],
  }]))
}

function sectionOf(address) {
  const url = new URL(address)
  return url.host + '/' + (url.pathname.split('/')[1] || '')
}

function fold(value) {
  return String(value ?? '').normalize('NFKC').toLowerCase()
}

function visibleFields(page) {
  let path = new URL(page.url).pathname
  try {
    path = decodeURIComponent(path)
  } catch {
    // A literal URL path is still visible if its encoding is malformed.
  }
  return [path, page.linkDesc, page.source?.text].map(value => fold(value).slice(0, 512))
}

function grams(value, size) {
  const chars = [...value.replace(/[^\p{L}\p{N}]/gu, '')]
  const result = new Set()
  for (let index = 0; index + size <= chars.length; index++) result.add(chars.slice(index, index + size).join(''))
  return result
}

export function extraLexicalSignals(rows, query) {
  const text = fold(query).slice(0, 256)
  const size = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text) ? 2 : 3
  const needles = grams(text, size)
  const exactTerms = [...new Set([
    ...Array.from(text.matchAll(/["“「]([^"”」]{2,80})["”」]/gu), match => match[1]),
    ...(String(query ?? '').slice(0, 256).match(/\b[A-Z][A-Z0-9]{1,15}\b/g) ?? []).map(fold),
    ...(text.match(/[a-z0-9]+(?:[._-][a-z0-9]+)*/gu) ?? []).filter(term => /[0-9]/u.test(term)),
  ])].slice(0, 12)
  const patterns = exactTerms.map(term => new RegExp(
    `(?:^|[^\\p{L}\\p{N}])${term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=$|[^\\p{L}\\p{N}])`, 'u'))
  return rows.map(({ page }) => {
    const label = page.linkDesc
    const context = page.source?.text
    let cache = characterFields.get(page)
    if (!cache || cache.label !== label || cache.context !== context || cache.size !== size) {
      const fields = visibleFields(page)
      cache = { label, context, size, fields, groups: fields.map(field => grams(field, size)) }
      characterFields.set(page, cache)
    }
    const charNgram = Math.max(...cache.groups.map(haystack => {
      let common = 0
      for (const gram of needles) common += Number(haystack.has(gram))
      return common / Math.max(1, needles.size)
    }))
    const exactField = patterns.reduce((sum, pattern) => sum + Number(cache.fields.some(field => pattern.test(field))), 0) /
      Math.max(1, patterns.length)
    return { charNgram, exactField }
  })
}

export function lexicalSignals(rows, query, tokenize) {
  const terms = [...new Set(tokenize(query))].slice(0, 24)
  const fields = rows.map(({ page }) => {
    const label = page.linkDesc
    const context = page.source?.text
    const cached = linkFields.get(page)
    if (cached && cached.label === label && cached.context === context) return cached.tokens
    const tokens = [page.url, label, context].map(field =>
      tokenize(String(field ?? '').slice(0, 512), { unique: false }))
    linkFields.set(page, { label, context, tokens })
    return tokens
  })
  const matches = fields.map(tokens => terms.map(term => tokens.reduce((sum, field, index) =>
    sum + [1, 2, 1][index] * field.filter(token => token === term).length / (0.7 + 0.3 * field.length / 12), 0)))
  const idf = terms.map((_, index) => {
    const frequency = matches.reduce((sum, counts) => sum + Number(counts[index] > 0), 0)
    return Math.log1p((rows.length - frequency + 0.5) / (frequency + 0.5))
  })
  return matches.map(counts => counts.reduce((sum, count, index) => sum + idf[index] * 2.2 * count / (1.2 + count), 0))
}

export function diversifyFrontier(pages) {
  const head = pages.slice(0, 12)
  const candidates = head.map((page, index) => ({
    page,
    index,
    section: sectionOf(page.url),
    tokens: new Set(visibleFields(page).join(' ').match(/[\p{L}\p{N}]+/gu) ?? []),
  }))
  const selected = []
  while (selected.length < 3 && candidates.length) {
    let best = 0
    let bestScore = -Infinity
    for (const [index, entry] of candidates.entries()) {
      const redundancy = selected.reduce((max, previous) => {
        let shared = 0
        for (const token of entry.tokens) shared += Number(previous.tokens.has(token))
        const similarity = shared / Math.max(1, entry.tokens.size + previous.tokens.size - shared)
        return Math.max(max, similarity, entry.section === previous.section ? 0.7 : 0)
      }, 0)
      const score = 0.7 * (1 - entry.index / 12) - 0.3 * redundancy
      if (score > bestScore) {
        bestScore = score
        best = index
      }
    }
    selected.push(candidates.splice(best, 1)[0])
  }
  return [...selected.map(entry => entry.page), ...candidates.map(entry => entry.page), ...pages.slice(12)]
}

export function contentFingerprint(counts) {
  const terms = Object.entries(counts ?? {})
  if (terms.length < 40) return null
  const votes = new Int32Array(32)
  for (const [term, count] of terms.slice(0, 1024)) {
    let hash = 2166136261
    for (const char of term) hash = Math.imul(hash ^ char.codePointAt(0), 16777619)
    for (let bit = 0; bit < 32; bit++) votes[bit] += (hash & (1 << bit) ? 1 : -1) * Math.min(4, count)
  }
  return votes.reduce((hash, vote, bit) => vote > 0 ? hash | (1 << bit) : hash, 0)
}

export function markNearDuplicates(pages) {
  const seen = []
  for (const page of pages.slice(0, 100)) {
    const fingerprint = contentFingerprint(page.content?.termCounts)
    if (fingerprint === null) continue
    const match = seen.find(previous => {
      if (previous.tier !== page.primaryTier) return false
      let diff = fingerprint ^ previous.fingerprint
      for (let changes = 0; diff && changes < 3; changes++) diff &= diff - 1
      return diff === 0
    })
    if (match) {
      page.nearDuplicateOf = match.url
      page.score = Math.max(1, page.score - 3)
    } else seen.push({ fingerprint, url: page.url, tier: page.primaryTier })
  }
  return pages
}
