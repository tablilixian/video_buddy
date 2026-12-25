/**
 * UGC 带货 executor（ugc-selling-video-generator）文档与路由守卫。
 *
 * 守护四件事：
 * 1. 入口与 platform.yaml / catalog 三方一致（目录名 = frontmatter = platform.yaml = catalog）；
 * 2. 体裁壳与下游 executor 的握手在位（social-ad-format-director → 本 skill；仅知识型提供配方，不设审批门）；
 * 3. UGC 五拍 / 钩子 / 人物产品一致性 / 合规底线不能从入口丢失；
 * 4. mixed 配方里必须给出真实存在且与本仓一致的工具与属性（HTML 嵌视频 / 拼装零间隙坑 / OutputSpec）。
 *
 * 运行：corepack yarn workspace canvas-studio test:smoke
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { MINIMAX_SKILL_NAMES } from '../lib/skills/minimax-skills.js'
import { getSkillEntry } from '../lib/skill-catalog.js'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const NAME = 'ugc-selling-video-generator'
const DIR = join(ROOT, 'skills', NAME)
const read = (rel) => readFileSync(join(DIR, rel), 'utf8')

test('ugc executor：目录 / platform.yaml / catalog 注册一致', () => {
  assert.ok(existsSync(join(DIR, 'SKILL.md')), '缺 SKILL.md')
  assert.ok(existsSync(join(DIR, 'platform.yaml')), '缺 platform.yaml')
  assert.ok(MINIMAX_SKILL_NAMES.includes(NAME), 'skills/ 目录未注册为活跃 skill')
  const entry = getSkillEntry(NAME)
  assert.ok(entry !== null, 'catalog 缺条目')
  assert.ok(entry.summary.length > 0 && entry.summary.length <= 60, `summary 需 1-60 字，实际 ${entry.summary.length}`)
  assert.equal(entry.category, 'marketing')
  assert.equal(entry.hidden, true)
  assert.equal(entry.stage, 'preview')
  const md = read('SKILL.md')
  assert.match(md, new RegExp(`^name:\\s*${NAME}\\s*$`, 'mu'), 'frontmatter name 不一致')
})

test('ugc executor：上游壳握手 + 知识型立场声明 + 不设自建审批门', () => {
  const md = read('SKILL.md')
  assert.match(md, /social-ad-format-director/u, '必须声明上游体裁壳')
  assert.match(md, /流程、审批门禁与工具契约一律以 `canvas-studio-creation` 为准/u, '知识型立场声明缺失')
  assert.match(md, /定向三问/u, '必须继承壳的定向三问')
  assert.ok(!md.includes('submit_screenplay'), '不得引用已下线的审批工具')
  assert.ok(!md.includes('submit_storyboard_for_approval'), '不得引用已下线的审批工具')
})

test('ugc executor：五拍 / 钩子 / 一致性 / 合规底线不得丢失', () => {
  const md = read('SKILL.md')
  for (const marker of ['Hook', 'Problem', 'Demo', 'Proof', 'CTA']) {
    assert.ok(md.includes(marker), `入口缺五拍标记「${marker}」`)
  }
  for (const marker of ['前 3 秒', '只讲', '一个 CTA', '锁定产品描述', '人物参考', '不编造', '安全区']) {
    assert.ok(md.includes(marker), `入口缺 UGC 判据「${marker}」`)
  }
  assert.match(md, /references\/ugc-playbook\.md/u, '缺 playbook 指针')
  assert.match(md, /references\/mixed-cookbook\.md/u, '缺 mixed 配方指针')
})

test('mixed 配方：HTML 嵌视频骨架 / 拼装零间隙坑 / OutputSpec 与真实工具在位', () => {
  const cookbook = read('references/mixed-cookbook.md')
  for (const marker of [
    'web_attach_shot_asset',
    'web_write_shot_html',
    'web_render_shot',
    'compose_video',
    'voiceOverNodeIds',
    'bgmNodeId',
    'data-wn-start',
    'data-wn-end',
    'muted playsinline preload="auto"',
    'data-bind',
    'data-canvas="1080x1920"',
    'web_render_timeline',
    'OutputSpec',
  ]) {
    assert.ok(cookbook.includes(marker), `mixed-cookbook 缺关键配方标记「${marker}」`)
  }
  assert.match(cookbook, /没有 `bgmVolume` 参数/u, '必须提醒不存在 bgmVolume 参数')
  assert.match(cookbook, /零间隙顺序排布/u, '必须提醒 voiceOverNodeIds 零间隙排布陷阱')
  assert.match(cookbook, /只接纯 HTML 镜整片/u, '必须说明 web_render_timeline 只接纯 HTML 片')
})

test('social 壳路由表已接入 UGC 下游 executor', () => {
  const shell = readFileSync(join(ROOT, 'skills', 'social-ad-format-director', 'SKILL.md'), 'utf8')
  assert.match(shell, /ugc-selling-video-generator/u, 'social 壳路由表未点名 UGC executor')
  assert.match(shell, /四链路路由|UGC 带货 mixed/u, 'social 壳未声明 UGC 混排链路')
})
