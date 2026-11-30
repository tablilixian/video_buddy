/**
 * CV-495 守卫：**dotWave 聚合原语 + FX6 径向波点亮阵**（上游 radial-wave 进仓形态）。
 *
 * 断言面（对齐 RQ-22 聚合原语先例与复刻实验口径）：
 * 1. **manifest 校验**：dotWave 轨过 validateManifest 零错；阵列超上限 / 参数越域 ⇒ 红；
 *    **关断哨兵合法**（secondWaveStart/hotThreshold >1 = 结构关断，single-wave 用）。
 * 2. **波数学**（dot-wave-math 纯函数）：t=0 全暗；波前扫过后点常亮；中心点先于外圈点
 *    点亮（错峰方向）；关断哨兵下 pulse2 恒 0 / hot 恒 false。
 * 3. **FX6 卡**：产物 = 底轨 + **恰好 1 条 dotWave 轨**（一轨顶 153 点 —— 禁手搓 307 轨
 *    铁律的机器化）；data 通道改参 ⇒ dotWave 轨参数跟着变（反向变异）；variant
 *    （single-wave）把哨兵编译进产物；duration 建议区间 [3.3, 4.7]s 与上游 114f@30
 *    对齐（3.8s 落区间内）。
 * 4. **结构自检**：无文字轨（text-fit-audit 零涉及）、无素材字段（asset-check 零涉及）。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { getCard, registeredCardIds } from '../lib/remotion/recipe-cards-all.js'
import { validateManifest } from '../lib/remotion/manifest.js'
import { DOT_WAVE_DEFAULTS, dotWaveDistances, dotWaveDotState } from '../lib/remotion/dot-wave-math.js'
import { CARD_PARAM_DOCS } from '../lib/remotion/card-param-docs.js'

const fx6 = getCard('FX6')
assert.ok(fx6 !== undefined, 'FX6 未注册')

/** 跑一遍 manifest 校验的薄包装。 */
const check = (tracks) => {
  const manifest = {
    id: 'm', title: 'dot wave gate',
    meta: { title: 'dot wave gate', width: 1920, height: 1080, fps: 30, durationInFrames: 114 },
    tracks,
  }
  return validateManifest(manifest)
}

const fx6Tracks = (data) => {
  const generated = fx6.generate({
    segmentId: 'dw', label: '径向波', copy: '',
    startFrame: 0, durationInFrames: 114, index: 0, sectionCount: 1,
    assetSrc: () => undefined, accentColor: '#4f9cf9', data, fps: 30,
  })
  return generated
}

test('FX6 产物 = 底轨 + 恰好 1 条 dotWave 轨（153 点聚合，不是 307 轨手搓）', () => {
  const tracks = fx6Tracks()
  const waveTracks = tracks.filter((track) => track.type === 'dotWave')
  assert.equal(tracks.length, 2, `FX6 应恰好 2 轨（底 + 波），实际 ${String(tracks.length)}`)
  assert.equal(waveTracks.length, 1, 'dotWave 轨必须恰好 1 条（聚合原语铁律）')
  const wave = waveTracks[0] ?? {}
  assert.equal(wave.cols, 17)
  assert.equal(wave.rows, 9)
  assert.ok(wave.durationInFrames === 114, '波轨铺满段窗')
  // 过 validateManifest 零错（新原语必须自洽过闸）。
  const validation = check(tracks)
  assert.equal(validation.ok, true, `FX6 产物过不了 manifest 校验：${validation.errors.join('；')}`)
})

test('manifest 校验：阵列超上限 / 参数越域 ⇒ 红（反向变异）', () => {
  const over = check([{ id: 'w', type: 'dotWave', cols: 40, rows: 24, box: { x: 50, y: 50, w: 90, h: 80 }, startFrame: 0, durationInFrames: 60 }])
  assert.equal(over.ok, true, '40×24=960 点恰在上限内，不应红')
  const overMax = check([{ id: 'w', type: 'dotWave', cols: 41, rows: 24, box: { x: 50, y: 50, w: 90, h: 80 }, startFrame: 0, durationInFrames: 60 }])
  assert.equal(overMax.ok, false, 'cols 41 必须红')
  const badParam = check([{ id: 'w', type: 'dotWave', cols: 17, rows: 9, travel: 0.01, box: { x: 50, y: 50, w: 90, h: 80 }, startFrame: 0, durationInFrames: 60 }])
  assert.equal(badParam.ok, false, 'travel 0.01 越下界必须红')
})

test('关断哨兵合法：secondWaveStart/hotThreshold >1 过校验（single-wave 用）', () => {
  const shutdown = check([{ id: 'w', type: 'dotWave', cols: 17, rows: 9, secondWaveStart: 2, hotThreshold: 2, box: { x: 50, y: 50, w: 90, h: 80 }, startFrame: 0, durationInFrames: 60 }])
  assert.equal(shutdown.ok, true, `关断哨兵应合法：${shutdown.errors.join('；')}`)
  // 数学上：secondWaveStart >1 ⇒ 任何 t ∈ [0,1] 的第二道波窗口未开 ⇒ pulse2 = 0、hot 恒 false；
  // 第一道波照常（中心点 t=1 已扫完，scale = 1 常亮）。
  const state = dotWaveDotState(1, 0, { ...DOT_WAVE_DEFAULTS, secondWaveStart: 2 })
  assert.equal(state.scale, 1, '第一道波扫完常亮（关断只关第二道波）')
  assert.equal(state.alpha, 0.75)
  assert.equal(state.hot, false)
  // 对照：哨兵关断时 pulse2 恒 0 —— scale 全程无脉冲叠加项（1 时点对比 hotThreshold 开启态）。
  const withPulse = dotWaveDotState(0.85, 0.5, { ...DOT_WAVE_DEFAULTS })
  assert.ok(withPulse.hot === true || withPulse.scale > 1, '缺省参数下第二道波应有脉冲活动（对照断言）')
})

test('波数学：t=0 全暗；波扫过常亮；中心先于外圈（错峰方向）', () => {
  const p = { ...DOT_WAVE_DEFAULTS }
  const atT0 = dotWaveDotState(0, 0.5, p)
  assert.equal(atT0.scale, 0, 't=0 未扫到的点应暗（scale 0）')
  // 17×9 的几何中心是 (c=8, r=4)：index = r*cols + c = 76。
  const center = dotWaveDistances(17, 9)[4 * 17 + 8] ?? 0
  assert.equal(center, 0, '中心点距离应为 0')
  const centerMid = dotWaveDotState(0.09, 0, p)
  const outerMid = dotWaveDotState(0.09, 1, p)
  assert.ok(centerMid.scale > outerMid.scale, '同刻中心点应比外圈点亮得早（波从中心扩散）')
  const done = dotWaveDotState(0.6, 0.5, p)
  assert.equal(done.scale, 1, '第一道波扫过后该点应常亮（scale 1）')
  assert.ok(done.alpha > 0.5, '常亮点透明度应明显高于底噪 0.25')
})

test('FX6 data 通道：改参 ⇒ dotWave 轨参数跟着变（反向变异）', () => {
  const baseline = fx6Tracks()[1] ?? {}
  const changed = fx6Tracks({ waveSpeed: 0.5, travel: 0.26, cols: 24 })[1] ?? {}
  assert.notEqual(baseline.waveSpeed, changed.waveSpeed, 'waveSpeed 没驱动产物 —— 参数通道退化')
  assert.equal(changed.cols, 24)
  assert.equal(changed.travel, 0.26)
})

test('FX6 variant：single-wave 把关断哨兵编译进产物', async () => {
  const spec = {
    meta: { title: 'fx6 variant', fps: 30 },
    sections: [{ id: 's1', label: '波', card: 'FX6', copy: '系统上电', durationSec: 3.8, variant: 'single-wave' }],
  }
  // 走完整编译链（validateContentSpec → planFromSpec），确认 variant 真的落轨。
  const { validateContentSpec, planFromSpec } = await import('../lib/remotion/content-spec.js')
  const checkResult = validateContentSpec(spec)
  assert.equal(checkResult.ok, true, `single-wave spec 应过校验：${checkResult.errors.join('；')}`)
  const plan = planFromSpec(spec, 114)
  const wave = plan.tracks.find((track) => track.id === 's1-wave')
  assert.ok(wave !== undefined, '编译产物里没有 dotWave 轨')
  assert.equal(wave.secondWaveStart, 2, 'single-wave 的关断哨兵没编译进 dotWave 轨')
  assert.equal(wave.hotThreshold, 2)
})

test('FX6 元数据与参数表：duration 区间含上游 3.8s；paramDocs 键 ⊆ dataKeys；同源默认', () => {
  assert.ok(fx6.duration.min <= 3.8 && fx6.duration.max >= 3.8, '上游 114f@30 = 3.8s 应落在建议区间')
  assert.deepEqual(fx6.intent.tags, ['开场', '群体', '图形', '系统上电', '数据网格'])
  const docs = CARD_PARAM_DOCS.FX6 ?? []
  assert.ok(docs.length >= 7, 'FX6 参数表不应缺行')
  for (const doc of docs) {
    assert.ok((fx6.dataKeys ?? []).includes(doc.key), `参数表键 ${doc.key} 不在 dataKeys`)
  }
})

test('FX6 已进目录与检索：registeredCardIds 含 FX6；全卡 65 张', () => {
  assert.ok(registeredCardIds().includes('FX6'))
  // 61（FX6 落地时）→ 65（CV-498 四张：DEM1/2/3 + ANA1）。
  assert.equal(registeredCardIds().length, 65)
})
