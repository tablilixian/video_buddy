/**
 * Canvas Studio project registry: durable project records under
 * `$DSH_HOME/canvas-studio/` with one on-disk directory per project.
 * The registry file is replaced atomically (`@deepseek-ai/dsh-atomic-write`),
 * so a crash never leaves a half-written registry behind.
 */
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, readdir, rename, rm, stat } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import { sharedWriteQueue } from './keyed-queue.js'
import { quarantineFile } from './file-quarantine.js'
import { dshHomePath } from '@deepseek-ai/dsh-home-paths'
import type { StudioPendingQuestion, StudioProject, StudioProjectGroup, StudioProjectLastRun, StudioProjectPlan, StudioWorkflow } from './contracts/project.js'
import { normalizeLastRun, normalizePlan, normalizeWorkflow, PLAN_ASPECT_RATIOS, type StudioPlanAspectRatio } from './contracts/project.js'
import { AUDIO_NODE_HEIGHT, AUDIO_NODE_WIDTH, CANVAS_DOCUMENT_VERSION, NODE_DEFAULTS } from './contracts/canvas.js'
import type { StudioAsset, StudioCanvasDocument, StudioCanvasNode, StudioCanvasView } from './contracts/canvas.js'
import { normalizeCanvasView } from './canvas-view.js'
import { frameSizeOf, mediaBoxOf } from './canvas-aspect.js'
import { throwError } from './error-system.js'
// CV-502 · T1：读取时按 supersedes 回填丢失的 supersededBy（存量画布自愈）。
import { reconcileSupersedeLinks } from './shot-versions.js'
import './errors/catalog.js'

/** Registry file format version; bump with a migration when the shape changes. */
const REGISTRY_VERSION = 1

/**
 * CV-046：墓碑（已删除项目 id）最多保留的条数。只增不减会让文件无限长大；删除
 * 是低频动作，留 200 条足够覆盖「另一个实例还拿着旧快照」的窗口。
 */
const TOMBSTONE_LIMIT = 200

/** On-disk registry document. */
interface ProjectRegistryDocument {
  version: typeof REGISTRY_VERSION
  projects: StudioProject[]
  /**
   * CV-046：被显式删除过的项目 id。**没有它，「删除」会被另一个实例的内存快照
   * 复活** —— 合流只按 id 求并集，分不清「磁盘上多出来的是别人新建的」还是
   * 「我删过但对方还留着」。
   */
  deleted?: string[]
}

/**
 * CV-091：分组元信息独立文件版本（与 projects.json 解耦，不 bump REGISTRY_VERSION；
 * 缺失/损坏按空数组降级，零迁移风险）。
 */
const GROUPS_VERSION = 1

/** On-disk groups document (independent of projects.json). */
interface ProjectGroupDocument {
  version: typeof GROUPS_VERSION
  groups: StudioProjectGroup[]
}

/** Maximum project name length (characters). */
const MAX_NAME_LENGTH = 80

/** macOS/Windows 均不允许的路径保留字符（Windows 保留集是超集；/ \ 已被
 * validateProjectName 拒绝，这里兜底其它保留字符）。 */
const INVALID_DIR_CHARS = /[<>:"/\\|?*\u0000-\u001f\u007f]/g
/** Windows 保留设备名（不区分大小写，含扩展名形式 CON.txt 等）。 */
const WINDOWS_RESERVED_NAME = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i
/** 目录名最大 UTF-8 字节数（macOS 单目录项 255 字节；留出唯一化后缀空间）。 */
const MAX_DIR_BYTES = 200

/**
 * 把项目显示名转换为安全的磁盘目录名（2026-08-31：项目落盘目录从 UUID 改为用户名）。
 * - 非法/保留字符替换为 `-`；去首尾点与空白（macOS 首点 = 隐藏文件、尾点 Windows 非法）；
 * - Windows 保留设备名加 `project-` 前缀；空结果回退 `project`；
 * - 按 UTF-8 字节截断（中文 3 字节/字），避免 macOS 255 字节上限。
 * 幂等、纯函数。同名项目已被 `create` 拒绝；sanitize 碰撞（如 "a/b" 与 "a?b"）由
 * `uniqueDirName` 追加后缀兜底。
 */
export function sanitizeProjectDirName(name: string): string {
  let result = name.trim()
    .replace(INVALID_DIR_CHARS, '-')
    .replace(/^[-.]+/u, '')
    .replace(/[-.\s]+$/u, '')
  if (WINDOWS_RESERVED_NAME.test(result)) result = `project-${result}`
  if (result.length === 0) return 'project'
  while (Buffer.byteLength(result, 'utf8') > MAX_DIR_BYTES && result.length > 0) {
    result = result.slice(0, -1)
  }
  return result.length === 0 ? 'project' : result
}

/**
 * Reject names that cannot round-trip through the registry or the filesystem.
 * @param name - trimmed candidate project name.
 * @throws when the name is empty, too long, or carries control/path characters.
 */
export function validateProjectName(name: string): void {
  if (name.length === 0 || name.length > MAX_NAME_LENGTH) {
    throwError('CS-USER-ERR', { message: '项目名不能为空且不能超过 80 个字符' })
  }
  if (/[\u0000-\u001f\u007f/\\]/u.test(name)) {
    throwError('CS-USER-ERR', { message: '项目名不能包含控制字符或路径分隔符' })
  }
}

/**
 * REQ-005 v1.3（变体 A）：首页 draft 目录前缀。draft 目录是首页对话的临时落点
 * （宿主 workspace / 会话绑在它上面），用户发送创意的瞬间被 `createClaimingDir`
 * 认领为项目目录。按月滚动避免单一目录无限累积认领失败后的残留。
 */
export const DRAFT_DIR_PREFIX = '.draft-'

/** REQ-005 v1.3（变体 A）：当月 draft 目录名（`.draft-202609` 形态）。 */
export function draftDirName(date = new Date()): string {
  return `${DRAFT_DIR_PREFIX}${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, '0')}`
}

/**
 * E-3 铸名（`.draft-<yyyyMM>-<ddHHmmss>`，2026-10-03 起）的完整形态。清扫用
 * 它解析目录创建时刻（2026-10 收窄清扫窗口）；`-N` 顺延名 / UUID 兜底名 /
 * 老当月格式名都解析失败 → 调用方退 `stat.mtime`。
 */
const DRAFT_DATED_NAME = /^\.draft-(\d{4})(\d{2})-(\d{2})(\d{2})(\d{2})(\d{2})$/

/**
 * 清扫豁免窗口：目录龄小于 1 天的空未认领 draft 一律保留。
 *
 * CV-291（2026-10-09）：7 天 → 1 天（用户拍板「启动时把一天前的空目录清掉」）。
 * 收紧的前提是 ensureDraftDir 的**复用优先**——每次启动先采纳遗留空落点而不是
 * 铸新名，稳态只堆 1 个；本窗口只兜「采纳不到 + 没来得及清扫」的残余。CV-260 的
 * 事故面（删掉本运行刚绑的落点）由 `activeDraft` 实例豁免兜底，与窗口长短无关。
 */
const DRAFT_SWEEP_GRACE_MS = 24 * 60 * 60_000

/**
 * draft 目录的年龄（ms）：铸名可解析 → 按**名内时刻**（mtime 会被认领/补建等
 * 操作刷新，名内时刻才是创建锚点）；解析失败（老格式名/顺延名）或 stat 失败 →
 * 退 mtime，再失败按 0（视作新鲜，保守保留，下次清扫再判）。
 */
async function draftDirAgeMs(dir: string, name: string, now: number): Promise<number> {
  const match = DRAFT_DATED_NAME.exec(name)
  if (match !== null) {
    const [, y, mo, d, h, mi, s] = match as unknown as [string, string, string, string, string, string, string]
    const minted = new Date(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s)).getTime()
    if (Number.isFinite(minted)) return Math.max(0, now - minted)
  }
  const stats = await stat(dir).catch(() => null)
  return stats === null ? 0 : Math.max(0, now - stats.mtimeMs)
}

/** ISO 8601 timestamp for registry records. */
function nowIso(): string {
  return new Date().toISOString()
}

/**
 * CV-291 复用优先：找一个可直接采纳的遗留 draft 落点，返回绝对路径；没有候选返回 null。
 *
 * 候选四闸（缺一不可）：
 * 1. `.draft-` 前缀（排除正常项目目录）；
 * 2. **未认领**（不在 registry —— 已认领目录有会话/项目语义，绝不挪用）；
 * 3. **目录全空**（上次运行只落了点、从没发过话 —— 发过话的要么已认领、要么
 *    非空被本闸挡住；空目录绑的必然是 blank/死会话，workspace.create 按路径幂等
 *    复用、startSession 复用 blank 会话，不会带出旧对话）；
 * 4. **龄 < 清扫窗口**（与 sweepUnclaimedDraftDirs 同一判据：过期候选启动时就会被
 *    清扫回收，采纳它会撞进「清扫与落点绑定并发删目录」的竞态窗，宁可铸新名）。
 *
 * 多个候选取 mtime 最新的（跨运行场景下 = 上一次运行的落点）。
 */
async function findReusableDraftDir(projectsDir: string, claimed: Set<string>): Promise<string | null> {
  const entries = await readdir(projectsDir, { withFileTypes: true }).catch(() => null)
  if (entries === null) return null
  const now = Date.now()
  const candidates: { dir: string; mtimeMs: number }[] = []
  for (const entry of entries) {
    if (!entry.isDirectory() || !entry.name.startsWith(DRAFT_DIR_PREFIX)) continue
    const dir = join(projectsDir, entry.name)
    if (claimed.has(resolve(dir))) continue
    const inner = await readdir(dir).catch(() => null)
    if (inner === null || inner.length > 0) continue
    if (await draftDirAgeMs(dir, entry.name, now) >= DRAFT_SWEEP_GRACE_MS) continue
    const stats = await stat(dir).catch(() => null)
    candidates.push({ dir, mtimeMs: stats === null ? 0 : stats.mtimeMs })
  }
  if (candidates.length === 0) return null
  candidates.sort((left, right) => right.mtimeMs - left.mtimeMs)
  const [best] = candidates
  return best === undefined ? null : best.dir
}

/**
 * The project registry owner. Lazily loads the registry document once per
 * process and keeps an in-memory copy so list/create never re-reads the
 * registry for every request.
 */
export class ProjectRegistry {
  private readonly rootProvider: () => string
  /** Cache is keyed by the root it was loaded from so a settings change
   *  to 「资产库位置」 invalidates the in-memory list automatically. */
  private cached: { root: string; projects: StudioProject[] } | null = null
  /**
   * E-3（2026-10-03）：本次运行已铸造的 draft 落点（实例内幂等复用，见 ensureDraftDir）。
   *
   * **必须连铸造时的 root 一起记**：root 是 live provider（设置页「资产库位置」可热切换），
   * 只记目录会让切根后仍返回旧根路径 —— 首页落点每次"重建"都重建回旧根，认领被
   * `createClaimingDir` 的归属校验拒掉，用户表现为「点发送没反应」，且不重启不会恢复。
   * 与 `cached: {root, projects}` 同一条纪律：**凡是缓存路径的字段，一律按 root 键控**。
   */
  private activeDraft: { root: string; dir: string } | undefined
  /**
   * CV-292：本运行已执行过启动清扫的根（按 root 键控，每根至多一次）。
   *
   * 为什么清扫不能只在 `registerStudioRoutes` 时跑一次：那次调用发生在插件 attach
   * 早期，此时设置还没 hydration —— `source()` 仍是 composition base（`assetDir: ''`），
   * `assetsRoot()` 落到默认根 `dshHomePath('canvas-studio')`。自定义了「资产库位置」
   * 的用户，启动清扫于是扫了个不存在的默认根、静默返回 0，真实根的空目录永远清不掉
   * （2026-10-09 用户实测反馈：改完 CV-291 后旧目录一个没少 —— 复用与清扫都对，
   * 唯独清扫的触发时机早于配置生效）。首页落点（`ensureDraftDir`）必然发生在客户端
   * 加载之后 = 配置已生效，落点前补扫一次即补上这个窗口。与 `activeDraft` 同纪律：
   * 按 root 键控，切根后下次落点自动补扫新根。
   */
  private readonly sweptRoots = new Map<string, Promise<number>>()

  /**
   * @param root - registry root directory; accepts a static string or a
   *   provider so the root can be re-read at every operation (used by the
   *   storage → 「资产库位置」 setting, which is sourced live from
   *   `CanvasStudioConfig.assetDir`). When the root changes mid-process,
   *   subsequent reads / writes target the new location; cached records
   *   and existing files at the old root are intentionally left in place
   *   (no migration — see plan.md §1.7 「资产库位置」接入说明).
   */
  constructor(root: string | (() => string) = dshHomePath('canvas-studio')) {
    this.rootProvider = typeof root === 'function' ? root : () => root
  }

  /** Resolved registry root (current value of the provider, if any). */
  private get root(): string {
    return this.rootProvider()
  }

  /** 公开的 registry 根目录（供 host-tools 等把「本地文件读取」白名单约束在
   * 本项目资产库内——CR-011 纵深防御）。只读快照，不做目录存在性校验。 */
  get registryRoot(): string {
    return this.root
  }

  /** 公开的 registry 文件绝对路径（projects.json；workflow-mode-prompt 注入用）。 */
  get registryFile(): string {
    return join(this.root, 'projects.json')
  }

  /** 公开的 projects 目录（storage-info 只读诊断面用，与 registryRoot 同一纪律）。 */
  get projectsRoot(): string {
    return this.projectsDir
  }

  /** Resolved projects directory under the current root. */
  private get projectsDir(): string {
    return join(this.root, 'projects')
  }

  /** Resolved registry file under the current root. */
  private get file(): string {
    return join(this.root, 'projects.json')
  }

  /** CV-091：分组元信息文件（独立于 projects.json，缺失即空分组）。 */
  private get groupsFile(): string {
    return join(this.root, 'groups.json')
  }

  /**
   * 解析项目的磁盘目录：优先取 registry 记录里的 `dir` 字段（新建项目 = 用户名的
   * sanitize 目录；历史项目 = 旧 UUID 目录，随记录保留）；未命中回退 `projects/<id>`
   * （缓存未加载的极端时序，行为与旧版一致，仅作安全网）。
   * CR-003：回退路径先 resolve 再校验落在 projects 目录内——projectId 由路由传入
   * （canvas POST / assets / active-skills），可为 `../x` 等穿越片段；不校验的话
   * `writeFileAtomic` 会按需建父目录，把 canvas.json / skills.json 写到 projects 之外。
   */
  dirOf(projectId: string): string {
    const record = this.cached?.projects.find((entry) => entry.id === projectId)
    if (record?.dir !== undefined && typeof record.dir === 'string' && record.dir.length > 0) {
      return record.dir
    }
    const fallback = resolve(join(this.projectsDir, projectId))
    const root = resolve(this.projectsDir) + sep
    if (fallback !== root.slice(0, -1) && !fallback.startsWith(root)) {
      throwError('CS-DEV-ERR', { detail: `非法项目目录引用: ${projectId}` })
    }
    return fallback
  }

  /** The absolute path of one project's directory. */
  projectDir(projectId: string): string {
    return this.dirOf(projectId)
  }

  /** The absolute path of one project's asset directory. */
  assetsDir(projectId: string): string {
    return join(this.dirOf(projectId), 'assets')
  }

  /**
   * 网页作品目录：`<project>/websites/<webId>/index.html`。
   *
   * 与 `assets/` 并列而不是塞进去：assets 路由只按「/<projectId>/<file>」两层
   * 路径 + 媒体 Content-Type 下发（装不下 html/js/子路径），网页需要自己的
   * 静态路由与作品 CSP（见 routes.ts 的 `/canvas-studio/websites/`）。
   */
  websitesDir(projectId: string): string {
    return join(this.dirOf(projectId), 'websites')
  }

  /** The absolute path of one project's canvas document. */
  canvasFile(projectId: string): string {
    return join(this.dirOf(projectId), 'canvas.json')
  }

  /**
   * REQ-022：The absolute path of one project's storyboard document.
   *
   * 与 `canvas.json` **同级**（同一项目目录），刻意不建子目录、不进 `assets/`：
   * 磁盘实测同层已并存 `canvas.json` + `jobs.json`，storyboard 是同一类「项目级
   * 单文件事实源」。落盘与串行队列在 `storyboard-store.ts`，本方法只回答「在哪」。
   */
  storyboardFile(projectId: string): string {
    return join(this.dirOf(projectId), 'storyboard.json')
  }

  /** The absolute path of one project's active-skill roster (CV-066). */
  activeSkillsFile(projectId: string): string {
    return join(this.dirOf(projectId), 'skills.json')
  }

  /**
   * 目标目录名与现有项目 dir 冲突（sanitize 碰撞）时追加 -2/-3…；999 个仍冲突
   * （理论不可达）则以短 id 兜底，保证目录唯一且可读。
   */
  private uniqueDirName(desired: string, projects: readonly StudioProject[]): string {
    const used = new Set(projects.map((entry) => entry.dir))
    const base = sanitizeProjectDirName(desired)
    if (!used.has(join(this.projectsDir, base))) return base
    for (let index = 2; index < 1000; index += 1) {
      const candidate = `${base}-${index}`
      if (!used.has(join(this.projectsDir, candidate))) return candidate
    }
    return `${base}-${randomUUID().slice(0, 8)}`
  }

  /**
   * Read a project's canvas document (nodes + persisted viewport). Returns an
   * empty node list and no view when the document is missing or corrupt.
   *
   * AR-02：损坏（不合法 JSON）**不再静默** —— 先留证成 `<canvas>.corrupt` 再按空画布
   * 继续（详见 {@link loadCanvas}）。原实现直接返回空文档，于是下一次保存会把空档写回，
   * 磁盘上的原内容**永久消失**。
   *
   * @param projectId - target project id.
   */
  async readCanvas(projectId: string): Promise<StudioCanvasDocument> {
    return (await this.loadCanvas(projectId)).document
  }

  /**
   * AR-02：画布读取的**四态**实现 —— 「没有」「好」「坏了但已留证」「坏了且留证失败」
   * 的对策完全不同，不能混成一件事（storyboard 的 `StoryboardLoad` 同款思路）。
   *
   * - `missing`：还没写过（正常）
   * - `ok`：解析成功
   * - `corrupt-purged`：读不懂，**原文件已改名成 `<canvas>.corrupt`** ⇒ 磁盘该位置已空，
   *   后续写入安全（这正是「按空画布继续」的许可）
   * - `corrupt-blocked`：读不懂且**留证失败**（权限/占用…）⇒ 原文件仍在原地，
   *   **任何写入都必须拒绝**，否则就是把唯一一份数据盖掉
   *
   * 为什么画布是「留证后继续」而不是像故事板那样「留证后一律拒绝」：见
   * `file-quarantine.ts` 头注（画布每次手势都自动保存，一律拒绝会让画布永久不可用，
   * 且画布没有等价的「重写一份」工具）。
   */
  private async loadCanvas(projectId: string): Promise<CanvasLoad> {
    const empty: StudioCanvasDocument = { version: CANVAS_DOCUMENT_VERSION, nodes: [] }
    const file = this.canvasFile(projectId)
    let text: string
    try {
      text = await readFile(file, 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { status: 'missing', document: empty }
      throw error
    }
    try {
      const raw = JSON.parse(text) as unknown
      const normalized = normalizeCanvasDocument(raw)
      // AR-11：把「静默丢弃」变成「丢弃一次就有一条日志」（有界去重，不刷屏）。
      warnOnDroppedCanvasContent(projectId, canvasDropStats(raw, normalized))
      // CV-502 · T1：反向链接是真相 —— 回填被并发保存冲掉的正向链接。
      const healed = reconcileSupersedeLinks(normalized.nodes)
      return { status: 'ok', document: healed === normalized.nodes ? normalized : { ...normalized, nodes: healed } }
    } catch (cause) {
      return await this.quarantineCorruptCanvas(projectId, file, empty, cause)
    }
  }

  /** AR-02：损坏画布留证。留证成功 ⇒ 允许继续（按空画布）；失败 ⇒ 标记为必须拒绝写入。 */
  private async quarantineCorruptCanvas(
    projectId: string,
    file: string,
    empty: StudioCanvasDocument,
    cause: unknown,
  ): Promise<CanvasLoad> {
    const detail = cause instanceof Error ? cause.message : String(cause)
    try {
      const backup = await quarantineFile(file)
      console.warn(
        `[canvas-studio] 画布文档损坏（不合法 JSON），已留证为 ${backup}，本次按空画布继续：项目 ${projectId}。`
        + `原始解析错误：${detail}`,
      )
      return { status: 'corrupt-purged', document: empty, backup }
    } catch (error) {
      // 竞态：并发的另一次读已经把它迁走了 —— 路径已空，写入是安全的。
      if (!existsSync(file)) {
        return { status: 'corrupt-purged', document: empty, backup: null }
      }
      const reason = error instanceof Error ? error.message : String(error)
      console.warn(
        `[canvas-studio] 画布文档损坏且留证失败（${reason}）：项目 ${projectId}。`
        + '为免覆盖唯一一份数据，对该画布的写入已被拒绝；请手工检查并移走该文件后重试。',
      )
      return { status: 'corrupt-blocked', document: empty, reason }
    }
  }

  /**
   * 原子写一份 canvas 文档（追加/合并路径共用；host 与 client 都经此落盘）。
   * @param projectId - target project id.
   * @param document - 完整文档（version + nodes [+ view]）。
   */
  private async writeCanvasDocument(projectId: string, document: StudioCanvasDocument): Promise<void> {
    await writeFileAtomic(this.canvasFile(projectId), `${JSON.stringify(document, null, 2)}\n`, {
      mode: 0o600,
      dirMode: 0o700,
    })
  }

  /**
   * Persist a project's canvas nodes (and viewport when provided) atomically
   * (a crash never leaves a half-written canvas document behind).
   *
   * **AR-01：本方法是 `canvas.json` 唯一的「公开写口」，已入队** —— 同文件串行，
   * 消除「两个写者各读同一快照、后者覆盖前者」的丢节点问题（修复前并发 20 次
   * 只剩 1 条，见 `scripts/canvas-write-race-repro.mjs`）。队列 key = 画布文件路径，
   * 故**不同项目天然并行**。
   *
   * ⚠️ 队列任务体内**不得**再入队同一个 key（= 等自己 = 死锁）。因此内部实现是
   * 未入队的 {@link writeCanvasLocked}，类内互相调用一律走那一个。
   *
   * @param projectId - target project id.
   * @param nodes - the full node list for the project.
   * @param view - the client viewport/panel state; omitted by Host-authored
   *   writes, which preserve the previously saved view untouched.
   * @param options - CV-242：`author: 'client'` 启用 filename 字段保护（仅画布
   *   保存路由传）；`removedIds` 为客户端显式删除的节点 id（preserved 排除，防复活）。
   */
  async writeCanvas(
    projectId: string,
    nodes: readonly StudioCanvasNode[],
    view?: StudioCanvasView,
    assets?: StudioAsset[],
    options: { author?: 'host' | 'client'; removedIds?: readonly string[] } = {},
  ): Promise<void> {
    return sharedWriteQueue.run(
      this.canvasFile(projectId),
      () => this.writeCanvasLocked(projectId, nodes, view, assets, options),
    )
  }

  /** 真实写盘实现（**未入队**；只有公开写口可以调它，见 {@link writeCanvas}）。 */
  private async writeCanvasLocked(
    projectId: string,
    nodes: readonly StudioCanvasNode[],
    view?: StudioCanvasView,
    assets?: StudioAsset[],
    options: { author?: 'host' | 'client'; removedIds?: readonly string[] } = {},
  ): Promise<void> {
    // Merge-protect: a client save replaces the whole document, but generated
    // media nodes written by the Host during `generateAsset` may not be present
    // in the client's in-memory list yet (a generation just completed). Keep any
    // Host-authored node whose id the client did not include, so a drag-save
    // cannot clobber a freshly generated asset.
    //
    // CV-242：该保护必须区分写者——
    //   • `removedIds`：客户端**显式删除**的节点 id。此前 preserved 分不清「客户端
    //     还不知道」与「客户端已删除」，删除的节点会在磁盘上复活（2026-08-25 的
    //     「删除复活」修复只治理了客户端侧读写竞态，磁盘复活仍在）。
    //   • `author: 'client'`：画布保存路由独有标记。仅对客户端保存启用 filename
    //     字段保护——客户端内存副本感知不到 Host 的中途回写（惰性 promote / heal），
    //     视频异步窗口内一拖画布就会把回写冲掉；而 filename 是 Host 专属字段
    //    （客户端只转达服务端签发的值，从不编辑），同 id 节点以服务端为准。
    //     Host 自身走读-改-写（incoming 已是最新值），跳过保护以免 heal 换名被弹回。
    const incomingIds = new Set(nodes.map((node) => node.id))
    // AR-02：走四态读取 —— 损坏时**已留证**（按空画布继续）；留证失败则拒绝写入，
    // 否则这次保存会把磁盘上唯一一份（读不懂的）数据永久盖掉。
    const load = await this.loadCanvas(projectId)
    if (load.status === 'corrupt-blocked') {
      // AR-02 Step 2：正式**用户可见**错误码（含受众 / 可恢复性 / 文案）。
      // 这条路是唯一「读不懂 + 迁不走 + 继续写就会覆盖唯一一份数据」的组合，必须说出来；
      // 不给 uiKind = 回落 retryable，因为**移走那个文件后重试确实会成功**。
      throwError('CS-PROJ-002', {
        reason: load.reason,
        projectId,
        file: this.canvasFile(projectId),
      })
    }
    const existing = load.document
    const removedIds = new Set(options.removedIds ?? [])
    const preserved = existing.nodes
      .filter((node) => !incomingIds.has(node.id) && !removedIds.has(node.id))
    const existingById = new Map(existing.nodes.map((node) => [node.id, node]))
    const incomingById = new Map(nodes.map((node) => [node.id, node]))
    /**
     * CV-502 · T1：盘上是否有「活动的新版」在 `supersedes` 里指向 `id`。
     *
     * 版本链字段（`shotVersion` / `supersedes` / `supersededBy`）由 Host 在渲染
     * 落卡后写入，客户端只读。真机 2026-12-06 日晷会话里，客户端陈旧内存副本
     * 保存时把刚写上的 `supersededBy` 冲掉，同一镜留下两份 active。判断「新版
     * 是否仍活动」时以**本次保存**为准：用户恢复旧版会把接管者一起标记
     * `retired: true` 提交，此时不应再把旧版按 `supersededBy` 弹回去。
     */
    const activeSupersederOf = (id: string): string | undefined => {
      for (const candidate of existing.nodes) {
        if (candidate.id === id || !(candidate.supersedes ?? []).includes(id)) continue
        const current = incomingById.get(candidate.id) ?? candidate
        if (current.retired !== true && current.supersededBy === undefined) return current.id
      }
      return undefined
    }
    const protectedNodes = options.author !== 'client'
      ? nodes
      : nodes.map((node) => {
          const prior = existingById.get(node.id)
          if (prior === undefined) return node
          // CV-242 起：`filename` 是 Host 专属字段（客户端只转达服务端签发的值，从不编辑）。
          // REQ-022 起 `sbRef` 同款 —— 它是 seed / 结构修订写的语义 ID 回指针，客户端内存
          // 副本感知不到，用户一拖画布就会把它冲掉，回写通道随之静默断链。
          const keepFilename = prior.filename !== undefined && prior.filename !== node.filename
          const keepSbRef = prior.sbRef !== undefined && prior.sbRef !== node.sbRef
          // R11-B3：`segmentRef` 同款 —— 客户端不认识 spec 段表，拖一下画布就会冲掉
          // 「这张卡是哪一段」的唯一线索，段级 patch 随即退化成「整份 spec 重写」。
          const keepSegmentRef = prior.segmentRef !== undefined && prior.segmentRef !== node.segmentRef
          // CV-510：`segmentIndex` 同款 —— 一镜多段的段序是生成侧写的，客户端画布没有
          // 这个控件；不捞回来则用户拖一下画布段序就没了，两段视频退回单段判重。
          const keepSegmentIndex = prior.segmentIndex !== undefined && node.segmentIndex === undefined
          // P1（2026-12-24）：`videoRoute` 同款 —— 代码视频产线标记由 Host 写，客户端不认识
          // 它，拖一下画布就会把「这是代码成片 / 代码片段」的唯一线索冲掉（同 sbRef）。
          const keepVideoRoute = prior.videoRoute !== undefined && node.videoRoute === undefined
          // 2026-11-24：`generationId` 同款 —— 客户端根本不认识它（渲染层没有这个字段的
          // 读写路径），拖一下画布就会把「这个节点花了多少积分」的唯一索引键冲掉，
          // 表现为「生成完有消耗，拖一下画布消耗就没了」。
          const keepGenerationId = prior.generationId !== undefined && prior.generationId !== node.generationId
          // CV-502 · T1：版本链的 Host 专属字段（见 `activeSupersederOf` 注释）。
          // `supersededBy` 例外：恢复旧版会显式清空，仅在盘上确有活动新版时保留。
          const keepShotVersion = prior.shotVersion !== undefined && node.shotVersion === undefined
          const keepSupersedes = prior.supersedes !== undefined && node.supersedes === undefined
          const keepSupersededBy = prior.supersededBy !== undefined && node.supersededBy === undefined
            && activeSupersederOf(node.id) !== undefined
          if (!keepFilename && !keepSbRef && !keepSegmentRef && !keepSegmentIndex && !keepGenerationId
            && !keepVideoRoute && !keepShotVersion && !keepSupersedes && !keepSupersededBy) return node
          return {
            ...node,
            ...(keepFilename ? { filename: prior.filename } : {}),
            ...(keepSbRef ? { sbRef: prior.sbRef } : {}),
            ...(keepSegmentRef ? { segmentRef: prior.segmentRef } : {}),
            ...(keepSegmentIndex ? { segmentIndex: prior.segmentIndex } : {}),
            ...(keepVideoRoute ? { videoRoute: prior.videoRoute } : {}),
            ...(keepGenerationId ? { generationId: prior.generationId } : {}),
            ...(keepShotVersion ? { shotVersion: prior.shotVersion } : {}),
            ...(keepSupersedes ? { supersedes: prior.supersedes } : {}),
            ...(keepSupersededBy ? { supersededBy: prior.supersededBy } : {}),
          }
        })
    // Host writes omit `view`; keep whatever view the last client save left.
    const nextView = view ?? normalizeCanvasView(existing.view)
    // Host writes omit `assets`; keep the last saved asset registry untouched.
    const nextAssets = assets ?? existing.assets
    const document: StudioCanvasDocument = {
      version: CANVAS_DOCUMENT_VERSION,
      nodes: [...protectedNodes, ...preserved],
      ...(nextView !== undefined ? { view: nextView } : {}),
      ...(nextAssets !== undefined ? { assets: nextAssets } : {}),
    }
    await this.writeCanvasDocument(projectId, document)
    // CV-264③：画布落盘 = 「项目被修改」的权威信号，顺手刷 updatedAt（列表按
    // 「最后修改」倒序）。Host 生成结算与客户端保存都走本方法 —— 单点收口。
    // 尽力而为：registry 无记录（draft 目录）或刷写失败都不影响画布保存本身。
    await this.touchUpdatedAt(projectId).catch(() => {})
  }

  /**
   * CV-066：读某项目已装载的 skill 清单（skills.json）。缺失/损坏按空列表
   * 处理 —— 装载状态是展示层的软状态，从不致命。
   * @param projectId - target project id.
   */
  async readActiveSkills(projectId: string): Promise<string[]> {
    let text: string
    try {
      text = await readFile(this.activeSkillsFile(projectId), 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
      throw error
    }
    try {
      const parsed = JSON.parse(text) as unknown
      if (!Array.isArray(parsed)) return []
      return parsed.filter((entry): entry is string => typeof entry === 'string')
    } catch {
      return []
    }
  }

  /**
   * CV-066：持久化某项目已装载的 skill 清单（skills.json，原子写）。
   * @param projectId - target project id.
   * @param skills - the full active-skill roster (deduped by the caller).
   */
  async writeActiveSkills(projectId: string, skills: readonly string[]): Promise<void> {
    const clean = [...new Set(skills.filter((entry): entry is string => typeof entry === 'string'))]
    await writeFileAtomic(this.activeSkillsFile(projectId), `${JSON.stringify(clean, null, 2)}\n`, {
      mode: 0o600,
      dirMode: 0o700,
    })
  }

  /**
   * Append one generated-media node to a project's canvas document. The Host
   * writes this the moment an asset lands on disk, so the canvas reflects a
   * successful generation deterministically (the client reloads the document
   * on `tool/result`), independent of how the conversation event renders the
   * tool result text.
   * @param projectId - target project id.
   * @param node - the node to append (id must be unique within the project).
   */
  /**
   * S3（2026-11-28 第二轮 review，P1-2）：画布节点的**队列原子 mutation**。
   * attach_canvas_asset 的 shotRefs 路径需要「读画布 → 组归并 → 写回」三步整体入队——
   * 首版把 readCanvas 留在队列外、只把 writeCanvas 入队，并发的客户端拖动保存
   * 会被陈旧快照覆盖（C-10「agent 活动期加图，一刷新就没了」同款通道）。
   * 与 appendCanvasNode / upsertAsset 同一 AR-01 模板（sharedWriteQueue 单飞 + writeCanvasLocked）。
   * @param mutate 在队列内对**最新**节点表做纯变换（不许在闭包外再读盘）。
   */
  async mutateCanvasNodes(projectId: string, mutate: (nodes: StudioCanvasNode[]) => StudioCanvasNode[]): Promise<void> {
    return sharedWriteQueue.run(this.canvasFile(projectId), async () => {
      const existing = await this.readCanvas(projectId)
      await this.writeCanvasLocked(projectId, mutate(existing.nodes))
    })
  }

  async appendCanvasNode(projectId: string, node: StudioCanvasNode): Promise<void> {
    // CR-006：只读一次盘，直接构造完整快照——不经 writeCanvas 之外的第二次读。
    // C-10 复核（2026-10-02）：此前末尾直接 writeCanvasDocument 整档写回，读与写
    // 之间客户端保存落盘的话，用户新加的素材会被这份陈旧快照整档写掉（「agent
    // 活动期加图，一刷新就没了」的通道）。改走 writeCanvas 复用 merge-protect：
    // 写盘时 preserved 兜住「磁盘有、快照没有」的并发新增。多出的一次 readCanvas
    // 是 JSON 小文件读，相对生成耗时可忽略——正确性优先于省这一次读。
    //
    // AR-01：本方法是**读-改-写**，必须整体入队（只把末尾那次写入队是不够的：
    // 两个调用会各自读到同一份 existing，后写者覆盖先写者 —— 这正是修复前
    // 「并发 20 次 append 只剩 1 条」的成因）。内部走 writeCanvasLocked 避免自锁。
    return sharedWriteQueue.run(this.canvasFile(projectId), async () => {
      const existing = await this.readCanvas(projectId)
      if (existing.nodes.some((candidate) => candidate.id === node.id)) return
      await this.writeCanvasLocked(projectId, [...existing.nodes, node])
    })
  }

  /**
   * 新增或更新一条一致性资产卡（C1，character_sheet 工具使用）。按 id 合并：
   * 已存在同名 id 则整体替换，否则追加到注册表末尾。
   * @param projectId - target project id.
   * @param asset - the asset card to upsert.
   */
  async upsertAsset(projectId: string, asset: StudioAsset): Promise<void> {
    // AR-01：读-改-写整体入队（否则并发 upsert 会互相覆盖资产索引：
    // 修复前并发 10 次只剩 1 条）。
    return sharedWriteQueue.run(this.canvasFile(projectId), async () => {
      const existing = await this.readCanvas(projectId)
      const current = existing.assets ?? []
      const next = current.some((entry) => entry.id === asset.id)
        ? current.map((entry) => (entry.id === asset.id ? asset : entry))
        : [...current, asset]
      await this.writeCanvasLocked(projectId, existing.nodes, existing.view, next)
    })
  }

  /**
   * 摘除失效的资产卡归属（C2，同名卡覆盖时用）：把 `assetId` 指向该卡、但已不
   * 在新锚点清单里的节点的 `assetId` 清空，避免旧分图继续冒充当前资产的锚点。
   * @param projectId - target project id.
   * @param assetId - the asset card whose anchors were replaced.
   * @param keepNodeIds - node ids that remain anchors of the card.
   */
  async releaseAssetNodes(projectId: string, assetId: string, keepNodeIds: readonly string[]): Promise<void> {
    // AR-01：同 appendCanvasNode —— 读-改-写整体入队。
    return sharedWriteQueue.run(this.canvasFile(projectId), async () => {
      const keep = new Set(keepNodeIds)
      const existing = await this.readCanvas(projectId)
      const nodes = existing.nodes.map((node) => {
        if (node.assetId !== assetId || keep.has(node.id) === true) return node
        const { assetId: _dropped, ...rest } = node
        return rest
      })
      await this.writeCanvasLocked(projectId, nodes, existing.view, existing.assets)
    })
  }

  /**
   * List all registered projects in creation order.
   * @returns the durable project records.
   * @throws when the registry document exists but is unreadable or corrupt.
   */
  async list(): Promise<readonly StudioProject[]> {
    const currentRoot = this.root
    if (this.cached === null || this.cached.root !== currentRoot) {
      this.cached = { root: currentRoot, projects: await this.readRegistry() }
    }
    return this.cached.projects
  }

  /**
   * Create a project: mint its directory (with `assets/`), append the record
   * to the registry, and persist the registry atomically.
   * @param name - display name (trimmed and validated).
   * @param groupId - CV-091：归属分组 id；`null`/省略 = 未分组。
   * @param plan - CV-099：产出规格（画幅 / 目标总时长）；非法值经 `normalizePlan`
   *   降级，整体非法时按「未锁定」处理（不写该字段）。
   * @returns the created project record.
   */
  async create(name: string, groupId?: string | null, plan?: StudioProjectPlan): Promise<StudioProject> {
    const trimmed = name.trim()
    validateProjectName(trimmed)
    const group = groupId ?? null
    if (group !== null) {
      const groups = await this.listGroups()
      if (!groups.some((entry) => entry.id === group)) {
        throwError('CS-USER-ERR', { message: `分组不存在: ${group}` })
      }
    }
    const projects = [...await this.list()]
    if (projects.some((entry) => entry.name.toLowerCase() === trimmed.toLowerCase())) {
      throwError('CS-USER-ERR', { message: `项目名已存在: ${trimmed}` })
    }
    const id = randomUUID()
    // 2026-08-31：目录名 = 用户名的 sanitize 版本（不再是 UUID），便于用户在磁盘
    // 管理项目文件；id 仍是内部稳定引用（registry 记录 / 路由 / 画布均用 id）。
    const dir = join(this.projectsDir, this.uniqueDirName(trimmed, projects))
    // CV-099：预置规格先归一化再落盘（路由/直连调用都可能传脏值，写入前统一收口）。
    const normalizedPlan = normalizePlan(plan)
    const project: StudioProject = {
      id,
      name: trimmed,
      createdAt: nowIso(),
      updatedAt: nowIso(),
      dir,
      // 两阶段：新建项目直接进阶段一（故事板阶段），未落地。
      workflow: { state: 'storyboarding' },
      // CV-091：归属分组（仅当显式指定时落字段；未分组不含 groupId，保持老记录形态）。
      ...(group !== null ? { groupId: group } : {}),
      // CV-099：产出规格（仅当校验后有内容时落字段；未锁定保持老记录形态）。
      ...(normalizedPlan !== undefined ? { plan: normalizedPlan } : {}),
    }
    // CR-007：目录创建放在注册表写入之前（assets 需先存在）；注册表写失败时
    // 回滚已建目录，避免留下空项目孤儿目录。写前对缓存再查一次同名——并发 create
    // 同名时后到者在此被拦（两个都成功会让后写方整表覆盖先写方，项目「丢失」）。
    await mkdir(join(dir, 'assets'), { recursive: true, mode: 0o700 })
    const fresh = this.cached?.projects ?? []
    if (fresh.some((entry) => entry.name.toLowerCase() === trimmed.toLowerCase())) {
      await rm(dir, { recursive: true, force: true }).catch(() => {})
      throwError('CS-USER-ERR', { message: `项目名已存在: ${trimmed}` })
    }
    const next = [...fresh, project]
    try {
      // CV-046：合流写 —— 另一个实例在上次读盘后新建的项目不会被这次 create 抹掉。
      await this.commitRegistry(next, [], fresh)
    } catch (cause) {
      await rm(dir, { recursive: true, force: true }).catch(() => {})
      throw cause
    }
    // `commitRegistry` 已把**合流后**的清单写回缓存（含别的实例新建的项目）。
    return project
  }

  /**
   * REQ-005 v1.3（变体 A）：create 的「认领」变体 —— 把一个**已存在**的 draft
   * 目录登记为项目。目录在用户进首页时已由 `ensureDraftDir` 建好，宿主 workspace /
   * 会话绑在它上面。
   *
   * **CV-294（方案 A）：认领时就地改名** —— draft 铸名（`.draft-*`）点前缀在
   * Finder 默认不可见、目录名无语义，认领成功即把目录 `rename` 成「项目名」
   * （sanitize + 磁盘占用去重）。改名后宿主会话的 cwd 不再 resolve，客户端
   * `claimAndSend` 按 `project.dir` 是否变化重建会话绑定（见 client/index.ts）；
   * 改名**任何失败都回退原路径登记** —— 认领的底线是登记成功，改名只是可读性增强，
   * 且登记失败（双查撞名 / commitRegistry 失败）时必须把目录改名回滚，否则会话
   * cwd 指着一条不存在的路径，首页落点直接断。
   *
   * 与 `create` 的差异：
   * - `dir` 由调用方给定，不整目录 `mkdir`（仅幂等补建 `assets/` 子目录）；目录
   *   **必须已存在**（不存在 = 状态错乱，拒绝登记）；
   * - `dir` 必须落在 projects 目录内 —— 与 `readDocument` 的 CR-008 记录校验同一
   *   口径，否则登记后整个 registry 读取会抛「记录 dir 越界」；
   * - `commitRegistry` 失败**不删目录**（那是 draft 目录，可能还有会话挂在上面；
   *   启动清扫会回收无人认领的空 draft 目录），但改名会回滚（见上）。
   * 重名拒绝与 `create` 完全一致（含写盘前的二次双查，防并发窗口撞名）。
   */
  async createClaimingDir(name: string, dir: string, plan?: StudioProjectPlan): Promise<StudioProject> {
    const trimmed = name.trim()
    validateProjectName(trimmed)
    const resolved = resolve(dir)
    const root = resolve(this.projectsDir)
    if (resolved !== root && !resolved.startsWith(root + sep)) {
      throwError('CS-DEV-ERR', { detail: `非法认领目录（必须在项目目录内）: ${dir}` })
    }
    const projects = [...await this.list()]
    if (projects.some((entry) => entry.name.toLowerCase() === trimmed.toLowerCase())) {
      throwError('CS-USER-ERR', { message: `项目名已存在: ${trimmed}` })
    }
    if (projects.some((entry) => resolve(entry.dir) === resolved)) {
      // 同目录只能认领一次（另一窗口已把它变成项目）。
      throwError('CS-USER-ERR', { message: '该目录已被其它项目占用' })
    }
    const stats = await stat(resolved).catch(() => null)
    if (stats === null || !stats.isDirectory()) {
      throwError('CS-USER-ERR', { message: '认领目录不存在，无法创建项目' })
    }
    // CV-294：就地改名成项目目录名（占用扫描/改名任一失败 → 回退原路径登记）。
    let claimedDir = resolved
    try {
      const target = await this.claimedDirTarget(trimmed, projects)
      if (target !== resolved) {
        await rename(resolved, target)
        claimedDir = target
      }
    } catch {
      // 回退原 draft 路径 —— 会话 cwd / 清扫 / 复用闸都还认它，认领照常成功。
    }
    const id = randomUUID()
    const normalizedPlan = normalizePlan(plan)
    const project: StudioProject = {
      id,
      name: trimmed,
      createdAt: nowIso(),
      updatedAt: nowIso(),
      dir: claimedDir,
      // 与 create 同源：新建项目直接进阶段一（故事板阶段），未落地。
      workflow: { state: 'storyboarding' },
      ...(normalizedPlan !== undefined ? { plan: normalizedPlan } : {}),
    }
    // assets/ 子目录幂等补齐（create 会建；认领路径在此补上，生成产物即刻可落盘）。
    // 在 rename 之后建：登记失败回滚改名时，assets/ 随目录一起回到原路径。
    await mkdir(join(claimedDir, 'assets'), { recursive: true, mode: 0o700 })
    const fresh = this.cached?.projects ?? []
    // 登记失败回滚改名：目录必须留在会话 cwd 认得的原路径上，否则首页落点断链、
    // 半改名目录（有 assets/ 不为空）永远进不了清扫。
    const rollbackRename = async (): Promise<void> => {
      if (claimedDir !== resolved) await rename(claimedDir, resolved).catch(() => { claimedDir = resolved })
    }
    if (fresh.some((entry) => entry.name.toLowerCase() === trimmed.toLowerCase())) {
      await rollbackRename()
      throwError('CS-USER-ERR', { message: `项目名已存在: ${trimmed}` })
    }
    try {
      await this.commitRegistry([...fresh, project], [], fresh)
    } catch (cause) {
      await rollbackRename()
      throw cause
    }
    // 该目录已进 registry = 不再是 draft 落点。不清缓存的话，下一次 ensureDraftDir
    // 会把首页又绑回它（已认领 → 只能靠 `-N` 顺延兜底，白绕一圈）。改名成功时
    // activeDraft 指的还是旧路径，两个都比一次。
    if (this.activeDraft !== undefined) {
      const active = resolve(this.activeDraft.dir)
      if (active === resolved || active === claimedDir) this.activeDraft = undefined
    }
    return project
  }

  /**
   * CV-294：认领改名的目标绝对路径 —— `sanitizeProjectDirName(name)` + 磁盘占用
   * 去重（`-2/-3…`，与 `uniqueDirName` 同款）。占用集比 `uniqueDirName` 更宽：
   * 含 projects/ 下**所有**现存目录（不只 registry 在册的），且按**大小写不敏感**
   * 比对 —— APFS 默认大小写不敏感，`Foo`/`foo` 是同一个目录，rename 打到已存在
   * 目录上会失败（非空）或**吞掉对方**（空目录）。
   */
  private async claimedDirTarget(name: string, projects: readonly StudioProject[]): Promise<string> {
    const used = new Set(projects.map((entry) => resolve(entry.dir).toLowerCase()))
    const entries = await readdir(this.projectsDir, { withFileTypes: true }).catch(() => [])
    for (const entry of entries) {
      if (entry.isDirectory()) used.add(join(this.projectsDir, entry.name).toLowerCase())
    }
    const base = sanitizeProjectDirName(name)
    if (!used.has(join(this.projectsDir, base).toLowerCase())) return join(this.projectsDir, base)
    for (let index = 2; index < 1000; index += 1) {
      const candidate = `${base}-${index}`
      if (!used.has(join(this.projectsDir, candidate).toLowerCase())) return join(this.projectsDir, candidate)
    }
    return join(this.projectsDir, `${base}-${randomUUID().slice(0, 8)}`)
  }

  /**
   * REQ-005 v1.3（变体 A）：幂等确保 draft 落点目录存在并返回绝对路径（首页落点）。
   * E-3（2026-10-03）：目录名从「当月一份 + `-N` 顺延」改为**按秒铸造**
   * `.draft-<yyyyMM>-<ddHHmmss>`（先后可辨，不再 -4/-5/-6 一路顺延）；
   * **实例内幂等**——同一次运行反复回首页复用同一落点；
   * 铸出名恰好已被认领时保留 `-N` 顺延兜底。
   *
   * **CV-291 复用优先（2026-10-09）**：每次启动（实例缓存未命中）先扫一遍
   * `projects/`，采纳「未认领 + 全空 + 龄 < 清扫窗口」的最新遗留 draft，找不到才
   * 按秒铸新名 —— 解决「每开一次首页/每启动一次就堆一个空目录」：稳态下全程只有
   * 1 个空 `.draft-*`（下次启动直接复用它），过期残余交给 1 天窗口的启动清扫。
   * 单实例运行前提下不存在多窗口抢同一落点的竞态。
   *
   * **root 绑定（2026-10-04 修）**：缓存与铸造/采纳时的 root 一起记，切根即失效 —— 否则
   * 「资产库位置」一改，落点永远重建回旧根（见 `activeDraft` 字段注）。
   */
  async ensureDraftDir(): Promise<string> {
    // CV-292：落点前先补扫本根一次（每根每进程至多一次，await 且失败不致命）——
    // registerStudioRoutes 的启动清扫跑在「资产库位置」hydration 之前，自定义根的
    // 用户全靠这一趟才真正被清扫；落点必然在配置生效之后。
    await this.sweepOnceForCurrentRoot().catch(() => 0)
    // 连 root 一起比：root 是 live provider（设置页可热切换）。只比目录会让切根后
    // 仍返回旧根路径 —— 落点"重建"变成重建回旧根，认领必被归属校验拒（400）。
    const root = this.root
    if (this.activeDraft !== undefined && this.activeDraft.root === root) {
      await mkdir(this.activeDraft.dir, { recursive: true, mode: 0o700 })
      return this.activeDraft.dir
    }
    const claimed = new Set((await this.list()).map((entry) => resolve(entry.dir)))
    // CV-291 复用优先：采纳上次运行遗留的空落点，采纳不到才铸新名。
    const reusable = await findReusableDraftDir(this.projectsDir, claimed)
    if (reusable !== null) {
      await mkdir(reusable, { recursive: true, mode: 0o700 })
      this.activeDraft = { root, dir: reusable }
      return reusable
    }
    const now = new Date()
    const stamp = `${String(now.getDate()).padStart(2, '0')}${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}${String(now.getSeconds()).padStart(2, '0')}`
    const base = `${draftDirName()}-${stamp}`
    let candidate = join(this.projectsDir, base)
    if (claimed.has(resolve(candidate))) {
      let hit = false
      for (let index = 2; index < 1000; index += 1) {
        candidate = join(this.projectsDir, `${base}-${index}`)
        if (!claimed.has(resolve(candidate))) {
          hit = true
          break
        }
      }
      if (!hit) candidate = join(this.projectsDir, `${base}-${randomUUID().slice(0, 8)}`)
    }
    await mkdir(candidate, { recursive: true, mode: 0o700 })
    this.activeDraft = { root, dir: candidate }
    return candidate
  }

  /**
   * 存储根变更（设置页「资产库位置」）后的失效入口：清掉**按路径缓存**的实例状态，
   * 让下一次操作按新 root 重算。
   *
   * `cached` 本身按 root 键控（能自愈），一并清只是为了尽早释放旧根快照；
   * `activeDraft` 才是必须清的 —— 它记着旧根目录，不清就永远把首页绑回旧根。
   */
  invalidateRootScoped(): void {
    this.activeDraft = undefined
    this.cached = null
  }

  /**
   * REQ-005 v1.3（变体 A）：启动清扫 —— 回收「registry 无认领且全空」的 draft
   * 目录。未认领的 draft 目录应该一直是空的（assets/ 是认领后才补建的），非空
   * 说明有会话/附件残留，保守跳过不删。
   *
   * ⚠️ CV-260：**当月**的 draft 目录一律不回收。它天生长得像垃圾 —— 「registry
   * 未认领」与「目录全空」两条它天生全中（认领发生在用户第一句话，assets/ 是
   * 认领后才补建），于是本清扫会在首页落点刚绑好之后把它删掉，宿主
   * workspace-registry 随即把绑在它上面的会话踢出 membership：
   *
   *   [canvas-studio] draft 清扫：回收 1 个未认领目录
   *   [workspace-registry] workspace '…' filtered session '…' from membership:
   *       cwd '…/projects/.draft-202609-2' does not resolve
   *
   * 首页随即掉回宿主冷启动的 inert「选择一个工作区开始」虚线卡（全控件禁用、
   * 点击弹出工作区选择器盖住左栏），而且**恢复不了**：目录由 mkdir 重建后，
   * 会话已被剔除，落点又因 `current.cwd === dir` 短路而不再重绑。
   *
   * 2026-10 收窄（REQ-021 R001 后续拍板，用户口径「清理频率尽量缩短到一周之
   * 内」）：当月豁免 → **目录龄 < 7 天**（从 E-3 铸名解析创建时刻；老格式名 /
   * 顺延名解析失败退 `stat.mtime`）+ **本运行 `activeDraft` 恒豁免** —— CV-260
   * 事故的直接因是删了本运行刚绑定的落点，实例态豁免精准覆盖该因，时间窗无论
   * 怎么调都碰不到它。被回收老空目录的绑定会话是死重量（跨运行 + 全空 = 认领
   * 早已放弃），删除仅产生 membership filter 日志噪音，可接受。**「claimed 跳过
   * + 非空跳过」两道闸不动：已认领与非空 draft 永不清理。**
   *
   * CV-291（2026-10-09）：窗口 7 天 → **1 天**（用户拍板「启动时把一天前的空
   * 目录清掉」）。配套 ensureDraftDir 复用优先——启动落点先采纳窗口内的遗留空
   * 目录，不会把刚扫干净的目录又铸回来；单实例前提下不存在「另一窗口的落点被
   * 扫掉」的顾虑，`activeDraft` 实例豁免继续兜住本运行落点。
   *
   * @returns 删除的目录数（诊断用；registry 读取失败按 0 收场，清扫永不致命）。
   */
  async sweepUnclaimedDraftDirs(): Promise<number> {
    const entries = await readdir(this.projectsDir, { withFileTypes: true }).catch(() => null)
    if (entries === null) return 0
    const claimed = new Set((await this.list().catch(() => [])).map((entry) => resolve(entry.dir)))
    const now = Date.now()
    let removed = 0
    for (const entry of entries) {
      if (!entry.isDirectory() || !entry.name.startsWith(DRAFT_DIR_PREFIX)) continue
      const dir = join(this.projectsDir, entry.name)
      // 本运行 activeDraft 恒豁免（实例态，先于一切时间判定）：本次运行正绑着的
      // 首页落点，无论目录龄多少都不得碰。
      if (this.activeDraft !== undefined && resolve(this.activeDraft.dir) === resolve(dir)) continue
      if (claimed.has(resolve(dir))) continue
      let inner: string[]
      try {
        inner = await readdir(dir)
      } catch {
        continue
      }
      if (inner.length > 0) continue
      if (await draftDirAgeMs(dir, entry.name, now) < DRAFT_SWEEP_GRACE_MS) continue
      await rm(dir, { recursive: true, force: true }).catch(() => {})
      removed += 1
    }
    return removed
  }

  /**
   * CV-292：对**当前 root** 执行一次启动清扫（每根每进程至多一次；同根并发调用共享
   * 同一个 promise）。返回删除数（供调用方打日志）。
   *
   * 触发点两处、语义互补：
   * - `registerStudioRoutes`（attach 早期）：此时「资产库位置」多半还没 hydration，
   *   对自定义根的用户这一趟扫的是默认根 —— 不致命，但清不到真东西；
   * - `ensureDraftDir`（首页落点，await）：客户端加载后必然配置已生效，**这才是
   *   自定义根用户真正被清扫的时机**（落点等清扫完成再走，保证测试可判定）。
   *
   * 按 root 键控：切「资产库位置」后下次落点自动补扫新根；失败不记账由调用方决定
   * 是否重试（promise 被拒会从 map 摘掉）。
   */
  sweepOnceForCurrentRoot(): Promise<number> {
    const root = this.root
    const running = this.sweptRoots.get(root)
    if (running !== undefined) {
      running.catch(() => { this.sweptRoots.delete(root) })
      return running
    }
    const sweep = this.sweepUnclaimedDraftDirs()
    this.sweptRoots.set(root, sweep)
    sweep.catch(() => { this.sweptRoots.delete(root) })
    return sweep
  }

  /**
   * Delete a project: remove its on-disk directory (registry, assets, canvas)
   * and drop the record. Refuses when the resolved directory is not safely
   * nested under the projects directory.
   * @param projectId - target project id.
   */
  async removeProject(projectId: string): Promise<void> {
    const projects = [...await this.list()]
    const index = projects.findIndex((entry) => entry.id === projectId)
    if (index === -1) throwError('CS-PROJ-001', { id: projectId })
    const dir = this.projectDir(projectId)
    if (!dir.startsWith(this.projectsDir + sep)) throwError('CS-DEV-ERR', { detail: `非法项目目录，拒绝删除: ${projectId}` })
    await rm(dir, { recursive: true, force: true })
    const base = [...projects]
    projects.splice(index, 1)
    // CV-046：删除要落**墓碑** —— 否则另一个实例还拿着旧快照，下一次写盘就把这条
    // 记录复活（合流只按 id 求并集，分不清「别人新建的」与「我删过的」）。
    await this.commitRegistry(projects, [projectId], base)
  }

  /**
   * Read one project record (with its P7 workflow defaulted when absent).
   * @returns the record, or null when the id is unknown.
   */
  async getProject(projectId: string): Promise<StudioProject | null> {
    return (await this.list()).find((entry) => entry.id === projectId) ?? null
  }

  // ── CV-091：分组元信息（groups.json，独立于 projects.json）─────────────

  private async readGroups(): Promise<StudioProjectGroup[]> {
    let text: string
    try {
      text = await readFile(this.groupsFile, 'utf8')
    } catch (error) {
      // 文件缺失 = 无分组（首次使用）；不致命。
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
      throw error
    }
    let document: unknown
    try {
      document = JSON.parse(text) as unknown
    } catch {
      // 损坏按空数组降级（分组是软状态，绝不致命）。
      return []
    }
    if (
      document === null
      || typeof document !== 'object'
      || Array.isArray(document)
      || (document as { version?: unknown }).version !== GROUPS_VERSION
      || !Array.isArray((document as { groups?: unknown }).groups)
    ) {
      return []
    }
    return (document as ProjectGroupDocument).groups.filter(isGroupRecord).map((entry) => ({ ...entry }))
  }

  private async writeGroups(groups: readonly StudioProjectGroup[]): Promise<void> {
    const document: ProjectGroupDocument = { version: GROUPS_VERSION, groups: [...groups] }
    await writeFileAtomic(this.groupsFile, `${JSON.stringify(document, null, 2)}\n`, {
      mode: 0o600,
      dirMode: 0o700,
    })
  }

  /** CV-091：列出全部分组（按 order 升序）。 */
  async listGroups(): Promise<readonly StudioProjectGroup[]> {
    const groups = await this.readGroups()
    return [...groups].sort((left, right) => left.order - right.order)
  }

  /** CV-091：新建分组，返回记录（order 取当前最大 +1）。 */
  async createGroup(name: string): Promise<StudioProjectGroup> {
    const trimmed = name.trim()
    validateProjectName(trimmed)
    // AR-01：读-改-写整体入队（与 canvas.json 同类；分组是低频动作，但同一份
    // groups.json 的两个并发写者仍会互相覆盖）。
    return sharedWriteQueue.run(this.groupsFile, async () => {
      const groups = await this.readGroups()
      if (groups.some((entry) => entry.name.toLowerCase() === trimmed.toLowerCase())) {
        throwError('CS-USER-ERR', { message: `分组名已存在: ${trimmed}` })
      }
      const order = groups.reduce((max, entry) => Math.max(max, entry.order), 0) + 1
      const group: StudioProjectGroup = { id: randomUUID(), name: trimmed, order }
      await this.writeGroups([...groups, group])
      return group
    })
  }

  /** CV-091：重命名分组。 */
  async renameGroup(groupId: string, name: string): Promise<StudioProjectGroup> {
    const trimmed = name.trim()
    validateProjectName(trimmed)
    return sharedWriteQueue.run(this.groupsFile, async () => {
      const groups = await this.readGroups()
      const index = groups.findIndex((entry) => entry.id === groupId)
      if (index === -1) throwError('CS-USER-ERR', { message: `分组不存在: ${groupId}` })
      const next = [...groups]
      next[index] = { ...next[index]!, name: trimmed }
      await this.writeGroups(next)
      return next[index]!
    })
  }

  /** CV-091：删除分组；组内项目回落未分组（groupId 置 null）。 */
  async deleteGroup(groupId: string): Promise<void> {
    return sharedWriteQueue.run(this.groupsFile, async () => {
      const groups = await this.readGroups()
      if (!groups.some((entry) => entry.id === groupId)) {
        throwError('CS-USER-ERR', { message: `分组不存在: ${groupId}` })
      }
      await this.writeGroups(groups.filter((entry) => entry.id !== groupId))
      // commitRegistry 只按 projects.json 自己的 key 排队（与这里的 groups.json 不同），
      // 它自带 CV-046 的「写前重读 + 三路合并 + 删除墓碑」，不会与本锁跨 key 互等。
      const projects = [...await this.list()]
      const hasAffected = projects.some((entry) => entry.groupId === groupId)
      if (!hasAffected) return
      const next = projects.map((entry) =>
        entry.groupId === groupId ? { ...entry, groupId: null } : entry)
      await this.commitRegistry(next, [], projects)
    })
  }

  /** CV-091：把项目移入/移出分组（groupId=null 即归未分组）。 */
  async moveProjectToGroup(projectId: string, groupId: string | null): Promise<void> {
    const projects = [...await this.list()]
    const base = [...projects]
    const index = projects.findIndex((entry) => entry.id === projectId)
    if (index === -1) throwError('CS-PROJ-001', { id: projectId })
    if (groupId !== null) {
      const groups = await this.listGroups()
      if (!groups.some((entry) => entry.id === groupId)) {
        throwError('CS-USER-ERR', { message: `分组不存在: ${groupId}` })
      }
    }
    const current = projects[index]!
    const { groupId: _dropped, ...withoutGroup } = current
    const updated: StudioProject = {
      ...(groupId === null ? withoutGroup : { ...withoutGroup, groupId }),
      // REQ-005 / T4：移动分组是**显式改动**，写进 updatedAt。列表按「最近改动」
      // 倒序，不写的话刚整理过的项目纹丝不动地留在原地，读起来像「移动没生效」。
      updatedAt: nowIso(),
    }
    projects[index] = updated
    await this.commitRegistry(projects, [], base)
  }

  /**
   * 2026-12-22：重命名项目（只改显示名，**不**重命名磁盘目录 —— 目录是会话 cwd /
   * 工作区绑定 / 产物路径的稳定锚点，改名会让已打开的会话与外部引用全部失联）。
   * 重名判据与 create 一致：大小写不敏感、排除自身；写 updatedAt 让列表按「最近
   * 修改」重排（与 moveProjectToGroup 同一语义）。
   */
  async renameProject(projectId: string, name: string): Promise<StudioProject> {
    const trimmed = name.trim()
    validateProjectName(trimmed)
    const projects = [...await this.list()]
    const base = [...projects]
    const index = projects.findIndex((entry) => entry.id === projectId)
    if (index === -1) throwError('CS-PROJ-001', { id: projectId })
    const current = projects[index]!
    if (current.name === trimmed) return current
    if (projects.some((entry) => entry.id !== projectId && entry.name.toLowerCase() === trimmed.toLowerCase())) {
      throwError('CS-USER-ERR', { message: `项目名已存在: ${trimmed}` })
    }
    const updated: StudioProject = { ...current, name: trimmed, updatedAt: nowIso() }
    projects[index] = updated
    await this.commitRegistry(projects, [], base)
    return updated
  }

  /**
   * CV-264③：单字段刷 `updatedAt`（尽力而为版）。与 `updateWorkflow` 同一落盘
   * 模式，但**读不到记录时静默跳过**（draft 目录还没有 registry 记录，画布却
   * 可以先落盘）—— 排序提示不是业务状态，绝不把保存画布拖进错误面。
   */
  private async touchUpdatedAt(projectId: string): Promise<void> {
    const projects = [...await this.list()]
    const base = [...projects]
    const index = projects.findIndex((entry) => entry.id === projectId)
    if (index === -1) return
    projects[index] = { ...projects[index]!, updatedAt: nowIso() }
    await this.commitRegistry(projects, [], base)
  }

  /**
   * Patch a project's P7 workflow (mode / gate state) and persist the
   * registry atomically. Returns the updated record.
   */
  async updateWorkflow(projectId: string, patch: Partial<StudioWorkflow>): Promise<StudioProject> {
    const projects = [...await this.list()]
    const base = [...projects]
    const index = projects.findIndex((entry) => entry.id === projectId)
    if (index === -1) throwError('CS-PROJ-001', { id: projectId })
    const current = projects[index]!
    const updated: StudioProject = {
      ...current,
      workflow: { ...normalizeWorkflow(current.workflow), ...patch },
      updatedAt: nowIso(),
    }
    projects[index] = updated
    await this.commitRegistry(projects, [], base)
    return updated
  }

  /**
   * 写入 / 清除项目的待回答问题（ask_user_choice 工具与 answer 动作使用）。
   */
  async setPendingQuestion(projectId: string, question: StudioPendingQuestion | null): Promise<void> {
    const projects = [...await this.list()]
    const base = [...projects]
    const index = projects.findIndex((entry) => entry.id === projectId)
    if (index === -1) throwError('CS-PROJ-001', { id: projectId })
    const current = projects[index]!
    const { pendingQuestion: _omitted, ...workflow } = normalizeWorkflow(current.workflow)
    const next: StudioProject = {
      ...current,
      workflow: question === null ? workflow : { ...workflow, pendingQuestion: question },
      updatedAt: nowIso(),
    }
    projects[index] = next
    await this.commitRegistry(projects, [], base)
  }

  /**
   * 记录用户对当前问题的选择（画布点选卡片 → workflow 路由调用）。
   * ask_user_choice 工具轮询读到后负责清空。
   */
  async answerPendingQuestion(projectId: string, value: string): Promise<void> {
    const projects = [...await this.list()]
    const base = [...projects]
    const index = projects.findIndex((entry) => entry.id === projectId)
    if (index === -1) throwError('CS-PROJ-001', { id: projectId })
    const current = projects[index]!
    const workflow = normalizeWorkflow(current.workflow)
    if (workflow.pendingQuestion === null || workflow.pendingQuestion === undefined) {
      throwError('CS-USER-ERR', { message: '当前没有待回答的问题' })
    }
    const trimmed = value.trim()
    if (trimmed.length === 0) throwError('CS-USER-ERR', { message: '回答不能为空' })
    const next: StudioProject = {
      ...current,
      workflow: { ...workflow, pendingQuestion: { ...workflow.pendingQuestion, answer: trimmed } },
      updatedAt: nowIso(),
    }
    projects[index] = next
    await this.commitRegistry(projects, [], base)
  }

  /**
   * CV-467：写入项目最近一次 run 的结算事实（Host turn/start 与 turn/end 落点）。
   *
   * 刻意**不刷 `updatedAt`** —— updatedAt 是「最后修改」的排序燃料（CV-264③ 只认
   * 真修改），run 的开始/结束不是项目内容修改；徽标时间读 lastRun 自己的时间戳。
   * 判「本回合是否真产出」恰恰依赖这一点：turn/end 用 `updatedAt >= startedAt`
   * 判 productive，若本方法顺手刷 updatedAt 就永远判真。
   *
   * registry 无记录（draft 目录绑的会话）时静默跳过 —— 徽标状态不是业务状态，
   * 绝不把回合结算拖进错误面（与 touchUpdatedAt 同款立场）。入参先过
   * `normalizeLastRun` 收口（持久化边界统一归一，脏值当场丢）。
   */
  async setLastRun(projectId: string, lastRun: StudioProjectLastRun): Promise<void> {
    const projects = [...await this.list()]
    const base = [...projects]
    const index = projects.findIndex((entry) => entry.id === projectId)
    if (index === -1) return
    const normalized = normalizeLastRun(lastRun)
    if (normalized === undefined) return
    const current = projects[index]!
    const { lastRun: _dropped, ...rest } = current
    projects[index] = { ...rest, lastRun: normalized }
    await this.commitRegistry(projects, [], base)
  }

  /**
   * 2026-12-25：清掉「阶段一已收尾、待确认落地」标记（`workflow.awaitingLandingAt`）。
   *
   * 调用点：Host `turn/start` —— 新回合开跑后的事实是「在执行」而不是「在等」，
   * 若不清，左栏 waiting 判据会压过 running 把正在跑的项目说成待你决策。
   *
   * 与 `setLastRun` 同款立场：**不刷 `updatedAt`**（回合开始不是项目内容修改，
   * 刷了会让 turn/end 的 productive 判据 `updatedAt >= startedAt` 永远为真，
   * 纯聊天轮次也会被结算成 done）。无记录 / 无该字段时静默跳过。
   */
  async clearAwaitingLanding(projectId: string): Promise<void> {
    const projects = [...await this.list()]
    const base = [...projects]
    const index = projects.findIndex((entry) => entry.id === projectId)
    if (index === -1) return
    const current = projects[index]!
    const workflow = normalizeWorkflow(current.workflow)
    if (workflow.awaitingLandingAt === undefined) return
    const { awaitingLandingAt: _dropped, ...rest } = workflow
    projects[index] = { ...current, workflow: rest }
    await this.commitRegistry(projects, [], base)
  }

  /**
   * REQ-041 F4：把故事板声明的目标总时长**回写**项目的锁定规格（`plan.targetDuration`）。
   *
   * 真机事故（2026-11-25，超级月亮项目）：`plan.targetDuration = 15`（建项目那次锁的，
   * 之后再没动过）、`storyboard.meta.targetDuration = 60`（`write_storyboard` 收的值）、
   * 成片 80.02s ⇒ 交付卡 `durationCheck: { target: 15, delta: 65, durationMismatch: true }`。
   * 每一版交付都带一条**假红**，模型和用户都被指向错误的方向（「片子超长 65s」）。
   *
   * 口径：`plan` 仍是「产出规格」的唯一事实源（交付断言、首页 chip、提示词都只读它），
   * 但**故事板一声明就把 plan 对齐** —— 否则两个真值各自漂移，谁也不知道该信谁。
   * 只改这一项（画幅 / 分辨率不动），非法值（≤0 / NaN）与「没变化」一律返回 null 不写盘。
   *
   * S4（2026-11-28 拍 3）：返回值带 `baseline`（用户确认过的时长基准）与
   * `deviationFromBaseline`（to/baseline）。基准的来源优先级：既有基准 > 首笔写回锁定
   * （`from === null`，覆盖无意图卡的老项目）> 不设（建项目预置**不是**用户确认值，
   * 拿它当基准正是 2026-11-25 假红事故的噪音源）。回写 targetDuration 不动既有基准。
   *
   * @returns 发生变更时 `{ from, to, baseline?, deviationFromBaseline? }`
   *   （`from: null` = 原来没锁）；未变更 / 项目不存在返回 null
   */
  async setPlanTargetDuration(
    projectId: string,
    seconds: number,
  ): Promise<{ from: number | null; to: number; baseline?: number; deviationFromBaseline?: number } | null> {
    if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0) return null
    const projects = [...await this.list()]
    const base = [...projects]
    const index = projects.findIndex((entry) => entry.id === projectId)
    if (index === -1) return null
    const current = projects[index]!
    const existingBaseline = current.plan?.baselineTargetDuration
    // 基准落定：既有 > 首笔写回锁定 > 不设。
    const baseline = existingBaseline
      ?? (current.plan?.targetDuration === undefined ? seconds : undefined)
    const normalized = normalizePlan({ ...current.plan, targetDuration: seconds, ...(baseline !== undefined ? { baselineTargetDuration: baseline } : {}) })
    if (normalized === undefined || normalized.targetDuration === undefined) return null
    const to = normalized.targetDuration
    const from = current.plan?.targetDuration ?? null
    if (from === to && normalized.baselineTargetDuration === existingBaseline) return null
    projects[index] = { ...current, plan: normalized }
    await this.commitRegistry(projects, [], base)
    return {
      from, to,
      ...(normalized.baselineTargetDuration !== undefined
        ? {
          baseline: normalized.baselineTargetDuration,
          ...(normalized.baselineTargetDuration > 0 ? { deviationFromBaseline: to / normalized.baselineTargetDuration } : {}),
        }
        : {}),
    }
  }

  /**
   * P0-2（2026-12-09）：把故事板声明的画幅写回项目规格。
   *
   * 与 `setPlanTargetDuration` 同一条纪律：故事板是更近的一次用户确认，
   * `plan.aspectRatio` 只是建项目时的预置。此前只在故事板里写 9:16、`plan`
   * 仍是 16:9，导致 `compose_video` 把竖屏片拉成横屏。
   *
   * @returns 发生变更时 `{ from, to }`（`from: null` = 原来未锁定）；
   *   未变更 / 项目不存在 / 非法画幅返回 null
   */
  async setPlanAspectRatio(
    projectId: string,
    aspect: StudioPlanAspectRatio,
  ): Promise<{ from: StudioPlanAspectRatio | null; to: StudioPlanAspectRatio } | null> {
    if (!PLAN_ASPECT_RATIOS.includes(aspect)) return null
    const projects = [...await this.list()]
    const base = [...projects]
    const index = projects.findIndex((entry) => entry.id === projectId)
    if (index === -1) return null
    const current = projects[index]!
    const from = current.plan?.aspectRatio ?? null
    if (from === aspect) return null
    const normalized = normalizePlan({ ...current.plan, aspectRatio: aspect })
    if (normalized === undefined || normalized.aspectRatio === undefined) return null
    projects[index] = { ...current, plan: normalized }
    await this.commitRegistry(projects, [], base)
    return { from, to: normalized.aspectRatio }
  }

  /**
   * S4（2026-11-28 拍 3）：意图卡**用户确认**的时长 → 静默更新时长基准。
   * 只动 baselineTargetDuration，**不碰** targetDuration（目标是产出规格，由故事板写回驱动）；
   * 解析不出秒数 / 项目不存在 ⇒ 静默跳过（基准是提示性锚点，绝不因此报错）。
   */
  async setPlanBaselineFromIntentCard(projectId: string, seconds: number): Promise<void> {
    if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0) return
    const projects = [...await this.list()]
    const base = [...projects]
    const index = projects.findIndex((entry) => entry.id === projectId)
    if (index === -1) return
    const current = projects[index]!
    const normalized = normalizePlan({ ...current.plan, baselineTargetDuration: seconds })
    if (normalized === undefined || normalized.baselineTargetDuration === undefined) return
    if (normalized.baselineTargetDuration === current.plan?.baselineTargetDuration) return
    projects[index] = { ...current, plan: normalized }
    await this.commitRegistry(projects, [], base)
  }

  /**
   * 读注册表文档（项目记录 + 墓碑）。文件不存在返回 `null`；存在但损坏/形状不符
   * 则抛错 —— **不静默当空表**：那会让紧随其后的写盘把整个注册表抹掉。
   */
  private async readDocument(): Promise<ProjectRegistryDocument | null> {
    let text: string
    try {
      text = await readFile(this.file, 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw error
    }
    let document: unknown
    try {
      document = JSON.parse(text) as unknown
    } catch {
      throwError('CS-DEV-ERR', { detail: `registry corrupt: ${this.file}` })
    }
    if (
      document === null
      || typeof document !== 'object'
      || Array.isArray(document)
      || (document as { version?: unknown }).version !== REGISTRY_VERSION
      || !Array.isArray((document as { projects?: unknown }).projects)
    ) {
      throwError('CS-DEV-ERR', { detail: `registry not project registry: ${this.file}` })
    }
    const projects = (document as ProjectRegistryDocument).projects
    for (const entry of projects) {
      if (!isProjectRecord(entry)) {
        throwError('CS-DEV-ERR', { detail: `registry invalid project record: ${this.file}` })
      }
      // CR-008：记录 dir 必须落在 projects 目录内——损坏/手改注册表若指向系统路径
      // （如 /etc），assetsDir/canvasFile 会把读写带到非预期位置。
      const resolved = resolve(entry.dir)
      const root = resolve(this.projectsDir)
      if (resolved !== root && !resolved.startsWith(root + sep)) {
        throwError('CS-DEV-ERR', { detail: `project record dir 越界: ${entry.dir}` })
      }
    }
    // P7 migration-on-read: records predating the workflow field get the
    // default (confirm + drafting). Absence stays legal on disk.
    const deleted = (document as ProjectRegistryDocument).deleted
    return {
      version: REGISTRY_VERSION,
      projects: projects.map((entry) => ({
        ...entry,
        // 2026-12-22：执行模式已移除 —— 旧记录残留的 workflow.mode 读时归一掉（自然丢弃），
        // 其余字段（state / pendingQuestion / landedAt / firstDraftAt）原样保留。
        workflow: normalizeWorkflow(entry.workflow),
      })),
      // 非字符串条目直接丢弃（手改过的文件），不让脏数据参与合流判定。
      ...(Array.isArray(deleted)
        ? { deleted: deleted.filter((id): id is string => typeof id === 'string' && id.length > 0) }
        : {}),
    }
  }

  /** 仅取项目记录（`list()` 用的投影）。 */
  private async readRegistry(): Promise<StudioProject[]> {
    return (await this.readDocument())?.projects ?? []
  }

  /** 原子写注册表（低层出口，调用方一律走 `commitRegistry`）。 */
  private async writeRegistry(projects: readonly StudioProject[], deleted: readonly string[] = []): Promise<void> {
    const document: ProjectRegistryDocument = {
      version: REGISTRY_VERSION,
      projects: [...projects],
      ...(deleted.length > 0 ? { deleted: [...deleted] } : {}),
    }
    await writeFileAtomic(this.file, `${JSON.stringify(document, null, 2)}\n`, {
      mode: 0o600,
      dirMode: 0o700,
    })
  }

  /**
   * CV-046：写注册表 —— **先与磁盘合流，再落盘**。
   *
   * ## 为什么必须合流
   *
   * 本实例的 `cached` 是「上次读盘那一刻的世界」。注册表落在 `$DSH_HOME/canvas-studio/`
   * （home 根下、**跨 profile 共享**），用户完全可能把插件装进两个共享同一 DSH home
   * 的实例（已有 web 端 server + 本项目桌面壳）。此时后写方会拿自己的内存副本**整表
   * 覆盖** `projects.json` —— 先写方新建的项目记录从注册表消失（目录还在磁盘上，
   * 表现为「项目丢了」）。原子写只保证文件不损坏，防不了两份内存态互相覆盖。
   *
   * 合流规则：磁盘记录 ∪ 内存记录（同 id 以内存为准，内存里没有的磁盘记录**保留**），
   * 再减去墓碑里的 id。于是：
   * - 别人新建的 → 留住（本实例下一次 `list()` 也能看见）；
   * - 本实例改的 → 覆盖（内存态就是最新真相）；
   * - 本实例删的 → `removed` 落进墓碑，别的实例再写也不会把它复活。
   *
   * 读不出磁盘时退化为「照写内存态」（旧行为）。正常路径到不了这里——本类的每个
   * 公开写方法都先走 `list()` 读盘，注册表损坏会在那一步就报错（宁可拒绝写入，也
   * 不把用户还能手工修复的坏文件改写成空表）。这一支只作纵深防御。
   *
   * @param memory - 本实例认为的最新记录表。
   * @param removed - 本次调用**显式删除**的 id（写进墓碑）。
   * @param base - 本次调用「改动前」读到的记录表（调用方在 `list()` 后、修改前拍的
   *   快照）。缺省退回 `this.cached`。2026-12-25：并发写时必须显式传 —— 同实例两个
   *   写者交错时 `this.cached` 已被先提交者推进，拿它当基线会把「旧快照里没有的字段」
   *   误判成删除（实测 setLastRun 与 touchUpdatedAt 并发时 lastRun 被抹掉）。
   */
  private async commitRegistry(
    memory: readonly StudioProject[],
    removed: readonly string[] = [],
    base?: readonly StudioProject[],
  ): Promise<void> {
    // 2026-12-25：注册表「读 → 三路合并 → 原子写」按 projects.json 串行。
    // 三路合并只解决基线落后；同实例两个写者并发 readDocument() 看到同一份磁盘
    // 快照时，后写者仍会覆盖先写者刚落的字段（CI ubuntu 上 setLastRun 与
    // touchUpdatedAt 并发必现 lastRun 丢失）。key 与 groups.json / canvas.json
    // 不同，deleteGroup 持有 groupsFile 锁再调本方法不会同 key 重入。
    return sharedWriteQueue.run(this.file, async () => {
      let document: ProjectRegistryDocument | null = null
      try {
        document = await this.readDocument()
      } catch {
        document = null
      }
      const tombstones = new Set<string>([...(document?.deleted ?? []), ...removed])
      // 2026-12-24：同 id 记录做**三路合并**（基线 = 本次调用改动前的快照）。此前是「内存整条
      // 覆盖磁盘」：setLastRun 与 writeCanvas→touchUpdatedAt 并发时，后者拿旧快照（lastRun 还是
      // running）整条写回，把刚落的 done 覆盖回 running（丢更新），左栏徽标随之卡在空闲。
      // 现在只采纳本次内存真正改过的字段，其余字段保留磁盘上的最新值。
      const baseById = new Map<string, StudioProject>()
      const baseline = base ?? (this.cached !== null && this.cached.root === this.root ? this.cached.projects : [])
      for (const entry of baseline) baseById.set(entry.id, entry)
      const merged = new Map<string, StudioProject>()
      for (const entry of document?.projects ?? []) {
        if (!tombstones.has(entry.id)) merged.set(entry.id, entry)
      }
      for (const entry of memory) {
        if (tombstones.has(entry.id)) continue
        const diskEntry = merged.get(entry.id)
        merged.set(
          entry.id,
          diskEntry === undefined ? entry : mergeProjectRecord(baseById.get(entry.id), entry, diskEntry),
        )
      }
      const projects = [...merged.values()]
      // 墓碑只留最近 N 条：删除是低频动作，超出的部分早已不在任何实例的内存里。
      await this.writeRegistry(projects, [...tombstones].slice(-TOMBSTONE_LIMIT))
      this.cached = { root: this.root, projects }
    })
  }
}

/**
 * 单条项目记录的三路合并（2026-12-24）。
 *
 * @param base - 本实例上次缓存里的同 id 记录（本次调用的「改动前」基线）；无则视为新建。
 * @param memory - 本次调用基于 `base` 改出来的记录。
 * @param disk - 磁盘上的最新记录（可能已被并发写者更新）。
 * @returns 只把「memory 相对 base 真正改动过的字段」盖到 disk 上；其余字段保留 disk。
 *
 * 这样并发的 `setLastRun` 与 `touchUpdatedAt` 互不覆盖：前者只改 lastRun、后者只改
 * updatedAt，谁后写都不会把对方的字段带回旧值。新建记录（base 缺省）整条以 memory 为准。
 */
function mergeProjectRecord(base: StudioProject | undefined, memory: StudioProject, disk: StudioProject): StudioProject {
  if (base === undefined) return memory
  const baseRecord = base as unknown as Record<string, unknown>
  const memoryRecord = memory as unknown as Record<string, unknown>
  const merged: Record<string, unknown> = { ...disk }
  const keys = new Set([...Object.keys(baseRecord), ...Object.keys(memoryRecord)])
  for (const key of keys) {
    const nextValue = memoryRecord[key]
    if (isDeepStrictEqual(nextValue, baseRecord[key])) continue
    if (nextValue === undefined) delete merged[key]
    else merged[key] = nextValue
  }
  return merged as unknown as StudioProject
}

/** Narrow check of one registry entry against the wire shape. */
function isProjectRecord(value: unknown): value is StudioProject {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const record = value as Record<string, unknown>
  return typeof record.id === 'string'
    && record.id.length > 0
    && typeof record.name === 'string'
    && typeof record.createdAt === 'string'
    && typeof record.updatedAt === 'string'
    && typeof record.dir === 'string'
}

/** Narrow check of one groups entry against the wire shape (CV-091). */
function isGroupRecord(value: unknown): value is StudioProjectGroup {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const record = value as Record<string, unknown>
  return typeof record.id === 'string'
    && record.id.length > 0
    && typeof record.name === 'string'
    && typeof record.order === 'number'
}

/** Accept only canvas nodes we can safely render; drop anything malformed. */
function isCanvasNode(value: unknown): value is StudioCanvasNode {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const node = value as Record<string, unknown>
  return typeof node.id === 'string'
    && node.id.length > 0
    && (
      node.kind === 'image'
      || node.kind === 'video'
      // CV-128：音频节点（BGM，txt2audio 产物）独立成类。
      || node.kind === 'audio'
      // 网页作品（上传的 .html，真实可交互页面）：落盘并读回必须放行，
      // 否则同 CV-172 的组节点教训 —— 写进去、读盘被 filter 丢掉。
      || node.kind === 'web'
      || node.kind === 'sticky'
      || node.kind === 'text'
      || node.kind === 'prompt'
      // CV-172：组节点必须能落盘并读回。此前白名单漏了 'group'，于是
      // attachShotGroup（generate.ts）写出的组节点在 readCanvas 的
      // normalizeCanvasDocument 阶段被 .filter(isCanvasNode) 丢掉 —— 磁盘上
      // 明明写进去了，却永远读不回来；writeCanvas 的 merge-protect 又基于同
      // 一条读路径，于是下一次写盘把组物理抹除（自抹除）。后果：同镜产物各自
      // 新建 grp-<自己 id> 的组，成员 parentId 全部悬空（图层面板整行消失）。
      || node.kind === 'group'
    )
    && typeof node.x === 'number'
    && typeof node.y === 'number'
    && typeof node.width === 'number'
    && typeof node.height === 'number'
    && typeof node.createdAt === 'number'
    && (node.origin === 'agent' || node.origin === 'manual')
    && Array.isArray(node.sourceIds)
}

/**
 * CV-128：把 CV-125 时代以 `kind='video'` 落盘的音频节点归位成 `kind='audio'`。
 *
 * 背景：BGM 起初复用视频节点的消费路径（kind=video + operationType
 * 'text-to-audio'），但这会让 mp3 被「取所有 kind=video 节点」的分镜逻辑
 * （defaultComposeClips / list_shots / 时间线）当成一镜。纯函数便于单测，
 * 对其它节点原样返回。
 *
 * CV-289：高度自愈规则（`height < AUDIO_NODE_HEIGHT` 永久向上抬）撤销——
 * 音频卡有了 resize 手柄，「偏小」从此可能是用户意图，永久规则会跟用户打架。
 * 旧默认尺寸的抬齐改走 migrateAudioLegacySize（按文档版本一次性跑）。
 */
export function migrateAudioNode(node: StudioCanvasNode): StudioCanvasNode {
  if (node.kind === 'video' && node.operationType === 'text-to-audio') {
    return { ...node, kind: 'audio', width: AUDIO_NODE_WIDTH, height: AUDIO_NODE_HEIGHT }
  }
  return node
}

/**
 * CV-289：旧默认尺寸音频卡（260×84 / 260×132）→ 新默认 480×168 的**一次性**抬齐。
 *
 * 指纹判据 = 两个旧默认值（历史音频节点没有 resize 手柄，宽高只会是落盘常量），
 * 调用方按文档版本门控（`version < 6` 才跑），所以 v6 之后用户手动缩到
 * 260×132 的卡不会被推翻。锁定节点尊重用户意图，跳过。
 */
export function migrateAudioLegacySize(node: StudioCanvasNode): StudioCanvasNode {
  if (node.kind !== 'audio') return node
  if (node.locked === true) return node
  if (node.width !== 260 || (node.height !== 84 && node.height !== 132)) return node
  return { ...node, width: AUDIO_NODE_WIDTH, height: AUDIO_NODE_HEIGHT }
}

/**
 * CV-284：旧「长边 480」媒体框 → **自然像素**框（文档 v4→v5 的一次性迁移，
 * 与 migrateAudioNode 同一出处、纯函数便于单测）。
 *
 * 判据是旧规则的指纹：媒体区（mediaBoxOf）**长边恰好 480** —— 旧 previewSizeOf
 * 长边恒为 480（含短边地板分支），用户手动调过的框长边 ≠ 480 ⇒ 不碰（尺寸
 * 是用户意图，与 self-heal「比例对就不动」同一口径）；锁定节点只保分辨率不
 * 动框，同样跳过。缺 mediaWidth/Height 的节点无从换算 ⇒ 留给媒体首次加载的
 * 懒迁移（StudioFrame handleMediaNatural 的 neverMeasured 分支）。
 * 已是自然尺寸的节点（含 480×270 这类长边恰为 480 的自然值）目标值相等，
 * 原样返回，不产生写盘抖动。
 */
export function migrateNaturalMediaSize(node: StudioCanvasNode): StudioCanvasNode {
  if (node.kind !== 'image' && node.kind !== 'video') return node
  if (node.locked === true) return node
  const naturalWidth = node.mediaWidth
  const naturalHeight = node.mediaHeight
  if (naturalWidth === undefined || naturalHeight === undefined
    || !Number.isFinite(naturalWidth) || !Number.isFinite(naturalHeight)
    || naturalWidth <= 0 || naturalHeight <= 0) return node
  const mediaBox = mediaBoxOf(node)
  if (Math.max(mediaBox.width, mediaBox.height) !== 480) return node
  const target = frameSizeOf({ width: naturalWidth, height: naturalHeight })
  if (target.width === node.width && target.height === node.height) return node
  return { ...node, width: target.width, height: target.height }
}

/** Coerce an unknown parsed canvas document into a safe document (lenient). */
/**
 * AR-02：画布读取结果（四态）。见 `ProjectRegistry.loadCanvas`。
 *
 * `document` 恒存在（损坏/缺失时是空文档），方便调用方在「按空画布继续」的分支里
 * 直接使用；是否允许**写入**则看 `status`（只有 `corrupt-blocked` 拒绝）。
 */
type CanvasLoad =
  | { readonly status: 'ok'; readonly document: StudioCanvasDocument }
  | { readonly status: 'missing'; readonly document: StudioCanvasDocument }
  | { readonly status: 'corrupt-purged'; readonly document: StudioCanvasDocument; readonly backup: string | null }
  | { readonly status: 'corrupt-blocked'; readonly document: StudioCanvasDocument; readonly reason: string }

/**
 * AR-11：画布文档的**丢弃统计**（纯函数，可单测）。
 *
 * `normalizeCanvasDocument` 会静默丢掉 malformed 节点/资产（`filter(isCanvasNode)` /
 * `filter(isStudioAsset)`）—— 这是必要的容错（一个坏节点不该让整档画布打不开），
 * 但**静默**的代价在 CV-172 上付过一次：`group` 不在节点白名单里，`attachShotGroup`
 * 写进去的组节点永远读不回，而 `writeCanvas` 的 merge-protect 又基于同一条读路径，
 * 于是下一次写盘把组**物理抹除**（自抹除），成员 parentId 全悬空、图层面板整行消失
 * —— 当时靠人肉排查才定位到根因。
 *
 * 本函数只回答「这一次读丢掉了几条」，无副作用；调用方（`readCanvas`）据此告警。
 * 传入已归一化的文档是为了**避免重复归一化**（canvas 可能很大）。
 */
export function canvasDropStats(
  raw: unknown,
  normalized: StudioCanvasDocument,
): { droppedNodes: number; droppedAssets: number } {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return { droppedNodes: 0, droppedAssets: 0 }
  }
  const document = raw as Record<string, unknown>
  const rawNodes = Array.isArray(document.nodes) ? document.nodes.length : 0
  const rawAssets = Array.isArray(document.assets) ? document.assets.length : 0
  return {
    droppedNodes: Math.max(0, rawNodes - normalized.nodes.length),
    droppedAssets: Math.max(0, rawAssets - (normalized.assets?.length ?? 0)),
  }
}

/** AR-11：已告警过的「丢弃签名」。**有界**——只进不出的缓存本身就是 AR-09 那类问题。 */
const warnedCanvasDrops = new Set<string>()
const WARNED_CANVAS_DROPS_MAX = 64

function warnOnDroppedCanvasContent(projectId: string, stats: { droppedNodes: number; droppedAssets: number }): void {
  if (stats.droppedNodes === 0 && stats.droppedAssets === 0) return
  const signature = `${projectId}:${String(stats.droppedNodes)}:${String(stats.droppedAssets)}`
  if (warnedCanvasDrops.has(signature)) return
  if (warnedCanvasDrops.size >= WARNED_CANVAS_DROPS_MAX) warnedCanvasDrops.clear()
  warnedCanvasDrops.add(signature)
  // 刻意**不**走 error-system 的错误码：这是「历史数据被容错丢弃」的诊断事实，
  // 不是本次操作失败。挂码会让它按 audience 路由（可能给用户弹一条红卡），而用户
  // 对「一打开画布就报错」无从下手。定位与 long-request.ts 的 warnOnce 同款。
  console.warn(
    `[canvas-studio] 画布文档有内容被容错丢弃（节点 ${String(stats.droppedNodes)} 条 / 资产 ${String(stats.droppedAssets)} 条）`
    + `：项目 ${projectId}。被丢的条目不符合 canvas 契约（缺 id / kind / 坐标等）。`
    + '若这是刚写入的内容，说明写入侧产出了契约外的节点（历史上的成因见 CV-172：group 不在白名单）。',
  )
}

function normalizeCanvasDocument(value: unknown): StudioCanvasDocument {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return { version: CANVAS_DOCUMENT_VERSION, nodes: [] }
  }
  const document = value as Record<string, unknown>
  // CV-289：v6 之前的文档才跑旧默认音频卡的尺寸抬齐（一次性；v6 起音频卡
  // 可 resize，用户改小的尺寸是意图，永久规则已撤销）。无版本号 = 最老文档。
  const documentVersion = typeof document.version === 'number' ? document.version : 0
  if (!Array.isArray(document.nodes)) return { version: CANVAS_DOCUMENT_VERSION, nodes: [] }
  // S1 migration: nodes predating the visual-state fields get defaults. zIndex
  // falls back to the document order (stable for ties broken by createdAt).
  let nextZ = 1
  const nodes = document.nodes
    .filter(isCanvasNode)
    // CV-128：先归位历史音频节点，再补视觉态默认值。
    .map(migrateAudioNode)
    // CV-289：v6 前的文档把旧默认音频卡（260×84/132）抬到 480×168（一次性）。
    .map(node => documentVersion < 6 ? migrateAudioLegacySize(node) : node)
    // CV-284：v4→v5 旧 480 规则媒体框迁到自然像素（缺分辨率的留给懒迁移）。
    // CV-508：**必须限定 documentVersion < 6** —— 它的指纹是「媒体区长边 = 480」
    // 且原本无条件执行；换轨后 `frameSizeOf` 的目标变成档位框，无条件跑会把
    // 「被用户手调成 480 宽」的框改写掉（踩用户手调）。v6+ 文档不需要它。
    .map(node => documentVersion < 6 ? migrateNaturalMediaSize(node) : node)
    .map((node) => {
      const migrated: StudioCanvasNode = {
        ...node,
        locked: node.locked ?? NODE_DEFAULTS.locked,
        visible: node.visible ?? NODE_DEFAULTS.visible,
        opacity: node.opacity ?? NODE_DEFAULTS.opacity,
        flipX: node.flipX ?? NODE_DEFAULTS.flipX,
        flipY: node.flipY ?? NODE_DEFAULTS.flipY,
        zIndex: node.zIndex ?? nextZ,
      }
      nextZ += 1
      return migrated
    })
  // v3 migration: documents predating the viewport/panel state carry no view;
  // invalid fields degrade to their defaults (normalizeCanvasView is lenient).
  const view = normalizeCanvasView(document.view)
  // v4 migration: documents predating the asset registry carry no assets;
  // malformed entries are dropped (lenient, never fatal).
  const assets = Array.isArray(document.assets)
    ? document.assets.filter(isStudioAsset)
    : undefined
  return {
    version: CANVAS_DOCUMENT_VERSION,
    nodes,
    ...(view !== undefined ? { view } : {}),
    ...(assets !== undefined && assets.length > 0 ? { assets } : {}),
  }
}

/** 结构校验一条一致性资产卡（宽松迁移用：非法条目丢弃而非致命）。 */
function isStudioAsset(value: unknown): value is StudioAsset {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const asset = value as Record<string, unknown>
  return typeof asset.id === 'string'
    && asset.id.length > 0
    && typeof asset.name === 'string'
    && (asset.role === 'character' || asset.role === 'scene' || asset.role === 'style')
    && Array.isArray(asset.anchorNodeIds)
    && asset.anchorNodeIds.every((id) => typeof id === 'string')
    && typeof asset.lockedPrompt === 'string'
    && typeof asset.createdAt === 'number'
}