/**
 * Canvas Studio 设置弹窗（浏览器半侧，自包含 UI）。
 *
 * ## 这个 app 只有一个设置入口（2026-12-14 重排，2026-12-18 视觉重排）
 *
 * 画布就是这个 app 展示出来的全部功能 ⇒ 设置**只有一张脸**：用户面板内「设置」行
 * → 本弹窗。同一项配置**不允许在两处都能改**：外观（亮暗模式）留在用户面板，
 * 界面语言只在「通用」页切换，本弹窗不保留「外观」页签。
 *
 * 分区收敛为 3 个：
 * - 通用（默认）：界面语言（可切换）/ 资产库位置（可编辑 + 原生目录选择器）；
 * - 外观：亮暗模式（用户面板「外观」行的跳转目标，同一项只在这里改）；
 * - 创作默认值（用户最常改的都在这）。
 * 连接与凭据 / 存储 / 高级与诊断三个分区的入口与内容一并撤下 —— 字段仍留在
 * schema（旧配置读得出来），只是不再摆可编辑入口；存储目录诊断块已从界面隐藏。
 *
 * 视觉结构（参考桌面设置页）：左侧浅灰导航栏（顶部搜索 + 分组标题 + 图标导航项），
 * 右侧页面标题 + 分组白色卡片；卡片内每行「标题 / 说明在左、控件在右」。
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
import type { CanvasStudioConfig } from '../host-config.js'
import type { CanvasStudioCredentials, CanvasStudioModelApi, CanvasStudioSettingsScope } from './contracts.js'
import { RESOLUTION_OPTIONS, resolutionDisplay, resolutionOptionsWith } from '../resolution-display.js'
import { MODEL_CAPACITY_TIER_IDS, normalizeModelCapacityTier, type ModelCapacityTier } from '../model-capacity.js'
import { setStudioLocale, useStudioLocale, useStudioUi } from './studio-locale.js'
import {
  SETTINGS_FIELD_DEFAULTS,
  SETTINGS_FIELD_HINT_KEYS,
  SETTINGS_FIELD_LABEL_KEYS,
  SETTINGS_FIELD_LABELS,
  SETTINGS_FIELD_STATUS,
  SETTINGS_NAV_GROUPS,
  SETTINGS_TAB_FIELDS,
  SETTINGS_TABS,
  matchesQuery,
  type SettingsFieldStatus,
  type SettingsTab,
} from './settings-field-meta.js'
import type { SettingsFocus } from './settings-focus.js'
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
  /** 桌面主题运行时（外观页签：浅色 / 深色 / 跟随系统）。 */
  theme: ThemeRuntime
  /** 订阅全局主题变化（宿主 theme/change）。 */
  subscribeTheme: (listener: () => void) => () => void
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

/** 状态角标：文案由元数据决定（`SETTINGS_FIELD_STATUS`），不在 JSX 里手写。 */
const STATUS_LABEL: Readonly<Record<SettingsFieldStatus, StudioUiKey>> = {
  live: 'setStatusLive',
  cond: 'setStatusCond',
  legacy: 'setStatusLegacy',
  adv: 'setStatusAdv',
}

/** 模型能力三档的按钮文案 key。 */
const MODEL_TIER_LABEL: Readonly<Record<ModelCapacityTier, StudioUiKey>> = {
  saver: 'setModelTierSaver',
  standard: 'setModelTierStandard',
  max: 'setModelTierMax',
}

function StatusBadge(props: { status: SettingsFieldStatus }): ReactElement {
  const { t } = useStudioUi()
  return (
    <span className={`csStatusBadge csStatusBadge-${props.status}`}>
      {t(STATUS_LABEL[props.status])}
    </span>
  )
}

/** 左侧导航图标（内联 SVG，避免 emoji 在不同平台字形不一致）。 */
const NAV_ICONS: Readonly<Record<SettingsTab, ReactElement>> = {
  general: (
    <svg viewBox="0 0 20 20" fill="none">
      <path d="M3.5 6h13M3.5 10h13M3.5 14h13" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      <circle cx="7.5" cy="6" r="1.9" fill="var(--cs-node, var(--dsw-alias-bg-layer-2))" stroke="currentColor" strokeWidth="1.4" />
      <circle cx="12.5" cy="10" r="1.9" fill="var(--cs-node, var(--dsw-alias-bg-layer-2))" stroke="currentColor" strokeWidth="1.4" />
      <circle cx="8.5" cy="14" r="1.9" fill="var(--cs-node, var(--dsw-alias-bg-layer-2))" stroke="currentColor" strokeWidth="1.4" />
    </svg>
  ),
  look: (
    <svg viewBox="0 0 20 20" fill="none">
      <path d="M10 2.8a7.2 7.2 0 1 0 0 14.4c.96 0 1.44-.72 1.12-1.52-.32-.8.16-1.52 1.04-1.52h1.36a2.88 2.88 0 0 0 2.88-2.88C16.4 6.56 13.68 2.8 10 2.8Z" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
      <circle cx="6.8" cy="9.2" r=".9" fill="currentColor" />
      <circle cx="8.9" cy="6.2" r=".9" fill="currentColor" />
      <circle cx="12.4" cy="6.6" r=".9" fill="currentColor" />
    </svg>
  ),
  create: (
    <svg viewBox="0 0 20 20" fill="none">
      <rect x="3" y="4.5" width="14" height="11" rx="2.5" stroke="currentColor" strokeWidth="1.4" />
      <path d="M8.5 7.6v4.8l4-2.4-4-2.4z" fill="currentColor" />
    </svg>
  ),
}

/**
 * 字段行外壳：左侧标题 + 状态角标 + 「生效范围 / 优先级」说明，右侧控件。
 *
 * `block` 用于宽内容行（资产库路径、存储目录信息）：说明与控件改为上下排布，
 * 让输入框与目录列表占满卡片宽度。
 */
function FieldShell(props: {
  fieldKey: string
  children?: ReactNode
  /** 深链定位命中时给这一行加高亮。 */
  focused?: boolean
  /** 宽内容行：标题 / 说明在上，控件整行在下。 */
  block?: boolean
}): ReactElement {
  const { fieldKey, children, focused, block } = props
  const { t } = useStudioUi()
  const status = SETTINGS_FIELD_STATUS[fieldKey]
  const hintKey = SETTINGS_FIELD_HINT_KEYS[fieldKey]
  const labelKey = SETTINGS_FIELD_LABEL_KEYS[fieldKey]
  const hint = hintKey === undefined ? undefined : t(hintKey)
  const label = labelKey === undefined ? fieldKey : t(labelKey)
  return (
    <div
      className={`csSetRow${block === true ? ' csSetRowBlock' : ''}${focused === true ? ' csSetRowFocused' : ''}`}
      data-field={fieldKey}
    >
      <div className="csSetRowInfo">
        <div className="csSetRowTitleLine">
          <span className="csSetRowTitle">{label}</span>
          {/* 「生效」是默认态，不挂角标；只有条件生效 / 当前用不上 / 高级才提示。 */}
          {status !== undefined && status !== 'live' && <StatusBadge status={status} />}
        </div>
        {hint !== undefined && <p className="csSetRowDesc">{hint}</p>}
      </div>
      {children !== undefined && <div className="csSetRowControl">{children}</div>}
    </div>
  )
}

/** 统一样式的下拉选择框（右侧自绘 chevron，明暗主题跟随令牌）。 */
function SelectControl(props: {
  value: string
  onChange: (value: string) => void
  ariaLabel?: string
  children: ReactNode
}): ReactElement {
  return (
    <span className="csSetSelectWrap">
      <select
        className="csSetSelect"
        value={props.value}
        aria-label={props.ariaLabel}
        onChange={(event: ChangeEvent<HTMLSelectElement>) => { props.onChange(event.target.value) }}
      >
        {props.children}
      </select>
      <span className="csSetSelectCaret" aria-hidden="true" />
    </span>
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
      className="csSetGhostBtn"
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

/** 创作默认值分区：用户最常改的默认值都在这一屏（画面 / 生成两张卡片）。 */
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
  if (value === undefined) return <div className="csSetRowDesc">{t('firstRunLoading')}</div>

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

  const activeModelTier = normalizeModelCapacityTier(value.modelCapacityTier)
  const showModelCapacity = show('modelCapacityTier')
  const showVisual = show('defaultAspectRatio') || show('defaultVideoResolution') || show('defaultImageResolution')
  const showGenerate = show('defaultVideoProvider') || show('maxVideoSeconds') || show('maxParallel')

  return (
    <>
      {showModelCapacity && (
        <div className="csSetGroup">
          <div className="csSetGroupTitle">{t('setGroupModel')}</div>
          <div className="csSetCard">
            <FieldShell fieldKey="modelCapacityTier" focused={focusFieldId === 'modelCapacityTier'}>
              <div className="csSetSeg" role="group" aria-label={t('setFieldModelCapacityTierLabel')}>
                {MODEL_CAPACITY_TIER_IDS.map((tier) => (
                  <button
                    key={tier}
                    type="button"
                    className={activeModelTier === tier ? 'csSetSegBtn csSetSegBtnActive' : 'csSetSegBtn'}
                    aria-pressed={activeModelTier === tier}
                    onClick={() => { void scope.set('modelCapacityTier', tier) }}
                  >
                    {t(MODEL_TIER_LABEL[tier])}
                  </button>
                ))}
              </div>
              <ResetButton
                fieldKey="modelCapacityTier"
                onReset={(v) => { void scope.set('modelCapacityTier', normalizeModelCapacityTier(v)) }}
              />
            </FieldShell>
          </div>
        </div>
      )}

      {showVisual && (
        <div className="csSetGroup">
          <div className="csSetGroupTitle">{t('setGroupVisual')}</div>
          <div className="csSetCard">
            {show('defaultAspectRatio') && (
              <FieldShell fieldKey="defaultAspectRatio" focused={focusFieldId === 'defaultAspectRatio'}>
                <SelectControl
                  value={value.defaultAspectRatio}
                  onChange={(next) => { void scope.set('defaultAspectRatio', next as CanvasStudioConfig['defaultAspectRatio']) }}
                >
                  <option value="16:9">{t('setAspectWide')}</option>
                  <option value="9:16">{t('setAspectPortrait')}</option>
                  <option value="1:1">{t('setAspectSquare')}</option>
                </SelectControl>
                <ResetButton fieldKey="defaultAspectRatio" onReset={(v) => { void scope.set('defaultAspectRatio', String(v) as CanvasStudioConfig['defaultAspectRatio']) }} />
              </FieldShell>
            )}

            {show('defaultVideoResolution') && (
              <FieldShell fieldKey="defaultVideoResolution" focused={focusFieldId === 'defaultVideoResolution'}>
                <SelectControl
                  value={resolutionDisplay(value.defaultVideoResolution).value}
                  onChange={(next) => { void scope.set('defaultVideoResolution', next as CanvasStudioConfig['defaultVideoResolution']) }}
                >
                  {RESOLUTION_OPTIONS.map(option => (
                    <option value={option.value} key={option.value}>
                      {option.deprecated === true ? `${option.baseText ?? ''}${t('detailResDeprecated')}` : option.text}
                    </option>
                  ))}
                </SelectControl>
                <ResetButton fieldKey="defaultVideoResolution" onReset={(v) => { void scope.set('defaultVideoResolution', String(v) as CanvasStudioConfig['defaultVideoResolution']) }} />
              </FieldShell>
            )}

            {show('defaultImageResolution') && (
              <FieldShell fieldKey="defaultImageResolution" focused={focusFieldId === 'defaultImageResolution'}>
                <SelectControl
                  value={resolutionDisplay(value.defaultImageResolution).value}
                  onChange={(next) => { void scope.set('defaultImageResolution', next as CanvasStudioConfig['defaultImageResolution']) }}
                >
                  {resolutionOptionsWith('image', value.defaultImageResolution).map(option => (
                    <option value={option.value} key={option.value}>
                      {option.deprecated === true ? `${option.baseText ?? ''}${t('detailResDeprecated')}` : option.text}
                    </option>
                  ))}
                </SelectControl>
                <ResetButton fieldKey="defaultImageResolution" onReset={(v) => { void scope.set('defaultImageResolution', String(v) as CanvasStudioConfig['defaultImageResolution']) }} />
              </FieldShell>
            )}
          </div>
        </div>
      )}

      {showGenerate && (
        <div className="csSetGroup">
          <div className="csSetGroupTitle">{t('setGroupGenerate')}</div>
          <div className="csSetCard">
            {show('defaultVideoProvider') && (
              <FieldShell fieldKey="defaultVideoProvider" focused={focusFieldId === 'defaultVideoProvider'}>
                <SelectControl
                  value={value.defaultVideoProvider}
                  onChange={(next) => { void scope.set('defaultVideoProvider', next as CanvasStudioConfig['defaultVideoProvider']) }}
                >
                  <option value="drama">{t('setProviderDrama')}</option>
                  <option value="fal">fal H3</option>
                </SelectControl>
                <ResetButton fieldKey="defaultVideoProvider" onReset={(v) => { void scope.set('defaultVideoProvider', String(v) as CanvasStudioConfig['defaultVideoProvider']) }} />
              </FieldShell>
            )}

            {show('maxVideoSeconds') && (
              <FieldShell fieldKey="maxVideoSeconds" focused={focusFieldId === 'maxVideoSeconds'}>
                <input
                  className="csSetInput csSetInputNum"
                  type="number"
                  min={1}
                  max={15}
                  value={value.maxVideoSeconds}
                  onChange={(event: ChangeEvent<HTMLInputElement>) => onSeconds(event.target.value)}
                />
                <ResetButton fieldKey="maxVideoSeconds" onReset={(v) => { void scope.set('maxVideoSeconds', Number(v)) }} />
              </FieldShell>
            )}

            {show('maxParallel') && (
              <FieldShell fieldKey="maxParallel" focused={focusFieldId === 'maxParallel'}>
                <input
                  className="csSetInput csSetInputNum"
                  type="number"
                  min={1}
                  max={8}
                  value={value.maxParallel}
                  onChange={(event: ChangeEvent<HTMLInputElement>) => onParallel(event.target.value)}
                />
                <ResetButton fieldKey="maxParallel" onReset={(v) => { void scope.set('maxParallel', Number(v)) }} />
              </FieldShell>
            )}
          </div>
        </div>
      )}
    </>
  )
}

/**
 * 外观分区：亮暗模式（浅色 / 深色 / 跟随系统）。
 *
 * 用户面板里的「外观」行不再展开内联子页，而是带 `tab: 'look'` 直接跳到这里；
 * 主题运行时与订阅函数由 StudioFrame 注入（`theme` / `subscribeTheme`），
 * 切换后宿主 `theme/change` 会触发快照更新，选中态即时跟随。
 */
function LookSection(props: {
  theme: ThemeRuntime
  subscribeTheme: (listener: () => void) => () => void
  query: string
  focusFieldId: string | undefined
}): ReactElement {
  const { t } = useStudioUi()
  const { theme, subscribeTheme, query, focusFieldId } = props
  const subscribe = useMemo(() => (listener: () => void) => subscribeTheme(listener), [subscribeTheme])
  const getSnapshot = useMemo(() => () => theme.getTheme(), [theme])
  const themeSnap = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
  const show = useFieldFilter(query)
  const activeTheme = themeSnap.preference === 'system' ? 'system' : themeSnap.active.id
  const themeLabel = (id: string): string => {
    if (id === 'light') return t('setThemeLight')
    if (id === 'dark') return t('setThemeDark')
    if (id === 'system') return t('setThemeSystem')
    return id
  }
  const options = [
    ...themeSnap.themes.map(definition => ({ id: definition.id, label: themeLabel(definition.id) })),
    { id: 'system', label: t('setThemeSystem') },
  ]
  return (
    <div className="csSetCard">
      {show('theme') && (
        <FieldShell fieldKey="theme" focused={focusFieldId === 'theme'}>
          <div className="csSetSeg" role="group" aria-label={t('setFieldThemeLabel')}>
            {options.map(option => (
              <button
                key={option.id}
                type="button"
                className={activeTheme === option.id ? 'csSetSegBtn csSetSegBtnActive' : 'csSetSegBtn'}
                aria-pressed={activeTheme === option.id}
                onClick={() => { theme.setTheme(option.id) }}
              >
                {option.label}
              </button>
            ))}
          </div>
        </FieldShell>
      )}
    </div>
  )
}

/**
 * 通用分区（默认）：界面语言 / 资产库位置。
 *
 * 语言走统一 locale bridge（`setStudioLocale`，数据来自 locale 快照），资产库位置
 * 走 DraftField 失焦提交 + 原生目录选择器（切换即换库，立即生效）。存储目录块
 * 保持只读诊断能力。
 */
function GeneralSection(props: {
  settingsScope: CanvasStudioSettingsScope
  getDirectoryPicker: () => { pick: () => Promise<string | null> } | undefined
  query: string
  focusFieldId: string | undefined
}): ReactElement {
  const { t } = useStudioUi()
  const { snapshot: localeSnapshot } = useStudioLocale()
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

  if (value === undefined) return <div className="csSetRowDesc">{t('firstRunLoading')}</div>

  const showBasics = show('language') || show('assetDir')

  return (
    <>
      {showBasics && (
        <div className="csSetCard">
          {show('language') && (
            <FieldShell fieldKey="language" focused={focusFieldId === 'language'}>
              <SelectControl
                value={localeSnapshot.active}
                ariaLabel={t('setFieldLanguageLabel')}
                onChange={(next) => { setStudioLocale(next) }}
              >
                {localeSnapshot.locales.map(def => (
                  <option value={def.id} key={def.id}>{def.label}</option>
                ))}
              </SelectControl>
            </FieldShell>
          )}
          {show('assetDir') && (
            <FieldShell fieldKey="assetDir" focused={focusFieldId === 'assetDir'} block>
              <div className="csSetPathRow">
                <DraftField
                  className="csSetInput csSetPathInput"
                  value={value.assetDir}
                  placeholder={t('firstRunAssetDirPlaceholder')}
                  onCommit={(next) => { void scope.set('assetDir', next) }}
                />
                <button
                  type="button"
                  className="csSetBtn"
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
        </div>
      )}
    </>
  )
}

/**
 * Render the Canvas Studio settings popup —— 这个 app 唯一的设置面。
 *
 * 左侧导航（搜索 + 分组 + 图标） + 右侧标题与卡片内容列。
 * 错误卡跳进来时（focus）落到相关分区、高亮那一行并显示排查横幅；
 * 若 focus 指向已撤下的分区（旧错误码），安全回落到默认的「通用」。
 */
export function SettingsModal(props: SettingsModalProps): ReactElement {
  const { t } = useStudioUi()
  const { settingsScope, getDirectoryPicker, theme, subscribeTheme, focus, onClose } = props
  const [activeTab, setActiveTab] = useState<SettingsTab>(focus?.tab ?? 'general')
  const [query, setQuery] = useState('')
  const [banner, setBanner] = useState<SettingsFocus | undefined>(undefined)
  const contentRef = useRef<HTMLDivElement>(null)

  // Esc 关闭弹窗。
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => { if (event.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => { window.removeEventListener('keydown', onKey) }
  }, [onClose])
  // 跳转定位：带 tab 进来（用户面板「外观」/ 错误卡「去设置」）⇒ 落到对应分区；
  // 只有携带 fieldId / messageKey 的排查深链才显示顶部横幅。
  useEffect(() => {
    if (focus === undefined) return
    setActiveTab(focus.tab)
    if (focus.fieldId !== undefined || focus.messageKey !== undefined) setBanner(focus)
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
  const activeTabDef = SETTINGS_TABS.find((tab) => tab.id === activeTab)
  const activeCount = counts.find((entry) => entry.tab.id === activeTab)?.count ?? 0
  const focusFieldId = banner?.tab === activeTab ? banner.fieldId : undefined

  const renderPanel = (): ReactElement => {
    if (activeTab === 'create') {
      return (
        <CreationSection settingsScope={settingsScope} query={query} focusFieldId={focusFieldId} />
      )
    }
    if (activeTab === 'look') {
      return (
        <LookSection
          theme={theme}
          subscribeTheme={subscribeTheme}
          query={query}
          focusFieldId={focusFieldId}
        />
      )
    }
    return (
      <GeneralSection
        settingsScope={settingsScope}
        getDirectoryPicker={getDirectoryPicker}
        query={query}
        focusFieldId={focusFieldId}
      />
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
        {/* 左侧导航栏：搜索 + 分组 + 图标导航项 */}
        <nav className="csNav">
          <div className="csNavSearch">
            <span className="csNavSearchIcon" aria-hidden="true">
              <svg viewBox="0 0 16 16" width="14" height="14" fill="none">
                <circle cx="7" cy="7" r="4.4" stroke="currentColor" strokeWidth="1.4" />
                <path d="M10.4 10.4 13.6 13.6" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
              </svg>
            </span>
            <input
              className="csNavSearchInput"
              type="search"
              value={query}
              placeholder={t('setSearchPlaceholder')}
              aria-label={t('setSearchAria')}
              onChange={(event: ChangeEvent<HTMLInputElement>) => { setQuery(event.target.value) }}
            />
          </div>
          <div className="csNavGroups">
            {SETTINGS_NAV_GROUPS.map((group) => (
              <div className="csNavGroup" key={group.id}>
                <div className="csNavGroupLabel">{t(group.labelKey)}</div>
                {group.tabs.map((tabId) => {
                  const tab = SETTINGS_TABS.find((item) => item.id === tabId)
                  if (tab === undefined) return null
                  const count = counts.find((entry) => entry.tab.id === tabId)?.count ?? 0
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      className={activeTab === tab.id ? 'csNavCell csNavCellActive' : 'csNavCell'}
                      aria-current={activeTab === tab.id ? 'true' : undefined}
                      onClick={() => { setActiveTab(tab.id) }}
                    >
                      <span className="csNavIcon" aria-hidden="true">{NAV_ICONS[tab.id]}</span>
                      <span className="csNavLabel">{t(tab.labelKey)}</span>
                      {query.trim() !== '' && count > 0 && <span className="csNavCount">{count}</span>}
                    </button>
                  )
                })}
              </div>
            ))}
          </div>
        </nav>

        {/* 右侧内容区 */}
        <div className="csContent">
          <div className="csContentHeader">
            <div className="csContentHeading" id="cs-settings-title">
              {t(activeTabDef?.labelKey ?? 'setTabGeneralLabel')}
            </div>
            <button type="button" className="csClose" aria-label={t('setClose')} onClick={onClose}>
              <span className="csCloseIcon">×</span>
            </button>
          </div>
          <div className="csContentOptions" ref={contentRef}>
            {banner !== undefined && banner.tab === activeTab && (
              <div className="csFocusBanner" role="status">
                <span>{t(banner.messageKey ?? 'setFocusBannerFallback')}</span>
                <button
                  type="button"
                  className="csSetGhostBtn"
                  onClick={() => { setBanner(undefined) }}
                >
                  {t('setGotIt')}
                </button>
              </div>
            )}
            {query.trim() !== '' && activeCount === 0 && (
              <p className="csSetEmpty">{t('setNoMatch')}</p>
            )}
            {renderPanel()}
          </div>
        </div>
      </div>
    </div>
  )
}
