/**
 * 视觉升维地板守卫（visual-direction-plan.md / -execution-plan.md）。
 *
 * 每条断言都对应一个**真实发生过的**问题，不是假想的：
 *
 * 1. 反引号守卫 —— styles.ts 的样式表装在模板字面量里。注释里写一个反引号就会
 *    把模板字符串撕裂，词法解析直接炸（tsdown PARSE_ERROR: Cannot assign to
 *    this expression）。2026-09-12 实测踩过，DD-03 又踩了一次（同一条守卫当场
 *    拦下，说明它值这个钱）。
 * 2. 幽灵令牌守卫 —— styles.ts 引用了 brand.ts 从未定义的 --cs-* 令牌。
 *    2026-09-12 实测抓到 4 个（--cs-text / --cs-text-muted / --cs-border /
 *    --cs-surface-raised），共 7 处引用，一直靠硬编码 fallback 撑着；其中
 *    #e8eaed 这类近白色文字在浅色主题下直接不可见。
 * 3. 空转令牌棘轮 —— brand.ts 定义了但 styles.ts 从不引用的令牌。DD-01 清点：
 *    44 个定义里 25 个空转。做成棘轮（只准减少、不准增加）而不是硬闸：基线
 *    非零，一步写「零空转」会当场挂，改不动任何东西。DD-03 已收窄到 11 个。
 * 4. 动效三语义白名单（DD-03 建）—— @keyframes 只能叫 develop/advance/yield。
 * 5. 不透明度唯一出口（DD-03 建）—— 状态不得自己写 opacity，只能写乘数。
 * 6. 血缘聚光 / 成片判定只有一份实现（DD-03 建）—— 客户端不得内联第二份。
 *
 * 4~6 是**读源码文本**的静态检查，不依赖 DOM，也不需要先 build；1~3 同理。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'

const readSrc = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8')

/**
 * 取某条 CSS 规则的**规则体**（「选择器 {」到下一个行首的右花括号之间）。
 *
 * 为什么不用「非右花括号」那类行内正则：C10 起 styles.ts 里有
 * `height: ${NODE_HEAD_HEIGHT}px`，插值本身自带一个右花括号，会把行内字符类
 * 提前截断 —— 于是「规则里有 cursor: grab 吗」还没读到 cursor 就被判否，
 * 而断言只说「必须可拖拽」，完全指不到真正的原因。踩过一次，故抽成辅助。
 *
 * 另外：本段注释里**不能出现形如 斜杠-星号-斜杠 的序列**（连正则里的
 * 非右花括号写法都会带上它），那会提前结束块注释，后面的中文全变成代码。
 *
 * **选择器必须整条匹配**（2026-09-14 补）：初版写的是 src.indexOf(选择器 + 空格 +
 * 左花括号)，而 indexOf 找的是**子串** —— 查 .csChat 时命中的是更靠前的
 * 「.csFrame[data-mode="lobby"] .csChat {」（lobby 态那条），拿回来的规则体驴唇
 * 不对马嘴，断言报的还是「必须相对定位」这种指不到原因的文本。
 * 同一个坑其实已经踩过两次：C5 的 .csErrorCard 当时靠「不用 ruleBody、改写行内
 * 正则」绕开了 —— 那条绕行本身就是这个坑的第二次现形，绕开不等于修好。
 * 现在要求选择器前面是**行首或逗号**：组选择器里每一项仍能命中，而复合选择器
 * 尾部的同名子串再也命中不了。
 */
const ruleBody = (src, selector) => {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const found = new RegExp(`(?:^|[,\\n])[ \\t]*${escaped}[ \\t]*\\{`).exec(src)
  if (found === null) return ''
  const body = src.slice(found.index + found[0].length)
  return body.slice(0, body.indexOf('\n}'))
}

const BRAND_SRC = readSrc('../src/brand.ts')
const STYLES_SRC = readSrc('../src/client/styles.ts')

/** styles.ts 里出现的全部 --cs-* 引用（var() 内）。 */
const referencedTokens = [...new Set(
  [...STYLES_SRC.matchAll(/var\(\s*(--cs-[a-z0-9-]+)/g)].map((m) => m[1]),
)].sort()

/** brand.ts 里定义的 --cs-* 令牌（字符串字面量，含 NON_COLOR_TOKENS 与两套 surface）。 */
const definedTokens = [...new Set(
  [...BRAND_SRC.matchAll(/'(--cs-[a-z0-9-]+)'/g)].map((m) => m[1]),
)].sort()

/** 某令牌是否被 styles.ts 以 var() 形式引用（负向先行断言防止前缀互相污染）。 */
const isReferenced = (token) =>
  new RegExp('var\\(\\s*' + token + '(?![\\w-])').test(STYLES_SRC)

/**
 * 已知空转令牌基线 —— 冻结于 2026-09-12（DD-01 落地时），DD-03 收窄一次。
 *
 * 性质：**棘轮**。往 brand.ts 加令牌时必须同批在 styles.ts 接上引用，否则下条
 * 断言会把该令牌报成「新增空转」并失败。修复某个空转项后，请顺手从这里删掉，
 * 保持清单与现实一致（清单只会变短）。
 *
 * DD-03 已接上 14 个（从清单删除）：--cs-fs-xs/sm/md/lg（节点卡字阶）、
 * --cs-space-1/2/3（节点内间距）、--cs-radius-pill（版本 chip）、
 * --cs-node-hi（悬停面）、--cs-dim（血缘聚光）、--cs-glow-accent（选中光晕）、
 * --cs-duration-fast/base（节点状态过渡）、--cs-teal（成片节点描边）、
 * --cs-shell-3（失效角标的凹陷底色）。
 * DD-04a：--cs-gold（时间轴参考轨 chip）。
 * DD-06：--cs-accent-deep（欢迎屏底部余晖）、--cs-fs-xl/2xl（首屏字阶）、
 * --cs-shadow-3（欢迎卡）、--cs-space-4..7（首屏间距）。
 * C2：--cs-shell-3 的**唯一**消费点（失效角标的凹陷底色）被角标带的共用材料
 * 取代，于是它变成空转 —— 已按棘轮规则直接从 brand.ts 删除，而不是塞回基线。
 * 新增：--cs-chip-bg / --cs-chip-line / --cs-chip-fg（压在画面上的角标材料）。
 * C10：上述三个 --cs-chip-* **同批删除**。它们的造出理由（「角标压在画面上，
 * 底和字必须自带」）随 C10 把头/脚做成真实布局行而失效 —— 牌面底下已经是节点面，
 * 材料交回宿主的 --dsw-alias-interactive-bg-hover / --cs-accent-soft，明暗两轨的
 * 对比度由宿主保证。同样按棘轮规则删除，不塞回基线。
 *
 * 收敛完成：仅剩的 --cs-canvas-bg-l1 已由 C7 首屏「未开拍的现场」自然消费
 * （.csLobbyHero 的 L1 底色），按棘轮规则从本基线移除 —— 基线清零。
 */
/**
 * 空转基线：`brand.ts` 有定义、`styles.ts` 引用 0 次的令牌白名单。
 *
 * **2026-09-15（CV-181 / E-3）首次非空 —— 四项**：
 * `--cs-accent-deep` / `--cs-fs-2xl` / `--cs-shadow-3` / `--cs-space-7`。
 *
 * 它们不是新令牌，是**消费方被删掉**之后暴露出来的：整屏欢迎卡那六个类
 * （`.csWelcome*`）从没有 JSX 消费方（见文件末尾 E-3 守卫），删掉之后才发现
 * **那张从未渲染过的卡片是这四个令牌唯一的引用点**。也就是说 DD-06 当时在
 * `.csWelcome` 上写「DD-06：accent-soft 主光晕 + accent-deep 底部余晖（顺带接线
 * 空转的 deep）」—— 它以为接上了，实际接的是一张永远不显示的卡片，
 * **accent-deep 的空转状态一天都没被解除过**。这次删除只是把它暴露出来。
 *
 * 为什么不顺手从 brand.ts 删掉：这四个都是**成套尺度的成员**
 * （间距 1~7、阴影 1~3、字阶 xs~2xl，且 accent-deep 在明暗两轨都有定义）。
 * 从一条完整尺度里抽掉一档，代价大于留着它 —— 下一块需要 48px 间距或三级阴影的
 * 面板会原样加回来，中间还得再改一次守卫。保留即「为后续批次预留」。
 *
 * 注意本清单是**双向**的：令牌一旦被接上引用，下面第二条棘轮会要求把它删掉，
 * 免得清单腐化成「谁也不敢删的名单」。（2026-09-30：`--cs-shadow-3` 由 REQ-003
 * Step 2 / CV-266 的就地编辑浮层接上，已按棘轮规则移出 —— 余三项。）
 */
const DEAD_TOKEN_BASELINE = [
  '--cs-accent-deep', // CV-181 / E-3：唯一消费方是已删的 .csWelcome 底部余晖
  '--cs-fs-2xl', // 同上：唯一消费方是已删的 .csWelcomeTitle
  // --cs-shadow-3 的消费方 .csNodePromptPanel 已随 REQ-029 拍板⑧（CV-281 Step 5）
  // 就地浮层退役而删除；令牌暂留 brand.ts（未来浮层预留）。
  '--cs-space-7', // 唯一消费方是已删的 .csWelcomeCard 内边距
]

test('守卫：styles.ts 不得含反引号（模板字面量会被撕裂）', () => {
  const ticks = [...STYLES_SRC.matchAll(/`/g)].length
  const lines = STYLES_SRC.split('\n')
  const offenders = lines
    .map((line, i) => ({ line: line.trim(), no: i + 1 }))
    .filter(({ line }) => line.includes('`'))
    .map(({ line, no }) => `${no}: ${line}`)
  assert.equal(
    ticks, 2,
    `styles.ts 只应有 2 个反引号（模板字面量的开闭定界符），实测 ${ticks} 个。`
    + `越界行：\n${offenders.join('\n')}`,
  )
})

test('守卫：styles.ts 引用的每个 --cs-* 都必须在 brand.ts 有定义（禁幽灵令牌）', () => {
  const ghosts = referencedTokens.filter((token) => !definedTokens.includes(token))
  assert.deepEqual(
    ghosts, [],
    '以下令牌在 styles.ts 被引用，但 brand.ts 从未定义 —— 它们会永远退回硬编码'
    + ` fallback（浅色主题下往往是错色）：${ghosts.join(', ')}`,
  )
})

test('DD-01 棘轮：brand.ts 新增令牌不得空转（空转集 ⊆ 基线）', () => {
  const dead = definedTokens.filter((token) => !isReferenced(token))
  const newlyDead = dead.filter((token) => !DEAD_TOKEN_BASELINE.includes(token))
  assert.deepEqual(
    newlyDead, [],
    '以下令牌在 brand.ts 定义但 styles.ts 从未引用。请同批在 styles.ts 接上引用，'
    + `或从 brand.ts 移除；若确为后续批次预留，请加入 DEAD_TOKEN_BASELINE 并注明批次：`
    + `\n  ${newlyDead.join('\n  ')}`,
  )
})

test('DD-01 棘轮：已接上引用的令牌应从基线移除（清单需与现实一致）', () => {
  const stale = DEAD_TOKEN_BASELINE.filter(
    (token) => definedTokens.includes(token) && isReferenced(token),
  )
  assert.deepEqual(
    stale, [],
    `这些令牌已接上引用，请从 DEAD_TOKEN_BASELINE 删除以免清单腐化：${stale.join(', ')}`,
  )
})

/**
 * DD-03 · 动效三语义契约（visual-direction-execution-plan.md §DD-05 提前到本批建立）。
 *
 * 全仓只允许三类动效：**显影**（新内容出现，csDevelop*）/ **行进**（阶段推进，
 * csAdvance*）/ **让位**（旧内容退出，csYield*）。命名即契约：新增 @keyframes
 * 必须能一眼归入其一，否则守卫在这里拦下。
 *
 * `csToastIn` / `csLogoPulse` 是 DD-05 之前就存在的两个动画（历史遗留）。
 *
 * 2026-09-12（C1）把这份白名单从**硬编码清单**改成**按前缀派生**：原实现
 * （`KEYFRAMES_ALLOWLIST = ['csDevelop','csToastIn','csLogoPulse']`）比它自己
 * 声明的契约更严 —— 一个名叫 `csAdvancePulse` 的、完全合规的新动画会被拦下，
 * 逼着人来改守卫。而「每次都改守卫」正是守卫被橡皮图章化的开始。按前缀派生保住
 * 了真正的不变量（不许出现无法归类的新动画），同时不再误伤合规命名。
 */
const KEYFRAMES_SEMANTICS = ['Develop', 'Advance', 'Yield']
const KEYFRAMES_LEGACY = ['csToastIn', 'csLogoPulse']

test('DD-03 守卫：@keyframes 只允许三语义（develop / advance / yield）', () => {
  const names = [...STYLES_SRC.matchAll(/@keyframes\s+([A-Za-z0-9_-]+)/g)].map((m) => m[1])
  assert.ok(names.length > 0, 'styles.ts 必须至少有一个 @keyframes（解析失败会到这里）')
  const offContract = names.filter(
    (name) => !KEYFRAMES_LEGACY.includes(name)
      && !KEYFRAMES_SEMANTICS.some((s) => name.startsWith(`cs${s}`)),
  )
  assert.deepEqual(
    offContract, [],
    '新增 @keyframes 必须归入显影/行进/让位三语义之一（csDevelop* / csAdvance* / csYield*）：'
    + `\n  ${offContract.join('\n  ')}`,
  )
})

test('C5 守卫：动效词汇补齐、消费者接线、幽灵动画禁入、降级成对', () => {
  const code = codeOnly(STYLES_SRC)
  const names = [...code.matchAll(/@keyframes\s+([A-Za-z0-9_-]+)/g)].map((m) => m[1])
  // ① 设计稿 6 个动画的消费点全部落地：pulse（阶段点）/ scan（进度条）
  //    由 C1 与 DD-03 既有实现承载，C5 补 rise / pop / clapHit，N1 补节点入场 develop。
  for (const name of ['csYieldRise', 'csYieldPop', 'csDevelopClapHit', 'csDevelopIn']) {
    assert.ok(names.includes(name), `缺少 ${name} @keyframes —— 动效词汇不齐（收口清单 C5 / §8.3-N1）`)
  }
  // ② 消费者真的挂上了动画 —— 写了规则但选择器没接线，是这一批最容易出的静默失败
  //    （页面不报错，只是「看起来没活」）。
  assert.match(ruleBody(STYLES_SRC, '.csWorkflowApproval'), /animation:\s*csYieldRise\b/, '审批条必须挂 rise 入场')
  assert.match(ruleBody(STYLES_SRC, '.csWorkflowClap'), /animation:\s*csDevelopClapHit\b/, '场记板图标必须挂打板')
  assert.match(ruleBody(STYLES_SRC, '.csDetailDrawer'), /animation:\s*csYieldPop\b/, '节点详情抽屉必须挂 pop')
  assert.match(ruleBody(STYLES_SRC, '.csNodeActionBar'), /animation:\s*csYieldPop\b/, '就近工具条必须挂 pop')
  assert.match(ruleBody(STYLES_SRC, '.csPromptFocus'), /animation:\s*csYieldPop\b/, '提示词聚焦大窗必须挂 pop')
  assert.match(ruleBody(STYLES_SRC, '.csCanvasLayers'), /animation:\s*csYieldPop\b/, '图层浮层必须挂 pop')
  // 注意：.csErrorCard 不能走 ruleBody —— reduced-motion 汇总块「.csDetailDrawer, .csErrorCard {」
  // 在文件里更靠前，indexOf 会命中的是 animation: none 那条而不是正式规则。
  assert.match(STYLES_SRC, /\.csErrorCard\s*\{[^}]*animation:\s*csYieldPop\b/, '错误卡必须挂 pop（C8：浮层词汇一致）')
  // ③ 禁幽灵动画：animation 引用的名字必须是已定义的 @keyframes（拼错 = 静默不动）。
  for (const decl of code.match(/animation:\s*[^;]+/g) ?? []) {
    const name = decl.replace(/^animation:\s*/, '').trim().split(/\s+/)[0]
    if (name === 'none') continue
    assert.ok(names.includes(name), `animation 引用了未定义的 @keyframes：${name}`)
  }
  // ③b N1 真机教训（2026-09-13）：csDevelopIn 必须用独立 scale 属性 —— 节点定位
  //     是 inline transform: translate3d(x,y,0)，keyframes 里写 transform（含
  //     `to { transform: none }`）会被 fill both 永久套用，把所有节点锁死在画布
  //     原点：拖不动、血缘边按数据坐标画 → 箭头全部指向虚空。
  const developIn = code.match(/@keyframes\s+csDevelopIn\s*\{[\s\S]*?\n\}/)?.[0] ?? ''
  assert.ok(developIn.length > 0, '缺少 csDevelopIn @keyframes')
  assert.match(developIn, /(^|\s|;)scale:\s*0\.94/, 'csDevelopIn 必须用独立 scale 属性做显影')
  assert.ok(!/\btransform\s*:/.test(developIn), 'csDevelopIn 不得写 transform —— 会覆盖节点的 translate3d 定位（真机事故）')
  // ④ 减弱动态后必须静止且不崩：每个动画消费者都要出现在 prefers-reduced-motion 里。
  const reduced = code
    .split(/(?=@media)/)
    .filter((chunk) => chunk.startsWith('@media (prefers-reduced-motion'))
    .join('\n')
  for (const sel of ['.csNode', '.csNodeProgressBar', '.csWorkflowApproval', '.csWorkflowClap', '.csDetailDrawer', '.csNodeActionBar', '.csPromptFocus', '.csCanvasLayers', '.csErrorCard']) {
    assert.ok(reduced.includes(sel), `prefers-reduced-motion 降级必须覆盖 ${sel}`)
  }
})

/**
 * DD-03 · 不透明度唯一出口。
 *
 * CanvasNode 曾经把 node.opacity 直接写成 inline `opacity`，inline 永远赢 →
 * `.csNodeLocked`(0.75) / `.csNodeRetired`(0.45) 的 opacity 是**死代码**：
 * CV-108 号称「失效版本灰显」，实际只有 grayscale 生效。修法是三层各写乘数、
 * 由 .csNode 的 calc 统一算。这条守卫防止有人再往节点状态上直接写 opacity。
 */
test('DD-03 守卫：节点不透明度只走 --cs-node-opacity 乘法链', () => {
  assert.match(
    STYLES_SRC,
    /\.csNode\s*\{[^}]*opacity:\s*calc\(var\(--cs-node-opacity/,
    '.csNode 的 opacity 必须是 var(--cs-node-opacity, …) 的乘法链',
  )
  for (const selector of ['.csNodeLocked', '.csNodeRetired']) {
    const rule = new RegExp(`${selector.replace('.', '\\.')}\\s*\\{[^}]*\\}`)
    const body = STYLES_SRC.match(rule)?.[0] ?? ''
    assert.ok(body.length > 0, `${selector} 规则不存在（解析失败或已被删）`)
    assert.ok(
      !/\bopacity:/.test(body),
      `${selector} 不得直接写 opacity（会被 inline 的 --cs-node-opacity 语义割裂）；`
      + '请写 --cs-node-state 乘数',
    )
  }
})

/**
 * DD-03 · 血缘聚光的判定只有一份实现。
 *
 * 判定口径在 src/canvas-lineage.ts（纯函数、可单测）。客户端组件只允许 import，
 * 不允许自己遍历 sourceIds —— CV-160 的教训（同一规则三处内联，漏一条就出错）
 * 已经证明「看起来只有几行」的重复也会出人命。
 */
const LINEAGE_SRC = readSrc('../src/canvas-lineage.ts')
const SURFACE_SRC = readSrc('../src/client/canvas/CanvasSurface.tsx')
const NODE_SRC = readSrc('../src/client/canvas/CanvasNode.tsx')
const FRAME_SRC = readSrc('../src/client/StudioFrame.tsx')
const TIMELINE_SRC = readSrc('../src/client/canvas/CanvasTimeline.tsx')
const STATES_SRC = readSrc('../src/client/brand/States.tsx')
const ASPECT_SRC = readSrc('../src/canvas-aspect.ts')
const STORE_SRC = readSrc('../src/client/project-store.ts')
const GENERATE_SRC = readSrc('../src/generate.ts')
const COMPOSE_SRC = readSrc('../src/compose.ts')
const FRAME_UTIL_SRC = readSrc('../src/video-frames.ts')

/**
 * 比对**代码**而不是注释：这几条守卫用的字面量（`toolName === 'compose'`、
 * `sourceIds.some`）恰好就是注释里最容易出现的写法（"不要在这里重写
 * toolName === 'compose'"）—— 不剥注释的话，守卫会因为一句正确的注释而误报，
 * 然后被人删掉。只剥块注释与整行注释，不做行内剥除：`https://` 这类字符串里
 * 的 `//` 会长在行中间，行内剥除会把真代码一起吃掉，反而漏报。
 */
const codeOnly = (src) =>
  src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .filter((line) => !line.trim().startsWith('//'))
    .join('\n')

const SURFACE_CODE = codeOnly(SURFACE_SRC)
const NODE_CODE = codeOnly(NODE_SRC)

test('历程节头文字随主题反转：不得写死白字/黑阴影（浅色轨画布是浅底）', () => {
  // 2026-12-14 真机：节头「分镜 19 镜·38 卡」在浅色模式下几乎看不见 ——
  // 原因是内联写死 rgba(233,233,240,.92) 白字 + rgba(0,0,0,.55) 黑阴影，
  // 只按深色画布（--cs-canvas-bg 近黑）设计；浅色轨画布底是 #EFEFF4，
  // 白字直接糊在浅底上。修法是走宿主 label-primary + bg-layer-1 描边，两轨自动反。
  const head = SURFACE_CODE.match(/waterfallLayout\?\.sections\.map[\s\S]{0,600}/)
  assert.ok(head !== null, '节头渲染块不见了，守卫锚点要重新定位')
  const block = head[0]
  assert.match(block, /color:\s*'var\(--dsw-alias-label-primary\)'/,
    '节头颜色必须走宿主 label-primary（浅色=深字 / 深色=浅字），不得写死白字')
  assert.doesNotMatch(block, /rgba\(233,\s*233,\s*240/,
    '不得回退到写死的浅色字（浅色轨画布上不可读）')
  assert.doesNotMatch(block, /textShadow:\s*['"]0[^'"]*rgba\(0,\s*0,\s*0/,
    '黑阴影只适合深色画布，浅色轨必须改用随主题的描边')
  assert.match(block, /textShadow:\s*'[^']*var\(--dsw-alias-bg-layer-1\)'/,
    '阴影必须走与画布背景同轨的令牌，两轨都保持对比')
})

test('血缘判定只有一份实现，且画布必须消费它（CV-186 恢复压暗）', () => {
  const all = [[SURFACE_SRC, SURFACE_CODE, 'CanvasSurface.tsx'], [NODE_SRC, NODE_CODE, 'CanvasNode.tsx']]
  assert.match(NODE_CODE, /import \{ isComposeProduct \} from '\.\.\/\.\.\/shot-versions\.js'/)
  for (const [, code, name] of all) {
    assert.ok(
      !/sourceIds\s*\.\s*(some|filter|includes|forEach)/.test(code),
      `${name} 不得自行遍历 sourceIds 算血缘 —— 请调用 canvas-lineage 的 canvasSpotlight`,
    )
    assert.ok(
      !/toolName\s*===\s*'compose'/.test(code),
      `${name} 不得内联判成片 —— 请调用 shot-versions 的 isComposeProduct`,
    )
  }
  /**
   * 正向护栏（**CV-186 反转回来**）：压暗回归了，而且接线必须真的存在。
   *
   * 这条断言在 2026-09-13 曾被反向锁过（「CanvasSurface 不得再传递 dimmed」）——
   * 当时 DD-03 的「单击选中就把其余全部压暗」在真画布上平均压暗 68%、53 个拖动
   * 目标里 39 个超过 70%，产品拍板退场。CV-186 换了语义（**仅拖动触发** + 按血缘
   * **距离分档** + 两道安全阀）后重新接上，于是护栏翻回正向。
   *
   * 为什么必须锁正向：反向锁存在的那段时间，「判定对了但没人消费」是**静默**的
   * —— 纯函数测试全绿而界面毫无反应。判定对了但没接 = 没做。
   */
  assert.match(SURFACE_CODE, /canvasSpotlight\(/, 'CanvasSurface 必须消费 canvas-lineage 的判定')
  assert.match(SURFACE_CODE, /tier/, 'CanvasSurface 必须把档位传给节点（亮档不传）')
  assert.match(NODE_CODE, /'csNodeNear'/, 'CanvasNode 必须能把中间档翻成 csNodeNear')
  assert.match(NODE_CODE, /'csNodeDimmed'/, 'CanvasNode 必须能把压暗档翻成 csNodeDimmed')
  assert.ok(
    !/\bdimmed\b/.test(SURFACE_CODE),
    'CanvasSurface 不得出现 dimmed —— 档位走 tier（near / dim）；'
      + '注意 JSX 写法 dimmed={false} 也要拦住（第一版正则只认 dimmed = true|false，漏掉了它）',
  )
  // 档位数值只有一处定义（CSS 令牌），组件里不许出现裸值。
  assert.match(STYLES_SRC, /\.csNodeNear\s*\{[^}]*--cs-node-dim:\s*var\(--cs-dim-near/,
    '.csNodeNear 必须把中间档接到 --cs-dim-near')
  assert.match(STYLES_SRC, /\.csNodeDimmed\s*\{[^}]*--cs-node-dim:\s*var\(--cs-dim\b/,
    '.csNodeDimmed 必须把压暗档接到 --cs-dim')
  assert.match(BRAND_SRC, /\['--cs-dim-near',\s*'0\.\d+'\]/, 'brand.ts 必须定义中间档令牌')
  // 判定模块本身确实实现了「上游 + 下游」两向。
  assert.match(LINEAGE_SRC, /上游/, 'canvas-lineage.ts 必须注明上游血缘')
  assert.match(LINEAGE_SRC, /下游/, 'canvas-lineage.ts 必须注明下游血缘')
})

/**
 * DD-05 → C1 · 审批条形态与制作轨道。
 *
 * **这条断言的契约在 C1 反转了**：DD-05 当时断言「阶段指示**不可点击**」，理由是
 * 「无阶段模型，行进语义而已」—— 而「能点但没动作」的按钮比不可点更糟。
 * Q1 拍板走路线 i 后有了阶段模型（`src/workflow-stage.ts`），每段都带得出该段的
 * 产物 id，于是「点击」有了真实动作（选中 + 聚焦该段产物）。
 * 所以现在断言的是**相反方向**：可点击 + 必须显式区分可点/不可点 + 判定只有一份
 * 实现（StudioFrame 不得自己维护阶段表）。
 */
test('DD-05 / C1：审批条消费 gold，六段轨道可点击且判定收口到纯函数', () => {
  const approval = STYLES_SRC.match(/\.csWorkflowApproval\s*\{[^}]*\}/)?.[0] ?? ''
  assert.match(approval, /var\(--cs-gold/, '审批条必须消费 --cs-gold（HITL 审批固定功能色）')

  const stages = STYLES_SRC.match(/\.csWorkflowStage\s*\{[^}]*\}/)?.[0] ?? ''
  assert.ok(stages.length > 0, '.csWorkflowStage 规则必须存在（阶段行进指示）')
  assert.match(
    stages, /cursor:\s*pointer/,
    'C1 起阶段段可点击（聚焦该段产物），必须有 pointer 光标',
  )
  assert.match(
    STYLES_SRC, /\.csWorkflowStage:disabled\s*\{[^}]*cursor:\s*default/,
    '无产物的段必须显式回落 default 光标 —— 否则「可点 / 不可点」在视觉上无从区分',
  )
  assert.match(
    STYLES_SRC, /@keyframes\s+csAdvancePulse/,
    '当前段必须有行进语义的脉冲（csAdvance*）',
  )

  // 判定只有一份实现：六段标签与阶段序号的唯一来源是 src/workflow-stage.ts。
  const frame = codeOnly(FRAME_SRC)
  assert.match(
    frame,
    /import \{ deriveWorkflowStage, WORKFLOW_STAGE_KEYS \} from '\.\.\/workflow-stage\.js'/,
    'StudioFrame 必须从 workflow-stage.ts 取六段判定',
  )
  assert.ok(
    !/WORKFLOW_STAGES\s*=/.test(frame),
    'StudioFrame 不得自己维护阶段表 —— 阶段表只能有一份（workflow-stage.ts）',
  )
})

/**
 * C10 · 节点镜头条（头 / 脚两行）。
 *
 * C2 修掉了「四角绝对定位互相压住 / 被 overflow 裁掉」这两个**实测出来**的缺陷，
 * 但角标仍然浮在画面上。C10 把它们收进真实布局行 —— 头（类型 + 标题 + 身份）/
 * 体（画面或正文）/ 脚（读数 + 素材角色）—— 于是「重叠」「被裁」不再是靠规则
 * 避免，而是**结构上不可能**。
 *
 * 守卫方向因此有两条：
 *   ① 不许回到浮动覆盖层（牌面禁止 absolute / 负偏移 / .csNodeBadgeBand）；
 *   ② 头脚高度必须**插值**自 canvas-aspect 的常量 —— 写死字面量就会与
 *      frameSizeOf 漂移，而漂移的表现只是「卡片看着有点挤」，没有任何报错。
 */
test('C10 守卫：头/脚是真实布局行 —— 角标不得回到浮动覆盖层', () => {
  const BADGE_SELECTORS = [
    '.csNodeBadge', '.csNodeBadgeError', '.csNodeBadgeRetry', '.csNodeBadgeLock',
    '.csNodeBadgeVersion', '.csNodeBadgeRetired', '.csNodeShotIdx',
    '.csNodeRefBadge', '.csNodeAudioMix', '.csNodeDuration', '.csNodeMediaDims',
  ]
  const styles = codeOnly(STYLES_SRC)
  for (const selector of BADGE_SELECTORS) {
    const escaped = selector.replace('.', '\\.')
    const rules = [...styles.matchAll(new RegExp(`${escaped}(?![\\w-])(?::[\\w-]+)?\\s*\\{([^}]*)\\}`, 'g'))]
    for (const rule of rules) {
      const body = rule[1]
      assert.ok(
        !/position\s*:\s*absolute/.test(body),
        `${selector} 不得绝对定位 —— 角标必须由 .csNodeBadgeBand 排布，`
        + '自作主张定位 = 同角两枚重叠（lock 被 version 盖住就是这样来的）',
      )
      assert.ok(
        !/\b(?:top|left|right|bottom)\s*:\s*-/.test(body),
        `${selector} 不得用负偏移 —— .csNode 的 overflow: hidden 会把它切掉`,
      )
    }
  }

  // 浮动角标带必须**不存在**（C2 的中间态已随 C10 收进布局行）。
  assert.ok(
    !/\.csNodeBadgeBand/.test(styles),
    '.csNodeBadgeBand 必须已被头/脚两行取代 —— 留着它就是留了一条能浮在画面上的通路',
  )
  assert.equal(
    [...codeOnly(NODE_SRC).matchAll(/csNodeBadgeBand/g)].length, 0,
    'CanvasNode 不得再渲染角标带',
  )

  // 卡片是三段竖列：没有这条，头/脚会与体区并排而不是上下。
  assert.match(styles, /\.csNode\s*\{[^}]*display:\s*flex/, '.csNode 必须是 flex 容器')
  assert.match(styles, /\.csNode\s*\{[^}]*flex-direction:\s*column/, '.csNode 必须是竖列')
  // 头/脚固定高度且不吃剩余空间；体区吃剩余空间。
  assert.match(styles, /\.csNodeHead\s*\{[^}]*flex:\s*0 0 auto/, '头部固定高度')
  assert.match(styles, /\.csNodeFoot\s*\{[^}]*flex:\s*0 0 auto/, '脚部固定高度')
  assert.match(styles, /\.csNodeMediaBox\s*\{[^}]*flex:\s*1 1 auto/, '媒体窗口吃剩余高度')
  assert.match(styles, /\.csNodeAudioBox\s*\{[^}]*flex:\s*1 1 auto/, '音频体区吃剩余高度')
  assert.match(styles, /\.csNodeText\s*\{[^}]*flex:\s*1 1 auto/, '正文体区吃剩余高度')

  // 头部整条是拖拽面（浮动角标时代必须 pointer-events: none 让出起手区，实底之后不必）。
  assert.match(ruleBody(styles, '.csNodeHead'), /cursor:\s*grab/, '头部必须可拖拽')
  // 而可点的失败告警必须是 <button> —— CanvasNode 的 isInteractiveTarget 靠标签名
  // 判定「这一下不是拖拽」，换成 span 会让点击重试变成拖走节点。
  assert.match(codeOnly(NODE_SRC), /<button[\s\S]{0,400}?csNodeHeadAlert/, '失败告警必须是 button')

  // TSX 侧真的渲染了头与脚各一处（且分组卡不渲染头）。
  const heads = [...codeOnly(NODE_SRC).matchAll(/className="csNodeHead"/g)].length
  const feet = [...codeOnly(NODE_SRC).matchAll(/className="csNodeFoot"/g)].length
  assert.equal(heads, 1, 'CanvasNode 必须渲染一处头部')
  assert.equal(feet, 1, 'CanvasNode 必须渲染一处脚部')
  assert.match(codeOnly(NODE_SRC), /!isGroup && \([\s\S]{0,240}?className="csNodeHead"/, '分组卡不得有头部')
})

test('C10 守卫：头/脚高度插值自 canvas-aspect，写死字面量即漂移', () => {
  // 常量本身：chrome 必须是头 + 脚的和，不许另写一个数字（另写就会与 CSS 对不上）。
  const aspect = codeOnly(ASPECT_SRC)
  assert.match(aspect, /export const NODE_HEAD_HEIGHT = \d+/, 'canvas-aspect 必须定义 NODE_HEAD_HEIGHT')
  assert.match(aspect, /export const NODE_FOOT_HEIGHT = \d+/, 'canvas-aspect 必须定义 NODE_FOOT_HEIGHT')
  assert.match(
    aspect, /export const NODE_CHROME_HEIGHT = NODE_HEAD_HEIGHT \+ NODE_FOOT_HEIGHT/,
    'chrome 高度必须是两个高度之和 —— 三个数字各写一遍迟早对不上',
  )
  assert.match(aspect, /height: box\.height \+ NODE_CHROME_HEIGHT/, 'frameSizeOf 必须把 chrome 加到画面上')
  assert.match(
    aspect, /height: Math\.max\(1, frame\.height - NODE_CHROME_HEIGHT\)/,
    'mediaBoxOf 必须把 chrome 从节点框减掉（自然尺寸校正判比例靠它）',
  )
  // 自然尺寸校正必须比**画面区**的比例：比整张卡的比例会让任何卡片都判成「偏了」。
  // CV-508：判据本身收进 canvas-aspect 的纯函数 `mediaBoxOffTier`（它内部用
  // mediaBoxOf 逆算画面区）—— 这条判据决定「用户手调过的框会不会被踩掉」，
  // 不能只活在组件里，也必须可单测。
  assert.match(
    aspect, /export function mediaBoxOffTier\(/,
    'canvas-aspect 必须导出档位偏离判据 mediaBoxOffTier（纯函数，可单测）',
  )
  assert.match(
    codeOnly(FRAME_SRC), /const ratioOff = mediaBoxOffTier\(target, tier\)/,
    'StudioFrame 的自然尺寸校正必须走档位偏离判据 mediaBoxOffTier',
  )

  assert.match(
    STYLES_SRC, /\.csNodeHead\s*\{[^}]*height:\s*\$\{NODE_HEAD_HEIGHT\}px/,
    '头部高度必须插值 NODE_HEAD_HEIGHT —— 写死数字会与 frameSizeOf 静默漂移',
  )
  assert.match(
    STYLES_SRC, /\.csNodeFoot\s*\{[^}]*height:\s*\$\{NODE_FOOT_HEIGHT\}px/,
    '脚部高度必须插值 NODE_FOOT_HEIGHT',
  )
  assert.match(
    STYLES_SRC, /\.csNodeOverlay\s*\{[^}]*top:\s*\$\{NODE_HEAD_HEIGHT\}px/,
    '加载遮罩必须让开头部（正在显影的是画面，标题要一直读得到）',
  )
  assert.match(
    STYLES_SRC, /import \{ NODE_HEAD_HEIGHT, NODE_FOOT_HEIGHT \} from '\.\.\/canvas-aspect\.js'/,
    'styles.ts 必须从 canvas-aspect 取这两个高度',
  )

  // 每一个 ${…} 都必须指向 canvas-aspect 的导出常量。为什么要单独守：预览脚本是
  // **切片**读取 STUDIO_STYLES 文本的（scripts/preview-tokens.mjs 的 readStudioStyles），
  // 名字解析不了时那条声明会以「无效声明」被浏览器丢掉 —— 页面不报错，元素退回 auto
  // 高度（2026-09-12 就是这么量出 22.6px 的头部）。解析器本身对未知名字硬失败，
  // 这条静态守卫让同样的错误在几秒钟内、不启浏览器就能暴露。
  const placeholders = [...new Set([...STYLES_SRC.matchAll(/\$\{([A-Za-z_$][\w$]*)\}/g)].map(m => m[1]))]
  assert.ok(placeholders.length > 0, '头/脚高度是插值，样式里应当至少有一个 ${…}')
  for (const name of placeholders) {
    assert.match(aspect, new RegExp(`export const ${name} = `), `${name} 必须是 canvas-aspect 的导出常量`)
  }

  // 四个默认尺寸出口必须收敛到 DEFAULT_NODE_SIZE，不得再各写一份 260×180。
  for (const [name, src] of [
    ['project-store.ts', STORE_SRC],
    ['generate.ts', GENERATE_SRC],
    ['compose.ts', COMPOSE_SRC],
    ['video-frames.ts', FRAME_UTIL_SRC],
  ]) {
    const code = codeOnly(src)
    assert.ok(
      !/width:\s*260\s*,\s*\n\s*height:\s*180/.test(code),
      `${name} 不得再写死 260×180 节点框 —— 那是画面尺寸，节点框要加镜头条 chrome`,
    )
    assert.match(code, /DEFAULT_NODE_SIZE/, `${name} 必须走 DEFAULT_NODE_SIZE 统一出口`)
  }
  // 画面尺寸 → 节点框只允许经 frameSizeOf（写 previewSizeOf 会少算 48px）。
  // CV-202：image_fix 的产物尺寸跟随输入图（端点不收 width/height），实测后要
  // 就地覆盖 display ⇒ 声明从 const 放宽为 let；守卫钉的还是「必须经 frameSizeOf」。
  assert.match(codeOnly(GENERATE_SRC), /let display = frameSizeOf\(size\)/, '生成路径必须用 frameSizeOf')
  assert.match(
    codeOnly(COMPOSE_SRC), /frameSizeOf\(\{ width: input\.width, height: input\.height \}\)/,
    '合成路径必须用 frameSizeOf',
  )
})

test('C10 守卫：告警牌面只有一份材料，脚部读数顺序有契约', () => {
  const styles = codeOnly(STYLES_SRC)
  // 两处告警（头部占标题格 / 体区整块坏掉时居中）共用同一条牌面规则 ——
  // 分开写就会慢慢长成两种红。
  assert.match(styles, /\.csNodeAlert,\s*\n\.csNodeHeadAlert\s*\{/, '两处告警必须共用一条牌面规则')
  assert.match(styles, /\.csNodeHeadAlert\s*\{[^}]*flex:\s*1 1 auto/, '头部告警必须占住标题那一格')
  // C2 自造的墨底牌面令牌已随浮动角标一起删除：脚部底下是节点面，
  // 材料交回宿主的交互面令牌，明暗两轨的对比度由宿主保证。
  // 只看**代码**：brand.ts 的注释里留着删除记录是刻意的（说明为什么不复活它们），
  // 该被禁的是「还在用」。
  assert.ok(!/--cs-chip-/.test(styles), '--cs-chip-* 已删除，不得再在代码里消费')

  // 牌面底色必须走令牌（写死颜色在另一套主题/预设下会消失）。
  // 范围只覆盖**牌面自己的规则** —— 技能卡 hover 浮层、弹窗遮罩也用了
  // color-mix(#000 …)，那是另一族语义（蒙层），不该被这条守卫牵连。
  const BADGE_SELECTORS = [
    '.csNodeBadge', '.csNodeHeadAlert', '.csNodeRefBadge', '.csNodeAudioMix',
  ]
  for (const selector of BADGE_SELECTORS) {
    const escaped = selector.replace('.', '\\.')
    const rules = [...styles.matchAll(new RegExp(`${escaped}(?![\\w-])(?::[\\w-]+)?\\s*\\{([^}]*)\\}`, 'g'))]
    for (const rule of rules) {
      for (const decl of rule[1].matchAll(/background(?:-color)?\s*:\s*([^;]+)/g)) {
        assert.match(
          decl[1], /var\(--cs-|var\(--dsw-/,
          `${selector} 的底色必须走令牌 —— 牌面在两种主题、四套预设下都要读得清`,
        )
      }
    }
  }

  // 脚部读数顺序 = node-presentation 的 READING_ORDER（跨卡片可扫读的前提）。
  // 用「在 TSX 里的出现位置」当顺序，而不是去解析 JSX —— 够稳，也够红。
  const node = codeOnly(NODE_SRC)
  const positions = ['showAudioMix', 'showDuration', 'showDims', 'declaredReadings.map']
    .map(marker => {
      const index = node.indexOf(marker)
      assert.ok(index >= 0, `脚部读数缺少 ${marker} —— 顺序契约对不上就是少了一类读数`)
      return index
    })
  for (let i = 1; i < positions.length; i += 1) {
    assert.ok(
      positions[i] > positions[i - 1],
      '脚部读数顺序必须与 READING_ORDER 一致（音轨构成 → 时长 → 分辨率 → 卡自带读数）',
    )
  }
})

/**
 * C2 · 镜号口径唯一。
 *
 * 画布卡上的 `#N` 与底部时间轴上的第 N 段必须是**同一个数**，包括用户拖拽重排
 * 之后。所以两处必须吃同一条 `isShotClip`（全仓唯一权威片段口径）+ 同一个
 * `deriveTimelineOrder` 顺序 —— 不允许任何一处再手写一份 `kind === 'video'`
 * 的筛选（CV-160 就是「同一规则三处内联、漏一条」出的事）。
 */
test('C4 守卫：玻璃只给详情面板 + 图层浮层，backdrop-filter 有配额', () => {
  // Q3 拍板：玻璃只给详情面板 + 图层浮层两处；minimap 常驻可见、背后多是空画布，
  // blur 收益最低且是持续合成开销，刻意不给。全表配额 3 = settings 遮罩（宿主
  // --dsw-mask-blur）+ 这两处。要加第四处，先在这里改配额并写明理由 —— 面积红线
  // （方案 §5-5）靠配额守，而不是靠每个人每次自觉。
  // 只数**声明**：@supports 的探测条件（backdrop-filter: blur(2px)）也是这个文本，
  // 先把它摘掉再数，否则配额永远多 1。
  const backdropDecls = codeOnly(STYLES_SRC)
    .replace(/@supports not \(backdrop-filter: blur\(2px\)\)/g, '')
    .match(/backdrop-filter:[^;]+/g) ?? []
  assert.equal(
    backdropDecls.length, 3,
    `backdrop-filter 声明只许 3 处（settings 遮罩 + 详情面板 + 图层浮层），现在 ${backdropDecls.length} 处`,
  )
  for (const decl of backdropDecls) {
    assert.match(decl, /var\(--dsw-mask-blur/, '模糊档位必须走宿主令牌 --dsw-mask-blur，不自造（3px/10px/14px 各写一遍迟早分叉）')
  }
  for (const selector of ['.csDetailDrawer', '.csCanvasLayers']) {
    const body = ruleBody(STYLES_SRC, selector)
    assert.match(body, /backdrop-filter:\s*var\(--dsw-mask-blur/, `${selector} 必须用宿主模糊令牌，不自造档位`)
    assert.match(body, /color-mix\(in srgb, var\(--cs-float/, `${selector} 底必须从浮层令牌派生`)
    assert.match(body, /82%,\s*transparent\)/, `${selector} 底色必须半透明 —— 不透明底配 blur 是假玻璃`)
  }
  assert.doesNotMatch(ruleBody(STYLES_SRC, '.csMinimap'), /backdrop-filter/, 'minimap 不玻璃（Q3 拍板）')
  // blur 不可用的环境必须退回不透明底：半透明没模糊比不玻璃更难读。
  const supportsAt = STYLES_SRC.indexOf('@supports not (backdrop-filter')
  assert.ok(supportsAt >= 0, '必须有 blur 不可用时的不透明底兜底')
  const supportsBlock = STYLES_SRC.slice(supportsAt, supportsAt + 400)
  assert.ok(
    supportsBlock.includes('.csDetailDrawer') && supportsBlock.includes('.csCanvasLayers'),
    '兜底必须覆盖两块玻璃',
  )
})

test('框选退场守卫：marquee 全链路不得复活（删除而非禁用）', () => {
  // 2026-09-12 拍板：框选整体退役 —— 空白左键=平移、单击空白=清选，按类型
  // 选择收进图层面板。这里守住「删除」语义：四个旧触点（Surface 手势、Node
  // 描边、geometry 判定、样式）任何一个重新出现 marquee 符号都算回归。
  const geometrySrc = readSrc('../src/canvas-geometry.ts')
  for (const [name, src] of [
    ['CanvasSurface.tsx', codeOnly(SURFACE_SRC)],
    ['CanvasNode.tsx', codeOnly(NODE_SRC)],
    ['canvas-geometry.ts', codeOnly(geometrySrc)],
    ['styles.ts', codeOnly(STYLES_SRC)],
  ]) {
    assert.doesNotMatch(src, /marquee|csNodeHit|hitPreview/i, `${name} 不得再出现框选符号`)
  }
})

test('选中态不可被交互态覆盖：伪类规则改描边/光晕必须让位给 .csNodeSelected', () => {
  // 2026-09-13 真机验收（CV-169）两起实测事故，都是**层叠特异度**问题：
  //   `.csNode:hover` (0,2,0) 打赢 `.csNodeSelected` (0,1,0) → 选中后鼠标一进
  //   卡片，紫边掉成灰线（实测 rgb(91,75,214) → rgba(15,17,23,.16)）；
  //   `.csNode:active` (0,2,0) 同理 → Ctrl 加选/拖缩放手把时，选中光晕被换成
  //   `--cs-shadow-2` 普通投影，看起来根本没选中。
  // 判据：任何 `.csNode:<伪类>` 规则里出现 border-color / box-shadow 时，
  // 选择器必须带 `:not(.csNodeSelected)`（背景/光标/filter 不受限）。
  const styles = codeOnly(STYLES_SRC)
  const ruleRe = /(^|\n)([^@\n{}][^{}\n]*)\{([^{}]*)\}/g
  const offenders = []
  let hit
  while ((hit = ruleRe.exec(styles)) !== null) {
    const selector = hit[2].trim().replace(/\s+/g, ' ')
    if (!/\.csNode:(hover|active|focus|focus-visible|focus-within)/.test(selector)) continue
    if (selector.includes(':not(.csNodeSelected)')) continue
    const body = hit[3]
    const steals = /(^|;)\s*(border-color|box-shadow)\s*:/.test(body)
    if (steals) offenders.push(selector)
  }
  assert.deepEqual(
    offenders, [],
    `这些交互态规则会顶掉选中外观，需加 :not(.csNodeSelected)：${offenders.join(' | ')}`,
  )
  // 反向锚点：让位写法必须真的存在（否则上面这条会因为「规则全被删掉」而假绿）。
  assert.match(styles, /\.csNode:hover:not\(\.csNodeSelected\)/, '悬停让位规则必须在')
  assert.match(styles, /\.csNode:active:not\(\.csNodeSelected\)/, '按住让位规则必须在')
})

test('缩放/连接把手几何：不得挂在卡片盒子外（overflow:hidden 会裁掉命中区）', () => {
  // 2026-09-13（CV-169）：把手原先用 -4px 负偏移跨在框上，而 `.csNode` 是
  // overflow:hidden —— 每个把手被裁掉一半，角把手再被 8px 圆角吃一块，
  // 实测 `.csNodeResizeSE` 的盒中心 elementFromPoint 命中的是画布表面：
  // 按右下角 = 「空白按下」→ 清空选区 + 平移。
  const styles = codeOnly(STYLES_SRC)
  const radii = [...styles.matchAll(/\.csNodeResize[A-Z]{1,2}\s*\{([^}]*)\}/g)]
  assert.ok(radii.length >= 8, `应找到 8 个缩放把手规则，实际 ${radii.length}`)
  for (const rule of radii) {
    const body = rule[1]
    for (const prop of ['top', 'right', 'bottom', 'left']) {
      const found = body.match(new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*(-?[\\d.]+)px`))
      if (found === null) continue
      assert.ok(
        Number(found[1]) >= 0,
        `.csNodeResize* 的 ${prop} 不得为负（${found[1]}px）—— 负偏移会被 overflow:hidden 裁掉`,
      )
    }
  }
  assert.doesNotMatch(styles, /\.csNodeLinkHandle\s*\{[^}]*right:\s*-/, '连接把手也不得为负偏移')
})

test('C2 守卫：镜号与时间轴同源，片段筛选不得再出现手写副本', () => {
  const timeline = codeOnly(TIMELINE_SRC)
  const frame = codeOnly(FRAME_SRC)
  const node = codeOnly(NODE_SRC)
  assert.match(timeline, /import \{ isShotClip \} from '\.\.\/\.\.\/shot-versions\.js'/, '时间轴必须吃 isShotClip')
  assert.match(timeline, /const clips = displayed\.filter\(isShotClip\)/, '时间轴的片段序列必须直接 filter isShotClip')
  assert.ok(
    !/node\.retired !== true && node\.supersededBy === undefined/.test(timeline),
    '时间轴不得再手写片段判定 —— 那是 isShotClip 的第二份副本',
  )
  assert.match(frame, /isShotClip/, 'StudioFrame 必须用 isShotClip 派生镜号表')
  assert.match(frame, /shotIndexOf/, 'StudioFrame 必须派生 shotIndexOf 并注入画布')
  assert.ok(
    !/isShotClip\(/.test(node),
    'CanvasNode 不得自己筛片段算镜号 —— 镜号只允许由 StudioFrame 单点派生后传入',
  )
  assert.match(node, /shotIndex\?: number/, 'CanvasNode 必须通过 shotIndex 入参接收镜号')
})

test('C7 守卫：首屏「未开拍的现场」—— hero 消费 L1 底色，点阵与画布同参数', () => {
  const hero = ruleBody(STYLES_SRC, '.csLobbyHero')
  assert.match(hero, /--cs-canvas-bg-l1/,
    'hero 底色必须消费 --cs-canvas-bg-l1（D3 最后一个空转令牌在此退役；'
    + '若 C7 被重做，请给它找新的自然消费点或从 brand.ts 删除，不许塞回 DEAD_TOKEN_BASELINE）')
  // 双层点阵与 .csCanvasSurface 同款同参数：主格 120、细格 24。lobby 态画布隐藏，
  // hero 是首屏主体 —— 制图台语言必须一致，否则「现场」意象断裂。
  assert.match(hero, /--cs-canvas-grid-major/, 'hero 必须有画布同款主格点阵')
  assert.match(hero, /--cs-canvas-grid(?![\w-])/, 'hero 必须有画布同款细格点阵')
  assert.match(hero, /background-size:[^;]*120px 120px,\s*24px 24px/,
    '点阵尺寸必须与 .csCanvasSurface 同参数（120 主格 / 24 细格）')
  // 光晕层在最上（background-image 首层），且低透明度材料走 --cs-accent-soft。
  assert.match(hero, /background-image:\s*radial-gradient\([^;]*--cs-accent-soft/,
    'accent 光晕必须是 background-image 第一层（光落在点阵上，不是点阵压住光）')
  // 2026-12-21 二轮（对齐设计稿 ui-lobby-redesign-2026-12-21.html）：L1 不得再写成
  // 铺满整块的 background-color —— 它会在侧栏交界与 hero 底缘切出硬边。L1 必须
  // 作为渐隐柔光消费（radial-gradient 里带 transparent），点阵底缘由 ::after 蒙版
  // 渐隐到 --cs-bg（设计稿是 .scroll::before 的 mask-image，这里点阵不能挪出规则体）。
  assert.doesNotMatch(hero, /background-color:\s*var\(--cs-canvas-bg-l1\)/,
    'hero 不得铺满实色 L1 底（会与设计稿的氛围底硬切）')
  assert.match(hero, /radial-gradient\([^;]*--cs-canvas-bg-l1[^;]*transparent/,
    'L1 必须走渐隐柔光层（边缘与底边归零，融进 --cs-bg）')
  const heroFade = ruleBody(STYLES_SRC, '.csLobbyHero::after')
  assert.match(heroFade, /linear-gradient\([^;]*--cs-bg/,
    '点阵底缘必须有向 --cs-bg 的渐隐蒙版（对应设计稿 .scroll::before 的 mask-image）')
})

test('C8 守卫：错误三级分级走 kind 修饰类，幽灵流水线静态且材料极淡', () => {
  // ① 三级色条各自挂在 kind 修饰类上（accent / gold / 宿主错误色），不允许三卡同貌。
  for (const [sel, token] of [
    ['.csErrorKindRetryable', '--cs-accent'],
    ['.csErrorKindConfig', '--cs-gold'],
  ]) {
    assert.match(ruleBody(STYLES_SRC, sel), new RegExp(`border-left:\\s*3px solid var\\(${token}`),
      `${sel} 必须有 3px 左缘色条（${token}）—— 三级分级靠它一眼可辨`)
  }
  assert.match(ruleBody(STYLES_SRC, '.csErrorKindUnreachable'), /border-left:\s*3px solid var\(--dsw-alias-state-error-primary/,
    '.csErrorKindUnreachable 必须用宿主错误色 —— 服务真挂了，是最严重一档')
  // ② 幽灵流水线：静态预演不挂动画（每次清空画布都闪 = 噪音）；站点虚线、终点 accent 收束。
  const ghost = ruleBody(STYLES_SRC, '.csGhostNode')
  assert.match(ghost, /dashed/, '幽灵站点必须是虚线胶囊（预演感）')
  assert.match(ghost, /--cs-accent-soft/, '幽灵站点底必须用 accent-soft 微光材料')
  assert.match(ruleBody(STYLES_SRC, '.csGhostPipeline'), /display:\s*flex/, '幽灵流水线必须是横向排布')
  assert.ok(!/\.csGhostPipeline[^{]*\{[^}]*animation/.test(STYLES_SRC), '幽灵流水线不得挂动画 —— 预演是常驻舞台指示')
  // ③ 组件侧：分级结论来自 errorCardPlan 纯函数（「终态不出现重试」「缺配置主按钮是
  //    去设置」这类语义在 error-card-plan.test.mjs 里断言，比断源码里的三元更硬）。
  assert.match(STATES_SRC, /errorCardPlan\(/, '错误卡必须按 errorCardPlan 渲染（否则分级不可测）')
  assert.match(STATES_SRC, /csErrorDismiss/, '错误卡必须有可点击的关闭键 —— 会话 18 真机卡关不掉')
  // ④ 终态级：中性色条，不是故障红（「到此为止」≠「出故障了」）。
  assert.match(
    ruleBody(STYLES_SRC, '.csErrorKindTerminal'), /border-left:\s*3px solid var\(--dsw-alias-label-tertiary/,
    '.csErrorKindTerminal 必须用中性色 —— 终态不是故障',
  )
  assert.match(STATES_SRC, /GHOST_PIPELINE_STAGES = \['分镜', '定妆', '镜头', '成片'\]/,
    '幽灵流水线四站必须与 DD-06 一致（分镜 → 定妆 → 镜头 → 成片）')
})

test('C9 守卫：窄窗降级走弹性栅格，不允许写死列宽回归', () => {
  const frame = ruleBody(STYLES_SRC, '.csFrame')
  // ① 三栏必须 minmax 弹性 —— 宿主窗口可拖到 schema 下限（640），写死 280px/480px
  //    会把画布挤成 140px 碎掉。宽窗口行为不变（280 / 1fr / 480 是上下限）。
  assert.match(frame, /grid-template-columns:\s*minmax\(200px,\s*280px\)\s*minmax\(320px,\s*1fr\)\s*minmax\(320px,\s*480px\)/,
    '.csFrame 三栏必须弹性收缩（200/320/320 下限），不得写死列宽')
  // ② 比三栏下限之和（840）更窄时横向滚动兜底 —— 布局不碎、内容不被裁。
  assert.match(frame, /min-width:\s*840px/, '.csFrame 必须有 840px 最小宽兜底（三栏下限之和）')
  assert.match(frame, /overflow-x:\s*auto/, '.csFrame 必须允许横向滚动兜底')
  // ③ 横向最脆弱的两行必须允许换行：审批条（图标/文案/输入/双按钮）与时间轴工具栏。
  assert.match(ruleBody(STYLES_SRC, '.csWorkflowApproval'), /flex-wrap:\s*wrap/, '审批条必须可换行')
  assert.match(ruleBody(STYLES_SRC, '.csTimelineToolbar'), /flex-wrap:\s*wrap/, '时间轴工具栏必须可换行')
})

/* ---------------------------------------------------------------------------
 * DD-08 / R8：`data-*` 驱动的样式分支必须真的挂到 DOM 上。
 *
 * 起因是一次真实事故。styles.ts 里写好了 `.csFrame[data-rail="strip"]` 的 56px
 * 栅格，StudioFrame 却只挂了 `data-mode` —— 于是收起左栏后栅格仍是 280px，
 * RailStrip 的 `width:100%` 撑满整条、40px 色块被 `align-items:center` 居中，
 * 表现为「收起了，但没收窄，左边一大片空白，画布一点没变大」。
 *
 * **渲染台抓不到这条**，这正是它最危险的形态：预览页是手写 HTML，属性是我自己
 * 补上的，32 条 computed-style 断言全绿 —— 样式全对，断的是接线。CSS 断言只能
 * 证明「规则写对了」，证明不了「规则被用上了」。所以补一条读 TSX 源码的静态配对。
 * ------------------------------------------------------------------------- */

const CLIENT_TSX = readdirSync(new URL('../src/client/', import.meta.url), { recursive: true })
  .filter((f) => f.endsWith('.tsx'))
  .map((f) => codeOnly(readFileSync(new URL(`../src/client/${f}`, import.meta.url), 'utf8')))
  .join('\n')

/** 宿主（dsh）写在 html / 宿主组件元素上的属性，不由本仓的 .tsx 写入。 */
const HOST_INJECTED_DATA_ATTRS = new Set([
  'ds-dark-theme',
  // 2026-12-23：输入卡亮色覆盖用 `body:not([data-ds-dark-theme])` —— 该属性由
  // 宿主 ThemePresenter 与 client/index.ts 的 applyThemeToDom（toggleAttribute）
  // 写入 body，不在 .tsx 字面量里。
  'data-ds-dark-theme',
  // REQ-005 v1.3：宿主 ConversationRoot 根节点的 phase 标记（hero/active/settling，
  // ConversationRoot.tsx:187）—— 两个下拉的 CSS 隐藏用它收作用域。
  'data-phase',
  // CV-259：ui-renderer 给**每个**槽渲染点挂的锚（scoped-slots.tsx:676 SlotOutlet，
  // <div data-slot={slotKey} style="display:contents">）—— 值就是槽键（如
  // 'conversation.input.model'）。与 data-phase 同类：由宿主写入、本仓 tsx 里没有
  // 字面量，但确实是真实 DOM。它的价值在于用**槽身份**代替哈希类名选中宿主内部节点。
  'data-slot',
  // CV-260：宿主对话滚动容器的稳定钩子（0.2.1 起挂在 ConversationContent.tsx:198
  // 的 .scrollBody 上，值恒为空串）。同样由宿主写入 —— 它让我们能覆盖
  // scrollbar-gutter 而不用去碰上游的哈希类名。
  'data-conversation-scroll',
  // 0.2.1：embedded 变体的相位钩子（ConversationContent.tsx:196 的 .body）。main
  // 变体仍用 data-phase；嵌入态只写 data-content-phase —— 两套都由宿主写入。
  'data-content-phase',
  // 2026-12-14：ui-sidebar-right 的 ExpandButton 写在会话卡右上角按钮上的布尔
  // 属性（ExpandButton.tsx:46）—— 全相位据此藏掉这枚多余的右栏开关。
  'data-sidebar-right-expand',
  // 2026-12-25：ui-chat 的 RunningStatus 写在运行态提示行根节点上的布尔属性
  // （RunningStatus.tsx:32）—— 据此整行藏掉上游「深度求索中，用时 … ···」。
  'data-chat-running',
  // 2026-12-21：ui-open-in-app 的 OpenTargetButton 写在拆分按钮上的种类标记
  // （OpenTargetButton.tsx:133）—— 会话头部 utilities 槽里据此藏掉「用其他
  // 应用打开」按钮，文件面板里的同款按钮不受影响。
  'data-open-target',
  // 2026-12-21：ui-chat 的 StatsPills 写在两个统计胶囊上的 id 标记
  // （StatsPills.tsx:172/190，值 activity / usage）—— 输入卡下方隐藏宿主
  // token / 性能读数，把 dock 行让给视频规格条。
  'data-composer-stat',
  // 2026-12-21：ui-conversation 的 InputBar 写在输入卡下方读数行上的钩子
  // （InputBar.tsx:518）—— 用 `[data-composer-dock] > span` 锚定并隐藏上下文
  // 占用环（dock 里唯一的直接 span 子节点）。
  'data-composer-dock',
  // 2026-12-21：ui-chat 的 TurnTailNodeView 写在助手轮尾根节点上的轮次标记
  // （TurnTailNodeView.tsx:60）与 MessageIconActions 写在操作行上的时钟方位
  // （MessageIconActions.tsx:83，值 start / end）—— 据此把隐藏作用域收在助手
  // 轮尾行，隐藏「分支」按钮与本轮用量胶囊，不碰用户消息行。
  'data-turn-tail',
  'data-clock',
  // 2026-12-21：ui-input-trigger 的 MenuView 写在「+」/斜杠命令菜单外壳上的
  // 标记（MenuView.tsx:101）与分组标题 div 上的来源标记（MenuView.tsx:146）——
  // 据此在「+」菜单里整段隐藏「指令」组（压缩 / 权限 / 模型），只留「添加」组。
  'data-trigger-menu',
  'data-source',
])

/**
 * styles.ts 里出现的全部属性选择器名（`[data-*` 与 `[aria-*`，已剥注释）。
 * aria 一并纳入：`.csProjectGroupToggle[aria-expanded="false"] svg` 与 data-* 是
 * 同一类风险 —— 属性没写进 DOM，规则就是死的，而且**不报错、不警告、什么都不发生**。
 */
const STYLE_ATTR_SELECTORS = [...new Set(
  [...codeOnly(STYLES_SRC).matchAll(/\[(data-[a-z0-9-]+|aria-[a-z-]+)/g)].map((m) => m[1]),
)].sort()

test('DD-08 守卫：styles.ts 用的每个 [data-*] / [aria-*] 属性都必须真的有 .tsx 写它', () => {
  const missing = STYLE_ATTR_SELECTORS
    .filter((attr) => !HOST_INJECTED_DATA_ATTRS.has(attr))
    .filter((attr) => !CLIENT_TSX.includes(attr))
  assert.deepEqual(missing, [],
    `styles.ts 有属性分支，但没有任何 .tsx 写入该属性（规则永远不生效、且没有任何报错）：${missing.join(', ')}`)
  // 反向自证：属性名表本身非空，否则上面那条会因为「集合为空」而永远绿。
  assert.ok(STYLE_ATTR_SELECTORS.length >= 4, `解析到的属性选择器只有 ${STYLE_ATTR_SELECTORS.length} 个，守卫形同虚设`)
})

/* ---------------------------------------------------------------------------
 * CV-259：hero 态「模型选择」的隐藏（2026-12-18 三次反转，当前口径）。
 *
 * 沿革：REQ-005 v1.3 用一条**通配**规则
 *   .csChat [data-phase="hero"] button[aria-haspopup="menu"] { display:none }
 * 藏宿主 hero 态的「示例项目 ▾」与「标准模式 ▾」。真机上还有第三枚 —— 宿主输入栏
 * 尾部的模型座椅 conversation.input.model（同样是 button + aria-haspopup="menu"），
 * 被一起藏掉。CV-259 按 [data-slot="…"] 槽锚把座椅白名单放回；REQ-028 删过；
 * 2026-10-11 二次反转又放回；**2026-12-18 三次反转**：产品拍板首页输入卡工具行只
 * 保留「规格 chips（左）+ 执行模式 + 开始创作（右）」，模型选择入口隐藏 —— 白名单
 * 删除，模型座椅由通配条直接隐藏，work 态不受影响。
 *
 * 本守卫各防一种「改回去也无感」：
 *   ① 通配条被删或丢 !important —— 模型座椅 / WorkspaceChip / AgentPreset 漏回首页。
 *   ② 白名单复活 —— 模型座椅再次静默显示（或与通配条两条 !important 打架）。
 *   ③ 上游照旧 —— 座椅真的由输入栏渲染，且触发器真的是 button + aria-haspopup=
 *      "menu"；上游换元素或换属性，通配条就收不到它（DD-08 同款静默失败）。
 * ------------------------------------------------------------------------- */

/** 上游 client 包的相对定位（submodule 未就绪时返回 null，不假绿）。 */
const HARNESS_CLIENT = new URL('../../deepseek-harness/packages/client/', import.meta.url)
const readHost = (rel) => {
  try {
    return readFileSync(new URL(rel, HARNESS_CLIENT), 'utf8')
  } catch {
    return null
  }
}

test('CV-259 守卫（2026-12-18 三次反转）：hero 模型选择入口隐藏，其余 hero 隐藏规则齐备', () => {
  // 当前口径：首页输入卡工具行只有「规格 chips（左）+ 执行模式 + 开始创作（右）」，
  // 宿主 LLM 模型座椅不再显示（白名单已删），由通配条统一隐藏。
  const code = codeOnly(STYLES_SRC)
  const HIDE_MENU = '.csChat [data-phase="hero"] button[aria-haspopup="menu"]'
  const HIDE_SEAT = '.csChat [data-phase="hero"] [data-slot="conversation.input.model"]'
  const SHOW_SEAT = '.csChat [data-phase="hero"] [data-slot="conversation.input.model"] button[aria-haspopup="menu"]'
  const HIDE_ADD = '.csChat [data-phase="hero"] [data-composer-card] button[aria-haspopup="listbox"]'
  const HIDE_ACCESS = '.csChat [data-phase="hero"] [data-composer-card] button[aria-label^="访问模式，当前"]'
  const HIDE_ACCESS_EN = '.csChat [data-phase="hero"] [data-composer-card] button[aria-label^="Access mode"]'

  // ① 通配隐藏仍在且带 !important（模型座椅 / WorkspaceChip / AgentPreset 还靠它藏）。
  assert.match(ruleBody(STYLES_SRC, HIDE_MENU), /display:\s*none\s*!important/,
    `${HIDE_MENU} 必须仍然 display:none !important —— 否则模型座椅、「示例项目 ▾」「标准模式 ▾」会漏回首页`)
  // ② 两枚 REQ-028 hero 隐藏仍在（命令菜单 / 权限选择）。
  for (const sel of [HIDE_ADD, HIDE_ACCESS, HIDE_ACCESS_EN]) {
    assert.match(ruleBody(STYLES_SRC, sel), /display:\s*none\s*!important/,
      `${sel} 必须在位 —— 演示的工具行没有这两枚宿主通用控件（验收截图实证）`)
  }
  // ③ 模型座椅白名单不得复活（2026-12-21 起改为全局槽锚隐藏，见下一条守卫；
  //    hero 专用的整槽规则与 display:flex 白名单都不要回来）。
  assert.ok(!code.includes(HIDE_SEAT + ' {'),
    'hero 专用模型座椅整槽规则已由 2026-12-21 的全局槽锚规则取代 —— 不要再加一条')
  assert.ok(!code.includes(SHOW_SEAT + ' {'),
    'CV-259 模型座椅白名单已于 2026-12-18 三次反转删除 —— 复活它 = 首页模型选择入口漏回')

  // ④ 上游照旧：通配条命中模型座椅的前提仍在（形态变了隐藏就是死规则 —— DD-08 同款静默失败）。
  const inputBar = readHost('ui-conversation/src/client/skeleton/InputBar.tsx')
  const modelSelect = readHost('ui-model-selection/src/client/ModelSelect.tsx')
  const permissionSelect = readHost('ui-conversation/src/client/skeleton/PermissionSelect.tsx')
  const locales = readHost('ui-conversation/src/client/locales.ts')
  if (inputBar === null || modelSelect === null || permissionSelect === null || locales === null) {
    // submodule 未就绪：只跑样式侧断言，不假绿。
    return
  }
  assert.match(inputBar, /renderSlot\('conversation\.input\.model'/,
    '上游输入栏必须仍渲染 conversation.input.model 槽 —— 槽键变了隐藏锚就是死规则')
  assert.match(modelSelect, /aria-haspopup="menu"/,
    '上游模型座椅触发器必须仍是 button + aria-haspopup="menu" —— 形态变了通配条就藏不住它')
  assert.match(inputBar, /aria-haspopup="listbox"/,
    '上游「+」命令钮必须仍是 aria-haspopup="listbox"（ContextMeter 是 dialog、座椅是 menu）—— 值变了隐藏锚就是死规则')
  assert.match(permissionSelect, /aria-label=\{t\('input\.accessMode'/,
    '权限触发器的 aria-label 必须仍取 input.accessMode 模板 —— 换成别的属性，前缀锚就是死规则')
  assert.match(locales, /'input\.accessMode': '访问模式，当前：\{name\}'/,
    '中文 aria-label 前缀锚必须与上游模板逐字一致 —— 模板改了锚就落空')
})

test('2026-12-14 验收收口守卫（12-25 扩全相位）：藏上游右栏开关，且锚仍是上游布尔属性', () => {
  // 两个失效方向各防一条：
  //   ① CSS 规则被清掉 / 少了 !important / 重新收窄回 hero 态 —— 死控件（打开
  //      右侧边栏）漏回 work 态，验收时点一下要么没反应、要么弹多余面板；
  //   ② 上游 ExpandButton 不再挂 data-sidebar-right-expand —— 规则成死选择器，
  //      DD-08 同款「不报错、不警告、什么都不发生」静默失败。
  const HIDE_RIGHT_TOGGLE = '.csChat [data-sidebar-right-expand]'
  assert.match(ruleBody(STYLES_SRC, HIDE_RIGHT_TOGGLE), /display:\s*none\s*!important/,
    `${HIDE_RIGHT_TOGGLE} 必须 display:none !important —— 否则上游右栏开关漏回聊天页`)

  const expandButton = readHost('ui-sidebar-right/src/client/shell/ExpandButton.tsx')
  if (expandButton === null) return // submodule 未就绪：只跑样式侧断言，不假绿。
  assert.match(expandButton, /data-sidebar-right-expand\b/,
    '上游 ExpandButton 必须仍挂 data-sidebar-right-expand 布尔属性 —— 去掉后隐藏规则就是死选择器')
  assert.match(expandButton, /actions\.setExpanded\(/,
    '上游这枚按钮必须仍调 actions.setExpanded —— 变成别的控件后隐藏规则要重新拍板')
})

test('2026-12-25 守卫：整行藏上游运行态提示，且锚仍是上游布尔属性', () => {
  // 反向变红两条：
  //   ① 隐藏规则被清掉 / 少了 !important —— 「深度求索中，用时 ...」漏回对话；
  //   ② 上游 RunningStatus 不再挂 data-chat-running —— 隐藏规则成死选择器。
  const HIDE_RUNNING = '.csChat [data-chat-running]'
  assert.match(ruleBody(STYLES_SRC, HIDE_RUNNING), /display:\s*none\s*!important/,
    `${HIDE_RUNNING} 必须 display:none !important —— 否则上游运行态提示行漏回对话`)

  const runningStatus = readHost('ui-chat/src/client/chat/RunningStatus.tsx')
  if (runningStatus === null) return // submodule 未就绪：只跑样式侧断言，不假绿。
  assert.match(runningStatus, /data-chat-running\b/,
    '上游 RunningStatus 必须仍挂 data-chat-running 布尔属性 —— 去掉后隐藏规则就是死选择器')
  assert.match(runningStatus, /chat\.deepDivingFor/,
    '上游这行必须仍由 chat.deepDivingFor 渲染 —— 换成别的文案或控件后隐藏规则要重新拍板')
})

test('2026-12-21 守卫：work 态也隐藏权限选择与 LLM 模型座椅（固定走默认值）', () => {
  const HIDE_PERMISSION = '.csChat [data-slot="conversation.input.permission"]'
  const HIDE_MODEL = '.csChat [data-slot="conversation.input.model"]'
  assert.match(ruleBody(STYLES_SRC, HIDE_PERMISSION), /display:\s*none\s*!important/,
    `${HIDE_PERMISSION} 必须 display:none !important —— 否则权限选择器漏回 work 态输入卡`)
  assert.match(ruleBody(STYLES_SRC, HIDE_MODEL), /display:\s*none\s*!important/,
    `${HIDE_MODEL} 必须 display:none !important —— 否则 LLM 模型座椅漏回 work 态输入卡`)
  const inputBar = readHost('ui-conversation/src/client/skeleton/InputBar.tsx')
  if (inputBar === null) return // submodule 未就绪：只跑样式侧断言，不假绿。
  assert.match(inputBar, /renderSlot\('conversation\.input\.permission'/,
    '上游输入栏必须仍渲染 conversation.input.permission 槽 —— 槽键变了隐藏锚就是死规则')
  assert.match(inputBar, /renderSlot\('conversation\.input\.model'/,
    '上游输入栏必须仍渲染 conversation.input.model 槽 —— 槽键变了隐藏锚就是死规则')
})

test('2026-12-21 守卫：会话头部「用其他应用打开」按钮隐藏，且锚仍是上游布尔属性', () => {
  const HIDE_OPEN_IN_APP = '.csChat [data-slot="conversation.session.header.utilities"] [data-open-target]'
  assert.match(ruleBody(STYLES_SRC, HIDE_OPEN_IN_APP), /display:\s*none\s*!important/,
    `${HIDE_OPEN_IN_APP} 必须 display:none !important —— 否则头部「在访达中打开」拆分按钮漏回会话头`)
  const openTarget = readHost('ui-open-in-app/src/client/OpenTargetButton.tsx')
  if (openTarget === null) return // submodule 未就绪：只跑样式侧断言，不假绿。
  assert.match(openTarget, /data-open-target=/, '上游 OpenTargetButton 必须仍挂 data-open-target —— 去掉后隐藏规则就是死选择器')
  const session = readHost('ui-conversation/src/client/skeleton/ConversationSession.tsx')
  if (session === null) return
  assert.match(session, /renderSlot\('conversation\.session\.header\.utilities'/,
    '上游会话头必须仍渲染 conversation.session.header.utilities 槽 —— 槽键变了规则就落空')
})

test('2026-12-21 守卫：隐藏输入卡下方宿主 token/性能读数，让位给视频规格条', () => {
  const HIDE_STATS = '.csChat [data-composer-stat]'
  const HIDE_METER = '.csChat [data-composer-dock] > span'
  assert.match(ruleBody(STYLES_SRC, HIDE_STATS), /display:\s*none\s*!important/,
    `${HIDE_STATS} 必须 display:none !important —— 否则活动/用量胶囊漏回 dock，挤掉视频规格条`)
  assert.match(ruleBody(STYLES_SRC, HIDE_METER), /display:\s*none\s*!important/,
    `${HIDE_METER} 必须 display:none !important —— 否则上下文占用环漏回 dock`)
  const statsPills = readHost('ui-chat/src/client/chat/StatsPills.tsx')
  if (statsPills !== null) {
    assert.match(statsPills, /data-composer-stat=\{stat\}/,
      '上游 StatsPills 必须仍挂 data-composer-stat —— 去掉后隐藏规则就是死选择器')
  }
  const inputBar = readHost('ui-conversation/src/client/skeleton/InputBar.tsx')
  const meter = readHost('ui-conversation/src/client/skeleton/ContextMeter.tsx')
  if (inputBar !== null) {
    assert.match(inputBar, /data-composer-dock/, '上游 InputBar 必须仍挂 data-composer-dock')
    assert.match(inputBar, /data-composer-dock>[\s\S]{0,500}<ContextMeter/,
      'ContextMeter 必须仍是 dock 的直接子节点（与 data-slot 槽锚并列），否则 `> span` 落空')
  }
  if (meter !== null) {
    assert.match(meter, /<span ref=\{rootRef\} className=\{css\.root\}>/,
      'ContextMeter 根节点必须仍是 <span> —— 换成 div 后 `> span` 落空')
  }
})

test('2026-12-21 守卫：隐藏助手消息操作行的分支按钮与本轮用量胶囊', () => {
  const SCOPE = '.csChat [data-turn-tail] [data-clock="end"]'
  const HIDE_BRANCH_ZH = `${SCOPE} button[aria-label="在新对话中分支"]`
  const HIDE_BRANCH_EN = `${SCOPE} button[aria-label="Branch into a new conversation"]`
  const HIDE_USAGE = `${SCOPE} [aria-haspopup="dialog"]`
  assert.match(ruleBody(STYLES_SRC, HIDE_BRANCH_ZH), /display:\s*none\s*!important/,
    `${HIDE_BRANCH_ZH} 必须 display:none !important —— 否则中文界面分支按钮漏回消息操作行`)
  assert.match(ruleBody(STYLES_SRC, HIDE_BRANCH_EN), /display:\s*none\s*!important/,
    `${HIDE_BRANCH_EN} 必须 display:none !important —— 否则英文界面分支按钮漏回消息操作行`)
  assert.match(ruleBody(STYLES_SRC, HIDE_USAGE), /display:\s*none\s*!important/,
    `${HIDE_USAGE} 必须 display:none !important —— 否则「用量 68.6K tok」胶囊漏回消息操作行`)
  // 作用域必须是助手轮尾（clock="end"）—— 写成不分 clock 的全局规则会连用户气泡行一起动。
  assert.doesNotMatch(STYLES_SRC, /\.csChat \[data-turn-tail\] \[aria-haspopup="dialog"\]/,
    '用量胶囊规则必须收在 [data-clock="end"] 内，不得写不分方位的通配条')

  const turnTail = readHost('ui-chat/src/client/chat/TurnTailNodeView.tsx')
  if (turnTail === null) return // submodule 未就绪：只跑样式侧断言，不假绿。
  assert.match(turnTail, /data-turn-tail=\{data\.turn\}/,
    '上游轮尾根节点必须仍挂 data-turn-tail —— 去掉后隐藏作用域落空')
  assert.match(turnTail, /onBranch=\{forkAllowed\s*\?/,
    '上游轮尾必须仍传 onBranch —— 分支按钮不再渲染后这条隐藏规则要重新拍板')
  assert.match(turnTail, /<TurnUsagePanel usage=\{data\.tokenUsage\}/,
    '上游轮尾必须仍渲染 TurnUsagePanel —— 用量胶囊换实现后 aria-haspopup 锚要复核')

  const actions = readHost('ui-chat/src/client/chat/MessageIconActions.tsx')
  if (actions !== null) {
    assert.match(actions, /data-clock=\{clock\}/,
      '上游 MessageIconActions 必须仍挂 data-clock —— 去掉后 [data-clock="end"] 落空')
    assert.match(actions, /aria-label=\{t\('message\.branch'\)\}/,
      '上游分支按钮必须仍用 t(message.branch) 作 aria-label —— 文案锚变了规则就落空')
  }
  const usage = readHost('ui-chat/src/client/chat/TurnUsagePanel.tsx')
  if (usage !== null) {
    assert.match(usage, /aria-haspopup="dialog"/,
      '上游 TurnUsagePanel 触发器必须仍挂 aria-haspopup="dialog" —— 去掉后用量胶囊漏回')
  }
  const locale = readHost('ui-chat/src/client/locale.ts')
  if (locale !== null) {
    assert.match(locale, /'message\.branch': '在新对话中分支'/,
      '中文 aria-label 锚必须与上游 locale 逐字一致 —— 文案改了锚就落空')
    assert.match(locale, /'message\.branch': 'Branch into a new conversation'/,
      '英文 aria-label 锚必须与上游 locale 逐字一致 —— 文案改了锚就落空')
  }
})

test('2026-12-21 守卫：「+」命令菜单隐藏「指令」组（压缩 / 权限 / 模型），只留「添加」组', () => {
  const TITLE = '.csChat [data-trigger-menu] [role="listbox"] > div[role="presentation"]:not([data-source]):nth-of-type(2)'
  const ROWS = `${TITLE} ~ button`
  assert.ok(codeOnly(STYLES_SRC).includes(TITLE),
    `${TITLE} 必须在样式里（隐藏「指令」标题）—— 否则标题漏回「+」菜单`)
  assert.match(ruleBody(STYLES_SRC, ROWS), /display:\s*none\s*!important/,
    `${ROWS} 必须 display:none !important —— 否则压缩/权限/模型行漏回「+」菜单`)

  const menuView = readHost('ui-input-trigger/src/client/MenuView.tsx')
  if (menuView === null) return // submodule 未就绪：只跑样式侧断言，不假绿。
  assert.match(menuView, /data-trigger-menu=""/,
    '上游 MenuView 外壳必须仍挂 data-trigger-menu —— 去掉后隐藏规则落空')
  assert.match(menuView, /role="listbox"/,
    '上游菜单选项列表必须仍是 role="listbox" —— 去掉后结构锚落空')
  assert.match(menuView, /role="presentation" data-source=\{group\.source\}/,
    '上游 groupTitle 必须仍带 data-source —— :not([data-source]) 靠它区分分组标题')
  assert.match(menuView, /className=\{css\.sectionTitle\} role="presentation">\{item\.section\}/,
    '上游 sectionTitle 必须仍是无 data 的 div role="presentation" —— 结构定位靠它')
  assert.match(menuView, /role="option"[\s\S]{0,600}onMouseDown=\{/,
    '上游选项必须仍是 button[role="option"] —— 兄弟选择器 ~ button 靠它')

  const presentation = readHost('ui-commands/src/client/presentation.ts')
  if (presentation !== null) {
    assert.match(presentation, /add: \['file',[^\]]*\],\s*\n\s*commands: \[/,
      '上游 SECTION_ROWS 必须仍是 add 在前、commands 在后的两段结构 —— 第二个分组标题才是「指令」组')
  }
})

test('REQ-028 守卫：hero 快捷键脚注行 + 悬停预览方位（验收拍板后固化）', () => {
  const code = codeOnly(STYLES_SRC)
  // ① 脚注行 = 宿主卡锚上的 ::after（hero 态下方没有槽位，伪元素是唯一落点；
  //    删掉它 = 演示的「Enter 提交 · Shift+Enter 换行」提示无声消失）。
  assert.match(code, /\[data-composer-card\]::after\s*\{/,
    'hero 卡片正下方的快捷键脚注行必须存在（槽锚 + ::after 手法，见规则注）')
  assert.match(code, /content:\s*'Enter 提交 · Shift \+ Enter 换行'/,
    '脚注行文案必须跟演示口径（换行 = Shift+Enter 是宿主既有行为，这里只是提示）')
  // ② 悬停预览锚在缩略图**上方**（验收拍板：下方会压住正文）——写回 top 即回归。
  const peek = ruleBody(STYLES_SRC, '.csLobbyThumbPeek')
  assert.match(peek, /bottom:\s*calc\(100% \+ 8px\)/, '预览必须锚在缩略图上方（bottom + 8px）')
  assert.doesNotMatch(peek, /top:/, '预览不得再锚到下方（top 会压住输入正文）')
})

/* ---------------------------------------------------------------------------
 * CV-262：对话卡右缘的「幽灵滚动条」（第二轮收尾）。
 *
 * 那条竖线有**两条来路**，只治其一必然漏 —— 上一版只治了 ①，被真机截图打回来：
 *   ① 宿主 .scrollBody 无条件 scrollbar-gutter: stable —— 语义是「即便不需要滚动
 *      也预留油槽」，空态（没有任何可滚内容）白留一条 ~9–17px 的亮带；
 *   ② **真溢出** —— 宿主 hero 态另写一条
 *      `.root[data-phase='hero'] .scrollBody { overflow-y: auto }`
 *      （ConversationRoot.module.css:361-364），而首页内容 = 宿主品牌壳 + 本插件挂在
 *      input.dock 的两行（规格条 + 暂存条）+ 输入卡，窗口一矮就真超出盒高，画出来的
 *      是**真滚动条**（有滑块、能拖）。gutter 管不到它。
 *
 * 修法：**hero / settling 两态收掉滚动条 chrome**，overflow 保留（滚轮照常能滚）；
 * active 态一律不动 —— 宿主刻意用 stable 预留油槽防「滚动条出现/消失时输入卡左右
 * 跳」，那层保护不能拆。四条断言各防一种改坏方式：
 *   ① 规则被删（幽灵滚动条回来）；
 *   ② 有人为了消掉它去动 overflow（滚动能力被砍）；
 *   ③ 覆盖点/根因在上游消失（规则变成安慰剂）；
 *   ④ phase 限定被去掉（等于把 active 态的 gutter 保护一起拆了，回退成上一版的错）。
 * ------------------------------------------------------------------------- */
const SCROLL_SELECTOR = ".csChat [data-phase='hero'] [data-conversation-scroll]"

/**
 * 取该规则的声明体。
 *
 * 不用通用 ruleBody：本规则与 settling 那条共用一个规则头（选择器后面跟的是 `,`
 * 不是 `{`），ruleBody 要求选择器后紧跟 `{`，会取到空串。这里从选择器位置往后找
 * 第一个 `{`。
 */
const scrollRule = (() => {
  const at = STYLES_SRC.indexOf(SCROLL_SELECTOR)
  if (at < 0) return ''
  const open = STYLES_SRC.indexOf('{', at)
  const close = STYLES_SRC.indexOf('\n}', open)
  return open < 0 || close < 0 ? '' : STYLES_SRC.slice(open + 1, close)
})()

test('CV-262 守卫：幽灵滚动条 —— hero/settling 收 chrome、保留 overflow、不碰 active 态', () => {
  assert.ok(scrollRule.length > 0,
    `styles.ts 必须有 ${SCROLL_SELECTOR} 规则 —— 首页右缘那条竖线的唯一出口`)
  assert.match(scrollRule, /scrollbar-gutter:\s*auto/,
    '必须把 scrollbar-gutter 改回 auto：stable 会无条件预留油槽，空态也是那条亮带')
  assert.match(scrollRule, /scrollbar-width:\s*none/,
    '真溢出那条只能靠 scrollbar-width: none 收掉 —— gutter 管不到已经出现的滚动条')
  assert.doesNotMatch(scrollRule, /overflow/,
    '只收滚动条 chrome，不得顺手改 overflow —— 砍了它首页矮窗就再也滚不动了')

  // webkit 兜底必须成对（只写 scrollbar-width 的话，旧 WebKit 内核仍画条）。
  assert.ok(STYLES_SRC.includes(`${SCROLL_SELECTOR}::-webkit-scrollbar`),
    '必须有 ::-webkit-scrollbar 兜底并把 width 归零')

  // ④ 不得留一条不分阶段的通配规则：那会把 active 态的 gutter 保护一起拆掉
  //（宿主靠它防「滚动条出现/消失时输入卡左右跳」）。
  assert.doesNotMatch(STYLES_SRC, /\.csChat \[data-conversation-scroll\]\s*\{/,
    '不得写不分 phase 的 .csChat [data-conversation-scroll] 规则 —— active 态的 gutter 保护要原样留给宿主')

  // 覆盖点必须是上游真实还在的钩子（不然又是一条「不报错、什么都不发生」的死规则）。
  // 0.2.1 把内容拆到 ConversationContent，相位钩子分两处：main 变体在
  // ConversationMainPanel 的 .root[data-phase]，embedded 变体在 Content 的
  // .body[data-content-phase]。两边都要盯，且我们的规则也要两套都覆盖。
  const content = readHost('ui-conversation/src/client/skeleton/ConversationContent.tsx')
  if (content === null) return // submodule 未就绪：只跑上面的规则断言，不假绿
  assert.match(content, /data-conversation-scroll/,
    '上游 .scrollBody 必须仍挂 data-conversation-scroll —— 钩子没了这条规则就是死的')
  assert.match(content, /css\.scrollBody/,
    '上游仍须用 .scrollBody 装滚动容器（宿主那份 scrollbar-gutter: stable 是我们的覆盖对象）')
  assert.match(content, /data-content-phase=\{phase\}/,
    '嵌入变体的 .body 必须仍挂 data-content-phase —— embedded 覆盖点靠它限定 phase')
  const main = readHost('ui-conversation/src/client/skeleton/ConversationMainPanel.tsx')
  if (main === null) return
  assert.match(main, /data-phase=\{phase\}/,
    '上游 .root 必须仍挂 data-phase —— phase 限定（hero/settling）是本次修法的前提')
  assert.ok(STYLES_SRC.includes(".csChat [data-content-phase='hero'] [data-conversation-scroll]"),
    'embedded 变体也必须覆盖 data-content-phase=hero —— 只写 data-phase 在嵌入态是死规则')
  assert.ok(STYLES_SRC.includes(".csChat [data-content-phase='settling'] [data-conversation-scroll]"),
    'embedded 变体也必须覆盖 data-content-phase=settling')

  // ③ 根因也要在上游源码里成立：hero 态确实有 overflow-y: auto，否则这条规则是安慰剂。
  const rootCss = readHost('ui-conversation/src/client/skeleton/ConversationRoot.module.css')
  if (rootCss === null) return
  assert.match(rootCss, /data-phase='hero'\][\s\S]{0,120}?overflow-y:\s*auto/,
    "上游 hero 态必须仍是 overflow-y: auto（真滚动条那条来路的存在性证明）")
  assert.match(rootCss, /scrollbar-gutter:\s*stable/,
    '上游 .scrollBody 必须仍写 scrollbar-gutter: stable（油槽那条来路的存在性证明）')
})

test('DD-08 / R8 守卫：收起态左栏走 56px 栅格，不是「撑满 280px 再居中」', () => {
  // ① 属性真的挂在 .csFrame 上（本次事故的根因）。
  assert.match(FRAME_SRC, /data-rail=\{railCollapsed \? 'strip' : 'full'\}/,
    'StudioFrame 的 .csFrame 必须挂 data-rail —— 否则 styles.ts 的条件分支全都是死规则')
  // ② 轨道宽度必须是 56px 的**第一列**：画布变大靠的是栅格收窄，不是内容变窄。
  const strip = ruleBody(STYLES_SRC, '.csFrame[data-rail="strip"]')
  assert.match(strip, /grid-template-columns:\s*56px\s+minmax\(320px,\s*1fr\)\s+minmax\(320px,\s*480px\)/,
    '收起态第一列必须是 56px 轨道（内容居中不改栅格，等于没收起）')
  // ③ min-width 同步下移 —— 否则收起反而多出一截横向滚动条。
  assert.match(strip, /min-width:\s*696px/, '收起态 min-width 必须降到 696px（56 + 320 + 320）')
})

/* ---------------------------------------------------------------------------
 * DD-09 / b：右栏（对话区）收起态。
 *
 * 与 R8 同一个模板 —— 先有事故才有这条：R8 的样式写好了、渲染台 32 条断言全绿，
 * 但 data-rail 根本没挂到 DOM，收起后左栏仍是 280px、色块居中、画布一点没变宽。
 * 右栏照抄一遍同样的检查，另外多两条右栏**特有**的风险：
 *   ① 对话区是一个滚动容器。用 display:none 藏会让浏览器把 scrollTop 归零 ——
 *      用户收起右栏再展开，对话跳回顶部，而收起本来就该是可逆动作。
 *   ② 收起态那条「脱离文档流」依赖 .csChat 当包含块，缺 position: relative 就会
 *      以视口为包含块，把对话区糊到整个窗口上（56px 列里看不出，展开才炸）。
 *
 * 反向验证（2026-09-14）：临时删掉 data-chat 属性 → ① 当场红；
 * 把 visibility 换成 display:none → ④ 当场红。不是假绿。
 * ------------------------------------------------------------------------- */

test('DD-09 / b 守卫：收起态右栏走 56px 栅格，且对话区不得被卸载或丢滚动位置', () => {
  // ① 属性真的挂在 .csFrame 上（R8 事故的根因，右栏同款）。
  assert.match(FRAME_SRC, /data-chat=\{chatCollapsed \? 'strip' : 'full'\}/,
    'StudioFrame 的 .csFrame 必须挂 data-chat —— 否则右栏收起的分支全是死规则')
  // ② 第三列压成 56px 轨道，min-width 同步下移（200 + 320 + 56 = 576）。
  const strip = ruleBody(STYLES_SRC, '.csFrame[data-chat="strip"]')
  assert.match(strip, /grid-template-columns:\s*minmax\(200px,\s*280px\)\s+minmax\(320px,\s*1fr\)\s+56px/,
    '收起态第三列必须是 56px 轨道（只藏内容不改栅格，画布一点没变宽）')
  assert.match(strip, /min-width:\s*576px/, '收起态 min-width 必须降到 576px（200 + 320 + 56）')
  // ③ 两栏同时收起是唯一需要显式写出的组合；lobby 那条必须仍然赢（第三列回 0px）。
  const both = ruleBody(STYLES_SRC, '.csFrame[data-rail="strip"][data-chat="strip"]')
  assert.match(both, /grid-template-columns:\s*56px\s+minmax\(320px,\s*1fr\)\s+56px/,
    '两栏同时收起必须是 56 / 1fr / 56')
  assert.match(both, /min-width:\s*432px/, '两栏同时收起的 min-width 必须降到 432px')
  const bothAt = STYLES_SRC.indexOf('.csFrame[data-rail="strip"][data-chat="strip"] {')
  const lobbyAt = STYLES_SRC.indexOf('.csFrame[data-rail="strip"][data-mode="lobby"]')
  assert.ok(bothAt >= 0 && lobbyAt >= 0 && bothAt < lobbyAt,
    '「两栏收起」规则必须写在「左栏收起 + lobby」之前 —— 两者特异度同为 0,3,0，'
    + '平手靠源码顺序决出，lobby 必须赢（第三列回 0px，否则中栏聊天被挤进 56px 缝里）')
  // ④ 对话区不得被 display:none 藏（滚动位置归零，收起就不可逆了）。
  const conversation = ruleBody(STYLES_SRC, '.csFrame[data-chat="strip"] .csConversation')
  assert.ok(conversation.length > 0, '收起态必须有 .csConversation 的处理规则')
  assert.doesNotMatch(conversation, /display:\s*none/,
    '收起态不得用 display:none 藏对话区 —— 滚动容器一旦离开布局，scrollTop 归零，'
    + '用户收起再展开会跳回对话顶部')
  assert.match(conversation, /position:\s*absolute/, '收起态对话区必须脱离文档流（否则撑破 56px 列）')
  assert.match(conversation, /visibility:\s*hidden/, '收起态对话区必须不可见（但保留布局与滚动位置）')
  assert.match(conversation, /width:\s*480px/,
    '收起态对话区必须写死 480px（右栏上限）—— 尺寸被压扁会让内部布局重排、滚动位置漂移')
  // ⑤ 绝对定位的包含块：.csChat 必须相对定位（缺了会以视口为包含块）。
  assert.match(ruleBody(STYLES_SRC, '.csChat'), /position:\s*relative/,
    '.csChat 必须是 .csConversation 的包含块（相对定位）')
  // ⑥ 收起态确实渲染竖条，且竖条消费了阶段数据（不是一片死白）。
  assert.match(FRAME_SRC, /chatCollapsed && \([\s\S]{0,160}?<ChatStrip/,
    '收起态必须渲染 ChatStrip —— 56px 里没有「点回展开」的落点，收起就成了单向门')
  const chatStrip = codeOnly(readFileSync(new URL('../src/client/ChatStrip.tsx', import.meta.url), 'utf8'))
  assert.match(chatStrip, /WORKFLOW_STAGE_LABELS\.map/,
    'ChatStrip 必须消费六段轨道数据（与审批条同源，不新增阶段模型）')
})

/* ---------------------------------------------------------------------------
 * DD-09 / c：制作阶段胶囊 —— CV-179 起**撤出会话头**、并入输入区读数带。
 *
 * 这一节守的东西与它搬家前不同了，两件事都要守：
 *
 *   ① **它不许回会话头**。撤出的理由是可复算的：宿主 `.headerUtilities` 是
 *      `flex: none`、标题簇是 `flex: 1; min-width: 0`，标题只能被压，且 `.crumb`
 *      硬上限 220px。胶囊占 133px → 标题只剩约 93px（实测只显示三字）。撤走后
 *      标题可用宽度回到 ~234px ≥ 所需 ~202px。谁要是把它加回会话头，渲染台上
 *      「标题不被截」那条断言会红；这里再钉一道源码闸，两道都指得回根因。
 *   ② **它退化成纯展示**。判定已经收口到 `deriveProjectContextView` 一处，胶囊
 *      自己再订阅 store / 再判一次阶段就是第二份判定（本仓老账，必漂移）。
 *
 * 槽名与「list 槽必须给 id」由 host-boundary.test.mjs 的「宿主槽必需项」守卫兜，
 * 这里不重复（那里的判据是宿主契约，这里的判据是本仓的接线与样式）。
 * ------------------------------------------------------------------------- */

const INDEX_SRC = codeOnly(readFileSync(new URL('../src/client/index.ts', import.meta.url), 'utf8'))
const STAGE_CHIP_SRC = codeOnly(readFileSync(new URL('../src/client/StageChip.tsx', import.meta.url), 'utf8'))

/** 胶囊用到的类名 —— 组件与样式表必须两边都在。 */
const STAGE_CHIP_CLASSES = [
  'csStageChip',
  'csStageChipDot',
  'csStageChipLabel',
  'csStageChipProgress',
  'csStageChipPending',
]

test('CV-179 守卫：插件不得再往会话头注册元素（它会挤掉宿主的会话标题）', () => {
  assert.doesNotMatch(
    INDEX_SRC,
    /conversation\.session\.header\.utilities/,
    '会话头 utilities 是 `flex: none`，标题簇是 `flex: 1; min-width: 0` —— 往里塞'
      + '任何元素都是从宿主标题嘴里抢宽度（实测胶囊占 133px 时标题只剩三字）。'
      + '阶段读数请挂在输入区读数带（ProjectContextBar）。',
  )
  assert.doesNotMatch(
    INDEX_SRC,
    /canvas-studio-stage/,
    '旧的会话头注册 id 必须一并消失 —— 留着会让后来者以为那里仍然挂着东西',
  )
})

test('CV-179 守卫：阶段胶囊是纯展示组件（判定只准在纯函数里）', () => {
  // ① 它只收模型：不订阅 store、不声明注入面。
  assert.match(STAGE_CHIP_SRC, /StageChipProps/, '胶囊必须有明确的 props 类型（只剩 view）')
  assert.match(STAGE_CHIP_SRC, /StageChipView/, '胶囊必须消费 stage-chip.ts 的模型类型')
  assert.doesNotMatch(
    STAGE_CHIP_SRC,
    /useStudio\(|InjectFace|useSyncExternalStore|useStore\b|useSelector/,
    '胶囊不得再自己订阅 store —— 模型由 deriveProjectContextView 一处给出（useStudioUi 只取字典，不订阅）',
  )
  // ② 阶段判定只准复用，不许自算。
  assert.doesNotMatch(
    STAGE_CHIP_SRC,
    /deriveStageChipView|workflow\.state|approvalPending/,
    '胶囊里不得出现阶段判定 —— 那是 stage-chip.ts 的事（第二份判定必然与审批条漂移）',
  )
  // ③ 执行模式已移除（2026-12-22）：胶囊不再展示模式短词。
  assert.doesNotMatch(STAGE_CHIP_SRC, /modeShortKey/, '胶囊不得再渲染模式短词（模式已移除）')
})

test('DD-09 / c 守卫：阶段胶囊的类名与样式双向配对（有类无规则 = 裸文本）', () => {
  const missingRule = STAGE_CHIP_CLASSES.filter((cls) => ruleBody(STYLES_SRC, `.${cls}`) === '')
  assert.deepEqual(missingRule, [], `组件用了这些类名但 styles.ts 没有对应规则：${missingRule.join(', ')}`)
  // 匹配必须**按整词**（两侧不得是 [A-Za-z0-9_-]）：初版写成 src.includes(cls)，
  // 把 csStageChipProgress 改名成 csStageChipProgressX 之后仍然「包含」原串 ——
  // 反向验证时当场是绿的（假绿）。同一形态的坑在这个仓库已出现多次：凡「断言某
  // 名字存在 / 不存在」，都要先想清楚它会不会被更长的名字包含。
  const usesClass = (cls) =>
    new RegExp(`(^|[^A-Za-z0-9_-])${cls}([^A-Za-z0-9_-]|$)`).test(STAGE_CHIP_SRC)
  const unusedClass = STAGE_CHIP_CLASSES.filter((cls) => !usesClass(cls))
  assert.deepEqual(unusedClass, [], `styles.ts 有这些规则但组件从不用：${unusedClass.join(', ')}`)
  // 反向自证：清单非空，否则上面两条会因为「集合为空」而永远绿。
  assert.ok(STAGE_CHIP_CLASSES.length >= 5, '类名清单是空的，守卫形同虚设')
})

/* -------------------------------------------------------------------------
 * DD-09 / d：输入区「项目上下文条」—— 接线守卫
 *
 * 与 c 批同型（同一套理由）：渲染台能证明「产品样式写对了」，证明不了
 * 「这块 UI 真的挂到了宿主槽上、用的是真判定」。槽选型也必须钉住 ——
 * 宿主把两个位置分了工（input.dock = 卡片上方的整行，给换行 / 带正文的内容；
 * composer.dock = 卡片下方的**环境读数**位，自带 stats 行在那），选错不会报错，
 * 只会让读数落在错的地方 —— 这类错误渲染台与类型系统都看不见。
 *
 * CV-179 起这条带子同时承载**阶段胶囊**（原会话头 utilities 那个）。所以本节多守
 * 两件事：胶囊真的被这条带子渲染出来（它撤出会话头后只住这里），以及三个入参
 * 一个不漏（少传 workflow / nodes 的表现是「阶段永远不出现」，静默失效）。
 * ------------------------------------------------------------------------- */

const PROJECT_CONTEXT_BAR_SRC = codeOnly(readFileSync(new URL('../src/client/ProjectContextBar.tsx', import.meta.url), 'utf8'))

/** 上下文条用到的类名 —— 组件与样式表必须两边都在。 */
const PROJECT_CONTEXT_CLASSES = [
  'csContextBar',
  'csContextBarName',
  'csContextBarSpec',
  'csContextBarSep',
]

test('DD-09 / d 守卫：输入区读数带真的接上了宿主槽（样式对了不等于接上了）', () => {
  // ① 注册这一步真的做了，挂的是 composer.dock（**不是** input.dock）且挂对了组件。
  assert.match(INDEX_SRC, /slots\.inject\(\s*'conversation\.composer\.dock'/,
    'index.ts 必须把读数带注册进 conversation.composer.dock（input.dock 是卡片上方的整行，语义不同）')
  // 负向断言精确到「**读数带**不得占用 input.dock」，而不是「index.ts 里不许出现该槽」：
  // 2026-09-22 起 MediaUploadBar（上传回执卡：缩略图/徽标 + 文件名 + 状态 + 移除）合法地住在
  // input.dock —— 它本就是「需要独占一行、带交互」的内容，宿主自己也把 queue rows 与
  // todo strip 放这一格。一刀切会在有人用对该槽时误报红。
  for (const block of INDEX_SRC.match(/slots\.inject\(\s*'conversation\.input\.dock'[\s\S]{0,900}?,\s*[A-Za-z]+,?\s*\)/g) ?? []) {
    assert.doesNotMatch(block, /ProjectContextBar/,
      '读数带不得占用 input.dock（那是卡片上方给换行 / 带正文内容的整行）')
  }
  assert.match(INDEX_SRC, /},\s*ProjectContextBar\)/,
    '该槽的 occupant 必须是 ProjectContextBar 组件（槽注册了但挂错组件 = 什么都不出）')
  // ② list 槽必须给 id；排位固定（比宿主 stats 行的 order 0 更靠前，紧贴输入卡）。
  assert.match(INDEX_SRC, /id:\s*'canvas-studio-project'/, 'list 槽的 id 必须固定（缺了运行时会抛）')
  assert.match(INDEX_SRC, /order:\s*-10,/, '排位变了会让读数带与 stats 行的上下关系翻转')
  // ③ 数据走与 StudioFrame 同一个 store 实例 —— 第二份状态必然两处不一致。
  assert.match(INDEX_SRC, /inject:\s*\(\)\s*=>\s*\(\{\s*hooks:\s*\{\s*studio:\s*storeInstance\s*\}\s*\}\)/,
    '读数带必须从同一个 storeInstance 取数')
  // ④ 未选项目时一个 DOM 都不出：宿主那条读数带靠空态折叠，渲染空壳会留一道空白。
  assert.match(PROJECT_CONTEXT_BAR_SRC, /if \(view === null\) return null/,
    'context bar 必须在无项目时 return null（空壳会让宿主折叠失效）')
  // ⑤ 判定只准在纯函数里：组件不得自己读 projects / plan 字段做判断。
  assert.match(PROJECT_CONTEXT_BAR_SRC, /deriveProjectContextView/,
    '必须用 project-context.ts 的判定（第二份判定必然与左栏副行漂移）')
  assert.doesNotMatch(PROJECT_CONTEXT_BAR_SRC, /planSummaryOf|suggestShotCount|\.plan\?\./,
    '组件里不得再拼规格摘要 / 建议镜头数 —— 那是 project-context.ts 的事')
  // ⑥ CV-179：阶段胶囊搬进来了 —— 它撤出会话头后的**唯一出口**，漏了就等于
  //    「读数带没有阶段、会话头也没有」，两边都没有却谁都不报错。
  assert.match(PROJECT_CONTEXT_BAR_SRC, /import \{ StageChip \} from '\.\/StageChip\.js'/,
    '读数带必须渲染 StageChip（胶囊撤出会话头后只住在这里）')
  assert.match(PROJECT_CONTEXT_BAR_SRC, /<StageChip view=/,
    '胶囊必须拿到纯函数给的模型，不许自己订阅 store')
  assert.match(PROJECT_CONTEXT_BAR_SRC, /view\.stage === null \? null :/,
    '工作流未载入时不渲染胶囊（不塞空壳）')
  // ⑦ 三个入参一个都不能漏：少传 workflow / nodes 时纯函数不报错，只是阶段永远是
  //    `null` —— 典型的静默失效，所以在这里钉住调用形态本身。
  assert.match(PROJECT_CONTEXT_BAR_SRC, /deriveProjectContextView\(project, workflow, nodes\)/,
    '必须把 workflow 与 nodes 一起交给纯函数 —— 漏传的表现是「阶段胶囊永远不出现」')
})

test('DD-09 / d 守卫：上下文条类名与样式双向配对（有类无规则 = 裸文本）', () => {
  const missingRule = PROJECT_CONTEXT_CLASSES.filter((cls) => ruleBody(STYLES_SRC, `.${cls}`) === '')
  assert.deepEqual(missingRule, [], `组件用了这些类名但 styles.ts 没有对应规则：${missingRule.join(', ')}`)
  // 整词匹配，理由与 c 批完全相同：`csContextBar` 会被 `csContextBarName` 包含，
  // 用 includes 判存在时改名照样是绿的（假绿）。
  const usesClass = (cls) =>
    new RegExp(`(^|[^A-Za-z0-9_-])${cls}([^A-Za-z0-9_-]|$)`).test(PROJECT_CONTEXT_BAR_SRC)
  const unusedClass = PROJECT_CONTEXT_CLASSES.filter((cls) => !usesClass(cls))
  assert.deepEqual(unusedClass, [], `styles.ts 有这些规则但组件从不用：${unusedClass.join(', ')}`)
  assert.ok(PROJECT_CONTEXT_CLASSES.length >= 4, '类名清单是空的，守卫形同虚设')
})

/* ---------------------------------------------------------------------------
 * CV-181 / E-3：整屏欢迎卡的死样式必须保持删除状态 —— 且**只能删到该删的地方**。
 *
 * 桌面验收 E 区报「欢迎卡浮层没看到」。查下来不是没生效，是**从来没接上**：
 * `.csWelcome` / `Card` / `Title` / `NameZh` / `Tagline` / `Positioning` / `Actions`
 * 及 `SampleHint` 只有 styles.ts 定义，全仓没有任何 JSX 消费方 —— DD-06 当时只做了
 * 令牌化（把硬编码换成 --cs-float / --cs-shadow-3），组件层从没渲染过整屏欢迎卡。
 *
 * 注意本条的后半段：`.csWelcomeSample` 是**活的**（LobbyHero.tsx 经 `.csLobbyActions`
 * 作用域在用），它只是恰好和死样式共用前缀。只守「死类不在」会把这条边界漏掉，
 * 下次有人顺手把整族删干净 —— 示例项目按钮当场裸奔。
 * ------------------------------------------------------------------------- */
const DEAD_WELCOME_CLASSES = [
  'csWelcome',
  'csWelcomeCard',
  'csWelcomeTitle',
  'csWelcomeNameZh',
  'csWelcomeTagline',
  'csWelcomePositioning',
  'csWelcomeActions',
  'csWelcomeSampleHint',
]

test('CV-181 / E-3 守卫：整屏欢迎卡的死样式必须保持删除（且不得误删活类 csWelcomeSample）', () => {
  // 整词匹配：`csWelcome` 会被 `csWelcomeSample` 包含，用 includes 判存在/不存在
  // 两边都会误判（这个坑本仓已踩过多次，见 DD-09 / c 批的注释）。
  // 2026-12-22：执行模式已移除，csLobbyChipAsk / csLobbyDot 死样式一并删除。
  assert.ok(!STYLES_SRC.includes('.csLobbyChipAsk'), 'styles.ts 不得残留 .csLobbyChipAsk 死样式')
  assert.ok(!STYLES_SRC.includes('.csLobbyDot'), 'styles.ts 不得残留 .csLobbyDot 死样式')
  assert.doesNotMatch(LOBBY_SPEC_ROW_SRC, /csLobbyChipAsk/, '规格行不得再写 csLobbyChipAsk')
  const wholeWord = (cls) => new RegExp(`(^|[^A-Za-z0-9_-])${cls}([^A-Za-z0-9_-]|$)`)
  const resurrected = DEAD_WELCOME_CLASSES.filter((cls) => wholeWord(cls).test(STYLES_SRC))
  assert.deepEqual(
    resurrected,
    [],
    `这些类没有任何 JSX 消费方，规则留着会让人以为欢迎卡存在：${resurrected.join(', ')}`,
  )

  // 反方向的边界：活类必须还在，且消费方必须真的在用。
  // 断言的是 **`.csLobbyActions` 作用域那条**（唯一存活形态）—— 写 `.csWelcomeSample`
  // 会被它包含，等于没守住「真消费方那条规则」。
  assert.match(
    STYLES_SRC,
    /\.csLobbyActions \.csWelcomeSample\s*\{/,
    'csWelcomeSample 是活类（LobbyHero 经 .csLobbyActions 消费）—— 删了示例项目按钮就裸奔',
  )
  const lobbyHero = readFileSync(new URL('../src/client/LobbyHero.tsx', import.meta.url), 'utf8')
  assert.match(lobbyHero, /csWelcomeSample/, 'LobbyHero 必须仍是 csWelcomeSample 的消费方')
})

/* ===========================================================================
 * CV-182：新建项目对话框精修 + 播放弹窗标题栏复归（DD-10 / A 批）
 *
 * ## 这一批真正的技术内容是一个**回归**
 *
 * 题目报的是「新建页面不够好看」，落地时查出旁边躺着一处更严重的问题：
 * `.csModalHeader` / `.csModalClose` 在提交 df8ad3b2b5 里被写成 `display: none`
 * —— 当时把它们当「legacy 类名」关掉了。可它们不是 legacy：三个播放弹窗
 * （VideoPlayerModal / AudioPlayerModal / ImagePreviewModal）的标题与关闭按钮
 * 全挂在上面。用户看片时既不知道在看哪条（没有标题）、也关不掉（只能点遮罩），
 * 而 VideoPlayerModal 的 max-height 注释还明写「扣除标题栏(49)」——那 49px
 * 一直预留、从来没画出来。新对话框「不想要标题栏」的做法是**关掉一个全局类**，
 * 于是连带关掉了别人。
 *
 * 所以守卫守两件事，缺一不可：
 *   ① 那两个类**不许再被关掉**（正向：必须可见，且必须真有消费方）；
 *   ② 新建对话框**不许再回挂共享类**（反向：它是「第二处消费方」，正是当年
 *      出错的那一步 —— 只守 ① 的话，下次有人重新引入「关全局」，① 会红但
 *      指不到原因；只守 ② 的话，别人先关掉全局类、再给新对话框挂上，仍然全绿）。
 * ======================================================================== */

const PROJECT_LIST_SRC = codeOnly(readFileSync(new URL('../src/client/ProjectList.tsx', import.meta.url), 'utf8'))

/* REQ-005 / CV-256 → REQ-028：新建弹窗删除后，规格 chips 接过了它的活；v1.3
   （变体 A）起规格行挂宿主槽，v2（REQ-028）重塑为「chip 触发器 + 气泡弹出框」
   —— ProjectSpecChips 退役，守卫改挂 LobbyPopover / LobbySpecRow / LobbyStashBar
   三个文件（删掉守卫 = 把当年的坑重新挖开）。 */
const LOBBY_POPOVER_SRC = codeOnly(readFileSync(new URL('../src/client/LobbyPopover.tsx', import.meta.url), 'utf8'))
const LOBBY_SPEC_ROW_SRC = codeOnly(readFileSync(new URL('../src/client/LobbySpecRow.tsx', import.meta.url), 'utf8'))
const LOBBY_STASH_BAR_SRC = codeOnly(readFileSync(new URL('../src/client/LobbyStashBar.tsx', import.meta.url), 'utf8'))
const STUDIO_FRAME_SRC = codeOnly(readFileSync(new URL('../src/client/StudioFrame.tsx', import.meta.url), 'utf8'))
// CV-358：余额卡从 StudioFrame 内联 JSX 抽出成组件；2026-12-18 收进用户弹层。
const CREDITS_CARD_SRC = codeOnly(readFileSync(new URL('../src/client/CreditsCard.tsx', import.meta.url), 'utf8'))
const USER_CARD_SRC = codeOnly(readFileSync(new URL('../src/client/UserCard.tsx', import.meta.url), 'utf8'))

/** 播放弹窗（`.csModalHeader` / `.csModalClose` 的真实消费者）。 */
const MEDIA_MODAL_FILES = [
  'canvas/VideoPlayerModal.tsx',
  'canvas/AudioPlayerModal.tsx',
  'canvas/ImagePreviewModal.tsx',
]

test('CV-182 回归守卫：播放弹窗的标题栏与关闭键不得再被 display:none 关掉', () => {
  for (const sel of ['.csModalHeader', '.csModalClose']) {
    const body = ruleBody(STYLES_SRC, sel)
    assert.notEqual(body, '', `${sel} 规则被整条删了 —— 三个播放弹窗的标题/关闭键会一起消失`)
    assert.doesNotMatch(
      body,
      /display:\s*none/,
      `${sel} 又被关成 display:none 了。它不是 legacy：三个播放弹窗都在用`
      + '（df8ad3b2b5 就是这么把弹窗标题一起关掉的）',
    )
  }
  assert.match(ruleBody(STYLES_SRC, '.csModalHeader'), /display:\s*flex/,
    '标题栏必须是真正的布局行（它撑起 VideoPlayerModal 注释里预留了 49px 的那一格）')
  assert.match(ruleBody(STYLES_SRC, '.csModalClose'), /width:\s*28px/,
    '关闭键必须是 28px 的实体按钮 —— 没有它用户只能点遮罩关闭')

  // 光有样式不算：三个弹窗必须**还在消费**这两个类，否则「复归」是空话。
  for (const rel of MEDIA_MODAL_FILES) {
    const src = readFileSync(new URL(`../src/client/${rel}`, import.meta.url), 'utf8')
    assert.match(src, /csModalHeader/, `${rel} 必须仍用 csModalHeader 画标题栏`)
    assert.match(src, /csModalClose/, `${rel} 必须仍用 csModalClose 画关闭键`)
  }
})

test('REQ-005 守卫：新建弹窗已删除，ProjectList 不得再残留表单/弹窗（D4 入口唯一）', () => {
  // 这条守卫的前身盯的是「新建对话框要用自己的 csCreateHead，别再关全局
  // csModalHeader」。REQ-005 把整个对话框删了，反向断言随之升级为**它真的没了**：
  // 一旦有人把弹窗搬回来，新建入口就又裂成两套（D4 拍板禁止）。
  assert.doesNotMatch(PROJECT_LIST_SRC, /csModalHeader/, 'ProjectList 不得回挂共享的 csModalHeader')
  const leftovers = ['csCreateModal', 'csModalBody', 'submitCreate', 'createName', 'createAspect', 'onCreate(']
  for (const token of leftovers) {
    assert.ok(!PROJECT_LIST_SRC.includes(token), `ProjectList 仍残留新建弹窗痕迹：${token}`)
  }
  // 新建入口必须是「跳首页」（v1.3 变体 A：分组预选随规格行退役），首页中栏
  // 只渲染品牌条 —— 宿主对话卡常驻、LobbyComposer 不得复活。
  assert.match(PROJECT_LIST_SRC, /onNewInGroup\(/, '左栏两个新建入口必须走 onNewInGroup')
  assert.match(STUDIO_FRAME_SRC, /<LobbyHero/, 'StudioFrame 必须在 lobby 分支渲染品牌条（LobbyHero）')
  assert.doesNotMatch(STUDIO_FRAME_SRC, /LobbyComposer/, 'LobbyComposer 已随 v1.3 变体 A 退役，StudioFrame 不得再渲染它')
  // 弹窗专属的壳不得在 styles.ts 里复活成无人消费的死规则。
  for (const cls of ['csCreateModal', 'csCreateHead', 'csCreateClose', 'csCreateSub', 'csLobbyHint', 'csSelectBox', 'csSelectIcon', 'csSelectChev', 'csSpecGroupSelect', 'csLobbyComposer', 'csLobbyComposerCard', 'csLobbyComposerInput', 'csLobbyComposerFoot', 'csLobbyComposerHint', 'csLobbySend']) {
    assert.equal(ruleBody(STYLES_SRC, `.${cls}`), '', `.${cls} 已随弹窗/LobbyComposer 删除，styles.ts 不得残留规则`)
  }
})

test('REQ-030 守卫：左栏重排（拍板 ①A ②A ③A ④C）——骨架、占位语义与死类清退', () => {
  // 拍板来源：演示稿 plans/REQ-030-左侧菜单布局交互演示.html，用户 2026-10-08
  // 回复「①A ②A ③A ④C」。守卫盯的是**接线**（CSS 断言证明不了规则被用上，
  // 见本文件 DD-08 / R8 的教训），预览台 preview-rail.mjs 管外观实测。

  // ①「＋创作」主按钮：新唯一新建入口（D4），必须挂 goHome；旧的列表顶部
  //   动作区（csProjectNew / csProjectListActions）随重排退役，类与规则都要清干净。
  assert.match(STUDIO_FRAME_SRC, /csRailCreate/, 'StudioFrame 必须渲染「＋创作」主按钮（csRailCreate）')
  assert.match(
    STUDIO_FRAME_SRC,
    /csRailCreate"[\s\S]{0,300}onClick=\{goHome\}/,
    '「＋创作」必须直接挂 goHome（新建入口唯一，不得再开第二套表单）',
  )
  assert.doesNotMatch(PROJECT_LIST_SRC, /csProjectNew\b/, 'ProjectList 不得再渲染「+ 新建项目」按钮（入口唯一 = ＋创作）')
  assert.doesNotMatch(PROJECT_LIST_SRC, /csProjectListActions/, 'ProjectList 的旧动作区（csProjectListActions）已退役')
  assert.equal(ruleBody(STYLES_SRC, '.csProjectNew'), '', '.csProjectNew 规则已随动作区删除，styles.ts 不得残留')
  assert.equal(ruleBody(STYLES_SRC, '.csProjectListActions'), '', '.csProjectListActions 规则已随动作区删除，styles.ts 不得残留')

  // ② 菜单三项：灵感 = 置灰占位（aria-disabled，不可点）；技能 / 资产 = 既有
  //    浮层入口（SkillMarket / AssetLibraryPage），不得另造第二套面板。
  assert.match(STUDIO_FRAME_SRC, /csRailMenu/, 'StudioFrame 必须渲染菜单三项（csRailMenu）')
  assert.match(
    STUDIO_FRAME_SRC,
    /csRailMenuItem"\s+aria-disabled="true"/,
    '灵感必须以 aria-disabled 占位（②A：置灰「即将上线」，不可点）',
  )
  assert.match(STUDIO_FRAME_SRC, /setSkillMarketOpen\(true\)/, '「技能」必须开既有 SkillMarket 浮层（CV-065），不得另造面板')
  assert.match(STUDIO_FRAME_SRC, /setLibOpen\(true\)/, '「资产」必须开既有资产库浮层（REQ-001），不得另造面板')

  // ③ Credits 卡：REQ-030 时代是纯展示占位（静态 `0 / 1,000`），CV-358 起接
  //    管理面真实余额（`/v1/credits/balance`），卡体随之抽成 CreditsCard.tsx。
  //    占位语义里必须**继续成立**的两条：升级套餐仍 disabled 且不接 onClick
  //    （商业化后端未接），以及不得再出现假分母 —— 后端没有总额度字段，那个
  //    1000 是当年的前端常量。格式化口径（固定 4 位小数、不抹零）由
  //    tests/account-format.test.mjs 行为断言，不在这里盯源码字面量。
  assert.match(USER_CARD_SRC, /<CreditsCard/, 'CreditsCard 已收进用户弹层（UserCard 挂载，不再内联 JSX）')
  assert.match(STUDIO_FRAME_SRC, /creditsView=\{creditsState\.view\}/,
    '余额卡必须吃 Host 视图（creditsState.view），不得平行再存一份')
  assert.match(CREDITS_CARD_SRC, /csCreditsUpgrade/, 'CreditsCard 必须渲染「升级套餐」')
  // 2026-11-02 口径反转：订阅/积分包已接通，按钮从「长期 disabled 占位」变成真实入口。
  // 反向守卫保留 —— 再置灰（或干脆不挂 onClick）就等于把已做好的入口藏起来。
  assert.match(
    CREDITS_CARD_SRC,
    /csCreditsUpgrade" onClick=\{onOpenBilling\}/,
    '升级套餐必须接 onOpenBilling（打开订阅与积分全屏页）',
  )
  assert.doesNotMatch(
    CREDITS_CARD_SRC,
    /csCreditsUpgrade" disabled/,
    '升级套餐不得再 disabled（商业化后端已接入，占位口径结束）',
  )
  assert.doesNotMatch(CREDITS_CARD_SRC, /1,000/, '余额卡不得再出现假分母（后端只给可用/冻结，没有总额度）')
  assert.match(CREDITS_CARD_SRC, /available_balance/, '主数字必须是服务端 available_balance（不得自算）')
  for (const cls of ['csCredits', 'csCreditsRow', 'csCreditsVal', 'csCreditsUpgrade']) {
    assert.notEqual(ruleBody(STYLES_SRC, `.${cls}`), '', `.${cls} 缺 styles.ts 规则（类与样式必须双向配对）`)
  }
  // CV-358 新增的三个状态类也必须成对（失败标灰 / 提示行 / 整行可点）。
  for (const cls of ['csCreditsStale', 'csCreditsHint', 'csCreditsRowBtn']) {
    assert.notEqual(ruleBody(STYLES_SRC, `.${cls}`), '', `.${cls} 缺 styles.ts 规则`)
  }

  // ①A 列表结构：段头（「项目」+「＋」建组）随 ProjectList 渲染；未分组平铺
  // （不渲染「未分组」节头）；平铺区与分组区之间有分隔线。段头「刷新」摘除。
  assert.match(PROJECT_LIST_SRC, /csProjectsHeader/, '段头（项目 + ＋）必须随 ProjectList 渲染（「＋」开列表内部表单）')
  assert.doesNotMatch(
    STUDIO_FRAME_SRC,
    /csProjectsHeader/,
    'StudioFrame 不得再渲染段头（已随 REQ-030 移交 ProjectList，两处各写一份必然漂移）',
  )
  assert.doesNotMatch(PROJECT_LIST_SRC, /'__ungrouped__'/, '未分组不得再走 renderSection 节头（①A：平铺，「项目」标题即其节头）')
  assert.match(PROJECT_LIST_SRC, /renderRows\(ungrouped\)/, '未分组项目必须平铺渲染（renderRows(ungrouped)）')
  assert.match(PROJECT_LIST_SRC, /csProjectFlatDivider/, '平铺区与分组区之间必须有分隔线（csProjectFlatDivider）')
  assert.notEqual(ruleBody(STYLES_SRC, '.csProjectFlatDivider'), '', '.csProjectFlatDivider 缺 styles.ts 规则')
  assert.notEqual(ruleBody(STYLES_SRC, '.csRailCreate'), '', '.csRailCreate 缺 styles.ts 规则')
  assert.notEqual(ruleBody(STYLES_SRC, '.csRailMenuItem'), '', '.csRailMenuItem 缺 styles.ts 规则')
  // 段头「刷新」按钮摘除（已定口径；错误卡 StudioErrorState 的重试不在其列）。
  assert.doesNotMatch(
    STUDIO_FRAME_SRC.replace(/\s+/g, ''),
    /csProjectsHeader[\s\S]{0,200}刷新/,
    '段头「刷新」按钮已按口径摘除（错误重试走 StudioErrorState）',
  )
})

test('CV-182 守卫（REQ-028 v2）：规格选择落在统一弹出框，选中态读 aria-pressed', () => {
  // ① 选项仍是**封闭小集合**（画幅 2 卡 / 分辨率 3 行 / 时长 6 行 / 模式 2 行 /
  //    模型 3 行），但从「一眼看全的 chip 摊开」改为「chip 触发器 + 气泡弹出框」
  //    （REQ-028 拍板 1:1 复刻演示）。统一外壳在 LobbyPopover，选中语义照进属性。
  assert.match(LOBBY_SPEC_ROW_SRC, /LobbySel/, '规格选择必须走统一弹出框外壳（不得另写第二套面板）')
  // ② 选中是**语义**：读 aria-pressed 而不是再造选中类。
  //    类 + 属性两份来源必然漂移（本仓的「状态类 + 同属性 inline = 死代码」同款）。
  assert.match(LOBBY_POPOVER_SRC, /aria-pressed=/, '菜单行 / 比例卡 / 自定义行的选中态必须照进 aria-pressed')
  assert.match(ruleBody(STYLES_SRC, ".csLobbyMi[aria-pressed='true'] .csLobbyMiChk"), /opacity:\s*1/,
    "选中态样式必须挂在 .csLobbyMi[aria-pressed='true'] 上 —— 挂自定义类会与属性脱钩")
  assert.match(ruleBody(STYLES_SRC, ".csLobbyRatio[aria-pressed='true']"), /--cs-accent\b/,
    '比例卡选中描边必须走 accent（与菜单勾同一份强调色）')

  // ③ §3.4 沿用：规格选择不得回挂原生 select / 分组字段盒。
  for (const name of ['LobbyPopover.tsx', 'LobbySpecRow.tsx']) {
    const src = readFileSync(new URL(`../src/client/${name}`, import.meta.url), 'utf8')
    assert.doesNotMatch(codeOnly(src), /<select\b/, `${name} 不得回挂分组下拉（§3.4：分组砍掉）`)
  }
  assert.doesNotMatch(LOBBY_SPEC_ROW_SRC + LOBBY_POPOVER_SRC, /📁|🎬|⚙/, '图标必须内联 SVG，不得回退成 emoji')
})

test('统一弹出框 portal 到 body（逃出大厅滚动/裁切链）', () => {
  // 2026-12-21 首页改版后 .csChat 变 height:auto：宿主对话链路（.csConversation
  // overflow:hidden、宿主 .scrollBody overflow-y:auto）与 .csFrame 的 overflow /
  // container-type 把 absolute 弹出框裁在卡片上沿。必须 portal 到 body + fixed。
  assert.match(LOBBY_POPOVER_SRC, /createPortal\(/, 'LobbySel 必须 portal 到 document.body')
  assert.match(LOBBY_POPOVER_SRC, /document\.body/, 'portal 目标必须是 document.body')
  assert.match(LOBBY_POPOVER_SRC, /useLayoutEffect\(/, '打开时须在 paint 前实测触发器并定位')
  assert.match(LOBBY_POPOVER_SRC, /addEventListener\('scroll',\s*place,\s*true\)/,
    '须以捕获阶段监听滚动，大厅整页滚动时面板跟着触发器走')
  const popRule = ruleBody(STYLES_SRC, '.csLobbyPop')
  assert.match(popRule, /position:\s*fixed/, '.csLobbyPop 必须是 fixed 定位（视口坐标）')
  assert.doesNotMatch(popRule, /position:\s*absolute/, '不得退回 absolute（会被祖先 overflow 裁切）')
  assert.match(ruleBody(STYLES_SRC, ".csLobbyPop[data-open='true']"), /opacity:\s*1/,
    '展开态样式必须挂在 .csLobbyPop[data-open] 自身（portal 后不再是 .csLobbySel 后代）')
  assert.match(ruleBody(STYLES_SRC, '.csLobbyPop::after'), /var\(--lobby-pop-arrow-x/,
    '尖角水平位置读 --lobby-pop-arrow-x（跟随触发器中心）')
})

test('画幅+分辨率面板两栏守卫：向上展开不得被 hero 卡上沿裁掉横屏/竖屏卡', () => {
  // 2026-12-14：两段纵向堆叠 ≈370px，面板 bottom 锚在 chip 上缘 11px，
  // 顶部越过 hero 卡滚动容器上沿被 overflow 裁 —— 横屏/竖屏两卡整块消失。
  // 修法是加宽 + 左右并排把高度砍半，不是动宿主 overflow（那是上游 pinned 源码）。
  const gridRule = ruleBody(STYLES_SRC, '.csLobbySpecGrid')
  assert.notEqual(gridRule, '', '两栏容器规则不见了 —— 面板退回单列会再次被裁')
  assert.match(gridRule, /grid-template-columns:\s*repeat\(2,/, '必须显式两列等宽（flex 换行不能保证等宽）')
  assert.match(gridRule, /minmax\(0,\s*1fr\)/, '列宽必须 minmax(0,…) 兜底，否则长文案撑破列宽')
  assert.match(ruleBody(STYLES_SRC, '.csLobbySpecCol'), /min-width:\s*0/, '列容器要 min-width:0，否则 grid 子项不收缩')

  // 结构：两段必须在同一 grid 的两个 col 里，而不是又纵向叠回一列。
  assert.match(LOBBY_SPEC_ROW_SRC, /className="csLobbySpecGrid"/, '两段必须包进两栏容器')
  assert.equal(
    (LOBBY_SPEC_ROW_SRC.match(/className="csLobbySpecCol"/g) ?? []).length, 2,
    '必须恰好两列：左画幅比例 / 右视频清晰度',
  )
  // 面板宽度必须撑得起两列（252px 单列宽 —— 正是被裁那版）。锚在画幅面板的
  // chipLabel 上取，不能匹配文件里第一个 popWidth（那是生成模型 226px）。
  const specPanel = LOBBY_SPEC_ROW_SRC.match(
    /chipLabel=\{t\('lobbyAspectChipLabel'[\s\S]{0,180}?popWidth=\{(\d+)\}/,
  )
  assert.ok(specPanel !== null, '画幅面板必须显式给宽')
  assert.ok(Number(specPanel[1]) >= 480, '两栏面板宽度不得小于 480px，否则列内文案换行又把高度顶回去')

  // 两段都不能丢：比例卡与清晰度菜单仍在，且脚注仍在 grid 外独立成行。
  assert.match(LOBBY_SPEC_ROW_SRC, /<LobbyRatioCard/, '横屏/竖屏卡必须还在')
  assert.match(LOBBY_SPEC_ROW_SRC, /<LobbyMenuItem/, '清晰度菜单必须还在')
  assert.match(LOBBY_SPEC_ROW_SRC, /csLobbySpecGrid[\s\S]*<\/div>\s*<LobbyPopFoot>/,
    '脚注必须在 grid 闭合之后独占一行，不能挤进某一列')
})

test('规格行的类名与样式双向配对（有类无规则 = 裸文本；有规则无消费者 = 死样式）', () => {
  // 首页输入框 v2 用到的自有类（REQ-028：LobbyPopover + LobbySpecRow +
  // LobbyStashBar）。.csFieldLabel / .csFieldInput / .csFieldSelect 不在其中：
  // 它们与设置弹窗共用，是**共享材料**而不是本组件的私有壳。
  const classes = [
    'csLobbySel',
    'csLobbyChip',
    'csLobbyChipLb',
    'csLobbyChipDurationLb',
    'csLobbyCaret',
    'csLobbyMiniBox',
    'csLobbyTip',
    'csLobbyPop',
    'csLobbyPopHead',
    'csLobbyMi',
    'csLobbyMiChk',
    'csLobbyMiLb',
    'csLobbyMiMeta',
    'csLobbyDv',
    'csLobbyPopFoot',
    'csLobbySpecGrid',
    'csLobbySpecCol',
    'csLobbyRatioGrid',
    'csLobbyRatio',
    'csLobbyRatioBw',
    'csLobbyRatioBox',
    'csLobbyRatioLb',
    'csLobbySblock',
    'csLobbySlabel',
    'csLobbyNumwrap',
    'csLobbyNumInput',
    'csLobbyNumUnit',
    'csLobbySpecChips',
    'csLobbyAttach',
    'csLobbyAttachAdd',
    'csLobbyAttachLb',
    'csLobbyThumb',
    'csLobbyThumbClip',
    'csLobbyThumbPeek',
    'csLobbyThumbPeekMedia',
    'csLobbyThumbMedia',
    'csLobbyThumbExt',
    'csLobbyThumbFn',
    'csLobbyThumbRm',
    'csLobbyPicker',
  ]
  const wholeWord = (cls) => new RegExp(`(^|[^A-Za-z0-9_-])${cls}([^A-Za-z0-9_-]|$)`)
  const missingRule = classes.filter((cls) => ruleBody(STYLES_SRC, `.${cls}`) === '')
  assert.deepEqual(missingRule, [], `组件用了这些类名但 styles.ts 没有对应规则：${missingRule.join(', ')}`)
  const consumers = `${LOBBY_POPOVER_SRC}\n${LOBBY_SPEC_ROW_SRC}\n${LOBBY_STASH_BAR_SRC}\n${STUDIO_FRAME_SRC}`
  const unused = classes.filter((cls) => !wholeWord(cls).test(consumers))
  assert.deepEqual(unused, [], `styles.ts 有这些规则但组件从不用：${unused.join(', ')}`)
  assert.ok(classes.length >= 10, '类名清单是空的，守卫形同虚设')
})

/* ===========================================================================
 * DD-10：首屏「跟正式画布和谐」（B 批）
 *
 * 题目里的「不和谐」不是宿主那张 hero 头像（`.csLobbyHero` 早就用了画布语言），
 * 而是**我们自己那张对话卡**：`.csChat` 在 lobby / lobby-pending 态是一个
 * 1px 描边的白盒子（--dsw-alias-bg-layer-1），摆在已经铺了点阵、打了 accent
 * 光晕的品牌条下面 —— 同一屏两张材质不同的面，读起来像两个产品。
 *
 * 修法不是「调个颜色」：把卡换成与 `.csLobbyHero` / `.csCanvasSurface` 同一份
 * 配方（L1 底色 + 顶部 accent 光晕 + 120/24 双层点阵）。材质一统一，「制作台
 * 摊开一张画布」的意象才连得上，卡里的输入框也才像是「画布上的第一笔」。
 *
 * 注意底色用的是 --cs-canvas-bg-l1 而不是 --cs-canvas-bg：**画布本体必须是最深
 * 一档**（DD-02 的断言），卡片是「画布的内容面」，得亮一档。
 * ======================================================================== */

test('DD-10 守卫（2026-12-21 首页改版）：首屏对话槽透明让位，宿主创作卡走大厅卡片材料', () => {
  // 两态共用**同一条规则**（组选择器里 lobby 在前、lobby-pending 在后）。
  // 断言要用后面那项取规则体：组选择器里只有**最后一项**紧邻左花括号，
  // ruleBody 对前一项永远取不到（它后面跟的是逗号）—— 这个坑写在这里，别再踩。
  assert.match(
    STYLES_SRC,
    /\.csFrame\[data-mode="lobby"\] \.csChat,\s*\n\s*\.csFrame\[data-mode="lobby-pending"\] \.csChat\s*\{/,
    'lobby 与 lobby-pending 必须共用同一条卡片规则（只改一态 = 另一态退回裸盒子）',
  )
  // 改版后对话槽本身是一块**透明布局位**：不再自己画卡片（否则会在宿主
  // 创作卡外面套第二层盒子），卡片材料交给下面那条宿主卡重塑规则。
  const body = ruleBody(STYLES_SRC, '.csFrame[data-mode="lobby-pending"] .csChat')
  assert.notEqual(body, '', '对话槽的布局规则不见了 —— 宿主卡会退回右栏 1px 描边白盒子形态')
  assert.match(body, /background:\s*transparent/, '对话槽必须透明让位给宿主创作卡（不得再画第二层卡片底）')
  assert.match(body, /border:\s*0/, '对话槽不得再自带描边（材料归宿主创作卡）')
  assert.doesNotMatch(body, /--dsw-alias-bg-layer-1|--cs-surface-solid/,
    '对话槽不得再铺实色底 —— 大厅卡片是「画布上的一张卡」，不是独立面板')
  // 宿主创作卡（[data-composer-card]）被重塑为圆角渐变描边卡：暗/亮两套都走
  // --cs-* 语义 token（--cs-composer-bg / --cs-glow / --cs-shadow-strong），
  // 不再吃宿主 --dsw-specific-input-major 的白盒子底。
  const card = ruleBody(STYLES_SRC, ".csChat [data-phase='hero'] [data-composer-card]")
  assert.notEqual(card, '', '宿主创作卡的重塑规则不见了 —— 首页输入区会退回 1px 描边白盒子')
  assert.match(card, /--cs-composer-bg/, '创作卡底色必须消费 --cs-composer-bg（亮/暗两轨同构）')
  assert.match(card, /padding-box[\s\S]*border-box/,
    '渐变描边必须用双层背景（padding-box 实底 + border-box 描边），否则圆角处会漏出方角')
  assert.match(card, /--cs-accent/, '描边渐变必须走 --cs-accent 主色（随品牌预设换色）')
  assert.match(card, /--cs-glow/, '卡片光晕必须走 --cs-glow')
  assert.match(card, /--cs-shadow-strong/, '卡片投影必须走 --cs-shadow-strong')
  assert.match(card, /border-radius:\s*22px/, '创作卡圆角必须 22px（与预览弹窗同族几何）')
  assert.doesNotMatch(card, /--dsw-alias-bg-layer-1/, '创作卡不得再用宿主白盒子底')
})

test('DD-10 守卫：上游 hero 的 fish / 标题 / 预览版角标被精确隐藏（宿主结构漂移即报警）', () => {
  // 宿主 HeroShell 的 headline 容器是 CSS Modules 哈希类名（选不中），我们用
  // 「直接子级 span 里挂着 conversation.hero.brand.mark 槽」的 :has() 链条命中。
  // 这条规则依赖宿主结构：读上游源码验证它仍在（子模块未就绪时只跑样式侧断言）。
  const hide = ruleBody(STYLES_SRC, ".csChat [data-phase='hero'] div:has(> span > [data-slot='conversation.hero.brand.mark'])")
  assert.match(hide, /display:\s*none\s*!important/,
    '上游 hero 标题行必须 display:none !important —— 否则「探索未至之境 / 预览版」漏回首页')
  const emptyHero = readHost('ui-conversation/src/client/skeleton/EmptyHero.tsx')
  if (emptyHero === null) return
  assert.match(emptyHero, /className=\{css\.headline\}/, '上游仍必须有 headline 容器（隐藏规则的作用对象）')
  assert.match(emptyHero, /className=\{css\.fishHitbox\}/, 'headline 下必须仍是 fishHitbox span（直接子级 span）')
  assert.match(emptyHero, /renderSlot\('conversation\.hero\.brand\.mark'/, 'fishHitbox 内必须仍挂 conversation.hero.brand.mark 槽')
  const outlet = readHost('ui-renderer/src/client/scoped-slots.tsx')
  if (outlet === null) return
  assert.match(outlet, /data-slot=\{slotKey\}/, '槽出口必须仍写 data-slot 属性（:has 链条的锚）')
})

test('DD-10 守卫：开拍前条真的接在 lobby-pending 的中栏首行（样式对了不等于接上了）', () => {
  // ① 组件存在且被 import —— 「写了组件但没渲染」是本仓 R8 事故的经典形态。
  assert.match(FRAME_SRC, /import \{ SlateBar \} from '\.\/SlateBar\.js'/,
    'StudioFrame 必须 import SlateBar')
  // ② 挂在**没有对话**的那一支上：lobby-pending 原本 `return null`，
  //    不改这一支的话组件永远不会渲染（而 CSS 与单测都会是绿的）。
  assert.match(
    FRAME_SRC,
    /if \(!hasConversation\) \{\s*return slateView === null \? null : <SlateBar view=\{slateView\} \/>/,
    '开拍前条必须渲染在 !hasConversation（lobby-pending）分支里，且拿到纯函数给的模型',
  )
  // ③ 模型来自与输入区读数带**同一个判定入口**，且三个入参一个不漏
  //    （漏传 workflow / nodes 的表现是「阶段永远不出现」，静默失效）。
  assert.match(FRAME_SRC, /deriveProjectContextView\(slateProject, workflow, nodes\)/,
    '开拍前条必须复用 deriveProjectContextView，并把 workflow / nodes 一起交进去')
  assert.match(FRAME_SRC, /store\.selectedProjectId === null[\s\S]{0,120}?store\.projects\.find/,
    '项目对象要从 store 里**已有的引用**里取（现造对象 = 常驻重渲染）')

  // ④ 组件侧：纯展示，判定一律不在这里（判定留在 .tsx 里就只能靠渲染台测）。
  //    **必须剥注释再断言**：SlateBar.tsx 的头注本身就写着「本文件不读 workflow.state」
  //    —— 不剥注释的话，一条完全正确的注释会让「不得自己判阶段」当场红。
  const slate = readFileSync(new URL('../src/client/SlateBar.tsx', import.meta.url), 'utf8')
  const slateCode = codeOnly(slate)
  // 不得订阅项目 store（判定在 project-context.ts）；locale hook 是语言订阅，
  // 不读取任何项目状态，故用带边界的正则排除 useStudioState 误命中。
  assert.doesNotMatch(slateCode, /useStudio\(|useStore\(|store\./,
    '开拍前条是纯展示组件，不得自己订阅项目 store（判定在 project-context.ts）')
  assert.doesNotMatch(slateCode, /workflow\.state|toolName|isShotClip/,
    '开拍前条不得自己判阶段 —— 阶段由 view.stage 给（内部走 stage-chip.ts）')
  assert.match(slateCode, /specPartModelsOf/, '规格段必须复用 specPartModelsOf（两处各拼一份必然漂移）')
  assert.match(slateCode, /contextTitleUiOf/, '悬浮文案必须复用 contextTitleUiOf')
  assert.match(slateCode, /t\('slateTag'\)/, '「待开拍」必须走 studio.state 字典')
  assert.match(slateCode, /t\('slatePlanUnset'\)/, '「规格待定」必须走 studio.state 字典')
  assert.match(slateCode, /import \{ StageChip \} from '\.\/StageChip\.js'/,
    '开拍前条必须渲染 StageChip —— 它是胶囊在首屏的唯一出口')
  assert.match(slateCode, /view\.stage === null \? null :/, '工作流未载入时不渲染胶囊（不塞空壳）')
})

test('DD-10 守卫：开拍前条的类名与样式双向配对', () => {
  const classes = ['csSlateBar', 'csSlateTag', 'csSlateName', 'csSlateSpec', 'csSlateSep', 'csSlateSpacer']
  const slate = codeOnly(readFileSync(new URL('../src/client/SlateBar.tsx', import.meta.url), 'utf8'))
  const wholeWord = (cls) => new RegExp(`(^|[^A-Za-z0-9_-])${cls}([^A-Za-z0-9_-]|$)`)
  const missingRule = classes.filter((cls) => ruleBody(STYLES_SRC, `.${cls}`) === '')
  assert.deepEqual(missingRule, [], `组件用了这些类名但 styles.ts 没有对应规则：${missingRule.join(', ')}`)
  const unused = classes.filter((cls) => !wholeWord(cls).test(slate))
  assert.deepEqual(unused, [], `styles.ts 有这些规则但组件从不用：${unused.join(', ')}`)

  // 材料与输入区读数带同源：L1 底色 + 顶部光晕（两态之间中栏顶部才连续）。
  const bar = ruleBody(STYLES_SRC, '.csSlateBar')
  assert.match(bar, /--cs-canvas-bg-l1/, '开拍前条必须与 .csLobbyHero 用同一档底色')
  assert.match(bar, /radial-gradient\([^;]*--cs-accent-soft/, '开拍前条必须有顶部 accent 光晕（同一套配方）')
  assert.match(bar, /user-select:\s*none/, '纯读数带不得可拖选（与 .csContextBar 同理）')
  // 状态词必须是真的胶囊（比项目名更该先入眼），且用 accent-soft 而非常驻色块
  assert.match(ruleBody(STYLES_SRC, '.csSlateTag'), /--cs-accent-soft/, '「待开拍」胶囊走 --cs-accent-soft')
  // 项目名要能省略：flex 子项默认 min-width:auto 不会缩（CV-181 左栏副行踩过同一个坑）
  assert.match(ruleBody(STYLES_SRC, '.csSlateName'), /min-width:\s*0/, '项目名必须 min-width:0 才能出省略号')
  assert.ok(classes.length >= 6, '类名清单是空的，守卫形同虚设')
})

test('DD-10 守卫：规格拼装只有一份实现 —— 两条带子都走 specPartsOf', () => {
  const slate = codeOnly(readFileSync(new URL('../src/client/SlateBar.tsx', import.meta.url), 'utf8'))
  // 两处消费方都必须复用，且都不许再自己拼「≈N 镜」或点分隔符。
  for (const [name, src] of [['ProjectContextBar', PROJECT_CONTEXT_BAR_SRC], ['SlateBar', slate]]) {
    assert.match(src, /specPartModelsOf/, `${name} 必须复用 specPartModelsOf`)
    assert.doesNotMatch(src, /≈/, `${name} 不得自己拼镜数段（第二份必然与另一处漂移）`)
  }
  assert.match(PROJECT_CONTEXT_BAR_SRC, /contextTitleUiOf/, 'ProjectContextBar 的悬浮文案也必须复用 contextTitleUiOf')
  // 反向：拼装规则只准住在 project-context.ts 里。
  const contextSrc = readSrc('../src/project-context.ts')
  assert.match(contextSrc, /export function specPartsOf/, 'specPartsOf 必须留在 project-context.ts（中文真值给纯函数单测）')
  assert.match(contextSrc, /export function specPartModelsOf/, 'specPartModelsOf 必须留在 project-context.ts（组件按语言渲染）')
  assert.match(contextSrc, /export function contextTitleUiOf/, 'contextTitleUiOf 必须留在 project-context.ts（同一份悬浮文案拼装）')
})

/**
 * CV-516 补二：账务页样式从 styles.ts 搬进 styles-billing.ts 后，幽灵令牌守卫
 * 没有跟过去 —— 于是 28 处 `--dsw-alias-success/warning/danger`（宿主不存在的
 * 名字）一路进了产品：状态点变透明、「账户正常」失去绿色、「冻结中」失去琥珀。
 * 这两条把该页的令牌引用纳入同一套纪律。
 */
const BILLING_STYLES_SRC = readSrc('../src/client/styles-billing.ts')
/** 去掉 CSS 块注释：注释里会提到令牌名，不能算引用。 */
const billingCssOnly = BILLING_STYLES_SRC.replace(/\/\*[\s\S]*?\*\//g, '')

test('守卫：styles-billing.ts 引用的每个 --cs-* 都必须在 brand.ts 有定义', () => {
  const used = [...new Set(
    [...billingCssOnly.matchAll(/var\(\s*(--cs-[a-z0-9-]+)/g)].map((m) => m[1]),
  )].sort()
  const ghosts = used.filter((token) => !definedTokens.includes(token))
  assert.deepEqual(ghosts, [],
    '以下令牌在 styles-billing.ts 被引用，但 brand.ts 从未定义：' + ghosts.join(', '))
})

test('守卫：styles-billing.ts 不得引用宿主不存在的 --dsw-alias-success/warning/danger', () => {
  const legacy = [...new Set(
    [...billingCssOnly.matchAll(/--dsw-alias-(?:success|warning|danger)(?![\w-])/g)].map((m) => m[0]),
  )]
  assert.deepEqual(legacy, [],
    '宿主只提供 --dsw-alias-state-{success,warn,error}-*；旧名字不存在，整条声明会被丢弃：'
    + legacy.join(', '))
})


test('2026-12-21 守卫：首屏「资产库」入口隐藏（保留消费方与样式，只收掉入口）', () => {
  const actions = ruleBody(STYLES_SRC, '.csLobbyActions')
  assert.match(actions, /display:\s*none/, '首屏资产库入口应隐藏（.csLobbyActions display:none）')
  // 反向边界：按钮仍渲染（CV-181 要求活类），样式规则也还在，恢复时只删一条 display。
  assert.match(STYLES_SRC, /\.csLobbyActions \.csWelcomeSample\s*\{/, '恢复入口时 .csWelcomeSample 规则必须仍在')
  const lobbyHero = readFileSync(new URL('../src/client/LobbyHero.tsx', import.meta.url), 'utf8')
  assert.match(lobbyHero, /csWelcomeSample/, 'LobbyHero 仍保留按钮（隐藏而非删除）')
})

test('守卫：大厅技能卡 H3 角标必须复位为行内（不得叠用 .csSkillH3 的 absolute 逃出卡片）', () => {
  const base = ruleBody(STYLES_SRC, '.csSkillH3')
  assert.match(base, /position:\s*absolute/, '前提：.csSkillH3 是技能广场大卡的绝对定位角标')
  const lobby = ruleBody(STYLES_SRC, '.csLobbySkillH3')
  assert.match(lobby, /position:\s*static/, '大厅网格的行内角标必须复位 position: static，否则会叠到 .csLobbyContent 左上角')
})

test('2026-12-22 守卫：左栏「新建创作」按钮与导航菜单对齐首页改版效果图', () => {
  // 设计稿 docs/ui-lobby-redesign-2026-12-21.html：.new-btn（accent 淡底渐变 +
  // accent 描边 + 40px 高 + ⌘ N 角标 + 文案「新建创作」）与 .nav-item（38px 行高、
  // 当前项淡底渐变 + 左缘 3px 竖条、图标默认随文字仅当前项 accent、右侧计数徽标）。
  const dicts = codeOnly(readFileSync(new URL('../src/client/studio-ui-dicts.ts', import.meta.url), 'utf8'))
  assert.match(dicts, /railCreate:\s*'新建创作'/, '中文主按钮文案必须是「新建创作」（效果图 .new-btn）')
  assert.match(dicts, /railCreate:\s*'New creation'/, '英文主按钮文案同步（New creation）')

  assert.match(STUDIO_FRAME_SRC, /className="csRailCreateKbd"[^>]*>⌘ N</, '新建创作按钮必须带 ⌘ N 角标（效果图 .kbd）')
  assert.match(STUDIO_FRAME_SRC, /className="csRailMenuBadge">\{VISIBLE_CATALOG\.length\}/, '技能入口必须挂真实目录计数')
  assert.match(STUDIO_FRAME_SRC, /className="csRailMenuBadge">\{libraryAssets\.length\}/, '资产入口必须挂真实资产计数')
  assert.match(STUDIO_FRAME_SRC, /className="csRailMenuBadge">\{projects\.length\}/, '项目入口必须挂真实项目计数')
  assert.match(STUDIO_FRAME_SRC, /aria-current=\{railActive === 'home' \? 'page' : undefined\}/, '首页当前项必须写 aria-current=page')
  assert.match(STUDIO_FRAME_SRC, /aria-current=\{railActive === 'skills' \? 'page' : undefined\}/, '技能当前项必须写 aria-current=page')
  assert.match(STUDIO_FRAME_SRC, /aria-current=\{railActive === 'assets' \? 'page' : undefined\}/, '资产当前项必须写 aria-current=page')
  assert.match(STUDIO_FRAME_SRC, /aria-current=\{railActive === 'projects' \? 'page' : undefined\}/, '项目当前项必须写 aria-current=page')
  // ⌘ N 角标不能只是画上去：必须真的挂了 keydown（meta/ctrl + n → goHome）。
  assert.match(STUDIO_FRAME_SRC, /event\.key\.toLowerCase\(\) !== 'n'/, '⌘ N 提示必须有对应的快捷键处理')
  assert.match(STUDIO_FRAME_SRC, /event\.preventDefault\(\)\s*\n\s*goHome\(\)/, '⌘ N 必须触发 goHome（与按钮同源）')

  // 样式侧：主按钮 accent 材料 + 40px 高；导航当前项竖条/淡底；徽标靠右。
  const createBody = ruleBody(STYLES_SRC, '.csRailCreate')
  assert.match(createBody, /var\(--cs-accent-border/, '.csRailCreate 必须走 accent 描边')
  assert.match(createBody, /linear-gradient\(135deg,\s*var\(--cs-accent-soft/, '.csRailCreate 必须是 accent 淡底渐变')
  assert.match(createBody, /height:\s*40px/, '.csRailCreate 高度必须 40px')
  assert.match(createBody, /box-shadow:\s*inset 0 1px 0/, '.csRailCreate 必须有顶部内高光')
  assert.match(ruleBody(STYLES_SRC, '.csRailCreateKbd'), /margin-left:\s*auto/, '.csRailCreateKbd 必须靠右')
  const activeBody = ruleBody(STYLES_SRC, ".csRailMenuItem[aria-current='page']")
  assert.match(activeBody, /linear-gradient\(90deg,\s*var\(--cs-accent-soft/, '当前项必须有 accent 淡底渐变')
  assert.match(activeBody, /font-weight:\s*600/, '当前项必须加粗')
  assert.match(ruleBody(STYLES_SRC, ".csRailMenuItem[aria-current='page']::before"), /width:\s*3px/, '当前项必须有左缘 3px 竖条')
  assert.match(ruleBody(STYLES_SRC, ".csRailMenuItem[aria-current='page'] svg"), /var\(--cs-accent/, '当前项图标必须走 accent')
  const itemBody = ruleBody(STYLES_SRC, '.csRailMenuItem')
  assert.match(itemBody, /height:\s*38px/, '.csRailMenuItem 行高必须 38px（效果图 .nav-item）')
  assert.match(itemBody, /color:\s*var\(--cs-text-2/, '非当前项文字/图标走 text-2（不再整列 accent 紫）')
  assert.match(ruleBody(STYLES_SRC, '.csRailMenuBadge'), /margin-left:\s*auto/, '计数徽标必须靠右')
  assert.match(ruleBody(STYLES_SRC, ".csRailMenuItem[aria-current='page'] .csRailMenuBadge"), /var\(--cs-accent/, '当前项计数徽标必须转 accent')
})
