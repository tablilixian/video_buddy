/**
 * CV-510 · 故事板落地后局部修订 + 一镜多段契约测试。
 *
 * 覆盖：白名单字段改 / segments 拆段自动累加时长 / 硬禁增删镜头与改 ID /
 * §07 素材 status 修订 / 脏 segments 归一化退回单段 / amendment 不碰落地快照。
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { applyStoryboardPatch } from '../lib/storyboard-patch.js'
import { normalizeStoryboard, emptyStoryboardSections } from '../lib/contracts/storyboard.js'

function baseSections() {
  return emptyStoryboardSections()
}

function withShot(extra = {}) {
  const sections = baseSections()
  sections['04_storyboard'] = {
    scenes: [{
      id: 'S1',
      title: '开场',
      shots: [{
        id: 'S1-Sh1', duration: 10, frames: 240, camera: 'Push in',
        visual: '原画面', audio: '原声音', backup: false, ...extra,
      }],
    }],
  }
  sections['07_assets'] = [{ name: '参考图', type: 'image', status: 'pending', ref: { kind: 'file', id: 'a.png' }, neededBy: [], source: 'user' }]
  return sections
}

test('patch：改 duration / visual 白名单字段，其余原样保留', () => {
  const before = withShot()
  const result = applyStoryboardPatch(before, {
    shotId: 'S1-Sh1',
    shot: { duration: 12, visual: '新画面' },
  })
  const shot = result.sections['04_storyboard'].scenes[0].shots[0]
  assert.equal(shot.duration, 12)
  assert.equal(shot.visual, '新画面')
  assert.equal(shot.audio, '原声音', '未出现的字段必须原样保留')
  assert.equal(shot.camera, 'Push in')
  assert.equal(before['04_storyboard'].scenes[0].shots[0].duration, 10, '不能改入参')
  assert.equal(result.lines.length, 3, '标题行 + duration + visual 共 3 行')
})

test('patch：segments 拆两段，duration 自动取各段之和', () => {
  const result = applyStoryboardPatch(withShot(), {
    shotId: 'S1-Sh1',
    shot: { segments: [{ index: 0, duration: 9, note: '第一段' }, { index: 1, duration: 9 }] },
  })
  const shot = result.sections['04_storyboard'].scenes[0].shots[0]
  assert.equal(shot.duration, 18, '10s 拆两段 9s → duration 应为 18')
  assert.equal(shot.segments.length, 2)
  assert.deepEqual(shot.segments.map(s => s.index), [0, 1])
  assert.equal(shot.segments[0].note, '第一段')
  assert.match(result.lines.join('\n'), /拆成 2 段/)
})

test('patch：显式 duration 优先于 segments 累加（调用方有最终裁决权）', () => {
  const result = applyStoryboardPatch(withShot(), {
    shotId: 'S1-Sh1',
    shot: { duration: 20, segments: [{ index: 0, duration: 9 }, { index: 1, duration: 9 }] },
  })
  assert.equal(result.sections['04_storyboard'].scenes[0].shots[0].duration, 20)
})

test('硬禁：目标 shot 不存在时拒收，不新增镜头', () => {
  assert.throws(() => applyStoryboardPatch(withShot(), {
    shotId: 'S9-Sh9', shot: { duration: 5 },
  }), /找不到分镜/)
})

test('硬禁：duration 非正数拒收；segments 空数组拒收', () => {
  assert.throws(() => applyStoryboardPatch(withShot(), {
    shotId: 'S1-Sh1', shot: { duration: 0 },
  }), /正有限数/)
  assert.throws(() => applyStoryboardPatch(withShot(), {
    shotId: 'S1-Sh1', shot: { segments: [] },
  }), /非空数组/)
})

test('§07 素材 status 按 name 修订；不存在的 name 拒收（不新增）', () => {
  const result = applyStoryboardPatch(withShot(), {
    shotId: 'S1-Sh1',
    assets: [{ name: '参考图', status: 'ready' }],
  })
  assert.equal(result.sections['07_assets'][0].status, 'ready')
  assert.throws(() => applyStoryboardPatch(withShot(), {
    shotId: 'S1-Sh1', assets: [{ name: '不存在的素材', status: 'ready' }],
  }), /不存在/)
})

test('归一化：合法 segments 保留；脏 index / 非正 duration 整段丢弃退回单段', () => {
  const good = normalizeStoryboard({
    projectId: 'p1', title: 't', meta: { genre: 'g', targetDuration: 18, aspect: '9:16' },
    sections: withShot({ segments: [{ index: 0, duration: 9 }, { index: 1, duration: 9 }] }),
  })
  assert.equal(good?.sections['04_storyboard'].scenes[0].shots[0].segments?.length, 2)

  const dirty = normalizeStoryboard({
    projectId: 'p1', title: 't', meta: { genre: 'g', targetDuration: 10, aspect: '9:16' },
    sections: withShot({ segments: [{ index: 0, duration: 9 }, { index: 2, duration: 9 }] }),
  })
  assert.equal(dirty?.sections['04_storyboard'].scenes[0].shots[0].segments, undefined, 'index 不连续 ⇒ 整段丢弃')
})


test('RV-1211 ★变异锚：frames 白名单字段真正落盘 + 正整数校验（删应用分支必红）', () => {
  const result = applyStoryboardPatch(withShot(), { shotId: 'S1-Sh1', shot: { frames: 300 } })
  const shot = result.sections['04_storyboard'].scenes[0].shots[0]
  assert.equal(shot.frames, 300, '声明了 frames 就必须真的改')
  assert.equal(shot.duration, 10, 'frames 不等于时长，duration 不许跟着漂')
  assert.match(result.lines.join('\n'), /frames 已更新/u)
  for (const bad of [2.5, 0, -30]) {
    assert.throws(() => applyStoryboardPatch(withShot(), {
      shotId: 'S1-Sh1', shot: { frames: bad },
    }), /正整数/u)
  }
})
