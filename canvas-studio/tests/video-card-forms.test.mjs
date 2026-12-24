/**
 * 视频节点六形态卡（2026-12-24 视频卡改版）行为门禁。
 *
 * 对应方案：`docs/plans/2026-12-24-视频节点修改UI-类型盘点与形态方案.md` §4 / §5。
 *
 * 锁住五件事：
 * 1. `video-card-mode`：六形态判据（generate / compose / code / codeClip / cut / agent）、
 *    来源归类、代码路线读取、裁剪区间三路兜底 + 夹紧 + 时间映射；
 * 2. 五张新卡（成片 / 代码成片 / 代码片段 / 裁剪 / 交给 agent）真的接了线：
 *    CanvasSurface 按 `videoCardModeOf` 分流，生成卡（generate）仍走 NodeInputCard；
 * 3. 拍板纪律：成片卡不给「重新合成」、代码卡不摆提示词框 / 积分报价、agent 卡只填不发；
 * 4. 裁剪通道：host 路由 → client API → store action → StudioFrame handler → 裁剪卡；
 * 5. 字典：`vinVid*` 中英成对且占位符一致；样式只用既有令牌且有亮色覆盖。
 *
 * 前置：先 build（本文件 import `lib/**`）。
 * 运行：`corepack yarn workspace canvas-studio test:smoke`
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import {
  VIDEO_CUT_MIN_GAP,
  clampVideoCutEnd,
  clampVideoCutStart,
  formatVideoClock,
  videoCardIsEditable,
  videoCardModeOf,
  videoCutRangeOf,
  videoCutTimeAtX,
  videoRouteKindOf,
  videoRouteOf,
  videoShotCardOf,
  videoSourceNodesOf,
  videoSourceTagOf,
} from '../lib/video-card-mode.js'

const read = async (relative) => readFile(new URL(`../${relative}`, import.meta.url), 'utf8')

/** 剥掉注释再断言（防止说明性注释里的禁用词把守卫误报）。 */
const codeOnly = (src) =>
  src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .filter((line) => !line.trim().startsWith('//'))
    .join('\n')

/** 最小视频节点（kind=video + 必填定位字段）。 */
const node = (extra) => ({
  id: 'v1',
  kind: 'video',
  title: '视频',
  x: 0,
  y: 0,
  width: 480,
  height: 300,
  createdAt: 0,
  origin: 'agent',
  sourceIds: [],
  ...extra,
})

test('视频卡形态：六形态判据只看节点稳定字段', () => {
  // generate：video_generate / video_composite 且可重放。
  assert.equal(videoCardModeOf(node({ toolName: 'video_generate', generationPrompt: '{"prompt":"a"}' })), 'generate')
  assert.equal(videoCardModeOf(node({ toolName: 'video_composite', generationPrompt: '{"prompt":"a"}' })), 'generate')
  // 参数不可解析 ⇒ 不是可重放的生成卡，退回 agent。
  assert.equal(videoCardModeOf(node({ toolName: 'video_generate', generationPrompt: 'not-json' })), 'agent')
  // compose：普通拼装成片；remotion 标记 ⇒ 代码成片。
  assert.equal(videoCardModeOf(node({ toolName: 'compose' })), 'compose')
  assert.equal(videoCardModeOf(node({ toolName: 'compose', videoRoute: { route: 'remotion', scope: 'film' } })), 'code')
  // attach_canvas_asset + videoRoute：整片 ⇒ code，单镜 ⇒ codeClip。
  assert.equal(videoCardModeOf(node({ toolName: 'attach_canvas_asset', videoRoute: { route: 'web-native', scope: 'film' } })), 'code')
  assert.equal(videoCardModeOf(node({ toolName: 'attach_canvas_asset', videoRoute: { route: 'web-native', scope: 'shot', shotId: 'S1-Sh1' } })), 'codeClip')
  // 普通 attach（无 videoRoute）⇒ 导入素材 / agent。
  assert.equal(videoCardModeOf(node({ toolName: 'attach_canvas_asset' })), 'agent')
  // cut_video ⇒ 裁剪；subtitle_burn（Q3）⇒ agent；上传 / 下载 / 手动 ⇒ agent。
  assert.equal(videoCardModeOf(node({ toolName: 'cut_video', generationPrompt: '{"source":"v0","start":0,"end":3}' })), 'cut')
  assert.equal(videoCardModeOf(node({ toolName: 'subtitle_burn', generationPrompt: '{"video":"v0","cues":[]}' })), 'agent')
  assert.equal(videoCardModeOf(node({ toolName: 'upload_video' })), 'agent')
  assert.equal(videoCardModeOf(node({ toolName: 'download_video' })), 'agent')
  assert.equal(videoCardModeOf(node({ origin: 'manual' })), 'agent')
  // 非视频节点恒为 agent（调用方按 kind 先行分流）。
  assert.equal(videoCardModeOf({ ...node({}), kind: 'image' }), 'agent')
  // 只有 generate 可编辑提示词。
  assert.equal(videoCardIsEditable('generate'), true)
  for (const mode of ['compose', 'code', 'codeClip', 'cut', 'agent']) {
    assert.equal(videoCardIsEditable(mode), false, `${mode} 不得走完整编辑卡`)
  }
})

test('视频来源归类：九种 tag 与代码路线读取', () => {
  assert.equal(videoSourceTagOf(node({ toolName: 'cut_video' })), 'cut')
  assert.equal(videoSourceTagOf(node({ toolName: 'subtitle_burn' })), 'subtitle')
  assert.equal(videoSourceTagOf(node({ toolName: 'video_generate', generationPrompt: '{}' })), 'generated')
  assert.equal(videoSourceTagOf(node({ toolName: 'compose' })), 'compose')
  assert.equal(videoSourceTagOf(node({ toolName: 'compose', videoRoute: { route: 'remotion', scope: 'film' } })), 'code')
  assert.equal(videoSourceTagOf(node({ toolName: 'attach_canvas_asset', videoRoute: { route: 'web-native', scope: 'film' } })), 'code')
  assert.equal(videoSourceTagOf(node({ toolName: 'attach_canvas_asset', videoRoute: { route: 'web-native', scope: 'shot', shotId: 'S1-Sh1' } })), 'codeClip')
  assert.equal(videoSourceTagOf(node({ toolName: 'upload_video' })), 'upload')
  assert.equal(videoSourceTagOf(node({ toolName: 'download_video' })), 'download')
  assert.equal(videoSourceTagOf(node({ origin: 'manual' })), 'upload')
  assert.equal(videoSourceTagOf(node({ toolName: 'attach_canvas_asset' })), 'imported')
  // videoRoute 读取：字段缺失 / 非法 route 返回 null；shotId 空串不落。
  assert.equal(videoRouteOf(node({})), null)
  assert.equal(videoRouteOf(node({ videoRoute: { route: 'bogus', scope: 'film' } })), null)
  assert.deepEqual(videoRouteOf(node({ videoRoute: { route: 'web-native', scope: 'shot', shotId: 'S1-Sh2' } })), { route: 'web-native', scope: 'shot', shotId: 'S1-Sh2' })
  assert.deepEqual(videoRouteOf(node({ videoRoute: { route: 'remotion', scope: 'film', shotId: '' } })), { route: 'remotion', scope: 'film' })
  assert.equal(videoRouteKindOf(node({ videoRoute: { route: 'remotion', scope: 'film' } })), 'remotion')
  assert.equal(videoRouteKindOf(node({})), null)
})

test('视频裁剪区间：三路兜底 + 夹紧 + 时间映射 + 时钟', () => {
  // ① generationPrompt 数值（精确值）。
  assert.deepEqual(videoCutRangeOf(node({ toolName: 'cut_video', generationPrompt: '{"source":"v0","start":2.5,"end":7.5}' })), { start: 2.5, end: 7.5 })
  // ② 标题「裁剪 a–b s」（agent 落节点 / 存量节点只有这个）。
  assert.deepEqual(videoCutRangeOf(node({ toolName: 'cut_video', title: '素材 · 裁剪 3–9s' })), { start: 3, end: 9 })
  // ③ 都读不到 → 0..duration。
  assert.deepEqual(videoCutRangeOf(node({ toolName: 'cut_video', duration: 12 })), { start: 0, end: 12 })
  // 夹紧：吸附 0.1s、起点 ≤ end-0.1、终点 ∈ [start+0.1, duration]。
  assert.equal(VIDEO_CUT_MIN_GAP, 0.1)
  assert.equal(clampVideoCutStart(-5, 10), 0)
  assert.equal(clampVideoCutStart(9.98, 10), 9.9)
  assert.equal(clampVideoCutStart(3.24, 10), 3.2)
  assert.equal(clampVideoCutEnd(0.05, 0, 10), 0.1)
  assert.equal(clampVideoCutEnd(20, 2, 10), 10)
  assert.equal(clampVideoCutEnd(Number.NaN, 2, 10), 2.1)
  // 时间映射：按条宽比例 + 吸附 0.1s；宽度非法退回 0。
  assert.equal(videoCutTimeAtX(150, 100, 200, 10), 2.5)
  assert.equal(videoCutTimeAtX(999, 100, 200, 10), 10)
  assert.equal(videoCutTimeAtX(50, 100, 0, 10), 0)
  // 时钟。
  assert.equal(formatVideoClock(0), '00:00')
  assert.equal(formatVideoClock(75), '01:15')
})

test('来源节点反查：成片来源片段 + 代码片段来源分镜卡', () => {
  const shot = node({ id: 's1', kind: 'text', toolName: 'seedStoryboardShot', title: 'S1-Sh1' })
  const clip = node({ id: 'c1', title: '片段 1' })
  const film = node({ id: 'f1', toolName: 'compose', sourceIds: ['c1', 'gone', 's1'] })
  const all = [shot, clip, film]
  // 只返回仍在画布上的来源，顺序保持 sourceIds。
  assert.deepEqual(videoSourceNodesOf(film, all).map(n => n.id), ['c1', 's1'])
  // 来源分镜卡：优先 sourceIds 里的分镜卡。
  const codeClip = node({ id: 'k1', toolName: 'attach_canvas_asset', videoRoute: { route: 'web-native', scope: 'shot', shotId: 'S1-Sh1' }, sourceIds: ['c1', 's1'] })
  assert.equal(videoShotCardOf(codeClip, all)?.id, 's1')
  // 退回 generationPrompt.shotNodeIds。
  const byParam = node({ id: 'k2', toolName: 'attach_canvas_asset', generationPrompt: '{"shotNodeIds":["s1"]}' })
  assert.equal(videoShotCardOf(byParam, all)?.id, 's1')
  // 都找不到返回 null（卡片显式展示缺失，不伪造）。
  assert.equal(videoShotCardOf(node({ id: 'k3', sourceIds: ['gone'] }), all), null)
})

test('画布分流：CanvasSurface 按 videoCardModeOf 接五张卡，generate 仍走 NodeInputCard', async () => {
  const surface = await read('src/client/canvas/CanvasSurface.tsx')
  assert.match(surface, /import \{ videoCardModeOf \} from '\.\.\/\.\.\/video-card-mode\.js'/, '必须导入 videoCardModeOf')
  assert.match(surface, /import \{ VideoAgentCard \} from '\.\/VideoAgentCard\.js'/, '必须导入 VideoAgentCard')
  assert.match(surface, /import \{ VideoComposeCard \} from '\.\/VideoComposeCard\.js'/, '必须导入 VideoComposeCard')
  assert.match(surface, /import \{ VideoCodeCard \} from '\.\/VideoCodeCard\.js'/, '必须导入 VideoCodeCard')
  assert.match(surface, /import \{ VideoCodeClipCard \} from '\.\/VideoCodeClipCard\.js'/, '必须导入 VideoCodeClipCard')
  assert.match(surface, /import \{ VideoCutCard \} from '\.\/VideoCutCard\.js'/, '必须导入 VideoCutCard')
  assert.match(surface, /const videoMode = cardNode\.kind !== 'video'\n\s*\? null\n\s*: agentModeNodeId === cardNode\.id \? 'agent' : videoCardModeOf\(cardNode\)/, '视频分流必须走 videoCardModeOf 且支持临时切 agent')
  for (const mode of ['compose', 'code', 'codeClip', 'cut', 'agent']) {
    assert.match(surface, new RegExp(`if \\(videoMode === '${mode}'\\)`), `缺少 ${mode} 形态分支`)
  }
  // 五张卡都拿到 onClose；需要来源跳转的拿到 handleOpenCardSource；裁剪卡拿到 onCutVideo。
  assert.match(surface, /<VideoCutCard[\s\S]{0,400}onCutVideo !== undefined \? \{ onCutVideo \}/, '裁剪卡必须接 onCutVideo')
  assert.match(surface, /<VideoComposeCard[\s\S]{0,400}onOpenSource=\{handleOpenCardSource\}/, '成片卡必须接来源跳转')
  assert.match(surface, /<VideoCodeCard[\s\S]{0,400}onOpenSource=\{handleOpenCardSource\}/, '代码成片卡必须接来源跳转')
  assert.match(surface, /<VideoCodeClipCard[\s\S]{0,400}onOpenSource=\{handleOpenCardSource\}/, '代码片段卡必须接来源跳转')
  // 画布层不得内联判 compose（血缘守卫同款纪律）。
  assert.equal(/toolName\s*===\s*'compose'/.test(surface), false, 'CanvasSurface 不得内联判成片')
  // 生成卡仍由默认分支的 NodeInputCard（form='video'）承载。
  assert.match(surface, /<NodeInputCard[\s\S]{0,200}form=\{cardNode\.kind === 'video' \? 'video' : 'image'\}/, 'generate 形态必须继续走 NodeInputCard')
})

test('拍板纪律：成片不给「重新合成」；代码卡不摆提示词框 / 积分；agent 卡只填不发', async () => {
  const compose = codeOnly(await read('src/client/canvas/VideoComposeCard.tsx'))
  assert.equal(/重新合成|recompose/i.test(compose), false, '成片卡不得给「重新合成」按钮（Q1）')
  assert.equal(compose.includes('CreditChip'), false, '成片卡不得挂积分报价')
  assert.equal(compose.includes('NodeInputCard.js'), false, '成片卡不得退回输入框卡')
  assert.match(compose, /videoSourceNodesOf\(node, allNodes\)/, '成片卡必须按 sourceIds 反查来源片段')
  assert.match(compose, /AUDIO_COMPOSITION_LABEL_KEYS\[node\.audioComposition\]/, '成片卡必须展示音轨构成')
  assert.match(compose, /<VideoAgentBox/, '成片卡必须走交给 agent 输入区')

  for (const [file, label] of [
    ['src/client/canvas/VideoCodeCard.tsx', '代码成片卡'],
    ['src/client/canvas/VideoCodeClipCard.tsx', '代码片段卡'],
  ]) {
    const card = await read(file)
    assert.equal(card.includes('CreditChip'), false, `${label}不得挂积分报价`)
    assert.equal(card.includes('NodeInputCard.js'), false, `${label}不得退回输入框卡`)
    assert.equal(card.includes('BriefEditor'), false, `${label}不得出现母语编辑面`)
    assert.match(card, /<VideoAgentBox/, `${label}必须走交给 agent 输入区`)
  }
  const code = await read('src/client/canvas/VideoCodeCard.tsx')
  assert.match(code, /isRemotion \? CODE_AGENT_INTENTS_REMOTION : CODE_AGENT_INTENTS_WEB_NATIVE/, '代码成片卡快捷意图必须按路线分派')
  assert.match(code, /t\(isRemotion \? 'vinVidRouteRemotion' : 'vinVidRouteWebNative'\)/, '代码成片卡必须展示渲染路线')
  const codeClip = await read('src/client/canvas/VideoCodeClipCard.tsx')
  assert.match(codeClip, /const CODE_CLIP_AGENT_INTENTS: readonly VideoAgentIntent\[\] = \[/, '代码片段卡必须有四条快捷意图')
  for (const key of ['vinVidCodeClipIntentHtml', 'vinVidCodeClipIntentCopy', 'vinVidCodeClipIntentColor', 'vinVidCodeClipIntentMotion']) {
    assert.match(codeClip, new RegExp(`labelKey: '${key}'`), `代码片段卡缺快捷意图 ${key}`)
  }
  assert.match(codeClip, /videoShotCardOf\(node, allNodes\)/, '代码片段卡必须反查来源分镜卡')
  assert.match(codeClip, /t\('vinVidCodeClipView'\)/, '代码片段卡来源行必须有「查看」')

  // 交给 agent 输入区：只填不发（无 submit / 无自动发送）。
  const box = await read('src/client/canvas/VideoCardChrome.tsx')
  assert.match(box, /onClick=\{\(\) => \{ setText\(t\(intent\.textKey\)\) \}\}/, '快捷意图只填输入框')
  assert.match(box, /const ok = onSendToAgent\?\.\(node\.id, trimmed\) === true/, '发送必须走 onSendToAgent')
  assert.equal(/\.submit\s*\(/.test(box), false, '不得自动提交')
  const agent = await read('src/client/canvas/VideoAgentCard.tsx')
  for (const key of ['vinVidAgentIntentTrim', 'vinVidAgentIntentStyle', 'vinVidAgentIntentResubtitle']) {
    assert.match(agent, new RegExp(`labelKey: '${key}'`), `agent 卡缺快捷意图 ${key}`)
  }
  assert.match(agent, /if \(tag === 'subtitle'\) return VIDEO_AGENT_INTENTS_SUBTITLE/, '字幕烧录必须用字幕组快捷意图（Q3）')
  assert.match(agent, /tag === 'upload' \|\| tag === 'download' \|\| tag === 'imported'\) return VIDEO_AGENT_INTENTS_REFERENCE/, '上传/下载/导入用参考视频组快捷意图')
  assert.match(agent, /toastKey="vinVidAgentSentToast"/, 'agent 卡 toast 必须明说已填入尚未发送')
})

test('裁剪通道：路由 → API → store → frame → 裁剪卡全链接通', async () => {
  const routes = await read('src/routes.ts')
  const api = await read('src/client/api.ts')
  const store = await read('src/client/project-store.ts')
  const frame = await read('src/client/StudioFrame.tsx')
  const surface = await read('src/client/canvas/CanvasSurface.tsx')
  const cutCard = await read('src/client/canvas/VideoCutCard.tsx')
  assert.match(routes, /const ROUTE_CUT_VIDEO = '\/canvas-studio\/cut-video'/, '必须注册 cut-video 路由')
  assert.match(routes, /cutVideoSegment\(registry, projectId, \{ file, start, end \}, controller\.signal\)/, '路由必须走本地 cutVideoSegment')
  assert.match(api, /export interface StudioVideoCutPayload \{\n\s*readonly url: string\n\s*readonly assetFile: string\n\s*readonly duration: number\n\s*readonly start: number\n\s*readonly end: number/, 'API 返回契约必须齐全')
  assert.match(api, /export async function cutStudioVideo\(\n\s*projectId: string,\n\s*sourceNodeId: string,\n\s*start: number,\n\s*end: number,\n\s*signal\?: AbortSignal,\n\): Promise<StudioVideoCutPayload>/, '必须暴露 cutStudioVideo')
  assert.match(api, /\/canvas-studio\/cut-video/, 'API 必须 POST 到 cut-video 路由')
  assert.match(store, /addVideoCutNode: \(draft: ProjectStoreState, projectId: string, asset: \{/, 'store 接口必须有 addVideoCutNode')
  assert.match(store, /toolName: 'cut_video',\n\s*origin: 'manual',\n\s*sourceIds: \[asset\.sourceNodeId\],/, '裁剪落卡必须带 cut_video + sourceIds')
  assert.match(store, /generationPrompt: JSON\.stringify\(\{ source: asset\.sourceNodeId, start: asset\.start, end: asset\.end \}\)/, '裁剪落卡必须落区间参数')
  assert.match(frame, /const handleCutVideo = async \(sourceNodeId: string, start: number, end: number\): Promise<boolean> => \{/, 'frame 必须有 handleCutVideo')
  assert.match(frame, /const payload = await cutStudioVideo\(projectId, sourceNodeId, start, end\)/, 'handler 必须调 cutStudioVideo')
  assert.match(frame, /actions\.addVideoCutNode\(projectId, \{/, 'handler 必须落裁剪卡')
  assert.match(frame, /onCutVideo=\{handleCutVideo\}/, 'CanvasSurface 必须拿到 onCutVideo')
  assert.match(surface, /onCutVideo\?\(sourceNodeId: string, start: number, end: number\): Promise<boolean>/, '画布层必须声明 onCutVideo')
  assert.match(cutCard, /onCutVideo\?\(sourceNodeId: string, start: number, end: number\): Promise<boolean>/, '裁剪卡必须接 onCutVideo')
  assert.match(cutCard, /const \[start, setStart\] = useState\(initial\.start\)/, '裁剪卡必须可改起点')
  assert.match(cutCard, /clampVideoCutStart\(previous \+ CUT_STEP, end\)/, '起点 + 走 clampVideoCutStart')
  assert.match(cutCard, /clampVideoCutEnd\(previous - CUT_STEP, start, sourceDuration\)/, '终点 − 走 clampVideoCutEnd')
  assert.match(cutCard, /videoCutTimeAtX\(clientX, rect\.left, rect\.width, sourceDuration\)/, '拖动必须走 videoCutTimeAtX')
  assert.match(cutCard, /document\.createElement\('video'\)/, '试看必须用 video 元素只播选区')
  assert.match(cutCard, /t\('vinVidCutLocalChip'\)/, '裁剪卡必须标明本地 ffmpeg 不花积分')
  assert.match(cutCard, /t\('vinVidCutRecut'\)/, '裁剪卡必须有重新裁剪按钮')
})

test('字典：vinVid* 中英成对且占位符一致；样式走令牌 + 亮色覆盖', async () => {
  const dicts = await read('src/client/studio-ui-dicts.ts')
  const entries = [...dicts.matchAll(/^\s{2}(vinVid\w+): '([^']*)',$/gm)].map(m => ({ key: m[1], value: m[2] }))
  assert.ok(entries.length >= 80, `vinVid 字典条目不足（实测 ${entries.length}）`)
  assert.equal(entries.length % 2, 0, 'vinVid 字典必须中英成对')
  const half = entries.length / 2
  const zh = entries.slice(0, half)
  const en = entries.slice(half)
  assert.deepEqual(en.map(e => e.key), zh.map(e => e.key), 'en 与 zh 的 vinVid key 集合/顺序必须一致')
  const placeholdersOf = (text) => [...text.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort()
  for (let i = 0; i < zh.length; i++) {
    assert.deepEqual(placeholdersOf(en[i].value), placeholdersOf(zh[i].value), `${zh[i].key} 中英占位符不一致`)
  }
  // 关键口径。
  assert.match(dicts, /vinVidAgentSentToast: '[^']*尚未发送[^']*按 Enter 发送给 agent'/, '视频 agent 卡 toast 必须明说尚未发送')
  assert.match(dicts, /vinVidAgentFoot: '不会自动提交 · 只填入对话输入框'/, '视频 agent 卡底栏必须写明不会自动提交')
  assert.match(dicts, /vinVidComposeFoot: '不花生成积分 · 结果落新节点'/, '成片卡底栏必须写明不花积分')
  // 样式：新类走令牌 + 亮色覆盖。
  const styles = await read('src/client/styles.ts')
  for (const sel of ['.csVidThumb video', '.csVidKv', '.csVidKvItem b', '.csVidCutTrack']) {
    assert.ok(styles.includes(sel), `缺少样式 ${sel}`)
  }
  assert.match(styles, /body:not\(\[data-ds-dark-theme\]\) \.csVidKv \{ color: #7d8098; \}/, '信息行必须有亮色覆盖')
  assert.match(styles, /body:not\(\[data-ds-dark-theme\]\) \.csVidCutTrack \{/, '裁剪刻度条必须有亮色覆盖')
})
