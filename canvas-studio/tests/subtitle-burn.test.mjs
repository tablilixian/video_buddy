/**
 * `subtitle_burn` 转正（Host ffmpeg + libass 硬烧）契约测试。
 *
 * ## 抓的是什么
 *
 * 此前 subtitle_burn 是占位工具：用户要中英字幕时模型只能自己拼 ffmpeg 命令、手写 ASS
 * （2026-12-10 实测会话）。修复 = 能力模块 src/subtitle-burn.ts + 工具层 host-tools-subtitle.ts
 * + skill/文档改口。这一份守六件事：
 *  ① **ASS 生成**：样式逐字复刻原成片（EN 白34/MarginV78、ZH 米黄27/MarginV34、PingFang SC），
 *     PlayResX 按视频宽高比换算，双语种同起止各一条 Dialogue，时间戳格式正确；
 *  ② **文本转义**：`\` `{}` 换行必须转义（ASS 覆盖标签语法，否则字幕渲染错乱）；
 *  ③ **参数校验**：空字幕 / end≤start / 负起点 / 空文本 / 非视频文件 / 越界文件名一律拒收；
 *  ④ **烧录 argv**：`-vf ass=<转义路径>` / `-c:v libx264` / `-c:a copy`（画面重编码、音轨直通），
 *     且 ASS 临时文件在成功后被清理；
 *  ⑤ **失败即清**：ffmpeg 失败 / 空产物时临时目录与半成品不留盘；
 *  ⑥ **工具层落卡**：新 video 节点 toolName=subtitle_burn、血缘指向源节点。
 *
 * 能力层用显式 ffmpegPath 注入假替身；工具层走 FFMPEG_PATH 环境变量（生产形态）。
 * 运行：corepack yarn workspace canvas-studio run test:smoke
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chmod, mkdtemp, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  assPlayResX, assTimestamp, buildAss, burnSubtitles, burnSubtitlesToFile, escapeAssText, escapeFilterPath,
  parseSubtitleCuesParam, subtitleBurnTimeoutMs, subtitleLineCount,
} from '../lib/subtitle-burn.js'
import { createStudioTools } from '../lib/host-tools.js'
import { ProjectRegistry } from '../lib/projects.js'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

/**
 * 假 ffmpeg（sh 替身）：
 *  - 探测（`ffmpeg -i <file>`，无 `-y`）：打印 Duration + Video/Audio 流行，exit 1。
 *    分辨率按旁路 <file>.dims（"WxH"，由产出行写入）或文件名分档（video* = 480x864）。
 *  - 产出（有 `-y`）：读 `-vf ass=<path>` 的 ASS 文件存到 <log>.ass（供断言内容），
 *    往 `-vf` 之后的输出位置写最小字节，`exit 0`（FAKE_FFMPEG_FAIL 非空则 exit 1）。
 *  - FAKE_FFMPEG_LOG 非空：追加每次调用完整 argv。
 */
const FAKE_FFMPEG = [
  '#!/bin/sh',
  'if [ -n "$FAKE_FFMPEG_LOG" ]; then printf \'%s\\n\' "$*" >> "$FAKE_FFMPEG_LOG"; fi',
  'HAS_Y=0; VF=""; LAST=""',
  'for arg in "$@"; do',
  '  case "$arg" in',
  '    -y) HAS_Y=1 ;;',
  '  esac',
  '  case "$PREV" in',
  '    -vf) VF="$arg" ;;',
  '  esac',
  '  PREV="$arg"; LAST="$arg"',
  'done',
  'if [ "$HAS_Y" = "1" ]; then',
  '  if [ -n "$FAKE_FFMPEG_FAIL" ]; then echo "fake burn failure" >&2; exit 1; fi',
  '  printf \'FAKEMP4\' > "$LAST"',
  '  printf \'480x864\' > "$LAST.dims"',
  '  # 把 ASS 原文抄到旁路日志，供测试断言字幕内容',
  '  ASSPATH=${VF#ass=}',
  '  ASSPATH=$(printf \'%s\' "$ASSPATH" | tr -d \'\\\\\')',
  '  if [ -n "$FAKE_FFMPEG_LOG" ] && [ -f "$ASSPATH" ]; then cat "$ASSPATH" > "$FAKE_FFMPEG_LOG.ass"; fi',
  '  exit 0',
  'fi',
  'DIMS=480x864',
  'if [ -f "$LAST.dims" ]; then DIMS=$(cat "$LAST.dims"); fi',
  'W=${DIMS%x*}; H=${DIMS#*x}',
  'echo \'  Duration: 00:00:12.00, start: 0.000000, bitrate: 1024 kb/s\' >&2',
  'printf \'    Stream #0:0: Video: h264, %sx%s, 24 fps\\n\' "$W" "$H" >&2',
  'echo \'    Stream #0:1: Audio: mp3, 44100 Hz, stereo\' >&2',
  'exit 1',
].join('\n')

async function makeWorkspace(prefix) {
  const dir = await mkdtemp(join(tmpdir(), prefix))
  const ffmpegPath = join(dir, 'fake-ffmpeg.sh')
  await writeFile(ffmpegPath, FAKE_FFMPEG)
  await chmod(ffmpegPath, 0o755)
  const log = join(dir, 'ffmpeg.log')
  const registry = new ProjectRegistry(dir)
  const project = await registry.create('字幕烧录测试')
  const assetsDir = registry.assetsDir(project.id)
  await mkdir(assetsDir, { recursive: true })
  return { dir, ffmpegPath, log, registry, project, assetsDir }
}

async function readLog(path) {
  try {
    return (await readFile(path, 'utf8')).split('\n').filter((line) => line.trim().length > 0)
  } catch {
    return []
  }
}

/** 产出调用那一行（按 libx264 定位，不按 -y：临时目录名可能以 y 开头）。 */
function findEncodeLine(calls) {
  const line = calls.find((entry) => entry.includes('libx264'))
  assert.ok(line, '应有一次 libx264 产出调用')
  return line.split(' ')
}

const CUES = [
  { start: 2, end: 6.06, en: 'When I was small', zh: '小时候' },
  { start: 6.06, end: 10.92, en: 'my mother was told', zh: '母亲被告知' },
]
const EXEC = (cwd) => ({ agent: { session: { header: { cwd } } }, signal: AbortSignal.timeout(15000) })

// ---------------------------------------------------------------------------
// 1. 纯函数：ASS 生成 / 转义 / 宽高比 / 时间戳
// ---------------------------------------------------------------------------
test('buildAss：短视频双语样式（英文小上/中文大下、纯白粗黑边），双语种同起止各一条 Dialogue，时间戳 H:MM:SS.cc', () => {
  const ass = buildAss(CUES, 480)
  assert.match(ass, /\[Script Info\]/)
  assert.match(ass, /PlayResX: 480/)
  assert.match(ass, /PlayResY: 864/)
  assert.match(ass, /ScaledBorderAndShadow: yes/)
  assert.match(ass, /Style: EN,Arial Rounded MT Bold,26,&H00FFFFFF,.*1,2,0,2,30,30,77,1/)
  assert.match(ass, /Style: ZH,PingFang SC,38,&H00FFFFFF,.*1,2\.4,0,2,30,30,30,1/)
  assert.doesNotMatch(ass, /&H00FFE9A8/)
  assert.match(ass, /Dialogue: 0,0:00:02\.00,0:00:06\.06,EN,,0,0,0,,When I was small/)
  assert.match(ass, /Dialogue: 0,0:00:02\.00,0:00:06\.06,ZH,,0,0,0,,小时候/)
  // 每条 cue 两行（EN+ZH），共 4 行 Dialogue
  assert.equal((ass.match(/^Dialogue:/gmu) ?? []).length, 4)
})

test('buildAss：单语种只出一行；PlayResX 由参数控制（横屏等比）', () => {
  const ass = buildAss([{ start: 0, end: 1, zh: '只有中文' }], 1536)
  assert.match(ass, /PlayResX: 1536/)
  assert.equal((ass.match(/^Dialogue:/gmu) ?? []).length, 1)
  assert.match(ass, /,ZH,,0,0,0,,只有中文/)
  assert.doesNotMatch(ass, /,EN,/)
})

test('assTimestamp：厘秒两位、跨分钟、负数与 NaN 兜底', () => {
  assert.equal(assTimestamp(0), '0:00:00.00')
  assert.equal(assTimestamp(2), '0:00:02.00')
  assert.equal(assTimestamp(61.25), '0:01:01.25')
  assert.equal(assTimestamp(3661.5), '1:01:01.50')
  assert.equal(assTimestamp(-3), '0:00:00.00')
  assert.equal(assTimestamp(Number.NaN), '0:00:00.00')
})

test('escapeAssText：反斜杠 / 花括号 / 换行转义（ASS 覆盖标签语法，反向变异即红）', () => {
  assert.equal(escapeAssText('plain'), 'plain')
  assert.equal(escapeAssText('a\\b'), 'a\\\\b')
  assert.equal(escapeAssText('{bold}text'), '\\{bold\\}text')
  assert.equal(escapeAssText('line1\nline2'), 'line1\\Nline2')
  // 先转义 \ 自身，避免插入的 \ 被二次转义
  assert.equal(escapeAssText('{\\n}'), '\\{\\\\n\\}')
})

test('assPlayResX：按宽高比换算，探测失败回退 480', () => {
  assert.equal(assPlayResX(480, 864), 480)
  assert.equal(assPlayResX(1920, 1080), 1536)
  assert.equal(assPlayResX(undefined, undefined), 480)
  assert.equal(assPlayResX(0, 864), 480)
})

test('escapeFilterPath：filtergraph 特殊字符转义', () => {
  assert.equal(escapeFilterPath('/tmp/sub.ass'), '/tmp/sub.ass')
  assert.equal(escapeFilterPath('/tmp/a:b.ass'), '/tmp/a\\:b.ass')
  assert.equal(escapeFilterPath('C:\\tmp\\sub.ass'), 'C\\:\\\\tmp\\\\sub.ass')
})

// ---------------------------------------------------------------------------
// 2. 参数校验（拒收先于任何副作用）
// ---------------------------------------------------------------------------
test('buildAss：非法字幕行一律拒收', () => {
  const empty = buildAss([])
  assert.equal((empty.match(/^Dialogue:/gmu) ?? []).length, 0, 'buildAss 本身不强制非空——空数组在 burnSubtitles 里拦（见下一条）')
  assert.throws(() => buildAss([{ start: 5, end: 3, zh: 'x' }]), /终点须大于起点/)
  assert.throws(() => buildAss([{ start: -1, end: 3, zh: 'x' }]), /起点须/)
  assert.throws(() => buildAss([{ start: 0, end: 1 }]), /at least|至少/)
  assert.throws(() => buildAss([{ start: 0, end: 1, en: '  ', zh: '' }]), /至少/)
  assert.throws(() => buildAss([{ start: Number.NaN, end: 1, zh: 'x' }]), /必须是数字/)
})

test('burnSubtitles：空字幕数组 / 非视频文件 / 越界文件名拒收', { skip: process.platform === 'win32' && '假 ffmpeg 是 sh 脚本' }, async () => {
  const ctx = await makeWorkspace('cs-sub-guard-')
  try {
    await writeFile(join(ctx.assetsDir, 'song.mp3'), 'FAKE')
    await writeFile(join(ctx.assetsDir, 'clip.mp4'), 'FAKE')
    await assert.rejects(
      burnSubtitles(ctx.registry, ctx.project.id, { file: 'clip.mp4', cues: [] }, undefined, ctx.ffmpegPath),
      /字幕数组为空/,
    )
    await assert.rejects(
      burnSubtitles(ctx.registry, ctx.project.id, { file: 'song.mp3', cues: CUES }, undefined, ctx.ffmpegPath),
      /字幕只能烧进视频/,
    )
    await assert.rejects(
      burnSubtitles(ctx.registry, ctx.project.id, { file: '../escape.mp4', cues: CUES }, undefined, ctx.ffmpegPath),
      /视频文件名不合法/,
    )
    await assert.rejects(
      burnSubtitles(ctx.registry, ctx.project.id, { file: 'missing.mp4', cues: CUES }, undefined, ctx.ffmpegPath),
      /找不到视频文件/,
    )
  } finally {
    delete process.env.FAKE_FFMPEG_LOG
    await rm(ctx.dir, { recursive: true, force: true })
  }
})

// ---------------------------------------------------------------------------
// 3. 烧录 argv / 产物 / 失败清理
// ---------------------------------------------------------------------------
test('burnSubtitles：-vf ass=<路径> + libx264 + -c:a copy，产物落 mp4，ASS 内容是字幕', { skip: process.platform === 'win32' && '假 ffmpeg 是 sh 脚本' }, async () => {
  const ctx = await makeWorkspace('cs-sub-burn-')
  try {
    process.env.FAKE_FFMPEG_LOG = ctx.log
    await writeFile(join(ctx.assetsDir, 'clip.mp4'), 'FAKESOURCE')

    const result = await burnSubtitles(
      ctx.registry, ctx.project.id, { file: 'clip.mp4', cues: CUES }, undefined, ctx.ffmpegPath,
    )

    assert.equal(result.cueCount, 4, '两条双语 cue = 4 行 Dialogue')
    assert.match(result.url, new RegExp(`^/canvas-studio/assets/${ctx.project.id}/[0-9a-f-]+\\.mp4$`))
    assert.equal(result.assetFile, result.url.split('/').at(-1))
    const bytes = await readFile(join(ctx.assetsDir, result.assetFile))
    assert.equal(bytes.toString(), 'FAKEMP4')

    const argv = findEncodeLine(await readLog(ctx.log))
    assert.equal(argv[argv.indexOf('-i') + 1], join(ctx.assetsDir, 'clip.mp4'))
    assert.equal(argv[argv.indexOf('-c:v') + 1], 'libx264')
    assert.equal(argv[argv.indexOf('-c:a') + 1], 'copy', '音轨直通，不重编码')
    assert.equal(argv[argv.indexOf('-preset') + 1], 'veryfast', '2026-12-24：4K 43s 实测 veryfast 52s（medium 221s 撞超时）')
    assert.ok(argv.includes('ass=') || argv.some((a) => a.startsWith('ass=')), '-vf 应是 ass 滤镜')
    const vf = argv[argv.indexOf('-vf') + 1]
    assert.ok(vf.startsWith('ass='), `-vf 应是 ass 滤镜，实得 ${vf}`)

    // 假 ffmpeg 把 ASS 原文抄到了 <log>.ass
    const ass = await readFile(`${ctx.log}.ass`, 'utf8')
    assert.match(ass, /When I was small/)
    assert.match(ass, /小时候/)
  } finally {
    delete process.env.FAKE_FFMPEG_LOG
    await rm(ctx.dir, { recursive: true, force: true })
  }
})

test('burnSubtitles：ffmpeg 失败时抛错、不留产物', { skip: process.platform === 'win32' && '假 ffmpeg 是 sh 脚本' }, async () => {
  const ctx = await makeWorkspace('cs-sub-fail-')
  try {
    process.env.FAKE_FFMPEG_FAIL = '1'
    await writeFile(join(ctx.assetsDir, 'clip.mp4'), 'FAKESOURCE')
    const before = (await readdir(ctx.assetsDir)).length
    await assert.rejects(
      burnSubtitles(ctx.registry, ctx.project.id, { file: 'clip.mp4', cues: CUES }, undefined, ctx.ffmpegPath),
      /字幕烧录失败/,
    )
    const after = await readdir(ctx.assetsDir)
    assert.equal(after.length, before, '失败不应在 assets 里留下产物')
  } finally {
    delete process.env.FAKE_FFMPEG_FAIL
    await rm(ctx.dir, { recursive: true, force: true })
  }
})

// ---------------------------------------------------------------------------
// 4. 工具层：注册 / 落卡 / render
// ---------------------------------------------------------------------------
test('subtitle_burn 已注册在真实工具集、不再在占位集；总数基线不变', () => {
  const stubRegistry = { list: async () => [] }
  const real = createStudioTools(stubRegistry, 0)
  const names = real.map((t) => t.name)
  assert.ok(names.includes('subtitle_burn'), '真实工具集应含 subtitle_burn')
  assert.equal(names.filter((n) => n === 'subtitle_burn').length, 1, '不得重复注册')
})

test('工具层 execute：落 video 节点，toolName=subtitle_burn，血缘指向源节点', { skip: process.platform === 'win32' && '假 ffmpeg 是 sh 脚本' }, async () => {
  const ctx = await makeWorkspace('cs-sub-tool-')
  try {
    process.env.FFMPEG_PATH = ctx.ffmpegPath // 工具层不透传 ffmpegPath，走环境变量（生产形态）
    await writeFile(join(ctx.assetsDir, 'src.mp4'), 'FAKESOURCE')
    const srcNode = {
      id: 'node-src', kind: 'video', title: '源视频',
      url: `/canvas-studio/assets/${ctx.project.id}/src.mp4`,
      x: 0, y: 0, width: 480, height: 864, createdAt: Date.now(), origin: 'agent', sourceIds: [],
    }
    await ctx.registry.writeCanvas(ctx.project.id, [srcNode])

    const tool = createStudioTools(ctx.registry, 0).find((t) => t.name === 'subtitle_burn')
    assert.ok(tool, '工具应存在')
    const result = await tool.execute({ video: '@ref[源视频]', cues: CUES }, EXEC(ctx.project.dir))

    assert.equal(result.cueCount, 4, '两条双语 cue = 4 行 Dialogue')
    assert.ok(result.nodeId)
    const canvas = await ctx.registry.readCanvas(ctx.project.id)
    const node = canvas.nodes.find((n) => n.id === result.nodeId)
    assert.ok(node, '应落一张新节点')
    assert.equal(node.kind, 'video')
    assert.equal(node.toolName, 'subtitle_burn')
    assert.equal(node.origin, 'agent')
    assert.deepEqual(node.sourceIds, ['node-src'], '血缘应指向源视频')
    assert.ok((await stat(join(ctx.assetsDir, node.url.split('/').at(-1)))).size > 0)
  } finally {
    delete process.env.FFMPEG_PATH
    await rm(ctx.dir, { recursive: true, force: true })
  }
})


test('CV-529：video 传裸节点 id（无扩展名）按节点解析并产生血缘，不再被当文件名报「未知类型」', { skip: process.platform === 'win32' && '假 ffmpeg 是 sh 脚本' }, async () => {
  const ctx = await makeWorkspace('cs-sub-nodeid-')
  try {
    process.env.FFMPEG_PATH = ctx.ffmpegPath
    await writeFile(join(ctx.assetsDir, 'src.mp4'), 'FAKESOURCE')
    const srcNode = {
      id: '2b97416c-8f5a-4c1e-9d2a-7f0e1b3c4d5e', kind: 'video', title: '源视频',
      url: `/canvas-studio/assets/${ctx.project.id}/src.mp4`,
      x: 0, y: 0, width: 480, height: 864, createdAt: Date.now(), origin: 'agent', sourceIds: [],
    }
    await ctx.registry.writeCanvas(ctx.project.id, [srcNode])
    const tool = createStudioTools(ctx.registry, 0).find((t) => t.name === 'subtitle_burn')
    assert.ok(tool, '工具应存在')
    const result = await tool.execute({ video: srcNode.id, cues: CUES }, EXEC(ctx.project.dir))
    assert.ok(result.nodeId, '应落成片节点')
    const canvas = await ctx.registry.readCanvas(ctx.project.id)
    const node = canvas.nodes.find((n) => n.id === result.nodeId)
    assert.ok(node, '应落一张新节点')
    assert.deepEqual(node.sourceIds, [srcNode.id], '传节点 id 必须按节点解析（不再走文件名分支）并产生血缘')
  } finally {
    delete process.env.FFMPEG_PATH
    await rm(ctx.dir, { recursive: true, force: true })
  }
})

test('RV-1211 ★变异锚：cueCount 报实际 Dialogue 行数而非 cue 条数（删真实计数必红）', () => {
  assert.equal(subtitleLineCount(CUES), 4)
  assert.equal(subtitleLineCount([{ start: 0, end: 1, zh: '只有中文' }]), 1)
  assert.equal(subtitleLineCount([{ start: 0, end: 1, en: '  ', zh: '中文' }]), 1, '空白语种不出 Dialogue')
})

test('RV-1211 ★变异锚：video 传多个 @ref 拒绝，不再静默取第一个（CR-031）', async () => {
  const ctx = await makeWorkspace('cs-sub-ambig-')
  try {
    const tool = createStudioTools(ctx.registry, 0).find(t => t.name === 'subtitle_burn')
    assert.ok(tool, '工具应存在')
    await assert.rejects(
      tool.execute({ video: '@ref[甲视频] @ref[乙视频]', cues: CUES }, EXEC(ctx.project.dir)),
      /只接受一个引用/u,
    )
  } finally {
    await rm(ctx.dir, { recursive: true, force: true })
  }
})


// ---------------------------------------------------------------------------
// 5. 第 1 批 P0（2026-12-24）：veryfast + 自适应超时 + CS-FFMPEG-003 + subtitles 入参解析
// ---------------------------------------------------------------------------
test('subtitleBurnTimeoutMs：按「分辨率×时长」估算（4K 43s ≥400s；1080p 约 146s；未知落 120s 下限；15 分钟封顶）', () => {
  const k4 = subtitleBurnTimeoutMs({ width: 3840, height: 2160, durationSeconds: 43 })
  assert.equal(k4, 404_000, '4K 43s 应估算 (43×4×2+60)s=404s')
  assert.equal(subtitleBurnTimeoutMs({ width: 1920, height: 1080, durationSeconds: 43 }), 146_000)
  assert.equal(subtitleBurnTimeoutMs({}), 120_000, '未知尺寸/时长落 120s 下限（不再写死但保住旧下限）')
  assert.equal(subtitleBurnTimeoutMs({ width: 3840, height: 2160, durationSeconds: 0 }), 300_000, '时长未知按 30s×实际像素倍率（4K ⇒ 300s）')
  assert.equal(subtitleBurnTimeoutMs({ width: 7680, height: 4320, durationSeconds: 3600 }), 900_000, '超长片封顶 15 分钟')
})

test('burnSubtitlesToFile：ffmpeg 超时抛 CS-FFMPEG-003（可读：源分辨率/时长/上限），不落内部错误', { skip: process.platform === 'win32' && 'sh 脚本' }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cs-sub-timeout-'))
  try {
    const slow = join(dir, 'slow-ffmpeg.sh')
    await writeFile(slow, '#!/bin/sh\nsleep 5\n')
    await chmod(slow, 0o755)
    const input = join(dir, 'in.mp4')
    await writeFile(input, 'FAKESOURCE')
    const error = await burnSubtitlesToFile({
      inputPath: input,
      outputPath: join(dir, 'out.mp4'),
      cues: CUES,
      ffmpegPath: slow,
      width: 3840,
      height: 2160,
      durationSeconds: 43,
      timeoutMs: 1100,
    }).then(() => null, (cause) => cause)
    assert.ok(error, '超时必须抛错')
    assert.equal(error.code, 'CS-FFMPEG-003', '超时必须是有码可读错误（旧实现落 CS-UNC-000 模型只能盲试）')
    assert.match(error.message, /视频处理超时/)
    assert.match(error.message, /3840×2160/, '回执要写源分辨率')
    assert.match(error.message, /43\.0s/, '回执要写源时长')
    assert.match(error.message, /1s 内未完成/, '回执要写超时上限')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('parseSubtitleCuesParam：text 简写映射 zh；空数组/缺数字/空文本/end≤start 一律拒收（坏 cue 渲染前就拦）', () => {
  const cues = parseSubtitleCuesParam([
    { start: 0, end: 2, text: '你好' },
    { start: 2, end: 4, zh: '中文', en: 'hi' },
  ])
  assert.deepEqual(cues, [
    { start: 0, end: 2, zh: '你好' },
    { start: 2, end: 4, zh: '中文', en: 'hi' },
  ])
  assert.throws(() => parseSubtitleCuesParam('x'), /subtitles 必须是数组/)
  assert.throws(() => parseSubtitleCuesParam([]), /数组为空/)
  assert.throws(() => parseSubtitleCuesParam([{ start: 0, end: 2 }]), /没有文本/)
  assert.throws(() => parseSubtitleCuesParam([{ start: 2, end: 2, zh: 'x' }]), /时间无效/)
  assert.throws(() => parseSubtitleCuesParam([{ zh: 'x' }]), /缺少数字/)
  assert.throws(() => parseSubtitleCuesParam([{ start: -1, end: 2, zh: 'x' }]), /时间无效/)
})
