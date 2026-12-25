/**
 * 左栏项目状态修复（2026-12-24）：并发写入不丢 lastRun + 客户端按会话刷新接线。
 *
 * 真机事故：4 个并发会话实际全部完成（磁盘 lastRun=done），左栏却有 3 个显示「空闲」。
 * 两层原因：
 * 1. 客户端只有一个全局布尔盯当前会话，后台会话结束不触发 refreshProjects；
 * 2. 注册表 commitRegistry 是「内存整条覆盖磁盘」：setLastRun(done) 与
 *    writeCanvas→touchUpdatedAt 并发时，旧快照把 done 覆盖回 running（丢更新）。
 *
 * 运行：corepack yarn workspace canvas-studio run test:smoke（跑 lib/ 产物）
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ProjectRegistry } from '../lib/projects.js'

const SRC_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'src')
const readSrc = (rel) => readFileSync(join(SRC_DIR, rel), 'utf8')

const onDisk = async (root) => JSON.parse(await readFile(join(root, 'projects.json'), 'utf8'))

test('三路合并：另一实例拿旧快照刷 updatedAt，不得抹掉刚落盘的 lastRun=done', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cs-lastrun-merge-'))
  try {
    const a = new ProjectRegistry(root)
    const created = await a.create('并发状态')
    // B 是第二个实例（共享同一 home）：先读一份不含 lastRun 的旧快照。
    const b = new ProjectRegistry(root)
    await b.list()
    // A 结算回合：lastRun=done。
    await a.setLastRun(created.id, { status: 'done', startedAt: 1000, endedAt: 2000 })
    // B 随后基于旧快照保存画布 → touchUpdatedAt 整表提交。
    await b.writeCanvas(created.id, [])
    const disk = (await onDisk(root)).projects.find((entry) => entry.id === created.id)
    assert.equal(disk.lastRun?.status, 'done',
      'B 的旧快照只改了 updatedAt，lastRun 必须保留磁盘上的 done（不得被覆盖回缺失/running）')
    assert.equal(disk.lastRun?.endedAt, 2000)
    assert.ok(Date.parse(disk.updatedAt) > Date.parse(created.updatedAt),
      'B 真正改过的 updatedAt 仍要生效')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('同实例并发：setLastRun 与 writeCanvas 同时发起，done 与 updatedAt 都不丢', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cs-lastrun-race-'))
  try {
    const registry = new ProjectRegistry(root)
    const created = await registry.create('并发同实例')
    await Promise.all([
      registry.setLastRun(created.id, { status: 'done', startedAt: 1000, endedAt: 2000 }),
      registry.writeCanvas(created.id, []),
    ])
    const disk = (await onDisk(root)).projects.find((entry) => entry.id === created.id)
    assert.equal(disk.lastRun?.status, 'done', '并发写不得把 lastRun 丢回旧值')
    assert.ok(Date.parse(disk.updatedAt) > Date.parse(created.updatedAt), 'updatedAt 也要保住')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('三路合并：并发交错 10 轮都不丢 lastRun（基线必须是调用方改动前的快照）', async () => {
  // 2026-12-25：同实例两个写者交错时，若拿「提交那一刻的 this.cached」当基线，
  // 先提交者会把 cached 推进；后提交者拿旧快照算 diff 时会把对方新写的字段误判成
  // 删除（实测 setLastRun 与 touchUpdatedAt 并发时 lastRun 偶尔被抹掉）。修复后
  // 每个写方法显式传自己 list() 后的快照作基线，交错多少轮都不丢。
  const root = await mkdtemp(join(tmpdir(), 'cs-lastrun-interleave-'))
  try {
    for (let round = 0; round < 10; round += 1) {
      const registry = new ProjectRegistry(root)
      const created = await registry.create(`并发交错-${round}`)
      await Promise.all([
        registry.setLastRun(created.id, { status: 'done', startedAt: 1000, endedAt: 2000 + round }),
        registry.writeCanvas(created.id, []),
      ])
      const disk = (await onDisk(root)).projects.find((entry) => entry.id === created.id)
      assert.equal(disk?.lastRun?.status, 'done', `第 ${round} 轮：lastRun 被并发写抹掉了`)
      assert.equal(disk?.lastRun?.endedAt, 2000 + round)
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('三路合并：本次真正改动的字段仍以内存为准（lastRun 正常更新）', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cs-lastrun-update-'))
  try {
    const registry = new ProjectRegistry(root)
    const created = await registry.create('状态更新')
    await registry.setLastRun(created.id, { status: 'running', startedAt: 1000 })
    await registry.setLastRun(created.id, { status: 'done', startedAt: 1000, endedAt: 3000 })
    const disk = (await onDisk(root)).projects.find((entry) => entry.id === created.id)
    assert.equal(disk.lastRun?.status, 'done')
    assert.equal(disk.lastRun?.endedAt, 3000)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('接线：客户端按会话 id 记账，任意会话结束都触发刷新（不再用单个全局布尔）', () => {
  const client = readSrc('client/index.ts')
  assert.doesNotMatch(client, /lastActivityRunning/, '只盯当前会话的全局布尔必须退役')
  assert.match(client, /createSessionRunTracker\(\)/, '必须按会话 id 追踪运行态')
  assert.match(client, /sessionRunTracker\.update\(Object\.values\(sessions\.byId\)\)/,
    '每次会话列表快照都要喂给追踪器')
  assert.match(client, /scheduleProjectStatusRefresh\(change\.finished, 'finished'\)/,
    '任意会话结束（不限于当前打开）都必须触发项目列表刷新')
  assert.match(client, /scheduleProjectStatusRefresh\(change\.started, 'started'\)/,
    '任意会话开跑也必须触发刷新（否则上一轮 done 会盖住正在执行的 running）')
  assert.match(client, /PROJECT_STATUS_REFRESH_MAX_RETRIES/, '异步落盘的竞态必须有重试兜底')
  assert.match(client, /settleStatusRefresh\(pendingStatusRefresh, lastRunStatusOf\)/,
    '刷新后必须按期望复核（开跑=running / 结束=非 running）')
})

test('接线：注册表合流走三路合并（不得退回内存整条覆盖）', () => {
  const projects = readSrc('projects.ts')
  assert.match(projects, /function mergeProjectRecord\(/, '三路合并实现必须存在')
  assert.match(projects, /mergeProjectRecord\(baseById\.get\(entry\.id\), entry, diskEntry\)/,
    'commitRegistry 对同 id 记录必须走三路合并')
})
