/**
 * prompt 注入守卫：两个**零测试**模块的注入文本。
 *
 * ## 为什么这两个模块值得单独盯
 *
 * `prompt-injection.ts` 与 `storyboard-discipline-prompt.ts` 都是「把东西拼进
 * system prompt / 生成提示词」的模块 —— 它们错了**不会抛异常、不会有报错**，
 * 只会让 agent 按一份错的前提干活（§5.1 把这两个列为「零覆盖」时点名的理由）。
 *
 * ### 两条关键不变量
 *
 * 1. **两个小节必须以 `interpolate: false` 注册** —— 落地故事板的 §08 是用户写的
 *    数据。2026-12-03 真机有一条「不写 `{{token}}`」的警告被抄进约束，
 *    `renderPrompt` 把 `{{token}}` 当未知变量 ⇒ **每次 assemble 抛错**（整块 prompt
 *    挂掉），而不是文案不好看。修法不是清洗数据，而是把这两段声明为字面文本。
 *    守卫③用真实 `renderPrompt` 复现这条报错，不再拿温顺 fixture 假装数据干净。
 * 2. **前缀顺序 = 导演 → 摄影 → 美术** —— `composeImagePrompt` 的注释把它定为契约
 *    （节奏 → 摄像机 → 风格）。顺序变了不会有测试红，但模型读到的提示词语义会变。
 *
 * 从 ../lib/*.js 导入 —— 先 build 再跑。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { renderPrompt } from '@deepseek-ai/dsh-system-prompt'
import { composeImagePrompt } from '../lib/prompt-injection.js'
import {
  storyboardDisciplineText,
  registerStoryboardDisciplinePrompt,
  STORYBOARD_DISCIPLINE_SECTION_NAME,
} from '../lib/storyboard-discipline-prompt.js'
import { registerProjectPlanPrompt, PLAN_SECTION_NAME } from '../lib/plan-prompt.js'
import { emptyStoryboardSections } from '../lib/contracts/storyboard.js'

/** 捕获注册函数交给 ctx 的 section 选项；registry 只在预热里用，空表即可。 */
function captureRegisteredSection(register, registry) {
  let captured
  const ctx = {
    systemPrompt: {
      section: (options) => { captured = options; return () => {} },
    },
    on: () => () => {},
  }
  register(ctx, registry)
  assert.ok(captured, '注册函数没有调用 ctx.systemPrompt.section')
  return captured
}

/** 未落地 / 无故事板 / 三节皆空 —— 都必须不注入（空串）。 */
const noInjectionCases = [
  ['document 为 undefined', undefined],
  ['landed 为 null（尚未落地，草稿随时会变）', { landed: null }],
  ['landed 存在但三节都空', { landed: { at: 1, sourceVersion: 'live', sections: emptyStoryboardSections() } }],
  ['landed 存在但只有空白字符', {
    landed: {
      at: 1,
      sourceVersion: 'live',
      sections: {
        ...emptyStoryboardSections(),
        '00_creative': { brief: '   ' },
        '08_constraints': ['', '  '],
      },
    },
  }],
]

for (const [label, document] of noInjectionCases) {
  test(`注入守卫①：${label} ⇒ 不注入（空串）`, () => {
    assert.equal(storyboardDisciplineText(document), '')
  })
}

test('注入守卫②：已落地的 §00 / §02 / §08 内容必须都出现在注入文本里', () => {
  const text = storyboardDisciplineText({
    landed: {
      at: 1,
      sourceVersion: 'live',
      sections: {
        ...emptyStoryboardSections(),
        '00_creative': { brief: '雨夜霓虹下的独行道别' },
        '02_visual': { tokens: [{ k: '光感', v: '冷调霓虹' }, { k: '镜头', v: '35mm 浅景深' }] },
        '08_constraints': ['不更换服装'],
      },
    },
  })
  for (const expected of ['雨夜霓虹下的独行道别', '光感：冷调霓虹', '镜头：35mm 浅景深', '不更换服装']) {
    assert.ok(text.includes(expected), `注入文本缺少「${expected}」`)
  }
  // 只列「有内容的」小节：本 fixture 没有 §00 之外的其它小节，不该冒出空标题
  assert.ok(!text.includes('undefined'), '注入文本里出现了 undefined（漏判空值）')
})

test('注入守卫③：故事板 §08 含 `{{token}}` 时，字面小节经真实 renderPrompt 仍逐字输出（真机报错复现）', () => {
  // 真机 2026-12-03 原文：web-native-authoring.md 的「不写 {{token}}」警告被抄进 §08。
  const constraint = '所有数字与文案逐字 data-bind，不写 `{{token}}`、不硬编码可见正文'
  const text = storyboardDisciplineText({
    landed: {
      at: 1,
      sourceVersion: 'live',
      sections: {
        ...emptyStoryboardSections(),
        '00_creative': { brief: '任意前提' },
        '08_constraints': [constraint],
      },
    },
  })
  assert.ok(text.includes('{{token}}'), 'fixture 必须保留真机那条含花括号的约束')

  const section = captureRegisteredSection(registerStoryboardDisciplinePrompt, { list: async () => [] })
  assert.equal(section.name, STORYBOARD_DISCIPLINE_SECTION_NAME)
  assert.equal(section.interpolate, false, '纪律小节必须以字面文本注册，否则数据里的花括号会被当变量')

  // 用上游真实实现渲染：去掉 interpolate: false 时这里会抛 unknown prompt variable "{{token}}"。
  const rendered = renderPrompt({
    sections: [{ name: section.name, text, interpolate: section.interpolate }],
    contexts: [],
    tools: [],
    variables: { provider: 'deepseek', model: 'test' },
  })
  assert.equal(rendered, text, 'renderPrompt 必须逐字保留落地数据里的 {{token}}')
})

test('注入守卫③b：项目预置小节同样以字面文本注册（孪生坑）', () => {
  const section = captureRegisteredSection(registerProjectPlanPrompt, { list: async () => [] })
  assert.equal(section.name, PLAN_SECTION_NAME)
  assert.equal(section.interpolate, false, '预置小节必须与故事板纪律同型，禁变量插值')
  const probe = '项目预置字面文本 {{token}}'
  const rendered = renderPrompt({
    sections: [{ name: section.name, text: probe, interpolate: section.interpolate }],
    contexts: [],
    tools: [],
    variables: { provider: 'deepseek', model: 'test' },
  })
  assert.equal(rendered, probe, '字面文本里的 {{token}} 不得被解析')
})

test('注入守卫④：composeImagePrompt —— 前缀顺序为 节奏 → 摄像机 → 风格，以「，」连接', () => {
  const composed = composeImagePrompt({
    prompt: '主体正文',
    pacingPrefix: '节奏甲',
    cameraPrefix: '摄像机乙',
    stylePrefix: '风格丙',
  })
  assert.equal(composed, '节奏甲，摄像机乙，风格丙，主体正文')
})

test('注入守卫⑤：composeImagePrompt —— 空白前缀跳过，正文原样保留在末尾', () => {
  assert.equal(
    composeImagePrompt({ prompt: '只有正文', pacingPrefix: '   ', cameraPrefix: '', stylePrefix: undefined }),
    '只有正文',
    '空白/未给前缀时不得留下多余的分隔符',
  )
  // 正文里的「，」不能被当成前缀分隔符吃掉（逐字节保留）
  const tricky = '甲，乙；丙'
  assert.equal(composeImagePrompt({ prompt: tricky, stylePrefix: '风格' }), `风格，${tricky}`)
})

test('注入守卫⑥：已落地时必须显式声明「阶段二已解锁」（会话 18 白等两轮的真根因）', () => {
  // 真机 #144 已经注入了本小节（landed !== null 的铁证），但正文只说「来自用户已确认的
  // 定稿」，没说「按钮已经按过了」—— agent 于是采信 write_storyboard 回执里更具体的
  // 「请点确认落地」，白等两轮（#137/#147/#152）。状态必须写成一句显式事实，不能让模型自己推。
  const text = storyboardDisciplineText({
    landed: {
      at: 1,
      sourceVersion: 'live',
      sections: { ...emptyStoryboardSections(), '00_creative': { brief: '任意前提' } },
    },
  })
  assert.ok(text.includes('阶段二已解锁'), '注入文本必须写明「阶段二已解锁」')
  assert.ok(text.includes('不要再要求用户点「确认落地」'), '必须明说不要再要求用户点按钮')
})

test('REQ-043（CV-519）：retirePrefixes 整体短路 —— 一个字都不拼', () => {
  // 走母语意图通道的视频节点：风格/摄像机/节奏已由重写环节写进六段正文。
  // 这里再拼一遍 = 同一件事两处描述（正文里模型写的 + 前缀拼的），正是要消灭的冲突。
  const body = 'subject_definitions:\n<Subject 1> …\n\nsummary:\n…'
  const withPrefixes = composeImagePrompt({
    prompt: body, pacingPrefix: '一镜到底', cameraPrefix: 'ARRI · 40mm', stylePrefix: '电影感',
  })
  const retired = composeImagePrompt({
    prompt: body, pacingPrefix: '一镜到底', cameraPrefix: 'ARRI · 40mm', stylePrefix: '电影感',
    retirePrefixes: true,
  })
  assert.notEqual(withPrefixes, body, '不退场时前缀必须还在（防止断言写空）')
  assert.equal(retired, body, '退场后发送文本 === 正文，逐字节')
  assert.equal(retired.includes('电影感'), false, '风格串不得漏进发送文本')
  // 显式 false = 老行为（图片四车道 / 无 brief 老视频节点）
  assert.equal(
    composeImagePrompt({ prompt: body, stylePrefix: '电影感', retirePrefixes: false }),
    `电影感，${body}`,
  )
})
