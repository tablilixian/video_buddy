/**
 * REQ-031（CV-282 Step 2）video 底栏 chips 接线守卫。
 *
 * 口径（tracking.md REQ-031 条目「拍板」两段 + 方案 §四 C 组）：
 *   - 模型弹层三行逐字取演示：H3 可选（唯一真模型，不写路由参数），SeedDance 2.0/2.5
 *     置灰标「即将上线」（后端无端点）；
 *   - spec chip = 画幅两选（16:9/9:16，演示 ARS 与 Host CV-136 枚举一致）+ 时长六档
 *     （拍板④，写 duration 数字参数走 clampDuration）+ 清晰度三档（内部键）；
 *   - 积分明细 = 演示 costRows 公式逐行（模型基准 20 / 时长加长 (dur−5)×2 / 清晰度
 *     RES_COST 0/6/14 / 图×2 视频×6 音频×3 首帧2 尾帧3 / 原生音频 8）+「本次消耗」+
 *     脚注，标「预估」（拍板⑦）；
 *   - 摄像机标记 chip（cam-chip）：开启后挂输入框上方，× 移除；
 *   - image 形态 chips 分支零改动。
 *
 * 源码级字符串断言（与 canvas-prompt-edit.test.mjs 同款手法）。
 *
 * 运行：corepack yarn test:smoke（纯读源码，不需要 build）
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const read = async (relative) => readFile(new URL(`../${relative}`, import.meta.url), 'utf8')

test('REQ-031 模型弹层：三行逐字取演示，H3 可选、SeedDance 置灰「即将上线」', async () => {
  const card = await read('src/client/canvas/NodeInputCard.tsx')
  const uiDicts = await read('src/client/studio-ui-dicts.ts')
  assert.match(card, /name: 'MiniMax H3', cost: 20, capKey: 'vinCapH3', maxDur: 15, enabled: true/, 'H3 行必须逐字（cap+基准积分）')
  assert.match(card, /name: 'SeedDance 2.0', cost: 16, capKey: 'vinCapSeedance20'[\s\S]*?enabled: false/, 'SeedDance 2.0 必须置灰')
  assert.match(card, /name: 'SeedDance 2.5', cost: 24, capKey: 'vinCapSeedance25'[\s\S]*?enabled: false/, 'SeedDance 2.5 必须置灰')
  assert.match(uiDicts, /vinCapH3: '首尾帧 \/ 全能参考 · 支持音频 · 最长 15s'/, 'H3 cap 文案真值必须保留')
  assert.match(uiDicts, /vinCapSeedance20: '稳定叙事 · 支持音频 · 最长 10s'[\s\S]*?vinCapSeedance25: '旗舰画质 · 支持音频 · 最长 15s'/, 'SeedDance cap 文案真值必须保留')
  assert.match(card, /t\('vinComingSoon'\)/, '置灰行必须标「即将上线」（走 studio.ui 字典）')
  assert.match(uiDicts, /vinComingSoon: '即将上线'/, '「即将上线」真值必须保留')
  // H3 是唯一真模型：不写模型路由参数（model 为 Host 占坑参数，写了会触发「尚未接入」假警告）。
  assert.equal(card.includes("commitRaw('model'"), false, 'video 模型选择不得写 model 参数（H3 唯一可选，chip 为展示+置灰）')
})

test('REQ-031 spec chip：画幅三选 + 时长六档写数字 + 清晰度内部键', async () => {
  const card = await read('src/client/canvas/NodeInputCard.tsx')
  // 画幅：阶段 2.1 起与 Host 枚举一致三档（16:9 / 9:16 / 1:1；1:1 联调前产物可能降级）。
  const uiDicts = await read('src/client/studio-ui-dicts.ts')
  assert.match(card, /\{ value: '16:9', labelKey: 'vinRatioWide' \}/, '画幅必须含 16:9 横屏')
  assert.match(card, /\{ value: '9:16', labelKey: 'vinRatioPortrait' \}/, '画幅必须含 9:16 竖屏')
  assert.match(card, /\{ value: '1:1', labelKey: 'vinRatioSquare' \}/, '画幅必须含 1:1 方幅（阶段 2.1 放行）')
  assert.match(uiDicts, /vinRatioWide: '16:9 横屏'[\s\S]*?vinRatioPortrait: '9:16 竖屏'[\s\S]*?vinRatioSquare: '1:1 方幅'/, '画幅文案真值必须保留')
  // 时长：六档数字参数（拍板④）。
  assert.match(card, /const VIDEO_DURATIONS = \[4, 6, 8, 10, 12, 15\] as const/, '时长必须为预设六档')
  assert.match(card, /commitRaw\('duration', d\)/, '时长必须写 duration 数字参数（clampDuration 消费）')
  // 时长缺省按车道分（P1-7，2026-11-27）：video_generate 5s / video_composite 10s，
  // 与 `host-tools.ts` 两条车道的 clampDuration fallback 同源（此前一律 5s ⇒
  // composite 预估 30、实扣 60）。videoTool 同时进报价参数。
  assert.match(card, /typeof durationRaw === 'number' \? durationRaw : \(videoTool === 'video_composite' \? 10 : 5\)/,
    '时长缺省读数必须按车道分（video_generate 5s / video_composite 10s）')
  assert.match(card, /videoTool,/, '报价参数必须带 videoTool（缺省时长按它取）')
  // 清晰度：写**规范档位键**（480p/720p/1080p），显示名只用于渲染。
  // 2026-10-27：明确「跟随项目 / 默认」= 删键（`undefined`），而不是写一个占位档位 ——
  // 写占位值会把「继承」变成「硬指定」，用户之后改项目预置就再也影响不到这个节点。
  assert.match(card, /commitRaw\('resolution', display\.value\)/, '清晰度必须写规范档位键参数')
  assert.match(card, /commitRaw\('resolution', undefined\)/, '「跟随项目 / 默认」必须删键（继承 ≠ 写死默认档）')
  assert.match(card, /t\('vinFollowProjectDefault'\)/, '菜单必须有回退到继承的入口（走 studio.ui 字典）')
  assert.match(await read('src/client/studio-ui-dicts.ts'), /vinFollowProjectDefault: '跟随项目 \/ 默认'/, '「跟随项目 / 默认」真值必须保留')
})

test('REQ-031 积分读数：走服务端报价，明细只列事实行（不再前端乘除）', async () => {
  const card = await read('src/client/canvas/NodeInputCard.tsx')
  const chip = await read('src/client/canvas/CreditChip.tsx')
  // 视频读数 = 可展开 chip（弹层要解释「这个数怎么来的」）。
  assert.match(card, /<CreditChipButton/, '视频 chip 必须走可展开的报价组件')
  assert.match(card, /const videoQuoteParams: CreditQuoteParams = \{[\s\S]*?kind: 'video'[\s\S]*?duration,[\s\S]*?videoMode:/, '视频报价参数必须带 kind/duration/videoMode')
  // 计价只有时长一维 ⇒ 明细里列事实，不列「各项多少钱」。
  assert.match(card, /t\('vinNoPriceTag'/, '弹层必须明说清晰度不影响视频计价（旧 UI 多收的就是这笔）')
  assert.match(await read('src/client/studio-ui-dicts.ts'), /vinNoPriceTag: '\{label\}（不影响计价）'/, '「不影响计价」文案真值必须保留')
  assert.doesNotMatch(card, /模型基准 · MiniMax H3/, '旧「模型基准 20」行必须退役')
  assert.doesNotMatch(card, /images \* 2|videos \* 6|audios \* 3/, '按个计价（图×2/视频×6/音频×3）后端无实现，必须退役')
  assert.doesNotMatch(card, /\['原生音频', 8\]/, '「原生音频 +8」后端无实现，必须退役')
  assert.doesNotMatch(card, /Math\.max\(0, duration - 5\) \* 2/, '「时长每多 1s +2」与实价（每秒 6）不符，必须退役')
  // 读数形态：标「预估」+ 服务端报价来源。
  assert.match(chip, /creditChipEstimateSuffix/, '读数必须标「预估」（走字典）')
  assert.match(chip, /creditTitleServerQuote/, 'title 必须说明数字来自服务端报价（走字典）')
  const dict = await read('src/client/studio-ui-dicts.ts')
  assert.match(dict, /creditChipEstimateSuffix: ' · 预估'/, '「· 预估」真值必须保留在字典')
  assert.match(dict, /creditTitleServerQuote: '[^']*服务端报价/, 'title 真值必须保留在字典')
})

test('REQ-031 摄像机标记 chip：开启后挂输入框上方，× 移除', async () => {
  const card = await read('src/client/canvas/NodeInputCard.tsx')
  assert.match(card, /\{isVideo && cameraOn && \(\n\s*<div className="csCamMarkerRow">/, '标记 chip 必须 video 形态且摄像机开启时渲染')
  assert.match(card, /commitPrompt\('cameraPrefix', ''\)/, '× 必须清 cameraPrefix 参数')
  // 两形态共用**同一个面板组件**（`RigPicker`，tone=dark），副文案按形态区分。
  // 改造前这里断言的是两条「副文案里的旧措辞」（机型/焦段、参数已作为标记…）；随
  // 四轴收敛一并改写 —— 术语统一为 机身 / 镜头 / 焦距 / 光圈，副文案补上「四轴齐全才拼串」
  // 这条前缀通道的真实语义（空轴补默认，不允许部分填充）。
  assert.match(card, /<RigPicker\n\s+tone="dark"\n\s+channel="prefix"/, '两处摄像机 chip 必须挂同一个 RigPicker（不许再有第二套四列实现）')
  // 2026-12-23 图片编辑卡改版：image 侧去掉摄像机 / 风格 / 模型 chip，只留画幅·清晰度；
  // 摄像机面板保留在 video 侧（副文案 vinCameraSubVideo）。
  assert.doesNotMatch(card, /cameraPopNode\(t\('vinCameraSubImage'\)\)/, 'image 侧不得再挂摄像机 chip（只留画幅/清晰度）')
  assert.match(card, /cameraPopNode\(t\('vinCameraSubVideo'\)\)/, 'video 副文案必须写清「改完立即生效」与「四轴齐全才拼串」')
  const uiDicts = await read('src/client/studio-ui-dicts.ts')
  assert.match(uiDicts, /vinCameraSubImage: '参数作为标记挂在输入框，与预设风格叠加生效 · 四轴齐全才拼串'/, 'image 副文案真值必须保留')
  assert.match(uiDicts, /vinCameraSubVideo: '改完立即拼进前缀（不计费，与风格叠加）· 四轴齐全才拼串'/, 'video 副文案真值必须保留')
})

test('REQ-031 运镜 chip：Step 3 转真（影片设置面板接入，占位禁用退役）', async () => {
  const card = await read('src/client/canvas/NodeInputCard.tsx')
  assert.match(card, /togglePop\('film'\)/, '运镜 chip 必须激活并打开影片设置面板')
  assert.equal(card.includes('Step 3 接入（CV-282）'), false, 'Step 2 的占位禁用注记必须退役')
  assert.match(card, /csChipPop csFilmPop/, '影片设置弹层必须挂 csFilmPop（688px 居中形态）')
})

test('REQ-031 底栏双分支：2026-12-23 图片编辑卡精简（去掉模型/风格/摄像机），video 分支保留', async () => {
  const card = await read('src/client/canvas/NodeInputCard.tsx')
  // 2026-12-23 改版：图片只留参考图 / 提示词 / 画幅 / 清晰度 —— 模型不再让用户选。
  assert.doesNotMatch(card, /MODEL_OPTIONS/, 'image 模型三选已从卡片移除')
  assert.doesNotMatch(card, /commitPrompt\('modelOverride', option\.value\)/, '模型覆盖不再有卡片入口（既有参数仍透传给报价）')
  assert.match(card, /<CreditChip params=\{imageQuoteParams\}/, 'image 积分读数必须走服务端报价（前端价目表 2026-11-24 退役）')
  // 双分支结构：image 走条件分支，video 走新分支。
  assert.match(card, /\{form === 'image' \? \(/, '底栏必须按形态双分支')
})
