/**
 * CV-333：用户 skill 导入向导（三步）。
 *
 * ## 为什么是「选文件」而不是「给路径」
 *
 * 原生目录选择器只存在于 `dsh-plugin-desktop`（`showOpenDialog`），**没有注入给
 * canvas-studio**（`src/index.ts` 的 inject 列表里没有对应服务）。所以导入只能是：
 *
 * ```
 * 用户在 renderer 选目录 → 读出文件内容（File.text()）→ POST 内容给 Host → Host 校验 + 落盘
 * ```
 *
 * 而不是「让用户选一个路径、Host 去读」。好处不只是可行性：**Host 永远不读用户给的
 * 路径**，`..` / 绝对路径 / 符号链接逃逸这类问题在数据模型上就不存在（只落
 * `<DSH_HOME>/skills/<校验过的 slug>/`）。
 *
 * ## 三步的边界
 *
 * | 步 | 谁说了算 |
 * |---|---|
 * | 1 选择来源 | 前端（列文件、读内容、标二进制） |
 * | 2 预览与校验 | **Host**（`validateImport` 的 verdict）——前端不重算规则 |
 * | 3 完成 | **Host**（落盘结果 + advisories）+ 列表轮询（真进了 catalog 才翻绿） |
 *
 * 步 2 与落盘之间没有用户可操作的东西，所以「开始导入」就是调 `/import`：
 * 校验失败停在步 2（红字 + 怎么改），成功即进步 3。硬要拆成「dry-run 校验 →
 * 再落盘」会让同一次校验跑两遍，而两遍之间世界可能变了（同名文件被别人删了）。
 *
 * ## ⚠️ 步 3 的「已进 catalog」不能靠前端假设
 *
 * 落盘完成 ≠ 立即可见（Chokidar ≤ ~300ms）。所以步 3 只陈述事实（文件落在哪、
 * 有几条提示），**是否真的进了 catalog 由列表轮询随后反映**（`SkillStatusBadge`
 * 的「扫描中 → 已生效/未装载」）。把「已进 catalog ✓」写在完成页上，就等于替
 * 上游打了包票 —— 而它此刻可能还没扫到。
 */
import { useRef, useState } from 'react'
import type { ReactElement } from 'react'
import type { ImportSkillResult, UploadAdvisory } from '../contracts/skill.js'
import { advisoryText, IMPORT_FILE_COUNT_LIMIT } from '../skill-upload-contract.js'
import { RichText } from './rich-text.js'
import { importUserSkill } from './api.js'
import { copyTextQuietly } from './copy-text.js'
import { useStudioUi } from './studio-locale.js'

/** 只上传文本内容（D6）；其余按名登记、不上传内容。 */
const TEXT_EXTENSIONS: readonly string[] = ['.md', '.txt', '.json', '.yaml', '.yml']


export interface SkillImportWizardProps {
  /** 关闭向导（不触发列表刷新）。 */
  readonly onClose: () => void
  /** 落盘成功后调用（父组件据此立刻拉一次列表）。 */
  readonly onImported: (slug: string) => void
  /** 落点根目录（完成页展示绝对路径）。 */
  readonly skillsRoot: string
}

/** 一条待导入文件（`text` 缺省 = 非文本，不上传内容）。 */
interface PendingFile {
  readonly path: string
  readonly text?: string
  readonly bytes: number
}

function isTextPath(path: string): boolean {
  const lower = path.toLowerCase()
  return TEXT_EXTENSIONS.some(ext => lower.endsWith(ext))
}

/**
 * 逐条列建议（文案来自契约层的 `advisoryText`，UI 与测试共用同一份措辞）。
 *
 * ⚠️ 那份措辞带 markdown 标记（`` `name` ``、`**重点**`），React 文本节点不渲染
 * markdown ⇒ 必须过 `RichText`，否则用户看到的是一串反引号与星号。
 */
function AdvisoryList(props: { readonly advisories: readonly UploadAdvisory[] }): ReactElement | null {
  if (props.advisories.length === 0) return null
  return (
    <ul className="csSkillImportAdvisories">
      {props.advisories.map((advisory, index) => (
        <li key={`${advisory.kind}-${String(index)}`}><RichText text={advisoryText(advisory)} /></li>
      ))}
    </ul>
  )
}

/** 导入向导三步（选择来源 → 预览与校验 → 完成）。 */
export function SkillImportWizard(props: SkillImportWizardProps): ReactElement {
  const { t } = useStudioUi()
  const { onClose, onImported, skillsRoot } = props
  const [step, setStep] = useState<1 | 2 | 3>(1)
  const [pending, setPending] = useState<readonly PendingFile[]>([])
  const [source, setSource] = useState<'folder' | 'file'>('folder')
  const [busy, setBusy] = useState(false)
  const [verdict, setVerdict] = useState<ImportSkillResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [overwrite, setOverwrite] = useState(false)
  const [dirNotice, setDirNotice] = useState<string | null>(null)
  const dirInput = useRef<HTMLInputElement | null>(null)
  const fileInput = useRef<HTMLInputElement | null>(null)

  const readFiles = async (list: FileList | null, kind: 'folder' | 'file'): Promise<void> => {
    if (list === null || list.length === 0) return
    const collected: PendingFile[] = []
    for (const file of Array.from(list)) {
      const relative = (file as File & { webkitRelativePath?: string }).webkitRelativePath
      const path = relative !== undefined && relative !== '' ? relative : file.name
      if (!isTextPath(path)) {
        // 二进制 / 未知类型：只登记名字（不上传内容），Host 侧会产 binary-skipped 提示。
        collected.push({ path, bytes: file.size })
        continue
      }
      try {
        const text = await file.text()
        collected.push({ path, text, bytes: file.size })
      } catch {
        collected.push({ path, bytes: file.size })
      }
    }
    setPending(collected)
    setSource(kind)
    setOverwrite(false)
    setError(null)
    setVerdict(null)
    setStep(2)
  }

  const runImport = async (): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      const result = await importUserSkill({
        files: pending.map(file => file.text === undefined ? { path: file.path } : { path: file.path, text: file.text }),
        ...(overwrite ? { overwrite: true } : {}),
      })
      setVerdict(result)
      if (result.ok) {
        setStep(3)
        onImported(result.slug ?? '')
      } else if (result.code === 'CS-SKILL-007') {
        // 落点已存在：不是「格式错」，而是「要不要覆盖」的问题 —— 给按钮而不是红字。
        setOverwrite(true)
        setError(result.reason ?? t('skillImpExistsError'))
      } else {
        setError(result.reason ?? t('skillImpFailed'))
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('skillImpFailedRetry'))
    } finally {
      setBusy(false)
    }
  }

  const textCount = pending.filter(file => file.text !== undefined).length
  const skipped = pending.filter(file => file.text === undefined)

  return (
    <div
      className="csSkillImportBackdrop"
      onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose() }}
    >
      <div
        className="csSkillImport"
        role="dialog"
        aria-modal="true"
        aria-label={t('skillImpTitle')}
        onClick={(event) => { event.stopPropagation() }}
      >
        <header className="csSkillImportBar">
          <h3 className="csSkillImportTitle">{t('skillImpTitle')}</h3>
          <span className="csSkillImportStep">{t('skillImpStep', { step })}</span>
          <span className="csSkillMarketSpacer" />
          <button type="button" className="csSkillDetailClose" disabled={busy} onClick={onClose}>{t('skillImpClose')}</button>
        </header>

        <div className="csSkillImportBody">
          {step === 1 && (
            <div className="csSkillImportChoices">
              <p className="csSkillImportLead">
                {t('skillImpLeadPrefix')}
                <strong>
                  {t('skillImpLeadFolderBefore')}<code>SKILL.md</code>{t('skillImpLeadFolderAfter')}
                </strong>
                {t('skillImpLeadMid')}
                <code>.md</code>
                {t('skillImpLeadDotMd')}
                <strong>{t('skillImpLeadAllProjects')}</strong>
                {t('skillImpLeadEnd')}
              </p>
              <button
                type="button"
                className="csSkillImportChoice"
                onClick={() => { dirInput.current?.click() }}
              >
                <span className="csSkillImportChoiceTitle">{t('skillImpPickFolder')}</span>
                <span className="csSkillImportChoiceHint">{t('skillImpFolderHintPrefix')}<code>SKILL.md</code>{t('skillImpFolderHintOptional')}<code>references/</code></span>
              </button>
              <button
                type="button"
                className="csSkillImportChoice"
                onClick={() => { fileInput.current?.click() }}
              >
                <span className="csSkillImportChoiceTitle">{t('skillImpPickFile')}</span>
                <span className="csSkillImportChoiceHint">{t('skillImpFileHint')}</span>
              </button>
              <button
                type="button"
                className="csSkillImportChoice csSkillImportChoiceGhost"
                onClick={() => { setDirNotice(skillsRoot) }}
              >
                <span className="csSkillImportChoiceTitle">{t('skillImpShowDir')}</span>
                <span className="csSkillImportChoiceHint">{t('skillImpShowDirHint')}</span>
              </button>
              {dirNotice !== null && (
                <div className="csSkillImportDirNotice">
                  <code>{dirNotice}</code>
                  <button
                    type="button"
                    className="csSkillImportCopy"
                    onClick={() => { copyTextQuietly(dirNotice) }}
                  >
                    {t('skillCopyPath')}
                  </button>
                </div>
              )}
              <input
                ref={dirInput}
                type="file"
                multiple
                className="csSkillImportHiddenInput"
                {...{ webkitdirectory: '', directory: '' }}
                onChange={(event) => { void readFiles(event.target.files, 'folder') }}
              />
              <input
                ref={fileInput}
                type="file"
                accept=".md,text/markdown"
                className="csSkillImportHiddenInput"
                onChange={(event) => { void readFiles(event.target.files, 'file') }}
              />
            </div>
          )}

          {step === 2 && (
            <div className="csSkillImportReview">
              <div className="csSkillImportPane">
                <h4 className="csSkillImportPaneTitle">{t('skillImpReviewTitle')}</h4>
                <dl className="csSkillImportFacts">
                  <dt>{t('skillImpSource')}</dt><dd>{source === 'folder' ? t('skillImpSourceFolder') : t('skillImpSourceFile')}</dd>
                  <dt>{t('skillImpFileCount')}</dt><dd>{t('skillImpFileCountValue', { count: pending.length, text: textCount })}</dd>
                  <dt>{t('skillImpTarget')}</dt><dd><code>{skillsRoot}</code></dd>
                </dl>
                <ul className="csSkillImportFiles">
                  {pending.slice(0, IMPORT_FILE_COUNT_LIMIT).map(file => (
                    <li key={file.path}>
                      <code>{file.path}</code>
                      <span className="csSkillImportSize">{Math.max(1, Math.round(file.bytes / 1024))}KB</span>
                    </li>
                  ))}
                </ul>
                {pending.length > IMPORT_FILE_COUNT_LIMIT && (
                  <p className="csSkillImportSkip">
                    {t('skillImpOverLimit', { remaining: pending.length - IMPORT_FILE_COUNT_LIMIT, limit: IMPORT_FILE_COUNT_LIMIT })}
                  </p>
                )}
                {skipped.length > 0 && (
                  <p className="csSkillImportSkip">
                    {t('skillImpSkipped', { count: skipped.length, names: skipped.map(file => file.path).join('、') })}
                  </p>
                )}
              </div>
              <div className="csSkillImportPane">
                <h4 className="csSkillImportPaneTitle">{t('skillImpStructureTitle')}</h4>
                <p className="csSkillImportNote">
                  {t('skillImpStructureNote')}
                </p>
                {error !== null && <p className="csSkillImportError"><RichText text={error} /></p>}
                {verdict?.advisories !== undefined && <AdvisoryList advisories={verdict.advisories} />}
                {overwrite && (
                  <label className="csSkillImportOverwrite">
                    <input
                      type="checkbox"
                      checked={overwrite}
                      onChange={(event) => { setOverwrite(event.target.checked) }}
                    />
                    {t('skillImpOverwrite')}
                  </label>
                )}
              </div>
            </div>
          )}

          {step === 3 && verdict?.ok === true && (
            <div className="csSkillImportDone">
              <p className="csSkillImportDoneLead">
                {t('skillImpDonePrefix')}<code>{skillsRoot}/{verdict.slug}</code>
              </p>
              <ul className="csSkillImportFiles">
                {(verdict.files ?? []).map(path => <li key={path}><code>{path}</code></li>)}
              </ul>
              {verdict.trashedTo !== undefined && (
                <p className="csSkillImportNote">{t('skillImpTrashedPrefix')}<code>{verdict.trashedTo}</code></p>
              )}
              <AdvisoryList advisories={verdict.advisories ?? []} />
              <p className="csSkillImportNote">
                {t('skillImpDoneNotePrefix')}<strong>{t('skillImpDoneNoteStrong')}</strong>{t('skillImpDoneNoteSuffix')}
              </p>
            </div>
          )}
        </div>

        <footer className="csSkillImportFoot">
          {step === 1 && <span className="csSkillImportFootHint">{t('skillImpFootHint')}</span>}
          {step === 2 && (
            <>
              <button type="button" className="csSkillImportBack" onClick={() => { setStep(1); setError(null); setOverwrite(false) }}>
                {t('skillImpBack')}
              </button>
              <button
                type="button"
                className="csSkillImportGo"
                disabled={busy || pending.length === 0 || pending.length > IMPORT_FILE_COUNT_LIMIT}
                onClick={() => { void runImport() }}
              >
                {busy ? t('skillImpImporting') : overwrite ? t('skillImpOverwriteImport') : t('skillImpStartImport')}
              </button>
            </>
          )}
          {step === 3 && (
            <button type="button" className="csSkillImportGo" onClick={onClose}>{t('skillImpDone')}</button>
          )}
        </footer>
      </div>
    </div>
  )
}
