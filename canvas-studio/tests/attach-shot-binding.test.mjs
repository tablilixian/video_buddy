/**
 * S3（2026-11-28 超级月亮会话）：`attach_canvas_asset` 的分镜绑定闸。
 *
 * 现场：用户三次要求「放到分镜托盘」。旧工具只能「登记到画布」——六次调用回执全是
 * 「✅ 已登记到画布」，只字未提未绑分镜；agent 据此以为做对了，接着猜「托盘＝group」
 * 手改 canvas.json，等用户第三次纠正才查到真相（53 分钟弯路）。本文件钉住三件事：
 *
 *  ① 传 `shotRefs` ⇒ 节点 sourceIds 指向分镜卡 + 「分镜 N · 素材」组出现
 *     （isShotMaterialGroup 认得），回执明说「已并入分镜托盘」；
 *  ② 不传 ⇒ sourceIds 保持 []，回执明说「仅登记到自由画布（未绑分镜）」——
 *     **绑定结果必须当场说清**（反向变异锚点：删回执绑定行 ⇒ 用例 ②/③ 红）；
 *  ③ 无效 shotRef ⇒ 拒收且给出可操作文案（resolveShotRefs 唯一实现，不静默吞）。
 *
 * S9 同批：渲染回执的「无可用段边界」必须带原因与补救（shot-cache reason 扩写 +
 * shot-render 在「项目有故事板」时升 ⚠️）。见本文件末三例。
 *
 * 直连 Host tsc 编译产物 `lib/*.js`；全量走 `yarn test:smoke`。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ProjectRegistry } from '../lib/projects.js'
import { createStudioTools } from '../lib/host-tools.js'
import { ATTACH_CANVAS_ASSET_TOOL, attachCanvasAsset } from '../lib/canvas-asset-attach.js'
import { isShotMaterialGroup } from '../lib/canvas-view.js'
import { planShotRender } from '../lib/shot-cache.js'
import { runShotRender } from '../lib/shot-render.js'
import '../lib/errors/catalog.js'

const EXEC = (cwd) => ({ agent: { session: { header: { cwd } } }, signal: AbortSignal.timeout(20_000) })

function fakeMp4Bytes(extra = 64) {
  const head = Buffer.alloc(12)
  head.writeUInt32BE(24, 0)
  head.write('ftyp', 4, 'latin1')
  head.write('isom', 8, 'latin1')
  return Buffer.concat([head, Buffer.alloc(extra, 0x11)])
}

async function makeFixture() {
  const root = await mkdtemp(join(tmpdir(), 'cs-attach-shot-'))
  const registry = new ProjectRegistry(root)
  const project = await registry.create('attach-shot-test')
  const tools = createStudioTools(registry, 0)
  const attach = tools.find((tool) => tool.name === ATTACH_CANVAS_ASSET_TOOL)
  assert.ok(attach !== undefined, 'attach_canvas_asset 必须真实注册')
  return { root, registry, project, attach, projectId: project.id, cwd: project.dir }
}

async function cleanup(fixture) {
  await rm(fixture.root, { recursive: true, force: true }).catch(() => {})
}

/** 一张真分镜卡（toolName 是 isShotCard 的唯一判据）。 */
function shotCardNode(id, title, segmentRef) {
  return {
    id,
    kind: 'text',
    title,
    x: 100, y: 100, width: 260, height: 120,
    createdAt: 1,
    toolName: 'seedStoryboardShot',
    origin: 'agent',
    sourceIds: [],
    ...(segmentRef === undefined ? {} : { segmentRef }),
  }
}

async function seedCard(fixture) {
  await fixture.registry.writeCanvas(fixture.projectId, [shotCardNode('shot-card-1', '分镜 1 · S1-Sh1 · 固定机位')])
}

test('S3 ①：传 shotRefs ⇒ sourceIds 绑分镜卡 + 素材组出现 + 回执明说已并入托盘', async () => {
  const fixture = await makeFixture()
  try {
    await seedCard(fixture)
    const mp4 = join(fixture.project.dir, 'seg-s1.mp4')
    await writeFile(mp4, fakeMp4Bytes())
    const result = await fixture.attach.execute(
      { path: mp4, title: 'S1 · 电视播报', shotRefs: ['分镜 1'] },
      EXEC(fixture.cwd),
    )
    const doc = JSON.parse(await readFile(join(fixture.project.dir, 'canvas.json'), 'utf8'))
    const video = doc.nodes.find((n) => n.title === 'S1 · 电视播报')
    assert.ok(video !== undefined)
    assert.deepEqual(video.sourceIds, ['shot-card-1'], '节点必须绑到分镜卡（托盘靠 sourceIds 归镜）')
    const group = doc.nodes.find((n) => n.kind === 'group')
    assert.ok(group !== undefined, '必须归入「分镜 N · 素材」组（与生成工具同款归组）')
    assert.equal(group.sourceIds[0], 'shot-card-1')
    assert.ok(isShotMaterialGroup(group, doc.nodes) !== null, 'isShotMaterialGroup 必须认得这个组')
    assert.match(result.text, /已并入分镜托盘（分镜 1/u, `回执必须明说绑定结果：\n${result.text}`)
  } finally {
    await cleanup(fixture)
  }
})

test('S3 ④：绑镜产物落在**自己那张卡**右侧，不再被全局网格撒开（托盘框才不会跨屏）', async () => {
  const fixture = await makeFixture()
  try {
    await seedCard(fixture) // 卡在 (100,100) 260×120
    const mp4 = join(fixture.project.dir, 'seg-s1.mp4')
    await writeFile(mp4, fakeMp4Bytes())
    await fixture.attach.execute(
      { path: mp4, title: 'S1 · 电视播报', shotRefs: ['分镜 1'], duration: 3, width: 640, height: 360 },
      EXEC(fixture.cwd),
    )
    const doc = JSON.parse(await readFile(join(fixture.project.dir, 'canvas.json'), 'utf8'))
    const video = doc.nodes.find((n) => n.title === 'S1 · 电视播报')
    // 2026-12-15 真机：此前落点恒传空来源 ⇒ 成员按全局网格撒到画布各处，而素材组
    // 按成员包围盒建框 ⇒ 托盘被拉到 10804×17268。锚定分镜卡后：右缘 + PLACEMENT_GAP、顶对齐。
    assert.equal(video.x, 100 + 260 + 60, '必须锚在分镜卡右缘 + 间隙（血缘落位）')
    assert.equal(video.y, 100, '与分镜卡顶对齐')
  } finally {
    await cleanup(fixture)
  }
})

test('S3 ②：不传 shotRefs ⇒ sourceIds 保持 [] + 回执明说「未绑分镜」（删绑定行此用例红）', async () => {
  const fixture = await makeFixture()
  try {
    await seedCard(fixture)
    const mp4 = join(fixture.project.dir, 'seg-s2.mp4')
    await writeFile(mp4, fakeMp4Bytes())
    const result = await fixture.attach.execute({ path: mp4, title: 'S2 · 轨道' }, EXEC(fixture.cwd))
    const doc = JSON.parse(await readFile(join(fixture.project.dir, 'canvas.json'), 'utf8'))
    const video = doc.nodes.find((n) => n.title === 'S2 · 轨道')
    assert.deepEqual(video.sourceIds, [], '不传就不绑——语义必须是「仅登记」而非「尽力猜」')
    assert.match(result.text, /仅登记到自由画布（未绑分镜）/u, `回执必须当场说清未绑：\n${result.text}`)
  } finally {
    await cleanup(fixture)
  }
})

test('S3 ③：无效 shotRef ⇒ 拒收 + 给出候选文案（不静默吞、不落到自由画布了事）', async () => {
  const fixture = await makeFixture()
  try {
    await seedCard(fixture)
    const mp4 = join(fixture.project.dir, 'seg-s9.mp4')
    await writeFile(mp4, fakeMp4Bytes())
    await assert.rejects(
      () => fixture.attach.execute({ path: mp4, shotRefs: ['分镜 九十九'] }, EXEC(fixture.cwd)),
      (error) => error.code === 'CS-AGENT-FIX' && /分镜/.test(error.message),
    )
    const doc = JSON.parse(await readFile(join(fixture.project.dir, 'canvas.json'), 'utf8'))
    assert.equal(doc.nodes.filter((n) => n.toolName === ATTACH_CANVAS_ASSET_TOOL).length, 0, '拒收的登记不许落半个节点')
  } finally {
    await cleanup(fixture)
  }
})

// ── S9：渲染回执的「无可用段边界」必须可行动 ─────────────────────────────

const WHOLE_MANIFEST = {
  id: 'comp-s9',
  meta: { title: 's9', width: 1920, height: 1080, fps: 30, durationInFrames: 300 },
  tracks: [
    { id: 't1', type: 'shape', shape: 'circle', color: '#ffffff', box: { x: 40, y: 40, w: 20, h: 20 }, startFrame: 0, durationInFrames: 300 },
  ],
}

test('S9 ①：planShotRender 无边界 ⇒ reasonKind=noBoundaries 且 reason 含原因与两条补救路径', () => {
  const plan = planShotRender(WHOLE_MANIFEST, { specBoundaries: null, quality: 'standard', projectDir: '/tmp/x', allowShots: true })
  assert.equal(plan.mode, 'whole')
  assert.equal(plan.reasonKind, 'noBoundaries')
  assert.match(plan.reason, /meta\.segments/, '原因必须点名缺的是什么')
  assert.match(plan.reason, /scaffold_manifest/, '补救必须给出路 1（spec 通道）')
  assert.match(plan.reason, /segmentRef/, '补救必须给出路 2（补段表）')
})

test('S9 ②：runShotRender 回执——项目有故事板 ⇒ ⚠️；没有 ⇒ 保持 ℹ️（删升级判据 ② 红）', async () => {
  const withBoard = await mkdtemp(join(tmpdir(), 'cs-s9-board-'))
  const withoutBoard = await mkdtemp(join(tmpdir(), 'cs-s9-bare-'))
  try {
    await writeFile(join(withBoard, 'storyboard.json'), '{}', 'utf8')
    const noopDeps = (dir) => ({
      projectDir: dir,
      assetsDir: dir,
      quality: 'standard',
      signal: AbortSignal.timeout(20_000),
      renderSegment: async () => { throw new Error('not reached') },
      resolveAsset: (f) => f,
      saveMerged: async () => ({ url: 'u', assetFile: 'f' }),
      probeMedia: async () => ({ duration: 1 }),
      concat: async () => ({}),
    })
    const escalated = await runShotRender(WHOLE_MANIFEST, noopDeps(withBoard))
    assert.equal(escalated.outcome, null)
    assert.match(escalated.receipt[0] ?? '', /^⚠️ 分镜渲染未启用：无可用段边界/, '有故事板 = 用户大概率要分镜段，必须升级为 ⚠️')
    assert.match(escalated.receipt[0] ?? '', /meta\.segments/)
    const quiet = await runShotRender(WHOLE_MANIFEST, noopDeps(withoutBoard))
    assert.equal(quiet.outcome, null)
    assert.match(quiet.receipt[0] ?? '', /^ℹ️ 分镜渲染未启用/, '无故事板的项目保持 ℹ️（不制造狼来了）')
    assert.ok(!existsSync(join(withoutBoard, 'storyboard.json')))
  } finally {
    await rm(withBoard, { recursive: true, force: true }).catch(() => {})
    await rm(withoutBoard, { recursive: true, force: true }).catch(() => {})
  }
})
