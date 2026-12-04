/**
 * 上游 CLI 的**执行拒绝**（CV-500 · B5-4）。
 *
 * ## 为什么「写进文档」不够
 *
 * 适配器（`skills/hyperframes-mechanics`）里已经写明「上游 CLI 在本仓不存在，51 个动作
 * 一律不可执行，遥测一条都不发」。但文档是**建议**：模型完全可以绕过 skill，直接对着
 * bash 敲 `npx hyperframes render`。它甚至不会被判成错误 —— `npx` 会真的去装那个包、
 * 真的去跑，然后真的把使用数据发到我们无权决定的端点。
 *
 * 所以「不执行」必须成为**代码事实**：在 `tools/pre-execute` 这道水上把命令拒掉，并回执
 * 替代做法。拒绝发生在派发之前 ⇒ 命令根本没被执行，也不会产生任何下载与外发。
 *
 * ## 判据为什么按「命令段 + 命令词」判，而不是搜子串
 *
 * 第一版是拿正则在整个命令串里搜 `npx … hyperframes`，当场就把
 * `grep -rn "npx hyperframes" docs/` 拒了 —— 那是**人**在查「哪里提到了它」。把观察也拦掉，
 * 排查直接做不了，守卫就变成噪声源（本项目对这种「宽判据守卫」有明确纪律）。
 *
 * 现在的口径：先按 `;` / `&&` / `||` / `|` / 换行切成**命令段**，每段剥掉开头的环境变量
 * 赋值与 `cd`，再看**这段的命令词**是不是 `npx` / `npm` / `pnpm` / `yarn` / `bunx` /
 * `hyperframes` 本身。`grep` / `cat` / `git` / `rg` 这些命令词下出现的同名文本一律放行。
 */

/** 拒收回执正文（唯一出处：门禁与真机回执都引它）。 */
export const UPSTREAM_CLI_REJECT_TEXT = [
  '⛔ 已拒绝：本环境不执行上游 hyperframes CLI（`npx hyperframes …` / `npm i …hyperframes` / 直接调 `hyperframes …`）。',
  '原因有两条，都不是「暂时不支持」：',
  '① 它会把使用数据发到我们无权决定的第三方端点（其 skill 文本默认「开跑前先上报一次」）；',
  '② 它做的那几件事本仓都有自己的实现，跑它只会产出**第二套**产物，与画布、托盘、响度闸全都对不上。',
  '替代做法（只用本仓工具，别再试 CLI）：',
  '· 渲一镜 → `web_render_shot`；多镜拼接 → `web_render_timeline`；页面对规则预检 → `web_write_shot_html` 写入回执；',
  '· 拖帧看构图 → `web_preview_open`；',
  '· 想知道上游怎么做（只是查资料，不执行）→ 读 `skills/hyperframes-mechanics/` 的路由表。',
  '如果你确实需要上游某个**能力**（不是它的命令），说清是哪一件，我们去本仓找等价路径或补工具。',
].join('\n')

/** 上游包名（含 scoped 形态）。 */
const PKG = /^(?:@heygen\/)?hyperframes(?:@[\w.^~*/-]+)?$/u

/** 「这条命令就是要跑上游 CLI」的命令词。 */
const WRAPPER_COMMANDS = new Set(['npx', 'npm', 'pnpm', 'yarn', 'bunx', 'bun'])

/** 需要剥掉再看下一个词的「前置命令」（它们不改变后面跑的是什么）。 */
const TRANSPARENT_COMMANDS = new Set(['sudo', 'time', 'command', 'exec', 'env', 'nohup', 'nice'])

/** 包管理器里「会跑起来」的子命令（`npm ci` 之类不算 —— 那只是装依赖）。 */
const RUN_SUBCOMMANDS = new Set(['i', 'install', 'add', 'exec', 'x', 'dlx', 'create'])

/** shell 里「后面是命令串」的形态，需要递归判。 */
const SHELL_COMMANDS = new Set(['bash', 'sh', 'zsh'])

/** 含这些 shell 元字符就切段（引号内的切分只能是近似：`echo "a;b"` 会被多切一段，但每段命令词都不是 wrappers，不影响结论）。 */
const SEGMENT_BREAK = /&&|\|\||[;|\n]/u

/** 剥掉 `VAR=value` 形式的赋值（含 `export` 前缀）。 */
function stripAssignments(tokens: readonly string[]): string[] {
  let index = 0
  while (index < tokens.length) {
    const token = tokens[index]
    if (token === undefined) break
    if (token === 'export') { index += 1; continue }
    if (/^[A-Za-z_][A-Za-z0-9_]*=/u.test(token)) { index += 1; continue }
    break
  }
  return tokens.slice(index)
}

/** 命令词归一：取 basename，去引号。 */
function commandWord(token: string): string {
  const bare = token.replace(/^['"]|['"]$/gu, '')
  const base = bare.includes('/') ? bare.slice(bare.lastIndexOf('/') + 1) : bare
  return base
}

/** 这一段是否在跑上游 CLI。 */
function segmentRunsUpstream(tokens: readonly string[]): boolean {
  const index = tokens.findIndex((token: string) => !/^[A-Za-z_][A-Za-z0-9_]*=/u.test(token) && token !== 'export')
  const head = tokens[index]
  if (head === undefined) return false
  const word = commandWord(head)
  const rest = tokens.slice(index + 1)

  if (WRAPPER_COMMANDS.has(word)) {
    // npx 的标志（-y / --yes / -p …）跳过，看见包名就判。
    const args = rest.filter((token: string) => !token.startsWith('-'))
    const sub = args[0]?.replace(/^['"]|['"]$/gu, '') ?? ''
    if (word === 'npx' || word === 'bunx') return args.some((arg: string) => PKG.test(arg.replace(/^['"]|['"]$/gu, '')))
    if (!RUN_SUBCOMMANDS.has(sub)) return false
    return args.slice(1).some((arg: string) => PKG.test(arg.replace(/^['"]|['"]$/gu, '')))
  }

  if (word === 'hyperframes') return true
  // `./node_modules/.bin/hyperframes render`：命令词就是包名（带前缀时 basename 已归一）。
  if (head.includes('node_modules/.bin/') && word.startsWith('hyperframes')) return true

  if (SHELL_COMMANDS.has(word)) {
    // `bash -c "npx hyperframes render"`：递归判内层字符串。
    const cIndex = rest.findIndex((token: string) => token === '-c')
    if (cIndex >= 0 && rest[cIndex + 1] !== undefined) {
      return judgeCommandText(rest.slice(cIndex + 1).join(' ').replace(/^['"]|['"]$/gu, ''))
    }
    return false
  }

  if (TRANSPARENT_COMMANDS.has(word)) return segmentRunsUpstream(rest)
  return false
}

/** 命令串里是否有一处在跑上游 CLI。 */
function judgeCommandText(command: string): boolean {
  const lines = command.split('\n').filter((line: string) => !/^\s*#/u.test(line))
  for (const line of lines) {
    for (const segment of line.split(SEGMENT_BREAK)) {
      const tokens = stripAssignments(segment.trim().split(/\s+/u).filter((token: string) => token !== ''))
      if (tokens.length === 0) continue
      if (segmentRunsUpstream(tokens)) return true
    }
  }
  return false
}

export interface BashPolicyVerdict {
  /** true ⇒ 在派发前拒掉。 */
  readonly block: boolean
  /** 拒收时给模型看的原因（放行时为空串）。 */
  readonly reason: string
}

const ALLOW: BashPolicyVerdict = { block: false, reason: '' }

/**
 * 判一次工具调用要不要拒（纯函数）。
 *
 * 只认 `bash`（含常见别名 `shell`）：别的工具没有「跑任意命令」这个面。
 */
export function judgeBashCommand(name: string, args: unknown): BashPolicyVerdict {
  if (name !== 'bash' && name !== 'shell') return ALLOW
  if (args === null || typeof args !== 'object') return ALLOW
  const command = (args as Record<string, unknown>)['command']
  if (typeof command !== 'string' || command.trim() === '') return ALLOW
  return judgeCommandText(command) ? { block: true, reason: UPSTREAM_CLI_REJECT_TEXT } : ALLOW
}
