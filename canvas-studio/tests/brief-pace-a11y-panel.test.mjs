/**
 * 节奏 chip 必须**复用运镜那套面板**——不是另起一套窄弹层。
 *
 * 背景：节奏原先自己写了一个 238px 的 5 项平铺列表（`.csBriefPaceItem`），
 * 与运镜的 688px `FilmSetupPanel` 是两套实现：没有卡面、没有段数预览，宽度/
 * 卡片尺寸/遮罩各写一份。用户口径是「就跟运镜一样」，所以这里锁死：
 *
 * 1. 节奏与运镜**渲染同一个组件**（`FilmSetupPanel`）+ 同一套 `.csChipPop csFilmPop`；
 * 2. `tab` 受控（点哪个 chip 停在哪个 tab），不再是 `tab="moves"` 写死 + 空 `onTabChange`；
 * 3. `paceIndex` 未命中不许把 -1 喂给轮播位移（会多算一格、卡停错位）；
 * 4. `onPaceChange` 必须真写入 brief（原来 `() => {}` ＝ 点了没反应）；
 * 5. 旧列表的类名与样式一起删干净（留着就是下次又被捡回去用）。
 *
 * 反向变异锚：
 * ① 把节奏弹层改回 `<span className="csChipPop csBriefPop">` → 断言 1 红；
 * ② 把 `onTabChange={setFilmTab}` 改回 `() => {}` → 断言 2 红；
 * ③ 去掉 `Math.max(0, …)` → 断言 3 红；
 * ④ 把 `onPaceChange` 改回空函数 → 断言 4 红；
 * ⑤ 恢复一条 `.csBriefPaceItem` → 断言 5 红。
 *
 * 运行：corepack yarn build && corepack yarn test:smoke
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8')

test('节奏 chip：与运镜渲染同一个面板 + 同一套 688 弹层类名', async () => {
  const editor = await read('src/client/canvas/BriefEditor.tsx')

  // 两条 chip 各自一个 .csInputSel，弹层都必须挂 csFilmPop（688，与底栏运镜同款）。
  const filmPops = editor.match(/csChipPop csFilmPop/g) ?? []
  assert.equal(filmPops.length, 2, '运镜与节奏两处弹层都要挂 csFilmPop（节奏不许再有自己的窄弹层）')
  assert.doesNotMatch(editor, /csBriefPop/, '旧的窄弹层类名必须删干净')

  // 面板内容只允许有一个来源：本地 filmPanel() 产出，两处都调它。
  assert.equal((editor.match(/\{filmPanel\(\)\}/g) ?? []).length, 2, '两个 chip 必须共用同一个面板产出函数')
  assert.match(editor, /const filmPanel = \(\): ReturnType<typeof import\('react'\)\.createElement> => \(/, '面板产出必须收敛成一处')
})

test('节奏 chip：tab 受控（点哪个 chip 停在哪个 tab），不留空回调', async () => {
  const editor = await read('src/client/canvas/BriefEditor.tsx')
  assert.match(editor, /const \[filmTab, setFilmTab\] = useState<FilmTab>\('moves'\)/, 'tab 必须是本地受控状态')
  assert.match(editor, /onTabChange=\{setFilmTab\}/, '面板 tab 必须能切（空回调 = 死按钮）')
  assert.doesNotMatch(editor, /onTabChange=\{\(\) => \{\}\}/, '不许再留空 onTabChange')
  assert.doesNotMatch(editor, /tab="moves"/, 'tab 不许写死：写死就切不动')
  assert.doesNotMatch(editor, /tab="pace"/, 'tab 不许写死：写死就切不动')
  // 打开时按 chip 落 tab
  assert.match(editor, /setFilmTab\('moves'\)\n\s+setPop\(pop === 'moves' \? null : 'moves'\)/, '运镜 chip 打开时 tab 落在运镜')
  assert.match(editor, /setFilmTab\('pace'\)\n\s+setPop\(pop === 'pace' \? null : 'pace'\)/, '节奏 chip 打开时 tab 落在节奏')
})

test('节奏 chip：paceIndex 不许把 -1 喂给轮播 + 选择必须真写入 brief', async () => {
  const editor = await read('src/client/canvas/BriefEditor.tsx')
  assert.match(
    editor,
    /paceIndex=\{Math\.max\(0, FILM_PACES\.findIndex\(pace => pace\.en === brief\.look\.pace\)\)\}/,
    'findIndex 未命中回 -1，轮播位移会多算一格（卡停错位）——必须夹到 0（= 自动档）',
  )
  assert.match(editor, /onPaceChange=\{\(index\) => \{/, '节奏必须真的提交（原来 () => {} 等于点了没反应）')
  assert.match(editor, /commitLook\(\{ pace: next\.en \}\)/, '节奏档位必须写进 brief.look.pace')
  assert.doesNotMatch(editor, /onPaceChange=\{\(\) => \{\}\}/, '不许再留空 onPaceChange')
})

test('节奏：旧 5 项列表的实现与样式一起删干净', async () => {
  const editor = await read('src/client/canvas/BriefEditor.tsx')
  const styles = await read('src/client/styles.ts')
  assert.doesNotMatch(editor, /csBriefPaceItem/, '旧列表按钮类名残留 = 两套实现并存')
  assert.doesNotMatch(editor, /FILM_PACES\.map/, '面板自己渲染 5 档（含自动），Editor 不该再排一遍列表')
  assert.doesNotMatch(styles, /\.csBriefPaceItem/, '旧列表样式残留 = 下次又被捡回去用')
  assert.doesNotMatch(styles, /\.csBriefPop\s*\{/, '旧的窄弹层基础样式已无引用')
})
