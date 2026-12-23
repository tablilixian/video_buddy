# 固定场景镜库（fixed scene，从 explainer-video 移植，5 个）

> **定位（2026-12-23 修正）**：这里收的是 **固定场景镜（fixed scene）**——整镜剧情、分镜节拍、画面里能改的只有
> `body[data-shot-seconds]` 的等比映射，**不是可任意换题的通用模板**。每条都登记 `fixedScene: true`、
> `topicMatch`（适合题材）、`notFor`（明确不适用）与 `sceneBeats`（按时间分段的画面剧情）；
> **题材不匹配不要硬套——改自写或不用**。
>
> **这是什么**：`scripts/ev-port-shot.mjs` 从 [doorlessai/explainer-video](https://github.com/doorlessai/explainer-video)（MIT）的
> 风格示例里机械移植出来的单文件脚本镜（`manifest.json` 的 `origin: "ported"`）。
> 和隔壁 [`code-video-templates/`](../code-video-templates/README.md)（CSS `@keyframes` + `data-bind` 的声明式页面）
> 不是一类：这些固定场景自带一段内联 `<script>`，走 web-native 的 **3D 脚本镜契约**
> （`body[data-wn-three]` + `window.__wn3d = { buildReady, renderAt(t) }`），由宿主下发时注入
> `assets/lib/three.iife.js` 与 seek runtime，按帧调用 `renderAt(t)`。
>
> **什么时候用**：阶段一 · 故事板阶段确认某镜题材**命中** `topicMatch` 且不踩 `notFor`，又要程序化逐帧绘制
> （矢量科普场景、粒子、3D、着色器）、CSS 做不出同等观感时，才在阶段二 · 落地后阶段传 `template` 实例化。
> 契约与硬禁先读 [`web-native-authoring.md`](../web-native-authoring.md) §2.5；`code-video-planning.md` §0 的
> 整片母题与配额纪律同样适用——能走 CSS 模板/自写 DOM 的镜不上脚本。

## 固定场景选型表

| # | 文件 | 来源（上游 commit） | 画幅 / 时长 | 题材匹配（topicMatch） | 不适用（notFor） | 适合位置 | 动效强度 | 家族 | 完整镜 |
|---|---|---|---|---|---|---|---|---|---|
| 1 | `ev-kurzgesagt-cosmos.html` | `kurzgesagt-cosmos`（`54a75ec7`） | 1920×1080 / 24s @30fps | 白光 / 棱镜·晶体 / 彩虹 / 光谱 / 色散 / 光的色散实验 | 钻石火彩/宝石切工 / 与光束色彩无关的泛科普 / 产品/品牌宣传 / 需要画面中文标题或数据图表 | 钩子 / 中段 / 收尾 | 强 | scene-3d | 是 |
| 2 | `ev-clean-vector-explainer.html` | `clean-vector-explainer`（`54a75ec7`） | 1920×1080 / 24s @30fps | 习惯回路 / 习惯养成 / 行为科学 / 反馈回路 / 晨跑路线 / 小人推动巨型开关 | 需要画面中文文字 / 需要数据图表·精确数据 / 与习惯或行为机制无关的题材 / 没有角色·日常例行母题的泛概念 / 需要自定义标题文案 | 钩子 / 中段 / 收尾 | 中 | scene-3d | 是 |
| 3 | `ev-teded-editorial-cutout.html` | `teded-editorial-cutout`（`54a75ec7`） | 1920×1080 / 24s @30fps | 蒲公英 / 风传播种子 / 自然史·绘本叙事 / 无对白视觉隐喻故事 / 植物与微风 | 需要画面文字/标题 / 需要数据论证/图表 / 产品/商业题材 / 需要中文字幕解释画面的题材 | 钩子 / 收尾 | 强 | narrative | 是 |
| 4 | `ev-empire-territory-timelapse.html` | `empire-territory-timelapse`（`54a75ec7`） | 1920×1080 / 24s @30fps | 美国地图 / 美国物流·配送网络 / 美国版图·区域扩张时间线 / 市场集中度·份额扩张（美国语境） | 中国/非美国地理 / 需要非英文地名或非美元市场 / 非地图·非时空扩张题材 / 需要替换精确数据图表 | 钩子 / 中段 | 中 | map | 是 |
| 5 | `ev-astrum-space-odyssey.html` | `astrum-space-odyssey`（`54a75ec7`） | 1920×1080 / 24s @30fps | 旅行者一号 / 木星·土星飞掠 / 深空探测·行星航天 / 太阳系外缘·星际空间 | 与深空/行星无关的题材 / 地面·商业·产品类 3D 展示 / 需要精确数据图表 / 竖屏·轻量渲染场景 | 钩子 / 中段 / 收尾 | 强 | scene-3d | 是 |

### 画面剧情与节拍（sceneBeats，写死不可换题）

- **`ev-kurzgesagt-cosmos`**（纯 Canvas 2D 程序化矢量插画：白光束穿过晶体 → 折射 → 色散成七色光谱；5 章字幕轨）
  - `0–4.5s：海上探险与晶体登场（The find）`
  - `4.5–9s：白光束射向晶体（The test）`
  - `9–13s：光束进入晶体发生折射（Refraction）`
  - `13–18.5s：晶体内色散展开成七色光谱（Dispersion）`
  - `18.5–24s：角色仰望满天光谱收束（The spectrum）`
- **`ev-clean-vector-explainer`**（极简几何 Canvas 2D 矢量科普：小人推巨型开关，晨跑路线连成习惯回路；6 章标题 + 说明句）
  - `0–3.6s：小人推动巨型开关（DAY ONE）`
  - `3.6–7s：闹钟响起（THE CUE）`
  - `7–10.4s：晨跑一圈（THE ACTION）`
  - `10.4–14s：跑完获得能量反馈（THE REWARD）`
  - `14–20.4s：多圈路线连成习惯回路（THE HABIT LOOP）`
  - `20.4–24s：数周后听到闹钟直接出门（WEEKS LATER）`
- **`ev-teded-editorial-cutout`**（绘本纸艺叙事，Canvas 2D；画面无文字）
  - `0–4.6s：果园里蒲公英随风摇曳（orchard）`
  - `4.6–9.4s：蒲公英绒毛乘风启程（launch）`
  - `9.4–14.6s：夕阳村庄与风中飞行（crossing）`
  - `14.6–19.2s：燕子掠过云层与屋顶（encounter）`
  - `19.2–24s：落在草地蜗牛旁（landing）`
- **`ev-empire-territory-timelapse`**（美国地图版图扩张延时，Canvas 2D + 阴影地形；英文年份/城市/份额标签）
  - `0–4s：波特兰首座货站（2012，First depot）`
  - `4–8s：跨越落基山到丹佛（2016，Across the Rockies）`
  - `8–12s：南下得州达拉斯（2019，South to Texas）`
  - `12–16s：芝加哥两线交汇（2022，Two lines meet）`
  - `16–20s：亚特兰大第二枢纽（2024，A second junction）`
  - `20–24s：纽瓦克贯通东西（2026，Coast to coast，74% 包裹量）`
- **`ev-astrum-space-odyssey`**（WebGL，Three.js + GLSL 深空行星飞掠；5 章英文标签）
  - `0–5s：木星云带飞掠（Jupiter）`
  - `5–10s：土星环掠过（Saturn）`
  - `10–15s：高增益天线特写（High-gain antenna）`
  - `15–19.5s：回传信号指向地球（The return signal）`
  - `19.5–24s：飞向星际空间（Interstellar space）`

> 文案**不是** `data-bind` 槽位：这页的标题/章节/数字全写在脚本里（英文原稿）。它只做固定场景实例化，
> `data.json` 不需要传，也改不了画面文字；预检里 **WN-07 会有一条 warning——这是预期**，
> 不阻断渲染；其它规则必须 error 0。

## 一分钟用法（唯一推荐路径）

```text
node canvas-studio/skills/canvas-studio-creation/tools/list-web-templates.mjs --kind 3d --keyword 光谱
  → 回执含 topicMatch / notFor / sceneBeats 与「题材不匹配不要硬套，改自写或不用」提醒
  → 核对题材确实命中后：web_write_shot_html({ shotId: "S1-Sh1", template: "ev-kurzgesagt-cosmos" })
  → 回执：固定场景镜名/来源/最终 data-shot-seconds/题材匹配检查/预检逐条
    （error 0，WN-07 warning 预期，WN-02/WN-10 PASS）
  → web_preview_open({ shotId, atFrame }) 三帧核对构图 → web_render_shot({ shotId, quality: "high" })
```

1. **先查选型工具再定**：`list-web-templates.mjs --kind 3d [--keyword <题材>] [--position hook] [--json]` 只读、无副作用。
   输出会明确标「固定场景镜（fixed scene）」并列出 `topicMatch` / `notFor` / `sceneBeats`；**题材对不上就不要硬套——改自写或不用**。
   不要凭文件名猜，也不要把固定场景 HTML 读进上下文。
2. **只传 `template`**：Host 按 `catalog.json` 白名单读取固定场景、把 `body[data-shot-seconds]` 写成故事板当前镜长
   （TTS 实测回写的权威值；缺省不传 `shotSeconds`），后续写盘/预检/回执与手写 HTML 走同一套路径。
   - **不要传 `html` / `script` / `dataJson`**：与 `template` 互斥（固定场景已自带整份 HTML + 内联脚本 + `data-wn-three`，没有 `data-bind`）。
   - **不要传 `@file:` / 不要 shell `cp` 固定场景文件**：`@file:` 被直接拒收；绕过写入工具就拿不到预检回执与阶段交付。
   - **不要自己引 three.js**：宿主检测 `data-wn-three` 会先内联注入 `three.iife.js`（`window.THREE`）。
3. **预检回执**：应只有 `WN-07`（无 data-bind）一条 warning；`WN-02 / WN-10` 必须 PASS；`error` 必须为 0。
4. **三帧预览必须真看**：`web_preview_open` 首/中/末帧，确认无黑屏、无裁切、英文标签不违和，再定稿 `web_render_shot({ shotId, quality: "high" })`
   （缺省就是 high，**不要先 draft**）；多镜用 `web_render_timeline` 拼片。
5. **改镜长**：只改 `data-shot-seconds`（TTS 回写或重新走 `web_write_shot_html` 缺省取故事板镜长）；页内 `renderAt` 把
   `[0, 镜长]` **等比映射**到固定场景原时长（如原 24s → 20s 时 `sceneT = t × 24 / 20`），不截断、不重排场景；改完重新走写入 → 预览 → 渲染。

### 自然语言选型（用户只描述内容）

| 用户说法（示例） | 可用固定场景方向 |
|---|---|
| “用 20 秒讲清楚白光为什么能分出彩虹 / 扁平矢量科普风” | `ev-kurzgesagt-cosmos`（高饱和扁平矢量科普） |
| “讲一个心理/习惯/认知机制，风格干净点” | `ev-clean-vector-explainer`（极简矢量视觉科普）；不接受英文画面字就换 CSS 模板或自写 |
| “讲一个自然故事 / 做一条绘本纸艺感的无对白叙事” | `ev-teded-editorial-cutout`（绘本插画与纸艺动画） |
| “用历史地图/商业版图讲扩张、配送网络、市场集中度” | `ev-empire-territory-timelapse`（商业版图扩张延时地图；题材是美国地图） |
| “讲航天 / 行星 / 深空探索，要有真实三维太空画面” | `ev-astrum-space-odyssey`（深空行星渲染与航天科普，WebGL） |
| “3D 剖面 / 中国地图 / 产品发布 / AI 原理 / 其他题材” | 先跑 `list-web-templates.mjs --kind 3d --keyword <题材>`；**不匹配就不要硬套**，改自写或不用（固定场景库不按通用模板扩题） |

### 整片配额纪律（与 CSS 模板混排）

- 固定场景镜按 **1 种镜型**计入整片视觉种类（与 CSS 模板同一个配额池，见 `code-video-planning.md` §0.2）；
- **相邻两镜不连续使用两份强视觉固定场景镜**；同一固定场景全片最多 2 镜；
- 与 CSS 模板镜混排时，保持底色 / 字体 / 节奏连续点（固定场景自带深色或高饱和底时，相邻镜在母题表里交代过渡）；
- **首轮 `code-video-check.mjs` 不解析固定场景镜**：它按 CSS `@keyframes` / `data-bind` 解析 canvas 页，不会给固定场景镜计配额、也不为它背书；
  固定场景镜靠写入回执 + 三帧预览 + 抽帧评审 + 真机验收守门（目录到 8–12 个后再评估接机器配额检查）。

## 来源与可复现

目录元数据两处：`catalog.json`（人工选型字段 SSOT：中文名 / 题材匹配 / 不适用 / 场景分段 / 位置 / 强度 / 风险 / 缩略图）与
`manifest.json`（生成器产物：上游来源、runtime 哈希、补丁、bundle 哈希）。固定场景由
`node canvas-studio/scripts/ev-port-shot.mjs --slug <上游 slug> --out <固定场景目录>` 生成，`--all` 按 `catalog.json` 重建，
`--check` / `--check-all` 只重算比对不写盘；默认上游 checkout 在 `<仓库根>/../explainer-video`（或 `--source <dir>` / `EXPLAINER_VIDEO_DIR`）。
`catalog.json` 每条必须登记 `fixedScene: true` 与 `topicMatch` / `notFor` / `sceneBeats`，缺失时生成器直接拒绝。

生成器做的事（每条都登记在 `manifest.json` 的 `patches` 与 HTML 文件头）：

1. 抽 demo 的 `<script type="module">`：`three` 导入改写为解构 `window.THREE`（全局 shim，**不打包第二份 three**，为 0B）、
   `/core/runtime/*` 改相对路径；白名单内 `three/examples/jsm/**` addons 以源码打入并登记路径 + sha256；
   esbuild 打成 IIFE（`chrome100` + `safari16`，minify，`legalComments: none`）。
2. 静态解析 demo 的 `duration` / `fps`（常量、简写、缺省 fps=30；解析不出直接报错，不执行上游代码）。
3. `new ExplainerStage({ ... })` 追加 `capture: true`（关播放器 HUD/自适应缩放，1:1 逻辑画幅）。
4. `stage.js`：`start()` 只保留 `renderCallback` 绑定与首帧 `seekTo(0)`，**删掉自带 rAF 播放循环**（WN-02）。
5. `stage.js` / `player.js`：`currentTime` 字段改名 `__evT`——它是 runtime 自带时间字段，保留原名会撞
   WN-10 对作者脚本 `*.currentTime =` 的静态拦截（误报）。
6. runtime 里 `setPixelRatio(1)` 无操作语句按 AST 删去（three 默认 pixelRatio 即 1；其它参数直接报错）——满足 WN-10。
7. 追加 `window.__wn3d = { buildReady: Promise.resolve(), renderAt(t) { 按 data-shot-seconds 等比映射 → stage.seekTo } }`。

产物级硬闸：bundle 若含 `requestAnimationFrame` / `Math.random` / `Date.now` / `performance.now` / `setInterval` /
`setTimeout` / `.currentTime` / ESM `import|export` / `/node_modules/` 残留 / `</script` 之一，生成器直接拒绝生成。
上游参与移植的路径有未提交改动时也拒绝（来源必须对得上 commit）。上游许可全文随目录：
[`LICENSE-explainer-video.txt`](./LICENSE-explainer-video.txt)（MIT，Copyright (c) 2026 Crazy Mei）；
带 three addons 的固定场景另附 `LICENSE-three.txt`（three.js MIT）。

## 验证与缩略图（开发/CI 工具，不进包）

- `node canvas-studio/scripts/ev-verify-port.mjs --only <name> --out <证据目录>`：读 `manifest.json`，校验上游 HEAD = 登记 commit；
  1920×1080 DPR=1 按 0/20/40/60/80/95% 采样对比上游原 demo 同刻帧（Canvas 2D 必须 PNG sha256 逐字节一致；WebGL 容差
  maxDelta ≤ 2 且差异像素 ≤ 0.05%），并查同帧幂等（t1→t2→t1）与 `data-shot-seconds` 缩短/拉长映射；输出 `report.json` /
  `report.md` / `sheet-<name>.jpg` 拼版图，记录 seek 耗时、JS 堆峰值与 WebGL 渲染器。
- `node canvas-studio/scripts/ev-template-thumbs.mjs [--only <name>]`：抽 4 帧拼 2×2 → 480×270 JPEG 写 `thumbs/<name>.jpg`（10–30KB）。
- `tests/code-video-3d-templates.test.mjs` 遍历 manifest 全部固定场景：来源/哈希/补丁、预检（error 0 仅 WN-07；WN-02/WN-10 真跑）、
  AST 纯度、禁用项、`catalog.json`↔`manifest.json`↔README 行↔缩略图一致、addons 许可与 `fixedScene`/`topicMatch`/`notFor`/`sceneBeats` 同步。

### 已出证据（2026-12-22，5 个固定场景全过）

- **无头 Chrome 1920×1080 抽帧对照**：`ev-kurzgesagt-cosmos` / `ev-clean-vector-explainer` / `ev-teded-editorial-cutout` /
  `ev-empire-territory-timelapse` 四个 Canvas 2D 固定场景 **6/6 帧 PNG 逐字节一致**；`ev-astrum-space-odyssey`（WebGL）
  5/6 逐字节一致 + 1 帧容差内（60px、maxDelta 1/255，软件/ANGLE 首轮舍入抖动）。全部固定场景同帧幂等（t1→t2→t1）与
  `data-shot-seconds` 缩短/拉长映射通过；证据 `docs/evidence/ev-port-verify-2026-12-22/`（`report.json` / `report.md` / 各场景拼版图）。
- **缩略图**：`thumbs/<name>.jpg` 5 张（480×270 JPEG，23–29KB）。
- **同题材真机验收**：批 1（CV-538~543）验收任务卡在仓库证据目录 `docs/evidence/` 下（不进包）；5 个固定场景各自只用匹配题材真机跑通后，验收记录再登记到该目录。

## 已知边界（这批不做，别误当成能力）

- **固定场景不是通用模板**：剧情/分镜/画面文字写死在脚本里，只做 `data-shot-seconds` 等比映射，不重排场景、不能换题；
  实测把钻石题材套进 `ev-kurzgesagt-cosmos`，前 3–4s 出现与主题无关的船镜头——**题材不匹配不要硬套，改自写或不用**。
- **没有 data-bind**：文案是英文脚本常量，改文案需改源码重打（首轮不做文本注入）。
- **字体未随包**：canvas 用系统回退字体。同机逐帧确定，跨机字形可能不同；要跨机像素一致得接随包 Noto（与 CSS 模板同款）。
- **只有 16:9**：固定场景画幅固定 `1920×1080`（传其它 `width`/`height` 直接拒收），竖屏未验。
- **名字只认白名单**：非法名/路径穿越/未知固定场景在写盘前拒收，不落半截文件。
- **不接 `code-video-check.mjs`**：固定场景镜当前靠写入预检 + 三帧预览 + 抽帧评审 + 真机验收（见上「整片配额纪律」）。
- **音频事件未映射**：上游 `events`（sfx 时刻）未落到我们的音效轨；旁白/混音仍走 `tts_narration` + `web_render_timeline`。
- **英文标签**：clean-vector-explainer 有 6 章英文标题+说明句（画面文字较多）、empire 有英文地名/年份/份额、astrum 有英文行星/章节标签；
  中文旁白下要先看三帧判断是否违和，不可接受就换 `ev-teded-editorial-cutout`（无字）或 CSS 模板。
- **WebGL 容差**：`ev-astrum-space-odyssey` 在无头 Chrome 采样里 1/6 帧有 ≤2/255 像素差（首轮舍入），因此验证器 WebGL 分支按
  maxDelta ≤ 2 且差异像素 ≤ 0.05% 判过；真机 GPU 稳定性与单帧耗时需验收记录。
- **未做产品内真机验收**：Electron 的 `web_preview_open` 三帧 / `web_render_shot` 清晰度仍需用户按验收步骤实跑确认。
