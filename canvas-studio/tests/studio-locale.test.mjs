/**
 * P0 国际化守卫：studio.common 双语字典（zh/en）接线与对齐。
 *
 * 断言方式是「读源码 + 剥注释」（与 user-identity-switch / auth-entry-gate 同款）：
 * 字典是 .ts 源（as const + 类型），Node test 不直接 import，故读文本核对。
 * 钉四件事：
 * 1. zh 是 key 集合真值，en 用 `Record<StudioCommonKey, string>` 锁死对齐
 *    （少一个 / 多一个 key 是 typecheck 错误，这里再钉源码形态防退化）；
 * 2. 含占位符的模板（greeting / tagline）两语言占位符名一致 —— 否则运行时
 *    {name}/{tagline} 注不进去，界面漏出花括号；
 * 3. bridge 注册的是 `studio.common`，且 namespace 已并入 LocaleNamespaceMap
 *    （并入才有类型安全的 t('key')）；
 * 4. LobbyHero 真的订阅了 hook、问候/按钮走字典（闭环不是空接线）。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'

function read(rel) {
  return readFileSync(new URL(rel, import.meta.url), 'utf8')
}

/** 抽出对象字面量的 key 名（形如 `key: 'value'`）。 */
function keysOf(block) {
  return [...block.matchAll(/^\s{2}(\w+):/gm)].map(m => m[1]).sort()
}

const DICTS = read('../src/client/studio-locale-dicts.ts')
const BRIDGE = read('../src/client/studio-locale.ts')
const HERO = read('../src/client/LobbyHero.tsx')

function objectBlock(name) {
  const start = DICTS.search(new RegExp(`export const ${name}(?::[^=]+)? = \\{`))
  assert.notEqual(start, -1, `缺少 ${name} 字典`)
  const open = DICTS.indexOf('{', start)
  const close = DICTS.indexOf('\n}', open)
  return DICTS.slice(open, close)
}

test('studio.common：zh 与 en 的 key 集合逐一对应', () => {
  const zhKeys = keysOf(objectBlock('zh'))
  const enKeys = keysOf(objectBlock('en'))
  assert.deepEqual(enKeys, zhKeys,
    'en 必须与 zh 完全同 key（Record<StudioCommonKey, string> + 本断言双保险）')
  assert.match(DICTS, /export type StudioCommonKey = keyof typeof zh/,
    'key 联合必须由 zh 派生（单一真值）')
  assert.match(DICTS, /export const en: Record<StudioCommonKey, string>/,
    'en 必须声明 Record<StudioCommonKey, string> 让缺 key 成为编译错误')
})

test('studio.common：带占位符的模板两语言占位符名一致', () => {
  const zhBlock = objectBlock('zh')
  const enBlock = objectBlock('en')
  const placeholders = (block, key) => {
    const line = block.match(new RegExp(`^\\s{2}${key}: '([^']*)'`, 'm'))
    assert.ok(line, `缺少 ${key} 模板`)
    return [...line[1].matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort()
  }
  for (const key of ['greeting', 'tagline']) {
    assert.deepEqual(placeholders(enBlock, key), placeholders(zhBlock, key),
      `${key} 的中英占位符名必须一致，否则 t(key, params) 注不进去`)
  }
  assert.deepEqual(placeholders(zhBlock, 'greeting'), ['name', 'welcome'])
  assert.deepEqual(placeholders(zhBlock, 'tagline'), ['tagline'])
})

test('bridge：注册 studio.common 并并入 LocaleNamespaceMap', () => {
  assert.match(BRIDGE, /STUDIO_LOCALE_NAMESPACE = 'studio\.common'/,
    'namespace 必须是 studio.common')
  assert.match(BRIDGE, /interface LocaleNamespaceMap[\s\S]{0,200}'studio\.common': StudioCommonKey/,
    '必须 declare module 合并 LocaleNamespaceMap，否则 t(key) 无类型收窄')
  assert.match(BRIDGE, /\.register\(STUDIO_LOCALE_NAMESPACE, \{ zh, en \}\)/,
    '必须一次注册 zh/en 双语字典')
  assert.match(BRIDGE, /useSyncExternalStore\(/,
    'hook 必须订阅 locale revision，切换语言才能触发重渲染')
})

test('bridge：暴露 setStudioLocale 供设置页切换（数据驱动）', () => {
  assert.match(BRIDGE, /export function setStudioLocale\(id: string\)/,
    '必须有统一切换入口')
  assert.match(BRIDGE, /runtime\?\.setLocale\(id\)/,
    '切换必须走到 LocaleRuntime.setLocale（持久化 + revision 通知）')
})

test('2026-12-18：语言切换留在设置「通用」页（用户面板只留主题）', () => {
  const userCard = read('../src/client/UserCard.tsx')
  const modal = read('../src/client/SettingsModal.tsx')
  const meta = read('../src/client/settings-field-meta.ts')
  // 用户面板只留主题，语言控件（含统一切换入口）全部撤下。
  assert.doesNotMatch(userCard, /useStudioLocale\(\)/, '用户弹层不再订阅 locale 快照')
  assert.doesNotMatch(userCard, /localeOptions/u, '语言选项不得再出现在用户面板')
  assert.doesNotMatch(userCard, /setStudioLocale/u, '用户面板不得再有语言切换入口')
  assert.doesNotMatch(userCard, /theme\.setTheme/u, '主题切换不再内联在用户面板（改由设置外观页签承载）')
  // 设置弹窗：语言为可切换下拉（数据来自 locale 快照，走统一 bridge）。
  assert.match(modal, /useStudioLocale\(\)/, '通用页读当前语言走 locale 快照')
  assert.match(modal, /localeSnapshot\.locales\.map/u, '语言选项必须从快照数据驱动')
  assert.match(modal, /setStudioLocale\(next\)/u, '选择后走统一 bridge 切换')
  assert.match(modal, /setTabGeneralLabel/u, '语言控件挂在通用页')
  assert.doesNotMatch(modal, /aria-readonly/u, '语言控件不得退回只读标记')
  // 外观页签回归：用户面板「外观」行跳转到这里，亮暗模式在此修改。
  assert.match(modal, /activeTab === 'look'/, '设置弹窗必须渲染外观页签')
  assert.match(meta, /\{ id: 'look'/, '外观页签必须在设置导航里')
})

test('LobbyHero：订阅 locale hook，问候/按钮/tagline 走字典', () => {
  assert.match(HERO, /useStudioLocale\(\)/, '必须订阅语言变化')
  assert.match(HERO, /t\('greeting', \{ name: greet, welcome: t\('welcome'\) \}\)/,
    '问候整句必须经字典渲染')
  assert.match(HERO, /t\('tagline', \{ tagline:/, 'tagline 必须经字典渲染')
  assert.match(HERO, /t\('library'\)/, '资产库按钮必须经字典渲染')
  assert.doesNotMatch(HERO, /你好，\{greet\}/,
    '不得残留写死的中文问候（切换语言时不会变）')
})

// ===== P1：studio.state（三态 / 账号 / 加载 / 错误卡）=====
const STATE_DICTS = read('../src/client/studio-state-dicts.ts')
const STATE_BRIDGE = BRIDGE
const PLAN = read('../src/error-card-plan.ts')
const STATES = read('../src/client/brand/States.tsx')

function blockOf(src, name) {
  const start = src.search(new RegExp(`export const ${name}(?::[^=]+)? = \\{`))
  assert.notEqual(start, -1, `缺少 ${name}`)
  const open = src.indexOf('{', start)
  const close = src.indexOf('\n}', open)
  return src.slice(open, close)
}

test('studio.state：zh 与 en 的 key 集合逐一对应', () => {
  const zhKeys = keysOf(blockOf(STATE_DICTS, 'zh'))
  const enKeys = keysOf(blockOf(STATE_DICTS, 'en'))
  assert.deepEqual(enKeys, zhKeys, 'en 必须与 zh 完全同 key')
  assert.match(STATE_DICTS, /export type StudioStateKey = keyof typeof zh/,
    'key 联合必须由 zh 派生')
  assert.match(STATE_DICTS, /export const en: Record<StudioStateKey, string>/,
    'en 必须声明 Record 让缺 key 成为编译错误')
})

test('studio.state：zh 值引用 brand-copy 常量（中文单一真值）', () => {
  const zhBlock = blockOf(STATE_DICTS, 'zh')
  for (const c of ['EMPTY_COPY', 'LOBBY_COPY', 'SLATE_COPY', 'ACCOUNT_COPY', 'LOADING_COPY', 'ERROR_COPY']) {
    assert.match(zhBlock, new RegExp(`${c}\\.\\w+`),
      `${c} 的文案必须由 zh 引用常量，不在字典里重写中文（单一真值）`)
  }
  assert.match(STATE_DICTS, /from '\.\.\/brand-copy\.js'/,
    '字典必须 import brand-copy 才能引用常量')
})

test('bridge：注册 studio.state 并提供 useStudioState', () => {
  assert.match(STATE_BRIDGE, /STUDIO_STATE_NAMESPACE = 'studio\.state'/)
  assert.match(STATE_BRIDGE, /'studio\.state': StudioStateKey/,
    'studio.state 必须并入 LocaleNamespaceMap 才有类型安全的 t')
  assert.match(STATE_BRIDGE, /\.register\(STUDIO_STATE_NAMESPACE, \{ zh: stateZh, en: stateEn \}\)/,
    '必须注册 studio.state 双语字典')
  assert.match(STATE_BRIDGE, /export function useStudioState\(\)/, '必须提供 state hook')
  assert.match(STATE_BRIDGE, /bind\(STUDIO_STATE_NAMESPACE\)/, 'state t 必须绑定到 state namespace')
})

test('error-card-plan：返回文案 key 供 UI 走字典，中文真值仍保留给测试', () => {
  assert.match(PLAN, /titleKey: 'errorTerminalTitle'/, '终态标题 key')
  assert.match(PLAN, /hintKey: 'errorConfigHint'/, '缺配置提示 key')
  assert.match(PLAN, /titleKey: unreachable \? 'errorUnreachableTitle' : 'errorRetryable'/,
    '可重试/不可达按级切 key')
  assert.match(PLAN, /hintKey: unreachable \? 'errorUnreachableHint' : null/,
    '无提示时 key 为 null（不渲染该行）')
  assert.match(PLAN, /title: ERROR_COPY\.terminalTitle/,
    '中文真值字段必须保留（Host / 既有测试消费）')
})

test('三态组件：空态/加载/错误卡/按钮文案全走 studio.state', () => {
  assert.match(STATES, /useStudioState\(\)/, '必须订阅 state 语言')
  assert.match(STATES, /t\('canvasEmptyTitle'\)/, '空态标题走字典')
  assert.match(STATES, /t\('canvasEmptyHint'\)/, '空态引导走字典')
  assert.match(STATES, /t\(labelKey\)/, '加载文案走字典（labelKey 默认 loadingProjects）')
  assert.match(STATES, /t\(plan\.titleKey\)/, '错误标题走 key')
  assert.match(STATES, /t\(plan\.hintKey\)/, '错误提示走 key')
  assert.match(STATES, /t\(ACTION_LABEL_KEY\[action\]\)/, '错误卡按钮走字典')
  assert.match(STATES, /t\('errorCloseLabel'\)/, '关闭键 aria-label 走字典')
  assert.doesNotMatch(STATES, /ERROR_COPY\./, '不得残留 ERROR_COPY 硬编码文案')
  // 幽灵流水线是品牌意象 + aria-hidden 装饰，钉死保留中文（不翻译）
  assert.match(STATES, /GHOST_PIPELINE_STAGES = \['分镜', '定妆', '镜头', '成片'\]/,
    '幽灵流水线四站是 DD-06 品牌意象，保留中文')
})

// ===== P2：studio.errors（错误码）/ studio.billing（计费）=====
const ERROR_DICTS = read('../src/client/studio-error-dicts.ts')
const CATALOG = read('../src/errors/catalog.ts')
const API = read('../src/client/api.ts')
const ROUTES = read('../src/routes.ts')
const STORE = read('../src/client/project-store.ts')
const TOAST = read('../src/client/error-toast.ts')
const FRAME = read('../src/client/StudioFrame.tsx')
const PROJECT_LIST = read('../src/client/ProjectList.tsx')
const BILLING_DICTS = read('../src/client/studio-billing-dicts.ts')
const BILLING_COPY = read('../src/client/billing-copy.ts')
const BILLING_PAGE = read('../src/client/BillingPage.tsx')
const BILLING_STYLES = read('../src/client/styles-billing.ts')

/** 从 catalog 源提取每个 spec 的 code / audience / userMessage。 */
function catalogSpecs() {
  const blocks = [...CATALOG.matchAll(/^  \{\n([\s\S]*?)^  \},$/gm)].map(match => match[1])
  return blocks.map(block => ({
    code: (block.match(/code: '([^']+)'/) ?? [])[1],
    audience: (block.match(/audience: \[([^\]]*)\]/) ?? [])[1] ?? '',
    userMessage: (block.match(/userMessage: '((?:[^'\\]|\\.)*)'/) ?? [])[1] ?? '',
  }))
}

/** 取 `const|export const xxx = { ... }` 的对象体（不要求 export）。 */
function anyBlockOf(src, name) {
  const start = src.search(new RegExp(`(?:export )?const ${name}(?::[^=]+)? = \\{`))
  assert.notEqual(start, -1, `缺少 ${name}`)
  const open = src.indexOf('{', start)
  const close = src.indexOf('\n}', open)
  return src.slice(open, close)
}

/** 解析 `{ 'key': 'value' }` 对象。 */
function quotedEntries(src, name) {
  const block = anyBlockOf(src, name)
  return [...block.matchAll(/^\s{2}(?:'([^']+)'|(\w+)): '((?:[^'\\]|\\.)*)'/gm)]
    .map(match => ({ key: match[1] ?? match[2], value: match[3] }))
}

const ERROR_CODES = [...(ERROR_DICTS.match(
  /export const STUDIO_ERROR_CODES = \[([\s\S]*?)\] as const/,
)?.[1] ?? '').matchAll(/'([^']+)'/g)].map(match => match[1])

test('studio.errors：覆盖 catalog 全部 user 受众错误码，不重抄中文', () => {
  const expected = catalogSpecs()
    .filter(spec => spec.audience.includes("'user'"))
    .map(spec => spec.code)
    .sort()
  assert.deepEqual([...ERROR_CODES].sort(), expected,
    '字典必须覆盖每条 user 受众错误码（新增错误码时这里先红）')
  assert.match(ERROR_DICTS, /getErrorSpec\(code\)\?\.userMessage/,
    'zh 必须从 catalog 读 userMessage，中文真值不能重写在字典里')
  assert.match(ERROR_DICTS, /import '\.\.\/errors\/catalog\.js'/,
    '必须先 import catalog 才能从注册表取中文真值')
})

test('studio.errors：en 与 zh 同 key，且每个占位符逐一对应', () => {
  const entries = quotedEntries(ERROR_DICTS, 'en')
  const enKeys = entries.map(entry => entry.key).sort()
  assert.deepEqual(enKeys, [...ERROR_CODES, 'requestFailedHttp', 'errorToastInternal'].sort(),
    'en 必须覆盖全部错误码 + 两条错误链路兜底文案')
  assert.match(ERROR_DICTS, /export const en: Record<StudioErrorKey, string>/,
    'en 必须声明 Record 让缺 key 成为编译错误')
  const byCode = new Map(entries.map(entry => [entry.key, entry.value]))
  const placeholders = (text) => [...text.matchAll(/\{(\w+)\}/g)].map(match => match[1]).sort()
  for (const spec of catalogSpecs()) {
    if (!ERROR_CODES.includes(spec.code)) continue
    assert.deepEqual(placeholders(byCode.get(spec.code) ?? ''), placeholders(spec.userMessage),
      `${spec.code} 的中英占位符名必须一致，否则 {n} / {label} 注不进去`)
  }
  // 透传码的中英模板必须保持原样，不能把 agent / 后端原文当普通中文翻译。
  const passthrough = {
    'CS-H3IR-001': '{rich}', 'CS-H3IR-005': '{rich}',
    'CS-RENDER-002': '{message}', 'CS-RENDER-PROBE': '{message}',
    'CS-USER-ERR': '{message}', 'CS-CLIENT-ERR': '{message}', 'CS-SHOT-003': '{message}',
    'CS-SKILL-001': '{message}', 'CS-SKILL-007': '{message}',
  }
  for (const [code, template] of Object.entries(passthrough)) {
    assert.equal(byCode.get(code), template, `${code} 是透传码，模板不能被改写`)
  }
})

test('bridge：注册 studio.errors / studio.billing 并提供 t 与 hook', () => {
  assert.match(BRIDGE, /STUDIO_ERROR_NAMESPACE = 'studio\.errors'/)
  assert.match(BRIDGE, /STUDIO_BILLING_NAMESPACE = 'studio\.billing'/)
  assert.match(BRIDGE, /'studio\.errors': StudioErrorKey/)
  assert.match(BRIDGE, /'studio\.billing': StudioBillingKey/)
  assert.match(BRIDGE, /\.register\(STUDIO_ERROR_NAMESPACE, \{ zh: errorZh, en: errorEn \}\)/)
  assert.match(BRIDGE, /\.register\(STUDIO_BILLING_NAMESPACE, \{ zh: billingZh, en: billingEn \}\)/)
  assert.match(BRIDGE, /export function useStudioErrors\(\)/)
  assert.match(BRIDGE, /export function useStudioBilling\(\)/)
  assert.match(BRIDGE, /export function studioErrorText\(/,
    '必须有统一的「已渲染文案 → 当前语言」切换入口')
})

test('错误码链路：params 从 Host 传到 UI，三态卡与 toast 才用字典', () => {
  assert.match(API, /readonly params\?: Record<string, unknown> \| undefined/,
    'StudioApiError 必须携带模板参数')
  assert.match(API, /requestFailedText[\s\S]{0,120}studioErrorT\(\)\('requestFailedHttp'/,
    'HTTP 兜底文案必须走错误字典')
  assert.match(ROUTES, /params: err\.params/,
    'HTTP 错误响应必须回传原始参数，英文模板才不会露出 {n}')
  assert.match(STORE, /errorParams: Record<string, unknown> \| null/,
    'store 必须把参数与 error / errorCode 一起保存')
  assert.match(STORE, /setFailed: \(draft, error, code, params\) =>/, 'setFailed 必须接收 params')
  assert.match(FRAME, /errorParams=\{errorParams\}/, 'StudioFrame 必须把参数传给列表')
  assert.match(PROJECT_LIST, /params=\{errorParams \?\? undefined\}/, '列表必须把参数传给错误卡')
  assert.match(STATES, /studioErrorText\(code, message, params\)/,
    '错误卡正文必须按当前语言渲染')
  assert.match(TOAST, /studioErrorText\(err\.code, err\.userMessage, err\.params\)/,
    'toast 正文必须按当前语言渲染')
})

test('studio.billing：zh/en key 对齐，且映射函数全部走 studioBillingT', () => {
  const zhKeys = [
    ...keysOf(anyBlockOf(BILLING_DICTS, 'STATUS_ZH')),
    ...keysOf(anyBlockOf(BILLING_DICTS, 'CYCLE_ZH')),
    ...keysOf(anyBlockOf(BILLING_DICTS, 'REASON_ZH')),
  ].sort()
  const enKeys = keysOf(blockOf(BILLING_DICTS, 'en')).sort()
  assert.deepEqual(enKeys, zhKeys, 'en 必须与 zh 完全同 key')
  assert.match(BILLING_DICTS, /export const en: Record<StudioBillingKey, string>/)

  const codeOnly = BILLING_COPY
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/.*$/gm, '')
  assert.doesNotMatch(codeOnly, /[\u4e00-\u9fa5]/,
    'billing-copy.ts 不得残留中文硬编码（真值迁到 studio.billing 字典）')
  for (const name of ['statusLabel', 'periodLabel', 'periodUnit', 'cycleLabel', 'cycleNote', 'reasonLabel']) {
    assert.match(codeOnly, new RegExp(`function ${name}\\([\\s\\S]*?\\bt\\(`),
      `${name} 必须通过 t() 取词`)
  }
  assert.match(FRAME, /useStudioBilling\(\)/, '用户卡/余额卡区域必须订阅语言')
  assert.match(BILLING_PAGE, /useStudio(?:Billing|Ui)\(\)/, '计费页必须订阅语言')

  // 长度评估：英文胶囊最长 19 字符（zh 4），卡片头允许整组换行兜底。
  assert.match(BILLING_STYLES, /\.csBillCardHead \{[^}]*flex-wrap: wrap/,
    '英文状态胶囊更长，卡片头必须允许换行，避免 nowrap 胶囊被 overflow:hidden 裁掉')
})

// ===== P3a：studio.ui（低风险静态 UI 文案）=====
const UI_DICTS = read('../src/client/studio-ui-dicts.ts')

/** 解析 `key: 'value'` 一行（key 全是驼峰标识符）。 */
function dictEntries(block) {
  return [...block.matchAll(/^\s{2}(\w+): '((?:[^'\\]|\\.)*)'/gm)]
    .map(match => ({ key: match[1], value: match[2] }))
}

const UI_COMPONENTS = [
  '../src/client/canvas/CanvasToolbar.tsx',
  '../src/client/canvas/CanvasContextMenu.tsx',
  '../src/client/canvas/HistoryDrawer.tsx',
  '../src/client/canvas/LayerPanel.tsx',
  '../src/client/canvas/AudioPlayerModal.tsx',
  '../src/client/canvas/VideoPlayerModal.tsx',
  '../src/client/auth/LoginModal.tsx',
  '../src/client/CreditsCard.tsx',
  '../src/client/RenderPreviewOverlay.tsx',
  '../src/client/AudioMixPanel.tsx',
  '../src/client/canvas/SegmentCell.tsx',
  '../src/client/canvas/WaterfallStatusBar.tsx',
  '../src/client/AutoTestPanel.tsx',
  '../src/client/FirstRunSettings.tsx',
  '../src/client/SkillImportWizard.tsx',
  '../src/client/SkillMarket.tsx',
  '../src/client/AssetLibrary.tsx',
  '../src/client/BillingPage.tsx',
  '../src/client/SettingsModal.tsx',
  '../src/client/ModelSettingsPanel.tsx',
  '../src/client/canvas/NodeDetailDrawer.tsx',
  '../src/client/canvas/CanvasTimeline.tsx',
  '../src/client/canvas/PromptEditor.tsx',
  '../src/client/canvas/ReferenceSlotEditor.tsx',
  '../src/client/AudioDrawer.tsx',
  '../src/client/canvas/NodeInputCard.tsx',
  '../src/client/canvas/ImageAgentCard.tsx',
  '../src/client/canvas/ImageSheetCard.tsx',
  '../src/client/canvas/ImageCardChrome.tsx',
  '../src/client/canvas/AudioInputCard.tsx',
  '../src/client/canvas/AudioCutCard.tsx',
  '../src/client/canvas/AudioAgentCard.tsx',
  '../src/client/canvas/AudioCardChrome.tsx',
  '../src/client/canvas/StylePicker.tsx',
  '../src/client/LobbySpecRow.tsx',
  '../src/client/LobbyPopover.tsx',
  '../src/client/LobbyStashBar.tsx',
  '../src/client/RailStrip.tsx',
  '../src/client/ProjectContextBar.tsx',
  '../src/client/ProjectRowMenu.tsx',
  '../src/client/StageChip.tsx',
  '../src/client/ChatStrip.tsx',
  '../src/client/TurnNoticeBar.tsx',
  '../src/client/MediaUploadBar.tsx',
  '../src/client/ActiveSkillChips.tsx',
  '../src/client/AssetChipPreview.tsx',
  '../src/client/SkillCarousel.tsx',
  '../src/client/SkillCard.tsx',
  '../src/client/ToolCallRow.tsx',
  '../src/client/RenderProgressBadge.tsx',
  '../src/client/ConfirmDialog.tsx',
  '../src/client/ProjectList.tsx',
  '../src/client/SkillStatusBadge.tsx',
  '../src/client/canvas/CanvasBlankMenu.tsx',
  '../src/client/canvas/CanvasEdges.tsx',
  '../src/client/canvas/CreditChip.tsx',
  '../src/client/canvas/FilmSetupPanel.tsx',
  '../src/client/canvas/ImageZoomModal.tsx',
  '../src/client/canvas/ImagePreviewModal.tsx',
  '../src/client/canvas/NodeActionBar.tsx',
  '../src/client/canvas/ReferenceTray.tsx',
  '../src/client/canvas/RigPicker.tsx',
  '../src/client/canvas/StyleHintBar.tsx',
  '../src/client/canvas/VersionStackPopover.tsx',
  '../src/client/canvas/VoiceLayerPop.tsx',
  '../src/client/canvas/WebPreviewModal.tsx',
  '../src/client/canvas/CanvasSurface.tsx',
  '../src/client/canvas/CanvasNode.tsx',
  '../src/client/canvas/BriefEditor.tsx',
  '../src/client/MilestoneBar.tsx',
  '../src/client/StudioFrame.tsx',
  '../src/client/UserCard.tsx',
  '../src/client/question-capture.tsx',
]

test('studio.ui：zh 与 en 的 key 集合逐一对应', () => {
  const zhKeys = keysOf(blockOf(UI_DICTS, 'zh'))
  const enKeys = keysOf(blockOf(UI_DICTS, 'en'))
  assert.deepEqual(enKeys, zhKeys, 'en 必须与 zh 完全同 key')
  assert.match(UI_DICTS, /export type StudioUiKey = keyof typeof zh/,
    'key 联合必须由 zh 派生（单一真值）')
  assert.match(UI_DICTS, /export const en: Record<StudioUiKey, string>/,
    'en 必须声明 Record<StudioUiKey, string> 让缺 key 成为编译错误')
})

test('studio.ui：带占位符的模板两语言占位符名一致', () => {
  const zhEntries = new Map(dictEntries(blockOf(UI_DICTS, 'zh')).map(e => [e.key, e.value]))
  const enEntries = new Map(dictEntries(blockOf(UI_DICTS, 'en')).map(e => [e.key, e.value]))
  const placeholders = (text) => [...text.matchAll(/\{(\w+)\}/g)].map(match => match[1]).sort()
  let checked = 0
  for (const [key, zhValue] of zhEntries) {
    const names = placeholders(zhValue)
    if (names.length === 0) continue
    checked += 1
    assert.deepEqual(placeholders(enEntries.get(key) ?? ''), names,
      `${key} 的中英占位符名必须一致，否则 t(key, params) 注不进去`)
  }
  assert.ok(checked >= 8, `至少应覆盖 8 条带占位符的模板，实际 ${checked}`)
})

test('bridge：注册 studio.ui 并并入 LocaleNamespaceMap，暴露 useStudioUi', () => {
  assert.match(BRIDGE, /STUDIO_UI_NAMESPACE = 'studio\.ui'/, 'namespace 必须是 studio.ui')
  assert.match(BRIDGE, /'studio\.ui': StudioUiKey/, 'studio.ui 必须并入 LocaleNamespaceMap')
  assert.match(BRIDGE, /\.register\(STUDIO_UI_NAMESPACE, \{ zh: uiZh, en: uiEn \}\)/,
    '必须一次注册 zh/en 双语字典')
  assert.match(BRIDGE, /export function useStudioUi\(\)/, '必须提供 ui hook')
  assert.match(BRIDGE, /bind\(STUDIO_UI_NAMESPACE\)/, 'ui t 必须绑定到 studio.ui namespace')
  assert.match(BRIDGE, /export type \{ StudioUiKey \}/, 'StudioUiKey 必须从 bridge 转出')
})

test('P3a：8 个低风险组件消费 useStudioUi / t', () => {
  for (const rel of UI_COMPONENTS) {
    const code = read(rel)
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/.*$/gm, '')
      // 测试项目命名约定的正则（数据模式，非展示文案）：效果验证-R<n>-T<n>
      .replace('^效果验证-R\\d+', '')
      // 旁白标题匹配正则（数据模式，非展示文案）：旁白 / 配音 / 口播 / 念白
      .replace('/旁白|配音|口播|念白|', '')
      // 宿主发送键双语核验 / 效果验证项目名正则（逻辑判据，非展示文案）
      .replace("label !== '发送消息' && label !== 'Send message'", '')
      .replace('/^效果验证-R(\\d+)-/', '')
    assert.match(code, /useStudioUi\(\)/, `${rel} 必须订阅 studio.ui 语言变化`)
    assert.match(code, /\b(?:t|uiT)\(/, `${rel} 必须经 t() 渲染文案`)
    // 防回潮：code-only 后不得残留中文（文案真值只在字典里）。
    assert.doesNotMatch(code, /[\u4e00-\u9fa5]/,
      `${rel} 不得残留中文硬编码（真值迁到 studio.ui 字典）`)
  }
})

// ===== P5a：设置字段元数据字典化（单一真值 + 双语检索）=====
const SETTINGS_META = read('../src/client/settings-field-meta.ts')
const SETTINGS_MODAL = read('../src/client/SettingsModal.tsx')

test('P5a：设置元数据 key 表存在且与字段清单对齐', () => {
  assert.match(SETTINGS_META, /SETTINGS_FIELD_LABEL_KEYS: Readonly<Record<string, StudioUiKey>>/,
    '必须有字段键 → 字典 key 表')
  assert.match(SETTINGS_META, /SETTINGS_FIELD_HINT_KEYS: Readonly<Record<string, StudioUiKey>>/,
    '必须有提示键 → 字典 key 表')
  assert.match(SETTINGS_META, /SETTINGS_PLANNED_NOTE_KEYS: Readonly<Record<string, StudioUiKey>>/,
    '必须有规划项说明 → 字典 key 表')
  assert.match(SETTINGS_META, /function zhTexts\(/, '中文真值必须由字典 zh 派生')
  assert.match(SETTINGS_META, /zhTexts\(SETTINGS_FIELD_LABEL_KEYS\)/, '标签真值来自 key 表')
  assert.match(SETTINGS_META, /zhTexts\(SETTINGS_FIELD_HINT_KEYS\)/, '提示真值来自 key 表')
  assert.doesNotMatch(SETTINGS_META, /label: '[^']*[\u4e00-\u9fa5]/, 'SETTINGS_TABS 不得再写死中文 label')
  assert.doesNotMatch(SETTINGS_META, /note: '(?!uiZh\.|setPlanned)/, '规划项 note 必须走字典 key/值')
  // 标签 key 表必须覆盖全部字段（含 language）
  for (const field of [
    'connectionStatus', 'dramaApiBase', 'dramaApiKey', 'falApiKey', 'gatewayCredential',
    'businessApiBase', 'supabaseUrl', 'supabasePublishableKey', 'defaultModel',
    'modelCapacityTier', 'defaultAspectRatio', 'defaultVideoResolution', 'defaultImageResolution',
    'defaultVideoProvider', 'maxVideoSeconds', 'maxParallel', 'theme',
    'language', 'brandPreset', 'assetDir', 'storageInfo', 'errorVisibility', 'testMode',
    'hitlStoryboard', 'plannedItems',
  ]) {
    assert.match(SETTINGS_META, new RegExp(`\\b${field}: 'setField\\w+Label'`), `${field} 必须有标签 key`)
  }
  const labelKeys = [...SETTINGS_META.matchAll(/setField\w+Label/g)].map(m => m[0])
  const zhBlock = blockOf(UI_DICTS, 'zh')
  for (const key of new Set(labelKeys)) {
    assert.match(zhBlock, new RegExp(`\\b${key}: '[^']+'`), `${key} 必须在 zh 字典里且有真值`)
  }
})

test('P5a：设置页搜索词中英并存，matchesQuery 双语命中', () => {
  const kwBlock = anyBlockOf(SETTINGS_META, 'SETTINGS_FIELD_KEYWORDS')
  for (const enWord of ['connection', 'drama', 'fal', 'gateway', 'billing', 'supabase', 'model',
    'aspect', 'resolution', 'video', 'image', 'duration', 'parallel', 'theme',
    'language', 'brand', 'storage', 'diagnostic', 'test', 'hitl', 'planned']) {
    assert.match(kwBlock, new RegExp(`\\b${enWord}\\b`), `搜索词表应含英文词 ${enWord}`)
  }
  assert.match(SETTINGS_META, /uiEn\[labelKey\]/, 'matchesQuery 必须索引英文标签')
  assert.match(SETTINGS_META, /uiEn\[hintKey\]/, 'matchesQuery 必须索引英文提示')
  assert.match(SETTINGS_META, /SETTINGS_FIELD_KEYWORDS\[fieldKey\]/, 'matchesQuery 必须索引补充词')
})

test('P5a：SettingsModal 走 t() 渲染字段标题/提示/规划项/导航', () => {
  assert.match(SETTINGS_MODAL, /useStudioUi\(\)/, '设置弹窗必须订阅 studio.ui 语言')
  assert.match(SETTINGS_MODAL, /SETTINGS_FIELD_LABEL_KEYS/, '字段标题必须按 key 取')
  assert.match(SETTINGS_MODAL, /SETTINGS_FIELD_HINT_KEYS/, '字段提示必须按 key 取')
  // 2026-12-18：规划项清单随「高级与诊断」分区撤下，不再走字典 key 渲染。
  assert.doesNotMatch(SETTINGS_MODAL, /SETTINGS_PLANNED_NOTE_KEYS/, '规划项清单不得重挂回界面')
  assert.match(SETTINGS_MODAL, /t\([^\n]*labelKey/, '导航主标题走 labelKey')
  assert.match(SETTINGS_MODAL, /t\(group\.labelKey\)/, '导航分组标题走 labelKey')
})

// ===== P5b：剩余低风险静态文案（模式口径 / 设置定位 / 剪贴板 / 暂存 / 里程碑）=====
const STAGE_CHIP = read('../src/stage-chip.ts')
const SETTINGS_FOCUS = read('../src/client/settings-focus.ts')
const LOBBY_STASH = read('../src/client/lobby-stash.ts')
const CLIPBOARD_ENV = read('../src/client/canvas/clipboard-env.ts')
const MILESTONE_BAR = read('../src/client/MilestoneBar.tsx')
const MILESTONE_CLOCK = read('../src/milestone-clock.ts')
const LOBBY_SPEC = read('../src/lobby-spec.ts')
const WORKFLOW_STAGE = read('../src/workflow-stage.ts')
const STAGE_CHIP_VIEW = read('../src/client/StageChip.tsx')
const CHAT_STRIP = read('../src/client/ChatStrip.tsx')

function stripComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
}

test('P5b：执行模式已移除 —— 模式文案 key 与 ModeSwitch 一并删除，stage-chip 不残留中文', () => {
  // 2026-12-22：执行模式（auto / confirm）已移除，ModeSwitch 组件与模式字典 key 一并删除。
  assert.match(SETTINGS_MODAL, /useStudioUi\(\)/)
  assert.doesNotMatch(SETTINGS_MODAL, /MODE_COPY_KEYS/, '设置页不得再引用模式 key 表')
  assert.doesNotMatch(SETTINGS_MODAL, /modeOption/, '设置页不得再渲染模式选项')
  assert.doesNotMatch(STAGE_CHIP, /modeShortKey/, 'stage-chip 不得再导出模式短词')
  assert.doesNotMatch(stripComments(STAGE_CHIP), /[\u4e00-\u9fa5]/,
    'stage-chip 不得残留中文硬编码')
})

test('P5b：设置定位 / 暂存 / API / 剪贴板错误走字典 key', () => {
  assert.match(SETTINGS_FOCUS, /messageKey\?: StudioUiKey/, '定位横幅携带字典 key')
  // 2026-12-18：CS-PROV-001（fal 密钥）转后台管理，深链与横幅一并撤下。
  for (const key of ['setFocusProv011', 'setFocusProv012']) {
    assert.match(SETTINGS_FOCUS, new RegExp(`messageKey: '${key}'`), `${key} 必须登记`)
  }
  assert.doesNotMatch(SETTINGS_FOCUS, /setFocusProv001/u)
  assert.match(SETTINGS_MODAL, /t\(banner\.messageKey \?\? 'setFocusBannerFallback'\)/,
    '横幅按当前语言渲染 messageKey')
  assert.match(LOBBY_STASH, /MEDIA_KIND_KEY/, '暂存超限类别名走字典 key 映射')
  assert.match(LOBBY_STASH, /studioUiT\(\)/, '暂存超限文案必须走统一非组件字典入口')
  assert.match(LOBBY_STASH, /t\('lobbyStashOversized', \{ name: file\.name, kind: t\(MEDIA_KIND_KEY\[kind\]\), limit: formatLimit\(kind\) \}\)/,
    '暂存超限文案走字典且类别名按 key 取')
  assert.match(API, /studioUiT\(\)\('apiRetryMissingTool'\)/, '重试缺工具名文案走字典')
  assert.match(API, /studioUiT\(\)\('apiSkillImportTooLarge'\)/, '技能导入 413 文案走字典')
  for (const [key, re] of [
    ['clipboardNoAssetUrl', /studioUiT\(\)\('clipboardNoAssetUrl'\)/],
    ['clipboardDownloadFailed', /studioUiT\(\)\('clipboardDownloadFailed', \{ status: response\.status \}\)/],
    ['clipboardCanvasUnavailable', /studioUiT\(\)\('clipboardCanvasUnavailable'\)/],
    ['clipboardBlobEmpty', /studioUiT\(\)\('clipboardBlobEmpty'\)/],
  ]) {
    assert.match(CLIPBOARD_ENV, re, `${key} 必须走字典`)
  }
  assert.match(CLIPBOARD_ENV, /detail: `HTTP \$\{response\.status\}`/,
    '剪贴板下载失败 detail 保留机器可读 HTTP 状态')
  for (const [name, src] of [
    ['settings-focus.ts', SETTINGS_FOCUS],
    ['lobby-stash.ts', LOBBY_STASH],
    ['api.ts', API],
    ['canvas/clipboard-env.ts', CLIPBOARD_ENV],
  ]) {
    assert.doesNotMatch(stripComments(src), /[\u4e00-\u9fa5]/,
      `${name} 不得残留中文硬编码（真值迁到 studio.ui 字典）`)
  }
})

test('P5b：里程碑组件展示文案走字典，时钟 headline 中文真值仍保留', () => {
  assert.match(MILESTONE_BAR, /useStudioUi\(\)/, 'MilestoneBar 必须订阅语言')
  for (const key of ['milestoneDone', 'milestoneOverdue', 'milestoneOverdueNoTime', 'milestoneRemaining',
    'milestoneSuffixOverdue', 'milestoneSuffixNoFilm', 'milestoneTitle']) {
    assert.match(MILESTONE_BAR, new RegExp(`t\\('${key}'`), `MilestoneBar 必须使用 ${key}`)
  }
  assert.doesNotMatch(stripComments(MILESTONE_BAR), /[\u4e00-\u9fa5]/,
    'MilestoneBar 不得残留中文硬编码')
  assert.match(MILESTONE_CLOCK, /headline: `M1 已达成/, 'milestoneState.headline 中文真值必须保留给测试')
  assert.match(MILESTONE_CLOCK, /headline: phase === 'overdue'/, '里程碑 headline 仍由纯函数产出')
})

test('P5b：首页规格数据（画幅/模型/时长/模式）与阶段名的展示真值在字典里', () => {
  const zhKeys = new Set(keysOf(blockOf(UI_DICTS, 'zh')))
  const enKeys = new Set(keysOf(blockOf(UI_DICTS, 'en')))
  const zhEntries = new Map(dictEntries(blockOf(UI_DICTS, 'zh')).map(e => [e.key, e.value]))
  const expectKeys = [
    'lobbyAspectLandscape', 'lobbyAspectPortrait', 'lobbyModelRecommended',
    'lobbyResolutionRecommended', 'lobbyDurationChipUnlocked', 'lobbyDurationChipCustom',
    'stageScript', 'stageStoryboard', 'stageLook', 'stageKeyframe', 'stageShot', 'stageFilm',
  ]
  for (const key of expectKeys) {
    assert.ok(zhKeys.has(key), `${key} 必须在 zh 字典里`)
    assert.ok(enKeys.has(key), `${key} 必须在 en 字典里`)
  }
  // 数据面只留 key，不再写死中文展示真值。
  assert.doesNotMatch(stripComments(LOBBY_SPEC), /[\u4e00-\u9fa5]/,
    'lobby-spec.ts 展示真值全部走字典 key（不得残留中文硬编码）')
  assert.match(LOBBY_SPEC, /labelKey: 'lobbyAspectLandscape'/)
  assert.match(LOBBY_SPEC, /metaKey: 'lobbyModelRecommended'/)
  assert.match(LOBBY_SPEC, /export function durationChipOf\(/)
  // 2026-12-22：执行模式已移除，模式文案 key 表与词条一并删除。
  assert.doesNotMatch(LOBBY_SPEC, /LOBBY_MODE_COPY_KEYS/, 'lobby-spec 不得再导出模式 key 表')
  assert.doesNotMatch(blockOf(UI_DICTS, 'zh'), /lobbyMode(?:Auto|Confirm)/u, 'zh 不得残留模式词条')
  assert.doesNotMatch(blockOf(UI_DICTS, 'en'), /lobbyMode(?:Auto|Confirm)/u, 'en 不得残留模式词条')
  // 组件按 key 取文案。
  assert.match(SETTINGS_MODAL, /useStudioUi\(\)/)
  assert.match(read('../src/client/LobbySpecRow.tsx'), /durationChipOf\(spec\)/)
  assert.match(read('../src/client/LobbySpecRow.tsx'), /t\(aspect\.labelKey\)/)
  // 2026-12-18：生成模型 chip 隐藏（路由只接通 H3），组件不再渲染模型三选面板。
  assert.doesNotMatch(read('../src/client/LobbySpecRow.tsx'), /lobbyModelChipLabel/,
    '首页生成模型 chip 已隐藏 —— 恢复时同步更新本断言')
  assert.doesNotMatch(read('../src/client/LobbySpecRow.tsx'), /LOBBY_MODE_COPY_KEYS/,
    '规格行不得再渲染执行模式 chip（模式已移除）')
  // 阶段名：六段 key 与中文真值同序；组件用本地化 labelKey / stage key 渲染。
  assert.match(WORKFLOW_STAGE, /WORKFLOW_STAGE_KEYS = \[[\s\S]*?'stageScript'[\s\S]*?'stageFilm'/)
  assert.match(WORKFLOW_STAGE, /export function workflowStageKey\(/)
  assert.match(WORKFLOW_STAGE, /export function workflowStateStageKey\(/)
  assert.match(read('../src/stage-chip.ts'), /labelKey: workflowStageKey\(derived\.stage\)/)
  assert.match(STAGE_CHIP_VIEW, /t\(view\.labelKey\)/, 'StageChip 阶段名走字典 key')
  assert.match(CHAT_STRIP, /t\(workflowStageKey\(stageIndex\)\)/, 'ChatStrip 阶段名走字典 key')
  assert.match(PROJECT_LIST, /t\(workflowStateStageKey\(project\.workflow\?\.state\)\)/,
    '项目卡详情阶段名走字典 key')
})

// ===== P5c：相对时间 / 项目状态 / 上下文条的展示词条走字典 =====
const RELATIVE_TIME = read('../src/relative-time.ts')
const PROJECT_STATUS = read('../src/project-status.ts')
const PROJECT_CONTEXT = read('../src/project-context.ts')
const PROJECT_ROW = read('../src/project-row.ts')
const PROJECT_CONTEXT_BAR = read('../src/client/ProjectContextBar.tsx')
const SLATE_BAR = read('../src/client/SlateBar.tsx')

test('P5c：相对时间 / 项目状态 / 上下文条字典 key 在 zh/en 齐全', () => {
  const zhKeys = new Set(keysOf(blockOf(UI_DICTS, 'zh')))
  const enKeys = new Set(keysOf(blockOf(UI_DICTS, 'en')))
  const expectKeys = [
    'relativeJustNow', 'relativeMinutesAgo', 'relativeHoursAgo', 'relativeYesterday', 'relativeDaysAgo',
    'projectStatusWaiting', 'projectStatusRunning', 'projectStatusFailed', 'projectStatusJustDone',
    'projectStatusDone', 'projectStatusIdle', 'projectStatusReady', 'projectStatusReadyWithTime',
    'projectStatusAria', 'contextUnnamedProject', 'contextShotsCount', 'contextTitleBase',
    'contextTitleUnsetPlan', 'contextTitleShots',
    // 2026-12-25：waiting 三种来源的弹框文案（待确认落地 / 关键帧待确认）。
    'projectWaitingLanding', 'projectWaitingKeyframe',
  ]
  for (const key of expectKeys) {
    assert.ok(zhKeys.has(key), `${key} 必须在 zh 字典里`)
    assert.ok(enKeys.has(key), `${key} 必须在 en 字典里`)
  }
  const zhBlock = blockOf(UI_DICTS, 'zh')
  // 中文状态词与纯函数真值同句（不另写一份漂移）。
  for (const [key, value] of [
    ['projectStatusWaiting', '待你决策'], ['projectStatusRunning', '执行中'],
    ['projectStatusFailed', '失败'], ['projectStatusJustDone', '刚刚完成'],
    ['projectStatusDone', '已完成'], ['projectStatusIdle', '空闲'],
    ['projectStatusReady', '成片已就绪'],
    ['projectWaitingLanding', '故事板已就绪，等待你确认落地'],
    ['projectWaitingKeyframe', '关键帧已提交，等待你确认关键帧'],
  ]) {
    assert.match(zhBlock, new RegExp(`\\b${key}: '${value}'`), `${key} 中文真值必须保留`)
  }
  // 2026-12-25：两条新 waiting 文案的英文侧同样齐全且不串中文。
  const enBlock = blockOf(UI_DICTS, 'en')
  assert.match(enBlock, /projectWaitingLanding: '[^']*confirm landing'/, 'projectWaitingLanding 英文文案（与 sbConfirmLand 的 landing 术语一致）')
  assert.match(enBlock, /projectWaitingKeyframe: '[^']*waiting for you to confirm'/, 'projectWaitingKeyframe 英文文案')
  assert.doesNotMatch(enBlock, /projectWaiting(?:Landing|Keyframe): '[^']*[\u4e00-\u9fff]/u, '英文侧不得残留中文')
  assert.match(zhBlock, /contextTitleBase: '\{prefix\}：\{name\}'/)
  assert.match(blockOf(UI_DICTS, 'en'), /contextTitleBase: '\{prefix\}: \{name\}'/,
    '英文标题前缀用半角冒号，不串中文全角冒号')
})

test('P5c：时间/状态纯函数保留中文真值，同时产出供 UI 按语言渲染的结构化模型', () => {
  assert.match(RELATIVE_TIME, /export type RelativeTimeKey =/)
  assert.match(RELATIVE_TIME, /export function relativeTimeModel\(/)
  for (const key of ['relativeJustNow', 'relativeMinutesAgo', 'relativeHoursAgo', 'relativeYesterday', 'relativeDaysAgo']) {
    assert.match(RELATIVE_TIME, new RegExp(`'${key}'`), `relative-time 必须产出 ${key} key`)
  }
  assert.match(RELATIVE_TIME, /export function formatRelativeTime\(/, '组件侧按当前语言渲染相对时间')
  assert.match(RELATIVE_TIME, /export function relativeTime\(iso: string, now: Date\): string \| null/,
    'relativeTime 中文真值必须保留给纯函数测试')
  // 状态胶囊 / 状态专属块
  assert.match(PROJECT_STATUS, /export const PROJECT_STATUS_LABEL_KEYS: Readonly<Record<ProjectStatusState, ProjectStatusLabelKey>>/)
  assert.match(PROJECT_STATUS, /export function projectStatusLabelKey\(state: ProjectStatusState\)/)
  assert.match(PROJECT_STATUS, /export function badgeTimeModelOf\(status: ProjectStatus, now: Date\)/)
  assert.match(PROJECT_STATUS, /export interface StatusDetail[\s\S]*?text: string/)
  assert.match(PROJECT_STATUS, /relative\?: RelativeTimeModel \| null/)
  assert.match(PROJECT_STATUS, /relativeTimeModel\(new Date\(status\.since\)\.toISOString\(\), now\)/)
  // 项目行 / 上下文条
  assert.match(PROJECT_ROW, /stageKey: WorkflowStageKey/, '项目行阶段名带字典 key')
  assert.match(PROJECT_ROW, /timeModel: RelativeTimeModel \| null/, '项目行时间带结构化读数')
  assert.match(PROJECT_ROW, /workflowStateStageKey\(project\.workflow\?\.state\)/)
  assert.match(PROJECT_ROW, /relativeTimeModel\(project\.updatedAt, now\)/)
  assert.match(PROJECT_CONTEXT, /readonly unnamed: boolean/, '上下文视图标出空项目名兜底')
  assert.match(PROJECT_CONTEXT, /export function specPartModelsOf\(/)
  assert.match(PROJECT_CONTEXT, /export function contextTitleUiOf\(/)
  assert.match(PROJECT_CONTEXT, /export function specPartsOf\(view: ProjectContextView\): string\[\]/,
    'specPartsOf 中文真值保留给既有测试')
  assert.match(PROJECT_CONTEXT, /未锁定画幅与目标时长/, 'contextTitleOf 中文真值仍保留')
  // 消费组件
  assert.match(PROJECT_LIST, /formatRelativeTime\(meta\.timeModel, uiT\)/, '项目行时间按当前语言渲染')
  assert.match(PROJECT_LIST, /uiT\(meta\.stageKey\)/, '项目行阶段按字典 key 渲染')
  assert.match(PROJECT_LIST, /projectStatusLabelKey\(status\.state\)/, '状态胶囊按 key 渲染')
  assert.match(PROJECT_LIST, /t\('projectStatusReadyWithTime'/, '成片就绪行按当前语言渲染')
  assert.match(PROJECT_LIST, /t\('projectStatusAria'/, '弹框 aria-label 按当前语言渲染')
  assert.doesNotMatch(stripComments(PROJECT_LIST), /PROJECT_STATUS_LABELS/, '组件不得直接渲染中文状态真值')
  assert.doesNotMatch(stripComments(PROJECT_LIST), /badgeTimeOf\(/, '组件不得直接用中文 badgeTimeOf')
  for (const [name, src] of [['ProjectContextBar', PROJECT_CONTEXT_BAR], ['SlateBar', SLATE_BAR]]) {
    assert.match(src, /specPartModelsOf/, `${name} 必须用结构化规格段`)
    assert.match(src, /contextTitleUiOf/, `${name} 必须用可本地化悬浮文案拼装`)
    assert.match(src, /contextTitleBase/, `${name} 悬浮标题走字典模板`)
    assert.match(src, /contextUnnamedProject/, `${name} 空项目名走字典`)
    assert.match(src, /contextShotsCount/, `${name} 建议镜数走字典`)
  }
})

// ===== P6d：残余中文白名单守卫（棘轮）=====
// 扫描范围 = src/client 全部 .ts/.tsx + 若干共享展示模块。代码层（剥注释后）仍有中文的
// 文件必须登记在白名单里并标注类别：
//   dict  —— 中文真值字典 / 文案源，切换语言后永不清理；
//   logic —— 数据模式 / 双语检索词 / CSS content / 日志 / 品牌意象（非页面文案，保留）；
//   p6a/b/c —— 尚待迁移的展示文案（迁移完成后删条目；条目还在但文件已无中文即判红）。
// 新文件写死中文未登记会直接失败，防止后续再往组件里塞中文。
const CLIENT_ROOT = new URL('../src/client/', import.meta.url)

const SHARED_DISPLAY_MODULES = [
  '../src/failure-action.ts',
  '../src/turn-notice.ts',
  '../src/turn-failure-summary.ts',
  '../src/clipboard-copy.ts',
  '../src/visual-styles.ts',
  '../src/voice-dims.ts',
  '../src/camera-moves.ts',
  '../src/skill-catalog.ts',
  '../src/style-conflicts.ts',
  '../src/conflict-report.ts',
  '../src/tool-presentation.ts',
  '../src/brand-copy.ts',
]

const RESIDUAL_WHITELIST_CATEGORIES = new Set(['dict', 'logic', 'p6a', 'p6b', 'p6c'])

const RESIDUAL_CHINESE_WHITELIST = {
  // ── 中文真值字典 / 文案源 ──
  'src/client/studio-locale-dicts.ts': 'dict',
  'src/client/studio-state-dicts.ts': 'dict',
  'src/client/studio-error-dicts.ts': 'dict',
  'src/client/studio-billing-dicts.ts': 'dict',
  'src/client/studio-ui-dicts.ts': 'dict',
  'src/brand-copy.ts': 'dict',
  // ── 非页面文案（正则 / 双语判据 / 品牌意象 / 搜索词 / CSS）──
  'src/client/AutoTestPanel.tsx': 'logic',
  'src/client/LobbySpecRow.tsx': 'logic',
  'src/client/ProjectList.tsx': 'logic',
  'src/client/brand/States.tsx': 'logic',
  'src/client/canvas/CanvasTimeline.tsx': 'logic',
  'src/client/settings-field-meta.ts': 'logic',
  'src/client/styles.ts': 'logic',
  // ── P6a：labels.ts 保留中文真值常量（组件已走 key + t）──
  'src/client/canvas/labels.ts': 'logic',
  // ── 纯函数中文真值（UI 已走字典 key，真值保留给纯函数测试 / 无 runtime 兜底）──
  'src/failure-action.ts': 'logic',
  'src/turn-notice.ts': 'logic',
  'src/turn-failure-summary.ts': 'logic',
  'src/clipboard-copy.ts': 'logic',
  // ── P6b 待迁：错误 / 状态机链路（开发者诊断与自动测试文案）──
  'src/client/experiment-runner.ts': 'p6b',
  'src/client/index.ts': 'p6b',
  'src/client/remotion-render.ts': 'p6b',
  // ── P6c：展示元数据已双语化；保留中文真值 / 内容词表 / 诊断日志 ──
  'src/client/reference-source.ts': 'logic',
  'src/client/remotion-font-inject.ts': 'logic',
  'src/visual-styles.ts': 'logic',
  'src/voice-dims.ts': 'logic',
  'src/camera-moves.ts': 'logic',
  'src/skill-catalog.ts': 'p6c',
  'src/style-conflicts.ts': 'p6c',
  'src/conflict-report.ts': 'p6c',
  'src/tool-presentation.ts': 'logic',
}

/** 代码层（剥注释后）是否含中文。 */
function hasChineseCode(src) {
  return /[\u4e00-\u9fa5]/.test(stripComments(src))
}

/** 扫描 src/client 与共享展示模块，返回「代码层含中文」的相对路径集合。 */
function scanResidualChinese() {
  const found = new Set()
  const walk = (dirUrl, prefix) => {
    for (const entry of readdirSync(dirUrl, { withFileTypes: true })) {
      if (entry.name.startsWith('.') || entry.name === 'node_modules') continue
      const rel = prefix + entry.name
      if (entry.isDirectory()) {
        walk(new URL(`${entry.name}/`, dirUrl), `${rel}/`)
        continue
      }
      if (!/\.(?:ts|tsx)$/.test(entry.name) || entry.name.endsWith('.d.ts')) continue
      const key = `src/client/${rel}`
      if (hasChineseCode(read(`../${key}`))) found.add(key)
    }
  }
  walk(CLIENT_ROOT, '')
  for (const rel of SHARED_DISPLAY_MODULES) {
    if (hasChineseCode(read(rel))) found.add(rel.replace(/^\.\.\//, ''))
  }
  return found
}

test('P6d：残余中文扫描器能识别代码层中文并忽略注释', () => {
  assert.equal(hasChineseCode("// 中文注释\nconst a = 1"), false, '行注释不算残留')
  assert.equal(hasChineseCode("/* 块注释 */\nexport const a = 1"), false, '块注释不算残留')
  assert.equal(hasChineseCode("export const a = '中文'"), true, '字符串里的中文必须被扫出')
  assert.equal(hasChineseCode('const t = `中文模板`'), true, '模板里的中文必须被扫出')
  for (const [file, category] of Object.entries(RESIDUAL_CHINESE_WHITELIST)) {
    assert.ok(RESIDUAL_WHITELIST_CATEGORIES.has(category),
      `${file} 的白名单类别 ${category} 非法（只能是 dict/logic/p6a/p6b/p6c）`)
  }
})

test('P6d：代码层残留中文必须登记白名单（新文件写死中文即红）', () => {
  const found = scanResidualChinese()
  const unregistered = [...found].filter(file => !(file in RESIDUAL_CHINESE_WHITELIST)).sort()
  assert.deepEqual(unregistered, [],
    ['以下文件出现未登记的代码层中文 —— 请迁到双语字典，或按类别登记到白名单：',
      ...unregistered.map(file => `  - ${file}`)].join('\n'))
})

test('P6d：白名单条目必须仍含中文（迁移完即删，防僵尸豁免）', () => {
  const found = scanResidualChinese()
  const stale = Object.keys(RESIDUAL_CHINESE_WHITELIST)
    .filter(file => !found.has(file))
    .sort()
  assert.deepEqual(stale, [],
    ['以下白名单条目已无代码层中文（或文件不存在）—— 请从白名单删除：',
      ...stale.map(file => `  - ${file}`)].join('\n'))
})

// ===== P6b：失败动作 / 轮末结论 / 剪贴板 / 登录与计费状态机 =====
const P6B_FAILURE = read('../src/failure-action.ts')
const P6B_NOTICE = read('../src/turn-notice.ts')
const P6B_SUMMARY = read('../src/turn-failure-summary.ts')
const P6B_CLIPBOARD = read('../src/clipboard-copy.ts')
const P6B_AUTH_STORE = read('../src/client/auth/auth-store.ts')
const P6B_BILLING_STORE = read('../src/client/billing-store.ts')
const P6B_LOGIN_MODAL = read('../src/client/auth/LoginModal.tsx')
const P6B_TURN_BAR = read('../src/client/TurnNoticeBar.tsx')
const P6B_MILESTONE = read('../src/client/MilestoneBar.tsx')
const P6B_CONTEXT_MENU = read('../src/client/canvas/CanvasContextMenu.tsx')
const P6B_ACTION_BAR = read('../src/client/canvas/NodeActionBar.tsx')
const P6B_CANVAS_NODE = read('../src/client/canvas/CanvasNode.tsx')
const P6B_SETTINGS = read('../src/client/SettingsModal.tsx')
const P6B_BILLING_PAGE = read('../src/client/BillingPage.tsx')

test('P6b：新增文案 key 在 studio.ui 中英齐全，状态机默认用户名在 studio.state', () => {
  const zhKeys = new Set(keysOf(blockOf(UI_DICTS, 'zh')))
  const enKeys = new Set(keysOf(blockOf(UI_DICTS, 'en')))
  const uiKeys = [
    'retryBadge', 'retryMenu', 'retryBar', 'retryTitle',
    'retryCostBadge', 'retryCostMenu', 'retryCostBar', 'retryCostTitle',
    'turnFailureNeedsUser', 'turnFailureAgentPending', 'turnFailureTerminal',
    'turnFailureUnknown', 'turnFailureHealed', 'turnFailureNote',
    'turnFailureNoteNoAction', 'turnFailureSeparator',
    'turnActionLogin', 'turnActionBilling', 'turnActionSettings', 'turnActionLibrary',
    'turnHintRetry', 'turnHintAskAgent', 'turnHintTranscript',
    'clipboardCopyTextLabel', 'clipboardCopyImageLabel',
    'clipboardCopiedText', 'clipboardCopiedImage', 'clipboardCopiedContent',
    'clipboardEmpty', 'clipboardNoApi', 'clipboardNotAllowed',
    'clipboardFetchFailed', 'clipboardEncodeFailed', 'clipboardWriteFailed',
    'clipboardDetailParen',
    'authNoticeApplyingUrl', 'authNoticeBrowserOpened',
    'authErrorDenied', 'authErrorNoCode', 'authErrorExchange',
    'authErrorNoUrl', 'authErrorTimeout', 'authErrorDetail',
    'billingErrorUnknown', 'billingErrorTransport', 'billingErrorPortalUnavailable',
    'billingErrorUnauthenticated', 'billingErrorPermissionDenied', 'billingErrorForbidden',
    'billingErrorInvalidArgument', 'billingErrorNotFound', 'billingErrorRateLimited',
    'billingErrorUnavailable', 'billingErrorInvalidResponse',
    'billingConflictPending', 'billingConflictExpired', 'billingConflictIdemMismatch',
    'billingConflictSubscribed', 'billingConflictNotPurchasable', 'billingConflictDefault',
    'billingNoticePaymentConfirmed', 'billingNoticeSubscriptionUpdated', 'billingNoticePollingSlow',
  ]
  for (const key of uiKeys) {
    assert.ok(zhKeys.has(key), `${key} 必须在 zh 字典里`)
    assert.ok(enKeys.has(key), `${key} 必须在 en 字典里`)
  }
  const stateZhBlock = blockOf(STATE_DICTS, 'zh')
  const stateEnBlock = blockOf(STATE_DICTS, 'en')
  assert.match(stateZhBlock, /\bauthDefaultUserName: '用户'/)
  assert.match(stateEnBlock, /\bauthDefaultUserName: 'User'/)
  // 中文真值抽检：字典与纯函数 / 状态机保持同一口径。
  const zhBlock = blockOf(UI_DICTS, 'zh')
  for (const [key, value] of [
    ['turnActionLogin', '重新登录'], ['turnHintTranscript', '详见会话转录。'],
    ['clipboardCopyTextLabel', '复制文字到剪贴板'],
    ['clipboardEmpty', '这个节点没有可复制的文字或图片。'],
    ['authErrorTimeout', '等待登录超时，请重试。'],
    ['billingConflictPending', '你已有一笔待支付的订单，请先完成支付。'],
  ]) {
    assert.match(zhBlock, new RegExp(`\\b${key}: '${value}'`), `${key} 中文真值不得漂移`)
  }
})

test('P6b：纯函数保留中文真值，同时产出供 UI 按语言渲染的 key / 模型', () => {
  assert.match(P6B_FAILURE, /export const RETRY_ACTION_KEYS:/)
  assert.match(P6B_FAILURE, /menu: 'retryMenu'/)
  assert.match(P6B_FAILURE, /menu: 'retryCostMenu'/)
  assert.match(P6B_FAILURE, /export const RETRY_ACTION_COPY:/, '中文真值必须保留给既有测试')
  assert.match(P6B_NOTICE, /TURN_NOTICE_ACTION_LABEL_KEYS/);
  assert.match(P6B_NOTICE, /export function turnNoticeHintKey\(/)
  assert.match(P6B_NOTICE, /export function turnNoticeHint\(/, '中文真值必须保留')
  assert.match(P6B_SUMMARY, /export function failureSummaryModel\(/)
  assert.match(P6B_SUMMARY, /export function formatFailureSummaryNote\(/)
  assert.match(P6B_SUMMARY, /export function failureSummaryNote\(/, '中文真值必须保留')
  assert.match(P6B_CLIPBOARD, /CLIPBOARD_LABEL_KEYS/)
  assert.match(P6B_CLIPBOARD, /export function clipboardResultModel\(/)
  assert.match(P6B_CLIPBOARD, /export function formatClipboardResult\(/)
  assert.match(P6B_CLIPBOARD, /export function clipboardResultMessage\(/, '中文真值必须保留')
})

test('P6b：auth / billing store 代码层无中文，文案以 key + 模型交给 UI', () => {
  assert.doesNotMatch(stripComments(P6B_AUTH_STORE), /[\u4e00-\u9fa5]/, 'auth-store 不得残留中文硬编码')
  assert.match(P6B_AUTH_STORE, /errorModel: AuthMessageModel \| null/)
  assert.match(P6B_AUTH_STORE, /noticeModel: AuthMessageModel \| null/)
  assert.match(P6B_AUTH_STORE, /function authMessageOf\(/)
  assert.match(P6B_AUTH_STORE, /isDefaultName:/)
  assert.doesNotMatch(stripComments(P6B_BILLING_STORE), /[\u4e00-\u9fa5]/, 'billing-store 不得残留中文硬编码')
  assert.match(P6B_BILLING_STORE, /messageKey: BillingActionErrorKey/)
  assert.match(P6B_BILLING_STORE, /messageKey: BillingNoticeKey/)
  assert.match(P6B_BILLING_STORE, /function billingTextOf\(/)
  assert.match(P6B_BILLING_STORE, /function conflictErrorKey\(/)
})

test('P6b：组件按当前语言渲染动作 / 结论 / 剪贴板 / 登录 / 计费文案', () => {
  assert.match(P6B_TURN_BAR, /failureSummaryModel\(summary\)/)
  assert.match(P6B_TURN_BAR, /formatFailureSummaryNote\(noteModel, t\)/)
  assert.match(P6B_TURN_BAR, /turnNoticeHintKey\(summary\)/)
  assert.match(P6B_TURN_BAR, /t\(TURN_NOTICE_ACTION_LABEL_KEYS\[action\.kind\]\)/)
  assert.doesNotMatch(stripComments(P6B_TURN_BAR), /action\.label/, '不得再渲染中文 label 真值')
  assert.match(P6B_MILESTONE, /formatFailureSummaryNote\(noteModel, t\)/)
  assert.match(P6B_CONTEXT_MENU, /t\(CLIPBOARD_LABEL_KEYS\[clipboardPlan\.payload\]\)/)
  assert.match(P6B_CONTEXT_MENU, /t\(RETRY_ACTION_KEYS\[retryAction\]\.menu\)/)
  assert.match(P6B_ACTION_BAR, /t\(retryKeys\.title\)/)
  assert.match(P6B_ACTION_BAR, /t\(retryKeys\.bar\)/)
  assert.match(P6B_CANVAS_NODE, /t\(retryKeys\.title\)/)
  assert.match(P6B_CANVAS_NODE, /t\('nodeFailBadge', \{ badge: t\(retryKeys\.badge\) \}\)/)
  assert.match(P6B_LOGIN_MODAL, /t\(auth\.noticeModel\.key, auth\.noticeModel\.params\)/)
  assert.match(P6B_LOGIN_MODAL, /t\(auth\.errorModel\.key, auth\.errorModel\.params\)/)
  assert.match(P6B_BILLING_PAGE, /t\(state\.actionError\.messageKey, state\.actionError\.messageParams\)/)
  assert.match(P6B_BILLING_PAGE, /t\(state\.notice\.messageKey\)/)
  assert.doesNotMatch(stripComments(P6B_BILLING_PAGE), /state\.actionError\.message\b/, '不得直出中文兜底文案')
  // 设置弹窗的存储目录块已隐藏，剪贴板文案收口由 StudioFrame 覆盖。
  assert.match(FRAME, /formatClipboardResult\(clipboardResultModel\(result\), studioUiT\(\)\)/)
})

test('登录弹窗不设注册入口，单一 Google 主 CTA 带可读禁用原因', () => {
  const modal = stripComments(P6B_LOGIN_MODAL)
  assert.doesNotMatch(modal, /role="tablist"|signup|loginTabSignUp|loginGoogleSignUp/,
    '注册占位 tab 已移除，不得复辟')
  assert.match(modal, /className="csLoginCta"/)
  assert.match(modal, /disabled=\{disabled\}/)
  assert.match(modal, /disabledReason/)
  assert.match(modal, /t\('loginTitle'\)/)
  assert.match(modal, /t\('loginFirstTimeHint'\)/)
  assert.doesNotMatch(UI_DICTS, /loginTabSignIn|loginTabSignUp|loginGoogleSignUp/,
    '注册相关字典键应随 tab 一并清理')
  const zhEntries = new Map(dictEntries(blockOf(UI_DICTS, 'zh')).map(e => [e.key, e.value]))
  const enEntries = new Map(dictEntries(blockOf(UI_DICTS, 'en')).map(e => [e.key, e.value]))
  for (const key of ['loginTitle', 'loginGoogleSignIn', 'loginAgreementRequired', 'loginUnconfiguredHint', 'loginFirstTimeHint']) {
    assert.ok(zhEntries.has(key) && enEntries.has(key), `缺失登录文案 key：${key}`)
  }
  assert.equal(zhEntries.get('userSignInLabel'), '登录', '左下角入口不应再出现「注册」')
  assert.equal(enEntries.get('userSignInLabel'), 'Sign in')
})

// ===== P6a：核心容器 StudioFrame / UserCard / question-capture / labels =====
const P6A_LABELS = read('../src/client/canvas/labels.ts')
const P6A_USER_CARD = read('../src/client/UserCard.tsx')
const P6A_QUESTION = read('../src/client/question-capture.tsx')
const P6A_CANVAS_NODE = read('../src/client/canvas/CanvasNode.tsx')
const P6A_TIMELINE = read('../src/client/canvas/CanvasTimeline.tsx')
const P6A_LAYERS = read('../src/client/canvas/LayerPanel.tsx')
const P6A_STACK = read('../src/client/canvas/VersionStackPopover.tsx')
const P6A_DETAIL = read('../src/client/canvas/NodeDetailDrawer.tsx')
const P6A_EDGES = read('../src/client/canvas/CanvasEdges.tsx')

test('P6a：labels 的类型 / 操作 / 参考角色 key 中英齐全且与中文真值一致', () => {
  const zhBlock = blockOf(UI_DICTS, 'zh')
  const enBlock = blockOf(UI_DICTS, 'en')
  for (const [key, value] of [
    ['kindImage', '图片'], ['kindVideo', '视频'], ['kindAudio', '音频'],
    ['kindSticky', '便签'], ['kindText', '文本'], ['kindPrompt', '提示'], ['kindGroup', '分组'],
    ['operationMkrVideo', '多参考视频'], ['operationLook', 'Look 图'],
    ['operationCharacterSheet', '定妆照'], ['operationSceneConcept', '概念图'],
    ['refRoleImage', '构图'], ['refRoleCharacter', '角色'], ['refRoleStyle', '风格'], ['refRoleFrame', '首末帧'],
  ]) {
    assert.match(zhBlock, new RegExp(`\\b${key}: '${value}'`), `${key} 的中文真值必须在字典`)
    assert.match(enBlock, new RegExp(`\\b${key}: '`), `${key} 的英文必须在字典`)
  }
})

test('P6a：labels 保留中文真值并暴露 key 映射 / 文案函数', () => {
  assert.match(P6A_LABELS, /export const KIND_LABEL_KEYS:/)
  assert.match(P6A_LABELS, /export function kindLabelTextOf\(/)
  assert.match(P6A_LABELS, /export const OPERATION_LABEL_KEYS:/)
  assert.match(P6A_LABELS, /export function operationLabelTextOf\(/)
  assert.match(P6A_LABELS, /export const REFERENCE_ROLE_KEYS:/)
  assert.match(P6A_LABELS, /export function referenceRoleKeyOf\(/)
  assert.match(P6A_LABELS, /export const KIND_LABEL:[\s\S]*?image: '图片'/, 'KIND_LABEL 中文真值必须保留给测试')
  assert.match(P6A_LABELS, /'mkr-video': '多参考视频'/, 'OPERATION_LABELS 中文真值必须保留')
  assert.match(P6A_LABELS, /image: '构图'/, 'REFERENCE_ROLE_SHORT 中文真值必须保留')
})

test('P6a：labels 消费点全部按当前语言渲染，不再直出中文常量', () => {
  assert.match(P6A_CANVAS_NODE, /kindLabelTextOf\(node\.kind, t\)/)
  assert.match(P6A_CANVAS_NODE, /t\(referenceRoleKeyOf\(node\.referenceRole\)\)/)
  assert.match(P6A_TIMELINE, /kindLabelTextOf\(node\.kind, t\)/)
  assert.match(P6A_LAYERS, /kindLabelTextOf\(node\.kind, t\)/)
  assert.match(P6A_STACK, /kindLabelTextOf\(version\.kind, t\)/)
  assert.match(P6A_DETAIL, /kindLabelTextOf\(node\.kind, t\)/)
  assert.match(P6A_DETAIL, /operationLabelTextOf\(node\.operationType, t\)/)
  assert.match(P6A_EDGES, /t\(OPERATION_LABEL_KEYS\[operation\] \?\? 'edgeOperationFallback'\)/)
  for (const [name, src] of [
    ['CanvasNode', P6A_CANVAS_NODE], ['CanvasTimeline', P6A_TIMELINE], ['LayerPanel', P6A_LAYERS],
    ['VersionStackPopover', P6A_STACK], ['NodeDetailDrawer', P6A_DETAIL], ['CanvasEdges', P6A_EDGES],
  ]) {
    assert.doesNotMatch(src, /\bKIND_LABELS?\b|\bOPERATION_LABELS\b|\bREFERENCE_ROLE_SHORT\b/,
      `${name} 不得再直接引中文常量表`)
  }
})

test('P6a：StudioFrame / UserCard / question-capture 订阅字典并走 key', () => {
  assert.match(FRAME, /const \{ t, snapshot \} = useStudioUi\(\)/, 'StudioFrame 必须订阅 studio.ui')
  assert.match(FRAME, /WORKFLOW_STAGE_KEYS/)
  assert.doesNotMatch(FRAME, /WORKFLOW_STAGE_LABELS/, '阶段展示名不得再直接使用中文常量')
  assert.match(FRAME, /t\('workflowStageTitle', \{/)
  assert.doesNotMatch(FRAME, /confirmAutoRunBody1/, '执行模式切换确认弹窗已随模式移除')
  assert.match(FRAME, /t\('toastContentReadable'\)/)
  assert.match(FRAME, /t\('exportFilmTitle', \{ time: new Date\(\)\.toLocaleString\(getStudioLocaleSnapshot\(\)\.active\) \}\)/)
  assert.match(FRAME, /t\(AUDIO_COMPOSITION_KEYS\[audioComposition\]\)/)
  assert.match(FRAME, /t\(MEDIA_KIND_KEYS\[kind\]\)/)

  assert.match(P6A_USER_CARD, /const \{ t: tState \} = useStudioState\(\)/)
  assert.match(P6A_USER_CARD, /const \{ t \} = useStudioUi\(\)/)
  assert.doesNotMatch(P6A_USER_CARD, /userUidValue/, '用户弹层不得再露出 UID')
  assert.match(P6A_USER_CARD, /className="csUserAccount"/, '弹层头部只显示账号标识')
  assert.match(P6A_USER_CARD, /t\('userSignInLabel'\)/)
  assert.match(P6A_USER_CARD, /t\('setNavTitle'\)/)
  assert.match(P6A_USER_CARD, /t\('userAppearanceLabel'\)/)
  // 外观设置已收进设置弹窗外观页签：用户面板不再内联主题选项与语言控件。
  assert.doesNotMatch(P6A_USER_CARD, /userThemeModeLabel/)
  assert.doesNotMatch(P6A_USER_CARD, /t\('userLanguageLabel'\)/)

  assert.match(P6A_QUESTION, /const \{ t \} = useStudioUi\(\)/)
  assert.match(P6A_QUESTION, /t\('intentChangeTitle', \{ label: field\.label \}\)/)
  assert.match(P6A_QUESTION, /t\('questionConfirmOption', \{ option: selected\[0\] \?\? '' \}\)/)
  assert.match(P6A_QUESTION, /cleanStyleOption\(option\)/)
  assert.match(P6A_QUESTION, /isRecommendedOption\(option\)/)
  assert.match(P6A_QUESTION, /selected\.join\(t\('questionMultiSeparator'\)\)/)
  assert.match(P6A_QUESTION, /noteKey: 'questionCancelled'/)
  assert.match(P6A_QUESTION, /questionKey: .*'questionParseFailed'/)
  assert.match(P6A_QUESTION, /const questionText = data\.questionKey != null \? t\(data\.questionKey\) : data\.question/)
  assert.match(P6A_QUESTION, /t\(meta\.title\)/)
})

// ===== P6c：“内容目录”仅展示层双语化（prompt / 词条中文真值保持）=====
const P6C_STYLES = read('../src/visual-styles.ts')
const P6C_CAMERA = read('../src/camera-moves.ts')
const P6C_VOICE = read('../src/voice-dims.ts')
const P6C_STYLE_PICKER = read('../src/client/canvas/StylePicker.tsx')
const P6C_BRIEF = read('../src/client/canvas/BriefEditor.tsx')
const P6C_NODE_INPUT = read('../src/client/canvas/NodeInputCard.tsx')
const P6C_FILM_SETUP = read('../src/client/canvas/FilmSetupPanel.tsx')
const P6C_VOICE_POP = read('../src/client/canvas/VoiceLayerPop.tsx')
const P6C_AUDIO_INPUT = read('../src/client/canvas/AudioInputCard.tsx')

test('P6c：视觉风格展示名英文化，但中文名 / prompt 前缀真值不动', () => {
  assert.match(P6C_STYLES, /export const VISUAL_STYLE_NAMES_EN:/)
  assert.match(P6C_STYLES, /export const STYLE_CATEGORY_EN:/)
  assert.match(P6C_STYLES, /export function styleCategoryDisplayName\(/)
  assert.match(P6C_STYLES, /export function visualStyleDisplayName\(/)
  assert.match(P6C_STYLES, /export function styleDisplayNameOf\(/)
  assert.match(P6C_STYLES, /name: '电影感'[\s\S]*?prefix: '/, '中文名与 prompt 前缀必须保留')
  assert.match(P6C_STYLE_PICKER, /styleCategoryDisplayName\(tab, snapshot\.active\)/)
  assert.match(P6C_STYLE_PICKER, /visualStyleDisplayName\(style, snapshot\.active\)/)
  assert.match(P6C_BRIEF, /visualStyleDisplayName\(found, snapshot\.active\)/)
  assert.match(P6C_NODE_INPUT, /styleDisplayNameOf\(styleId, snapshot\.active\)/)
})

test('P6c：节奏档英文 tip 齐全，面板名称 / 悬停说明按语言渲染', () => {
  const paces = [...P6C_CAMERA.matchAll(/tipEn: '([^']*)'/g)].map(m => m[1])
  assert.equal(paces.length, 5, '五档节奏都必须有英文 tipEn')
  assert.ok(paces.every(tip => tip.trim() !== ''), 'tipEn 不得为空')
  assert.match(P6C_CAMERA, /export function filmPaceLabel\(/)
  assert.match(P6C_CAMERA, /export function filmPaceTip\(/)
  assert.match(P6C_CAMERA, /return `节奏 \$\{pace\.name\}：\$\{pace\.tip\}`/, '注入前缀必须保留中文真值')
  assert.match(P6C_BRIEF, /filmPaceLabel\(found, snapshot\.active\)/)
  assert.match(P6C_FILM_SETUP, /filmPaceLabel\(entry, snapshot\.active\)/)
  assert.match(P6C_FILM_SETUP, /filmPaceTip\(entry, snapshot\.active\)/)
})

test('P6c：音色面板的生成类型 / 层名 / 维度名按语言渲染，词条真值保持中文', () => {
  assert.match(P6C_VOICE, /export function audioFnDisplayName\(/)
  assert.match(P6C_VOICE, /export function audioLayerDisplayName\(/)
  assert.match(P6C_VOICE, /export function audioDimDisplayName\(/)
  assert.match(P6C_VOICE, /words: \[[^\]]*'[^']*[\u4e00-\u9fa5]/, '词条是注入模型的内容真值，必须保持中文')
  // CV-550：音频卡从 NodeInputCard 拆到 AudioInputCard；生成类型 / 层名走字典键与
  // audioLayerDisplayName，维度名由 VoiceLayerPop 的 audioDimDisplayName 渲染。
  assert.match(P6C_AUDIO_INPUT, /const FN_LABEL_KEYS: Readonly<Record<AudioFn, StudioUiKey>>/)
  assert.match(P6C_AUDIO_INPUT, /const FN_SUB_KEYS: Readonly<Record<AudioFn, StudioUiKey>>/)
  assert.match(P6C_AUDIO_INPUT, /const fnLabel = \(fn: AudioFn\): string => t\(FN_LABEL_KEYS\[fn\]\)/)
  assert.match(P6C_AUDIO_INPUT, /audioLayerDisplayName\(layer, snapshot\.active\)/)
  assert.match(P6C_VOICE_POP, /audioDimDisplayName\(d, snapshot\.active\)/)
})

test('P6c：工具行 / 资产历史标签按语言渲染（中文真值保留）', () => {
  const TOOL_PRES = read('../src/tool-presentation.ts')
  const TOOL_ROW = read('../src/client/ToolCallRow.tsx')
  assert.match(TOOL_PRES, /const TOOL_TITLE_EN:/)
  assert.match(TOOL_PRES, /const ASSET_HISTORY_LABELS_EN:/)
  assert.match(TOOL_PRES, /export function presentationTitleOf\(/)
  assert.match(TOOL_PRES, /export function toolLabelOf\(/)
  assert.match(TOOL_ROW, /presentationTitleOf\(toolName, snapshot\.active\) \?\? nameOfBlock\(block, toolName\)/)

  const HIST = read('../src/client/canvas/HistoryDrawer.tsx')
  assert.match(HIST, /toolLabelOf\(entry\.tool, lang\)/)
  assert.match(HIST, /entryLabelOf\(entry, snapshot\.active\)/)
})

test('P6c：默认节点标题与输入框引用分组按当前语言生成', () => {
  const PROJ = read('../src/client/project-store.ts')
  assert.match(PROJ, /function nodeTitleOf\(/)
  assert.match(PROJ, /function fallbackTitleOf\(/)
  assert.match(PROJ, /t\('newStickyTitle'\)/)
  assert.match(PROJ, /studioUiT\(\)\('newIdeaTitle'\)/)
  assert.match(PROJ, /fallbackTitleOf\(title, 'localAssetDefaultTitle'\)/)
  assert.match(PROJ, /studioUiT\(\)\('frameTitle', \{ index: String\(i \+ 1\)\.padStart\(2, '0'\), time: frame\.time\.toFixed\(1\) \}\)/)
  assert.match(PROJ, /studioUiT\(\)\('styleSummaryTitle',/)

  const REF = read('../src/client/reference-source.ts')
  assert.match(REF, /studioUiT\(\)\(ASSET_KIND_KEYS\[asset\.kind\]\)/)
  assert.match(REF, /studioUiT\(\)\(LIB_CATEGORY_KEYS\[asset\.category\]\)/)
  assert.match(REF, /studioUiT\(\)\('refCandidateHintSkill'\)/)
  assert.match(REF, /section: assetSectionLabel\(\)/)
  assert.match(REF, /section: libSectionLabel\(\)/)
  assert.match(REF, /section: skillSectionLabel\(\)/)
})

test('P6c：技能广场 / 卡片 / chip 标题与摘要按语言渲染（中文真值保留）', () => {
  const CATALOG = read('../src/skill-catalog.ts')
  assert.match(CATALOG, /const SKILL_TITLE_EN:/)
  assert.match(CATALOG, /const SKILL_SUMMARY_EN:/)
  assert.match(CATALOG, /export function skillDisplayTitle\(/)
  assert.match(CATALOG, /export function skillDisplaySummary\(/)
  assert.match(CATALOG, /return SKILL_TITLE_EN\[entry\.name\] \?\? entry\.title/)
  assert.match(CATALOG, /return SKILL_SUMMARY_EN\[entry\.name\] \?\? entry\.summary/)

  const CARD = read('../src/client/SkillCard.tsx')
  const MARKET = read('../src/client/SkillMarket.tsx')
  const CHIPS = read('../src/client/ActiveSkillChips.tsx')
  const PREVIEW = read('../src/client/AssetChipPreview.tsx')
  const REF = read('../src/client/reference-source.ts')
  assert.match(CARD, /skillDisplayTitle\(entry, snapshot\.active\)/)
  assert.match(CARD, /skillDisplaySummary\(entry, snapshot\.active\)/)
  assert.match(MARKET, /skillDisplayTitle\(entry, snapshot\.active\)\.toLowerCase\(\)\.includes\(q\)/)
  assert.match(MARKET, /skillDisplayTitle\(detailEntry, snapshot\.active\)/)
  assert.match(MARKET, /skillDisplaySummary\(detailEntry, snapshot\.active\)/)
  assert.match(CHIPS, /skillDisplayTitle\(entry, snapshot\.active\)/)
  assert.match(PREVIEW, /skillDisplayTitle\(skill, snapshot\.active\)/)
  assert.match(REF, /skillDisplayTitle\(skill, lang\)/)
  assert.match(REF, /skillChipLabel\(displayTitle\)/)
  assert.match(REF, /formatSkillToken\(skill\.name, skill\.title\)/, '模型侧 token 用中文真值')
})

test('P6c：冲突提示 / 最终提示词预览按语言渲染（中文真值保留）', () => {
  const CONFLICT = read('../src/conflict-report.ts')
  const STYLE_CONFLICTS = read('../src/style-conflicts.ts')
  const TRACE = read('../src/compose-trace.ts')
  const BAR = read('../src/client/canvas/StyleHintBar.tsx')
  assert.match(STYLE_CONFLICTS, /export type ConflictDimensionId =/)
  assert.match(STYLE_CONFLICTS, /dimensionId: rule\.id/)
  assert.match(CONFLICT, /export function conflictDimensionText\(/)
  assert.match(CONFLICT, /export function conflictMessageText\(/)
  assert.match(CONFLICT, /i18n: \{ kind: 'camera-motion', locked, motion \}/)
  assert.match(TRACE, /export function composeTraceLabelOf\(/)
  assert.match(TRACE, /label: fromSpec \? '六段式正文（来自 PromptSpec）' : '你的提示词'/)
  assert.match(BAR, /conflictDimensionText\(c, snapshot\.active\)/)
  assert.match(BAR, /conflictMessageText\(c, snapshot\.active\)/)
  assert.match(BAR, /composeTraceLabelOf\(entry, snapshot\.active\)/)
  assert.match(BAR, /conflictMessageText\(dilutedInfo, snapshot\.active\)/)
})

test('P6c：点选澄清卡结算说明 / 解析失败 / 取消按当前语言渲染（中文真值保留）', () => {
  const QR = read('../src/question-result.ts')
  const QC = read('../src/client/question-capture.tsx')
  assert.match(QR, /export function questionNoteText\(/)
  assert.match(QR, /if \(note === SETTLED_NOTE\) return 'Settled'/)
  assert.match(QR, /if \(note\.startsWith\('用户的选择：'\)\)/)
  const QUESTION = read('../src/client/question-capture.tsx')
  assert.match(QUESTION, /questionNoteText\(data\.note, snapshot\.active\)/)
  assert.match(QUESTION, /noteKey != null \? t\(data\.noteKey\)/)
  assert.match(QUESTION, /noteKey: 'questionCancelled'/)
  assert.match(QUESTION, /questionKey: .*'questionParseFailed'/)
  assert.ok(QC.includes("t(data.questionKey)"), '解析失败的问题标题必须走字典 key 渲染')
})

test('P6c：remotion 渲染错误与告警按当前语言（英文界面不残留中文）', () => {
  const RENDER = read('../src/client/remotion-render.ts')
  const FONT = read('../src/client/remotion-font-inject.ts')
  assert.match(RENDER, /import \{ getStudioLocaleSnapshot \} from '\.\/studio-locale\.js'/)
  assert.match(RENDER, /This film is not supported in the current render environment/)
  assert.match(RENDER, /Render output is empty \(the encoder produced no bytes\)/)
  assert.match(RENDER, /No spot-check target frames/)
  assert.match(RENDER, /No still frames were rendered:/)
  assert.match(RENDER, /Render cancelled \(received abort signal before retry\)/)
  assert.match(RENDER, /Render failed \(\$\{kind\}\)/)
  assert.match(RENDER, /Could not probe the real duration of/)
  assert.match(RENDER, /Video tracks were corrected to the real durations probed by the browser/)
  assert.match(FONT, /import \{ getStudioLocaleSnapshot \} from '\.\/studio-locale\.js'/)
  assert.match(FONT, /Font faces not ready after waiting/)
})

test('P6c：队列提示 / 合成前预检 / 节点字数读数按语言渲染（中文真值保留）', () => {
  const QUEUE = read('../src/queue-view.ts')
  const FRAME = read('../src/client/StudioFrame.tsx')
  assert.match(QUEUE, /export function generationQueueNote\(state: GenerationQueueState \| null, lang = 'zh'\)/)
  assert.match(QUEUE, /Queue: \$\{QUEUE_LABEL_EN\[state\.active\] \?\? state\.active\} · \$\{state\.waiting\} waiting/)
  assert.match(FRAME, /generationQueueNote\(generationQueue, snapshot\.active\)/)

  const COMPOSE = read('../src/compose-selection.ts')
  const TIMELINE = read('../src/client/canvas/CanvasTimeline.tsx')
  assert.match(COMPOSE, /export function composeAudioPrecheckMessage\(/)
  assert.match(COMPOSE, /reason: 'bgm-short'/)
  assert.match(COMPOSE, /reason: 'no-audio'/)
  assert.match(TIMELINE, /composeAudioPrecheckMessage\(precheck, snapshot\.active\)/)

  const NODE_PRES = read('../src/node-presentation.ts')
  const NODE = read('../src/client/canvas/CanvasNode.tsx')
  assert.match(NODE_PRES, /export function declaredReadingsOf\(node: StudioCanvasNode, lang = 'zh'\)/)
  assert.match(NODE_PRES, /lang === 'en' \? `\$\{chars\} chars` : `\$\{chars\} 字`/)
  assert.match(NODE, /declaredReadingsOf\(node, snapshot\.active\)/)
  assert.match(NODE, /const \{ t, snapshot \} = useStudioUi\(\)/)
})

test('P6c：remotion 文字容量体检 warnings 按当前语言（英文界面不残留中文）', () => {
  const PLAN = read('../src/remotion/text-fit-plan.ts')
  const AUDIT = read('../src/remotion/text-fit-audit.ts')
  const FONTS = read('../src/remotion/fonts.ts')
  const RENDER = read('../src/client/remotion-render.ts')
  const FONT_INJECT = read('../src/client/remotion-font-inject.ts')

  // 纯函数保留中文真值：中文分支逐字仍在，默认 zh（Host / 测试零影响）。
  assert.match(PLAN, /export function textFitOverflowWarning\([\s\S]*?lang = 'zh'/)
  assert.match(PLAN, /export function textFitHeightLimitWarning\([\s\S]*?lang = 'zh'/)
  assert.match(PLAN, /if \(lang === 'en'\) return textFitOverflowWarningEn\(id, plan\)/)
  assert.match(PLAN, /function textFitOverflowWarningEn\(/, '必须提供英文溢出文案分支')
  assert.match(PLAN, /shorten the copy to \$\{chars\} characters/, '英文分支必须保留「改短到 N 字」可执行建议')
  assert.match(PLAN, /box height is only \$\{box\}/, '英文盒高提示要与中文逐条对齐')
  assert.match(PLAN, /export function textCardCapacityWarnings\([\s\S]*?\}, lang = 'zh'\)/,
    '静态合同函数也要透传 lang（默认 zh 不影响 Host 调用）')
  assert.match(PLAN, /textFitOverflowWarning\(input\.id \?\? '', plan, lang\)/)
  assert.match(PLAN, /textFitHeightLimitWarning\(input\.id \?\? '', plan, lang\)/)

  assert.match(AUDIT, /export function textFitWarnings\(entries: readonly TextFitReportEntry\[\], lang = 'zh'\)/)
  assert.match(AUDIT, /textFitOverflowWarning\(entry\.id, entry, lang\)/)
  assert.match(AUDIT, /textFitHeightLimitWarning\(entry\.id, entry, lang\)/)
  assert.match(AUDIT, /\$\{rest\} more text track\(s\) will also be clipped \(full list in report\.textFit\)\./)
  assert.match(AUDIT, /\$\{rest\} more text track\(s\) had their font size reduced to avoid clipping/)

  // fonts.ts 两条回退告警随 lang 输出英文。
  assert.match(FONTS, /export function resolveFonts\(manifest: CompositionManifest, lang = 'zh'\)/)
  assert.match(FONTS, /Font "\$\{family\}" is not bundled/)
  assert.match(FONTS, /Default font family "\$\{requested\}" is neither bundled/)

  // 客户端两个调用点把当前界面语言传下去（英文界面不残留中文）。
  assert.match(RENDER, /textFitWarnings\(textFit, getStudioLocaleSnapshot\(\)\.active\)/)
  assert.match(FONT_INJECT, /resolveFonts\(manifest, getStudioLocaleSnapshot\(\)\.active\)/)
})

test('P6c-9：首页药丸 / 脚注伪元素按语言输出，故事板骨架随 iframe lang', () => {
  const STYLES = read('../src/client/styles.ts')
  const LOCALE = read('../src/client/studio-locale.ts')
  const FRAME = read('../src/client/StudioFrame.tsx')
  const ROUTES = read('../src/routes.ts')

  // CSS 伪元素读不到 React 的 t：中文规则保留 + <html data-cs-locale> 英文分支。
  assert.match(STYLES, /content: '开始创作';/)
  assert.match(STYLES, /html\[data-cs-locale='en'\][\s\S]*?content: 'Start'/)
  assert.match(STYLES, /content: 'Enter 提交 · Shift \+ Enter 换行';/)
  assert.match(STYLES, /html\[data-cs-locale='en'\][\s\S]*?content: 'Enter to submit · Shift \+ Enter for a new line'/)

  // 唯一 DOM 写入点在 StudioFrame：随 snapshot.active 变化写 <html data-cs-locale>，
  // DD-08 守卫要求 .tsx 里真有这个字面量，不能塞进「宿主注入」白名单绕过。
  assert.match(FRAME, /document\.documentElement\.setAttribute\('data-cs-locale', snapshot\.active === 'en' \? 'en' : 'zh'\)/)
  assert.match(FRAME, /\}, \[snapshot\.active\]\)/)
  assert.doesNotMatch(LOCALE, /data-cs-locale/, 'locale 桥接层不重复写 DOM，单一写入点')

  // iframe src 带 lang，路由只认 en（其余一律中文真值）。
  assert.match(FRAME, /&lang=\$\{snapshot\.active === 'en' \? 'en' : 'zh'\}/)
  assert.match(ROUTES, /lang: requestUrl\.searchParams\.get\('lang'\) === 'en' \? 'en' : undefined/)
})
