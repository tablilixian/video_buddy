/**
 * CV-502 · N2：逐镜旁白覆盖度闸。
 *
 * 真机夹具：流畅讲解版 S5 / S6 各空 39% —— 判据必须把它们报成 warning，把 87% 的镜放行。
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
  NARRATION_COVERAGE_MIN, detectSilences, judgeNarrationCoverage, parseSilenceDetect,
  silenceSecondsIn,
} = await import(join(LIB, 'web-native/narration-coverage.js'))
const { resolveFfmpegPath, runFfmpeg } = await import(join(LIB, 'ffmpeg-run.js'))

test('N2 静音解析：多段区间；末尾开放区间按无穷处理', () => {
  const stderr = [
    '[silencedetect @ 0x1] silence_start: 2.000',
    '[silencedetect @ 0x1] silence_end: 4.000 | silence_duration: 2.000',
    '[silencedetect @ 0x1] silence_start: 7.500',
  ].join('\n')
  const intervals = parseSilenceDetect(stderr)
  assert.equal(intervals.length, 2)
  assert.deepEqual(intervals[0], { startSec: 2, endSec: 4 })
  assert.equal(intervals[1].startSec, 7.5)
  assert.equal(intervals[1].endSec, Number.POSITIVE_INFINITY)
  assert.equal(silenceSecondsIn({ shotId: 's1', startSec: 0, endSec: 8 }, intervals), 2.5)
})

test('N2 覆盖度：S5/S6 39% 报 warning，87% 放行；非法窗口跳过', () => {
  const windows = [
    { shotId: 'S1', startSec: 0, endSec: 10 }, // 10s 里静音 1.3s ⇒ 87%
    { shotId: 'S5', startSec: 10, endSec: 20 }, // 10s 里静音 6.1s ⇒ 39%
    { shotId: 'S6', startSec: 20, endSec: 30 }, // 39%
    { shotId: 'bad', startSec: 30, endSec: 30 }, // 非法，跳过
  ]
  const silences = [
    { startSec: 1.3, endSec: 2.6 },
    { startSec: 10, endSec: 16.1 },
    { startSec: 20, endSec: 26.1 },
  ]
  const judged = judgeNarrationCoverage(windows, silences)
  assert.equal(judged.windows.length, 3, '非法窗口不该被报成 0%')
  assert.equal(judged.windows[0].ok, true)
  assert.equal(Math.round(judged.windows[0].coverage * 100), 87)
  for (const row of judged.windows.slice(1)) {
    assert.equal(row.ok, false)
    assert.equal(Math.round(row.coverage * 100), 39)
  }
  assert.equal(judged.warnings.length, 2)
  assert.match(judged.warnings[0], /S5/u)
  assert.match(judged.warnings[0], /39%/u)
  assert.equal(NARRATION_COVERAGE_MIN, 0.6)
})

test('N2 真音频：4–6s 静音 ⇒ 前段覆盖高、后段覆盖低', { timeout: 120_000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cs-wn-coverage-audio-'))
  try {
    const ffmpeg = resolveFfmpegPath()
    const audio = join(dir, 'narration.wav')
    const make = await runFfmpeg(ffmpeg, [
      '-y', '-hide_banner', '-loglevel', 'error',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=6',
      '-af', "volume=enable='between(t,4,6)':volume=0",
      audio,
    ], 60_000)
    assert.equal(make.code, 0, make.stderr.slice(-300))

    const silences = await detectSilences(audio, ffmpeg)
    assert.ok(silences !== undefined, 'silencedetect 失败')
    assert.ok(silences.length >= 1, `没检出静音：${JSON.stringify(silences)}`)
    assert.ok(silences.some((entry) => entry.startSec >= 3.8 && entry.endSec <= 6.01 + 0.2), JSON.stringify(silences))

    const judged = judgeNarrationCoverage([
      { shotId: 'S1', startSec: 0, endSec: 3 },
      { shotId: 'S2', startSec: 3, endSec: 6 },
    ], silences)
    assert.equal(judged.windows[0].ok, true, `前段 ${judged.windows[0].coverage}`)
    assert.equal(judged.windows[1].ok, false, `后段应判不足：${judged.windows[1].coverage}`)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
