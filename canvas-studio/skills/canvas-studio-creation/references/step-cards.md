# 11 步知识本章卡（流程导航；做某一步前只读对应行，不要通读全部）

- 本册所有分册与本文件同目录：`skills/canvas-studio-creation/references/`。
- 读分册**必须用绝对路径**（路径里要带 `/skills/` 段，如 `…/skills/canvas-studio-creation/references/toolchain-shots.md`）；裸 `references/` 或项目内同名目录会被算成非分册调用，吃掉阶段预算。
- 唯一权威链：本册（步骤级）→ `references/toolchain.md`（阶段级）→ `references/toolchain-*.md`（工具参数）→ `references/tool-contracts.md`（字段级）→ `references/quick-reference.md`（症状）。
- 工具查找：工具名称与参数 schema 看运行时工具定义与 `references/quick-reference.md`；参数 → 返回 → 下一步看 `references/tool-contracts.md`；当前步骤的主用工具见本册各行；生成工具提示词规范先查 `references/toolchain.md` §"能力槽位绑定表" 并加载对应槽位 skill，再读 `references/prompt-writing.md`。
- 阶段预算（代码硬闸，2026-12-23 两阶段）：**阶段一 · 故事板期有硬预算**（墙钟 + 调用 / 分册 / 联网池，数值与余额以每次回执末行回显和拒收回执为准）；**阶段二（故事板成功落地后）没有次数配额**，只保留三条防循环熔断（同参连续失败 / 连续只读探测无产出 / 同目标重复生成），拒收回执会点名工具与目标。超限拒收回执会给余额与出路：立刻交付本阶段成果；用户明确表态要继续时用 `extend_stage_budget` 逐字引用用户最近原话放开本会话阶段一预算（未表态就 `ask_user_choice` 问用户，答复后自动放开）；`web_preview_open` 与 `submit_keyframes_for_approval` 免计次。
- 时长口径（CV-526 · audio-first 2026-12-17，按路线）：**代码路线（web-native；mixed 中 HTML 镜同口径）**一知识点一镜，写故事板时镜长是**估算占位**（旁白按目标时长分配：目标时长是节奏参考；知识型每镜 ≥30 字，网站/品牌/社媒/UGC 等短句体裁不设下限），落地后**先合成旁白**（`tts_narration` 一镜一段 `shotRef`：同镜多句合并成一条 `text`，同一 `shotRef` 只出现一次；全片一次批量、统一一个 `speed`），按实测秒数 + 0.7s 尾长、按 fps 帧向上取整**无条件自动写回**镜长（同步 §03 旁白句 `duration`、`shot.frames`、镜页 `data-shot-seconds`，不再有 ±15% 拦截；过短 <1.5s / 过长 >20s 只提示）；总时长目标按实测同步（±10% 静默 / 10–30% 提示 / >30% 仅提示不阻断）；已实测镜镜长锁定（patch / 显式 `shotSeconds` 不得改回）；`meta.strictDuration` 不由故事板自行开启（写了会被忽略，默认一律 audio-first）；`write_storyboard` 回执的「⏱ 时长估算」仅预览；`CANVAS_STUDIO_AUDIO_FIRST=0` 可回退旧窗口口径。**生成路线（canvas/H3）**生成单元 5–15s（常规 5–8 / 密集 8–10 / 长镜头 10–15，>10s 必须写 `longShotReason` 且 >15s 用 `segments` 拆段，<5s 短拍并入相邻同场景镜），旁白按 `镜长 × 4.5 字/秒 × 0.9` 写，超窗 15% 在 `tts_narration` 合成前拒收，实测 ±15% 且 ≤20s 自动回写；mixed 逐镜按该镜制作方式套用对应口径；`write_storyboard` 回执带「⏱ 时长对齐」逐镜表。远端 TTS 失败（网络 / 生成服务 / 无码错误）会自动切本地 TTS 兜底（edge 本地服务 → macOS `say`），账单类错误不兜。
- **入口分流**：动手前先读 `references/clarification.md` §入口分流（六条判据；单镜精品 / 带参考图 / 带参考视频 / 二次修改 / 知识型图文短片等）。其中知识型图文短片（零视频模型）→ 第 9 步整步跳过 → 第 10 步走 web-native 逐镜 HTML（`web_write_shot_html` → `web_render_shot` → `web_render_timeline`）。路线由意图卡锁定，判断细则见 `references/intent-card.md`。
- **对话附件（REQ-037）**：用户发的附件发送即自动落画布（标参考、进参考托盘，正文带 `@ref[…]`），不要再要求用户点「落进画布」；仅落盘失败时先提醒用户点「落进画布」，再用 `list_references` 取节点 id；链接类参考用 `download_video` 落盘。
- **先粗后精**：要快速出效果先用 `quality:"draft"` + 位置参数框出一版按反馈调，不要先做像素量测；用户声明不需要精准后禁量测。
- **事实记录**：`facts[]` 只收可验证事实（带 source）；冲突裁决记录不是事实、不标 `verified`，写进 creative / 决策便签。用户本轮明确指示优先于项目预置与默认值。
- **用户操作与审批**：覆盖层「确认落地」是 Host 路由按钮、不是 agent 工具；关键帧审批 `submit_keyframes_for_approval` 一被调用即终止本回合，获批前不产出、不重试。
- **filename 纪律**：所有工具的 `filename` / `filenames` 只接 `@ref[节点标题]` 或 `upload_image` 的 `asset_id`，**不接裸画布节点 id**（会报 `CS-USER-002`；按回执改 `@ref[...]` 重试）；`write_storyboard` 没有 `shotRefs` 参数、`music_generation` 没有 `title` 参数，别猜参数名。

## 主链：11 步（编号沿用总纲）

| 步 | 产出物 | 主用工具 | 本步该读的分册（相对 skill 根） | 门禁 | 完成信号 | 阶段 |
|---|---|---|---|---|---|---|
| 1 需求澄清 + Look 采集 | 意图卡（形态/风格/画幅/时长）+ Look 卡 | `confirm_intent_card` · `look_card` · `ask_user_choice` | `references/clarification.md` §入口分流 · `references/intent-card.md` · `references/look.md` | 澄清期无闸（首个动作必须是加载总纲）；意图卡必调、只打断一次；逐项提问总预算 ≤3 问，只问只有用户能答的 | 意图卡回执 + `look_card`（§9.1）回执 | S1 |
| 2b 拍摄定稿 | `storyboard.json` 九节（§00/§03/§04/§05…） | `write_storyboard` | `references/screenplay.md` · `references/shot-format.md` · `references/tool-contracts.md` §1；**知识型**再加载 `explainer-format-director` 并读 `references/structure-patterns.md` · `references/knowledge-sources.md` | 先调过 `confirm_intent_card`；六大体裁先加载对应 `*-format-director` 完成定向三问；知识型先加载 `explainer-format-director`，结论落意图卡与 §00 `memoryPoint` / `structure` / `keyPoints` | 落盘回执 | S1 |
| 2c 分次写 | 同上（分节合并语义：传了的替换、没传的保留） | `write_storyboard` | 同 2b（分笔规则见 `references/screenplay.md` 第 7 条） | 每笔之间不问用户；短稿（≤60s 且九节 ≤10k 字符）可一笔九节齐写；收尾笔带 `awaitingLanding:true` | 落盘回执 | S1 |
| 2d 声音规划 | §05 旁白 + §06 BGM 口径（分镜定稿后、出视频前一次定死） | （无工具，写进故事板） | `references/audio-first.md` · `references/toolchain-voice.md` | 定三件事：人声/纯器乐；有没有旁白（阶段一问「是否需要配音（推荐：需要）」，计入 ≤3 问；也可按形态定死：对白片必配、纯图文卡不配）；BGM 目标时长 = 预计成片总时长（余量梯度见 `references/toolchain-voice.md` §BGM 时长铁律） | `narration` / `sound` 已写入 | S1 |
| 3 落地 | 画布种子节点（分镜卡 + 资产卡） | （无 agent 工具：用户点「确认落地」，Host 路由） | — | `approval-gate` 三态；落地前不抢跑（样张 / 定妆照除外） | 落地完成提示 | —（用户操作） |
| 4 参考素材 + 一致性资产卡 | 资产卡（`lockedPrompt` 逐字节复用）+ §07 引用 | `list_references` · `character_sheet` · `download_video` · `media_probe` | `references/consistency.md` §参考素材预处理 · `references/toolchain-storyboard.md` §参考素材登记 | 已落地；有角色必经；`lockedPrompt` 先经用户确认；上传附件 Host 已自动登记 §07，勿重复 | 资产卡回执 | S2 |
| 5 定妆锚点 | 定妆照 / 场景概念图 | `image_generate` · `character_generate` | `references/consistency.md` | 已落地；有资产卡用其锚点，无卡出定妆照；含明确场景同时出场景概念图 | 节点回执 | S2 |
| 6 逐镜出图（按需，默认不出） | 逐镜图节点 | `image_generate` | `references/consistency.md` §逐镜出图 · `references/toolchain-shots.md` | 默认全走第 9 步 Ref2VA，仅构图 / 走位需钉死的镜才出姿态关键帧；分镜卡已落地；`shotRefs` 必传 | 节点回执 | S2 |
| 6a 关键帧确认（条件门） | 用户确认 | `submit_keyframes_for_approval` | — | 仅出过关键帧才走（免计次）；一调用即结束回合；未出关键帧则跳过 6a 与第 7 步上传，按需进第 8 步（web-native / mixed HTML 镜走 W 链） | 用户点「确认关键帧」 | —（审批门） |
| 7 上传 | 素材句柄 `asset_id` | `upload_image` | `references/toolchain-shots.md` §阶段二工具表 | 逐镜图已出；异步任务逐个调用等结果 | `asset_id` 回执 | S2 |
| 8 文案策划 | 「文案」节点（对白 / 音效 / 字幕） | `write_script` | `references/toolchain-shots.md` §文案小节 · `references/toolchain-voice.md` | 有字幕/台词就必须定配音（动作在 2d 声音规划执行：阶段一问「是否需要配音（推荐：需要）」，或按形态定死：对白片必配、纯图文卡不配；结论写进 `narration` / `sound`）；多镜 `non_diegetic_music: N/A` | 节点回执 | S3 |
| 9 逐镜视频 | 视频片段节点 | `video_composite` · `video_generate` | `references/shot-format.md` §逐镜视频 · `references/toolchain-shots.md` §视频生成参数现状 | 一个镜 = 一条视频起步，同镜拆段用 `segmentIndex`（同镜多节拍写进同一条 prompt）；非 chain 镜同一回合并发、chain 镜按链序串行；参考 ≥3 张更稳（`video_composite` 1~9 张恒 Ref2VA；首尾转场用 `video_generate` 传 `filename` + `filenameTail`）；逐镜显式 `generateAudio=true`；返工传 `replaces`；**图文路线（入口分流第 6 条）第 9 步整步跳过 → 第 10 步 `web_write_shot_html` → `web_render_shot` → `web_render_timeline`** | 节点回执 | S2 |
| 10 成片合成 | 成片 mp4 + 交付卡 | `compose_video` · `web_render_timeline` · `cut_audio` | `references/shot-format.md` §成片合成与自检 · `references/toolchain-assemble.md` §阶段四工具表 · `references/toolchain-voice.md` §BGM 时长铁律 · `references/layout-recipes.md` | 已落地；**路线以意图卡锁定为准，不得按成片效果临时换路线**（跨路线调用会被拒，确需换路线重调意图卡）：纯片段顺序拼接 → `compose_video`；要字幕卡 / 数据卡 / 转场 / 图文幻灯片或逐帧精确时间轴 → web-native 逐镜 HTML（`web_write_shot_html` → `web_render_shot` → `web_render_timeline`，仅 web-native / 纯 HTML 镜整片）；BGM 与多句旁白口径见 `references/audio-first.md`；严禁再从图片重新生成视频；改一屏 / 一段只改对应镜 HTML 或故事板 patch | 渲染回执 | S4 |
| 11 质检报告（opt-in） | 质检报告 | `qc_shot` | `references/toolchain-assemble.md` · `references/tool-contracts.md` §1 | 成片已出 **且** 用户明确要求；仅出报告、不触发返工 | 报告 | S5 |

## web-native 分支（`route=web-native` 或逐镜走 HTML 时，W0–W7 替换主链第 4–10 步，含第 8 步 `write_script`）

> **标准链路（CV-529 + audio-first 2026-12-17）**：`W0 旁白先行（tts_narration 一镜一段 shotRef 合成——同镜多句合并成一条 text → 实测时长自动写回镜长）→ W1 写 HTML（缺省取故事板当前镜长）→ W2 三帧预览 → W3 逐镜 web_render_shot（必做）→ W4 BGM（旁白已定稿）→ W5 web_render_timeline 一次拼片混音交付 → W6 只探 deliver/final.mp4 → W7 整片质检`。**W0 先于 W1**：代码路线镜长以旁白实测为准，先合旁白、再按回写后的镜长写页面（`web_write_shot_html` 不传 `shotSeconds` 自动取故事板当前镜长；已实测镜忽略显式传入并回执说明、页面 `data-shot-seconds` 一并改回；未实测镜与故事板镜长不同时按传入值写入并给 `ℹ` 提示）。**W3 不能跳过**：分镜托盘里的逐镜片段、版本链、首帧封面只由 `web_render_shot` 产生（抽帧评审拼版图/评审大图只落盘、不落画布，回执给路径）；`web_render_timeline` 只复用/补渲并拼成片、写交付卡，**不把逐镜 mp4 落画布、不绑托盘**。**返工环**：改某镜 → W1（覆盖同 id）→ W2 → W3（该镜新版本）→ W5（其余镜复用、重拼重混）。顺序不要反：先 W5 再补 W3 会因 timeline 不写渲染指纹而重渲该镜。**BGM 时长口径看 `references/toolchain-voice.md` §BGM 时长铁律（不是 `toolchain.md`）**：web-native 超长 BGM 由 `web_render_timeline` 自动截到成片长度并告警；要保留原曲尾部衰减先用 `cut_audio` 裁到成片时长。**成片收尾**：`web_render_timeline` 回执即交付卡，收尾只需 `write_note` 落交付卡 + 1–3 行回复（没有 `present` / `show` / `deliver` 类工具）。

| 步 | 产出物 | 主用工具 | 本步该读的分册（相对 skill 根） | 门禁 | 完成信号 | 阶段 |
|---|---|---|---|---|---|---|
| W0 旁白先行 | 旁白节点 + 实测时长写回故事板 | `tts_narration` | `references/tool-contracts.md` §3 · `references/audio-first.md` §六 | 已落地；**一镜一段**带 `shotRef`（同一 `shotRef` 只出现一次，同镜多句合并成一条 `text`）；旁白一次定稿（知识型每镜 ≥30 字；短句体裁不补字；不先合短稿再扩写），**全片统一一个 `speed`**（禁止逐段调速/逐句改用 `tts_voiceover`）；`voice.refaudio` 传 `@ref[节点标题]`、音频节点 id 或 `lib:<音色id>`（节点 id 会自动归一） | 节点回执 + 镜长写回（实测 + 0.7s 尾） | S3 |
| W1 逐镜 HTML | `<项目>/web-native/<shotId>/index.html` | `web_write_shot_html` | `references/web-native-authoring.md` §1 · `references/tool-contracts.md` §2；固定场景镜（fixed scene）先 `list-web-templates.mjs --kind 3d` 核对 `topicMatch`/`notFor`/`sceneBeats`（题材不匹配不要硬套，改自写或不用），命中再传 `template: "ev-<slug>"`（不读整份固定场景 HTML；目录与配额见 `references/code-video-3d-templates/README.md`、`references/code-video-planning.md` §0.2） | 已落地；shotId 逐字等于故事板镜号；W0 已回写镜长（缺省自动取故事板镜长）；`template` 与 `html`/`script`/`dataJson` 互斥 | 预检回执 + WN 通过（固定场景镜仅 WN-07 warning 预期） | S2 |
| W2 三帧预览 | 三帧静帧（0 / 中段 / 末段前 PNG，落 `build/web-native/`） | `web_preview_open` | `references/tool-contracts.md` §2 | 该镜 HTML 已写 | 回执给三张 PNG 路径 → `read_image` 逐张核对 + 首帧有效像素自检（免计次） | S2 |
| W3 定稿渲染（必做） | 该镜 mp4 + 画布节点（绑分镜卡，进分镜托盘）+ 版本链 + 首帧封面（评审图只落盘、不落画布） | `web_render_shot` | `references/web-native-authoring.md` §7 · `references/tool-contracts.md` §2 | 预览确认后直接 `quality:"high"`（缺省 high）；**不可跳过**（跳过 ⇒ 托盘无片段、无版本链） | 渲染回执 + 评审拼版图 + 已绑分镜托盘 | S2 |
| W4 BGM | BGM 节点 | `music_generation` · `cut_audio` | `references/tool-contracts.md` §3 · `references/structure-patterns.md` §4 · `references/toolchain-voice.md` §BGM 时长铁律 | 旁白已在 W0 定稿；BGM 按成片实测总时长生成、超长先裁（不短于成片） | 节点回执 + 音频路径 | S3 |
| W5 成片合成 | `deliver/final.mp4` + `card.json` + 成片节点 | `web_render_timeline` | `references/web-native-authoring.md` §7 · `references/tool-contracts.md` §3 | W3 已逐镜渲过（复用不重渲）；镜头齐 + 旁白/BGM 定稿；缺省 high 自动升级草稿镜；内容没变不重拼（`force: true` 才强制）；回执已含实测参数，无需再 `media_probe` | 交付回执 | S4 |
| W6 成片探测 | 技术参数核对 | `media_probe` | `references/tool-contracts.md` §3 | **已并入 W5 回执**（时长/分辨率/响度/真峰直接看回执，无需再调 `media_probe`）；仅在需要独立复核时才探一次 `deliver/final.mp4` | 探针回执 | S4 |
| W7 整片质检（多镜必做） | 质检报告 + 整片首/中/尾拼条 | `code-video-check.mjs`（skills 内 CLI，不是画布工具） | `references/web-native-authoring.md` §8.1 · `references/code-video-planning.md` §0.2 | W5 交付卡已写、成片在 `deliver/final.mp4` | 报告（FAIL >0 则先按提示重排模板与配额，别带着 FAIL 交付；2026-12-25 误报修复后底色/色板/抽帧只报真问题，`FILM-SKIP` 判 FAIL = 成片未验）+ `build/code-video-strip.jpg`；CLI 路径：`node <skills目录>/canvas-studio-creation/tools/code-video-check.mjs` | S5 |

## mixed 分支（`route=mixed`，按故事板逐镜记录的制作方式选择走 W 行或主链生成行）

> **混排纪律**：同一支片允许逐镜混排（web-native HTML 镜 + canvas 生成镜），硬边界只有三条——**同 fps + 同画幅 + 硬切**（跨 fps / 跨画幅会被消费端点名拒跑，不做隐式重采样）；转场不归镜内，两路镜各出硬切 mp4。HTML 镜走 web-native 工具链（W0–W3），生成镜走 canvas 生成链（主链第 4–9 步按需）；**纯 HTML 镜整片**才用 `web_render_timeline` 一步交付，含生成镜的混排片由拼装层收口（见 `references/toolchain-assemble.md` §混排成片）。旁白按该镜制作方式套用对应时长口径；BGM 与多句旁白见 `references/audio-first.md`。

| 步 | 产出物 | 主用工具 | 本步该读的分册（相对 skill 根） | 门禁 | 完成信号 | 阶段 |
|---|---|---|---|---|---|---|
| M1 镜级分工 | 故事板逐镜制作方式（web-native HTML / canvas 生成） | `write_storyboard` | `references/intent-card.md` §混排纪律 · `references/toolchain-assemble.md` §混排成片 | 意图卡 `route: "mixed"`；故事板按意图卡回执逐镜记录制作方式；同 fps + 同画幅 + 硬切 | 逐镜制作方式已落故事板 | S1 |
| M2 HTML 镜 | 逐镜页面 + 该镜 mp4 + 画布节点 | `web_write_shot_html` · `web_preview_open` · `web_render_shot` | `references/web-native-authoring.md` §7 · `references/tool-contracts.md` §2 | 同 web-native 分支 W1–W3（先旁白 W0 回写镜长；`web_render_shot` 必做） | 预检通过 + 渲染回执 | S2 |
| M3 生成镜 | 视频片段节点 | `video_composite` · `video_generate` | `references/shot-format.md` §逐镜视频 · `references/toolchain-shots.md` | 同主链第 9 步（一个镜 = 一条视频起步、`segmentIndex` 拆段、`generateAudio=true`、返工 `replaces`） | 节点回执 | S2 |
| M4 声音 | 旁白 + BGM | `tts_narration` · `music_generation` · `cut_audio` | `references/audio-first.md` · `references/toolchain-voice.md` | 旁白一镜一段；BGM 目标 = 成片实测总时长（`references/toolchain-voice.md` §BGM 时长铁律） | 节点回执 | S3 |
| M5 混排装配 | 成片 + 交付卡 | `attach_canvas_asset` · `compose_video` · `media_probe` | `references/toolchain-assemble.md` §混排成片 · `references/tool-contracts.md` §3 | HTML 镜逐镜 `web_render_shot` 后带 `shotRefs` 入分镜托盘（`attach_canvas_asset`），与生成镜一起 `compose_video` 统一拼片 / 混音；只有纯 HTML 镜才走 `web_render_timeline`；成片按 OutputSpec 统一画幅 / fps | 交付回执 + 探针 | S4 |

> **无模板路径（画面要图 / 表 / 时间线 / 剖面 / 引文，选型表里没有匹配模板时）**：
> 定向三问（`explainer-format-director`）→ 选一条结构（`structure-patterns.md` 六种）→ 事实核查
> （`knowledge-sources.md`）→ 照配方自写镜（`code-video-general.md`）→ J5 逐镜自评 + 整片 strip。
> **顺序不能跳**：② 之前不核事实会先写出好看但错的图；④ 之前不选结构会每镜各一种版式。
> 整段与分步提示词模板见 `references/code-video-prompt.md`。

> 知识型走两条链（主链或 web-native）时，§00 的 `memoryPoint` / `structure` / `keyPoints` 与 §03 旁白密度按 `references/screenplay.md` 的「内容密度硬指标」执行。**audio-first 口径（代码路线）**：`write_storyboard` 回执的「内容密度体检」+「信息覆盖表」按预计镜长（字数 ÷ 5.0 字/秒 + 0.7s 尾）逐镜给出「旁白 N 字 ≈ 音频 Xs → 预计镜长 Ys / 因果句 / 偏薄（需 ≥30 字，还差 N 字）」；**§03 薄旁白（知识型：每镜 <30 字且计划镜长 ≥4s）阻断落地**，按「还差 N 字」一次补齐（可多镜一起补）；**非知识型（网站/品牌/社媒/UGC）只显示估算、不设 30 字/因果/字速下限、不阻断**；计划镜长 <4s 的短钩子/转场镜只提示不阻断；§00 骨架 / T1–T6 / §04 `acceptance` 只对知识型片提示、不阻断。生成路线仍按旧窗口口径只提示不阻断。
