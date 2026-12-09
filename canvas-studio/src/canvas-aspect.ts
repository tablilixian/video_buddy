/**
 * 媒体节点画布显示尺寸统一规则（**档位固定**：CV-508 起）。
 *
 * 真实分辨率 → 画布框换算的唯一事实来源。此前三处各自实现、规则漂移：
 * - generate.ts 的 previewSizeOf（1:1 → 420×420 特判）
 * - StudioFrame.tsx 的 longSide480（min60 短边地板）
 * - StudioFrame.tsx onMediaNatural 校正（长边 480）
 *
 * ## CV-508：规则从「自然像素」换成「三档比例 + 固定尺寸」
 *
 * CV-284 起规则是**自然像素**：画布上的 image/video 节点在 100% 视图下按
 * 真实像素尺寸显示（1920×1080 的图 = 1920×1080 CSS px 的媒体区）。用户反馈
 * 这会让「不同分辨率的素材摆到同一个画布上很混乱」，因此改成：
 *
 * - 素材按真实宽高比判入**三档之一**：16:9 / 1:1 / 9:16（`aspectTierOf`）；
 * - 每档一个**固定媒体区尺寸**（`ASPECT_TIER_MEDIA_BOX`），三档**等面积**，
 *   视觉重量一致；
 * - 画面**完整显示**（CSS `object-fit: contain`），比例不对的区域由媒体框的
 *   黑底填上（letterbox / pillarbox）——「向最近档靠近」的视觉表现。
 *
 * 本模块只管**几何**（比例与尺寸）；黑边是渲染层的事（client/styles.ts）。
 *
 * C10 起本模块管**两级**尺寸，别混用：
 * - `previewSizeOf` = **画面**尺寸（媒体区）
 * - `frameSizeOf`  = **节点框**尺寸（画面 + 镜头条 chrome），写进 `node.width/height`
 * 逆运算 `mediaBoxOf` 供自然尺寸校正判比例用。
 *
 * ## `previewSizeOf` 的入参现在只用来「判档位」
 *
 * 它的签名没变（8 条落盘链路一行不改），但**语义变了**：入参的宽高不再表示
 * 「显示成多大」，只表示「这是几比几的素材」。名字读起来仍像「按 media 算尺寸」，
 * 所以注释与测试必须把这个新语义钉死（漂移是静默失败：画面变小、比例错，
 * 界面上只是一句「看着有点小」）。
 *
 * ## 旧语义被冻结在 `legacyNaturalFrameSizeOf`
 *
 * 有两处判据是按 v6 的自然像素写的（`healShotCardGeometry` 的旧脏数据识别、
 * 旧迁移的指纹）。它们必须继续按**旧**语义判定，否则会漏修 + 误伤。旧算法
 * 因此冻结成独立导出，注释写死「只供历史判据，勿用于新写入」。
 */

/** 极端宽/窄比例下的最小短边（像素）。CV-508 起只用于 resize 下限与旧语义冻结。 */
export const MIN_SHORT_SIDE = 60

/**
 * C10：节点「镜头条」chrome 高度 —— 头部一行 + 脚部一行（各含自己那道 1px 分隔线）。
 *
 * **这两个数字是高度的唯一来源。** `client/styles.ts` 用 `${NODE_HEAD_HEIGHT}px`
 * 插值出真实高度，`tests/visual-tokens.test.mjs` 断言插值确实在（写完高度就忘了
 * 同步常量的漂移是静默失败：`previewSizeOf` 会按错的 chrome 反算媒体区，
 * 自然尺寸校正于是每加载一张图就把卡片高度改错一次）。
 *
 * 为什么 chrome 要**加在卡片上**而不是从媒体区里扣：媒体窗口是产品的正品
 * ——「显示区域小了一些」的代价不该由画面付。加上头部后卡片变高，画面尺寸
 * 与加头部之前一模一样。
 */
export const NODE_HEAD_HEIGHT = 26
export const NODE_FOOT_HEIGHT = 22
export const NODE_CHROME_HEIGHT = NODE_HEAD_HEIGHT + NODE_FOOT_HEIGHT

/**
 * 演示稿输入框卡基准宽度 —— `canvas-imagenode-inputbox.html` 的
 * `.panel{ width: min(760px, 92vw) }`。styles 基准宽与卡内联布局宽反推
 * （NodeInputCard 的 layoutWidth 上限）共用同一出处；放本模块是因为
 * preview-tokens / visual-tokens 守卫规定：styles 的 `${…}` 插值只准来自
 * canvas-aspect 的数值导出（几何唯一出处）。
 */
export const CHROME_CARD_WIDTH = 760

/**
 * REQ-032 / CV-287：音频卡宽 —— `canvas-audionode-inputbox.html` 的
 * `.panel{ width: min(792px, 93vw) }`（image/video 用 760/92vw，音频卡按演示独值）。
 * 卡内联 layoutWidth 的反推上限与之共用本出处（同 CHROME_CARD_WIDTH 的纪律）。
 */
export const CHROME_CARD_WIDTH_AUDIO = 792

/**
 * CV-508：媒体比例档位 —— 画布上的图片/视频**只按这三档**展示。
 *
 * 其它比例（4:3、3:2、21:9…）向最近的一档靠近；画面完整显示，空余处是黑场。
 */
export type MediaAspectTier = 'landscape' | 'square' | 'portrait'

/** 档位 → 宽高比（16:9 / 1:1 / 9:16）。 */
export const ASPECT_TIER_RATIO: Readonly<Record<MediaAspectTier, number>> = {
  landscape: 16 / 9,
  square: 1,
  portrait: 9 / 16,
}

/**
 * 档位判定阈值 —— 相邻两档的**几何中点**。
 *
 * 宽高比是尺度不变量（1280×720 与 1920×1080 同比例），线性中点会让宽档
 * 系统性吃掉窄档（1.778−1.0 = 0.778 vs 1.0−0.5625 = 0.4375）；几何中点
 * 天然对称：
 * - 0.75 = 1 ÷ (4/3)  —— 1:1 与 9:16 的中点
 * - 4/3  = (16/9) ÷ 1 —— 1:1 与 16:9 的中点
 *
 * 边界归属（2026-12-09 拍板）：**4:3 归宽档（16:9）**，3:4 归方形。
 * 4:3 进 16:9 是上下留黑（letterbox，符合胶片观感），进 1:1 是左右留黑。
 */
export const ASPECT_TIER_BOUNDARY_LOW = 0.75
export const ASPECT_TIER_BOUNDARY_HIGH = 4 / 3

/**
 * 档位 → 固定媒体区尺寸（不含 chrome）。
 *
 * 三档**等面积**（331 776 px²）⇒ 视觉重量一致，摆在一起不头重脚轻；
 * 且三档都是 16 的倍数（768/576/432，节点框高 480/624/816 也是）⇒ 与视频
 * 编码栅格对齐，不产生奇数边。
 *
 * 尺寸依据（2026-12-09 拍板）：「100% 视图下能看清关键信息」+「一屏还能并排
 * 放两张卡」两条约束联立 —— 主流素材（1080p / 1080×1920 / 1024²）缩略倍率
 * 落在 0.40× ~ 0.5625×，档位框长边 ≤ 800 px。
 */
export const ASPECT_TIER_MEDIA_BOX: Readonly<Record<MediaAspectTier, MediaDisplaySize>> = {
  landscape: { width: 768, height: 432 },
  square: { width: 576, height: 576 },
  portrait: { width: 432, height: 768 },
}

export interface MediaDisplaySize {
  width: number
  height: number
}

/**
 * CV-508：真实分辨率 → 档位。
 *
 * 非法输入（0 / 负数 / 非有限数）按 **landscape**（未知比例时按横版占位，
 * 与 `DEFAULT_MEDIA_BOX` 同值）。
 */
export function aspectTierOf(media: { width: number; height: number }): MediaAspectTier {
  if (!Number.isFinite(media.width) || !Number.isFinite(media.height) || media.width <= 0 || media.height <= 0) {
    return 'landscape'
  }
  const ratio = media.width / media.height
  if (ratio < ASPECT_TIER_BOUNDARY_LOW) return 'portrait'
  // `>=` 而非 `>`：4:3 正好落在边界上，拍板归**宽档**（letterbox 观感）。
  if (ratio >= ASPECT_TIER_BOUNDARY_HIGH) return 'landscape'
  return 'square'
}

/** 档位 → 宽高比（resize 锁比、瀑布流格高共用）。 */
export function tierRatioOf(tier: MediaAspectTier): number {
  return ASPECT_TIER_RATIO[tier]
}

/** 档位 → 固定媒体区尺寸（不含 chrome）。 */
export function tierMediaBoxOf(tier: MediaAspectTier): MediaDisplaySize {
  const box = ASPECT_TIER_MEDIA_BOX[tier]
  return { width: box.width, height: box.height }
}

/** 档位 → 固定节点框（媒体区 + 镜头条 chrome）。 */
export function tierFrameSizeOf(tier: MediaAspectTier): MediaDisplaySize {
  const box = tierMediaBoxOf(tier)
  return { width: box.width, height: box.height + NODE_CHROME_HEIGHT }
}

/**
 * 媒体区默认尺寸（真实分辨率尚未就绪时的占位**意图**）。
 *
 * 注意这描述的是**媒体区**，不是节点框 —— 节点框 = 媒体区 + chrome，
 * 由 `frameSizeOf` 换算。CV-508 起占位按**横版档**（比例未知时的默认档）。
 */
export const DEFAULT_MEDIA_BOX = { width: 768, height: 432 } as const

/**
 * 真实分辨率（宽高像素）→ 画布显示框尺寸（媒体区，**档位固定**）。
 *
 * CV-508：入参只用来**判档位**，不再决定显示尺寸 —— 同一档的素材显示框
 * 完全相同（这是「防止不同分辨率摆一起很乱」的实现点）。
 */
export function previewSizeOf(media: { width: number; height: number }): MediaDisplaySize {
  return tierMediaBoxOf(aspectTierOf(media))
}

/**
 * 真实分辨率（宽高像素）→ **节点框**尺寸（媒体区 + 镜头条 chrome）。
 *
 * 这是写进 `node.width/height` 的那一个 —— 画布上摆的整张卡。`previewSizeOf`
 * 仍然是「画面本身」的尺寸，两者不可混用：把 `previewSizeOf` 的结果直接写进
 * 节点框，卡片就比画面矮 48px，头/脚会把画面挤掉；反过来把 `frameSizeOf`
 * 的结果当成媒体区，画面就会被放大 48px。
 */
export function frameSizeOf(media: { width: number; height: number }): MediaDisplaySize {
  const box = previewSizeOf(media)
  return { width: box.width, height: box.height + NODE_CHROME_HEIGHT }
}

/**
 * 节点框尺寸 → **媒体区**尺寸（`frameSizeOf` 的逆运算）。
 *
 * 自然尺寸校正要用它：判「框比例是否偏了」必须比**画面区域**的比例，
 * 拿整张卡（含 48px chrome）的比例去比，任何卡片都会判定为「偏了」，
 * 于是每加载一次媒体就重设一次尺寸 —— 而且是设成错的（把 chrome 算进画面）。
 * 地板取 1 防除零。
 */
export function mediaBoxOf(frame: { width: number; height: number }): MediaDisplaySize {
  return {
    width: Math.max(1, frame.width),
    height: Math.max(1, frame.height - NODE_CHROME_HEIGHT),
  }
}

/**
 * CV-508：档位归一判据 —— 框的**画面区**比例是否偏离它该在的档位（容差 5%）。
 *
 * 客户端「自然尺寸自愈」用它决定要不要把框重设成档位固定框。抽成纯函数是为了
 * **可单测** —— 这条判据的取值直接决定「用户手调过的框会不会被自动规则踩掉」，
 * 写在 React 组件里就没有钉子。
 *
 * 比的是**档位比例**而不是素材真实比例：素材按最近档归一后，框应当等于那一档
 * 的比例（画面用 contain 居中、黑边填充）。若框还是素材真实比（例如 16:10 的
 * 框），它与档位脱节 ⇒ 偏离。
 */
export function mediaBoxOffTier(frame: { width: number; height: number }, tier: MediaAspectTier): boolean {
  const mediaBox = mediaBoxOf(frame)
  const boxAspect = mediaBox.width / mediaBox.height
  const tierAspect = tierRatioOf(tier)
  if (!Number.isFinite(boxAspect) || boxAspect <= 0) return true
  return Math.abs(boxAspect - tierAspect) / tierAspect > 0.05
}

/**
 * 节点框默认尺寸 —— 全仓新增节点（生成 / 合成 / 抽帧 / 导入占位）共用同一个出口。
 *
 * 占位语义 = 「还不知道真实分辨率时，媒体区按横版档 768×432 摆」，节点框
 * 就是它加 chrome。自动布局的 `LAYOUT.stepX/stepY` 按 768×480 的占位卡算间距。
 */
export const DEFAULT_NODE_SIZE: MediaDisplaySize = frameSizeOf(DEFAULT_MEDIA_BOX)

/**
 * CV-508：v6 之前的占位媒体区（自然像素规则下的「还不知道分辨率」占位）。
 *
 * **只供旧语义判据使用**（`legacyNaturalFrameSizeOf`），勿用于新写入。
 */
const LEGACY_DEFAULT_MEDIA_BOX = { width: 260, height: 180 } as const

/**
 * CV-508：v6 的「自然像素」媒体区（真实分辨率 + 短边地板）—— **冻结的旧语义**。
 *
 * 两处历史判据必须按旧语义判定：
 * - `canvas-view.ts` 的 `healShotCardGeometry`（旧脏数据识别）；
 * - `projects.ts` 的 `migrateNaturalMediaSize`（旧规则指纹）。
 *
 * 换轨后它们若继续调 `frameSizeOf`，判据会同时漏修与误伤（详见方案 §3.3）。
 * 这段逻辑与 v6 **逐字节一致**，别顺手「优化」。
 */
function legacyNaturalMediaBoxOf(media: { width: number; height: number }): MediaDisplaySize {
  if (!Number.isFinite(media.width) || !Number.isFinite(media.height) || media.width <= 0 || media.height <= 0) {
    return { ...LEGACY_DEFAULT_MEDIA_BOX }
  }
  const width = media.width
  const height = media.height
  // 短边地板：极端宽/窄比例下短边不足 MIN_SHORT_SIDE 时**整体等比放大**——
  // 比例一个像素都不许变。
  const short = Math.min(width, height)
  if (short < MIN_SHORT_SIDE) {
    const scale = MIN_SHORT_SIDE / short
    return { width: Math.round(width * scale), height: Math.round(height * scale) }
  }
  return { width, height }
}

/**
 * CV-508：v6 的「自然像素」**节点框**（媒体区 + chrome）—— **冻结的旧语义**。
 *
 * ⚠️ **只供历史判据使用，勿用于新写入。** 新写入一律走 `frameSizeOf`
 * （档位固定）。本函数的存在只为让旧判据在新规则下仍能认出「旧规则写出来的
 * 框」—— 认错了就是漏修 + 误伤用户手调的框。
 */
export function legacyNaturalFrameSizeOf(media: { width: number; height: number }): MediaDisplaySize {
  const box = legacyNaturalMediaBoxOf(media)
  return { width: box.width, height: box.height + NODE_CHROME_HEIGHT }
}

/**
 * CV-083：媒体秒数 → 「m:ss」显示（时长角标）。非法值（NaN/负数/未定义）
 * 返回 null，调用方据此决定是否渲染角标。纯函数，单测直连。
 *
 * 与 `canvas-time.ts` 的 `formatMediaTime`（`m:ss.cc`，进度读数）是两种用途：
 * 角标答「这段有多长」，进度答「现在到哪」。CV-508 统一了媒体时间的**唯一实现**，
 * 但这两处格式不同、用途不同，不要合并。
 */
export function formatMediaDuration(seconds: number | undefined): string | null {
  if (seconds === undefined || !Number.isFinite(seconds) || seconds < 0) return null
  const total = Math.round(seconds)
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}
