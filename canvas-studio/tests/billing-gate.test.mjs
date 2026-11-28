/**
 * 计费拦截（G1 余额闸 + B4 quote 硬闸）——行为守卫（2026-11-27 审查 P0-1/P1-6）。
 *
 * 钉四件事：
 * 1. **纯判定**：`billableBalanceVerdict` / `quoteOverBalanceVerdict` 的 fail-open 边界
 *    （null 余额、NaN、刚好够、预估失败）逐条锁死；
 * 2. **契约名单**：`BILLING_TOOL_NAMES` 与「实际会走带报价生成链的工具」集合相等——
 *    新增消耗型工具不登记即红（反向变异靶：从集合删一个名字必须红）；
 * 3. **接线行为**（不看源码文本）：`wrapStudioToolDefinition` 对消耗型工具在
 *    `execute` **之前**抛 CS-BILL-001 —— 断言 execute spy **零调用**（拒收先于副作用）；
 *    非消耗型工具（upload_image 一类）余额为 0 照常放行；
 * 4. **B4 共用实现**：`assertQuoteWithinBalance` 抛 CS-BILL-002（图像与 video 车道
 *    共用的那一个）。
 *
 * 反向变异验证（改完必须恢复）：
 * - 注释掉 `tool-error-boundary.ts` wrap 里的 `assertBillableBalance()` 行 → 用例 3 全红；
 * - 从 `BILLING_TOOL_NAMES` 删掉 `video_generate` → 契约名单用例红。
 *
 * 运行：corepack yarn workspace canvas-studio test:smoke
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  BILLING_TOOL_NAMES,
  assertBillableBalance,
  assertQuoteWithinBalance,
  billableBalanceVerdict,
  isBillingTool,
  quoteOverBalanceVerdict,
} from '../lib/billing-gate.js'
import { wrapStudioToolDefinition } from '../lib/tool-error-boundary.js'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { mkdtemp, rm } from 'node:fs/promises'
import { readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { ProjectRegistry } from '../lib/projects.js'
import { generateAsset } from '../lib/generate.js'
import {
  installAccountState, notifyAuthCleared, refreshCredits,
} from '../lib/account-state.js'
import { setAuthSession, clearAuthSession, setDramaAuthRequired } from '../lib/auth-session.js'

// ── 夹具 ─────────────────────────────────────────────────────────────────────

const balanceOf = (available, frozen = 0, currency = 'CNY') => ({
  available_balance: available, frozen_balance: frozen, currency, lots: null,
})

function stubFetch(handler) {
  const calls = []
  const original = globalThis.fetch
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init })
    return handler(url, init, calls)
  }
  return { calls, restore: () => { globalThis.fetch = original } }
}

function installCreditsDeps() {
  installAccountState({
    enabled: () => true,
    businessApiBase: () => 'http://business.test',
    device: { deviceId: () => 'dev-1', platform: () => 'darwin', appVersion: () => '1.0.0' },
    log: { info() {}, warn() {} },
    onSessionToken: () => {},
    onCatalogChanged: () => {},
  })
}

function signIn(token = 'tok-billing') {
  setAuthSession({ accessToken: token, expiresAt: null, userId: 'u-1', email: null })
}

function resetAll() {
  clearAuthSession()
  notifyAuthCleared()
  setDramaAuthRequired(false)
}

/** 把余额灌进 account-state 缓存（真打 stub 过 refreshCredits，与生产同路径）。 */
async function seedBalance(available) {
  installCreditsDeps()
  signIn()
  const stub = stubFetch(async () => new Response(JSON.stringify(balanceOf(available)), {
    status: 200, headers: { 'content-type': 'application/json' },
  }))
  try {
    await refreshCredits(true)
    assert.equal(stub.calls.length, 1, '余额必须真的从接口读一次')
  } finally {
    stub.restore()
  }
}

/** 最小工具定义（wrapStudioToolDefinition 只吃 name/parameters/execute 三件）。 */
function fakeTool(name, execute) {
  return {
    name,
    description: 'billing-gate 测试工具',
    parameters: { type: 'object', properties: { prompt: { type: 'string' } }, required: ['prompt'] },
    output: { schema: { type: 'object' }, render: () => [] },
    execute,
  }
}

/** 执行一条 wrap 过的工具，返回 `{ ok, code, executed }`。 */
async function callWrapped(name) {
  let executed = 0
  const wrapped = wrapStudioToolDefinition(fakeTool(name, async () => {
    executed += 1
    return { ok: true }
  }))
  try {
    await wrapped.execute({ prompt: 'hi' }, {})
    return { ok: true, code: null, executed }
  } catch (cause) {
    return { ok: false, code: cause?.code ?? null, executed, cause }
  }
}

// ── 1. 纯判定 ────────────────────────────────────────────────────────────────

test('billableBalanceVerdict：只拦「确定读到余额 ≤ 0」，其余 fail-open', () => {
  assert.equal(billableBalanceVerdict(null), null, '从未读到 / 未登录 ⇒ 放行')
  assert.equal(billableBalanceVerdict(balanceOf(1)), null, '余额 > 0 ⇒ 放行')
  assert.equal(billableBalanceVerdict(balanceOf(0.0001)), null, '一厘钱也是钱，放行')
  assert.equal(billableBalanceVerdict(balanceOf(NaN)), null, '服务端字段异常不归用户承担')
  assert.equal(billableBalanceVerdict(balanceOf(Infinity)), null, '同上')

  const zero = billableBalanceVerdict(balanceOf(0, 5))
  assert.deepEqual(zero, { balance: '0', frozen: '5', currency: 'CNY' }, '余额归零必须拦')
  const negative = billableBalanceVerdict(balanceOf(-3.5))
  assert.equal(negative.balance, '-3', '欠费同样拦（formatCredits 截整显示）')
})

test('quoteOverBalanceVerdict：预估 > 余额才拦；刚好够 / 报价失败一律放行', () => {
  assert.equal(quoteOverBalanceVerdict(null, balanceOf(10)), null, '报价 fail-open：最终以创建响应为准')
  assert.equal(quoteOverBalanceVerdict(5, null), null, '余额读不到 ⇒ 放行')
  assert.equal(quoteOverBalanceVerdict(5, balanceOf(10)), null, '预估 < 余额 ⇒ 放行')
  assert.equal(quoteOverBalanceVerdict(10, balanceOf(10)), null, '刚好够必须放行（严格大于才拦）')
  assert.equal(quoteOverBalanceVerdict(5, balanceOf(NaN)), null, '余额异常 ⇒ 放行')

  const over = quoteOverBalanceVerdict(21.1354, balanceOf(10))
  assert.deepEqual(over, { estimated: '21.1354', available: '10' }, '预估超余额必须拦，四位小数展示')
})

// ── 2. 契约名单 ──────────────────────────────────────────────────────────────

test('CV-479：HTTP 生成路由必须前置 G1（源码接线守卫——删那一行即红）', () => {
  const source = readFileSync(fileURLToPath(new URL('../src/routes.ts', import.meta.url)), 'utf8')
  assert.match(
    source, /isBillingTool\(body\.tool\)\) assertBillableBalance\(\)/u,
    'routes.ts 的 /canvas-studio/generate 处理器必须在 generateAsset 之前拦 G1（画布「重试」按钮的付费入口）',
  )
  const generateSource = readFileSync(fileURLToPath(new URL('../src/generate.ts', import.meta.url)), 'utf8')
  assert.match(
    generateSource, /if \(isBillingTool\(tool\)\) assertBillableBalance\(\)/u,
    'generate.ts 的 generateAsset 分派口必须有兜底 G1（覆盖绕过 wrap 的直调）',
  )
})

test('BILLING_TOOL_NAMES 契约要点：非消耗工具不在名单 / VL 在名单（qc_shot 教训）', () => {
  assert.equal(isBillingTool('qc_shot'), true, 'CV-478：qc_shot 走真付费 image2vl（视频镜头最多 3N 笔），漏登记 = 余额 0 照跑烧钱')
  assert.equal(isBillingTool('upload_image'), false, '上传参考图不花积分，不能被余额拦')
  assert.equal(isBillingTool('look_card'), false, 'look_card 只登记不生成')
  assert.equal(isBillingTool('render_composition'), false, '本地渲染不走业务生成链')
  assert.equal(isBillingTool('image2vl'), true, 'VL 价目表有真价（4 分 flat），是消耗型')
})

// ── CV-478：派生守卫（替换旧的「硬编码名单副本」假守卫） ─────────────────────
// 旧守卫断言 BILLING_TOOL_NAMES 等于一份手抄数组——只能抓「删名字」，抓不到
// 「漏登记」（qc_shot 漏登记长期存活、上一轮审查也没发现的结构性原因）。
// 派生守卫反向推导：扫 host-tools*.ts 每个 defineTool 块，凡触达付费入口标识符
// 的工具必须在名单内（豁免必须显式列出 + 理由）。

const PAID_ENTRY_IDENTIFIERS = [
  'runBusinessGenerationTask', 'businessRun', 'generateSpeech', 'generateMusic',
  'analyzeImage', 'runVideoShotQc', 'runShotQc',
]
const DERIVED_EXEMPT = new Set([]) // 目前无豁免；要豁免必须在这里写工具名 + 一行理由

function stripCommentsAndStrings(text) {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/\/\/[^\n]*/g, ' ')
    .replace(/'(?:[^'\\]|\\.)*'/g, "''")
    .replace(/"(?:[^"\\]|\\.)*"/g, '""')
    .replace(/`(?:[^`\\]|\\.)*`/g, '``')
}

test('派生守卫：host-tools*.ts 触达付费入口的工具必须全部登记（删 qc_shot 登记即红）', () => {
  const srcRoot = fileURLToPath(new URL('../src', import.meta.url))
  const files = readdirSync(srcRoot).filter((f) => /^host-tools.*\.ts$/.test(f))
  assert.ok(files.includes('host-tools.ts'), '扫描面必须含主工具文件')
  const offenders = []
  for (const file of files) {
    const code = stripCommentsAndStrings(readFileSync(join(srcRoot, file), 'utf8'))
    for (const chunk of code.split('defineTool(').slice(1)) {
      const name = /name:\s*'([a-z0-9_]+)'/.exec(chunk)?.[1]
      if (name === undefined || BILLING_TOOL_NAMES.has(name) || DERIVED_EXEMPT.has(name)) continue
      if (PAID_ENTRY_IDENTIFIERS.some((id) => new RegExp(`\\b${id}\\b`).test(chunk))) offenders.push(`${file}: ${name}`)
    }
  }
  assert.deepEqual(offenders, [],
    `以下工具触达付费入口却未登记 BILLING_TOOL_NAMES（余额见底后照跑烧钱）：\n${offenders.join('\n')}`)
})

// ── CV-479：generateAsset 分派口直调过闸（第二个调用点；路由层同一实现点的第三调用点）──

test('CV-479：余额 0 直调 generateAsset（付费 tool）⇒ CS-BILL-001 且未发起任何请求', async () => {
  resetAll()
  const root = await mkdtemp(join(tmpdir(), 'cs-billing-ga-'))
  try {
    setDramaAuthRequired(true)
    await seedBalance(0)
    const registry = new ProjectRegistry(root)
    const project = await registry.create('billing-ga-test')
    const stub = stubFetch(async () => new Response('{"ok":true}', { status: 200, headers: { 'content-type': 'application/json' } }))
    try {
      await assert.rejects(
        () => generateAsset(registry, 'image_generate', project.id, { prompt: '测试' }, undefined),
        (error) => error.code === 'CS-BILL-001',
        '分派口兜底必须拦（直调不走 wrap）',
      )
      const paid = stub.calls.filter((c) => !String(c.url).includes('/billing/'))
      assert.equal(paid.length, 0, `闸必须先于任何业务请求：${JSON.stringify(paid.map((c) => c.url))}`)
    } finally {
      stub.restore()
    }
  } finally {
    await rm(root, { recursive: true, force: true }).catch(() => {})
    resetAll()
  }
})

test('CV-479：余额 0 直调 generateAsset（非消耗 tool）⇒ 放行（名单外不误伤）', async () => {
  resetAll()
  const root = await mkdtemp(join(tmpdir(), 'cs-billing-ga2-'))
  try {
    setDramaAuthRequired(true)
    await seedBalance(0)
    const registry = new ProjectRegistry(root)
    const project = await registry.create('billing-ga2-test')
    // extract_last_frame 不在名单（本地 ffmpeg 产物回放）——走旁路分流，闸放行
    await assert.rejects(
      () => generateAsset(registry, 'extract_last_frame', project.id, {}, undefined),
      (error) => error.code !== 'CS-BILL-001',
      '非消耗工具不许被 G1 拦（错误可以是其它业务原因）',
    )
  } finally {
    await rm(root, { recursive: true, force: true }).catch(() => {})
    resetAll()
  }
})

// ── 3. 接线行为：wrap execute 前置拦 G1 ──────────────────────────────────────

test('wrap 接线：余额为 0 ⇒ 消耗型工具抛 CS-BILL-001 且 execute 零调用', async () => {
  resetAll()
  try {
    setDramaAuthRequired(true)
    await seedBalance(0)
    const result = await callWrapped('video_generate')
    assert.equal(result.ok, false, '余额见底必须拦')
    assert.equal(result.code, 'CS-BILL-001')
    assert.equal(result.executed, 0, '拒收先于 execute —— 一次生成都不该发起（反向变异靶）')
  } finally {
    resetAll()
  }
})

test('wrap 接线：余额为 0 ⇒ 非消耗型工具照常放行（上传不该被余额拦）', async () => {
  resetAll()
  try {
    setDramaAuthRequired(true)
    await seedBalance(0)
    const result = await callWrapped('upload_image')
    assert.equal(result.ok, true, '「上传参考图本身不花积分」——余额 0 也要能传')
    assert.equal(result.executed, 1)
  } finally {
    resetAll()
  }
})

test('wrap 接线：余额 > 0 ⇒ 消耗型工具正常进 execute', async () => {
  resetAll()
  try {
    setDramaAuthRequired(true)
    await seedBalance(7.5)
    const result = await callWrapped('image_generate')
    assert.equal(result.ok, true)
    assert.equal(result.executed, 1)
  } finally {
    resetAll()
  }
})

test('wrap 接线：本地模式（鉴权开关关闭）不设闸', async () => {
  resetAll()
  try {
    setDramaAuthRequired(false)
    // 即使余额缓存里是 0 —— 本地模式没有钱包，门禁无从判起。
    await seedBalance(0)
    const result = await callWrapped('video_generate')
    assert.equal(result.ok, true, '本地模式放行')
    assert.equal(result.executed, 1)
  } finally {
    resetAll()
  }
})

// ── 4. B4 共用实现 ───────────────────────────────────────────────────────────

test('assertQuoteWithinBalance：预估超余额抛 CS-BILL-002，其余放行', async () => {
  resetAll()
  try {
    setDramaAuthRequired(true)
    await seedBalance(10)
    assert.doesNotThrow(() => assertQuoteWithinBalance(10), '刚好够放行')
    assert.doesNotThrow(() => assertQuoteWithinBalance(null), '报价 fail-open')
    try {
      assertQuoteWithinBalance(30)
      assert.fail('预估 30 > 余额 10 必须抛')
    } catch (cause) {
      assert.equal(cause?.code, 'CS-BILL-002', `抛的是 CanvasStudioError（.code），实际：${String(cause)}`)
    }
  } finally {
    resetAll()
  }
})
