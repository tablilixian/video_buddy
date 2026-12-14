/**
 * 运镜网格滚动条守卫（真机反馈：「右边的下拉条，比较难选中」）。
 *
 * 病根不是「样式没写」，是**写反了**：`width: 6px` 让视觉变细的同时把命中区也
 * 压到 6px —— 越细越难抓。所以修法不是加粗视觉，而是把「可拖面积」和「着色
 * 宽度」拆开：轨道 10px 好抓，滑块用 3px 透明边框 + `background-clip: padding-box`
 * 把着色区收回到 4px，看上去还是细的。
 *
 * 反向变异锚：
 * ① `width: 10px` 改回 6px → 断言 1 红（命中区又窄回去）；
 * ② 删掉滑块的透明边框 → 断言 2 红（视觉变成 10px 粗条，与面板细线风格不符）；
 * ③ 删 `scrollbar-gutter: stable` → 断言 3 红（换屏时四列宽度会跳）；
 * ④ 补一条 `scrollbar-width: thin` → 断言 4 红（新版 Chromium 会接管并让上面
 *    那套伪元素失效，等于把修复整条废掉）。
 *
 * 运行：corepack yarn build && corepack yarn test:smoke
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const styles = await readFile(new URL('../src/client/styles.ts', import.meta.url), 'utf8')

/** 取某条规则的声明块（styles.ts 是单行压缩写法，按 `{` … `}` 截）。 */
const block = (selector) => {
  const at = styles.indexOf(selector + ' {')
  if (at < 0) return ''
  const end = styles.indexOf('}', at)
  return styles.slice(at, end + 1)
}

test('运镜网格滚动条：命中区 10px（别再退回 6px）', () => {
  const bar = block('.csMvGrid::-webkit-scrollbar')
  assert.ok(bar.length > 0, '必须有 .csMvGrid::-webkit-scrollbar 规则')
  assert.match(bar, /width:\s*10px/, '可拖面积必须 10px —— 6px 就是真机「难选中」的原值')
  assert.doesNotMatch(bar, /width:\s*[0-8]px/, '不许退回 8px 以下的命中区')
})

test('运镜网格滚动条：视觉仍细（透明边框 + padding-box 收窄着色区）', () => {
  const thumb = block('.csMvGrid::-webkit-scrollbar-thumb')
  assert.match(thumb, /border:\s*3px solid transparent/, '滑块必须用透明边框把可拖区撑开')
  assert.match(thumb, /background-clip:\s*padding-box/, '透明边框 + padding-box 才是「外宽内细」，缺一条就变粗条')
  assert.match(thumb, /border-radius:\s*5px/, '圆角跟轨道半宽配套（5px）')
  assert.match(block('.csMvGrid::-webkit-scrollbar-track'), /background:\s*transparent/,
    '轨道必须透明 —— 不画一条贯穿整列的深色带')
})

test('运镜网格：槽位恒定，滚动条出现/消失时四列不跳', () => {
  const grid = block('.csMvGrid')
  assert.match(grid, /scrollbar-gutter:\s*stable/, '必须预留槽位，否则每次换屏卡宽都抖一下')
  assert.match(grid, /overflow-x:\s*hidden/, '横向必须裁掉（多 1px 都会顶出横向条）')
})

test('运镜网格滚动条：不许同时写 scrollbar-width（会整条废掉）', () => {
  assert.doesNotMatch(styles, /\.csMvGrid[^}]*scrollbar-width/, 
    '新版 Chromium 设了标准属性就接管，::-webkit-scrollbar 那套（含透明边框收窄）当场失效')
})
