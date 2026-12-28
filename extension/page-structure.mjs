import { pageUrl, expandContentSlots } from './parse.mjs'

// Static evidence only. No live form values, attributes containing state, or scripts.
export function structure(html, address, links) {
  const t = document.createElement('template')
  t.innerHTML = html
  const root = t.content
  expandContentSlots(root)
  const base = pageUrl(root.querySelector('base[href]')?.getAttribute('href'), address) ?? address
  for (const e of root.querySelectorAll('script,template,noscript,style,meta,link,[hidden],textarea,input[type=hidden],input[type=password], [contenteditable=true]')) e.remove()
  const blocks = []
  const ids = new Map([...links.keys()].map((url,i) => [url,i]))
  const clean = s => (s ?? '').replace(/\s+/g,' ').trim()
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT)
  const parents = new WeakMap()
  let anchorCount=0, mapped=0
  for (let el=walker.nextNode(); el; el=walker.nextNode()) {
    const parent = parents.get(el.parentNode) ?? -1
    if (el.nodeType===Node.TEXT_NODE) {
      const text = clean(el.nodeValue)
      if (text) blocks.push([parent,'text',text])
      continue
    }
    const tag = el.localName
    const role = clean(el.getAttribute('role'))
    const label = clean(el.getAttribute('aria-label') || el.getAttribute('alt') || el.getAttribute('title'))
    const region = el.matches('[class*="breadcrumb" i],[aria-label*="breadcrumb" i]') ? 'breadcrumb'
      : el.matches('[class*="sidebar" i],[id*="sidebar" i]') ? 'sidebar' : ''
    const node = [parent,tag]
    if (label || role || region) node.push({label,role,region})
    if (el.matches('a[href],area[href]')) {
      const url = pageUrl(el.getAttribute('href'),base)
      const index = ids.get(url)
      if (url) anchorCount++
      if (index!==undefined) mapped++
      node[2] = {...node[2],link:index ?? null}
    }
    if (node.length>2 || /^(h[1-6]|nav|main|section|article|aside|header|footer|ol|ul|li|dl|dt|dd|table|tr|th|td|caption|p|form|label|button|input|select|option|summary|details|div|br|title)$/.test(tag)) {
      parents.set(el,blocks.length)
      blocks.push(node)
    } else parents.set(el,parent)
  }
  return {version:2, mode:'static', blocks, anchorCount, mapped}
}
