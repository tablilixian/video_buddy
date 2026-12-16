import { useRef } from 'react'
import type { StudioCanvasNodeKind } from '../../contracts/canvas.js'
import { mediaAcceptAttribute } from '../../media-extension.js'
import { useStudioUi } from '../studio-locale.js'

/** Manually addable node kinds (media comes from agent generation). */
type ManualNodeKind = Extract<StudioCanvasNodeKind, 'sticky' | 'text' | 'prompt'>

/** Props for the floating canvas toolbar. */
export interface CanvasToolbarProps {
  canUndo: boolean
  canRedo: boolean
  selectedCount: number
  hasSelection: boolean
  onUndo(): void
  onRedo(): void
  onDelete(): void
  onGroup(): void
  onUngroup(): void
  /** One-click overlap-free arrange (the only layout action by design). */
  onAutoArrange(): void
  /** REQ-036：历程瀑布流视图开关（true = 历程视图，只读投影渲染）。 */
  waterfall: boolean
  onToggleWaterfall(): void
  onAddNode(kind: ManualNodeKind): void
  /** P8.1 → CV-241 D3：打开本地文件选择器上传**四类文件**（自动分类落对应节点）。 */
  onUploadFile(file: File): void
  /** Toggle the layer list overlay inside the canvas. */
  layersOpen: boolean
  onToggleLayers(): void
  /** Current zoom level (percent) shown next to the zoom buttons. */
  scale: number
  onZoomOut(): void
  onZoomIn(): void
  onFitContent(): void
  onResetZoom(): void
  /** Show / hide the minimap overlay. */
  minimapVisible: boolean
  onToggleMinimap(): void
  /** CV-065：打开全屏技能广场（lobby 态另有「浏览全部」入口，此处为 work 态入口）。 */
  onOpenSkills(): void
  /** REQ-001：打开全局资产库全屏页（lobby 态另有 LobbyHero 按钮入口）。 */
  onOpenLibrary(): void
  /** 打开 Canvas Studio 设置弹窗（配置 Drama 基址 / 时长 / Key）。 */
  onOpenSettings(): void
  /**
   * CV-511：是否**显示**已废弃（retired/superseded）的素材节点。
   *
   * 语义与 `showAuxiliary` 对齐（true = 显示）。此前这里是「隐藏」语义，且它与
   * 画布内部的渲染开关是**两个独立 state、默认值还相反** ⇒ 图标状态与实际显示
   * 对不上：工具栏显示「睁眼」，但作废节点其实早已被画布隐藏。
   */
  showDeprecated: boolean
  onToggleShowDeprecated(): void
  /** D-1：显示/隐藏辅助卡（末帧等 extract_last_frame 产物，画布默认收起）。 */
  showAuxiliary: boolean
  onToggleShowAuxiliary(): void
  /** CV-246：生成历史抽屉显隐（图标在最右组）。 */
  historyOpen: boolean
  onToggleHistory(): void
}

/**
 * 顶部工具栏分组可见性（2026-08-31）：**功能全部保留，仅控制入口显示**。
 *
 * 当前隐藏：撤销/重做、删除/编组/解组、+便签/+文本/+提示（用户 2026-08-31 指定）；
 * 技能广场 / 资产库 / 辅助卡开关（2026-11-16 用户指定隐藏：前两者 lobby 态已有独立入口，
 * 辅助卡为低频实现细节，默认收起）。
 * 保留：上传文件（CV-241 统一四类入口）、缩放；整理布局 / 图层 / 小地图移至最右侧图标组
 * （CV-059，2026-09-01 用户指定）。
 * 设置按钮已移除（CV-059 拍板：设置入口 = app 左下角全局入口）。
 * 需要恢复某一组：把对应项改为 `true` 即可（组件与回调一直在，无死代码）。
 */
const TOOLBAR_VISIBILITY = {
  /** 撤销 / 重做（Ctrl+Z / Ctrl+Shift+Z）。 */
  undoRedo: false,
  /** 删除 / 编组 / 解组（节点右键菜单已提供同名命令）。 */
  editing: false,
  /** 整理布局：一键无重叠排列 + 适配视野（图标在最右组）。 */
  arrange: true,
  /** + 便签 / + 文本 / + 提示（手动素材；主链路产物由 agent 生成）。 */
  create: false,
  /** CV-241 D3：上传图片/视频/音频/文字（一个入口，内部按扩展名分类）。 */
  upload: true,
  /** 显示 / 隐藏图层面板（图标在最右组）。 */
  layers: true,
  /** 缩放：百分比 / − / + / 适配内容 / 1:1。 */
  zoom: true,
  /** 显示 / 隐藏小地图（图标在最右组）。 */
  minimap: true,
  /** CV-059：画布设置按钮已移除，设置入口 = app 左下角全局入口。 */
  settings: false,
  /** CV-065：技能广场（2026-11-16 用户指定隐藏：lobby 态已有独立入口）。 */
  skills: false,
  /** REQ-001：资产库（2026-11-16 用户指定隐藏：lobby 态已有独立入口）。 */
  library: false,
  /** D-1：辅助卡开关（2026-11-16 用户指定隐藏：低频实现细节概念，默认收起即可）。 */
  auxiliary: false,
} as const

/**
 * The canvas toolbar: undo/redo, selection editing (delete/group/ungroup),
 * the one-click arrange, and manual node creation (sticky/text/prompt).
 * Everything is props-driven — the frame wires the store actions.
 * Group visibility is driven by {@link TOOLBAR_VISIBILITY}.
 *
 * CV-059：设置按钮移除（入口 = app 左下角全局设置），`onOpenSettings` 保留在
 * props 上仅作接线预留；右侧图标组 = 整理布局 / 图层 / 小地图。
 */
export function CanvasToolbar(props: CanvasToolbarProps) {
  const { canUndo, canRedo, selectedCount, hasSelection, onUndo, onRedo, onDelete, onGroup, onUngroup, onAutoArrange, waterfall, onToggleWaterfall, onAddNode, onUploadFile, layersOpen, onToggleLayers, scale, onZoomOut, onZoomIn, onFitContent, onResetZoom, minimapVisible, onToggleMinimap, onOpenSkills, onOpenLibrary, showDeprecated, onToggleShowDeprecated, showAuxiliary, onToggleShowAuxiliary, historyOpen, onToggleHistory } = props
  const uploadInputRef = useRef<HTMLInputElement>(null)
  const { t } = useStudioUi()
  return (
    <div className="csToolbar">
      {TOOLBAR_VISIBILITY.undoRedo && (
      <div className="csToolbarGroup">
        <button type="button" className="csToolbarButton" disabled={!canUndo} title={t('undoTitle')} onClick={onUndo}>↩ {t('undo')}</button>
        <button type="button" className="csToolbarButton" disabled={!canRedo} title={t('redoTitle')} onClick={onRedo}>↪ {t('redo')}</button>
      </div>
      )}
      {TOOLBAR_VISIBILITY.editing && (
      <div className="csToolbarGroup">
        <button type="button" className="csToolbarButton" disabled={!hasSelection} title={t('delete')} onClick={onDelete}>{t('delete')}</button>
        <button type="button" className="csToolbarButton" disabled={selectedCount < 2} title={t('group')} onClick={onGroup}>{t('group')}</button>
        <button type="button" className="csToolbarButton" disabled={selectedCount !== 1} title={t('ungroup')} onClick={onUngroup}>{t('ungroup')}</button>
      </div>
      )}
      {TOOLBAR_VISIBILITY.create && (
      <div className="csToolbarGroup">
        <button type="button" className="csToolbarButton" onClick={() => { onAddNode('sticky') }}>{t('addSticky')}</button>
        <button type="button" className="csToolbarButton" onClick={() => { onAddNode('text') }}>{t('addText')}</button>
        <button type="button" className="csToolbarButton" onClick={() => { onAddNode('prompt') }}>{t('addPrompt')}</button>
      </div>
      )}      {TOOLBAR_VISIBILITY.upload && (
      <div className="csToolbarGroup">
        <button
          type="button"
          className="csToolbarButton"
          title={t('uploadTitle')}
          onClick={() => { uploadInputRef.current?.click() }}
        >
          {t('uploadFiles')}
        </button>
        <input
          ref={uploadInputRef}
          type="file"
          accept={mediaAcceptAttribute()}
          style={{ display: 'none' }}
          onChange={(event) => {
            const file = event.target.files?.[0]
            if (file !== undefined) onUploadFile(file)
            event.target.value = ''
          }}
        />
      </div>
      )}
      {TOOLBAR_VISIBILITY.zoom && (
      <div className="csToolbarGroup">
        <span className="csToolbarZoomValue">{Math.round(scale * 100)}%</span>
        <button type="button" className="csToolbarButton" title={t('zoomOutTitle')} aria-label={t('zoomOutTitle')} onClick={onZoomOut}>−</button>
        <button type="button" className="csToolbarButton" title={t('zoomInTitle')} aria-label={t('zoomInTitle')} onClick={onZoomIn}>+</button>
        <button type="button" className="csToolbarButton" title={t('fitContentTitle')} aria-label={t('fitContentTitle')} onClick={onFitContent}>⤢</button>
        <button type="button" className="csToolbarButton" title={t('resetZoomTitle')} aria-label={t('resetZoomTitle')} onClick={onResetZoom}>1:1</button>
      </div>
      )}
      {/* CV-059：最右侧图标组 —— 整理布局 / 图层 / 小地图（原文字按钮图标化，
          原设置按钮位；设置入口移至 app 左下角全局入口，按钮已删）。 */}
      {(TOOLBAR_VISIBILITY.arrange || TOOLBAR_VISIBILITY.layers || TOOLBAR_VISIBILITY.minimap) && (
      <div className="csToolbarGroup csToolbarGroupEnd">
        {/* REQ-036：历程视图开关 —— REQ-040 A 期（D1）历程视图为**默认主视图**，
            按钮语义 = 「切到自由画布 / 切回历程」双向切换（激活态 = 当前在历程）。 */}
        <button
          type="button"
          className={waterfall ? 'csToolbarButton csToolbarIconButton csToolbarIconActive' : 'csToolbarButton csToolbarIconButton'}
          title={waterfall ? t('waterfallFreeTitle') : t('waterfallTimelineTitle')}
          aria-label={waterfall ? t('waterfallFreeLabel') : t('waterfallTimelineLabel')}
          aria-pressed={waterfall}
          onClick={onToggleWaterfall}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <rect x="3" y="3" width="14" height="4" rx="1" />
            <rect x="3" y="10" width="10" height="4" rx="1" />
            <rect x="3" y="17" width="12" height="4" rx="1" />
          </svg>
        </button>
        {TOOLBAR_VISIBILITY.arrange && (
          <button type="button" className="csToolbarButton csToolbarIconButton" title={t('arrangeTitle')} aria-label={t('arrangeLabel')} onClick={onAutoArrange}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <rect x="3" y="3" width="7" height="7" rx="1" />
              <rect x="14" y="3" width="7" height="7" rx="1" />
              <rect x="14" y="14" width="7" height="7" rx="1" />
              <rect x="3" y="14" width="7" height="7" rx="1" />
            </svg>
          </button>
        )}
        <button
          type="button"
          className={showDeprecated ? 'csToolbarButton csToolbarIconButton' : 'csToolbarButton csToolbarIconButton csToolbarIconActive'}
          title={showDeprecated ? t('deprecatedHide') : t('deprecatedShow')}
          aria-label={showDeprecated ? t('deprecatedHide') : t('deprecatedShow')}
          aria-pressed={showDeprecated}
          onClick={onToggleShowDeprecated}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            {showDeprecated ? (
              <>
                <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                <circle cx="12" cy="12" r="3" />
              </>
            ) : (
              <>
                <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94" />
                <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19" />
                <line x1="1" y1="1" x2="23" y2="23" />
              </>
            )}
          </svg>
        </button>
        {/* D-1：辅助卡开关 —— 末帧等机器产物默认收起；icon = 图片卡（收起态加斜杠，
            与废弃素材的眼睛图标区分）。2026-11-16：入口隐藏（TOOLBAR_VISIBILITY.auxiliary）。 */}
        {TOOLBAR_VISIBILITY.auxiliary && (
        <button
          type="button"
          className={showAuxiliary ? 'csToolbarButton csToolbarIconButton csToolbarIconActive' : 'csToolbarButton csToolbarIconButton'}
          title={showAuxiliary ? t('auxiliaryHideTitle') : t('auxiliaryShowTitle')}
          aria-label={showAuxiliary ? t('auxiliaryHideLabel') : t('auxiliaryShowLabel')}
          aria-pressed={showAuxiliary}
          onClick={onToggleShowAuxiliary}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <rect x="3" y="3" width="18" height="18" rx="2" />
            <circle cx="8.5" cy="8.5" r="1.5" />
            <path d="M21 15l-5-5L5 21" />
            {!showAuxiliary && <line x1="3" y1="3" x2="21" y2="21" />}
          </svg>
        </button>
        )}
        {/* CV-065：技能广场入口（2026-11-16：入口隐藏，lobby 态「浏览全部」保留）。 */}
        {TOOLBAR_VISIBILITY.skills && (
        <button
          type="button"
          className="csToolbarButton csToolbarIconButton"
          title={t('skillsTitle')}
          aria-label={t('skillsLabel')}
          onClick={onOpenSkills}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <rect x="3" y="3" width="8" height="8" rx="2" />
            <rect x="13" y="3" width="8" height="8" rx="2" />
            <rect x="3" y="13" width="8" height="8" rx="2" />
            <circle cx="17" cy="17" r="2.6" />
          </svg>
        </button>
        )}
        {/* REQ-001：全局资产库入口（2026-11-16：入口隐藏，lobby 态 LobbyHero 按钮保留）。 */}
        {TOOLBAR_VISIBILITY.library && (
        <button
          type="button"
          className="csToolbarButton csToolbarIconButton"
          title={t('libraryTitle')}
          aria-label={t('libraryLabel')}
          onClick={onOpenLibrary}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M21 8v13H3V8" />
            <path d="M1 3h22v5H1z" />
            <path d="M10 12h4" />
          </svg>
        </button>
        )}
        {TOOLBAR_VISIBILITY.layers && (
          <button
            type="button"
            className={layersOpen ? 'csToolbarButton csToolbarIconButton csToolbarIconActive' : 'csToolbarButton csToolbarIconButton'}
            title={layersOpen ? t('layersHide') : t('layersShow')}
            aria-label={layersOpen ? t('layersHide') : t('layersShow')}
            aria-pressed={layersOpen}
            onClick={onToggleLayers}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <polygon points="12 2 2 7 12 12 22 7 12 2" />
              <polyline points="2 17 12 22 22 17" />
              <polyline points="2 12 12 17 22 12" />
            </svg>
          </button>
        )}
        {/* CV-246：生成历史（时钟图标；右键抽屉展示本项目全部生成产物）。 */}
        <button
          type="button"
          className={historyOpen ? 'csToolbarButton csToolbarIconButton csToolbarIconActive' : 'csToolbarButton csToolbarIconButton'}
          title={historyOpen ? t('historyHide') : t('historyShowTitle')}
          aria-label={historyOpen ? t('historyHide') : t('historyShowLabel')}
          aria-pressed={historyOpen}
          onClick={onToggleHistory}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="12" cy="13" r="8" />
            <path d="M12 9v4l2.5 2.5" />
            <path d="M9 2h6" />
          </svg>
        </button>
        {TOOLBAR_VISIBILITY.minimap && (
          <button
            type="button"
            className={minimapVisible ? 'csToolbarButton csToolbarIconButton csToolbarIconActive' : 'csToolbarButton csToolbarIconButton'}
            title={minimapVisible ? t('minimapHide') : t('minimapShow')}
            aria-label={minimapVisible ? t('minimapHide') : t('minimapShow')}
            aria-pressed={minimapVisible}
            onClick={onToggleMinimap}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <polygon points="1 6 1 22 8 18 16 22 23 18 23 2 16 6 8 2 1 6" />
              <line x1="8" y1="2" x2="8" y2="18" />
              <line x1="16" y1="6" x2="16" y2="22" />
            </svg>
          </button>
        )}
      </div>
      )}
    </div>
  )
}