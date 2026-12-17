/**
 * Canvas Studio 首启设置页（首次进入时的轻量 onboarding）。
 *
 * 桌面 Setup Wizard 已瘦身为 welcome→success（只写桌面默认值），Canvas Studio
 * 自己的「项目保存路径 + 默认分辨率」由本页承接。复用 SettingsModal 同一套
 * settings 作用域 / 原生目录选择器，零跨层、零新 IPC。后续新增配置只需在此加
 * 字段 + 在 StudioFrame 的判定里照样渲染即可。
 *
 * 触发：localStorage['canvas-studio.onboarded'] 未置 '1' 时由 StudioFrame 挂载。
 * 两个出口：
 * - 开始使用：当前三项已随输入即时回写作用域，这里只置 flag 收尾。
 * - 稍后再说：仅置 flag，不改任何值（等同 schema 默认）。
 */
import { DraftField } from './DraftField.js'
import { useMemo, useState, useSyncExternalStore, type ChangeEvent, type ReactElement } from 'react'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { CanvasStudioConfig } from '../host-config.js'
import { RESOLUTION_OPTIONS, resolutionDisplay, resolutionOptionsWith } from '../resolution-display.js'
import type { CanvasStudioSettingsScope } from './contracts.js'
import { RichText } from './rich-text.js'
import { useStudioUi } from './studio-locale.js'

/** 首启标记：存 localStorage（设备级，清缓存会重新弹）。后续若要按 Profile 持久化，
 *  可改为写进 CanvasStudioConfig 的 onboarded 字段，判定处一并切换即可。 */
const ONBOARDED_KEY = 'canvas-studio.onboarded'

export function isCanvasStudioOnboarded(): boolean {
  try { return localStorage.getItem(ONBOARDED_KEY) === '1' } catch { return false }
}

export function markCanvasStudioOnboarded(): void {
  try { localStorage.setItem(ONBOARDED_KEY, '1') } catch { /* 忽略写入失败 */ }
}

export interface FirstRunSettingsProps {
  /** 绑定 'canvas-studio' 命名空间的 settings 作用域。 */
  settingsScope: CanvasStudioSettingsScope
  /** 惰性取桌面原生目录选择器（项目保存路径用）；未就绪时返回 undefined。 */
  getDirectoryPicker: () => { pick: () => Promise<string | null> } | undefined
  /** 用户做出选择（开始使用 / 稍后再说）后收尾，关闭弹窗。 */
  onComplete: () => void
}

/** 订阅 settingsScope 的响应式快照（与 SettingsModal.useScope 同构）。 */
function useScope<T>(scope: ConfigForm<T>) {
  const subscribe = useMemo(() => (listener: () => void) => scope.subscribe(listener), [scope])
  const snapshot = useMemo(() => () => scope.getSnapshot(), [scope])
  return useSyncExternalStore(subscribe, snapshot)
}

export function FirstRunSettings(props: FirstRunSettingsProps): ReactElement {
  const { t } = useStudioUi()
  const { settingsScope, getDirectoryPicker, onComplete } = props
  const scope = useMemo(() => settingsScope.get<CanvasStudioConfig>('canvas-studio'), [settingsScope])
  const snapshot = useScope(scope)
  const value = snapshot.value
  const [picking, setPicking] = useState(false)
  const [pickError, setPickError] = useState<string | null>(null)

  if (value === undefined) {
    return (
      <div className="csModalBackdrop" role="presentation">
        <div className="csModal" role="dialog" aria-modal="true" aria-labelledby="cs-firstrun-title">
          <div className="csModalBody">{t('firstRunLoading')}</div>
          {/* UI-13：settings 迟迟不 ready 时也要有退出路径，不能把用户锁在「加载中」。 */}
          <footer className="csModalFooter">
            <button
              type="button"
              className="csModalBtnSecondary"
              onClick={() => { markCanvasStudioOnboarded(); onComplete() }}
            >
              {t('firstRunLater')}
            </button>
          </footer>
        </div>
      </div>
    )
  }

  // dsh 官方 pickDirectory() 全平台走宿主原生 chooser，返回的路径 Host 端已校验可写；
  // 用户取消返回 null。与 SettingsModal 的 StorageSection.onPickDirectory 同范式。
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
      if (path === null) return // 用户取消：保持现状，不报错。
      void scope.set('assetDir', path)
    } catch (cause) {
      setPickError(cause instanceof Error ? cause.message : t('firstRunPickFailed'))
    } finally {
      setPicking(false)
    }
  }

  // 三项已随输入即时回写作用域（scope.set 即落盘），这里只置 flag 收尾。
  const finish = (): void => {
    markCanvasStudioOnboarded()
    onComplete()
  }

  // 稍后再说：不改任何值（等同 schema 默认），仅置 flag。
  const skip = (): void => {
    markCanvasStudioOnboarded()
    onComplete()
  }

  return (
    <div className="csModalBackdrop" role="presentation">
      <div
        className="csModal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="cs-firstrun-title"
        onClick={(event) => { event.stopPropagation() }}
      >
        <header className="csModalHeader">
          <div className="csModalHeaderText">
            <h2 id="cs-firstrun-title">{t('firstRunTitle')}</h2>
            <p className="csModalHeaderMeta">{t('firstRunMeta')}</p>
          </div>
        </header>
        <div className="csModalBody">
          <label className="csField">
            <span className="csFieldLabel">{t('firstRunAssetDir')}</span>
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
            </div>
            {pickError !== null && <p className="csFieldError" role="alert">{pickError}</p>}
            <p className="csFieldHint">
              <RichText text={t('firstRunDirHint')} />
            </p>
          </label>
          <label className="csField">
            <span className="csFieldLabel">{t('firstRunImageRes')}</span>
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
            <p className="csFieldHint">
              {t('firstRunImageResHint')}
            </p>
          </label>
          <label className="csField">
            <span className="csFieldLabel">{t('firstRunVideoRes')}</span>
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
            <p className="csFieldHint">
              {t('firstRunVideoResHint')}
            </p>
          </label>
        </div>
        <footer className="csModalFooter">
          <button type="button" className="csModalBtnSecondary" onClick={skip}>{t('firstRunLater')}</button>
          <button type="button" className="csModalBtnPrimary" onClick={finish}>{t('firstRunStart')}</button>
        </footer>
      </div>
    </div>
  )
}
