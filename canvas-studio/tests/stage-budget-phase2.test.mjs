/**
 * 2026-12-23 阶段预算收敛：**阶段二（首个成功 `write_storyboard` 或已落地之后）无次数配额**。
 *
 * 真机依据（12-22~12-23 十场创作会话）：阶段预算 44 次拒收全部打在「读自己产出 / 查资料 /
 * 自检」（bash 25 / read_image 13 / read 3 / media_probe 1 / edit 1），生成交付类 0 次；
 * 其中 19 次发生在用户明确放开预算之后（`61cd4c72`）。因此阶段二彻底取消次数墙，只保留
 * 三条熔断（见 `stage-budget-fuse.test.mjs`）。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  judgeStageBudget, markStoryboardDelivered, recordToolOutcome, resetStageBudgetForTests,
  stageBudgetEcho, stageBudgetSnapshot,
} from '../lib/stage-budget.js'
import { STAGE_BUDGET_POLICY } from '../lib/stage-budget-policy.js'

const KEY = 's-phase2'
const base = (over = {}) => ({ creationSession: true, sessionKey: KEY, now: 1_000_000, ...over })

function enterPhase2() {
  resetStageBudgetForTests()
  assert.equal(judgeStageBudget('confirm_intent_card', {}, base()).block, false)
  assert.equal(judgeStageBudget('write_storyboard', {}, base()).block, false)
  markStoryboardDelivered(KEY)
  recordToolOutcome('write_storyboard', {}, true, KEY)
}

test('阶段二：非创作会话零影响', () => {
  resetStageBudgetForTests()
  for (const name of ['confirm_intent_card', 'write_storyboard', 'bash', 'bash', 'video_generate']) {
    assert.equal(judgeStageBudget(name, { command: 'x' }, base({ creationSession: false })).block, false)
  }
  assert.equal(stageBudgetSnapshot(KEY).present, false)
})

test('阶段二：bash / read_image / media_probe / 读分册 / edit 大量调用全部不因次数被拒', () => {
  enterPhase2()
  assert.equal(stageBudgetSnapshot(KEY).phase, 'phase2')
  assert.equal(stageBudgetSnapshot(KEY).active, false)
  const N = STAGE_BUDGET_POLICY.phase1.calls * 20
  const seq = [
    ['bash', { command: 'ls -la' }],
    ['read_image', { image_path: '/tmp/a.png' }],
    ['media_probe', { path: 'deliver/final.mp4' }],
    ['read', { file_path: '/repo/canvas-studio/skills/canvas-studio-creation/references/toolchain-shots.md' }],
    ['edit', { file_path: 'web-native/S1-Sh2/index.html', old_string: 'a', new_string: 'b' }],
    ['grep', { pattern: 'x', path: '/repo/skills/canvas-studio-creation/references' }],
  ]
  for (let i = 0; i < N; i += 1) {
    const [name, args] = seq[i % seq.length]
    assert.equal(judgeStageBudget(name, args, base()).block, false, `阶段二第 ${i + 1} 次 ${name} 不应被拒`)
  }
  assert.equal(stageBudgetSnapshot(KEY).counted, 0, '阶段二不扣任何次数')
  assert.equal(stageBudgetEcho(KEY, 1_000_000), null, '阶段二不回显预算行')
})

test('阶段二：用户主动授权（extend）后同样无配额；阶段二重新 confirm 不回退阶段一', () => {
  enterPhase2()
  assert.equal(judgeStageBudget('confirm_intent_card', {}, base()).block, false)
  assert.equal(stageBudgetSnapshot(KEY).phase, 'phase2', '阶段二不可回退到阶段一')
  for (let i = 0; i < STAGE_BUDGET_POLICY.phase1.calls * 2; i += 1) {
    assert.equal(judgeStageBudget('bash', { command: `echo ${String(i)}` }, base()).block, false)
  }
})

test('阶段二：landed=true 时无任何前置阶段一调用也直接进入阶段二', () => {
  resetStageBudgetForTests()
  assert.equal(judgeStageBudget('bash', { command: 'echo x' }, base({ landed: true })).block, false)
  assert.equal(stageBudgetSnapshot(KEY).phase, 'phase2')
  for (let i = 0; i < STAGE_BUDGET_POLICY.phase1.calls * 3; i += 1) {
    assert.equal(judgeStageBudget('read_image', { image_path: `/tmp/${String(i)}.png` }, base({ landed: true })).block, false)
  }
})

test('阶段二：工具失败不消费任何配额，也不因阶段拒收（同工具连败由 F4 单独熔断）', () => {
  enterPhase2()
  // 不在 retryTools 的工具失败多次：不扣阶段二配额、不触发 F4；retryTools 的连败见 stage-budget-fuse.test.mjs。
  for (let i = 0; i < STAGE_BUDGET_POLICY.phase1.calls * 2; i += 1) {
    const args = { shotId: `S1-Sh${String(i)}`, path: `/tmp/p-${String(i)}.png` }
    assert.equal(judgeStageBudget('web_attach_shot_asset', args, base()).block, false)
    recordToolOutcome('web_attach_shot_asset', args, false, KEY)
  }
  assert.equal(judgeStageBudget('web_render_timeline', { shotId: 'S1-Sh1', quality: 'high' }, base()).block, false)
  assert.equal(stageBudgetSnapshot(KEY).counted, 0, '阶段二失败不计次')
  assert.equal(judgeStageBudget('bash', { command: 'echo still ok' }, base()).block, false)
})
