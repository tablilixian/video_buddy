/**
 * T-24 创作分册门禁（CV-500）。
 *
 * ## 为什么这本分册要有闸
 *
 * §14.4 实测：双盲 6 样本里只有 **2/6** 写了 `data-bind`，这是 LLM 写逐镜 HTML 唯一的
 * 真实短板。T-24 的判据是「用这本分册重跑 6 样本，`data-bind` 遵守率 ≥5/6」——
 * 而分册一旦写歪（正例用了判红的写法、骨架抄了就红、把 60% 覆盖率下限漏掉），
 * 它比没有更坏：模型照它写，全批卡在预检上。
 *
 * ## 因此本闸不检查「有没有这本文件」，只检查三件能证伪的事
 *
 * 1. **骨架真过闸**：把分册里的骨架代码块抽出来，配真 `tokens.css` 跑**全规则**预检。
 *    分册与判据对不上时最先红的是这里。
 * 2. **正例够多且是真的**：`data-bind` 正例至少 4 种形态（单值 / 数字+单位 / 嵌套 / 多站点），
 *    且反例里点名了 `{{token}}` 与「绑到对象」这两种最常踩的坑。
 * 3. **硬约束的数字不许漂**：60% 覆盖率下限、`data-canvas` / `data-shot-seconds` /
 *    `data-loop` 三个属性、零 `<script>` —— 任一条被删就等于把判据从分册里抹掉。
 *
 * 运行：corepack yarn workspace canvas-studio test:smoke
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cp, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { loadHtmlDocument } from '../lib/web-native/document.js'
import { runPreflight } from '../lib/web-native/preflight.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, '..')
const BOOKLET = join(ROOT, 'skills', 'canvas-studio-creation', 'references', 'web-native-authoring.md')
const SKILL = join(ROOT, 'skills', 'canvas-studio-creation', 'SKILL.md')
const ACCEPT = join(HERE, 'fixtures', 'web-native', 'accept')
const CANVAS = { width: 1920, height: 1080 }

/** 抽出带 `@@skeleton` 标记的那个代码块（只有一份，重复标记直接判红）。 */
function skeletonOf(markdown) {
  const blocks = [...markdown.matchAll(/```html\n([\s\S]*?)```/gu)].map((m) => m[1])
  const marked = blocks.filter((block) => block.includes('@@skeleton'))
  assert.equal(marked.length, 1, `分册里应恰有 1 个带 @@skeleton 标记的骨架块，实际 ${marked.length} 个`)
  return marked[0]
}

test('T-24 分册存在且不是空壳（§0 data-bind 前置 + 七条约束 + 骨架）', async () => {
  const body = await readFile(BOOKLET, 'utf8')
  assert.ok(Buffer.byteLength(body) > 6000, `分册过薄（${Buffer.byteLength(body)} B）—— 细则没写进去`)
  for (const marker of ['data-bind', 'WN-01', 'WN-02', 'WN-03', 'WN-04', 'WN-05', 'WN-06', 'WN-07', 'WN-09', '@@skeleton']) {
    assert.ok(body.includes(marker), `分册缺 ${marker} —— 要么漏了约束，要么骨架块被删`)
  }
  // §0 必须前置：data-bind 那一节出现在第一条硬约束之前（分册的核心结论是「先记这条」）。
  const bindAt = body.indexOf('## 0')
  const rulesAt = body.indexOf('## 1 七条硬约束')
  assert.ok(bindAt > 0 && rulesAt > bindAt, '`data-bind` 必须作为 §0 前置，不能被排到约束表后面')
})

test('T-24 分册的四种 data-bind 正例都在（单值 / 数字+单位 / 嵌套 / 多站点）', async () => {
  const body = await readFile(BOOKLET, 'utf8')
  const section = body.slice(body.indexOf('### 正例'), body.indexOf('### 反例'))
  const sites = [...section.matchAll(/data-bind="([^"]+)"/gu)].map((m) => m[1])
  assert.ok(sites.includes('kpi_value'), '缺「单值」正例')
  assert.ok(sites.includes('kpi_unit'), '缺「数字 + 单位拆两处」正例')
  assert.ok(sites.includes('hero.title'), '缺「嵌套数据用点号下钻」正例')
  const duplicated = sites.filter((token) => sites.indexOf(token) !== sites.lastIndexOf(token))
  assert.ok(duplicated.length > 0, '缺「同一 token 绑多处」正例')
  // 反例必须点名两个最常踩的坑，否则模型不知道它们为什么错。
  assert.ok(body.includes('{{kpi_value}}'), '反例要点名 {} 模板串残留')
  assert.ok(/绑到对象/u.test(body), '反例要点名「data-bind 绑到对象」')
  // WN-06 的硬判据必须写在**讲动画那一节**里（只写在自检清单里不够 —— 模型是照着那节写代码的）。
  const animationSection = body.slice(body.indexOf('## 3 动画'), body.indexOf('## 4 字体'))
  assert.ok(animationSection.length > 200, '§3 动画节缺失或过短')
  assert.match(animationSection, /镜时长\s*×\s*60%/u, '§3 必须写出「finite 最晚结束 ≥ 镜时长 × 60%」这条硬判据')
  assert.match(animationSection, /infinite/u, '§3 必须说清 infinite 不豁免这条')
})

// ── CV-502 · N6：机制镜写镜前先过「要素清单 + 机位 + 可见性」──
test('N6 机制镜写镜前检查：三件套必须在 skill 分册里，且点名禁止无证据放行', async () => {
  const body = await readFile(BOOKLET, 'utf8')
  const start = body.indexOf('## 3.5')
  const end = body.indexOf('## 4 字体')
  assert.ok(start >= 0 && end > start, '缺少 §3.5 机制镜写镜前检查')
  const section = body.slice(start, end)
  assert.ok(section.length > 300, '§3.5 过短，写不清判据')
  assert.match(section, /要素清单/u, '必须要求先写要素清单')
  assert.match(section, /机位/u, '必须要求写机位并逐项核对可见性')
  assert.match(section, /看不见就换机位/u, '必须给出「机位导致不可见」的处理动作')
  assert.match(section, /acceptable|good enough/u, '必须点名禁止用「还行」放行')
  assert.match(body, /交稿自检（13 条/u, '§8 自检条数要同步')
  assert.match(body, /机制镜\*\*（§3\.5）/u, '§8 必须有机制镜那一条')
})

// ── CV-502 · B：日晷几何骨架（WN-14 的标记契约必须写进 skill）──
test('B WN-14 参数化骨架：四类标记与「只告警不阻断」都写进 §3.5', async () => {
  const body = await readFile(BOOKLET, 'utf8')
  const section = body.slice(body.indexOf('## 3.5'), body.indexOf('## 4 字体'))
  assert.match(body, /WN-14/u, '§1 质量 warning 表要点名 WN-14')
  assert.match(section, /data-mech="sundial"/u, '骨架必须是 opt-in 日晷镜，不能全局扫描')
  for (const marker of ['data-mech-role="sun"', 'data-mech-role="gnomon"', 'data-mech-role="shadow"',
    'data-mech-role="scale"', 'data-mech-role="reading"', 'data-mech-role="label"',
    'data-mech-at=', 'data-mech-from=', 'data-mech-to=', 'data-mech-box=']) {
    assert.ok(section.includes(marker), `骨架缺 ${marker} —— WN-14 检查不到这一项`)
  }
  assert.match(section, /只告警不阻断|warning/u, '必须说清 WN-14 不挡渲染')
  assert.match(section, /反侧/u, '必须说清影子锚点与太阳方向关系')
})

// ── CV-502 · D：先读 J5 大图、按需裁原图（减少 read_image 全图与 offload）──
test('D 取证顺序：§7.8 必须先 J5 大图，再 image_crop 原图，禁止一上来读全尺寸', async () => {
  const body = await readFile(BOOKLET, 'utf8')
  const start = body.indexOf('### 7.8')
  const end = body.indexOf('## 8 交稿自检')
  assert.ok(start >= 0 && end > start, '缺 §7.8 取证顺序')
  const section = body.slice(start, end)
  assert.match(section, /snapshot-large\.jpg/u, '一级必须点名 J5 大格图路径')
  assert.ok(section.indexOf('snapshot-large.jpg') < section.indexOf('image_crop'), '大图必须排在裁原图之前')
  assert.match(section, /image_crop\(rect/u, '二级必须给出裁原图工具与 rect 参数')
  assert.match(section, /IMAGE_OFFLOAD_REQUIRED/u, '三级必须写清 offload 后停止加图')
  assert.match(section, /同一张图只读一次/u, '必须禁止重复 read_image')
  const selfReview = body.slice(body.indexOf('### 7.7'), start)
  assert.match(selfReview, /J5 评审大图/u, '§7.7 自评也要先指到大图')
})

// ── CV-502 · C：无变更不重渲（三文件指纹 + force 出口）──
test('C 无变更不重渲：§7 必须写清三文件指纹、复用不写版本节点、force 出口', async () => {
  const body = await readFile(BOOKLET, 'utf8')
  const section = body.slice(body.indexOf('## 7 落盘与改稿循环'), body.indexOf('## 7.5'))
  assert.match(section, /无变更不重渲/u)
  for (const file of ['index.html', 'data.json', 'tokens.css']) {
    assert.ok(section.includes(file), `§7 指纹描述必须点名 ${file}`)
  }
  assert.match(section, /不新增版本节点/u, '复用不能变成又一张活动成片')
  assert.match(section, /force:true/u, '必须给同稿强渲的出口')
})

// ── CV-502 · A：渲染前先预览三帧（预览闸门不许被写回「先渲再看」）──
test('A 渲染前预览闸门：§7 必须先 web_preview_open 三帧再 web_render_shot', async () => {
  const body = await readFile(BOOKLET, 'utf8')
  const section = body.slice(body.indexOf('## 7 落盘与改稿循环'), body.indexOf('## 7.5'))
  assert.ok(section.length > 200, '§7 缺失或过短')
  const previewAt = [...section.matchAll(/web_preview_open\(\{[^}]*atFrame:\s*(\d+)/gu)].map((m) => Number(m[1]))
  assert.equal(previewAt.length, 3, `§7 的示例必须恰好预览三帧，实际 ${previewAt.length} 帧`)
  assert.deepEqual(previewAt, [...previewAt].sort((a, b) => a - b), '三帧必须按时间正序写')
  assert.ok(previewAt[0] === 0, '头帧必须从 0 开始')
  assert.ok(previewAt[2] > previewAt[1], '末帧必须晚于中帧')
  const firstRender = section.indexOf('web_render_shot')
  assert.ok(firstRender > section.lastIndexOf('web_preview_open'), '第一处 web_render_shot 必须排在三帧预览之后 —— 不许「先渲再看」')
  assert.match(section, /渲染前预览闸门/u, '必须写清这是硬前置，不是建议')
  assert.match(section, /预览不产生 mp4/u, '必须说清预览不落成片、不触发版本链')
  assert.match(section, /frames-2/u, '必须给末帧的算法，不许只举一个魔数')
})

// ── CV-502 · Q1 / Q2 / Q5：内容项、重复渲边界、首稿逐镜自评 ──
test('Q1/Q2/Q5：内容自检、重复渲边界与首稿自评都写进了 skill 分册', async () => {
  const body = await readFile(BOOKLET, 'utf8')
  const selfCheck = body.slice(body.indexOf('## 8 交稿自检'))
  assert.match(selfCheck, /内容项（Q1/u, 'Q1：自检表必须有内容项分组')
  assert.match(selfCheck, /acceptance/u, 'Q1：内容项要对照故事板 acceptance')
  assert.match(selfCheck, /内容三问/u, 'Q1：非机制镜也要过内容三问')
  assert.match(body, /边界（Q2）/u, 'Q2：重复渲约束要写清边界')
  assert.match(body, /不算违规/u, 'Q2：清单不齐的重渲不算违规')
  assert.match(body, /### 7\.7 首稿齐后先逐镜自评/u, 'Q5：首稿齐后先自评再交付')
  assert.match(body, /❌/u, 'Q5：自评要允许标记缺项并重写')
})

test('CV-507 对齐：评审大图可读但只核对不重渲（§7.7 / §7.8 / Q2 / SKILL 工程卫生）', async () => {
  const body = await readFile(BOOKLET, 'utf8')
  const selfReview = body.slice(body.indexOf('### 7.7'), body.indexOf('### 7.8'))
  assert.match(selfReview, /只核对、不重渲/u, '§7.7 必须写清自评只核对不重渲')
  assert.match(selfReview, /不得据此发起重渲/u, '§7.7 必须禁止凭评审图目测发起重渲')
  const skill = await readFile(SKILL, 'utf8')
  assert.match(skill, /不得据此发起重渲/u, 'SKILL 工程卫生例外必须写明不据此重渲')
  assert.match(skill, /逐帧原图仍禁读/u, '例外不得放开逐帧原图')
})

test('T-24 分册骨架必须真过闸（抽出来配真 tokens.css 跑全规则预检）', async () => {
  const body = await readFile(BOOKLET, 'utf8')
  const skeleton = skeletonOf(body)
  const dir = await mkdtemp(join(tmpdir(), 'wn-authoring-'))
  await cp(join(ACCEPT, 'tokens.css'), join(dir, 'tokens.css'))
  await cp(join(ACCEPT, 'fonts'), join(dir, 'fonts'), { recursive: true })
  await writeFile(join(dir, 'index.html'), skeleton, 'utf8')

  // 骨架里 body 声明了 data-shot-seconds=6，预检从这里读镜时长。
  const doc = await loadHtmlDocument(join(dir, 'index.html'))
  const result = await runPreflight(doc, { canvas: CANVAS })
  const failures = result.results.filter((entry) => entry.ok === false && entry.severity === 'error')
  assert.deepEqual(
    failures.map((entry) => `${entry.id}: ${entry.detail}`), [],
    '分册骨架自己过不了预检 —— 模型抄了就红，这条必须先修',
  )
  assert.equal(result.ok, true)

  // 骨架不许带 <script>（seek 运行时由路由注入，页面自带会抢 currentTime）。
  assert.ok(!/<script/iu.test(skeleton), '骨架里不许出现 <script>')
  for (const attr of ['data-canvas="1920x1080"', 'data-shot-seconds="6"', 'data-loop="true"']) {
    assert.ok(skeleton.includes(attr), `骨架缺 ${attr} —— 画幅/时长/循环声明是渲染的输入`)
  }
  assert.ok(skeleton.includes('href="tokens.css"'), '骨架必须 link tokens.css（@font-face 与 --wn-* 全在里面）')
  // 字体走 token，不许写系统字体名（决策 B）。
  assert.ok(!/PingFang|-apple-system|Microsoft YaHei|Arial/iu.test(skeleton), '骨架里不许出现系统字体名')
})

test('T-24 分册被总纲指针覆盖（模型读得到才叫分册）', async () => {
  const skill = await readFile(SKILL, 'utf8')
  assert.ok(skill.includes('web-native-authoring.md'), '总纲的「分册一览」没指到 web-native-authoring.md')
  const catalog = await readFile(join(HERE, 'skill-catalog.test.mjs'), 'utf8')
  assert.ok(catalog.includes("'web-native-authoring.md'"), '分册清单 CREATION_BOOKLETS 没登记它（新增分册必须显式入清单）')
})
