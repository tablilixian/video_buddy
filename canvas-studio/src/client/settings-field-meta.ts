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
import { DEFAULT_MODEL_CAPACITY_TIER } from '../model-capacity.js'
import { DEFAULT_RESOLUTION_ID, DEFAULT_VIDEO_RESOLUTION_ID } from '../resolution-tiers.js'
import { en as uiEn, zh as uiZh, type StudioUiKey } from './studio-ui-dicts.js'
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
} from '../settings-shared.js'

/**
 * 设置弹窗的分区。画布就是这个 app 的全部界面 ⇒ 设置面只有这一张。
 *
 * 2026-12-18 收敛为三个：通用（默认）/ 外观（亮暗模式，用户面板「外观」行跳转目标）/
 * 创作默认值。连接与凭据 / 存储 / 高级与诊断三个分区撤下（配置转由后台管理，
 * 前端只留只读标记）。
 */
export type SettingsTab = 'general' | 'look' | 'create'

/**
 * 分区定义（左侧导航）。
 *
 * `label` / `sub` 保留中文真值（来自 `studio-ui-dicts.ts` 的 `zh`，单一真值），
 * 界面渲染走 `labelKey` / `subKey` + `useStudioUi().t()`，随语言切换。
 */
export const SETTINGS_TABS: readonly { id: SettingsTab; label: string; sub: string; labelKey: StudioUiKey; subKey: StudioUiKey }[] = [
  { id: 'general', label: uiZh.setTabGeneralLabel, sub: uiZh.setTabGeneralSub, labelKey: 'setTabGeneralLabel', subKey: 'setTabGeneralSub' },
  { id: 'look', label: uiZh.setTabLookLabel, sub: uiZh.setTabLookSub, labelKey: 'setTabLookLabel', subKey: 'setTabLookSub' },
  { id: 'create', label: uiZh.setTabCreateLabel, sub: uiZh.setTabCreateSub, labelKey: 'setTabCreateLabel', subKey: 'setTabCreateSub' },
]

/**
 * 左侧导航分组（2026-12-18 视觉重排）：分区按用途归组，组名走字典 key。
 * 只有两个分区，仍保留分组是为了与参考稿的「分组标题 + 导航项」层次一致。
 */
export const SETTINGS_NAV_GROUPS: readonly { id: string; labelKey: StudioUiKey; tabs: readonly SettingsTab[] }[] = [
  { id: 'settings', labelKey: 'setNavGroupSettings', tabs: ['general', 'look'] },
  { id: 'creation', labelKey: 'setNavGroupCreation', tabs: ['create'] },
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
  modelCapacityTier: 'live',
  defaultAspectRatio: 'live',
  defaultVideoResolution: 'live',
  defaultImageResolution: 'live',
  defaultVideoProvider: 'live',
  maxVideoSeconds: 'live',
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

/**
 * 每个分区包含的字段键（顺序即界面顺序）。用于导航计数与搜索过滤。
 *
 * 「通用」里 language / assetDir 可编辑（语言走统一 locale bridge，存储路径走
 * DraftField + 原生目录选择器）；存储目录诊断块（storageInfo）已从界面隐藏。
 * 「外观」只放亮暗模式（theme），是用户面板「外观」行的跳转目标。
 */
export const SETTINGS_TAB_FIELDS: Readonly<Record<SettingsTab, readonly string[]>> = {
  general: ['language', 'assetDir'],
  look: ['theme'],
  create: [
    'modelCapacityTier',
    'defaultAspectRatio',
    'defaultVideoResolution',
    'defaultImageResolution',
    'defaultVideoProvider',
    'maxVideoSeconds',
    'maxParallel',
  ],
}

/** 字段标题 → 字典 key（界面渲染用；`SETTINGS_FIELD_LABELS` 保留中文真值）。 */
export const SETTINGS_FIELD_LABEL_KEYS: Readonly<Record<string, StudioUiKey>> = {
  connectionStatus: 'setFieldConnectionStatusLabel',
  dramaApiBase: 'setFieldDramaApiBaseLabel',
  dramaApiKey: 'setFieldDramaApiKeyLabel',
  falApiKey: 'setFieldFalApiKeyLabel',
  gatewayCredential: 'setFieldGatewayCredentialLabel',
  businessApiBase: 'setFieldBusinessApiBaseLabel',
  supabaseUrl: 'setFieldSupabaseUrlLabel',
  supabasePublishableKey: 'setFieldSupabasePublishableKeyLabel',
  defaultModel: 'setFieldDefaultModelLabel',
  modelCapacityTier: 'setFieldModelCapacityTierLabel',
  defaultAspectRatio: 'setFieldDefaultAspectRatioLabel',
  defaultVideoResolution: 'setFieldDefaultVideoResolutionLabel',
  defaultImageResolution: 'setFieldDefaultImageResolutionLabel',
  defaultVideoProvider: 'setFieldDefaultVideoProviderLabel',
  maxVideoSeconds: 'setFieldMaxVideoSecondsLabel',
  maxParallel: 'setFieldMaxParallelLabel',
  theme: 'setFieldThemeLabel',
  language: 'setFieldLanguageLabel',
  brandPreset: 'setFieldBrandPresetLabel',
  assetDir: 'setFieldAssetDirLabel',
  storageInfo: 'setFieldStorageInfoLabel',
  errorVisibility: 'setFieldErrorVisibilityLabel',
  testMode: 'setFieldTestModeLabel',
  hitlStoryboard: 'setFieldHitlStoryboardLabel',
  plannedItems: 'setFieldPlannedItemsLabel',
}

/** 把「字段键 → 字典 key」表映射成中文真值表（单一真值来自字典 zh）。 */
function zhTexts(keys: Readonly<Record<string, StudioUiKey>>): Readonly<Record<string, string>> {
  const out: Record<string, string> = {}
  for (const [field, key] of Object.entries(keys)) out[field] = uiZh[key]
  return out
}

/** 字段标题（分区里显示的 label）。集中在此，导航计数与搜索才能用同一份。 */
export const SETTINGS_FIELD_LABELS: Readonly<Record<string, string>> = zhTexts(SETTINGS_FIELD_LABEL_KEYS)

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
/** 字段说明 → 字典 key（界面渲染用；`SETTINGS_FIELD_HINTS` 保留中文真值）。 */
export const SETTINGS_FIELD_HINT_KEYS: Readonly<Record<string, StudioUiKey>> = {
  connectionStatus: 'setFieldConnectionStatusHint',
  dramaApiBase: 'setFieldDramaApiBaseHint',
  dramaApiKey: 'setFieldDramaApiKeyHint',
  falApiKey: 'setFieldFalApiKeyHint',
  gatewayCredential: 'setFieldGatewayCredentialHint',
  businessApiBase: 'setFieldBusinessApiBaseHint',
  supabaseUrl: 'setFieldSupabaseUrlHint',
  supabasePublishableKey: 'setFieldSupabasePublishableKeyHint',
  defaultModel: 'setFieldDefaultModelHint',
  modelCapacityTier: 'setFieldModelCapacityTierHint',
  defaultAspectRatio: 'setFieldDefaultAspectRatioHint',
  defaultVideoResolution: 'setFieldDefaultVideoResolutionHint',
  defaultImageResolution: 'setFieldDefaultImageResolutionHint',
  defaultVideoProvider: 'setFieldDefaultVideoProviderHint',
  maxVideoSeconds: 'setFieldMaxVideoSecondsHint',
  maxParallel: 'setFieldMaxParallelHint',
  theme: 'setFieldThemeHint',
  language: 'setFieldLanguageHint',
  brandPreset: 'setFieldBrandPresetHint',
  assetDir: 'setFieldAssetDirHint',
  storageInfo: 'setFieldStorageInfoHint',
  errorVisibility: 'setFieldErrorVisibilityHint',
  testMode: 'setFieldTestModeHint',
  hitlStoryboard: 'setFieldHitlStoryboardHint',
  plannedItems: 'setFieldPlannedItemsHint',
}

/** 每项的「生效范围 + 覆盖优先级」（中文真值来自字典 zh）。 */
export const SETTINGS_FIELD_HINTS: Readonly<Record<string, string>> = zhTexts(SETTINGS_FIELD_HINT_KEYS)

/**
 * 搜索用的补充词（用户搜词未必是字段名）。
 *
 * 搜索词表刻意**中英并存**（不随界面语言切换）：中文界面搜「时长」、英文界面
 * 搜 "duration" 都应命中；字段标签与说明本身也同时索引 zh/en 两套原文。
 */
export const SETTINGS_FIELD_KEYWORDS: Readonly<Record<string, string>> = {
  connectionStatus: '连接 状态 自检 连通性 状态卡 connection status health check',
  dramaApiBase: 'drama 基址 地址 后端 api base url endpoint',
  dramaApiKey: 'drama 密钥 key 令牌 token',
  falApiKey: 'fal 密钥 key 供应商 provider h3',
  gatewayCredential: '网关 网关令牌 gateway token llm 模型 model 401 credential',
  businessApiBase: '业务面 管理面 登录 计费 余额 base management billing balance',
  supabaseUrl: 'supabase 登录 sign in google 账号 account',
  supabasePublishableKey: 'supabase 公钥 public key 登录 sign in',
  defaultModel: '模型 model llm provider deepseek 推理强度 effort',
  modelCapacityTier: '模型 能力 档位 上下文 窗口 输出 长度 积分 消耗 model capacity tier context window output max tokens credits cost',
  defaultAspectRatio: '画幅 比例 比例尺 aspect ratio 横屏 竖屏 landscape portrait',
  defaultVideoResolution: '视频 video 清晰度 分辨率 resolution 480p 720p 1080p',
  defaultImageResolution: '图片 image 清晰度 分辨率 resolution 720p',
  defaultVideoProvider: '供应商 provider drama fal 视频生成 video',
  maxVideoSeconds: '时长 秒 时长上限 duration seconds max length',
  maxParallel: '并行 并发 数量 parallel concurrency count',
  theme: '主题 深色 浅色 跟随系统 theme dark light system',
  language: '语言 界面语言 locale language english chinese',
  brandPreset: '品牌 配色 主题色 brand colors preset',
  assetDir: '存储 路径 目录 资产库 位置 dir storage path folder library',
  storageInfo: '存储目录 draft 磁盘 占用 storage directory disk usage',
  errorVisibility: '错误 诊断 日志 可见性 error diagnostic log visibility',
  testMode: '测试 自动测试 test automated',
  hitlStoryboard: '分镜 人工批准 审批 hitl 门禁 storyboard approval',
  plannedItems: '规划中 待接入 预留 未接入 planned upcoming not yet',
}

/**
 * 规划中设置的说明文案 → 字典 key。
 * `SETTINGS_PLANNED_ITEMS[].note` 保留中文真值，界面按 key 走 `t()`。
 */
export const SETTINGS_PLANNED_NOTE_KEYS: Readonly<Record<string, StudioUiKey>> = {
  exportFormat: 'setPlannedExportFormat',
  exportDir: 'setPlannedExportDir',
  videoQuality: 'setPlannedVideoQuality',
  autoSave: 'setPlannedAutoSave',
  autoSaveInterval: 'setPlannedAutoSaveInterval',
  hitlStoryboard: 'setPlannedHitlStoryboard',
  hitlKeyframe: 'setPlannedHitlKeyframe',
  autoRetry: 'setPlannedAutoRetry',
}

/**
 * 出厂默认值（供「恢复默认」按钮回写）。
 *
 * 取值全部来自 `settings-shared.ts` / `resolution-tiers.ts` / `brand.js` ——
 * 与 schema 的 default **同源**，不另写字面量。
 */
export const SETTINGS_FIELD_DEFAULTS: Readonly<Record<string, string | number | boolean>> = {
  modelCapacityTier: DEFAULT_MODEL_CAPACITY_TIER,
  dramaApiBase: DEFAULT_DRAMA_API_BASE,
  businessApiBase: DEFAULT_BUSINESS_API_BASE,
  supabaseUrl: DEFAULT_SUPABASE_URL,
  supabasePublishableKey: DEFAULT_SUPABASE_PUBLISHABLE_KEY,
  maxVideoSeconds: DEFAULT_MAX_VIDEO_SECONDS,
  defaultAspectRatio: DEFAULT_ASPECT_RATIO,
  defaultVideoProvider: DEFAULT_VIDEO_PROVIDER,
  defaultImageResolution: DEFAULT_RESOLUTION_ID,
  defaultVideoResolution: DEFAULT_VIDEO_RESOLUTION_ID,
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
  { key: 'exportFormat', note: uiZh.setPlannedExportFormat },
  { key: 'exportDir', note: uiZh.setPlannedExportDir },
  { key: 'videoQuality', note: uiZh.setPlannedVideoQuality },
  { key: 'autoSave', note: uiZh.setPlannedAutoSave },
  { key: 'autoSaveInterval', note: uiZh.setPlannedAutoSaveInterval },
  { key: 'hitlStoryboard', note: uiZh.setPlannedHitlStoryboard },
  { key: 'hitlKeyframe', note: uiZh.setPlannedHitlKeyframe },
  { key: 'autoRetry', note: uiZh.setPlannedAutoRetry },
]

/**
 * 搜索：某个字段是否命中关键词。
 *
 * 命中范围 = 字段名 + 提示文案 + 补充词。空查询一律命中（不搜索时不过滤）。
 */
export function matchesQuery(fieldKey: string, label: string, query: string): boolean {
  const q = query.trim().toLowerCase()
  if (q === '') return true
  const labelKey = SETTINGS_FIELD_LABEL_KEYS[fieldKey]
  const hintKey = SETTINGS_FIELD_HINT_KEYS[fieldKey]
  const hay = [
    fieldKey,
    label,
    SETTINGS_FIELD_HINTS[fieldKey] ?? '',
    labelKey === undefined ? '' : uiEn[labelKey],
    hintKey === undefined ? '' : uiEn[hintKey],
    SETTINGS_FIELD_KEYWORDS[fieldKey] ?? '',
  ].join(' ').toLowerCase()
  return hay.includes(q)
}
