/**
 * 模型网关（DramaServer 的 LLM Gateway → DSH 的模型 Provider；方案 P4，CV-357）。
 *
 * DramaServer 的 `/v1/llm` 声明成一条手写网关路由（`llm-pi-ai` 的
 * `openai-completions` 协议），凭据用凭据引用 `CANVAS_STUDIO_GATEWAY_TOKEN`，由
 * Host 在会话推送时写入凭据存储（存的值优先于环境，下一次请求即生效，不需要重启）。
 *
 * 路由需要一份非空模型目录，目录来自 DramaServer 的 `/v1/models`。登录后取到过
 * 目录就缓存到 `<DSH_HOME>/canvas-studio/gateway-catalog.json`，下次启动据此生成
 * 路由；没登录过就没有 DramaServer 模型可选（其余功能不受影响）。
 *
 * 纯函数平移自 reelsbuddy-desktop `src/host/studio/gateway.ts`；落行走宿主
 * `settings.mutate`（桌面「模型」页同一条写路径，llm-pi-ai volatile 热重注册），
 * reconcile 装配在 `src/index.ts`。
 */
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { CatalogModel } from './drama-management.js'
import { gatewayReasoningEfforts } from './model-directory.js'
import {
  DEFAULT_MODEL_CAPACITY_TIER,
  resolveModelCapacity,
  type ModelCapacityTier,
} from './model-capacity.js'
/**
 * 网关行的凭据引用名。
 *
 * 常量本体在 `settings-shared.ts`（纯模块）：客户端设置页要显示它的状态
 * （「真正在用的令牌有没有就位」），而本模块 import node:fs，客户端不可 import。
 * 这里 import + 转出，Host 侧引用路径不变。
 */
import { GATEWAY_CREDENTIAL_REF } from './settings-shared.js'

export { GATEWAY_CREDENTIAL_REF }

export const GATEWAY_ROUTE_NAME = 'canvas-studio-gateway'
/** 网关行所在的 settings 命名空间（llm-pi-ai 的 providers 表）。 */
export const GATEWAY_SETTINGS_NS = 'llm-pi-ai'
export const GATEWAY_CATALOG_FILE = 'gateway-catalog.json'
/**
 * 目录未声明 `context_window` 时的兜底。
 *
 * 2026-12-26 实测 `/v1/llm/models`：`deepseek-flash` = 1,000,000，
 * `agnes-flash` = 512,000。正常情况下 gatewayRow 会优先取目录里的
 * `context_window`；这个兜底按当前最大上下文取 1,000,000，避免输出上限
 * 提高后兜底窗口反而小于单次输出预留、把 compaction 直接卡死。
 */
export const GATEWAY_DEFAULT_CONTEXT_WINDOW = 1_000_000
/**
 * DramaServer `/v1/llm` 的网关级输出上限（2026-12-26 复测 `deepseek-flash`：
 * 32768 / 65536 / 98305 / 131072 / 262144 / 393216 → 200，393217 / 524288 /
 * 1000000 / 3000000 → 400 `invalid_argument`；393216 也等于
 * DeepSeek V4.1 Flash 1214 官方 `max_output_tokens`，旧值 32768 已过时）。
 *
 * 写入模型行的作用：llm-pi-ai 把显式 `maxTokens` 收进 `configuredMaxTokens`
 * → adapter 的 `defaultMaxTokens` → harness `resolveCallWithInfo()` 为省略
 * `maxTokens` 的请求物化 `config.maxTokens` → wire 上带
 * `max_completion_tokens`；compaction-basic 的压力预留也会取它作为
 * `reservedCompletionTokens`。所以它是每次请求的真实输出上限，必须与实测一致。
 */
export const GATEWAY_MAX_OUTPUT_TOKENS = 393_216
/**
 * 逐模型实测的输出上限：网关级校验放行不代表上游模型也放行。
 *
 * 2026-12-26 实测 `agnes-flash`：传 393216 时网关放行，但上游返回
 * `max_tokens exceeds the limit of 65536`；65536 → 200，65537 → 同样的上游
 * 错误（HTTP 状态仍是 200，错误在响应体里）。模型目录目前不返回
 * `max_output_tokens`，因此已知模型走本表，目录未来若补该字段则目录优先
 * （见 `resolveModelMaxTokens`）。
 */
export const GATEWAY_MODEL_MAX_OUTPUT_TOKENS: Readonly<Record<string, number>> = {
  'deepseek-flash': 393_216,
  'agnes-flash': 65_536,
}
/** 未实测、目录也未声明输出上限的模型：保留旧的保守上限 32768，避免误伤上游更小的模型。 */
export const GATEWAY_FALLBACK_MAX_OUTPUT_TOKENS = 32_768
/**
 * DramaServer `/v1/llm` 的**整体请求体**上限实测为 4 MiB（2026-11-05 探测：
 * `content-length ≤ 4194304` 进应用层返回 400 解析错误，`4194305` 返回
 * `413 {"code":"invalid_argument","message":"request body is too large"}`，
 * 与真机会话三连败的错误体逐字节一致；再大直接 reset 连接）。
 *
 * 本字段是 llm-pi-ai 的**仅图片字节**预算（不含文本历史/schema），超预算抛
 * `IMAGE_OFFLOAD_REQUIRED` → `compaction-image-offload` 自动用占位文本替换最老
 * 图片并重试。harness 默认 20 MiB 远超网关 4 MiB 整包上限，导致本地检查通过
 * 而网关 413，自愈路径永远没机会触发（413 归类 INVALID_REQUEST 终态，重发必败）。
 * 故取 2 MiB：必须小于 4 MiB 且给文本历史留 ≥2 MiB 头部空间。
 */
export const GATEWAY_MAX_REQUEST_IMAGE_BYTES = 2 * 1024 * 1024

/**
 * 已实测支持图像输入、但服务端目录未声明的网关模型。
 *
 * 2026-11-04 实测：DramaServer `/v1/llm` 把 `deepseek-flash` 路由到
 * `deepseek-v4.1-flash`；带 `image_url` 的 chat/completions 返回 200，
 * 纯色图答 "Red"，真实静帧能描述太阳/地球/弧线/文字。而 `/v1/models`
 * 目录仍标 `modality="text"`、`capabilities` 无 `inputs`。
 *
 * llm-pi-ai 的模型行缺 `input` 字段时会回落到 route 的 `defaultInput=[text]`，
 * 于是 tool-fs/read-image.ts 的严格能力闸拒收 read_image，llm 还会把消息里的
 * 图片投影成文本。目录不是能力 SSOT 期间用本表兜底；后端把
 * `capabilities.inputs` 补成 `["text","image"]` 后删除本表即可。
 *
 * ⚠️ 换默认网关模型前的操作规程：确认新模型在 DramaServer 目录里的 `input`
 * 声明（目录未声明而模型实际支持图像时，把它的 code 加进本表再切）——否则
 * read_image 会被严格闸拒收，会话静默降级回 image2vl 文字转述。
 */
export const GATEWAY_IMAGE_INPUT_OVERRIDES: ReadonlySet<string> = new Set(['deepseek-flash'])

/**
 * 已实测「思考强度」档位映射的网关模型。
 *
 * 只给探测过的 `deepseek-flash` 声明 `reasoningEfforts`：其余目录模型未验证，
 * 贸然声明会把它们标成 reasoning model 并改变请求形状。档位表本身在
 * `model-directory.ts` 的 `gatewayReasoningEfforts()`（设置页与 Host 共用唯一真源）。
 */
export const GATEWAY_REASONING_MODELS: ReadonlySet<string> = new Set(['deepseek-flash'])

export type GatewayInputModality = 'text' | 'image'
const GATEWAY_INPUT_MODALITIES: readonly GatewayInputModality[] = ['text', 'image']

/** 单条目录模型 → llm-pi-ai 的 `input` 声明（目录优先，实测覆盖表兜底）。 */
export function resolveModelInput(
  model: Pick<CatalogModel, 'code' | 'modality' | 'capabilities'>,
): GatewayInputModality[] {
  const declared = model.capabilities?.['inputs']
  const fromCatalog = Array.isArray(declared)
    ? GATEWAY_INPUT_MODALITIES.filter((modality) => declared.includes(modality))
    : []
  const fallback: GatewayInputModality[] = model.modality === 'image' ? ['text', 'image'] : ['text']
  const resolved = new Set<GatewayInputModality>(fromCatalog.length > 0 ? fromCatalog : fallback)
  resolved.add('text')
  if (GATEWAY_IMAGE_INPUT_OVERRIDES.has(model.code)) resolved.add('image')
  return GATEWAY_INPUT_MODALITIES.filter((modality) => resolved.has(modality))
}

/** 只接受正整数的容量字段；脏值按未声明处理，回落到本地兜底。 */
function positiveIntegerOf(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : undefined
}

/** 单条目录模型 → 客户端请求输出上限（目录声明 > 实测表 > 保守兜底，且不超过网关级上限）。 */
export function resolveModelMaxTokens(
  model: Pick<CatalogModel, 'code' | 'max_output_tokens'>,
): number {
  const declared = positiveIntegerOf(model.max_output_tokens)
  if (declared !== undefined) return Math.min(declared, GATEWAY_MAX_OUTPUT_TOKENS)
  return GATEWAY_MODEL_MAX_OUTPUT_TOKENS[model.code] ?? GATEWAY_FALLBACK_MAX_OUTPUT_TOKENS
}

/** 单条目录模型 → 上下文窗口（目录 `context_window` 优先，缺省/脏值回落到兜底）。 */
export function resolveModelContextWindow(
  model: Pick<CatalogModel, 'context_window'>,
): number {
  return positiveIntegerOf(model.context_window) ?? GATEWAY_DEFAULT_CONTEXT_WINDOW
}

export interface GatewayCatalog {
  apiBaseUrl: string
  models: CatalogModel[]
  updatedAt: string
}

export interface GatewayRow {
  apiBaseUrl: string
  models: {
    code: string
    displayName: string
    input: GatewayInputModality[]
    /** 已按当前模型能力档位截断后的有效上下文窗口。 */
    contextWindow: number
    /** 已按当前模型能力档位截断后的有效单次输出上限。 */
    maxTokens: number
  }[]
}

/** 折进 `llm-pi-ai` 的 `providers` 路由对象（与 Models 页的配置形状一致）。 */
/** 上游 provider 行的重试策略形状（只声明本仓用到的字段）。 */
export interface GatewayRetryPolicy {
  mode: 'normal'
  maxRetries: number
  retryableCodes: string[]
  backoff: { initialDelayMs: number; maxDelayMs: number }
}

/**
 * 网关重试策略（CV-502 · J2 / D5）。
 *
 * 真机会话 ca6489da：401 每次 0.1s 即败，8m55s 内用户手动重试 5 次（含新建项目）。
 * 上游默认码表不含 `AUTH`，所以登录态短暂失效时不会自愈。这里：
 *
 * - 把 `AUTH` 加进可重试码（**整体替换**语义，默认 5 个码必须一起带上）；
 * - 10s 起、上限 40s、最多 4 次（标称 10 → 20 → 40 → 40，窗口约 110s）；
 * - 凭据每次请求重新解析，重试能拿到渲染端后续推来的新 token（§10.2 已核实）。
 *
 * 代价（已知）：上游没有按码区分退避，429 / 5xx / 超时的首等也从 0.5s 变 10s。
 * 本会话这类瞬时重试只有 1 次，影响可接受；若真机上重试风暴明显，再回退。
 */
export const GATEWAY_RETRY_POLICY: GatewayRetryPolicy = {
  mode: 'normal',
  maxRetries: 4,
  retryableCodes: ['EMPTY_RESPONSE', 'RATE_LIMIT', 'SERVER', 'TIMEOUT', 'TRANSPORT', 'AUTH'],
  backoff: { initialDelayMs: 10_000, maxDelayMs: 40_000 },
}

export interface GatewayProviderProfile {
  displayName: string
  apiKeyEnv: string
  api: string
  baseURL: string
  /** llm-pi-ai provider 级字段：图片字节预算，超出即抛 IMAGE_OFFLOAD_REQUIRED 触发自动 offload。 */
  maxRequestImageBytes?: number
  /** llm-pi-ai provider 级字段：失败重试策略（见 `GATEWAY_RETRY_POLICY`）。 */
  retryPolicy?: GatewayRetryPolicy
  models: {
    id: string
    name: string
    contextWindow: number
    maxTokens: number
    input: GatewayInputModality[]
    /** 思考档位 → 网关 wire 值（仅已实测模型，见 GATEWAY_REASONING_MODELS）。 */
    reasoningEfforts?: Record<string, string>
    /** 让 pi-ai 在 openai-completions 上确实发出 reasoning_effort。 */
    compat?: { supportsReasoningEffort?: boolean }
  }[]
}

export function gatewayProfile(gateway: GatewayRow): GatewayProviderProfile {
  return {
    displayName: 'DramaServer',
    apiKeyEnv: GATEWAY_CREDENTIAL_REF,
    api: 'openai-completions',
    baseURL: `${gateway.apiBaseUrl.replace(/\/+$/, '')}/v1/llm`,
    maxRequestImageBytes: GATEWAY_MAX_REQUEST_IMAGE_BYTES,
    retryPolicy: GATEWAY_RETRY_POLICY,
    models: gateway.models.map((model) => ({
      id: model.code,
      name: model.displayName,
      contextWindow: model.contextWindow,
      maxTokens: model.maxTokens,
      input: model.input,
      // 只有实测过的模型声明档位表：设置页选「关闭思考」时，llm-pi-ai 会把
      // `minimal` 映射成 reasoning_effort:'none'（网关实测 reasoning_tokens=0）。
      ...(GATEWAY_REASONING_MODELS.has(model.code) ? {
        reasoningEfforts: gatewayReasoningEfforts(),
        compat: { supportsReasoningEffort: true },
      } : {}),
    })),
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** 读取一份配置里的网关路由对象；没有时返回 undefined。 */
export function gatewayProviderOf(config: Record<string, unknown> | undefined): unknown {
  const providers = isRecord(config) ? config['providers'] : undefined
  return isRecord(providers) ? providers[GATEWAY_ROUTE_NAME] : undefined
}

export function gatewayCatalogPath(studioHomeDirectory: string): string {
  return join(studioHomeDirectory, GATEWAY_CATALOG_FILE)
}

export function readGatewayCatalog(studioHomeDirectory: string): GatewayCatalog | null {
  const path = gatewayCatalogPath(studioHomeDirectory)
  if (!existsSync(path)) return null
  try {
    const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'))
    if (typeof parsed !== 'object' || parsed === null) return null
    const record = parsed as Record<string, unknown>
    const apiBaseUrl = record['apiBaseUrl']
    const models = record['models']
    if (typeof apiBaseUrl !== 'string' || !Array.isArray(models)) return null
    const usable = models.filter(
      (model): model is CatalogModel =>
        typeof model === 'object' &&
        model !== null &&
        typeof (model as Record<string, unknown>)['code'] === 'string',
    )
    if (usable.length === 0) return null
    return {
      apiBaseUrl,
      models: usable,
      updatedAt: typeof record['updatedAt'] === 'string' ? record['updatedAt'] : '',
    }
  } catch {
    return null
  }
}

export function writeGatewayCatalog(
  studioHomeDirectory: string,
  catalog: { apiBaseUrl: string; models: CatalogModel[] },
): GatewayCatalog | null {
  const models = catalog.models.filter((model) => typeof model.code === 'string' && model.code.length > 0)
  if (models.length === 0 || catalog.apiBaseUrl.length === 0) {
    rmSync(gatewayCatalogPath(studioHomeDirectory), { force: true })
    return null
  }
  const next: GatewayCatalog = {
    apiBaseUrl: catalog.apiBaseUrl,
    models,
    updatedAt: new Date().toISOString(),
  }
  writeFileSync(gatewayCatalogPath(studioHomeDirectory), `${JSON.stringify(next, null, 2)}\n`, {
    encoding: 'utf8',
    mode: 0o600,
  })
  return next
}

/**
 * 把缓存目录折成补丁层要用的行参数（只有 `available !== false` 的模型才算数）。
 * 模型行携带的是按当前能力档位截断后的有效值；换档后由 Host 重新调用本函数
 * 并走 `settings.mutate` 热更新网关行。
 */
export function gatewayRow(
  catalog: GatewayCatalog | null,
  tier: ModelCapacityTier = DEFAULT_MODEL_CAPACITY_TIER,
): GatewayRow | null {
  if (catalog === null) return null
  const models = catalog.models
    .filter((model) => model.available !== false)
    .map((model) => {
      const capacity = resolveModelCapacity({
        contextWindow: resolveModelContextWindow(model),
        maxTokens: resolveModelMaxTokens(model),
      }, tier)
      return {
        code: model.code,
        displayName: model.display_name || model.code,
        input: resolveModelInput(model),
        contextWindow: capacity.contextWindow,
        maxTokens: capacity.maxTokens,
      }
    })
  if (models.length === 0) return null
  return { apiBaseUrl: catalog.apiBaseUrl, models }
}

/** 目录指纹：无变化不写配置（避免每次会话推送都打一次 configEditor）。 */
export function gatewayFingerprint(gateway: GatewayRow | null): string {
  if (gateway === null) return ''
  return JSON.stringify({
    apiBaseUrl: gateway.apiBaseUrl,
    // 纳入指纹：常量调整后下一次 reconcile 即命中形状差异重写网关行，不等重启。
    maxRequestImageBytes: GATEWAY_MAX_REQUEST_IMAGE_BYTES,
    // J2：指纹不含重试策略时，登录路径的 reconcile 会因指纹不变跳过重写（§10.2）。
    retryPolicy: GATEWAY_RETRY_POLICY,
    reasoningEfforts: gatewayReasoningEfforts(),
    reasoningModels: [...GATEWAY_REASONING_MODELS],
    models: gateway.models.map((model) => [
      model.code, model.displayName, model.input, model.contextWindow, model.maxTokens,
    ]),
  })
}

/** 凭据服务的最小结构（Host 只用到 set）。 */
export interface CredentialsSink {
  set(ref: unknown, value: string): Promise<void>
}

/**
 * 把上游凭据写进 DSH 凭据存储。返回值区分「写成功」与「没有凭据服务」，
 * 调用方据此记录日志（是否登录由调用方判定）。
 */
export async function publishGatewayCredential(
  service: CredentialsSink | undefined,
  credentialRef: (name: string) => unknown,
  token: string,
): Promise<boolean> {
  if (service === undefined || token.length === 0) return false
  await service.set(credentialRef(GATEWAY_CREDENTIAL_REF), token)
  return true
}
