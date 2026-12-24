# 11 步知识本章卡（流程导航；做某一步前只读对应行，不要通读全部）

- 本册所有分册与本文件同目录：`skills/canvas-studio-creation/references/`。
- 读分册**必须用绝对路径**（路径里要带 `/skills/` 段，如 `…/skills/canvas-studio-creation/references/toolchain-shots.md`）；裸 `references/` 或项目内同名目录会被算成非分册调用，吃掉阶段预算。
- 唯一权威链：本册（步骤级）→ `references/toolchain.md`（阶段级）→ `references/toolchain-*.md`（工具参数）→ `references/tool-contracts.md`（字段级）→ `references/quick-reference.md`（症状）。
- 阶段预算（代码硬闸，2026-12-23 两阶段）：**阶段一 · 故事板期有硬预算**（墙钟 + 调用 / 分册 / 联网池，数值与余额以每次回执末行回显和拒收回执为准）；**阶段二（故事板成功落地后）没有次数配额**，只保留三条防循环熔断（同参连续失败 / 连续只读探测无产出 / 同目标重复生成），拒收回执会点名工具与目标。超限拒收回执会给余额与出路：立刻交付本阶段成果；用户明确表态要继续时用 `extend_stage_budget` 逐字引用用户最近原话放开本会话阶段一预算（未表态就 `ask_user_choice` 问用户，答复后自动放开）；`web_preview_open` 与 `submit_keyframes_for_approval` 免计次。
- 时长口径（CV-526 · audio-first 2026-12-17，按路线）：**代码路线（web-native；mixed 中 HTML 镜同口径）**一知识点一镜，写故事板时镜长是**估算占位**（旁白按目标时长分配、每镜 ≥30 字），落地后**先合成旁白**（`tts_narration` 一镜一段 `shotRef`：同镜多句合并成一条 `text`，同一 `shotRef` 只出现一次），按实测秒数 + 0.7s 尾长、按 fps 帧向上取整**无条件自动写回**镜长（同步 §03 旁白句 `duration`、`shot.frames`、镜页 `data-shot-seconds`，不再有 ±15% 拦截；过短 <1.5s / 过长 >20s 只提示）；总时长目标按实测同步（±10% 静默 / 10–30% 提示 / >30% 仅提示不阻断）；已实测镜镜长锁定（patch / 显式 `shotSeconds` 不得改回）；用户明确要求严格时长时写 `meta.strictDuration:true`；`write_storyboard` 回执的「⏱ 时长估算」仅预览；`CANVAS_STUDIO_AUDIO_FIRST=0` 可回退旧窗口口径。**生成路线（canvas/H3）**生成单元 5–15s（常规 5–8 / 密集 8–10 / 长镜头 10–15，>10s 必须写 `longShotReason` 且 >15s 用 `segments` 拆段，<5s 短拍并入相邻同场景镜），旁白按 `镜长 × 4.5 字/秒 × 0.9` 写，超窗 15% 在 `tts_narration` 合成前拒收，实测 ±15% 且 ≤20s 自动回写；mixed 逐镜按该镜制作方式套用对应口径；`write_storyboard` 回执带「⏱ 时长对齐」逐镜表。远端 TTS 失败（网络 / 生成服务 / 无码错误）会自动切本地 TTS 兜底（edge 本地服务 → macOS `say`），账单类错误不兜。

## 主链：11 步（编号沿用总纲）

| 步 | 产出物 | 主用工具 | 本步该读的分册（相对 skill 根） | 门禁 | 完成信号 | 阶段 |
|---|---|---|---|---|---|---|
| 1 需求澄清 + Look 采集 | 意图卡（形态/风格/画幅/时长）+ Look 卡 | `confirm_intent_card` · `look_card` · `ask_user_choice` | `references/clarification.md` §入口分流 · `references/intent-card.md` · `references/look.md` | 澄清期无闸（首个动作必须是加载总纲） | 意图卡回执 + `look_card` 回执 | S1 |
| 2b 拍摄定稿 | `storyboard.json` 九节（§00/§03/§04/§05…） | `write_storyboard` | `references/screenplay.md` · `references/shot-format.md` · `references/tool-contracts.md` §1；**知识型**再加载 `explainer-format-director` 并读 `references/structure-patterns.md` · `references/knowledge-sources.md` | 意图卡已提交；知识型先完成定向三问 | 落盘回执 | S1 |
| 2c 分次写 | 同上（分节合并语义） | `write_storyboard` | 同 2b | 收尾笔带 `awaitingLanding:true` | 落盘回执 | S1 |
| 2d 声音规划 | §05 旁白 + §06 BGM 口径（定死一次） | （无工具，写进故事板） | `references/audio-first.md` | — | `narration` / `sound` 已写入 | S1 |
| 3 落地 | 画布种子节点（分镜卡 + 资产卡） | （无 agent 工具：用户点「确认落地」，Host 路由） | — | `approval-gate` 三态 | 落地完成提示 | —（用户操作） |
| 4 参考素材 + 一致性资产卡 | 资产卡（`lockedPrompt`）+ §07 引用 | `list_references` · `character_sheet` · `download_video` · `media_probe` | `references/consistency.md` §参考素材预处理 · `references/toolchain-storyboard.md` §参考素材登记 | 已落地 | 资产卡回执 | S2 |
| 5 定妆锚点 | 定妆照 / 场景概念图 | `image_generate` · `character_generate` | `references/consistency.md` | 已落地 | 节点回执 | S2 |
| 6 逐镜出图（按需，默认不出） | 逐镜图节点 | `image_generate` | `references/consistency.md` §逐镜出图 · `references/toolchain-shots.md` | 分镜卡已落地；`shotRefs` 必传 | 节点回执 | S2 |
| 6a 关键帧确认（条件门） | 用户确认 | `submit_keyframes_for_approval` | — | 仅出过关键帧才走（免计次） | 用户点「确认关键帧」 | —（审批门） |
| 7 上传 | 素材句柄 `asset_id` | `upload_image` | `references/toolchain-shots.md` §阶段二工具表 | 逐镜图已出（逐个等结果） | `asset_id` 回执 | S2 |
| 8 文案策划 | 「文案」节点（对白 / 音效 / 字幕） | `write_script` | `references/toolchain-shots.md` §文案小节 | 「是否需要配音」已定 | 节点回执 | S3 |
| 9 逐镜视频 | 视频片段节点 | `video_composite` · `video_generate` | `references/shot-format.md` §逐镜视频 · `references/toolchain-shots.md` §视频生成参数现状 | 参考 ≥3 张更稳（`video_composite` 1~9 张恒 Ref2VA；首尾帧用 `video_generate`）；逐镜显式 `generateAudio=true`；返工传 `replaces` | 节点回执 | S2 |
| 10 成片合成 | 成片 mp4 + 交付卡 | `compose_video` · `web_render_timeline` | `references/shot-format.md` §成片合成 · `references/toolchain-assemble.md` §阶段四工具表 · `references/layout-recipes.md` | 已落地；路线与意图卡一致（路线锁） | 渲染回执 | S4 |
| 11 质检报告（opt-in） | 质检报告 | `qc_shot` | `references/toolchain-assemble.md` · `references/tool-contracts.md` §1 | 成片已出 **且** 用户明确要求 | 报告 | S5 |

## web-native 分支（`route=web-native` 或逐镜走 HTML 时，替换第 4–10 步的逐镜生成/合成）

> **标准链路（CV-529 + audio-first 2026-12-17）**：`W0 旁白先行（tts_narration 一镜一段 shotRef 合成——同镜多句合并成一条 text → 实测时长自动写回镜长）→ W1 写 HTML（缺省取故事板当前镜长）→ W2 三帧预览 → W3 逐镜 web_render_shot（必做）→ W4 BGM（旁白已定稿）→ W5 web_render_timeline 一次拼片混音交付 → W6 只探 deliver/final.mp4`。**W0 先于 W1**：代码路线镜长以旁白实测为准，先合旁白、再按回写后的镜长写页面（`web_write_shot_html` 不传 `shotSeconds` 自动取故事板当前镜长；已实测镜忽略显式传入并回执说明、页面 `data-shot-seconds` 一并改回；未实测镜与故事板镜长不同时按传入值写入并给 `ℹ` 提示）。**W3 不能跳过**：分镜托盘里的逐镜片段、版本链、首帧封面只由 `web_render_shot` 产生（抽帧评审拼版图/评审大图只落盘、不落画布，回执给路径）；`web_render_timeline` 只复用/补渲并拼成片、写交付卡，**不把逐镜 mp4 落画布、不绑托盘**。**返工环**：改某镜 → W1（覆盖同 id）→ W2 → W3（该镜新版本）→ W5（其余镜复用、重拼重混）。顺序不要反：先 W5 再补 W3 会因 timeline 不写渲染指纹而重渲该镜。

| 步 | 产出物 | 主用工具 | 本步该读的分册（相对 skill 根） | 门禁 | 完成信号 | 阶段 |
|---|---|---|---|---|---|---|
| W0 旁白先行 | 旁白节点 + 实测时长写回故事板 | `tts_narration` | `references/tool-contracts.md` §3 · `references/audio-first.md` §六 | 已落地；**一镜一段**带 `shotRef`（同一 `shotRef` 只出现一次，同镜多句合并成一条 `text`）；旁白按每镜 ≥30 字定稿（一次定稿，不先合短稿再扩写） | 节点回执 + 镜长写回（实测 + 0.7s 尾） | S3 |
| W1 逐镜 HTML | `<项目>/web-native/<shotId>/index.html` | `web_write_shot_html` | `references/web-native-authoring.md` §1 · `references/tool-contracts.md` §2；固定场景镜（fixed scene）先 `list-web-templates.mjs --kind 3d` 核对 `topicMatch`/`notFor`/`sceneBeats`（题材不匹配不要硬套，改自写或不用），命中再传 `template: "ev-<slug>"`（不读整份固定场景 HTML；目录与配额见 `references/code-video-3d-templates/README.md`、`references/code-video-planning.md` §0.2） | 已落地；shotId 逐字等于故事板镜号；W0 已回写镜长（缺省自动取故事板镜长）；`template` 与 `html`/`script`/`dataJson` 互斥 | 预检回执 + WN 通过（固定场景镜仅 WN-07 warning 预期） | S2 |
| W2 三帧预览 | 预览确认（用户看构图） | `web_preview_open` | `references/tool-contracts.md` §2 | 该镜 HTML 已写 | 预览回执（免计次） | S2 |
| W3 定稿渲染（必做） | 该镜 mp4 + 画布节点（绑分镜卡，进分镜托盘）+ 版本链 + 首帧封面（评审图只落盘、不落画布） | `web_render_shot` | `references/web-native-authoring.md` §7 · `references/tool-contracts.md` §2 | 预览确认后直接 `quality:"high"`（缺省 high）；**不可跳过**（跳过 ⇒ 托盘无片段、无版本链） | 渲染回执 + 评审拼版图 + 已绑分镜托盘 | S2 |
| W4 BGM | BGM 节点 | `music_generation` · `cut_audio` | `references/tool-contracts.md` §3 · `references/structure-patterns.md` §4 | 旁白已在 W0 定稿；BGM 按成片实测总时长生成、超长先裁（不短于成片） | 节点回执 + 音频路径 | S3 |
| W5 成片合成 | `deliver/final.mp4` + `card.json` + 成片节点 | `web_render_timeline` | `references/web-native-authoring.md` §7 · `references/tool-contracts.md` §3 | W3 已逐镜渲过（复用不重渲）；镜头齐 + 旁白/BGM 定稿；缺省 high 自动升级草稿镜；定稿后只调一次 | 交付回执 | S4 |
| W6 成片探测 | 技术参数核对 | `media_probe` | `references/tool-contracts.md` §3 | 只对 `deliver/final.mp4` 探一次（不逐个探中间件） | 探针回执 | S4 |
| W7 整片质检（多镜必做） | 质检报告 + 整片首/中/尾拼条 | `code-video-check.mjs`（skills 内 CLI，不是画布工具） | `references/web-native-authoring.md` §8.1 · `references/code-video-planning.md` §0.2 | W5 交付卡已写、成片在 `deliver/final.mp4` | 报告（FAIL >0 则先按提示重排模板与配额，别带着 FAIL 交付）+ `build/code-video-strip.jpg` | S5 |

> **无模板路径（画面要图 / 表 / 时间线 / 剖面 / 引文，选型表里没有匹配模板时）**：
> 定向三问（`explainer-format-director`）→ 选一条结构（`structure-patterns.md` 六种）→ 事实核查
> （`knowledge-sources.md`）→ 照配方自写镜（`code-video-general.md`）→ J5 逐镜自评 + 整片 strip。
> **顺序不能跳**：② 之前不核事实会先写出好看但错的图；④ 之前不选结构会每镜各一种版式。
> 整段与分步提示词模板见 `references/code-video-prompt.md`。

> 知识型走两条链（主链或 web-native）时，§00 的 `memoryPoint` / `structure` / `keyPoints` 与 §03 旁白密度按 `references/screenplay.md` 的「内容密度硬指标」执行。**audio-first 口径（代码路线）**：`write_storyboard` 回执的「内容密度体检」+「信息覆盖表」按预计镜长（字数 ÷ 5.0 字/秒 + 0.7s 尾）逐镜给出「旁白 N 字 ≈ 音频 Xs → 预计镜长 Ys / 因果句 / 偏薄（需 ≥30 字，还差 N 字）」；**§03 薄旁白（每镜 <30 字且计划镜长 ≥4s）阻断落地**，按「还差 N 字」一次补齐（可多镜一起补）；计划镜长 <4s 的短钩子/转场镜只提示不阻断；§00 骨架 / T1–T6 / §04 `acceptance` 只对知识型片提示、不阻断。生成路线仍按旧窗口口径只提示不阻断。
