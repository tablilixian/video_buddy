/**
 * CV-485（2026-11-28 审查批）：段渲染的帧数口径闸。
 *
 * 现象：段 manifest 刻意保留整片 600 帧（R11-C3），但 report.frames 写的是
 * `meta.durationInFrames`（600）而超时预算按 plannedFrameCount（帧窗 200）算——
 * 同一份 job 两把尺。后果：msPerFrame 被低估 3 倍，回喂给模型的判据说
 * 「你的内容很便宜」，模型据此错误加特效（真机耗时其实是 3 倍）。
 *
 * 修法：report.frames 与超时诊断 totalFrames 都走 plannedFrameCount
 * （spot > frameRange 跨度 > 片长——与超时预算同一优先级）。
 *
 * 反向变异靶：render-job.ts 的 report.frames 改回 meta.durationInFrames ⇒ 用例 ② 红。
 * 直连 Host tsc 编译产物 `lib/*.js`；全量走 `yarn test:smoke`。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { plannedFrameCount } from '../lib/remotion/render-budget.js'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

test('CV-485 ①：plannedFrameCount 优先级与闭区间口径（预算的尺子，回归）', () => {
  assert.equal(plannedFrameCount({ durationInFrames: 600 }), 600)
  assert.equal(plannedFrameCount({ durationInFrames: 600, frameRange: [0, 199] }), 200, '闭区间 end-start+1')
  assert.equal(plannedFrameCount({ durationInFrames: 600, frameRange: [100, 299], spotFrames: [5, 10] }), 2, 'spot 最高优先')
})

test('CV-485 ②：report.frames 与超时诊断接线 plannedFrameCount（删接线此用例红）', () => {
  const source = readFileSync(fileURLToPath(new URL('../src/remotion/render-job.ts', import.meta.url)), 'utf8')
  assert.match(source, /frames: Math\.max\(1, plannedFrameCount\(/u, 'report.frames 必须走 plannedFrameCount')
  const occurrences = (source.match(/plannedFrameCount\(/gu) ?? []).length
  assert.ok(occurrences >= 3, `超时预算 / report.frames / 超时诊断三处至少各一次，实际 ${String(occurrences)}`)
})
