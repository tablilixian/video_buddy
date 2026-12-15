/**
 * 「不要 `cd` 进项目子目录（web-native）再 ls/mv」守卫（2026-12-15，session-3db418cc 真机）。
 *
 * 真机两条命令 —— `cd "<项目>/web-native" && ls -la …` 与 `cd "<项目>/web-native" && mv s1-sh1 S1-Sh1 …`
 * —— 在持久 bash（PTY）里都跑到 120s 超时（空耗 246 秒工具时间）；而同一会话里从 cwd
 * 用相对路径的 `ls -1 web-native` / `mv web-native/s1-sh1 web-native/S1-Sh1` 0 秒完成。
 * 会话 cwd 本来就是项目根，没有理由先 `cd` 进子目录。
 *
 * 这里把该经验固化成派发前的拒收：创作会话里出现 `cd …/web-native` 就拒掉并给出
 * 相对路径写法（不执行命令，零耗时）。非创作会话不受影响（开发 / 排查插件时仍可自由 cd）。
 */

/** 拒收回执正文（唯一出处：门禁与单测都引它）。 */
export const WORKDIR_CD_REJECT_TEXT = [
  '⛔ 已拒绝：不要 `cd` 进项目子目录（`web-native`）再执行命令 —— 真机两条 `cd "<项目>/web-native" && ls/mv`',
  '都在持久 bash 里 120s 超时（空耗 4 分钟）；会话 cwd 就是项目根，直接用相对路径即可：',
  '· 看目录：`ls -1 web-native`；看某镜：`ls -la web-native/S1-Sh1`；',
  '· 改名：`mv web-native/s1-sh1 web-native/S1-Sh1`（但镜号应与故事板逐字一致，`web_write_shot_html` 会直接校验，通常不需要改名）。',
].join('\n')

export interface WorkdirCdOptions {
  readonly creationSession: boolean
}

export interface WorkdirCdVerdict {
  readonly block: boolean
  readonly reason: string
}

const ALLOW: WorkdirCdVerdict = { block: false, reason: '' }

/** 命令串里所有 `cd` 目标（支持带空格/中文的双引号与单引号路径）。 */
export function cdTargetsOf(command: string): string[] {
  const targets: string[] = []
  const re = /(?:^|[;&|(\n]\s*)cd\s+(?:"([^"]*)"|'([^']*)'|([^\s;&|)]+))/gu
  for (const match of command.matchAll(re)) {
    const target = (match[1] ?? match[2] ?? match[3] ?? '').trim()
    if (target !== '') targets.push(target)
  }
  return targets
}

/** 目标是不是 web-native 目录（相对 `web-native` / `./web-native` 或绝对路径以 `/web-native` 结尾）。 */
function isWebNativeTarget(target: string): boolean {
  const normalized = target.replace(/\/+$/u, '')
  return normalized === 'web-native' || normalized.endsWith('/web-native')
}

/** 判一条命令要不要拒（纯函数，可单测）。 */
export function judgeWebNativeCd(name: string, args: unknown, options: WorkdirCdOptions): WorkdirCdVerdict {
  if (!options.creationSession) return ALLOW
  if (name !== 'bash' && name !== 'shell') return ALLOW
  if (args === null || typeof args !== 'object') return ALLOW
  const command = (args as Record<string, unknown>)['command']
  if (typeof command !== 'string' || command.trim() === '') return ALLOW
  return cdTargetsOf(command).some(isWebNativeTarget)
    ? { block: true, reason: WORKDIR_CD_REJECT_TEXT }
    : ALLOW
}
