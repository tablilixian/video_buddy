/**
 * 载入分镜时的**跨通道迁移**守卫（D4）：旧 `cameraPrefix` 必须搬进 `look.rig`。
 *
 * 这条守的是一个「静默丢失」：用户在无 brief 状态用底栏面板设过摄像机，点「从分镜载入」
 * 之后 —— 前缀还在库里、但发送侧 `retirePrefixes` 让它退场、底栏整块又被
 * `brief !== null` 摘掉、`look.rig` 是空的。界面上没有任何入口能把值改回来。
 * 值不是被清空，是**蒸发**。这种缺口只能靠行为断言盯住（单看 UI 一切正常）。
 *
 * 反向变异锚：删掉 `mergeLoadedLook` 里的迁移分支 → 「载入后 rig = 前缀解析」必红。
 *
 * 运行：corepack yarn build && corepack yarn test:smoke
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { mergeLoadedLook } from '../lib/native-brief.js'

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8')

test('mergeLoadedLook：rig 为空时把 cameraPrefix 解析迁进 look.rig', () => {
  const look = mergeLoadedLook(undefined, { cameraPrefix: '潘那维申 DXL2 · 阿莱大师定焦 · 24mm · f/4' })
  assert.deepEqual(look.rig, {
    body: '潘那维申 DXL2',
    lens: '阿莱大师定焦',
    focal: '24mm',
    aperture: 'f/4',
  }, '载入必须搬过去 —— 否则值在库里、发送不生效、界面无入口')
  // 清单外的值（手输的机型 / T-stop）同样原样迁，不许被规范成候选。
  const custom = mergeLoadedLook(undefined, { cameraPrefix: 'ARRI Alexa 35 · 库克 S4 · 40mm · T2.0' })
  assert.equal(custom.rig?.body, 'ARRI Alexa 35', '清单外机身原样迁移')
  assert.equal(custom.rig?.aperture, 'T2.0', '清单外光圈原样迁移（T-stop 不许被改写成 f 值）')
})

test('mergeLoadedLook：rig 已有值时不覆盖（手填的比旧前缀可信）', () => {
  const look = mergeLoadedLook(
    { rig: { focal: '85mm' }, styleId: 'noir' },
    { cameraPrefix: '潘那维申 DXL2 · 阿莱大师定焦 · 24mm · f/4' },
  )
  assert.deepEqual(look.rig, { focal: '85mm' }, '已有 rig 必须原样保留')
  assert.equal(look.styleId, 'noir', '其它 look 选项不许被这次合并碰掉')
})

test('mergeLoadedLook：没有前缀 / 空前缀时不凭空造 rig', () => {
  assert.equal(mergeLoadedLook(undefined, {}).rig, undefined, '无 cameraPrefix → 仍然没有 rig')
  assert.equal(mergeLoadedLook(undefined, { cameraPrefix: '   ' }).rig, undefined, '空白前缀 → 不算值')
  assert.equal(mergeLoadedLook(undefined, null).rig, undefined, '参数读不出来也要安全')
  const kept = mergeLoadedLook({ moves: ['dolly-in'], pace: 'slow' }, { cameraPrefix: '' })
  assert.deepEqual(kept, { moves: ['dolly-in'], pace: 'slow' }, '没有前缀时其它选项必须逐字保留')
})

test('mergeLoadedLook 接线：loadBriefFromShot 走它（不是 `look: {}` 硬覆盖）', async () => {
  const card = await read('src/client/canvas/NodeInputCard.tsx')
  assert.match(card, /look: mergeLoadedLook\(brief\?\.look, parseGenerationParams\(rawRef\.current\)\)/,
    '载入分镜必须走 mergeLoadedLook（改造前是 `look: brief?.look ?? {}`，前缀就此蒸发）')
})
