# 代码视频（code video）专项：资产盘点 · 短板 · 翻译落地（2026-12-20）

> 对象：Tencent/Admuse 的原生代码视频资产（`native-code` / `page.js` / `anim.js` / `rea-remake-v2` code 路由 / 84 个 code 样例页）
> × VideoBuddy 的 `web-native` 逐镜 HTML 路线
> 参考副本：`/Users/wl/Desktop/job/learn/Admuse`（与本仓库同级，只读）
> 全量评估：同目录 `2026-12-20-admuse-借鉴评估.md`；本文只做 code video 一条线。
>
> **结论先行**：Admuse 的 code video 强在「声明式契约 + 复刻规划 + 成品语料」，我们强在「静态闸 + 绑定注入 + 逐帧可 seek」。
> 正确借法不是照着样例手写仿版，而是**把它的资产翻译成我们的格式**：
> 本轮写了翻译器 `scripts/admuse-code-translate.mjs`（+ 构建期时间轴 `scripts/code-video/vk-anim.mjs`），
> 把 Admuse 声明式页面（`PAGECFG`）机械翻译成 web-native 页面（静态 DOM + CSS `@keyframes` + `data-bind` + `data.json`），
> 9 个声明式页面里 8 个通过全规则预检并出帧（1 个无文案页按规则跳过），另把它的「10 种运动结构 / 两档」「`anim.js` 函数表」
> 翻译成两份 skill 分册（`code-video-planning.md`、`code-video-motion-css.md`），并补了改镜长工具（`code-video-retime.mjs`）。
> **之前手写的 8 个仿版模板已删除**，模板库现在只保留翻译产物。

---

## 1. 口径：我们说的 code video 是哪条线

| 路线 | 运行时 | 现状 | 本文是否覆盖 |
|---|---|---|---|
| `web-native` 逐镜 HTML | 页面纯 CSS 动画 + 路由注入的 seek runtime（`getAnimations()` 暂停 / `currentTime` 定位） | **主力路线**，14 条 WN 预检 + 绑定 + 三帧预览 + 指纹重渲 + 时间轴 | **是（重点）** |
| `code-driven-explainer`（Remotion） | React 组件 + Remotion 帧驱动 | 已有独立 skill 与工具链 | 否（不受本轮影响） |
| Admuse `native-code` | 页面自带 `<script>`，暴露 `window.DEMO` + `window.renderAt(t)`，多 Chrome 分帧 | 参考对象 | 只做**格式翻译**，不搬运行时 |

底层假设不同，这是所有「能不能直接搬」判断的前提：

- **Admuse 把时间交给 JS**：页面自己写 `renderAt(t)`，渲染器逐帧调用它；为了并行安全，要求「纯函数 + 随机按帧重播种 + 首帧一致性自检」，并在渲染前用 `vk preview --sheet` 拼板让作者自查。它**没有**静态规则拦 `Math.random` / `setTimeout`，靠文档纪律与自检兜底。
- **VideoBuddy 把时间交给 CSS**：页面不许写 `<script>`（WN-02 / WN-10），时间轴必须能被 `getAnimations()` 枚举；静态预检先拦不确定源，运行时再用 WN-08 复核 seek 幂等。**确定性更强，但作者手写成本更高**。

所以「翻译」的方向是：**把 Admuse 资产里的结构、时间轴数值、状态机、文案与规划方法，翻译成我们的静态格式**，而不是把它的 JS 运行时搬进来，更不是照着渲染图重画一遍。

---

## 2. Admuse 的 code video 到底有什么（实测）

> 数字均为本地副本实查（`admuse-video/` 下），不是估算。

### 2.1 页面契约与时间轴工具

| 资产 | 体量 | 关键内容 |
|---|---|---|
| `docs/native-code-video.md` | 179 行 | `window.DEMO = {width,height,fps,duration,audio}` + `window.__ready` + `renderAt(t)` 纯函数契约；多 Chrome 交错分帧（上限 6）；**开工前自检：画第 0 帧 → 跳到中间帧 → 回来重画第 0 帧，不一致就停并给修法**；`Math.random` 按帧号重播种；CSS/WAAPI 在每帧 `renderAt` 前已按秒定位并暂停；`DEMO.audio[]` 声明式混音 |
| `examples/native-code/anim.js` | 73 行 | 纯函数时间轴工具：`clamp/lerp/mix`、`seg(t,a,b)`、`ease`（8 条曲线：linear/in/out/inOut/smooth/outBack/outElastic/outBounce）、`keys([...], {smooth})`（数组值 + Catmull-Rom 平滑路径）、`beat(t,beats)`、`level(t,VK_BEATS)`、`type(text,t,start,cps)`、`rand(n)` |
| `examples/native-code/media.js` | 33 行 | `VKMedia.readyVideo / seekVideo`（把生成视频当组件摆进页面） |
| `samples/canvas/vk-261204-1502-6d70/code/page.js` | 305 行 | **声明式页面引擎 `VKPage`**：读 `PAGECFG{width,height,fps,duration,layers[]}`，图层类型 `solid / text / marquee / stripes / rect / ring / badge / stack / grade / video`，`keys()` 默认 inOut、`steps()` 离散状态 |

### 2.2 生产链路：模板 + 注入脚本

| 资产 | 体量 | 作用 |
|---|---|---|
| `skills/music-remix-ad-v2-fast/templates/page.html` | 84 行 | 整页母版，用 `/*__DATA__*/` 等占位符留空 |
| `skills/music-remix-ad-v2-fast/scripts/build.py` | 259 行 | 把歌词/节拍/素材路径注入母版，产出成品 `page.html` |

→ 「母版 + 数据注入」是它把页面生产规模化的关键；我们的 `web_write_shot_html({ html, dataJson })` + `data-bind` 已是更强的注入形态（逐槽位绑定、预检可查），缺的是**母版本身**（本轮翻译补齐）。

### 2.3 复刻规划层：先定页、定组、定档，再写页面

`skills/rea-remake-v2/routes/code.md`（142 行）+ `code-standard.md`（12 行）+ `code-precise.md`（50 行）：

1. **按页（page）组织**：一页一个 HTML、渲一段无音轨 mp4；覆盖范围按完整镜头。
2. **按动效组（motion_groups）组织**：先登记每个组件的 `elements`（`id/what/window`），再按 `component` / `dependency` 归组；组内 `animations` 逐段记录 `members / window / structures / evidence / why`。
3. **按 10 种运动结构定档**（原表照录）：

| structures | 含义 | 档位 |
|---|---|---|
| `static` | 静止阶段 | 标准 |
| `simple_transform` | 整组普通淡入/平移/缩放/旋转，无内部错峰 | 标准 |
| `speech_reveal` | 普通随词显隐/打字/换行/点亮 | 标准 |
| `stagger` | 多元素/字母按各自轨迹、姿态或不同节奏错峰 | **精修** |
| `reassembly` | 元素拆散、重组、成句、再拆散 | **精修** |
| `mask_morph` | 复杂遮罩、形状变形、透视变化或揭示 | **精修** |
| `linked_motion` | 父子层、外框与内容差异运动、视差、相互带动 | **精修** |
| `cut_crossing` | 同一元素在切点两侧连续运动 | **精修** |
| `zoom_ui` | 整屏推拉摇移与界面/内容联动 | **精修** |
| `counter` | 计数器、进度条、数字滚动 | **精修** |

   规则：命中任一精修结构 ⇒ 该组精修；任一组精修 ⇒ 该页精修；标准页由主 agent 自行实现，精修页整页交 `video-breakdown`。**一页一档、一页一个产物**。
4. **时间轴口径**：有底片时 `t=0` 对应首镜开头；跟台词的按 `bg.asr.json` 词时间；跟动作的按底片动作实际时刻；动效关键帧按动作段内的**归一化进度**映射到页面起止事件之间。
5. **预览与对照**：标准档按各组「入场/中间/退场」逐状态 `vk preview --at <局部秒> --dur 0`；精修档用 `pair.py` 出原片与页面的**同帧对照图**，时间误差 ≤ 1 帧。

### 2.4 页面语料库（实测构成）

`samples/canvas/**/code/**`：

| 维度 | 数量 |
|---|---|
| 含 `code/` 的样例目录 | **39 个** |
| HTML 页面 | **84 个**（72 个 `index.html` + 11 个 `page.html` + 1 个 `dbg.html`），共 **14,311 行** |
| JS 文件 | **103 个**（45 个 `anim.js` + 45 个 `media.js` + 8 个 `film.js` + 3 个 `render.js` + 1 个 `page.js` + 1 个 `kit.js`），共 **9,167 行** |
| 声明 `window.DEMO` 的页面 | 76 个 |
| 含 `renderAt` 的文件 | 80 个 |
| **声明式 `PAGECFG` 页面** | **9 个**（全在 `vk-261204-1502-6d70`：C01–C09） |
| 引用 `anim.js` 的页面 | 39 个 |
| 引用 `film.js` 的页面 | 8 个 |

**关键发现（决定能翻译什么）**：84 个页面里只有 **9 个**是 `PAGECFG` 声明式（图层 JSON 描述一切，可证明等价地翻译成 CSS）；其余 75 个是手写 `renderAt(t)` 的过程式页面（`film.js` 或自定义 JS，含 `anim.js`），**不能机械翻译**——它们的时间轴是任意 JS 计算，硬翻只会得到「过闸但语义丢失」的假页面。

### 2.5 能借 / 不能借

| 可借（翻译后落地） | 不借 / 只借思想 |
|---|---|
| `PAGECFG` 声明式页面的图层结构、时间轴数值、状态机、文案 | `window.DEMO` / `renderAt(t)` 运行时（与 WN-02 冲突） |
| `anim.js` 的**函数语义**（seg/ease/keys/steps/rand/type） | 直接 `<script src="anim.js">`（2D 镜禁脚本；3D 镜只认 `window.__wn3d`） |
| 10 种运动结构 + 标准/精修两档的**规划方法** | `pages` / `motion_groups` / `execution.json` 记录格式（我们是分镜制，不引入第二套记录） |
| 「母版 + 数据注入」思路 | Python 执行器与 `vk` 命令链 |
| 归一化进度映射、同帧对照、逐状态预览 | 样例里的图片、视频、字体文件（授权独立，不搬） |

---

## 3. VideoBuddy 现状与短板（实查）

### 3.1 我们已经有的

- **契约与闸**：`web-native-authoring.md`（`data-bind` 前置、七条硬约束、可抄骨架、§2.5 3D 脚本契约、§3.5 机制镜、§7 落盘循环）；`lib/web-native/rules/` 下 **14 条规则**（WN-01…WN-14，其中 WN-08 为运行时 seek 幂等）。
- **注入与工具链**：`applyBindings`、`tokensCss()`（主题 token + `@font-face`）、`inject-runtime`（seek runtime）、`web_write_shot_html` / `web_preview_open` / `web_render_shot` / `web_render_timeline` / `web_attach_shot_asset`。
- **写作辅助**：`layout-recipes.md`、`style-presets.md`、`shot-format.md`、三帧预览 + J5 评审大图 + 逐镜自评（§7.7）。

### 3.2 短板矩阵（按「对质量 / 速度的影响」排序）

| # | 短板 | Admuse 对应物 | 我们此前现状 | 影响 | 本轮处置 |
|---|---|---|---|---|---|
| S1 | **没有可抄的成品页面** | 9 个声明式页 + 75 个过程式页 | 只有 1 个骨架 + 6 份 LLM 样本 | 每镜从零写版式与动效，慢且方差大 | **已翻译 8 个（见 §4）** |
| S2 | **缺「分镜 → 页面」之间的拍点规划层** | `code.md`：页/动效组/10 结构/两档 | storyboard 只有 `acceptance`，写镜前只有 §3.5 机制镜清单 | 动效结构靠灵感，复杂镜易漏拍、错峰乱 | **已翻译成 `code-video-planning.md`** |
| S3 | **缺时间轴 helper 的表达力** | `anim.js`（seg/ease/keys/beat/level/type/rand） | 纯 CSS `@keyframes` + `animation-delay` 手写 | 多拍长镜手写量大 | **已翻译语义进构建期 `vk-anim.mjs` + `code-video-motion-css.md`；页面内不引脚本** |
| S4 | **缺动效时间线对账** | 逐组 `window` + 逐状态 `--at` + `pair.py` 同帧对照 | WN-06 只报总覆盖率；三帧预览是整镜均匀 0/50%/末 | 写稿时不知道每个元素几秒起、几秒停、最晚结束是谁 | 待办（B1） |
| S5 | **模板多样性有限** | 9 个声明式页 + 75 个过程式页 | 本轮翻译只覆盖「极简文字动画」一个样例 | 同批多镜容易撞脸 | 待办（B2/B3） |
| S6 | **缺 code 样例检索** | `samples/index/*.json` 双语标签 | 无 code 样例索引 | 想找「像某某风格」的参考页找不到 | 轻量替代：README 选型表 + `manifest.json` |
| S7 | **渲染前首帧一致性自检** | 画 0 → 跳中 → 回 0 | WN-02 静态禁源 + WN-08 运行时幂等复核 | 偶发「预览对、成片花」 | 低优先（C3） |
| S8 | **复刻路线缺 code 档** | `rea-remake-v2` 的 code 标准/精修路由 | `viral-remake` 单本 skill | 复刻纯代码类参考片没有对应路线 | 待立项（C1） |

---

## 4. 本轮落地：把 Admuse 资产翻译成我们的格式

### 4.1 翻译器与翻译映射

新增 `canvas-studio/scripts/admuse-code-translate.mjs`（CLI + 可导出函数）与 `canvas-studio/scripts/code-video/vk-anim.mjs`（从 `anim.js` / `page.js` 翻译的 `seg / ease / keys / steps / rand / type`，ESM 构建期用）。

| Admuse 资产 | 翻译后的 web-native 格式 |
|---|---|
| `window.DEMO{width,height,fps,duration}` | `body[data-canvas][data-shot-seconds]` |
| `cfg.layers[]`（solid/text/marquee/stripes/rect/ring/badge/stack） | 静态 DOM `.layer.lN` + CSS 规则（**零脚本**） |
| `keys([[t,v],...])`（默认 inOut） | `@keyframes`：构建期按源 fps 采样，RDP 折线简化后输出（位置容差 0.05px / 缩放 0.0005 / 透明度 0.002） |
| `steps([[t,state],...])` 三态（solid/outline/hatch） | 同一文字的多个状态副本 `.lNsK` + 各自 `visibility` 窗口（`step-end` 离散跳变） |
| 图层 `from` / `to` 可见窗口 | `@keyframes lN-vis` + `animation: ... <duration>s step-end both` |
| `renderAt(t)` 的逐帧 `transform/opacity/backgroundPosition/letter-spacing` | `animation: lN-tf / lN-op / lN-bg / lN-ls ... linear both`（整镜时长，可被 `getAnimations()` seek） |
| `colorKeys`（底色渐变） | `@keyframes lN-bg`（RGB 逐通道采样简化；原引擎字符串插值有缺陷，翻译按其**意图**做颜色插值） |
| `cfg.color` 等硬编码色 | `:root { --src-N: #hex }`（单点改色，不强行改成 `--wn-*` 以保真） |
| `Heavy` / `HeiB` 字体 | `var(--wn-font-display)` / `var(--wn-font-body)`（Noto Sans SC 400/700） |
| 文本内容 | `data-bind="lN"` + `___` 占位 + `data/<name>.json` 同名键（marquee 同一 token 绑 3 处） |
| `video` / `grade` 图层（`bg.mp4`） | **丢弃**并记入 `manifest.json` 的 `droppedLayers`（无授权素材 / WN-04、WN-09） |
| 无文本层页面（C04） | 记入 `manifest.json` 的 `skipped`，不产出模板（翻译后会触发 WN-07「无 data-bind」告警） |

翻译器只做「能证明等价」的那一类：**声明式 `PAGECFG` → 静态 CSS**。过程式页面不翻，写进 README 与文档的「已知限制」。

### 4.2 精选并跑通的 8 个翻译模板

落点：`canvas-studio/skills/canvas-studio-creation/references/code-video-templates/`（每个 `.html` 配同名 `data/*.json`，`manifest.json` 记来源）

| # | 文件 | 源页面 | 画幅 / 时长 | 图层 / 槽位 / 动画条数 | 画面与动效 | 丢弃层 |
|---|---|---|---|---|---|---|
| 1 | `admuse-1502-6d70-c01.html` | C01 | 1920×1080 / 0.042s | 2 / 1 / 0（静态） | 藏青底 + 巨型红字「开场片头」（原片 1 帧起手帧） | — |
| 2 | `admuse-1502-6d70-c02.html` | C02 | 1920×1080 / 4.542s | 9 / 5 / 21 | 底色蓝→红；巨字横穿 → 描边/实心/斜纹三态字「开场」→ 条纹扫场 → 白字「标题」→ 巨字「标题」横穿 | video(bg.mp4) |
| 3 | `admuse-1502-6d70-c03.html` | C03 | 1920×1080 / 0.167s | 3 / 2 / 0（静态） | 红底 + 白字「标题」+ 右侧描边巨字「标题」 | — |
| 4 | `admuse-1502-6d70-c05.html` | C05 | 1920×1080 / 0.125s | 4 / 1 / 0（静态） | 红底 + 左侧藏青色块 + 巨型红字「哇」+ 右侧细条 | — |
| 5 | `admuse-1502-6d70-c06.html` | C06 | 1920×1080 / 2.708s | 6 / 4 / 15 | 红底 → 巨字「动」横穿 + 斜纹 → 「粗/体/字」逐字出现并描边闪烁 → 底色转蓝 | video(bg.mp4) |
| 6 | `admuse-1502-6d70-c07.html` | C07 | 1920×1080 / 2.335s | 11 / 6 / 15 | 红底→藏青底；巨字「哇」横穿 → 斜纹满屏 → 圆环 + 斜纹字「哇」→ 条纹带 + 红字「哇」横扫 + 白字「文字即画面」→ 红底收尾 | — |
| 7 | `admuse-1502-6d70-c08.html` | C08 | 1920×1080 / 2.333s | 5 / 1 / 9 | 蓝底；白字「开始创作」实心→斜纹→实心→描边四态切换 + 斜纹带扫入扫出 | video(bg.mp4) |
| 8 | `admuse-1502-6d70-c09.html` | C09 | 1920×1080 / 2.711s | 5 / 2 / 7 | 红底；圆形徽标弹入（缩放 + 摇摆 + 浮动）内含「放入你的画面 / 1:1」，圆环扩散 + 斜纹扫场 | — |

其中 C02 / C06 / C07 / C08 / C09 是**完整镜**（2.3–4.5s）；C01 / C03 / C05 是原片 1–4 帧的定格片段（0.04–0.17s），保留作版式参考。C04 因无文本层记入 `skipped`。

### 4.3 配套改动

| 文件 | 改动 |
|---|---|
| `scripts/admuse-code-translate.mjs` | 新增：翻译器（读 `PAGECFG` → 写 HTML + data JSON + manifest；可重复运行） |
| `scripts/code-video/vk-anim.mjs` | 新增：从 `anim.js` / `page.js` 翻译的构建期纯函数（`seg/ease/keys/steps/rand/type`） |
| `skills/canvas-studio-creation/tools/code-video-retime.mjs` | 新增：改镜长纯函数 `retimeHtml(html, newSeconds)` + CLI（`--html <镜页> --to <秒> [--out]`）；只缩 `animation` 时长/延迟与 `data-shot-seconds`，关键帧百分比不动。**2026-12-21 从 `scripts/` 迁址到此**：创作会话的禁读源码守卫会拒收 `canvas-studio/scripts/...`，真机 agent 连撞 10 次拒收后才用 `skills/.../../../scripts/` 绕行 |
| `skills/.../references/code-video-templates/{8 个 .html, data/*.json, manifest.json, README.md}` | 模板库整体替换为翻译产物（此前手写的 8 个仿版已删除）；README 补「改镜长」用法 |
| `skills/.../references/code-video-planning.md` | 新增：从 `rea-remake-v2/routes/code*.md` 翻译的拍点表 + 10 种运动结构 + 两档（标准档补改镜长工具指针） |
| `skills/.../references/code-video-motion-css.md` | 新增：`anim.js` 函数 → 纯 CSS 写法对照表 |
| `skills/.../references/web-native-authoring.md` | §2.1 改为 8 个翻译模板的选型表 + 抄模板纪律 + 两份配套分册指针 |
| `tests/code-video-templates.test.mjs` | 新增 6 个用例门禁（数量/数据齐全、manifest 来源、翻译出处头注释、全规则预检 0 error/0 warning、绑定双向对齐、内容底线、`data-loop` 一致性） |
| `tests/code-video-translate.test.mjs` | 新增 6 个用例：`vk-anim` 语义对照（`seg/ease/keys/steps/rand/type`）、合成 `PAGECFG` 覆盖全部图层类型过全规则预检、无文本层页面产不出槽位、`retimeHtml` 改镜长后仍过全规则预检、被 `from/to` 裁空的图层不留孤立 data 键（不依赖本地 Admuse 副本）、**改镜长 CLI 位于 `skills/` 下：`judgeSourceProbe` 放行 / 旧 `scripts/` 路径被拒 + 真跑 CLI** |
| `tests/skill-tool-refs.test.mjs` | 豁免表新增 `code-video-planning-identifiers` 组：拍点分册里的 Admuse 运动结构名（`simple_transform` 等）、记录字段名 `motion_groups`、槽位键示例 `l3_1`/`l3_3` 不是本仓工具（CV-317 幽灵引用门禁的放行通道，写明理由） |
| `scripts/code-video-snapshots.mjs` | 出帧脚本适配静态镜（无动画声明时照常出帧），输出到 `docs/evidence/code-video-templates-2026-12-20/` |

### 4.4 验证结果（实跑）

1. **全规则预检**：8/8 通过，每份 `ok=true`、`errors=0`、`warnings=0`、`results=14`（WN-08 为 runtime 规则，静态阶段 `skipped`）。
2. **门禁测试**：`node --test tests/code-video-templates.test.mjs tests/code-video-translate.test.mjs` → **12/12 通过**（模板 6 + 翻译器/改镜长/空窗口/守卫放行 6；含 manifest 来源校验、C04 记入 skipped、文件头翻译出处、合成配置全图层过闸、c02 改 8s 后仍过闸、CLI 在 `skills/` 下被创作会话守卫放行）。
   配套分册与技能门禁（`web-native-authoring` / `skill-doc-anchors` / `skill-progressive-disclosure` / `skill-catalog`）同跑 **46/46 通过**。
3. **出帧证据**：`node scripts/code-video-snapshots.mjs` → 8 张 2×2 拼版（4 截点 12% / 40% / 68% / 95%），`getAnimations()` 条数：C02 21、C06 15、C07 15、C08 9、C09 7、C01/C03/C05 0（静态镜）；逐张阅图确认：底色切换、巨字横穿、三态字（描边/实心/斜纹）、条纹扫场、圆环、徽标均按源时间轴出现，无空白帧、无错位。
4. **全量 smoke 门禁**：`node canvas-studio/scripts/run-smoke.mjs` → **5453 个用例、0 失败、1 skipped，门禁 ✅（名单外新增 0 条）**。
   首轮全量跑出 1 条名单外红（CV-317 幽灵工具引用：拍点分册里的 Admuse 运动结构名 `simple_transform` 等被当成工具名），已按门禁纪律在 `tests/skill-tool-refs.test.mjs` 豁免表登记 `code-video-planning-identifiers` 组并写明理由，复跑转绿。
5. **未覆盖项**：模板只保证「过闸 + 能出画面」；真机成片仍走 `web_preview_open` 三帧预览 → `web_render_shot` / `web_render_timeline`（Electron 渲染链路未在本轮改动），真机验收步骤见 §8。

### 4.5 翻译的已知限制（写进 README，不粉饰）

1. **只翻声明式页面**：84 个 code 页里只有 9 个是 `PAGECFG`；其余 75 个是手写 `renderAt(t)` 的过程式页（`film.js` / 自定义 JS），不做机械翻译。
2. **视频层被丢弃**：C02 / C06 / C08 的 `bg.mp4`（灰度 + multiply）无授权素材，翻译后缺失；需要时用 `web_attach_shot_asset` 接真实本地素材。
3. **字体替换**：思源黑体 Heavy/Bold → Noto Sans SC 400/700，字形宽度略有差异。
4. **缓动是采样近似**：按源 fps 采样 + 折线简化，肉眼一致但非逐字节等价。
5. **颜色保留原片色板**（`--src-N`），不强行映射到 `--wn-*`。
6. **短片段**：C01 / C03 / C05 是 1–4 帧定格，翻译后是静态镜。

### 4.6 改镜长工具（补「模板时长 → 真实镜长」的缺口）

翻译模板时长来自 Admuse 原页（2.3–4.5s），而真实镜长由故事板 / `tts_narration` 实测回写决定（常见 5–8s）。
只改 `data-shot-seconds` 不改 CSS，WN-06 会判「动画过早结束」；手工改 CSS 容易算错，所以提供确定性工具：

- 纯函数与 CLI 同在一个自包含文件 `skills/canvas-studio-creation/tools/code-video-retime.mjs`（导出 `retimeHtml(html, newSeconds)`；直接 `node … --html <镜页> --to <秒> [--out]` 即走 CLI）：把 `data-shot-seconds` 与 `animation:` 简写里的时长/延迟按同一比例缩放；
- **为什么在 `skills/` 而不是 `scripts/`**：创作会话（`agentPreset='canvas'`）的 `source-read-policy` 守卫拒收 `bash/read/grep` 里任何命中 `canvas-studio/(src|lib|scripts|tests|docs)` 的调用；工具放在 `skills/` 下既被守卫放行，也被 `package.json` 的 `files: skills/**` 随插件分发（`scripts/` 不分发）；
- **关键帧百分比保持不动**——百分比是相对 `animation-duration` 的，时长拉伸后时间轴整体等比拉长；第一版实现把百分比也乘了比例（双重缩放，时间被平方），被新增单测当场抓出并修正；
- 单测断言：c02 改 8s 后 `data-shot-seconds`/`animation` 同步、`@keyframes` 原样、槽位与非时间内容不变、仍过全规则预检（error/warning=0、WN-06 通过）、同目标幂等、非法参数报错。
- **等比缩放的副作用（真机暴露，已写进 README「空拍」）**：模板原有时长 2.3–4.5s，可见窗口里的空档按比例放大到 6.5–8.6s 后变成可见的纯底色空拍（真机成片约 2.5s / 8%）；`retime` 只负责时间轴，写镜时必须按拍点表逐层核可见窗口并改 `lN-vis` 百分比。
- **自检与自动压缩（2026-12-21 真机验收后加）**：CLI 改完时长后 ① 把 >0.35s 的满屏斜纹层（`1920×1080` 的 `repeating-linear-gradient`，DOM 在文字层之后＝盖字）自动压到 0.35s（`--no-clamp` 关）；② `auditTimeline` 按 DOM 叠放算出「整屏无文字/图形」时段（纯底色 / 被满屏斜纹盖住），打印时刻、占比与「把 lN 的入场百分比从 X% 提前到 ≤Y%，或补一层文字」；③ `--audit` 只查不改，用于改完复查到 `✅ 无空拍`。斜纹快闪 ≤0.35s 视为设计内转场、不算空拍；纯底色阈值默认 0.30s（`--max-gap`）。

---

## 5. 借鉴方案分档（补短板路线）

### A 档 · 已完成（本轮）

| 项 | 内容 | 状态 |
|---|---|---|
| A1 | 翻译器 + 构建期 `vk-anim.mjs` | **已完成** |
| A2 | 8 个翻译模板 + data JSON + manifest + README | **已完成** |
| A3 | 两份规划/动效分册（`code-video-planning.md`、`code-video-motion-css.md`） | **已完成** |
| A4 | `web-native-authoring.md` §2.1 选型表 + 门禁测试 + 出帧脚本 | **已完成** |
| A5 | 改镜长工具（`retime.mjs` + CLI + 单测），模板时长 → 真实镜长 | **已完成** |

### A' 档 · 立刻可续（纯数据 / 文档，0.5–1 天）

- **A6 翻译更多声明式资产**：目前只有 `1502-6d70` 一个样例是 `PAGECFG`。可检查其它样例的 `page.html` 是否藏有可声明化的配置（本轮实查 11 个 `page.html` 均为手写 SVG/JS，不可直译）；若上游新增声明式页，直接 `--sample <id>` 再跑一次翻译器即可。
- **A7 过程式页面的「结构重写」清单**：从 75 个过程式页里挑 4–6 个高频版式（数据图表、分屏对比、步骤流程、终端演示），**明确标注为「按结构重写」而非翻译**，补进模板库；README 区分「翻译模板」与「重写模板」。

### B 档 · 低成本（1–3 天，先 spike 再定）

#### B1 拍点表进故事板 + 动效时间线回执（补 S4）
- 把 `code-video-planning.md` 的拍点表做成 `shot-format.md` 的可选字段（或写镜前的 `write_note` 模板）；`web_write_shot_html` 回执增「动效时间线」摘要：从 CSS 抽每个 `animation` 的 `delay + duration`，列出逐元素起止与最晚结束者（复用 `rules/timing.js` 现有解析），只读不阻断。

#### B2 构建期 `motion` 参数（补 S3）
- 给 `web_write_shot_html` 增可选 `motion`（受限 JSON：`{ target, from, to, at:[a,b], ease }`），工具写入时展开成静态 CSS `@keyframes`（复用 `vk-anim.mjs` 的采样/简化逻辑），页面产物仍是零脚本纯 CSS。先拿 C06 / C07 的逐字错峰做对照实验，收益不明显就放弃。

#### B3 模板变体与反撞脸（补 S5）
- 同批多镜不重复用同一模板；模板 × `tokensCss` 主题覆盖天然出不同配色；给模板加 1–2 个 CSS 变体（镜像 / 换色板 / 换方向），不改结构。

### C 档 · 立项（2–4 周，先单点试点）

#### C1 复刻路线增 `code` 档（补 S8，与全量评估 C1 合并）
- 按 `rea-remake-v2` 的 code 路由：`viral-remake` 拆 `routes/registry.json` + `references/routes/code.md`，10 种运动结构分标准/精修两档；**先做一条端到端试点**（参考片 → 拍点表 + 选型 → 逐镜页 → 三帧预览 → 成片对照）。

#### C2 声明式页面引擎（借 `page.js` / `film.js` 思想）
- 用 JSON 描述「图层 + 时间轴」生成 web-native HTML（本质是把本轮翻译器的反向流程产品化）；边界：模板库是母版，声明式层是内容/时间数据，产物仍落回 `index.html` + `data.json` 走 WN 规则；先做一个母版的 schema 试点。

#### C3 渲染开工前首帧一致性自检（补 S7，低优先）
- 渲染 0 帧 → 跳中帧 → 回 0 帧，像素不一致即停并给原因（与 Admuse 同法）；复用 WN-08 运行时逻辑，默认关闭或仅告警。

---

## 6. 怎么度量「质量与速度真的提升了」

| 维度 | 指标 | 现状基线（可采集） | 目标方向 |
|---|---|---|---|
| 速度 | 首稿一次过闸率（`web_write_shot_html` 回执 `error=0`） | 回执已有逐条结果与改稿次数 | 抄模板的镜 ≥ 骨架手写镜 |
| 速度 | 单镜改稿次数 | 回执记「第几次改稿」 | 下降 |
| 速度 | 模板复用率 / 单镜手写行数 | 模板 1.3–9.7 KB；此前无复用统计 | 复用率上升、手写量下降 |
| 质量 | 预检 warning 数（WN-11/12/13/14） | 8/8 模板为 0 | 成片各镜为 0 |
| 质量 | 三帧自评 ❌ 率（§7.7） | 人工记录 | 下降 |
| 质量 | 同批模板重复率 | 无 | 0（B3 纪律） |
| 质量 | 末段动作覆盖（WN-06 最晚结束 / 镜时长） | 预检回执给覆盖率 | ≥ 100% 且不是靠 `infinite` 糊 |

---

## 7. 风险、边界与合规

1. **翻译 ≠ 100% 等价**：缓动采样、字体替换、视频层丢弃都已写进 README 与 `manifest.json`；需要逐像素一致时以 Admuse 原页为准，不假装等价。
2. **不翻过程式页面**：硬翻任意 JS 会产出「过闸但语义丢失」的假页面，明确不做；这类页面走「结构重写」或 Remotion 路线。
3. **不引入第二事实源**：模板放 `references/code-video-templates/`，来源记 `manifest.json`，门禁放 `tests/`，不复制 `tokens.css`（测试用 `tokensCss()` 现生成）；不新增与 WN 规则并行的检查器。
4. **许可**：Admuse 代码 Apache-2.0；样例视频/图片/字体单独授权（见其 `ASSETS.md`）。翻译产物只含 `PAGECFG` 的图层结构、时间轴数值与源页面自带的演示占位文案（如「标题」「开场片头」），不含图片、视频、字体文件或运行时代码；`manifest.json` 逐份标注来源。
5. **未验证边界**：本轮只做静态全规则预检 + headless 出帧；**未跑 Electron 真机渲染与成片**。

---

## 8. 真机验收（Electron 桌面端，逐镜跑通）

> 本轮只做了静态预检 + headless 出帧；真机验收由你在桌面端按下面步骤跑一遍。目标是确认「模板 → 镜页 → 三帧预览 → 高清渲镜 → 拼片成片」整条链路无偏差。

**准备**：挑一个完整镜模板（推荐 C02，4.542s、5 槽位、21 动画；或 C09 徽标收束）。把模板与配套数据复制到你的镜目录（或在 `web_write_shot_html` 里直接传内容）：

```bash
cp canvas-studio/skills/canvas-studio-creation/references/code-video-templates/admuse-1502-6d70-c02.html <镜页>.html
cp canvas-studio/skills/canvas-studio-creation/references/code-video-templates/data/admuse-1502-6d70-c02.json <dataJson>.json
# 镜长不是 4.542s 时先改时长（再传 web_write_shot_html）：
node canvas-studio/skills/canvas-studio-creation/tools/code-video-retime.mjs --html <镜页>.html --to <故事板/tts 回写的秒数>
```

**步骤与通过判据**：

1. **写镜**：`web_write_shot_html({ shotId, html: <模板或改时长后的镜页>, dataJson: <配套 JSON> })`。
   通过：回执预检 **error=0、warning=0**（WN-01…WN-14 全绿，WN-08 静态 skipped），无 WN-07（缺键 / 占位 / 类型）报错；页面里不出现 `___` 占位残留（C02 有 5 个数据键、12 处 `data-bind`，marquee 同键绑 3 处）。
2. **三帧预览**：`web_preview_open({ shotId, atFrame: 0 })` → 中段（`Math.floor(镜长×fps×0.5)`，C02@30fps 镜长 4.542s 取 `68`）→ 末段（`frames-2`，C02 取 `134`）。
   通过：首帧可见要素都在画幅内、无占位 `___` 残留；中段能看到三态字/条纹扫场/圆环等主拍；末段画面没有提前清空（动作撑到片尾）；与 `docs/evidence/code-video-templates-2026-12-20/admuse-1502-6d70-c02.jpg` 的 4 格拼版对得上（底色蓝→红、巨字横穿、三态字「开场」、白字「标题」）。
   **改过时长再加查**：成片每 0.2s 抽帧，不得有 > 0.3s 的整屏纯底色无字（见模板 README「空拍」）；末段不得出现被画幅裁切的半个字（c07 的 `l8` 巨字 `left:0` 在放大字号后会左裁）。
3. **高清渲镜**：`web_render_shot({ shotId, quality: "high" })`。
   通过：回执成功；用 `read_image` 读 J5 评审大图 `build/web-native/<shotId>-snapshot-large.jpg`，逐项对照故事板 `acceptance` 写「✅ 证据：哪一格看到什么」；末段还在动、无残影、无错位。
4. **拼片混音**：`web_render_timeline({ shotIds: [...], quality: "high", narrations: [...] })`（旁白按 `tts_narration` 多段传入，BGM 走 `bgmPath`）。
   通过：交付卡生成、响度 −16 LUFS / 真峰达标；`media_probe deliver/final.mp4` 时长 ≈ 各镜之和（含改时长后的镜长），无音画错位。
5. **改时长回归**（可选）：对同一镜跑一次 `code-video-retime.mjs --to <新秒数>` 再 `web_write_shot_html` 覆盖写 → 重走第 2–3 步。
   通过：预检仍 0 error/0 warning（WN-06 随新时长通过）；三帧里各拍时间点按比例后移，末段仍撑到片尾。

**不通过时先查**：① 镜页里 `href="tokens.css"` 与 `fonts/` 是否由 `web_write_shot_html` 正常落盘（模板不自带 tokens/字体）；② 是否漏传 `dataJson` 或键名被改（WN-07）；③ 是否把 `data-shot-seconds` 改了却没改 `animation` 时长（用 `retime` 重来）。

---

## 9. 附录：文件清单与复现命令

```text
canvas-studio/
├── scripts/
│   ├── admuse-code-translate.mjs              # 翻译器：PAGECFG → web-native HTML + data + manifest
│   ├── code-video/vk-anim.mjs                 # 从 anim.js / page.js 翻译的构建期时间轴纯函数
│   └── code-video-snapshots.mjs               # headless Chrome + CDP 出帧（4 截点 → 2×2 拼版）
├── skills/canvas-studio-creation/
│   ├── tools/code-video-retime.mjs            # 改镜长纯函数 + CLI（在 skills/ 下，创作会话守卫放行）
│   └── references/
│       ├── web-native-authoring.md            # §2.1 选型表（8 个翻译模板）+ 两份配套分册指针
│       ├── code-video-planning.md             # 拍点表 + 10 种运动结构 + 标准/精修两档（译自 code*.md）
│       ├── code-video-motion-css.md           # anim.js 函数 → 纯 CSS 写法对照
│       └── code-video-templates/
│           ├── README.md                      # 翻译映射 / 选型表 / 改镜长 / 空拍 / 已知限制 / 复现 / 许可
│           ├── manifest.json                  # 8 个模板的来源、丢弃层、槽位；skipped 记 C04
│           ├── admuse-1502-6d70-c01.html      # 1920×1080 0.042s 静态（1 帧起手帧）
│           ├── admuse-1502-6d70-c02.html      # 1920×1080 4.542s 21 动画
│           ├── admuse-1502-6d70-c03.html      # 1920×1080 0.167s 静态
│           ├── admuse-1502-6d70-c05.html      # 1920×1080 0.125s 静态
│           ├── admuse-1502-6d70-c06.html      # 1920×1080 2.708s 15 动画
│           ├── admuse-1502-6d70-c07.html      # 1920×1080 2.335s 15 动画
│           ├── admuse-1502-6d70-c08.html      # 1920×1080 2.333s 9 动画
│           ├── admuse-1502-6d70-c09.html      # 1920×1080 2.711s 7 动画
│           └── data/admuse-1502-6d70-c0*.json # 8 份样例数据（与 data-bind 键双向对齐）
├── tests/
│   ├── code-video-templates.test.mjs          # 6 个用例：翻译模板门禁
│   └── code-video-translate.test.mjs          # 6 个用例：翻译器 + vk-anim 语义 + 改镜长 + 空窗口 + 守卫放行
└── docs/
    ├── 2026-12-20-code-video专项-借鉴与落地.md   # 本文
    └── evidence/code-video-templates-2026-12-20/ # 8 张拼版 + 32 张单帧
```

复现：

```bash
# 1) 重新翻译（需同级 Admuse 副本；可 --sample 指定样例、--out 指定输出）
node canvas-studio/scripts/admuse-code-translate.mjs

# 2) 模板门禁 + 翻译器/改镜长单测
node --test canvas-studio/tests/code-video-templates.test.mjs \
  canvas-studio/tests/code-video-translate.test.mjs

# 2b) 把镜页改到目标镜长（示例：c02 改 6.5s）
node canvas-studio/skills/canvas-studio-creation/tools/code-video-retime.mjs \
  --html <镜页.html> --to 6.5

# 3) 分册 / 文档指针回归
node --test canvas-studio/tests/web-native-authoring.test.mjs \
  canvas-studio/tests/skill-doc-anchors.test.mjs \
  canvas-studio/tests/skill-progressive-disclosure.test.mjs \
  canvas-studio/tests/skill-catalog.test.mjs

# 4) 出帧证据（需本机 Chrome）
node canvas-studio/scripts/code-video-snapshots.mjs

# 5) 完整包门禁（按 canvas-studio/AGENTS.md 铁律）
corepack yarn typecheck && corepack yarn build && corepack yarn verify:loader && corepack yarn test:smoke
```

> 本文记录的是「盘点 + 借鉴方案 + 本轮翻译落地并验证的产物」；A6/A7、B1–B3、C1–C3 为路线建议，尚未实施。

---

## 10. 真机验收记录（2026-12-21，4 镜 30s 代码讲解片）

会话：`~/.videobuddy/sessions/.../session-e5fcbfd0-…`（`agentPreset=canvas`）；产物：`~/.videobuddy/canvas-studio/projects/用 web-native 路线帮我做一条/`。

**生效项**：agent 选型 c02/c06/c08/c07 对应 4 镜；拍点表（含运动结构、精修档判断）写入 `write_note`；`tts_narration` 8 句逐句带 shotRef 并自动回写镜长（6.53 / 7.03 / 8.60 / 8.00s）；4 镜 `data-shot-seconds` 与故事板一致；8 次 `web_write_shot_html` **全部预检全过（0 error / 0 warning）**；三帧预览 → `web_render_shot(high)` ×4 → J5 大图 → `web_render_timeline`（仅 S2-Sh1 重渲）；`deliver/card.json` `verdict.deliverable=true, blockers=[]`、时长 30.1s vs 30、−16.1 LUFS / 真峰 −1.8 dBTP。

**暴露的问题**：

1. **改镜长 CLI 对创作会话不可达（已修）**：agent 按文档跑 `node canvas-studio/scripts/code-video-retime.mjs` 被 `source-read-policy` 守卫连续拒收 10 次（step 25–39），最后靠 `skills/canvas-studio-creation/../../scripts/…` 绕行。已把工具迁到 `skills/canvas-studio-creation/tools/code-video-retime.mjs`、替换全部文档路径，并在 `tests/code-video-translate.test.mjs` 加守卫断言（skills 路径放行 / 旧 scripts 路径被拒 / CLI 真跑）。
2. **纯底色空拍约 2.5s（~8%）（已写进 README「空拍」）**：3.0–3.4s（S1-Sh1 末段）、5.0s、6.6–6.9s（S1-Sh2 首帧）、13.2s、23.6–23.8s、28.5s（S2-Sh2 末段）；根因是模板 2.3–4.5s 的空档被等比放大。agent 重写了 S1-Sh1、S2-Sh1 的可见窗口部分缓解，S1-Sh1 末段仍空。
3. **末段半个被裁切的巨字（已写进 README）**：S2-Sh2 约 28.6s 起 c07 的 `l8` 巨字（`left:0` + `translate(-50%,-50%)`，字号放大到 820px）在 82%–90% 可见，呈现为左边界裁掉的半个「镜」；J5 四格未截到该时刻，三帧预览漏过。
4. **c02 自带叠压**：巨字「拍脑袋？」压住三态字「返工」与「旁白先行」，agent 在回复里自认。
5. **交付卡未决项未填**：`pending.deliveredWithGaps=true` 但 `openIssues` 仍为「（未填）」，agent 只在口头回复里说了。
6. **旁白手拼**：每镜两句旁白由 agent 用 ffmpeg `amix` 手拼（`narrations` 每镜一条路径的流程限制，非本轮范围）。

**下一轮真机复验要看**：`code-video-retime` 一次跑通（无拒收）、成片无 > 0.3s 纯底色帧、末段无被裁切的半个字、`card.json` 未决项有内容。

### 10.1 追加：满屏斜纹层与自动自检（2026-12-21）

验收后再看真机成片，25.5s 等帧出现整屏红/藏青斜纹无字。核对模板后确认：斜纹拍本身是 Admuse C07/C08 的设计（c07 `l4` 38.544%–52.206%、c08 `l5` 89.37%–100%），原片只占 0.32s / 0.25s，是快闪转场；retime 等比拉到 8s / 8.6s 后变成 1.10s / 0.91s，且斜纹层 DOM 排在文字层之后把字整个盖住。全片「整屏纯斜纹无字」约 2.0s（3.61–4.05 / 20.78–21.47 / 25.24–26.34），与纯底色 ~2.5s 合计约 15% 无信息。

已做修复（代码，而非改那支成片）：

- `code-video-retime.mjs`：`clampStripes` 自动把 >0.35s 的满屏斜纹压到 0.35s（默认开，`--no-clamp` 关）；`auditTimeline` 按 DOM 叠放算空拍（纯底色 / 被满屏斜纹盖住），CLI 打印时刻 + 「把 lN 从 X% 提前到 ≤Y%」；`--audit` 只查不改。
- 实测输出：c02@6.53 压 `l7` 0.65→0.35s、报 1 处空拍（指向 `l3` 66.226%→≤40.467%）；c06@7.03 压 `l4` 1.04→0.35s、✅ 无空拍；c08@8.6 压 `l5` 0.91→0.35s、报 2 处（首段 `l3s0` 13.245%→0%、末段无后续层）；c07@8 压 `l4` 1.09→0.35s、报 1 处（`l5` 50.964%→≤38.544%）。原始模板（2.3–4.5s）自检：c06/c07 无空拍，c02 有 1 处（原片 `bg.mp4` 视频层被许可丢弃后无人填），c08 有 1 处（首帧 0.31s）。
- 门禁：`tests/code-video-translate.test.mjs` 增第 7 个用例（原时长无空拍 / c07 压缩与空拍指向 / c08 两处空拍 / CLI 默认压缩、`--no-clamp`、`--audit`）→ 7/7；README、`code-video-planning.md` §3、`web-native-authoring.md` §2.1 同步写「`--audit` 复查到 ✅ 再写镜」。

### 10.2 追加：自动质检工具 + 整片拼条（2026-12-21，P1.1 / P1.3）

新增 `skills/canvas-studio-creation/tools/code-video-check.mjs`（只读质检，落在 `skills/` 下避开创作会话禁读守卫），
把 §10 暴露的四类问题变成可复跑的硬检查：

| 检查项 | 判据来源 | 2026-12-21 真机项目实测 |
|---|---|---|
| 模板种类 / 相邻 / 次数 | 关键帧名相似度识别「这镜抄了哪个模板」 | 4 镜 4 模板（c02/c06/c08/c07）→ FAIL |
| 强母题计数与连用 | CSS 结构反推巨字横穿 / 满屏斜纹 / 圆环 / 三态字 / 逐字描边 | 巨字横穿 3 镜、满屏斜纹 4 镜 → FAIL |
| 位置匹配 | 模板 `position` vs 镜在整片的位置 | S2-Sh1 用口号模板 c08 做中段镜 → WARN |
| 各镜色板一致 | 各镜 `:root { --src-N }` 颜色集合比对 | 一致（#0e1b3a #e23b2e #f4efe6）→ 通过 |
| 逐镜空拍 / 满屏斜纹 | 复用 `code-video-retime.mjs` 的 `auditTimeline` | 4 镜各 1 处空拍 + 4 处满屏斜纹 >0.35s → FAIL |
| 成片无字帧 | 每 0.2s 抽帧 → 纯色 / 满屏斜纹 / 有内容三分类 | 6 段无字帧（2.8–4.2 / 6.6–7 / 20.8–21.4 / 23–24 / 25.2–26.2 / 29.4–30.2s） |
| J5 大图 / 交付卡 / 响度 | 文件存在性 + `deliver/card.json` 字段 | J5 全在；`openIssues` 仍「（未填）」而 `deliveredWithGaps=true` → FAIL |

合计 **FAIL 22 · WARN 2**（退出码 1）。与 §10.1 的人工记录逐条对上：纯斜纹无字 ~2.0s（实测 20.8–21.4 / 25.2–26.2s）、
纯底色空拍 2.5s（实测 6.6–7 / 23–24 / 29.4–30.2s）、巨字横穿 3 镜重复、CTA 模板做中段镜、交付卡未决项未填。

**整片拼条（`--strip`）**：把各镜首 / 中 / 尾帧拼成 3×4 一张图（`build/code-video-strip.jpg`），
一眼就能看出「4 镜 4 个片头」这件事——比逐镜看片快一个数量级。拼条给人眼用，
工具只给数据：**像不像同一个人做的、有无跳戏、母题是否重复**这三条结论仍要人下。

配套：模板选型元数据入 `catalog.json`（人工 SSOT）→ 翻译器合并进 `manifest.json` → README 选型表逐格同源，
`tests/code-video-templates.test.mjs` 断言三处一致；质检工具单测 `tests/code-video-check.test.mjs` 13 个用例。
