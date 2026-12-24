/**
 * skill 纪律源码闸（2026-10-02 对账批次）：把「分镜→条数」「音色一致性」「文字
 * 单处标注」「BGM 提示词」四类会话级教训钉在 skill 文档与工具描述的原文上。
 *
 * 为什么用源码闸：这些纪律没有类型系统可拦，agent 行为回归只能靠真机才能发现
 * （C-16 / C-5 / C-11 / C-6 / C-7 都是资料库实测缺陷）——文案一改错，闸直接红。
 *
 * 运行：corepack yarn build && corepack yarn test:smoke
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const read = (rel) => readFileSync(join(here, '..', rel), 'utf8')

test('C-16/R-P0-11：分镜↔视频条数映射铁律必须在分镜与剧本两处文档里（一个分镜=一条视频，shot 是节拍）', () => {
  const shotFormat = read('skills/canvas-studio-creation/references/shot-format.md')
  // CV-515：C-16 按 CV-510 口径重写——「一个分镜 = 一条视频」升级为
  // 「一个镜 = 一条视频起步，同镜拆段用 segmentIndex」（术语表钉死一词一义）。
  assert.match(shotFormat, /一个镜 = 一条视频起步/, 'shot-format.md 必须写明映射铁律（CV-510 口径）')
  assert.match(shotFormat, /`segmentIndex`（0 起连续），异段互不取代/, 'CV-510 拆段语义必须落到 shot-format.md')
  assert.match(shotFormat, /## 术语表（CV-515 钉死，全工作流一词一义）/, '术语表必须落在 shot-format.md')
  assert.match(shotFormat, /严禁按 shot 数逐条生成/, '必须明确禁止按 shot 数出片')
  assert.match(shotFormat, /文戏约 2\.5s 一个 shot、武戏约 1\.3s 一个 shot/, 'R-P0-11 节拍密度必须落到 shot-format.md')
  assert.ok(!shotFormat.includes('video_generate 建议 8–10s'), '「建议 8–10s」会推高一镜一条的倾向，已退役（C-16）')
  assert.match(shotFormat, /时长取自分镜表的「时长」列.*不自定/, '逐镜时长必须锚定分镜表时长列')

  const screenplay = read('skills/canvas-studio-creation/references/screenplay.md')
  assert.match(screenplay, /不按时长反推/, 'screenplay.md 不得再用「总时长 ÷ 单镜时长」反推条数')
  assert.ok(!screenplay.includes('单镜 8–10s'), '「单镜 8–10s」口径已退役（C-16）')

  // 2026-12-24 L1 瘦身：11 步正文迁入 step-cards.md，条数纪律随第 9 步一起落位。
  const stepCards = read('skills/canvas-studio-creation/references/step-cards.md')
  assert.match(stepCards, /一个镜 = 一条视频起步，同镜拆段用 `segmentIndex`/, 'step-cards 第 9 步必须带条数纪律（CV-510 口径）')
})

test('C-5：多段旁白音色一致性纪律必须落在 voiceover skill 与 tts_voiceover 工具描述里', () => {
  // 2026-10-26 口径升级：旧断言锁的是「复用 instruct_prompt 即可同音色」，实测已证伪
  // （同一串 instruct 连发 3 次，基频极差 45.1%、时长极差 8.2%）。现行纪律是
  // 「先造音色锚 → 后段克隆同一锚」。旧文案的反向断言保留，防止回潮。
  const skill = read('skills/voiceover-writing/SKILL.md')
  assert.match(skill, /先造「音色锚」/, '多段旁白必须先定锚（§零 标题）')
  assert.match(skill, /每段 refaudio 都指向同一个锚/, '后段必须克隆同一锚')
  assert.match(skill, /instruct_prompt 全片逐字一致/, '锚定后 instruct 仍须逐字一致')
  assert.match(skill, /逐段核对音频节点都已真实落卡/, '首段旁白丢失的规避（生成完数节点）')
  assert.match(skill, /克隆已实测生效且稳定/, '克隆已非「未实测」，必须反映实测结论')
  assert.ok(!skill.includes('克隆通道**未实测**'), '「克隆未实测」旧口径不得回潮')
  assert.ok(!skill.includes('配音节点不能当'), '「配音不能当 bgmNodeId」旧口径不得回潮（D6 已按旁白轨处理）')
  const hostTools = read('src/host-tools.ts')
  assert.match(hostTools, /多段旁白必须同音色/, 'tts_voiceover 工具描述必须带同音色纪律')
  assert.match(hostTools, /音色锚/, '工具描述必须点名「音色锚」机制（agent 第一手信息）')
  assert.match(hostTools, /基频极差 45/, '必须带实测依据，否则会被当成可选建议忽略')
})

test('C-11：叠加型标注「只在一处加」纪律落在 krea2 / h3 / shot-format 三处', () => {
  const krea = read('skills/krea2-turbo-writing/SKILL.md')
  assert.match(krea, /二选一（C-11）/, 'krea2 文字渲染节必须带二选一纪律')
  const h3 = read('skills/h3-prompt-writing/references/format-base.md')
  assert.match(h3, /只写这一处（C-11）/, 'h3 画面内文字节必须带单处纪律')
  const shot = read('skills/canvas-studio-creation/references/shot-format.md')
  assert.match(shot, /只在一处加（C-11）/, 'shot-format CV-213 节必须带单处纪律')
})

test('C-6/C-7：BGM 提示词自相矛盾条款清除 + 纯器乐人声规范落地', () => {
  const music = read('skills/music-prompt-writing/SKILL.md')
  assert.ok(!music.includes('禁止在 Caption 写 BPM'), 'C-6：「禁止写 BPM——走专门参数」与 §2.1 矛盾，必须清除')
  assert.ok(!music.includes('language="unknown"'), 'language 参数已退役，残留示例必须清除')
  assert.match(music, /纯器乐 BGM 禁人声（C-7/, '纯器乐人声规范必须落地')
  assert.match(music, /instrumental, no vocals/, '负向词写法必须给出')
  assert.match(music, /Yue2 \/ txt2audio/, '标题不得再写 ACE Step')
  const rules = read('skills/music-prompt-writing/references/caption-lyrics-rules.md')
  assert.ok(!rules.includes('ACE-Step'), '分册标题不得再写 ACE-Step')
})

test('REQ-016：门禁死符号 GATED_TOOLS 在两份文档零命中，门禁口径指向 approval-gate 两张表', () => {
  const tools = read('docs/canvas-studio-tools.md')
  const api = read('docs/api.md')
  assert.ok(!tools.includes('GATED_TOOLS'), 'canvas-studio-tools.md 不得再出现 GATED_TOOLS（实体已删，判定在 approval-gate.ts）')
  assert.ok(!api.includes('GATED_TOOLS'), 'api.md 同上')
  assert.match(tools, /FORMAL_TOOLS/, '门禁口径必须指向 FORMAL_TOOLS 真实机制')
})

test('REQ-017：tts_voiceover 反判据（角色对白走 <d>）落在工具描述 / skill / toolchain 三处', () => {
  const hostTools = read('src/host-tools.ts')
  assert.match(hostTools, /反判据（REQ-017）/, 'tts 工具描述必须带反判据（模型每回合都读）')
  const skill = read('skills/voiceover-writing/SKILL.md')
  assert.match(skill, /反向判据（REQ-017）/, 'voiceover-writing 必须有第 0 条反向判据')
  // P1-3：tts 行在 toolchain-voice.md（原 toolchain.md 按阶段拆分）
  const toolchain = read('skills/canvas-studio-creation/references/toolchain-voice.md')
  assert.match(toolchain, /角色对白不用它/, 'toolchain-voice.md tts 行必须补对白边界短句')
})

test('R-P1-03（2026-10-04 拍板）：withtxt 判据收编进模型路由，三处口径一致', () => {
  const hostTools = read('src/host-tools.ts')
  // 一处事实两处消费：image_generate 与 image_generate_withtxt 描述都插值路由摘要。
  const summaryHits = hostTools.split('ROUTE_SUMMARY').length - 1
  assert.ok(summaryHits >= 2, `两个图像工具描述必须插值 ROUTE_SUMMARY（当前 ${summaryHits} 处）`)
  assert.match(hostTools, /from '\.\/model-route\.js'/, '路由摘要与现算函数仍从 model-route 导入')
  // 旧判据（REQ-019「装饰性不算要读的文字」）随路由收编退役：描述/文档不得残留
  // 第二套判据——判据唯一事实源是 src/model-route.ts 的 routeImageModel。
  assert.ok(!/装饰性.*不算「要读的文字」/s.test(hostTools), '工具描述不得残留 REQ-019 旧判据（路由已按提示词现算）')
  const toolsDoc = read('docs/canvas-studio-tools.md')
  assert.match(toolsDoc, /Host 逐次现算/, 'canvas-studio-tools.md 路由句必须反映现算口径')
  assert.match(toolsDoc, /选工具 ≠ 选端点/, 'A1b 判据段必须改为路由现算口径')
  assert.ok(!toolsDoc.includes('不要求逐字可读的装饰性文字'), '工具文档不得残留 REQ-019 装饰性排除旧判据')
  // P1-3：image_generate 行在 toolchain-shots.md
  const toolchain = read('skills/canvas-studio-creation/references/toolchain-shots.md')
  assert.match(toolchain, /Host 逐次现算端点/, 'toolchain-shots.md 必须反映路由现算口径')
  assert.ok(!toolchain.includes('drama 暂不消费') && !toolsDoc.includes('仅 `fal` 生效'), 'REQ-015：drama 按档生效口径不得回退（C-8/CV-190a）')
})

test('批D：C-9 标签区分 / C-14 描述反例 / B-3 视频禁入 / E-3 目录到秒 / A-11 播放定高', () => {
  // C-9：video_composite 不得再叫「成片合成」（compose_video 保留）
  const presentation = read('src/tool-presentation.ts')
  assert.match(presentation, /video_composite: \{ tier: 'A', title: '多参考生成视频', icon: '▶' \}/)
  assert.match(presentation, /compose_video: \{ tier: 'A', title: '成片合成', icon: '合' \}/)
  const shotFormat = read('skills/canvas-studio-creation/references/shot-format.md')
  assert.match(shotFormat, /用户计划优先（C-9）/, '第 9 步必须带「不得擅自升级工具」条款')
  // C-14：character_sheet filename 描述必须含节点 id 反例
  const hostTools = read('src/host-tools.ts')
  assert.match(hostTools, /不能传画布节点 id（形如 `6511xxxx-…` 的 UUID，会被 CS-USER-002 拒绝）/)
  // B-3：视频禁入资产库（服务端单点 + 入口隐藏）
  const library = read('src/asset-library.ts')
  assert.match(library, /视频不支持加入资产库/)
  const menu = read('src/client/canvas/CanvasContextMenu.tsx')
  assert.match(menu, /node\.kind !== 'video' && item\(t\('contextAddLibrary'\)/)
  // E-3：落点目录按秒铸造（保留月份基名，实例内幂等）
  const projects = read('src/projects.ts')
  assert.ok(projects.includes('draftDirName()}-${stamp}'), '落点名必须 = 月份基名 + 秒级时间戳')
  // 2026-10-04：实例缓存由 activeDraftDir 改为 activeDraft 并**连 root 一起记** ——
  // 只记目录时「资产库位置」热切换后会继续返回旧根路径（落点永远建回旧根）。
  assert.match(projects, /private activeDraft: \{ root: string; dir: string \} \| undefined/,
    '实例内幂等复用必须存在，且必须与铸造时的 root 绑定')
  // A-11：播放 stage 定高（高度链修复）
  const styles = read('src/client/styles.ts')
  assert.match(styles, /\.csVideoStage \{[\s\S]*?height: min\(calc\(100vh - 200px\), 56\.25vw\)/, 'stage 必须有确定高度（A-11 高度链修复）')
})

test('CV-278：带字图路由纪律——Qwen 一步直出为首选（迁移 2026-11-22：image_fix 兜底退役）', () => {
  const promptWriting = read('skills/canvas-studio-creation/references/prompt-writing.md')
  const turbo = read('skills/krea2-turbo-writing/SKILL.md')
  const edit = read('skills/krea2-edit-writing/SKILL.md')
  // 正向：三处必须写明 withtxt 直出首选与路由现算口径（CV-270 + R-P1-03）
  assert.match(promptWriting, /Qwen 一步直出/, 'prompt-writing 节标题必须写明直出首选')
  assert.match(promptWriting, /image_generate_withtxt/, '必须写明 withtxt 工具名（调 image_generate 等价）')
  assert.match(promptWriting, /无修复兜底|没有修复兜底/, '必须写明无自动修复兜底（Boogu 退役）')
  assert.match(promptWriting, /image_generate_withtxt(\S*) 重出/, '文字仍错 = withtxt 重出语义')
  assert.match(turbo, /image_generate_withtxt/, 'krea2-turbo 必须写明 withtxt 直出首选')
  assert.match(edit, /设计内行为，不是故障/, 'krea2-edit 必须写明图生图带字两段式属设计内')
  // 反向：旧无条件触发口径不得回潮；已下线的 image_fix 不许再作为现役工具出现
  assert.ok(!promptWriting.includes('完成后**自动**挂一次'), 'prompt-writing 旧无条件口径必须清除')
  assert.ok(!turbo.includes('出图后自动挂一次 `image_fix`**'), 'krea2-turbo 旧无条件口径必须清除')
  assert.ok(!edit.includes('是则自动挂 `image_fix`**'), 'krea2-edit 旧无条件口径必须清除')
  assert.match(promptWriting, /下线/, '必须写明 image_fix 兜底已退役（防读者按旧文档调用幽灵工具）')
})

test('REQ-034 O-14：第 8 步必须覆盖「字幕/台词是否需要配音」（真机用户第一句反馈就是没听到念台词）', () => {
  // 2026-12-24 L1 瘦身：第 8 步正文迁入 step-cards.md；总纲只保留阶段门与导航。
  const stepCards = read('skills/canvas-studio-creation/references/step-cards.md')
  assert.match(stepCards, /有字幕\/台词就必须定配音/, '第 8 步必须把「定配音」写成动作，而不是等用户投诉')
  assert.match(stepCards, /是否需要配音/, '阶段一必须给出「是否需要配音」的问法（计入 ≤3 提问预算）')
  assert.match(stepCards, /对白片必配、纯图文卡不配/, '必须给出按形态默认的口径（不能因为不问就不定）')
  assert.match(stepCards, /narration` \/ `sound/, '结论必须写进 storyboard，否则后面没人知道定了什么')
  const skill = read('skills/canvas-studio-creation/SKILL.md')
  // 总纲体积硬闸：64KB（2026-11-12 开发期临时放宽，收口时归位；
  // 历史沿革：2026-10-26 由 11KB→14KB，2026-11-05 →15KB，2026-11-11 →20KB。
  // 原则不变：不为闸值牺牲效果。渐进披露——总纲只做路由，细则在 references/，
  // 下沉仍靠覆盖率指标兜底）
  const bytes = Buffer.byteLength(skill, 'utf8')
  assert.ok(bytes <= 64 * 1024, `总纲超过 64KB 硬闸（实测 ${bytes}B）——细则优先下沉 references/`)
})

test('C-7b 一镜一段（2026-12-22 session-603d7fe5）：tts_narration 旁白按镜合成，禁止一句一条', () => {
  // 真机：23 句逐句 tts_narration → web_render_timeline 报「同一镜只能一段」→ 8 段重合成，
  // 多花约 14 分钟 + 分镜托盘残留 23 条废音频。规则必须落到「工具描述 + 契约 + 流程分册」三层。
  const hostTools = read('src/host-tools.ts')
  assert.match(hostTools, /一镜一段绑镜（镜内旁白必做）/u, 'tts_narration 工具描述必须写一镜一段')
  assert.match(hostTools, /同一 `shotRef` 只能出现一次/u, 'tts_narration 工具描述必须写同一 shotRef 只出现一次')
  assert.ok(!hostTools.includes('**逐句绑镜（镜内旁白必做）**'), '「逐句绑镜」旧口径不得回潮')

  const contracts = read('skills/canvas-studio-creation/references/tool-contracts.md')
  assert.match(contracts, /同一 `shotRef` 只能出现一次/u, 'tool-contracts §3.1 必须写同一 shotRef 只出现一次')
  assert.ok(!contracts.includes('镜内旁白逐段写 `shotRef`'), '「镜内旁白逐段写」旧口径不得回潮')

  const audioFirst = read('skills/canvas-studio-creation/references/audio-first.md')
  assert.match(audioFirst, /一个镜的旁白合成一段/u, 'audio-first §六 必须写一镜一段')
  assert.ok(!audioFirst.includes('落地后立刻 `tts_narration`（逐段 `shotRef`）'), 'audio-first 逐段口径不得回潮')

  const webNative = read('skills/canvas-studio-creation/references/web-native-authoring.md')
  assert.match(webNative, /一镜一条：同一 shotRef 只出现一次/u, 'web-native-authoring W0 示例必须标注一镜一条')
  assert.match(webNative, /不要用 `bash` \/ `sed -i` 直接改/u, '§7 必须写明改镜页走 web_write_shot_html 覆盖写，不要 sed 直改')
})
