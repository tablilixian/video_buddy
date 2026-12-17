/**
 * P7 点选式澄清的对话区内联卡片：conversationEvents 定义把 ask_user_choice
 * 的 tool/call 组装成 `canvas-studio-question` 聊天节点，渲染器注册进上游
 * `conversation.chat.node` keyed seat —— 问题与选项按钮直接出现在对话流里，
 * 用户点选后答案回流给模型（Host 工具轮询 pendingQuestion）。
 *
 * S3 增强：当选项命中「风格预设」8 类名称时，把文字按钮升级为 GIF 预览卡片
 * （资源来自 webServer /canvas-studio/style-demos，sync 脚本从 minimax-h3
 * submodule copy）；未命中的选项（时长/画幅等）保持文字按钮。
 *
 * 仅客户端使用（JSX + 框架类型），不进 Host tsc 产物。
 */
import { memo, useEffect, useState, type ReactElement } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type {
  ConversationMatch, ConversationNodeContext, ConversationNodeDefinition,
} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { ChatNodeViewProps } from '@deepseek-ai/dsh-client-ui-chat/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-slots'
import { autoAnswerSummary, extractResultNote, questionNoteText } from '../question-result.js'
import type { StudioIntentField } from '../contracts/project.js'
import { intentCardSections, intentFieldEditable, intentFieldOptions } from '../intent-card-layout.js'
import { getSkillEntry } from '../skill-catalog.js'
import { cleanStyleOption, isRecommendedOption, shouldRenderStyleGrid, styleDemoSkill } from '../style-grid.js'
import { useStudioUi, type StudioUiKey } from './studio-locale.js'

/**
 * CV-151：「选项文案 → skill 名」映射与网格进入判定已抽到根级 `style-grid.ts`
 * （Host 侧可单测；本组件只管渲染）。网格进入规则从「任一选项命中」收紧为
 * 「几乎全部选项都是预设」——Look 采集类问题（样张确认等）顺带提到预设名时
 * 不再误入网格；网格内未命中的兜底选项也不再被吞，改走下方文字按钮。
 */

/** 渲染器载荷（聊天节点 data）。 */
export interface StudioQuestionChatData {
  question: string
  options: string[]
  allowFreeText: boolean
  /** true 时为多选题：chips 可勾选，确认后以「、」拼接提交。 */
  multiSelect: boolean
  /**
   * true == 放手跑自动应答：Host 本回合**没问、没等、没落挂起问题**，卡片必须降级
   * 为不可交互窄条。判定源是结果文本的前缀标记（`../question-result.js`）。
   *
   * CV-216 前这里有个 `answer` 字段，**全仓只有赋值 `null` 一处、从无读取**（「✓ 已
   * 选择：X」是死分支），已删。用户真正答完之后的样子由 `note` 承载。
   */
  autoAnswered: boolean
  /** 结算说明（用户作答 / 超时 / 被清除 / 出错 / 放手跑自动取值），有值即视为已结算。 */
  note: string | null
  /** 问题解析失败等场景的字典 key（有值时优先于 question 原文；旧会话节点缺省）。 */
  questionKey?: StudioUiKey | null
  /** 结算说明的字典 key（有值时优先于 note 原文；旧会话节点缺省）。 */
  noteKey?: StudioUiKey | null
  /** confirm_intent_card 的字段级意图卡；null = 普通单题点选。 */
  fields: StudioIntentField[] | null
}

// 0.2.1：`ChatNodeDataMap`（`ChatNodeKind` 的来源）已随 Chat 渲染层搬到 ui-chat；
// 在 ui-conversation 上扩充不再生效（节点 data 会退化成 never）。
declare module '@deepseek-ai/dsh-client-ui-chat/client' {
  interface ChatNodeDataMap {
    'canvas-studio-question': StudioQuestionChatData
  }
}

/** definition 与 apply 世界的接线点。 */
export interface QuestionCaptureHooks {
  /** 当前画布绑定的项目 id；未绑定时为 null（按钮置灰）。 */
  getSelectedProjectId(): string | null
  /** 提交用户选择（选项原文或自由输入）。 */
  onAnswer(projectId: string, value: string): void
}

/** 从 tool/call 参数解析问题（arguments 是 JSON 字符串）。 */
function parseIntentFields(raw: unknown): StudioIntentField[] | null {
  let parsed: unknown = raw
  try {
    if (typeof raw === 'string') parsed = JSON.parse(raw)
  } catch {
    return null
  }
  if (!Array.isArray(parsed)) return null
  const fields = (parsed as Record<string, unknown>[]).map((item) => {
    const f = (item ?? {}) as Record<string, unknown>
    return {
      key: String(f.key ?? ''),
      label: String(f.label ?? ''),
      value: String(f.value ?? ''),
      source: String(f.source ?? 'defaults'),
      ...(typeof f.reason === 'string' ? { reason: f.reason } : {}),
      ...(typeof f.confidence === 'string' ? { confidence: f.confidence } : {}),
      ...(typeof f.kind === 'string' ? { kind: f.kind } : {}),
      ...(Array.isArray(f.options) ? {
        options: (f.options as unknown[]).filter(o => typeof o === 'string' && o.trim() !== '').slice(0, 8).map(o => (o as string).trim()),
      } : {}),
    }
  }).filter(field => field.key !== '')
  return fields.length > 0 ? fields : null
}

function parseQuestionArguments(raw: unknown): Omit<StudioQuestionChatData, 'autoAnswered' | 'note'> {
  let parsed: unknown
  try {
    parsed = typeof raw === 'string' ? JSON.parse(raw) : raw
  } catch {
    parsed = null
  }
  const record = (parsed ?? {}) as Record<string, unknown>
  return {
    question: typeof record.question === 'string' ? record.question : '',
    questionKey: typeof record.question === 'string' ? null : 'questionParseFailed',
    options: Array.isArray(record.options) ? record.options.map(String) : [],
    allowFreeText: record.allowFreeText !== false,
    multiSelect: record.multiSelect === true,
    fields: parseIntentFields(record.fields),
  }
}

/** 默认展开分区的标题 key（折叠区统一收口，见 intent-card-layout.ts）。 */
type IntentTitleKey = 'intentNeedsUserTitle' | 'intentInferredTitle' | 'intentOtherTitle'
type IntentBadgeKey = 'intentNeedsUserBadge' | 'intentEditableBadge'
const INTENT_TITLES: Record<string, { title: IntentTitleKey; badge: IntentBadgeKey }> = {
  needsUser: { title: 'intentNeedsUserTitle', badge: 'intentNeedsUserBadge' },
  inferred: { title: 'intentInferredTitle', badge: 'intentEditableBadge' },
}

/** 字段级可编辑意图卡：逐项核对、一次提交，绝不做整包「同意 / 不同意」。 */
export const IntentCardView = memo(function IntentCardView(props: {
  question: string
  fields: StudioIntentField[]
  note: string | null
  onAnswer(value: string): void
}) {
  const { t } = useStudioUi()
  const [values, setValues] = useState<Record<string, string>>(
    () => Object.fromEntries(props.fields.map(field => [field.key, field.value])),
  )
  const [editing, setEditing] = useState<Record<string, string>>({})
  const [moreOpen, setMoreOpen] = useState(false)
  const [submitted, setSubmitted] = useState(false)
  const settled = props.note !== null || submitted
  const changedCount = props.fields.filter(field => (values[field.key] ?? '') !== field.value).length
  const submit = (): void => {
    if (settled) return
    props.onAnswer(JSON.stringify(values))
    setSubmitted(true)
  }
  const toggleEdit = (field: StudioIntentField): void => {
    setEditing(prev => {
      const next = { ...prev }
      if (Object.prototype.hasOwnProperty.call(next, field.key)) delete next[field.key]
      else next[field.key] = values[field.key] ?? field.value
      return next
    })
  }
  const cancelEdit = (key: string): void => {
    setEditing(prev => {
      const next = { ...prev }
      delete next[key]
      return next
    })
  }
  const commitEdit = (key: string): void => {
    const draft = (editing[key] ?? '').trim()
    if (draft !== '') setValues(prev => ({ ...prev, [key]: draft }))
    cancelEdit(key)
  }
  const renderRow = (field: StudioIntentField): ReactElement => {
    const value = values[field.key] ?? ''
    const changed = value !== field.value
    const isEditing = Object.prototype.hasOwnProperty.call(editing, field.key)
    const options = intentFieldOptions(field)
    const editable = !settled && intentFieldEditable(field)
    return (
      <div className="csIntentRow" key={field.key}>
        <div className="csIntentRowTop">
          <span className="csIntentKey">{field.label}</span>
          <span className="csIntentValue" title={value}>{value}{changed && <em className="csIntentChanged">{t('intentChanged')}</em>}</span>
          {editable
            ? <button type="button" className="csIntentEdit" onClick={() => toggleEdit(field)}>{isEditing ? t('intentCollapse') : t('intentEdit')}</button>
            : <span className="csIntentLock">{field.source === 'explicit' ? t('intentLocked') : t('intentDefault')}</span>}
        </div>
        {field.reason !== undefined && <div className="csIntentReason">{field.reason}</div>}
        {field.confidence !== undefined && <div className="csIntentReason">{field.confidence}</div>}
        {isEditing && (
          <div className="csIntentEditor">
            <div className="csIntentEditorTitle">{t('intentChangeTitle', { label: field.label })}</div>
            {options.length > 0 && (
              <div className="csIntentOptions">
                {options.map(option => (
                  <button
                    type="button"
                    key={option}
                    className={option === editing[field.key] ? 'csSelected' : ''}
                    onClick={() => setEditing(prev => ({ ...prev, [field.key]: option }))}
                  >{option}</button>
                ))}
              </div>
            )}
            <textarea
              className="csFieldInput csIntentTextarea"
              value={editing[field.key] ?? ''}
              disabled={settled}
              onChange={event => setEditing(prev => ({ ...prev, [field.key]: event.target.value }))}
            />
            <div className="csIntentEditorActions">
              <button type="button" onClick={() => cancelEdit(field.key)}>{t('intentCancel')}</button>
              <button type="button" className="csIntentDone" onClick={() => commitEdit(field.key)}>{t('intentDone')}</button>
            </div>
          </div>
        )}
      </div>
    )
  }
  const { primary, more } = intentCardSections(props.fields)
  const renderGroup = (source: string, rows: StudioIntentField[]): ReactElement | null => {
    if (rows.length === 0) return null
    const meta = INTENT_TITLES[source] ?? { title: 'intentOtherTitle', badge: 'intentEditableBadge' } as const
    return (
      <div className="csIntentGroup" key={source}>
        <div className="csIntentGroupTitle">
          {t(meta.title)}<span className="csIntentBadge">{t(meta.badge)}</span>
          <span className="csIntentCount">{t('intentItemCount', { count: rows.length })}</span>
        </div>
        {rows.map(renderRow)}
      </div>
    )
  }
  return (
    <div className="csQuestionCard csIntentCard">
      <span className="csQuestionLabel">
        <em className="csQuestionIcon">✦</em>
        {props.question}
        <i className="csIntentHint">{t('intentHint')}{changedCount > 0 ? t('intentHintChanged', { count: changedCount }) : ''}</i>
      </span>
      {renderGroup('needsUser', primary.filter(field => field.source === 'needsUser'))}
      {renderGroup('inferred', primary.filter(field => field.source === 'inferred'))}
      {more.length > 0 && (
        <details className="csIntentMore" open={moreOpen} onToggle={event => setMoreOpen(event.currentTarget.open)}>
          <summary>{t('intentMoreSummary', { count: more.length })}</summary>
          <div className="csIntentGroup">
            {more.map(renderRow)}
          </div>
        </details>
      )}
      <button type="button" className="csQuestionConfirm" disabled={settled} onClick={submit}>
        {settled ? t('intentSubmitted') : t('intentContinue')}
      </button>
      {props.note !== null && <span className="csWorkflowState">{props.note}</span>}
    </div>
  )
})

/**
 * 放手跑降级窄条（CV-216）：Host 本回合**根本没问用户**（`autoAnswerFor` 短路），
 * 卡片降级为不可交互的一行记录 —— 选项 chips / 确认按钮 / 自由输入框一律不渲染。
 *
 * 不整条隐藏：它就是「这里本该提问、但放手跑替你定了」的唯一痕迹，和画布上其它
 * 节点一样应当可追溯。实测截图里用户困惑的正是「放手跑为什么还弹选项」。
 */
const AutoAnsweredNote = memo(function AutoAnsweredNote(
  props: { question: string; note: string | null },
) {
  return (
    <div className="csQuestionCard csQuestionAuto">
      <span className="csQuestionLabel">
        <em className="csQuestionIcon">✦</em>
        {props.question}
      </span>
      <span className="csQuestionAutoNote">{props.note}</span>
    </div>
  )
})

/** 对话区内联点选卡片渲染器。 */
export const QuestionNodeView = memo(function QuestionNodeView(
  props: ChatNodeViewProps<'canvas-studio-question'> & { hooks: QuestionCaptureHooks },
) {
  const { node, hooks } = props
  const { t, snapshot } = useStudioUi()
  const data = node.data
  const questionText = data.questionKey != null ? t(data.questionKey) : data.question
  const noteText = data.note === null
    ? null
    : (data.noteKey != null ? t(data.noteKey) : questionNoteText(data.note, snapshot.active))
  // CV-002/CV-049：自由输入框缺省开启（allowFreeText=false 才隐藏）。
  // CV-062：统一两段式交互——单选/多选都是「点选 → 确认」（单选点新项自动
  // 替换旧项，防误触），确认按钮实时预览所选；答案以「、」拼接提交。本地
  // submitted 先行锁定提交态——工具结果回流（note）有延迟，期间防重复提交。
  const [freeText, setFreeText] = useState('')
  const [selected, setSelected] = useState<string[]>([])
  const [submitted, setSubmitted] = useState(false)
  const settled = data.note !== null || submitted
  // CR-089：权威结果（note）回流时清空本地选态/输入——避免「已选 A +
  // 已取消/超时」这类冲突展示（本地 selected 残留会与 note 语义打架）。
  useEffect(() => {
    if (data.note !== null) {
      setSelected([])
      setFreeText('')
    }
  }, [data.note])
  // CV-216：分叉必须晚于 hooks（早于 useState/useEffect 会破坏 hooks 调用顺序）。
  if (data.autoAnswered) return <AutoAnsweredNote question={questionText} note={noteText} />
  const handleAnswer = (value: string): void => {
    if (settled) return
    const projectId = hooks.getSelectedProjectId()
    if (projectId !== null) hooks.onAnswer(projectId, value)
  }
  // 意图卡分叉必须晚于所有 hooks（CV-216），且独立于单题点选的渲染路径。
  if (data.fields !== null && data.fields.length > 0) {
    return (
      <IntentCardView
        question={questionText}
        fields={data.fields}
        note={noteText}
        onAnswer={handleAnswer}
      />
    )
  }
  const handleOptionClick = (option: string): void => {
    if (settled) return
    setSelected(prev => data.multiSelect
      ? (prev.includes(option) ? prev.filter(item => item !== option) : [...prev, option])
      : [option])
  }
  const confirmLabel = data.multiSelect
    ? t('questionConfirmMulti', { count: selected.length })
    : (selected.length > 0 ? t('questionConfirmOption', { option: selected[0] ?? '' }) : t('questionConfirm'))
  const submitSelected = (): void => {
    if (selected.length === 0 || settled) return
    handleAnswer(selected.join(t('questionMultiSeparator')))
    setSubmitted(true)
  }
  const submitFreeText = (): void => {
    const value = freeText.trim()
    if (value.length === 0 || settled) return
    handleAnswer(value)
    setSubmitted(true)
  }
  return (
    <div className="csQuestionCard">
      <span className="csQuestionLabel">
        <em className="csQuestionIcon">✦</em>
        {questionText}
        <i className="csQuestionHint">{t('questionHint')}</i>
      </span>
      {shouldRenderStyleGrid(data.options) ? (
        <>
          <div className="csStyleDemoGrid">
            {data.options.map(option => {
              const skill = styleDemoSkill(option)
              if (skill === null) return null
              const recommended = isRecommendedOption(option)
              const label = cleanStyleOption(option)
              // CV-116：GIF 是否存在以 catalog 的 demo 字段为准（单点真相）。缺失时
              // 渲染降级占位而不是丢弃卡片——否则该风格在澄清里根本选不到。
              const demo = getSkillEntry(skill)?.demo
              return (
                <button
                  key={option}
                  type="button"
                  className={`csStyleDemoCard${selected.includes(option) ? ' csSelected' : ''}`}
                  disabled={settled}
                  onClick={() => { handleOptionClick(option) }}
                >
                  {demo === undefined ? (
                    <span className="csStyleDemoFallback" title={t('styleDemoFallbackTitle')}>{t('styleDemoFallback')}</span>
                  ) : (
                    <img
                      className="csStyleDemoImg"
                      loading="lazy"
                      src={`/canvas-studio/style-demos/${demo}`}
                      alt={label}
                    />
                  )}
                  <span className="csStyleDemoName">
                    {label}
                    {recommended && <em className="csStyleDemoBadge">{t('styleDemoRecommended')}</em>}
                  </span>
                </button>
              )
            })}
          </div>
          {/* CV-151：网格模式下的未命中选项（如「我自己描述」兜底项）照常渲染，
              不再被吞——旧实现 `return null` 会让用户选不到这个按钮。 */}
          {data.options.some(option => styleDemoSkill(option) === null) && (
            <div className="csQuestionOptions">
              {data.options.filter(option => styleDemoSkill(option) === null).map(option => (
                <button
                  key={option}
                  type="button"
                  className={selected.includes(option) ? 'csSelected' : undefined}
                  disabled={settled}
                  onClick={() => { handleOptionClick(option) }}
                >
                  {option}
                </button>
              ))}
            </div>
          )}
        </>
      ) : (
        <div className="csQuestionOptions">
          {data.options.map(option => (
            <button
              key={option}
              type="button"
              className={selected.includes(option) ? 'csSelected' : undefined}
              disabled={settled}
              onClick={() => { handleOptionClick(option) }}
            >
              {option}
            </button>
          ))}
        </div>
      )}
      <button
        type="button"
        className="csQuestionConfirm"
        disabled={settled || selected.length === 0}
        onClick={submitSelected}
      >
        {confirmLabel}
      </button>
      {data.allowFreeText && (
        <div className="csQuestionFree">
          <input
            value={freeText}
            placeholder={t('questionFreePlaceholder')}
            disabled={settled}
            onChange={event => { setFreeText(event.target.value) }}
            onKeyDown={event => { if (event.key === 'Enter') submitFreeText() }}
          />
          <button type="button" disabled={settled} onClick={submitFreeText}>{t('questionSubmit')}</button>
        </div>
      )}
      {settled && noteText !== null && (
        <span className="csWorkflowState">{noteText}</span>
      )}
    </div>
  )
})

/**
 * 创建 ask_user_choice 的对话节点定义（纯事件组装；渲染交互见 QuestionNodeView）。
 * @returns 注册进 `ctx.conversationEvents` 的 definition。
 */
export function createQuestionCaptureDefinition():
  ConversationNodeDefinition<StudioQuestionChatData> {
  return {
    kind: 'canvas-studio-question',
    target: 'chat',
    match(event: ConversationMatch['event']): { id: string; role: 'start' | 'update' } | null {
      if (event.type === 'tool/call') {
        const data = event.data as { callId: unknown; name: string }
        if (data.name === 'ask_user_choice' || data.name === 'confirm_intent_card') {
          return { id: String(data.callId), role: 'start' }
        }
        return null
      }
      if (event.type === 'tool/result') {
        // CR-018：message.source 盲访问点——缺结构时直接不匹配，避免 TypeError
        // 阻断事件处理（与 asset-capture 的 tool/result 同一防御）。
        const source = (event.data as { message?: { source?: { callId?: unknown } } }).message?.source
        if (source === undefined || source === null || source.callId === undefined || source.callId === null) return null
        return { id: String(source.callId), role: 'update' }
      }
      return null
    },
    start: (_context, startMatch) => {
      const data = startMatch.event.data as { arguments?: unknown }
      // 建节点时还不知道 Host 有没有真的问（那要等 tool/result 的文本到手），先按
      // 「真问了」渲染；`update` 读到放手跑标记后再翻成自动应答窄条。
      return { ...parseQuestionArguments(data.arguments), autoAnswered: false, note: null, noteKey: null }
    },
    update: (context, updateMatch) => {
      if (updateMatch.event.type !== 'tool/result') return context.state
      const data = updateMatch.event.data as { error?: unknown; message: { content?: unknown } }
      if (data.error !== undefined) {
        if (typeof data.error === 'string') return { ...context.state, note: data.error, noteKey: null }
        return { ...context.state, note: '', noteKey: 'questionCancelled' }
      }
      const text = extractResultNote(data.message?.content)
      // CV-216：结果文本带了放手跑标记 ⇒ 本回合 Host 根本没问用户。翻成窄条，并把
      // 那段 500 字长文摘成一行 —— 原文里既有正确答案也有一整段规格说明，直接塞进
      // 窄条会撑爆对话区。
      const autoSummary = autoAnswerSummary(text)
      if (autoSummary !== null) {
        return { ...context.state, autoAnswered: true, note: autoSummary, noteKey: null }
      }
      return { ...context.state, note: text, noteKey: null }
    },
    buildViewNode: (context: ConversationNodeContext<StudioQuestionChatData>) => {
      const state = context.state
      if (state === undefined) return null
      const anchorSeq = context.start?.event.seq ?? context.matches[0]?.event.seq ?? 0
      const location = context.start?.location ?? context.matches[0]?.location ?? { kind: 'unresolved' as const }
      return {
        key: context.key,
        kind: 'canvas-studio-question',
        id: context.id,
        target: 'chat',
        anchorSeq,
        location,
        visibility: 'visible',
        data: state,
      }
    },
  }
}

/**
 * 注册对话区点选卡片：definition（事件组装）+ 渲染器（keyed seat）。
 * @param ctx - active client context。
 * @param hooks - 与 apply 世界的接线。
 * @returns 注销函数。
 */
export function registerQuestionChatNode(ctx: Context, hooks: QuestionCaptureHooks): () => void {
  const disposeDefinition = ctx.uiConversation.events.register(
    createQuestionCaptureDefinition() as never,
  )
  const disposeRenderer = ctx.slots.inject('conversation.chat.node' as never, () => ctx.slots.register(
    { name: 'conversation.chat.node', key: 'canvas-studio-question' } as never,
    ((props: ChatNodeViewProps<'canvas-studio-question'>) => (
      <QuestionNodeView {...props} hooks={hooks} />
    )) as never,
  ))
  return () => {
    disposeRenderer()
    disposeDefinition()
  }
}
