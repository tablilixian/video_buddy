/**
 * 创作会话「禁读插件源码」守卫（P0-1）。
 *
 * ## 为什么需要它
 *
 * 2026-12-15 真机创作会话（session-88feed01，「为什么水结冰后冰块里有气泡」）里，模型
 * 为了搞清 `tts_narration` 返回结构 / `web_render_timeline.narrations.path` 从哪来，
 * **34 分钟、43 步、46 次 bash 几乎全部在读 `canvas-studio/src`**，`write_storyboard`
 * 一次都没调。文档里写了「不要 grep 源码」，但只要源码可读、且模型认为「查清楚再写」
 * 更稳妥，它就一定会去读。
 *
 * 所以把「不读源码」变成代码事实：在 `tools/pre-execute` 上对**创作会话**
 * （`agentPreset === 'canvas'`）的文件读取 / shell 工具做 deny，并指向真正的契约入口
 * `skills/canvas-studio-creation/references/tool-contracts.md`。判据只拦插件自身的实现
 * 目录（`src` / `lib` / `scripts` / `tests` / `docs`）与包根目录；`skills/` 下的分册读取
 * 必须放行（那是模型被要求读的知识）。
 *
 * 非创作会话（开发 / 排查插件本身的会话）不受影响。
 */

/** 拒收回执正文（唯一出处：门禁与真机回执都引它）。 */
export const SOURCE_READ_REJECT_TEXT = [
  '⛔ 已拒绝：创作会话禁止读 canvas-studio 插件源码（`src/` / `lib/` / `scripts/` / `tests/` / `docs/`）。',
  '原因：参数名、返回结构、落盘路径这些契约**已经在 skill 分册里写全**；读实现会得出过时或片面的用法，',
  '且真机实测这会吃掉 30+ 分钟（session-88feed01：34 分钟、46 次 bash 全在读源码，故事板一个字没写）。',
  '替代做法（按顺序）：',
  '· 工具参数 / 返回字段 / 音频路径 → 读 `skills/canvas-studio-creation/references/tool-contracts.md`；',
  '· 高频症状与修法 → 读 `skills/canvas-studio-creation/references/quick-reference.md`；',
  '· 预检失败 → 看 `web_write_shot_html` 回执里点名的 WN 规则，就地改 HTML 再写一次；',
  '· 分册里确实没写的契约，先按已知字段调用一次，用工具回执的报错来纠正，不要翻实现。',
  '说明：用户数据目录 `~/.videobuddy/canvas-studio/`（如 `projects.json`）与 `skills/` 分册**可以读**，本拒绝只针对插件实现目录；',
  '项目元信息路径以 system prompt「VideoBuddy 当前阶段」小节给出的为准。',
].join('\n')

/** 会「读文件 / 跑命令」的工具名（上游原生工具用 `file_path` / `command` / `pattern`）。 */
const PROBE_TOOLS = new Set([
  'bash', 'shell', 'read', 'glob', 'grep', 'write', 'edit', 'multi_edit', 'ls',
])

/** 插件实现目录（任一 checkout 的 `canvas-studio` 包内）。 */
const SOURCE_PATH_RE = /canvas-studio\/(?:src|lib|scripts|tests|docs)(?=[/\s"'`]|$)/u

/**
 * 直接 `cd` 进某个 canvas-studio 包根（没带 `/skills/` 时就是去读实现）。
 * 边界含引号：工具入参 JSON.stringify 后命令是 `"command":"cd …"`，`cd` 前面是引号。
 *
 * 2026-12-22（真机 session-603d7fe5）：用户数据目录 `~/.videobuddy/canvas-studio/`
 * 与插件包根同名，`cd ~/.videobuddy/canvas-studio; python3 … projects.json` 被误判成
 * 「去读插件根」而拒收——它读的是项目元信息（`toolchain.md` 指定的合法事实源）。
 * 所以路径里含 `.videobuddy` 的一律不算插件根。
 */
const PLUGIN_CD_RE = /(?:^|[\s;&|"'])cd\s+(?!\S*\.videobuddy[\\/])[^\s;&|"']*canvas-studio(?=[\s;&|"']|$)/u

export interface SourceProbeOptions {
  /** 仅创作会话生效（会话 header 的 `agentPreset === 'canvas'`）。 */
  readonly creationSession: boolean
  /** 插件包根目录（运行时由模块位置反推）；用于拦任意子路径的源码读取。 */
  readonly pluginRoot?: string
}

export interface SourceProbeVerdict {
  /** true ⇒ 在派发前拒掉。 */
  readonly block: boolean
  /** 拒收时给模型看的原因（放行时为空串）。 */
  readonly reason: string
}

const ALLOW: SourceProbeVerdict = { block: false, reason: '' }

/** 把工具入参拍平成可搜索文本（bash 的 command / read 的 file_path / grep 的 pattern 都在里面）。 */
function haystackOf(args: unknown): string {
  if (typeof args === 'string') return args
  try {
    return JSON.stringify(args ?? {})
  } catch {
    return ''
  }
}

/**
 * 判一次工具调用要不要拒（纯函数，可单测）。
 *
 * 放行口径：
 * - 非创作会话一律放行（开发插件本身的会话不受影响）；
 * - 非文件 / shell 工具放行；
 * - 只读 `skills/` 下分册的调用放行（模型被要求读这些知识）。
 */
export function judgeSourceProbe(name: string, args: unknown, options: SourceProbeOptions): SourceProbeVerdict {
  if (!options.creationSession) return ALLOW
  if (!PROBE_TOOLS.has(name)) return ALLOW
  const haystack = haystackOf(args)
  if (haystack === '') return ALLOW

  // CV-529：`cd ".../canvas-studio/skills" && …`（cd 到 skills 目录本身、命令里没有 `skills/`）
  // 曾因正则要求尾斜杠被误判成读插件根而拒收（用例 2 连撞 4 次）。`skills` 作为路径末段
  // 也要认（后接 `/`、引号、空白、行尾或 shell 分隔符；JSON 序列化后引号前带反斜杠）。
  // 2026-12-22（session-603d7fe5）：`cd .../canvas-studio/skills; grep …` 因 `;` 不在
  // 尾随字符集里又被误拒，补上 `;&|)>`。
  const refsSkills = /\/skills(?:\/|\\?["'\s;&|)>]|$)/u.test(haystack)
  const hitsSourceDir = SOURCE_PATH_RE.test(haystack)
  const root = options.pluginRoot ?? ''
  const hitsPluginRoot = root !== '' && haystack.includes(root) && !refsSkills
  const hitsPluginCd = PLUGIN_CD_RE.test(haystack) && !refsSkills
  if (hitsSourceDir || hitsPluginRoot || hitsPluginCd) {
    return { block: true, reason: SOURCE_READ_REJECT_TEXT }
  }
  return ALLOW
}
