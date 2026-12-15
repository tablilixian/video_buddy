/**
 * canvas-actions 纯函数冒烟测试：CV-505 的重试判据分层（能力 `canReplayNode` /
 * 策略 `retryActionFor`）、CV-037 右键菜单内外按下判定。直连 Host tsc 编译产物
 * `lib/canvas-actions.js`。
 *
 * 注册表要显式 import：`retryActionFor` 的「未知 terminal → ask-agent」兜底读
 * `uiKind`，而 catalog 是自注册模块（不 import 就只有启发式可用）。
 *
 * 运行：corepack yarn workspace canvas-studio test:smoke
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { assetDownloadName, canDownloadNode, canReplayNode, canRetryNode, computeNudge, isGenerationEdge, isManualImportAsset, isStoryboardReviewCard, retryActionFor, shouldKeepMenuOpen } from '../lib/canvas-actions.js'
import { RETRY_ACTION_COPY, isRetryAction } from '../lib/failure-action.js'
import { isReplayable } from '../lib/node-params.js'
import '../lib/errors/catalog.js'

/** 构造一个最小合法画布节点。 */
function node(extra = {}) {
  return {
    id: 'n1',
    kind: 'image',
    url: '/assets/n1.png',
    x: 0,
    y: 0,
    width: 480,
    height: 270,
    createdAt: 1,
    ...extra,
  }
}

test('canReplayNode：agent 生成失败的节点可重放（工具在真实分支 + 参数可解析）', () => {
  assert.equal(canReplayNode(node({
    origin: 'agent',
    toolName: 'image_generate',
    generationPrompt: JSON.stringify({ prompt: '一只猫' }),
    error: '生成超时',
  })), true)
})

test('canReplayNode：缺少 toolName / generationPrompt 不可重放', () => {
  // 上传失败、手动导入等节点没有可重放参数 —— 徽章必须保持不可点，
  // 否则点击只会得到「没有可重放的生成参数」的二次错误。
  assert.equal(canReplayNode(node({ error: '上传失败' })), false)
  assert.equal(canReplayNode(node({ error: 'x', toolName: 'image_generate' })), false)
  assert.equal(canReplayNode(node({ error: 'x', generationPrompt: '{"prompt":"猫"}' })), false)
})

test('canReplayNode：有 generationPrompt 但工具没有重放分支 → 不可重放（CV-505 反例）', () => {
  // `tts_narration` 有一份完整可解析的参数，但 generateAsset 没有它的分支。
  // 旧判据（只看 toolName + generationPrompt）在这里判真 ⇒ 按钮点了必然失败。
  assert.equal(canReplayNode(node({
    kind: 'audio',
    toolName: 'tts_narration',
    generationPrompt: JSON.stringify({ txt_prompt: '念一段旁白', instruct_prompt: '沉稳' }),
    error: '生成失败',
  })), false)
})

test('canReplayNode：生成中的节点不可重放', () => {
  assert.equal(canReplayNode(node({
    toolName: 'image_generate',
    generationPrompt: JSON.stringify({ prompt: '一只猫' }),
    isLoading: true,
  })), false)
})

test('canReplayNode ⇒ isReplayable：徽章可点即必然真的重放（不变量）', () => {
  const samples = [
    node({ toolName: 'image_generate', generationPrompt: JSON.stringify({ prompt: '一只猫' }) }),
    node({ kind: 'audio', toolName: 'music_generation', generationPrompt: JSON.stringify({ caption_prompt: 'lofi' }) }),
    node({ kind: 'audio', toolName: 'tts_narration', generationPrompt: JSON.stringify({ txt_prompt: '旁白' }) }),
    node({ toolName: 'image_generate', generationPrompt: 'not json' }),
    node({ error: '上传失败' }),
    node({ toolName: 'image_generate', generationPrompt: JSON.stringify({ prompt: '猫' }), isLoading: true }),
  ]
  for (const sample of samples) {
    if (canReplayNode(sample)) assert.equal(isReplayable(sample), true, `可重放必须 ⊆ isReplayable：${sample.toolName}`)
  }
  // 有 error 也照判：判据只看能力，不因为红了就放宽。
  assert.equal(canReplayNode(node({ toolName: 'video_generate', generationPrompt: JSON.stringify({ prompt: 'x' }), error: '超时' })), true)
})

test('canRetryNode（已废弃）转调 canReplayNode：两者结论恒等', () => {
  const samples = [
    node({ toolName: 'image_generate', generationPrompt: JSON.stringify({ prompt: '一只猫' }) }),
    node({ kind: 'audio', toolName: 'tts_narration', generationPrompt: JSON.stringify({ txt_prompt: '旁白' }) }),
    node({ toolName: 'image_generate', generationPrompt: 'not json' }),
    node({ error: '上传失败' }),
  ]
  for (const sample of samples) {
    assert.equal(canRetryNode(sample), canReplayNode(sample), 'deprecated 出口不得再自己算一遍')
  }
})

/** 可重放节点（默认形态），用于动作表用例。 */
function replayable(extra = {}) {
  return node({ toolName: 'image_generate', generationPrompt: JSON.stringify({ prompt: '一只猫' }), error: '生成失败', ...extra })
}

test('retryActionFor：码表全覆盖（动作与该码 recoveryHint 的语义一致）', () => {
  const cases = [
    ['CS-GEN-206', 'retry'],              // 执行期失败，重放确实可能成功
    ['CS-BILL-001', 'billing'],           // 余额闸，重试必然再失败
    ['CS-BILL-002', 'billing'],           // quote 硬闸（P0-0 补 uiKind 的那条）
    ['CS-PROV-001', 'settings'],          // 执行期缺 Key
    ['CS-PROV-011', 'settings'],          // provider 解析失败
    ['CS-PROV-012', 'settings'],
    ['CS-GEN-210', 'ask-agent'],          // 归档失败：不给重试（D1 第一档）
    ['CS-GEN-211', 'retry'],              // 结果过期：普通重试（D1 第二档）
    ['CS-GEN-212', 'retry-with-cost'],    // 后端超时：换参数后重试（D1 第三档）
    ['CS-NODE-001', 'ask-agent'],         // 不可重放：让 AI 重新规划，别再点
    ['CS-USER-001', 'library'],           // 素材类（与 turn-notice 的 7 条同源）
    ['CS-LIB-003', 'library'],
  ]
  for (const [code, expected] of cases) {
    assert.equal(retryActionFor(replayable({ errorCode: code })), expected, `${code} 应给 ${expected}`)
  }
})

test('retryActionFor：无码 → retry（安全默认，绝不落 none）', () => {
  assert.equal(retryActionFor(replayable({ error: '生成超时' })), 'retry')
  // 未登记码同样 fail-open（供应商原始错误永远会有）。
  assert.equal(retryActionFor(replayable({ errorCode: 'network_error', error: 'socket hang up' })), 'retry')
})

test('retryActionFor：未知 terminal 码 → ask-agent（uiKind 只作兜底）', () => {
  // CS-STORY-002 已登记为 terminal 但不在显式码表里 —— 终态一律不给重试。
  assert.equal(retryActionFor(replayable({ errorCode: 'CS-STORY-002', error: '故事板已落地' })), 'ask-agent')
})

test('retryActionFor：码说重试但节点不可重放 → ask-agent（不给死循环按钮）', () => {
  // 这正是 CS-NODE-001 死循环的形态：点了必然失败、按钮还在。
  const noReplay = node({
    kind: 'audio',
    toolName: 'tts_narration',
    generationPrompt: JSON.stringify({ txt_prompt: '旁白' }),
    error: '生成失败',
    errorCode: 'CS-GEN-206',
  })
  assert.equal(retryActionFor(noReplay), 'ask-agent')
  assert.equal(canReplayNode(noReplay), false)
})

test('retryActionFor：生成中 → none（任何动作都会撞状态守卫）', () => {
  assert.equal(retryActionFor(replayable({ isLoading: true })), 'none')
})

test('retryActionFor ⇒ canReplayNode：出现重试按钮就必然真会重放（单向，不是等价）', () => {
  // 反向不成立是**设计**：码说「去充值 / 让 AI 处理」时，节点哪怕参数完好也不给重试
  // （给了就必然再失败）。所以只能断言单向：有按钮 ⇒ 有能力。
  const samples = [
    replayable(),
    replayable({ errorCode: 'CS-GEN-206' }),
    replayable({ errorCode: 'CS-GEN-211' }),
    replayable({ errorCode: 'CS-GEN-212' }),
    replayable({ errorCode: 'CS-BILL-001' }),
    replayable({ errorCode: 'CS-GEN-210' }),
    node({ kind: 'audio', toolName: 'tts_narration', generationPrompt: JSON.stringify({ txt_prompt: '旁白' }), error: 'x' }),
    node({ error: '上传失败' }),
    replayable({ isLoading: true }),
  ]
  for (const sample of samples) {
    if (isRetryAction(retryActionFor(sample))) {
      assert.equal(canReplayNode(sample), true, '给了重试按钮就必须真能重放')
    }
  }
  // 健康节点（无 error / 无码）仍走重试：这是节点卡片「重新生成」的既有语义。
  assert.equal(retryActionFor(replayable({ error: undefined })), 'retry')
})

test('RETRY_ACTION_COPY：只有 retry-with-cost 提「会计费」（D4 只做文案）', () => {
  const cost = RETRY_ACTION_COPY['retry-with-cost']
  for (const text of [cost.badge, cost.menu, cost.bar, cost.title]) {
    assert.match(text, /会计费|再扣一次积分/u, '成本提示必须出现在每个出口')
  }
  const plain = RETRY_ACTION_COPY.retry
  for (const text of [plain.badge, plain.menu, plain.bar]) {
    assert.doesNotMatch(text, /会计费|扣/u, '普通重试不得提扣费')
  }
})

/** 菜单容器桩：以对象身份判断是否「包含」目标。 */
function menuContaining(...members) {
  return { contains: (other) => members.includes(other) }
}

test('shouldKeepMenuOpen：按在菜单内部 → 保持打开（CV-037 回归）', () => {
  const item = { tag: 'button' }
  const menu = menuContaining(item)
  assert.equal(shouldKeepMenuOpen(item, menu), true)
})

test('shouldKeepMenuOpen：按在菜单外部 → 关闭', () => {
  const menu = menuContaining({ tag: 'button' })
  assert.equal(shouldKeepMenuOpen({ tag: 'canvas' }, menu), false)
})

test('shouldKeepMenuOpen：菜单未挂载或空目标 → 不拦截（走关闭）', () => {
  assert.equal(shouldKeepMenuOpen({ tag: 'button' }, null), false)
  assert.equal(shouldKeepMenuOpen(null, menuContaining({})), false)
  assert.equal(shouldKeepMenuOpen(undefined, menuContaining({})), false)
})

test('canDownloadNode：图片 / 视频节点有 url 才可下载', () => {
  assert.equal(canDownloadNode(node({ kind: 'image', url: '/assets/a.png' })), true)
  assert.equal(canDownloadNode(node({ kind: 'video', url: '/assets/a.mp4' })), true)
})

test('canDownloadNode：缺 url 或非媒体节点不可下载', () => {
  // sticky / text / prompt / group 是画布标注，没有实体产物可另存。
  assert.equal(canDownloadNode(node({ kind: 'image', url: undefined })), false)
  assert.equal(canDownloadNode(node({ kind: 'image', url: '' })), false)
  for (const kind of ['sticky', 'text', 'prompt', 'group']) {
    assert.equal(canDownloadNode(node({ kind, url: '/assets/a.png' })), false)
  }
})

test('assetDownloadName：优先用 Drama 落盘 filename（与 agent 的 @ref 句柄对得上）', () => {
  assert.equal(
    assetDownloadName(node({ kind: 'image', filename: 'ref-a1b2.png', title: '分镜 1' })),
    'ref-a1b2.png',
  )
})

test('assetDownloadName：无 filename 时按标题补扩展名', () => {
  assert.equal(assetDownloadName(node({ kind: 'video', title: '成片' })), '成片.mp4')
  assert.equal(assetDownloadName(node({ kind: 'image', title: '角色定妆' })), '角色定妆.png')
})

test('assetDownloadName：标题已带扩展名时不重复补', () => {
  assert.equal(assetDownloadName(node({ kind: 'image', title: '角色.jpg' })), '角色.jpg')
})

test('assetDownloadName：filename 与 title 都缺时退回节点 id', () => {
  assert.equal(assetDownloadName(node({ id: 'abcdef1234567890', kind: 'video' })), 'canvas-abcdef12.mp4')
})

test('assetDownloadName：文件名中的路径分隔符被清洗', () => {
  // 真威胁是路径分隔符（会让下载落到非预期目录）；清洗后只剩平铺文件名。
  assert.equal(assetDownloadName(node({ kind: 'image', title: 'a/b\\c:d*e?f"g<h>i|j' })), 'a-b-c-d-e-f-g-h-i-j.png')
})

test('computeNudge：每个选中节点按增量平移（CV-017）', () => {
  const nodes = [node({ id: 'a', x: 10, y: 20 }), node({ id: 'b', x: 0, y: 0 })]
  assert.deepEqual(
    computeNudge(nodes, ['a', 'b'], 1, -1),
    [{ id: 'a', x: 11, y: 19 }, { id: 'b', x: 1, y: -1 }],
  )
})

test('computeNudge：锁定节点跳过（与拖拽行为一致）', () => {
  const nodes = [node({ id: 'a', x: 10, y: 20, locked: true }), node({ id: 'b', x: 0, y: 0 })]
  assert.deepEqual(computeNudge(nodes, ['a', 'b'], 10, 0), [{ id: 'b', x: 10, y: 0 }])
})

test('computeNudge：选中 id 不在节点表中 / 空选 → 无指令', () => {
  assert.deepEqual(computeNudge([node({ id: 'a' })], ['ghost'], 1, 1), [])
  assert.deepEqual(computeNudge([node({ id: 'a' })], [], 1, 1), [])
})

test('REQ-041 §9.5：分镜卡判据覆盖两种生产者；模型生成的片段卡与手写文本不算', () => {
  // 真实项目里的分镜卡：operationType='storyboard'，靠 toolName 认。
  assert.equal(isStoryboardReviewCard(node({
    kind: 'text', operationType: 'storyboard', toolName: 'seedStoryboardShot', segmentRef: 'spec:s1',
  })), true)
  assert.equal(isStoryboardReviewCard(node({
    kind: 'text', toolName: 'submit_storyboard_for_approval', segmentRef: 'spec:s1',
  })), true)
  assert.equal(isStoryboardReviewCard(node({ kind: 'video', toolName: 'seedStoryboardShot' })), false)
  assert.equal(isStoryboardReviewCard(node({ kind: 'text', toolName: 'video_generate' })), false)
  assert.equal(isStoryboardReviewCard(node({ kind: 'text' })), false)
})

test('isGenerationEdge：target 带生成操作类型判真，import/缺省/无 target 判假', () => {
  assert.equal(isGenerationEdge(node({ operationType: 'image-to-video' })), true, '生成产物节点（重试按血缘取材）')
  assert.equal(isGenerationEdge(node({ operationType: 'import' })), false, '导入边只是引用记录，断开不打扰')
  assert.equal(isGenerationEdge(node()), false, 'operationType 缺省 = import 兜底')
  assert.equal(isGenerationEdge(undefined), false, 'target 已被删（边悬空）——按非生成边直接断')
})

test('isManualImportAsset：手动上传的图片/视频/音频判真（不弹输入卡）', () => {
  // 2026-12-15：素材只有 origin+kind 这一个稳定交集 —— 图片/音频没写
  // operationType，视频写了，判据不能依赖它。
  assert.equal(isManualImportAsset(node({ origin: 'manual', kind: 'image' })), true)
  assert.equal(isManualImportAsset(node({ origin: 'manual', kind: 'video', operationType: 'import', toolName: 'upload_video' })), true)
  assert.equal(isManualImportAsset(node({ origin: 'manual', kind: 'audio' })), true)
})

test('isManualImportAsset：agent 导入节点 / 手动文本便签不纳入（manual-only 边界）', () => {
  // agent 用 attach_canvas_asset 登记的产物维持现状（用户拍板 manual-only）。
  assert.equal(isManualImportAsset(node({
    origin: 'agent', kind: 'video', operationType: 'import', toolName: 'attach_canvas_asset',
  })), false, 'agent 导入节点不隐藏输入卡')
  assert.equal(isManualImportAsset(node({ origin: 'agent', kind: 'image' })), false)
  // 手动文本便签有自己的编辑语义，不能误伤。
  assert.equal(isManualImportAsset(node({ origin: 'manual', kind: 'text', operationType: 'import' })), false)
  assert.equal(isManualImportAsset(node({ kind: 'image' })), false, 'origin 缺省不算手动')
  assert.equal(isManualImportAsset(node({ origin: 'manual', kind: 'group' })), false)
})
