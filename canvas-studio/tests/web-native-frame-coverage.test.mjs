/**
 * CV-502 · J1：首帧 / 切点「有效像素占比」判据。
 *
 * 真机夹具对账（2026-12-05，项目 ca6489da）：封面与切点占比 0.0–4.6%，
 * 6s / 17s / 28s / 50s 四个切点 <2%，39s 为 3.4% —— 判据必须与这组数一致。
 */
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, dirname, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const LIB = resolve(HERE, '../lib')
const {
  COVERAGE_DELTA, COVERAGE_COLS, COVERAGE_ROWS, MIN_SUBJECT_COVERAGE, cutTimesOf, judgeFrameCoverage,
  measureCoverage, measureCoverageAtTime, measureCoverageOfPng, summarizeCutCoverage,
} = await import(join(LIB, 'web-native/frame-coverage.js'))
const { resolveFfmpegPath, runFfmpeg } = await import(join(LIB, 'ffmpeg-run.js'))

/** 随包 ffmpeg 候选（开发仓 `dsh-plugin-desktop/build/ffmpeg/<key>/`；打包后在 Resources 下）。 */
function bundledFfmpeg() {
  const key = `${process.platform}-${process.arch}`
  const bin = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'
  const roots = [process.env.DSH_FFMPEG_DIR, resolve(HERE, '../../dsh-plugin-desktop/build')]
    .filter((root) => typeof root === 'string' && root.length > 0)
  for (const root of roots) {
    const candidate = join(root, 'ffmpeg', key, bin)
    if (existsSync(candidate)) return candidate
  }
  return undefined
}

const canvas = (width, height, paint) => {
  const rgba = new Uint8Array(width * height * 4)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const value = paint(x, y)
      const at = (y * width + x) * 4
      rgba[at] = value
      rgba[at + 1] = value
      rgba[at + 2] = value
      rgba[at + 3] = 255
    }
  }
  return { width, height, rgba, bitDepth: 8, colorType: 6 }
}

test('J1 占比口径：纯色帧 = 0%（底色取自四边中位数，不写死深色底）', () => {
  const flat = measureCoverage(canvas(192, 108, () => 30))
  assert.equal(flat.coverage, 0)
  assert.equal(flat.background, 30)
  assert.equal(flat.threshold, COVERAGE_DELTA)
})

test('J1 占比口径：中央有主体 ⇒ 占比升高；浅色底同样成立', () => {
  const dark = measureCoverage(canvas(192, 108, (x, y) => (x > 60 && x < 132 && y > 30 && y < 78 ? 220 : 20)))
  assert.ok(dark.coverage > 0.1, `深色底主体占比 ${dark.coverage}`)
  assert.equal(judgeFrameCoverage(dark).ok, true)

  const light = measureCoverage(canvas(192, 108, (x, y) => (x > 60 && x < 132 && y > 30 && y < 78 ? 20 : 235)))
  assert.ok(light.coverage > 0.1, '浅色底不能整帧判空')

  const empty = measureCoverage(canvas(192, 108, () => 20))
  assert.equal(judgeFrameCoverage(empty).ok, false)
  assert.match(judgeFrameCoverage(empty).note, /有意黑场/u, '告警要说明有意黑场可忽略')
})

test('J1 占比阈值：2% 是边界（D3）', () => {
  assert.equal(MIN_SUBJECT_COVERAGE, 0.02)
  const below = { coverage: 0.019, background: 22, threshold: COVERAGE_DELTA }
  const at = { coverage: 0.02, background: 22, threshold: COVERAGE_DELTA }
  assert.equal(judgeFrameCoverage(below, '切点').ok, false)
  assert.match(judgeFrameCoverage(below, '切点').note, /切点/u)
  assert.equal(judgeFrameCoverage(at, '切点').ok, true)
})

test('J1 切点时刻 = 各镜时长前缀和（不含 0 与片尾）', () => {
  assert.deepEqual(cutTimesOf([6, 11, 11, 11, 11, 10]), [6, 17, 28, 39, 50])
  assert.deepEqual(cutTimesOf([5]), [])
  assert.deepEqual(cutTimesOf([]), [])
})

test('J1 采样网格：输入恰为 96×54 时不丢首行/首列（floor 取格心）', () => {
  // 仅 (0,0) 一点是亮色：若按 round 取格心（x/y 从 1 起）会跳过它，覆盖率变 0。
  const decoded = canvas(COVERAGE_COLS, COVERAGE_ROWS, (x, y) => (x === 0 && y === 0 ? 240 : 20))
  const result = measureCoverage(decoded)
  const expected = 1 / (COVERAGE_COLS * COVERAGE_ROWS)
  assert.ok(Math.abs(result.coverage - expected) < 1e-9, `首行/首列必须计入：期望 ${expected}，实际 ${result.coverage}`)
})

test('J1 切点自检汇总：全部测到且不压黑 ⇒ 通过', () => {
  const summary = summarizeCutCoverage([6, 17, 28], [0.4, 0.02, 0.5])
  assert.equal(summary.ok, true)
  assert.equal(summary.unmeasured, 0)
  assert.deepEqual(summary.blank, [])
  assert.match(summary.note, /3 个切点有效像素均 ≥ 2%（全部通过）/u)
})

test('J1 切点自检汇总：压黑告警（列出切点与占比）', () => {
  const summary = summarizeCutCoverage([6, 17, 28], [0.4, 0.001, 0.5])
  assert.equal(summary.ok, false)
  assert.equal(summary.blank.length, 1)
  assert.match(summary.note, /^⚠ \*\*切点自检\*\*：3 个切点中 1 个压黑/u)
  assert.match(summary.note, /17\.0s 0\.1%/u)
})

test('J1 切点自检汇总：未测到（undefined）必须判不通过 —— 不许假绿', () => {
  const allFailed = summarizeCutCoverage([6, 17], [undefined, undefined])
  assert.equal(allFailed.ok, false)
  assert.equal(allFailed.unmeasured, 2)
  assert.match(allFailed.note, /2 个未测到（抽帧失败，不能算通过）/u)
  assert.doesNotMatch(allFailed.note, /全部通过/u, '未测到绝不能报全部通过')

  const partial = summarizeCutCoverage([6, 17, 28], [0.4, undefined, 0.5])
  assert.equal(partial.ok, false)
  assert.equal(partial.unmeasured, 1)
  assert.equal(partial.measured, 2)
  assert.match(partial.note, /1 个未测到/u)
  assert.match(partial.note, /其余 2 个有效像素均 ≥ 2%/u)

  const mixed = summarizeCutCoverage([6, 17, 28], [0.4, undefined, 0.001])
  assert.equal(mixed.ok, false)
  assert.equal(mixed.unmeasured, 1)
  assert.equal(mixed.blank.length, 1)
  assert.match(mixed.note, /1 个未测到/u)
  assert.match(mixed.note, /另有 1 个压黑/u)
})

test('J1 坏 PNG 不抛：解码失败返回 undefined（判据是旁证，不连累主链）', async () => {
  assert.equal(measureCoverageOfPng(new Uint8Array([1, 2, 3])), undefined)
})

test('J1 真视频抽帧：全黑 0%，带白色主体 > 2%', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cs-wn-coverage-'))
  try {
    const ffmpeg = resolveFfmpegPath()
    const make = async (name, extra) => {
      const path = join(dir, `${name}.mp4`)
      const run = await runFfmpeg(ffmpeg, [
        '-y', '-hide_banner', '-loglevel', 'error',
        '-f', 'lavfi', '-i', 'color=c=black:s=320x180:r=30',
        '-t', '0.5',
        ...extra,
        '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
        path,
      ], 60_000)
      assert.equal(run.code, 0, run.stderr.slice(-300))
      return path
    }
    const black = await make('black', [])
    const boxed = await make('boxed', ['-vf', 'drawbox=x=80:y=40:w=160:h=100:color=white:t=fill'])

    const blank = await measureCoverageAtTime(black, 0, ffmpeg)
    assert.ok(blank !== undefined)
    assert.ok(blank.coverage < 0.001, `全黑帧占比 ${blank.coverage}`)
    assert.equal(judgeFrameCoverage(blank, '首帧').ok, false)

    const subject = await measureCoverageAtTime(boxed, 0, ffmpeg)
    assert.ok(subject !== undefined)
    assert.ok(subject.coverage > 0.02, `带主体帧占比 ${subject.coverage}`)
    assert.equal(judgeFrameCoverage(subject, '首帧').ok, true)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

// 回归守卫（真机 session-e6f1f0ed P1-1）：随包 ffmpeg 无 PNG 编码器，旧实现抽 PNG
// 全部失败返回 undefined。现在走 rawvideo（不需要编码器），必须能测出占比。
test('P1-1 回归：无 PNG 编码器的随包 ffmpeg 也能测切点占比（rawvideo）', { timeout: 60_000 }, async (t) => {
  const ffmpeg = bundledFfmpeg()
  if (ffmpeg === undefined) {
    t.skip('未找到随包 ffmpeg（开发仓 dsh-plugin-desktop/build/ffmpeg 或 DSH_FFMPEG_DIR）')
    return
  }
  const dir = await mkdtemp(join(tmpdir(), 'cs-wn-coverage-bundled-'))
  try {
    const clip = join(dir, 'clip.mp4')
    const make = await runFfmpeg(ffmpeg, [
      '-y', '-hide_banner', '-loglevel', 'error',
      '-f', 'lavfi', '-i', 'color=c=black:s=320x180:r=30',
      '-t', '0.5',
      '-vf', 'drawbox=x=80:y=40:w=160:h=100:color=white:t=fill',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
      clip,
    ], 60_000)
    assert.equal(make.code, 0, make.stderr.slice(-300))
    const subject = await measureCoverageAtTime(clip, 0, ffmpeg)
    assert.ok(subject !== undefined, '随包 ffmpeg 抽帧必须能测到占比（不能是 undefined）')
    assert.ok(subject.coverage > 0.02, `带主体帧占比 ${subject.coverage}`)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
