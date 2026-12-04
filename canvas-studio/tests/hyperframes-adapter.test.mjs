/**
 * CV-500 · B5-2/B5-3：适配器 skill 的六块与「命令面全覆盖」。
 *
 * ## 为什么必须有一道「对着 vendor 实际内容」的判据
 *
 * 适配器的核心承诺是「上游那套 CLI 在本仓不存在，能对上的只有 4 个，其余一律不可执行」。
 * 这句承诺最容易烂的方式不是写错，而是**上游加了新命令而本表没跟** —— 那时模型照着
 * 上游某一册写出 `hyperframes <新命令>`，适配器里查不到、也没说不行，于是它会试。
 *
 * 所以第三条测试不写魔法数字，而是**从 vendor 全树重新抽一遍命令**，要求每个命令都能在
 * 适配器里找到位置（映射表或不可执行清单）。抽取规则与 12-03 文档的口径一致，但**以实测
 * 为准**：文档写 56 种，实测 55 个动作（另有两个句子片段不是命令）。
 *
 * 其余五条钉的是「六块内容真的在」：12 条硬契约 / 路由表 / 命令映射 / 遥测禁止 / 审批交回
 * / 调研预算。删一句话就红，不是「源码里有个词」式守卫。
 */
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const ADAPTER_DIR = join(ROOT, 'skills', 'hyperframes-mechanics')
const SKILL_MD = join(ADAPTER_DIR, 'SKILL.md')
const VENDOR = join(ADAPTER_DIR, 'vendor', 'hyperframes')

const text = readFileSync(SKILL_MD, 'utf8')

/** 已经被映射到本仓工具的 4 个动作（其余一律不可执行）。 */
const MAPPED = ['check', 'render', 'timeline', 'snapshot']

/** 抽取时剔除的非命令词：`hyperframes with …` / `hyperframes skill …` 是句子片段。 */
const NOT_COMMANDS = new Set(['with', 'skill'])

/** 从任意文本里抽 `hyperframes <动作>`（含 `npx` / `@heygen/` 前缀形态）。 */
function extractCommands(source) {
  const found = new Set()
  for (const m of source.matchAll(/(?:npx[ \t]+)?(?:@heygen\/)?hyperframes[ \t]+([a-z][a-z-]+)/gu)) {
    if (!NOT_COMMANDS.has(m[1])) found.add(m[1])
  }
  return found
}

/** vendor 全树的命令面（实测）。 */
function vendorCommands() {
  const found = new Set()
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name)
      if (entry.isDirectory()) { walk(full); continue }
      if (!entry.name.endsWith('.md')) continue
      for (const cmd of extractCommands(readFileSync(full, 'utf8'))) found.add(cmd)
    }
  }
  walk(VENDOR)
  return found
}

/** 适配器里的「可执行映射 + 不可执行清单」两处出现的动作词（去掉反引号后按词边界找）。 */
function declaredCommands(source) {
  const plain = source.replaceAll('`', ' ')
  const found = new Set()
  for (const cmd of vendorCommands()) {
    if (new RegExp(`(?<![a-z-])${cmd}(?![a-z-])`, 'u').test(plain)) found.add(cmd)
  }
  return found
}

test('B5-2 六块齐在：契约 / 路由 / 命令映射 / 遥测禁止 / 审批交回 / 调研预算', () => {
  const sections = [
    ['## 1. 十二条硬契约', /一条硬契约|12 条|十二条/u],
    ['## 2. What-to-read 路由表', /路由表/u],
    ['## 3. 上游 CLI → 本仓工具', /不可执行/u],
    ['## 4. 遥测、反馈、违规上报：一律不执行', /一律不执行/u],
    ['## 5. 审批语义交回总纲', /审批/u],
    ['## 6. 调研预算（硬上限）', /调研预算|预算/u],
  ]
  for (const [heading, mustMatch] of sections) {
    assert.ok(text.includes(heading), `适配器缺小节：${heading}`)
    assert.match(text, mustMatch, `小节「${heading}」正文没有实质内容`)
  }
})

test('B5-2 硬契约是 12 条编号表，不是 12 句话散在正文里', () => {
  const start = text.indexOf('## 1. 十二条硬契约')
  const end = text.indexOf('## 2.')
  assert.ok(start >= 0 && end > start)
  const rows = text.slice(start, end).split('\n').filter(line => /^\|\s*\d+\s*\|/u.test(line))
  assert.equal(rows.length, 12, `硬契约表有 ${String(rows.length)} 行，应为 12 行`)
  rows.forEach((row, index) => {
    assert.match(row, new RegExp(`^\\|\\s*${String(index + 1)}\\s*\\|`, 'u'), '硬契约编号必须连续')
    // 每行都要有「为什么」那一列的内容，不能只写做法。
    const cells = row.split('|').map(cell => cell.trim()).filter(cell => cell !== '')
    assert.equal(cells.length, 3, `第 ${String(index + 1)} 条缺「为什么」列`)
    assert.ok(cells[2].length > 8, `第 ${String(index + 1)} 条的「为什么」太短（等于没写）`)
  })
})

test('B5-2 路由表覆盖 9 个 skill，且每条路径真实存在', () => {
  const paths = [...text.matchAll(/`(vendor\/hyperframes\/([a-z-]+)\/SKILL\.md)`/gu)].map(m => ({ path: m[1], name: m[2] }))
  const names = new Set(paths.map(p => p.name))
  const onDisk = readdirSync(VENDOR, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name)
  assert.equal(onDisk.length, 9, 'vendor 里应正好 9 个 skill 目录')
  for (const name of onDisk) {
    assert.ok(names.has(name), `路由表没提 ${name} —— 9 册里有一册没法被读到`)
  }
  for (const { path } of paths) {
    assert.ok(existsSync(join(ADAPTER_DIR, path)), `路由表指向不存在的文件：${path}`)
  }
})

test('B5-3 命令面全覆盖：vendor 里出现的每个动作都在适配器里有位置', () => {
  const vendor = vendorCommands()
  // 防抽取规则失配导致本测试空转。
  assert.ok(vendor.size >= 50, `只从 vendor 抽到 ${String(vendor.size)} 个动作，正则可能失配`)
  for (const mapped of MAPPED) assert.ok(vendor.has(mapped), `映射表里的 ${mapped} 在 vendor 里根本没出现`)

  const declared = declaredCommands(text)
  const missing = [...vendor].filter(cmd => !declared.has(cmd)).sort()
  assert.deepEqual(
    missing,
    [],
    `以下上游动作既没被映射、也没进「不可执行」清单 —— 模型会照上游文档去试：\n${missing.join(', ')}`,
  )

  // 4 条映射必须在映射表里（`| \`hyperframes check\`` 那一列的形态）。
  const start = text.indexOf('## 3. 上游 CLI → 本仓工具')
  const end = text.indexOf('### 3.1')
  const table = text.slice(start, end)
  for (const mapped of MAPPED) {
    assert.ok(table.includes(`hyperframes ${mapped}`), `映射表缺 ${mapped}`)
  }
  // 账要写出来：55 = 4 映射 + 51 不可执行。
  assert.match(text, /55 个动作/u, '适配器必须写出实测动作总数（对账用）')
  assert.equal(vendor.size, 55, `vendor 动作数从 55 变成 ${String(vendor.size)} —— 上游内容变了，适配器要跟着改`)
})

test('B5-3 遥测/反馈/上报：明确不执行，且点名这些通道', () => {
  const section = text.slice(text.indexOf('## 4.'), text.indexOf('## 5.'))
  for (const channel of ['events', 'telemetry', 'feedback']) {
    assert.ok(section.includes(channel), `遥测小节没点名 ${channel}`)
  }
  assert.match(section, /不执行/u)
  assert.match(section, /不外发|无权决定|第三方/u, '必须给出「为什么不发」的理由，不是一句禁令')
})

test('B5-3 审批交回总纲：点名现行审批门，不自行发明审批语义', () => {
  const section = text.slice(text.indexOf('## 5.'), text.indexOf('## 6.'))
  assert.match(section, /canvas-studio-creation/u, '审批语义须交回总纲')
  assert.ok(section.includes('submit_keyframes_for_approval'), '要点名唯一保留的关键帧门')
  assert.match(section, /分镜门已随 REQ-022 下线/u)
})

test('B5-2 调研预算：三个上限都写成了数字', () => {
  const section = text.slice(text.indexOf('## 6.'))
  assert.match(section, /2 册/u, '缺「最多读几册」')
  assert.match(section, /4 个/u, '缺「最多读几个文件」')
  assert.match(section, /6 分钟/u, '缺「多久必须转工具」')
  assert.match(section, /禁止行为|通读整树/u)
})

test('B5-2 适配器不裸写上游下划线式工具名（会污染工具引用门禁）', () => {
  const tokens = [...text.matchAll(/(?<![A-Za-z0-9_./-])([a-z][a-z0-9]*(?:_[a-z0-9]+)+)(?![A-Za-z0-9_-])/gu)]
    .map(m => m[1])
  // 只允许本仓真实注册的工具名（逐个列在这里，删不掉就会暴露）。
  const ALLOWED = new Set([
    'web_write_shot_html', 'web_render_shot', 'web_render_timeline', 'web_preview_open',
    'compose_video', 'tts_narration', 'analyze_beats', 'image_matting', 'qc_shot',
    'list_templates', 'read_image', 'submit_keyframes_for_approval',
  ])
  const offenders = tokens.filter(t => !ALLOWED.has(t))
  assert.deepEqual(offenders, [], `适配器里出现未登记的下划线词：${offenders.join(', ')}`)
})

test('B5-2 platform.yaml / meta.yaml：只注册 1 条，永久隐藏，署名不混平台字段', () => {
  const platform = readFileSync(join(ADAPTER_DIR, 'platform.yaml'), 'utf8')
  assert.match(platform, /^name: "hyperframes-mechanics"$/mu)
  assert.match(platform, /^hidden: true$/mu, '机制手册必须永久隐藏（它不是体裁入口）')
  assert.doesNotMatch(platform, /^stage:/mu, '无 stage + hidden 才是「技术类永久隐藏」（CV-118）')
  assert.match(platform, /^role: "knowledge"$/mu)
  assert.match(platform, /^slot: "general"$/mu)

  const meta = readFileSync(join(ADAPTER_DIR, 'meta.yaml'), 'utf8')
  assert.match(meta, /Apache-2\.0/u)
  assert.match(meta, /740b389/u)
  // 平台展示字段一个字节都不许进 meta.yaml（tests/skill-platform-meta.test.mjs 同款红线）。
  for (const forbidden of [/^title:/mu, /^category:/mu, /^icon:/mu, /^hue:/mu, /^featured:/mu, /^hidden:/mu]) {
    assert.doesNotMatch(meta, forbidden, `meta.yaml 混进了平台展示字段：${String(forbidden)}`)
  }
})
