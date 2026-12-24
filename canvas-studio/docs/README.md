# Canvas Studio 文档索引

> 画布相关的文档都在这里。根目录 `docs/` 只放桌面产品级文档，画布插件文档一律收在本目录。
> **状态问题（做了没 / 还有哪些 bug）一律看 [STATUS.md](./STATUS.md)；本索引只回答「去哪找」。**

## 先看这三篇

| 场景 | 去哪 |
| --- | --- |
| 「这个功能做了没？」「还有哪些 bug？」 | 👉 **[STATUS.md](./STATUS.md)** — 唯一事实来源（§1 速览由 `scripts/status-summary.mjs` 自动生成） |
| 「画布重做/打回怎么用？下一步要改什么？」 | 👉 **[redo-redesign-plan.md](./redo-redesign-plan.md)** |
| 「改完代码要更新哪些文档？」 | 👉 **[DEV-WORKFLOW.md](./DEV-WORKFLOW.md)** |

## 一、状态追踪

| 文档 | 用途 | 权威性 |
| --- | --- | --- |
| **[STATUS.md](./STATUS.md)** | ★ 需求 / 缺陷 / 优化点的**唯一事实来源**。含 CV 主线索引（§4.1，只管状态）、历史 ID 映射、待拍板决策点 | **权威**（状态） |
| [cv-details.md](./cv-details.md) | STATUS.md §4.1 索引表的**详情层**：每条一个 `#### CV-xxx` 小节（详情 / 涉及文件 / 落地·验收，含「缺陷追踪（§2.1）」块）。**按号 grep 取用，勿整读** | 详情（**不承载状态**，状态以 STATUS.md §4.1 为准） |
| [changelog.md](./changelog.md) | 2026-10 起的**逐条变更流水**（原 STATUS.md §8，2026-10-13 整体迁出）。只追加；**按日期 / CV 号 grep** | 历史流水；状态以 STATUS.md 为准 |
| [canvas-ux-backlog.md](./canvas-ux-backlog.md) | CV 条目的**技术细节**：根因、方案、涉及文件、逐次变更记录 | 权威（技术方案）；状态以 STATUS.md 为准 |
| [tracking.md](./tracking.md) | WorkBuddy 资料库 Bug 表（BUG-001~055，含 A-x/B-x/C-x/D-x/E-x 别名映射）与需求表（REQ-001~032，含 R-Px 别名映射）**唯一账本**：落地映射 + 对账结论 + 派单待办。**索引表手工维护**（原 `scripts/generate-tracking-html.mjs` 生成器与 `tracking.html` 视图已于 2026-10-13 移除）；状态只改条目正文（2026-10-06 五账合一：原 bug-tracker / requirement-tracker 与根仓 docs/tracking/ 三文档） | 权威（需求/缺陷映射与派单）；状态终态以 STATUS.md 为准 |
| [tracking-closed.md](./tracking-closed.md) | 🗄️ tracking.md 的已终结条目沉降档（验收通过/已拍板/已销项/已解决），只进不出；索引仍由脚本生成全量行 | 只读沉降档；查旧条目按编号 grep |
| [canvas-studio-optimization-backlog.md](./canvas-studio-optimization-backlog.md) | O1~O5 早期优化项 | 🗄️ 历史归档（O 系列映射见 STATUS §6） |
| [canvas-studio-acceptance-feedback.md](./canvas-studio-acceptance-feedback.md) | F1~F8 验收反馈 | 🗄️ 历史归档（F 系列映射见 STATUS §6） |
| [archive-cv-completed.md](./archive-cv-completed.md) | 已结项 CV 条目的只读归档（status-summary.mjs 读取） | 归档 |
| [redo-flow-analysis.md](./redo-flow-analysis.md) | 重做流程分析：三条重做路径 + R1~R4 | 权威（分析结论）；状态见 STATUS §6 |
| [code-review/](./code-review/README.md) | ★ 代码审查台账（CR-001~104）：只记到「已修复·待验收」，验收事实以 STATUS 为准 | 权威（审查项状态） |
| **[canvas-studio-architecture-review.md](./canvas-studio-architecture-review.md)** | ★ **全仓架构 + 代码审查报告**（2026-10-11）：设计原理 7 条 / 结构地图 / 功能完成度矩阵 / 技能与测试评估 / **AR-01~AR-14 发现**（含 §6.4「已核实无问题」清单）/ 三批优化方案。**AR-xx 是独立命名空间，不占 CV/CR/BUG 序列**；只作优化立项凭据，**不作验收凭据**（静态取证，未跑构建/真机，见其 §0.5） | 权威（架构与审查结论）；状态仍以 STATUS 为准 |
| [ai-assisted-dev-structure-review.md](./ai-assisted-dev-structure-review.md) | AI 辅助开发适配性评审（根验证链不含 canvas-studio 等 9 弊端） | 待拍板（STATUS §7 G1） |

## 二、设计方案（在役）

| 文档 | 用途 | 状态 |
| --- | --- | --- |
| **[redo-redesign-plan.md](./redo-redesign-plan.md)** | ★ 画布重做能力整改：A 批次 + B 批次 | A 批次 3/4 已落地；A3=CV-053、B 批 CV-054/055 待处理 |
| **[plans/attachment-divert-no-fork.md](./plans/attachment-divert-no-fork.md)** | ★ 附件对话分流（无 fork runtime wrapper）：DivertConversation 机制正本，CV-257 在其上扩展 | 在役核心机制 |
| **[plans/REQ-003-提示词修改框交互方案.md](./plans/REQ-003-提示词修改框交互方案.md)** | 提示词修改框（参考图可编辑 / 就地编辑 / 长内容分档） | CV-265~268 已落地，待桌面验收 |
| **[plans/REQ-005-首页对话式创建与项目排序方案.md](./plans/REQ-005-首页对话式创建与项目排序方案.md)** | 首页宿主对话卡 + 项目按改动时间倒序（v1.4） | ✅ CV-256~262 桌面验收通过 |
| **[plans/REQ-008-对话流中文tool显示与降噪方案.md](./plans/REQ-008-对话流中文tool显示与降噪方案.md)** | 对话流三档中文 tool 行（`tool-presentation.ts` 唯一口径） | ✅ CV-263/264 桌面验收通过 |
| **[plans/REQ-001-全局资产库需求方案.md](./plans/REQ-001-全局资产库需求方案.md)** | ★ 全局资产库（角色/场景/物件/群像 + `@ref[lib:…]`） | ✅ 三步全部落地，2026-09-29 桌面验收通过（CV-255） |
| **[plans/REQ-034-代码驱动合成与低成本科普视频需求方案.md](./plans/REQ-034-代码驱动合成与低成本科普视频需求方案.md)** | ★ REQ-034 代码驱动合成（Remotion，路线 B / CSR）：需求正本 + FR/NFR/AC + Z 组验收用例；技术事实源是 [`plans/remotion/remotion-integration-devdoc-2026-10-14.md`](./plans/remotion/remotion-integration-devdoc-2026-10-14.md)（v1.6） | B1/B2 契约层+组件库已入库；**B3 工具链（CV-327）与 B4 skill `code-driven-explainer`、R1 随包中文字体（CV-328）已落码待验收** |
| **[plans/REQ-038-视频产出质量提升-需求文档-20261112.md](./plans/REQ-038-视频产出质量提升-需求文档-20261112.md)** | ★ **视频产出质量提升（24 条 RQ）需求正本**：逐条「证据 `file:line` → 需求 → 验收 → 成本/依赖/风险」+ §6 非目标 + §8 就绪度与拍板清单。配套三件：[决策台账](./plans/REQ-038-决策台账-20261112.md) / [落地对照表](./plans/REQ-038-落地对照表-20261112.md) / [验收手册](./plans/REQ-038-验收手册-20261112.md)。**R7（版面层·屏表）见另篇** | 22/24 已实现、0 暂缓；**未进 STATUS**（验收通过才登记）；真机验收 6 项待过 |
| **[plans/REQ-038-R7-版面层屏表-需求增补-20261113.md](./plans/REQ-038-R7-版面层屏表-需求增补-20261113.md)** | ★ **R7 版面层（屏表）增补**：RQ-25 格位+多单元 / RQ-26 `carry[]` 常驻层 / RQ-27 `scaffold_manifest({specPath})` 可达性修复 / RQ-28 ML-16+ML-17 版面判据 / RQ-29 gate 拆 `stageSeconds`。含证据基线、拍板记录、实施记录、**45s 端到端实证**与未做清单 | RQ-25~28 已实现（30 条新测试，`test:smoke` 3449 全绿）；RQ-29 未做；**未提交、未登记 STATUS** |
| **[plans/HTML原生渲染路线-需求文档-20261201.md](./plans/HTML原生渲染路线-需求文档-20261201.md)** | ★ **HTML 原生渲染路线（CV-500）**：逐镜 HTML/CSS → 内置 Chromium 逐帧渲染 → 托盘 → mux 成片，与 Remotion 路线并存。含 WN-01…09 预检、H1–H6 渲染硬约束、S1 沙箱放行路由、tokens 底座、39 条任务表；执行偏差与自决清单见 [CV-500-执行记录](./plans/CV-500-执行记录.md) | 全链落码；**收口批 B0–B6 已落码待真机**（工单 [`plans/CV-500-与-HyperFrames-执行总方案-20261204.md`](./plans/CV-500-与-HyperFrames-执行总方案-20261204.md)） |
| **[plans/CV-500-与-HyperFrames-执行总方案-20261204.md](./plans/CV-500-与-HyperFrames-执行总方案-20261204.md)** | ★ **CV-500 收口执行工单（B0–B6）**：真机复盘 9 条问题 + HyperFrames 文本引入的执行顺序、验收标准、测试矩阵、完成清单与「明确不做」。配套：[真机复盘清单](./plans/CV-500-真机复盘与优化清单-20261204.md) / [HyperFrames 引入方案](./plans/HyperFrames-skill全量引入方案-20261204.md) / [shards A/B 报告](./plans/CV-500-shards-A-B-报告-20261204.md) | B0–B5 全落码；**B4-2 分片 A/B 与 B6-1 真机六项待数据** |
| **[plans/HyperFrames-资源补全-20261204.md](./plans/HyperFrames-资源补全-20261204.md)** | **vendor 归档范围修正**：上游 9 册里的 16 个 Markdown（13 套 `frame-presets/*/FRAME.md` 设计令牌 + 2 份 `examples/` 写法走查 + 音效署名）被「只收 SKILL.md + references/」的白名单误切；含两处死链实证（`wiring-components.md:32`、`look.md:27`）、六步改法（含门禁判据从目录名改为扩展名）、五条反向变异与真机验收一问 | 方案（未开工）；**待取 CV 号** |
| **[plans/流程推演-45秒数据汇报-断点定位-20261113.md](./plans/流程推演-45秒数据汇报-断点定位-20261113.md)** | 用 45s 真实需求走一遍项目全流程，逐站标注「项目真实实现 / 断在哪 / 怎么补」；含 10 个模板逐条窗口判定与反事实对照 | 诊断材料（已由 R7 转成需求） |
| **[plans/端到端流水线-六阶段-20261113.md](./plans/端到端流水线-六阶段-20261113.md)** | 六阶段十四步全景：每步作用 / 产物 / 现状（✅⚠️❌）+ 为什么三步做得好 + 补强顺序与放行指标 | 诊断材料 |
| **[plans/真机长片表现力差距-对比与优化方案-20261113.md](./plans/真机长片表现力差距-对比与优化方案-20261113.md)** | 真机 5min 版 vs 手写版表现力差距：6 张对比图 + 8 项量化（同屏元素/停留/包围盒/像素占比/静止帧/常驻层/图表盒宽）+ 根因与优化方向 | 证据报告（对比图在 `docs/assets/2026-11-13-真机vs手写/`） |
| **[plans/视觉质量工程方法论-四件套闭环-20261113.md](./plans/视觉质量工程方法论-四件套闭环-20261113.md)** | 怎么让模型稳定做出准确且优美的视频：**原语/样例/判据/闸** 四件套闭环、告警遵守率实测阶梯（文档≈0% < 回执≈40% < 拒收≈100%）、版面四原则 P1–P4、模板/配方/屏表三层粒度分析 | 方法论（可复用到其他片型） |
| **[plans/2026-10-25-交接-新会话继续.md](./plans/2026-10-25-交接-新会话继续.md)** | ★★ **新会话入口**：30 秒上手 / 状态看板 / 未完成任务（故事板强约束 L1–L5、shotcraft D19–D22、B3–B5）/ 铁律与坑 / 验证套路 | 每次交接先读这份 |
| **[plans/audio-timeline-plan-20261028.md](./plans/audio-timeline-plan-20261028.md)** | ★★ **音频子系统收口（CV-040 主体）**：`AudioTimeline` 唯一事实源 + S2a 止血（统一 48k/立体声 + 无音轨段补等长静音）/ S2b 视频流 concat + 音轨从零装配 / 前端音频轨 + 混音面板 / skill 第 2c 步「声音规划」/ MV 节拍与歌词轨。**含 2026-10-28 三组内置 ffmpeg 实测**（音轨 4.09s vs 视频 6.02s、采样率混拼静默变速、补静音方案成立） | **已拍板 D-01~D-06，零落码**；S0→S1→S2a 无阻塞，G1 真机验收后进 S2b（§9 列出剩余卡点分类） |
| **[plans/asset-delivery-memory-20261029.md](./plans/asset-delivery-memory-20261029.md)** | ★ **资产交付内存基线 + CR 台账对账（小计划，4 任务 / 2 人日）**：资产 Range 是「假流式」（`readFile` 整读后在 Buffer 上切，每次 seek 全量读）→ 改 `createReadStream` + `stat` 探测；同时收口 CR-023 假待处理与 §1/§3 双轨矛盾 7 条，新增台账结构闸。**含 2026-10-29 逐条代码核实表** | **已拍板 D-01~D-04，零落码**；零外部依赖（RSS 峰值 + 断言 + 台账闸全离线可验） |
| **[plans/渲染全链路失败点与真机排查手册-20261029.md](./plans/渲染全链路失败点与真机排查手册-20261029.md)** | ★ **渲染错误全链路**：8 阶段执行路径（file:line）+ 每步全部失败分支（CS-PARAM/USER/STORY/RENDER-002/RENDER-TIMEOUT/GEN-207）+ 两层 403 + **9 条真机日志疑点**（28.106s 三组实测、17:35 三段式现场、老日志零留痕）+ S0~S12 排查 SOP + H1~H8 假设与证伪方法 + 按耗时分类的决策树 | **取证结论**（渲染能力 OK / 断点在派单→取单；两条断点并存 28s 与 149s）；RA-01 真机验证 P0 未做 |
| **[plans/2026-12-09-画布节点比例归一与预览精度-开发方案.md](./plans/2026-12-09-画布节点比例归一与预览精度-开发方案.md)** | ★ **画布节点三档比例归一（16:9 / 1:1 / 9:16）+ 黑边填充 + 固定尺寸**，预览浮层进度条提到 **0.01 秒**；推翻 CV-284 自然像素显示规则（用户拍板），几何唯一出口 `canvas-aspect.ts` 收口档位表与固定尺寸表 | CV-508 已落码（待桌面验收）；Q1–Q8 已拍板，v1.2 |
| **[plans/2026-12-10-画布镜位框重叠与托盘空位-开发方案.md](./plans/2026-12-10-画布镜位框重叠与托盘空位-开发方案.md)** | ★ **画布镜位框重叠 + 分镜托盘空位（CV-511）**：镜位框 chrome（上 28 + 下 8）与托盘 chrome（24 抓取带 + 12 内边距）共 72px 挤进 48px 行距 ⇒ **相邻框恒重叠 24px、下一镜的框顶恒穿托盘底 16px**（纯常数，与素材尺寸无关；CV-469 引入）；托盘空位 = 存盘旧框宽不回收 + **废弃节点可见性在渲染层 / 布局层是两个开关、默认值还相反** ⇒ 「看不见却占位」。含三个候选修法对比、落码批次、验收标准 | CV-511 已落码（待桌面验收）；Q1–Q6 已拍板，v1.1 |
| **[plans/2026-12-15-阶段预算泛化与11步知识本章卡-方案.md](./plans/2026-12-15-阶段预算泛化与11步知识本章卡-方案.md)** | ★ **阶段预算泛化到 5 阶段 + 11 步知识本章卡（CV-524）**：五阶段（S1 故事板 / S2 素材与逐镜 / S3 声音与文案 / S4 合成交付 / S5 质检）静态工具→阶段映射、活跃阶段、预算表与回执口径；`references/step-cards.md` 14 步主表 + 知识型补充 + web-native W1–W6 分支表；基准脚本分段判据 | CV-524 批 A–D 已落码（待验收）；2026-12-15 定稿 |
| **[plans/节点报红-链路与用户处置语义-20261207.md](./plans/节点报红-链路与用户处置语义-20261207.md)** | ★★ **画布红节点的完整链路 + 已拍板落地方案（v1.2，可直接派工）**：红标是瞬态占位而非持久错误态；五道撤卡闸、`canRetryNode` 与 `isReplayable` 漂移（**仅头部徽章一处**）、`uiKind`/`recoveryHint` 在节点层被丢弃、config/terminal 码仍显示“点击重试”。含 12 条对码复核 + 4 处表述修正 + **7 条新发现**（重试旁路绕过分级 / BILL·PROV 派发前拦截却留空红卡 / 让 AI 修可复用 `insertAssetChip` / `failureSummaryNote` 被轮内轮末共用 / 新增 action kind 会掉进素材库分支 / `turnNoticeHint` 会指向已消失的重试按钮 / 撤卡码仍进动作条的归因口径）、**D1–D8 已拍板**、P0-0~P0-8 · P1-1~P1-5 · P2-1~P2-2 工单（含量级、依赖硬顺序）、单测/真机/反向变异验收、§11 落码记录 | **CV-505 v1.3：P0-0 / P0-1 已落码，门禁 4821·4821 全绿**（2026-12-07），其余按 §6 继续 |
| **[plans/渲染环境与Remotion能力上限测试方案-20261029.md](./plans/渲染环境与Remotion能力上限测试方案-20261029.md)** | ★ **真实渲染环境 + 能力上限测法**：Electron 43.4.0 / Chromium 取法 / Remotion 4.0.535 落点、5 个现成真渲染入口（`verify.mjs` · `render-forensics` Q1~Q11 · `render-host-e2e` · `render-host-session` · 真机 `yarn dev`）逐条原样命令、自写脚本两路线骨架 + 6 铁律、L1/L2/L3 三层通过标准与 9 项指标记录表 | **已跑 10/10**（2026-10-30 收尾，10 条全绿，产物 `~/Desktop/job/VideoOut/remotion-capability-20261029/`，产出索引该文 §13）；**结论与修复动作见《[渲染能力边界与修复清单-20261030.md](./plans/渲染能力边界与修复清单-20261030.md)》（P0 两项已代拍板）**；GPU 真 Metal、html-in-canvas 与 DOM SVG 双验绿；系统 Chrome 只作 SSR 对照，禁把 Electron 当 `browserExecutable`（devdoc R16） |
| **[plans/渲染能力边界与修复清单-20261030.md](./plans/渲染能力边界与修复清单-20261030.md)** | ★ **能力边界的落地页（10 条基准片的结论怎么用）**：13 条边界总账（B-01~B-13）、**5 个"代码正常但渲染器不读"的属性，其中 3 个影响产品**（`mix-blend-mode` 全失效 / `clock` 的 `conic-gradient` 遮罩被无视 / `perspective` 丢失 / `backdrop-filter` / `object-position`）、逐条落点（`manifest.ts:235/630/1358`、`timing.ts:399-403`、`Transition.tsx:31` 等 file:line）、P0/P1/P2 修复批次与验收命令、D-01~D-11 代拍板（含"若推翻改哪里"） | **无遗留卡点**（§6 逐条销项）；P0 = blend 静默降级 + clock 换 `clip-path polygon`（合计约 4h，零落码）；`clock`/`flipX` 在 `tests/` 零断言，修时必须同批补测试 |
| **[plans/skill-覆盖审计与修复清单-20261103.md](./plans/skill-覆盖审计与修复清单-20261103.md)** | ★ **Skill 层 × 工具注册面对账（43 工具 / 24 skill / 门禁 48 断言全绿）**：5 个新工具零 skill 引用（REQ-036 批 `download_video`/`evidence_grid`/`media_probe` + 音频批 `analyze_beats`/`snap_cuts_to_beats`）；**REQ-036 批「skill 联动」账实不符**（账本三处记完成，实际只交付 manifest-contract §anchor，viral-remake §0/§1 + remake-mapping §1 未动）；viral-remake 3 处反向文本（拒链接 / inspect_image 轮询 / ebur128 无路由）；mv-production 卡点路线按 skill 走默认降级；TOOL_SOURCES 漏 `host-tools-audio.ts` 拆雷；CV-401~404 修复清单 + D-0~D-4 拍板点 | **待拍板**（纯文档立案未动代码；领号前先 grep 台账防撞号；CV-401 拆雷必须先于 CV-403） |
| **[plans/2026-10-25-故事板强约束-彻底方案.md](./plans/2026-10-25-故事板强约束-彻底方案.md)** | ★★ **待落码的最大一块**：故事板强约束 L1–L5（声明式 gate / 单一事实源 + 自愈 / auto 自动落地 / 老项目迁移工具 / G6 契约补齐）+ 逐文件改动清单 + 测试矩阵 | 已拍板，**零落码**；顺序铁律 L3→L1→L2，L4 必须与 L1 同批 |
| **[plans/2026-10-25-会话5诊断-shotcraft能解决什么.md](./plans/2026-10-25-会话5诊断-shotcraft能解决什么.md)** | ★ 会话 #5 诊断（187.6min / 219 步 / 211 次 bash / 88 次 python3 / `render_composition` **0 次**）：故事板被跳过的实证 + "布局坐标表比卡片库值钱" | **优先级调整依据**（D19–D22 来源） |
| **[plans/2026-10-25-方案验证报告-镜头卡与主题预设.md](./plans/2026-10-25-方案验证报告-镜头卡与主题预设.md)** | 真渲 14 张镜头卡 + 2 套主题：**14/14 通过**，抓出 3 个真问题（`kenBurns` 死字段 / `animate` 无 `scaleX·Y` / ink-press 太暗）；热态 1.4s/张 | 卡片库的实测底稿 |
| **[plans/2026-10-25-shotcraft吸收方案.md](./plans/2026-10-25-shotcraft吸收方案.md)** | shotcraft 吸收的落地形态（卡片 / 主题 / 布局表 / 音效四类的取舍与成本） | 待 P1/P2 排期 |
| **[plans/2026-11-10-视频模板化/](./plans/2026-11-10-视频模板化/INDEX.md)** | ★★ **视频模板化交接包（motiontemplates/all · MotionGit 解剖 → 真机复刻 → 像素级复核）**：入口 `INDEX.md`；总纲（9 节：实机评估 9 差距 / 根因「系统里没有模板这个一等公民」/ 四阶段路线 / LLM 两调用工作流）；**四份可并行任务包**（0A SFX 事件轨 + 程序化合成音效库 / 0B 文本溢出上报 / 1C 装饰构件层 / 1 模板库机制）；共享基线（GT 实测可听事件表 + 本仓代码事实索引 file:line + 8 个已踩的坑）；可跑原型脚本 3 套（**8/8 + 7/7 + 0 问题**）；**MotionGit 网站全量盘点**（100 模板 / 51 落地页 / **GitHub 上真正开源源码的只有 1 个**的三重证据） | ⬜ **纯文档立项，零代码改动**；GT = MotionGit #385712 官方入口实跑（18.000s / 带声音）；开工取号前先 `git log` + §4.1 复核（当前水位 CV-459） |
| **[plans/2026-10-25-video-shotcraft调研与适配评估.md](./plans/2026-10-25-video-shotcraft调研与适配评估.md)** | video-shotcraft 调研：**整包不引入**、只吸四样；逐条回答"模板能不能复用"（设计语言 100% / 资产大部分 / TSX 不能） | 结论已定：不 vendor、不移植 TSX |
| **[plans/2026-11-28-卡片使用场景体系与agent选卡链路-设计文档.md](./plans/2026-11-28-卡片使用场景体系与agent选卡链路-设计文档.md)** | ★★ **卡片使用场景体系与 agent 选卡链路**：agent 凭什么知道有哪些卡 / 选哪张 / 怎么用 / 怎么调 —— **五层卡资产**（L0 注册元数据 `intent`/`energy`/`duration` → L1 三级索引 → L2 `list_cards` 五判据 → L3 契约页 → L4 参数层 `dataKeys`+variant）+ **以 `radial-wave` 全链路样例走通** + **卡 60→200 张的六个增长压力点**（索引膨胀/元数据漂移/同质化/上下文预算/产出质量/上游可追溯）+ 三批落地计划（**批 1 零新增渲染能力**，批 3 拆 3a/3b） | ✅ **已拍板可执行（2026-11-29，P1~P6 全部定案，§7）**；纯文档不占 CV 号；与 VS-01/VS-05 的关系见 §6.1；开工取号前照例复核 §4.1 水位 |
| **[plans/2026-11-05-rea-video调研与吸收评估.md](./plans/2026-11-05-rea-video调研与吸收评估.md)** | ★ rea-video（989★/Apache-2.0/Python 视频逆向拆解）调研：**整包不引入、吸收六样**——制作方式分类学 / 确定性取证 / 切点检测升级 / **生成单元规划**（正对我们 `video_composite` 缺的规划层）/ 能力地图 / 自动对比片；含 S0–S5 执行路线与 D1–D7 决策点 | **待跑 S0 观察门槛**（0.5d 零代码）；D1 视觉库铁律未拍板 |
| **[plans/2026-11-07-渲染性能优化调研与推进计划.md](./plans/2026-11-07-渲染性能优化调研与推进计划.md)** | ★ **RP 系列正本**（进度管理主表）：渲染链路 file:line 全图 + 硬约束 H1~H4 / 软约束 S1~S11 + **分段 / 分步 / 分层三种切法逐个论证**（各自省什么、不省什么）+ **RP-01~RP-16 优化总表（状态列）** + B0~B4 推进批次 + RD-1~RD-5 待拍板。与 11-06 两份方案的分工写在头部（A7=RP-11/12、P2-D=RP-08），不覆盖不代拍 | **🟡 B0 已落码待验收**（取证台 3 个既有 bug）；**RP-01 Q9 完成**——温和节流非瓶颈（1.21×）⇒ RP-05 暂缓；**§7.5 字体探针证伪 RP-02 前提**（字体 26–44ms/次而非 19s）⇒ **RP-16 已落码 🟢 待桌面验收**（`prepareMs` 三段拆解 font/probe/capability 进回执 + 拆解文本 + 单测，2967 全绿；撞行数棘轮按先例外提 `render-report-text.ts` / `remotion/render-report.ts`，白名单未动）；**未领 CV 号** |
| **[plans/四季片失败会话复盘-20261107.md](./plans/四季片失败会话复盘-20261107.md)** | ★★ 四季科普片（`5b6dcfc6`，48.6min 全自主成片交付）**像素级独立复核**：自评 5/5 判据 → 实际 1 错 1 高估 2 有量化缺陷；**R-01**（caption 等分产绝对帧 vs 轨内相对帧 ⇒ startFrame>0 全灰 + 兜底被关）/ **R-02**（draw 退化虚线）/ **R-03**（RenderHost bundle 未执行，agent 的 grep 把定论证据自己滤掉）/ D-01~09 / P-01~06 过程模式 / 越界 loudnorm（含音色锚点样本）；§8 十项修复建议 | **已拍板并入统筹方案**（修复项编号 Q-A1~A9） |
| **[plans/2026-11-07-渲染与成片质量统筹优化方案.md](./plans/2026-11-07-渲染与成片质量统筹优化方案.md)** | ★★ **统筹层**（v2 已拍板）：四季片复盘 + RP 正本 + 阶段二方案 + 会话18 任务表四路账目合并为**统一台账（Q 系列 31 项，A 成片正确性 / B 执行器可靠性 / C 效率轮次三类）** + 11-05→11-07 优化推进史（哪些生效哪些不符预期 + 七条机制教训）+ **批 0~4 统筹方案**（每项带可测试验收）+ 14 项量化指标（基线=四季片）；五项决策已拍板（D2 解冻 / 响度两步走 / P2-C 立项 / 提示词 B 先跑 / 文档入库） | **✅ 已拍板**；批 0/1 实施拆解见下行 |
| **[plans/2026-11-07-批0批1可执行实施计划.md](./plans/2026-11-07-批0批1可执行实施计划.md)** | **批 0（四项）+ 批 1（六项）逐任务实施拆解**：文件级改动（file:line 锚点）/ 测试与反向变异 / 提交边界（8 笔 commit）/ 真机验收编排（B 版先跑 → A 版回归）/ DoD / 风险回滚。执行者照单施工，不需要回读上游推导 | ⬜ 待开工（依赖用户 push + 运行时 pull + 重启） |
| **[plans/2026-10-25-会话诊断与故事板强约束分析.md](./plans/2026-10-25-会话诊断与故事板强约束分析.md)** | 会话诊断与故事板强约束的推导过程（S1–S3 缺口 + I1–I5 不变量的来源） | 方案的前置论证 |
| **[plans/2026-10-25-Remotion-skill与工具可理解性审计.md](./plans/2026-10-25-Remotion-skill与工具可理解性审计.md)** | skill/工具可理解性审计 G1–G4：缺口清单 + 修法 + 结果（描述 41.6K→36.2K 字符） | ✅ CV-366 已修 |
| **[plans/2026-10-24-首屏延迟与每步固定开销分析.md](./plans/2026-10-24-首屏延迟与每步固定开销分析.md)** | 首屏 13s / 16min 到第一次提问的拆解（每步 ≈6s 固定 TTFT 在 provider 侧） | 参考事实，不改码 |
| **[plans/2026-10-25-B3异步派发设计稿.md](./plans/2026-10-25-B3异步派发设计稿.md)** | **B3-1 F-19 异步派发设计稿**（待评审，未动码）：现状数字 / 已有地基（工单·认领·看门狗可直接复用）/ **真正的难点是"结果怎么回到同一轮对话"**（三方案 + 必须先 spike 的接口前提）/ 接口草案 / 分期 / D23–D25 | 评审通过才动码 |
| **[plans/2026-10-24-收口与后续路线图.md](./plans/2026-10-24-收口与后续路线图.md)** | ★ **排期事实源（v3）**：已交付（CV-363~366）/ 待真机 Z-1~Z-7 / **§3.0 故事板强约束 L1–L5 为下一步** / §3.0b shotcraft P0 / B3~B5 后移 / 待拍板 D9~D22 | **批次顺序只认这份 §3**；交接文档管上下文与坑，两处冲突以本表为准 |
| **[plans/REQ-035-Phase0-取证报告-20261024.md](./plans/REQ-035-Phase0-取证报告-20261024.md)** | ★ REQ-035 Phase 0 真机取证：39 次超时到底卡在哪（应用日志 + 源码双证，B+C 级结论） | 根因定死：工单基本没走隐藏窗口；三条硬证据 + 五个结构性缺陷 |
| **[plans/REQ-035-渲染可靠性修复计划-20261024.md](./plans/REQ-035-渲染可靠性修复计划-20261024.md)** | ★ REQ-035 修复计划：F-01~F-20 明细 + D1~D8 决策 + 验收矩阵 + 不做清单 | P0/P1 已落地（CV-363~365）；F-10/F-11/F-14~F-20 待做 |
| **[plans/REQ-035-真机验收清单-20261024.md](./plans/REQ-035-真机验收清单-20261024.md)** | REQ-035 真机验收：Z-1~Z-7 用例 + 判定器 `scripts/render-forensics/verify-live.mjs`（L-1~L-5） | 待桌面执行 |
| **[plans/REQ-034-剩余工作-20261016.md](./plans/REQ-034-剩余工作-20261016.md)** | ★ REQ-034 **剩余工作清单 + 四个设计问题定论**（字体怎么落地 / 是否已接入现有流程 / 何时触发 Remotion 线路 / 是否体现在故事板） | 取代 `REQ-034-会话交接-20261016.md`；**R1 字体已落（CV-328）**，剩 R2 成片质检 / R3 真素材端到端 / R4 Z 组边界 / R5 打包 / R6 路由接线 |
| **[plans/REQ-034-纯代码短片推演-20261016.md](./plans/REQ-034-纯代码短片推演-20261016.md)** | REQ-034 **端到端推演**（30s 太阳系科普 · 纯 Remotion 代码生成）：前提条件 / agent 与 skill 分工 / 四方案实测评测 / D1~D11 问题清单 / P0~P2 建议。探针 `scripts/probe-solar-manifest.mjs` | 推演 + 优化建议（未改产品代码，不占号） |
| **[plans/REQ-034-Remotion能力补齐计划-20261016.md](./plans/REQ-034-Remotion能力补齐计划-20261016.md)** | REQ-034 **能力补齐与启用计划**：路线判断（四层缺口，最薄的是表达层与反馈层）+ 还差多少（8 簇空 6）+ 分档 B1~B5（animate DSL / 语义 primitive / 未知字段告警 / 效果包 / 组件白名单）+ 验收方式 + 明确不做 | 计划（未改产品代码，不占号）；开工时按批次取号 |
| **[plans/REQ-034-完整集成路线图.md](./plans/REQ-034-完整集成路线图.md)** | REQ-034 **完整能力集成路线图（2026-10-17 重开）**：一期 MVP（CV-327/328/329/330/334/336/337）已完成 → 从最小可用转向尽可能完整集成；重开 B2 语义 primitive / 效果栈 / 形状·转场库 / 音频可视化 / 长片队列 / 渲染重试，保持 player 只读现状，KTV 列条件项；A~D 四档 + 硬约束清单 + 批次排序 | 路线图（未改产品代码，不占号）；取代旧计划 §一①/§五 与剩余工作延后项 |
| **[plans/REQ-034-二期开发文档-20261017.md](./plans/REQ-034-二期开发文档-20261017.md)** | ★ REQ-034 **二期执行手册（决策定稿版）**：现状事实表（水位/锚点/门禁/两份 checkout）+ **§二 决策记录 D-01~D-11 全部已拍板**（许可 Free+可注入 key / 合成顺序互斥 / A3 补装·A4 手写 / 队列参数 / 进度通道 / 兼容策略 / R2 / A6 / 验收节奏 / 前置修复 / `fx` 命名）+ **§2.12 文档定不了的 3 类外部依赖 + 2 处能力缺口** + 批次 1a(A1 orbit·draw) / 1b(D1 队列) / 2 / 3 / 4 的文件级落点与验收 + 依赖安装 Runbook + 反向变异要求 + 开工 checklist | ✅ **已全量落码 CV-338~CV-348（待桌面验收）**；三级 tsc + tsdown + 定向 171 断言通过，**全量 test:smoke 与 GUI 真渲未跑** |
| [plans/REQ-034-能力补齐交接-20261016.md](./plans/REQ-034-能力补齐交接-20261016.md) | REQ-034 **能力补齐线会话交接**：开工第一件事 / 路线判断 / 四层缺口实测 / B1~B5 分档 + 待拍板 7 项 / 验收边界 / 纪律与陷阱 / 命令速查 | 交接工件（一次性，开工后即失效） |
| **[plans/四类文件统一上传改造方案.md](./plans/四类文件统一上传改造方案.md)** | ★ 四类文件统一上传：单按钮自动分类 + 本地落盘 + 惰性 promote | ✅ CV-241 桌面验收通过 |
| [plans/REQ-003-交接提示词.md](./plans/REQ-003-交接提示词.md) | REQ-003 会话交接（一次性） | 交接工件 |
| [plans/draft-to-final-resolution.md](./plans/draft-to-final-resolution.md) | 草稿 → 正式版分辨率工作流 | CV-190 仅设计（CV-190a 已落地） |
| [plans/harness-upgrade-feasibility.md](./plans/harness-upgrade-feasibility.md) | 上游 harness 升级可行性（pin 在 dsh-v0.1.1-rc.2） | 🗄️ **已过时（被取代）**：项目已于 2026-10-21 升到 0.2.1-rc.2，"暂缓升级"结论已推翻 |
| [plans/video-provider-abstraction.md](./plans/video-provider-abstraction.md) | 视频供应商抽象层（registry/selection/capability） | 已落地（§0.1 状态行滞后于 §0.3 执行日志） |
| [lobby-skill-marketplace-plan.md](./lobby-skill-marketplace-plan.md) | Lobby 布局 + 技能广场 + skill 激活链路 | Phase A-D 已落地；首页形态已被 REQ-005（CV-257）取代，见头部说明 |
| [video-effect-upgrade-plan.md](./video-effect-upgrade-plan.md) | 视频效果提升 8 项决策对比 | ✅ 已拍板并基本全部落地（决策稿存档） |
| [project-preset-and-screenplay-plan.md](./project-preset-and-screenplay-plan.md) | 项目预置参数 + 剧本阶段 | ✅ CV-099 桌面验收通过 + 剧本工具已上线 |
| [video-mode-selection-plan.md](./video-mode-selection-plan.md) | 语义驱动的视频模式选择 | 🚩 方案定稿·待实施（CV-132） |
| [av-timeline-plan.md](./av-timeline-plan.md) | 音视频统一时间轴规划 | CV-131 立项未启动 / CV-132 定稿待实施（CV-133/135 已落地） |
| [av-sync-implementation-plan.md](./av-sync-implementation-plan.md) | 音画同步实施计划 | ✅ CV-138/140~143 桌面验收通过 |
| [av-ui-acceptance-plan.md](./av-ui-acceptance-plan.md) | 音视频 UI 验收步骤（§6 待对照新 UI 复跑） | 已落地 |
| [av-sync-acceptance-cases.md](./av-sync-acceptance-cases.md) | 音画同步验收剧本（结果就地回填） | 验收工件 |
| [audio-generation-plan.md](./audio-generation-plan.md) | 音频方向唯一规划入口（生成 / 引用 / 原生音轨） | 在役 |
| [audio-acceptance-checklist.md](./audio-acceptance-checklist.md) | 音频链路验收清单（头部有 CV-209 勘误） | 验收工件 |
| [look-asset-plan.md](./look-asset-plan.md) | Look 采集改造与风格质检基准 | ✅ CV-148~152 落地 |
| [canvas-lineage-completion-plan.md](./canvas-lineage-completion-plan.md) | 血缘补全（成片血缘 / 分镜卡血缘 / sourceNodeIds） | CV-204~206 已落地；CV-207/208 待拍板 |
| [video-chain.md](./video-chain.md) | ★ 能力路由与视频链路权威（capability 分派 / 异步任务基线） | 在役 |
| [canvas-node-state-map.md](./canvas-node-state-map.md) | 节点状态地图（状态类名 ↔ 组件 ↔ 语义三档） | 在役 |
| [canvas-studio.md](./canvas-studio.md) | 插件一期开发契约 | 🗄️ 已降级为历史开发档案（现状见 tools/video-chain/STATUS） |
| [visual-direction-plan.md](./visual-direction-plan.md) | 视觉升维 DD 铁律与方向（DD-01~09） | 在役（已推进至 DD-09 / CV-186） |
| [visual-direction-execution-plan.md](./visual-direction-execution-plan.md) | DD 工程清单（STATUS 活跃引用） | 在役 |
| [visual-direction-ui-closeout.md](./visual-direction-ui-closeout.md) | 对照 preview 的 UI 差距清单（含 F 补验分区） | 在役 |
| [competitor-analysis.md](./competitor-analysis.md) | 竞品分析工作区（DA 草案 → 合并 CV/STATUS） | 在役 |
| **[plans/2026-10-27-文档与散落资产归位方案.md](./plans/2026-10-27-文档与散落资产归位方案.md)** | ★ 仓库级**位置治理**：根目录 12 项 + 根 `docs/` 5 项 + 本目录 6 项 + `api-playground/` 的搬迁清单，含逐文件引用核查（file:line）与「调查后判定不动」的理由。只挪位置、不改内容、不改体积 | ✅ 已落地：5 批全完成（2026-10-28，64 个 rename / 62 处引用） |
| **[plans/2026-10-27-超大文件清单与拆分方案.md](./plans/2026-10-27-超大文件清单与拆分方案.md)** | ★ 代码侧**可维护性清单**：6 个 P0 超大文件（`styles.ts` / `host-tools.ts` / `generate.ts` / `routes.ts` / `StudioFrame.tsx` / `client/index.ts`）+ 15 个 P1，含结构实测、拆分方案、**读源码测试的阻力矩阵**与落地节奏 | 📋 参考清单（未动代码） |
| **[plans/2026-10-28-超大文件拆分执行计划.md](./plans/2026-10-28-超大文件拆分执行计划.md)** | ★ 上一行的**施工单（用例先行）**：7 阶段 / ~11 PR / ~30 条新测试；每域先落画像测试（快照、路由枚举、byte-equal、锚点盘点）再搬动，含 desktop / market 补漏（修正了清单未覆盖的两处类跨度误报）与登记式修改三处例外（T2.4 / T4.4 / T6.2） | 🚧 执行中：PR-0 大小闸已落地（2026-10-28） |
| **[plans/remotion/](./plans/remotion/)** | ★ **REQ-034 Remotion 专题（4 份）**：`remotion-integration-devdoc-2026-10-14.md`（**唯一实现事实源**，v1.7 / 1,517 行）· `remotion-integration-roadmap-2026-10-13.md`（早期路线图，已被取代）· `remotion-research-2026-10-13.md`（范式与生态调研）· `openmontage-adoption-analysis-2026-10-13.md`（对标分析）。后三份均带顶部勘误声明，**勿照抄其中 API** | 事实源在役；其余三份为背景（2026-10-28 由仓根迁入） |

## 三、开发流程

| 文档 | 用途 | 状态 |
| --- | --- | --- |
| **[DEV-WORKFLOW.md](./DEV-WORKFLOW.md)** | ★ 改动画布代码的标准流程：验证链 → 提交 → **收尾必更文档**（STATUS / backlog / 两份 tracker 镜像） | 在役 |
| `node scripts/status-summary.mjs` | **§1 速览自动生成**：读 §4 + archive-cv-completed 重算回写（勿手改速览） | 在役 |
| `node scripts/preview-*.mjs` | **布局静态预览生成器**（lobby / detail / mode / rail 等 20+ 台，输出 `canvas-studio/.workbuddy/preview/`），改布局样式后不开桌面即可肉眼验收 | 在役 |
| [skill-expansion-spec.md](./skill-expansion-spec.md) | 技能扩充规范：新增 skill 的目录格式、质量门与 PR 自查清单 | 在役 |
| [minimax-skills-acceptance.md](./minimax-skills-acceptance.md) | skill 接入验收程序（数字为 09-01 轮快照，程序仍被引用） | 在役 |
| [archive/plan.md](./archive/plan.md) | 设置页实现记录、MiniMax-H3 接入试点 | 🗄️ 已归档（2026-09-09 自标停更；2026-10-28 由 `canvas-studio/plan.md` 迁入） |

## 四、接口参考

| 文档 | 用途 |
| --- | --- |
| [api.md](./api.md) | Drama Backend 接口权威清单（**v0.4.0**，2026-09-30：异步任务 / withtxt / txt2speech / 双退役标注） |
| [canvas-studio-api-usage.md](./canvas-studio-api-usage.md) | 画布侧调用要点薄索引（调用链路 / 上传流程 / 分辨率档位 / image2fix 纪律 / health 语义） |
| [canvas-studio-tools.md](./canvas-studio-tools.md) | **69 个工具**（68 真实 + 1 占位）的参数与返回说明（**数字由 `tests/tool-registry.test.mjs` 钉死**，增删改名即红；2026-10-12 AR-06 勘误：此前写 26；2026-10-16 REQ-034 加 `render_composition`；2026-10-23 加 `inspect_image`；2026-10-24 REQ-035 加 `scaffold_manifest`；2026-10-25 故事板强约束 L4 加 `adopt_canvas_as_storyboard`；2026-11-02 复刻提效批二/三加 `image_crop`、`write_note`；2026-11-03 REQ-036 复刻客户端能力批加 `media_probe`、`evidence_grid`、`download_video`；2026-11-05 CV-445 rea-video 吸收批加 `plan_generation_units`、`make_compare`，故事板提速 B1 加 `confirm_intent_card`；2026-11-06 CV-448 加 `asr2txt`，同批补登 `analyze_beats` / `snap_cuts_to_beats` 两处漏账、移出 REQ-022 退役三件；2026-11-10 香水样本批加 `attach_canvas_asset`；2026-11-11 视频模板化 1（CV-463）加 `list_templates`；2026-11-14 R9-P1b 加 `validate_manifest`；2026-11-16 R11-B3 加 `patch_spec_section`；2026-11-25 REQ-041 第 2 批加 `rerender_segment`；2026-11-26 REQ-041 F6 加 `patch_segment_tracks`；2026-11-29 卡片体系批 2（CV-493）加 `list_cards`；2026-12-16 R3/R4 加 `download_image`、`web_attach_shot_asset`；2026-12-19 CV-534 加 `extend_stage_budget`） |

## 五、测试与探针

| 文档 | 用途 |
| --- | --- |
| [acceptance-test-cases.md](./acceptance-test-cases.md) | 全功能验收测试用例集（A~X 组；X=首页形态） |
| [canvas-studio-skill-regression-matrix.md](./canvas-studio-skill-regression-matrix.md) | skill 放手跑回归矩阵（方案在役、首轮未跑，覆盖 10/22） |
| [effect-tests/](./effect-tests/) | 视频效果验证测试用例与轮次记录 + runs/（与 `scripts/collect-effect-tests.mjs` 闭环） |
| [api-probe/INDEX.md](./api-probe/INDEX.md) | 探针报告总索引（在役证据链 + archive 复验链） |
| [voice-refs/README.md](./voice-refs/README.md) | Edge TTS 音色参考抓取（在役工具）：可抓全量 142 locale（成功 303 条 / 140 locale），输出离线试听页 + manifest + CATALOG；音频不入库 |
| [voice-refs/VOICE-GUIDE.md](./voice-refs/VOICE-GUIDE.md) | **音色使用说明**（人 + AI）：参考库与运行时 `tts_voiceover` / `tts_narration` 的边界、30 语言 + 9 方言速查、七维 `instructPrompt` 映射、选型算法与反模式 |
| [voice-templates/README.md](./voice-templates/README.md) | **真人音色模板库**（89 条 CC0 / Apache-2.0，38 语言 × 性别 × 年龄；含印度次大陆 / 中东 / 高加索扩展）：商业成片唯一合规的 `refaudio` 音色锚来源；含重新抓取、灌入本地资产库（`scripts/seed-voice-library.mjs`）与选型入口 |
| [voice-templates/index.html](./voice-templates/index.html) | **真人音色按语言分组试听页**（89 条 / 38 种语言）：侧栏语言筛选 + 每语言一节 + 卡片 + 连播，布局与 Edge TTS 参考页一致。生成物，`yarn gen:voice-templates-page` 重生成 |
| [audio-library/index.html](./audio-library/index.html) | **项目音频清单页**（离线试听，319 条 / 8 组）：除 Edge TTS 外的全部音频——真人音色模板、音效库、探测样本、演示配乐、测试夹具、构建产物；可搜索 / 按类型与来源筛选 / 连播。生成物，`yarn gen:audio-library` 重生成 |

## 六、交接

| 文档 | 用途 |
| --- | --- |
| [plans/handoff-2026-10-19.md](./plans/handoff-2026-10-19.md) | 🗄️ 交接快照（REQ-034 三期 O-01~O-14 执行单）：铁律与环境陷阱仍有效，**任务状态已过期，勿按其「当前权威」行动** |
| **[plans/handoff-2026-10-29-渲染链路与能力测试.md](./plans/handoff-2026-10-29-渲染链路与能力测试.md)** | ★ **当前在役交接**：渲染链路取证（C1~C5 已定案结论）+ RA-01~RA-05 下一批任务 + 5 条已拍板决策 + 铁律/环境陷阱/工作区卫生 + 故意未做的登记事项（STATUS/CV 台账）。粘贴式自包含，**新会话从这里进** |
| `archive/` 内四份带日期 handoff | 🗄️ 历史交接快照（handoff-2026-09-04 / HANDOFF-2026-09-07 / handoff-node-state / handoff-product-consultant） |

## 七、跨模块专题（文件在根 `docs/`）

> 这几篇同时关涉画布插件与桌面产品（跨进程边界），按根 `docs/` 收纳规则放在仓库根。

| 文档 | 用途 |
| --- | --- |
| **[../../docs/canvas-studio-error-system.md](../../docs/canvas-studio-error-system.md)** | ★ 统一错误处理系统设计：双轴受众/可恢复性、`routeError()` 路由矩阵、§10 全码附录（**63 条**，2026-10-12；数字以运行面 `listErrorSpecs()` 为准，勿用正则数源码） |
| [../../docs/canvas-studio-error-handbook.md](../../docs/canvas-studio-error-handbook.md) | 错误处理手册：§4 历史字符串清单 + §6 错误码索引（`code → 抛出位置`，2026-09-30 全量重建） |
| [../../docs/canvas-studio-task-timeout-spec.md](../../docs/canvas-studio-task-timeout-spec.md) | 任务调度与超时规格（异步视频链路 / 队列 / 全部超时档与错误码） |

## 八、归档

| 位置 | 内容 |
| --- | --- |
| [archive/](./archive/README.md) | 🗄️ **使命完成的方案与专题**（19 份顶层 + 13 份 plans，逐份归档原因见表） |
| [api-probe/archive/](./api-probe/INDEX.md) | 09-10~09-11「CV-145 误判→撤回」复验链 |

## 九、演示与原型（demos/）

> 可双击打开的设计稿 / 演示 / 走查页。**没有运行时用途**（不进产物、不被代码引用），只作为视觉与流程依据。

| 位置 | 内容 | 来源 |
| --- | --- | --- |
| [demos/layout/canvas-layout-v2.html](./demos/layout/canvas-layout-v2.html) | 版式设计稿 v2 —— 镜号泳道方案的定稿原型（`canvas-view.ts` 的镜号解析即按它移植） | 2026-10-27 由仓根迁入 |
| [demos/layout/canvas-layout-v2-assets/](./demos/layout/canvas-layout-v2-assets/) | 上面的配套截图 16 张。⚠️ **目录名被 HTML 第 57 行硬编码**（`ASSET_BASE = './canvas-layout-v2-assets/'`），改名即全丢图 | 同上 |
| [demos/layout/canvas-layout-demo.html](./demos/layout/canvas-layout-demo.html) | 版式设计稿 v1（被 v2 取代，留作对照） | 同上 |
| [demos/layout/canvas-layout-rules.txt](./demos/layout/canvas-layout-rules.txt) | 版式规则说明（被 `canvas-layout-demo.html` 内注释引用，**必须与它同目录**） | 同上 |
| [demos/canvas_studio_flow.html](./demos/canvas_studio_flow.html) | R-P0-01 / REQ-022 创作流水线全景十段式（REQ-022 会话交接的主展示材料） | 同上 |
| [demos/canvas-specrow-design-mock.html](./demos/canvas-specrow-design-mock.html) | 规格行（specrow）设计稿 | 同上 |
| [demos/req022-acceptance-tour.html](./demos/req022-acceptance-tour.html) | REQ-022 验收走查页 | 同上 |
| [demos/remotion/remotion-integration-demo.html](./demos/remotion/remotion-integration-demo.html) | REQ-034 Remotion 集成的**流程可视化**（编码在客户端渲染进程 CSR）—— devdoc 指定为「配套可视化参考」，可离线打开 | 2026-10-28 由仓根迁入 |
| [demos/visual-direction-preview.html](./demos/visual-direction-preview.html) | ★ **视觉基准**：视觉升维（DD-01~09）的交互设计稿，单文件零外部依赖，双击即看。三档明度 / 时间轴 / 审批条观感以它为准 | 2026-10-28 由 `docs/` 顶层迁入 |
| [demos/creation-skill-rewrite-blueprint-2026-10-15.html](./demos/creation-skill-rewrite-blueprint-2026-10-15.html) | skill 体系改造设计依据（判据二 / 槽位机制 / before-after），`skill-system-optimization-plan` 批次 3、5 引用 | 同上 |
| [demos/skill-flow-proposal-2026-10-15.html](./demos/skill-flow-proposal-2026-10-15.html) | skill 流程提案（11 步流程 × 三层叠加、状态机现状），同一计划批次 7 引用 | 同上 |
| [demos/skill-system-design-review-2026-10-15.html](./demos/skill-system-design-review-2026-10-15.html) | skill 体系设计评审稿。⚠️ **全仓 0 处引用**（此前也未进索引），保留作审阅留痕 | 同上 |
| [demos/skill-user-upload-mockup-2026-10-16.html](./demos/skill-user-upload-mockup-2026-10-16.html) | 用户上传 skill 的 7 场景效果图（含拍板清单 + 「与现状代码的差异」表），`skill-user-upload-{design,devdoc}` 的视觉基线 | 同上 |
| `demos/` 其余 | 既有演示与走查记录：REQ-001 资产库 demo、全链路 demo、`canvas-waterfall-demo-2026-10-26/`、`layout-demo-20261026/`、`acceptance-review-2026-10-19.md`、`phase3-in-this-film.md` 等 | 原有 |

---

## 文档纪律（一句话版）

**状态写 STATUS.md，技术细节写对应专题文档，改完代码回来更新两边；文档完成使命就移入 `archive/` 并在归档表登记一行。** 详细规则见 [DEV-WORKFLOW.md](./DEV-WORKFLOW.md)。
