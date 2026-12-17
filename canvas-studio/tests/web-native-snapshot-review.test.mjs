/**
 * T-33 抽帧质量评审的判据（CV-500 / 需求 §5.4）。
 *
 * 判据原文三条：**一镜产出拼版图并进交付卡** / **人眼可判接缝与残影** / **单镜 ≤ 25 张**。
 * 机器能证的是第 1 与第 3 条（图真出来了、格数真没超），第 2 条靠抽样的**位置**：
 * 拍点后 0.3s 看入场落定、切点前后 5 帧看接缝、均匀 5 帧看构图 —— 抽偏了就等于没抽。
 * 所以这里既测计划（纯函数，位置对不对）也测真跑（真 ffmpeg 抽出真 JPEG）。
 *
 * 素材用 `lavfi testsrc` 现生，不落仓库。
 */
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import '../lib/errors/catalog.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const LIB = resolve(HERE, '../lib/web-native')
const FFMPEG = resolve(HERE, '../lib/ffmpeg-run.js')

const {
  MAX_REVIEW_CELLS, CELL_WIDTH_PX, GRID_COLUMNS, BEAT_OFFSET_SEC, CUT_OFFSETS_SEC, UNIFORM_SAMPLES,
  planSnapshotSamples, gridShape, extractFrameArgs, montageArgs, describeReasonCounts,
  reviewShotSnapshot, snapshotReviewNote, writeSnapshotManifest,
  LARGE_CELL_WIDTH_PX, LARGE_SAMPLES, pickLargeSampleIndices,
} = await import(join(LIB, 'snapshot-review.js'))
const { resolveFfmpegPath, runFfmpeg } = await import(FFMPEG)

/** JPEG 文件头（FF D8 FF）。评审图已从 PNG 改 JPEG：随包 ffmpeg 没编入 PNG 编码器。 */
const isJpeg = (bytes) => bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff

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

test('T-33 采样计划：拍点后 0.3s / 切点前后 5 帧 / 均匀 5 帧，且按时间升序', () => {
  const samples = planSnapshotSamples({ durationSec: 6, beatCount: 3 })
  const beats = samples.filter((s) => s.reason === 'beat')
  const cuts = samples.filter((s) => s.reason === 'cut')
  const uniform = samples.filter((s) => s.reason === 'uniform')
  assert.equal(beats.length, 3, '3 个拍点应各取 1 帧')
  assert.equal(uniform.length, UNIFORM_SAMPLES, `均匀抽样应为 ${String(UNIFORM_SAMPLES)} 帧`)
  assert.ok(cuts.length > 0 && cuts.length <= 2 * CUT_OFFSETS_SEC.length, '入点与出点各取一组切点帧')

  // 拍点时刻 = 等分起点 + 0.3s（6s / 3 拍 ⇒ 0 / 2 / 4 ⇒ 0.3 / 2.3 / 4.3）。
  assert.deepEqual(beats.map((s) => s.timeSec), [0.3, 2.3, 4.3])
  assert.equal(BEAT_OFFSET_SEC, 0.3)
  assert.deepEqual([...CUT_OFFSETS_SEC], [-0.2, -0.1, 0, 0.1, 0.2])
  assert.match(beats[0].note, /拍点 1/u, '回执要能指回是哪个拍点')

  for (let i = 1; i < samples.length; i += 1) {
    assert.ok(samples[i].timeSec >= samples[i - 1].timeSec, '拼版图顺序必须是时间顺序')
  }
  for (const sample of samples) {
    assert.ok(sample.timeSec >= 0 && sample.timeSec <= 6, `取样越界：${String(sample.timeSec)}`)
  }
  assert.ok(samples.length <= MAX_REVIEW_CELLS, `格数 ${String(samples.length)} 超过上限 ${String(MAX_REVIEW_CELLS)}`)
})

test('T-33 采样计划：去重（同一时刻只占一格）+ 超上限时先丢均匀帧', () => {
  // 入点的 -0.2/-0.1/0 三个偏移都会被钳到 0s ⇒ 只留一格。
  const short = planSnapshotSamples({ durationSec: 1, beatCount: 0 })
  const atZero = short.filter((s) => s.timeSec === 0)
  assert.equal(atZero.length, 1, '0s 处应只有一格（钳位后去重）')
  assert.ok(short.length < 10, `1s 镜不该排出 ${String(short.length)} 格`)

  // 30 拍：拍点帧必须优先保留（它们是「入场落定」的唯一证据）。
  const heavy = planSnapshotSamples({ durationSec: 20, beatCount: 30 })
  assert.equal(heavy.length, MAX_REVIEW_CELLS, `应截到 ${String(MAX_REVIEW_CELLS)} 格`)
  const keptBeats = heavy.filter((s) => s.reason === 'beat').length
  assert.ok(keptBeats >= 20, `拍点帧被均匀帧挤掉了（只留 ${String(keptBeats)} 个）—— 优先级反了`)
})

test('T-33 采样计划：拍点时刻给了就用给的（不再等分），越界的拍点丢掉', () => {
  const samples = planSnapshotSamples({ durationSec: 5, beatTimes: [0, 1.2, 3.4, 9] })
  const beats = samples.filter((s) => s.reason === 'beat')
  assert.deepEqual(beats.map((s) => s.timeSec), [0.3, 1.5, 3.7], '9s 超出镜长应被丢弃')
})

test('T-33 网格与 argv：列固定 5、格宽 360、tile 用真形状、切点用 -ss 前置快抽', () => {
  assert.deepEqual(gridShape(20), { columns: GRID_COLUMNS, rows: 4 })
  assert.deepEqual(gridShape(25), { columns: 5, rows: 5 })
  assert.deepEqual(gridShape(26), { columns: 5, rows: 5 }, '超过 25 格不该再长出新行')
  assert.equal(CELL_WIDTH_PX, 360)

  const extract = extractFrameArgs('/tmp/a.mp4', 1.25, '/tmp/f.jpg')
  assert.ok(extract.indexOf('-ss') < extract.indexOf('-i'), '-ss 必须在 -i 之前（前置快抽）')
  assert.equal(extract[extract.indexOf('-ss') + 1], '1.250')
  assert.equal(extract[extract.indexOf('-frames:v') + 1], '1')
  // 回归守卫：必须显式 -c:v mjpeg（不能靠扩展名自动选编码器 —— 随包 ffmpeg 无 PNG 编码器）。
  assert.equal(extract[extract.indexOf('-c:v') + 1], 'mjpeg', '抽帧必须显式指定 mjpeg 编码器')
  assert.equal(extract.at(-1), '/tmp/f.jpg', '输出路径在最后，且扩展名为 .jpg')

  const montage = montageArgs('/tmp/f-%02d.jpg', '/tmp/out.jpg', { columns: 5, rows: 3 })
  const filter = montage[montage.indexOf('-vf') + 1]
  assert.match(filter, /scale=360:-2/u, '格宽必须 360（手机竖屏口径）')
  assert.match(filter, /tile=5x3/u)
  assert.equal(montage[montage.indexOf('-frames:v') + 1], '1', '拼版只出一张图')
  assert.equal(montage[montage.indexOf('-c:v') + 1], 'mjpeg', '拼版必须显式指定 mjpeg 编码器')
  assert.equal(montage.at(-1), '/tmp/out.jpg')
})

// ── CV-502 · N4 / Q3：2×2 @960px 大格图 + 「单格多少像素」写进回执 ──
test('N4 大格图取帧：等距挑 4 帧（含首尾），不足 4 帧就全用', () => {
  assert.equal(LARGE_SAMPLES, 4)
  assert.deepEqual(pickLargeSampleIndices(0), [])
  assert.deepEqual(pickLargeSampleIndices(3), [0, 1, 2])
  assert.deepEqual(pickLargeSampleIndices(10), [0, 3, 6, 9])
  assert.deepEqual(pickLargeSampleIndices(4), [0, 1, 2, 3])

  const montage = montageArgs('/tmp/f-%02d.jpg', '/tmp/large.jpg', { columns: 2, rows: 2 }, LARGE_CELL_WIDTH_PX)
  assert.match(montage[montage.indexOf('-vf') + 1], /scale=960:-2/u)
  assert.equal(LARGE_CELL_WIDTH_PX, 960)
})

test('T-33 真跑：3s 成片 ⇒ 一张真 JPEG 拼版图，宽度符合 5 列几何', { timeout: 120_000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wn-snapshot-run-'))
  const clip = join(dir, 'shot.mp4')
  const make = await runFfmpeg(resolveFfmpegPath(), [
    '-y', '-hide_banner', '-loglevel', 'error',
    '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=30',
    '-t', '3',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    clip,
  ], 60_000)
  assert.equal(make.code, 0, `素材生成失败：${make.stderr.slice(-200)}`)

  const outPath = join(dir, 'shot-snapshot.jpg')
  const largePath = join(dir, 'shot-snapshot-large.jpg')
  const review = await reviewShotSnapshot({
    sourcePath: clip, outPath, largeOutPath: largePath,
    sourceSize: { width: 640, height: 360 }, durationSec: 3, beatCount: 2,
  })
  assert.equal(review.ok, true, `拼版图没出：${review.note}`)
  assert.ok(existsSync(outPath), '成品图必须落到 outPath')
  assert.ok(isJpeg(await readFile(outPath)), '拼版图必须是真 JPEG 字节')
  assert.equal(review.extracted, review.samples.length, `抽帧有缺口：${review.note}`)
  assert.deepEqual(review.grid, gridShape(review.samples.length))
  assert.match(review.note, /拍点 2/u)

  // 真图尺寸：宽 = 5 格 × 360 + 两侧 margin 8×2 + 4 个 padding 8 ⇒ 1848。
  const probe = await runFfmpeg(resolveFfmpegPath(), ['-hide_banner', '-i', outPath], 30_000)
  const size = /,\s(\d{2,5})x(\d{2,5})/u.exec(probe.stderr)
  assert.ok(size !== null, `读不出拼版图尺寸：${probe.stderr.slice(-200)}`)
  assert.equal(Number(size[1]), GRID_COLUMNS * CELL_WIDTH_PX + 2 * 8 + (GRID_COLUMNS - 1) * 8)
  assert.ok(Number(size[2]) > 0)
  assert.ok((await stat(outPath)).size > 5000, '图太小，可能只贴了黑底')

  // N4：大格图真出来，宽 = 2 格 × 960 + margin/padding。
  assert.equal(review.largeMontagePath, largePath)
  assert.ok(existsSync(largePath), '大格图必须落盘')
  assert.ok(isJpeg(await readFile(largePath)), '大格图必须是真 JPEG 字节')
  assert.deepEqual(review.largeGrid, { columns: 2, rows: 2 })
  const largeProbe = await runFfmpeg(resolveFfmpegPath(), ['-hide_banner', '-i', largePath], 30_000)
  const largeSize = /,\s(\d{2,5})x(\d{2,5})/u.exec(largeProbe.stderr)
  assert.ok(largeSize !== null)
  assert.equal(Number(largeSize[1]), 2 * LARGE_CELL_WIDTH_PX + 2 * 8 + 8)
  assert.match(review.note, /大格图/u)
  // Q3：回执必须标注单格实际像素（缩略图看不清 ≠ 没问题）。
  assert.match(review.note, /小图单格 360px/u)
  assert.match(review.note, /大图单格 960px/u)
  assert.deepEqual(review.sourceSize, { width: 640, height: 360 })

  // 交付卡那行 + 旁车 json（人审入口，不含自动判定）。
  assert.match(snapshotReviewNote(review), /机器不判好坏/u)
  assert.match(snapshotReviewNote(review), /缩略图看不清 ≠ 没问题/u)
  const sidecar = await writeSnapshotManifest(outPath, review)
  assert.equal(sidecar, join(dir, 'shot-snapshot.json'), '旁车 json 从 .jpg 同目录派生')
  assert.ok(existsSync(sidecar))
  // 构成摘要：拍点帧一个都不能少；均匀帧可能因与拍点/切点撞时刻被去重，允许少 1–2 格。
  const counts = describeReasonCounts(review.samples)
  assert.match(counts, /拍点 2 \//u, `拍点帧不该被去重丢掉：${counts}`)
  const uniformKept = Number(/\u5747\u5300 (\d+)/u.exec(counts)?.[1] ?? '0')
  assert.ok(uniformKept >= UNIFORM_SAMPLES - 2, `均匀帧丢了太多：${counts}`)
})

test('T-33 失败不抛：源片不存在 ⇒ ok:false 且说明原因（一镜评审不该打断整条链）', { timeout: 60_000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'wn-snapshot-miss-'))
  const review = await reviewShotSnapshot({
    sourcePath: join(dir, 'nope.mp4'),
    outPath: join(dir, 'out.jpg'),
    durationSec: 2,
  })
  assert.equal(review.ok, false)
  assert.equal(review.montagePath, undefined)
  assert.match(review.note, /抽帧全部失败/u)
  assert.match(snapshotReviewNote(review), /未出图/u)
  assert.equal(existsSync(join(dir, 'out.jpg')), false, '失败时不该留下半张图')
})

// 回归守卫（真机 session-e6f1f0ed P1-1）：随包 ffmpeg 未编入 PNG 编码器，旧实现抽 .png
// 时 14/14 镜抽帧评审全失败。本用例直接拿随包二进制跑完整评审（抽帧 → 拼版 → 大格图），
// 若哪天又依赖 PNG 编码器，这里会当场转红。
test('P1-1 回归：无 PNG 编码器的随包 ffmpeg 也能出评审图（JPEG）', { timeout: 120_000 }, async (t) => {
  const ffmpeg = bundledFfmpeg()
  if (ffmpeg === undefined) {
    t.skip('未找到随包 ffmpeg（开发仓 dsh-plugin-desktop/build/ffmpeg 或 DSH_FFMPEG_DIR）')
    return
  }
  const dir = await mkdtemp(join(tmpdir(), 'wn-snapshot-bundled-'))
  const clip = join(dir, 'shot.mp4')
  const make = await runFfmpeg(ffmpeg, [
    '-y', '-hide_banner', '-loglevel', 'error',
    '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=30',
    '-t', '2',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    clip,
  ], 60_000)
  assert.equal(make.code, 0, `素材生成失败：${make.stderr.slice(-200)}`)

  const outPath = join(dir, 'shot-snapshot.jpg')
  const largePath = join(dir, 'shot-snapshot-large.jpg')
  const review = await reviewShotSnapshot({
    sourcePath: clip, outPath, largeOutPath: largePath,
    sourceSize: { width: 640, height: 360 }, durationSec: 2, beatCount: 2,
    ffmpegPath: ffmpeg,
  })
  assert.equal(review.ok, true, `随包 ffmpeg 没出评审图：${review.note}`)
  assert.equal(review.extracted, review.samples.length, `随包 ffmpeg 抽帧有缺口：${review.note}`)
  assert.ok(isJpeg(await readFile(outPath)), '小图必须是真 JPEG')
  assert.ok(isJpeg(await readFile(largePath)), '大格图必须是真 JPEG')
  assert.ok(review.largeMontagePath === largePath, '大格图路径应对上')
})
