/**
 * 代码视频「翻译模板」门禁（8 份从 Admuse 声明式页面翻译来的 web-native 页面）。
 *
 * 这些页面不是手写复刻：由 `scripts/admuse-code-translate.mjs` 把 Admuse 的
 * `PAGECFG`（`page.js` 引擎的图层 + keys 时间轴 + 状态机）机械翻译成
 * 「静态 DOM + CSS @keyframes + data-bind + data.json」，产物必须与源一一对应（manifest 可查）。
 *
 * 同目录另有 6 份 `rewritten-*` 通用模板（图表/时间线/分屏/步骤/终端/图文）：
 * **按结构重写**（版式思路来自通用科普画面，HTML/CSS 与数据全部本仓自写，不含第三方代码与素材），
 * `manifest.json` 里 `origin: rewritten` 与翻译模板区分。它们同样必须过全规则预检——
 * 「自己写的就不管」正是画质塌陷的开始（真机 2026-12-21 的四类硬伤都是自写页面出来的）。
 *
 * ## 判什么
 *
 * 1. **齐全**：翻译模板 5–10 份、重写模板 3–8 份，每份都有同名 `data/*.json` 样例数据，
 *    且 `manifest.json` 逐一登记来源（翻译模板登记源页面，重写模板登记「本仓自写」）。
 * 2. **过闸**：每份配真实 `tokens.css`（`tokensCss()` 生成）与随包字体跑**全规则**预检，
 *    error 与 warning 均为 0 —— 产物必须原样能跑。
 * 3. **绑定对齐**：`data-bind` 键集合 === 样例 JSON 键集合；`applyBindings` 后不残留 `___` 占位。
 * 4. **内容底线**：零 `<script>`、零系统字体名、零外链、零 `{{token}}` 残留、零音视频标签。
 * 5. **声明一致**：`data-canvas` / `data-shot-seconds` 可解析；含 `infinite` 动画的必须带 `data-loop="true"`；
 *    文件头必须标注来源（翻译的标 `admuse-code-translate`，重写的标「按结构重写」）。
 *
 * 运行：node --test tests/code-video-templates.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cp, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { loadHtmlDocument } from '../lib/web-native/document.js'
import { runPreflight } from '../lib/web-native/preflight.js'
import { tokensCss } from '../lib/web-native/tokens-css.js'
import { applyBindings } from '../lib/web-native/bindings.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const PACKAGE_ROOT = resolve(HERE, '..')
const TEMPLATES = join(PACKAGE_ROOT, 'skills', 'canvas-studio-creation', 'references', 'code-video-templates')
const DATA = join(TEMPLATES, 'data')
const FONTS = join(PACKAGE_ROOT, 'assets', 'fonts')
const MIN_TEMPLATES = 5
const MAX_TEMPLATES = 10
const MIN_REWRITTEN = 3
const MAX_REWRITTEN = 8

async function templateFiles() {
  return (await readdir(TEMPLATES)).filter((name) => name.endsWith('.html')).sort()
}

/** 翻译产物（Admuse 声明式页）与重写模板（通用版式）分开取。 */
async function filesByOrigin(origin) {
  const files = await templateFiles()
  if (origin === 'translated') return files.filter((name) => !name.startsWith('rewritten-'))
  return files.filter((name) => name.startsWith('rewritten-'))
}

function parseDeclarations(html, file) {
  const canvasMatch = /data-canvas="(\d+)x(\d+)"/u.exec(html)
  const secondsMatch = /data-shot-seconds="([\d.]+)"/u.exec(html)
  assert.ok(canvasMatch !== null, `${file} 缺 data-canvas 声明`)
  assert.ok(secondsMatch !== null, `${file} 缺 data-shot-seconds 声明`)
  return {
    canvas: { width: Number(canvasMatch[1]), height: Number(canvasMatch[2]) },
    shotSeconds: Number(secondsMatch[1]),
  }
}

/** 在临时目录里配好真实 tokens.css + 字体，再跑全规则预检（与真实落盘形态一致）。 */
async function preflightOf(file) {
  const html = await readFile(join(TEMPLATES, file), 'utf8')
  const dataPath = join(DATA, file.replace(/\.html$/u, '.json'))
  const data = JSON.parse(await readFile(dataPath, 'utf8'))
  const { canvas, shotSeconds } = parseDeclarations(html, file)
  const dir = await mkdtemp(join(tmpdir(), 'cv-template-'))
  await writeFile(join(dir, 'tokens.css'), tokensCss().css, 'utf8')
  await cp(FONTS, join(dir, 'fonts'), { recursive: true })
  await writeFile(join(dir, 'index.html'), html, 'utf8')
  const doc = await loadHtmlDocument(join(dir, 'index.html'))
  const result = await runPreflight(doc, { canvas, shotSeconds, bindings: data, fps: 30 })
  return { html, data, canvas, shotSeconds, result }
}

function bindKeysOf(html) {
  return [...html.matchAll(/data-bind="([^"]+)"/gu)].map((match) => match[1])
}

test('代码视频翻译模板：数量在 5–10 之间，每份都有同名样例数据，manifest 逐一登记来源', async () => {
  const files = await filesByOrigin('translated')
  assert.ok(
    files.length >= MIN_TEMPLATES && files.length <= MAX_TEMPLATES,
    `翻译模板数应在 ${MIN_TEMPLATES}–${MAX_TEMPLATES} 之间，实际 ${files.length} 份`,
  )
  const dataFiles = new Set((await readdir(DATA)).filter((name) => name.endsWith('.json')))
  for (const file of files) {
    const expected = file.replace(/\.html$/u, '.json')
    assert.ok(dataFiles.has(expected), `${file} 缺配套样例数据 data/${expected}`)
  }
  const manifest = JSON.parse(await readFile(join(TEMPLATES, 'manifest.json'), 'utf8'))
  assert.equal(manifest.translator, 'canvas-studio/scripts/admuse-code-translate.mjs', 'manifest 缺翻译器出处')
  const names = new Set((manifest.templates ?? []).map((entry) => entry.name))
  for (const file of files) {
    const name = file.replace(/\.html$/u, '')
    assert.ok(names.has(name), `manifest.json 没登记 ${name}（翻译来源不可查）`)
  }
  for (const entry of manifest.templates ?? []) {
    assert.ok(Array.isArray(entry.droppedLayers), `${entry.name} 缺 droppedLayers 记录`)
    assert.ok(Array.isArray(entry.slots) && entry.slots.length > 0, `${entry.name} 缺 slots 记录`)
    assert.ok(Array.isArray(entry.position) && entry.position.length > 0, `${entry.name} 缺 position 记录`)
    assert.ok(['强', '中', '弱'].includes(entry.strength), `${entry.name} 的 strength 非法`)
    assert.ok(typeof entry.family === 'string' && entry.family.length > 0, `${entry.name} 缺 family 记录`)
    if (entry.origin === 'rewritten') {
      // 重写模板：来源是「本仓自写」，不得挂第三方样例路径
      assert.ok(String(entry.source?.repo ?? '').includes('自写'), `${entry.name} 的 source.repo 应标明本仓自写`)
      assert.equal(entry.source?.sampleId, null, `${entry.name} 不该有第三方 sampleId`)
      continue
    }
    assert.equal(entry.origin, 'translated', `${entry.name} 的 origin 应为 translated`)
    assert.ok(entry.source?.sampleId, `${entry.name} 缺 source.sampleId`)
    assert.ok(entry.source?.pageId, `${entry.name} 缺 source.pageId`)
    assert.ok(entry.source?.path?.includes('/code/'), `${entry.name} 的 source.path 应指向样例 code 目录`)
  }
  // 无文本层的页面（C04）必须记在 skipped 里，而不是悄悄消失。
  assert.ok((manifest.skipped ?? []).some((entry) => entry.pageId === 'C04'), 'C04 应记录在 manifest.skipped')
})

test('代码视频重写模板：数量在 3–8，每份都有样例数据，且 manifest 标 origin=rewritten（与翻译模板区分）', async () => {
  const files = await filesByOrigin('rewritten')
  assert.ok(
    files.length >= MIN_REWRITTEN && files.length <= MAX_REWRITTEN,
    `重写模板数应在 ${MIN_REWRITTEN}–${MAX_REWRITTEN} 之间，实际 ${files.length} 份`,
  )
  const dataFiles = new Set((await readdir(DATA)).filter((name) => name.endsWith('.json')))
  const manifest = JSON.parse(await readFile(join(TEMPLATES, 'manifest.json'), 'utf8'))
  for (const file of files) {
    const name = file.replace(/\.html$/u, '')
    assert.ok(dataFiles.has(`${name}.json`), `${file} 缺配套样例数据 data/${name}.json`)
    const entry = (manifest.templates ?? []).find((item) => item.name === name)
    assert.ok(entry !== undefined, `manifest.json 没登记 ${name}`)
    assert.equal(entry.origin, 'rewritten', `${name} 的 origin 应为 rewritten`)
    // 重写模板不得声称来自任何第三方样例
    assert.ok(!String(entry.source?.path ?? '').includes('admuse'), `${name} 的 source.path 不该指向 Admuse 样例`)
    assert.ok(!String(entry.source?.repo ?? '').includes('Tencent'), `${name} 的 source.repo 不该指向第三方仓库`)
  }
})

test('代码视频模板：文件头标注来源（翻译的标翻译器，重写的标「按结构重写」）', async () => {
  for (const file of await filesByOrigin('translated')) {
    const { html } = await preflightOf(file)
    assert.match(html, /由 scripts\/admuse-code-translate\.mjs 从 Admuse 声明式页面翻译生成/u, `${file} 缺翻译出处头注释`)
    assert.match(html, /源：admuse-video\/samples\/canvas\/vk-261204-1502-6d70\/code\/C\d+\/index\.html/u, `${file} 缺源页面路径`)
  }
  for (const file of await filesByOrigin('rewritten')) {
    const { html } = await preflightOf(file)
    assert.match(html, /按结构重写/u, `${file} 缺「按结构重写」头注释`)
    assert.match(html, /不来自任何第三方样例/u, `${file} 缺自写声明`)
  }
})

test('代码视频翻译模板：8 份模板配样例数据跑全规则预检，error 与 warning 均为 0', async () => {
  const files = await templateFiles()
  const failures = []
  for (const file of files) {
    const { result } = await preflightOf(file)
    for (const line of result.errors) failures.push(`${file} → [error] ${line}`)
    for (const line of result.warnings) failures.push(`${file} → [warning] ${line}`)
    // WN-06 必须真跑过（不是 skipped），确保时长覆盖有被检查。
    const wn06 = result.results.find((entry) => entry.id === 'WN-06')
    assert.ok(wn06 !== undefined && wn06.skipped !== true, `${file} 的 WN-06 没执行`)
    assert.equal(wn06.ok, true, `${file} 时长覆盖没过：${wn06.detail ?? ''}`)
  }
  assert.deepEqual(failures, [], '模板过不了全规则预检：\n' + failures.join('\n'))
})

test('代码视频模板：data-bind 键与样例 JSON 键双向对齐，绑定后不残留占位', async () => {
  const files = await templateFiles()
  for (const file of files) {
    const { html, data } = await preflightOf(file)
    const bindKeys = new Set(bindKeysOf(html))
    const jsonKeys = new Set(Object.keys(data))
    assert.deepEqual(
      [...bindKeys].sort(),
      [...jsonKeys].sort(),
      `${file} 的 data-bind 键与 data JSON 键不一致`,
    )
    assert.ok(bindKeys.size > 0, `${file} 没有任何 data-bind 槽位`)

    const bound = applyBindings(html, data)
    const leftover = /data-bind="([^"]+)"[^>]*>\s*___/u.exec(bound.html)
    assert.equal(leftover, null, `${file} 绑定后仍残留占位：${leftover?.[1] ?? ''}`)
  }
})

test('代码视频模板：内容底线（零脚本 / 零系统字体 / 零外链 / 零模板串）', async () => {
  const files = await templateFiles()
  for (const file of files) {
    const { html } = await preflightOf(file)
    assert.ok(!/<script/iu.test(html), `${file} 自带 <script> —— seek 运行时由路由注入，页面不许有`)
    assert.ok(!/PingFang|-apple-system|Microsoft YaHei|Helvetica|Arial/iu.test(html), `${file} 写了系统字体名`)
    assert.ok(!/https?:\/\//iu.test(html), `${file} 有外链（沙箱下必挂）`)
    assert.ok(!/\{\{\s*\w+\s*\}\}/u.test(html), `${file} 残留 {{token}} 模板串（本路线只认 data-bind）`)
    assert.ok(!/<audio|<video/iu.test(html), `${file} 含音视频标签（声音走后置混音，WN-09）`)
  }
})

test('代码视频模板：声明自洽（画幅/时长可解析，infinite 动画必须带 data-loop="true"）', async () => {
  const files = await templateFiles()
  for (const file of files) {
    const { html, canvas, shotSeconds } = await preflightOf(file)
    assert.ok(canvas.width > 0 && canvas.height > 0, `${file} 画幅不合法`)
    assert.ok(shotSeconds > 0, `${file} 镜时长不合法`)
    const hasInfinite = /\binfinite\b/u.test(html)
    const declaresLoop = /data-loop="true"/u.test(html)
    assert.equal(
      declaresLoop,
      hasInfinite,
      `${file} 的 data-loop 声明与 CSS infinite 动画不匹配（infinite=${hasInfinite}，data-loop=${declaresLoop}）`,
    )
  }
})

/**
 * P1.1：模板选型元数据三处同源。
 *
 * 机器入口（`list-web-templates.mjs`）、交付质检（`code-video-check.mjs`）与人读的选型表
 * 都必须说同一件事，所以三处（`catalog.json` 人工 SSOT / `manifest.json` 合并产物 /
 * README 选型表）必须逐行一致——否则会出现「表里说 c08 适合收尾、机器却推荐它做中段」。
 */
test('代码视频模板：catalog / manifest / README 选型表三处同源（P1.1）', async () => {
  const catalog = JSON.parse(await readFile(join(TEMPLATES, 'catalog.json'), 'utf8'))
  const manifest = JSON.parse(await readFile(join(TEMPLATES, 'manifest.json'), 'utf8'))
  const readme = await readFile(join(TEMPLATES, 'README.md'), 'utf8')

  const MOTIFS = ['巨字横穿', '满屏斜纹', '圆环', '三态字', '逐字描边']
  const catalogEntries = catalog.templates ?? []
  assert.equal(catalogEntries.length, (await templateFiles()).length, 'catalog 与模板文件数不一致')

  for (const entry of catalogEntries) {
    const label = entry.name
    // 枚举合法性
    for (const pos of entry.position) {
      assert.ok(catalog.labels.position[pos] !== undefined, `${label} 的 position「${pos}」不在 labels.position 里`)
    }
    assert.ok(['强', '中', '弱'].includes(entry.strength), `${label} 的 strength「${entry.strength}」非法`)
    assert.ok(catalog.labels.family[entry.family] !== undefined, `${label} 的 family「${entry.family}」非法`)
    for (const motif of entry.motifs) {
      assert.ok(MOTIFS.includes(motif), `${label} 的母题「${motif}」不在已知母题表里`)
    }

    // catalog ↔ 模板文件：槽位 = data-bind 键；关键帧 = @keyframes 块数
    const html = await readFile(join(TEMPLATES, entry.file), 'utf8')
    const bindKeys = [...new Set([...html.matchAll(/data-bind="([^"]+)"/gu)].map((m) => m[1]))].sort()
    assert.deepEqual([...entry.slots].sort(), bindKeys, `${label} 的 slots 与页面 data-bind 键不一致`)
    const keyframeCount = (html.match(/@keyframes/gu) ?? []).length
    assert.equal(entry.keyframes, keyframeCount, `${label} 的 keyframes 数与页面不符`)

    // catalog ↔ manifest
    const inManifest = (manifest.templates ?? []).find((item) => item.name === label)
    assert.ok(inManifest !== undefined, `manifest.json 没登记 ${label}`)
    assert.deepEqual(inManifest.position, entry.position, `${label} 的 position 在 manifest 与 catalog 之间不一致`)
    assert.equal(inManifest.strength, entry.strength, `${label} 的 strength 不一致`)
    assert.equal(inManifest.family, entry.family, `${label} 的 family 不一致`)
    assert.equal(inManifest.fullShot, entry.fullShot, `${label} 的 fullShot 不一致`)
    assert.equal(inManifest.scene, entry.scene, `${label} 的 scene 不一致`)
    assert.equal(inManifest.useCase, entry.useCase, `${label} 的 useCase 不一致`)
    assert.deepEqual(inManifest.keywords, entry.keywords, `${label} 的 keywords 不一致`)
    assert.deepEqual(inManifest.motifs, entry.motifs, `${label} 的 motifs 不一致`)
    assert.deepEqual([...inManifest.slots].sort(), bindKeys, `${label} 的 manifest.slots 与页面 data-bind 键不一致`)
    assert.equal(inManifest.keyframes, keyframeCount, `${label} 的 manifest.keyframes 与页面不符`)
    assert.equal(inManifest.layers, entry.layers, `${label} 的图层数不一致`)
    assert.equal(inManifest.duration, entry.duration, `${label} 的时长不一致`)
  }

  // README 选型表 ↔ catalog（逐格）
  const tableRows = readme
    .split('\n')
    .filter((line) => /^\| \d+ \| `/u.test(line))
    .map((line) => line.split('|').slice(1, -1).map((cell) => cell.trim()))
  assert.equal(tableRows.length, catalogEntries.length, 'README 选型表行数与 catalog 不一致')
  for (const [index, row] of tableRows.entries()) {
    const entry = catalogEntries[index]
    assert.ok(row[1] === `\`${entry.file}\``, `README 第 ${index + 1} 行文件与 catalog 不一致：${row[1]}`)
    const sourceCell = entry.origin === 'rewritten' ? entry.sourcePage : `\`${entry.sourcePage}\``
    assert.ok(row[2] === sourceCell, `README 第 ${index + 1} 行源页面与 catalog 不一致：${row[2]}`)
    const slotsCell = row[4].split('/')[1].trim()
    assert.equal(slotsCell, [...entry.slots].sort().join('、'), `README 第 ${index + 1} 行槽位与 catalog 不一致`)
    const positionCell = row[7]
    assert.equal(
      positionCell,
      entry.position.map((pos) => catalog.labels.position[pos]).join(' / '),
      `README 第 ${index + 1} 行位置与 catalog 不一致：${positionCell}`,
    )
    assert.equal(row[8], entry.strength, `README 第 ${index + 1} 行强度与 catalog 不一致`)
    assert.equal(row[9], entry.family, `README 第 ${index + 1} 行家族与 catalog 不一致`)
    assert.equal(row[10], entry.fullShot ? '是' : '否', `README 第 ${index + 1} 行完整镜与 catalog 不一致`)
  }

  // 静态底版不得标成完整镜（§0.2 位置匹配硬约束）
  for (const entry of catalogEntries) {
    if (entry.family === 'static') {
      assert.equal(entry.fullShot, false, `${entry.name} 是静态底版，不应标成完整镜`)
    }
  }
})
