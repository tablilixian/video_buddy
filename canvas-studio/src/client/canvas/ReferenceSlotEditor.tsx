import { useMemo, useState } from 'react'
import type { StudioCanvasNode } from '../../contracts/canvas.js'
import { libraryMediaUrl } from '../../contracts/asset-library.js'
import type { LibraryAsset } from '../../contracts/asset-library.js'
import type { ResolveRefItem } from '../../contracts/reference.js'
import { referenceModeLabel, referenceNamesOf, referenceSlotOf, resolveReferenceSummaries, typedRefSourcesOf, withRefSources, withReferenceNames, audioVideoRefCountOf, type TypedRefSource } from '../../node-params.js'
import { useStudioUi } from '../studio-locale.js'

/**
 * 「生成时用的参考图」编辑区（REQ-003 / A 组）。
 *
 * ## 此前是什么样，为什么必须改
 *
 * 旧实现是**只读缩略图**（`NodeDetailDrawer` 右侧那一行 `<img>`）：删不掉断链那张、
 * 换不了图、也不知道哪张是首帧哪张是尾帧。而参考位是**工具契约**的一部分 ——
 * `video_composite` 的数组顺序就是提示词里 `<Picture N>` 的编号（1 张=首帧 I2VA、
 * 2 张=首尾帧 FL2VA、≥3 张=多参考 Ref2VA），所以"看不见位次"本身就是一个缺陷。
 *
 * ## 三条不可越过的线（方案 §4.6）
 *
 * 1. **编辑不触发生成**：这里只写 `generationPrompt`（与 `withPromptField` 同契约），
 *    要重跑由「重试」负责；
 * 2. **只存可下发的句柄**：新增参考**必须**经 Host 的 `resolve-refs` 换句柄 ——
 *    生成产物节点上的 `filename` 是后端产物名（`img_*`），直接当参考会 500（CV-155）；
 * 3. **断链不静默**：未命中的句柄照旧渲染占位卡（CV-242），编辑动作不许把它抹掉。
 *
 * ## 两个实现细节值得记一笔
 *
 * - **必填单槽"只换不空"**：`image_fix` / `character_generate` / `character_sheet`
 *   的参考图是必填的，删成空一定在重试时报参数错 —— 那时用户已经点了「重试」，只会
 *   看到一条说不清原因的失败。所以必填单槽**不提供删除**（禁用 + title 说明为什么）。
 * - ~~解析后会"反查不到缩略图"~~（CV-514 退役）：原 `localThumbs` 兜底已删——参考位
 *   写入时同步记 `refSources`（句柄 → 节点 id / `lib:<id>`），缩略图按来源反查，
 *   解析当轮即可命中，不再等"下一次画布载入自然收敛"。
 */
export interface ReferenceSlotEditorProps {
  node: StudioCanvasNode
  /** 当前项目全部节点：反查缩略图 + 作为「添加参考」的第一来源。 */
  allNodes: readonly StudioCanvasNode[]
  /** 「添加参考」的第二来源（全局资产库）；缺省 = 只给画布节点。 */
  libraryAssets?: readonly LibraryAsset[]
  /** 更新节点字段（只写 `generationPrompt`）。 */
  onUpdateNode(id: string, updates: Partial<StudioCanvasNode>): void
  /** 解析句柄（Host 侧惰性提升 + 回写源节点）；缺省 = 只能读，不能增删。 */
  onResolveRefs?(refs: readonly string[]): Promise<readonly ResolveRefItem[]>
}

/** 「添加参考」的候选：画布节点或资产库条目。 */
interface Candidate {
  ref: string
  label: string
  url: string
  source: 'canvas' | 'library'
}

export function ReferenceSlotEditor(props: ReferenceSlotEditorProps) {
  const { t } = useStudioUi()
  const { node, allNodes, libraryAssets, onUpdateNode, onResolveRefs } = props
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  /** 打开选择器：-1 = 新增，≥0 = 替换该位次。null = 关着。 */
  const [picking, setPicking] = useState<number | null>(null)
  // CV-514：缩略图反查升级为「refSources.sourceRef 优先（节点 id 命中不受 filename
  // 改名影响），lib 来源用 libraryAssets 回填」——原 localThumbs 兜底（解析回写后
  // allNodes 还是旧的，刚加的那张会被判断链）随来源记录落地一并退役。
  const [selected, setSelected] = useState<number | null>(null)

  const slot = referenceSlotOf(node)
  const names = useMemo(() => referenceNamesOf(node.generationPrompt), [node.generationPrompt])
  const summaries = useMemo(
    () => resolveReferenceSummaries(names, allNodes, typedRefSourcesOf(node.generationPrompt), libraryAssets),
    [names, allNodes, node.generationPrompt, libraryAssets],
  )

  const candidates = useMemo<readonly Candidate[]>(() => {
    const taken = new Set(names)
    // A-1 复核 hotfix ①：本编辑区只管图片槽（filenames），候选只收图片节点——
    // 此前刻意收视频候选，选择器里 `<img>` 渲染 mp4 直接破图；视频参考的正路是
    // videoRefs（Host 侧解析已按 expectKind 过滤，见 reference-resolve.ts）。
    const fromCanvas: Candidate[] = allNodes
      .filter(candidate => candidate.id !== node.id
        && candidate.url !== undefined
        && candidate.kind === 'image'
        && !(candidate.filename !== undefined && taken.has(candidate.filename)))
      .map(candidate => ({
        ref: candidate.id,
        label: candidate.title ?? candidate.filename ?? t('refUndefinedName'),
        url: candidate.url as string,
        source: 'canvas' as const,
      }))
    const fromLibrary: Candidate[] = (libraryAssets ?? []).flatMap(asset => {
      // 资产库同理只收图片媒体（media[0] 可能是视频/音频，塞进 <img> 就是破图）。
      const media = asset.media.find(entry => entry.kind === 'image')
      if (media === undefined) return []
      const handle = `lib:${asset.id}`
      if (taken.has(handle)) return []
      return [{ ref: handle, label: asset.name, url: libraryMediaUrl(asset.id, media.file), source: 'library' as const }]
    })
    return [...fromCanvas, ...fromLibrary]
  }, [allNodes, libraryAssets, node.id, names, t])

  if (slot === null) return null

  const canEdit = onResolveRefs !== undefined
  const canDelete = !(slot.required && names.length <= 1)
  const atMax = names.length >= slot.max
  const withIndex = slot.ordered || slot.max > 1
  // A-1 复核 hotfix ②：模式读数把 audioRefs/videoRefs 计入（带音/视频参考一律
  // 多参考 r2v，与图片张数无关）——否则「2 图 + 1 段参考音频」谎报 FL2VA。
  const mode = referenceModeLabel(slot.ordered, names.length, audioVideoRefCountOf(node.generationPrompt))
  // F4：参考区不撑高 —— 超过 6 张换单行横滚，面板高度不随张数增长。
  const scrolling = names.length > 6
  // F1：选中的那张参考的**源节点**（role / 强度是节点级字段，不是参数里的键 ——
  // 抽屉的「标记为参考」区与参考托盘读的是同一份，这里只换一个更近的入口）。
  // 删除/替换后位次可能越界 ⇒ 越界视为取消选中。
  const selectedIndex = selected !== null && selected < names.length ? selected : null
  const selectedNode = selectedIndex === null
    ? null
    : summaries.find(summary => summary.name === names[selectedIndex])?.node ?? null

  const thumbOf = (name: string): { url: string; label: string } | null => {
    const hit = summaries.find(summary => summary.name === name)
    if (hit === undefined) return null
    if (hit.node !== null && hit.node.url !== undefined) {
      return { url: hit.node.url, label: hit.node.title ?? hit.node.filename ?? name }
    }
    if (hit.lib !== undefined && hit.lib !== null) {
      const media = hit.lib.media.find(entry => entry.kind === 'image')
      if (media !== undefined) return { url: libraryMediaUrl(hit.lib.id, media.file), label: hit.lib.name }
    }
    return null
  }

  /** 唯一的写入口：归一化失败一律**不写**，并把理由说出来。
      CV-514：refSources 与参考位同一笔写入同步维护（保留仍在位上的旧来源 +
      本次新解析来源），与 NodeInputCard.commitRefs 同一纪律。 */
  const commit = (next: readonly string[], learnedSources?: readonly TypedRefSource[]): boolean => {
    let raw = withReferenceNames(node.generationPrompt, slot, next)
    if (raw === null) {
      setError(names.length >= slot.max && next.length > slot.max
        ? t('refErrorMax', { max: slot.max })
        : slot.required && next.length === 0
          ? t('refErrorRequired')
          : t('refErrorUnparseable'))
      return false
    }
    const kept = typedRefSourcesOf(node.generationPrompt).filter(entry => next.includes(entry.handle))
    const withSources = withRefSources(raw, learnedSources !== undefined ? [...kept, ...learnedSources] : kept)
    if (withSources !== null) raw = withSources
    setError(null)
    onUpdateNode(node.id, { generationPrompt: raw })
    return true
  }

  const resolveAndCommit = async (refs: readonly string[], replaceIndex: number): Promise<void> => {
    if (onResolveRefs === undefined) return
    if (refs.length === 0) return
    setBusy(true)
    try {
      const items = await onResolveRefs(refs)
      const handles: string[] = []
      const failures: string[] = []
      /** 本轮解析到的来源（item.ref = 节点 id 或 lib:<id>，ResolveRefItem 契约回显）。 */
      const learned: TypedRefSource[] = []
      for (const item of items) {
        if (item.handle !== undefined) {
          handles.push(item.handle)
          learned.push({ handle: item.handle, sourceRef: item.ref })
        } else {
          failures.push(t('refFailureItem', {
            label: candidates.find(candidate => candidate.ref === item.ref)?.label ?? item.ref,
            error: item.error?.message ?? t('refResolveFailed'),
          }))
        }
      }
      if (handles.length > 0) {
        const next = replaceIndex >= 0
          ? names.map((name, index) => (index === replaceIndex ? handles[0] as string : name))
          : [...names, ...handles]
        commit(next, learned)
      }
      setError(failures.length > 0 ? failures.join(t('refFailureSep')) : null)
      setPicking(null)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('refResolveError'))
    } finally {
      setBusy(false)
    }
  }

  const removeAt = (index: number): void => {
    commit(names.filter((_, current) => current !== index))
  }

  const move = (index: number, direction: -1 | 1): void => {
    const target = index + direction
    if (target < 0 || target >= names.length) return
    const next = [...names]
    const moved = next[index] as string
    next[index] = next[target] as string
    next[target] = moved
    commit(next)
  }

  return (
    <div className="csDetailBlock">
      <div className="csRefHead">
        <h3 className="csDetailDrawerColTitle">{t('detailRefSummaryTitle')}</h3>
        <span className="csRefMeta">
          {mode !== null && <span className="csRefPill csRefPillMode">{mode}</span>}
          <span className="csRefPill">{names.length} / {slot.max}</span>
          {scrolling && <span className="csRefPill">{t('refCountPill', { count: names.length })}</span>}
        </span>
      </div>

      <div className={scrolling ? 'csRefList csRefListScroll' : 'csRefList'}>
        {names.map((name, index) => {
          const thumb = thumbOf(name)
          return (
            <div className="csRefCard" key={`${name}-${index}`}>
              {/* 位次徽标就是提示词里的 `<Picture N>` —— 重排参考＝改提示词语义（F2）。 */}
              <div
                className={selected === index ? 'csRefBox csRefBoxPicked' : 'csRefBox'}
                title={name}
                // F1：点某张参考 → 参考区下方出该张的 role / 强度（再点一次收起）。
                onClick={() => { setSelected(previous => (previous === index ? null : index)) }}
              >
                {thumb === null
                  ? <span className="csDetailRefBroken">{t('refBrokenTop')}<br />{t('refBrokenBottom')}</span>
                  : <img className="csRefThumb" src={thumb.url} alt={thumb.label} />}
                {withIndex && <span className="csRefIdx">Picture {index + 1}</span>}
                <div className="csRefTools">
                  <button
                    type="button"
                    className="csRefTool"
                    title={t('refReplaceTitle')}
                    disabled={!canEdit || busy}
                    onClick={event => { event.stopPropagation(); setPicking(index) }}
                  >⇄</button>
                  <button
                    type="button"
                    className="csRefTool csRefToolDanger"
                    title={canDelete ? t('refDeleteTitle') : t('refDeleteRequiredTitle')}
                    disabled={!canDelete || busy}
                    onClick={event => { event.stopPropagation(); removeAt(index) }}
                  >✕</button>
                </div>
              </div>
              {names.length > 1 && (
                <div className="csRefMove">
                  <button type="button" aria-label={t('refMovePrevAria')} disabled={index === 0} onClick={() => { move(index, -1) }}>‹</button>
                  <button type="button" aria-label={t('refMoveNextAria')} disabled={index === names.length - 1} onClick={() => { move(index, 1) }}>›</button>
                </div>
              )}
              <span className="csRefName">{thumb?.label ?? t('refBrokenName')}</span>
            </div>
          )
        })}
        {/* 参考区**不撑高**：张数多时靠换行（由 CSS 控制），面板高度不随参考数量增长。 */}
        <button
          type="button"
          className="csRefAdd"
          disabled={!canEdit || busy || atMax}
          title={!canEdit ? t('refAddTitleNoEdit') : atMax ? t('refAtMaxTitle', { count: slot.max }) : t('refAddTitle')}
          onClick={() => { setPicking(-1) }}
        >
          <span className="csRefAddPlus">+</span>
          <span>{atMax ? t('refAtMaxText', { count: slot.max }) : t('refAdd')}</span>
        </button>
      </div>

      {busy && <div className="csRefNote">{t('refResolving')}</div>}
      {error !== null && <div className="csRefError">{error}</div>}

      {/* F1：选中参考的参数行 —— role / 强度复用节点既有字段（referenceRole /
          referenceStrength），不新增键；断链或来自资产库的句柄没有源节点可改。 */}
      {selectedIndex !== null && selectedNode !== null && (
        <div className="csRefParams">
          <span className="csRefParamsName" title={selectedNode.title ?? selectedNode.filename}>{thumbOf(names[selectedIndex] ?? '')?.label ?? t('refFallback')}</span>
          <select
            className="csDetailSelect"
            value={selectedNode.referenceRole ?? 'image'}
            title={t('refRoleTitle')}
            onChange={event => {
              onUpdateNode(selectedNode.id, { referenceRole: event.target.value as 'image' | 'character' | 'style' | 'frame' })
            }}
          >
            <option value="image">{t('detailRoleImage')}</option>
            <option value="character">{t('detailRoleCharacter')}</option>
            <option value="style">{t('detailRoleStyle')}</option>
            <option value="frame">{t('detailRoleFrame')}</option>
          </select>
          <input
            className="csDetailRange"
            type="range"
            min={0}
            max={100}
            value={Math.round((selectedNode.referenceStrength ?? 1) * 100)}
            title={t('refStrengthTitle')}
            onChange={event => { onUpdateNode(selectedNode.id, { referenceStrength: Number(event.target.value) / 100 }) }}
          />
          <span className="csRefParamsValue">{Math.round((selectedNode.referenceStrength ?? 1) * 100)}%</span>
        </div>
      )}
      {selectedIndex !== null && selectedNode === null && (
        <div className="csRefNote">{t('refNoSourceNote')}</div>
      )}

      {picking !== null && (
        <div className="csRefPicker">
          <div className="csRefPickerHead">
            <b>{picking >= 0 ? t('refReplaceNth', { index: picking + 1 }) : t('refAddTitle')}</b>
            <button type="button" className="csDetailButton csRefPickerCancel" onClick={() => { setPicking(null) }}>{t('libCancel')}</button>
          </div>
          {candidates.length === 0
            ? <div className="csRefNote">{t('refNoCandidates')}</div>
            : (
              <div className="csRefPickerList">
                {candidates.map(candidate => (
                  <button
                    type="button"
                    className="csRefCandidate"
                    key={candidate.ref}
                    disabled={busy}
                    onClick={() => { void resolveAndCommit([candidate.ref], picking) }}
                  >
                    <img className="csRefCandidateThumb" src={candidate.url} alt="" />
                    <span className="csRefCandidateName">{candidate.label}</span>
                    <span className="csRefCandidateSrc">{candidate.source === 'library' ? t('refSourceLibrary') : t('refSourceCanvas')}</span>
                  </button>
                ))}
              </div>
            )}
        </div>
      )}
    </div>
  )
}
