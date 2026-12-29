// Match one or more non-overlapping contexts per source, including physical/structural locators.
export function matchPages(pages, pattern, regex, sensitive, context, maxPerDoc = 1) {
  const src = regex ? pattern : RegExp.escape(pattern)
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
          snippet:text.slice(Math.max(0,at-context),at+Math.min(hit[0].length,260)+context)})
        docHits++
      } else {
        reGlobal.lastIndex = 0
        let lastEnd = -1
        for (let m; docHits < cap && (m = reGlobal.exec(text)); ) {
          const at = m.index
          const len = Math.max(1, m[0].length)
          if (lastEnd < 0 || at >= lastEnd) {
            matches.push({url,title,depth,at,
              snippet:text.slice(Math.max(0,at-context),at+Math.min(m[0].length,260)+context)})
            docHits++
            lastEnd = at + len + Math.max(24, Math.floor(context / 2))
          }
          if (m[0].length === 0) reGlobal.lastIndex++
        }
      }
    }
  }
  return matches
}
