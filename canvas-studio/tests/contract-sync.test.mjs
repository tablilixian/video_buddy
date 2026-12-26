/**
 * P2-3：契约卡与源码一致性检查（字段漂移即红）。
 *
 * `skills/canvas-studio-creation/references/tool-contracts.md` 是手写的契约入口，
 * 源码才是事实源。本文件以源码为基准校验契约卡里写下的字段名 / 令牌 / 工具名仍存在：
 * ① `--wn-*` 变量都在 `src/web-native/tokens-css.ts`；
 * ② 契约卡引用的 `WN-xx` 都在 `PREFLIGHT_RULES`，且 14 条规则一个不漏；
 * ③ 契约卡列出的工具都在 `src/host-tools*.ts` 有 `name: '<tool>'` 定义；
 * ④ 各工具参数表列出的字段在该工具 `parameters: { ... }` 顶层键里真实存在；
 * ⑤ 返回结构字段（`NarrationToolResult` / `musicResultSchema`）存在，且 `tts_narration` 确实没有 `path`；
 * ⑥ 音频路径公式与源码实现对齐（`generateSpeech` 写 `assets/<nodeId>.<ext>`）。
 *
 * 运行：node --test tests/contract-sync.test.mjs
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { PREFLIGHT_RULES } from '../lib/web-native/preflight.js'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8')

const contract = read('skills/canvas-studio-creation/references/tool-contracts.md')
const hostTools = read('src/host-tools.ts')
const webTools = read('src/host-tools-web-native.ts')
const artifactTools = read('src/host-tools-artifact.ts')
const allToolsSource = [hostTools, webTools, artifactTools].join('\n')

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** 从某工具定义里取 `parameters: { ... }` 的顶层键（按缩进解析，避免被 description 里的同名字干扰）。 */
function parameterKeysOf(source, tool) {
  const at = source.indexOf(`name: '${tool}'`)
  if (at < 0) return null
  const lines = source.slice(at).split('\n')
  let start = -1
  let indent = ''
  for (let i = 0; i < lines.length; i += 1) {
    const match = lines[i].match(/^(\s*)parameters:\s*\{\s*$/)
    if (match) {
      start = i
      indent = match[1]
      break
    }
  }
  if (start < 0) return null
  const keyIndent = `${indent}  `
  const keyRe = new RegExp(`^${escapeRegExp(keyIndent)}([A-Za-z_][A-Za-z0-9_]*):`)
  const keys = []
  for (let i = start + 1; i < lines.length; i += 1) {
    const line = lines[i]
    if (line === `${indent}},` || line === `${indent}}`) break
    const match = line.match(keyRe)
    if (match) keys.push(match[1])
  }
  return keys
}

/** 契约卡里某工具小节正文（`### x.y \`tool\`` 到下一个 `### ` 或 `---`）。 */
function contractSection(tool) {
  const heading = contract.match(new RegExp(`^### \\d+\\.\\d+ \`${tool}\``, 'm'))
  assert.ok(heading !== null, `契约卡少了 ### x.y \`${tool}\` 小节`)
  const rest = contract.slice(heading.index)
  const end = rest.slice(1).search(/\n(?:### |---|## )/u)
  return end < 0 ? rest : rest.slice(0, end + 1)
}

test('P2-3 令牌：契约卡提到的每个 --wn-* 都在 tokens-css.ts 有定义', () => {
  const sourceTokens = new Set([...read('src/web-native/tokens-css.ts').matchAll(/'(--wn-[a-z0-9-]+)'/g)].map((m) => m[1]))
  assert.ok(sourceTokens.size >= 15, `tokens-css.ts 解析到的 --wn-* 太少（${sourceTokens.size}），解析可能失效`)
  const contractTokens = new Set([...contract.matchAll(/--wn-[a-z0-9-]+/g)].map((m) => m[0]))
  assert.ok(contractTokens.size > 0, '契约卡里没找到任何 --wn-* 令牌')
  for (const token of contractTokens) {
    assert.ok(sourceTokens.has(token), `契约卡写的 ${token} 在 tokens-css.ts 已不存在（令牌已漂移）`)
  }
})

test('P2-3 WN 规则：契约卡引用的 WN-xx 都是真实规则，且 14 条规则全部登记', () => {
  const ruleIds = new Set(PREFLIGHT_RULES.map((rule) => rule.id))
  const mentioned = new Set([...contract.matchAll(/WN-\d{2}/g)].map((m) => m[0]))
  for (const id of mentioned) {
    assert.ok(ruleIds.has(id), `契约卡写了不存在的规则 ${id}`)
  }
  for (const rule of PREFLIGHT_RULES) {
    assert.ok(mentioned.has(rule.id), `契约卡没有登记规则 ${rule.id}（${rule.label}）`)
  }
})

test('P2-3 工具名：契约卡小节提到的每个工具在源码都有定义', () => {
  const tools = [...contract.matchAll(/^### \d+\.\d+ `([a-z_]+)`/gm)].map((m) => m[1])
  assert.ok(tools.length >= 8, `契约卡小节解析到的工具太少（${tools.length}）`)
  for (const tool of tools) {
    assert.ok(allToolsSource.includes(`name: '${tool}'`), `契约卡小节 ${tool} 在源码里找不到 name: '${tool}'`)
  }
})

// 契约卡各工具小节里写明的参数（契约卡与源码必须同时具备；任一侧改动漂移即红）
const TOOL_PARAMS = {
  confirm_intent_card: ['fields', 'question', 'route'],
  write_note: ['title', 'text', 'anchorNodeId', 'sourceIds'],
  write_storyboard: [
    'title', 'meta', 'creative', 'visual', 'storyboard', 'narration', 'characters', 'sound',
    'facts', 'assets', 'constraints', 'awaitingLanding', 'baseRevision', 'mode', 'patch',
  ],
  web_write_shot_html: ['shotId', 'html', 'template', 'dataJson', 'script', 'patch', 'shotSeconds', 'width', 'height', 'fps'],
  web_preview_open: ['shotId', 'atFrame', 'width', 'height'],
  web_render_shot: ['shotId', 'quality', 'shotSeconds', 'width', 'height', 'fps', 'withCover', 'withSnapshot', 'force'],
  tts_narration: ['lines', 'fps', 'voice', 'startFrame', 'gapSeconds', 'speed', 'pitchSemitones', 'maxSeconds', 'audition'],
  music_generation: ['prompt', 'lyrics', 'duration', 'filmDuration', 'durationMargin'],
  web_render_timeline: ['shotIds', 'quality', 'fps', 'narrations', 'narrationPath', 'bgmPath', 'bgmVolume', 'subtitles', 'outputName', 'force'],
  cut_audio: ['audio', 'start', 'end'],
}

for (const [tool, params] of Object.entries(TOOL_PARAMS)) {
  test(`P2-3 参数表：${tool} 的契约参数在源码 parameters 顶层键里都存在`, () => {
    const keys = parameterKeysOf(allToolsSource, tool)
    assert.ok(keys !== null && keys.length > 0, `解析不到 ${tool} 的 parameters 顶层键`)
    const section = contractSection(tool)
    for (const param of params) {
      assert.ok(keys.includes(param), `源码 ${tool}.parameters 缺契约卡登记的字段 ${param}（现有：${keys.join(', ')}）`)
      assert.ok(section.includes(`\`${param}\``), `契约卡 ${tool} 小节没有以反引号写出参数 ${param}`)
    }
  })
}

test('P2-3 返回结构：tts_narration 字段齐全且确实没有 path', () => {
  const at = hostTools.indexOf('export interface NarrationToolResult')
  assert.ok(at >= 0, '找不到 NarrationToolResult')
  const end = hostTools.indexOf('\n}', at)
  const body = hostTools.slice(at, end)
  for (const field of ['anchorNodeId', 'anchorSource', 'fps', 'clips', 'voiceOver', 'totalFrames', 'estimatedSeconds', 'estimatedCharsPerSecond', 'charsPerSecondSource', 'cacheHits', 'warnings']) {
    assert.match(body, new RegExp(`^\\s+${field}\\??:`, 'm'), `NarrationToolResult 缺字段 ${field}`)
  }
  for (const field of ['index', 'nodeId', 'url', 'duration', 'startFrame', 'endFrame', 'text']) {
    assert.match(body, new RegExp(`^\\s+${field}:`, 'm'), `NarrationToolResult.clips[] 缺字段 ${field}`)
  }
  assert.ok(!/^\s+path\??:/m.test(body), 'NarrationToolResult 不应有 path 字段（契约卡强调没有 path）')
  assert.match(contract, /没有 `path` 字段/u, '契约卡必须继续写明返回里没有 path 字段')
})

test('P2-3 返回结构：music_generation schema 含契约卡列出的字段', () => {
  const at = hostTools.indexOf('const musicResultSchema')
  assert.ok(at >= 0, '找不到 musicResultSchema')
  const end = hostTools.indexOf('\n}\n', at)
  const block = hostTools.slice(at, end < 0 ? at + 5000 : end)
  const fields = [...block.matchAll(/^    ([A-Za-z_][A-Za-z0-9_]*):\s*\{/gm)].map((m) => m[1])
  assert.ok(fields.length >= 5, `musicResultSchema 字段解析失败（${fields.join(', ')}）`)
  const section = contractSection('music_generation')
  for (const field of ['url', 'filename', 'nodeId', 'duration', 'declaredDuration', 'lyrics', 'attempts', 'variants']) {
    assert.ok(fields.includes(field), `musicResultSchema 缺字段 ${field}`)
    assert.ok(section.includes(field), `契约卡 music_generation 小节没写返回字段 ${field}`)
  }
})

test('P2-3 音频路径公式：契约卡的 <项目目录>/assets/<nodeId>.mp3 与源码实现对齐', () => {
  const generate = read('src/generate.ts')
  assert.match(generate, /const directory = registry\.assetsDir\(projectId\)/u, 'generateSpeech 应落 assetsDir')
  assert.match(generate, /file = `\$\{nodeId\}\.\$\{produced\.ext\}`/u, '音频文件名应是 <nodeId>.<ext>')
  assert.match(generate, /'audio\/mpeg':\s*'mp3'/u, '音频 content-type 映射应含 audio/mpeg → mp3')
  const projects = read('src/projects.ts')
  assert.match(projects, /assetsDir\(projectId: string\): string \{\s*\n\s*return join\(this\.dirOf\(projectId\), 'assets'\)/u, 'assetsDir 应为 <项目目录>/assets')
  assert.match(contract, /<项目目录>\/assets\/<(?:clips\[i\]\.)?nodeId>\.mp3/u, '契约卡必须写音频绝对路径公式')
  assert.match(webTools, /assets\/<clips\[i\]\.nodeId>\.mp3/u, 'web_render_timeline 描述必须写同一路径公式')
})
