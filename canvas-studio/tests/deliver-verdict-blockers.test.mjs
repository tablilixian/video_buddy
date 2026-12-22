/**
 * CV-500 批 D1（2026-12-03）· **时长断言进 blockers**（交付闸不再 fail-open）
 * + 2026-12-22 分级（非 strict 偏差 ≤30% 降级为 ℹ 提示、不阻断交付）。
 *
 * 真机 session-9fdc64e6 的 card.json 白纸黑字：`durationCheck.durationMismatch: true`、
 * `deltaSec: -44`，而 `verdict.deliverable: true`、`deliver/final.mp4` 已被 16s 覆盖 ——
 * 判据只进 warnings 就等于没有判据。这组钉四件事：
 *   ① 时长失配（偏差 >30%）⇒ `deliverable:false` + final.mp4 **不写**（片子仍在 assets/）；
 *   ② 回执用 ❌ 且说清「未覆盖」，并给出两条可执行的再交付路径；
 *   ③ **未决项为空仍是软提醒**（不进 blockers）—— 原因见下方注释，这是本批唯一的
 *      刻意偏离方案文档处；
 *   ④ 2026-12-22 口径：默认（`meta.strictDuration !== true`）偏差 ≤30% ⇒ 降级为 `ℹ` 提示、
 *      不进 blockers、成片照常交付；仅 `strictDuration:true` 或偏差 >30% 才阻断。
 *
 * 反向变异靶：① 把 `if (durationMismatch)` 那段 blocker 删掉 ⇒ ①② 红；
 * ② 把 `shouldDowngradeDurationMismatch` 的 strictDuration 分支删掉 / 把 30% 带宽改宽 ⇒ 分级用例红。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'

const LIB = join(dirname(fileURLToPath(import.meta.url)), '../lib')
const { deliveryReceiptLines, writeDeliverable } = await import(join(LIB, 'deliverable.js'))

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'd1-blockers-'))
  writeFileSync(join(dir, 'source.mp4'), 'fake-mp4-bytes', 'utf8')
  return dir
}

const baseInput = (dir, overrides = {}) => ({
  projectDir: dir,
  sourceFile: join(dir, 'source.mp4'),
  url: '/canvas-studio/assets/p/x.mp4',
  assetFile: 'x.mp4',
  nodeId: 'node-1',
  durationSec: 60.0,
  width: 1920,
  height: 1080,
  fps: 30,
  quality: 'standard',
  manifestHash: createHash('sha256').update('{}').digest('hex').slice(0, 16),
  anchorVersion: 3,
  targetDurationSec: 60,
  openIssues: '音色未锁',
  now: 1796000000000,
  ...overrides,
})

test('D1 ①：16s 单镜 vs 60s 目标 ⇒ 拒收，final.mp4 不写（上一版不被换掉）', () => {
  const dir = fixture()
  const result = writeDeliverable(baseInput(dir, { durationSec: 16.02 }))
  assert.equal(result.durationMismatch, true)
  assert.equal(result.rejected, true)
  assert.equal(existsSync(join(dir, 'deliver', 'final.mp4')), false, '差 44s 的东西不许覆盖成片')
  const card = JSON.parse(readFileSync(result.cardPath, 'utf8'))
  assert.equal(card.verdict.deliverable, false)
  assert.ok(card.verdict.blockers.some((line) => line.includes('时长')), '拒绝理由必须落盘')
  assert.equal(card.durationCheck.deltaSec, -44)
})

test('D1 ②：回执用 ❌ 且给两条再交付路径（补段 / 改目标时长）', () => {
  const dir = fixture()
  const lines = deliveryReceiptLines(writeDeliverable(baseInput(dir, { durationSec: 16.02 })))
  assert.ok(lines.some((line) => line.startsWith('❌ 权威交付被拒')), `首行必须是拒收：${lines.join(' / ')}`)
  const durationLine = lines.find((line) => line.includes('时长断言'))
  assert.ok(durationLine !== undefined && durationLine.startsWith('❌'), `时长行必须是 ❌：${String(durationLine)}`)
  assert.match(String(durationLine), /未覆盖/u)
  assert.ok(lines.some((line) => line.includes('补进')), '要给出「补段」路径')
})

test('D1 ②b：容忍带内（60.5 vs 60）照常交付 —— 闸不能把正常片子挡在门外', () => {
  const dir = fixture()
  const result = writeDeliverable(baseInput(dir, { durationSec: 60.5 }))
  assert.equal(result.durationMismatch, false)
  assert.equal(result.rejected, false)
  assert.equal(existsSync(join(dir, 'deliver', 'final.mp4')), true)
})

test('CV-527 + 2026-12-22：容忍 = max(±2s, 目标 10%)；非 strict ≤30% 降级为 ℹ 不阻断，strict 或 >30% 才拒', () => {
  const passDir = fixture()
  const pass = writeDeliverable(baseInput(passDir, { durationSec: 31.9, targetDurationSec: 30 }))
  assert.equal(pass.durationMismatch, false, '31.9 vs 30 偏差 1.9s ≤ 3s，应照常交付')
  assert.equal(pass.rejected, false)
  assert.equal(existsSync(join(passDir, 'deliver', 'final.mp4')), true)
  const card = JSON.parse(readFileSync(pass.cardPath, 'utf8'))
  assert.equal(card.durationCheck.toleranceSec, 3, '卡上落的是实际生效容忍值')
  assert.equal(card.durationCheck.downgraded, false)
  assert.equal(card.durationCheck.strictDuration, false)

  // 34 vs 30：偏差 4s（13.3%）> 容忍 3s 但 ≤30% ⇒ 默认口径只给 ℹ 提示，成片照常交付
  const noteDir = fixture()
  const note = writeDeliverable(baseInput(noteDir, { durationSec: 34, targetDurationSec: 30 }))
  assert.equal(note.durationMismatch, true)
  assert.equal(note.durationDowngraded, true)
  assert.equal(note.rejected, false, '非 strict 且 ≤30% 不得阻断交付')
  assert.equal(existsSync(join(noteDir, 'deliver', 'final.mp4')), true, '降级后成片要照常覆盖 final.mp4')
  assert.deepEqual(note.blockers, [])
  assert.ok(note.durationNotes.some((line) => line.includes('偏差 13%') && line.includes('≤ 30%')), note.durationNotes.join(' / '))
  const noteCard = JSON.parse(readFileSync(note.cardPath, 'utf8'))
  assert.equal(noteCard.verdict.deliverable, true)
  assert.equal(noteCard.verdict.blockers.length, 0)
  assert.equal(noteCard.durationCheck.durationMismatch, true, 'durationMismatch 字段照旧写卡')
  assert.equal(noteCard.durationCheck.downgraded, true)
  const noteLines = deliveryReceiptLines(note)
  assert.ok(noteLines.some((line) => line.startsWith('ℹ 时长提示')), noteLines.join(' / '))
  assert.equal(noteLines.some((line) => line.startsWith('❌')), false, '降级后不得再出 ❌')
  assert.ok(noteLines.every((line) => !/提速|删到约|改目标时长|重配/u.test(line)), `提示不许诱导重试：${noteLines.join(' / ')}`)

  // 严格时长口径（meta.strictDuration:true）：34 vs 30 仍拒
  const strictDir = fixture()
  const strict = writeDeliverable(baseInput(strictDir, { durationSec: 34, targetDurationSec: 30, strictDuration: true }))
  assert.equal(strict.durationMismatch, true)
  assert.equal(strict.durationDowngraded, false)
  assert.equal(strict.rejected, true, 'strictDuration 下 ≤30% 仍阻断')
  assert.equal(existsSync(join(strictDir, 'deliver', 'final.mp4')), false)
  assert.ok(strict.blockers.some((line) => line.includes('strictDuration')), strict.blockers.join(' / '))
  const strictLines = deliveryReceiptLines(strict)
  assert.ok(strictLines.some((line) => line.startsWith('❌ 时长断言')), strictLines.join(' / '))
  assert.equal(strictLines.some((line) => line.startsWith('ℹ 时长提示')), false)

  // 非 strict 但偏差 >30%：40 vs 30 = 33.3% ⇒ 仍拒
  const overDir = fixture()
  const over = writeDeliverable(baseInput(overDir, { durationSec: 40, targetDurationSec: 30 }))
  assert.equal(over.durationMismatch, true)
  assert.equal(over.durationDowngraded, false)
  assert.equal(over.rejected, true, '偏差 >30% 即使非 strict 仍要拦')
  assert.equal(existsSync(join(overDir, 'deliver', 'final.mp4')), false)
  assert.ok(over.blockers.some((line) => line.includes('超过 30%')), over.blockers.join(' / '))
})

test('2026-12-22 边界：偏差恰好 30% 降级为 ℹ，超过 30% 进 blockers', () => {
  const atEdge = writeDeliverable(baseInput(fixture(), { durationSec: 39, targetDurationSec: 30 }))
  assert.equal(atEdge.durationMismatch, true)
  assert.equal(atEdge.durationDowngraded, true, '9/30 = 30% ≤ 30% ⇒ 降级')
  assert.equal(atEdge.rejected, false)

  const pastEdge = writeDeliverable(baseInput(fixture(), { durationSec: 39.1, targetDurationSec: 30 }))
  assert.equal(pastEdge.durationMismatch, true)
  assert.equal(pastEdge.durationDowngraded, false, '9.1/30 = 30.3% > 30% ⇒ 不降级')
  assert.equal(pastEdge.rejected, true)
})

test('2026-12-22 接线守卫：三个交付调用点都把 strictDuration 交给 writeDeliverable（compose / render / web-native）', () => {
  const host = readFileSync(new URL('../src/host-tools.ts', import.meta.url), 'utf8')
  assert.match(host, /strictDuration:\s*await resolveDeliveryStrictDuration\(registry,\s*projectId\)/u, 'compose_video 必须读故事板 strictDuration')
  assert.match(host, /const strictDuration = await resolveDeliveryStrictDuration\(registry,\s*projectId\)/u, 'render_composition 必须读故事板 strictDuration')
  assert.match(host, /\n\s+strictDuration,\n/u, 'render_composition 的 writeDeliverable 必须传 strictDuration')
  const compose = readFileSync(new URL('../src/compose-delivery.ts', import.meta.url), 'utf8')
  assert.match(compose, /strictDuration:\s*input\.strictDuration === true/u, 'deliverComposedVideo 必须透传 strictDuration')
  const webDelivery = readFileSync(new URL('../src/web-native-delivery.ts', import.meta.url), 'utf8')
  assert.match(webDelivery, /strictDuration:\s*input\.strictDuration === true/u, 'deliverWebNativeFilm 必须透传 strictDuration')
  const target = readFileSync(new URL('../src/delivery-target.ts', import.meta.url), 'utf8')
  assert.match(target, /export async function resolveDeliveryStrictDuration/u, 'delivery-target 必须提供 strictDuration 读取')
})

test('D1 ③：未决项为空**不**进 blockers（软提醒 + 卡上 flag 保留）', () => {
  // 偏离方案文档的理由：`openIssues` 来自 PROGRESS 的「已知未决」，占位符
  // 「- （无记录）」在 render-anchor 被归一成 null ⇒ 每个干净项目首次交付都会被拒。
  // 而且它判的是「文档写没写」，与片子对不对无关 —— 拿它挡住 final.mp4 是罚错了对象
  // （D4 的「已渲好的片子不陪葬」）。倒逼点应在 PROGRESS 写作侧，不在交付闸。
  const dir = fixture()
  const result = writeDeliverable(baseInput(dir, { openIssues: null }))
  assert.equal(result.deliveredWithGaps, true)
  assert.equal(result.rejected, false, '不能因为没写未决项就不给出片')
  assert.equal(existsSync(join(dir, 'deliver', 'final.mp4')), true)
  const card = JSON.parse(readFileSync(result.cardPath, 'utf8'))
  assert.equal(card.pending.deliveredWithGaps, true, '卡上必须留痕')
  assert.equal(card.verdict.deliverable, true)
  assert.ok(deliveryReceiptLines(result).some((line) => line.includes('未决项为空')), '回执仍要提醒')
})
