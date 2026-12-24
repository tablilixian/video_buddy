/**
 * CV-127：music-prompt-writing 技能（ACE Step / txt2audio 提示词规范）契约冒烟。
 *
 * 事实源：skills/music-prompt-writing/（本仓库唯一源，随目录扫描注册）。
 * 校验：frontmatter 合法、主文覆盖工具与纯器乐默认路径、两个分册存在且含关键规则。
 *
 * 运行：corepack yarn workspace canvas-studio test:smoke
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const SKILL_DIR = join(ROOT, 'skills', 'music-prompt-writing')
const SKILL_FILE = join(SKILL_DIR, 'SKILL.md')

/** 解析 frontmatter（name/description）与正文。 */
function parseSkill(md) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(md)
  const meta = {}
  if (match !== null) {
    for (const line of match[1].split(/\r?\n/)) {
      const kv = /^([a-zA-Z0-9_-]+):\s*(.*)$/.exec(line)
      if (kv !== null) meta[kv[1]] = kv[2].trim()
    }
  }
  return { meta, body: match === null ? md.trimStart() : md.slice(match[0].length).trimStart() }
}

const raw = readFileSync(SKILL_FILE, 'utf8')
const { meta, body } = parseSkill(raw)

test('skill 注册输入：name 与目录名一致、description 非空 ≤500', () => {
  assert.equal(meta.name, 'music-prompt-writing', 'frontmatter name 应与目录名一致')
  assert.match(meta.name, /^[a-z0-9]+(?:-[a-z0-9]+)*$/u)
  assert.ok(meta.description && meta.description.length > 0, 'description 为空')
  assert.ok(meta.description.length <= 500, 'description 超 500 字符')
})

test('skill 主文：工具名、纯器乐默认路径与 0.7.0 参数口径齐备', () => {
  for (const marker of ['music_generation', '[Instrumental]', 'duration']) {
    assert.ok(body.includes(marker), '主文缺少：' + marker)
  }
  // 渐进披露：两个分册必须被主文指名，否则 agent 不知道要读
  assert.ok(body.includes('tag-dictionary.md'), '主文缺少标签字典分册指针')
  assert.ok(body.includes('caption-lyrics-rules.md'), '主文缺少写法规则分册指针')
  // 0.7.0 对拍：元数据参数已退役，音乐特征写进 Caption；响应 duration 是耗时不是音频时长
  assert.ok(body.includes('不消费'), '主文缺少「Yue2 不消费元数据参数」的 0.7.0 口径')
  assert.ok(body.includes('写进 caption'), '主文缺少「音乐特征写进 Caption」的指引')
  assert.ok(body.includes('生成耗时'), '缺少「响应 duration 是生成耗时」警示')
  // CV-127b：偶发 500 同参数重试的自愈说明保留
  assert.ok(body.includes('偶发 500'), '主文缺少偶发 500 重试说明')
})

test('分册：标签字典与写法规则各自存在且含关键内容', () => {
  const dict = join(SKILL_DIR, 'references', 'tag-dictionary.md')
  const rules = join(SKILL_DIR, 'references', 'caption-lyrics-rules.md')
  assert.ok(statSync(dict).size > 2000, '标签字典分册过小（疑似未写全）')
  assert.ok(statSync(rules).size > 2000, '写法规则分册过小（疑似未写全）')

  const dictText = readFileSync(dict, 'utf8')
  for (const tag of ['acoustic guitar and harmonica', 'hard rock', 'melancholic', 'C# minor', 'Ambient Electronic']) {
    assert.ok(dictText.includes(tag), '标签字典缺少：' + tag)
  }

  const rulesText = readFileSync(rules, 'utf8')
  for (const marker of ['[Chorus - anthemic]', '[Instrumental]', '音节', 'repainting_start', '6–10']) {
    assert.ok(rulesText.includes(marker), '写法规则缺少：' + marker)
  }
})

test('分册：BGM 方向与选段/替换音轨（吸收上游 minimalist-product-ad-generator 音乐要点）', () => {
  const cut = join(SKILL_DIR, 'references', 'bgm-direction-and-cut.md')
  assert.ok(existsSync(cut), '缺少 bgm-direction-and-cut.md 分册')
  assert.ok(statSync(cut).size > 1500, 'BGM 方向分册过小（疑似未写全）')
  const cutText = readFileSync(cut, 'utf8')
  for (const marker of ['Around 100 BPM', 'pluck', 'wooden percussion', '8–12 秒', '前 10 秒', 'cut_audio', 'compose_video', 'bgmNodeId', '0.1–0.3s', '响度', 'instrumental: true', 'beat-editing.md']) {
    assert.ok(cutText.includes(marker), 'BGM 方向分册缺少：' + marker)
  }
  // 主文必须指名分册（渐进披露：agent 才知道要读）
  assert.ok(body.includes('bgm-direction-and-cut.md'), '主文缺少 bgm-direction-and-cut.md 指针')
  assert.ok(body.includes('原生音频'), '主文缺少「原生音频 vs 独立 BGM」口径')
})

test('C-7（2026-12-24 对齐后端 instrumental 开关）：纯器乐靠参数保证，排除词/易唱化词降级为提示词质量加分项', () => {
  // 主文硬规则：排除词组合 + 易唱化风险词（保留为质量建议）
  for (const marker of ['no choir', 'no hum', 'no wordless vocal', 'no vocal pad', 'no ad-libs', '易唱化', 'ambient pad', 'synth pad']) {
    assert.ok(body.includes(marker), 'music-prompt-writing 主文缺少 C-7 要点：' + marker)
  }
  // 新口径：后端 instrumental 开关（true = 纯器乐；请求体 lyrics:""；后端走乐谱层 Vocal→Ins 保证无 Vocal）
  for (const marker of ['instrumental: true', 'instrumental: false', 'lyrics: ""', '空字符串', '乐谱层', 'Vocal', 'Ins', '保证无 Vocal', '提示词质量加分项', '已退役']) {
    assert.ok(body.includes(marker), 'music-prompt-writing 主文缺少新口径要点：' + marker)
  }
  // 旧口径（概率性缓解 / 必须试听验收 / 最多 2 次重试）不得再出现在主文
  for (const stale of ['不能保证无人声', '最多重生成 **2 次**', '待试听确认', '概率性缓解']) {
    assert.ok(!body.includes(stale), 'music-prompt-writing 主文仍残留旧口径：' + stale)
  }
  // 分册：风险词 + 新能力边界说明
  const rulesText = readFileSync(join(SKILL_DIR, 'references', 'caption-lyrics-rules.md'), 'utf8')
  assert.match(rulesText, /纯器乐 BGM 的风险词/u, '分册必须标注易唱化风险词')
  assert.match(rulesText, /no choir, no hum, no wordless vocal, no vocal pad/u, '分册必须给排除词组合')
  assert.match(rulesText, /乐谱层/u, '分册必须写明后端靠乐谱层移 Vocal→Ins')
  assert.match(rulesText, /instrumental: true/u, '分册必须写明 instrumental:true 口径')
  assert.match(rulesText, /保证无 Vocal/u, '分册必须写明后端保证无 Vocal')
  assert.ok(!rulesText.includes('language="unknown"'), 'language 参数已退役，纯器乐写法不得再提 language="unknown"')
  assert.ok(!rulesText.includes('最多重试 2 次'), '分册不得残留旧的「最多重试 2 次」口径')

  // 工具描述（agent 第一手信息）与纯器乐回执：必须带新口径
  const hostTools = readFileSync(join(ROOT, 'src', 'host-tools.ts'), 'utf8')
  assert.match(hostTools, /instrumental:true \+ lyrics:""/u, 'music_generation 工具描述必须写清 instrumental:true + lyrics:"" 口径')
  assert.match(hostTools, /由后端保证无 Vocal/u, 'music_generation 工具描述必须说明后端保证无 Vocal')
  assert.match(hostTools, /提示词质量加分项/u, 'music_generation 工具描述必须说明排除词是加分项')
  for (const stale of ['不保证无人声', '未暴露谱面', '最多重试 2 次', '纯器乐 BGM 待试听确认']) {
    assert.ok(!hostTools.includes(stale), 'host-tools 仍残留旧口径：' + stale)
  }
})
