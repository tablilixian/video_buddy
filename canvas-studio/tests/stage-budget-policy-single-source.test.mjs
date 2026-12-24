/**
 * 2026-12-23 守卫：阶段预算「单一事实源」+ 提示词去数字 + 旧五阶段符号清零。
 *
 * 反向变异靶：
 * - 在 SKILL.md / step-cards.md / toolchain.md / routing-prompt.ts 写回「420」「分册 12 次」
 *   「+4 次」「每阶段一次」等额度数字 ⇒ 本文件变红；
 * - 在 src/stage-budget.ts 写入额度数字字面量 ⇒ 本文件变红（数值只能来自 policy）；
 * - 旧五阶段符号（STAGE_BUDGET_LIMITS / STAGE_UNLOCK_BONUS / preDelivery / unlockStageBudget …）
 *   在任何 src 源码回潮 ⇒ 本文件变红。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8')

const POLICY_OWNED_FILES = ['src/stage-budget.ts', 'src/host-tools-budget.ts']
const PROMPT_FILES = [
  'skills/canvas-studio-creation/SKILL.md',
  'skills/canvas-studio-creation/references/step-cards.md',
  'skills/canvas-studio-creation/references/toolchain.md',
  'src/skills/routing-prompt.ts',
]

function scan(rel, patterns) {
  const text = read(rel)
  const hits = []
  for (const [label, pattern] of patterns) {
    const match = text.match(pattern)
    if (match !== null) {
      const line = text.slice(0, match.index ?? 0).split('\n').length
      hits.push(`${rel}:${String(line)} 命中「${label}」→ ${match[0]}`)
    }
  }
  return hits
}

test('守卫：stage-budget.ts / host-tools-budget.ts 不含任何额度数字与旧授权文案', () => {
  const patterns = [
    ['墙钟 420', /420/u],
    ['+4 次', /\+4\s*次|\+\s*4\s*次/u],
    ['每阶段一次', /每阶段一次/u],
    ['最多 N 次', /最多\s*\d+\s*次/u],
    ['分册 N 次', /分册[^\n]{0,10}\d+\s*次/u],
    ['尚未用完', /尚未用完/u],
    ['追加 N 次', /追加\s*\d+\s*次/u],
    ['加额 N 次', /加额\s*[+＋]?\d+/u],
    ['申请加额', /申请加额/u],
    ['固定 3 次', /(?:^|[^\d])3\s*次/u],
    ['固定 12 次', /(?:^|[^\d])12\s*次/u],
  ]
  const hits = POLICY_OWNED_FILES.flatMap((rel) => scan(rel, patterns))
  assert.deepEqual(hits, [], `预算数值只能出现在 src/stage-budget-policy.ts：\n${hits.join('\n')}`)
})

test('守卫：提示词四处不含额度数字（看回执余额，不抄数字）', () => {
  const patterns = [
    ['420', /420/u],
    ['最多 3 次', /最多\s*3\s*次/u],
    ['分册 12 次', /分册[^\n]{0,10}12\s*次/u],
    ['+4 次', /\+4\s*次/u],
    ['每阶段一次', /每阶段一次/u],
    ['申请加额', /申请加额/u],
    ['产出闸', /产出闸/u],
    ['阶段总闸', /阶段总闸|总闸/u],
    ['三池数字 3/12/8', /3\s*\/\s*12\s*\/\s*8/u],
    ['S2 12', /S2\s*12|S3\s*8|S4\s*10|S5\s*3/u],
  ]
  const hits = PROMPT_FILES.flatMap((rel) => scan(rel, patterns))
  assert.deepEqual(hits, [], `提示词不得抄额度数字：\n${hits.join('\n')}`)
})

test('守卫：提示词保留新口径关键出口（extend_stage_budget / 阶段二无配额 / 熔断）', () => {
  for (const rel of PROMPT_FILES) {
    const text = read(rel)
    assert.match(text, /extend_stage_budget/u, `${rel} 必须提到 extend_stage_budget（否则模型走不到授权工具）`)
    assert.match(text, /阶段二/u, `${rel} 必须写明阶段二无次数配额`)
    assert.match(text, /熔断/u, `${rel} 必须提到三条熔断`)
  }
  const routing = read('src/skills/routing-prompt.ts')
  assert.match(routing, /阶段二[^\n]{0,30}无(?:次数)?配额|无次数配额/u)
  assert.match(routing, /ask_user_choice/u, '未表态时仍要提示 ask_user_choice')
})

test('守卫：旧五阶段符号在 src 全量清零（不得回潮）', () => {
  const legacy = /STAGE_BUDGET_LIMITS|STAGE_DELIVERABLES|STAGE_OWNED_TOOLS|STAGE_UNLOCK_BONUS|STAGE_INFO|preDelivery|unlockStageBudget|STORYBOARD_CALL_BUDGET|STORYBOARD_TIMEOUT_MS|STORYBOARD_KNOWLEDGE_READ_BUDGET|stageBudgetStagesSnapshot|finishStoryboardStage|recordStageToolResult/u
  const hits = []
  const walk = (dir) => {
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry)
      if (statSync(full).isDirectory()) {
        walk(full)
        continue
      }
      if (!full.endsWith('.ts') && !full.endsWith('.tsx')) continue
      const text = readFileSync(full, 'utf8')
      const match = text.match(legacy)
      if (match !== null) hits.push(`${full.slice(ROOT.length + 1)} 命中「${match[0]}」`)
    }
  }
  walk(join(ROOT, 'src'))
  assert.deepEqual(hits, [], `旧五阶段符号不得残留：\n${hits.join('\n')}`)
})

test('守卫：阶段一/熔断数值只存在于 stage-budget-policy.ts（源码检索）', () => {
  const policy = read('src/stage-budget-policy.ts')
  for (const anchor of ['calls: 3', 'knowledgeReads: 12', 'webResearch: 10', 'wallClockMs: 420_000', 'sameArgsFailures: 3', 'probeStreak: 25', 'sameTargetSuccesses: 3', 'toolFailStreak: 3']) {
    assert.ok(policy.includes(anchor), `策略表缺 ${anchor}`)
  }
  const budget = read('src/stage-budget.ts')
  assert.ok(budget.includes('STAGE_BUDGET_POLICY'), 'stage-budget.ts 必须从策略表读值')
  assert.ok(!/\b(?:calls|knowledgeReads|webResearch|wallClockMs)\s*:\s*[1-9]/u.test(budget), 'stage-budget.ts 不得自持有额度数值（清零初值 0 不算）')
})
