/**
 * Lightweight English / Simplified Chinese i18n for Turn the Page.
 * Default: 'auto' (follows browser UI language: zh* -> Chinese, everything else -> English).
 * Users can also override manually in Settings ('auto' | 'en' | 'zh').
 */
const LANG_KEY = 'pgs-ui-lang'

const STRINGS = {
  en: {
    searchPlaceholder: 'Search this page & linked pages…',
    searchBtn: 'Search',
    pauseBtn: 'Pause',
    continueBtn: 'Dig Deeper',
    startBtn: 'Start Search',
    resumeBtn: 'Resume',
    authorizeBtn: 'Allow & Search',
    stopBtn: 'Stop',
    settingsSummary: '⚙ Settings',
    settingsTitle: 'Search settings',
    rememberDirs: 'Remember local Redmine / Wiki directory link text (24h)',
    forgetDirs: 'Clear & disable directory memory',
    durationLabel: 'Duration',
    durContinuous: 'Continuous (Recommended)',
    dur2s: '2 sec',
    dur5s: '5 sec',
    dur15s: '15 sec',
    dur30s: '30 sec',
    dur60s: '60 sec',
    limitLabel: 'Results',
    depthLabel: 'Max depth',
    depthUnlimited: 'Unlimited',
    depth50: '50 hops',
    depth100: '100 hops',
    langLabel: 'Language',
    langAuto: 'Auto',
    langEn: 'English',
    langZh: '中文',
    authLabel: 'Use current login session',
    semanticLabel: 'Semantic AI ranking',
    lowSpecLabel: 'Low-Spec Fast Mode',
    lowSpecTitle: 'Reduces per-round neural candidates for faster search on integrated GPUs',
    allowAllSites: 'Allow cross-site access on all sites',
    allowedAllSites: 'Cross-site access enabled',
    siteAccessPrompt: 'Click to grant Chrome permission for cross-site link search.',
    siteAccessGranted: 'Turn the Page can follow cross-site links discovered on this page.',
    siteAccessReadyMsg: 'Cross-site access granted. You can now search across linked sites.',
    siteAccessDeniedMsg: 'Permission was not granted; you can try again anytime.',
    modelStatusChecking: 'Model: checking…',
    modelStatusBundled: 'Model: built-in local weights (offline ready)',
    modelStatusCached: 'Model: cached locally (~{mb} MB)',
    modelStatusRemote: 'Model: auto-downloads & caches on first search (~425 MB)',
    modelStatusRule: 'Model: lightweight rule mode',
    modelStatusUnknown: 'Model: unknown',
    clearModelCache: 'Clear model cache',
    modelCacheCleared: 'Local model cache cleared. It will re-download automatically on your next search.',
    modelDownloading: 'Downloading local semantic model ({pct}% · {loaded} / {total} MB)…',
    githubFeedback: 'GitHub Feedback ↗',
    tabAll: 'All',
    tabInteractive: 'Interactive',
    tabDocs: 'Docs',
    tabDownloads: 'Downloads',
    tabFormatsDown: 'Formats ▾',
    tabFormatsUp: 'Formats ▴',
    googleSite: 'Search site on Google ↗',
    googleSiteBanner: 'Search this site on Google →',
    fmtSlides: 'Slides / PPT',
    fmtPdf: 'PDF',
    fmtGdoc: 'Google Docs / Sheets',
    fmtOffice: 'Word / Excel',
    fmtWebpage: 'Webpage',
    fmtArchive: 'Archive / Installer',
    fmtRepo: 'Repository',
    headingDefault: 'Search this site',
    loading: 'Loading…',
    resultsSrHeading: 'Search results',
    leadsDefault: 'Unverified leads',
    leadsCount: 'Unverified leads ({n})',
    lowSpecTipText: 'Slower GPU detected — enable Low-Spec Fast Mode for quicker results.',
    enableLowSpecBtn: 'Enable Fast Mode',
    dismissBtn: 'Dismiss',
    lowSpecEnabledMsg: 'Low-Spec Fast Mode enabled. It will take effect on your next search or Dig Deeper.',
    loadingModel: 'Loading Turn the Page neural model…',
    noWebGpuFallback: 'WebGPU unavailable on this device — automatically switched to fast lightweight mode…',
    promptIdle: 'Type a query and press Enter to search across links (live refresh, stop anytime).',
    promptNeedHttp: 'Switch to a regular http/https webpage to start searching.',
    promptNotSearchable: 'The current tab is not a searchable http/https webpage.',
    promptOmnibox: 'Type "pgs <query>" in the address bar on any http/https webpage.',
    errCannotContinue: 'Unable to continue search: {msg}',
    errLockedOtherTab: 'This search is already running in another tab.',
    statusReady: 'Ready',
    statusRunning: 'Searching',
    statusComplete: 'Explored all discovered pages',
    statusDepth: 'Reached max depth',
    statusPageBudget: 'Reached page limit',
    statusTimeBudget: 'Search round complete',
    statusTimeBudgetEmpty: 'No pages fetched in this round — retry or increase duration',
    statusPaused: 'Paused (ready to resume)',
    statusStepPaused: 'Waiting for next step',
    statusCancelled: 'Cancelled',
    statusByteBudget: 'Page text budget reached',
    statusStopped: 'Stopped',
    statusInterrupted: 'Interrupted (ready to resume)',
    statusPermission: 'Site access permission needed',
    badgeHighConf: 'High conf {pct}%',
    tierAnswer: 'High confidence',
    tierCandidate: 'Match',
    tierLead: 'Lead',
    metaModel: 'Score {score} · Depth {depth} · {tier}',
    metaRule: 'Score {score} · Depth {depth} · {tier}',
    metaSource: ' · via ',
    hintJsShell: ' · Dynamic SPA',
    hintHoverPaused: ' · Refresh paused while hovering',
    hintReported: ' · High-confidence hit',
    hintCalibrated: ' · Calibrated',
    hintFallbackNoGpu: ' · Lightweight mode (no WebGPU)',
    hintFallbackOther: ' · Fallback ({err})',
    statsLine: '{prefix} · {attempts} pages · depth {depth} · {skipped} skipped · {answers} top / {candidates} matches / {leads} leads{excludedPart}{hover}',
    statsExcluded: ' / {n} filtered',
  },
  zh: {
    searchPlaceholder: '搜索当前网页及链接…',
    searchBtn: '搜索',
    pauseBtn: '暂停',
    continueBtn: '继续深入',
    startBtn: '开始搜索',
    resumeBtn: '恢复搜索',
    authorizeBtn: '授权并搜索',
    stopBtn: '停止',
    settingsSummary: '⚙ 设置',
    settingsTitle: '搜索设置',
    rememberDirs: '记住本机 Redmine 和 Wiki 目录链接文字（24 小时内使用）',
    forgetDirs: '清除并关闭目录记忆',
    durationLabel: '搜索时长',
    durContinuous: '持续深入（推荐）',
    dur2s: '2 秒',
    dur5s: '5 秒',
    dur15s: '15 秒',
    dur30s: '30 秒',
    dur60s: '60 秒',
    limitLabel: '返回数量',
    depthLabel: '最大深度',
    depthUnlimited: '不限层数',
    depth50: '50 层',
    depth100: '100 层',
    langLabel: '界面语言',
    langAuto: '自动',
    langEn: 'English',
    langZh: '中文',
    authLabel: '携带当前登录态',
    semanticLabel: '语义增强',
    lowSpecLabel: '低配加速模式',
    lowSpecTitle: '减少每轮精排候选数，普通核显或低配电脑搜索更快',
    allowAllSites: '允许跨站访问所有网站',
    allowedAllSites: '已允许访问所有网站',
    siteAccessPrompt: '点击后由 Chrome 确认，允许 Turn the Page 搜索跨站链接。',
    siteAccessGranted: 'Turn the Page 可以搜索从当前页发现的跨站链接。',
    siteAccessReadyMsg: '已允许访问所有网站，现在可以搜索跨站链接。',
    siteAccessDeniedMsg: 'Chrome 没有授予权限；可以稍后再点一次。',
    modelStatusChecking: '模型状态：检测中…',
    modelStatusBundled: '模型状态：已内置本地模型（离线可用）',
    modelStatusCached: '模型状态：已缓存到本地（约 {mb} MB）',
    modelStatusRemote: '模型状态：首次搜索时自动下载并缓存（约 425 MB）',
    modelStatusRule: '模型状态：轻量规则模式',
    modelStatusUnknown: '模型状态：未知',
    clearModelCache: '清除本地模型缓存',
    modelCacheCleared: '已清除本地模型缓存，下次搜索将自动重新下载。',
    modelDownloading: '首次下载本地语义模型（{pct}% · {loaded} / {total} MB）…',
    githubFeedback: 'GitHub 反馈 ↗',
    tabAll: '全部',
    tabInteractive: '功能/交互',
    tabDocs: '文档',
    tabDownloads: '下载',
    tabFormatsDown: '格式 ▾',
    tabFormatsUp: '格式 ▴',
    googleSite: 'Google 搜本站 ↗',
    googleSiteBanner: '去 Google 搜本站 →',
    fmtSlides: 'Slides / PPT',
    fmtPdf: 'PDF',
    fmtGdoc: 'Google Docs / 表',
    fmtOffice: 'Word / Excel',
    fmtWebpage: '普通网页',
    fmtArchive: '压缩 / 安装包',
    fmtRepo: '代码仓',
    headingDefault: '搜索当前网页',
    loading: '正在加载…',
    resultsSrHeading: '搜索结果',
    leadsDefault: '待验证线索',
    leadsCount: '待验证线索（{n}）',
    lowSpecTipText: '检测到当前显卡推理偏慢，可开启「低配加速」让搜索更快出结果',
    enableLowSpecBtn: '开启低配加速',
    dismissBtn: '忽略',
    lowSpecEnabledMsg: '已开启低配加速模式，下次搜索或点击「继续深入」将自动生效。',
    loadingModel: '正在加载 Turn the Page 神经模型…',
    noWebGpuFallback: '当前设备暂不支持 WebGPU，已自动切换轻量快速模式…',
    promptIdle: '输入关键词，按回车持续深入搜索（结果实时刷新，随时可点停）。',
    promptNeedHttp: '请先切换到普通网页（http/https）再搜索。',
    promptNotSearchable: '当前标签页不是可搜索的 http/https 网页。',
    promptOmnibox: '请在普通网页的地址栏输入 pgs 并提交关键词。',
    errCannotContinue: '无法继续搜索：{msg}',
    errLockedOtherTab: '该搜索已在另一个结果页运行',
    statusReady: '准备搜索',
    statusRunning: '正在搜索',
    statusComplete: '已搜索所有已发现的页面',
    statusDepth: '已达到最大深度',
    statusPageBudget: '已达到本轮页面数量上限',
    statusTimeBudget: '已完成本轮极速搜索',
    statusTimeBudgetEmpty: '本轮未抓取到页面，请重试或延长搜索时长',
    statusPaused: '已暂停，可以恢复',
    statusStepPaused: '逐轮搜索等待选择',
    statusCancelled: '已取消',
    statusByteBudget: '本轮网页正文额度已用尽',
    statusStopped: '已停止',
    statusInterrupted: '搜索已中断，可以继续',
    statusPermission: '需要授权访问网站',
    badgeHighConf: '高置信 {pct}%',
    tierAnswer: '高置信答案',
    tierCandidate: '候选',
    tierLead: '线索',
    metaModel: '模型分 {score} · 第 {depth} 层 · {tier}',
    metaRule: '{score} 分 · 第 {depth} 层 · {tier}',
    metaSource: ' · 来源 ',
    hintJsShell: ' · 检测到动态渲染页面',
    hintHoverPaused: ' · 已暂停刷新以防误触',
    hintReported: ' · 高置信报告',
    hintCalibrated: ' · 已校准',
    hintFallbackNoGpu: ' · 轻量快速模式（无 WebGPU）',
    hintFallbackOther: ' · 神经回退({err})',
    statsLine: '{prefix} · 已尝试 {attempts} 页 · 第 {depth} 层 · 跳过 {skipped} 页 · 答案 {answers} / 候选 {candidates} / 线索 {leads}{excludedPart}{hover}',
    statsExcluded: ' / 排除 {n}',
  },
}

export function getLangPref() {
  try {
    const v = localStorage.getItem(LANG_KEY)
    if (v === 'en' || v === 'zh' || v === 'auto') return v
  } catch {}
  return 'auto'
}

export function setLangPref(v) {
  const clean = v === 'en' || v === 'zh' ? v : 'auto'
  try { localStorage.setItem(LANG_KEY, clean) } catch {}
  return clean
}

export function getLang() {
  const pref = getLangPref()
  if (pref === 'en' || pref === 'zh') return pref
  const raw = (typeof chrome !== 'undefined' && chrome.i18n?.getUILanguage?.()) ||
    (typeof navigator !== 'undefined' && navigator.language) ||
    'en'
  return String(raw).toLowerCase().startsWith('zh') ? 'zh' : 'en'
}

export function t(key, vars = null) {
  const dict = STRINGS[getLang()] || STRINGS.en
  let str = dict[key] ?? STRINGS.en[key] ?? key
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      str = str.replaceAll(`{${k}}`, String(v))
    }
  }
  return str
}

export function formatTypeLabel(linkFormat) {
  const zh = getLang() === 'zh'
  switch (linkFormat) {
    case 'slides': return 'Slides'
    case 'pdf': return 'PDF'
    case 'gdoc': return 'Google Docs'
    case 'office': return zh ? 'Office/文档' : 'Office Doc'
    case 'colab': return zh ? '在线文档/协作' : 'Collab Doc'
    case 'archive': return zh ? '压缩/安装包' : 'Archive'
    case 'repo': return zh ? '代码仓' : 'Repo'
    case 'action': return zh ? '快捷动作' : 'Action'
    case 'interactive': return zh ? '功能入口' : 'Interactive'
    default: return zh ? '网页' : 'Webpage'
  }
}

export function applyDocumentI18n(doc = document) {
  const lang = getLang()
  doc.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en'
  for (const el of doc.querySelectorAll('[data-i18n]')) {
    el.textContent = t(el.dataset.i18n)
  }
  for (const el of doc.querySelectorAll('[data-i18n-placeholder]')) {
    el.setAttribute('placeholder', t(el.dataset.i18nPlaceholder))
  }
  for (const el of doc.querySelectorAll('[data-i18n-title]')) {
    el.setAttribute('title', t(el.dataset.i18nTitle))
  }
}
