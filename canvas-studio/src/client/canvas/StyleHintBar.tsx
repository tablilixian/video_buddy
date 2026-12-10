import { useState } from 'react'
import {
  detectStyleConflicts,
  promptCharCount,
  SOFT_PROMPT_LIMIT,
  stylePrefixRatio,
  RATIO_WARN,
} from '../../style-conflicts.js'
import { composeImagePrompt } from '../../prompt-injection.js'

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
}

export function StyleHintBar(props: StyleHintBarProps) {
  const { stylePrefix, cameraPrefix, prompt } = props
  const pacingPrefix = props.pacingPrefix ?? ''
  const [open, setOpen] = useState(false)

  const conflicts = detectStyleConflicts(stylePrefix, prompt)
  // 预览走生成时同一个函数——不是「照着 composeImagePrompt 再拼一遍」。
  // 三前缀全传（节奏→摄像机→风格 = generate.ts 视频车道的真实注入序）。
  const finalPrompt = composeImagePrompt({ prompt, pacingPrefix, cameraPrefix, stylePrefix })
  const chars = promptCharCount(finalPrompt)
  const ratio = stylePrefixRatio(stylePrefix, prompt)
  const overLimit = chars > SOFT_PROMPT_LIMIT
  // 稀释读数只在真的有风格前缀时有意义（空前缀 ratio 恒 0，会把只选节奏/摄像机的
  // 节点误报成「风格被稀释」——CV-513 U1 同批修正）。
  const diluted = stylePrefix.trim() !== '' && ratio < RATIO_WARN && promptCharCount(prompt) > 0

  // 三前缀全空 ⇒ 无前缀可注入，也没有冲突可言，整条不占地方。
  // 放在全部计算之后：早返回放在计算之前会让这些 const 只在部分路径可达。
  if (pacingPrefix.trim() === '' && cameraPrefix.trim() === '' && stylePrefix.trim() === '') return null

  return (
    <div className="csStyleHint">
      {conflicts.length > 0 && (
        <div className="csStyleWarn" role="status">
          <span className="csStyleWarnTag">风格可能被提示词覆盖</span>
          {conflicts.map(c => (
            <div className="csStyleWarnRow" key={c.dimension}>
              <span className="csStyleWarnDim">{c.dimension}</span>
              <span className="csStyleWarnMsg">{c.message}</span>
            </div>
          ))}
          <span className="csStyleWarnFoot">风格只是提示词的一段前缀，冲突时模型按你写的来。</span>
        </div>
      )}

      <button type="button" className="csStyleHintToggle" onClick={() => { setOpen(v => !v) }}>
        {open ? '收起最终提示词 ▴' : '查看最终提示词 ▾'}
        <span className={overLimit ? 'csStyleHintCount csStyleHintCountOver' : 'csStyleHintCount'}>
          {chars} 字
        </span>
      </button>

      {open && (
        <div className="csStylePreview">
          {pacingPrefix.trim() !== '' && (
            <div className="csStylePreviewRow">
              <span className="csStylePreviewKey">节奏前缀</span>
              <span className="csStylePreviewVal">{pacingPrefix}</span>
            </div>
          )}
          {stylePrefix.trim() !== '' && (
            <div className="csStylePreviewRow">
              <span className="csStylePreviewKey">风格前缀</span>
              <span className="csStylePreviewVal">{stylePrefix}</span>
            </div>
          )}
          {cameraPrefix.trim() !== '' && (
            <div className="csStylePreviewRow">
              <span className="csStylePreviewKey">摄像机前缀</span>
              <span className="csStylePreviewVal">{cameraPrefix}</span>
            </div>
          )}
          <div className="csStylePreviewRow">
            <span className="csStylePreviewKey">你的提示词</span>
            <span className="csStylePreviewVal">{prompt}</span>
          </div>
          <div className="csStylePreviewFoot">
            {stylePrefix.trim() !== '' && <span>风格占全文 {(ratio * 100).toFixed(0)}%</span>}
            {diluted && <span className="csStylePreviewWarn">提示词较长，风格权重可能被稀释</span>}
            {overLimit && (
              <span className="csStylePreviewWarn">
                超出 Krea2 约 {SOFT_PROMPT_LIMIT} 字软限制（仅提示，不拦截）
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
