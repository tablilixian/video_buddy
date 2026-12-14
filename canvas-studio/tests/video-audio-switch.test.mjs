/**
 * 「音频」开关必须真的生效：关 ⇒ 产物落盘后去音轨。
 *
 * 为什么不是「发个参数就完事」：后端没有这个字段（业务 API 视频 operation 的
 * input 白名单只有 prompt/aspect/megapixels/duration，`generate_audio` 是未知字段
 * ⇒ 400），且实测**不传字段也产出原生音轨**（docs/av-timeline-plan.md §4.5）。
 * 所以「关」只能在自己的产物上落地：流拷贝摘音轨（`src/video-audio-strip.ts`）。
 *
 * 本文件两层：
 * 1. 纯判定 `shouldStripAudio`（结算段与测试共用同一口径，不碰 IO）；
 * 2. **真 ffmpeg 端到端**：造一个带音轨的小 mp4 → 去音轨 → 断言音轨真的没了、
 *    视频流仍在、时长没变。本机没有 ffmpeg 时跳过（不把环境缺失伪装成失败）。
 *
 * 反向变异锚：
 * ① `generateAudio === false` 改成 `=== true` → 断言 1 红；
 * ② `isVideo &&` 去掉 → 断言 1 红（图像产物不该进这条路径）；
 * ③ 去掉 `-map 0:v:0` → 端到端红（默认映射会把音轨一起拷回来）。
 *    **注意**：删 `-an` 不会红 —— 有 `-map 0:v:0` 时它本来就选不到音频流，
 *    `-an` 只是第二道保险。所以别把「删 -an 会红」写进结论（本轮实测过）。
 *
 * 运行：corepack yarn build && corepack yarn test:smoke
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const lib = (name) => import(`../lib/${name}`)

test('shouldStripAudio：只有「视频 + 显式 false」才去音轨', async () => {
  const { shouldStripAudio } = await lib('video-audio-strip.js')
  assert.equal(shouldStripAudio({ isVideo: true, generateAudio: false }), true, '视频 + false = 去音轨')
  assert.equal(shouldStripAudio({ isVideo: true, generateAudio: true }), false, 'true 是「保留」，不是去音轨')
  // 缺省 ≠ 静音：后端不传字段也产出原生音轨，所以 undefined 必须保留。
  assert.equal(shouldStripAudio({ isVideo: true }), false, '缺省必须保留（默认有声）')
  assert.equal(shouldStripAudio({ isVideo: true, generateAudio: undefined }), false, '显式 undefined 同样保留')
  assert.equal(shouldStripAudio({ isVideo: false, generateAudio: false }), false, '图像产物没有音轨可去，不许进这条路径')
})

test('结算段接线：只对视频 + generateAudio=false 触发去音轨，且发生在资产记账之前', async () => {
  const source = await readFile(new URL('../src/generate.ts', import.meta.url), 'utf8')
  assert.match(source, /if \(shouldStripAudio\(\{ isVideo,/, '结算段必须用同一个纯判定（别在这里另写一遍条件）')
  assert.match(source, /bytes = stripped\.bytes/, '去音轨后必须换掉用于落盘/记账的字节')
  assert.match(source, /if \(stripped\.note !== undefined\) warnings\.push\(stripped\.note\)/, '结果说明必须回流用户（静默保留音轨是最难查的坑）')
  // 只在 `persistGeneratedAsset` 函数体内比先后：generate.ts 里另有一处
  // recordAssetHistory（:899 的图像路径），全文件 indexOf 会跨函数误判。
  const fnAt = source.indexOf('async function persistGeneratedAsset(')
  assert.ok(fnAt > 0, '找不到共享结算函数')
  const body = source.slice(fnAt, source.indexOf('async function', fnAt + 10) > 0
    ? source.indexOf('async function', fnAt + 10)
    : source.length)
  const stripAt = body.indexOf('await stripAudioTrack(')
  const recordAt = body.indexOf('await recordAssetHistory(')
  assert.ok(stripAt > 0, '结算段必须调用去音轨')
  assert.ok(recordAt > 0, '结算段必须有资产记账')
  assert.ok(stripAt < recordAt, '去音轨必须在资产记账之前，资产账的字节大小才是真值')
})

test('供应商层不再喊「参数未生效」：口径只在结算段说一次', async () => {
  const business = await readFile(new URL('../src/providers/business.ts', import.meta.url), 'utf8')
  const fal = await readFile(new URL('../src/providers/fal.ts', import.meta.url), 'utf8')
  // 锁旧**文案字面量**，不锁「参数未生效」这个词：注释里解释「不再回那句」时
  // 必然会写到它，按词断言就会把自己绊红（本轮踩过一次）。
  assert.doesNotMatch(business, /当前后台版本不支持音轨开关/, '旧文案已失效 —— 静音现在真的会发生，再说「未生效」就是假话')
  assert.doesNotMatch(fal, /如需静音请在提示词里写明/, '静音不再靠提示词，改由结算段去音轨')
})

test('真 ffmpeg：带音轨的 mp4 去音轨后只剩视频流，时长不变', async (t) => {
  let resolveFfmpegPath, runFfmpeg, probeMediaInfo, parseFfmpegStreams, stripAudioTrack
  try {
    ({ resolveFfmpegPath, runFfmpeg, probeMediaInfo, parseFfmpegStreams } = await lib('ffmpeg-run.js'))
    ;({ stripAudioTrack } = await lib('video-audio-strip.js'))
    resolveFfmpegPath()
  } catch {
    t.skip('本机没有可用 ffmpeg，跳过端到端（纯判定与接线断言已覆盖）')
    return
  }

  const dir = await mkdtemp(join(tmpdir(), 'cs-audio-strip-'))
  const ffmpeg = resolveFfmpegPath()
  const input = join(dir, 'with-audio.mp4')
  try {
    // 1s 彩条 + 1s 正弦音：标准 lavfi 造样本，无外部素材依赖。
    const made = await runFfmpeg(ffmpeg, [
      '-y', '-f', 'lavfi', '-i', 'testsrc=size=160x90:rate=24:duration=1',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', input,
    ], 60_000)
    assert.equal(made.code, 0, `造样本失败：${made.stderr.slice(-200)}`)

    const before = parseFfmpegStreams((await runFfmpeg(ffmpeg, ['-i', input], 60_000)).stderr)
    assert.equal(before.hasAudio, true, '样本必须带音轨，否则这条测试什么都没验')
    const beforeInfo = await probeMediaInfo(input, ffmpeg)

    const bytes = await readFile(input)
    const outcome = await stripAudioTrack({ path: input, bytes })
    assert.equal(outcome.stripped, true, `必须真的摘掉音轨，note=${String(outcome.note)}`)
    assert.ok(outcome.bytes.length > 0, '结果字节不能为空')
    assert.notEqual(outcome.bytes.length, bytes.length, '字节数必然变化（音轨没了）')

    const after = parseFfmpegStreams((await runFfmpeg(ffmpeg, ['-i', input], 60_000)).stderr)
    assert.equal(after.hasAudio, false, '落盘文件必须真的没有音轨了（不是只改了返回值）')
    assert.equal(after.width, before.width, '视频流必须还在（-map 0:v:0 不能把画面弄丢）')
    const afterInfo = await probeMediaInfo(input, ffmpeg)
    assert.ok(Math.abs(beforeInfo.duration - afterInfo.duration) < 0.2,
      `时长不该被改（${beforeInfo.duration} → ${afterInfo.duration}）——流拷贝不改时间基`)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
