/**
 * CV-500 · B4-1：渲染逐段计时。
 *
 * 真机时间账只到「一镜 2 分半」这一层 —— 渲染内部花在 seek / 抓帧 / 编码各多少**没有数**。
 * 没有数就开 `shards` 并行是赌：分片只切得开逐帧段，若瓶颈在加载/几何/收尾，多开几路
 * 只是把串行工作复制几份。
 *
 * 所以本文件钉三件事：
 * ① 记账口径（各阶段累计 + `otherMs` 不藏 + 抛错路径也有时长）；
 * ② 回执文案（一条总量行 + 一条明细行，逐帧阶段给「每帧均摊」）；
 * ③ 真串一遍 `renderShot`（假窗口 / 假编码器 / **可控时钟**），证明三段真的分开记了、
 *    `timings.frames` 用的是本片帧数（分片时才不会把每帧均摊算错）。
 */
import assert from 'node:assert/strict'
import { copyFile, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import '../lib/errors/catalog.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const FIXTURES = resolve(HERE, 'fixtures/web-native')
const LIB = resolve(HERE, '../lib/web-native')

const { writeShot } = await import(join(LIB, 'workspace.js'))
const { renderShot } = await import(join(LIB, 'render-shot.js'))
const { receiptLines } = await import(join(LIB, 'render-receipt.js'))
const { createStageTimer, parallelizableShare, RENDER_STAGES, timingLines } = await import(join(LIB, 'render-timing.js'))

/** 可控时钟：`advance()` 记账，`now()` 只读 —— 时间全部由被测代码触碰的字面量决定。 */
function fakeClock() {
  let t = 0
  return {
    now: () => t,
    advance(ms) { t += ms },
  }
}

// ── 记账口径 ──

test('B4-1 空账：冻结时钟下 totalMs / otherMs 都是 0，且八个阶段键恒在', () => {
  const clock = fakeClock()
  const snapshot = createStageTimer(clock.now).snapshot(180)
  for (const stage of RENDER_STAGES) {
    assert.equal(snapshot.stages[stage], 0, `阶段 ${stage} 缺键或少值 —— 键少一个就是口径漏洞`)
  }
  assert.equal(snapshot.totalMs, 0)
  assert.equal(snapshot.otherMs, 0)
  assert.equal(snapshot.frames, 180)
})

test('B4-1 add：累计、忽略负值与 NaN（时钟回拨不许把账算成负数）', () => {
  const clock = fakeClock()
  const timer = createStageTimer(clock.now)
  timer.add('seek', 10)
  timer.add('seek', 5)
  timer.add('capture', -3)
  timer.add('encode', Number.NaN)
  clock.advance(100)
  const snapshot = timer.snapshot(10)
  assert.equal(snapshot.stages.seek, 15)
  assert.equal(snapshot.stages.capture, 0)
  assert.equal(snapshot.stages.encode, 0)
  // 总时长 100 − 已记账 15 = 85 落在 otherMs，不藏。
  assert.equal(snapshot.otherMs, 85)
})

test('B4-1 wrap：成功与**抛错**都记账（最慢的那次恰好是抛错的那次）', async () => {
  const clock = fakeClock()
  const timer = createStageTimer(clock.now)
  const ok = await timer.wrap('load', async () => {
    clock.advance(30)
    return 'ready'
  })
  assert.equal(ok, 'ready')
  await assert.rejects(
    timer.wrap('geometry', async () => {
      clock.advance(70)
      throw new Error('geom-fail')
    }),
    /geom-fail/u,
  )
  const snapshot = timer.snapshot(1)
  assert.equal(snapshot.stages.load, 30)
  assert.equal(snapshot.stages.geometry, 70, '抛错路径没记账 ⇒ 失败那次的成本永远看不见')
  assert.equal(snapshot.totalMs, 100)
  assert.equal(snapshot.otherMs, 0)
})

// ── 回执文案 ──

test('B4-1 文案：总量行 + 明细行，逐帧阶段给「每帧均摊」，0 值阶段不列', () => {
  const lines = timingLines({
    stages: {
      preflight: 120, load: 3200, geometry: 400, seek: 60_000, capture: 12_000, encode: 20_000, finish: 800, probe: 0,
    },
    totalMs: 100_000,
    frames: 600,
    otherMs: 3_480,
  })
  assert.equal(lines.length, 2, '一行总量 + 一行明细（多行会把回执淹掉）')
  const text = lines.join('\n')
  assert.match(text, /耗时分布/u)
  assert.match(text, /总 100\.0s（600 帧）/u)
  assert.match(text, /逐帧 seek 60\.0s（60\.0%，100ms\/帧）/u)
  assert.match(text, /抓帧 12\.0s（12\.0%，20ms\/帧）/u)
  assert.match(text, /加载就绪 3\.2s/u)
  // probe 为 0 ⇒ 不列；固定开销阶段不给「/帧」。
  assert.doesNotMatch(text, /时长复核/u)
  assert.doesNotMatch(text, /加载就绪 3\.2s（[^）]*\/帧/u)
  // otherMs 必须露面（收窗 / 封面 / 清理）。
  assert.match(text, /其他 3\.5s（3\.5%：收窗 \/ 封面 \/ 清理）/u)
})

test('B4-1 文案：全零账只留总量行（预检未过那类早退路径也调它）', () => {
  const lines = timingLines({
    stages: { preflight: 0, load: 0, geometry: 0, seek: 0, capture: 0, encode: 0, finish: 0, probe: 0 },
    totalMs: 40,
    frames: 0,
    otherMs: 40,
  })
  assert.equal(lines.length, 2)
  assert.match(lines[0], /总 40ms/u)
  assert.doesNotMatch(lines[0], /帧/u)
})

test('B4-1 可并行占比：只有逐帧三段算得进去', () => {
  const base = {
    stages: { preflight: 0, load: 0, geometry: 0, seek: 0, capture: 0, encode: 0, finish: 0, probe: 0 },
    totalMs: 1000,
    frames: 10,
    otherMs: 0,
  }
  assert.equal(parallelizableShare(base), 0)
  assert.equal(parallelizableShare({ ...base, stages: { ...base.stages, seek: 250, capture: 250, encode: 0 } }), 0.5)
  // 加载/几何再大也进不了分子 —— 分片切不开它们。
  assert.equal(parallelizableShare({ ...base, stages: { ...base.stages, load: 900, seek: 100 } }), 0.1)
})

// ── 真串一遍 renderShot ──

const CANVAS = { width: 1920, height: 1080 }
const FPS = 30
const SECONDS = 6
const TOTAL_FRAMES = SECONDS * FPS
const OUT_W = 3840
const OUT_H = 2160
/** 每次触碰固定推进的毫秒（可控时钟 ⇒ 每段总量都能精确断言）。 */
const COST = { ready: 1, seek: 2, geometry: 1, capture: 3, push: 4, finish: 50, load: 10, probe: 5 }

async function makeShot() {
  const root = await mkdtemp(join(tmpdir(), 'cs-wn-timing-'))
  const shotDir = join(root, 'p1', 'web-native', 'shot-01')
  await mkdir(shotDir, { recursive: true })
  await copyFile(join(FIXTURES, 'accept', 'pic.png'), join(shotDir, 'pic.png'))
  const html = await readFile(join(FIXTURES, 'accept', 'clean.html'), 'utf8')
  const result = await writeShot({
    projectDir: join(root, 'p1'),
    projectId: 'p1',
    shotId: 'shot-01',
    currentProjectId: 'p1',
    html,
    data: { title: '凌晨三点的门外人', subtitle: '第一镜' },
    shotSeconds: SECONDS,
    canvas: CANVAS,
  })
  assert.equal(result.ok, true, `样本本身不该有预检错：${result.preflight.errors.join(' | ')}`)
  return root
}

test('B4-1 真渲染：seek / 抓帧 / 编码分开记，帧数用本片帧数，回执带耗时分布', async () => {
  const root = await makeShot()
  const clock = fakeClock()
  const bitmap = Buffer.alloc(OUT_W * OUT_H * 4)
  let pushed = 0
  const win = {
    async load() { clock.advance(COST.load) },
    setZoom() {},
    async evaluate(script) {
      if (script.includes('ready')) { clock.advance(COST.ready); return true }
      if (script.includes('geometry')) {
        clock.advance(COST.geometry)
        return JSON.stringify({ innerWidth: CANVAS.width, innerHeight: CANVAS.height, dpr: 2 })
      }
      clock.advance(COST.seek)
      const frame = Number(/__wn\.seek\((\d+)/u.exec(script)?.[1] ?? '-1')
      return JSON.stringify({ frame, ok: true, animations: 3, seeked: 3, driftMs: 0 })
    },
    async captureBitmap() { clock.advance(COST.capture); return bitmap },
    async captureSize() { return { width: OUT_W, height: OUT_H } },
    async capturePng() { return Buffer.from([0x89, 0x50, 0x4e, 0x47]) },
    destroy() {},
  }
  const encoder = {
    get frames() { return pushed },
    async pushFrame() { pushed += 1; clock.advance(COST.push) },
    async finish() {
      clock.advance(COST.finish)
      return { path: '/tmp/x.mp4', frames: pushed, durationSeconds: SECONDS, width: OUT_W, height: OUT_H, bytes: 9_000_000 }
    },
    async abort() {},
  }
  try {
    const outcome = await renderShot({
      projectDir: join(root, 'p1'),
      projectId: 'p1',
      shotId: 'shot-01',
      canvas: CANVAS,
      fps: FPS,
      quality: 'high',
      shellUrl: 'http://127.0.0.1:1/canvas-studio/web-native-shell/p1/shot-01?w=1920&h=1080',
      outputPath: join(root, 'p1', 'build', 'web-native', 'shot-01.mp4'),
    }, {
      createWindow: () => win,
      displayDpr: 2,
      ffmpegPath: '/usr/bin/false',
      startEncode: () => encoder,
      probeDuration: async () => { clock.advance(COST.probe); return SECONDS },
      now: clock.now,
      sleep: async () => {},
      log: () => {},
    })
    assert.equal(outcome.ok, true, outcome.note)
    const timings = outcome.receipt?.timings
    assert.ok(timings !== undefined, '真渲染路径必须带耗时分布')

    // 帧数用本片帧数（分片时若用全片，每帧均摊会小得离谱）。
    assert.equal(timings.frames, TOTAL_FRAMES)
    // 三段分开记：每帧各一次，次数 × 单次成本。
    assert.equal(timings.stages.seek, TOTAL_FRAMES * COST.seek)
    assert.equal(timings.stages.capture, TOTAL_FRAMES * COST.capture)
    assert.equal(timings.stages.encode, TOTAL_FRAMES * COST.push)
    // 一次性阶段：load（load+setZoom+就绪）、几何（1 次 evaluate + captureSize 不计）、
    // 收尾、复核各有其值 —— 关键是不为 0（为 0 说明那条 wrap 没接上）。
    assert.equal(timings.stages.load, COST.load + COST.ready)
    assert.ok(timings.stages.geometry > 0, '几何段没记上')
    assert.equal(timings.stages.finish, COST.finish)
    assert.equal(timings.stages.probe, COST.probe)
    assert.ok(timings.totalMs >= timings.stages.seek + timings.stages.capture + timings.stages.encode)
    assert.ok(timings.otherMs >= 0)

    const text = receiptLines(outcome.receipt).join('\n')
    assert.match(text, /耗时分布/u)
    assert.match(text, new RegExp(`逐帧 seek [^（]*（[^）]*${String(COST.seek)}ms/帧`, 'u'))
    assert.match(text, /编码推送/u)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
