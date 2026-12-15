/**
 * P1-1 / P1-2 判据：
 * - 工具描述自解释：tts_narration / web_render_timeline / write_storyboard 的关键契约
 *   （返回结构、音频绝对路径公式、最小示例入口）直接写在工具描述里，不必查文档或源码；
 * - 报错可行动：每条 error 级 WN 规则都有最小修法，预检回执带 `→ 修法：…`，
 *   web_write_shot_html 回执按规则给出修法列表，authoring 分册有对照表。
 *
 * 运行：corepack yarn workspace canvas-studio test:smoke
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PREFLIGHT_RULES, preflightFile, preflightFixLines } from '../lib/web-native/preflight.js'
import { RULE_FIX_HINTS } from '../lib/web-native/rules/fixes.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, '..')
const FIXTURES = join(HERE, 'fixtures', 'web-native', 'reject')
const hostTools = readFileSync(join(ROOT, 'src', 'host-tools.ts'), 'utf8')
const webTools = readFileSync(join(ROOT, 'src', 'host-tools-web-native.ts'), 'utf8')

// ── P1-1 工具描述 ──

test('P1-1：tts_narration 描述写明返回结构、没有 path、音频绝对路径公式', () => {
  const at = hostTools.indexOf("name: 'tts_narration'")
  assert.ok(at >= 0, '找不到 tts_narration 定义')
  const block = hostTools.slice(at, at + 9000)
  assert.match(block, /没有 `path` 字段/u, '必须明说返回里没有 path 字段')
  assert.match(block, /assets\/<clips\[i\]\.nodeId>\.mp3/u, '必须给出音频绝对路径公式')
  assert.match(block, /narrations\[\]\.path/u, '必须映射到 web_render_timeline 的 narrations.path')
})

test('P1-1：web_render_timeline 描述解释音频路径从哪拿（三段里都写）', () => {
  assert.match(webTools, /音频路径从哪拿/u, '描述必须有一行「音频路径从哪拿」')
  assert.ok(
    (webTools.match(/assets\/<[^>]*nodeId>\.mp3/gu) ?? []).length >= 3,
    '描述 / narrationPath / narrations / bgmPath 参数描述都应给出 <项目目录>/assets/<nodeId>.mp3 公式',
  )
  assert.match(webTools, /`path` 是\*\*本地绝对路径\*\*/u, 'narrations.path 必须点明是本地绝对路径而非 url/@ref')
})

test('P1-1：write_storyboard 描述指向最小示例（tool-contracts §1.3）', () => {
  const at = hostTools.indexOf("name: 'write_storyboard'")
  assert.ok(at >= 0)
  const block = hostTools.slice(at, at + 14000)
  assert.match(block, /tool-contracts\.md/u, '必须指向契约卡')
  assert.match(block, /§1\.3/u, '必须点名最小示例所在小节')
  assert.match(block, /最小可抄示例/u, '要明说是可抄的完整示例')
})

// ── P1-2 规则修法 ──

test('P1-2：每条非运行时规则都登记了最小修法（RULE_FIX_HINTS 覆盖全集）', () => {
  for (const rule of PREFLIGHT_RULES) {
    const fix = RULE_FIX_HINTS[rule.id]
    assert.ok(typeof fix === 'string' && fix.length >= 8, `${rule.id} 缺最小修法`)
  }
})

const SAMPLES = [
  ['wn01-external.html', 'WN-01'],
  ['wn02-random.html', 'WN-02'],
  ['wn03-system-font.html', 'WN-03'],
  ['wn04-missing.html', 'WN-04'],
  ['wn05-canvas.html', 'WN-05'],
  ['wn06-short.html', 'WN-06'],
  ['wn07-residue.html', 'WN-07'],
  ['wn09-audio.html', 'WN-09'],
  ['wn11-svg-var.html', 'WN-11'],
  ['wn12-div-in-svg.html', 'WN-12'],
  ['wn13-dasharray.html', 'WN-13'],
  ['wn14-mechanism.html', 'WN-14'],
]

for (const [file, id] of SAMPLES) {
  test(`P1-2：预检回执带修法 —— ${id}（${file}）`, async () => {
    const result = await preflightFile(join(FIXTURES, file), {
      only: [id], canvas: { width: 1920, height: 1080 }, fps: 30,
      ...(id === 'WN-06' ? { shotSeconds: 6 } : {}),
    })
    const lines = [...result.errors, ...result.warnings]
    assert.ok(lines.length > 0, `${file} 的 ${id} 应判红`)
    assert.match(lines.join('\n'), /→ 修法：/u, `${id} 的失败行必须带「→ 修法：」`)
    const entry = result.results.find((r) => r.id === id)
    assert.ok(entry && entry.ok === false)
    assert.equal(entry.fix, RULE_FIX_HINTS[id], 'RuleResult.fix 必须回填修法')
    const severity = entry.severity
    const fixLines = preflightFixLines(result, severity)
    assert.ok(fixLines.some((line) => line.startsWith(`- ${id} `) && line.includes('修法')), '分组回执应含该规则与修法')
  })
}

test('P1-2：web_write_shot_html 回执按规则输出修法列表 + 创作分册有对照表', () => {
  assert.match(webTools, /preflightFixLines\(result\.preflight, 'error'\)/u, '工具回执必须调用 preflightFixLines(error)')
  assert.match(webTools, /preflightFixLines\(result\.preflight, 'warning'\)/u, 'warning 也应分组给出修法')
  const authoring = readFileSync(join(ROOT, 'skills', 'canvas-studio-creation', 'references', 'web-native-authoring.md'), 'utf8')
  assert.match(authoring, /## 9 预检错误 → 最小修法/u, '创作分册缺预检修法对照表')
  for (const id of ['WN-01', 'WN-02', 'WN-07', 'WN-10', 'WN-14']) {
    assert.ok(authoring.includes(`| ${id} |`), `创作分册对照表缺 ${id} 行`)
  }
})
