/**
 * 错误码 → 设置页定位目标（纯函数）。
 *
 * 背景：画布就是这个 app 的全部界面 ⇒ 设置**只有一个入口**（左下角齿轮 →
 * 设置弹窗）。错误卡上的「去设置」按钮因此**不是第二个设置面**，而是
 * 「带着上下文跳进同一个设置面」—— 直接落到相关分区并高亮那一行。
 *
 * 为什么要有这张表：错误码有 92 条，绝大多数与设置无关（终态错误、业务错误）。
 * 只把**处置动作确实是改设置**的那几条列出来，其余一律不定位 —— 跳到一个
 * 不相干的分区，比不跳更让人困惑。
 */
import type { SettingsTab } from './settings-field-meta.js'
import type { StudioUiKey } from './studio-ui-dicts.js'

/** 设置弹窗的定位目标。 */
export interface SettingsFocus {
  /** 落到的分区。 */
  tab: SettingsTab
  /** 高亮的字段键（schema 字段名）。 */
  fieldId?: string
  /** 顶部横幅文案的字典 key（说明「为什么把你带到这里」）。 */
  messageKey?: StudioUiKey
}

/**
 * 错误码 → 定位目标。
 *
 * 只收「处置动作确实是改设置」的错误码：
 * - `CS-PROV-001`：fal 密钥没配 ⇒ 去「连接与凭据」填 fal 密钥；
 * - `CS-PROV-011 / CS-PROV-012`：没有可用供应商 ⇒ 去「创作默认值」看默认供应商。
 *
 * 余额不足（`CS-BILL-001/002`）**不定位** —— 它的处置是充值（订阅页），
 * 不是改设置；把它带进设置页是误导。探针额度（`CS-RENDER-PROBE`）同理。
 */
const FOCUS_BY_CODE: Readonly<Record<string, SettingsFocus>> = {
  'CS-PROV-001': {
    tab: 'conn',
    fieldId: 'falApiKey',
    messageKey: 'setFocusProv001',
  },
  'CS-PROV-011': {
    tab: 'create',
    fieldId: 'defaultVideoProvider',
    messageKey: 'setFocusProv011',
  },
  'CS-PROV-012': {
    tab: 'create',
    fieldId: 'defaultVideoProvider',
    messageKey: 'setFocusProv012',
  },
}

/**
 * 由错误码算出设置页定位目标。
 *
 * 没有码 / 码不在表里 ⇒ 返回 `undefined`（打开设置弹窗但不定位到任何一行）。
 */
export function settingsFocusForCode(code: string | undefined): SettingsFocus | undefined {
  if (code === undefined || code === '') return undefined
  return FOCUS_BY_CODE[code]
}
