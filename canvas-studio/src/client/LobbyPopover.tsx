/**
 * REQ-028：首页输入框的**统一「chip 触发器 + 悬浮气泡弹出框」组件**。
 *
 * 演示（docs/assets/library-2026-10-06/video-agent-inputbox.html）把所有选择项
 * 统一成一套规格，这里逐条落地：
 *
 * - **定位**：portal 到 `document.body` + `position: fixed`（视口坐标由本组件量
 *   触发器后写入），默认在触发器上方 11px 向上展开（参考内容方框在输入框顶部，
 *   改向下展开、尖角翻到上沿）；上方/下方放不下时按视口可用空间自动翻转，水平
 *   越出视口时夹回。**为什么必须 portal**（2026-12-21 首页改版后）：改版把
 *   `.csChat` 压成 `height: auto`，宿主对话链路（`.csConversation` 的
 *   `overflow: hidden` 与宿主 `.scrollBody` 的 `overflow-y: auto`）的裁切盒
 *   贴着卡片上沿，absolute 向上展开的气泡被拦腰裁掉；`.csFrame` 自身的
 *   `overflow-y: auto` 与 `container-type: size` 也会困住 fixed 子树。portal
 *   到 body 直接在根层叠上下文参与排序（与 ProjectRowMenu 同一结论）。
 * - **小尖角**：10×10 方块旋转 45°（::after），水平位置读 `--lobby-pop-arrow-x` 指向
 *   触发器中心（左右留 16px 不让尖角出圆角），跟随面板同底色与描边。
 * - **面板**：宽按内容 226–268px（调用方传），圆角 12px，内边距 6px。
 * - **菜单项**：固定行高 34px，左打勾 13px + 主文案 12.5px + 右侧 meta 10.5px；
 *   选中态＝勾亮起 + 文案提亮 + meta 变琥珀色。选中语义照进 `aria-pressed`
 *   （本仓 chip 选中态的唯一来源约定，样式只读属性）。
 * - **展开动效**：opacity 0→1 + translateY(6px→0)，150ms（transition 实现，
 *   不占 @keyframes 三语义配额）；展开时触发器同步高亮、caret 旋转 180°。
 * - **关闭**：点面板外 / Esc / 再点一次触发器；**同一时刻只允许一个面板展开**
 *   —— 开新面板前先关掉本模块已登记的其它面板（模块级登记表，跨组件互斥：
 *   三枚规格 chip 在宿主卡的工具行里，参考内容方框在 dock 行，四者共享一份互斥）。
 * - **hover 气泡**：同一个气泡组件复用于画幅 / 执行模式 chip（「当前：…」），
 *   面板展开时自动隐藏。
 *
 * ## 为什么触发器不写 `aria-haspopup="menu"`
 *
 * styles.ts 的 CV-259 规则 `.csChat [data-phase="hero"] button[aria-haspopup="menu"]`
 * 会把 hero 态卡片内**所有**菜单触发器 `display:none`（藏宿主的模型座椅与两个下拉
 * 用）。我们的 chip 就渲染在那张卡里 —— 写了该属性就会被误杀。故只用
 * `aria-expanded` + `aria-controls` 表达展开态（缺 haspopup 的语义损失小于整个
 * 入口消失），等宿主那条规则消失后再补齐。
 */
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactElement } from 'react'
import { createPortal } from 'react-dom'
import { useStudioUi } from './studio-locale.js'

/** 已展开面板的关闭回调登记表：开新面板前先全部关掉（单开互斥）。 */
const openClosers = new Set<() => void>()

/** 面板与触发器之间的间距（px，演示同款 11）。 */
const POP_GAP = 11
/** 视口边缘留白（px）—— 贴边会被读成「被裁了一半」。 */
const VIEWPORT_PAD = 8
/** 尖角中心距面板左右缘的最小距离（px；尖角 10×10 旋转 45°，留 16 不出圆角）。 */
const ARROW_INSET = 16

/** 面板的视口布局（由打开时实测触发器与面板尺寸算出）。 */
interface PopLayout {
  readonly left: number
  readonly top: number
  /** 实际展开方向：首选方向放不下时按可用空间翻转。 */
  readonly placement: 'up' | 'below'
  /** 尖角中心相对面板左缘的 x（px）。 */
  readonly arrowX: number
}

/** 选中态勾（13px，与演示同一枚 SVG）。 */
export function LobbyCheckGlyph(): ReactElement {
  return (
    <svg className="csLobbyMiChk" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M5 13l4 4L19 7" />
    </svg>
  )
}

export interface LobbySelProps {
  /** 触发按钮的**内容**（图标 + 读数 + caret；外壳由本组件统一画）。 */
  readonly chip: ReactElement
  /**
   * 触发按钮的类。缺省 = 统一药丸壳 `.csLobbyChip`；传入则**整体替换**外壳类
   * （参考内容方框用 `.csLobbyAttachAdd` —— 58×58 虚线方框不是药丸，与药丸壳
   * 叠加只会互相打架）。
   */
  readonly chipClassName?: string
  /** 无障碍名（触发按钮内容里若无可读文本则必须给）。 */
  readonly chipLabel: string
  /** 面板宽度（px；按内容 226–268，演示逐面板定宽）。 */
  readonly popWidth: number
  /** 面板对齐：默认贴左；触发器在卡右缘时用 right。 */
  readonly align?: 'left' | 'right'
  /** 展开方向：默认向上；参考内容方框在输入框顶部，用 below 向下展开。 */
  readonly expand?: 'up' | 'below'
  /** hover 气泡文案（「当前：…」）；不传则无气泡。面板展开时自动隐藏。 */
  readonly tip?: string
  /**
   * 面板内容（头 / 菜单 / 分隔 / 脚注，由调用方拼装）。收参数 `close`：
   * 单选类面板（模型、执行模式、时长预设、附件来源）选中即关，调 `close()`；
   * 多字段面板（画幅+分辨率）保持展开便于连续调，不理会即可。
   */
  readonly children: (close: () => void) => ReactElement
}

/**
 * 「chip 触发器 + 气泡弹出框」的统一外壳。展开态照进 `data-open`（样式只读
 * 属性，见 DD-08：属性选择器必须有真实的 .tsx 写入方）。
 */
export function LobbySel(props: LobbySelProps): ReactElement {
  const { chip, chipClassName, chipLabel, popWidth, align = 'left', expand = 'up', tip, children } = props
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLSpanElement>(null)
  const popRef = useRef<HTMLDivElement>(null)
  const popId = useId()
  /** 打开时实测得到的视口布局；关闭后保留旧值让淡出动画不跳位，下次打开重算。 */
  const [layout, setLayout] = useState<PopLayout | null>(null)

  const close = useCallback(() => { setOpen(false) }, [])

  useEffect(() => {
    if (!open) return
    // 单开互斥：登记自己，先关掉别人。
    openClosers.forEach((closer) => { if (closer !== close) closer() })
    openClosers.add(close)
    const onPointerDown = (event: MouseEvent): void => {
      const target = event.target as Node
      // 面板已 portal 到 body，不在 rootRef 子树里 —— 两处都要认，否则点面板内
      // 会被当成「点外面」先把面板关掉（点不到选项）。
      if (rootRef.current?.contains(target) === true) return
      if (popRef.current?.contains(target) === true) return
      setOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      openClosers.delete(close)
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open, close])

  /**
   * 打开时（paint 前）实测触发器与面板，按视口算 fixed 坐标。
   *
   * - 纵向：默认按 `expand` 方向展开；该方向放不下而反向空间更大时翻转，
   *   并把 top 夹进视口（面板本身比视口还高时只能贴顶）。
   * - 横向：默认贴触发器左缘，`align='right'` 贴右缘；越出视口就夹回来。
   * - 尖角：指向触发器水平中心（贴边夹取后仍不出圆角）。
   * - 捕获阶段监听 scroll / resize：大厅整页由 .csFrame 滚动，面板跟着触发器
   *   走，不会脱锚。
   */
  useLayoutEffect(() => {
    if (!open) return
    const place = (): void => {
      const trigger = rootRef.current
      const pop = popRef.current
      if (trigger === null || pop === null) return
      const rect = trigger.getBoundingClientRect()
      const vw = window.innerWidth
      const vh = window.innerHeight
      // 触发器被滚出视口 ⇒ 收起，避免 fixed 面板被夹在边缘悬空。
      if (rect.bottom < 0 || rect.top > vh || rect.right < 0 || rect.left > vw) {
        setOpen(false)
        return
      }
      // 用 offset 尺寸而不是 getBoundingClientRect：后者受入场 translateY 影响。
      const width = pop.offsetWidth
      const height = pop.offsetHeight
      const above = rect.top - POP_GAP - VIEWPORT_PAD
      const below = vh - rect.bottom - POP_GAP - VIEWPORT_PAD
      let placement: 'up' | 'below' = expand === 'below' ? 'below' : 'up'
      if (placement === 'up' && height > above && below > above) placement = 'below'
      if (placement === 'below' && height > below && above > below) placement = 'up'
      const top = placement === 'up'
        ? Math.max(VIEWPORT_PAD, rect.top - POP_GAP - height)
        : Math.min(vh - VIEWPORT_PAD - height, rect.bottom + POP_GAP)
      let left = align === 'right' ? rect.right - width : rect.left
      left = Math.min(Math.max(VIEWPORT_PAD, left), Math.max(VIEWPORT_PAD, vw - width - VIEWPORT_PAD))
      const centerX = rect.left + rect.width / 2 - left
      const arrowX = Math.min(Math.max(ARROW_INSET, centerX), Math.max(ARROW_INSET, width - ARROW_INSET))
      setLayout({ left, top, placement, arrowX })
    }
    place()
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [open, expand, align])

  const popStyle = {
    width: popWidth,
    ...(layout === null ? {} : { left: layout.left, top: layout.top }),
    '--lobby-pop-arrow-x': `${String(layout?.arrowX ?? 25)}px`,
  } as CSSProperties

  return (
    <span
      ref={rootRef}
      className="csLobbySel"
      data-open={open ? 'true' : undefined}
      data-expand={expand}
      data-align={align}
    >
      {tip !== undefined && <span className="csLobbyTip" role="presentation">{tip}</span>}
      <button
        type="button"
        className={chipClassName ?? 'csLobbyChip'}
        aria-expanded={open}
        aria-controls={open ? popId : undefined}
        aria-label={chipLabel}
        onClick={() => { setOpen((value) => !value) }}
      >
        {chip}
      </button>
      {createPortal(
        <div
          ref={popRef}
          className="csLobbyPop"
          id={popId}
          data-open={open ? 'true' : undefined}
          data-placement={layout?.placement ?? (expand === 'below' ? 'below' : 'up')}
          style={popStyle}
        >
          {children(close)}
        </div>,
        document.body,
      )}
    </span>
  )
}

/** 面板小节标题（10.5px 字距放大写风格，如「画幅比例」「输出分辨率」）。 */
export function LobbyPopHead({ children }: { children: string }): ReactElement {
  return <h4 className="csLobbyPopHead">{children}</h4>
}

/** 面板内分隔线。 */
export function LobbyDivider(): ReactElement {
  return <div className="csLobbyDv" role="presentation" />
}

/** 面板底部脚注（差异说明写这里，不占菜单行）。 */
export function LobbyPopFoot({ children }: { children: string }): ReactElement {
  return <p className="csLobbyPopFoot">{children}</p>
}

export interface LobbyMenuItemProps {
  /** 主文案（12.5px，选中提亮加粗）。 */
  readonly label: string
  /** 右侧 meta（10.5px；选中变琥珀色）。缺省不渲染。 */
  readonly meta?: string
  /** 选中态（aria-pressed 照进 DOM）。 */
  readonly selected?: boolean
  onSelect(): void
}

/** 统一菜单行（固定 34px 行高：勾 + 主文案 + 右侧 meta）。 */
export function LobbyMenuItem(props: LobbyMenuItemProps): ReactElement {
  const { label, meta, selected = false, onSelect } = props
  return (
    <button type="button" className="csLobbyMi" aria-pressed={selected} onClick={onSelect}>
      <LobbyCheckGlyph />
      <span className="csLobbyMiLb">{label}</span>
      {meta !== undefined && <span className="csLobbyMiMeta">{meta}</span>}
    </button>
  )
}

export interface LobbyRatioCardProps {
  /** 比例卡里的矩形小样（宽 × 高 px，按真实比例缩放到长边 36）。 */
  readonly boxWidth: number
  readonly boxHeight: number
  /** 主行（16:9 / 9:16）。 */
  readonly label: string
  /** 副行（横屏 / 竖屏）。 */
  readonly sub: string
  readonly selected: boolean
  onSelect(): void
}

/** 画幅大卡（上段两卡：比例矩形小样 + 两行文案；选中描边走 accent）。 */
export function LobbyRatioCard(props: LobbyRatioCardProps): ReactElement {
  const { boxWidth, boxHeight, label, sub, selected, onSelect } = props
  return (
    <button type="button" className="csLobbyRatio" aria-pressed={selected} onClick={onSelect}>
      <span className="csLobbyRatioBw">
        <span className="csLobbyRatioBox" style={{ width: boxWidth, height: boxHeight }} />
      </span>
      <span className="csLobbyRatioLb">{label}<br />{sub}</span>
    </button>
  )
}

export interface LobbyCustomRowProps {
  /** 该行是否处于选中态（选中才激活输入框）。 */
  readonly selected: boolean
  /** 输入框值（草稿秒数；未填为空串）。 */
  readonly value: string
  /** 秒数键入（草稿即改即回写，chip 读数随动）。 */
  onChange(value: string): void
  /** 点行（未选中时点行 = 选中并聚焦输入框）。 */
  onPick(): void
  /** 输入框按 Enter 提交（收起面板；缺省只保持展开）。 */
  onCommit?(): void
}

/**
 * 时长面板的「自定义」行：勾 + 行名 + 右侧数字输入框。
 *
 * 未选中时输入框 disabled 且呈静默态（无描边、降透明）——演示口径：不可键入
 * 也不可 Tab 聚焦；点行才激活并聚焦。Enter 提交（blur 收敛）由输入框自理。
 */
export function LobbyCustomRow(props: LobbyCustomRowProps): ReactElement {
  const { selected, value, onChange, onPick, onCommit } = props
  const { t } = useStudioUi()
  const inputRef = useRef<HTMLInputElement>(null)
  // 选中那一刻聚焦并全选：点行 → 直接键入（演示 pickCustom 同款）。
  useEffect(() => {
    if (!selected) return
    const input = inputRef.current
    if (input !== null && document.activeElement !== input) { input.focus(); input.select() }
  }, [selected])
  return (
    // 整行是一枚「选中自定义」的按钮，数字输入框嵌在里面（演示同结构）——
    // 外壳因此**不能**用 <button>（交互元素里嵌输入框是非法 HTML，聚焦会被
    // 浏览器拆台），用 div[role=button] + 键盘等价（Enter / Space 选中）。
    // 输入框自己的点击不再冒泡成「点行」，避免选中后点框重新走一遍 pick。
    <div
      className="csLobbySblock"
      role="button"
      tabIndex={0}
      aria-pressed={selected}
      aria-label={t('lobbyCustomAria')}
      onClick={() => { onPick() }}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onPick() }
      }}
    >
      <LobbyCheckGlyph />
      <span className="csLobbySlabel">{t('lobbyCustom')}</span>
      <span
        className="csLobbyNumwrap"
        onClick={(event) => { event.stopPropagation() }}
        onKeyDown={(event) => { event.stopPropagation() }}
        role="presentation"
      >
        <input
          ref={inputRef}
          type="number"
          className="csLobbyNumInput"
          min={1}
          max={300}
          step={1}
          inputMode="numeric"
          aria-label={t('lobbyCustomSecondsAria')}
          value={value}
          disabled={!selected}
          onChange={(event) => { onChange(event.target.value) }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') { event.preventDefault(); onCommit?.() }
          }}
        />
        <span className="csLobbyNumUnit">{t('lobbySecondsUnit')}</span>
      </span>
    </div>
  )
}
