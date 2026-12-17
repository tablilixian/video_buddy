/**
 * 摄像机四轴（机身 / 镜头 / 焦距 / 光圈）的**唯一事实源**。
 *
 * ## 为什么独立成模块
 *
 * 改造前四轴有**两套实现**：底栏前缀面板（`NodeInputCard`，写 `params.cameraPrefix`
 * 一个 `' · '` 拼串）与 brief 弹层（`BriefEditor`，写 `brief.look.rig` 四个字符串）。
 * 两套各自的候选清单、各自的措辞、各自的受控方式 —— 于是 label 漂成三处
 * （相机/机型/机身、焦距/焦段）、hint 语义错位（`40mm anamorphic` 落在镜头轴、
 * `T2.0` 落在焦距轴、`浅景深` 落在光圈轴）、清单外的值被静默改写成第 1 项。
 *
 * 现在清单、默认值、解析、拼串、步进、摘要**只在这里**；两个入口只做适配
 * （写哪个键 + 走哪个 tone）。任何一处再抄一份清单，`tests/camera-rig-shared.test.mjs`
 * 会红。
 *
 * 本模块**无运行时依赖**（无 React / 无 store / 无 fs / 无色值），UI 与重写链共用。
 */
import type { BriefRig } from './native-brief.js'

/** 四轴的键与顺序（顺序 = `cameraPrefix` 的段位 = 面板列序，改它等于改数据格式）。 */
export type RigAxis = 'body' | 'lens' | 'focal' | 'aperture'

/** 一轴的中文名与示例。`hint` 是 placeholder（示例），**不是默认值、不是已选值**。 */
export interface RigAxisMeta {
  readonly key: RigAxis
  readonly label: string
  readonly hint: string
}

/**
 * 面板列序 + 中文名 + placeholder。
 *
 * 措辞拍板（2026-12-14）：「机身」不是「相机」（相机＝整机）；焦距的标准词是焦距，
 * 「焦段」指变焦范围，定焦镜头说焦段不严谨；光圈口径统一 f-stop（与清单
 * `f/1.4…f/16` 同源），不混 T-stop（`T2.0` 是另一套标定，混用等于示范一套、接受另一套）。
 */
export const RIG_AXES: readonly RigAxisMeta[] = [
  { key: 'body', label: '机身', hint: 'ARRI Alexa 35' },
  { key: 'lens', label: '镜头', hint: '阿莱 Signature' },
  { key: 'focal', label: '焦距', hint: '40mm' },
  { key: 'aperture', label: '光圈', hint: 'f/2.8' },
]

/** 轴名 → studio.ui 字典 key（UI 按当前语言渲染）。 */
export const RIG_AXIS_KEYS: Readonly<Record<RigAxis, 'rigAxisBody' | 'rigAxisLens' | 'rigAxisFocal' | 'rigAxisAperture'>> = {
  body: 'rigAxisBody',
  lens: 'rigAxisLens',
  focal: 'rigAxisFocal',
  aperture: 'rigAxisAperture',
}

/**
 * 候选清单（**全仓唯一一份**；逐字取自演示 HTML，是「快捷项」不是白名单）。
 *
 * 扩充需要可信来源 —— 这两机身两镜头很薄，但凭印象编型号等于给重写链路喂假器材。
 * 清单外的用户值一律原样保留（见 {@link stepRig} 与面板的「清单外」提示）。
 */
export const CAMERA_RIG_CANDIDATES: Readonly<Record<RigAxis, readonly string[]>> = {
  body: ['潘那维申 DXL2', 'ARRI Alexa LF'],
  lens: ['阿莱大师定焦', '阿莱 Signature'],
  focal: ['14mm', '24mm', '35mm', '50mm', '85mm', '135mm'],
  aperture: ['f/1.4', 'f/2', 'f/2.8', 'f/4', 'f/8', 'f/16'],
}

/** 演示默认（潘那维申 DXL2 · 阿莱大师定焦 · 标准 35mm · 中光圈）。「重置为推荐」写它。 */
export const DEFAULT_RIG: Readonly<Required<BriefRig>> = {
  body: '潘那维申 DXL2',
  lens: '阿莱大师定焦',
  focal: '35mm',
  aperture: 'f/4',
}

/** 通道：前缀（拼进提示词前缀，发送即生效）vs 重写（进指令行，发送时先重写）。 */
export type RigChannel = 'prefix' | 'rewrite'

/** 轴上已填的一个值（带轴名，供「当前配置」与指令行使用）。 */
export interface RigPart {
  readonly axis: RigAxis
  readonly label: string
  readonly value: string
}

/**
 * 归一：trim + 空串删键（**唯一入口**）。
 *
 * 空串永不入库 —— `withGenerationParam` 那一层把「已定义」当真值，空串会一路透传
 * 到生成链。所以写口一律先过这里，不写 `''`。
 */
export function normalizeRig(rig: BriefRig | undefined): BriefRig {
  const out: BriefRig = {}
  for (const axis of RIG_AXES) {
    const value = rig?.[axis.key]
    if (typeof value !== 'string') continue
    const trimmed = value.trim()
    if (trimmed !== '') out[axis.key] = trimmed
  }
  return out
}

/** 已填的轴（按列序）；全空 → `[]`。 */
export function rigParts(rig: BriefRig | undefined): RigPart[] {
  const out: RigPart[] = []
  for (const axis of RIG_AXES) {
    const value = rig?.[axis.key]
    if (typeof value !== 'string') continue
    const trimmed = value.trim()
    if (trimmed !== '') out.push({ axis: axis.key, label: axis.label, value: trimmed })
  }
  return out
}

/**
 * 反解 `cameraPrefix`：**按段位取，段位 = 轴位**。
 *
 * 段数不足（<4）时只填前几轴；段数超出时多余段丢弃（值里出现 `' · '` 无法区分，
 * 只能认段位）。清单外的值原样返回 —— 解析不做任何「像不像候选」的判断。
 */
export function parseRigPrefix(prefix: string): BriefRig {
  const raw = prefix.trim()
  if (raw === '') return {}
  const segments = raw.split(' · ')
  const rig: BriefRig = {}
  RIG_AXES.forEach((axis, index) => {
    const value = (segments[index] ?? '').trim()
    if (value !== '') rig[axis.key] = value
  })
  return rig
}

/**
 * 拼 `cameraPrefix`：**定长四段，段位 = 轴位，空轴用 `DEFAULT_RIG` 同轴补位**。
 *
 * ⚠️ 禁止 `filter` 后 `join`。少一段会让 `parseRigPrefix` 之后的所有轴整体前移
 * （`'A · C · D'` 被读成 body/lens/focal）—— 这才是「值被静默吞掉」的根，不是显示问题。
 * 因此前缀通道**不接受部分填充**（面板副文案写清），而 `look.rig` 是结构化语义、
 * 允许只填关心的轴。
 *
 * 全空 → `''`（= 不注入前缀；这也是「清空」写进去的值）。
 */
export function rigToPrefix(rig: BriefRig): string {
  const clean = normalizeRig(rig)
  if (rigParts(clean).length === 0) return ''
  return RIG_AXES
    .map(axis => clean[axis.key] ?? DEFAULT_RIG[axis.key])
    .join(' · ')
}

/**
 * 步进一轴：命中清单 → ±1 环；**未命中 → 从清单第 1 项起**（两个方向一致）。
 *
 * 未命中绝不「按最近的项」或「静默改成第 1 项」：原值在用户按下步进前一直是原值
 * （面板负责显示「清单外」提示），按下后是一次明确的改写，从第 1 项开始最可预期。
 * 其它轴原值不动（只改目标轴）。
 */
export function stepRig(rig: BriefRig, axis: RigAxis, direction: 1 | -1): BriefRig {
  const list = CAMERA_RIG_CANDIDATES[axis]
  const current = (rig[axis] ?? '').trim()
  const index = list.indexOf(current)
  const fallback = list[0] ?? DEFAULT_RIG[axis]
  const next = index < 0 ? fallback : (list[(index + direction + list.length) % list.length] ?? fallback)
  return normalizeRig({ ...rig, [axis]: next })
}

/** 摘要的轴优先级：**短轴优先**（焦距 > 光圈 > 机身 > 镜头）—— chip 要一眼看出镜头形态。 */
const SUMMARY_PRIORITY: readonly RigAxis[] = ['focal', 'aperture', 'body', 'lens']
/** 单段摘要的最大字数（超出截断 + `…`）；机身型号 7 字起，放全会把底栏撑满。 */
const SUMMARY_SEGMENT_MAX = 10

/**
 * chip 文案：全空 → `摄像机`；否则短轴优先取前 2 段，每段 >10 字截断加 `…`，
 * 总轴数 >2 时补 `+N`。例：`35mm · f/4 +2`。
 */
export function rigSummary(rig: BriefRig | undefined, emptyLabel: string = '摄像机'): string {
  const parts = rigParts(rig)
  if (parts.length === 0) return emptyLabel
  const picked = SUMMARY_PRIORITY
    .map(axis => parts.find(part => part.axis === axis))
    .filter((part): part is RigPart => part !== undefined)
    .slice(0, 2)
    .map(part => (part.value.length > SUMMARY_SEGMENT_MAX ? `${part.value.slice(0, SUMMARY_SEGMENT_MAX - 1)}…` : part.value))
  const tail = parts.length > 2 ? ` +${String(parts.length - 2)}` : ''
  return `${picked.join(' · ')}${tail}`
}

/** 「当前配置」回显的取值行（空态文案由面板负责，见 `RigPicker`）。 */
export function rigConfigText(rig: BriefRig, channel: RigChannel): string {
  // 前缀通道：定长四段 + 顺序固定 ⇒ 位置本身就说明轴，不需要轴名（写宽了反而折行）。
  if (channel === 'prefix') return rigToPrefix(rig)
  // 重写通道：可部分填充 ⇒ 必须带轴名，否则「ARRI Alexa 35 · 24mm」到底是机身+焦距
  // 还是机身+镜头无从判断（改造前 `join(' / ')` 就是这个位置歧义）。
  return rigParts(rig).map(part => `${part.label} ${part.value}`).join(' · ')
}
