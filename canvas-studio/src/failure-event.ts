/**
 * CV-505 P0-8（D8）：节点失败事件面的**唯一格式器**。
 *
 * 四态是「用户看到的处置」的镜像，一一对应画布上发生了什么：
 * - `cancelled` —— 用户自己打断（取消码 / abort）。不该被算成失败，更不该进
 *   「N 处需要你处理」；
 * - `suppressed` —— 撤卡（占位被移除、不留红标），带 `reason` 说明是谁把它撤了：
 *   `auth`（登录态问题，自愈链接管）/ `hidden`（developer 受众、不进用户面）/
 *   `recoverable-ai`（恢复者不是用户）/ `pre-execution`（参数 / 引用预检失败）/
 *   `no-artifact`（余额闸 / 计价硬闸 / 供应商未装配，派发前就拦住）/
 *   `agent-auto`（CV-528：agent 自动生成的占位失败，直接清理、不在画布留红框）；
 * - `red-shown` —— 真的在画布上留了一张红卡（CV-528 起只剩用户自己操作的现有节点
 *   失败，如点「重试」失败），带 `code` 与 `uiKind`；
 * - `retry-outcome` —— 用户点了重试之后的结果（`ok` / `failed` / `skipped`），
 *   带原码与结果码。
 *
 * **为什么要能分开 `no-artifact` 与 `pre-execution`**（D2/D8）：两者都是「撤卡」，
 * 但一个要用户去充值 / 去设置，一个是参数写错了 —— 混在一起统计，就没法回答
 * 「该先修哪条链路」。这也是 P0-4 不许把两个集合合并的原因。
 *
 * 格式刻意做成**一行 key=value**：真机排查只有 `ELECTRON_ENABLE_LOGGING=1` 的
 * stdout 可看，grep 一个前缀就能捞出全部处置轨迹；不做结构化字段、不上报后端
 *（D8 明确：不做看板 / 不新增遥测通道）。
 */
export const FAILURE_EVENT_PREFIX = 'canvas-studio: node-failure'

/** 四态。 */
export type FailureEventState = 'cancelled' | 'suppressed' | 'red-shown' | 'retry-outcome'

/** 撤卡的六种理由（谁把占位拿掉的）。 */
export type SuppressReason = 'auth' | 'hidden' | 'recoverable-ai' | 'pre-execution' | 'no-artifact' | 'agent-auto'

/**
 * `onToolCancelled` 的 `reason`：五类撤卡 + 真正的取消。
 *
 * 取消单列一档是关键：它虽然也走同一条 hook（都要移除占位），但在事件面上是
 * `state=cancelled` 而不是 `state=suppressed` —— 用户自己的打断不该被统计成
 * 「系统压制了一条失败」。
 */
export type CancelReason = SuppressReason | 'cancelled'

/** 重试结果。`skipped` = 点了但没发请求（参数不可重放 / 生成中 / 未登录）。 */
export type RetryOutcome = 'ok' | 'failed' | 'skipped'

export interface FailureEventInput {
  readonly state: FailureEventState
  /** 撤卡理由；`state=suppressed` 时缺省写 `unknown`（宁可留脏，不让 grep 断档）。 */
  readonly reason?: CancelReason | undefined
  /** 仅 `retry-outcome`：重试结果。 */
  readonly result?: RetryOutcome | undefined
  /** 失败码（`retry-outcome` 里是**原码**）。 */
  readonly code?: string | undefined
  /** 仅 `retry-outcome`：这次重试失败后的结果码。 */
  readonly resultCode?: string | undefined
  /** 仅 `red-shown`：注册表里的处置档（`retryable` / `config` / `unreachable` / `terminal`）。 */
  readonly uiKind?: string | undefined
  readonly toolName?: string | undefined
  readonly runId?: string | undefined
  readonly projectId?: string | undefined
}

/** 含空白 / 引号 / 等号的值加引号，保证「一行 key=value」不被撕开。 */
function token(value: string): string {
  return /[\s"=]/.test(value) ? `"${value.replace(/"/g, '\\"')}"` : value
}

/** 字段顺序固定 —— 真机日志要能用肉眼比对两次失败。 */
function field(key: string, value: string | undefined): string {
  return value === undefined || value.length === 0 ? '' : ` ${key}=${token(value)}`
}

/**
 * 生成一条事件文本。**幂等纯函数**：同一输入恒得同一行，可直接断言。
 */
export function nodeFailureEvent(input: FailureEventInput): string {
  const reason = input.state === 'suppressed' ? (input.reason ?? 'unknown') : input.reason
  return `${FAILURE_EVENT_PREFIX} state=${input.state}`
    + field('reason', reason)
    + field('result', input.result)
    + field('code', input.code)
    + field('resultCode', input.resultCode)
    + field('uiKind', input.uiKind)
    + field('tool', input.toolName)
    + field('run', input.runId)
    + field('project', input.projectId)
}
