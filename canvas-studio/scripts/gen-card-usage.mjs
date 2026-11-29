/**
 * CV-492 批 1 · 卡用法页生成器（五层卡资产 L1 的**第三级**）。
 *
 * ## 分工（设计文档 §3.2）
 *
 * - `card-catalog.generated.md`（一级+二级）：**选卡** —— 有哪些、什么时候用；
 * - `card-rules.generated.md`：**写 copy** —— 解析规则 / 容量 / 素材槽名 / 同义卡；
 * - 本表（第三级）：**怎么用这张卡** —— 何时用全文 / 反例 / 需要什么 / 主体位置 /
 *   data 键 / 素材槽，按需只读命中的那张。
 *
 * 主体 box 与 copy/label 探针**与目录/规则表同一套实测管线**（`gen-card-catalog.mjs`
 * 的 `mainBoxCell` / `probeSlotUsage`）—— 参数数值与行为只能跑出来，不能抄注释。
 *
 * 参数表 + 调节手感 + 已知坑：批 3a（CV-494）从卡实现**导出常量**后接入本表
 * （单一事实源：改常量 ⇒ 本表漂移测试红）。
 *
 * ## 用法
 *
 *   node scripts/gen-card-usage.mjs           # 重写生成物
 *   node scripts/gen-card-usage.mjs --check   # 只比对，不一致退出 1
 *
 * 生成物：`skills/code-driven-explainer/references/card-usage.generated.md`
 *
 * ⚠️ import `lib/`（tsc 产物），必须在 `yarn build` 之后跑。
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { registeredCardIds, getCard } from '../lib/remotion/recipe-cards-all.js'
import { CARD_PARAM_DOCS } from '../lib/remotion/card-param-docs.js'
import { mockCtx, safeGenerate, mainBoxCell, probeSlotUsage } from './gen-card-catalog.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const workspaceRoot = join(here, '..')
export const OUTPUT = join(workspaceRoot, 'skills', 'code-driven-explainer', 'references', 'card-usage.generated.md')

/** 素材槽清单行（槽名 + 种类 + 供给三路 + 必填/降级）。 */
function assetSlotsCell(card) {
  if (card.assets.length === 0) return '—（零素材）'
  return card.assets
    .map((decl) => `\`${decl.slot}\`（${decl.kind}/${decl.source}${decl.required ? '/必填' : '/可缺省'}）`)
    .join('；')
}

/** 一张卡的一节。 */
export function usageSection(id) {
  const card = getCard(id)
  const tracks = safeGenerate(card, '甲甲：11\n乙乙：22', '丁丁')
  const copy = probeSlotUsage(card, 'copy')
  const label = probeSlotUsage(card, 'label')
  const copyCell = copy.mode === 'none' ? '不用（随便填）' : copy.mode === 'single' ? '只用首段' : copy.shape
  const labelCell = label.mode === 'none' ? '不用（随便填）' : label.mode === 'single' ? '只用首段' : label.shape
  const energy = Array.isArray(card.energy) ? card.energy.join('→') : card.energy
  const dataKeys = card.dataKeys === undefined || card.dataKeys.length === 0
    ? '无（本卡无 `ctx.data` 参数通道）'
    : card.dataKeys.map((key) => `\`${key}\``).join(' / ')
  const variants = card.variants === undefined || card.variants.length === 0
    ? []
    : [`- **变体**：${card.variants.map((v) => `\`${v.id}\`（${v.label}）`).join('、')} —— spec 段写 \`variant: "${card.variants[0]?.id}"\` 形态选择，编译期合并进 data 底层（显式 \`data\` 键优先）。`]
  const paramDocs = CARD_PARAM_DOCS[card.id]
  const paramTable = paramDocs === undefined
    ? []
    : [
      '### 参数表（data 通道）',
      '',
      'spec 段写 `data: { "<键>": <值> }` 调手感；越界值被钳到范围内；缺省取「默认」列。',
      '',
      '| 参数 | 键 | 默认 | 范围 | 调节手感 |',
      '|---|---|---|---|---|',
      ...paramDocs.map((doc) => `| ${doc.label} | \`${doc.key}\` | ${String(doc.default)} | ${String(doc.min)}–${String(doc.max)} | ${doc.feel} |`),
      '',
    ]
  return [
    `## ${card.id} · ${card.title}`,
    '',
    `- **何时用**：${card.intent.use}`,
    `- **别用**：${card.intent.notUse}`,
    `- **需要**：${card.intent.needs}`,
    `- **检索标签**：${card.intent.tags.join(' / ')}　**能量**：${energy}　**时长**：${String(card.duration.min)}–${String(card.duration.max)}s`,
    `- **主体 box**：${mainBoxCell(tracks)}（真跑 \`generate()\` 取非全屏面积最大轨；spec 无法逐轨指定，调空间用单元 \`cell\`）`,
    `- **素材槽**：${assetSlotsCell(card)}`,
    `- **copy**：${copyCell}　**label**：${labelCell}（解析规则与容量详见 \`card-rules.generated.md\`）`,
    `- **data 键**：${dataKeys}`,
    ...variants,
    '',
    ...paramTable,
  ]
}

/** 生成整份文档。 */
export function renderCardUsage() {
  const ids = registeredCardIds()
  const lines = [
    '<!-- 机器生成：node scripts/gen-card-usage.mjs；请勿手改（改卡注册表后重跑，门禁 tests/card-usage-drift.test.mjs 会红） -->',
    '',
    `# 卡用法（${ids.length} 张 · 怎么用这张卡）`,
    '',
    '> **三级索引的第三级**：选卡读 `card-catalog.generated.md`（有哪些、什么时候用）；',
    '> 写 copy 读 `card-rules.generated.md`（解析规则 / 容量 / 素材槽名 / 同义卡）；',
    '> 本表按需只读命中的那张卡 —— 何时用全文 / 反例 / 主体位置 / 参数表（data 通道）/ 变体。',
    '',
    '> **禁写区（防 agent 乱改）**：卡的主体 box、轨道数、基础配色是生成器常量，spec 无法逐轨指定。',
    '> 要给内容更大空间 → 调该单元的 `cell`（见 `spec-geometry.generated.md`），不要改卡。',
    '> 要改手感 → 走 `data` 通道或 `variant` 预设（见各卡参数表），不要手改 manifest / 手写生成器。',
    '',
  ]
  for (const id of ids) lines.push(...usageSection(id))
  return lines.join('\n')
}

const invokedDirectly = process.argv[1] !== undefined && process.argv[1].endsWith('gen-card-usage.mjs')
if (invokedDirectly) {
  const generated = renderCardUsage()
  if (process.argv.includes('--check')) {
    let current = ''
    try {
      current = readFileSync(OUTPUT, 'utf8')
    } catch {
      console.error(`gen-card-usage: 生成物不存在（${OUTPUT}）—— 先跑 node scripts/gen-card-usage.mjs 并提交。`)
      process.exit(1)
    }
    if (current !== generated) {
      console.error('gen-card-usage: 卡用法页与注册表不一致（改了 intent / energy / duration / assets / dataKeys 但没重跑本脚本）。')
      console.error('修法：yarn build && node scripts/gen-card-usage.mjs 后连同生成物一起提交。')
      process.exit(1)
    }
    console.log('gen-card-usage: 一致 ✓')
  } else {
    writeFileSync(OUTPUT, generated, 'utf8')
    console.log(`gen-card-usage: 已写入 ${OUTPUT}（${Buffer.byteLength(generated)} 字节）`)
  }
}
