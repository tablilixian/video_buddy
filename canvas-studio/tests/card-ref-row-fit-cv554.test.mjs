/**
 * CV-554 · 参考行不再从卡片右缘突出（box-sizing 守卫）。
 *
 * 抓的是什么：`.csCardRefRow`（四视图轻量卡 / 交给 agent 卡共用参考行）写了
 * `width: 100%` + `padding: 9px 10px` + `border: 1px`，缺 `box-sizing: border-box`
 * 时按 content-box 计算，整行宽度 = 父宽 + 20 + 2，右缘从卡片里探出 22px
 * （2026-12-23 用户验收截图红框处）。
 *
 * 运行：npm run test:smoke
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const read = async (relative) => readFile(new URL(`../${relative}`, import.meta.url), 'utf8')

test('CV-554 .csCardRefRow：width:100% + padding + border 必须配 box-sizing: border-box', async () => {
  const styles = await read('src/client/styles.ts')
  const rule = styles.match(/(?:^|\n)\.csCardRefRow\s*\{[^}]*\}/)?.[0] ?? ''
  assert.ok(rule.length > 0, '必须定位到 .csCardRefRow 规则')
  assert.match(rule, /width:\s*100%/, '参考行仍占满卡片内容宽')
  assert.match(rule, /padding:\s*9px 10px/, '内边距规格不变')
  assert.match(rule, /border:\s*1px solid/, '边框规格不变')
  assert.match(rule, /box-sizing:\s*border-box/, '必须 border-box，否则整行右缘探出卡片 22px')
})

test('CV-554 同类风险面：卡片族里 width:100% 的带边框控件都已是 border-box', async () => {
  const styles = await read('src/client/styles.ts')
  const rules = styles.split(/\n(?=[.#a-zA-Z\[])/)
  const offenders = rules.filter((chunk) => {
    const head = chunk.slice(0, chunk.indexOf('{') + 1)
    if (!/^\.cs(Card|Agent|Aud)[A-Za-z]*\s*\{/.test(head)) return false
    const body = chunk.slice(0, chunk.indexOf('}') + 1)
    if (!/width:\s*100%/.test(body)) return false
    if (!/(padding|border):/.test(body)) return false
    return !/box-sizing:\s*border-box/.test(body)
  }).map(chunk => chunk.slice(0, chunk.indexOf('{')).trim())
  assert.deepEqual(offenders, [], `这些 width:100% 带 padding/border 的卡片类缺 box-sizing: border-box：${offenders.join(', ')}`)
})
