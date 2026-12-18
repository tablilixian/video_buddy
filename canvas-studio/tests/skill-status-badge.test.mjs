/**
 * CV-533：卡片角标不再显示「未装载」的守卫。
 *
 * ## 抓的是什么
 *
 * 2026-12-18 真机反馈（截图里红框那个角标）：「这个标记也先隐藏吧，这里面容易
 * 让用户不好理解」。卡片上的角标只有标记 + 三个字、没有解释正文 ——
 * 「⚠️ 未装载」的真实含义是「模型能看到它，但本项目还没装载，点「使用」即可」，
 * 而用户在卡片上读到的就是「技能没生效」。
 *
 * ## 为什么只能读源码断言
 *
 * 这段逻辑在 **client bundle** 里（tsdown 产物不可单测直连，仓库既有纪律），
 * 所以读源码断言「判定形状」——比断行为更脆，但比没有强。
 *
 * ## 这条守卫守的**不是**「藏起来」本身
 *
 * 藏「未装载」是对的，但**藏过头**同样是 bug：
 *
 * - 「有冲突」藏了 = 用户永远不知道自己被同名条目顶掉；
 * - 「扫描中」藏了 = 导入后的短暂窗口看起来像「什么都没发生」；
 * - 「未进列表」藏了 = 真失败没有提示；
 * - 把详情卡里的完整状态条也藏了 = 「我传了为什么没用」重新变成谜。
 *
 * 所以这里同时钉住「藏哪一态」「只在哪藏」「其余四态还在」「判定只有一处」。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const readSource = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8')

/** 剥块注释与整行注释（不做行内剥除：`https://` 里的 `//` 长在行中间）。 */
function stripComments(text) {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '')
}

const badge = stripComments(readSource('../src/client/SkillStatusBadge.tsx'))

/** 取某个函数的函数体（到下一个顶层 `}` 为止）。 */
function bodyOf(source, signature) {
  const start = source.indexOf(signature)
  assert.ok(start >= 0, `找不到 ${signature}`)
  const end = source.indexOf('\n}', start)
  assert.ok(end > start, `${signature} 的函数体找不到结尾`)
  return source.slice(start, end)
}

test('CV-533：卡片（compact）上「未装载」不渲染', () => {
  assert.match(
    badge,
    /if \(compact === true && hiddenOnCard\(kind\)\) return null/,
    '紧凑模式没有在「未装载」时返回空 —— 卡片上那个 ⚠️ 又会回来',
  )
})

test('CV-533：只藏「未装载」这一态，其余四态照旧', () => {
  const hidden = bodyOf(badge, 'export function hiddenOnCard')
  assert.match(hidden, /return kind === 'unloaded'/, '藏的态不止「未装载」—— 有冲突/扫描中/未进列表被一起藏了')
  for (const kind of ['scanning', 'missing', 'conflict', 'active']) {
    assert.ok(
      badge.includes(`${kind}: (`) || badge.includes(`${kind}: _`),
      `形态 ${kind} 在视图表里没了 —— 这一态在卡片上不该消失`,
    )
  }
})

test('CV-533：详情卡仍渲染完整状态条（那里才有解释正文）', () => {
  // 藏只在 compact 分支里生效：非紧凑路径必须照旧渲染 csSkillStatusFull。
  assert.match(badge, /csSkillStatusFull/, '详情卡的完整状态条不见了')
  const compactGuard = badge.indexOf('hiddenOnCard(kind)')
  const fullBlock = badge.indexOf('csSkillStatusFull')
  assert.ok(compactGuard >= 0 && fullBlock > compactGuard, '渲染顺序不对 —— 详情卡被 compact 的守卫误伤')
})

test('CV-533：判定只有一处（分类收口到 classifyStatus）', () => {
  const classify = bodyOf(badge, 'export function classifyStatus')
  assert.ok(classify.includes("catalogState === 'unknown'"), '扫描中的判定不在 classifyStatus 里')
  assert.ok(classify.includes("catalogState === 'missing'"), '未进列表的判定不在 classifyStatus 里')
  assert.ok(classify.includes("status === 'conflict'"), '有冲突的判定不在 classifyStatus 里')
  assert.ok(classify.includes("status === 'active'"), '已生效的判定不在 classifyStatus 里')
  // classifyStatus 之外不得再有第二处状态判定（否则两处会漂移）。
  const rest = badge.replace(classify, '')
  assert.ok(!/catalogState ===/.test(rest), 'classifyStatus 之外还有第二处 catalogState 判定 —— 两处会漂移')
  assert.ok(!/status ===/.test(rest), 'classifyStatus 之外还有第二处 status 判定 —— 两处会漂移')
})
