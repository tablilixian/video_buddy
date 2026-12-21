/**
 * 代码视频翻译器 + 构建期时间轴工具的门禁（不依赖本地 Admuse 副本）。
 *
 * 为什么单测翻译器：模板库是「翻译产物」，翻译器本身才是资产。用一份合成 PAGECFG
 * 覆盖全部图层类型（solid/text/marquee/stripes/rect/ring/badge/stack + 丢弃 video），
 * 断言：产物过全规则预检（error/warning 均为 0）、零脚本、data-bind 与 data 对齐、
 * 丢弃层如实记录、`vk-anim` 语义与 Admuse `anim.js` / `page.js` 一致。
 *
 * 运行：node --test tests/code-video-translate.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cp, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { loadHtmlDocument } from '../lib/web-native/document.js'
import { runPreflight } from '../lib/web-native/preflight.js'
import { tokensCss } from '../lib/web-native/tokens-css.js'
import { translatePage } from '../scripts/admuse-code-translate.mjs'
import { ease, keys, seg, steps, rand, type } from '../scripts/code-video/vk-anim.mjs'
import { retimeHtml, clampStripes, auditTimeline, DEFAULT_MAX_STRIPES } from '../skills/canvas-studio-creation/tools/code-video-retime.mjs'
import { judgeSourceProbe } from '../lib/source-read-policy.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const FONTS = join(resolve(HERE, '..'), 'assets', 'fonts')

const CFG = {
  width: 1920,
  height: 1080,
  fps: 24,
  duration: 4,
  layers: [
    { type: 'solid', color: '#102030', colorKeys: [[0, '#102030'], [2, '#e8262a']] },
    { type: 'video', video: 'bg.mp4', blend: 'multiply' },
    { type: 'stripes', colors: ['#e8262a', '#16205e'], w: 80, angle: 45, speed: 90, from: 0.5, to: 1.5 },
    { type: 'marquee', text: '开场', y: 540, size: 400, color: '#ffffff', x0: 800, speed: -600, from: 0, to: 2, repeat: 3, gap: 60 },
    {
      type: 'text', text: '标题', size: 300, color: '#ffffff', stroke: '#ffffff', strokeW: 7,
      style: 'outline', states: [[0, 'outline'], [1, 'solid'], [2, 'hatch']],
      trackKeys: [[0, 40], [0.6, 4]], center: true, x: 960, y: 520, from: 0.2, to: 3.5,
    },
    {
      type: 'ring', x: 960, y: 540, r: 200, thickness: 20, color: '#f2626a',
      scaleKeys: [[0.5, 0.8], [1.2, 1.2]], opacityKeys: [[0.5, 1], [1.4, 0]], from: 0.5, to: 1.4,
    },
    {
      type: 'badge', x: 960, y: 520, r: 200, color: '#ffffff', band: '#16205e',
      scaleKeys: [[1, 0.2], [1.4, 1.1], [1.6, 1]], rotKeys: [[1, -30], [1.6, 0]],
      lines: [{ text: '放入', size: 40, top: 60, color: '#16205e' }, { text: '1:1', size: 60, top: 150, color: '#ffffff' }],
      from: 1, to: 4,
    },
    {
      type: 'stack', x: 140, y0: 330, gap: 200, size: 180,
      lines: [{ text: '粗', at: 0.2, states: [[0, 'solid'], [1.5, 'outline'], [1.7, 'solid']] }, { text: '体', at: 0.4 }],
    },
    { type: 'rect', x: 0, y: 0, w: 600, h: 1080, color: '#16205e', xKeys: [[0, -600], [1, 0]] },
  ],
}

test('vk-anim：seg / ease / keys / steps 与 Admuse anim.js / page.js 同口径', () => {
  assert.equal(seg(0.5, 0, 1), 0.5)
  assert.equal(seg(-1, 0, 1), 0)
  assert.equal(seg(2, 0, 1), 1)
  assert.equal(ease.linear(0.3), 0.3)
  assert.ok(Math.abs(ease.inOut(0.5) - 0.5) < 1e-9)
  assert.ok(Math.abs(ease.out(0.5) - 0.875) < 1e-9)
  const k = keys([[0, 0], [1, 10]])
  assert.equal(k(-1), 0)
  assert.equal(k(2), 10)
  assert.ok(Math.abs(k(0.5) - 5) < 1e-9)
  // 第三项缓动：进入该帧这一段用 outBack（终点仍为 10）
  assert.ok(Math.abs(keys([[0, 0], [1, 10, 'outBack']])(1) - 10) < 1e-9)
  const s = steps([[0, 'solid'], [1, 'outline']])
  assert.equal(s(0.5), 'solid')
  assert.equal(s(1), 'outline')
  assert.ok(rand(3) >= 0 && rand(3) < 1 && rand(3) === rand(3))
  assert.equal(type('abcd', 0.5, 0, 4), 'ab')
})

test('翻译器：合成 PAGECFG 覆盖全部图层类型，产物过全规则预检且零脚本', async () => {
  const result = translatePage(CFG, {
    sourceRel: 'admuse-video/samples/canvas/vk-test/code/C01/index.html',
    sampleId: 'vk-test',
    pageId: 'C01',
    name: 'test-translated',
  })
  assert.ok(!/<script/iu.test(result.html), '翻译产物不许含脚本')
  assert.ok(!/<video|<audio/iu.test(result.html), '视频层应被丢弃而不是写进页面')
  assert.match(result.html, /data-canvas="1920x1080"/u)
  assert.match(result.html, /data-shot-seconds="4"/u)
  // 丢弃层如实记录
  assert.equal(result.manifest.droppedLayers.length, 1)
  assert.equal(result.manifest.droppedLayers[0].type, 'video')
  assert.equal(result.manifest.droppedLayers[0].video, 'bg.mp4')
  // 每个文本层都变成槽位
  assert.deepEqual(Object.keys(result.data).sort(), ['l4', 'l5', 'l7_1', 'l7_2', 'l8_1', 'l8_2'])
  assert.equal(result.data.l5, '标题')

  const dir = await mkdtemp(join(tmpdir(), 'cv-translate-'))
  await writeFile(join(dir, 'tokens.css'), tokensCss().css, 'utf8')
  await cp(FONTS, join(dir, 'fonts'), { recursive: true })
  await writeFile(join(dir, 'index.html'), result.html, 'utf8')
  const doc = await loadHtmlDocument(join(dir, 'index.html'))
  const preflight = await runPreflight(doc, {
    canvas: { width: 1920, height: 1080 },
    shotSeconds: 4,
    bindings: result.data,
    fps: 24,
  })
  assert.deepEqual(preflight.errors, [], '翻译产物过不了预检（error）')
  assert.deepEqual(preflight.warnings, [], '翻译产物有 warning')
  const wn06 = preflight.results.find((entry) => entry.id === 'WN-06')
  assert.ok(wn06 !== undefined && wn06.ok === true, 'WN-06 必须通过')
})

test('翻译器：无文本层的页面产不出槽位（调用方据此跳过，如 C04）', () => {
  const cfg = {
    width: 1920, height: 1080, fps: 24, duration: 2,
    layers: [
      { type: 'solid', color: '#e8262a' },
      { type: 'video', video: 'bg.mp4' },
      { type: 'stripes', colors: ['#e8262a', '#16205e'], w: 80, angle: 45, speed: 70, opacity: 0.55 },
    ],
  }
  const result = translatePage(cfg, {
    sourceRel: 'admuse-video/samples/canvas/vk-test/code/C04/index.html',
    sampleId: 'vk-test',
    pageId: 'C04',
    name: 'test-textless',
  })
  assert.equal(Object.keys(result.data).length, 0)
  assert.equal(result.manifest.droppedLayers.length, 1)
})

test('改镜长工具：retimeHtml 按比例缩放时间轴，改后模板仍过全规则预检', async () => {
  const templates = join(resolve(HERE, '..'), 'skills', 'canvas-studio-creation', 'references', 'code-video-templates')
  const source = await readFile(join(templates, 'admuse-1502-6d70-c02.html'), 'utf8')
  const target = 8
  const retimed = retimeHtml(source, target)

  // 1) 声明与 CSS 同步：data-shot-seconds、animation 时长按同一比例缩放；关键帧百分比不动
  //    （百分比相对 animation-duration，若也乘比例就是双重缩放）
  assert.match(retimed, /data-shot-seconds="8"/u)
  assert.ok(!/animation:[^;]*4\.542s/u.test(retimed), 'animation 时长没缩放')
  assert.match(retimed, /animation:\s*l1-bg 8s linear both;/u, 'animation 时长应按比例缩放为 8s')
  const keyframesOf = (html) => [...html.matchAll(/@keyframes [\w-]+ \{[\s\S]*?\n\}/gu)].map((m) => m[0])
  assert.deepEqual(keyframesOf(retimed), keyframesOf(source), '@keyframes 百分比不应改动（否则双重缩放）')
  // 槽位、颜色、文案等非时间内容不动
  assert.deepEqual(
    [...source.matchAll(/data-bind="([^"]+)"/gu)].map((m) => m[1]),
    [...retimed.matchAll(/data-bind="([^"]+)"/gu)].map((m) => m[1]),
  )
  const skeleton = (html) => html
    .replace(/data-shot-seconds="[\d.]+"/gu, 'data-shot-seconds="T"')
    .replace(/(\d*\.?\d+)s\b/gu, 'Ns')
  assert.equal(skeleton(retimed), skeleton(source), '除时间数值外不应改动页面')

  // 2) 改后的页面仍过全规则预检（WN-06 覆盖率随新时长通过）
  const data = JSON.parse(await readFile(join(templates, 'data', 'admuse-1502-6d70-c02.json'), 'utf8'))
  const dir = await mkdtemp(join(tmpdir(), 'cv-retime-'))
  await writeFile(join(dir, 'tokens.css'), tokensCss().css, 'utf8')
  await cp(FONTS, join(dir, 'fonts'), { recursive: true })
  await writeFile(join(dir, 'index.html'), retimed, 'utf8')
  const doc = await loadHtmlDocument(join(dir, 'index.html'))
  const preflight = await runPreflight(doc, {
    canvas: { width: 1920, height: 1080 },
    shotSeconds: target,
    bindings: data,
    fps: 30,
  })
  assert.deepEqual(preflight.errors, [], '改镜长后过不了预检（error）')
  assert.deepEqual(preflight.warnings, [], '改镜长后有 warning')
  const wn06 = preflight.results.find((entry) => entry.id === 'WN-06')
  assert.ok(wn06 !== undefined && wn06.ok === true, '改镜长后 WN-06 必须通过')

  // 3) 幂等与参数校验
  assert.equal(retimeHtml(retimed, target), retimed, '同目标时长应为恒等变换')
  assert.throws(() => retimeHtml('<div></div>', 3), /data-shot-seconds/u)
  assert.throws(() => retimeHtml(source, 0), /正数/u)
  assert.throws(() => retimeHtml(source, -2), /正数/u)
})

test('翻译器：被 from/to 裁空的文本层 / marquee 不留孤立 data 键，产物仍过预检', async () => {
  const cfg = {
    width: 1920, height: 1080, fps: 24, duration: 3,
    layers: [
      { type: 'solid', color: '#102030' },
      { type: 'text', text: '空窗口', size: 200, color: '#ffffff', from: 2, to: 1 },
      { type: 'text', text: '裁空状态', size: 200, color: '#ffffff', states: [[0, 'solid'], [1, 'outline']], from: 5, to: 6 },
      { type: 'marquee', text: '空跑马', y: 540, size: 300, color: '#ffffff', x0: 0, speed: 100, from: 1, to: 1 },
      { type: 'text', text: '保留', size: 200, color: '#ffffff', x: 960, y: 540, center: true, from: 0.2, to: 2.8 },
    ],
  }
  const result = translatePage(cfg, {
    sourceRel: 'admuse-video/samples/canvas/vk-test/code/C05/index.html',
    sampleId: 'vk-test',
    pageId: 'C05',
    name: 'test-empty-window',
  })
  assert.deepEqual(Object.keys(result.data), ['l5'])
  assert.equal(result.data.l5, '保留')
  assert.match(result.html, /data-bind="l5"/u)
  assert.ok(!/data-bind="l2"|data-bind="l3"|data-bind="l4"/u.test(result.html), '空窗口图层不应有 DOM')
  assert.ok(result.manifest.notes.some((line) => line.includes('text layer 2')), '应记录跳过原因')

  const dir = await mkdtemp(join(tmpdir(), 'cv-empty-'))
  await writeFile(join(dir, 'tokens.css'), tokensCss().css, 'utf8')
  await cp(FONTS, join(dir, 'fonts'), { recursive: true })
  await writeFile(join(dir, 'index.html'), result.html, 'utf8')
  const doc = await loadHtmlDocument(join(dir, 'index.html'))
  const preflight = await runPreflight(doc, {
    canvas: { width: 1920, height: 1080 },
    shotSeconds: 3,
    bindings: result.data,
    fps: 24,
  })
  assert.deepEqual(preflight.errors, [])
  assert.deepEqual(preflight.warnings, [])
})

test('改镜长 CLI 位于 skills/ 下：创作会话守卫放行，旧 scripts/ 路径被拒（真机 2026-12-21 教训）', async () => {
  const pkgRoot = resolve(HERE, '..')
  const skillCli = join(pkgRoot, 'skills', 'canvas-studio-creation', 'tools', 'code-video-retime.mjs')
  const allowed = judgeSourceProbe(
    'bash',
    { command: `node "${skillCli}" --html x.html --to 6.5` },
    { creationSession: true, pluginRoot: pkgRoot },
  )
  assert.equal(allowed.block, false, `创作会话应放行 skill 内工具：${allowed.reason}`)
  // 旧路径（插件 scripts/ 目录）在创作会话里会被拒——这就是真机 agent 连撞 10 次拒收的原因
  const blocked = judgeSourceProbe(
    'bash',
    { command: `node "${join(pkgRoot, 'scripts', 'code-video-retime.mjs')}" --html x.html --to 6.5` },
    { creationSession: true, pluginRoot: pkgRoot },
  )
  assert.equal(blocked.block, true, '旧 scripts/ 路径应被创作会话守卫拒收（不能再把 CLI 放回去）')

  // CLI 真跑一遍：临时文件原地改时长
  const dir = await mkdtemp(join(tmpdir(), 'cv-retime-cli-'))
  const file = join(dir, 'shot.html')
  await writeFile(file, '<body data-canvas="1920x1080" data-shot-seconds="2"><style>.a{animation:a 2s linear both;}</style></body>', 'utf8')
  const { execFile } = await import('node:child_process')
  const { promisify } = await import('node:util')
  const run = promisify(execFile)
  const { stdout } = await run(process.execPath, [skillCli, '--html', file, '--to', '5'])
  assert.match(stdout, /2s → 5s/u)
  const out = await readFile(file, 'utf8')
  assert.match(out, /data-shot-seconds="5"/u)
  assert.match(out, /animation:a 5s linear both/u)
})

test('改镜长自检：满屏斜纹自动压到 ≤0.35s，空拍报告给出「把下一层提前到 ≤X%」改法（真机 2026-12-21 教训）', async () => {
  const templates = join(resolve(HERE, '..'), 'skills', 'canvas-studio-creation', 'references', 'code-video-templates')
  const read = (id) => readFile(join(templates, `admuse-1502-6d70-${id}.html`), 'utf8')
  const skillCliPath = join(resolve(HERE, '..'), 'skills', 'canvas-studio-creation', 'tools', 'code-video-retime.mjs')

  // 原时长下 c06 / c07 无空拍：模板的设计节拍在 2.3s 内是成立的，问题是等比拉长
  for (const id of ['c06', 'c07']) {
    const audit = auditTimeline(await read(id))
    assert.deepEqual(audit.gaps, [], `${id} 原时长不应有空拍`)
  }

  // c07 改 8s：满屏斜纹 l4 被拉长到 ~1.1s，且其间整屏无字 → 自检必须报出来
  const c07 = retimeHtml(await read('c07'), 8)
  const before = auditTimeline(c07)
  const l4 = before.stripes.find((s) => s.visName === 'l4-vis')
  assert.ok(l4 !== undefined && l4.tooLong, 'c07 l4 满屏斜纹应被判超时')
  assert.ok(l4.seconds > 1.0 && l4.seconds < 1.2, `l4 改 8s 后应约 1.1s，实际 ${l4.seconds}`)
  assert.ok(before.gaps.some((g) => g.kind === 'stripes'), 'c07 改 8s 后应报出「纯斜纹/被斜纹盖住」空拍')

  // 默认压缩：l4 压到 0.35s；剩余空拍仍要报，并指出把 l5 从 50.964% 提前到 ≤ 38.544%
  const { html: clamped07, clamped } = clampStripes(c07)
  assert.equal(clamped.length, 1)
  assert.equal(clamped[0].visName, 'l4-vis')
  assert.equal(clamped[0].to, DEFAULT_MAX_STRIPES)
  assert.match(clamped07, /@keyframes l4-vis\{0%\{visibility:hidden;\}38\.544%\{visibility:visible;\}42\.919%\{visibility:hidden;\}100%\{visibility:hidden;\}\}/u)
  const after07 = auditTimeline(clamped07)
  assert.equal(after07.stripes.find((s) => s.visName === 'l4-vis').tooLong, false)
  const gap07 = after07.gaps.find((g) => g.kind === 'bg')
  assert.ok(gap07 !== undefined, '压缩斜纹后应报出纯底色空拍')
  assert.equal(gap07.next.layer, 'l5')
  assert.ok(Math.abs(gap07.next.startPct - 50.964) < 0.01)
  assert.ok(Math.abs(gap07.startPct - 38.544) < 0.01)

  // c08 改 8.6s：末段 l5 斜纹（原片只占 10.6%）压到 0.35s；首段 13.245% 才进字 → 两处空拍，末段无后续层
  const c08 = clampStripes(retimeHtml(await read('c08'), 8.6)).html
  const audit08 = auditTimeline(c08)
  assert.equal(audit08.stripes.find((s) => s.visName === 'l5-vis').tooLong, false)
  assert.equal(audit08.gaps.length, 2)
  assert.equal(audit08.gaps[0].next.layer, 'l3s0')
  assert.ok(Math.abs(audit08.gaps[0].startPct) < 0.01)
  assert.equal(audit08.gaps[1].next, null)

  // CLI：默认压缩 + 自检报告；--no-clamp 保留原窗口；--audit 只查不改
  const dir = await mkdtemp(join(tmpdir(), 'cv-retime-audit-'))
  const file = join(dir, 'c07.html')
  await writeFile(file, await read('c07'), 'utf8')
  const { execFile } = await import('node:child_process')
  const { promisify } = await import('node:util')
  const run = promisify(execFile)
  const { stdout } = await run(process.execPath, [skillCliPath, '--html', file, '--to', '8'])
  assert.match(stdout, /满屏斜纹 l4（l4-vis）：1\.\d+s → 0\.35s/u)
  assert.match(stdout, /时间轴自检：发现 1 处空拍/u)
  assert.match(stdout, /把 l5 的入场百分比从 50\.964% 提前到 ≤ 38\.544%/u)
  assert.match(await readFile(file, 'utf8'), /42\.919%\{visibility:hidden;\}/u)

  const noClamp = join(dir, 'c07-noclamp.html')
  await writeFile(noClamp, await read('c07'), 'utf8')
  await run(process.execPath, [skillCliPath, '--html', noClamp, '--to', '8', '--no-clamp'])
  assert.match(await readFile(noClamp, 'utf8'), /52\.206%\s*\{\s*visibility:\s*hidden/u)

  const { stdout: auditOut } = await run(process.execPath, [skillCliPath, '--html', file, '--audit'])
  assert.match(auditOut, /时间轴自检/u)
})
