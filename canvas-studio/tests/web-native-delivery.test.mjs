/**
 * CV-500 收尾（2026-12-03）· **HTML 路线也有权威交付面**。
 *
 * 真实现状：`web_render_timeline` 拼完只把 mp4 落在 `build/web-native/`，
 * `deliver/final.mp4` 与 `card.json` 一直由 Remotion / 混编独占。于是纯 HTML 片
 * 走完创作 → 预检 → 渲染 → 拼片全链，交付面仍然是空的 —— 下游拿片只能翻 build
 * 目录猜哪支是最终版，响度与时长断言也无处落盘。
 *
 * 这组钉四件事：
 *   ① 拼完真的写出 `deliver/final.mp4` 与 `card.json`；
 *   ② 卡上带 `route: web-native` —— 两条路线共用同一个 final.mp4，读卡必须分得清；
 *   ③ 时长失配进 blockers，`deliverable:false` 且 **不覆盖** final.mp4（沿用 D1 语义）；
 *   ④ 写卡失败不改判成片（成片仍在 assets 与 build 里，只回一行告警）。
 *
 * 反向变异靶：把 `routeLabel: 'web-native'` 那行删掉 ⇒ ② 红；
 * 把 `durationSec` 换成 `targetDurationSec`（自欺）⇒ ③ 红。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const LIB = join(dirname(fileURLToPath(import.meta.url)), '../lib')
const { deliverWebNativeFilm } = await import(join(LIB, 'web-native-delivery.js'))

function stubRegistry(dir) {
  return {
    list: async () => [{ id: 'p1', name: 'proj', dir }],
    projectDir: () => dir,
    assetsDir: () => join(dir, 'assets'),
    getProject: async () => ({ id: 'p1', plan: {} }),
  }
}

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'wn-delivery-'))
  const filmPath = join(dir, 'timeline-2shots.mp4')
  writeFileSync(filmPath, 'fake-mp4-bytes', 'utf8')
  return { dir, filmPath }
}

const baseInput = (dir, filmPath, overrides = {}) => ({
  registry: stubRegistry(dir),
  projectId: 'p1',
  filmPath,
  durationSec: 5,
  width: 1080,
  height: 1920,
  fps: 30,
  hasAudio: false,
  targetDurationSec: 5,
  openIssues: null,
  ...overrides,
})

test('拼完写 deliver/final.mp4 与 card.json，卡上标 route: web-native', async () => {
  const { dir, filmPath } = fixture()
  try {
    const out = await deliverWebNativeFilm(baseInput(dir, filmPath))
    assert.notEqual(out.result, null, `交付应成功，实际：${out.lines.join(' / ')}`)
    assert.equal(out.result.written, true)
    assert.ok(existsSync(join(dir, 'deliver', 'final.mp4')), 'deliver/final.mp4 必须存在，否则下游拿不到片')
    assert.ok(existsSync(join(dir, 'deliver', 'card.json')))

    const card = JSON.parse(readFileSync(join(dir, 'deliver', 'card.json'), 'utf8'))
    assert.deepEqual(card.route, { label: 'web-native' }, '卡上必须能分辨这条片是谁产的')
    assert.equal(card.verdict.deliverable, true)
    assert.deepEqual(card.spec, { fps: 30, durationSec: 5, quality: 'standard', width: 1080, height: 1920 })
    assert.match(out.url ?? '', /^\/canvas-studio\/assets\/p1\/[0-9a-f-]+\.mp4$/u, '成片必须先发布到 assets 再写卡')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('时长失配：进 blockers、deliverable 为假、final.mp4 不被覆盖', async () => {
  const { dir, filmPath } = fixture()
  try {
    // 先放一支「上一版成片」：只断言「不存在」等于什么都没验 —— 空目录本来就不存在。
    // 要验的是**不覆盖**，所以必须有一支先在那里的片，并核对其字节一字未变。
    mkdirSync(join(dir, 'deliver'), { recursive: true })
    writeFileSync(join(dir, 'deliver', 'final.mp4'), 'previous-version', 'utf8')

    const out = await deliverWebNativeFilm(baseInput(dir, filmPath, { durationSec: 5, targetDurationSec: 60 }))
    assert.notEqual(out.result, null)
    assert.equal(out.result.rejected, true)
    assert.equal(out.result.blockers.length > 0, true, '时长失配必须给出拒收理由')
    assert.match(out.result.blockers.join('；'), /相差 -55s|相差 −55s/u)
    assert.equal(readFileSync(join(dir, 'deliver', 'final.mp4'), 'utf8'), 'previous-version',
      '5s 的片不能顶掉上一版成片 —— 拒收就意味着盘上一字不动')
    assert.match(out.lines.join('\n'), /❌/u, '回执要逐条 ❌ 报出来，不能只写进 card.json')

    const card = JSON.parse(readFileSync(join(dir, 'deliver', 'card.json'), 'utf8'))
    assert.equal(card.verdict.deliverable, false, '卡照写，但裁决必须是不可交付')
    assert.equal(card.durationCheck.deltaSec, -55)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('2026-12-22 分级：非 strict 偏差 ≤30% 只给 ℹ、成片照常交付；strictDuration 仍拒', async () => {
  const note = fixture()
  try {
    const out = await deliverWebNativeFilm(baseInput(note.dir, note.filmPath, { durationSec: 34, targetDurationSec: 30 }))
    assert.notEqual(out.result, null)
    assert.equal(out.result.durationMismatch, true)
    assert.equal(out.result.rejected, false, '34 vs 30 = 13.3% ≤ 30% 不得阻断交付')
    assert.equal(existsSync(join(note.dir, 'deliver', 'final.mp4')), true)
    assert.match(out.lines.join('\n'), /ℹ 时长提示/u)
    assert.ok(!out.lines.some((line) => line.startsWith('❌')), out.lines.join(' / '))
  } finally {
    rmSync(note.dir, { recursive: true, force: true })
  }

  const strict = fixture()
  try {
    const out = await deliverWebNativeFilm(baseInput(strict.dir, strict.filmPath, { durationSec: 34, targetDurationSec: 30, strictDuration: true }))
    assert.notEqual(out.result, null)
    assert.equal(out.result.rejected, true, 'strictDuration 下 ≤30% 仍阻断')
    assert.equal(existsSync(join(strict.dir, 'deliver', 'final.mp4')), false)
    assert.match(out.lines.join('\n'), /❌ 时长断言/u)
  } finally {
    rmSync(strict.dir, { recursive: true, force: true })
  }
})

test('成片缺失：只回一行告警、不抛、不误判成片已坏', async () => {
  const { dir } = fixture()
  try {
    const out = await deliverWebNativeFilm(baseInput(dir, join(dir, 'ghost.mp4')))
    assert.equal(out.result, null, '拿不到成片就没有交付结果，不假装写过')
    assert.equal(out.url, null)
    assert.equal(out.lines.length, 1)
    assert.match(out.lines[0], /未写成/u)
    assert.match(out.lines[0], /不受影响/u, '必须说清成片本身没坏 —— 否则用户会以为片子废了')
    assert.equal(existsSync(join(dir, 'deliver')), false)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
