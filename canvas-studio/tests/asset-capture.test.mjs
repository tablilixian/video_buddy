/**
 * P4 画布产物捕获逻辑的冒烟测试（Node 内置 test runner）。
 *
 * 直连 Host 侧编译产物 lib/asset-capture.js（src/asset-capture.ts 只含
 * type-only 的 @deepseek-ai 导入，产物无运行时 dsh 依赖，可独立加载）。
 * 运行：corepack yarn workspace canvas-studio test:smoke
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  isStudioTool,
  extractAssetUrl,
  createAssetCaptureDefinition,
  WORKFLOW_TOOLS,
  CANCELLED_ERROR_CODES,
  NO_ARTIFACT_ERROR_CODES,
  PRE_EXECUTION_ERROR_CODES,
} from '../lib/asset-capture.js'
import { STORYBOARD_TOUCH_MARKER } from '../lib/tool-result-text.js'

/** 合成 tool/call 事件。 */
function toolCallEvent(name, callId, args = '{}') {
  return { type: 'tool/call', data: { callId, name, arguments: args } }
}

/** 合成 tool/result 事件。 */
function toolResultEvent(callId, content, surfaceOp = 'append', error) {
  const data = { message: { source: { callId }, content } }
  if (error !== undefined) data.error = error
  return { type: 'tool/result', surfaceOp, data }
}

/** renderResult 产出的真实文本块形态。 */
function renderText(url, sizeText) {
  return [{ type: 'text', text: `已生成产物: ${url} (${sizeText})` }]
}

/**
 * 模拟 assembler 组装后的 ConversationMatch：真实框架把 match(event) 的
 * {id, role} 连同事件本身组装成带 event/location/role 的完整匹配，再交给
 * start / update。
 */
function matchOf(event) {
  return { event, role: event.type === 'tool/call' ? 'start' : 'update' }
}

const IMAGE_URL = 'http://127.0.0.1:8899/canvas-studio/assets/p1/abc.png'
const VIDEO_URL = 'http://127.0.0.1:8899/canvas-studio/assets/p1/xyz.mp4'

test('isStudioTool 认画布媒体工具，不认外部工具', () => {
  assert.equal(isStudioTool('image_generate'), true)
  assert.equal(isStudioTool('video_generate'), true)
  assert.equal(isStudioTool('video_composite'), true)
  assert.equal(isStudioTool('tool-bash'), false)
  assert.equal(isStudioTool(''), false)
})

test('2026-09-07 补漏：character_generate / compose_video / character_sheet 都在媒体白名单', () => {
  // character_generate 不在白名单时，tool/call 不建 start → tool/result 的
  // update 找不到挂载点 → reloadCanvas 永不触发，产物要切窗口才出现。
  for (const name of ['character_generate', 'compose_video', 'character_sheet', 'music_generation']) {
    assert.equal(isStudioTool(name), true, `${name} 应属于画布媒体工具`)
  }
  // 2026-09-11 收敛：已删除的工具不应残留在白名单里。
  for (const gone of ['inpaint', 'style_transfer', 'storyboard_generate', 'storyboard_split']) {
    assert.equal(isStudioTool(gone), false, `${gone} 已删除，不应还在媒体白名单`)
  }
  const def = createAssetCaptureDefinition({ reloadCanvas: () => {}, getSelectedProjectId: () => null })
  assert.deepEqual(def.match(toolCallEvent('character_generate', 'cg1')), { id: 'cg1', role: 'start' })
  assert.deepEqual(def.match(toolCallEvent('compose_video', 'cv1')), { id: 'cv1', role: 'start' })
})

test('REQ-022：拍摄定稿 / 文案在 WORKFLOW_TOOLS（结算触发 onToolFinished）', () => {
  const finished = []
  const def = createAssetCaptureDefinition({
    reloadCanvas: () => {},
    getSelectedProjectId: () => 'p1',
    onToolFinished: (projectId, toolName) => finished.push({ projectId, toolName }),
  })
  for (const name of ['write_storyboard', 'write_script']) {
    assert.deepEqual(def.match(toolCallEvent(name, 'w1')), { id: 'w1', role: 'start' }, name)
    def.start({}, matchOf(toolCallEvent(name, 'w1')))
    def.update(
      { state: { toolName: name, sourceUrl: '', kind: 'workflow' } },
      matchOf(toolResultEvent('w1', [])),
    )
    assert.deepEqual(finished.at(-1), { projectId: 'p1', toolName: name }, `${name} 结算应回调 onToolFinished`)
  }
})

test('CV-130：music_generation 在媒体白名单（漏登记 = 产物落盘但画布不刷新）', () => {
  // 这类漏登记的症状极具迷惑性：音频确实生成了、canvas.json 也写了，只是
  // tool/call 不建 start → tool/result 的 update 找不到挂载点 → reloadCanvas
  // 永不触发，用户必须切窗口/重开项目才看得到。新增「会落画布节点」的工具时
  // 必须同步登记，本用例是防回弹闸门。
  assert.equal(isStudioTool('music_generation'), true)
  const def = createAssetCaptureDefinition({ reloadCanvas: () => {}, getSelectedProjectId: () => null })
  assert.deepEqual(def.match(toolCallEvent('music_generation', 'mg1')), { id: 'mg1', role: 'start' })
})

test('R3：download_image 在 WORKFLOW_TOOLS（落画布节点后触发 reloadCanvas，同 attach_canvas_asset）', () => {
  assert.equal(WORKFLOW_TOOLS.has('download_image'), true)
  const def = createAssetCaptureDefinition({ reloadCanvas: () => {}, getSelectedProjectId: () => 'p1' })
  assert.deepEqual(def.match(toolCallEvent('download_image', 'di1')), { id: 'di1', role: 'start' })
})

test('CV-130：music_generation 结算触发 reloadCanvas（kind=audio 走媒体分支而非 workflow）', () => {
  const reloaded = []
  const calls = []
  const finished = []
  const def = createAssetCaptureDefinition({
    reloadCanvas: (projectId) => reloaded.push(projectId),
    getSelectedProjectId: () => 'p1',
    onToolCall: (projectId, info) => calls.push(info),
    onToolFinished: (projectId, toolName) => finished.push(toolName),
  })
  const state = def.start(undefined, matchOf(toolCallEvent('music_generation', 'mg2')))
  assert.equal(state.kind, 'audio')
  assert.equal(calls.length, 1)
  assert.equal(calls[0].kind, 'audio', '占位节点应为 audio（不是 video，也不是 workflow）')
  def.update({ state }, matchOf(toolResultEvent('mg2', [{ type: 'text', text: 'BGM 已生成并落到画布' }])))
  assert.deepEqual(reloaded, ['p1'], '音频产物落盘后必须触发画布重载')
  assert.deepEqual(finished, [], '音频是媒体工具，不走 workflow 结算分支')
})

test('extractAssetUrl 从 renderResult 文本块抽取 URL', () => {
  assert.equal(extractAssetUrl(renderText(IMAGE_URL, '1024x1024')), IMAGE_URL)
  assert.equal(extractAssetUrl(renderText(VIDEO_URL, '1280x720, 5s')), VIDEO_URL)
  assert.equal(extractAssetUrl([{ type: 'reasoning', text: 'thinking' }]), null)
  assert.equal(extractAssetUrl([{ type: 'text', text: '没有链接' }]), null)
  assert.equal(extractAssetUrl(undefined), null)
})

test('match：画布工具 tool/call → start，其它工具 → null', () => {
  const def = createAssetCaptureDefinition({ reloadCanvas: () => {}, getSelectedProjectId: () => null })
  assert.deepEqual(def.match(toolCallEvent('image_generate', 'c1')), { id: 'c1', role: 'start' })
  assert.deepEqual(def.match(toolCallEvent('video_composite', 'c2')), { id: 'c2', role: 'start' })
  assert.equal(def.match(toolCallEvent('tool-bash', 'c3')), null)
})

test('match：画布工具 tool/result（任意 surfaceOp）→ update', () => {
  const def = createAssetCaptureDefinition({ reloadCanvas: () => {}, getSelectedProjectId: () => null })
  assert.deepEqual(
    def.match(toolResultEvent('c1', renderText(IMAGE_URL, '1024x1024'))),
    { id: 'c1', role: 'update' },
  )
  // 非 append / 缺少 surfaceOp 也视为 update（重载幂等，重复无害）
  assert.deepEqual(
    def.match(toolResultEvent('c1', renderText(IMAGE_URL, '1024x1024'), { op: 'replace', start: 1, end: 5 })),
    { id: 'c1', role: 'update' },
  )
  const noOp = {
    type: 'tool/result',
    data: { message: { source: { callId: 'c1' }, content: renderText(IMAGE_URL, '1024x1024') } },
  }
  assert.deepEqual(def.match(noOp), { id: 'c1', role: 'update' })
  // 注：tool/result 不按工具名过滤——框架按 callId 与已 start 的画布工具节点
  // 关联，reload 幂等，误匹配非画布工具结果也不会产生副作用。
})

test('start：toolName 与参考图参数进入 state', () => {
  const def = createAssetCaptureDefinition({ reloadCanvas: () => {}, getSelectedProjectId: () => null })
  const args = JSON.stringify({ imageUrl: IMAGE_URL, duration: 5 })
  const state = def.start(undefined, matchOf(toolCallEvent('video_generate', 'c1', args)))
  assert.equal(state.toolName, 'video_generate')
  assert.equal(state.sourceUrl, IMAGE_URL)
  const noRef = def.start(undefined, matchOf(toolCallEvent('image_generate', 'c1')))
  assert.equal(noRef.toolName, 'image_generate')
  assert.equal(noRef.sourceUrl, '')
})

test('update：选中项目时触发画布重载（无论结果文本是否含 URL）', () => {
  const reloaded = []
  const def = createAssetCaptureDefinition({
    reloadCanvas: (projectId) => reloaded.push(projectId),
    getSelectedProjectId: () => 'p1',
  })
  const state = def.start(undefined, matchOf(toolCallEvent('image_generate', 'c1')))
  def.update({ state }, matchOf(toolResultEvent('c1', renderText(IMAGE_URL, '1024x1024'))))
  assert.deepEqual(reloaded, ['p1'])
  // 即使是「生成失败」文本，只要选中了项目也会触发重载（幂等）
  const def2 = createAssetCaptureDefinition({
    reloadCanvas: (projectId) => reloaded.push(projectId),
    getSelectedProjectId: () => 'p1',
  })
  const s2 = def2.start(undefined, matchOf(toolCallEvent('image_generate', 'c2')))
  def2.update({ state: s2 }, matchOf(toolResultEvent('c2', [{ type: 'text', text: '生成失败' }])))
  assert.deepEqual(reloaded, ['p1', 'p1'])
})

test('update：未选中项目不触发重载', () => {
  const reloaded = []
  const def = createAssetCaptureDefinition({
    reloadCanvas: (projectId) => reloaded.push(projectId),
    getSelectedProjectId: () => null,
  })
  const state = def.start(undefined, matchOf(toolCallEvent('image_generate', 'c2')))
  def.update({ state }, matchOf(toolResultEvent('c2', renderText(IMAGE_URL, '1024x1024'))))
  assert.equal(reloaded.length, 0)
})

test('update：返回原 state（不吞状态）', () => {
  const def = createAssetCaptureDefinition({ reloadCanvas: () => {}, getSelectedProjectId: () => null })
  const state = def.start(undefined, matchOf(toolCallEvent('image_generate', 'c1')))
  const next = def.update({ state }, matchOf(toolResultEvent('c1', renderText(IMAGE_URL, '1024x1024'))))
  assert.equal(next, state)
})

test('start：选中项目时经 onToolCall 放置占位节点（kind/runId/arguments）', () => {
  const calls = []
  const def = createAssetCaptureDefinition({
    reloadCanvas: () => {},
    getSelectedProjectId: () => 'p1',
    onToolCall: (projectId, info) => calls.push({ projectId, info }),
  })
  const args = JSON.stringify({ prompt: '小船', imageUrl: IMAGE_URL, duration: 5 })
  def.start(undefined, matchOf(toolCallEvent('video_generate', 'c9', args)))
  assert.deepEqual(calls, [{
    projectId: 'p1',
    info: { toolName: 'video_generate', runId: 'c9', kind: 'video', arguments: args },
  }])
  // 无参考图参数时 arguments 保留原样（供 generationPrompt 重放）
  const calls2 = []
  const def2 = createAssetCaptureDefinition({
    reloadCanvas: () => {},
    getSelectedProjectId: () => 'p1',
    onToolCall: (projectId, info) => calls2.push(info),
  })
  def2.start(undefined, matchOf(toolCallEvent('image_generate', 'c10')))
  assert.deepEqual(calls2, [{ toolName: 'image_generate', runId: 'c10', kind: 'image', arguments: '{}' }])
})

test('start：未选中项目时不调用 onToolCall', () => {
  const calls = []
  const def = createAssetCaptureDefinition({
    reloadCanvas: () => {},
    getSelectedProjectId: () => null,
    onToolCall: (projectId, info) => calls.push({ projectId, info }),
  })
  def.start(undefined, matchOf(toolCallEvent('image_generate', 'c11')))
  assert.equal(calls.length, 0)
})

test('update：tool/result 失败时经 onToolError 标记占位节点错误 —— 按受众决定是否画红标', () => {
  // 真实事件形状（会话转录取证）：人读文案在 `message.content` 里（框架渲染为
  // `Error: <userMessage>`），`data.error` 是**结构化身份** `{ name, code }` ——
  // 它没有 `message` 字段。旧实现读 `error.message` ⇒ 恒 undefined ⇒ 所有失败
  // 都显示「生成失败」。
  const errors = []
  const def = createAssetCaptureDefinition({
    reloadCanvas: () => {},
    getSelectedProjectId: () => 'p1',
    onToolError: (projectId, runId, message) => errors.push({ projectId, runId, message }),
  })
  const state = def.start(undefined, matchOf(toolCallEvent('image_generate', 'c12')))
  const fail = (text, error) => {
    def.update({ state }, matchOf(toolResultEvent('c12', [{ type: 'text', text }], 'append', error)))
  }

  // ① 无码的裸失败（框架兜底）：展示文案，剥掉框架的 `Error: ` 协议前缀。
  fail('Error: 生成失败: HTTP 500', { name: 'Error' })
  // ② 含 user 受众的码：文案照常展示给用户。
  fail('Error: 参考图 @ref[女主] 未找到', { name: 'CanvasStudioError', code: 'CS-USER-001' })
  // ③ developer 受众的码（CS-NET-009 受限网段）：生产环境对用户隐藏 ⇒ **不画红标**。
  fail('Error: 下载地址不安全或不在允许范围内，已拒绝。', { name: 'CanvasStudioError', code: 'CS-NET-009' })
  // ④ auto 恢复的码（CS-NET-002）：静默处理 ⇒ 同样不画红标。
  fail('Error: fetch 传输层超时上限未生效', { name: 'CanvasStudioError', code: 'CS-NET-002' })
  // ⑤ 读不出任何文案：回退兜底文案（占位节点仍需可重试）。
  def.update({ state }, matchOf({ type: 'tool/result', surfaceOp: 'append', data: { error: 42, message: { source: { callId: 'c12' } } } }))

  assert.deepEqual(errors, [
    { projectId: 'p1', runId: 'c12', message: '生成失败: HTTP 500' },
    { projectId: 'p1', runId: 'c12', message: '参考图 @ref[女主] 未找到' },
    { projectId: 'p1', runId: 'c12', message: '生成失败' },
  ])
})

test('update：tool/result 携带 data.error 时不再触发画布重载', () => {
  const reloaded = []
  const errors = []
  const def = createAssetCaptureDefinition({
    reloadCanvas: (projectId) => reloaded.push(projectId),
    getSelectedProjectId: () => 'p1',
    onToolError: (projectId, runId) => errors.push({ projectId, runId }),
  })
  const state = def.start(undefined, matchOf(toolCallEvent('image_generate', 'c13')))
  def.update({ state }, matchOf(toolResultEvent('c13', [{ type: 'text', text: '失败' }], 'append', '网络错误')))
  assert.equal(reloaded.length, 0)
  assert.deepEqual(errors, [{ projectId: 'p1', runId: 'c13' }])
})

test('update：data.error 且未选中项目时不触发任何 hook', () => {
  const reloaded = []
  const errors = []
  const def = createAssetCaptureDefinition({
    reloadCanvas: (projectId) => reloaded.push(projectId),
    getSelectedProjectId: () => null,
    onToolError: (projectId, runId) => errors.push({ projectId, runId }),
  })
  const state = def.start(undefined, matchOf(toolCallEvent('image_generate', 'c14')))
  def.update({ state }, matchOf(toolResultEvent('c14', [{ type: 'text', text: '失败' }], 'append', '网络错误')))
  assert.equal(reloaded.length, 0)
  assert.equal(errors.length, 0)
})

// ---------------------------------------------------------------------------
// CV-239：取消类错误 → onToolCancelled（占位移除），不标红「生成失败」
// （2026-09-24「测试多任务2」会话：一次打断在画布留下约 10 个红色失败占位 ——
// 全部是「没派发」或「被取消」的调用，取消不是故障。）
// ---------------------------------------------------------------------------
test('update：取消类错误（ABORTED_BEFORE_DISPATCH / TOOL_ABORTED / CS-GEN-207）走 onToolCancelled，不标红失败', () => {
  const cancelled = []
  const errors = []
  const def = createAssetCaptureDefinition({
    reloadCanvas: () => {},
    getSelectedProjectId: () => 'p1',
    onToolError: (projectId, runId) => errors.push({ projectId, runId }),
    onToolCancelled: (projectId, runId) => cancelled.push({ projectId, runId }),
  })
  const state = def.start(undefined, matchOf(toolCallEvent('video_generate', 'c20')))
  const cancel = (code) => def.update(
    { state },
    matchOf(toolResultEvent('c20', [{ type: 'text', text: 'Error: 生成已取消。' }], 'append', { name: 'CanvasStudioError', code })),
  )

  cancel('ABORTED_BEFORE_DISPATCH') // 回合打断：同批排队的调用未派发（框架码）
  cancel('TOOL_ABORTED')            // 框架对执行中调用的用户取消
  cancel('CS-GEN-207')              // 本仓统一的生成取消码（executor / 排队 / dramaPost abort 归一）

  assert.deepEqual(cancelled, [
    { projectId: 'p1', runId: 'c20' },
    { projectId: 'p1', runId: 'c20' },
    { projectId: 'p1', runId: 'c20' },
  ])
  assert.deepEqual(errors, [], '取消不是故障，不得走 onToolError 标红')
})

test('update：未提供 onToolCancelled 钩子时，取消类错误退化为 onToolError（不崩）', () => {
  const errors = []
  const def = createAssetCaptureDefinition({
    reloadCanvas: () => {},
    getSelectedProjectId: () => 'p1',
    onToolError: (projectId, runId, message) => errors.push(message),
  })
  const state = def.start(undefined, matchOf(toolCallEvent('video_generate', 'c21')))
  def.update({ state }, matchOf(toolResultEvent('c21', [{ type: 'text', text: 'Error: 生成已取消。' }], 'append', { name: 'CanvasStudioError', code: 'CS-GEN-207' })))
  assert.deepEqual(errors, ['生成已取消。'])
})

// ---------------------------------------------------------------------------
// C-15/A-12（2026-10-02）：预检类失败（从未发起后端调用、不会落节点）占位直接
// 移除、不标红；developer/auto 受众的失败也不再留「洗不掉的生成中」块。
// ---------------------------------------------------------------------------
test('C-15/A-12：预检类失败移除占位（有 onToolCancelled 时），执行失败照旧标红', () => {
  const cancelled = []
  const errors = []
  const def = createAssetCaptureDefinition({
    reloadCanvas: () => {},
    getSelectedProjectId: () => 'p1',
    onToolError: (projectId, runId, message) => errors.push({ projectId, runId, message }),
    onToolCancelled: (projectId, runId) => cancelled.push({ projectId, runId }),
  })
  const state = def.start(undefined, matchOf(toolCallEvent('image_generate', 'c20')))
  const fail = (text, error) => {
    def.update({ state }, matchOf(toolResultEvent('c20', [{ type: 'text', text }], 'append', error)))
  }
  // ① 预检类（param-guard：文案明说「本次调用未执行」）→ 移除，不标红。
  fail('Error: prompt 含整篇占位词，本次调用未执行', { name: 'CanvasStudioError', code: 'CS-PARAM-002' })
  // ② 预检类（@ref 未找到）→ 移除。
  fail('Error: 参考图 @ref[女主] 未找到', { name: 'CanvasStudioError', code: 'CS-USER-001' })
  // ③ developer 受众 → 移除（此前卡死在「生成中」）。
  fail('Error: 下载地址不安全', { name: 'CanvasStudioError', code: 'CS-NET-009' })
  // ④ 执行期失败（后端已调用）→ 照旧标红（红卡可一键重试，有存在价值）。
  fail('Error: 生成失败（后端返回错误）：……', { name: 'CanvasStudioError', code: 'CS-GEN-206' })

  assert.deepEqual(cancelled, [
    { projectId: 'p1', runId: 'c20' },
    { projectId: 'p1', runId: 'c20' },
    { projectId: 'p1', runId: 'c20' },
  ], '预检 ×2 + developer ×1 共三次移除')
  assert.deepEqual(errors, [
    { projectId: 'p1', runId: 'c20', message: '生成失败（后端返回错误）：……' },
  ], '只有执行期失败标红')
})

// CV-502 · F1：恢复者不是用户 ⇒ 红标重试卡没有意义，占位直接移除。
test('F1：CS-AGENT-FIX / 终态码撤占位；CS-USER-ERR（用户可修）仍标红', () => {
  const cancelled = []
  const errors = []
  const def = createAssetCaptureDefinition({
    reloadCanvas: () => {},
    getSelectedProjectId: () => 'p1',
    onToolError: (projectId, runId, message) => errors.push({ projectId, runId, message }),
    onToolCancelled: (projectId, runId) => cancelled.push({ projectId, runId }),
  })
  const state = def.start(undefined, matchOf(toolCallEvent('tts_narration', 'c22')))
  const fail = (text, code) => def.update(
    { state },
    matchOf(toolResultEvent('c22', [{ type: 'text', text }], 'append', { name: 'CanvasStudioError', code })),
  )
  fail('Error: 预算贴线：373 字按 6.85 字/秒估算超出上限', 'CS-AGENT-FIX')
  fail('Error: 本项目已落地，版本写操作已冻结', 'CS-STORY-002')
  fail('Error: 参考音频文件不存在，请重新上传', 'CS-USER-ERR')

  assert.deepEqual(cancelled, [
    { projectId: 'p1', runId: 'c22' },
    { projectId: 'p1', runId: 'c22' },
  ], 'AI 自愈 / 无人可恢复的拒收撤占位')
  assert.deepEqual(errors.map((entry) => entry.message), ['参考音频文件不存在，请重新上传'], '用户能修的仍留红卡')
})

test('F3：同一 runId 的结果重放不重复上报（assembler 会 replay）', () => {
  const failures = []
  const successes = []
  const def = createAssetCaptureDefinition({
    reloadCanvas: () => {},
    getSelectedProjectId: () => 'p1',
    onToolFailure: (projectId, failure) => failures.push({ projectId, ...failure }),
    onToolSuccess: (projectId, toolName) => successes.push({ projectId, toolName }),
  })
  const state = def.start(undefined, matchOf(toolCallEvent('image_generate', 'c40')))
  const success = matchOf(toolResultEvent('c40', [{ type: 'text', text: '已生成' }], 'append'))
  const failure = matchOf(toolResultEvent('c40', [{ type: 'text', text: 'Error: 参数超限' }], 'append', { name: 'CanvasStudioError', code: 'CS-AGENT-FIX' }))
  // 模拟重建 / compaction 后的整段 replay：同一事件被 update 多次。
  def.update({ state }, success)
  def.update({ state }, success)
  def.update({ state }, failure)
  def.update({ state }, failure)
  def.update({ state }, failure)

  assert.equal(successes.length, 1, '同一次成功只累计一次')
  assert.equal(failures.length, 1, '同一次失败只累计一次')
})

test('F3：失败与成功都上报轮末总结信号（取消带 cancelled 标记）', () => {
  const failures = []
  const successes = []
  const def = createAssetCaptureDefinition({
    reloadCanvas: () => {},
    getSelectedProjectId: () => 'p1',
    onToolFailure: (projectId, failure) => failures.push({ projectId, ...failure }),
    onToolSuccess: (projectId, toolName) => successes.push({ projectId, toolName }),
  })
  const state = def.start(undefined, matchOf(toolCallEvent('image_generate', 'c30')))
  // 成功结算。
  def.update({ state }, matchOf(toolResultEvent('c30', [{ type: 'text', text: '已生成' }], 'append')))
  // 失败结算（AI 可修）。三条结果用不同 runId 模拟三次独立调用（同一 runId 只报一次）。
  def.update(
    { state },
    matchOf(toolResultEvent('c31', [{ type: 'text', text: 'Error: 参数超限' }], 'append', { name: 'CanvasStudioError', code: 'CS-AGENT-FIX' })),
  )
  // 取消结算。
  def.update(
    { state },
    matchOf(toolResultEvent('c32', [{ type: 'text', text: 'Error: 已取消' }], 'append', { name: 'CanvasStudioError', code: 'CS-GEN-207' })),
  )

  assert.deepEqual(successes, [{ projectId: 'p1', toolName: 'image_generate' }])
  assert.deepEqual(failures, [
    { projectId: 'p1', toolName: 'image_generate', code: 'CS-AGENT-FIX', cancelled: false },
    { projectId: 'p1', toolName: 'image_generate', code: 'CS-GEN-207', cancelled: true },
  ])
})

test('C-15/A-12：未提供 onToolCancelled 的消费方保持旧行为（预检失败标红）', () => {
  const errors = []
  const def = createAssetCaptureDefinition({
    reloadCanvas: () => {},
    getSelectedProjectId: () => 'p1',
    onToolError: (projectId, runId, message) => errors.push({ projectId, runId, message }),
  })
  const state = def.start(undefined, matchOf(toolCallEvent('image_generate', 'c21')))
  def.update({ state }, matchOf(toolResultEvent('c21', [{ type: 'text', text: 'Error: 参考图 @ref[女主] 未找到' }], 'append', { name: 'CanvasStudioError', code: 'CS-USER-001' })))
  assert.deepEqual(errors.map((e) => e.message), ['参考图 @ref[女主] 未找到'], '无移除钩子时退回标红，既有用法不变')
})

// ───────────────────── CV-308：生成图回写故事板 → 覆盖层必须重载 ─────────────────────

/** 真实形状：`tool-result` 包一层。 */
const wrappedResult = (text) => [{ type: 'tool-result', content: [{ type: 'text', text }] }]

/**
 * 2026-10-12 挖红薯项目实测（本用例就是那次事故的回归闸门）：
 * Host 自动兜底把基调样张挂进了 §02 视觉规范（storyboard.json 里 lookRef 已写好、
 * 资产文件也在盘上），**但覆盖层一直停在创建时的空骨架**（0/9 节、§02 显示
 * 「还没有视觉规范」），用户看不到样张 ⇒ 无法拍板。
 *
 * 根因是判据错位：客户端原本拿 **`tool/call` 入参里有没有 `storyboardRef`** 来猜，
 * 而 CV-306 的自动兜底路径按定义没有那个参数 ⇒ 永不触发重载。判据改为读 **Host
 * 附注里的标记**（`touchedStoryboard`）后，显式与兜底两条路径共用同一个判据。
 */
test('CV-308 ①：Host 附注带「故事板已更新」标记 → 触发 onStoryboardTouched', () => {
  const touched = []
  const def = createAssetCaptureDefinition({
    reloadCanvas: () => {},
    getSelectedProjectId: () => 'p1',
    onStoryboardTouched: (projectId) => touched.push(projectId),
  })
  const state = def.start(undefined, matchOf(toolCallEvent('image_generate', 'g1', '{"prompt":"x"}')))
  def.update({ state }, matchOf(toolResultEvent('g1', wrappedResult(
    `已生成产物: ${IMAGE_URL} (1280x736)；注意: ${STORYBOARD_TOUCH_MARKER}基调样张已自动挂到 §02 视觉规范（lookRef → n1）。；画布节点 id: n1`,
  ))))
  assert.deepEqual(touched, ['p1'], 'Host 说它写了故事板 ⇒ 必须 bump，覆盖层才会重载')
})

test('CV-308 ②：没写成 / 失败 / 只有入参 —— 三种都不许 bump', () => {
  const touched = []
  const def = createAssetCaptureDefinition({
    reloadCanvas: () => {},
    getSelectedProjectId: () => 'p1',
    onStoryboardTouched: (projectId) => touched.push(projectId),
  })

  // ① 普通生成结果（根本没碰故事板）→ 不 bump（否则白打断用户正在看的滚动位置）
  const s1 = def.start(undefined, matchOf(toolCallEvent('image_generate', 'g2', '{"prompt":"x"}')))
  def.update({ state: s1 }, matchOf(toolResultEvent('g2', wrappedResult(`已生成产物: ${IMAGE_URL} (1280x736)`))))
  assert.deepEqual(touched, [], '没写故事板就不该重载')

  // ② 入参带了 storyboardRef，但 Host 附注说没写成（目标不存在）→ 不 bump。
  //    这条钉死「不再拿入参猜」：旧实现在这里会误触发一次无意义的重载。
  const s2 = def.start(undefined, matchOf(toolCallEvent('image_generate', 'g3', '{"prompt":"x","storyboardRef":"S9-Sh9"}')))
  def.update({ state: s2 }, matchOf(toolResultEvent('g3', wrappedResult(
    `已生成产物: ${IMAGE_URL} (1280x736)；注意: 未找到故事板目标「S9-Sh9」（不是 shot 语义 id 也不是 look），效果图只落在画布节点 n2 上。`,
  ))))
  assert.deepEqual(touched, [], '入参有 storyboardRef 但没写成 ⇒ 不该 bump')

  // ③ 调用失败（失败分支本来就不重载故事板）
  const s3 = def.start(undefined, matchOf(toolCallEvent('image_generate', 'g4', '{"prompt":"x"}')))
  def.update({ state: s3 }, matchOf(toolResultEvent('g4', wrappedResult(
    `已生成产物: ${IMAGE_URL} (1280x736)；注意: ${STORYBOARD_TOUCH_MARKER}基调样张已挂到 §02 视觉规范（lookRef → n4）。`,
  ), 'append', { name: 'CanvasStudioError', code: 'CS-GEN-206' })))
  assert.deepEqual(touched, [], '失败不 bump')
})

test('CV-308 ③ 接线守卫：写入侧（Host）与读取侧（client）共用同一个标记常量', () => {
  const srcDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'src')
  // 剥注释再读 —— 注释里的示例会把接线断言喂饱（本仓接线守卫的既定手法）。
  const sourceOf = (relative) => readFileSync(join(srcDir, relative), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/\/\/[^\n]*/g, ' ')
  const host = sourceOf('host-tools.ts')
  const client = sourceOf('asset-capture.ts')

  // ① Host 侧必须 import 唯一写法（硬编码字面量 = 两侧各写一份 → 改一处就脱钩）
  assert.match(host, /import \{[^}]*storyboardTouchedNote[^}]*\} from '\.\/tool-result-text\.js'/,
    'Host 必须从唯一实现处引入附注写法，不许硬编码标记字符串')

  // ② 三条「真写成了盘」的附注都要走这条写法：look 显式 / shot 显式 / CV-306 自动兜底
  const marked = host.match(/storyboardTouchedNote\(/g) ?? []
  assert.equal(marked.length, 3,
    `回写附注应恰好 3 处走唯一写法（look / shot / 自动兜底），实际 ${marked.length} 处`)

  // ③ 客户端必须用 touchedStoryboard 判定，且旧的「拿入参猜」必须已经删干净（一条规则一份实现）
  assert.match(client, /touchedStoryboard\(data\.message\?\.content\)/, '客户端必须按 Host 附注判定')
  assert.doesNotMatch(client, /hasStoryboardRef|storyboardTouched/,
    '旧的入参猜测必须删干净 —— 两条判据并存就是两份实现')
})

// ---------------------------------------------------------------------------
// CV-505 P0-1：失败码随文案一起交给 onToolError
// ---------------------------------------------------------------------------

test('CV-505 P0-1：onToolError 带原始错误码（已登记 / 未登记 / 无码三态）', () => {
  const errors = []
  const def = createAssetCaptureDefinition({
    reloadCanvas: () => {},
    getSelectedProjectId: () => 'p1',
    onToolError: (projectId, runId, message, code) => errors.push({ projectId, runId, message, code }),
  })
  const state = def.start(undefined, matchOf(toolCallEvent('image_generate', 'c50')))
  const fail = (text, error) => {
    def.update({ state }, matchOf(toolResultEvent('c50', [{ type: 'text', text }], 'append', error)))
  }

  // ① 已登记、user 可恢复 ⇒ 走红卡，码必须一起交出去（画布动作按码分级）。
  fail('Error: 生成失败: HTTP 500', { name: 'CanvasStudioError', code: 'CS-GEN-206' })
  // ② 未登记码（供应商原始错误）⇒ 也照存原文：分级退回文案启发式（fail-open）。
  fail('Error: 生成服务未配置', { name: 'ProviderError', code: 'provider_configuration' })
  // ③ 无码裸失败 ⇒ code 为 undefined，不得伪造。
  fail('Error: 网络错误', { name: 'Error' })

  assert.deepEqual(errors, [
    { projectId: 'p1', runId: 'c50', message: '生成失败: HTTP 500', code: 'CS-GEN-206' },
    { projectId: 'p1', runId: 'c50', message: '生成服务未配置', code: 'provider_configuration' },
    { projectId: 'p1', runId: 'c50', message: '网络错误', code: undefined },
  ])
})

test('CV-505 P0-1：撤卡类失败不得把码交给 onToolError（占位该消失，不是红卡）', () => {
  const errors = []
  const cancelled = []
  const def = createAssetCaptureDefinition({
    reloadCanvas: () => {},
    getSelectedProjectId: () => 'p1',
    onToolError: (projectId, runId, message, code) => errors.push({ projectId, runId, message, code }),
    onToolCancelled: (projectId, runId) => cancelled.push(runId),
  })
  const state = def.start(undefined, matchOf(toolCallEvent('image_generate', 'c51')))
  // CS-STORY-002：fatal ⇒ recoverableBy=none ⇒ F1 撤卡。若它出现在 onToolError，
  // 说明撤卡闸被绕过（红卡会带一个「重试必然复发」的码）。
  def.update({ state }, matchOf(toolResultEvent('c51', [{ type: 'text', text: 'Error: 本项目已落地' }], 'append', { name: 'CanvasStudioError', code: 'CS-STORY-002' })))
  assert.deepEqual(errors, [], '终态错误应撤卡，不得走 onToolError')
  assert.deepEqual(cancelled, ['c51'], '终态错误必须走移除占位（撤卡）')
})

// ---------------------------------------------------------------------------
// CV-505 P0-4：无产物类（余额 / 计价硬闸 / 供应商未装配）
// ---------------------------------------------------------------------------

test('CV-505 P0-4：四码撤占位，不标红（红卡上没有「去充值 / 去设置」的落点）', () => {
  const cancelled = []
  const errors = []
  const def = createAssetCaptureDefinition({
    reloadCanvas: () => {},
    getSelectedProjectId: () => 'p1',
    onToolError: (projectId, runId, message, code) => errors.push({ projectId, runId, message, code }),
    onToolCancelled: (projectId, runId) => cancelled.push(runId),
  })
  const state = def.start(undefined, matchOf(toolCallEvent('image_generate', 'c52')))
  const fail = (code, text) => def.update(
    { state },
    matchOf(toolResultEvent('c52', [{ type: 'text', text }], 'append', { name: 'CanvasStudioError', code })),
  )
  fail('CS-BILL-001', 'Error: 积分不足，本次调用未执行')
  fail('CS-BILL-002', 'Error: 预估 1.8 积分，超出可用额度')
  fail('CS-PROV-011', 'Error: 没有支持 image 的供应商')
  fail('CS-PROV-012', 'Error: provider 未注册')

  assert.deepEqual(errors, [], '余额 / 配置类失败不得留红卡（重试必然再失败或再扣费）')
  assert.deepEqual(cancelled, ['c52', 'c52', 'c52', 'c52'], '四码都要撤掉占位')
})

test('CV-505 P0-4：与预检类是两个集合 —— 语义不同，埋点要能分开（D2/D8）', () => {
  assert.deepEqual(
    [...NO_ARTIFACT_ERROR_CODES].sort(),
    ['CS-BILL-001', 'CS-BILL-002', 'CS-PROV-011', 'CS-PROV-012'],
    '白名单口径固定：只收派发前必然无产物的币/配置码',
  )
  const overlap = [...NO_ARTIFACT_ERROR_CODES].filter((code) => PRE_EXECUTION_ERROR_CODES.has(code))
  assert.deepEqual(overlap, [], '混进 PRE_EXECUTION 就分不清「参数错」与「该去充值」')
  assert.equal(
    NO_ARTIFACT_ERROR_CODES.has('CS-PROV-001'),
    false,
    'CS-PROV-001 是 fatal（recoverableBy=none），已由 F1 闸撤卡，不重复收编',
  )
})

test('CV-505 P0-4：无 onToolCancelled 的消费方退回旧行为（标红，不崩）', () => {
  const errors = []
  const def = createAssetCaptureDefinition({
    reloadCanvas: () => {},
    getSelectedProjectId: () => 'p1',
    onToolError: (projectId, runId, message, code) => errors.push(code),
  })
  const state = def.start(undefined, matchOf(toolCallEvent('image_generate', 'c53')))
  def.update(
    { state },
    matchOf(toolResultEvent('c53', [{ type: 'text', text: 'Error: 积分不足' }], 'append', { name: 'CanvasStudioError', code: 'CS-BILL-001' })),
  )
  assert.deepEqual(errors, ['CS-BILL-001'], '没有移除能力时只能标红，码照样要带出去')
})

// ---------------------------------------------------------------------------
// CV-505 P0-6：用户打断不留红
// ---------------------------------------------------------------------------

test('CV-505 P0-6：CS-USER-ABORT 走取消面（不标红、不进 needsUser）', () => {
  const cancelled = []
  const errors = []
  const failures = []
  const def = createAssetCaptureDefinition({
    reloadCanvas: () => {},
    getSelectedProjectId: () => 'p1',
    onToolError: (projectId, runId, message, code) => errors.push({ runId, code }),
    onToolCancelled: (projectId, runId) => cancelled.push(runId),
    onToolFailure: (projectId, failure) => failures.push(failure),
  })
  const state = def.start(undefined, matchOf(toolCallEvent('video_generate', 'c54')))
  def.update(
    { state },
    matchOf(toolResultEvent('c54', [{ type: 'text', text: 'Error: 已按用户打断取消' }], 'append', { name: 'CanvasStudioError', code: 'CS-USER-ABORT' })),
  )

  assert.equal(CANCELLED_ERROR_CODES.has('CS-USER-ABORT'), true, '缺这一档 ⇒ 按一次停止就在画布留一堆红卡')
  assert.deepEqual(errors, [], '用户自己的打断不是失败，不得标红')
  assert.deepEqual(cancelled, ['c54'], '占位必须移除')
  assert.deepEqual(failures, [{ toolName: 'video_generate', code: 'CS-USER-ABORT', cancelled: true }], '轮末总结要能识别成取消，不报「需要你处理」')
})

// ---------------------------------------------------------------------------
// CV-505 P0-8：撤卡理由必须能区分（D8 四态的事件面输入）
// ---------------------------------------------------------------------------

test('CV-505 P0-8：每道撤卡闸都交出自己的 reason（表驱动）', () => {
  const cases = [
    ['CS-PARAM-002', 'pre-execution'],   // 参数 / 引用预检
    ['CS-USER-001', 'pre-execution'],
    ['CS-NET-009', 'hidden'],            // developer 受众，不进用户面
    ['CS-AGENT-FIX', 'hidden'],          // 受众只有 agent —— 先命中受众闸，轮不到 F1
    ['CS-STORY-002', 'recoverable-ai'],  // user 受众 + fatal ⇒ recoverableBy=none，走 F1 闸
    ['CS-BILL-001', 'no-artifact'],      // P0-4 的闸
    ['CS-BILL-002', 'no-artifact'],
    ['CS-PROV-011', 'no-artifact'],
    ['CS-PROV-012', 'no-artifact'],
    ['CS-AUTH-001', 'auth'],             // 登录自愈链
    ['CS-USER-ABORT', 'cancelled'],      // P0-6：用户打断，与撤卡分档
    ['TOOL_ABORTED', 'cancelled'],
  ]
  for (const [code, expected] of cases) {
    const reasons = []
    const def = createAssetCaptureDefinition({
      reloadCanvas: () => {},
      getSelectedProjectId: () => 'p1',
      onToolError: () => { throw new Error(`${code} 不该标红（应撤卡并带 reason）`) },
      onToolCancelled: (projectId, runId, reason) => reasons.push(reason),
    })
    const state = def.start(undefined, matchOf(toolCallEvent('image_generate', 'c60')))
    def.update(
      { state },
      matchOf(toolResultEvent('c60', [{ type: 'text', text: 'Error: x' }], 'append', { name: 'CanvasStudioError', code })),
    )
    assert.deepEqual(reasons, [expected], `${code} 应撤卡且 reason=${expected}`)
  }
})

test('CV-505 P0-8：执行期失败不撤卡（红卡才带 code/uiKind 进 red-shown）', () => {
  const reasons = []
  const errors = []
  const def = createAssetCaptureDefinition({
    reloadCanvas: () => {},
    getSelectedProjectId: () => 'p1',
    onToolError: (projectId, runId, message, code) => errors.push(code),
    onToolCancelled: (projectId, runId, reason) => reasons.push(reason),
  })
  const state = def.start(undefined, matchOf(toolCallEvent('image_generate', 'c61')))
  def.update(
    { state },
    matchOf(toolResultEvent('c61', [{ type: 'text', text: 'Error: 生成失败: HTTP 500' }], 'append', { name: 'CanvasStudioError', code: 'CS-GEN-206' })),
  )
  assert.deepEqual(reasons, [], '执行期失败要留红卡，不能撤')
  assert.deepEqual(errors, ['CS-GEN-206'])
})
