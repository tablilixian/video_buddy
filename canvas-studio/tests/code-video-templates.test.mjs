/**
 * 代码视频「翻译模板」门禁（8 份从 Admuse 声明式页面翻译来的 web-native 页面）。
 *
 * 这些页面不是手写复刻：由 `scripts/admuse-code-translate.mjs` 把 Admuse 的
 * `PAGECFG`（`page.js` 引擎的图层 + keys 时间轴 + 状态机）机械翻译成
 * 「静态 DOM + CSS @keyframes + data-bind + data.json」，产物必须与源一一对应（manifest 可查）。
 *
 * ## 判什么
 *
 * 1. **齐全**：模板数在 5–10 之间，每份都有同名 `data/*.json` 样例数据，且 `manifest.json` 逐一登记来源。
 * 2. **过闸**：每份配真实 `tokens.css`（`tokensCss()` 生成）与随包字体跑**全规则**预检，
 *    error 与 warning 均为 0 —— 翻译产物必须原样能跑。
 * 3. **绑定对齐**：`data-bind` 键集合 === 样例 JSON 键集合；`applyBindings` 后不残留 `___` 占位。
 * 4. **内容底线**：零 `<script>`、零系统字体名、零外链、零 `{{token}}` 残留、零音视频标签。
 * 5. **声明一致**：`data-canvas` / `data-shot-seconds` 可解析；含 `infinite` 动画的必须带 `data-loop="true"`；
 *    文件头必须标注翻译来源（`admuse-code-translate`）。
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

async function templateFiles() {
  return (await readdir(TEMPLATES)).filter((name) => name.endsWith('.html')).sort()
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
  const files = await templateFiles()
  assert.ok(
    files.length >= MIN_TEMPLATES && files.length <= MAX_TEMPLATES,
    `模板数应在 ${MIN_TEMPLATES}–${MAX_TEMPLATES} 之间，实际 ${files.length} 份`,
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
    assert.ok(entry.source?.sampleId, `${entry.name} 缺 source.sampleId`)
    assert.ok(entry.source?.pageId, `${entry.name} 缺 source.pageId`)
    assert.ok(entry.source?.path?.includes('/code/'), `${entry.name} 的 source.path 应指向样例 code 目录`)
    assert.ok(Array.isArray(entry.droppedLayers), `${entry.name} 缺 droppedLayers 记录`)
    assert.ok(Array.isArray(entry.tokens) && entry.tokens.length > 0, `${entry.name} 缺 tokens 记录`)
  }
  // 无文本层的页面（C04）必须记在 skipped 里，而不是悄悄消失。
  assert.ok((manifest.skipped ?? []).some((entry) => entry.pageId === 'C04'), 'C04 应记录在 manifest.skipped')
})

test('代码视频翻译模板：文件头标注翻译出处，且零手写复刻痕迹', async () => {
  for (const file of await templateFiles()) {
    const { html } = await preflightOf(file)
    assert.match(html, /由 scripts\/admuse-code-translate\.mjs 从 Admuse 声明式页面翻译生成/u, `${file} 缺翻译出处头注释`)
    assert.match(html, /源：admuse-video\/samples\/canvas\/vk-261204-1502-6d70\/code\/C\d+\/index\.html/u, `${file} 缺源页面路径`)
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
