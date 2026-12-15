# 工具链分册 · 阶段一：澄清 / 故事板 / 参考素材（toolchain-storyboard）

> P1-3 拆分：阶段一分册 —— 参考素材登记、拆解参考片、意图卡 / 故事板 / 资产库 / 系列。
> 契约速查看 `tool-contracts.md` §1；底座见 `toolchain.md`；落地前**不要**读 shots / voice / assemble。

## 参考素材登记（REQ-037/CV-405，用户回看自己参考的唯一账面）

**为什么**：用户上传 / 发链接给的参考素材，过去只在对话里存在——画布落了也看不见（静默落卡）、故事板不登记，用户想回看时「没地方看」（2026-11-03 实测立项）。三条口径：

1. **凡用户提供的参考素材，一律登记进故事板 §07**：`write_storyboard` 的 `assets` 段写 `{"name":"<素材名>","type":"image|video|audio|text","status":"ready","ref":{"kind":"canvasNode","id":"<画布节点id>"},"source":"user"}`。链接下载（`download_video`）与上传附件的画布节点都已就位，登记只是写一条引用；**口述的文字参考先落便签节点（`write_note`）再引用**。漏登 = 用户在故事板找不到自己给的素材。
2. **节点已标参考身份的直接引用**：`download_video` 产物与上传图片自动带 `isReference`，`list_references` / 素材托盘能查到节点 id，不要凭记忆手写 id。
3. **§07 是引用不是副本**：不要把素材内容抄进 §07，也不要为登记重传文件；素材本身永远以画布节点为唯一事实源。

> **展示侧（CV-458，2026-11-10）**：故事板 §00 之后新增「参考素材」专节，自动渲染 §07 中 `source:"user"` 且未 waived 的条目 —— 图片点开大图、视频 / 音频直接播放、文字展开阅读。你只管按口径 1 登记，展示不需要（也无法）由你控制；`waived` 的不出卡片，空着就显示登记引导。
>
> **登记兜底（CV-459，2026-11-10）**：上传附件落盘（开始创作 / 落进画布）的同一拍，**Host 已自动登记进 §07**（`register-user-refs` 路由），且 agent 重传 / 清空 `assets` 段都冲不掉这些条目。所以：**上传类附件不要再重复登记**（写 §07 前先看现值，同 assetFile 的在册即跳过）；你仍要登记的只剩**口述的文字参考**（口径 1 的便签路径）。

## 拆解参考片（复刻线：先落盘 → 探针 → 证据网格 → 回核 → 落库）

| 工具 | 用途 | 关键参数 |
|---|---|---|
| verify_teardown | **拆解回核**（REQ-036 复刻提效批三，B3）：用 ffmpeg 低帧率抽帧实测参考视频的画面切换点，与拆解表段起点做机器比对 —— matched（报实测时刻与偏差）/ unmatched（边界可疑）/ extraSwitches（疑似漏段）。纪律：拆解表落定后、进映射前必须过一遍，unmatched 不进映射（自评 verified 不算证据） | videoPath（参考视频绝对路径）、segments（[{label,startSec,endSec}]，≥2 段）、tolerance?（匹配窗口秒，缺省 1.0） |
| teardown_store | **拆解落库**（REQ-036 复刻提效批四，C4 后半）：把回核通过的拆解表按参考视频指纹（文件名+字节数）存进宿主级跨项目目录 —— 换会话 / 换 project dir 不再蒸发（甜品会话实测：v1 拆对的段落 v2 全部重拆还拆错）。三动作：`save`（回核通过后落库）/ `load`（**拆解前先查**，命中即核对复用、禁止整表重拆）/ `list`。复用不等于盲用：取回后仍要 verify_teardown 对版 | action（save/load/list）、videoPath（save/load 必传，绝对路径）、segments?（save 必传，≥2 段）、note?（一句话沉淀，load 时随拆解取回） |
| media_probe | **媒体探针**（REQ-036 C3，CV-397）：一条命令摸清本地媒体真实参数——时长（秒）/ 分辨率 / fps / 音轨数 / 容器 / **综合响度 LUFS**。拆解表头部真值与响度对齐的硬数据都从这来（请求 5s 实测 5.167s 一类声明值偏差，先探再填）；复刻片响度对齐 = 参考片渲前探一次、成片渲后对 `report.loudnessLufs`，差 >2 LUFS 调音量重渲。**不要临场拼 ffmpeg 命令——本工具是唯一入口** | videoPath（媒体文件绝对路径，音频同样可探） |
| evidence_grid | **证据网格**（REQ-036 C2，CV-398）：一次调用产出参考视频「时间标注网格图 + 结构化清单 + 实测画面切换点」，每格烧录实测时间戳、切点所在格红框标记。**拆解首选——替代 inspect_image 逐帧轮询**：缺省整片 1s/格概览，红框密集段二次调用传 `passes` 密采（interval 0.1–0.3s/格）。与 verify_teardown 分工：本工具是**拆解证据**（看切点填表），verify_teardown 是**回核校验**（表填完后机器比对边界） | videoPath（参考视频绝对路径）、passes?（[{start,end,interval}] 秒）、columns?（网格列数，缺省 4）、transcriptPath?（ASR 词级转写 JSON 绝对路径，提供时每格叠台词词标签） |
| download_video | **参考视频落盘**（REQ-036 C1，CV-399；CV-405 起产物自动标参考）：抖音 / B站 / YouTube 白名单链接 → yt-dlp 下载，产物落画布素材区（画布视频节点 + assetPath）并**自动标为参考素材**（`referenceRole:"source"`，素材托盘可见、可直接引用），assetPath 直接喂 media_probe / evidence_grid / verify_teardown 抽帧链路。用户发链接说「复刻这条 / 拆解这条」**先调它落盘再进拆解**，不要让用户自己导出文件。边界（如实转告）：登录态 / 会员内容 / 直播流 / 白名单外站点不支持，让用户自备文件；首次调用按需下载 yt-dlp 组件（版本钉死 + sha256 复检，约 30MB 一次，之后复用） |

**收集层自愈手册（download_video 报错时按序执行，2026-11-08 真机自愈链沉淀）**：
① 组件下载失败（GitHub 直连慢/挂）→ 先探系统代理：`scutil --proxy`（macOS）看 HTTPProxy 端口 → 有代理就 `curl -sSL --max-time 120 -x http://127.0.0.1:<port> -o /tmp/yt-dlp_macos <报错原文里的下载 URL>`；无代理试镜像前缀 `https://ghfast.top/<原 URL>`。
② `shasum -a 256` 对照报错文案里的 sha256 → 一致才 `chmod +x`。
③ 放置路径**抄报错文案原文**（沙箱与宿主的 HOME/DSH_HOME 可能不同，别用自己 shell 的 ~ 推算）→ `mkdir -p <dir> && cp /tmp/yt-dlp_macos <binaryPath> && chmod +x <binaryPath>` → `<binaryPath> --version` 应输出版本号。
④ 重发 download_video。组件就绪后视频本体下载失败（B站风控）→ 换 `.mp4` 转码参数重试一次，仍败则让用户自备文件（登录态/会员内容是硬边界）。 url（视频页链接，含抖音/B站短链）、expectedDurationSec?（期望时长校验，防错下成图集 / 短预告 / 合集） |

| 工具 | 用途 | 关键参数 |
|---|---|---|
| video2vl | **视频理解**（Qwen3-VL，CV-230）：按时间轴 / 逐镜头描述景别、机位运动、节奏、主体动作。用于拆解**参考片**、把已生成的镜头复述成文字以便写下一镜、核对成片运镜。⚠️ **要做分镜拆解就什么都别传 `prompt`** —— 缺省 `mode:'shot-breakdown'` 会用**后端同事调优过的官方模板**（角色设定 + 九项字段 + 「直接输出、不要注释」收口），**自己重写模板必然漏项改味**；只有问**别的**问题时才传 `mode:'free'` + `prompt`（原样发出） | video（**句柄**：同 image2vl 的 filename 纪律，产物名必 500；画布视频节点用 `@ref[显示名]` 最省事）、mode?（缺省 `shot-breakdown`）、prompt?（shot-breakdown 下是**可选的一句额外关注点**；free 下**必填**）、systemPrompt?。⚠️ 与「右键拆分视频」的帧图**不是二选一**：要参考**画面**用帧图，要参考**运镜/节奏/时长分配**用它；耗时按片长增长（实测 1.65MB 片 16.7s），且占用后端单任务槽位 |

## 阶段一工具表（澄清 / 意图卡 / 故事板 / 资产 / 系列）

| 工具 | 用途 | 关键参数 |
| --- | --- | --- |
| ask_user_choice | 点选式提问（澄清阶段必用） | question、options[]（推荐项加「（推荐）」）、allowFreeText?（缺省开启自由输入框，false 隐藏）、multiSelect?（true 为多选，答案以「、」拼接） |
| confirm_intent_card | **一次性字段级意图卡**（2026-11-05，阶段一唯一打断；细则见 `references/intent-card.md`） | `fields`（JSON 字符串，1–12 项：key/label/value/source/reason?/confidence?/kind?）、`question?`；五段分区 explicit / inferred / conflict / needsUser / defaults，卡片逐字段可编辑、一次提交。答案以 JSON 字符串回流；放手跑不弹卡、超时按默认值继续 |
| submit_keyframes_for_approval | 关键帧提交确认（**REQ-022 后唯一的对话流审批门**）（**条件门**：仅当本镜逐镜出图（按需、默认不出）实际产出过关键帧时才提交；一张都没出则跳过直接进第 9 步） | summary? |
| write_script | 产出结构化文案（对白/字幕/BGM/SFX 说明）落到「文案」节点 | script（markdown） |
| write_note | **过程便签**（REQ-036 复刻提效批三）：把中间成果落成画布 sticky 卡（拆解表 / 映射草案 / 素材清单 / 待定项与风险），用户可见可改；`list_references` 的 `notes` 会把它读回来，下一阶段不必重新推理上一轮结论。**与 write_script 的区别**：后者是成片文案（受故事板落地闸约束、被 compose 当 scriptId 消费），本工具不参与渲染、不受任何闸约束、随时可写。复刻流程的拆解检查点**必须**用它 | title（短标题 ≤20 字）、text（正文，一行一条便于对照）、anchorNodeId?（锚到哪个节点右侧）、sourceIds?（血缘） |
| list_library_assets | **列资产库**（P1-2，2026-10-26，只读）：拿 `lib:<id>` 句柄。要复用角色的定妆照、场景概念图、或**音色锚**时先调它——`refaudio: "lib:<id>"` 是目前跨会话复用同一音色的唯一可靠手段（资产库有人能改名/试听/删除，比自建音色槽稳） | category?（character / scene / prop / group / voice；`voice` = 音色）、q?（关键词：名称/描述/标签）、limit?（缺省 50，截断时 `truncated=true`——看到 true 说明还有更多，别当成全部） |
| add_to_library | **画布节点入库**（P1-2，2026-10-26）：把画布上已有的音频/图片节点存成资产条目（媒体**真拷贝**进库目录，不是只记一行元数据）。典型用法：造好一条中性音色锚 → `add_to_library(nodeId, category="voice", name="音色锚 · 女主")` → 之后每段都 `refaudio: "lib:<id>"`。⚠️ **视频不能入库**（正路是画布引用 + 抽帧） | nodeId（画布节点 id，**真实存在**）、category（character / scene / prop / group / voice）、name（条目名，同名会冲突并指路）、description?（人读的描述：外形/音色特征）、tags?、aliases? |
| write_storyboard | **拍摄定稿**（REQ-022）：产出 `storyboard.json` 全片规划（SSOT，九节）。**只写 JSON、不落画布**；重复调用属**分节合并**——传哪节替换哪节，没传的保留现值（要清空须显式传空内容；整体重写 = 九节全传，旧内容自动存为一版）。落画布由用户在「拍摄定稿」覆盖层点「确认落地」（原子批上线后可用）。**CV-510 落地后改分镜**：整体重写在 `executing` 态被拒（会指路 patch）；局部改一个镜头传 `mode:"patch"` + `patch`（JSON：`{"shotId":"S1-Sh1","shot":{...白名单字段}}`，白名单含 duration/visual/promptEn/audio/narrationRef/facesVisible/acceptance/segments，另可改 §07 素材 status）。patch 不重新落地、不增删镜头、不动已生成片段，修订留痕进 `landed.amendments`。**一镜多段**：把 shot 的 `segments` 改成 `[{"index":0,"duration":9},{"index":1,"duration":9}]`（duration 自动=各段之和），再按段序生成视频（`video_generate`/`video_composite` 传 `segmentIndex`），最后 `compose_video` 用 `clipIds` 按段序拼接；同镜位异段互不取代 |
| layout_table | **项目级布局坐标表**（shotcraft 本地化 P0-a，2026-10-25）：`layout.json` 存命名矩形（画布百分比、x/y 中心语义），把「表盘区 / 左栏 / 字幕带 / 安全边」一次量清、全片复用。**工作台不是渲染输入**：返回可粘的 `box` 片段，必须展开进 manifest（`render_composition` 不读 layout.json） | action（read / write / clear）、name?、rect?{x,y,w,h}、note? |
| adopt_canvas_as_storyboard | **老项目迁移**（故事板强约束 L4，2026-10-25）：从画布上已有的分镜卡反推 §04 骨架（scene·shot 号 / 时长 / 运镜 / 视觉 / 声音 / 英文 prompt），用项目预置补 `meta`，落 `storyboard.json` 并返回**剩余阻断项**。只还原卡上真有的事实；**不落画布**、不覆盖已落地项目。用于「故事板强制之前就落了画布、缺 storyboard.json」的老项目 | （无参数） | title?、meta?、creative?、visual?、storyboard?、narration?、characters?、sound?、facts?、assets?、constraints?（各为 **JSON 字符串**；首稿建议至少 title+meta+creative+visual）、**awaitingLanding?**（收尾笔必传 `true`：落地阻断项清零后 Host 结束回合、交权给覆盖层；中间笔不传） |
| series_manage | **剧集管理**（3.1，短剧 episodic）：系列登记与集绑定——**集 = 项目**，本工具只维护注册表级 `series.json`（有序索引 + 每集前情提要 recap ≤2000 字）。`create` 新建系列 / `list` 列全部 / `upsert_episode` 把**当前项目**登记为第 N 集并写 recap（episodeNo 系列内唯一，重跑 = 改登记，缺省不改）。流程：新集开工前 `episode_brief`，本集收尾时 `upsert_episode` 登记本集 recap | action、title?、seriesId?、episodeNo?、recap? |
| episode_brief | **前情上下文**（3.1）：装配新集开工上下文——系列名、本集定位、**前 N 集 recap**（缺省近 2 集）与库内角色资产（name + `lib:` 句柄 + 描述，cap 12）。**只读装配**：把 recap 写进本集澄清/剧本上下文、角色一致性用 `lib:` 句柄走 @ref / 物化；第一集无前情是正常态 | seriesId、episodeNo、previousCount?（缺省 2 上限 5） |
| list_references | 列出当前项目参考素材（REQ-037/CV-406 起图片/视频/音频/文本四类，每项带 `kind`；视频参考典型 = download_video 产物）与**一致性资产卡**供 `@ref[显示名]` 引用；返回 `references` / `assets` / `notes` 三段；**失效参考默认不列**（`includeRetired=true` 连同失效一并读出，带 `status`） | includeRetired? |