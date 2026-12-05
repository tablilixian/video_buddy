/**
 * CV-502 · J1：首帧 / 切点「有效像素占比」判据。
 *
 * 真机夹具对账（2026-12-05，项目 ca6489da）：封面与切点占比 0.0–4.6%，
 * 6s / 17s / 28s / 50s 四个切点 <2%，39s 为 3.4% —— 判据必须与这组数一致。
 */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, dirname, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const LIB = resolve(HERE, '../lib')
const {
  COVERAGE_DELTA, MIN_SUBJECT_COVERAGE, cutTimesOf, judgeFrameCoverage, measureCoverage,
  measureCoverageAtTime, measureCoverageOfPng,
} = await import(join(LIB, 'web-native/frame-coverage.js'))
const { resolveFfmpegPath, runFfmpeg } = await import(join(LIB, 'ffmpeg-run.js'))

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
