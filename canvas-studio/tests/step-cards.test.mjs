/**
 * CV-524：11 步知识本章卡（step-cards.md）结构与指针门禁。
 *
 * 守四件事：
 * 1. 主链步骤编号沿用 SKILL.md 现编号（1 / 2b / 2c / 2d / 3 / 4 / 5 / 6 / 6a / 7 / 8 / 9 / 10 / 11），并有 web-native 分支表；
 * 2. 表内主用工具都在源码 `src/host-tools*.ts` 里存在；分册引用文件真实存在；
 * 3. 阶段归属合法（S1–S5），用户操作 / 审批门允许 `—` 且必须注明；
 * 4. 卡内路径纪律（绝对路径带 `/skills/`、无 `docs/**.md`）与 SKILL.md 指针互指一致。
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

const MAIN = tableRows(CARD, '| 步 |')
const WEB = tableRows(CARD, '| 步 |') // 两张表表头同形，按位置区分
const allTables = CARD.split(/\n(?=\| 步 \|)/u).slice(1).map((chunk) => tableRows(chunk, '| 步 |'))
assert.ok(allTables.length >= 2, 'step-cards.md 必须有主链表与 web-native 分支表')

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

test('CV-524 本章卡：主链 14 步编号沿用 SKILL.md，web-native 分支表另列', () => {
  checkTable(allTables[0], '主链')
  checkTable(allTables[1], 'web-native')
  const steps = allTables[0].map((row) => row[0].split(/\s/u)[0])
  assert.deepEqual(steps, ['1', '2b', '2c', '2d', '3', '4', '5', '6', '6a', '7', '8', '9', '10', '11'])
  const webTools = allTables[1].map((row) => row[2]).join('\n')
  for (const tool of ['web_write_shot_html', 'web_preview_open', 'web_render_shot', 'web_render_timeline', 'media_probe']) {
    assert.ok(webTools.includes(tool), `web-native 分支表缺 ${tool}`)
  }
  const allText = CARD
  assert.ok(allText.includes('explainer-format-director'), '知识型定向壳必须在卡内点名')
  assert.ok(allText.includes('memoryPoint') && allText.includes('structure') && allText.includes('keyPoints'), '意图卡三字段必须在卡内点名')
})

test('CV-524 本章卡：路径纪律（同目录声明、绝对路径带 /skills/、零 docs 死指针）', () => {
  assert.ok(CARD.includes('本册所有分册与本文件同目录'), '缺同目录声明')
  assert.ok(CARD.includes('/skills/'), '缺「绝对路径带 /skills/」操作纪律')
  assert.equal(/(?:canvas-studio\/)?docs\/[A-Za-z0-9._/-]+\.md/u.test(CARD), false, '卡内不得出现 docs/**.md')
})

test('CV-524 本章卡与 SKILL.md 互指一致（防双份权威漂移）', () => {
  const skill = readFileSync(join(SKILL_DIR, 'SKILL.md'), 'utf8')
  assert.ok(skill.includes('references/step-cards.md'), 'SKILL.md 必须指向 step-cards.md')
  const cardSteps = allTables[0].map((row) => row[0].split(/\s/u)[0])
  for (const step of cardSteps) {
    assert.ok(
      new RegExp(`(?:^|\\n)${step.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}\\.?\\s`, 'u').test(skill),
      `SKILL.md 找不到本章卡的步骤 ${step}`,
    )
  }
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
