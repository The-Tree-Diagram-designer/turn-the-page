import { markNearDuplicates } from './search-signals.mjs'
import { urlConceptCoverage } from './concepts.mjs'
import { QUERY_PROBE_META } from './query-intent-weights.mjs'
import { classifyLinkResource, isInteractiveUrl, matchesTargetTypes, normalizeTargetTypes } from './resource-types.mjs'
import { extractModulationGates, rankModulation, rankWeights, resolveModulatedWeights, sourceWeights } from './weights.mjs'
import { RANK_TREES_ENABLED, rankTreeCorrection } from './rank-trees.mjs'

export const scores = Object.freeze({
  title: 70,
  phrase: 55,
  paragraph: 40,
  link: sourceWeights.exactLabel,
  surrounding: sourceWeights.exactParagraph,
  url: rankWeights.exactUrlMatch,
})

const stopwords = new Set([
  'a', 'an', 'the', 'is', 'are', 'was', 'were', 'be', 'been', 'being',
  'to', 'of', 'in', 'on', 'for', 'with', 'as', 'at', 'by', 'from', 'into',
  'how', 'what', 'why', 'when', 'where', 'who', 'which', 'can', 'could',
  'do', 'does', 'did', 'will', 'would', 'should', 'or', 'and', 'not',
  'this', 'that', 'these', 'those', 'it', 'its', 'my', 'your', 'our',
  'de', 'la', 'le', 'les', 'el', 'en', 'un', 'una', 'y', 'o', 'que', 'del',
  'der', 'die', 'das', 'und', 'ist', 'zu', 'mit', 'für', 'von',
  '的', '了', '是', '在', '和', '有', '吗', '呢', '吧', '啊',
  '什么', '怎么', '怎样', '如何', '哪些', '哪个', '为什么', '哪里', '可以', '吗',
])

const segmenter = typeof Intl?.Segmenter === 'function'
  ? new Intl.Segmenter(undefined, { granularity: 'word' })
  : null

const NON_ASCII_FOLD_RE = /[\u00c0-\u024f\u1e00-\u1eff\uff00-\uffef]/

export function normalize(value) {
  const raw = String(value ?? '')
  const folded = NON_ASCII_FOLD_RE.test(raw)
    ? raw.normalize('NFKC').replace(/[\u00c0-\u024f\u1e00-\u1eff]/gu, ch => ch.normalize('NFD').replace(/[\u0300-\u036f]/gu, ''))
    : raw
  return folded
    .toLowerCase()
    .replace(/\s+/gu, ' ')
    .trim()
}

function normalizeTechSymbols(text) {
  return text
    .replace(/(^|[^a-z0-9_])c\+\+(?=$|[^a-z0-9_+])/giu, '$1 cpp ')
    .replace(/(^|[^a-z0-9_])g\+\+(?=$|[^a-z0-9_+])/giu, '$1 gpp ')
    .replace(/(^|[^a-z0-9_])c#(?=$|[^a-z0-9_#])/giu, '$1 csharp ')
    .replace(/(^|[^a-z0-9_])f#(?=$|[^a-z0-9_#])/giu, '$1 fsharp ')
    .replace(/(^|[^a-z0-9_])asp\.net(?=$|[^a-z0-9_])/giu, '$1 aspnet dotnet ')
    .replace(/(^|[^a-z0-9_])\.net(?=$|[^a-z0-9_])/giu, '$1 dotnet ')
}

export function tokenize(value, { unique = true } = {}) {
  const text = normalizeTechSymbols(normalize(value))
  if (!text) return []
  const splitGlued = list => {
    const out = []
    for (const w of list) {
      const m = w.match(/^(\d+(?:\.\d+)?)([a-z]{3,})$/)
      if (m) out.push(m[1], m[2])
      else out.push(w)
    }
    return out
  }
  if (!segmenter) {
    const words = splitGlued(text.split(' '))
    return unique ? [...new Set(words)] : words
  }
  const tokens = []
  for (const part of segmenter.segment(text)) {
    if (part.isWordLike) tokens.push(part.segment)
  }
  const words = splitGlued(tokens.length ? tokens : [text])
  return unique ? [...new Set(words)] : words
}

// Pure search-carrier wrapper words stripped from lexical matching/BM25 (full raw query still feeds e5-small).
const CARRIER_STOPWORDS = new Set([
  '请问', '怎么找', '如何找', '哪里有', '在哪', '在哪里', '怎么去', '怎么进', '哪',
  '链接', '网址', '网页', '入口', '找一下', '查一下', '想找', '帮我', '帮找',
  'please', 'locate', 'url', 'webpage', 'website', 'looking', 'anyone', 'someone',
])

function contentTerms(terms) {
  const filtered = terms.filter(t => !stopwords.has(t) && !CARRIER_STOPWORDS.has(t) && !(/^[a-z]$/u.test(t)))
  return filtered.length ? filtered : terms
}

function stemLatin(word) {
  if (!/^[a-z]{4,}$/u.test(word)) return word
  let stem = word
  if (word.endsWith('ies') && word.length >= 5) stem = word.slice(0, -3) + 'y'
  else if (/(?:sses|xes|ches|shes)$/u.test(word) && word.length >= 5) stem = word.slice(0, -2)
  else if (word.endsWith('s') && !/(?:ss|us|is)$/u.test(word)) stem = word.slice(0, -1)
  else if (word.endsWith('ing') && word.length >= 6) stem = word.slice(0, -3)
  else if (word.endsWith('ed') && word.length >= 5) stem = word.slice(0, -2)
  return stem.length >= 3 ? stem : word
}

const COMMON_COMPOUND_HALVES = new Set([
  'a', 'an', 'the', 'in', 'on', 'to', 'of', 'at', 'by', 'or', 'as', 'is', 'it', 'no', 'so', 'up', 'we', 'he', 'me', 'be', 'do', 'go', 'my',
  'now', 'here', 'there', 'where', 'when', 'what', 'with', 'out', 'for', 'from', 'into', 'onto', 'over', 'under', 'some', 'any', 'every',
  'all', 'one', 'two', 'not', 'can', 'may', 'was', 'are', 'has', 'had', 'have', 'this', 'that', 'they', 'them', 'then', 'than', 'and', 'but',
  'you', 'our', 'his', 'her', 'its', 'who', 'how', 'why', 'get', 'set', 'use', 'new', 'old', 'see', 'way', 'day', 'man', 'men', 'work', 'time',
  'part', 'back', 'down', 'just', 'only', 'very', 'more', 'most', 'much', 'such', 'well', 'also', 'even', 'still', 'both', 'each', 'same', 'own',
])

function isPlausibleCompoundPair(a, b) {
  if (!a || !b || a.length < 2 || b.length < 2) return false
  return !(COMMON_COMPOUND_HALVES.has(a) && COMMON_COMPOUND_HALVES.has(b))
}

function adjacentWordMatch(normalizedText, term) {
  if (!normalizedText || term.length < 5 || !/^[a-z0-9]+$/u.test(term)) return false
  const words = normalizedText.split(/[\s\-_./,:;!?()[\]"']+/).filter(Boolean)
  for (let i = 0; i < words.length - 1; i++) {
    if (words[i].length + words[i + 1].length === term.length && words[i] + words[i + 1] === term && isPlausibleCompoundPair(words[i], words[i + 1])) {
      return true
    }
  }
  return false
}

function termMatches(normalizedText, term) {
  if (!normalizedText || !term) return false
  const symText = normalizeTechSymbols(normalizedText)
  if (symText.includes(term)) return true
  const stem = stemLatin(term)
  if (stem !== term && symText.includes(stem)) return true
  if (adjacentWordMatch(symText, term)) return true
  if (/^[a-z]{7,}$/u.test(term)) {
    const prefix = term.slice(0, Math.max(6, Math.ceil(term.length * 0.68)))
    if (symText.includes(prefix)) return true
  }
  return false
}

function termCoverage(normalizedText, terms) {
  if (!normalizedText || !terms.length) return 0
  const symText = normalizeTechSymbols(normalizedText)
  const hit = new Set()
  for (const term of terms) {
    if (termMatches(symText, term)) hit.add(term)
  }
  if (terms.length >= 2) {
    for (let i = 0; i < terms.length - 1; i++) {
      const a = terms[i], b = terms[i + 1]
      if ((!hit.has(a) || !hit.has(b)) && isPlausibleCompoundPair(a, b) && symText.includes(a + b)) {
        hit.add(a); hit.add(b)
      }
    }
  }
  return hit.size / terms.length
}

function countOccurrences(haystack, needle) {
  if (!haystack || !needle) return 0
  const symHay = normalizeTechSymbols(haystack)
  const target = symHay.includes(needle) ? needle : stemLatin(needle)
  if (!target) return 0
  let count = 0
  let pos = 0
  while ((pos = symHay.indexOf(target, pos)) !== -1) {
    count++
    pos += target.length
    if (count >= 12) break
  }
  if (count === 0 && adjacentWordMatch(symHay, needle)) return 1
  return count
}

const NAV_INTENT_PATTERN = /\b(home|homepage|official|pricing|price|plans?|docs|documentation|download|installers?|releases?|login|sign[\s-]?in|sign[\s-]?up|portal|dashboard|careers?|jobs?|about|contact|support|help|blog|news|status|store|shop|api|sdk|reference|console|account|billing|security|privacy|terms|settings?|preferences?|vip|member|membership|profile|logout|sign[\s-]?out|cookies?)\b|(官网|首页|主页|定价|价格|资费|套餐|文档|下载|登录|注册|控制台|关于|联系|支持|帮助|博客|新闻|商店|商城|招聘|设置|偏好|隐私|安全|账号|个人中心|会员|大会员|订阅|退出|登出|料金|価格|ドキュメント|ダウンロード|ログイン|お問い合わせ|ヘルプ|設定|会員|ログアウト|요금|가격|문서|다운로드|로그인|고객센터|지원|설정|회원|로그아웃|tarifs?|prix|télécharger|connexion|documentation|paramètres|déconnexion|precios?|descargar|iniciar sesión|configuración|preise?|herunterladen|anmelden|einstellungen|тарифы|цены|документация|скачать|вход|настройки|выход|الأسعار|التحميل|تسجيل الدخول|الدعم|الإعدادات)/iu

const ACTION_INTENT_PATTERN = /\b(settings?|preferences?|prefs|account|profile|vip|member|membership|subscribe|subscription|renew|cancel subscription|billing|invoice|security settings?|privacy settings?|notifications?|logout|log[\s-]?out|sign[\s-]?out|signout|cookies?|console|dashboard|workspace|apikeys?|api[\s-]?keys?)\b|(设置|偏好|偏好设置|账号设置|隐私设置|安全设置|系统设置|账号|账户|个人中心|我的空间|会员|大会员|超级会员|开通会员|续费|自动续费|取消续费|订阅|账单|发票|退出|退出登录|登出|注销|切换账号|改密码|换绑|权限管理|通知设置|控制台|工作台|管理\s*cookie|cookie\s*设置|设定|設定画面|プライバシー設定|会員情報|退会|ログアウト|설정|환경설정|회원정보|구독해지|로그아웃|paramètres|réglages|mon compte|abonnement|déconnexion|configuración|ajustes|mi cuenta|suscripción|cerrar sesión|einstellungen|mein konto|mitgliedschaft|abmelden|настройки|личный кабинет|подписка|выйти|الإعدادات|حسابي|اشتراك|تسجيل الخروج)/iu

const DOCS_HINT_PATTERN = /\b(slides?|ppt|pptx|powerpoint|presentation|deck|pdf|docs?|docx?|xlsx?|csv|google[\s-]?docs?|google[\s-]?slides?|sheets?|spreadsheets?|handout|syllabus|manual|handbook)\b|(幻灯片|课件|讲义|演示文稿|文档|手册|pdf|表格|说明书)/iu
const DOWNLOAD_HINT_PATTERN = /\b(download|installers?|setup|zip|tar\.gz|dmg|pkg|exe|msi|deb|rpm|apk|ipa|whl|iso|7z|rar|releases?|github|repo|repository|source[\s-]?code)\b|(下载|安装包|压缩包|客户端|发行版|源码|仓库)/iu
const PRIVACY_LEGAL_PATH_RE = /\/(?:privacy|cookie|cookies|terms|tos|legal|gdpr|imprint|disclaimer)(?:\/|$)/i
const PRIVACY_LEGAL_QUERY_RE = /\b(?:privacy|cookie|cookies|terms|tos|gdpr|legal|consent)\b|(?:隐私|条款|协议|声明|法律|クッキー|プライバシー|개인정보|약관|confidentialit|privacidad|datenschutz|конфиденциальност|الخصوصية)/iu
const EXTERNAL_SOCIAL_HOST_RE = /(?:^|\.)(?:facebook\.com|twitter\.com|x\.com|linkedin\.com|instagram\.com|bsky\.app|tiktok\.com|youtube\.com)$/i
const SOCIAL_QUERY_RE = /\b(?:facebook|twitter|linkedin|instagram|bsky|bluesky|tiktok|youtube|social)\b|(?:微博|推特|领英|youtube|油管|social)/iu
const EXPLICIT_EXT_QUERY_RE = /\b(pdf|exe|dmg|pkg|apk|msi|deb|rpm|zip|tarball|tgz|tar(?:\.gz)?|7z|rar|docx?|xlsx?|pptx?|ppt|csv)\b/giu
const EXT_TO_FORMAT = Object.freeze({
  pdf: 'pdf',
  ppt: 'slides',
  pptx: 'slides',
  doc: 'office',
  docx: 'office',
  xls: 'office',
  xlsx: 'office',
  csv: 'office',
  exe: 'archive',
  dmg: 'archive',
  pkg: 'archive',
  apk: 'archive',
  msi: 'archive',
  deb: 'archive',
  rpm: 'archive',
  zip: 'archive',
  tar: 'archive',
  'tar.gz': 'archive',
  tgz: 'archive',
  tarball: 'archive',
  '7z': 'archive',
  rar: 'archive',
})

const ANSWER_INTENT_PATTERN = /[?？¿؟]|\b(how|what|why|when|where|who|which|can|does|did|difference|between|vs\.?|versus|error|fix|solve|troubleshoot|configure|config|setup|set[\s-]?up|limit|limits|requirements?|tutorial|example|examples|issue|problem|failed|unable)\b|(怎么|如何|为什么|为何|什么|多少|哪些|是否|区别|对比|解决|修复|报错|错误|异常|无法|不能|配置|设置|步骤|教程|限制|要求|原理|怎么用|嗎|吗|呢|方法|やり方|とは|なぜ|どう|エラー|解決|設定|違い|手順|制限|방법|어떻게|무엇|왜|오류|해결|설정|차이|제한|comment|pourquoi|erreur|résoudre|configurer|cómo|por qué|configurar|wie|warum|fehler|konfigurieren|как|почему|ошибка|настроить|كيف|لماذا|خطأ|إعداد)/iu

const LOCALE_SEGMENT_PATTERN = /^(?:[a-z]{2}(?:-[a-z]{2,4})?|zh-(?:hans|hant|cn|tw|hk))$/i
const ARCHIVE_OR_DETAIL_PATH_PATTERN = /(?:^|\/)(?:\d{4}(?:\/\d{1,2})?|articles?|posts?|kb|wiki|faq|guides?|tutorials?|troubleshoot|errors?|issues?|how-to|blog\/\d+|items?|\d{4,})(?:\/|$)/i

function stripLocaleSegments(segments) {
  let start = 0
  while (start < segments.length && LOCALE_SEGMENT_PATTERN.test(segments[start])) {
    start++
  }
  const rest = segments.slice(start)
  if (rest.length > 0 && /^(?:index|default)\.(?:html?|php|aspx?|jsp)$/i.test(rest[rest.length - 1])) {
    rest.pop()
  }
  return rest
}

const SECOND_LEVEL_SUFFIXES = new Set(['co', 'com', 'org', 'net', 'gov', 'edu', 'ac', 'go', 'ne', 'or', 'gr', 'mil'])
const SHARED_PLATFORM_HOSTS = new Set([
  'github.io', 'gitlab.io', 'readthedocs.io', 'pages.dev', 'netlify.app',
  'vercel.app', 'blogspot.com', 'wordpress.com', 'tistory.com', 'fandom.com',
])

function cleanHostname(hostname) {
  return String(hostname || '').toLowerCase().replace(/^www\d*\./, '')
}

export function isSameSiteHost(hostA, hostB) {
  const a = cleanHostname(hostA)
  const b = cleanHostname(hostB)
  if (!a || !b) return false
  if (a === b || a.endsWith('.' + b) || b.endsWith('.' + a)) return true
  const pa = a.split('.').filter(Boolean)
  const pb = b.split('.').filter(Boolean)
  if (pa.length < 2 || pb.length < 2) return false
  const rootOf = parts => {
    const tail2 = parts.slice(-2).join('.')
    if (parts.length >= 3 && (SECOND_LEVEL_SUFFIXES.has(parts[parts.length - 2]) || SHARED_PLATFORM_HOSTS.has(tail2))) {
      return parts.slice(-3).join('.')
    }
    return tail2
  }
  return rootOf(pa) === rootOf(pb)
}

function normalizeUrlPrefix(address) {
  try {
    const u = new URL(address)
    const segs = stripLocaleSegments(u.pathname.split('/').filter(Boolean))
    return `${u.origin}/${segs.join('/')}`.replace(/\/+$/, '') || u.origin
  } catch {
    return ''
  }
}

const EXACT_CODE_PATTERN = /\b(?:https?\s*[2-5]\d{2}|(?:err|error|status|code|rfc|cve|iso|iec|pep|jsr)[-\s#:_]*\d+|0x[0-9a-f]{2,}|v?\d+\.\d+(?:\.\d+)*|[a-z]{1,6}\d{2,5}[a-z0-9\-]*)\b/iu
const EXACT_ACRONYM_PATTERN = /\b[A-Z][A-Z0-9]{1,7}(?:[-_][A-Z0-9]+)?\b|["'`](?:[^"'`]{2,40})["'`]/u

export function classifyQueryIntent(query, semanticSignals = null, siteSignals = null) {
  const normalized = normalize(query)
  if (!normalized) {
    return { navIntent: 0.5, answerIntent: 0.5, actionIntent: 0, docsHint: 0, downloadsHint: 0, exactIntent: 0 }
  }

  const allTerms = tokenize(normalized)
  const keyTerms = contentTerms(allTerms)
  const hasQuestionMark = /[?？¿؟]/.test(query)
  const hasAnswerCue = hasQuestionMark || ANSWER_INTENT_PATTERN.test(query)
  const hasNavCue = NAV_INTENT_PATTERN.test(query)
  const hasActionCue = ACTION_INTENT_PATTERN.test(query)
  const lexAction = hasActionCue ? (hasAnswerCue ? 0.65 : 0.95) : 0.05
  const hasDocsCue = DOCS_HINT_PATTERN.test(query)
  const hasDownloadsCue = DOWNLOAD_HINT_PATTERN.test(query)
  const lexDocsHint = hasDocsCue ? 0.85 : 0.1
  const lexDownloadsHint = hasDownloadsCue ? 0.85 : 0.05

  let navIntent = 0.35
  let answerIntent = 0.65
  const cjkLen = (normalized.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu) || []).length

  if (hasAnswerCue && !hasNavCue && !hasActionCue) {
    navIntent = 0.04
    answerIntent = 1.0
  } else if ((hasNavCue || hasActionCue) && !hasAnswerCue && keyTerms.length <= 4) {
    navIntent = 1.0
    answerIntent = 0.15
  } else if (hasAnswerCue && (hasNavCue || hasActionCue)) {
    navIntent = 0.45
    answerIntent = 0.75
  } else if (keyTerms.length <= 2 && allTerms.length <= 2 && cjkLen <= 10) {
    navIntent = 0.8
    answerIntent = 0.25
  } else if (keyTerms.length >= 4 || allTerms.length >= 5 || cjkLen >= 16) {
    navIntent = 0.05
    answerIntent = 0.95
  }

  let actionIntent = lexAction
  let docsHint = lexDocsHint
  let downloadsHint = lexDownloadsHint
  if (semanticSignals?.ready) {
    const { actionProbeWeight = 0.65, actionLexWeight = 0.35, navProbeWeight = 0.55, navLexWeight = 0.45 } = QUERY_PROBE_META.blend ?? {}
    if (typeof semanticSignals.actionProb === 'number') {
      actionIntent = Math.max(hasActionCue ? 0.85 : 0, semanticSignals.actionProb * actionProbeWeight + lexAction * actionLexWeight)
    }
    if (typeof semanticSignals.navProb === 'number') {
      navIntent = semanticSignals.navProb * navProbeWeight + navIntent * navLexWeight
      answerIntent = Math.max(0.04, 1 - navIntent * 0.85)
    }
    if (typeof semanticSignals.docsProb === 'number') {
      docsHint = Math.max(hasDocsCue ? 0.82 : lexDocsHint * 0.5, semanticSignals.docsProb)
    }
    if (typeof semanticSignals.downloadsProb === 'number') {
      downloadsHint = Math.max(hasDownloadsCue ? 0.82 : lexDownloadsHint * 0.5, semanticSignals.downloadsProb)
    }
  }

  // Site-aware modulation: interactive app portals slightly amplify UI-action cues when nav links contain account chrome.
  if (siteSignals) {
    const navTotal = Math.max(1, siteSignals.navLinkTotal ?? 0)
    const interactiveRatio = (siteSignals.interactiveNavHits ?? 0) / navTotal
    const interactiveSite = Boolean(siteSignals.hasSearchForm && (siteSignals.interactiveNavHits ?? 0) >= 2) || interactiveRatio >= 0.25
    if (interactiveSite && actionIntent >= 0.35 && !hasAnswerCue) {
      actionIntent = Math.min(1, actionIntent + 0.08)
    }
  }

  // Exact-identifier gate: favor lexical exactness for error codes, version numbers, acronyms, and concise symbols.
  const rawQuery = String(query ?? '').trim()
  const hasCodeCue = EXACT_CODE_PATTERN.test(rawQuery)
  const hasAcronymCue = EXACT_ACRONYM_PATTERN.test(rawQuery)
  let exactIntent = 0
  if (hasCodeCue) {
    exactIntent = keyTerms.length <= 5 ? 0.9 : 0.65
  } else if (hasAcronymCue && keyTerms.length <= 4 && cjkLen <= 4) {
    exactIntent = 0.6
  } else if (keyTerms.length <= 2 && cjkLen === 0 && !hasNavCue && !hasActionCue) {
    exactIntent = 0.3
  }
  if (actionIntent >= 0.6) exactIntent *= 0.25
  if (hasQuestionMark && keyTerms.length >= 6 && !hasCodeCue) exactIntent *= 0.3

  return {
    navIntent: Math.min(1, Math.max(0, navIntent)),
    answerIntent: Math.min(1, Math.max(0, answerIntent)),
    actionIntent: Math.min(1, Math.max(0, actionIntent)),
    docsHint: Math.min(1, Math.max(0, docsHint)),
    downloadsHint: Math.min(1, Math.max(0, downloadsHint)),
    exactIntent: Math.min(1, Math.max(0, exactIntent)),
  }
}

export function analyzeUrlShape(address, rootHostname = '') {
  try {
    const u = new URL(address)
    const cleanHost = cleanHostname(u.hostname)
    const cleanRoot = cleanHostname(rootHostname)
    const rawSegs = u.pathname.split('/').filter(Boolean)
    const segs = stripLocaleSegments(rawSegs)
    const depth = segs.length
    const isRoot = depth === 0
    const isSubdomain = cleanRoot
      ? cleanHost !== cleanRoot && (cleanHost.endsWith(`.${cleanRoot}`) || cleanRoot.endsWith(`.${cleanHost}`))
      : cleanHost.split('.').length >= 3
    const sameSite = rootHostname ? isSameSiteHost(u.hostname, rootHostname) : true
    const hasQuery = Array.from(u.searchParams.keys()).filter(k => !/^utm_|^ref$/i.test(k)).length > 0
    const lastSeg = segs[segs.length - 1] || ''
    const slugWords = lastSeg.replace(/\.[a-z0-9]{1,5}$/i, '').split(/[-_]+/).filter(Boolean).length
    const isLongSlug = slugWords >= 4 || lastSeg.length >= 34
    const looksDetailPath = ARCHIVE_OR_DETAIL_PATH_PATTERN.test(u.pathname) || /\.(?:html?|pdf|xml)$/i.test(lastSeg)

    let navScore = 0
    if (isRoot) navScore = isSubdomain ? 0.95 : 0.75
    else if (depth === 1) navScore = (isLongSlug || looksDetailPath || hasQuery) ? 0.25 : 1.0
    else if (depth === 2) navScore = (isLongSlug || looksDetailPath || hasQuery) ? 0.15 : 0.45
    else navScore = 0.08
    if (hasQuery) navScore *= 0.4

    let answerScore = 0
    if (depth >= 2) answerScore += 0.45
    else if (depth === 1 && (isLongSlug || looksDetailPath || hasQuery)) answerScore += 0.35
    if (isLongSlug) answerScore += 0.3
    if (looksDetailPath) answerScore += 0.25
    if (hasQuery && depth >= 1) answerScore += 0.15
    if (isRoot) answerScore = 0.05

    return {
      depth,
      isRoot,
      isSubdomain,
      sameSite,
      hasQuery,
      navScore: Math.min(1, navScore),
      answerScore: Math.min(1, answerScore),
    }
  } catch {
    return { depth: 0, isRoot: false, isSubdomain: false, sameSite: true, hasQuery: false, navScore: 0, answerScore: 0 }
  }
}

function decodedPath(address) {
  try {
    const { hostname, pathname } = new URL(address)
    let path = pathname
    try {
      path = decodeURIComponent(pathname)
    } catch {
      // Keep the original path if it contains malformed escape sequences.
    }
    return {
      rawHostname: normalize(cleanHostname(hostname)),
      hostname: normalize(cleanHostname(hostname).replace(/\./g, ' ')),
      path: normalize(path.replace(/[-_./]+/g, ' ')),
    }
  } catch {
    return { rawHostname: '', hostname: '', path: '' }
  }
}

export function urlCoverage(query, address, conceptActivations = null) {
  const normalizedQuery = normalize(query)
  if (!normalizedQuery) return { exact: false, cov: 0, crossLingualCov: 0 }
  const { rawHostname, hostname, path } = decodedPath(address)
  const combined = `${hostname} ${path}`.trim()
  const exact = Boolean(
    normalizedQuery &&
    (rawHostname.includes(normalizedQuery) || hostname.includes(normalizedQuery) || path.includes(normalizedQuery)),
  )
  const terms = contentTerms(tokenize(normalizedQuery))
  const cov = Math.max(
    termCoverage(hostname, terms),
    termCoverage(path, terms),
    termCoverage(combined, terms),
  )
  const crossLingualCov = urlConceptCoverage(query, address, conceptActivations)
  return { exact, cov, crossLingualCov }
}

export function scoreUrl(query, address) {
  const { exact, cov, crossLingualCov } = urlCoverage(query, address)
  if (exact) return rankWeights.exactUrlMatch
  const bestCov = Math.max(cov, crossLingualCov * 0.85)
  return bestCov > 0 ? Math.round(bestCov * rankWeights.exactUrlMatch * 10) / 10 : 0
}

export function scoreSource(query, label, sentence, paragraph, targetUrl = '') {
  const normalizedQuery = normalize(query)
  if (!normalizedQuery) return null

  const normLabel = normalize(label)
  const normSentence = normalize(sentence)
  const normParagraph = normalize(paragraph)
  if (normLabel.includes(normalizedQuery)) return { score: sourceWeights.exactLabel, text: label }
  if (normSentence.includes(normalizedQuery)) return { score: sourceWeights.exactSentence, text: sentence }
  if (normParagraph.includes(normalizedQuery)) return { score: sourceWeights.exactParagraph, text: paragraph }

  const terms = contentTerms(tokenize(normalizedQuery))
  const labelCov = termCoverage(normLabel, terms)
  const sentCov = termCoverage(normSentence, terms)
  const paraCov = termCoverage(normParagraph, terms)
  const { hostname, path } = targetUrl ? decodedPath(targetUrl) : { hostname: '', path: '' }
  const pathCov = Math.max(termCoverage(path, terms), termCoverage(`${hostname} ${path}`.trim(), terms))

  const score = Math.round(
    labelCov * sourceWeights.labelCoverage +
    sentCov * sourceWeights.sentenceCoverage +
    paraCov * sourceWeights.paragraphCoverage +
    pathCov * sourceWeights.pathCoverage
  )
  if (score < sourceWeights.minScoreThreshold) return null

  const bestText = (sentCov > labelCov && sentCov > 0)
    ? sentence
    : (paraCov > labelCov && paraCov > 0)
      ? paragraph
      : labelCov > 0
        ? (label.length < 30 && sentence ? sentence : label)
        : sentCov > 0 ? sentence : paraCov > 0 ? paragraph : targetUrl
  return { score, text: bestText }
}

export function scoreContent(query, titles, paragraphs, headings = [], address = '', linkDensity = 0) {
  const normalizedQuery = normalize(query)
  if (!normalizedQuery) return null

  const allTerms = tokenize(normalizedQuery)
  const keyTerms = contentTerms(allTerms)
  const normTitles = titles.map(normalize).filter(Boolean)
  const normHeadings = headings.map(normalize).filter(Boolean)
  const normParagraphs = paragraphs.map(normalize).filter(Boolean)

  const titleMatch = titles.find((_, i) => normTitles[i]?.includes(normalizedQuery))
  const phraseMatch = paragraphs.find((_, i) => normParagraphs[i]?.includes(normalizedQuery))
  const allTermsMatch = allTerms.length > 1
    ? paragraphs.find((_, i) => termCoverage(normParagraphs[i], allTerms) === 1)
    : null

  const joinedTitle = normTitles.join(' ')
  const joinedHeading = normHeadings.join(' ')
  const joinedBody = normParagraphs.join(' ')
  const { path } = address ? decodedPath(address) : { path: '' }

  const titleCov = termCoverage(joinedTitle, keyTerms)
  const headingCov = termCoverage(joinedHeading, keyTerms)
  const bodyCov = termCoverage(joinedBody, keyTerms)
  const pathCov = termCoverage(path, keyTerms)

  let bestParaIdx = -1
  let bestParaCov = 0
  for (let i = 0; i < normParagraphs.length; i++) {
    const cov = termCoverage(normParagraphs[i], keyTerms)
    if (cov > bestParaCov) {
      bestParaCov = cov
      bestParaIdx = i
    }
  }

  const legacyScore = titleMatch ? scores.title
    : phraseMatch ? scores.phrase
    : allTermsMatch ? scores.paragraph
    : 0

  // Relaxed admission on informative terms: exact match OR >= 50% key-term coverage.
  const admitted = legacyScore > 0 || Math.max(titleCov, headingCov, bestParaCov, bodyCov) >= 0.5
  if (!admitted) return null

  const text = titleMatch || phraseMatch || allTermsMatch ||
    (bestParaIdx >= 0 ? paragraphs[bestParaIdx] : '') || titles[0] || ''

  const termCounts = {}
  for (const term of keyTerms) {
    termCounts[term] = countOccurrences(joinedBody, term) + countOccurrences(joinedTitle, term) * 2
  }

  const initialScore = Math.round(
    legacyScore * 0.6 +
    titleCov * 35 +
    headingCov * 12 +
    bestParaCov * 25 +
    bodyCov * 20 +
    pathCov * 8 -
    linkDensity * 5
  )

  return {
    score: Math.max(1, initialScore),
    text,
    legacyScore,
    titleCov,
    headingCov,
    bodyCov,
    bestParaCov,
    pathCov,
    linkDensity,
    docLen: joinedBody.length + joinedTitle.length,
    termCounts,
  }
}

const FORMAT_CONTEXT_TOKENS = Object.freeze({
  slides: 'slides 幻灯片 课件 演示文稿 ppt presentation deck',
  pdf: 'pdf handout',
  office: 'doc docx word excel sheets document',
  archive: 'zip tar dmg pkg exe installer archive download 安装包 压缩包',
  code: 'github repo repository source code 源码 仓库',
})

export function rank(task, { includeFeatures = false, targetTypes = null } = {}) {
  const allPages = Object.values(task.pages)
  const fetched = allPages.filter(page => !page.alias && page.state === 'done')
  const terms = contentTerms(tokenize(task.query))
  const resolvedTypes = normalizeTargetTypes(targetTypes ?? task.targetTypes)
  const isTypedMode = !resolvedTypes.includes('all')
  const queryWantsPrivacy = PRIVACY_LEGAL_QUERY_RE.test(task.query)
  const queryWantsSocial = SOCIAL_QUERY_RE.test(task.query)
  const explicitExts = [...new Set((String(task.query ?? '').match(EXPLICIT_EXT_QUERY_RE) || []).map(x => x.toLowerCase()))]
  const explicitFormats = new Set(explicitExts.map(e => EXT_TO_FORMAT[e]).filter(Boolean))

  const df = Object.fromEntries(terms.map(t => [t, 0]))
  let totalLen = 0
  let lenCount = 0
  for (const page of fetched) {
    const counts = page.content?.termCounts
    if (counts) {
      totalLen += page.content.docLen || 0
      lenCount++
      for (const t of terms) {
        if ((counts[t] ?? 0) > 0) df[t]++
      }
    }
  }
  const nDocs = Math.max(1, lenCount)
  const avgDocLen = Math.max(200, totalLen / nDocs)
  const idf = {}
  for (const t of terms) {
    idf[t] = Math.log((nDocs - (df[t] ?? 0) + 0.5) / ((df[t] ?? 0) + 0.5) + 1)
  }

  const k1 = 1.2
  const b = 0.75
  const intent = classifyQueryIntent(task.query, task.querySignals, task.siteSignals ?? null)
  const gates = extractModulationGates(intent)
  const effectiveRankWeights = resolveModulatedWeights(rankWeights, rankModulation, gates)
  const conceptActivations = task.querySignals?.conceptActivations ?? null

  let rootHostname = ''
  try {
    const seedUrl = task.url || task.root
    rootHostname = seedUrl ? new URL(seedUrl).hostname : ''
  } catch {
    rootHostname = ''
  }

  // Count distinct child URLs grouped under each normalized section prefix across the discovered site graph.
  const subpathChildren = new Map()
  for (const page of allPages) {
    if (page.alias) continue
    try {
      const u = new URL(page.url)
      const segs = stripLocaleSegments(u.pathname.split('/').filter(Boolean))
      if (segs.length >= 2) {
        const prefix = `${u.origin}/${segs[0]}`
        let set = subpathChildren.get(prefix)
        if (!set) {
          set = new Set()
          subpathChildren.set(prefix, set)
        }
        set.add(`${u.origin}/${segs.join('/')}`)
      }
      if (segs.length >= 3) {
        const prefix2 = `${u.origin}/${segs[0]}/${segs[1]}`
        let set2 = subpathChildren.get(prefix2)
        if (!set2) {
          set2 = new Set()
          subpathChildren.set(prefix2, set2)
        }
        set2.add(`${u.origin}/${segs.join('/')}`)
      }
    } catch {
      // Ignore malformed URLs while indexing subpaths.
    }
  }

  const rankablePages = allPages
    .filter(page => !page.alias && !page.source?.siteSearch && (page.content || page.source || page.v3 || page.v3Evidence || (task.neuralState && page.state==="queued")))

  const ranked = rankablePages
    .map(page => {
      const c = page.content
      const resMeta = page.linkCategory && page.linkFormat
        ? {
            linkCategory: page.linkCategory,
            linkFormat: page.linkFormat,
            skipFetch: Boolean(page.skipFetch),
            isLeafResource: Boolean(page.isLeafResource),
          }
        : classifyLinkResource(page.url)
      let bm25Norm = 0
      let fallbackContentScore = 0
      if (c) {
        if (c.termCounts) {
          const docLen = c.docLen || avgDocLen
          let bm25 = 0
          for (const t of terms) {
            const tf = c.termCounts[t] ?? 0
            if (tf > 0) {
              const norm = 1 - b + b * (docLen / avgDocLen)
              bm25 += idf[t] * ((tf * (k1 + 1)) / (tf + k1 * norm))
            }
          }
          const maxIdfSum = terms.reduce((s, t) => s + idf[t], 0) || 1
          bm25Norm = Math.min(1, bm25 / (maxIdfSum * 1.6))
        } else {
          fallbackContentScore = c.score ?? 0
        }
      }

      const { exact: urlExact, cov: urlCov, crossLingualCov } = urlCoverage(task.query, page.url, conceptActivations)
      const urlShape = analyzeUrlShape(page.url, rootHostname)
      const normPrefix = normalizeUrlPrefix(page.url)
      const childCount = normPrefix ? (subpathChildren.get(normPrefix)?.size ?? 0) : 0
      const hubScore = childCount > 0 ? Math.min(1, Math.log1p(childCount) / Math.log(10)) : 0
      const sem = page.semanticContentScore ?? 0
      const sourceScore = page.source?.score ?? 0

      const targetMatched = isTypedMode ? matchesTargetTypes({ ...page, ...resMeta }, resolvedTypes) : true
      const explicitFmtMatch = resMeta.isLeafResource && resMeta.skipFetch && explicitFormats.has(resMeta.linkFormat)
      const explicitExtInUrl = explicitExts.length > 0 && explicitExts.some(ext => {
        try {
          const extPat = ext === 'tarball' ? '(?:tar\\.(?:gz|bz2|xz)|tgz|tar)' : ext.replace(/\./g, '\\.')
          return new RegExp(`\\.${extPat}(?:$|\\?)`, 'i').test(new URL(page.url).pathname)
        } catch {
          return false
        }
      })
      const formatTokens = (resMeta.skipFetch && (isTypedMode || gates.res >= 0.5 || explicitFmtMatch))
        ? (FORMAT_CONTEXT_TOKENS[resMeta.linkFormat] ?? '')
        : ''
      const contextText = normalize([page.source?.text ?? '', page.linkDesc ?? '', decodedPath(page.url).path, formatTokens].filter(Boolean).join(' '))
      const typeContextCov = (!c || resMeta.skipFetch) && terms.length ? termCoverage(contextText, terms) : 0
      const parentPage = page.parent ? task.pages[page.parent] : null
      const typeParentRelevance = (!c || resMeta.skipFetch) ? Math.min(1, (parentPage?.content?.score ?? 0) / 80) : 0
      const leafSem = (!c && resMeta.skipFetch) ? (page.semanticLinkScore ?? 0) : 0
      const leafSemanticPeak = leafSem > 0 ? Math.pow(Math.max(0, (leafSem - 0.72) / 0.28), 2) : 0

      let isPrivacyTrap = false
      let isExternalSocialNoise = false
      try {
        const pu = new URL(page.url)
        isPrivacyTrap = !queryWantsPrivacy && PRIVACY_LEGAL_PATH_RE.test(pu.pathname)
        isExternalSocialNoise = !urlShape.sameSite && !queryWantsSocial && EXTERNAL_SOCIAL_HOST_RE.test(pu.hostname)
      } catch {}

      const interactiveHit = !isPrivacyTrap &&
        (resMeta.linkFormat === 'action' || resMeta.linkCategory === 'interactive' || isInteractiveUrl(page.url))
      const actionIntentMatch = intent.actionIntent * (interactiveHit ? 1 : 0)
      const implicitLeafFileMatch = explicitFmtMatch && (
        (explicitExtInUrl && (typeContextCov >= 0.45 || urlCov >= 0.35 || sourceScore >= 8 || leafSem >= 0.70)) ||
        typeContextCov >= 0.75 ||
        leafSem >= 0.78
      )
      const targetTypeMatch = isTypedMode
        ? (targetMatched ? 1 : 0)
        : (implicitLeafFileMatch ? (explicitExtInUrl ? 1 : 0.85) : 0)
      const implicitResourceExempt = !isTypedMode && !isPrivacyTrap && !isExternalSocialNoise &&
        (gates.res >= 0.65 || explicitFmtMatch) && resMeta.skipFetch &&
        (resMeta.linkCategory === 'docs' || resMeta.linkCategory === 'downloads') &&
        (typeContextCov >= 0.25 || urlCov >= 0.35 || crossLingualCov >= 0.35 || leafSem >= 0.72 || explicitExtInUrl)
      const titleCov = c?.termCounts ? (c.titleCov ?? 0) : 0
      const citedFromSeedOrMain = (page.depth ?? 99) === 1 || (page.inMainHits ?? 0) > 0
      const citedExternalMatch = !urlShape.sameSite && !isExternalSocialNoise && !isPrivacyTrap &&
        ((page.depth ?? 99) <= 2 || (page.inMainHits ?? 0) > 0) && (
        c ? (
          urlExact ||
          (citedFromSeedOrMain && (
            sourceScore >= 20 ||
            (page.semanticLinkScore ?? 0) >= 0.80 ||
            (urlCov >= 0.5 && (titleCov >= 0.45 || sourceScore >= 12 || sem >= 0.72))
          )) ||
          (titleCov >= 0.75 && (bm25Norm >= 0.45 || urlCov >= 0.45 || sourceScore >= 12) && ((page.depth ?? 99) <= 1 || bm25Norm >= 0.5 || sourceScore >= 15)) ||
          sem >= 0.82 ||
          (citedFromSeedOrMain && sem >= 0.77 && sourceScore >= 12) ||
          (actionIntentMatch >= 0.7 && (urlCov >= 0.4 || crossLingualCov >= 0.4 || titleCov >= 0.5 || sem >= 0.76))
        ) : (
          urlExact ||
          (citedFromSeedOrMain && (sourceScore >= 24 || (page.semanticLinkScore ?? 0) >= 0.80)) ||
          (resMeta.linkFormat === 'action' && actionIntentMatch >= 0.75 && (urlCov >= 0.5 || crossLingualCov >= 0.5))
        )
      )
      const typeCrossSiteExempt = ((isTypedMode && targetMatched) || implicitResourceExempt || citedExternalMatch) && !urlShape.sameSite ? 1 : 0

      // Explicit flat feature vector aligned 1:1 with rankWeights in weights.mjs for offline ML tuning.
      const titleText = c?.titles?.length ? normalize(c.titles.join(' ')) : ''
      const titlePhraseCov = (titleText && terms.length >= 2) ? (titleText.includes(normalize(task.query)) ? 1 : 0) : 0
      const contextPhraseCov = (contextText && terms.length >= 2) ? (contextText.includes(normalize(task.query)) ? 1 : 0) : 0
      const features = {
        bm25Norm: c?.termCounts ? bm25Norm : 0,
        titleCov,
        bestParaCov: c?.termCounts ? (c.bestParaCov ?? 0) : 0,
        bodyCov: c?.termCounts ? (c.bodyCov ?? 0) : 0,
        headingCov: c?.termCounts ? (c.headingCov ?? 0) : 0,
        pathCov: c?.termCounts ? (c.pathCov ?? 0) : 0,
        legacyNorm: c?.termCounts ? ((c.legacyScore ?? 0) / 70) : 0,
        linkDensityPenalty: c?.termCounts ? (c.linkDensity ?? 0) : 0,
        semanticContent: sem,
        semanticPeak: sem > 0 ? Math.pow(Math.max(0, (sem - 0.72) / 0.28), 2) : 0,
        semanticLinkContent: c ? (page.semanticLinkScore ?? 0) : 0,
        semanticLinkLead: !c ? (page.semanticLinkScore ?? 0) : 0,
        sourceScoreFactor: sourceScore,
        sourceScoreLog: Math.log1p(Math.max(0, sourceScore)) / Math.log1p(50),
        crossSitePenalty: urlShape.sameSite ? 0 : 1,
        exactUrlMatch: urlExact ? 1 : 0,
        urlCovNavIntent: urlCov * intent.navIntent,
        urlCovAnswerIntent: urlCov * intent.answerIntent,
        urlCrossLingualCov: crossLingualCov,
        urlNavEntryMatch: urlShape.navScore * intent.navIntent,
        urlAnswerPageMatch: urlShape.answerScore * intent.answerIntent,
        urlHubSubpaths: hubScore * intent.navIntent,
        urlSubdomainRoot: (urlShape.isRoot && urlShape.isSubdomain ? 1 : 0) * intent.navIntent,
        fallbackNorm: fallbackContentScore / 55,
        actionIntentMatch,
        targetTypeMatch,
        typeContextCov,
        leafSemanticPeak,
        typeParentRelevance,
        typeCrossSiteExempt,
        depth: Math.min(1, (page.depth ?? 1) / 5),
        inMainHits: Math.min(1, Math.log1p(page.inMainHits ?? 0) / Math.log1p(10)),
        weightedInScore: Math.min(1, Math.log1p(page.weightedInScore ?? 0) / Math.log1p(300)),
        seedMainDirect: ((page.depth ?? 99) === 1 && (page.inMainHits ?? 0) > 0) ? 1 : 0,
        titlePhraseCov,
        contextPhraseCov,
      }

      let linearScore = 0
      for (const [key, weight] of Object.entries(effectiveRankWeights)) {
        linearScore += (features[key] ?? 0) * weight
      }
      const fromSiteSearchParent = Boolean(page.parent && task.pages[page.parent]?.source?.siteSearch)
      const rawTree = (RANK_TREES_ENABLED && page.depth > 0 && !fromSiteSearchParent) ? rankTreeCorrection(features) : 0
      const clampedTree = Math.max(-8, Math.min(8, rawTree * 0.2))
      const treeAdjust = urlShape.isRoot
        ? Math.min(0, clampedTree)
        : (((sem >= 0.8 || (page.semanticLinkScore ?? 0) >= 0.8) && bm25Norm === 0)
            ? Math.max(0, clampedTree)
            : clampedTree)
      const finalScore = linearScore + treeAdjust

      const leafQualifiesInAll = (resMeta.skipFetch && (
        urlExact ||
        typeContextCov >= 0.75 ||
        implicitLeafFileMatch ||
        ((gates.res >= 0.65 || explicitFmtMatch) && (resMeta.linkCategory === 'docs' || resMeta.linkCategory === 'downloads') &&
          (typeContextCov >= 0.3 || crossLingualCov >= 0.45 || leafSem >= 0.78)) ||
        (page.semanticLinkScore ?? 0) >= 0.80 ||
        (resMeta.linkFormat === 'action' && actionIntentMatch >= 0.6)
      )) || (!c && !resMeta.skipFetch && (
        (citedFromSeedOrMain && urlExact && sourceScore >= 12) ||
        (citedFromSeedOrMain && sourceScore >= 24 && (typeContextCov >= 0.65 || urlCov >= 0.5 || (page.semanticLinkScore ?? 0) >= 0.78))
      ))
      const hasPrimaryEvidence = Boolean(c) || (isTypedMode ? (targetMatched && resMeta.skipFetch) : leafQualifiesInAll)
      const primaryTier = isTypedMode
        ? (targetMatched ? (hasPrimaryEvidence ? 2 : 1) : 0)
        : (hasPrimaryEvidence ? 2 : 0)
      const isPrimaryMatch = primaryTier >= 2

      const rankedPage = {
        ...page,
        ...resMeta,
        targetMatched,
        isPrimaryMatch,
        primaryTier,
        tier: page.state === 'skipped' ? 'excluded' : (isPrimaryMatch ? 'candidate' : 'lead'),
        score: Math.max(1, Math.round(finalScore)),
      }
      if (page.v3 && page.state==='done') {
        if (!page.content?.text && page.v3Evidence) rankedPage.content={text:page.v3Evidence}
        const relevant=!isTypedMode||targetMatched
        const answer=relevant&&Boolean(page.v3.report)&&Number.isFinite(page.v3.confidence)
        // 置信度只调提示，排序与候选资格不依赖阈值。
        rankedPage.tier=answer?'answer':relevant?'candidate':'lead'
        rankedPage.primaryTier=relevant?4:0
        rankedPage.isPrimaryMatch=rankedPage.tier==='answer'||rankedPage.tier==='candidate'
      }else if(task.neuralState && !(page.skipFetch&&targetMatched)){
        const opened=page.state==='done'&&!page.skipFetch&&targetMatched
        rankedPage.tier=opened?'candidate':page.state==='skipped'?'excluded':'lead'
        rankedPage.isPrimaryMatch=opened
        rankedPage.primaryTier=opened?2:0
        if(opened&&!page.content?.text&&page.v3Evidence)rankedPage.content={text:page.v3Evidence}
      }
      if (includeFeatures) {
        rankedPage.rankFeatures = features
        rankedPage.rankGates = gates
        rankedPage.fallbackContentScore = fallbackContentScore
      }
      return rankedPage
    })
    .sort((a, b) => b.primaryTier - a.primaryTier ||
      b.score - a.score || a.depth - b.depth || a.url.localeCompare(b.url))
  const sorted = markNearDuplicates(ranked).sort((a, b) => b.primaryTier - a.primaryTier ||
    (a.primaryTier>=4 && a.v3 && b.v3 ? b.v3.rank-a.v3.rank : 0) ||
    b.score - a.score || a.depth - b.depth || a.url.localeCompare(b.url))
  const seenCanon = new Set()
  return sorted.filter(p => {
    try {
      const u = new URL(p.url)
      const key = `${u.origin}${u.pathname.length > 1 ? u.pathname.replace(/\/+$/, '') : u.pathname}${u.search}`
      if (seenCanon.has(key)) return false
      seenCanon.add(key)
    } catch {}
    return true
  })
}
