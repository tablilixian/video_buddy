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
