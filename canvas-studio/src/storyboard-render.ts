/**
 * REQ-022（CV-295）· `render(storyboard, version?) → HTML` 纯函数。
 *
 * 契约见 `docs/plans/REQ-022-storyboard数据契约.md` §11：**纯函数、模板化**，
 * v1 与 v5 同构只换数据（这就是 req1「稳定转 HTML」的落点）。
 *
 * ## 形态基准
 *
 * 视觉语言取自拍板体验稿 `docs/plans/R-P0-01-storyboard-stage-demo.html`
 * （暗色 editorial：琥珀主色 + 衬线感标题 + 分节 tab + 两级分镜卡 + 角色 SAME 块）。
 * 这里做两处**刻意的改造**：
 *
 * 1. **零 JS**：产物是「Host 出 HTML → iframe 同源加载」，不引入脚本就没有
 *    跨帧通信与安全面；分节 tab 退化为**锚点跳转**（`href="#s4"`），全部内容
 *    仍然一次渲染出来 —— 对「审阅」这个用途反而更好（不用点九次）。
 * 2. **空节可见**：某一节还没写时给出「本节尚未填充」而不是留白 —— 这是
 *    「一步一步填满」的可视化基础：用户一眼看出 agent 补到哪了、还差哪几节。
 *
 * ## 安全底线
 *
 * 内容全部来自 agent / 用户（`claim` / `visual` / `promptEn` …），**一律转义**。
 * 这是 XSS 的唯一入口，`escapeHtml` 是硬要求，不是可选项（连 `source` URL 也走
 * 转义 + `rel="noreferrer"`）。
 *
 * ## 与 seed 的边界
 *
 * 这里只负责**给人看**。分镜节点的 `text`（带 `【视觉】` 等稳定字段标签、供
 * 反向解析回写）是另一套模板，住在 `storyboard-seed.ts` —— 两者共享同一份字段名
 * 定义，但产物不同：一个是 HTML，一个是节点文本。
 */
import type {
  StoryboardAsset,
  StoryboardAssetRef,
  StoryboardCharacter,
  StoryboardDocument,
  StoryboardSections,
  StoryboardShot,
} from './contracts/storyboard.js'
import type { DiffEntry } from './storyboard-diff.js'
// 时长对齐复用合成侧同一把尺子（CV-142，0.25s）—— 两处各写一个常量迟早会漂。
import { TIMELINE_DRIFT_TOLERANCE_SEC } from './compose.js'

/** 媒体 URL 解析器（渲染保持零 IO，由路由侧提供；缺省 = 不渲染缩略图）。 */
type MediaUrl = ((ref: StoryboardAssetRef) => string | undefined) | undefined

/** HTML 文本转义（内容全部来自 agent / 用户，唯一防 XSS 的地方）。 */
function escapeHtml(value: string): string {
  return value
    .replace(/&/gu, '&amp;')
    .replace(/</gu, '&lt;')
    .replace(/>/gu, '&gt;')
    .replace(/"/gu, '&quot;')
    .replace(/'/gu, '&#39;')
}

/** 数字的安全展示（NaN / Infinity 兜底成 `—`，避免把 `NaN` 渲染给用户）。 */
function num(value: number, digits = 1): string {
  return Number.isFinite(value) ? value.toFixed(digits) : '—'
}

/** 空值统一渲染成占位符，让「缺项」在页面上可见（而不是一片空白）。 */
function orDash(value: string): string {
  return value.trim() === '' ? '<span class="dash">—</span>' : escapeHtml(value)
}

/** 节 id / 标题（顺序即 tab 序，与契约 §4.2 的九节一致）。 */
/**
 * 九节 tab 的双语标签。
 *
 * `label`（中文）是**模型回执真值** —— `host-tools.ts` 写故事板后的「保留本节」
 * 清单直接取它，必须逐字保留；英文界面只由 `labelEn` 提供，绝不回写本字段。
 */
export const STORYBOARD_SECTION_TABS: ReadonlyArray<{
  readonly id: string
  readonly label: string
  readonly labelEn: string
}> = [
  { id: 's0', label: '00 创意理解', labelEn: '00 Creative understanding' },
  { id: 's1', label: '01 素材与事实', labelEn: '01 Sources and facts' },
  { id: 's2', label: '02 视觉规范', labelEn: '02 Visual specification' },
  { id: 's3', label: '03 旁白设计', labelEn: '03 Narration design' },
  { id: 's4', label: '04 分镜脚本', labelEn: '04 Storyboard script' },
  { id: 's5', label: '05 角色设定', labelEn: '05 Character design' },
  { id: 's6', label: '06 声音设计', labelEn: '06 Sound design' },
  { id: 's7', label: '07 素材清单', labelEn: '07 Asset list' },
  { id: 's8', label: '08 硬约束', labelEn: '08 Hard constraints' },
]

/**
 * 各节「怎么写」的一句话说明 —— 收进页脚折叠区。
 *
 * 空节正文只留一句「还没有 X。」（交付物正面要干净），写法指导需要时在
 * 「技术说明与各节写法」里展开。顺序必须与 `STORYBOARD_SECTION_TABS` 一一对应。
 */
const SECTION_GUIDE: readonly string[] = [
  '一句话意图 + 季节 / 时间 / 地域前提 —— 它决定后面所有环节的用词。',
  '素材需要从网上搜集时，每条事实都要带来源；搜不到的标「待核实」，不虚构。落地时待核实条会被丢弃。',
  '5 项 tokens（色彩 / 光线 / 材质 / 镜头语汇 / 节奏）会冻结成 Look 卡，此后每一镜的提示词都以它开头逐字节复用。',
  '旁白只在这里写一次，分镜按句号引用 —— 这样就不会出现「分镜表里的旁白与旁白节对不上」。',
  '两级结构：分镜是叙事单元，shot 是一次连续画面。同镜可多拍一条互为备份；备份拍不计入片长。',
  '人读描述（气质 / 面部 / 服装）只上这份文档；落画布的只有机器要吃的「锁定提示词」。',
  '声音不是「配个 BGM」，而是一份预算表：响度、侧链避让、音效点都要写清。',
  '需要上传 / 搜集的素材。只存引用不存副本，落地时只校验引用有效性。',
  '可执行的生成纪律。落地后每一条都会注入 system prompt，逐次生成都必须遵守。',
]

/** SECTION_GUIDE 的英文并列值（P6c-11）；索引与中文数组一一对应。 */
const SECTION_GUIDE_EN: readonly string[] = [
  'One-line intent + season / time / region premise — it drives the wording of every downstream section.',
  'When assets must be gathered from the web, every fact needs a source; unverifiable ones are marked "to verify" rather than invented. Unverified entries are dropped at landing.',
  'The 5 tokens (color / light / material / lens language / rhythm) freeze into a Look card; every shot prompt afterwards starts with them byte-for-byte.',
  'Narration is written once here; shots reference it by line — so the shot table and the narration section never drift apart.',
  'Two levels: a scene is a narrative unit, a shot is one continuous take. Multiple takes of the same shot back each other up; backups do not count toward runtime.',
  'Human-readable descriptions (temperament / face / costume) live only in this document; only the machine-facing locked prompt lands on the canvas.',
  'Sound is not just "adding a BGM" but a budget: loudness, sidechain ducking, and sound cues must all be spelled out.',
  'Assets to upload or gather. References only, no copies; landing validates that references resolve.',
  'Actionable generation discipline. Every clause is injected into the system prompt after landing and must be followed on every generation.',
]

/** 参数条读数（顶部一行，打开文档第一眼完成量化对齐）。 */
export interface StoryboardSummary {
  readonly scenes: number
  readonly shots: number
  /** 备份拍条数（结构上占一行，但不算进片长 —— 它们是同镜的备用拍法）。 */
  readonly backups: number
  /** 时长合计（秒）：**只累加主拍**，备份拍不计入片长。 */
  readonly shotDuration: number
  readonly narrationDuration: number
  readonly characters: number
  readonly constraints: number
}

/**
 * 汇总参数条读数（纯函数，渲染与测试共用）。
 *
 * 备份拍（`shot.backup`）是「同一镜的第二条拍法」，不是额外的银幕时间 —— 片长合计
 * 必须把它排除，否则对齐读数会凭空多出几十秒，用户会以为总时长超了。
 */
export function summarizeStoryboard(sections: StoryboardSections): StoryboardSummary {
  let shots = 0
  let backups = 0
  let shotDuration = 0
  for (const scene of sections['04_storyboard'].scenes) {
    for (const shot of scene.shots) {
      shots += 1
      if (shot.backup) backups += 1
      else shotDuration += shot.duration
    }
  }
  const narrationDuration = sections['03_narration'].lines.reduce((sum, line) => sum + line.duration, 0)
  return {
    scenes: sections['04_storyboard'].scenes.length,
    shots,
    backups,
    shotDuration,
    narrationDuration,
    characters: sections['05_characters'].length,
    constraints: sections['08_constraints'].length,
  }
}

/** 故事板渲染语言。默认 zh —— 不传 lang 的调用方（Host / 测试）逐字拿到中文真值。 */
export type StoryboardLang = 'zh' | 'en'

/**
 * 界面骨架文案按语言取。中文是唯一事实源，英文只在这里并列给出；
 * 不给 lang（或给 'zh'）时返回中文，保证既有测试与模型回执逐字不变。
 */
function sbText(lang: StoryboardLang | undefined, zh: string, en: string): string {
  return lang === 'en' ? en : zh
}

/** tab 上只显示节名（编号已在节标题出现，这里再写一遍就是噪音）。 */
function tabText(label: string): string {
  return label.replace(/^\d+\s+/u, '')
}

/** 九节 tab 的可见文案（按语言选中文真值 / 英文并列值）。 */
function sectionTabText(tab: { readonly label: string; readonly labelEn: string }, lang: StoryboardLang | undefined): string {
  return tabText(sbText(lang, tab.label, tab.labelEn))
}

/** 节标题（与 tab 同源，剥掉编号）；缺省下标返回空串，不抛错。 */
function sectionTitle(index: number, lang: StoryboardLang | undefined): string {
  return sectionTabText(STORYBOARD_SECTION_TABS[index] ?? { label: '', labelEn: '' }, lang)
}

/**
 * 秒 → `mm:ss.d` 时间码（起镜时点，一秒一位小数足够分镜表对齐）。
 * 非有限值 / 负数一律 `—`，不把 `NaN` 印到交付物上。
 */
function timecode(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '—'
  const minutes = Math.floor(seconds / 60)
  const rest = seconds - minutes * 60
  return `${String(minutes).padStart(2, '0')}:${rest.toFixed(1).padStart(4, '0')}`
}

/**
 * 画幅 → CSS `aspect-ratio` 值（`16:9` → `16/9`）。
 *
 * 缩略图容器按它预留高度，避免图加载后整页跳动（CLS）。读不出合法比例时回退
 * `16/9` —— 宁可占位比例略偏，也不要留一个会塌的零高度盒子。
 */
function aspectRatioCss(aspect: string): string {
  const match = /^\s*(\d+(?:\.\d+)?)\s*[:x/]\s*(\d+(?:\.\d+)?)\s*$/u.exec(aspect)
  if (match === null) return '16/9'
  const w = Number(match[1])
  const h = Number(match[2])
  return w > 0 && h > 0 ? `${match[1]}/${match[2]}` : '16/9'
}

/**
 * 每节的「是否已填充」判据 —— 驱动顶部完成度条。
 *
 * 这是「一步一步填满」的可视化基础：agent 每写一节，条上就点亮一格。
 * §03 旁白与 §06 声音在**无旁白 / 无 BGM** 的片子里天然为空，所以它们只算
 * 「已处理 / 未处理」而不算「缺失」—— 判据用「是否非空」，不额外惩罚空片。
 */
function sectionFilled(sections: StoryboardSections): readonly boolean[] {
  return [
    sections['00_creative'].brief.trim() !== '',
    sections['01_facts'].facts.length > 0,
    sections['02_visual'].tokens.length > 0,
    sections['03_narration'].lines.length > 0,
    sections['04_storyboard'].scenes.length > 0,
    sections['05_characters'].length > 0,
    sections['06_sound'].bgm.bpm > 0 || sections['06_sound'].sfx.length > 0,
    sections['07_assets'].length > 0,
    sections['08_constraints'].length > 0,
  ]
}

/**
 * 对比模式上下文。`on:false` 时 `marked()` 原样返回，渲染结果与普通模式**逐字节一致**
 * ——这条是「v1 与活副本同构」那条测试的保证，也让对比模式零成本可选。
 */
interface DiffContext {
  readonly on: boolean
  readonly byPath: ReadonlyMap<string, { kind: string; from?: string; to?: string }>
  /** 界面语言（P6c-11）：UI 骨架文案按此取中英；默认 undefined = 中文真值。 */
  readonly lang?: StoryboardLang | undefined
}

const NO_DIFF: DiffContext = { on: false, byPath: new Map() }

/** 给一个已渲染好的值套上差异标记（无差异 / 未开对比时原样返回）。 */
function marked(ctx: DiffContext, path: string, html: string): string {
  if (!ctx.on) return html
  const entry = ctx.byPath.get(path)
  if (entry === undefined) return html
  const tip = entry.kind === 'added'
    ? `${sbText(ctx.lang, '新增：', 'Added: ')}${entry.to ?? ''}`
    : entry.kind === 'removed'
      ? `${sbText(ctx.lang, '已删除：', 'Removed: ')}${entry.from ?? ''}`
      : `${entry.from ?? '—'} → ${entry.to ?? '—'}`
  return `<span class="chg ${escapeHtml(entry.kind)}" title="${escapeHtml(tip)}">${html}</span>`
}

/** 已填充的节数（0..9）—— 版本列表与进度条共用同一判据，不各算一份。 */
export function filledSectionCount(sections: StoryboardSections): number {
  return sectionFilled(sections).filter(Boolean).length
}

/** 空节占位（先说清「这节还没填」，而不是留白让人以为坏了）。 */
function emptySection(text: string): string {
  return `<p class="empty">${escapeHtml(text)}</p>`
}

/** 用户原始创意引用块（有原话才渲染；纯展示，不参与九节完成度与对比模式）。 */
function renderSourceIdea(sourceIdea: string | undefined, lang: StoryboardLang | undefined): string {
  const idea = sourceIdea?.trim() ?? ''
  if (idea === '') return ''
  return `<div class="user-brief"><div class="user-brief-label">${sbText(lang, '你的原始创意 · 一切开始的地方', 'Your original idea · where it all starts')}</div><div class="user-brief-text">${escapeHtml(idea)}</div></div>`
}

// ────────────────────────────── 各节渲染 ──────────────────────────────

function renderCreative(sections: StoryboardSections, ctx: DiffContext): string {
  const creative = sections['00_creative']
  const brief = creative.brief.trim()
  if (brief === '') return emptySection(sbText(ctx.lang, '还没有写创意理解。', 'No creative brief written yet.'))
  const lines = [`<p class="intro">${marked(ctx, '00 创意理解.创意', escapeHtml(brief))}</p>`]
  const extra: string[] = []
  if (creative.structure !== undefined && creative.structure.trim() !== '') {
    extra.push(`${sbText(ctx.lang, '结构模板：', 'Structure template: ')}${escapeHtml(creative.structure.trim())}`)
  }
  if (creative.memoryPoint !== undefined && creative.memoryPoint.trim() !== '') {
    extra.push(`${sbText(ctx.lang, '记住一件事：', 'One thing to remember: ')}${escapeHtml(creative.memoryPoint.trim())}`)
  }
  if (creative.keyPoints !== undefined && creative.keyPoints.length > 0) {
    extra.push(`${sbText(ctx.lang, '要点：', 'Key points: ')}${creative.keyPoints.map((point) => escapeHtml(point)).join(' / ')}`)
  }
  if (extra.length > 0) lines.push(`<p class="intro">${extra.join(' · ')}</p>`)
  return lines.join('\n')
}

function renderFacts(sections: StoryboardSections, ctx: DiffContext): string {
  const facts = sections['01_facts'].facts
  if (facts.length === 0) {
    return emptySection(sbText(ctx.lang, '还没有事实锚点。', 'No fact anchors yet.'))
  }
  return `<table class="plain"><thead><tr><th style="width:52%">${sbText(ctx.lang, '结论', 'Claim')}</th><th>${sbText(ctx.lang, '来源', 'Source')}</th><th style="width:76px">${sbText(ctx.lang, '状态', 'Status')}</th></tr></thead><tbody>${
    facts.map((fact) => `<tr>
      <td>${marked(ctx, `01 事实.${fact.claim}`, orDash(fact.claim))}</td>
      <td>${marked(ctx, `01 事实.${fact.claim}.来源`, fact.source.trim() === ''
        ? '<span class="dash">—</span>'
        : `<a href="${escapeHtml(fact.source)}" rel="noreferrer" target="_blank">${escapeHtml(fact.source)}</a>`)}</td>
      <td>${marked(ctx, `01 事实.${fact.claim}.状态`, `<span class="pill ${fact.status === 'verified' ? 'ok' : 'todo'}">${fact.status === 'verified' ? sbText(ctx.lang, '已核实', 'Verified') : sbText(ctx.lang, '待核实', 'To verify')}</span>`)}</td>
    </tr>`).join('')
  }</tbody></table>`
}

/**
 * 基调样张大图（CV-307）—— 一张图承载全部 5 维，与下方 tokens **并置**成图文混排。
 *
 * **点图放大走 app 内浮层（CV-311）**：故事板产物是刻意的**零 JS** 文档（见文件头注），
 * 所以不给它引脚本 —— 点击由**父层** `StudioFrame` 在同源 iframe 的 document 上
 * 捕获拦截（`a.zoom` 钩子），改开 app 内可缩放浮层 `ImageZoomModal`；锚点上的
 * `target="_blank"` 只作**降级兜底**（父层监听没挂上时退回旧行为，不会比现状更差），
 * 正常路径下被 `preventDefault` 拦下，绝不跳系统浏览器（那条路会被资产路由的
 * loopback authority 403，同 CV-246a 真机结论）。URL 与 `alt` 一律转义
 * （图源来自 agent 生成，同属内容面）。
 *
 * URL 由调用方解析好再传进来（而不是在这里调 `media`）—— 解析结果决定要不要出
 * 「引用悬空」提示（CV-310），两者必须看**同一次**解析，不能各调一次各判一遍。
 */
function renderLookFigure(lookRef: StoryboardAssetRef | undefined, url: string | undefined, lang: StoryboardLang | undefined): string {
  if (lookRef === undefined || url === undefined) return ''
  return `<figure class="look-fig">
      <a class="zoom" href="${escapeHtml(url)}" target="_blank" rel="noreferrer" title="${sbText(lang, '点开看原图（应用内打开，可缩放）', 'Click to open full size (opens in-app, zoomable)')}">
        <img src="${escapeHtml(url)}" alt="${sbText(lang, '视觉基调样张', 'Visual tone reference still')}" loading="lazy" />
      </a>
      <figcaption>${sbText(lang, '这张样张承载全部 5 维', 'This still carries all 5 dimensions')} · <span class="mono-key">${escapeHtml(lookRef.id)}</span></figcaption>
    </figure>`
}

/**
 * 「引用在、图取不到」的显式提示（CV-310）。
 *
 * 以前这种情况会**静默塌回**「还没有视觉规范」空态：§02 明明挂着 `lookRef`，用户
 * 看到的却是「还没有」—— 既不知道样张已经生成过，也不知道该找谁。这与「挂上了却
 * 看不到」是同一类伤害：**展示面必须说出事实，不能替用户把状态抹平**。
 *
 * 只在「解析器在场、却解析不出 URL」时提示 —— `mediaUrl === undefined` 一律视为
 * **无法判定**（既可能是没传解析器，也可能是路由那条「画布读不出来的整体降级」），
 * 此时保持静默，不制造假警报。
 */
function renderLookDangling(lookRef: StoryboardAssetRef, lang: StoryboardLang | undefined): string {
  return `<p class="look-dangling">${sbText(lang, '基调样张引用存在（画布节点', 'Tone reference points to canvas node')} <span class="mono-key">${escapeHtml(lookRef.id)}</span>${sbText(lang, '），但取不到图 —— 该节点可能已被删除，或产物还没落盘。', '), but the image could not be loaded — the node may have been deleted, or the asset is not yet on disk.')}</p>`
}

function renderVisual(sections: StoryboardSections, ctx: DiffContext, media: MediaUrl): string {
  const tokens = sections['02_visual'].tokens
  const lookRef = sections['02_visual'].lookRef
  const lookUrl = lookRef === undefined || media === undefined ? undefined : media(lookRef)
  const lookFigure = renderLookFigure(lookRef, lookUrl, ctx.lang)
  const lookDangling = lookRef !== undefined && media !== undefined && lookUrl === undefined
    ? renderLookDangling(lookRef, ctx.lang)
    : ''
  if (tokens.length === 0 && lookFigure === '' && lookDangling === '') {
    return emptySection(sbText(ctx.lang, '还没有视觉规范。', 'No visual specification yet.'))
  }
  const tokenCards = tokens.length === 0
    ? ''
    : `<div class="tokens">${tokens.map((token) => `
    <div class="token"><b>${escapeHtml(token.k)}</b>${marked(ctx, `02 视觉规范.${token.k}`, orDash(token.v))}</div>`).join('')}</div>`
  // 有图 → 图文并置（宽栏左右、窄栏上下）；无图 → 纯文字。
  // 无图分两种：本来就没引用（与旧行为逐字节一致）／有引用但取不到图（CV-310 出提示）。
  return lookFigure === ''
    ? `${lookDangling}${tokenCards}`
    : `<div class="look-row">${lookFigure}${tokenCards}</div>`
}

function renderNarration(sections: StoryboardSections, ctx: DiffContext): string {
  const lines = sections['03_narration'].lines
  if (lines.length === 0) return emptySection(sbText(ctx.lang, '本片无旁白（或这一节还没写）。', 'No narration for this film (or this section has not been written).'))
  return `<table class="plain"><thead><tr><th style="width:74px">${sbText(ctx.lang, '句号', 'Line')}</th><th>${sbText(ctx.lang, '旁白', 'Narration')}</th><th style="width:74px">${sbText(ctx.lang, '时长', 'Duration')}</th><th style="width:112px">${sbText(ctx.lang, '引用 shot', 'Shot ref')}</th></tr></thead><tbody>${
    lines.map((line) => `<tr>
      <td><span class="mono-key">${orDash(line.id)}</span></td>
      <td>${marked(ctx, `03 旁白.${line.id}.文本`, orDash(line.text))}</td>
      <td>${marked(ctx, `03 旁白.${line.id}.时长`, `${num(line.duration)}s`)}</td>
      <td>${line.shotRef === undefined ? '<span class="dash">—</span>' : `<span class="mono-key">${escapeHtml(line.shotRef)}</span>`}</td>
    </tr>`).join('')
  }</tbody></table>
  <p class="note">${sbText(ctx.lang, '旁白只在「03 旁白设计」写一次，分镜按句号引用 —— 这样就不会出现「分镜表里的旁白与旁白节对不上」。', 'Narration is written once in 03 Narration design; shots reference it by line — so the shot table and the narration section never drift apart.')}</p>`
}

/**
 * 一镜（导演分镜表的一行）。`start` 是累计起镜时点，`aspect` 是画幅（缩略图占位比）。
 *
 * 效果图**没有独立列**：有图才在画面下方补一行（`cell-extra`），没图就是干净的表格 ——
 * 「没有图」不该在交付物里占一个空格子。
 */
function renderShot(
  sceneId: string,
  shot: StoryboardShot,
  mirror: number,
  start: number,
  aspect: string,
  ctx: DiffContext,
  media: MediaUrl,
): string {
  const at = (field: string): string => `04 分镜.${sceneId}.${shot.id}.${field}`
  const rawUrl = shot.refImage === undefined || media === undefined ? undefined : media(shot.refImage)
  const figure = rawUrl === undefined || shot.refImage === undefined
    ? ''
    : `<figure class="shot-fig"><img src="${escapeHtml(rawUrl)}" style="--shot-ar:${aspect}" alt="${escapeHtml(shot.id)} ${sbText(ctx.lang, '效果图', 'reference still')}" /><figcaption>${sbText(ctx.lang, '效果图', 'Reference still')} · <span class="mono-key">${escapeHtml(shot.refImage.id)}</span></figcaption></figure>`
  // prompt 写在「画面」格里（可折叠），不额外占一行；缺 promptEn 只留一个小角标，
  // 不把同一句提示重复印满整张表。
  const prompt = shot.promptEn === undefined || shot.promptEn.trim() === ''
    ? `<span class="miss-prompt" title="${sbText(ctx.lang, '未写英文 prompt（promptEn）—— 阶段二组装每镜提示词时缺了基底', 'No English prompt (promptEn) — the base was missing when phase two assembled per-shot prompts')}">${sbText(ctx.lang, '缺 prompt', 'No prompt')}</span>`
    : `<details class="prompt"><summary>${sbText(ctx.lang, '英文 prompt', 'English prompt')}</summary><pre lang="en">${marked(ctx, at('英文 prompt'), escapeHtml(shot.promptEn))}</pre></details>`
  const extra = figure === '' ? '' : `<tr class="cell-extra"><td colspan="7">${figure}</td></tr>`
  const vo = shot.narrationRef === undefined || shot.narrationRef === ''
    ? '<span class="dash">—</span>'
    : `<span class="vo mono-key">${marked(ctx, at('旁白引用'), escapeHtml(shot.narrationRef))}</span>`
  // Q4：验收要素逐条列出（只读）。缺省不占位；「未写」的提示由校验 warning 负责。
  const acceptance = shot.acceptance === undefined || shot.acceptance.length === 0
    ? ''
    : `<ul class="acceptance">${shot.acceptance.map((item) => `<li>${marked(ctx, at('验收要素'), escapeHtml(item))}</li>`).join('')}</ul>`
  return `<tr${shot.backup ? ' class="backup"' : ''}>
      <th scope="row" class="c-id"><span class="shot-id">${marked(ctx, `04 分镜.${sceneId}.${shot.id}`, orDash(shot.id))}</span>${shot.backup ? ` <span class="tag-backup">${sbText(ctx.lang, '备份拍', 'Backup take')}</span>` : ''}</th>
      <td class="c-tc" data-lab="${sbText(ctx.lang, '起', 'In')}">${timecode(start)}</td>
      <td class="c-dur" data-lab="${sbText(ctx.lang, '时长', 'Duration')}"><b>${num(shot.duration)}s</b><small>${Number.isFinite(shot.frames) ? `${String(shot.frames)}f` : '—'} · ${sbText(ctx.lang, '镜', 'Shot')} ${String(mirror)}</small></td>
      <td class="c-visual" data-lab="${sbText(ctx.lang, '画面', 'Visuals')}">${marked(ctx, at('画面'), orDash(shot.visual))}${prompt}${acceptance}</td>
      <td class="c-cam" data-lab="${sbText(ctx.lang, '运镜', 'Camera')}">${marked(ctx, at('运镜'), `<span class="cam">${orDash(shot.camera)}</span>`)}</td>
      <td class="c-vo" data-lab="${sbText(ctx.lang, '旁白', 'Narration')}">${vo}</td>
      <td class="c-sound" data-lab="${sbText(ctx.lang, '声音', 'Sound')}">${marked(ctx, at('声音'), orDash(shot.audio))}</td>
    </tr>
    ${extra}`
}

function renderScenes(sections: StoryboardSections, ctx: DiffContext, media: MediaUrl, aspect: string, target: number): string {
  const scenes = sections['04_storyboard'].scenes
  if (scenes.length === 0) return emptySection(sbText(ctx.lang, '还没有分镜。', 'No storyboard scenes yet.'))
  // 片长只算主拍（备份拍是同镜的备选，不占银幕时间）—— 与顶部读数同一口径。
  const primary = scenes.flatMap((scene) => scene.shots.filter((shot) => !shot.backup))
  const total = primary.reduce((sum, shot) => sum + shot.duration, 0)
  const drift = total - target
  const aligned = target <= 0 || Math.abs(drift) <= TIMELINE_DRIFT_TOLERANCE_SEC
  const alignNote = `<div class="align${aligned ? '' : ' warn'}">
      <span>${sbText(ctx.lang, '时长对齐：', 'Duration alignment: ')}Σ shot <b>${num(total)}s</b> / ${sbText(ctx.lang, '目标', 'target')} <b>${num(target)}s</b></span>
      <span class="${aligned ? 'ok' : 'warn-tx'}">${target <= 0
        ? sbText(ctx.lang, '未设目标总时长', 'No target duration set')
        : aligned ? sbText(ctx.lang, '已对齐', 'Aligned') : `${sbText(ctx.lang, '相差 ', 'off by ')}${drift > 0 ? '+' : ''}${num(drift)}s`}</span>
      <span class="spacer"></span>
      <span>${String(scenes.length)} ${sbText(ctx.lang, '分镜', 'scenes')} / ${String(primary.length)} ${sbText(ctx.lang, '主拍', 'primary takes')}${primary.length === totalShots(scenes) ? '' : ` + ${String(totalShots(scenes) - primary.length)} ${sbText(ctx.lang, '备份', 'backups')}`}</span>
    </div>`
  let mirror = 0
  const body = scenes.map((scene) => {
    let start = 0
    const rows: string[] = []
    for (const shot of scene.shots) {
      mirror += 1
      rows.push(renderShot(scene.id, shot, mirror, start, aspect, ctx, media))
      if (!shot.backup) start += shot.duration
    }
    const sceneDuration = scene.shots.filter((shot) => !shot.backup).reduce((sum, shot) => sum + shot.duration, 0)
    const pct = total > 0 ? Math.round(sceneDuration / total * 100) : 0
    return `<section class="scene shots">
      <div class="scene-head">
        <span class="scene-id">${orDash(scene.id)}</span>
        <span class="scene-title">${marked(ctx, `04 分镜.${scene.id}.分镜标题`, orDash(scene.title))}</span>
        <span class="scene-narr">${String(scene.shots.length)} ${sbText(ctx.lang, '镜', 'shots')} · ${sbText(ctx.lang, '占全片', 'of runtime')} ${String(pct)}%</span>
        <span class="scene-dur">${sbText(ctx.lang, '小计', 'Subtotal')} <b>${num(sceneDuration)}s</b></span>
      </div>
      <table class="shot-table">
        <caption class="sr-only">${sbText(ctx.lang, '分镜', 'Scene')} ${escapeHtml(scene.id || sbText(ctx.lang, '未编号', 'unnumbered'))} ${sbText(ctx.lang, '拍摄清单', 'shot list')}</caption>
        <thead><tr>
          <th scope="col">${sbText(ctx.lang, '镜号', 'Shot')}</th><th scope="col">${sbText(ctx.lang, '起', 'In')}</th><th scope="col">${sbText(ctx.lang, '时长', 'Duration')}</th><th scope="col">${sbText(ctx.lang, '画面', 'Visuals')}</th><th scope="col">${sbText(ctx.lang, '运镜', 'Camera')}</th><th scope="col">${sbText(ctx.lang, '旁白', 'Narration')}</th><th scope="col">${sbText(ctx.lang, '声音', 'Sound')}</th>
        </tr></thead>
        <tbody>${rows.join('')}</tbody>
      </table>
    </section>`
  }).join('')
  return `${alignNote}${body}`
}

/** 分镜总数（含备份拍）—— 顶部「N 主拍 + M 备份」用。 */
function totalShots(scenes: StoryboardSections['04_storyboard']['scenes']): number {
  return scenes.reduce((sum, scene) => sum + scene.shots.length, 0)
}

function renderCharacters(sections: StoryboardSections, ctx: DiffContext): string {
  const characters = sections['05_characters']
  if (characters.length === 0) return emptySection(sbText(ctx.lang, '还没有角色设定。', 'No character designs yet.'))
  return `<div class="roles">${characters.map((character: StoryboardCharacter) => `
    <article class="role">
      <header class="role-head">
        <div class="role-tag">${orDash(character.label)}</div>
        <div class="role-name">${marked(ctx, `05 角色.${character.id}.姓名`, orDash(character.name))}</div>
        <div class="role-sub"><span class="mono-key">${orDash(character.id)}</span>${
          character.appearsIn.length === 0 ? '' : ` · ${sbText(ctx.lang, '出场', 'Appears in')} ${character.appearsIn.map((id) => escapeHtml(id)).join(' / ')}`}</div>
      </header>
      <div class="role-body">
        ${character.tags.length === 0 ? '' : `<div class="role-tags">${character.tags.map((tag) => `<span class="pill">${escapeHtml(tag)}</span>`).join('')}</div>`}
        <div class="rrow"><span class="lab">${sbText(ctx.lang, '气质', 'Temperament')}</span><span class="val">${marked(ctx, `05 角色.${character.id}.气质`, orDash(character.profile.temperament))}</span></div>
        <div class="rrow"><span class="lab">${sbText(ctx.lang, '面部', 'Face')}</span><span class="val">${marked(ctx, `05 角色.${character.id}.面部`, orDash(character.profile.face))}</span></div>
        <div class="rrow"><span class="lab">${sbText(ctx.lang, '服装', 'Costume')}</span><span class="val">${marked(ctx, `05 角色.${character.id}.服装`, orDash(character.profile.costume))}</span></div>
        <div class="rrow"><span class="lab">${sbText(ctx.lang, '配色', 'Palette')}</span><span class="val">${marked(ctx, `05 角色.${character.id}.主色`, orDash(character.palette.base))} / ${marked(ctx, `05 角色.${character.id}.点缀色`, orDash(character.palette.accent))}</span></div>
        <div class="same-label">${sbText(ctx.lang, '锁定提示词（落画布 · 逐镜逐字节复用）', 'Locked prompt (lands on canvas · reused byte-for-byte per shot)')}</div>
        <div class="same">${marked(ctx, `05 角色.${character.id}.锁定提示词`, orDash(character.gen.lockedPrompt))}</div>
        ${character.gen.negativePrompt.trim() === '' ? '' : `<div class="rrow" style="margin-top:8px"><span class="lab">${sbText(ctx.lang, '负向', 'Negative')}</span><span class="val">${marked(ctx, `05 角色.${character.id}.负向提示词`, escapeHtml(character.gen.negativePrompt))}</span></div>`}
      </div>
    </article>`).join('')}</div>
    <p class="note">${sbText(ctx.lang, '上面「气质 / 面部 / 服装」只在这份文档里给人看，<b>不会落到画布</b> —— 画布只拿生成机器要吃的「锁定提示词」，避免意图文本污染节点。', 'The temperament / face / costume above are for human readers in this document only; they never land on the canvas. The canvas receives only the machine-facing locked prompt, so intent text cannot pollute nodes.')}</p>`
}

function renderSound(sections: StoryboardSections, ctx: DiffContext): string {
  const { bgm, sfx } = sections['06_sound']
  const hasBgm = bgm.bpm > 0 || bgm.lufs !== 0 || bgm.sidechain.trim() !== ''
  if (!hasBgm && sfx.length === 0) return emptySection(sbText(ctx.lang, '还没有声音设计。', 'No sound design yet.'))
  return `<div class="cards2">
    <div class="card"><h4>BGM</h4><ul>
      <li>BPM <b>${marked(ctx, '06 声音.BPM', bgm.bpm > 0 ? String(bgm.bpm) : '—')}</b></li>
      <li>${sbText(ctx.lang, '响度', 'Loudness')} <b>${marked(ctx, '06 声音.响度', bgm.lufs !== 0 ? `${String(bgm.lufs)} LUFS` : '—')}</b></li>
      <li>${sbText(ctx.lang, '侧链避让', 'Sidechain ducking')} <b>${marked(ctx, '06 声音.侧链避让', orDash(bgm.sidechain))}</b></li>
    </ul></div>
    <div class="card"><h4>${sbText(ctx.lang, '音效点', 'Sound cues')}</h4><ul>${
      sfx.length === 0
        ? '<li><span class="dash">—</span></li>'
        : sfx.map((item, index) => `<li>${marked(ctx, `06 声音.音效点[${String(index + 1)}]`, escapeHtml(item))}</li>`).join('')
    }</ul></div>
  </div>`
}

function renderAssets(sections: StoryboardSections, ctx: DiffContext, media: MediaUrl, canvasNodeIds?: ReadonlySet<string>): string {
  const all = sections['07_assets']
  // CV-459：user 条目已在「参考素材」专节展示（数据仍以本节为唯一事实源，此处只是
  // 显示过滤）—— 素材清单保持「待备素材单」的语义，避免同一批条目两个页签重复刷屏。
  const assets = all.filter((asset) => asset.source !== 'user')
  const userCount = all.length - assets.length
  const userNote = userCount === 0
    ? ''
    : `<p class="note">${sbText(ctx.lang, '另有 ', 'Another ')}<b>${String(userCount)}</b> ${sbText(ctx.lang, '项用户上传的参考已在 ', ' user-uploaded references are shown in the ')}<a href="#ref">${sbText(ctx.lang, '参考素材', 'References')}</a> ${sbText(ctx.lang, '节展示；本节只列制作待备的素材。', ' section; this section lists only assets still to be prepared.')}</p>`
  if (assets.length === 0) {
    return emptySection(all.length === 0
      ? sbText(ctx.lang, '还没有素材清单。', 'No asset list yet.')
      : `${sbText(ctx.lang, '没有待备素材 —— 全部 ', 'No assets to prepare — all ')}${String(all.length)}${sbText(ctx.lang, ' 项都是用户上传的参考。', ' items are user-uploaded references.')}`) + userNote
  }
  return `<table class="plain"><thead><tr><th style="width:40%">${sbText(ctx.lang, '素材', 'Asset')}</th><th style="width:78px">${sbText(ctx.lang, '类型', 'Type')}</th><th style="width:84px">${sbText(ctx.lang, '状态', 'Status')}</th><th>${sbText(ctx.lang, '引用', 'Ref')}</th></tr></thead><tbody>${
    assets.map((asset: StoryboardAsset) => {
      const url = media === undefined ? undefined : media(asset.ref)
      // REQ-037/CV-408：画布节点引用失效对账 —— 账面（§07）还在、实物（节点）没了
      // 就地标红，不要让用户对着一条永远打不开的引用猜。
      const stale = asset.ref.kind === 'canvasNode' && canvasNodeIds !== undefined && !canvasNodeIds.has(asset.ref.id)
      const thumb = url === undefined ? '' : `<img class="asset-thumb" src="${escapeHtml(url)}" alt="${escapeHtml(asset.name)}" />`
      return `<tr>
      <td>${marked(ctx, `07 素材.${asset.name}`, orDash(asset.name))}${thumb === '' ? '' : `<div>${thumb}</div>`}</td>
      <td>${marked(ctx, `07 素材.${asset.name}.类型`, escapeHtml(asset.type))}</td>
      <td>${marked(ctx, `07 素材.${asset.name}.状态`, `<span class="pill ${asset.status === 'ready' ? 'ok' : 'todo'}">${asset.status === 'ready' ? sbText(ctx.lang, '已就绪', 'Ready') : sbText(ctx.lang, '待上传', 'To upload')}</span>`)}</td>
      <td>${marked(ctx, `07 素材.${asset.name}.引用`, `<span class="mono-key">${escapeHtml(asset.ref.kind)}:${escapeHtml(asset.ref.id)}</span>${stale ? ` <span class="pill stale">${sbText(ctx.lang, '引用失效：画布节点已删除', 'Broken ref: canvas node deleted')}</span>` : ''}`)}</td>
    </tr>`
    }).join('')
  }</tbody></table>${userNote}`
}

function renderConstraints(sections: StoryboardSections, ctx: DiffContext): string {
  const constraints = sections['08_constraints']
  if (constraints.length === 0) {
    return emptySection(sbText(ctx.lang, '还没有硬约束。', 'No hard constraints yet.'))
  }
  return constraints.map((item, index) => `
    <div class="constraint"><span class="no">${String(index + 1).padStart(2, '0')}</span><span>${marked(ctx, `08 硬约束.硬约束[${String(index + 1)}]`, orDash(item))}</span></div>`).join('')
}

// ────────────────────────────── 参考素材（派生节） ──────────────────────────────

/**
 * 「参考素材」节的派生判据：§07 里 `source:"user"` 且未放弃的条目。
 *
 * 这节**不进契约**（九节与 schemaVersion 不动，无迁移成本）：数据始终以 §07 为
 * 唯一事实源，本节只是换个角度看 —— 登记纪律（工具描述 + skill 总纲，REQ-037/CV-405）
 * 保证用户参考以 `source:"user"` 入册，这里负责让它「看得见、打得开」。
 * `waived`（用户明确放弃的参考）不出现在卡片里，只在节尾折算成一行说明。
 */
export function userReferenceAssets(sections: StoryboardSections): readonly StoryboardAsset[] {
  return sections['07_assets'].filter((asset) => asset.source === 'user' && asset.status !== 'waived')
}

/** §07 素材类型 → 中文标签（卡片角标用）。 */
const ASSET_TYPE_LABEL: Readonly<Record<StoryboardAsset['type'], string>> = {
  text: '文字', image: '图片', video: '视频', audio: '音频',
}
const ASSET_TYPE_LABEL_EN: Readonly<Record<StoryboardAsset['type'], string>> = {
  text: 'Text', image: 'Image', video: 'Video', audio: 'Audio',
}

/**
 * 渲染「参考素材」派生节（插在 §00 之后）：用户参考在故事板里回看的入口。
 *
 * 版式（2026-11-10 真机反馈定稿）：**图片走多列网格**（一行放多个），**视频 /
 * 音频 / 文字走全宽行**——播放器塞进窄缩略格里控件小到不可用。覆盖的状态：
 * ready / pending（门禁语义照搬 §07）/ 引用失效（CV-408 对账）/ waived（节尾
 * 一行说明）/ 空态（引导去对话里上传）。文字条目由 `textFor` 内联全文；媒体
 * URL 由 `mediaUrl` 解析，解析不到一律降级为引用行不抛错。
 */
function renderUserReferences(
  sections: StoryboardSections,
  ctx: DiffContext,
  media: MediaUrl,
  textFor: ((ref: StoryboardAssetRef) => string | undefined) | undefined,
  canvasNodeIds?: ReadonlySet<string>,
): string {
  const waivedCount = sections['07_assets'].filter((asset) => asset.source === 'user' && asset.status === 'waived').length
  const waivedNote = waivedCount === 0
    ? ''
    : `<p class="note">${sbText(ctx.lang, '另有 ', 'Another ')}<b>${String(waivedCount)}</b> ${sbText(ctx.lang, '项用户参考已标「放弃」（§07 中 status=waived），不再展示。', ' user references are marked waived (status=waived in §07) and are no longer shown.')}</p>`
  const assets = userReferenceAssets(sections)
  if (assets.length === 0) {
    return emptySection(sbText(ctx.lang, '还没有用户上传的参考素材。在对话里上传参考图 / 视频 / 音频 / 文字，agent 会以 source:"user" 登记进 §07，自动出现在这里。', 'No user-uploaded references yet. Upload reference images / videos / audio / text in the conversation; the agent registers them with source:"user" in §07 and they appear here automatically.')) + waivedNote
  }
  const lightboxes: string[] = []
  const staleOf = (asset: StoryboardAsset): string =>
    asset.ref.kind === 'canvasNode' && canvasNodeIds !== undefined && !canvasNodeIds.has(asset.ref.id)
      ? ` <span class="pill stale">${sbText(ctx.lang, '引用失效：画布节点已删除', 'Broken ref: canvas node deleted')}</span>`
      : ''
  const statusPillOf = (asset: StoryboardAsset): string =>
    asset.status === 'ready'
      ? `<span class="pill ok">${sbText(ctx.lang, '已就绪', 'Ready')}</span>`
      : `<span class="pill todo">${sbText(ctx.lang, '待上传', 'To upload')}</span>`
  const needOf = (asset: StoryboardAsset): string =>
    asset.neededBy.length === 0 ? sbText(ctx.lang, '全片通用', 'Whole film') : `${sbText(ctx.lang, '用于 ', 'Used in ')}${escapeHtml(asset.neededBy.join(' · '))}`
  const metaOf = (asset: StoryboardAsset): string => `<div class="refmeta">
        <div class="refname">${marked(ctx, `07 素材.${asset.name}`, escapeHtml(asset.name))}</div>
        <div class="reftags"><span class="pill">${escapeHtml(sbText(ctx.lang, ASSET_TYPE_LABEL[asset.type], ASSET_TYPE_LABEL_EN[asset.type]))}</span><span class="pill">${sbText(ctx.lang, '用户上传', 'User upload')}</span>${statusPillOf(asset)}${staleOf(asset)}</div>
        <div class="refneed">${needOf(asset)}</div>
      </div>`
  // 图片：16:9 缩略位 + :target 大图（一行多个）。
  const imageCards = assets.map((asset, index) => {
    if (asset.type !== 'image') return ''
    const url = media === undefined ? undefined : media(asset.ref)
    const mediaHtml = url === undefined
      ? `<div class="refmedia refmedia-empty"><span class="mono-key">${escapeHtml(asset.ref.kind)}:${escapeHtml(asset.ref.id)}</span></div>`
      : `<a class="refmedia" href="#ref-lb-${String(index)}" title="${sbText(ctx.lang, '点击看大图', 'Click to enlarge')}"><img src="${escapeHtml(url)}" alt="${escapeHtml(asset.name)}" loading="lazy" /></a>`
    if (url !== undefined) {
      lightboxes.push(`<div class="lb" id="ref-lb-${String(index)}"><figure><img src="${escapeHtml(url)}" alt="${escapeHtml(asset.name)}" /></figure><a class="lb-close" href="#ref">✕ ${sbText(ctx.lang, '关闭', 'Close')}</a></div>`)
    }
    return `<div class="refcard">${mediaHtml}${metaOf(asset)}</div>`
  }).join('')
  // 视频 / 音频 / 文字：全宽行，播放器横向给足。
  const stackCards = assets.map((asset) => {
    if (asset.type === 'image') return ''
    if (asset.type === 'video') {
      const url = media === undefined ? undefined : media(asset.ref)
      const mediaHtml = url === undefined
        ? `<div class="refmedia refmedia-empty"><span class="mono-key">${escapeHtml(asset.ref.kind)}:${escapeHtml(asset.ref.id)}</span></div>`
        : `<div class="refmedia"><video controls preload="metadata" src="${escapeHtml(url)}"></video></div>`
      return `<div class="refcard">${mediaHtml}${metaOf(asset)}</div>`
    }
    if (asset.type === 'audio') {
      const url = media === undefined ? undefined : media(asset.ref)
      const mediaHtml = url === undefined
        ? `<div class="refmedia refmedia-empty"><span class="mono-key">${escapeHtml(asset.ref.kind)}:${escapeHtml(asset.ref.id)}</span></div>`
        : `<div class="refmedia refmedia-audio"><audio controls preload="metadata" src="${escapeHtml(url)}"></audio></div>`
      return `<div class="refcard">${metaOf(asset)}${mediaHtml}</div>`
    }
    // text：内联全文（textFor 读不到 → 降级引用行）。
    const content = textFor === undefined ? undefined : textFor(asset.ref)
    const bodyHtml = content === undefined || content.trim() === ''
      ? `<div class="refmedia refmedia-empty"><span class="mono-key">${escapeHtml(asset.ref.kind)}:${escapeHtml(asset.ref.id)}</span></div>`
      : `<details class="refbrief"><summary>${sbText(ctx.lang, '展开全文', 'Expand full text')}</summary><pre>${escapeHtml(content)}</pre></details>`
    return `<div class="refcard">${metaOf(asset)}${bodyHtml}</div>`
  }).join('')
  const grid = imageCards === '' ? '' : `<div class="refgrid">${imageCards}</div>`
  const stack = stackCards === '' ? '' : `<div class="refstack">${stackCards}</div>`
  return `${grid}${stack}${lightboxes.join('')}${waivedNote}`
}

// ────────────────────────────── 文档骨架 ──────────────────────────────

/** 对比模式入参（由 `diffSections` 的结果直接喂进来）。 */
export interface StoryboardDiffView {
  readonly entries: readonly DiffEntry[]
  readonly fromLabel: string
  readonly toLabel: string
}

/** 渲染选项。 */
export interface StoryboardRenderOptions {
  /** 落地状态（角标文案）；未落地时省略。 */
  readonly landedVersion?: string
  /** 只显示某一版（`versions.history` 里的 version 标识）；省略 = 显示活副本 `sections`。 */
  readonly version?: string
  /** 对比模式：有差异的字段就地高亮 + 顶部差异摘要。省略 = 普通渲染（逐字节不变）。 */
  readonly diff?: StoryboardDiffView
  /**
   * 把 `refImage` / `lookRef` / §07 引用解析成可展示的媒体 URL（缩略图）。
   * 省略 = 不渲染任何图（纯文本渲染，与旧行为逐字节一致）。渲染保持零 IO：
   * 由路由侧读画布后提供解析函数。
   */
  readonly mediaUrl?: ((ref: StoryboardAssetRef) => string | undefined) | undefined
  /**
   * §07 `text` 型引用 → 文件全文（路由侧读盘提供；渲染保持零 IO）。
   * 「参考素材」节的文字条目用它内联全文（`<details>` 折叠，无 fetch 无 JS）；
   * 省略 / 返回 `undefined` = 该条只显示引用，不展开正文。
   */
  readonly textFor?: ((ref: StoryboardAssetRef) => string | undefined) | undefined
  /**
   * 当前项目画布节点 id 集合（路由侧读画布提供；省略 = 不做失效对账）。
   * REQ-037/CV-408：§07 的 `canvasNode` 引用若指向已不存在的节点，渲染层就地
   * 标红「引用失效」——素材登记（§07）必须能暴露「账面还在、实物没了」的漂移。
   */
  readonly canvasNodeIds?: ReadonlySet<string> | undefined
  /**
   * 用户原始创意（首条真人消息全文，路由侧从画布 BRIEF 节点读出；省略/空 = 不渲染）。
   * 它是**一切开始的地方**，但不是九节之一：不计入完成度、不参与对比模式、
   * 不进 storyboard.json（文档保持 agent 拥有的 SSOT，用户话只借道展示）。
   */
  readonly sourceIdea?: string | undefined
  /**
   * 主题（`light` / `dark`，缺省 `dark`）。覆盖层与宿主同源，宿主切浅色时由路由把
   * `?theme=light` 透传进来，故事板跟着换色板 —— 一份文档两种色，结构不变。
   * **可选且默认 `dark`**：不传时渲染结果与旧行为逐字节一致（测试钉住）。
   */
  readonly theme?: 'light' | 'dark'
  /**
   * 渲染语言（`zh` / `en`，缺省 `zh`）。只切换**界面骨架**文案（tab / 参数条 /
   * 进度条 / 节标题 / 文档语言标记）；agent 与用户写入的正文保持原语言逐字不动。
   * 不传时渲染结果与旧行为逐字节一致（测试钉住）。
   */
  readonly lang?: StoryboardLang | undefined
}

/** 取要渲染的 `sections`：指定版本 → 该版快照；否则活副本。 */
function sectionsFor(document: StoryboardDocument, version?: string): StoryboardSections {
  if (version === undefined) return document.sections
  const found = document.versions.history.find((entry) => entry.version === version)
  return found?.snapshot ?? document.sections
}

/** 文档样式（取自拍板体验稿的视觉语言；去掉 JS 与交互态）。 */
const STYLE = `
:root{--bg:#141210;--chrome:#0f0e0c;--card:#1d1a16;--card2:#232019;--card3:#191612;
--line:#2e2921;--line2:#3a3428;--tx:#ece5d8;--tx2:#b3a892;--tx3:#857b66;
--amber:#e8a33d;--amber-soft:rgba(232,163,61,.13);--amber-line:rgba(232,163,61,.35);
--blue:#6fa8dc;--green:#8fbf7f;--red:#d98a80;--red-soft:rgba(217,138,128,.1);--code-bg:#171410;--code-tx:#cfc4ac;
--glass:rgba(15,14,12,.93);--tabs-bg:rgba(20,18,16,.95);--dotbar-bg:#241f18;--zoom-cap:rgba(15,14,12,.78);
--backup-bg:#161411;--backup-id-bg:#3c352a;--sep:rgba(255,255,255,.06);--amber-ink:#171310}
/* 浅色主题：只换变量，不改结构。覆盖层与 iframe 同源同色，主机切浅色时故事板跟着切。 */
:root[data-theme="light"]{--bg:#f7f5ef;--chrome:#efece3;--card:#ffffff;--card2:#faf8f2;--card3:#fdfcf8;
--line:#e3ddd0;--line2:#d2cab8;--tx:#232019;--tx2:#5c5647;--tx3:#8a8272;
--amber:#a96c14;--amber-soft:rgba(169,108,20,.1);--amber-line:rgba(169,108,20,.3);
--blue:#2f6fb0;--green:#4a7d3a;--red:#a8433a;--red-soft:rgba(168,67,58,.08);--code-bg:#f0ece1;--code-tx:#5b5340;
--glass:rgba(239,236,227,.9);--tabs-bg:rgba(247,245,239,.94);--dotbar-bg:#e6e0d2;--zoom-cap:rgba(20,18,16,.78);
--backup-bg:#f4f1e8;--backup-id-bg:#cfc6b3;--sep:rgba(0,0,0,.06);--amber-ink:#fff}
*{box-sizing:border-box;margin:0;padding:0}
body{background:var(--bg);color:var(--tx);font:14px/1.7 -apple-system,"PingFang SC","Microsoft YaHei",sans-serif}
a{color:var(--blue)}
code,pre,.mono-key{font:12px/1.5 "SF Mono",Menlo,monospace}
.mono-key{background:var(--code-bg);border:1px solid var(--line);border-radius:5px;padding:0 5px;color:var(--code-tx)}
.topbar{position:sticky;top:0;z-index:40;display:flex;align-items:center;gap:12px;padding:11px 22px;
background:var(--glass);backdrop-filter:blur(10px);border-bottom:1px solid var(--line)}
.brand{display:flex;align-items:center;gap:9px;font-weight:700;font-size:14.5px}
.brand .logo{width:27px;height:27px;border-radius:8px;background:linear-gradient(135deg,#e8a33d,#c97b2e);
display:grid;place-items:center;color:#171310;font-size:14px}
.doc-badge{font-size:11.5px;color:var(--amber);background:var(--amber-soft);border:1px solid var(--amber-line);
padding:2px 10px;border-radius:999px;white-space:nowrap}
.doc-badge.on{color:var(--green);background:rgba(143,191,127,.12);border-color:rgba(143,191,127,.4)}
.spacer{flex:1}
.vchip{font-size:11.5px;color:var(--tx3);border:1px solid var(--line);padding:3px 10px;border-radius:999px;white-space:nowrap}
.doc{max-width:1060px;margin:0 auto;padding:30px 34px 120px}
.eyebrow{font-size:12px;color:var(--amber);letter-spacing:.05em;margin-bottom:9px}
h1{font-size:32px;font-weight:800;letter-spacing:-.5px;line-height:1.25}
h1 .metrics{font-size:16px;font-weight:400;color:var(--tx3);letter-spacing:0;margin-left:12px}
.intro{color:var(--tx2);font-size:14.5px;max-width:62em;margin:12px 0 18px}
.chips{display:flex;flex-wrap:wrap;gap:8px;margin:6px 0 18px}
.chip{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:7px 14px;font-size:12px;color:var(--tx3)}
.chip b{color:var(--tx);font-size:13.5px;margin-right:6px;font-weight:700}
.progress{display:flex;align-items:center;gap:9px;flex-wrap:wrap;background:var(--card);border:1px solid var(--line);
border-radius:11px;padding:9px 13px;margin:0 0 20px}
.progress .pct{font-size:12px;color:var(--tx3);white-space:nowrap}
.progress .pct b{color:var(--amber);font-size:13.5px}
.dotbar{flex:1;min-width:180px;height:5px;border-radius:99px;background:var(--dotbar-bg);overflow:hidden}
.dotbar i{display:block;height:100%;background:linear-gradient(90deg,#c97b2e,#e8a33d)}
.tabs{position:sticky;top:52px;z-index:30;display:flex;gap:7px;overflow-x:auto;scrollbar-width:none;
padding:9px 0;background:var(--tabs-bg);backdrop-filter:blur(8px);margin-bottom:6px}
.tabs::-webkit-scrollbar{display:none}
.tab{white-space:nowrap;padding:5.5px 13px;border-radius:999px;font-size:12.5px;color:var(--tx2);
background:var(--card);border:1px solid var(--line);text-decoration:none}
.tab.on{color:var(--amber);background:var(--amber-soft);border-color:var(--amber-line);font-weight:600}
.tab.miss{opacity:.55;border-style:dashed}
section.sheet{margin-top:26px;scroll-margin-top:104px}
.sec-eyebrow{font-size:12px;color:var(--amber);letter-spacing:.05em;margin-bottom:4px}
h2{font-size:23px;font-weight:800;letter-spacing:-.3px;margin-bottom:6px}
.sub{color:var(--tx2);font-size:13px;margin-bottom:16px;max-width:62em}
.empty{color:var(--tx3);font-size:13px;background:var(--card);border:1px dashed var(--line2);
border-radius:10px;padding:12px 15px}
.user-brief{background:var(--card);border:1px solid var(--line2);border-left:3px solid var(--amber);
border-radius:10px;padding:11px 15px;margin:0 0 14px}
.user-brief-label{font-size:10.5px;color:var(--amber);letter-spacing:.08em;font-weight:700;margin-bottom:5px}
.user-brief-text{color:var(--tx2);font-size:13.5px;line-height:1.75;white-space:pre-wrap;overflow-wrap:anywhere}
.waitbanner{background:var(--amber-soft);border:1px solid var(--amber-line);border-radius:12px;
padding:14px 18px;margin:0 0 18px}
.waitbanner b{color:var(--amber);font-size:13.5px;display:block;margin-bottom:4px}
.waitbanner p{color:var(--tx2);font-size:12.8px;margin:0;line-height:1.7}
.note{color:var(--tx3);font-size:12px;margin-top:10px;line-height:1.7}
.note b{color:var(--tx2)}
.dash{color:var(--tx3)}
table.plain{width:100%;border-collapse:collapse;font-size:13px}
table.plain th{text-align:left;color:var(--tx3);font-weight:500;padding:7px 10px;border-bottom:1px solid var(--line);white-space:nowrap}
table.plain td{padding:9px 10px;border-bottom:1px dashed var(--line);vertical-align:top;color:var(--tx2)}
table.plain td:first-child{color:var(--tx)}
.pill{display:inline-block;font-size:11.5px;padding:1px 9px;border-radius:999px;white-space:nowrap;background:var(--card2);border:1px solid var(--line);color:var(--tx2)}
.pill.ok{color:var(--green);background:rgba(143,191,127,.12);border-color:transparent}
.pill.todo{color:#e0b25c;background:rgba(224,178,92,.1);border-color:transparent}
.pill.stale{color:var(--red);background:var(--red-soft);border-color:transparent}
.tokens{display:grid;grid-template-columns:repeat(auto-fill,minmax(228px,1fr));gap:10px}
.token{background:var(--amber-soft);border:1px solid var(--amber-line);color:var(--amber);
border-radius:12px;padding:9px 14px;font-size:13px}
.token b{display:block;font-size:11px;color:var(--tx3);font-weight:400;margin-bottom:2px}
.scene{border:1px solid var(--line);border-radius:11px;margin-bottom:18px;overflow:hidden;background:var(--card)}
.scene-head{display:flex;align-items:baseline;gap:12px;padding:12px 18px;background:var(--card2);
border-bottom:1px solid var(--line);flex-wrap:wrap}
.scene-id{font-size:12px;color:var(--amber);font-weight:700;letter-spacing:.04em}
.scene-title{font-weight:700;font-size:14.5px}
.scene-narr{color:var(--tx3);font-size:12.5px;flex:1;min-width:120px}
.scene-dur{font-size:11.5px;color:var(--tx3)}
.scene-dur b{color:var(--amber)}
/* §04 导演分镜表：真正的 table（可打印、可无障碍读屏），窄栏降级成卡片。 */
.align{display:flex;align-items:center;gap:10px;flex-wrap:wrap;border:1px solid var(--line);border-left:2px solid var(--green);
background:var(--card);border-radius:10px;padding:9px 14px;margin:0 0 14px;font-size:12.5px;color:var(--tx2)}
.align.warn{border-left-color:var(--amber)}
.align b{color:var(--tx)}
.align .spacer{flex:1}
.scene.miss-count .scene-narr{color:var(--amber)}
.shots{margin-bottom:16px}
.shots:last-child{margin-bottom:0}
.shot-table{width:100%;border-collapse:collapse;font-size:12.8px}
.shot-table caption{text-align:left}
.shot-table th,.shot-table td{padding:8px 9px;border-bottom:1px solid var(--line);vertical-align:top;text-align:left}
.shot-table thead th{color:var(--tx3);font-weight:500;font-size:11.5px;white-space:nowrap;border-bottom:1px solid var(--line2)}
.shot-table tbody tr:last-child th,.shot-table tbody tr:last-child td{border-bottom:0}
.shot-table .c-id{white-space:nowrap;width:96px}
.shot-table .c-tc{white-space:nowrap;width:64px}
.shot-table .c-dur{white-space:nowrap;width:64px}
.shot-table .c-cam{width:96px}
.shot-table .c-vo{width:84px}
.shot-table .c-sound{width:118px}
.shot-table .c-tc,.shot-table .c-dur{color:var(--tx3);font-variant-numeric:tabular-nums}
.shot-table .c-dur b{color:var(--tx);font-size:12.5px}
.shot-table .c-dur small{display:block;font-size:10.5px;font-weight:400}
.c-visual{color:var(--tx);min-width:170px}
.shot-id{font:11px/1.5 "SF Mono",Menlo,monospace;font-weight:700;color:var(--amber-ink);background:var(--amber);border-radius:5px;padding:1px 7px;white-space:nowrap}
.shot-table tr.backup td,.shot-table tr.backup th{background:var(--backup-bg)}
.shot-table tr.backup .shot-id{background:var(--backup-id-bg);color:var(--tx2)}
.tag-backup{font-size:10px;color:#e0b25c;background:rgba(224,178,92,.1);border-radius:4px;padding:0 6px;white-space:nowrap}
.miss-prompt{display:inline-block;margin-left:7px;font-size:10px;color:var(--tx3);border:1px dashed var(--line2);border-radius:4px;padding:0 5px;white-space:nowrap}
.cell-extra{background:var(--card3);padding-top:2px}
.shot-fig{margin:9px 0 0}
.shot-fig img{width:100%;max-width:300px;border-radius:8px;border:1px solid var(--line);display:block;
aspect-ratio:var(--shot-ar,16/9);object-fit:cover;background:var(--code-bg)}
.shot-fig figcaption{font-size:11px;color:var(--tx3);margin-top:4px}
.look-fig{margin:0 0 10px}
.look-fig img{width:100%;border-radius:8px;border:1px solid var(--line);display:block}
/* CV-307：§02 图文混排 —— 宽栏「左图右 tokens」，窄栏（≤620px）降为上下单列。
   图源是 §02 的基调样张（一张承载全部 5 维）；token 本身不带各自的图。 */
.look-row{display:grid;grid-template-columns:minmax(0,1.24fr) minmax(226px,1fr);gap:16px;align-items:start}
.look-row .look-fig{margin:0}
.look-row .tokens{grid-template-columns:1fr}
/* 点图放大：零 JS —— 图外包一层链接（CV-311 起由父层 StudioFrame 拦截开 app 内缩放浮层，
   target=_blank 仅降级兜底），hover 出角标提示。 */
.look-fig .zoom{display:block;position:relative;border:1px solid var(--line);border-radius:9px;
overflow:hidden;background:var(--code-bg);cursor:zoom-in}
.look-fig .zoom img{border:0;border-radius:0}
.look-fig .zoom::after{content:"点开看原图";position:absolute;right:0;bottom:0;font-size:10.5px;
color:var(--tx);background:rgba(15,14,12,.78);padding:3px 9px;border-top-left-radius:8px;opacity:0;transition:opacity .16s}
.look-fig .zoom:hover::after{opacity:1}
html[lang='en'] .look-fig .zoom::after{content:"Click to enlarge"}
/* CV-310：有引用却取不到图 —— 显式说出事实，不退化成「还没有视觉规范」空态。 */
.look-dangling{margin:0 0 12px;padding:9px 12px;border:1px solid var(--line);border-left:2px solid var(--amber);
border-radius:8px;background:var(--code-bg);font-size:12px;color:var(--tx2);line-height:1.6}
.asset-thumb{max-width:120px;border-radius:6px;border:1px solid var(--line);margin-top:5px;display:block}
.cam{color:var(--blue);font-weight:600}
.vo{color:var(--amber)}
details.prompt{margin-top:8px}
details.prompt summary{cursor:pointer;color:var(--tx3);font-size:11.5px}
ul.acceptance{margin:9px 0 0;padding-left:16px;font-size:11.5px;color:var(--tx2);line-height:1.55}
ul.acceptance li{margin:2px 0}
ul.acceptance li::marker{color:var(--tx3)}
details.prompt pre{margin-top:6px;background:var(--code-bg);border:1px solid var(--line);border-radius:8px;
padding:9px 12px;font-size:11.5px;color:var(--code-tx);white-space:pre-wrap;overflow-wrap:anywhere}
.roles{display:grid;grid-template-columns:repeat(auto-fit,minmax(286px,1fr));gap:12px}
.role{background:var(--card);border:1px solid var(--line);border-radius:11px;overflow:hidden}
.role-head{padding:13px 16px 10px;border-bottom:1px solid var(--line)}
.role-tag{font-size:10.5px;color:var(--amber);letter-spacing:.1em;font-weight:700}
.role-name{font-size:16.5px;font-weight:800;margin-top:2px}
.role-sub{font-size:11.5px;color:var(--tx3)}
.role-body{padding:11px 16px 14px}
.role-tags{display:flex;gap:5px;flex-wrap:wrap;margin-bottom:8px}
.rrow{display:flex;gap:10px;margin-bottom:6px;font-size:12.3px;line-height:1.62}
.rrow .lab{flex:0 0 30px;color:var(--tx3);font-size:11.5px;padding-top:1px}
.rrow .val{color:var(--tx2)}
.same-label{font-size:10.5px;color:var(--tx3);margin:9px 0 5px;letter-spacing:.04em}
.same{background:var(--code-bg);border:1px solid var(--line);border-radius:8px;padding:9px 11px;
font:11px/1.65 "SF Mono",Menlo,monospace;color:var(--code-tx);overflow-wrap:anywhere}
.cards2{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.card{background:var(--card);border:1px solid var(--line);border-radius:11px;padding:14px 17px}
.card h4{font-size:13.5px;margin-bottom:8px}
.card h4::before{content:"● ";color:var(--amber);font-size:10px;vertical-align:1px}
.card ul{list-style:none}
.card li{font-size:12.5px;color:var(--tx2);padding:2.5px 0 2.5px 14px;position:relative}
.card li::before{content:"";position:absolute;left:2px;top:11px;width:4px;height:4px;border-radius:50%;background:var(--tx3)}
.card li b{color:var(--tx)}
.constraint{display:flex;gap:12px;border:1px solid var(--line);border-left:2px solid var(--amber);background:var(--card);
border-radius:10px;padding:12px 15px;margin-bottom:9px;font-size:13.5px;align-items:baseline}
.constraint .no{color:var(--amber);font-weight:800;font-size:12px;flex:none;font-variant-numeric:tabular-nums}
footer{border-top:1px solid var(--line);margin-top:34px;padding-top:13px;color:var(--tx3);font-size:12px;line-height:1.7}
/* 技术说明收进折叠区：交付物正面只留内容，机制/字段名需要时才展开。 */
footer details.about{margin-top:10px}
footer details.about summary{cursor:pointer;color:var(--tx3);font-size:12px;list-style:none}
footer details.about summary::-webkit-details-marker{display:none}
footer details.about summary::before{content:"▸ ";color:var(--tx3)}
footer details.about[open] summary::before{content:"▾ "}
footer details.about[open] summary{color:var(--tx2)}
.about-body{margin-top:8px;color:var(--tx3);font-size:12px;line-height:1.85;max-width:66em}
.about-body b{color:var(--tx2);font-weight:600}
.about-body ul{list-style:none;margin:7px 0 0}
.about-body li{padding:2px 0 2px 14px;position:relative}
.about-body li::before{content:"";position:absolute;left:2px;top:11px;width:4px;height:4px;border-radius:50%;background:var(--tx3)}
/* 分节节奏：相邻 sheet 之间一条细线，让「九节骨架」一眼可数。 */
section.sheet + section.sheet{border-top:1px solid var(--sep);padding-top:26px}
.sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0}
/* 对比模式：差异就地高亮。三色语义与「增/删/改」一一对应，不另设图例色。 */
.chg{border-bottom:1px dashed transparent;border-radius:3px;padding:0 1px}
.chg.changed{background:rgba(224,180,100,.16);border-bottom-color:rgba(224,180,100,.65)}
.chg.added{background:rgba(143,191,127,.16);border-bottom-color:rgba(143,191,127,.65)}
.chg.removed{background:rgba(217,138,128,.16);border-bottom-color:rgba(217,138,128,.65);text-decoration:line-through}
.diffbar{background:var(--card);border:1px solid var(--amber-line);border-radius:11px;padding:11px 14px;margin:0 0 18px}
.diffbar .dh{font-size:13px;color:var(--amber);font-weight:600;margin-bottom:6px}
.diffbar .dc{font-size:12.5px;color:var(--tx2);line-height:1.8}
.diffbar .dc a{color:var(--tx2)}
.diffbar .cnt{color:var(--amber);font-weight:700}
.tab .badge{margin-left:5px;font-size:10.5px;color:var(--amber);background:var(--amber-soft);border-radius:99px;padding:0 5px}
/* 窄栏降级：覆盖层默认只压中栏，正常窗口下中栏可能只有 320–420px。
   媒体查询在 iframe 里按**覆盖层自身宽度**生效，所以这里正好是「给窄覆盖层用」的。
   两处取舍：多列网格全部降为单列；吸顶 tab 取消（顶栏在窄栏里会折行，写死 top
   值必然错位，不如不吸顶）。 */
@media (max-width:620px){
  .topbar{padding:9px 14px;gap:8px;flex-wrap:wrap}
  .doc{padding:20px 16px 90px}
  h1{font-size:24px}
  h1 .metrics{display:block;font-size:13.5px;margin:6px 0 0}
  .chips{gap:6px}
  .chip{padding:5px 10px;font-size:11.5px}
  .progress{padding:8px 11px}
  .dotbar{min-width:120px}
  .tabs{position:static;flex-wrap:wrap;overflow:visible}
  .roles{grid-template-columns:1fr}
  .cards2{grid-template-columns:1fr}
  .tokens{grid-template-columns:1fr}
  .look-row{grid-template-columns:1fr}
  table.plain{font-size:12.5px}
  table.plain th,table.plain td{padding:6px 7px}
  .scene-head{padding:10px 13px;gap:8px}
  /* 导演分镜表在窄栏降级成卡片：每行一块，字段名用 data-lab 回填。 */
  .shot-table,.shot-table thead,.shot-table tbody,.shot-table tr,.shot-table th,.shot-table td{display:block;width:auto}
  .shot-table thead{display:none}
  .shot-table tbody tr{border:1px solid var(--line);border-radius:10px;margin-bottom:10px;padding:10px 12px}
  .shot-table th,.shot-table td{border:0;padding:2px 0}
  .shot-table td::before{content:attr(data-lab);color:var(--tx3);font-size:11px;margin-right:6px}
  .shot-table .c-id{width:auto;margin-bottom:6px}
  .cell-extra{background:transparent;padding-top:6px}
  .shot-fig img{max-width:100%}
}
/* 打印/导出 PDF：交付物形态 —— 去悬浮、去底色、避免分镜卡被切断。 */
@media print{
  :root{--bg:#fff;--card:#fff;--card2:#fff;--card3:#fff;--tx:#111;--tx2:#333;--tx3:#666;--line:#ccc;--line2:#bbb;--sep:#ddd}
  .topbar{position:static;background:#fff;border-bottom:1px solid #ccc}
  .tabs{display:none}
  body{font-size:11.5px}
  .doc{max-width:none;padding:0}
  a{color:inherit;text-decoration:none}
  .shot-table,.shots,.scene,.constraint,.role{break-inside:avoid}
  thead{display:table-header-group}
  details.about{display:none}
  details.prompt[open] summary,details.prompt summary{color:#666}
}
/* ── 参考素材派生节（REQ-037 延伸）：图片网格 + 全宽媒体行 + 无 JS lightbox ── */
.tab-user{font-size:10px;color:var(--green);border:1px solid rgba(143,191,127,.4);border-radius:999px;padding:0 5px;margin-left:6px;vertical-align:1px}
/* 图片走多列网格（一行放得下就放多个）；视频 / 音频 / 文字走全宽行 —— 播放器
   必须给足宽度，塞进窄缩略格里控件小到不可用（2026-11-10 真机反馈）。 */
.refgrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:12px}
.refstack{display:flex;flex-direction:column;gap:12px;margin-top:12px}
.refcard{background:var(--card);border:1px solid var(--line);border-radius:11px;overflow:hidden;display:flex;flex-direction:column}
.refmedia{display:block;background:var(--card2);border-bottom:1px solid var(--line);min-height:64px}
a.refmedia{aspect-ratio:16/9;cursor:zoom-in}
a.refmedia:hover{border-color:var(--amber-line)}
.refmedia img{width:100%;height:100%;object-fit:cover;display:block}
.refmedia video{display:block;width:100%;max-height:340px;background:#000}
.refmedia audio{display:block;width:100%;height:36px}
.refmedia-audio{border-bottom:none;border-top:1px solid var(--line);padding:8px 12px 10px}
.refmedia-empty{display:flex;align-items:center;justify-content:center;padding:8px 10px;overflow-wrap:anywhere;text-align:center}
.refmeta{padding:11px 13px;display:flex;flex-direction:column;gap:6px}
.refname{font-weight:700;font-size:13.5px;overflow-wrap:anywhere}
.reftags{display:flex;gap:5px;flex-wrap:wrap;align-items:center}
.refneed{color:var(--tx3);font-size:11.5px}
details.refbrief{border:1px solid var(--line);border-radius:9px;background:var(--card2)}
details.refbrief summary{cursor:pointer;padding:8px 12px;font-size:12.5px;color:var(--tx2);list-style:none}
details.refbrief summary::before{content:"▸ ";color:var(--amber)}
details.refbrief[open] summary::before{content:"▾ "}
details.refbrief pre{padding:2px 14px 12px;white-space:pre-wrap;overflow-wrap:anywhere;color:var(--tx2);font-size:12.5px;line-height:1.8}
/* 大图查看：纯 CSS :target，无 JS；关闭即回 #ref 节。 */
.lb{position:fixed;inset:0;z-index:80;display:none;align-items:center;justify-content:center;
background:rgba(15,14,12,.9);padding:32px;margin:0}
.lb:target{display:flex}
.lb figure{margin:0;max-width:920px;max-height:86vh;display:flex}
.lb img{max-width:100%;max-height:80vh;object-fit:contain;border-radius:10px;border:1px solid var(--line2)}
.lb-close{position:fixed;top:18px;right:26px;color:var(--tx2);font-size:13px;background:var(--card);
border:1px solid var(--line2);border-radius:999px;padding:5px 14px;text-decoration:none}
.lb-close:hover{color:var(--tx)}
`

/**
 * 渲染一份完整、自包含的故事板 HTML。
 *
 * 自包含 = 无外链、无 CDN、无网络依赖、**无 JS**（Electron 离线也能开）。
 */
export function renderStoryboard(document: StoryboardDocument, options: StoryboardRenderOptions = {}): string {
  const sections = sectionsFor(document, options.version)
  const summary = summarizeStoryboard(sections)
  const filled = sectionFilled(sections)

  const lang = options.lang
  // 对比上下文：关闭时 `marked()` 原样返回 ⇒ 普通渲染与改动前**逐字节一致**。
  const diffView = options.diff
  const ctx: DiffContext = diffView === undefined
    ? { ...NO_DIFF, lang }
    : { on: true, byPath: new Map(diffView.entries.map((entry) => [entry.path, entry])), lang }
  const diffCountBySection = new Map<string, number>()
  for (const entry of diffView?.entries ?? []) {
    diffCountBySection.set(entry.section, (diffCountBySection.get(entry.section) ?? 0) + 1)
  }
  const filledCount = filled.filter(Boolean).length
  const versionLabel = options.version ?? sbText(lang, '活副本', 'Working copy')
  const theme = options.theme ?? 'dark'
  const aspect = aspectRatioCss(document.meta.aspect)
  const badge = options.landedVersion === undefined
    ? `<span class="doc-badge">${sbText(lang, '故事板', 'STORYBOARD')}${options.version === undefined ? '' : ` · ${escapeHtml(versionLabel)}`}</span>`
    : `<span class="doc-badge on">${sbText(lang, '已落地', 'Landed')} ${escapeHtml(options.landedVersion)} · ${sbText(lang, '只读回看', 'read-only')}</span>`

  // 「参考素材」派生节（REQ-037 延伸）：tab 插在 §00 之后、不带编号。
  // 它不是契约节 —— 不进 sectionFilled / SECTION_GUIDE / diff 计数（差异仍记在 §07），
  // 点亮判据独立：§07 里有 source=user 的未放弃条目就算已填充。
  const userRefs = userReferenceAssets(sections)
  const refTab = `<a class="tab${userRefs.length > 0 ? ' on' : ' miss'}" href="#ref">${sbText(lang, '参考素材', 'References')}<span class="tab-user">${sbText(lang, '用户', 'user')}</span></a>`
  const tabs = STORYBOARD_SECTION_TABS.map((tab, index) => {
    const count = diffCountBySection.get(tab.id) ?? 0
    const badge = count === 0 ? '' : `<span class="badge">▲${String(count)}</span>`
    return `<a class="tab${filled[index] === true ? ' on' : ' miss'}" href="#${tab.id}">${escapeHtml(sectionTabText(tab, lang))}${badge}</a>`
  }).reduce<string[]>((acc, html, index) => {
    if (index === 1) acc.push(refTab)
    acc.push(html)
    return acc
  }, []).join('')

  const diffBar = diffView === undefined
    ? ''
    : `<div class="diffbar"><div class="dh">${sbText(lang, '对比：', 'Comparing: ')}${escapeHtml(diffView.fromLabel)} → ${escapeHtml(diffView.toLabel)}</div>
       <div class="dc">${diffView.entries.length === 0
         ? sbText(lang, '两版内容完全一致，没有差异。', 'The two versions are identical; no differences.')
         : `${sbText(lang, '共 ', '')}<span class="cnt">${String(diffView.entries.length)}</span> ${sbText(lang, ' 处差异 —— ', ' differences — ')}${
             STORYBOARD_SECTION_TABS
               .map((tab) => ({ tab, count: diffCountBySection.get(tab.id) ?? 0 }))
               .filter((item) => item.count > 0)
               .map((item) => `<a href="#${item.tab.id}">${escapeHtml(sectionTabText(item.tab, lang))} <span class="cnt">${String(item.count)}</span></a>`)
               .join(' · ')
           }`}</div></div>`

  const durationNote = summary.shots === 0
    ? ''
    : `<span class="chip">Σ shot <b>${num(summary.shotDuration)}s</b></span>
       <span class="chip">${sbText(lang, '目标', 'Target')} <b>${num(document.meta.targetDuration)}s</b></span>
       <span class="chip">${sbText(lang, '旁白', 'Narration')} <b>${num(summary.narrationDuration)}s</b></span>${
         summary.backups === 0 ? '' : `<span class="chip">${sbText(lang, '备份拍', 'Backup takes')} <b>${String(summary.backups)}</b></span>`
       }`

  const about = `<details class="about"><summary>${sbText(lang, '技术说明与各节写法', 'Technical notes and section guide')}</summary>
    <div class="about-body">
      <p>${lang === 'en'
        ? `This is the <b>single source of truth</b> for the whole film. Review it in the canvas top bar under "Storyboard final"; content becomes canvas nodes for generation tools only after you confirm landing. Machine facts live in <span class="mono-key">storyboard.json</span>; this page is a render view (Host's <span class="mono-key">render()</span> pure function · <span class="mono-key">schemaVersion ${String(document.schemaVersion)}</span>${options.version === undefined ? '' : ` · ${escapeHtml(versionLabel)}`}${options.landedVersion === undefined ? '' : ' · Landed'}).`
        : `这是全片规划的<b>唯一事实源</b>。画布顶条「拍摄定稿」里审阅它，确认后点「确认落地」才会把内容拆成画布节点供生成工具消费。机器事实以 <span class="mono-key">storyboard.json</span> 为准，本页只是渲染视图（Host 的 <span class="mono-key">render()</span> 纯函数生成 · <span class="mono-key">schemaVersion ${String(document.schemaVersion)}</span>${options.version === undefined ? '' : ` · ${escapeHtml(versionLabel)}`}${options.landedVersion === undefined ? '' : ' · 已落地'}）。`}</p>
      <ul>${SECTION_GUIDE.map((note, index) => `<li><b>${escapeHtml(sectionTabText(STORYBOARD_SECTION_TABS[index] ?? { label: '', labelEn: '' }, lang))}</b> —— ${escapeHtml(lang === 'en' ? SECTION_GUIDE_EN[index] ?? note : note)}</li>`).join('')}</ul>
    </div>
  </details>`

  return `<!doctype html>
<html lang="${sbText(lang, 'zh-CN', 'en')}" data-theme="${theme}">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="color-scheme" content="${theme}" />
<title>${escapeHtml(document.title)} · ${sbText(lang, '故事板', 'Storyboard')}</title>
<style>${STYLE}</style>
</head>
<body style="--shot-ar:${aspect}">
<div class="topbar">
  <div class="brand"><div class="logo">⛶</div>${escapeHtml(document.title)}${badge}</div>
  <span class="spacer"></span>
  ${options.version === undefined ? '' : `<span class="vchip">${escapeHtml(versionLabel)}</span>`}
</div>
<div class="doc">
  <div class="eyebrow">${sbText(lang, '故事板 · STORYBOARD', 'STORYBOARD')}</div>
  <h1>${escapeHtml(document.title)}<span class="metrics">${
    summary.scenes === 0
      ? sbText(lang, '尚未成形', 'Not yet formed')
      : `${String(summary.scenes)} ${sbText(lang, '分镜', 'scenes')} · ${String(summary.shots)} shot`
  }</span></h1>
${filledCount === 0 ? `
  <div class="waitbanner">
    <b>${sbText(lang, '等待创意填充', 'Waiting for creative content')}</b>
    <p>${sbText(lang, '骨架已建好。agent 会随对话推进逐节写入创意理解、视觉规范、分镜脚本等内容 —— 上方进度条与各节标签会一节一节点亮。生成的效果图也会自动挂到对应分镜上。', 'The skeleton is ready. As the conversation proceeds, the agent fills in each section — creative brief, visual spec, storyboard script, and more. The progress bar and section tabs above light up one by one, and generated stills attach to their matching shots automatically.')}</p>
  </div>
` : ''}
  <div class="chips">
    <span class="chip">${sbText(lang, '画幅', 'Aspect')} <b>${orDash(document.meta.aspect)}</b></span>
    <span class="chip">${sbText(lang, '题材', 'Genre')} <b>${orDash(document.meta.genre)}</b></span>
    <span class="chip">${sbText(lang, '分镜', 'Scenes')} <b>${String(summary.scenes)}</b></span>
    <span class="chip">shot <b>${String(summary.shots)}</b></span>
    <span class="chip">${sbText(lang, '角色', 'Characters')} <b>${String(summary.characters)}</b></span>
    <span class="chip">${sbText(lang, '硬约束', 'Constraints')} <b>${String(summary.constraints)}</b></span>
    ${durationNote}
  </div>

  <div class="progress">
    <span class="pct">${sbText(lang, '已填充', 'Filled')} <b>${String(filledCount)} / 9</b> ${sbText(lang, '节', 'sections')}</span>
    <span class="dotbar"><i style="width:${String(Math.round(filledCount / 9 * 100))}%"></i></span>
    <span class="pct">${
      filledCount === 9
        ? sbText(lang, '内容已齐', 'All sections filled')
        : `${lang === 'en' ? '' : '还差 '}${String(9 - filledCount)}${sbText(lang, ' 节', ' sections left')}`
    }</span>
  </div>

  ${diffBar}

  <nav class="tabs">${tabs}</nav>

  <section class="sheet" id="s0"><div class="sec-eyebrow">00</div><h2>${sectionTitle(0, lang)}</h2>
    <p class="sub">${sbText(lang, '一句话意图 + 季节 / 时间 / 地域前提 —— 它决定后面所有环节的用词。', 'One-line intent + season / time / region premise — it drives the wording of every downstream section.')}</p>${renderSourceIdea(options.sourceIdea, lang)}${renderCreative(sections, ctx)}</section>

  <section class="sheet" id="ref"><div class="sec-eyebrow">${sbText(lang, '参考素材 · 用户上传', 'References · user uploads')}</div><h2>${sbText(lang, '参考素材', 'References')}</h2>
    <p class="sub">${lang === 'en'
      ? 'Reference attachments you uploaded in the conversation (derived view of source=user entries in §07): click images to enlarge, play video / audio inline, expand text to read. Agent-generated and pending assets are not here — see <a href="#s7">§07 Asset list</a>.'
      : '你在对话里上传的参考附件（§07 中 source=user 的条目，派生视图）：图片点开看大图，视频 / 音频直接播放，文字展开阅读。agent 生成与待备的素材不在这里 —— 见 <a href="#s7">§07 素材清单</a>。'}</p>${renderUserReferences(sections, ctx, options.mediaUrl, options.textFor, options.canvasNodeIds)}</section>

  <section class="sheet" id="s1"><div class="sec-eyebrow">01</div><h2>${sectionTitle(1, lang)}</h2>
    <p class="sub">${lang === 'en'
      ? 'Fact anchors verified by search, each with a source; unverifiable ones are marked "to verify" and <b>dropped at landing</b>.'
      : '搜索核实来的事实锚点，每条带来源；搜不到的标「待核实」，<b>落地时会被丢弃</b>。'}</p>${renderFacts(sections, ctx)}</section>

  <section class="sheet" id="s2"><div class="sec-eyebrow">02</div><h2>${sectionTitle(2, lang)}</h2>
    <p class="sub">${sbText(lang, '5 项 tokens 会冻结成 Look 卡，此后每一镜的提示词都以它开头逐字节复用。', 'The 5 tokens freeze into a Look card; every shot prompt afterwards starts with them byte-for-byte.')}</p>${renderVisual(sections, ctx, options.mediaUrl)}</section>

  <section class="sheet" id="s3"><div class="sec-eyebrow">03</div><h2>${sectionTitle(3, lang)}</h2>
    <p class="sub">${sbText(lang, '旁白只在这里写一次，分镜按句号引用。', 'Narration is written once here; shots reference it by sentence.')}</p>${renderNarration(sections, ctx)}</section>

  <section class="sheet" id="s4"><div class="sec-eyebrow">04</div><h2>${sectionTitle(4, lang)}</h2>
    <p class="sub">${sbText(lang, '导演视图：按镜号、起镜时点、时长、画面、运镜、旁白、声音排列。同镜可多拍一条互为备份，备份拍不计入片长。', 'Director view: ordered by shot number, in-point, duration, visuals, camera move, narration, and sound. Extra takes of the same shot are backups and do not count toward runtime.')}</p>${renderScenes(sections, ctx, options.mediaUrl, aspect, document.meta.targetDuration)}</section>

  <section class="sheet" id="s5"><div class="sec-eyebrow">05</div><h2>${sectionTitle(5, lang)}</h2>
    <p class="sub">${sbText(lang, '人读描述与机读生成锚点分离：前者只上这份文档，后者落画布供逐镜复用。', 'Human-readable descriptions and machine-readable generation anchors are separate: the former stays in this document, the latter lands on canvas for per-shot reuse.')}</p>${renderCharacters(sections, ctx)}</section>

  <section class="sheet" id="s6"><div class="sec-eyebrow">06</div><h2>${sectionTitle(6, lang)}</h2>
    <p class="sub">${sbText(lang, '声音不是「配个 BGM」，而是一份预算表：响度、侧链避让、音效点都要写清。', 'Sound is not just "add a BGM" but a budget: loudness, side-chain ducking, and SFX cues must all be specified.')}</p>${renderSound(sections, ctx)}</section>

  <section class="sheet" id="s7"><div class="sec-eyebrow">07</div><h2>${sectionTitle(7, lang)}</h2>
    <p class="sub">${lang === 'en'
      ? 'Assets to upload or collect. References only, no copies; landing validates reference validity only.'
      : '需要上传 / 搜集的素材。<b>只存引用不存副本</b>，落地时只校验引用有效性。'}</p>${renderAssets(sections, ctx, options.mediaUrl, options.canvasNodeIds)}</section>

  <section class="sheet" id="s8"><div class="sec-eyebrow">08</div><h2>${sectionTitle(8, lang)}</h2>
    <p class="sub">${sbText(lang, '可执行的生成纪律。落地后每一条都会注入 system prompt，逐次生成都必须遵守。', 'Actionable generation discipline. Every clause is injected into the system prompt after landing and must be followed on every generation.')}</p>${renderConstraints(sections, ctx)}</section>

  <footer>
    <span>${sbText(lang, '故事板', 'STORYBOARD')}${options.version === undefined ? '' : ` · ${escapeHtml(versionLabel)}`}${options.landedVersion === undefined ? '' : sbText(lang, ' · 已落地', ' · Landed')}</span>
    ${about}
  </footer>
</div>
</body>
</html>
`
}

/**
 * 通用提示页（占位 / 损坏 / 未就绪都复用它，样式只有一份）。
 *
 * 刻意**不是 404**：覆盖层是从画布顶条打开的，打不开会让用户以为「坏了」。给出
 * 一个说清状态的页面，才是可解释的空态（与画布空态同一取向）。
 */
export function renderStoryboardNotice(title: string, heading: string, detail: string, theme: 'light' | 'dark' = 'dark'): string {
  const light = theme === 'light'
  const bg = light ? '#f7f5ef' : '#141210'
  const tx = light ? '#232019' : '#ece5d8'
  const tx2 = light ? '#5c5647' : '#b3a892'
  const amber = light ? '#a96c14' : '#e8a33d'
  return `<!doctype html>
<html lang="zh-CN" data-theme="${theme}">
<head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="color-scheme" content="${theme}" />
<title>${escapeHtml(title)} · 故事板</title>
<style>
body{margin:0;background:${bg};color:${tx};display:flex;align-items:center;justify-content:center;min-height:100vh;
font:14px/1.7 -apple-system,"PingFang SC","Microsoft YaHei",sans-serif}
.card{max-width:520px;text-align:center;padding:34px}
h1{font-size:16px;font-weight:700;margin:0 0 8px}
p{color:${tx2};margin:0}
code{font:12px/1.6 "SF Mono",Menlo,monospace;color:${amber};word-break:break-all}
.logo{width:34px;height:34px;border-radius:10px;margin:0 auto 14px;
background:linear-gradient(135deg,#e8a33d,#c97b2e);display:grid;place-items:center;color:#171310;font-size:17px}
</style></head>
<body><div class="card">
<div class="logo">⛶</div>
<h1>${escapeHtml(heading)}</h1>
<p>${detail}</p>
</div></body></html>
`
}

/**
 * 项目还没产出故事板时的占位页。
 */
export function renderStoryboardPlaceholder(title: string, theme: 'light' | 'dark' = 'dark'): string {
  return renderStoryboardNotice(
    title,
    '还没有故事板',
    '这个项目还没有产出故事板。等 agent 完成「拍摄定稿」阶段后，这里会展示分镜脚本、角色设定、声音设计等全片总览。',
    theme,
  )
}

/**
 * 文档损坏时的提示页（storyboard 是创作资产，读坏必须**显式告知 + 留证**，
 * 绝不静默重置）。原文件已被落盘层改名成 `<file>.corrupt`。
 */
export function renderStoryboardCorrupt(title: string, backup: string, theme: 'light' | 'dark' = 'dark'): string {
  return renderStoryboardNotice(
    title,
    '故事板文件读不出来',
    `原文件不会被覆盖，已留证为：<br /><code>${escapeHtml(backup)}</code><br />请检查该文件后重试，或联系开发者。`,
    theme,
  )
}
