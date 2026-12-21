# code video 无模板路径 · 提示词模板

> **什么时候用**：画面要**图 / 表 / 时间线 / 剖面 / 实拍 / 引文**，或结构根本不是「一句话砸出来」——
> 选型表（`code-video-templates/README.md`）里没有匹配模板时走这一条。
>
> **和模板路径的差别**：模板路径是「有现成版式可用，快而稳」；无模板路径是
> **靠大模型能力 + 通用技能与配方兜底，质量优先、时间可以更长**（≤90 min / ≤140 次调用）。
>
> 配套分册：通用配方 `code-video-general.md` · 结构模板 `structure-patterns.md` ·
> 事实核查 `knowledge-sources.md` · 模板选型 `code-video-templates/README.md` ·
> 整片纪律 `code-video-planning.md` §0。

## 1 五步链路（顺序不能跳）

| 步 | 做什么 | 读哪份 | 产出落哪 |
|---|---|---|---|
| ① 定向 | 三问：受众 / 记住哪一件事 / 时长画幅 | `explainer-format-director` skill | 意图卡 + 故事板 §00（`memoryPoint` / `structure` / `keyPoints`） |
| ② 结构 | 从六种结构里选一条（T1 陈述 / T2 对比 / T3 时间线 / T4 原理拆解 / T5 证据裁决 / T6 问题解决） | `structure-patterns.md` | 故事板 §00 `structure`（编号 + 规范名） |
| ③ 事实 | 每个数字 / 时间 / 引文核过来源 | `knowledge-sources.md` | 故事板要点 + 页面 `data-bind` 的值 |
| ④ 自写镜 | 一镜一种结构，照配方写页面 | `code-video-general.md` + `web-native-authoring.md` | `web_write_shot_html` 的 HTML + dataJson |
| ⑤ 验收 | 逐镜 J5 大图 + 整片 strip | `web-native-authoring.md` §7 / §8.1 | 交付回复里的逐镜自评 + strip 结论 |

**顺序为什么不能跳**：② 之前不核事实，就会先写出好看但错的图（史实类题材最容易在时间线上编数字）；
④ 之前不选结构，就容易每镜各写一种版式——那正是模板路径踩过的「4 镜 4 模板」病根。

## 2 提示词模板（整段，替换尖括号即可）

```
用 web-native 路线帮我做一条科普短视频：主题是「<主题>」，
<横屏 1920×1080 / 竖屏 1080×1920>，总长约 <45–60 秒>，中文旁白，<不要 BGM / 配一段轻 BGM>。

按项目流程来：先出意图卡和故事板给我确认。

这条片子要有 <数据 / 时间线 / 对比 / 剖面 / 实拍素材>，不要拿纯文字模板硬套。按这条链路走：

① 先用 explainer-format-director 做定向三问（受众 / 看完记住哪一件事 / 时长画幅），
   把结论写进意图卡与故事板 §00 的 memoryPoint / structure / keyPoints。
② 按 skills/canvas-studio-creation/references/structure-patterns.md 的六种结构选一条，
   把编号与规范名写进 §00 的 structure；每一镜只承担一种结构。
③ 所有数字、时间、引文按 skills/canvas-studio-creation/references/knowledge-sources.md 核查后再写，
   页面上的每个数字都走 data-bind（值＝核查后的真值，不要估）。
④ 画面骨架照 skills/canvas-studio-creation/references/code-video-general.md 写：
   图片位配图注与出处、纯 CSS 图表、时间线、引文对比块、素材接入用 web_attach_shot_asset；
   能用 code-video-templates/ 里的通用模板（图表 / 时间线 / 分屏 / 步骤 / 终端 / 图文）就用模板，
   先跑 list-web-templates.mjs 查有没有匹配的。
   写镜前填 code-video-planning.md §0 的整片母题表与模板配额；动效强度一律弱（讲事实的镜不做大动作）。
⑤ 交付前跑 code-video-check.mjs --project <项目目录> --strip，有 FAIL 先按提示重排再交。
```

## 3 分步提示词（逐镜推进时用）

### 3.1 定向三问（第一次问用户）

```
做这条片子前先对齐三件事（可一次问完）：
① 这条片子给谁看？（决定语速与信息密度）
② 看完观众要记住哪一件事？（一句话核心记忆点）
③ 时长与画幅？（横屏 1920×1080 还是竖屏 1080×1920；多长）
```

> 答完**在回复里复述**定向结论再开工（`explainer-format-director` §1）。
> 项目已有时长 / 画幅预设就沿用预设，不重复问。

### 3.2 结构选型（内部动作，写进故事板）

```
按 structure-patterns.md §3.1 的决策树选一条结构，把「T# + 规范名」写进 §00 的 structure，
并按该结构把镜头数、每镜承担的部分列出来。每一镜只承担一种结构——
不要出现「这一镜既是对比又是时间线」。
```

### 3.3 事实核查（写页面前）

```
把要上屏的每个数字 / 时间 / 引文列成一张核查表：说法 → 来源 → 能不能上屏。
核不到来源的数字**删掉或改成范围表述**（"约 10 万吨" 比编一个精确值安全）。
引文必须逐字；改写的内容不要加引号。
```

### 3.4 写镜（每镜）

```
这一镜只做一件事：<一句结构说明>。
版式从 code-video-general.md 抄（或用 code-video-templates/ 里的通用模板），
文案只改 dataJson、配色只改 :root；镜长以 tts_narration 回写值为准。
写完用 code-video-retime.mjs --audit 查到「✅ 无空拍」再交。
```

### 3.5 验收（成片后）

```
逐镜：先 read_image 这一镜的 J5 评审大图（build/web-native/<shotId>-snapshot-large.jpg），
对照故事板 acceptance 逐条写「✅ 证据：哪一格看到什么」；有 ❌ 就重写这一镜。
整片：跑 code-video-check.mjs --project <项目目录> --strip，
看拼条结论——像不像同一个人做的、有无跳戏、母题是否重复。
```

## 4 无模板路径的达标线（比模板路径宽，但底线一样）

| 维度 | 阈值 | 出处 |
|---|---|---|
| 墙钟 | ≤90 min | 计划文档 §0 路径 B |
| 工具调用 | ≤140 次 | 同上 |
| 守卫拒收 | 0 次（尤其「禁读源码」） | 同上 |
| 返工镜 | ≤2 镜 | 同上 |
| 质检 | `code-video-check.mjs` 0 FAIL | 同上 |
| 事实 | 每个数字 / 时间 / 引文有来源；无来源的不上屏 | `knowledge-sources.md` |
| 画面 | 要图有图注与出处；要表有真实数值 | `code-video-general.md` |
| 母题 | 强母题各 ≤2 次且不连用；自写版式整片统一 | `code-video-planning.md` §0.2 |

## 5 常见坑（真机踩过的）

1. **把数据镜做成文字镜**：数据必须由代码渲染（数字只能由代码画准），不要交给生成模型画图表。
2. **时间线编数字**：史实类时间线的每个时间点都要能指到来源；核不到就少写一个点。
3. **每镜一种版式**：自写镜的版式语言（配色 / 字号 / 落版位置）要全片一致，
   否则质检会判「模板种类超限」——那不是模板的错，是整片没统一。
4. **先写页面再补旁白**：旁白实测回写镜长后才写页面，否则写完还得改页面重渲（白花一遍）。
5. **忘了 strip**：整片的问题（跳戏、母题重复）逐镜看不出来，拼条一眼就看见。
6. **版面飞出画幅**：排版别手写 `left` 偏移，用 flex / grid 均分——偏移算错元素就出画幅，
   字被裁掉半个，而静态预检（WN 规则）查不出来，只能出帧看（`code-video-general.md` §1 第 5 条）。
