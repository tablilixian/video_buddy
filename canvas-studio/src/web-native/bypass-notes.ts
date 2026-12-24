/**
 * 「绕过成片管线」的回执提示（CV-502 · S4；拍板 D2：**第一轮只提示不拦截**）。
 *
 * ## 病灶（真机 2026-12-04，会话 ca6489da）
 *
 * 工具齐全，`web_render_timeline` 全会话 0 次调用：拼片、逐镜排旁白、混音、响度归一化
 * 全是 agent 在 bash 里手写 ffmpeg（21 步），最后用 `attach_canvas_asset` 把成片登记上画布。
 * 于是产品里现成的闸一道都没经过 —— 交付真峰 −1.5 dBTP（超过 ≤ −2 的红线）、
 * 未决项无处记录、成片与分镜没有血缘。此前对这两条路零提示：`bash-policy.ts` 只拦
 * 上游 hyperframes CLI，`attach_canvas_asset` 不感知路线。
 *
 * ## 为什么只提示
 *
 * 拦截会误伤：裁图、抽帧、探测都是正当的 ffmpeg 用法；混排片的整片本来就不走 timeline。
 * 提示挂在**工具成功返回之后**（`tools/execute` 环绕），命令照跑、产物照落，只在回执尾部
 * 多一行「你在绕路，正路是什么」。
 *
 * ## 探测判据刻意偏窄
 *
 * 只认三件明确的事：`-f concat` 解复用器、滤镜图里的 `concat=`、音频滤镜 `amix` / `amerge` /
 * `adelay` / `loudnorm`，外加「≥2 路输入 + `-map`」这种手工封装。只测量不产出的命令
 * （输出 `-f null`）不算。宁可漏提示，也不给裁图、抽帧、ffprobe 加噪声。
 * 判据拿真机 2026-12-04 会话的 138 条 bash 命令校准过（手工拼片 / 混音 / 封装 19 步全部命中；
 * 同一条手工链上另有 3 条不提示：2 条纯测量、1 条对混音结果做单输入增益 + 限幅 —— 它前后
 * 两步都已命中；其余 116 条抽帧 / 裁图 / ffprobe / 静音检测 / 读写文件零误报）—— 样本进了
 * `tests/web-native-bypass-notes.test.mjs`。
 * 看不进脚本内部（`python3 mix.py`）—— 那是 N5（脚本化改稿通道）的事，不在这里假装能判。
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

/** 一个项目与「成片管线」相关的事实（全部读盘，无内存态）。 */
export interface PipelineFacts {
  /** `web-native/<shotId>/index.html` 的数量。 */
  readonly shotCount: number
  /** 项目里已有 Remotion 的 `build/manifest.json`（混排 / Remotion 路线 ⇒ 整片由拼装层拼）。 */
  readonly hasManifest: boolean
  /** `deliver/card.json` 记着一次 web-native 路线的交付（= 走过 `web_render_timeline`）。 */
  readonly hasWebNativeDelivery: boolean
}

const PIPELINE_EXIT = '零重编码拼接 + 自动响度校正（−16 LUFS / 真峰目标 −2 dBTP，交付闸 −1.5 dBTP，复测的是编码后成片）'
  + ' + 交付卡（deliver/final.mp4 + card.json）+ 未决项登记'
const PIPELINE_COST = '手工拼的成片这些闸一道都不经过（真机 2026-12-04：交付真峰 −1.5 dBTP 超标、未决项无处记录）'

/** 读项目目录，汇总管线事实。目录不存在 / 读不了 ⇒ 全零（= 不判，不抛）。 */
export function readPipelineFacts(projectDir: string): PipelineFacts {
  let shotCount = 0
  try {
    const webNativeDir = join(projectDir, 'web-native')
    if (existsSync(webNativeDir)) {
      for (const entry of readdirSync(webNativeDir, { withFileTypes: true })) {
        if (entry.isDirectory() && existsSync(join(webNativeDir, entry.name, 'index.html'))) shotCount += 1
      }
    }
  } catch {
    shotCount = 0
  }
  return {
    shotCount,
    hasManifest: existsSync(join(projectDir, 'build', 'manifest.json')),
    hasWebNativeDelivery: ['web-native', 'mixed'].includes(deliveryRouteOf(projectDir) ?? ''),
  }
}

/** 交付卡上的路线标注（`deliverable.ts` 的 `DeliveryCard.route.label`）；没有卡 / 读不出 ⇒ undefined。 */
function deliveryRouteOf(projectDir: string): string | undefined {
  try {
    const card = JSON.parse(readFileSync(join(projectDir, 'deliver', 'card.json'), 'utf8')) as { route?: { label?: unknown } }
    return typeof card?.route?.label === 'string' ? card.route.label : undefined
  } catch {
    return undefined
  }
}

// ── bash：ffmpeg 手工拼片 / 混音 ──

const ASSIGNMENT = /^(?:export\s+)?[A-Za-z_][A-Za-z0-9_]*=/u
const TRANSPARENT = new Set(['sudo', 'time', 'command', 'exec', 'env', 'nohup', 'nice'])
const SHELLS = new Set(['bash', 'sh', 'zsh'])
/** 明确的拼片 / 混音形态（见文件头「探测判据刻意偏窄」）。 */
const ASSEMBLY_PATTERN = /(?:^|\s)-(?:f|fmt)\s+concat\b|\bconcat=|\b(?:amix|amerge|adelay|loudnorm)\b/u
/** 输出到空设备 = 只测量不产出（`loudnorm=print_format=… -f null -`、`silencedetect` 探静音）。 */
const MEASUREMENT_PATTERN = /(?:^|\s)-(?:f|fmt)\s+null(?:\s|$)/u

function commandWord(token: string): string {
  const bare = token.replace(/^['"]|['"]$/gu, '')
  const base = bare.includes('/') ? bare.slice(bare.lastIndexOf('/') + 1) : bare
  return base.replace(/\.exe$/u, '')
}

/**
 * 按命令分隔符切段，**引号内的 `;` / `|` / `&` / 换行不切**。
 *
 * ffmpeg 的滤镜图天然带这些字符，而且经常跨行写在引号里
 * （`-filter_complex "[1:a]adelay=0|0[a1];` ⏎ `[a1][2:a]amix=…"`）；按字符硬切会把一条命令
 * 劈成几段，`concat=` / `amix` 落在「命令词不是 ffmpeg」的碎片段里，于是漏判。
 * 行首 `#` 开头的是注释，整行跳过。
 */
function splitSegments(text: string): string[] {
  const segments: string[] = []
  let current = ''
  let quote: string | null = null
  /** 是否还在段首（只遇到过空白）：只有这时 `#` 才算注释。 */
  let segmentStart = true
  let commented = false
  for (let index = 0; index < text.length; index += 1) {
    const char = text.charAt(index)
    if (quote !== null) {
      current += char
      if (char === quote) quote = null
      continue
    }
    if (commented) {
      if (char === '\n') {
        commented = false
        segments.push(current)
        current = ''
      }
      continue
    }
    if (segmentStart) {
      if (char === ' ' || char === '\t' || char === '\r') continue
      if (char === '#') {
        commented = true
        continue
      }
      segmentStart = false
    }
    if (char === '"' || char === "'") {
      quote = char
      current += char
      continue
    }
    const two = text.slice(index, index + 2)
    if (two === '&&' || two === '||') {
      segments.push(current)
      current = ''
      segmentStart = true
      index += 1
      continue
    }
    if (char === ';' || char === '|' || char === '\n') {
      segments.push(current)
      current = ''
      segmentStart = true
      continue
    }
    current += char
  }
  segments.push(current)
  return segments
}

/**
 * 一条 ffmpeg 的参数是不是在手工拼片 / 混音。三件事任中其一：
 *
 * 1. 明确的拼片 / 混音词：`-f concat` 解复用器、滤镜图里的 `concat=`、`amix` / `amerge` /
 *    `adelay` / `loudnorm`；
 * 2. **手工封装**：≥2 路输入 + `-map` 挑流 —— 把音轨贴到画面上，正是 timeline 的 mux 阶段
 *    做的事（真机 2026-12-04：`ffmpeg -i video-only.mp4 -i mix-ok.wav -map 0:v -map 1:a …`，
 *    一个滤镜词都没有）；
 * 3. 排除**只测量不产出**的命令（输出 `-f null`）—— 那是在量响度 / 探静音，不是在拼。
 */
function isAssemblyArgs(args: readonly string[]): boolean {
  const text = args.join(' ')
  if (MEASUREMENT_PATTERN.test(text)) return false
  if (ASSEMBLY_PATTERN.test(text)) return true
  const inputs = args.filter((token) => token === '-i').length
  return inputs >= 2 && args.includes('-map')
}

function segmentIsAssembly(tokens: readonly string[]): boolean {
  const first = tokens.findIndex((token) => !ASSIGNMENT.test(token))
  if (first < 0) return false
  const word = commandWord(tokens[first] as string)
  const rest = tokens.slice(first + 1)
  if (word === 'ffmpeg') return isAssemblyArgs(rest)
  if (TRANSPARENT.has(word)) {
    // `nice -n 5 ffmpeg …` / `env FOO=1 ffmpeg …`：剥掉前置命令自己的选项与赋值再看。
    const tail = [...rest]
    while (tail.length > 0 && (tail[0]!.startsWith('-') || ASSIGNMENT.test(tail[0]!) || /^\d+(?:\.\d+)?$/u.test(tail[0]!))) tail.shift()
    return segmentIsAssembly(tail)
  }
  if (SHELLS.has(word)) {
    // `bash -c "ffmpeg -f concat …"`：递归判内层命令串。
    const cIndex = rest.findIndex((token) => token === '-c')
    return cIndex >= 0 && rest[cIndex + 1] !== undefined
      ? isManualAssemblyCommand(rest.slice(cIndex + 1).join(' ').replace(/^['"]|['"]$/gu, ''))
      : false
  }
  return false
}

/**
 * 这条 bash 命令里有没有一处 ffmpeg 在手工拼片 / 混音（纯函数）。
 *
 * 先把行尾反斜杠续行接回来（真机命令都是 `-i a.wav \` 换行 `-i b.wav \` 的长命令），
 * 再按命令分隔符切段 —— **引号外的换行才算分隔**：滤镜图经常不带反斜杠、直接跨行写在
 * 引号里，按行硬切会把一条 ffmpeg 劈成「有命令词没滤镜词」+「有滤镜词没命令词」两截而漏判。
 * 每段只看**这一段的命令词**是不是 ffmpeg —— `grep "ffmpeg -f concat"`、`echo amix` 这类
 * 「提到它」的命令一律不算（与 `bash-policy.ts` 的「命令段 + 命令词」同一套纪律：
 * 宽判据的守卫是噪声源）。
 */
export function isManualAssemblyCommand(command: string): boolean {
  for (const segment of splitSegments(command.replace(/\\\r?\n/gu, ' '))) {
    const tokens = segment.trim().split(/\s+/u).filter((token) => token !== '')
    if (tokens.length === 0) continue
    if (segmentIsAssembly(tokens)) return true
  }
  return false
}

/** bash 回执尾部的提示；项目没有 web-native 镜页 ⇒ null（Remotion 项目手写 ffmpeg 另有 `compose_video` 的闸管）。 */
export function bashAssemblyNote(facts: PipelineFacts): string | null {
  if (facts.shotCount === 0) return null
  const exit = facts.hasManifest
    ? '混排 / Remotion 片的整片请走 `compose_video`（拼装层统一拼，响度与交付闸都在那里）'
    : '成片请走 `web_render_timeline({ shotIds, narrationPath?, bgmPath? })`'
  return `⚠ 这条命令在用 ffmpeg 手工拼片 / 混音 —— 本项目是 web-native 路线（${String(facts.shotCount)} 镜 HTML），${exit}：${PIPELINE_EXIT}。`
    + `${PIPELINE_COST}。只抽帧、裁图、探测不受影响。`
}

// ── attach_canvas_asset：登记一支「不是工具拼出来的」成片 ──

/**
 * 登记成片时的提示；不满足「web-native 项目 + 整片级视频 + 没走过 timeline」⇒ null。
 *
 * - 逐镜产物（带 `shotRefs`）不提示：那是素材，本来就该登记进托盘；
 * - 图片 / 音频不提示；
 * - `deliver/card.json` 已有 web-native 交付 ⇒ 不提示（timeline 自己的产物再登记上画布是正当用法）。
 */
export function attachFilmBypassNote(facts: PipelineFacts, input: { readonly kind: string; readonly bound: boolean }): string | null {
  if (facts.shotCount === 0 || input.kind !== 'video' || input.bound || facts.hasWebNativeDelivery) return null
  return `⚠ 已登记，但这支成片不是工具拼出来的：本项目是 web-native 路线（${String(facts.shotCount)} 镜 HTML），`
    + '而 `deliver/card.json` 里还没有一次 web-native 交付 —— 也就是没走过 `web_render_timeline`。'
    + `手工拼的成片没有${PIPELINE_EXIT}。`
    + '改用 `web_render_timeline({ shotIds: [...], narrationPath?, bgmPath? })` 一次完成拼片、混音、响度与交付；'
    + '已渲的镜会被复用，不会重渲。'
}
