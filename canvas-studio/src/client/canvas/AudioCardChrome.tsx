/**
 * 音频卡（配乐 / 配音 / 音色设计 / 裁剪 / 交给 agent）共用头部（CV-550）。
 *
 * 与图片卡头部（`ImageCardChrome.tsx` 的 `ImageEditHeader`）同观感：来源 chip +
 * 操作名 + 元信息，右侧由调用方追加（类型菜单按钮 / 查看分镜链接）。
 * 文案全部走 `useStudioUi()` 字典（zh/en 双语一致）。
 */
import type { ReactNode } from 'react'
import type { StudioCanvasNode } from '../../contracts/canvas.js'
import { audioSourceTagOf, type AudioSourceTag } from '../../audio-card-mode.js'
import { useStudioUi, type StudioUiKey } from '../studio-locale.js'

/** 音频来源标签 → 字典 key。 */
export const AUDIO_SOURCE_LABEL_KEYS: Readonly<Record<AudioSourceTag, StudioUiKey>> = {
  generated: 'vinAudSrcGenerated',
  upload: 'vinAudSrcUpload',
  cut: 'vinAudSrcCut',
  imported: 'vinAudSrcImported',
}

export interface AudioCardHeadProps {
  node: StudioCanvasNode
  /** 操作名（配乐（BGM）/ 配音 / 音色设计 / 音频裁切 / 交给 agent 处理）。 */
  opLabel: string
  /** 元信息（时长 / 所属分镜 / 时间）。 */
  meta: string
  /** 右侧追加（查看分镜链接 / 类型菜单按钮）。 */
  children?: ReactNode
}

export function AudioCardHead(props: AudioCardHeadProps) {
  const { node, opLabel, meta, children } = props
  const { t } = useStudioUi()
  const sourceLabel = t(AUDIO_SOURCE_LABEL_KEYS[audioSourceTagOf(node)])
  return (
    <div className="csCardHead">
      <span className="csSrcChip">{sourceLabel}</span>
      <span className="csCardHeadOp">{opLabel}</span>
      <span className="csCardHeadDot">·</span>
      <span className="csCardHeadMeta">{meta}</span>
      {children}
    </div>
  )
}
