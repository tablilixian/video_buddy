/**
 * Shared canvas-node wire types for the Canvas Studio host persistence and the
 * browser client. Pure types only: both halves import them and erase them at
 * build time, so this file never appears in the runtime bundles.
 *
 * The shape mirrors the WL-AI-Director `LayerData` model (see plan §7.2 and
 * docs/plans/canvas-studio-reference-integration.md S1) extended with the
 * fields Canvas Studio renders: visual state (locked/visible/opacity/zIndex),
 * generation provenance (operationType/generationPrompt/duration), transient
 * generation state (isLoading/progress/error), and grouping (parentId).
 * Bloodline is derived from `sourceIds` at render time — there is no separate
 * edge table (plan §7.3: bloodline IS the edge).
 */

/**
 * The kinds of node Canvas Studio can place on the canvas.
 *
 * CV-128：`audio` 独立成类（此前 BGM 复用 `video`）。音频节点**不是分镜
 * 片段**——独立后天然被 collectClips / defaultComposeClips / list_shots
 * （均以 `kind === 'video'` 取镜）排除，不会 mp3 被当片段拼进成片。
 */
export type StudioCanvasNodeKind = 'image' | 'video' | 'audio' | 'web' | 'sticky' | 'text' | 'prompt' | 'group'

/**
 * 音频节点默认尺寸（CV-128 / CV-130；CV-289 调大 + 开放 resize）。
 *
 * Host（`generate.ts` 落盘）与 client（`NODE_SIZE` / 占位节点尺寸表）共用同一
 * 常量——此前 `260×84` 是两边各自手写的，改一处忘一处就会让新落盘节点与
 * 用户拖拽过的旧节点对不齐。
 *
 * CV-289（2026-10-09，用户桌面反馈「音频节点在画布上显得特别小」）：CV-284 把
 * image/video 改自然像素后媒体卡普遍变大（854×480 的视频就是 854 宽），260 宽的
 * 音频卡悬殊 3.3 倍——不是音频变小了，是邻居变大了。调到 480×168 与常见产物
 * 协调（480 正是旧「长边 480」时代的视觉记忆）；高度预算 = chrome 48 + 体区 120
 * （padding 16 + 波形 ≥22 弹性生长 + 播放条 24 + 歌词行 + REQ-032 字幕条两行 clamp
 * 的余量）。波形行 `flex:1` 吃剩余高度，卡片加高波形跟着长，不留空底。
 *
 * 旧默认尺寸（260×84 / 260×132）的**一次性抬齐**走文档 v6 迁移（见
 * `projects.ts` migrateAudioLegacySize）；此后音频卡有 resize 手柄（CV-289 C 项，
 * CanvasNode showResize 扩 audio），用户改小的尺寸是意图，迁移不再管。
 */
export const AUDIO_NODE_WIDTH = 480
export const AUDIO_NODE_HEIGHT = 168

/**
 * 纯器乐的歌词占位值（CV-127 起）。2026-12-24 起纯器乐由后端 `instrumental: true`
 * 保证，**请求体 lyrics 统一传空串**（见 `generate.ts`）；本串只作为画布节点的显示占位
 * （UI 识别后渲染成「纯器乐」而不是露方括号）。
 *
 * 放在共享契约里（而非 Host 的 generate.ts）：UI 也要用它区分「纯器乐」与
 * 「真歌词」——节点 `lyrics` 等于该串时卡片显示「纯器乐」而不是这个方括号关键字。
 */
export const INSTRUMENTAL_LYRICS = '[Instrumental]'

/**
 * What operation produced a node. Keeps the WL generic values (their edge
 * colors/labels live in CanvasEdges) plus Canvas Studio's own tool semantics;
 * `import`/`drawing` cover manual nodes.
 */
export type StudioCanvasOperationType =
  | 'text-to-image'
  | 'image-to-image'
  | 'text-to-video'
  | 'image-to-video'
  | 'mkr-video'
  | 'style-transfer'
  | 'background-replace'
  | 'expand'
  | 'background-remove'
  | 'variant'
  | 'import'
  | 'drawing'
  | 'storyboard'
  | 'storyboard-split'
  | 'character-sheet'
  | 'scene-concept'
  /**
   * DD-09 修复新增：**Look 阶段**的图片产物 —— 基调样张 / 定妆照。
   *
   * 过去这些图带的是 `text-to-image`，而 `text-to-image` 属「关键帧」段，于是
   * Look 采集一完成，轨道就跳到「关键帧」（实测：样张 14:20 出、剧本 14:22 才
   * 写 —— 剧本还没落盘，轨道已经说自己拍到关键帧了），而真正的「定妆」格永远
   * 是空的。
   *
   * 不复用 `scene-concept`：那个值的展示名是「概念图」，而样张/定妆照不是概念图
   * —— 卡片头会说谎（见 `OPERATION_PRODUCT` 的注释：只收与阶段名不同字的那些，
   * 与阶段名同字的交给 `WORKFLOW_STAGE_LABELS` 兜底）。
   */
  | 'look'
  | 'video-clip'
  | 'video-composite'
  | 'text-to-audio'

/**
 * P1（2026-12-24）：代码视频的产线来源标记。
 *
 * 为什么必须有：`web-native` 逐镜 HTML 与 Remotion 代码合成产出的视频，落盘形态与
 * 普通 `attach_canvas_asset` 导入 / `compose_video` 拼装成片**完全同形**（都是
 * `kind='video'` + `toolName='attach_canvas_asset'` 或 `'compose'`）—— 编辑卡只能
 * 靠这个标记分清「代码成片 / 代码分镜片段」与「拼装成片 / 普通导入」，不再靠标题
 * 或 `generationPrompt` 猜。纯增量字段：老节点没有它即按旧形态处理，不迁移。
 */
export type StudioCanvasVideoRouteKind = 'web-native' | 'remotion'

/** P1：代码视频产线标记（`route` = 哪条产线，`scope` = 单镜片段还是整片）。 */
export interface StudioCanvasVideoRoute {
  readonly route: StudioCanvasVideoRouteKind
  readonly scope: 'shot' | 'film'
  /** `scope='shot'` 时的镜 id（`web_render_shot` 的 `shotId`）；整片没有。 */
  readonly shotId?: string
}

/**
 * CV-143：成片音轨构成。由合成结果算出（依据「本次纳入几个片段」与「是否给了
 * BGM」），随成片节点落盘，客户端角标据此显示中文标签。
 *
 * 四个基础值（`compose_video` 产线，语义自 CV-143 起未变）：
 * - `native`     —— 单镜整出，保留各镜 H3 原生环境声（画面连续，环境声也连续）
 * - `native+bgm` —— 单镜整出 + BGM 叠混（`amix`）
 * - `bgm`        —— 多镜拼接，原生音轨全丢，成片只有 BGM
 * - `none`       —— 多镜拼接且未给 BGM，**成片无声**（合成时会明确告警）
 *
 * CV-334（D6）新增四个「旁白位」值 —— 此前 `voiceOver` 被**并入 `bgm` 位**：纯代码片
 * 明明有旁白，角标却显示「纯 BGM」，用户看不出"这里有人在说话"。现按
 * 「原生环境声 / BGM / 旁白」三个布尔**正交展开**（`render_composition` 产线）：
 * - `native+voiceOver`、`native+bgm+voiceOver`、`voiceOver`、`bgm+voiceOver`
 *
 * 旧 4 值语义**完全不变** ⇒ 历史画布数据照常显示，无需迁移。
 */
export type StudioAudioComposition =
  | 'native'
  | 'native+bgm'
  | 'native+voiceOver'
  | 'native+bgm+voiceOver'
  | 'bgm'
  | 'voiceOver'
  | 'bgm+voiceOver'
  | 'none'
  /**
   * 0A（CV-460）：**只有音效**。sfx 是装饰层，不参与「原生/BGM/旁白」三布尔正交展开
   * （否则 8 值 → 16 值，角标文案爆炸）。它只在这个位置出现一次：三者皆无但
   * `audio.sfx[]` 非空 —— 否则模板片/纯音效片会被标成「无声」，而实际有 7 个音效点。
   */
  | 'sfx'

/**
 * CV-143：音轨构成的中文标签。放共享契约而非各端各写一份——Host 的工具结果
 * 文案与客户端角标必须说同一句话，否则用户看到的和模型读到的不一致。
 */
export const AUDIO_COMPOSITION_LABELS: Readonly<Record<StudioAudioComposition, string>> = {
  native: '环境声',
  'native+bgm': '环境声 + BGM',
  'native+voiceOver': '环境声 + 旁白',
  'native+bgm+voiceOver': '环境声 + BGM + 旁白',
  bgm: '纯 BGM',
  voiceOver: '旁白',
  'bgm+voiceOver': 'BGM + 旁白',
  sfx: '仅音效',
  none: '无声',
}

/** CV-143：音轨构成的悬停解释（角标 title，说明「为什么是这个构成」）。 */
export const AUDIO_COMPOSITION_HINTS: Readonly<Record<StudioAudioComposition, string>> = {
  native: '单镜整出，保留该镜原生环境声',
  'native+bgm': '单镜整出，原生环境声与 BGM 叠混',
  'native+voiceOver': '保留视频轨的原生环境声，另叠加旁白',
  'native+bgm+voiceOver': '保留视频轨的原生环境声，BGM 与旁白叠混',
  // S1（2026-10-28）：CV-209 之后原生音轨已是多镜主声轨，「已丢弃」与行为冲突（CV-040 收口计划 §1.2 #7）。
  bgm: '多镜拼接，BGM 为唯一声轨（各镜原生声按镜混排在 BGM 之下）',
  voiceOver: '无视频轨（纯代码片），成片只有旁白',
  'bgm+voiceOver': '无原生环境声，BGM 与旁白叠混',
  sfx: '无原生音轨、无 BGM、无旁白，成片只有音效事件（模板片的常态）',
  none: '无任何声源（无原生音轨、无 BGM、无旁白、无音效），成片无声',
}

/**
 * S1（2026-10-28）：八枚举的来源说明（随角标 tooltip / 工具结果回显，让「枚举是
 * 派生的不是手填的」可被用户与模型读到）。派生实现唯一：src/audio-timeline.ts 的
 * compositionFromTimeline（段角色集合 → 枚举）；老数据（无 audioTimeline）用
 * timelineFromComposition 只读反推，不写回、不迁移。
 */
export const AUDIO_COMPOSITION_DERIVATION =
  '音轨构成由音频时间轴（AudioTimeline）的段角色自动派生：有原生环境声段 → 含「native」，有配乐段 → 含「bgm」，有旁白段 → 含「voiceOver」，三者皆无但有音效段 → 「sfx」，四者全无 → 「none」。' +
  '老项目无时间轴数据时按已落盘构成只读反推，不影响展示。'

/** One canvas node (a generation result or a manual annotation). */
export interface StudioCanvasNode {
  /** Stable node id (Host/client-minted UUID). */
  id: string
  /** What the node represents. */
  kind: StudioCanvasNodeKind
  /** Media URL for image/video nodes (webServer-hosted asset URL). */
  url?: string
  /** Optional display title. */
  title?: string
  /** Body text for sticky/text/prompt nodes. */
  text?: string
  /**
   * S3（2026-10-28 · CV-040 收口）：音频节点上的混音设置（音量 / 淡入淡出 / duck），
   * 由混音面板写回、成片装配时读作该节点段的覆盖值（src/compose.ts）。
   * 只在 kind='audio' 的节点上有意义；老数据没有该字段（缺省 = 装配默认口径）。
   */
  audioTimeline?: import('../audio-timeline.js').AudioTimeline
  /**
   * S5（2026-10-28）：节拍分析结果（计划所称 beats.json 的节点字段载体）。
   * `analyze_beats` 工具产出；confidence < 0.5 时 skill 禁用卡点（D-05）。
   */
  beats?: import('../beat-analyze.js').BeatAnalysis
  /** S5：歌词时间轴（analyze_beats 的 lyricsLines 入参对齐产出；与既有 lyrics 文本字段是两回事；estimated 必须在 UI 弱化显示）。 */
  lyricsTimeline?: import('../beat-analyze.js').LyricLine[]
  /** Canvas-space top-left position. */
  x: number
  y: number
  /** Rendered box size (canvas-space). */
  width: number
  height: number
  /** Creation timestamp (epoch millis). */
  createdAt: number
  /** Producing tool name (image_generate / video_generate / video_composite). */
  toolName?: string
  /**
   * 业务 API 的生成 id（`GenerationSnapshot.id`，视频侧同 `jobs.json` 的 jobId）。
   *
   * 它是「这个节点到底花了多少积分」的**唯一索引键**：真实消耗只存在于
   * `GET /v1/credits/ledger` 的 `commit` 条目上（该条目带 `generation_id`），
   * 生成快照本身只有 `billing_status`、没有金额。
   *
   * **刻意不在此存 `credits` 金额**：账本只有一份。任务失败会 `release` 全额退回，
   * 账本里那笔就归零了；节点上若复制了一个数字，它会永远显示「花了 30」——
   * 第二份账本必然漂移，而漂移方向正好是多算用户的钱。实扣除 UI 按需向
   * `POST /canvas-studio/account/spend` 批量派生（Host 从 ledger 索引）。
   *
   * 纯增量字段：老节点没有它 ⇒ 不显示消耗，不参与任何回写。
   */
  generationId?: string
  /** The `tool/call` event id that produced this node (retry anchor). */
  runId?: string
  /** Where the node came from: an agent tool call or a manual action. */
  origin: 'agent' | 'manual'
  /** Bloodline: ids of the nodes this node was derived from. */
  sourceIds: string[]
  /**
   * REQ-022：故事版语义 ID 回指针（`04:S1/shots/S1-Sh1` / `05:C1` / `02:look` / `03`）。
   *
   * 它是「画布 → 故事版」那一半的双向关联（契约 §6）：**人可读、语义稳定**。
   * 不用名字（「苏婉」「分镜 1」会被改名）、不用位置（增删分镜后索引会漂）。
   *
   * 两条纪律：
   * 1. **纯增量字段** —— 老画布没有它即不参与回写，向后兼容。
   * 2. **Host 专属** —— 只有 seed（与后续结构修订）写它；客户端只转达、从不编辑，
   *    所以 `writeCanvas` 的 client-author 保护必须把它捞回来（否则用户一拖画布就丢）。
   */
  sbRef?: string
  /**
   * CV-510：**一镜多段**中本视频节点是第几段（0 起，连续）。
   *
   * 与 `segmentRef` 是两条完全不同的链：`segmentRef` 是分镜卡 → spec 屏的内容
   * 对位；本字段是「同一条 shot 拆成 N 段首尾相接」的产线段序。故事板仍只有
   * 一条 shot、一张分镜卡，只有视频节点分多段。
   *
   * 三条纪律：
   * 1. **纯增量** —— 缺省 = 单段镜（index 0 等价），存量节点逐字段不变。
   * 2. **只由生成侧写** —— `video_generate` / `video_composite` 传 segmentIndex 时写入。
   * 3. **判重粒度** —— 版本链按 (镜位锚点, segmentIndex) 判同段；异段互不取代，
   *    否则一镜两段会被自动判成重复生成、旧段被误标失效（CV-277 串链同型）。
   */
  segmentIndex?: number
  /**
   * R11-B3：**段指针**（`spec:s2`）—— 这张分镜卡对应 spec 的哪一屏。
   *
   * `sbRef` 指回故事板（`04:S1/shots/S1-Sh1`），本字段指回**内容规格**（`spec.sections[]`）。
   * 两者不是同一条链：故事板是「怎么拍」，spec 是「屏上放什么」，片长与产物只认 spec。
   * 用户「对着这张卡说话」时要能唯一落到一段 spec 上，否则改一句就整片重写 ——
   * 这正是 R11 要消除的代价。
   *
   * 三条纪律（与 `sbRef` 同款）：
   * 1. **纯增量** —— 没对位成功的卡没有本字段，旧画布与旧工具调用逐字段不变。
   * 2. **Host 专属** —— 只由 `bindSegmentRefs`（scaffold 后对位）写入，客户端只转达。
   * 3. **可缺失可陈旧** —— 段 id 改了（spec 重写换 id）则本指针失效；`patch_spec_section`
   *    找不到段时会明说「指针已过期，重新 scaffold 对齐」，绝不猜一个段去改。
   */
  segmentRef?: string
  /**
   * P1（2026-12-24）：代码视频产线来源标记（仅 Host 写，客户端只转达）。
   *
   * 三种写法：`web_render_shot` 产出的单镜片段 `{route:'web-native', scope:'shot',
   * shotId}`；`web_render_timeline` 整片 `{route:'web-native', scope:'film'}`；
   * `render_composition`（Remotion）整片 `{route:'remotion', scope:'film'}`。
   * 没有该字段 = 非代码视频（生成片段 / 拼装成片 / 上传 / 下载 / 导入）。
   */
  videoRoute?: StudioCanvasVideoRoute
  /** The operation that produced this node (edge color/label source). */
  operationType?: StudioCanvasOperationType
  /**
   * The generation inputs that produced this node. For agent tools this is the
   * JSON-encoded parameter object, so a node-level retry can replay the exact
   * generation (reference §9.7 semantics; Host `generate.ts` retryOf).
   */
  generationPrompt?: string
  /** 256px LOD thumbnail URL (unused yet; kept for the reference model). */
  thumbnail?: string
  /**
   * 媒体时长（秒）。CV-140 起是**真实时长**——视频/音频产物落盘后由 ffprobe
   * 实测，不再存请求值。画布角标 / 时间线 / `list_shots` / 合成时长锚点全都
   * 读它，存请求值等于拿没校准的尺子量音画同步（实测请求 5s → 真实 5.167s，
   * 帧量化 124 帧 @24fps）。探测不可用（无 ffmpeg）时回退请求值。
   */
  duration?: number
  /**
   * CV-140：下当时的**请求**时长（秒）。真实值在 `duration`；两者不等即帧量化
   * 偏差显形。BGM 生成器用它对齐「成片需要多长」，agent 用它回溯「我原本要的是几秒」。
   */
  declaredDuration?: number
  /**
   * CV-142：`declaredDuration` 对应的帧数（24fps）。**帧才是硬单位**——H3 按帧
   * 率量化输出，秒值带小数尾数，比对时以帧为准更稳（`av-timeline-plan` §4.3）。
   */
  declaredFrames?: number
  /**
   * CV-143：成片音轨构成（仅 `toolName='compose'` 的节点写）。让验收一眼看出
   * 「各镜环境声有没有被丢掉 / BGM 有没有混进去」，不必回放听。
   */
  audioComposition?: StudioAudioComposition
  /**
   * 三期 W5-4：草稿档产物（`render_composition` 的 `quality: 'draft'`）。
   *
   * 草稿片与交付片走**同一条**落盘 / 版本链 / 结算路径，唯一的区别是画质与码率
   * （半分辨率、低码率、10s 关键帧间隔）。这个标只用于**画布角标区分**——提醒
   * 「这一版是快速看的」，不必也不该改变节点行为（成片判定、时间轴、合成都照旧）。
   *
   * 纯增量字段：老画布与交付档节点都没有它 ⇒ 渲染结果逐像素不变。
   */
  draft?: boolean
  /**
   * 媒体原始分辨率宽（像素）。区别于画布显示尺寸 `width/height`：导入节点的
   * 显示尺寸是默认 260×180，而真实媒体分辨率未知（落盘时不探测）；生成/合成
   * 节点把真实产物分辨率写入此字段，详情面板据此展示「分辨率」。
   */
  mediaWidth?: number
  /** 媒体原始分辨率高（像素）。 */
  mediaHeight?: number
  /**
   * 成片文案：广告词 / 对白 / 背景音乐 / 音效 / 字幕等结构化脚本文本（来自
   * `write_script` 工具或画布「文案」节点），随成片节点落盘，详情面板展示。
   */
  script?: string
  /**
   * CV-130：音频节点（kind='audio'）的歌词原文——即 music_generation 实际
   * 提交给后端的 `lyrics_prompt`。含 `[Verse]` / `[Chorus]` 等结构标记，
   * 纯器乐为 `[Instrumental]`（UI 渲染成「纯器乐」而不显示这个占位串）。
   *
   * 为什么要落盘：歌词是**作品的一部分**，此前只存在于当次请求体里，落盘即丢；
   * 用户事后看画布只剩一个「BGM.mp3」，既不知道唱的什么，也无法复用/改写。
   */
  lyrics?: string
  /** Group this node belongs to (group nodes reference children via parentId). */
  parentId?: string
  /** Locked nodes refuse drag/resize. */
  locked?: boolean
  /** Hidden nodes are skipped by rendering, drag, and edge derivation. */
  visible?: boolean
  /** Node opacity 0-1. */
  opacity?: number
  /** Z-order (render order; ties break by createdAt). */
  zIndex?: number
  /** Mirror horizontally (media content only). */
  flipX?: boolean
  /** Mirror vertically (media content only). */
  flipY?: boolean
  /** Transient: generation in flight (never persisted as true). */
  isLoading?: boolean
  /**
   * Transient: 本次生成的开始时刻（`Date.now()`，CV-290）。已耗时计时器的锚点
   * —— 重试/重生成发生在旧节点上时 `createdAt` 是节点**创建**时刻，会把
   * 「已耗时」算成天数（实测 8262:09）。两条进 loading 的路径（占位新建 /
   * retryNode）都要写；缺省回落 `createdAt`（兼容旧在途会话）。
   */
  loadingSince?: number
  /** Transient: generation progress 0-100 (indeterminate bar when absent). */
  progress?: number
  /** Transient: last failure message (never persisted). */
  error?: string
  /**
   * Transient: 失败错误码（`CS-*` / 框架码；CV-505 P0-1）。
   *
   * 与 {@link error} 同一生命周期：只活在内存里，载入 `canvas.json` 时一并剥除
   * （`project-store.setNodes`）。存在的理由：画布上的动作要按码分级
   * （去充值 / 去设置 / 不给重试 / 让 AI 处理），只靠文案启发式会在下游重新猜，
   * 正是 `error-system` §6-1「下游不再靠字符串匹配」要消灭的路径。
   *
   * 未登记码（如 `network_error`）也照存原文：`classifyStudioFailure` 只在码
   * 已登记时读 `uiKind`，否则退回文案启发式（fail-open）。
   */
  errorCode?: string
  /**
   * Drama Backend 文件名：可作为 image_generate / video_generate / video_composite
   * 等工具的参考图句柄。上传图与经 upload_image 复用的产物携带；落盘即写入，
   * 使 list_references 能直接把 filename 交给 agent，免去运行时再上传。
   *
   * ⚠️ BUG-019（R002 实证）：本字段**不保证**是后端产物名——它直接取生成响应的
   * `filename` 字段，而不同后端对图片端点回的形态不同（有的回 `qwen_*`/`krea2_*`
   * 产物名，有的回 `ref-*` 上传句柄）。任何「从 filename 猜路由/产物类型」的
   * 消费方都必须改读 {@link routeModel}。
   */
  filename?: string
  /**
   * BUG-019：生成时的**模型路由证据**（图像链路 = Drama 端点，如
   * `/api/v1/generate/txt2image_withtxt`），由 generateAsset 图像分支在调用点
   * 落盘。路由断言 / 产物索引读这个结构化字段，不再从 filename 猜（后端间
   * filename 形态不一致，R001/R002 实证）。视频链路暂不落（Phase 3 收编），
   * 视频路由可从 toolName（video_generate / video_composite）直接读。
   */
  routeModel?: string
  /** 是否为可复用参考素材（参考托盘与 list_references 的来源；REQ-037 起不限图片）。 */
  isReference?: boolean
  /** 参考素材角色：决定 agent 选用哪个生成工具与强度（Runway 式分类；`source` = 用户提供的源参考，REQ-037/CV-405）。 */
  referenceRole?: 'image' | 'character' | 'style' | 'frame' | 'source'
  /** 参考强度 0–1（对应 Runway 参考强度滑块；1=强保真）。 */
  referenceStrength?: number
  /**
   * 内容 SHA-256（hex，仅对话附件旁路落卡时写入）：同字节图片再次旁路时
   * 复用已有节点，避免「草稿还原后重发 / 双击」导致的重复上传与重复落卡。
   */
  contentHash?: string
  /**
   * 归属资产卡 id（C1）。character_sheet 切分产物与采纳该锚点的镜头节点
   * 携带；缺省即不属于任何资产卡。
   */
  assetId?: string
  /**
   * 手动作废（CV-108）：用户/agent 判定「这镜不要了」且无替代者。作废节点
   * 不参与默认合成，画布上灰显保留，可右键恢复。
   */
  retired?: boolean
  /**
   * 被哪个节点取代（CV-108）：非空即失效——同一镜位出了新版，旧版自动或显式
   * 让位。成片节点同理（重新合成后旧成片被新成片取代）。
   */
  supersededBy?: string
  /**
   * 取代了哪些节点（CV-108 反向索引）：便于回溯版本链与展示「本版取代了 v1」。
   */
  supersedes?: string[]
  /**
   * 辅助产物（D-1）：对下游流程有用、对人眼无用的机器卡 —— 末帧抽取
   * （extract_last_frame，chain 的像素级衔接输入）等。画布与整理布局默认
   * 收起（工具栏开关恢复显示）；参考托盘 / 图层面板 / list_references 不经
   * 此判定 —— @ref 引用与节点级重试不受影响。落卡即写入；判读用共享谓词
   * `isAuxiliaryNode`（toolName 兜底，老项目已存在的末帧卡同样收起）。
   */
  auxiliary?: true
  /**
   * 镜位版本号（CV-108）：同一镜位首版为 1，每被取代一次新版 +1。
   * 用于画布角标「v2」与 `list_shots` 的版本展示。
   */
  shotVersion?: number
  /**
   * 镜头衔接语义（C3，kind=video 节点）：chain=与上一镜同场景连续（用上一镜
   * 真实末帧作首帧）；cut=跨时空硬切（不链帧）；bridge=同场景大跨度（首尾帧
   * 书挡）。缺省视为 cut。
   */
  shotTransition?: 'chain' | 'cut' | 'bridge'
  /**
   * 一致性质检结论（C4）。由 `qc_shot` 工具写入被检节点；`attempts` 累计该镜
   * 已质检次数（跨重跑继承同一分镜卡的历史），用于重跑预算硬计数。
   */
  qc?: StudioQcRecord
  /**
   * 机械审计结论（CV-507）：Host 在视频产物结算段**自动**执行（画幅 / 台词与
   * 故事板 §03 的比对，零 VLM、零生成积分），与 `qc_shot` 的 VLM 一致性质检
   * （`qc`）互不相干。fail = 结构性缺陷（台词重复 / 顺序颠倒 / 画幅偏离）；
   * 重出决策权在用户——审计只报告，绝不自动重出。
   */
  shotAudit?: ShotAuditRecord
}

/**
 * 机械审计记录（CV-507，[shot-audit.ts](../src/shot-audit.ts) 产出）。
 * 判级：fail 只给结构性问题（台词重复 / 顺序颠倒 / 画幅偏离）；措辞级差异
 * （缺句 / 多句 / ASR 写错字）一律 WARN——ASR 中文准确率有限，把措辞差异
 * 判 FAIL 会制造恒假警报。
 */
export interface ShotAuditRecord {
  /** 审计时间戳（epoch millis）。 */
  readonly at: number
  readonly verdict: 'pass' | 'fail' | 'warn' | 'skipped'
  /** 一句话结论（进生成回执「机械审计」行）。 */
  readonly summary: string
  /** 逐条明细（FAIL / WARN 的具体问题与时间点）。 */
  readonly details: string[]
}

/**
 * 一致性质检记录（C4）：VLM 对照资产卡冻结描述判定单镜是否漂移。
 * verdict=warn 表示判定不明确（VLM 输出不可解析/自相矛盾），按方案 §7 风险 2
 * 降级为「提示用户人工确认」，不触发自动重跑。
 */
export interface StudioQcRecord {
  /** 判定结论：pass=一致 / fail=漂移 / warn=判定不明确需人工确认。 */
  verdict: 'pass' | 'fail' | 'warn'
  /** 漂移元素列表（如「发色偏棕」「风衣变成夹克」），pass 时为空。 */
  drifts: string[]
  /** 一句话判定理由。 */
  reason: string
  /** 该镜累计质检次数（含本次）。 */
  attempts: number
  /** 判定时间戳（epoch millis）。 */
  checkedAt: number
  /** 判定依据的期望描述（资产卡 lockedPrompt 或调用方传入），便于回溯。 */
  expect?: string
}

/**
 * 一致性资产卡（C1）：项目级的角色/场景/风格锚点注册表。
 * 锚点分图来自 character_sheet 工具（image2character 四视图 + splitegrid 切分）；
 * lockedPrompt 是冻结的 SAME 块文本，组装镜头 prompt 时逐字节复用。
 */
export interface StudioAsset {
  /** Stable asset id (UUID)。 */
  id: string
  /** Display name（如「女主」）。 */
  name: string
  /** 资产角色：决定注入强度与用途（Runway 式分类）。 */
  role: 'character' | 'scene' | 'style'
  /** 视觉锚点分图的画布节点 id 列表（正/侧/背/全身）。 */
  anchorNodeIds: string[]
  /** 冻结的 SAME 块文本：外貌/服装/光感固定描述，逐字节复用。 */
  lockedPrompt: string
  /** 负面约束（如「不更换服装」），注入 prompt 约束段。 */
  negativePrompt?: string
  /**
   * REQ-022：故事版语义 ID 回指针（`05:C1` / `02:look`）。与节点上的 `sbRef` 同源，
   * 同为 Host 专属、纯增量字段（老资产卡没有即不参与回写）。
   */
  sbRef?: string
  /** Creation timestamp (epoch millis)。 */
  createdAt: number
}

/** Canvas persistence document written to `<project>/canvas.json`. */
export interface StudioCanvasDocument {
  /** Bump with a migration when the node shape changes. */
  version: number
  /** All nodes of the project (order is not significant; sort by createdAt). */
  nodes: StudioCanvasNode[]
  /**
   * 项目级一致性资产卡（v4）。Absent in older documents; the host and client
   * treat a missing/invalid value as an empty registry.
   */
  assets?: StudioAsset[]
  /**
   * Persisted viewport + panel state (v3). Absent in older documents; the
   * client falls back to defaults and fits the content instead.
   */
  view?: StudioCanvasView
}

/**
 * Per-project canvas viewport and panel toggles. `x`/`y` are the surface
 * translate (screen space), `scale` the zoom factor (clamped 0.1–5).
 */
export interface StudioCanvasView {
  x: number
  y: number
  scale: number
  layersOpen: boolean
  minimapVisible: boolean
  /**
   * P9.1 时间轴条目的有序节点 id 列表（拖拽排序结果，随视口一起持久化）。
   * 缺省/部分失效时客户端按 createdAt 派生补齐；成片导出取其中 kind=video
   * 的片段作为 clipIds。
   */
  timeline?: string[]
  /**
   * CV-006：用户显式排除出合成的片段 id（时间轴勾选态，随视口一起持久化）。
   * 缺省 = 全部纳入（老项目零迁移）。作废片段不进这里——它们在勾选区直接
   * 禁用，有效性与排除是两个正交维度。
   */
  composeExcluded?: string[]
  /**
   * CV-006：用户选定的 BGM 节点 id（时间轴下拉，随视口一起持久化）。
   * 缺省/显式 undefined = 不使用。引用失效（节点删除/非音频/作废）时 UI 自动
   * 回退「不使用」（resolveComposeSelection 的 bgmInvalid 路径）。
   */
  composeBgmNodeId?: string | undefined
  /**
   * REQ-036：历程瀑布流视图开关。true 时画布按 `computeWaterfallLayout` 的
   * 运行时投影渲染（**不写回节点坐标**），自由画布数据与交互零影响。
   * REQ-040 A 期（2026-11-16 D1）：缺省/非法 = **true = 历程视图（默认主视图）**；
   * 显式 false = 用户切到自由画布，必须保真落盘。
   */
  waterfall?: boolean
  /**
   * REQ-036：历程视图是否显示纯文本类节点（创意需求/剧本/口播文案/便签/提示卡）。
   * 用户拍板默认隐藏（2026-10-26）；分镜卡是托盘归属锚点，不受此开关影响。
   * 缺省 = false。
   */
  waterfallShowText?: boolean
  /**
   * REQ-036（P2）：历程视图手动拖拽后的节点顺序覆盖（id 有序列表），语义同
   * P9.1 timeline —— 列表内按列表序，未列入的按 createdAt 追后。缺省 = 无覆盖。
   */
  waterfallOrder?: string[]
}

/**
 * Current canvas document version.
 *
 * v5: media nodes at natural pixel size（CV-284）。
 * v6: 音频卡默认尺寸 260×132/84 → 480×168 的一次性抬齐（CV-289）——按文档版本
 *     门控只跑一次；此后音频卡有 resize 手柄，用户改小的尺寸不再被迁移推翻。
 */
export const CANVAS_DOCUMENT_VERSION = 6

/** Viewport defaults used when a document predates v3 or a field is invalid. */
export const VIEW_DEFAULTS: StudioCanvasView = {
  x: 0,
  y: 0,
  scale: 1,
  // 验收反馈（2026-08-24）：面板默认收起，画布默认最大化内容区。
  layersOpen: false,
  minimapVisible: false,
  // REQ-040 A 期（2026-11-16 用户拍板 D1）：历程视图是**默认主视图** —— 无已存
  // view 的项目（新建 / 从未保存过视口）直接进历程；自由画布靠显式 waterfall:false
  // 记忆（normalizeCanvasView 同口径）。
  waterfall: true,
}

/** Defaults applied when migrating nodes that predate a field. */
export const NODE_DEFAULTS: Readonly<{
  locked: boolean
  visible: boolean
  opacity: number
  flipX: boolean
  flipY: boolean
}> = {
  locked: false,
  visible: true,
  opacity: 1,
  flipX: false,
  flipY: false,
}

/**
 * CV-023/025：用户首条创意节点的 toolName 标记。客户端（幂等去重）与 Host
 * （分镜/文案节点自动挂接创意血缘、落位）共用同一常量。
 */
export const BRIEF_NODE_TOOL = 'user_brief'

/**
 * 分镜卡节点的 toolName 标记（DD-09 修复：六段轨道「分镜」段过去一直是空的）。
 *
 * 分镜卡是 **text 节点**（`kind: 'text'`），而 `stageOfNode` 的 operationType
 * 分支只对 `kind === 'image'` 生效 —— 16 张分镜卡因此一张都进不了「分镜」段，
 * 轨道里的「分镜」格永远点不动。判据必须与剧本卡同源：**按 toolName 判**，
 * 而不是给 `kind !== 'image'` 开一个 operationType 例外（那会让每一张
 * `operationType: 'storyboard'` 的手工文本卡都被算成制作产物）。
 */
export const STORYBOARD_NODE_TOOL = 'submit_storyboard_for_approval'

/**
 * AR-07：**已下线的工具名** —— 它们只允许作为**存量节点的 `toolName` 标记**存在，
 * **绝不允许**再被注册成工具。
 *
 * ## 为什么要有这个常量
 *
 * 这几个名字对应的工具都已下线（`prompt_enhance` 随后端 0.7.0；`write_screenplay` /
 * `submit_screenplay_for_approval` / 提交分镜的旧工具随 REQ-022 —— 见
 * `skills/canvas-studio-creation/references/screenplay.md:5`），但它们**仍出现在活代码里**。
 * 逐个名字的**实际**消费方（2026-10-12 逐个 grep 核对，勿凭印象改）：
 *
 * | 名字 | 仍在消费它的位置 |
 * | --- | --- |
 * | `write_screenplay` | `canvas-view.ts`（泳道映射）· `text-guard.ts`（判 agent 写的正文节点）· `generate.ts`（fallback 节点白名单）· `tool-presentation.ts`（三档展示表） |
 * | `submit_storyboard_for_approval` | `canvas-view.ts`（泳道映射）· 本文件 `STORYBOARD_NODE_TOOL` · `tool-presentation.ts` |
 * | `submit_screenplay_for_approval` | **仅** `tool-presentation.ts`（老会话的历史 tool 行仍要显示中文）；**没有任何代码消费方** |
 *
 * ## 风险
 *
 * 这些位置「仍在处理旧名字」看上去像**还该注册**。一旦有人重新注册同名工具，
 * 泳道映射与 `text-guard` 的语义会被静默改变。所以本常量把边界显式钉住，并由
 * `tests/legacy-node-tools.test.mjs` 断言：
 *   ① 与真实注册名集合**交集为空**；
 *   ② 每个名字的**消费方仍在**（防止「清理死代码」时把存量兼容一起删掉）。
 *
 * ⚠️ 本常量**不参与**泳道映射（三个名字分属不同泳道，无法用一个集合表达）；
 * 它只回答「哪些旧名字不得再被注册」。
 */
export const LEGACY_NODE_TOOLS: readonly string[] = [
  'write_screenplay',
  'submit_screenplay_for_approval',
  'submit_storyboard_for_approval',
]

/**
 * REQ-022（CV-293/295）：`seed` 落画布时分镜卡的 toolName（**新值**）。
 *
 * 与 `STORYBOARD_NODE_TOOL` 的关系：那个是「提交分镜的工具」写下的旧值，随工具下线
 * 而不再产生；但**历史项目里已落盘的卡带的还是旧值**，所以判定必须走 `isShotCard`
 * 双值兼容，绝不能散写 `=== SEED_SHOT_TOOL`。
 *
 * 命名统一 camelCase（2026-10-10 拍板，契约 §1 脚注）：旧稿里的 snake 写法
 * `seed_canvas_from_storyboard` 已作废。
 */
export const SEED_SHOT_TOOL = 'seedStoryboardShot'

/**
 * REQ-022：`seed` 落画布时**锚点文档节点**的 toolName（血缘根，契约 §7.5 #1）。
 *
 * 它不是分镜卡，所以**不在** `isShotCard` 的白名单里 —— 混进去会让锚点被当成一镜。
 */
export const SEED_ANCHOR_TOOL = 'seedCanvasFromStoryboard'

/**
 * 分镜卡判定（REQ-022）：**双值兼容** —— 同时接受 seed 新值与存量旧值。
 *
 * 为什么必须是一个谓词而不是散写比较：`STORYBOARD_NODE_TOOL` 有 10+ 处消费点
 * （阶段判定 / 标题解析 / shotRefs 解析 / 文案锚卡 / 素材组命名血缘 / 自动测试断言），
 * 散写就意味着「下线旧工具」那天要同时改对 10 处，漏一处那张卡就静默不再是分镜卡
 * （CV-160 同类教训：同一规则两份实现，迟早一份对一份错）。
 *
 * 入参刻意放宽到 `{ toolName?: string }`：调用点常见形态是
 * `nodes.find(...)` 的 `T | undefined`，放宽后可以直接 `isShotCard(found ?? {})`，
 * 不必在每个调用点写一遍空值判断。
 */
/**
 * CV-489（2026-11-28 审查批）：「文本类」节点的唯一判据 —— 分镜卡 / 创意卡 / 文案卡 /
 * 便签 / 提示卡全是主力类型。LayerPanel 的类型筛选与 ReferenceTray 的分区此前各写一份
 * 且口径漂移（LayerPanel 漏 `kind === 'text'` ⇒ 选「文本 / 便签」时分镜卡全不被选中，
 * 批量删除 / 引用静默漏掉）。判据改动只改这里。
 */
export function isTextKindNode(node: { readonly kind?: string | undefined }): boolean {
  return node.kind === 'text' || node.kind === 'sticky' || node.kind === 'prompt'
}

export function isShotCard(node: { readonly toolName?: string | undefined }): boolean {
  return node.toolName === SEED_SHOT_TOOL || node.toolName === STORYBOARD_NODE_TOOL
}

/**
 * REQ-022（CV-305）：画布上是否已有 seed 锚点 —— 落地**续做探测**的唯一判据。
 *
 * 为什么是「锚点在不在」而不是别的：
 *
 * - **不能用节点 id**：seed 节点 id 由 `planSeedFromStoryboard` 现铸（`newId()` 随机），
 *   重试时必然换一批 ⇒ 拿 id 去重永远判「没写过」，结果是重复 append 一整套。
 * - **不能用标题**：锚点标题含 `document.title`，而规划期 agent 可以改名 ⇒ 重试时
 *   与首落那次的标题不一致 ⇒ 假阴性 ⇒ 又是重复 append（`writeCanvas` 是整体列表
 *   覆盖写，传的是 `[...existing, ...plan.nodes]`，它**不去重**）。
 * - **锚点身份稳定**：`SEED_ANCHOR_TOOL` 全库只有 `storyboard-seed.ts` 一处产出，
 *   且落地是单向终点 ⇒ 锚点存在 ≡ 这个项目落过地。
 *
 * 判错的代价是不对称的：漏判（多判一次「没写过」）会往画布上灌第二整套节点；
 * 误判（把别人的锚点当成自己的）不可能发生 —— 没有别的代码写这个 toolName。
 */
export function hasSeedAnchor(nodes: readonly { readonly toolName?: string | undefined }[]): boolean {
  return nodes.some((node) => node.toolName === SEED_ANCHOR_TOOL)
}

/**
 * 故事板 §03 的 `sbRef` 值：seed 用它标记「旁白与声音」参数便签（§03 旁白 + §06 声音合成）。
 *
 * 与 `04:<scene>/shots/<shot>`（分镜卡）、`02:look`、`05:<character>` 同源同款：`sbRef`
 * 指回故事板语义 ID。这个便签**没有 toolName**（它不是工具产物，是 seed 派生的投影），
 * 所以身份只能靠 `sbRef` 认。
 */
export const SOUND_SPEC_SBREF = '03'

/**
 * 声音设计便签判定：「旁白与声音」节点 —— BGM / 旁白 / 音效参数的**唯一画布落点**。
 *
 * 为什么要一个谓词：`music_generation` 缺省血缘（agent 忘传 `sourceNodeIds` 时）要
 * 落到这张便签上，而不是落到某一镜的分镜卡。2026-11-24 真实画布取证：「《赤发》」
 * 项目里 BGM 节点的 `sourceIds` 指向「分镜 5」，可它的 generationPrompt 里的
 * `92 BPM` 明显抄自这张便签 ⇒ 血缘箭头说了一个假出处（分镜卡跟 BGM 没有因果关系）。
 *
 * 判据取 `sbRef` 而不是标题：标题是给用户看的，会被改写；`sbRef` 是 seed 写入的
 * 结构字段，且 `03` 在四类 seed 投影里唯一。`kind` 一并校验，避免把将来某个
 * 同 `sbRef` 的非文本节点误认。
 */
export function isSoundSpecNode(node: {
  readonly kind?: string | undefined
  readonly sbRef?: string | undefined
}): boolean {
  return node.kind === 'text' && node.sbRef === SOUND_SPEC_SBREF
}

/** P8.4 参考视频抽帧的单帧产物（Host → 客户端落画布节点）。 */
export interface StudioVideoFramePayload {
  /** 帧图同源 URL（Host 已写入项目 assets）。 */
  url: string
  /** Drama Backend 文件名（可直接作生成工具的 filename 输入）。 */
  filename: string
  /** 采样时间点（秒）。 */
  time: number
}

/**
 * 上传参考视频的结果（`/canvas-studio/upload-video` 路由响应）。
 *
 * 2026-09-22 改造：上传**只落视频节点**，不再自动抽帧 —— 抽帧与风格归纳挪到
 * `/canvas-studio/split-video` 按需触发（结果见 `StudioVideoStylePayload`）。
 *
 * 同日再改：**不再预上传 Drama 句柄**。那一步要把整段视频发到远端，耗时随文件
 * 大小线性增长，而句柄只服务「参考视频 / `@ref` 引用」——播放与首帧只需同源 URL。
 * 句柄改由 `@ref` 首次引用时的惰性提升补上（`resolveRefFilenames` → `promoteAssetFile`，
 * 带 in-flight 去重并回写节点）。故这里只剩两样事实。
 */
export interface StudioVideoImportPayload {
  /** 视频本体落盘后的同源 URL（画布节点直接用它播放、画首帧）。 */
  videoUrl: string
  /** 探测到的时长（秒）；探测失败为 0（不阻断落卡）。 */
  duration: number
}

/** 参考视频拆分的完整结果（`/canvas-studio/split-video` 路由响应）。 */
export interface StudioVideoStylePayload {
  /** 被拆分的视频的同源 URL（用于把帧图血缘指向该视频节点）。 */
  videoUrl: string
  /** 探测到的视频时长（秒）。 */
  duration: number
  frames: StudioVideoFramePayload[]
  /** 风格归纳文本（风格归纳 sticky 节点正文）。 */
  summary: string
  /**
   * 归并后的 5 项 tokens。**客户端不直接消费**（Agent 是读便签正文取风格），
   * 这里补全类型只是为了与实际响应一致 —— 此前路由返回它、契约却没声明。
   * `''` = VLM 未按格式输出、归并失败 ⇒ 应走降级而不是当结论。
   */
  tokens: string
}
