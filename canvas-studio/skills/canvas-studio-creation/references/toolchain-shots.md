# 工具链分册 · 阶段二：素材生成与检视（toolchain-shots）

> P1-3 拆分：阶段二分册（filename / 出图出视频 / 一致性 / 画面分析 / 供应商）；底座 `toolchain.md`。

## 两类 filename：可消费性完全不同（CV-155，最常踩的坑）

| 类别 | 形态 | 来源 | 能否作入参 |
| --- | --- | --- | --- |
| **参考句柄** | `asset_id`（UUID，如 `c2700b9e-4dee-4e9b-be77-388bfc3bd514`；老通道回 `ref-xxxxxxxx.png`） | `upload_image` 返回，或 `@ref[...]` / `look_card` 解析结果 | ✅ 所有带文件端点通用 |
| **后端产物名** | `img_01287_.png`、`z-image_00852_.png` | 生成类工具结果里的 `filename` 字段 | ❌ 约 0.1s 内笼统 500 |

后端把「文件不存在」与「服务端错误」统一报成 `Internal Server Error`，所以把产物名当入参**看不出真因**（2026-09-11 实测定案）。

把**产物**喂给下游的合规路径（二选一）：

1. `@ref[节点 id 或标题]` —— Host 会把节点上的产物名自动换成句柄（`resolveRefFilenames`），**这是首选**；
2. `upload_image(imageUrl=产物url)` —— 显式取句柄（返回 `asset_id`，形如 UUID）。

> ⚠️ 句柄与画布节点 id **形态同形**（都是 UUID）。别拿形态去猜：裸传画布节点 id 会被 `CS-USER-002` 拒绝（判据是「本项目画布上真有这个节点」）；`upload_image` 返回的 `asset_id` 则可以直接当 filename 传。

> 画布节点 `filename` 字段的不变式 = **恒为后端当前可用的名字**：产物节点被引用时会被就地换成句柄。你手里留着的旧产物名不要原样传，用 `@ref` 重新取。

## 阶段二工具表

| 工具 | 用途 | 关键参数 |
| --- | --- | --- |
| image_generate | 文生图 / 图生图（单或多参考）；画风写进 prompt（0.7.0 对拍：style 参数随 txt2imageanime 端点退役）；**模型路由 R-P1-03：Host 逐次现算端点——prompt 含要显示到画面的文字（引号框住）自动走 Qwen 文字渲染，无字自动走 Krea2，你不必为选端点纠结**；**重出样张 / 参考图必传 `replaces`**（旧图自动失效退出参考池，CV-159） | prompt（画风描述写在这里）、aspectRatio、resolution?、filename?（单参考图）、filenames?（最多 4 张多参考图，CV-189）、replaces?（被取代图片节点的 id）、shotRefs?（关联分镜卡）、autoFixText?（默认 true） |
| image_generate_withtxt | **文字渲染特化**（CV-270，Qwen Image 2.1）：prompt 含**要显示到画面上的文字**（片名字幕卡/海报标题/标语招牌/封面）时用，中文可逐字正确（探针实测）；与 image_generate 在纯文生图上**等价**（路由按提示词改道，无字图会自动降级 Krea2）；**纯文生无参考图入参**（要参考已有图 → image_generate；已出图文错了 → 本工具带修正后的文字规格重出）。**要渲染的文字逐字写清**（内容+位置/字体/排版，如「片名《剑归江湖》用大字竖排在画面右侧」） | prompt（含要渲染的文字规格）、aspectRatio、resolution?、replaces?（被取代图片节点 id）、sourceUrls?、shotRefs?（带字幕/招牌等文字的关键帧应传） |
| image_matting | **纯色底抠透明底**（CV-394，REQ-036 复刻复盘批）：把白底/纯色底的产品图、logo、精灵图转成**真 alpha PNG**（产物 `<原名>-alpha.png` 落同目录，可用 `web_attach_shot_asset` 引入 web-native 镜）。标准链路：生图提示词固定「纯白背景」→ 本工具（key 缺省 white）→ inspect_image `mode:"profile"` 核对 colorType=6。边界 = 只抠单一底色，毛发/透明玻璃等软边题材质量一般 | filePath（源图绝对路径，png/jpg/webp）、key?（white/black/green/magenta/#RRGGBB，缺省 white）、similarity?（抠取宽度 0–1，缺省 0.28；底色不纯提到 0.35–0.5）、blend?（边缘羽化 0–1，缺省 0.12） |
| image_crop | **拼贴/精灵图裁切**（REQ-036 复刻提效批二）：从整图里裁出子图落为**项目资产**（可直接 `upload_image` 拿后端文件名，或绝对路径喂 image_matting / inspect_image）。**某一格要独立当素材就走它**；同图多格**同屏引用**才用 image 轨的 `sourceRect`。返回自带尺寸 / 四边色 / 主色 / 8×4 亮度图 —— 读图给语义（`read_image` 看产物图），「裁对了没有」以这组可复算数字为准（语义看图只判内容，不判像素边界）。**不要写 PIL/numpy 裁切脚本**（上一轮自写 52 次、占掉 28% 模型时间，且手搓产物没有血缘） | source（项目内绝对路径或画布资产 URL）、grid?（{rows,cols,row,col}，**从 1 起**，拼贴首选）、rect?（{x,y,w,h}，x/y 是**左上角**像素）—— grid 与 rect 二选一 |
| character_generate | 角色设计图 → 角色立绘 / 三视图（**只要一张立绘图、不建资产卡**；一致性锚点走 character_sheet） | filename（角色设计图，来自 upload_image）、aspectRatio?、shotRefs?（关联分镜卡） |
| character_sheet | 定妆照 / 角色设计图 → **一致性资产卡**：四视图立绘拼图整图作唯一锚点（进参考托盘）+ 冻结 SAME 块；**同名卡整体覆盖**（纠正冻结描述的路径） | filename（定妆照/设计图，来自 upload_image 或 `@ref[...]`）、name（稳定角色名，如「女主」）、lockedPrompt（与用户确认后的 SAME 块）、negativePrompt?、sourceUrls? |
| look_card | **Look 卡**（CV-157）：5 项 tokens 冻结成 `role=style` 资产卡，逐镜逐字节注入；**不调后端**（样张由 image_generate 出）；`Look · ` 前缀自动补、**同名整体覆盖** | name（短名，如「雨夜霓虹」）、lockedPrompt（5 行 `色彩：`…`节奏：`）、referenceFilename?（锚点：`@ref[节点标题]` / 节点 id / 文件名；缺省=纯文字注入，不占参考位）、negativePrompt? |
| image2vl | 画面分析（VLM） | filename（**句柄**：`upload_image` 返回或 `@ref[显示名]`；产物名不可直接用，详见上文两类 filename）、prompt |
| video_generate | **首尾帧通道**（CV-269 拆分：恒走 `image2videofl2va`）——纯文生视频 / 单首帧图生视频 / 首尾帧插值；多参考请用 video_composite | prompt、filename?（首帧图）、filenameTail?（尾帧图，与 filename 联用 = 首尾帧书挡）、duration（默认 5s）、generateAudio?（原生音轨开关）、shotRefs?（关联分镜卡）、segmentIndex?（CV-510 一镜多段的段号 0 起；异段互不取代） |
| video_composite | **多参考通道**（CV-269 拆分：恒走 `image2videoref2va`，2 张图不再解释为首尾帧）——参考图锁定角色/场景/风格，可再带参考视频/音频 | prompt、filenames[]（1~9 张，第 N 张即 `<Picture N>`；按用途组合：定妆照/场景概念图/姿态关键帧）、duration（默认 10s）、audioRefs?（参考音频 ≤3 段 / 合计 ≤15s）、videoRefs?（参考视频 ≤3 段，仅 Drama）、shotRefs?（关联分镜卡）、segmentIndex?（CV-510 一镜多段的段号 0 起；异段互不取代） |
| video_rerender | **同参数升档重出**（先 480P 看内容、确认后升 720P/1080P 定稿）：把画布上已有视频按它自己保存的生成参数重出一版，**只换清晰度**，提示词/参考素材/时长/画幅全部沿用快照 —— 所以**不要再写一遍提示词**。⚠️ **换档 = 重新推理不是放大**，构图与动作会有细微差异，出完要让用户再看一眼，不要说「只是更清晰」。只能**升档**、只能作用于视频节点；结果**原地覆盖**旧版 | nodeId（画布视频节点 id）、resolution（目标档位，必须高于当前档：`480p` / `720p` / `1080p`，16:9 基准，竖屏取反宽高） |
| download_image | 外部图片链接 → 项目资产 + 画布参考节点（SSRF 护栏 / 32MB / 魔数校验 png·jpg·webp·gif·bmp；不花钱、不依赖 Drama 后端）→ 返回 `nodeId` / `localPath` / `url`；嵌镜页再 `web_attach_shot_asset`，做生成参考用 `@ref` 或 `upload_image` | url（http/https 图片直链）、title? |
| upload_image | 上传**图片**到 Drama Backend（后端**唯一**上传端点 `POST /api/v1/generate/upload`）。**标准流程：所有以文件名为入参的接口（image / image1..9 / video1..3 / audio1..3）都必须先上传拿名字，再填参数**。⚠️ **仅图片**：mp4 / mp3 等非图片**硬拒**（回执指路 `attach_canvas_asset`），本工具**只上传、不创建画布节点**。**外部图片链接（REQ-037/CV-408）：传 http(s) 外链时会自动落一个参考图片节点**（进素材托盘、可 §07 登记；产物 URL 与重复导入按 URL 去重不建新节点） | imageUrl（图片产物 URL、项目内图片绝对路径或外部图片链接；**不接受视频 / 音频**） |
| extract_last_frame | 抽视频**真实末帧**（本地 ffmpeg，不占后端），供 `shotTransition=chain` 链帧用 | videoUrl（视频片段的同源 URL，即 `video_generate` / `video_composite` 返回的 `url`）。**只在衔接语义为 `chain` 时调用**；返回的 `filename` 直接作下一镜的 `filename`/`filenames[0]` |
| inspect_image | **像素级图像检测**（本地零依赖，只支持 PNG，CV-362）：bbox 定位（暗/亮阈值 → 画布百分比中心与宽高，可直接用于 web-native HTML 的 CSS 百分比定位）/ 主色 top-N / 基础信息。**把代码 UI 落进素材物理区域（如表盘屏幕暗区）用 bbox-dark 拿百分比直接填轨道**；**这是唯一像素真值来源，禁止手写 PNG 解码脚本 / 找 PIL** | filePath（PNG 绝对路径）、mode（`profile`/`bbox-dark`/`bbox-bright`/`colors`）、threshold?（dark 缺省 40，bright 缺省 215）、topN?（colors，缺省 8） |
| write_script | 产出结构化文案（对白 / 字幕 / BGM / SFX 说明）落到「文案」节点（受故事板落地闸约束，被 `compose_video` 当 `scriptId` 消费） | script（markdown） |


## 文案小节（第 8 步）

需要成片文案（对白 / 音效 / BGM 说明 / 字幕文本）时用 `write_script` 落一个「文案」节点：`script` 传 markdown 正文；对白写 `<d>[语言]原话</d>`，音效 + BGM 描述写进 `overall_soundscape:`，多镜时 `non_diegetic_music: N/A`。它受故事板落地闸约束，会被 `compose_video` 当 `scriptId` 消费；与 `write_note`（过程便签，不参与渲染、不受闸约束）不同。有字幕 / 台词就必须先定配音（第 2d 步 / `audio-first.md`）。


**视频供应商（不要主动向用户提问选哪家）**：视频由「供应商」产出，可在设置页切换（默认 Drama），也可用 `provider` 参数对单次生成临时指定（取值 `drama` / `fal`）。**不要主动询问用户用哪个供应商，也不要提供切换选项**——除非用户明确要求，否则一律用默认值出片。重试画布节点时会自动沿用该片原来的供应商，无需你干预。

**视频生成参数现状（`model` / `resolution` / `generateAudio` / `audioRefs`）**：

- **`model`（h3 / seedance2）：仍是占坑**——两个供应商都不支持模型切换，传 `seedance2` 会收到「暂未接入」提示并按 h3 出片。上游 skill 若要求「视频模型选项卡（H3/Seedance）」，一律按默认执行，**不要向用户提问「用 H3 还是 Seedance」**——选项未生效，问完也无法按选择执行。
- **`resolution`（`480p` / `720p` / `1080p`）**：档位 → 像素（16:9 基准）= `480p` 864×480 / `720p` 1376×768 / `1080p` 1920×1088（H3 官方推荐表 0.4 / 1.0 / 2.0 MP），竖屏反宽高、`1:1` 三档共用 1024×1024，宽高均为 32 的倍数。**图片与视频是两条互不相干的链路**（2026-10-27 拍板）：**图片下限 720P**（`480p` 只给视频用 —— 图片是定内容的依据，降档会让判断失真），出厂默认 `720p`，只有「设置页图片默认」一档兜底、**项目预置不影响图片**；视频三档全开、出厂默认 `480p`（先出低档看内容再升档更划算）。**缺省（不传）的取值顺序**：视频 = 项目预置 `plan.videoResolution` → 设置页「视频默认分辨率」→ 出厂 `480p`；图片 = 设置页「图片默认分辨率」→ 出厂 `720p`。**传参即显式覆盖前面所有层**——除非用户明确要求更高档位，否则不要传 `resolution`（历史上本段曾把某一档标成「（默认）」，agent 照传后盖过用户的设置，即 Bug C-8）。两家供应商都按档生效（Drama 按档发 megapixels 0.4/1.0/2.0，fal 直通 480P/768P/2K）。历史键 `736p` / `2k` 只读不写。**不要为分辨率向用户提问**（除非用户明确要求指定）。
- **升档重出用 `video_rerender`，不要重写提示词**：480P 试片出来、用户确认内容可用之后，要定稿高清就调 `video_rerender({ nodeId, resolution })` —— 它按节点自己保存的那份参数复刻请求，只换档位，**提示词完全不动**（重新调 `video_generate` 把提示词复述一遍会漂移，尤其 IR 简报）。只能升档、只能作用于视频节点、结果原地覆盖。⚠️ 换档是用新的推理规格**重新生成**（不是把旧片放大），构图与动作会有细微差异 —— 出完要让用户再看一眼，不要说成「完全一样只是更清晰」。
- ⚠️ 首帧图生视频（i2v）**画幅跟随首帧图**（该端点无画幅参数），故首帧图要按目标画幅出好。
- **`generateAudio`：已按 H3 官方标准透传（缺省不发送）**——不传则不带该字段，由后端默认行为决定；传 `true` 请求「随画同步的原生音轨」（H3 的原生音频与画面**同一次推理**产出，含台词/音效/环境声，不是后期配音），传 `false` 要求静音。上游 skill（brand-promo-video-generator / minimalist-product-ad-generator）默认「原生音轨优先」，这类流程里**显式传 `generateAudio=true`**；后端尚未开放该字段时会给出明确的失败说明，不假装生效。
- **`audioRefs`（参考音频）：已按 H3 官方标准透传**——有序数组，**顺序即提示词里 `<Audio N>` 的引用序**（不得重排）；填画布音频节点的 `@ref[显示名]`。官方硬规格：≤3 段、单段 2–15s、**合计 ≤15s**、WAV/MP3、单段 ≤15MB，且**不能是唯一输入**（必须同时有 filename 或参考图）——不合规会在生成前直接报错，不浪费一次后端调用。带音频时按参考模式（r2v）生成，**与首尾帧语义互斥**；prompt 按 Ref2VA 六段式写，并在 `retention_analysis` 里声明每段音频是 `reference` 还是 `fully_copy`（见 `h3-prompt-writing` 的 `format-ref2va.md`）。

**IR 预检的模式按「工具身份」固定，不按图片数量推（CV-269 拆分后）**：`video_generate` = 首尾帧通道（无图 T2VA / 仅 `filename` 单首帧 I2VA / `filename` + `filenameTail` 首尾帧 FL2VA）；`video_composite` = 多参考通道，**恒为 Ref2VA**（`filenames` 1~9 张，第 N 张即 `<Picture N>`；参考 ≥3 张效果更稳，建议 3–6）。带 `audioRefs` / `videoRefs` 只能走 `video_composite`（恒 Ref2VA）。而 `h3-prompt-writing` 的模板（三段式 vs 六段式）必须与工具身份一致：**选错工具时**（如拿 `video_composite` 写三段式、或拿 `video_generate` 单图写 Ref2VA 六段式），预检会报一串「段名混用 / 缺段 / 对齐行不符」——这些全是派生症状，真因是工具选错了。**正解**：首尾帧书挡用 `video_generate`（`filename` + `filenameTail`）；多参考合成用 `video_composite`（Ref2VA 六段式）；「风格参考 + 首帧」这类互斥组合只能拆两步（先用风格参考出关键帧，再把该关键帧**单图**走 I2VA）。预检报错文案会直接点出这层真因，照它给的出路改即可。

供应商差异（你只需知道，不需要向用户解释）：Drama 多参考最多 9 张（CV-191 起，与 fal 同为 9 张）；视频画幅只有 16:9（横屏）/ 9:16（竖屏）两档，两家都只收这两个（方形 1:1 仅图片类工具可用，视频工具传 1:1 会被参数校验拒绝）；fal 的时长下限是 5 秒（更短会被钳到 5 并提示）。改用 fal 需用户先在设置页配置 fal API Key，未配置时工具会直接报「未配置 fal API Key」——此时按默认供应商（Drama）重跑即可，不要追问用户要 Key。
