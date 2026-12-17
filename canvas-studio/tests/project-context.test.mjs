/**
 * DD-09 / d 输入区「项目上下文条」判定守卫（`src/project-context.ts`）。
 *
 * 这条读数要回答三件事：**身份**（项目名）、**约束**（画幅 / 目标时长 / 建议镜头数）、
 * **状态**（六段走到第几段、是不是在等你拍板）。CV-179 起阶段胶囊从会话头撤到这条
 * 带子上，于是三件事的判定收口到同一个纯函数 —— 两处各算一份必然漂移（本仓老账）。
 *
 * 它住在宿主 `conversation.composer.dock` 那条读数带里（与自带 stats 行同族），而那条
 * 带子靠空态折叠 —— 所以「未选项目时一个 DOM 都不出」不是洁癖，是**折叠的前提**
 * （c 批在会话头踩过同型的坑：渲染空壳会让折叠失效、平白留一道空白）。
 *
 * 判定收口成纯函数的理由是本仓的老账（R8）：渲染台的绿不覆盖接线，判定留在
 * `.tsx` 里就只能靠肉眼回归。这里直连纯函数，组件只负责把模型渲染出来。
 *
 * 每个用例对应一条真实会出错的边界：
 * 1. **未选项目** → `null`（不是空对象、不是空串）。
 * 2. **项目名为空 / 纯空白** → 兜底名字，否则渲染出一条只有分隔符的读数。
 * 3. **规格摘要只有一份实现** → 与 `planSummaryOf` 逐字相等（各拼一份必然漂移）。
 * 4. **未锁定规格**（CV-099 允许创建时留空）→ 两段都为 `null`，只留项目名；
 *    不写「未锁定」占位（用户 2026-09-14 拍板：保持干净）。
 * 5. **时长非法**（0 / 负数 / 非有限）→ 建议镜头数为 `null`，不吐 `0 镜` 或 `NaN`。
 * 6. **工作流未载入** → `stage` 为 `null`，但身份与规格段照常出（不能因为阶段没好
 *    就把整条读数藏掉 —— 那才是真正的信息丢失）。
 * 7. **阶段判定只有一份实现** → 与 `deriveStageChipView` 逐字相等，且进度是人读口径。
 *
 * 运行：corepack yarn workspace canvas-studio run test:smoke
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { deriveProjectContextView, contextTitleOf, contextTitleUiOf, specPartModelsOf, specPartsOf } from '../lib/project-context.js'
import { planSummaryOf } from '../lib/project-row.js'
import { deriveStageChipView } from '../lib/stage-chip.js'
import { STAGE_FILM, STAGE_SCRIPT } from '../lib/workflow-stage.js'

/** 最小可用项目记录（只填被测字段，其余走契约的必填项）。 */
const project = (extra = {}) => ({
  id: 'p-1',
  name: '测试项目',
  createdAt: '2026-09-01T00:00:00.000Z',
  updatedAt: '2026-09-01T00:00:00.000Z',
  dir: '/tmp/p-1',
  ...extra,
})

/** 工作流记录的测试构造（只填被测字段）。 */
const wf = (state, mode = 'confirm') => ({ mode, state })

/** 画布节点构造（阶段判定吃 `kind` / `toolName` / `operationType`）。 */
const node = (id, extra = {}) => ({
  id,
  kind: 'image',
  x: 0,
  y: 0,
  width: 260,
  height: 180,
  createdAt: 0,
  origin: 'agent',
  sourceIds: [],
  ...extra,
})

/** 成片节点：`kind: 'video'` + `toolName: 'compose'`（产物 ≠ 素材，CV-160）。 */
const film = () => node('film', { kind: 'video', toolName: 'compose' })

test('未选项目返回 null —— 一个 DOM 都不出（宿主靠空态折叠那条读数带）', () => {
  assert.equal(deriveProjectContextView(undefined, undefined, []), null)
  // 即使工作流与画布都还在（比如项目刚被删、store 还留着），没有项目就不出。
  assert.equal(deriveProjectContextView(undefined, wf('executing'), [film()]), null, '无项目时证据不得让它复活')
})

test('项目名：空 / 纯空白给「未命名项目」，正常名字去首尾空白', () => {
  const of = (name) => deriveProjectContextView(project({ name }), undefined, [])
  assert.equal(of('').name, '未命名项目')
  assert.equal(of('   ').name, '未命名项目')
  assert.equal(of(' 验收右侧边栏 ').name, '验收右侧边栏')
  // unnamed 标记供组件按当前语言渲染兜底名（中文真值仍保留在 name）。
  assert.equal(of('').unnamed, true)
  assert.equal(of('   ').unnamed, true)
  assert.equal(of(' 验收右侧边栏 ').unnamed, false)
})

test('规格摘要复用 planSummaryOf —— 读数条不得自己再拼一遍', () => {
  const plan = { aspectRatio: '16:9', targetDuration: 75 }
  const view = deriveProjectContextView(project({ plan }), undefined, [])
  assert.equal(view.plan, planSummaryOf(plan))
  assert.equal(view.plan, '16:9 · 75s')
})

test('未锁定规格：只留项目名（两段都是 null），不写「未锁定」占位', () => {
  const expected = { name: '测试项目', unnamed: false, plan: null, planModel: null, shots: null, stage: null }
  const bare = deriveProjectContextView(project({ plan: undefined }), undefined, [])
  assert.deepEqual(bare, expected)
  // 空 plan 对象不许拼出空串
  assert.deepEqual(deriveProjectContextView(project({ plan: {} }), undefined, []), expected)
})

test('只锁一项：另一项为 null，互不牵连', () => {
  const onlyAspect = deriveProjectContextView(project({ plan: { aspectRatio: '9:16' } }), undefined, [])
  assert.equal(onlyAspect.plan, '9:16', '只有画幅时不带悬空分隔符')
  assert.equal(onlyAspect.shots, null, '没有时长就没有建议镜头数 —— 不许猜一个默认值')

  const onlyDuration = deriveProjectContextView(project({ plan: { targetDuration: 75 } }), undefined, [])
  assert.equal(onlyDuration.plan, '75s', '只有时长时不带悬空分隔符')
  assert.ok(onlyDuration.shots !== null && onlyDuration.shots >= 1, `建议镜头数应 ≥1，实得 ${onlyDuration.shots}`)
})

test('时长非法（0 / 负 / 非有限）：建议镜头数为 null，且不吐 `0s` 这种假值', () => {
  for (const bad of [0, -5, Number.NaN, Number.POSITIVE_INFINITY]) {
    const view = deriveProjectContextView(project({ plan: { aspectRatio: '16:9', targetDuration: bad } }), undefined, [])
    assert.equal(view.shots, null, `时长 ${bad} 不应给出建议镜头数`)
    // 摘要里也不该出现这个值：`0s` / `NaNs` / `Infinitys` 都长得像个真数值，
    // 比缺一段更容易被误读。判据与 suggestShotCount 同一套（见 project-row.ts）。
    assert.equal(view.plan, '16:9', `时长 ${bad} 不应进入规格摘要`)
  }
})

test('工作流未载入：stage 为 null，但身份与规格段照常出（不是整条藏掉）', () => {
  const view = deriveProjectContextView(
    project({ plan: { aspectRatio: '16:9', targetDuration: 75 } }),
    undefined,
    [],
  )
  assert.equal(view.stage, null)
  assert.equal(view.name, '测试项目', '阶段没好不该连项目名一起没了')
  assert.equal(view.plan, '16:9 · 75s')
})

test('阶段判定是复用的，不是第二份：与 deriveStageChipView 逐字相等', () => {
  const nodes = [film()]
  const view = deriveProjectContextView(project(), wf('storyboarding'), nodes)
  assert.deepEqual(view.stage, deriveStageChipView(wf('storyboarding'), nodes))
  // 复算关键格：进度是人读口径（1 基），阶段由画布证据压过状态地板。
  assert.equal(view.stage.stage, STAGE_FILM, '画布有片 = 事实证据')
  assert.equal(view.stage.index, 6, '第 5 段要显示成 6')
  assert.equal(view.stage.total, 6)
  assert.equal(view.stage.pending, false)
})

test('阶段证据来自画布节点：空画布回到状态地板，待批准点亮胶囊', () => {
  const empty = deriveProjectContextView(project(), wf('storyboarding'), [])
  assert.equal(empty.stage.stage, STAGE_SCRIPT)
  const pending = deriveProjectContextView(project(), wf('keyframe_review'), [])
  assert.equal(pending.stage.pending, true, '待批准是胶囊变 gold 的唯一条件')
})

/* ---------------------------------------------------------------------------
 * DD-10：两条带子的**公共拼装**（`specPartsOf` / `contextTitleOf`）。
 *
 * 背景：宿主对 `conversation.composer.dock`（输入卡下方那条读数带）的渲染条件是
 * `!hero` —— 首屏（lobby-pending）不渲染。于是首屏看不到「这个项目锁了什么规格」，
 * 中栏第一行加了条「开拍前条」当替身。两条带子回答的是同一个问题，各自拼一份
 * 必然漂移（本仓「同一规则只准一份实现」的老账），所以拼装抽成了这两个函数。
 *
 * 这两个函数住在 `project-context.ts` 而不是 `.tsx` 里，正是为了让这里能直连
 * 断言 —— 渲染台的绿**不覆盖**「两处拼得一样不一样」。
 * ------------------------------------------------------------------------- */

test('DD-10：specPartsOf 只吐非空段，顺序固定为「规格 → 建议镜数」', () => {
  const of = (plan) => specPartsOf(deriveProjectContextView(project({ plan }), undefined, []))

  assert.deepEqual(of(undefined), [], '未锁定规格：空数组（调用方据此决定留白还是给替身文案）')
  assert.deepEqual(of({}), [], '空 plan 对象不得拼出空串段')
  assert.deepEqual(of({ aspectRatio: '16:9' }), ['16:9'], '只有画幅时就是一段，不留悬空分隔符')

  // 时长 75、单镜建议 10 秒（`SUGGESTED_SHOT_SECONDS`）→ 8 镜。这里写死字面量
  // 是故意的：常量若被改，这条会红，提醒回来确认两处文案是否要一起改。
  assert.deepEqual(
    of({ aspectRatio: '16:9', targetDuration: 75 }),
    ['16:9 · 75s', '≈8 镜'],
    '规格段必须逐字复用 planSummaryOf 的产物，镜数段是「≈N 镜」（N 无空格）',
  )
  // 只有时长：仍然两段，但第一段是纯时长（不带悬空分隔符）
  assert.deepEqual(of({ targetDuration: 30 }), ['30s', '≈3 镜'])
})

test('DD-10：specPartsOf 的镜数段与 view.shots 同源，非法时长不得吐假值', () => {
  for (const bad of [0, -5, Number.NaN, Number.POSITIVE_INFINITY]) {
    const view = deriveProjectContextView(project({ plan: { aspectRatio: '16:9', targetDuration: bad } }), undefined, [])
    const parts = specPartsOf(view)
    assert.equal(parts.length, 1, `时长 ${bad} 时不该出现镜数段（实得 ${JSON.stringify(parts)}）`)
    assert.equal(parts[0], '16:9')
    // 「≈NaNs 镜」「≈0 镜」看起来都像个真读数，比缺一段更容易被误读。
    assert.doesNotMatch(parts.join(' '), /NaN|Infinity|0 镜/, '非法时长不得以任何形式进入文案')
  }
  const ok = deriveProjectContextView(project({ plan: { targetDuration: 75 } }), undefined, [])
  assert.equal(specPartsOf(ok)[1], `≈${ok.shots} 镜`, '镜数段必须与 view.shots 逐字一致（不得第二次取整）')
})

test('DD-10：contextTitleOf 把「缺项」也写成话（悬浮正是用户问为什么的时刻）', () => {
  const unset = deriveProjectContextView(project({ name: '门外人' }), undefined, [])
  assert.equal(
    contextTitleOf(unset, '待开拍项目'),
    '待开拍项目：门外人 · 未锁定画幅与目标时长',
    '未锁定规格时，悬浮文案要正面回答「为什么没有规格」，不能只是少写一段',
  )

  const full = deriveProjectContextView(
    project({ name: '门外人', plan: { aspectRatio: '16:9', targetDuration: 75 } }),
    undefined,
    [],
  )
  assert.equal(contextTitleOf(full, '当前项目'), '当前项目：门外人 · 16:9 · 75s · 建议 8 镜')

  // 只锁画幅：不得出现「建议 N 镜」这一句（没时长就没建议）
  const onlyAspect = deriveProjectContextView(project({ name: '门外人', plan: { aspectRatio: '9:16' } }), undefined, [])
  assert.equal(contextTitleOf(onlyAspect, '待开拍项目'), '待开拍项目：门外人 · 9:16')

  // prefix 是入参而非写死：两条带子各有自称，写死会让首屏读成「当前项目」
  assert.ok(contextTitleOf(full, 'X').startsWith('X：'), 'prefix 必须真的被用上')
})

test('P5c：规格段结构化读数与悬浮全文按词条拆出，组件按语言渲染', () => {
  const view = deriveProjectContextView(
    project({ name: '', plan: { aspectRatio: '16:9', targetDuration: 75 } }),
    undefined,
    [],
  )
  assert.deepEqual(specPartModelsOf(view), [
    {
      kind: 'plan',
      model: [
        { kind: 'literal', text: '16:9' },
        { kind: 'literal', text: '75s' },
      ],
    },
    { kind: 'shots', count: 8 },
  ])
  assert.deepEqual(specPartsOf(view), ['16:9 · 75s', '≈8 镜'], '中文真值保持给既有纯函数测试')
  const planLabel = parts => parts.map(part => (part.kind === 'literal' ? part.text : `Video ${part.label}`)).join(' · ')
  assert.equal(
    contextTitleUiOf(view, 'Slate', {
      base: (prefix, name) => `${prefix}: ${name}`,
      unnamed: 'Untitled project',
      unsetPlan: 'no plan',
      plan: planLabel,
      shots: count => `${count} shots`,
    }),
    'Slate: Untitled project · 16:9 · 75s · 8 shots',
  )
  const unset = deriveProjectContextView(project({ name: '门外人' }), undefined, [])
  assert.equal(
    contextTitleUiOf(unset, 'Current', {
      base: (prefix, name) => `${prefix}: ${name}`,
      unnamed: 'Untitled project',
      unsetPlan: 'not locked',
      plan: planLabel,
      shots: count => `${count} shots`,
    }),
    'Current: 门外人 · not locked',
  )
  // P5 收尾：视频清晰度的「视频 / Video」前缀由结构化模型交给 UI 本地化。
  const video = deriveProjectContextView(
    project({ plan: { aspectRatio: '16:9', videoResolution: '1080p' } }),
    undefined,
    [],
  )
  assert.deepEqual(specPartModelsOf(video)[0], {
    kind: 'plan',
    model: [
      { kind: 'literal', text: '16:9' },
      { kind: 'videoResolution', label: '1080P' },
    ],
  })
  assert.equal(
    contextTitleUiOf(video, 'Slate', {
      base: (prefix, name) => `${prefix}: ${name}`,
      unnamed: 'Untitled project',
      unsetPlan: 'no plan',
      plan: planLabel,
      shots: count => `${count} shots`,
    }),
    'Slate: 测试项目 · 16:9 · Video 1080P',
  )
})
