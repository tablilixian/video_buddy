/**
 * CV-524：11 步知识本章卡（step-cards.md）结构与指针门禁。
 *
 * 2026-12-24 L1 总纲瘦身：步骤正文从 SKILL.md 整体迁入本册，本测试同步守新边界：
 * 1. 主链步骤编号（1 / 2b / 2c / 2d / 3 / 4 / 5 / 6 / 6a / 7 / 8 / 9 / 10 / 11）+ web-native 分支表 + mixed 分支表；
 * 2. 表内主用工具都在源码 `src/host-tools*.ts` 里存在；分册引用文件真实存在；
 * 3. 阶段归属合法（S1–S5），用户操作 / 审批门允许 `—` 且必须注明；
 * 4. 卡内路径纪律（绝对路径带 `/skills/`、无 `docs/**.md`）与 SKILL.md 指针互指一致；
 * 5. L1 只做导航不重复步骤正文；分册地图覆盖 references/ 全部顶层分册（防漏指针 / 防回弹）。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  judgeStageBudget, markStoryboardDelivered, resetStageBudgetForTests, stageBudgetSnapshot,
} from '../lib/stage-budget.js'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const SKILL_DIR = join(ROOT, 'skills', 'canvas-studio-creation')
const REF = join(SKILL_DIR, 'references')
const CARD_PATH = join(REF, 'step-cards.md')
const CARD = readFileSync(CARD_PATH, 'utf8')

function tableRows(markdown, headerCell) {
  const lines = markdown.split('\n')
  const start = lines.findIndex((line) => line.startsWith('|') && line.includes(headerCell))
  assert.ok(start >= 0, `找不到表头含「${headerCell}」的表格`)
  const rows = []
  for (let i = start + 2; i < lines.length; i += 1) {
    const line = lines[i]
    if (!line.startsWith('|')) break
    rows.push(line.split('|').slice(1, -1).map((cell) => cell.trim()))
  }
  return rows
}

function sourceToolNames() {
  const names = new Set()
  for (const file of readdirSync(join(ROOT, 'src')).filter((f) => /^host-tools.*\.ts$/u.test(f))) {
    const text = readFileSync(join(ROOT, 'src', file), 'utf8')
    for (const m of text.matchAll(/name:\s*'([a-z0-9_]+)'/gu)) names.add(m[1])
  }
  return names
}

const allTables = CARD.split(/\n(?=\| 步 \|)/u).slice(1).map((chunk) => tableRows(chunk, '| 步 |'))
assert.ok(allTables.length >= 3, 'step-cards.md 必须有主链表、web-native 分支表与 mixed 分支表')

function checkTable(rows, label) {
  const tools = sourceToolNames()
  for (const row of rows) {
    assert.equal(row.length, 7, `${label} 行不是 7 列：${row[0]}`)
    const [step, , toolCell, refCell, , , stageCell] = row
    // 主用工具：反引号里的工具名必须在源码存在（「无工具 / 无 agent 工具」行没有反引号工具名）
    for (const m of toolCell.matchAll(/`([a-z][a-z0-9_]*)`/gu)) {
      assert.ok(tools.has(m[1]), `${label} 第 ${step} 步工具 ${m[1]} 在 src/host-tools*.ts 不存在`)
    }
    // 分册引用必须指向真实文件
    for (const m of refCell.matchAll(/references\/([A-Za-z0-9._-]+\.md)/gu)) {
      assert.ok(existsSync(join(REF, m[1])), `${label} 第 ${step} 步引用的分册不存在：references/${m[1]}`)
    }
    // 阶段归属合法：S1–S5，或 `—`（用户操作 / 审批门）
    if (stageCell.startsWith('—')) {
      assert.match(stageCell, /用户操作|审批门/u, `${label} 第 ${step} 步阶段为 — 时必须注明用户操作/审批门`)
    } else {
      assert.match(stageCell, /^S[1-5](?:\b|$)/u, `${label} 第 ${step} 步阶段非法：${stageCell}`)
    }
  }
}

test('CV-524 本章卡：主链 14 步编号沿用原总纲，web-native 与 mixed 分支表另列', () => {
  checkTable(allTables[0], '主链')
  checkTable(allTables[1], 'web-native')
  checkTable(allTables[2], 'mixed')
  const steps = allTables[0].map((row) => row[0].split(/\s/u)[0])
  assert.deepEqual(steps, ['1', '2b', '2c', '2d', '3', '4', '5', '6', '6a', '7', '8', '9', '10', '11'])
  const webTools = allTables[1].map((row) => row[2]).join('\n')
  for (const tool of ['web_write_shot_html', 'web_preview_open', 'web_render_shot', 'web_render_timeline', 'media_probe']) {
    assert.ok(webTools.includes(tool), `web-native 分支表缺 ${tool}`)
  }
  const mixedText = allTables[2].map((row) => row.join(' ')).join('\n')
  for (const marker of ['web_write_shot_html', 'web_render_shot', 'video_composite', 'attach_canvas_asset', 'compose_video']) {
    assert.ok(mixedText.includes(marker), `mixed 分支表缺 ${marker}（逐镜混排必须同时覆盖 HTML 镜与生成镜链路）`)
  }
  const allText = CARD
  assert.ok(allText.includes('explainer-format-director'), '知识型定向壳必须在卡内点名')
  assert.ok(allText.includes('memoryPoint') && allText.includes('structure') && allText.includes('keyPoints'), '意图卡三字段必须在卡内点名')
})

test('L1 瘦身（2026-12-24）：步骤正文与硬规则迁入本章卡，总纲不再重复', () => {
  const skill = readFileSync(join(SKILL_DIR, 'SKILL.md'), 'utf8')
  for (const rule of [
    ['一个镜 = 一条视频起步，同镜拆段用 `segmentIndex`', '第 9 步条数纪律'],
    ['有字幕/台词就必须定配音', '第 8 步配音判定'],
    ['对白片必配、纯图文卡不配', '配音按形态默认口径'],
    ['narration` / `sound', '配音结论写回故事板'],
    ['纯片段顺序拼接', '第 10 步成片二择判据'],
    ['字幕卡', '第 10 步 web-native 触发条件'],
    ['BGM 时长铁律', '声音时长口径'],
    ['工具查找', '工具入口导航'],
  ]) {
    assert.ok(CARD.includes(rule[0]), `step-cards.md 缺少迁入规则「${rule[1]}」`)
  }
  assert.match(CARD, /toolchain-voice\.md`? §?BGM 时长铁律|toolchain-voice\.md.*BGM 时长铁律/u,
    'BGM 时长铁律必须指向 toolchain-voice.md（旧 toolchain.md 指针已过期）')
  assert.ok(!skill.includes('10. **成片合成**'), 'L1 总纲不得再重复第 10 步正文（已迁入 step-cards.md）')
  assert.ok(!skill.includes('1. **需求澄清 + Look 采集**'), 'L1 总纲不得再重复 11 步工作流（已迁入 step-cards.md）')
  assert.ok(Buffer.byteLength(skill) <= 16 * 1024, `L1 总纲超过瘦身后 16KB 上限（实测 ${Buffer.byteLength(skill)}B）—— 细则请下沉 references/`)
})

test('导航完整性：总纲分册地图覆盖 references/ 全部顶层分册，且不指幽灵文件', () => {
  const skill = readFileSync(join(SKILL_DIR, 'SKILL.md'), 'utf8')
  const topMd = readdirSync(REF).filter((name) => name.endsWith('.md'))
  for (const name of topMd) {
    assert.ok(skill.includes(name), `SKILL.md 分册地图漏了 references/${name}（导航不完整，模型找不到入口）`)
  }
  for (const m of skill.matchAll(/`([A-Za-z0-9_./-]+\.md)`/gu)) {
    const name = m[1]
    if (name.includes('/')) continue // 嵌套目录（templates/README）单独校验
    assert.ok(existsSync(join(REF, name)), `SKILL.md 导航指向不存在的分册：references/${name}`)
  }
})

test('CV-524 本章卡：路径纪律（同目录声明、绝对路径带 /skills/、零 docs 死指针）', () => {
  assert.ok(CARD.includes('本册所有分册与本文件同目录'), '缺同目录声明')
  assert.ok(CARD.includes('/skills/'), '缺「绝对路径带 /skills/」操作纪律')
  assert.equal(/(?:canvas-studio\/)?docs\/[A-Za-z0-9._/-]+\.md/u.test(CARD), false, '卡内不得出现 docs/**.md')
})

test('CV-524 本章卡与 SKILL.md 互指一致（防双份权威漂移）', () => {
  const skill = readFileSync(join(SKILL_DIR, 'SKILL.md'), 'utf8')
  assert.ok(skill.includes('step-cards.md'), 'SKILL.md 必须指向 step-cards.md（步骤正文唯一事实源）')
  assert.ok(skill.includes('主链 11 步') && skill.includes('W0–W7') && skill.includes('M1–M5'),
    'SKILL.md 必须交代三条分支都在 step-cards.md（模型否则不知道去查）')
  assert.ok(CARD.includes('/skills/') && CARD.includes('references/'), 'step-cards 必须保留自身路径纪律')
})

test('CV-524 路径纪律可执行：读本章卡绝对路径命中知识读取、不耗非分册预算', () => {
  resetStageBudgetForTests()
  const opts = { creationSession: true, sessionKey: 's-card', now: 1_000_000 }
  judgeStageBudget('confirm_intent_card', {}, opts)
  const verdict = judgeStageBudget('read', { file_path: join(REF, 'step-cards.md') }, opts)
  assert.equal(verdict.block, false)
  const snap = stageBudgetSnapshot('s-card')
  assert.equal(snap.knowledgeReads, 1, '命中 /skills/ 应计分册读取')
  assert.equal(snap.counted, 0, '不应耗普通调用额度')
  markStoryboardDelivered('s-card')
  assert.equal(stageBudgetSnapshot('s-card').phase, 'phase2')
})
