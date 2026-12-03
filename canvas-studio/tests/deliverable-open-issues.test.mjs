/**
 * S1（2026-11-28 超级月亮会话）交付卡未决项闸。
 *
 * 现场：探针额度用尽、编排体检 8 条未修、收尾话术是「请你逐镜查看告诉我要改哪」，
 * 但 PROGRESS「已知未决」是占位符「- （无记录）」⇒ 卡片 deliveredWithGaps:false、
 * verdict.deliverable:true —— 假绿（用户以为验收通过）。
 *
 * 分工：占位符归一在 render-anchor.readProgressSections（**唯一判定点**，见
 * tests/render-anchor.test.mjs）；本文件钉住交付卡侧的两条口径：
 *  ① openIssues 缺省 / 空白（真没填）⇒ deliveredWithGaps:true + 卡内「（未填）」+ 回执硬提醒；
 *  ② openIssues 非空（**含历史数据里的占位符字符串**）⇒ 原样入卡——deliverable 不替上游
 *     做二次字符串判断，两处判同一件事迟早漂移（param-guard.ts:25 的教训）。
 *
 * 反向变异靶：把 ① 的判据改成只认 `=== null`（丢 trim 分支）⇒ 用例 ①b 红。
 * 直连 Host tsc 编译产物 `lib/*.js`；全量走 `yarn test:smoke`。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { deliveryReceiptLines, writeDeliverable } from '../lib/deliverable.js'

function cleanup(dir) {
  try {
    rmSync(dir, { recursive: true, force: true })
  } catch {
    // 受管环境下 unlink 可能被拒，留给操作系统 tmp 清理。
  }
}

function fixtureDir() {
  const dir = mkdtempSync(join(tmpdir(), 's1-open-issues-'))
  writeFileSync(join(dir, 'source.mp4'), 'fake-mp4-bytes', 'utf8')
  return dir
}

function baseInput(dir, overrides = {}) {
  return {
    projectDir: dir,
    sourceFile: join(dir, 'source.mp4'),
    url: '/canvas-studio/assets/p/x.mp4',
    assetFile: 'x.mp4',
    nodeId: 'node-1',
    durationSec: 30,
    width: 1920,
    height: 1080,
    fps: 30,
    quality: 'standard',
    manifestHash: createHash('sha256').update('{}').digest('hex').slice(0, 16),
    anchorVersion: 3,
    targetDurationSec: 30,
    now: 1795783624724,
    ...overrides,
  }
}

test('S1 ①：未填未决（契约形态 = null，host 侧传 `openIssues ?? null`）⇒ deliveredWithGaps:true + 卡内「（未填）」+ 回执硬提醒', () => {
  const dir = fixtureDir()
  try {
    const result = writeDeliverable(baseInput(dir, { openIssues: null }))
    assert.equal(result.written, true)
    assert.equal(result.deliveredWithGaps, true)
    const card = JSON.parse(readFileSync(join(dir, 'deliver', 'card.json'), 'utf8'))
    assert.equal(card.pending.deliveredWithGaps, true)
    assert.equal(card.pending.openIssues, '（未填）')
    const lines = deliveryReceiptLines(result).join('\n')
    assert.match(lines, /未决项为空/, '空未决必须在回执里硬提醒——下一会话的续接靠它')
  } finally {
    cleanup(dir)
  }
})

test('S1 ②：非空未决原样入卡（含历史占位符字符串——归一是上游唯一判定点的职责）', () => {
  const dir = fixtureDir()
  try {
    const result = writeDeliverable(baseInput(dir, { openIssues: '- （无记录）' }))
    assert.equal(result.deliveredWithGaps, false)
    const card = JSON.parse(readFileSync(join(dir, 'deliver', 'card.json'), 'utf8'))
    assert.equal(card.pending.openIssues, '- （无记录）')
    assert.equal(card.pending.deliveredWithGaps, false)
  } finally {
    cleanup(dir)
  }
})

test('S4：baselineTargetDurationSec 进卡（缺省不出现——不假装有基准）', () => {
  const dir = fixtureDir()
  try {
    const withBaseline = writeDeliverable(baseInput(dir, { baselineTargetDurationSec: 68 }))
    assert.equal(JSON.parse(readFileSync(join(dir, 'deliver', 'card.json'), 'utf8')).durationCheck.baselineTargetDurationSec, 68)
    const without = writeDeliverable(baseInput(dir, { openIssues: null }))
    assert.equal(
      JSON.parse(readFileSync(join(dir, 'deliver', 'card.json'), 'utf8')).durationCheck.baselineTargetDurationSec,
      undefined,
      '老项目无基准 ⇒ 字段缺席（不写 null 假装测过）',
    )
    void withBaseline; void without
  } finally {
    cleanup(dir)
  }
})

test('S10：权威交付被拒回执必须给出再交付路径（会话现场 agent 靠猜成功）', () => {
  const dir = fixtureDir()
  try {
    // 真峰超 -1.5 dBTP ⇒ 响度硬闸拒收（与会话 L626 同款：真峰 -0.8 dBTP）
    const result = writeDeliverable(baseInput(dir, {
      openIssues: null,
      loudness: { lufs: -16, truePeakDbtp: -0.8, hasAudio: true, expectsAudio: true },
    }))
    assert.equal(result.written, true)
    assert.equal(result.rejected, true)
    const lines = deliveryReceiptLines(result).join('\n')
    assert.match(lines, /权威交付被拒/)
    assert.match(lines, /再交付路径/, '被拒不能只说「没更新」——必须说清怎么重新交付')
    assert.match(lines, /quality standard\/high/, '路径要落到具体动作（重渲交付档）')
  } finally {
    cleanup(dir)
  }
})

test('S1 ①b：纯空白等价于未填（判据必须过 trim，只认 null 会漏）', () => {
  const dir = fixtureDir()
  try {
    const result = writeDeliverable(baseInput(dir, { openIssues: '   ' }))
    assert.equal(result.deliveredWithGaps, true)
  } finally {
    cleanup(dir)
  }
})

test('CV-500 P1-2：route 恒落卡 —— 缺省 remotion（混编/Remotion 不传 label 也要能辨路线）', () => {
  const dir = fixtureDir()
  try {
    writeDeliverable(baseInput(dir, { openIssues: null }))
    const card = JSON.parse(readFileSync(join(dir, 'deliver', 'card.json'), 'utf8'))
    assert.deepEqual(card.route, { label: 'remotion' },
      'render_composition / compose_video 都不传 routeLabel —— 共用出口必须自己补缺省，否则卡上无 route')
  } finally {
    cleanup(dir)
  }
})

test('CV-500 P1-2：显式 routeLabel 覆盖缺省（web-native 拼片标记自己的路线）', () => {
  const dir = fixtureDir()
  try {
    writeDeliverable(baseInput(dir, { openIssues: null, routeLabel: 'web-native' }))
    const card = JSON.parse(readFileSync(join(dir, 'deliver', 'card.json'), 'utf8'))
    assert.deepEqual(card.route, { label: 'web-native' })
  } finally {
    cleanup(dir)
  }
})
