import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { StudioCanvasNode } from '../../contracts/canvas.js'
import { INSTRUMENTAL_LYRICS } from '../../contracts/canvas.js'
import { canDownloadNode } from '../../canvas-actions.js'
import { generationParamsOf, isReplayable, promptFieldsOf, promptValueOf, referenceSlotOf, resolveReferenceSummaries, typedRefSourcesOf, withPromptField } from '../../node-params.js'
import type { LibraryAsset } from '../../contracts/asset-library.js'
import { libraryMediaUrl } from '../../contracts/asset-library.js'
import type { ResolveRefItem } from '../../contracts/reference.js'
import { copyTextToClipboard } from '../../clipboard-copy.js'
import { resolutionDisplay } from '../../resolution-display.js'
import { isResolutionIdFor } from '../../resolution-tiers.js'
import { KIND_LABEL as KIND_LABELS, OPERATION_LABELS, kindAccentOf } from './labels.js'
import { clipboardEnv } from './clipboard-env.js'
import { PromptEditor } from './PromptEditor.js'
import { ReferenceSlotEditor } from './ReferenceSlotEditor.js'
import { useGenerationSpend } from '../spend-store.js'
import { formatCredits } from '../../account-format.js'
import { useStudioUi, type StudioUiKey } from '../studio-locale.js'

/** 抽屉高度的下限：再矮就连表头都放不下。 */
const MIN_DRAWER_HEIGHT = 148
/** 抽屉拉高时必须给画布留的高度 —— 抽屉占满整屏就没有「参照」可看了。 */
const MIN_CANVAS_VISIBLE = 180

/** CV-198：复制按钮的三态文案（失败必须说出来，不能停在「复制」上装作没事）。 */
const COPY_STATE_LABELS: Readonly<Record<'idle' | 'ok' | 'fail', StudioUiKey>> = {
  idle: 'detailCopy',
  ok: 'setCopied',
  fail: 'detailCopyFail',
}

/**
 * 参数摘要的字段顺序与中文名。只列出**真读得懂**的那几个：把 generationPrompt 的
 * 每个键都摊开是「原始 JSON」那一栏的活（它就在下面，可折叠）。
 * 新增工具带新参数时在这里补一行，不另写一个 if。
 */
const PARAM_READOUTS: ReadonlyArray<{ key: string; labelKey: StudioUiKey; suffix?: string }> = [
  { key: 'aspectRatio', labelKey: 'detailParamAspect' },
  // 「声明档位」而不是「档位」：它与下栏的「真实产物」（mediaWidth×mediaHeight）
  // 是两件事 —— 视频侧 1080P 是上采样，声明 1920×1088 但细节止于 1376×768。
  // 叫同一个名字会让人以为其中一个是错的（2026-10-27 命名收口）。
  { key: 'resolution', labelKey: 'detailParamResolution' },
  { key: 'duration', labelKey: 'detailParamDuration', suffix: 's' },
  { key: 'style', labelKey: 'detailParamStyle' },
  { key: 'model', labelKey: 'detailParamModel' },
  { key: 'keyscale', labelKey: 'detailParamKeyscale' },
  { key: 'language', labelKey: 'detailParamLanguage' },
  { key: 'negativePrompt', labelKey: 'detailParamNegative' },
]

/** Props for the node detail drawer. */
export interface NodeDetailDrawerProps {
  node: StudioCanvasNode
  /** 当前项目全部节点：按 Drama filename 反查参考图缩略图。 */
  allNodes: readonly StudioCanvasNode[]
  /** 抽屉高度（px，设备级偏好，由上层持久化）。 */
  height: number
  onHeightChange(height: number): void
  onClose(): void
  onRename(id: string, title: string): void
  onSetOpacity(id: string, opacity: number): void
  onToggleFlip(id: string, axis: 'flipX' | 'flipY'): void
  onToggleLock(id: string): void
  onToggleVisibility(id: string): void
  onReorder(id: string, direction: 'front' | 'back'): void
  onDelete(id: string): void
  /** 节点级重试（同参数重新生成）。 */
  onRetry(id: string): void
  /** 取消运行中的回合（loading 节点）。 */
  onCancel(id: string): void
  /** 更新节点字段（正文 / 参考图角色 / 强度 / 生成参数）。 */
  onUpdateNode(id: string, updates: Partial<StudioCanvasNode>): void
  /** 把该节点作为引用标记插入右侧聊天输入框。 */
  onReferenceToChat(node: StudioCanvasNode): void
  /** CV-020：把节点的图片/视频/音频产物另存到本地。 */
  onDownload(node: StudioCanvasNode): void
  /** REQ-003：添加参考的第二个来源（全局资产库条目）；缺省 = 只给画布节点。 */
  libraryAssets?: readonly LibraryAsset[]
  /** REQ-003：把节点 id / `lib:<id>` 解析成可下发的 Drama 句柄（Host 侧惰性提升 + 回写源节点）。 */
  onResolveRefs?(refs: readonly string[]): Promise<readonly ResolveRefItem[]>
}

/**
 * 节点详情抽屉 —— 底部通栏、只占画布宽、底边贴时间轴顶边。
 *
 * ## 为什么从「右上角浮动卡」换成「底部抽屉」
 *
 * 旧面板是 `position: fixed; top: 64px; right: 12px`，与节点坐标**毫无关系**：
 * 节点在哪它都在右上角，离被查看的对象很远，还盖住宿主右栏的对话区。换成画布
 * 内的底部抽屉之后：位置由「画布的下边缘」决定（恒定、可预期），横向空间从
 * 320px 变成整个画布宽 —— 一行能读 60+ 字，提示词终于放得下。
 *
 * ## 信息架构：左身份 / 右内容 / 底操作
 *
 * 旧面板 15 行平铺同权，元信息与编辑项混在一起。这里按「读者要用它干什么」分栏：
 * 左栏只读（身份与变换，扫一眼确认「我选中的是什么」），右栏是可编辑的内容
 * （正文 / 提示词 / 参考图 / 参数），底栏是操作（危险项靠右）。
 */
export function NodeDetailDrawer(props: NodeDetailDrawerProps) {
  const { t } = useStudioUi()
  const {
    node, allNodes, height, onHeightChange, onClose, onRename, onSetOpacity, onToggleFlip,
    onToggleLock, onToggleVisibility, onReorder, onDelete, onRetry, onCancel, onUpdateNode,
    onReferenceToChat, onDownload, libraryAssets, onResolveRefs,
  } = props
  const rootRef = useRef<HTMLElement>(null)
  // 实扣（2026-11-24）：金额是从服务端流水派生的，节点上只存 generationId。
  const spend = useGenerationSpend(node.generationId)
  const [editingTitle, setEditingTitle] = useState(false)
  const [titleInput, setTitleInput] = useState(node.title ?? '')
  // CV-198：复制反馈改成三态 —— 此前是布尔，失败时（`.then` 不执行）按钮永远停在
  // 「复制」，用户只会觉得「点了没反应」，而 rejection 还留在控制台里没人看。
  const [copyState, setCopyState] = useState<'idle' | 'ok' | 'fail'>('idle')
  // 容器（.csCanvasBody）高度 —— 抽屉的上下限都由它推出来，而不是猜窗口尺寸。
  const [containerHeight, setContainerHeight] = useState(0)
  const dragRef = useRef<{ startY: number; startHeight: number } | null>(null)
  // CR-073：复制反馈定时器引用（卸载时清理，见下方 effect）。
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => {
    if (copyTimer.current !== null) clearTimeout(copyTimer.current)
  }, [])

  useLayoutEffect(() => {
    const parent = rootRef.current?.parentElement
    if (parent === undefined || parent === null) return
    const update = (): void => { setContainerHeight(parent.clientHeight) }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(parent)
    return () => { observer.disconnect() }
  }, [])

  const operation = node.operationType !== undefined ? (OPERATION_LABELS[node.operationType] ?? node.operationType) : null
  const generationPrompt = node.generationPrompt !== undefined ? node.generationPrompt : null
  const params = generationParamsOf(node)
  const promptFields = promptFieldsOf(node)
  const canRetry = isReplayable(node) && !node.isLoading

  /** 高度上限：容器高度减去必须留给画布的那一段。 */
  const maxHeight = Math.max(MIN_DRAWER_HEIGHT, containerHeight - MIN_CANVAS_VISIBLE)
  const clampHeight = (value: number): number => Math.min(Math.max(value, MIN_DRAWER_HEIGHT), maxHeight)
  // 渲染值也走同一个 clamp：持久化的高度是**上次**窗口下的合法值，窗口变小后
  // 直接照用会把画布压没。上限的唯一定义就是上面这一处。
  const rendered = clampHeight(height)

  // 按 Drama filename 反查参考图节点：把存储里的文件名还原成可视缩略图，
  // 用户不用对着 ref-a1b2.png 这样的句柄猜用的是哪张图。
  // CV-242：未命中的句柄不再静默丢弃——渲染「参考已断链」占位卡，
  // 面板参考数量恒等于参数句柄数（与 prompt 的 <Picture N> 一致）。
  const referenceNames = params === null
    ? []
    : [...new Set([
        typeof params.filename === 'string' ? params.filename : undefined,
        typeof params.styleFilename === 'string' ? params.styleFilename : undefined,
        ...(Array.isArray(params.filenames) ? params.filenames.map(String) : []),
      ].filter((name): name is string => name !== undefined && name.length > 0))]
  // CV-514：显示反查升级 —— refSources.sourceRef（节点 id）优先命中，lib 来源用
  // libraryAssets 回填缩略图；旧数据无来源记录退回 filename 相等匹配。
  const referenceSummaries = resolveReferenceSummaries(
    referenceNames,
    allNodes,
    typedRefSourcesOf(node.generationPrompt),
    libraryAssets,
  )

  const readouts = params === null
    ? []
    : PARAM_READOUTS
      .map(readout => {
        const value = params[readout.key]
        if (typeof value !== 'string' && typeof value !== 'number') return null
        // 档位走展示口径归一（2026-10-27）：历史节点里存着 736p / 2k，直接 String()
        // 会把内部键原样糊到用户脸上（「声明档位 736p」），而同一屏的角标写的是「720P」。
        // 图片下限 720P 后，存量图片节点里可能还存着 480p —— 就地标「已停用」，
        // 否则用户会以为这一档现在还能选（改档位在输入卡菜单里选任一档即生效）。
        if (readout.key === 'resolution') {
          const label = resolutionDisplay(value).label
          const scope = node.kind === 'image' ? 'image' : 'video'
          return isResolutionIdFor(value, scope)
            ? `${t(readout.labelKey)} ${label}`
            : `${t(readout.labelKey)} ${label}${t('detailResDeprecated')}`
        }
        return `${t(readout.labelKey)} ${String(value)}${readout.suffix ?? ''}`
      })
      .filter((text): text is string => text !== null)

  const copyPrompt = (): void => {
    const first = promptFields.length > 0 ? promptValueOf(node, promptFields[0]!.key) : ''
    if (first.length === 0) return
    // CR-073：复制反馈 1.5s 后复位 —— timer 存 ref，卸载时清理，避免面板关闭后
    // 仍对已卸载组件 setState。
    const showFeedback = (state: 'ok' | 'fail'): void => {
      setCopyState(state)
      if (copyTimer.current !== null) clearTimeout(copyTimer.current)
      copyTimer.current = setTimeout(() => {
        copyTimer.current = null
        setCopyState('idle')
      }, 1500)
    }
    // CV-198：写入走全仓唯一的那条链路（`clipboardEnv`），成功失败都反馈。
    void copyTextToClipboard(first, clipboardEnv()).then((result) => {
      showFeedback(result.ok ? 'ok' : 'fail')
    })
  }

  const submitTitle = (): void => {
    setEditingTitle(false)
    if (titleInput.trim().length > 0) onRename(node.id, titleInput.trim())
  }

  /* CV-508：改名 `formatTime` → `formatDateTime`。这一份是**日期**格式化，
     与媒体时间（src/canvas-time.ts 的 formatMediaTime）同名不同义 —— 同名
     会让后来人以为「还有第三份媒体时间实现没收口」。改名不改语义。 */
  const formatDateTime = (value: number): string => {
    const date = new Date(value)
    return Number.isNaN(date.getTime()) ? '-' : date.toLocaleString()
  }

  const resolutionText = (): string => {
    const w = node.mediaWidth
    const h = node.mediaHeight
    return w !== undefined && h !== undefined ? `${w}×${h}` : t('detailUnknown')
  }

  /** 提示词字段提交：只写回本地字段，**不发生成请求**（要重跑由「重试」负责）。 */
  const commitPrompt = (key: string, next: string): void => {
    const raw = withPromptField(node.generationPrompt, key, next)
    if (raw === null) return
    onUpdateNode(node.id, { generationPrompt: raw })
  }

  const onGripPointerDown = (event: React.PointerEvent<HTMLDivElement>): void => {
    dragRef.current = { startY: event.clientY, startHeight: rendered }
    try { event.currentTarget.setPointerCapture(event.pointerId) } catch { /* 指针已释放 */ }
    event.preventDefault()
  }
  const onGripPointerMove = (event: React.PointerEvent<HTMLDivElement>): void => {
    const drag = dragRef.current
    if (drag === null) return
    // 往上拖 = 变高（屏幕 y 向下增长，所以取 startY - clientY）。
    onHeightChange(clampHeight(drag.startHeight + (drag.startY - event.clientY)))
  }
  const onGripPointerUp = (): void => { dragRef.current = null }

  return (
    // CV-197：类型色彩身份挂在抽屉根上 —— 头部那枚「图片/视频/音频」牌面从它
    // 继承 --cs-kind 着色，与画布卡片、图层行、时间轴 chip 同一份判据。
    // 不给抽屉本体染色：它是玻璃浮层，上色会与「浮层最亮档」的层序语义打架。
    <aside
      className={['csDetailDrawer', kindAccentOf(node.kind)].filter(Boolean).join(' ')}
      ref={rootRef}
      style={{ height: rendered }}
      aria-label={t('detailAria')}
    >
      <div
        className="csDetailDrawerGrip"
        role="separator"
        aria-orientation="horizontal"
        aria-label={t('detailGripAria')}
        title={t('detailGripTitle')}
        onPointerDown={onGripPointerDown}
        onPointerMove={onGripPointerMove}
        onPointerUp={onGripPointerUp}
        onPointerCancel={onGripPointerUp}
      />
      <header className="csDetailDrawerHead">
        <span className="csDetailDrawerKind">{KIND_LABELS[node.kind]}{operation !== null ? ` · ${operation}` : ''}</span>
        {editingTitle
          ? (
            <input
              className="csDetailInput"
              value={titleInput}
              autoFocus
              onChange={event => { setTitleInput(event.target.value) }}
              onBlur={submitTitle}
              onKeyDown={event => {
                if (event.key === 'Enter') submitTitle()
                if (event.key === 'Escape') setEditingTitle(false)
              }}
            />
          )
          : (
            <button
              type="button"
              className="csDetailDrawerTitle"
              title={t('detailRenameTitle')}
              onClick={() => { setTitleInput(node.title ?? ''); setEditingTitle(true) }}
            >
              {node.title ?? KIND_LABELS[node.kind]}
            </button>
          )}
        <button type="button" className="csDetailDrawerClose" onClick={onClose} aria-label={t('libCloseDetail')}>×</button>
      </header>

      <div className="csDetailDrawerBody">
        {/* ---- 左栏：只读身份与变换 ---- */}
        <section className="csDetailDrawerCol">
          <h3 className="csDetailDrawerColTitle">{t('detailColIdentity')}</h3>
          {node.toolName !== undefined && (
            <div className="csDetailRow">
              <span className="csDetailLabel">{t('detailRowTool')}</span>
              <span className="csDetailValue" title={node.toolName}>{node.toolName}</span>
            </div>
          )}
          <div className="csDetailRow">
            <span className="csDetailLabel">{t('detailRowCreated')}</span>
            <span className="csDetailValue">{formatDateTime(node.createdAt)}</span>
          </div>
          {(node.kind === 'image' || node.kind === 'video') && (
            <div className="csDetailRow">
              <span className="csDetailLabel">{t('detailRowResolution')}</span>
              <span className="csDetailValue">{resolutionText()}</span>
            </div>
          )}
          {node.duration !== undefined && (
            <div className="csDetailRow">
              <span className="csDetailLabel">{t('detailParamDuration')}</span>
              <span className="csDetailValue">{node.duration}s</span>
            </div>
          )}
          {/* 2026-11-24：本笔真实消耗。有 generationId 才显示这一行 —— 老节点
              （legacy/fal 链路、手写标注、导入素材）没有可查的账，凭空多一行「—」
              只会让人以为账丢了。 */}
          {node.generationId !== undefined && (
            <div className="csDetailRow">
              <span className="csDetailLabel">{t('detailRowSpend')}</span>
              <span
                className="csDetailValue"
                title={spend.phase === 'settled'
                  ? t('detailSpendSettledTitle')
                  : spend.phase === 'pending'
                    ? t('detailSpendPendingTitle')
                    : t('detailSpendMissingTitle')}
              >
                {spend.phase === 'settled' && spend.credits !== null
                  ? formatCredits(spend.credits)
                  : spend.phase === 'pending' ? t('detailSpendSettling') : '—'}
              </span>
            </div>
          )}
          {node.error !== undefined && (
            <div className="csDetailRow csDetailRowTop">
              <span className="csDetailLabel">{t('detailRowError')}</span>
              <span className="csDetailError">{node.error}</span>
            </div>
          )}

          <h3 className="csDetailDrawerColTitle">{t('detailColTransform')}</h3>
          <div className="csDetailRow">
            <span className="csDetailLabel">{t('detailRowOpacity')}</span>
            <input
              className="csDetailRange"
              type="range"
              min={0}
              max={100}
              value={Math.round((node.opacity ?? 1) * 100)}
              onChange={event => { onSetOpacity(node.id, Number(event.target.value) / 100) }}
            />
            <span className="csDetailValue">{Math.round((node.opacity ?? 1) * 100)}%</span>
          </div>
          <div className="csDetailRow">
            <span className="csDetailLabel">{t('detailRowFlip')}</span>
            <button
              type="button"
              className={node.flipX ? 'csDetailButton csDetailButtonActive' : 'csDetailButton'}
              onClick={() => { onToggleFlip(node.id, 'flipX') }}
            >
              {t('detailFlipHorizontal')}
            </button>
            <button
              type="button"
              className={node.flipY ? 'csDetailButton csDetailButtonActive' : 'csDetailButton'}
              onClick={() => { onToggleFlip(node.id, 'flipY') }}
            >
              {t('detailFlipVertical')}
            </button>
          </div>
          <div className="csDetailRow">
            <span className="csDetailLabel">{t('detailRowLayer')}</span>
            <button type="button" className="csDetailButton" onClick={() => { onReorder(node.id, 'front') }}>{t('layerFront')}</button>
            <button type="button" className="csDetailButton" onClick={() => { onReorder(node.id, 'back') }}>{t('layerBack')}</button>
          </div>
          <div className="csDetailRow">
            <span className="csDetailLabel">{t('detailRowLockVisibility')}</span>
            <button
              type="button"
              className={node.locked ? 'csDetailButton csDetailButtonActive' : 'csDetailButton'}
              onClick={() => { onToggleLock(node.id) }}
            >
              {node.locked ? t('detailLocked') : t('layerLock')}
            </button>
            <button
              type="button"
              className={node.visible === false ? 'csDetailButton' : 'csDetailButton csDetailButtonActive'}
              onClick={() => { onToggleVisibility(node.id) }}
            >
              {node.visible === false ? t('detailHidden') : t('detailVisible')}
            </button>
          </div>

          {node.kind === 'image' && (
            <>
              <h3 className="csDetailDrawerColTitle">{t('detailColReference')}</h3>
              <div className="csDetailRow">
                <span className="csDetailLabel">{t('detailRowMark')}</span>
                <button
                  type="button"
                  className={node.isReference ? 'csDetailButton csDetailButtonActive' : 'csDetailButton'}
                  onClick={() => { onUpdateNode(node.id, { isReference: !node.isReference }) }}
                >
                  {node.isReference ? t('detailMarked') : t('detailMarkAsReference')}
                </button>
                <button type="button" className="csDetailButton" onClick={() => { onReferenceToChat(node) }}>
                  {t('libReference')}
                </button>
              </div>
              {node.isReference && (
                <>
                  <div className="csDetailRow">
                    <span className="csDetailLabel">{t('detailRowRole')}</span>
                    <select
                      className="csDetailSelect"
                      value={node.referenceRole ?? 'image'}
                      onChange={event => { onUpdateNode(node.id, { referenceRole: event.target.value as 'image' | 'character' | 'style' | 'frame' }) }}
                    >
                      <option value="image">{t('detailRoleImage')}</option>
                      <option value="character">{t('detailRoleCharacter')}</option>
                      <option value="style">{t('detailRoleStyle')}</option>
                      <option value="frame">{t('detailRoleFrame')}</option>
                    </select>
                  </div>
                  <div className="csDetailRow">
                    <span className="csDetailLabel">{t('detailRowStrength')}</span>
                    <input
                      className="csDetailRange"
                      type="range"
                      min={0}
                      max={100}
                      value={Math.round((node.referenceStrength ?? 1) * 100)}
                      onChange={event => { onUpdateNode(node.id, { referenceStrength: Number(event.target.value) / 100 }) }}
                    />
                    <span className="csDetailValue">{Math.round((node.referenceStrength ?? 1) * 100)}%</span>
                  </div>
                </>
              )}
            </>
          )}
        </section>

        {/* ---- 右栏：内容与生成参数 ---- */}
        <section className="csDetailDrawerCol csDetailDrawerColMain">
          {(node.kind === 'sticky' || node.kind === 'text' || node.kind === 'prompt') && (
            <div className="csDetailBlock">
              <h3 className="csDetailDrawerColTitle">{t('detailColText')}</h3>
              {/* CV-001：正文编辑区（key=node.id 保证切换节点时重置草稿）。失焦提交，仅内容变化时写回。
                  CV-241 Q3：带 url 的文字素材 chip 只读预览 —— 正文来自上传文件，改了也不会写回。 */}
              {node.kind === 'text' && node.url !== undefined ? (
                <textarea
                  key={node.id}
                  className="csDetailTextarea"
                  rows={6}
                  value={node.text ?? node.title ?? ''}
                  readOnly
                />
              ) : (
                <textarea
                  key={node.id}
                  className="csDetailTextarea"
                  rows={6}
                  defaultValue={node.text ?? node.title ?? ''}
                  onBlur={event => {
                    const next = event.target.value
                    if (next !== (node.text ?? node.title ?? '')) onUpdateNode(node.id, { text: next })
                  }}
                />
              )}
            </div>
          )}

          {promptFields.length > 0 && (
            <div className="csDetailBlock">
              {promptFields.map(field => (
                <PromptEditor
                  key={field.key}
                  nodeId={node.id}
                  label={field.label}
                  value={promptValueOf(node, field.key)}
                  onCommit={next => { commitPrompt(field.key, next) }}
                  {...(node.isLoading === true ? { disabled: true } : {})}
                />
              ))}
              <div className="csDetailRow">
                <span className="csDetailLabel">{t('detailRowPrompt')}</span>
                <div className="csDetailActions">
                  <button type="button" className="csDetailButton" onClick={copyPrompt}>{t(COPY_STATE_LABELS[copyState])}</button>
                </div>
              </div>
            </div>
          )}

          {/* REQ-003：参考位可编辑（增 / 删 / 换 / 重排 + 位次读数）。
              不在槽位表里的工具（分析类等）保留只读展示 —— 不制造"以前看得到、现在看不到"。 */}
          {referenceSlotOf(node) !== null ? (
            <ReferenceSlotEditor
              node={node}
              allNodes={allNodes}
              {...(libraryAssets === undefined ? {} : { libraryAssets })}
              onUpdateNode={onUpdateNode}
              {...(onResolveRefs === undefined ? {} : { onResolveRefs })}
            />
          ) : referenceSummaries.length > 0 && (
            <div className="csDetailBlock">
              <h3 className="csDetailDrawerColTitle">{t('detailRefSummaryTitle')}</h3>
              <span className="csDetailRefThumbs">
                {referenceSummaries.map(ref => ref.node !== null && ref.node.kind === 'image' ? (
                  <img
                    key={ref.name}
                    className="csDetailRefThumb"
                    // CR-074：url 缺失时不渲染空 src 破图（刷新后 filename 对不上等）。
                    src={ref.node.url}
                    alt={ref.node.title ?? ref.node.filename ?? ''}
                    title={ref.node.title ?? ref.node.filename ?? ''}
                  />
                ) : ref.lib !== undefined && ref.lib !== null && ref.lib.media.find(entry => entry.kind === 'image') !== undefined ? (
                  // CV-514：来源是资产库（sourceRef = lib:<id>）——旧路径这里必然显示
                  // 「参考已断链」（库句柄结构上匹配不到画布节点），现在用库资产回填缩略图。
                  <img
                    key={ref.name}
                    className="csDetailRefThumb"
                    src={libraryMediaUrl(ref.lib.id, (ref.lib.media.find(entry => entry.kind === 'image') as { file: string }).file)}
                    alt={ref.lib.name}
                    title={t('detailRefLibTitle', { name: ref.lib.name })}
                  />
                ) : ref.node !== null ? (
                  // A-1 复核 hotfix ①：非图片节点（历史数据里视频/文本曾被解析进参考）
                  // 不进 `<img>`——mp4/文本塞 img 就是破图；如实标出类型，不假装是图。
                  <span
                    key={ref.name}
                    className="csDetailRefBroken"
                    title={t('detailRefNonImageTitle', { name: ref.name, kind: t(ref.node.kind === 'video' ? 'detailRefKindVideo' : ref.node.kind === 'audio' ? 'detailRefKindAudio' : 'detailRefKindText') })}
                  >
                    {t('detailRefNonImage')}
                  </span>
                ) : (
                  // CV-242：句柄在画布上已无持有者（节点被删 / Host 回写被旧副本覆盖）。
                  // 占位不猜——不假装是别的图，句柄名进 title 供排查。
                  <span
                    key={ref.name}
                    className="csDetailRefBroken"
                    title={t('detailRefBrokenTitle', { name: ref.name })}
                  >
                    {t('detailRefBroken')}
                  </span>
                ))}
              </span>
            </div>
          )}

          {node.kind === 'audio' && node.url !== undefined && (
            <div className="csDetailBlock">
              <h3 className="csDetailDrawerColTitle">{t('detailColPreview')}</h3>
              <audio className="csDetailAudio" src={node.url} controls preload="metadata" />
            </div>
          )}

          {/* CV-130：歌词全文（画布卡片只有一行摘要，这里给完整可读的一份）。
              [Instrumental] 是占位串不是歌词，翻译成人类说法再展示。 */}
          {node.kind === 'audio' && node.lyrics !== undefined && (
            <div className="csDetailBlock">
              <h3 className="csDetailDrawerColTitle">{t('detailColLyrics')}</h3>
              {node.lyrics === INSTRUMENTAL_LYRICS
                ? <span className="csDetailValue">{t('detailInstrumental')}</span>
                : <pre className="csDetailPrompt csDetailLyrics">{node.lyrics}</pre>}
            </div>
          )}

          {node.script !== undefined && node.script.length > 0 && (
            <div className="csDetailBlock">
              <h3 className="csDetailDrawerColTitle">{t('detailColScript')}</h3>
              <pre className="csDetailPrompt">{node.script}</pre>
            </div>
          )}

          {readouts.length > 0 && (
            <div className="csDetailBlock">
              <h3 className="csDetailDrawerColTitle">{t('detailColParams')}</h3>
              <p className="csDetailReadouts">{readouts.join('　·　')}</p>
            </div>
          )}

          {generationPrompt !== null && (
            <div className="csDetailBlock">
              <details className="csDetailRaw">
                <summary>{t('detailColRaw')}</summary>
                <pre className="csDetailPrompt">{generationPrompt}</pre>
              </details>
            </div>
          )}
        </section>
      </div>

      {/* ---- 底栏：操作（危险项靠右） ---- */}
      <footer className="csDetailDrawerFoot">
        {canRetry && (
          <button type="button" className="csDetailButton" title={t('detailRetryTitle')} onClick={() => { onRetry(node.id) }}>
            {t('detailRetry')}
          </button>
        )}
        {canDownloadNode(node) && (
          <button type="button" className="csDetailButton" onClick={() => { onDownload(node) }}>{t('detailDownload')}</button>
        )}
        <span className="csDetailFootSpacer" />
        {node.isLoading && (
          <button type="button" className="csDetailButton" onClick={() => { onCancel(node.id) }}>{t('detailInterrupt')}</button>
        )}
        <button type="button" className="csDetailButton csDetailButtonDanger" onClick={() => { onDelete(node.id) }}>{t('delete')}</button>
      </footer>
    </aside>
  )
}
