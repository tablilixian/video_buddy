// 代码视频「脚本镜移植模板」门禁（CV-538）。
//
// 对象：`skills/canvas-studio-creation/references/code-video-3d-templates/` 下由
// `scripts/ev-port-shot.mjs` 从 doorlessai/explainer-video（MIT）生成的单文件脚本镜模板。
// 它和 `code-video-templates/` 的 CSS 翻译/重写模板不是一类：
// - 没有 `data-bind`（文案画在 canvas 上，WN-07 warning 预期）；
// - 自带一段内联 `<script>`（走 `data-wn-three` + `window.__wn3d.renderAt(t)` 契约），
//   会被宿主 route 注入 three IIFE 与 seek runtime 驱动。
//
// 判什么：
// 1. 来源可查：manifest 逐份登记上游 repo/commit/源文件哈希/运行时文件哈希/补丁清单/许可文件，
//    MIT 许可全文随目录落盘，HTML 文件头写明来源与补丁，bundle 字节/sha256 与 manifest 一致。
// 2. 过闸：全规则预检 error = 0（warning 只允许 WN-07），WN-02 / WN-10 必须真执行且通过。
// 3. 契约与禁用项：`data-wn-three`、`__wn3d.renderAt`、无 ESM import/export、无 rAF / Math.random /
//    Date.now / currentTime 写点、单 `<script>` 且无 `src`、零外链、无音视频标签。
// 4. 时间映射：renderAt 按 `body[data-shot-seconds]` 等比映射（改镜长不截断场景）。
//
// 反向变异：把 HTML 里的 `<script>` 删掉、或把 `data-wn-three` 删掉、或把 `renderAt` 改名后，
// 对应断言必须红（这些断言守的是产物契约，不是「文件存在」）。
//
// 运行：corepack yarn workspace canvas-studio build && node --test tests/code-video-3d-templates.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadHtmlDocument } from '../lib/web-native/document.js'
import { runPreflight } from '../lib/web-native/preflight.js'
import { analyzeScriptPurity } from '../lib/web-native/rules/script-purity.js'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const TEMPLATES = join(ROOT, 'skills', 'canvas-studio-creation', 'references', 'code-video-3d-templates')
const MANIFEST = join(TEMPLATES, 'manifest.json')
const SHA256 = /^[0-9a-f]{64}$/u
const COMMIT = /^[0-9a-f]{40}$/u
const sha256 = (value) => createHash('sha256').update(value).digest('hex')

async function load() {
  const manifest = JSON.parse(await readFile(MANIFEST, 'utf8'))
  const entries = manifest.templates ?? []
  assert.ok(entries.length > 0, 'manifest.json 没有任何移植模板')
  const items = await Promise.all(entries.map(async (entry) => {
    const html = await readFile(join(TEMPLATES, entry.file), 'utf8')
    const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/gu)]
    return { entry, html, scripts, code: scripts[0]?.[1] ?? '' }
  }))
  return { manifest, entries, items }
}

/** 每条移植模板都必须在 `manifest.json` 有完整出处，且产物字节与登记哈希一致。 */
test('脚本镜移植模板：manifest 登记来源/许可/补丁/哈希，产物与登记逐字节一致', async () => {
  const { manifest, items } = await load()
  assert.equal(manifest.porter, 'canvas-studio/scripts/ev-port-shot.mjs', 'manifest 缺生成器出处')
  assert.match(String(manifest.note ?? ''), /勿手改/u, 'manifest 应写明是生成物')
  const seen = new Set()
  for (const { entry, html, scripts, code } of items) {
    assert.match(entry.name, /^ev-[a-z0-9-]+$/u, `${entry.name} 不符合 ev-<slug> 命名`)
    assert.ok(!seen.has(entry.name), `manifest 重复登记 ${entry.name}`)
    seen.add(entry.name)
    assert.equal(entry.file, `${entry.name}.html`, `${entry.name} 的 file 字段应同名`)
    assert.equal(entry.origin, 'ported', `${entry.name} 的 origin 应为 ported`)

    // 来源可复现
    assert.equal(entry.upstream?.repo, 'doorlessai/explainer-video', `${entry.name} 上游 repo 不符`)
    assert.match(entry.upstream?.commit ?? '', COMMIT, `${entry.name} 缺 40 位 commit`)
    assert.equal(entry.upstream?.sourcePath, `styles/${entry.upstream?.slug}/demo/index.html`, `${entry.name} 源路径不符`)
    assert.match(entry.upstream?.sourceSha256 ?? '', SHA256, `${entry.name} 缺源文件 sha256`)
    assert.equal(entry.upstream?.license, 'MIT', `${entry.name} 许可应标 MIT`)
    assert.equal(entry.upstream?.licenseFile, 'LICENSE-explainer-video.txt', `${entry.name} 许可文件名不符`)
    const license = await readFile(join(TEMPLATES, entry.upstream.licenseFile), 'utf8')
    assert.match(license, /MIT License/u, '随目录许可文件缺 MIT 正文')
    assert.match(license, /Copyright \(c\) 2026/u, '随目录许可文件缺上游版权行')

    // 运行时与补丁
    assert.ok(Array.isArray(entry.patches) && entry.patches.length >= 3, `${entry.name} 补丁清单不完整`)
    assert.ok(Array.isArray(entry.runtime?.files) && entry.runtime.files.length > 0, `${entry.name} 缺运行时文件登记`)
    for (const file of entry.runtime.files) {
      assert.match(file.path ?? '', /^core\/runtime\/[a-z0-9-]+\.js$/u, `${entry.name} 运行时路径非法：${file.path}`)
      assert.match(file.sha256 ?? '', SHA256, `${entry.name} 运行时文件缺 sha256：${file.path}`)
    }

    // 产物哈希：只认内联脚本字节，防止「manifest 写 A、页面里是 B」
    assert.equal(scripts.length, 1, `${entry.name} 应恰有 1 段内联 <script>，实际 ${scripts.length}`)
    assert.equal(Buffer.byteLength(code, 'utf8'), entry.bundle?.bytes, `${entry.name} bundle 字节数与 manifest 不符`)
    assert.equal(sha256(code), entry.bundle?.sha256, `${entry.name} bundle sha256 与 manifest 不符`)
    assert.match(entry.bundle?.esbuild ?? '', /^\d+\.\d+\.\d+/u, `${entry.name} 缺 esbuild 版本`)
    assert.deepEqual(entry.canvas, { width: 1920, height: 1080 }, `${entry.name} 画幅登记不符`)
    assert.ok(entry.duration > 0 && entry.fps > 0, `${entry.name} 时长/fps 非法`)
    assert.equal(entry.contract?.marker, 'data-wn-three', `${entry.name} 契约标记不符`)
    assert.deepEqual(entry.contract?.methods, ['buildReady', 'renderAt'], `${entry.name} 契约方法不符`)

    // 文件头出处（HTML 注释，不参与运行）
    assert.match(html, /生成物，勿手改/u, `${entry.name} 缺「生成物，勿手改」头`)
    assert.match(html, /ev-port-shot\.mjs/u, `${entry.name} 文件头缺生成脚本名`)
    assert.match(html, /doorlessai\/explainer-video/u, `${entry.name} 文件头缺上游仓库`)
    assert.ok(html.includes(entry.upstream.commit), `${entry.name} 文件头缺上游 commit`)
    assert.match(html, /MIT/u, `${entry.name} 文件头缺许可标记`)
  }
})

/** 静态全规则预检：error 必须 0；WN-07 是预期 warning（无 data-bind），其余 warning 也不该冒出来。 */
test('脚本镜移植模板：全规则预检 error 0，仅允许 WN-07 warning；WN-02/WN-10 真执行且通过', async () => {
  const { items } = await load()
  for (const { entry, code } of items) {
    const doc = await loadHtmlDocument(join(TEMPLATES, entry.file))
    const result = runPreflight(doc, { canvas: entry.canvas, shotSeconds: entry.duration, fps: entry.fps })
    assert.deepEqual(result.errors, [], `${entry.name} 预检 error：\n${result.errors.join('\n')}`)
    for (const warning of result.warnings) {
      assert.match(warning, /^WN-07\b/u, `${entry.name} 出现 WN-07 之外的 warning：${warning}`)
    }
    for (const id of ['WN-01', 'WN-02', 'WN-05', 'WN-06', 'WN-10']) {
      const rule = result.results.find((item) => item.id === id)
      assert.ok(rule !== undefined, `${entry.name} 缺少规则 ${id} 的回执`)
      assert.notEqual(rule.skipped, true, `${entry.name} 的 ${id} 被跳过了（必须真跑）`)
      assert.equal(rule.ok, true, `${entry.name} 的 ${id} 未过：${rule.detail ?? ''}`)
    }
    // 与 WN-10 同一份 AST 判据直跑：bundle 必须零接口契约违规（不依赖 html 里是否带标记）。
    assert.deepEqual(analyzeScriptPurity(code), [], `${entry.name} 的脚本 AST 纯度违规`)
  }
})

/** 产物契约与禁用项：宿主注入 + seek runtime 依赖的每一处都在，且没有任何会破确定性的写法。 */
test('脚本镜移植模板：data-wn-three / __wn3d.renderAt 齐备，无 ESM / rAF / 随机 / currentTime / 外链', async () => {
  const { items } = await load()
  for (const { entry, html, code } of items) {
    assert.match(html, new RegExp(`<body[^>]*\\bdata-wn-three\\b[^>]*>`, 'u'), `${entry.name} body 缺 data-wn-three`)
    assert.ok(html.includes(`data-canvas="${entry.canvas.width}x${entry.canvas.height}"`), `${entry.name} 画幅声明与 manifest 不一致`)
    assert.ok(html.includes(`data-shot-seconds="${entry.duration}"`), `${entry.name} 时长声明与 manifest 不一致`)
    assert.ok(!/<script\b[^>]*\bsrc=/iu.test(html), `${entry.name} 出现外链 <script src>（本仓只认内联 + 宿主注入）`)
    assert.ok(!/\bdata-bind=/u.test(html), `${entry.name} 不该有 data-bind（脚本镜文案在 canvas 里）`)
    assert.ok(!/https?:\/\//iu.test(html), `${entry.name} 含 http(s) 外链（WN-01 沙箱下必挂）`)
    assert.ok(!/<audio|<video/iu.test(html), `${entry.name} 含音视频标签（声音走后置混音，WN-09）`)

    for (const token of ['window.__wn3d', 'buildReady', 'renderAt']) {
      assert.ok(code.includes(token), `${entry.name} bundle 缺入口符号 ${token}`)
    }
    assert.ok(code.includes('data-shot-seconds'), `${entry.name} renderAt 未读取 body[data-shot-seconds] 做时长映射`)
    const banned = [
      ['requestAnimationFrame', /requestAnimationFrame/u],
      ['Math.random', /Math\.random/u],
      ['Date.now', /Date\.now/u],
      ['performance.now', /performance\.now/u],
      ['setInterval', /setInterval/u],
      ['setTimeout', /setTimeout/u],
      ['currentTime 写点', /\.currentTime\b/u],
      ['ESM import', /\bimport\s*[({"'\w$]/u],
      ['ESM export', /\bexport\s+(?:default|const|let|var|function|class|\{)/u],
      ['</script> 危险串', /<\/script/iu],
    ]
    for (const [label, pattern] of banned) {
      assert.ok(!pattern.test(code), `${entry.name} bundle 含禁用项：${label}`)
    }
  }
})
