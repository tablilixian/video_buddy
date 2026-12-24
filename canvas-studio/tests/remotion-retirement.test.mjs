/**
 * 2026-12-24 B1：Remotion 退出新任务主路径，但保留底层能力。
 *
 * 本文件只守「模型可见面关闭」这条线：
 *   1. Remotion 专属工具默认不注册给模型；显式开关可恢复（旧项目/排障）；
 *   2. code-driven-explainer / viral-remake 标 retired，不注册、不进 catalog；
 *   3. 系统提示词只保留三路线，不再出现 Remotion / manifest 引导；
 *   4. 生产入口确实调用过滤函数（否则组件级单测全绿、线上仍暴露）。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

test('filterAgentStudioTools：默认隐藏 Remotion 专属工具，legacy 开关原样保留', async () => {
  const { filterAgentStudioTools, REMOTION_TOOL_NAMES } = await import('../lib/remotion-retirement.js')
  const tools = [
    { name: 'compose_video' },
    { name: 'render_composition' },
    { name: 'web_write_shot_html' },
    { name: 'scaffold_manifest' },
    { name: 'video_generate' },
  ]
  const filtered = filterAgentStudioTools(tools, {})
  assert.deepEqual(filtered.map((tool) => tool.name), ['compose_video', 'web_write_shot_html', 'video_generate'])
  for (const name of ['render_composition', 'scaffold_manifest']) {
    assert.equal(filtered.some((tool) => tool.name === name), false, `${name} 不应默认暴露给模型`)
    assert.ok(REMOTION_TOOL_NAMES.has(name), `${name} 应在 Remotion 工具清单里`)
  }
  const legacy = filterAgentStudioTools(tools, { CANVAS_STUDIO_ENABLE_LEGACY_REMOTION: '1' })
  assert.deepEqual(legacy.map((tool) => tool.name), tools.map((tool) => tool.name), 'legacy 开关必须恢复原工具集')
})

test('生产入口使用 filterAgentStudioTools（防止只在单测里隐藏）', () => {
  const source = readFileSync(join(ROOT, 'src', 'index.ts'), 'utf8')
  assert.match(source, /filterAgentStudioTools\(createStudioTools\(/u)
})

test('code-driven-explainer / viral-remake 退役：不注册、不进 catalog，但目录内容保留', async () => {
  const { MINIMAX_SKILL_NAMES } = await import('../lib/skills/minimax-skills.js')
  const { SKILL_CATALOG, BUNDLED_CATALOG, getSkillEntry } = await import('../lib/skill-catalog.js')
  for (const name of ['code-driven-explainer', 'viral-remake']) {
    const platform = readFileSync(join(ROOT, 'skills', name, 'platform.yaml'), 'utf8')
    assert.match(platform, /^status:\s*["']?retired["']?/mu, `${name} 应标 status: retired`)
    assert.ok(readFileSync(join(ROOT, 'skills', name, 'SKILL.md'), 'utf8').length > 0, `${name} 归档内容应保留`)
    assert.equal(MINIMAX_SKILL_NAMES.includes(name), false, `${name} 不应注册进模型 catalog`)
    assert.equal(SKILL_CATALOG.some((entry) => entry.name === name), false, `${name} 不应出现在运行期 catalog`)
    assert.equal(BUNDLED_CATALOG.some((entry) => entry.name === name), false, `${name} 不应出现在内嵌快照`)
    assert.equal(getSkillEntry(name), null, `${name} 不应可查`)
  }
})

test('系统提示词不再出现 Remotion / code-driven-explainer / manifest 引导', async () => {
  const { SKILL_ROUTING_SECTION_TEXT } = await import('../lib/skills/routing-prompt.js')
  assert.doesNotMatch(SKILL_ROUTING_SECTION_TEXT, /remotion/iu)
  assert.doesNotMatch(SKILL_ROUTING_SECTION_TEXT, /code-driven-explainer/u)
  assert.doesNotMatch(SKILL_ROUTING_SECTION_TEXT, /manifest\.json/u)
  assert.match(SKILL_ROUTING_SECTION_TEXT, /web-native/u)
  assert.match(SKILL_ROUTING_SECTION_TEXT, /canvas/u)
  assert.match(SKILL_ROUTING_SECTION_TEXT, /mixed/u)
})
