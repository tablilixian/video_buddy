import { useState } from 'react'
import {
  promptCharCount,
  SOFT_PROMPT_LIMIT,
  stylePrefixRatio,
} from '../../style-conflicts.js'
import { detectPromptConflicts, conflictDimensionText, conflictMessageText } from '../../conflict-report.js'
import { composeTrace, composeTraceLabelOf } from '../../compose-trace.js'
import type { VideoPromptSpec } from '../../prompt-spec.js'
import { useStudioUi } from '../studio-locale.js'

/**
 * 风格提示条 —— CV-288 验收反馈批。
 *
 * 同时承载两件事（都是**只读展示**，不改任何生成语义）：
 * - **B 冲突提示**：风格与用户提示词在色彩/光线/景深/媒介上正面冲突时，逐条列出
 *   维度与原文证据。验收现场「选了风格却看不出效果」的根因就是它——模型静默按
 *   用户更长的描述出图，不报错也不提示。
 * - **A 最终提示词预览**：点开看「节奏 + 摄像机 + 风格 + 你写的」合成全文，字数
 *   超 Krea2 约 500 字软限制时标黄，并给出风格前缀占比。
 *
 * ## 为什么必须传 pacingPrefix（CV-513 / REQ-042 U1）
 *
 * 视频车道生成时三个前缀都注入（`generate.ts` 视频分支的 params 带
 * `pacingPrefix`）；此前预览只传 camera/style，视频节点选了节奏档时
 * 「最终提示词预览」与真实发送**不一致**——预览的全部价值就是逐字一致，
 * 缺前缀就是误导。三前缀任一非空都渲染本条（此前 stylePrefix 为空整条
 * 消失，选了节奏/摄像机却没有风格时用户同样看不到合成全文）。
 *
 * ## 为什么预览复用 `composeImagePrompt`
 *
 * 预览必须与真实生成**逐字一致**，否则就成了误导。这里直接 import
 * `prompt-injection.ts` 的同一个纯函数（`generate.ts` 也从那里转出），不存在
 * 「预览一套、实际另一套」的第二份实现。
 *
 * ## 为什么默认收起
 *
 * 这是**辅助信息**，不是必读项。验收现场的问题恰恰是「信息藏得太深」——风格文本
 * 只存在于节点 JSON，界面没有任何地方能看见。所以：冲突提示在有冲突时**直接展开**
 * （那是异常信号，该被看见），字数/占比这类中性信息收在「查看最终提示词」后面。
 */
export interface StyleHintBarProps {
  /** 已落盘的风格注入文本；空串 = 未选风格。 */
  readonly stylePrefix: string
  /** 摄像机前缀（参与合成，预览里要显示）。 */
  readonly cameraPrefix: string
  /** 节奏前缀（视频车道生成时注入；缺省 = 图像车道或自动档）。 */
  readonly pacingPrefix?: string
  /** 用户当前提示词（草稿优先，由调用方传）。 */
  readonly prompt: string
  /** CV-517：视频节点的 PromptSpec 快照；发送侧 spec 优先，预览必须同源。 */
  readonly promptSpec?: VideoPromptSpec
}

export function StyleHintBar(props: StyleHintBarProps) {
  const { stylePrefix, cameraPrefix, prompt } = props
  const { t, snapshot } = useStudioUi()
  const pacingPrefix = props.pacingPrefix ?? ''
  const [open, setOpen] = useState(false)

  // CV-517：统一检测器 —— 点 chip 改参数后每次 render 重算，运镜 × 锁死机位 /
  // 参考位 dangling / 篇幅都在同一处报；旧的 detectStyleConflicts 已被收编。
  const conflicts = detectPromptConflicts({ prompt, stylePrefix, cameraPrefix, pacingPrefix })
  // CV-517：预览 = compose(spec) + 三前缀注入的同一条链（compose-trace），
  // 与 generate.ts 发送侧共用判据与纯函数，逐字节一致。
  const trace = composeTrace({ prompt, pacingPrefix, cameraPrefix, stylePrefix, ...(props.promptSpec !== undefined ? { promptSpec: props.promptSpec } : {}) })
  const finalPrompt = trace.text
  const chars = promptCharCount(finalPrompt)
  const ratio = stylePrefixRatio(stylePrefix, prompt)
  const overLimit = chars > SOFT_PROMPT_LIMIT
  // 稀释读数只在真的有风格前缀时有意义（空前缀 ratio 恒 0，会把只选节奏/摄像机的
  // 节点误报成「风格被稀释」——CV-513 U1 同批修正）。
  // RV-1211：横幅只放 warn（真冲突）；info（篇幅 / 稀释）移到预览脚注，
  // 且稀释句直接取检测器那一条 —— 不再本地再算一遍、报两次。
  const warns = conflicts.filter(c => c.severity === 'warn')
  const dilutedInfo = conflicts.find(c => c.code === 'style-diluted')

  // CV-517：ComposeTrace 常驻化 —— 三前缀全空时照样能看「发送全文」，
  // 不再整条消失（此前未选风格就没有查看入口，用户不知道实际发了什么）。

  return (
    <div className="csStyleHint">
      {warns.length > 0 && (
        <div className="csStyleWarn" role="status">
          <span className="csStyleWarnTag">{t('styleWarnTag')}</span>
          {warns.map(c => (
            <div className="csStyleWarnRow" key={`${c.code}-${c.dimension}`}>
              <span className="csStyleWarnDim">{conflictDimensionText(c, snapshot.active)}</span>
              <span className="csStyleWarnMsg">{conflictMessageText(c, snapshot.active)}{c.evidence !== '' ? t('styleWarnEvidence', { evidence: c.evidence }) : ''}</span>
            </div>
          ))}
          <span className="csStyleWarnFoot">{t('styleWarnFoot')}</span>
        </div>
      )}

      <button type="button" className="csStyleHintToggle" onClick={() => { setOpen(v => !v) }}>
        {open ? t('styleFinalHide') : t('styleFinalShow')}
        <span className={overLimit ? 'csStyleHintCount csStyleHintCountOver' : 'csStyleHintCount'}>
          {t('styleCharCount', { count: chars })}
        </span>
      </button>

      {open && (
        <div className="csStylePreview">
          {trace.entries.map(entry => (
            <div className="csStylePreviewRow" key={entry.key}>
              <span className="csStylePreviewKey">{composeTraceLabelOf(entry, snapshot.active)} · <code>{entry.key}</code></span>
              <span className="csStylePreviewVal">{entry.value}</span>
            </div>
          ))}
          <div className="csStylePreviewFoot">
            {stylePrefix.trim() !== '' && <span>{t('styleStyleRatio', { percent: (ratio * 100).toFixed(0) })}</span>}
            {dilutedInfo !== undefined && <span className="csStylePreviewWarn">{conflictMessageText(dilutedInfo, snapshot.active)}</span>}
            {overLimit && (
              <span className="csStylePreviewWarn">
                {t('styleSoftLimit', { limit: SOFT_PROMPT_LIMIT })}
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
