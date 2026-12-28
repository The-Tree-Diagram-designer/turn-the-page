export const MAX_HTML_BYTES = 2 * 1024 * 1024

export function decodeHtmlResponse(bytes, contentType = '') {
  const body = bytes.subarray(0, MAX_HTML_BYTES)
  const headerCharset = contentType.match(/charset\s*=\s*["']?([^;"'\s]+)/i)?.[1]
  const charset = headerCharset || sniffHtmlMetaCharset(body) || 'utf-8'
  try {
    return new TextDecoder(charset).decode(body)
  } catch {
    return new TextDecoder().decode(body)
  }
}

function sniffHtmlMetaCharset(bytes) {
  const headLen = Math.min(bytes.byteLength, 4096)
  let head = ''
  for (let i = 0; i < headLen; i++) head += String.fromCharCode(bytes[i])
  const m =
    head.match(/<meta[^>]+charset\s*=\s*["']?\s*([a-z0-9._-]+)/i) ??
    head.match(/<meta[^>]+http-equiv\s*=\s*["']?content-type["']?[^>]+content\s*=\s*["'][^"']*charset\s*=\s*([a-z0-9._-]+)/i) ??
    head.match(/<meta[^>]+content\s*=\s*["'][^"']*charset\s*=\s*([a-z0-9._-]+)[^>]+http-equiv\s*=\s*["']?content-type["']?/i)
  return m?.[1] ?? null
}
