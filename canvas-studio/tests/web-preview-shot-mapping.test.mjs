/**
 * CV-500 · B3-2：画布上的「网页预览」入口必须**按镜对位**。
 *
 * 真机症状：预览只有 `web_preview_open` 一个入口，模型不调就再也打不开；B3-2 之前
 * 画布上的按钮恒指向「最近一次」——第 3 镜的卡点开会看到第 1 镜的网页，比没有入口更糟。
 *
 * 本文件钉三件事：
 * ① 标题镜号（`分镜 3` / `S3 开场`）能从台账里找回**同一镜**的预览；
 * ② 台账里的 shotId 形态由模型决定（`shot-03` / `s3`），匹配只比号不比字符串；
 * ③ 版本号每次变化都 +1 —— 布尔快照（`hasAnyWebPreview`）第一次开预览就永远为
 *    true，后续新镜不会触发重渲染，按钮会停在旧状态。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import {
  closeWebPreview,
  getWebPreviewSnapshot,
  getWebPreviewVersion,
  hasAnyWebPreview,
  hasWebPreviewFor,
  hasWebPreviewForNodeTitle,
  openWebPreview,
  reopenLastWebPreview,
  reopenWebPreviewForNodeTitle,
  resetWebPreviewForTests,
  webPreviewShotNoOfTitle,
} from '../lib/web-preview-store.js'

/** 造一条预览请求（字段形状同 web-preview-capture 的 WebPreviewRequest）。 */
function request(shotId, frame = 0) {
  return { shotId, url: `http://127.0.0.1:7001/preview/${shotId}.html`, frame }
}

test('B3-2 · 标题镜号：认「分镜 N」与「S N」，非分镜卡返回 undefined', () => {
  assert.equal(webPreviewShotNoOfTitle('分镜 3 · 开场'), 3)
  assert.equal(webPreviewShotNoOfTitle('分镜12'), 12)
  assert.equal(webPreviewShotNoOfTitle('S3 开场'), 3)
  assert.equal(webPreviewShotNoOfTitle('S07 收尾'), 7)
  assert.equal(webPreviewShotNoOfTitle('女主角 · 定妆'), undefined)
  assert.equal(webPreviewShotNoOfTitle(undefined), undefined)
})

test('B3-2 · 按镜命中：标题镜号 → 台账同号记录（不比 shotId 字符串）', () => {
  resetWebPreviewForTests()
  // 模型两种写法都要认：`shot-03` 与 `s3` 都是第 3 镜。
  openWebPreview(request('shot-03', 42))
  assert.equal(hasWebPreviewForNodeTitle('分镜 3'), true)
  assert.equal(hasWebPreviewForNodeTitle('S3 开场'), true)
  assert.equal(hasWebPreviewForNodeTitle('分镜 4'), false)
  // 无镜号的标题（角色图）永远不按镜命中，由父层回退「最近一次」。
  assert.equal(hasWebPreviewForNodeTitle('女主角 · 定妆'), false)

  resetWebPreviewForTests()
  openWebPreview(request('s7'))
  assert.equal(hasWebPreviewForNodeTitle('S7 收尾'), true)
  assert.equal(webPreviewShotNoOfTitle('S7 收尾'), 7)
})

test('B3-2 · 多镜共存：每镜各自对位，第 3 镜的卡不会打开第 1 镜的网页', () => {
  resetWebPreviewForTests()
  openWebPreview(request('shot-01', 10))
  openWebPreview(request('shot-03', 30))
  closeWebPreview()

  assert.equal(reopenWebPreviewForNodeTitle('分镜 3'), true)
  const opened = getWebPreviewSnapshot()
  assert.equal(opened?.shotId, 'shot-03')
  assert.equal(opened?.frame, 30)

  closeWebPreview()
  assert.equal(reopenWebPreviewForNodeTitle('分镜 1'), true)
  assert.equal(getWebPreviewSnapshot()?.shotId, 'shot-01')

  assert.equal(hasWebPreviewFor('shot-01'), true)
  assert.equal(hasWebPreviewFor('shot-03'), true)
  assert.equal(hasWebPreviewForNodeTitle('分镜 2'), false)
})

test('B3-2 · 场次内镜 id：带 sbRef 的卡按镜 id 对位，不会跨场串到第 1 镜', () => {
  resetWebPreviewForTests()
  // 回归：2026-12-15 冰块气泡会话。镜 id 是 S1-Sh1/S2-Sh1/S3-Sh1，尾数字全是 1，
  // 旧实现按尾数字对位 ⇒ 分镜 3/5 的卡会打开第 1 镜的网页（或按钮直接消失）。
  openWebPreview(request('S2-Sh1', 12))
  assert.equal(hasWebPreviewForNodeTitle('分镜 3 · S2-Sh1 · 固定（缓慢推进）', '04:S2/shots/S2-Sh1'), true)
  assert.equal(hasWebPreviewForNodeTitle('分镜 1 · S1-Sh1 · 固定（缓慢推进）', '04:S1/shots/S1-Sh1'), false)
  // 没有 sbRef 的老项目退回镜号：第 1 镜没有记录 ⇒ 仍然 false（不误开 S2-Sh1 那条）
  assert.equal(hasWebPreviewForNodeTitle('分镜 1 · 开场'), false)

  assert.equal(reopenWebPreviewForNodeTitle('分镜 3 · S2-Sh1 · 固定（缓慢推进）', '04:S2/shots/S2-Sh1'), true)
  assert.equal(getWebPreviewSnapshot()?.shotId, 'S2-Sh1')
  assert.equal(getWebPreviewSnapshot()?.frame, 12)
})

test('B3-2 · 无记录不伪造入口：没开过预览的镜返回 false', () => {
  resetWebPreviewForTests()
  assert.equal(reopenWebPreviewForNodeTitle('分镜 5'), false)
  assert.equal(reopenWebPreviewForNodeTitle('女主角 · 定妆'), false)
  assert.equal(reopenWebPreviewForNodeTitle(undefined), false)
  assert.equal(hasAnyWebPreview(), false)
  assert.equal(reopenLastWebPreview(), false)
})

test('B3-2 · 版本号单调递增：每次开/关/重开都 +1（布尔快照会停住）', () => {
  resetWebPreviewForTests()
  const v0 = getWebPreviewVersion()
  openWebPreview(request('shot-01'))
  const v1 = getWebPreviewVersion()
  assert.ok(v1 > v0, `open 未推进版本号：${v0} → ${v1}`)

  // 第二次开新镜：布尔快照在这里不会变（一直是 true），版本号必须变。
  openWebPreview(request('shot-02'))
  const v2 = getWebPreviewVersion()
  assert.ok(v2 > v1, `第二镜 open 未推进版本号：${v1} → ${v2}`)

  reopenWebPreviewForNodeTitle('分镜 2')
  const v3 = getWebPreviewVersion()
  assert.ok(v3 > v2, `重开未推进版本号：${v2} → ${v3}`)
  // hasAnyWebPreview 在两个时点上同值 —— 正是「不能只订布尔」的证据。
  assert.equal(hasAnyWebPreview(), true)
})
