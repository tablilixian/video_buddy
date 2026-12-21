/**
 * 模板选型 CLI（`list-web-templates.mjs`）的门禁。
 *
 * ## 为什么要有这道门
 *
 * 选型表是人读的，但「整片配额」是算出来的：真机 2026-12-21 的 4 镜 30s 片每镜都从选型表里
 * 挑了一个最像的，结果 4 镜 4 模板、巨字横穿母题重复 3 镜。CLI 的存在意义是**把位置与强度
 * 作为选型时的过滤条件**（而不是选完再想），并在选完时把配额提醒顶在眼前。
 *
 * 判什么：
 * 1. 按位置/强度/家族/关键词筛候选（「钩子 + 强」→ c02；「中段」→ c06 / c07）；
 * 2. 条件互斥时给「放宽参考」，而不是只回一句「没匹配」；
 * 3. 每次输出都带整片配额提醒（≤2 种模板 / 相邻不同模板 / 母题 ≤2 次且不连用…）；
 * 4. CLI 在 `skills/` 下（创作会话禁读源码守卫放行）。
 *
 * 运行：node --test tests/code-video-list-templates.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  loadCatalog,
  filterTemplates,
  positionText,
  formatReminders,
  partialMatches,
  QUOTA_REMINDERS,
} from '../skills/canvas-studio-creation/tools/list-web-templates.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const PACKAGE_ROOT = resolve(HERE, '..')

const names = (entries) => entries.map((entry) => entry.name)

test('选型 CLI：按位置 + 强度筛，「钩子 强」命中 c02，「中段」命中 c06 / c07 与通用版式模板', async () => {
  const { catalog } = await loadCatalog()
  const hookStrong = filterTemplates(catalog, { position: ['hook'], strength: ['强'] })
  assert.deepEqual(names(hookStrong), ['admuse-1502-6d70-c02'], '钩子 + 强 应只命中 c02')

  const mid = names(filterTemplates(catalog, { position: ['mid'] }))
  assert.ok(mid.includes('admuse-1502-6d70-c06'), '中段应命中 c06')
  assert.ok(mid.includes('admuse-1502-6d70-c07'), '中段应命中 c07')
  // 通用版式模板（图表 / 时间线 / 分屏 / 步骤 / 终端 / 图文）都是中段镜的正解
  for (const name of ['rewritten-chart-bar', 'rewritten-timeline', 'rewritten-split-compare',
    'rewritten-steps', 'rewritten-terminal', 'rewritten-image-caption']) {
    assert.ok(mid.includes(name), `中段应命中 ${name}`)
  }

  const outro = names(filterTemplates(catalog, { position: ['outro'] }))
  for (const name of ['admuse-1502-6d70-c02', 'admuse-1502-6d70-c07', 'admuse-1502-6d70-c08', 'admuse-1502-6d70-c09']) {
    assert.ok(outro.includes(name), `收尾应命中 ${name}`)
  }

  const weak = names(filterTemplates(catalog, { strength: ['弱'] }))
  for (const name of ['admuse-1502-6d70-c01', 'admuse-1502-6d70-c03', 'admuse-1502-6d70-c05']) {
    assert.ok(weak.includes(name), `弱动效应命中静态底版 ${name}`)
  }
  assert.ok(weak.includes('rewritten-chart-bar'), '通用版式模板一律弱动效（讲事实的镜不做大动作）')

  const cta = filterTemplates(catalog, { family: ['cta'] })
  assert.deepEqual(names(cta), ['admuse-1502-6d70-c08'], '口号类只有 c08')
})

test('选型 CLI：按关键词筛（画面描述 / 适合场景 / 母题都能命中）', async () => {
  const { catalog } = await loadCatalog()
  assert.deepEqual(names(filterTemplates(catalog, { keywords: ['章节标题'] })), ['admuse-1502-6d70-c02'])
  assert.deepEqual(names(filterTemplates(catalog, { keywords: ['圆环'] })), ['admuse-1502-6d70-c07', 'admuse-1502-6d70-c09'])
  assert.deepEqual(names(filterTemplates(catalog, { keywords: ['徽标'] })), ['admuse-1502-6d70-c09'])
  assert.deepEqual(filterTemplates(catalog, { keywords: ['剖面图'] }), [], '没有画面匹配的模板就该是空')
})

test('选型 CLI：条件互斥时给「放宽参考」，不是只回一句没匹配', async () => {
  const { catalog } = await loadCatalog()
  // 「中段 + 弱」现在有解了：6 个重写模板（图表 / 时间线 / 分屏 / 步骤 / 终端 / 图文）都是中段弱动效
  const midWeak = names(filterTemplates(catalog, { position: ['mid'], strength: ['弱'] }))
  for (const name of ['rewritten-chart-bar', 'rewritten-timeline', 'rewritten-split-compare',
    'rewritten-steps', 'rewritten-terminal', 'rewritten-image-caption']) {
    assert.ok(midWeak.includes(name), `中段 + 弱 应命中 ${name}`)
  }

  // 「钩子 + 弱」是真互斥：钩子位只有 c02（强），弱动效的全是通用静态底版与重写模板
  const entries = filterTemplates(catalog, { position: ['hook'], strength: ['弱'] })
  assert.deepEqual(entries, [], '钩子 + 弱 没有同时命中的模板')
  const partial = partialMatches(catalog, { position: ['hook'], strength: ['弱'], keywords: [] })
  assert.ok(partial.some((line) => line.includes('c02')), '放宽参考应点名 c02（按位置命中）')
  assert.ok(partial.some((line) => line.includes('c01')), '放宽参考应点名静态底版（按强度命中）')
})

test('选型 CLI：位置标签与配额提醒齐全', async () => {
  const { catalog } = await loadCatalog()
  const c02 = catalog.templates.find((entry) => entry.name === 'admuse-1502-6d70-c02')
  assert.equal(positionText(catalog, c02), '钩子 / 收尾')
  const reminders = formatReminders()
  for (const reminder of QUOTA_REMINDERS) {
    assert.ok(reminders.includes(reminder), `配额提醒缺了：${reminder}`)
  }
  assert.match(reminders, /≤2 种模板/u)
  assert.match(reminders, /相邻两镜不得同模板/u)
  assert.match(reminders, /不得相邻连用/u)
})

test('选型 CLI 真跑：输出候选 + 配额提醒；位于 skills/ 下（守卫放行）', async () => {
  const cli = join(PACKAGE_ROOT, 'skills', 'canvas-studio-creation', 'tools', 'list-web-templates.mjs')
  const { judgeSourceProbe } = await import('../lib/source-read-policy.js')
  const allowed = judgeSourceProbe(
    'bash',
    { command: `node "${cli}" --position hook --strength 强` },
    { creationSession: true, pluginRoot: PACKAGE_ROOT },
  )
  assert.equal(allowed.block, false, `创作会话应放行 skill 内选型 CLI：${allowed.reason}`)

  const { execFile } = await import('node:child_process')
  const { promisify } = await import('node:util')
  const run = promisify(execFile)
  const { stdout } = await run(process.execPath, [cli, '--position', 'hook', '--strength', '强'])
  assert.match(stdout, /admuse-1502-6d70-c02/u)
  assert.match(stdout, /整片配额提醒/u)
  assert.match(stdout, /≤2 种模板/u)

  // 全量输出：8 个翻译模板 + 6 个重写模板
  const all = await run(process.execPath, [cli, '--all'])
  for (const id of ['c01', 'c02', 'c03', 'c05', 'c06', 'c07', 'c08', 'c09']) {
    assert.match(all.stdout, new RegExp(`admuse-1502-6d70-${id}`, 'u'), `全量输出缺 ${id}`)
  }
  for (const name of ['rewritten-chart-bar', 'rewritten-timeline', 'rewritten-split-compare',
    'rewritten-steps', 'rewritten-terminal', 'rewritten-image-caption']) {
    assert.match(all.stdout, new RegExp(name, 'u'), `全量输出缺 ${name}`)
  }
  assert.match(all.stdout, /模板库全量（14 个）/u, '全量数量应随 catalog 走，不写死 8')
})
