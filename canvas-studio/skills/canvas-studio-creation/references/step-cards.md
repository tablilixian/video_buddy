# 11 步知识本章卡（流程导航；做某一步前只读对应行，不要通读全部）

- 本册所有分册与本文件同目录：`skills/canvas-studio-creation/references/`。
- 读分册**必须用绝对路径**（路径里要带 `/skills/` 段，如 `…/skills/canvas-studio-creation/references/toolchain-shots.md`）；裸 `references/` 或项目内同名目录会被算成非分册调用，吃掉阶段预算。
- 唯一权威链：本册（步骤级）→ `references/toolchain.md`（阶段级）→ `references/toolchain-*.md`（工具参数）→ `references/tool-contracts.md`（字段级）→ `references/quick-reference.md`（症状）。
- 阶段预算（代码硬闸）：S1 故事板期（交付前 3 次 / 分册 12 次 / 墙钟 300s，从会话首个工具调用起算）→ S2 素材与逐镜期（产出闸 3 / 总闸 12 / 分册 8）→ S3 声音与文案期（3 / 8 / 8）→ S4 合成交付期（3 / 10 / 8）→ S5 质检期（2 / 3 / 4）。交付物成功即解锁产出闸；下游不卡墙钟；`web_preview_open` 与 `submit_keyframes_for_approval` 免计次。预算耗尽可调 `ask_user_choice` 申请加额（每阶段一次 +4 次），回执末行回显余额。
- 时长口径（CV-526）：代码路线（web-native/remotion/mixed）一知识点一镜 2–20s，旁白按 `镜长 × 5 字/秒 × 0.9` 写、TTS 实测 ±15% 且 ≤20s 内自动回写镜长；生成路线（canvas/H3）生成单元 5–15s（常规 5–8 / 密集 8–10 / 长镜头 10–15，>10s 必须写 `longShotReason` 且 >15s 用 `segments` 拆段，<5s 短拍并入相邻同场景镜），旁白按 `镜长 × 4.5 字/秒 × 0.9` 写，超窗 15% 在 `tts_narration` 合成前拒收；`write_storyboard` 回执带「⏱ 时长对齐」逐镜表。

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
| 9 逐镜视频 | 视频片段节点 | `video_composite` · `video_generate` | `references/shot-format.md` §逐镜视频 · `references/toolchain-shots.md` §视频生成参数现状 | ≥3 张参考图；逐镜显式 `generateAudio=true`；返工传 `replaces` | 节点回执 | S2 |
| 10 成片合成 | 成片 mp4 + 交付卡 | `compose_video` · `render_composition` · `web_render_timeline` | `references/shot-format.md` §成片合成 · `references/toolchain-assemble.md` §阶段四工具表 · `references/layout-recipes.md` | 已落地；路线与意图卡一致（路线锁） | 渲染回执 | S4 |
| 11 质检报告（opt-in） | 质检报告 | `qc_shot` | `references/toolchain-assemble.md` · `references/tool-contracts.md` §1 | 成片已出 **且** 用户明确要求 | 报告 | S5 |

## web-native 分支（`route=web-native` 或逐镜走 HTML 时，替换第 4–10 步的逐镜生成/合成）

> **标准链路（CV-529）**：`W1 写 HTML → W2 三帧预览 → W3 逐镜 web_render_shot（必做）→ W4 声音（旁白先定稿 → BGM）→ W5 web_render_timeline 一次拼片混音交付 → W6 只探 deliver/final.mp4`。**W3 不能跳过**：分镜托盘里的逐镜片段、版本链、封面与评审大图只由 `web_render_shot` 产生；`web_render_timeline` 只复用/补渲并拼成片、写交付卡，**不把逐镜 mp4 落画布、不绑托盘**。**返工环**：改某镜 → W1（覆盖同 id）→ W2 → W3（该镜新版本）→ W5（其余镜复用、重拼重混）。顺序不要反：先 W5 再补 W3 会因 timeline 不写渲染指纹而重渲该镜。

| 步 | 产出物 | 主用工具 | 本步该读的分册（相对 skill 根） | 门禁 | 完成信号 | 阶段 |
|---|---|---|---|---|---|---|
| W1 逐镜 HTML | `<项目>/web-native/<shotId>/index.html` | `web_write_shot_html` | `references/web-native-authoring.md` §1 · `references/tool-contracts.md` §2 | 已落地；shotId 逐字等于故事板镜号 | 预检回执 + WN 通过 | S2 |
| W2 三帧预览 | 预览确认（用户看构图） | `web_preview_open` | `references/tool-contracts.md` §2 | 该镜 HTML 已写 | 预览回执（免计次） | S2 |
| W3 定稿渲染（必做） | 该镜 mp4 + 画布节点（绑分镜卡，进分镜托盘）+ 版本链 + 封面/评审大图 | `web_render_shot` | `references/web-native-authoring.md` §7 · `references/tool-contracts.md` §2 | 预览确认后直接 `quality:"high"`（缺省 high）；**不可跳过**（跳过 ⇒ 托盘无片段、无版本链） | 渲染回执 + 评审拼版图 + 已绑分镜托盘 | S2 |
| W4 声音 | 旁白 / BGM 节点 | `tts_narration` · `music_generation` · `cut_audio` | `references/tool-contracts.md` §3 · `references/structure-patterns.md` §4 | 旁白先定稿再合成；BGM 按成片时长生成、超长先裁（不短于成片） | 节点回执 + 音频路径 | S3 |
| W5 成片合成 | `deliver/final.mp4` + `card.json` + 成片节点 | `web_render_timeline` | `references/web-native-authoring.md` §7 · `references/tool-contracts.md` §3 | W3 已逐镜渲过（复用不重渲）；镜头齐 + 旁白/BGM 定稿；缺省 high 自动升级草稿镜；定稿后只调一次 | 交付回执 | S4 |
| W6 成片探测 | 技术参数核对 | `media_probe` | `references/tool-contracts.md` §3 | 只对 `deliver/final.mp4` 探一次（不逐个探中间件） | 探针回执 | S4 |

> 知识型走两条链（主链或 web-native）时，§00 的 `memoryPoint` / `structure` / `keyPoints` 与 §03 旁白密度按 `references/screenplay.md` 的「内容密度硬指标」执行；`write_storyboard` 回执的「内容密度体检」只提示、不阻断，缺项顺手补一轮即可。
