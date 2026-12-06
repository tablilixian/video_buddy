#!/usr/bin/env node
/**
 * seed-voice-library.mjs — 把 `docs/voice-templates/` 的真人音色模板灌进 Canvas Studio 资产库。
 *
 * 为什么需要：资产库里可能躺着一批早期「克隆测试」音色（`TEST-*`），而真正
 * 可商用的真人样本（Common Voice 22.0 / AISHELL-3，CC0 / Apache-2.0）在
 * `docs/voice-templates/` 里只有 manifest + wav，没有库条目。本脚本把两边对齐：
 * 拷媒体进 `library/<id>/m_0.wav`、写 `assets-library.json`、给待替换的旧条目
 * 打墓碑（`deleted`），让 `AssetLibrary.commit` 的「磁盘 ∪ 内存 − 墓碑」合流
 * 规则自动生效。
 *
 * 用法：
 *   node scripts/seed-voice-library.mjs --library ~/Desktop/job/VideoOut/new4 --dry-run
 *   node scripts/seed-voice-library.mjs --library ~/Desktop/job/VideoOut/new4
 *
 * 参数：
 *   --library <dir>        资产库根目录（含 assets-library.json / library/）。缺省
 *                          `$DSH_HOME/canvas-studio` 或 `~/.dsh/canvas-studio`。
 *   --source <dir>         模板目录（含 manifest.csv）。缺省仓库内 docs/voice-templates。
 *   --replace-prefix <s>   名字以此开头的 voice 条目会被移除并打墓碑；缺省 `TEST-`。
 *                          传空串 = 不替换任何旧条目。
 *   --keep-old            同 --replace-prefix ''。
 *   --dry-run              只算不写（不拷文件、不改 JSON）。
 *   --json                 输出机器可读摘要。
 *
 * 安全：默认先备份 JSON 到 `<library>/backups/`；被移除条目的媒体目录**移动**到
 * 备份目录，不直接删除。写 JSON 用临时文件 + rename（原子）。
 *
 * 运行前提：app 最好先退出（运行中也能写：新条目会随下次 commit 从磁盘合流进来，
 * 墓碑会挡住旧条目复活；但 UI 内存缓存要等一次写盘或重启才刷新）。
 */
import { createHash, randomUUID } from 'node:crypto'
import { copyFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const DEFAULT_SOURCE = join(ROOT, 'canvas-studio', 'docs', 'voice-templates')
const DEFAULT_LIBRARY = process.env.DSH_HOME
  ? join(process.env.DSH_HOME, 'canvas-studio')
  : join(homedir(), '.dsh', 'canvas-studio')

const LANG_NAMES = {
  ar: '阿拉伯语', as: '阿萨姆语', az: '阿塞拜疆语', bn: '孟加拉语',
  ckb: '中库尔德语（索拉尼）', de: '德语', en: '英语', es: '西班牙语',
  fa: '波斯语', fr: '法语', he: '希伯来语', hi: '印地语', 'hy-AM': '亚美尼亚语',
  id: '印尼语', it: '意大利语', ja: '日语', ka: '格鲁吉亚语',
  kmr: '北库尔德语（库尔曼吉）', ko: '韩语', ml: '马拉雅拉姆语', mr: '马拉地语',
  nl: '荷兰语', or: '奥里亚语', 'pa-IN': '旁遮普语', pl: '波兰语', ps: '普什图语',
  pt: '葡萄牙语', ru: '俄语', ta: '泰米尔语', te: '泰卢固语', th: '泰语',
  tr: '土耳其语', ur: '乌尔都语', vi: '越南语', yue: '粤语',
  zh: '中文（AISHELL-3）', 'zh-CN': '中文（大陆）', 'zh-TW': '中文（台湾）',
}

function parseArgs(argv) {
  const options = {
    library: DEFAULT_LIBRARY,
    source: DEFAULT_SOURCE,
    replacePrefix: 'TEST-',
    dryRun: false,
    json: false,
  }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    const next = () => {
      const value = argv[index + 1]
      if (value === undefined) throw new Error(`${arg} 需要一个值`)
      index += 1
      return value
    }
    if (arg === '--library') options.library = next()
    else if (arg === '--source') options.source = next()
    else if (arg === '--replace-prefix') options.replacePrefix = next()
    else if (arg === '--keep-old') options.replacePrefix = ''
    else if (arg === '--dry-run') options.dryRun = true
    else if (arg === '--json') options.json = true
    else if (arg === '--help' || arg === '-h') {
      console.log('node scripts/seed-voice-library.mjs [--library <dir>] [--source <dir>] [--replace-prefix <s>|--keep-old] [--dry-run] [--json]')
      process.exit(0)
    } else {
      throw new Error(`未知参数：${arg}`)
    }
  }
  return options
}

/** RFC 4180-lite：与 src/voice-templates.ts 同口径，足够读本仓自产 manifest。 */
function parseCsv(text) {
  const rows = []
  let row = []
  let field = ''
  let quoted = false
  const source = text.replace(/^\uFEFF/u, '')
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index]
    if (quoted) {
      if (char === '"') {
        if (source[index + 1] === '"') { field += '"'; index += 1 } else quoted = false
      } else field += char
      continue
    }
    if (char === '"') { quoted = true; continue }
    if (char === ',') { row.push(field); field = ''; continue }
    if (char === '\n') { row.push(field); rows.push(row); row = []; field = ''; continue }
    if (char === '\r') continue
    field += char
  }
  if (field !== '' || row.length > 0) { row.push(field); rows.push(row) }
  return rows
}

function readManifest(sourceDir) {
  const manifest = join(sourceDir, 'manifest.csv')
  if (!existsSync(manifest)) throw new Error(`找不到 manifest：${manifest}`)
  const rows = parseCsv(readFileSync(manifest, 'utf8'))
  const header = rows.shift()
  if (header === undefined) return []
  const column = new Map(header.map((name, index) => [name.trim(), index]))
  const cell = (row, key) => {
    const index = column.get(key)
    return index === undefined ? '' : (row[index] ?? '').trim()
  }
  const entries = []
  for (const row of rows) {
    const file = cell(row, 'file')
    if (file === '') continue
    const absolute = join(sourceDir, file)
    if (!existsSync(absolute)) continue
    const duration = Number(cell(row, 'durationSec'))
    entries.push({
      file,
      absolute,
      lang: cell(row, 'lang'),
      gender: cell(row, 'gender') === 'male' ? 'male' : 'female',
      genderCn: cell(row, 'genderCn') || (cell(row, 'gender') === 'male' ? '男' : '女'),
      age: cell(row, 'age'),
      ageCn: cell(row, 'ageCn'),
      durationSec: Number.isFinite(duration) ? duration : null,
      source: cell(row, 'source'),
      license: cell(row, 'license'),
      sourceId: cell(row, 'sourceId'),
    })
  }
  return entries
}

function stemOf(file) {
  return basename(file).replace(/\.[^.]+$/u, '')
}

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex')
}

function nameOf(entry) {
  return `音色模板 · ${stemOf(entry.file)}`
}

function describe(entry) {
  const langName = LANG_NAMES[entry.lang] ?? entry.lang
  const duration = entry.durationSec === null ? '' : ` · ${entry.durationSec.toFixed(2)}s`
  return `${langName} · ${entry.genderCn} · ${entry.ageCn}${duration} · ${entry.source} / ${entry.license} · ${entry.file}`
}

function aliasesOf(entry) {
  const langName = LANG_NAMES[entry.lang] ?? entry.lang
  return [stemOf(entry.file), langName, entry.genderCn, entry.ageCn, '真人音色']
}

function tagsOf(entry) {
  return ['真人音色', entry.lang, entry.gender, entry.age, entry.license]
}

function timestamp() {
  const now = new Date()
  const pad = (value) => String(value).padStart(2, '0')
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  const libraryRoot = resolve(options.library)
  const sourceDir = resolve(options.source)
  const documentPath = join(libraryRoot, 'assets-library.json')
  if (!existsSync(documentPath)) throw new Error(`找不到资产库索引：${documentPath}`)
  const document = JSON.parse(await readFile(documentPath, 'utf8'))
  const assets = Array.isArray(document.assets) ? document.assets : []
  const templates = readManifest(sourceDir)
  if (templates.length === 0) throw new Error(`模板清单为空：${join(sourceDir, 'manifest.csv')}`)

  const curatedNames = new Set(templates.map(nameOf))
  const removed = options.replacePrefix === ''
    ? []
    : assets.filter((asset) => asset.category === 'voice'
      && asset.name.toLowerCase().startsWith(options.replacePrefix.toLowerCase())
      && !curatedNames.has(asset.name))
  const removedIds = new Set(removed.map((asset) => asset.id))
  const existing = new Map(assets.filter((asset) => asset.category === 'voice').map((asset) => [asset.name, asset]))

  const stamp = timestamp()
  const backupDir = join(libraryRoot, 'backups')
  const plan = {
    libraryRoot,
    sourceDir,
    documentPath,
    templates: templates.length,
    removedCount: removed.length,
    removedIds: [...removedIds],
    created: [],
    updated: [],
    unchanged: [],
    backupDocument: join(backupDir, `assets-library-${stamp}.json`),
    backupMedia: join(backupDir, `removed-${stamp}`),
  }

  for (const template of templates) {
    const name = nameOf(template)
    const current = existing.get(name)
    if (current !== undefined) {
      plan.updated.push(name)
    } else {
      plan.created.push(name)
    }
  }

  if (options.dryRun) {
    printSummary(plan, options, true)
    return
  }

  await mkdir(backupDir, { recursive: true, mode: 0o700 })
  await copyFile(documentPath, plan.backupDocument)
  await mkdir(plan.backupMedia, { recursive: true, mode: 0o700 })

  // 先移走旧媒体（目录 rename，不删字节），再写新条目。
  for (const asset of removed) {
    const from = join(libraryRoot, 'library', asset.id)
    if (!existsSync(from)) continue
    await rename(from, join(plan.backupMedia, asset.id))
  }

  const now = Date.now()
  const nextAssets = assets.filter((asset) => !removedIds.has(asset.id))
  for (const template of templates) {
    const name = nameOf(template)
    const current = nextAssets.find((asset) => asset.category === 'voice' && asset.name === name)
    const bytes = await readFile(template.absolute)
    const contentHash = sha256(bytes)
    if (current === undefined) {
      const id = randomUUID()
      const dir = join(libraryRoot, 'library', id)
      await mkdir(dir, { recursive: true, mode: 0o700 })
      await writeFile(join(dir, 'm_0.wav'), bytes, { mode: 0o600 })
      nextAssets.push({
        id,
        schema: 1,
        category: 'voice',
        name,
        aliases: aliasesOf(template),
        description: describe(template),
        tags: tagsOf(template),
        media: [{ file: 'm_0.wav', kind: 'audio', contentHash }],
        anchors: [],
        lockedPrompt: '',
        usage: [],
        createdAt: now,
        updatedAt: now,
      })
      continue
    }
    // 已存在（重复运行）：只补 / 更新元数据与媒体，不换 id（项目里的 lib:<id> 不会断）。
    const dir = join(libraryRoot, 'library', current.id)
    await mkdir(dir, { recursive: true, mode: 0o700 })
    const mediaFile = join(dir, 'm_0.wav')
    // 同名条目可能是上一次导入的旧字节：先比哈希，避免元数据指向新样本、磁盘还是旧音频。
    const currentBytes = existsSync(mediaFile) ? await readFile(mediaFile) : null
    if (currentBytes === null || sha256(currentBytes) !== contentHash) {
      await writeFile(mediaFile, bytes, { mode: 0o600 })
    }
    Object.assign(current, {
      aliases: aliasesOf(template),
      description: describe(template),
      tags: tagsOf(template),
      media: [{ file: 'm_0.wav', kind: 'audio', contentHash }],
      updatedAt: now,
    })
  }

  const deleted = new Set([...(Array.isArray(document.deleted) ? document.deleted : []), ...removedIds])
  const nextDocument = {
    version: typeof document.version === 'number' ? document.version : 1,
    assets: nextAssets,
    ...(deleted.size > 0 ? { deleted: [...deleted] } : {}),
  }
  const temp = `${documentPath}.tmp-${String(process.pid)}`
  await writeFile(temp, `${JSON.stringify(nextDocument, null, 2)}\n`, { mode: 0o600 })
  await rename(temp, documentPath)

  printSummary(plan, options, false)
}

function printSummary(plan, options, dryRun) {
  const lines = [
    `资产库：${plan.libraryRoot}`,
    `模板目录：${plan.sourceDir}`,
    `模板：${String(plan.templates)} 条`,
    `新增：${String(plan.created.length)} 条`,
    `更新：${String(plan.updated.length)} 条`,
    `移除：${String(plan.removedCount)} 条${options.replacePrefix === '' ? '（--keep-old）' : `（前缀 ${options.replacePrefix}）`}`,
    `备份 JSON：${plan.backupDocument}`,
    `备份媒体：${plan.backupMedia}`,
    dryRun ? 'dry-run：未写盘' : '✅ 已写盘。运行中的 app 需重启（或等一次资产库写盘）才能刷新列表。',
  ]
  if (options.json) {
    console.log(JSON.stringify({ ...plan, dryRun, lines }, null, 2))
    return
  }
  console.log(lines.join('\n'))
  if (plan.removedCount > 0 && plan.removedCount <= 10) {
    console.log(`移除条目：${plan.removedIds.join(', ')}`)
  }
}

main().catch((error) => {
  console.error(`seed-voice-library: ${error instanceof Error ? error.message : String(error)}`)
  process.exit(1)
})
