/**
 * 出片锚点（骨架优先出片 · P0）。
 *
 * ## 它解决什么
 *
 * 2026-11-05 的真机会话跑了 3h37m：故事板落地、8 段旁白、BGM、数据源全都齐了，
 * 唯独卡在 `build/manifest.json` 这一个文件上，4 个 turn 里 `render_composition`
 * 一次没跑。中间压了 8 次上下文，摘要从 8,886 膨胀到 29,420 字符 —— 模型不信任
 * 摘要，回去重读源码，再把整片 1326 帧重排一遍，循环直到输出预算打满。
 *
 * 根因不是能力，是**没有可回退的落点**：每次压缩后模型都从零推演。
 *
 * 所以这里把「当前最好的一版」落成磁盘上的两份产物：
 *  - `build/PROGRESS.md`：人读 + 模型读的唯一状态源（当前成片 / 版本时间线 / 下一步）；
 *  - `build/versions/vN.json`：manifest 快照（压缩后要回退，读它，不用重推）。
 *
 * 关键取舍：**由宿主写，不靠模型自觉**。模型可以忘，宿主不会 —— 这也正是「记忆
 * 层不解决问题，因为它本身是失真的」这句判断的落地方式。
 *
 * ## 边界
 *
 * - 只读返回值里已有的事实（url / 时长 / 像素 / 轨数），**不推断、不补全**。
 * - 写盘失败不阻断渲染：锚点是辅助设施，不能让成片陪葬（调用方 try/catch）。
 * - `probe` / `spotFrames` **不写** —— 探针与静帧不是成片，写进去会污染锚点。
 * - 模型手工编辑 PROGRESS.md 的两段（下一步 / 未决）在重写时原样保留。
 */

import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { M1_DEADLINE_MS } from './milestone-clock.js'

/** 锚点版本目录 / 文件（相对项目根）。 */
const BUILD_DIR = 'build'
const VERSIONS_DIR = 'versions'
const STATE_FILE = 'anchor-state.json'
const PROGRESS_FILE = 'PROGRESS.md'

/**
 * M1 硬线（分钟）：故事板落地后多久必须有一条 draft 成片。
 *
 * 数值唯一源在 `milestone-clock.ts`（客户端那行验收件用的是毫秒口径 —— 两边各写
 * 一份 20，迟早出现「工具返回说 12min、面板显示 6:36 剩」的自相矛盾）。
 */
export const M1_DEADLINE_MINUTES = M1_DEADLINE_MS / 60_000

/** 一版成片的帧窗指纹（只取字幕类轨：它们就是「段边界」）。 */
export interface AnchorSegment {
  id: string
  startFrame: number
  endFrame: number
}

/** 一版成片的机器事实（全部来自工具返回值，零推断）。 */
export interface AnchorVersion {
  version: number
  at: number
  quality: string
  durationSec: number
  width?: number
  height?: number
  trackCount: number
  segments: AnchorSegment[]
  sampledFrames: number[]
}

/** `build/anchor-state.json` 的形态。 */
export interface AnchorState {
  title?: string
  versions: AnchorVersion[]
  /** 模型手写的「下一步唯一动作」（重写 PROGRESS 时原样保留）。 */
  nextAction?: string
  /** 模型手写的「已知未决」。 */
  openIssues?: string
}

export interface AnchorWriteInput {
  projectDir: string
  manifest: unknown
  quality: string
  durationSec: number
  width?: number
  height?: number
  trackCount: number
  sampledFrames?: number[]
  title?: string
  now?: number
}

export interface AnchorWriteResult {
  version: number
  progressPath: string
  statePath: string
  trackCount: number
  /** 给工具返回用的一行摘要。 */
  summary: string
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined
}

function num(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function str(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined
}

/**
 * 帧窗指纹：字幕类轨的 `[startFrame, startFrame+duration)` 列表。
 *
 * 为什么只取字幕：整片骨架里「段」不单独存在（manifest 只有 tracks），而字幕轨
 * 恰好是**一段一句**的载体。用它当段边界，等于「句子在哪儿切，段就在哪儿切」，
 * 后续加视觉/动效都不该动它 —— 一旦变了就是重排，脚本层的断言据此报错。
 */
export function segmentsOf(manifest: unknown): AnchorSegment[] {
  const tracks = asRecord(manifest)?.tracks
  if (!Array.isArray(tracks)) return []
  const rows = tracks.map(asRecord).filter((t): t is Record<string, unknown> => t !== undefined)
  const captions = rows.filter((t) => t.type === 'caption')
  const picked = captions.length > 0 ? captions : rows.filter((t) => t.type === 'textCard')
  return picked
    .map((t) => {
      const start = num(t.startFrame)
      return {
        id: str(t.id) ?? `t${String(start)}`,
        startFrame: start,
        endFrame: start + num(t.durationInFrames),
      }
    })
    .sort((a, b) => a.startFrame - b.startFrame)
}

/** 下一版号：读 `build/versions/` 里已存在的 `vN.json` 取最大 +1。 */
export function nextAnchorVersion(versionsDir: string): number {
  if (!existsSync(versionsDir)) return 1
  let max = 0
  for (const name of readdirSync(versionsDir)) {
    const hit = /^v(\d+)\.json$/.exec(name)
    if (hit !== null) max = Math.max(max, Number(hit[1]))
  }
  return max + 1
}

/**
 * 磁盘上**已经存在**的最新一版号（没有 `versions/` 目录 / 目录为空 ⇒ null）。
 *
 * REQ-041 F5：交付卡的 `version.anchorVersion` 必须回答「本版是第几版」，而这个事实
 * 只有 `build/versions/` 知道。此前卡取的是调用方在**写锚点之前**读到的状态 ——
 * 真机表现为 `card.json` 写 `anchorVersion: 7`、同一秒落盘的快照却是 `v8.json`。
 * 口径统一到磁盘：谁最后落的版，目录里就是谁。
 */
export function currentAnchorVersion(projectDir: string): number | null {
  const versionsDir = join(projectDir, BUILD_DIR, VERSIONS_DIR)
  if (!existsSync(versionsDir)) return null
  let max = 0
  for (const name of readdirSync(versionsDir)) {
    const hit = /^v(\d+)\.json$/.exec(name)
    if (hit !== null) max = Math.max(max, Number(hit[1]))
  }
  return max === 0 ? null : max
}

/** 读机器状态；文件缺失 / 损坏一律回落空状态（锚点是辅助设施，绝不因此报错）。 */
export function readAnchorState(projectDir: string): AnchorState {
  const path = join(projectDir, BUILD_DIR, STATE_FILE)
  if (!existsSync(path)) return { versions: [] }
  try {
    const parsed = asRecord(JSON.parse(readFileSync(path, 'utf8')))
    if (parsed === undefined) return { versions: [] }
    const versions = Array.isArray(parsed.versions)
      ? parsed.versions.map(asRecord)
        .filter((v): v is Record<string, unknown> => v !== undefined)
        .map((v) => ({
          version: num(v.version),
          at: num(v.at),
          quality: str(v.quality) ?? 'standard',
          durationSec: num(v.durationSec),
          ...(typeof v.width === 'number' ? { width: v.width } : {}),
          ...(typeof v.height === 'number' ? { height: v.height } : {}),
          trackCount: num(v.trackCount),
          segments: Array.isArray(v.segments)
            ? v.segments.map(asRecord)
              .filter((s): s is Record<string, unknown> => s !== undefined)
              .map((s) => ({ id: str(s.id) ?? '', startFrame: num(s.startFrame), endFrame: num(s.endFrame) }))
            : [],
          sampledFrames: Array.isArray(v.sampledFrames) ? v.sampledFrames.filter((n): n is number => typeof n === 'number') : [],
        }))
        .filter((v) => v.version > 0)
        .sort((a, b) => a.version - b.version)
      : []
    return {
      versions,
      ...(str(parsed.title) === undefined ? {} : { title: str(parsed.title) as string }),
      ...(typeof parsed.nextAction === 'string' ? { nextAction: parsed.nextAction } : {}),
      ...(typeof parsed.openIssues === 'string' ? { openIssues: parsed.openIssues } : {}),
    }
  } catch {
    return { versions: [] }
  }
}

/** PROGRESS「下一步唯一动作」为空时的占位行——纯**展示**文本，读回时必须归一成 undefined。 */
export const NO_NEXT_ACTION_PLACEHOLDER = '（尚未填写：写完本轮就该在这里留一条，下一轮只做这一条）'
/** PROGRESS「已知未决」为空时的占位行。 */
export const NO_OPEN_ISSUES_PLACEHOLDER = '（无记录）'

/**
 * 占位符归一的唯一判定（S1）：空串 / 占位行（带或不带「- 」前缀）⇒ undefined。
 * 消费方有两处——readProgressSections（读 PROGRESS）与 writeRenderAnchor（读
 * previous 状态）。后者不归一的话，**修复前写进 anchor-state.json 的占位符会经
 * previous 代代相传**（kept=undefined ⇒ 保留 previous ⇒ 占位符永远洗不掉，
 * 老项目重交付照样假绿——自查 2026-11-28 发现）。
 */
export function stripProgressPlaceholder(body: string | undefined, placeholder: string | undefined): string | undefined {
  if (body === undefined || body === '') return undefined
  if (placeholder !== undefined && (body === `- ${placeholder}` || body === placeholder)) return undefined
  return body
}

/**
 * 从已有 PROGRESS.md 里取回模型手写的两段。
 *
 * 宿主每次渲染都整篇重写这个文件；不先取回就等于**把模型的计划抹掉**，
 * 而那两段恰恰是「压缩后从哪儿接着干」的答案。
 *
 * 占位行（`- ${NO_OPEN_ISSUES_PLACEHOLDER}` 等）在**这里**归一成 undefined——唯一判定点。
 * 占位符是「空」的展示文本，不是数据：漏掉归一，占位符会一路传进交付卡，
 * `deliveredWithGaps` 判空失效 ⇒ 「（无记录）」假绿
 * （2026-11-27 超级月亮会话 S1：探针额度用尽、体检 8 条未修，卡片却写 deliveredWithGaps:false）。
 */
export function readProgressSections(markdown: string): { nextAction?: string; openIssues?: string } {
  const grab = (heading: string, placeholder?: string): string | undefined => {
    // CV-500 P1-3：`$` 在 m 模式下匹配**每行**行尾 ⇒ 多行未决只取到第一行
    // （真机三条未决只读回「qc_shot 被跳过」）。文末用 `(?![\s\S])` 表达，才是整段。
    const re = new RegExp(`^## ${heading}\\s*\\n([\\s\\S]*?)(?=\\n## |(?![\\s\\S]))`, 'm')
    const hit = re.exec(markdown)
    return stripProgressPlaceholder(hit?.[1]?.trim(), placeholder)
  }
  return {
    ...(grab('下一步唯一动作', NO_NEXT_ACTION_PLACEHOLDER) === undefined
      ? {}
      : { nextAction: grab('下一步唯一动作', NO_NEXT_ACTION_PLACEHOLDER) as string }),
    ...(grab('已知未决', NO_OPEN_ISSUES_PLACEHOLDER) === undefined
      ? {}
      : { openIssues: grab('已知未决', NO_OPEN_ISSUES_PLACEHOLDER) as string }),
  }
}

/**
 * 交付卡的「已知未决」唯一读入口（CV-500 P1-3 · 2026-12-03 真机）。
 *
 * 真机 session-f5535cf0：PROGRESS.md 的「已知未决」明明写了三条（qc 跳过 / 响度手工
 * 补偿 / ML-02 有意保留），交付卡却是 `openIssues:"（未填）"` + `deliveredWithGaps:true`。
 * 根因：web-native 拼片**不写锚点**（那是 render_composition 的职责），模型手写在
 * PROGRESS.md 的那段从没进 anchor-state.json；而交付只读 `readAnchorState().openIssues`
 * ⇒ 恒 null。伪命题「卡自相矛盾」的根因在数据入口，不在卡的判据。
 *
 * 读序：**PROGRESS.md 优先**（模型手写的真值，宿主每次重写都保留这两段），
 * 回落 anchor-state.json（老项目 / 没 PROGRESS 时的兜底）。占位符归一沿用
 * `readProgressSections` 这个唯一判定点，不在这里做二次字符串判断。
 */
export function readDeliveryOpenIssues(projectDir: string): string | null {
  // W5 P0-2：真机模型把未决写进项目根目录 `PROGRESS.md`（回执旧口径只说「PROGRESS」），
  // 权威路径是 `build/PROGRESS.md`。读序：build/PROGRESS.md → 根目录 PROGRESS.md（兼容）→ 锚点状态。
  const progressPath = join(projectDir, BUILD_DIR, PROGRESS_FILE)
  if (existsSync(progressPath)) {
    const kept = readProgressSections(readFileSync(progressPath, 'utf8')).openIssues
    if (kept !== undefined) return kept
  }
  const rootProgressPath = join(projectDir, PROGRESS_FILE)
  if (existsSync(rootProgressPath)) {
    const kept = readProgressSections(readFileSync(rootProgressPath, 'utf8')).openIssues
    if (kept !== undefined) return kept
  }
  return readAnchorState(projectDir).openIssues ?? null
}

/** 「已知未决」段标题（写回时的定位锚，唯一字面量）。 */
const OPEN_ISSUES_HEADING = '## 已知未决'

/**
 * 把一行未决项归一成「可去重的正文」：去掉列表符号与告警图标。
 *
 * 为什么连 `⚠` 也去掉：这一段标题本身就写着「已知未决」，每条再挂一个警告图标只是噪声；
 * 而且回执里带 `⚠`、模型手写时不带，两边同一条会各存一份（去重失效）。
 */
function issueKeyOf(line: string): string {
  return line
    .replace(/^\s*[-*]\s*/u, '')
    .replace(/^\s*(?:⚠\uFE0F?|❗\uFE0F?)\s*/u, '')
    .trim()
}

/**
 * 把未决项并入 PROGRESS 的「已知未决」段（纯函数）。
 *
 * 三条纪律：
 * 1. **只追加，不覆盖** —— 模型手写的那几条是它自己的判断，宿主无权改写；
 * 2. **去重** —— 同一句话第二轮交付不该再出现一次；
 * 3. **认占位符为空** —— `- （无记录）` 是展示占位，不是内容（判定复用
 *    {@link stripProgressPlaceholder}，不在这里另写一套字符串判断）。
 *
 * 没有这一段时就新开一段；文件为空时给一个最小标题 —— 交付卡要读得到真值，
 * 而「PROGRESS.md 不存在」在 web-native 路线是常态（拼片不写锚点）。
 */
export function mergeOpenIssuesSection(
  markdown: string,
  issues: readonly string[],
): { markdown: string; appended: string[] } {
  const wanted = [...new Set(issues.map(issueKeyOf).filter((item) => item !== ''))]
  if (wanted.length === 0) return { markdown, appended: [] }
  const sectionRe = new RegExp(`^${OPEN_ISSUES_HEADING}[ \\t]*\\n([\\s\\S]*?)(?=\\n## |(?![\\s\\S]))`, 'mu')
  const match = sectionRe.exec(markdown)
  const current = stripProgressPlaceholder(match?.[1]?.trim(), NO_OPEN_ISSUES_PLACEHOLDER) ?? ''
  const existing = new Set(current.split('\n').map(issueKeyOf).filter((line) => line !== ''))
  const appended = wanted.filter((item) => !existing.has(item))
  if (appended.length === 0) return { markdown, appended: [] }
  const body = [
    ...(current === '' ? [] : [current]),
    ...appended.map((item) => `- ${item}`),
  ].join('\n')
  if (match !== null) {
    const head = markdown.slice(0, match.index)
    const tail = markdown.slice(match.index + match[0].length)
    return { markdown: `${head}${OPEN_ISSUES_HEADING}\n${body}${tail === '' ? '\n' : tail}`, appended }
  }
  const base = markdown.trim() === '' ? '# 进度锚' : markdown.replace(/\s*$/u, '')
  return { markdown: `${base}\n\n${OPEN_ISSUES_HEADING}\n${body}\n`, appended }
}

/** 自动写入的结果（`ok:false` 只在 IO 失败时出现 ⇒ 调用方要阻断交付）。 */
export interface OpenIssuesWriteResult {
  readonly ok: boolean
  readonly appended: readonly string[]
  readonly path: string
  readonly reason?: string
}

/**
 * 把本轮未决项**真的写进** `build/PROGRESS.md` 的「已知未决」。
 *
 * 为什么必须由宿主写：真机 T1/S68 的回执是「⚠️ 交付卡未决项为空——把未决项写进
 * PROGRESS『已知未决』再交付」，然后模型没写、照样交付。**读入口早就存在**
 * （{@link readDeliveryOpenIssues}），缺的一直是写 —— 指望模型记住一条自己刚违反的
 * 提示，是把约束建在最不可靠的一环上。
 */
export function appendDeliveryOpenIssues(projectDir: string, issues: readonly string[]): OpenIssuesWriteResult {
  const dir = join(projectDir, BUILD_DIR)
  const path = join(dir, PROGRESS_FILE)
  try {
    const rootProgressPath = join(projectDir, PROGRESS_FILE)
    const existing = existsSync(path)
      ? readFileSync(path, 'utf8')
      : existsSync(rootProgressPath) ? readFileSync(rootProgressPath, 'utf8') : ''
    const merged = mergeOpenIssuesSection(existing, issues)
    if (merged.appended.length === 0) return { ok: true, appended: [], path }
    mkdirSync(dir, { recursive: true })
    writeFileSync(path, merged.markdown, 'utf8')
    return { ok: true, appended: merged.appended, path }
  } catch (cause) {
    return { ok: false, appended: [], path, reason: cause instanceof Error ? cause.message : String(cause) }
  }
}

/**
 * 宿主自动写入的交付 blocker 行（可被后续成功重渲自动清掉）。
 *
 * 只认这些固定句式：模型手写的未决（如「音色未锁」「响度手工补偿过」）绝不匹配、绝不动。
 * 真机用例 4（2026-12-24）：首轮渲染真峰 -1.1 被写进未决，第三轮真峰 -2.0 达标后旧警告
 * 仍留在卡里，自相矛盾。
 */
const AUTO_DELIVERY_BLOCKER_PATTERNS: readonly RegExp[] = [
  /^真峰 .+ dBTP 超过 .+ dBTP —— 削波不可逆$/u,
  /^成片尺寸 .+ 与项目输出规格 .+ 不一致$/u,
  /^时长断言：成片 .+ 与目标 .+ 相差 .+（容忍 ±.+s）$/u,
  /^混音后成片时长 .+ 与画面 .+ 不一致（差 .+s）$/u,
  /^渲染声明有音轨，但(?:混音失败|产物实测无音轨).*$/u,
]

export function isAutoDeliveryBlockerLine(line: string): boolean {
  const key = issueKeyOf(line)
  return AUTO_DELIVERY_BLOCKER_PATTERNS.some((re) => re.test(key))
}

/**
 * 重渲交付前清理「上轮自动写入、本轮已不再成立」的 blocker（保留模型手写未决）。
 * 写回 PROGRESS 的「已知未决」段，返回清理后仍保留的未决与被清条目。
 */
export function pruneResolvedDeliveryBlockers(
  projectDir: string,
  activeBlockers: readonly string[],
): { readonly openIssues: string | null; readonly removed: readonly string[] } {
  const progressPath = join(projectDir, BUILD_DIR, PROGRESS_FILE)
  if (!existsSync(progressPath)) return { openIssues: readDeliveryOpenIssues(projectDir), removed: [] }
  let markdown: string
  try {
    markdown = readFileSync(progressPath, 'utf8')
  } catch {
    return { openIssues: readDeliveryOpenIssues(projectDir), removed: [] }
  }
  const sectionRe = new RegExp(`^${OPEN_ISSUES_HEADING}[ \\t]*\\n([\\s\\S]*?)(?=\\n## |(?![\\s\\S]))`, 'mu')
  const match = sectionRe.exec(markdown)
  if (match === null) return { openIssues: readDeliveryOpenIssues(projectDir), removed: [] }
  const current = stripProgressPlaceholder(match[1]?.trim(), NO_OPEN_ISSUES_PLACEHOLDER) ?? ''
  if (current === '') return { openIssues: null, removed: [] }
  const activeKeys = new Set(activeBlockers.map(issueKeyOf))
  const kept: string[] = []
  const removed: string[] = []
  for (const rawLine of current.split('\n')) {
    const line = rawLine.trim()
    if (line === '') continue
    const key = issueKeyOf(line)
    if (isAutoDeliveryBlockerLine(key) && !activeKeys.has(key)) removed.push(key)
    else kept.push(line)
  }
  if (removed.length === 0) return { openIssues: readDeliveryOpenIssues(projectDir), removed: [] }
  const body = kept.length > 0 ? kept.join('\n') : `- ${NO_OPEN_ISSUES_PLACEHOLDER}`
  const head = markdown.slice(0, match.index)
  const tail = markdown.slice(match.index + match[0].length)
  try {
    writeFileSync(progressPath, `${head}${OPEN_ISSUES_HEADING}\n${body}${tail === '' ? '\n' : tail}`, 'utf8')
  } catch {
    // 写不进就维持原状（交付卡仍会如实显示旧项），不阻断主流程。
    return { openIssues: readDeliveryOpenIssues(projectDir), removed: [] }
  }
  return { openIssues: kept.length > 0 ? kept.join('\n') : null, removed }
}

/**
 * 交付前对「未决项」的处置计划（纯函数）。
 *
 * - `already-filled`：模型已经写了 ⇒ 原样沿用，一个字都不改；
 * - `nothing-to-record`：既没写、本轮也没有告警 ⇒ 无事可做（不是错误：真没有未决项）；
 * - `write`：没写但有告警 ⇒ 自动写入这些条目。
 */
export type DeliveryGapPlan =
  | { readonly kind: 'already-filled'; readonly openIssues: string }
  | { readonly kind: 'nothing-to-record' }
  | { readonly kind: 'write'; readonly issues: readonly string[] }

export function planDeliveryGaps(openIssues: string | null, warnings: readonly string[]): DeliveryGapPlan {
  // 占位行（`（无记录）`）是最常见的「看起来有内容、实际是空」的形态：`readDeliveryOpenIssues`
  // 已经归一过一次，但调用方也可能直接喂卡里的历史值，这里按同一判定点再归一。
  const filled = stripProgressPlaceholder(openIssues?.trim(), NO_OPEN_ISSUES_PLACEHOLDER)?.trim() ?? ''
  if (filled !== '') return { kind: 'already-filled', openIssues: filled }
  const issues = [...new Set(warnings.map(issueKeyOf).filter((item) => item !== ''))]
  if (issues.length === 0) return { kind: 'nothing-to-record' }
  return { kind: 'write', issues }
}

function clockText(at: number): string {
  const d = new Date(at)
  const pad = (n: number): string => String(n).padStart(2, '0')
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

/** 版本一行：`v3 · 14:21 · draft · 45.00s · 78 轨`。 */
function versionLine(v: AnchorVersion): string {
  const size = v.width === undefined || v.height === undefined ? '' : ` · ${String(v.width)}×${String(v.height)}`
  return `- v${String(v.version)} · ${clockText(v.at)} · ${v.quality} · ${v.durationSec.toFixed(2)}s${size} · ${String(v.trackCount)} 轨`
}

/** 渲染 PROGRESS.md（纯函数，便于单测）。 */
export function renderProgressMarkdown(state: AnchorState, now: number): string {
  const best = state.versions.at(-1)
  const title = state.title ?? '（未命名）'
  const lines: string[] = [
    `# 进度锚 · ${title}`,
    `更新：${new Date(now).toLocaleString('zh-CN', { hour12: false })}`,
    '',
    '## 当前最佳成片',
  ]
  if (best === undefined) {
    lines.push('- **尚无成片**：还没渲过一版（probe / spotFrames 不算成片，不会写进这里）')
  } else {
    lines.push(versionLine(best))
    lines.push(`- manifest 快照：${BUILD_DIR}/${VERSIONS_DIR}/v${String(best.version)}.json`)
    if (best.sampledFrames.length > 0) {
      lines.push(`- 本版抽帧：${best.sampledFrames.map(String).join(', ')}`)
    }
    lines.push('- **要接着改，先读上面这个快照，不要重推整片**')
  }
  lines.push('', '## 版本时间线（最近 6 版）')
  if (state.versions.length === 0) {
    lines.push('- 空')
  } else {
    for (const v of state.versions.slice(-6)) lines.push(versionLine(v))
  }
  lines.push('', '## 下一步唯一动作')
  lines.push(state.nextAction ?? `- ${NO_NEXT_ACTION_PLACEHOLDER}`)
  lines.push('', '## 已知未决')
  lines.push(state.openIssues ?? `- ${NO_OPEN_ISSUES_PLACEHOLDER}`)
  return `${lines.join('\n')}\n`
}

/**
 * 落一版锚点：写 `versions/vN.json` + 重写 `PROGRESS.md`。
 *
 * 调用方只在「真成片」时调用（非 probe、非 spot）。返回值里的 `summary` 直接进
 * 工具返回文本 —— 让模型每渲一次就看见「现在最好的是第几版」，这是压缩后不用
 * 重新推演的最小提示。
 */
export function writeRenderAnchor(input: AnchorWriteInput): AnchorWriteResult {
  const now = input.now ?? Date.now()
  const buildDir = join(input.projectDir, BUILD_DIR)
  const versionsDir = join(buildDir, VERSIONS_DIR)
  mkdirSync(versionsDir, { recursive: true })
  const version = nextAnchorVersion(versionsDir)
  const record: AnchorVersion = {
    version,
    at: now,
    quality: input.quality,
    durationSec: Number.isFinite(input.durationSec) ? Math.max(0, input.durationSec) : 0,
    ...(input.width === undefined ? {} : { width: input.width }),
    ...(input.height === undefined ? {} : { height: input.height }),
    trackCount: input.trackCount,
    segments: segmentsOf(input.manifest),
    sampledFrames: (input.sampledFrames ?? []).filter((n) => Number.isFinite(n)),
  }
  const statePath = join(buildDir, STATE_FILE)
  const previous = readAnchorState(input.projectDir)
  const progressPath = join(buildDir, PROGRESS_FILE)
  // S1：previous 里历史写入的占位符先归一（否则老项目假绿洗不掉——见
  // stripProgressPlaceholder 的 JSDoc），PROGRESS 里模型新写的段落覆盖之。
  let nextAction = stripProgressPlaceholder(previous.nextAction, NO_NEXT_ACTION_PLACEHOLDER)
  let openIssues = stripProgressPlaceholder(previous.openIssues, NO_OPEN_ISSUES_PLACEHOLDER)
  if (existsSync(progressPath)) {
    const kept = readProgressSections(readFileSync(progressPath, 'utf8'))
    if (kept.nextAction !== undefined) nextAction = kept.nextAction
    if (kept.openIssues !== undefined) openIssues = kept.openIssues
  }
  const state: AnchorState = {
    ...(input.title === undefined ? (previous.title === undefined ? {} : { title: previous.title }) : { title: input.title }),
    versions: [...previous.versions.filter((v) => v.version !== version), record].sort((a, b) => a.version - b.version),
    ...(nextAction === undefined ? {} : { nextAction }),
    ...(openIssues === undefined ? {} : { openIssues }),
  }
  writeFileSync(join(versionsDir, `v${String(version)}.json`), JSON.stringify(input.manifest, null, 2), 'utf8')
  writeFileSync(statePath, `${JSON.stringify(state, null, 2)}\n`, 'utf8')
  writeFileSync(progressPath, renderProgressMarkdown(state, now), 'utf8')
  return {
    version,
    progressPath,
    statePath,
    trackCount: record.trackCount,
    summary: `锚点 v${String(version)} · ${record.durationSec.toFixed(2)}s · ${String(record.trackCount)} 轨 · ${BUILD_DIR}/${PROGRESS_FILE}`,
  }
}

/** 时钟输入：全部来自 registry（landedAt / firstDraftAt）与锚点状态。 */
export interface MilestoneClockInput {
  landedAt?: number
  firstDraftAt?: number
  now: number
  best?: AnchorVersion
}

/**
 * 里程碑时钟一行（每次 canvas 工具返回都追加）。
 *
 * 为什么要「每次工具返回都出现」：真机事故里模型 205 步全在读源码，一次渲染都没
 * 发起 —— 只挂在渲染返回上的提示，正好在**最需要它的时刻**看不见。挂在所有工具
 * 上，它才是持续可见的进度条。
 *
 * 老项目没有 `landedAt`（该字段是本批新增）时返回空串：不给存量项目凭空造红字。
 */
export function formatMilestoneClock(input: MilestoneClockInput): string {
  if (input.landedAt === undefined || !Number.isFinite(input.landedAt) || input.landedAt <= 0) return ''
  const elapsedMin = Math.max(0, Math.floor((input.now - input.landedAt) / 60_000))
  const best = input.best
  if (best !== undefined) {
    const firstMin = input.firstDraftAt === undefined || !Number.isFinite(input.firstDraftAt)
      ? null
      : Math.max(0, Math.round((input.firstDraftAt - input.landedAt) / 60_000))
    const firstText = firstMin === null ? '首片时刻未记' : `首片 T+${String(firstMin)}min`
    return `⏱ M1 已达成（${firstText}）· 当前最佳 v${String(best.version)} · ${best.durationSec.toFixed(2)}s · ${String(best.trackCount)} 轨`
  }
  const remaining = M1_DEADLINE_MINUTES - elapsedMin
  if (remaining > 0) {
    return `⏱ M1 剩余 ${String(remaining)}min（T+${String(elapsedMin)}min）· **尚无成片** —— 先出片再优化`
  }
  return `⏱ **已超 M1 硬线**（T+${String(elapsedMin)}min 仍无成片）：停止美化与读源码，立刻 `
    + '`scaffold_manifest` → 写 `build/manifest.json` → `render_composition({quality:"draft"})`'
}

/* ───────────────────────── P1-4 · 段边界 diff ───────────────────────── */

/**
 * 段边界差异（**只报告，不拒收**）。
 *
 * 为什么只报不拒：重排有时是合法的（旁白重新合成、整片节奏推翻重来）。拒收会把
 * 合法返工挡死；报告能让「重排」从静默变成可见 —— 今天的事故里模型改了 8 次帧表
 * 却一次都没说，我们只能靠肉眼比对成片。
 */
export interface SegmentDiff {
  changed: boolean
  baselineCount: number
  currentCount: number
  added: string[]
  removed: string[]
  shifted: Array<{ id: string; from: number; to: number }>
}

/** 按 id 对齐比较（id 是段边界的唯一身份；位置漂移另算）。 */
export function diffSegments(
  baseline: readonly AnchorSegment[],
  current: readonly AnchorSegment[],
): SegmentDiff {
  const before = new Map(baseline.map((seg) => [seg.id, seg.startFrame]))
  const after = new Map(current.map((seg) => [seg.id, seg.startFrame]))
  const added = current.filter((seg) => !before.has(seg.id)).map((seg) => seg.id)
  const removed = baseline.filter((seg) => !after.has(seg.id)).map((seg) => seg.id)
  const shifted: SegmentDiff['shifted'] = []
  for (const [id, from] of before) {
    const to = after.get(id)
    if (to !== undefined && to !== from) shifted.push({ id, from, to })
  }
  return {
    changed: added.length > 0 || removed.length > 0 || shifted.length > 0
      || baseline.length !== current.length,
    baselineCount: baseline.length,
    currentCount: current.length,
    added,
    removed,
    shifted,
  }
}

/** 提示里最多点名几个段：三条足够定位，再多就把一行提示写成一段报告。 */
const MAX_NAMED_SEGMENTS = 3

function nameList(ids: readonly string[], prefix: string): string {
  const head = ids.slice(0, MAX_NAMED_SEGMENTS)
  return `${prefix}${head.join('、')}${ids.length > head.length ? ` 等 ${String(ids.length)} 个` : ''}`
}

/**
 * 基准 v1 的段边界：优先取 `anchor-state.json`（落盘时已算过 `segments`），
 * 老项目没有该字段时退回读 `build/versions/v1.json` 自己切一遍。
 */
function baselineSegments(projectDir: string): AnchorSegment[] | null {
  const fromState = readAnchorState(projectDir).versions.find((v) => v.version === 1)
  if (fromState !== undefined && fromState.segments.length > 0) return fromState.segments
  const file = join(projectDir, BUILD_DIR, VERSIONS_DIR, 'v1.json')
  if (!existsSync(file)) return null
  try {
    return segmentsOf(JSON.parse(readFileSync(file, 'utf8')))
  } catch {
    return null
  }
}

/**
 * 给 `render_composition` 的 warnings 用的那一行；不该说话时返回空串。
 *
 * 三种「不说」：还没有基准（第一次出片不该告警自己）、读不到基准、边界没变。
 */
export function segmentDriftNote(projectDir: string, manifest: unknown): string {
  const baseline = baselineSegments(projectDir)
  if (baseline === null || baseline.length === 0) return ''
  const diff = diffSegments(baseline, segmentsOf(manifest))
  if (!diff.changed) return ''
  const parts = [`${String(diff.baselineCount)} 个轨段 → ${String(diff.currentCount)} 个轨段`]
  if (diff.added.length > 0) parts.push(nameList(diff.added, '新增 '))
  if (diff.removed.length > 0) parts.push(nameList(diff.removed, '删掉 '))
  if (diff.shifted.length > 0) {
    parts.push(diff.shifted
      .slice(0, MAX_NAMED_SEGMENTS)
      .map((seg) => `${seg.id} 起点 ${String(seg.from)} → ${String(seg.to)}`)
      .join('；'))
  }
  // REQ-041 F5：术语去二义。这里的「段」是**轨的时间窗**（字幕卡 / 元素轨切出来的段），
  // 与「分镜段 s1…sN」「段产物 seg-*.mp4」是三个不同的东西 —— 真机回执每轮都被模型
  // 额外解释一次，用户也分不清在说哪个。
  return `manifest **轨段**边界相对 v1 变了（${parts.join('；')}）——「轨段」= 轨道时间窗`
    + `（字幕卡 / 元素轨），不是分镜段、也不是段产物：如果是**重排**，请在汇报里说明改了什么；`
    + '如果不是重排，说明帧表被改坏了 —— 回 `build/versions/v1.json` 对一遍再继续。'
}
