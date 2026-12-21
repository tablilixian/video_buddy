# code video 质量与速度计划（2026-12-21）

> 目标一句话：**有合适模板时，走模板路径——产出质量可靠、速度明显更快；没有合适模板时，不硬套模板，靠大模型能力 + 通用技能与配方兜底，质量优先、时间可以更长。**
> 两条路径共用同一套硬门（预检 / 空拍 / 斜纹 / 裁切 / 整片验收 / 响度），差别只在「模板命中」时的速度承诺。

## 0 目标与可量化判据

| 维度 | 路径 A：模板命中（选型表有匹配） | 路径 B：无模板（要图/表/时间线/剖面/实拍） |
|---|---|---|
| 质量硬门 | 预检 0 error / 0 warning；`--audit` 无空拍；满屏斜纹 ≤0.35s；无被裁切的半个字；响度 −16 LUFS±；时长 Δ≤0.5s | 同左，另加：事实有来源、画面含图/表/数据、图注齐全 |
| 整片观感 | 模板 ≤2 种（上限 3）；相邻镜不同模板；强母题各 ≤2 次且不连用；色板/字体统一；整片 strip 通过 | 同左，模板配额放宽为「自写版式统一、母题仍 ≤2 次」 |
| 速度目标（4 镜 30s 片） | 整片墙钟 ≤25 min、工具调用 ≤55 次、守卫拒收 0 次、返工镜 0 | 整片墙钟 ≤90 min、调用 ≤140 次、返工镜 ≤2 |
| 真机基线（2026-12-21） | 43.06 min、97 次调用、17 次拦截（禁读源码 11 + 预算上限 6；见文末口径更正）、4 镜 4 模板、巨字横穿 3 镜重复、纯底色空拍 2.5s、纯斜纹无字 2.0s | 24.19 min、53 次调用、拦截 1（禁读源码 **0**）、8 镜全自写、质检 FAIL 1（旁证样本：10:14 真机「碳排放」科普片，非基准题 B） |

## 1 现状盘点

**已落地（commit `c1651bf569`）**：8 个翻译模板（c01/02/03/05/06/07/08/09）+ data + manifest + README（选型表 / 改镜长 / 空拍 / 满屏斜纹 / 已知限制 / 适合位置）；`code-video-retime.mjs`（retime + 满屏斜纹自动压到 ≤0.35s + 空拍自检 + `--audit`）；`code-video-planning.md`（§0 整片母题与模板配额、拍点表、10 运动结构、两档）；`code-video-motion-css.md`；`web-native-authoring.md` §2.1；测试 13 用例 + 全量 smoke 5455 ✅；专项文档 §10 真机验收记录。

**缺口**：
1. 模板选择只有「软引导」（分册选型表），没有机器入口；无模板配额/母题/色板的自动检查；整片 strip 验收靠人。
2. 无模板路径没有配方可抄（没有图片位/图表/时间线组件），也没有「按结构重写」的模板（A7 未做）——像「二战冰航母」这类科普题只能自由编排且缺脚手架。
3. 没有度量：墙钟/调用数/拒收/抽帧指标都要人工看；没有基准题与回归基线。
4. 旁白 `narrations` 每镜一条路径，真机 agent 用 ffmpeg 手拼两句/镜（流程级限制）。

## 2 计划（P0 → P3，P4 延后）

### P0 审美统筹层（本轮已完成）
- `code-video-planning.md` 新增 **§0 整片母题与模板配额**：母题表（色板/字体/贯穿母题/次母题/每镜模板·位置·强度·连续点）+ 8 条硬约束（配额、去重、强度梯度、色板统一、跨镜连续、位置匹配、不硬套、整片 strip 验收）。
- 模板 README 选型表加「适合位置 / 动效强度」两列 + 「整片使用纪律」；`web-native-authoring.md` 抄模板纪律前加「先过 §0」。
- 验收：文档测试通过；下轮真机按 §0 填母题表。

### P1 模板路径「快且稳」
| # | 做什么 | 交付物 | 验收 |
|---|---|---|---|
| 1.1 | 模板元数据入 manifest：`position`（hook/mid/outro/generic）、`strength`（强/中/弱）、`family`（title/motion/statement/cta/outro/static）、`slots` 键列表 | `code-video-templates/manifest.json` + README 表同源 | 测试断言 manifest 与 README 表逐行一致（位置/强度/槽位键） |
| 1.2 | 模板选型机读入口：只读 CLI，按「画面关键词 / 位置 / 强度」过滤，输出候选 + 配额提醒（整片最多 2 种、相邻不重复） | `skills/canvas-studio-creation/tools/list-web-templates.mjs`（放 skills/，守卫放行） | 单测：给定「钩子 强」「中段 弱」返回 c02 / c06 等；分册与提示词指向它 |
| 1.3 | 自动质检脚本：输入项目目录，跑 `retime --audit`、色板一致性（各镜 `--src-*` 集合比对）、模板种类/相邻/次数、强母题计数（巨字横穿/满屏斜纹/圆环/三态字）、J5 大图存在、成片每 0.2s 抽帧（纯色帧 / 纯斜纹无字帧）、`deliver/card.json` 字段、响度 | `skills/canvas-studio-creation/tools/code-video-check.mjs` | 对 2026-12-21 真机项目跑出 FAIL 清单（4 模板 / 母题 3 次 / 空拍 / 斜纹 / card 未填），修好后再跑 PASS；单测覆盖配额与抽帧判定 |
| 1.4 | 整片 strip 验收：脚本把各镜首/中/尾帧拼成一条 strip（复用 J5/抽帧），写进 §0.2-8 与 `web-native-authoring.md` §7 的交付前必看项 | `code-video-check.mjs --strip` 或独立 `tools/code-video-strip.mjs` | 真机交付回复里附 strip 检查结论（像不像同一人做的/有无跳戏/母题是否重复） |
| 1.5 | 真机回归（有模板题）：用「代码讲解 30s」原题重跑，对比基线 | 回归记录写入专项文档 §10.2 | 达 §0 表中路径 A 阈值（≤25 min、≤55 次、0 拒收、0 返工） |

### P2 无模板路径「质量兜底」
| # | 做什么 | 交付物 | 验收 |
|---|---|---|---|
| 2.1 | A7：从 Admuse 75 个过程式页挑 4–6 个高频版式，**按结构重写**（不是翻译）成 web-native 模板：数据图表（柱/折线/进度）、时间线、分屏对比、步骤流程、终端演示、图文混排；manifest 标 `origin: "rewritten"` 与翻译模板区分 | `code-video-templates/rewritten-*.html` + data + manifest + README「重写模板」分组 | 每个过全规则预检 0/0；出帧证据；测试覆盖「重写模板也过闸」 |
| 2.2 | 通用 web-native 配方分册：图片位/图注、纯 CSS 图表、时间线、引文/对比块、素材接入（`web_attach_shot_asset`）写法；无模板时照抄 | `references/code-video-general.md` + `web-native-authoring.md` 指针 | 文档测试通过；真机 B 路径任务能照抄落地 |
| 2.3 | 无模板路径提示词模板 + 通用技能串联：`explainer-format-director` 定向三问 → `structure-patterns.md` 6 结构 → `knowledge-sources.md` 事实核查 → 自写镜 → J5/strip | 提示词样例写入 `skills/canvas-studio-creation/references/code-video-prompt.md`（**创作会话读得到的那份**）+ `docs/` 索引 | 真机按提示词跑通 |
| 2.4 | 真机验收（无模板题）：「二战冰航母（Project Habakkuk）科普 45–60s」 | 回归记录 §10.3 | 达 §0 表中路径 B 阈值；不出现硬套文字模板的镜 |

### P3 度量与回归
| # | 做什么 | 交付物 | 验收 |
|---|---|---|---|
| 3.1 | 指标采集脚本：读 `~/.videobuddy/sessions/.../session.v4.jsonl.zstd` 统计墙钟/调用数/拒收/重试/预算超限；读项目目录统计抽帧指标、模板数、母题数、card 字段 | `skills/canvas-studio-creation/tools/code-video-metrics.mjs` | 对 2026-12-21 会话复算 = 43.06 min / 97 调用 / 17 拦截（禁读源码 11 · 预算上限 6） |
| 3.2 | 基准题 3 条 + 基线表：代码讲解 30s（A）、冰航母 45–60s（B）、产品口播 30s（混合） | `docs/2026-12-21-code-video-基准与基线.md` | 三条都跑过并填表 |
| 3.3 | 工具单测 + `run-smoke` 接入 | `tests/code-video-*.test.mjs` 增量 | 全量 smoke 0 失败、名单外新增 0 |

### P4 延后（不阻塞目标）
- 旁白多段 `narrations` 支持（每镜多句，去掉 ffmpeg 手拼）；意图卡加「结构起点」字段；Remotion 模板通道恢复时把 8 个 web 模板接入 `list_templates`。

## 3 顺序与风险

- 顺序：**P1 → P2 → P3**（P0 已完成）；每项先工具/脚本 → 文档 → 单测 → 真机。
- 风险与规避：
  1. **分册读取预算（≤12 次）**：新知识放新分册（`code-video-general.md`）而不是把 planning 越写越长；每册 ≤150 行。
  2. **创作会话禁读源码守卫**：所有新工具放 `skills/canvas-studio-creation/tools/`，文档里不出现 `canvas-studio/scripts/...`。
  3. **改 `src/` 需 build + 全量 smoke**：P1 的 1.2/1.3 都做成 skills 内 CLI，尽量不动 `src/`。
  4. **真机耗时长**：P1.5 与 P2.4 各只跑一题；其余用 2026-12-21 已有会话回放（metrics 脚本）验证。
  5. **重写模板的许可与口径**：2.1 只取版式思路、自己写 HTML/CSS，不搬 Admuse 代码与素材；manifest 与 README 明确标「重写」。

## 4 进展（2026-12-21）

| 项 | 状态 | 产物 / 结论 |
|---|---|---|
| P1.1 选型元数据入 manifest | ✅ | `catalog.json`（人工 SSOT）→ 翻译器合并进 `manifest.json` → README 选型表逐格同源；`tests/code-video-templates.test.mjs` 断言三处一致 |
| P1.2 选型机读入口 | ✅ | `tools/list-web-templates.mjs`：位置/强度当过滤条件 + 整片配额提醒；条件互斥给「放宽参考」 |
| P1.3 自动质检 | ✅ | `tools/code-video-check.mjs`：配额 / 母题 / 色板 / 位置 / 空拍 / J5 / 交付卡 / 响度 / 成片每 0.2s 抽帧查无字帧 |
| P1.4 整片 strip | ✅ | `--strip` 出 3×N 拼条；写进 `code-video-planning.md` §0.2-8 与 `web-native-authoring.md` §7 / §8.1 |
| P1.5 真机回归 A 题 | ⏳ 待跑 | 判据与采集命令已在 `docs/2026-12-21-code-video-基准与基线.md` 定好；需在 app 里跑一次「代码讲解 30s」 |
| P2 无模板兜底 | 🚧 代码完成 / 待真机 | 见下方 P2.1–P2.4 分行 |
| P2.1 重写 6 个通用模板 | ✅ | `rewritten-chart-bar / timeline / split-compare / steps / terminal / image-caption`：按结构重写（HTML/CSS/数据全本仓自写，不搬第三方代码与素材），各配同名 `data/*.json`；`manifest.json` 标 `origin: rewritten`；catalog 登记选型元数据；README 增「重写模板」分组；14 份模板全部过全规则预检 0 error / 0 warning；出帧证据 `docs/evidence/code-video-templates-2026-12-21-rewritten/`（含版面体检） |
| P2.2 通用配方分册 | ✅ | `references/code-video-general.md`（150 行）：图片位+图注+出处、纯 CSS 柱/折线/进度条、时间线、引文对比块、素材接入、自写镜五条硬约束（含「版面不出画幅」）、交付前检查；`web-native-authoring.md` §2.2 指针 |
| P2.3 无模板路径提示词 | ✅ | `references/code-video-prompt.md`（120 行）：explainer-format-director 三问 → structure-patterns 六结构 → knowledge-sources 核查 → 自写镜 → J5/strip；`step-cards.md` 与 `web-native-authoring.md` §2.2 指针。**提示词正文放在 skill 分册而不是 `docs/`**——创作会话的禁读守卫读不到 `canvas-studio/docs/`，放那儿模型照指针读必被拒；`docs/` 只留人读索引 |
| P2.4 真机验收 B 题 | ⏳ 待跑 | 判据与提示词已在 `docs/2026-12-21-code-video-基准与基线.md` §2 B 题定好；需在 app 里跑一次「二战冰航母 45–60s」。**旁证样本已到手**：2026-12-21 10:14 真机「碳排放」8 镜科普片（路径 B，全自写）= 24.19 min / 53 调用 / 拦截 1（禁读源码 0）/ 质检 FAIL 1；证据 `docs/evidence/code-video-carbon-2026-12-21/` |
| P3.1 指标采集 | ✅ | `tools/code-video-metrics.mjs`：复算 2026-12-21 会话 = 43.06 min / 97 调用 / 拦截 17（禁读源码 11 · 预算上限 6） |
| P3.2 基准题与基线表 | ✅ | `docs/2026-12-21-code-video-基准与基线.md`：三条题 + 判据 + 基线表 + 采集命令 + 口径说明 |
| P3.3 工具单测与 smoke 接入 | ✅ | 新增 4 个测试文件（templates / check / list-templates / metrics），全量 smoke 0 失败 |

> 拦截口径更正：2026-12-21 专项文档记的「13 次拒收」是人工粗口径；工具按「结果带 `⛔`」重算为 **17 次**
> （禁读源码 11 + 预算/读分册上限 6），另有 1 次工具执行失败。**以工具口径为准**（详见基准文档 §4）。

> **新增硬约束（2026-12-21 P2.1 出帧时发现）**：静态预检（WN 规则）**看不见版面**——
> 重写模板第一版里柱状图第 4 根柱子的「73%」被画幅裁掉右半截、步骤流第 3 步整块飞到画幅外，
> 两处预检都是 error 0 / warning 0。故 `code-video-snapshots.mjs` 增加**版面体检**
> （量每个自带文字元素的 `client rect`，超出画幅即失败并以退出码 1 报错），
> 并把「排版别手写 `left` 偏移」写进 `code-video-general.md` §1 第 5 条与模板 README。

> **指针落点也要过守卫（2026-12-21 P2.3）**：提示词正文改放 `skills/…/references/code-video-prompt.md`，
> 因为 `canvas-studio/docs/` 在创作会话里读不到。顺带发现「禁死指针」门禁的字符集只认 ASCII，
> **中文文件名的 docs 指针漏检**（门禁当时是绿的）——已修字符集，并补 `tests/code-video-general.test.mjs`
> （用守卫本体判，不靠正则猜）。顺带清掉两处 P2 之前就存在的死指针
> （`drama-episode-executor` / `effect-test-runner` 指向 `docs/` 的链接）。
