/**
 * 视频节点数据缺口补齐（P1 / P2 / P4 / P5，2026-12-24）行为门禁。
 *
 * 对应方案：`docs/plans/2026-12-24-视频节点修改UI-类型盘点与形态方案.md` §6。
 *
 * - P1 代码视频来源标记 `videoRoute`：web-native 单镜 / 整片、Remotion 整片各自落标记；
 *   普通 attach / compose_video 不带；客户端保存（author:'client'）不得冲掉 Host 写的标记。
 * - P2 视频生成读数判据收紧：只有 `video_generate` / `video_composite` 出生成读数
 *   （`isVideoGenerationNode`），下载 / 字幕 / 裁剪节点不再显示假角标。
 * - P4 `subtitle_burn` 节点落 `generationPrompt { video, cues }`，且不出假提示词框。
 * - P5 `cut_video`：能力层 argv / 截尾 / 拒收 + 工具层落新节点（`generationPrompt
 *   { source, start, end }`、血缘、标题）+ 注册面 / 展示表 / 资产刷新白名单。
 *
 * 前置：先 build（本文件 import `lib/**`）。
 * 运行：`corepack yarn workspace canvas-studio test:smoke`
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ProjectRegistry } from '../lib/projects.js'
import { createStudioTools } from '../lib/host-tools.js'
import { attachCanvasAsset } from '../lib/canvas-asset-attach.js'
import { appendComposedVideoNode } from '../lib/compose.js'
import { isVideoGenerationNode, promptFieldsOf, isReplayable, generationParamsOf } from '../lib/node-params.js'
import { cutVideoSegment, cutVideoTimeoutMs, VIDEO_CUT_OUTPUT_EXT } from '../lib/video-cut.js'
import { STUDIO_TOOL_KINDS } from '../lib/asset-capture.js'
import { presentationOf, labelOfTool, toolLabelOf } from '../lib/tool-presentation.js'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const readSource = (relative) => readFile(join(ROOT, relative), 'utf8')

/** 一个能骗过魔数判据的最小 mp4 头（`ftyp isom`）。 */
function fakeMp4Bytes(extra = 64) {
  const head = Buffer.alloc(12)
  head.writeUInt32BE(24, 0)
  head.write('ftyp', 4, 'latin1')
  head.write('isom', 8, 'latin1')
  return Buffer.concat([head, Buffer.alloc(extra, 0x11)])
}

async function makeRegistry(prefix) {
  const root = await mkdtemp(join(tmpdir(), prefix))
  const registry = new ProjectRegistry(root)
  const project = await registry.create('video-p1p5-test')
  return { root, registry, project, projectId: project.id }
}

async function cleanup(root) {
  await rm(root, { recursive: true, force: true }).catch(() => {})
}

const EXEC = (cwd) => ({ agent: { session: { header: { cwd } } }, signal: AbortSignal.timeout(15000) })

// ─────────────────────────────────────────────────────────────────────────
// P1：代码视频来源标记 videoRoute
// ─────────────────────────────────────────────────────────────────────────

test('P1：attachCanvasAsset 传 videoRoute 才落标记（web-native 单镜），普通登记不带', async () => {
  const fx = await makeRegistry('cs-p1-attach-')
  try {
    const dir = join(fx.root, 'build')
    await mkdir(dir, { recursive: true })
    const file = join(dir, 'S1-Sh1.mp4')
    await writeFile(file, fakeMp4Bytes())

    const marked = await attachCanvasAsset(fx.registry, fx.projectId, {
      path: file,
      kind: 'video',
      title: 'S1-Sh1 成片',
      videoRoute: { route: 'web-native', scope: 'shot', shotId: 'S1-Sh1' },
    })
    const plain = await attachCanvasAsset(fx.registry, fx.projectId, { path: file, kind: 'video', title: '普通导入' })

    const doc = await fx.registry.readCanvas(fx.projectId)
    const markedNode = doc.nodes.find((node) => node.id === marked.nodeId)
    const plainNode = doc.nodes.find((node) => node.id === plain.nodeId)
    assert.deepEqual(markedNode?.videoRoute, { route: 'web-native', scope: 'shot', shotId: 'S1-Sh1' })
    assert.equal(plainNode?.videoRoute, undefined, '普通 attach_canvas_asset 不得带代码视频标记')
  } finally {
    await cleanup(fx.root)
  }
})

test('P1：appendComposedVideoNode 传 videoRoute 才落标记（Remotion 整片），拼装成片不带；草稿替换保留标记', async () => {
  const fx = await makeRegistry('cs-p1-compose-')
  try {
    const remotion = await appendComposedVideoNode(fx.registry, fx.projectId, {
      url: `/canvas-studio/assets/${fx.projectId}/a.mp4`,
      duration: 5,
      width: 1920,
      height: 1080,
      sourceIds: [],
      videoRoute: { route: 'remotion', scope: 'film' },
    })
    const composed = await appendComposedVideoNode(fx.registry, fx.projectId, {
      url: `/canvas-studio/assets/${fx.projectId}/b.mp4`,
      duration: 6,
      width: 1920,
      height: 1080,
      sourceIds: [],
    })
    assert.deepEqual(remotion.videoRoute, { route: 'remotion', scope: 'film' })
    assert.equal(composed.videoRoute, undefined, 'compose_video 拼装成片不是代码视频')

    // 草稿档就地替换：先落草稿（带标记）→ 再替换草稿，标记不得丢。
    const draft = await appendComposedVideoNode(fx.registry, fx.projectId, {
      url: `/canvas-studio/assets/${fx.projectId}/d1.mp4`,
      duration: 4,
      sourceIds: [],
      draft: true,
      videoRoute: { route: 'remotion', scope: 'film' },
    })
    const replaced = await appendComposedVideoNode(fx.registry, fx.projectId, {
      url: `/canvas-studio/assets/${fx.projectId}/d2.mp4`,
      duration: 5,
      sourceIds: [],
      draft: true,
      videoRoute: { route: 'remotion', scope: 'film' },
    })
    assert.equal(replaced.id, draft.id, '草稿档应就地替换同一节点')
    assert.deepEqual(replaced.videoRoute, { route: 'remotion', scope: 'film' })
  } finally {
    await cleanup(fx.root)
  }
})

test('P1：客户端保存（author=client）不得冲掉 Host 写的 videoRoute', async () => {
  const fx = await makeRegistry('cs-p1-protect-')
  try {
    const node = {
      id: 'n-video-route',
      kind: 'video',
      url: `/canvas-studio/assets/${fx.projectId}/x.mp4`,
      x: 0, y: 0, width: 480, height: 270, createdAt: 1,
      origin: 'agent',
      sourceIds: [],
      videoRoute: { route: 'web-native', scope: 'film' },
    }
    await fx.registry.writeCanvas(fx.projectId, [node], undefined, undefined, { author: 'host' })
    // 模拟客户端陈旧副本：不认识 videoRoute，拖一下画布提交时丢了该字段。
    const { videoRoute: _dropped, ...clientCopy } = node
    await fx.registry.writeCanvas(fx.projectId, [clientCopy], undefined, undefined, { author: 'client' })
    const saved = (await fx.registry.readCanvas(fx.projectId)).nodes.find((entry) => entry.id === node.id)
    assert.deepEqual(saved?.videoRoute, { route: 'web-native', scope: 'film' }, 'Host 专属标记必须被 merge-protect 捞回')
  } finally {
    await cleanup(fx.root)
  }
})

test('P1：三条产线落标记的接线（源码守卫：web_render_shot / web_render_timeline / render_composition）', async () => {
  const shot = await readSource('src/host-tools-web-native.ts')
  assert.match(shot, /videoRoute: \{ route: 'web-native', scope: 'shot', shotId \}/u, 'web_render_shot 必须标单镜片段')
  const delivery = await readSource('src/web-native-delivery.ts')
  assert.match(delivery, /videoRoute: \{ route: 'web-native', scope: 'film' \}/u, 'web_render_timeline 交付落卡必须标整片')
  const tools = await readSource('src/host-tools.ts')
  assert.match(tools, /videoRoute: \{ route: 'remotion', scope: 'film' \}/u, 'render_composition 落卡必须标 Remotion 整片')
  const compose = await readSource('src/compose.ts')
  assert.match(compose, /input\.videoRoute !== undefined \? \{ videoRoute: input\.videoRoute \} : \{\}/u, 'appendComposedVideoNode 必须写 videoRoute')
})

// ─────────────────────────────────────────────────────────────────────────
// P2：视频生成读数判据收紧
// ─────────────────────────────────────────────────────────────────────────

test('P2：只有 video_generate / video_composite 算视频生成节点；下载 / 字幕 / 裁剪不算', () => {
  for (const toolName of ['video_generate', 'video_composite']) {
    assert.equal(isVideoGenerationNode({ toolName }), true, `${toolName} 必须算视频生成节点`)
  }
  for (const toolName of ['download_video', 'subtitle_burn', 'cut_video', 'attach_canvas_asset', 'compose', 'upload_video', undefined]) {
    assert.equal(isVideoGenerationNode({ toolName }), false, `${String(toolName)} 不得算视频生成节点（否则假角标）`)
  }
  // 下载节点 generationPrompt 只有 {sourceSite}：旧判据「非空即显示」会给出假「16:9 · 5s · 720P」。
  const downloadNode = {
    id: 'd', kind: 'video', x: 0, y: 0, width: 100, height: 100, createdAt: 1,
    origin: 'agent', sourceIds: [], toolName: 'download_video', generationPrompt: JSON.stringify({ sourceSite: 'douyin' }),
  }
  assert.equal(generationParamsOf(downloadNode) !== null, true, '参数确实可解析（旧判据因此命中）')
  assert.equal(isVideoGenerationNode(downloadNode), false, '新判据必须挡住它')
})

test('P2：画布角标走 isVideoGenerationNode 判据（CanvasNode.tsx 源码守卫）', async () => {
  const node = await readSource('src/client/canvas/CanvasNode.tsx')
  assert.match(node, /if \(!isVideoGenerationNode\(node\)\) return null/u, 'videoBadge 必须先过 isVideoGenerationNode')
})

// ─────────────────────────────────────────────────────────────────────────
// P4：subtitle_burn 落 generationPrompt { video, cues }
// ─────────────────────────────────────────────────────────────────────────

test('P4：subtitle_burn 节点落 generationPrompt { video, cues }，且不出假提示词框 / 不可重放', async () => {
  const source = await readSource('src/host-tools-subtitle.ts')
  assert.match(source, /generationPrompt: JSON\.stringify\(\{\s*video: source\?\.id \?\? file,\s*cues: recordedCues,\s*\}\)/u, 'subtitle_burn 落卡必须写 { video, cues }')

  const node = {
    id: 's', kind: 'video', x: 0, y: 0, width: 100, height: 100, createdAt: 1,
    origin: 'agent', sourceIds: ['src'], toolName: 'subtitle_burn',
    generationPrompt: JSON.stringify({ video: 'src', cues: [{ start: 0, end: 2, zh: '你好', en: 'Hello' }] }),
  }
  assert.equal(promptFieldsOf(node).length, 0, '字幕节点不得出现假提示词输入框')
  assert.equal(isReplayable(node), false, '字幕节点不在 REPLAYABLE_TOOLS（重烧走 subtitle_burn 而非 generateAsset）')
  const params = generationParamsOf(node)
  assert.equal(params?.video, 'src')
  assert.equal(Array.isArray(params?.cues) ? params.cues.length : 0, 1)
})

// ─────────────────────────────────────────────────────────────────────────
// P5：cut_video
// ─────────────────────────────────────────────────────────────────────────

const FAKE_FFMPEG = [
  '#!/bin/sh',
  'if [ -n "$FAKE_FFMPEG_LOG" ]; then printf \'%s\\n\' "$*" >> "$FAKE_FFMPEG_LOG"; fi',
  'HAS_Y=0',
  'T=""',
  'PREV=""',
  'LAST=""',
  'for arg in "$@"; do',
  '  if [ "$PREV" = "-t" ]; then T="$arg"; fi',
  '  case "$arg" in',
  '    -y) HAS_Y=1 ;;',
  '  esac',
  '  PREV="$arg"',
  '  LAST="$arg"',
  'done',
  'if [ "$HAS_Y" = "1" ]; then',
  '  if [ -n "$FAKE_FFMPEG_FAIL" ]; then echo "fake encode failure: broken stream" >&2; exit 1; fi',
  '  printf \'FAKEVID\' > "$LAST"',
  '  if [ -n "$T" ]; then printf \'%05.2f\' "$T" > "$LAST.dur"; fi',
  '  exit 0',
  'fi',
  'D="12.00"',
  'if [ -f "$LAST.dur" ]; then D=$(cat "$LAST.dur"); fi',
  'SECS=${D%%.*}',
  'FRAC=${D##*.}',
  'MM=$((SECS / 60))',
  'SS=$((SECS % 60))',
  'printf \'  Duration: 00:%02d:%02d.%s, start: 0.000000, bitrate: 1024 kb/s\\n\' "$MM" "$SS" "$FRAC" >&2',
  'echo \'    Stream #0:0(und): Video: h264 (High), yuv420p, 1920x1080, 24 fps, 24 tbr\' >&2',
  'exit 1',
].join('\n')

async function makeWorkspace(prefix) {
  const dir = await mkdtemp(join(tmpdir(), prefix))
  const ffmpegPath = join(dir, 'fake-ffmpeg.sh')
  await writeFile(ffmpegPath, FAKE_FFMPEG)
  await chmod(ffmpegPath, 0o755)
  const log = join(dir, 'ffmpeg.log')
  const registry = new ProjectRegistry(dir)
  const project = await registry.create('cut-video-test')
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

function findEncodeLine(calls) {
  const line = calls.find((entry) => entry.includes('libx264'))
  assert.ok(line, '应有一次 libx264 产出调用（按编码器定位，不按 -y）')
  return line.split(' ')
}

test('cut_video 能力：-ss/-i/-t/-map/-c:v libx264/-c:a aac 拼装正确，产物落 mp4，duration/宽高是实测值', { skip: process.platform === 'win32' && '假 ffmpeg 是 sh 脚本' }, async () => {
  const ctx = await makeWorkspace('cs-video-cut-')
  try {
    process.env.FAKE_FFMPEG_LOG = ctx.log
    await writeFile(join(ctx.assetsDir, 'clip.mp4'), 'FAKESOURCE')

    const result = await cutVideoSegment(ctx.registry, ctx.project.id, { file: 'clip.mp4', start: 2, end: 5 }, undefined, ctx.ffmpegPath)

    assert.equal(result.start, 2)
    assert.equal(result.end, 5)
    assert.equal(result.duration, 3, 'duration 来自落盘后探测（假替身把 -t 写进旁路时长）')
    assert.equal(result.width, 1920)
    assert.equal(result.height, 1080)
    assert.equal(result.warnings, undefined, '区间合法时不应有 warnings')
    assert.match(result.url, new RegExp(`^/canvas-studio/assets/${ctx.project.id}/[0-9a-f-]+\\.${VIDEO_CUT_OUTPUT_EXT}$`))
    assert.equal(result.assetFile, result.url.split('/').at(-1))

    const argv = findEncodeLine(await readLog(ctx.log))
    assert.equal(argv[0], '-hide_banner')
    assert.equal(argv[argv.indexOf('-ss') + 1], '2', '-ss 应是入参起点')
    assert.equal(argv[argv.indexOf('-i') + 1], join(ctx.assetsDir, 'clip.mp4'), '-i 应指向源文件')
    assert.equal(argv[argv.indexOf('-t') + 1], '3', '-t 是区间长度 3s')
    assert.equal(argv[argv.indexOf('-map') + 1], '0:v:0', '取首条视频轨')
    assert.equal(argv[argv.indexOf('-c:v') + 1], 'libx264', '重编码而非 -c copy（切点精确）')
    assert.equal(argv[argv.indexOf('-preset') + 1], 'veryfast')
    assert.equal(argv[argv.indexOf('-c:a') + 1], 'aac', '音轨一并重编码，避免 seek 错位')
    assert.equal(argv.at(-1), join(ctx.assetsDir, result.assetFile), '输出路径必须是最后一个参数')
  } finally {
    delete process.env.FAKE_FFMPEG_LOG
    await cleanup(ctx.dir)
  }
})

test('cut_video 能力：end 超源时长自动截到末尾 + warnings，-t 与返回值同步收窄', { skip: process.platform === 'win32' && '假 ffmpeg 是 sh 脚本' }, async () => {
  const ctx = await makeWorkspace('cs-video-cut-tail-')
  try {
    process.env.FAKE_FFMPEG_LOG = ctx.log
    await writeFile(join(ctx.assetsDir, 'clip.mp4'), 'FAKESOURCE')
    const result = await cutVideoSegment(ctx.registry, ctx.project.id, { file: 'clip.mp4', start: 10, end: 40 }, undefined, ctx.ffmpegPath)
    assert.equal(result.end, 12, '实际终点被截到源视频总长（12s）')
    assert.equal(result.start, 10)
    assert.equal(result.duration, 2)
    assert.equal(result.warnings.length, 1)
    assert.match(result.warnings[0], /已截到末尾/u)
    const argv = findEncodeLine(await readLog(ctx.log))
    assert.equal(argv[argv.indexOf('-t') + 1], '2', '-t 用的是截断后的长度')
  } finally {
    delete process.env.FAKE_FFMPEG_LOG
    await cleanup(ctx.dir)
  }
})

test('cut_video 能力：起点越界 / 非法区间 / 非视频文件一律拒收，且不落半成品', { skip: process.platform === 'win32' && '假 ffmpeg 是 sh 脚本' }, async () => {
  const ctx = await makeWorkspace('cs-video-cut-reject-')
  try {
    await writeFile(join(ctx.assetsDir, 'clip.mp4'), 'FAKESOURCE')
    await writeFile(join(ctx.assetsDir, 'song.mp3'), 'FAKESOURCE')
    const cases = [
      { file: 'clip.mp4', start: 30, end: 40, expect: /可用区间/u },
      { file: 'clip.mp4', start: 5, end: 5, expect: /起点 .* 必须小于终点/u },
      { file: 'clip.mp4', start: -1, end: 2, expect: /不能为负数/u },
      { file: 'song.mp3', start: 0, end: 2, expect: /只能裁切视频文件/u },
      { file: '../clip.mp4', start: 0, end: 2, expect: /文件名不合法/u },
    ]
    for (const item of cases) {
      await assert.rejects(
        () => cutVideoSegment(ctx.registry, ctx.project.id, { file: item.file, start: item.start, end: item.end }, undefined, ctx.ffmpegPath),
        (error) => {
          assert.equal(error.code, 'CS-USER-ERR')
          assert.match(error.message, item.expect)
          return true
        },
      )
    }
    assert.equal(cutVideoTimeoutMs(10, 3840, 2160) > 120000, true, '4K 10s 区间超时应大于基础 120s')
    assert.equal(cutVideoTimeoutMs(3, 1920, 1080), 120000, '1080p 短区间落回基础 120s')
  } finally {
    await cleanup(ctx.dir)
  }
})

test('cut_video 工具层：落新视频节点（toolName / 血缘 / generationPrompt {source,start,end} / 标题区间）', { skip: process.platform === 'win32' && '假 ffmpeg 是 sh 脚本' }, async () => {
  const ctx = await makeWorkspace('cs-video-cut-tool-')
  const previousFfmpegPath = process.env.FFMPEG_PATH
  try {
    process.env.FFMPEG_PATH = ctx.ffmpegPath
    const sourceId = 'src-video-1'
    await writeFile(join(ctx.assetsDir, `${sourceId}.mp4`), 'FAKESOURCE')
    await ctx.registry.writeCanvas(ctx.project.id, [{
      id: sourceId,
      kind: 'video',
      title: '分镜 2 · 视频',
      url: `/canvas-studio/assets/${ctx.project.id}/${sourceId}.mp4`,
      x: 0, y: 0, width: 480, height: 270, createdAt: 1,
      origin: 'agent', sourceIds: [],
    }], undefined, undefined, { author: 'host' })

    const tool = createStudioTools(ctx.registry, 0).find((entry) => entry.name === 'cut_video')
    assert.ok(tool !== undefined, 'cut_video 必须注册')
    const payload = await tool.execute({ video: sourceId, start: 2, end: 5 }, EXEC(ctx.project.dir))
    assert.equal(payload.start, 2)
    assert.equal(payload.end, 5)
    assert.equal(payload.duration, 3)

    const doc = await ctx.registry.readCanvas(ctx.project.id)
    const node = doc.nodes.find((entry) => entry.id === payload.nodeId)
    assert.ok(node !== undefined, '新节点必须落盘')
    assert.equal(node.kind, 'video')
    assert.equal(node.toolName, 'cut_video')
    assert.equal(node.origin, 'agent')
    assert.deepEqual(node.sourceIds, [sourceId], '血缘指向源视频')
    assert.match(node.title ?? '', /裁剪 2\.0–5\.0s/u)
    assert.deepEqual(JSON.parse(node.generationPrompt), { source: sourceId, start: 2, end: 5 })
    assert.equal(node.mediaWidth, 1920)
    assert.equal(node.mediaHeight, 1080)
    assert.equal(node.videoRoute, undefined, '裁剪片段不是代码视频')

    // 注册面配套：展示表 + 资产刷新白名单 + 中英文标题。
    assert.equal(presentationOf('cut_video')?.title, '视频裁剪')
    assert.equal(labelOfTool('cut_video'), '视频裁剪')
    assert.equal(toolLabelOf('cut_video', 'en'), 'Trim video')
    assert.equal(STUDIO_TOOL_KINDS.cut_video, 'video', 'cut_video 必须进画布媒体工具白名单（否则裁完画布不刷新）')
    // 不接审批门：审批门名单不得出现 cut_video（纯本地、不花积分）。
    const gate = await readSource('src/approval-gate.ts')
    assert.equal(/['"`]cut_video['"`]/u.test(gate), false, 'cut_video 不应进审批门名单')
  } finally {
    if (previousFfmpegPath === undefined) delete process.env.FFMPEG_PATH
    else process.env.FFMPEG_PATH = previousFfmpegPath
    await cleanup(ctx.dir)
  }
})
