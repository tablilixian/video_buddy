/**
 * REQ-031（CV-282 Step 5）video 节点卡三态 + 工具栏三项守卫。
 *
 * 口径（方案 §四 A 组 F1~F4 / H7 + 拍板第二批③）：
 *   - F1 空态：橙色摄像机图标 + 「点击节点选中，输入你的创作需求」（无产物、未生成时）；
 *   - F2 角标：「{画幅} · {时长}s · {清晰度}」读生成参数（缺省 16:9/5s/480p），
 *     无参数（上传素材）不显示，生成中让位进度环；
 *   - F3 进度环：csAdvanceSpin 旋转 + 「生成中…」+ 副文案「MiniMax H3 · {模式} · {时长}s」
 *     ——**无假百分比**（后端 202+轮询无进度回调，拍板③）；其余类型保持线性光带；
 *   - F4 工具栏（CV-283 修正）：video = 引用到对话 / 预览 / 下载 三项（演示 1:1）；
 *     image = 引用到对话 / 添加到资产库 / 预览 / 下载 四项（演示 1:1）；
 *     重试 / 改提示词只在其余 kind（audio/text/分组等，无演示覆盖）保留；
 *   - H7：产物实测时长读数走既有 probeMediaDuration / video metadata（零改动）。
 *
 * 源码级字符串断言（与 canvas-video-chips-req031 同款手法）。
 * 运行：corepack yarn test:smoke（纯读源码，不需要 build）
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { nodeActionSlots } from '../lib/node-action-slots.js'

const read = async (relative) => readFile(new URL(`../${relative}`, import.meta.url), 'utf8')

test('REQ-031 F1 空态：video 无产物卡 = 橙色摄像机图标 + 引导语逐字', async () => {
  const node = await read('src/client/canvas/CanvasNode.tsx')
  assert.match(
    node,
    /node\.kind === 'video' && node\.url === undefined && node\.isLoading !== true && \(\s*<div className="csNodeVideoEmpty">/,
    '空态必须只对「video 且无产物且未在生成」渲染',
  )
  assert.match(node, /t\('nodeVideoEmpty'\)/, '引导语必须逐字取演示（走字典）')
  assert.match(await read('src/client/studio-ui-dicts.ts'), /nodeVideoEmpty: '点击节点选中，输入你的创作需求'/, '引导语真值必须保留在字典')
  assert.match(node, /csNodeVideoEmptyIcon/, '必须有空态图标槽（橙色摄像机，样式在 styles）')
  const styles = await read('src/client/styles.ts')
  assert.match(styles, /\.csNodeVideoEmptyIcon \{ display: flex; color: #ffb066; \}/, '图标必须为演示橙色 accent（固定 #ffb066，偏差登记）')
})

test('REQ-031 F2 参数角标：读生成参数拼装，缺省 16:9/5s/480p，生成中让位', async () => {
  const node = await read('src/client/canvas/CanvasNode.tsx')
  assert.match(node, /videoBadge !== null && node\.isLoading !== true/, '角标必须在生成中隐藏（让位进度环）')
  // 拼装：aspect 缺省 16:9 / duration 缺省 5 / resolution 走产品化展示名。
  assert.match(node, /params\.aspectRatio === 'string' && params\.aspectRatio !== '' \? params\.aspectRatio : '16:9'/, '画幅缺省必须 = 16:9')
  assert.match(node, /Math\.round\(params\.duration\) : 5/, '时长缺省必须 = 5s（video_generate fallback 同值）')
  assert.match(node, /resolutionDisplay\(resolution\)\.label/, '清晰度必须走产品化展示名（拍板⑥共享映射）')
  assert.match(node, /className="csNodeVideoBadge"/, '角标必须挂 csNodeVideoBadge（右下、脚部读数行上方）')
})

test('REQ-031 F3 进度环：csAdvanceSpin 旋转 + 副文案逐字 + 无假百分比 + 降级成对', async () => {
  const node = await read('src/client/canvas/CanvasNode.tsx')
  const styles = await read('src/client/styles.ts')
  assert.match(node, /node\.kind === 'video' && <span className="csNodeVideoRing"/, 'video 生成中必须挂进度环')
  assert.match(node, /t\(node\.kind === 'video' \? 'nodeRunningLabel' : \(TOOL_TITLES\[node\.toolName \?\? ''\] \?\? 'nodeRunningLabel'\)\)/, 'video 标签必须为「生成中…」（工具名让位副文案）')
  assert.match(node, /MiniMax H3 · \$\{channel\} · \$\{duration\}s/, '副文案必须 = 「{模型} · {模式} · {时长}s」拼装')
  assert.match(node, /params\.channel === 'fl2va' \? t\('nodeMusicChannelDual'\) : t\('nodeMusicChannelReference'\)/, '模式读数必须与输入框卡 channel 口径一致')
  // 无假百分比：进度环路径不得出现百分比数字（拍板③；其它类型的 MM:SS 计时不受影响）。
  assert.equal(/生成中\s*\d+%|生成中 0%/.test(node), false, '不得出现假百分比读数')
  // 其余类型保持线性显影光带（零改动）。
  assert.match(node, /node\.kind !== 'video' && <span className="csNodeProgress">/, '非 video 类型必须维持原进度条')
  // 环动画 = 行进语义（DD-03 前缀白名单）+ reduced-motion 降级成对。
  assert.match(styles, /@keyframes csAdvanceSpin/, '旋转动画必须归入 csAdvance 行进语义')
  assert.match(styles, /animation: csAdvanceSpin 1s linear infinite/, '环必须挂旋转动画')
  const reduced = styles.split(/(?=@media)/).filter(chunk => chunk.startsWith('@media (prefers-reduced-motion')).join('\n')
  assert.ok(reduced.includes('.csNodeVideoRing'), 'prefers-reduced-motion 降级必须覆盖进度环')
})

test('REQ-031 F4 工具栏：video 三项 / image 四项（CV-283 修正），重试改词仅其余 kind', async () => {
  const bar = await read('src/client/canvas/NodeActionBar.tsx')
  // 裁剪口径（CV-283）：重试/改提示词**只在非 media**（image/video 都不占位 ——
  // 单击节点 = 输入框卡是唯一编辑面；重试走右键菜单与卡内「发送」）。
  //
  // REQ-041 起判据抽到 src/node-action-slots.ts（分镜卡也要按媒体卡三项处理），
  // 这里改成**行为断言**：直接喂节点快照看返回的槽位，比盯源码正则更能挡回归。
  const CAPS = { retry: true, edit: true, reference: true, library: true, previewImage: true, playback: true, download: true }
  assert.deepEqual(
    nodeActionSlots({ id: 'v1', kind: 'video', url: '/a.mp4', toolName: 'video_generate' }, undefined, CAPS),
    ['reference', 'preview', 'download'],
    'video 必须恰好三项（引用 / 预览 / 下载），重试与改词不得出现',
  )
  assert.deepEqual(
    nodeActionSlots({ id: 'i1', kind: 'image', url: '/a.png' }, undefined, CAPS),
    ['reference', 'library', 'preview', 'download'],
    'image 必须四项（多「添加到资产库」）',
  )
  assert.deepEqual(
    nodeActionSlots({ id: 't1', kind: 'text', toolName: 'image_generate', generationPrompt: JSON.stringify({ prompt: 'x' }) }, undefined, CAPS),
    ['retry', 'edit', 'reference'],
    '重试 / 改提示词只给其余 kind',
  )
  // 按钮文案与点击接线仍在本组件（判据在纯函数里）。
  assert.match(bar, /t\('nodeActionPreview'\)/, '预览按钮必须存在')
  assert.match(bar, /t\('nodeActionDownload'\)/, '下载按钮必须存在')
  assert.match(bar, /t\('nodeActionLibrary'\)/, '添加到资产库按钮必须存在')
  assert.match(bar, /onClick=\{\(\) => \{ onAddToLibrary\?\.\(node\.id\) \}\}/, '添加到资产库必须按 id 走 LibImportDialog 通路')
  // 宿主接线：surface 透传 + StudioFrame setLibImportNodeId。
  const surface = await read('src/client/canvas/CanvasSurface.tsx')
  assert.match(surface, /onNodeAddToLibrary\?\(id: string\): void/, 'CanvasSurface 必须新增按 id 的入库出口')
  assert.match(surface, /\{\.\.\.\(onNodeAddToLibrary !== undefined \? \{ onAddToLibrary: onNodeAddToLibrary \} : \{\}\)\}/, '工具条必须接 onAddToLibrary')
  const frame = await read('src/client/StudioFrame.tsx')
  assert.match(frame, /onNodeAddToLibrary=\{id => \{\n\s*\/\/ CV-283：工具条 image「添加到资产库」/, 'StudioFrame 必须把入库接到 LibImportDialog')
})

test('REQ-031 接线：CanvasSurface 新下载出口 + StudioFrame 复用 handleDownload', async () => {
  const surface = await read('src/client/canvas/CanvasSurface.tsx')
  const frame = await read('src/client/StudioFrame.tsx')
  assert.match(surface, /onNodeDownload\?\(id: string\): void/, 'CanvasSurface 必须新增按 id 的下载出口')
  assert.match(surface, /\{\.\.\.\(onNodeDownload !== undefined \? \{ onDownload: onNodeDownload \} : \{\}\)\}/, '工具条必须接 onDownload')
  assert.match(surface, /\{\.\.\.\(onNodeOpenPlayback !== undefined \? \{ onOpenPlayback: onNodeOpenPlayback \} : \{\}\)\}/, '工具条必须接 onOpenPlayback')
  assert.match(frame, /onNodeDownload=\{id => \{/, 'StudioFrame 必须为工具条接下载回调')
  assert.match(frame, /if \(target !== undefined\) handleDownload\(target\)/, '下载必须复用既有 handleDownload 通路')
})
