/**
 * 项目落盘目录名测试（2026-08-31：目录 = 用户名的 sanitize 版本，不再是 UUID）。
 * 1. sanitizeProjectDirName 纯函数：保留中文、替换非法字符、保留设备名、首尾点、
 *    空回退、字节截断、幂等。
 * 2. ProjectRegistry.create 集成：临时目录 + 真实 registry，断言目录名 = 用户名、
 *    sanitize 碰撞唯一化、同名拒绝、assets 落盘。
 * 直连 Host tsc 产物 lib/projects.js。运行：corepack yarn workspace canvas-studio test:smoke
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ProjectRegistry, sanitizeProjectDirName } from '../lib/projects.js'

const DAY_MS = 24 * 60 * 60_000
/** 与 ensureDraftDir 同款的 E-3 铸名（`.draft-<yyyyMM>-<ddHHmmss>`），测试造「N 天前」的目录名用。 */
function draftDatedName(date) {
  const pad = (n) => String(n).padStart(2, '0')
  return `.draft-${date.getFullYear()}${pad(date.getMonth() + 1)}-${pad(date.getDate())}${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
}
const daysAgo = (n) => new Date(Date.now() - n * DAY_MS)

test('sanitizeProjectDirName：中文名原样保留（用户可读）', () => {
  assert.equal(sanitizeProjectDirName('我的动画项目'), '我的动画项目')
  assert.equal(sanitizeProjectDirName('  少女与猫  '), '少女与猫')
})

test('sanitizeProjectDirName：非法字符替换为 -', () => {
  assert.equal(sanitizeProjectDirName('a:b?c*d"e|f<g>h'), 'a-b-c-d-e-f-g-h')
  assert.equal(sanitizeProjectDirName('a\\b'), 'a-b')
  assert.equal(sanitizeProjectDirName('x\u0000y'), 'x-y')
})

test('sanitizeProjectDirName：Windows 保留设备名加前缀', () => {
  assert.equal(sanitizeProjectDirName('CON'), 'project-CON')
  assert.equal(sanitizeProjectDirName('con.txt'), 'project-con.txt')
  assert.equal(sanitizeProjectDirName('COM1'), 'project-COM1')
  assert.equal(sanitizeProjectDirName('LPT9'), 'project-LPT9')
  // 普通词不受影响
  assert.equal(sanitizeProjectDirName('console'), 'console')
})

test('sanitizeProjectDirName：首尾点与空结果处理', () => {
  assert.equal(sanitizeProjectDirName('.hidden'), 'hidden')
  assert.equal(sanitizeProjectDirName('name.'), 'name')
  assert.equal(sanitizeProjectDirName('...'), 'project')
  assert.equal(sanitizeProjectDirName('///'), 'project')
  assert.equal(sanitizeProjectDirName(''), 'project')
})

test('sanitizeProjectDirName：UTF-8 字节截断（macOS 255 字节上限）', () => {
  const long = '画'.repeat(200) // 600 字节
  const result = sanitizeProjectDirName(long)
  assert.ok(Buffer.byteLength(result, 'utf8') <= 200, `字节数 ${Buffer.byteLength(result, 'utf8')}`)
  assert.ok(result.length > 0)
})

test('sanitizeProjectDirName：幂等', () => {
  const once = sanitizeProjectDirName('我的项目!x?y')
  assert.equal(sanitizeProjectDirName(once), once)
})

/** 真实 registry 集成：临时目录下建项目，断言磁盘目录 = 用户名。 */
async function withRegistry(run) {
  const root = await mkdtemp(join(tmpdir(), 'cs-registry-'))
  try {
    const registry = new ProjectRegistry(root)
    await run(registry, root)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

test('create：目录名 = 用户名（中文可读），assets 落盘，dir 字段正确', async () => {
  await withRegistry(async (registry, root) => {
    const project = await registry.create('我的动画')
    assert.equal(project.dir, join(root, 'projects', '我的动画'))
    assert.equal(await stat(join(project.dir, 'assets')).then(s => s.isDirectory()), true)
    // 路径 API 与 dir 字段一致（不再是 projects/<uuid>）
    assert.equal(registry.assetsDir(project.id), join(project.dir, 'assets'))
    assert.equal(registry.canvasFile(project.id), join(project.dir, 'canvas.json'))
    // 列表可读
    assert.equal((await registry.list()).length, 1)
  })
})

test('create：sanitize 碰撞（a?b 与 a*b 都变 a-b）追加后缀唯一化', async () => {
  await withRegistry(async (registry, root) => {
    const first = await registry.create('a?b')
    const second = await registry.create('a*b')
    assert.equal(first.dir, join(root, 'projects', 'a-b'))
    assert.equal(second.dir, join(root, 'projects', 'a-b-2'))
    // 磁盘上确实存在两个独立目录
    const dirs = await readdir(join(root, 'projects'))
    assert.deepEqual([...dirs].sort(), ['a-b', 'a-b-2'])
  })
})

test('create：同名（大小写不敏感）仍拒绝', async () => {
  await withRegistry(async (registry) => {
    await registry.create('动画')
    await assert.rejects(() => registry.create('动画'), /项目名已存在/)
  })
})

test('create：英文名大小写不敏感拒绝', async () => {
  await withRegistry(async (registry) => {
    await registry.create('My Project')
    await assert.rejects(() => registry.create('my project'), /项目名已存在/)
  })
})

test('重启后 dirOf 从 registry 记录解析（不依赖 id=目录名假设，兼容历史 UUID 目录）', async () => {
  await withRegistry(async (registry, root) => {
    const project = await registry.create('我的动画')
    // 模拟重启：新实例从磁盘加载 registry 文件，dirOf 必须用记录里的 dir 字段。
    const reloaded = new ProjectRegistry(root)
    await reloaded.list()
    assert.equal(reloaded.projectDir(project.id), join(root, 'projects', '我的动画'))
    assert.equal(reloaded.assetsDir(project.id), join(root, 'projects', '我的动画', 'assets'))
  })
})

test('CR-003：缓存未命中时回退路径越界（projectId=../x）直接拒绝，不穿目录', async () => {
  await withRegistry(async (registry, root) => {
    // 缓存未加载（新实例未 list()）时 dirOf 走回退分支；`../x` 必须被拦下，
    // 否则 writeFileAtomic 会把 canvas.json/skills.json 写到 projects 之外。
    const fresh = new ProjectRegistry(root)
    assert.throws(() => fresh.canvasFile('../escape'), (err) => err.code === 'CS-DEV-ERR' && err.devMessage.includes('非法项目目录引用'))
    assert.throws(() => fresh.assetsDir('..'), (err) => err.code === 'CS-DEV-ERR' && err.devMessage.includes('非法项目目录引用'))
    assert.throws(() => fresh.activeSkillsFile('../win'), (err) => err.code === 'CS-DEV-ERR' && err.devMessage.includes('非法项目目录引用'))
  })
})

test('CR-003：缓存未命中时合法 id 仍回退 projects/<id>（安全网语义不变）', async () => {
  await withRegistry(async (registry, root) => {
    const fresh = new ProjectRegistry(root)
    assert.equal(fresh.canvasFile('a1b2c3'), join(root, 'projects', 'a1b2c3', 'canvas.json'))
  })
})

// 2026-12-22：执行模式已移除，新项目 workflow 只含 state，不再有 mode；
// 构造函数也不再接受「默认执行模式 provider」。
test('create：新项目 workflow 只有 state=storyboarding，不含 mode 字段', async () => {
  await withRegistry(async (registry) => {
    const project = await registry.create('新项目')
    assert.equal(project.workflow?.state, 'storyboarding')
    assert.equal('mode' in (project.workflow ?? {}), false, 'workflow 不得再带 mode')
  })
})

test('list：旧记录里残留的 workflow.mode 读时被忽略（回放兼容）', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cs-registry-legacy-mode-'))
  try {
    // 直接写一份带 mode 的历史 projects.json，验证 list() 归一化后不再暴露 mode。
    const projectsDir = join(root, 'projects', '旧项目')
    await mkdir(projectsDir, { recursive: true })
    await writeFile(
      join(root, 'projects.json'),
      JSON.stringify({
        version: 1,
        projects: [{
          id: 'legacy-1',
          name: '旧项目',
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
          dir: projectsDir,
          workflow: { mode: 'auto', state: 'storyboarding' },
        }],
      }),
      'utf8',
    )
    const registry = new ProjectRegistry(root)
    const listed = await registry.list()
    const legacy = listed.find((item) => item.id === 'legacy-1')
    assert.ok(legacy, '旧项目必须仍可读')
    assert.equal(legacy.workflow?.state, 'storyboarding')
    assert.equal('mode' in (legacy.workflow ?? {}), false, '旧 mode 字段读时忽略')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

/** 造一个能通过 isCanvasNode 校验的节点（CV-172 用例专用）。 */
function canvasNode(fields) {
  return {
    x: 0, y: 0, width: 360, height: 220,
    createdAt: 1757000000000, origin: 'agent', sourceIds: [],
    ...fields,
  }
}

/**
 * CV-172 回归：**组节点必须能写进磁盘再读回来**。
 *
 * 背景（09-13 用真实项目 canvas.json 定位到）：isCanvasNode 的 kind 白名单漏了
 * 'group'，于是 normalizeCanvasDocument 在**读盘时**把 attachShotGroup 写出的组节点
 * 丢掉；writeCanvas 的 merge-protect 又基于同一条读路径，下一次写盘就把组**物理
 * 抹除**。后果是成员节点的 parentId 从此悬空 —— 同一分镜的产物各自新建
 * grp-<自己id> 的组，图层面板因为「父不存在」整行消失（实测 18 节点只渲染 11 行）。
 *
 * 这是「写了读不回」的静默 bug：画布上看不出异常，只有对着 readCanvas 的返回值
 * 断言才能钉住。故本用例必须保留。
 */
test('CV-172：组节点能落盘并读回（漏 group 会让成员 parentId 悬空）', async () => {
  await withRegistry(async (registry) => {
    const project = await registry.create('组节点回归')
    const shotCard = canvasNode({ id: 'shot-1', kind: 'text', title: '分镜 1 · 中景' })
    const keyframe = canvasNode({ id: 'kf-1', kind: 'image', url: '/canvas-studio/assets/kf1.png', parentId: 'grp-kf-1' })
    const group = canvasNode({ id: 'grp-kf-1', kind: 'group', title: '分镜 1 · 素材', zIndex: -1, sourceIds: ['shot-1'] })

    await registry.writeCanvas(project.id, [shotCard, keyframe, group])
    const back = await registry.readCanvas(project.id)
    const ids = back.nodes.map(node => node.id)

    assert.ok(ids.includes('grp-kf-1'), '组节点必须能读回（否则 parentId 悬空 + 图层面板丢行）')
    assert.equal(
      back.nodes.find(node => node.id === 'kf-1').parentId,
      'grp-kf-1',
      '成员的 parentId 必须指向一个真实存在的组',
    )
    assert.equal(
      ids.filter(id => id === 'grp-kf-1').length,
      1,
      '组不得被重复写入',
    )

    // 重复写盘（模拟客户端保存）也不能把组挤掉：merge-protect 的读路径同样要看得见组。
    await registry.writeCanvas(project.id, [shotCard, keyframe, group])
    const again = await registry.readCanvas(project.id)
    assert.ok(again.nodes.some(node => node.id === 'grp-kf-1'), '重复写盘后组仍在')
    assert.equal(again.nodes.length, 3, '节点数不得膨胀')
  })
})

/* ---------------------------------------------------------------------------
 * CV-260（行为级）：启动清扫不得回收**当月** draft 落点。
 *
 * 事故原文（真机日志 2026-09-29 21:17，用户截图前 2 分钟）：
 *   draft 清扫：回收 1 个未认领目录
 *   workspace-registry: cwd '…/projects/.draft-202609-2' does not resolve
 * 当月 draft 目录**天生满足**清扫的两条判据（registry 未认领 + 目录全空：认领
 * 发生在用户第一句话，assets/ 是认领后才补建），所以是每次启动必删，不是偶发。
 *
 * 2026-10 收窄（REQ-021 R001 后续拍板）：豁免机制从「当月基名」改为「目录龄
 * < 清扫窗口（REQ-021 定 7 天，CV-291 收紧为 1 天；铸名解析，退 mtime）+
 * 本运行 activeDraft 恒豁免」。当月落点依旧
 * 活下来（龄 ≈ 0），跨月残留是否回收改由**龄**决定 —— 下面用 utimes 把
 * mtime 拨老来构造「真老」与「看着老」（老格式名但龄不足）两路。
 * ------------------------------------------------------------------------- */
test('CV-260：清扫豁免当月 draft 落点（含 -2 顺延名），跨月空残留照旧回收', async () => {
  const { draftDirName } = await import('../lib/projects.js')
  const now = new Date()
  const current = draftDirName(now)
  // 相对当月算，避免「测试跑在 2020-01 就假绿」。
  const stale = draftDirName(new Date(now.getFullYear(), now.getMonth() - 2, 1))
  await withRegistry(async (registry, root) => {
    const projectsDir = join(root, 'projects')
    const live = [current, `${current}-2`]
    for (const name of [...live, stale]) {
      await mkdir(join(projectsDir, name), { recursive: true })
    }
    // 跨月残留拨老 30 天（收窄后按龄判定：新鲜的当月残留与真老的跨月残留分离）。
    await utimes(join(projectsDir, stale), daysAgo(30), daysAgo(30))
    const removed = await registry.sweepUnclaimedDraftDirs()
    assert.equal(removed, 1, '只应回收拨老后的跨月残留那一个（当月落点一个都不能删）')
    for (const name of live) {
      const alive = await stat(join(projectsDir, name)).then((s) => s.isDirectory()).catch(() => false)
      assert.equal(alive, true, `${name} 是当月首页落点，被清扫删掉首页就掉回 inert 冷启动态`)
    }
    const staleAlive = await stat(join(projectsDir, stale)).then(() => true).catch(() => false)
    assert.equal(staleAlive, false, '拨老 30 天的空 draft 残留应被回收（清扫本身的职责不能废）')
  })
})

test('CV-260：已认领或非空的当月目录本来就不该删（原有两条判据不得被豁免改坏）', async () => {
  const { draftDirName } = await import('../lib/projects.js')
  const now = new Date()
  const current = draftDirName(now)
  const stale = draftDirName(new Date(now.getFullYear(), now.getMonth() - 2, 1))
  await withRegistry(async (registry, root) => {
    const projectsDir = join(root, 'projects')
    await mkdir(join(projectsDir, current), { recursive: true })
    // 跨月但**非空**（拨老 30 天）→ 保守不删（会话/附件残留）——非空闸先于时间窗。
    await mkdir(join(projectsDir, stale), { recursive: true })
    await writeFile(join(projectsDir, stale, 'canvas.json'), '{}')
    await utimes(join(projectsDir, stale), daysAgo(30), daysAgo(30))
    const removed = await registry.sweepUnclaimedDraftDirs()
    assert.equal(removed, 0, '当月目录 + 老而未空的目录都不该被删')
  })
})

/* ---------------------------------------------------------------------------
 * 2026-10 收窄用例（REQ-021 R001 后续）：当月豁免 → 目录龄 < 清扫窗口 + activeDraft
 * 恒豁免。口径：已认领与非空 draft 永不清理（两道闸不动）；铸名含完整日期时间，
 * 龄从名内时刻算，解析失败退 stat.mtime。窗口自 CV-291 起为 **1 天**（原 7 天）。
 * ------------------------------------------------------------------------- */
test('收窄：2 天前的空未认领 draft（按铸名）被回收，20 小时前的保留（CV-291 窗口=1 天）', async () => {
  const old2 = draftDatedName(daysAgo(2))
  const fresh20h = draftDatedName(new Date(Date.now() - 20 * 3600_000))
  await withRegistry(async (registry, root) => {
    const projectsDir = join(root, 'projects')
    await mkdir(join(projectsDir, old2), { recursive: true })
    await mkdir(join(projectsDir, fresh20h), { recursive: true })
    const removed = await registry.sweepUnclaimedDraftDirs()
    assert.equal(removed, 1, '只回收 2 天前那个（1 天窗口内的不动）')
    const old2Alive = await stat(join(projectsDir, old2)).then(() => true).catch(() => false)
    const freshAlive = await stat(join(projectsDir, fresh20h)).then(() => true).catch(() => false)
    assert.equal(old2Alive, false, '2 天前的空未认领 draft 应被回收（用户拍板：启动清掉一天前的空目录）')
    assert.equal(freshAlive, true, '20 小时前的空未认领 draft 在 1 天窗口内，必须保留')
  })
})

/* ---------------------------------------------------------------------------
 * CV-291 复用优先（2026-10-09）：ensureDraftDir 铸新名前先采纳「未认领 + 全空 +
 * 龄 < 清扫窗口」的最新遗留 draft —— 解决「每启动一次就堆一个空 .draft- 目录」。
 * 稳态判据：反复「重置实例缓存 + 重新落点」（模拟跨运行）全程只产出 1 个目录。
 * ------------------------------------------------------------------------- */
test('CV-291：复用优先——采纳上次运行遗留的空未认领 draft，跨「启动」不新增目录', async () => {
  await withRegistry(async (registry, root) => {
    const projectsDir = join(root, 'projects')
    const leftover = draftDatedName(new Date(Date.now() - 3600_000))
    await mkdir(join(projectsDir, leftover), { recursive: true })
    const dir = await registry.ensureDraftDir()
    assert.equal(dir, join(projectsDir, leftover), '遗留空落点必须被直接采纳，而不是铸新名')
    // 清实例缓存 = 模拟下次启动（activeDraft 是实例态，跨运行必然未命中）。
    registry.activeDraft = undefined
    const again = await registry.ensureDraftDir()
    assert.equal(again, join(projectsDir, leftover), '再次落点仍应采纳同一目录')
    const entries = await readdir(projectsDir)
    const drafts = entries.filter((name) => name.startsWith('.draft-'))
    assert.equal(drafts.length, 1, `稳态下全程只应有 1 个空 draft 目录，实际: ${drafts.join(', ')}`)
  })
})

test('CV-291：非空 / 已认领 / 过期的遗留目录不采纳，照旧铸新名', async () => {
  await withRegistry(async (registry, root) => {
    const projectsDir = join(root, 'projects')
    // ① 非空遗留（上次运行落了附件但没发话认领）→ 非空闸挡住，可能藏会话残留。
    const nonEmpty = draftDatedName(new Date(Date.now() - 3600_000))
    await mkdir(join(projectsDir, nonEmpty), { recursive: true })
    await writeFile(join(projectsDir, nonEmpty, 'canvas.json'), '{}')
    // ② 过期遗留（龄 ≥ 1 天窗口）→ 落点补扫（CV-292）在 ensureDraftDir 入口先清掉，
    //    绝不会走到采纳分支（采纳只认龄 < 窗口的候选）。
    const stale = draftDatedName(daysAgo(3))
    await mkdir(join(projectsDir, stale), { recursive: true })
    const minted = await registry.ensureDraftDir()
    assert.notEqual(minted, join(projectsDir, nonEmpty), '非空目录不得被采纳')
    const staleAlive = await stat(join(projectsDir, stale)).then(() => true).catch(() => false)
    assert.equal(staleAlive, false, '过期（≥1 天）空目录应在落点补扫中被清掉，不得被采纳')
    assert.match(minted, /\.draft-\d{6}-\d{8}$/, '采纳不到时必须按秒铸新名（E-3 形态）')
    // ③ 已认领目录 → claimed 闸挡住（有项目语义，绝不挪用）。
    registry.activeDraft = undefined
    const claimedDir = join(projectsDir, draftDatedName(new Date(Date.now() - 7200_000)))
    await mkdir(claimedDir, { recursive: true })
    await registry.createClaimingDir('认领占位', claimedDir)
    const minted2 = await registry.ensureDraftDir()
    assert.notEqual(minted2, claimedDir, '已认领目录不得被采纳')
    assert.match(minted2, /\.draft-\d{6}-\d{8}$/, '认领后应落回复用/铸名逻辑，而不是绑回项目目录')
  })
})

/* ---------------------------------------------------------------------------
 * CV-292 落点补扫（2026-10-09）：registerStudioRoutes 的启动清扫早于「资产库位置」
 * hydration（扫到默认根、对自定义根用户静默 0），真正生效的清扫时机 = 首页落点
 * ensureDraftDir 入口（配置必然已生效），按 root 键控每进程至多一次。
 * ------------------------------------------------------------------------- */
test('CV-292：落点补扫按根去重——第一次落点清掉过期垃圾，同根第二次落点不再清', async () => {
  await withRegistry(async (registry, root) => {
    const projectsDir = join(root, 'projects')
    const junk = draftDatedName(daysAgo(3))
    await mkdir(join(projectsDir, junk), { recursive: true })
    await registry.ensureDraftDir() // 第一次落点 = 补扫时机（无需手动调 sweep）
    const junkAlive = await stat(join(projectsDir, junk)).then(() => true).catch(() => false)
    assert.equal(junkAlive, false, '第一次落点必须先补扫：3 天前空目录应被清掉')
    // 落点后再放一个过期垃圾：同根已扫过（sweptRoots 命中），不应再清。
    const junk2 = draftDatedName(daysAgo(4))
    await mkdir(join(projectsDir, junk2), { recursive: true })
    await registry.ensureDraftDir()
    const junk2Alive = await stat(join(projectsDir, junk2)).then(() => true).catch(() => false)
    assert.equal(junk2Alive, true, '同根每进程至多补扫一次，第二次落点不应重复清扫')
  })
})

test('收窄：activeDraft 恒豁免——8 天前的铸名落点只要本运行还绑着就不删', async () => {
  const old8 = draftDatedName(daysAgo(8))
  await withRegistry(async (registry, root) => {
    const projectsDir = join(root, 'projects')
    const dir = join(projectsDir, old8)
    await mkdir(dir, { recursive: true })
    // 实例态直塞（与 ensureDraftDir 写入的 { root, dir } 同形）：CV-260 事故的直接
    // 因是删了本运行刚绑定的落点 —— 该豁免必须先于一切时间判定。
    registry.activeDraft = { root, dir }
    const removed = await registry.sweepUnclaimedDraftDirs()
    assert.equal(removed, 0, '本运行 activeDraft 绑定的落点永不回收')
    const alive = await stat(dir).then(() => true).catch(() => false)
    assert.equal(alive, true, 'activeDraft 落点必须活下来')
  })
})

test('收窄：已认领的过期 draft 不删（认领即改名，认领目录照旧永不清理）', async () => {
  const old8 = draftDatedName(daysAgo(8))
  await withRegistry(async (registry, root) => {
    const projectsDir = join(root, 'projects')
    const dir = join(projectsDir, old8)
    await mkdir(dir, { recursive: true })
    // 走真实认领路径：CV-294 认领即 rename 成项目名 —— 断言改名后的目录活下来、
    // sweep 零动作（原 .draft- 路径已随改名消失，不存在误删面）。
    const project = await registry.createClaimingDir('过期认领项目', dir)
    assert.equal(project.dir, join(projectsDir, '过期认领项目'), '认领应已就地改名')
    const removed = await registry.sweepUnclaimedDraftDirs()
    assert.equal(removed, 0, '已认领项目目录永不清理')
    assert.equal(await stat(project.dir).then(() => true).catch(() => false), true, '认领目录必须活下来')
  })
})

/* ---------------------------------------------------------------------------
 * CV-294（方案 A）：认领时就地改名 —— draft 铸名（.draft-*）Finder 不可见、无语义，
 * 认领成功即 rename 成「项目名」；客户端按 project.dir 变化重建会话绑定（守卫见
 * tests/lobby-claim.test.mjs）。三个用例各守一面：正常改名 / 占用不吞对方 /
 * 改名失败回退原路径（认领不因改名失败而失败）。
 * ------------------------------------------------------------------------- */

test('CV-294：认领把 draft 目录就地 rename 成项目名，registry 按新路径登记', async () => {
  await withRegistry(async (registry, root) => {
    const projectsDir = join(root, 'projects')
    const draft = join(projectsDir, '.draft-209912-01000000')
    await mkdir(draft, { recursive: true })
    const project = await registry.createClaimingDir('我的新项目', draft)
    assert.equal(project.dir, join(projectsDir, '我的新项目'))
    assert.equal(await stat(join(projectsDir, '我的新项目', 'assets')).then(s => s.isDirectory()), true,
      'assets/ 必须在改名后的目录里')
    assert.equal(await stat(draft).then(() => true).catch(() => false), false,
      '原 draft 目录应已改名（磁盘上不再存在）')
    // 认领清掉落点缓存：下一次落点不会绑回项目目录。
    const minted = await registry.ensureDraftDir()
    assert.notEqual(minted, project.dir, '落点不得绑回已认领的项目目录')
    assert.match(minted, /\.draft-/, '落点应回落复用/铸名逻辑（.draft- 形态）')
  })
})

test('CV-294：目标目录名被占用（磁盘游离目录 / 大小写相同）追加 -2，不吞掉对方', async () => {
  await withRegistry(async (registry, root) => {
    const projectsDir = join(root, 'projects')
    // 占用者：不在 registry 的游离目录（只能靠 projects/ 磁盘扫描发现）。
    await mkdir(join(projectsDir, '我的项目'), { recursive: true })
    await writeFile(join(projectsDir, '我的项目', 'keep.txt'), 'x')
    const draft = join(projectsDir, '.draft-209912-02000000')
    await mkdir(draft, { recursive: true })
    const project = await registry.createClaimingDir('我的项目', draft)
    assert.equal(project.dir, join(projectsDir, '我的项目-2'), '占用时必须追加 -2 唯一化')
    assert.equal(await stat(join(projectsDir, '我的项目', 'keep.txt')).then(() => true).catch(() => false), true,
      '占用目录必须原样保留（rename 绝不能吞掉它）')
  })
})

test('CV-294：改名失败回退原路径登记，已认领的 .draft- 照旧受 claimed 闸保护', async () => {
  await withRegistry(async (registry, root) => {
    const projectsDir = join(root, 'projects')
    await mkdir(projectsDir, { recursive: true })
    // 目标名位置放同名**文件**：readdir 占用集只计目录 → rename 必失败 → 回退。
    await writeFile(join(projectsDir, '回退项目'), 'occupied')
    const draft = join(projectsDir, draftDatedName(daysAgo(8)))
    await mkdir(draft, { recursive: true })
    const project = await registry.createClaimingDir('回退项目', draft)
    assert.equal(project.dir, draft, 'rename 失败必须回退原 draft 路径登记（认领照常成功）')
    assert.equal(await stat(join(draft, 'assets')).then(s => s.isDirectory()), true,
      'assets/ 必须补建在实际登记的目录里')
    const removed = await registry.sweepUnclaimedDraftDirs()
    assert.equal(removed, 0, '回退路径仍是「已认领的 .draft-」—— claimed 闸必须保住')
    assert.equal(await stat(draft).then(() => true).catch(() => false), true)
  })
})

test('收窄：铸名解析失败退 mtime——老格式名 30 天的回收、新鲜的保留', async () => {
  await withRegistry(async (registry, root) => {
    const projectsDir = join(root, 'projects')
    // 老当月格式名（`.draft-202609-2` 形态）不含 ddHHmmss，解析必然失败 → 退 mtime。
    const staleOld = join(projectsDir, '.draft-202608-2')
    const freshOld = join(projectsDir, '.draft-202609-2')
    await mkdir(staleOld, { recursive: true })
    await mkdir(freshOld, { recursive: true })
    await utimes(staleOld, daysAgo(30), daysAgo(30))
    const removed = await registry.sweepUnclaimedDraftDirs()
    assert.equal(removed, 1, '老格式名按 mtime 判龄：30 天的回收，新鲜的保留')
    assert.equal(await stat(staleOld).then(() => true).catch(() => false), false, 'mtime 30 天的应被回收')
    assert.equal(await stat(freshOld).then(() => true).catch(() => false), true, 'mtime 新鲜的必须保留')
  })
})
