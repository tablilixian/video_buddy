/**
 * 左栏项目状态刷新期望（2026-12-24）—— 「会话 running 翻转后，项目列表该刷新到哪」的纯状态机。
 *
 * ## 为什么需要它
 *
 * 2026-12-24 第二次真机事故：4 个项目各自跑着第 2 轮（Host 磁盘 `lastRun.status='running'`），
 * 左栏却全部显示绿勾（done）。时间线（会话日志实测）：
 *
 * - 20:36~20:37 turn 1 开跑 → Host 落 `lastRun=running`；
 * - 20:41~20:43 turn 1 `completed` 且本轮有产出 → Host 落 `lastRun=done`，客户端按
 *   「会话结束」刷新拿到 done → 徽标亮绿勾；
 * - 20:44:49~59 turn 2 开跑 → Host 落 `lastRun=running`，但客户端**只在结束刷新**，
 *   「开跑」没有刷新入口 → store 停在上一拍的 done，徽标一直是绿勾。
 *
 * 结论：刷新必须覆盖 running 的**两个方向** ——
 * - `started`（false→true）：刷新后期望该项目 `lastRun.status === 'running'`；
 * - `finished`（true→false）：刷新后期望该项目 `lastRun.status !== 'running'`。
 *
 * 两端落盘都在 Host 的 `turn/start` / `turn/end` 里**异步** `await registry.setLastRun`，
 * 客户端观察到翻转立刻 `GET /projects` 可能先于落盘到达（拿到上一拍的值）—— 于是刷新后
 * 按期望复核，没满足的项目继续挂起、短退避重试（次数由调用方封顶），满足即摘账。
 *
 * 纯函数、无 DOM、无 React、无定时器：`node --test` 直连 lib 产物
 * （tests/project-status-refresh.test.mjs）。
 */

/** 刷新后期望的 lastRun 事实：`running` = 刚开跑；`settled` = 刚结束（done/failed/stopped 任一）。 */
export type ProjectStatusRefreshExpectation = 'running' | 'settled'

/** 挂起表：projectId → 期望（按插入序，便于稳定重试顺序）。 */
export type PendingStatusRefresh = Map<string, ProjectStatusRefreshExpectation>

/** 一次会话 running 翻转的方向（与 session-run-tracker 的 started/finished 同源）。 */
export type SessionRunDirection = 'started' | 'finished'

/**
 * 记入一次翻转：`started` → 期望 running；`finished` → 期望 settled。
 *
 * 同一项目短时间内既开跑又结束（连续两轮 / 极短回合）时**后到的方向覆盖先到的** ——
 * 事实以最新一次翻转为准，不能被更早的期望钉死在错误的一侧。
 */
export function recordStatusRefresh(
  pending: PendingStatusRefresh,
  direction: SessionRunDirection,
  projectIds: readonly string[],
): void {
  const expectation: ProjectStatusRefreshExpectation = direction === 'started' ? 'running' : 'settled'
  for (const projectId of projectIds) pending.set(projectId, expectation)
}

/** 单条期望是否已被刷新结果满足。 */
export function statusRefreshSatisfied(
  expectation: ProjectStatusRefreshExpectation,
  lastRunStatus: string | undefined,
): boolean {
  // running：落盘必须已经是 running。
  if (expectation === 'running') return lastRunStatus === 'running'
  // settled：落盘只要不再是 running 就算满足（done / failed / stopped / 记录已消失）。
  return lastRunStatus !== 'running'
}

/**
 * 按一次刷新结果复核挂起表：满足的项目摘账，返回**仍未满足**的 projectId。
 *
 * 返回空数组 = 可以收工；非空 = 落盘还没跟上，调用方退避后再拉一次（并重新复核）。
 */
export function settleStatusRefresh(
  pending: PendingStatusRefresh,
  lastRunStatusOf: (projectId: string) => string | undefined,
): string[] {
  const remaining: string[] = []
  for (const [projectId, expectation] of [...pending.entries()]) {
    if (statusRefreshSatisfied(expectation, lastRunStatusOf(projectId))) {
      pending.delete(projectId)
    } else {
      remaining.push(projectId)
    }
  }
  return remaining
}
