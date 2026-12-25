---
name: ugc-selling-video-generator
description: |
  UGC 带货短视频的执行手册与配方（social-ad-format-director 的下游 executor）：真人素人口播钩子 → 真实痛点/场景 → 产品使用演示 → 可核对证据 → 单一 CTA。默认 social + mixed 逐镜混排：人物出镜/产品特写用 AI 生成镜头，卖点卡/价格条/字幕/对比信息用逐镜 HTML；含可直接套用的 HTML 嵌生成视频与拼装配方、人物/产品一致性锚点、9:16 安全区与宣称底线。适用于冷泡茶/饮品、美妆、小家电、服饰、零食等「像真人分享而不是品牌广告」的带货短视频；不适用于品牌宣传片、纯图文卡点快剪、无人物出镜的产品展示或长视频。触发词：UGC、带货短视频、素人测评、开箱、种草、口播广告、KOC 视频。
---

# UGC 带货短视频执行手册（ugc-selling-video-generator）

> **上游体裁壳（必读）**：本 skill 是 `social-ad-format-director` 的**下游 executor**。
> 用户点名本 skill 时**仍须先加载该壳**完成定向三问（平台场景 / 前 3 秒钩子 / 时长画幅）——
> 点名只决定「用哪条链」，不替代定向。

## 立场声明

**本 skill 只提供 UGC 带货风格知识、mixed 执行配方与验收判据；流程、审批门禁与工具契约一律以 `canvas-studio-creation` 为准。**

## 何时用 / 何时不用

**用**：用户要「像真人分享/素人测评」的带货、种草、开箱、试用、口播广告短视频；产品通常是冷泡茶/饮品、美妆个护、小家电、服饰、零食等需要**人物出镜 + 产品使用**的消费品；已有产品图或素材，希望生成人物/产品近景并叠卖点、价格、字幕。

**不用**：品牌宣传片（走 `brand-format-director` / `brand-promo-video-generator`）、极简高级产品广告（走 `product-format-director` / `minimalist-product-ad-generator`）、纯图文卡点快剪（走 web-native 卡点链路）、无人物出镜的产品展示、长视频或剧情短片。

## 定向继承（不在本 skill 重复问）

平台场景、前 3 秒钩子、时长画幅三问由 `social-ad-format-director` 完成并已落意图卡；本 skill 只消费结论，不再另开一轮澄清。**OutputSpec（画幅 / 清晰度 / 尺寸 / fps）以项目创建页锁定为准**，本 skill 不硬编码分辨率。

## 路线选择（social 壳路由表的 UGC 分支）

UGC 默认走 **`route: "mixed"`**（逐镜混排）：

| 画面内容 | 制作方式 | 工具链 |
| --- | --- | --- |
| 真人出镜口播钩子 / 使用场景 / 产品微距演示 | `canvas` 生成镜 | `video_generate` / `video_composite`（第 9 步） |
| 卖点卡、价格条、对比信息、字幕、CTA 卡片 | `web-native` HTML 叠层镜 | `web_write_shot_html` → `web_preview_open` → `web_render_shot`（W 链） |

- 纯生成（没有 HTML 信息层）→ `route: "canvas"`；仍加载本 skill 管 UGC 脚本、人物/产品一致性与验收。
- 纯 HTML 图文卡点不是 UGC 真人出镜 → 回到 `social-ad-format-director` 的 web-native 快剪链路。
- 故事板每镜的 `visual` 开头写清 `【制作方式】canvas 生成…` 或 `【制作方式】web-native HTML…`（混排逐镜记录制作方式）。
- 同片硬边界：**同 fps + 同画幅 + 硬切**；跨 fps / 跨画幅会被拼装端点名拒跑。

### 12–15s 9:16 默认镜头配比（可按用户脚本调整）

| 镜 | 时长 | 制作 | 内容 |
| --- | --- | --- | --- |
| S1-Sh1 | 2.5–3.5s | canvas 生成 | 真人近景举产品对镜头，**闭口或微动作**（口播交给统一旁白），钩子字幕叠 HTML |
| S1-Sh2 | 4–6s | canvas 生成 | 产品特写/使用动作（倒茶、开盖、上身、试用），一个连续动作 |
| S1-Sh3 | 4–6s | web-native HTML | 生成视频做背景 + 卖点卡 / 对比 / 价格条 + CTA 按拍点淡入 |
| 可选 Sh4 | 2–3s | canvas 或 HTML | 收束反应 / CTA 定格，留给价格与行动号召 |

短于 10s 的片可压成 3 镜：**钩子 → 演示 → 卖点+CTA**；不要为了凑镜数复制同一动作。

## 一、UGC 五拍结构（本 skill 的核心判据）

1. **Hook 0–3s**：具体问题 / 反常识 / 结果前置 / 怀疑 / POV / 点名受众——第一帧就有人或产品在动作中；**不能以 logo、空镜、欢迎语开场**；口播 ≤12 个中文字，画面文字 4–8 字（一行）。钩子提出的问题全片要回答。
2. **Problem 3–8s**：一个具体生活摩擦（加班下午困、冰箱串味、运动后爆汗），说人话，不写 TV 广告句。
3. **Demo 8–18s**：产品在画面里真的被用（倒茶、开盖、上身、擦拭）；一拍一个主动作，给近景证据。
4. **Proof 18–24s**：一个**可核对**的细节（冷泡时长、容量、价格、包装实测），不编造销量、评价、疗效、对比数据。
5. **CTA 24–30s**：只给**一个**动作（点左下角小黄车 / 进主页 / 领券）；价格条与行动号召同屏出现。

15s 内没有足够时间塞满五拍时：合并 Problem 进 Hook、Proof 进 Demo、CTA 独立收尾；仍然只讲**一件事**。完整模板、6 种格式与 7 类钩子见 `references/ugc-playbook.md`。

## 二、人物与产品一致性（UGC 真实感的地基）

- **产品事实先取证**：产品图先用 `read_image(file_path=…)` 看真身，精确尺寸 / 主色 / 透明区域用 `inspect_image`；把材质、容量、外形锚点（2–5 个可验证细节）、开合/出液机制、允许动作写成一段**锁定产品描述**，之后每个生成镜逐字复用，不要每次改写。只让事实描述产品名，不要把包装标签整段抄进提示词（模型会画歪字）。
- **人物只定一次锚**：先生成或上传**一张人物参考**（手机自拍感、生活场景、自然光、无产品），之后所有真人镜用同一参考 + 同一人物描述；不要每镜重新发明一张脸/一套衣服。换装/换场景需同步改人物描述。
- **一个生成镜 = 1–2 个连续主动作**（5–8s），不写“先说一句再开盖再倒茶再转身”这种多状态硬切；产品需要打开/穿好/倒出时，让镜头**从已打开/已倒出的状态开始**，不要在镜头内表演开盖变状态。
- 人物出镜镜**不要让视频模型生成具体台词口型**：口播统一交给 `tts_narration` 生成旁白，生成镜只做表情、点头、展示动作，避免原生人声与旁白双声道抢话。

## 三、mixed 执行链（直接按 `references/mixed-cookbook.md` 抄）

1. **意图卡 / 故事板**：`social` + `route:"mixed"`；先加载 `social-ad-format-director` + 本 skill；生成槽位按需加载 `krea2-turbo-writing` / `krea2-edit-writing` / `h3-prompt-writing` / `voiceover-writing` / `music-prompt-writing`。故事板旁白按 audio-first 写（HTML 镜不设 30 字下限、短句合法；生成镜按 `镜长 × 4.5 字/秒 × 0.9` 估；全片一次 `tts_narration`、统一一个 `speed`，别逐句改用 `tts_voiceover`）。
2. **资产**：`list_references` 盘点用户产品图；必要时 `image_generate` 生成人物锚点/产品场景锚点；`filename` / `filenames` 只接 `@ref[节点标题]` 或 `upload_image` 的 `asset_id`，**不接裸画布节点 id**（`CS-USER-002`）。
3. **生成镜**：按主链第 9 步调 `video_generate` / `video_composite`，显式 `generateAudio=true`；参考图 ≥3 张更稳；返工带 `replaces`；同镜多节拍写进同一条 prompt。后端若报 `internal error`，换 prompt/参考组合重试，不要原样连刷；仍失败就如实告诉用户并保留已成功镜。
4. **HTML 镜 / 叠层**（W 链）：
   - `web_attach_shot_asset({ shotId, nodeId|path, videoMode:"copy" })` 把生成视频搬进镜目录 `assets/`，页面写 `<video src="./assets/…" muted playsinline preload="auto" data-wn-start="…" data-wn-end="…">`；**必须 muted**，页面**禁止 `<audio>` / WebAudio**（WN-09）。
   - `web_write_shot_html({ shotId, html, dataJson })`：文案/价格/卖点全走 `data-bind` + `dataJson`；9:16 自写镜 `body[data-canvas="1080x1920"]`（逻辑画布；最终像素由 OutputSpec 决定），字号保证手机可读、落在安全区（参考 Meta Reels：上 14%、下 35%、两侧 6% 留空，字幕/价格不放底部 UI 区）。
   - `web_preview_open` 看三帧 → `web_render_shot({ shotId })`（必做，自动落画布并绑分镜托盘）。
5. **声音**：落地后先 `tts_narration` **一镜一段**（`shotRef`，同镜多句合并成一条 `text`）→ 镜长自动写回；`music_generation` 生成纯器乐 BGM（长度 ≥ 成片目标时长）；**不要自己用 ffmpeg 拼接或混音**。旁白优先用内置音色 `lib:<音色id>` 或用户提供的音频参考；若纯 `instructPrompt` 生成的音色明显偏小，先换有参考音色的 voice 重合成，并 `media_probe` 核对响度，别直接把异常小声文件塞进成片。
6. **混排装配**：HTML 镜 `web_render_shot` 已自动带 `shotRefs` 入分镜托盘，生成镜本身是画布视频节点；全部镜齐备后 `compose_video({ clipIds, bgmNodeId, voiceOverNodeIds, fps })` 一次拖通。**混排片不能走 `web_render_timeline`**（它只接纯 HTML 镜）。
   - ⚠️ `compose_video` 没有 `bgmVolume` 参数；BGM 默认 0.35 铺底，旁白满音量。
   - ⚠️ `voiceOverNodeIds` 数组是**从 0s 顺序零间隙排布**，不按镜起点跳；混排要逐镜对齐，就按镜顺序每镜一段、让每段旁白时长贴合该镜（HTML 镜已被 `tts_narration` 回写，生成镜按其真实时长写旁白/剪辑），合成后必读回执「音轨装配（N 段）」核对每段起止。
7. **交付与自检**：`compose_video` 回执 + `media_probe(deliver/final.mp4)`；核对 OutputSpec、时长、响度/真峰、交付卡 `route.label=mixed`、`pending.openIssues` 是否仍有旧告警；按本 skill 验收清单逐条检查。

完整可抄示例、HTML 骨架、常见报错与参数陷阱见 `references/mixed-cookbook.md`。

## 四、声音与画面纪律

- 口播（旁白）是 UGC 的主轴：先用 `tts_narration` 定稿一镜一段，再用实测时长回写镜长；不要先写死画面时长再硬塞旁白。
- 口播稿写成**说给朋友听**的短句：一句一个意思（中文 ≤18 字/句），语速按项目 audio-first 口径，别用书面广告腔；同一镜多句合并成一条 `text`（句号/逗号连接）。
- BGM 选**纯器乐、轻、不抢人声**；`music_generation` 的 `lyrics` 留空并注明 `instrumental`，避免 BGM 里出现人声与旁白打架（详见 `music-prompt-writing`）。
- 画面文字只在安全区内、同一时刻一行主文案；字幕/卖点可被静音观看理解。价格/规格/卖点必须有用户提供或产品图上的事实来源，不编造。

## 五、合规与宣称底线

- 不编造：销量、评价数、排名、医疗/减肥/美白/防脱等功效、收益承诺；没有依据的对比（“吊打某品牌”）不写。
- 用户明确是广告投放 / 品牌合作 / 赠品时，按平台与用户要求保留广告标识（字幕或口播「这是 XX 的广告/合作」），不要伪装成纯素人自然分享。
- 合成人声/合成人物若平台要求标识，按用户投放地区规则加注；不确定就写明假设并在交付前告知用户。
- 产品图上的真实品牌/包装文字：不要重画或遮挡关键信息；叠层价格条不要挡住罐身/包装正面。

## 六、交付前验收清单（逐条核对）

1. 前 3 秒有具体钩子（人物/产品动作或钩子句），不是 logo/空镜/欢迎语。
2. 五拍至少覆盖 Hook → Demo/Proof → CTA；全片只讲一件事，只有一个 CTA。
3. 人物、服装、场景、产品外观跨镜一致；产品锚点（颜色/形状/标签）没有漂移。
4. 生成镜动作简单连续、无状态跳变；口播只有一条清晰人声，无模型原生台词叠音。
5. 卖点/价格/对比有事实来源；无编造功效与数据；广告/合作标识按需保留。
6. 画面文字在 9:16 安全区，静音可读、不挡产品主体；字幕无错字。
7. OutputSpec 一致（画幅 / 分辨率 / fps），时长在目标容差内；成片响度约 −16 LUFS、真峰 ≤ −1.5 dBTP。
8. 交付卡 route 为 `mixed`/`canvas`、无旧的过时 openIssues；工具告警逐条处置或向用户复述未决项。

## 工程纪律（六体裁统一，2026-11-05）

- **画面判据取证层级**：本地图片（抽帧 / 素材）首选 `read_image(file_path=…)` **看图本身**；精确坐标 / 颜色 / alpha 用 `inspect_image`；`image2vl` / `video2vl` 是后端 VLM 文字转述，仅三种情况保底（只有远端句柄 / `read_image` 能力声明失效 / 要第二意见）且**不可当事实**，降级必须明写「未做画面自检」；禁拿生成参数/时间线字段自证。全契约见 `canvas-studio-creation/references/toolchain.md` §平台事实清单 第7条。
- **交付前复述未决项**：渲染回执的体检告警逐条状态（回执「体检 N 条」段 + `build/lint-*.md` 落盘清单，修哪条读哪条）/ 未核源事实 / 模型能力边界 —— 没做的明说，不冒充结论。
- **数据判据**（用到 chart / dataCard 时）：内联数值带 `dataSource`（数据集 + 可复核入口；自测写 `'observed'`，占位写 `'inline'`）与 `baseline`（口径 / 基线，**单一基准**）；storyboard `pending` 事实不得进成片。数字非编造是验收第一条。

## 分册（按需读，不要一次全读）

| 分册 | 何时读 |
| --- | --- |
| `references/ugc-playbook.md` | 写钩子 / 五拍脚本 / 选 UGC 格式 / 设计人物与产品一致性 / 写口播稿时 |
| `references/mixed-cookbook.md` | 故事板落地后进制作：HTML 嵌生成视频骨架、逐镜步骤、`compose_video` 拼装与排错时 |

## 边界

生成、落地、审批与交付动作一律走 `canvas-studio-creation`；本 skill 不提供工具参数清单、不设审批门、不代表 Host 放行任何阶段门。
