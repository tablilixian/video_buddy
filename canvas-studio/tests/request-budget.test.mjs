/**
 * 网关 413 卡死根治（2026-12-26）：请求体估算、原地裁剪阶梯与三道防线的行为判据。
 */
import assert from 'node:assert/strict'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { Session, SessionId } from '@deepseek-ai/dsh-session'
import {
  createAssistantMessage,
  createSystemMessage,
  createToolResultMessage,
  createUserMessage,
} from '@deepseek-ai/dsh-llm'
import { imageOffloadProjection } from '@deepseek-ai/dsh-compaction-image-offload/projection'

const HERE = dirname(fileURLToPath(import.meta.url))
const lib = (name) => join(resolve(HERE, '../lib'), name)
const {
  estimateRequestBody,
  estimateSessionRequest,
  installRequestBudgetGuard,
  shrinkSessionToBudget,
  GATEWAY_REQUEST_BODY_TARGET,
} = await import(lib('request-budget.js'))
const { REQUEST_BODY_TOO_LARGE_CODE } = await import(lib('last-run-reason.js'))

let sessionCounter = 0

function newSession() {
  sessionCounter += 1
  return Session.create(SessionId(`request-budget-test-${sessionCounter}`), undefined, undefined, undefined, [imageOffloadProjection])
}

function appendSystem(session, text) {
  return session.append('system/message', {
    turn: 1,
    step: 1,
    message: createSystemMessage(text),
  }, { surfaceOp: 'append' }).seq
}

function appendUser(session, content) {
  return session.append('user/message', createUserMessage({
    content,
    source: { kind: 'user' },
  }), { surfaceOp: 'append' }).seq
}

function appendAssistant(session, content, replayState) {
  return session.append('assistant/message', {
    turn: 1,
    step: 1,
    message: createAssistantMessage({
      content,
      source: {
        provider: 'canvas-studio-gateway',
        model: 'deepseek-flash',
        ...replayState === undefined ? {} : { replayState },
      },
    }),
    stream: [],
  }, { surfaceOp: 'append' }).seq
}

function appendToolResult(session, callId, content) {
  return session.append('tool/result', {
    turn: 1,
    step: 1,
    message: createToolResultMessage({ callId, content, isError: false }),
  }, { surfaceOp: 'append' }).seq
}

function image(bytes) {
  return {
    type: 'image',
    attachment: {
      attachmentId: `sha256:${'a'.repeat(64)}`,
      mediaType: 'image/png',
      bytes,
      width: 100,
      height: 100,
    },
  }
}

function replayState(signatureLength) {
  return {
    kind: 'pi-ai',
    version: 1,
    blocks: [{ thinkingSignature: 's'.repeat(signatureLength) }],
  }
}

function fakeCtx() {
  const listeners = new Map()
  return {
    listeners,
    on(name, handler) {
      listeners.set(name, handler)
      return () => listeners.delete(name)
    },
    get() {
      return undefined
    },
    logger: { info() {}, warn() {} },
  }
}

async function collect(iterable) {
  const chunks = []
  for await (const chunk of iterable) chunks.push(chunk)
  return chunks
}

test('estimator：reasoning 正文不计、replayState 计入、UTF-8 与图片 offload 口径', () => {
  const options = (messages) => ({ provider: 'canvas-studio-gateway', model: 'deepseek-flash', messages })
  const user = { role: 'user', content: [{ type: 'text', text: '你好' }] }
  const base = estimateRequestBody(options([user]))
  assert.ok(base.totalBytes > 6)
  assert.ok(base.jsonBytes > 6)

  const assistant = (reasoningText, replay) => ({
    role: 'assistant',
    source: {
      kind: 'model',
      provider: 'canvas-studio-gateway',
      model: 'deepseek-flash',
      ...replay === undefined ? {} : { replayState: replay },
    },
    content: [
      ...reasoningText === '' ? [] : [{ type: 'reasoning', text: reasoningText }],
      { type: 'text', text: 'answer' },
    ],
  })
  const shortReasoning = estimateRequestBody(options([user, assistant('r', undefined)]))
  const longReasoning = estimateRequestBody(options([user, assistant('r'.repeat(50_000), undefined)]))
  assert.equal(longReasoning.totalBytes, shortReasoning.totalBytes, 'reasoning 块正文不随 wire 发送，不应计入')

  const replay = replayState(2_000)
  const withReplay = estimateRequestBody(options([user, assistant('r', replay)]))
  assert.ok(withReplay.totalBytes - shortReasoning.totalBytes >= 2_000)
  assert.ok(withReplay.replayBytes >= 2_000)

  const liveImage = image(3_000_000)
  const live = estimateRequestBody(options([{ role: 'user', content: [liveImage] }]))
  const offloaded = estimateRequestBody(options([{ role: 'user', content: [{ ...liveImage, offloaded: true }] }]))
  assert.equal(live.imageBase64Bytes, Math.ceil(3_000_000 / 3) * 4)
  assert.equal(offloaded.imageBase64Bytes, 0)
  assert.ok(live.totalBytes - offloaded.totalBytes > 3_000_000)

  const zh = estimateRequestBody(options([{ role: 'user', content: [{ type: 'text', text: '中文中文中文' }] }]))
  const ascii = estimateRequestBody(options([{ role: 'user', content: [{ type: 'text', text: 'abcdef' }] }]))
  assert.ok(zh.totalBytes - ascii.totalBytes >= 12, '中文按 UTF-8 多字节计数')
})

test('estimator：tools 与 toolHistory 追加声明计入估算', () => {
  const tool = {
    name: 'read_file',
    description: 'read a file',
    parameters: { type: 'object', properties: { path: { type: 'string' } } },
  }
  const options = (extra) => ({
    provider: 'canvas-studio-gateway',
    model: 'deepseek-flash',
    messages: [],
    ...extra,
  })
  const without = estimateRequestBody(options({}))
  const withTools = estimateRequestBody(options({ tools: [tool] }))
  const withHistory = estimateRequestBody(options({
    tools: [tool],
    toolHistory: { tools: [tool], updates: [{ messageId: 'm1', additions: [tool] }] },
  }))
  assert.equal(without.toolsBytes, 0)
  assert.ok(withTools.toolsBytes > 0)
  assert.ok(withHistory.toolsBytes > withTools.toolsBytes)
  assert.ok(withHistory.totalBytes > withTools.totalBytes)
})

test('shrink：先 offload 最老图片，保留最新图片', () => {
  const session = newSession()
  appendSystem(session, 'system prompt')
  const first = appendUser(session, [image(3_000_000), image(3_000_000)])
  const last = appendUser(session, [image(3_000_000)])
  const before = estimateSessionRequest(session)
  const result = shrinkSessionToBudget(session, { targetBytes: Math.floor(before * 0.75) })
  assert.equal(result.changed, true)
  assert.ok(result.actions.some(action => action.startsWith('image-offload:')))

  const offload = session.snapshotEvents().find(event => event.type === 'image/offload')
  assert.ok(offload)
  assert.equal(offload.data.targets.length, 1)
  assert.equal(offload.data.targets[0].seq, first)
  assert.deepEqual(offload.data.targets[0].imageIndexes, [0])

  const derived = session.deriveMessages()
  const users = derived.filter(message => message.role === 'user')
  assert.equal(users[0].content[0].offloaded, true)
  assert.equal(users[0].content[1].offloaded, undefined)
  assert.equal(users[1].content[0].offloaded, undefined, '最新图片保留')
  assert.ok(session.surface.nodes.includes(last))
})

test('shrink：裁剪最老工具结果文本，保留图片块并写标准影子计价事件', () => {
  const session = newSession()
  appendSystem(session, 'system prompt')
  appendUser(session, [{ type: 'text', text: 'go' }])
  const results = []
  for (let index = 0; index < 3; index += 1) {
    const callId = `call-${index}`
    appendAssistant(session, [{ type: 'tool-call', id: callId, name: 'run', arguments: '{}' }])
    results.push(appendToolResult(session, callId, [
      { type: 'text', text: 'T'.repeat(20_000) },
      ...index === 0 ? [image(100)] : [],
    ]))
  }
  const before = estimateSessionRequest(session)
  const result = shrinkSessionToBudget(session, { targetBytes: before - 15_000 })
  assert.equal(result.changed, true)
  assert.ok(result.actions.some(action => action.startsWith('tool-result-prune:')))

  const events = session.snapshotEvents()
  const prunes = events.filter(event => event.type === 'compaction/prune')
  const replacements = events.filter(event => event.type === 'tool/result'
    && typeof event.surfaceOp === 'object')
  assert.ok(prunes.length >= 1)
  assert.equal(replacements.length, prunes.length)
  for (let index = 0; index < replacements.length; index += 1) {
    const replacement = replacements[index]
    const prune = prunes[index]
    assert.equal(prune.seq, replacement.seq - 1, '影子计价与替换事件必须相邻')
    assert.deepEqual(replacement.sourceEventSeqs, [replacement.surfaceOp.startSeq])
    assert.match(replacement.data.message.content[0].text, /工具输出已省略/u)
  }
  const firstReplacement = replacements[0]
  assert.equal(firstReplacement.surfaceOp.startSeq, results[0])
  assert.ok(firstReplacement.data.message.content.some(block => block.type === 'image'), '保留图片块')
  assert.ok(!session.surface.nodes.includes(results[0]))
})

test('shrink：折叠旧轮次连带移除旧 assistant replayState（assistant/message 不可单节点替换）', () => {
  const session = newSession()
  appendSystem(session, 'system prompt')
  const firstUser = appendUser(session, [{ type: 'text', text: 'hi' }])
  const firstAssistant = appendAssistant(session, [{ type: 'text', text: 'one' }], replayState(50_000))
  const secondUser = appendUser(session, [{ type: 'text', text: 'again' }])
  const secondAssistant = appendAssistant(session, [{ type: 'text', text: 'two' }], replayState(50_000))
  const before = estimateSessionRequest(session)
  const result = shrinkSessionToBudget(session, { targetBytes: before - 40_000 })
  assert.equal(result.changed, true)
  assert.ok(result.actions.some(action => action.startsWith('turn-fold:')))

  const nodes = session.surface.nodes
  assert.ok(!nodes.includes(firstUser))
  assert.ok(!nodes.includes(firstAssistant), '旧轮次及其 replayState 被 checkpoint 遮蔽')
  assert.ok(nodes.includes(secondUser))
  assert.ok(nodes.includes(secondAssistant))
  assert.equal(session.snapshotEvents().some(event => event.type === 'assistant/message'
    && typeof event.surfaceOp === 'object'), false, 'assistant/message 不做单节点替换')
  const derived = session.deriveMessages()
  const replayCount = derived.filter(message => message.role === 'assistant'
    && message.source.replayState !== undefined).length
  assert.equal(replayCount, 1, '只保留最后一轮 assistant 的 replayState')
})

test('shrink：折叠最老完整轮次为 checkpoint，保留最后一轮与系统头', () => {
  const session = newSession()
  const system = appendSystem(session, 'system prompt')
  const first = appendUser(session, [{ type: 'text', text: 'U1'.repeat(1_500) }])
  appendUser(session, [{ type: 'text', text: 'U2'.repeat(1_500) }])
  const last = appendUser(session, [{ type: 'text', text: 'U3'.repeat(1_500) }])
  const before = estimateSessionRequest(session)
  const result = shrinkSessionToBudget(session, { targetBytes: Math.floor(before * 0.6) })
  assert.equal(result.changed, true)
  assert.equal(result.underTarget, true)
  assert.ok(result.actions.some(action => action.startsWith('turn-fold:')))

  const nodes = session.surface.nodes
  assert.equal(nodes[0], system, '系统头保留')
  assert.equal(nodes.at(-1), last, '最后一轮保留')
  assert.ok(!nodes.includes(first))
  const checkpointSeq = nodes[1]
  const checkpointEvent = session.eventAt(checkpointSeq)
  assert.equal(checkpointEvent?.type, 'user/message')
  assert.equal(checkpointEvent.data.source.kind, 'compact-checkpoint')
  assert.match(checkpointEvent.data.content[0].text, /较早对话已省略/u)
  assert.equal(typeof checkpointEvent.surfaceOp, 'object')
  assert.ok(Array.isArray(checkpointEvent.sourceEventSeqs))
  assert.ok(checkpointEvent.sourceEventSeqs.length >= 2)
  const derived = session.deriveMessages()
  const lastUser = derived.filter(message => message.role === 'user').at(-1)
  assert.match(lastUser.content[0].text, /U3/u)
})

test('shrink：allowedSeqs 只裁剪内部节点，边界节点绝不替换', () => {
  const session = newSession()
  appendSystem(session, 'system prompt')
  const boundaryStart = appendUser(session, [{ type: 'text', text: 'first' }])
  const interiorAssistant = appendAssistant(session, [{ type: 'text', text: 'a' }], replayState(30_000))
  const interiorTool = appendToolResult(session, 'call-1', [{ type: 'text', text: 'T'.repeat(30_000) }])
  const boundaryEnd = appendUser(session, [{ type: 'text', text: 'last' }])
  const result = shrinkSessionToBudget(session, {
    targetBytes: 1_000,
    allowedSeqs: new Set([interiorAssistant, interiorTool]),
  })
  assert.equal(result.changed, true)
  const nodes = session.surface.nodes
  assert.ok(nodes.includes(boundaryStart))
  assert.ok(nodes.includes(boundaryEnd))
  assert.ok(nodes.includes(interiorAssistant), 'assistant/message 不可单节点替换，保持原样')
  assert.ok(!nodes.includes(interiorTool))
  const replacements = session.snapshotEvents().filter(event => typeof event.surfaceOp === 'object')
  assert.ok(replacements.length > 0)
  for (const event of replacements) {
    assert.notEqual(event.surfaceOp.startSeq, boundaryStart)
    assert.notEqual(event.surfaceOp.endSeq, boundaryStart)
    assert.notEqual(event.surfaceOp.startSeq, boundaryEnd)
    assert.notEqual(event.surfaceOp.endSeq, boundaryEnd)
  }
})

test('shrink：无可裁剪内容时停止并返回 changed=false', () => {
  const session = newSession()
  appendSystem(session, 'system prompt')
  appendUser(session, [{ type: 'text', text: 'x'.repeat(100_000) }])
  const before = estimateSessionRequest(session)
  const result = shrinkSessionToBudget(session, { targetBytes: 1_000 })
  assert.equal(result.changed, false)
  assert.equal(result.underTarget, false)
  assert.equal(result.estimatedBytes, before)
  assert.equal(session.surface.nodes.length, 2)
})

test('shrink：force 模式在本地估算未超目标时仍强制再降一档', () => {
  const session = newSession()
  appendSystem(session, 'system prompt')
  appendUser(session, [{ type: 'text', text: 'x'.repeat(30_000) }])
  appendUser(session, [{ type: 'text', text: 'y'.repeat(30_000) }])
  const before = estimateSessionRequest(session)
  const result = shrinkSessionToBudget(session, {
    targetBytes: before + 1_000_000,
    force: true,
  })
  assert.equal(result.changed, true)
  assert.ok(result.actions.some(action => action.startsWith('turn-fold:')))
  assert.ok(result.estimatedBytes < before)
})

test('gate：普通请求超预算直接拦截；compaction 先报错，超过上限后降级为本地检查点', async () => {
  const ctx = fakeCtx()
  installRequestBudgetGuard(ctx, { targetBytes: 10_000, limitBytes: 10_000, log: () => {} })
  const streamHandler = ctx.listeners.get('llm/stream')
  assert.ok(streamHandler)

  const huge = {
    provider: 'canvas-studio-gateway',
    model: 'deepseek-flash',
    messages: [{ role: 'user', content: [{ type: 'text', text: 'x'.repeat(50_000) }] }],
  }
  let nextCalled = false
  const next = () => {
    nextCalled = true
    return (async function* () {
      yield { type: 'finish', reason: { kind: 'stop' } }
    })()
  }

  const blocked = await collect(streamHandler(huge, next))
  assert.equal(nextCalled, false)
  assert.equal(blocked.at(-1).type, 'finish')
  assert.equal(blocked.at(-1).reason.kind, 'error')
  assert.equal(blocked.at(-1).reason.failure.code, REQUEST_BODY_TOO_LARGE_CODE)

  const small = {
    provider: 'canvas-studio-gateway',
    model: 'deepseek-flash',
    messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }],
  }
  nextCalled = false
  await collect(streamHandler(small, next))
  assert.equal(nextCalled, true, '预算内的请求放行')

  nextCalled = false
  await collect(streamHandler({ ...huge, provider: 'other-provider' }, next))
  assert.equal(nextCalled, true, '其他 provider 不拦截')

  const compaction = { ...huge, purpose: 'compaction', sessionId: SessionId('compaction-gate-test') }
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const chunks = await collect(streamHandler(compaction, next))
    assert.equal(chunks.at(-1).reason.kind, 'error')
    assert.equal(chunks.at(-1).reason.failure.code, REQUEST_BODY_TOO_LARGE_CODE)
  }
  const local = await collect(streamHandler(compaction, next))
  assert.equal(local.at(-1).type, 'finish')
  assert.equal(local.at(-1).reason.kind, 'stop')
  assert.ok(local.some(chunk => chunk.type === 'text-delta' && chunk.text.includes('本地检查点')))

  // compaction/end 后计数复位：下一次 compaction 重新从报错开始。
  ctx.listeners.get('session/event')({ id: SessionId('compaction-gate-test') }, { type: 'compaction/end' })
  const resetChunks = await collect(streamHandler(compaction, next))
  assert.equal(resetChunks.at(-1).reason.kind, 'error')
})

test('request-error：网关 413/超限触发原地裁剪并 retry，无进展或非网关时放行', async () => {
  const ctx = fakeCtx()
  installRequestBudgetGuard(ctx, { targetBytes: 10_000, limitBytes: 10_000, log: () => {} })
  const handler = ctx.listeners.get('agent/request-error')
  assert.ok(handler)

  const session = newSession()
  appendSystem(session, 'system prompt')
  appendUser(session, [{ type: 'text', text: 'U1'.repeat(2_500) }])
  appendUser(session, [{ type: 'text', text: 'U2'.repeat(2_500) }])
  appendUser(session, [{ type: 'text', text: 'U3'.repeat(2_500) }])

  let nextCalled = false
  const next = async () => {
    nextCalled = true
    return undefined
  }
  const failure = {
    code: 'INVALID_REQUEST',
    message: '413: {"code":"invalid_argument","message":"request body is too large"}',
  }
  const action = await handler({
    agent: { session },
    provider: 'canvas-studio-gateway',
    failure,
    signal: new AbortController().signal,
  }, next)
  assert.deepEqual(action, { kind: 'retry' })
  assert.equal(nextCalled, false)
  assert.ok(session.snapshotEvents().some(event => event.type === 'user/message'
    && typeof event.surfaceOp === 'object'))

  const second = await handler({
    agent: { session },
    provider: 'canvas-studio-gateway',
    failure,
    signal: new AbortController().signal,
  }, next)
  assert.equal(second, undefined)
  assert.equal(nextCalled, true, '无更多可裁剪内容时放行')

  nextCalled = false
  await handler({
    agent: { session },
    provider: 'other-provider',
    failure,
    signal: new AbortController().signal,
  }, next)
  assert.equal(nextCalled, true, '非网关 provider 不接管')

  nextCalled = false
  const aborted = new AbortController()
  aborted.abort()
  await handler({
    agent: { session },
    provider: 'canvas-studio-gateway',
    failure,
    signal: aborted.signal,
  }, next)
  assert.equal(nextCalled, true, '已中止的请求不裁剪')
})

test('summary-error：只裁剪摘要区间内部节点，返回 true 后无进展则放行', () => {
  const ctx = fakeCtx()
  installRequestBudgetGuard(ctx, { targetBytes: 50_000, limitBytes: 50_000, log: () => {} })
  const handler = ctx.listeners.get('compaction/summary-error')
  assert.ok(handler)

  const session = newSession()
  appendSystem(session, 'system prompt')
  const boundaryStart = appendUser(session, [{ type: 'text', text: 'first' }])
  const interiorAssistant = appendAssistant(session, [{ type: 'text', text: 'a' }], replayState(30_000))
  const interiorTool = appendToolResult(session, 'call-1', [{ type: 'text', text: 'T'.repeat(30_000) }])
  const boundaryEnd = appendUser(session, [{ type: 'text', text: 'last' }])
  const sourceEventSeqs = [boundaryStart, interiorAssistant, interiorTool, boundaryEnd]
  const error = {
    code: REQUEST_BODY_TOO_LARGE_CODE,
    message: 'request body too large',
    failure: { code: REQUEST_BODY_TOO_LARGE_CODE, message: 'request body too large' },
  }
  let nextCalled = false
  const next = () => {
    nextCalled = true
    return false
  }
  const recovered = handler({
    session,
    sourceEventSeqs,
    error,
    signal: new AbortController().signal,
  }, next)
  assert.equal(recovered, true)
  assert.equal(nextCalled, false)
  const nodes = session.surface.nodes
  assert.ok(nodes.includes(boundaryStart))
  assert.ok(nodes.includes(boundaryEnd))
  assert.ok(nodes.includes(interiorAssistant), 'assistant/message 不可单节点替换')
  assert.ok(!nodes.includes(interiorTool))

  const replacements = session.snapshotEvents().filter(event => typeof event.surfaceOp === 'object')
  assert.ok(replacements.length > 0)
  for (const event of replacements) {
    assert.notEqual(event.surfaceOp.startSeq, boundaryStart)
    assert.notEqual(event.surfaceOp.endSeq, boundaryStart)
    assert.notEqual(event.surfaceOp.startSeq, boundaryEnd)
    assert.notEqual(event.surfaceOp.endSeq, boundaryEnd)
  }

  const regionAfter = session.surface.nodes.slice(1, -1)
  const second = handler({
    session,
    sourceEventSeqs: regionAfter,
    error,
    signal: new AbortController().signal,
  }, next)
  assert.equal(second, false)
  assert.equal(nextCalled, true, '无可裁剪内部节点时放行')

  nextCalled = false
  const nonMatching = handler({
    session,
    sourceEventSeqs,
    error: { code: 'SERVER', message: '500' },
    signal: new AbortController().signal,
  }, next)
  assert.equal(nonMatching, false)
  assert.equal(nextCalled, true, '非 413/超限错误不接管')
})

test('常量：目标预算小于 4 MiB 硬上限', () => {
  assert.ok(GATEWAY_REQUEST_BODY_TARGET < 4 * 1024 * 1024)
})
