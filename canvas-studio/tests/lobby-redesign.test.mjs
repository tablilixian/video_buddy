/**
 * 2026-12-21 首页改版（Lobby redesign）守卫。
 *
 * 钉的是「组件真的接上了 + 数据是真的 + 不造假入口」三类事实：
 * 1. 推荐案例 / 今日灵感 / 技能分组清单（src/lobby-showcase.ts）：
 *    - 每个案例的演示 GIF 与首帧封面都真实存在于 assets/style-demos/；
 *    - skillName 对应 skill-catalog 里的注册技能（「用同款技能」能真的激活）；
 *    - 官方活动清单为空（后端未接通前不渲染活动 Tab，不造假活动）；
 * 2. 制作流水线六站与 workflow-stage 同长（6），文案 key 中英都存在；
 * 3. StudioFrame 真的渲染了 ContentTopbar / LobbySections / ProjectCenter，
 *    `.csChat` 与 `renderSlot('main')` 仍然常驻挂载（不条件卸载）；
 * 4. 填词链路（fillComposerText / focusComposer）接进宿主输入管线，有 DOM 降级
 *    与失败提示，不造第二份草稿状态；
 * 5. 用户卡副行 = 真实套餐 + 真实积分；内容区顶栏不含搜索 / 礼物 / 通知等假入口；
 * 6. 新组件用到的每个自有类名在 styles.ts 都有规则（双向配对，防裸文本）。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8')
const hasAsset = (rel) => existsSync(new URL(rel, import.meta.url))

const {
  LOBBY_CASES,
  LOBBY_EVENTS,
  LOBBY_INSPIRATIONS,
  LOBBY_SKILL_GROUP_FILTERS,
  LOBBY_SKILL_GROUP_KEYS,
  lobbySkillGroupOf,
  posterOfDemo,
} = await import('../lib/lobby-showcase.js')
const {
  LOBBY_PIPELINE_STAGE_KEYS,
  WORKFLOW_STAGE_COUNT,
  WORKFLOW_STAGE_KEYS,
} = await import('../lib/workflow-stage.js')

const UI_DICTS = read('../src/client/studio-ui-dicts.ts')
const STYLES = read('../src/client/styles.ts')
const SHOWCASE_SRC = read('../src/lobby-showcase.ts')
const CATALOG_SRC = read('../src/skill-catalog.ts')

/** 字典里某个 key 在代码层（剥注释）存在（zh 与 en 各一份）。 */
function dictKeyExists(key) {
  const pattern = new RegExp(`^\\s{2}${key}:\\s`, 'm')
  const matches = UI_DICTS.match(new RegExp(`^\\s{2}${key}:`, 'gm')) ?? []
  assert.ok(pattern.test(UI_DICTS), `字典缺少 key ${key}`)
  return matches.length
}

test('lobby-showcase：推荐案例全部来自真实官方演示素材，不造假', () => {
  assert.ok(LOBBY_CASES.length >= 5, '推荐案例至少 5 条（桌面 5 列首屏）')
  const ids = new Set()
  for (const item of LOBBY_CASES) {
    assert.equal(ids.has(item.id), false, `案例 id 重复：${item.id}`)
    ids.add(item.id)
    assert.ok(hasAsset(`../assets/style-demos/${item.demo}`), `案例演示素材不存在：${item.demo}`)
    assert.ok(hasAsset(`../assets/style-demos/${item.poster}`), `案例首帧封面不存在：${item.poster}`)
    assert.equal(posterOfDemo(item.demo), item.poster, `posterOfDemo 映射必须与条目一致：${item.demo}`)
    assert.ok(item.titleZh !== item.titleEn && item.titleZh !== '', '案例标题必须有中英对照')
    assert.ok(item.promptZh !== '' && item.promptEn !== '', '案例必须有可填入的参考提示词')
    assert.match(CATALOG_SRC, new RegExp(`name:\\s*'${item.skillName}'`),
      `案例 skillName 必须是 skill-catalog 里的真实技能：${item.skillName}`)
    assert.ok(typeof item.modelLabel === 'string' && item.modelLabel !== '', '案例必须标注真实模型名')
  }
  assert.deepEqual(LOBBY_EVENTS, [], '官方活动清单必须保持为空（后端未接通前不造假活动）')
  assert.match(SHOWCASE_SRC, /export const LOBBY_EVENTS: readonly LobbyEvent\[\] = \[\]/,
    '官方活动数据源不得被悄悄塞入占位条目')
})

test('lobby-showcase：今日灵感 4 条，中英成对；分组 chips 与技能映射自洽', () => {
  assert.equal(LOBBY_INSPIRATIONS.length, 4, '今日灵感必须恰好 4 条 chips')
  const ids = new Set(LOBBY_INSPIRATIONS.map(item => item.id))
  assert.equal(ids.size, 4, '今日灵感 id 不得重复')
  for (const item of LOBBY_INSPIRATIONS) {
    assert.ok(item.labelZh && item.labelEn, `灵感 chip 缺中英标签：${item.id}`)
    assert.ok(item.promptZh && item.promptEn, `灵感 chip 缺中英提示词：${item.id}`)
    assert.notEqual(item.labelZh, item.labelEn, `灵感 chip 中英标签不得相同：${item.id}`)
  }
  assert.deepEqual([...LOBBY_SKILL_GROUP_FILTERS], ['all', 'marketing', 'animation', 'game', 'knowledge', 'style'])
  for (const filter of LOBBY_SKILL_GROUP_FILTERS) {
    const key = LOBBY_SKILL_GROUP_KEYS[filter]
    assert.ok(key, `chips 缺字典 key：${filter}`)
    assert.equal(dictKeyExists(key), 2, `chips 字典 key 必须中英各一份：${key}`)
  }
  const validGroups = new Set(LOBBY_SKILL_GROUP_FILTERS.filter(id => id !== 'all'))
  for (const item of LOBBY_CASES) {
    const group = lobbySkillGroupOf(item.skillName)
    assert.ok(validGroups.has(group), `案例技能必须能落到一个筛选分组：${item.skillName} → ${group}`)
  }
  assert.equal(lobbySkillGroupOf('unknown-skill', 'marketing'), 'marketing', '未登记技能按 category 兜底')
})

test('制作流水线六站与 workflow-stage 同序同数，文案 key 中英齐备', () => {
  assert.equal(LOBBY_PIPELINE_STAGE_KEYS.length, WORKFLOW_STAGE_COUNT,
    '首页流水线六站必须与制作六阶段同数（6）')
  assert.equal(WORKFLOW_STAGE_KEYS.length, WORKFLOW_STAGE_COUNT, 'WORKFLOW_STAGE_KEYS 必须与阶段数一致')
  for (const key of LOBBY_PIPELINE_STAGE_KEYS) {
    assert.equal(dictKeyExists(key), 2, `流水线站名字典 key 必须中英各一份：${key}`)
  }
  assert.equal(dictKeyExists('pipelineAgent'), 2, '「Agent 自动编排」文案 key 必须中英各一份')
  const strip = read('../src/client/PipelineStrip.tsx')
  assert.match(strip, /LOBBY_PIPELINE_STAGE_KEYS\.map/, '流水线六站必须遍历真实阶段 key（不写死中文）')
  assert.doesNotMatch(strip, /animation|@keyframes/, '流水线是静态说明，不挂动画')
})

test('StudioFrame：顶栏 / 内容区 / 全部项目全屏页都接上线，.csChat 与 renderSlot 常驻', () => {
  const frame = read('../src/client/StudioFrame.tsx')
  assert.match(frame, /import \{ ContentTopbar \} from '\.\/ContentTopbar\.js'/)
  assert.match(frame, /import \{ LobbySections \} from '\.\/LobbySections\.js'/)
  assert.match(frame, /import \{ ProjectCenter \} from '\.\/ProjectCenter\.js'/)
  assert.match(frame, /mode !== 'work' && \(\s*<ContentTopbar/, '内容区顶栏只在大厅 / 开拍前态渲染')
  assert.match(frame, /onToggleTheme=\{\(\) => \{ theme\.setTheme\(sbLight \? 'dark' : 'light'\) \}\}/,
    '顶栏主题切换必须调 ctx.theme.setTheme（亮/暗同构）')
  assert.match(frame, /<section className="csLobbyTail">\s*<LobbySections/, '内容区组件必须挂在 .csLobbyTail')
  assert.match(frame, /onOpenAllSkills=\{\(\) => \{ setSkillMarketOpen\(true\) \}\}/,
    '「技能广场 →」必须打开既有 SkillMarket')
  assert.match(frame, /projectCenterOpen && \(\s*<ProjectCenter/, '全部项目全屏页必须按状态挂载')
  assert.match(frame, /<ProjectList\s+recentOnly\s+onOpenAll=\{\(\) => \{ setProjectCenterOpen\(true\) \}\}/,
    '左栏最近项目必须走 recentOnly + onOpenAll')
  // 常驻挂载铁律：宿主对话槽不因改版被条件卸载。
  assert.match(frame, /<section className="csConversation">[\s\S]{0,160}renderSlot\('main'/, '.csChat 里的 renderSlot(main) 必须常驻')
  assert.doesNotMatch(frame, /\{mode !== 'work' && \(\s*<aside className="csChat"/, '.csChat 不得被条件渲染卸载')
  // 品牌副名与 PRO 标签都接真值。
  assert.match(frame, /BRAND\.name/, '侧栏品牌名必须来自 BRAND')
  assert.match(frame, /billingPlanName\.trim\(\)/, '品牌行 PRO 标签必须显示真实套餐名')
})

test('填词链路：fillComposerText / focusComposer 接进宿主输入管线，失败有明确提示', () => {
  const contracts = read('../src/client/contracts.ts')
  const index = read('../src/client/index.ts')
  const frame = read('../src/client/StudioFrame.tsx')
  assert.match(contracts, /fillComposerText\(text: string\): boolean/, '注入契约必须有 fillComposerText')
  assert.match(contracts, /focusComposer\(\): void/, '注入契约必须有 focusComposer')
  assert.match(index, /input\?\.shell\?\.\(sid\)/, '必须走宿主 conversation.input.shell(sessionId) 取输入管线')
  // 2026-12-21 验收反馈：点「制作同款」时旧草稿必须被整段替换，不能追加成两段提示词。
  assert.match(index, /actions\.setDraft\(text\)/, '填词必须走 actions.setDraft 整段替换草稿')
  assert.match(index, /shell\.setDraft\(text\)/, '旧 facade 兜底同样走 setDraft 整段替换')
  assert.doesNotMatch(index, /captureInsertion\(\)[\s\S]{0,200}insertText\(/, '填词不得用 insertText 追加到旧草稿后面')
  assert.doesNotMatch(frame, /insertReferenceTokenAt\(/, 'DOM 降级也不得在旧文本后面追加')
  assert.match(index, /shell\.focus\(\)/, '填词后必须恢复宿主输入焦点')
  assert.match(index, /\n\s*fillComposerText,\n\s*focusComposer,/, '注入面必须导出两个填词接口')
  assert.match(frame, /const handleFillPrompt = /, 'StudioFrame 必须有统一填词入口')
  assert.match(frame, /fillComposerText\(content\)/, '优先走宿主输入管线')
  assert.match(frame, /toastPromptFilled/, '成功填词必须有用户反馈')
  assert.match(frame, /toastPromptFillFailed/, '填不进去必须显式报错（不装作已填）')
  assert.match(frame, /onFillPrompt=\{handleFillPrompt\}/, 'LobbySections 必须接上统一填词入口')
  // 案例弹窗「用同款技能」同样是「制作同款」：先清旧草稿再插 chip。
  const lobby = read('../src/client/LobbySections.tsx')
  assert.match(lobby, /onUseCaseSkill\(entry\)/, '案例「用同款技能」必须走清草稿的专用入口')
  assert.match(frame, /const handleUseCaseSkill = [\s\S]{0,160}fillComposerText\(''\)/, '「用同款技能」必须先清空旧草稿')
  assert.match(frame, /onUseCaseSkill=\{handleUseCaseSkill\}/, 'LobbySections 必须接上 onUseCaseSkill')
})

test('CaseGallery / CasePreviewModal / SkillGrid：真实交互与无障碍语义', () => {
  const gallery = read('../src/client/CaseGallery.tsx')
  const modal = read('../src/client/CasePreviewModal.tsx')
  const grid = read('../src/client/SkillGrid.tsx')
  assert.match(gallery, /LOBBY_EVENTS\.length > 0/, '官方活动 Tab 只在有真实内容时出现')
  assert.match(gallery, /className="csCaseOverlay"|className="csCaseGrid"/)
  assert.match(gallery, /loading="lazy"/, '案例缩略图必须懒加载')
  assert.match(gallery, /const \[cardRef, inView\] = useInView<HTMLButtonElement>\(\)/, '案例卡必须观察视口可见性')
  assert.match(gallery, /const live = inView \|\| playing/, '案例卡进视口自动播放，hover / focus 兜底强制播')
  assert.match(gallery, /\{live && \(/, '动态演示按可见性挂载（离开视口卸载释放解码器）')
  const hook = read('../src/client/use-in-view.ts')
  assert.match(hook, /new IntersectionObserver\(/, '可见性钩子必须走 IntersectionObserver')
  assert.match(hook, /typeof IntersectionObserver === 'undefined'/, '无 IntersectionObserver 环境必须退化为可播（不装死）')
  assert.match(modal, /event\.key === 'Escape'/, '预览弹窗必须支持 Esc 关闭')
  assert.match(modal, /role="dialog" aria-modal="true"/, '预览弹窗必须是模态对话框')
  assert.match(modal, /onUseSkill\(item\.skillName\)/, '「用同款技能」必须激活真实技能')
  assert.match(modal, /onUseReference\(prompt\)/, '「以此为参考创作」必须填入参考提示词')
  assert.match(grid, /aria-pressed=\{group === id\}/, '分类 chips 选中态必须走 aria-pressed')
  assert.match(grid, /LOBBY_SKILL_GROUP_FILTERS\.map/, '分类 chips 必须遍历统一清单')
  assert.match(grid, /const \[cardRef, inView\] = useInView<HTMLButtonElement>\(\)/, '技能卡必须观察视口可见性')
  assert.match(grid, /const live = \(inView \|\| playing\) && entry\.demo !== undefined/, '技能卡进视口自动播放，hover / focus 兜底强制播')
  assert.match(grid, /posterOfDemo\(entry\.demo\)/, '技能卡缩略图仍以静态首帧打底（加载中 / 减弱动效兜底）')
  assert.match(STYLES, /prefers-reduced-motion: reduce\)[\s\S]*?\.csCaseThumbLive,\s*\.csLobbySkillThumbLive\s*\{\s*display:\s*none;/, '动效敏感用户不得自动播放演示')
  assert.match(grid, /onOpenAll\(\)/, '「技能广场 →」必须接真实回调')
  assert.doesNotMatch(grid, /className="csLobbyChip"/, '不得占用规格行的 .csLobbyChip 类名')
})

test('用户卡副行 = 真实套餐 + 真实积分；顶栏不造假入口', () => {
  const card = read('../src/client/UserCard.tsx')
  const topbar = read('../src/client/ContentTopbar.tsx')
  assert.match(card, /import \{ formatCredits \} from '\.\.\/account-format\.js'/, '积分副行必须走统一格式化')
  assert.match(card, /available_balance/, '积分副行必须读真实余额视图')
  assert.match(card, /planName === null \? t\('billNotSubscribed'\) : props\.planName/, '套餐副行必须区分未订阅与真套餐名')
  assert.match(card, /className="csUserBarSub"/, '底栏副行必须是独立元素')
  assert.match(card, /className="csUserAccount"/, '弹层头部账户区必须保留')
  assert.match(card, /openRequest/, '顶栏头像点击必须能打开用户面板（递增信号）')
  const topbarCode = topbar.replace(/\/\*[\s\S]*?\*\//g, '')
  assert.doesNotMatch(topbarCode, /搜索|search|gift|Gift|bell|notification|邀请/, '顶栏不得出现搜索 / 礼物 / 通知等未就绪入口')
  assert.match(topbar, /formatCredits\(creditsView\.balance\.available_balance\)/, '顶栏积分必须来自真实余额')
  assert.match(topbar, /creditsView\.enabled/, '积分未启用时必须显示占位 —，不造数字')
  assert.match(topbar, /onToggleTheme/, '顶栏必须能切换亮/暗主题')
})

test('新组件自有类名与 styles.ts 规则双向配对（有类无规则 = 裸文本）', () => {
  const files = [
    'src/client/ContentTopbar.tsx',
    'src/client/InspirationChips.tsx',
    'src/client/PipelineStrip.tsx',
    'src/client/CaseGallery.tsx',
    'src/client/CasePreviewModal.tsx',
    'src/client/SkillGrid.tsx',
    'src/client/LobbySections.tsx',
    'src/client/ProjectCenter.tsx',
    'src/client/LobbyHero.tsx',
  ]
  const classes = new Set()
  for (const file of files) {
    const src = read(`../${file}`).replace(/\/\*[\s\S]*?\*\//g, '')
    for (const match of src.matchAll(/className=(?:"([^"]+)"|\{[^}]*'([^']+)'[^}]*\})/g)) {
      const raw = match[1] ?? match[2] ?? ''
      for (const token of raw.split(/\s+/)) {
        if (/^cs[A-Z][A-Za-z0-9]*$/.test(token)) classes.add(token)
      }
    }
  }
  assert.ok(classes.size >= 30, `类名清单太小（${classes.size}）—— 提取器可能失效`)
  const missing = [...classes].filter(cls => !new RegExp(`\\.${cls}\\s*[,\\{:.]`).test(STYLES))
  assert.deepEqual(missing, [], `组件用了这些类名但 styles.ts 没有对应规则：${missing.join(', ')}`)
  assert.equal(STYLES.includes('@keyframes'), true, '样式表本身应含既有动效（反向自证读取成功）')
})
