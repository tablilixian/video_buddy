# HyperFrames 对标差距与引入清单（2026-12-03）

## 0. 背景与判据

真机 session-f5535cf0 做一支 8 秒片耗时 81 分钟，其中工具执行 325s（6.7%）、模型推理 4466s（91.6%）；前 17 分钟推理 22 万字符、30+ 次 `grep`/`sed` 源码，只为确认「这个参数叫什么、该传什么形态」。这不是模型笨，是**契约放错了地方**：我们的契约散在工具 `description`、源码注释与 6 本分册里，agent 只能翻实现，翻出来的「用法」还经常是错的（真机把 `shotRefs` 传成裸数字，触发 P1-1）。

对标对象：`/Users/wl/Desktop/job/learn/hyperframes`（本地同级 checkout），主要看 `skills/hyperframes/SKILL.md`、`references/spec.md`、`references/story.md`、`references/review.md` 与 `.claude/skills/changelog-video/SKILL.md`。

HyperFrames 的核心手法：**短而硬的 SKILL.md（5–8KB）+ What-to-read 路由表 + 12 条硬契约集中一处 + scaffold 直接 `cp` + 失败对照表（每条 violation 带 `Fix:`）+ 形容词换数字的 SPEC**。本清单只记「我们缺什么、引入到哪里、还剩什么」，不重复抄它全文。

## 1. 逐项对照

| # | HyperFrames 手法 | 我们原先的缺口 | 状态 / 落地位置 |
|---|---|---|---|
| 1 | `BANNED by default`：把模型默认审美逐条点名禁用，首渲后再把实际出现的默认值补进清单 | 无。style 层没有任何「禁用项」 | ✅ 引入：`skills/canvas-studio-creation/references/look.md` §12.3（10 条 + 例外规则 + 首渲复盘闭环）；`prompt-writing.md` 置顶指引；`quick-reference.md` 纪律 8 |
| 2 | SPEC「形容词→数字」：每个形容词换成材质 / 字号 / 缓动 / 暗角等可验证数字 | 无。`look.md` 的 5 项 tokens 是抽象基调，没有数字锚 | ✅ 引入：`look.md` §12.1（6 个中文形容词 + 构图硬数字）、§12.2（SPEC 内部稿骨架，明确不落工具字段、不进 `lockedPrompt`）；§10 的 `meta.look` 数字口径被复用 |
| 3 | `check --json` 每条 violation 带 `Fix:` 行：参数错时当场给可抄写法 | 覆盖率不全：未知参数名 / 分镜卡引用已有写法清单，但 `quality`、段名、素材 URL 只判错不给正确答案 | ✅ 引入：新 `src/param-fix-hints.ts`（纯函数规则表），接线两处 `quality` 校验、`web-native/workspace.ts` 段名校验、`remotion/manifest.ts` 素材 URL 校验；新增 `tests/param-fix-hints.test.mjs` 6 项测试 + 反向变异 |
| 4 | SKILL.md 短、硬、可执行（5–8KB），路由表说清「读哪本」 | 我们的 SKILL.md 19KB + 6 本分册，检索成本高 | ⏳ `quick-reference.md` 已置顶为开工第一读（2026-12-03 提交 `ccefffbb7b`），但 SKILL.md 本体尚未瘦身 |
| 5 | `Before hand-writing a named effect, search the registry` | 曾手写 manifest 绕过 builder | ⏳ 已有 `list_templates` 五判据硬线与 SKILL.md §2 骨架，但未覆盖 HTML/CSS 具名效果 |
| 6 | `changelog-video`：scaffold 直接 `cp`，别手写 index.html | 无骨架锁定，每次自由发挥 | ⏳ 已有 `scaffold_manifest` + `web-native-authoring.md` §2 骨架；未做「直接 cp」级别的锁定 |

## 2. 本轮（1/2/3）改动明细

- `canvas-studio/skills/canvas-studio-creation/SKILL.md`：分册一览给 `look.md` 加「形容词→数字 + 默认审美禁用」标记。
- `canvas-studio/skills/canvas-studio-creation/references/look.md`：新增 §12（三小节）；不改 §1 的 5 项 tokens 格式、不改 `lockedPrompt`。
- `canvas-studio/skills/canvas-studio-creation/references/prompt-writing.md`：开头加「写任何 prompt 前先过 look.md §12」。
- `canvas-studio/skills/canvas-studio-creation/references/quick-reference.md`：一句话纪律加第 8 条。
- `canvas-studio/src/param-fix-hints.ts`（新）：`paramFixHint()` / `withParamFixHint()`；只认 3 类既有错误文案特征，未命中逐字保留原文案。
- `canvas-studio/src/host-tools.ts`、`src/host-tools-rerender.ts`：`quality 非法` 错误追加可抄档位写法。
- `canvas-studio/src/web-native/workspace.ts`：段名校验错误追加可抄 `shotId` 写法。
- `canvas-studio/src/remotion/manifest.ts`：`validateAssetRefField` 错误追加同源 URL 写法。
- `canvas-studio/tests/param-fix-hints.test.mjs`（新）：6 项测试，含两处接线行为断言。
- `canvas-studio/src/web-native/render-shot.ts`（附带修复，跑全量时暴露）：`cancel()` 路径漏 `clearInterval(watchdog)`，取消后仍留一个 ref 着的 5s interval ⇒ `node --test` 进程永不退出。这正是此前「全量跑到最后一批零输出停滞 30+ 分钟」的根因（不是本机慢）。修后全量 `yarn test:smoke` 从无限停滞降到 **1m46s / 4553 项全绿**。
- `canvas-studio/tests/web-native-render-shot.test.mjs`：新增守卫「T-20 取消后看门狗已停：不再误判停滞、不二次销毁窗口」——判据是行为（取消后把时钟推过停滞阈值，窗口不得被二次销毁），不是源码里有没有 `clearInterval`；反向变异已证会红，且红的时候连「进程退不出去」的同一症状一起复现。
- 前一批（响度归一化 + 速查页）已单独提交 `ccefffbb7b`；本轮 1/2/3 在提交前需再跑一次全闸。

## 3. 验证与纪律

- 校验链：`corepack yarn build` → `corepack yarn typecheck` → `corepack yarn verify:loader` → `corepack yarn test:smoke`，本轮四项全 rc=0，全量 **4553 pass / 0 fail / 1m46s**。
- 反向变异：把 `param-fix-hints.ts` 的 `quality: "high"` 改成 `"ultra"`，新测试第 1 项变红（其余 5 项保持绿），还原后全绿。
- 测试入口只用 `yarn test:smoke`；本轮单独直连 `node --test` 只用于新增文件的快速迭代，不作为验收依据。
- 不 push、不碰运行时目录、不 kill Electron；commit 需用户明确批准。

## 4. 剩余项建议（不在本轮）

> **2026-12-04 校正（CV-500 · B5-5）**：`HyperFrames-skill全量引入方案-20261204.md` 已经把
> 9 份上游 skill 的**文本**只读归档进来（`skills/hyperframes-mechanics/vendor/hyperframes/`）
> 并写了 1 份自写适配器。**那是知识面的补齐，不是工具能力的补齐** —— 下表第 1/2/3 项
> 一项都没落地，三项仍是 ⏳。尤其不要因为「引入全量 skill」就写成「已对标」：归档进的是
> 上游的**说法**，我们的**实现**没变一个字节。

1. **SKILL.md 瘦身**（§1 #4，**仍 ⏳**）：把「审批语义 / 安全协议 / 工程卫生」之外的大段细则搬进分册，目标从 19KB 降到 8–10KB；保留路由表与硬契约。
   - 引入方案**不涉及**这一项：它只新增了一个 hidden 适配器 skill（11KB，自带路由表），总纲 `canvas-studio-creation/SKILL.md` 一个字没动。
2. **具名效果 registry**（§1 #5，**仍 ⏳**）：把 `list_templates` 的五判据从 manifest 扩到 HTML/CSS 具名效果，命中就给可复制骨架。
   - 引入方案只归档了上游的 `hyperframes-registry` 文本（结构可参考），**没有**建立本仓自己的具名效果索引，也没有可复制骨架。
3. **scaffold 直接 cp**（§1 #6，**仍 ⏳**）：给 `web_write_shot_html` 提供可直接复制的合规骨架（`data-canvas` / `data-shot-seconds` / `data-bind` / CSP 安全写法），减少每次自由发挥。
   - 引入方案写的是「读上游怎么做」，没有把骨架变成 `cp` 级事实。
4. **review 前置**：HyperFrames 在渲染前跑 `snapshot --review`；我们有 `qc_shot` 但只在成片后，需在交付前加一次「帧级自检」的硬闸。
   - 引入方案里 `snapshot` 已映射为「`web_preview_open` 拖帧 + `web_render_shot` 封面」，仍是**人看**，不是硬闸 —— 本项同样未落地。

