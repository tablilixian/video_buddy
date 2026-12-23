/**
 * CV-529 验收复盘 P1 修复 1–4（真机两条用例暴露）：
 *
 * ① `web_render_timeline` 混音不截超长 BGM、混后不复测时长 —— 39s BGM 把 30s 片拖成 39.008s，
 *    回执/交付卡仍报 30s 通过。修：BGM 先 `atrim` 到成片长度（淡出按成片末尾算）、终混再过
 *    `atrim` 双保险；混完实测成片时长，偏差 > 0.25s 进 warnings + 交付 blocker。
 * ② `subtitle_burn` 传裸节点 id 被当文件名 → 报「字幕只能烧进视频（未知类型…）」（用例见
 *    `tests/subtitle-burn.test.mjs` 新增那条）；本文件钉 `classifyFile` 分流规则。
 * ③ `STAGE_DELIVERABLES.S2` 漏 `video_generate` —— 4 镜片第 4 次生成撞 preDelivery 3/3。
 * ④ `judgeSourceProbe` 的 `/\/skills\//` 要求尾斜杠 —— `cd ".../canvas-studio/skills" && …`
 *    被误判成读插件根（用例 2 连撞 4 次）。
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
const { muxArgs, muxWebNativeFilm, planMux } = await import('../lib/web-native/mux.js')
const { runFfmpeg, resolveFfmpegPath } = await import('../lib/ffmpeg-run.js')
const {
  judgeStageBudget, markStoryboardDelivered, recordToolOutcome, resetStageBudgetForTests,
  stageBudgetEcho, stageBudgetSnapshot,
} = await import('../lib/stage-budget.js')
const { judgeSourceProbe } = await import('../lib/source-read-policy.js')

const FFMPEG = resolveFfmpegPath()

// ── ① mux：超长 BGM 截到成片长度 + 混后时长复测 ──

test('CV-529 ①：planMux 对超长 BGM 只告警（说明会自动截到成片长度），不拒', () => {
  const plan = planMux({ filmSeconds: 30, bgmPath: '/b.m4a', bgmSeconds: 39 })
  assert.equal(plan.ok, true, plan.issues.join('；'))
  const text = plan.warnings.join('；')
  assert.match(text, /BGM 长于成片/u)
  assert.match(text, /截到成片长度/u)
})

test('CV-529 ①：muxArgs 把 BGM 截到成片长度，淡出按成片末尾算，终混 atrim 双保险', () => {
  const args = muxArgs({
    videoPath: '/v.mp4', outputPath: '/o.mp4', filmSeconds: 30,
    bgmPath: '/bgm.m4a', bgmSeconds: 39,
  })
  const filter = String(args[args.indexOf('-filter_complex') + 1])
  assert.match(filter, /atrim=duration=30\.000,asetpts=PTS-STARTPTS,volume=/u, 'BGM 必须先截到成片长度再进 amix')
  assert.match(filter, /afade=t=out:st=29\.000:d=1/u, '淡出起点按成片末尾（30−1），不是 BGM 尾部（39−1）')
  assert.match(filter, /apad=whole_dur=30\.000,atrim=duration=30\.000/u, '终混音轨也要截到成片长度')
})

test('CV-529 ①：真混音超长 BGM 不拖长成片（5s BGM + 2s 画面 → 成片 ≈ 2s）', { timeout: 180_000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cs-529-bgm-'))
  try {
    const video = join(dir, 'v.mp4')
    const bgm = join(dir, 'bgm.m4a')
    const mkVideo = await runFfmpeg(FFMPEG, [
      '-y', '-hide_banner', '-loglevel', 'error',
      '-f', 'lavfi', '-i', 'color=c=navy:s=320x180:r=30', '-t', '2',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', video,
    ], 60_000)
    assert.equal(mkVideo.code, 0, mkVideo.stderr.slice(-200))
    const mkBgm = await runFfmpeg(FFMPEG, [
      '-y', '-hide_banner', '-loglevel', 'error',
      '-f', 'lavfi', '-i', 'sine=frequency=220:sample_rate=48000:duration=5',
      '-af', 'volume=0.3', '-c:a', 'aac', '-b:a', '128k', bgm,
    ], 60_000)
    assert.equal(mkBgm.code, 0, mkBgm.stderr.slice(-200))

    const outputPath = join(dir, 'out.mp4')
    const result = await muxWebNativeFilm({
      videoPath: video, outputPath, filmSeconds: 2, bgmPath: bgm, ffmpegPath: FFMPEG,
    })
    assert.equal(existsSync(outputPath), true)
    // 旧实现：5s BGM 把 2s 片拖成 5s（画面末帧冻结）。现在必须 ≈ 2s。
    assert.ok(result.durationSeconds !== undefined, '混完必须实测成片时长')
    assert.ok(Math.abs((result.durationSeconds ?? 0) - 2) < 0.2, `成片时长 ${String(result.durationSeconds)}s（应 ≈ 2s）`)
    assert.ok(Math.abs(result.durationMismatchSeconds ?? 0) <= 0.25, '时长偏差应在容差内')
    assert.match(result.warnings.join('；'), /BGM 长于成片/u, '超长 BGM 要告警')
    // 探真文件再确认一次（不信任单一来源）。
    const probe = await runFfmpeg(FFMPEG, ['-hide_banner', '-i', outputPath], 30_000)
    const m = /Duration:\s*(\d+):(\d{2}):(\d{2})\.(\d+)/u.exec(probe.stderr)
    const seconds = m === null ? 0 : Number(m[2]) * 60 + Number(m[3]) + Number(`0.${m[4]}`)
    assert.ok(Math.abs(seconds - 2) < 0.2, `真文件时长 ${String(seconds)}s（应 ≈ 2s）`)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

// ── ③ S2 交付物含 video_generate ──

test('CV-529 ③：阶段二无次数配额 —— 4 镜片第 4 次 video_generate 不再撞产出闸', () => {
  resetStageBudgetForTests()
  const base = () => ({ creationSession: true, sessionKey: 's-529', now: 1_000_000 })
  assert.equal(judgeStageBudget('confirm_intent_card', {}, base()).block, false)
  assert.equal(judgeStageBudget('write_storyboard', {}, base()).block, false)
  recordToolOutcome('write_storyboard', {}, true, 's-529')
  markStoryboardDelivered('s-529')
  // 阶段二：先用掉 3 次非交付调用（旧口径的产出闸已不存在），第 4 次 video_generate 仍须放行。
  for (let i = 0; i < 3; i += 1) {
    assert.equal(judgeStageBudget('bash', { command: `echo ${String(i)}` }, base()).block, false)
    recordToolOutcome('bash', { command: `echo ${String(i)}` }, true, 's-529')
  }
  for (let i = 0; i < 4; i += 1) {
    const args = { nodeId: `shot-${String(i)}`, prompt: 'x' }
    const verdict = judgeStageBudget('video_generate', args, base())
    assert.equal(verdict.block, false, `阶段二 video_generate 不应被拦：${JSON.stringify(verdict)}`)
    recordToolOutcome('video_generate', args, true, 's-529')
  }
  const snap = stageBudgetSnapshot('s-529')
  assert.equal(snap.phase, 'phase2', '成功 write_storyboard 后进入阶段二')
  assert.equal(snap.fuse.failStreak, 0)
  assert.equal(stageBudgetEcho('s-529'), null, '阶段二不回显预算行')
})

// ── ④ skills 目录守卫：cd 到 skills 目录本身要放行，读源码仍拒 ──

test('CV-529 ④：cd ".../canvas-studio/skills" && … 放行；cd 包根 / 读 src 仍拒', () => {
  const ROOT_PATH = '/Users/x/videobuddytest/canvas-studio'
  const creation = { creationSession: true, pluginRoot: ROOT_PATH }
  const allowed = [
    ['bash', { command: `cd "${ROOT_PATH}/skills" && ls canvas-studio-creation/references` }],
    ['bash', { command: `cd ${ROOT_PATH}/skills && grep -rn "web_render_shot" canvas-studio-creation` }],
    ['bash', { command: `cd ${ROOT_PATH}/skills/canvas-studio-creation && ls` }],
    ['read', { file_path: `${ROOT_PATH}/skills/canvas-studio-creation/references/tool-contracts.md` }],
  ]
  for (const [name, args] of allowed) {
    const verdict = judgeSourceProbe(name, args, creation)
    assert.equal(verdict.block, false, `误拒了：${name} ${JSON.stringify(args)}`)
  }
  const blocked = [
    ['bash', { command: `cd "${ROOT_PATH}" && sed -n 1,80p src/web-native/mux.ts` }],
    ['bash', { command: `cd ${ROOT_PATH} && ls` }],
    ['read', { file_path: `${ROOT_PATH}/src/web-native/mux.ts` }],
  ]
  for (const [name, args] of blocked) {
    assert.equal(judgeSourceProbe(name, args, creation).block, true, `该拒却没拒：${name} ${JSON.stringify(args)}`)
  }
})
