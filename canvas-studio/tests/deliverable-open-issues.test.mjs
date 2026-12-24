/**
 * S1（2026-11-28 超级月亮会话）交付卡未决项闸。
 *
 * 现场：探针额度用尽、编排体检 8 条未修、收尾话术是「请你逐镜查看告诉我要改哪」，
 * 但 PROGRESS「已知未决」是占位符「- （无记录）」⇒ 卡片 deliveredWithGaps:false、
 * verdict.deliverable:true —— 假绿（用户以为验收通过）。
 *
 * 分工：占位符归一在 render-anchor.readProgressSections（**唯一判定点**，见
 * tests/render-anchor.test.mjs）；本文件钉住交付卡侧的两条口径：
 *  ① openIssues 缺省 / 空白（真没填）⇒ deliveredWithGaps:true + 卡内「（未填）」+ 回执硬提醒；
 *  ② openIssues 非空（**含历史数据里的占位符字符串**）⇒ 原样入卡——deliverable 不替上游
 *     做二次字符串判断，两处判同一件事迟早漂移（param-guard.ts:25 的教训）。
 *
 * 反向变异靶：把 ① 的判据改成只认 `=== null`（丢 trim 分支）⇒ 用例 ①b 红。
 * 直连 Host tsc 编译产物 `lib/*.js`；全量走 `yarn test:smoke`。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { deliveryReceiptLines, writeDeliverable } from '../lib/deliverable.js'
import {
  NO_OPEN_ISSUES_PLACEHOLDER,
  appendDeliveryOpenIssues,
  mergeOpenIssuesSection,
  planDeliveryGaps,
  pruneResolvedDeliveryBlockers,
  readDeliveryOpenIssues,
  renderProgressMarkdown,
} from '../lib/render-anchor.js'

function cleanup(dir) {
  try {
    rmSync(dir, { recursive: true, force: true })
  } catch {
    // 受管环境下 unlink 可能被拒，留给操作系统 tmp 清理。
  }
}

function fixtureDir() {
  const dir = mkdtempSync(join(tmpdir(), 's1-open-issues-'))
  writeFileSync(join(dir, 'source.mp4'), 'fake-mp4-bytes', 'utf8')
  return dir
}

function baseInput(dir, overrides = {}) {
  return {
    projectDir: dir,
    sourceFile: join(dir, 'source.mp4'),
    url: '/canvas-studio/assets/p/x.mp4',
    assetFile: 'x.mp4',
    nodeId: 'node-1',
    durationSec: 30,
    width: 1920,
    height: 1080,
    fps: 30,
    quality: 'standard',
    manifestHash: createHash('sha256').update('{}').digest('hex').slice(0, 16),
    anchorVersion: 3,
    targetDurationSec: 30,
    now: 1795783624724,
    ...overrides,
  }
}

test('S1 ①：未填未决（契约形态 = null，host 侧传 `openIssues ?? null`）⇒ deliveredWithGaps:true + 卡内「（未填）」+ 回执硬提醒', () => {
  const dir = fixtureDir()
  try {
    const result = writeDeliverable(baseInput(dir, { openIssues: null }))
    assert.equal(result.written, true)
    assert.equal(result.deliveredWithGaps, true)
    const card = JSON.parse(readFileSync(join(dir, 'deliver', 'card.json'), 'utf8'))
    assert.equal(card.pending.deliveredWithGaps, true)
    assert.equal(card.pending.openIssues, '（未填）')
    const lines = deliveryReceiptLines(result).join('\n')
    assert.match(lines, /未决项为空/, '空未决必须在回执里硬提醒——下一会话的续接靠它')
  } finally {
    cleanup(dir)
  }
})

test('S1 ②：非空未决原样入卡（含历史占位符字符串——归一是上游唯一判定点的职责）', () => {
  const dir = fixtureDir()
  try {
    const result = writeDeliverable(baseInput(dir, { openIssues: '- （无记录）' }))
    assert.equal(result.deliveredWithGaps, false)
    const card = JSON.parse(readFileSync(join(dir, 'deliver', 'card.json'), 'utf8'))
    assert.equal(card.pending.openIssues, '- （无记录）')
    assert.equal(card.pending.deliveredWithGaps, false)
  } finally {
    cleanup(dir)
  }
})

test('S4：baselineTargetDurationSec 进卡（缺省不出现——不假装有基准）', () => {
  const dir = fixtureDir()
  try {
    const withBaseline = writeDeliverable(baseInput(dir, { baselineTargetDurationSec: 68 }))
    assert.equal(JSON.parse(readFileSync(join(dir, 'deliver', 'card.json'), 'utf8')).durationCheck.baselineTargetDurationSec, 68)
    const without = writeDeliverable(baseInput(dir, { openIssues: null }))
    assert.equal(
      JSON.parse(readFileSync(join(dir, 'deliver', 'card.json'), 'utf8')).durationCheck.baselineTargetDurationSec,
      undefined,
      '老项目无基准 ⇒ 字段缺席（不写 null 假装测过）',
    )
    void withBaseline; void without
  } finally {
    cleanup(dir)
  }
})

test('S10：权威交付被拒回执必须给出再交付路径（会话现场 agent 靠猜成功）', () => {
  const dir = fixtureDir()
  try {
    // 真峰超 -1.5 dBTP ⇒ 响度硬闸拒收（与会话 L626 同款：真峰 -0.8 dBTP）
    const result = writeDeliverable(baseInput(dir, {
      openIssues: null,
      loudness: { lufs: -16, truePeakDbtp: -0.8, hasAudio: true, expectsAudio: true },
    }))
    assert.equal(result.written, true)
    assert.equal(result.rejected, true)
    const lines = deliveryReceiptLines(result).join('\n')
    assert.match(lines, /权威交付被拒/)
    assert.match(lines, /再交付路径/, '被拒不能只说「没更新」——必须说清怎么重新交付')
    assert.match(lines, /quality standard\/high/, '路径要落到具体动作（重渲交付档）')
  } finally {
    cleanup(dir)
  }
})

test('S1 ①b：纯空白等价于未填（判据必须过 trim，只认 null 会漏）', () => {
  const dir = fixtureDir()
  try {
    const result = writeDeliverable(baseInput(dir, { openIssues: '   ' }))
    assert.equal(result.deliveredWithGaps, true)
  } finally {
    cleanup(dir)
  }
})

test('CV-500 P1-2：route 恒落卡 —— 缺省 remotion（混编/Remotion 不传 label 也要能辨路线）', () => {
  const dir = fixtureDir()
  try {
    writeDeliverable(baseInput(dir, { openIssues: null }))
    const card = JSON.parse(readFileSync(join(dir, 'deliver', 'card.json'), 'utf8'))
    assert.deepEqual(card.route, { label: 'remotion' },
      'render_composition / compose_video 都不传 routeLabel —— 共用出口必须自己补缺省，否则卡上无 route')
  } finally {
    cleanup(dir)
  }
})

test('三路线交付卡：compose_video 不再回落 remotion；timeline 按项目路线标 web-native / mixed', () => {
  const read = (name) => readFileSync(new URL(`../src/${name}`, import.meta.url), 'utf8')
  assert.match(read('compose-delivery.ts'), /routeLabel: input\.routeLabel \?\? 'canvas'/u)
  assert.match(read('web-native-delivery.ts'), /routeLabel: input\.routeLabel \?\? 'web-native'/u)
  assert.match(read('host-tools.ts'), /routeLabel: deliveryRouteLabelOf\(specGateSnapshot\(sessionKeyOf\(exec\)\)\.route, 'canvas'\)/u)
  assert.match(read('host-tools-web-native.ts'), /routeLabel: deliveryRouteLabelOf\(specGateSnapshot\(sessionKeyOf\(exec\)\)\.route, 'web-native'\)/u)
})

test('CV-500 P1-2：显式 routeLabel 覆盖缺省（web-native 拼片标记自己的路线）', () => {
  const dir = fixtureDir()
  try {
    writeDeliverable(baseInput(dir, { openIssues: null, routeLabel: 'web-native' }))
    const card = JSON.parse(readFileSync(join(dir, 'deliver', 'card.json'), 'utf8'))
    assert.deepEqual(card.route, { label: 'web-native' })
  } finally {
    cleanup(dir)
  }
})

// ── CV-500 B2-3：缺口在「写」不在「读」──────────────────────────────────────
// 真机 T1/S68：回执「⚠️ 交付卡未决项为空——把未决项写进 PROGRESS『已知未决』再交付」，
// 模型没写、照样交付 ⇒ `deliveredWithGaps` 成了永远 true 的装饰字段。
// 下面这组钉住「宿主代写」的三条纪律：只追加 / 不覆盖 / 去重。

test('B2-3 计划：已填 ⇒ 一个字都不改；没填且有告警 ⇒ 待写；两者皆无 ⇒ 无事可做', () => {
  const filled = planDeliveryGaps('- 响度手工补偿过', ['⚠ 某某告警'])
  assert.equal(filled.kind, 'already-filled')
  assert.match(filled.openIssues, /响度手工补偿过/u)

  assert.equal(planDeliveryGaps(null, []).kind, 'nothing-to-record')
  assert.equal(planDeliveryGaps('   ', []).kind, 'nothing-to-record')
  assert.equal(planDeliveryGaps(NO_OPEN_ISSUES_PLACEHOLDER, []).kind, 'nothing-to-record', '占位符不算已填')

  const write = planDeliveryGaps(null, ['⚠ 响度未达标', '- 响度未达标', '⚠ ML-02 有意保留', '   '])
  assert.equal(write.kind, 'write')
  assert.deepEqual(write.issues, ['响度未达标', 'ML-02 有意保留'], '同一句去重、去掉列表符号与告警图标、丢空白')
})

test('B2-3 合并：只追加到「已知未决」，别的段一行不动，已写过的条目不重复', () => {
  const before = [
    '# 进度锚 · 测试片',
    '',
    '## 下一步唯一动作',
    '- 补第 5 镜',
    '',
    '## 已知未决',
    '- 响度手工补偿过',
    '',
    '## 备注',
    '- 别动这一行',
    '',
  ].join('\n')
  const { markdown, appended } = mergeOpenIssuesSection(before, ['响度手工补偿过', 'qc_shot 被跳过'])
  assert.deepEqual(appended, ['qc_shot 被跳过'])
  assert.match(markdown, /## 下一步唯一动作\n- 补第 5 镜/u)
  assert.match(markdown, /## 备注\n- 别动这一行/u, '段后的内容不能被吃掉')
  assert.match(markdown, /## 已知未决\n- 响度手工补偿过\n- qc_shot 被跳过/u)
})

test('B2-3 合并：占位行「（无记录）」当空处理，首次写入替换掉它', () => {
  const before = `# 进度锚\n\n## 已知未决\n- ${NO_OPEN_ISSUES_PLACEHOLDER}\n`
  const { markdown, appended } = mergeOpenIssuesSection(before, ['真未决一条'])
  assert.deepEqual(appended, ['真未决一条'])
  assert.doesNotMatch(markdown, new RegExp(NO_OPEN_ISSUES_PLACEHOLDER, 'u'), '占位符是展示文本，不能当一条内容留着')
  assert.match(markdown, /## 已知未决\n- 真未决一条/u)
})

test('B2-3 合并：文件为空 / 没有这一段 ⇒ 新建（web-native 路线 PROGRESS 常不存在）', () => {
  assert.match(mergeOpenIssuesSection('', ['第一条']).markdown, /^# 进度锚\n\n## 已知未决\n- 第一条\n$/u)
  const noSection = mergeOpenIssuesSection('# 进度锚\n\n## 下一步唯一动作\n- 补镜\n', ['第一条'])
  assert.match(noSection.markdown, /## 已知未决\n- 第一条/u)
  assert.match(noSection.markdown, /## 下一步唯一动作\n- 补镜/u)
})

test('B2-3 落盘：写进去之后 readDeliveryOpenIssues 能读回（读/写必须闭环），且幂等', () => {
  const dir = fixtureDir()
  try {
    // 先落一份宿主格式的 PROGRESS（「已知未决」是占位行）。
    mkdirSync(join(dir, 'build'), { recursive: true })
    writeFileSync(join(dir, 'build', 'PROGRESS.md'), renderProgressMarkdown({ versions: [] }, 1795783624724), 'utf8')
    const written = appendDeliveryOpenIssues(dir, ['⚠ 响度未达标：−1.9 dBTP', 'ML-10 素材驱动片恒误报'])
    assert.equal(written.ok, true, written.reason)
    assert.equal(written.appended.length, 2)
    const read = readDeliveryOpenIssues(dir)
    assert.match(String(read), /响度未达标/u)
    assert.match(String(read), /ML-10/u)
    assert.equal(appendDeliveryOpenIssues(dir, ['⚠ 响度未达标：−1.9 dBTP']).appended.length, 0, '重复写不该再加一条')
  } finally {
    cleanup(dir)
  }
})

test('2026-12-24 用例 4：重渲已解决的自动真峰告警自动清掉，手写未决保留', () => {
  const dir = fixtureDir()
  try {
    mkdirSync(join(dir, 'build'), { recursive: true })
    const progress = [
      '# 进度锚 · 测试片',
      '',
      '## 下一步唯一动作',
      '- 重渲最后一镜',
      '',
      '## 已知未决',
      '- 音色未锁',
      '- 真峰 -1.1 dBTP 超过 -1.5 dBTP —— 削波不可逆',
      '',
      '## 备注',
      '- 别动这一行',
      '',
    ].join('\n')
    writeFileSync(join(dir, 'build', 'PROGRESS.md'), progress, 'utf8')
    const pruned = pruneResolvedDeliveryBlockers(dir, [])
    assert.deepEqual(pruned.removed, ['真峰 -1.1 dBTP 超过 -1.5 dBTP —— 削波不可逆'])
    assert.equal(pruned.openIssues, '- 音色未锁', '模型手写的未决必须保留')
    const after = readFileSync(join(dir, 'build', 'PROGRESS.md'), 'utf8')
    assert.doesNotMatch(after, /真峰 -1\.1 dBTP/u, 'PROGRESS 里旧自动告警也要清掉')
    assert.match(after, /- 音色未锁/u)
    assert.match(after, /## 备注\n- 别动这一行/u, '别的段不能被吃掉')

    // 本轮仍存在同一 blocker ⇒ 不清
    writeFileSync(join(dir, 'build', 'PROGRESS.md'), progress, 'utf8')
    const still = pruneResolvedDeliveryBlockers(dir, ['真峰 -1.1 dBTP 超过 -1.5 dBTP —— 削波不可逆'])
    assert.equal(still.removed.length, 0)
    assert.match(String(still.openIssues), /真峰 -1\.1 dBTP/u)

    // 只有自动告警 ⇒ 清空成占位符，卡里不再出现旧 blocker
    const autoOnly = ['# 进度锚', '', '## 已知未决', '- 真峰 -1.1 dBTP 超过 -1.5 dBTP —— 削波不可逆', ''].join('\n')
    writeFileSync(join(dir, 'build', 'PROGRESS.md'), autoOnly, 'utf8')
    const cleared = pruneResolvedDeliveryBlockers(dir, [])
    assert.equal(cleared.openIssues, null)
    assert.equal(readDeliveryOpenIssues(dir), null)
  } finally {
    cleanup(dir)
  }
})

test('B2-3 落盘：没有 build/ 目录也能建（新建项目第一次交付就是这个形状）', () => {
  const dir = mkdtempSync(join(tmpdir(), 's1-gaps-'))
  try {
    const written = appendDeliveryOpenIssues(dir, ['第一条未决'])
    assert.equal(written.ok, true, written.reason)
    assert.match(readFileSync(join(dir, 'build', 'PROGRESS.md'), 'utf8'), /- 第一条未决/u)
    // 空条目不该凭空造文件。
    const dir2 = mkdtempSync(join(tmpdir(), 's1-gaps-'))
    assert.equal(appendDeliveryOpenIssues(dir2, []).appended.length, 0)
    assert.equal(existsSync(join(dir2, 'build', 'PROGRESS.md')), false)
    cleanup(dir2)
  } finally {
    cleanup(dir)
  }
})
