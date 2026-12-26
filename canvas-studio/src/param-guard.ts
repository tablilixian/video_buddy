/**
 * 工具入参的「占位值」守卫（CV-235，Host 侧）。
 *
 * ## 抓的是什么 bug
 *
 * 模型在**一次规划多个工具调用**时，会给「还没算出来的」引用类入参先填一个占位串
 * 顶上，打算回头再补。实测（2026-09-23 的一次真实会话，12 条报错里 7 条源于此）：
 *
 * | 工具 | 模型实际写出的入参 | 一路走到哪里才被拦下 | 报出来的是什么 |
 * | --- | --- | --- | --- |
 * | `upload_image` | `{"imageUrl":"placeholder2"}`（一直到 `placeholder5`） | 下载地址安全校验 | 「下载地址不安全或不在允许范围内」 |
 * | `character_sheet` | `{"filename":"placeholder-will-retry"}` | 后端拒绝 / 超时 | 与真因无关的失败 |
 * | `video_composite` | `{"prompt":"placeholder"}` | H3 预检 / 后端 | 同上 |
 *
 * 共性：**占位串不是「还不错的猜测」，而是伪装成合法取值的脏数据**。它长得像一个
 * 文件名、一个地址，于是每一层校验都放它过去，直到某个跟「这是个占位词」毫无关系
 * 的地方才失败 —— 用户看到文不对题的报错，模型得到误导性的纠正信号（「地址不安全」
 * 会让它去改地址，而真因是「你压根没去取真实值」）。
 *
 * ## 为什么拦在唯一入口，而不是每条工具的 `execute` 里
 *
 * 拦截点只有一个：`wrapStudioToolDefinition`（见 `tool-error-boundary.ts`）。
 * 宿主注册的工具（`createStudioTools` + `createPlaceholderTools`）全部经它包装，所以
 * 这里是**唯一实现**；在每条工具里各写一遍就是「同一规则两份实现」，本仓已有成文规矩
 * 不许这么做（`CS-UNC-000` 那次边界两侧结论相反，就是这种分叉的代价）。
 * —— 这里刻意不写「共 N 条工具」：数字会随增删工具腐烂，而判据（全部经此一个入口）
 * 不会；`tests/param-guard.test.mjs` 以「是否有句柄入参」现算，不依赖任何名单。
 *
 * 拒收发生在 `execute` 之前 ⇒ **零副作用**：不解析项目、不落节点、不发起后端调用。
 *
 * ## 三个必配的部件（缺一件 bug 就以另一种形态回来）
 *
 * 1. **参数分类表**（本文件）：哪些入参要过守卫、哪些豁免、为什么。新参数名必须
 *    显式归类 —— `tests/param-guard.test.mjs` 会遍历全部工具定义的实际参数名，
 *    发现未登记的名字直接判红（「先登记后使用」的同一手法）。
 * 2. **工具层拒收**（`assertNoPlaceholderParams`）：命中的调用直接抛 `CS-PARAM-002`。
 * 3. **事前纪律**（`PLACEHOLDER_PARAM_RULE`）：挂进「有句柄入参的工具」的
 *    description。错误文案只在犯错那一刻出现 —— 模型在**没犯错时**读不到「本工具
 *    不接受占位值」，那它就还会照旧先占位、等报错，白烧一轮。
 *    与 `stubPayloadMessage` 同一手法：描述与错误文案共用**同一份字面量**，
 *    两处措辞永不漂移。
 *
 * ## 口径是被刻意收窄的
 *
 * 判定只用「整篇都是占位词」这一把尺子（`text-guard.ts` 的 `placeholderParamReason`），
 * 且额外要求「必须真剥掉过占位词 + 剥完只剩数字」。理由：入参是**标识符**，
 * 合法值可以极短（节点 id `p1`、语言代码 `zh`），拿长度当判据会误伤一大片；
 * 宁可漏判（回到引入本守卫之前的旧行为），不可误判（拦住合法调用）。
 */

import { placeholderParamReason } from './text-guard.js'
import { throwError } from './error-system.js'

// ⚠️ 这里**不能** `import './errors/catalog.js'`。
//
// 方向必须是单向的：`errors/catalog.ts` → 本模块（它要用 `PLACEHOLDER_PARAM_RULE`
// 拼 `CS-PARAM-002` 的文案）。若本模块也去 import catalog 就成了环 —— 而 ESM 的环
// 在这里会**真的炸**：先加载 param-guard 时，它的 import 语句先求值 ⇒ catalog 先跑
// ⇒ catalog 读参数 guard 里尚未初始化的 `const PLACEHOLDER_PARAM_RULE` ⇒ 模块求值期
// 直接 ReferenceError（不是运行到那行才报，是 import 阶段就挂）。
//
// 注册由既有的入口负责：`index.ts` / `tool-error-boundary.ts` / `host-tools.ts`
// 都 import 了 catalog；本模块的 `throwError('CS-PARAM-002')` 只在工具执行期发生，
// 那时注册早已完成。

/**
 * 参数分类。决定这个入参要不要过占位守卫、用哪把尺子。
 *
 * - `handle`：**素材句柄 / 画布节点引用** —— 占位串的高发地，也是本守卫的主要目标。
 * - `prose`：**模型自撰的自由文本**（提示词 / 剧本表 / 歌词…）。同一个坏习惯在这里
 *   表现为「先写个词占位」，所以一并守；尺子与 handle 相同（标识符形态下更严的那把）。
 * - `exempt`：豁免。**每一个都必须在 `EXEMPT_PARAMS` 里写明原因**。
 */
export type ParamClass = 'handle' | 'prose' | 'exempt'

/**
 * 需要守卫的**句柄类**入参（素材地址 / 后端文件名 / 画布节点 id）。
 *
 * 收录判据：这个值的合法取值来自「别处产出的真实对象」，而不是模型自己编的文本。
 */
const HANDLE_PARAMS: readonly string[] = [
  'filenameTail',
  // 素材句柄与地址（跨进程/跨服务引用，实测占位串的第一高发地）
  'filename',
  'filenames',
  'imageUrl',
  'videoUrl',
  'video',
  'referenceFilename',
  'audioRefs',
  'videoRefs',
  'sourceUrls',
  // 素材引用（cut_audio：本地资产文件名 / 画布节点引用，同样是「来自别处的真实对象」）
  'audio',
  // CV-271：tts_voiceover 的参考音频（音色克隆源，upload_image 句柄 / @ref 引用）
  'refaudio',
  // 画布节点引用（做成片合成 / 版本取代时用）
  'clipIds',
  'bgmNodeId',
  // S2b（2026-10-28）：compose_video 的多句旁白节点 id —— 与 bgmNodeId 同类（画布
  // 节点句柄，合法值只能来自 tts_voiceover 产物节点）。
  'voiceOverNodeIds',
  // S5：卡点吸附的音频节点（节拍数据来源，句柄类同 bgmNodeId）。
  'audioNodeId',
  'scriptId',
  'replaces',
  'sourceNodeIds',
  // 复刻提效批三：write_note 的血缘来源（画布节点 id 数组，同上）。
  'sourceIds',
  'shotRefs',
  // REQ-022（创意先行）：生成图回写故事板的语义引用（shot 语义 id / look）
  'storyboardRef',
  // P1-2（2026-10-26）：add_to_library 的源画布节点 —— 与 clipIds / bgmNodeId 同类，
  // 合法值只能来自画布上真实存在的节点（模型爱写 `node_1` 这类占位）。
  'nodeId',
  // 复刻提效批二：image_crop 的源图（项目内绝对路径 / 画布资产 URL —— 同样只能来自
  // 「别处产出的真实对象」，模型会写 `/path/to/sheet.png` 这类占位路径）。
  'source',
  // 复刻提效批二：write_note 的锚点节点（便签落在哪个节点右侧，只能填真实节点 id）。
  'anchorNodeId',
  // 1（CV-463）：模板 id（`family/id`）—— 合法值只能来自 `list_templates` 的输出，
  // 模型会写 `science/basic` / `template1` 这类想当然的串（实测最常写的是「听起来
  // 应该存在」的体裁名）。由 loadTemplateBundle 找不到时列出可用 id，文案可执行。
  'templateId',
  // CV-539：脚本镜模板名（`ev-<slug>`）—— 合法值只能来自
  // `code-video-3d-templates/catalog.json`（`list-web-templates.mjs --kind 3d` 的输出），
  // 与 templateId 同属「只能来自别处真实目录」的句柄（模型爱猜 `ev-xxx` 名字）。
  'template',
  // A1（2026-11-11）：模板配乐位 —— 合法值只能来自音乐生成工具的产物 URL，与
  // imageUrl / videoUrl 同属「素材地址」（模型会写 `bgm.mp3` / `待生成` 这类占位）。
  'bgmUrl',
  // R11-B3（2026-11-16）：patch_spec_section 的画布节点句柄 —— 与 nodeId 同类：
  // 合法值只能来自画布上真实存在的分镜卡（模型会写 `shot-1` / `card_2`）。
  // 填错的代价不是「改错一处」而是「改错一屏」，所以这里按句柄从严。
  'shotNodeId',
  // CV-500/T-25 web-native 四工具：镜 id 只能来自已落盘的 web_write_shot_html
  // 产物，音频路径只能来自 tts_narration / music_generation 产物 —— 与 nodeId /
  // bgmUrl 同属「别处产出的真实对象」，模型爱写 `shot-1` / `待生成` 这类占位。
  'shotId',
  'shotIds',
  'narrationPath',
  'bgmPath',
  // 2026-12-16（R3/R4）：web_attach_shot_asset 的同源资产 URL（合法值只能来自项目托管资产）。
  'assetUrl',
]

/**
 * 需要守卫的**自由文本**入参。
 *
 * 这些是模型自己撰写的正文，合法取值必然很长且形态自由 ⇒ 「整篇只是占位词」这一刀
 * 砍下去不会误伤（真实提示词不可能压缩成 `placeholder`）。
 */
const PROSE_PARAMS: readonly string[] = [
  // CV-493 批 2 list_cards：叙事短语（模型自撰），命中意图映射表即合成受控标签。
  'keyword',
  'prompt',
  'storyboard',
  'lyrics',
  'lockedPrompt',
  'expect',
  'systemPrompt',
  'negativePrompt',
  'text',
  // CV-271：tts_voiceover 的声音设计指令（模型自撰的自然语言：语言/性别/年龄/语气/情感/语速/方言）
  'instructPrompt',
  // P1-2（2026-10-26）：add_to_library 的资产描述（模型自撰，进详情页给人看）。
  'description',
  // 4.2（2026-11-04）：import_csv 的 CSV 全文（用户数据经模型转贴；占位守卫照 prose 口径，
  // 整篇占位词才拦 —— 纯数字/混合 CSV 不会误伤）。
  'content',
  // 3.1（2026-11-04）：series_manage / episode_brief 的前情提要（agent 撰写散文，方案 §二口径）。
  'recap',
  'name',
  'summary',
  'question',
  // 一次性意图卡：模型自撰的字段 JSON 正文（execute 内解析并逐字段校验）。
  'fields',
  // REQ-022：片名（模型自撰的短文本，同样会整串塞占位词）
  'title',
  // CV-445（S3）：plan_generation_units 的全片统一风格句（模型自撰，逐单元拼进提示词）。
  'styleLine',
  // CV-445（S4）：make_compare 的对比片左右标签（模型自撰短文本，烧录进画面）。
  'leftLabel',
  'rightLabel',
  // CV-500：镜页 HTML 全文与成片文件名，都是模型自撰文本。
  'html',
  'outputName',
  // 2026-12-19：extend_stage_budget 的用户原话引用（模型转抄的短句；是否确为用户原话由
  // stage-budget.ts 对照最近真人消息核对，占位守卫只做「整串占位词」这一刀）。
  'userQuote',
]

/**
 * 豁免参数（按名登记 + **原因**）。未登记的参数名会被守卫测试判红。
 *
 * 「豁免」不等于「不重要」—— 每一类都写明为什么本守卫管不了它，而不是笼统略过。
 */
const EXEMPT_PARAMS: Readonly<Record<string, string>> = {
  // —— CV-500 web-native 四工具 ——
  dataJson: '对象容器（data-bind 变量表，接受其 JSON 字符串形态由 execute 归一）；键值类型由 data-contract.ts 校验',
  narrations: '对象数组（逐镜旁白的 path + shotId），path 存在性与 shotId 归属由 execute 校验',
  shotSeconds: '数值（镜时长），越界由 execute 校验',
  segmentIndex: 'CV-510 数值（一镜多段的段号，0 起），段序连续性由 applyStoryboardPatch 校验（index 不连续整段丢弃）',
  baseRevision: 'CV-516 数值（故事板乐观写回基准），execute 与磁盘 revision 比对，不一致整笔拒绝',
  withCover: '布尔（是否出首帧 PNG 做空白自检，不落画布节点），schema 校验',
  withSnapshot: '布尔（是否出抽帧评审拼版图），schema 校验',
  force: '布尔（源码未变时强制重渲），schema 校验',
  videoMode: '枚举（copy / poster / frames，2026-12-16 R4 镜页素材搬运），execute 白名单校验',
  atSec: '数值（视频抽帧时刻秒，R4），execute 钳到 [0, duration)',
  frameFps: '数值（帧序列采样帧率，R4），execute 取正数缺省 12',
  maxFrames: '数值（帧序列最多帧数，R4），execute 缺省 300、超限拒收',
  maxPages: '数值（站点静态探测的同源导航页数上限 1–3），probeSite 钳制并逐跳过 SSRF 护栏',
  maxAssets: '数值（站点静态探测的图片+视频直链总数上限），extractSiteResources 按高置信度截断',
  atFrame: '数值（预览起始帧），execute 钳到非负整数',
  bgmVolume: '数值（BGM 混音音量 0-1），越界由 mux 侧钳制',
  // —— S5（2026-10-28）：节拍分析 / 抽卡 ——
  variants: '数值（抽卡份数 2-3，D-06 仅显式请求），越界由 execute 钳制',
  // —— 4.2（2026-11-04）：import_csv ——（limit 复用上方「返回条数上限」既有豁免，同语义）
  // —— 3.1（2026-11-04）：短剧 episodic ——（action 复用上方既有枚举豁免，同语义）
  seriesId: '本仓 series.json 记录 id（不存在即 CS-USER-ERR），无占位形态',
  episodeNo: '数值（集号 1-999），越界由 execute 拒收',
  previousCount: '数值（前情携带集数 0-5），越界由 execute 钳制',
  toleranceBeats: '数值（卡点吸附容差，拍），缺省 0.5，越界无破坏性',
  lyricsLines: '歌词行数组（模型自撰歌词正文，与 lyrics 同属散文——逐行给出时进启发式对齐）',
  cues: '字幕行数组（{start,end,en?,zh?} 结构化对象，非字符串——时间与空文本由 buildAss 校验，占位串尺子不适用）',
  subtitles: '字幕行数组（与 cues 同格式：{start,end,zh?,en?,text?} 结构化对象，非字符串）——由 parseSubtitleCuesParam + buildAss 校验，占位串尺子不适用',
  // —— 枚举：取值由 schema 校验，不存在「占位串」这个形态 ——
  aspectRatio: '枚举（16:9 / 9:16 / 1:1），取值不合规由 schema 拒收',
  resolution: '枚举（档位表派生），取值不合规由 schema 拒收',
  model: '枚举（h3 / seedance2）',
  provider: '枚举（drama / fal）',
  shotTransition: '枚举（chain / cut / bridge）',
  // irMode 已随 CV-264 从工具入参移除（模式推断唯一事实源在 capabilityOf），分类表同步清账。
  mode: '枚举（shot-breakdown / free）',
  // —— CV-362 inspect_image ——
  filePath: '绝对路径（PNG 文件），存在性/尺寸由 statSync 校验，无文本占位形态',
  threshold: '数值（亮度阈值 0-255），越界由 execute 钳制',
  topN: '数值（主色数量 1-16），越界由 execute 钳制',
  // REQ-035（F-06）：grid 模式的行列数与 bbox 的扫描区。都不指向别处产出的对象。
  cols: '数值（亮度网格列数 4-96），越界由 execute 钳制',
  rows: '数值（行数）：inspect_image 亮度网格 4-96 由 execute 钳制；evidence_grid 网格行数 1-12 由 clampInt 钳制',
  region: '数值矩形（画布百分比中心语义），越界由 execute clamp 到图内',
  // 2026-10-25：sample 模式的逐点取色坐标串（"30,40;50,60"）。越界点由 execute 夹回并标记。
  points: '百分比坐标串（"x,y;x,y"，x/y 中心语义），非法项跳过、越界由 execute 夹回并标记',
  // 2026-10-25：layout_table（项目级布局坐标表，工作台不参与渲染）。
  // `name` 已在「散文串」表里（同名参数跨工具共用一条分类），这里不重复登记，否则三表打架。
  action: '枚举（按工具定义取值域，schema 校验）：layout_table = read / write / clear；teardown_store = save / load / list',
  rect: '数值矩形（画布百分比中心语义），w/h ≤ 0 或越出画布由 normalizeLayoutTable 拒收',
  // 复刻提效批二：image_crop 的网格定位（rows/cols/row/col 全数值，非文本，不存在
  // 占位串形态；越界由 gridToRect 显式拒收并给范围）。
  grid: '数值网格（rows/cols/row/col，从 1 起），非法/越界由 gridToRect 显式拒收',
  note: '自由文本备注（说明这块是什么 / 量自哪张图），不指向别处产出的对象',
  // 2026-10-25：scaffold_manifest 的视觉主题（展开成颜色值，manifest 不存 themeId）。
  theme: '枚举（cold-tech / ink-press / warm-ember / neon-data），未知值回落缺省并在返回文本里明示',
  // 2026-10-25：片型配方（段序列 + 时间轴 + 素材需求）。enum 随 CV-496 收口补 promo
  // （此前漏登记 product-promo-60s，登记面与真实 enum 漂移）。
  recipe: '枚举（explainer-cards / product-walkthrough / story-arc / product-promo-60s / demo-explainer），未知值由 execute 显式拒收',
  // —— CV-361 render_composition ——
  manifestPath: '绝对路径（manifest JSON 文件），内容由 JSON.parse + validateManifest + 尾部完整性校验拒收，比通用占位尺子更准',
  // —— B3 verify_teardown（拆解回核）——
  videoPath: '绝对路径（参考视频文件），存在性/可读性由 ffmpeg 抽帧实测，无文本占位形态（与 filePath 同判）',
  segments: '结构化拆解段数组（{label,startSec,endSec}），逐项类型由 execute 校验、起止合法性由 verifyTeardown 拒收',
  tolerance: '数值（边界匹配窗口秒，>0），非法取值回落缺省 1.0',
  // —— REQ-036 C2 evidence_grid（证据网格）——
  passes: '结构化采样计划数组（{start,end,interval}，秒），逐项形状由 passCellTimes 显式拒收（start<end、interval>0）',
  columns: '数值（网格列数），越界由 clampInt 钳制（1–12）',
  cellPx: '数值（单格边长 px），越界由 clampInt 钳制（120–960）',
  transcriptPath: '绝对路径（ASR 词级转写 JSON），内容由 parseTranscript 形状校验拒收（segments/words 缺项即报错），无文本占位形态',
  markCuts: '布尔开关（切点红框标记，缺省 true）',
  // —— REQ-036 C1 download_video（视频下载）——
  url: '视频页链接（http/https），协议与站点白名单由 classifyVideoUrl 显式拒收（可读文案）；下载失败有分类错误文案',
  expectedDurationSec: '数值（期望时长秒，可选），用于下载后产物校验（容差 max(2s, 20%)），非法值忽略',
  // —— 复刻提效批四：render_composition 的拆解双闸入参 ——
  timingSegments: '结构化拆解段数组（{label,startSec,endSec,elements?}），形状由 parseTimingSegments 显式拒收（startSec<endSec 逐段校验），elements 非法项过滤',
  // —— 布尔 / 数值：不存在文本占位形态 ——
  includeRetired: '布尔开关',
  instrumental: '布尔开关（music_generation 纯器乐开关；true 时请求体 lyrics 统一空串，后端走纯器乐链路保证无 Vocal）',
  generateAudio: '布尔开关',
  colorGrade: '布尔开关',
  allowFreeText: '布尔开关',
  multiSelect: '布尔开关',
  // 2026-10-22：write_storyboard 的收尾笔信号（true ⇒ 本次写完后本回合可交还用户审阅）。
  awaitingLanding: '布尔开关（收尾笔信号：写完后 Host 才会 concludeTurn）',
  // REQ-034（O-11）：该镜是否呈现面部。false ⇒ 质检跳过外貌核对（手部微距不再被判「未呈现面部」）。
  facesVisible: '布尔开关（false ⇒ 质检跳过外貌核对）',
  duration: '数值（秒），非法取值由 clampDuration 钳制',
  start: '数值（秒，cut_audio 裁切起点）——数值无文本占位形态，越界由 cutAudioSegment 校验并给出可用区间',
  end: '数值（秒，cut_audio 裁切终点）——同 start；超源长自动截到末尾并在 warnings 说明',
  filmDuration: '数值（秒）',
  durationMargin: '数值（倍率）',
  budget: '数值（重跑预算）',
  // REQ-034（O-09）：tts_voiceover 的本地后处理参数 —— 后端没有这两个字段，
  // 由宿主用 ffmpeg 确定性实现（atempo 变速不变调 / asetrate 变调不变速）。
  speed: '数值（语速倍率，0.5–2），越界由 clampSpeechOptions 夹取并回 warning',
  pitchSemitones: '数值（音高，±12 半音），越界由 clampSpeechOptions 夹取并回 warning',
  // 2026-12-05：list_voice_templates 的筛选条件 —— 受控枚举短值，只用于过滤清单，
  // 不指向别处产物；非法值由 filterVoiceTemplates 当作「不过滤」，不存在占位回填场景。
  lang: '受控枚举短值（zh / en / ja…），只作音色模板清单过滤，不指向产物；非法值当不过滤',
  gender: '受控枚举短值（female / male / 女 / 男），只作音色模板过滤，不指向产物',
  age: '受控枚举短值（child / teen / young / mid / senior / elder 或中文），只作模板过滤，不指向产物',
  // —— 短代码值：整篇级尺子在这里要么无效、要么会误伤合法短值 ——
  // —— 已有专用守卫，中央守卫再接一手会**把更具体的文案挤掉** ——
  script: '已由 write_script 内部的 CV-217 专用守卫处理（那里的文案逐项列出必须覆盖的构成，比通用文案有用）',
  // —— 用户可见的选题标签：「待定 / 暂无」是**合法语义**（「暂不确定」），拦它会把正常点选题拒掉 ——
  options: '用户可见的候选项标签，「待定 / 暂无」在此是合法语义（如「暂不确定」），不能按占位处理',
  // —— REQ-022（CV-293）write_storyboard：**分节 JSON 字符串**容器 ——
  // 它们不是模型自撰的散文，而是结构化 JSON：占位形态（`{}` / 缺键 / 空数组）由该工具
  // 内的 JSON.parse + `validateForSeed` 逐项拒收，比「整篇只是占位词」这把通用尺子更准；
  // 用通用尺子反而会漏（`{}` 不含任何占位词却同样是无效载荷）。
  meta: '结构化 JSON 字符串（题材 / 目标时长 / 画幅），占位形态由 JSON.parse + validateForSeed 拒收',
  creative: '结构化 JSON 字符串（创意理解），占位形态由 JSON.parse + validateForSeed 拒收',
  visual: '结构化 JSON 字符串（5 项 tokens），占位形态同上',
  narration: '结构化 JSON 字符串（逐句旁白），占位形态同上',
  characters: '结构化 JSON 字符串（角色数组，profile 人读 / gen 机读）',
  sound: '结构化 JSON 字符串（BGM 参数 + 音效点），占位形态同上',
  facts: '结构化 JSON 字符串（事实锚点，每条带来源 URL）',
  assets: '结构化 JSON 字符串（素材清单，只存引用）',
  patch: '结构化补丁（同名跨工具共用一条分类）：write_storyboard = JSON 字符串（shotId + 白名单字段），由 applyStoryboardPatch 逐字段拒收；'
    + 'web_write_shot_html = 数组 [{find, replace, all?}]（镜页局部补丁），形状与命中次数由 applyHtmlPatch 逐条校验（未命中 / 多处命中整批拒收，文件不动）',
  constraints: '结构化 JSON 字符串（硬约束数组，落地后逐次注入）',
  // —— REQ-034（CV-327）render_composition ——
  manifest: '结构化 JSON 字符串（CompositionManifest：meta + tracks），占位形态（`{}` / 缺键）由 JSON.parse + validateManifest 逐项拒收，比「整篇只是占位词」这把通用尺子更准',
  // 三期 W5-2：渲染质量档（draft / standard / high）。枚举值不合规由 schema 拒收，
  // 且它不指向任何「别处产出的真实对象」，没有占位形态可言。
  quality: '枚举（draft / standard / high），取值不合规由 schema 拒收',
  projectId: '项目 id（宿主下发的短标识）—— 非法 / 不存在的项目由 resolveProjectId 拒收，不是素材句柄，不存在「来自别处产出的真实对象」的占位形态',
  // REQ-035（B2-3）：scaffold_manifest 的骨架参数 —— 都是宿主自己算的常量，不指向别处产物。
  durationSeconds: '数值（秒），越界由 execute 钳制（0 < x ≤ 1800）',
  fps: '枚举数值（24/25/30/60），非法值回落 30',
  aspect: '枚举字符串（16:9 / 9:16 / 1:1），非法值回落 16:9',
  // REQ-035（F-05）：探针渲染开关 —— 不落画布节点 / 不抽帧 / 跳过体检。
  probe: '布尔开关（探针渲染：不落画布节点、不抽帧、跳过编排体检）',
  // 复刻提效批（V1）：spot-check 目标帧 —— 纯数字数组（绝对帧号），没有文本占位形态；
  // 非法数组在 execute 里显式拒收，帧号由 normalizeSpotFrames 钳制 / 去重 / 上限 8。
  spotFrames: '数值数组（绝对帧号，1–8 个），非法数组由 execute 拒收、帧号由 normalizeSpotFrames 钳到片长内',
  // —— P1-1（2026-10-26）tts_narration ——
  // 这是**对象数组**容器，不是字符串：通用尺子（「整篇只是占位词」）对 `[{...}]` 无从下手。
  // 真正的拦截点前移到 `narration.ts` 的 `requireText`：逐段拒收空串与占位串（
  // 「空台词会被合成成静音还烧一次额度」是这里唯一的实质风险）。
  lines: '对象数组（每段 text / gapSeconds / instructPrompt），逐段的文本由 narration.ts 的 requireText 逐条拒收空串与占位串',
  // 同样是对象容器：内部只有 instructPrompt（散文，已单独归类）与 refaudio（句柄，
  // 由 resolveRefValue 解析失败即报错并用真实错误文案指路）。容器本身没有占位形态。
  voice: '对象容器（instructPrompt / refaudio），内部 refaudio 由 resolveRefValue 解析失败即报错',
  startFrame: '数值（帧号，≥0），非法值由 planVoiceTimeline 夹到 0',
  gapSeconds: '数值（秒，负数 = 有意重叠），非法值按缺省间隔处理',
  // 2026-12-26（W0 强化）：试音开关（布尔），非文本入参、无占位形态；true 时只合成 1 句、不写回镜长。
  audition: '布尔开关（试音模式：只合成 1 句代表台词，不绑镜 / 不回写镜长 / 不改 §03），非文本入参无占位形态',
  // —— P1-2（2026-10-26）资产库工具 ——
  category: '枚举（character  / scene / prop / group / voice / logo / brand / product），取值不合规由 isLibCategory 拒收',
  q: '搜索关键词 —— 合法值可以是任意短串甚至单字（「雨」），整篇级尺子会大面积误伤；填错只是 0 命中，不会作为脏数据贯穿到下游',
  limit: '数值（返回条数上限），越界由 execute 钳制',
  tags: '短词数组（标签）—— 合法值天然就是一个词，整篇级尺子会误伤；错标签只影响检索',
  aliases: '短词数组（别名/别称）—— 同 tags：合法值就是短词，错值只影响检索，不贯穿下游',
  // —— CV-394（REQ-036 复刻复盘批）image_matting ——
  key: '枚举字符串（white/black/green/magenta/#RRGGBB），非法值由 normalizeKeyColor 拒收；不指向别处产物，无占位形态',
  similarity: '数值（抠取宽度 0–1），越界由 clampUnit 钳制',
  blend: '数值（边缘羽化 0–1），越界由 clampUnit 钳制',
  // —— CV-445（S3）plan_generation_units ——
  shots: '对象数组（拆解表逐镜：index/startSec/endSec/productionMethod/description），逐项字段由 execute 显式拒收（startSec<endSec、productionMethod 非空），容器本身无占位形态',
  referenceAssets: '对象数组（{kind 枚举 image/video/audio, what 说明}），非法项由 execute 过滤，不指向别处产出的对象 id',
  maxUnitSec: '数值（秒，>0 才采纳），非法/越界回落出厂缺省 15（对齐 maxVideoSeconds）',
  minUnitSec: '数值（秒，>0 才采纳），非法/越界回落出厂缺省 4',
  preferSec: '数值（秒，>0 才采纳），非法/越界回落出厂缺省 8',
  sameSceneDistance: '数值（HSV 距离，>0 才采纳），非法/越界回落出厂缺省 0.5',
  // —— CV-445（S4）make_compare ——
  originalPath: '绝对路径（原片），execute 校验 startsWith(sep) 且由 ffmpeg 实测，无文本占位形态（与 videoPath 同判）',
  remakePath: '绝对路径（复刻片），同 originalPath',
  outPath: '可选绝对路径（对比片产物），非法值由 defaultCompareOutPath 回落复刻片同目录缺省',
  // —— 骨架优先出片 P1-3（2026-11-05）scaffold_manifest({ writeTo }) ——
  // 这是**写入目标**，不是读取句柄：它不指向「别处已产出的真实对象」，所以没有
  // 「placeholder2 顶上去、下游解析失败」那种贯穿形态（换成本守卫最怕的坏习惯也不成立）。
  // 真风险是路径逃逸 / 写坏项目目录，由 `manifest-file.ts` 的包含校验拒收
  // （`..` 逃逸、同前缀兄弟目录、指向目录本身一律 CS-USER-ERR）。
  writeTo: '写入路径（相对项目根或绝对路径），不是读取句柄；合法性由 manifest-file.ts 的目录包含校验拒收',
  // —— R7（REQ-038 · RQ-27）scaffold_manifest({ specPath }) ——
  // 与 manifestPath 同判：绝对路径指向**磁盘上已存在的 spec JSON**，内容由
  // `validateContentSpec` 逐字段拒收（必填 / 取值域 / 卡可解析性）。通用占位尺子在这里
  // 反而误伤 —— `build/spec.json` 是真实存在的相对路径写法，该由「必须绝对路径」拒收。
  specPath: '绝对路径（spec JSON 文件），execute 校验 startsWith(sep) 且由 validateContentSpec 拒收，比通用占位尺子更准',
  // —— 批次 1（2026-11-10）attach_canvas_asset：本地现成产物登记 ——
  // `path` 与 videoPath / filePath 同判：它指向**磁盘上已经存在的文件**，合法性靠
  // 三重实测（stat 存在性 + 非空 + 体积上限、魔数复核内容、扩展名分类），
  // 通用占位尺子在这里只会误伤（绝对路径天然长且含符号，`/path/to/x.mp4` 反而是
  // 本工具要拒收的具体形态，由 `isAbsolute` + stat ENOENT 给更准的文案）。
  path: '绝对路径（本地现成图片 / 视频 / 音频文件），execute 拒收 http(s) 与相对路径，存在性 / 非空 / 体积上限 / 魔数由 stat + classifyFile + sniffMediaKind 逐项实测，无文本占位形态（与 videoPath 同判）',
  // `kind` 是枚举，且必须与扩展名互相印证（不一致即拒收）—— 不存在「先写个占位词」的形态。
  kind: '枚举（image / video / audio），与文件扩展名不一致即拒收，其余取值由 resolveKind 显式拒收',
  // 画布像素尺寸：只作为「模型刚探测过、省一次 ffmpeg」的旁证，非法值当没给（回落实测）。
  width: '数值（画布像素宽），非法 / 非正数视为「没给」，回落 probeMediaInfo 实测或出厂默认节点尺寸',
  height: '数值（画布像素高），同 width',
  asReference: '布尔开关（是否同时进参考素材池，缺省 false ⇒ 产物节点不进引用链）',
  // —— 1（CV-463）模板库：list_templates + scaffold_manifest({ templateId, slots }) ——
  // `templateId` 是**句柄类**（合法值只能来自 list_templates 的输出，模型爱写
  // `science/basic` 这类想当然的 id）⇒ 已收进 HANDLE_PARAMS，不在这里。
  // 其余四个都是容器 / 数值 / 布尔，通用尺子（「整篇只是占位词」）对它们无从下手，
  // 而它们的真风险（字数超限、类型不符、模板不认识这个槽）由 slot-contract 逐条拒收，
  // 文案比通用占位文案有用得多。
  slots: '对象容器（slotId → 值），逐值由 slot-contract 的 validateSlotValues 拒收（类型 / 总字数 / 行数 / 单行字数），容器本身无占位形态',
  dryRun: '布尔开关（只看槽位合同不编译）',
  family: '过滤词（science / product / report 等体裁名），查不到即返回「没有该体裁」清单，无破坏性',
  requirements: '对象容器（contentChars / itemCount / assetCount / stageSeconds / totalSeconds 数值 + energy 受控枚举 —— CV-496 list_recipes 判据 4 新增），逐字段由 readRequirement/readRecipeRequirement 收口，非法值当没给',
  minInfoRatio: '数值（信息充足度阈值 0–1），≤0 或非有限值视为「用缺省 0.35」',
  // —— R11-B3（2026-11-16）patch_spec_section ——
  // `segmentId` 是 spec 内部的段 id（`s1` / `open`）：合法值天然极短，通用尺子
  // （「整篇只是占位词」）会误伤 `s1`；它也不是「别处产出的对象」（spec 就在手边的
  // 文件里），所以不进 HANDLE_PARAMS。填错由 applySpecPatch 拒收并列出真实 id。
  segmentId: '枚举（spec.sections[].id），不存在即由 applySpecPatch 拒收并列出当前全部段 id',
  // 文案类三个：内容本身就是任意散文，占位词与真文案无法区分（用户也可能真想写
  // 一句「占位」）。它们的真风险是「units 型屏改错字段」这类**结构**问题，
  // 由 applySpecPatch 按形态拒收（比通用占位尺子精确得多）。
  copy: '自由文本（屏上文案）：内容即散文，占位词与真文案不可区分；结构风险由 applySpecPatch 按屏形态拒收',
  label: '自由文本（眉标标签）：同 copy，短标签本来就可能是一个词',
  unitCopy: '自由文本（单元文案）：同 copy',
  unitIndex: '数值（单元下标，0 基整数），越界由 applySpecPatch 点名现有单元数',
  unitCard: '枚举（卡编号如 A4 / B1），未注册由 validateContentSpec 警告并走占位回落，无脏数据贯穿',
  dataSource: '自由文本（数据集名 + 可复核 URL / observed / inline）：内容即来源描述，占位词与真来源不可区分；填错只影响告警质量，不进画面',
  // —— REQ-041 F6（2026-11-26）patch_segment_tracks ——
  // `ref` 是段指针（`spec:s2`）：合法值天然极短（通用尺子会误伤 `s2`），且它指向的是
  // **spec 文件里的屏**而不是别处产出的对象 id；填错由 validateOverrideTracks 列出
  // 当前全部段 ref 并拒收（比占位尺子精确）。
  ref: '段指针 `spec:<段id>`（也接受裸段 id），不存在即由 validateOverrideTracks 列出当前段表并拒收',
  // 手工轨数组是**结构化容器**：占位形态（`[{}]` / 缺字段）由 validateOverrideTracks
  // 逐条拒收（时间窗越段 / id 撞既有轨 / 类型未知），容器本身没有「整篇只是占位词」的形态。
  tracks: '对象数组（manifest 轨形状，≤8 条），逐条由 validateOverrideTracks 拒收（时间窗 / id / 类型），容器本身无占位形态',
  // 要删掉的手工轨 id：合法值就是那几条轨自己的 id（`hi-orbit-1`），错值只会「没删到」
  // 并被 execute 显式报出「这一段没有这些手工轨」，不会贯穿到下游。
  ids: '短 id 数组（手工轨 id），未命中即由 execute 报出该段现有 id 列表',
  // —— 配方正确用法 D1（2026-11-26）scaffold_manifest / list_recipes ——
  // `assetSlots` 是**嵌套对象容器**（段 id → 槽名 → 同源 URL）：容器本身没有「整篇只是
  // 占位词」的形态，URL 值的真风险（拿不到图）由卡生成器降级版式兜住，不进脏数据。
  // CV-496：schema 放行「对象 JSON 字符串」（真机 5 连败的形态），execute 归一 ——
  // 字符串里的真占位词不在本守卫射程，由 JSON.parse + 卡生成器降级兜住。
  assetSlots: '嵌套对象容器（段id → 槽名 → 素材 URL，接受其 JSON 字符串形态由 execute 归一），容器无占位形态；URL 拿不到图时卡生成器落降级版式，不会贯穿到渲染报错',
  // `accentColor` 是 CSS 颜色串：非法值由渲染侧按缺省色回落，占位词（`placeholder`）
  // 不是合法 CSS 色 ⇒ 天然不生效，没有「伪装成合法取值」的脏数据路径。
  accentColor: 'CSS 颜色串（如 #4f9cf9），非法值按缺省强调色回落，占位词不是合法色值、直接不生效',
  // `demoNeeds` 是演示需求词数组（`orbit` / `轨道`）：查不到映射的词直接忽略，
  // 填错只会「没指名缺哪张卡」，由 gateRecipe 的表达力判据照常给出结论，无脏数据贯穿。
  demoNeeds: '短词数组（演示需求同义词，如 orbit / 轨道），未命中映射即忽略；判据结论由 gateRecipe 正常给出',
  // —— 卡片体系批 2（CV-493）list_cards 五判据入参 ——
  // `themeTags` 越受控词表直接被过滤（execute 内按 CARD_TAG_VOCAB 白名单收敛），
  // 脏词不会进判据也不会贯穿下游；`energy` 非法档按「未给」处理（clampEnergyIndex 回落）；
  // `durationSeconds` 已在上方登记（数值秒口径）；`availableSlots` / `usedCards` 是卡号/
  // 槽名数组，未命中 = 视为没有该槽 / 无互斥，判据照常给出结论。
  themeTags: '受控标签数组（CARD_TAG_VOCAB 23 词），越词表词条被 execute 白名单过滤，无脏数据贯穿',
  energy: '叙事能量枚举（低/中低/中/中高/高），非法值按未给处理（判据 3 显式标「不判」）',
  availableSlots: '素材槽名数组，未命中 = 视为没有该槽（判据 1 给降级注或 ❌），无贯穿',
  usedCards: '卡号数组（滚动互斥集合），未命中 = 无互斥记录（判据 5 照常 ✅），无贯穿',
  // —— CV-500 收尾（2026-12-03）web_render_shot 分片并行入参 ——
  // `shards` 是并发片数（整数）：非法值由 parseShardCount 直接拒收（CS-WEB-004），
  // 缺省按 1（不分片）—— **没有「伪装成合法值」的路径**，所以不适用占位尺子。
  // 拼接结果另有帧数自检（拼接帧数 ≠ 计划帧数即判失败），脏值不会贯穿到成片。
  shards: '整数片数（1–16），非法值由 parseShardCount 抛 CS-WEB-004 拒收，缺省 1（不分片）；拼接后另有帧数自检',
  // —— CV-500 · B1-1（2026-12-04）intent card 的路线声明 ——
  // `route` 是三条路线之一的**枚举**（web-native / remotion / mixed，中文同义词由
  // parseRenderRoute 归一）。非枚举值不猜、按「未声明」处理（路线的缺席是合法状态：
  // 意图卡可以不声明路线），所以不存在「占位串伪装成合法路线」这条脏数据路径。
  route: '枚举（web-native / remotion / mixed / canvas 及中文同义词），非法值按未声明处理（parseRenderRoute 不猜），路线缺席是合法状态',
  // —— 2026-12-22 intent card 的体裁声明 ——
  // `genre` 是八个股举值之一（product / brand / social / explainer / dataviz / drama / style / none），
  // 中文同义词由 normalizeGenre 归一；认不出按「未声明」处理（不猜），不会贯穿到需要受控文本的下游。
  genre: '枚举（product / brand / social / explainer / dataviz / drama / style / none 及中文同义词），非法值按未声明处理（normalizeGenre 不猜），体裁缺席是合法状态',
  // —— CV-500 · B2-2（2026-12-04）旁白合成前时长上限 ——
  // `maxSeconds` 是数值（秒），越界由 resolveDeliveryTargetDuration + 合成前预检拒收；
  // 它的作用是「超了就不合成、不花额度」，本身就是一道更严的数值闸。
  maxSeconds: '数值（本段旁白时长上限，秒），非法/非正值按未给处理，越界由合成前预检抛 CS-USER-ERR 拒收（零额度消耗）',
}

/** 参数 → 分类（未登记返回 `undefined`，由守卫测试判红）。 */
export function paramClassOf(name: string): ParamClass | undefined {
  if (HANDLE_PARAMS.includes(name)) return 'handle'
  if (PROSE_PARAMS.includes(name)) return 'prose'
  if (Object.prototype.hasOwnProperty.call(EXEMPT_PARAMS, name)) return 'exempt'
  return undefined
}

/** 全部已分类的参数名（守卫测试用它做双向对账）。 */
export function classifiedParamNames(): { handle: string[]; prose: string[]; exempt: string[] } {
  return {
    handle: [...HANDLE_PARAMS],
    prose: [...PROSE_PARAMS],
    exempt: Object.keys(EXEMPT_PARAMS),
  }
}

/** 某个豁免参数的原因（守卫测试在失败信息里直接展示，省得再翻源码）。 */
export function exemptReasonOf(name: string): string | undefined {
  return EXEMPT_PARAMS[name]
}

/**
 * 模型可见的纪律句 —— **唯一源**：既挂进工具 description（事前），也拼进被拒收时的
 * 错误文案（事后）。两处必须说同一件事，否则模型会从描述里学到一套、被错误文案教
 * 另一套（与 `STUB_PAYLOAD_RULE` 同一理由）。
 *
 * ⚠️ 措辞里不要出现完整 URL / 绝对路径 / 三连斜杠：这段字面量会进 `userMessage`
 * 模板，而 `error-system-guards.test.mjs` 断言 `userMessage` 过一遍 `sanitizeForUser`
 * 不发生变化（含地址的文案会被判成「泄漏」）。
 */
export const PLACEHOLDER_PARAM_RULE =
  '⚠️ 素材类入参必须是**真实值**：要么用产出该素材的工具返回的真实内容'
  + '（如 upload_image 的 filename、image_generate 产物的 URL），要么用 @ref[节点标题] 引用画布节点。'
  + '不要填 placeholder、占位、待补充、稍后回填 这类占位串 —— 它们不是「先占个位、回头再替换」的合法写法，'
  + '而是伪装成合法取值的脏数据：本系统会**当场拒收**，整次调用都不会执行。'
  + '素材还没准备好就先别调用本工具。'

/** 单次命中的描述（供错误文案与日志使用）。 */
export interface PlaceholderParamHit {
  /** 命中的顶层参数名。 */
  name: string
  /** 该参数的分类（`handle` / `prose`）。 */
  cls: ParamClass
  /** 在入参里的位置，数组元素带下标（`filenames[0]`）。 */
  where: string
  /** 被拒收的原始取值。 */
  value: string
  /** 中文原因（`text-guard` 给出）。 */
  reason: string
}

/** 只报告**第一个**命中：一条准确的报错比一堵墙有用。 */
function checkValue(name: string, cls: ParamClass, value: unknown): PlaceholderParamHit | null {
  if (typeof value === 'string') {
    const reason = placeholderParamReason(value)
    return reason === null ? null : { name, cls, where: name, value, reason }
  }
  if (!Array.isArray(value)) return null
  for (let index = 0; index < value.length; index += 1) {
    const element: unknown = value[index]
    if (typeof element !== 'string') continue
    const reason = placeholderParamReason(element)
    if (reason !== null) return { name, cls, where: `${name}[${index}]`, value: element, reason }
  }
  return null
}

/**
 * 在入参里找出第一个占位值。**只看顶层键与字符串数组元素**：
 * 工具入参是扁平结构，没有深层嵌套；不递归是为了让「扫了哪些键」与参数分类表一一对应
 * （递归扫描会绕过分类表，等于把守卫变成一把没有边界的全局尺子）。
 *
 * 非字符串、`undefined`、空数组一律放行 —— 缺参与空值由各工具自己的必填校验负责，
 * 不是占位判定的事。
 */
export function findPlaceholderParam(args: unknown): PlaceholderParamHit | null {
  if (typeof args !== 'object' || args === null) return null
  for (const [name, value] of Object.entries(args as Record<string, unknown>)) {
    const cls = paramClassOf(name)
    if (cls === undefined || cls === 'exempt') continue
    const hit = checkValue(name, cls, value)
    if (hit !== null) return hit
  }
  return null
}

/** 回显用截断：占位串通常很短，但模型也可能把一整段正文塞进句柄参数。 */
const MAX_ECHO_CHARS = 60
function clipForEcho(value: string): string {
  const trimmed = value.trim()
  return trimmed.length > MAX_ECHO_CHARS ? `${trimmed.slice(0, MAX_ECHO_CHARS)}…` : trimmed
}

/**
 * CV-496 · 对象容器入参的「字符串化 JSON」自愈（`assetSlots` / `slots`）。
 *
 * 真机验收实证：模型会把对象 stringify 后传入，harness 按 `type:'object'` 的 schema
 * 拒收成无差异的「操作未完成（内部错误）」—— assetSlots 5 连败全葬在这。修法 =
 * schema 用 oneOf 放行字符串进 execute，这里统一归一：合法对象 JSON 串 → 解析用；
 * 不是 → 可读拒收（指名参数 + 正确形态），替代 generic 报错。数组 / 标量同样拒收。
 */
export function normalizeObjectContainerParam(
  name: string,
  value: unknown,
  example = '{ "键": { "槽": "值" } }',
): Record<string, unknown> | undefined {
  if (value === undefined || value === null) return undefined
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (trimmed === '') return undefined
    try {
      const parsed: unknown = JSON.parse(trimmed)
      if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>
      }
    } catch { /* 落到下面的可读拒收 */ }
    throwError('CS-USER-ERR', {
      message: `${name} 收到了一个字符串，但它不是合法的对象 JSON。${name} 要传**对象**`
        + `（形如 ${example}）—— 不要把对象转成 JSON 字符串再塞进来；直接传对象字面量。`,
    })
  }
  if (typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
  throwError('CS-USER-ERR', {
    message: `${name} 须为对象，收到的是${Array.isArray(value) ? '数组' : String(typeof value)}。`,
  })
}

/**
 * 断言入参里没有占位值；有则抛 `CS-PARAM-002`。
 *
 * @param toolName 工具名（报错里要指名道姓，否则模型不知道自己哪次调用被拒）。
 * @param args 该次调用的入参。
 */
export function assertNoPlaceholderParams(toolName: string, args: unknown): void {
  const hit = findPlaceholderParam(args)
  if (hit === null) return
  const echo = clipForEcho(hit.value)
  throwError('CS-PARAM-002', {
    tool: toolName,
    param: hit.where,
    value: echo,
    detail: `${toolName}.${hit.where} = ${JSON.stringify(echo)}；${hit.reason}（分类 ${hit.cls}）`,
  })
}

/**
 * 取一个工具**声明的参数名**。两种形态都认：
 *
 * - `defineTool` 归一后的 JSON Schema（`{ type:'object', properties:{…}, required:[…] }`）
 *   —— **这才是生产路径上的实际形态**：`createStudioTools()` 返回的就已经归一过，
 *   `wrapStudioToolDefinition` 拿到的正是它。
 * - 直接写扁平参数表（`{ prompt: {…} }`）—— 兼容手工构造的定义（测试里常见）。
 *
 * ⚠️ 这里踩过一次：最初只认第二种 ⇒ 生产里每条工具的顶层键都是 `type/properties/required`，
 * `paramClassOf` 全部落空 ⇒ **事前纪律一条都没挂上**；而拒收侧看的是**入参**（不是声明），
 * 照常工作 ⇒ 表现为「静默只做了一半」。`tests/param-guard.test.mjs` 的
 * 「挂载情况与『是否有句柄入参』完全一致」那条就是为这个盲区设的。
 */
function declaredParamNames(parameters: unknown): string[] {
  if (typeof parameters !== 'object' || parameters === null) return []
  const properties = (parameters as { properties?: unknown }).properties
  if (typeof properties === 'object' && properties !== null && !Array.isArray(properties)) {
    return Object.keys(properties)
  }
  return Object.keys(parameters)
}

/**
 * 这条工具定义需不需要挂「占位纪律」句 —— 判据是**它自己声明的参数里有没有句柄类**。
 *
 * 从 `parameters` 现算而不是维护一张工具名单：加了句柄参数的新工具自动被覆盖，
 * 不可能出现「工具在名单外，于是描述里没纪律」这种静默漏网。
 */
export function toolNeedsPlaceholderRule(parameters: unknown): boolean {
  return declaredParamNames(parameters).some((name) => paramClassOf(name) === 'handle')
}

/**
 * 给「有句柄入参」的工具描述追加一层占位纪律（没有句柄入参的工具原样返回）。
 *
 * ⚠️ 双向都要成立：有句柄入参却**没有**这句话 → 模型读不到事前约束；没有句柄入参
 * 却多出这句话 → 每条工具描述都白长一段。`tests/param-guard.test.mjs` 两边都断言。
 */
export function withPlaceholderParamRule<T>(definition: T): T {
  const source = definition as unknown as {
    description?: unknown
    parameters?: unknown
  } & Record<string, unknown>
  if (!toolNeedsPlaceholderRule(source.parameters)) return definition
  const description = typeof source.description === 'string' ? source.description : ''
  return { ...source, description: `${description}\n\n${PLACEHOLDER_PARAM_RULE}` } as T
}
