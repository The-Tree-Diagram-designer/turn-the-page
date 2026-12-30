// Match one or more non-overlapping contexts per source, including physical/structural locators.
const escapeRegex = s => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

function safeSlice(text, start, end) {
  let a = Math.max(0, start)
  let b = Math.min(text.length, end)
  if (a > 0 && a < text.length) {
    const c = text.charCodeAt(a)
    if (c >= 0xdc00 && c <= 0xdfff) a++
  }
  if (b > a && b < text.length) {
    const c = text.charCodeAt(b - 1)
    if (c >= 0xd800 && c <= 0xdbff) b--
  }
  return text.slice(a, Math.max(a, b))
}

export function matchPages(pages, pattern, regex, sensitive, context, maxPerDoc = 1) {
  const src = regex ? pattern : escapeRegex(pattern)
  const cap = Math.max(1, Math.min(10, Number(maxPerDoc) || 1))
  const reSingle = new RegExp(src, sensitive ? 'u' : 'iu')
  const reGlobal = cap > 1 ? new RegExp(src, sensitive ? 'gu' : 'giu') : null
  const matches = []
  for (const page of pages) {
    const {url,title,depth,kind,truncated}=page
    let docHits = 0
    for (const {text,locator} of page.segments ?? [page]) {
      if (docHits >= cap) break
      if (cap === 1 || page.segments) {
        const hit = reSingle.exec(text)
        if (!hit) continue
        const at = hit.index
        matches.push({url,title,depth,at,...(kind?{kind,locator,truncated}:{}),
          snippet:safeSlice(text,at-context,at+Math.min(hit[0].length,260)+context)})
        docHits++
      } else {
        reGlobal.lastIndex = 0
        let lastEnd = -1
        for (let m; docHits < cap && (m = reGlobal.exec(text)); ) {
          const at = m.index
          const len = Math.max(1, m[0].length)
          if (lastEnd < 0 || at >= lastEnd) {
            matches.push({url,title,depth,at,
              snippet:safeSlice(text,at-context,at+Math.min(m[0].length,260)+context)})
            docHits++
            lastEnd = at + len + Math.max(24, Math.floor(context / 2))
          }
          if (m[0].length === 0) {
            // Advance by full Unicode code point so surrogate pairs (e.g. emoji) never loop in /u mode.
            const cp = text.codePointAt(reGlobal.lastIndex)
            reGlobal.lastIndex += cp != null && cp > 0xffff ? 2 : 1
            if (reGlobal.lastIndex > text.length) break
          }
        }
      }
    }
  }
  return matches
}
