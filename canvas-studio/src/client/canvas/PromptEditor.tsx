import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react'
import {
  irReplaceSegment,
  irSegmentBody,
  irSegmentize,
  PROMPT_PREVIEW_LINES,
  promptLineCount,
  promptShapeOf,
} from '../../prompt-shape.js'
import { useStudioUi } from '../studio-locale.js'

/** 编辑档位（按改动规模升级，而不是给长文本一个更大的框了事）。 */
type PromptStage = 'read' | 'inline' | 'expand'

/** Props for the prompt editor (the three-stage editor). */
export interface PromptEditorProps {
  /** 节点 id —— 切换节点时用它重置草稿（同 CV-001 的 `key` 手法）。 */
  nodeId: string
  /** 字段标签（音乐节点有两个字段：音乐描述 / 歌词）。 */
  label: string
  /** 已保存的值（外部真相；提交后由上层回写再流回来）。 */
  value: string
  /** 提交新值。**只在内容真的变了时**才被调用。 */
  onCommit(next: string): void
  /** 编辑中禁用（例如该节点正在生成）。 */
  disabled?: boolean
  /** REQ-003 B1：挂载即进就地档并聚焦正文（画布浮层用）；缺省从只读档开始。 */
  autoEdit?: boolean
  /** REQ-003 F5：草稿种子（重开浮层时回填未保存草稿）；缺省从已保存值开始。 */
  seedDraft?: string
  /**
   * REQ-003 D5/F5：草稿镜像回调 —— 每次草稿变化（含重置）上报给宿主，
   * 用于「未保存 / 已改 N 处」读数。**不是**第二条写回路径：写回仍只走 `onCommit`。
   */
  onDraftChange?(draft: string): void
  /**
   * REQ-003 F6：Cmd/Ctrl+Enter 的宿主去向。画布浮层把它接成「保存并重试」；
   * 缺省保持既有语义（= 提交当前档）。触发即 stopPropagation，宿主根节点不重复响应。
   */
  onCmdEnter?(): void
  /**
   * CV-283（输入框卡 bare 模式）：恒就地档 —— 不出 header（标签/字数/档位按钮）与
   * 只读档，草稿永不回读态（外部值变化只同步草稿、不换档），Esc 交还宿主
   * （卡的 Esc = 关卡保草稿，编辑器不再吞）。
   */
  bare?: boolean
  /**
   * CV-283：bare 模式下**裸 Enter 发送**（演示 canvas-imagenode L2603：
   * `Enter && !shiftKey → generate()`；Shift+Enter 换行）。IME 组合中（isComposing）
   * 不拦 —— 那一下 Enter 是确认候选词，不是发送。
   */
  onEnterSend?(): void
}

/**
 * REQ-003 C1：外层「保存并重试」要先**落当前草稿**再触发重试 —— 草稿是本组件的
 * 内部状态，外部拿不到，只能经这个句柄驱动同一条 commit 路径（内容没变就不会写回，
 * 与内部「保存」按钮完全同语义；不另开第二条写回口径）。
 */
export interface PromptEditorHandle {
  commit(): void
  /**
   * REQ-031 Step 3（F25）：把一段短语（运镜官方英文名）追加到草稿尾部——
   * 空草稿直接落词，非空用「，」连接（与前缀注入同款分隔）。**只动草稿**：
   * 不提交、不换档，用户退格即删；发送/保存时走同一条 commit 通路落字段。
   */
  appendText(text: string): void
  /**
   * 2026-12-23：把草稿整体设回指定文本（图片编辑卡「恢复原设置」回填原提示词）。
   * 只动草稿，不提交 —— 写回仍只走 `onCommit` 一条口径。
   */
  setDraft(text: string): void
}

/**
 * 提示词编辑器 —— **三档**，按改动规模逐级升格：
 *
 * | 档 | 形态 | 适合 |
 * |---|---|---|
 * | 一档 · 就地 | 点只读文本 → 原位变自增高 textarea，失焦提交 | 改几个词 |
 * | 二档 · 展开 | 编辑器升格占满右栏，带保存 / 取消 | 重写一段 |
 * | 三档 · 聚焦 | 居中大窗，左「已保存基准」右「编辑」并排 | 整篇重写 |
 *
 * 为什么不直接把单行 input 换成大 textarea：单行框的毛病不是「小」，而是**看不见
 * 自己在改什么也要一次改到位**。分档之后常见操作（改个词）留在原位、零跳转；只有
 * 真的要大改时才让界面让位。
 *
 * ## 两条语义（2026-09-16 拍板）
 *
 * 1. **编辑 = 写本地字段**：`onCommit` 只写回 `generationPrompt`，**不触发任何生成**。
 * 2. 要真的重跑，用户改完再点「重试」—— 于是「改完后悔」不需要付一次生成的钱。
 *
 * ## REQ-003 D 组：只读档按**内容形态**换展示（由内容算，不由用户手选）
 *
 * | 形态 | 只读档表现 | 整篇改去哪 |
 * |---|---|---|
 * | short | 全文（点进就地档） | 不需要 |
 * | long | 读数「N 行 / M 字」+ 前 3 行预览 +「展开编辑」—— 就地档**不硬撑全文** | 展开档（高度有上限） |
 * | ir | **段名常显、段体折叠**，点段名只展开要改的那段（段内编辑按行号 splice 回原文，其余逐字节不动） | 聚焦档 |
 */
export const PromptEditor = forwardRef<PromptEditorHandle, PromptEditorProps>(function PromptEditor(props, ref) {
  const { t } = useStudioUi()
  const { nodeId, label, value, onCommit, disabled = false, autoEdit = false, seedDraft, onDraftChange, onCmdEnter, bare = false, onEnterSend } = props
  const [stage, setStage] = useState<PromptStage>(autoEdit || bare ? 'inline' : 'read')
  const [focusOpen, setFocusOpen] = useState(false)
  const [draft, setDraft] = useState(seedDraft ?? value)
  /** D3：正在编辑的 IR 段（只读档；null = 全部折叠）。 */
  const [segEditing, setSegEditing] = useState<number | null>(null)
  const [segBody, setSegBody] = useState('')
  /**
   * CV-515（U2）：bare 模式下 ir 形态**默认分段视图**（段名常显、点段名只改那段），
   * 可切回整篇 textarea（裸 Enter 发送语义只在整篇档保留）。分段编辑里 Enter 换行
   * ——节拍段是多行正文，把「回车」劫持成发送会把写一半的段落发出去。
   */
  const [bareSeg, setBareSeg] = useState(true)
  const inlineRef = useRef<HTMLTextAreaElement>(null)
  const expandRef = useRef<HTMLTextAreaElement>(null)
  const focusRef = useRef<HTMLTextAreaElement>(null)
  const segRef = useRef<HTMLTextAreaElement>(null)

  // 节点切换 / 外部值变化 ⇒ 草稿回到真相。少了这一步，从一个节点切到另一个
  // 会把上一个节点的草稿当成新节点的内容显示出来。
  // 挂载那一跳不算「变化」（autoEdit / seedDraft 要的就是挂载即编辑态）—— 用 prev
  // 对照把首帧挡掉，否则初始编辑档会被这里的 setStage('read') 立刻冲掉。
  const truthRef = useRef({ nodeId, value })
  useEffect(() => {
    const prev = truthRef.current
    if (prev.nodeId === nodeId && prev.value === value) return
    const nodeSwitched = prev.nodeId !== nodeId
    truthRef.current = { nodeId, value }
    // bare（CV-283）：卡就是编辑面 —— 外部值流回只同步草稿，绝不退回只读档
    // （提交回写会让 value 变化，若这里换档，发送途中输入框会跳成只读）。
    // 同节点的值变化做「合并」：草稿还停在旧值才跟上新值，用户已继续在打的字不被冲掉；
    // 换节点是硬同步（上一个节点的草稿绝不能漏进新节点）。
    if (bare && !nodeSwitched) {
      setDraft(previous => (previous === prev.value ? value : previous))
      return
    }
    setDraft(value)
    if (bare) return
    setStage('read')
    setFocusOpen(false)
    setSegEditing(null)
  }, [nodeId, value, bare])

  // D5：草稿镜像。依赖只有 draft —— 宿主传内联回调也不会每次渲染都触发
  // （否则「回调换新 → effect → setState → 再渲染」就是死循环）。闭包取的
  // 是本次渲染的回调，语义不变。
  useEffect(() => {
    if (onDraftChange !== undefined) onDraftChange(draft)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft])

  // 一档：自增高。用 layout effect —— 不然会先看到一帧原高度、再跳一下。
  useLayoutEffect(() => {
    const el = stage === 'inline' ? inlineRef.current : null
    if (el === null) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight}px`
  }, [draft, stage])

  // 焦点进到正在编辑的那一档。三档是三个不同节点，各走各的（不能共用一个 ref）。
  useEffect(() => {
    if (focusOpen) focusRef.current?.focus()
    else if (stage === 'expand') expandRef.current?.focus()
    else if (stage === 'inline') inlineRef.current?.focus()
    else if (stage === 'read' && segEditing !== null) segRef.current?.focus()
  }, [stage, focusOpen, segEditing])

  // 内部 commit 暴露给持有 ref 的宿主（画布浮层的「保存并重试」先落字段再重试）。
  useImperativeHandle(ref, () => ({ commit, appendText, setDraft: setDraftValue }))

  const commit = (): void => {
    if (draft !== value) onCommit(draft)
    if (!bare) setStage('read')
    setFocusOpen(false)
    setSegEditing(null)
  }
  const appendText = (text: string): void => {
    if (disabled) return
    setDraft(previous => {
      const trimmed = previous.replace(/[\s，,]+$/u, '')
      return trimmed.length === 0 ? text : `${trimmed}，${text}`
    })
  }
  const setDraftValue = (text: string): void => {
    if (disabled) return
    setDraft(text)
  }
  const cancel = (): void => {
    setDraft(value)
    if (!bare) setStage('read')
    setFocusOpen(false)
    setSegEditing(null)
  }
  /** 就地档的失焦提交：内容没变就只是退出编辑态，不写回。bare 不换档（卡常驻编辑态）。 */
  const commitInline = (): void => {
    if (draft !== value) onCommit(draft)
    if (!bare) setStage('read')
  }
  /** D3：段体提交 —— 按行号 splice 回原文本，其余段逐字节不动。 */
  const commitSegment = (): void => {
    if (segEditing === null) return
    const segments = irSegmentize(value)
    const segment = segments[segEditing]
    if (segment !== undefined) {
      const next = irReplaceSegment(value, segment, segBody)
      if (next !== value) onCommit(next)
    }
    setSegEditing(null)
  }

  const onKeyDown = (
    event: React.KeyboardEvent<HTMLTextAreaElement>,
    commitFn: () => void,
    allowBareSend = true,
  ): void => {
    // bare 裸 Enter = 发送（演示 canvas-imagenode L2603：Enter && !shiftKey →
    // generate()；Shift+Enter 换行）。IME 组合中的 Enter 是确认候选词，不拦。
    // CV-515（U2）：分段编辑的 textarea 传 allowBareSend=false —— Enter 是换行。
    if (bare && onEnterSend !== undefined && allowBareSend && event.key === 'Enter' && !event.shiftKey) {
      if (event.nativeEvent.isComposing) return
      event.preventDefault()
      onEnterSend()
      return
    }
    if (event.key === 'Escape') {
      // bare：编辑器**不吞** Esc —— 冒泡给输入框卡（关卡保草稿，CV-283 拍板）。
      if (bare) return
      event.stopPropagation()
      cancel()
      return
    }
    // Cmd/Ctrl+Enter = 提交（长文本里回车是换行，不能抢）。宿主接了 onCmdEnter
    // 时交宿主（浮层 = 保存并重试），并拦冒泡 —— 宿主根节点不再重复响应。
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault()
      if (onCmdEnter !== undefined) {
        event.stopPropagation()
        onCmdEnter()
      } else {
        commitFn()
      }
    }
  }

  const shape = promptShapeOf(value)
  const segments = shape === 'ir' ? irSegmentize(value) : []
  const valueLines = promptLineCount(value)
  const preview = value.split('\n').slice(0, PROMPT_PREVIEW_LINES).join('\n')

  const header = (
    <div className="csPromptHead">
      <span className="csPromptLabel">{label}</span>
      <span className="csPromptCount">{t('promptCharCount', { count: value.length })}</span>
      {!disabled && (
        <span className="csPromptTools">
          {stage === 'read' && (
            <>
              <button type="button" className="csDetailButton" title={t('promptEditTitle')} onClick={() => { setDraft(value); setStage('inline') }}>{t('libEdit')}</button>
              <button type="button" className="csDetailButton" title={t('promptExpandTitle')} onClick={() => { setDraft(value); setStage('expand') }}>{t('promptExpand')}</button>
            </>
          )}
          <button type="button" className="csDetailButton" title={t('promptFocusTitle')} onClick={() => { setDraft(value); setFocusOpen(true) }}>{t('promptFocus')}</button>
        </span>
      )}
    </div>
  )

  /** IR 分段视图：段名常显、段体折叠，点段名只展开要改的那段（只读档与 bare 分段档共用）。 */
  const segView = (
    <div className="csPromptSegs">
      {segments.map((segment, index) => (
        <div className="csPromptSeg" key={`${segment.name ?? '(body)'}-${index}`}>
          <button
            type="button"
            className="csPromptSegHead"
            title={segEditing === index ? undefined : t('promptExpandSegTitle')}
            onClick={() => {
              if (disabled) return
              if (segEditing === index) { setSegEditing(null); return }
              setSegEditing(index)
              setSegBody(irSegmentBody(value, segment))
            }}
          >
            <span className="csPromptSegMark">{segEditing === index ? '▾' : '▸'}</span>
            <span className="csPromptSegName">{segment.name ?? t('promptSegBodyName')}</span>
            <span className="csPromptSegCount">{t('promptSegLines', { count: Math.max(segment.bodyEnd - segment.bodyStart, 0) })}</span>
          </button>
          {segEditing === index && (
            <div className="csPromptSegBody">
              <textarea
                ref={segRef}
                className="csPromptArea csPromptAreaSeg"
                value={segBody}
                onChange={event => { setSegBody(event.target.value) }}
                onBlur={commitSegment}
                onKeyDown={event => { onKeyDown(event, commitSegment, false) }}
              />
            </div>
          )}
        </div>
      ))}
    </div>
  )

  /** 只读档正文：按形态分流（D1）。 */
  const readOnlyBody = shape === 'long'
    ? (
      // 就地档不硬撑全文：读数 + 前 3 行预览 + 展开入口。点击预览 = 展开。
      <div className="csPromptLongRead">
        <span className="csPromptLongMeta">{t('promptLongMeta', { lines: valueLines, chars: value.length })}</span>
        <pre
          className="csPromptText csPromptLongPreview"
          role="button"
          tabIndex={disabled ? -1 : 0}
          title={disabled ? undefined : t('promptClickExpandTitle')}
          onClick={() => { if (!disabled) { setDraft(value); setStage('expand') } }}
        >{preview}{valueLines > PROMPT_PREVIEW_LINES ? '\n…' : ''}</pre>
        {!disabled && (
          <span className="csPromptLongTools">
            <button type="button" className="csDetailButton" onClick={() => { setDraft(value); setStage('expand') }}>{t('promptExpandEdit')}</button>
          </span>
        )}
      </div>
    )
    : shape === 'ir'
      ? segView
      : (
        <pre
          className="csPromptText"
          role="button"
          tabIndex={disabled ? -1 : 0}
          title={disabled ? undefined : t('promptClickInlineTitle')}
          onClick={() => { if (!disabled) { setDraft(value); setStage('inline') } }}
          onKeyDown={event => { if (!disabled && event.key === 'Enter') { setDraft(value); setStage('inline') } }}
        >
          {value.length > 0 ? value : t('promptEmptyClick')}
        </pre>
      )

  return (
    <div className="csPrompt">
      {!bare && header}
      {stage === 'read' && !bare && readOnlyBody}
      {/* CV-515（U2）：bare 模式 ir 形态默认分段视图；「整篇」切回 textarea
          （裸 Enter 发送语义只在整篇档保留），「分段」再切回来。 */}
      {bare && shape === 'ir' && bareSeg && (
        <div className="csPromptSegsBare">
          <div className="csPromptSegsBar">
            <span className="csPromptSegsMeta">{t('promptBareSegMeta', { count: segments.length })}</span>
            <button type="button" className="csDetailButton" title={t('promptWholeTitle')} onClick={() => { setBareSeg(false) }}>{t('promptWhole')}</button>
          </div>
          {segView}
        </div>
      )}
      {(stage === 'inline' || bare) && !(bare && shape === 'ir' && bareSeg) && (
        bare && shape === 'ir' ? (
          <div className="csPromptSegsBar">
            <button type="button" className="csDetailButton" title={t('promptSplitTitle')} onClick={() => { setBareSeg(true) }}>{t('promptSplit')}</button>
          </div>
        ) : null
      )}
      {(stage === 'inline' || bare) && !(bare && shape === 'ir' && bareSeg) && (
        <textarea
          ref={inlineRef}
          className="csPromptArea csPromptAreaAuto"
          value={draft}
          rows={1}
          onChange={event => { setDraft(event.target.value) }}
          onBlur={commitInline}
          onKeyDown={event => { onKeyDown(event, commitInline) }}
        />
      )}
      {stage === 'expand' && (
        <>
          <textarea
            ref={expandRef}
            className="csPromptArea csPromptAreaFill"
            value={draft}
            onChange={event => { setDraft(event.target.value) }}
            onKeyDown={event => { onKeyDown(event, commit) }}
          />
          <div className="csPromptFoot">
            <span className="csPromptHint">{t('promptExpandHint')}</span>
            {/* D4：整篇重写引导到既有聚焦档（1040×640 双栏），不新造第四档。 */}
            {!disabled && (
              <button type="button" className="csDetailButton" title={t('promptFocusTitle')} onClick={() => { setFocusOpen(true) }}>{t('promptFocusEdit')}</button>
            )}
            <button type="button" className="csDetailButton csDetailButtonActive" onClick={commit}>{t('promptSave')}</button>
            <button type="button" className="csDetailButton" onClick={cancel}>{t('promptCancel')}</button>
          </div>
        </>
      )}
      {!bare && stage === 'read' && (
        <p className="csPromptHint">{t('promptReadHint')}</p>
      )}
      {focusOpen && (
        <div
          className="csPromptFocusBackdrop"
          // 点遮罩 = 取消（草稿丢弃），与 Esc 同一语义。
          onPointerDown={event => { if (event.target === event.currentTarget) cancel() }}
        >
          <div className="csPromptFocus" role="dialog" aria-label={t('promptFocusAria', { label })}>
            <header className="csPromptFocusHead">
              <span className="csPromptFocusTitle">{label}</span>
              <span className="csPromptCount">{t('promptFocusCount', { draft: draft.length, saved: value.length })}</span>
              <button type="button" className="csDetailDrawerClose" onClick={cancel} aria-label={t('promptClose')}>×</button>
            </header>
            <div className="csPromptFocusBody">
              {/* 左窗是**只读基准**（当前已保存的那一版），右窗才是编辑区 ——
                  大改时最需要的是「原来写的是什么」，而不是更大的空白。 */}
              <section className="csPromptFocusPane">
                <h4 className="csPromptFocusPaneTitle">{t('promptSaved')}</h4>
                <pre className="csPromptText csPromptTextBench">{value.length > 0 ? value : t('promptSavedEmpty')}</pre>
              </section>
              <section className="csPromptFocusPane">
                <h4 className="csPromptFocusPaneTitle">{t('libEdit')}</h4>
                <textarea
                  ref={focusRef}
                  className="csPromptArea csPromptAreaBench"
                  value={draft}
                  onChange={event => { setDraft(event.target.value) }}
                  onKeyDown={event => { onKeyDown(event, commit) }}
                />
              </section>
            </div>
            <footer className="csPromptFocusFoot">
              <span className="csPromptHint">{t('promptFocusHint')}</span>
              <button type="button" className="csDetailButton csDetailButtonActive" onClick={commit}>{t('promptSave')}</button>
              <button type="button" className="csDetailButton" onClick={cancel}>{t('promptCancel')}</button>
            </footer>
          </div>
        </div>
      )}
    </div>
  )
})
