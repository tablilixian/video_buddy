/**
 * 模型网关纯函数单测（src/gateway.ts，方案 P4/CV-357）。
 *
 * 覆盖：行生成（available 过滤 + display_name 兜底）、配置合并（只动自己的行 /
 * 用户 provider 保留 / 空目录移除防复活 / providers 清空连键删）、目录指纹
 * （无变化不写）、凭据发布形状（credentialRef、空 token 不写）、目录缓存读写回环。
 *
 * 运行：corepack yarn workspace canvas-studio test:smoke
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  gatewayCatalogPath, gatewayFingerprint, gatewayProfile, gatewayProviderOf, gatewayRow,
  publishGatewayCredential, readGatewayCatalog, resolveModelInput, writeGatewayCatalog,
  GATEWAY_CREDENTIAL_REF, GATEWAY_DEFAULT_CONTEXT_WINDOW, GATEWAY_FALLBACK_MAX_OUTPUT_TOKENS,
  GATEWAY_IMAGE_INPUT_OVERRIDES, GATEWAY_MAX_OUTPUT_TOKENS, GATEWAY_MAX_REQUEST_IMAGE_BYTES,
  GATEWAY_MODEL_MAX_OUTPUT_TOKENS, GATEWAY_RETRY_POLICY, GATEWAY_ROUTE_NAME,
} from '../lib/gateway.js'
import { resolveRetryPolicy } from '@deepseek-ai/dsh-llm'
import {
  REASONING_EFFORT_OPTIONS, gatewayReasoningEfforts, reasoningEffortLabel,
} from '../lib/model-directory.js'
import {
  DEFAULT_MODEL_CAPACITY_TIER, MODEL_CAPACITY_TIER_IDS, MODEL_CAPACITY_TIERS,
  normalizeModelCapacityTier, resolveModelCapacity,
} from '../lib/model-capacity.js'

const catalogOf = (models) => ({ apiBaseUrl: 'http://business.test', models, updatedAt: '2026-10-22T00:00:00Z' })
const modelOf = (code, over = {}) => ({
  id: `id-${code}`, code, display_name: code.toUpperCase(), modality: 'text',
  capabilities: {}, entitled: true, available: true, endpoints: null, ...over,
})

test('gatewayRow + gatewayProfile：available 过滤、displayName 兜底、行形状', () => {
  const row = gatewayRow(catalogOf([
    modelOf('deepseek-flash'),
    modelOf('offline-model', { available: false }),
    modelOf('no-display-name', { display_name: '' }),
  ]))
  assert.deepEqual(row, {
    apiBaseUrl: 'http://business.test',
    models: [
      {
        code: 'deepseek-flash', displayName: 'DEEPSEEK-FLASH', input: ['text', 'image'],
        contextWindow: 524_288, maxTokens: 131_072,
      },
      {
        code: 'no-display-name', displayName: 'no-display-name', input: ['text'],
        contextWindow: 524_288, maxTokens: 32_768,
      },
    ],
  })
  // 全部不可用 → 无网关行（防已下线模型复活）。
  assert.equal(gatewayRow(catalogOf([modelOf('x', { available: false })])), null)
  assert.equal(gatewayRow(null), null)

  const profile = gatewayProfile(row)
  assert.deepEqual(profile, {
    displayName: 'DramaServer',
    apiKeyEnv: GATEWAY_CREDENTIAL_REF,
    api: 'openai-completions',
    baseURL: 'http://business.test/v1/llm',
    maxRequestImageBytes: 2 * 1024 * 1024,
    retryPolicy: GATEWAY_RETRY_POLICY,
    models: [
      {
        id: 'deepseek-flash', name: 'DEEPSEEK-FLASH', contextWindow: 524_288, maxTokens: 131_072, input: ['text', 'image'],
        reasoningEfforts: { minimal: 'none', low: 'low', medium: 'medium', high: 'high' },
        compat: { supportsReasoningEffort: true },
      },
      { id: 'no-display-name', name: 'no-display-name', contextWindow: 524_288, maxTokens: 32_768, input: ['text'] },
    ],
  })
})

test('网关模型行必须声明图像输入（目录标 text 也由实测覆盖表兜底）', () => {
  // 根因回归：index.ts 的 reconcile 用 gatewayProfile 整体覆盖 providers 行；
  // 模型行若不带 input，llm-pi-ai 回落到 defaultInput=[text]，
  // tool-fs/read-image.ts 的严格能力闸会拒收 read_image，本机 patch 也会被冲掉。
  const row = gatewayRow(catalogOf([modelOf('deepseek-flash')]))
  assert.deepEqual(row.models[0].input, ['text', 'image'])
  assert.deepEqual(gatewayProfile(row).models[0].input, ['text', 'image'])
  assert.ok(GATEWAY_IMAGE_INPUT_OVERRIDES.has('deepseek-flash'))
})

test('resolveModelInput：目录声明优先，未命中覆盖表保持纯文本', () => {
  assert.deepEqual(resolveModelInput(modelOf('plain-x')), ['text'])
  assert.deepEqual(
    resolveModelInput(modelOf('vision-x', { capabilities: { inputs: ['text', 'image'] } })),
    ['text', 'image'],
  )
  assert.deepEqual(resolveModelInput(modelOf('image-only', { modality: 'image' })), ['text', 'image'])
  // 脏目录不炸，也不凭空获得图像能力。
  assert.deepEqual(resolveModelInput(modelOf('dirty', { capabilities: { inputs: 'image' } })), ['text'])
})

test('目录指纹纳入 input：能力变化必须触发 reconcile', () => {
  const textOnly = gatewayRow(catalogOf([modelOf('vision-x', { capabilities: { inputs: ['text'] } })]))
  const withImage = gatewayRow(catalogOf([modelOf('vision-x', { capabilities: { inputs: ['text', 'image'] } })]))
  assert.notEqual(gatewayFingerprint(textOnly), gatewayFingerprint(withImage))
})

test('模型行输出上限逐模型对齐 2026-12-26 实测：deepseek 393216 / agnes 65536 / 未知兜底 32768', () => {
  assert.equal(GATEWAY_MAX_OUTPUT_TOKENS, 393_216)
  assert.equal(GATEWAY_FALLBACK_MAX_OUTPUT_TOKENS, 32_768)
  assert.deepEqual(GATEWAY_MODEL_MAX_OUTPUT_TOKENS, {
    'deepseek-flash': 393_216,
    'agnes-flash': 65_536,
  })
  const profile = gatewayProfile(gatewayRow(catalogOf([
    modelOf('deepseek-flash', { context_window: 1_000_000 }),
    modelOf('agnes-flash', { context_window: 512_000 }),
    modelOf('unknown-flash'),
    // 未来目录若开始返回 max_output_tokens：按目录值生效，并夹在网关级上限内。
    modelOf('declared-small', { max_output_tokens: 12_345 }),
    modelOf('declared-too-big', { max_output_tokens: 999_999 }),
  ]), 'max'))
  const byId = Object.fromEntries(profile.models.map((model) => [model.id, model]))
  assert.equal(byId['deepseek-flash'].maxTokens, 393_216)
  assert.equal(byId['deepseek-flash'].contextWindow, 1_000_000)
  assert.equal(byId['agnes-flash'].maxTokens, 65_536)
  assert.equal(byId['agnes-flash'].contextWindow, 512_000)
  assert.equal(byId['unknown-flash'].maxTokens, 32_768)
  assert.equal(byId['declared-small'].maxTokens, 12_345)
  assert.equal(byId['declared-too-big'].maxTokens, GATEWAY_MAX_OUTPUT_TOKENS)
  // compaction-basic 会用 contextWindow - reservedCompletionTokens - headroom(65536) 算压力预算，
  // 输出预留必须显著小于上下文窗口，否则每次自动压缩都会抛配置错误。
  for (const model of profile.models) {
    assert.ok(
      model.contextWindow - model.maxTokens > 65_536,
      `${model.id} 的上下文窗口必须容纳输出预留与压缩 headroom`,
    )
  }
})

test('上下文窗口优先取目录 context_window，缺失或脏值回落 1M 兜底并纳入指纹', () => {
  assert.equal(GATEWAY_DEFAULT_CONTEXT_WINDOW, 1_000_000)
  const row = gatewayRow(catalogOf([
    modelOf('deepseek-flash', { context_window: 1_000_000 }),
    modelOf('agnes-flash', { context_window: 512_000 }),
    modelOf('missing', {}),
    modelOf('zero', { context_window: 0 }),
    modelOf('fraction', { context_window: 1.5 }),
  ]), 'max')
  assert.deepEqual(row.models.map((model) => [model.code, model.contextWindow]), [
    ['deepseek-flash', 1_000_000],
    ['agnes-flash', 512_000],
    ['missing', 1_000_000],
    ['zero', 1_000_000],
    ['fraction', 1_000_000],
  ])
  const changed = gatewayRow(catalogOf([modelOf('deepseek-flash', { context_window: 512_000 })]), 'max')
  const original = gatewayRow(catalogOf([modelOf('deepseek-flash', { context_window: 1_000_000 })]), 'max')
  assert.notEqual(gatewayFingerprint(changed), gatewayFingerprint(original))
})

test('模型能力档位：默认 standard，三档逐模型取 min，换档改变指纹', () => {
  assert.equal(DEFAULT_MODEL_CAPACITY_TIER, 'standard')
  assert.deepEqual(MODEL_CAPACITY_TIER_IDS, ['saver', 'standard', 'max'])
  assert.equal(MODEL_CAPACITY_TIERS.length, 3)
  assert.equal(normalizeModelCapacityTier('saver'), 'saver')
  assert.equal(normalizeModelCapacityTier('dirty-value'), DEFAULT_MODEL_CAPACITY_TIER)
  assert.deepEqual(resolveModelCapacity({ contextWindow: 512_000, maxTokens: 65_536 }, 'saver'), {
    contextWindow: 262_144, maxTokens: 65_536,
  })
  assert.deepEqual(resolveModelCapacity({ contextWindow: 512_000, maxTokens: 65_536 }, 'standard'), {
    contextWindow: 512_000, maxTokens: 65_536,
  })
  assert.deepEqual(resolveModelCapacity({ contextWindow: 1_000_000, maxTokens: 393_216 }, 'max'), {
    contextWindow: 1_000_000, maxTokens: 393_216,
  })

  const catalog = catalogOf([
    modelOf('deepseek-flash', { context_window: 1_000_000 }),
    modelOf('agnes-flash', { context_window: 512_000 }),
    modelOf('unknown-flash'),
  ])
  const rowOf = (tier) => Object.fromEntries(gatewayRow(catalog, tier).models.map((model) => [model.code, model]))
  const saver = rowOf('saver')
  const standard = rowOf('standard')
  const max = rowOf('max')
  assert.deepEqual([saver['deepseek-flash'].contextWindow, saver['deepseek-flash'].maxTokens], [262_144, 65_536])
  assert.deepEqual([standard['deepseek-flash'].contextWindow, standard['deepseek-flash'].maxTokens], [524_288, 131_072])
  assert.deepEqual([max['deepseek-flash'].contextWindow, max['deepseek-flash'].maxTokens], [1_000_000, 393_216])
  // agnes 输出上限 64K：三档都跟随模型上限；上下文在节省档被截到 256K，标准/最大档跟随模型上限 512K。
  assert.deepEqual([saver['agnes-flash'].contextWindow, saver['agnes-flash'].maxTokens], [262_144, 65_536])
  assert.deepEqual([standard['agnes-flash'].contextWindow, standard['agnes-flash'].maxTokens], [512_000, 65_536])
  assert.deepEqual([max['agnes-flash'].contextWindow, max['agnes-flash'].maxTokens], [512_000, 65_536])
  assert.deepEqual([saver['unknown-flash'].contextWindow, saver['unknown-flash'].maxTokens], [262_144, 32_768])
  assert.deepEqual([standard['unknown-flash'].contextWindow, standard['unknown-flash'].maxTokens], [524_288, 32_768])
  assert.deepEqual([max['unknown-flash'].contextWindow, max['unknown-flash'].maxTokens], [1_000_000, 32_768])

  // 档位变化必须反映到指纹，否则设置页切换后 reconcile 会误判「无变化」不写网关行。
  assert.notEqual(gatewayFingerprint(gatewayRow(catalog, 'saver')), gatewayFingerprint(gatewayRow(catalog, 'standard')))
  assert.notEqual(gatewayFingerprint(gatewayRow(catalog, 'standard')), gatewayFingerprint(gatewayRow(catalog, 'max')))
  // 每个模型在每档下都必须给 compaction 留下正压力预算（窗口 - 输出 - 64K headroom > 0）。
  for (const tier of ['saver', 'standard', 'max']) {
    for (const model of gatewayRow(catalog, tier).models) {
      assert.ok(model.contextWindow - model.maxTokens > 65_536, `${tier}/${model.code} 必须容纳输出预留与压缩 headroom`)
    }
  }
})

test('网关 provider 必须带 maxRequestImageBytes < 网关 4 MiB 整包上限（413 事故回归）', () => {
  // 2026-11-05 实测：DramaServer /v1/llm 请求体上限精确 4194304 B，超出即
  // 413 INVALID_REQUEST（终态，image-offload 不接管 → 会话永久卡死）。
  // 本地图片预算必须先于网关触发 IMAGE_OFFLOAD_REQUIRED 自愈。
  const profile = gatewayProfile(gatewayRow(catalogOf([modelOf('deepseek-flash')])))
  assert.equal(GATEWAY_MAX_REQUEST_IMAGE_BYTES, 2 * 1024 * 1024)
  assert.equal(profile.maxRequestImageBytes, GATEWAY_MAX_REQUEST_IMAGE_BYTES)
  assert.ok(
    profile.maxRequestImageBytes < 4 * 1024 * 1024,
    '图片预算必须低于网关 4 MiB 整体请求体上限',
  )
  // 常量变化必须反映到指纹，否则 reconcile 门挡住、老安装不重写网关行。
  assert.ok(gatewayFingerprint(gatewayRow(catalogOf([modelOf('deepseek-flash')]))).includes('"maxRequestImageBytes":'))
})

test('J2 重试策略：AUTH 可重试、10s→40s×4、上游能解析、纳入指纹', () => {
  const profile = gatewayProfile(gatewayRow(catalogOf([modelOf('deepseek-flash')])))
  assert.deepEqual(profile.retryPolicy, GATEWAY_RETRY_POLICY)

  // 默认 5 个码必须一起带上：上游是**整体替换**语义，漏了就把瞬时重试关掉了。
  assert.deepEqual([...GATEWAY_RETRY_POLICY.retryableCodes].sort(), [
    'AUTH', 'EMPTY_RESPONSE', 'RATE_LIMIT', 'SERVER', 'TIMEOUT', 'TRANSPORT',
  ])
  assert.equal(GATEWAY_RETRY_POLICY.maxRetries, 4)
  assert.ok(GATEWAY_RETRY_POLICY.backoff.initialDelayMs <= GATEWAY_RETRY_POLICY.backoff.maxDelayMs)

  // 形状必须能被上游解析器接受（否则 provider 注册时直接抛，整个网关不可用）。
  const resolved = resolveRetryPolicy(profile.retryPolicy, 'test.gateway')
  assert.equal(resolved.mode, 'normal')
  assert.equal(resolved.maxRetries, 4)
  assert.ok(resolved.retryableCodes.includes('AUTH'))
  assert.equal(resolved.initialDelayMs, 10_000)
  assert.equal(resolved.maxDelayMs, 40_000)

  // 指纹不含策略时，登录路径 reconcile 会跳过重写（§10.2）——必须纳入。
  assert.ok(gatewayFingerprint(gatewayRow(catalogOf([modelOf('deepseek-flash')]))).includes('"retryPolicy"'))
  // 存量网关行（无 retryPolicy）与新 profile 深比较必须不等，启动路径才会重写。
  const legacy = { ...profile }
  delete legacy.retryPolicy
  assert.notDeepEqual(legacy, profile)
})

test('gatewayProviderOf + 指纹：无变化不写的判据', () => {
  const profile = gatewayProfile(gatewayRow(catalogOf([modelOf('deepseek-flash')])))
  // settings.mutate 落行后的形状：providers 表下挂网关行。
  const config = { providers: { [GATEWAY_ROUTE_NAME]: profile, 'my-local-llm': { api: 'openai-completions' } } }
  assert.equal(gatewayProviderOf(config), config.providers[GATEWAY_ROUTE_NAME])
  assert.equal(gatewayProviderOf(undefined), undefined)

  const row = gatewayRow(catalogOf([modelOf('deepseek-flash')]))
  const same = gatewayRow(catalogOf([modelOf('deepseek-flash')]))
  const changed = gatewayRow(catalogOf([modelOf('deepseek-flash'), modelOf('deepseek-v3.2')]))
  assert.equal(gatewayFingerprint(row), gatewayFingerprint(same))
  assert.notEqual(gatewayFingerprint(row), gatewayFingerprint(changed))
  assert.equal(gatewayFingerprint(null), '')
})

test('思考档位：关闭思考映射到 none、不用 off、只作用于实测模型、纳入指纹', () => {
  const map = gatewayReasoningEfforts()
  // 关键回归：llm-pi-ai adapter.ts:132 对 effort==='off' 直接省略 reasoning 选项，
  // wire 值到不了请求。因此「关闭思考」必须挂在非 off 档位（minimal → none）。
  assert.equal(map.minimal, 'none', '网关实测 reasoning_effort=none ⇒ reasoning_tokens=0')
  assert.equal(map.off, undefined, '绝不声明 off（选了等于没选）')
  assert.ok(Object.keys(map).length >= 2, '至少声明一个非 off 档位，否则 resolveModelReasoning 校验失败')
  for (const option of REASONING_EFFORT_OPTIONS) {
    if (option.level !== '' && option.wire !== null) {
      assert.equal(map[option.level], option.wire, `设置页 ${option.label} 与 profile 档位必须同源`)
    }
  }
  assert.match(reasoningEffortLabel('off'), /自定义/, '旧文本框遗留的非法值必须显式回显，不能静默吞掉')

  const row = gatewayRow(catalogOf([modelOf('deepseek-flash'), modelOf('other-flash')]))
  const profile = gatewayProfile(row)
  assert.deepEqual(profile.models[0].reasoningEfforts, map)
  assert.equal(profile.models[0].compat.supportsReasoningEffort, true)
  assert.equal(profile.models[1].reasoningEfforts, undefined, '未实测模型不得被标成 reasoning model')
  assert.ok(gatewayFingerprint(row).includes('"reasoningEfforts"'), '档位表变化必须触发 reconcile 重写网关行')
})

test('publishGatewayCredential：credentialRef 包装 + 空 token / 无服务不写', async () => {
  const seen = []
  const sink = { set: async (ref, value) => { seen.push({ ref, value }) } }
  assert.equal(await publishGatewayCredential(sink, (name) => `ref:${name}`, 'token-1'), true)
  assert.deepEqual(seen, [{ ref: `ref:${GATEWAY_CREDENTIAL_REF}`, value: 'token-1' }])
  assert.equal(await publishGatewayCredential(sink, (n) => n, ''), false)
  assert.equal(await publishGatewayCredential(undefined, (n) => n, 'token-2'), false)
  assert.equal(seen.length, 1)
})

test('目录缓存：写读回环 + 0600 + 非法输入删文件', () => {
  const home = mkdtempSync(join(tmpdir(), 'cs-gateway-'))
  try {
    const written = writeGatewayCatalog(home, catalogOf([modelOf('deepseek-flash')]))
    assert.equal(written.apiBaseUrl, 'http://business.test')
    assert.equal(statSync(gatewayCatalogPath(home)).mode & 0o777, 0o600)
    const loaded = readGatewayCatalog(home)
    assert.equal(loaded.models[0].code, 'deepseek-flash')

    // 无效目录（无 code）→ 删缓存文件并返回 null。
    writeGatewayCatalog(home, { apiBaseUrl: 'http://business.test', models: [{ id: 'x' }] })
    assert.equal(existsSync(gatewayCatalogPath(home)), false)
    assert.equal(readGatewayCatalog(home), null)

    // 损坏文件 → null 不抛。
    writeFileSync(gatewayCatalogPath(home), '{oops', 'utf8')
    assert.equal(readGatewayCatalog(home), null)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})
