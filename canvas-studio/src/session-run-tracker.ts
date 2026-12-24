/**
 * 会话运行态变化追踪（按会话 id 记账）—— 左栏项目状态刷新的事件源。
 *
 * ## 为什么需要它
 *
 * 2026-12-24 真机事故：左栏最近 4 个会话其实都已跑完（Host 落盘 `lastRun.status='done'`），
 * 界面却有 3 个停在「空闲」暂停图标。根因在客户端只用一个全局布尔 `lastActivityRunning`
 * 盯**当前会话**的 running：多个项目并发跑时，后台会话结束不触发 `refreshProjects`，
 * 左栏一直拿着旧的 `lastRun=running`，最后被读侧兜底 / 30 分钟判旧退成 idle。
 *
 * 本模块只做一件事：吃进每次会话列表快照，按 sessionId 对比 running 变化，回报
 * `started`（false→true，含首次见到的 running 会话）与 `finished`（true→false，
 * 含从列表里消失的 running 会话 —— 归档/删除也算结束，同样要刷新）。
 *
 * 纯状态机、无 DOM、无 React：`node --test` 直连 lib 产物（tests/session-run-tracker.test.mjs）。
 */

/** 单条会话运行事实（SessionSummary 的最小子集，便于单测直连）。 */
export interface SessionRunFact {
  readonly id: string
  readonly running?: boolean
}

/** 一次 `update` 观察到的运行态翻转（按会话 id）。 */
export interface SessionRunChange {
  /** 本拍开始运行的会话（false→true；首次见到即在跑也算）。 */
  readonly started: readonly string[]
  /** 本拍结束运行的会话（true→false；或从快照消失时仍在跑）。 */
  readonly finished: readonly string[]
}

/** 按会话 id 记账的运行态追踪器。 */
export interface SessionRunTracker {
  /**
   * 喂入一次会话列表快照，返回相对上一拍的翻转。
   *
   * 首次见到的空闲会话只登记、不产生翻转；首次见到的 running 会话记入 `started`
   * （应用启动时当前会话已在跑，与旧实现 `lastActivityRunning` 初始 false 的行为一致）。
   */
  update(sessions: readonly SessionRunFact[]): SessionRunChange
  /** 最近一次快照里该会话是否在跑。 */
  isRunning(sessionId: string): boolean
  /** 最近一次快照里所有在跑的会话 id。 */
  runningIds(): readonly string[]
  /** 清空记账（测试 / 切根时用）。 */
  reset(): void
}

export function createSessionRunTracker(): SessionRunTracker {
  const last = new Map<string, boolean>()
  return {
    update(sessions) {
      const started: string[] = []
      const finished: string[] = []
      const seen = new Set<string>()
      for (const session of sessions) {
        seen.add(session.id)
        const running = session.running === true
        const previous = last.get(session.id)
        if (previous === undefined) {
          if (running) started.push(session.id)
        } else if (previous !== running) {
          if (running) started.push(session.id)
          else finished.push(session.id)
        }
        last.set(session.id, running)
      }
      // 消失的会话：在跑 → 视为结束（归档/删除也要刷新列表）；空闲 → 直接摘账。
      for (const [id, running] of [...last.entries()]) {
        if (seen.has(id)) continue
        if (running) finished.push(id)
        last.delete(id)
      }
      return { started, finished }
    },
    isRunning(sessionId) {
      return last.get(sessionId) === true
    },
    runningIds() {
      return [...last.entries()].filter(([, running]) => running).map(([id]) => id)
    },
    reset() {
      last.clear()
    },
  }
}
