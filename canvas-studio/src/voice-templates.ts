/**
 * 真人授权音色参考库（`docs/voice-templates/`）的发现面。
 *
 * 为什么要有：库里已有一批 CC0 / Apache-2.0 真人样本（语言 × 性别 × 年龄），
 * 是**商业成片唯一合规**的 `refaudio` 音色锚来源；但在 `list_voice_templates` 之前，
 * 模型只能靠猜路径，发现成本高到等于没有。
 *
 * 本模块只做**读**：解析 `manifest.csv`、过滤、拼绝对路径、渲染文本回执。
 * 登记 / 入库仍走 `attach_canvas_asset` → `add_to_library`（不在这里复制文件）。
 *
 * 路径解析基于 `import.meta.url`：源码运行指向 `canvas-studio/docs/voice-templates/`，
 * 打包后指向 `app.asar/node_modules/canvas-studio/docs/voice-templates/`（Electron
 * 的 fs 补丁可读 asar；`attach_canvas_asset` 会再拷进项目资产目录）。
 */
import { existsSync, readFileSync } from 'node:fs'
import { isAbsolute, join, normalize, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

/** 一条真人音色模板（字段与 `manifest.csv` 对齐，缺失值归一为空串 / null）。 */
export interface VoiceTemplateEntry {
  readonly file: string
  readonly lang: string
  readonly gender: 'female' | 'male'
  readonly genderCn: string
  readonly age: string
  readonly ageCn: string
  readonly cvAge: string
  readonly durationSec: number | null
  readonly source: string
  readonly license: string
  readonly sourceId: string
  readonly note: string
  /** 绝对路径（拼好后供 `attach_canvas_asset.path` 直接使用）。 */
  readonly absolutePath: string
  /** 文件此刻是否真实存在（manifest 与磁盘可能漂移）。 */
  readonly available: boolean
}

/** 查询条件；全部可选，缺省 = 不过滤。 */
export interface VoiceTemplateQuery {
  readonly lang?: string
  readonly gender?: string
  readonly age?: string
}

const MANIFEST_FILE = 'manifest.csv'

/** 目录名 → 中文名。manifest 里的 lang 是目录名（zh / zh-CN / zh-TW / yue…）。 */
const LANG_NAMES: Readonly<Record<string, string>> = {
  ar: '阿拉伯语',
  as: '阿萨姆语',
  az: '阿塞拜疆语',
  bn: '孟加拉语',
  ckb: '中库尔德语（索拉尼）',
  de: '德语',
  en: '英语',
  es: '西班牙语',
  fa: '波斯语',
  fr: '法语',
  he: '希伯来语',
  hi: '印地语',
  'hy-AM': '亚美尼亚语',
  id: '印尼语',
  it: '意大利语',
  ja: '日语',
  ka: '格鲁吉亚语',
  kmr: '北库尔德语（库尔曼吉）',
  ko: '韩语',
  ml: '马拉雅拉姆语',
  mr: '马拉地语',
  nl: '荷兰语',
  or: '奥里亚语',
  'pa-IN': '旁遮普语',
  pl: '波兰语',
  ps: '普什图语',
  pt: '葡萄牙语',
  ru: '俄语',
  ta: '泰米尔语',
  te: '泰卢固语',
  th: '泰语',
  tr: '土耳其语',
  ur: '乌尔都语',
  vi: '越南语',
  yue: '粤语',
  zh: '中文（AISHELL-3）',
  'zh-CN': '中文（大陆）',
  'zh-TW': '中文（台湾）',
}

const GENDER_ALIASES: Readonly<Record<string, 'female' | 'male'>> = {
  female: 'female', f: 'female', woman: 'female', 女: 'female', 女性: 'female', 女声: 'female',
  male: 'male', m: 'male', man: 'male', 男: 'male', 男性: 'male', 男声: 'male',
}

const AGE_ALIASES: Readonly<Record<string, string>> = {
  child: 'child', kid: 'child', 儿童: 'child', 童声: 'child',
  teen: 'teen', teenager: 'teen', 少年: 'teen',
  young: 'young', 青年: 'young',
  mid: 'mid', middle: 'mid', 中年: 'mid',
  senior: 'senior', 中老年: 'senior',
  elder: 'elder', elderly: 'elder', old: 'elder', 老年: 'elder',
}

/** 音色模板目录（绝对路径）。 */
export function voiceTemplatesDir(): string {
  return fileURLToPath(new URL('../docs/voice-templates/', import.meta.url))
}

/**
 * RFC 4180-lite CSV 解析：支持引号包裹、字段内逗号 / 换行、`""` 转义、CRLF、BOM。
 * 只服务于本仓库自产的 manifest，不追求完整 CSV 方言。
 */
export function parseVoiceTemplateCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  const source = text.replace(/^\uFEFF/u, '')
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index]
    if (quoted) {
      if (char === '"') {
        if (source[index + 1] === '"') {
          field += '"'
          index += 1
        } else {
          quoted = false
        }
      } else {
        field += char ?? ''
      }
      continue
    }
    if (char === '"') {
      quoted = true
      continue
    }
    if (char === ',') {
      row.push(field)
      field = ''
      continue
    }
    if (char === '\n') {
      row.push(field)
      rows.push(row)
      row = []
      field = ''
      continue
    }
    if (char === '\r') continue
    field += char ?? ''
  }
  if (field !== '' || row.length > 0) {
    row.push(field)
    rows.push(row)
  }
  return rows
}

/**
 * 把 manifest 里的相对文件路径安全地拼到模板目录下。
 * 绝对路径 / `..` 越界一律返回 undefined（manifest 是仓库内文件，也不放松）。
 */
export function resolveVoiceTemplatePath(dir: string, file: string): string | undefined {
  const normalized = normalize(file).replaceAll('\\', '/')
  if (normalized === '' || normalized === '.' || isAbsolute(normalized)) return undefined
  if (normalized === '..' || normalized.startsWith('../')) return undefined
  const full = join(dir, normalized)
  const rel = relative(dir, full)
  if (rel === '' || rel === '..' || rel.startsWith('../') || isAbsolute(rel)) return undefined
  return full
}

/** 解析 manifest 文本（纯函数；目录只用于拼绝对路径）。 */
export function parseVoiceTemplateManifest(csv: string, dir: string): VoiceTemplateEntry[] {
  const rows = parseVoiceTemplateCsv(csv)
  const header = rows.shift()
  if (header === undefined) return []
  const column = new Map<string, number>()
  header.forEach((name, index) => column.set(name.trim(), index))
  const cell = (row: readonly string[], key: string): string => {
    const index = column.get(key)
    return index === undefined ? '' : (row[index] ?? '').trim()
  }
  const entries: VoiceTemplateEntry[] = []
  for (const row of rows) {
    const file = cell(row, 'file')
    if (file === '') continue
    const absolutePath = resolveVoiceTemplatePath(dir, file)
    if (absolutePath === undefined) continue
    const gender = GENDER_ALIASES[cell(row, 'gender').toLowerCase()] ?? 'female'
    // 空单元格不能走 Number('')（会得到 0），否则「缺时长」会被显示成 0.00s。
    const durationText = cell(row, 'durationSec')
    const duration = durationText === '' ? Number.NaN : Number(durationText)
    entries.push({
      file,
      lang: cell(row, 'lang'),
      gender,
      genderCn: cell(row, 'genderCn') || (gender === 'female' ? '女' : '男'),
      age: cell(row, 'age'),
      ageCn: cell(row, 'ageCn'),
      cvAge: cell(row, 'cvAge'),
      durationSec: Number.isFinite(duration) ? duration : null,
      source: cell(row, 'source'),
      license: cell(row, 'license'),
      sourceId: cell(row, 'sourceId'),
      note: cell(row, 'note'),
      absolutePath,
      available: existsSync(absolutePath),
    })
  }
  return entries
}

/** 读 manifest；目录不存在或没有 manifest 时返回 null（调用方给可执行指引）。 */
export function readVoiceTemplateManifest(dir = voiceTemplatesDir()): VoiceTemplateEntry[] | null {
  const manifest = join(dir, MANIFEST_FILE)
  if (!existsSync(manifest)) return null
  return parseVoiceTemplateManifest(readFileSync(manifest, 'utf8'), dir)
}

function matchesLang(entryLang: string, query: string): boolean {
  const wanted = query.trim().toLowerCase()
  if (wanted === '') return true
  const actual = entryLang.toLowerCase()
  // `zh` 命中 zh / zh-CN / zh-TW；`zh-cn` 只命中 zh-CN。
  return actual === wanted || actual.startsWith(`${wanted}-`)
}

/** 过滤（纯函数）。lang 大小写不敏感且支持前缀；gender / age 接受中英文别名。 */
export function filterVoiceTemplates(
  entries: readonly VoiceTemplateEntry[],
  query: VoiceTemplateQuery = {},
): VoiceTemplateEntry[] {
  const genderQuery = query.gender?.trim().toLowerCase() ?? ''
  const ageQuery = query.age?.trim().toLowerCase() ?? ''
  const gender = genderQuery === '' ? undefined : GENDER_ALIASES[genderQuery]
  const age = ageQuery === '' ? undefined : AGE_ALIASES[ageQuery]
  // 非法过滤值不能当「不过滤」：否则回执会返回与用户筛选无关的全量清单，模型会误以为筛选生效。
  if (genderQuery !== '' && gender === undefined) return []
  if (ageQuery !== '' && age === undefined) return []
  return entries.filter((entry) => (
    (query.lang === undefined || matchesLang(entry.lang, query.lang))
    && (gender === undefined || entry.gender === gender)
    && (age === undefined || entry.age === age)
  ))
}

function langLabel(lang: string): string {
  const name = LANG_NAMES[lang]
  return name === undefined ? lang : `${name}（${lang}）`
}

function formatQuery(query: VoiceTemplateQuery): string {
  const parts = [
    query.lang === undefined ? '' : `lang=${query.lang}`,
    query.gender === undefined ? '' : `gender=${query.gender}`,
    query.age === undefined ? '' : `age=${query.age}`,
  ].filter((part) => part !== '')
  return parts.length === 0 ? '无（全量）' : parts.join(' · ')
}

/** 渲染工具回执（人可读，AI 可直接照抄下一步参数）。 */
export function renderVoiceTemplateList(
  entries: readonly VoiceTemplateEntry[],
  query: VoiceTemplateQuery,
  dir: string,
): string {
  const languages = [...new Set(entries.map((entry) => entry.lang))].sort()
  const missing = entries.filter((entry) => !entry.available).length
  const lines: string[] = [
    `真人音色模板 ${String(entries.length)} 条 · ${String(languages.length)} 种语言 · 目录 ${dir}`,
    `筛选：${formatQuery(query)}`,
    '许可：Common Voice 22.0（CC0-1.0）/ AISHELL-3（Apache-2.0）——可作商业成片的 refaudio 音色锚。',
    '',
    '文件 | 语言 | 性别 | 年龄 | 时长 | 来源',
    ...entries.map((entry) => [
      entry.file,
      langLabel(entry.lang),
      entry.genderCn,
      entry.ageCn === '' ? entry.age : `${entry.ageCn}（${entry.age}）`,
      entry.durationSec === null ? '?' : `${entry.durationSec.toFixed(2)}s`,
      entry.source,
      entry.available ? '' : '⚠️ 文件缺失',
    ].filter((cell) => cell !== '').join(' | ')),
    '',
    `绝对路径 = 目录 + 文件，例如：${entries[0]?.absolutePath ?? join(dir, '<lang>/<file>.wav')}`,
    '',
    '下一步（商业成片推荐路径）：',
    '1. attach_canvas_asset({ path: "<上面的绝对路径>", kind: "audio", title: "音色锚 · <角色>" })',
    '2. add_to_library({ nodeId: "<返回的节点 id>", category: "voice", name: "音色锚 · <角色>" })',
    '3. tts_voiceover / tts_narration 传 refaudio: "lib:<返回的资产 id>"；多段全片共用同一个 refaudio + 逐字相同的 instructPrompt。',
    '边界：这些是真人录音样本，不是运行时 voiceId；`docs/voice-refs/edge-tts` 的微软合成音只供试听 / 反推，商业成片不要用。',
  ]
  if (missing > 0) {
    lines.push(`⚠️ ${String(missing)} 条 manifest 记录在磁盘上找不到文件：开发环境可在仓库根目录运行 node scripts/fetch-voice-templates.mjs 补齐；安装版请重装应用。`)
  }
  return lines.join('\n')
}

/** 模板库缺失时的可执行回执。 */
export function renderVoiceTemplatesUnavailable(dir: string): string {
  return [
    `未找到真人音色模板清单：${join(dir, MANIFEST_FILE)}`,
    '这个目录应随安装包提供；缺失说明安装不完整，请重装应用。',
    '开发环境可在仓库根目录运行 `node scripts/fetch-voice-templates.mjs` 补齐（Common Voice 22.0 / AISHELL-3，CC0 / Apache-2.0）。',
    '临时替代：用 `instructPrompt` 七维描述音色；要试听参考可查 `docs/voice-refs/VOICE-GUIDE.md`（Edge 样本仅供试听，商业成片不要用）。',
  ].join('\n')
}
