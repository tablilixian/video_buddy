/**
 * 镜页工作区（CV-500 · T-39）：把一份 HTML（+ 可选 data.json）落到
 * `<projectDir>/web-native/<shotId>/` 并回预检结果（`projectDir` = registry 解析出的项目目录）。
 *
 * ## 为什么「预检 FAIL 也要写进去」
 *
 * 改稿是循环：LLM 写 → 预检报 6 条错 → LLM 改 → 再预检。如果 FAIL 就不落盘，
 * 创作者手里什么都没有，下一轮只能从头生成 —— 那才是真正的浪费。
 * 所以策略是**写入成功 + 回执 `ok:false` 带未过规则**，把「能不能渲」交给渲染工具判
 * （T-20：预检 FAIL 不启动渲染）。这条是文档 §15.3 T-39 明写的。
 *
 * ## 路径锁死为什么要三遍
 *
 * 1. `WEB_NATIVE_ID_PATTERN`：段白名单（`[A-Za-z0-9_-]{1,64}`），`..` 连门都进不来；
 * 2. `looksTraversing`：`%2e%2e%2f` 这类编码穿越在 decode 前就拦；
 * 3. **realpath 双侧比对**：目录若是软链指到外面（`web-native/<sid>` → `/tmp/x`），
 *    前两层都看不出来 —— 只有 realpath 之后比前缀才发现。
 *
 * 三遍都过才落盘。任一层不满足**在整个写入之前**返回，保证「拒绝且不落盘」。
 */

import { existsSync } from 'node:fs'
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { throwError } from '../error-system.js'
import { withParamFixHint } from '../param-fix-hints.js'
import { applyBindings, bindingsNote } from './bindings.js'
import { validateDataContract, type DataContract } from './data-contract.js'
import { isInsideDir, looksTraversing, WEB_NATIVE_ID_PATTERN, webNativeShotDir } from './paths.js'
import { runPreflight, type PreflightResult } from './preflight.js'
import { loadHtmlDocument } from './document.js'
import { scaffoldShotWorkspace, type TokensCssOptions } from './tokens-css.js'
import { assembleSceneScript } from './script-assembly.js'
import { recordWriteLedger, type WriteLedgerVia } from './write-ledger.js'

export interface WriteShotOptions {
  /**
   * 该项目的磁盘目录（`registry.dirOf(projectId)` 的结果 —— 标题 sanitize 目录）。
   * **不许**自己拿 projectId 拼 `<projectsRoot>/<id>`：真机 session-9fdc64e6 里
   * 两条通道各自拼、各自错，镜页落进 `projects/<id>` 孤儿目录（CV-500 P0-1）。
   */
  readonly projectDir: string
  readonly projectId: string
  readonly shotId: string
  /**
   * 当前会话所属项目。给了就**只允许写这个项目**（跨项目写入是 P0 级越权：
   * 模型把 A 片的镜页写进 B 片目录，两边都坏）。工具层总是传它。
   */
  readonly currentProjectId?: string | undefined
  readonly html: string
  /**
   * 可选：作者 3D 脚本（纯 JS 文本）。给了就内联进 HTML、补 `data-wn-three` 标记（见 `script-assembly.ts`）。
   * 与 `html` 分开传，agent 不必自己拼 `<script>` 标签 / 处理 `</script>` 转义 / 找 body 注入位。
   * 不给（普通 HTML 镜）时落盘内容一字不变。
   */
  readonly script?: string | undefined
  /** 可选：与 HTML 同批写入的 `data.json`。给了就同时做注入校验。 */
  readonly data?: Readonly<Record<string, unknown>> | undefined
  /** 分镜时长（预检 WN-06 需要）。 */
  readonly shotSeconds?: number | undefined
  readonly canvas?: { readonly width: number; readonly height: number } | undefined
  readonly fps?: number | undefined
  /**
   * 首次写入时生成 `tokens.css` 用的主题/风格。**已存在则不覆盖** —— 中途换主题会把
   * 该项目所有镜页悄悄染色（决策 E：tokens 变更只标 stale，不做隐式重生成）。
   */
  readonly theme?: TokensCssOptions | undefined
  /** 写入通道标记（写进写入台账：整份写 / 局部补丁；缺省 `write`）。 */
  readonly via?: WriteLedgerVia | undefined
}

export interface WriteShotResult {
  /** 预检是否全过。**false 不代表写入失败** —— 见文件头「为什么预检 FAIL 也要写」。 */
  readonly ok: boolean
  readonly shotDir: string
  readonly htmlBytes: number
  readonly dataBytes: number
  /** 注入的作者脚本字节数（0 = 非 3D 镜）。 */
  readonly scriptBytes: number
  readonly preflight: PreflightResult
  /** 注入了几个字段 / 缺哪些（没给 data 时为 undefined）。 */
  readonly bindings: { readonly injected: number; readonly note: string } | undefined
  /** 本次是否顺带生成了 `tokens.css` + 随包字体（只在首次写入时为 true）。 */
  readonly scaffolded: boolean
  /** 一句话回执（工具层直接透给 Agent）。 */
  readonly note: string
}

export interface WriteShotRejection {
  readonly ok: false
  /** 拒绝原因（人可读），工具层作为错误回执。 */
  readonly reason: string
}

/** 段名校验：与路由同一份规则（`paths.ts` 唯一源）。 */
export function assertSafeSegment(label: string, value: string): void {
  if (!WEB_NATIVE_ID_PATTERN.test(value)) {
    throwError('CS-WEB-003', {
      detail: withParamFixHint(`${label} 非法：${JSON.stringify(value)}（只允许 [A-Za-z0-9_-]，1–64 字符）`),
    })
  }
  if (looksTraversing(value)) {
    throwError('CS-WEB-003', { detail: `${label} 含穿越片段：${JSON.stringify(value)}` })
  }
}

/**
 * 写镜页。**所有路径校验都在第一次写盘之前完成**。
 *
 * 抛错（而非返回 rejection）只用于「契约根本没法执行」的场景（段名非法 / 目录被软链劫持）——
 * 那些必须让调用方看见，不能当成一次「写了但预检没过」。
 */
export async function writeShot(options: WriteShotOptions): Promise<WriteShotResult> {
  assertSafeSegment('projectId', options.projectId)
  assertSafeSegment('shotId', options.shotId)
  if (options.currentProjectId !== undefined && options.currentProjectId !== options.projectId) {
    throwError('CS-WEB-003', {
      detail: `跨项目写入被拒：当前项目 ${options.currentProjectId}，请求写 ${options.projectId}`,
    })
  }

  const shotDir = webNativeShotDir(options.projectDir, options.shotId)
  await mkdir(shotDir, { recursive: true })

  // 软链劫持检查：目录真实路径必须仍在项目目录之内。
  // 注意项目目录自己也可能被软链（macOS `/tmp` → `/private/tmp`），两侧都 realpath。
  const [projectReal, shotReal] = await Promise.all([realpath(options.projectDir), realpath(shotDir)])
  if (!isInsideDir(projectReal, shotReal)) {
    throwError('CS-WEB-003', {
      detail: `镜页目录被软链指向项目外：${shotReal}（项目根 ${projectReal}），拒绝写入`,
    })
  }

  // 首次写入顺带落 `tokens.css` + 随包字体：`<link href="./tokens.css">` 是镜页硬约定
  // （WN-04 会把它算成本地资产），少了它每条镜页都过不了预检 —— 让创作者先手动跑一次
  // 脚手架是没必要的仪式。**已存在不覆盖**，理由见 `WriteShotOptions.theme`。
  let scaffolded = false
  if (!existsSync(join(shotDir, 'tokens.css'))) {
    await scaffoldShotWorkspace(options.projectDir, options.shotId, options.theme ?? {})
    scaffolded = true
  }

  // 数据契约先校验：校验不过就不写（避免留下「HTML 有但 data 坏」的半成品）。
  let contract: DataContract | undefined
  let dataBytes = 0
  let bindingSummary: { injected: number; note: string } | undefined
  if (options.data !== undefined) {
    const verdict = validateDataContract(options.data)
    if (!verdict.ok || verdict.contract === undefined) {
      throwError('CS-WEB-003', {
        detail: `data.json 校验未过，拒绝写入：${verdict.issues.map((issue) => issue.message).join('；')}`,
      })
    }
    contract = verdict.contract
    const text = `${JSON.stringify(options.data, null, 2)}\n`
    await writeFile(join(shotDir, 'data.json'), text, 'utf8')
    dataBytes = Buffer.byteLength(text)

    // 注入一遍拿回执（不落盘注入结果：HTML 保留 data-bind 原样，注入在渲染时做 ——
    // 否则改一次数据就要重写一次 HTML，diff 全糊）。
    try {
      const injected = applyBindings(options.html, options.data as Record<string, unknown>)
      bindingSummary = { injected: injected.injected.length, note: bindingsNote(injected) }
    } catch (cause) {
      bindingSummary = { injected: 0, note: `注入无法完成：${cause instanceof Error ? cause.message : String(cause)}` }
    }
  }

  // 作者脚本在落盘前组装进 HTML：预检随后读盘，WN-10 自然审到脚本；渲染/预览下发同一份。
  // 没给 script 时 assembleSceneScript 原样返回 —— 普通 HTML 镜的落盘字节一字不变。
  const assembled = assembleSceneScript(options.html, options.script)
  const htmlPath = join(shotDir, 'index.html')
  await writeFile(htmlPath, assembled.html, 'utf8')
  // W3 强化 P0-3：记写入台账（内容指纹），渲染回执据此点名「外部改动」（bash/sed/edit 直改）。
  await recordWriteLedger({ projectDir: options.projectDir, shotId: options.shotId, html: assembled.html, via: options.via ?? 'write' })

  // 写完之后才跑预检：预检要读文件（与运行时同一路径，避免「内存里的 HTML 过了、盘上的没过」）。
  const doc = await loadHtmlDocument(htmlPath)
  const preflight = runPreflight(doc, {
    ...(options.shotSeconds === undefined ? {} : { shotSeconds: options.shotSeconds }),
    ...(options.canvas === undefined ? {} : { canvas: options.canvas }),
    ...(options.fps === undefined ? {} : { fps: options.fps }),
    ...(contract === undefined ? {} : { bindings: contract.values as Record<string, unknown> }),
  })

  const failed = preflight.results.filter((entry) => !entry.skipped && !entry.ok && entry.severity === 'error')
  const scaffoldNote = scaffolded ? '；已生成 tokens.css 与字体' : ''
  // 脚本回执：让「写代码→看错误→改稿」闭环里 agent 一眼看到脚本是否落盘、是否被转义。
  const scriptNote = assembled.three
    ? `；3D 脚本 ${String(assembled.scriptBytes)}B 已内联${assembled.escaped ? '（`</script>` 已安全转义）' : ''}、data-wn-three 已标记`
    : ''
  const note = failed.length === 0
    ? `已写入 ${options.projectId}/${options.shotId}（${String(Buffer.byteLength(assembled.html))}B）`
      + `${scriptNote}${scaffoldNote}${bindingSummary === undefined ? '' : `；${bindingSummary.note}`}；预检全过`
    : `已写入 ${options.projectId}/${options.shotId}，但预检未过 ${String(failed.length)} 条：`
      + failed.map((entry) => `${entry.id}（${entry.detail ?? ''}${entry.fix === undefined ? '' : ` → 修法：${entry.fix}`}）`).join('；')
      + '。可继续改稿，但该镜不会被渲染'

  return {
    ok: preflight.ok,
    shotDir,
    htmlBytes: Buffer.byteLength(assembled.html),
    dataBytes,
    scriptBytes: assembled.scriptBytes,
    preflight,
    bindings: bindingSummary,
    scaffolded,
    note,
  }
}

/**
 * CV-526：把页面 `data-shot-seconds` 改写成新的镜时长（代码路线 TTS 实测回写用）。
 *
 * 只改声明值、不动其他字节；页面没有该声明时返回 `updated:false`（不强行注入，避免改坏结构）。
 * 改动 mtime 后，`web_render_shot` / `web_render_timeline` 的源指纹会判定旧片失效并重渲。
 */
export async function updateShotSecondsDeclaration(options: {
  readonly projectDir: string
  readonly projectId: string
  readonly shotId: string
  readonly shotSeconds: number
}): Promise<{ readonly updated: boolean; readonly reason?: string }> {
  if (!Number.isFinite(options.shotSeconds) || options.shotSeconds <= 0) {
    return { updated: false, reason: `镜时长非法：${String(options.shotSeconds)}` }
  }
  const paths = shotPaths(options.projectDir, options.projectId, options.shotId)
  let html: string
  try {
    html = await readFile(paths.htmlPath, 'utf8')
  } catch {
    return { updated: false, reason: `镜页不存在：${paths.htmlPath}` }
  }
  const value = String(Math.round(options.shotSeconds * 100) / 100)
  const quoted = /(data-shot-seconds\s*=\s*)(["'])([^"']*)(\2)/u
  if (quoted.test(html)) {
    const next = html.replace(quoted, (_m, prefix: string, quote: string) => `${prefix}${quote}${value}${quote}`)
    await writeFile(paths.htmlPath, next, 'utf8')
    await recordWriteLedger({ projectDir: options.projectDir, shotId: options.shotId, html: next, via: 'shot-seconds' })
    return { updated: true }
  }
  const bare = /(data-shot-seconds\s*=\s*)([0-9]+(?:\.[0-9]+)?)/u
  if (bare.test(html)) {
    const next = html.replace(bare, (_m, prefix: string) => `${prefix}${value}`)
    await writeFile(paths.htmlPath, next, 'utf8')
    await recordWriteLedger({ projectDir: options.projectDir, shotId: options.shotId, html: next, via: 'shot-seconds' })
    return { updated: true }
  }
  return { updated: false, reason: `镜页没有 data-shot-seconds 声明：${options.shotId}` }
}

/** 读现有镜页（改稿前先看现在的版本）。 */
export async function readShot(options: {
  /** 项目磁盘目录（`registry.dirOf(projectId)`），见 `WriteShotOptions.projectDir`。 */
  readonly projectDir: string
  readonly projectId: string
  readonly shotId: string
}): Promise<{ readonly html: string; readonly data: string | undefined }> {
  assertSafeSegment('projectId', options.projectId)
  assertSafeSegment('shotId', options.shotId)
  const shotDir = webNativeShotDir(options.projectDir, options.shotId)
  const { readFile } = await import('node:fs/promises')
  const html = await readFile(join(shotDir, 'index.html'), 'utf8')
  let data: string | undefined
  try {
    data = await readFile(join(shotDir, 'data.json'), 'utf8')
  } catch {
    data = undefined
  }
  return { html, data }
}

/** 一镜在盘上的完整路径（供渲染工具拼 URL）。只做拼接，不做校验；`projectId` 只进 URL 不进盘路径。 */
export function shotPaths(projectDir: string, projectId: string, shotId: string): {
  readonly dir: string
  readonly htmlPath: string
  readonly dataPath: string
  /** 首次写入时脚手架落的样式变量表（WN-04 把它算成本地资产；渲染时由页面 `<link>` 引用）。 */
  readonly tokensPath: string
  readonly urlPath: string
} {
  const dir = webNativeShotDir(projectDir, shotId)
  return {
    dir,
    htmlPath: join(dir, 'index.html'),
    dataPath: join(dir, 'data.json'),
    tokensPath: join(dir, 'tokens.css'),
    // 与 S1 放行路由同形（`route.ts` 的 `ROUTE_WEB_NATIVE`）。
    urlPath: `/canvas-studio/web-native/${projectId}/${shotId}/index.html`,
  }
}

/** `readShotBindings` 的结果：三者至多出现一个（文件不存在 ⇒ 全空）。 */
export interface ShotBindingsOnDisk {
  /** 解析成功且是对象时的内容（直接喂给预检的 `bindings`）。 */
  readonly bindings?: Readonly<Record<string, unknown>>
  /** 文件在、但读不出来时的原因（直接喂给预检的 `bindingsError`）。 */
  readonly error?: string
  /** 文件字节数（回执用）。 */
  readonly bytes?: number
}

/**
 * 读镜目录里**盘上**的 `data.json`（CV-502 · S1：渲染前预检要看盘上真值）。
 *
 * 为什么渲染前要再读一遍：写入侧的预检对的是「这次传进来的 data」，而渲染注入
 * （`route.ts`）对的是盘上的文件。两者之间隔着整个改稿循环 —— 真机 2026-12-04 的
 * 会话里 agent 用脚本直改 `data.json` 41 步，占位文本入了片，渲染回执却写着「预检全过」。
 *
 * - 文件不存在 ⇒ 全空（有意的静态镜，不判）；
 * - 解析失败 / 不是对象 ⇒ 只回 `error`（渲染时必然注入不了）；
 * - 解析成功 ⇒ 回 `bindings`（WN-07 据此做键名对账，少键 = error，挡渲染）。
 */
export async function readShotBindings(dataPath: string): Promise<ShotBindingsOnDisk> {
  let text: string
  try {
    text = await readFile(dataPath, 'utf8')
  } catch {
    return {}
  }
  const name = basename(dataPath)
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch (cause) {
    return { error: `${name} 不是合法 JSON（${cause instanceof Error ? cause.message : String(cause)}）`, bytes: Buffer.byteLength(text) }
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { error: `${name} 的顶层必须是对象（收到${Array.isArray(parsed) ? '数组' : typeof parsed}）`, bytes: Buffer.byteLength(text) }
  }
  return { bindings: parsed as Record<string, unknown>, bytes: Buffer.byteLength(text) }
}

/**
 * 读镜页自己声明的画幅与时长（`data-canvas` / `html,body{width:..;height:..}` /
 * `data-shot-seconds`）。页面不存在时两字段都缺省（由调用方回退出厂值）。
 *
 * ## 为什么工具层必须用它来拼 shell URL
 *
 * shell 页把镜页 iframe 钉成 URL 里的 `?w=&h=`（`shell-page.ts`：H3 要求镜页视口等于画幅）。
 * 工具层若写死 `1920×1080`，竖屏镜（1080×1920）会被塞进一个横屏 iframe：镜页 `body`
 * 仍按自己声明的 1080×1920 排版，超出 iframe 视口的部分直接不可见 —— 而**几何断言照样过**
 * （它比的是 shell 的 innerWidth 与渲染计划的画幅），于是产出一支「下半截被裁掉」的片子，
 * 回执却写着「画幅 1920×1080」。这类错误只能靠「声明画幅两侧同源」来根除。
 */
export async function readShotDeclaration(options: {
  /** 项目磁盘目录（`registry.dirOf(projectId)`）。 */
  readonly projectDir: string
  readonly projectId: string
  readonly shotId: string
}): Promise<{
  readonly canvas?: { readonly width: number; readonly height: number }
  readonly shotSeconds?: number
  /** `data-open-black`（有意黑场声明理由）；未声明为 undefined。 */
  readonly openBlack?: string
}> {
  assertSafeSegment('projectId', options.projectId)
  assertSafeSegment('shotId', options.shotId)
  const doc = await loadHtmlDocument(shotPaths(options.projectDir, options.projectId, options.shotId).htmlPath)
  return {
    ...(doc.declaredCanvas === undefined ? {} : { canvas: doc.declaredCanvas }),
    ...(doc.declaredShotSeconds === undefined ? {} : { shotSeconds: doc.declaredShotSeconds }),
    ...(doc.declaredOpenBlack === undefined ? {} : { openBlack: doc.declaredOpenBlack }),
  }
}
