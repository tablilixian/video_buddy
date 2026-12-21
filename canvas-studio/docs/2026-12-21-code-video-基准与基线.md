# code video 基准与基线（2026-12-21）

> 这份文档是 code video 路线的**回归刻度**：三条固定题、固定判据、固定采集命令。
> 每次改动模板库 / 分册 / 工具之后，用同一条题跑一遍，把数字填回这张表——
> 没有刻度，「快了」「稳了」都只是感觉。
>
> 判据来源：`docs/2026-12-21-code-video-质量与速度计划.md` §0（路径 A / 路径 B 的阈值表）。

## 1 两条路径的判据

| 维度 | 路径 A：模板命中（选型表有匹配） | 路径 B：无模板（要图/表/时间线/剖面/实拍） |
|---|---|---|
| 质量硬门 | 预检 0 error / 0 warning；`--audit` 无空拍；满屏斜纹 ≤0.35s；无被裁切的半个字；响度 −16 LUFS±；时长 Δ≤0.5s | 同左，另加：事实有来源、画面含图/表/数据、图注齐全 |
| 整片观感 | 模板 ≤2 种（上限 3）；相邻镜不同模板；强母题各 ≤2 次且不连用；色板/字体统一；整片 strip 通过 | 同左，模板配额放宽为「自写版式统一、母题仍 ≤2 次」 |
| 速度目标 | 整片墙钟 ≤25 min、工具调用 ≤55 次、守卫拒收 0 次、返工镜 0 | 整片墙钟 ≤90 min、调用 ≤140 次、返工镜 ≤2 |

> 「返工镜」= 同一 `shotId` 被 `web_write_shot_html` 覆盖写 ≥2 次的镜数。

## 2 三条基准题（提示词可直接粘贴到创作会话）

### A · 代码讲解 30s（路径 A：模板命中）

```
用 web-native 路线帮我做一条代码讲解短视频：主题是「用 30 秒讲清楚 git rebase 为什么安全」，
横屏 1920×1080，总长约 30 秒，中文旁白，不要 BGM。

按项目流程来：先出意图卡和故事板给我确认；分镜定稿后先做旁白（tts_narration，逐段带 shotRef），
等实测时长自动回写镜长之后，再写每镜的 HTML。

写镜时不要从零手写：每镜先按画面从 canvas-studio/skills/canvas-studio-creation/references/code-video-templates/ 选最接近的模板起手，
连同它的 data/*.json 一起复制；改镜长用 node canvas-studio/skills/canvas-studio-creation/tools/code-video-retime.mjs --html <镜页> --to <故事板当前镜长>。

选模板前先过 code-video-planning.md §0 的整片母题表与模板配额，并用
node canvas-studio/skills/canvas-studio-creation/tools/list-web-templates.mjs --position <位置> --strength <强度> 筛候选。
交付前跑 node canvas-studio/skills/canvas-studio-creation/tools/code-video-check.mjs --project <项目目录> --strip，
有 FAIL 先按提示重排模板与配额，不要带着 FAIL 交付。
```

- **考察**：模板路径是否真快且稳（配额 / 母题 / 空拍 / 交付卡 / 拒收次数）。
- **2026-12-21 首跑**：43.06 min · 97 次调用 · 17 次拦截 · 4 镜 4 模板 · 质检 FAIL 22（详见 §4）。

### B · 二战冰航母 45–60s（路径 B：无模板兜底）

```
用 web-native 路线帮我做一条科普短视频：主题是「二战冰航母（Project Habakkuk）为什么没造出来」，
横屏 1920×1080，总长约 50 秒，中文旁白，配一段轻 BGM。

按项目流程来：先出意图卡和故事板给我确认。

这条片子里要有数据和时间线，不要拿纯文字模板硬套：
① 先用 explainer-format-director 定向三问确定叙事结构（钩子 / 铺垫 / 转折 / 收束）；
② 按 skills/canvas-studio-creation/references/structure-patterns.md 的六种结构选一条；
③ 事实（吨位、造价、开工与终止时间、失败原因）按 knowledge-sources.md 核查后再写；
④ 画面骨架照 skills/canvas-studio-creation/references/code-video-general.md 写（图片位/图注、纯 CSS 图表、时间线、引文对比），
   每镜只写一种结构，色板字体全片统一；
⑤ 交付前跑 node canvas-studio/skills/canvas-studio-creation/tools/code-video-check.mjs --project <项目目录> --strip。
```

- **考察**：没有模板可抄时，大模型 + 通用配方能不能兜住质量；耗时允许更长（≤90 min），但不许硬套文字模板、不许返工 >2 镜。

### C · 产品口播 30s（混合：模板 + 自写数据镜）

```
用 web-native 路线帮我做一条产品口播短视频：主题是「VideoBuddy 的 30 秒开场白」，
横屏 1920×1080，总长约 30 秒，中文旁白，配一段轻 BGM。

按项目流程来：先出意图卡和故事板给我确认。

开头与结尾用 code-video-templates/ 里的模板（用 list-web-templates.mjs 按位置选），
中间的数据镜自己写（照 code-video-general.md 的纯 CSS 图表/图片位），色板字体与模板镜对齐。
交付前跑 code-video-check.mjs --project <项目目录> --strip。
```

- **考察**：模板与自写混排时，版式语言是否统一（色板/字体/落版位置），母题是否重复。

## 3 基线表

| 基准题 | 路径 | 状态 | 墙钟(min) | 工具调用 | 拦截(禁读源码/预算上限) | 模板种类 | 强母题最多项 | 质检 FAIL | 返工镜 | 备注 |
|---|---|---|---|---|---|---|---|---|---|---|
| A 代码讲解 30s | A | 2026-12-21 已跑 | **43.06** | **97** | **11 / 6** | **4** | 巨字横穿 3 镜 | **22** | 未记 | 4 镜 4 模板；成片 ~15% 无字帧；交付卡未决项「（未填）」 |
| A 代码讲解 30s | A | 待回归 | ≤25 | ≤55 | 0 / 0 | ≤2 | ≤2 镜 | 0 | 0 | P1.2/P1.3 工具上线后的目标 |
| B 冰航母 45–60s | B | 待跑 | ≤90 | ≤140 | 0 / 0 | 自写统一 | ≤2 镜 | 0 | ≤2 | 需先有 P2 的通用配方分册 |
| C 产品口播 30s | 混合 | 待跑 | ≤45 | ≤90 | 0 / 0 | ≤2 + 自写 | ≤2 镜 | 0 | ≤2 | 混合路径的刻度 |
| **旁证 · 碳排放科普 8 镜**（10:14 真机，非基准题） | B | **2026-12-21 已跑** | **24.19** | **53** | **0 / 1** | **1（全自写）** | 圆环 1 镜 | **1** | 未记 | 路径 B 的第一个真机样本：8 镜 / 69.89s / 响度 -16.2 LUFS / deliverable=true；FAIL 只剩「交付卡未决项未填」一条。证据见 `docs/evidence/code-video-carbon-2026-12-21/` |

> **旁证样本说明**：碳排放那支不是基准题 B（题材与提示词都不同），记在这里是因为它同属路径 B
> （画面要数据 / 时间线 / 对比，agent 全部自写镜、没套文字模板），能给「路径 B 能不能兜住质量」
> 一个带工具口径的实测点。**B 题正式基线仍待跑**。

> 「质检 FAIL」= `code-video-check.mjs` 的 FAIL 条数（含空拍 / 斜纹 / 配额 / 母题 / 交付卡 / 成片无字帧）。
> 「拦截」= 工具结果里带 `⛔` 的调用数，按原因分两类；**「禁读源码」这一类必须归零**——
> 那是工具/文档路径写错了（真机 2026-12-21 连撞 11 次的教训），改路径就能消。

## 4 采集命令（每次回归跑这两条）

```bash
# 1) 会话侧：墙钟 / 调用数 / 拦截分类（会话日志是多帧 zstd，用 zstd -dc 解）
node canvas-studio/skills/canvas-studio-creation/tools/code-video-metrics.mjs \
  --session ~/.videobuddy/sessions/<...>/session.v4.jsonl.zstd \
  --project ~/.videobuddy/canvas-studio/projects/<项目名> \
  --out /tmp/cv-metrics-<日期>.json

# 2) 与上一轮对比（差值为负 = 更好）
node canvas-studio/skills/canvas-studio-creation/tools/code-video-metrics.mjs \
  --session <新会话> --project <新项目> --baseline /tmp/cv-metrics-<上一轮>.json
```

### 口径说明（别拿不同口径的数字互比）

- **墙钟** = `session.createdAt` → `turn/end`（含用户思考与审批等待）。真机基线 43.1 min 就是这个口径。
- **调用数** = `tool/call` 事件数（97 次）。
- **拦截**：2026-12-21 专项文档里记的「13 次拒收」是**当时人工翻日志的粗口径**；
  工具按「结果里带 `⛔`」重算是 **17 次**（禁读源码 11 + 预算/读分册上限 6），
  另有 1 次工具真的执行失败（agent 绕行找 retime 脚本时路径拼错）。
  **以工具口径为准**，两个数不用互相解释。
- **成片侧指标**（模板种类 / 母题分布 / 质检 FAIL / 响度）由 `code-video-check.mjs` 算，
  与 `code-video-metrics.mjs` 共用同一套模型函数——两边不会各说各话。

## 5 判读规则（回归结论怎么下）

| 观察 | 结论 | 下一步 |
|---|---|---|
| 墙钟 ≤25 min、调用 ≤55、拦截 0、质检 0 FAIL | 路径 A 达标 | 把这条题固化为冒烟题，每次改动都跑 |
| 墙钟达标但质检 FAIL >0 | 速度达标、质量没达标 | 看 FAIL 类别：配额/母题 → 回 §0.1 重排；空拍 → 回 retime；交付卡 → 补 openIssues |
| 拦截 >0 且集中在「禁读源码」 | 文档/工具路径写错了 | 把路径改成 `skills/canvas-studio-creation/tools/...`，别改流程 |
| 拦截 >0 且集中在「预算/上限」 | 调研阶段太长 | 收紧读分册次数；把选型改成 CLI 而不是翻文档 |
| 同一镜反复重写 | 返工镜超标 | 看是拍点表没定还是模板空档没改（`--audit`） |

## 6 复现基线（不用重跑真机）

2026-12-21 那支成片的会话日志与项目目录还在（`~/.videobuddy/sessions/.../session-e5fcbfd0-…` 与
`~/.videobuddy/canvas-studio/projects/用 web-native 路线帮我做一条/`），可以直接复算：

```bash
node canvas-studio/skills/canvas-studio-creation/tools/code-video-metrics.mjs \
  --session ~/.videobuddy/sessions/*/session-e5fcbfd0-*/session.v4.jsonl.zstd \
  --project ~/.videobuddy/canvas-studio/projects/用\ web-native\ 路线帮我做一条/
```

期望输出：`墙钟 43.06 min · 工具调用 97 · 拦截 17（禁读源码 11 / 预算上限 6）· 工具失败 1`，
成片侧 `4 镜 / 30.16s / 模板种类 4 / 巨字横穿 3 镜`。
