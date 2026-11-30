/**
 * CV-498 · 演示原语三卡（DEM1/2/3）+ 类比分屏卡（ANA1）的卡级护栏（G5）。
 *
 * ## 抓什么
 *
 * 1. **元数据完整性**：四张卡在册、`dataKeys` 非空、变体 overrides 键 ⊆ dataKeys
 *    （注册期已保证，这里钉成测试 —— 注册期放宽时不能静默失守）；
 * 2. **确定性**：同参数两次生成逐字段相等（`cycle` 周期模板 / 粒子 hash 相位都
 *    必须是纯函数，禁随机源）；
 * 3. **参数真的驱动画面**（G5 的核心）：改 `span/periodSec/bodies/count/waves/amp/
 *    rings/panel/accentA/ratioText` 都必须让产物**变**——这是「换参不换画面」的
 *    唯一机检面，也是反向变异的红源（把某个 readDataNum 写死成常量 ⇒ 该条红）；
 * 4. **ANA1 双面板不变量**：左右各一份主体轨、面板参数互不串台、两色各自落轨；
 * 5. **配方接线**：`demo-explainer` 六段骨架 + 65s 段表（5/12/15/15/10/8）走
 *    `planRecipe` 后时间轴自洽、段 `data` 真的进到卡里。
 *
 * 定向跑：node --test tests/card-demo-analogy.test.mjs
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { getCard, registeredCardIds } from '../lib/remotion/recipe-cards-all.js'
import { validateManifest } from '../lib/remotion/manifest.js'
import { validateContentSpec } from '../lib/remotion/content-spec.js'
import { planRecipe, RECIPES } from '../lib/remotion/recipes.js'
import { DEM1_DEFAULTS, DEM2_DEFAULTS, DEM3_DEFAULTS } from '../lib/remotion/recipe-cards-demo.js'
import { ANA1_DEFAULTS } from '../lib/remotion/recipe-cards-analogy.js'

const NEW_CARDS = ['DEM1', 'DEM2', 'DEM3', 'ANA1']

const makeCtx = (patch = {}) => ({
  segmentId: 's1',
  label: '演示',
  copy: '一句 caption',
  startFrame: 0,
  durationInFrames: 180,
  index: 0,
  sectionCount: 1,
  assetSrc: () => undefined,
  accentColor: '#4f9cf9',
  fps: 30,
  ...patch,
})

const generate = (id, data, patch = {}) => getCard(id).generate(makeCtx({ ...(data === undefined ? {} : { data }), ...patch }))

const flatten = (list) => list.flatMap((track) => (Array.isArray(track.children) ? [track, ...flatten(track.children)] : [track]))

/** 产物里所有 `animate` 段（含 cycle 模板）。 */
const segmentsOf = (tracks) => flatten(tracks).flatMap((track) => (Array.isArray(track.animate) ? track.animate : []))

test('四张卡已注册，dataKeys 非空，变体 overrides 键 ⊆ dataKeys', () => {
  const ids = registeredCardIds()
  for (const id of NEW_CARDS) {
    assert.ok(ids.includes(id), `${id} 未注册`)
    const card = getCard(id)
    assert.ok((card.dataKeys ?? []).length > 0, `${id} 没有 dataKeys —— 参数通道等于没有接口声明`)
    assert.deepEqual(card.assets, [], `${id} 是零素材卡，不该声明素材槽`)
    for (const variant of card.variants ?? []) {
      for (const key of Object.keys(variant.overrides)) {
        assert.ok(card.dataKeys.includes(key), `${id} 变体 ${variant.id} 的 overrides.${key} 不在 dataKeys 里`)
      }
    }
  }
})

test('确定性：同参数两次生成逐字段相等（禁随机源）', () => {
  const data = {
    panel: 'orbit',
    ratioText: 'F ∝ 堆沙量',
    accentA: '#dcb168',
    accentB: '#5fb6dc',
    left: { title: '干沙', span: 0.2, count: 90, distribution: 'scatter', motion: 'jitter' },
    right: { title: '湿沙', span: 0.34, count: 60, distribution: 'cluster', motion: 'breath' },
  }
  for (const id of NEW_CARDS) {
    const a = generate(id, id === 'ANA1' ? data : undefined)
    const b = generate(id, id === 'ANA1' ? data : undefined)
    assert.deepEqual(JSON.parse(JSON.stringify(a)), JSON.parse(JSON.stringify(b)), `${id} 两次生成不一致 —— 有随机源或时钟读取`)
  }
})

test('DEM1：path / periodSec / bodies / count 都真的驱动画面', () => {
  const line = generate('DEM1', { path: 'line' })
  const orbit = generate('DEM1', { path: 'orbit' })
  const lineBody = flatten(line).find((track) => String(track.id).endsWith('-body'))
  const orbitBody = flatten(orbit).find((track) => String(track.id).endsWith('-body1'))
  assert.ok(lineBody !== undefined && orbitBody !== undefined, 'DEM1 缺主体轨')
  assert.equal(lineBody.type, 'shape')
  assert.equal(lineBody.shape, 'rect', 'line 路径的主体应是刚体 rect')
  assert.equal(orbitBody.shape, 'circle', 'orbit 路径的主体应是绕行的 circle')
  const lineSegs = segmentsOf([lineBody])
  const orbitSegs = segmentsOf([orbitBody])
  assert.ok(orbitSegs.length >= 16, `orbit 折线采样段太少（${orbitSegs.length}）—— 阴影会读成多边形`)
  assert.ok(orbitSegs.some((seg) => seg.from?.y !== undefined), 'orbit 主体没有 y 位移 —— 只画了一条直线')
  assert.ok(!lineSegs.some((seg) => seg.from?.y !== undefined), 'line 路径的主体不该有 y 位移（往复是横向的）')

  const slow = flatten(generate('DEM1', { periodSec: 2 })).find((t) => String(t.id).endsWith('-body'))
  const fast = flatten(generate('DEM1', { periodSec: 6 })).find((t) => String(t.id).endsWith('-body'))
  assert.notEqual(slow.cycle?.periodFrames, fast.cycle?.periodFrames, 'periodSec 没进 cycle.periodFrames —— 周期参数是摆设')

  const multi = generate('DEM1', { path: 'orbit', bodies: 3 })
  const bodies = flatten(multi).filter((track) => /-body\d+$/.test(String(track.id)))
  assert.equal(bodies.length, 3, `bodies=3 只出了 ${bodies.length} 个主体`)

  const dense = flatten(generate('DEM1', { count: 240 })).find((track) => track.type === 'particleField')
  const sparse = flatten(generate('DEM1', { count: 2 })).find((track) => track.type === 'particleField')
  assert.equal(dense?.count, 240, 'count 没进 particleField.count')
  assert.equal(sparse?.count, 2, 'count 下限（2）没生效')
  assert.equal(DEM1_DEFAULTS.count, 90)
})

test('DEM2：waves 改波峰数、amp 改路径、grow 改生长时长', () => {
  const two = flatten(generate('DEM2', { waves: 2 }))
  const five = flatten(generate('DEM2', { waves: 5 }))
  const crests = (tracks) => tracks.filter((track) => /-crest\d+$/.test(String(track.id))).length
  assert.equal(crests(two), 2, 'waves=2 应出 2 个波峰标记')
  assert.equal(crests(five), 5, 'waves=5 应出 5 个波峰标记')

  const shallow = flatten(generate('DEM2', { amp: 0.05 })).find((track) => String(track.id).endsWith('-wave-a'))
  const deep = flatten(generate('DEM2', { amp: 0.28 })).find((track) => String(track.id).endsWith('-wave-a'))
  assert.notEqual(shallow?.d, deep?.d, 'amp 没进路径 d —— 振幅参数是摆设')
  assert.ok(String(shallow?.d).startsWith('M '), 'path 的 d 应是 SVG 路径')
  assert.equal(shallow?.draw?.durationInFrames, Math.round(DEM2_DEFAULTS.grow * 30), 'grow 缺省没进 draw.durationInFrames')

  const quick = flatten(generate('DEM2', { grow: 0.5 })).find((track) => String(track.id).endsWith('-wave-a'))
  const slow = flatten(generate('DEM2', { grow: 3 })).find((track) => String(track.id).endsWith('-wave-a'))
  assert.ok(quick.draw.durationInFrames < slow.draw.durationInFrames, 'grow 没改变生长时长')
})

test('DEM3：rings 改环数、distribution/motion 进粒子场', () => {
  const one = generate('DEM3', { rings: 1 })
  const three = generate('DEM3', { rings: 3 })
  const rings = (tracks) => flatten(tracks).filter((track) => /-ring\d+$/.test(String(track.id))).length
  assert.equal(rings(one), 1, 'rings=1 只该出 1 圈')
  assert.equal(rings(three), 3, 'rings=3 应出 3 圈')

  const dry = flatten(generate('DEM3', { distribution: 'scatter', motion: 'jitter', count: 120 })).find((t) => t.type === 'particleField')
  const wet = flatten(generate('DEM3', { distribution: 'cluster', motion: 'breath', count: 70 })).find((t) => t.type === 'particleField')
  assert.equal(dry?.distribution, 'scatter')
  assert.equal(dry?.motion, 'jitter')
  assert.equal(wet?.distribution, 'cluster')
  assert.equal(wet?.motion, 'breath')
  assert.notEqual(dry?.count, wet?.count, 'count 没驱动粒子数')
  assert.equal(DEM3_DEFAULTS.count, 80)
})

test('受力箭头：尖端贴主体左缘（中心语义换算）、尾部不出面板、位移随主体走', () => {
  // 65s 实证抽帧暴露的两个坑，钉成机检面：
  //   ① 箭头钉在起点 ⇒ 主体走出 span 后「悬空箭头」（旧实现只有 18% 的 nudge）；
  //   ② `box` 是**中心语义**，按左缘钳位会把尾部推出画布（实测 left=-3%）。
  const edges = (track) => ({
    left: track.box.x - track.box.w / 2,
    right: track.box.x + track.box.w / 2,
  })
  const cases = [
    { name: 'DEM1 全画布', prefix: 's1', tracks: generate('DEM1', { path: 'line', span: 0.3, arrowLen: 10 }) },
    { name: 'ANA1 左面板', prefix: 's1-L', tracks: generate('ANA1', { panel: 'orbit', left: { span: 0.2, arrowLen: 12 } }) },
    { name: 'ANA1 右面板', prefix: 's1-R', tracks: generate('ANA1', { panel: 'orbit', right: { span: 0.2, arrowLen: 9 } }) },
  ]
  for (const item of cases) {
    const flat = flatten(item.tracks)
    const body = flat.find((track) => track.id === `${item.prefix}-body`)
    const force = flat.find((track) => track.id === `${item.prefix}-force`)
    assert.ok(body !== undefined && force !== undefined, `${item.name} 缺主体或受力箭头`)
    const bodyBox = edges(body)
    const forceBox = edges(force)
    assert.ok(Math.abs(forceBox.right - bodyBox.left) < 0.05,
      `${item.name}：箭头尖端 ${forceBox.right} 没贴住主体左缘 ${bodyBox.left}（1% 画面内视为贴合）`)
    assert.ok(forceBox.left >= 0, `${item.name}：箭头尾部 ${forceBox.left} 出了画布（中心语义下按左缘算才不越界）`)

    // 位移随主体：同一份 haul 模板 ⇒ 逐段「尖端 = 主体左缘」都成立（钉在起点或
    // 加个常量偏移时，位移量仍相等，所以必须**逐段比尖端位置**才咬得住）。
    const bodySegs = segmentsOf([body])
    const forceSegs = segmentsOf([force])
    assert.equal(forceSegs.length, bodySegs.length,
      `${item.name}：箭头 ${forceSegs.length} 段 / 主体 ${bodySegs.length} 段 —— 箭头没跟主体吃同一份模板`)
    for (let index = 0; index < bodySegs.length; index += 1) {
      const tip = (forceSegs[index]?.from?.x ?? 0) + force.box.w / 2
      const bodyEdge = (bodySegs[index]?.from?.x ?? 0) - body.box.w / 2
      assert.ok(Math.abs(tip - bodyEdge) < 0.05,
        `${item.name}：第 ${index} 段尖端 ${tip.toFixed(2)} 与主体左缘 ${bodyEdge.toFixed(2)} 脱开 —— 箭头跟丢了`)
    }
  }
})

test('ANA1：双面板各一份主体轨，左/右参数互不串台', () => {
  const tracks = generate('ANA1', {
    panel: 'orbit',
    ratioText: 'F ∝ 堆沙量',
    accentA: '#dcb168',
    accentB: '#5fb6dc',
    left: { title: '干沙', span: 0.18, color: '#dcb168' },
    right: { title: '湿沙', span: 0.36, color: '#5fb6dc' },
  })
  const flat = flatten(tracks)
  const ids = flat.map((track) => String(track.id))
  for (const side of ['L', 'R']) {
    assert.ok(ids.includes(`s1-${side}-body`), `ANA1 缺 ${side} 侧主体轨 —— 双面板退化成单面板`)
    assert.ok(ids.includes(`s1-${side}-ground`), `ANA1 缺 ${side} 侧地面线`)
  }
  const leftBody = flat.find((track) => track.id === 's1-L-body')
  const rightBody = flat.find((track) => track.id === 's1-R-body')
  const spread = (track) => {
    const segs = segmentsOf([track])
    const first = segs[0]?.from?.x ?? 0
    const last = segs[segs.length - 1]?.to?.x ?? 0
    return Math.abs(last - first)
  }
  assert.ok(spread(rightBody) > spread(leftBody) + 1, '左右面板的 span 不同，位移幅度必须不同 —— 面板参数串台了')

  const swatchA = flat.find((track) => track.id === 's1-swatch-a')
  const swatchB = flat.find((track) => track.id === 's1-swatch-b')
  assert.equal(swatchA?.color, '#dcb168', 'accentA 没落到左侧色标')
  assert.equal(swatchB?.color, '#5fb6dc', 'accentB 没落到右侧色标')

  const ratio = flat.find((track) => track.id === 's1-ratio')
  assert.equal(ratio?.text, 'F ∝ 堆沙量', 'ratioText 没出中轴关系式')
  const noRatio = flatten(generate('ANA1', { panel: 'orbit' }))
  assert.ok(noRatio.every((track) => !String(track.id).endsWith('-ratio')), 'ratioText 为空时不该出关系式轨（应降级）')
  assert.equal(ANA1_DEFAULTS.axisFlow, 0.5)
})

test('ANA1：panel 切换换原语（orbit / wave / pulse 三态），且非法值明确拒收', () => {
  const orbit = flatten(generate('ANA1', { panel: 'orbit' })).find((t) => t.id === 's1-L-body')
  const wave = flatten(generate('ANA1', { panel: 'wave' }))
  const pulse = flatten(generate('ANA1', { panel: 'pulse' }))
  assert.equal(orbit?.shape, 'rect', 'orbit 面板的主体应是 rect（line 路径）')
  assert.ok(wave.some((t) => /-L-wave-a$/.test(String(t.id))), 'panel=wave 没有波形轨')
  assert.ok(pulse.some((t) => /-L-ring1$/.test(String(t.id))), 'panel=pulse 没有脉冲环')

  assert.throws(
    () => generate('ANA1', { panel: 'no-such-panel' }),
    /data\.panel 只能是/,
    '非法 panel 必须给出可读拒收（而不是静默回落某个原语）',
  )
})

test('箭头虚线不再被误报：polygon 族吃 dash（CV-497 K1 的告警文案清账）', () => {
  const tracks = generate('DEM1', { path: 'line', arrowLen: 10 })
  const arrow = flatten(tracks).find((track) => track.shape === 'arrow')
  assert.ok(arrow !== undefined, 'DEM1 没出受力箭头')
  assert.deepEqual(arrow.dash, [3, 2], '箭头应声明虚线（K1：polygon 族支持 dash/dashFlow）')
  const manifest = { id: 'p', meta: { title: 'p', width: 1920, height: 1080, fps: 30, durationInFrames: 180 }, tracks }
  const result = validateManifest(manifest)
  assert.equal(result.ok, true, `产物过不了 validateManifest：${result.errors.slice(0, 3).join('；')}`)
  const stale = result.warnings.filter((line) => /dash 只在/.test(line))
  assert.deepEqual(stale, [], `仍在报「dash 只在 rect/circle/line 生效」的陈旧告警：${stale.join('；')}`)
})

test('嵌套 data 通道：spec 校验收嵌套、拒超深/超大', () => {
  const base = (data) => ({
    meta: { title: 'p', fps: 30 },
    sections: [{ id: 's1', label: '甲', card: 'ANA1', copy: '一句', durationSec: 10, data }],
  })
  const ok = validateContentSpec(base({
    panel: 'orbit',
    left: { title: 'A', keys: [[0, 0], [0.5, 0.4], [1, 1]] },
    right: { title: 'B', keys: [[0, 0], [1, 1]] },
  }))
  assert.equal(ok.ok, true, `合法嵌套 data 被拒收：${ok.errors.join('；')}`)

  const tooDeep = validateContentSpec(base({ a: { b: { c: { d: { e: 1 } } } } }))
  assert.ok(tooDeep.errors.some((line) => line.includes('嵌套超过')), '超深嵌套没被拒收')

  const tooMany = validateContentSpec(base({ list: Array.from({ length: 65 }, (_, i) => i) }))
  assert.ok(tooMany.errors.some((line) => line.includes('数组最多')), '超长数组没被拒收')
})

test('配方 demo-explainer：六段骨架 + 65s 段表时间轴自洽 + 段 data 进卡', () => {
  const recipe = RECIPES['demo-explainer']
  assert.ok(recipe !== undefined, 'demo-explainer 未注册')
  assert.equal(recipe.segments.length, 6, '应是 6 段骨架')
  assert.deepEqual(recipe.segments.map((segment) => segment.id), ['hook', 'subject', 'demo', 'analogy', 'anchor', 'outro'])
  assert.deepEqual(recipe.assets, [], '演示类配方应零素材')
  for (const segment of recipe.segments) {
    const id = segment.card.trim().split(/\s+/)[0]
    assert.ok(getCard(id) !== undefined, `段 ${segment.id} 的卡 ${segment.card} 不在册`)
  }

  // 65s 段表（hook5 / subject12 / demo15 / analogy15 / anchor10 / outro8）：权重即秒数。
  const sled = {
    ...recipe,
    segments: recipe.segments.map((segment, index) => ({ ...segment, weight: [5, 12, 15, 15, 10, 8][index] })),
  }
  const plan = planRecipe({ recipe: sled, totalFrames: 65 * 30, fps: 30 })
  const spans = plan.timeline.map((entry) => entry.durationInFrames)
  assert.deepEqual(spans, [150, 360, 450, 450, 300, 240], `65s 段表时间轴不对：${spans.join('/')}`)
  assert.equal(spans.reduce((sum, span) => sum + span, 0), 65 * 30, '段长之和必须等于总帧数')

  // 段 data 真的进到卡：subject 段 DEM1 的 cycle.periodFrames = periodSec 4 × 30。
  const subjectBody = plan.tracks.find((track) => track.id === 'subject-body1' || track.id === 'subject-body')
  assert.equal(subjectBody?.cycle?.periodFrames, 120, '配方段 data.periodSec 没进 DEM1 的 cycle')
  // 配方骨架的 ratioText 是空的（关系式属题材内容，配方不该编）⇒ ANA1 降级出双面板 + 竖轴，
  // 不出药丸 —— 骨架必须能直接渲染，不是「先报个 CS-DEV-ERR 让用户去填」。
  const analogyPanels = plan.tracks.filter((track) => /^analogy-[LR]-(ground|body)$/.test(String(track.id)))
  assert.equal(analogyPanels.length, 4, `配方骨架里 ANA1 应出左右双面板（4 条主体/地面轨），实到 ${analogyPanels.length}`)
  assert.ok(plan.tracks.every((track) => !String(track.id).endsWith('analogy-ratio')), 'ratioText 为空时不该出关系式轨')

  const manifest = {
    id: 'p',
    meta: { title: 'p', width: 1920, height: 1080, fps: 30, durationInFrames: 65 * 30 },
    tracks: plan.tracks,
  }
  const result = validateManifest(manifest)
  assert.equal(result.ok, true, `配方骨架过不了 validateManifest：${result.errors.slice(0, 3).join('；')}`)
})
