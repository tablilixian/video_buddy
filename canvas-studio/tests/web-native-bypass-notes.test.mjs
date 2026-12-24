/**
 * CV-502 · S4：绕过成片管线的回执提示（拍板 D2：**只提示不拦截**）。
 *
 * ## 病灶（真机 2026-12-04，会话 ca6489da）
 *
 * `web_render_timeline` 全会话 0 次调用。拼片、逐镜排旁白、混音、响度归一化全是 bash 里
 * 手写 ffmpeg，最后用 `attach_canvas_asset` 把成片登记上画布 —— 产品里现成的响度判据、
 * 真峰复测、交付卡、未决项登记一道都没经过。此前对这两条路零提示。
 *
 * ## 本文件钉四件事
 *
 * ① 探测判据**窄**：裁图、抽帧、ffprobe、纯测量一律不提示（宽判据的守卫是噪声源）；
 *    命令样本取自那次会话的真实形态（去掉了项目路径）。
 * ② 提示**挂在成功返回之后**，命令照跑、结果不被改成失败（只提示）。
 * ③ 项目不是 web-native 路线 ⇒ 不提示。
 * ④ attach：只有「web-native 项目 + 整片级视频 + 没走过 timeline」才提示；逐镜产物、
 *    timeline 自己的产物再登记、图片 / 音频都不提示。
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const {
  attachFilmBypassNote, bashAssemblyNote, isManualAssemblyCommand, readPipelineFacts,
} = await import(resolve(HERE, '../lib/web-native/bypass-notes.js'))

// ── ① 探测判据 ──

test('S4 探测：手工拼片 / 混音 / 封装的四种真实形态全部命中', () => {
  const flagged = [
    // concat 解复用器拼画面（T8 S18 / T9 S18）
    'cd proj && ffmpeg -y -loglevel error -f concat -safe 0 -i build/concat.txt -c copy build/video-only.mp4',
    // 逐镜排旁白：adelay + amix，反斜杠续行、滤镜图跨行（T8 S17）
    [
      'cd proj && A=assets && ffmpeg -y -loglevel error \\',
      '  -i $A/a.mp3 \\',
      '  -i $A/b.mp3 \\',
      '  -filter_complex "',
      ' [0:a]adelay=0|0,volume=1[a0];',
      ' [1:a]adelay=6000|6000,volume=1[a1];',
      ' [a0][a1]amix=inputs=2:duration=longest:normalize=0[out]" \\',
      '  -map "[out]" -t 60 -ar 48000 -ac 2 build/narration.wav',
    ].join('\n'),
    // 画面 + 旁白 + BGM 混音并做响度（T8 S19）
    'ffmpeg -i build/video-only.mp4 -i build/narration.wav -i assets/bgm.mp3 -filter_complex "[2:a]volume=0.30[bgm];[1:a]apad=whole_dur=60[vo];[vo][bgm]amix=inputs=2:duration=first[mixed];[mixed]loudnorm=I=-16:TP=-2[out]" -map 0:v -map "[out]" -c:v copy -c:a aac -t 60 build/draft-final.mp4',
    // 手工封装：一个滤镜词都没有，只是把音轨贴到画面上（T10 S36）
    'ffmpeg -y -loglevel error -i build/video-only.mp4 -i build/mix-ok.wav -map 0:v -map 1:a -c:v copy -c:a aac -t 60 -movflags +faststart build/final-v2.mp4',
    // 手工响度归一化（T12 S9）
    'ffmpeg -y -loglevel error -i build/mix-raw3.wav -af "loudnorm=I=-16:TP=-2:LRA=11" -ar 48000 -ac 2 build/mix-ok3.wav',
    // for 循环里量完各镜时长后紧接 concat（T9 S9）
    'for i in 01 02 03; do ffprobe -v error -show_entries format=duration build/shot-$i.mp4; done && ffmpeg -y -f concat -safe 0 -i build/concat.txt -c copy build/video-only.mp4',
    // 滤镜图里的 concat=（filter 拼接两段画面）
    'ffmpeg -i a.mp4 -i b.mp4 -filter_complex "[0:v][1:v]concat=n=2:v=1:a=0" -c copy out.mp4',
  ]
  for (const command of flagged) {
    assert.equal(isManualAssemblyCommand(command), true, `应命中：${command.slice(0, 90)}…`)
  }
})

test('S4 探测：裁图 / 抽帧 / 探测 / 纯测量 / 只是提到它 —— 一律不提示', () => {
  const quiet = [
    // 抽帧 + 裁图 + 放大（T7 S14 / T11 S7）
    'cd proj && ffmpeg -y -loglevel error -i build/web-native/shot-05.mp4 -vf "select=eq(n\\,290),crop=1200:1000:60:100,scale=1400:-1" -frames:v 1 build/s5-zoom2.png',
    'for t in 2 8 14; do ffmpeg -y -loglevel error -ss $t -i build/draft-final.mp4 -frames:v 1 -vf scale=620:-1 build/chk-$t.png; done',
    // for 循环里多次单输入抽帧：`-i` 合计 ≥2，但每条 ffmpeg 只有一路输入、没有 -map
    'for f in 0 30 60 90; do ffmpeg -y -i build/web-native/shot-05.mp4 -vf "select=eq(n\\,$f),scale=760:-1" -frames:v 1 build/s5-f$f.png; done',
    // ffprobe 量时长
    'ffprobe -v error -show_entries format=duration -of csv=p=0 build/narration.wav',
    // 纯测量：输出到 -f null（T10 S27 / S34）—— 在量响度，不是在拼
    'ffmpeg -i build/narration-v2.wav -af "loudnorm=print_format=summary" -f null - 2>&1 | grep "Input Integrated"',
    'ffmpeg -hide_banner -i build/mix-raw.wav -af "loudnorm=I=-16:TP=-2:LRA=11:print_format=json" -f null - 2>&1 | tail -14',
    // 探静音
    'ffmpeg -hide_banner -i build/final-v3.mp4 -af silencedetect=noise=-35dB:d=0.8 -f null - 2>&1 | grep silence',
    // 只是提到它：命令词是 grep / echo / cat
    'grep -rn "ffmpeg -f concat" build/',
    'echo "amix adelay loudnorm"',
    'cat build/concat.txt',
    // 重封装 / 转码单文件（不是拼，也不是混）
    'ffmpeg -i build/a.mp4 -c copy build/a-fast.mp4',
  ]
  for (const command of quiet) {
    assert.equal(isManualAssemblyCommand(command), false, `不该命中：${command.slice(0, 90)}…`)
  }
})

test('S4 探测：前置环境变量 / 透明命令 / bash -c 内层都拦得到（命令词判定的同一条纪律）', () => {
  assert.equal(isManualAssemblyCommand('FFREPORT=1 nice -n 5 ffmpeg -i a.wav -af "adelay=1000" o.wav'), true)
  assert.equal(isManualAssemblyCommand('bash -c "ffmpeg -f concat -i l.txt -c copy o.mp4"'), true)
  assert.equal(isManualAssemblyCommand('bash -c "ffmpeg -i a.mp4 -frames:v 1 a.png"'), false)
  // 注释行不算命令
  assert.equal(isManualAssemblyCommand('# ffmpeg -f concat -i l.txt -c copy o.mp4\nls build'), false)
})

// ── ③ 项目事实 ──

test('S4 项目事实：读 web-native 镜页数 / manifest / 交付卡路线；读不了一律按「不判」', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cs-bypass-'))
  try {
    assert.deepEqual(readPipelineFacts(join(root, 'nope')), { shotCount: 0, hasManifest: false, hasWebNativeDelivery: false }, '目录不存在 ⇒ 全零，不抛')

    const empty = readPipelineFacts(root)
    assert.equal(empty.shotCount, 0)

    await mkdir(join(root, 'web-native', 'shot-01'), { recursive: true })
    await mkdir(join(root, 'web-native', 'shot-02'), { recursive: true })
    await writeFile(join(root, 'web-native', 'shot-01', 'index.html'), '<html></html>', 'utf8')
    // 只有 tokens.css、没有 index.html 的半成品目录不算镜页。
    await writeFile(join(root, 'web-native', 'shot-02', 'tokens.css'), ':root{}', 'utf8')
    assert.equal(readPipelineFacts(root).shotCount, 1, '只数有 index.html 的镜目录')

    await mkdir(join(root, 'build'), { recursive: true })
    await writeFile(join(root, 'build', 'manifest.json'), '{}', 'utf8')
    assert.equal(readPipelineFacts(root).hasManifest, true)

    await mkdir(join(root, 'deliver'), { recursive: true })
    await writeFile(join(root, 'deliver', 'card.json'), JSON.stringify({ route: { label: 'remotion' } }), 'utf8')
    assert.equal(readPipelineFacts(root).hasWebNativeDelivery, false, 'Remotion 路线的交付卡不算走过 timeline')
    await writeFile(join(root, 'deliver', 'card.json'), JSON.stringify({ route: { label: 'web-native' } }), 'utf8')
    assert.equal(readPipelineFacts(root).hasWebNativeDelivery, true)
    await writeFile(join(root, 'deliver', 'card.json'), JSON.stringify({ route: { label: 'mixed' } }), 'utf8')
    assert.equal(readPipelineFacts(root).hasWebNativeDelivery, true, 'mixed 成片也走过 timeline 交付')
    await writeFile(join(root, 'deliver', 'card.json'), '{ broken', 'utf8')
    assert.equal(readPipelineFacts(root).hasWebNativeDelivery, false, '卡读不出来 ⇒ 不算（不抛）')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

// ── 回执文案 ──

test('S4 bash 提示：web-native 项目给正路；没有 web-native 镜页不提示；混排片指向 compose_video', () => {
  assert.equal(bashAssemblyNote({ shotCount: 0, hasManifest: false, hasWebNativeDelivery: false }), null, '不是 web-native 项目 ⇒ 不提示')

  const web = bashAssemblyNote({ shotCount: 6, hasManifest: false, hasWebNativeDelivery: false })
  assert.match(web ?? '', /web_render_timeline/u, '要指回正路工具')
  assert.match(web ?? '', /自动响度校正/u, '要说清正路自带什么')
  assert.match(web ?? '', /只抽帧、裁图、探测不受影响/u, '要说清这条提示的边界')
  assert.doesNotMatch(web ?? '', /已拒绝|⛔ 不执行/u, '只提示不拦截，措辞不许像拒收')

  const mixed = bashAssemblyNote({ shotCount: 6, hasManifest: true, hasWebNativeDelivery: false })
  assert.match(mixed ?? '', /compose_video/u, '混排片的整片不走 timeline')
  // 已经走过 timeline 仍然提示：手工再拼一次同样绕过了闸。
  assert.notEqual(bashAssemblyNote({ shotCount: 6, hasManifest: false, hasWebNativeDelivery: true }), null)
})

test('S4 attach 提示：只在「web-native 项目 + 整片级视频 + 没走过 timeline」时出现', () => {
  const web = { shotCount: 6, hasManifest: false, hasWebNativeDelivery: false }
  const note = attachFilmBypassNote(web, { kind: 'video', bound: false })
  assert.match(note ?? '', /web_render_timeline/u)
  assert.match(note ?? '', /已渲的镜会被复用/u, '要说清改走正路的代价：不重渲')
  assert.match(note ?? '', /deliver\/card\.json/u, '要点出判据来源，让模型能自查')

  assert.equal(attachFilmBypassNote(web, { kind: 'video', bound: true }), null, '逐镜产物（带 shotRefs）是素材，不提示')
  assert.equal(attachFilmBypassNote(web, { kind: 'image', bound: false }), null)
  assert.equal(attachFilmBypassNote(web, { kind: 'audio', bound: false }), null)
  assert.equal(attachFilmBypassNote({ ...web, hasWebNativeDelivery: true }, { kind: 'video', bound: false }), null, 'timeline 自己的产物再登记上画布是正当用法')
  assert.equal(attachFilmBypassNote({ ...web, shotCount: 0 }, { kind: 'video', bound: false }), null, '不是 web-native 项目')
})

// ── ② 接线：提示挂在成功返回之后，结果不被改成失败 ──

test('S4 接线：bash 的手工拼片命令照跑，成功结果尾部多一行提示；不相关命令 / 非项目会话零变化', async () => {
  const { registerBashCommandPolicy } = await import(resolve(HERE, '../lib/bash-command-policy.js'))
  const root = await mkdtemp(join(tmpdir(), 'cs-bypass-mw-'))
  try {
    await mkdir(join(root, 'web-native', 'shot-01'), { recursive: true })
    await writeFile(join(root, 'web-native', 'shot-01', 'index.html'), '<html></html>', 'utf8')

    const handlers = new Map()
    const ctx = {
      effect: (setup) => setup(),
      root: { on: (event, handler) => { handlers.set(event, handler) } },
      logger: { warn: () => {} },
    }
    registerBashCommandPolicy(ctx, { projectDirOf: async () => root })
    // 上面已经在临时目录里放了一镜 HTML：对中间件而言这个目录就是「项目目录」。

    const execute = handlers.get('tools/execute')
    assert.equal(typeof execute, 'function', '绕过提示必须挂在 tools/execute（环绕）上')

    const run = async (name, command, result) => execute(
      { name, arguments: { command }, agent: { session: { header: { cwd: '/x' } } } },
      async () => result,
    )

    const ok = { text: 'Command finished with exit code 0' }
    const hinted = await run('bash', 'ffmpeg -f concat -safe 0 -i l.txt -c copy o.mp4', ok)
    assert.equal(hinted.isError, undefined, '成功结果不能被改成失败（只提示）')
    assert.match(hinted.text, /^Command finished with exit code 0\n⚠ /u, '提示追加在原结果之后，原结果原样保留')
    assert.match(hinted.text, /web_render_timeline/u)

    const crop = await run('bash', 'ffmpeg -i a.mp4 -frames:v 1 a.png', ok)
    assert.equal(crop, ok, '裁图命令零变化（同一个对象引用）')

    const failed = await run('bash', 'ffmpeg -f concat -i l.txt -c copy o.mp4', { isError: true, error: { message: 'boom' } })
    assert.equal(failed.isError, true, '失败的调用不追加提示')
    assert.equal((await run('read', { file_path: 'x' }, ok)), ok, '非 bash 工具不参与')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('S4 接线：没给 projectDirOf ⇒ 不注册提示中间件（旧调用方零行为变化）', async () => {
  const { registerBashCommandPolicy } = await import(resolve(HERE, '../lib/bash-command-policy.js'))
  const handlers = new Map()
  registerBashCommandPolicy({ effect: (setup) => setup(), root: { on: (event, handler) => { handlers.set(event, handler) } }, logger: { warn: () => {} } })
  assert.equal(handlers.has('tools/pre-execute'), true, 'CLI 拒收照旧注册')
  assert.equal(handlers.has('tools/execute'), false)
})

test('S4 接线：attach_canvas_asset 的回执走 attachFilmBypassNote（源码守卫）', () => {
  const source = readFileSync(resolve(HERE, '../src/host-tools-canvas-asset.ts'), 'utf8')
  assert.match(source, /attachFilmBypassNote\(/u, '登记整片时的提示不能被摘掉')
  assert.doesNotMatch(source, /版本齐备/u, '这条路径不写版本链，回执不许声称「版本齐备」')
})
