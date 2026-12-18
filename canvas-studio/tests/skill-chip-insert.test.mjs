/**
 * CV-532：「使用」按钮插技能 chip 的**入口形状**守卫。
 *
 * ## 抓的是什么 bug
 *
 * 真机反馈：导入用户技能后点卡片上的「使用」，聊天框里什么都没插进去；但同一
 * 条技能，agent 在会话里 `skill(name=...)` 能正常加载并按它产出（回合表）。
 *
 * 根因在**宿主侧**，不在模型侧：`insertSkillChip` 此前按注册名去**内置目录**
 * （`VISIBLE_CATALOG`）反查，而用户导入的技能根本不在内置目录里 → 必然 miss →
 * 真 chip 插不进去；剩下纯文本降级路径又要求宿主输入框可编辑（对话在跑时是
 * inert 的）→ 用户侧观感就是「点了没反应」。
 *
 * ## 为什么只能读源码断言
 *
 * 这段逻辑在 **client bundle** 里（tsdown 产物不可单测直连，仓库既有纪律）。
 * 所以这里读源码断言「入口形状」——比断行为更脆，但比没有强：把入参从
 * `name: string` 改成 `skill: SkillRefEntry`、把调用点从 `entry.name` 改成
 * `entry` 这两处，正是回归最容易发生的两处。
 *
 * 读源码的静态断言一律**先剥注释**：本文件自己的否定断言（「不得按内置目录
 * 反查」）恰好是注释里最容易出现的写法。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const readSource = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8')

/** 剥块注释与整行注释（不做行内剥除：`https://` 里的 `//` 长在行中间）。 */
function stripComments(text) {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '')
}

const clientIndex = stripComments(readSource('../src/client/index.ts'))
const studioFrame = stripComments(readSource('../src/client/StudioFrame.tsx'))
const contracts = stripComments(readSource('../src/client/contracts.ts'))

test('CV-532：insertSkillChip 的实现不再按内置目录反查（用户技能不在其中）', () => {
  const start = clientIndex.indexOf('const insertSkillChipEntry')
  assert.ok(start >= 0, '找不到 insertSkillChipEntry —— 「使用」按钮的实现被挪走了')
  const body = clientIndex.slice(start, clientIndex.indexOf('\n  }', start))
  assert.ok(!body.includes('VISIBLE_CATALOG'), '实现里又出现内置目录反查 —— 用户技能会被判成「不存在」而插不进 chip')
  assert.ok(!body.includes('.find('), '实现里还有按名查找 —— 同上，用户技能查不到')
  assert.match(clientIndex, /insertSkillChip:\s*insertSkillChipEntry/, 'prop 仍绑在旧实现上')
})

test('CV-532：调用点传的是技能条目本身，不是注册名', () => {
  assert.match(studioFrame, /insertSkillChip\(entry\)/, '调用点没有传条目本身')
  assert.ok(!/insertSkillChip\(entry\.name\)/.test(studioFrame), '调用点还在传注册名 —— 按名反查会让用户技能 miss')
})

test('CV-532：prop 契约收窄成条目（SkillRefEntry），不再接受裸注册名', () => {
  assert.match(contracts, /insertSkillChip\(skill: SkillRefEntry\): boolean/, '契约签名没改成条目形态')
  assert.ok(!/insertSkillChip\(name: string\)/.test(contracts), '契约还接受裸注册名')
})
