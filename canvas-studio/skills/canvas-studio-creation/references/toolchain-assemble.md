# 工具链分册 · 阶段四：合成 / 拼片 / 交付（toolchain-assemble）

> 从 `toolchain.md`（原 67KB 单文件，P1-3）拆出的**阶段四**分册：web-native 逐镜 HTML 链路、生成路线拼片、成片质检。
> 底座见 `toolchain.md`；逐镜 HTML 创作规范见 `web-native-authoring.md`，web-native 契约见 `tool-contracts.md` §2 / §3。
> 2026-12-24 B1：旧代码渲染路线已退出新任务主路径（能力保留在仓库、仅 legacy 开关恢复），新任务只走 `web-native` / `canvas` / `mixed`。

## 阶段四工具表

| 工具 | 用途 | 关键参数 |
| --- | --- | --- |
| qc_shot | **镜头一致性质检（CV-240 起仅用于项目完成时的《质检报告》）**：视觉模型对照资产卡 lockedPrompt 核对画面（外貌/服装/道具；基准含 Look 卡时逐项核对风格维度 色彩/光线/材质/镜头语汇，「节奏」单帧不可判不参与）→ PASS / FAIL / WARN + 漂移项，结论写回该节点。⚠️ **过程中不要调用**——仅在成片交付后逐镜运行并把结果汇总进《质检报告》供用户参考；用户未明确要求时不要调用 | filename（句柄）、expect?、shotRefs?（必传）、budget?（默认 2） |
| attach_canvas_asset | **本地现成产物 → 画布节点**：已经存在的产物（上一轮合成好的成片、手写脚本产出的 mp4、用户电脑里现成的素材）一步挂上画布 —— 落进项目资产目录 + 建同源节点，用户立刻看得见。**不要手写工程中间文件绕过工具，更不要改 `canvas.json`**（绕过唯一写口 ⇒ 无版本、无事件、并发保存会丢节点）。分工：要重新生成 → `image_generate` / `video_generate` / `video_composite`；要代码镜 → `web_write_shot_html`；要 Drama 句柄做生成输入 → `upload_image`；视频页链接 → `download_video`；文本 → `write_note` | path（本地**绝对路径**）、kind?（image/video/audio）、title?、duration?、width? / height?、asReference? |
| import_csv | **CSV 导入**：CSV 文本 → `{labels, values}` 建议（分隔符自动嗅探、支持引号、千分位 / % 收口、文本列不猜数字）。返回可原样写进 web-native 镜的 `dataJson` 做图表 / 数据卡（超 32 行先截断或聚合）。**只做结构化不做数据加工**：不排序、不聚合、不猜缺失值 | content（CSV 全文，首行表头）、limit?（缺省 12 上限 32） |
| list_shots | **镜头清单**：列画布上所有视频片段（节点 id / 分镜卡 / 版本号 / 状态 / 时长）。**返工或精确合成前必调** | includeRetired?（默认只列有效片段） |
| compose_video | 拼接时间轴已有视频片段成成片（可混 BGM / 挂文案）。**缺省只取有效片段**。⚠️ 多句旁白 `voiceOverNodeIds` 按数组顺序**零间隙**排布（第一句从 0s 起、后续紧跟前一句结束，**不按镜起点**）；旁白短于镜长时 V2/V3 会挤进前面镜头 —— 要逐镜起点时，web-native 片用 `web_render_timeline` 的 `narrations`，生成路线可用 `tts_narration` 产出的音频节点配合 `voiceOverNodeIds` 顺序拼装 | clipIds?、bgmNodeId?、scriptId?、colorGrade?（默认开，统一调色；false 关闭） |

## web-native 路线工具（HTML 原生渲染，CV-500）

**三条路线，工具名不许混用**：
- `web-native` 路线 = `web_write_shot_html` + `web_render_shot` + `web_render_timeline` + `web_preview_open`（素材入镜用 `web_attach_shot_asset`；外链图片先 `download_image`）
- `canvas` 路线 = `video_generate` / `video_composite` 逐镜生成 → `compose_video` 拼片（可混 BGM / 文案）
- `mixed` 路线 = 同片逐镜混排：HTML 镜走 web-native 工具链，生成镜走 canvas 生成工具（整片路线在意图卡写 `route: "mixed"`，故事板里逐镜记录制作方式）

路由判据见 `intent-card.md` 的「路线判定」。

| 工具 | 什么时候用 | 关键参数 | 边界 |
|---|---|---|---|
| `web_write_shot_html` | 逐镜 HTML 的**唯一写入通道**：把这一镜的页面落到 `<project>/web-native/<shotId>/`，首次写入自动生成 `tokens.css` 与随包字体 | `shotId`、`html`、`template?`（固定场景镜 fixed scene 名 `ev-<slug>`，仅题材命中 `topicMatch` 且不踩 `notFor` 时用；与 `html`/`script`/`dataJson` 互斥）、`patch?`（局部补丁 `[{ find, replace, all? }]`：改现有页面的几处，每条 `find` 须恰好命中 1 处，与 `html`/`template`/`script` 互斥——**改稿首选，替代 bash/sed/edit 直改**）、`dataJson?`、`script?`（3D 镜的作者脚本）、`shotSeconds?`、`width?`/`height?`（画幅）、`fps?` | **预检不过也照样写入**（改稿是循环），但回执点名哪几条 WN 规则没过、该镜不会被渲染。路径锁死：`shotId` 只许 `[A-Za-z0-9_-]{1,64}`，跨项目写入直接拒。补丁未命中/多处命中整批不落盘（文件不动）并点名第几条 |
| `web_render_shot` | 单镜定稿出片（**逐镜必做**）：预检 → 隐藏 Chromium 逐帧渲染 → 随包 ffmpeg 编码 → 落 `build/web-native/<shotId>.mp4`，并自动落画布节点、绑分镜卡（分镜托盘可见）、写版本链 + 首帧封面（抽帧评审拼版图/评审大图只落盘、不落画布；预览用 `web_preview_open`；定稿直接缺省 `high` 一次出片，不要先 draft 再 high） | `shotId`、`quality?`（`high` 2x 直出 / `standard` 2x crf23 / `draft` 1x 快速草稿）、`shotSeconds?`、`width?`/`height?`、`fps?`、`withCover?`、`withSnapshot?`、`shards?`、`force?` | 已实测镜忽略显式 `shotSeconds`（以故事板锁定值为准）；未实测镜与故事板镜长不同时按传入值渲染并给 `ℹ` 提示。**源码未变不重渲**：`index.html` / `data.json` / `tokens.css` + 渲染参数指纹命中就复用上一次成片（不新增版本节点），回执说明；`force:true` 才同稿重渲。**预检有 error 时不启动渲染**（回执会说过不了哪几条；渲染前预检读的是**盘上**的 `data.json`，缺键 / 坏文件同样挡渲染）。回执七字段：预检 / 帧数 / 时长真值 / 产物路径 / 实际编码分辨率 / 码率 / 路线标注 |
| `web_render_timeline` | **纯 web-native 片**的成片一步到位：已有 mp4 复用（`index.html` / `data.json` / `tokens.css` 任一改过就重渲）、缺的当场渲，画面轨 `-f concat -c copy` **零重编码**拼接；给了音源就地混音、自动校正响度并交付（混排片由拼装层统一处理） | `shotIds[]`（顺序即播放顺序）、`quality?`（缺省 `high`：盘上 1x 草稿镜自动按成片档重渲升级，不必逐镜再调 high；仅显式 `draft` 才留草稿）、`fps?`、`outputName?`、`narrationPath?`、`narrations?`（逐镜旁白 `{ path, shotId }`，按各镜起点自动落位；与 `narrationPath` 互斥）、`bgmPath?`、`bgmVolume?`、`subtitles?`（成片硬字幕 `[{ start, end, zh, en? }]`，拼片混音后一次重编码烧入；**不要**另调 `subtitle_burn` 烧整片或分镜烧再 compose）、`force?`（缺省 false：镜片/音源/字幕/参数与上次成片完全一致时 0 耗时返回上次摘要、不重拼；只改 `build/PROGRESS.md`「已知未决」时只刷新交付卡） | 不走 `compose_video`（会把 30fps 重采样成 25fps，帧等价关系断掉）。尺寸/帧率不一致会**点名到镜**拒跑。**音频在本工具内加**：给了 `narrationPath` / `bgmPath` 就在拼接后混音，成片响度自动校正到 −16 LUFS / 真峰目标 −2 dBTP（交付闸 −1.5 dBTP，复测编码后成片），并写交付卡 `deliver/final.mp4` + `card.json`；没给音源就是无声纯拼接。**不要自己用 ffmpeg 拼片或混音**；`tts_narration` 的多段旁白直接传 `narrations: [{ path, shotId }]`（按各镜起点自动落位，不必先合成）；单文件旁白才用 `narrationPath`。**不落逐镜节点、不绑分镜托盘**（内部渲/复用的逐镜 mp4 只落 `build/web-native/`，画布上只落最终成片节点）；逐镜片段进托盘须先逐镜 `web_render_shot`；**BGM 超长会自动截到成片长度并告警** |
| `web_preview_open` | 预览某一镜并截三帧静帧图（0 / 中段 / 末段前 PNG，`read_image` 直接看），改完 HTML 重调即看新三帧 | `shotId`、`atFrame?`、`width?`/`height?` | 预览与成片吃**同一份下发内容**，所以「预览第 N 帧 = 成片第 N 帧」成立；不产 mp4（约 2–3s），回执带首帧有效像素自检 |
| `web_attach_shot_asset` | 把项目素材（画布节点 / 同源资产 URL / 项目内本地路径）搬进 `web-native/<shotId>/assets/` 并返回相对引用（图片原样复制；视频 `videoMode`=`copy` 去音轨复制 / `poster` 抽一帧 / `frames` 帧序列） | `shotId`、`nodeId` / `assetUrl` / `path`（三选一）、`name?`、`videoMode?`、`atSec?`、`frameFps?`、`maxFrames?`、`width?` | 外链先 `download_image`；音频不入镜页（WN-09 禁 `<audio>`，音轨只来自 `web_render_timeline` 混音）；`<video>` 必须 `muted`；`assets/**` 已纳入渲染指纹与 timeline 复用判据 |

**混排成片（`route=mixed`，2026-12-24 B1 口径）**：同一支片可以逐镜混排 —— HTML 镜走 web-native 工具链，生成镜走 `video_generate` / `video_composite`；硬边界 = **同 fps + 同画幅 + 硬切**，跨 fps / 跨画幅由消费端点名拒跑，不做隐式重采样。装配路径：HTML 镜先逐镜 `web_render_shot` 产出 mp4，生成镜已由生成工具落画布节点；全部镜头齐备后，用 `attach_canvas_asset` 把 HTML 镜 mp4 带 `shotRefs` 入分镜托盘，再用 `compose_video` 统一拼片 / 混音（只有纯 HTML 镜的整片才走 `web_render_timeline` 一步交付）。

### web-native 标准流程（CV-529 + audio-first 2026-12-17：旁白先行 + 逐镜产物 + 整片交付）

按顺序走，不要跳步：

1. **`tts_narration`（W0 旁白先行）**：**一镜一段**带 `shotRef` 一次定稿合成（同镜多句合并成一条 `text`，同一 `shotRef` 只出现一次；**全片一次调用、统一一个 `speed`**，不要逐句改用 `tts_voiceover` 或逐段调速——否则有的段落快有的段落慢；代码路线不按镜窗口拦截，知识型每镜 ≥30 字、整片 ≥4.0 字/秒，网站/品牌/社媒/UGC 等短句体裁不设下限；只对 >60 字偏长与 <8 字太薄提示）；合成后按实测秒数 + 0.7s 尾长按帧向上取整**自动写回**故事板 `shot.duration` / `shot.frames` / §03 旁白句 `duration`。
2. **`web_write_shot_html`** 逐镜写 HTML / `dataJson`（覆盖写同一 `shotId`；`shotSeconds` 缺省取故事板当前镜长（TTS 回写后的权威值），已实测镜忽略显式传入（按故事板锁定值写入并回执说明），未实测镜与故事板不同按传入值写入并给 `ℹ` 提示；按回执 WN 规则改到预检无 error）。
3. **`web_preview_open`** 三帧预览（0 / 中 / 末）：回执给三张 PNG 路径，`read_image` 逐张确认构图与画面英文标签（不产 mp4、约 2–3s、免计次；首帧 < 2% 有效像素会告警）。
4. **`web_render_shot({ shotId, quality: "high" })`** 逐镜定稿渲染（**必做，不可跳过**）：产出 `build/web-native/<shotId>.mp4` + 画布节点 + 绑分镜卡（分镜托盘可见）+ 版本链 + 首帧封面（评审图只落盘、不落画布）。
5. **`music_generation`**（W4 BGM：按成片实测总时长生成，不短于成片；超长会由 mux 自动截到成片长度并告警，要保留原曲尾部衰减则先用 `cut_audio` 裁到成片时长）。
6. **`web_render_timeline`** 一次拼片：复用已渲镜（不重渲）、`concat -c copy` 零重编码、就地混音 + 响度校正 + 写 `deliver/final.mp4` 与 `card.json` + 自动落成片节点。
7. **收尾**：只对 `deliver/final.mp4` 调一次 `media_probe`；`write_note` 落交付卡 + 1–3 行回复。

**分工边界（为什么第 3 步不能省）**：

| 能力 | `web_render_shot` | `web_render_timeline` |
|---|---|---|
| 单镜 mp4（`build/web-native/<shotId>.mp4`） | ✅ 渲 / 复用 | ✅ 复用已渲镜，缺的当场渲 |
| 落画布节点 + 绑分镜卡（进分镜托盘）+ 版本链 + 首帧封面（评审图只落盘） | ✅ | ❌ 只落最终成片节点（不带 shotRefs） |
| 多镜拼接 + 混音 + 响度校正 + 交付卡 | ❌ | ✅ |
| 适用时机 | 逐镜定稿 / 单镜返工 / 要托盘与版本链 | 全片镜头与音频定稿后的一次拼片交付 |

**返工环**：某镜要改 → `web_write_shot_html` 覆盖同 id → `web_preview_open` 复看 → `web_render_shot` 重渲该镜（版本链 +1）→ `web_render_timeline` 复用其余镜重拼重混并重写交付卡。顺序不要倒：先 `web_render_timeline` 再补 `web_render_shot` 会因 timeline 不写渲染指纹而重渲该镜。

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
   镜时长以分镜为准，页面声明是它的落地形态。
