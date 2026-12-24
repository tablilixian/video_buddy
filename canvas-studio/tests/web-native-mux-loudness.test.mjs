/**
 * 响度输出增益校正（CV-500 B2-1）：首混偏差在 mux 内确定性收口。
 *
 * ## 为什么不是「调 bgmVolume」
 *
 * 真机 S68 的首混是 −17.6 LUFS / −1.90 dBTP。`bgmVolume` 改的是**人声与 BGM 的比例**
 * （创作参数），用它把综合响度拉到 −16 会顺手把混音平衡改坏；而且 mux 的自检口径
 * （−16 ±1 LU / 真峰 ≤ −2）比交付闸（±2 / −1.5）严，先被 mux 拦下 —— 这本身就说明
 * 「单遍 loudnorm 的精度」才是真因（`mux.ts` 注释自己写着短片偏差可达 1.5 LU）。
 *
 * ## 本测试守四件事
 *
 * 1. 判据：偏差 > 0.1 LU 才校；< 0.1 不校（0 增益也是一次重编码，白花时间）；
 * 2. 上限：需校超过 ±3 dB 时**不硬校**（那是混音结构问题），交给调用方报错；
 * 3. 参数：`-c:v copy`（画面零重编码）+ `alimiter` 必须带 `level=false`；
 * 4. 真跑：+6 dB 的校正必须真的把响度抬上去（否则「校正」只是回执里的一句话）。
 *
 * 定向跑：node --test tests/web-native-mux-loudness.test.mjs
 */
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import '../lib/errors/catalog.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const LIB = resolve(HERE, '../lib/web-native')

const {
  CORRECTION_TRIGGER_LU,
  GAIN_CAP_DB,
  loudnessFixArgs,
  muxWebNativeFilm,
  planLoudnessCorrection,
} = await import(join(LIB, 'mux.js'))
const { probeLoudness, resolveFfmpegPath, runFfmpeg } = await import(resolve(HERE, '../lib/ffmpeg-run.js'))

const FFMPEG = resolveFfmpegPath()

test('B2-1 判据：偏差 ≤0.1 LU 且真峰未超 ⇒ 不校（0 增益也是一次全片重编码）', () => {
  assert.equal(planLoudnessCorrection({ hasAudio: true, lufs: -16.05, truePeakDbtp: -3 }), null)
  assert.equal(planLoudnessCorrection({ hasAudio: true, lufs: -16, truePeakDbtp: -2 }), null, '真峰恰好等于上限不算超')
})

test('B2-1 判据：偏低就抬、偏高就压，差值取到两位小数', () => {
  const low = planLoudnessCorrection({ hasAudio: true, lufs: -17.6, truePeakDbtp: -6 })
  assert.ok(low !== null)
  assert.equal(low.gainDb, 1.6)
  assert.equal(low.limiter, false, '−6 + 1.6 = −4.4 未触线，不该压峰')
  const high = planLoudnessCorrection({ hasAudio: true, lufs: -13.4, truePeakDbtp: -6 })
  assert.ok(high !== null)
  assert.equal(high.gainDb, -2.6)
  assert.equal(high.overCap, false)
})

test('B2-1 判据：增益后真峰越线 ⇒ 补 alimiter（不是把增益调小 —— 那会把响度留在不达标的位置）', () => {
  const fix = planLoudnessCorrection({ hasAudio: true, lufs: -17.6, truePeakDbtp: -3.4 })
  assert.ok(fix !== null)
  assert.equal(fix.limiter, true, '−3.4 + 1.6 = −1.8 > −2，必须限幅')
  // 真峰本来就超（真机 −1.90 就是这种情况）：即使不需要增益也得限幅。
  const peakOnly = planLoudnessCorrection({ hasAudio: true, lufs: -16, truePeakDbtp: -1.9 })
  assert.ok(peakOnly !== null)
  assert.equal(peakOnly.gainDb, 0)
  assert.equal(peakOnly.limiter, true)
})

test('B2-1 上限：超过 ±3 dB 不静默硬校（那是混音结构问题，不是精度问题）', () => {
  const huge = planLoudnessCorrection({ hasAudio: true, lufs: -30, truePeakDbtp: -20 })
  assert.ok(huge !== null)
  assert.equal(huge.overCap, true)
  assert.equal(GAIN_CAP_DB, 3)
  assert.equal(CORRECTION_TRIGGER_LU, 0.1)
})

test('B2-1 未测得 / 无音轨 ⇒ 不校（测不到就不动手，也不假装测到了）', () => {
  assert.equal(planLoudnessCorrection({ hasAudio: false }), null)
  assert.equal(planLoudnessCorrection({ hasAudio: true }), null)
})

test('B2-1 校正参数：画面 -c:v copy，音频只走 volume + alimiter(level=false)', () => {
  const correction = { gainDb: 1.6, limiter: true, measuredLufs: -17.6, measuredPeakDbtp: -3.4, overCap: false }
  const args = loudnessFixArgs({ inputPath: '/in.mp4', outputPath: '/out.mp4', correction })
  const copy = args.indexOf('-c:v')
  assert.deepEqual(args.slice(copy, copy + 2), ['-c:v', 'copy'], '校正只该动音轨，画面重编码会破坏帧等价')
  const filter = String(args[args.indexOf('-af') + 1])
  assert.match(filter, /volume=1\.6dB/u)
  assert.match(filter, /alimiter=limit=0\.7079:level=false/u, 'alimiter 必须 level=false；采样峰留 1dB 余量（−3 dBFS ⇒ 真峰 ≤ −2 附近）')
  assert.ok(!args.some((arg) => arg.includes('libx264')), '不许出现视频编码器')
  // 只有真峰超限、不需要增益时，不能把 volume=0dB 写进链（无意义且易误读）。
  const peakOnly = loudnessFixArgs({
    inputPath: '/in.mp4', outputPath: '/out.mp4',
    correction: { gainDb: 0, limiter: true, measuredLufs: -16, measuredPeakDbtp: -1.9, overCap: false },
  })
  assert.doesNotMatch(String(peakOnly[peakOnly.indexOf('-af') + 1]), /volume/u)
})

test('B2-1 真跑：+6 dB 校正必须真的把响度抬上去，画面流保持 copy', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cs-gain-'))
  try {
    const source = join(dir, 'src.mp4')
    const made = await runFfmpeg(FFMPEG, [
      '-y', '-hide_banner', '-loglevel', 'error',
      '-f', 'lavfi', '-i', 'color=c=black:s=160x90:r=30',
      '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=2',
      '-t', '2', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
      '-af', 'volume=0.1', '-c:a', 'aac', '-b:a', '128k', source,
    ], 60_000)
    assert.equal(made.code, 0, `素材失败：${made.stderr.slice(-300)}`)
    const before = await probeLoudness(source, FFMPEG)
    assert.ok(before.lufs !== undefined, '素材必须测得响度')

    const output = join(dir, 'fixed.mp4')
    const fix = await runFfmpeg(FFMPEG, loudnessFixArgs({
      inputPath: source, outputPath: output,
      correction: { gainDb: 6, limiter: false, measuredLufs: before.lufs, measuredPeakDbtp: before.truePeakDbtp, overCap: false },
    }), 60_000)
    assert.equal(fix.code, 0, `校正失败：${fix.stderr.slice(-300)}`)
    assert.equal(existsSync(output), true)

    const after = await probeLoudness(output, FFMPEG)
    assert.ok(after.lufs !== undefined, '校正后必须测得响度')
    const gained = (after.lufs ?? 0) - (before.lufs ?? 0)
    assert.ok(gained > 4.5 && gained < 7.5, `响度只变了 ${gained.toFixed(2)} LU（应 ≈ +6）—— 校正没真的生效`)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('B2-1 回执：真混音固定给「首混 / 校正量 / 复测」三行，且不靠 bgmVolume 修响度', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cs-mux-receipt-'))
  try {
    const video = join(dir, 'v.mp4')
    const bgm = join(dir, 'bgm.m4a')
    for (const [path, args] of [
      [video, ['-f', 'lavfi', '-i', 'color=c=navy:s=160x90:r=30', '-t', '2', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p']],
      [bgm, ['-f', 'lavfi', '-i', 'sine=frequency=220:sample_rate=48000:duration=2', '-af', 'volume=0.15', '-c:a', 'aac', '-b:a', '128k']],
    ]) {
      const run = await runFfmpeg(FFMPEG, ['-y', '-hide_banner', '-loglevel', 'error', ...args, path], 60_000)
      assert.equal(run.code, 0, `素材失败：${run.stderr.slice(-300)}`)
    }
    const outputPath = join(dir, 'out.mp4')
    const result = await muxWebNativeFilm({
      videoPath: video, outputPath, filmSeconds: 2,
      bgmPath: bgm, bgmSeconds: 2, ffmpegPath: FFMPEG,
    })
    assert.equal(result.receipt.length, 3, `回执应为三行（首混 / 校正量 / 复测），实得：\n${result.receipt.join('\n')}`)
    assert.match(result.receipt[0], /^首混：/u)
    assert.match(result.receipt[1], /^校正：/u)
    assert.match(result.receipt[2], /^复测：/u)
    // 校正过就必须能读出校正量；没校正也要明说「无需」，不能留空让人猜。
    assert.match(result.receipt[1], /无需|dB/u)
    assert.ok(result.firstProbe !== undefined, '首混实测值必须留档（否则「改善了多少」无从对比）')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
