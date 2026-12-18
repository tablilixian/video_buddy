/**
 * 设置项的**共享默认值**（纯模块，无任何 import）。
 *
 * 为什么单独开一个模块：设置 schema 在 Host 侧（`host-config.ts` 带 zod），
 * 设置弹窗在客户端侧（**不能**把 zod 打进客户端 bundle）。两边都要用同一份
 * 出厂默认值 —— 各写一份字面量，迟早出现「设置页显示 9:16、schema 默认 16:9」
 * 这种自相矛盾（CV-196 已经为画幅比例踩过一次）。
 *
 * 本模块是纯数据 + 纯字面量，Host 与客户端都可 import（客户端需在
 * `tsconfig.client.json` 的 include 里显式追加本文件）。
 */

/** Drama Backend API 基址默认值（统一走 HTTPS API 域名）。 */
export const DEFAULT_DRAMA_API_BASE = 'https://api.reels.playsout.com'

/**
 * DramaServer 业务 API 基址默认值（管理面 auth/sync · models · credits +
 * /v1/llm 网关；生成、上传、报价与管理面同源）。
 * **清空 = 管理面整体降级关闭**（同 supabaseUrl 空 = 隐藏登录的既有语义）。
 */
export const DEFAULT_BUSINESS_API_BASE = 'https://api.reels.playsout.com'

/** Drama Backend API Key 的默认凭据引用（值不落明文，经 credentials 解析）。 */
export const DEFAULT_DRAMA_API_KEY_REF = 'CANVAS_STUDIO_DRAMA_API_KEY'

/** fal API Key 的默认凭据引用（值不落明文，经 credentials 解析）。 */
export const DEFAULT_FAL_API_KEY_REF = 'CANVAS_STUDIO_FAL_API_KEY'

/**
 * P1 登录闭环：Supabase 项目配置默认值（沿用 reelsbuddy-auth 的项目）。
 * publishable key 属**公开信息**（会被打进前端产物，数据安全由 RLS 把关）。
 */
export const DEFAULT_SUPABASE_URL = 'https://rotkecckjazdfujgacvb.supabase.co'
export const DEFAULT_SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_gGXNbjjJTc9yFT0CSO94CA_O0dZMyGm'

/**
 * DramaServer `/v1/llm` 网关行的凭据引用（由 Host 随会话推送轮换）。
 *
 * **这是真正在用的 LLM 令牌** —— `/v1/llm` 的 401 来自它，与「Drama API Key」
 * 是两回事（后者当前用不上：Drama 生成的鉴权走登录会话 Bearer）。
 * 常量原本定义在 `gateway.ts`（该模块 import node:fs，客户端不可 import），
 * 故提到本纯模块，Host 侧仍从 `gateway.ts` 转出。
 */
export const GATEWAY_CREDENTIAL_REF = 'CANVAS_STUDIO_GATEWAY_TOKEN'

/** 单段视频时长上限（秒，1–15）出厂值。 */
export const DEFAULT_MAX_VIDEO_SECONDS = 15

/**
 * 最大并行生成数（1–8）出厂值。
 *
 * 拍板 2026-11-22：新业务 API 为异步任务，生效宽度 = min(本项, 套餐
 * concurrent_generations)；**出厂默认 1** 保守起步。schema 与 Host 兜底层
 * （`index.ts` 的 base）必须同源 —— 两处各写一份就会在「用户从没碰过这个
 * 设置」时取到不同值。
 */
export const DEFAULT_MAX_PARALLEL = 1

/** 默认执行模式出厂值（confirm = 每步人工确认）。 */
export const DEFAULT_WORKFLOW_MODE = 'confirm'

/** 默认视频供应商出厂值（升级后默认 drama，既有项目行为不变）。 */
export const DEFAULT_VIDEO_PROVIDER = 'drama'

/**
 * 默认画幅比例出厂值。
 *
 * 与 `studio-defaults.ts` 的 `FALLBACK_ASPECT_RATIO` **同一个常量** ——
 * 设置页默认值与「放手跑自动取值表」的兜底若是两个字面量，改一处忘一处
 * 就会出现「设置页默认 9:16、放手跑兜底 16:9」（CV-196）。
 */
export const DEFAULT_ASPECT_RATIO = '16:9'

/** 导出格式出厂值（当前仅 mp4，预留）。 */
export const DEFAULT_EXPORT_FORMAT = 'mp4'

/** 导出目录出厂值（留空 = 项目默认目录，预留）。 */
export const DEFAULT_EXPORT_DIR = ''

/** 视频质量/码率档位出厂值（standard / high，预留）。 */
export const DEFAULT_VIDEO_QUALITY = 'standard'

/** 画布自动保存开关出厂值。 */
export const DEFAULT_AUTOSAVE = true

/** 自动保存间隔（秒）出厂值。 */
export const DEFAULT_AUTOSAVE_INTERVAL = 30

/** 资产库位置出厂值（留空 = `$DSH_HOME/canvas-studio`）。 */
export const DEFAULT_ASSET_DIR = ''

/** 错误可见性出厂值（`audience` = 生产行为，与引入该字段之前完全一致）。 */
export const DEFAULT_ERROR_VISIBILITY = 'audience'

/** 应用内自动测试入口出厂值（默认关闭 —— 日常界面不出现该入口）。 */
export const DEFAULT_TEST_MODE = false
