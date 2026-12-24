/**
 * 音频编辑卡（配乐 / 配音 / 音色设计三形态，CV-550 音频卡改版）。
 *
 * 从 `NodeInputCard.tsx` 拆出（该文件逼近 2,400 行闸线；音频改版后是三张独立卡：
 * 本卡 + `AudioCutCard` + `AudioAgentCard`，由 `CanvasSurface` 按
 * `audioCardModeOf` 分流）。
 *
 * 口径（与原型 `docs/demos/2026-12-23-音频节点编辑卡-改版原型.html` 逐项对应）：
 * - 头部：来源 chip + 操作名 + 元信息（配乐时长 / 所属分镜 / 时间）+ 类型菜单；
 * - 配乐：中文词条（`MUSIC_TAG_DIMS`）→ 英文 tags（最终提示词预览 = 实际发送的
 *   `caption_prompt`，同源 `musicTagsOf`）；纯器乐开关（关歌词输入 + 自动补排除词）；
 *   显式时长（1–300s，步进/预设，报价与提交同取这一个值，不再被字数估算覆盖）；
 * - 配音：参考音色置顶为一等行（试听 / 清除 / 三来源菜单）；正文 + 净字 / 预计秒；
 *   声音描述（四层词条面板 + 自由段 + 实际发送回显）；高级折叠（语速 / 音高）；
 *   所属分镜可点击跳转（不在卡内改绑）；
 * - 音色设计：声音描述 + 音色文案（无参考音色 / 无歌词）；
 * - 类型切换：配音 ↔ 音色设计直接切（同属 `tts_voiceover`，字段保留）；跨到 / 跨出
 *   配乐弹确认层并明示清空不互通字段；
 * - 发送：判据唯一 `isReplayable`，先落字段再 `onRetry`（红线与既有卡一致）。
 *
 * 文案全部走 `useStudioUi()` 字典（zh/en 双语一致）；术语只用白话：配音 / 音色设计 /
 * 配乐（BGM）/ 旁白 / 参考音色。
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import type { StudioCanvasNode, StudioCanvasView } from '../../contracts/canvas.js'
import { libraryMediaUrl } from '../../contracts/asset-library.js'
import type { LibraryAsset } from '../../contracts/asset-library.js'
import { CHROME_CARD_WIDTH_AUDIO } from '../../canvas-aspect.js'
import { formatAudioClock } from '../../audio-card-mode.js'
import { MUSIC_TAG_DIMS, musicPromptTextOf, musicTagsOf } from '../../audio-params.js'
import { DIMS, LAYER_ORDER, audioFnToolName, audioLayerDisplayName, assetFileFromUrl, bodyCharCount, composeItems, composeSpeechInstruct, dimOf, estSecondsOf, layerDims, stripWs, toLocalRef, type AudioCapItem, type AudioFn, type AudioLayer } from '../../voice-dims.js'
import { isReplayable } from '../../node-params.js'
import type { CreditQuoteParams } from '../../contracts/account.js'
import { CreditChip } from './CreditChip.js'
import { VoiceLayerPop } from './VoiceLayerPop.js'
import { AudioCardHead } from './AudioCardChrome.js'
import { formatCardTime } from '../../image-card-mode.js'
import { buildAudioPrompt, musicCaptionOf, parseAudioState, type AudioCardState } from './audio-card-state.js'
import { useStudioUi, type StudioUiKey } from '../studio-locale.js'
import { useCardPlacement } from './use-card-placement.js'

export interface AudioInputCardProps {
  node: StudioCanvasNode
  view: StudioCanvasView
  viewport: { width: number; height: number }
  bottomInset: number
  /** 当前项目全部节点：参考音色候选（画布音频节点）+ 所属分镜反查。 */
  allNodes: readonly StudioCanvasNode[]
  /** 「选择资产」来源（全局资产库）；缺省 = 只给画布导入。 */
  libraryAssets?: readonly LibraryAsset[]
  onUpdateNode(id: string, updates: Partial<StudioCanvasNode>): void
  /** 「重新生成」落点 = 既有重试链路（判据唯一 `isReplayable`）；缺省按钮禁用。 */
  onRetry?(id: string): void
  /** 非阻塞提示（类型切换 / 清空 / 参考音色选择）；缺省静默。 */
  onToast?(message: string): void
  /** 本地上传参考音色（host 落盘返 `{url, assetFile}`，**不建节点**）。缺省 = 置灰。 */
  onUploadMedia?(file: File): Promise<{ url: string; assetFile: string } | null>
  /** 定位到分镜节点（旁白「查看分镜」链接）。 */
  onOpenSource?(id: string): void
  /** 「更多处理交给 agent…」—— 把当前节点切到「交给 agent 处理」卡。 */
  onMoreToAgent?(nodeId: string): void
  onClose(): void
}

/** 底栏 / 头部弹出层（同一时刻只开一个）。 */
type AudioPop = 'type' | 'ref' | `layer:${AudioLayer}` | null

const MUSIC_PRESETS = [15, 30, 60, 90] as const
const DURATION_MIN = 1
const DURATION_MAX = 300
const DURATION_FALLBACK = 30
const DURATION_STEP = 5
const SPEED_MIN = 0.5
const SPEED_MAX = 2
const PITCH_MIN = -12
const PITCH_MAX = 12

/** fn → 白话术语（拍板⑦：配音 / 音色设计 / 配乐（BGM））。 */
const FN_LABEL_KEYS: Readonly<Record<AudioFn, StudioUiKey>> = {
  voice: 'vinAudOpVoice',
  design: 'vinAudOpDesign',
  music: 'vinAudOpMusic',
}

/** 类型菜单副标题。 */
const FN_SUB_KEYS: Readonly<Record<AudioFn, StudioUiKey>> = {
  voice: 'vinAudTypeVoiceSub',
  design: 'vinAudTypeDesignSub',
  music: 'vinAudTypeMusicSub',
}

const EMPTY_STATE: AudioCardState = {
  fn: 'voice', sel: {}, free: '', body: '', lyrics: '', lyricsOn: false,
  ref: null, duration: null, speed: null, pitch: null, shotNodeIds: [],
}

const TRASH_ICON = (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M4.5 6.5h15M9.5 6.5V4.8h5v1.7M7 6.5l.9 13.2h8.2L17 6.5M10.4 10v6.6M13.6 10v6.6" />
  </svg>
)

interface RefCandidate {
  readonly ref: string
  readonly label: string
  readonly url: string
  readonly source: 'canvas' | 'library'
  readonly assetFile?: string
  readonly duration?: number
}

function clampDuration(value: number): number {
  if (!Number.isFinite(value)) return DURATION_MIN
  return Math.min(DURATION_MAX, Math.max(DURATION_MIN, Math.round(value)))
}

export function AudioInputCard(props: AudioInputCardProps) {
  const {
    node, view, viewport, bottomInset, allNodes, libraryAssets, onUpdateNode, onRetry,
    onToast, onUploadMedia, onOpenSource, onMoreToAgent, onClose,
  } = props
  const { t, snapshot } = useStudioUi()
  const placement = useCardPlacement({ node, view, viewport, bottomInset, widthMax: CHROME_CARD_WIDTH_AUDIO, viewportRatio: 0.93 })

  // 同一事件里连续提交多个字段时，后一个必须看到前一个写完的 JSON。
  const rawRef = useRef(node.generationPrompt)
  rawRef.current = node.generationPrompt
  const [audio, setAudio] = useState<AudioCardState>(() => parseAudioState(node.generationPrompt, node.toolName))
  const [openPop, setOpenPop] = useState<AudioPop>(null)
  const [refMenu, setRefMenu] = useState<'src' | 'library' | 'canvas' | null>(null)
  const [confirmSwitch, setConfirmSwitch] = useState<AudioFn | null>(null)
  const [advOpen, setAdvOpen] = useState(false)
  const [playingRef, setPlayingRef] = useState(false)
  const playingAudioRef = useRef<HTMLAudioElement | null>(null)
  useEffect(() => () => { playingAudioRef.current?.pause() }, [])

  /** 唯一写回口：整体重建参数串 + 同步 toolName（fn 决定工具；键形随 fn 原子重写）。 */
  const commitAudio = (next: AudioCardState, toastText?: string): void => {
    setAudio(next)
    const raw = buildAudioPrompt(next)
    if (rawRef.current !== raw) {
      rawRef.current = raw
      onUpdateNode(node.id, { toolName: audioFnToolName(next.fn), generationPrompt: raw })
    }
    if (toastText !== undefined) onToast?.(toastText)
  }

  const togglePop = (pop: Exclude<AudioPop, null>): void => {
    setOpenPop(previous => (previous === pop ? null : pop))
  }

  // ==================== 配乐：中文词条 → 英文 tags ====================
  const musicTags = useMemo(
    () => (audio.fn === 'music' ? musicTagsOf(audio.sel, audio.free, !audio.lyricsOn) : []),
    [audio.fn, audio.sel, audio.free, audio.lyricsOn],
  )
  const toggleMusicWord = (dimKey: string, word: string): void => {
    const cur = audio.sel[dimKey] ?? []
    const next = cur.includes(word) ? cur.filter(item => item !== word) : [...cur, word]
    const sel: Record<string, readonly string[]> = { ...audio.sel }
    if (next.length > 0) sel[dimKey] = next
    else delete sel[dimKey]
    commitAudio({ ...audio, sel })
  }

  // ==================== 配音 / 音色设计：四层词条 + 自由段 ====================
  const audioItems = useMemo(() => composeItems(audio.sel, audio.free), [audio.sel, audio.free])
  const removeAudioTok = (dim: string, word: string): void => {
    const words = (audio.sel[dim] ?? []).filter(item => item !== word)
    const sel: Record<string, readonly string[]> = { ...audio.sel }
    if (words.length > 0) sel[dim] = words
    else delete sel[dim]
    commitAudio({ ...audio, sel })
  }
  /**
   * 面板选词（语义与 REQ-032 Step 2 一致）：已选 → 取消；many 满额 → 拒绝 + toast；
   * one / seg → 替换；excl 互斥组（lang ↔ dialect）真选中时清同组另一维。
   */
  const chooseAudioWord = (dimKey: string, word: string): void => {
    const dim = dimOf(dimKey)
    if (dim === null) return
    const cur = audio.sel[dimKey] ?? []
    const max = dim.mode === 'many' ? (dim.max ?? 3) : 1
    let next: readonly string[]
    if (cur.includes(word)) {
      next = cur.filter(item => item !== word)
    } else if (dim.mode === 'many') {
      if (cur.length >= max) {
        onToast?.(t('vinToastLimitWords', { name: dim.n, max }))
        return
      }
      next = [...cur, word]
    } else {
      next = [word]
    }
    const sel: Record<string, readonly string[]> = { ...audio.sel }
    if (next.length > 0) sel[dimKey] = next
    else delete sel[dimKey]
    if (next.length > 0 && dim.excl !== undefined) {
      for (const other of DIMS) {
        if (other.k !== dimKey && other.excl === dim.excl) delete sel[other.k]
      }
    }
    commitAudio({ ...audio, sel })
  }
  const setAudioSlide = (dimKey: string, stop: string | null): void => {
    const sel: Record<string, readonly string[]> = { ...audio.sel }
    if (stop === null) delete sel[dimKey]
    else sel[dimKey] = [stop]
    commitAudio({ ...audio, sel })
  }
  const clearAudioLayer = (layer: AudioLayer): void => {
    const sel: Record<string, readonly string[]> = { ...audio.sel }
    let touched = false
    for (const d of layerDims(layer)) {
      if (sel[d.k] !== undefined) { delete sel[d.k]; touched = true }
    }
    if (!touched) return
    commitAudio({ ...audio, sel })
  }

  // ==================== 参考音色（仅配音渲染；置顶一等行） ====================
  const refSlotVisible = audio.fn === 'voice'
  const audioRefCandidates: readonly RefCandidate[] = useMemo(() => {
    const fromCanvas = allNodes
      .filter(candidate => candidate.id !== node.id
        && candidate.kind === 'audio'
        && candidate.url !== undefined)
      .map(candidate => ({
        ref: candidate.id,
        label: candidate.title ?? candidate.filename ?? t('refUndefinedName'),
        url: candidate.url as string,
        source: 'canvas' as const,
        ...(typeof candidate.duration === 'number' ? { duration: candidate.duration } : {}),
      }))
    const fromLibrary = (libraryAssets ?? []).flatMap(asset => {
      const media = asset.media.find(entry => entry.kind === 'audio')
      if (media === undefined) return []
      return [{
        ref: `lib:${asset.id}`,
        label: asset.name,
        url: libraryMediaUrl(asset.id, media.file),
        assetFile: media.file,
        source: 'library' as const,
      }]
    })
    return [...fromCanvas, ...fromLibrary]
  }, [allNodes, libraryAssets, node.id, t])

  const audioRefCandidate = audio.ref === null
    ? null
    : (audioRefCandidates.find(candidate =>
        candidate.ref === audio.ref
        || (candidate.source === 'library' && audio.ref === toLocalRef(candidate.assetFile ?? ''))
        || (candidate.source === 'canvas' && audio.ref === toLocalRef(assetFileFromUrl(candidate.url)))
      ) ?? null)
  const audioRefLabel = audio.ref === null
    ? null
    : (audioRefCandidate?.label ?? assetFileFromUrl(audio.ref))
  const audioRefMeta = audioRefCandidate === null
    ? t('vinAudRefMetaUpload')
    : audioRefCandidate.source === 'canvas'
      ? t('vinAudRefMetaCanvas', { duration: formatAudioClock(audioRefCandidate.duration ?? 0) })
      : t('vinAudRefMetaLibrary')

  const pickAudioRef = (candidate: RefCandidate): void => {
    const next = candidate.source === 'library'
      ? toLocalRef(candidate.assetFile ?? assetFileFromUrl(candidate.url))
      : toLocalRef(assetFileFromUrl(candidate.url))
    commitAudio({ ...audio, ref: audio.ref === next ? null : next })
    onToast?.(t('vinAudRefPickedToast', { name: candidate.label }))
  }
  const clearAudioRef = (): void => {
    if (audio.ref === null) return
    commitAudio({ ...audio, ref: null }, t('vinToastRefCleared'))
  }
  /** 本地上传（真通道：accept audio/* → onUploadMedia 落盘返 assetFile，不建节点）。 */
  const uploadAudioRef = async (file: File): Promise<void> => {
    if (onUploadMedia === undefined) return
    try {
      const uploaded = await onUploadMedia(file)
      if (uploaded === null) return
      commitAudio({ ...audio, ref: toLocalRef(uploaded.assetFile) }, t('vinAudRefPickedToast', { name: file.name }))
    } catch (cause) {
      onToast?.(cause instanceof Error ? cause.message : t('vinUploadRefFailed'))
    }
  }
  const toggleRefPlay = (): void => {
    const url = audioRefCandidate?.url ?? null
    if (url === null) return
    if (playingRef) {
      playingAudioRef.current?.pause()
      setPlayingRef(false)
      return
    }
    playingAudioRef.current?.pause()
    const el = new Audio(url)
    el.addEventListener('ended', () => { setPlayingRef(false) })
    void el.play().then(() => { setPlayingRef(true) }).catch(() => { onToast?.(t('vinPlayFailed')) })
    playingAudioRef.current = el
  }

  // ==================== 类型切换（配音 ↔ 音色设计直接切；跨配乐确认清空） ====================
  const applySwitchFn = (next: AudioFn): void => {
    setOpenPop(null)
    setRefMenu(null)
    if (next === 'music' || audio.fn === 'music') {
      commitAudio(
        { ...EMPTY_STATE, fn: next, shotNodeIds: audio.shotNodeIds },
        t('vinAudToastSwitchedCleared', { name: t(FN_LABEL_KEYS[next]) }),
      )
      return
    }
    commitAudio({ ...audio, fn: next }, t('vinAudToastSwitched', { name: t(FN_LABEL_KEYS[next]) }))
  }
  const requestSwitchFn = (next: AudioFn): void => {
    if (next === audio.fn) { setOpenPop(null); return }
    const crossesMusic = next === 'music' || audio.fn === 'music'
    if (!crossesMusic) {
      applySwitchFn(next)
      return
    }
    setOpenPop(null)
    setConfirmSwitch(next)
  }

  /** 清空：music 清词条+描述+歌词；其余清词条+描述+正文。 */
  const clearAudio = (): void => {
    if (audio.fn === 'music') {
      commitAudio({ ...audio, sel: {}, free: '', lyrics: '', lyricsOn: false }, t('vinToastClearedMusic'))
    } else {
      commitAudio({ ...audio, sel: {}, free: '', body: '' }, t('vinToastClearedSpeech'))
    }
  }

  // ==================== 读数（净字 / 时长 / 报价 / 校验） ====================
  const audioChars = audio.fn === 'music'
    ? stripWs(audio.free).length + stripWs(audio.lyrics).length
    : bodyCharCount(audio.body)
  const audioEst = estSecondsOf(audioChars)
  /** 配乐时长：显式 duration 优先；缺省退回字数估算，再缺省（纯词条无自由描述）用 30s。 */
  const audioMusicDuration = audio.duration ?? (audioEst > 0 ? audioEst : DURATION_FALLBACK)
  const setMusicDuration = (next: number): void => {
    commitAudio({ ...audio, duration: clampDuration(next) })
  }
  const audioQuoteParams: CreditQuoteParams | null = audio.fn === 'music'
    ? (musicCaptionOf(audio).trim() === ''
        ? null
        : { kind: 'audio', audioFn: 'music', prompt: musicCaptionOf(audio), lyrics: audio.lyrics, instrumental: !audio.lyricsOn || audio.lyrics.trim() === '', duration: audioMusicDuration })
    : audioEst === 0
      ? null
      : { kind: 'audio', audioFn: audio.fn, prompt: audio.body }
  const audioIssue: string | null = audio.fn === 'music'
    ? (musicCaptionOf(audio).trim() === '' ? t('vinIssueMusicDesc') : null)
    : (audio.body.trim() === '' ? t('vinIssueSpeechBody') : null)
  const quoteHint = audio.fn === 'music'
    ? (musicCaptionOf(audio).trim() === '' ? t('vinQuoteEmpty') : t('vinQuoteAudio', { seconds: audioMusicDuration }))
    : (audioEst === 0 ? t('vinQuoteEmpty') : t('vinQuoteAudio', { seconds: audioEst }))

  // 描述区 chips（层间「；」、层内「，」，自由段前导标点不补）。
  const audioCaptionRows: readonly { sep: string | null; item: AudioCapItem }[] = (() => {
    let prevL: AudioLayer | null = null
    return audioItems.map((item, index) => {
      let sep: string | null = null
      if (index > 0 && !(item.t === 'free' && /^[，,；;。、]/.test(item.s ?? ''))) {
        sep = item.t === 'tok' && prevL !== null && item.L !== prevL ? '；' : '，'
      }
      if (item.t === 'tok') prevL = item.L ?? null
      return { sep, item }
    })
  })()

  // 所属分镜（显式绑镜 shotNodeIds 反查；不在卡内改绑）。
  const shotNode = useMemo(() => {
    if (audio.fn !== 'voice') return null
    for (const id of audio.shotNodeIds) {
      const hit = allNodes.find(candidate => candidate.id === id)
      if (hit !== undefined) return hit
    }
    return null
  }, [audio.fn, audio.shotNodeIds, allNodes])
  const shotLabel = shotNode === null ? '' : (shotNode.title ?? shotNode.id)

  // ==================== 发送（判据唯一 isReplayable；先落字段再重试） ====================
  const canSend = onRetry !== undefined && node.isLoading !== true && isReplayable(node)
  const send = (): void => {
    if (!canSend) return
    if (audioIssue !== null) {
      onToast?.(audioIssue)
      return
    }
    // 发送语义：仅 voice 携带 refaudio（design/music 隐藏槽但状态保留，发送不带）；
    // music 写有效时长（显式优先，缺省估算）。
    const next: AudioCardState = audio.fn === 'music'
      ? { ...audio, duration: audioMusicDuration, ref: null }
      : audio.fn === 'voice'
        ? audio
        : { ...audio, ref: null }
    commitAudio(next)
    onRetry?.(node.id)
    onClose()
  }
  const closeCard = (): void => {
    commitAudio(audio)
    onClose()
  }
  if (!placement.visible) return null

  const fnLabel = (fn: AudioFn): string => t(FN_LABEL_KEYS[fn])
  const timeText = formatCardTime(node.createdAt)
  const headMeta = audio.fn === 'music'
    ? `${t('vinAudHeadMusicMeta', { seconds: audioMusicDuration })}${timeText === '' ? '' : ` · ${timeText}`}`
    : audio.fn === 'voice'
      ? [shotNode === null ? null : t('vinAudShotOf', { name: shotLabel }), timeText].filter((part): part is string => part !== null && part !== '').join(' · ')
      : timeText

  const speechInstructText = composeSpeechInstruct(audio.sel, audio.free)
  const bodyChars = bodyCharCount(audio.body)
  const bodyEst = estSecondsOf(bodyChars)
  const speedValue = audio.speed ?? 1
  const pitchValue = audio.pitch ?? 0
  const speechBodyPlaceholder = audio.fn === 'design' ? t('vinPlaceholderDesign') : t('vinPlaceholderVoice')

  const refSection = refSlotVisible && (
    <section className="csAudSec">
      <div className="csAudSecLabel">
        <span className="csAudStar">★</span> {t('vinAudSecRef')}
        <span className="csAudMuted">{t('vinAudSecRefMuted')}</span>
      </div>
      {audio.ref !== null ? (
        <div className="csAudRefRow">
          <span className="csAudRefTile">♪</span>
          <span className="csAudRefInfo">
            <span className="csAudRefName">{audioRefLabel}</span>
            <span className="csAudRefMeta">{audioRefMeta}</span>
          </span>
          <button
            type="button"
            className="csAudRefBtn"
            disabled={audioRefCandidate === null}
            onClick={toggleRefPlay}
          >{playingRef ? t('vinAudRefStop') : t('vinAudRefPlay')}</button>
          <button
            type="button"
            className="csAudRefX"
            title={t('vinRefAudioClear')}
            aria-label={t('vinRefAudioClear')}
            onClick={clearAudioRef}
          >×</button>
        </div>
      ) : (
        <div className="csAudRefRow csAudRefRowEmpty">
          <span className="csAudRefTile">♪</span>
          <span className="csAudRefInfo">
            <span className="csAudRefName">{t('vinAudRefEmptyName')}</span>
            <span className="csAudRefMeta">{t('vinAudRefEmptyMeta')}</span>
          </span>
          <span className="csAudRefMenuWrap">
            <button
              type="button"
              className="csAudRefBtn"
              aria-expanded={refMenu !== null}
              onClick={() => { setRefMenu(previous => (previous === null ? 'src' : null)) }}
            >{t('vinAudRefPick')}</button>
            {refMenu !== null && (
              <span className="csAudRefMenu">
                {refMenu === 'src' ? (
                  <>
                    <button
                      type="button"
                      className="csAudRefMenuItem"
                      disabled={onUploadMedia === undefined}
                      title={onUploadMedia === undefined ? t('vinLocalPending') : t('vinAudioHint')}
                      onClick={() => {
                        setRefMenu(null)
                        const input = document.createElement('input')
                        input.type = 'file'
                        input.accept = 'audio/*'
                        input.onchange = () => { const file = input.files?.[0]; if (file !== undefined) void uploadAudioRef(file) }
                        input.click()
                      }}
                    >{t('vinLocalPending')}</button>
                    <button
                      type="button"
                      className="csAudRefMenuItem"
                      disabled={(libraryAssets ?? []).length === 0}
                      onClick={() => { setRefMenu('library') }}
                    >{t('vinChooseAsset')}</button>
                    <button
                      type="button"
                      className="csAudRefMenuItem"
                      onClick={() => { setRefMenu('canvas') }}
                    >{t('vinCanvasImport')}</button>
                    <span className="csAudRefMenuHint">{t('vinAudioHint')}</span>
                  </>
                ) : (
                  <>
                    <span className="csAudRefMenuHead">
                      {refMenu === 'canvas' ? t('vinImportFromCanvas') : t('vinChooseFromLibrary')}
                      <button type="button" className="csInputCardIb" aria-label={t('vinBack')} onClick={() => { setRefMenu('src') }}>‹</button>
                    </span>
                    {(() => {
                      const pool = audioRefCandidates.filter(candidate => candidate.source === refMenu)
                      return pool.length === 0
                        ? <span className="csAudRefMenuEmpty">{t('vinRefAudioEmpty')}</span>
                        : pool.map(candidate => (
                          <button
                            type="button"
                            key={candidate.ref}
                            className={audio.ref === toLocalRef(candidate.source === 'library' ? (candidate.assetFile ?? '') : assetFileFromUrl(candidate.url)) ? 'csAudRefMenuItem on' : 'csAudRefMenuItem'}
                            onClick={() => { pickAudioRef(candidate); setRefMenu(null) }}
                          >
                            <span className="csAudRefWave sm"><i /><i /><i /><i /><i /><i /><i /><i /></span>
                            <span className="csAudRefMenuLabel">{candidate.label}</span>
                          </button>
                        ))
                    })()}
                  </>
                )}
              </span>
            )}
          </span>
        </div>
      )}
    </section>
  )

  const advancedSection = (
    <section className="csAudSec">
      <button
        type="button"
        className="csAudAdvToggle"
        aria-expanded={advOpen}
        onClick={() => { setAdvOpen(previous => !previous) }}
      >
        <span>{advOpen ? '▾' : '▸'}</span> {t('vinAudSecAdvanced')}
        <span className="csAudMuted">{t('vinAudAdvancedMuted')}</span>
      </button>
      {advOpen && (
        <div className="csAudAdvBody">
          <label className="csAudSliderRow">
            <span className="csAudSliderLabel">{t('vinAudAdvSpeed')}</span>
            <input
              type="range"
              min={SPEED_MIN}
              max={SPEED_MAX}
              step={0.05}
              value={speedValue}
              onChange={event => {
                const value = Number(event.target.value)
                setAudio(previous => ({ ...previous, speed: Math.abs(value - 1) < 0.001 ? null : value }))
              }}
              onBlur={() => { commitAudio(audio) }}
              onPointerUp={() => { commitAudio(audio) }}
            />
            <span className="csAudSliderVal">{speedValue.toFixed(2)}×</span>
          </label>
          <label className="csAudSliderRow">
            <span className="csAudSliderLabel">{t('vinAudAdvPitch')}</span>
            <input
              type="range"
              min={PITCH_MIN}
              max={PITCH_MAX}
              step={1}
              value={pitchValue}
              onChange={event => {
                const value = Number(event.target.value)
                setAudio(previous => ({ ...previous, pitch: value === 0 ? null : value }))
              }}
              onBlur={() => { commitAudio(audio) }}
              onPointerUp={() => { commitAudio(audio) }}
            />
            <span className="csAudSliderVal">{`${pitchValue > 0 ? '+' : ''}${String(pitchValue)} ${t('vinAudAdvSemitone')}`}</span>
          </label>
          <div className="csAudHintLine">{t('vinAudAdvHint')}</div>
        </div>
      )}
    </section>
  )

  const instructSection = (
    <section className="csAudSec">
      <div className="csAudSecLabel">
        {t('vinAudSecInstruct')}
        <span className="csAudMuted">{t('vinAudSecInstructMuted')}</span>
      </div>
      <div className="csAudioLayerRow csAudLayerRow">
        {LAYER_ORDER.map(layer => {
          const open = openPop === `layer:${layer}`
          const has = layerDims(layer).some(d => (audio.sel[d.k] ?? []).length > 0)
          return (
            <span key={layer} className="csInputSel">
              <button
                type="button"
                className={
                  'csInputPill csAudioLayerPill'
                  + (open ? ' csInputPillOn' : '')
                  + (has ? ' csAudioLayerPillHas' : '')
                }
                aria-expanded={open}
                title={t('vinLayerLibTitle', { name: audioLayerDisplayName(layer, snapshot.active) })}
                onClick={() => { togglePop(`layer:${layer}`) }}
              >
                {audioLayerDisplayName(layer, snapshot.active)} <span className="csInputPillCaret">▾</span>
              </button>
              {open && (
                <VoiceLayerPop
                  layer={layer}
                  sel={audio.sel}
                  onChoose={chooseAudioWord}
                  onSlide={setAudioSlide}
                  onClear={() => { clearAudioLayer(layer) }}
                  onClose={() => { setOpenPop(null) }}
                />
              )}
            </span>
          )
        })}
      </div>
      <div className="csAudInstructBox">
        {audioCaptionRows.map(({ sep, item }, index) => (
          item.t === 'tok' ? (
            <span key={`${item.dim ?? 'x'}-${item.w ?? 'x'}-${String(index)}`}>
              {sep !== null && <span className="csAudSep">{sep}</span>}
              <span className="csAudChip">
                {item.w}
                <button
                  type="button"
                  className="csAudChipX"
                  aria-label={t('vinAriaRemoveToken', { word: item.w ?? '' })}
                  onClick={() => { removeAudioTok(item.dim ?? '', item.w ?? '') }}
                >×</button>
              </span>
            </span>
          ) : null
        ))}
        <textarea
          className="csAudTextarea csAudTextareaInBox"
          value={audio.free}
          placeholder={audioItems.length === 0 ? t('vinPlaceholderCap') : ''}
          onChange={event => { setAudio(previous => ({ ...previous, free: event.target.value })) }}
          onBlur={() => { commitAudio(audio) }}
        />
      </div>
      <div className="csAudHintLine">
        {t('vinAudInstructEcho')}<b>{speechInstructText === '' ? t('vinAudInstructEmpty') : speechInstructText}</b>
      </div>
    </section>
  )

  const bodySection = (design: boolean) => (
    <section className="csAudSec">
      <div className="csAudSecLabel">
        {design ? t('vinAudDesignSecBody') : t('vinAudSecBody')}
        <span className="csAudMuted">{design ? t('vinAudDesignSecBodyMuted') : t('vinAudSecBodyMuted')}</span>
      </div>
      <textarea
        className="csAudTextarea csAudSpeech"
        value={audio.body}
        placeholder={speechBodyPlaceholder}
        onChange={event => { setAudio(previous => ({ ...previous, body: event.target.value })) }}
        onBlur={() => { commitAudio(audio) }}
      />
      <div className="csAudSubline">
        <span>{t('vinAudBodyChars', { count: bodyChars })}</span>
        <span>{t('vinAudBodyEst', { seconds: bodyEst })}</span>
        <span>{design ? t('vinAudDesignBodyNote') : t('vinAudBodyNote')}</span>
      </div>
    </section>
  )

  const musicBody = (
    <>
      <section className="csAudSec">
        <div className="csAudSecLabel">
          {t('vinAudSecDesc')}
          <span className="csAudMuted">{t('vinAudSecDescMuted')}</span>
        </div>
        <div className="csAudDims">
          {MUSIC_TAG_DIMS.map(dim => (
            <div key={dim.key} className="csAudDimRow">
              <span className="csAudDimName">{dim.name}</span>
              <div className="csAudDimWords">
                {dim.words.map(([zh, en]) => {
                  const on = (audio.sel[dim.key] ?? []).includes(zh)
                  return (
                    <button
                      key={zh}
                      type="button"
                      className={on ? 'csAudWord on' : 'csAudWord'}
                      aria-pressed={on}
                      title={en}
                      onClick={() => { toggleMusicWord(dim.key, zh) }}
                    >{zh}</button>
                  )
                })}
              </div>
            </div>
          ))}
        </div>
        <textarea
          className="csAudTextarea"
          value={audio.free}
          placeholder={t('vinAudMusicFreePlaceholder')}
          onChange={event => { setAudio(previous => ({ ...previous, free: event.target.value })) }}
          onBlur={() => { commitAudio(audio) }}
        />
      </section>
      <section className="csAudSec">
        <div className="csAudSwitchRow">
          <div className="csAudSwitchText">
            <span>{t('vinAudInstrumental')}</span>
            <small>{t('vinAudInstrumentalHint')}</small>
          </div>
          <button
            type="button"
            className={audio.lyricsOn ? 'csAudSwitch' : 'csAudSwitch on'}
            role="switch"
            aria-checked={!audio.lyricsOn}
            aria-label={t('vinAudInstrumentalAria')}
            onClick={() => { commitAudio({ ...audio, lyricsOn: !audio.lyricsOn }) }}
          ><i /></button>
        </div>
      </section>
      {audio.lyricsOn && (
        <section className="csAudSec">
          <div className="csAudSecLabel">
            {t('vinAudSecLyrics')}
            <span className="csAudMuted">{t('vinAudSecLyricsMuted')}</span>
          </div>
          <textarea
            className="csAudTextarea"
            value={audio.lyrics}
            placeholder={t('vinAudLyricsPlaceholder')}
            onChange={event => { setAudio(previous => ({ ...previous, lyrics: event.target.value })) }}
            onBlur={() => { commitAudio(audio) }}
          />
        </section>
      )}
      <section className="csAudSec">
        <div className="csAudSecLabel">
          {t('vinAudSecFinal')}
          <span className="csAudMuted">{t('vinAudSecFinalMuted')}</span>
        </div>
        <div className={musicTags.length > 0 ? 'csAudFinalBox' : 'csAudFinalBox csAudFinalEmpty'}>
          {musicTags.length > 0 ? musicPromptTextOf(musicTags) : t('vinAudFinalEmpty')}
        </div>
        <div className="csAudFinalFoot">
          <span>{t('vinAudFinalFootFields')}</span>
          <span>{t('vinAudFinalFootCount', { count: musicTags.length })}</span>
        </div>
      </section>
      <section className="csAudSec">
        <div className="csAudSecLabel">
          {t('vinAudSecDuration')}
          <span className="csAudMuted">{t('vinAudDurationMuted')}</span>
        </div>
        <div className="csAudDurRow">
          <div className="csAudStepper">
            <button type="button" aria-label={t('vinAudDurationDec')} onClick={() => { setMusicDuration(audioMusicDuration - DURATION_STEP) }}>−</button>
            <input
              type="number"
              min={DURATION_MIN}
              max={DURATION_MAX}
              aria-label={t('vinAudDurationAria')}
              value={audioMusicDuration}
              onChange={event => {
                const value = Number(event.target.value)
                if (Number.isFinite(value)) setAudio(previous => ({ ...previous, duration: clampDuration(value) }))
              }}
              onBlur={() => { commitAudio(audio) }}
            />
            <span className="csAudUnit">{t('vinAudDurationUnit')}</span>
            <button type="button" aria-label={t('vinAudDurationInc')} onClick={() => { setMusicDuration(audioMusicDuration + DURATION_STEP) }}>+</button>
          </div>
          {MUSIC_PRESETS.map(sec => (
            <button
              key={sec}
              type="button"
              className={audioMusicDuration === sec ? 'csAudPreset on' : 'csAudPreset'}
              onClick={() => { setMusicDuration(sec) }}
            >{sec}s</button>
          ))}
        </div>
        <div className="csAudHintLine">{t('vinAudDurationHint')}</div>
      </section>
    </>
  )

  return (
    <div
      ref={placement.rootRef}
      className={'csNodeInputCard csAudCard' + (placement.entered ? ' csNodeInputCardIn' : '')}
      style={placement.style}
      aria-label={t('vinAriaCard', { name: node.title ?? node.kind })}
      onPointerDown={event => { event.stopPropagation() }}
      onDoubleClick={event => { event.stopPropagation() }}
      onContextMenu={event => { event.stopPropagation() }}
      onKeyDown={event => {
        if (event.key === 'Escape') {
          event.stopPropagation()
          if (confirmSwitch !== null) { setConfirmSwitch(null); return }
          if (refMenu !== null) { setRefMenu(null); return }
          if (openPop !== null) { setOpenPop(null); return }
          closeCard()
        }
      }}
    >
      <div className="csInputCardAct">
        <button
          type="button"
          className="csInputCardIb"
          title={audio.fn === 'music' ? t('vinClearMusic') : t('vinClearSpeech')}
          aria-label={t('vinClear')}
          onClick={clearAudio}
        >{TRASH_ICON}</button>
        <button type="button" className="csInputCardIb" aria-label={t('setClose')} onClick={closeCard}>×</button>
      </div>

      <AudioCardHead node={node} opLabel={fnLabel(audio.fn)} meta={headMeta}>
        {shotNode !== null && (
          <button
            type="button"
            className="csAudHeadLink"
            onClick={() => { onOpenSource?.(shotNode.id) }}
          >{t('vinAudShotLink', { name: shotLabel })}</button>
        )}
        <div className="csAudTypeWrap">
          <button
            type="button"
            className="csAudTypeBtn"
            aria-haspopup="true"
            aria-expanded={openPop === 'type'}
            title={t('vinAudTypeTitle')}
            onClick={() => { togglePop('type') }}
          >{fnLabel(audio.fn)} ▾</button>
          {openPop === 'type' && (
            <div className="csAudTypeMenu" role="group" aria-label={t('vinAudTypeAria')}>
              {(['voice', 'design', 'music'] as const).map(kind => (
                <button
                  key={kind}
                  type="button"
                  className={kind === audio.fn ? 'on' : ''}
                  role="radio"
                  aria-checked={kind === audio.fn}
                  onClick={() => { requestSwitchFn(kind) }}
                >
                  {fnLabel(kind)}
                  <small>{t(FN_SUB_KEYS[kind])}</small>
                </button>
              ))}
            </div>
          )}
        </div>
      </AudioCardHead>

      {confirmSwitch !== null && (
        <div className="csAudDialogMask" role="presentation">
          <div className="csAudDialog" role="dialog" aria-modal="true" aria-label={confirmSwitch === 'music' ? t('vinAudSwitchMusicTitle') : t('vinAudSwitchSpeechTitle', { name: fnLabel(confirmSwitch) })}>
            <h3>{confirmSwitch === 'music' ? t('vinAudSwitchMusicTitle') : t('vinAudSwitchSpeechTitle', { name: fnLabel(confirmSwitch) })}</h3>
            <p>{confirmSwitch === 'music' ? t('vinAudSwitchToMusicBody') : t('vinAudSwitchToSpeechBody')}</p>
            <div className="csAudDialogFoot">
              <button type="button" className="csAudBtnGhost" onClick={() => { setConfirmSwitch(null) }}>{t('vinAudDialogCancel')}</button>
              <button
                type="button"
                className="csAudBtnDanger"
                onClick={() => {
                  const target = confirmSwitch
                  setConfirmSwitch(null)
                  applySwitchFn(target)
                }}
              >{t('vinAudDialogConfirm')}</button>
            </div>
          </div>
        </div>
      )}

      <div className="csAudBody">
        {audio.fn === 'music' ? musicBody : (
          <>
            {refSection}
            {audio.fn === 'voice' ? bodySection(false) : null}
            {audio.fn === 'design' ? instructSection : null}
            {audio.fn === 'voice' ? instructSection : null}
            {audio.fn === 'design' ? bodySection(true) : null}
            {advancedSection}
          </>
        )}
      </div>

      <div className="csInputCardFoot csAudFoot">
        <div className="csInputCardFootLeft csAudFootLeft">
          <span className="csAudFootNote">
            {audio.fn === 'music'
              ? t('vinAudFootQuoteMusic', { seconds: audioMusicDuration })
              : t('vinAudFootQuoteSpeech')}
          </span>
          {onMoreToAgent !== undefined && (
            <button type="button" className="csCardLink" onClick={() => { onMoreToAgent(node.id) }}>{t('vinMoreToAgent')}</button>
          )}
        </div>
        <div className="csInputCardFootRight">
          <CreditChip params={audioQuoteParams} hint={quoteHint} />
          <button
            type="button"
            className="csInputSend csInputSendWide"
            disabled={!canSend || audioIssue !== null}
            title={!canSend
              ? onRetry === undefined
                ? t('vinSendNoRetry')
                : node.isLoading === true ? t('vinSendBusy') : t('vinSendNotReplayable')
              : audioIssue ?? t('vinSendTitleAudio')}
            aria-label={t('vinSend')}
            onClick={send}
          >
            <span>{t('vinSendRegenerate')}</span>
            <span className="csInputSendArrow">↑</span>
          </button>
        </div>
      </div>
    </div>
  )
}
