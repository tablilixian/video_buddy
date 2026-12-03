/**
 * T-23 混音判据：响度 −16±1 LUFS / 真峰 ≤ −2 dBTP，画面零重编码。
 *
 * 真 ffmpeg 跑：素材用 lavfi 现生（纯色画面 + 正弦旁白 + 低电平 BGM），
 * 只有真跑才能发现「BGM 比画面短 ⇒ 成片被 -shortest 砍短」这类事故。
 */
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import '../lib/errors/catalog.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const LIB = resolve(HERE, '../lib/web-native')
const FF = resolve(HERE, '../lib/ffmpeg-run.js')

const {
  LUFS_TOLERANCE_LU, TRUE_PEAK_LIMIT_DBTP, judgeLoudness, muxArgs, muxWebNativeFilm, planMux,
} = await import(join(LIB, 'mux.js'))
const { probeLoudness, resolveFfmpegPath, runFfmpeg } = await import(FF)

const FFMPEG = resolveFfmpegPath()
const FILM_SECONDS = 3

async function clip(dir, name, args) {
  const path = join(dir, `${name}.mp4`)
  const run = await runFfmpeg(FFMPEG, ['-y', '-hide_banner', '-loglevel', 'error', ...args, path], 60_000)
  assert.equal(run.code, 0, `素材失败：${run.stderr.slice(-300)}`)
  return path
}

async function audio(dir, name, args, ext = 'm4a') {
  const path = join(dir, `${name}.${ext}`)
  const run = await runFfmpeg(FFMPEG, ['-y', '-hide_banner', '-loglevel', 'error', ...args, path], 60_000)
  assert.equal(run.code, 0, `音频失败：${run.stderr.slice(-300)}`)
  return path
}

test('T-23 混音参数：画面 -c:v copy（不重编码）、音轨 loudnorm 到 −16/−2、BGM 尾部淡出', () => {
  const args = muxArgs({
    videoPath: '/v.mp4', outputPath: '/o.mp4', filmSeconds: 6,
    narrationPath: '/vo.m4a', bgmPath: '/bgm.m4a', bgmSeconds: 5,
  })
  const copy = args.indexOf('-c:v')
  assert.deepEqual(args.slice(copy, copy + 2), ['-c:v', 'copy'], '画面必须零重编码（帧等价不许被二次量化）')
  const filter = String(args[args.indexOf('-filter_complex') + 1])
  assert.match(filter, /loudnorm=I=-16:TP=-2/u, '响度必须按交付口径对齐')
  assert.match(filter, /apad=whole_dur=6\.000/u, '音轨要补到成片长度（否则 -shortest 会砍片）')
  assert.match(filter, /afade=t=out:st=4\.000:d=1/u, '淡出起点要落在 BGM 尾部（st=0 等于没有 BGM）')
  assert.ok(!args.includes('-shortest'), '不能靠 -shortest 对齐（它按最短输出流砍）')
})

test('T-23 混音参数：只有旁白时不走 amix（少一层增益损耗）', () => {
  const args = muxArgs({ videoPath: '/v.mp4', outputPath: '/o.mp4', filmSeconds: 4, narrationPath: '/vo.m4a' })
  const filter = String(args[args.indexOf('-filter_complex') + 1])
  assert.doesNotMatch(filter, /amix/u)
  assert.match(filter, /loudnorm/u)
  assert.match(filter, /apad=whole_dur=4\.000/u)
})

test('T-23 入参判定：音源全缺 / 时长为 0 直接拒；BGM 短于成片只告警', () => {
  assert.equal(planMux({ filmSeconds: 6 }).ok, false)
  assert.match(planMux({ filmSeconds: 6 }).issues[0], /旁白与 BGM 都没给/u)
  assert.equal(planMux({ filmSeconds: 0, bgmPath: '/b.m4a' }).ok, false)
  const short = planMux({ filmSeconds: 10, bgmPath: '/b.m4a', bgmSeconds: 6 })
  assert.equal(short.ok, true)
  assert.match(short.warnings.join('；'), /BGM 短于成片/u)
  assert.equal(planMux({ filmSeconds: 6, bgmPath: '/b.m4a', bgmVolume: 0 }).ok, false)
})

test('T-23 响度判据：−16±1 放行、超 1 LU 判红、无音轨判红、未测得不当达标', () => {
  assert.equal(judgeLoudness({ hasAudio: true, lufs: -16, truePeakDbtp: -3 }).ok, true)
  assert.equal(judgeLoudness({ hasAudio: true, lufs: -15.2, truePeakDbtp: -3 }).ok, true)
  const loud = judgeLoudness({ hasAudio: true, lufs: -13.5, truePeakDbtp: -3 })
  assert.equal(loud.ok, false)
  assert.match(loud.issues.join('；'), /超出 -16±1 LU/u)
  assert.equal(judgeLoudness({ hasAudio: true, lufs: -16, truePeakDbtp: -0.5 }).ok, false, '削波必须判红')
  assert.equal(judgeLoudness({ hasAudio: false }).ok, false)
  assert.equal(judgeLoudness({ hasAudio: true }).ok, false, '测不到不许当达标')
  assert.equal(LUFS_TOLERANCE_LU, 1)
  assert.equal(TRUE_PEAK_LIMIT_DBTP, -2)
})

test('T-23 真混音：BGM 比画面短也不会把成片砍短，响度朝 −16 收敛', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cs-wn-mux-'))
  try {
    const video = await clip(dir, 'v', [
      '-f', 'lavfi', '-i', `color=c=navy:s=320x180:r=30`, '-t', String(FILM_SECONDS),
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    ])
    // 旁白：-16 dB 左右的正弦（音量小，loudnorm 要往上拉）
    const voice = await audio(dir, 'vo', [
      '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=2',
      '-af', 'volume=0.3', '-c:a', 'aac', '-b:a', '128k',
    ])
    // BGM：只有 1.5s（比画面短），低电平
    const bgm = await audio(dir, 'bgm', [
      '-f', 'lavfi', '-i', 'sine=frequency=220:sample_rate=48000:duration=1.5',
      '-af', 'volume=0.15', '-c:a', 'aac', '-b:a', '128k',
    ])
    const outputPath = join(dir, 'out.mp4')
    const result = await muxWebNativeFilm({
      videoPath: video, outputPath, filmSeconds: FILM_SECONDS,
      narrationPath: voice, bgmPath: bgm, bgmSeconds: 1.5, ffmpegPath: FFMPEG,
    })
    assert.equal(existsSync(outputPath), true)

    // ① 成片时长必须还是 3s —— 这条挡的就是「BGM 短 ⇒ -shortest 砍片」。
    const probe = await runFfmpeg(FFMPEG, ['-hide_banner', '-i', outputPath], 30_000)
    const duration = /Duration:\s*(\d+):(\d{2}):(\d{2})\.(\d+)/u.exec(probe.stderr)
    const seconds = duration === null ? 0 : Number(duration[3]) + Number(`0.${duration[4]}`)
    assert.ok(Math.abs(seconds - FILM_SECONDS) < 0.15, `成片时长 ${String(seconds)}s（应 ≈ ${String(FILM_SECONDS)}s）`)

    // ② 真响度复测：loudnorm 生效（朝 -16 收敛），且真峰不超上限。
    const loud = await probeLoudness(outputPath, FFMPEG)
    assert.equal(loud.hasAudio, true)
    assert.ok(loud.lufs !== undefined, '必须测得响度')
    assert.ok(loud.lufs > -17.5 && loud.lufs < -14.5, `响度 ${String(loud.lufs)} LUFS 未朝 -16 收敛`)
    assert.ok((loud.truePeakDbtp ?? 0) <= TRUE_PEAK_LIMIT_DBTP + 0.5, `真峰 ${String(loud.truePeakDbtp)} dBTP 超上限`)
    assert.equal(result.verdict.ok, true, `判定未过：${result.verdict.issues.join('；')}（${result.verdict.detail}）`)

    // ③ 画面没被重编码：成片体积应接近源画面（音轨只占很小一部分）。
    const size = (await stat(outputPath)).size
    const videoSize = (await stat(video)).size
    assert.ok(size > videoSize * 0.8, `成片 ${String(size)}B 明显小于源画面 ${String(videoSize)}B —— 疑似重编码或丢帧`)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

// ── 2026-12-03 复查：注释写着「比画长要报」，代码只判了 BGM 短，旁白超长无人管 ──
// `amix duration=longest` + `-c:v copy` ⇒ 容器时长跟着音轨走，成片被拖长、画面末帧冻结，
// 而回执只说「混音成功」。
test('T-23 旁白比成片长：拒（拖长成片 + 末帧冻结），不是「留白」', () => {
  const bad = planMux({ filmSeconds: 10, narrationPath: '/vo.m4a', narrationSeconds: 15 })
  assert.equal(bad.ok, false, '旁白长于成片必须拒')
  assert.match(bad.issues.join('；'), /长于成片/u)
  assert.match(bad.issues.join('；'), /裁旁白|补足画面/u, '拒绝理由要给修法')

  // 旁白略短 / 等长是正常形态（说完就静，D6）——闸不能把它挡在门外。
  assert.equal(planMux({ filmSeconds: 10, narrationPath: '/vo.m4a', narrationSeconds: 9.8 }).ok, true)
  // 探不到时长就不判（探不到 ≠ 超长）。
  assert.equal(planMux({ filmSeconds: 10, narrationPath: '/vo.m4a' }).ok, true)
})
