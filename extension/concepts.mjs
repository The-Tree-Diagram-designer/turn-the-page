/**
 * Cross-lingual query-to-URL concept lexicon for matching non-English queries
 * against English/ASCII/romanized URL path segments and subdomains in zero latency.
 */

const COMMON_TLDS = new Set([
  'com', 'org', 'net', 'edu', 'gov', 'mil', 'int', 'io', 'ai', 'dev', 'app', 'co',
  'cn', 'tw', 'hk', 'jp', 'kr', 'de', 'fr', 'es', 'ru', 'sa', 'uk', 'us', 'eu', 'info', 'biz',
  'www', 'm', 'mobile', 'amp', 'html', 'htm', 'php', 'aspx', 'jsp', 'index', 'default',
])

export const URL_CONCEPT_GROUPS = [
  {
    id: 'pricing',
    triggers: ['pricing', 'price', 'plans', 'billing', 'tariff', 'fee', 'fees', 'cost', '定价', '价格', '资费', '收费', '套餐', '费用', '費', '料金', '価格', 'プラン', '요금', '가격', '플랜', 'tarif', 'tarifs', 'prix', 'precio', 'precios', 'preise', 'preis', 'тарифы', 'цены', 'стоимость', 'الأسعار', 'التكلفة'],
    aliases: ['pricing', 'price', 'prices', 'plan', 'plans', 'billing', 'cost', 'fee', 'fees', 'tariff', 'tariffs', 'rate', 'rates', 'subscription'],
  },
  {
    id: 'docs',
    triggers: ['docs', 'documentation', 'manual', 'handbook', 'reference', 'wiki', '文档', '手册', '使用说明', '参考文档', '说明', 'ドキュメント', 'マニュアル', '仕様', '문서', '매뉴얼', '설명서', 'documentation', 'manuel', 'documentación', 'dokumentation', 'handbuch', 'документация', 'справка', 'الوثائق', 'الدليل'],
    aliases: ['doc', 'docs', 'documentation', 'manual', 'handbook', 'reference', 'ref', 'wiki', 'kb', 'knowledge', 'spec'],
  },
  {
    id: 'guide_tutorial',
    triggers: ['guide', 'tutorial', 'howto', 'how to', 'step', 'steps', '指南', '教程', '攻略', '步骤', '指引', '要领', '操作指南', '手順', 'ガイド', '案内', '方法', '가이드', '요령', '안내', '사용법', '방법', 'guide', 'tutoriel', 'guía', 'anleitung', 'leitfaden', 'руководство', 'инструкция', 'دليل', 'إرشادات'],
    aliases: ['guide', 'guides', 'tutorial', 'tutorials', 'howto', 'manual', 'handbook', 'steps', 'quickstart', 'getting', 'started', 'info'],
  },
  {
    id: 'download',
    triggers: ['download', 'installer', 'release', 'releases', 'client', '下载', '安装包', '客户端', '发行版', '版本下载', 'ダウンロード', '다운로드', '설치', 'télécharger', 'descargar', 'herunterladen', 'скачать', 'загрузить', 'التحميل', 'تنزيل'],
    aliases: ['download', 'downloads', 'dl', 'install', 'installer', 'release', 'releases', 'client', 'clients', 'dist', 'setup'],
  },
  {
    id: 'login_account',
    triggers: ['login', 'sign in', 'signin', 'account', 'portal', 'console', 'dashboard', '登录', '登入', '账号', '账户', '门户', '控制台', '工作台', 'ログイン', 'サインイン', 'ポータル', '로그인', '계정', '포털', 'connexion', 'iniciar sesión', 'anmelden', 'вход', 'личный кабинет', 'تسجيل الدخول', 'بوابة'],
    aliases: ['login', 'signin', 'auth', 'sso', 'account', 'accounts', 'portal', 'console', 'dashboard', 'my'],
  },
  {
    id: 'register_apply',
    triggers: ['register', 'signup', 'sign up', 'apply', 'application', 'enroll', 'enrollment', 'admission', 'admissions', '注册', '报名', '申请', '录取', '招生', '入学', '出願', '入試', '入学', '登録', '입학', '모집', '신청', '등록', 'inscription', 'candidature', 'admisión', 'inscripción', 'bewerbung', 'zulassung', 'регистрация', 'поступление', 'прием', 'قبول', 'تسجيل'],
    aliases: ['register', 'signup', 'apply', 'application', 'applications', 'enroll', 'enrollment', 'admission', 'admissions', 'join'],
  },
  {
    id: 'support_help',
    triggers: ['support', 'help', 'faq', 'troubleshoot', 'customer service', '支持', '帮助', '客服', '售后', '常见问题', '问答', '故障排除', 'サポート', 'ヘルプ', '지원', '고객센터', '도움말', 'assistance', 'aide', 'soporte', 'ayuda', 'hilfe', 'unterstützung', 'поддержка', 'помощь', 'الدعم', 'مساعدة'],
    aliases: ['support', 'help', 'helpcenter', 'faq', 'faqs', 'service', 'services', 'care', 'troubleshoot', 'feedback'],
  },
  {
    id: 'contact_location',
    triggers: ['contact', 'address', 'location', 'map', 'directions', 'transit', 'traffic', 'station', 'stations', 'timetable', '联系', '地址', '位置', '交通', '路线', '地图', '车站', '停靠', '时刻表', '聯絡', '交通資訊', '地點', 'アクセス', '所在地', '地図', '駅', '停車', '時刻表', '위치', '오시는길', '주소', '교통', '지도', 'contact', 'adresse', 'accès', 'plan', 'contacto', 'dirección', 'mapa', 'kontakt', 'anfahrt', 'standort', 'karte', 'контакт', 'контакты', 'адрес', 'карта', 'проезд', 'اتصل', 'العنوان', 'خريطة'],
    aliases: ['contact', 'contacts', 'address', 'location', 'locations', 'map', 'maps', 'directions', 'access', 'transit', 'traffic', 'station', 'stations', 'timetable', 'route', 'visit'],
  },
  {
    id: 'about_org',
    triggers: ['about', 'company', 'overview', 'history', 'profile', '关于', '简介', '概况', '介绍', '历史', '概要', '소개', '개요', 'à propos', 'acerca', 'über', 'о нас', 'о компании', 'عن'],
    aliases: ['about', 'overview', 'company', 'org', 'history', 'profile', 'intro', 'who', 'mission'],
  },
  {
    id: 'people_bio',
    triggers: ['biography', 'bio', 'leadership', 'team', 'staff', 'faculty', 'president', '简历', '生平', '履历', '领导', '团队', '成员', '师资', '校长', '总裁', '略歴', '役員', 'スタッフ', '팀', '구성원', 'biographie', 'président', 'biografía', 'équipe', 'equipo', 'biografie', 'leitung', 'vorstand', 'биография', 'команда', 'руководство', 'سيرة', 'فريق'],
    aliases: ['bio', 'biography', 'biographies', 'profile', 'profiles', 'people', 'person', 'team', 'teams', 'staff', 'faculty', 'leadership', 'leader', 'leaders', 'president', 'executive', 'board'],
  },
  {
    id: 'careers_jobs',
    triggers: ['career', 'careers', 'jobs', 'hiring', 'recruit', 'recruitment', '招聘', '求职', '职位', '人才', '採用', '求人', '채용', '구인', 'carrières', 'emploi', 'empleo', 'carreras', 'karriere', 'stellen', 'вакансии', 'карьера', 'وظائف'],
    aliases: ['career', 'careers', 'job', 'jobs', 'hiring', 'recruit', 'recruiting', 'recruitment', 'talent', 'openings', 'vacancies'],
  },
  {
    id: 'blog_news_reports',
    triggers: ['blog', 'news', 'press', 'report', 'reports', 'bulletin', 'announcement', 'notice', '博客', '新闻', '资讯', '公告', '通知', '报告', '月报', '年报', '简报', 'ブログ', 'ニュース', 'お知らせ', '報告', '블로그', '뉴스', '공지', '보고서', 'actualités', 'presse', 'rapport', 'rapports', 'noticias', 'informe', 'informes', 'nachrichten', 'bericht', 'berichte', 'новости', 'блог', 'отчет', 'отчеты', 'أخبار', 'مدونة', 'تقرير'],
    aliases: ['blog', 'blogs', 'news', 'press', 'media', 'article', 'articles', 'post', 'posts', 'report', 'reports', 'notice', 'notices', 'announcement', 'announcements', 'bulletin', 'updates'],
  },
  {
    id: 'webinar_training',
    triggers: ['webinar', 'training', 'bootcamp', 'workshop', 'course', 'courses', 'seminar', 'class', 'live', '训练营', '培训', '公开课', '课程', '研讨会', '讲座', '直播', '实训', '素养', '研修', '講座', 'ウェビナー', '강의', '교육', '세미나', 'webinaire', 'formation', 'cours', 'seminario', 'capacitación', 'schulung', 'kurs', 'семинар', 'вебинар', 'курс', 'обучение', 'دورة', 'تدريب'],
    aliases: ['webinar', 'webinars', 'training', 'train', 'bootcamp', 'workshop', 'workshops', 'course', 'courses', 'seminar', 'seminars', 'edu', 'academy', 'learn', 'learning', 'class', 'classes', 'live', 'event', 'events', 'activity'],
  },
  {
    id: 'community_forum',
    triggers: ['community', 'forum', 'bbs', 'discuss', 'discussion', '社区', '论坛', '交流', '贴吧', 'コミュニティ', 'フォーラム', '커뮤니티', '포럼', 'communauté', 'forum', 'foro', 'comunidad', 'форум', 'сообщество', 'منتدى', 'مجتمع'],
    aliases: ['community', 'communities', 'forum', 'forums', 'bbs', 'discuss', 'discussion', 'discussions', 'talk', 'club', 'group'],
  },
  {
    id: 'developer_api',
    triggers: ['developer', 'developers', 'dev', 'api', 'sdk', 'cli', 'developer platform', '开发者', '开发', '接口', 'デベロッパー', '開発者', '개발자', 'développeur', 'développeurs', 'desarrollador', 'entwickler', 'разработчик', 'разработчикам', 'مطور'],
    aliases: ['dev', 'developer', 'developers', 'api', 'apis', 'sdk', 'sdks', 'cli', 'open', 'platform', 'code'],
  },
  {
    id: 'education_undergrad',
    triggers: ['undergraduate', 'bachelor', 'academics', 'curriculum', 'programs', 'major', 'majors', '本科', '本科生', '教务', '培养方案', '专业', '学部', '学士', '학부', '학사', '전공', 'premier cycle', 'licence', 'grado', 'pregrado', 'bachelorstudiengang', 'бакалавриат', 'بكالوريوس'],
    aliases: ['undergrad', 'undergraduate', 'bachelor', 'academics', 'academic', 'education', 'edu', 'program', 'programs', 'curriculum', 'majors', 'study', 'studies', 'student', 'students'],
  },
  {
    id: 'graduate_funding',
    triggers: ['graduate', 'postgraduate', 'master', 'phd', 'doctoral', 'scholarship', 'fellowship', 'grant', 'funding', '研究生', '硕士', '博士', '奖学金', '助学金', '资助', '基金', '大学院', '奨学金', '대학원', '장학금', 'bourse', 'bourses', 'master', 'doctorat', 'beca', 'becas', 'posgrado', 'stipendium', 'förderung', 'förderprogramm', 'graduierten', 'грант', 'стипендия', 'магистратура', 'аспирантура', 'منحة', 'دراسات عليا'],
    aliases: ['graduate', 'grad', 'postgrad', 'postgraduate', 'master', 'masters', 'phd', 'doctoral', 'scholarship', 'scholarships', 'fellowship', 'fellowships', 'grant', 'grants', 'fund', 'funding', 'fundraising', 'foerderung', 'foerderangebote', 'foerderprogramm', 'award', 'awards', 'stipend'],
  },
  {
    id: 'research_science',
    triggers: ['research', 'lab', 'laboratory', 'science', 'scientific', '研究', '科研', '实验室', '学术研究', '科学', '理研', '연구', '연구소', '실험실', 'recherche', 'laboratoire', 'investigación', 'forschung', 'wissenschaft', 'исследования', 'наука', 'лаборатория', 'بحث', 'أبحاث', 'مختبر'],
    aliases: ['research', 'lab', 'labs', 'laboratory', 'science', 'sciences', 'scientific', 'rd', 'forschung', 'recherche', 'project', 'projects', 'programs'],
  },
  {
    id: 'awards_honors',
    triggers: ['award', 'awards', 'prize', 'prizes', 'honor', 'honors', 'medal', '奖项', '奖励', '荣誉', '表彰', '获奖', '賞', '表彰', '상', '수상', 'prix', 'récompense', 'premio', 'premios', 'auszeichnung', 'preis', 'preise', 'награда', 'премия', 'جائزة'],
    aliases: ['award', 'awards', 'prize', 'prizes', 'honor', 'honors', 'honours', 'medal', 'medals', 'winner', 'winners', 'fellows', 'recognition'],
  },
  {
    id: 'ticket_booking',
    triggers: ['ticket', 'tickets', 'booking', 'reserve', 'reservation', 'wait', 'queue', '订票', '购票', '门票', '预约', '预订', '排队', '等待', '現場', '訂票', 'チケット', '予約', '待ち時間', '예매', '예약', '티켓', '대기', 'billet', 'billets', 'réservation', 'entrada', 'entradas', 'reserva', 'boletos', 'tickets', 'buchung', 'reservierung', 'билеты', 'бронирование', 'заказ', 'تذكرة', 'حجز'],
    aliases: ['ticket', 'tickets', 'book', 'booking', 'reserve', 'reservation', 'reservations', 'order', 'orders', 'queue', 'wait', 'board', 'visit', 'pass'],
  },
  {
    id: 'passport_visa',
    triggers: ['passport', 'visa', 'consular', 'consulate', 'embassy', '护照', '签证', '领事', '領事', '護照', '簽證', 'パスポート', 'ビザ', '領事', '여권', '비자', '영사', 'passeport', 'pasaporte', 'reisepass', 'паспорт', 'виза', 'консульство', 'جواز', 'تأشيرة'],
    aliases: ['passport', 'visa', 'consular', 'consulate', 'embassy', 'service', 'board'],
  },
  {
    id: 'safety_emergency',
    triggers: ['safety', 'emergency', 'disaster', 'earthquake', 'evacuation', 'security', 'safe', '安全', '应急', '防灾', '地震', '避险', '安全培训', '安全教育', '安全情報', '防災', '地震', '避難', '지진', '안전', '재난', '대피', 'behördensicherheit', 'sicherheit', 'sécurité', 'seguridad', 'emergencia', 'безопасность', 'чс', 'أمان', 'طوارئ', 'زلزال'],
    aliases: ['safety', 'emergency', 'disaster', 'earthquake', 'quake', 'hazard', 'preparedness', 'prepare', 'action', 'alert', 'security', 'rescue', 'evacuation'],
  },
  {
    id: 'library_archive',
    triggers: ['library', 'archive', 'archives', 'catalog', 'journal', 'publications', '图书馆', '档案', '馆藏', '期刊', '出版物', '図書館', '書庫', '도서관', '자료실', 'bibliothèque', 'archives', 'biblioteca', 'archivo', 'bibliothek', 'archiv', 'библиотека', 'архив', 'مكتبة', 'أرشيف'],
    aliases: ['library', 'lib', 'bib', 'biblio', 'archive', 'archives', 'catalog', 'catalogue', 'journal', 'journals', 'pub', 'pubs', 'publications', 'collection', 'collections', 'repo'],
  },
  {
    id: 'diversity_inclusion',
    triggers: ['diversity', 'inclusion', 'equity', 'equality', 'accessible', 'accessibility', '多元', '包容', '平等', '无障碍', '多様性', '包摂', '다양성', '포용', 'diversité', 'inclusion', 'égalite', 'diversidad', 'inclusión', 'igualdad', 'vielfalt', 'inklusion', 'разнообразие', 'инклюзия', 'تنوع', 'شمول'],
    aliases: ['diversity', 'diversidad', 'inclusion', 'inclusivity', 'equity', 'equality', 'dei', 'accessibility', 'a11y', 'unit', 'equality'],
  },
  {
    id: 'test_review',
    triggers: ['test', 'testing', 'benchmark', 'review', 'comparison', 'analysis', 'evaluation', '测试', '评测', '测评', '对比', '分析', '检验', 'テスト', '比較', 'レビュー', '분석', '테스트', '리뷰', '비교', 'test', 'essai', 'analyse', 'prueba', 'análisis', 'comparativa', 'анализ', 'тест', 'тестирование', 'обзор', 'سعر', 'اختبار', 'تحليل', 'مراجعة'],
    aliases: ['test', 'tests', 'testing', 'bench', 'benchmark', 'benchmarks', 'review', 'reviews', 'compare', 'comparison', 'analysis', 'eval', 'lab'],
  },
  {
    id: 'shop_product',
    triggers: ['shop', 'store', 'product', 'products', 'buy', 'catalog', '商店', '商城', '产品', '商品', '购买', 'ショップ', '製品', '商品', '상점', '제품', '상품', 'boutique', 'produits', 'tienda', 'productos', 'produkt', 'produkte', 'магазин', 'продукты', 'товары', 'متجر', 'منتجات'],
    aliases: ['shop', 'store', 'product', 'products', 'prod', 'buy', 'storefront', 'market', 'catalog', 'solutions'],
  },
  {
    id: 'privacy_legal',
    triggers: ['privacy', 'terms', 'legal', 'policy', 'gdpr', 'compliance', 'license', '隐私', '条款', '法律', '声明', '协议', '许可', 'プライバシー', '規約', '개인정보', '약관', 'confidentialité', 'privacidad', 'términos', 'datenschutz', 'impressum', 'политика', 'конфиденциальность', 'الخصوصية', 'الشروط'],
    aliases: ['privacy', 'terms', 'tos', 'legal', 'policy', 'policies', 'compliance', 'license', 'licenses', 'gdpr', 'notice'],
  },
  {
    id: 'status_health',
    triggers: ['status', 'uptime', 'outage', 'incident', '状态', '服务状态', '监控', '故障', '稼働状況', 'ステータス', '상태', '장애', 'statut', 'estado', 'статус', 'حالة'],
    aliases: ['status', 'health', 'uptime', 'incidents', 'incident', 'monitor'],
  },
  {
    id: 'pdf_file',
    triggers: ['pdf', 'attachment', 'form', 'forms', 'spreadsheet', '附件', '表格', '下载pdf'],
    aliases: ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'file', 'files', 'attachment', 'attachments', 'form', 'forms'],
  },
  {
    id: 'slides_presentations',
    triggers: ['slides', 'slide', 'ppt', 'pptx', 'powerpoint', 'keynote', 'deck', 'presentation', 'lecture slides', '幻灯片', '课件', '讲义', '演示文稿', 'スライド', '발표자료', '슬라이드', 'diapositives', 'presentación', 'präsentation', 'презентация'],
    aliases: ['slides', 'slide', 'ppt', 'pptx', 'presentation', 'presentations', 'deck', 'lecture', 'lectures', 'handout', 'handouts'],
  },
  {
    id: 'settings_preferences',
    triggers: ['settings', 'setting', 'preference', 'preferences', 'config', 'configuration', 'security', 'password', '2fa', 'mfa', 'notification', 'notifications', '设置', '偏好', '偏好设置', '系统设置', '账号设置', '隐私设置', '安全设置', '改密码', '密码', '换绑', '通知设置', '設定', '設定画面', '설정', '환경설정', 'paramètres', 'réglages', 'configuración', 'ajustes', 'einstellungen', 'настройки', 'الإعدادات'],
    aliases: ['settings', 'setting', 'preference', 'preferences', 'prefs', 'config', 'configuration', 'security', 'password', 'notifications', 'privacy'],
  },
  {
    id: 'membership_vip',
    triggers: ['vip', 'member', 'membership', 'subscribe', 'subscription', 'renew', 'auto renew', 'cancel subscription', 'invoice', '会员', '大会员', '超级会员', '开通会员', '续费', '自动续费', '取消续费', '订阅', '发票', '账单', 'プレミアム', '会員', '멤버십', '회원', '구독', 'abonnement', 'membre', 'suscripción', 'mitgliedschaft', 'подписка', 'عضوية'],
    aliases: ['vip', 'member', 'members', 'membership', 'subscribe', 'subscription', 'subscriptions', 'billing', 'pay', 'payment', 'invoice', 'invoices', 'orders', 'plan', 'plans'],
  },
  {
    id: 'profile_workspace',
    triggers: ['profile', 'personal center', 'user center', 'workspace', 'my page', 'space', '个人中心', '个人主页', '用户中心', '我的空间', '空间', '工作台', 'マイページ', '마이페이지', 'profil', 'perfil', 'профиль', 'ملفي'],
    aliases: ['profile', 'profiles', 'space', 'center', 'account', 'accounts', 'my', 'home', 'dashboard', 'workspace', 'user', 'users'],
  },
  {
    id: 'logout_session',
    triggers: ['logout', 'log out', 'sign out', 'signout', 'logoff', '退出', '退出登录', '登出', '注销登录', '切换账号', 'ログアウト', '로그아웃', 'déconnexion', 'cerrar sesión', 'abmelden', 'выйти', 'выход', 'تسجيل الخروج'],
    aliases: ['logout', 'logoff', 'signout', 'exit', 'leave', 'quit'],
  },
  {
    id: 'cookie_consent',
    triggers: ['cookie', 'cookies', 'cookie policy', 'cookie settings', 'manage cookies', '追踪', '隐私选择', 'cookie设置', '管理cookie', 'クッキー'],
    aliases: ['cookie', 'cookies', 'consent', 'preferences', 'privacy'],
  },
  {
    id: 'government_gov',
    triggers: ['government', 'federal', 'ministry', 'department', 'agency', 'municipal', '美国政府', '政府', '内政部', '外交部', '市政府', '市厅', '府庁', '정부', '국무부', '행정부', 'gouvernement', 'ministère', 'gobierno', 'ministerio', 'regierung', 'bund', 'правительство', 'министерство', 'حكومة', 'وزارة'],
    aliases: ['gov', 'government', 'federal', 'fed', 'public', 'civic', 'ministry', 'dept', 'department', 'agency', 'state', 'city'],
  },
]

function foldDiacritics(str) {
  return str.normalize('NFD').replace(/\p{Diacritic}/gu, '').normalize('NFKC').toLowerCase()
}

const ASCII_TRIGGER_RE = /^[a-z0-9\s-]+$/

function queryMatchesTrigger(rawNorm, foldedNorm, trigger) {
  const foldedTrig = foldDiacritics(trigger)
  if (ASCII_TRIGGER_RE.test(foldedTrig)) {
    const escaped = foldedTrig.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+')
    return new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`, 'i').test(foldedNorm)
  }
  return rawNorm.includes(trigger) || foldedNorm.includes(foldedTrig)
}

/**
 * Extracts normalized lowercase tokens from a URL's subdomain(s) and decoded pathname,
 * splitting camelCase and separating symbols while skipping TLDs and boilerplate filename tails.
 */
export function extractUrlTokens(address) {
  const tokens = new Set()
  try {
    const u = new URL(address)
    const hostParts = foldDiacritics(u.hostname).split('.').filter(Boolean)
    for (const part of hostParts) {
      if (!COMMON_TLDS.has(part) && part.length >= 2) {
        tokens.add(part)
      }
    }
    let pathname = u.pathname
    try {
      pathname = decodeURIComponent(u.pathname)
    } catch {
      // Keep original pathname on invalid %-escapes.
    }
    // Preserve extension clue (e.g. pdf) as a token before splitting segments.
    const extMatch = pathname.match(/\.([a-z0-9]{2,5})$/i)
    if (extMatch) {
      const ext = extMatch[1].toLowerCase()
      if (!COMMON_TLDS.has(ext)) tokens.add(ext)
    }
    const splitCamel = pathname.replace(/([a-z])([A-Z])/g, '$1 $2')
    const rawTokens = foldDiacritics(splitCamel).split(/[^a-z0-9\p{L}\p{N}]+/u)
    for (const tok of rawTokens) {
      if (tok && tok.length >= 2 && !COMMON_TLDS.has(tok) && !/^\d+$/.test(tok)) {
        tokens.add(tok)
      }
    }
  } catch {
    return tokens
  }
  return tokens
}

let cachedConceptsQuery = ''
let cachedConceptsList = []

/**
 * Returns matched concept groups for a query across our 10 supported languages.
 */
export function extractQueryConcepts(query, semanticActivations = null) {
  if (!query) return []
  const key = String(query)
  let lexMatched = cachedConceptsList
  if (key !== cachedConceptsQuery) {
    const rawNorm = key.normalize('NFKC').toLowerCase()
    const foldedNorm = foldDiacritics(rawNorm)
    const matched = []
    for (const group of URL_CONCEPT_GROUPS) {
      for (const trig of group.triggers) {
        if (queryMatchesTrigger(rawNorm, foldedNorm, trig)) {
          matched.push(group)
          break
        }
      }
    }
    cachedConceptsQuery = key
    cachedConceptsList = matched
    lexMatched = matched
  }
  if (!semanticActivations) return lexMatched.map(group => ({ group, weight: 1.0 }))
  const byId = new Map(lexMatched.map(g => [g.id, { group: g, weight: 1.0 }]))
  for (const group of URL_CONCEPT_GROUPS) {
    if (byId.has(group.id)) continue
    const w = semanticActivations[group.id]
    if (typeof w === 'number' && w > 0) byId.set(group.id, { group, weight: Math.min(1.0, Math.max(0.15, w)) })
  }
  return [...byId.values()]
}

/**
 * Computes weighted fraction of query concepts whose English/URL aliases appear as tokens in `address`.
 */
export function urlConceptCoverage(query, address, semanticActivations = null) {
  const entries = extractQueryConcepts(query, semanticActivations)
  if (!entries.length || !address) return 0
  const urlTokens = extractUrlTokens(address)
  if (!urlTokens.size) return 0
  let hits = 0
  let totalWeight = 0
  for (const { group, weight } of entries) {
    totalWeight += weight
    if (group.aliases.some(alias => urlTokens.has(alias))) {
      hits += weight
    }
  }
  return totalWeight > 0 ? Math.min(1, hits / totalWeight) : 0
}
