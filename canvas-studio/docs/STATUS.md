# Canvas Studio 状态总表（STATUS）

> **这是唯一事实来源。** 需求 / 缺陷 / 优化点的当前状态一律以本文件为准。
> 其它文档（backlog、分析报告、设计稿）只保留**技术细节与决策过程**，状态一律引用本文件。
>
> **最近更新：2026-12-24（CV-560：音乐纯器乐接入后端 `instrumental` 开关（已实现·待验收）—— 后台修复 BGM 人声并新增业务 API `txt2audio.input.instrumental`（boolean，默认 false；true=纯器乐、后端走乐谱层「写谱 → Vocal 轨音符移入 Ins 轨 → 重新渲染」保证无 Vocal）。先实测再改口径：`scripts/probe-txt2audio-instrumental.mjs` 只读报价 9 组（`true` 接受、字符串 `"true"` 400、未知字段 400、`true` 时 `lyrics` 任意内容均 200）+ 真实创建 `instrumental:true + lyrics:""` 202 → succeeded/ready，下载 mp3 161,725 字节 / ffprobe 5.04s（请求 5s），报告 `docs/api-probe/txt2audio-instrumental-20261224/`。客户端全链改造：契约白名单加 `instrumental` + boolean 校验（`contracts/generation.ts`）；`generateMusic` 纯器乐统一发 `instrumental:true + lyrics:""`（节点 `lyrics` 仍落 `[Instrumental]` 占位），有歌词自动 `instrumental:false`，`MusicParams/MusicResult` 增 `instrumental`；重放 `replayDetachedAsset`、报价 `credit-quote.ts`、卡态 `audio-card-state.ts` / `AudioInputCard.tsx` 同口径；`musicResultSchema` 增 `instrumental` 回显；工具描述与纯器乐回执改「后端保证无 Vocal」、lint 降级为 `ℹ️` 提示词质量加分项；`music-prompt-writing` SKILL/分册（新增 `references/bgm-direction-and-cut.md`，吸收上游 minimalist-product-ad-generator 音乐要点：BGM 方向配方 / 8–12s 选段 / 替换音轨合成与失败处理）/ `toolchain-voice` / `audio-first` / `canvas-studio-tools.md` A10 / `api.md` / 需求文档补注 / 探针 INDEX 同步；测试改新口径并补 `instrumental` 白名单/报价/生成用例（CV-544/545 旧「试听验收 + 最多 2 次重试」口径退役）。**）**
> **上一条：2026-12-24（CV-559：历程视图八节分类与折叠控制（已实现·待验收）—— 按 `docs/plans/2026-12-24-历程视图八节分类-需求与实现方案.md` 把历程外层从五节扩为八节：创意 → 素材 → 定妆 → 分镜 → 待归属 → 声音 → 成片 → 其他；**既有分镜分支/托盘/2·3 列/段产物格/版本折叠保持不变**，仅未进分镜的节点走新分类：纯文字策划归创意，上传/下载/Agent 导入（含附加音频）归素材，未绑镜 look / character_sheet / scene-concept 归定妆（绑镜关键帧仍归分镜），`videoRoute.scope='shot'` / `generationPrompt.shotNodeIds` 缺锚点或抽帧源无镜号归待归属，未绑镜生成音频归声音，compose / subtitle_burn / film 路由及无路由无血缘「· 成片」历史导入视频归成片，便签/提示卡/未知兜底归其他；空节塌缩，创意/其他默认折叠只留节头（可点节头展开/收起），定妆可整节收起且卡片固定 2:3 格高 + 媒体 contain；状态条与中英字典补 8 节键，成片继续复用 `foldSuperseded`/`stacks` 版本栈。线上 17 项目 / 470 非 group 节点扫描：创意 53 / 素材 44 / 定妆 5 / 分镜 291 / 待归属 0 / 声音 18 / 成片 34 / 其他 24（另 1 张既有封面被 `isShotCoverNode` 过滤）。验证：typecheck + build + verify:loader + smoke **5731 项 / 通过 5730 / 失败 0 / 1 skipped**，waterfall 单测 28 条全绿。**）**
> **上一条：2026-12-23（CV-558：网站推广片内置技能（已实现·待验收）—— 把「网站 → 推广视频」做成 canvas-studio 内置知识型技能 `skills/site-promo-video/`：`platform.yaml`（marketing / megaphone / hue 215 / hidden+preview / role=knowledge / slot=general）+ `SKILL.md`（站点信息提取表、16:9 六镜与 9:16 五镜骨架、web-native 逐镜 HTML 要点、声音与交付、10 条硬性规则）+ 5 篇分册（`workflow-and-storyboard` / `site-assets` / `motion-recipes` / `sound-and-delivery` / `troubleshooting`）；同步 `BUNDLED_CATALOG` 快照与中英文标题摘要映射；`brand-format-director` / `product-format-director` 链路路由表加官网推广行；`tests/skill-tool-refs` 组 8 豁免补运行时工具 `web_search` / `web_fetch`。面向所有网站：不依赖外部脚本与本机浏览器，走 VideoBuddy 工具链（`web_fetch` 抓站点正文、`download_image` + `inspect_image` 取素材与品牌色、`web_write_shot_html` + `web_render_shot` + `web_render_timeline` 出片，站点视频 `videoMode: copy` + `<video muted>` + `data-wn-start/end/delay` 真实播放）。验证：逐步骤 build（tsdown + 双 tsc）+ verify:loader + smoke **5653 项 / 通过 5652 / 失败 0 / 1 skipped**（技能/文档门禁 104 项全绿）。**）**
> **上一条：2026-12-23（CV-557：裁剪卡试听播放进度（已实现·待验收）—— 用户验收反馈「手感很好，再补试听时的播放进度，在波形上显示」→ ① 试听期间用 `requestAnimationFrame` 逐帧读 `el.currentTime` 更新 `previewAt`（`timeupdate` 约 4Hz、短片段会跳格），夹在 `[start, end]`，到终点自动停（与 `timeupdate` 双保险），起播立即把播放头放到起点；② 停止 / 播放结束 / 改区间 / 卸载都取消 rAF 并清空进度；③ 波形上叠 `.csAudCutProgress` 播放头（2px 竖线 + 8px 圆点，`pointer-events:none`，z-index 1 在手柄下层），亮色主题覆盖深色；新增 `tests/audio-cut-preview-progress-cv557.test.mjs` 4 条，smoke **5653 项 / 通过 5652 / 失败 0 / 1 skipped**。**）**
> **上一条：2026-12-23（CV-556：裁剪卡波形起止点拖动 + 数字联动（已实现·待验收）—— 用户验收反馈：裁剪卡波形选区只能看不能拖、只能靠输入框改区间 → ① 选区左右边界加可拖手柄（`.csAudCutHandle`，20px 热区 + `ew-resize` + `touch-action:none`，悬停/拖动高亮，亮色主题有覆盖），pointerdown 捕获指针、move 实时把横坐标按波形条实际宽度换算成时间（0.1s 吸附）并写 start/end、up/cancel/lostcapture 释放；② 拖动清掉输入框草稿，下方「起点/终点」数字实时跟着变；输入框改 text + decimal 保留小数中间态，输入值与加减号统一走 `clampAudioCutStart` / `clampAudioCutEnd`（最小间隔 0.1s，不再出现起点追上终点）；③ 纯函数 `AUDIO_CUT_MIN_GAP` / `clampAudioCutStart` / `clampAudioCutEnd` / `audioCutTimeAtX` 落 `src/audio-card-mode.ts`；字典补 `vinAudCutHandleStart/End` 中英；新增 `tests/audio-cut-drag-cv556.test.mjs` 4 条，smoke **5643 项 / 通过 5642 / 失败 0 / 1 skipped**。**）**
> **上一条：2026-12-23（CV-555：音频卡试听修正 + 裁剪片段试听 + 真波形（已修复·待验收）—— 用户验收截图反馈三点：① 「交给 agent」卡点试听停不下来（`togglePlay` 只换文案、每次 `new Audio` 不持引用无法暂停）→ 直接移除该卡试听按钮（节点本身可直接播放）；② 裁剪卡来源行的原声试听同样移除，试听按钮移到裁剪区间行内，只播选中 `[start, end]` 片段（`currentTime = start` 起播、`timeupdate` 到终点自动停、再点即停、改区间/卸载立即停）；③ 裁剪卡波形由固定装饰条改为 `useWaveBars(source?.url)` 真包络（与节点卡同源），选区内柱条高亮；新增 `tests/audio-card-preview-cv555.test.mjs` 4 条，smoke **5639 项 / 通过 5638 / 失败 0 / 1 skipped**。**）**
> **上一条：2026-12-23（CV-554：参考行不再探出卡片右缘 + 卡片族盒模型补齐（已实现·待验收）—— 用户验收截图反馈「交给 agent 处理」卡的参考行右缘突出卡片：`.csCardRefRow` 写了 `width: 100%` + `padding: 9px 10px` + `border: 1px` 却缺 `box-sizing: border-box`，content-box 下整行 = 父宽 + 22px 从右缘探出 → 补 `box-sizing: border-box`；同类排查顺手补齐 `.csAudioFnPop` / `.csAudioFnItem` / `.csAudRefMenuItem` / `.csAudTypeMenu button`（width/min-width:100% + padding 带边框控件在 content-box 下同样会探出）；新增 `tests/card-ref-row-fit-cv554.test.mjs` 2 条，smoke **5615 项 / 通过 5614 / 失败 0 / 1 skipped**。**）**
> **上一条：2026-12-23（CV-553：「增加参考图」弹出列表定位 + 悬停大图预览（已实现·待验收）—— 用户验收截图反馈两点：① 列表掉到整张输入卡下方（`.csRefMenuPop` 挂在 `.csInputCardRefs` 下，绝对定位包含块成了整张 `.csNodeInputCard`）→ 新增 `.csRefAddWrap`（relative）把 + 瓦片与弹层包在一起，弹层贴瓦片正下方展开、尖角对准瓦片中心；② 候选缩略图 20px 看不清 → 提到 24px，并加 `.csRefMenuItemPreview` 悬停/键盘聚焦时在菜单右侧浮出 176px 大图（纯 CSS、pointer-events:none、亮色主题有覆盖）；新增 `tests/ref-add-menu-cv553.test.mjs` 3 条，smoke **5613 项 / 通过 5612 / 失败 0 / 1 skipped**。**）**
> **上一条：2026-12-23（CV-552：「发送给 agent」只填不发（用户拍板方案 A）+ 反馈增强（已实现·待验收）—— 用户验收图片卡时反馈「点了发送 agent 只显示到聊天窗口、没有立即发出去执行」，拍板保留「只填不发」不替用户按回车，把反馈做足：① `insertAgentTask` 填入后聚焦输入框 + `pulseComposerSend` 给上游输入框的「发送」按钮打 `csComposerSendPulse` 脉冲两下（按 aria-label 找按钮、1.8s 自动摘掉、找不到静默跳过）；② `.csComposerSendPulse` 复用 `csAdvancePulse` + prefers-reduced-motion 降级；③ 图片 / 音频两张卡 toast 改「已填入对话输入框（尚未发送）… 按 Enter 发送给 agent」，图片卡底栏 / 快捷键提示补「不会自动发送 · 只填入对话输入框」（中英双语）；④ 新增 `tests/agent-send-cv552.test.mjs` 4 条，smoke **5610 项 / 通过 5609 / 失败 0 / 1 skipped**。**）**
> **上一条：2026-12-23（CV-551：`image_crop` 源解析认画布节点 id / `@ref` + 入参拒收降级（已修复·待验收）—— 真机会话 2026-11-18 取证：用户上传「多机位九宫格.png」让 agent 分 9 格，模型先传画布节点 id 被旧 `resolveCropSource` 拒收、自拼 `assets/<节点id>.png` 又撞「读不到源图尺寸」误导文案，第 4 步才拿到真文件名，两次红错用户无从下手。① `resolveCropInput` 五形态解析（节点 id / `@ref[标题]` / assets 图片文件名 / 资产 URL / 项目内绝对路径，返回源节点 + 候选提示）；② `runImageCrop` 先 `access` 分诊「源图文件不存在」与「不是图片文件或已损坏」；③ `image_crop` 入参类拒收统一 `CS-AGENT-FIX`（agent-only ⇒ 对话流灰行「已自动调整，继续执行」，可展开看原文，不画红；ffmpeg 真失败仍 `CS-USER-ERR`）；④ 工具描述 / `source` 参数 / `docs/canvas-studio-tools.md` C10 同步；`tests/image-crop.test.mjs` +4 条，smoke **5606 项 / 通过 5605 / 失败 0 / 1 skipped**。**）**
> **上一条：2026-12-23（CV-550：音频节点编辑卡改版（按定稿原型 `docs/demos/2026-12-23-音频节点编辑卡-改版原型.html`）—— 音频节点输入卡拆五形态：`music` 配乐编辑卡（中文五维词条 → 英文 tags，最终提示词预览与发送同源 `musicCaptionOf`；纯器乐开关自动补 7 个排除词；显式时长 1–300s 步进 ±5 / 预设 15·30·60·90，报价与提交同值）、`voice` 配音编辑卡（参考音色置顶一等行：试听/清除/画布·资产库·本地上传三来源；正文净字+预计秒；四层词条面板+自由段+实际发送回显；高级折叠语速 0.5–2.0 / 音高 ±12；所属分镜可点跳转不改绑）、`design` 音色设计（声音描述 + 音色文案）；类型切换配音↔音色设计直接切、跨配乐弹确认层并明示清空；`cut` 轻量裁剪卡（源音频、区间可改、本地 ffmpeg 重新裁剪不花积分，落新卡保留源节点）；`agent` 交给 agent 卡（四个快捷意图只填不发）；判据与纯函数 `src/audio-card-mode.ts`（`audioCardModeOf`/`audioSourceTagOf`/`cutRangeOf`/`formatAudioClock`）+ `src/client/canvas/audio-card-state.ts`（`parseAudioState`/`buildAudioPrompt`/`musicCaptionOf`）+ `src/audio-params.ts`（`MUSIC_TAG_DIMS`/`INSTRUMENTAL_EXCLUDE_TAGS`/`musicTagsOf`/`musicPromptTextOf`）；新组件 `AudioInputCard.tsx`/`AudioCutCard.tsx`/`AudioAgentCard.tsx`/`AudioCardChrome.tsx`；`NodeInputCard` 移除 audio 形态（2381→1703 行）；新路由 `/canvas-studio/cut-audio` + `cutStudioAudio` + store `addAudioCutNode` + `StudioFrame.handleCutAudio`；样式 `.csAud*` 与亮色覆盖；字典守卫纳入 4 个新组件、新增 `tests/audio-card-cv550.test.mjs` 6 条；全链 `typecheck` / `build` / `verify:loader` / `test:smoke` **5602 项 / 通过 5601 / 失败 0 / 1 skipped**。**）**
> **上一条：2026-12-23（CV-549：图片节点编辑卡改版（按定稿原型 `docs/demos/2026-12-23-图片节点编辑卡-改版原型.html`）—— 图片节点输入卡拆三形态：`edit` 完整编辑卡（头部来源 chip + 操作名 + 参考数/尺寸/时间 + 「已修改」徽标；提示词区「已修改」提示 + 恢复原设置；最终提示词预览走 `composeImagePrompt` 同源 + 「更多处理交给 agent」；底栏只留画幅/清晰度/积分，去掉模型选择与风格/摄像机 chip；Enter 换行、⌘/Ctrl+Enter 重新生成；按钮「重新生成 / 应用修改」）、`sheet` 四视图轻量卡（反查来源图可点跳转 + `character_sheet` 固定价积分 + 重新生成）、`agent` 交给 agent 处理卡（固定参考图 + 说明输入 + 6 快捷意图 + 发送到会话输入框插入参考 chip 与说明文字）；判据纯函数 `src/image-card-mode.ts`（`imageCardModeOf` / `imageSourceTagOf` / `sheetSourceNodeOf` / `formatCardTime` / `nodeSizeTextOf` / `imageEditSnapshotOf` / `imageEditModifiedOf` / `restoreImageEditRaw`）；积分链路修复：`character_sheet` 路由固定 `character-4v`（image.krea2 / image2character，不吃设置/覆盖）、报价参数白名单收 `character_sheet`、报价指纹补 `videoTool`、参考槽位 `character_sheet = { keys:['image'], max:1, required:true }`（`referenceNamesOf`/`allReferenceHandlesOf` 认 `step==='four-view'` 的 `image`，`withReferenceNames` 单选写槽位声明的键）；新组件 `ImageAgentCard.tsx` / `ImageSheetCard.tsx` / `ImageCardChrome.tsx` + `use-card-placement.ts`；`PromptEditor` 句柄增 `setDraft`；`reference-source.ts` 新增 `insertAssetChipWithText` + 注入 `insertAgentTask`；样式补卡类与亮色覆盖 `body:not([data-ds-dark-theme])`；字典守卫纳入 3 个新组件、令牌守卫白名单 `data-ds-dark-theme`；新增 `tests/image-card-mode.test.mjs` 8 条 + 报价/路由/槽位补 `character_sheet` 用例；全链 `typecheck`（host/client/remotion）/ `build` / `verify:loader` / `test:smoke` **5593 项 / 通过 5592 / 失败 0 / 1 skipped**。**）**
> **上一条：2026-12-23（CV-547：脚本镜模板定位修正为「固定场景镜（fixed scene）」（已实现·待验收）—— 5 个固定场景全部补 `fixedScene: true` / `topicMatch` / `notFor` / `sceneBeats`（catalog.json + 生成器校验 + manifest 合并字段）；`list-web-templates.mjs --kind 3d` 输出固定场景镜、题材匹配/不适用/场景分段与「题材不匹配不要硬套，改自写或不用」；`web_write_shot_html({template})` 回执加「固定场景镜」与题材匹配检查；README/Skill 文档统一固定场景镜口径与配额（1 种镜型计入整片视觉种类），补充契约/参数表同步；新增 schema/CLI/回执/文档门禁断言。**）**
> **上一条：2026-12-23（CV-546：音乐纯器乐后端能力需求文档（已实现·待后端排期）—— 新增 `docs/plans/音乐纯器乐-后端能力需求-20261223.md`：真机两例 + 官方 YuE2 纯器乐链路（写谱 ABC → Vocal 轨音符移 Ins 轨 → 重渲染）+ api v0.9.0 `txt2audio` 字段事实（仅 caption/lyrics/duration，bpm/keyscale/language/timesignature 不消费，无 seed、无 instrumental/谱面参数）；建议方案 A `txt2audio` 加 `instrumental: boolean`（默认 false，走官方纯器乐链路）/ 方案 B 两段式 `plan`+`render`+`seed`（支持 `vocal_to_ins`）/ 方案 C 降级 Ins 轨渲染；7 条验收（3/3 人工试听无人声、高风险词 caption 仍无人声、ASR 辅助、产物有效性、向后兼容、耗时、seed 复现）+ 客户端接入影响 + 非目标 + 风险替代。**
> **上一条：2026-12-23（CV-545：音乐纯器乐客户端侧加强 + 脚本镜模板入口可见性修复（已实现·待验收）—— ① 批 1 真机验收 A（session-4c87c29d）3 镜全自写、0 次查模板：模板块原藏在 `web-native-authoring.md` §2.5 末尾（整读截断看不到），现前移为独立 `## 0.5 现成脚本镜模板（优先路径）`（文件字符 1813 起，必在头段内），§2.5 标题加「脚本镜模板」字样并留指针；`canvas-studio-creation/SKILL.md` 路线优先级补「脚本镜模板优先」（`list-web-templates.mjs --kind 3d --keyword` → `web_write_shot_html` 只传 `template`）；3d 模板 README 补「固定剧情多场景」边界（session-d1e2d3ec 钻石题套深空模板前 3–4s 出现无关船景）。② 纯器乐客户端加强：新增 `src/music-caption-lint.ts`（先剥 `no …` 否定短语再扫 `ambient` / `synth pad` / `choir` / `vocal` / `humming` 等风险词 + 缺 `instrumental`/`no vocals` 排除词），`renderMusicResult` 纯器乐回执逐项点名并指向 C-7 两级重试阶梯；`music-prompt-writing` 补两级重试阶梯、可抄纯器乐骨架、风险词→安全替换表，风险词表补 `ambient` 与整段连奏 `soft strings`，铺底建议改为有明确起音的 `warm analog synth arpeggio / plucked strings / felt piano`；工具描述与 `canvas-studio-tools.md` A10 同步；新增 `tests/music-caption-lint.test.mjs`（含回执行为断言））**
> **最近更新：2026-12-23（CV-544：音乐纯器乐交付口径对齐官方 YuE2 设计（已实现·待验收）—— 真机 BGM 写全排除词仍出人声后复核官方 `skills/yue2-music/instrumental/SKILL.md`：官方纯器乐 = `YuE2 写谱（ABC）→ 把 Vocal 轨音符移到 Ins 轨（Vocal 只留休止）→ 重新渲染`，需独立 GPU 环境（Linux / BF16 NVIDIA 24GB 级 / 权重约 7.8GB）；我方 Drama `txt2audio` 只有 text2music 子集（prompt / lyrics / duration），无 `plan/score/ABC/cot/Vocal→Ins` ⇒ 官方流程产品内不可执行，原 C-7 把提示词排除词写成「双保险」不严谨。改：`music-prompt-writing/SKILL.md` 新增 §零「官方口径与本工具边界」+ C-7 改为「概率性缓解 / 交付前强制试听验收（确认前不得宣称无人声）/ 有界重试（最多 2 次结构性改词后停止并如实告知）」；`caption-lyrics-rules.md` §4 同步并清 `language="unknown"`；`music_generation` 描述与纯器乐回执（「待试听确认」）同步；`canvas-studio-tools.md` A10 补边界；`tests/music-prompt-writing.test.mjs` 改为官方口径守卫。全链 `typecheck/build/verify:loader/test:smoke` 通过 **5577 项 / 5576 通过 / 0 失败 / 1 skipped**。**根治需后端开放谱面层链路（或独立 GPU 环境走官方 instrumental.py），待验收**）**
> **上一条：2026-12-22（CV-543：批 1 脚本镜模板引入 4 个（已实现·待验收）—— 新增 `ev-clean-vector-explainer`（极简矢量科普 / Canvas 2D，6 章英文标题+说明句）、`ev-teded-editorial-cutout`（绘本纸艺叙事 / Canvas 2D，画面无字）、`ev-empire-territory-timelapse`（商业版图扩张延时地图 / Canvas 2D，英文地名年份）、`ev-astrum-space-odyssey`（深空行星飞掠 / WebGL，5 章英文标签）；`catalog.json` 补 4 条选型元数据（中文名/场景/关键词/风险/缩略图/上游哈希）、`manifest.json` 5 份模板、`thumbs/` 4 张 480×270 JPEG（23–29KB）、README 选型表 + 自然语言选型 + 已出证据；生成器 `styleMetaOf` 用静态解析有效值补齐上游 style.json 缺失的 `duration/fps`（clean-vector-explainer 无 fps）；`ev-verify-port` 全量 **5/5 通过**（Canvas 2D 4 份 6/6 帧 PNG 逐字节一致；WebGL 5/6 逐字节 + 1 帧容差 maxDelta 1/60px；幂等与缩短/拉长映射全过）证据 `docs/evidence/ev-port-verify-2026-12-22/`；真机验收提示词 `docs/evidence/ev-port-batch1-acceptance-2026-12-22.md`（自然语言主验收 + WebGL 抽验 + 记录表）；`tests/code-video-3d-templates` 等 8 套 74 项 0 失败；`dsh-plugin-desktop` package 文件断言单测通过（templates/thumbs 随包、`docs/evidence/**` 排除）；全链 typecheck/build/verify:loader/test:smoke **5577 项 0 失败（1 skipped）**；修 `web-native-template-instantiation` 测试清理竞态（ENOTEMPTY 重试）。**待验收**：人工拼版视觉评审 + 真机抽验）**
> **上一条：2026-12-22（CV-540：脚本镜移植器 v2：addons shim / 时长静态解析 / 多行 import / 目录与选型 CLI（已实现·待验收）—— `scripts/ev-port-shot.mjs` 升级：esbuild 插件把 `three` 与 `/node_modules/three/build/three.module.js` 指到基于 `globalThis.THREE` 的虚拟 shim（从上游导出表生成，绝不打包第二份 three；metafile 输入白名单 + 900KB 阈值 + `/node_modules/` 残留硬闸），白名单 4 个 addon（RoundedBoxGeometry / RoomEnvironment / MarchingCubes / BufferGeometryUtils）随包并附 `LICENSE-three.txt`、manifest 记 addon 路径/哈希；TS AST 静态解析 `duration`/`fps`（字面量/常量/简写/常量运算，缺省 fps=30，动态表达式报错）；完整语句级 import（多行/别名/namespace/default/副作用）与 runtime 闭包；`currentTime` 属性/解构键改名 `__evT`（不动字符串/注释）；删去无操作 `setPixelRatio(1)` 过 WN-10；自动字段读上游 `style.json`、人工选型字段读 `catalog.json` 并校验合并；`--all`/`--check-all`；`catalog.json` schema 固化；`list-web-templates.mjs` 新增 `--kind css|3d|all`（脚本镜输出中文名/调用 `web_write_shot_html({shotId, template})`/风险/无 data-bind + WN-07 预期提醒）。验证：addon spike 4/4 可用（3 个逐字节一致；ai-automation-pipeline 仅 5–14 像素 1/255 抖动，移植侧 3/3 幂等）；132 重扫 **61→126**（余 6 个顶层 await 挂起），126 份全规则预检 error 0 仅 WN-07、`<60KB` 104 份；新增 `tests/ev-port-shot.test.mjs` 6 条 + `tests/code-video-3d-catalog.test.mjs` 3 条；typecheck/build/verify:loader/test:smoke 5574 项 0 红（1 skipped）**）**
> **上一条：2026-12-22（CV-539：web_write_shot_html 支持 `template` 按名写脚本镜模板（已实现·待验收）—— 新增 `src/web-native/template-catalog.ts`（catalog 白名单加载、`ev-<slug>` 名校验、路径穿越拒绝、`applyShotSecondsDeclaration` 只改 `body[data-shot-seconds]`、来源标签）；`web_write_shot_html` 新增可选 `template` 参数：与 `html`/`script`/`dataJson` 互斥，`html` 以 `@file:` 开头直接拒收并指向 `template`/完整 HTML，模板走同一镜 ID 校验、改写预算、版本链与 `runPreflight` 全规则，回执输出模板名+来源（repo@commit·slug）+落点+字节+最终 `data-shot-seconds`+逐条预检（WN-07 warning 预期、WN-02/WN-10 PASS）+下一步（三帧预览→`web_render_shot({quality:"high"})`）；`shotSeconds` 按音频优先口径（实测锁定值权威）；首轮固定 1920×1080（传其他画幅拒收）；`param-guard` 归类 + `toolchain-assemble.md` 参数表补齐；新增 `tests/web-native-template-instantiation.test.mjs` 5 条 + fixture。验证：typecheck / clean / 逐步骤 build / verify:loader / test:smoke 5565 项 0 红（1 skipped）**）**
> **上一条：2026-12-22（CV-538：脚本驱动镜模板移植：explainer-video 生成器 + ev-kurzgesagt-cosmos（已实现·待验收）—— 新增 `scripts/ev-port-shot.mjs` 从 `doorlessai/explainer-video`（MIT，commit `54a75ec737d3`）把 `kurzgesagt-cosmos` demo 移植成单文件 web-native 脚本镜模板 `skills/canvas-studio-creation/references/code-video-3d-templates/ev-kurzgesagt-cosmos.html`：抽 ES module 打成 IIFE、three 导入解构 `window.THREE`（宿主 route 按 `data-wn-three` 注入）、`ExplainerStage` 追加 `capture:true`、删 `start()` 的 rAF 播放循环（WN-02）、runtime `currentTime` 改名 `__evT`（避 WN-10 静态误报）、追加 `window.__wn3d.renderAt(t)` 按 `data-shot-seconds` 等比映射；manifest 登记上游 commit/源文件与运行时哈希/补丁/bundle 哈希，MIT 许可随目录。验证：全规则预检 error 0（仅 WN-07 warning，预期）；无头 Chrome 按 STYLE.md 6 个时刻与上游原 demo 逐帧 PNG sha256 **6/6 全等**、同帧往复幂等、8s 映射命中；新增 `tests/code-video-3d-templates.test.mjs` 3 条。待真机验收）**
> **上一条：2026-12-21（CV-537：故事板已落地后隐藏「确认落地」按钮（已修复·待验收）—— 用户反馈：落地到画布后重新打开故事板页，顶栏仍显示「确认落地」，但落地不可重复，按钮只会让人疑惑。根因：已落地判据 `sbLanded` 只看版本摘要 `sbVersions?.landed`，而版本摘要只在打开版本面板时才拉取 —— 落地后重新打开覆盖层时 `sbVersions` 仍是 null ⇒ 隐藏条件不成立、按钮照出（同一屏的「关闭」按钮已按 `workflow.state !== 'storyboarding'` 显示，说明状态早已是落地后）。改法：新增 `sbStateLanded = workflow.state === 'executing' || workflow.state === 'keyframe_review'`（三态契约里两者都在落地之后、单向不回退，且 workflow 常驻 store 无需额外请求），`sbLanded = sbStateLanded || sbVersions?.landed != null`；`sbLandedHalfway = sbVersions?.landed != null && !sbStateLanded`（仍为「已写 landed 但 state 还在 storyboarding」的半落地续做保留按钮）；已落地完成后按钮按既有条件隐藏。验证：typecheck / 逐步骤 build / verify:loader / test:smoke 5505 项 0 红（storyboard-land-resume 守卫更新并新增 3 条断言），待验收）**
> **上一条：2026-12-21（CV-536：历程模式单击图片/视频/音频产物同样弹出输入卡（已修复·待验收）—— 用户对比两图：画布模式点击产出有修改弹窗，历程模式点击同一张视频卡没有。根因：历程只读投影把节点按下换成 `onNodePointerDownWaterfall`，只做选中、不写 `gesture.current`，而自由画布「单击开输入卡」的分支长在 `onPointerUp` 的 `mode === 'node'` 上，只读化后永远进不去。改法：新增 `waterfallClickRef` 记录单击候选（节点 / 起点 / 指针），松手按同一套干净点击判据（左键、同一指针、无 Ctrl/Cmd、位移 ≤ `CLICK_CLEAR_SLOP`）调 `setInputCardNodeId` 开卡并清宿主受控 id；空白按下 / `pointercancel` / `pointerleave` / Ctrl 多选都会清候选；不恢复拖拽/缩放/连线手势。图片 / 视频 / 音频节点共用同一条节点点击通路，表单形态由既有 `form` 判定（video/audio/image）自动选择；段产物格 `SegmentCell` 不是节点，与自由画布一致保持「点格选中该镜 + 双击播放」。验证：typecheck / 逐步骤 build / verify:loader / test:smoke 5505 项 0 红（新增守卫 1 条），待验收）**
> **上一条：2026-12-19（CV-535：确认落地后自动唤醒 agent 继续推进 + 落地时预热纪律缓存 —— confirm 模式下 `write_storyboard(awaitingLanding:true)` 已 `concludeTurn()` 硬停回合，而用户点「确认落地」后客户端 `landStoryboard` 只刷新画布/工作流、没唤醒 agent ⇒ 用户必须手打「继续」。改法：① 客户端 `landStoryboard` 成功后经既有 `wakeAgent` 通道自动发一条带状态的唤醒（「故事板已确认落地，画布已生成分镜卡，请按已落地故事板直接继续后续制作（不要再要求用户确认落地）」）；时序与归属：点击时先记目标会话 → 等 `reloadCanvasQueued` 与 `refreshWorkflow` 两份真相都刷新完 → 复核 `resolveActiveProjectId() === projectId` 且仍是点击时那个会话才发（切走不追发）→ 失败分支直接抛错不唤醒；`wakeAgent` 新增可选目标会话参数，仍经 `sendChatText`（`conversation.send` queue 模式，忙时排队不打断）。② 落地执行体（首落与续做两条路径）推完 `executing` 后用本次 `landed` 快照同步预热 `storyboard-discipline-prompt` 缓存（新增 `primeStoryboardDisciplineCache`），修掉「落地后第一回合 system prompt 缺『已落地、阶段二已解锁』纪律段」的慢一拍。验证：typecheck/build/verify:loader 全绿，test:smoke 5442 项 0 红（新增守卫 5 条），待验收）**
> **上一条：2026-12-19（CV-534：对话流灰行 + `extend_stage_budget`（用户明确要求继续时直接 +4）—— 阶段预算/读分册上限这类拒收是写给模型看的操作手册（含「合法出路」），用户看了也解决不了，此前对话流 `ToolCallRow` 只看 `isError` 就画红并整段展示。改法：① 展示层接入统一错误系统的受众判定（新 `isAgentOnlyFailure` → `codeIsUserFacing`）：`CS-AGENT-FIX` / `CS-TOOL-PARAMS` / `CS-PARAM-003` / `CS-USER-002` 等 `audience` 不含 user 的拒收降级为中性灰行「已自动调整，继续执行」（可展开看原文，`data-state="adjusted"`），真失败（余额/网络/超时/生成失败）保持红色；② 加额通道：新增控制类工具 `extend_stage_budget({ userQuote })`（不计次），agent 判断用户已明确要求继续后调用，Host 用 `noteRealUserMessage`（`index.ts` 监听 `session/event` 的真人 `user/message`）核对原话必须逐字出现在上次加额之后的用户消息里 —— 证据来自用户、判断来自 agent；通过则本阶段 +4（每阶段一次，与 `ask_user_choice` 通道共用机会，S1 墙钟超时同时重置），回执与工具行（B 档「追加额度」）都带用户原话作为知情权记录；核对失败抛 `CS-AGENT-FIX`（灰行）并提示改走 `ask_user_choice`；旧授权不跨阶段复用。③ 预算拒收回执「合法出路」改为双通道说明。typecheck/build/verify:loader + smoke 5437 项 0 红，待验收）**
> **上一条：2026-12-18（CV-533：技能卡片角标藏掉「未装载」—— 卡片上的角标只有标记 + 三个字、没有解释正文，而「未装载」的真实含义是「模型能看到它，但本项目还没装载，点『使用』即可」，用户在卡片上只能读成「技能没生效」（2026-12-18 真机反馈：「这个标记也先隐藏吧，这里面容易让用户不好理解」）。改法：**卡片（compact）不渲染这一态**，其余四态一律照旧（有冲突必须留着 —— 否则用户不知道自己被顶掉；扫描中必须留着 —— 否则导入后的短暂窗口像什么都没发生；未进列表是真失败；已生效是好消息）；**详情卡不藏**（那里有解释正文，是回答「我传了为什么没用」的地方）。顺带把判定收口成唯一实现 `classifyStatus`，标签/样式/可见性三处同源，并用 `Record<SkillStatusKind,…>` 映射（新增形态编译不过，不会被 default 兜成另一种文案）。typecheck/build/verify:loader + smoke 5429 项 0 红，待验收）**
> **上一条：2026-12-18（CV-532：用户导入技能的两处宿主侧断链 —— ①「使用」按钮插不进聊天框：`insertSkillChip` 按注册名去**内置目录**反查，用户技能不在其中 → 真 chip 必 miss，降级路径又要求宿主输入框可编辑（对话在跑时 inert）→ 观感「点了没反应」；改为**直接传技能条目**。②「未进入模型列表」红角标是**误报**：用户技能的扫描者挂在会话 preset 的 scope 层，而上游 `snapshot({cwd})` 不带 scope 时只读全局层 → 磁盘上有、快照里查无此名；改为**借 preset scope** 读快照（借不到就退回旧行为）。**首版落码真机即 500（用户技能整片消失）**：Cordis 读未 inject 的服务属性是**抛错**而不是返回 undefined ⇒ 改用上游钦定的可选服务读法 `ctx.get('agentPresets')` 取注册表，并补「真 Cordis 上下文」守卫（preset-scope 12 条 + 端到端可见性 2 条）。真机已证 agent 侧一直可用该技能；typecheck/build/verify:loader + smoke 5425 项 0 红，待验收）**
> **上一条：2026-12-18（CV-531：修复点击「我的技能」后左侧全部/分类页签消失 —— 全部与分类页签改为常驻导航，切到我的技能/已装载仍保留；点击任一页签回到发现视图并切换筛选（单一选中态）；搜索框与「仅显示未装载」在我的技能视图同步保留；typecheck/build/verify:loader + smoke 5407 项 0 红，待验收）**
> **上一条：2026-12-16（CV-529：web-native 标准链路整理并同步 skill —— 逐镜 `web_render_shot`（必做：出该镜 mp4 + 落画布节点绑分镜卡进托盘 + 版本链 + 封面/评审图）→ 声音定稿 → `web_render_timeline` 一次拼片混音交付（不落逐镜节点、不绑托盘）；BGM 不短于也不长于成片（超长先 `cut_audio` 裁到成片时长）；改动分册：step-cards / toolchain-assemble / tool-contracts / web-native-authoring / quick-reference / toolchain-voice / intent-card / SKILL.md。续修验收复盘 4 个 P1：mux 超长 BGM 自动截断 + 混后复测时长（修复 39s BGM 把 30s 片拖成 39.008s 却报通过）、`subtitle_burn` 裸节点 id 按节点解析、S2 交付物补 `video_generate`、`cd .../skills` 末段守卫放行；smoke 5275/5275。待验收）**
> **上一条：2026-12-16（CV-528：画布失败节点治理 —— 用户拍板「完全不要红框」：① agent 自动生成的占位节点（`pending-*`）失败直接清理（`onToolError` / 超时兜底改 `removePendingByRunId`，事件面记 `suppressed/agent-auto`），不在画布留红框；② 用户自己操作的现有节点（点重试失败）保留红卡提示（`red-shown` 事件改记于此）；③ 下一轮对话开始时清（store 新增 `clearFailedPlaceholders`：只移除残留的 agent 失败占位，用户自己操作的红卡保留不清；并清上一轮失败汇总条）；新增纯函数 `src/node-failure-cleanup.ts`，待验收）**
> **上一条：2026-12-15（CV-527：CV-526 真机验收复盘修复 1–5 —— ① `parseRenderRoute` 剔除否定语境（「不走 web-native / remotion」不再误判成代码路线）；② `confirm_intent_card` 失败回滚（首次确认失败后的重试不重置 S1 墙钟/计数）；③ 交付时长容忍放宽为 max(±2s, 目标 10%)（30s 目标 ±3s，31.9s 成片照常交付）；④ 被参数/路线锁/计费等执行前守卫拒收的调用不扣阶段预算（退款 + 不记失败交付次，拒收封顶不再 4/3）；⑤ 全 backup 故事板阻断落地（至少保留一条主拍）；⑥ 守卫拒收与分镜卡未找到改 `CS-AGENT-FIX`（画布撤占位，不留「生成失败 · 点击重试」红卡）；⑦ 全项目降权 Remotion 路线（默认 web-native / 生成路线），待验收）**
> **上一条：2026-12-15（CV-526：双路线时长策略落码 —— 代码路线 2–20s / 生成路线 5–15s（常规 5–8、密集 8–10、长镜头 10–15 须写 `longShotReason`、>15s 拆 `segments`、<5s 并入同场景镜）；旁白窗口逐镜预检（生成路线超窗 >15% `tts_narration` 合成前整批拒收 0 额度；代码路线告警）；代码路线 TTS 实测 ±15% 且 ≤20s 自动回写镜长与镜页 `data-shot-seconds`；`write_storyboard` 回执新增「⏱ 时长对齐」逐镜表；`clampDuration` 下限 5s / `minUnitSec` 5 / 镜头数提示按 6–8s 估；skill 分册同步，待验收）**
> **上一条：2026-12-15（CV-525：2026-12-15 真机会话复盘修复 1–8 —— 真峰口径统一 −1.5 dBTP / 成片自动落画布 / 预算误扣 / 基准知识口径 / 阈值校准 / 解锁通道+余额回显 / S1 墙钟起点 / outputName 规范化，待验收）**
> **上一条：2026-12-11（CV-517：字幕烧录双语样式统一为短视频风 —— 按用户提供的参考图把项目内置 `subtitle_burn` 与命令行双语模板收敛成同一套：英文小字白在上、中文大字白在下、粗黑描边底部居中；内置按 PlayResY=864 ×0.8 换算，命令行模板按 1080。typecheck/build/verify:loader/test:smoke 4996·4996 全绿，反向变异验红，两路实烧帧视觉一致）**
> **上一条：2026-11-26（CV-472 对话附件发送即落画布 + 图片直达模型，反转 CV-407，待桌面验收）** —— 用户诉求：粘贴到对话框的图片既要自动落到画布、又要让模型直接看到（模型已有视觉），且不改 deepseek-harness。**根因**：REQ-037/CV-407 拍板「发送时不自动落卡」，`divertAttachments` 只把附件暂存进「待落画布」条、正文注入纯文本占位说明，`divertSend` 再把附件列表清成 `[]` —— 模型收到的只有文字，既看不到图也没有节点 id（复盘 §12.3 因此翻全局缓存捞到无关旧图）。**改动（反转该拍板，2026-11-26 用户确认）**：`divertAttachments` 改为 **先 `await landStudioFiles` 落卡**（分类走 `classifyLobbyFiles` 唯一判定源）→ 正文并进 `@ref` 令牌 → 落败件 `stashLobbyFiles` 留「待落画布」条可重试 → `registerLandedUserRefs` 登记 §07（与 landLobbyStash 抽共用）；`divertSend` 附件列表**原样放行**（不再传 `[]`），由宿主原生 `sendSession` 把图片编成 image block 直达模型（`llm-pi-ai` 只要求 durable attachment service 已挂载，CV-431 已具备；纯文本模型降级投影不抛错）。占位说明作废，「待落画布」条文案改「agent 暂时引用不到」，SKILL.md 附件纪律同步反转，lobby-stash 门禁断言按新契约改写。**⚑ 待桌面验收**：项目里贴图发送 → 画布出现参考节点 + 正文带 `@ref`，模型回复能描述图片内容；落盘失败时条目留在条上可重试。
> **上一条：2026-11-25（CV-471 自由画布也渲染段产物「片段」格，与历程视图一致，待桌面验收）** —— 用户对比两图：历程视图每镜有「片段」视频格，自由画布同一镜里没有（只有分镜卡 + 台词）。**根因**：`CanvasSurface` 只在 `waterfallOn` 时渲染 `SegmentCell`，这是 CV-469 定下的边界（自由画布不渲染虚拟格）。**改动（推翻该边界）**：分镜栏泳道重排为 卡 → 场景 → 关键帧 → 视频 → **段产物(新 LANE_SEGMENT)** → 末帧 → **配音(新 LANE_VOICE)**；整理布局为带 `segmentRef` 的分镜卡在 LANE_SEGMENT 预留 480×270 整格（行高与列宽都算它），绑定镜号的配音改到 LANE_VOICE（与预览「视频 → 段 → 末帧 → 配音」同序）；新增纯函数 `computeShotSegmentSlots` 按**当前坐标**现算虚拟格落点（与镜位框同一条「跟着节点当前坐标走」纪律），渲染侧在自由画布画 `SegmentCell`、点格=选中该镜、工具条锚到这一格；镜位框包围盒补进这一格。真实 canvas.json 回放：11 格全部落在「分镜卡 300 → 段 480 → 台词」的同一行，槽右 3500 / 台词左 3580，无重叠。**⚑ 待桌面验收**：自由画布每镜出现「片段」格（可悬停静音播、双击播放带旁白）、点它出三钮、整理布局后与历程视图同形。
> **上一条：2026-11-25（CV-470 自由画布分镜卡尺寸自愈 + 配音归镜 + 空泳道不留列距，待桌面验收）** —— 用户拿真机 canvas.json 追问「还是显示不对，需要重新生成吗」。取证：① 分镜 4~11 是 `960×588` 且带 `mediaWidth: 960 / mediaHeight: 540` —— 旧版本把段视频自然尺寸（+48 chrome）写进了文本卡（代码守卫已加，存量不会自愈）；② 11 条配音 `sourceIds` 全部指向分镜卡，但 `deriveShotSemantics` 的镜号传播不含音频 ⇒ 台词落在音乐列 x=4060，与分镜卡之间空出三条泳道。**改动**：`canvas-view` 新增 `healShotCardGeometry`（判据 = 分镜卡 + 带媒体字段 + 几何恰等于该媒体 `frameSizeOf`，命中恢复 300×200 并摘媒体字段；手动尺寸不误伤），project-store 载入时先自愈再清托盘几何；`deriveShotSemantics` 增第 ④ 趟「音频归镜」（manual 上传不归），瀑布流内重复的 `audioShotOf` 删除（语义唯一实现）；`laneX` 空泳道不再推进列距。用真实 canvas.json 回放验证：11 张卡全部 300×200、11 条台词与分镜卡同行（间距 80，原约 1120）、11 个镜位行全部含台词。**⚑ 待桌面验收**：打开该项目 → 分镜卡恢复常规大小；整理布局 → 每镜「分镜卡 + 台词」同一行、镜位框包住整行、中间无空白带。
> **上一条：2026-11-25（CV-469 一行一镜工具条上片段卡 + 分镜卡进引用表 + 分镜托盘横排，待桌面验收）** —— 用户两项目视问题：① 视图预览里「引用到对话 / 预览 / 下载」挂在左边分镜卡底部，且「引用到对话」点了没反应；② 自由画布的「分镜托盘」竖着堆，与预览视图的一行一镜对不上。**根因**：工具条锚的是「选中的节点」，而片段格是虚拟格（段产物不是节点、不可选中）⇒ 按钮只能落在分镜卡下方；「引用」走 `insertAssetChip(node.id)` 而句柄表只收 image/video/audio，分镜卡是 text 被过滤 ⇒ 静默降级成纯文本注入。**改动**：`SegmentCell` 加 selected/onSelect（点片段格 = 选中该镜）；`NodeActionBar` 新 `anchorBox`（锚到片段格投影盒，按钮落在视频卡上沿）；`CanvasSurface` 由 `waterfallLayout.segmentCells` 反查锚点、片段格选中态跟分镜卡走；`reference-handle` 新 `shot` 类（`shot-NN`、url 恒空）+ hover 卡文字形态；`StudioFrame` 引用成功也出 toast、分镜卡/文本卡点 chip 落详情抽屉；`reference-resolve` 分镜卡被当媒体引用时给「改用 shotRefs / 引用片段」的定向报错；`canvas-view` 整理布局把分镜素材托盘成员在行内横排（关键帧 → 视频 → 末帧 → 台词，帧头 36px 让在行顶上方），托盘框贴合该行。**⚑ 待桌面验收**：点片段卡出三钮 / 引用出真 chip 与 toast / 自由画布整理布局后一镜一行、托盘横排。
> **上一条：2026-11-22（CV-468 DramaServer 生成面业务 API 迁移 B1–B5 落码 9 commits dev 未 push，待真机验收）** —— R11 系列（2026-11-15~17）：段表 `meta.segments`（段窗对齐转场预卷，改一段只脏一段）→ R11-B2 段产物可见（deliver/segments + 卡指针 + 段级抽帧回灌）→ R11-B4 利息批（probe 返帧 / copy 可缺省 / 超时分母 / Q2 回核接线）→ R11-B3/B5 段级血缘（segmentRef + `patch_spec_section` 第 54 号工具 + 密度体检）→ spec 通道竖屏画幅修复（此前静默出横屏）→ R11 表现层三件（DAT6 折线标注 / A6 结论条 / 标题分段着色）→ 竖屏盒高进排版预算 + 出片优先护栏；文档体系整改 M0–M3（三份生成文档 + 行为闸 + carry 文字层）+ 生成器日志改 Buffer.byteLength + 测试输入结论条改 A1 + 二次整改 P0×3/P1×3（schema 漂移闸 / bullets 窄盒裁字 / DAT3 浮卡压柱 / card-rules / spec-fields / 四级降级）。闸绿（双 tsc / build / verify:loader / smoke 0 红）；验收文档 T1~T13 落档（fca1ef11f9）**待用户真机跑**，三层登记（STATUS §4.1 / cv-details / changelog）按用户划界待验收后补。同日：非代码内容审查修复批（A1–A8 / B1–B17 / P1·P5 拍板 / P7·P8，行号漂移与证伪项见 `docs/plans/非代码内容审查-skill与文档-20261116.md` 尾部执行记录）。**⚑ 待桌面/真机验收**：R11 验收文档 T1~T13 + 本修复批涉模板契约的 slots/meta 改动随模板质量批复验。
> **上一条：2026-11-16（CV-467 项目列表六态状态徽标 + hover 详情弹框落码，待桌面验收）** —— 参照 Claude Code Agent View 收敛 6 态（waiting/running/failed/just-done/done/idle），方案 `plans/2026-11-16-项目状态徽标与hover弹框-开发方案.md`，视觉基准 demo 两轮确认。四口拍板：一步到位上 lastRun / 仅 waiting 置顶 / running 只对当前打开项目 / just-done 窗口 5 分钟。契约新 `StudioProject.lastRun`（normalizeLastRun 宽松解析；stopped 收编中止态与零修改 completed）；`registry.setLastRun` 刻意不刷 updatedAt（productive 判据 `updatedAt >= startedAt` 与 CV-264③ 同口径）；Host `session/event` 桥在 turn/start+end 落盘。客户端：新纯函数 `src/project-status.ts` 六态推导唯一实现（假 running 30min 判旧退 idle）；store `sessionActivity`（ISessions running 同源字段）+ running→idle 翻转静默 refreshProjects（事件驱动不轮询）；桶内排序 waiting 置顶（口径仍一处）；徽标零文字（interval 仅 live 行启动）+ hover/focus 弹框（fixed 单例 portal + anchor 冻结，阶段/模式/目录/更新于/规格五行 + 不确定进度条/问题原文/失败原因/成片就绪行）+ 段头计数闪烁。棘轮 11685/11668 显式登记（收编 CV-464~466 未登记漂移 263）；DD-03 三语义新红当场清。验证链四步全绿 **3705·3705 0 红**。**⚑ 待桌面验收**：跑一轮项目徽标 waiting→running→just-done→done 全链 / 弹框五行与状态专属块 / waiting 行置顶高亮 / 段头计数。
> **上一条：2026-11-16（CV-465/466 历程视图升级 B+C 期：版本堆栈折叠 + 卡面高频操作，REQ-040 全部三期落码，待桌面验收）** —— 承接 CV-464（A 期）。**B 期（CV-465，D2 干净化核心）**：`computeWaterfallLayout` 新 option `foldSuperseded` + 产出 `stacks`（链尾 id → {count, supersededIds 新→旧}）——被取代节点不进布局（无格位）、retired 一并隐藏、链尾解析不出保持可见（兜底不丢节点），stats 只数当前生效版本（推进读数不被历史稀释）；CanvasSurface 历程模式不再预过滤废弃节点（要进布局参与折叠），折叠开关 = `!showDeprecatedNodes`（「显示废弃素材」开关打开 = 平铺回显旧行为，即方案 §4.2 的开关语义降级）；链尾卡新角标 `vN · k 历史`（`csNodeBadgeStack`，与旧 showVersion 的 vN 合并防双牌）+ 新浮层 `VersionStackPopover.tsx`（缩略图 / 版本 / 落盘时间 / 状态 + 「回滚为此版」）——回滚走宿主 `onRestoreVersion` = `toggleRetire` 既有写口（恢复旧版 + 接管者自动作废，同一镜位只有一份有效），**零新增写盘格式**。**C 期（CV-466，D3）**：CanvasNode hover 右上浮出 ✎ 改提示词 / ↻ 重新生成（对齐交互原型 .acts 形态）——改提示词打开与就近工具条/右键菜单**同一个**输入卡（inputCardNodeId 通路），重新生成判据唯一 `isReplayable`（不另写一套）；限定历程模式 + 单选 + 媒体产物 + 非生成中，多选不出（与就近工具条同守卫）。brand `--cs-z-modal` 补定义（幽灵令牌守卫）。验证：typecheck / 双 tsc / verify:loader / smoke **3694·3694 0 红**（waterfall 单测 16/16，fold 全分支）。**⚑ 待桌面验收**：反复重生 3 版画布只见当前版、角标点开三版齐全、回滚后当前版/自由画布两侧一致、卡面改提示词与右键入口同浮层、失败卡重试守卫一致。
> **上一条：2026-11-16（CV-464 历程视图升级 A 期：默认主视图 + 进度状态条，待桌面验收）** —— REQ-040（本日立项，方案 `plans/2026-11-16-历程视图升级-干净画布主视图-开发方案.md`，用户拍板三口决策 D1 默认反转 / D2 版本堆栈 / D3 卡面操作一致）。A 期落地：① **D1 默认反转** —— `VIEW_DEFAULTS.waterfall = true` + `normalizeCanvasView` 缺省开、显式 `false` 保真落盘（自由画布记忆），工具栏按钮改双向切换文案；② **进度状态条** `WaterfallStatusBar.tsx`（画布顶部悬浮，屏幕空间）—— 全局进度 done/total + 活动行（「镜 3 · 仓库特写 等 2 个」）+ 阶段 chips（n/m 三态着色 + 点击 reveal 定位）+ 三开关（文本类 = 补上 waterfallShowText 此前无 UI 入口的缺口 / 辅助卡 = 宿主 showAuxiliary / 跟随新产出 = transition 检测带进视野）；③ **节/托盘状态徽标** —— 布局纯函数产出 `stats`/`runningIds`/`activity`（判据 = 节点瞬态 isLoading/error，零新状态机），节头改 done/total 口径、托盘框边色失败红/生成中亮绿；④ **视口自适应档位** `thumbWidthFromViewport`（240~480 四档，进入定档 resize 不重排）—— 少节点不小、多节点不溢出。工具栏本日先行隐藏技能广场/资产库/辅助卡三入口（TOOLBAR_VISIBILITY）。验证：typecheck / 双 tsc / verify:loader / smoke **3685·3685 0 红** 全绿（守卫三处新红当场清：幽灵令牌 --cs-z-canvas-float 补 brand 定义、csWfPulse 违 DD-03 三语义删除、backdrop-filter 破 C4 配额删除）。**⚑ 待桌面验收**：打开项目直接进历程视图、切自由画布记忆、chips 跳转与三开关生效、窄视口档位缩盒。
> **上一条：2026-11-10（233 条待验收集中清账：五波口径一次走完）** —— 用户按清账台账 §19（plans/2026-11-09-待验收清账台账-多轮.md）拍板全口径执行：🟢7 条记账欠账直接清（CV-050/201/245/277 tracking 已判真机验收通过 + CV-433/435/438 台账第 1 轮【可清】）+ 🔵164 条记账式整批清（B1~B21 共 21 批：在用无反证 / 被已验收条目覆盖 / 守卫常青，含拍板口径 4 条 CV-427/430/441/443；用户按批确认视同批量桌面验收，cv-details 逐节落证据锚点）+ 🧊22 条冻结（**新状态词汇「历史批次·证据缺失」**，§0.1 已增补：一致性 C1~C5 / Look / 风格映射早期 + 上传 skill 线 + CV-173）+ 🔄3 条转「待处理」（CV-071/073 开放缺陷、CV-325 fail-open 横向欠账）+ ⛔ 未领号反证 2 项立 **BUG-058/059**（voiceVolume 对 caption 自播无效 / fontSize 契约外）；未领号 3 项（词级等分/chart 抽稀/ML-14/15）拍板「直接标已验不领号」。**§1：已完成 163→338 / 已修复·待验收 233→33（全为有明确挂靠场次的专项）**；`status-summary.mjs` 重算 + status-shape 闸 6/6 绿。
> **上一条：2026-11-09（CV-451~455 批 2/3 落码 + A2 真机验收通过登记）** —— 会话 19/20 复盘驱动的编排治理批落码并经 A2 真机验收：analyzer 全会话 turn 分解与跨 turn 三判红（CV-451，A2/翻拍判卷实测）、契约生成物「行为语义速查」段（CV-452）、spec 编排闸双闸（CV-453，scaffold 拒收真机实证 + 模型自愈）、桌面通知聚焦豁免与 max-tokens 专属文案（CV-454）、download_video 组件下载四修（CV-455，超时/镜像/代理 curl/序列化）。**A2 确定性内容表跑：70min 交付、像素复核 5/6、msPerFrame 17.5（提速 5.6×）、max-tokens 0**。翻拍半程 7/7 判据全过（34 段拆解表、回核 33/33 偏差 0.17s、video2vl/asr2txt 双 500 下纯像素完成）。动态思考强度策略文档见 plans/2026-11-08。
> **上一条：2026-11-06（CV-448 语音识别 asr2txt：文本 + 词级转写 JSON 落盘，待桌面验收）** —— 后端 0.9.0 新增 `POST /api/v1/generate/asr2txt`（fast-Whisper-large-v3-turbo-ct2），本批作为第 **50** 个工具（49 真实 + 1 占位）接入工具侧（本轮不接 api-playground）：入参单 `filename`（媒体句柄 / `@ref`，按扩展名路由 `video`/`audio` 同传优先 audio，`resolveRefValue` 不传 `expectKind`）；超时复用 image 档 720s、走 `callDramaRaw` 不进生成槽、不新增 CS-* 错误码（沿 analyzeImage 同型自愈换名重试）。输出 = 文本回执 + 新 `src/asr-transcript.ts` 归组落盘**词级转写 JSON**（`transcripts/asr-*.json`，直接喂 `evidence_grid.transcriptPath` 每格叠台词词标签）——有 `txt_segment` 才按重叠最大归词、缺失自造句段**不二次归组**（修掉每词双推 bug，单测钉死）；`txt_word` 缺失只回文本并明说未落盘；能力边界进描述（99 语种 / 中文一般 / **不支持方言** / `duration` 是服务端耗时）。同批清三处存量漂移（tools 分节计数 + §A14 详情节、api.md 清单 50 对齐注册面 + 契约节 + TOC、README 与 STATUS §3.4 计数）。验证：重建 EXIT=0 + 定向 8 文件 56 条全绿；**⚑ 待桌面验收**：真机口播出转写 JSON → `transcriptPath` 出词标签。
> **上一条：2026-11-06（CV-447 画布阶段提速批 A/B + T0/T1 规则与硬闸，待桌面验收）** —— 45s 科普片分析暴露的渲染侧成本与轮次失控一次收口：**P0-A** 渲染在飞时临时放开宿主窗口后台节流（claim 关、结算恢复，`render-host/{window,dispatch,wiring}.ts`）；**P0-B** 执行器回退原因进工单诊断（`fallbackReason` + 超时文案附已渲帧数）；**P0-C** 超时预算 200→240ms/帧并按档位分档（draft 0.7 / standard 1 / high 1.15，真机 45s standard 实测 282.4s ≈209ms/帧，给 15% 裕度）；**P1-A** desktop 组合配置豁免 `render_composition` 反重复提醒；**P1-B** 抽帧改 JPEG q0.85（同 2MiB 图片预算从 3 张提到 12 张，`image_crop` 仍出 PNG）；**P1-C** spotFrames 并入结构帧（0 / 末帧 / 各轨起止 ±2，上限 8）；**P1-D** 交付 lint 优先读 `build/fact-snapshot.json`（口头"已核实"不再报假警报）；**T0** `words` 透传 + 失真数字修订 + 探针裁决序；**T1** 唯一入口硬闸（第 4 次 probe 抛 `CS-USER-ERR` 并给降级出口）+ 渲染轮次埋点。验证：双 tsc + build + verify:loader + smoke 失败 0；硬闸反向变异红。**⚑ 待真机**：high 档系数回填 / `executorFallbackReason` 复核 / P1-E 窗口复用去留。
> **上一条：2026-11-05（CV-446 请求体 413 止血：网关图片预算对齐 4 MiB 实测上限，待桌面验收）** —— DramaServer `/v1/llm` 请求体上限**实测精确 4194304 B（4 MiB）**（413 错误体与真机三连败逐字节一致），harness 默认 20 MiB 图片预算远超它 ⇒ 本地检查通过而网关 413 归类 INVALID_REQUEST 终态、image-offload 不接管、会话永久卡死。`gateway.ts` 补 provider 级 `maxRequestImageBytes = 2 MiB`（留 2 MiB 给文本历史）+ 纳入 `gatewayFingerprint`（常量调整即触发 reconcile 重写，不等重启）+ 回归单测。根因链与 P1（spill-policy 无图片定价）/ P2（服务端上限）分层方案见根 `docs/2026-11-05-请求体413根因分析与修复方案.md`。验证链四步全绿，smoke **2841·2841 0 红**。
> **上一条：2026-11-05（CV-445 rea-video 吸收批 S1–S4，待桌面验收）** —— 切点检测升级（自适应三件套+原生帧率采样，真值片 9/10·FP0 不劣于 rea-video）+ 取证三项 + 生成单元规划（47 号）+ 对比片（48 号）+ capabilities JSON；smoke 2812·2812 0 红。上一条：CV-444 UI 加固批。
> **上一条：2026-11-05（CV-443 读图线补漏收尾，待桌面验收）** —— CV-435/437/442 之后全仓读图口径审计的漏网一次清账：① image_crop「你看不见图」旧假设四处清零（运行时工具描述 `host-tools-artifact.ts` / toolchain image_crop 行 / canvas-studio-tools.md C2 / 测试注释；改「读图给语义、数字给可复算判据」，数值自检纪律保留）；② effect-test-runner 补取证层级（唯一仍以 image2vl 为主判据的 skill：description + 第 6 步先 read_image 看图 + fixtures 三处，image2vl 交集降为趋势指标）；③ hub 分册对齐（look.md 来源③与 §2.2 重排「首选自己看图 / image2vl 保底」+ §7 降级行先试 read_image、consistency / prompt-writing / krea2-edit-writing「禁再验」补 read_image 单次出口且禁复读循环不变、remake-mapping 切点归实测）；④ 四散点 executor 补 §7 指针（paper-collage / co-op / music-video-subtitle / oriental）；⑤ tools 文档 A12 video2vl 补保底三条件 + 端到端配方 read_image 优先；⑥ gateway.ts 覆盖表注释补「换默认模型前确认 input 声明」操作规程。验证：canvas-studio `check` 全绿（双 tsc + 字段表漂移 + build + verify:loader + smoke **2759·2759 0 红**）。
> **上一条：2026-11-05（CV-436~438 六体裁执行计划段 A 三批，待桌面验收）** —— **CV-436** B-0 负例纪律纠偏（「负例必发 / 未执行不得结案」从流程摘除：负例 = 验收阶段可选测试手段；SKILL 第 5 步改「交付前复述未决项」；执行计划 §6 十处污染点清零 + 历史台账只加注记）；**CV-437** B-1 读图线整理（`list_references` 回执逐条带本地图 `assets/<文件名>` 路径（D6）/ `video2vl` 标保底通道三情况 / `image_matting` 数值自检措辞改「先看数值、目视再 read_image」/ toolchain §8 `@ref[id]` 找本地图三步法 / skill-tool-refs 组 8 豁免 read_image（运行时原生工具）；历史台账注记；顺手修复 cv-details 22:57 注记截断行）；**CV-438** B-2 #11 运动口径统一（新 `src/remotion/motion-features.ts` SSOT：`trackMotionFeatures()` 三路输出 animated/windowKinds/intervals，trackIsAnimated / collectAnimationWindows / motion-lint / slideshow-risk 四处全改派生；slideshow-risk 静态文案与渲染报告同源不再自相矛盾；`reveal.out` 进 ML-02 退场豁免（会话 15 恒报 11 条的根因收尾）；漂移靶反向变异实证）。验证：双 tsc --noEmit + `yarn build` + verify:loader 绿；skill 门禁 148·148、remotion/manifest 337·337、motion 相邻 67 全绿；全量 smoke 待用户侧基线（P2）。计划正本 `docs/2026-11-04-科普线后续执行计划.md`，段 A 继续 B-3~B-6。
> **上一条：2026-11-04（四·夜）**（**CV-435 读图能力恢复（待桌面验收）** —— 网关实测 `deepseek-flash` 路由到 `deepseek-v4.1-flash`、带 `image_url` 的请求 200 且能正确描述图像，故「模型无图像能力」是**能力声明缺失**而非模型限制：`src/gateway.ts` 的 `gatewayProfile()` 丢掉 `input` 字段 ⇒ llm-pi-ai 回落 `defaultInput=[text]` ⇒ `tool-fs/read-image.ts` 严格闸拒收；且 `src/index.ts` 每次启动 reconcile 会整体覆盖网关行，本机 patch 会被冲掉。修法：模型行补 `input`（目录 `capabilities.inputs` 优先 + 实测覆盖表兜底）、fingerprint 纳入它；成组反转「无视觉」禁令（toolchain.md / guardrail 测试 / image2vl 描述 / 抽帧文案，旧禁令改反向护栏）；CV-431 的 P8「看图本身」落成 `spotFrames → read_image → 逐条判据` 可执行路径。数值自检 / `inspect_image` 像素真值 / VLM 不可靠纪律一律保留）。**书面验收基线 = `6c131867f5` 工作区**，与 CV-427~434 合并验收；全量冒烟与真机实证时点由用户决定。
> **上一条 2026-11-04（四）**（**CV-427~434 科普线 0.1 验收修复批（待桌面验收）** —— 起点是两轮真机会话的验收分析（0.1 中文版 + 英文重制版），沉淀出「工具缺陷 / 流程纪律 / 成片 manifest」三类问题。**CV-427** animate 窗口静态校验（段整段落在轨外 / opacity 全程 0 ⇒ 整层永久不可见；读数复用渲染层同一纯函数，零漂移）；**CV-428** reveal 退场擦除 `reveal.out` + 进场方向语义告警；**CV-429** 六个体裁壳 description 补「点名下游 executor 时本壳仍须先加载做定向」+ executor 侧回指；**CV-430** 验收结论传递（pitfalls / verification 分册 + 项目级 lessons.md）；**CV-431** 三条流程纪律进 SKILL.md（spot 探针前置 / 画面判据必须看图本身、禁拿 manifest 字段自证 / 交付前复述未决项；负例必发条已于 2026-11-04 纠偏撤销）；**CV-432** `ask_user_choice` 失败兜底（非 abort 不外抛，回默认项）；**CV-433** ML-10 改屏幕时间口径 + ML-04 往复豁免按可见幅度收紧；**CV-434** 字幕卡排版预算按盒子算（多行 subtitle 溢出裁切的通用缺陷）。验证：`yarn check` 全绿（smoke 2720·2720 0 红））
> <details><summary>上一条：2026-11-04（三）～ 2026-10-31（六）—— CV-419~426 六大体裁阶段 2/3/4 落码批 / CV-405~408 参考素材落地批 / CV-397~400 复刻客户端能力批 / CV-396 订阅与积分 / CV-393~395 复刻复盘批 / CV-392 sprite 裁切 / CV-391 viral-remake（点开展开）</summary>
> **上一条 2026-11-04（三）**（**CV-419~426 六大体裁阶段 2/3/4 落码 + 短剧手册批（待桌面验收）** —— **CV-419** 视频 1:1 画幅放行客户端三件套（`VideoAspectRatio` 加 `'1:1'` + is/normalize 归一唯一实现点 + 双工具 schema / NodeInputCard 三档；联调前静默降级警告保留）；**CV-420** `social-ad-format-director` 社媒广告编排壳（前 3 秒钩子纪律四形态 + 卡点/复刻/实拍三链路路由 + 多画幅分发策略）；**CV-421** chart 扩型 pie/donut/gauge（`chart-pie.ts` 纯函数：份额归一 / wedge+donut 路径 / gauge dasharray；pie 族等比 meet 护栏；gauge 中心复用 countUpTextAt；棘轮 manifest.ts +7）；**CV-422** `import_csv` 数据导入工具（`csv-parse.ts` RFC4180-lite + 分隔符嗅探 + limit 1-32 截断；注册面 43→44；TOOL_SOURCES 补 host-tools-data.ts）；**CV-423** `data-viz-format-director` 数据可视化编排壳（数据来源溯源红线 + 图型选型判据五条 + 数字非编造验收第一条）；**CV-424** 短剧 episodic 剧集管理（SeriesStore `series.json` + `series_manage`/`episode_brief` 两工具，注册面 44→46；集=项目 / recap agent 撰写两口径复核点见方案 §四）；**CV-425** `drama-episode-executor` 通用短剧单集执行手册（episodic 流程纪律 brief→创作→登记 + 集结构四段表 + 节拍钩子密度 + 角色预算常驻 ≤4）；**CV-426** `drama-format-director` 短剧编排壳（定向三问 + 三链路路由 + 系列建档与集间定位核心输出 + 逐集验收 4 条）。验证：各批 `yarn check` 全绿）
> **上一条 2026-11-04（二）**（**CV-415~418 六大体裁阶段 1 落码（handoff 门禁 + 品牌三分类 + 两编排壳，待桌面验收）** —— **CV-415** handoff 交回契约最小门禁（`<skill>@<stage>`/`self`；6 个 decision 型非编排 skill 全部声明交回点；`tests/skill-handoff.test.mjs` 两级校验：必填可解析 / 幽灵绑定红，反向变异验红；§4.3 判据 2/4 留后续收紧）；**CV-416** 资产库扩品牌三分类 logo/brand/product（LibCategory 五处同步：contracts 枚举标签收口 / param-guard 描述串 / 客户端色板 / manifest.global 新 `logo` 键 + 字段文档生成物；B-4 新增描述串同源守卫，REQ-032 C1 失败模式上闸；棘轮 manifest.ts +2 显式登记）；**CV-417** `brand-format-director` 品牌宣传编排壳（从 brand-promo-video-generator 拆编排层：素材现实定向三问 + brand-promo 风格链 / code-driven-explainer 动效图形链路由 + 真实性验收四条；风格纪律留 L3）；**CV-418** `product-format-director` 产品讲解编排壳（统一 minimalist-product-ad-generator 广告链与 scaffold_manifest recipe=product-walkthrough 走查链两入口）。两壳 stage:preview + handoff 契约 + catalog 快照同批。验证：每批 `yarn check` 全绿；整片验收 = 路线阶段 1.4 待真机）
> **上一条 2026-11-04**（**CV-409~414 科普讲解能力批落码（能力五连 + L2 编排壳首发 + 收尾批，待桌面验收）** —— **CV-409** `ShapeTrack.pivot` 旋转轴心（缺省盒中心；`pivotOriginStyle` 纯函数 + `Shape.tsx` 接线；棘轮 → `lintZOrder` 拆 `manifest-lint.ts`；解锁指针甩弧/偏心自转/仪表盘）；**CV-410** `explainer-format-director` 科普编排壳（三层 skill 架构 L2 首发：定向三问 → 路由表 → executor 指派 → 验收清单；SKILL.md 4102B + platform.yaml + catalog 快照同批）；**CV-411** chart `variant:'line'` 独立折线 + dataCard `countUp` 数位滚动（`count-up.ts` `countUpTextAt`：45 帧缓出、前后缀/小数位对齐）；**CV-412** `callout` 引线标注轨（anchor+box+text 一条轨、elbow/straight、non-scaling-stroke）+ `reveal` 分区揭示（wipe 四向 / spotlight）——`reveal.ts` + `RevealShell.tsx`；chart 校验外提 `manifest-track-validate.ts`（棘轮合规）；**CV-413** 技能广场「体裁编排」分类 + 编排壳去重瘦身；**CV-414** 收尾批：总纲「用户明确指示压过项目预设/配方缺省」+ 音色澄清/草稿先行/预算前置 + CV-136 1:1 拍板翻转 + 六大体裁路线 SSOT 新建。验证：`yarn build` 绿 + skill 守卫 9 测试 2669·2669 全绿；整片验收（0.1）与编排壳转正（0.3）开放中）
> **上一条 2026-11-03（二）**（**CV-405~408 REQ-037 参考素材落地与展示批落码（待桌面验收）** —— **CV-405** `download_video` 产物自动标参考（`isReference:true` + `referenceRole:'source'`，contracts 联合类型扩展）+ §07 用户参考登记纪律（write_storyboard assets 口径 + 总纲指针 + toolchain.md）；**CV-406** 参考托盘升级**素材托盘四分区**（图片/视频/音频/文本，文本托盘内展开；`list_references` 四类全收带 `kind`），托盘入口重新启用（**反转 2026-10-08 关闭拍板**）；**CV-407** 附件点击再落（**反转 2026-09-05/09-13 自动落卡拍板**）：项目内发附件不再自动落卡——`divertAttachments` 改 `stashLobbyFiles` 暂存 + 占位说明（agent 提醒用户点「落进画布」），StudioFrame「待落画布」条经 `LOBBY_LAND_STASH_EVENT` → `landLobbyStash`（失败件留在条上）；首页首句自动落暂存不变；lobby-stash CV-261 门禁按新契约改写（11·11 绿）；**CV-408** `upload_image` 收 http(s) 外链自动落参考图片节点（`ensureExternalImageNode`，URL+末段双口径去重）+ §07 `canvasNode` 引用失效就地标红（`canvasNodeIds` 选项 + `.pill.stale`）。立项痛点 = 首页发视频链接做参考，画布/故事板无处回看；需求正本 `plans/REQ-037-参考素材落地与展示-需求文档-20261103.md`。验证：typecheck 绿 + 全量 smoke **2642·2642 0 新增红**；棘轮 5 文件/4 函数显式登记（styles 11067 / host-tools 4705 / routes 3654 / StudioFrame 3261 / index 3008））
> **上一条 2026-11-03（一）**（**CV-397~400 REQ-036 复刻客户端能力批落码（四条纯客户端确定性能力，零模型服务费用，待桌面验收）** —— **CV-397** `media_probe`（39 号）：ffmpeg -i 解析（随包无 ffprobe）+ ebur128 响度复用，拆解表真值 + 响度对齐；**CV-398** `evidence_grid`（40 号）：证据网格一次调用出「时间标注网格 + 结构化清单 + 实测切点」——select 保实测帧 PTS（fps 滤镜重写 pts 实测弃用）+ tile/drawtext/drawbox + -vsync 0（image2 CFR 复制首页实测坑），切点复用 teardown-verify 同一函数，transcriptPath 可选（与后台 ASR 互不等待），随包全量 Noto TTF 10MB（drawtext 需实体字体）；**CV-399** `download_video`（41 号）：抖音/B站/YouTube 白名单 → yt-dlp 运行时按需下载（版本钉死 + SHA2-256SUMS 复检，不进安装包）→ 画布素材区落盘；**CV-400** manifest `anchor` 相对锚定：animate/draw/colorShift 可锚 caption 句/词窗口（治换文案时机漂移）——anchor.ts 纯函数 + validateManifest fail-fast 与客户端同一份实现 + Root.tsx 组合期解析（无锚零开销）。skill §0/§1 联动。验证：定向全绿 + smoke 见 changelog；**编号勘误：初占 396~399 撞订阅批，未 push 前重编 397~400，水位 CV-400**）
> **上一条 2026-11-02（一）**（**CV-396 订阅与积分接入（Stripe 全链路 + G1 余额闸 + 整数积分口径，待桌面验收）** —— 后端零改动（Stripe TEST 模式，三接口实测 200）。Host：新 `contracts/billing.ts` + `billing-state.ts`（读永不抛、保留上次快照、403 置 disabled、15s TTL）+ `/canvas-studio/billing` 三分派（快照 / `checkout` / `portal-sessions`，写动作过 `mutationAllowed` 并原样透传上游 status/code/Retry-After）。客户端：`billing-store.ts` 状态机 + pending 轮询（5s×2min，停止 = pending 消失或订阅 key 变化）+ 幂等键按购买意图复用（只在 expired/idem_mismatch 换键）、`BillingPage.tsx` 全屏页、`billing-copy.ts` 文案唯一实现点。**「刷新不全」根因**：只听 `visibilitychange`，跳系统浏览器付款时主窗口从未 hidden ⇒ 回来永不刷新；新 `refresh-signal.ts` 改 `window.focus` + `visibilitychange` 双源 1s 去重，账号/余额/订阅共用。**积分一律整数截断**（用户拍板，同 WorkBuddy）：`formatCredits` 用 `Math.trunc`，显示值永不超过真实值；假余额 `2600` 删除，菜单两行改真数据且可点开订阅页。G1 闸放 `dramaPost`（不放 `requireDramaAuth` —— 上传共用但不扣费），余额未知 fail-open，不足抛 `CS-BILL-001`。验证：typecheck×3 / tsdown / tsc emit / verify:loader 全绿 + 计费 80·80；全量 smoke 跑两次各 1 红且两次不同（单跑全绿）= 沙箱计时 flaky）
> **上一条 2026-11-02（一）**（**CV-393~395 REQ-036 复刻复盘批落码（甜品复刻会话实测教训，待桌面验收）** —— **CV-393** `fx:'outline'` 镂空描边字：TrackFx/TRACK_FX 白名单 + timing outline 分支（textFill 透明 + 奶油白粗描边；currentColor 会随填充一起变透明故给固定色值）+ TextCard 在 color 解析后展开 textFill；**CV-394** 新工具 `image_matting`（第 36 号）：纯色底抠透明底 alpha PNG（内置 ffmpeg colorkey：key=white/black/green/magenta/#RRGGBB，similarity/blend 钳 0–1），新纯函数 `src/image-matting.ts`（normalizeKeyColor/buildMattingArgs + 执行器可注入，无注入面），产物 `<原名>-alpha.png` 落同目录供 image 轨直引 + param-guard 豁免 3 参 + tool-presentation A 档；**CV-395** viral-remake 复盘：拆解表加第 6 列「元素与动效」（什么在动/怎么动/什么曲线/和谁联动）+「每个会动的元素 = 一条独立轨」铁律（禁整帧烤图 fade 轮播）+ 缓动速查 §3.5（缺省 linear 没有生命感）+ 透明素材链路（白底生图 → image_matting → inspect_image 核 colorType=6）。验证：tsc/build 绿 + 定向 21·21（image_matting 真 ffmpeg E2E：lavfi 白底红方块 → colorkey → decodePng 断言 colorType=6 + 角落 alpha=0）+ 全量 smoke **2517·2517** 0 新增红；棘轮显式登记 host-tools 4401→4435 / createStudioTools 2436→2483 / timing 1436→1447）
> **上一条 2026-10-31（六）**（**CV-392 image 轨 sourceRect 精灵图子区域裁切（REQ-036 R-2，待桌面验收）** —— 新 `ImageClipTrack.sourceRect`：百分比 `{x,y,w,h}`（0–100 与 box 同口径，越界硬失败），圈出的子区域按既有 `fit` 语义（cover/contain/kenburns）铺层 =「把圈出的区域当作这张图」；不写 = 整图、老 manifest 逐帧不变。实现：新纯函数模块 `src/remotion/sprite.ts`（validateSpriteRect + spriteRegionStyle：整图按 scale 放大 + 负偏移对准区域 + 层 overflow hidden + `objectFit:'fill'`，**不用 background-position** —— CSR 护栏）；cover/contain 等比需要自然尺寸 ⇒ ImageClip onLoad 测量（Remotion 官方 delayRender 模式、AudioViz 先例；**无 sourceRect 零 delayRender**，坏图退化纯百分比拉伸兜底不卡渲染）。验证：单测 `tests/sprite-rect.test.mjs` 11 条（契约 6 + 几何 5 精确数值）+ 反向变异 2 处验红（cover 换 min / 越界判据删）；全量 smoke **2507·2507** 0 新增红 + build/tsc 绿；**bench 11 号 E2E 5/5** —— 直连产品 sprite.ts 公式（零拷贝防漂移），4 块板 q1~q4 目视全对（cover 裁切方向 + contain 留边），`--repeat=2` 字节数全等 643518。踩坑：canvas 合成素材 fillText/arc 的 GPU 光栅跨加载不确定（首轮 H4 86/90 帧红）⇒ 自造素材只用整数 fillRect（README §五记档）。文档四处同步：manifest-contract / viral-remake 分册+SKILL / bench README）
> **上一条 2026-10-31（六）**（**CV-391 viral-remake 爆款复刻编排 skill 落码（REQ-036 R-1，待桌面验收）** —— 决策型新 skill（stage 'preview'）+ catalog 快照登记：参考视频拆解表 → 内容类型→轨道映射（video/image/caption/textCard/chart/shape/audioViz，转场 11 式就近近似）→ draft 档先行渲染 → 原片五项对照（节奏/转场/字幕/信息卡/整体）→ 批量变量表换装裂变；manifest 契约让位 code-driven-explainer 分册、审批节奏跟总纲。守卫 `tests/viral-remake-skill.test.mjs` 5 条，含转场全表↔EFFECTS 与文字动效↔TEXT_ANIM_PRESETS **双向**一致（文档↔源码）；反向变异（分册删 clock）实证变红还原绿；18 个 skill 门禁测试文件定向 152·152 + 全量 smoke **2496·2496** 0 新增红 + typecheck 绿；SKILL.md 5.9KB（12KB 闸内）。踩坑三条记档：决策型不写知识型让位哨兵（CV-324 红）/ 反向断言 fade 前缀撞 fadeUp（先排除 anim 预设）/ catalog 快照与 platform.yaml 同批同步（深等门）。R-2 sprite 裁切、R-3 素材供给见 REQ-036 方案 `plans/REQ-036-爆款复刻-需求转化计划-20261031.md`）
</details>
> <details><summary>上一条：2026-10-31（六）—— CV-383 渲染窗口一单一个（复用必挂收口）</summary>

（**CV-383 渲染窗口「复用必挂」收口：一扇窗只渲一单（待桌面验收）** —— 会话 `session.v4 8.jsonl` 97 次渲染里 **21 次「已取单但 30.0–31.3s 一帧未出」**，失败率随轨数单调上升（≤6 轨 0/36 → ≥46 轨 13/24），同 manifest 同档 ERR→OK 配对 ≥7 组。新探针 `render-host-stall.probe.mjs`（真隐藏窗口 + 真 bundle + 真 WebCodecs，喂 63 轨 / 5415 帧 / 26 段真视频）实测：**同窗连渲**第 2 单在 10s 处心跳+进度同时全停、139.1s 零帧；**每单换新窗** 3/3 成交（首帧前 10.8s、18.9ms/帧、字节数三次全等）⇒ 否掉「5415 帧超限」「首帧前无心跳死区」两条旧归因，真因＝**窗口复用把渲染页主线程按住**。修法：结算打标 → 下一单派单前回收（**不吃**失败重置的 30s 节流）+ 立刻重建（清暖启防抖），两处调用点（`runRenderJob` 开头 + `armTimeout` 补排队单）+ 在飞守卫；判死「渲染器被卡住」与退窗「窗口已退出」文案分离。验收：探针 `--recycle=1` **3/3 成交**、重建 **204–205ms**；`render-host-deadzone.test.mjs` **12 条全绿** + 反向变异 **13 组**逐条验红；相邻渲染测试 46 条全绿；`routes.ts` 净 0 行））

</details>
> <details><summary>上一条：2026-10-29（四）—— CV-382 资产交付内存基线 + CR 台账对账</summary>

（**CV-382 资产交付内存基线 + CR 台账对账（待桌面验收）** —— **CR-004 收口**：`routes.ts` 资产路由「整读 readFile 再 Buffer 切片」改 stat 探测（根→.trash 兜底）+ createReadStream 流式，no-store/206/416 语义逐字符保留 + res close 时 destroy 读流 + `CANVAS_STUDIO_ASSET_LEGACY_BUFFER=1` 回退开关；实测 60MB×10 Range（含 5 次 50MB 段首块即断）RSS 峰值增量 **125.45MB → 7.83MB**（<20MB ✅）、fd 增量 0；`asset-range.test.mjs` 6 条先锁语义再改造。**CR 台账对账**：§1/§3 双轨矛盾 8 处一次对齐（7 条两表统一 + CR-104 补登 + CR-023 关账）+ 已修项补「方案一句话」；机器闸 `code-review-ledger.test.mjs` 4 条结构断言。反向变异 3 处全红实证；smoke **2429·0**；routes.ts 净 +39 行棘轮显式登记））

</details>
> <details><summary>上一条：2026-10-28（三）—— CV-377~381 音频子系统收口五连</summary>

（**CV-377~381 音频子系统收口五连（待桌面验收）** —— 治 CV-040（多段成片音轨断裂 / Master Audio）：**CV-377** 统一模型 + 止血 + 从零装配——新纯函数层 `audio-timeline.ts`（校验 / 8 枚举派生 / filter_complex 唯一生成点 / 中文摘要），无音轨段 `-an` 改补等长静音轨 + 全分支统一 48k 立体声（16k×48k 混拼实测流级损坏），多镜成片改「视频母版 + AudioTimeline 装配轨 + `-c:v copy` 合流」（D-01）、单镜逐字符不变、角标「已丢弃」错文案钉回行为；**CV-378** 时间轴只读音频轨 + 混音面板（写回节点 `audioTimeline`）+ 导出前预检（D-02 短 BGM 自动补静音并告知）+ 音频抽屉；**CV-379** 总纲第 2d 步声音规划 + audio-first / beat-editing 分册 + `mv-production` skill；**CV-380** 节拍分析 `beat-analyze.ts` + `analyze_beats` / `snap_cuts_to_beats` 工具（回填 06_sound.bgm.bpm/lufs 既有契约；G2 真机 120/90/140 误差 ≤0.6、拍点对齐 100%）；**CV-381** `music_generation` variants 抽卡（D-06 仅显式）。探针三件套 `scripts/probe/{audio-baseline,audio-mix,beat}.probe.mjs`（修复前稳定红 → 修复后全绿，A/V 差 0.037s ≤1 帧）；**反向变异 12 处全部能变红**；test:smoke 2411·0 红；新代码全进新文件，StudioFrame +7 行棘轮显式登记））

</details>
> <details><summary>上一条：2026-10-28（二）</summary>

（**CV-376 `@ref`/`shotRefs` 解析容错（待桌面验收）** —— 转录实测（24 个会话，`"isError":true` 结构化判定）：**18 次 `CS-USER-001` + 2 次「分镜卡未找到」全部是模型三种写法被解析器拒收** —— ① `@ref[<资产文件名>]`（模型从工具返回的 URL 截末段当句柄，而节点 id 是另一个 uuid）；② `@ref[<截断标题…>]`（标题是 `promptSummary` 的前 12 字 + `…`）；③ `shotRefs: ["S1-Sh1"]`（shot.id 写在卡上却没人读）。而客户端 `findAssetByChipText` 早就有等价兜底 ⇒ 症状是「hover 有缩略图、一发出去就报找不到」。修法：`findNodeByRef` 判据从「id/标题全等」扩成**六级阶梯**（id → 标题 → 去省略号 → 资产文件名 stem → 标题分段 → 前缀，较短一方 ≥4 字）；`resolveShotRefs` 从 `host-tools.ts` 搬到 `reference-resolve.ts`（顺带解掉该文件 4401/4401 的行数棘轮）并补 **sbRef 末段 / 标题分段 / `分镜N` 无空格** 三档；`CS-USER-001` 与分镜卡报错都附**最接近的 3 个候选**（相似度用重叠系数，只进文案不参与判定）。`cut_audio` 保留「裸文件名优先当文件」的既定分工（否则 `song.mp3` 会被解析成节点、凭空多出带血缘由），由全量 smoke 抓出并当场修掉。新增 `tests/shot-ref.test.mjs` 6 条（该函数此前**零覆盖**，9 个调用点全靠运气）+ `reference.test.mjs` 4 条；全量 **2348·2348 全绿、smoke 门禁 0 新增红**；反向变异 M1 资产名 → 1 红、M2 sbRef → 1 红、M3 候选提示 → 1 红、M4 分镜候选 → 1 红）
</details>
> **上一条 2026-10-28**（**CV-375 资产名唯一准入点（CR-01/CR-02，待桌面验收）** —— 「合法资产名」此前有 **8 份同款白名单 + 6 处裸 `join`**，其中 `compose.urlToAssetPath` 被成片 / 抽帧 / 素材核对三条链路复用却**完全不校验**：`/canvas-studio/assets/<id>/../../../..` 经 `path.join` 折叠后能读本机任意文件，再被 `upload_image` 上传到 Drama、被 fal 通道 base64 内联进公网请求。修法：新 `src/asset-path.ts` 作唯一源（`isAssetFileName` / `assertAssetFileName` / `resolveAssetPathIn` = ASCII 白名单 + 拒首字符 `.` 与 `..` + `startsWith(base + sep)` 前缀复核），11 个源文件（新增 `asset-path.ts` + 10 处改调）、8 份私有判据删除；`readSourceBytes` 增 `projectId` 钉住跨项目引用（复用走 `lib:` 物化）。**两条踩坑记档**：① 准入点**不能挂 `ProjectRegistry` 方法** —— 测试用只实现 `assetsDir` 的桩 registry，挂上去立刻 20 条红，改纯函数后全绿（`projects.ts` 最终**零改动**）；② 反向变异第一版**无效通过**（相对 `../../` 未穿越出项目根、且只断言 error code），改上溯三级 + 断言消息后才正确变红。新增 `tests/asset-path.test.mjs` 9 条；tsc×2 / tsdown / verify:loader / 文件大小棘轮全绿且**未上调棘轮值**）
> **上一条 2026-10-26**（**CV-373 渲染看门狗活性语义 + 预览闸门三修（待桌面验收）** —— 会话6（10-25）9 渲 7 死的根因群一次收口。① **claim-stall 改按「最后一次活性证据」计死线**（`clientJobOrphanReason` / 看门狗 settle 两处 `Math.max(clientClaimedAt, lastProgressAt)`）：客户端取单后每 5s 打 `progress=0` 报活心跳（`renderClaimedJob` 里 setInterval，finally 清表），warmup（首帧前 ~80s）与预览闸门等人不再被 20s 判死/改派误杀；`reportRenderJobProgress` 加假时钟 `now` 供测试。② **进度单调不回退**（`reportRenderProgress`）：心跳的 0 不能把真实进度打回 0%。③ **预览闸门重入修复**：轮询下一拍重进同一单时**原地等同一个闸门 Promise**（旧实现跳过整个闸门块直接开渲 ⇒「弹窗底下照渲」）；`pendingPreviewGate` 注册表 + 同拍双进保险。④ **僵尸弹窗拆除**：轮询里发现单已不在队列而闸门还挂着 ⇒ `abortRenderPreview()`（render-preview 新导出）按「用户取消」收尾。⑤ **probe 贯通**：`runRenderJob` options / ActiveRenderJob / PendingStudioRenderJob 全链加 `probe`，诊断渲跳过预览闸门（不再弹「帧 3/9」打断用户）。⑥ `errors.md` 分流改写：「已取单但没渲染」不再等于环境问题（先看 last liveness），`msPerFrame > 1000` 禁止 manifest 二分；探针文件约定写 `build/probe/`。新增回归测试 2 条（心跳推迟死线 / 0 心跳不回退进度），全量 2217·2217、smoke 门禁 0 新增红）
> **上一条 2026-10-25 深夜（二）**（**CV-369 素材就绪门禁 + 卡片素材需求 + 片型配方（待桌面验收）** —— 治「每次临时组织素材」。根因不是缺模板：`§07 素材清单` 当时只在完成度里展示，**落地不读、出片不读、seed 不消费**，是个摆设。三层：① `status:"pending"` 升成 **blocker**（`CANVAS_STUDIO_ENFORCE_ASSET_READINESS=0` 可回退），阻断项逐条点名素材与来源；**配出路** `status:"waived"`（只拦不给路 = 功能不可用）；新增 `neededBy`（服务哪些 shot）+ `source`（generated/user/library/stock）。② 卡片册加**素材需求索引**：14 张卡只有 C2/E1 两类需要外部素材。③ 新 `recipe` 参数（`src/remotion/recipes.ts`）：explainer-cards 零素材 / product-walkthrough 需 1 张产品图 / story-arc 需 2 张场景图 —— 一次给段序列 + 时间轴 + 卡片 + 可直接填 §07 的素材清单，并接管 tracks 骨架（Σ 段时长严丝合缝）。新增 12 条测试）
> **上一条 2026-10-25 深夜**（**CV-368 shotcraft 本地化 P0/P1 + 分组坐标（待桌面验收）** —— 会话 #5 里 88 次 python3 手算坐标、24 次读源码的对策。六处一次落：① `inspect_image` 新增 `mode:"sample"` 逐点取色（原来只有区域统计，答不了「这个点什么颜色 / 多亮」，agent 只能手搓 PNG 解码器）；② 新工具 `layout_table`（项目级 `layout.json` 存命名矩形，**工作台不参与渲染** —— `render_composition` 不读它，避免第二事实源）；③ manifest 新增 `groups` / `group`：组内 0–100 相对坐标，宿主侧**预展开**成绝对坐标后再进校验与渲染（渲染器/客户端都看不到组）；④ `references/animation-and-assets.md`（G6）：逐字动画帧语义、`fit` 三档与 kenburns 推幅、素材核对何时硬失败、形状几何；⑤ 落位卡册 `references/shot-cards.md` 14 张可粘片段（守卫逐条过 `validateManifest`，当场抓出 3 处写错）；⑥ `image_generate` 未指定画幅时跟随项目预置画幅；⑦ `scaffold_manifest` 加 `theme`（四套视觉预设，展开成底色 + 强调色 + 动效基线，manifest 不存 themeId）。另：**auto 模式下「绑分镜出图」也纳入故事板闸**（补 CV-367 的已知边界）。新增 31 条测试，全量 smoke 0 红）
> **上一条 2026-10-25 夜**（**CV-367 故事板强约束 L1–L4（待桌面验收）** —— 会话 #5（187.6min / `render_composition` **0 次**）里用户 @36min 质问「故事板完成了吗？就开始设计图片？」，根因是三份判据互相放水：`mode !== 'confirm' → 放行`（auto 全开）、`state` 判据不看 `landed`。四层一次收口：**L3** auto 模式在「收尾信号 `awaitingLanding` + blockers 清零」时自动落地（信号是必需的 —— 写完 §04 那一笔 blockers 就已清零，只看它会在半途落地、把 §03/§05 浇死）；**L1** 新 `storyboard-gate.ts` 单一放行点，9 个产出工具只判 `landed`、与 mode/state 解耦，`approval-gate` 的产线分支删除，新增 **CS-STORY-001**；**L2** landed 在而 state 停在 storyboarding 时补推 executing（只修显示、不放行）；**L4** 新工具 `adopt_canvas_as_storyboard` 从画布分镜卡反推 §04 骨架（「不豁免存量」的唯一出路）。回滚开关：`CANVAS_STUDIO_AUTO_LAND_STORYBOARD=0` / `CANVAS_STUDIO_ENFORCE_STORYBOARD_LANDED=0`。新增 21 条测试，全量 smoke 0 红。已知边界：auto 模式下**绑镜出图**仍不受拦（`approval-gate` 的 shotBound 分支受 mode 影响），下一批由 gate 接管）
> **上一条 2026-10-25**（**CV-366 REQ-035 G1–G4 skill/工具可理解性审计收口（待桌面验收）** —— 「agent 读不懂工具与文档」的代价已可量化：每步 reasoning 2.7–4 万字符、24 次源码探索、5 次压缩。五处一次修完：G1 `scaffold_manifest` 未进 skill 流程；G1b 解释器 skill 未指工具总表；G2 `render_composition` 的 id 未标必填；**G3 描述瘦身 6,628 → 1,167 字符（-82%）**——原描述把 manifest 契约又抄一遍（easing 13 档 / orbit / shape 全表 / transition / audioViz / look），与 `manifest-contract.md` 33KB 成两套事实必漂移，现只留何时用 / 两条入参通道 / 5 条硬边界 / 质量档 / probe / 返回构成 / 体检提示，全部工具描述+schema **41,642 → 36,181 字符**；G4 新增 `references/errors.md`（10 个错误码 × 何时出现/改什么/别做什么 + 3 条通用原则）。瘦身被 `remotion-shape-box` 拦下一次，据此确认 **7 条事实必须钉在「永远在场」层**（manifestPath / 尾部完整性校验 / 时长判据原文 / 隐藏渲染窗口 / 关掉 App 会中断 / x/y 是形状中心 / 铺满写法）。skill 系列 158 条全绿，smoke 0 红）
> **上一条 2026-10-24**（**CV-365 16 条引擎契约入库 + skill 纪律补强（待桌面验收）** —— 同一复盘的另一半：agent 为搞清「圆点占多宽 / 字号会不会自动放大 / glow 能不能换色」读了 27 次组件源码、烧 1.5h，还因此触发 5 次压缩。修法：`code-driven-explainer/references/manifest-contract.md` 新增「实现细节」**16 条**（circle 直径只看 `box.w`、line 的 `box.x` 是左缘、bullets 圆点常显占 18+24px、自动排版只缩不放、`fx:glow` 固定冷蓝、`temperature>0` 走 -12deg 而冷调必须给负值、path 非等比、`durationInFrames===max(end)`、`exit ≤ 轨道时长`、`render_composition` 别传 `projectId`…）；新增 `tests/manifest-contract-doc.test.mjs` **把文档断言回对源码**（10 条短语↔正则，源码改了文档没跟即红）+ 章节完整性 + 旧口径残留检查。SKILL.md 补三条纪律：**有下一步就别停轮**（事故里阶段成功后白等 36 分钟）、**先看工单再看内容**（`工单：…` 显示未认领/无首帧 或最小探针 >1s/帧 ⇒ 判环境、停止缩 manifest）、`CS-RENDER-TIMEOUT` 按诊断三分类处置。SKILL.md 10.1KB（≤12KB 闸内）；全量 smoke **2143·2143 全绿**）
> **上一条 2026-10-24**（**CV-364 编排体检去重/呼吸豁免 + inspect_image 能力对齐 + 资产生命线（待桌面验收）** —— 三处「工具说了做不到的事」：① ML-04 按**分段**逐条 push ⇒ 同轨 3 段长呼吸刷出 14 条，把真告警挤出上限；改为 `(code,at)` 去重 + **往复呼吸豁免**（首尾状态相同即判循环脉动）。② `inspect_image` 描述写「唯一像素真值来源、不要再手写脚本」，实测深色屏压深色背景时 bbox 退化成整图（threshold 收到 8 仍占 97.3% 宽）⇒ agent 自写 9 个解码脚本；改为新增 `mode:"grid"`（32×18 亮度表 + 最暗/最亮块坐标）、`bbox-*` 加 `region` 限定扫描区、覆盖率分母改扫描区且 >90% 显式告警「结果不能用来定位」，并如实交代边界。③ `asset-gc` 的「根目录孤儿物理删除」是本次三份中间图消失的真凶（此后连历史工件都无法重放）⇒ 改为**只登记不删**（`orphansRemoved:number` → `orphans:string[]`），素材缺失报错补「同目录相近文件」提示。测试 +7（motion-lint 3 / inspect-image 4）；smoke 2132·2132。详见 [cv-details.md](./cv-details.md)）
> **上一条 2026-10-24**（**CV-363 REQ-035 渲染可靠性 P0：认领/改派/看门狗 + 工单诊断 + 字段语义（待桌面验收）** —— 智能手表成片 39 次 `CS-RENDER-TIMEOUT` / 0 成片的根因：**工单基本没走隐藏窗口**（真机日志全天 0 次改派、`RenderHost 已创建` 8 次但销毁时刻总落在「零成功渲染」时段之后 5 分钟）。五个结构性缺陷一次修完：① 派单闸与改派闸共用 `renderHostReady()` ⇒ 闸一关新单推给画布页、同时禁止窗口接管（**新增 `renderHostCanTakeOver()` 解耦**）；② `clientClaimedAt` 一次打点即永久放弃改派（claim ≠ 在渲）⇒ 改三档滞留判据（未认领 15s / 认领后无进度 20s / 开渲后停滞 90s，原因串进日志）；③ client 单无看门狗 ⇒ `armLivenessWatchdog` 两种执行者都装，并以 `maxProgress` 区分「取单没动」与「在渲只是慢」，**有窗口可接管时让位给改派**；④ 冷启预算 3s→8s（3s 是纸面值，首单几乎必判给画布页）；
> ⑤ 工具超时不通知页面、`currentJobId` 非空后轮询永久跳过 ⇒ 工单载荷下发 `deadlineAt`，页面到点自 abort。配套：`RenderJobDiagnostics` 进结果文本（`工单：画布页 · 未认领 · 无首帧 · 用时 90.0s`）、`CS-RENDER-TIMEOUT` 文案**删掉「请确认画布页面已打开且可见」**（与工具描述互斥且被四档窗口实测否证）改带 `{diagnosis}`、报告字段修正（新增 `prepareMs`/`renderMs`，`msPerFrame` 不再掺准备阶段，`encodeMs`→`encodeDoneAtMs`，**删 `warm`**）、`probe:true` 探针不落画布/不抽帧/跳过体检。**注意：本条推翻 [CV-359] 的「claim 过就永不改派」判据**（Phase 0 证明该判据把卡住的单永久锁死）。新增 `tests/render-host-takeover.test.mjs` 10 条；smoke 2119·2119。详见 [cv-details.md](./cv-details.md)）
> **上一条 2026-10-23**（**CV-362 inspect_image 像素级图像检测工具 + 先粗后精纪律（验收中）** —— 复盘 P1-3 修复：环境无 PIL/ImageMagick、agent 手写 8 个 PNG 解码脚本烧 25 分钟。新 `src/inspect-image.ts`（零依赖 PNG 解码：colorType 0/2/3/4/6 × bitDepth 1/2/4/8/16 × 滤波 0-4；JPG/WEBP/隔行显式报错）+ 宿主工具 `inspect_image`（profile / bbox-dark·bright 亮度阈值包围盒 → **画布百分比中心与宽高，与 render_composition 的 box 同口径直接填轨道** / colors 主色 top-N）；工具描述写明「唯一像素真值来源，禁手写解码脚本」。配套：总纲「先粗后精」一行（用户声明「不需要精准」后禁像素量测；总纲 11261B 压在 11KB 硬闸内，等量置换）、平台事实清单 #12/#13（像素真值唯一来源 / 临时脚本写项目 `build/`，/tmp 会被清空）。登记六处：tool-registry 计数 25→26、toolchain 绑定表、canvas-studio-tools §C2、docs/README、STATUS §3.4、tool-presentation 展示表 + param-guard 参数分类（filePath/threshold/topN）。**门禁实证**：首次全量 smoke 抓出 4 红全数修复（裸抛守卫 12 处 → throwError(CS-USER-ERR) / 参数分类 / 分流② 措辞 / 展示表漏登记）；终验 **2111/2111 全绿、基线外新增 0**。另：同批复盘与两份 skill 体系文档（orchestration-upgrade-plan v1.1 + review、quality-system-design-review）一并入库。详见 [cv-details.md](./cv-details.md)）
> **上一条 2026-10-23**（**CV-361 render_composition 传路径通道 + 尾部截断校验（待桌面验收）** —— 同一复盘（[session-postmortem](./session-postmortem-code-driven-explainer-2026-10-23.md)）的两个渲染入参缺陷：① 长片内联 manifest 过大被截断仍发起调用，白烧一次 186s 渲染窗口；② 宿主校验只查超长不查**缩水**（尾部轨道丢失照样放行）。修法：新增 `manifestPath` 参数（绝对路径，与 `manifest` 二选一，8MB 上限）+ `manifestTruncationError()` 纯函数（`meta.durationInFrames` 必须 = 全部轨道最大结束帧，缩水即拒收并给修复指引；**只放宿主工具入口**——`validateManifest` 被客户端校正路径复用，真值校正会合法缩短轨道，不能共享该语义）。同步四处文档（toolchain / canvas-studio-tools §B4 / code-driven-explainer manifest-contract 头部「长片必须走 manifestPath + 组装自洽自查」）。manifest + render-tool-contract 26/26；skill 门禁 24/24；tsdown + tsc×2 全绿。详见 [cv-details.md](./cv-details.md)）
> **上一条 2026-10-23**（**CV-360 压缩摘要请求输出超网关上限致 18 连败（待桌面验收）** —— 真机会话复盘（[session-postmortem](./session-postmortem-code-driven-explainer-2026-10-23.md)）钉死 P0 根因：compaction-basic 零配置挂载，摘要请求默认带 `max_completion_tokens: 65536`（=headroomTokens 默认值），超 DramaServer `/v1/llm` 32k 输出上限 → 每次压缩 `400 invalid_argument`，18 连败后上下文烧穿 215K/262K，会话死于 max-tokens。**实测对照**：65536→400、32768→200、1024→200（逐字节复现会话错误体）。修法两处：① `dsh-plugin-desktop/cordis.patch.yml` 给 compaction-basic 显式 `config.maxTokens: 32768`（根修，无需动 submodule）；② `canvas-studio/src/gateway.ts` 模型行补 `maxTokens: GATEWAY_MAX_OUTPUT_TOKENS(32768)`，压缩压力预留（`reservedCompletionTokens` → `defaultMaxTokens`）真实计入 32k，触发时机修正。老安装升级即生效：启动 `recoverGatewayFromCache` 走 deep-strict 比较不走指纹门，重启后自动重写网关行。gateway 单测更新 + 新增守卫断言（maxTokens 必须 < 65536）；tsdown + tsc×2 全绿。详见 [cv-details.md](./cv-details.md)）
> **上一条 2026-10-23**（**CV-359 渲染工单滞留改派 + 画布页轮询保活（待桌面验收）** —— 修 10-20 起真机 `render_composition` **11 连败**（全部 `CS-RENDER-TIMEOUT`，签名：RenderHost 已创建 → 5min idle 销毁 → 超时）。双根因：① 画布页 `pollRenderJob` 「扑空 ⇒ 停表」，而宿主建单晚于最早几拍（校验/素材探测可达几十秒）⇒ 工单永久无人认领（`onToolFinished` 对 studio 工具不触发，停表线是死代码）；② O-06 执行者 3s warmup 错过即永远钉 client，RenderHost 替补永远接不了盘。修法：客户端 `render-poll-gate.ts` 决策表（在飞期间扑空只 hold，收工由结算回调清账，成功路径新增 `onRenderToolSettled` 钩子）+ 宿主 `claimRenderJobFor` **滞留改派**（client 单 15s 内从未被 claim 且窗口健康 ⇒ 窗口接管 + 补装看门狗；claim 打点保证看过的单永不抢）+ 改派/窗口 unsupported 两条留痕日志。新 `scripts/probe/render-host-e2e.probe.mjs` 三阶段 Electron 探针：窗口冷启实测 124~155ms（« 3s 预算）、真实渲染出片、改派全链路无超时。验证链全绿（2095·2095）；新增 10 条测试。详见 [cv-details.md](./cv-details.md)）
> **上一条 2026-10-23**（**CV-358 余额接真实数据（`/v1/credits/balance`）·左栏卡 + 只读路由 + 生成后刷新（待桌面验收）** —— REQ-030 ③ 时代的 `0 / 1,000` 纯展示占位退场。Host 侧 `account-state` 加余额三态（balance / fetchedAt / error）+ 30s TTL + `refreshCredits(force)` + `creditsView()`，token **从 auth-session 会话缓存现取**（不再抄一份，规避「退避/幂等分支提前 return 漏更新」那类 bug）；`GET /canvas-studio/account/credits`（`?refresh=1` 绕 TTL，未登录/未启用返回 200 降级体，读失败保留旧值不 500）；UI 复用左栏 `.csCredits` 卡（可用 + 冻结行、固定 4 位小数、**不自造总额度分母**）：未登录「登录后查看」可点弹登录、失败标灰留数字、403 转「账号受限」；刷新四触发 = 登录预取 / 卡挂载 / 点击强刷 / **生成彻底结束后强刷 + 6s 复检**（`generate-queue` 槽位释放置陈旧 + client 队列空闲信号）。新增 3 个测试文件块、16 条断言；验证链四步全绿（2085·2085）；反向变异两处（陈旧标记失效 / 失败清空旧值）与升级钮可点各红一条。详见 [cv-details.md](./cv-details.md)）
> **上一条 2026-10-22**（**CV-354~357** —— 模型设置页 0.2.1 断线修复 + 官方区块重设计；DramaServer 管理面 P1+P2+P4 落码，自有大模型打通聊天与设置页，改走 `settings.mutate` 避开死 entry 重放失败。详见 [cv-details.md](./cv-details.md)）
> **更早的变更记录**：2026-10 见 [`changelog.md`](./changelog.md)；2026-09 及更早归档在 [`archive/changelog-2026-09.md`](./archive/changelog-2026-09.md)；本 header 历史全文（2026-09 至 10-11 的逐条速记）见 [`archive/status-header-history.md`](./archive/status-header-history.md)。


---

## 0. 怎么用这份表

### 状态词汇（所有条目统一）

| 状态 | 含义 | 下一步 |
| --- | --- | --- |
| `已完成` | 代码落地 + 用户桌面验收通过 | 无 |
| `已修复·待验收` | 代码已改、测试过，**用户还没在桌面回归** | 重启桌面验证，通过改 `已完成` |
| `进行中` | 正在改 | 继续 |
| `待处理` | 方案已明确，可直接动手 | 排期 |
| `待拍板` | 方向未定，需用户决策 | 找用户确认 |
| `待复现` | 缺复现信息，无法定位 | 等用户提供 |
| `仅设计` | 有完整设计文档，**零代码落地** | 决策要不要做 |
| `已否决` | 明确不做，附原因 | 无 |
| `历史批次·证据缺失` | 早期批次无判卷证据，冻结不假称通过（2026-11-10 集中清账新增） | 恢复验证时按批次补真机证据后转「已完成」 |
| `已分配·未登记` | 编号已在源码注释流通但 STATUS 无对应条目（记账缺口） | 补登条目或回收编号 |

### 编号规则
- **上一条水位**：2026-11-05 —— **CV-446 请求体 413 止血：网关图片预算对齐实测上限（待桌面验收）**：真机会话连续读 15+ 张图后请求体撑爆 DramaServer `/v1/llm` 的 **4 MiB 硬上限**（`content-length ≤ 4194304` 进应用层、`4194305` 即 413；错误体与事故逐字节一致），413 被 `llm-pi-ai/stream.ts:48` 归类 INVALID_REQUEST 终态 ⇒ 重发必败、`compaction-image-offload`（只认 `IMAGE_OFFLOAD_REQUIRED`）不接管 ⇒ 会话永久卡死。**两道本地防线为何全失效**：① spill-policy 因 `llm-pi-ai` 无 `imageRequestPricing` 抛「no image token calculator」被吞，带图工具结果**永不截断**（日志 14:38 起刷屏）；② pi-ai 的 `maxRequestImageBytes` 默认 **20 MiB 仅计图片字节**，与网关「整包 4 MiB」错位，自愈在 413 前没机会触发。**修法（P0，编辑区内）**：`gateway.ts` 新增 `GATEWAY_MAX_REQUEST_IMAGE_BYTES = 2 MiB`（< 4 MiB 且留 ≥2 MiB 文本历史头部）写进 `gatewayProfile()` + 纳入 `gatewayFingerprint`（常量改动能被 reconcile 指纹门发现并热重写，CV-435 教训）；`tests/gateway.test.mjs` 回归断言（字段在场 + `< 4 MiB` + 指纹含字段）。P1（spill-policy 中性估算兜底 / PiAiAdapter 补 `imageRequestPricing`，**上游子模块轨道**）与 P2（服务端放大上限 + 413 带 `limit` 字段）见根仓分析文档。验证：typecheck / build / verify:loader / `test:smoke` **2841·2841 0 红**。**⚑ 待桌面验收**：新会话连续读 15+ 张图不再 413，日志出现 `image/offload` 事件、最老图片转占位文本、会话继续。详见下条。
- **上一条水位**：2026-11-05 —— **CV-445 rea-video 能力吸收批 S1–S4 落码（待桌面验收）**：S1 自适应切点检测（`src/shot-detect.ts`，HSV 直方图+像素差分合成 / 局部自适应阈值 / 变化面积门限 / 黑场淡入淡出；**原生帧率逐帧采样**封顶 30fps——B 站真值片实测 6fps 定档只有 3/10，原生 9/10）+ teardown-verify/evidence-grid 切点口径同源升级（`detector:'legacy'` 可退回）；S2 确定性取证三项（`src/method-evidence.ts`：AIGC 元数据字节扫描 / 帧率指纹 / 冻结帧）；S3 生成单元规划（`src/plan-generation-units.ts` + 第 47 号工具 `plan_generation_units`，DP 求最少单元，只出计划不代执行）；S4 自动对比片（`src/compare-video.ts` + 第 48 号工具 `make_compare`，并排烧标签零模型费用）+ 能力地图 JSON（`capabilities/`）。验证：build EXIT=0 + verify:loader 干净 + 全量 smoke **2812·2812 0 红** + B 站 20s 真值片基准**命中 9/10 / FP 0**（rea-video 同片 9/10 / FP 2，严格不劣；10.40 两边同漏）。顺手清账：本次 5 守卫红（裸抛/字段漂移改名 samples/参数分类 12 项/CV-404 skill 引用/REQ-008 展示表）+ CV-444 存量 3 红（行数/跨度棘轮补登 + `--cs-z-toast` 幽灵令牌补进 brand.ts）。详见下条。
- **上一条水位**：2026-11-05 —— **CV-444 UI 审查清单 14 条加固批落码待桌面验收**（统一确认闸门 / 全局焦点陷阱 / z-index 阶梯令牌 / `DraftField` 失焦提交 / 导入上限唯一实现点 + `tests/ui-hardening.test.mjs` 7 条护栏与反向变异实证；build + verify:loader 全绿，全量 smoke 待用户终端）。本批与六体裁主线解耦，不参与科普首轮会话差分。上一水位：CV-443 读图线补漏收尾 + 段 A 七批全部落码（详见下条）。
- **上一条水位**：2026-11-05 —— **段 A 七批全部落码，段 A 完毕（执行计划 `docs/2026-11-04-科普线后续执行计划.md` §5.1.1）+ CV-443 读图线补漏收尾（B-1 漏项清账 + 分册/散点取证层级对齐）：CV-442 B-6 六体裁工程准备（六壳工程纪律节 + 五 executor 取证层级 + skill-genre-guardrail 护栏）/ CV-441 B-5 机制补完（P-02 字段表漂移检查 + 四字段补登记 / P-03 未知键文案不越界+近似提示 / P-05 ML-04 浮点边界 / P-16 reveal 缺省方向误报）/ CV-440 B-4 数据溯源契约（chart dataSource/baseline + dataCard 收窄口径 + storyboard pending 事实桥，全部观察期 warning）/ CV-439 B-3 体检回执消费端（lint 计数+前5条原文+落盘 build/ 路径，反向变异实证）/ CV-436 B-0 负例纪律纠偏（负例降级为验收可选测试手段，十处污染点清零）/ CV-437 B-1 读图线整理（LLM 主读/VLM 保底 + D6 `list_references` 回执本地图路径）/ CV-438 B-2 #11 运动口径统一（`trackMotionFeatures` SSOT + `reveal.out` 进 ML-02 豁免 + 漂移靶反向变异实证）**。上一水位：CV-435 读图能力恢复 + CV-427~434 科普线 0.1 验收修复批待桌面验收（animate 窗口静态校验 / reveal 退场擦除 / 六体裁壳消解句 / 验收结论传递 / ask_user_choice 兜底 / ML-10·ML-04 / 字幕卡排版预算）。更早：六大体裁阶段 2/3/4 落码批 CV-419~426、阶段 1 CV-415~418 待桌面验收。整片验收开放：1.4 / 2.3 / 3.4（连续两集）/ 阶段 4 视觉目检。
- **上一条水位**：2026-11-02 —— **CV-396 订阅与积分接入（Stripe Checkout/Portal 全链路 + G1 余额闸 + 积分整数口径）落码待桌面验收**（方案 `plans/订阅与积分接入方案-20261102.md`）。
- **主线编号 `CV-xxx`** — 画布侧全部条目（缺陷 + 优化 + 小需求）共用一条序列，**水位以 §4.1 索引表为准**（当前已编到 **CV-560**；CV-460~463 由「视频模板化」批于 2026-11-10/11 领取——`plans/2026-11-10-视频模板化/PROGRESS.md` 实录，未入本表，登记欠账随该批收口补；CV-513~515 由 REQ-042 于 2026-12-10 领取——`plans/REQ-042-提示词重生成链路改造-方案-20261210.md` 实录，未入本表；CV-518~521 由 REQ-043 于 2026-12-11 领取——`plans/REQ-043-视频节点母语编辑面-方案-20261211.md` 实录）。新增号直接 +1，不必 grep 整树。⚠️ `docs/skill-user-upload-design-2026-10-16.md` §4 曾把 CV-327~CV-330 **预留给用户上传 skill 分批**（该文是待拍板草案、未落地）；**该区间已全部被本轮 REQ-034 占用**（B3/B4 → **CV-327**、R1 字体 → **CV-328**、R6 路由 → **CV-329**、R3/R4 物化+硬失败 → **CV-330**），用户上传线重启时**以 §4.1 水位为准另取号**（或回写该草案）。历史号归属（各号的落地内容与日期）见 §4.1 / [`cv-details.md`](./cv-details.md) / [`changelog.md`](./changelog.md)。（注：CV-456/457 曾于 2026-11-09 领号登记，同日 16:28 三笔 Revert 整体撤销、号段作废；CV-458 于 2026-11-10 领号，取号前已核对 git log 防一号两义。）⚠️ `docs/skill-user-upload-design-2026-10-16.md` §4 曾把 CV-327~CV-330 **预留给用户上传 skill 分批**（该文是待拍板草案、未落地）；**该区间已全部被本轮 REQ-034 占用**（B3/B4 → **CV-327**、R1 字体 → **CV-328**、R6 路由 → **CV-329**、R3/R4 物化+硬失败 → **CV-330**），用户上传线重启时**以 §4.1 水位为准另取号**（或回写该草案）。历史号归属（各号的落地内容与日期）见 §4.1 / [`cv-details.md`](./cv-details.md) / [`changelog.md`](./changelog.md)。（注：CV-456/457 曾于 2026-11-09 领号登记，同日 16:28 三笔 Revert 整体撤销、号段作废；CV-458 于 2026-11-10 领号，取号前已核对 git log 防一号两义。）
- **历史编号 `O1-O5` / `F1-F8` / `R1-R4`** — 早期文档遗留，不复用。映射关系见 [§6 历史 ID 映射](#6-历史-id-映射)，避免查旧文档时对不上。
- **条目详情**写在 [cv-details.md](./cv-details.md)（本表 §4.1 的详情层，按 CV 号 grep）、[canvas-ux-backlog.md](./canvas-ux-backlog.md)（CV 条目技术方案）与各分析文档中，**本表只管状态**。

### 0.3 维护纪律（速览表自动生成）

> §1 速览表**禁止手改**，由 `scripts/status-summary.mjs` 读取 §4.1 索引表 + `archive-cv-completed.md` 自动重算并回写（幂等，用 HTML 注释标记包住，可重复跑）。
> - **新增条目**：① §4.1 索引表加一行（`ID | 状态 | P | 标题`，标题 ≤ 40 字符）；② [cv-details.md](./cv-details.md) 加对应 `#### CV-xxx` 小节（详情 / 涉及文件 / 落地·验收）；③ 跑 `node scripts/status-summary.mjs`。
> - **条目结项（已完成·桌面验收通过）**：§4.1 整行移到 `archive-cv-completed.md`（`#### CV-xxx` 形态），详情小节留在 cv-details.md，再跑脚本。
> - **行长纪律**（守卫 `tests/status-shape.test.mjs` 强制）：**单行 ≤ 400 字节** —— 整段正文不要塞进表格单元格，改用独立小节；表格单元格内的 `|` 必须写成 `\|`。
> - 状态文案对齐 §0.1 词汇；纯占位未登记的号标 `已分配·未登记`，脚本会汇总报警，便于发现记账缺口。
>
> **体积纪律（2026-10-13 审计后新立，三条）**：
> - **文件头「上一条 …」只留最近 3 条**。更早的删掉即可（内容已在 [`changelog.md`](./changelog.md) 里）；文件头不许再当第二份变更记录用 —— 本次瘦身前它单独占了 6 万字符。
> - **变更流水不进本文件**：2026-10 起的逐条变更已整体迁到 [`changelog.md`](./changelog.md)（只追加）；更早按月份归档在 `archive/changelog-YYYY-MM.md`。新增变更记到 changelog.md，**不要往 §8 加行**。
> - **单行长度红线 ≤2KB**。表格行内容过长请拆行或下沉到 backlog —— 超长行会让 `Read limit` 失效（`limit=24` 本意读约 1.5KB，撞上 1.6KB/行的表却灌进 40KB）。这是本文件 2026-10 之前最大的 token 黑洞，比总字节数更致命。

---

## 1. 速览（30 秒看全局）

<!-- STATUS_SUMMARY_START -->
| 已完成 | 344 | CV-001~035, CV-037, CV-038, CV-041, CV-044~046, CV-050~052, CV-056~061, CV-063~070, CV-072, CV-074, CV-076~083, CV-086, CV-088, CV-089, CV-091~102, CV-108, CV-109, CV-112, CV-114, CV-115, CV-119, CV-121, CV-124, CV-125, CV-127~130, CV-133, CV-135~144, CV-146~149, CV-153, CV-155, CV-156, CV-160~163, CV-174, CV-176~189, CV-192~206, CV-209~212, CV-214~223, CV-233~247, CV-251~257, CV-259~272, CV-274~288, CV-291~330, CV-334, CV-336, CV-337, CV-340, CV-348~383, CV-385~390, CV-392~395, CV-397~409, CV-411, CV-413, CV-414, CV-417, CV-427~431, CV-433~443, CV-446, CV-449~451, CV-453, CV-473, CV-496, CV-497 |
| 已修复·待验收 | 97 | CV-338, CV-339, CV-341~347, CV-384, CV-391, CV-396, CV-410, CV-412, CV-415, CV-416, CV-418~426, CV-432, CV-444, CV-445, CV-447, CV-448, CV-452, CV-454, CV-455, CV-458, CV-459, CV-464~467, CV-469~472, CV-498~501, CV-503, CV-504, CV-506~511, CV-516~547, CV-549~558 |
| 进行中 | 3 | CV-175, CV-502, CV-505 |
| 已完成·待验收 | 2 | CV-049, CV-062 |
| 待处理 | 18 | CV-039, CV-040, CV-042, CV-043, CV-047, CV-048, CV-053~055, CV-071, CV-073, CV-084, CV-085, CV-087, CV-090, CV-273, CV-474, CV-512 |
| 待拍板 | 7 | CV-036, CV-075, CV-126, CV-131, CV-134, CV-207, CV-208 |
| 历史批次·证据缺失 | 22 | CV-103~107, CV-111, CV-116~118, CV-120, CV-122, CV-151, CV-152, CV-154, CV-157~159, CV-173, CV-331~333, CV-335 |
| 已撤回（误判） | 1 | CV-145 |
| 仅设计（零落地） | 6 大模块 | 见 §5 |
<!-- STATUS_SUMMARY_END -->

> ⚠️ 本速览表由 `scripts/status-summary.mjs` 自动生成（读取 §4.1 索引表 + archive）。新增/修改条目请在 §4.1 加行后运行该脚本，**勿手改本表**；历史遗漏已由 2026-09-21 补登（CV-175 + CV-203~214）修正。

**当前最该动的三件事**（详见 [重做方案](./redo-redesign-plan.md)）：

1. ~~**CV-052**（P0 bug）模式切换会把工作流状态误翻回 `drafting`~~ ✅ 已修复·待验收（2026-09-01）——纯函数化 + 按钮 disabled + 7 用例测试，[详情](./redo-redesign-plan.md#a2-1--修复模式切换误翻状态--cv-052p0必修10-分钟)。
2. ~~**CV-050**（P1 bug）打回后重新提交分镜，旧卡不删只追加~~ ✅ **已修复·待验收（2026-09-17）** —— 按 D4 方案 A 落地：按镜号复用旧卡（id 与位置原地不动、只更新文案），新镜号新建并避让已占格，多余旧镜号卡保留；+8 用例。
3. ~~**CV-051**（P1）关键帧阶段只有「确认」没有「打回」~~ ✅ **已修复·待验收（2026-09-17）** —— 确认条内加意见框 +「打回重出」，状态回 `executing`（否则 `image_generate` 被 `PRODUCING_TOOLS` 闸拦死）后带意见唤醒 AI；+3 用例。
4. 剩余 P1 待处理项：CV-039（H3 三字段声音规范未内化）、CV-040（多段成片音轨断裂）、CV-054（无单版本回退，D5 已拍板方案 A）。（CV-005 血缘边不能删已于 2026-11-24 复核确认为已实现，见 §4）
5. ~~**CV-056**（P1）切模式解除等待后不唤醒 agent~~ ✅ 已修复·待验收（2026-09-01，与 CV-052 同批）。

---

## 2. 缺陷追踪（Bug）

### 2.1 未解决

> **本表只管状态**。问题全文 / 位置 / 修法要点在 [cv-details.md](./cv-details.md) 对应
> `#### CV-xxx` 小节的「**缺陷追踪（§2.1）**」块 —— 按号 grep：
> `grep -n -A8 "#### CV-052" docs/cv-details.md`。
>
> 纪律同 §4.1：单元格内的 `|` 写 `\|`，问题列 ≤ 40 字符，**不要把整段正文塞回单元格**。

| ID | 状态 | P | 问题 |
| --- | --- | --- | --- |
| CV-052 | 已完成·桌面验收通过（2026-11-10 批量清账） | **P0** | 在 keyframe_review 或 executing 状态下再点一次顶部… |
| CV-056 | 已完成·桌面验收通过（2026-11-10 批量清账） | **P1** | 模式切换把 awaiting_approval / keyframe_revi… |
| CV-195 | 已完成·桌面验收通过（2026-11-10 批量清账） | **P2** | 三类离线产物点「重试」无反应 |
| CV-050 | 已完成·桌面验收通过（2026-11-10 批量清账） | **P1** | 打回后 AI 重新提交分镜，buildShotCards 无脑追加整套新卡，旧… |
| CV-051 | 已完成·桌面验收通过（2026-11-10 批量清账） | **P1** | 关键帧阶段只有「确认关键帧」没有「打回」 |
| CV-057 | 已完成·桌面验收通过（2026-11-10 批量清账） | **P1** | 视频播放没有进度条也没有任何控制按钮 |
| CV-060 | 已完成·桌面验收通过（2026-11-10 批量清账） | **P1** | 应用名迁移半途、两处不一致 |
| CV-058 | 已完成·桌面验收通过（2026-11-10 批量清账） | P2 | 上传图片没有任何选项 |
| CV-059 | 已完成·桌面验收通过（2026-11-10 批量清账） | P2 | 工具栏改版 |
| CV-067 | 已完成·桌面验收通过（2026-11-10 批量清账） | **P1** | 竖屏成片（9:16，480×864）在画布上横屏显示被 object-fit:… |
| CV-068 | 已完成·桌面验收通过 | **P1** | 主模型无视觉（CV-435 已更正：实为能力声明缺失，非模型限制） |
| CV-069 | 已完成·桌面验收通过（2026-11-10 批量清账） | P2 | 用户信息区缺失（竞品对标 MiniMax Design，2026-09-02… |
| CV-070 | 已完成·桌面验收通过 | P1 | 技能卡动态预览（竞品 DA-1） |
| CV-071 | 待处理（弹窗未显示 GIF 预览） | P2 | 技能卡悬停浮层 + 查看详情（竞品 DA-2） |
| CV-072 | 已完成·桌面验收通过 | P1 | 技能广场搜索（竞品 DA-3） |
| CV-073 | 待处理（我的 Skill 视图缺陷） | P2 | 「我的 Skill」视角（竞品 DA-4） |
| CV-074 | 已完成·桌面验收通过 | P2 | 官方精选分区（竞品 DA-5） |
| CV-075 | **暂缓** | P3 | 作者署名/下载量（竞品 DA-6） |
| CV-076 | 已完成·桌面验收通过 | P3 | H3 能力角标（竞品 DA-7） |
| CV-077 | 已完成·桌面验收通过（过滤通过；排序仍未做） | P3 | 未激活过滤 + 排序（竞品 DA-8） |
| CV-078 | 已完成·桌面验收通过 | P3 | 创作者社区 CTA 收尾卡（竞品 DA-9） |
| CV-079 | 已完成·桌面验收通过（2026-11-10 批量清账） | P1 | 生成产物自动编组 |
| CV-080 | 已完成·桌面验收通过（2026-11-10 批量清账） | P1 | 生成节点命名精准化 |
| CV-081 | 已完成·桌面验收通过（2026-11-10 批量清账） | P2 | 文本节点选中可滚动 |
| CV-082 | 已完成·桌面验收通过（2026-11-10 批量清账） | P2 | 视频 hover 自动播放 |
| CV-083 | 已完成·桌面验收通过（2026-11-10 批量清账） | P2 | 视频时长角标（竞品 DA-14） |
| CV-084 | 待处理（**单独排期**） | P2 | 制作计划阶段清单（竞品 DA-15） |
| CV-085 | **远期记录** | P3 | 视频 hover 快捷工具条（竞品 DA-16） |
| CV-086 | 已完成·桌面验收通过（2026-11-10 批量清账） | P3 | 项目分组管理（竞品 DA-17） |
| CV-087 | 待处理 | P2 | 项目封面缩略图（竞品 DA-18） |
| CV-088 | 已完成·桌面验收通过（2026-11-10 批量清账） | P3 | Lobby 个性化问候（竞品 DA-19） |
| CV-089 | 已完成·桌面验收通过（2026-10-13） | P1 | 画布选中/拖动视觉修正（用户多轮实测反馈） |
| CV-090 | 待处理 | P2 | 框选（marquee）交互改进 |
| CV-091 | 已完成·桌面验收通过（2026-11-10 批量清账） | P3 | 左侧栏用户自定义分组 + 折叠 |
| CV-046 | 已完成·桌面验收通过（2026-11-10 批量清账） | P1 | 项目注册表落 $DSH_HOME/canvas-studio/（home 级… |
| CV-047 | 待处理 | P2 | 端口被占时从 43120 起向后重试 32 个，静默换端口无任何提示，用户不知… |
| CV-008 | 已完成·桌面验收通过（2026-10-13） | P1 | 多选是半成品 |
| CV-021 | 已完成（2026-11-24 复核代码确认：removeNodes 清悬空血缘，台账漏更） | P2 | 删除被血缘引用的节点无提示，下游 sourceIds 静默悬空 |
| CV-094 | 已完成·桌面验收通过 | **P1** | 创作任务里 skill 调度顺序错乱（会话复盘发现） |
| CV-005 | 已完成（2026-11-24 复核代码确认：R-P0-12 已实现，台账漏更） | P1 | 血缘连线只能加不能删 |
| CV-145 | **已撤回（误判）** | — | 所有「带文件名入参」的后端端点全部 500 → 复验证明全部可用，原判撤回 |
| CV-146 | **已完成·桌面验收通过**（2026-09-11） | **P0** | music_generation / compose_video 的产物被本地… |

### 2.2 已解决（索引）

> 🗄️ **本节已于 2026-09-03 清空并封存**
>
> 原 10 条索引（CV-002 / 003 / 013 / 030 / 031 / 033 / 034 / 037 / 038 / 044）连同全部 35 条
> 「已完成」条目，已移入封存档 **[archive-cv-completed.md](./archive-cv-completed.md)**。
>
> 该存档**只读**：不要在其中改状态、加条目、记新问题，也不要从那里找待办。
> 要追溯「某功能当年为什么这么做 / 实现细节是什么」，按 ID 去存档查。

---

## 3. 需求实现状态（按功能域）

图例：✅ 已完成 · ⚠️ 部分完成 / 有缺口 · ❌ 未做

### 3.1 项目与工作区

| 能力 | 状态 | 说明 |
| --- | --- | --- |
| 项目创建 / 打开 / 删除 / 重命名 | ✅ | 含孤儿 workspace 清理（CV-033/034） |
| 项目目录名可读 | ✅ | 提交 `f56f80673a` |
| 项目「已完成」标记 | ⏸ 待拍板 | CV-036，方案 A（手动标记 + 成片信号辅助）已提出 |
| 注册表跨实例隔离 | ✅ | CV-046 —— 写前重读磁盘 + 内存合并（内存优先）+ 删除墓碑（2026-09-17，待验收） |

### 3.2 画布基础

| 能力 | 状态 | 说明 |
| --- | --- | --- |
| 无限画布 / 缩放 / 平移 / Minimap | ✅ | |
| 节点创建 / 移动 / 删除 / 层级 / 锁定 / 隐藏 | ✅ | |
| 右键菜单（节点 + 空白） | ✅ | CV-037 / CV-016 |
| 方向键微调（1px / Shift 10px） | ✅ | CV-017 |
| 缩放到选中、双击空白适配视野 | ✅ | CV-019 |
| 整理布局（按血缘左源右目标分列） | ✅ | F4 |
| 撤销 / 重做 | ✅ | 入口已按组隐藏（`e53aa0a7f2`），功能保留 |
| 多选拖拽 / 框选 | ✅ | CV-008（2026-10-13 桌面验收通过；CV-090 框选体验改进仍待处理） |
| 血缘连线删除 | ❌ | CV-005，D3 拍板延后 |

### 3.3 节点与内容

| 能力 | 状态 | 说明 |
| --- | --- | --- |
| 6 种节点 kind（image/video/sticky/text/prompt/group） | ✅ | 分镜卡 / 文案 / 创意均为 text + toolName 区分 |
| 文本内联编辑（双击 + 详情面板） | ✅ | CV-001，D1 方案 A |
| 媒体框比例自适应（长边 480） | ✅ | CV-029 |
| 图片大图预览浮层 | ✅ | CV-045 |
| 视频固定尺寸播放浮层 | ✅ | CV-044 |
| 详情面板 + 生成参数结构化展示 | ✅ | CV-012（提示词可复制 / 参考图反查 / 参数行 / 原始 JSON 折叠） |
| 节点详情抽屉（就近工具条 + 底部可拖高抽屉，取代原屏幕右上固定浮层） | ✅ | CV-194（2026-09-17 验收通过：工具条不随缩放 / 抽屉底边贴时间轴且不压对话栏 / 高度可拖且记忆 / 提示词三档 / 8 个不可重放节点不显示重试） |
| 参考角标 + 参考托盘空态引导 | ✅ | CV-011 |
| 图片节点输入卡三形态（编辑 / 四视图 / 交给 agent） | ✅ | CV-549：生成图完整编辑卡（参考图 + 提示词 + 画幅/清晰度 + 积分，去模型/风格/摄像机；已修改提示 / 恢复原设置 / 最终提示词预览）；四视图轻量卡（来源图反查 + 固定价 + 重新生成）；无提示词图片统一 agent 卡（说明 + 快捷意图 + 发到会话输入框）；亮/暗主题 |
| 音频节点输入卡五形态（配乐 / 配音 / 音色设计 / 裁剪 / 交给 agent） | ✅ | CV-550：配乐中文词条转英文 tags（预览=发送）+ 纯器乐排除词 + 显式时长；配音参考音色置顶 + 高级语速/音高；音色设计；跨配乐切换确认清空；裁剪卡本地 ffmpeg 重新裁剪；上传音频 agent 卡四快捷意图 |
| 资产下载（右键 + 详情面板） | ✅ | CV-020 |
| loading 已耗时 + 超 3 分钟打断提示 | ✅ | CV-010 |
| toast 替代 window.alert | ✅ | CV-015 |
| 节点版本历史 / 回退 | ❌ | CV-054（单版本回退）、optimization-plan §3.2（双层版本控制，仅设计） |
| 下游过时标记（上游重做后提示） | ❌ | CV-055 |

### 3.4 生成与工具

| 能力 | 状态 | 说明 |
| --- | --- | --- |
| 69 个 Host 工具（68 真实 + 1 占位） | ✅ | **68 真实工具 + 1 占位**（`subtitle_burn`），含 2026-12-24 站点资源提取 3 件（`site_probe` / `download_site_video` / `video_contact_sheet`）。**逐个清单以 `docs/canvas-studio-tools.md` §A/B/C/C2/E/D 为准**（65 行表格：A 16 / B 5 / C 16 / C2 22 / E 5 / 占位 1），注册面以 `src/host-tools.ts` + `host-tools-audio.ts`（`analyze_beats`/`snap_cuts_to_beats` 经 `defineAudioTools` 工厂展开注册，CV-401 补指针）+ `host-tools-voice.ts`（`list_voice_templates` 经 `defineVoiceTools` 工厂展开注册，2026-12-05）+ `host-tools-artifact.ts` + `host-tools-remake.ts` + `host-tools-data.ts` + `host-tools-series.ts` + `host-tools-budget.ts`（`extend_stage_budget` 经 `defineBudgetTools` 工厂展开注册，CV-534）+ `host-tools-subtitle.ts` + `host-tools-video-cut.ts`（`cut_video`，P5 2026-12-24）的 `defineTool` 为准。**2026-09-11 收敛**：`inpaint` / `style_transfer` / `storyboard_generate` / `storyboard_split` 已从注册表删除（连带端点与分支代码；`deduction` 更早已移除）；REQ-022 另退役 `write_screenplay` / `submit_screenplay_for_approval` / `submit_storyboard_for_approval`（历史画布卡仍带这些 `toolName`）。<br>该数字由 `tests/tool-registry.test.mjs` 钉死（总数 + 名单 + 不重名），增删改名即红；2026-10-12 AR-06 计数勘误见 changelog 2026-10-12 行与 cv-details。**CV-448（2026-11-06）+`asr2txt`，并清 43 → 50 的存量漂移**（`import_csv` 44 / `series_manage`·`episode_brief` 45~46 / `plan_generation_units` 47 / `make_compare` 48 / `confirm_intent_card` 49 / `asr2txt` 50 / `list_templates` 52 / `validate_manifest` 53 / **`patch_spec_section` 54（R11-B3，2026-11-16）** / **`patch_segment_tracks` 55（REQ-041 F6，2026-11-26）**） |；**CV-500/T-25（2026-12-01）57 → 61：web-native 四工具**（`web_write_shot_html` / `web_render_shot` / `web_render_timeline` / `web_preview_open`） |
| 节点重试 / 修改提示词重放 | ✅ | 原地覆盖，保留 id / 位置 / 血缘 |
| 生成落点策略（来源右侧 + 防重叠） | ✅ | CV-024 |
| 血缘自动反查（按 Drama filename） | ✅ | CV-022 |
| 创意节点自动捕获 | ✅ | CV-023（首条真人消息落「创意」节点） |
| 分镜表逐镜拆卡 + 自动连创意 | ✅ | CV-026 / CV-025 |
| 关键帧 / 视频连所属分镜卡（shotRefs） | ✅ | CV-027 + CV-031 兜底 |
| 多模型切换 | ❌ | 后端统一 FL2VA（H3），model / resolution / generateAudio 是占坑参数，显式传参会返回 warnings |
| 声音能力（BGM / 配音 / 字幕烧录） | 🟡 | **2026-10-26 更新**：BGM 生成 ✅（CV-125/146 转正并验收通过）、音画同步链路 ✅（CV-138/140/141/142/143 全部验收通过 —— 真值时长 / 单镜保留原生音轨 / 多镜丢轨 / BGM 守卫 / 音轨构成角标）、**TTS 配音 ✅**（CV-271 占位升真：Drama `txt2speech` / VoxCPM2；含 `speed` / `pitchSemitones` 宿主后处理，多轨旁白 `audio.voiceOver[]` 已落地、2026-10-26 完成能力实测与音色锚规范）；**仍缺**：字幕烧录（`subtitle_burn` 占位降级）、Master Audio 全局对齐（CV-040）、三字段声音规范内化进 `creation-spec.ts`（CV-039 部分落地，六段规划法在） |

### 3.5 工作流与 HITL

| 能力 | 状态 | 说明 |
| --- | --- | --- |
| 分镜审批闸（`awaiting_approval`） | ✅ | 硬闸，拦在触达 Drama 之前 |
| 关键帧确认闸（`keyframe_review`） | ✅ | O4 方案 A + CV-176 扩面：`PRODUCING_TOOLS`（`FORMAL_TOOLS` + `image_generate` / `character_generate`）在三个审阅态一律拦死；`shotBound` 只用于区分 `drafting` 下的「逐镜关键帧」与「Look 样张」 |
| **关键帧打回** | ✅ | **CV-051** —— 意见框 +「打回重出」→ 状态回 `executing` 后带意见唤醒 AI，重出后再弹确认条（2026-09-17，待验收） |
| 审批 / 确认后自动代发「继续」 | ✅ | O1，`client/index.ts` wakeAgent |
| 分镜打回 + 意见输入框 | ✅ | R1，意见随驳回消息转述 Agent |
| **分镜重新提交去重复用** | ✅ | **CV-050** —— 按镜号复用旧卡（id / 位置原地不动、只改文案），新镜号新建避让，多余旧卡保留（2026-09-17，待验收） |
| 模式切换（逐步确认 / 放手跑） | ⚠️→✅ | CV-052 状态误翻（P0）与 CV-056 不唤醒 agent（P1）均已修复（2026-09-01），待桌面验收 |
| 设置页「默认执行模式」生效 | ✅ | R1，`ProjectRegistry` 接收 live provider |
| `ask_user_choice` 选项卡片 | ⚠️ | 可选可答，但无高亮选中态（O2）、自由输入为 opt-in（CV-049） |
| 审批条醒目化（高亮 + 角标） | ❌ | CV-053 |
| 打断生成中节点 | ✅ | |

### 3.6 成片

| 能力 | 状态 | 说明 |
| --- | --- | --- |
| 片段拼接（compose_video） | ✅ | 禁重新生成，只拼已有片段 |
| 成片自动定位 | ✅ | F1 |
| 成片导出 / 下载 | ✅ | CV-020 |
| 时间轴排除片段 | ✅ | CV-006：chip 勾选态（`composeExcluded` 持久化，作废片段禁用联动） |
| BGM 节点选择 | ✅ | CV-006：时间轴 BGM 下拉（`composeBgmNodeId`，失效自动回退；与 agent 同一 `/compose` 通路） |
| 多段音轨统一（Master Audio） | ❌ | CV-040，`compose.ts` 有 amix 半成品 |
| 时间轴语义（只显示媒体 + 总时长） | ✅ | CV-007 最小满足：默认仅媒体（可切全部）+ 真值时长角标 + 预计成片总时长；波形/刻度尺非目标 |
| 成片节点不计入片段与时长 | ✅ | CV-160：成片（`kind=video` + `toolName=compose`）是**产物不是素材**——不计入「视频片段」计数与「预计成片」，也不进 `clipIds`（杜绝递归叠加）；时间轴 chip 标「成片」角标 + 工具栏提示「成片 N 个不计入」 |

### 3.7 品牌与设置

| 能力 | 状态 | 说明 |
| --- | --- | --- |
| 品牌识别度落地 + 主题即时切换 | ✅ | `f56f80673a` / `f16d33d351` |
| 设置页扩展（输出 / 工作流 / 存储） | ✅ | `plan.md §1.7` |
| reserved 字段统一「待接入」角标 | ✅ | 不伪造已生效（**CV-522 起口径改为**：状态由字段元数据驱动；无消费方的字段从界面撤下，字段仍留在 schema） |
| 设置页重排（唯一入口 + 6 分区 + 元数据角标） | ✅ | **CV-522**：画布 = 整个 app ⇒ 设置只有一个入口（左下角齿轮常驻，用户面板里的主题组与「设置」行已删）；7 区 → 6 区；状态角标改由字段元数据驱动；8 个无消费方字段从界面撤下；露出业务面 / 登录 / 网关凭据；新增搜索 / 恢复默认 / 凭据清除 / 错误码深链定位 |

### 3.8 账号与登录

| 能力 | 状态 | 说明 |
| --- | --- | --- |
| 登录闭环（Supabase Google PKCE） | ✅ | CV-313：Host loopback 回调 + 三条 auth 路由，client `auth/` 四时机推 token、`LoginModal` + 三态用户卡 |
| Drama 请求带 Bearer | ✅ | CV-314：4 处 fetch 全注入；消耗型（submit/upload）无 token **fail-fast 零网络**抛 `CS-AUTH-001` |
| 401 自愈链 | ✅ | CV-314：静默续期 + 原样重试一次（60s 窗去重），仍失败才弹登录窗；占位节点移除、**不标红**（可恢复态） |
| 本地直连入口前置闸 | ✅ | CV-315：节点发送/重试、参考槽解析先过 `requireSignIn()`；不满足则不进加载态、不写 `node.error` |
| 聊天前置闸 | ✅ | CV-316：唯一发送实现 `sendChatText`，未登录零发送 + 宿主保草稿 |
| 免登录部署（`supabaseUrl` 为空） | ✅ | 全闸放行（`unconfigured`），回归旧行为；测试/自托管零影响 |
| P3 计费拦截 | ⏳ | 拦截点唯一 `wrapStudioToolDefinition`，待后台给额度接口 |

---

## 4. CV 主线全量表

> **本表只管状态**（唯一加/改入口）。每条的技术细节（详情 / 涉及文件 / 落地验收）在
> [cv-details.md](./cv-details.md) 的对应 `#### CV-xxx` 小节 —— 按号 grep 取用：
> `grep -n "#### CV-311" docs/cv-details.md`。
>
> 纪律：单元格内的 `|` 必须写成 `\|`；标题列 ≤ 40 字符（守卫 `tests/status-shape.test.mjs`）。

| ID | 状态 | P | 标题 |
| --- | --- | --- | --- |
| CV-350 | **已完成** | **P1** | render_composition 抽帧与报告进文本 |
| CV-351 | **已完成** | **P1** | ML-10 动效覆盖口径修正（素材驱动片） |
| CV-352 | **已完成** | **P2** | 形状 box 中心语义统一与契约修正 |
| CV-353 | **已完成** | **P2** | skill 第 8 步补配音决策 |
| CV-354 | **已完成** | **P1** | 模型设置页 0.2.1 断线修复 + 官方区块 |
| CV-355 | **已完成** | **P1** | 管理面协议客户端与设备标识（P1） |
| CV-356 | **已完成** | **P1** | 登录 bootstrap 管理面编排（P2） |
| CV-357 | **已完成** | **P1** | DramaServer 模型网关接入 LLM（P4） |
| CV-358 | **已完成** | **P1** | 余额接真实数据：只读路由与左栏卡 |
| CV-359 | **已完成** | **P1** | 渲染工单滞留改派 + 画布页轮询保活 |
| CV-360 | **已完成** | **P0** | 压缩摘要请求输出超网关上限致 18 连败 |
| CV-361 | **已完成** | **P1** | render_composition 传路径通道 + 尾部截断校验 |
| CV-362 | **已完成** | **P1** | inspect_image 像素级图像检测工具 + 先粗后精纪律 |
| CV-363 | **已完成** | **P0** | REQ-035 渲染可靠性：认领/改派/看门狗 + 工单诊断 + 字段语义 |
| CV-364 | **已完成** | **P1** | 体检去重/呼吸豁免 + inspect_image 能力对齐 + 资产不删孤儿 |
| CV-365 | **已完成** | **P1** | 16 条引擎契约入库（文档↔源码守卫）+ skill 纪律补强 |
| CV-366 | **已完成** | **P1** | REQ-035 G1–G4 skill/工具可理解性审计 |
| CV-367 | **已完成** | **P0** | 故事板强约束 L1–L4（单一放行点 + auto 落地 + 自愈 + 迁移） |
| CV-368 | **已完成** | **P1** | shotcraft 本地化 P0/P1 + 逐点取色 + 分组坐标 |
| CV-369 | **已完成** | **P1** | 素材就绪门禁 + 卡片素材需求 + 片型配方 |
| CV-370 | **已完成** | **P2** | shotcraft 吸收 R3：第二批镜头卡 F1–F10（取证 24/24） |
| CV-371 | **已完成** | **P2** | SFX 品类 12 个 + 授权账本（R4） |
| CV-372 | **已完成** | **P3** | BGM 卡点建议器 beat-suggest.mjs（R5） |
| CV-373 | **已完成** | **P0** | 看门狗活性语义 + 预览闸门三修（会话6 根因群） |
| CV-374 | **已完成** | **P2** | 风格库分册 style-library.md（30 条纯知识风格行） |
| CV-375 | **已完成** | **P0** | 资产名唯一准入点（CR-01/CR-02 收敛 8 份白名单） |
| CV-376 | **已完成** | **P1** | @ref/shotRefs 解析容错（资产名·截断标题·sbRef） |
| CV-377 | **已完成** | **P0** | CV-040 收口：统一模型+止血+从零装配 |
| CV-378 | **已完成** | **P1** | 音频轨+混音面板+导出预检+抽屉 |
| CV-379 | **已完成** | **P1** | 声音规划 2d 步 + 三份 skill 分册 |
| CV-380 | **已完成** | **P1** | 节拍分析+卡点工具（G2 机器验收） |
| CV-381 | **已完成** | **P2** | music_generation variants 抽卡 |
| CV-382 | **已完成** | **P2** | 资产交付流式化（CR-004 收口）+ 台账对账机器闸 |
| CV-383 | **已完成** | **P0** | 渲染窗口一单一个：复用必挂（真机取证 + 探针复现） |
| CV-384 | **已修复·待验收** | **P0** | 画布瓦片内存收口：去常驻合成层 + 手势合帧 + 视口裁剪（拖缩抖动） |
| CV-385 | **已完成** | **P1** | 渲染能力基准 bench：10/10 出片 + S1/S2 + 02S Skia |
| CV-386 | **已完成** | **P1** | CSR 渲染写法护栏（三条硬约束机检） |
| CV-387 | **已完成** | **P1** | 转场收口：clock/flipX 坏点修复 + 三近似 |
| CV-388 | **已完成** | **P1** | chart 数据图表轨 + timeline 数据源 |
| CV-389 | **已完成** | **P1** | caption 词级卡拉OK字幕轨（能量谷对齐） |
| CV-390 | **已完成** | **P2** | audioViz 分频段 bandSplit（六级低通级联） |
| CV-391 | **已修复·待验收** | **P1** | viral-remake 爆款复刻编排 skill（REQ-036 R-1） |
| CV-392 | **已完成** | **P1** | image 轨 sourceRect 精灵图子区域裁切（R-2） |
| CV-393 | **已完成** | **P1** | textCard fx:outline 镂空描边字（复刻复盘批） |
| CV-394 | **已完成** | **P1** | image_matting 纯色底抠透明底工具（复刻复盘批） |
| CV-395 | **已完成** | **P1** | viral-remake 动效拆解复盘（元素列+独立轨铁律） |
| CV-396 | **已修复·待验收** | **P0** | 订阅与积分接入（Stripe 全链路 + 整数积分口径） |
| CV-397 | **已完成** | **P1** | media_probe 媒体探针工具（REQ-036 C3） |
| CV-398 | **已完成** | **P1** | evidence_grid 证据网格工具（REQ-036 C2） |
| CV-399 | **已完成** | **P1** | download_video 视频下载工具（REQ-036 C1） |
| CV-400 | **已完成** | **P1** | manifest 相对锚定 anchor 字段（REQ-036 C4） |
| CV-401 | **已完成·桌面验收通过** | **P0** | TOOL_SOURCES 补 host-tools-audio.ts（审计批） |
| CV-402 | **已完成·桌面验收通过** | **P0** | viral-remake 联动补交付（三工具入册） |
| CV-403 | **已完成·桌面验收通过** | **P0** | 节拍工具入册（mv-production 三分册） |
| CV-404 | **已完成·桌面验收通过** | **P1** | 反向对账门禁：注册面每工具必须在 skills 出现 ≥1 次 |
| CV-405 | **已完成** | **P1** | download_video 标参考 + §07 登记纪律（REQ-037） |
| CV-406 | **已完成** | **P1** | 参考身份泛化 + 素材托盘四分区（REQ-037 R1） |
| CV-407 | **已完成** | **P1** | 附件点击再落·待落画布条（REQ-037 R4） |
| CV-408 | **已完成** | **P1** | 图片链接落节点 + §07 失效标红（REQ-037 R3/R5） |
| CV-409 | **已完成** | **P1** | ShapeTrack.pivot 旋转轴心（指针/仪表盘/偏心自转） |
| CV-410 | **已修复·待验收** | **P1** | explainer-format-director 科普编排壳（L2 薄壳首发） |
| CV-411 | **已完成** | **P1** | chart line 独立折线 + dataCard countUp 数位滚动 |
| CV-412 | **已修复·待验收** | **P1** | callout 引线标注轨 + reveal 分区揭示 + 结构模板 |
| CV-413 | **已完成** | **P1** | 技能广场「体裁编排」分类 + 编排壳去重瘦身 |
| CV-414 | **已完成** | **P1** | 科普复盘收尾批（指示优先/音色澄清/1:1 翻转） |
| CV-415 | **已修复·待验收** | **P1** | handoff 交回契约最小门禁（decision 必填+指向存在） |
| CV-416 | **已修复·待验收** | **P1** | 资产库品牌三分类 + manifest logo 位（路线 1.1） |
| CV-417 | **已完成·桌面验收通过** | **P1** | brand-format-director 品牌宣传编排壳（路线 1.2） |
| CV-418 | **已修复·待验收** | **P1** | product-format-director 产品讲解编排壳（路线 1.3） |
| CV-419 | **已修复·待验收** | **P1** | 视频 1:1 画幅放行客户端三件套（路线 2.1） |
| CV-420 | **已修复·待验收** | **P1** | social-ad-format-director 社媒广告壳（路线 2.2） |
| CV-421 | **已修复·待验收** | **P1** | chart 扩型 pie/donut/gauge 饼图环形进度环（路线 4.1） |
| CV-422 | **已修复·待验收** | **P1** | import_csv 数据导入工具 CSV→chart 数据卡（路线 4.2） |
| CV-423 | **已修复·待验收** | **P1** | data-viz-format-director 数据可视化壳（路线 4.3） |
| CV-424 | **已修复·待验收** | **P1** | 短剧 episodic 剧集管理 series.json+两工具（路线 3.1） |
| CV-425 | **已修复·待验收** | **P1** | drama-episode-executor 短剧单集执行手册（路线 3.2） |
| CV-426 | **已修复·待验收** | **P1** | drama-format-director 短剧编排壳（路线 3.3） |
| CV-427 | **已完成** | **P0** | animate 窗口静态校验：段整段落在轨外/整层永久透明判 error |
| CV-428 | **已完成·桌面验收通过** | **P0** | reveal 退场擦除 `reveal.out` 契约 + 进场方向语义告警 |
| CV-429 | **已完成·桌面验收通过** | **P1** | 六个体裁编排壳 description 补「点名下游仍须先过本壳」消解句 |
| CV-430 | **已完成** | **P0** | 验收结论传递（pitfalls/verification 分册） |
| CV-431 | **已完成·桌面验收通过** | **P1** | 流程纪律进 SKILL.md：画面判据取证/spot 探针前置/未决项复述 |
| CV-432 | **已修复·待验收** | **P0** | ask_user_choice 失败兜底（非 abort 不外抛，回默认项继续） |
| CV-433 | **已完成** | **P2** | ML-10 改屏幕时间口径 + ML-04 往复豁免按可见幅度收紧 |
| CV-434 | **已完成·桌面验收通过** | **P1** | 字幕卡排版预算按盒子算（多行 subtitle 溢出裁切的通用缺陷） |
| CV-435 | **已完成** | **P1** | 读图能力恢复：网关模型行 image 声明 + 视觉禁令反转 |
| CV-436 | **已完成·桌面验收通过** | **P1** | B-0 负例纪律纠偏：负例降级为验收可选测试手段 |
| CV-437 | **已完成·桌面验收通过** | **P1** | B-1 读图线整理：LLM 主读 / VLM 保底全仓对齐 |
| CV-438 | **已完成** | **P1** | B-2 #11 运动口径统一：trackMotionFeatures 单源 |
| CV-439 | **已完成·桌面验收通过** | **P1** | B-3 体检回执消费端：计数+前5条+落盘路径 |
| CV-440 | **已完成·桌面验收通过** | **P1** | B-4 数据溯源契约：dataSource/baseline+pending 桥 |
| CV-441 | **已完成** | **P1** | B-5 机制补完：字段表漂移/未知键文案/ML-04 浮点/reveal 缺省 |
| CV-442 | **已完成·桌面验收通过** | **P1** | B-6 六体裁工程准备：六壳工程纪律节 + 通用护栏 |
| CV-443 | **已完成** | **P1** | 读图线补漏收尾：B-1 漏项 + 分册/散点取证层级对齐 |
| CV-444 | **已修复·待验收** | **P1** | UI 加固批：14 条清单落码（确认闸门/焦点陷阱/层级） |
| CV-445 | **已修复·待验收** | **P1** | rea-video 吸收批：切点检测/取证/单元规划/对比片 |
| CV-446 | **已完成·桌面验收通过** | **P0** | 请求体 413 止血：图片预算 2MiB 对齐 4MiB |
| CV-447 | **已修复·待验收** | **P1** | 画布阶段提速：节流/诊断/JPEG 探针/结构帧 |
| CV-448 | **已修复·待验收** | **P2** | 语音识别 `asr2txt`：文本 + 词级转写 JSON 落盘 |
| CV-449 | **已完成·桌面验收通过** | **P1** | §18 渲染超时判活 + caption 音轨构成 |
| CV-450 | **已完成·桌面验收通过** | **P1** | §18 词级对齐三级来源 + box 内裁切 |
| CV-451 | **已完成·桌面验收通过** | **P1** | analyzer 全会话 turn 分解 + 跨 turn 三判红 |
| CV-452 | **已修复·待验收** | **P1** | 契约生成物「行为语义速查」段 + 缺口前置纪律 |
| CV-453 | **已完成·桌面验收通过** | **P1** | spec 编排闸：intent 前置 + scaffold 前置 |
| CV-454 | **已修复·待验收** | **P1** | 桌面通知聚焦豁免 + max-tokens 专属文案 |
| CV-455 | **已修复·待验收** | **P1** | download_video 组件下载四修 |
| CV-458 | **已修复·待验收** | **P2** | 故事板「参考素材」派生节（REQ-037 延伸） |
| CV-459 | **已修复·待验收** | **P1** | 用户附件确定性登记 §07（落卡同拍写入 + 合并保护） |
| CV-464 | **已修复·待验收** | **P1** | 历程视图升级 A 期：默认主视图 + 进度状态条（REQ-040） |
| CV-465 | **已修复·待验收** | **P1** | 历程视图升级 B 期：版本堆栈折叠 + 角标浮层 + 回滚（REQ-040） |
| CV-466 | **已修复·待验收** | **P2** | 历程视图升级 C 期：卡面高频操作 改提示词/重新生成（REQ-040） |
| CV-467 | **已修复·待验收** | **P1** | 项目列表六态状态徽标 + hover 详情弹框 |
| CV-468 | **已落地·待验收** | **P0** | DramaServer 生成面迁移（业务 API 全异步） |
| CV-469 | **已修复·待验收** | **P1** | 一行一镜工具条上片段卡 + 分镜卡进引用表 + 托盘横排 |
| CV-470 | **已修复·待验收** | **P1** | 分镜卡尺寸自愈 + 配音归镜 + 空泳道不留列距 |
| CV-471 | **已修复·待验收** | **P1** | 自由画布渲染段产物格（与历程视图同形） |
| CV-472 | **已修复·待验收** | **P1** | 对话附件发送即落画布且图片直达模型（反转 CV-407） |
| CV-473 | **已完成·桌面验收通过**（2026-11-27） | **P1** | 配方 seed + list_recipes 判据 + ORB1/DAT7 两卡 |
| CV-474 | 待处理 | P2 | ORB1 素材接图变小贴图（图被压 scale），观感不如纯色圆 |
| CV-492 | **已落地·待验收** | **P1** | 卡片体系批1：L0 元数据 + 三级索引 |
| CV-493 | **已落地·待验收** | **P1** | 卡片体系批2：list_cards 五判据检索 |
| CV-494 | **已落地·待验收** | **P1** | 卡片体系批3a：variant 编译链 + 参数表 |
| CV-495 | **已落地·待验收** | **P1** | dotWave 原语 + FX6 径向波点亮阵 |
| CV-496 | **已完成·桌面验收通过**（2026-11-30） | **P1** | 配方链路修复批（seed 附带/判据4/自愈/口径收口） |
| CV-497 | **已完成·桌面验收通过**（2026-11-30） | **P1** | 雪橇缺口批（渲染原语 6 项，见 cv-details） |
| CV-498 | **已修复·待验收** | **P1** | 演示四卡（DEM1-3 + ANA1）+ demo-explainer 配方 |
| CV-499 | **已修复·待验收** | **P1** | 卡片互斥收口：选卡纪律 + spec lint + usedCards 兜底 |
| CV-500 | **已修复·待验收** | **P1** | HTML 原生渲染路线（web-native 全链 + 收口批 B0–B6） |
| CV-501 | **已修复·待验收** | **P1** | HyperFrames 文本补全 16 份 + TTS 绕过堵漏（真机④） |
| CV-502 | **进行中**（第 1–4 批 + 优化批 A/B/C/D/E/F/G/H 已落地·待真机验收） | **P0** | 日晷会话回灌批：管线回工具 + 判据补盲 + 能力补缺 |
| CV-503 | **已修复·待验收** | **P1** | 真人音色模板发现 + voice-refs 发布化 |
| CV-504 | **已修复·待验收** | **P1** | 真人音色模板扩展印度次大陆 + 中东 / 高加索（CV-503 续） |
| CV-505 | **进行中**（批次 A 代码完成·待真机验收） | **P1** | 节点报红按码给动作 + 撤假红卡 |
| CV-506 | **已修复·待验收** | **P0** | 节拍回写清空落地状态 + 合成画幅双源（P0-1/P0-2） |
| CV-507 | **已修复·待验收** | **P0** | 镜头机械审计 + 质检策略重构：机械核对交给系统，视觉裁决交还用户 |
| CV-508 | **已修复·待验收** | **P1** | 画布节点三档比例归一 + 黑边填充 + 固定尺寸；预览进度 0.01 秒 |
| CV-509 | **已修复·待验收** | **P0** | 机械审计 audit.at 漏声明：视频产物已生成却报回执失败 |
| CV-510 | **已实现·待验收** | **P1** | 故事板落地后局部修订 + 一镜多段拼接（改分镜不再被锁死） |
| CV-511 | **已修复·待验收** | **P1** | 镜位框重叠 + 托盘空位：行高补托盘 chrome + 废弃节点可见性收口 |
| CV-512 | **待处理** | **P2** | 镜位框内 41% 空白：框高被竖版托盘撑开，分镜卡只占一角 |
| CV-516 | **已实现·待验收** | **P1** | 账务页重设计（hero 双栏 + 页签卡片结账条 + 流水分组筛选） |
| CV-517 | **已修复·待验收** | **P2** | 字幕烧录双语样式统一为短视频风（英文小上/中文大下） |
| CV-518 | **已实现·待验收** | **P1** | 视频节点母语意图快照 `params.brief`（数据层 + 指纹） |
| CV-519 | **已实现·待验收** | **P1** | 前缀退场：带 brief 的视频节点不再拼三层前缀 |
| CV-520 | **已实现·待验收** | **P1** | 输入卡三层改版：母语层 + 选项行 + 英文只读层 |
| CV-521 | **已实现·待验收** | **P1** | 重写路由（brief → 六段 → 回写）：过期先重写再发 |
| CV-522 | **已实现·待验收** | **P1** | 设置页重排：唯一入口 + 6 分区 + 元数据角标 |
| CV-523 | **已修复·待验收** | **P0** | 分镜托盘错绑：`Sx-Shy` 镜 id 按尾数字对卡 |
| CV-524 | **已实现·待验收** | **P1** | 阶段预算泛化 5 阶段 + 11 步知识本章卡 |
| CV-525 | **已修复·待验收** | **P1** | 真机会话复盘修复 1–8：真峰/落画布/预算/解锁/计时 |
| CV-526 | **已实现·待验收** | **P1** | 双路线时长：生成 5–15s / 代码 2–20s + TTS 回写 |
| CV-527 | **已修复·待验收** | **P1** | 验收修复 1–5：路线/墙钟/时长/预算/备份拍 + 红卡与路线降权 |
| CV-528 | **已修复·待验收** | **P1** | 失败节点治理：占位失败即清、现有节点留红不清 |
| CV-529 | **已实现·待验收** | **P1** | web-native 标准链路 + 4 项 P1 修复（skill 同步） |
| CV-530 | **已修复·待验收** | **P2** | 技能广场：GIF 技能置顶官方精选、去试跑、隐藏无图 |
| CV-531 | **已修复·待验收** | **P2** | 我的技能页签消失：全部/分类改为常驻导航 |
| CV-533 | **已修复·待验收** | **P2** | 技能卡片角标藏掉「未装载」（详情卡保留） |
| CV-532 | **已修复·待验收** | **P1** | 用户技能：使用插不进 chip + 角标误判未进模型列表（首版 500 已修） |
| CV-534 | **已修复·待验收** | **P1** | 对话流灰行 + `extend_stage_budget` 按原话 +4 |
| CV-535 | **已修复·待验收** | **P1** | 确认落地后自动唤醒 agent 继续推进 + 落地时预热纪律缓存 |
| CV-536 | **已修复·待验收** | **P2** | 历程模式单击图片/视频/音频产物同样弹出输入卡（只读投影不丢开卡） |
| CV-537 | **已修复·待验收** | **P2** | 故事板已落地后隐藏「确认落地」按钮（补 workflow 状态判据） |
| CV-538 | **已实现·待验收** | **P2** | 脚本镜模板移植：kurzgesagt-cosmos |
| CV-539 | **已实现·待验收** | **P1** | 脚本镜模板写入：template 参数 + 白名单 + 统一预检回执 |
| CV-540 | **已实现·待验收** | **P2** | 脚本镜移植器 v2：addons shim + 时长解析 + 目录/选型 CLI |
| CV-541 | **已实现·待验收** | **P2** | 脚本镜模板验证器 + 缩略图门禁 |
| CV-542 | **已实现·待验收** | **P2** | 脚本镜模板 Skill/文档接入：template 写入口径 + 配额纪律 |
| CV-543 | **已实现·待验收** | **P1** | 批 1 脚本镜模板引入 4 个（矢量/纸艺/地图/深空 WebGL） |
| CV-544 | **已实现·待验收** | **P1** | 音乐纯器乐口径对齐官方 YuE2（试听验收 + 有界重试） |
| CV-545 | **已实现·待验收** | **P1** | 纯器乐客户端加强 + 模板入口可见性 |
| CV-546 | **已实现·待验收** | **P1** | 纯器乐后端能力需求（instrumental 开关） |
| CV-547 | **已实现·待验收** | **P1** | 脚本镜模板定位修正：固定场景镜 + 题材匹配元数据 |
| CV-549 | **已实现·待验收** | **P1** | 图片节点编辑卡改版：三形态 + 积分修复 |
| CV-550 | **已实现·待验收** | **P1** | 音频节点编辑卡改版：五形态 + 配乐 tags/时长 + 裁剪通道 |
| CV-551 | **已修复·待验收** | **P1** | `image_crop` 源解析认节点 id + 入参拒收降级灰行 |
| CV-552 | **已实现·待验收** | **P1** | 发送给 agent 只填不发（方案 A）+ 脉冲与文案反馈 |
| CV-553 | **已实现·待验收** | **P1** | 增加参考图列表贴回加号瓦片 + 悬停大图预览 |
| CV-554 | **已实现·待验收** | **P1** | 参考行不再探出卡片右缘 + 卡片族盒模型补齐 |
| CV-555 | **已修复·待验收** | **P1** | 音频卡试听修正 + 裁剪片段试听 + 真波形 |
| CV-556 | **已实现·待验收** | **P1** | 裁剪卡波形起止点拖动 + 输入框/加减号数字联动 |
| CV-557 | **已实现·待验收** | **P1** | 裁剪卡试听播放进度：波形上显示播放头 |
| CV-558 | **已实现·待验收** | **P1** | 网站推广片内置技能：网站 → 推广视频知识叠加包 |
| CV-559 | **已实现·待验收** | **P1** | 历程视图八节分类 + 创意/其他折叠 + 定妆固定格高 |
| CV-560 | **已实现·待验收** | **P1** | 音乐纯器乐接入 instrumental 开关 |

| CV-338 | **已修复·待验收** | **P1** | orbit/draw 语义原语契约与校验 |
| CV-339 | **已修复·待验收** | **P2** | 语义原语组件接线与 skill 同步 |
| CV-340 | **已完成** | **P1** | 长片渲染队列与进度通道（D1） |
| CV-341 | **已修复·待验收** | **P2** | 轨级效果栈 fx（A2） |
| CV-342 | **已修复·待验收** | **P2** | 形状族 arrow/triangle/star/polygon |
| CV-343 | **已修复·待验收** | **P2** | 转场库扩 wipe/clock/flipX（A4） |
| CV-344 | **已修复·待验收** | **P2** | textCard 自适配排版（A5） |
| CV-345 | **已修复·待验收** | **P2** | audioViz 音频可视化轨（B1） |
| CV-346 | **已修复·待验收** | **P3** | 渲染前探真实时长（B2） |
| CV-347 | **已修复·待验收** | **P3** | 渲染失败分类与有界重试（D2） |
| CV-348 | **已完成** | **P1** | compose 旁白音轨判定（D6） |
| CV-349 | **已完成** | **P2** | 覆盖层主题随切换实时刷新 |
| CV-331 | **历史批次·证据缺失** | **P1** | 用户上传 skill 契约改造 |
| CV-332 | **历史批次·证据缺失** | **P1** | 用户上传 skill 落盘与广场 |
| CV-333 | **历史批次·证据缺失** | **P1** | 用户上传 skill 导入链路 |
| CV-334 | **已完成** | **P1** | Remotion 帧级动画能力补齐 |
| CV-335 | **历史批次·证据缺失** | **P1** | 清 CV-331~333 批 6 条全量欠账 |
| CV-336 | **已完成** | **P1** | animateStateAt 多段关键帧插值修复 |
| CV-337 | **已完成** | **P2** | motion 能力主题无关通用化 |
| CV-327 | **已完成** | **P1** | `render_composition` 工具链（REQ-034 B3/B4） |
| CV-328 | **已完成** | **P1** | 随包中文字体（REQ-034 R1） |
| CV-329 | **已完成** | **P2** | 成片合成二择路由（REQ-034 R6） |
| CV-330 | **已完成** | **P1** | 素材物化层 + 缺素材硬失败（REQ-034 R3/R4） |
| CV-317 | **已完成** | **P2** | skill 语义门禁：工具引用对账 + 修 5 处 stale |
| CV-318 | **已完成** | **P3** | 删除死 skill：z-image / qwen-image 两条 |
| CV-319 | **已完成** | **P1** | 能力槽位化：总纲不再点名 skill，改为绑定表 |
| CV-320 | **已完成** | **P2** | 五类 skill 角色声明规范化（分轴可判定） |
| CV-321 | **已完成** | **P1** | 总纲瘦身 21.3→10.2 KB + 上限双指标冻结 |
| CV-322 | **已完成** | **P1** | 渐进披露门禁 + 5 个大 skill 拆 references |
| CV-323 | **已完成** | **P2** | 激活集注入 system prompt（用户勾选对模型可见） |
| CV-324 | **已完成** | **P1** | 元数据单源化：新建 platform.yaml（meta 不动） |
| CV-325 | **已完成**（2026-11-30 复核：fail-open 随 CV-331 消灭） | **P2** | 用户上传契约：仅知识型 + 槽位冲突内置优先 |
| CV-326 | **已完成** | **P2** | 用户 skill 四条安全协议预写死进总纲 |
| CV-316 | **已完成·桌面验收通过（2026-10-15）** | **P1** | 登录 P2.2：聊天也判登录（未登录不发消息） |
| CV-315 | **已完成·桌面验收通过（2026-10-15）** | **P1** | 登录 P2.1：本地直连入口补前置登录闸 |
| CV-314 | **已完成·桌面验收通过（2026-10-15）** | **P1** | 登录 P2：Bearer 注入 + 401 自愈链 |
| CV-313 | **已完成·桌面验收通过（2026-10-15）** | **P1** | 登录 P1：Supabase Google PKCE 登录闭环 |
| CV-312 | **已完成** | **P2** | skill 入库：bible-story-director（圣经故事导演） |
| CV-311 | **已完成** | **P2** | §02「点开看原图」跳出系统浏览器（会报错/无反应）→ 改 app 内缩放浮层… |
| CV-294 | **已完成** | **P1** | 首页对话式创建认领时 .draft- 目录就地改名为项目名 + 宿主 work… |
| CV-292 | **已完成** | **P1** | 启动清扫早于「资产库位置」hydration，自定义根用户从未被清扫 → 首页… |
| CV-291 | **已完成** | **P1** | 首页 draft 落点复用优先 + 启动清扫窗口 7→1 天 |
| CV-275 | **已完成** | **P2** | skill 入库：action-scene-director（动作场面导演） |
| CV-274 | **已完成** | **P2** | skill 入库：cinematic-moves（运镜词汇库） |
| CV-273 | **已拍板（2026-10-07）· 待处理** | **P1** | 参考位 UI 三段式 |
| CV-278 | **已完成** | **P1** | 带字图路由纪律知识层对齐：Qwen 一步直出为首选，自动 image_fix… |
| CV-277 | **已完成** | **P0** | 废弃视频事件修复批（揽月湾真机取证，Bug 表 BUG-011013） |
| CV-276 | **已完成** | **P1** | 结构评审 P0 落地：门禁接入 + 基线红名单机读 + Agent 入口 |
| CV-247 | **已完成** | **P1** | BUG-010 收口：上传回执卡从视频泛化到音频与文字（首屏 / 首条消息前拖… |
| CV-245 | **已完成** | **P1** | BUG-002 收口：agent 侧的音频裁切入口 cut_audio（Hos… |
| CV-240 | **已完成** | **P1** | 质检退出生成过程 + 视频批量编排写入 skill + SKILL.md 上限… |
| CV-239 | **已完成** | **P1** | 取消不是故障：打断类调用的画布占位直接移除（ABORTED_BEFORE_DI… |
| CV-238 | **已完成** | **P1** | 视频链路两项修复（句柄形态前置校验 + 自愈判定结构化）+ 新增链路契约文档… |
| CV-237 | **已完成** | **P1** | Drama 后端 0.5.0 异步视频任务接入（提交 202 + job_id… |
| CV-236 | **已完成** | **P2** | H3 预检 R7「<Picture N> 编号不连续」从 ERROR 降为 W… |
| CV-235 | **已完成** | **P1** | 工具入参「占位值」守卫：模型给引用类入参填占位串，一路走到 SSRF 校验 /… |
| CV-234 | **已完成** | **P1** | 错误可见性「诊断开关」（设置 → 诊断）+ 一处关键认知更正：audience… |
| CV-233 | **已完成** | **P1** | 统一错误处理系统全量落地：错误码化 + 双轴路由 + 五条展示通道 + 开发者… |
| CV-219 | **已完成** | **P1** | health 探针 fail-closed 误判 |
| CV-223 | **已完成** | **P2** | 「整理布局」升级镜位泳道：行 = 镜号，行内从左到右 分镜卡 → 场景图×k… |
| CV-220 | **已完成** | **P1** | 宿主侧从来没有生成队列 —— 后端同步单任务 × 占位截止只剩 60s 余量… |
| CV-218 | **已完成** | **P1** | image2fix 自动兜底的修复 prompt 形态错误 —— 只喂字符清单… |
| CV-217 | **已完成** | **P2** | 画布上反复多出一张正文只有「占位」二字的「文案」卡 —— 模型「先占位、后回填… |
| CV-216 | **已完成** | **P1** | 放手跑下仍弹出点选卡片：卡片的有无由「模型调了什么工具」决定，而不是由「Hos… |
| CV-215 | **已完成** | **P1** | 把「后端同步单任务」纪律真正传达给模型 + 收口 CV-135 遗漏的上传超时 |
| CV-202 | **已完成** | **P2** | image2fix 文字修复端点：探针 + 工具接入 + skill 全套 |
| CV-201 | **已完成** | **P1** | 内置 ffmpeg：装机即全功能（补上 app 唯一的外部二进制缺口） |
| CV-200 | **已完成** | **P2** | 启动脚本两处幂等判据指向幽灵路径 ⇒ 条件恒为真 |
| CV-199 | **已完成** | **P1** | skill 内容源整合为单一事实源：删 skills-local/ + 删 s… |
| CV-198 | **已完成** | **P2** | 节点内容复制到系统剪贴板 |
| CV-197 | **已完成** | **P2** | 节点类型的色彩身份 |
| CV-196 | **已完成** | **P1** | 质检与预检体验优化：视频预检「先修后拦」+ 语义规则降 WARN + qc_s… |
| CV-195 | **已完成** | **P2** | 补齐三条重放链路：music_generation / character_s… |
| CV-193 | **已完成** | **P2** | 生视频编排优化：逐镜关键帧改「按需，默认不出」+ 参考组合「必须 ≥3 张」陷… |
| CV-192 | **已完成** | **P2** | 文生图提示词 skill 切换 Krea2 Turbo：新增 krea2-tu… |
| CV-189 | **已完成** | **P2** | image2image 参考槽位 3→4（后端切 Krea2 Edit 工作流… |
| CV-188 | **已完成** | **P1** | 视频侧「声明的分辨率 ≠ 真实产物」修复：落盘改用 ffmpeg 实测像素（不… |
| CV-187 | **已完成** | **P1** | 分辨率三档分级（480p / 768p / 2k）：删隐式升档 + 图片侧首次… |
| CV-186 | **已完成** | **P1** | 血缘压暗恢复：判据重做（距离三档）+ 生命周期改绑手势 |
| CV-185 | **已完成** | **P1** | 「整理布局」按视口整形（列宽按列自适应 + 行数上限开子列）+ 适配视野的可读… |
| CV-184 | **已完成** | **P1** | 新节点落点收口（单一实现 + 无血缘冲突检测）+ 生成后把新节点带进视野 |
| CV-183 | **已完成** | **P1** | 托盘拖动时里面的图片「消失」（松手又回来） |
| CV-182 | **已完成** | **P2** | 新建项目对话框精修 + 顺带查出的播放弹窗标题栏回归 + 首屏「跟正式画布和谐… |
| CV-181 | **已完成** | **P2** | 视觉升维收口 · E 区三解（删死样式 / 悬空分组回落 / 孤儿会话撤修） |
| CV-180 | **已完成** | **P1** | C3「真波形」其实一直是降级条：Host 侧 PCM 字节上限把可解码时长锁死… |
| CV-173 | **历史批次·证据缺失** | **P2** | 视觉升维 DD-08 左侧栏（「工具面板 → 制作现场」第五批） |
| CV-163 | **已完成** | **P2** | 视觉升维 DD-04a 时间轴 + DD-05 叙事 + DD-06 首屏（「… |
| CV-160 | **已完成** | **P0** | 时间轴把「成片」当成片段：预计时长重复计入 + 成片递归叠加 |
| CV-152 | **历史批次·证据缺失** | **P3** | 风格质检基准（Look Phase 4 / L4，编号沿用 [look-ass… |
| CV-151 | **历史批次·证据缺失** | **P2** | 预设降级收口 + 预设自带 Look tokens（Look Phase 3… |
| CV-159 | **历史批次·证据缺失** | **P1** | 样张重出不取代旧样张 |
| CV-158 | **历史批次·证据缺失** | **P2** | 2b 命名重载消歧 |
| CV-157 | **历史批次·证据缺失** | **P1** | Look 卡资产化（Look Phase 2 / L2） |
| CV-156 | **已完成** | **P1** | H3 IR 模式判定「双轨」冲突 |
| CV-154 | **历史批次·证据缺失** | **P2** | 会话分析脚本值形态族漏报修复 |
| CV-147 | **已完成** | **P1** | 工具集收敛 26→22 + 生视频工具改显式 H3 端点描述 |
| CV-145 | **已撤回（误判）** | — | 带文件名入参的后端端点全部 500 → 复验实测全部可用（11 个端点 200） |
| CV-005 | 已完成（2026-11-24 复核代码确认：R-P0-12 已实现，台账漏更） | P1 | 血缘连线只能加不能删 |
| CV-006 | **已完成** | **P1** | compose 无法排除片段、无 BGM 选择器 |
| CV-007 | **已完成** | **P1** | 时间轴语义混乱（非媒体混排、无总时长） |
| CV-021 | 已完成（2026-11-24 复核：removeNodes 清悬空血缘） | P2 | 删除被引用节点无提示，sourceIds 悬空 |
| CV-036 | **待拍板** | P1 | 项目无「已完成」标记 |
| CV-039 | 待处理（部分） | P1 | skill 的 H3 提示词规范是官方粗糙子集，声音设计能力未启用 |
| CV-040 | 待处理 | P1 | 多段成片音轨断裂 → Master Audio 全局基准装配 |
| CV-042 | 待处理 | P2 | 风格化画面文字能力未规划 |
| CV-043 | 待处理 | P2 | Ref2VA 音频参考与复用未利用（远期，依赖 039/040） |
| CV-046 | 已完成 | P1 | 注册表跨实例互踩（数据完整性） |
| CV-047 | 待处理 | P2 | 端口静默漂移无提示 |
| CV-048 | 待处理 | P2 | 缺「本机已有 DSH」官方指引（文档项） |
| CV-049 | 已完成·待验收 | P1 | ask_user_choice 自由输入是 opt-in，没传就没出口 → 反… |
| CV-050 | 已完成 | **P1** | 分镜重复提交堆积 |
| CV-051 | 已完成 | **P1** | 关键帧阶段无打回 |
| CV-052 | 已完成 | **P0** | 模式切换把状态误翻回 drafting |
| CV-053 | 待处理 | P2 | 审批条不醒目（无高亮 / 角标） |
| CV-054 | 待处理 | P1 | 无单版本回退（节点加 previous 字段存上一版） |
| CV-055 | 待处理 | P2 | 下游无过时标记（沿 sourceIds 反向 BFS 打 staleAt） |
| CV-056 | 已完成 | **P1** | 切模式解除等待后不唤醒 agent |
| CV-057 | 已完成 | **P1** | 视频播放浮层无进度条无控制按钮（只有点击切播放/暂停） |
| CV-058 | 已完成 | P2 | 上传图片无任何选项 |
| CV-059 | 已完成 | P2 | 工具栏改版：删设置按钮（拍板：设置入口 = app 左下角全局入口） |
| CV-060 | 已完成 | **P1** | 应用名迁移半途：标题栏 + productName 仍是「DSH Deskto… |
| CV-062 | 已完成·待验收 | **P1** | ask_user_choice 多选 + 交互改版 |
| CV-064 | **已完成** | **P1** | lobby 三态布局 |
| CV-065 | **已完成** | **P1** | 技能广场 UI |
| CV-066 | **已完成** | **P1** | skill 激活链路 |
| CV-067 | **已完成** | **P1** | 竖屏成片在画布被横屏框裁切 |
| CV-069 | 已完成 | P2 | 左栏底部用户信息区缺失（竞品对标）→ UserCard 组件 + popove… |
| CV-071 | 待处理 | P2 | 技能卡悬停操作浮层 + 查看详情（竞品 DA-2）→ hover「使用 + 查… |
| CV-073 | 待处理 | P2 | 「我的 Skill」视角（竞品 DA-4）→ 侧栏视图 + × 卸载，复用 C… |
| CV-075 | 暂缓 | P3 | 作者署名/下载量（竞品 DA-6）→ 假下载量与「不伪造已生效」冲突，用户拍板… |
| CV-079 | 已完成 | P1 | 生成产物自动编组（竞品 DA-10）→ attachShotGroup 纯函数… |
| CV-080 | 已完成 | P1 | 生成节点命名精准化（竞品 DA-11）→ mediaNodeTitle 纯函数… |
| CV-081 | 已完成 | P2 | 文本节点选中可滚动（竞品 DA-12）→ 选中态 overflow-y:aut… |
| CV-082 | 已完成 | P2 | 视频 hover 自动播放（竞品 DA-13）→ 150ms 延迟 muted… |
| CV-083 | 已完成 | P2 | 视频时长角标（竞品 DA-14）→ loadedmetadata 现算 m:s… |
| CV-084 | 待处理（单独排期） | P2 | 制作计划阶段清单（竞品 DA-15）→ skill 产出 steps + ho… |
| CV-085 | 远期记录 | P3 | 视频 hover 快捷工具条（竞品 DA-16）→ 依赖成片编辑/素材库，待前… |
| CV-086 | 已完成 | P3 | 项目分组管理（竞品 DA-17）→ 用户拍板做，2026-09-03 由 CV… |
| CV-087 | 待处理 | P2 | 项目封面缩略图（竞品 DA-18）→ 落产物增量写注册表 |
| CV-088 | 已完成 | P3 | Lobby 个性化问候（竞品 DA-19）→ LobbyHero 增「你好，{… |
| CV-090 | 待处理 | P2 | 框选（marquee）交互改进 → ① 命中预览高亮 ② marquee 加… |
| CV-091 | 已完成 | P3 | 左侧栏用户自定义分组 + 折叠 |
| CV-092 | 已完成 | P3 | 新建项目改弹窗（竞品截图风格） |
| CV-095 | 已完成 | P1 | 新增图像侧两个提示词规范 skill |
| CV-096 | 已完成 | P2 | 品牌图标正式稿（V2 Aperture Squircle） |
| CV-101 | 已完成 | P2 | 东方异境视觉导演 skill 外挂试跑（第三方 MJ skill 接入验证） |
| CV-102 | 已完成 | P1 | 无 fork 附件旁路 + 上传标题唯一化 + 画布刷新白名单补漏 |
| CV-103 | 历史批次·证据缺失 | P1 | C1 一致性资产锚点（自 WL 仓库收敛） |
| CV-111 | 历史批次·证据缺失 | P1 | character_sheet 参考图失效自愈 |
| CV-120 | 历史批次·证据缺失 | P2 | creative-mechanisms 按风格打通（机制库「沉睡」修复） |
| CV-121 | 已完成 | P1 | 总纲拆分 + 风格优先原则（B2，方案 Z + 优先级反转） |
| CV-122 | 历史批次·证据缺失 | P1 | character_sheet 去 splitegrid 依赖：四视图拼图整图… |
| CV-126 | 拟立项·待拍板 | P2 | 音乐先行（Master Audio First）工作流 |
| CV-127 | 已完成 | P1 | 音乐提示词规范 skill + music_generation 工具增强（音… |
| CV-128 | 已完成 | P1 | 画布音频节点显示 + 就地播放（kind='audio' 独立成类，不再复用… |
| CV-129 | 已完成 | P1 | H3 官方音频通道按标准落地（audio reference / audio… |
| CV-130 | 已完成 | P1 | 画布音频体验四件套（生成后即时刷新 / 歌词上画布 / 可拖进度条 / 双击播… |
| CV-131 | 🚩 已立项·待启动 | P1 | 音视频统一时间轴 + BGM 时长对齐（音轨与视频合并路线） |
| CV-132 | 🚩 方案已定稿·待实施 | P1 | 视频生成模式选择：从「图片数量」改为「图片语义」驱动 |
| CV-133 | 已完成 | P0 | 生成请求的超时配置被 undici 300s 隐形上限架空（配置失效） |
| CV-134 | 🚩 已立项·待拍板 | P2 | 对齐后端 0.2.8「全能参考」扩容（image 6→9 / 新增 video… |
| CV-135 | 已完成 | P0 | 长请求传输层：把 Node 内置 fetch 的隐形 300s 上限抬到 90… |
| CV-136 | 已完成 | P2 | 视频画幅收敛为 16:9 / 9:16 两档（去掉 1:1） |
| CV-137 | 已完成 | P0 | 上传端点统一（uploadimage 已下线 404 → 切到 POST /a… |
| CV-116 | 历史批次·证据缺失 | P1 | 风格映射四处漂移（11 vs 8）+ 未命中选项被整个吞掉 |
| CV-117 | 历史批次·证据缺失 | P2 | catalog 一致性测试补反向断言 |
| CV-118 | 历史批次·证据缺失 | P2 | hidden 拆生命周期语义 |
| CV-104 | 历史批次·证据缺失 | P1 | C2 注入纪律（lockedPrompt 逐字节复用 + 资产卡覆盖） |
| CV-108 | 已完成 | P1 | 镜位版本链与失效标注（返工片段不再混入成片） |
| CV-107 | 历史批次·证据缺失 | P1 | C5 合成统一（调色 pass + BGM 淡入淡出） |
| CV-106 | 历史批次·证据缺失 | P1 | C4 质检闭环（逐镜 VLM 自检 + 预算熔断） |
| CV-105 | 历史批次·证据缺失 | P1 | C3 尾帧链（同场景连续镜头的像素级衔接） |
| CV-093 | 已完成 | P3 | 技能广场隐藏前两个基础技能 |
| CV-175 | 进行中 | P2 | 视觉升维 DD-09 右栏（对话区）：a 守卫 + b 可收起 + c 会话头… |
| CV-203 | 已完成 | P2 | image_generate 移除 negativePrompt 参数（代码… |
| CV-207 | 待拍板 | P2 | write_script 原地更新改进（多版文案合法，原地覆盖会砸掉它，属 C… |
| CV-208 | 待拍板 | P2 | 用户上传参考图挂血缘 |
| CV-209 | 已完成 | P1 | H3 原生音轨成为多镜主声轨 |
| CV-210 | 已完成 | P2 | 质检全景表收敛 |
| CV-211 | 已完成 | P2 | 出图后 QC 链（image2vl 逐字复述 → image_fix） |
| CV-212 | 已完成 | P1 | 含文字 prompt 自动 image_fix 触发 |
| CV-213 | 已降级 | P2 | 硬字幕烧录暂不开放 |
| CV-214 | 已完成 | P2 | VLM 输出不可当事实警告 |

## 5. 已设计但零落地的模块

来源：[archive/optimization-plan.md](archive/optimization-plan.md)（1122 行完整方案）。**代码核实（2026-09-01）：`WorkflowController` / `VersionManager` / `ModelAdapter` / `WorkflowProgress` / `resumePoint` 在 `src/` 中零匹配，全部仅停留在设计稿。**（2026-09-30 勘误：`AssetLibrary` 已随 CV-255 全局资产库落地，从零匹配清单移除——见下表「素材库管理」行。）

| 模块 | 设计内容 | 与现有 CV 条目的关系 | 状态 |
| --- | --- | --- | --- |
| 五步串行工作流 | 创意→剧情→角色→分镜→视频→导出，支持暂停/恢复/单步重试 | **大部分已被更轻的实现覆盖**：审批闸、关键帧确认、重试（CV-018）、落点策略（CV-024）已落地；「暂停/恢复/中断点续跑」仍零落地 | 仅设计 |
| 双层版本控制 | 节点级 + 项目级版本，历史回溯 | 对应 **CV-054**（轻量单版本回退），未启动 | 仅设计 |
| 多模型适配层 | 12+ 模型配置、参数自动适配 | 当前后端统一 FL2VA，无切换。与产品定位冲突（我们不拼模型丰富度） | 仅设计 |
| 素材库管理 | 独立素材库、生命周期管理 | **已被超越**：REQ-001 全局资产库（角色/场景/物件/群像 + `@ref[lib:…]` 引用）CV-255 三步全部落地并桌面验收通过，覆盖并超出本方案设想 | ✅ 已落地（CV-255） |
| 实时状态反馈 | 进度条、实时状态、失败重试 | 部分落地：loading 耗时（CV-010）、toast（CV-015）、重试（CV-018）；百分比进度条未做 | 仅设计 |
| Phase 1-4 里程碑（8 周） | 基础框架 2 周 + 核心功能 3 周 + UI 2 周 + 测试 1 周 | 未启动，未排期 | 仅设计 |

**处理建议**：这份方案体量远大于当前节奏，且多处已被 CV 条目以更低成本覆盖。保留作远期参考，不进当前排期；其中「节点版本回退」抽出来并入 CV-054。

---

## 6. 历史 ID 映射

早期文档用了四套编号，查旧文档时用这张表对齐。

### O 系列（optimization-backlog）

| ID | 内容 | 现在的状态 |
| --- | --- | --- |
| O1 | 批准后自动代发「继续」 | ✅ 已完成（`client/index.ts` wakeAgent） |
| O2 | ask_user_choice 选项无高亮选中态 | 待处理（未进 CV 编号，方案见 optimization-backlog §一） |
| O3 | 右键菜单功能「似乎不可用」 | ✅ 已被 CV-037 覆盖并解决（根因：window mousedown 抢先卸载菜单） |
| O4 | 关键帧确认闸 | ✅ 已完成（方案 A，`keyframe_review` + `confirm_keyframes`） |
| O5 | DSH / 桌面包版本升级 | 独立排期（跨 ~90 依赖 + 多 patch rebase，建议单独 PR） |

### F 系列（acceptance-feedback）

| ID | 内容 | 状态 |
| --- | --- | --- |
| F1 | 导出成片未显示在画布 → 自动定位 | ✅ 已完成 |
| F2 | 详情面板增加分辨率信息 | ✅ 已完成（CV-013 补齐探测与回填） |
| F3 | 提示词按 H3 规范优化（BGM/对白/多语言） | ⚠️ 部分：基础规范在，声音/对白能力见 CV-039（待处理） |
| F4 | 整理布局按血缘分列 | ✅ 已完成 |
| F5 | 参考图交互重构（托盘 + 右键引用 + 光标插入） | ✅ 已完成 |
| F6 | 图层连线加粗 | ✅ 已完成（CV-032 补反向缩放补偿） |
| F7 / F8 | 2026-08-27 追加项 | ✅ 已完成 |

### R 系列（redo-flow-analysis，重做流程）

| ID | 内容 | 状态 |
| --- | --- | --- |
| R1 | 分镜打回意见输入框 | ✅ 已完成（2026-09-01，提交 `92a752d4b6`） |
| R2 | 节点版本化 / 版本历史 | ❌ 待排期 → 并入 **CV-054** |
| R3 | 下游 stale 级联标记 | ❌ 待排期 → 并入 **CV-055** |
| R4 | 替代标记（多版本择优） | ❌ 待排期，与决策点 D3（连线删除）合并设计 |

### 资料库别名系列（A-x/B-x/C-x/D-x/E-x 与 R-Px）

资料库 Bug/需求表的行别名 ↔ 权威号（BUG-00X / REQ-00X）全量对照，见 [tracking.md](./tracking.md) §三「别名映射总表」（2026-10-06 五账合并后唯一维护处）；查旧图证文件名（按别名命名）或资料库截图时用它。

---

## 7. 待拍板决策点

| ID | 问题 | 候选方案 | 状态 |
| --- | --- | --- | --- |
| **L1** | **循环动画一等声明的挂载位置**（雪橇缺口批 P1，CV-497） | A. `animate` 数组元素级 `loop:{period}`（段间循环边界语义纠缠，校验面大） / **B. 轨级 `cycle:{periodFrames}`（已拍板）**：轨内 animate 段序列 = 周期模板，渲染端本地帧取模重放；校验段序列铺满周期（缺口即拒）、period ≤ 轨长；老 manifest 无 cycle 逐像素不变。体积收益：雪橇实验 845 段 → 预期 ≤120 段 | ✅ **已拍板 2026-11-30 → B**（依据：[雪橇缺口批-开发文档-20261130.md](./plans/雪橇缺口批-开发文档-20261130.md) ④，随 CV-497 落地） |
| **L2** | **散粒粒子语义的实现形态**（雪橇缺口批 K3，CV-497） | A. dotWave 加 `mode:'scatter'`（径向波数学与散粒不同构，一卡两语义，违 G3 精神） / **B. 新聚合轨 `particleField`（已拍板）**：count ≤300 成本闸、distribution scatter/cluster、motion jitter/breath、逐点相位 hash(trackId+index) 派生（确定性铁律）；接线面全套照抄 dotWave 先例 | ✅ **已拍板 2026-11-30 → B**（依据：同上 ③，随 CV-497 落地） |
| **G1** | **AI 辅助开发结构治理要不要排期**（门禁接入 + 基线红机读 + 文档机读） | **A. 只做 P0 三件**：① 根 `typecheck`/`test`/`check` 与 CI 接入 canvas-studio、`check` 补 `test:smoke`；② 5 条基线红固化 `tests/baseline-red.json` + 失败集合比对（多一条红即红）并顺手修掉；③ 新增 `canvas-studio/AGENTS.md`（≤60 行入口）。**B. P0 + P1**：另加拆巨文件（`styles.ts` 9,675 行等）、STATUS 拆「状态表 + 变更流水」、`check-docs.mjs` 漂移脚本、消 `tsconfig.client.json` 手工 `include`、测试与 build 绑死。**C. 暂不排期**，评审文档留档 | **待拍板（只剩 B 部分）** —— ⚠️ **2026-10-12 AR-12 勘误**：原依据是本条决策时的快照，**其中 P0 三件已随 CV-276 落地，快照过期**，就地更正：① 根 `typecheck`/`test`/`check` **已含 canvas-studio**（`AGENTS.md:14`，CV-276 起）；② 本包自己的 `check` **已含 `test:smoke`**（`package.json:49`），且 `tests/baseline-red.json` 的 `failing` 已于 2026-10-01 **清零**（任何红都是真回归，门禁直接挡）；③ `canvas-studio/AGENTS.md` 已建（≤60 行入口）。**仍待拍的只有 B 部分**：拆巨文件、STATUS 拆表、`check-docs.mjs` 漂移脚本、消 `tsconfig.client.json` 手工 `include`、测试与 build 绑死。<br>依据文档：[ai-assisted-dev-structure-review.md](./ai-assisted-dev-structure-review.md)（原快照实测 `bd0ebfc07a`，其中「1,097 条守卫零闸门」「不 build 直跑 11 红」两条**已失效**；现行守卫规模见 `canvas-studio-architecture-review.md` §5.3） |
| D1 | 文本编辑放哪 | 方案 A：双击文本=内联编辑，媒体=详情 | 已拍板（2026-08-28） |
| D2 | 时间轴定位 | 延后，CV-006/007 不进当前批次 | 已拍板·延后 |
| D3 | 连线删除语义 | 并入「多版素材择优」工作流后实施 | 已拍板·延后 |
| **D4** | **分镜重新提交时旧卡怎么处理** | A. 按镜号复用覆盖 / B. 整套替换多余删掉 / C. 整套替换 + 存档到历史分组 | ✅ **已拍板 2026-09-01 → A**：按镜号匹配旧卡，复用 id 与位置只更新文案；多出来的旧卡**保留不动**（不静默删，避免下游 `shotRefs` 断链）。解锁 CV-050 |
| **D5** | **节点版本回退做到什么程度** | A. 单版本回退（`previous` 字段，轻） / B. revisions 数组 cap 5（重，契约升级） | ✅ **已拍板 2026-09-01 → A**：节点加单个 `previous?: {url, filename, generationPrompt}`，重做前压栈，详情面板给「撤销上次重做」。不做 revisions 数组。解锁 CV-054 |
| CV-036 | 项目「已完成」标记 | 方案 A 手动标记 + 成片信号辅助 / B 全自动（不推荐） | 待拍板 |
| **B1** | **内置 ffmpeg 的包体换法** | A. mac 维持 universal 单包（+42MB） / B. 改双架构 DMG（各 +18/+24MB，但 `mac-universal.ts` 与 verify-mac-smoke 一整套门禁要改） / C. 自编译精简 ffmpeg（远期） | ✅ **已拍板 2026-09-17 → A**：维持 universal 单包（CV-201 已按 A 落地）。**实测校正**：未压缩合计 **118 MiB**（arm64 43 MiB + x64 75 MiB），DMG 压缩后增量待全量构建实测；原「+42MB」是估算值 |
| **B2** | **随包 ffmpeg 的许可路线** | A. 先按现状 GPL 落地（快） / B. 换 LGPL 构建（BtbN `-lgpl` 变体或自编译；H.264 改走 `h264_videotoolbox`/`h264_mf`） | ⚠️ **2026-09-17 复核后必须重拍**：拍板 A 时的前提（「只是 GPL，履行义务即可」）**已被实测推翻**。产物 configure 行＝`--enable-gpl --enable-version3 --enable-nonfree --enable-libx264 --enable-libx265 …`；`--enable-nonfree` 触发 FFmpeg 随包 LICENSE 原文 *"This will cause the resulting binary to be unredistributable."* ⇒ **不可再分发**，不是法务「确认一下」而是硬阻断。**内测/自用不受限；对外发布前必须换 B** |
| **E1** | **`CS-FFMPEG-001`（内置 ffmpeg 缺失/被移除）要不要升 `user` 受众** | A. 维持 `['developer']`（现状，生产对用户完全隐藏，只进日志；用户只看到最终的「成片合成失败」） / B. 升 `['user','developer']` + `uiKind: 'config'`（用户看到「应用内置的 ffmpeg 组件缺失或被移除，请重新安装应用后重试」+ 三态卡走「打开设置」） | ✅ **已拍板：不升级，维持 `['developer']`（2026-09-23 用户决定）** —— 理由：内置 ffmpeg 已随包预装（CV-201），**不会再出现「视频处理组件不可用」这一类缺失故障** ⇒ 升受众没有实际收益，且连「点这个按钮该跳哪」那个问题也不必再回答。**原待拍板理由（留档）**：**曾倾向 B** —— K-7 验收档早就写好了面向终端用户的文案（且明确要求**不出现** `brew install` 这类开发者指引），说明这是用户**看得懂也唯一能自行处理**（重装）的一类故障；归 `developer` 后用户只会看到下游笼统的「成片合成失败」，**把可行动的信息藏掉了**。之所以没直接改：`CS-FFMPEG-001` 是 `S1`/`fatal`，升 `user` 会让错误卡在三态里走 `config` 档（弹「打开设置」），而**重装并不在设置页**。**取证快照**（2026-09-23 实测）：`lib/` 侧该条元数据为 `FFMPEG / S1 / developer / fatal / log`；`docx`/`docs` 两处无其它引用 |



---

## 8. 变更记录

> 📦 **2026-10 起的变更流水已整体迁出到 [`changelog.md`](./changelog.md)**（只追加，按日期 / CV 号 grep 查）。
> 更早（2026-09 及以前 172 条）：[`archive/changelog-2026-09.md`](./archive/changelog-2026-09.md)。
>
> **为什么迁出**：本文件是每次会话都要读的热文件；变更流水是低频历史。迁出前 §8 占全文 17%，
> 且 46 行里 39 行超 400 字节 —— 留在正文里只是让每次读取白烧 token。
