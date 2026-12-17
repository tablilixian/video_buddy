/**
 * CV-521（REQ-043 阶段 A4）：重写链路的**接线**守卫（源码级字符串断言）。
 *
 * 为什么必须单独守接线：本需求的核心不变量是「实际生效的永远是重写后的英文」，
 * 而它由**四段不相邻的代码**共同保证（路由 → 客户端重试链 → 写回 → Host 兜底闸）。
 * 任何一段被后来的人「顺手简化」掉，单测（纯函数）依然全绿，线上却开始拿旧英文
 * 出片并照扣积分。这类回归只有接线断言能抓。
 *
 * 反向变异锚：
 * ① 删掉 `refreshBriefPromptIfStale` 的调用 → 「重试链先重写」必红；
 * ② 把 `persistCanvasQueued` 从重写写回里去掉 → 「先落盘再重放」必红；
 * ③ 删掉 generate 的过期兜底闸 → 「Host 拒绝过期英文」必红；
 * ④ 恢复输入卡「过期即禁发」→ 「发送不再被拦」必红。
 *
 * 运行：corepack yarn test:smoke
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const read = async (relative) => readFile(new URL(`../${relative}`, import.meta.url), 'utf8')

test('路由：注册了重写口，且调用唯一的重写实现（不另写一份）', async () => {
  const routes = await read('src/routes.ts')
  assert.match(routes, /const ROUTE_REWRITE_VIDEO_PROMPT = '\/canvas-studio\/rewrite-video-prompt'/)
  assert.match(routes, /path: ROUTE_REWRITE_VIDEO_PROMPT/)
  assert.match(routes, /await rewriteVideoBrief\(ctx, \{/)
  // 只产文本：路由里不许出现画布写入（写盘是客户端的活）
  const handlerStart = routes.indexOf('path: ROUTE_REWRITE_VIDEO_PROMPT')
  const handlerBody = routes.slice(handlerStart, routes.indexOf('}}),', handlerStart))
  assert.ok(!/writeCanvas/.test(handlerBody), '重写路由不许自己写画布')
})

test('客户端：重试链先重写再重放，且写回后先落盘', async () => {
  const client = await read('src/client/index.ts')
  const retryStart = client.indexOf('const retryNode = async (projectId: string, nodeId: string)')
  assert.ok(retryStart > 0, 'retryNode 不见了（改名了？）')
  const retryBody = client.slice(retryStart, client.indexOf('ctx.effect(', retryStart))
  const rewriteCall = retryBody.indexOf('await refreshBriefPromptIfStale(projectId, nodeId)')
  const replayCall = retryBody.indexOf('retryStudioNode(projectId, replayable)')
  assert.ok(rewriteCall > 0, '重试链没有调用重写')
  assert.ok(replayCall > 0, '重试链没有调用重放')
  assert.ok(rewriteCall < replayCall, '重写必须在重放之前（重放读 store 快照）')
  // 反向变异锚：重放拿入口那份 `node` ⇒「重写成功了、紧接着的生成 400」必红。
  // `updateNode` 是不可变更新，旧对象上还是旧 `brief.syncedRev`，Host 过期闸会拒收。
  assert.match(retryBody, /const replayable = storeInstance\.getSnapshot\(\)\.nodes\[projectId\]\?\.find/, '重放必须重读 store 里的新节点')
  assert.ok(!/retryStudioNode\(projectId, node\)/.test(retryBody), '不许再拿入口那份 node 重放（它没有重写结果）')

  const helperStart = client.indexOf('const refreshBriefPromptIfStale')
  assert.ok(helperStart > 0, 'refreshBriefPromptIfStale 不见了')
  const helperBody = client.slice(helperStart, client.indexOf('const retryNode', helperStart))
  assert.match(helperBody, /rewriteStudioVideoPrompt\(projectId, node\)/)
  assert.match(helperBody, /withPromptField\(node\.generationPrompt, 'prompt', rewritten\.prompt\)/)
  assert.match(helperBody, /markBriefSynced\(withPrompt, rewritten\.briefRev\)/)
  assert.match(helperBody, /await persistCanvasQueued\(projectId\)/, '写回必须先落盘，否则重放后的 reload 会冲掉它')
})

test('客户端 API：重写请求指向同一条路由', async () => {
  const api = await read('src/client/api.ts')
  assert.match(api, /export async function rewriteStudioVideoPrompt\(/)
  assert.match(api, /fetch\('\/canvas-studio\/rewrite-video-prompt'/)
  // 带上内存那份 generationPrompt：落盘排队异步，读盘会拿到旧母语
  assert.match(api, /generationPrompt: node\.generationPrompt/)
})

test('Host 兜底闸：过期英文在生成入口被拒绝（不是静默发送）', async () => {
  const generate = await read('src/generate.ts')
  assert.match(generate, /isBriefDrivenParams\(tool, params\) && isBriefStaleParams\(params\)/)
  const gateStart = generate.indexOf('isBriefDrivenParams(tool, params) && isBriefStaleParams(params)')
  const gate = generate.slice(gateStart, gateStart + 900)
  assert.match(gate, /throwError\('CS-USER-ERR'/)
  assert.match(gate, /本次生成未发起/)
  // 兜底闸必须在组发送文本之前（放在后面就等于已经决定要发了）
  assert.ok(gateStart < generate.indexOf('const sendPrompt = params.promptSpec !== undefined'), '闸必须在 sendPrompt 之前')
})

test('输入卡：过期不再禁止发送（拦截是重写通道上线前的临时兜底）', async () => {
  const card = await read('src/client/canvas/NodeInputCard.tsx')
  assert.ok(!card.includes('重写通道（CV-521）接入后才能发'), '旧的「过期即禁发」文案还在 = 拦截没撤')
  assert.match(card, /英文过期的补齐点在/)
  assert.match(card, /refreshBriefPromptIfStale/)
})

test('母语面：选了运镜选项 ⇒ 原文划删除线 + 接管说明（不能静默让位）', async () => {
  const editor = await read('src/client/canvas/BriefEditor.tsx')
  // 判据只有一处：moveLabels 非空 = 机位动作被选项接管
  assert.match(editor, /const cameraOverridden = moveLabels\.length > 0/, '接管判据不见了')
  assert.match(editor, /csBriefPreviewOverridden/, '删除线类名不见了（用户看不出哪句生效）')
  assert.match(editor, /t\('briefCameraLockedText', \{ moves: moveLabels\.join\(' \/ '\) \}\)/, '接管说明不见了')
  assert.match(await read('src/client/studio-ui-dicts.ts'), /briefCameraLockedText: '[^']*机位动作已由选项接管：\{moves\}'/, '接管说明真值必须保留在字典')
  // 删除线只挂在折叠预览上：textarea 里划不了局部，别假装能划。
  assert.ok(!/csBriefArea[^"]*Overridden/.test(editor), 'textarea 不该带删除线')
  const styles = await read('src/client/styles.ts')
  assert.match(styles, /\.csBriefPreviewOverridden \{[^}]*line-through/, '样式必须真的划线')
})
