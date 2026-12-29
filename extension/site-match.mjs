// One first-hit context per source, including a physical/structural locator.
export function matchPages(pages, pattern, regex, sensitive, context) {
  const re = new RegExp(regex ? pattern : RegExp.escape(pattern), sensitive ? 'u' : 'iu')
  const matches = []
  for (const page of pages) {
    const {url,title,depth,kind,truncated}=page
    for (const {text,locator} of page.segments ?? [page]) {
      const hit=re.exec(text)
      if (!hit) continue
      const at=hit.index
      matches.push({url,title,depth,at,...(kind?{kind,locator,truncated}:{}),
        snippet:text.slice(Math.max(0,at-context),at+Math.min(hit[0].length,160)+context)})
      break
    }
  }
  return matches
}
