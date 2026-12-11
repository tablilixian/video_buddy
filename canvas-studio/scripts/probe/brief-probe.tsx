import { createElement, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { StudioCanvasNode } from '../../src/contracts/canvas.js'
import { NodeInputCard } from '../../src/client/canvas/NodeInputCard.js'
import { BriefEditor } from '../../src/client/canvas/BriefEditor.js'
import type { BriefLook, NativeBrief } from '../../src/native-brief.js'

/**
 * 视频节点输入卡探针（讨论用，不在产品构建内）。
 *
 * 两个形态同页对照：
 * - `before` = 真 `NodeInputCard`（现行产品，一行没改）；
 * - `after`  = **产品级 `BriefEditor`**（母语层 + 选项层 + 英文派生层），外壳与底栏照抄真类名。
 *              REQ-043 落码后本页不再有自己的一套实现 —— 原型已并入 `src/`。
 *
 * 右侧不是装饰：它把 `params.brief` 的 JSON 和每次写入的事件流实时打出来，
 * 用来证明「哪个控件写到哪个键」——讨论数据流向时以此为准，不以文字描述为准。
 */

const SCENE_ZH = '卧室夜戏。她坐在床沿，湿发贴着脸，手里握着手机，屏幕的光打在下巴上。她像是在等一个已经发生过的敲门声。'
const CAMERA_ZH = '中景缓慢推近到近景，最后停在她的眼睛上；推近过程不停顿。'
const AUDIO_ZH = '窗外的雨、走廊灯的电流声、一声地板吱呀。'
const ACCEPTANCE = ['睡衣必须是淡蓝色真丝', '手机始终在画面内', '结尾停在眼睛上']

const INITIAL_BRIEF: NativeBrief = {
  v: 1,
  sourceShotId: 'S1-Sh1',
  sourceHash: '7c1f9a2e',
  scene: SCENE_ZH,
  cameraText: CAMERA_ZH,
  audio: AUDIO_ZH,
  acceptance: ACCEPTANCE,
  look: {
    styleId: 'cinematic',
    rig: { body: 'ARRI Alexa 35', lens: '40mm anamorphic', focal: 'T2.0', aperture: '浅景深' },
    moves: ['slowzoomin'],
    pace: 'Single shot',
  },
}

/** 英文六段的派生形态：选项变化会体现在 summary / description 里，证明重写是必需的。 */
function segmentsOf(brief: NativeBrief): ReadonlyArray<{ key: string; zh: string; en: string }> {
  const styleWord = brief.look.styleId === 'ink-wash'
    ? 'Chinese ink-wash aesthetic, rice-paper texture, restrained ink bleed'
    : brief.look.styleId === 'film-grain'
      ? 'Heavy 16mm film grain, halation on highlights, muted earth palette'
      : 'Cinematic live-action, anamorphic lens, natural skin texture, practical lighting'
  const moveWord = brief.look.moves.length === 0
    ? 'locked-off framing'
    : brief.look.moves
        .map(id => (id === 'slowzoomin' ? 'slow zoom in' : id === 'dollyout' ? 'dolly out' : id))
        .join(', then ')
  return [
    { key: 'subject_definitions', zh: '人物定义', en: '<Subject 1> A woman in her early thirties, wet shoulder-length hair, pale blue silk pajamas, barefoot on a dark wooden floor.' },
    { key: 'summary', zh: '概览', en: `[task type] Single continuous shot, ${styleWord}, ${brief.look.pace ?? 'Auto'} pacing, 16:9, 10 seconds.` },
    { key: 'retention_analysis', zh: '留存分析', en: '- character: high — her face and hands stay in frame.\n- environment: medium — the corridor stays visible behind her.' },
    { key: 'detailed_description', zh: '详细描述', en: `[Shot 1] ${moveWord} from a medium shot to a close-up as she lifts her phone. [Shot 2] She freezes, thumb hovering, then turns her head toward the door. [Shot 3] Hold on her eyes; the phone lowers out of frame.` },
    { key: 'overall_soundscape', zh: '环境音', en: 'Rain against the window, a low electrical hum, one creak of a floorboard.' },
    { key: 'non_diegetic_music', zh: '非叙事音乐', en: 'A sparse solo cello, slow tremolo, no melody, tension rising without release.' },
  ]
}

const REWRITE_STEPS = [
  '读 params.brief（母语四字段 + look 四个 id）',
  '读分镜血缘 S1-Sh1 + 角色定妆 + 风格纪律（skill）',
  '拼重写指令 → dsh llm 服务流式产出',
  '解析六段 + guard 句校验（画幅 / 无字）',
  '回写 params.prompt + promptSpec + 指纹（brief 与英文重新同源）',
  '调 video_composite 请求后端（用新英文，不是 brief）',
]

type Mode = 'before' | 'after'

const THUMB = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="360" height="202">'
  + '<rect width="100%" height="100%" fill="#1A2A4A"/><circle cx="150" cy="90" r="36" fill="#2E4C7A"/>'
  + '<rect y="160" width="100%" height="42" fill="#0E1B2E"/></svg>',
)

const SHOT_CARD: StudioCanvasNode = {
  id: 'S1-Sh1',
  kind: 'text',
  title: '镜 1 · 门外',
  text: `【视觉】${SCENE_ZH}\n【运镜】${CAMERA_ZH}\n【声音】${AUDIO_ZH}\n【验收】${ACCEPTANCE.join('；')}`,
  x: 40,
  y: 30,
  width: 360,
  height: 202,
  createdAt: 1,
  sourceIds: [],
  url: THUMB,
}

/** 「改前」用的节点：真组件吃的就是这份 generationPrompt（六段 + 前缀键，现状）。 */
const BEFORE_PROMPT = [
  'subject_definitions:',
  '<Subject 1> A woman in her early thirties, wet shoulder-length hair, pale blue silk pajamas, barefoot on a dark wooden floor.',
  '',
  'summary:',
  '[task type] Single continuous shot, realistic suspense drama, 16:9, 10 seconds.',
  '',
  'retention_analysis:',
  '- character: high — her face and hands stay in frame for the whole shot.',
  '',
  'detailed_description:',
  'The target video is in 16:9 aspect ratio. No on-screen text, subtitles, captions, or watermarks appear in any frame of the video. [Shot 1] The camera pushes in slowly from a medium shot to a close-up as she lifts her phone. [Shot 2] She freezes, then turns her head toward the door.',
  '',
  'overall_soundscape:',
  'Rain against the window, a low electrical hum from the hallway light.',
  '',
  'non_diegetic_music:',
  'A sparse solo cello, slow tremolo, no melody.',
].join('\n')

const BEFORE_NODE: StudioCanvasNode = {
  id: 'v1',
  kind: 'video',
  title: '镜 1',
  x: 100,
  y: 10,
  width: 620,
  height: 349,
  createdAt: 2,
  sourceIds: ['S1-Sh1'],
  url: THUMB,
  toolName: 'video_composite',
  generationPrompt: JSON.stringify({
    prompt: BEFORE_PROMPT,
    promptSpec: {
      subjects: '<Subject 1> A woman in her early thirties, wet shoulder-length hair, pale blue silk pajamas, barefoot on a dark wooden floor.',
      summary: '[task type] Single continuous shot, realistic suspense drama, 16:9, 10 seconds.',
      retention: '- character: high — her face and hands stay in frame for the whole shot.',
      description: '[Shot 1] The camera pushes in slowly from a medium shot to a close-up as she lifts her phone. [Shot 2] She freezes, then turns her head toward the door.',
      soundscape: 'Rain against the window, a low electrical hum from the hallway light.',
      music: 'A sparse solo cello, slow tremolo, no melody.',
      guard: 'The target video is in 16:9 aspect ratio. No on-screen text, subtitles, captions, or watermarks appear in any frame of the video.',
      sceneZh: SCENE_ZH,
    },
    channel: 'ref2va',
    aspectRatio: '16:9',
    duration: 10,
    resolution: '720p',
    filenames: ['/canvas-studio/assets/p1/a.png', '/canvas-studio/assets/p1/b.png'],
    shotNodeIds: ['S1-Sh1'],
    styleId: 'cinematic',
    stylePrefix: '电影质感，低饱和青橙色调，暗部厚重保留细节；高对比侧逆主光配柔和补光',
    cameraPrefix: 'ARRI Alexa 35 · 40mm anamorphic · T2.0 · 浅景深',
    pacingPrefix: 'The pacing is a single continuous shot.',
  }),
}

/** 手搓节点：无分镜血缘、无提示词 —— 按拍板「不弹修改 UI」。 */
const MANUAL_BRIEF: NativeBrief = {
  v: 1,
  scene: '',
  cameraText: '',
  audio: '',
  acceptance: [],
  look: { moves: [] },
}

type View = 'before' | 'after'
type Scenario = 'shot' | 'manual'

function App(): ReturnType<typeof createElement> {
  const [view, setView] = useState<View>('after')
  const [scenario, setScenario] = useState<Scenario>('shot')
  const [brief, setBrief] = useState<NativeBrief>(INITIAL_BRIEF)
  const [before, setBefore] = useState<StudioCanvasNode>(BEFORE_NODE)
  const [stale, setStale] = useState(false)
  const [rewriting, setRewriting] = useState(false)
  const [expandEn, setExpandEn] = useState(false)
  const [events, setEvents] = useState<string[]>(['打开面板：params.brief 已存在 → 直接渲染，不反查正文'])
  const timers = useRef<ReturnType<typeof setTimeout>[]>([])
  const eventListRef = useRef<HTMLOListElement | null>(null)

  const hasLineage = brief.sourceShotId !== undefined

  const pushEvent = useCallback((message: string): void => {
    setEvents(previous => [...previous, message])
  }, [])

  useEffect(() => () => { for (const timer of timers.current) clearTimeout(timer) }, [])

  // 事件流永远停在最新一条（否则讨论时要手动滚）。
  useEffect(() => {
    const list = eventListRef.current
    if (list !== null) list.scrollTop = list.scrollHeight
  }, [events])

  const changeBrief = useCallback((patch: Partial<NativeBrief>): void => {
    setBrief(previous => ({ ...previous, ...patch }))
    setStale(true)
  }, [])

  const changeLook = useCallback((patch: Partial<NativeBrief['look']>): void => {
    setBrief(previous => ({ ...previous, look: { ...previous.look, ...patch } }))
    setStale(true)
  }, [])

  const rewrite = useCallback((): void => {
    if (rewriting) return
    const steps = hasLineage ? REWRITE_STEPS : ['原样重放：读既有 params.prompt，不重写']
    setRewriting(true)
    setEvents(previous => [...previous, '—— 点发送 ——'])
    steps.forEach((step, index) => {
      const timer = setTimeout(() => {
        setEvents(previous => [...previous, steps.length === 1 ? step : `${index + 1}/6 ${step}`])
        if (index === steps.length - 1) {
          setStale(false)
          setRewriting(false)
        }
      }, 420 * (index + 1))
      timers.current.push(timer)
    })
  }, [rewriting, hasLineage])

  const segments = useMemo(
    () => (hasLineage ? segmentsOf(brief) : []),
    [brief, hasLineage],
  )

  const onUpdateNode = useCallback((id: string, updates: Partial<StudioCanvasNode>): void => {
    setBefore(previous => (previous.id === id ? { ...previous, ...updates } : previous))
  }, [])

  /** 形态切换：改后（分镜）/ 改后（手搓）/ 改前。截图走 hash。 */
  const apply = useCallback((name: string): void => {
    setRewriting(false)
    setStale(false)
    setExpandEn(false)
    if (name === 'before') {
      setView('before')
      setEvents(['改前形态：真 NodeInputCard，提示词区是英文六段 + 三个前缀 chip'])
      return
    }
    setView('after')
    if (name === 'after-manual') {
      setScenario('manual')
      setBrief(MANUAL_BRIEF)
      setEvents(['打开手搓节点：无 params.shotNodeIds → 不弹母语编辑面（拍板）'])
      return
    }
    setScenario('shot')
    setBrief(INITIAL_BRIEF)
    setEvents(['打开分镜来的节点：params.brief 已存在 → 直接渲染，不反查正文'])
  }, [])

  const fakeEdit = useCallback((): void => {
    setBrief(previous => ({
      ...previous,
      scene: `${previous.scene}她忽然听见门外一声极轻的响动。`,
      look: { ...previous.look, styleId: 'ink-wash', moves: ['slowzoomin', 'dollyout'] },
    }))
    setEvents(previous => [...previous,
      '改「画面」→ params.brief.scene 已更新；英文标记过期',
      '选风格 → params.brief.look.styleId = ink-wash（存 id，不存注入文本）；浮层已关闭',
      '选中运镜 缓慢拉远 → params.brief.look.moves = [slowzoomin, dollyout]；浮层已关闭',
    ])
    setStale(true)
    setExpandEn(true)
  }, [])

  ;(window as unknown as Record<string, unknown>).__brief = {
    mode: (name: string) => { apply(name) },
    dump: () => ({ view, scenario, stale, hasLineage, brief, events }),
    edit: () => { fakeEdit() },
  }

  return createElement(
    'div',
    { className: 'pvWrap' },
    createElement(
      'div',
      { className: 'pvStage' },
      view === 'before'
        ? createElement(NodeInputCard, {
            node: before,
            view: { x: 0, y: 0, scale: 1 },
            viewport: { width: 820, height: 900 },
            bottomInset: 0,
            form: 'video',
            allNodes: [before, SHOT_CARD],
            onUpdateNode,
            onRetry: () => { pushEvent('（改前）点发送 → 直接调 video_composite，不重写') },
            onClose: () => {},
            onToast: () => {},
          })
        : createElement(
          'div',
          { className: 'csNodeInputCard csNodeInputCardIn pvBriefCard' },
          createElement(BriefEditor, {
            brief,
            hasLineage,
            segments,
            stale,
            rewriting,
            onBriefChange: (patch) => {
              changeBrief(patch)
              pushEvent(`改母语 → params.brief.${Object.keys(patch)[0]}；英文标记过期`)
            },
            onLookChange: (patch) => {
              changeLook(patch)
              pushEvent(`改选项 → params.brief.look.${Object.keys(patch)[0]}（存 id）；英文标记过期`)
            },
          }),
        ),
    ),
    createElement(
      'aside',
      { className: 'pvData' },
      createElement('h3', { className: 'pvDataTitle' }, 'params.brief（实时）'),
      createElement('pre', { className: 'pvJson' }, JSON.stringify(brief, null, 2)),
      createElement('h3', { className: 'pvDataTitle' }, `事件流（${events.length}）`),
      createElement(
        'ol',
        { className: 'pvEvents', ref: (node: HTMLOListElement | null) => { eventListRef.current = node } },
        events.map((event, index) => createElement('li', {
          key: `${index}-${event.slice(0, 8)}`,
          className: event.startsWith('——') ? 'pvEventSep' : undefined,
        }, event)),
      ),
    ),
  )
}

createRoot(document.getElementById('root')!).render(createElement(App))
