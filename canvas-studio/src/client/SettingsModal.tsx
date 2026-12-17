/**
 * Canvas Studio 设置弹窗（浏览器半侧，自包含 UI）。
 *
 * ## 这个 app 只有一个设置入口（2026-12-14 重排）
 *
 * 画布就是这个 app 展示出来的全部功能 ⇒ 设置**只有一张脸**：左下角齿轮 →
 * 本弹窗。同一项配置**不允许在两处都能改**（旧版的主题在用户面板里还有一份
 * 切换，用户改一处、另一处显示旧值，分不清哪个是准的）。
 *
 * 分区从 7 个重排为 6 个：
 * - 连接与凭据（后端地址 / 登录态 / 密钥 + 连接状态）
 * - 模型与 AI（画布就是 app，模型是 app 的大脑 ⇒ 独立成区，不藏进「高级」）
 * - 创作默认值（用户最常改的都在这）
 * - 外观（app 级外观：主题 + 品牌配色）
 * - 存储（资产库位置 + 存储目录信息）
 * - 高级与诊断（排障开关 + 规划中项）
 *
 * 三条纪律：
 * 1. **状态角标由元数据驱动**（`settings-field-meta.ts` 的 `SETTINGS_FIELD_STATUS`），
 *    不再手写文案 —— 上一版「最大并行生成数」标着「待接入 + 本项不会生效」，
 *    而它实际是已接入的。手写的角标必然漂移。
 * 2. **能勾的必然真能执行**：没有消费方的字段（导出 3 项 / 自动保存 2 项 /
 *    关键帧 HITL / 自动重试）从界面撤下 —— 字段仍留在配置里（旧配置读得出来），
 *    但不再摆一个「勾了没反应」的开关。
 * 3. **每项写清生效范围与覆盖优先级**：用户最常见的疑问是「我改了设置为什么
 *    这次生成没变」—— 绝大多数是别的层覆盖了它。
 *
 * 密钥走凭据域（credentials.set / unset），不落明文。订阅方式照搬
 * dsh-plugin-desktop 的 DesktopSettingsSection.useScope（useSyncExternalStore）。
 */
import { DraftField } from './DraftField.js'
import {
  useEffect, useMemo, useRef, useState, useSyncExternalStore, type ChangeEvent, type ReactElement, type ReactNode,
} from 'react'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { ThemeRuntime } from '@deepseek-ai/dsh-client-ui-theme/client'
import { BRAND_PRESETS, BRAND_PRESET_IDS, type BrandPresetId } from '../brand.js'
import type { CanvasStudioConfig } from '../host-config.js'
import type { CanvasStudioCredentials, CanvasStudioModelApi, CanvasStudioSettingsScope } from './contracts.js'
import { applyBrandPreset } from './brand-inject.js'
import { MODE_COPY_KEYS } from './ModeSwitch.js'
import { ModelSettingsPanel } from './ModelSettingsPanel.js'
import { fetchStudioStorageInfo, type StudioStorageInfo } from './api.js'
import { clipboardResultModel, copyTextToClipboard, formatClipboardResult } from '../clipboard-copy.js'
import { RESOLUTION_OPTIONS, resolutionDisplay, resolutionOptionsWith } from '../resolution-display.js'
import { clipboardEnv } from './canvas/clipboard-env.js'
import { throwError } from '../error-system.js'
import '../errors/catalog.js'
// P0 国际化：外观分区的语言切换控件（数据驱动读 LocaleSnapshot.locales）。
import { setStudioLocale, useStudioLocale } from './studio-locale.js'
import { studioUiT, useStudioUi } from './studio-locale.js'
import {
  SETTINGS_FIELD_DEFAULTS,
  SETTINGS_FIELD_HINT_KEYS,
  SETTINGS_FIELD_LABEL_KEYS,
  SETTINGS_FIELD_LABELS,
  SETTINGS_FIELD_STATUS,
  SETTINGS_PLANNED_ITEMS,
  SETTINGS_PLANNED_NOTE_KEYS,
  SETTINGS_TAB_FIELDS,
  SETTINGS_TABS,
  matchesQuery,
  type SettingsFieldStatus,
  type SettingsTab,
} from './settings-field-meta.js'
import type { SettingsFocus } from './settings-focus.js'
import { GATEWAY_CREDENTIAL_REF } from '../settings-shared.js'
import type { StudioUiKey } from './studio-locale.js'

export interface SettingsModalProps {
  /** 绑定 'canvas-studio' 命名空间的 settings 作用域（各分区通用）。 */
  settingsScope: CanvasStudioSettingsScope
  /** 惰性取凭据客户端（密钥写凭据域，不落明文）。 */
  getCredentials: () => CanvasStudioCredentials | undefined
  /** 惰性取模型设置所需的 Host wire 接口（llm/settings/credentials 三域）。 */
  getModelApi: () => CanvasStudioModelApi | undefined
  /** 惰性取桌面原生目录选择器（资产库位置用）；dsh workspaces 服务未就绪时返回 undefined。 */
  getDirectoryPicker: () => { pick: () => Promise<string | null> } | undefined
  /** 桌面主题运行时（外观分区用，切换全局浅色/深色/跟随系统）。 */
  theme: ThemeRuntime
  /**
   * 深链定位目标：画布错误卡的「去设置」按钮带上下文跳进来时用
   * （落到相关分区 + 高亮那一行 + 顶部排查横幅）。没有则 undefined。
   */
  focus?: SettingsFocus | undefined
  /** 关闭弹窗（点背景 / 关闭按钮 / Esc）。 */
  onClose: () => void
}

/** 订阅 settingsScope 的响应式快照（与 DesktopSettingsSection.useScope 同构）。 */
function useScope<T>(scope: ConfigForm<T>) {
  const subscribe = useMemo(() => (listener: () => void) => scope.subscribe(listener), [scope])
  const snapshot = useMemo(() => () => scope.getSnapshot(), [scope])
  return useSyncExternalStore(subscribe, snapshot)
}

/** 主题 id → 当前语言标签。 */
function themeLabel(id: string): string {
  const t = studioUiT()
  if (id === 'light') return t('setThemeLight')
  if (id === 'dark') return t('setThemeDark')
  if (id === 'system') return t('setThemeSystem')
  return id
}

/** 状态角标：文案由元数据决定（`SETTINGS_FIELD_STATUS`），不在 JSX 里手写。 */
const STATUS_LABEL: Readonly<Record<SettingsFieldStatus, StudioUiKey>> = {
  live: 'setStatusLive',
  cond: 'setStatusCond',
  legacy: 'setStatusLegacy',
  adv: 'setStatusAdv',
}

function StatusBadge(props: { status: SettingsFieldStatus }): ReactElement {
  const { t } = useStudioUi()
  return (
    <span className={`csStatusBadge csStatusBadge-${props.status}`}>
      {t(STATUS_LABEL[props.status])}
    </span>
  )
}

/**
 * 字段外壳：标题 + 状态角标 + 控件 + 「生效范围 / 优先级」说明。
 *
 * 说明文案取自元数据（`SETTINGS_FIELD_HINTS`）—— 纯文本，不含 HTML，
 * 因此不需要在渲染侧处理标记。
 */
function FieldShell(props: {
  fieldKey: string
  children?: ReactNode
  /** 深链定位命中时给这一行加高亮。 */
  focused?: boolean
}): ReactElement {
  const { fieldKey, children, focused } = props
  const { t } = useStudioUi()
  const status = SETTINGS_FIELD_STATUS[fieldKey]
  const hintKey = SETTINGS_FIELD_HINT_KEYS[fieldKey]
  const labelKey = SETTINGS_FIELD_LABEL_KEYS[fieldKey]
  const hint = hintKey === undefined ? undefined : t(hintKey)
  const label = labelKey === undefined ? fieldKey : t(labelKey)
  return (
    <div
      className={`csField${focused === true ? ' csFieldFocused' : ''}`}
      data-field={fieldKey}
    >
      <div className="csFieldHead">
        <span className="csFieldLabel">{label}</span>
        {status !== undefined && <StatusBadge status={status} />}
      </div>
      {children}
      {hint !== undefined && <p className="csFieldHint">{hint}</p>}
    </div>
  )
}

/** 「恢复默认」按钮：把字段写回出厂值（schema default，同源常量）。 */
function ResetButton(props: { fieldKey: string; onReset: (value: string | number | boolean) => void }): ReactElement | null {
  const { t } = useStudioUi()
  const fallback = SETTINGS_FIELD_DEFAULTS[props.fieldKey]
  if (fallback === undefined) return null
  return (
    <button
      type="button"
      className="csFieldButton csFieldButtonGhost"
      onClick={() => { props.onReset(fallback) }}
    >
      {t('setRestoreDefault')}
    </button>
  )
}

/** 搜索过滤谓词（命中字段名 / 标题 / 说明 / 补充词）。 */
function useFieldFilter(query: string): (fieldKey: string) => boolean {
  return useMemo(
    () => (fieldKey: string) => matchesQuery(fieldKey, SETTINGS_FIELD_LABELS[fieldKey] ?? fieldKey, query),
    [query],
  )
}

/**
 * 连接与凭据分区。
 *
 * 除了地址与密钥，这里多了一张**连接状态卡**：把「哪些配置在生效」摆到明面上 ——
 * 业务面 / 登录 / 网关凭据都是真的在起作用的字段，但旧版界面上一个入口都没有，
 * 排查 401 / 余额 / 登录问题时无处可查。
 */
function ConnectionSection(props: {
  settingsScope: CanvasStudioSettingsScope
  getCredentials: () => CanvasStudioCredentials | undefined
  query: string
  focusFieldId: string | undefined
}): ReactElement {
  const { t } = useStudioUi()
  const { settingsScope, getCredentials, query, focusFieldId } = props
  const scope = useMemo(
    () => settingsScope.get<CanvasStudioConfig>('canvas-studio'),
    [settingsScope],
  )
  const snapshot = useScope(scope)
  const value = snapshot.value
  const base = snapshot.base as Partial<CanvasStudioConfig> | undefined
  const show = useFieldFilter(query)

  const [keyInput, setKeyInput] = useState('')
  const [falKeyInput, setFalKeyInput] = useState('')
  const [credState, setCredState] = useState<Record<string, { configured: boolean; writable: boolean }>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [falBusy, setFalBusy] = useState(false)
  const [falError, setFalError] = useState<string | null>(null)
  const [dramaSaved, setDramaSaved] = useState(false)
  const [falSaved, setFalSaved] = useState(false)

  // 一次 describe 问三个引用：Drama key / fal key / 网关令牌。
  // 网关令牌是**真正在用的 LLM 凭据**，旧版界面上完全没有它的位置 ——
  // 而 /v1/llm 的 401 恰恰来自它（不是「Drama API Key」）。
  useEffect(() => {
    if (value === undefined) return
    const refs = [value.dramaApiKey, value.falApiKey, GATEWAY_CREDENTIAL_REF]
    let cancelled = false
    const credentials = getCredentials()
    if (credentials === undefined) { setCredState({}); return }
    credentials.describe(refs)
      .then((res) => {
        if (cancelled) return
        if (!res.ok) { setCredState({}); return }
        const next: Record<string, { configured: boolean; writable: boolean }> = {}
        for (const ref of refs) {
          const view = res.value[ref]
          if (view?.configured === true) next[ref] = view
        }
        setCredState(next)
      })
      .catch(() => { if (!cancelled) setCredState({}) })
    return () => { cancelled = true }
  }, [getCredentials, value?.dramaApiKey, value?.falApiKey])

  if (value === undefined) {
    return <div className="csField">{t('firstRunLoading')}</div>
  }

  const onSaveKey = async (): Promise<void> => {
    if (keyInput.length === 0) return
    const credentials = getCredentials()
    if (credentials === undefined) { setError(t('setCredUnavailable')); return }
    setBusy(true)
    setError(null)
    try {
      const res = await credentials.set(value.dramaApiKey, keyInput)
      if (!res.ok) throwError('CS-CLIENT-ERR', { message: res.error.message })
      setKeyInput('')
      setCredState((prev) => ({ ...prev, [value.dramaApiKey]: { configured: true, writable: true } }))
      setDramaSaved(true)
      scheduleFeedback(() => { setDramaSaved(false) })
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('setKeySaveFailed'))
    } finally {
      setBusy(false)
    }
  }

  /** 清除凭据：unset 后凭据域不再有这条记录（模型面板用的是同一条通道）。 */
  const onClearKey = async (ref: string): Promise<void> => {
    const credentials = getCredentials()
    if (credentials === undefined) { setError(t('setCredUnavailable')); return }
    setBusy(true)
    setError(null)
    try {
      await credentials.unset(ref)
      setCredState((prev) => {
        const next = { ...prev }
        delete next[ref]
        return next
      })
      scheduleFeedback(() => { setError(null) })
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('setCredClearFailed'))
    } finally {
      setBusy(false)
    }
  }

  const onSaveFalKey = async (): Promise<void> => {
    if (falKeyInput.length === 0) return
    const credentials = getCredentials()
    if (credentials === undefined) { setFalError(t('setCredUnavailable')); return }
    setFalBusy(true)
    setFalError(null)
    try {
      const res = await credentials.set(value.falApiKey, falKeyInput)
      if (!res.ok) throwError('CS-CLIENT-ERR', { message: res.error.message })
      setFalKeyInput('')
      setCredState((prev) => ({ ...prev, [value.falApiKey]: { configured: true, writable: true } }))
      setFalSaved(true)
      scheduleFeedback(() => { setFalSaved(false) })
    } catch (cause) {
      setFalError(cause instanceof Error ? cause.message : t('setFalKeySaveFailed'))
    } finally {
      setFalBusy(false)
    }
  }

  const businessEnabled = value.businessApiBase.trim() !== '' && value.supabaseUrl.trim() !== ''
  const loginEnabled = value.supabaseUrl.trim() !== ''
  const gatewayReady = credState[GATEWAY_CREDENTIAL_REF]?.configured === true
  const dramaKeyReady = credState[value.dramaApiKey]?.configured === true
  const falKeyReady = credState[value.falApiKey]?.configured === true

  return (
    <>
      {show('connectionStatus') && (
        <FieldShell fieldKey="connectionStatus" focused={focusFieldId === 'connectionStatus'}>
          <div className="csStatusList">
            <div className="csStatusRow">
              <span className="csStatusName">{t('setDramaEndpoint')}</span>
              <span className="csStatusValue">{value.dramaApiBase}</span>
              <span className="csStatusTag csStatusTag-ok">{t('setConfigured')}</span>
            </div>
            <div className="csStatusRow">
              <span className="csStatusName">{t('setBusinessPlane')}</span>
              <span className="csStatusValue">{value.businessApiBase}</span>
              <span className={`csStatusTag ${businessEnabled ? 'csStatusTag-ok' : 'csStatusTag-warn'}`}>
                {businessEnabled ? t('setEnabled') : t('setDisabled')}
              </span>
            </div>
            <div className="csStatusRow">
              <span className="csStatusName">{t('setLoginSupabase')}</span>
              <span className="csStatusValue">{value.supabaseUrl}</span>
              <span className={`csStatusTag ${loginEnabled ? 'csStatusTag-ok' : 'csStatusTag-warn'}`}>
                {loginEnabled ? t('setEnabled') : t('setNotConfigured')}
              </span>
            </div>
          </div>
        </FieldShell>
      )}

      {show('dramaApiBase') && (
        <FieldShell fieldKey="dramaApiBase" focused={focusFieldId === 'dramaApiBase'}>
          <div className="csFieldRow">
            <DraftField
              value={value.dramaApiBase}
              placeholder={base?.dramaApiBase}
              onCommit={(next) => { void scope.set('dramaApiBase', next) }}
            />
            <ResetButton fieldKey="dramaApiBase" onReset={(v) => { void scope.set('dramaApiBase', String(v)) }} />
          </div>
        </FieldShell>
      )}

      {show('dramaApiKey') && (
        <FieldShell fieldKey="dramaApiKey" focused={focusFieldId === 'dramaApiKey'}>
          <div className="csFieldRow">
            <input
              className="csFieldInput"
              type="password"
              placeholder={dramaKeyReady ? t('setKeyPlaceholderSaved') : t('setKeyPlaceholderDrama')}
              value={keyInput}
              spellCheck={false}
              onChange={(event: ChangeEvent<HTMLInputElement>) => { setKeyInput(event.target.value) }}
            />
            <button
              type="button"
              className="csFieldButton"
              disabled={busy || keyInput.length === 0}
              onClick={() => { void onSaveKey() }}
            >
              {busy ? t('setSaving') : t('setSaveKey')}
            </button>
            {dramaKeyReady && (
              <button
                type="button"
                className="csFieldButton csFieldButtonGhost"
                disabled={busy}
                onClick={() => { void onClearKey(value.dramaApiKey) }}
              >
                {t('setClear')}
              </button>
            )}
            {dramaSaved && <span className="csFieldHint">{t('setSaved')}</span>}
          </div>
          {error !== null && <p className="csFieldError" role="alert">{error}</p>}
        </FieldShell>
      )}

      {show('falApiKey') && (
        <FieldShell fieldKey="falApiKey" focused={focusFieldId === 'falApiKey'}>
          <div className="csFieldRow">
            <input
              className="csFieldInput"
              type="password"
              placeholder={falKeyReady ? t('setKeyPlaceholderSaved') : t('setFalKeyPlaceholder')}
              spellCheck={false}
              value={falKeyInput}
              onChange={(event: ChangeEvent<HTMLInputElement>) => { setFalKeyInput(event.target.value) }}
            />
            <button
              type="button"
              className="csFieldButton"
              disabled={falBusy || falKeyInput.length === 0}
              onClick={() => { void onSaveFalKey() }}
            >
              {falBusy ? t('setSaving') : t('setSaveKey')}
            </button>
            {falKeyReady && (
              <button
                type="button"
                className="csFieldButton csFieldButtonGhost"
                disabled={falBusy}
                onClick={() => { void onClearKey(value.falApiKey) }}
              >
                {t('setClear')}
              </button>
            )}
            {falSaved && <span className="csFieldHint">{t('setSaved')}</span>}
          </div>
          {falError !== null && <p className="csFieldError" role="alert">{falError}</p>}
        </FieldShell>
      )}

      {show('gatewayCredential') && (
        <FieldShell fieldKey="gatewayCredential" focused={focusFieldId === 'gatewayCredential'}>
          <div className="csStatusRow">
            <span className="csStatusName">{t('setCredentialRef')}</span>
            <span className="csStatusValue">{GATEWAY_CREDENTIAL_REF}</span>
            <span className={`csStatusTag ${gatewayReady ? 'csStatusTag-ok' : 'csStatusTag-warn'}`}>
              {gatewayReady ? t('setReady') : t('setNotReady')}
            </span>
          </div>
        </FieldShell>
      )}

      {(show('businessApiBase') || show('supabaseUrl') || show('supabasePublishableKey')) && (
        <details className="csAdvanced">
          <summary>{t('setAdvancedEnv')}</summary>
          <div className="csAdvancedBody">
            {show('businessApiBase') && (
              <FieldShell fieldKey="businessApiBase" focused={focusFieldId === 'businessApiBase'}>
                <DraftField
                  value={value.businessApiBase}
                  placeholder={base?.businessApiBase}
                  onCommit={(next) => { void scope.set('businessApiBase', next) }}
                />
                <ResetButton fieldKey="businessApiBase" onReset={(v) => { void scope.set('businessApiBase', String(v)) }} />
              </FieldShell>
            )}
            {show('supabaseUrl') && (
              <FieldShell fieldKey="supabaseUrl" focused={focusFieldId === 'supabaseUrl'}>
                <DraftField
                  value={value.supabaseUrl}
                  placeholder={base?.supabaseUrl}
                  onCommit={(next) => { void scope.set('supabaseUrl', next) }}
                />
                <ResetButton fieldKey="supabaseUrl" onReset={(v) => { void scope.set('supabaseUrl', String(v)) }} />
              </FieldShell>
            )}
            {show('supabasePublishableKey') && (
              <FieldShell fieldKey="supabasePublishableKey" focused={focusFieldId === 'supabasePublishableKey'}>
                <DraftField
                  value={value.supabasePublishableKey}
                  placeholder={base?.supabasePublishableKey}
                  onCommit={(next) => { void scope.set('supabasePublishableKey', next) }}
                />
                <ResetButton fieldKey="supabasePublishableKey" onReset={(v) => { void scope.set('supabasePublishableKey', String(v)) }} />
              </FieldShell>
            )}
          </div>
        </details>
      )}
    </>
  )
}

/** 模型与 AI 分区：自实现的 provider 感知面板（见 ModelSettingsPanel）。 */
function ModelSection(props: {
  settingsScope: CanvasStudioSettingsScope
  getModelApi: () => CanvasStudioModelApi | undefined
  query: string
  focusFieldId: string | undefined
}): ReactElement {
  const { settingsScope, getModelApi, query, focusFieldId } = props
  const show = useFieldFilter(query)
  if (!show('defaultModel')) return <></>
  return (
    <FieldShell fieldKey="defaultModel" focused={focusFieldId === 'defaultModel'}>
      <ModelSettingsPanel settingsScope={settingsScope} getModelApi={getModelApi} />
    </FieldShell>
  )
}

/** 创作默认值分区：用户最常改的默认值都在这一屏。 */
function CreationSection(props: {
  settingsScope: CanvasStudioSettingsScope
  query: string
  focusFieldId: string | undefined
}): ReactElement {
  const { t } = useStudioUi()
  const { settingsScope, query, focusFieldId } = props
  const scope = useMemo(
    () => settingsScope.get<CanvasStudioConfig>('canvas-studio'),
    [settingsScope],
  )
  const snapshot = useScope(scope)
  const value = snapshot.value
  const show = useFieldFilter(query)
  if (value === undefined) return <div className="csField">{t('firstRunLoading')}</div>

  const onSeconds = (v: string): void => {
    // CR-050：清空输入（'' → Number 为 0）跳过，不把 maxVideoSeconds 写成 0。
    if (v.trim().length === 0) return
    const n = Number(v)
    if (Number.isFinite(n)) void scope.set('maxVideoSeconds', Math.min(15, Math.max(1, Math.round(n))))
  }
  const onParallel = (raw: string): void => {
    if (raw.trim().length === 0) return
    const n = Number(raw)
    if (Number.isFinite(n)) void scope.set('maxParallel', Math.min(8, Math.max(1, Math.round(n))))
  }

  return (
    <>
      {show('defaultAspectRatio') && (
        <FieldShell fieldKey="defaultAspectRatio" focused={focusFieldId === 'defaultAspectRatio'}>
          <div className="csFieldRow">
            <select
              className="csFieldSelect"
              value={value.defaultAspectRatio}
              onChange={(event: ChangeEvent<HTMLSelectElement>) => void scope.set('defaultAspectRatio', event.target.value as CanvasStudioConfig['defaultAspectRatio'])}
            >
              <option value="16:9">{t('setAspectWide')}</option>
              <option value="9:16">{t('setAspectPortrait')}</option>
              <option value="1:1">{t('setAspectSquare')}</option>
            </select>
            <ResetButton fieldKey="defaultAspectRatio" onReset={(v) => { void scope.set('defaultAspectRatio', String(v) as CanvasStudioConfig['defaultAspectRatio']) }} />
          </div>
        </FieldShell>
      )}

      {show('defaultVideoResolution') && (
        <FieldShell fieldKey="defaultVideoResolution" focused={focusFieldId === 'defaultVideoResolution'}>
          <div className="csFieldRow">
            <select
              className="csFieldSelect"
              value={resolutionDisplay(value.defaultVideoResolution).value}
              onChange={(event: ChangeEvent<HTMLSelectElement>) => void scope.set('defaultVideoResolution', event.target.value as CanvasStudioConfig['defaultVideoResolution'])}
            >
              {RESOLUTION_OPTIONS.map(option => (
                <option value={option.value} key={option.value}>
                  {option.deprecated === true ? `${option.baseText ?? ''}${t('detailResDeprecated')}` : option.text}
                </option>
              ))}
            </select>
            <ResetButton fieldKey="defaultVideoResolution" onReset={(v) => { void scope.set('defaultVideoResolution', String(v) as CanvasStudioConfig['defaultVideoResolution']) }} />
          </div>
        </FieldShell>
      )}

      {show('defaultImageResolution') && (
        <FieldShell fieldKey="defaultImageResolution" focused={focusFieldId === 'defaultImageResolution'}>
          <div className="csFieldRow">
            <select
              className="csFieldSelect"
              value={resolutionDisplay(value.defaultImageResolution).value}
              onChange={(event: ChangeEvent<HTMLSelectElement>) => void scope.set('defaultImageResolution', event.target.value as CanvasStudioConfig['defaultImageResolution'])}
            >
              {resolutionOptionsWith('image', value.defaultImageResolution).map(option => (
                <option value={option.value} key={option.value}>
                  {option.deprecated === true ? `${option.baseText ?? ''}${t('detailResDeprecated')}` : option.text}
                </option>
              ))}
            </select>
            <ResetButton fieldKey="defaultImageResolution" onReset={(v) => { void scope.set('defaultImageResolution', String(v) as CanvasStudioConfig['defaultImageResolution']) }} />
          </div>
        </FieldShell>
      )}

      {show('defaultVideoProvider') && (
        <FieldShell fieldKey="defaultVideoProvider" focused={focusFieldId === 'defaultVideoProvider'}>
          <div className="csFieldRow">
            <select
              className="csFieldSelect"
              value={value.defaultVideoProvider}
              onChange={(event: ChangeEvent<HTMLSelectElement>) => void scope.set('defaultVideoProvider', event.target.value as CanvasStudioConfig['defaultVideoProvider'])}
            >
              <option value="drama">{t('setProviderDrama')}</option>
              <option value="fal">fal H3</option>
            </select>
            <ResetButton fieldKey="defaultVideoProvider" onReset={(v) => { void scope.set('defaultVideoProvider', String(v) as CanvasStudioConfig['defaultVideoProvider']) }} />
          </div>
        </FieldShell>
      )}

      {show('maxVideoSeconds') && (
        <FieldShell fieldKey="maxVideoSeconds" focused={focusFieldId === 'maxVideoSeconds'}>
          <div className="csFieldRow">
            <input
              className="csFieldInput"
              type="number"
              min={1}
              max={15}
              value={value.maxVideoSeconds}
              onChange={(event: ChangeEvent<HTMLInputElement>) => onSeconds(event.target.value)}
            />
            <ResetButton fieldKey="maxVideoSeconds" onReset={(v) => { void scope.set('maxVideoSeconds', Number(v)) }} />
          </div>
        </FieldShell>
      )}

      {show('workflowMode') && (
        <FieldShell fieldKey="workflowMode" focused={focusFieldId === 'workflowMode'}>
          <div className="csFieldRow">
            <select
              className="csFieldSelect"
              value={value.workflowMode}
              onChange={(event: ChangeEvent<HTMLSelectElement>) => void scope.set('workflowMode', event.target.value as CanvasStudioConfig['workflowMode'])}
            >
              {/* 选项文字取自 ModeSwitch 的 MODE_COPY_KEYS —— 与画布顶部 / 首页创作台上那两枚
                  按钮说同一组词，不另写一份（两处措辞分叉时，用户会以为它们不是一回事）。 */}
              <option value="confirm">{t('modeOption', { main: t(MODE_COPY_KEYS.confirm.main), sub: t(MODE_COPY_KEYS.confirm.sub) })}</option>
              <option value="auto">{t('modeOption', { main: t(MODE_COPY_KEYS.auto.main), sub: t(MODE_COPY_KEYS.auto.sub) })}</option>
            </select>
            <ResetButton fieldKey="workflowMode" onReset={(v) => { void scope.set('workflowMode', String(v) as CanvasStudioConfig['workflowMode']) }} />
          </div>
        </FieldShell>
      )}

      {show('maxParallel') && (
        <FieldShell fieldKey="maxParallel" focused={focusFieldId === 'maxParallel'}>
          <div className="csFieldRow">
            <input
              className="csFieldInput"
              type="number"
              min={1}
              max={8}
              value={value.maxParallel}
              onChange={(event: ChangeEvent<HTMLInputElement>) => onParallel(event.target.value)}
            />
            <ResetButton fieldKey="maxParallel" onReset={(v) => { void scope.set('maxParallel', Number(v)) }} />
          </div>
        </FieldShell>
      )}
    </>
  )
}

/** 外观分区：app 级外观。主题是它**唯一**的修改位置。 */
function AppearanceSection(props: {
  settingsScope: CanvasStudioSettingsScope
  theme: ThemeRuntime
  query: string
  focusFieldId: string | undefined
}): ReactElement {
  const { t } = useStudioUi()
  const { settingsScope, theme, query, focusFieldId } = props
  const scope = useMemo(
    () => settingsScope.get<CanvasStudioConfig>('canvas-studio'),
    [settingsScope],
  )
  const snapshot = useScope(scope)
  const value = snapshot.value
  const show = useFieldFilter(query)

  // 用 useSyncExternalStore 让 React 每次渲染都拿最新 snapshot。
  // dsh 的 ThemeRuntime 不暴露 subscribe，但 setTheme 是同步的：
  //   内部 this.preference = id → this.publish() → this.snapshot 重建 → ctx.emit('theme/change')。
  // getSnapshot 每次返回最新 this.snapshot，配合 onClick 后 setSnap 强制触发重渲染。
  // 另在 rAF 兜底再读一次，兼容 dsh layout 在 theme/change 之后异步刷 body[data-ds-dark-theme] 的 race。
  const subscribe = useMemo(() => (listener: () => void) => {
    void listener
    return () => { /* ThemeRuntime 不暴露订阅；状态由 onClick 同步 setSnap 驱动 */ }
  }, [])
  const getSnapshot = useMemo(() => () => theme.getTheme(), [theme])
  const snap = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
  const [, forceTick] = useState(0)

  const select = (id: string): void => {
    theme.setTheme(id)
    forceTick((n) => n + 1)
    requestAnimationFrame(() => { forceTick((n) => n + 1) })
  }
  const options = [
    ...snap.themes.map((definition) => ({ id: definition.id, label: themeLabel(definition.id) })),
    { id: 'system', label: t('setThemeSystem') },
  ]
  const activeId = snap.preference === 'system' ? 'system' : snap.active.id

  const onBrand = (id: BrandPresetId): void => {
    applyBrandPreset(id)
    void scope.set('brandPreset', id)
  }

  // P0 国际化：语言选项数据驱动 —— 从 LocaleSnapshot.locales 读，label 是各语言
  // 自述名（中文 / English）。新增语言只要注册进 LocaleRuntime 就自动出现，无需改这里。
  const { snapshot: localeSnapshot } = useStudioLocale()
  const localeOptions = localeSnapshot.locales.map(def => ({ id: def.id, label: def.label }))
  const activeLocale = localeSnapshot.active

  if (value === undefined) return <div className="csField">{t('firstRunLoading')}</div>

  return (
    <>
      {show('theme') && (
        <FieldShell fieldKey="theme" focused={focusFieldId === 'theme'}>
          <div className="csThemeOptions">
            {options.map((opt) => (
              <button
                key={opt.id}
                type="button"
                className={activeId === opt.id ? 'csThemeOption csThemeOptionActive' : 'csThemeOption'}
                onClick={() => { select(opt.id) }}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <p className="csFieldHint">{t('setThemeCurrent', { theme: themeLabel(activeId), scheme: snap.active.colorScheme === 'dark' ? t('setThemeDark') : t('setThemeLight') })}</p>
        </FieldShell>
      )}

      {/* P0 国际化：界面语言切换。选项数据驱动（localeSnapshot.locales），
          切换走统一 setStudioLocale(id)；新增语言注册进 catalog 后此处自动多一项。 */}
      {show('language') && localeOptions.length > 0 && (
        <FieldShell fieldKey="language" focused={focusFieldId === 'language'}>
          <div className="csThemeOptions">
            {localeOptions.map(opt => (
              <button
                key={opt.id}
                type="button"
                className={activeLocale === opt.id ? 'csThemeOption csThemeOptionActive' : 'csThemeOption'}
                onClick={() => { setStudioLocale(opt.id) }}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <p className="csFieldHint">{t('setLanguageHint')}</p>
        </FieldShell>
      )}

      {show('brandPreset') && (
        <FieldShell fieldKey="brandPreset" focused={focusFieldId === 'brandPreset'}>
          <div className="csBrandSwatches">
            {BRAND_PRESET_IDS.map((id) => {
              const preset = BRAND_PRESETS[id]
              return (
                <button
                  key={id}
                  type="button"
                  title={t(preset.descriptionKey)}
                  aria-pressed={value.brandPreset === id}
                  className={value.brandPreset === id ? 'csBrandSwatch csBrandSwatchActive' : 'csBrandSwatch'}
                  onClick={() => { onBrand(id) }}
                >
                  <span className="csBrandSwatchChip" style={{ background: preset.accent }} aria-hidden="true" />
                  <span className="csBrandSwatchName">{t(preset.labelKey)}</span>
                </button>
              )
            })}
          </div>
        </FieldShell>
      )}
    </>
  )
}

/** 存储分区：资产库位置（已接通）+ 存储目录信息（从诊断区搬回来的只读块）。 */
function StorageSection(props: {
  settingsScope: CanvasStudioSettingsScope
  getDirectoryPicker: () => { pick: () => Promise<string | null> } | undefined
  query: string
  focusFieldId: string | undefined
}): ReactElement {
  const { t } = useStudioUi()
  const { settingsScope, getDirectoryPicker, query, focusFieldId } = props
  const scope = useMemo(
    () => settingsScope.get<CanvasStudioConfig>('canvas-studio'),
    [settingsScope],
  )
  const snapshot = useScope(scope)
  const value = snapshot.value
  const show = useFieldFilter(query)
  const [picking, setPicking] = useState(false)
  const [pickError, setPickError] = useState<string | null>(null)

  // dsh 官方 pickDirectory() 全平台走宿主原生 chooser（macOS→osascript /
  // Linux→Zenity、KDialog / Windows→IFileOpenDialog），返回的路径 Host 端已
  // 校验可写；用户取消返回 null。
  const onPickDirectory = async (): Promise<void> => {
    const picker = getDirectoryPicker()
    if (picker === undefined) {
      setPickError(t('firstRunNoPicker'))
      return
    }
    setPickError(null)
    setPicking(true)
    try {
      const path = await picker.pick()
      if (path === null) return // 用户取消：保持现状，弹窗不报错。
      void scope.set('assetDir', path)
    } catch (cause) {
      setPickError(cause instanceof Error ? cause.message : t('firstRunPickFailed'))
    } finally {
      setPicking(false)
    }
  }
  if (value === undefined) return <div className="csField">{t('firstRunLoading')}</div>

  return (
    <>
      {show('assetDir') && (
        <FieldShell fieldKey="assetDir" focused={focusFieldId === 'assetDir'}>
          <div className="csFieldRow">
            <DraftField
              value={value.assetDir}
              placeholder={t('firstRunAssetDirPlaceholder')}
              onCommit={(next) => { void scope.set('assetDir', next) }}
            />
            <button
              type="button"
              className="csFieldButton"
              disabled={picking}
              onClick={() => { void onPickDirectory() }}
              title={t('firstRunPickTitle')}
            >
              {picking ? t('firstRunPicking') : t('firstRunBrowse')}
            </button>
            <ResetButton fieldKey="assetDir" onReset={(v) => { void scope.set('assetDir', String(v)) }} />
          </div>
          {pickError !== null && <p className="csFieldError" role="alert">{pickError}</p>}
        </FieldShell>
      )}
      {show('storageInfo') && (
        <FieldShell fieldKey="storageInfo" focused={focusFieldId === 'storageInfo'}>
          <StorageInfoBlock />
        </FieldShell>
      )}
    </>
  )
}

/**
 * 存储目录信息块（REQ-021 R001 后续·方案 B「存储目录可见化」）。
 *
 * 为什么放诊断区：`.draft-` 点前缀目录在 macOS Finder 默认不可见、目录名无语义、
 * 备份工具可能跳过（CV-294 前已认领项目也铸这套名；现认领已就地改名，点前缀只剩
 * 未认领落点与改名失败的回退目录）—— 这是数据安全相关的可观察性缺口。信息块把
 * 「存储根在哪、draft 堆积了多少、哪个项目落在哪个目录」变成可读的，每行带
 * 「复制路径」；块尾固定文案给备份/网盘同步的明确指引。
 *
 * 数据来自只读路由 `GET /canvas-studio/storage-info`（api.fetchStudioStorageInfo）。
 * 挂载即拉一次，不轮询 —— 目录构成变化低频，需要新数据重开设置页即可。
 *
 * 2026-12-14：这块从「诊断」分区搬到「存储」分区 —— 它讲的就是存储，
 * 放在排障区是错位（同一轮重排的 P-7）。
 */
function StorageInfoBlock(): ReactElement {
  const { t } = useStudioUi()
  const [info, setInfo] = useState<StudioStorageInfo | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [copiedPath, setCopiedPath] = useState<string | null>(null)
  const [copyError, setCopyError] = useState<string | null>(null)
  useEffect(() => {
    let alive = true
    fetchStudioStorageInfo()
      .then((value) => { if (alive) setInfo(value) })
      .catch((cause: unknown) => {
        if (alive) setLoadError(cause instanceof Error ? cause.message : t('setStorageReadFailed'))
      })
    return () => { alive = false }
  }, [])
  const onCopy = async (path: string): Promise<void> => {
    const result = await copyTextToClipboard(path, clipboardEnv())
    if (result.ok) {
      setCopyError(null)
      setCopiedPath(path)
      scheduleFeedback(() => { setCopiedPath(null) }, 2000)
      return
    }
    setCopiedPath(null)
    setCopyError(formatClipboardResult(clipboardResultModel(result), t))
  }
  return (
    <div className="csStorageInfo">
      {loadError !== null && <p className="csFieldHint" role="alert">{t('setStorageReadFailedDetail', { error: loadError })}</p>}
      {info === null && loadError === null && <p className="csFieldHint">{t('setReading')}</p>}
      {info !== null && (
        <>
          <div className="csFieldRow">
            <code>{t('setStorageRoot', { root: info.root })}</code>
            <button
              type="button"
              className="csFieldButton"
              onClick={() => { void onCopy(info.root) }}
            >
              {copiedPath === info.root ? t('setCopied') : t('skillCopyPath')}
            </button>
          </div>
          <p className="csFieldHint">
            {t('setDraftPile', { empty: info.drafts.empty, nonEmpty: info.drafts.nonEmpty, total: info.drafts.total })}
          </p>
          {info.projects.length > 0 ? (
            info.projects.map((entry) => {
              const path = `${info.projectsDir}/${entry.dirBasename}`
              return (
                <div className="csFieldRow" key={`${entry.name}→${entry.dirBasename}`}>
                  <code>{entry.name} → {entry.dirBasename}</code>
                  <button
                    type="button"
                    className="csFieldButton"
                    onClick={() => { void onCopy(path) }}
                  >
                    {copiedPath === path ? t('setCopied') : t('skillCopyPath')}
                  </button>
                </div>
              )
            })
          ) : (
            <p className="csFieldHint">{t('setNoProjects')}</p>
          )}
          {copyError !== null && <p className="csFieldHint" role="alert">{copyError}</p>}
        </>
      )}
    </div>
  )
}

/** 高级与诊断分区：排障开关 + 规划中项清单。 */
function DiagnosticsSection(props: {
  settingsScope: CanvasStudioSettingsScope
  query: string
  focusFieldId: string | undefined
}): ReactElement {
  const { t } = useStudioUi()
  const { settingsScope, query, focusFieldId } = props
  const scope = useMemo(
    () => settingsScope.get<CanvasStudioConfig>('canvas-studio'),
    [settingsScope],
  )
  const snapshot = useScope(scope)
  const value = snapshot.value
  const show = useFieldFilter(query)
  if (value === undefined) return <div className="csField">{t('firstRunLoading')}</div>
  const revealAll = value.errorVisibility === 'all'

  return (
    <>
      {show('errorVisibility') && (
        <FieldShell fieldKey="errorVisibility" focused={focusFieldId === 'errorVisibility'}>
          <label className="csToggle">
            <input
              type="checkbox"
              checked={revealAll}
              onChange={(event: ChangeEvent<HTMLInputElement>) =>
                void scope.set('errorVisibility', event.target.checked ? 'all' : 'audience')}
            />
            <span>{t('setShowAllErrors')}</span>
          </label>
        </FieldShell>
      )}

      {show('testMode') && (
        <FieldShell fieldKey="testMode" focused={focusFieldId === 'testMode'}>
          <label className="csToggle">
            <input
              type="checkbox"
              checked={value.testMode}
              onChange={(event: ChangeEvent<HTMLInputElement>) =>
                void scope.set('testMode', event.target.checked)}
            />
            <span>{t('setShowAutoTest')}</span>
          </label>
        </FieldShell>
      )}

      {show('hitlStoryboard') && (
        <FieldShell fieldKey="hitlStoryboard" focused={focusFieldId === 'hitlStoryboard'}>
          <div className="csNoteBlock">
            {t('setHitlAlwaysOnBefore')}<b>{t('setHitlAlwaysOnStrong')}</b>{t('setHitlAlwaysOnAfter')}
          </div>
        </FieldShell>
      )}

      {show('plannedItems') && (
        <FieldShell fieldKey="plannedItems" focused={focusFieldId === 'plannedItems'}>
          <details className="csAdvanced">
            <summary>{t('setPlannedSummary', { count: SETTINGS_PLANNED_ITEMS.length })}</summary>
            <div className="csAdvancedBody">
              {SETTINGS_PLANNED_ITEMS.map((item) => {
                const noteKey = SETTINGS_PLANNED_NOTE_KEYS[item.key]
                return (
                  <div className="csPlannedRow" key={item.key}>
                    <span className="csPlannedKey">{item.key}</span>
                    <span className="csPlannedNote">{noteKey === undefined ? item.note : t(noteKey)}</span>
                  </div>
                )
              })}
            </div>
          </details>
        </FieldShell>
      )}
    </>
  )
}

/**
 * Render the Canvas Studio settings popup —— 这个 app 唯一的设置面。
 *
 * 左侧 6 分区导航（带各分区命中数）+ 右侧内容列；顶部是搜索框。
 * 错误卡跳进来时（focus）直接落到相关分区、高亮那一行并显示排查横幅。
 */
export function SettingsModal(props: SettingsModalProps): ReactElement {
  const { t } = useStudioUi()
  const { settingsScope, getCredentials, getModelApi, getDirectoryPicker, theme, focus, onClose } = props
  const [activeTab, setActiveTab] = useState<SettingsTab>(focus?.tab ?? 'conn')
  const [query, setQuery] = useState('')
  const [banner, setBanner] = useState<SettingsFocus | undefined>(undefined)
  const contentRef = useRef<HTMLDivElement>(null)

  // Esc 关闭弹窗。
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => { if (event.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => { window.removeEventListener('keydown', onKey) }
  }, [onClose])
  // UI-11：卸载时清掉所有瞬时反馈计时器。
  useEffect(() => clearFeedbackTimers, [])

  // 深链定位：带上下文跳进来（错误卡「去设置」）⇒ 落到对应分区 + 显示横幅。
  useEffect(() => {
    if (focus === undefined) return
    setActiveTab(focus.tab)
    setBanner(focus)
  }, [focus])
  // 定位行：分区切换后内容才在 DOM 里，下一帧再滚。
  useEffect(() => {
    if (banner?.fieldId === undefined) return
    const el = contentRef.current?.querySelector(`[data-field="${banner.fieldId}"]`)
    el?.scrollIntoView({ block: 'center' })
  }, [banner, activeTab])

  const filter = useFieldFilter(query)
  const counts = SETTINGS_TABS.map((tab) => ({
    tab,
    count: SETTINGS_TAB_FIELDS[tab.id].filter((key) => filter(key)).length,
  }))
  const focusFieldId = banner?.tab === activeTab ? banner.fieldId : undefined

  const renderPanel = (): ReactElement => {
    if (activeTab === 'conn') {
      return (
        <ConnectionSection
          settingsScope={settingsScope}
          getCredentials={getCredentials}
          query={query}
          focusFieldId={focusFieldId}
        />
      )
    }
    if (activeTab === 'model') {
      return (
        <ModelSection
          settingsScope={settingsScope}
          getModelApi={getModelApi}
          query={query}
          focusFieldId={focusFieldId}
        />
      )
    }
    if (activeTab === 'create') {
      return (
        <CreationSection settingsScope={settingsScope} query={query} focusFieldId={focusFieldId} />
      )
    }
    if (activeTab === 'look') {
      return (
        <AppearanceSection settingsScope={settingsScope} theme={theme} query={query} focusFieldId={focusFieldId} />
      )
    }
    if (activeTab === 'store') {
      return (
        <StorageSection
          settingsScope={settingsScope}
          getDirectoryPicker={getDirectoryPicker}
          query={query}
          focusFieldId={focusFieldId}
        />
      )
    }
    return (
      <DiagnosticsSection settingsScope={settingsScope} query={query} focusFieldId={focusFieldId} />
    )
  }

  return (
    // 遮罩关闭按「按下起点」判定：拖选文本越过边界松手时 click 会落在遮罩上，
    // 用 onClick 会误关弹窗。与 ConfirmDialog 同一套词汇。
    <div
      className="csSettingsBackdrop"
      role="presentation"
      onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}
    >
      <div
        className="csSettingsModal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="cs-settings-title"
        onClick={(event) => { event.stopPropagation() }}
      >
        {/* 左侧导航栏 */}
        <nav className="csNav">
          <div className="csNavTitle" id="cs-settings-title">{t('setNavTitle')}</div>
          <div className="csNavSub">{t('setNavSub')}</div>
          <div className="csNavList">
            {counts.map(({ tab, count }) => (
              <button
                key={tab.id}
                type="button"
                className={activeTab === tab.id ? 'csNavCell csNavCellActive' : 'csNavCell'}
                aria-current={activeTab === tab.id ? 'true' : undefined}
                onClick={() => { setActiveTab(tab.id) }}
              >
                <span className="csNavLabel">{t(tab.labelKey)}</span>
                <span className="csNavCount">{query.trim() === '' ? count : (count > 0 ? count : '—')}</span>
              </button>
            ))}
          </div>
        </nav>

        {/* 右侧内容区 */}
        <div className="csContent">
          <div className="csContentHeader">
            <div className="csContentTitle">
              <div className="csContentHeading">{t(SETTINGS_TABS.find((tab) => tab.id === activeTab)?.labelKey ?? 'setTabConnLabel')}</div>
              <div className="csContentSub">{t(SETTINGS_TABS.find((tab) => tab.id === activeTab)?.subKey ?? 'setTabConnSub')}</div>
            </div>
            <div className="csContentActions">
              <input
                className="csSearchInput"
                type="search"
                value={query}
                placeholder={t('setSearchPlaceholder')}
                aria-label={t('setSearchAria')}
                onChange={(event: ChangeEvent<HTMLInputElement>) => { setQuery(event.target.value) }}
              />
              <button className="csClose" aria-label={t('setClose')} onClick={onClose}>
                <span className="csCloseIcon">×</span>
              </button>
            </div>
          </div>
          <div className="csContentOptions" ref={contentRef}>
            {banner !== undefined && banner.tab === activeTab && (
              <div className="csFocusBanner" role="status">
                <span>{t(banner.messageKey ?? 'setFocusBannerFallback')}</span>
                <button
                  type="button"
                  className="csFieldButton csFieldButtonGhost"
                  onClick={() => { setBanner(undefined) }}
                >
                  {t('setGotIt')}
                </button>
              </div>
            )}
            {renderPanel()}
          </div>
        </div>
      </div>
    </div>
  )
}

/**
 * UI-11：所有「已保存 / 已复制」这类瞬时反馈共用一个计时器集合，
 * 设置弹窗卸载时统一清掉 —— 不再出现弹窗关了定时器还在 fire 的残留。
 */
const FEEDBACK_TIMERS = new Set<number>()

function scheduleFeedback(fn: () => void, ms = 2500): void {
  const id = window.setTimeout(() => { FEEDBACK_TIMERS.delete(id); fn() }, ms)
  FEEDBACK_TIMERS.add(id)
}

function clearFeedbackTimers(): void {
  for (const id of FEEDBACK_TIMERS) window.clearTimeout(id)
  FEEDBACK_TIMERS.clear()
}
