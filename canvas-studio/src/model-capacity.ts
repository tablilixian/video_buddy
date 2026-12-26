/**
 * 模型能力档位的唯一真源（纯模块，Host 与客户端共用，无任何 import）。
 *
 * 三档只决定客户端写给 llm-pi-ai 的上下文窗口与单次输出上限；不会改变
 * 计费倍率，也不会突破后端/上游本身的模型上限（逐模型取 min）。
 * 默认 standard：比旧 32K 输出与 256K 上下文宽裕，但不像 max 那样在长会话中
 * 持续带着 1M 上下文、或放满 393K 输出上限。
 */
export const MODEL_CAPACITY_TIER_IDS = ['saver', 'standard', 'max'] as const

/** 设置值联合类型。 */
export type ModelCapacityTier = (typeof MODEL_CAPACITY_TIER_IDS)[number]

/** 出厂默认档位：日常推荐的标准档。 */
export const DEFAULT_MODEL_CAPACITY_TIER: ModelCapacityTier = 'standard'

export interface ModelCapacityTierSpec {
  readonly id: ModelCapacityTier
  /** 目标上下文窗口；null = 跟随模型上限。 */
  readonly contextWindow: number | null
  /** 目标单次输出上限；null = 跟随模型上限。 */
  readonly maxTokens: number | null
}

/**
 * 档位目标值。每档最终都要与模型自身能力取 min：
 * - 节省：256K 上下文 / 64K 输出（更早触发压缩，适合简单任务）；
 * - 标准：512K 上下文 / 128K 输出（默认）；
 * - 最大：跟随模型上限（deepseek 1M / 393K，agnes 512K / 65K）。
 */
const TIER_SPECS: Readonly<Record<ModelCapacityTier, ModelCapacityTierSpec>> = {
  saver: { id: 'saver', contextWindow: 262_144, maxTokens: 65_536 },
  standard: { id: 'standard', contextWindow: 524_288, maxTokens: 131_072 },
  max: { id: 'max', contextWindow: null, maxTokens: null },
}

export const MODEL_CAPACITY_TIERS: readonly ModelCapacityTierSpec[] = MODEL_CAPACITY_TIER_IDS.map(
  id => TIER_SPECS[id],
)

/** 把任意配置值归一为合法档位；未知/脏值回落到默认档，避免整页设置不可用。 */
export function normalizeModelCapacityTier(value: unknown): ModelCapacityTier {
  return MODEL_CAPACITY_TIER_IDS.includes(value as ModelCapacityTier)
    ? value as ModelCapacityTier
    : DEFAULT_MODEL_CAPACITY_TIER
}

/** 取某档目标值；未知档同样回落默认档。 */
export function modelCapacityTierSpec(tier: unknown): ModelCapacityTierSpec {
  return TIER_SPECS[normalizeModelCapacityTier(tier)]
}

/** 模型的固有能力（来自目录 / 实测表）。 */
export interface ModelCapacity {
  contextWindow: number
  maxTokens: number
}

/**
 * 按档位裁剪模型能力：只收紧，不放大。
 * `max` 档原样返回模型固有能力；其余档逐字段取 min。
 */
export function resolveModelCapacity(capacity: ModelCapacity, tier: unknown): ModelCapacity {
  const spec = modelCapacityTierSpec(tier)
  return {
    contextWindow: spec.contextWindow === null
      ? capacity.contextWindow
      : Math.min(capacity.contextWindow, spec.contextWindow),
    maxTokens: spec.maxTokens === null
      ? capacity.maxTokens
      : Math.min(capacity.maxTokens, spec.maxTokens),
  }
}
