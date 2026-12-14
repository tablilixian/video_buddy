/**
 * 摄像机四轴的**语义**守卫：轴 ↔ 中文名 ↔ placeholder 必须对位，且三处（面板 / 指令行 /
 * 底栏摘要）只能有**一份**来源。
 *
 * 改造前的三处错位（这次就是被它们暴露出来的）：
 * - label 漂成三处：底栏「相机 / 焦距」、副文案「机型 / 焦段」、brief 弹层「机身 / 焦段」；
 * - placeholder 语义错位：`40mm anamorphic` 落在**镜头**轴（那是焦距 + 画幅特性）、
 *   `T2.0` 落在**焦距**轴（那是光圈，且是 T-stop）、`浅景深` 落在**光圈**轴（那是景深效果）；
 * - 光圈口径混用：清单是 f-stop（`f/1.4…f/16`），placeholder 却写 T-stop（`T2.0`）——
 *   等于示范一套、接受另一套。
 *
 * 反向变异锚：
 * ① 把 `focal.hint` 换回 `T2.0` / `aperture.hint` 换回 `浅景深` → 「hint 语义对位」必红；
 * ② 把 `lens.hint` 换回 `40mm anamorphic` → 「镜头轴不许含 mm」必红；
 * ③ `lookInstructionLines` 改回 `join(' / ')`（丢掉轴名）→ 「指令行带轴名」必红；
 * ④ 把选项行搬回 `hasLineage` 三元内 → 「无血缘也有入口」必红。
 *
 * 运行：corepack yarn build && corepack yarn test:smoke
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { RIG_AXES, DEFAULT_RIG, rigSummary, rigToPrefix } from '../lib/camera-rig.js'
import { lookInstructionLines } from '../lib/brief-rewrite.js'

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8')

test('brief-rig 轴语义：机身/镜头/焦距/光圈 与 placeholder 对位', () => {
  const axis = (key) => {
    const found = RIG_AXES.find(entry => entry.key === key)
    assert.ok(found, `缺少轴 ${key}`)
    return found
  }
  assert.deepEqual(RIG_AXES.map(entry => entry.label), ['机身', '镜头', '焦距', '光圈'],
    '列序与中文名必须固定：机身 / 镜头 / 焦距 / 光圈（「相机」是整机，「焦段」指变焦范围）')
  assert.equal(axis('body').hint, 'ARRI Alexa 35', '机身轴的示例必须是机身型号')
  assert.equal(axis('lens').hint, '阿莱 Signature', '镜头轴的示例必须是镜头型号')
  assert.equal(axis('focal').hint, '40mm', '焦距轴的示例必须是焦距（含 mm）')
  assert.equal(axis('aperture').hint, 'f/2.8', '光圈轴的示例必须是 f-stop（与清单 f/1.4…f/16 同源）')
  assert.doesNotMatch(axis('lens').hint, /\d+\s*mm/, '镜头轴不许出现 mm（那是焦距，塞进来就会两边都错）')
  assert.doesNotMatch(axis('focal').hint, /^T\d/, '焦距轴不许写 T-stop')
  assert.doesNotMatch(axis('aperture').hint, /景深/, '景深效果不是光圈值，不许放在光圈轴')
})

test('brief-rig 指令行：部分填充带轴名，全空跟随正文，默认值完整', () => {
  const partial = lookInstructionLines({ rig: { body: 'ARRI Alexa 35', focal: '24mm' } })
  const rigLine = partial.find(line => line.startsWith('摄像机：'))
  assert.equal(rigLine, '摄像机：机身 ARRI Alexa 35 · 焦距 24mm',
    '可部分填充 ⇒ 必须带轴名（否则「ARRI Alexa 35 / 24mm」分不清是机身+焦距还是机身+镜头）')
  const empty = lookInstructionLines({}).find(line => line.startsWith('摄像机：'))
  assert.equal(empty, '摄像机：跟随正文（不要额外发明器材）', '全空必须说「跟随正文」，不许自己编器材')
  const full = lookInstructionLines({ rig: { ...DEFAULT_RIG } }).find(line => line.startsWith('摄像机：'))
  assert.equal(full, '摄像机：机身 潘那维申 DXL2 · 镜头 阿莱大师定焦 · 焦距 35mm · 光圈 f/4',
    '四轴齐时按列序带轴名（相机 / 焦段这类旧词已退役）')
})

test('brief-rig 单源：两个入口都不许自持 label / hint / 候选清单', async () => {
  const brief = await read('src/client/canvas/BriefEditor.tsx')
  const card = await read('src/client/canvas/NodeInputCard.tsx')
  for (const [name, source] of [['BriefEditor', brief], ['NodeInputCard', card]]) {
    assert.doesNotMatch(source, /RIG_AXES = \[/, `${name} 不许自持 RIG_AXES（三处措辞就是这样漂开的）`)
    assert.doesNotMatch(source, /40mm anamorphic/, `${name} 不许再出现错位的 hint`)
    assert.match(source, /from '\.\.\/\.\.\/camera-rig\.js'/, `${name} 必须消费 camera-rig`)
  }
  assert.match(brief, /rigSummary\(brief\.look\.rig\)/, 'brief 侧 chip 文案必须与底栏共用同一份摘要规则')
})

test('brief-rig 入口：无血缘也渲染选项行（rig 不依赖母语原文）', async () => {
  const brief = await read('src/client/canvas/BriefEditor.tsx')
  const lookRow = brief.indexOf('<div className="csBriefLookRow">')
  const noLineage = brief.indexOf('csBriefNoLineage')
  assert.ok(lookRow > 0 && noLineage > 0, '两个标记都必须存在')
  assert.ok(lookRow > noLineage,
    '选项行必须在 hasLineage 三元**之外**（改造前在之内 ⇒ 无血缘节点摄像机零入口）')
  assert.match(brief, /<RigPicker\n\s+tone="theme"\n\s+channel="rewrite"/, 'brief 侧必须挂同一个 RigPicker（tone=theme）')
  // 摘要与「当前配置」必须来自共享实现，不许在组件里另算一套。
  assert.match(brief, /rigSummary/, '摘要走 camera-rig.rigSummary')
  assert.ok(rigToPrefix({ ...DEFAULT_RIG }).length > 0, '默认四轴必须能拼成前缀（守卫默认值没被清空）')
  assert.equal(rigSummary({ ...DEFAULT_RIG }), '35mm · f/4 +2', '摘要规则对两通道完全一致')
})

test('单源：候选清单字面量在客户端组件目录里**一处都不许有**', async () => {
  const dir = new URL('../src/client/canvas/', import.meta.url)
  const { readdir } = await import('node:fs/promises')
  const entries = await readdir(dir)
  const hits = []
  for (const name of entries.filter(entry => entry.endsWith('.tsx'))) {
    const source = await readFile(new URL(name, dir), 'utf8')
    // 只认「候选值」本身：注释里提旧型号（解释历史）不算第二份清单。
    const body = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
    if (/潘那维申 DXL2|阿莱大师定焦|阿莱 Signature/.test(body)) hits.push(name)
  }
  assert.deepEqual(hits, [], `候选清单只允许在 src/camera-rig.ts（这些文件各有一份：${hits.join(', ')}）`)
})
