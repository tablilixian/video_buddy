/**
 * Canvas Studio 的 locale 桥接层：把 upstream `LocaleRuntime` 接进本插件 UI。
 *
 * 为什么不自建 i18n：`@deepseek-ai/dsh-client-locale` 已提供完整的语言目录、
 * 偏好持久化、浏览器语言探测、fallback 链（终止于 en）与设置页切换入口。
 * 本模块只做两件事：
 *  1. 在 client fiber 里注册本插件的两个字典 namespace（zh/en 一次注册，类型锁对齐）；
 *     - `studio.common`：欢迎屏 / 品牌（P0）
 *     - `studio.state` ：三态 / 账号 / 加载 / 错误卡（P1）
 *  2. 把 runtime 的 getSnapshot/subscribe 暴露成 `useSyncExternalStore` 三件套，
 *     让任意深度的 React 组件 subscribing 语言变化并重渲染。
 *
 * 为什么照搬 `confirm.ts` / `render-progress.ts` 的模块级 store 形态：
 * 组件经 `useStudio()` 从 inject hooks 舱拿 ctx，但更多组件拿不到 ctx（工具行、
 * 画布子组件等）。模块级单例让「任意深度组件一行 hook 读到当前语言」成立，
 * 与仓库现有跨组件状态范式完全一致。runtime 是启动期单例，注册一次即可。
 *
 * 渲染新鲜度：LocaleRuntime 在每次语言/字典变更时 bump `revision` 并通知
 * subscribe；`bind()` 返回的 t 读取调用时的 active locale。组件订阅 revision
 * 触发重渲染后调用 t 即为新语言文案（与框架 renderer 的 (ns, revision) 派生同构）。
 */
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type { LocaleSnapshot, TranslateNS } from '@deepseek-ai/dsh-client-locale/client'
import { useSyncExternalStore } from 'react'
import { en, zh, type StudioCommonKey } from './studio-locale-dicts.js'
import { en as stateEn, zh as stateZh, type StudioStateKey } from './studio-state-dicts.js'

/** 欢迎屏 / 品牌文案 namespace（P0）。 */
export const STUDIO_LOCALE_NAMESPACE = 'studio.common' as const
/** 三态 / 账号 / 加载 / 错误卡文案 namespace（P1）。 */
export const STUDIO_STATE_NAMESPACE = 'studio.state' as const

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Canvas Studio 欢迎屏与品牌文案。 */
    'studio.common': StudioCommonKey
    /** Canvas Studio 三态 / 账号 / 加载 / 错误卡文案。 */
    'studio.state': StudioStateKey
  }
}

export type StudioTranslate = TranslateNS<typeof STUDIO_LOCALE_NAMESPACE>
export type StudioStateTranslate = TranslateNS<typeof STUDIO_STATE_NAMESPACE>

type Listener = () => void

/** 启动期安装的 runtime；未安装时（纯 Host 进程 / 单测）走 zh 兜底。 */
let runtime: {
  getSnapshot(): LocaleSnapshot
  subscribe(fn: () => void): () => void
  bind(ns: 'studio.common'): StudioTranslate
  bind(ns: 'studio.state'): StudioStateTranslate
  setLocale(id: string): void
} | undefined

/** 未安装时供 SSR / 测试使用的稳定快照，避免 useSyncExternalStore 抖动。 */
const FALLBACK_SNAPSHOT: LocaleSnapshot = Object.freeze({
  active: 'zh',
  locales: Object.freeze([]),
  revision: 0,
})

/** 通用兜底 t：从给定字典原文取值，占位符按 {name} 规则替换。 */
function fallbackTOf(dict: Record<string, string>) {
  return ((key: string, params?: Record<string, unknown>) => {
    const template = dict[key] ?? key
    if (params === undefined) return template
    return template.replace(/\{(\w+)\}/g, (match, name: string) =>
      name in params ? String(params[name]) : match)
  })
}

const FALLBACK_T = fallbackTOf(zh as Record<string, string>) as StudioTranslate
const FALLBACK_STATE_T = fallbackTOf(stateZh as Record<string, string>) as StudioStateTranslate

/**
 * 在 client fiber 内安装 locale：注册字典 + 缓存 runtime。
 * 两个 namespace 一次注册完；LocaleRuntime 对同名 (ns, locale) 重复注册会抛错，
 * 故由调用方的 ctx.effect 保证只装一次。返回 disposer 供释放。
 * @param ctx - 已 inject `locale` 的 client context。
 */
export function installStudioLocale(ctx: ClientContext): () => void {
  const installed = ctx.locale
  installed.register(STUDIO_LOCALE_NAMESPACE, { zh, en })
  installed.register(STUDIO_STATE_NAMESPACE, { zh: stateZh, en: stateEn })
  runtime = installed
  return () => {
    if (runtime === installed) runtime = undefined
  }
}

/** `useSyncExternalStore` 的 subscribe：语言/字典变更时通知组件重渲染。 */
export function subscribeStudioLocale(listener: Listener): () => void {
  return runtime?.subscribe(listener) ?? (() => {})
}

/** `useSyncExternalStore` 的 getSnapshot：返回含 revision 的不可变快照。 */
export function getStudioLocaleSnapshot(): LocaleSnapshot {
  return runtime?.getSnapshot() ?? FALLBACK_SNAPSHOT
}

/** 当前 common t：绑定一次、读取调用时的 active locale（stable identity）。 */
export function studioT(): StudioTranslate {
  return runtime?.bind(STUDIO_LOCALE_NAMESPACE) ?? FALLBACK_T
}

/** 当前 state t：三态 / 错误卡等文案（stable identity）。 */
export function studioStateT(): StudioStateTranslate {
  return runtime?.bind(STUDIO_STATE_NAMESPACE) ?? FALLBACK_STATE_T
}

/**
 * 切换当前语言（设置页语言控件调用）。
 *
 * 数据驱动：传入的是 `LocaleSnapshot.locales` 里的 locale id，新增语言只要
 * 注册进 catalog 就会出现在选项里、走同一入口切换 —— 无需改本函数。
 * 未安装 runtime（纯 Host / 单测）时静默 no-op，不让设置控件抛错。
 * @param id - 已注册语言的 BCP 47 风格 id（如 'zh' / 'en'）。
 */
export function setStudioLocale(id: string): void {
  runtime?.setLocale(id)
}

/**
 * 组件侧 hook（欢迎屏 / 品牌）：订阅语言变化并返回 common 的 t。
 */
export function useStudioLocale(): { t: StudioTranslate; snapshot: LocaleSnapshot } {
  const snapshot = useSyncExternalStore(
    subscribeStudioLocale,
    getStudioLocaleSnapshot,
    getStudioLocaleSnapshot,
  )
  return { t: studioT(), snapshot }
}

/**
 * 组件侧 hook（三态 / 账号 / 加载 / 错误卡）：订阅语言变化并返回 state 的 t。
 */
export function useStudioState(): { t: StudioStateTranslate; snapshot: LocaleSnapshot } {
  const snapshot = useSyncExternalStore(
    subscribeStudioLocale,
    getStudioLocaleSnapshot,
    getStudioLocaleSnapshot,
  )
  return { t: studioStateT(), snapshot }
}
