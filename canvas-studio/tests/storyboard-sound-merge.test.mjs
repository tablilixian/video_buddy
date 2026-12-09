/**
 * P0-1（2026-12-09）：节拍分析回写故事板必须保留 landing / versions / bindings / actuals。
 *
 * 事故：`analyze_beats` 用 `updateStoryboard(() => normalizeStoryboard({...}))` 整体替换，
 * 新文档默认 landed=null、空 versions/bindings/actuals ⇒ 落地状态被清空，两个门禁互锁。
 * 本测试锁住纯函数层的「只改 §06，其余外层字段逐字节保留」。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createStoryboard, emptyStoryboardSections } from '../lib/contracts/storyboard.js'
import { mergeBeatAnalysisIntoStoryboard } from '../lib/storyboard-sound.js'

function landedDocument() {
  const base = createStoryboard({
    projectId: 'p1',
    title: '测试片',
    meta: { genre: '测试', targetDuration: 60, aspect: '9:16' },
    sections: emptyStoryboardSections(),
    now: 1,
  })
  return {
    ...base,
    sections: {
      ...base.sections,
      '06_sound': {
        bgm: { bpm: 0, lufs: 0, sidechain: '1.5–3kHz' },
        sfx: ['雨声床', '街头人声'],
      },
    },
    versions: {
      seq: 3,
      baseline: 'v2',
      history: [
        { version: 'v1', kind: 'auto', label: '初稿', createdAt: 1, parent: null, snapshot: base.sections },
        { version: 'v2', kind: 'auto', label: '落地前固化', createdAt: 2, parent: 'v1', snapshot: base.sections },
      ],
    },
    landed: { at: 123, sourceVersion: 'live', sections: base.sections },
    bindings: { '04:S1/shots/S1-Sh1': { canvasNodeId: 'n1', seededFrom: 'final' } },
    actuals: { '04:S1/shots/S1-Sh1': { actualDuration: 3.5 } },
  }
}

test('mergeBeatAnalysisIntoStoryboard：只改 §06 bgm，landed/versions/bindings/actuals 全部保留', () => {
  const current = landedDocument()
  const next = mergeBeatAnalysisIntoStoryboard(current, { bpm: 142, lufs: -16 })

  assert.equal(next.sections['06_sound'].bgm.bpm, 142)
  assert.equal(next.sections['06_sound'].bgm.lufs, -16)
  assert.equal(next.sections['06_sound'].bgm.sidechain, '1.5–3kHz', '同节其他字段不能被冲掉')
  assert.deepEqual(next.sections['06_sound'].sfx, ['雨声床', '街头人声'], '§06 sfx 必须保留')
  assert.deepEqual(next.landed, current.landed, 'landed 必须逐字节保留')
  assert.deepEqual(next.versions, current.versions, '版本历史必须保留')
  assert.deepEqual(next.bindings, current.bindings, '画布反查表必须保留')
  assert.deepEqual(next.actuals, current.actuals, 'actuals 必须保留')
})

test('mergeBeatAnalysisIntoStoryboard：低置信 / 无 lufs 时只回填能确定的字段', () => {
  const current = landedDocument()
  const next = mergeBeatAnalysisIntoStoryboard(current, { bpm: 70.3 })
  assert.equal(next.sections['06_sound'].bgm.bpm, 70.3)
  assert.equal(next.sections['06_sound'].bgm.lufs, 0, '没有 lufs 时保留旧值，不伪造')
  assert.deepEqual(next.landed, current.landed)
})
