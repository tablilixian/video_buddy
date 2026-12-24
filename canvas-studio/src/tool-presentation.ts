/**
 * REQ-008：对话流工具行的**唯一文案口径**（三档表 + 摘要 + 耗时 + 状态）。
 *
 * 为什么单独成模块：对话行（client/ToolCallRow.tsx）与资产历史面板
 * （asset-history.ts 的 labelOfTool）过去各持一份映射，注定漂移。本模块是
 * Host / Client 共用的**纯模块**——不 import fs、不碰 Node API，两端 tsconfig
 * 都能编进去（client 侧按 tsconfig.client.json 的 include 白名单显式列入）。
 *
 * 三档语义（产品口径，表可改不改码）：
 * - A 展示级：用户要看的成果（生成图像 / 视频生成 / 审批提交…），大字 + 动态摘要；
 * - B 流程级：看得见但不抢戏（写剧本 / 读取镜头表 / 镜头质检…），一行弱化；
 * - C 内部级：宿主内置工具（read / bash / grep…），极简灰字、默认可点开详情。
 *
 * 注册侧（client/index.ts）对 `tool.call.toolview`（keyed 槽）逐 key 以
 * **priority -1** 注册本表的全部键：上游 keyed 条目全部缺省 priority 0
 * （ui-slots 升序排序、最小者胜出），-1 可安全接管上游 12 个内置键而不抛
 * 「already has an entry」（该错误只在同 key 同 priority 时抛）。
 * 排除键：`cordis_define`（ui-cordis 的插件定义卡语义自成一体）、
 * `todo_write`（上游 TodoRow 已良好）。
 */

// 2026-12-19：错误受众判定（对话流灰行）复用统一错误系统；显式引入 catalog 保证
// 本模块单独被测试 / 客户端加载时注册表已就绪（未登记的码按用户可见处理）。
import './errors/catalog.js'
import { codeIsUserFacing, isStudioErrorCode } from './error-system.js'

/** 三档：A 展示级 / B 流程级 / C 内部级。 */
export type ToolTier = 'A' | 'B' | 'C'

/** 单个工具的展示口径。 */
export interface ToolPresentation {
  tier: ToolTier
  /** 中文标题（A/B 大字或一行；C 极简灰字）。 */
  title: string
  /** 行首图标字符（1~2 个全角字符，纯文案不引图标资源）。 */
  icon: string
  /**
   * C 档路径参数键：该参数的值是可打开的文件路径
   * （展开详情与行内摘要可经 owner.openFile 打开）。
   */
  pathKey?: 'path' | 'file_path'
}

/**
 * 三档文案表（唯一事实源）。历史别名（compose / upload / image2image /
 * txt2image / character）也在表内：老会话的块按 call.name 原样分发，注册后
 * 历史对话同样本地化；上游没有这些 key，priority -1 无冲突。
 */
export const TOOL_PRESENTATION: Record<string, ToolPresentation> = {
  // ===== A 展示级（16）=====
  image_generate: { tier: 'A', title: '生成图像', icon: '图' },
  image_generate_withtxt: { tier: 'A', title: '生成文字图', icon: '字' },
  image_fix: { tier: 'A', title: '图内文字修复', icon: '修' },
  character_generate: { tier: 'A', title: '生成角色立绘', icon: '角' },
  character_sheet: { tier: 'A', title: '生成角色四视图', icon: '角' },
  look_card: { tier: 'A', title: '生成 Look 卡', icon: '卡' },
  video_generate: { tier: 'A', title: '视频生成', icon: '▶' },
  // C-9（2026-10-03）：与 compose_video 撞名「成片合成」会让用户把多参考视频生成
  // 误读为最终成片步骤——改名区分；compose_video 保持「成片合成」。
  video_composite: { tier: 'A', title: '多参考生成视频', icon: '▶' },
  // 2026-10-27：同参数升档重出（480P 试片 → 720P/1080P 定稿）。与视频生成同级，
  // 但产物是「覆盖已有节点」而不是新节点。
  video_rerender: { tier: 'A', title: '升档重出视频', icon: '↑' },
  compose_video: { tier: 'A', title: '成片合成', icon: '合' },
  // REQ-034：代码驱动合成（Remotion CSR）。与 compose_video 同为「出成片」但来源不同
  // —— 前者拼已有视频片段，后者按 manifest 渲染字幕卡/数据卡/转场/图文幻灯片。
  render_composition: { tier: 'A', title: '代码合成成片', icon: '合' },
  // CV-500/T-25：web-native 四工具（HTML 逐镜渲染路线），与 render_composition 同级 A ——
  // 都真的落盘产出媒体/镜页，用户需要看到它发生了。
  web_write_shot_html: { tier: 'A', title: '写镜页 HTML', icon: '页' },
  web_render_shot: { tier: 'A', title: '网页渲染单镜', icon: '网' },
  web_render_timeline: { tier: 'A', title: '网页串接成片', icon: '合' },
  web_preview_open: { tier: 'A', title: '打开网页预览', icon: '预' },
  // 2026-12-16（R3/R4）：外链图片下载与镜页素材搬运。
  download_image: { tier: 'A', title: '下载外部图片', icon: '图' },
  download_site_video: { tier: 'A', title: '下载官网视频', icon: '载' },
  web_attach_shot_asset: { tier: 'A', title: '镜页素材入库', icon: '材' },
  // 2026-12-24：站点资源探测与视频选段拼贴（官网推广片素材链路）。
  site_probe: { tier: 'B', title: '探测站点资源', icon: '站' },
  video_contact_sheet: { tier: 'B', title: '生成选段拼贴', icon: '拼' },
  // REQ-041 第 2 批（2026-11-25）：单段重渲 —— 「只换这一屏」，与「代码合成成片」同档 A
  // （两者都真的动了盘上的媒体产物，用户需要看到它发生了）。
  rerender_segment: { tier: 'A', title: '重渲这一屏', icon: '段' },
  inspect_image: { tier: 'A', title: '图像检测', icon: '析' },
  // CV-394（REQ-036 复刻复盘批）：纯色底抠透明底 —— 生图不吐 alpha 的缺口工具。
  image_matting: { tier: 'A', title: '抠透明底', icon: '抠' },
  // 复刻提效批二：拼贴裁切 —— 产出独立素材（可直接进生图/抠图/上传）。
  image_crop: { tier: 'A', title: '裁切素材', icon: '裁' },
  // 复刻提效批三：过程便签 —— 拆解表 / 映射草案落成画布卡，用户可见可改。
  write_note: { tier: 'A', title: '写便签', icon: '签' },
  // B3（REQ-036 复刻提效批三）：拆解回核 —— 参考视频实测切换点 ↔ 拆解表边界机器比对。
  verify_teardown: { tier: 'A', title: '拆解回核', icon: '核' },
  // REQ-036 复刻客户端能力批（2026-11-03）：探针 / 网格 / 下载三件套。
  media_probe: { tier: 'A', title: '媒体探针', icon: '探' },
  evidence_grid: { tier: 'A', title: '证据网格', icon: '证' },
  download_video: { tier: 'A', title: '视频下载', icon: '载' },
  // 2026-11-10 香水样本 P0-2：本地现成产物 → 画布节点（不是生成，是登记）。
  attach_canvas_asset: { tier: 'A', title: '登记到画布', icon: '登' },
  // CV-445（S3/S4，rea-video 吸收批）：生成单元规划 / 自动对比片。
  plan_generation_units: { tier: 'A', title: '生成单元规划', icon: '划' },
  make_compare: { tier: 'A', title: '对比片', icon: '比' },
  scaffold_manifest: { tier: 'A', title: '生成骨架', icon: '骨' },
  // R11-B3（2026-11-16）：段级原子改 —— 与「生成骨架」同为结构层操作，同档 A。
  patch_spec_section: { tier: 'A', title: '改一屏', icon: '段' },
  // REQ-041 F6（2026-11-26）：段级手工轨 —— 与「改一屏」同一层的结构操作（改的是这一屏
  // 里画什么），同档 A；它不直接出片（下一步才是 rerender_segment）。
  patch_segment_tracks: { tier: 'A', title: '加手工轨', icon: '轨' },
  // RQ-R9/P1-10（2026-11-14 复盘 #10）：离线体检——schema/编排/文字容量一次列全，零副作用。
  validate_manifest: { tier: 'A', title: '离线体检', icon: '检' },
  // 1（CV-463）：模板清单（只读；选模板是「生成骨架」的前一步，所以同档 A）。
  list_templates: { tier: 'A', title: '模板清单', icon: '模' },
  // 配方正确用法 D1（2026-11-26）：片型配方清单 + 五判据适配判定（只读，同档 A）。
  list_recipes: { tier: 'A', title: '配方清单', icon: '配' },
  // 卡片体系批 2（CV-493）：卡级五判据检索（单镜头选卡的机器入口）。
  list_cards: { tier: 'A', title: '卡清单', icon: '卡' },
  // 故事板强约束 L4（2026-10-25）：老项目迁移，从画布已有分镜卡反推故事板骨架。
  adopt_canvas_as_storyboard: { tier: 'A', title: '反推故事板', icon: '溯' },
  // 2026-10-25（shotcraft 本地化 P0-a）：项目级布局坐标表（工作台，不参与渲染）。
  layout_table: { tier: 'A', title: '布局坐标表', icon: '寸' },
  music_generation: { tier: 'A', title: '音乐生成', icon: '乐' },
  analyze_beats: { tier: 'A', title: '节拍分析', icon: '拍' },
  import_csv: { tier: 'A', title: 'CSV 导入', icon: '表' },
  series_manage: { tier: 'A', title: '剧集管理', icon: '剧' },
  episode_brief: { tier: 'A', title: '前情上下文', icon: '前' },
  snap_cuts_to_beats: { tier: 'A', title: '卡点吸附', icon: '切' },
  // CV-271：占位升真，从 B 档占位位迁入 A 档真实工具位。
  tts_voiceover: { tier: 'A', title: '生成配音', icon: '音' },
  // P1-1（2026-10-26）：多段旁白合成 + 帧级排期。与 tts_voiceover 同为「出音频」，
  // 但它是批量入口且会算出帧号 —— 标题必须区分，否则用户分不清「这次是几段」。
  tts_narration: { tier: 'A', title: '批量配音排帧', icon: '音' },
  // P1-2（2026-10-26）：agent 侧资产库读写（此前只有 UI 能操作）。
  list_library_assets: { tier: 'B', title: '查资产库', icon: '库' },
  add_to_library: { tier: 'B', title: '存入资产库', icon: '库' },
  // 2026-12-05：真人音色模板发现（商业成片唯一合规的 refaudio 来源）。
  list_voice_templates: { tier: 'B', title: '查音色模板', icon: '音' },
  ask_user_choice: { tier: 'A', title: '向你提问', icon: '?' },
  // 2026-12-23：按用户明确要求放开本会话阶段一预算 —— 用户可见的授权记录行。
  extend_stage_budget: { tier: 'B', title: '放开预算', icon: '额' },
  // 阶段一一次性字段级意图卡（35→5 轮次预算）。
  confirm_intent_card: { tier: 'A', title: '核对意图卡', icon: '意' },
  // REQ-022：下面三个工具已下线（剧本门/分镜门随「拍摄定稿」删除）。
  // **条目刻意保留** —— 历史 `tool/call` 记录与旧画布节点仍带这些 toolName，
  // 删掉会让回看历史时那一行回落成英文通用行（显示层不该随功能下线而变丑）。
  submit_screenplay_for_approval: { tier: 'A', title: '提交剧本审批', icon: '批' },
  submit_storyboard_for_approval: { tier: 'A', title: '提交分镜审批', icon: '批' },
  submit_keyframes_for_approval: { tier: 'A', title: '提交关键帧确认', icon: '批' },

  // ===== B 流程级（11 真实 + 1 占位 + 5 历史别名）=====
  write_screenplay: { tier: 'B', title: '写剧本', icon: '写' },
  write_script: { tier: 'B', title: '写文案', icon: '写' },
  // REQ-022（CV-293）：拍摄定稿 —— 产出全片规划（storyboard.json），不落画布节点。
  write_storyboard: { tier: 'B', title: '拍摄定稿', icon: '稿' },
  list_shots: { tier: 'B', title: '读取镜头表', icon: '读' },
  list_references: { tier: 'B', title: '读取素材参考', icon: '读' },
  upload_image: { tier: 'B', title: '上传素材', icon: '传' },
  extract_last_frame: { tier: 'B', title: '抽取末帧', icon: '帧' },
  cut_audio: { tier: 'B', title: '音频裁切', icon: '切' },
  // P5（2026-12-24）：视频裁剪（Host 侧 ffmpeg 重编码，落新视频节点）。
  cut_video: { tier: 'B', title: '视频裁剪', icon: '剪' },
  qc_shot: { tier: 'B', title: '镜头质检', icon: '检' },
  // 复刻提效批四（C4 后半）：拆解成果跨项目落库 —— 治「换会话知识蒸发」。
  teardown_store: { tier: 'B', title: '拆解落库', icon: '存' },
  image2vl: { tier: 'B', title: '画面分析', icon: '析' },
  video2vl: { tier: 'B', title: '视频理解', icon: '析' },
  // CV-448：后端 asr2txt 上线（语音 → 整篇文本 + 词级/句段时间戳 + 转写 JSON 落盘）。
  asr2txt: { tier: 'B', title: '语音转写', icon: '写' },
  subtitle_burn: { tier: 'B', title: '烧字幕', icon: '字' },
  // 历史别名（仅老会话块会出现这些 wire 名）。
  compose: { tier: 'B', title: '成片合成', icon: '合' },
  upload: { tier: 'B', title: '上传文件', icon: '传' },
  image2image: { tier: 'B', title: '图像生成', icon: '图' },
  txt2image: { tier: 'B', title: '图像生成', icon: '图' },
  character: { tier: 'B', title: '角色四视图', icon: '角' },

  // ===== C 内部级（宿主内置；接管上游 keyed 行）=====
  read: { tier: 'C', title: '读取文件', icon: '读', pathKey: 'path' },
  write: { tier: 'C', title: '写入文件', icon: '写', pathKey: 'file_path' },
  edit: { tier: 'C', title: '修改文件', icon: '改', pathKey: 'file_path' },
  bash: { tier: 'C', title: '执行命令', icon: '$' },
  pwsh: { tier: 'C', title: '执行命令', icon: '$' },
  grep: { tier: 'C', title: '搜索内容', icon: '搜' },
  glob: { tier: 'C', title: '匹配文件', icon: '搜' },
  web_search: { tier: 'C', title: '搜索网络', icon: '网' },
  web_fetch: { tier: 'C', title: '打开网页', icon: '网' },
  skill: { tier: 'C', title: '加载技能', icon: '技' },
  run_code: { tier: 'C', title: '运行代码', icon: '码' },
  cordis_run: { tier: 'C', title: '运行插件', icon: '插' },
  cordis_stop: { tier: 'C', title: '停止插件', icon: '插' },
  cordis_undefine: { tier: 'C', title: '移除插件', icon: '插' },
  cordis_package_inspect: { tier: 'C', title: '检查插件', icon: '插' },
  cordis_runtime_inspect: { tier: 'C', title: '检查插件', icon: '插' },
}

/** 明确不注册的键（presence 会与上游撞车或上游行已足够好）。 */
export const TOOLVIEW_EXCLUDED = new Set(['cordis_define', 'todo_write'])

/** 全部待注册键（表序去重；client/index.ts 逐 key 注册即遍历此表）。 */
export const TOOLVIEW_KEYS: readonly string[] = Object.keys(TOOL_PRESENTATION)

/** 查一个工具的展示口径；表外工具 undefined（keyed 未命中回落上游通用行）。 */
export function presentationOf(tool: string): ToolPresentation | undefined {
  return TOOL_PRESENTATION[tool]
}

// ===== 摘要提取 =====

/** A 档逐工具摘要器：入参对象 → 摘要片段；返回 undefined 落通用链。 */
type Summarizer = (args: Record<string, unknown>) => string | undefined

const clip = (text: string, max: number): string => {
  const trimmed = text.trim()
  return trimmed.length > max ? `${trimmed.slice(0, max)}…` : trimmed
}

const str = (args: Record<string, unknown>, key: string): string | undefined => {
  const value = args[key]
  return typeof value === 'string' && value !== '' ? value : undefined
}

/** filenames / filename 参数里的参考张数片段（「· N 张参考」）。 */
const referenceSuffix = (args: Record<string, unknown>): string | undefined => {
  const list = args.filenames
  if (Array.isArray(list) && list.length > 0) return `· ${list.length} 张参考`
  return str(args, 'filename') !== undefined ? '· 1 张参考' : undefined
}

/** A 档动态摘要规则（与 docs/plans/REQ-008 方案 §3 表一一对应）。 */
const SUMMARIZERS: Record<string, Summarizer> = {
  image_generate: (args) => {
    const base = str(args, 'prompt')
    if (base === undefined) return undefined
    return [clip(base, 40), referenceSuffix(args)].filter(Boolean).join(' ')
  },
  image_generate_withtxt: (args) => {
    const base = str(args, 'prompt')
    return base === undefined ? undefined : clip(base, 40)
  },
  image_fix: (args) => {
    const base = str(args, 'prompt')
    return base === undefined ? undefined : clip(base, 30)
  },
  video_generate: (args) => {
    const base = str(args, 'prompt')
    if (base === undefined) return undefined
    const duration = typeof args.duration === 'number' ? ` · ${args.duration}s` : ''
    return `${clip(base, 30)}${duration}`
  },
  video_composite: (args) => referenceSuffix(args),
  compose_video: (args) => referenceSuffix(args),
  music_generation: (args) => {
    const base = str(args, 'prompt')
    return base === undefined ? undefined : clip(base, 30)
  },
  tts_voiceover: (args) => {
    const base = str(args, 'text')
    return base === undefined ? undefined : clip(base, 30)
  },
  // P1-1：摘要要点出「几段 + 首句」，否则批量调用在对话流里只显示标题，
  // 用户看不出这次配了哪几句（批量最容易「合成了但不是要的那版」）。
  tts_narration: (args) => {
    const lines = args.lines
    if (!Array.isArray(lines) || lines.length === 0) return undefined
    const head = lines[0]
    const first = typeof head === 'object' && head !== null ? str(head as Record<string, unknown>, 'text') : undefined
    return first === undefined ? `${lines.length} 段旁白` : `${lines.length} 段 · ${clip(first, 24)}`
  },
  // P1-2：库工具摘要给出「查什么 / 存哪条」，两者在对话流里都是高频操作。
  list_library_assets: (args) => {
    const category = str(args, 'category')
    const query = str(args, 'q')
    const parts = [category === undefined ? undefined : `分类=${category}`, query === undefined ? undefined : `关键词=${clip(query, 20)}`].filter(Boolean)
    return parts.length > 0 ? parts.join(' · ') : '全部条目'
  },
  add_to_library: (args) => {
    const name = str(args, 'name')
    const category = str(args, 'category')
    return name === undefined ? undefined : [clip(name, 24), category].filter(Boolean).join(' · ')
  },
  image2vl: (args) => {
    const base = str(args, 'prompt')
    return base === undefined ? undefined : clip(base, 30)
  },
  video2vl: (args) => {
    const mode = str(args, 'mode')
    const base = str(args, 'prompt')
    const body = base === undefined ? undefined : clip(base, 30)
    return mode === undefined ? body : [mode, body].filter(Boolean).join(' · ')
  },
  ask_user_choice: (args) => {
    const base = str(args, 'question')
    return base === undefined ? undefined : clip(base, 40)
  },
  // 2026-12-19：追加额度行的摘要 = 用户原话（授权记录，用户一眼能核对）。
  extend_stage_budget: (args) => {
    const quote = str(args, 'userQuote')
    return quote === undefined ? undefined : `按你的要求「${clip(quote, 20)}」`
  },
  qc_shot: (args) => {
    const expect = str(args, 'expect')
    return expect === undefined ? undefined : clip(expect, 30)
  },
  bash: (args) => {
    const command = str(args, 'command')
    return command === undefined ? undefined : clip(command, 40)
  },
  pwsh: (args) => {
    const command = str(args, 'command')
    return command === undefined ? undefined : clip(command, 40)
  },
  read: (args) => {
    const path = str(args, 'path') ?? str(args, 'file_path')
    return path === undefined ? undefined : path.split('/').pop()
  },
  write: (args) => {
    const path = str(args, 'path') ?? str(args, 'file_path')
    return path === undefined ? undefined : path.split('/').pop()
  },
  edit: (args) => {
    const path = str(args, 'path') ?? str(args, 'file_path')
    return path === undefined ? undefined : path.split('/').pop()
  },
  grep: (args) => {
    const pattern = str(args, 'pattern')
    return pattern === undefined ? undefined : clip(pattern, 40)
  },
  glob: (args) => {
    const pattern = str(args, 'pattern')
    return pattern === undefined ? undefined : clip(pattern, 40)
  },
  web_search: (args) => {
    const query = str(args, 'query')
    return query === undefined ? undefined : clip(query, 40)
  },
  web_fetch: (args) => {
    const url = str(args, 'url')
    if (url === undefined) return undefined
    try { return new URL(url).host } catch { return clip(url, 40) }
  },
  skill: (args) => {
    const name = str(args, 'name') ?? str(args, 'skill')
    return name === undefined ? undefined : clip(name, 30)
  },
}

/** 通用摘要字段链（per-tool 摘要器都未命中时的兜底顺序）。 */
const GENERIC_KEYS = ['prompt', 'command', 'path', 'file_path', 'pattern', 'query', 'url', 'name', 'question', 'id'] as const

/**
 * 入参 → 一行摘要。`argsRaw` 解析容错：坏 JSON / 空串 → null（行组件留空）。
 * 这是 B/C 档与 A 档兜底的唯一提取点。
 */
export function summaryOf(tool: string, argsRaw: string): string | null {
  if (argsRaw === '') return null
  let args: Record<string, unknown>
  try {
    const parsed: unknown = JSON.parse(argsRaw)
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null
    args = parsed as Record<string, unknown>
  } catch {
    return null
  }
  const custom = SUMMARIZERS[tool]?.(args)
  if (custom !== undefined && custom !== '') return custom
  for (const key of GENERIC_KEYS) {
    const value = str(args, key)
    if (value !== undefined) return clip(value, 40)
  }
  return null
}

// ===== 块状态 / 耗时 / 结果文本 =====

/** 行状态四态（对齐上游 ToolRowState：取消是中性 stopped，不是错误）。 */
export type ToolRowState = 'running' | 'ok' | 'error' | 'stopped'

/** 判定块所处状态。running 判据与上游 tool-call-model 一致：!('kind' in block)。 */
export function stateOfBlock(block: object): ToolRowState {
  if (!('kind' in block)) return 'running'
  const settled = block as { error?: { code?: string }; isError?: boolean }
  if (settled.error?.code === 'interrupted') return 'stopped'
  return settled.isError ? 'error' : 'ok'
}

/**
 * 该失败块是否属于「仅 agent 可见 / AI 可自愈」的拒收（2026-12-19）。
 *
 * 统一错误系统早已按 `audience` / `recoverability` 区分受众（`CS-AGENT-FIX`、`CS-TOOL-PARAMS`、
 * `CS-PARAM-003`、`CS-USER-002` 等 `audience` 不含 `user`），画布节点占位与轮末总结都按它
 * 隐藏；但对话流工具行此前只看 `isError` 就画红，把写给模型的操作手册（阶段预算余额、
 * "调用 ask_user_choice"、工具名…）直接露给用户。此判据把同一套受众规则接进对话流：
 * 命中 ⇒ 工具行渲染为中性灰行（可展开看原文），不画红、不叫 `Error:`。
 *
 * 未登记码 / 非 canvas-studio 码一律返回 false（宁可多显示真错误，不静默吞掉）。
 */
export function isAgentOnlyFailure(block: object): boolean {
  if (!('kind' in block)) return false
  const settled = block as { isError?: boolean; error?: { code?: string } }
  if (settled.isError !== true) return false
  const code = settled.error?.code
  return typeof code === 'string' && isStudioErrorCode(code) && !codeIsUserFacing(code)
}

/** settled 块的入参原文（call 被 history 截断时为 null）；running 块直接带 argsRaw。 */
export function argsRawOfBlock(block: object): string | null {
  if (!('kind' in block)) {
    const running = block as { argsRaw?: string }
    return typeof running.argsRaw === 'string' ? running.argsRaw : null
  }
  const settled = block as { call?: { argsRaw?: string } | null }
  return typeof settled.call?.argsRaw === 'string' ? settled.call.argsRaw : null
}

/** settled 块的 call 名（history 截断时 null）；running 块直接带 name。 */
export function nameOfBlock(block: object, fallback: string): string {
  if (!('kind' in block)) {
    const running = block as { name?: string }
    return typeof running.name === 'string' ? running.name : fallback
  }
  const settled = block as { call?: { name?: string } | null }
  return typeof settled.call?.name === 'string' ? settled.call.name : fallback
}

/**
 * 耗时秒（time - callTime，0.1s 精度）。running 块无终态时间、settled 块可能因
 * history 截断缺 callTime —— 两种情况都返回 null（不显示徽标）。
 * 注意：视频类工具的该值**含 Drama/ComfyUI 排队等待**（特性记录，验收不算 bug）。
 */
export function durationSeconds(block: object): number | null {
  if (!('kind' in block)) return null
  const settled = block as { time?: number; callTime?: number | null }
  if (typeof settled.time !== 'number' || typeof settled.callTime !== 'number') return null
  const seconds = (settled.time - settled.callTime) / 1000
  if (!Number.isFinite(seconds) || seconds < 0) return null
  return Math.round(seconds * 10) / 10
}

/** 耗时徽标文案：「21.4s」；可整除时省一位小数。 */
export function formatDuration(seconds: number): string {
  return Number.isInteger(seconds) ? `${seconds}s` : `${seconds.toFixed(1)}s`
}

/** settled 块结果文本：text 块原样、其他块 pretty JSON；空 content 回落 error 名码。 */
export function outputTextOf(block: object): string | null {
  if (!('kind' in block)) return null
  const settled = block as {
    content?: readonly { type?: string; text?: string }[]
    error?: { name?: string; code?: string }
  }
  const parts: string[] = []
  for (const blockItem of settled.content ?? []) {
    if (blockItem.type === 'text' && typeof blockItem.text === 'string') parts.push(blockItem.text)
    else parts.push(JSON.stringify(blockItem, null, 2))
  }
  if (parts.length === 0 && settled.error !== undefined) {
    parts.push(`${settled.error.name ?? 'error'}: ${settled.error.code ?? 'unknown'}`)
  }
  return parts.length > 0 ? parts.join('\n') : null
}

/** 错误首行：优先从可 JSON.parse 的 {error|message} 取人话字段，否则取首行原文。 */
export function errorSummaryOf(block: object): string | null {
  const output = outputTextOf(block)
  if (output === null) return null
  const firstLine = output.indexOf('\n') === -1 ? output : output.slice(0, output.indexOf('\n'))
  const trimmed = firstLine.trim()
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const parsed = JSON.parse(trimmed) as { error?: unknown; message?: unknown }
      if (typeof parsed.error === 'string' && parsed.error !== '') return clip(parsed.error, 80)
      if (typeof parsed.message === 'string' && parsed.message !== '') return clip(parsed.message, 80)
    } catch { /* 非 JSON，走首行 */ }
  }
  return clip(trimmed, 80)
}

// ===== 资产历史口径（唯一映射点，tests/asset-history.test.mjs 契约）=====

/**
 * 工具名 → 资产历史面板标题。这张表是 asset-history 面板的**既有产品口径**
 * （部分值与对话行标题刻意不同：面板叫「图像生成」、对话行叫「生成图像」），
 * 从 asset-history.ts 迁来统一维护；未知工具兜底展示原名。契约断言不可破：
 * video_generate=视频生成、compose=成片合成、cut_audio=音频裁切、
 * image_fix=图内文字修复、upload=上传文件、未知=原名。
 */
const ASSET_HISTORY_LABELS: Record<string, string> = {
  upload: '上传文件',
  video_generate: '视频生成',
  image_generate: '图像生成',
  image_generate_withtxt: '文字生图',
  image2image: '图像生成',
  txt2image: '图像生成',
  image_fix: '图内文字修复',
  character: '角色四视图',
  music_generation: '音乐生成',
  tts_voiceover: '配音生成',
  compose: '成片合成',
  video_composite: '多参考生成视频',
  cut_audio: '音频裁切',
  cut_video: '视频裁剪',
}

/** 资产历史面板标题（唯一映射点；新工具漏登记时兜底展示原 tool 名）。 */
export function labelOfTool(tool: string): string {
  return ASSET_HISTORY_LABELS[tool] ?? tool
}

// ── i18n（P6c）：中文标题保留为真值；展示层按语言取英文 ──

const TOOL_TITLE_EN: Readonly<Record<string, string>> = {
  'CSV 导入': 'Import CSV',
  上传文件: 'Upload file',
  上传素材: 'Upload asset',
  下载外部图片: 'Download external image',
  下载官网视频: 'Download site video',
  探测站点资源: 'Probe site resources',
  生成选段拼贴: 'Generate video contact sheet',
  代码合成成片: 'Compose film in code',
  修改文件: 'Edit file',
  停止插件: 'Stop plugin',
  写便签: 'Write sticky note',
  写入文件: 'Write file',
  写剧本: 'Write screenplay',
  写文案: 'Write copy',
  '写镜页 HTML': 'Write shot page HTML',
  前情上下文: 'Story context',
  剧集管理: 'Manage episodes',
  加手工轨: 'Add manual track',
  加载技能: 'Load skill',
  匹配文件: 'Match files',
  升档重出视频: 'Regenerate video at higher tier',
  卡清单: 'Card list',
  卡点吸附: 'Beat snapping',
  反推故事板: 'Reverse-engineer storyboard',
  向你提问: 'Ask you a question',
  图像检测: 'Image inspection',
  图像生成: 'Generate image',
  图内文字修复: 'Fix in-image text',
  多参考生成视频: 'Multi-reference video',
  媒体探针: 'Media probe',
  存入资产库: 'Save to asset library',
  对比片: 'Compare takes',
  布局坐标表: 'Layout coordinates',
  成片合成: 'Compose film',
  打开网页: 'Open webpage',
  打开网页预览: 'Open webpage preview',
  执行命令: 'Run command',
  放开预算: 'Unlock budget',
  批量配音排帧: 'Batch dubbing timing',
  抠透明底: 'Remove background',
  抽取末帧: 'Extract last frame',
  拆解回核: 'Decompose and verify',
  拆解落库: 'Decompose and store',
  拍摄定稿: 'Storyboard',
  提交关键帧确认: 'Submit keyframe confirmation',
  提交分镜审批: 'Submit storyboard approval',
  提交剧本审批: 'Submit screenplay approval',
  搜索内容: 'Search content',
  搜索网络: 'Search the web',
  改一屏: 'Revise one screen',
  查资产库: 'Search asset library',
  查音色模板: 'Browse voice templates',
  核对意图卡: 'Check intent card',
  检查插件: 'Inspect plugin',
  模板清单: 'Template list',
  烧字幕: 'Burn subtitles',
  '生成 Look 卡': 'Generate Look card',
  生成单元规划: 'Generate unit plan',
  生成图像: 'Generate image',
  生成文字图: 'Generate text image',
  生成角色四视图: 'Generate character turnaround',
  生成角色立绘: 'Generate character portrait',
  生成配音: 'Generate voice-over',
  生成骨架: 'Generate skeleton',
  画面分析: 'Visual analysis',
  登记到画布: 'Register on canvas',
  离线体检: 'Offline health check',
  移除插件: 'Remove plugin',
  网页串接成片: 'Compose film from web pages',
  网页渲染单镜: 'Render a shot from a webpage',
  节拍分析: 'Beat analysis',
  裁切素材: 'Trim asset',
  视频下载: 'Download video',
  视频理解: 'Understand video',
  视频生成: 'Generate video',
  角色四视图: 'Character turnaround',
  证据网格: 'Evidence grid',
  语音转写: 'Transcribe audio',
  读取文件: 'Read file',
  读取素材参考: 'Read asset references',
  读取镜头表: 'Read shot list',
  运行代码: 'Run code',
  运行插件: 'Run plugin',
  配方清单: 'Recipe list',
  重渲这一屏: 'Re-render this screen',
  镜头质检: 'Shot QC',
  镜页素材入库: 'Import shot page assets',
  音乐生成: 'Generate music',
  音频裁切: 'Trim audio',
  视频裁剪: 'Trim video',
}

const ASSET_HISTORY_LABELS_EN: Readonly<Record<string, string>> = {
  upload: 'Upload file',
  video_generate: 'Generate video',
  image_generate: 'Generate image',
  image_generate_withtxt: 'Text to image',
  image2image: 'Generate image',
  txt2image: 'Generate image',
  image_fix: 'Fix in-image text',
  character: 'Character turnaround',
  music_generation: 'Generate music',
  tts_voiceover: 'Generate voice-over',
  compose: 'Compose film',
  video_composite: 'Multi-reference video',
  cut_audio: 'Trim audio',
  cut_video: 'Trim video',
}

/** 对话行标题（按语言）；未知工具返回 undefined，由调用方兜底原名。 */
export function presentationTitleOf(tool: string, lang: string): string | undefined {
  const presentation = presentationOf(tool)
  if (presentation === undefined) return undefined
  return lang === 'en' ? (TOOL_TITLE_EN[presentation.title] ?? presentation.title) : presentation.title
}

/** 资产历史面板标题（按语言）；未知工具兜底原 tool 名。 */
export function toolLabelOf(tool: string, lang: string): string {
  if (lang !== 'en') return labelOfTool(tool)
  return ASSET_HISTORY_LABELS_EN[tool] ?? labelOfTool(tool)
}
