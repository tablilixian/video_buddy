/**
 * CV-492 守卫：**卡用法页必须与注册表同步**（五层卡资产 L1 第三级）。
 *
 * 三条断言：
 * 1. 磁盘上的生成物 === 现跑脚本的输出（漂移即红）。
 * 2. 覆盖完整：全部卡各有一节，含「何时用 / 别用 / 需要 / 检索标签」四行。
 * 3. **反向变异**：临时注册一张卡，用法节必须出现，且**主体 box 来自它自己的
 *    generate() 产物**（目录改版后 box 列下沉到本表 —— 产物驱动的证明随列迁移）。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { renderCardUsage, OUTPUT } from '../scripts/gen-card-usage.mjs'
import { registeredCardIds, getCard, registerCard } from '../lib/remotion/recipe-cards-all.js'

test('卡用法页与注册表一致（改 intent / energy / duration / assets / dataKeys 必须重跑 gen-card-usage.mjs）', () => {
  const generated = renderCardUsage()
  const onDisk = readFileSync(OUTPUT, 'utf8')
  assert.equal(
    onDisk,
    generated,
    '生成物与注册表不一致 —— 跑 `yarn build && node scripts/gen-card-usage.mjs` 后一起提交。'
    + '（用法页是 agent 判断「这张卡怎么用」的依据，与注册表脱钩就是假信息。）',
  )
})

test('覆盖完整：全部卡各有一节，何时用/别用/需要/标签四行齐全', () => {
  const text = readFileSync(OUTPUT, 'utf8')
  const ids = registeredCardIds()
  const missing = ids.filter((id) => !text.includes(`## ${id} ·`))
  assert.deepEqual(missing, [], `用法页缺卡节：${missing.join(', ')}`)
  for (const field of ['**何时用**：', '**别用**：', '**需要**：', '**检索标签**：']) {
    const count = text.split(field).length - 1
    assert.ok(
      count >= ids.length,
      `「${field}」行只有 ${String(count)} 处，少于卡数 ${String(ids.length)} —— 有卡的 intent 块没渲染全`,
    )
  }
})

test('反向变异：临时注册一张卡，用法节必须出现且主体 box 来自它的 generate() 产物', () => {
  registerCard({
    id: 'TYP9',
    title: '临时探针卡',
    // CV-492：L0 元数据必填（tags 取单独组合，避免撞既有卡的 G3 互指组）。
    intent: {
      use: '临时探针卡：验证用法页从注册表 + generate() 产物生成（测试专用，不进推荐）。',
      notUse: '正式成片不用（测试探针，时长 1–2s 即弃）；零素材是它的前提（不需要任何图）。',
      needs: '任意一句 copy（探针串）；零素材。',
      tags: ['文字', '呼吸', '铺垫'],
    },
    energy: '低',
    duration: { min: 1, max: 2 },
    assets: [],
    generate: (ctx) => [
      {
        id: `${ctx.segmentId}-only`,
        type: 'textCard',
        variant: 'title',
        text: ctx.copy,
        box: { x: 11, y: 22, w: 33, h: 44 },
        startFrame: ctx.startFrame,
        durationInFrames: ctx.durationInFrames,
        fadeFrames: 0,
      },
    ],
  })
  const text = renderCardUsage()
  const section = text.split('## TYP9 ·')[1] ?? ''
  assert.ok(section.length > 0, '新注册的卡没出现在用法页里（硬编码的表 = 下一个漂移源头）')
  assert.match(section, /11,22 33×44/, '用法节的主体 box 不是从 generate() 产物抽的')
  assert.match(section, /\*\*能量\*\*：低　\*\*时长\*\*：1–2s/, '能量/时长不是从注册元数据抽的')
  assert.match(section, /\*\*data 键\*\*：无/, 'data 键列缺失（D5 通道的机器可读出口）')
})

test('G3 互指进了用法页：同组卡的 notUse 里能 grep 到组内其他卡的卡号', () => {
  const text = readFileSync(OUTPUT, 'utf8')
  // 60 张里仅有的四个 G3 组（tags 全同 + 同类目）：每组双向互指必须可检索 ——
  // 这是「同质卡怎么区分」的唯一机器可读出口（语义相似度没有可执行定义）。
  for (const [a, b] of [['DAT1', 'DAT3'], ['TYP2', 'TYP5'], ['TRN2', 'TRN3'], ['RHY1', 'RHY3']]) {
    const sectionA = text.split(`## ${a} ·`)[1]?.split('\n## ')[0] ?? ''
    const sectionB = text.split(`## ${b} ·`)[1]?.split('\n## ')[0] ?? ''
    assert.match(sectionA, new RegExp(b), `${a} 的「别用」没有互指 ${b}（G3 组 ${a}/${b} 缺差异声明）`)
    assert.match(sectionB, new RegExp(a), `${b} 的「别用」没有互指 ${a}（G3 组 ${a}/${b} 缺差异声明）`)
  }
})
