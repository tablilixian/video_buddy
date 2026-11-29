/**
 * CV-492 守卫：**L0 注册元数据门禁**（设计文档 §3.1 / §5 G2·G3 的反向变异）。
 *
 * 门禁本身要能被证伪 —— 每条校验各配一条「坏输入必须被拒收」的反变异：
 * 1. 缺 intent / 空洞词 use / notUse 无可判定条件 / tags 越词表 ⇒ registerCard 抛；
 * 2. energy 越枚举 / duration 越界（min ≤ 0、min > max）⇒ 抛；
 * 3. variant overrides 键 ⊄ dataKeys ⇒ 抛（P4-A 定形）；
 * 4. `intentGroupConflicts` 纯函数：同组缺互指必须报冲突、写了互指必须干净
 *    （G3 图检在 recipe-cards-all import 期执行 —— 这里对纯函数做单元级证伪）。
 *
 * 注意：registerCard 的坏输入断言走 `assert.throws` + `CS-DEV-ERR` code 匹配；
 * 坏卡用独立 id（G99x），不污染真实注册表。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  registerCard,
  intentGroupConflicts,
  intentNotUseIsConcrete,
  CARD_TAG_VOCAB,
} from '../lib/remotion/recipe-cards-all.js'

const GOOD = {
  use: '零素材的一屏一句话标题，逐字入场给过程感。',
  notUse: '时长不足 2s 的段（打字打不完）；需要读 6 条以上要点的段（截断）。',
  needs: '一句 ≤30 字整句；零素材。',
  tags: ['文字', '开场'],
}

const probe = (id, patch = {}) => registerCard({
  id,
  title: `门禁探针卡 ${id}`,
  intent: { ...GOOD, ...patch.intent },
  energy: '低',
  duration: { min: 1, max: 2 },
  assets: [],
  generate: () => [],
  ...patch,
})

const throwsDevErr = (fn, hint) =>
  assert.throws(fn, (error) => error.code === 'CS-DEV-ERR', hint)

test('缺 intent ⇒ 拒收（没有适用场景这一维，agent 只能看名字猜卡）', () => {
  throwsDevErr(() => registerCard({
    id: 'G991', title: '缺 intent 探针', assets: [],
    energy: '低', duration: { min: 1, max: 2 }, generate: () => [],
  }), '缺 intent 必须被注册期拒收')
})

test('use 空洞词 ⇒ 拒收（「很炫」不是场景）', () => {
  throwsDevErr(() => probe('G992', { intent: { ...GOOD, use: '很炫的开场效果' } }), '空洞词 use 必须被拒收')
})

test('notUse 无可判定条件 ⇒ 拒收（排除力来源，反变异 2026-11-29 FX6 教训）', () => {
  assert.equal(intentNotUseIsConcrete('风格不符的场景'), false, '纯风格描述应判为不可判定')
  assert.equal(intentNotUseIsConcrete('时长不足 3s 的段'), true, '数字时长界是可判定')
  assert.equal(intentNotUseIsConcrete('需要读字的信息段'), true, '信息承载词是可判定')
  assert.equal(intentNotUseIsConcrete('白底画面'), true, '画面状态词是可判定')
  throwsDevErr(() => probe('G993', { intent: { ...GOOD, notUse: '风格不符的场景' } }), '不可判定 notUse 必须被拒收')
})

test('tags 越受控词表 / 重复 ⇒ 拒收（标签交集判据的前提）', () => {
  throwsDevErr(() => probe('G994', { intent: { ...GOOD, tags: ['文字', '不存在的标签'] } }), '越词表 tags 必须被拒收')
  throwsDevErr(() => probe('G995', { intent: { ...GOOD, tags: ['文字', '文字'] } }), '重复 tags 必须被拒收')
  assert.ok(CARD_TAG_VOCAB.length >= 18, '受控词表不应缩水')
})

test('energy 越枚举 / duration 越界 ⇒ 拒收（上游 24 种自由写法是教训）', () => {
  throwsDevErr(() => probe('G996', { energy: '炸裂' }), '越枚举 energy 必须被拒收')
  throwsDevErr(() => probe('G997', { duration: { min: 0, max: 2 } }), 'min ≤ 0 必须被拒收')
  throwsDevErr(() => probe('G998', { duration: { min: 3, max: 2 } }), 'min > max 必须被拒收')
  probe('G999', { energy: ['低', '中高'] }) // 多段能量曲线合法
})

test('variant overrides 键 ⊄ dataKeys ⇒ 拒收（P4-A 定形）', () => {
  throwsDevErr(() => probe('G981', {
    dataKeys: ['waveSpeed'],
    variants: [{ id: 'slow', label: '慢', overrides: { notAKey: 1 } }],
  }), 'overrides 越出 dataKeys 必须被拒收')
  probe('G982', {
    dataKeys: ['waveSpeed'],
    variants: [{ id: 'slow', label: '慢', overrides: { waveSpeed: 0.5 } }],
  })
})

test('G3 图检纯函数：同组缺互指必须报冲突，写了互指必须干净', () => {
  const mk = (id, tags, notUse) => ({
    id, title: id, assets: [],
    intent: { use: `${id} 的场景`, notUse, needs: 'n', tags },
    energy: '低', duration: { min: 1, max: 2 }, generate: () => [],
  })
  // 同类目（都属 X）+ tags 全同：互指缺失 ⇒ 冲突
  const noMention = [mk('X1', ['图形', '开场'], '时长不足 2s 的段'), mk('X2', ['图形', '开场'], '白底画面')]
  assert.equal(intentGroupConflicts(noMention).length, 2, '双向都缺互指应报两条冲突')
  // 写了互指 ⇒ 干净
  const mentioned = [
    mk('X3', ['图形', '收尾'], '时长不足 2s 的段（群体开场选 X4）'),
    mk('X4', ['图形', '收尾'], '白底画面（单主体收尾选 X3）'),
  ]
  assert.deepEqual(intentGroupConflicts(mentioned), [], '写了互指的组必须干净')
  // 不同类目不分组（X 与 CAM 前缀）
  const crossCategory = [
    mk('X5', ['对比', '开场'], '时长不足 2s 的段'),
    mk('CAM9', ['对比', '开场'], '时长不足 2s 的段'),
  ]
  assert.deepEqual(intentGroupConflicts(crossCategory), [], '同类目才分组，跨前缀不误报')
})
