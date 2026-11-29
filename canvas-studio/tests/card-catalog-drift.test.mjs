/**
 * S-1 守卫：**卡目录必须与注册表同步**（REQ-038-R11 文档体系整改；CV-492 改版列口径）。
 *
 * 抓的是什么：2026-11-16 第二轮真机会话 53 分钟零产物，48 次 bash 里约 14 次在
 * 枚举卡（`grep -rhn "id: '"`），`recipe-cards*.ts` 被读 11 次 —— 因为
 * `references/shot-cards.md` 的 24 个编号里只有 7 个是真实卡号（覆盖率 12%）。
 * 手写目录必然随注册表漂移，且漂移后没有任何机制会红。所以改成机器生成 + 门禁。
 *
 * 四条断言（CV-492 列口径：卡号 / 卡名 / 适用 / 能量 / 时长 / 素材）：
 * 1. 磁盘上的生成物 === 现跑脚本的输出（漂移即红）。
 * 2. 覆盖完整：全部卡一张不少、零素材张数与注册表一致、**标题张数动态**（此前
 *    表头写死「58 张」而正文 60 张，自相矛盾 —— 信任崩塌机制）。
 * 3. **反向变异**：临时注册一张卡，目录必须跟着出现，且适用/能量/时长/素材四列
 *    来自它自己的注册元数据（「主体 box 来自 generate() 产物」的反变异移到
 *    card-usage-drift.test.mjs —— box 列已下沉到第三级）。
 * 4. 假编号不在表里：`shot-cards.md` 里那 17 个非卡号（`subtitle` / `chartBars` /
 *    `wipeLeft` / `F1`…）绝不能被目录收进来（收进来就是新的信任崩塌点）。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { renderCardCatalog, OUTPUT } from '../scripts/gen-card-catalog.mjs'
import { registeredCardIds, getCard, registerCard } from '../lib/remotion/recipe-cards-all.js'

test('卡目录与注册表一致（加了卡 / 改 title / 改 assets / 改 intent 必须重跑 gen-card-catalog.mjs）', () => {
  const generated = renderCardCatalog()
  const onDisk = readFileSync(OUTPUT, 'utf8')
  assert.equal(
    onDisk,
    generated,
    '生成物与注册表不一致 —— 跑 `yarn build && node scripts/gen-card-catalog.mjs` 后一起提交。'
    + '（这条守卫的意义：目录一旦与注册表脱钩，模型就会回去 grep 源码枚举卡，那 11 次读文件就白省了。）',
  )
})

test('覆盖完整：全部卡一张不漏，零素材张数与注册表一致，标题张数动态', () => {
  const text = readFileSync(OUTPUT, 'utf8')
  const ids = registeredCardIds()
  const missing = ids.filter((id) => !new RegExp(`^\\| ${id} \\|`, 'mu').test(text))
  assert.deepEqual(missing, [], `目录缺卡：${missing.join(', ')}`)
  const zeroAsset = ids.filter((id) => getCard(id).assets.length === 0).length
  assert.ok(
    text.includes(`本表共 ${ids.length} 张：**${zeroAsset} 张零素材可用**`),
    `表头计数与注册表不符（应为 ${ids.length} 张 / ${zeroAsset} 张零素材）——`
    + '零素材那张数是「这条需求能不能用这张卡」的第一道筛子，错了会直接把模型引向缺素材的卡',
  )
  assert.ok(
    text.includes(`# 卡目录（${ids.length} 张，从注册表生成）`),
    '标题张数不是动态取注册表 —— 写死数字会重演「表头 58 张 / 正文 60 张」的自相矛盾',
  )
  assert.ok(text.length < 12_000, `生成物 ${text.length} 字节 —— 超过 8KB 量级说明表格写法失控（references 体积要克制）`)
})

test('反向变异：临时注册一张卡，目录四列必须来自它的注册元数据', () => {
  registerCard({
    id: 'TYP9',
    title: '临时探针卡',
    // CV-492：L0 元数据必填（tags 取单独组合，避免撞既有卡的 G3 互指组）。
    intent: {
      use: '临时探针卡：验证目录从注册表 + generate() 产物生成（测试专用，不进推荐）。',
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
  const text = renderCardCatalog()
  assert.match(
    text,
    /^\| TYP9 \| 临时探针卡 \| .+ \| 低 \| 1–2s \| — \|$/mu,
    '新注册的卡没出现在目录里，或适用/能量/时长/素材四列不是从它的注册元数据抽的'
    + '（硬编码的目录 = 下一个漂移源头）',
  )
})

test('反变异3（2026-11-26）：ORB1 必须输出轨道运动 —— 去掉 orbit 轨 / 位置折线即红', () => {
  // 卡目录本身只抽 box/copy/label，去掉 orbit 轨不改这三列 ⇒ 目录文本不会红。
  // 所以这条反变异的承接闸放这里：直接对 ORB1 的产物断言「有轨道运动」——
  // 正圆走轨级 `orbit` 键，椭圆走位置 animate 折线（D3-b 双路径）。
  const card = getCard('ORB1')
  assert.ok(card, 'ORB1 未注册')
  const ctx = {
    segmentId: 'rv3', label: '轨道演示', copy: '匀速绕行',
    startFrame: 0, durationInFrames: 180, index: 0, sectionCount: 1,
    assetSrc: () => undefined, accentColor: '#4f9cf9',
  }
  const tracks = card.generate(ctx)
  const flatten = (list) => list.flatMap((t) => (Array.isArray(t.children) ? [t, ...flatten(t.children)] : [t]))
  const all = flatten(tracks)
  const hasOrbitKey = all.some((t) => t.orbit !== undefined && t.orbit !== null)
  const hasPosAnimate = all.some((t) => Array.isArray(t.animate)
    && t.animate.some((s) => s && (s.from?.x !== undefined || s.from?.y !== undefined || s.to?.x !== undefined || s.to?.y !== undefined)))
  assert.ok(
    hasOrbitKey || hasPosAnimate,
    'ORB1 产物既没有轨级 orbit 键、也没有位置 animate 折线 —— 轨道运动没了，'
    + '这张卡就退化成静态图（反变异3 的变异形态）',
  )
})

test('假编号不进表：非卡号的参数名 / 上游手法名一律不得出现在卡号列', () => {
  const text = readFileSync(OUTPUT, 'utf8')
  // shot-cards.md 里混进卡号坐标系的 17 个非卡号（复盘文档附录 C）
  const notCards = ['A3', 'B2', 'C1', 'D1', 'D2', 'E2', 'E3', 'F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7', 'F8', 'F9', 'F10']
  const present = new Set(registeredCardIds())
  const leaked = notCards.filter((id) => present.has(id))
  assert.deepEqual(
    leaked, [],
    `以下编号被注册成了卡（${leaked.join(', ')}）—— 它们本来是 manifest 参数 / 上游手法名，`
    + '注册成卡会让「文档里的编号」与「注册表的卡号」重新混成两套坐标系',
  )
  for (const id of notCards) {
    assert.doesNotMatch(text, new RegExp(`^\\| ${id} \\|`, 'mu'), `目录里出现了非卡号 ${id}`)
  }
})
