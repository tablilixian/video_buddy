/**
 * T-21 多镜串接的判据（真 ffmpeg，不 mock）。
 *
 * 为什么坚持真 ffmpeg：这条任务的判据是「总时长 = 各镜之和 ±1 帧」「帧率仍 30、无重采样」——
 * 两条都只有真跑一遍 concat 才成立。假 ffmpeg 只能证明「我们调了 ffmpeg」，不能证明
 * 「它按 copy 接的」。素材用 `lavfi color` 现生（不落仓库、1.5s 就出结果）。
 */
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { dirname, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import '../lib/errors/catalog.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const LIB = resolve(HERE, '../lib/web-native')
const FFMPEG = resolve(HERE, '../lib/ffmpeg-run.js')

const {
  concatArgs, concatListContent, concatTimeline, escapeConcatPath, judgeConcatDuration, parseFfmpegFps,
  planTimeline, probeSegment, judgeSegmentReuse, judgeArtifactTier, SEGMENT_STALE_TOLERANCE_MS, TIMELINE_ROUTE_LABEL,
} = await import(join(LIB, 'timeline.js'))
const { resolveFfmpegPath, runFfmpeg } = await import(FFMPEG)

const FPS = 30
const SIZE = '320x180'

/** 用 lavfi 现生一段纯色片（0.5s / 30fps / h264）。 */
async function makeClip(dir, name, color, seconds = 0.5) {
  const path = join(dir, `${name}.mp4`)
  const run = await runFfmpeg(resolveFfmpegPath(), [
    '-y', '-hide_banner', '-loglevel', 'error',
    '-f', 'lavfi', '-i', `color=c=${color}:s=${SIZE}:r=${String(FPS)}`,
    '-t', String(seconds),
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    path,
  ], 60_000)
  assert.equal(run.code, 0, `素材生成失败：${run.stderr.slice(-300)}`)
  return path
}

test('T-21 一致性检查：尺寸/帧率不一致时点名到镜（不许把 ffmpeg 报错原样丢出来）', () => {
  // 用真存在的文件当 path：`planTimeline` 会查存在性（缺文件是必须报的 issue 之一）。
  const realPath = fileURLToPath(import.meta.url)
  const seg = (shotId, width, height, fps, durationSeconds) => ({ shotId, path: realPath, width, height, fps, durationSeconds })
  const mixed = planTimeline([seg('s1', 3840, 2160, 30, 6), seg('s2', 1920, 1080, 30, 6)])
  assert.equal(mixed.ok, false)
  assert.match(mixed.issues.join('；'), /s2.*尺寸.*1920×1080/u, '必须点名是哪一镜、差在哪')
  assert.match(mixed.issues.join('；'), /1x 降级/u, '要提示根因（降级镜），不是只报数字')

  const fpsMix = planTimeline([seg('s1', 1920, 1080, 30, 6), seg('s2', 1920, 1080, 25, 6)])
  assert.equal(fpsMix.ok, false)
  assert.match(fpsMix.issues.join('；'), /帧率 25/u)

  const empty = planTimeline([])
  assert.equal(empty.ok, false)
  assert.match(empty.issues[0], /空/u)

  const good = planTimeline([seg('s1', 1920, 1080, 30, 6), seg('s2', 1920, 1080, 30, 4.5)])
  assert.equal(good.ok, true, good.issues.join('；'))
  assert.equal(good.totalSeconds, 10.5)
})

test('T-21 时长判据按帧算容差：±1 帧放行，2 帧就判错', () => {
  const frame = 1 / FPS
  assert.equal(judgeConcatDuration(6, 6, FPS).ok, true)
  assert.equal(judgeConcatDuration(6, 6 + frame * 0.9, FPS).ok, true, '不到 1 帧的量化误差要放行')
  const over = judgeConcatDuration(6, 6 + frame * 2, FPS)
  assert.equal(over.ok, false)
  assert.equal(over.deltaFrames, 2)
  assert.match(over.detail, /\+2 帧/u)
  // 60fps 下同一秒差的帧数翻倍 —— 容差必须跟帧率走，不能写死 0.05s。
  // 同一秒差在 60fps 是 3 帧、在 30fps 是 1 帧 —— 容差必须跟帧率走，写死 0.05s 等于帧率越高越松。
  assert.equal(judgeConcatDuration(6, 6.05, 60).deltaFrames, 3)
  assert.equal(judgeConcatDuration(6, 6.05, FPS).deltaFrames, 1)
})

test('T-21 concat 参数：必须是 `-c copy`（零重编码），且不带音轨', () => {
  const args = concatArgs('/tmp/list.txt', '/tmp/out.mp4')
  assert.deepEqual(args.slice(args.indexOf('-c'), args.indexOf('-c') + 2), ['-c', 'copy'], '一旦换成 -c:v libx264 就是重编码，A/B 帧等价关系立刻断掉')
  assert.ok(args.includes('-an'), '音轨由 mux 阶段加，这里必须 -an')
  assert.equal(args[args.length - 1], '/tmp/out.mp4')
  assert.ok(args.includes('concat') && args.includes('0'), '要走 concat 解复用器且 -safe 0（绝对路径）')
})

test('T-21 concat 列表：路径里的单引号要按 ffconcat 规则转义', () => {
  assert.equal(escapeConcatPath(`/a/b's.mp4`), `/a/b'\\''s.mp4`)
  assert.equal(concatListContent(['/a/1.mp4', `/b'2.mp4`]), `file '/a/1.mp4'\nfile '/b'\\''2.mp4'\n`)
})

test('T-21 真串接：3 × 0.5s ⇒ 成片 1.5s ±1 帧、30fps 未重采样、列表文件用后即删', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cs-wn-timeline-'))
  try {
    const paths = [
      await makeClip(dir, 'a', 'red'),
      await makeClip(dir, 'b', 'green'),
      await makeClip(dir, 'c', 'blue'),
    ]
    const segments = []
    for (const [index, path] of paths.entries()) {
      segments.push(await probeSegment(`s${String(index + 1)}`, path, resolveFfmpegPath()))
    }
    // 探测本身要对：320×180 / 30fps / 0.5s。
    for (const segment of segments) {
      assert.equal(segment.width, 320)
      assert.equal(segment.height, 180)
      assert.equal(segment.fps, FPS, `帧率探测错：${String(segment.fps)}`)
      assert.ok(Math.abs(segment.durationSeconds - 0.5) < 0.1, `时长探测错：${String(segment.durationSeconds)}`)
    }

    const outputPath = join(dir, 'out', 'timeline.mp4')
    const result = await concatTimeline({ segments, outputPath, ffmpegPath: resolveFfmpegPath() })
    assert.equal(result.verdict.ok, true, result.verdict.detail)
    assert.ok(Math.abs(result.probedSeconds - 1.5) < 0.1, `成片时长 ${String(result.probedSeconds)}s`)
    assert.equal(result.width, 320)
    assert.equal(result.height, 180)
    assert.equal(result.fps, FPS, '成片帧率必须仍是 30（无重采样）')
    assert.ok(result.bytes > 1000)
    assert.match(TIMELINE_ROUTE_LABEL, /concat/u)

    // 列表文件是实现细节，用后必须删干净（交付目录里不该留 `.concat-*.txt`）。
    const leftovers = (await readdir(join(dir, 'out'))).filter((name) => name.startsWith('.concat-'))
    assert.deepEqual(leftovers, [])
    assert.equal(existsSync(outputPath), true)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('T-21 参数不一致要拒跑（而不是让 ffmpeg 吐一句看不清的错）', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cs-wn-timeline-bad-'))
  try {
    const a = await makeClip(dir, 'a', 'red')
    const segments = [
      await probeSegment('s1', a, resolveFfmpegPath()),
      { shotId: 's2', path: a, width: 1920, height: 1080, fps: FPS, durationSeconds: 0.5 },
    ]
    await assert.rejects(
      () => concatTimeline({ segments, outputPath: join(dir, 'x.mp4'), ffmpegPath: resolveFfmpegPath() }),
      /参数不一致|尺寸/u,
    )
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('T-21 帧率解析：认得 `30 fps` / `23.98 fps`，探不到返回 0', () => {
  assert.equal(parseFfmpegFps('  Stream #0:0: Video: h264, yuv420p, 320x180, 30 fps, 30 tbr'), 30)
  assert.equal(parseFfmpegFps('  Stream #0:0: Video: h264, yuv420p, 1920x1080, 23.98 fps'), 23.98)
  assert.equal(parseFfmpegFps('  Stream #0:0: Audio: aac, 44100 Hz'), 0)
})

// ── 2026-12-03 复查：时间轴只看「mp4 在不在」，改过稿的镜会拿旧画面拼片 ──
test('T-21 产物新鲜度：HTML 改过就必须重渲，不许拿旧 mp4 拼新片', () => {
  const t = 1_700_000_000_000
  assert.equal(judgeSegmentReuse({ mp4Exists: false }).reuse, false, '没成片必须渲')
  assert.match(judgeSegmentReuse({ mp4Exists: false }).note, /还没有成片/u)

  const fresh = judgeSegmentReuse({ mp4Exists: true, mp4MtimeMs: t, htmlMtimeMs: t - 60_000 })
  assert.equal(fresh.reuse, true, 'HTML 比成片旧 ⇒ 直接复用')
  assert.match(fresh.note, /复用/u)

  const stale = judgeSegmentReuse({ mp4Exists: true, mp4MtimeMs: t, htmlMtimeMs: t + 60_000 })
  assert.equal(stale.reuse, false, 'HTML 比成片新 ⇒ 必须重渲（旧画面拼进新片比缺文件更贵）')
  assert.match(stale.note, /重渲/u)

  // 同一次操作里的时间戳抖动（写到秒精度）不该判成「改过」。
  const jitter = judgeSegmentReuse({ mp4Exists: true, mp4MtimeMs: t, htmlMtimeMs: t + SEGMENT_STALE_TOLERANCE_MS - 1 })
  assert.equal(jitter.reuse, true, '容差内的抖动不算改稿')

  // 时间读不到就退回「复用」—— 判不出时不许假装判过。
  assert.equal(judgeSegmentReuse({ mp4Exists: true }).reuse, true)
})

// ── CV-502 · J4：现成 mp4 是哪一档，只能按分辨率推断 ──
test('J4 档位推断：画幅 1x = 草稿/降级，2x = 正式，其它判不出', () => {
  const canvas = { width: 1920, height: 1080 }
  assert.equal(judgeArtifactTier({ width: 1920, height: 1080 }, canvas).tier, 'draft')
  assert.equal(judgeArtifactTier({ width: 3840, height: 2160 }, canvas).tier, 'full')
  assert.equal(judgeArtifactTier({ width: 0, height: 0 }, canvas).tier, 'unknown')
  assert.equal(judgeArtifactTier({ width: 1600, height: 900 }, canvas).tier, 'unknown')
  // 判不出时必须是 unknown（调用方据此「不升级、只提示」），不能猜成草稿去无谓重渲。
  assert.match(judgeArtifactTier({ width: 1600, height: 900 }, canvas).note, /判不出/u)
  assert.match(judgeArtifactTier({ width: 1920, height: 1080 }, canvas).note, /1x/u)
  assert.match(judgeArtifactTier({ width: 3840, height: 2160 }, canvas).note, /2x/u)
})

// ── CV-502 · S2：只改 data.json / tokens.css 的镜，旧 mp4 不能复用 ──
//
// 渲染注入读的是盘上 data.json、样式读的是 tokens.css：改一句文案、换一个全局色，
// index.html 一个字节都不动，画面却变了。旧判定只比 index.html ⇒ 这类镜被当成
// 「复用现成成片」拼进新片，回执写着复用，用户看到的是上一版的文字。
test('S2 产物新鲜度：data.json 或 tokens.css 比成片新 ⇒ 重渲，回执点名改过的是哪份文件', () => {
  const t = 1_700_000_000_000
  const base = { mp4Exists: true, mp4MtimeMs: t, htmlMtimeMs: t - 60_000 }

  const dataStale = judgeSegmentReuse({ ...base, dataMtimeMs: t + 60_000 })
  assert.equal(dataStale.reuse, false, '只改文案（data.json）也必须重渲')
  assert.match(dataStale.note, /data\.json/u, '要点名是 data.json 改过')

  const tokensStale = judgeSegmentReuse({ ...base, tokensMtimeMs: t + 60_000 })
  assert.equal(tokensStale.reuse, false, '只换全局色（tokens.css）也必须重渲')
  assert.match(tokensStale.note, /tokens\.css/u)

  const both = judgeSegmentReuse({ ...base, dataMtimeMs: t + 60_000, tokensMtimeMs: t + 60_000 })
  assert.equal(both.reuse, false)
  assert.match(both.note, /data\.json、tokens\.css/u, '两份都改过要一起点名')

  // 反向对照：三份源文件都不比成片新 ⇒ 复用；容差内的抖动不算改稿。
  const fresh = judgeSegmentReuse({ ...base, dataMtimeMs: t - 1_000, tokensMtimeMs: t + SEGMENT_STALE_TOLERANCE_MS - 1 })
  assert.equal(fresh.reuse, true, `都没改过不该重渲：${fresh.note}`)
  assert.match(fresh.note, /复用现成成片/u)

  // index.html 的时间读不到时，仍按 data.json / tokens.css 判（判得出就判，不整体放弃）。
  const noHtmlTime = judgeSegmentReuse({ mp4Exists: true, mp4MtimeMs: t, dataMtimeMs: t + 60_000 })
  assert.equal(noHtmlTime.reuse, false)
  // 一份源文件的时间都没有 ⇒ 判不出，照旧复用（不假装判过）。
  const nothingComparable = judgeSegmentReuse({ mp4Exists: true, mp4MtimeMs: t })
  assert.equal(nothingComparable.reuse, true)
  assert.match(nothingComparable.note, /时间不可比/u)
})
