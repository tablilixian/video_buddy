/**
 * 摄像机四轴面板（受控，纯 props）—— **两个入口共用的唯一实现**。
 *
 * ```
 * 底栏 chip（无 brief）  → tone="dark"  · channel="prefix"  → 写 params.cameraPrefix
 * 选项行 chip（有 brief） → tone="theme" · channel="rewrite" → 写 params.brief.look.rig
 * ```
 *
 * ## 为什么是纯 props（同 `StylePicker`）
 *
 * 组件不知道自己在哪个通道：写哪个键、怎么清空、什么时候生效，全由调用方决定。
 * 一旦组件自己判通道，就会出现「两份判断逻辑」——那正是这次要消掉的病。
 *
 * ## 三条硬纪律
 *
 * 1. **值必须受控**：显示的唯一来源是 `props.value`（草稿只活在输入过程中，失焦 / Enter
 *    即提交）。用 `defaultValue` 会出现「点了重置、存储变了、框里还是旧值」——按钮是假的。
 * 2. **重置 ≠ 清空**：「重置为推荐」写 `DEFAULT_RIG` 四轴；「清空」是「不约束器材」
 *    （前缀通道 = `''`，重写通道 = 删键）。两个按钮、两个回调，组件不猜。
 * 3. **清单只是快捷项**：命中就步进，不命中就原样保留并显式提示 —— 绝不静默改写用户的
 *    值（`stepRig` 未命中从第 1 项起，是「按下步进」这一刻的明确改写）。
 *
 * ## 两个 tone 的差异只有类名
 *
 * 结构完全一致（四列 + 当前配置 + 重置 / 清空 / 完成），只切换 `skin` 里的类名：
 * dark 走旧的硬编码深色族（`.csCamera*`，一个色值都不改 —— 主题债单开一笔），
 * theme 走新增的 `.csRig*`（全 `var(--dsw-alias-*)`）。共享 JSX 但**不共享样式**，
 * 否则这套改造会顺手把旧深色一起翻掉。
 */
import { useEffect, useRef, useState } from 'react'
import type { BriefRig } from '../../native-brief.js'
import {
  CAMERA_RIG_CANDIDATES,
  DEFAULT_RIG,
  RIG_AXES,
  RIG_AXIS_KEYS,
  normalizeRig,
  rigParts,
  rigToPrefix,
  stepRig,
  type RigAxis,
  type RigChannel,
} from '../../camera-rig.js'
import { useStudioUi } from '../studio-locale.js'

export interface RigPickerProps {
  /** 受控值：唯一事实源（组件内不留第二份游标）。 */
  readonly value: BriefRig
  /** 已归一（空串 = 删键）的新值。 */
  onChange(next: BriefRig): void
  /** dark = 旧 `.csCamera*` 族；theme = 新 `.csRig*` 族。 */
  readonly tone: 'dark' | 'theme'
  /** 写哪个键：prefix = `cameraPrefix`（定长四段）；rewrite = `look.rig`（可部分填充）。 */
  readonly channel: RigChannel
  /** 面板头第二行：本次改动的生效方式（两个通道不同，由调用方给）。 */
  readonly subtitle: string
  /** 不传 = 不渲染「完成」。 */
  onDone?(): void
  /** 不传 = 不渲染「重置为推荐」（前缀通道传；重写通道也传）。 */
  onReset?(): void
  /** 不传 = 不渲染清空。 */
  onClear?(): void
  /** 默认「清空」；前缀通道传「清空前缀」。 */
  readonly clearLabel?: string
  readonly disabled?: boolean
}

interface Skin {
  readonly pop: string
  readonly title: string
  readonly sub: string
  readonly cols: string
  readonly col: string
  readonly label: string
  readonly step: string
  readonly input: string
  readonly config: string
  readonly configLabel: string
  readonly configValue: string
  readonly configEmpty: string
  readonly miss: string
  readonly foot: string
  readonly btn: string
  readonly btnClear: string
  readonly btnDone: string
}

/**
 * tone → 类名。**只映射类名，不改结构**：两个 tone 的 DOM 必须一模一样，
 * 否则「同一控件两个形状」又要靠人肉对齐（这就是本次要修的病）。
 */
const SKINS: Record<'dark' | 'theme', Skin> = {
  dark: {
    pop: 'csChipPop csChipPopCamera',
    title: 'csChipPopSection',
    sub: 'csChipPopSub',
    cols: 'csCameraCols',
    col: 'csCameraCol',
    label: 'csCameraColLabel',
    step: 'csCameraStep',
    input: 'csCameraValue csCameraInput',
    config: 'csCameraConfig',
    configLabel: 'csCameraConfigLabel',
    configValue: 'csCameraConfigValue',
    configEmpty: 'csCameraConfigValue',
    miss: 'csChipPopSub',
    foot: 'csCameraFoot',
    btn: 'csInputPill csInputPillIconWide',
    btnClear: 'csInputPill csInputPillIconWide',
    btnDone: 'csInputPill csInputPillIconWide csInputPillAccent',
  },
  theme: {
    pop: 'csChipPop csRigPop',
    title: 'csRigTitle',
    sub: 'csRigSub',
    cols: 'csRigCols',
    col: 'csRigCol',
    label: 'csRigColLabel',
    step: 'csRigStep',
    input: 'csRigInput',
    config: 'csRigConfig',
    configLabel: 'csRigConfigLabel',
    configValue: 'csRigConfigValue',
    configEmpty: 'csRigConfigEmpty',
    miss: 'csRigMiss',
    foot: 'csRigFoot',
    btn: 'csRigBtn',
    btnClear: 'csRigBtn',
    btnDone: 'csRigBtn csRigBtnPrimary',
  },
}

export function RigPicker(props: RigPickerProps): ReturnType<typeof import('react').createElement> {
  const { tone, channel, subtitle, disabled = false } = props
  const { t } = useStudioUi()
  const skin = SKINS[tone]
  const rig = normalizeRig(props.value)
  const body = rig.body ?? ''
  const lens = rig.lens ?? ''
  const focal = rig.focal ?? ''
  const aperture = rig.aperture ?? ''

  // 草稿受控：外部值变了（重置 / 重新载入 / 另一次步进）框里必须跟着变。
  // 依赖必须是四个字符串而非 `props.value` 身份 —— 调用方每次都新建对象，
  // 用对象当依赖会在每次渲染把正在输入的草稿清掉。
  const [drafts, setDrafts] = useState<Record<RigAxis, string>>({ body, lens, focal, aperture })
  useEffect(() => {
    setDrafts({ body, lens, focal, aperture })
  }, [body, lens, focal, aperture])

  const inputs = useRef<Partial<Record<RigAxis, HTMLInputElement | null>>>({})
  // 打开面板就把焦点放到第一个有值的轴（全空则第一个）——四轴是连续填写的面，
  // 打开后还要再点一次输入框才「开始」是多余的一步。
  useEffect(() => {
    const first = RIG_AXES.find(axis => (rig[axis.key] ?? '') !== '')?.key ?? RIG_AXES[0]?.key ?? 'body'
    inputs.current[first]?.focus()
    // 仅挂载时定位（之后的重渲染不该抢焦点）。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /** 草稿合并成一份 rig（步进前先 flush，避免「草稿被步进覆盖」）。 */
  const merged = (): BriefRig => normalizeRig({
    body: drafts.body,
    lens: drafts.lens,
    focal: drafts.focal,
    aperture: drafts.aperture,
  })

  /**
   * Esc 在这里收，**并吞掉冒泡**。
   *
   * 与规格「Esc 冒泡到卡片根统一处理」的偏差是刻意的：brief 侧的弹层是 `BriefEditor`
   * 的**局部**状态，卡片根的 `openPop` 根本不知道它开着 —— 不在这里收，Esc 会一路走到
   * `closeKeepingDraft()`，把整张节点卡关掉（比不响应更坏）。两个入口都传 `onDone`，
   * 所以行为一致：Esc = 关面板，不动卡片。
   */
  const onKeyDown = (event: { key: string, stopPropagation(): void }): void => {
    if (event.key !== 'Escape') return
    event.stopPropagation()
    props.onDone?.()
  }

  const parts = rigParts(rig)
  const missing = RIG_AXES.some(axis => {
    const value = rig[axis.key]
    return value !== undefined && !CAMERA_RIG_CANDIDATES[axis.key].includes(value)
  })
  const emptyText = channel === 'prefix'
    ? t('rigUnsetPrefix')
    : t('rigUnsetFollowBody')

  return (
    <span className={skin.pop} role="dialog" aria-label={t('rigCamera')} onKeyDown={onKeyDown}>
      <span className={skin.title}>{t('rigCamera')}</span>
      <span className={skin.sub}>{subtitle}</span>
      <span className={skin.cols}>
        {RIG_AXES.map(axis => {
          const axisLabel = t(RIG_AXIS_KEYS[axis.key])
          return (
          <span className={skin.col} key={axis.key} data-axis={axis.key}>
            <span className={skin.label}>{axisLabel}</span>
            <button
              type="button"
              className={skin.step}
              aria-label={t('rigPrevAxis', { axis: axisLabel })}
              disabled={disabled}
              onClick={() => {
                props.onChange(stepRig(merged(), axis.key, -1))
              }}
            >ˆ</button>
            <input
              className={skin.input}
              ref={handle => { inputs.current[axis.key] = handle }}
              value={drafts[axis.key]}
              placeholder={axis.hint}
              title={drafts[axis.key] === '' ? axis.hint : drafts[axis.key]}
              spellCheck={false}
              disabled={disabled}
              onChange={event => {
                const value = event.target.value
                setDrafts(previous => ({ ...previous, [axis.key]: value }))
              }}
              onBlur={() => {
                const value = drafts[axis.key].trim()
                if (value === (rig[axis.key] ?? '')) return
                props.onChange(normalizeRig({ ...rig, [axis.key]: value }))
              }}
              onKeyDown={event => {
                // Enter = 提交（不收键盘焦点，也不算发送）：失焦路径与点击别处完全一致。
                if (event.key !== 'Enter') return
                event.preventDefault()
                event.currentTarget.blur()
              }}
            />
            <button
              type="button"
              className={skin.step}
              aria-label={t('rigNextAxis', { axis: axisLabel })}
              disabled={disabled}
              onClick={() => {
                props.onChange(stepRig(merged(), axis.key, 1))
              }}
            >ˇ</button>
          </span>
          )
        })}
      </span>
      <span className={skin.config}>
        <span className={skin.configLabel}>{t('rigCurrentConfig')}</span>
        {parts.length === 0
          ? <span className={skin.configEmpty}>{emptyText}</span>
          : (
              <span className={skin.configValue}>
                {channel === 'prefix'
                  ? rigToPrefix(rig)
                  : parts.map(part => `${t(RIG_AXIS_KEYS[part.axis])} ${part.value}`).join(' · ')}
              </span>
            )}
      </span>
      {missing && (
        <span className={skin.miss} title={t('rigMissTitle')}>
          {t('rigMissText')}
        </span>
      )}
      <span className={skin.foot}>
        {props.onReset !== undefined && (
          <button
            type="button"
            className={skin.btn}
            disabled={disabled}
            title={t('rigResetTitle', { prefix: rigToPrefix({ ...DEFAULT_RIG }) })}
            onClick={() => { props.onReset?.() }}
          >{t('rigResetRecommend')}</button>
        )}
        {props.onClear !== undefined && (
          <button
            type="button"
            className={skin.btnClear}
            disabled={disabled}
            title={channel === 'prefix' ? t('rigClearPrefixTitle') : t('rigClearBodyTitle')}
            onClick={() => { props.onClear?.() }}
          >{props.clearLabel ?? t('rigClear')}</button>
        )}
        {props.onDone !== undefined && (
          <button
            type="button"
            className={skin.btnDone}
            title={t('rigDoneTitle')}
            onClick={() => { props.onDone?.() }}
          >{t('rigDone')}</button>
        )}
      </span>
    </span>
  )
}
