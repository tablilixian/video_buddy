/**
 * CV-553 · 「增加参考图」弹出列表：贴着 + 瓦片展开 + 悬停大图预览守卫。
 *
 * 锁住三件事：
 * 1. 位置：`.csRefMenuPop` 必须在 `.csRefAddWrap`（position: relative）里，和 + 瓦片
 *    同一个包含块 —— 旧实现直接挂在 `.csInputCardRefs` 下，包含块成了整张卡
 *    （`.csNodeInputCard`），列表掉到整张卡下方；
 * 2. 悬停预览：候选行带 `.csRefMenuItemPreview`（同一张 candidate.url，aria-hidden），
 *    CSS 默认 display:none，hover / focus-visible 才浮出（176px，菜单右侧，pointer-events:none）；
 * 3. 亮色主题有预览浮层覆盖（背景 / 边框 / 阴影 / 图底）。
 *
 * 运行：npm run test:smoke
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const read = async (relative) => readFile(new URL(`../${relative}`, import.meta.url), 'utf8')

test('CV-553 位置：+ 瓦片与弹出列表同处 .csRefAddWrap，列表贴着瓦片正下方', async () => {
  const card = await read('src/client/canvas/NodeInputCard.tsx')
  const wrapStart = card.indexOf('<div className="csRefAddWrap">')
  assert.ok(wrapStart > 0, '必须定义 .csRefAddWrap 包裹层')
  const addAt = card.indexOf("className={atMax ? 'csRefAdd full' : 'csRefAdd'}", wrapStart)
  const popAt = card.indexOf('<div className="csRefMenuPop">', wrapStart)
  assert.ok(addAt > wrapStart && popAt > addAt, '+ 瓦片与 .csRefMenuPop 必须都在 .csRefAddWrap 内（先瓦片后弹层）')
  // 弹层必须在 wrap 内闭合（wrap 结束后才回到 .csInputCardRefs 的收尾）。
  const wrapEnd = card.indexOf('\n          </div>\n        </div>\n      )}', popAt)
  assert.ok(wrapEnd > popAt, '.csRefAddWrap 必须在弹层之后闭合')
})

test('CV-553 悬停预览：候选行带大图浮层（同一图源、aria-hidden、不拦点击）', async () => {
  const card = await read('src/client/canvas/NodeInputCard.tsx')
  const popStart = card.indexOf('<div className="csRefMenuPop">', card.indexOf('<div className="csRefAddWrap">'))
  const item = card.slice(card.indexOf('className="csRefMenuItem"', popStart), card.indexOf('))}', popStart))
  assert.match(item, /<img className="csRefMenuItemThumb" src=\{candidate\.url\} alt="" \/>/, '列表行保留小缩略图')
  assert.match(item, /<span className="csRefMenuItemPreview" aria-hidden="true">\s*<img src=\{candidate\.url\} alt="" \/>\s*<\/span>/, '候选行必须带同源大图预览（aria-hidden）')
})

test('CV-553 样式：弹层锚定瓦片、预览默认隐藏且 hover/focus 浮出、亮色有覆盖', async () => {
  const styles = await read('src/client/styles.ts')
  assert.match(styles, /\.csRefAddWrap \{ position: relative; display: inline-flex;/, '包裹层必须 position: relative')
  assert.match(styles, /\.csRefMenuPop \{\s*position: absolute; top: calc\(100% \+ 9px\); left: 0;/, '弹层相对瓦片向下展开')
  assert.match(styles, /\.csRefMenuItemPreview \{\s*display: none; position: absolute; left: calc\(100% \+ 10px\)/, '预览默认隐藏、浮在菜单右侧')
  assert.match(styles, /\.csRefMenuItemPreview \{[^}]*width: 176px; height: 176px;[^}]*pointer-events: none;/, '预览 176px 且不拦点击')
  assert.match(styles, /\.csRefMenuItem:hover \.csRefMenuItemPreview,\s*\n\.csRefMenuItem:focus-visible \.csRefMenuItemPreview \{ display: block; \}/, 'hover / 键盘聚焦才显示')
  assert.match(styles, /body:not\(\[data-ds-dark-theme\]\) \.csRefMenuItemPreview \{[^}]*background: #ffffff;/, '亮色主题预览浮层有覆盖')
  assert.match(styles, /\.csRefMenuItemThumb \{ width: 24px; height: 24px;/, '列表小缩略图从 20px 提到 24px')
})
