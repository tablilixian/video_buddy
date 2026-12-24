# Canvas Studio 媒体生成工具文档

> **唯一权威**：`src/host-tools.ts` 中每个 `defineTool` 的 `description` + `parameters`
> ——那正是模型实际读到的东西。本页是**人工可读的镜像**，与代码不一致时以代码为准。
>
> 本文档已按 **2026-09-11 工具收敛**重写：`inpaint` / `style_transfer` / `storyboard_generate` /
> `storyboard_split` 四个工具已从注册表**删除**（连带后端端点与分支代码），`deduction` 早在
> 2026-08 就已移除。详见文末「2026-09-11 工具收敛」。

约定：`canvas-studio/src/` 为源码，`lib/` 为编译产物。
后端 API 基址：`http://117.50.108.73:8082`（可被 `CANVAS_STUDIO_DRAMA_API_BASE` 环境变量覆盖）。

---

## 目录

- [核心规则：所有图片必须先上传](#核心规则所有图片必须先上传)
- [工具总览](#工具总览)
- [工具详情](#工具详情)
- [公共输出 schema](#公共输出-schema)
- [跨工具串联：完整流程](#跨工具串联完整流程)
- [2026-09-11 工具收敛](#2026-09-11-工具收敛)
- [已修复问题清单](#已修复问题清单)
- [验证清单](#验证清单)

---

## 核心规则：所有图片必须先上传

**所有需要图片作为输入的工具，都只能接受 `filename`（已上传到 Drama Backend 的服务器文件名），不能直接传图片 URL。**

1. 用 `image_generate` 生图 → 得到图片 URL
2. 用 `upload_image` 上传到 Drama Backend → 得到服务器文件名
3. 用 `filename` 传给下游工具

**三个容易踩的点（2026-09-10 实测补充）**

- **上传已迁三段式（迁移 2026-11-22）**：`presign → PUT upload_url → complete` 返回 **asset_id**（句柄语义从文件名换成 asset_id，见 docs/api.md §4）；
  `{name, subfolder, type}`，**`name` 就是下游工具要传的文件名**（如 `ref-8e6fce70.png`）。
  调用时只传 `name`，不要拼 `subfolder` 前缀。
- **参考图必须是有意义的真实尺寸图**：拿 1×1 像素 / 几百字节的占位图当参考图，后端
  会返回笼统 500（**不是**接口不可用）。这条是 2026-09-10 那轮「带文件端点全挂」误判的根因，
  排查接口时务必先确认素材本身正常。
- **大文件上传偶发连接重置**：约 1MB 的图上传时出现过 `socket hang up`，重试即成功；
  314KB / 550KB 未复现。生产侧上传建议保留重试。

> 完整端点契约、必填性与耗时基线见 [`api.md`](./api.md) 与
> [`api-probe/archive/2026-09-10-file-endpoint-recheck.md`](api-probe/archive/2026-09-10-file-endpoint-recheck.md)。

---

## 工具总览

注册给模型的工具**共 69 个** = **68 个真实工具**（下表）+ **1 个占位工具**（见本节末；CV-271 起 `tts_voiceover` 转正为真实工具，占位只剩 `subtitle_burn`）。数量由 `tests/tool-registry.test.mjs` 的 `EXPECTED_TOOL_COUNT` 钉死（CV-445：46 → 48；2026-11-05 故事板提速 B1：48 → 49；CV-448：49 → 50；CV-463 / R9-P1b / R11-B3 三批补登至 54：`list_templates`、`validate_manifest`、`patch_spec_section`；REQ-041 第 2 批（2026-11-25）54 → 55：`rerender_segment`；REQ-041 F6（2026-11-26）55 → 56：`patch_segment_tracks`；卡片体系批 2（CV-493）56 → 57：`list_cards`）。；CV-500/T-25（2026-12-01）57 → 61：web-native 四工具 `web_write_shot_html` / `web_render_shot` / `web_render_timeline` / `web_preview_open`；2026-12-05 61 → 62：真人音色模板发现 `list_voice_templates`；2026-12-16 R3/R4 62 → 64：`download_image`、`web_attach_shot_asset`；2026-12-19 CV-534 64 → 65：按用户明确要求追加阶段额度 `extend_stage_budget`；2026-12-24 P5 `cut_video` 65 → 66；2026-12-24 站点资源提取 66 → 69：`site_probe` / `download_site_video` / `video_contact_sheet`）。

### A. 后端生成 / 分析类（16 个）

| 工具名 | 产物 | 对应后端端点 | 备注 |
|--------|------|------------|------|
| `image_generate` | image | `txt2image` / `image2image`（带参考图时） | 画风写进 prompt（0.7.0 对拍：style 参数随 txt2imageanime 端点退役） |
| `image_generate_withtxt` | image | `txt2image_withtxt` | **文字渲染特化**（Qwen Image 2.1，CV-270）：prompt 含**待显示的文字**（片名 / 海报字 / 标语）时用它，纯文生无参考图槽位；R-P1-03 起与 `image_generate` 在纯文生图上等价（Host 按提示词现算端点，无字图自动降级 Krea2）；产物 `Qwen_image_2.1_*` 前缀，实测约 20s |
| `character_generate` | image | `image2character` | 角色设计图 → 多视角立绘（不建卡） |
| `character_sheet` | 资产卡 | `image2character` | 白底四视图拼图整图，一致性唯一锚点 |
| `image2vl` | text | `image2vl` | 直调视觉模型分析画面 |
| `video2vl` | text | `video2vl` | **视频理解**（Qwen3-VL，CV-230）：按时间轴逐镜头描述运镜 / 景别 / 节奏 / 主体动作 |
| `asr2txt` | text + 落盘 JSON | `asr2txt` | **语音转写**（CV-448）：音频 / 视频 → 文字，词级转写 JSON 落盘供 `evidence_grid.transcriptPath` 直食；99 语种、中文一般、**不支持方言** |
| `qc_shot` | text | `image2vl` | 逐镜一致性质检，结论写回画布节点 |
| `upload_image` | filename | `upload` | **唯一上传端点**。**仅图片**（CV-2026-11-10 香水样本 P2-3）：mp4 / mp3 等非图片**硬拒**并回执指路 `attach_canvas_asset`；本工具**只上传、不创建画布节点** |
| `download_image` | **外部图片链接 → 项目资产 + 画布参考节点**（2026-12-16 · R3）：SSRF 护栏（拒环回/私网/链路本地/云元数据）、32MB / 4min、魔数校验（png/jpg/webp/gif/bmp；svg/未知拒收）、`saveLocalAssetBytes` 落盘；返回 `nodeId` / `localPath` / `url` / 尺寸，不花钱不依赖后端 |
| `video_generate` | video | `image2videofl2va`（**恒定**，CV-269 拆分） | H3 路线；`provider=fal` 走 fal MiniMax H3 |
| `video_composite` | video | `image2videoref2va`（**恒定**，CV-269 拆分） | H3 路线；多参考 + 参考视频 / 参考音频 |
| `video_rerender` | video | 同该节点原工具（`fl2va` / `ref2va`） | **同参数升档重出**：只换 `resolution`、提示词零改动、原址覆盖（见 §A9.1） |
| `music_generation` | audio | `txt2audio` | Yue2 工作流；后端有偶发 500，工具自动重试 |
| `tts_voiceover` | audio | `txt2speech` | **配音生成**（VoxCPM2，CV-271 占位升真）：`instruct_prompt` 声音设计自然语言写（30 语种 + 9 方言）；**时长由文本决定**；产物实测 mp3 |
| `tts_narration` | audio | `txt2speech` × N（内部串行） | **多段旁白批量合成 + 帧级排期**（P1-1，2026-10-26）：一次调用合成 N 段并**由代码算好 `audio.voiceOver[]` 的帧号**。音色锚由参数形状强制成立——不传 `voice.refaudio` 就自动拿第一段当锚，后段全部克隆它。**逐句绑镜**：`lines[k].shotRef`（D-08，2026-11-24）——整批 ref 在任何一段合成之前统一校验，写错当批报错、不花钱。不是事务：中途失败时前 k-1 段已花额度，报错列出已完成节点（不要整批重跑） |

### B. 本地媒体处理（6 个，不调后端）

| 工具名 | 产物 | 实现 |
|--------|------|------|
| `extract_last_frame` | image | 本地 ffmpeg 抽真实末帧，供 `shotTransition=chain` 链帧 |
| `compose_video` | video | 本地 ffmpeg 拼接 + BGM 混音 + 统一调色，产出成片 |
| `render_composition` | video | **代码驱动合成**（REQ-034）：按 manifest 在**客户端**渲染字幕卡/数据卡/转场/图文幻灯片成 H.264 成片（Remotion `renderMediaOnWeb`），宿主只落盘 + 探测真值 + 混音，返回结构与 `compose_video` 相同 |
| `rerender_segment` | video | **单段重渲**（REQ-041 第 2 批，N1）：只把**这一屏**重渲并发布段产物（`deliver/segments/<id>.mp4` + `assets/seg-<id>.mp4` + 带声副本 `seg-<id>-voice.mp4`），其余段文件与 URL 一个不动。定位 `shotNodeId` / `segmentId` 二选一；**不改 spec**（改 spec 走 `patch_spec_section`）。结构性改动（拆屏 / 增删屏）不归它 |
| `cut_audio` | audio | 本地 ffmpeg 裁切音频区间（BUG-002），产物落新音频节点 |
| `cut_video` | video | **视频裁剪**（P5，2026-12-24，`src/video-cut.ts` + `src/host-tools-video-cut.ts`）：本地 ffmpeg 重编码（libx264 veryfast + AAC）裁 `[start, end)` 落新视频节点，`generationPrompt {source, start, end}`，不花积分 |

### C. 画布 / 流程管控（16 个，不调后端）

| 工具名 | 用途 |
|--------|------|
| `attach_canvas_asset` | **本地现成产物 → 画布节点**（2026-11-10 香水样本 P0-2，落 `src/host-tools-canvas-asset.ts` 工厂 + `src/canvas-asset-attach.ts` 判据）：把**已经存在**的产物（上一轮合成好的成片 / 手写脚本产出的 mp4 / 用户现成素材）一步挂上画布——`saveLocalAssetBytes` 落项目资产（进资产账）+ `appendCanvasNode`（`writeCanvas` 写口的追加面，入队 + merge-protect）建同源节点。扩展名分类（`classifyFile`）+ **魔数复核**（防 `.png` 里装 mp4）+ 分类型体积上限；显式 `kind` 与扩展名不一致即拒收。`duration` 缺省由 `probeMediaInfo` 实测；`asReference=true` 才进素材托盘与 §07。**存在理由**：本场会话给「用户想看的草稿是本地 mp4」这件事**没有合规工具**，模型于是手写 manifest 被拒 → `node -e` 直改 `canvas.json`（绕开合并保护与资产账）。工具名同时登记在 `asset-capture.ts` 的 `WORKFLOW_TOOLS`（结算触发 `reloadCanvas`，漏登记 = 落盘了画布不刷新） |
| `list_shots` | 镜头清单（节点 id / 分镜卡 / 版本号 / 状态 / 时长） |
| `list_references` | 参考托盘 + 一致性资产卡 + 画布文本节点（三段返回） |
| `look_card` | **Look 卡**（CV-157）：把澄清第 ② 步的 5 项 tokens 冻结成 `role=style` 资产卡，逐镜逐字节注入 |
| `write_script` | 文案落画布「文案」节点（供 `compose_video` 作 `scriptId`） |
| `write_note` | **过程便签**（REQ-036 复刻提效批三）：把中间成果落成画布 `sticky` 卡（拆解表 / 映射草案 / 素材清单 / 待定项），参数 `title`（≤20 字）+ `text` + `anchorNodeId?`（锚到哪个节点右侧）+ `sourceIds?`（血缘）。`list_references` 的 `notes` 会把它读回来（下一阶段不必重新推理）。**与 `write_script` 的区别**：后者是成片文案（受故事板落地闸、被 compose 当 scriptId 消费），本工具不参与渲染、不受任何闸约束 |
| `layout_table` | **项目级布局坐标表**（shotcraft 本地化 P0-a，2026-10-25）：`layout.json` 存命名矩形（画布百分比、x/y 中心语义），一次量清「表盘区 / 左栏 / 字幕带 / 安全边」全片复用。`action`: read / write / clear。**工作台不是渲染输入** —— 返回可粘的 `box` 片段，须展开进 manifest |
| `write_storyboard` | **拍摄定稿**（REQ-022 / CV-293）：产出 `storyboard.json` 全片规划（SSOT，九节）。**只写 JSON 不落画布**；落画布由用户在「拍摄定稿」覆盖层点「确认落地」 |
| `adopt_canvas_as_storyboard` | **老项目迁移**（故事板强约束 L4，2026-10-25）：从画布上已有的分镜卡反推 §04 骨架（scene·shot 号 / 时长 / 运镜 / 视觉 / 声音 / 英文 prompt），用项目预置补 `meta`，落 `storyboard.json` 并返回**剩余阻断项**。只还原卡上真有的事实（§02 视觉规范 / §05 角色 / §03 旁白原文拿不到）；**不落画布**，不覆盖已落地项目 |
| `list_library_assets` | **列资产库**（P1-2，2026-10-26，只读）：拿 `lib:<id>` 句柄。复用角色定妆照 / 场景图 / **音色锚**前先调它；`category?`（character / scene / prop / group / voice）、`q?`、`limit?`（截断时 `truncated=true`） |
| `list_voice_templates` | **真人音色模板发现**（2026-12-05，只读）：列 `docs/voice-templates/` 的 89 条 CC0 / Apache-2.0 真人样本（38 语言 × 性别 × 年龄；含印度次大陆 / 中东 / 高加索扩展），支持 `lang` / `gender` / `age` 过滤，回执带**绝对路径**与落地三步（`attach_canvas_asset` → `add_to_library` → `refaudio: "lib:<id>"`）。商业成片唯一合规的音色锚来源；Edge 合成音只供试听。实现层 `src/host-tools-voice.ts` + `src/voice-templates.ts` |
| `add_to_library` | **画布节点入库**（P1-2，2026-10-26）：把音频 / 图片节点存成资产条目（媒体真拷贝进库目录）。音色锚的标准落地：`add_to_library(nodeId, category="voice", name="音色锚 · 女主")` → 之后 `refaudio: "lib:<id>"`。视频不能入库 |
| `ask_user_choice` | 点选式提问卡片（人在回路） |
| `extend_stage_budget` | **按用户明确要求追加阶段额度**（2026-12-19，控制类不计次）：阶段额度已打满且用户已明确表态要继续（如"继续搜索""继续读取"）时调用，`userQuote` 逐字引用用户最近消息里的原话（Host 对照真人消息核对，对不上拒收并提示改走 `ask_user_choice`）。成功后本阶段 +4 次（每阶段一次，与 `ask_user_choice` 通道共用机会；S1 墙钟超时同时重置墙钟）；工具行（B 档「追加额度」）带用户原话，作为用户授权记录 |
| `confirm_intent_card` | **一次性字段级意图卡**（提速方案 B1）：阶段一 confirm 模式唯一一次打断。五段分区（explicit / inferred / conflict / needsUser / defaults）一次提交，答案以 JSON 字符串经既有 `answer` 路由回流。首屏只展开 needsUser / inferred，其余收进「已裁决明细」（显式与缺省只读、冲突可改）；`choice` 字段可传 1–8 条 `options`，客户端渲染成可点选 chip，点「改」后也能自由输入。auto 模式不弹卡不等待，直接返回默认值意图卡并要求把假设写进 `write_note`。细则见 `skills/canvas-studio-creation/references/intent-card.md` |
| `submit_keyframes_for_approval` | 关键帧审批门禁 |

> **已下线留档（不在上表）**：`write_screenplay` / `submit_screenplay_for_approval` / `submit_storyboard_for_approval`
> 随 REQ-022（剧本门与分镜审批门退役，只保留关键帧确认）从注册表删除；历史画布卡仍带这些
> `toolName`（`tests/legacy-node-tools.test.mjs` 守卫），skill 正文提及它们属历史记录
> （`skill-tool-refs` 组 3 豁免）。

> 审批门禁的实际拦截由各工具 execute 里的 `assertApprovalAllowed`（`host-tools.ts`）实现，判定统一收口在
> `approval-gate.ts` 的两张表：`FORMAL_TOOLS`（8 个正式产出工具，`drafting` 态拦截：video_generate /
> video_composite / compose_video / extract_last_frame / character_sheet / qc_shot / music_generation /
> tts_voiceover）与 `PRODUCING_TOOLS`（在 FORMAL 之外加 image_generate / image_generate_withtxt /
> character_generate 等三个图片类工具，审阅态也拦）；是否绑定分镜卡（`shotBound`）还会区分
> 逐镜关键帧与 Look 图的放行口径。工作流三审态（script_review / awaiting_approval / keyframe_review）
> 各有定向拒绝文案（`REVIEW_MESSAGES`）。

### C2. 本地媒体 / 复刻工具（22 个，不调后端）

| 工具名 | 用途 |
|--------|------|
| `inspect_image` | **像素级图像分析**（CV-362，零外部依赖，只支持 PNG）：`mode:"profile"`（尺寸/位深/色彩类型）/ `mode:"bbox-dark"\|"bbox-bright"`（亮度阈值包围盒，返回像素范围 + **画布百分比中心与宽高**，与 `render_composition` 的 box 同口径）/ `mode:"colors"`（量化主色 top-N）。实现：`src/inspect-image.ts` 纯函数层（node:zlib 手解 PNG：colorType 0/2/3/4/6、bitDepth 1/2/4/8/16、行滤波 0-4；JPG/WEBP/隔行显式报错）。背景：真机复盘发现环境无 PIL/ImageMagick、agent 手写 8 个 PNG 解码脚本烧 25 分钟（session-postmortem-2026-10-23）——本工具是**唯一像素真值来源**，禁止再手写解码脚本 |
| `image_crop` | **拼贴/精灵图裁切**（REQ-036 复刻提效批二）：从整图裁出子图落为**项目资产**（返回 `assetFile` + 绝对路径 + 资产 URL）。`grid`（rows/cols/row/col，**从 1 起**，拼贴首选）与 `rect`（x/y 是**左上角**像素 + w/h）二选一；越界**显式报错**并给源尺寸与最大可用宽高（ffmpeg 的 crop 会静默收进画面，产物「成功」但内容是错的）。返回自带**自证数字**：尺寸 / 四边平均色 / 主色 top3 / 8×4 亮度字符图 —— 读图给语义（`read_image` 看产物图），「裁对了没有」以这组可复算数字为准（语义看图只判内容，不判像素边界）。治「拼贴图每格都要独立素材」：上一轮模型自写 52 次 PIL 脚本（占 28% 模型时间）且产物无血缘 |
| `image_matting` | **纯色底抠透明底**（CV-394，REQ-036 复刻复盘批，内置 ffmpeg colorkey）：把白底/纯色底的产品图、logo、精灵图转成**真 alpha PNG**（产物 `<原名>-alpha.png` 落同目录，image 轨直接引用）。参数：`filePath`（源图绝对路径）+ `key`（white/black/green/magenta/#RRGGBB，缺省 white）+ `similarity`（抠取宽度 0–1，缺省 0.28）+ `blend`（边缘羽化 0–1，缺省 0.12）。标准链路：生图提示词固定「纯白背景」→ 本工具 → inspect_image `mode:"profile"` 核对 colorType=6。背景：生图模型不吐 alpha、伪透明拼贴在成片留棋盘格残边（甜品复刻会话实测）；边界 = 只抠**单一底色**，毛发级软边等后端 matting 端点 |
| `import_csv` | **CSV 导入**（4.2，六大体裁路线）：CSV 文本 → chart 轨可用的 `{labels, values}` 建议。分隔符自动嗅探（`,` / `;` / Tab）、RFC4180-lite 引号包裹、混用行界；数值收口认千分位与 `%`（按比例 ÷100），**文本列不会被猜成数字**。返回行数 / 表头 / 每列数值占比 / 建议 label·value 列与数组，原样写进 chart 轨（超 32 行先截断或聚合）。纯本地解析零后端槽位；只做结构化不加工数据 |
| `series_manage` | **剧集管理**（3.1，六大体裁路线）：系列登记与集绑定（`series.json`，与 groups.json 同款独立文件）。**集 = 项目**：一集就是一个普通项目，本工具只存有序索引 + 每集 recap（≤2000 字）。`create` / `list` / `upsert_episode`（绑定当前项目，episodeNo 系列内唯一） |
| `episode_brief` | **前情上下文**（3.1）：新集开工上下文只读装配——前 N 集 recap（缺省近 2）+ 库内角色资产 `lib:` 句柄清单；把 recap 写进本集澄清/剧本、角色一致性走 @ref / 物化 |
| `verify_teardown` | **拆解回核**（REQ-036 复刻提效批三，B3）：ffmpeg 低帧率抽帧（2fps、16×16 均色）实测参考视频的画面切换点，与拆解表段起点 ±tolerance 秒贪心匹配。三态：matched（报实测切换时刻与偏差，>0.3s 提示校准起点）/ unmatched（窗口内无切换，边界可疑）/ extraSwitches（实测有切换但表里没有，疑似漏段/漏镜）。算法纯函数层在 `src/teardown-verify.ts`（与 IO 分离可单测）。纪律：拆解表落定后、进映射前必须过一遍，unmatched 不进映射 —— 甜品会话 v2 拆解自标 verified 但归段错误整片返工的教训 |
| `teardown_store` | **拆解落库**（REQ-036 复刻提效批四，C4 后半）：把回核通过的拆解表按参考视频**指纹**（sha1(文件名\|字节数) 前 12 位，同文件跨项目指纹不变）存进宿主级跨项目目录 `dshHomePath('canvas-studio')/teardowns/`。三动作 `save` / `load` / `list`；实现层 `src/teardown-store.ts`（root 可注入可单测）。治「换会话 / 换 project dir 知识蒸发」：甜品会话 v1 的拆解/拟合结论随项目目录蒸发，v2 全部重拆还拆错。复用不等于盲用：取回后仍要 verify_teardown 对版。配套：`render_composition` 新增 `timingSegments`（Q2 成片时序回核 + Q3 元素覆盖核对，双闸只警告不阻断） |
| `list_templates` | **模板清单**（1/CV-463，第 52 号工具）：列出 `assets/templates/` 下的整片级模板（版式 + 时序 + 槽位合同 + 音效 + 装饰构件都已固化）。可选 `family`（10 个：data / outro / press / product / promo / report / science / tech / ui / vo-ad）过滤；传 `requirements`（contentChars / itemCount / assetCount / durationSeconds）则按**五条判据**（容量 / 素材 / 时长 / 条目数 / 信息充足度 35%）机器判定适配性，每条模板给出 ✅/❌ 与原因，末尾给「恰好 1 个 / 0 个 / 多个」结论 —— **恰好 1 个**才可自主选择，≥2 个必须列给用户选。契约版本不符的模板标 ❌ 且**不进候选**（渲出来不报错、只会渲错）。输出是文本清单不是结构化 JSON（3 个模板的结构化清单 ≈2KB 纯语法，文本能把判据结论贴着模板显示）。只读，不动画布 |
| `validate_manifest` | **离线 manifest 体检**（R9-P1b，复盘 #10，第 53 号工具）：毫秒级、零副作用（不渲染/不落盘/不建节点）。传 `manifestPath`（绝对路径）⇒ 三段式报告一次列全：① schema 全量错误（不是第一处就停）；② 编排体检（C2 合并形态）；③ 文字容量预估（估算口径）+ 字体存在性预检。何时用：手写/脚本 manifest 渲染前先过一遍（别用渲染试错）；渲染报错后用它定位全部问题；spec 通道产物自查（scaffold 回执已带体检）。修完用本工具确认全绿再渲染 |
| `scaffold_manifest` | **生成结构合法的 Manifest 骨架**（REQ-035 B2-3）：传 `title` + `durationSeconds`（可选 `fps` / `aspect` / **`theme`** / **`recipe`**）　**模板通道（1/CV-463）**：改传 `templateId` + `slots`（+ 可选 `writeTo` / `dryRun`）⇒ 用模板骨架编译，`title` / `durationSeconds` 由模板固定（与 `templateId` 互斥，传了就拒收），`dryRun: true` 回完整槽位合同→ 返回合法 JSON。`theme` 四选一（cold-tech / ink-press / warm-ember / neon-data）展开成底色 + 背景层 + 强调色 + 动效基线建议（**manifest 只存颜色值、不存 themeId**）。`recipe` 五选一（explainer-cards 零素材 / product-walkthrough 需 1 张产品图 / story-arc 需 2 张场景图 / product-promo-60s 十二段促销 / demo-explainer 六段演示·双面板类比·零素材，**enum 以 src/remotion/recipes.ts 的 RECIPES 为准**）→ **接管 tracks 骨架**：按段出占位卡 + 给时间轴 + 给可直接填 §07 的素材清单。存在理由：手写 manifest 最易死在时长自洽（`meta.durationInFrames` 必须 = 最大结束帧、`exit.durationInFrames` ≤ 轨道时长）——一次算对。只产 JSON，不落盘/不渲染/不动画布 |
| `patch_spec_section` | **段级原子改**（R11-B3，第 54 号工具）：只改 spec 某一屏的**一个**字段（`copy` / `label` / `unitCopy` / `unitCard` / `dataSource`），整份复校后写回 spec，可选立刻重编 manifest。**一次只改一处** —— 多字段补丁的 diff 无法一眼核对「范围有没有跑出去」，而范围不误解正是段级编辑的产品承诺。**units 型屏改 `copy` 会被拒收**（那一屏没有屏级文案槽，改了画面不会有任何变化），请用 `unitIndex` + `unitCopy`，拒收回执会把各单元文案列出来。定位二选一：`segmentId`（spec 段 id）或 `shotNodeId`（画布分镜卡，靠卡上 `segmentRef` 找段 —— 卡没有指针时明确说明原因，绝不猜一个段去改）。存在理由：整份 spec 重写会让段表与缓存整体失效，直接改 manifest 又会在下次重编时被覆盖；本工具让「改一段」= 1 次调用 + 1 行 diff + 1 段重渲。建议传 `writeTo`（如 `build/manifest.json`）一步重编 |
| `list_cards` | **卡清单检索**（卡片体系批 2 CV-493，第 57 号工具）：**单镜头选卡的机器入口**（模板/配方档是 `list_templates` / `list_recipes`；自由编排档内选卡先调这个，不要整读卡目录靠卡名猜 —— session 2a475a33 的「53 分钟零产物、14 次 bash 枚举卡」就是这个缺口的病发实录）。卡级五判据：**素材**（required 槽在不在 `availableSlots`，缺可缺省槽带降级注）/ **意图**（`themeTags` 标签交集 + `keyword` 命中人工映射表合成标签）/ **能量**（期望档 vs 卡档，差 ≤1 档带注）/ **时长**（`durationSeconds` 秒 ∈ 卡区间）/ **互斥**（`usedCards` 同 id ❌，同类目带注）。**恰好 1 张 ✅ 自主选并记依据；0 张落自由编排原语；≥2 张列给用户挑**。模板/配方 0✅ 降级进自由编排时把上一档主题标签与已固化卡号带给 `themeTags`/`usedCards` 冷启动。返回 ≤8 张候选 + 最接近候选；回执列受控词表全表。实现层 `src/host-tools-cards.ts`（gateCard 纯函数）+ `src/remotion/card-intent-map.ts`（映射表，右值受控词表加载期校验） |
| `patch_segment_tracks` | **段级手工轨**（REQ-041 F6，第 55 号工具）：给某一屏加 spec 表达不了的轨（沿路径运动 / 分段停顿 / 引线标注 —— `orbit` / `animate` / `exit` / `reveal` 都是**轨级字段**，不需要新轨型），存 `build/overrides/<段>.json`。**这是「改一屏效果」的唯一合法入口**：手改 `build/manifest.json` 会被下次 `scaffold_manifest` 整份覆盖（真机：手工椭圆轨道静默消失，模型只能靠记性「重编后恢复」）。**只做新增**（id 不得与既有轨同名 —— 改 spec 产出的轨走 `patch_spec_section`）；时间窗必须落在**本段内**（绝对帧号）；写完画面不会自己变，紧接着 `rerender_segment` 只重渲这一段。模式：`set` / `add` / `remove` / `clear` / `show` |
| `evidence_grid` | **证据网格**（REQ-036 C2，第 40 号工具）：参考视频**一次调用**产出「时间标注网格图 + 结构化清单 + 实测画面切换点」。`select` 自适应采样保**实测帧 PTS**（fps 滤镜会重写 pts 故弃用），ffmpeg 滤镜链拼网格（`tile` + `drawtext` 烧时间戳/词标签 + `drawbox` 切点红框），`-vsync 0` 防 image2 CFR 复制首页。宽窄两级采样：缺省整片概览 1s/格，密集段二次调用传 `passes` + interval 0.1–0.3。`transcriptPath`（ASR 词级转写，可选）提供时每格叠加台词词标签（词用【】+ 前 8 字上下文），不传即纯时间戳网格 —— 与后台 ASR 上线互不等待。切点检测**复用 `src/shot-detect.ts` 自适应检测**（CV-445 S1 升级：HSV 直方图 + 像素差分合成、局部自适应阈值、变化面积门限；原生帧率采样；`detector:'legacy'` 可退回旧 2fps 口径，不许复制实现）；产物落跨项目证据目录（`dshHomePath('canvas-studio')/evidence/<指纹>/`，teardown_store 同源指纹）。随包新增全量 Noto Sans SC TTF（drawtext 需实体字体，woff2 不适用）。实现层 `src/evidence-grid.ts`（纯函数与 IO 分离） |
| `download_video` | **视频页链接落盘**（REQ-036 C1，第 41 号工具）：抖音 / B站 / YouTube（v1 白名单）链接 → yt-dlp 下载 → 探测 → **画布素材区**（项目资产 + 画布视频节点，`saveLocalAssetBytes` 唯一入口）。yt-dlp 二进制**运行时按需下载**到 `dshHomePath('canvas-studio')/bin/yt-dlp/<版本>/`（版本钉死 + sha256 校验，不进安装包），缓存命中也过 checksum；下载失败给手动放置路径指引。`expectedDurationSec?` 产物校验（容差 max(2s, 20%)，防错下成图集/预告）。边界：不带登录态（会员内容报错）、不做直播/合集。实现层 `src/video-download.ts`（白名单/错误分类/argv 纯函数 + IO 分离，ytDlpPath 可注入桩测） |
| `media_probe` | **媒体探针**（REQ-036 C3，第 39 号工具）：本地媒体文件一条命令摸清**时长（秒）/ 分辨率 / fps / 音轨数 / 容器 / 综合响度（LUFS）**。实现：`ffmpeg -i` stderr 解析（`src/media-probe.ts` 纯函数层，与 CV-188 同源口径 —— 随包分发只有 ffmpeg 没有 ffprobe，不引入 ffprobe 依赖）+ ebur128 复用 `probeLoudnessLufs`（同一份实现不复制）。响度只在有音轨时测，失败不阻塞（`audioLoudnessLufs: null` + 原因）。用途：① 拆解表头部真值（别拿声明时长当真值，H3 实测请求 5s 出 5.167s）；② **响度对齐**（成片 vs 参考片差值 >2 LUFS 调 BGM/旁白音量重渲）——替代临场拼 ffmpeg 命令 |
| `plan_generation_units` | **生成单元规划**（CV-445 S3，rea-video A4 吸收，第 47 号工具）：把带「制作方式」列的拆解表变成**最少调用次数的生成单元计划**——同场景 + 硬切相连的 AI 镜头合并为一次连续生成（剪辑时再按硬切切开），插入的代码/录屏/静镜不打断分组；单镜超 15s 在动作停顿处切段（后段用前段尾帧 `shotTransition:'chain'` 衔接）；相邻单元同场景无缝硬切自动给尾帧衔接说明。场景相似度 = 首尾帧 HSV 直方图距离（≤0.5 同景，镜头 >60 降级只按硬切合并）；上限按 `video_composite` 真实规格校验（图 ≤9 / 视频 ≤3 / 音频 ≤3 / 合计 ≤12 / 单次 ≤15s）。**只出计划不代执行**（付费生成先人工确认）：返回 Markdown 计划 + 逐单元可贴 `video_composite` 的提示词。实现层 `src/plan-generation-units.ts`（DP 求最少单元，纯函数可单测） |
| `make_compare` | **对比片**（CV-445 S4，rea-video A6 吸收，第 48 号工具）：原片｜复刻片**左右并排**合成一条 `compare.mp4`（各缩放 640×360 信箱居中不拉伸、烧录「原片/复刻」标签、音频取复刻片、时长对齐较短者），产物缺省落复刻片同目录。零模型费用，仅本地 ffmpeg。验收用法：对照 viral-remake 五项判据逐项看（节奏 ≤0.2s / 转场 / 字幕 / 信息卡 / 整体+响度）——「哪一秒没对齐」变成看得见的错位。实现层 `src/compare-video.ts`（argv 纯函数 + IO 分离） |
| `analyze_beats` | **节拍分析**（CV-380，落 `src/host-tools-audio.ts` 的 `defineAudioTools` 工厂）：本地 ffmpeg 分析音频节点，BPM / 拍点（秒）/ `confidence` / 实测响度 LUFS 写回节点 `beats` 字段并回填故事板 `06_sound.bgm.bpm/lufs`；可选 `lyricsLines` → 启发式歌词时间轴 `lyricsTimeline`（标 estimated）。**`confidence < 0.5` 低置信禁卡点**。实现层 `src/beat-analyze.ts` |
| `snap_cuts_to_beats` | **卡点吸附**（CV-380，同上工厂）：读音频节点 `beats`（先跑 `analyze_beats`），把有序片段内部切点吸附到最近拍（±0.5 拍容差，超差不吸附并告警），返回逐切点偏移 —— 据此改各镜时长并**重算 `durationInFrames`**。`confidence < 0.5` 直接拒绝。实现层 `src/beat-analyze.ts` 的 `snapCutsToBeats` |
| `list_recipes` | **片型配方清单 + 五判据**（配方正确用法 D1，2026-11-26）：结构起点三选一的「配方档」入口（模板档是 `list_templates`，两档都不行落自由编排）。`requirements` 按段数 / 素材 / 主题 / 表达力 / 互斥逐条给 ✅/❌ 与原因；0✅ 不得选配方，1✅ 自主选，≥2✅ 列给用户。通过判据的配方附 storyboard seed（bare 五节 + specSeed）。实现层 `src/host-tools-template.ts` 的 `defineRecipeTools` |

### E. web-native 网页渲染（5 个，本地渲染，不调后端）

| 工具名 | 用途 |
|--------|------|
| `web_write_shot_html` | **写镜页 HTML**（web-native 路线唯一写入通道，CV-500/T-25，2026-12-01）：落 `<project>/web-native/<shotId>/index.html`（+ 可选 `data.json`），首次写入生成 `tokens.css` 与随包字体；写完立即跑 WN 预检（WN-11/12/13 只告警不挡写入）；`shotId` 限 `[A-Za-z0-9_-]{1,64}`，跨项目写入拒收 |
| `web_render_shot` | **渲染单镜 HTML → mp4**（web-native 路线；Remotion 路线用 `render_composition`，不要混用）：预检有 error 不启动；隐藏窗口逐帧 seek + 随包 ffmpeg 编码；`quality` high / standard / draft；回执七字段（预检 / 帧数 / 时长真值 / 产物 / 分辨率 / 码率 / 路线） |
| `web_render_timeline` | **多镜 HTML 串成一条成片**（web-native 路线；不走 `compose_video`，避免 25fps 重采样）：已有 mp4 复用（源文件改过则重渲），`-f concat -c copy` 零重编码；总时长须 = 各镜之和 ±1 帧；可传 `narrationPath` / `narrations` / `bgmPath` 就地混音并校正 −16 LUFS；产物 `deliver/final.mp4` + `card.json` |
| `web_preview_open` | **打开单镜弹层预览**（web-native）：返回预览地址（宿主 shell 页 + 沙箱 iframe），`atFrame` 可停在第几帧；预览与成片吃同一份下发内容，不产生 mp4 |
| `web_attach_shot_asset` | **把项目素材搬进 web-native 镜目录**（2026-12-16 · R4）：来源 `nodeId` / `assetUrl` / `path` 三选一（外链先 `download_image`），落 `web-native/<shotId>/assets/` 并返回相对引用；图片原样复制，视频 `videoMode` = `copy`（缺省，`-c copy -an` 去音轨）/ `poster`（抽一帧）/ `frames`（帧序列）；音频不入镜页（走 `web_render_timeline` 混音） |
| `site_probe` | **站点静态资源探测**（2026-12-24，只读不落盘）：静态解析 HTML/CSS/JS 给出标题、描述、品牌色候选、`images[]` / `videos[]` 直链、同源导航与告警；JS 字面量标 `confidence: medium`；无浏览器渲染、无截图、无 JS 执行，逐跳 SSRF 护栏；补 `web_fetch` 只返 markdown 正文的缺口 |
| `download_site_video` | **官网公开视频直链入项目**（2026-12-24）：逐跳 SSRF 护栏（含重定向后复核）→ 128MB / 4min → ftyp MP4 / EBML WebM 魔数校验 → 落项目资产 + 画布视频参考节点，返回 `nodeId` / `durationSec` / 分辨率；供 `web_attach_shot_asset({ videoMode: "copy" })` 直接入镜 |
| `video_contact_sheet` | **视频选段拼贴图**（2026-12-24，本地 ffmpeg）：来源 `nodeId` / `assetUrl` / `path` 三选一，按全片均匀采样拼一张图并返回「格号→秒数」映射，一次 `read_image` 选定 `data-wn-start` / `data-wn-end`；替代多次 `bash ffmpeg tile` + 读图 |

### D. 占位工具（`src/skills/placeholder-tools.ts`，另注册 1 个）

这 1 个不调用任何后端端点，只返回「能力边界 + 替代路径」文本，用来让上游 skill
三项占位能力已全部转正，流程不再因缺能力降级中断：

| 工具名 | 产物 | 后端端点 | 说明 |
|--------|------|---------|------|
| `subtitle_burn` | video 节点 | 无（Host 本地 ffmpeg + libass） | 硬字幕烧录：传视频节点 + cues 字幕数组（{start,end,en?,zh?}，秒），字幕硬烧进画面（CV-213 默认不开，用户明确要时用） |

> ⚠️ **占位转正史**：`music_generation` 自 CV-125 转正（txt2audio）；`tts_voiceover`
> 自 **CV-271** 转正（txt2speech / VoxCPM2，2026-09-30）；`subtitle_burn` 转正为 Host 侧
> ffmpeg + libass 硬烧（原占位降级）—— 占位工具从 3 个收到 0 个。

注册入口：`src/index.ts` 的 `ctx.tools.register`（真实工具走 `createStudioTools`，
占位工具走 `createPlaceholderTools`）。

---

## 工具详情

> 参数级事实源是代码；此处给出**参数清单 + 关键约束**，便于人工核对与交接。
> 全部工具的输出 schema 见「[公共输出 schema](#公共输出-schema)」（除非单独标注）。

### A1. `image_generate`

**功能**：按提示词生成图片。不传参考图 = 纯文生图；传参考图 = 图生图（最多 4 张多参考融合）。

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `prompt` | string | 是 | 生成提示词 |
| `aspectRatio` | string | 否 | `16:9`（默认）/ `9:16` / `1:1` |
| `resolution` | string | 否 | 输出像素档位，**图片只有两档**：`720p`（**默认**，1376×768）/ `1080p`(1920×1088)；`480p` 是视频专用，图片传了会被参数校验拒收（2026-10-27 拍板：图片下限 720P）。16:9 基准、竖屏反宽高、`1:1` 三档共用 1024×1024。档位表唯一源 = `src/resolution-tiers.ts`；**缺省顺序 = 节点参数 → 设置页「图片默认分辨率」→ 出厂 720P（不读项目预置 `plan.videoResolution`）**。历史键 `736p` / `2k` 读时归一。**与视频侧同源同一张 H3 表**（视频端点只收 `megapixels`，像素由同一张表反推） |
| `filename` | string | 否 | 单参考图：Drama 文件名；可传 `@ref[显示名]` 由 Host 自动解析 |
| `filenames` | string[] | 否 | 多参考图（最多 4 张，CV-189），与 `filename` 二选一 |
| `replaces` | string | 否 | 本次生成取代哪个已有图片节点（节点 id）。旧图自动失效并**退出参考池**；**重出样张 / 重做参考图时应传**（CV-159） |
| `sourceUrls` | string[] | 否 | 参考图的画布产物 URL，用于画血缘箭头 |
| `shotRefs` | array | 否 | 关联的分镜卡（标题 / 「分镜 N」/ 节点 id） |

**端点路由（R-P1-03，Host 逐次现算）**：有参考图 → `image2image`（`image1`~`image4`，CV-189 起 4 个槽位）；纯文生图按提示词内容自动改道——含**待显示的文字**（引号框住、未被否定）→ `txt2image_withtxt`（Qwen Image 2.1 文字渲染特化），其余 → `txt2image`（Krea2）。0.7.0 对拍：`txt2imageanime` 端点已从后端移除，`style` 参数随之退役 —— 动漫画风写进 prompt（同一 Krea2 Turbo 模型，表达力不变）。改道时产物随结果 `warnings` 通知 agent。

---

### A1b. `image_generate_withtxt`（CV-270）

**功能**：生成**画面里有要读的文字**的图片（中文海报 / 片名字幕卡 / 标语招牌 / 封面标题）。走 Qwen Image 2.1 文字渲染特化链路（后端 0.8.0 新增端点 `txt2image_withtxt`，steps=25），中文可做到逐字正确（探针实测《剑归江湖》四字无错字，报告见 [api-probe/txt2image-withtxt-20260930](./api-probe/txt2image-withtxt-20260930/report.md)）。

**选工具判据（R-P1-03 起「选工具 ≠ 选端点」）**：端点由 Host 按提示词现算——本工具与 `image_generate` 在纯文生图上**等价**（含可显示文字自动走本链路，无字自动降级 Krea2，C-12 收口）；带参考图只能用 `image_generate`；已出图的文字错了用 `image_generate_withtxt` 带修正后的文字规格重出（image_fix 已下线）。

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `prompt` | string | 是 | 生成提示词：**要渲染的文字逐字写清**（内容 + 位置 / 字体 / 大小 / 颜色 / 排版关系，如「片名《剑归江湖》用大字竖排在画面右侧」）+ 其余画面描述 |
| `aspectRatio` | string | 否 | `16:9`（默认）/ `9:16` / `1:1` |
| `resolution` | string | 否 | 同 `image_generate`（CV-187 档位表） |
| `replaces` | string | 否 | 本次生成取代哪个已有图片节点（节点 id） |
| `sourceUrls` | string[] | 否 | 参考的画布产物 URL，用于画血缘箭头 |
| `shotRefs` | array | 否 | 关联的分镜卡（带字幕 / 招牌等文字的关键帧应传） |

**模型**：`image.qwen-image-2.1` @ `txt2image`（业务 API；目录实测唯一带文字渲染的模型），input `prompt` / `width` / `height`；产物以签名下载字节落盘（`result_status=ready` + `/download/{ordinal}` 票据），实测约 20s（Krea2 约 9s，无字图会被路由降级）。**不接 CV-212 自动修复**——命中文字路由的产物已是 Qwen 逐字正确，文字仍出错时用 `image_generate_withtxt` 带修正后的文字规格重出（autoFixText/CV-212 兜底链已随 image_fix 下线退役）。

---

### A2. `character_generate`

**功能**：基于角色设计图生成角色立绘 / **四视图**（正面特写 / 正面全身 / 侧面全身 / 背面全身）。**只出一张立绘图，不建一致性资产卡**（要建卡用 `character_sheet`）。

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `filename` | string | 是 | 角色设计图：Drama 文件名（来自 `upload_image`，或 `@ref[显示名]`） |
| `aspectRatio` | string | 否 | `16:9` / `9:16` / `1:1` |
| `sourceUrls` | string[] | 否 | 设计图对应的画布产物 URL |
| `shotRefs` | array | 否 | 关联分镜卡 |

**模型**：`image.krea2` @ `image2character`（恰 1 张参考、无 prompt）；产物以签名下载字节落盘（`result_status=ready` + `/download/{ordinal}` 票据）。

---

### A3. `character_sheet`

**功能**：建立**项目级一致性资产卡**——调 `image2character` 生成白底四视图立绘，
**拼图整图**直接作为资产卡唯一锚点（CV-122：官方 reference-sheet 用法，拼图自带角色/视角标签，
下游整图作参考，不再切分）。返回资产卡 id 与拼图的 Drama filename。

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `filename` | string | 是 | 角色设计图 / 定妆照的 Drama 文件名 |
| `name` | string | 是 | 资产卡显示名（如「女主」）。**同名卡整体覆盖** → 取稳定角色名，不要带序号/版本号 |
| `lockedPrompt` | string | 是 | 冻结的 SAME 块（外貌/发型/服装/配色/光感），**必须先与用户确认**；后续镜头 prompt 逐字节复用 |
| `negativePrompt` | string | 否 | 负面约束（如「不更换服装」） |
| `sourceUrls` | string[] | 否 | 设计图对应的画布产物 URL |

**输出**（独立 schema，非公共 `resultSchema`）：`{ url, assetId, name, filename }`。

> ⚠️ 同名覆盖是**纠正冻结描述写错**的路径——重调传相同 `name` 即整体更新锚点与 lockedPrompt。

---

### A4. `image2vl`

**功能**：分析一张图片的内容，返回详细画面描述。必须提供 `filename`。

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `filename` | string | 是 | Drama 文件名（来自 `upload_image`，或 `@ref[显示名]` 含对话附件素材） |
| `prompt` | string | 是 | 分析提示词 |
| `systemPrompt` | string | 否 | 缺省「你是一个专业的影视镜头分析师。请从电影摄影的角度分析这张画面。」 |

**模型**：`image.qwen3-vl` @ `image2vl`（inputs[] 1 张 image + `prompt` / `system_prompt`）；文本输出内联快照（不调 content 端点）。

> ⚠️ 2026-11-04 起模型行已声明 `input: [text, image]`，可直接 `read_image(file_path=…)` 读项目内本地图；本工具走的是后端 VLM，文字转述只作辅助参考。产物 URL / filename 句柄**不是**本地图片路径，别塞给 `read_image`。
> 📌 **保底通道，三种情况才用**：① 只有远端句柄 / 产物 URL、没有本地文件；② `read_image` 报 `does not declare image input`（能力声明失效）；③ 需要第二意见。降级时必须在交付里明写「未做画面自检」，且 VLM 文字**不可当事实**。
> ⚠️ 跨请求脏状态：**不传图**时后端会返回陈旧缓存图的描述 → 不带图的 VL 结果不可信。

---

### A5. `qc_shot`

**功能**：对单个镜头产物做**一致性质检**——视觉模型对照固定要素描述核对画面，返回 PASS / FAIL / WARN 与漂移项，结论写回该画布节点。**CV-152**：基准里带 Look 卡（`role='style'`）时额外逐项核对 4 个单帧可判的风格维度（色彩 / 光线 / 材质 / 镜头语汇；「节奏」单帧不可判，不参与判定），缺省基准按角色分组——角色/场景卡「逐项一致」、Look 卡「整体调性（允许轻微波动、不允许调性反转）」。

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `filename` | string | 是 | 被检镜头图的 Drama 文件名（产物 filename / `upload_image` 结果 / `@ref[显示名]`） |
| `expect` | string | 否 | 判定基准。缺省取本项目全部资产卡的 `lockedPrompt`（**按角色分组**：角色与场景 / 风格基准 Look）；两者皆空时报错 |
| `shotRefs` | array | 否 | 该镜所属分镜卡。**务必传**——重跑会生成新节点，不传则重跑预算失效 |
| `budget` | number | 否 | 重跑预算，默认 2；用尽时 `exhausted=true`，应停止自动重跑并上报用户仲裁 |

**输出**（独立 schema）：`{ verdict, drifts, reason, attempts, budget, exhausted, nodeId }`。底层调 `image2vl`。

---

> **A6 `prompt_enhance` 已退役（0.7.0 对拍，CV-268）**：`image2promptenhance` 不在后端 0.7.0 端点总览，工具已从注册表删除。提示词扩写由模型自身完成（或写进项目 brief），不再走后端端点。后续小节编号保持原号不重排。

### A7. `upload_image`

**功能**：上传图片到 Drama Backend，返回服务器文件名。**所有以文件名为入参的接口都必须先经本工具**。

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `imageUrl` | string | 是 | 图片 URL（通常是产物 URL；相对 URL 自动补全为绝对 URL） |

**上传流程**：
1. 解析来源为字节：
   - **canvas-studio 资产 URL**（`/canvas-studio/assets/<projectId>/<file>`，带不带 `http://127.0.0.1:<port>` 前缀均可）：Host 进程直接 `registry.assetsDir(projectId)/<file>` 读盘——**绕过本地 webServer 对 loopback 请求返回的 403**。
   - 本地绝对路径 / `file://`：直接读盘。
   - 其它 URL：补全 loopback 端口后 `fetch` 下载。
2. 三段式上传（迁移 2026-11-22）：`presign → PUT upload_url → complete`，产出 **asset_id**（旧 multipart upload 端点已随 8082 退役）。
3. 解析响应提取文件名（兼容 `{ name }` / `{ filename }` / `{ data: { filename } }` / `{ data: { url } }`）。
4. 返回 `filename`。表单文件名统一 `ref-<8位uuid>.<ext>`，避开后端去重后缀 ` (1)` 带出的空格/括号（下游会 500）。

**输出**：`{ filename }`（独立 schema）。上传后会把 filename 回写到画布资产节点（CV-031b 血缘反查）。

---

### A8. `video_generate`

**功能**：**首尾帧通道**（CV-269 拆分，恒走 `image2videofl2va`）。不传图 = 纯文生视频；只传 `filename` = 首帧图生视频；`filename` + `filenameTail` = 首尾帧插值（两帧书挡）。**多参考合成 / 参考视频 / 参考音频请用 `video_composite`**。

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `prompt` | string | 是 | 生成提示词。若写成 H3-Context-IR 简报格式会先做**本地格式预检**（模式由工具身份固定：无图 T2VA / 仅首帧 I2VA / 两帧 FL2VA），ERROR 级直接报错且不调后端 |
| `filename` | string | 否 | 首帧图：Drama 文件名（或 `@ref[显示名]`） |
| `filenameTail` | string | 否 | **CV-269 新增**：尾帧图（同句柄纪律）。与 `filename` 联用 = 首尾帧插值（fl2va 的 `image2`）；只传它不传 `filename` 不合法（按纯文生处理） |
| `aspectRatio` | string | 否 | `16:9`（默认）/ `9:16`。**视频只有这两档**，`1:1` 会落回 16:9 |
| `duration` | number | 否 | 秒，默认 5；上限 15（建议 8–10，更长请拆多段） |
| `model` | string | 否 | 【占坑】`h3`（默认）/ `seedance2`（未接入，传了会提示并按 h3 生成） |
| `resolution` | string | 否 | 三档：`480p`(864×480) / `720p`(1376×768) / `1080p`(1920×1088)，16:9 基准、竖屏反宽高。档位表唯一源 = `src/resolution-tiers.ts`；**两家供应商都按档生效**（drama 按档发 megapixels 0.4/1.0/2.0；fal 直通）。缺省顺序 **项目预置 → 设置页「视频默认分辨率」→ 出厂 480P**；**图片与视频默认档分设**（C-8：图片出厂 720P）。**传参即显式覆盖用户设置——未经用户要求不要传** |
| `generateAudio` | boolean | 否 | 原生音轨开关。**缺省不发送**；传 `true` 请求随画同步原生音轨，传 `false` 要求静音 |
| `provider` | string | 否 | `drama`（默认）/ `fal`（MiniMax H3，需配置 fal API Key）。留空走设置页默认值 |
| `sourceUrls` | string[] | 否 | 首帧/尾帧图的画布产物 URL，用于血缘箭头 |
| `shotRefs` | array | 否 | 关联分镜卡 |
| `shotTransition` | string | 否 | `chain`（同场景连续，生成前先 `extract_last_frame` 取上镜末帧）/ `cut`（默认）/ `bridge` |
| `replaces` | string | 否 | 本次取代哪个已有视频节点 id（`list_shots` 查）。旧版自动失效、不再进默认合成 |
| ~~`audioRefs` / `videoRefs` / `irMode`~~ | — | — | **CV-269 起移除**：参考音频 / 参考视频归 `video_composite`（多参考通道）；`irMode` 随「选工具 = 选模式」退役（CV-264 起已不暴露）。 |

**Drama 端点路由（H3 技术路线，恒定单端点）**：

| 条件 | 端点 |
|------|------|
| 纯文生视频（无参考图） | `video.minimax_h3` @ `image2videofl2va`（inputs 空） |
| 单张首帧图生视频 | `image2videofl2va`（inputs image ordinal 1） |
| 首尾帧插值（filename + filenameTail） | `image2videofl2va`（inputs image ordinal 1 + 2） |

`provider=fal` 时改走 fal MiniMax H3（参考上限 9 张，时长下限 5 秒）。

> 🆕 **后端 0.5.0 异步化（CV-231，2026-09-24）**：Drama 的两个视频端点提交即返回 `202` + `job_id`（ComfyUI 自行排队串行执行），本工具由 Drama 适配器按任务轮询（**每任务独立 30s**）等出片，对 agent 透明——工具调用仍返回最终产物。**可以连续提交多个镜头的任务，不必等上一个出片再提交下一个**；**不要重复提交同一镜头**。视频整体超时 40min；超时 / 打断时自动取消远端任务。客户端重启后由 Host 从项目 `jobs.json` 台账续查未完成任务并自动落盘。详见 `docs/api.md`「异步视频任务」与 [api-probe/video-jobs-20260924](./api-probe/video-jobs-20260924/report.md)。

---

### A9. `video_composite`

**功能**：**多参考通道**（CV-269 拆分，恒走 `image2videoref2va`）。参考图（1~9 张，第 N 张即 `<Picture N>`）锁定角色/场景/风格；可再带参考视频（≤3，参考「怎么动」，仅 Drama）与参考音频（≤3，参考「听什么」），合计 ≤12 个文件。**两张图不再解释为首尾帧插值** —— 首尾帧书挡请用 `video_generate`（filename + filenameTail）。

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `prompt` | string | 是 | 生成提示词（IR 简报恒按 Ref2VA 预检） |
| `filenames` | string[] | 是 | 参考图 Drama 文件名数组（1~9 张；顺序即 `<Picture N>` 位次）。超出自动采样保留首尾 |
| `aspectRatio` | string | 否 | `16:9`（默认）/ `9:16` |
| `duration` | number | 否 | 秒，默认 10；上限 15。fal 下限 5 秒（更短会被钳到 5 并提示） |
| `audioRefs` / `videoRefs` | string[] | 否 | 参考音频 / 参考视频（H3 官方通道，有序数组）。硬规格与预检见 `src/audio-reference.ts` / `src/video-reference.ts` |
| `model` / `resolution` / `generateAudio` / `provider` / `sourceUrls` / `shotRefs` / `shotTransition` / `replaces` | — | 否 | 同 `video_generate` |

**Drama 端点路由（恒定单端点）**：

| 条件 | 端点 |
|------|------|
| 任意合法参考组合 | `image2videoref2va`（inputs image≤9 ordinal 1..9 + video≤3 + audio≤3，总 ≤15） |

> 端点恒定（CV-269 拆分后工具 execute 显式带 `channel: 'ref2va'`）；旧节点重放仍按
> `src/providers/capability.ts` 的 `capabilityOf` 推断（2 图旧 composite 重放依旧走首尾帧，零迁移）。
> 参考素材的官方规格预检见 `src/audio-reference.ts`（音频）与 `src/video-reference.ts`（视频 + 跨模态文件总数 ≤12）。
> 参考素材的官方规格预检见 `src/audio-reference.ts`（音频）与 `src/video-reference.ts`（视频 + 跨模态文件总数 ≤12）。
> 🆕 **后端 0.5.0 异步化**（CV-231）：两个视频端点提交即 `202` + job_id，轮询 / 取消 / 断线续查与可连续提交的纪律同 §A8，不重复。

---

### A9.1. `video_rerender`（升档重出）

**功能**：把画布上一段**已有视频**按它自己保存的那份生成参数重新出一次，**只改清晰度档位** —— 提示词、参考图/视频/音频、时长、画幅、供应商全部沿用节点快照，**不接收也不允许重写提示词**（所以零漂移）。

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `nodeId` | string | 是 | 要重出的**视频节点 id**（画布节点 id，`list_shots` 或生成工具结果里能查到） |
| `resolution` | string | 是 | 目标档位，**必须高于该节点当前档**：`480p` / `720p` / `1080p` |

**典型用法**（2026-10-27 拍板的「两遍制」通道，但**不是默认流程**）：视频出厂 480P → 用户看内容确认可用 → 调本工具出 720P/1080P 定稿。

**硬约束**：

- 只能**升档**（降档请改节点参数后走普通重试）；
- 只能作用于**视频**节点；
- 节点必须有可重放的生成参数（agent 生成的视频节点都有）；
- 结果**原地覆盖**该节点（走 `retryOf` → `overwriteNodeAsset`），旧版不保留。

> ⚠️ 换档 = 用新的推理规格**重新生成**（`megapixels` 是推理参数，不是后处理放大），构图与动作会有细微差异。出完要让用户再看一眼，不要声称「完全一样只是更清晰」。
>
> 与「改参数 + 点重试」的关系：那条路在 UI 上是两步（改档进撤销栈、重试读参数），本工具是同一件事的原子版 —— **都走 `retryOf` 原地覆盖**，没有第二条生成路径。

---

### A10. `music_generation`

**功能**：生成 BGM（Drama `txt2audio`，Yue2 工作流）。音频节点自动落画布，可直接作 `compose_video` 的 `bgmNodeId` 混音（自动淡入淡出）。

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `prompt` | string | 是 | 音频整体描述 tags（情绪/风格/乐器/节奏）。写法见 skill `music-prompt-writing` |
| `lyrics` | string | 否 | 歌词（`[Verse]`/`[Chorus]` 结构标记）。**纯器乐留空**（工具发 `instrumental: true` + 请求体 `lyrics: ""`；节点仍落 `[Instrumental]` 占位供画布显示）；传了非空歌词即自动 `instrumental: false` |
| `instrumental` | boolean | 否 | **纯器乐开关（2026-12-24，后端 `txt2audio.input.instrumental`）**：默认按有无歌词推导（无歌词→true、有歌词→false）。`true` = 纯器乐（不提交歌词内容，统一 `lyrics: ""`，后端保证无 Vocal）；`false` = 歌曲（需同时给 `lyrics`） |
| `duration` | number | 否 | 秒，默认 30；BGM 应与成片真实时长一致（≤300 稳定） |
| `sourceUrls` | string[] | 否 | 关联画布产物 URL |

> 0.7.0 对拍（2026-09-30）：后端 Yue2 工作流**不消费** `bpm` / `keyscale` / `language` / `timesignature`（请求模型里的兼容字段）——工具不再声明这四个参数，节奏 / 调性 / 拍号 / 人声语言**写进 `prompt`**（如「128 BPM」「A minor」「4/4」「中文人声」）。

> ✅ **纯器乐链路（2026-12-24 实测对齐）**：后端 `txt2audio.input.instrumental`（boolean，默认 false）已上线——
> `true` 时后端走官方 `yue2-music/instrumental` 的乐谱层流程「YuE2 写谱 → 把 Vocal 轨音符移入 Ins 轨 → 重新渲染」，
> **保证无 Vocal**。实测证据：`docs/api-probe/txt2audio-instrumental-20261224/`（`instrumental: true` + `lyrics: ""`
> 报价 200、真实创建 202 → succeeded、下载 mp3 时长 5.04s 与请求一致；字符串 `"true"` 与未知字段 400）。
> 旧口径（CV-544/545：「无谱面开关、排除词只能概率性缓解、必须试听验收 + 最多 2 次结构性改词重试」）**已退役**。
>
> ℹ️ **客户端侧体检降级（CV-545 → 2026-12-24）**：`src/music-caption-lint.ts` 仍扫 prompt 里残留的易人声化词
> （`ambient` / `synth pad` / `choir` / `vocal` / `humming` …，先剥 `no …` 否定短语）与缺失排除词
> （`instrumental`、`no vocals`），但回执已降级为 `ℹ️` **提示词质量加分项**（编曲更干净），不再告警、不触发重试、
> 不再要求「请试听确认无人声」式交付话术。风险词表与有明确起音的铺底建议（`warm analog synth arpeggio / plucked
> strings / felt piano`）保留，可抄骨架见 `caption-lyrics-rules.md` §4。

**输出**（独立 `musicResultSchema`）：`{ url, filename, nodeId, duration, declaredDuration, lyrics, instrumental, attempts }`。
`duration` 是**落盘后 ffprobe 实测的真实时长**，不是响应里的 `duration`（后者是服务端生成耗时）。`instrumental` 回显本次是否按纯器乐模式生成。

> ⚠️ 后端 `txt2audio` 有**偶发 500**（同参数一次 200 一次 500，一律不给原因）；工具按
> 同参数自动重试，最多 3 次。原「快失败摘字段」降级随软参数退役（没有可摘的字段）；
> caption 里的速度 / 调性词是风格引导，**不要向用户声称「已严格按指定调性生成」**。

---


### A12. `video2vl`（CV-230）

**功能**：**视频理解** —— 把一段视频交给 Qwen3-VL（`qwen3vl_video_analyze.json`），拿回**按时间轴 / 逐镜头**的文字分析：景别、机位运动、节奏、主体动作、光线变化。适合拆解用户上传的参考片、把已生成的镜头片段复述成文字以便写下一镜 prompt、核对成片运镜是否符合预期。探针实测：上传句柄 200 / **16.7s**（1.65MB 样片），产物名 0.1s 前置 500 —— 见 `docs/api-probe/video2vl-20260922/report.md`。

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `video` | string | 是 | 视频**句柄**：画布视频节点的 `@ref[显示名]`（Host 换名）或 `upload_image` 返回名。⚠️ 产物名（`MiniMax_H3_*.mp4`）不能直接传 |
| `mode` | string | 否 | `shot-breakdown`（**缺省**，用官方分镜拆解模板）/ `free`（自由问答，`prompt` 原样发出） |
| `prompt` | string | 否 | `free`：完整问题（**必填**）。`shot-breakdown`：**可选的一句额外关注点**（附在模板之后）。⚠️ **不要把模板本身抄进来** |
| `systemPrompt` | string | 否 | 角色设定（缺省即官方模板配套的「电影分镜分析设计师」） |

**行为要点**：
- 🔑 **好输出的关键：模板不经过模型的手**。缺省模式发出的 `prompt` 是 `src/video-analysis.ts` 里的 **`VIDEO_SHOT_BREAKDOWN_PROMPT` 常量原文**（后端同事按 Qwen3-VL 实测调优：角色设定 + 九项字段〔分镜时间点 / 主体画面 / 运镜方式 / 镜头作用 / 运动节奏 / 人物与关键物件 / 景别 / 音效 / 新画面即切镜〕+ 「直接输出、不要注释」收口），`system_prompt` 是 `VIDEO_ANALYST_SYSTEM_PROMPT`。**让模型照抄长模板必漂移**（漏字段、改措辞、加备注），所以模板只存在代码里一处，由测试守住「发出去的就是它」。
- **与 `image2vl` 同一套文件名纪律**：产物名必 500（0.1s 前置拒绝），`@ref` 会主动重传换名，漏判形态再由失败自愈兜住（反查画布节点 → 本地资产重传 → 换名重试一次）。两条路径与 `image2vl` **共享同一份实现**（`healReferenceFilename` + `isBadReferenceError`）。
- **超时取视频档 600s**（`DRAMA_TIMEOUT_MS.video`），不是文本档 180s —— 耗时随片长增长，180s 对长片不够；`callDramaRaw` 因此新增了超时参数。
- **占用后端单任务槽位**（描述里带 `DRAMA_SERIAL_HINT`）：理解期间别的生成只能排队。
- **与「拆分视频」（抽帧 + 风格归纳）不是二选一**：帧图给的是**可引用的参考图**，`video2vl` 给的是**文字描述**。要参考画面用帧图，要参考运镜 / 节奏 / 时长分配用 `video2vl`。
- **不产生画布节点**（纯文本结果）⇒ 不参与节点重放；**不在审批门禁内**（分析不产生产物、不改画布，与 `image2vl` / `qc_shot` 同）。
- ⚠️ **输出不可当事实**（同 `image2vl` 的 CV-214 警告）：VLM 描述有非平凡出错率，抽象维度（节奏 / 质感）与精确细节（色号 / 领口）容易判错，只作辅助参考。
- 🔑 **本工具是保底通道**（与 `image2vl` 同一套三条件，B-1/CV-437 口径）：① 只有远端句柄（本地图一律 `read_image(file_path=…)` 直读）② `read_image` 报能力声明失效 ③ 需要第二意见——降级必须在交付明写「未做画面自检」。

---

### A13. `tts_voiceover`（CV-271）

**功能**：生成配音——把一段文本合成语音（Drama `txt2speech` / VoxCPM2，`tts_cpm.json` 工作流），音频节点自动落画布。**CV-271 占位升真**（2026-09-30）：上游 skill 无需改动即从「降级指引」升级为「真实配音」。探针实测：200 / 14.4s（22 字文本），见 [api-probe/txt2speech-20260930](./api-probe/txt2speech-20260930/report.md)。

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `text` | string | 是 | 要合成的文本（成品口语稿）。**逐字念出**——不要写舞台指令 / 填充词 / emoji；数字有歧义写汉字 |
| `instructPrompt` | string | 否 | 声音设计指令（自然语言七维：语言 / 性别 / 年龄 / 语气 / 情感 / 语速 / 方言；30 语种 + 9 中文方言）。写法先加载技能 `voiceover-writing` |
| `refaudio` | string | 否 | 参考音频（上传句柄或 `@ref[音频节点标题]`），提供后克隆其音色。**克隆通道未实测**（探针只测声音设计路径） |
| `replaces` | string | 否 | 要重配的已有音频节点 id——**原地重写**（保留节点与血缘）。**改词重配不必传**：同镜（`sourceIds` 中的分镜卡集合与本次 `shotRefs` 相同）已有活跃配音会**自动原地覆盖**，同镜同参数重复调用直接复用（0 额度）；只有强制换版 / 改绑镜 / 无 `shotRefs` 的通铺配音要替换旧条时才显式传。目标必须是活跃的 `tts_voiceover` 音频节点，否则合成前拒收（0 额度） |
| `sourceUrls` / `sourceNodeIds` | array | 否 | 血缘箭头（与 `music_generation` 同款） |
| `shotRefs` | array | 否 | **这句配音属于哪一镜**（「分镜 N · 景别」标题 /「分镜 N」镜号 / `S1-Sh1` / 节点 id）—— 走 `resolveShotRefs` 解析成卡节点 id 后并入 `sourceIds`。绑了镜才进该镜那一行（历程视图一行一镜的配音格）；不绑只落「音频」节。整片通铺旁白才不传（D-08，2026-11-24） |

**行为要点**：
- **无时长参数**：合成时长由文本长度决定（写稿可按中文中速约 4 字/秒保守估；`tts_narration` 的预算预检默认按 5 字/秒、有本项目已合成配音的实测语速时用实测，传 `speed` 按倍率折算）；控时长 = 增删文本或 `speed`。结果里的 `duration` 是 **ffprobe 实测真值**（后端响应的 `duration` 是生成耗时，探针实测与真值差 2.8 倍）；探测失败不伪造（返回 0 / 节点无角标）。
- **产物实测 mp3**（后端 0.8.0 文档写 flac，以实测为准），`voxcpm_*` 前缀，属产物名类。
- **绑镜（D-08，2026-11-24；2026-12-24 同镜覆盖口径）**：配音进镜的唯一通道是 `shotRefs`（`sourceUrls` 反查只能命中 URL，写不出「这是第几镜」）。绑镜的显式声明同时写进 `generationPrompt.shotNodeIds`（与出图 / 出片同口径，供审计与重放）；同一镜已有一条活跃配音时，改词/重配**自动原地覆盖该节点**（节点 id / 文件路径 / 非分镜血缘保留，不堆新卡），补传 `shotRefs` 改绑另一镜或显式 `replaces` 时**用本次新镜集替换旧分镜卡**（保留非分镜血缘，一条配音不会同时挂两镜）；同镜同参数重复调用直接复用现有节点（0 额度）。**多段旁白**用 `tts_narration` 的 `lines[k].shotRef`：一次 `readCanvas` 解析全部 ref，**整批先校验再合成**（第 k 段写错 / 同一批同一镜出现多次时整批拒收、0 额度）；改稿重跑同一镜原地覆盖，不堆新条。音频节点支持右键「作废 / 恢复」（作废后不参与复用与覆盖匹配）。
- **配音节点不能当 `bgmNodeId`**（compose_video 的 amix 只挂 BGM）——要进成片走 `video_generate` / `video_composite` 的 `audioRefs`（官方规格 ≤3 段、合计 ≤15s，先用 `cut_audio` 裁），或作为独立音频交付。
- **审批门禁**：与 `music_generation` 同列 `FORMAL_TOOLS`（drafting / 审阅态拦）；可重放（`REPLAYABLE_TOOLS` 已含，节点参数蛇形键与后端请求体一致）。
- 技能配套：`voiceover-writing`（SKILL.md + `references/voice-design.md`），写配音前加载。

---

### A14. `asr2txt`（CV-448）

**功能**：**语音识别（ASR）** —— 把音频或视频里的语音转成文字（Drama `asr2txt` / fast-Whisper-large-v3-turbo-ct2）。返回三样东西：① 整篇识别文本 `txt`；② 词级时间戳 `txt_word`；③ 句段级时间戳 `txt_segment`。②③ 由 Host 归组后**落成一份词级转写 JSON**（回执给绝对路径），可直接作 `evidence_grid` 的 `transcriptPath`（每格叠台词词标签）。`transcribeAudio` 与 `image2vl` / `video2vl` 同链路（含 CV-155 同型自愈：产物名 → 反查画布节点 → 本地资产重传 → 换名重试一次）。

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `filename` | string | 是 | 媒体**句柄**：`upload_image` 返回名（音频或视频均可）或 `@ref[显示名]`。⚠️ 生成工具产物名（`MiniMax_H3_*` / `voxcpm_*` 等）不能直接传。**唯一入参**——按扩展名自动路由：音频扩展（mp3/wav/m4a/flac/ogg/aac…）填后端 `audio` 字段，视频扩展（mp4/mov/webm/mkv…）填 `video`，`resolveRefValue` 刻意不传 `expectKind`（单 kind 过滤会拦掉一半合法输入） |

**行为要点**：
- **三字段行格式**：`txt_word` / `txt_segment` 每行 `(起,止) 文本`（秒，浮点）。归组规则：词句重叠最大归段；无重叠取最近段；词起点 == 段起点归**下一段**（边界词铁律）；`txt_segment` 缺失时按标点 / 静音间隙自造句段；无词句段丢弃并计数；`txt_word` 缺失返回 `doc:null`。
- **回执两种形态**：有词级时间戳 → 「N 句段 · M 词 + 整篇文本 + 转写 JSON 绝对路径」；没有 → 明写**未生成转写 JSON**（不能让模型拿不存在的路径去填 `transcriptPath`），整篇文本照回。
- **产物纪律**：转写 JSON 落 `dshHomePath('canvas-studio')/transcripts/asr-*.json`，形状必须被 `evidence-grid.ts` 的 `parseTranscript` 原样吃下（`segments[].words` 非空且含 `t/start/end`，单测跨模块校验守住）。
- **`duration` 是服务端耗时**（不是媒体时长），回执里不作时长依据。
- **能力边界（fast-Whisper-large-v3-turbo-ct2）**：99 国语言、**中文准确度一般**、**不支持方言**（方言 / 重口音会整段错写）；人名地名数字英文缩写易错、标点不准 ⇒ **辅助参考**，字幕定稿 / 引语核对必须人工校对。
- **超时复用 `DRAMA_TIMEOUT_MS.image`（720s）**：ASR 耗时按音频长度增长但远低于视频档；走 `callDramaRaw`（**不进** `withGenerateSlot` 排队），但描述带 `DRAMA_SERIAL_HINT` —— 占用后端单任务槽，**逐个调用**。
- **不产生画布节点**（纯文本 + 落盘文件）⇒ 不参与节点重放；**不在审批门禁内**（与 `image2vl` / `video2vl` 同）。
- 用在：口播 / 访谈 / 白板讲解出**逐句台词与时间点**、字幕排版、拆解表对口播节奏、`evidence_grid` 叠词标签。

---

### B1. `extract_last_frame`

**功能**：抽取画布上某个视频片段的**真实末帧**（本地 ffmpeg），用于「同场景连续镜头」的像素级衔接。

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `videoUrl` | string | 是 | 视频片段的同源 URL（`video_generate` / `video_composite` 返回的 `url` 字段） |

末帧图落到画布并标记为 frame 参考（可用 `@ref` 引用）；返回的 `filename` 可直接填进
`video_generate` 的 `filename` 或 `video_composite` 的 `filenames` 首张。**只在衔接语义为 `chain` 时调用**。

---

### B2. `compose_video`

**功能**：把画布上已有的视频片段拼接成最终成片（本地 ffmpeg concat，可选混 BGM + 统一调色）。
**这是「成片合成」步骤——严禁再用 `video_generate` / `video_composite` 从图片重新生成视频。**

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `clipIds` | string[] | 否 | 参与拼接的片段节点 id；缺省取时间轴全部有效片段。**只给 1 个也合法**（= 一镜整出，保留该镜原生环境声） |
| `bgmNodeId` | string | 否 | BGM 节点 id（视频/音频）。**必须不短于成片真实时长**，否则直接报错不落成片 |
| `scriptId` | string | 否 | 文案节点 id（`write_script` 产物），成片详情展示广告词/对白/字幕 |
| `colorGrade` | boolean | 否 | 统一调色开关，默认开（治色调漂移）；片段已色调一致时传 `false` 关闭 |

**音轨策略（自动，不参与参数）**：**单镜保留原生环境声；多镜拼接一律丢弃** →
多镜必须给 BGM，否则成片无声。

**输出**（公共 `resultSchema`，含成片专用字段）：`{ url, width, height, duration, nodeId, clipCount, skippedCount, audioComposition }`。
`audioComposition` ∈ `native` / `native+bgm` / `bgm` / `none`，**必须如实转述给用户**。

---

### B3. `cut_audio`

**用途**：把一段音频裁成需要的区间 —— 用户说「把这首音乐裁一下 / 只要 12 到 20 秒 / 这段 BGM 太长了 / 只留副歌 15 秒」。工具描述与 skill 里都明确写了**不要自己拼 ffmpeg 命令、不用去找 ffmpeg 在哪**（BUG-002：ffmpeg 随包但 agent 侧原本无从得知、也无工具可调）。

**实现**：`src/audio-cut.ts#cutAudioSegment`，复用 `src/ffmpeg-run.ts`（`resolveFfmpegPath` / `runFfmpeg`，`FFMPEG_TIMEOUT_MS` 120s）。**重编码**为 `libmp3lame` mp3（非 `-c copy`，避免 mp3 时间戳接缝问题），产物扩展名 `AUDIO_CUT_OUTPUT_EXT`。

**入参**：

| 参数 | 类型 | 说明 |
|------|------|------|
| `audio` | string（handle） | 画布节点 id、`@ref[显示名]`，或项目本地资产文件名；**视频节点合法**（抽其音轨） |
| `start` | number | 起点（秒，含），`0 ≤ start < end` |
| `end` | number | 终点（秒，不含） |

`audio` 走 `resolveCutAudioSource`（`host-tools.ts`）：只取节点 `url` 的 basename + `stat` 存在性检查，**不走 `resolveRefValue`**（那条链会 promote 到 Drama 后端，白白多一次网络往返）；文件名须匹配 `/^[A-Za-z0-9._-]+$/` 且不含 `..`，再经 `classifyFile` 判定为 audio/video。

**边界语义**：

- `start` 越界（≥ 源文件时长）→ 报 `CS-USER-ERR` 并给出可用区间。
- `end` 超过源时长 → **自动截到末尾**，`warnings` 里说明（不打断调用，结果里 `end` 是**实际生效**值）。
- `start >= end` / 负数 / 非数字 → 报错。
- ffmpeg 失败或输出为空 → **不落半成品**：`rm(target, {force:true})` 后报错。

**落卡**：新 `kind: 'audio'` 节点，`origin: 'agent'`、`toolName: 'cut_audio'`、`sourceIds` 指向源节点、`title` = `源标题 · 裁剪 X–Ys`、`duration` = 落盘后 `probeMediaDuration` 实测值，位置 `deriveNodePlacement`（`AUDIO_NODE_WIDTH/HEIGHT` = 260×132）。**不设 `operationType`**（避免动 `workflow-stage.ts` 全键体检）。**不接审批门**：不调后端、不产生生成产物，纯本地切段，审阅期拦它无意义（`approval-gate.ts` 的 `DIRECT` / `FORMAL` / `PRODUCING_TOOLS` 三份名单均不含 `cut_audio`）。

**输出**：`{ url, nodeId, duration, start, end, warnings? }` —— 具名 `cutAudioResultSchema` + `CutAudioSchemaCoverage` 覆盖守卫（CV-146 同款，字段漏声明 = 产物被 `additionalProperties: false` 丢弃）。

**串联**：`nodeId` → `compose_video.bgmNodeId`；`@ref[新节点标题]` → `video_generate` / `video_composite` 的 `audioRefs`（官方合计 ≤15s，超长音乐正是靠本工具裁短）。

---

### B4. `render_composition`（REQ-034，路线 B / CSR）

**用途**：**代码驱动合成** —— 按 agent 手写的 `manifest`（JSON）渲染成成片，用于字幕卡 / 数据卡 / 转场 / 图文幻灯片这类「没有实拍素材、靠排版出片」的科普与讲解视频。产出与 `compose_video` 同形的成片节点。**与 `compose_video` 的分工是双向的**：需要卡片 / 转场 / 逐帧精确时间轴用本工具；素材全是视频片段且只要顺序拼接仍用 `compose_video`（两边 description 互指，避免灰区单向上锁）。

**实现（route B = 客户端渲染）**：宿主 `render_composition` 只做「校验 → 建工单 → 等回写 → 落盘」四步，真正的编码在**客户端渲染进程**里跑（`@remotion/web-renderer` 的 `renderMediaOnWeb`，OpenH264/WASM 软编，复用 Electron 自带 Chromium）：

1. **宿主**：`JSON.parse` → `validateManifest` → **`materializeManifestSources`**（`src/remotion/materialize.ts`：本项目资产目录内的本地绝对路径**物化**为同源 URL；域外路径**显式拒收** —— 渲染进程在浏览器环境取不到域外文件）→ `deriveAudioComposition`（音轨构成由宿主派生，非 manifest 输入）→ `checkManifestAssets`（**只核对**素材存在性与 probe 真值，不拷贝；**缺失即 `CS-USER-ERR` 硬失败**）→ `reconcileManifestVideoDurations`（声明时长对齐真值）→ **`validateManifest` 复校**（2026-10-16 补：校正会改写 `durationInFrames`，可能让原本合法的相邻轨不再重叠、转场失效 —— 复校不通过即带校正明细 `CS-USER-ERR` 拒收，**不再静默进渲染**）→ `scoreSlideshowRisk`（对**校正后**的 `renderManifest` 打分）→ `runRenderJob` 建**内存工单**（`src/remotion/render-job.ts`，不落文件）→ 阻塞等客户端回写。
2. **客户端**：`pollGenerationQueue` 顺带探 `GET /canvas-studio/remotion/pending`（无工单不发请求，**空闲即停**）；发现工单后 `renderManifestOnWeb(manifest)` 渲染 → `POST /canvas-studio/remotion/commit` 以 `octet-stream` 回写字节。
3. **宿主**：`saveLocalAssetBytes` 落 `assetsDir` → `probeMediaInfo` 探真值 →（如需）项目 ffmpeg 混音 → `appendComposedVideoNode` 落 `video-composite` 节点（含 `sourceIds` 血缘）。

**入参**：

| 参数 | 类型 | 说明 |
|------|------|------|
| `manifest` | string（与 `manifestPath` 二选一） | `CompositionManifest` 的 JSON 字符串（`meta` + `tracks`），字段口径见 `plans/remotion/remotion-integration-devdoc-2026-10-14.md` §4 |
| `manifestPath` | string（与 `manifest` 二选一） | CV-360：manifest JSON 文件的**绝对路径**（先落盘再引用）。长片推荐——内联 JSON 过大被截断时，「尾部完整性校验」（`manifestTruncationError`：`meta.durationInFrames` 必须 = 全部轨道最大结束帧，缩水即 `CS-USER-ERR` 拒收）会拦下报错，白烧一轮渲染窗口；文件通道无此风险 |
| `projectId` | string | 可选；缺省用当前会话项目 |

**渲染约束**（客户端执行器内部）：`outputTarget:'arraybuffer'`（默认 `web-fs` 需用户手势）、`licenseKey:'free-license'`、显式传 `width/height/fps/durationInFrames`（取自 `manifest.meta`）。

**输出**：与 `compose_video` **完全相同**的 `ComposeToolResult` —— `{ url, width, height, duration, nodeId, clipCount, skippedCount, audioComposition, warnings? }`（客户端展示层零改动）。

**错误码**：客户端编码失败 → `CS-RENDER-002`；超时（客户端未回写，默认 10min）→ `CS-RENDER-TIMEOUT`；撤单/打断 → `CS-GEN-207`。

---

### C1. `list_shots`

**功能**：列出当前项目画布上的视频片段，含节点 id / 分镜卡 / 版本号 / 状态 / 时长。

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `includeRetired` | boolean | 否 | 是否一并列出已失效/已作废片段（默认 `false` 只列有效片段） |

**返回值**：`{ shots: [...] }`（独立 schema）。用户要求「某镜返工」「只合成合理的分镜」时**必须先调本工具**定位节点 id
——重出某镜时把旧版 id 填进 `video_generate` / `video_composite` 的 `replaces`；精确合成时填进 `compose_video` 的 `clipIds`。

---

### C2. `list_references`

**功能**：列出当前项目可复用的参考图 + 一致性资产卡 + 画布文本节点。

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `includeRetired` | boolean | 否 | 是否一并列出已失效（被取代 / 作废）的参考图（默认 `false`）。失效参考带 `status` 字段（`superseded` / `retired`），可用于恢复旧版定位节点 id |

**返回值三段**（独立 schema）：
- `references`：参考托盘素材节点——`title` / `url` / `filename`（空则需先 `upload_image`）/ `role`（image/character/style/frame）/ `strength`。**被取代 / 已作废的图片默认不列**（CV-159：废样张退出参考池，不挤占 `image2image` 的 4 个参考位）。
- `assets`：项目一致性资产卡——`id` / `name` / `role` / `lockedPrompt` / `negativePrompt` / `anchors`（锚点分图的 title/url/filename）。
  **跨镜头生成同一角色/场景时必须先读它**，以 `lockedPrompt` 逐字节复用 + 锚点分图作参考。
- `notes`：画布文本类节点（风格归纳便签 / `write_script` 文案 / 已提交的分镜表），最多 10 条、单条截断 2000 字符。

---

### C3. `write_screenplay`（**已下线**，REQ-022 退役；本节留档）

> ⚠️ 本工具与 `submit_screenplay_for_approval` 已从注册表删除（剧本门退役，只保留 `write_storyboard` 拍摄定稿与
> `submit_keyframes_for_approval` 关键帧确认）。历史画布卡仍带这些 `toolName`，下文描述的是**退役前的行为**。

**功能**：把完整剧本落为画布节点（标题「剧本」，`kind=text`）。

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `screenplay` | string | 是 | 完整剧本 markdown（含结构节拍与各节时长占比） |
| `summary` | string | 否 | 一句话概述，展示在审批提示与剧本摘要 |

**返回值**：`{ text }`（独立 schema）。**重复调用原地更新**已有「剧本」节点（不产生重复节点）；
落盘后必须调 `submit_screenplay_for_approval`。上游风格 skill 的「故事大纲 / 叙事主轴」步骤即本节点，**禁止另建大纲节点**。

---

### C4. `write_script`

**功能**：把成片文案落为画布节点（标题「文案」，`kind=text`），覆盖广告词 / 对白 / 背景音乐（BGM）/ 音效（SFX）/ 字幕。

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `script` | string | 是 | 完整文案（可分段标题） |

**返回值**：`{ text }`。合成成片时把节点 id 作为 `scriptId` 传入 `compose_video`，成片详情即展示该文案。

**⚠️ CV-217：每次调用都新建一张节点，且拒收占位载荷。** 模型实测会先发 `{"script":"占位"}` 想「占个位置、稍后回填」，而本工具不做原地更新 ⇒ 占位卡永远没人替换它，永久留在画布上。现在落盘前过 `src/text-guard.ts` 的 `stubTextReason`，命中即抛错。**不要顺手改成原地更新**：多版文案在本产品**合法**（见 `canvas-lineage-completion-plan.md` §2.3「6 文案 ↔ 6 BGM ↔ 6 成片」），原地覆盖会砸掉它；要改旧版请再调一次然后手动作废旧卡（该改进属 CV-207）。同族：`write_screenplay` **是**原地更新（`existing.find(toolName==='write_screenplay')`），所以它的占位拒收更要紧 —— 放行等于把真剧本覆盖成两个字。

---

### C5. `ask_user_choice`

**功能**：向用户提出一道点选题。选项卡片内联在对话区，用户点击后选择自动作为工具结果返回（无需打字）。

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `question` | string | 是 | 问题文本（简短一句话） |
| `options` | string[] | 是 | 候选项（2–6 个短标签）；推荐项末尾加「（推荐）」 |
| `allowFreeText` | boolean | 否 | 自由输入框开关，缺省开启；仅纯封闭单选题才显式传 `false` |
| `multiSelect` | boolean | 否 | `true` 为多选题，答案以「、」拼接返回 |

**返回值**：`{ text }`。会阻塞到用户作答或超时（上限 600s）；超时返回提示时应采用带「推荐」标记的选项继续。

---

### C5b. 拍摄定稿 `write_storyboard`（REQ-022 / CV-293）

两阶段流程的**阶段一终点**：把全片规划落成项目目录里的 `storyboard.json`（与 `canvas.json` **同级**，全片规划的 SSOT），用户在画布顶条「拍摄定稿」覆盖层里审阅。

| 项 | 说明 |
|---|---|
| 入参 | 九段各收一个 **JSON 字符串**：均可选（首稿建议至少 `title`+`meta`+`creative`+`visual`）。解析不出 → **显式报错且不落盘**（不用占位内容顶替） |
| 合并语义 | **分节合并（CV-296）**：传了的节替换对应内容，没传的节**保留现值**（不会把之前写的冲掉）；要清空某一节必须显式传空内容（如 `"[]"`）；整体重写 = 九节全传 |
| 版本 | 首稿自动存为 **v1**；重复调用不打点（重写前的活副本先自动存一版，不丢内容） |
| 不做什么 | 不落画布节点、不生成任何媒体、不写 HTML 文件（HTML 由 Host `render()` 纯函数在路由上现算，`storyboard.json` 是唯一事实源） |
| 阶段纪律 | **只有「拍摄定稿」阶段（`storyboarding`）能整体重写**（CV-304，与契约 §3.3「工具互斥」一致）：`keyframe_review` / `executing` 一律拒——落地后画布上的分镜卡是按那一刻的定稿铸的，整体重写即与规划失配。落地后改结构的通道尚未上线，agent 只能把改动意愿交回用户 |
| 完成度 | 返回 blocker / warning 条数。blocker 只影响**能不能落地**，不影响能不能落盘（用户可先存稿再补） |
| 读损坏 | 已有 `storyboard.json` 读不出来时，落盘层已把原文件留证为 `<file>.corrupt`，本工具**拒绝覆盖**并报错 |

---

### C6–C8. 三个审批门禁（C6 / C7 已下线，仅 C8 存活）

| 工具 | 参数 | 逐步确认模式下的行为 |
|------|------|---------------------|
| `submit_screenplay_for_approval` | `summary?` | **已下线**（REQ-022，剧本门退役）：校验画布已有「剧本」节点 → 置 `state=script_review`，要求用户点「批准」。放手跑模式直接放行 |
| `submit_storyboard_for_approval` | `storyboard`（必填）、`summary?` | **已下线**（REQ-022，分镜审批门退役 → `write_storyboard` 落 `storyboard.json` + 覆盖层确认）：把分镜表**逐镜拆卡**落画布（解析不出表格则回退整表单节点）→ 置 `state=awaiting_approval`。批准后 `video_generate` / `video_composite` 才放行 |
| `submit_keyframes_for_approval` | `summary?` | 置 `state=keyframe_review`，等待用户点「确认关键帧」。放手跑模式为空操作 |

三者均返回 `{ text }`（独立 schema，含下一步指引）。**只有 C8 仍注册**；C6 / C7 的历史卡仍被工作流状态机识别（`workflow-stage` / `legacy-node-tools` 守卫）。

---

### C9. `look_card`（CV-157）

**功能**：把澄清第 ② 步采集到的 **5 项 tokens**（色彩 / 光线 / 材质 / 镜头语汇 / 节奏）冻结成
项目级 **Look 卡**（`role: 'style'` 资产卡），供逐镜逐字节注入。**不调用任何后端生成** ——
样张由 `image_generate` 产出，本工具只把 tokens 与素材登记成卡。

| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `name` | string | 是 | 卡名（如「雨夜霓虹」）。`Look · ` 前缀**自动补上**；同名重调即整体覆盖 |
| `lockedPrompt` | string | 是 | 5 行「色彩：…」…「节奏：…」，顺序固定、不增不减；**必须先与用户确认** |
| `referenceFilename` | string | 否 | 样张/参考图，作视觉锚点。可传 `@ref[节点标题]` / 画布节点 id / upload_image 文件名 |
| `negativePrompt` | string | 否 | 风格负面约束（如「不要高饱和」） |

**返回值**：`assetId` / `name` / `lockedPrompt` / `anchors[]` / `warnings?`（独立 schema，带编译期字段覆盖守卫）。

要点：

- **与角色卡的差异**：`character_sheet` 的四视图拼图是本工具当场生成的 → 新节点作锚点；
  `look_card` 的样张**已在画布上**（②-2 由 `image_generate` 出）→ **复用既有节点作锚点**，
  不重下载、不新建节点。传 `@ref[节点标题]` 最省事。
- **同名即整体覆盖**（与角色卡同一语义）：tokens 或样张改了就同名重调，不要建第二张卡。
  前缀 `Look · ` 防与角色卡撞名（撞名会静默换掉另一张卡）。
- **tokens 归一策略**：5 项齐全 → 归一成权威行序后落卡（逐镜注入是逐字节复用，行序漂移会让
  卡与 prompt 对不上）；缺项 → **原样保留 + 返回 warning**，不改写看不懂的输入。
- **锚点未命中不阻断**：解析不到画布节点时出 warning 照常落卡 —— 主路径是**文字注入**。
- **参考席位**：Look 默认不占参考图席位（后端 `image2image` 有 `image1~image4` 四个槽位，CV-189）；
  确需视觉锚点时应**占第 4 席（image4）**（前 3 席留给角色/场景/风格参考），超限仍会被 `slice(0,4)` 截断并告警。

---

## 公共输出 schema

除单独标注独立 schema 的工具（`character_sheet` / `list_shots` / `list_references` /
`image2vl` / `qc_shot` / `upload_image` / `write_screenplay` / `write_script` / `ask_user_choice` /
三个审批门禁 / `music_generation` / `look_card`）外，图像与视频产物共用 `resultSchema`（`src/host-tools.ts`）：

| 字段 | 类型 | 说明 |
|------|------|------|
| `url` | string | 产物托管 URL |
| `width` / `height` | integer | 尺寸（像素） |
| `duration` | number | 视频时长（秒）；图片无此项 |
| `filename` | string | Drama 服务器文件名（图片类产物，供下游以 filename 链式引用） |
| `warnings` | string[] | 非致命提示（`model` 占坑说明、时长钳制、参考图自愈等）。⚠️ **`resolution` 自 CV-187 起不再是占坑参数**——三档直通、不产生提示 |
| `nodeId` | string | 落到的画布节点 id（可填 `compose_video` 的 `clipIds`、`replaces`） |
| `superseded` | string[] | 本次产物取代掉的旧节点 id |
| `clipCount` / `skippedCount` | integer | 成片专用：纳入拼接的片段数 / 被跳过的失效片段数 |
| `audioComposition` | string | 成片专用：`native` / `native+bgm` / `bgm` / `none`，必须如实转述 |

> ⚠️ **`additionalProperties: false`**：结果类型新增字段而 schema 未同步时，产物会在返回给模型前
> **被静默丢弃**（后端已生成、时间照花）。CV-146 就是这个坑，现已加**编译期覆盖守卫**防复发。

```ts
// src/host-tools.ts
export type ComposeSchemaCoverage = MustBeNever<MissingInSchema<typeof resultSchema, ComposeToolResult>>
export type MusicSchemaCoverage = MustBeNever<MissingInSchema<typeof musicResultSchema, MusicResult>>
```

---

## 跨工具串联：完整流程

### C10. `image_crop`（REQ-036 复刻提效批二）

**用途**：把一张图里的子区域裁成**独立素材**并登记为项目资产。

**为什么需要**：复刻素材常是拼贴（1280×480 六格），而下游每一条都要独立文件 ——
生图参考、抠图、上传、单独引用。此前没有裁切工具，模型只能写 PIL/numpy 脚本：
上一轮真机实测 **52 次**、占全会话模型时间 28.2%，末端用 `shutil.copy` 手搓文件名
塞 assets（无节点、无血缘、GC 看不见）。

**参数**

| 参数 | 说明 |
|---|---|
| `source` | **画布图片节点 id 或 `@ref[显示名]`（首选）**、项目 assets 下的图片文件名、画布资产 URL（`/canvas-studio/assets/...`）、项目内绝对路径。跨项目一律拒。不要自己拼 assets 路径（节点 id 不是文件名） |
| `grid` | `{rows, cols, row, col}`，均分取格，row/col **从 1 起**。拼贴/精灵图首选 |
| `rect` | `{x, y, w, h}`，像素；x/y 是**左上角**（⚠️ 不是 `inspect_image.region` 的画布百分比中心语义） |

`grid` 与 `rect` **必须给且只给一个**。均分余数归最后一格（1280 分 3 列 = 426/426/428），
保证多格拼接覆盖整图不留缝。

**返回（自证）**：产物尺寸 / 四边平均色 / 主色 top3 / 8×4 亮度字符图（字符越靠后越亮）。
判读：四边接近 `#ffffff` = 白底产品区；某边明显偏暗 = 边界切到相邻内容，改 `row/col`
或 `rect` 重裁。模型已能直接读图，但**「裁对没裁对」仍以这组可复算数字为准**（语义看图只判内容，不判像素边界）。

**与 `sourceRect` 的分工**：同图多格**同屏引用**（一图多轨各取子区域）→ 轨上加
`sourceRect`；某一格要**独立当素材** → 先 `image_crop`。

**实现**：`src/image-crop.ts`（`gridToRect` / `rectWithin` / `summarizeCrop` 纯函数 +
`resolveCropInput` 五形态源解析 + `runImageCrop` 可注入 ffmpeg 与探针）。产物经 `saveLocalAssetBytes` 落资产（历史表 + 保护名单），
中间文件 `crop-tmp-*.png` 由 `finally` 删除。入参类拒收统一 `CS-AGENT-FIX`（agent 可自愈，对话流灰行「已自动调整，继续执行」，不画红）；文件不存在与「不是图片」报错分开。

### C11. `write_note`（REQ-036 复刻提效批三）

**用途**：把中间成果落成画布便签（`kind='sticky'`），用户可见可改，agent 也能读回。

**为什么需要**：上一轮复刻会话跑 173 步、**可见文本 0 块** —— 用户看不到任何中间成果。
skill 要求「拆解回核后落便签给用户过目」，但当时 38 个工具里**没有能写文本节点的**
（唯一 `write_script` 是「成片文案」语义且被故事板落地闸锁着，auto 模式下
`ask_user_choice` 又不提问）。模型搜了 `appendTextNode|createTextNode|noteNode` 未果，
纠结 6 轮、11 分钟后自我说服跳过。

**参数**：`title`（短标题）、`text`（正文）、`anchorNodeId?`（锚到该节点右侧，不传则落画布最下方）、
`sourceIds?`（血缘箭头）。

**读回通道**：`list_references` 的 `notes` 段会返回画布上所有 `text`/`sticky`/`prompt` 节点
（含本工具、`write_script`、分镜表），所以下一阶段不用重新推理上一轮结论。

**纪律**（写进总纲 skill）：每个阶段收尾 = `write_note` 落便签 + 回复里 1–3 行可见文本；
confirm 模式落完停下等过目，auto 模式落完直接继续（**便签都不省**）。

### C12. `media_probe`（REQ-036 C3，第 39 号工具）

**用途**：本地媒体文件（视频/音频）的元数据 + 响度**统一探针** —— 时长（秒）/ 分辨率 /
fps / 音轨数 / 容器 / 综合响度（LUFS）一次返回。

**背景**：拆解表头部需要时长/fps/音轨，响度对齐需要参考片 LUFS —— 此前散装在
`ffmpeg -i` 与 ebur128 的临场拼命令里，没有统一入口（SKILL §4 靠临场拼命令）。

**实现**：`ffmpeg -i` stderr 解析（`src/media-probe.ts`，解析纯函数用固定真机样本单测）
+ 响度复用 `probeLoudnessLufs`（ebur128）。**刻意不依赖 ffprobe**：随包分发只有
ffmpeg 单二进制，ffprobe 在打包产物里不存在（CV-188 同款口径）。响度只在有音轨时
测量；无声/失败不阻塞探针，`audioLoudnessLufs: null` 并附原因。

**响度对齐用法**（SKILL §4 口径）：参考片 media_probe 记 LUFS → 成片渲完再探一次 →
差值 >2 LUFS 调 BGM/旁白音量重渲。

### C13. `evidence_grid`（REQ-036 C2，第 40 号工具）

**用途**：爆款复刻拆解的**首选入口** —— 一次调用产出参考视频的「时间标注网格图 +
结构化清单 + 实测画面切换点」，替代 `inspect_image` 逐帧轮询（甜品会话实测几十次
调用才拼出一段，且画面与口播对不上）。

**管线**：`ffmpeg` 单次解码连续输出 —— `select` 自适应间隔采样（保实测帧 PTS）→
`showinfo` 回读实测时刻 → `scale`+`pad`+`drawtext`（时间戳/词标签）+`drawbox`
（切点红框）→ `tile` 拼网格分页。两个非显然的坑已实测钉死：`fps` 滤镜会把 pts
重写成整点（故用 select）；image2 缺省 CFR 会把首页复制到每一页（故 `-vsync 0`）。

**参数**：`videoPath`（必传）；`passes`（采样计划 `[{start,end,interval}]`，省略 =
整片概览 1s/格，密集段二次调用传该区间 + 0.1–0.3s/格）；`columns`/`rows`（缺省
4×3）；`cellPx`（缺省 480）；`transcriptPath`（可选 ASR 词级转写 JSON ——
schema 见后台需求文档 §2.3，提供时每格叠加台词词标签）；`markCuts`（缺省 true）。

**与 ASR 的关系**：`transcriptPath` 可选，**不传即出纯时间戳网格，能力立即可用**；
后台 ASR（另立需求）上线后 Agent 先转写再传路径，网格自动升级台词标注版。两批交付互不等待。

**产物**：跨项目证据目录 `dshHomePath('canvas-studio')/evidence/<指纹>/` 下的
`evidence-grid-NN-<起>-<止>s.jpg` ×N + `evidence-grid.json`（每格
timestampSec/page/row/col/label + cutPoints），`write_note` 落拆解便签时回链。

**边界**：切点检测与 `verify_teardown` 同一份函数（口径一致、不复制实现）；本工具
是拆解**证据**、verify_teardown 是表填完后的**回核**，互不替代。单网格 ≤48 格自动
分页，总量 ≤480 格（超出显式报错要收紧区间/加大 interval）。

### C14. `download_video`（REQ-036 C1，第 41 号工具）

**用途**：用户发链接说「复刻这条」的第一步 —— 抖音 / B站 / YouTube（v1 白名单，
其他站点明确报错）视频页 → yt-dlp 下载 → 探测 → 画布素材区（项目资产 + 画布视频
节点），`assetPath` 直接喂 media_probe / evidence_grid / verify_teardown。

**yt-dlp 分发**：**运行时按需下载**到 `dshHomePath('canvas-studio')/bin/yt-dlp/<版本>/`
（版本钉死 2026.10.26 + 官方 SHA2-256SUMS 校验，缓存命中也复检）；**不进安装包**
（体积 + 合规）。下载失败给手动放置路径指引（URL + 目标路径 + 期望 sha256）。

**错误分类**（可读文案，Agent 直接转述）：链接无效 / 站点不支持 / 视频需登录（v1
不带 cookie）/ 下载超时（默认 120s）/ 产物校验失败（`expectedDurationSec` 容差
max(2s, 20%)）/ 网络 / 不可用。

**版权提示**（工具描述内注明）：仅用于用户自备参考素材的拆解复刻，复刻产出默认替换原素材。

**真机验收项**（CI 不可测）：下载一条 B站公开视频 → `assetPath` 可被抽帧链路直接消费。


### 标准图生视频（3 步）

```
Step 1: image_generate(prompt="...")                     → 图片 URL + filename
Step 2: video_generate(prompt="...", filename=文件名)     → 视频 URL
```

产物落画布时自带 filename，**不需要**对每次生成产物重复调 `upload_image`（只有外部 URL 图片才需要）。

### 多参考合成（含角色一致性）

```
Step 1: character_sheet(filename=设计图, name="女主", lockedPrompt=...)  → 资产卡 + 锚点拼图 filename
Step 2: image_generate(prompt=lockedPrompt + 本镜动作, filenames=[锚点拼图, 场景概念图], shotRefs=["分镜 1 · 特写"])
Step 3: qc_shot(filename=本镜产物, shotRefs=["分镜 1 · 特写"])            → PASS / FAIL / WARN
Step 4: video_composite(prompt=六段式, filenames=[锚点, 场景图, 姿态帧], shotRefs=[...])
Step 5: music_generation(prompt="...", duration=成片真实时长 + 余量)      → bgmNodeId
Step 6: compose_video(clipIds=[...], bgmNodeId=..., scriptId=...)        → 成片
```

### 创作全流程（逐步确认模式）

> ⚠️ **步骤 2 / 4 是退役前的旧流程**（`write_screenplay` / `submit_screenplay_for_approval` /
> `submit_storyboard_for_approval` 均已随 REQ-022 下线）：现行入口是 **`write_storyboard` 落 `storyboard.json` →
> 用户在「拍摄定稿」覆盖层点「确认落地」**，审批门只剩第 8 步关键帧确认。

```
1. 需求澄清         ask_user_choice（一次一个问题）
2. 剧本 → 审批      write_screenplay → submit_screenplay_for_approval（等「批准」）  ← 已下线
4. 分镜 → 审批      submit_storyboard_for_approval（等「批准」）  ← 已下线（→ write_storyboard）
5. 资产卡           character_sheet（含角色的片子必经）
6. 逐镜关键帧       image_generate（lockedPrompt 原样开头 + shotRefs）
7. 逐镜质检         qc_shot（PASS 不重跑 / FAIL 只重跑该镜 / exhausted 上报）
8. 关键帧 → 确认    submit_keyframes_for_approval（等「确认关键帧」）
9. 逐镜视频         video_composite 多参考优先；chain 镜先 extract_last_frame
10. 文案            write_script
11. BGM             music_generation（时长 ≥ 成片真实时长）
12. 成片合成        compose_video（clipIds / bgmNodeId / scriptId）
```

---

## 2026-09-11 工具收敛

### 删除了什么

| 工具 | 后端端点 | 处置 |
|------|---------|------|
| `inpaint` | `image2inpaint` | 工具 + 端点 + `generate.ts` 分支 + `DISABLED_TOOLS` 守卫全部删除 |
| `style_transfer` | `image2styletransfer` | 同上 |
| `storyboard_generate` | `image2storyboard` | 工具 + 端点 + 分支删除；一并移出当时的门禁表（该表后由 `approval-gate.ts` 两张表取代） |
| `storyboard_split` | `image2splitegrid` | 工具 + 端点 + `splitStoryboard` / `gridDims` 删除 |
| `deduction` | `/generate/deduction` | **早于本次**（2026-08）即已移除，代码中从不存在 |

**决策依据（2026-09-11 用户拍板）**：这 4 个接口**不暴露给大模型使用**。
注意 `inpaint` / `style_transfer` 的后端端点本身是**可用**的（实测 `image2inpaint` 200 / 31.2s、
`image2styletransfer` 200 / 22.2s），删除属**产品决策**而非后端限制；「移出 `DISABLED_TOOLS`
并同步 skill 文案」的备选方案已作废。

### 同步改了什么

- `src/host-tools.ts`：4 个 `defineTool` 块、`DISABLED_TOOLS` / `guardDisabledTool`、当时的门禁表成员（现 `approval-gate.ts`）、`resultSchema` 与 JSDoc 引用。
- `src/generate.ts`：3 个端点分支、`splitStoryboard` / `gridDims`、`GenerateParams` 的 `styleFilename` / `gridnum` / `enhance` 字段。
- `src/config.ts`：`DRAMA_ENDPOINTS` 移除 `inpaint` / `styleTransfer` / `storyboard` / `spliteGrid`。
- `src/asset-capture.ts`：媒体白名单移除 4 项。
- `src/providers/types.ts`、`src/contracts/canvas.ts`、`src/projects.ts`：清理相关注释。
- `scripts/analyze-session.mjs`：移除工具分类与端点映射 4 项。
- `skills/`：`canvas-studio-creation`（SKILL.md + toolchain / prompt-writing / style-presets / consistency）
  与 `qwen-image-edit-writing` 移除全部教学与引用（内容源即 `skills/` 本身，2026-09-17 起不再需要任何同步步骤）。
- 测试：`workflow-gate`（改用 `video_generate` 作受控工具）、`generate`（P8.3 两条删除，新增收敛断言）、
  `asset-capture`、`skill` 四个文件同步。

### 有意保留的历史兼容

- `StudioCanvasOperationType` 仍保留 `'style-transfer'` / `'storyboard-split'` 成员，
  `client/canvas/labels.ts`、`CanvasEdges.tsx`、`CanvasNode.tsx`（`inpaint` 加载文案）、
  `NodeDetailDrawer.tsx`（`styleFilename` 展示解析）同样保留 —— **老项目画布上由这些工具生成的既有节点
  仍要能正常渲染与重试**。新节点不会再产生这些取值。

---

## 已修复问题清单

| # | 问题 | 状态 | 位置 |
|---|------|------|------|
| 1 | **图片参数规范**：所有需要图片输入的工具必须使用 `filename`，移除 `imageUrl`/`imageUrls` | ✅ 已修复 | `src/generate.ts`、`src/host-tools.ts` |
| 2 | **相对 URL 自动解析**：`upload_image` 接受相对 URL，内部补全为绝对 URL | ✅ 已修复 | `src/generate.ts` |
| 3 | **`video_composite` 的 `frame_index` 算法**：改为按时间轴均分而非数组下标 | ✅ 已修复 | `src/generate.ts` |
| 4 | **`video_generate` API 参数**：使用 `image1` 传递主参考图 | ✅ 已修复 | `src/generate.ts` |
| 5 | **上传响应格式兼容**：兼容 `{ filename }` / `{ name }` / `{ data: { filename } }` | ✅ 已修复 | `src/generate.ts` |
| 6 | ~~新增完整工具集（早期 9 工具版本）~~ | ⚠️ 已被 2026-09-11 收敛取代，见上文 | — |
| 7 | **`upload_image` 直读本地资产**：资产 URL 直接经 `registry.assetsDir` 读盘，不再 `fetch` 本地 webServer（loopback 403 导致上传必失败） | ✅ 已修复 | `src/generate.ts` `readSourceBytes` / `parseCanvasAsset` |
| 8 | **产物输出 schema 补齐 `filename`**：回传 Drama 文件名时触发 `additionalProperties: false` 校验失败，产物被丢弃 | ✅ 已修复 | `src/host-tools.ts` `resultSchema` / `renderResult` |
| 9 | **产物输出 schema 再次漏字段（CV-146）**：`resultSchema` 漏 `audioComposition`；`music_generation` 内联 schema 漏 `declaredDuration` 等 **5 个**字段。**与第 8 条同一个坑**。已补齐并新增编译期覆盖守卫 `MusicSchemaCoverage` / `ComposeSchemaCoverage`（漏字段时 `tsc` 失败并点名，已反向验证） | ✅ 已修复（2026-09-11） | `src/host-tools.ts` |
| 10 | **CV-145 误判撤回**：曾判定「带文件端点全挂」，实为探测脚本用了 1×1 占位图 → 后端解码崩 500。换真实尺寸图后 11 个带文件端点全部 200 | ✅ 已撤回（2026-09-10） | `docs/api-probe/archive/2026-09-10-file-endpoint-recheck.md` |
| 11 | **CV-146 同源风险：工具文档整体过时**（早期 9 工具版本、端点映射错误、`file:///Users/wl/...` 指向别的开发机） | ✅ 已修复（2026-09-11 全量重写） | 本文件 |
| 12 | **音频裁切无 agent 侧入口（BUG-002 / CV-245）**：ffmpeg 早已随包（CV-201）但 `skills/` 与工具描述对「裁切」零命中、也没有加工音频的工具 ⇒ 用户说「裁成 12–20 秒」只能自己报 ffmpeg 路径让模型拼 shell。补 `cut_audio`（能力 `audio-cut.ts` + 工具 + 指引互提），并加 `CutAudioSchemaCoverage` 防 schema 漏字段 | ✅ 已修复（2026-09-27） | `src/audio-cut.ts`、`src/host-tools.ts`、`skills/…/references/toolchain.md` |

---

## 验证清单

### 自动化覆盖

```
corepack yarn workspace canvas-studio build          # sync skills + clean + tsdown + tsc（双端）
corepack yarn workspace canvas-studio verify:loader  # 客户端 loader 冒烟
corepack yarn workspace canvas-studio test:smoke     # node --test tests/*.test.mjs
```

覆盖要点：
- `image_generate` 生成 / `retryOf` 重试语义 / 重试目标不存在时的错误处理
- `video_generate` 文生与首帧两条路径的端点与请求体契约（`image2videofl2va`）
- `video_composite` 双图 → `image2videofl2va`、多图 → `image2videoref2va`
- 供应商选择：默认 drama / `provider=fal` / 非法值报错 / provider 随节点持久化
- 音频通道：`audioRefs` 按序落 `audio1..audio3` 且走 REF2VA；`generate_audio` 缺省不发送
- `cut_audio` 裁切：真实 argv（`-ss/-i/-t/-vn/-map 0:a:0 -c:a libmp3lame`）/ 起点越界报错给可用区间、终点超长截尾 + warnings / 五类入参拒收 / 失败不留半成品 / 落卡血缘与 `renderCutAudioResult` / `approval-gate` 源码不得出现 `cut_audio`
- 上传端点形态与响应解析（`upload`，兼容四种响应形状）
- 工作流门禁：`video_generate` / `video_composite` 在 `confirm` 模式下被硬拦截，批准后放行
- **收敛断言**：4 个已删工具不再出现在注册表、媒体白名单与 `DRAMA_ENDPOINTS` 中

### 端到端验证步骤

| # | 步骤 | 期望 |
|---|------|------|
| 1 | `image_generate(prompt="一只猫")` | 画布出现图片，文件落盘 |
| 2 | `upload_image(imageUrl=产物URL)` | 返回 `filename` |
| 3 | `image_generate(prompt=..., filename=...)` | 图生图产物落盘 |
| 5 | 本地产物 `read_image(file_path=…)` 看图；只有远端句柄才 `image2vl(filename=..., prompt="描述画面")` | 画面分析（自己看图为首选证据；VLM 文字转述仅辅助参考，toolchain §7） |
| 6 | `character_sheet(filename=设计图, name="女主", lockedPrompt=...)` | 返回 `assetId` + 拼图 filename，`list_references` 的 `assets` 可见 |
| 7 | `qc_shot(filename=镜头图, shotRefs=["分镜 1 · 特写"])` | 返回 PASS/FAIL/WARN，结论写回节点 |
| 8 | `video_generate(prompt=..., filename=首帧图)` | 视频落盘可播放，端点命中 `image2videofl2va` |
| 9 | `video_composite(prompt=..., filenames=[3 张])` | 端点命中 `image2videoref2va` |
| 10 | `music_generation(prompt=..., duration=成片时长)` | mp3 落盘，`nodeId` 可作 `bgmNodeId` |
| 11 | `compose_video(clipIds=[...], bgmNodeId=...)` | 成片落盘，`audioComposition` 如实回报 |
| 12 | `list_shots` → `compose_video(replaces/… )` | 旧版自动失效、不进默认合成 |
| 13 | `cut_audio(audio=画布音频节点引用或文件名, start=12, end=20)` | 新音频节点落画布（血缘指向源节点、标题带区间、`duration` 实测），可直接作 `bgmNodeId`；`end` 超源长自动截尾并在 warnings 说明 |

> 真机验收（阶段 7）尚未完成：`music_generation` 与 `compose_video` 的「产物不再被 schema 丢弃」
> 需要在真实后端跑一次确认，`txt2audio` 的后端可用性至今未被真正验证过。
