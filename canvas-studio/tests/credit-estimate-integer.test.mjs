/**
 * 预估积分读数：**整数展示**，与视频/余额同一把尺（2026-12-14 用户口径）。
 *
 * 背景：同一行「✦ N · 预估」在两个形态上长出两种样子 —— 视频是 6 分/秒×整秒所以
 * 天然整数（30 / 90），图片按面积所以是 4 位小数（720P 16:9 = 21.1354）。用户要求
 * 「取整数，跟视频的取整规则一致」。
 *
 * 规则不在这个测试里发明：全项目积分只有一个格式化实现 `formatCredits`
 * （`src/account-format.ts`，整数、**截断**、千分位），余额与实扣都走它。本轮要锁的是
 * **预估读数没有绕过它** —— 原先 `formatQuoteCredits` 直接吐 4 位小数。
 *
 * 两个层次：
 *   1. 行为：`formatCredits` 对报价原值的取整结果（21.1354 → 21，不是 22）；
 *   2. 结构：CreditChip 的读数与 title 用 `formatCredits`，明细行仍保留原始精度。
 *
 * 运行：corepack yarn test:smoke（结构断言只读源码；行为断言读 lib/ 构建产物）
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { formatCredits } from '../lib/account-format.js'

const read = async (relative) => readFile(new URL(`../${relative}`, import.meta.url), 'utf8')

test('报价原值取整：截断到整数，不四舍五入（21.1354 → 21、41.7792 → 41）', () => {
  // 实测价目（docs/plans/积分预估与实扣展示方案-20261124.md §1.1）：
  // 720P 16:9 = 1376×768×0.00002 = 21.1354；1080P = 41.7792。
  assert.equal(formatCredits(21.1354), '21')
  assert.equal(formatCredits(41.7792), '41')
  // 视频本来就是整数，取整后**一个字都不变** —— 这就是「跟视频一致」的落点。
  assert.equal(formatCredits(30), '30')
  assert.equal(formatCredits(90), '90')
  // 千分位与余额同形（大额预估不能变成裸数字）。
  assert.equal(formatCredits(1234.5678), '1,234')
})

test('CreditChip：读数与 title 走 formatCredits，不再吐 4 位小数', async () => {
  const raw = await read('src/client/canvas/CreditChip.tsx')
  // 先剥注释：本轮的文件头与脚注里就写着「不在这里写 toFixed / Math.round」这句
  // 规则本身（不剥会被自己的说明撞红 —— 这个坑之前踩过一次）。
  const chip = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
  // 读数表达式（`const shown = …` 到 title 之前）里不许再出现 formatQuoteCredits。
  const shownAt = chip.indexOf('const shown =')
  const partsAt = chip.indexOf('const parts: string[] = []')
  assert.ok(shownAt > 0 && partsAt > shownAt, '读数与 title 段落必须可定位')
  const reading = chip.slice(shownAt, partsAt)
  assert.match(reading, /formatCredits\(quote\.credits\)/, '读数必须走 formatCredits（整数截断）')
  assert.doesNotMatch(reading, /formatQuoteCredits/, '读数不得再用 4 位小数的 formatQuoteCredits')
  // title 的三种金额文案也必须同一口径（否则 hover 与 chip 两个数）。
  const titleRegion = chip.slice(partsAt, chip.indexOf('return {'))
  assert.doesNotMatch(titleRegion, /formatQuoteCredits/, 'title 金额不得与 chip 不同精度')
  // 取整方式不许在组件里另写一套（调用纪律：任何 toFixed/Math.round 都是绕过单源）。
  assert.doesNotMatch(chip, /toFixed|Math\.round\(/, '组件内不得自写取整（必须走 formatCredits）')
})

test('CreditChip：明细行保留原始精度，且脚注说明合计取整', async () => {
  const chip = await read('src/client/canvas/CreditChip.tsx')
  // 拆解数要能相加对得上 ⇒ 明细不取整。
  assert.match(chip, /line\.credits === 0 \? t\('creditRowNoCharge'\) : formatQuoteCredits\(line\.credits\)/,
    '明细行必须保留服务端原始精度（截断会让分项加起来对不上合计）')
  // 合计取整 + 明细不取整 ⇒ 必须说明，否则会被当成算错。
  assert.match(chip, /t\('creditFootBreakdown'\)/, '脚注必须说明合计取整、明细为原始精度（走字典）')
  assert.match(await read('src/client/studio-ui-dicts.ts'), /creditFootBreakdown: '[^']*合计取整展示/, '脚注真值必须保留在字典')
})

test('取整单源：account-format 是唯一实现，余额/实扣同尺', async () => {
  const chip = await read('src/client/canvas/CreditChip.tsx')
  assert.match(chip, /import \{ formatCredits \} from '\.\.\/\.\.\/account-format\.js'/,
    '必须从 account-format 引入（不得本地再实现一份整数格式化）')
  // 余额那一行本来就走 formatCredits；预估与它同尺才叫「跟视频一致」。
  assert.match(chip, /t\('creditTitleAvailable', \{ credits: formatCredits\(available\) \}\)/, '余额口径不得与预估分叉')
})

test('实扣读数同尺：卡面角与详情抽屉都走 formatCredits，不再吐 4 位小数', async () => {
  // 2026-12-15 用户拍板「卡面角那条也按整数来」：同卡「预估 21 / 实扣 21.1354」
  // 并列对不上，实扣读数必须和预估、余额同一把尺。
  const node = await read('src/client/canvas/CanvasNode.tsx')
  const drawer = await read('src/client/canvas/NodeDetailDrawer.tsx')
  const strip = (t) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
  for (const [name, raw] of [['CanvasNode', node], ['NodeDetailDrawer', drawer]]) {
    const code = strip(raw)
    assert.match(code, /import \{ formatCredits \} from '\.\.\/\.\.\/account-format\.js'/,
      `${name} 必须从 formatCredits 引入（不得本地自写取整）`)
    assert.doesNotMatch(code, /formatQuoteCredits/, `${name} 不得再留 4 位小数的实扣读数`)
    // 只锁 toFixed：这两个文件里另有与积分无关的 Math.round（时长取整、音量条、
    // 不透明度百分比），全局禁会把它们误伤 —— 金额表达式的取整在下面单锁。
    assert.doesNotMatch(code, /toFixed/, `${name} 内不得自写小数位`)
    assert.doesNotMatch(code, /Math\.round\(spend\.credits/, `${name} 不得对实扣金额自写取整`)
  }
  // 卡面角两处（title + 角标）都是同一个整数读数。
  assert.match(node, /t\('nodeSpendTitle', \{ credits: formatCredits\(spend\.credits\) \}\)/,
    '卡面角 title 必须整数展示')
  assert.match(node, /✦ \{formatCredits\(spend\.credits\)\}/, '卡面角读数必须整数展示')
  // 详情抽屉的「消耗积分」行同口径。
  assert.match(drawer, /\? formatCredits\(spend\.credits\)/, '详情抽屉消耗积分必须同口径')
})

test('账本例外：积分流水页保留 4 位小数（账不取整，否则对不上余额）', async () => {
  // 读数可以取整，账本不行：流水页把 −21.1354 显示成 −21 会让用户对不上余额末位。
  const billing = await read('src/client/BillingPage.tsx')
  assert.match(billing, /toFixed\(4\)/, '流水页金额必须保留 4 位小数（账本口径，不跟着读数取整）')
})
