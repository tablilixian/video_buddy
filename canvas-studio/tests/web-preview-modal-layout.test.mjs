/**
 * A-11 高度链回归：网页预览弹层的控制条不得被裁掉（CV-500 P2-1）。
 *
 * ## 为什么读源码断言，而不是「假装有 DOM」
 *
 * 真机故障是**布局链**问题：`stage` 用 `height: max(240px, calc(100vh - 200px))` +
 * `flex: none`，而 `.csModal` 的 `max-height: calc(100% - 48px)` 里的 `%` 基准是
 * backdrop 的 grid area —— Electron 下 backdrop 是 `position:fixed; inset:0`，
 * **不含标题栏**；`vh` 却含标题栏。两个基准差一个标题栏（≈37px），于是
 * header(63px) + stage(vh−200) 吃满卡片，41px 控制条溢出卡片下沿，被
 * `overflow: hidden` 裁到只剩 4px —— 真机表现就是「按钮一个都没有」。
 *
 * 在 node:test 里渲染 Electron + Chromium 的 CSS 需要整套布局引擎，成本与收益不成比例；
 * 用假 DOM 断言「能渲染出按钮」只能证明 React 树里有按钮，证明不了它**可见**。
 * 所以这里守的是**修复的形状**：stage 必须是唯一可收缩项（`flex: 1 1 auto` +
 * `minHeight: 0`），控制条必须显式不收缩（`flex: 0 0 auto`），且旧定高不得回潮。
 * 真实可见性由 B6-1 真机验收（DevTools 读 `#controls` 的 `clientHeight` ≥41px）。
 *
 * 同族先例：`.csVideoStage`（styles.ts）早已是这套写法，注释写明「把剩余高度让给
 * 标题栏和控制条」；网页预览当初沿用了 `.csImagePreviewStage` 的旧写法才漏掉。
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const SOURCE = readFileSync(resolve(HERE, '../src/client/canvas/WebPreviewModal.tsx'), 'utf8')

/** 去掉 `//` 行注释（注释里提到旧写法不代表代码里还在用）。 */
function stripLineComments(text) {
  return text.split('\n').map((line) => line.replace(/\/\/.*$/u, '')).join('\n')
}

/**
 * 取 `anchor` 之后第一个 `style={{ … }}` 的**内层对象文本**（花括号配平）。
 * 只截这一段而不是「往后若干字符」，否则会连下一个元素的内联样式一起读到 ——
 * 例如占位盒的 `flex: 'none'`（那是正确的，不该收缩）会被误判成 stage 回潮。
 */
function styleObjectAfter(anchor) {
  const at = SOURCE.indexOf(anchor)
  assert.notEqual(at, -1, `源码里找不到锚点 ${anchor} —— 组件结构变了，本测试需要跟着改`)
  const styleAt = SOURCE.indexOf('style={{', at)
  assert.notEqual(styleAt, -1, `${anchor} 之后没有内联 style —— 修复可能被挪走了`)
  let depth = 0
  let start = -1
  for (let i = styleAt + 'style='.length; i < SOURCE.length; i += 1) {
    const ch = SOURCE[i]
    if (ch === '{') {
      depth += 1
      if (depth === 2) start = i + 1
    } else if (ch === '}') {
      depth -= 1
      if (depth === 1 && start !== -1) return stripLineComments(SOURCE.slice(start, i))
    }
  }
  assert.fail(`${anchor} 的 style 对象没有配平`)
}

test('A-11 高度链回归：stage 是唯一可收缩项（flex: 1 1 auto + minHeight: 0）', () => {
  const stage = styleObjectAfter('className="csImagePreviewStage"')
  assert.match(stage, /flex:\s*'1 1 auto'/u, 'stage 必须吃剩余高度（此前 flex:none 把收缩压力全推给控制条）')
  assert.match(stage, /minHeight:\s*0/u, 'flex 子项默认 min-height:auto 会拒绝收缩到内容以下，必须显式归零')
})

test('A-11 高度链回归：不得回退到「定高 + flex:none」', () => {
  const stage = styleObjectAfter('className="csImagePreviewStage"')
  assert.doesNotMatch(stage, /flex:\s*'none'/u, 'stage 一旦 flex:none，控制条会被压成 0 高并被 .csModal 的 overflow:hidden 裁掉')
  assert.doesNotMatch(
    stage, /calc\(\s*100vh/u,
    'stage 定高用的是 vh（含 Electron 标题栏），卡片 max-height 用的是 %（不含标题栏）'
    + ' —— 两个基准不一致必然让控制条溢出下沿。高度交给 flex 分配，不要再写定高。',
  )
  assert.doesNotMatch(stage, /height:\s*'max\(/u, '旧的 height: max(240px, …) 是这次故障的直接来源，不得回潮')
})

test('A-11 高度链回归：控制条显式不收缩（flex: 0 0 auto）', () => {
  // 控制条唯一识别特征：内边距 8px 12px（播放按钮 / 帧滑块的容器）。
  const line = SOURCE.split('\n').find((text) => text.includes("padding: '8px 12px'"))
  assert.ok(line !== undefined, '找不到控制条那一行（内边距 8px 12px）—— 组件结构变了')
  assert.match(line, /flex:\s*'0 0 auto'/u, '控制条必须显式 flex:0 0 auto；默认 0 1 auto 会被 stage 的定高挤成 0')
})
