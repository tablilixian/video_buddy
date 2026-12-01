/**
 * T-24 判据：用创作分册重跑 6 样本，`data-bind` 遵守率 ≥ 5/6（CV-500）。
 *
 * ## 这 6 份是什么
 *
 * 它们是**只看 `web-native-authoring.md`**（不看任何 WN 规则源码）写出来的逐镜页面，
 * 与 `llm-samples/` 那 6 份同口径（那份是「只看创作规范旧版」的基线，`data-bind` 只有 2/6）。
 * 差别只在分册：旧基线没有任何地方讲 `data-bind`，新分册把它前置成 §0 并给了四类正例。
 *
 * ## 判什么
 *
 * 1. **遵守率**：6 份里写过 `data-bind` 的份数 ≥ 5（T-24 的判据原文）。
 * 2. **过闸率**：每份跑**全规则**预检，error 为 0 —— 分册教出来的页面得真能渲，
 *    否则「遵守率」只是把占位符写对、画面照样过不去。
 * 3. **三条内容底线**：零脚本、零系统字体名、零外链。
 *
 * ⚠️ 这 6 份是 LLM 产出，**不是手写夹具**：改它们的动机只能是「分册改了」，
 * 不能为了过闸去手改页面 —— 那就变成拿人手补机器能力的缺口，判据随即失效。
 *
 * 运行：corepack yarn workspace canvas-studio test:smoke
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cp, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { loadHtmlDocument } from '../lib/web-native/document.js'
import { runPreflight } from '../lib/web-native/preflight.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const FIXTURES = join(HERE, 'fixtures', 'web-native')
const SAMPLES = join(FIXTURES, 'authoring-samples')
const BASELINE = join(FIXTURES, 'llm-samples')
const ACCEPT = join(FIXTURES, 'accept')
const CANVAS = { width: 1920, height: 1080 }
const SAMPLE_COUNT = 6
const MIN_COMPLIANCE = 5

async function sampleFiles() {
  return (await readdir(SAMPLES)).filter((name) => name.endsWith('.html')).sort()
}

/** 在临时目录里配好 tokens.css + fonts，再跑全规则预检（与真实落盘形态一致）。 */
async function preflightOf(sourcePath) {
  const dir = await mkdtemp(join(tmpdir(), 'wn-authoring-sample-'))
  await cp(join(ACCEPT, 'tokens.css'), join(dir, 'tokens.css'))
  await cp(join(ACCEPT, 'fonts'), join(dir, 'fonts'), { recursive: true })
  const html = await readFile(sourcePath, 'utf8')
  await writeFile(join(dir, 'index.html'), html, 'utf8')
  const doc = await loadHtmlDocument(join(dir, 'index.html'))
  return { html, result: await runPreflight(doc, { canvas: CANVAS }) }
}

test('T-24 判据：分册样本齐全（6 份），且遵守率 ≥5/6', async () => {
  const files = await sampleFiles()
  assert.equal(files.length, SAMPLE_COUNT, `分册样本应为 ${SAMPLE_COUNT} 份，实际 ${files.length} 份`)

  const compliant = []
  for (const file of files) {
    const html = await readFile(join(SAMPLES, file), 'utf8')
    if (/data-bind\s*=\s*"/u.test(html)) compliant.push(file)
  }
  assert.ok(
    compliant.length >= MIN_COMPLIANCE,
    `data-bind 遵守率 ${compliant.length}/${SAMPLE_COUNT} 低于 ${MIN_COMPLIANCE}/${SAMPLE_COUNT} —— `
    + `未遵守：${files.filter((name) => !compliant.includes(name)).join('、')}`,
  )

  // 与旧基线对照：旧样本（只看旧规范）是 2/6。分册若没起作用，这里会显示没差别。
  const baseline = (await readdir(BASELINE)).filter((name) => name.endsWith('.html'))
  const baselineCompliant = []
  for (const file of baseline) {
    const html = await readFile(join(BASELINE, file), 'utf8')
    if (/data-bind\s*=\s*"/u.test(html)) baselineCompliant.push(file)
  }
  assert.ok(
    compliant.length > baselineCompliant.length,
    `新分册样本（${compliant.length}/${SAMPLE_COUNT}）没有超过旧基线（${baselineCompliant.length}/${baseline.length}）`
    + ' —— 分册没起作用，先看 §0 是不是被挪到后面了',
  )
})

test('T-24 判据：6 份样本全规则预检 error 为 0（分册教出来的页面得真能渲）', async () => {
  const files = await sampleFiles()
  const failures = []
  for (const file of files) {
    const { html, result } = await preflightOf(join(SAMPLES, file))
    for (const entry of result.results) {
      if (entry.ok === false && entry.severity === 'error') {
        failures.push(`${file} → ${entry.id}: ${entry.detail}`)
      }
    }
    // 三条内容底线（与分册 §1 的约束 2/5/6 同源）。
    assert.ok(!/<script/iu.test(html), `${file} 自带脚本 —— seek 运行时由路由注入，页面不许有`)
    assert.ok(!/PingFang|-apple-system|Microsoft YaHei|Helvetica|Arial/iu.test(html), `${file} 写了系统字体名（决策 B 判红）`)
    assert.ok(!/https?:\/\//iu.test(html), `${file} 有外链（沙箱下必挂）`)
    assert.ok(!/\{\{\s*\w+\s*\}\}/u.test(html), `${file} 残留 {} 模板串（本路线只认 data-bind）`)
  }
  assert.deepEqual(failures, [], '分册样本过不了预检 —— 抄分册写出来的页面渲不了，先修分册：\n' + failures.join('\n'))
})

test('T-24 判据：每份样本都声明了画幅/时长，且动画覆盖镜时长（WN-06 侧的自查）', async () => {
  const files = await sampleFiles()
  for (const file of files) {
    const { html, result } = await preflightOf(join(SAMPLES, file))
    assert.match(html, /data-canvas="1920x1080"/u, `${file} 缺画幅声明`)
    assert.match(html, /data-shot-seconds="5"/u, `${file} 缺镜时长声明`)
    const wn06 = result.results.find((entry) => entry.id === 'WN-06')
    assert.ok(wn06 !== undefined, `${file} 没有 WN-06 结果`)
    assert.equal(wn06.ok, true, `${file} 时长覆盖没过：${wn06.detail}`)
    assert.match(String(wn06.detail), /覆盖镜时长/u, `${file} 回执应报出覆盖率，便于作者自查`)
  }
})
