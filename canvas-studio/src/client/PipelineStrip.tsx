/**
 * 2026-12-21 首页改版 · 制作流水线六站（静态展示）。
 *
 * 大厅没有项目，也没有可信的当前进度 —— 这里只静态说明「交给 VideoBuddy Agent
 * 之后会经过哪六站」，**不挂动画、不标当前站**（不伪造进度）。
 * 站序 / 站数复用 `src/workflow-stage.ts` 的 `LOBBY_PIPELINE_STAGE_KEYS`
 * （与制作六阶段同序同数），文案在 studio.ui 字典里。
 */
import type { ReactElement } from 'react'
import { LOBBY_PIPELINE_STAGE_KEYS } from '../workflow-stage.js'
import { useStudioUi } from './studio-locale.js'

export function PipelineStrip(): ReactElement {
  const { t } = useStudioUi()
  return (
    <div className="csPipeline" role="group" aria-label={t('pipelineAria')}>
      {LOBBY_PIPELINE_STAGE_KEYS.map((key, index) => (
        <span className="csPipelineSeg" key={key}>
          {index > 0 && <span className="csPipelineSep" aria-hidden="true" />}
          <span className="csPipelineStep">
            <span className="csPipelineNum" aria-hidden="true">{String(index + 1).padStart(2, '0')}</span>
            {t(key)}
          </span>
        </span>
      ))}
      <span className="csPipelineAgent">
        <svg width="12" height="12" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
          <path d="M10 2.5 11.6 7l4.4 1.6-4.4 1.6L10 14.7 8.4 10.2 4 8.6 8.4 7 10 2.5Z" />
        </svg>
        {t('pipelineAgent')}
      </span>
    </div>
  )
}
