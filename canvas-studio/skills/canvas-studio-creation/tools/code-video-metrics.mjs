#!/usr/bin/env node
/**
 * code video 指标采集：把「一次 code video 创作会话花了多少、撞了多少次墙、成片质量如何」
 * 从人肉看日志变成一条命令。
 *
 * ## 为什么要有这个
 *
 * 2026-12-21 的 4 镜 30s 真机片，基线是「43.1 min / 97 次调用 / 13 次拒收」——
 * 这三个数字当时是**人工翻会话日志数出来的**，换一轮回归就得重新数一遍，数出来的口径
 * 还不一定一样。本工具给出**固定口径**的复算，并把「拒收」拆成可行动的分类：
 *
 * - `blockedSourceRead`：想读插件源码被拒（真机 2026-12-21 连撞 11 次的工具路径就错在这儿）
 * - `blockedBudget`：阶段预算 / 读分册上限拦截
 * - `blockedOther`：其它守卫拦截
 * - `failed`：工具真的执行失败（不是守卫拦的）
 *
 * 路径与配额达标与否，用 `code-video-check.mjs` 的同一套判据（复用其模型函数，
 * 两边口径必须一致，否则「质检说 PASS、指标说 FAIL」没法解释）。
 *
 * ## 用法
 *
 *   node skills/canvas-studio-creation/tools/code-video-metrics.mjs \
 *     --session ~/.videobuddy/sessions/<...>/session.v4.jsonl.zstd --project <项目目录>
 *   # 不给 --session：自动取 ~/.videobuddy/sessions 下最新的一份
 *   node skills/canvas-studio-creation/tools/code-video-metrics.mjs --json --out /tmp/metrics.json
 *   node skills/canvas-studio-creation/tools/code-video-metrics.mjs --baseline /tmp/metrics.json   # 对比上一轮
 *
 * 会话日志是**多帧 zstd**（每行一帧追加），Node 内置 zstd 只能解第一帧，
 * 所以这里走 `zstd -dc` CLI（与仓库既有基准脚本同一口径：ZSTD_BIN → PATH → /opt/miniconda3/bin/zstd）。
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkProject } from './code-video-check.mjs'

const HERE = fileURLToPath(new URL('.', import.meta.url))

/** 工具调用里「该出现在成片链路上的」关键工具（用于对比前后差异）。 */
export const KEY_TOOLS = [
  'write_storyboard',
  'tts_narration',
  'web_write_shot_html',
  'web_render_shot',
  'web_render_timeline',
  'bash',
  'read',
  'skill',
]

/** 读会话日志（.jsonl 直接读，.zstd 走 CLI 解压）。 */
export function readSessionText(path) {
  if (!path.endsWith('.zstd')) return readFileSync(path, 'utf8')
  const candidates = [process.env.ZSTD_BIN, 'zstd', '/opt/miniconda3/bin/zstd'].filter(Boolean)
  let lastError = ''
  for (const bin of candidates) {
    const result = spawnSync(bin, ['-dc', path], { encoding: 'utf8', maxBuffer: 512 * 1024 * 1024 })
    if (result.status === 0) return result.stdout
    lastError = `${bin}: ${result.error?.message ?? result.stderr?.slice(-200) ?? '未知错误'}`
  }
  throw new Error(`无法解压 ${path}（${lastError}）；可先手动 \`zstd -dc <file> > /tmp/session.jsonl\` 再传 .jsonl`)
}

/** 把一条工具结果文本归到拦截/失败分类。 */
export function classifyResult(text) {
  if (text.includes('⛔')) {
    if (text.includes('禁止读 canvas-studio 插件源码')) return 'blockedSourceRead'
    if (text.includes('预算') || text.includes('已达上限')) return 'blockedBudget'
    return 'blockedOther'
  }
  if (/^Error:|Error:\s/.test(text) || text.includes('\nError:')) return 'failed'
  return 'ok'
}

/**
 * 从会话日志算指标。
 *
 * 口径（固定，别改）：
 * - 墙钟 = `session.createdAt` → `turn/end`（含用户思考与审批等待，与真机基线 43.1 min 同口径）；
 * - 调用数 = `tool/call` 事件数；
 * - 拦截数 = 工具结果里带 `⛔` 的（按原因分类）。
 */
export function sessionMetrics(text) {
  const events = text.split('\n').filter((line) => line.trim() !== '').map((line) => {
    try {
      return JSON.parse(line)
    } catch {
      return null
    }
  }).filter((event) => event !== null)

  const session = events.find((event) => event.type === 'session')
  const turnEnd = [...events].reverse().find((event) => event.type === 'turn/end')
  const calls = events.filter((event) => event.type === 'tool/call')
  const results = events.filter((event) => event.type === 'tool/result')
  const steps = events.filter((event) => event.type === 'step/end')
  const userMessages = events.filter((event) => event.type === 'user/message')
  const compactions = events.filter((event) => event.type === 'compaction/start')

  const byName = {}
  for (const call of calls) {
    const name = call.data?.name ?? 'unknown'
    byName[name] = (byName[name] ?? 0) + 1
  }

  const blocked = { blockedSourceRead: 0, blockedBudget: 0, blockedOther: 0 }
  let failed = 0
  for (const result of results) {
    const body = (result.data?.message?.content ?? []).map((part) => part.text ?? '').join(' ')
    const kind = classifyResult(body)
    if (kind === 'ok') continue
    if (kind === 'failed') failed += 1
    else blocked[kind] += 1
  }
  const blockedTotal = blocked.blockedSourceRead + blocked.blockedBudget + blocked.blockedOther

  const startedAt = session?.createdAt ?? events[0]?.time ?? 0
  const endedAt = turnEnd?.time ?? events[events.length - 1]?.time ?? startedAt
  const wallClockMin = Math.round(((endedAt - startedAt) / 60000) * 100) / 100

  return {
    sessionId: session?.id ?? null,
    cwd: session?.cwd ?? null,
    agentPreset: session?.agentPreset ?? null,
    startedAt,
    endedAt,
    wallClockMin,
    toolCalls: calls.length,
    steps: steps.length,
    userMessages: userMessages.length,
    compactions: compactions.length,
    blocked,
    blockedTotal,
    failed,
    callsByTool: byName,
    keyTools: Object.fromEntries(KEY_TOOLS.map((name) => [name, byName[name] ?? 0])),
  }
}

/** 项目侧指标（模板种类 / 母题 / 空拍 / 交付卡），判据与质检工具同源。 */
export async function projectMetrics(projectDir) {
  if (projectDir === undefined || !existsSync(projectDir)) return null
  const report = await checkProject(projectDir, { frames: false })
  const templates = [...new Set(report.shots.map((shot) => shot.template))]
  const motifCounts = {}
  for (const shot of report.shots) {
    for (const [motif, count] of Object.entries(shot.motifs)) {
      if (count > 0) motifCounts[motif] = (motifCounts[motif] ?? 0) + 1
    }
  }
  return {
    root: report.root,
    shots: report.shots.length,
    seconds: Number(report.shots.reduce((sum, shot) => sum + shot.seconds, 0).toFixed(2)),
    templateKinds: templates.length,
    templates,
    motifShots: motifCounts,
    findings: report.summary,
    deliverable: report.card?.verdict?.deliverable === true,
    durationSec: report.card?.durationCheck?.actualDurationSec ?? null,
    loudnessLufs: report.card?.loudnessCheck?.measuredLufs ?? null,
    truePeakDbtp: report.card?.loudnessCheck?.measuredTruePeakDbtp ?? null,
  }
}

/** 找最新一份会话日志（~/.videobuddy/sessions 下按 mtime 取新）。 */
export function findLatestSession(root = join(homedir(), '.videobuddy', 'sessions')) {
  if (!existsSync(root)) return null
  let best = null
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name)
      if (!entry.isDirectory()) continue
      if (entry.name.startsWith('session-')) {
        for (const file of readdirSync(path)) {
          if (file.endsWith('.jsonl.zstd') || file.endsWith('.jsonl')) {
            const full = join(path, file)
            const mtime = statSync(full).mtimeMs
            if (best === null || mtime > best.mtime) best = { path: full, mtime }
          }
        }
      }
      walk(path)
    }
  }
  walk(root)
  return best?.path ?? null
}

/* ---------------------------------------------------------------------- 输出 */

export function formatMetrics(metrics) {
  const lines = []
  const session = metrics.session
  if (session !== null) {
    lines.push('会话指标')
    lines.push(`  墙钟：${session.wallClockMin} min（createdAt → turn/end）`)
    lines.push(`  工具调用：${session.toolCalls} 次 · 模型步：${session.steps} · 压缩：${session.compactions}`)
    lines.push(`  拦截：${session.blockedTotal} 次（禁读源码 ${session.blocked.blockedSourceRead} · 预算/上限 ${session.blocked.blockedBudget} · 其它 ${session.blocked.blockedOther}）`)
    lines.push(`  工具执行失败：${session.failed} 次`)
    lines.push(`  关键工具：${Object.entries(session.keyTools).map(([name, count]) => `${name} ${count}`).join(' · ')}`)
  }
  const project = metrics.project
  if (project !== null) {
    lines.push('')
    lines.push('成片指标')
    lines.push(`  镜：${project.shots} · 总时长 ${project.seconds}s · 模板种类 ${project.templateKinds}（${project.templates.join(' / ')}）`)
    const motifs = Object.entries(project.motifShots)
    lines.push(`  母题分布：${motifs.length === 0 ? '无' : motifs.map(([motif, count]) => `${motif} ${count} 镜`).join(' · ')}`)
    lines.push(`  质检：FAIL ${project.findings.fail} · WARN ${project.findings.warn}`)
    lines.push(`  交付：deliverable=${String(project.deliverable)} · 时长 ${project.durationSec ?? '-'}s · 响度 ${project.loudnessLufs ?? '-'} LUFS / 真峰 ${project.truePeakDbtp ?? '-'} dBTP`)
  }
  return lines.join('\n')
}

/** 与上一轮指标逐项对比（用于回归：快了还是慢了、拒收少了没）。 */
export function diffMetrics(current, baseline) {
  const rows = []
  const compare = (label, a, b, unit = '') => {
    if (a === undefined || b === undefined || a === null || b === null) return
    const delta = Number((a - b).toFixed(2))
    rows.push({ 指标: label, 本轮: `${a}${unit}`, 基线: `${b}${unit}`, 差值: `${delta > 0 ? '+' : ''}${delta}${unit}` })
  }
  const cur = current.session ?? {}
  const base = baseline.session ?? {}
  compare('墙钟(min)', cur.wallClockMin, base.wallClockMin)
  compare('工具调用', cur.toolCalls, base.toolCalls)
  compare('拦截总数', cur.blockedTotal, base.blockedTotal)
  compare('禁读源码拦截', cur.blocked?.blockedSourceRead, base.blocked?.blockedSourceRead)
  compare('工具失败', cur.failed, base.failed)
  for (const name of KEY_TOOLS) compare(name, cur.keyTools?.[name], base.keyTools?.[name])
  const curProject = current.project ?? {}
  const baseProject = baseline.project ?? {}
  compare('模板种类', curProject.templateKinds, baseProject.templateKinds)
  compare('质检 FAIL', curProject.findings?.fail, baseProject.findings?.fail)
  return rows
}

/* ---------------------------------------------------------------------- CLI */

async function main() {
  const args = process.argv.slice(2)
  const argOf = (name, fallback) => {
    const i = args.indexOf(name)
    return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : fallback
  }
  const usage = '用法：node skills/canvas-studio-creation/tools/code-video-metrics.mjs [--session <session.v4.jsonl.zstd>] [--project <项目目录>] [--json] [--out <file>] [--baseline <file>]'
  if (args.includes('--help') || args.includes('-h')) {
    console.log(usage)
    return
  }
  let sessionPath = argOf('--session', '')
  if (sessionPath === '') {
    sessionPath = findLatestSession() ?? ''
    if (sessionPath === '') {
      console.error(usage)
      console.error('找不到会话日志：--session 给一份，或确认 ~/.videobuddy/sessions 存在')
      process.exit(1)
    }
  }
  const projectDir = argOf('--project', '')
  const metrics = {
    session: sessionMetrics(readSessionText(resolve(sessionPath))),
    project: projectDir === '' ? null : await projectMetrics(resolve(projectDir)),
  }
  metrics.sessionPath = resolve(sessionPath)

  const baselinePath = argOf('--baseline', '')
  if (baselinePath !== '') {
    const baseline = JSON.parse(await readFile(resolve(baselinePath), 'utf8'))
    const rows = diffMetrics(metrics, baseline)
    if (args.includes('--json')) {
      console.log(JSON.stringify({ ...metrics, diff: rows }, null, 2))
    } else {
      console.log(formatMetrics(metrics))
      console.log('')
      console.log(`与基线 ${baselinePath} 对比：`)
      for (const row of rows) console.log(`  ${row.指标}：本轮 ${row.本轮} · 基线 ${row.基线} · 差 ${row.差值}`)
    }
  } else if (args.includes('--json')) {
    console.log(JSON.stringify(metrics, null, 2))
  } else {
    console.log(formatMetrics(metrics))
  }

  const outPath = argOf('--out', '')
  if (outPath !== '') await writeFile(resolve(outPath), `${JSON.stringify(metrics, null, 2)}\n`, 'utf8')
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main()
}
