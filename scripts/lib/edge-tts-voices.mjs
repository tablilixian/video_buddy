/**
 * Edge TTS 音色参考的**纯逻辑**：选音色、配文案、命名、清单与试听页。
 *
 * 拆成纯函数是为了单测（`scripts/edge-tts-voices.test.mjs`）：这里不碰网络、
 * 不碰文件系统。真正的抓取与转码在 `scripts/fetch-edge-tts-voices.mjs`。
 *
 * ## 年龄为什么大多是「成人」
 * Edge TTS 的 `/v1/voices/all` 只给 `name / gender / language`，**没有年龄字段**。
 * 所以只有公开资料能确认的音色才标 `child / teen / young`（见 {@link AGE_HINTS}），
 * 其余一律按 `adult` 归类，并在清单 `ageSource` 里写明依据 —— 不拿变声器伪造年龄。
 */

/** 首版默认覆盖的 20 种语言（可用 `--langs=` 覆盖）。 */
export const DEFAULT_LOCALES = [
  'zh-CN', 'zh-TW', 'zh-HK',
  'en-US', 'en-GB',
  'ja-JP', 'ko-KR',
  'fr-FR', 'de-DE', 'es-ES', 'it-IT', 'pt-BR',
  'ru-RU', 'ar-SA', 'hi-IN', 'tr-TR',
  'vi-VN', 'th-TH', 'id-ID', 'nl-NL',
]

/** 性别 → 中文与文件名缩写。 */
export const GENDERS = {
  female: { cn: '女', file: 'f' },
  male: { cn: '男', file: 'm' },
}

/** 年龄桶 → 中文。`adult` 是「未标注年龄」的默认桶，不代表官方确认。 */
export const AGES = {
  child: '儿童',
  teen: '少年',
  young: '青年',
  adult: '成人',
  senior: '老年',
}

/** 排序用：越小越靠前。 */
export const AGE_ORDER = { child: 0, teen: 1, young: 2, adult: 3, senior: 4 }

/**
 * 有公开依据的年龄标注。**只收能说清出处的**，宁缺毋滥。
 *
 * - Ana / Maisie：微软文档与常见资料明确标为儿童音色。
 * - 云夏：中文资料普遍标「少年男声」。
 * - 晓伊 / 云希：音色描述为「活泼可爱 / 阳光」，按青年归类（非官方年龄字段）。
 */
export const AGE_HINTS = {
  'en-US-AnaNeural': { age: 'child', note: '微软儿童音色（Ana）' },
  'en-GB-MaisieNeural': { age: 'child', note: '微软儿童音色（Maisie）' },
  'zh-CN-XiaoshuangNeural': { age: 'child', note: '微软儿童音色（晓双）' },
  'zh-CN-YunxiaNeural': { age: 'teen', note: '中文资料标为少年男声（云夏）' },
  'zh-CN-XiaoyiNeural': { age: 'young', note: '音色描述偏年轻（晓伊），非官方年龄字段' },
  'zh-CN-YunxiNeural': { age: 'young', note: '音色描述偏年轻（云希），非官方年龄字段' },
}

/** 没有公开年龄依据时的归类依据。 */
export const AGE_UNKNOWN_NOTE = 'Edge TTS 目录不提供年龄，按成人归类'

/**
 * 每语言一句试听文案。键可以是基础语言（`zh`）、完整 locale（`zh-TW`）。
 *
 * 找不到时会逐级回退：完整 locale → 基础语言 → 英文。清单 `textSource`
 * 会记录实际用的是哪一级，避免把英文回退误当成母语文案。
 */
export const SAMPLE_TEXTS = {
  zh: '这是一段普通的中文旁白，用来试听音色、语气和节奏。',
  'zh-CN': '这是一段普通的中文旁白，用来试听音色、语气和节奏。',
  'zh-TW': '這是一段普通的繁體中文旁白，用來試聽音色、語氣與節奏。',
  'zh-HK': '呢段係一段廣東話旁白，用嚟試聽音色、語氣同節奏。',
  en: 'This is a short voice reference sample for checking tone, pacing, and clarity.',
  'en-GB': 'This is a short voice reference sample for checking tone, pacing, and clarity.',
  ja: 'これは、声のトーンや話す速さを確かめるための短いサンプルです。',
  ko: '이것은 목소리의 톤과 말하는 속도를 확인하기 위한 짧은 샘플입니다.',
  fr: 'Voici un court extrait pour écouter le timbre, le ton et le rythme de la voix.',
  de: 'Dies ist eine kurze Hörprobe, um Klangfarbe, Tonfall und Sprechtempo zu prüfen.',
  es: 'Esta es una muestra breve para comprobar el timbre, el tono y el ritmo de la voz.',
  it: 'Questo è un breve campione per valutare il timbro, il tono e il ritmo della voce.',
  pt: 'Esta é uma amostra curta para verificar o timbre, o tom e o ritmo da voz.',
  'pt-BR': 'Esta é uma amostra curta para conferir o timbre, o tom e o ritmo da voz.',
  ru: 'Это короткий образец, чтобы оценить тембр, интонацию и темп речи.',
  ar: 'هذه عينة قصيرة لاختبار نبرة الصوت وإيقاع الكلام.',
  hi: 'यह आवाज़ के सुर, लहजे और गति को जाँचने के लिए एक छोटा नमूना है।',
  tr: 'Bu, sesin tınısını, tonunu ve konuşma hızını denemek için kısa bir örnektir.',
  vi: 'Đây là một đoạn mẫu ngắn để nghe thử chất giọng, ngữ điệu và tốc độ nói.',
  th: 'นี่คือตัวอย่างสั้น ๆ สำหรับทดลองน้ำเสียง จังหวะ และความเร็วในการพูด',
  id: 'Ini adalah contoh singkat untuk mencoba warna suara, nada, dan tempo bicara.',
  nl: 'Dit is een korte voorbeeldzin om de klankkleur, toon en het spreektempo te testen.',
  pl: 'To krótka próbka do sprawdzenia barwy głosu, tonu i tempa mowy.',
  uk: 'Це короткий зразок, щоб оцінити тембр, інтонацію та темп мовлення.',
  af: `Dit is 'n kort voorbeeld om die klank, toon en tempo van die stem te toets.`,
  ca: 'Aquesta és una mostra curta per comprovar el timbre, el to i el ritme de la veu.',
  cs: 'Toto je krátká ukázka pro ověření barvy hlasu, tónu a tempa řeči.',
  da: 'Dette er en kort prøve for at tjekke stemmens klang, tone og tempo.',
  el: 'Αυτό είναι ένα σύντομο δείγμα για να ελέγξετε τη χροιά, τον τόνο και τον ρυθμό της φωνής.',
  fi: 'Tämä on lyhyt näyte äänen sävyn, sävelkorkeuden ja puhetahdin tarkistamiseen.',
  he: 'זוהי דוגמה קצרה לבדיקת גוון הקול, הטון וקצב הדיבור.',
  hu: 'Ez egy rövid minta a hangszín, a hangmagasság és a beszédtempó ellenőrzéséhez.',
  ms: 'Ini ialah contoh pendek untuk menguji warna suara, nada dan tempo pertuturan.',
  nb: 'Dette er en kort prøve for å sjekke stemmens klang, tone og tempo.',
  ro: 'Acesta este un scurt eșantion pentru a verifica timbrul, tonul și ritmul vocii.',
  sk: 'Toto je krátka ukážka na overenie farby hlasu, tónu a tempa reči.',
  sv: 'Det här är ett kort prov för att kontrollera röstens klang, ton och tempo.',
  sw: 'Huu ni mfano mfupi wa kujaribu sauti, toni na kasi ya kuzungumza.',
  ta: 'குரலின் தொனி, உச்சரிப்பு மற்றும் வேகத்தைச் சோதிக்க இது ஒரு சிறு மாதிரி.',
  ur: 'یہ آواز کی رنگت، لہجے اور رفتار جانچنے کے لیے ایک مختصر نمونہ ہے۔',
  fil: 'Ito ay isang maikling sample para subukan ang timbre, tono at bilis ng boses.',
}

/** 清单 CSV 的列顺序（也是 `manifest.json` 里每条的主要字段）。 */
export const MANIFEST_COLUMNS = [
  'file', 'locale', 'localeName', 'voice', 'voiceShort',
  'gender', 'genderCn', 'age', 'ageCn', 'ageSource',
  'text', 'textSource', 'durationSec', 'bytes', 'format', 'speed',
  'normalized', 'source', 'createdAt',
]

/** `Female` / `male` / `f` → `female` / `male`；认不出返回 `undefined`。 */
export function normalizeGender(value) {
  const text = String(value ?? '').trim().toLowerCase()
  if (text === 'female' || text === 'f' || text === 'woman') return 'female'
  if (text === 'male' || text === 'm' || text === 'man') return 'male'
  return undefined
}

/** 标准音色名 → `{ age, ageCn, ageSource, ageHinted }`。 */
export function ageFor(voiceName) {
  const hint = AGE_HINTS[voiceName]
  if (hint !== undefined) {
    return {
      age: hint.age,
      ageCn: AGES[hint.age],
      ageSource: hint.note,
      ageHinted: true,
    }
  }
  return {
    age: 'adult',
    ageCn: AGES.adult,
    ageSource: AGE_UNKNOWN_NOTE,
    ageHinted: false,
  }
}

/** 取试听文案，并记录来源级别。`override` 优先（`--text=`）。 */
export function sampleTextFor(locale, override) {
  if (typeof override === 'string' && override.trim() !== '') {
    return { text: override, textSource: 'cli' }
  }
  if (typeof SAMPLE_TEXTS[locale] === 'string') {
    return { text: SAMPLE_TEXTS[locale], textSource: 'locale' }
  }
  const base = String(locale).split('-')[0]
  if (typeof SAMPLE_TEXTS[base] === 'string') {
    return { text: SAMPLE_TEXTS[base], textSource: 'base' }
  }
  return { text: SAMPLE_TEXTS.en, textSource: 'fallback' }
}

/** 音色短名：`en-US-AvaNeural` + `en-US` → `Ava`。 */
export function shortName(voiceName, locale) {
  const name = String(voiceName)
  const prefix = `${locale}-`
  const tail = name.startsWith(prefix) ? name.slice(prefix.length) : name
  return tail
    .replace(/Neural$/i, '')
    .replaceAll(/[^A-Za-z0-9._-]/g, '_')
}

/** 路径段消毒：locale / age 来自远端目录，不能原样拼进文件系统路径（防 `../` 越界）。 */
function safeSegment(value) {
  const text = String(value ?? '').replaceAll(/[^A-Za-z0-9._-]/g, '_')
  return text === '' || text === '.' || text === '..' ? '_' : text
}

/** 输出相对路径：`<locale>/<locale>-<f|m>-<age>-<short>.<ext>`。 */
export function fileNameFor(voice, ext = 'wav') {
  const gender = GENDERS[voice.gender]?.file ?? 'x'
  const locale = safeSegment(voice.locale)
  const age = safeSegment(voice.age)
  return `${locale}/${locale}-${gender}-${age}-${shortName(voice.name, voice.locale)}.${ext}`
}

/** 从 `fileNameFor` 的命名反解；认不出返回 `null`。 */
export function parseVoiceFileName(file) {
  const text = String(file).replaceAll('\\', '/')
  const base = text.split('/').pop().replace(/\.(wav|mp3)$/iu, '')
  const match = base.match(/^(.*)-(f|m)-(child|teen|young|adult|senior)-(.+)$/u)
  if (match === null) return null
  const [, locale, gender, age, voiceShort] = match
  if (locale === '' || voiceShort === '') return null
  return {
    locale,
    gender: gender === 'f' ? 'female' : 'male',
    age,
    voiceShort,
  }
}

/**
 * 语言匹配：`zh` 匹配 `zh-CN` / `zh-TW` / `zh-CN-liaoning`；带地区的 `zh-CN`
 * 只匹配它自己（想要方言音色用 `--langs=zh` 或 `--all-voices`）。
 */
export function localeMatches(locale, wanted) {
  const left = String(locale).toLowerCase()
  const right = String(wanted).toLowerCase()
  if (left === right) return true
  if (!right.includes('-') && left.split('-')[0] === right) return true
  return false
}

/**
 * 从目录里挑出要抓的音色。
 *
 * 默认每个 locale 每种性别取前 `perGender` 条；**有年龄标注的音色一定保留**
 * （例如 en-US 的 Ana、zh-CN 的云夏），用于覆盖儿童 / 少年 / 青年参考。
 * 多语种音色（`*MultilingualNeural`）默认排除，可用 `includeMultilingual` 打开。
 */
export function pickVoices(catalog, options = {}) {
  const locales = options.locales ?? DEFAULT_LOCALES
  const genders = (options.genders ?? ['female', 'male'])
    .map(normalizeGender)
    .filter((gender) => gender !== undefined)
  const perGender = Math.max(1, Number(options.perGender) || 2)
  const includeMultilingual = options.includeMultilingual === true
  const allVoices = options.allVoices === true

  const groups = new Map()
  for (const raw of catalog) {
    const name = raw.name ?? raw.ShortName
    const locale = raw.language ?? raw.Locale
    const gender = normalizeGender(raw.gender ?? raw.Gender)
    if (typeof name !== 'string' || typeof locale !== 'string' || gender === undefined) continue
    if (!genders.includes(gender)) continue
    if (!locales.some((wanted) => localeMatches(locale, wanted))) continue
    if (!includeMultilingual && /multilingual/i.test(name)) continue

    const voice = { locale, name, gender, ...ageFor(name) }
    const bucket = groups.get(locale) ?? []
    bucket.push(voice)
    groups.set(locale, bucket)
  }

  const result = []
  const seen = new Set()
  for (const voices of groups.values()) {
    let picked
    if (allVoices) {
      picked = [...voices]
    } else {
      picked = []
      for (const gender of ['female', 'male']) {
        if (!genders.includes(gender)) continue
        picked.push(...voices.filter((voice) => voice.gender === gender).slice(0, perGender))
      }
      // 有年龄标注的额外保留，保证 child/teen/young 不会被每性别上限挤掉。
      for (const voice of voices) {
        if (voice.ageHinted && !picked.includes(voice)) picked.push(voice)
      }
    }
    for (const voice of picked) {
      if (seen.has(voice.name)) continue
      seen.add(voice.name)
      result.push(voice)
    }
  }

  return result.sort(compareVoices)
}

const collator = new Intl.Collator('en')

function compareVoices(left, right) {
  return collator.compare(left.locale, right.locale)
    || (GENDERS[left.gender]?.file ?? '').localeCompare(GENDERS[right.gender]?.file ?? '')
    || (AGE_ORDER[left.age] ?? 99) - (AGE_ORDER[right.age] ?? 99)
    || collator.compare(left.name, right.name)
}

const languageNames = new Intl.DisplayNames(['zh-CN'], { type: 'language' })
const regionNames = new Intl.DisplayNames(['zh-CN'], { type: 'region' })

/** `zh-CN` → `中文（中国）`；`zh-CN-liaoning` → `中文（中国） · liaoning`。 */
export function localeLabel(locale) {
  const parts = String(locale).split('-')
  const base = parts[0] ?? locale
  const region = parts.slice(1).find((part) => /^[A-Za-z]{2}$/.test(part))
  let label
  try {
    label = languageNames.of(base) ?? base
  } catch {
    label = base
  }
  if (region !== undefined) {
    let regionLabel = region.toUpperCase()
    try {
      regionLabel = regionNames.of(region.toUpperCase()) ?? regionLabel
    } catch {
      // 保留地区代码。
    }
    label += `（${regionLabel}）`
  }
  const extras = parts.slice(1).filter((part) => part !== region)
  if (extras.length > 0) label += ` · ${extras.join(' ')}`
  return label
}

/** HTML 文本 / 属性转义。 */
export function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

/** 生成 `manifest.csv` 文本。 */
export function manifestCsv(entries) {
  const lines = [MANIFEST_COLUMNS.join(',')]
  for (const entry of entries) {
    lines.push(MANIFEST_COLUMNS.map((key) => csvCell(entry[key])).join(','))
  }
  return `${lines.join('\n')}\n`
}

function csvCell(value) {
  const text = String(value ?? '')
  return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
}

/**
 * 生成 `CATALOG.md`：按 locale 排序的全量音色表。
 *
 * 给人翻查用；AI 选型建议直接读 `manifest.json` / `manifest.csv`（字段更全、好解析）。
 * 样本路径相对 `CATALOG.md` 所在目录。
 */
export function renderCatalogMarkdown(entries, meta = {}) {
  const sorted = [...entries].sort((left, right) =>
    collator.compare(left.locale, right.locale)
    || (GENDERS[left.gender]?.file ?? '').localeCompare(GENDERS[right.gender]?.file ?? '')
    || (AGE_ORDER[left.age] ?? 99) - (AGE_ORDER[right.age] ?? 99)
    || collator.compare(left.voice, right.voice))
  const locales = new Set(sorted.map((entry) => entry.locale))
  const lines = [
    '# Edge TTS 音色目录',
    '',
    `> 共 **${sorted.length}** 条 / **${locales.size}** 个 locale${meta.generatedAt ? ` · 生成于 ${meta.generatedAt}` : ''}`,
    '> 选型、年龄边界、如何接进 `tts_voiceover` / `tts_narration`：见 [VOICE-GUIDE.md](../VOICE-GUIDE.md)。',
    '> 试听页：[index.html](./index.html)。年龄只标注有依据的音色，其余按成人归类。',
    '',
    '| locale | 语言 | 音色 | 性别 | 年龄 | 样本 | 年龄依据 |',
    '| --- | --- | --- | --- | --- | --- | --- |',
  ]
  for (const entry of sorted) {
    const cells = [
      markdownCell(entry.locale),
      markdownCell(localeLabel(entry.locale)),
      markdownCell(entry.voice),
      markdownCell(GENDERS[entry.gender]?.cn ?? entry.gender),
      markdownCell(AGES[entry.age] ?? entry.age),
      `\`${markdownCell(entry.file)}\``,
      markdownCell(entry.ageSource),
    ]
    lines.push(`| ${cells.join(' | ')} |`)
  }
  lines.push('')
  return `${lines.join('\n')}\n`
}

function markdownCell(value) {
  return String(value ?? '')
    .replaceAll('|', '\\|')
    .replaceAll(/\r?\n/g, ' ')
}

/**
 * 生成离线试听页。纯静态、无外部依赖，`file://` 直接打开即可。
 *
 * `meta`：`{ generatedAt, baseUrl, total }`。
 */
export function renderIndexHtml(entries, meta = {}) {
  const byLocale = new Map()
  for (const entry of entries) {
    const bucket = byLocale.get(entry.locale) ?? []
    bucket.push(entry)
    byLocale.set(entry.locale, bucket)
  }
  const ages = [...new Set(entries.map((entry) => entry.age))]
    .sort((left, right) => (AGE_ORDER[left] ?? 99) - (AGE_ORDER[right] ?? 99))
  const locales = [...byLocale.keys()].sort((left, right) => collator.compare(left, right))
  const total = entries.length
  const generatedAt = meta.generatedAt ?? ''
  const baseUrl = meta.baseUrl ?? ''

  const sections = locales.map((locale) => {
    const cards = byLocale.get(locale).map(renderCard).join('\n')
    return `<section class="locale" data-locale="${escapeHtml(locale)}">
  <h2>${escapeHtml(localeLabel(locale))} <span class="badge">${escapeHtml(locale)}</span></h2>
  <div class="grid">
${cards}
  </div>
</section>`
  }).join('\n')

  const ageOptions = ages.map((age) =>
    `<option value="${escapeHtml(age)}">${escapeHtml(AGES[age] ?? age)}</option>`).join('')
  const localeOptions = locales.map((locale) =>
    `<option value="${escapeHtml(locale)}">${escapeHtml(localeLabel(locale))} · ${escapeHtml(locale)}</option>`).join('')

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Edge TTS 音色参考</title>
<style>
:root { color-scheme: light dark; --line: #d8d8d8; --muted: #666; --accent: #2f6feb; }
* { box-sizing: border-box; }
body { margin: 0; padding: 24px; font: 14px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif; }
h1 { margin: 0 0 6px; font-size: 22px; }
h2 { margin: 26px 0 10px; font-size: 16px; }
.meta, .warn { margin: 2px 0; color: var(--muted); font-size: 12px; }
.warn { color: #a05a00; }
.filters { position: sticky; top: 0; z-index: 2; display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin: 18px 0 6px; padding: 10px 0; background: Canvas; border-bottom: 1px solid var(--line); }
.filters input, .filters select, .filters button { font: inherit; padding: 6px 10px; border: 1px solid var(--line); border-radius: 8px; background: Canvas; color: CanvasText; }
.filters input { min-width: 260px; flex: 1 1 260px; }
.filters button { cursor: pointer; }
.filters button:disabled { opacity: .45; cursor: default; }
#count { color: var(--muted); font-size: 12px; margin-left: auto; }
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 12px; }
.card { border: 1px solid var(--line); border-radius: 12px; padding: 12px; }
.card[hidden], .locale[hidden] { display: none; }
.head { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; }
.voice { font-weight: 650; font-size: 15px; }
.tags { display: flex; flex-wrap: wrap; gap: 4px; }
.tag { font-size: 11px; padding: 1px 7px; border: 1px solid var(--line); border-radius: 999px; color: var(--muted); }
.tag.f { color: #b3356b; border-color: #e7b7c9; }
.tag.m { color: #2f6feb; border-color: #b9cdf7; }
code { display: inline-block; margin: 6px 0 8px; padding: 1px 5px; border-radius: 5px; background: color-mix(in srgb, CanvasText 7%, transparent); font-size: 12px; cursor: copy; }
audio { width: 100%; height: 36px; }
.text { margin: 8px 0 0; font-size: 12px; color: var(--muted); }
.sub { margin: 6px 0 0; font-size: 11px; color: var(--muted); }
</style>
</head>
<body>
<header>
  <h1>Edge TTS 音色参考</h1>
  <p class="meta">共 ${total} 条 · 生成于 ${escapeHtml(generatedAt)}${baseUrl === '' ? '' : ` · 服务 ${escapeHtml(baseUrl)}`}</p>
  <p class="warn">合成语音，仅本地试听参考；音色与音频归 Microsoft / Azure 条款约束，请勿再分发。年龄只标注有依据的音色，其余按成人归类（见清单 ageSource）。</p>
</header>
<div class="filters">
  <input id="q" type="search" placeholder="搜索语言 / 音色 / 文本">
  <select id="gender" aria-label="性别"><option value="">全部性别</option><option value="female">女</option><option value="male">男</option></select>
  <select id="age" aria-label="年龄"><option value="">全部年龄</option>${ageOptions}</select>
  <select id="locale" aria-label="语言"><option value="">全部语言</option>${localeOptions}</select>
  <button id="play-all" type="button">试听当前筛选</button>
  <button id="stop" type="button" disabled>停止</button>
  <span id="count"></span>
</div>
<main>
${sections}
</main>
<script>
(function () {
  var q = document.getElementById('q')
  var gender = document.getElementById('gender')
  var age = document.getElementById('age')
  var locale = document.getElementById('locale')
  var count = document.getElementById('count')
  var playAll = document.getElementById('play-all')
  var stop = document.getElementById('stop')
  var cards = Array.prototype.slice.call(document.querySelectorAll('.card'))
  var sections = Array.prototype.slice.call(document.querySelectorAll('.locale'))
  var queue = []
  var current = null

  function stopPlayback() {
    queue = []
    if (current !== null) { current.pause(); current = null }
    stop.disabled = true
  }

  function playNext() {
    var audio = queue.shift()
    if (audio === undefined) { current = null; stop.disabled = true; return }
    current = audio
    audio.currentTime = 0
    audio.play().catch(playNext)
  }

  function apply() {
    var term = q.value.trim().toLowerCase()
    var shown = 0
    cards.forEach(function (card) {
      var ok = (term === '' || card.dataset.search.indexOf(term) !== -1)
        && (gender.value === '' || card.dataset.gender === gender.value)
        && (age.value === '' || card.dataset.age === age.value)
        && (locale.value === '' || card.dataset.locale === locale.value)
      card.hidden = !ok
      if (ok) shown += 1
    })
    sections.forEach(function (section) {
      section.hidden = !Array.prototype.some.call(section.querySelectorAll('.card'), function (card) { return !card.hidden })
    })
    count.textContent = '显示 ' + shown + ' / ' + cards.length
    stopPlayback()
  }

  playAll.addEventListener('click', function () {
    stopPlayback()
    queue = cards.filter(function (card) { return !card.hidden })
      .map(function (card) { return card.querySelector('audio') })
      .filter(function (audio) { return audio !== null })
    stop.disabled = queue.length === 0
    playNext()
  })
  stop.addEventListener('click', stopPlayback)

  Array.prototype.forEach.call(document.querySelectorAll('audio'), function (audio) {
    audio.addEventListener('ended', function () {
      if (current === audio) playNext()
    })
  })
  Array.prototype.forEach.call(document.querySelectorAll('code'), function (code) {
    code.addEventListener('click', function () {
      var text = code.textContent || ''
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).catch(function () {})
      }
      var previous = code.textContent
      code.textContent = '已复制'
      setTimeout(function () { code.textContent = previous }, 800)
    })
  })

  q.addEventListener('input', apply)
  gender.addEventListener('change', apply)
  age.addEventListener('change', apply)
  locale.addEventListener('change', apply)
  apply()
})()
</script>
</body>
</html>
`
}

function renderCard(entry) {
  const genderCn = GENDERS[entry.gender]?.cn ?? entry.gender
  const ageCn = AGES[entry.age] ?? entry.age
  const duration = Number(entry.durationSec) > 0 ? `${Number(entry.durationSec).toFixed(1)}s` : '时长未知'
  const speedLabel = entry.speed === null || entry.speed === undefined
    ? '速度未知'
    : `${Number(entry.speed)}×`
  const search = [
    entry.locale, localeLabel(entry.locale), entry.voice, entry.voiceShort,
    genderCn, ageCn, entry.text,
  ].join(' ').toLowerCase()
  const type = entry.format === 'mp3' ? 'audio/mpeg' : 'audio/wav'
  return `    <article class="card" data-gender="${escapeHtml(entry.gender)}" data-age="${escapeHtml(entry.age)}" data-locale="${escapeHtml(entry.locale)}" data-search="${escapeHtml(search)}">
      <div class="head">
        <span class="voice">${escapeHtml(entry.voiceShort)}</span>
        <span class="tags"><span class="tag ${entry.gender === 'female' ? 'f' : 'm'}">${escapeHtml(genderCn)}</span><span class="tag">${escapeHtml(ageCn)}</span></span>
      </div>
      <code title="点击复制 voice id">${escapeHtml(entry.voice)}</code>
      <audio controls preload="metadata"><source src="${escapeHtml(entry.file)}" type="${type}"></audio>
      <p class="text">${escapeHtml(entry.text)}</p>
      <p class="sub">${escapeHtml(duration)} · ${escapeHtml(speedLabel)} · ${escapeHtml(entry.ageSource ?? '')}</p>
    </article>`
}
