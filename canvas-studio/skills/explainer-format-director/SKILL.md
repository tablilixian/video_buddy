---
name: explainer-format-director
description: 科普讲解体裁的 L2 编排壳（format director）。凡「科普 / 讲解 / 知识视频 / 原理 / 科普短片 / explainer / science video」类需求，先用定向三问对齐（受众 / 记住哪一件事 / 时长画幅），再按链路路由表把任务分派给下游 executor（code-driven-explainer / papercraft-stop-motion-explainer / paper-collage-explainer-generator）。用户点名下游 executor 时本壳仍须先加载做定向——点名只决定「用哪条链」，不替代「受众 / 记住哪一件事 / 时长画幅」三问。本 skill 只做定向与调度，不复述任何 executor 的手法与 manifest 细节；上游是 canvas-studio-creation 总纲，不改变其流程与审批语义。触发词：科普、讲解、知识视频、原理、科普短片、explainer、science video。
---

# 科普讲解体裁编排（explainer-format-director）

**定位**：L2 编排壳。上游是 `canvas-studio-creation` 总纲——需求澄清、审批语义、工具契约一律归总纲；下游挂三个 executor：

- `code-driven-explainer`（Remotion 精排，`render_composition`）
- `papercraft-stop-motion-explainer`（H3 图生视频逐镜）
- `paper-collage-explainer-generator`（H3 拼贴）

本 skill 只做**定向与路由**，选定链路后加载对应 executor 执行——具体手法与 manifest 字段见其 SKILL.md 与 references/。

> **路线前提（CV-500 修订，先读这一条）**：本 skill 的定向三问与「记住哪一件事」对任何路线都成立，且**知识型需求（含 `route=web-native`）必须加载本壳完成定向**——不派下游 executor 也要做三问，并把三问结论写进意图卡与故事板 §00 的 `memoryPoint`（记住哪一件事）/ `structure`（T1–T6 模板，编号+规范名）/ `keyPoints`（要点清单）。**下游链路只对 `route=remotion` / `route=mixed` 有效**：若意图卡 `route=web-native`（逐镜 HTML），不要把任务派给 `code-driven-explainer` 的 manifest 分支，也不要在本片引入 `build/manifest.json`；那条路的出口是 `web_write_shot_html` → `web_render_shot` → `web_render_timeline`。结构模板与密度指标查 `canvas-studio-creation/references/structure-patterns.md`（本文件 §3 的权威入口），事实核验查 `knowledge-sources.md`。

## 1. 定向三问（对齐 Direction 阶段）

开工前对齐三件事（推不出的在阶段一 ≤3 提问预算内用 `ask_user_choice` 问，或自列假设并写进回复 / 便签）。**可与 §2 的路由选择合并成一次提问**——先问呈现方式，受众/记忆点再补问或交由 executor 的澄清流接手；项目已有时长/画幅预设则沿用预设，不重复问：

1. **受众是谁**（给谁看，决定语速与信息密度）
2. **看完记住哪一件事**（一句话核心记忆点）
3. **期望时长与画幅**（项目无预设时才问；缺省 9:16 或 16:9 二选一，60–90s）

问完即在回复中复述定向结论（受众 / 记忆点 / 时长画幅）再开工。

## 2. 链路路由表

| 需求特征 | 链路 | 判据 |
|---|---|---|
| 用户原话出现「用代码 / 代码制作 / HTML / 网页动画 / 逐镜代码 / 不要大模型视频 / 不要 AI 生成视频」等**任一信号**；或画面是渐变 / 光效粒子 / 大字标题动效 / 复杂排版等代码可表达的视觉风格 | **`web-native`**（逐镜 HTML：`web_write_shot_html` → `web_render_shot` → `web_render_timeline`） | **原话判据硬优先**：用户说用代码就不得改判生成路线；零视频模型调用/积分（详 `canvas-studio-creation/references/web-native-authoring.md`） |
| 概念 / 数据 / 流程讲解（零素材或图表为主）且**无代码信号** | `code-driven-explainer`（Remotion 精排，`render_composition`） | 文字量大、字幕要可读；**数据必须精确 → 必须 code-driven**（生成模型画图表会编假数，数字只能由代码渲染） |
| 手工质感 / 童趣 / 纸艺定格（用户未要求用代码） | `papercraft-stop-motion-explainer`（H3 图生视频逐镜） | 素材预算充足、要写实质感 |
| 编辑感拼贴 / 快节奏视觉梗（用户未要求用代码） | `paper-collage-explainer-generator`（H3，默认无字幕无 BGM） | 素材预算充足、可读文字要求低 |

**降级路径**：Remotion 链素材拿不到 → 退 explainer-cards 零素材配方（见 code-driven-explainer 的 recipe）。

**原话判据（2026-12-16 正定隆兴寺会话复盘，硬规则）**：用户说完需求后，先抽「代码 / HTML / 网页 / 动画 / 不用大模型视频」信号——
- 命中 ⇒ 意图卡 `route` **必须填 `web-native`**（或混排 `mixed`），**禁止**填 `canvas`；
- 不得拿「逐镜 HTML 工作量大 / 渲染预算紧 / H3 一镜一次调用省事」当理由改判生成路线（真机就是这样从 web-native 滑到 H3，10 镜只出 3 镜）；
- 只有用户**明确要 AI 生成的写实视频镜头**、且没有任何代码信号时才填 `canvas`（`route: "canvas"` 现已锁路线：`web_*` HTML 工具会被拒，见工具层路线锁）。

## 3. 结构预算（开工前对齐）

段结构与时长占比（钩子/主体/收尾权重、单卡时长、一屏一点，含陈述/对比/时间线/原理拆解/证据裁决/问题解决六种模板）**唯一权威 = `canvas-studio-creation/references/structure-patterns.md`**（T1–T6 模板、§3 选型决策树、段权重、每屏一点）——开工前按它对齐，本壳不复述比例表；卡片形态与节奏细则见 `code-driven-explainer/references/explainer-patterns.md`。

## 4. executor 指派与交付要求

选定链路后**显式声明**走哪个 executor（如「本片走 code-driven-explainer」），再加载该 skill 开工。

- **旁白**：统一走 `tts_voiceover` / `tts_narration`；音色锚纪律见 voiceover-writing skill，本壳不复述。
- **验收清单**（4 条，交付前逐条核对）：
  1. 钩子前三秒有信息量（不是空镜或标题卡干等）
  2. 要点 ≤5
  3. 数字非编造（有出处，或由 dataCard / chart 代码渲染）
  4. 至少一处动效（成片不像 PPT）

## 5. 不做清单

- **不替代总纲的审批语义**：覆盖层「确认落地」等门禁原样归 `canvas-studio-creation`，本壳不设门也不放行。
- **不复述 manifest 字段手册**：字段与硬约束指到 `code-driven-explainer/references/`（manifest-contract 等），本壳只给一句话指针。
- **不为科普强行引入视频模型**：H3 只留给写实质感的英雄镜头（或上述两条 H3 链整体接管时），不要为「消静态」逐镜生成视频。

## 工程纪律（六体裁统一，2026-11-05）

- **画面判据取证层级**：本地图片（抽帧 / 素材）首选 `read_image(file_path=…)` **看图本身**；精确坐标 / 颜色 / alpha 用 `inspect_image`；`image2vl` / `video2vl` 是后端 VLM 文字转述，仅三种情况保底（只有远端句柄 / `read_image` 能力声明失效 / 要第二意见）且**不可当事实**，降级必须明写「未做画面自检」。全契约见 `canvas-studio-creation/references/toolchain.md` §平台事实清单 第7条。
- **交付前复述未决项**：渲染回执的体检告警逐条状态（回执「体检 N 条」段 + `build/lint-*.md` 落盘清单，修哪条读哪条）/ 未核源事实 / 模型能力边界 —— 没做的明说，不冒充结论。
- **数据判据**（用到 chart / dataCard 时）：内联数值带 `dataSource`（数据集 + 可复核入口；自测写 `'observed'`，占位写 `'inline'`）与 `baseline`（口径 / 基线，**单一基准**）；storyboard `pending` 事实不得进成片。数字非编造是验收第一条。
