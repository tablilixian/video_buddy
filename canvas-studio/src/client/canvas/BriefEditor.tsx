/**
 * REQ-043（CV-520）：视频节点的**母语编辑面**（三层结构）。
 *
 * ```
 * ① 本镜描述 · 来自分镜 S1-Sh1 · 母语   画面 / 运镜 / 声音 可编辑 + 验收要素只读
 * ② 选项行                              风格 ▾  摄像机 ▾  运镜 ▾  节奏 ▾
 * ③ 英文提示词 · 六段 · 只读            默认折叠；过期时标「已过期」+ 半透明
 * ```
 *
 * ## 为什么单独成组件
 *
 * `NodeInputCard` 已 2200+ 行，把三层结构塞进去会让那个文件继续膨胀；且这三层的
 * 生命周期（草稿 / 浮层 / 过期判定）与输入卡其余部分无关。真正的接线点只有两处：
 * 提示词区替换 + 底栏前缀 chip 收起（见 `NodeInputCard` 的 `isVideo && brief !== null`
 * 分支）。
 *
 * ## 三条纪律（与 `src/native-brief.ts` 的铁律一一对应）
 *
 * 1. **选项存 id 不存文本**：`look.styleId` / `look.moves[]` / `look.pace` / `look.rig`
 *    直接从 brief 读，**不反查正文**——反查是「模型写散文 ⇒ 永远匹配不上」的根因。
 * 2. **改母语与改选项一个字都不写 `params.prompt`**：本组件只调 `onBriefChange` /
 *    `onLookChange`，英文由 `native-brief` 标成过期，等重写环节重出。
 * 3. **选中即关浮层**：单选语义（风格 / 节奏）。运镜是多选，也照此——想选第二个再点开；
 *    摄像机四轴是连续填写，不自动关，给显式「完成」出口。
 *
 * 组件是**纯 props 面**（无 useStudio / 无 store 依赖），与 `StyleHintBar` 同款，
 * 因此可直接在 `scripts/probe` 里挂载做像素级预览。
 */
import { useEffect, useMemo, useState } from 'react'
import { CAMERA_MOVES, FILM_PACES, filmPaceLabel } from '../../camera-moves.js'
import { VISUAL_STYLES } from '../../visual-styles.js'
import type { BriefLook, NativeBrief } from '../../native-brief.js'
import { DEFAULT_RIG, rigParts, rigSummary } from '../../camera-rig.js'
import { FilmSetupPanel, type FilmTab } from './FilmSetupPanel.js'
import { RigPicker } from './RigPicker.js'
import { StylePicker } from './StylePicker.js'
import { useStudioUi, type StudioUiTranslate } from '../studio-locale.js'
import { visualStyleDisplayName } from '../../visual-styles.js'

/** 母语段（段名不带英文——用户不需要知道 `subject_definitions` 这类键名）。 */
const NATIVE_FIELDS = [
  { key: 'scene', labelKey: 'briefSceneLabel', hintKey: 'briefSceneHint' },
  { key: 'cameraText', labelKey: 'briefCameraLabel', hintKey: 'briefCameraHint' },
  { key: 'audio', labelKey: 'briefAudioLabel', hintKey: 'briefAudioHint' },
] as const

type NativeKey = (typeof NATIVE_FIELDS)[number]['key']

type Pop = 'style' | 'rig' | 'moves' | 'pace' | null

/** 英文层要显示的六段（由调用方从 `promptSpec` 派生，本组件不解析）。 */
export interface BriefSegmentView {
  readonly key: string
  readonly zh: string
  readonly labelKey: import('../../prompt-spec.js').SegmentLabelKey
  readonly en: string
}

export interface BriefEditorProps {
  readonly brief: NativeBrief
  /** 是否从分镜卡派生（`params.shotNodeIds` 命中分镜节点）。false = 不弹 ①②。 */
  readonly hasLineage: boolean
  /** 英文六段（派生产物）。 */
  readonly segments: readonly BriefSegmentView[]
  /** 英文是否过期（`briefRev ≠ promptRev`）。 */
  readonly stale: boolean
  /** 分镜卡正文是否已更新（`sourceHash` 不匹配）；true 时给「重新载入」出口。 */
  readonly sourceStale?: boolean
  /** 重写进行中（按钮禁用 + 文案切换）。 */
  readonly rewriting?: boolean
  readonly disabled?: boolean
  /** 改母语字段（失焦提交）。 */
  onBriefChange(patch: Partial<Pick<NativeBrief, 'scene' | 'cameraText' | 'audio'>>): void
  /** 改选项（存 id；`undefined` = 删键）。 */
  onLookChange(patch: Partial<BriefLook>): void
  /** 从分镜重新抓快照（覆盖当前母语）。 */
  onReloadFromShot?(): void
}

/** 母语字段字数徽标（空值不显示「0 字」，改说「未填 · 点开补」）。 */
function countLabel(value: string, t: StudioUiTranslate): string {
  return t('briefCharCount', { count: value.length })
}

export function BriefEditor(props: BriefEditorProps): ReturnType<typeof import('react').createElement> {
  const { brief, hasLineage, segments, stale, sourceStale = false, rewriting = false, disabled = false } = props
  const { t, snapshot } = useStudioUi()
  const useEn = snapshot.active === 'en'
  const [open, setOpen] = useState<Record<string, boolean>>({ scene: true, cameraText: false, audio: false, en: false })
  const [pop, setPop] = useState<Pop>(null)
  /**
   * 运镜 / 节奏共用一个面板（与底栏那条运镜 chip 是同一个 `FilmSetupPanel`）。
   * 点哪个 chip 打开就停在哪个 tab；面板内的 tab 是受控的，切了内容跟着换
   * ——原先两边各自写死 tab、切换回调是空函数，tab 是死按钮。
   */
  const [filmTab, setFilmTab] = useState<FilmTab>('moves')
  // 草稿受控：外部 brief 变了（例如「从分镜重新载入」）框里必须跟着变。用
  // `defaultValue` 会出现「值变了但框里还是旧的」——静默不一致比不显示更坏。
  const [drafts, setDrafts] = useState<Record<NativeKey, string>>({
    scene: brief.scene,
    cameraText: brief.cameraText,
    audio: brief.audio,
  })
  useEffect(() => {
    setDrafts({ scene: brief.scene, cameraText: brief.cameraText, audio: brief.audio })
  }, [brief.scene, brief.cameraText, brief.audio])

  const styleLabel = useMemo(() => {
    const found = VISUAL_STYLES.find(candidate => candidate.id === brief.look.styleId)
    return found === undefined ? t('briefStyleFallback') : visualStyleDisplayName(found, snapshot.active)
  }, [brief.look.styleId, snapshot.active, t])

  // chip 文案与底栏前缀通道共用同一份摘要规则（短轴优先 + 截断 + 计数）——
  // 改造前两边各写一份，措辞与取舍迟早漂开。
  const rigLabel = useMemo(() => rigSummary(brief.look.rig, t('rigCamera')), [brief.look.rig, t])

  const moveLabels = useMemo(
    () => (brief.look.moves ?? []).map(id => {
      const found = CAMERA_MOVES.find(move => move.id === id)
      return found === undefined ? id : (useEn ? found.en : found.name)
    }),
    [brief.look.moves, useEn],
  )
  // 多个运镜不能把 chip 撑破：只显示前两个 + 计数。
  const moveLabel = moveLabels.length === 0
    ? t('briefCameraTag')
    : moveLabels.length <= 2
      ? t('briefCameraWithMoves', { moves: moveLabels.join('/') })
      : t('briefCameraMore', { moves: moveLabels.slice(0, 2).join('/'), rest: moveLabels.length - 2 })
  /** 选了运镜选项 ⇒ 母语「运镜」那段的机位动作被接管（只标原文，不改原文）。 */
  const cameraOverridden = moveLabels.length > 0

  const paceLabel = useMemo(() => {
    const found = FILM_PACES.find(pace => pace.en === brief.look.pace)
    return found === undefined ? t('briefPaceFallback') : filmPaceLabel(found, snapshot.active)
  }, [brief.look.pace, snapshot.active, t])

  /** 母语编辑：本地草稿 → 失焦才提交（与真组件「编辑不触发」纪律一致）。 */
  const commitField = (key: NativeKey): void => {
    const value = drafts[key]
    if (value === brief[key]) return
    props.onBriefChange({ [key]: value } as Partial<Pick<NativeBrief, NativeKey>>)
  }

  useEffect(() => {
    if (rewriting) setOpen(previous => ({ ...previous, en: true }))
  }, [rewriting])

  /** 选项写入的公共出口：写 brief.look + 关浮层（选中即关是用户的明确要求）。 */
  const commitLook = (patch: Partial<BriefLook>): void => {
    props.onLookChange(patch)
    setPop(null)
  }

  /**
   * 运镜 / 节奏两个 chip 共用**同一个**面板实例内容（`FilmSetupPanel` → 688px
   * `.csFilmPop`，即卡片底栏那条运镜 chip 用的同一套）：宽度、卡片尺寸、格子
   * 体例统统不另起参数，靠 class 继承。
   *
   * 两处 chip 只是「打开时停在哪个 tab」，面板内 tab 由 `filmTab` 受控。
   */
  const filmPanel = (): ReturnType<typeof import('react').createElement> => (
    <FilmSetupPanel
      tab={filmTab}
      onTabChange={setFilmTab}
      selectedMoves={(brief.look.moves ?? []).map(id => CAMERA_MOVES.find(move => move.id === id)?.en ?? id)}
      /* ⚠️ 签名是 `onInsertMove(move: CameraMove)`，不是英文名串 —— 按串处理
         会永远 find 不到、回调静默失效（原型首版就是这么挂的）。 */
      onInsertMove={(move) => {
        const current = brief.look.moves ?? []
        const has = current.includes(move.id)
        commitLook({ moves: has ? current.filter(id => id !== move.id) : [...current, move.id] })
      }}
      /* `findIndex` 未命中回 -1 会把「自动」灯打错位置（-1 不等于任何下标）；未选 = 自动档 */
      paceIndex={Math.max(0, FILM_PACES.findIndex(pace => pace.en === brief.look.pace))}
      onPaceChange={(index) => {
        const next = FILM_PACES[index]
        if (next !== undefined) commitLook({ pace: next.en })
      }}
    />
  )

  return (
    <>
      {hasLineage ? (
        <>
          {/* ================= ① 母语层 ================= */}
          <div className="csBriefHead">
            <span className="csBriefTitle">{t('briefTitle')}</span>
            <span className="csBriefSrc">{t('briefSource', { shot: brief.sourceShotId ?? '—' })}</span>
            {sourceStale && props.onReloadFromShot !== undefined && (
              <button type="button" className="csBriefReload" onClick={() => { props.onReloadFromShot?.() }}>
                {t('briefReload')}
              </button>
            )}
          </div>
          <div className="csPromptSegsBare csBriefSegs">
            {NATIVE_FIELDS.map(field => {
              const expanded = open[field.key] === true
              const value = brief[field.key]
              const empty = value.trim().length === 0
              // 运镜行与「运镜」选项抢同一件事时，把母语原文标成「已被接管」：
              // 选项是 id（会逐条译进英文的机位动作），母语是散文（可能写着另一套动作）。
              // 不标 → 用户看不出到底哪句生效（2026-12-14 验收问题 ①）。
              const overridden = field.key === 'cameraText' && cameraOverridden
              return (
                <div className={expanded ? 'csBriefSeg on' : 'csBriefSeg'} key={field.key}>
                  <button
                    type="button"
                    className="csBriefSegHead"
                    aria-expanded={expanded}
                    onClick={() => { setOpen(previous => ({ ...previous, [field.key]: !expanded })) }}
                  >
                    <span className="csPromptSegMark">{expanded ? '▾' : '▸'}</span>
                    <span className="csBriefSegName">{t(field.labelKey)}</span>
                    {empty
                      ? <span className="csBriefSegEmpty">{t('briefSegmentEmpty')}</span>
                      : <span className="csPromptSegCount">{countLabel(value, t)}</span>}
                  </button>
                  {expanded && (
                    <textarea
                      className="csBriefArea"
                      value={drafts[field.key]}
                      rows={field.key === 'scene' ? 4 : 2}
                      placeholder={t(field.hintKey)}
                      disabled={disabled}
                      onChange={event => { setDrafts(previous => ({ ...previous, [field.key]: event.target.value })) }}
                      onBlur={() => { commitField(field.key) }}
                    />
                  )}
                  {overridden && (
                    <div
                      className="csBriefOverrideNote"
                      title={t('briefCameraLockedTitle')}
                    >
                      {t('briefCameraLockedText', { moves: moveLabels.join(' / ') })}
                    </div>
                  )}
                  {/* 折叠态的预览本身也是展开入口 —— 两行摘要不点白不点。 */}
                  {!expanded && !empty && (
                    <button
                      type="button"
                      className={overridden ? 'csBriefPreview csBriefPreviewOverridden' : 'csBriefPreview'}
                      title={t('briefEditTitle')}
                      onClick={() => { setOpen(previous => ({ ...previous, [field.key]: true })) }}
                    >{value}</button>
                  )}
                </div>
              )
            })}
            <div className="csBriefSeg">
              <div className="csBriefSegHeadStatic">
                <span className="csPromptSegMark">·</span>
                <span className="csBriefSegName">{t('briefAcceptanceName')}</span>
                <span className="csPromptSegCount">{t('briefAcceptanceCount', { count: (brief.acceptance ?? []).length })}</span>
              </div>
              <div className="csBriefAccept">
                {(brief.acceptance ?? []).length === 0
                  ? <span className="csBriefAcceptItem muted">{t('briefAcceptanceEmpty')}</span>
                  : (brief.acceptance ?? []).map(item => <span className="csBriefAcceptItem" key={item}>{item}</span>)}
              </div>
            </div>
          </div>
        </>
      ) : (
        /* 无血缘：按拍板「不弹母语编辑面」。没有母语原文可改，弹出来只会是空槽 +
           猜出来的选项，比不弹更糟。选项行**不跟着退场**（见下）：rig 是纯参数。 */
        <div className="csBriefNoLineage">
          <div className="csBriefNoLineageTitle">{t('briefNoLineageTitle')}</div>
          <div className="csBriefNoLineageBody">
            {t('briefNoLineageBody')}
          </div>
        </div>
      )}

      {/* ================= ② 选项层 ================= */}
      {/* 无血缘也渲染（R15）：摄像机四轴是纯参数，不依赖母语原文。改造前
          整块随母语面一起退场 ⇒「摄像机零入口、值永远改不了」，那是缺口不是设计。
          风格 / 运镜 / 节奏同理（都存 id、都进重写指令），一起留。 */}
      <div className="csBriefLookRow">
        <span className="csInputSel">
          <button
            type="button"
            className={lookPillClass(pop === 'style', brief.look.styleId !== undefined)}
            onClick={() => { setPop(pop === 'style' ? null : 'style') }}
          >
            {styleLabel} <span className="csInputPillCaret">▾</span>
          </button>
          {/* ⚠️ `StylePicker` **自带** `.csChipPop.csStylePop` 容器 —— 外面再包一层会
              出现两层浮层（重复边框/阴影/定位）。运镜面板相反，不自带容器。 */}
          {pop === 'style' && (
            <StylePicker
              selectedId={brief.look.styleId ?? ''}
              onSelect={(style) => {
                // ⚠️ 签名是 `onSelect(style: VisualStyle | undefined)`，不是 id 串；
                // undefined = 「无风格」= 删键（不是写空串）。
                commitLook({ styleId: style === undefined ? undefined : style.id })
              }}
            />
          )}
        </span>

        <span className="csInputSel">
          <button
            type="button"
            className={lookPillClass(pop === 'rig', rigParts(brief.look.rig).length > 0)}
            aria-haspopup="dialog"
            aria-expanded={pop === 'rig'}
            disabled={disabled}
            onClick={() => { setPop(pop === 'rig' ? null : 'rig') }}
          >
            {rigLabel} <span className="csInputPillCaret">▾</span>
          </button>
          {pop === 'rig' && (
            /* 与底栏共用的同一个面板（tone=theme 走主题变量）。**不自动关**：
               四轴是连续填写，选中即关那套只适用于单选（风格 / 节奏）。 */
            <RigPicker
              tone="theme"
              channel="rewrite"
              value={brief.look.rig ?? {}}
              onChange={next => {
                // 归一后全空 = 删键（不是写四个空串）——「不约束器材」就是没有 rig。
                props.onLookChange({ rig: Object.keys(next).length === 0 ? undefined : next })
              }}
              subtitle={t('briefLookSubtitle')}
              onReset={() => { props.onLookChange({ rig: { ...DEFAULT_RIG } }) }}
              onClear={() => { props.onLookChange({ rig: undefined }) }}
              onDone={() => { setPop(null) }}
              disabled={disabled}
            />
          )}
        </span>

        <span className="csInputSel">
          <button
            type="button"
            className={lookPillClass(pop === 'moves', (brief.look.moves ?? []).length > 0)}
            aria-haspopup="dialog"
            aria-expanded={pop === 'moves'}
            disabled={disabled}
            onClick={() => {
              setFilmTab('moves')
              setPop(pop === 'moves' ? null : 'moves')
            }}
          >
            {moveLabel} <span className="csInputPillCaret">▾</span>
          </button>
          {pop === 'moves' && <span className="csChipPop csFilmPop">{filmPanel()}</span>}
        </span>

        <span className="csInputSel">
          <button
            type="button"
            className={lookPillClass(pop === 'pace', brief.look.pace !== undefined)}
            aria-haspopup="dialog"
            aria-expanded={pop === 'pace'}
            disabled={disabled}
            onClick={() => {
              setFilmTab('pace')
              setPop(pop === 'pace' ? null : 'pace')
            }}
          >
            {paceLabel} <span className="csInputPillCaret">▾</span>
          </button>
          {/* 与运镜同一个面板、同一份 688 形态：节奏 = 面板的 pace tab（同一套格子卡面）。 */}
          {pop === 'pace' && <span className="csChipPop csFilmPop">{filmPanel()}</span>}
        </span>
      </div>

      {/* ================= ③ 英文层（派生，只读） ================= */}
      <div className={stale ? 'csBriefEnRow stale' : 'csBriefEnRow'}>
        <button
          type="button"
          className="csBriefEnHead"
          aria-expanded={open.en === true}
          onClick={() => { setOpen(previous => ({ ...previous, en: previous.en !== true })) }}
        >
          <span className="csPromptSegMark">{open.en === true ? '▾' : '▸'}</span>
          <span className="csBriefEnName">{t('briefEnName')}</span>
          <span className="csBriefEnMeta">{segments.length === 0 ? t('briefEnMetaNone') : t('briefEnMetaSix')}</span>
          {!hasLineage
            ? <span className="csBriefEnBadge neutral">{t('briefEnBadgeDirect')}</span>
            : stale
              ? <span className="csBriefEnBadge">{t('briefEnBadgeStale')}</span>
              : <span className="csBriefEnBadge ok">{t('briefEnBadgeConsistent')}</span>}
        </button>
        {open.en === true && (
          <div className="csBriefEnBody">
            {segments.length === 0
              ? <div className="csBriefEnEmpty">{t('briefEnEmpty')}</div>
              : segments.map(segment => (
                <div className="csBriefEnSeg" key={segment.key}>
                  <div className="csBriefEnSegName">{segment.key} <span className="csBriefEnSegZh">{t(segment.labelKey)}</span></div>
                  <div className={stale ? 'csBriefEnSegBody dim' : 'csBriefEnSegBody'}>{segment.en}</div>
                </div>
              ))}
          </div>
        )}
        {/* REQ-043（CV-521）：过期不再等于「不能发」。补齐点在发送/重试链上
            （Host 重写 → 写回 → 落盘 → 重放），这里只把这件事说清楚，避免用户
            以为「改了描述不生效」或「得先手动点个什么」。 */}
        {stale && hasLineage && (
          <div className="csBriefEnHint">{t('briefEnHint')}</div>
        )}
      </div>
    </>
  )
}

/** 选项 chip 的三态类名（未选 / 浮层打开 / 已选中）。 */
function lookPillClass(open: boolean, selected: boolean): string {
  if (open) return 'csInputPill csInputPillOn'
  return selected ? 'csInputPill csInputPillAccent' : 'csInputPill'
}
