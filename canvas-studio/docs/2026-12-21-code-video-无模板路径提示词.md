# code video 无模板路径 · 提示词模板（索引）

> **正文在 skill 分册**：`skills/canvas-studio-creation/references/code-video-prompt.md`
> —— 创作会话读得到的那一份（含整段提示词、分步提示词、五步链路、达标线、常见坑）。
>
> **为什么放在 skill 分册而不是这里**：创作会话有「禁读插件源码」守卫，
> `canvas-studio/docs/` 这类插件目录在创作会话里**读不到**（会被拒收），
> 而这条提示词是给创作会话执行的——必须放在 `skills/` 下。
>
> **什么时候用**：画面要**图 / 表 / 时间线 / 剖面 / 实拍 / 引文**，或结构根本不是「一句话砸出来」——
> 选型表（`code-video-templates/README.md`）里没有匹配模板时走这一条。
>
> **和模板路径的差别**：模板路径是「有现成版式可用，快而稳」；无模板路径是
> **靠大模型能力 + 通用技能与配方兜底，质量优先、时间可以更长**（≤90 min / ≤140 次调用）。

## 五步链路（顺序不能跳）

| 步 | 做什么 | 读哪份 | 产出落哪 |
|---|---|---|---|
| ① 定向 | 三问：受众 / 记住哪一件事 / 时长画幅 | `explainer-format-director` skill | 意图卡 + 故事板 §00（`memoryPoint` / `structure` / `keyPoints`） |
| ② 结构 | 从六种结构里选一条（T1 陈述 / T2 对比 / T3 时间线 / T4 原理拆解 / T5 证据裁决 / T6 问题解决） | `structure-patterns.md` | 故事板 §00 `structure`（编号 + 规范名） |
| ③ 事实 | 每个数字 / 时间 / 引文核过来源 | `knowledge-sources.md` | 故事板要点 + 页面 `data-bind` 的值 |
| ④ 自写镜 | 一镜一种结构，照配方写页面 | `code-video-general.md` + `web-native-authoring.md` | `web_write_shot_html` 的 HTML + dataJson |
| ⑤ 验收 | 逐镜 J5 大图 + 整片 strip | `web-native-authoring.md` §7 / §8.1 | 交付回复里的逐镜自评 + strip 结论 |

**顺序为什么不能跳**：② 之前不核事实，就会先写出好看但错的图（史实类题材最容易在时间线上编数字）；
④ 之前不选结构，就容易每镜各写一种版式——那正是模板路径踩过的「4 镜 4 模板」病根。

## 相关产物

- 通用配方分册（图片位 + 图注 + 出处 / 纯 CSS 图表 / 时间线 / 引文对比块 / 素材接入）：
  `skills/canvas-studio-creation/references/code-video-general.md`
- 6 个通用版式模板（图表 / 时间线 / 分屏 / 步骤 / 终端 / 图文，`origin: rewritten`）：
  `skills/canvas-studio-creation/references/code-video-templates/`
- 选题型提示词（代码讲解 30s / 冰航母 45–60s / 产品口播 30s）与基线表：
  `canvas-studio/docs/2026-12-21-code-video-基准与基线.md`
- 整片母题与模板配额：`skills/canvas-studio-creation/references/code-video-planning.md` §0
