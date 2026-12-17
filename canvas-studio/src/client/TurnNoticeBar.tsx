/**
 * F4 · 轮末用户动作条。
 *
 * 与 F3a 的里程碑内部行共用同一份 `TurnFailureSummary`，区别是**这条默认可见**：
 * 用户需要知道「这一轮要不要我动手」，尤其是有需要他处理的事时。
 *
 * 动作只来自 `turn-notice.ts` 的纯函数（登录 / 订阅 / 素材库），其余用户可修错误
 * 不伪造按钮 —— 重试入口本来就在画布红卡上。结论在下一轮开始或用户点「×」时清掉。
 */
import type { ReactElement } from 'react'
import { failureSummaryNote, type TurnFailureSummary } from '../turn-failure-summary.js'
import { turnNoticeActions, turnNoticeHint, type TurnNoticeActionKind } from '../turn-notice.js'
import { useStudioUi } from './studio-locale.js'

export interface TurnNoticeBarProps {
  summary: TurnFailureSummary
  onAction: (kind: TurnNoticeActionKind) => void
  onDismiss: () => void
}

export function TurnNoticeBar({ summary, onAction, onDismiss }: TurnNoticeBarProps): ReactElement | null {
  const { t } = useStudioUi()
  const note = failureSummaryNote(summary)
  if (note.length === 0) return null
  const actions = turnNoticeActions(summary)
  const hint = turnNoticeHint(summary)
  const needsAction = summary.needsUser > 0 || summary.terminal > 0

  return (
    <div
      className={needsAction ? 'csTurnNotice csTurnNotice-warn' : 'csTurnNotice'}
      role="status"
      aria-live="polite"
    >
      <span className="csTurnNoticeText">
        {note}
        {hint === '' ? '' : ` ${hint}`}
      </span>
      {actions.map((action) => (
        <button
          key={action.kind}
          type="button"
          className="csTurnNoticeAction"
          onClick={() => { onAction(action.kind) }}
        >
          {action.label}
        </button>
      ))}
      <button
        type="button"
        className="csTurnNoticeDismiss"
        title={t('turnDismissTitle')}
        aria-label={t('turnDismissTitle')}
        onClick={onDismiss}
      >
        ×
      </button>
    </div>
  )
}
