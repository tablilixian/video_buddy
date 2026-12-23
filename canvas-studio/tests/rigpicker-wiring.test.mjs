/**
 * `RigPicker` 的接线守卫：**两个 tone 必须只有类名之差**，新样式必须全主题变量。
 *
 * 为什么这条只能静态断言：`canvas-studio/tests` 没有 React 渲染设施（`grep
 * renderToStaticMarkup` 零命中），组件层的行为断言做不出来。所以
 * 「两 tone 结构一致」靠**单返回 + 类名映射表**在实现上成立（可静态验证：没有
 * `tone === 'dark'` 这种 JSX 分支），再用真机 4 形态走查兜底 —— 不为它硬造渲染测试。
 *
 * 反向变异锚：
 * ① 在 JSX 里加 `tone === 'dark' && …` 分支 → 「单返回、无分支」必红；
 * ② 删 `SKINS.theme` 任一类名 → 「两 tone 类名齐全」必红；
 * ③ 给 `.csRig*` 写回任何 `#` 色值 → 「theme 族零硬编码色」必红。
 *
 * 运行：corepack yarn build && corepack yarn test:smoke
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8')

test('RigPicker：单返回 + 两 tone 只差类名（无 tone 分支 JSX）', async () => {
  const picker = await read('src/client/canvas/RigPicker.tsx')
  assert.match(picker, /const SKINS: Record<'dark' \| 'theme', Skin> = \{/, '两 tone 必须是同一份类名映射表')
  assert.doesNotMatch(picker, /tone === 'dark' \?/, '结构不允许按 tone 分叉（分叉就会漂成两套 DOM）')
  assert.doesNotMatch(picker, /tone === 'theme' \?/, '结构不允许按 tone 分叉')
  assert.match(picker, /role="dialog"/, '面板必须声明 dialog 语义')
  assert.doesNotMatch(picker, /aria-modal/, '它不是模态（不锁背景），不许写 aria-modal')
  assert.doesNotMatch(picker, /onToggle/, '开关已删除（关闭 = 清空），不许留着开关回调')
  // 组件内不许再自持第二份清单 / 默认值：只 import。
  assert.doesNotMatch(picker, /潘那维申 DXL2/, '候选清单只允许在 src/camera-rig.ts（组件只 import）')
  assert.match(picker, /from '\.\.\/\.\.\/camera-rig\.js'/, '四轴逻辑必须消费根级唯一事实源')
})

test('RigPicker：两 tone 的类名映射键集合一致（缺一个就会长成两套 DOM）', async () => {
  const picker = await read('src/client/canvas/RigPicker.tsx')
  assert.match(picker, /dark: \{\n\s+pop: 'csChipPop csChipPopCamera'/, 'dark 必须沿用旧类名族（主题债单开，不在这笔翻）')
  assert.match(picker, /theme: \{\n\s+pop: 'csChipPop csRigPop'/, 'theme 必须走新的 .csRig* 族')
  for (const key of ['cols', 'label', 'step', 'input', 'config', 'foot', 'btn', 'btnDone']) {
    const hits = picker.match(new RegExp(`^\\s+${key}: `, 'gm')) ?? []
    assert.equal(hits.length, 2, `类名映射键 ${key} 必须两个 tone 各一份（现在 ${String(hits.length)} 份）`)
  }
})

test('styles：新增的 .csRig* 只准用主题变量（不得写死任何色值）', async () => {
  const styles = await read('src/client/styles.ts')
  const start = styles.indexOf('.csRigPop {')
  assert.ok(start > 0, '.csRigPop 必须存在（theme 族面板）')
  const end = styles.indexOf('.csRigBtnPrimary', start)
  assert.ok(end > start, '.csRigBtnPrimary 必须存在（底栏主按钮）')
  // 注释里提到旧色值属正常（它就是用来解释为什么要覆盖箭头的），只扫**声明**。
  const block = styles.slice(start, end).replace(/\/\*[\s\S]*?\*\//g, '')
  assert.equal(/#[0-9a-fA-F]{3,8}/.test(block), false,
    'theme 族出现硬编码色值 ⇒ 亮色主题下会翻车（旧深色是刻意留着的债，不许再添新的）')
  assert.match(block, /\.csRigPop::after \{[\s\S]*?background: var\(--cs-shell/, '气泡箭头必须覆盖成面板底色（T1，否则亮色下挂深色小三角）')
  // 旧 .csCamera* 的颜色一个字符都不许动（主题债单开一笔）。
  const legacy = styles.slice(styles.indexOf('.csChipPopCamera {'), styles.indexOf('.csRigPop {'))
  assert.match(legacy, /\.csCameraValue \{[\s\S]*?color: #ffb066/, 'dark 侧旧色值必须原样保留（这批改造不碰主题债）')
  assert.match(legacy, /\.csChipPopCamera \{ width: 352px; padding: 8px; \}/, '两个 tone 必须同宽（同一控件两个宽度会让用户以为功能不同）')
})

test('RigPicker 接线：两个入口各挂一次，tone 不许互换，开关已删', async () => {
  const card = await read('src/client/canvas/NodeInputCard.tsx')
  const brief = await read('src/client/canvas/BriefEditor.tsx')
  assert.match(card, /import \{ RigPicker \} from '\.\/RigPicker\.js'/, '底栏必须 import 共用组件')
  assert.match(brief, /import \{ RigPicker \} from '\.\/RigPicker\.js'/, 'brief 弹层必须 import 同一个组件')
  // tone 与通道必须成对出现：底栏 dark/prefix、brief theme/rewrite。互换就是「写错键」。
  assert.equal((card.match(/tone="dark"/g) ?? []).length, 1, '底栏只能是 dark（旧深色族）')
  assert.equal((card.match(/tone="theme"/g) ?? []).length, 0, '底栏不许用 theme')
  assert.equal((brief.match(/tone="theme"/g) ?? []).length, 1, 'brief 只能是 theme（主题变量）')
  assert.equal((brief.match(/tone="dark"/g) ?? []).length, 0, 'brief 不许用 dark')
  assert.match(card, /channel="prefix"/, '底栏写 cameraPrefix')
  assert.match(brief, /channel="rewrite"/, 'brief 写 look.rig')
  // 总开关删除：开关与清空写的是同一个结果（R3）。
  assert.doesNotMatch(card, /csCameraToggle/, '旧总开关的类名不许留在组件里')
  assert.doesNotMatch(card, /aria-checked=\{cameraOn\}/, '摄像机开关必须删除（关闭 = 清空；音频歌词那个 switch 与本组件无关）')
  // a11y：摄像机 chip 要 aria-haspopup + aria-expanded（R14）。
  // 2026-12-23 图片编辑卡改版：image 侧摄像机 chip 已移除，只剩 video 侧一处。
  assert.equal((card.match(/aria-haspopup="dialog"/g) ?? []).length, 1, '摄像机 chip 要声明 dialog 弹出（video 侧唯一入口）')
  assert.equal((card.match(/aria-expanded=\{openPop === 'camera'\}/g) ?? []).length, 1, 'chip 要报告展开态')
})
