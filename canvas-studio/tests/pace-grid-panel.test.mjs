/**
 * 节奏 tab = 网格（不是轮播），且**格子尺寸与运镜完全相同**。
 *
 * 真机验收后用户口径：节奏也「用格子的造型，跟运镜一样，用几个网格的形式显示」，
 * 并补充「格子尺寸跟运镜里面的尺寸相同，后续根据需要会进行扩充」。
 *
 * 所以节奏这一侧**不另立任何尺寸/列数参数**：直接复用 `.csMvGrid`（四列
 * minmax(0,1fr) + 滚动）+ `.csMvCard / .csMvPh / .csMvNm` 卡面。档位扩充时
 * 自动换行、跟运镜一样往下滚，不需要再调布局。
 *
 * 锁死四件事：
 * 1. 同一个网格容器与卡面类（不许自建 `csPcCard` 那一族）；
 * 2. **尺寸单源**：节奏不许自带列数（行内 style 或 `.csPcGrid` 规则都算破坏单源）；
 * 3. 单选语义：`aria-pressed` + 勾选角标只给当前档 + 点击传下标；
 * 4. 信息：段数角标（segs 0 = 不限）+ 指示条（0 不渲染）+ 档名 + 悬停说明。
 *
 * 反向变异锚：
 * ① 去掉 `className="csMvGrid"` 里的类 → 断言 1 红；
 * ② 给节奏加回行内 gridTemplateColumns → 断言 2 红；
 * ③ 删 `aria-pressed` → 断言 3 红；
 * ④ 把 `entry.segs > 0 ? \`${entry.segs} 段\` : '不限'` 改成恒显示「N 段」→ 断言 4 红；
 * ⑤ 样式里恢复一条 `.csPcStage`（轮播残留）→ 断言 5 红。
 *
 * 运行：corepack yarn build && corepack yarn test:smoke
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8')

/** 剥掉块注释 / 行注释：守卫只看代码，不被注释里的旧类名绊红。 */
const stripComments = (source) =>
  source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')

const panelCode = async () => stripComments(await read('src/client/canvas/FilmSetupPanel.tsx'))

test('节奏 tab：与运镜同一个 .csMvGrid + 同一套卡面类', async () => {
  const code = await panelCode()

  // 两个 tab 各一处：运镜一处、节奏一处，同一个容器类（数量也一起锁，少一处就红）。
  assert.equal((code.match(/className="csMvGrid"/g) ?? []).length, 2, '运镜与节奏必须都用同一个 .csMvGrid 容器')
  assert.match(code, /className=\{on \? 'csMvCard on' : 'csMvCard'\}/, '节奏卡面必须复用 .csMvCard（不许自建卡面）')
  assert.match(code, /className="csMvPh"/, '卡面框必须复用 .csMvPh')
  assert.match(code, /className="csMvNm"/, '卡名必须复用 .csMvNm')
  // 轮播结构必须彻底退场（留在文件里就是两套实现并存）。
  assert.doesNotMatch(code, /csPcTrack|csPcStage|csPcCard|csPcCardBody|csPcScrim|csPcVal|csPcAr/, '旧轮播结构必须删干净')
})

test('节奏 tab：尺寸单源 —— 不许自带列数（与运镜逐像素相同）', async () => {
  const code = await panelCode()
  const styles = stripComments(await read('src/client/styles.ts'))

  assert.doesNotMatch(code, /gridTemplateColumns/, '节奏不许自带列数：尺寸归 .csMvGrid 一处，两处会漂移')
  assert.doesNotMatch(code, /csPcGrid/, '节奏不许有自己的网格变体类（尺寸一律继承）')
  assert.doesNotMatch(styles, /\.csPcGrid\b/, '样式里也不许留节奏专属网格规则')

  // 列宽定义只允许有一处（运镜那份）——节奏与它共享。
  const defs = styles.match(/grid-template-columns:\s*repeat\(4,\s*minmax\(0,\s*1fr\)\)/g) ?? []
  assert.equal(defs.length, 1, `四列定义必须单源（实测 ${defs.length} 处；多一处就是尺寸漂移的入口）`)
  // 网格要能随档位扩充滚动（与运镜一致），不是写死高度不滚。
  const grid = styles.match(/\.csMvGrid \{[^}]*\}/)?.[0] ?? ''
  assert.match(grid, /overflow-y: auto/, '网格必须可滚动（档位以后扩充，跟运镜一样往下滚）')
  assert.match(grid, /scrollbar-gutter: stable/, '滚动条出现/消失时四列宽度不能抖')
})

test('节奏 tab：单选语义（aria-pressed + 勾选角标只给当前档 + 点击传下标）', async () => {
  const code = await panelCode()

  assert.match(code, /const on = index === paceIndex/, '选中判定必须按档位下标（单选）')
  assert.match(code, /aria-pressed=\{on\}/, '单选按钮必须有 aria-pressed（读屏能听出当前档）')
  assert.match(code, /onClick=\{\(\) => \{ onPaceChange\(index\) \}\}/, '点卡必须直接把该档下标交给 onPaceChange')
  assert.match(code, /\{on && \(\s*<span className="csPcPick"/, '勾选角标只在当前档渲染')
  assert.doesNotMatch(code, /上一档节奏|下一档节奏/, '不得残留轮播的翻页箭头（与「点卡即选」重复）')
})

test('节奏 tab：段数信息完整（角标 0=不限 + 指示条 0 不渲染 + 档名 + 悬停说明）', async () => {
  const code = await panelCode()

  assert.match(code, /entry\.segs > 0 \? t\('filmSegs', \{ count: entry\.segs \}\) : t\('filmPaceUnlimited'\)/, '自动档（segs=0）必须写「不限」，不能显示 0 段')
  const dict = await read('src/client/studio-ui-dicts.ts')
  assert.match(dict, /filmPaceUnlimited: '不限'/, '「不限」真值必须保留在字典')
  assert.match(code, /entry\.segs > 0 && \(/, '自动档不得渲染剪辑率指示条')
  assert.match(code, /csMvNm">\{filmPaceLabel\(entry, snapshot\.active\)\}/, '卡名必须显示档名（英文界面用 en）')
  assert.match(code, /title=\{`\$\{filmPaceLabel\(entry, snapshot\.active\)\} · \$\{filmPaceTip\(entry, snapshot\.active\)\}`\}/, '档位说明必须挂在 title 上（悬停可读）')
})

test('节奏 tab：旧轮播结构/样式删干净，不留悬空规则', async () => {
  const styles = stripComments(await read('src/client/styles.ts'))
  for (const dead of ['\\.csPcStage', '\\.csPcTrack', '\\.csPcCard', '\\.csPcCardBody', '\\.csPcScrim', '\\.csPcVal', '\\.csPcAr', '\\.csPcName', '\\.csPcIcon', '\\.csPcEn', '\\.csPcTileTip', '\\.csFilmPanePace']) {
    assert.doesNotMatch(styles, new RegExp(dead + '\\b'), `旧规则 ${dead} 已无引用，留着下次会被捡回去用`)
  }
  // 轮播轨道是 styles.ts 里最后一处 will-change；改网格后必须归零。
  assert.equal((styles.match(/will-change/g) ?? []).length, 0, '轮播轨道已删，will-change 必须为 0（合成层纪律）')
})
