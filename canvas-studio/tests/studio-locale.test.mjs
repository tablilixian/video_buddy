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
import { readFileSync } from 'node:fs'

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

test('设置弹窗：外观分区有数据驱动的语言切换控件', () => {
  const modal = read('../src/client/SettingsModal.tsx')
  const meta = read('../src/client/settings-field-meta.ts')
  assert.match(modal, /useStudioLocale\(\)/, '外观分区必须订阅 locale 快照')
  assert.match(modal, /localeSnapshot\.locales\.map/,
    '语言选项必须从 snapshot.locales 数据驱动，不写死 zh/en（新增语言自动出现）')
  assert.match(modal, /setStudioLocale\(opt\.id\)/, '点击必须走统一切换入口')
  assert.match(modal, /import \{ setStudioLocale, useStudioLocale \}/, '必须接 bridge')
  assert.match(meta, /look: \[[^\]]*'language'/, 'language 必须登记在外观分区字段表（计数/搜索）')
  assert.match(meta, /language: '界面语言'/, '必须有字段标签')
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
  '../src/client/canvas/StylePicker.tsx',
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
    assert.match(code, /useStudioUi\(\)/, `${rel} 必须订阅 studio.ui 语言变化`)
    assert.match(code, /\bt\(/, `${rel} 必须经 t() 渲染文案`)
    // 防回潮：code-only 后不得残留中文（文案真值只在字典里）。
    assert.doesNotMatch(code, /[\u4e00-\u9fa5]/,
      `${rel} 不得残留中文硬编码（真值迁到 studio.ui 字典）`)
  }
})
