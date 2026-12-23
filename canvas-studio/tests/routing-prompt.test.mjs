/**
 * 意图卡之前的加载纪律（CV-500 B1-2）—— 路线锁的文本层。
 *
 * ## 为什么文本层也要有（B1-1 只锁工具层）
 *
 * 真机 S2：意图卡还没出，`explainer-format-director` + `code-driven-explainer` 就被
 * 「科普」这个体裁触发词拉进来了。等 S3 意图卡判出 `route=web-native`，模型手里已经
 * 握着 Remotion manifest 的知识（而且它更长、更像「正规文档」），于是 S56–S65 去读了
 * 62KB 的 `manifest-contract.md` 并手写 manifest。
 *
 * 工具层闸（B1-1）能拦住调用，但拦不住**已经读进上下文的错误知识** —— 模型会带着它去
 * 找绕过路径。所以文本层要给出前置纪律：**意图卡之前只允许加载总纲**。
 *
 * ## 本测试守三件事
 *
 * 1. 系统提示词里的加载纪律在位（只载总纲 / 不提前载路线专用 skill / 要显式填 route）；
 * 2. 两个路线专用 skill 自己写明了负向路由（否则模型读到它们仍会去写 manifest）；
 * 3. 没有反向指令（例如「必须先读 manifest-contract」）——文本层不能自相矛盾。
 *
 * 定向跑：node --test tests/routing-prompt.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { CREATION_SKILL_NAME, SKILL_ROUTING_SECTION_TEXT } from '../lib/skills/routing-prompt.js'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const skillBody = (name) => readFileSync(join(ROOT, 'skills', name, 'SKILL.md'), 'utf8')

test('B1-2 系统提示词：意图卡之前只禁止路线专用知识 skill，体裁壳与槽位 skill 允许提前加载（2026-12-22 修订）', () => {
  const text = SKILL_ROUTING_SECTION_TEXT
  assert.match(text, /禁止提前加载路线专用知识 skill/u, '缺少对路线专用知识 skill 的显式禁止')
  assert.match(text, /体裁壳（`\*-format-director`）与能力槽位 skill 不受此限/u, '必须明确放开体裁壳与槽位 skill 的提前加载')
  assert.match(text, /应当在意图卡之前或意图卡之后立即加载/u, '要给出加载时机，不能只说允许')
  assert.ok(text.includes(CREATION_SKILL_NAME), '总纲仍须在第一个动作加载')
})

test('B1-2 系统提示词：点名禁止提前加载的两个路线专用 skill（空泛的「别乱加载」没有约束力）', () => {
  const text = SKILL_ROUTING_SECTION_TEXT
  assert.match(text, /code-driven-explainer/u)
  assert.match(text, /explainer-format-director/u)
  assert.match(text, /manifest\.json/u, '要写清后果：提前加载会让你去写 manifest')
})

test('B1-2 系统提示词：要求意图卡显式填 route，并说明工具层会据此拦另一条路', () => {
  const text = SKILL_ROUTING_SECTION_TEXT
  assert.match(text, /`route`/u)
  assert.match(text, /web-native/u)
  assert.match(text, /remotion/u)
  assert.match(text, /mixed/u)
  assert.match(text, /工具层/u, '要让模型知道 route 不只是说说，会影响工具放行')
})

test('B1-2 系统提示词：不得出现「必须先读 manifest 契约」这类反向指令', () => {
  const text = SKILL_ROUTING_SECTION_TEXT
  assert.doesNotMatch(text, /必须先读[^\n]{0,20}manifest/u)
  assert.doesNotMatch(text, /先加载[^\n]{0,10}code-driven-explainer/u)
  assert.ok(!text.includes('{{'), '系统提示词里不能有 {{ 变量引用（renderPrompt 会抛错）')
})

test('B1-2 负向路由：code-driven-explainer 在 web-native 路线下只给叙事结构，不给 manifest 工具链', () => {
  const body = skillBody('code-driven-explainer')
  assert.match(body, /route=web-native/u, '缺负向路由触发条件')
  assert.match(body, /只提供叙事结构/u, '缺「只给 what 不给 how」的划界')
  assert.match(body, /不要据本 skill 写 `build\/manifest\.json`/u, '必须明确禁掉手写 manifest')
  assert.match(body, /web_write_shot_html/u, '要给正确出口，不能只说「不行」')
})

test('B1-2 负向路由：explainer-format-director 的调度链只对 remotion / mixed 成立', () => {
  const body = skillBody('explainer-format-director')
  assert.match(body, /route=web-native/u)
  assert.match(body, /只对 `route=remotion` \/ `route=mixed` 有效/u, '调度链的适用边界必须写清')
  assert.match(body, /不要[^\n]{0,20}manifest/u)
})

test('P0-2 系统提示词：意图卡之后的步骤门（下一个动作必须是 write_storyboard，禁止提前调研下游）', () => {
  const text = SKILL_ROUTING_SECTION_TEXT
  assert.match(text, /步骤门/u, '缺步骤门小节')
  assert.match(text, /下一个动作必须是[^\n]{0,10}write_storyboard/u, '缺「意图卡后下一个动作必须是 write_storyboard」硬规则')
  assert.match(text, /工具调用数到 4[^\n]{0,20}故事板还没写/u, '缺自检阈值（4 次调用还没写就停）')
  assert.match(text, /故事板阶段只读/u, '缺阶段只读分册的边界')
  assert.match(text, /web-native-authoring\.md/u, '要点名禁止提前读的 web-native 分册')
  assert.match(text, /toolchain\.md/u, '要点名禁止提前读的 toolchain 分册')
  assert.ok(!text.includes('{{'), '系统提示词里不能有 {{ 变量引用')
})

test('2026-12-22 系统提示词：意图卡要填 genre、回执点名必须加载的 skill、槽位绑定表与宿主门禁在位', () => {
  const text = SKILL_ROUTING_SECTION_TEXT
  assert.ok(text.includes('显式填 \`genre\`'), '缺 genre 要求')
  assert.match(text, /下一步必须加载的 skill/u, '缺意图卡回执点名说明')
  assert.match(text, /能力槽位绑定表/u, '缺能力槽位绑定表')
  for (const skill of ['h3-prompt-writing', 'krea2-turbo-writing', 'krea2-edit-writing', 'music-prompt-writing', 'voiceover-writing', 'cinematic-moves']) {
    assert.ok(text.includes(skill), `槽位表缺 ${skill}`)
  }
  assert.match(text, /会被直接拒收/u, '必须告诉模型宿主会拒收未加载的生成调用')
  assert.match(text, /阶段二（首个成功 `write_storyboard` 或故事板落地后）无次数配额/u, '缺两阶段口径')
  assert.ok(!/420\s*秒/u.test(text), '系统提示词不得抄额度数字（以回执余额为准）')
  assert.ok(text.includes('加载单独计数'), '要说明 skill 加载不占分册额度')
})

test('P0-1 系统提示词：创作会话禁止读插件源码，缺契约查 tool-contracts.md', () => {
  const text = SKILL_ROUTING_SECTION_TEXT
  assert.match(text, /禁止读插件源码/u, '缺禁读源码硬规则')
  assert.match(text, /tool-contracts\.md/u, '必须给出替代知识入口 tool-contracts.md')
  assert.match(text, /运行时会被直接拒/u, '要让模型知道守卫在运行时生效，不是建议')
})
