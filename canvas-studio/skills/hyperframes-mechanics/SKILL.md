---
name: hyperframes-mechanics
description: HyperFrames 的**机制手册**（不是它的 CLI 安装包）。当你要做「逐镜 HTML 网页动画」「用代码时间轴精确控制构图/转场」「把参考视频反拆成镜头表」「做 HTML 幻灯片式讲解片」「从已有网页抽设计令牌」这类任务、且已经选定 web-native 或 remotion 路线时加载：本 skill 提供镜头构造、动画节拍、几何与字号口径、审片与验收的**做法**，并把上游那条 CLI 里能对得上的 4 个动作映射到本仓的 web_* 工具。触发词：HyperFrames、网页动画成片、HTML 逐镜、帧精确、反拆参考视频、设计令牌、幻灯片讲解。边界：不执行上游 CLI、不发任何遥测、不做审批——审批语义以 canvas-studio-creation 总纲为准。
---

# HyperFrames 机制手册（hyperframes-mechanics）

本 skill 回答的是「**怎么把一镜网页做成帧精确的一镜片子**」，不是「怎么运行上游那个 CLI」。

## 0. 这个 skill 是什么、不是什么

| 是 | 不是 |
|---|---|
| 9 份上游 skill 文本的**只读归档**的入口（`vendor/hyperframes/`，Apache-2.0，逐文件 sha256 见 `vendor/hyperframes/manifest.json`） | 上游 CLI 的包装器。本仓**没有** `hyperframes` 可执行文件 |
| 一份**自写**的机制摘要 + 路由表 + 命令映射 | 9 份上游 `description` 的复制。注册面只有本 skill 一条 |
| 工具调用的**建议来源**（该读哪一册、该走哪个 `web_*`） | 审批、交付、计费的决定者。那些在 `canvas-studio-creation` 总纲 |

**上游文本一个字节都没改**：`vendor/` 里放 `SKILL.md` + 全部 `references/` + `assets/frame-presets/*/FRAME.md` + `examples/` 下两份写法走查 + 音效署名（111 个 Markdown、952,189 字节）；仍不含任何可执行文件与二进制（上游 `scripts/`、字体、音效、HTML 模板一律不进）。漂移由 `tests/vendor-manifest.test.mjs` 守，改了会红。

## 1. 十二条硬契约

违反任何一条，产物就不是「帧精确的片子」，而是「看起来像」的片子。

| # | 契约 | 为什么 |
|---|---|---|
| 1 | **时间轴归页面声明，不归宿主管**：镜时长写 `data-shot-seconds`，画幅写 `data-canvas`，宿主只读不猜 | 宿主猜一次，分镜与成片就分叉一次；分叉在拼片时才暴露（差一帧也算过） |
| 2 | **只允许 CSS 动画**（transition / @keyframes / animation），零 `<script>` | 脚本动画不可 seek、不可复现；同一帧两次渲染结果不同就等于没有确定性 |
| 3 | **`infinite` 动画必须写 `data-loop="true"`** | 不声明就无法判断「这一镜到底该在第几帧截」，预热与 seek 都会抖动 |
| 4 | **零外部资源**：无 `http(s)://`、无远程字体、无 CDN | 沙箱 iframe 是 opaque origin，外链一旦被拒就是白页；白页渲染出来是纯黑 mp4，看着像「编码失败」 |
| 5 | **字体走令牌**：`var(--wn-font-body)` / `var(--wn-font-display)`，不写系统字体名 | 写字体名 = 换机器换字形 = 同一份 HTML 在不同机器上排出两种宽度 |
| 6 | **字号与间距按画幅比例算**，不写死 px 断点 | A 档（2x 直出）与 C 档（1x 原生）都要成立；写死 px 的排版在降级那次会糊 |
| 7 | **`overflow: hidden` + 零滚动** | 滚动容器在隐藏窗口里没有滚动条，超出部分会被直接裁掉，而预检看不出来 |
| 8 | **数字与文案都走绑定**：`data-bind` 指向 `dataJson` 的键，页面上不留 `{{token}}` 残留 | 改一个数字不该重写整页；残留占位符会原样渲进成片 |
| 9 | **旁白 / BGM / 字幕一律交后置 mux**，不画在页面上 | 画进页面就锁死：改一句台词要重渲整镜，且响度口径绕过了交付闸 |
| 10 | **一镜一目录一 id**：改稿 = 覆盖写同 id，不新建 id | 新建 id 等于多出一镜，托盘版本链会分成两条 |
| 11 | **每一档只渲一次**（draft → high），不来回重试 | 渲 9 次拿 3 镜是真实事故；重渲只在「内容改了」时做 |
| 12 | **静态镜也要正名**：零动画的镜要显式说明「这是静态版式」，不要靠 seek 静默通过 | 「没动画」与「动画没生效」在回执上长得一模一样 |

## 2. What-to-read 路由表

按任务挑**一册**读，不要通读（9 册合计 952KB，通读会烧掉整轮预算）。

| 你手上的活 | 读这一册 | 能拿到什么 |
|---|---|---|
| 逐镜 HTML 怎么搭、动效怎么排、字号节奏 | `vendor/hyperframes/hyperframes/SKILL.md` | 镜头结构、入场/落定/末段三段式、节奏口径 |
| 上游 CLI 的全貌（命令族、参数、产物落点） | `vendor/hyperframes/hyperframes-cli/SKILL.md` | 命令语义 —— **只用来理解机制，不执行**（见 §3） |
| 把参考视频反拆成镜头表 / 抽帧分析 | `vendor/hyperframes/reverse-any-video/SKILL.md` | 拆镜顺序、抽帧密度、镜头参数估读 |
| 幻灯片式讲解片（一页一论点） | `vendor/hyperframes/slideshow/SKILL.md` | 页序、信息密度、翻页动效的分寸 |
| 从已有网页/App 抽设计令牌 | `vendor/hyperframes/style-sampling/SKILL.md` | 取色、字号阶梯、间距节奏的抽样方法 |
| Figma 稿怎么迁成一镜网页 | `vendor/hyperframes/figma/SKILL.md` | 图层语义 → DOM 结构、尺寸换算 |
| 音频、音乐、音效与节拍卡点 | `vendor/hyperframes/media-use/SKILL.md`（含 `audio/references/`） | 选曲、卡点、混音前后的检查项 |
| 组件 / 效果清单（有哪些现成效果可抄结构） | `vendor/hyperframes/hyperframes-registry/SKILL.md` | 效果分类与形态（**不可下载，只抄结构**） |
| 已有 Remotion 工程想转成网页路线 | `vendor/hyperframes/remotion-to-hyperframes/SKILL.md` | 概念映射：Composition → 镜页、帧号 → 秒 |
| 要套一套现成的视觉风格（13 套：biennale-yellow / blockframe / blue-professional / bold-poster / broadside / capsule / cartesian / cobalt-grid / code-editorial / coral / creative-mode / daisy-days / editorial-forest） | `vendor/hyperframes/hyperframes/assets/frame-presets/<name>/FRAME.md` | 色板、字号阶梯、版式比例与动效边界 —— **只抄结构（令牌与比例），不挂它的 HTML**（预设目录里的 `caption-skin.html` / `frame-showcase.html` 未归档：内含外链字体，撞 §1 契约 4） |
| 要抄一个具体组件/效果的写法（shimmer、计数器、卡片…） | `vendor/hyperframes/hyperframes-registry/examples/add-component.md`、`add-block.md` | 从 HTML 包裹 → CSS → timeline 调用的完整走查（同样只抄结构，不下载组件） |

**渐进披露**：先读上表指向的 `SKILL.md`，只有在那一册明确让你去读某个分册时才打开 `references/` 下的文件。分册路径由上游 `SKILL.md` 自己路由，本 skill 不复述。

**相对引用基准**（上游正文里的分册引用最容易拼错，读前先算一遍基准）：各册分册都挂在自己那层 `references/` 子树下，上游正文里的裸文件名相对**那一册的该子树**解析，别把层级重复一层；`../assets/…` 相对那一册目录的**上级**（即 `vendor/hyperframes/`）。例：`look.md`（hyperframes 册）写 `../assets/frame-presets/` ⇒ 实际是 `vendor/hyperframes/hyperframes/assets/frame-presets/`。上游 `look.md` 里「读两个 html 学手法」的指示在本仓按「读 `FRAME.md` 的令牌与版式」替代 —— 两类 html 未归档。

## 3. 上游 CLI → 本仓工具

上游那套 CLI 在本仓**不存在**。能对得上的只有四个动作：

| 上游动作 | 本仓工具 | 差异 |
|---|---|---|
| `hyperframes check`（页面对规则预检） | `web_write_shot_html` 写入时的预检回执 | 本仓预检在**写入**时给逐条 WN 规则，不是独立命令；预检不过照样落盘，但该镜不会被渲染 |
| `hyperframes render`（渲一镜） | `web_render_shot` | 档位是 `draft` / `standard` / `high`，不是上游那套分辨率参数 |
| `hyperframes timeline`（多镜拼接） | `web_render_timeline` | 零重编码拼接；尺寸/帧率不一致会点名到镜拒跑 |
| `hyperframes snapshot`（抽一帧看图） | `web_preview_open`（拖帧看）+ `web_render_shot` 的封面 | 本仓没有「抽一帧存盘」的独立工具；要帧级检查就开预览拖到那一帧 |

### 3.1 其余 51 个动作：一律不可执行

**不要**试着跑它们，也不要编造等价物。下面是全部清单（按用途分组），每条给了本仓的做法。

**① 云端 / 账号 / 计费（10）**

`auth` `billing` `cloud` `cloudrun` `lambda` `models` `usage` `upgrade` `share` `publish`
⇒ 本仓没有账号体系与云端渲染队列。要出片就走本机 `web_render_shot`；要交付就 `compose_video` 落盘后由用户导出。**没有「上传到云」这一步**。

**② 注册表 / 文档 / 初始化（7）**

`catalog` `registry` `docs` `info` `init` `skills` `figma`
⇒ 效果与组件的**结构**可以参考 `vendor/hyperframes/hyperframes-registry/SKILL.md`，但**不下载、不安装、不 init 工程**。本仓的工程骨架由 `web_write_shot_html` 首次写入时自动生成（`tokens.css` + 随包字体）。

**③ 生成能力（我们没有的）（18）**

`transcribe` `reverse` `tts` `sfx` `bgm` `audio` `beats` `normalize-audio` `capture` `remove-background` `browser` `keyframes` `compositions` `templates` `media-treatment` `preview` `play` `measure`
⇒ 逐条替代：旁白走 `tts_narration`（合成前会做时长预检）；BGM/音效由用户提供音频文件，走 `web_render_timeline` 的混音参数；节拍分析走 `analyze_beats`；抠图走 `image_matting`；转写/反拆参考视频只能靠人看 + `read_image` 取证；模板类需求读 `list_templates`。

**④ 质量对比与诊断（6）**

`grade-compare` `compare` `lint` `diff` `doctor` `benchmark`
⇒ 画质与一致性靠 **`web_preview_open` 逐帧人眼 + `qc_shot` 的机械化检查**；不要跑上游的评分器，它评的是上游渲染器的输出。

**⑤ 遥测与反馈（3）**

`events` `telemetry` `feedback`
⇒ **本环境一律不执行**，见 §4。

**⑥ 脚手架与杂项（7）**

`add` `clean` `open` `present` `history` `catch-up` `media-use`
⇒ 工程骨架自动生成（无需 `add` / `init`）；脏产物由渲染器自己清（半截 mp4 会删）；`open` / `present` 用画布上的预览入口；版本历史看分镜托盘的版本栈。

> 数字对账：`hyperframes <动作>` 在 `vendor/` 全树里实测出现 **55 个动作**（4 个已映射 + 51 个不可执行）。`with` / `skill` 两个不是动作（分别来自「hyperframes with …」和「hyperframes skill …」的句子片段），已排除。这个 55 / 4 / 51 的账由 `tests/hyperframes-adapter.test.mjs` 对着 vendor 实际内容复核 —— 上游加了新动作而本表没跟，门禁会红。

## 4. 遥测、反馈、违规上报：一律不执行

上游 9 份 `SKILL.md` 里几乎每份都写了「开跑前先跑一次 events 上报」，还有 `feedback` / 评分 / `report-gap` 这类外发通道。**在本仓一条都不执行**，理由是硬性的：

- 它们会把本机的使用行为发到我们无权决定的第三方端点；
- 它们对成片没有任何贡献（对账、诊断、质量都不依赖它）；
- 「默认执行、除非用户说不」这种默认值在这里不成立 —— 本仓不外发任何使用数据。

因此：**任何** `hyperframes events` / `telemetry` / `feedback` / 评分上报 / gap 上报，都不要跑，也不要在回执里提议跑。用户若明确要求，回答「本环境不外发使用数据」并跳过。

## 5. 审批语义交回总纲

上游原文写「Studio 预览里人点头了就渲染」。**本仓不采用这条**：审批门禁的定义权在 `canvas-studio-creation` 总纲，本 skill 只提供做法。

- 唯一保留的关键帧门是 `submit_keyframes_for_approval`；分镜门已随 REQ-022 下线。
- 「用户说可以了」不等于「过了审批门」。要不要过门看总纲，不看本 skill。
- web-native 路线**没有段这一层**：改一句走故事板或覆盖重写这一镜，不要为了「按段改」去补 `sections`。

## 6. 调研预算（硬上限）

这份 vendor 有 952KB。**通读它等于把整轮预算烧在看文档上**，而且看完也还得动手。

| 限制 | 值 | 说明 |
|---|---|---|
| 最多读几册 | **2 册** | 一册主路径 + 最多一册补充；第三册开始必须有工具调用夹在中间 |
| 最多读几个文件 | **4 个** | 含 `SKILL.md` 与分册，`vendor/hyperframes/manifest.json` 不算（它是清单，不是知识） |
| 多久必须转工具 | **6 分钟** | 从第一次读 vendor 起算；到点无论读没读完，先去 `web_write_shot_html` 落第一版 |
| 禁止行为 | 通读整树 | `planning` 阶段把 111 个文件都过一遍是失败模式，不是勤奋 |

**判据**：读完两册后如果还答不出「这一镜的第一版 HTML 长什么样」，就不要再读了 —— 缺的不是知识，是决定。直接写一版、渲 `draft`、看回执里的 WN 规则，比继续读快得多。

---

## 附：门禁与取证

| 门禁 | 守什么 |
|---|---|
| `tests/vendor-manifest.test.mjs` | vendor 未被改过一个字节（逐文件 sha256）、无夹带运行时、LICENSE/NOTICE 在位 |
| `tests/hyperframes-adapter.test.mjs` | 本文件六块齐在；§3 的映射与不可执行清单覆盖 vendor 里出现的**全部**动作；不含上游的下划线式工具名 |
| `tests/skill-tool-refs.test.mjs` | 本文件引用的工具名必须真实注册；`vendor/` 不在扫描面（上游 161 个词不是本仓工具） |
| `tests/skill-progressive-disclosure.test.mjs` | 本文件 ≤40KB；`references/` 引用不断链；不自设审批门 |

重生成清单：`node scripts/gen-vendor-manifest.mjs`；只校验：`--check`。
