# Admuse 代码视频翻译模板（8 个，web-native 路线）

> **这是什么**：不是照着样例手写的仿版，而是用 `scripts/admuse-code-translate.mjs` 把
> Tencent/Admuse 的**声明式页面资产**（`const PAGECFG = {...}`，由它自带的 `page.js` 引擎驱动）
> **机械翻译**成我们 web-native 格式的产物——源页面里每个图层、每条 `keys()` 曲线、每个 `from/to`
> 可见窗口都在生成物里有对应物，`manifest.json` 逐份登记来源。
>
> **什么时候用**：意图卡裁决走 `web-native`、分镜定稿之后、第一次调 `web_write_shot_html` 之前。
> 挑一个最接近的复制再改，**不要每次对着骨架从零写整页**；契约与硬约束仍以 `web-native-authoring.md` 为准。
>
> **脚本驱动的镜不在这里**：逐帧 Canvas / 3D 场景（`data-wn-three` + 内联 `<script>`）走独立的
> [`code-video-3d-templates/`](../code-video-3d-templates/README.md)——那页没有 `data-bind`，也不该用本目录的
> `code-video-retime.mjs` / CSS 模板配额规则去套。

## 一分钟用法

1. 按「选型表」挑模板（或跑选型 CLI），看 `manifest.json` 里的 `source` 与 `droppedLayers`。
2. 复制 `admuse-1502-6d70-cXX.html` 为你的镜页，复制 `data/admuse-1502-6d70-cXX.json` 为 `dataJson`。
3. 改文案只改 JSON；改配色改文件头 `:root { --src-N }`；改版式才动 CSS。
4. HTML 与 `dataJson` **放进同一次** `web_write_shot_html` 调用；三帧预览后再 `web_render_shot`。
5. 整片渲完跑一次质检：`node canvas-studio/skills/canvas-studio-creation/tools/code-video-check.mjs --project <项目目录> --strip`
   （模板配额 / 母题次数 / 色板一致 / 空拍 / 成片无字帧 / 交付卡 / 响度 一并核）。

三条不能改：

- `body` 上的 `data-canvas`（改画幅要同步改 CSS 像素）；**改时长不要手改关键帧百分比**——用下面的改镜长工具；
- 所有 `data-bind="token"` 占位文本 `___`（注入靠它定位，删了会判红）；
- `href="tokens.css"` 与字体走 `var(--wn-font-display)` / `var(--wn-font-body)`。

## 改镜长：模板时长 → 真实镜长

模板时长取自 Admuse 原页（2.3–4.5s），而真实镜长由故事板 / `tts_narration` 实测回写决定（常见 5–8s）。
只改 `data-shot-seconds` 不改 CSS，WN-06 会判「动画过早结束」；手改 `@keyframes` 百分比又容易和 `animation` 时长双重缩放。用工具：

```bash
# 把复制到镜目录的页面改到目标镜长（只缩 animation 时长/延迟，关键帧百分比不动）
node canvas-studio/skills/canvas-studio-creation/tools/code-video-retime.mjs --html <镜页.html> --to <秒>
# 改完 CSS 后再查一遍（只查不改）：
node canvas-studio/skills/canvas-studio-creation/tools/code-video-retime.mjs --html <镜页.html> --audit
```

> 路径必须是 `skills/canvas-studio-creation/tools/...`：创作会话的禁读源码守卫会拒收任何含 `canvas-studio/scripts/...` 的命令（真机实测连撞 10 次拒收，才被 agent 绕行）。

工具改完会**自动做两件事**（2026-12-21 真机验收后加的）：

1. **自动压缩满屏斜纹层**：把超过 0.35s 的 `1920×1080` 斜纹可见窗口压到 0.35s（`--no-clamp` 可关，`--max-stripes` 调上限），并打印 `· 满屏斜纹 lN（lN-vis）：X s → 0.35s`；
2. **时间轴自检**：按 DOM 叠放关系算出「整屏无文字/图形」的时段并打印：
   ```
   ⚠ 时间轴自检：发现 1 处空拍（> 0.3s 整屏无文字/图形），写镜前按拍点表改可见窗口：
      - 3.08–4.08s（0.99s，纯底色无字）：把 l5 的入场百分比从 50.964% 提前到 ≤ 38.544%，或补一层文字
   ```
   按提示改 `-vis` 百分比（或补一层文字）→ `--audit` 复查 → 打印 `✅ 时间轴自检：无空拍` 再进 `web_write_shot_html`。
   斜纹快闪 ≤ 0.35s 视为设计内转场、不算空拍（`--max-gap` 可调纯底色阈值，默认 0.30s）。

改完照常走 `web_write_shot_html` 预检（`tests/code-video-translate.test.mjs` 对「c02 改 8s」做了全规则预检断言，error/warning 均为 0）。
改完仍要三帧预览：时长变了，末段动作的落点也跟着变。

### 空拍（改时长后必查）

模板时长是 Admuse 原页的 2.3–4.5s，**retime 是等比缩放，原有空档跟着拉长**。真机把 c02/c06/c08/c07 改到 6.5–8.6s 后，成片里出现约 2.5s（~8%）的纯底色帧——**工具自检已能报出来**，下面是各模板的根因与改法（按拍点表改可见窗口，改完 `--audit` 复查到 ✅）：

| 模板 | 空档 / 风险点（原时长） | 改长后要做什么 |
|---|---|---|
| c02 | 原片有 `bg.mp4` 视频层（翻译时按许可丢弃），中段 40.5%–66.2% 靠视频填；末段 `l8s0`（巨字）78%→末、`l9s0` 84%→末，中间夹着描边字退场空档；巨字与三态字自带叠压 | 中段把 `l3` 白字从 66.226% 提前（或补一层），末段层按拍点表提前、最后 ~0.5s 至少留一层文字；叠压要调位置或提前藏掉被压的字 |
| c06 | 首帧 0–7.5% 纯红底（只有底，无字）；末段 l6 出现后即被藏 | 首段补一层标题/副标（或把首层提前），末段别让文字早于镜尾 0.3s 消失 |
| c07 | 末段红底收尾前有纯藏青空档；`l8` 巨字 `left:0` + `translate(-50%,-50%)`，放大字号后会被左边界裁掉半个字 | 末段提前上文字；巨字改 `left:50%` 或缩小字号，三帧之外加看 80%–95% 时刻 |
| c08 | 首段 13.245% 才进字（前 0.31s 空）；末态 89.37% 就退场、之后只剩斜纹到 100% | `l3s0` 提前到 0%；末态 `l3s3` 延到 100%（或补一层）再让斜纹收尾 |

自检口径：除三帧外，对成片每 0.2s 抽一帧看是否有**整屏纯底色且无任何文字/图形**（> 0.3s 即改），以及末段是否有被画幅裁切的半个字。

### 满屏斜纹层（另一个等比放大副作用）

模板里有几层 `1920×1080` 的 `repeating-linear-gradient` 斜纹（`lN` 无文字、DOM 排在文字层之后＝**盖在字上面**）。原片里它们是「一闪而过」的转场，窗口只占 8%–14%；retime 拉到 6.5–8.6s 后变成 0.7–1.1s 的整屏花屏，字被完全盖掉，观感像卡住（真机成片 25.5s 那帧就是 c07 `l4`）：

| 模板 / 层 | 原窗口（占原片时长） | 改到 6.5–8.6s 后 | 处理 |
|---|---|---|---|
| c07 `l4` | 38.5%–52.2%（2.335s → **0.32s**） | 3.08–4.18s（**1.10s**，中间 0.93s 无字） | 工具自动压到 0.35s（→ 38.544%–42.919%）；剩余空档按自检提示把 `l5` 提前 |
| c08 `l5` | 89.37%–100%（2.333s → **0.25s**） | 末段 **0.91s**，盖住末态描边字 | 工具自动压到 0.35s；末态 `l3s3` 延到 100% |
| c08 `l4`（横带，非满屏） | 25.2%–35.5%（0.24s） | 0.95s | 不自动压（非满屏），嫌长可压到 25%–28% |
| c02 `l7` | 55.2%–65.2%（4.542s → 0.46s） | 0.65s（其中 0.44s 无字） | 工具自动压到 0.35s |
| c06 `l4` | 18.6%–33.4%（2.708s → 0.40s） | 1.04s（有巨字压着） | 工具自动压到 0.35s |

原则：**满屏斜纹层可见窗口 ≤ 0.35s**（工具默认保证），且斜纹退场后要么立刻有文字、要么补一层；想让斜纹当底纹就把该层挪到文字层之前（静态层按 DOM 顺序叠，`z-index` 不参与）。

## 选型表

> **同源保证**：本表逐格来自 `catalog.json`（人工选型元数据 SSOT），`manifest.json` 的
> `position / strength / family / slots / scene / useCase / keywords / motifs` 由翻译器合并它生成——
> `tests/code-video-templates.test.mjs` 断言三处一致，改任何一处都要同步另两处。
> 列义：图层 = 源页图层数 · 槽位 = `data-bind` 键 · 关键帧 = `@keyframes` 块数 · 位置 = 适合出现在整片的哪一段 ·
> 强度 = 动效强度 · 家族 = 版式家族（`title` 标题卡 / `motion` 动感段 / `statement` 陈述句 /
> `cta` 口号 CTA / `outro` 收尾徽标 / `static` 静态底版）· 完整镜 = 能否当一整镜用。

| # | 文件 | 源页面 | 画幅 / 时长 | 图层 / 槽位 / 关键帧 | 画面与动效 | 适合场景 | 适合位置 | 动效强度 | 家族 | 完整镜 |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | `admuse-1502-6d70-c01.html` | `C01` | 1920×1080 / 0.042s | 2 / l2 / 0 | 藏青底 + 巨型红字「开场片头」（原片为 1 帧起手帧） | 首帧定格、标题底版 | 通用 | 弱 | static | 否 |
| 2 | `admuse-1502-6d70-c02.html` | `C02` | 1920×1080 / 4.542s | 9 / l2、l3、l5、l8、l9 / 18 | 底色蓝→红切换；巨字横穿 → 描边/实心/斜纹三态字「开场」→ 条纹扫场 → 白字「标题」→ 巨字「标题」横穿 | 片头、章节标题（完整镜） | 钩子 / 收尾 | 强 | title | 是 |
| 3 | `admuse-1502-6d70-c03.html` | `C03` | 1920×1080 / 0.167s | 3 / l2、l3 / 0 | 红底 + 白字「标题」+ 右侧描边巨字「标题」（原片为 4 帧定格） | 静态标题版式参考 | 通用 | 弱 | static | 否 |
| 4 | `admuse-1502-6d70-c05.html` | `C05` | 1920×1080 / 0.125s | 4 / l3 / 0 | 红底 + 左侧藏青色块 + 巨型红字「哇」+ 右侧细条 | 强对比文字版式参考 | 通用 | 弱 | static | 否 |
| 5 | `admuse-1502-6d70-c06.html` | `C06` | 1920×1080 / 2.708s | 6 / l2、l5_1、l5_2、l5_3 / 15 | 红底 → 巨字「动」横穿 + 斜纹 → 左侧「粗/体/字」逐字出现并描边闪烁 → 底色转蓝 | 动感文字段落（完整镜） | 中段 | 中 | motion | 是 |
| 6 | `admuse-1502-6d70-c07.html` | `C07` | 1920×1080 / 2.335s | 11 / l11、l2、l3、l6、l8、l9 / 15 | 红底→藏青底；巨字「哇」横穿 → 斜纹满屏 → 圆环 + 斜纹字「哇」→ 条纹带 + 红字「哇」横扫 + 白字「文字即画面」→ 红底收尾 | 多拍节奏段落（完整镜） | 中段 / 收尾 | 强 | motion | 是 |
| 7 | `admuse-1502-6d70-c08.html` | `C08` | 1920×1080 / 2.333s | 5 / l3 / 9 | 蓝底；白字「开始创作」由实心→斜纹→实心→描边四态切换，配斜纹带扫入扫出 | 口号/CTA 强调（完整镜） | 收尾 | 中 | cta | 是 |
| 8 | `admuse-1502-6d70-c09.html` | `C09` | 1920×1080 / 2.711s | 5 / l5_1、l5_2 / 7 | 红底；圆形徽标弹入（缩放 + 摇摆 + 上下浮动）内含「放入你的画面 / 1:1」，外圈圆环扩散 + 斜纹扫场 | 结尾徽标 / 角标收束（完整镜） | 收尾 | 中 | outro | 是 |

> 「通用」= 静态底版（c01 / c03 / c05 只有 1–4 帧），**不做完整镜**；位置列写「钩子 / 收尾」表示两种位置都合适。
> 母题（巨字横穿 / 满屏斜纹 / 圆环 / 三态字 / 逐字描边）记在 `catalog.json` 的 `motifs`，
> 整片配额由 `code-video-check.mjs` 自动核（见下）。

## 选型表 · 重写模板（6 个，通用版式）

> **和上面 8 个翻译模板的区别**：上面 8 个是 Admuse 声明式页的**机械翻译**（图层与时间轴来自源资产）；
> 下面 6 个是**按结构重写**的通用模板——只取「这类科普画面该长什么样」的版式思路，
> **HTML / CSS / 样例数据全部本仓自写**，不含任何第三方代码或素材（`manifest.json` 里 `origin: rewritten`）。
>
> **什么时候用**：画面要**图 / 表 / 时间线 / 分屏 / 步骤 / 终端**时——这几类版式翻译模板一个都没有，
> 硬套文字模板就是「不硬套」纪律的破口（`code-video-planning.md` §0.2 第 7 条）。
> 它们的动效强度一律「弱」：讲事实 / 数据的镜不该有片头式大动作（§0.2 第 3 条）。

| # | 文件 | 来源 | 画幅 / 时长 | 图层 / 槽位 / 关键帧 | 画面与动效 | 适合场景 | 适合位置 | 动效强度 | 家族 | 完整镜 |
|---|---|---|---|---|---|---|---|---|---|---|
| 9 | `rewritten-chart-bar.html` | 自写 | 1920×1080 / 6s | 23 / chart.bar1.label、chart.bar1.value、chart.bar2.label、chart.bar2.value、chart.bar3.label、chart.bar3.value、chart.bar4.label、chart.bar4.value、chart.subtitle、chart.title、chart.unit / 4 | 标题 + 四根柱子（数值在上、类目在下）+ 基线与单位注脚；柱高用百分比写死，改占比改每根柱子的 height | 讲数据、占比、对比量级的镜（完整镜） | 中段 | 弱 | chart | 是 |
| 10 | `rewritten-image-caption.html` | 自写 | 1920×1080 / 6s | 13 / figure.body、figure.caption、figure.note、figure.placeholder、figure.point1、figure.point2、figure.source、figure.title / 4 | 左侧纯 CSS 占位框（换成真实素材）+ 图注 + 出处，右侧标题 + 正文 + 两条要点 | 有图有出处、图讲不清要靠文案的镜（完整镜） | 通用 / 中段 | 弱 | figure | 是 |
| 11 | `rewritten-split-compare.html` | 自写 | 1920×1080 / 6s | 16 / compare.left.head、compare.left.line1、compare.left.line2、compare.left.line3、compare.left.tag、compare.note、compare.right.head、compare.right.line1、compare.right.line2、compare.right.line3、compare.right.tag、compare.title / 5 | 左右两栏（标签 + 小标题 + 三条要点），右栏描边用强调色；底部一句结论 | 之前 vs 之后、A 方案 vs B 方案、反面 vs 正面的镜（完整镜） | 中段 | 弱 | compare | 是 |
| 12 | `rewritten-steps.html` | 自写 | 1920×1080 / 7s | 19 / steps.note、steps.step1.detail、steps.step1.num、steps.step1.title、steps.step2.detail、steps.step2.num、steps.step2.title、steps.step3.detail、steps.step3.num、steps.step3.title、steps.subtitle、steps.title / 4 | 三个编号圆点 + 箭头连接，每步一行标题一行说明；底部口播提示 | 讲「怎么做 / 几步走完」的镜（完整镜） | 中段 | 弱 | steps | 是 |
| 13 | `rewritten-terminal.html` | 自写 | 1920×1080 / 8s | 19 / term.cmd1、term.cmd2、term.cmd3、term.cmd4、term.note、term.out1、term.out2、term.out3、term.subtitle、term.title、term.window / 6 | 终端窗口（标题栏三点 + 窗口名）+ 命令与输出逐行出现，末尾光标闪烁 | 敲一条命令、看一段输出的镜（完整镜） | 中段 | 弱 | terminal | 是 |
| 14 | `rewritten-timeline.html` | 自写 | 1920×1080 / 6s | 21 / timeline.node1.text、timeline.node1.time、timeline.node2.text、timeline.node2.time、timeline.node3.text、timeline.node3.time、timeline.node4.text、timeline.node4.time、timeline.note、timeline.subtitle、timeline.title / 4 | 一条横轴 + 四个节点（时间在上、说明在下），轴从左向右生长、节点依次弹出 | 讲先后顺序、阶段推进、编年史的镜（完整镜） | 中段 | 弱 | timeline | 是 |

> **列义补充**：翻译模板的「图层」= 源页图层数；重写模板的「图层」= 页面里带 class 的元素数。
> 重写模板的**素材位**（`rewritten-image-caption` 的左框）是纯 CSS 占位框，不引外部文件；
> 换真图的写法见 `code-video-general.md`「素材接入」。
> 折线图 / 进度条 / 引文对比块没有单独模板，配方在 `code-video-general.md` 里照抄。
>
> **改模板的排版纪律**：多元素横排用 flex / grid 均分，**别手写 `left` 偏移**——偏移算错元素就飞出画幅
> （字被裁掉半个），而静态预检（WN 规则）看不出来，只能出帧量坐标才发现。

> **整片使用纪律（选型表只回答「哪一镜最像」，整片怎么用看这里，细则见 `code-video-planning.md` §0）**：
> 整片 ≤2 种模板（上限 3 种，主模板 ≥50% 镜）· 相邻镜不同模板 · 同一模板最多 2 镜 · 强母题（巨字横穿 / 满屏斜纹 / 圆环 / 三态字）每片各 ≤2 次且不连用 ·
> 按「适合位置」列选（c02 不做中段数据镜、c08 不做中段、c01/c03/c05 不做完整镜）· 色板与字体整片写一次各镜对齐 ·
> 画面要图 / 表 / 时间线 / 剖面时**不要硬套文字模板**，走 `web-native-authoring.md` 骨架自写。

### 选型 CLI（别靠肉眼扫表）

```bash
# 按画面关键词 / 位置 / 强度筛候选，并打印整片配额提醒（只读，不改任何文件）
node canvas-studio/skills/canvas-studio-creation/tools/list-web-templates.mjs --keyword 章节标题 --position hook --strength 强
node canvas-studio/skills/canvas-studio-creation/tools/list-web-templates.mjs --all
```

> 源样例：`admuse-video/samples/canvas/vk-261204-1502-6d70`（「极简文字动画幻灯片」）。
> 9 个声明式页面里 **C04 未纳入**（纯视频底 + 条纹，无文本层，翻译后会触发 WN-07「无 data-bind」告警，且视频层无授权素材），
> 已记在 `manifest.json` 的 `skipped` 里。C01 / C03 / C05 是原片 1–4 帧的定格片段，保留作版式参考，不是完整镜。

## 翻译映射（Admuse 资产 → 我们的格式）

| Admuse（`page.js` 引擎） | 我们（web-native） |
|---|---|
| `window.DEMO = {width,height,fps,duration}` | `body[data-canvas][data-shot-seconds]` |
| `cfg.layers[]`（solid / text / marquee / stripes / rect / ring / badge / stack） | 静态 DOM `.layer.lN` + CSS 规则（**零脚本**） |
| `keys([[t, v], ...])`（默认 inOut 缓动） | `@keyframes`：构建期按源 fps 采样，RDP 折线简化后输出关键帧 |
| `steps([[t, state], ...])` 文字三态（solid / outline / hatch） | 同一文字的状态副本 `.lNsK` + 各自 `visibility` 窗口（`step-end` 离散跳变） |
| 图层 `from` / `to` 可见窗口 | `@keyframes lN-vis` + `animation: ... <duration>s step-end both` |
| `renderAt(t)` 里的逐帧 `style.transform/opacity/backgroundPosition` | `animation: lN-tf / lN-op / lN-bg ... linear both`（整镜时长，可被 `getAnimations()` seek） |
| `cfg.color` 等硬编码颜色 | `:root { --src-N: #hex }`（每个颜色只写一处，换色改一行） |
| `Heavy` / `HeiB` 字体 | `var(--wn-font-display)` / `var(--wn-font-body)`（Noto Sans SC 400/700） |
| 文本内容 | `data-bind="lN"` + `___` 占位 + `data/<name>.json` 同名键（marquee 同一 token 绑 3 处） |
| `video` / `grade` 图层（`bg.mp4` 等） | **丢弃**并记入 `manifest.json` 的 `droppedLayers`（无授权素材 / WN-04、WN-09） |

## 重新生成（可复现）

> ⚠ **维护者操作，创作会话不要跑**：翻译器在插件源码目录（`scripts/`），创作会话的禁读源码守卫会拒收该路径
> （真机 2026-12-21 连撞 10 次）。创作会话只需要 `skills/canvas-studio-creation/tools/` 下的三个 CLI。

```bash
# 需要本仓库同级有 Admuse 副本（或 --admuse 指定路径）；维护者在仓库根目录执行
node canvas-studio/scripts/admuse-code-translate.mjs
# 只翻译某个样例：--sample <samples/canvas 下的目录名>
```

翻译器会：清理上次生成的模板 → 扫描样例目录里所有带 `PAGECFG` 的页面 → 生成 HTML + `data/*.json` + `manifest.json`。
**人工选型元数据不会被覆盖**：翻译器生成 manifest 时会合并 `catalog.json`（位置 / 强度 / 家族 / 选型表文案 / 母题），
所以重新生成后选型表与 `catalog.json` 仍然一致（`tests/code-video-templates.test.mjs` 断言三处同源）。
转换逻辑的纯函数部分在 `scripts/code-video/vk-anim.mjs`（从 Admuse `anim.js` / `page.js` 翻译的 `seg/ease/keys/steps/rand/type`）。

## 已知限制（实查，不粉饰）

1. **只翻译声明式页面**：Admuse 84 个 code 页里只有 9 个是 `PAGECFG` 声明式；其余是手写 `renderAt(t)` 的过程式页面（`film.js` / 自定义 JS，含 `anim.js`），**不做机械翻译**——那不是可证明等价的声明式资产，硬翻只会得到「能过闸但语义丢失」的假页面。过程式页面要么按结构重写，要么走 Remotion 路线。
2. **视频层被丢弃**：C02 / C06 / C08 各有一层 `bg.mp4`（灰度 + multiply 混合），无授权素材，翻译后缺失；需要时用 `web_attach_shot_asset` 接真实本地素材并自行补混合样式。
3. **字体替换**：Admuse 用思源黑体 Heavy/Bold，我们统一 Noto Sans SC；字形宽度略有差异，长文案要复查是否顶到画幅。
4. **缓动是采样近似**：`keys()` 的 inOut 曲线按源 fps 采样 + 折线简化（位置容差 0.05px、缩放 0.0005、透明度 0.002），肉眼看不出差别，但不是逐字节等价；整体改节奏用 `code-video-retime.mjs`，局部改节奏直接改 `@keyframes` 百分比。
5. **颜色不映射到 `--wn-*`**：为保真保留原片色板（`--src-N`），不强行改成主题色；要换主题时批量改 `:root`。
6. **短片段**：C01 / C03 / C05 原片只有 1–4 帧，翻译后是静态镜（WN-06 允许静态镜），别当完整镜用。
7. **空档与叠压是源资产特性**：模板保留了 Admuse 原页的可见窗口，短时长下看不出空档、拉长后暴露（见上文「空拍」）；c02 的巨字与三态字在原页就叠压，换文案后要自行核对。

## 验证

- 全规则预检 + 绑定 + 内容底线 + **选型元数据三处同源**：`node --test tests/code-video-templates.test.mjs`（8 个用例，8/8 error/warning 均为 0）。
- 翻译器 / `vk-anim` 语义 / 改镜长与自检：`node --test tests/code-video-translate.test.mjs`（7 个用例；含「c02 改 8s 后仍过全规则预检」「CLI 在 skills/ 下被创作会话守卫放行」「c07 改 8s 满屏斜纹压到 0.35s + 空拍报告指向 l5 提前到 ≤38.544%」「c08 改 8.6s 末段斜纹压缩 + 两处空拍」）。
- 质检工具（模板配额 / 母题 / 抽帧判定 / 交付卡 / strip）：`node --test tests/code-video-check.test.mjs`（13 个用例）。
- 出帧证据：`node scripts/code-video-snapshots.mjs`（headless Chrome + CDP，`getAnimations()` 逐帧 seek，4 截点拼 2×2 到 `docs/evidence/code-video-templates-2026-12-20/`）。
- 真机成片仍走 `web_preview_open` 三帧预览 → `web_render_shot` / `web_render_timeline` → **交付前跑质检 + 拼条**。

## 许可

Admuse 代码为 Apache-2.0（样例视频/图片/字体单独授权，不在 Apache-2.0 内）。
本目录是**代码层翻译**：只取 `PAGECFG` 的图层结构、时间轴数值与文案（源页面自带的文案为演示占位词，如「标题」「开场片头」），
不搬运任何图片、视频、字体文件或运行时代码；`manifest.json` 逐份标注来源页面。
