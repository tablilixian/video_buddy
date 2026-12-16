/**
 * REQ-021 应用内一键测试模式的浮窗（右下角）。
 *
 * ## 为什么挂在 StudioFrame 根部
 *
 * 首页（lobby）与项目页（work）共用 StudioFrame 这一个客户端外壳 —— 浮窗挂在
 * 根 div 上，开关一开两态都可见（设计文档 §4.3「跟 effectTest 进度条同层」）。
 *
 * ## 可见性口径（拍板④，2026-10-05）
 *
 * 设置项 `testMode` **只控制按钮可见**：关 → 本组件返回 null（一个 DOM 都不出）；
 * 开 → 浮窗出现。跑不跑、何时跑永远由用户手点，没有任何定时/自动触发。
 *
 * ## 状态来源
 *
 * 运行事实（running / 步骤日志 / 检查点结论 / 上次报告项目 / 原项目 id）在 store
 * 的独立 `autoTest` 切片（不碰 effectTest —— 它有既有消费者）；场景列表是版本化
 * 静态数据（auto-test-scenarios.ts）。清理/返回/打开项目走 apply 世界的既有回调
 * （deleteStudioProject / openProject），组件只负责「看得见 + 能点」。
 */
import { useMemo, useState, useSyncExternalStore, type ReactElement } from 'react'
import type { CanvasStudioConfig } from '../host-config.js'
import { AUTO_TEST_SCENARIOS, type AutoTestScenario } from '../auto-test-scenarios.js'
import type { StudioProject } from '../contracts/project.js'
import type { CanvasStudioSettingsScope } from './contracts.js'
import type { ProjectStoreState } from './project-store.js'
import { useStudioUi } from './studio-locale.js'

/** StudioFrame 的 store selector hook（宿主 hooks 舱自动生成的 useStudio）。 */
export type StudioSelectorHook = <T>(selector: (store: ProjectStoreState) => T) => T

export interface AutoTestPanelProps {
  /** 与 StudioFrame 同一来源的 store selector hook（同一份 store，不存在第二份状态）。 */
  useStudio: StudioSelectorHook
  /** 绑定 'canvas-studio' 命名空间的设置作用域（读 testMode 控制可见性）。 */
  settingsScope: CanvasStudioSettingsScope
  /** 项目注册表快照（清理按钮统计匹配数量用；与左栏同源）。 */
  projects: readonly StudioProject[]
  /** 启动一个场景（apply 世界的执行器；同一时刻只允许一个场景在跑）。 */
  onRunScenario: (scenario: AutoTestScenario) => void
  /** 借鉴+翻拍 3v3：一键串行跑 6 个独立项目（与场景共用 running 闸门）。 */
  onRunExperiment: () => void
  /** 请求停止当前场景（取消当前回合，执行器在两条回合之间落停）。 */
  onStop: () => void
  /** 清理全部历史测试项目（含已确认；返回实删数量）。 */
  onCleanup: () => Promise<number>
  /** 打开某项目（返回原项目 / 打开测试项目；走既有 openProject 链路）。 */
  onOpenProject: (projectId: string) => void
}

export function AutoTestPanel(props: AutoTestPanelProps): ReactElement | null {
  const { t } = useStudioUi()
  const { useStudio, settingsScope, projects, onRunScenario, onRunExperiment, onStop, onCleanup, onOpenProject } = props
  // 客户端设置作用域只有 subscribe 无推送（client/index.ts 设置订阅同款口径），
  // 用 useSyncExternalStore 订阅快照 —— 与 SettingsModal.useScope 同构。
  const scope = useMemo(
    () => settingsScope.get<CanvasStudioConfig>('canvas-studio'),
    [settingsScope],
  )
  const subscribe = useMemo(() => (listener: () => void) => scope.subscribe(listener), [scope])
  const getSnapshot = useMemo(() => () => scope.getSnapshot(), [scope])
  const snapshot = useSyncExternalStore(subscribe, getSnapshot)
  const autoTest = useStudio(store => store.autoTest)
  const selectedProjectId = useStudio(store => store.selectedProjectId)
  // 清理确认的本地态：删除前列数量让用户确认一次（设计文档 §4.7）。
  const [cleanupAsk, setCleanupAsk] = useState(false)
  const [cleanupBusy, setCleanupBusy] = useState(false)
  const [cleanupNote, setCleanupNote] = useState<string | null>(null)
  const testProjects = projects.filter(project => /^效果验证-R\d+/.test(project.name))
  // hooks 全部调用完再判可见性（React hooks 顺序纪律）。
  if (snapshot.value?.testMode !== true) return null
  const running = autoTest?.running === true
  const confirmCleanup = async (): Promise<void> => {
    setCleanupBusy(true)
    try {
      const removed = await onCleanup()
      setCleanupNote(removed > 0 ? t('autoTestCleanupDone', { count: removed }) : t('autoTestCleanupNone'))
      setCleanupAsk(false)
    } finally {
      setCleanupBusy(false)
    }
  }
  return (
    <div className="csAutoTestPanel" role="complementary" aria-label={t('autoTestTitle')}>
      <div className="csAutoTestHead">
        <span className="csAutoTestTitle">▶ {t('autoTestTitle')}</span>
        <span className={`csAutoTestBadge${running ? ' csAutoTestBadgeRunning' : ''}`}>
          {running ? t('autoTestRunning') : t('autoTestIdle')}
        </span>
      </div>
      {running && (
        <p className="csAutoTestWarning">{t('autoTestRunningWarning')}</p>
      )}
      {/* 场景列表（一期 1 个；场景本体是版本化静态数据，见 auto-test-scenarios.ts）。 */}
      <div className="csAutoTestScenarios">
        {/* 借鉴+翻拍 3v3：6 个独立项目、6 段冻结首句，串行自动跑完（实验专用）。 */}
        <div className="csAutoTestScenarioRow">
          <span className="csAutoTestScenarioName" title="experiment-6run">{t('autoTestExperiment')}</span>
          <button
            type="button"
            className="csAutoTestRunBtn"
            disabled={running}
            onClick={() => onRunExperiment()}
          >
            ▶ {t('autoTestStart')}
          </button>
        </div>
        {AUTO_TEST_SCENARIOS.map(scenario => (
          <div key={scenario.id} className="csAutoTestScenarioRow">
            <span className="csAutoTestScenarioName" title={scenario.id}>{scenario.label}</span>
            <button
              type="button"
              className="csAutoTestRunBtn"
              disabled={running}
              onClick={() => onRunScenario(scenario)}
            >
              ▶ {t('autoTestStart')}
            </button>
          </div>
        ))}
      </div>
      {running && (
        <button type="button" className="csAutoTestStopBtn" onClick={onStop}>■ {t('autoTestStop')}</button>
      )}
      {autoTest !== null && (
        <>
          {running && autoTest.currentStep !== null && (
            <p className="csAutoTestStep">{autoTest.currentStep}</p>
          )}
          {autoTest.log.length > 0 && (
            <div className="csAutoTestLog">
              {autoTest.log.map((entry, index) => (
                <span key={`${entry.at}-${index}`} className={`csAutoTestLogLine csAutoTestLog-${entry.kind}`}>
                  {entry.text}
                </span>
              ))}
            </div>
          )}
          {autoTest.finished && autoTest.message !== null && (
            <p className={`csAutoTestSummary${autoTest.ok === false ? ' csAutoTestSummaryFail' : ''}`}>
              {autoTest.message}
            </p>
          )}
          {/* 结束后的出口：报告在测试项目目录 test-report.md（验收方直接读盘），
              应用内给「打开测试项目」跳画布；「返回原项目」记住进入前的选中态。 */}
          {!running && (
            <div className="csAutoTestActions">
              {autoTest.reportProjectId !== null && (
                <button
                  type="button"
                  className="csAutoTestActionBtn"
                  onClick={() => { if (autoTest.reportProjectId !== null) onOpenProject(autoTest.reportProjectId) }}
                >
                  {t('autoTestOpenProject')}
                </button>
              )}
              {autoTest.originProjectId !== null && autoTest.originProjectId !== selectedProjectId && (
                <button
                  type="button"
                  className="csAutoTestActionBtn"
                  onClick={() => { if (autoTest.originProjectId !== null) onOpenProject(autoTest.originProjectId) }}
                >
                  {t('autoTestBackProject')}
                </button>
              )}
            </div>
          )}
        </>
      )}
      {/* 清理历史测试项目（含有内容的 —— 启动清扫只回收空项目）。 */}
      {!running && (
        <div className="csAutoTestActions">
          <button
            type="button"
            className="csAutoTestActionBtn"
            disabled={cleanupBusy}
            onClick={() => { setCleanupNote(null); setCleanupAsk(true) }}
          >
            {t('autoTestCleanup')}
          </button>
        </div>
      )}
      {cleanupAsk && (
        <div className="csAutoTestConfirm">
          <span>
            {t('autoTestCleanupConfirm', { count: testProjects.length })}
          </span>
          <div className="csAutoTestActions">
            <button
              type="button"
              className="csAutoTestStopBtn csAutoTestStopInline"
              disabled={cleanupBusy || testProjects.length === 0}
              onClick={() => { void confirmCleanup() }}
            >
              {cleanupBusy ? t('autoTestDeleting') : t('autoTestConfirmDelete')}
            </button>
            <button
              type="button"
              className="csAutoTestActionBtn"
              disabled={cleanupBusy}
              onClick={() => { setCleanupAsk(false) }}
            >
              {t('autoTestCancel')}
            </button>
          </div>
        </div>
      )}
      {cleanupNote !== null && <p className="csAutoTestHint">{cleanupNote}</p>}
    </div>
  )
}
