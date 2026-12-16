/**
 * 设置弹窗的**字段元数据**（客户端侧）。
 *
 * 为什么单独一张表：设置页上的每一条「这个开关到底生不生效 / 覆盖谁的优先级」
 * 都是**事实**，而事实写在 JSX 的文案里必然漂移 —— 上一版就出现过
 * 「最大并行生成数」标着「待接入 + 本项不会生效」，实际它是**已接入**的
 * （在途任务宽度 = min(此项, 套餐并发上限)）。
 *
 * 本表把三件事集中到一处：
 * 1. `status` —— 角标（生效 / 条件生效 / 当前用不上 / 高级），**由元数据渲染**，不手写；
 * 2. `hint` —— 每项的「生效范围 + 覆盖优先级」（纯文本，不含 HTML）；
 * 3. `keywords` —— 搜索用的补充词（用户搜「供应商」也能命中「视频供应商」）。
 *
 * 字段键 = schema 字段名（`host-config.ts` 的 `CanvasStudioConfig`），
 * 便于对着配置文档逐项核对。
 */
import { DEFAULT_BRAND_PRESET, type BrandPresetId } from '../brand.js'
import { DEFAULT_RESOLUTION_ID, DEFAULT_VIDEO_RESOLUTION_ID } from '../resolution-tiers.js'
import {
  DEFAULT_ASPECT_RATIO,
  DEFAULT_ASSET_DIR,
  DEFAULT_BUSINESS_API_BASE,
  DEFAULT_DRAMA_API_BASE,
  DEFAULT_ERROR_VISIBILITY,
  DEFAULT_MAX_PARALLEL,
  DEFAULT_MAX_VIDEO_SECONDS,
  DEFAULT_SUPABASE_PUBLISHABLE_KEY,
  DEFAULT_SUPABASE_URL,
  DEFAULT_TEST_MODE,
  DEFAULT_VIDEO_PROVIDER,
  DEFAULT_WORKFLOW_MODE,
} from '../settings-shared.js'

/** 设置弹窗的分区。画布就是这个 app 的全部界面 ⇒ 设置面只有这一张。 */
export type SettingsTab = 'conn' | 'model' | 'create' | 'look' | 'store' | 'adv'

/** 分区定义（左侧导航）。 */
export const SETTINGS_TABS: readonly { id: SettingsTab; label: string; sub: string }[] = [
  { id: 'conn', label: '连接与凭据', sub: '后端地址 · 登录态 · 密钥' },
  { id: 'model', label: '模型与 AI', sub: '这个 app 的大脑 · 与桌面同一份存储' },
  { id: 'create', label: '创作默认值', sub: '影响生成结果的默认值 · 项目内可覆盖' },
  { id: 'look', label: '外观', sub: 'app 级外观 · 唯一的修改位置' },
  { id: 'store', label: '存储', sub: '资产库位置 · 磁盘占用' },
  { id: 'adv', label: '高级与诊断', sub: '排障开关 · 规划中项' },
]

/**
 * 字段状态 —— 角标的**唯一**来源。
 *
 * - `live`：已接入，改了立刻生效；
 * - `cond`：条件生效（只有切到某个前提下才用得上）；
 * - `legacy`：当前用不上（留个位置，后端开启校验后才有意义）；
 * - `adv`：高级项（环境切换用，日常不碰）。
 */
export type SettingsFieldStatus = 'live' | 'cond' | 'legacy' | 'adv'

/** 字段状态表（键 = schema 字段名；只读块也登记，角标口径统一）。 */
export const SETTINGS_FIELD_STATUS: Readonly<Record<string, SettingsFieldStatus>> = {
  connectionStatus: 'live',
  dramaApiBase: 'live',
  dramaApiKey: 'legacy',
  falApiKey: 'cond',
  gatewayCredential: 'live',
  businessApiBase: 'adv',
  supabaseUrl: 'adv',
  supabasePublishableKey: 'adv',
  defaultModel: 'live',
  defaultAspectRatio: 'live',
  defaultVideoResolution: 'live',
  defaultImageResolution: 'live',
  defaultVideoProvider: 'live',
  maxVideoSeconds: 'live',
  workflowMode: 'live',
  maxParallel: 'live',
  theme: 'live',
  brandPreset: 'live',
  assetDir: 'live',
  storageInfo: 'live',
  errorVisibility: 'live',
  testMode: 'live',
  hitlStoryboard: 'live',
  plannedItems: 'adv',
}

/** 每个分区包含的字段键（顺序即界面顺序）。用于导航计数与搜索过滤。 */
export const SETTINGS_TAB_FIELDS: Readonly<Record<SettingsTab, readonly string[]>> = {
  conn: [
    'connectionStatus',
    'dramaApiBase',
    'dramaApiKey',
    'falApiKey',
    'gatewayCredential',
    'businessApiBase',
    'supabaseUrl',
    'supabasePublishableKey',
  ],
  model: ['defaultModel'],
  create: [
    'defaultAspectRatio',
    'defaultVideoResolution',
    'defaultImageResolution',
    'defaultVideoProvider',
    'maxVideoSeconds',
    'workflowMode',
    'maxParallel',
  ],
  look: ['theme', 'language', 'brandPreset'],
  store: ['assetDir', 'storageInfo'],
  adv: ['errorVisibility', 'testMode', 'hitlStoryboard', 'plannedItems'],
}

/** 字段标题（分区里显示的label）。集中在此，导航计数与搜索才能用同一份。 */
export const SETTINGS_FIELD_LABELS: Readonly<Record<string, string>> = {
  connectionStatus: '连接状态',
  dramaApiBase: 'Drama API 基址',
  dramaApiKey: 'Drama API Key',
  falApiKey: 'fal API Key',
  gatewayCredential: '网关凭据（LLM 令牌）',
  businessApiBase: '业务 API 基址',
  supabaseUrl: 'Supabase URL',
  supabasePublishableKey: 'Supabase Publishable Key',
  defaultModel: '默认模型',
  defaultAspectRatio: '默认画幅比例',
  defaultVideoResolution: '视频默认分辨率',
  defaultImageResolution: '图片默认分辨率',
  defaultVideoProvider: '默认视频供应商',
  maxVideoSeconds: '单段视频时长上限（秒，1–15）',
  workflowMode: '默认执行模式',
  maxParallel: '最大并行生成数（1–8）',
  theme: '外观主题',
  language: '界面语言',
  brandPreset: '品牌配色',
  assetDir: '资产库位置',
  storageInfo: '存储目录',
  errorVisibility: '显示全部错误（诊断模式）',
  testMode: '显示应用内自动测试入口',
  hitlStoryboard: '分镜阶段需人工批准',
  plannedItems: '规划中的设置项',
}

/**
 * 每项的「生效范围 + 覆盖优先级」。
 *
 * 为什么要写这两句：用户最常见的误解是「我改了设置，为什么这次生成没变」——
 * 绝大多数情况是**别的层覆盖了它**（项目预置 > 画布首页选择 > 本设置）。
 * 把优先级写出来，「为什么没变」就不用问了。
 *
 * 纯文本（不含 HTML）：字段说明要出现在多个上下文里，纯文本不必在渲染侧处理
 * 标记，也不会给「把用户输入当标记注入」留口子。
 */
export const SETTINGS_FIELD_HINTS: Readonly<Record<string, string>> = {
  connectionStatus: '每一行都是真实配置状态（不是猜测）：业务面与登录由设置值决定，网关凭据由凭据域回报。注意其中真正会 401 的是「网关凭据」，不是「Drama API Key」。',
  dramaApiBase: '生效范围：所有 Drama 生成请求的地址（提交 / 轮询 / health）。优先级：唯一来源，填错则生成全线失败。',
  dramaApiKey: '当前用不上：Drama 请求的鉴权走登录会话 Bearer，后端目前不做服务端 key 校验 ⇒ 留空不影响生成。只有后端开启 key 校验时才需要填。',
  falApiKey: '生效范围：仅当「默认视频供应商 = fal H3」时必需；留空则 fal 生成报「未配置 fal API Key」。当前默认供应商 = Drama，用不到。',
  gatewayCredential: '真正在用的 LLM 令牌：CANVAS_STUDIO_GATEWAY_TOKEN，随登录态自动轮换。/v1/llm 的 401 来自它，不是「Drama API Key」。令牌由 Host 推送，界面上只读 —— 未就位时先去登录。',
  businessApiBase: '生效范围：管理面（登录 / 余额 / 计费 / 模型目录）+ 素材上传与生成同源。清空 = 管理面整体降级关闭（余额卡不渲染、登录入口隐藏）。',
  supabaseUrl: '生效范围：登录（PKCE + Google）。清空 = 登录入口隐藏，Drama 请求回到免登录旧行为。',
  supabasePublishableKey: '公开信息（会打进前端产物），数据安全由 RLS 把关；绝不能放 service_role / secret。',
  defaultModel: '生效范围：整个 app 的编排模型（画布与聊天共用）。同一份存储：桌面「设置 → 模型」改这里立刻生效，反之亦然 —— 日常只认这一个入口。',
  defaultAspectRatio: '生效范围：agent 未指定画幅时的生成兜底。优先级：项目已指定 > 本设置。',
  defaultVideoResolution: '生效范围：agent 未指定档位时的视频兜底。优先级：首页选过「视频清晰度」的项目按项目走，没选才用这里。视频侧只发 megapixels。',
  defaultImageResolution: '生效范围：agent 未指定档位时的图片兜底。下限 720P（480P 只给视频试片用：图片是定内容的依据，降档会让判断失真）。首页清晰度与项目预置不影响图片。',
  defaultVideoProvider: '生效范围：生成视频时未显式指定供应商则走此项。优先级：调用参数显式指定 > 本设置 > Drama。',
  maxVideoSeconds: '生效范围：钳住单段视频时长（成片总长不受此限）。优先级：报价扣费与生成用同一把尺，改这里会同步改报价。',
  workflowMode: '生效范围：新建项目时的初始模式（弹窗里可当场改）。优先级：创建后仍可在画布顶部按项目切换。',
  maxParallel: '生效范围：同时在途的生成任务数上限。实际宽度 = min(此项, 套餐并发上限)；未登录时套餐值未知，则完全按此项。出厂 1（保守起步）。',
  theme: '生效范围：整个 app（浅色 / 深色 / 跟随系统）。这是主题唯一的修改位置 —— 左下角用户面板里的主题切换已移除，避免同一项两处可改。',
  brandPreset: '生效范围：只影响画布品牌层（--cs-* 令牌），不改变宿主主题。切换即时生效并记住选择；默认「电影紫」。',
  assetDir: '切换即换库：项目与全局资产库都以该路径为根，立即生效（不需重启）。旧位置的项目在新库中不可见（文件仍在原处，不迁移不删除），改回原路径即可重新看到。留空 = 桌面默认 $DSH_HOME/canvas-studio。',
  storageInfo: '存储根 / draft 堆积 / 每个项目落在哪个目录 —— 这块信息原来挂在「诊断」区，但它讲的就是存储，搬回来了。备份与网盘同步请包含 .draft-* 开头的目录。',
  errorVisibility: '打开后所有错误都当用户可见：本该只进日志的会画红标 / 弹提示，并在文案后附 [dev] 细节。仅用于验收与排障，验收完请关掉。',
  testMode: '打开后首页与画布出现「▶ 自动测试」浮窗。开关只控制入口可见：跑不跑、何时跑永远由你手点，没有任何定时或自动触发。',
  hitlStoryboard: '分镜审批门禁当前恒开（无条件要求先提交分镜表获批）—— 这是硬闸，不是一个可以关掉的开关，所以这里只作说明、不给复选框。',
  plannedItems: '这些字段仍留在配置文件里（旧配置读得出来），只是不再摆到界面上 —— 避免「能勾、点了没反应」被当成故障。',
}

/** 搜索用的补充词（用户搜词未必是字段名）。 */
export const SETTINGS_FIELD_KEYWORDS: Readonly<Record<string, string>> = {
  connectionStatus: '连接 状态 自检 连通性 状态卡',
  dramaApiBase: 'drama 基址 地址 后端 api base url',
  dramaApiKey: 'drama 密钥 key 令牌 token',
  falApiKey: 'fal 密钥 key 供应商 h3',
  gatewayCredential: '网关 网关令牌 gateway token llm 模型 401',
  businessApiBase: '业务面 管理面 登录 计费 余额 base',
  supabaseUrl: 'supabase 登录 google 账号',
  supabasePublishableKey: 'supabase 公钥 登录',
  defaultModel: '模型 llm provider deepseek 推理强度 effort',
  defaultAspectRatio: '画幅 比例 比例尺 横屏 竖屏 aspect',
  defaultVideoResolution: '视频 清晰度 分辨率 480p 720p 1080p',
  defaultImageResolution: '图片 清晰度 分辨率 720p',
  defaultVideoProvider: '供应商 drama fal 视频生成',
  maxVideoSeconds: '时长 秒 时长上限 duration',
  workflowMode: '执行模式 逐步确认 放手跑 自动化 mode',
  maxParallel: '并行 并发 数量 concurrency',
  theme: '主题 深色 浅色 跟随系统 theme',
  brandPreset: '品牌 配色 主题色 brand',
  assetDir: '存储 路径 目录 资产库 位置 dir',
  storageInfo: '存储目录 draft 磁盘 占用',
  errorVisibility: '错误 诊断 日志 可见性 error',
  testMode: '测试 自动测试 test',
  hitlStoryboard: '分镜 人工批准 审批 hitl 门禁',
  plannedItems: '规划中 待接入 预留 未接入',
}

/**
 * 出厂默认值（供「恢复默认」按钮回写）。
 *
 * 取值全部来自 `settings-shared.ts` / `resolution-tiers.ts` / `brand.js` ——
 * 与 schema 的 default **同源**，不另写字面量。
 */
export const SETTINGS_FIELD_DEFAULTS: Readonly<Record<string, string | number | boolean>> = {
  dramaApiBase: DEFAULT_DRAMA_API_BASE,
  businessApiBase: DEFAULT_BUSINESS_API_BASE,
  supabaseUrl: DEFAULT_SUPABASE_URL,
  supabasePublishableKey: DEFAULT_SUPABASE_PUBLISHABLE_KEY,
  maxVideoSeconds: DEFAULT_MAX_VIDEO_SECONDS,
  defaultAspectRatio: DEFAULT_ASPECT_RATIO,
  defaultVideoProvider: DEFAULT_VIDEO_PROVIDER,
  defaultImageResolution: DEFAULT_RESOLUTION_ID,
  defaultVideoResolution: DEFAULT_VIDEO_RESOLUTION_ID,
  workflowMode: DEFAULT_WORKFLOW_MODE,
  maxParallel: DEFAULT_MAX_PARALLEL,
  brandPreset: DEFAULT_BRAND_PRESET,
  assetDir: DEFAULT_ASSET_DIR,
  errorVisibility: DEFAULT_ERROR_VISIBILITY,
  testMode: DEFAULT_TEST_MODE,
}

/** 品牌配色 id 的类型（`brand.ts` 的联合）。 */
export type { BrandPresetId }

/**
 * 规划中的设置项（暂不在界面呈现，但字段仍留在配置里）。
 *
 * 为什么列出而不是直接删字段：这些字段**已经写进过用户的配置文件**，
 * 删 schema 字段会让那份文档校验失败（旧值读不出来）。界面撤下、字段保留，
 * 两头都不亏。
 */
export const SETTINGS_PLANNED_ITEMS: readonly { key: string; note: string }[] = [
  { key: 'exportFormat', note: '成片固定 mp4，无消费方；导出管线未上线' },
  { key: 'exportDir', note: '成片固定落项目 assets 根（export-<uuid>.mp4）' },
  { key: 'videoQuality', note: '编码参数不读它' },
  { key: 'autoSave', note: '视口持久化恒开（400ms 防抖）' },
  { key: 'autoSaveInterval', note: '同上，实际固定 400ms' },
  { key: 'hitlStoryboard', note: '分镜门禁是硬闸，恒开 —— 已改为只读说明，不再是可勾选开关' },
  { key: 'hitlKeyframe', note: '无消费方' },
  { key: 'autoRetry', note: '无消费方' },
]

/**
 * 搜索：某个字段是否命中关键词。
 *
 * 命中范围 = 字段名 + 提示文案 + 补充词。空查询一律命中（不搜索时不过滤）。
 */
export function matchesQuery(fieldKey: string, label: string, query: string): boolean {
  const q = query.trim().toLowerCase()
  if (q === '') return true
  const hay = [
    fieldKey,
    label,
    SETTINGS_FIELD_HINTS[fieldKey] ?? '',
    SETTINGS_FIELD_KEYWORDS[fieldKey] ?? '',
  ].join(' ').toLowerCase()
  return hay.includes(q)
}
