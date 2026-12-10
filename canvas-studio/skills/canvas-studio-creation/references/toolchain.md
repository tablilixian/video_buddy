# 画布工具链完整手册（按需查阅）

> 本文是**工具链与平台事实的唯一事实源**：工具参数表、占位工具降级、视频供应商差异、参数现状，以及**能力槽位绑定表**与**平台事实清单**（CV-319 从总纲下沉）。
>
> 总纲只做路由与安全协议，**不再复述**这里的规则 —— 需要细则时读本文。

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

## 平台事实清单（CV-319 从总纲下沉）

这些是**平台契约与能力事实**，不随创作流程变化，也**不属于任何 skill 的风格知识**。总纲已不再复述，细则以本节为准。

1. **只有 `filename` 这一种文件入参**——不能直接传图片 URL。需要图片输入的工具一律吃 Drama Backend 的服务器文件名。
2. **两类 filename，可消费性不同**：见下文「两类 filename」节。产物名直接入参会在约 0.1s 内 500，且后端把「文件不存在」与「服务端错误」统一报成 `Internal Server Error`，**看不出真因**。
3. **图片类同步阻塞 / 视频类异步**（后端 0.5.0 起）：见上文「调用节奏」节。图片类「打断」只是本地中断 fetch，服务端任务不回收。
4. **画幅**：`aspectRatio` 同一项目保持一致、不要混用。视频类工具（`video_generate` / `video_composite`）**只支持 16:9 / 9:16**，传 1:1 会被参数校验拒绝；1:1 仅限图片类工具。
5. **`sourceUrls` 必填**：调 `image_generate` / `video_generate` / `video_composite` 时，把本次用到的参考图产物 URL（此前工具结果里的 `url` 字段）填进 `sourceUrls`——画布据此画流程箭头（血缘边），用户靠它理解制作链路。
6. **`shotRefs` 逐镜对位**：逐镜生成关键帧 / 视频时把 `shotRefs` 设为该镜分镜卡（提交分镜后工具结果会列出每张卡标题，如「分镜 1 · 特写」），画布会把产物连到对应分镜卡并排在其右侧，形成逐镜对照。
7. **当前创作模型可以直接读图**（2026-11-04 起网关模型行显式声明 `input: [text, image]`）：`read_image(file_path=…)` 读**项目内本地图片**（`render_composition` 的抽帧 PNG、落盘素材）是画面类判据的**首选证据**。三条边界：① `read_image` 只认本地文件路径——产物 `url`、`filename` 句柄、`@ref[...]` 都不是图片输入，别塞进去（`render_composition` 的抽帧 / 静帧回执**已经直接给磁盘路径**，拿它就读，不要 `ls` / `find` 去找）；② `image2vl` / `video2vl` 是**后端另一个 VLM 的文字转述**，非 ASCII 字形与数字抄录不可靠（真机同一帧先后报 1.15 / 1.2 / 0.68），只作辅助参考，**不得当事实**；③ 精确位置 / 颜色 / 透明度用 `inspect_image` 的像素数值，不要靠「看一眼」下结论。**web-native 逐镜画面自检先读 J5 评审大图**（`build/web-native/<shotId>-snapshot-large.png`，2×2 @960px），看不清才 `image_crop` 原抽帧的那一格，禁止一上来读全尺寸原图（§7.8）。若某次 `read_image` 仍报 `does not declare image input`，说明本次会话路由没声明图像输入——**明确告知用户「未做画面自检」并改走 `image2vl`**，不要反复重试、不要自写 PNG 解码脚本。
8. **对话附件自动转存**：用户在对话里贴的图片附件会被画布自动落为参考素材节点（自动标记为参考，进参考托盘与 `list_references`），消息正文自动追加 `@ref[文件名]` 引用标记。**逐字使用该 token** 当 `filename`/`filenames`——标题就是文件名（常为 UUID 形态），不要改写或「美化」。需要判断画面：本地产物直接 `read_image(file_path=…)`；只有远端句柄才走 `image2vl(filename="@ref[文件名]")`，且其文字结果只作辅助参考。 **`@ref[id]` 找本地图的固定路径**：先 `list_references` 看回执里的「本地图 `assets/<文件名>`」→ 与会话 cwd 拼成绝对路径 → 直接 `read_image`；不必 `bash ls` 探测。**附件 filename 由画布后台回填，不要对附件再调 `upload_image`。**
9. **全局资产库引用**：用户提到既定角色 / 场景 / 物件 / 群像（按名称或别名，如「女主」「雨夜巷弄」）时，system prompt 的「全局资产库」小节或 `list_references` 的 `library` 字段里有 `id=lib:<uuid>`——要作参考图 / 文件引用时**逐字使用** `@ref[lib:<id>]`（裸 `lib:<id>` 同样可解析），Host 自动把该资产的媒体物化到当前项目并换出可用 filename；**不得改写、翻译或截断 id**。库条目没有媒体文件时会明确报错，此时只按名称 / 别名用它的文字信息，**不要把 id 硬塞进 filename**。
10. **产物 URL 只用于展示**：`image_generate` / `video_generate` 等返回的 `url` 用途只有三个——展示给用户、画布血缘、`upload_image` 取 filename。**不是本地图片路径，不能直接喂 `read_image`**。要判断画面内容：产物已落盘到项目内时直接 `read_image(file_path=…)`；只有远端句柄时先 `upload_image(imageUrl=url)` 拿 `filename`，再 `image2vl(filename=…, prompt=「描述/检查…」)` 拿文字结果（视频用 `video2vl`）；`image2vl` 的文字转述只作辅助参考，精确数字 / 字形一律以像素统计或数据原表为准。无需内容判断就直接文字汇报产物（尺寸 / 数量 / URL）。
11. **图内文字修复**：`image_fix`（Boogu 特化）已随后端改版下线（2026-11-22）；画面文字出错时用 `image_generate_withtxt` 带原画面描述 + 修正后的文字规格重出。结构性改图（换构图、改风格、重绘）走 `image-edit` 槽位的 skill。
12. **像素真值只有 `inspect_image` 一个来源**：定位素材上的物理区域（表盘屏幕暗区、白底边缘）用 `mode:"bbox-dark"` / `"bbox-bright"`，返回的画布百分比中心与宽高与 `render_composition` 的 box 同口径、直接填轨道；主色用 `mode:"colors"`。**禁止手写 PNG 解码脚本（node:zlib 手解）、禁止找 PIL / ffprobe 探像素**——环境里没有，写了就是白烧 25 分钟（真机实证）。
13. **临时脚本写进项目内目录**（如项目根 `build/`）：`/tmp` 会被沙箱清空，写进去 = 返工一遍（真机实证）。
14. **探查宿主实现只查 `canvas-studio/` 子目录**：grep / find 一律限定 `canvas-studio/src` 等明确子目录，**不做仓库根全仓扫描**（全仓 grep 单次 8s+ 且混入上游 submodule 与构建产物噪声）。项目元信息（清单 / 工作流模式）以 system prompt「执行模式」小节给出的 `projects.json` 路径为事实源，不要在 `~/.videobuddy` 下猜路径。
15. **多行脚本落盘一律用 `write` 工具，不要内联 `node -e "…"`、也不要靠 heredoc 硬扛**（2026-10-26 + 2026-11-06 两次真机实证）：① 宿主 shell 对带引号 / 中文路径的多行内联脚本会吃掉引号，node 落进 REPL 等 stdin → 挂满熔断，持久 shell 里后续命令排队连环挂（一次烧 10 分钟）；② **根因已定位（2026-11-06）：持久 shell 是交互式 bash，命令里只要出现 `!word`（`!m`、`!ok`、`!hasExit`、`!t.fadeFrames`）就触发历史展开 `event not found`，整行在任何命令执行前被丢弃，连结束标记一起消失** ⇒ 工具白等到超时、文件根本没生成（事后 `ls build/` 为空）。同会话 16 次超时**全部**含 `!word`（合计白等 80.9 分钟），只含 `!==` 的 4 条则 0.2–0.4s 正常返回 —— 与 heredoc 无关，heredoc 本身是好的。正确写法：`write(filePath: "<项目根>/build/val.mjs", content: …)` 一次落盘（超 30KB 的长脚本同样适用），再 `bash: node build/val.mjs`；确实要写内联命令时把 `!x` 改写成 `x === false`。**落盘后先 `node --check build/val.mjs` 验语法**，别把语法错带进下一步。
16. **QC 铁律：动画轨先看窗口末帧再定论**（2026-10-26 真机实证）：抽帧号落在某轨的动画窗口内（`render_composition` 报告的 `animationWindows`）＝ 该帧在动画飞行中，位移/透明度异常是**过程快照不是 bug** —— 曾把 maskReveal 中段的标题判成「偏移 ~100px」，烧 4 轮排查。先对窗口、再看末帧；两帧对比一致才允许报布局问题。
17. **禁止把大 JSON 全量 dump 进上下文**（2026-10-26 会话取证）：反复把整份 storyboard.json / manifest cat 进回复是**上下文死亡螺旋**的头号推手——10MB 会话、4 次 compaction，每步 prefill 从 27s 恶化到 41s。读大文件一律**定向提取**（jq / python 片段 / grep 字段），回复里只带结论与关键行；连续探查类操作**合并成一次脚本**跑，不要「想一下、探一根针」逐次调用。

## 调用节奏：图片类逐个来，视频类批量提交（先读这一节）

Drama Backend 的**图片 / 音频 / 分析类**端点是**同步阻塞 + 单任务**——同刻只处理一个请求，一次 POST 等到出片才返回。**并发提交只会排队，不会加速**（实测 A 9.4s / B 18.7s，两个一起发墙钟仍是 18.7s）。

- **异步任务**（业务 API 全异步；客户端在途任务数受限，仍建议逐个调用等结果）：`upload_image`、`image_generate`、`image_generate_withtxt`、`character_generate`、`character_sheet`、`image2vl` / `video2vl` / `asr2txt` / `qc_shot`、`music_generation`、`tts_voiceover`、`tts_narration`（内部已串行，一次调用里不要并发）
- **不受约束**（本地执行，不占后端）：`compose_video`、`extract_last_frame`、`cut_audio`，以及其余本地工具——`image_crop` / `image_matting` / `inspect_image` / `verify_teardown` / `teardown_store` / `media_probe` / `evidence_grid` / `analyze_beats` / `snap_cuts_to_beats` / `import_csv` / `series_manage` / `episode_brief`（`download_video` 走 yt-dlp 同样不占后端槽）
- 逐镜出图 / 上传时，**一个镜头跑完再起下一个**；`upload_image` 也一样逐个来（SKILL.md 第 7 步）。

**例外：视频已改异步（后端 0.5.0，CV-237）**——`video_generate` / `video_composite` 提交即返回（202 + job_id），ComfyUI 自行排队串行执行。**非 chain 镜的视频调用在同一个回合内一次性全部发出**（SKILL.md 第 9 步批量提交），不要等上一镜出片；chain 镜依赖上一镜末帧，按链序自然串行。每个任务由系统独立跟踪（30s 轮询），**不要重复提交同一镜**。

## 两类 filename：可消费性完全不同（CV-155，最常踩的坑）

| 类别 | 形态 | 来源 | 能否作入参 |
| --- | --- | --- | --- |
| **参考句柄** | `asset_id`（UUID，如 `c2700b9e-4dee-4e9b-be77-388bfc3bd514`；老通道回 `ref-xxxxxxxx.png`） | `upload_image` 返回，或 `@ref[...]` / `look_card` 解析结果 | ✅ 所有带文件端点通用 |
| **后端产物名** | `img_01287_.png`、`z-image_00852_.png` | 生成类工具结果里的 `filename` 字段 | ❌ 约 0.1s 内笼统 500 |

后端把「文件不存在」与「服务端错误」统一报成 `Internal Server Error`，所以把产物名当入参**看不出真因**（2026-09-11 实测定案，证据见 `docs/api-probe/archive/2026-09-11-filename-consumability.md`）。

把**产物**喂给下游的合规路径（二选一）：

1. `@ref[节点 id 或标题]` —— Host 会把节点上的产物名自动换成句柄（`resolveRefFilenames`），**这是首选**；
2. `upload_image(imageUrl=产物url)` —— 显式取句柄（返回 `asset_id`，形如 UUID）。

> ⚠️ 句柄与画布节点 id **形态同形**（都是 UUID）。别拿形态去猜：裸传画布节点 id 会被 `CS-USER-002` 拒绝（判据是「本项目画布上真有这个节点」）；`upload_image` 返回的 `asset_id` 则可以直接当 filename 传。

> 画布节点 `filename` 字段的不变式 = **恒为后端当前可用的名字**：产物节点被引用时会被就地换成句柄。你手里留着的旧产物名不要原样传，用 `@ref` 重新取。


| 工具 | 用途 | 关键参数 |
| --- | --- | --- |
| ask_user_choice | 点选式提问（澄清阶段必用） | question、options[]（推荐项加「（推荐）」）、allowFreeText?（缺省开启自由输入框，false 隐藏）、multiSelect?（true 为多选，答案以「、」拼接） |
| confirm_intent_card | **一次性字段级意图卡**（2026-11-05，阶段一唯一打断；细则见 `references/intent-card.md`） | `fields`（JSON 字符串，1–12 项：key/label/value/source/reason?/confidence?/kind?）、`question?`；五段分区 explicit / inferred / conflict / needsUser / defaults，卡片逐字段可编辑、一次提交。答案以 JSON 字符串回流；放手跑不弹卡、超时按默认值继续 |
| submit_keyframes_for_approval | 关键帧提交确认（**REQ-022 后唯一的对话流审批门**）（**条件门**：仅当本镜逐镜出图（按需、默认不出）实际产出过关键帧时才提交；一张都没出则跳过直接进第 9 步） | summary? |
| image_generate | 文生图 / 图生图（单或多参考）；画风写进 prompt（0.7.0 对拍：style 参数随 txt2imageanime 端点退役）；**模型路由 R-P1-03：Host 逐次现算端点——prompt 含要显示到画面的文字（引号框住）自动走 Qwen 文字渲染，无字自动走 Krea2，你不必为选端点纠结**；**重出样张 / 参考图必传 `replaces`**（旧图自动失效退出参考池，CV-159） | prompt（画风描述写在这里）、aspectRatio、resolution?、filename?（单参考图）、filenames?（最多 4 张多参考图，CV-189）、replaces?（被取代图片节点的 id）、shotRefs?（关联分镜卡）、autoFixText?（默认 true） |
| image_generate_withtxt | **文字渲染特化**（CV-270，Qwen Image 2.1）：prompt 含**要显示到画面上的文字**（片名字幕卡/海报标题/标语招牌/封面）时用，中文可逐字正确（探针实测）；与 image_generate 在纯文生图上**等价**（路由按提示词改道，无字图会自动降级 Krea2）；**纯文生无参考图入参**（要参考已有图 → image_generate；已出图文错了 → 本工具带修正后的文字规格重出）。**要渲染的文字逐字写清**（内容+位置/字体/排版，如「片名《剑归江湖》用大字竖排在画面右侧」） | prompt（含要渲染的文字规格）、aspectRatio、resolution?、replaces?（被取代图片节点 id）、sourceUrls?、shotRefs?（带字幕/招牌等文字的关键帧应传） |
| validate_manifest | **离线 manifest 体检**（R9-P1b，2026-11-14 复盘 #10）：毫秒级、零副作用（不渲染/不落盘/不建节点）。传 `manifestPath`（绝对路径）⇒ 三段式报告一次列全：schema 全量错误 + 编排体检（C2 合并形态）+ 文字容量预估（估算口径）+ 字体存在性预检。手写/脚本 manifest 渲染前必过；渲染报错后用它定位全部问题，修完确认全绿再渲（别用渲染试错） | manifestPath（manifest JSON 绝对路径） |
| image_matting | **纯色底抠透明底**（CV-394，REQ-036 复刻复盘批）：把白底/纯色底的产品图、logo、精灵图转成**真 alpha PNG**（产物 `<原名>-alpha.png` 落同目录，render_composition 的 image 轨直接引用）。标准链路：生图提示词固定「纯白背景」→ 本工具（key 缺省 white）→ inspect_image `mode:"profile"` 核对 colorType=6。边界 = 只抠单一底色，毛发/透明玻璃等软边题材质量一般 | filePath（源图绝对路径，png/jpg/webp）、key?（white/black/green/magenta/#RRGGBB，缺省 white）、similarity?（抠取宽度 0–1，缺省 0.28；底色不纯提到 0.35–0.5）、blend?（边缘羽化 0–1，缺省 0.12） |
| image_crop | **拼贴/精灵图裁切**（REQ-036 复刻提效批二）：从整图里裁出子图落为**项目资产**（可直接 `upload_image` 拿后端文件名，或绝对路径喂 image_matting / inspect_image）。**某一格要独立当素材就走它**；同图多格**同屏引用**才用 image 轨的 `sourceRect`。返回自带尺寸 / 四边色 / 主色 / 8×4 亮度图 —— 读图给语义（`read_image` 看产物图），「裁对了没有」以这组可复算数字为准（语义看图只判内容，不判像素边界）。**不要写 PIL/numpy 裁切脚本**（上一轮自写 52 次、占掉 28% 模型时间，且手搓产物没有血缘） | source（项目内绝对路径或画布资产 URL）、grid?（{rows,cols,row,col}，**从 1 起**，拼贴首选）、rect?（{x,y,w,h}，x/y 是**左上角**像素）—— grid 与 rect 二选一 |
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
| character_generate | 角色设计图 → 角色立绘 / 三视图（**只要一张立绘图、不建资产卡**；一致性锚点走 character_sheet） | filename（角色设计图，来自 upload_image）、aspectRatio?、shotRefs?（关联分镜卡） |
| character_sheet | 定妆照 / 角色设计图 → **一致性资产卡**：四视图立绘拼图整图作唯一锚点（进参考托盘）+ 冻结 SAME 块；**同名卡整体覆盖**（纠正冻结描述的路径） | filename（定妆照/设计图，来自 upload_image 或 `@ref[...]`）、name（稳定角色名，如「女主」）、lockedPrompt（与用户确认后的 SAME 块）、negativePrompt?、sourceUrls? |
| look_card | **Look 卡**（CV-157）：5 项 tokens 冻结成 `role=style` 资产卡，逐镜逐字节注入；**不调后端**（样张由 image_generate 出）；`Look · ` 前缀自动补、**同名整体覆盖** | name（短名，如「雨夜霓虹」）、lockedPrompt（5 行 `色彩：`…`节奏：`）、referenceFilename?（锚点：`@ref[节点标题]` / 节点 id / 文件名；缺省=纯文字注入，不占参考位）、negativePrompt? |
| image2vl | 画面分析（VLM） | filename（**句柄**：`upload_image` 返回或 `@ref[显示名]`；产物名不可直接用，详见上文两类 filename）、prompt |
| video2vl | **视频理解**（Qwen3-VL，CV-230）：按时间轴 / 逐镜头描述景别、机位运动、节奏、主体动作。用于拆解**参考片**、把已生成的镜头复述成文字以便写下一镜、核对成片运镜。⚠️ **要做分镜拆解就什么都别传 `prompt`** —— 缺省 `mode:'shot-breakdown'` 会用**后端同事调优过的官方模板**（角色设定 + 九项字段 + 「直接输出、不要注释」收口），**自己重写模板必然漏项改味**；只有问**别的**问题时才传 `mode:'free'` + `prompt`（原样发出） | video（**句柄**：同 image2vl 的 filename 纪律，产物名必 500；画布视频节点用 `@ref[显示名]` 最省事）、mode?（缺省 `shot-breakdown`）、prompt?（shot-breakdown 下是**可选的一句额外关注点**；free 下**必填**）、systemPrompt?。⚠️ 与「右键拆分视频」的帧图**不是二选一**：要参考**画面**用帧图，要参考**运镜/节奏/时长分配**用它；耗时按片长增长（实测 1.65MB 片 16.7s），且占用后端单任务槽位 |
| asr2txt | **语音转写**（CV-448，Drama `asr2txt` / fast-Whisper-large-v3-turbo-ct2）：把音频/视频里的语音转成文字，同时落一份**词级转写 JSON**到 `dshHomePath('canvas-studio')/transcripts/asr-*.json`，其 `transcriptPath` 可直接喂 `evidence_grid` 的 `transcriptPath`（每格叠台词词标签）。回执给三样：整篇识别文本、**词级时间戳行**、**句段时间戳行**（后两样由 Host 归组落盘；后端字段名与行格式见 `docs/api.md` §语音识别）。**能力边界**：99 语种、中文一般、**不支持方言**（方言素材如实转告，别承诺识别效果）；`duration` 是**服务端耗时**不是媒体时长。**入参只有一个 `filename`**（按扩展名自动路由：音频 → `audio`、视频 → `video`；须是 `upload_image` 上传句柄或 `@ref[显示名]`，产物名必 500）。耗时按音频长度增长，占用后端单任务槽，**逐个调用** | filename（**句柄**，同 image2vl 纪律） |
| video_generate | **首尾帧通道**（CV-269 拆分：恒走 `image2videofl2va`）——纯文生视频 / 单首帧图生视频 / 首尾帧插值；多参考请用 video_composite | prompt、filename?（首帧图）、filenameTail?（尾帧图，与 filename 联用 = 首尾帧书挡）、duration（默认 5s）、generateAudio?（原生音轨开关）、shotRefs?（关联分镜卡）、segmentIndex?（CV-510 一镜多段的段号 0 起；异段互不取代） |
| video_composite | **多参考通道**（CV-269 拆分：恒走 `image2videoref2va`，2 张图不再解释为首尾帧）——参考图锁定角色/场景/风格，可再带参考视频/音频 | prompt、filenames[]（1~9 张，第 N 张即 `<Picture N>`；按用途组合：定妆照/场景概念图/姿态关键帧）、duration（默认 10s）、audioRefs?（参考音频 ≤3 段 / 合计 ≤15s）、videoRefs?（参考视频 ≤3 段，仅 Drama）、shotRefs?（关联分镜卡）、segmentIndex?（CV-510 一镜多段的段号 0 起；异段互不取代） |
| video_rerender | **同参数升档重出**（先 480P 看内容、确认后升 720P/1080P 定稿）：把画布上已有视频按它自己保存的生成参数重出一版，**只换清晰度**，提示词/参考素材/时长/画幅全部沿用快照 —— 所以**不要再写一遍提示词**。⚠️ **换档 = 重新推理不是放大**，构图与动作会有细微差异，出完要让用户再看一眼，不要说「只是更清晰」。只能**升档**、只能作用于视频节点；结果**原地覆盖**旧版 | nodeId（画布视频节点 id）、resolution（目标档位，必须高于当前档：`480p` / `720p` / `1080p`，16:9 基准，竖屏取反宽高） |
| qc_shot | **镜头一致性质检（CV-240 起仅用于项目完成时的《质检报告》）**：视觉模型对照资产卡 lockedPrompt 核对画面（外貌/服装/道具；基准含 Look 卡时逐项核对风格维度 色彩/光线/材质/镜头语汇，「节奏」单帧不可判不参与）→ PASS / FAIL / WARN + 漂移项，结论写回该节点。缺省基准**按角色分组**：角色/场景卡逐项一致、Look 卡整体调性（允许轻微波动、不允许调性反转）。⚠️ **过程中不要调用**——质检不参与生成流程、不触发返工（CV-214 起 FAIL/WARN 一律不自动重跑，CV-240 起连过程中调用也取消）；仅在成片交付后逐镜运行并把结果汇总进《质检报告》供用户参考。**放手跑模式自动跳过**（返回 skipped，不烧预算） | filename（被检镜头图，**句柄**：`upload_image` 返回或 `@ref[显示名]`——刚生成的镜头图用 `@ref` 最省事）、expect?（缺省取资产卡 lockedPrompt）、shotRefs?（**必传**，报告按镜标注）、budget?（默认 2） |
| attach_canvas_asset | **本地现成产物 → 画布节点**（2026-11-10 香水样本 P0-2）：**已经存在**的产物（上一轮合成好的成片、手写脚本产出的 mp4、用户电脑里现成的素材）一步挂上画布 —— 落进项目资产目录 + 建同源节点（进资产账、合并保护齐备），用户立刻看得见。**这就是「画布上没看到草稿」的合法出路**：不要手写 `build/manifest.json`（会被「先 scaffold_manifest」拒收），**更不要**改 `canvas.json`（绕过唯一写口 ⇒ 无版本、无事件、并发保存会丢节点）。分工：要重新生成 → `image_generate` / `video_composite` / `render_composition`；要 Drama 句柄做生成输入 → `upload_image`（只上传不建节点）；视频页链接 → `download_video`；文本 → `write_note` | path（本地**绝对路径**；http(s) 与相对路径一律拒收）、kind?（image/video/audio，缺省按扩展名判；显式传须与扩展名一致，不一致即拒收）、title?（缺省文件名）、duration?（缺省 ffmpeg 实测）、width? / height?、asReference?（标为参考素材进托盘与 §07；成片草稿默认不标） |
| upload_image | 上传**图片**到 Drama Backend（后端**唯一**上传端点 `POST /api/v1/generate/upload`）。**标准流程：所有以文件名为入参的接口（image / image1..9 / video1..3 / audio1..3）都必须先上传拿名字，再填参数**。⚠️ **仅图片**：mp4 / mp3 等非图片**硬拒**（回执指路 `attach_canvas_asset`），本工具**只上传、不创建画布节点**。**外部图片链接（REQ-037/CV-408）：传 http(s) 外链时会自动落一个参考图片节点**（进素材托盘、可 §07 登记；产物 URL 与重复导入按 URL 去重不建新节点） | imageUrl（图片产物 URL、项目内图片绝对路径或外部图片链接；**不接受视频 / 音频**） |
| music_generation | **BGM 生成**（Drama `txt2audio` / Yue2，可用非占位）：产物音频节点自动落画布，合成时传 `compose_video` 的 `bgmNodeId` 混音（CV-209 自适应淡入淡出），**不要把音频节点传给 clipIds**。上游 skill 里的 `music-2.6` 即本工具 | prompt（整体 tags：情绪/风格/乐器/节奏，英文更稳；节奏/调性等音乐特征一律写进 prompt —— Yue2 不消费 bpm/keyscale/language 元数据参数）、duration?（**不传 = 后端缺省 30s，与成片时长无关**；贴片长推荐不传 `duration` 改传 `filmDuration` —— 见下文「BGM 时长铁律」）、filmDuration?（成片真实时长 T：宿主按 `ceil(T × durationMargin)` 自动算 BGM 时长）、durationMargin?（余量倍率 1.2 / 1.3 / 1.5，缺省 1.3）、lyrics?（纯器乐留空，自动填 [Instrumental]） |
| tts_voiceover | **配音生成**（CV-271 占位升真，Drama `txt2speech` / VoxCPM2）：把文本合成语音，音频节点自动落画布。⚠️ **角色对白不用它**——对白走视频提示词 `<d>[语言]原话</d>`（原生口型）；本工具只做旁白/画外音/独立配音资产。**instruct_prompt 声音设计**自然语言写（语言/性别/年龄/语气/情感/语速/方言，30 语种 + 9 中文方言，写法先加载技能 `voiceover-writing`）；**时长由文本长度决定（写稿可按约 4 字/秒保守估；`tts_narration` 的预算预检默认按 5 字/秒、有本项目实测语速时用实测），无时长参数**（要精确改速用 `speed`，实测 ÷目标 即得）；**多段旁白音色一致只能靠 refaudio**——先合成第一段作「音色锚」，后段全部传同一个 `refaudio`（实测：同一串 instruct 连发 3 次，基频极差 45%，只靠复用 instruct 不保证一致）。配音节点**可以**作 `compose_video` 的 `bgmNodeId`（会按旁白轨满音量从 0 秒铺开），但**多句旁白必须走 `render_composition` 的 `audio.voiceOver[]`**（帧级落位）；作 `video_generate`/`video_composite` 的 `audioRefs` 时先 `cut_audio` 裁到 ≤15s | text（成品口语稿，逐字念出——不要写舞台指令/填充词）、instructPrompt?（声音设计七维）、refaudio?（音色克隆源：上传句柄 / `@ref[节点标题]` / `lib:<音色id>` / 节点 id）、replaces?（原地重写旧音频节点）、speed?（0.5–2，宿主 ffmpeg 确定性变速）、pitchSemitones?（±12，变调不变速）、sourceUrls?、sourceNodeIds? |
| tts_narration | **多段旁白批量合成 + 帧级排期**（P1-1，2026-10-26）：一次调用合成 N 段旁白，**帧号由代码算好并直接给出 `audio.voiceOver[]` 数组**。≥2 句旁白一律用它，别手调 N 次 `tts_voiceover` 再自己累加帧号（手算帧号错了要整片重渲才发现）。**音色锚由参数形状强制成立**：不传 `voice.refaudio` 就自动拿第一段当锚，后段全部克隆它（零额外合成）；首段若是哭喊/耳语这类极端语气，就另造一条中性锚存进资产库（`add_to_library` category=`voice`），再传 `voice.refaudio="lib:<id>"`。⚠️ **不是事务**：第 k 段失败时前 k-1 段已落卡且额度已花，报错里会列出已完成节点——**不要整批重跑**，用剩余文本续跑。**CV-502 E 缓存**：同一批「文本 + 音色 + 镜位」重复调用会命中缓存 —— 未变更段直接复用画布上原来的音频节点，只重合成真正改动的段；改首段稿/换首段节点会让后续段一起 miss（音色锚变了），这是正确性要求，不是 bug | lines[]（每段 `text` / `gapSeconds?` / `instructPrompt?`）、voice?{instructPrompt?（七维，全片一份）、refaudio?（音色锚）}、fps（**必须与 manifest meta.fps 相同**，24/25/30/60）、startFrame?（首段起点，缺省 0）、gapSeconds?（全局段间隔秒，缺省 0.4；负数 = 重叠）、speed?、pitchSemitones?。返回 `voiceOver[]` 直接抄进 manifest，再核对 `totalFrames ≤ durationInFrames` |
| write_script | 产出结构化文案（对白/字幕/BGM/SFX 说明）落到「文案」节点 | script（markdown） |
| write_note | **过程便签**（REQ-036 复刻提效批三）：把中间成果落成画布 sticky 卡（拆解表 / 映射草案 / 素材清单 / 待定项与风险），用户可见可改；`list_references` 的 `notes` 会把它读回来，下一阶段不必重新推理上一轮结论。**与 write_script 的区别**：后者是成片文案（受故事板落地闸约束、被 compose 当 scriptId 消费），本工具不参与渲染、不受任何闸约束、随时可写。复刻流程的拆解检查点**必须**用它 | title（短标题 ≤20 字）、text（正文，一行一条便于对照）、anchorNodeId?（锚到哪个节点右侧）、sourceIds?（血缘） |
| list_library_assets | **列资产库**（P1-2，2026-10-26，只读）：拿 `lib:<id>` 句柄。要复用角色的定妆照、场景概念图、或**音色锚**时先调它——`refaudio: "lib:<id>"` 是目前跨会话复用同一音色的唯一可靠手段（资产库有人能改名/试听/删除，比自建音色槽稳） | category?（character / scene / prop / group / voice；`voice` = 音色）、q?（关键词：名称/描述/标签）、limit?（缺省 50，截断时 `truncated=true`——看到 true 说明还有更多，别当成全部） |
| add_to_library | **画布节点入库**（P1-2，2026-10-26）：把画布上已有的音频/图片节点存成资产条目（媒体**真拷贝**进库目录，不是只记一行元数据）。典型用法：造好一条中性音色锚 → `add_to_library(nodeId, category="voice", name="音色锚 · 女主")` → 之后每段都 `refaudio: "lib:<id>"`。⚠️ **视频不能入库**（正路是画布引用 + 抽帧） | nodeId（画布节点 id，**真实存在**）、category（character / scene / prop / group / voice）、name（条目名，同名会冲突并指路）、description?（人读的描述：外形/音色特征）、tags?、aliases? |
| write_storyboard | **拍摄定稿**（REQ-022）：产出 `storyboard.json` 全片规划（SSOT，九节）。**只写 JSON、不落画布**；重复调用属**分节合并**——传哪节替换哪节，没传的保留现值（要清空须显式传空内容；整体重写 = 九节全传，旧内容自动存为一版）。落画布由用户在「拍摄定稿」覆盖层点「确认落地」（原子批上线后可用）。**CV-510 落地后改分镜**：整体重写在 `executing` 态被拒（会指路 patch）；局部改一个镜头传 `mode:"patch"` + `patch`（JSON：`{"shotId":"S1-Sh1","shot":{...白名单字段}}`，白名单含 duration/visual/promptEn/audio/narrationRef/facesVisible/acceptance/segments，另可改 §07 素材 status）。patch 不重新落地、不增删镜头、不动已生成片段，修订留痕进 `landed.amendments`。**一镜多段**：把 shot 的 `segments` 改成 `[{"index":0,"duration":9},{"index":1,"duration":9}]`（duration 自动=各段之和），再按段序生成视频（`video_generate`/`video_composite` 传 `segmentIndex`），最后 `compose_video` 用 `clipIds` 按段序拼接；同镜位异段互不取代 |
| layout_table | **项目级布局坐标表**（shotcraft 本地化 P0-a，2026-10-25）：`layout.json` 存命名矩形（画布百分比、x/y 中心语义），把「表盘区 / 左栏 / 字幕带 / 安全边」一次量清、全片复用。**工作台不是渲染输入**：返回可粘的 `box` 片段，必须展开进 manifest（`render_composition` 不读 layout.json） | action（read / write / clear）、name?、rect?{x,y,w,h}、note? |
| adopt_canvas_as_storyboard | **老项目迁移**（故事板强约束 L4，2026-10-25）：从画布上已有的分镜卡反推 §04 骨架（scene·shot 号 / 时长 / 运镜 / 视觉 / 声音 / 英文 prompt），用项目预置补 `meta`，落 `storyboard.json` 并返回**剩余阻断项**。只还原卡上真有的事实；**不落画布**、不覆盖已落地项目。用于「故事板强制之前就落了画布、缺 storyboard.json」的老项目 | （无参数） | title?、meta?、creative?、visual?、storyboard?、narration?、characters?、sound?、facts?、assets?、constraints?（各为 **JSON 字符串**；首稿建议至少 title+meta+creative+visual）、**awaitingLanding?**（收尾笔必传 `true`：落地阻断项清零后 Host 结束回合、交权给覆盖层；中间笔不传） |
| cut_audio | **裁切音频片段**（Host 侧本地 ffmpeg，不调后端、秒回）：把一段音频裁成需要的区间，产物落为**新音频节点**（血缘指向源节点），可作 `bgmNodeId` / `audioRefs`。用户说「裁一下 / 只要 12–20 秒 / BGM 太长 / 只留副歌 15 秒」就用它 —— **不要自己拼 ffmpeg 命令，也不用去找 ffmpeg 在哪** | audio（画布音频节点 id / `@ref[显示名]` / 本地资产文件名；视频节点 = 抽它的音轨）、start（秒，含）、end（秒，不含；超源长自动截到末尾并给 warnings） |
| analyze_beats | **节拍分析**（S5，CV-380）：对音频节点跑本地 ffmpeg 分析，BPM / 拍点（秒）/ confidence / 实测响度 LUFS 写回音频节点 **`beats` 字段**，并回填故事板 06_sound.bgm 的 bpm/lufs。可选 `lyricsLines`（歌词行数组，按顺序）→ 启发式歌词时间轴 `lyricsTimeline`（estimated，UI 弱化显示；人工逐句指定才用精确口径）。**confidence < 0.5 = 低置信：禁用卡点吸附**（beats 仅作参考）。卡点片 / MV 的必经步，全流程见 `mv-production` skill | nodeId（音频节点 id）、lyricsLines?（歌词行数组） |
| import_csv | **CSV 导入**（4.2）：CSV 文本 → chart 轨可直接使用的 `{labels, values}` 建议（分隔符自动嗅探，支持引号包裹；数值列自动识别，千分位 / % 收口，**文本列不会被猜成数字**）。返回行数 / 表头 / 每列数值占比 / 建议数组——原样写进 chart 轨的 labels / values（超 32 行先截断或聚合）。**只做结构化不做数据加工**：不排序、不聚合、不猜缺失值 | content（CSV 全文，首行表头）、limit?（建议行数，缺省 12 上限 32） |
| series_manage | **剧集管理**（3.1，短剧 episodic）：系列登记与集绑定——**集 = 项目**，本工具只维护注册表级 `series.json`（有序索引 + 每集前情提要 recap ≤2000 字）。`create` 新建系列 / `list` 列全部 / `upsert_episode` 把**当前项目**登记为第 N 集并写 recap（episodeNo 系列内唯一，重跑 = 改登记，缺省不改）。流程：新集开工前 `episode_brief`，本集收尾时 `upsert_episode` 登记本集 recap | action、title?、seriesId?、episodeNo?、recap? |
| episode_brief | **前情上下文**（3.1）：装配新集开工上下文——系列名、本集定位、**前 N 集 recap**（缺省近 2 集）与库内角色资产（name + `lib:` 句柄 + 描述，cap 12）。**只读装配**：把 recap 写进本集澄清/剧本上下文、角色一致性用 `lib:` 句柄走 @ref / 物化；第一集无前情是正常态 | seriesId、episodeNo、previousCount?（缺省 2 上限 5） |
| snap_cuts_to_beats | **卡点吸附**（S5，CV-380）：读音频节点 beats（**先跑 analyze_beats**），把有序片段的内部切点（前缀和）吸附到最近拍点（容差 ±0.5 拍，超差不吸附并告警），返回每切点吸附结果与偏移——据此用 write_storyboard 改各镜时长（frames = round(sec × fps)），**必须重算 durationInFrames 并过尾部完整性校验**（吸附会让总时长漂移，正常代价但要显式对账）。confidence < 0.5 的节点直接拒绝 | audioNodeId（已跑过 analyze_beats 且 confidence ≥0.5 的音频节点 id）、clipIds（有序视频片段节点 id）、toleranceBeats?（容差拍数，缺省 0.5） |
| list_shots | **镜头清单**：列画布上所有视频片段（节点 id / 分镜卡 / 版本号 / 状态 / 时长）。**返工或精确合成前必调** | includeRetired?（默认只列有效片段） |
| extract_last_frame | 抽视频**真实末帧**（本地 ffmpeg，不占后端），供 `shotTransition=chain` 链帧用 | videoUrl（视频片段的同源 URL，即 `video_generate` / `video_composite` 返回的 `url`）。**只在衔接语义为 `chain` 时调用**；返回的 `filename` 直接作下一镜的 `filename`/`filenames[0]` |
| inspect_image | **像素级图像检测**（本地零依赖，只支持 PNG，CV-362）：bbox 定位（暗/亮阈值 → 画布百分比中心与宽高，与 render_composition 的 box 同口径）/ 主色 top-N / 基础信息。**把代码 UI 落进素材物理区域（如表盘屏幕暗区）用 bbox-dark 拿百分比直接填轨道**；**这是唯一像素真值来源，禁止手写 PNG 解码脚本 / 找 PIL** | filePath（PNG 绝对路径）、mode（`profile`/`bbox-dark`/`bbox-bright`/`colors`）、threshold?（dark 缺省 40，bright 缺省 215）、topN?（colors，缺省 8） |
| list_templates | **整片模板清单**（1/CV-463，第 52 号工具）：列 `assets/templates/` 下的整片级模板（版式 + 时序 + 槽位合同 + 音效 + 装饰构件都已固化）。可选 `family` 过滤；传 `requirements` 则按**五条判据**（容量 / 素材 / 时长 / 条目数 / 信息充足度 35%）机器判定适配性，每条模板给 ✅/❌ 与原因，末尾给「恰好 1 个 / 0 个 / 多个」结论 —— **恰好 1 个**才可自主选择，**≥2 个必须列给用户挑**。契约版本不符的模板标 ❌ 且**不进候选**（渲出来不报错、只会渲错）。只读，不动画布 | family?（体裁过滤，10 个：data / outro / press / product / promo / report / science / tech / ui / vo-ad）、requirements?（contentChars / itemCount / assetCount / durationSeconds）、minInfoRatio?（缺省 0.35 = 五判据里信息充足度的阈值） |
| scaffold_manifest | **结构骨架生成**（REQ-035）：`title` + `durationSeconds` → 合法 manifest（底色 + 片头 + 片尾），返回前已过 validateManifest。**时长自洽一次算对**（meta.durationInFrames = 最大结束帧、exit ≤ 轨道时长）；改末尾轨时长后必须同步 meta，否则会被尾部完整性校验拒收。**模板通道（1/CV-463）**：改传 `templateId` + `slots` ⇒ 按 `assets/templates/` 的整片模板编译（版式 / 时序 / 音效 / 装饰构件已固化），`title` / `durationSeconds` 由模板固定（**传了就拒收**）；`dryRun:true` 回完整槽位合同 | title（片名）、durationSeconds（秒，>0）、fps?（24/25/30/60，缺省 30）、aspect?（16:9/9:16/1:1，缺省 16:9）、theme?（cold-tech / ink-press / warm-ember / neon-data；展开成底色 + 强调色 + 动效基线，manifest 不存 themeId）、recipe?（explainer-cards 零素材 / product-walkthrough 需 1 张产品图 / story-arc 需 2 张场景图 / product-promo-60s 十二段促销 / demo-explainer 六段演示·双面板类比·零素材；**接管 tracks 骨架** + 给时间轴 + 给 §07 素材清单）、assetSlots?（段id → 槽名 → URL 对象，或其 JSON 字符串——自动解析）、templateId?（`list_templates` 里**恰好 1 个 ✅ 适配**才可自主选；≥2 个必须列给用户；与 recipe 互斥）、slots?（槽位值对象，键 = 该模板 `slots.json` 的 `id`；字符串数组保数组 = 多行）、dryRun?（只回槽位合同与干跑校验，不落盘）、bgmUrl?（**模板配乐位**：先生成一条 ≥ 模板时长的纯器乐，再把产物 URL 传这里重编 —— 音量/淡入淡出按模板建议值自动写入 `audio`，**不要手改 manifest 的 audio 段**） |
| patch_spec_section | **段级原子改**（R11-B3）：只改 spec 某一屏的**一个**字段（文案 / 标签 / 单元文案 / 单元卡 / 数据来源），整份复校后写回 spec，可选立刻重编 manifest。**一次只改一处**（多字段补丁的 diff 无法一眼核对「范围有没有跑出去」）；units 型屏改 `copy` 会被拒收（那字段不上屏、改了看不到效果），请用 `unitIndex` + `unitCopy`。定位二选一：`segmentId`（spec 段 id）或 `shotNodeId`（画布分镜卡，靠卡上 `segmentRef` 找段 —— 卡没指针会说明原因，绝不猜一个段去改）。**建议传 `writeTo`**：一步重编，下一步就能出片 | specPath（绝对路径）、segmentId? / shotNodeId?（二选一）、copy? / label? / unitCopy? / unitCard?（一次只给一个）、unitIndex?（0 基，unitCopy / unitCard 必带）、dataSource?（数据集 + 可复核 URL / observed / inline）、writeTo?（建议 build/manifest.json） |
| patch_segment_tracks | **段级手工轨**（REQ-041 F6）：给某一屏加 spec 表达不了的轨（沿路径运动 / 分段停顿 / 引线标注 —— `orbit` / `animate` / `exit` / `reveal` 都是**轨级字段**，不需要新轨型），存 `build/overrides/<段>.json`。**这是「改一屏效果」的唯一合法入口**：手改 `build/manifest.json` 会被下次 `scaffold_manifest` 整份覆盖（真机事故：手工椭圆轨道静默消失，模型只能靠记性「重编后恢复」）。**只做新增**（id 不能与既有轨同名 —— 要改 spec 产出的轨请改 spec）；时间窗必须落在**本段内**（绝对帧号）；写完画面不会自己变，紧接着 `rerender_segment` 只重渲这一段 | ref（`spec:s2` 或裸 `s2`）/ segmentId / shotNodeId（三选一）、mode?（set 缺省 / add / remove / clear / show）、tracks?（manifest 轨形状，≤8 条；set/add 必填）、ids?（mode=remove） |
| compose_video | 拼接时间轴已有视频片段成成片（可混 BGM / 挂文案）。**缺省只取有效片段**（失效版本自动排除） | clipIds?、bgmNodeId?、scriptId?、colorGrade?（默认开，统一调色；false 关闭） |
| render_composition | **代码驱动合成**（Remotion，REQ-034）：按 manifest 渲染字幕卡 / 数据卡 / 转场 / 图文幻灯片成成片。返回结构与 `compose_video` **完全相同**（另加 `frames` 抽帧 + `report` 渲染报告）。客户端渲染、不占后端；素材先 `list_references` 对账。**节奏/排版没定前用 `quality:"draft"` 迭代**（半分辨率、跳过渲染前预览闸门、快 2.5×+），定稿再 `standard`/`high` 重渲 | manifest / manifestPath（**二选一**：JSON 字符串，或先把 manifest 写入项目内文件再传绝对路径——长片推荐后者，入参过大被截断会在渲染前被尾部完整性校验拦下）、projectId?、quality?（`draft`/`standard`/`high`，缺省 standard） |
| list_references | 列出当前项目参考素材（REQ-037/CV-406 起图片/视频/音频/文本四类，每项带 `kind`；视频参考典型 = download_video 产物）与**一致性资产卡**供 `@ref[显示名]` 引用；返回 `references` / `assets` / `notes` 三段；**失效参考默认不列**（`includeRetired=true` 连同失效一并读出，带 `status`） | includeRetired? |

**BGM 生成 `music_generation`（可用，Drama txt2audio / Yue2）**：prompt 传音频整体描述 tags（情绪/风格/乐器/节奏，英文效果更稳）；纯器乐 BGM lyrics 留空（自动填 [Instrumental]）。产物音频节点自动落画布，成片合成时传 `compose_video` 的 `bgmNodeId=<节点 id>` 混音（**CV-209 自适应淡入淡出**），不要把音频节点传给 clipIds。上游 skill（如 minimalist-product-ad-generator）中出现的 `music-2.6` 即本工具。

**音频裁剪 `cut_audio`（本地 ffmpeg，不调后端）**：手上有**现成的整首曲子**（用户上传的 mp3、`music_generation` 出的 BGM），只要其中一段时用它裁，不要重新生成：`cut_audio(audio=@ref[节点标题], start=12, end=20)` → 新音频节点落画布（源节点保留），拿它的 `nodeId` 作 `compose_video` 的 `bgmNodeId`。给 `video_generate` / `video_composite` 的 `audioRefs` 时更硬性 —— 官方规格**合计 ≤15s**，超长的音乐先裁出最想要的 15s 内片段。区间左闭右开；`start` 越界报错并给出可用区间，`end` 超长自动截到末尾（结果里的 warnings 要转告用户）。

**BGM 时长铁律（CV-138 + CV-209，余量梯度）**：
1. 先 `list_shots` 读每段**真实时长**（ffprobe 实测，请求 5s 实测常为 5.167s）→ 求和得到成片真实时长 `T`。
2. **贴片长（推荐路径）**：不传 `duration`（它不传 = 后端缺省 30s，与片长无关），改传 `filmDuration=T` ⇒ 宿主自动 `ceil(T × durationMargin)`（缺省余量 1.3，显式 1.2 / 1.3 / 1.5 覆盖）。下表是**手工算 `duration` 时的推荐余量**（要本表口径就按表算完直接传 `duration`）：

   | 成片真实时长 `T` | 推荐 BGM 时长 | 公式 |
   |---|---|---|
   | `< 15s` | `T + 3s` | 短片预留 3s 衰减 |
   | `15s ≤ T < 30s` | `T × 1.3`（向上取整） | 中片 30% 余量 |
   | `30s ≤ T < 60s` | `T + 8s` | 中长片 8s 余量 |
   | `≥ 60s` | `T × 1.2`（向上取整） | 长片 20% 余量，最长预留用于收尾 |

   **核心铁律：宁可比视频长也不要短**（你提的需求点 3）。短了 BGM 在成片终点前用完会被裁；长了 BGM 自带的尾部衰减正好做结尾渐隐，`compose_video` 的自适应淡入淡出（详见下一节）会检测头尾留白自动决定是否再叠 afade。
3. BGM 短于成片真实时长（即使加了余量仍不够）时 `compose_video` **直接报错不落成片**，报错会给出建议值（不再是"建议 ≥真值 +0.5s"而是"建议按上表余量梯度重生成"），按建议重生成即可。
4. 多镜成片**无须**强求 BGM（CV-209 重写后，多镜原生音轨已被保留为主声轨，无 BGM 仅少一层配乐，不会有无声成片）。

**自适应淡入淡出（CV-209）**：compose_video 检测 BGM 头/尾静默区 ≥ 2s 时**跳过**强制 `afade` 滤镜，信任音频自带的起止；不足 2s 时按 1s 淡入 / 1s 淡出兜底，避免在已静音的尾音上再叠一层"双重淡出"听感发闷。BGM prompt 也应在结尾明确"自然衰减 X 秒"以让模型直接产出正确的尾留白（music-prompt-writing §"五维必写"。

**硬字幕烧录**：`subtitle_burn`（**真实工具，Host 侧 ffmpeg + libass，不调后端、不占生成额度**）——用户明确要字幕时传视频节点 + 结构化字幕数组（cues：{start,end,en?,zh?}，单位秒），工具把字幕硬烧进画面并落一张新视频节点；字幕时间要自己给准（需要自动对时间轴先用 asr2txt）。~~`tts_voiceover`~~ **已随 CV-271 转正为真实配音工具**（见上表）。三项占位（BGM / TTS / 字幕）已全部转正，无剩余占位工具。

**CV-213 不自动字幕**：`subtitle_burn` **默认不调用**。视频生成路径（video_generate / video_composite / compose_video）默认**不**叠加任何字幕 / 字幕条 / 时间轴文字；H3 视频提示词默认**不**包含 "subtitle / caption / with subtitles" 类指令。只在用户**显式**开口要求字幕时才调 `subtitle_burn` 烧录。`<d>[语言]原话</d>` 是角色对白（角色原生说出口），不是字幕——这条允许。

**视频供应商（不要主动向用户提问选哪家）**：视频由「供应商」产出，可在设置页切换（默认 Drama），也可用 `provider` 参数对单次生成临时指定（取值 `drama` / `fal`）。**不要主动询问用户用哪个供应商，也不要提供切换选项**——除非用户明确要求，否则一律用默认值出片。重试画布节点时会自动沿用该片原来的供应商，无需你干预。

**视频生成参数现状（`model` / `resolution` / `generateAudio` / `audioRefs`）**：

- **`model`（h3 / seedance2）：仍是占坑**——两个供应商都不支持模型切换，传 `seedance2` 会收到「暂未接入」提示并按 h3 出片。上游 skill 若要求「视频模型选项卡（H3/Seedance）」，一律按默认执行，**不要向用户提问「用 H3 还是 Seedance」**——选项未生效，问完也无法按选择执行。
- **`resolution`（`480p` / `720p` / `1080p`）**：档位 → 像素（16:9 基准）= `480p` 864×480 / `720p` 1376×768 / `1080p` 1920×1088（H3 官方推荐表 0.4 / 1.0 / 2.0 MP），竖屏反宽高、`1:1` 三档共用 1024×1024，宽高均为 32 的倍数。**图片与视频是两条互不相干的链路**（2026-10-27 拍板）：**图片下限 720P**（`480p` 只给视频用 —— 图片是定内容的依据，降档会让判断失真），出厂默认 `720p`，只有「设置页图片默认」一档兜底、**项目预置不影响图片**；视频三档全开、出厂默认 `480p`（先出低档看内容再升档更划算）。**缺省（不传）的取值顺序**：视频 = 项目预置 `plan.videoResolution` → 设置页「视频默认分辨率」→ 出厂 `480p`；图片 = 设置页「图片默认分辨率」→ 出厂 `720p`。**传参即显式覆盖前面所有层**——除非用户明确要求更高档位，否则不要传 `resolution`（历史上本段曾把某一档标成「（默认）」，agent 照传后盖过用户的设置，即 Bug C-8）。两家供应商都按档生效（Drama 按档发 megapixels 0.4/1.0/2.0，fal 直通 480P/768P/2K）。历史键 `736p` / `2k` 只读不写。**不要为分辨率向用户提问**（除非用户明确要求指定）。
- **升档重出用 `video_rerender`，不要重写提示词**：480P 试片出来、用户确认内容可用之后，要定稿高清就调 `video_rerender({ nodeId, resolution })` —— 它按节点自己保存的那份参数复刻请求，只换档位，**提示词完全不动**（重新调 `video_generate` 把提示词复述一遍会漂移，尤其 IR 简报）。只能升档、只能作用于视频节点、结果原地覆盖。⚠️ 换档是用新的推理规格**重新生成**（不是把旧片放大），构图与动作会有细微差异 —— 出完要让用户再看一眼，不要说成「完全一样只是更清晰」。
- ⚠️ 首帧图生视频（i2v）**画幅跟随首帧图**（该端点无画幅参数），故首帧图要按目标画幅出好。
- **`generateAudio`：已按 H3 官方标准透传（缺省不发送）**——不传则不带该字段，由后端默认行为决定；传 `true` 请求「随画同步的原生音轨」（H3 的原生音频与画面**同一次推理**产出，含台词/音效/环境声，不是后期配音），传 `false` 要求静音。上游 skill（brand-promo-video-generator / minimalist-product-ad-generator）默认「原生音轨优先」，这类流程里**显式传 `generateAudio=true`**；后端尚未开放该字段时会给出明确的失败说明，不假装生效。
- **`audioRefs`（参考音频）：已按 H3 官方标准透传**——有序数组，**顺序即提示词里 `<Audio N>` 的引用序**（不得重排）；填画布音频节点的 `@ref[显示名]`。官方硬规格：≤3 段、单段 2–15s、**合计 ≤15s**、WAV/MP3、单段 ≤15MB，且**不能是唯一输入**（必须同时有 filename 或参考图）——不合规会在生成前直接报错，不浪费一次后端调用。带音频时按参考模式（r2v）生成，**与首尾帧语义互斥**；prompt 按 Ref2VA 六段式写，并在 `retention_analysis` 里声明每段音频是 `reference` 还是 `fully_copy`（见 `h3-prompt-writing` 的 `format-ref2va.md`）。

**IR 预检的模式按「图片数量」判，不按素材角色（CV-156）**：本地预检只看数量 —— 1 图 = 首帧 I2VA（即 `<Picture 1>`）；2 图 = 首尾帧 FL2VA（第 1 张首帧、第 2 张尾帧）；≥3 图 = 多参考 Ref2VA（第 N 张即 `<Picture N>`，位次 = `filenames` 顺序）；带 `audioRefs` 一律 Ref2VA。而 `h3-prompt-writing` 是按**素材角色**判模式，**两者必须一致**。**最典型的错位**：想「风格参考 + 首帧」于是写 Ref2VA 六段式，却只传了 2 图 → 工具解成 FL2VA → 预检报一串「段名混用 / 缺段 / 对齐行不符」（全是派生症状）。**正解是拆两步**（互斥约束使然）：先用风格参考出关键帧（`image_generate`），再把该关键帧**单图**走 I2VA。预检报错文案会直接点出这层真因，照它给的出路改即可。

供应商差异（你只需知道，不需要向用户解释）：Drama 多参考最多 9 张（CV-191 起，与 fal 同为 9 张）；视频画幅只有 16:9（横屏）/ 9:16（竖屏）两档，两家都只收这两个（方形 1:1 仅图片类工具可用，视频工具传 1:1 会被参数校验拒绝）；fal 的时长下限是 5 秒（更短会被钳到 5 并提示）。改用 fal 需用户先在设置页配置 fal API Key，未配置时工具会直接报「未配置 fal API Key」——此时按默认供应商（Drama）重跑即可，不要追问用户要 Key。

## 参考素材登记（REQ-037/CV-405，用户回看自己参考的唯一账面）

**为什么**：用户上传 / 发链接给的参考素材，过去只在对话里存在——画布落了也看不见（静默落卡）、故事板不登记，用户想回看时「没地方看」（2026-11-03 实测立项）。三条口径：

1. **凡用户提供的参考素材，一律登记进故事板 §07**：`write_storyboard` 的 `assets` 段写 `{"name":"<素材名>","type":"image|video|audio|text","status":"ready","ref":{"kind":"canvasNode","id":"<画布节点id>"},"source":"user"}`。链接下载（`download_video`）与上传附件的画布节点都已就位，登记只是写一条引用；**口述的文字参考先落便签节点（`write_note`）再引用**。漏登 = 用户在故事板找不到自己给的素材。
2. **节点已标参考身份的直接引用**：`download_video` 产物与上传图片自动带 `isReference`，`list_references` / 素材托盘能查到节点 id，不要凭记忆手写 id。
3. **§07 是引用不是副本**：不要把素材内容抄进 §07，也不要为登记重传文件；素材本身永远以画布节点为唯一事实源。

> **展示侧（CV-458，2026-11-10）**：故事板 §00 之后新增「参考素材」专节，自动渲染 §07 中 `source:"user"` 且未 waived 的条目 —— 图片点开大图、视频 / 音频直接播放、文字展开阅读。你只管按口径 1 登记，展示不需要（也无法）由你控制；`waived` 的不出卡片，空着就显示登记引导。
>
> **登记兜底（CV-459，2026-11-10）**：上传附件落盘（开始创作 / 落进画布）的同一拍，**Host 已自动登记进 §07**（`register-user-refs` 路由），且 agent 重传 / 清空 `assets` 段都冲不掉这些条目。所以：**上传类附件不要再重复登记**（写 §07 前先看现值，同 assetFile 的在册即跳过）；你仍要登记的只剩**口述的文字参考**（口径 1 的便签路径）。

## web-native 路线工具（HTML 原生渲染，CV-500）

**两条产出路线，工具名不许混用**：Remotion 路线 = `render_composition`（渲 manifest）；
web-native 路线 = `web_write_shot_html` + `web_render_shot` + `web_render_timeline` + `web_preview_open`
（渲一镜 HTML）。路由判据见 `intent-card.md` 的「裁决行（HTML 原生渲染路线）」。

| 工具 | 什么时候用 | 关键参数 | 边界 |
|---|---|---|---|
| `web_write_shot_html` | 逐镜 HTML 的**唯一写入通道**：把这一镜的页面落到 `<project>/web-native/<shotId>/`，首次写入自动生成 `tokens.css` 与随包字体 | `shotId`、`html`、`dataJson?`、`script?`（3D 镜的作者脚本）、`shotSeconds?`、`width?`/`height?`（画幅）、`fps?` | **预检不过也照样写入**（改稿是循环），但回执点名哪几条 WN 规则没过、该镜不会被渲染。路径锁死：`shotId` 只许 `[A-Za-z0-9_-]{1,64}`，跨项目写入直接拒 |
| `web_render_shot` | 单镜出片：预检 → 隐藏 Chromium 逐帧渲染 → 随包 ffmpeg 编码 → 落 `build/web-native/<shotId>.mp4` | `shotId`、`quality?`（`high` 2x 直出 / `standard` 2x crf23 / `draft` 1x 快速草稿）、`shotSeconds?`、`width?`/`height?`、`fps?`、`withCover?`、`withSnapshot?`、`shards?`、`force?` | **源码未变不重渲**：`index.html` / `data.json` / `tokens.css` + 渲染参数指纹命中就复用上一次成片（不新增版本节点），回执说明；`force:true` 才同稿重渲。**预检有 error 时不启动渲染**（回执会说过不了哪几条；渲染前预检读的是**盘上**的 `data.json`，缺键 / 坏文件同样挡渲染）。回执七字段：预检 / 帧数 / 时长真值 / 产物路径 / 实际编码分辨率 / 码率 / 路线标注 |
| `web_render_timeline` | **纯 web-native 片**的成片一步到位：已有 mp4 复用（`index.html` / `data.json` / `tokens.css` 任一改过就重渲）、缺的当场渲，画面轨 `-f concat -c copy` **零重编码**拼接；给了音源就地混音、自动校正响度并交付（混了 Remotion 镜的片不走它，见下「混排成片」） | `shotIds[]`（顺序即播放顺序）、`quality?`（显式传 `high` / `standard` 时，盘上的 1x 草稿镜会按该档重渲；缺省只提示含几镜草稿）、`fps?`、`outputName?`、`narrationPath?`、`narrations?`（逐镜旁白 `{ path, shotId }`，按各镜起点自动落位；与 `narrationPath` 互斥）、`bgmPath?`、`bgmVolume?` | 不走 `compose_video`（会把 30fps 重采样成 25fps，帧等价关系断掉）。尺寸/帧率不一致会**点名到镜**拒跑。**音频在本工具内加**：给了 `narrationPath` / `bgmPath` 就在拼接后混音，成片响度自动校正到 −16 LUFS / 真峰 ≤ −2 dBTP（复测编码后成片），并写交付卡 `deliver/final.mp4` + `card.json`；没给音源就是无声纯拼接。**不要自己用 ffmpeg 拼片或混音**（会跳过响度判据与交付卡）；`tts_narration` 的多段旁白直接传 `narrations: [{ path, shotId }]`（按各镜起点自动落位，不必先合成）；单文件旁白才用 `narrationPath` |
| `web_preview_open` | 弹层预览某一镜（拖动条 + 播放/暂停），改完 HTML 刷新即生效 | `shotId`、`atFrame?`、`width?`/`height?` | 预览与成片吃**同一份下发内容**（seek runtime 由路由注入），所以「预览第 N 帧 = 成片第 N 帧」成立 |

**混排成片（§2.3 / 决策 D=A）**：同一支片可以逐镜路由（视觉风格镜 web-native、数据讲解镜 Remotion），硬边界 = **同 fps + 同画幅 + 硬切**；跨 fps / 跨画幅由消费端点名拒跑，不做隐式重采样。装配路径：web-native 镜 mp4 用 `attach_canvas_asset` 带 `shotRefs` 入分镜托盘 → 拼装层（`compose_video` / manifest video 轨）统一拼；**只有纯 web-native 片**才用 `web_render_timeline`（画面轨 `concat -c copy` 零重编码；音轨、响度校正与交付卡在它自己的 mux 阶段加）。转场不归镜内，`xfade` 在拼装层另立 CV。

**写 HTML 的规范在分册**：`references/web-native-authoring.md`（§0 是 `data-bind` 正例、
§2 是可抄的过闸骨架、§3.5 是机制镜写镜前检查、§8 是交稿自检十一条）。下面四条只是提要，别拿它当全部：

**写 HTML 的四条硬约束**（预检会逐条拦，别等渲染才发现）：

1. **数字/文案一律 `data-bind`**：`<span data-bind="kpi_value">___</span>` + `dataJson` 里的同名键。
   写死在 HTML 里的数字无法随分镜更新，且 WN-07 会判缺键。`{{token}}` 模板串**永远注入不进去**（直接判红）。
2. **页面不自带外链、不自带音轨**（WN-01 / WN-09）：字体走 `tokens.css` 的 `@font-face`，
   颜色走 `--wn-*` 变量；旁白/BGM 一律由后续 mux 加。
3. **动画只走 CSS `animation`/`@keyframes`**（WN-02）：时间轴必须能被 `getAnimations()` 枚举并 seek，
   `Math.random()` / `Date.now()` / 网络时序一律禁止（测不到 = 不可复现）。
4. **画幅与时长声明在 `body` 上**：`data-canvas="1920x1080"`、`data-shot-seconds="6"`。
   镜时长以分镜为准（决策 I），页面声明是它的落地形态。
