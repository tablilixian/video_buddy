/**
 * 剧本单薄治理（2026-12-15）文档门禁：三份规则与加载链路必须同时在场。
 * 只做存在性 / 关键锚点断言，不锁措辞细节。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const SKILLS = join(ROOT, 'skills')
const CREATION = join(SKILLS, 'canvas-studio-creation')

test('共享结构分册：T1–T6 / 段权重 / 选型决策 / 密度指标 / web-native 共用', () => {
  const text = readFileSync(join(CREATION, 'references', 'structure-patterns.md'), 'utf8')
  for (const marker of ['T1 陈述型', 'T2 对比型', 'T3 时间线型', 'T4 原理拆解型', 'T5 证据裁决型', 'T6 问题解决型', '选型决策树', '编号与规范名', 'web-native', 'route=web-native', '一屏一个点', '≥ 2 字/秒', '窗口利用率', 'memoryPoint', 'keyPoints']) {
    assert.ok(text.includes(marker), `structure-patterns.md 缺 ${marker}`)
  }
  const explainer = readFileSync(join(SKILLS, 'code-driven-explainer', 'references', 'explainer-patterns.md'), 'utf8')
  assert.ok(explainer.includes('structure-patterns.md'), 'explainer-patterns.md 必须改为指向共享分册（避免双份漂移）')
})

test('知识来源规则：来源分级 / 一次联网 / 不内置整站镜像', () => {
  const text = readFileSync(join(CREATION, 'references', 'knowledge-sources.md'), 'utf8')
  for (const marker of ['一手权威', '百科', '最多一次', '20s', 'facts-builder', '不内置整站']) {
    assert.ok(text.includes(marker), `knowledge-sources.md 缺 ${marker}`)
  }
})

test('知识型加载链路：clarification / SKILL.md / explainer-format-director 均接入', () => {
  const clarification = readFileSync(join(CREATION, 'references', 'clarification.md'), 'utf8')
  assert.match(clarification, /必须加载 `explainer-format-director`/u)
  const skill = readFileSync(join(CREATION, 'SKILL.md'), 'utf8')
  assert.match(skill, /知识型[\s\S]{0,120}explainer-format-director/u)
  const director = readFileSync(join(SKILLS, 'explainer-format-director', 'SKILL.md'), 'utf8')
  assert.match(director, /必须加载本壳完成定向/u)
  assert.ok(director.includes('structure-patterns.md'), '体裁壳必须指向共享结构分册')
})

test('剧本密度指标与意图卡信息骨架都在册', () => {
  const screenplay = readFileSync(join(CREATION, 'references', 'screenplay.md'), 'utf8')
  for (const marker of ['内容密度硬指标', 'memoryPoint', 'structure', 'keyPoints', '至少 2 条', '至少 3 条', '信息骨架']) {
    assert.ok(screenplay.includes(marker), `screenplay.md 缺 ${marker}`)
  }
  const intent = readFileSync(join(CREATION, 'references', 'intent-card.md'), 'utf8')
  for (const marker of ['memoryPoint', 'structure', 'keyPoints', '项目预置（可改）', '自评循环']) {
    assert.ok(intent.includes(marker), `intent-card.md 缺 ${marker}`)
  }
})

test('知识型入口分流（B1 2026-12-24）：只加载 explainer-format-director；零视频模型走 web-native 逐镜 HTML', () => {
  const clarification = readFileSync(join(CREATION, 'references', 'clarification.md'), 'utf8')
  assert.ok(!clarification.includes('加载 `code-driven-explainer` 并走它的流程'), '第 6 条旧口径不得回潮（路线锁禁止意图卡前加载它）')
  assert.ok(!clarification.includes('code-driven-explainer'), '已退役的 Remotion 技能不得出现在入口说明')
  const route6 = clarification.slice(clarification.indexOf('6. **知识型图文短片'), clarification.indexOf('**路线判定'))
  assert.match(route6, /explainer-format-director/u, '第 6 条必须先指到体裁壳 explainer-format-director')
  assert.match(route6, /structure-patterns\.md/u, '第 6 条必须指到共享结构分册')
  assert.match(route6, /knowledge-sources\.md/u, '第 6 条必须指到知识来源分册')
  assert.match(route6, /web-native/u, '第 6 条必须指向 web-native 逐镜 HTML 出口')
  assert.match(route6, /web_write_shot_html/u)
})
