import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const LIB = resolve(HERE, '../lib')

const { parseEncoderList, pickEncoder, probeEncoders, encoderProbeFallback, encoderArgs, ENCODER_PRIORITY, DEFAULT_ENCODER } =
  await import(join(LIB, 'web-native/encoder-probe.js'))
const { resolveFfmpegPath } = await import(join(LIB, 'ffmpeg-run.js'))
import '../lib/errors/catalog.js'

/** 真实 `ffmpeg -encoders` 的片段（含音频行、字幕行、缩进行，验证只挑视频行）。 */
const SAMPLE = [
  'Encoders:',
  ' V..... = Video',
  ' A..... = Audio',
  ' S..... = Subtitle',
  ' .F.... = Frame-level multithreading',
  ' ------',
  ' V....D libx264              libx264 H.264 / AVC / MPEG-4 AVC / MPEG-4 part 10 (codec h264)',
  ' V....D libx264rgb           libx264rgb H.264 / AVC / MPEG-4 AVC / MPEG-4 part 10 RGB (codec h264)',
  ' V....D h264_videotoolbox    VideoToolbox H.264 Encoder (codec h264)',
  ' V....D hevc_videotoolbox    VideoToolbox H.265 Encoder (codec hevc)',
  ' A....D aac                  AAC (Advanced Audio Coding)',
  ' S..... srt                  SubRip subtitle',
  ' V....D h264_nvenc           NVIDIA NVENC H.264 encoder (codec h264)',
].join('\n')

test('T-15 解析：只收视频编码器（音频/字幕行不能混进来）', () => {
  const names = parseEncoderList(SAMPLE)
  assert.ok(names.has('libx264'))
  assert.ok(names.has('h264_videotoolbox'))
  assert.ok(names.has('h264_nvenc'))
  assert.equal(names.has('aac'), false, 'aac 是音频编码器')
  assert.equal(names.has('srt'), false, 'srt 是字幕编码器')
  assert.equal(names.has('= Video'), false, '表头行不能被当成编码器名')
})

test('T-15 选择：默认走 libx264（H5 实测硬件编码无吞吐优势，crf 可控更重要）', () => {
  assert.equal(DEFAULT_ENCODER, 'libx264')
  const verdict = pickEncoder(parseEncoderList(SAMPLE))
  assert.equal(verdict.encoder, 'libx264')
  assert.equal(verdict.probed, true)
  assert.equal(verdict.fallbackFrom, undefined)
  assert.match(verdict.detail, /默认/u)
})

test('T-15 选择：指定硬件编码可用则用它；不可用则回落并留痕', () => {
  const names = parseEncoderList(SAMPLE)

  const hw = pickEncoder(names, 'h264_videotoolbox')
  assert.equal(hw.encoder, 'h264_videotoolbox')
  assert.equal(hw.fallbackFrom, undefined)
  assert.match(hw.detail, /指定/u)

  // 伪造「随包 ffmpeg 没编 videotoolbox」：只剩 libx264。
  const bare = parseEncoderList(' V....D libx264              libx264 H.264 (codec h264)')
  const fallback = pickEncoder(bare, 'h264_videotoolbox')
  assert.equal(fallback.encoder, 'libx264')
  assert.equal(fallback.fallbackFrom, 'h264_videotoolbox', '回落到哪来必须留在回执里')
  assert.match(fallback.detail, /不阻断渲染/u)
})

test('T-15 选择：可用列表按优先级排序（便于回执与日志比对）', () => {
  const verdict = pickEncoder(parseEncoderList(SAMPLE))
  assert.deepEqual(verdict.available, ['h264_videotoolbox', 'h264_nvenc', 'libx264'])
  assert.deepEqual([...ENCODER_PRIORITY], ['h264_videotoolbox', 'h264_nvenc', 'h264_qsv', 'libx264'])
})

test('T-15 探测：真跑本机 ffmpeg，探出 libx264（本机 homebrew 还有 videotoolbox）', async () => {
  const ffmpegPath = resolveFfmpegPath()
  assert.ok(existsSync(ffmpegPath), `ffmpeg 不存在：${ffmpegPath}`)
  const probe = await probeEncoders(ffmpegPath)
  assert.equal(probe.probed, true, probe.detail)
  assert.ok(probe.available.includes('libx264'), `未探到 libx264：${probe.detail}`)
  assert.equal(probe.encoder, 'libx264', '默认编码器不因探测到硬件编码而改变')
  // 本机 homebrew 的 ffmpeg 已知带 videotoolbox；若某天没有，这里是告警不是失败。
  if (!probe.available.includes('h264_videotoolbox')) {
    console.warn('[T-15] 本机 ffmpeg 未编入 h264_videotoolbox —— 与预检记录（homebrew 有）不符，需复核')
  }
})

test('T-15 探测失败不阻断：ffmpeg 跑不起来时回落 libx264 且 probed=false', async () => {
  const probe = await probeEncoders('/nonexistent/ffmpeg', { timeoutMs: 1000 })
  assert.equal(probe.probed, false)
  assert.equal(probe.encoder, 'libx264', '探测失败也只能回落，不能抛给渲染主链路')
  assert.equal(probe.available.length, 0)
  assert.match(probe.detail, /探测失败/u)
  assert.match(probe.detail, /不阻断渲染/u)
})

test('T-15 探测空输出：解析不到任何编码器行也算失败（不许当成「零可用」硬选）', async () => {
  const probe = await probeEncoders('ffmpeg', { run: async () => ({ stdout: 'Encoder:\n', stderr: '' }) })
  assert.equal(probe.probed, false)
  assert.equal(probe.encoder, 'libx264')
  assert.match(probe.detail, /没有任何视频编码器行/u)
})

test('T-15 参数：videotoolbox 不用 -crf（它按 -b:v 走，-crf 会被忽略）', () => {
  const vt = encoderArgs('h264_videotoolbox', { crf: '18' })
  assert.equal(vt.includes('-crf'), false, 'videotoolbox 不认 -crf，写了等于没设质量')
  assert.ok(vt.includes('-b:v'))
  assert.ok(vt.includes('-allow_sw'), '没有硬编的机器要能退回软编而不是直接失败')
  assert.deepEqual(vt.slice(0, 2), ['-c:v', 'h264_videotoolbox'])

  const sw = encoderArgs('libx264', { crf: '18' })
  assert.ok(sw.includes('-crf'))
  assert.equal(sw[sw.indexOf('-crf') + 1], '18')
  assert.ok(sw.includes('yuv420p'), 'yuv420p 是成片兼容性底线（WN-09 禁音轨后唯一容器约束）')

  const nv = encoderArgs('h264_nvenc', { crf: '18' })
  assert.ok(nv.includes('-cq'), 'nvenc 的质量参数是 -cq，不是 -crf')
  assert.equal(nv.includes('-crf'), false)
})

test('T-15 回执形状：fallback 也带 detail（日志里要能查出为什么没用硬件）', () => {
  const fallback = encoderProbeFallback('模拟超时')
  assert.equal(fallback.probed, false)
  assert.equal(fallback.encoder, 'libx264')
  assert.match(fallback.detail, /模拟超时/u)
})
