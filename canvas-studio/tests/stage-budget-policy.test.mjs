/**
 * 2026-12-23：阶段预算唯一策略表 `src/stage-budget-policy.ts` 的不变量与纯函数用例。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  STAGE_BUDGET_POLICY, argsHash, canonicalArgs, isKnowledgeReadCall, isWebResearchCall, targetKeyOf,
} from '../lib/stage-budget-policy.js'

test('策略表：阶段一四项数值与三条熔断阈值均为正数；不依赖环境变量覆盖', () => {
  const p = STAGE_BUDGET_POLICY
  for (const key of ['calls', 'knowledgeReads', 'webResearch', 'wallClockMs']) {
    assert.equal(typeof p.phase1[key], 'number', `phase1.${key}`)
    assert.ok(p.phase1[key] > 0, `phase1.${key} 必须为正`)
  }
  for (const key of ['sameArgsFailures', 'probeStreak', 'sameTargetSuccesses', 'toolFailStreak']) {
    assert.ok(Number.isInteger(p.fuse[key]) && p.fuse[key] > 0, `fuse.${key} 必须为正整数`)
  }
  for (const key of ['progressTools', 'retryTools', 'inputErrorCodes']) {
    assert.ok(Array.isArray(p.fuse[key]) && p.fuse[key].length > 0, `fuse.${key} 必须为非空名单`)
    assert.equal(new Set(p.fuse[key]).size, p.fuse[key].length, `fuse.${key} 名单不得重复`)
  }
  assert.equal(p.phase1.calls, 3)
  assert.equal(p.phase1.knowledgeReads, 12)
  assert.equal(p.phase1.webResearch, 10)
  assert.equal(p.phase1.wallClockMs, 420_000)
  assert.equal(p.fuse.sameArgsFailures, 3)
  assert.equal(p.fuse.probeStreak, 25)
  assert.equal(p.fuse.sameTargetSuccesses, 3)
  assert.equal(p.fuse.toolFailStreak, 3)
  assert.ok(p.fuse.progressTools.includes('write_storyboard') && p.fuse.progressTools.includes('web_write_shot_html'))
  for (const tool of ['image_generate', 'video_generate', 'video_composite', 'tts_narration', 'music_generation', 'attach_canvas_asset']) {
    assert.ok(p.fuse.progressTools.includes(tool), `${tool} 真实产出节点/文件，必须算 F2 进展`)
  }
  for (const tool of ['web_preview_open', 'write_note', 'qc_shot']) {
    assert.ok(!p.fuse.progressTools.includes(tool), `${tool} 不产出，不得给 F2 续命`)
  }
  assert.ok(p.fuse.retryTools.includes('subtitle_burn') && p.fuse.retryTools.includes('web_render_timeline'))
  assert.ok(!p.fuse.retryTools.includes('web_write_shot_html'), '写 HTML 语法错重试不得被 F4 误伤')
  assert.ok(p.fuse.inputErrorCodes.includes('CS-USER-ERR'))
})

test('策略表：工具分类名单无重复、控制/昂贵与探测不交叠；web ⊆ probe；knowledgeRead ⊆ probe', () => {
  const { control, probe, cost, web, knowledgeRead } = STAGE_BUDGET_POLICY.tools
  for (const [label, list] of Object.entries({ control, probe, cost, web, knowledgeRead })) {
    assert.equal(new Set(list).size, list.length, `${label} 名单存在重复`)
    assert.ok(list.length > 0, `${label} 名单不能为空`)
  }
  const intersects = (a, b) => a.filter((name) => b.includes(name))
  assert.deepEqual(intersects(control, probe), [], 'control 与 probe 不得交叠')
  assert.deepEqual(intersects(control, cost), [], 'control 与 cost 不得交叠')
  assert.deepEqual(intersects(control, web), [], 'control 与 web 不得交叠')
  assert.deepEqual(intersects(control, knowledgeRead), [], 'control 与 knowledgeRead 不得交叠')
  assert.deepEqual(intersects(cost, probe), [], 'cost 与 probe 不得交叠')
  assert.deepEqual(intersects(cost, web), [], 'cost 与 web 不得交叠')
  assert.ok(web.every((name) => probe.includes(name)), 'web 工具都属于 probe')
  assert.ok(knowledgeRead.every((name) => probe.includes(name)), 'knowledgeRead 工具都属于 probe')
  assert.ok(cost.includes('tts_narration') && cost.includes('web_render_shot') && cost.includes('render_composition'))
  assert.ok(control.includes('extend_stage_budget') && control.includes('write_storyboard') && control.includes('web_preview_open'))
})

test('canonicalArgs / argsHash：键序无关、工具无关；参数或工具变化则哈希变化', () => {
  assert.equal(canonicalArgs({ a: 1, b: { y: 2, x: 3 } }), canonicalArgs({ b: { x: 3, y: 2 }, a: 1 }))
  assert.equal(argsHash('bash', { command: 'ls', cwd: '/tmp' }), argsHash('bash', { cwd: '/tmp', command: 'ls' }))
  assert.notEqual(argsHash('bash', { command: 'ls' }), argsHash('bash', { command: 'ls -a' }))
  assert.notEqual(argsHash('bash', { command: 'ls' }), argsHash('read', { command: 'ls' }))
})

test('targetKeyOf：按 shotId → lines[].shotRef → nodeId → path/videoPath → 参数哈希兜底', () => {
  assert.equal(targetKeyOf('tts_narration', { shotId: 'S1-Sh1', text: 'a' }), 'tts_narration|shot:S1-Sh1')
  assert.equal(targetKeyOf('tts_narration', { shotRef: 'S1-Sh1', text: 'b' }), 'tts_narration|shot:S1-Sh1')
  assert.equal(targetKeyOf('tts_narration', { lines: [{ shotRef: 'S1-Sh2' }, { shotRef: 'S1-Sh3' }] }), 'tts_narration|shot:S1-Sh2')
  assert.equal(targetKeyOf('image_generate', { nodeId: 'n1', prompt: 'x' }), 'image_generate|node:n1')
  assert.equal(targetKeyOf('web_render_timeline', { path: 'deliver/final.mp4' }), 'web_render_timeline|path:deliver/final.mp4')
  assert.equal(targetKeyOf('compose_video', { videoPath: 'out/a.mp4' }), 'compose_video|path:out/a.mp4')
  // 工具不同 ⇒ 键不同（同一镜的 render_shot 与 render_timeline 各算各的）
  assert.notEqual(targetKeyOf('web_render_shot', { shotRef: 'S1-Sh1' }), targetKeyOf('web_render_timeline', { shotRef: 'S1-Sh1' }))
  // 无标识参数：同参同键、异参异键
  const a = targetKeyOf('image_generate', { prompt: '同一句' })
  const b = targetKeyOf('image_generate', { prompt: '同一句' })
  const c = targetKeyOf('image_generate', { prompt: '另一句' })
  assert.equal(a, b)
  assert.notEqual(a, c)
  assert.match(a, /^image_generate\|args:[0-9a-f]{40}$/u)
})

test('isKnowledgeReadCall：/skills/ 分册命中，裸 references 不算，skills/<name>/tools 脚本不算', () => {
  assert.equal(isKnowledgeReadCall('skill', ''), true, 'skill 工具加载单独计量（旧口径兼容）')
  assert.equal(isKnowledgeReadCall('read', JSON.stringify({ file_path: '/repo/canvas-studio/skills/canvas-studio-creation/references/a.md' })), true)
  assert.equal(isKnowledgeReadCall('read', JSON.stringify({ file_path: 'skills/canvas-studio-creation/references/a.md' })), true)
  assert.equal(isKnowledgeReadCall('bash', JSON.stringify({ command: 'sed -n "1,20p" /repo/skills/canvas-studio-creation/references/a.md' })), true)
  assert.equal(isKnowledgeReadCall('read', JSON.stringify({ file_path: '/repo/project/references/a.md' })), false, '裸 references 不免费')
  assert.equal(isKnowledgeReadCall('read', JSON.stringify({ file_path: 'references/a.md' })), false)
  assert.equal(
    isKnowledgeReadCall('bash', JSON.stringify({ command: 'node /repo/canvas-studio/skills/canvas-studio-creation/tools/list-web-templates.mjs --kind 3d' })),
    false,
    '跑 skills/<name>/tools/ 工具脚本不算读分册',
  )
  assert.equal(
    isKnowledgeReadCall('bash', JSON.stringify({ command: 'node canvas-studio/skills/canvas-studio-creation/tools/code-video-check.mjs' })),
    false,
    '相对路径的 skills/<name>/tools/ 同样不算读分册',
  )
  assert.equal(isKnowledgeReadCall('bash', JSON.stringify({ command: 'ls skills' })), false)
  assert.equal(isKnowledgeReadCall('image_generate', { prompt: 'skills/a/references/b.md' }), false, '非读取类工具不因参数含路径算分册')
})

test('isWebResearchCall：web 工具 + bash curl/wget/python HTTP 进联网池；普通命令不算', () => {
  assert.equal(isWebResearchCall('web_search', { queries: ['x'] }), true)
  assert.equal(isWebResearchCall('web_fetch', { url: 'https://example.com' }), true)
  assert.equal(isWebResearchCall('web_image_search', { query: 'x' }), true)
  assert.equal(isWebResearchCall('site_probe', { url: 'https://example.com' }), true)
  assert.equal(isWebResearchCall('download_site_video', { url: 'https://example.com/a.mp4' }), true, '官网页脚视频下载属于联网调研，不占 3 次 calls 池')
  assert.equal(isWebResearchCall('download_image', { url: 'https://example.com/a.jpg' }), true)
  assert.equal(isWebResearchCall('bash', { command: 'curl -sS "https://example.com" -o /tmp/x.html' }), true)
  assert.equal(isWebResearchCall('bash', { command: 'wget -q -O assets/a.jpg https://upload.wikimedia.org/a.jpg' }), true)
  assert.equal(isWebResearchCall('bash', { command: "python3 - <<'PY'\nimport urllib.request\nprint(urllib.request.urlopen('https://x').status)\nPY" }), true)
  assert.equal(isWebResearchCall('bash', { command: 'ffmpeg -y -i a.mp4 -c copy out.mp4' }), false)
  assert.equal(isWebResearchCall('bash', { command: 'python3 build/make_narration.py' }), false)
  assert.equal(isWebResearchCall('bash', { command: 'ls -la && cat storyboard.json | head -20' }), false)
  assert.equal(isWebResearchCall('read', { file_path: 'storyboard.json' }), false)
  assert.equal(isWebResearchCall('read', { path: 'https://example.com' }), false, '仅 bash/shell 类看命令')
})
