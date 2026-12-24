# 画布工具链手册 · 公共底座与分册导览

> 原 67KB 单文件已按阶段拆为 **4 篇分册**（P1-3，2026-12-15）；本页只留**不随阶段变化的平台底座**与导览。
> 本页仍是**能力槽位绑定表 / 平台事实清单 / 调用节奏**的唯一事实源；工具参数表按阶段在下表各分册。

## 先看这里：阶段 → 读哪本（不要一次通读全部）

| 你在做什么 | 读哪本 | 里面有什么 | 阶段预算 | 核心交付物 |
|---|---|---|---|---|
| 写图像 / 视频 / 音频 / 镜头提示词前 | 本页 §能力槽位绑定表 | 6 个能力槽位 → 对应知识 skill | — | — |
| 任何阶段查平台契约 / 能力边界 / 调用节奏 | 本页 §平台事实清单 · §调用节奏 | filename 语义、读图通道、同步/异步纪律 | — | — |
| **故事板阶段**（S1：澄清 / 意图卡 / 故事板 / 参考素材 / 拆解参考片） | `toolchain-storyboard.md` | ask_user_choice / confirm_intent_card / write_storyboard、参考素材登记、download_video 与拆解工具 | 阶段一硬预算（数值/余额见回执末行；用户授权后本会话放开） | `write_storyboard` |
| **素材与逐镜阶段**（S2：出图 / 出视频 / 一致性 / 画面分析 / 逐镜 HTML） | `toolchain-shots.md`、`web-native-authoring.md` | 两类 filename、image_generate / video_generate / character / look_card、视频参数现状、供应商差异；web-native 逐镜 HTML | 无次数配额（仅熔断） | `character_sheet` / `character_generate` / `image_generate` / `video_composite` / `upload_image` / `web_write_shot_html` / `web_render_shot` |
| **声音与文案阶段**（S3：配音 / 配乐 / 节拍 / 字幕 / 文案） | `toolchain-voice.md` | tts_voiceover / tts_narration / music_generation / cut_audio / analyze_beats / snap_cuts_to_beats、BGM 时长铁律、subtitle_burn；写文案见 `toolchain-shots.md` §文案小节 | 无次数配额（仅熔断） | `tts_narration` / `tts_voiceover` / `music_generation` / `subtitle_burn` / `write_script` |
| **合成交付阶段**（S4：拼片 / web-native 合成 / 混排成片） | `toolchain-assemble.md` | compose_video、web_* 工具、混排成片 | 无次数配额（仅熔断） | `web_render_timeline` / `compose_video` |
| **质检阶段**（S5：opt-in 质检报告） | `toolchain-assemble.md` §质检 | qc_shot 报告口径（成片交付且用户明确要求时才调） | 无次数配额（仅熔断） | `qc_shot` |

> 步骤级导航见 `step-cards.md`（做某一步前只读对应行）；**阶段一（故事板期）有硬预算**，数值与余额以每次回执末行的回显和拒收回执为准；**阶段二（故事板落地后）没有次数配额**，只有三条防循环熔断（同参连续失败 / 连续只读探测无产出 / 同目标重复生成）；`web_preview_open` 与 `submit_keyframes_for_approval` 免计次；用户明确表态要继续时可调 `extend_stage_budget` 逐字引用原话，放开本会话阶段一预算（回执末行回显余额）。
> 故事板阶段只读 `screenplay.md` / `shot-format.md` / `intent-card.md` 与 `tool-contracts.md` §1（知识型另加 `structure-patterns.md` / `knowledge-sources.md`，本页 §平台事实清单按需查）；
> **故事板写出来之前不要读** `toolchain-shots.md` / `toolchain-voice.md` / `toolchain-assemble.md` / `web-native-authoring.md`。

## 能力槽位绑定表（CV-319，写提示词前先查这里）

6 个能力槽位对应知识型 skill。**写图像 / 视频 / 音频 / 镜头提示词前，先按本表加载对应 skill**，再读 `prompt-writing.md`。总纲**有意不点名具体 skill**——新增知识型 skill 只改本表一处，总纲永不过期。

| 槽位 | 当前 skill | 用途 | 加载后必读 |
| --- | --- | --- | --- |
| `video-prompt` | `h3-prompt-writing` | 视频提示词（Ref2VA / FL2VA / I2VA / L2VA / T2VA） | 对应模式的 IR 字段表（Ref2VA 六段式读 `references/ref-en.txt`、FL2VA 三段式读 `references/base-en.txt`） |
| `image-t2i` | `krea2-turbo-writing` | 文生图提示词 | 九段式结构、正向改写规则、打光与文字渲染词表 |
| `image-edit` | `krea2-edit-writing` | 图生图 / 改图提示词 | 指令式四段式、多参考图 4 席位分工、分步链式 |
| `audio-music` | `music-prompt-writing` | BGM / 配乐提示词 | 五维必写项 |
| `audio-voice` | `voiceover-writing` | 配音 / 旁白声音设计 | 七维声音设计 |
| `camera-language` | `cinematic-moves` | 镜头语言 / 运镜词汇 | 运镜术语表 |

**槽位纪律（CV-331 起）**：

- 本表**只登记内置 skill**。一个槽位**至多一个**知识型 skill 占用；新槽位由平台单方面增加，本表是唯一改动点。
- **用户上传的 skill 不参与本表、不占用槽位**（P3 拍板）：它靠 catalog 自动发现 + 激活集装载生效，与内置 skill 在装载上同权。所以本表 6 个槽位永远只指向内置实现 —— 用户 skill 抢不走、也不会因为本表读取失败而顶掉内置。
- 用户安装的知识型 skill **只能声明知识**（格式规范、参数含义、词表），**不得声明流程、审批门与工具契约**——越界声明不生效。
- 决策型（编排 / 导演型）skill **不开放**用户安装，平台掌控。
- **加载门禁（2026-12-22）**：写图像 / 视频 / 音频提示词前必须已加载对应槽位 skill —— 宿主会拒收未加载的生成工具调用（`tts_*` → `audio-voice`、`music_generation` → `audio-music`、`image_generate` 无参考图 / `image_generate_withtxt` / `character_sheet` → `image-t2i`、`image_generate` 带参考图 → `image-edit`、`video_*` → `video-prompt`）；加载失败一次即降级放行，`skill` 加载不计分册额度、不计入 S1 墙钟。意图卡回执会直接点名当前必须加载的 skill。

## 平台事实清单（CV-319 从总纲下沉）

这些是**平台契约与能力事实**，不随创作流程变化，也**不属于任何 skill 的风格知识**。总纲已不再复述，细则以本节为准。

1. **只有 `filename` 这一种文件入参**——不能直接传图片 URL。需要图片输入的工具一律吃 Drama Backend 的服务器文件名。
2. **两类 filename，可消费性不同**：见下文「两类 filename」节。产物名直接入参会在约 0.1s 内 500，且后端把「文件不存在」与「服务端错误」统一报成 `Internal Server Error`，**看不出真因**。
3. **图片类同步阻塞 / 视频类异步**（后端 0.5.0 起）：见上文「调用节奏」节。图片类「打断」只是本地中断 fetch，服务端任务不回收。
4. **画幅**：`aspectRatio` 同一项目保持一致、不要混用。视频类工具（`video_generate` / `video_composite`）**只支持 16:9 / 9:16**，传 1:1 会被参数校验拒绝；1:1 仅限图片类工具。
5. **`sourceUrls` 必填**：调 `image_generate` / `video_generate` / `video_composite` 时，把本次用到的参考图产物 URL（此前工具结果里的 `url` 字段）填进 `sourceUrls`——画布据此画流程箭头（血缘边），用户靠它理解制作链路。
6. **`shotRefs` 逐镜对位**：逐镜生成关键帧 / 视频时把 `shotRefs` 设为该镜分镜卡（提交分镜后工具结果会列出每张卡标题，如「分镜 1 · 特写」），画布会把产物连到对应分镜卡并排在其右侧，形成逐镜对照。
7. **当前创作模型可以直接读图**（2026-11-04 起网关模型行显式声明 `input: [text, image]`）：`read_image(file_path=…)` 读**项目内本地图片**（`web_render_shot` 的评审图 / 抽帧 PNG、落盘素材）是画面类判据的**首选证据**。三条边界：① `read_image` 只认本地文件路径——产物 `url`、`filename` 句柄、`@ref[...]` 都不是图片输入，别塞进去（`web_render_shot` 的抽帧 / 评审图回执**已经直接给磁盘路径**，拿它就读，不要 `ls` / `find` 去找）；② `image2vl` / `video2vl` 是**后端另一个 VLM 的文字转述**，非 ASCII 字形与数字抄录不可靠（真机同一帧先后报 1.15 / 1.2 / 0.68），只作辅助参考，**不得当事实**；③ 精确位置 / 颜色 / 透明度用 `inspect_image` 的像素数值，不要靠「看一眼」下结论。**web-native 逐镜画面核对先读 J5 评审大图**（`build/web-native/<shotId>-snapshot-large.jpg`，2×2 @960px），看不清才 `image_crop` 原抽帧的那一格，禁止一上来读全尺寸原图（§7.8）；评审拼版图 / J5 评审大图只用于 `acceptance` 逐条核对与写一句观察，**不得据此发起重渲**（逐帧原图仍禁读，见 SKILL 工程卫生第 4 条）。若某次 `read_image` 仍报 `does not declare image input`，说明本次会话路由没声明图像输入——**明确告知用户「未做画面自检」并改走 `image2vl`**，不要反复重试、不要自写 PNG 解码脚本。
8. **对话附件自动转存**：用户在对话里贴的图片附件会被画布自动落为参考素材节点（自动标记为参考，进参考托盘与 `list_references`），消息正文自动追加 `@ref[文件名]` 引用标记。**逐字使用该 token** 当 `filename`/`filenames`——标题就是文件名（常为 UUID 形态），不要改写或「美化」。需要判断画面：本地产物直接 `read_image(file_path=…)`；只有远端句柄才走 `image2vl(filename="@ref[文件名]")`，且其文字结果只作辅助参考。 **`@ref[id]` 找本地图的固定路径**：先 `list_references` 看回执里的「本地图 `assets/<文件名>`」→ 与会话 cwd 拼成绝对路径 → 直接 `read_image`；不必 `bash ls` 探测。**附件 filename 由画布后台回填，不要对附件再调 `upload_image`。**
9. **全局资产库引用**：用户提到既定角色 / 场景 / 物件 / 群像（按名称或别名，如「女主」「雨夜巷弄」）时，system prompt 的「全局资产库」小节或 `list_references` 的 `library` 字段里有 `id=lib:<uuid>`——要作参考图 / 文件引用时**逐字使用** `@ref[lib:<id>]`（裸 `lib:<id>` 同样可解析），Host 自动把该资产的媒体物化到当前项目并换出可用 filename；**不得改写、翻译或截断 id**。库条目没有媒体文件时会明确报错，此时只按名称 / 别名用它的文字信息，**不要把 id 硬塞进 filename**。
10. **产物 URL 只用于展示**：`image_generate` / `video_generate` 等返回的 `url` 用途只有三个——展示给用户、画布血缘、`upload_image` 取 filename。**不是本地图片路径，不能直接喂 `read_image`**。要判断画面内容：产物已落盘到项目内时直接 `read_image(file_path=…)`；只有远端句柄时先 `upload_image(imageUrl=url)` 拿 `filename`，再 `image2vl(filename=…, prompt=「描述/检查…」)` 拿文字结果（视频用 `video2vl`）；`image2vl` 的文字转述只作辅助参考，精确数字 / 字形一律以像素统计或数据原表为准。无需内容判断就直接文字汇报产物（尺寸 / 数量 / URL）。
11. **图内文字修复**：`image_fix`（Boogu 特化）已随后端改版下线（2026-11-22）；画面文字出错时用 `image_generate_withtxt` 带原画面描述 + 修正后的文字规格重出。结构性改图（换构图、改风格、重绘）走 `image-edit` 槽位的 skill。
12. **像素真值只有 `inspect_image` 一个来源**：定位素材上的物理区域（表盘屏幕暗区、白底边缘）用 `mode:"bbox-dark"` / `"bbox-bright"`，返回的画布百分比中心与宽高可直接用于 web-native HTML 的 CSS 百分比布局；主色用 `mode:"colors"`。**禁止手写 PNG 解码脚本（node:zlib 手解）、禁止找 PIL / ffprobe 探像素**——环境里没有，写了就是白烧 25 分钟（真机实证）。
13. **临时脚本写进项目内目录**（如项目根 `build/`）：`/tmp` 会被沙箱清空，写进去 = 返工一遍（真机实证）。
14. **只查项目与 `skills/` 分册，不查宿主实现源码**：宿主行为 / 工具契约只认 `tool-contracts.md` / `quick-reference.md` 与本页；**不要 grep / find / read `canvas-studio/src`（以及 `lib/` / `scripts/` / `tests/` / `docs/`）——创作会话会被工具层直接拒收**。只允许查当前项目目录与 `skills/` 下的分册（且 grep / find 限定在明确子目录，不做仓库根全仓扫描：全仓 grep 单次 8s+ 且混入上游 submodule 与构建产物噪声）。项目元信息（清单 / 工作流状态）以 system prompt「VideoBuddy 当前阶段」小节给出的 `projects.json` 路径为事实源，不要在 `~/.videobuddy` 下猜路径。
15. **多行脚本落盘一律用 `write` 工具，不要内联 `node -e "…"`、也不要靠 heredoc 硬扛**（2026-10-26 + 2026-11-06 两次真机实证）：① 宿主 shell 对带引号 / 中文路径的多行内联脚本会吃掉引号，node 落进 REPL 等 stdin → 挂满熔断，持久 shell 里后续命令排队连环挂（一次烧 10 分钟）；② **根因已定位（2026-11-06）：持久 shell 是交互式 bash，命令里只要出现 `!word`（`!m`、`!ok`、`!hasExit`、`!t.fadeFrames`）就触发历史展开 `event not found`，整行在任何命令执行前被丢弃，连结束标记一起消失** ⇒ 工具白等到超时、文件根本没生成（事后 `ls build/` 为空）。同会话 16 次超时**全部**含 `!word`（合计白等 80.9 分钟），只含 `!==` 的 4 条则 0.2–0.4s 正常返回 —— 与 heredoc 无关，heredoc 本身是好的。正确写法：`write(filePath: "<项目根>/build/val.mjs", content: …)` 一次落盘（超 30KB 的长脚本同样适用），再 `bash: node build/val.mjs`；确实要写内联命令时把 `!x` 改写成 `x === false`。**落盘后先 `node --check build/val.mjs` 验语法**，别把语法错带进下一步。
16. **QC 铁律：动画轨先看窗口末帧再定论**（2026-10-26 真机实证）：抽帧号落在动画飞行窗口内（逐帧回执报告的 `animationWindows`，或直接用 `web_preview_open` 定位该帧）＝ 该帧在动画飞行中，位移/透明度异常是**过程快照不是 bug** —— 曾把 maskReveal 中段的标题判成「偏移 ~100px」，烧 4 轮排查。先对窗口、再看末帧；两帧对比一致才允许报布局问题。
17. **禁止把大 JSON 全量 dump 进上下文**（2026-10-26 会话取证）：反复把整份 storyboard.json / manifest cat 进回复是**上下文死亡螺旋**的头号推手——10MB 会话、4 次 compaction，每步 prefill 从 27s 恶化到 41s。读大文件一律**定向提取**（jq / python 片段 / grep 字段），回复里只带结论与关键行；连续探查类操作**合并成一次脚本**跑，不要「想一下、探一根针」逐次调用。

## 调用节奏：图片类逐个来，视频类批量提交（先读这一节）

Drama Backend 的**图片 / 音频 / 分析类**端点是**同步阻塞 + 单任务**——同刻只处理一个请求，一次 POST 等到出片才返回。**并发提交只会排队，不会加速**（实测 A 9.4s / B 18.7s，两个一起发墙钟仍是 18.7s）。

- **异步任务**（业务 API 全异步；客户端在途任务数受限，仍建议逐个调用等结果）：`upload_image`、`image_generate`、`image_generate_withtxt`、`character_generate`、`character_sheet`、`image2vl` / `video2vl` / `asr2txt` / `qc_shot`、`music_generation`、`tts_voiceover`、`tts_narration`（内部已串行，一次调用里不要并发）
- **不受约束**（本地执行，不占后端）：`compose_video`、`extract_last_frame`、`cut_audio`、`cut_video`（视频裁剪：本地 ffmpeg 重编码，区间左闭右开、0.1s 级切点，落新视频节点，可继续裁剪 / 烧字幕 / 作 compose_video 的 clipIds），以及其余本地工具——`image_crop` / `image_matting` / `inspect_image` / `verify_teardown` / `teardown_store` / `media_probe` / `evidence_grid` / `analyze_beats` / `snap_cuts_to_beats` / `import_csv` / `series_manage` / `episode_brief`（`download_video` 走 yt-dlp 同样不占后端槽）
- 逐镜出图 / 上传时，**一个镜头跑完再起下一个**；`upload_image` 也一样逐个来（step-cards.md 第 7 步）。

**例外：视频已改异步（后端 0.5.0，CV-237）**——`video_generate` / `video_composite` 提交即返回（202 + job_id），ComfyUI 自行排队串行执行。**非 chain 镜的视频调用在同一个回合内一次性全部发出**（step-cards.md 第 9 步批量提交），不要等上一镜出片；chain 镜依赖上一镜末帧，按链序自然串行。每个任务由系统独立跟踪（30s 轮询），**不要重复提交同一镜**。

