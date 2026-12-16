/**
 * CV-528：画布失败痕迹治理（用户拍板 2026-12-16，含同日修订）。
 *
 * 用户口径：
 * - **完全不要红框**：agent 自动生成的占位节点（`pending-<runId>`）失败后直接清理；
 * - 用户自己操作的现有节点（如点「重试」失败的节点）红了以后保留红卡并提示；
 * - **下一轮对话开始时清**：只兜底移除残留的 agent 失败占位 —— 用户自己操作的红卡
 *   **不清**（有心理预期，报红后才知道后续怎么操作）。
 *
 * 运行：corepack yarn workspace canvas-studio test:smoke
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { removeFailedPlaceholders, isFailedPlaceholder } from '../lib/node-failure-cleanup.js'

/** 读源码并剥注释 —— 注释里的示例会把接线断言喂饱（本仓既定手法）。 */
function sourceOf(relative) {
  return readFileSync(new URL(`../src/${relative}`, import.meta.url), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/\/\/[^\n]*/g, ' ')
}

function node(id, extra = {}) {
  return {
    id,
    kind: 'image',
    x: 0,
    y: 0,
    width: 100,
    height: 100,
    createdAt: 1,
    origin: 'agent',
    sourceIds: [],
    ...extra,
  }
}

test('CV-528：失败占位节点直接移除（agent 自动生成不留红框）', () => {
  const pendingFailed = node('pending-r1', { isLoading: false, error: '生成失败', errorCode: 'CS-GEN-206', toolName: 'image_generate' })
  const pendingLoading = node('pending-r2', { isLoading: true, toolName: 'video_generate' })
  const real = node('img-1', { url: '/x.png', origin: 'manual' })
  const result = removeFailedPlaceholders([pendingFailed, pendingLoading, real])
  assert.deepEqual(result.removedIds, ['pending-r1'], '失败占位必须被移除；加载中的占位不动')
  assert.equal(result.changed, true)
  assert.deepEqual(result.nodes.map(entry => entry.id), ['pending-r2', 'img-1'])
  assert.equal(isFailedPlaceholder(pendingFailed), true)
  assert.equal(isFailedPlaceholder(pendingLoading), false)
  assert.equal(isFailedPlaceholder(real), false)
})

test('CV-528：用户自己操作的现有节点失败保留红卡（轮初也不清）', () => {
  const failed = node('img-2', { url: '/y.png', error: '重试失败', errorCode: 'CS-BILL-001', origin: 'manual' })
  const result = removeFailedPlaceholders([failed])
  assert.deepEqual(result.removedIds, [], '真实节点不能被删')
  assert.equal(result.changed, false, '真实节点上的红卡不触发清理')
  assert.equal(result.nodes.length, 1)
  const kept = result.nodes[0]
  assert.equal(kept, failed, '真实节点原样返回（含 error / errorCode，红卡保留）')
  assert.equal(kept.error, '重试失败')
  assert.equal(kept.errorCode, 'CS-BILL-001')
})

test('CV-528：没有失败占位时原样返回（changed=false，不制造无谓更新）', () => {
  const nodes = [node('a', { url: '/a.png' })]
  const result = removeFailedPlaceholders(nodes)
  assert.equal(result.changed, false)
  assert.equal(result.nodes[0], nodes[0])
})

test('CV-528 接线：占位失败直接撤卡、轮初只清残留失败占位', () => {
  const client = sourceOf('client/index.ts')
  assert.doesNotMatch(client, /markPendingError\(/, '客户端不得再把占位标红')
  assert.match(client, /reason: 'agent-auto'/, '占位失败事件面记 suppressed/agent-auto')
  assert.match(client, /clearFailedPlaceholders\(projectId\)/, '下一轮对话开始时只清残留失败占位')
  assert.match(client, /setTurnFailures\(projectId, null\)/, '轮初清掉上一轮失败汇总条')
  // 用户自己操作的现有节点（重试失败）仍保留红卡：写回 error 的路径不能动。
  assert.match(client, /error: cause instanceof Error \? cause\.message : '重试失败'/, '重试失败仍写回真实节点（保留红卡提示）')
  assert.match(client, /state: 'red-shown'/, '真实节点红卡仍进事件面')
  const store = sourceOf('client/project-store.ts')
  assert.match(store, /clearFailedPlaceholders: \(draft, projectId\) =>/, 'store 必须实现 clearFailedPlaceholders')
  assert.match(store, /removeFailedPlaceholders\(existing\)/, 'store 必须复用纯函数判据')
})
