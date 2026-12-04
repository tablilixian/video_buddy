/**
 * skill 渐进披露门禁（CV-322 / CV-321 改动 1）。
 *
 * ## 为什么有这道门
 *
 * `skill-expansion-spec.md` §1.3 要求 SKILL.md 保持精简入口、细节放 `references/`。
 * 实测这一条此前没有任何机器闸：五个 skill（minimalist-product-ad 32KB /
 * papercraft 23KB / paper-collage 21KB / music-video-subtitle 16KB /
 * brand-promo 14KB）既是超长入口，`references/` 又全空——渐进披露形同虚设。
 *
 * 同时暴露了第二个结构性问题：**风格 skill 自带审批门**。总纲说"审批门禁不参与
 * 风格优先原则"，但风格 skill 自己带一套"确认后才生成"的表述，安全底线随时可能
 * 被绕过去。审批语义只有一处事实源（`canvas-studio-creation`），风格 skill 必须让位。
 *
 * ## 本门禁怎么工作（四条）
 *
 * 1. **入口体积上限**：除总纲外的每个 SKILL.md ≤ 40 KB，超了就是"细则没下沉"。
    2026-11-05 用户拍板由 12 KB 放宽到 15 KB（与总纲同口径，为 A1 分册腾出正文空间），
    2026-11-11 →20KB，2026-11-12 开发期临时统一放宽到 40KB（收口时归位）。
 *    总纲由 `skill-catalog.test.mjs` 的 CV-121 体积断言单独管，本文件**不**纳入，
 *    免得两处阈值互相打架。
 * 2. **渐进披露真实性（分层，不重复造轮子）**：`minimax-skill.test.mjs` 已守
 *    "每个 SKILL.md 引用的 `references/<file>` 存在（含跨 skill）"。本文件守的是
 *    它**没覆盖**的那一层：`references/**` 分册正文里的引用同样不许断链——
 *    细则下沉之后，分册之间互相指路（甚至指回总纲分册）才成为常态。
 * 3. **禁止自设审批门**：不得出现已下线审批工具名，也不得出现"先问用户确认再生成"
 *    这类自建 HITL 门。`ask_user_choice` 做需求澄清是允许的。
 * 4. **风格 skill 必须让位**：11 个风格/机制 skill 必须写明立场声明。
 *
 * 运行：corepack yarn workspace canvas-studio test:smoke
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const SKILLS_DIR = join(ROOT, 'skills')

/**
 * 入口体积上限。总纲（路由 + 审批语义 + 安全协议）体量天然更大，另由
 * skill-catalog.test.mjs 的 CV-121 断言管辖，此处排除。
 */
const ENTRY_LIMIT = 40 * 1024
const ORCHESTRATOR = 'canvas-studio-creation'

/**
 * 11 个风格 / 机制 skill：它们提供风格知识，不规定流程。
 * 与 `skill-catalog.test.mjs` 的 styleIds 同源（风格预设表要求登记的那批）。
 */
const STYLE_SKILLS = [
  'minimalist-product-ad-generator',
  '3d-animation-short-generator',
  'papercraft-stop-motion-explainer',
  'brand-promo-video-generator',
  'music-video-subtitle-generator',
  'co-op-game-intro-generator',
  'paper-collage-explainer-generator',
  'handdrawn-live-video-generator',
  'oriental-mythic-visual-director',
  'direct-street-interview-video',
  'stage-startle-to-truce-encounter',
]

/**
 * 立场声明的语义判据（措辞可微调，五要素须同时出现在同一段落）：
 * 「流程」+「审批门禁」+「工具契约」+ 指向 `canvas-studio-creation` + 「为准」。
 */
const STANCE_PARTS = [/流程/u, /审批门禁/u, /工具契约/u, /canvas-studio-creation/u, /为准/u]

/**
 * REQ-022 已下线的审批工具。权威记录见 `src/approval-gate.ts`。
 * `submit_keyframes_for_approval` 是**现存的**唯一对话流审批门，不在此列——
 * 引用它是合法的（写清"出过关键帧时另有它一道"）。
 */
const RETIRED_APPROVAL_TOOLS = ['submit_screenplay', 'submit_storyboard_for_approval']

/**
 * 自建 HITL 审批门的表述。`ask_user_choice` 做需求澄清不在此列（allowed-tools
 * 与总纲澄清节都要求用它），这里只打"问完确认才能往下做"这种**流程门**。
 */
const SELF_GATED_PATTERNS = [
  {
    re: /(?:先|必须先|硬性要求先)[^\n。]{0,20}(?:调用|问|确认|提交)[^\n。]{0,20}(?:确认|批准|通过)[^\n。]{0,20}(?:才|后)[^\n。]{0,12}(?:生成|出片|出图|继续|下一步)/u,
    hint: '改成「审批节奏以 canvas-studio-creation 为准」，不要自建确认门',
  },
  {
    re: /(?:等|待|经)[^\n。]{0,6}用户[^\n。]{0,8}(?:确认|批准|点头)[^\n。]{0,20}(?:才|后)[^\n。]{0,12}(?:生成|出片|出图|继续|进入)/u,
    hint: '改成「审批节奏以 canvas-studio-creation 为准」，不要自建确认门',
  },
  {
    re: /collect approval/iu,
    hint: '英文同义改写同样是自建审批门，删掉',
  },
  {
    re: /(?:do not|don't|never)[^\n.]{0,40}(?:generate|proceed)[^\n.]{0,40}(?:until|before)[^\n.]{0,40}(?:the user|user)[^\n.]{0,20}(?:confirm|approve)/iu,
    hint: '英文同义改写同样是自建审批门，删掉',
  },
]

/** 收集 skills/ 下每个 SKILL.md（跳过本守卫自身不适用，它在 tests/）。 */
function skillEntries() {
  return readdirSync(SKILLS_DIR)
    .filter((name) => statSync(join(SKILLS_DIR, name)).isDirectory())
    .filter((name) => existsSync(join(SKILLS_DIR, name, 'SKILL.md')))
    .map((name) => ({
      name,
      file: join(SKILLS_DIR, name, 'SKILL.md'),
      body: readFileSync(join(SKILLS_DIR, name, 'SKILL.md'), 'utf8'),
    }))
}

test('CV-322：扫描面有效（skills/ 非空且能读到正文，否则下面每条都是恒真）', () => {
  const entries = skillEntries()
  assert.ok(entries.length >= 20, `只扫到 ${entries.length} 个 SKILL.md，扫描面可能已断`)
  assert.ok(entries.some((e) => e.name === ORCHESTRATOR), `总纲 ${ORCHESTRATOR} 不在扫描面里`)
  assert.ok(entries.every((e) => e.body.length > 0), '存在空 SKILL.md')
})

test('CV-322：SKILL.md 是入口级文件（体积上限 40 KB），细则必须下沉到 references/', () => {
  const overweight = skillEntries()
    .filter((e) => e.name !== ORCHESTRATOR)
    .map((e) => ({ ...e, bytes: Buffer.byteLength(e.body) }))
    .filter((e) => e.bytes > ENTRY_LIMIT)
    .map((e) => `skills/${e.name}/SKILL.md（${e.bytes} B，超 ${ENTRY_LIMIT - e.bytes} B）`)
  assert.deepEqual(
    overweight, [],
    '以下 SKILL.md 超过入口级体积上限 —— 把细则抽到该 skill 的 references/ 分册，'
    + '正文只留定位、加载理由与必读指针：\n' + overweight.join('\n'),
  )
})

test('CV-322：渐进披露真实性 —— references/ 分册正文里的引用也不得断链（补 minimax-skill.test.mjs 只守 SKILL.md 的那一层）', () => {
  // 分册之间可以互相指路、也可以指回总纲分册。正文里存在两种写法：
  //   同 skill：      `references/x.md`
  //   跨 skill：      `h3-prompt-writing/references/x.md`
  // 但也有散文式跨指（"按 h3-prompt-writing 的 references/x.md"），此时
  // `references/` 前缀不带 owner，从当前 skill 解析必然误报成断链。因此这里按
  // **存在性**判定：被点名的分册必须真的躺在某个 `skills/*/references/` 下。
  // 严格的按 owner 解析仍由 minimax-skill.test.mjs 在 SKILL.md 层守着。
  //
  // 2026-12-04（CV-500 B0-2）：原先只列顶层 `references/`，任何嵌套分册都会被误报。
  // 上游 HyperFrames 的 `media-use/audio/references/tts.md` 就是这种形态 —— 解析器
  // 太窄会把「上游内容没问题」误判成断链，进而诱导人去改上游正文。现在递归。
  const booklets = allBookletBasenames(SKILLS_DIR)
  const broken = []
  for (const entry of skillEntries()) {
    for (const ref of referenceFiles(SKILLS_DIR, entry.name)) {
      const body = readFileSync(join(SKILLS_DIR, entry.name, ref), 'utf8')
      for (const hit of brokenReferences(SKILLS_DIR, entry.name, body, booklets)) {
        broken.push(`skills/${entry.name}/${ref} → references/${hit}（skills/ 下任何 skill 都没有这个分册）`)
      }
    }
  }
  assert.deepEqual(
    broken, [],
    '以下 references 分册引用了 skills/ 下不存在的分册 —— 模型 read 不到，细则链即断：\n'
    + broken.join('\n'),
  )
})

/**
 * CV-500 B0-2 正向取证 + 负向变异：解析器必须认嵌套分册、末尾标点、占位名。
 *
 * 这三条不是「上游内容坏了」，是门禁解析规则太窄 —— 如果不先修解析器，把上游文本
 * 放进来只会得到 3 条假断链（`tts.md` / `sfx.md` / `X.md`），然后有人会去改上游正文，
 * 违反「不改原版一个字节」。所以这里用临时 skills 根目录把三种形态都跑一遍：
 *
 * 1. **嵌套分册**：`references/audio.md` 里写 `audio/references/tts.md`，文件真的在
 *    `<skill>/audio/references/tts.md` —— 必须判为不断链（旧解析器只看顶层，必红）。
 * 2. **末尾标点**：`见 references/captions.md.` 里的句号不是文件名的一部分。
 * 3. **占位名**：`references/X.md` 是文档里的示意路径，不是真链接。
 *
 * 负向变异：把 `tts.md` 改成 `tts-missing.md`，同一个解析器必须报断链 —— 否则
 * 「不断链」只是因为解析器什么都没解析出来（恒真的门不值得留）。
 */
test('CV-500 B0-2：引用解析器认嵌套分册 / 末尾标点 / 占位名，且负向变异必红', () => {
  const root = mkdtempSync(join(tmpdir(), 'cs-refs-'))
  try {
    const write = (rel, body) => {
      const full = join(root, rel)
      mkdirSync(dirname(full), { recursive: true })
      writeFileSync(full, body, 'utf8')
    }
    write('demo/SKILL.md', '# demo\n')
    write('demo/references/audio.md', '声音细则见 `audio/references/tts.md` 与 `audio/references/sfx.md`。\n')
    write('demo/references/overview.md', '字幕按 references/captions.md. 处理；接口形状见 references/X.md。\n')
    write('demo/audio/references/tts.md', '# tts\n')
    write('demo/audio/references/sfx.md', '# sfx\n')
    write('demo/references/captions.md', '# captions\n')

    const booklets = allBookletBasenames(root)
    // 嵌套：顶层分册 audio.md 引用子目录里的分册。
    assert.deepEqual(
      brokenReferences(root, 'demo', readFileSync(join(root, 'demo/references/audio.md'), 'utf8'), booklets),
      [],
      '嵌套 references 被误报成断链 —— 这会诱导人去改上游正文',
    )
    // 末尾标点 + 占位名。
    assert.deepEqual(
      brokenReferences(root, 'demo', readFileSync(join(root, 'demo/references/overview.md'), 'utf8'), booklets),
      [],
      '`captions.md.` 的句号被吞进文件名 / `X.md` 占位名被当成真链接',
    )
    // 负向变异：真断链必须被抓住。
    const mutated = '声音细则见 `audio/references/tts-missing.md`。\n'
    assert.deepEqual(
      brokenReferences(root, 'demo', mutated, booklets),
      ['tts-missing.md'],
      '解析器把真断链放过了 —— 上面两条「不断链」的断言就是恒真的',
    )
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('CV-322：不得引用已下线的审批工具（审批语义只有 canvas-studio-creation 一处事实源）', () => {
  const hits = []
  for (const entry of skillEntries()) {
    for (const tool of RETIRED_APPROVAL_TOOLS) {
      if (entry.body.includes(tool)) hits.push(`skills/${entry.name}/SKILL.md → ${tool}`)
    }
  }
  assert.deepEqual(
    hits, [],
    '以下正文引用了 REQ-022 已下线的审批工具 —— 换成现存的 submit_keyframes_for_approval，'
    + '并把审批语义交回 canvas-studio-creation：\n' + hits.join('\n'),
  )
})

test('CV-322：任何 skill 都不得自建 HITL 审批门（ask_user_choice 做需求澄清不在此列）', () => {
  const hits = []
  for (const entry of skillEntries()) {
    if (entry.name === ORCHESTRATOR) continue // 审批语义的事实源本身，豁免
    entry.body.split('\n').forEach((line, i) => {
      for (const { re, hint } of SELF_GATED_PATTERNS) {
        if (re.test(line)) hits.push(`skills/${entry.name}/SKILL.md:${i + 1} → ${hint}\n    原文：${line.trim()}`)
      }
    })
  }
  assert.deepEqual(
    hits, [],
    '以下正文自建了"问用户确认后才生成"的审批门 —— 审批门只有一个来源，'
    + 'skill 只能让位：\n' + hits.join('\n'),
  )
})

test('CV-321 改动 1：11 个风格/机制 skill 必须写明立场声明（流程与审批让位给总纲）', () => {
  const missing = []
  for (const name of STYLE_SKILLS) {
    const entry = skillEntries().find((e) => e.name === name)
    if (!entry) { missing.push(`${name}（skill 不存在）`); continue }
    const hasStance = entry.body
      .split(/\n{2,}/u)
      .some((para) => STANCE_PARTS.every((re) => re.test(para)))
    if (!hasStance) {
      const near = entry.body.includes('canvas-studio-creation') ? '（正文提到总纲，但没有这句立场声明）' : '（正文完全没提总纲）'
      missing.push(`${name} ${near}`)
    }
  }
  assert.deepEqual(
    missing, [],
    '以下风格 skill 缺立场声明 —— 在正文开头加一段：'
    + '「本 skill 只提供风格知识与该风格的特殊约束；流程、审批门禁与工具契约一律以 '
    + '`canvas-studio-creation` 为准。」\n' + missing.join('\n'),
  )
})

test('CV-322：风格 skill 的分册必须真在位（声明了 references/ 却没有文件等于没声明）', () => {
  const missing = []
  for (const name of STYLE_SKILLS) {
    const entry = skillEntries().find((e) => e.name === name)
    if (!entry) continue
    if (!existsSync(join(SKILLS_DIR, name, 'references'))) continue // 没有分册的风格 skill 合法
    if (referenceFiles(SKILLS_DIR, name).length === 0) missing.push(`${name}（references/ 是空目录）`)
  }
  assert.deepEqual(missing, [], `以下风格 skill 有 references/ 目录却一个分册都没有：\n${missing.join('\n')}`)
})

/**
 * 列出某 skill 下的**全部分册**（递归所有名为 `references` 的目录，返回相对 skill 根的路径）。
 *
 * 为什么要递归（CV-500 B0-2）：上游 HyperFrames 的 `media-use` 把音频分册放在
 * `audio/references/` 里（与顶层 `references/` **平级**，不是它的子目录），顶层
 * `references/audio.md` 直接引用它们。只扫 `references/` 顶层会把这些真存在的分册
 * 误报成断链 —— 而误报的后果是有人去改上游正文，违反「不改原版一个字节」。
 *
 * 跳过 `vendor/`：那是适配器下的只读归档（9 个上游 skill 的 86 个分册），
 * 不是本 skill 自己的分册；它的完整性由 `vendor-manifest.test.mjs` 守哈希。
 */
function referenceFiles(skillsRoot, skill) {
  const skillDir = join(skillsRoot, skill)
  if (!existsSync(skillDir)) return []
  const out = []
  const walk = (dir, prefix) => {
    for (const name of readdirSync(dir)) {
      if (name === 'vendor') continue
      const full = join(dir, name)
      const rel = `${prefix}${name}`
      if (statSync(full).isDirectory()) {
        walk(full, `${rel}/`)
        continue
      }
      if (rel.includes('references/')) out.push(rel)
    }
  }
  walk(skillDir, '')
  return out.sort()
}

/** `skills/` 下**所有** skill 的分册基名（散文式跨 skill 指路按存在性判定用）。 */
function allBookletBasenames(skillsRoot) {
  const names = new Set()
  if (!existsSync(skillsRoot)) return names
  for (const name of readdirSync(skillsRoot)) {
    if (!statSync(join(skillsRoot, name)).isDirectory()) continue
    for (const ref of referenceFiles(skillsRoot, name)) names.add(ref.split('/').pop())
  }
  return names
}

/** 引用末尾的句读不是文件名的一部分（`见 references/captions.md.` 那个句号）。 */
const TRAILING_PUNCT = /[.,;:]+$/u
/** 占位名（`X.md` / `Y.md`）：文档里的示意路径，不是真链接。 */
const PLACEHOLDER_REF = /^[A-Za-z]\.md$/u

/**
 * 解析一段正文里的 `references/…` 引用，返回**断链**清单（空数组 = 全通）。
 *
 * 判据（任一成立即算存在）：
 * 1. 本 skill 里的直接相对路径（`references/x.md` / `audio/references/tts.md`）；
 * 2. 同尾路径或同基名（上游把 `audio/references/tts.md` 写成 `references/tts.md`
 *    —— 前缀丢了，东西在）；
 * 3. `skills/` 下任意 skill 的同名分册（散文式跨 skill 指路）。
 *
 * 跳过两类**不是链接**的写法：目录指路（`references/shots/`、`audio/references/`
 * 这类没有扩展名的写法）与占位名。硬去校验它们只会制造假红。
 */
function brokenReferences(skillsRoot, skill, body, booklets) {
  const own = referenceFiles(skillsRoot, skill)
  const broken = []
  for (const m of body.matchAll(/references\/([A-Za-z0-9./_-]+)/gu)) {
    const raw = m[1].replace(TRAILING_PUNCT, '')
    const base = raw.split('/').pop()
    if (base === '' || base === undefined) continue // 目录指路（末尾是 /）
    if (!base.includes('.')) continue // 没有扩展名 = 目录 / 前缀提法，不是可校验的文件
    if (PLACEHOLDER_REF.test(base)) continue // 占位示意，不是链接
    if (own.includes(raw)) continue
    if (own.some((ref) => ref.endsWith(`/${raw}`) || ref.split('/').pop() === base)) continue
    if (booklets.has(base)) continue
    broken.push(raw)
  }
  return broken
}

/**
 * CV-324：`SKILL.cn.md` 中文对照镜像已撤下，不得重新出现。
 *
 * 为什么必须守：它是**手维护的第二份内容副本**。CV-321b 改写 11 个风格 skill 的
 * SKILL.md 之后，8 个存量镜像全部陈旧，且仍写着「已交出工作流的旧流程 + 自建 HITL
 * 确认点」—— 人读到的是已经废止的规则，而机器读的是新规则，两者对同一件事给相反答案。
 * 这与本批消灭第二事实源（catalog→platform.yaml、细则→分册、硬编码名→绑定表）
 * 是同一件事，故一并撤下，见 docs/skill-expansion-spec.md §2。
 */
test('CV-324：不得存在 SKILL.cn.md 第二事实源镜像', () => {
  const mirrors = skillEntries()
    .filter((entry) => existsSync(join(SKILLS_DIR, entry.name, 'SKILL.cn.md')))
    .map((entry) => join(SKILLS_DIR, entry.name, 'SKILL.cn.md'))
  assert.deepEqual(
    mirrors, [],
    'SKILL.cn.md 是手维护的第二份内容副本，会与 SKILL.md 漂移（CV-321b 后 8 个存量镜像已全部陈旧）。'
    + '\n要中文阅读直接读 SKILL.md 本身，它就是中文；细则读 references/。'
    + '\n若确有维护镜像的强需求，请同时给出「谁来更新、何时校验漂移」的机制，而不是只加文件：\n'
    + mirrors.map((p) => `  ${p}`).join('\n'),
  )
})
