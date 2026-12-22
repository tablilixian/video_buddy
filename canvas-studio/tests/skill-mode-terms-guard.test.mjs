/**
 * 执行模式词表退役闸（2026-12-22）：「放手跑（auto）」/「逐步确认（confirm）」两套执行
 * 模式已从宿主、客户端与 skill 文档中整体移除，改为只按「阶段一 · 故事板阶段 / 阶段二 ·
 * 落地后阶段」两阶段划分（见 docs/plans/2026-12-22-移除执行模式与两阶段划分-改造方案.md）。
 *
 * 为什么用源码闸：模式词只活在提示词与 skill 文档里，没有类型系统可拦；文案一旦回流，
 * agent 会重新按「模式」推理（例如等一个已不存在的模式开关、或假设会自动落地）。
 * 本闸只扫「会被注入模型上下文」的面：`skills/**`（跳过上游 vendor 与模板数据）、
 * `src/skills/*.ts`、`src/workflow-stage-prompt.ts`；历史 docs / 测试注释 / 旧会话回放
 * 只读兼容文案（AUTO_ANSWER_MARKER 等）不在扫描范围。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, extname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..')

/** 退役词表：任何一处命中都视为回流。 */
const RETIRED_TERMS = [
  { label: '放手跑', re: /放手跑/u },
  { label: '逐步确认', re: /逐步确认/u },
  { label: 'auto 模式', re: /auto\s*模式/iu },
  { label: 'confirm 模式', re: /confirm\s*模式/iu },
  { label: '执行模式', re: /执行模式/u },
  { label: 'workflow.mode', re: /workflow\.mode/u },
]

/** 只扫会被注入提示词的文本类型（跳过图片 / 视频 / 生成的 JSON 数据）。 */
const SCAN_EXTS = new Set(['.md', '.yaml', '.yml', '.txt'])

/** 跳过目录（相对 skills/）：上游 vendor 文档与模板数据，不属于本仓库文案。 */
const SKIP_DIRS = new Set(['hyperframes-mechanics/vendor'])

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const abs = join(dir, name)
    const st = statSync(abs)
    if (st.isDirectory()) {
      const rel = relative(join(root, 'skills'), abs)
      if ([...SKIP_DIRS].some((skip) => rel === skip || rel.startsWith(skip + '/'))) continue
      walk(abs, out)
    } else if (SCAN_EXTS.has(extname(name))) {
      out.push(abs)
    }
  }
  return out
}

test('退役闸：skills/** 不得再出现执行模式词表（放手跑 / 逐步确认 / auto 模式 / confirm 模式 / 执行模式 / workflow.mode）', () => {
  const files = walk(join(root, 'skills'))
  assert.ok(files.length > 50, `扫描文件数异常（${files.length}）—— 路径可能写错`)
  const hits = []
  for (const file of files) {
    const text = readFileSync(file, 'utf8')
    const lines = text.split('\n')
    for (let i = 0; i < lines.length; i++) {
      for (const term of RETIRED_TERMS) {
        if (term.re.test(lines[i])) {
          hits.push(`${relative(root, file)}:${i + 1} [${term.label}] ${lines[i].trim().slice(0, 120)}`)
        }
      }
    }
  }
  assert.deepEqual(hits, [], `skills/** 出现已退役的执行模式表述：\n${hits.join('\n')}`)
})

test('退役闸：src/skills/*.ts 与 src/workflow-stage-prompt.ts 不得再出现执行模式词表', () => {
  const targets = readdirSync(join(root, 'src/skills'))
    .filter((name) => name.endsWith('.ts'))
    .map((name) => join(root, 'src/skills', name))
  targets.push(join(root, 'src/workflow-stage-prompt.ts'))
  const hits = []
  for (const file of targets) {
    const lines = readFileSync(file, 'utf8').split('\n')
    for (let i = 0; i < lines.length; i++) {
      for (const term of RETIRED_TERMS) {
        if (term.re.test(lines[i])) {
          hits.push(`${relative(root, file)}:${i + 1} [${term.label}] ${lines[i].trim().slice(0, 120)}`)
        }
      }
    }
  }
  assert.deepEqual(hits, [], `注入模型的源码文案出现已退役的执行模式表述：\n${hits.join('\n')}`)
})

test('两阶段口径锚点：总纲 / 澄清 / 意图卡 / 剧本 / 阶段注入必须写明两阶段与确认门', () => {
  const read = (rel) => readFileSync(join(root, rel), 'utf8')
  const skill = read('skills/canvas-studio-creation/SKILL.md')
  assert.match(skill, /## 两阶段与确认门（必须遵守）/, '总纲必须保留两阶段与确认门小节')
  assert.match(skill, /阶段一 · 故事板阶段/, '总纲必须写明阶段一名称')
  assert.match(skill, /阶段二 · 落地后阶段/, '总纲必须写明阶段二名称')
  assert.match(skill, /意图卡 `confirm_intent_card` 必调/, '总纲必须写明意图卡必调')
  assert.match(skill, /总预算 ≤3 问/, '总纲必须写明阶段一提问预算 ≤3')
  assert.match(skill, /不会自动落地/, '总纲必须写明不会自动落地')

  const clarification = read('skills/canvas-studio-creation/references/clarification.md')
  assert.match(clarification, /阶段一提问限量（意图卡之外 ≤3 问）/, 'clarification.md 必须写明阶段一提问限量')
  assert.ok(!clarification.includes('整节作废'), 'clarification.md 不得再保留按模式整节作废的条款')

  const intentCard = read('skills/canvas-studio-creation/references/intent-card.md')
  assert.match(intentCard, /意图卡\*\*必调且真实阻塞\*\*/, 'intent-card.md 必须写明意图卡必调且真实阻塞')

  const screenplay = read('skills/canvas-studio-creation/references/screenplay.md')
  assert.match(screenplay, /不会自动落地/, 'screenplay.md 必须写明 write_storyboard 不会自动落地')
  assert.ok(!screenplay.includes('立即自动落地'), 'screenplay.md 不得再保留自动落地条款')

  const stagePrompt = read('src/workflow-stage-prompt.ts')
  assert.match(stagePrompt, /阶段一 · 故事板阶段/, '阶段注入文案必须使用阶段一口径')
  assert.match(stagePrompt, /阶段二 · 落地后阶段/, '阶段注入文案必须使用阶段二口径')
})
