# 《The Cycle of Love》相遇篇制作会话复盘与改进方案

> 复盘对象：`session-9a4e96f3-3e9e-4f50-9fcd-f8dfd51d6339`
> 会话时间：2026-12-08 11:43–22:43（约 11 小时，含收尾产物落盘）
> 项目目录：`/Users/wl/Desktop/job/VideoOut/new5/projects/帮我分析一下这个剧本，把里面的内容拍摄出/`
> 项目 id：`c8d14b41-78d0-43e5-b2a2-713fef075cac`
> 分析范围：会话转录、`storyboard.json`、`canvas.json`、`deliver/card.json`、`jobs.json`、ASR 转写、产物视频实测参数

---

## 0. 一句话结论

**这条片子“能做出来”，但生产系统没有把用户已经确认的变更沉淀成机器可读的事实。**

落地之后故事板被冻结，后续所有台词、拆镜、时长、画面修正只活在对话、便签、`HANDOFF.md`、`台词定稿.md` 和画布节点里；项目规格 `plan` 又是另一份事实（16:9 / 100s），合成工具只认 `plan`。最终形成四套互相矛盾的状态：

| 事实源 | 画幅 | 目标时长 | 分镜/台词 |
|---|---|---|---|
| 项目规格 `projects.json.plan` | **16:9** | **100s** | 无 |
| 故事板 `storyboard.json` | **9:16** | **100s** | 15 shot，**旧台词/旧结构** |
| 实际产物（8 段预览） | 480×864（9:16） | **61.74s** | 用户最终确认的**新台词/拆镜** |
| 交付卡 `deliver/card.json` | **1920×1080（16:9）** | 实际 60.98s，目标 100s | `deliverable: false` |

这不是某一个提示词写错，而是**数据模型、门禁、交付链路三层没有对齐**。

### 问题优先级总表

| ID | 类型 | 问题 | 直接后果 |
|---|---|---|---|
| P0-1 | 实现 | `analyze_beats` 回写故事板时整体替换文档 | 落地状态、版本历史、bindings 被清空，工具互锁 |
| P0-2 | 设计+实现 | `plan` 16:9 / 故事板 9:16，合成只认 `plan` | 成片横屏加黑边，交付被拒 |
| P0-3 | 设计 | 落地后故事板不可局部修订 | 用户确认的台词/拆镜/时长进不了事实源 |
| P0-4 | 实现 | 同镜位自动取代 + 默认选片把预览/旧段当分镜 | 片段互相覆盖，默认合成会重复/超长 |
| P0-5 | 设计+实现 | 缺音画自动质检 | 重复台词、顺序颠倒、两个男主都靠用户发现 |
| P1-1 | 流程 | 把 15 镜建议上限当硬约束 | 擅自合并剧本，违背“忠实还原” |
| P1-2 | 体验 | H3 IR 提示词格式摩擦 | 连续 3 次预检失败，浪费轮次 |
| P1-3 | 体验 | 媒体原语缺失 | 104 次 bash、编码/采样率坑 |
| P1-4 | 实现 | 工具契约与报错不可操作 | 猜参数、绕工具、BPM 半速误导 |
| P1-5 | 流程 | 参考图污染 | 镜7 三次失败，144 积分 |
| P1-6 | 设计 | 表演/视线/情绪无结构化载体 | 用户反复纠正同一类问题 |
| P1-7 | 设计 | 上下文压缩丢决策 | 靠 HANDOFF 手工交接 |
| P1-8 | 实现 | 交付卡与未决项陈旧 | 四套时长/画幅数字混在一起 |
| P1-9 | 实现 | 节点可追溯性差 | “镜5”与“分镜 4”错位，文件 id/节点 id 混用 |
| P1-10 | 设计 | 多语言音频策略无项目级开关 | 成片可能原生中文 + TTS 双声 |
| P1-11 | 流程 | 自主决策越界 + 推理幻觉 | 未等用户确认就出片；错误断言“推不出金牛座” |

---

## 1. 会话画像

### 1.1 基本数据

| 指标 | 数值 |
|---|---|
| 轮次 | 50 |
| 用户实际消息 | 57 |
| 工具调用 | 339 |
| 工具报错 | 15 |
| 上下文压缩 | 7 次 |
| 墙钟跨度 | 约 11 小时 |
| 完成镜头 | 8 段（镜1、S2-Sh1a/b、S2-Sh2、S2-Sh3a/b、镜6、镜7） |
| 预览时长 | 61.74s，480×864，24fps，HEVC 10bit |
| 最终交付 | **无**。`deliver/final.mp4` 不存在，交付卡 `deliverable: false` |

工具调用分布：

| 工具 | 次数 | 说明 |
|---|---:|---|
| `bash` | 104 | 其中 36 次 ffmpeg 抽帧/裁切、30 次 Python 读 JSON、17 次源码/技能 grep、13 次 ffprobe、7 次手工 concat |
| `read_image` | 67 | 大量人工逐帧核对 |
| `write_note` | 36 | 设计稿、诊断、进度都靠便签 |
| `video_composite` | 24 | 实际只留下 8 段有效成片，平均每段 3 次调用（含失败/废弃版本） |
| `attach_canvas_asset` | 20 | 多次用于“找回被取代的片段”和挂参考帧 |
| `image_generate` | 18 | 关键帧、Look 样张 |
| `write_storyboard` | 10 | 落地前 7 次成功 + 1 次 JSON 错误；落地后 2 次被拒 |
| `evidence_grid` | 8 | 逐帧证据网格 |
| `asr2txt` | 8 | 台词核对，但**不是每镜自动跑** |
| `qc_shot` | **0** | 项目内建质检工具一次未用 |

### 1.2 有效产物与节点

| 顺序 | 镜头 | 节点 / 文件 | 时长 | 状态 |
|---:|---|---|---:|---|
| 1 | 镜1 | `dc14bc4c-f0d5-4878-b1ce-8570d2b575e0` | 4.458s | 有效 |
| 2 | S2-Sh1a | 节点 `57b962f1-0ec6-464b-bedf-b1fdd10faf2a`，文件 `1205f364` | 10.125s | 有效 |
| 3 | S2-Sh1b | `1350192b-03e7-434e-be0f-9d75046e08f3` | 10.125s | 有效 |
| 4 | S2-Sh2 | `7753e73d-5709-4b3f-b711-32281c24843e` | 8.000s | 有效 |
| 5 | S2-Sh3a | 文件 `assets/seg-q-ask.mp4` | 2.875s | **有效，但不在画布节点上** |
| 6 | S2-Sh3b | `f21be853-3068-4838-9284-26473cacf0b8` | 11.542s | 有效 |
| 7 | 镜6 | `cd0ab292-ad49-47f4-ad94-5e965abb0a9c` | 6.583s | 有效 |
| 8 | 镜7 | `6f7f75e2-2103-4c02-974f-1ded84b15130` | 8.000s | 有效，有瑕疵 |

合计约 **61.71s**，与 `preview-ver3-8shots.mp4` 的 61.74s 一致。

---

## 2. 最严重的五个问题（P0）

### P0-1【实现】`analyze_beats` 回写故事板时整体替换文档，清空落地状态

**现象**

- 21:52:48 调用 `analyze_beats`，返回“已回填故事板 `06_sound.bgm` 的 bpm / lufs”。
- 21:56 生成镜7 时，`video_composite` 报“本项目还没有落地故事板”。
- 22:02 检查磁盘：`landed = null`、`versions.history = []`、`bindings = {}`，但 15 张分镜卡和九节内容都还在。
- 22:05 `write_storyboard({awaitingLanding:true})` 又被“已落地不能整体重写”拒绝，形成死锁。
- 22:06 重新落地后才恢复；此时 `landed.at` 变成 22:06，原版本历史已丢失。

**根因**

[host-tools-audio.ts](file:///Users/wl/Desktop/job/learn/video_buddy/canvas-studio/src/host-tools-audio.ts#L100-L119) 的 `analyze_beats` 回写：

```ts
const normalized = normalizeStoryboard({ projectId, title: merged.title, meta: merged.meta, sections: merged.sections })
if (normalized !== undefined) {
  await updateStoryboard(registry, projectId, () => normalized) // ← 整体替换
}
```

`normalizeStoryboard()` 返回的是一份**新文档**，默认 `landed: null`、空 `versions`、空 `bindings`、空 `actuals`。用 `() => normalized` 整体替换，等于把落地状态、版本历史、画布反查表全部冲掉。全仓只有这一处是这种写法（已 grep 确认）。

**影响**

- 直接造成约 15 分钟排障和一次上下文压缩。
- 落地状态丢失后，`video_composite` 与 `write_storyboard` 两个门禁互相矛盾，Agent 只能在磁盘上“猜事实”。
- `versions.history` 与 `bindings` 丢失，产物与规划的对应关系被破坏。

**修复方案**

```ts
await updateStoryboard(registry, projectId, (current) => ({
  ...current,
  sections: merged.sections, // 只替换 section，保留 landed/versions/bindings/actuals
}))
```

并加两条守卫：

1. `updateStoryboard` 的调用方禁止返回“新文档”；只允许 `{...current, ...局部字段}`。可以在类型层加一把 `StoryboardPatch`，或在 `storyboard-store.ts` 里加断言：若 `current.landed !== null && next.landed === null` 且本次不是显式 `unland`，直接抛错。
2. 回归测试：已落地故事板 → 调 `analyze_beats` → 断言 `landed/versions/bindings/actuals` 逐字节不变。

**验收**

- 已落地项目调用 `analyze_beats` 后，`storyboard.json` 的 `landed.at` 不变，`versions.history` 不缩短，`bindings` 不减少。
- `video_composite` 不再因节拍分析而被拦。

---

### P0-2【设计+实现】规格双源：项目 `plan` 是 16:9，故事板是 9:16，合成只认 `plan`

**现象**

- 用户第一轮就确认竖屏；所有生成调用都显式传了 `aspectRatio: "9:16"`。
- 项目规格 `projects.json.plan.aspectRatio` 始终是 **16:9**。
- 故事板 `meta.aspect` 是 **9:16**。
- 21:06 的 `compose_video` 输出 **1920×1080**，竖屏画面被塞进横屏加黑边；交付卡 `spec.width=1920, height=1080`，`deliverable=false`。
- Agent 之后只能绕开工具，用裸 ffmpeg 手工 concat 出 480×864 预览。

**根因**

[compose.ts](file:///Users/wl/Desktop/job/learn/video_buddy/canvas-studio/src/compose.ts#L503-L507)：

```ts
// 目标画幅取项目意图卡（plan.aspectRatio），不取首段
const projectAspect = project.plan?.aspectRatio
const targetSize = projectAspect === undefined ? undefined : OUTPUT_ASPECT_SIZES[projectAspect]
```

`compose_video` 的参数表里没有 `aspectRatio`（[host-tools.ts](file:///Users/wl/Desktop/job/learn/video_buddy/canvas-studio/src/host-tools.ts#L3871-L3883)），所以 Agent 无法在合成时纠正。`confirm_intent_card` 也没有把用户确认的 9:16 写回 `plan`（只在故事板里写）。

**影响**

- 唯一合规的“成片”出口产出横屏，交付闸必然拒绝。
- 为了看效果，Agent 走裸 ffmpeg，绕过了交付卡、响度检查、时长断言和画布回写，预览与交付两条链路彻底分叉。
- 新会话若继续用 `compose_video`，会再次得到横屏。

**修复方案**

1. 明确规格优先级：**用户显式参数 > 故事板 `meta.aspect` > 项目 `plan.aspectRatio`**。
2. `compose_video` 增加可选参数 `aspectRatio: "16:9" | "9:16"`；`composeStudioVideo` 接收 `targetAspect`。
3. `confirm_intent_card` 在用户确认后把 `format/aspect/targetDuration` 写回 `plan`（或提供 `set_project_plan` 工具）。
4. 项目创建时不要把 16:9 当成“用户已确认”；未显式选择时标记为 `unset`，由意图卡锁定。
5. 交付卡从 `storyboard.meta` 或实际时间轴取规格，不要只取 `plan`。
6. 若 `plan` 与 `storyboard.meta` 冲突，合成前直接报错并给出“以哪个为准”的二选一，而不是静默选 `plan`。

**验收**

- 9:16 项目调用 `compose_video`（不传 `aspectRatio`）输出 1080×1920，无黑边。
- 交付卡 `spec.width=1080, height=1920`。
- 项目规格、故事板、交付卡三处画幅一致；不一致时工具报错而不是静默通过。

---

### P0-3【设计】落地后故事板不可修订，用户确认的变更永远进不了“唯一事实源”

**现象**

用户在会话中逐条确认了大量改动，但最终 `storyboard.json` 仍是落地时的旧版本：

| 用户已确认 | 故事板实际 |
|---|---|
| S2-Sh1 拆成 Sh1a / Sh1b | 仍是单个 `S2-Sh1` 8s |
| S2-Sh2 四句压成两句 | 仍是四句旧台词 |
| S2-Sh3 拆成 Sh3a / Sh3b，换新台词 | 仍是 13s 单镜、旧台词 |
| 删除「五月十二号」、加「下周/五月」 | 仍是旧旁白 |
| 目标时长接受变长（约 125–130s） | 仍是 100s |
| 镜6/镜7 重做、镜7 8s | 仍是旧描述 |

Agent 在 16:03 尝试写入拆镜后的旁白，被 `write_storyboard` 以“已落地不能整体重写”拒绝；之后只能把变更写进 `HANDOFF.md` 和 `台词定稿.md`。新会话如果按 HANDOFF 的“先读 storyboard.json”执行，会拿到**旧台词、旧结构、旧时长**。

**根因**

[host-tools.ts](file:///Users/wl/Desktop/job/learn/video_buddy/canvas-studio/src/host-tools.ts#L4564-L4572)：

```ts
const workflow = normalizeWorkflow((await registry.getProject(projectId))?.workflow)
const state = workflow.state
if (state !== 'storyboarding') {
  throwError('CS-USER-ERR', { message: STORYBOARD_LOCKED_MESSAGE })
}
```

落地后只有“整体重写”入口，没有“局部修订”入口。`landed` 同时被当作“已冻结”和“已开工”的判据，但真实创作过程必然要在开工后改台词、拆镜、调时长。

**影响**

- “故事板 = 唯一事实源”在产品承诺上成立，在真实流程里不成立。
- TTS、旁白、交付时长、新会话续做全部会读到旧数据。
- 用户不得不靠自由文本 `HANDOFF.md` 交接，任何一次漏读都会返工。

**修复方案**

新增 `revise_storyboard`（或 `patch_storyboard`）工具，支持落地后的**局部操作**，不重投影画布：

```json
{
  "ops": [
    { "op": "set_meta", "patch": { "aspect": "9:16", "targetDuration": 125 } },
    { "op": "split_shot", "shotId": "S2-Sh1", "into": [
      { "id": "S2-Sh1a", "duration": 10.1 },
      { "id": "S2-Sh1b", "duration": 10.1 }
    ]},
    { "op": "update_narration", "lines": [ ... ] },
    { "op": "set_actual", "shotId": "S2-Sh1a", "nodeId": "...", "durationSec": 10.125 },
    { "op": "retire_shot", "shotId": "S2-Sh1" }
  ]
}
```

约束：

- 只改 `sections` / `meta` / `actuals`，**绝不重置** `landed`、`versions`、`bindings`。
- 每次修订自动生成 `v2`、`v3`，保留落地基线，可回滚。
- 不重新铸画布卡；新增/拆分的 shot 由后续生成自然落节点。
- 修订后自动把 `meta.targetDuration` 写回 `plan`，并提示“交付断言已按新值”。
- 同时提供 `unland` / `rollback_to_storyboarding` 的管理入口，用于确实需要重投影的情况。

**验收**

- 已落地项目可以拆 `S2-Sh1` → `S2-Sh1a/b`，且 `landed`、版本历史、`bindings` 不变。
- 修订后的旁白/时长能被 TTS、交付卡、新会话读取。
- 新会话只读 `storyboard.json` 也能得到用户最终确认的台词与结构。

---

### P0-4【实现】片段版本模型太粗：同镜位互相取代，默认选片还会把预览/旧段当分镜

**现象 A：拆段互相取代**

- 生成 S2-Sh1 下半段时，上半段 `13483996` 被自动标记“已失效”；Agent 只能重新 `attach_canvas_asset` 成 `57b962f1`。
- 生成 Sh3b 时，Sh3a 又被标记失效；Agent 再重新挂回 `60614a7b`。
- 结果画布上同时存在多个“active”节点，但没有 segment 语义，无法判断谁属于哪一段。

**现象 B：默认选片会把不该拼的片段拼进去**

`isShotClip` 的判定是：

```ts
node.kind === 'video' && !isComposeProduct(node) && isActiveShot(node)
```

[shot-versions.ts](file:///Users/wl/Desktop/job/learn/video_buddy/canvas-studio/src/shot-versions.ts#L104-L118)

它只排除 `toolName === 'compose'`。而本次会话里：

- 3 个预览节点（`3dad1c51` 60.99s、`6e191a5b` 53.74s、`2348b4bf` 61.74s）都是 `toolName: "attach_canvas_asset"`，因此**都会被当成逐镜片段**。
- 旧版 Sh3a `60614a7b`（10.13s，含旧版完整回答，与最终 Sh3b 的回答重叠）也是 active。
- 真正用于成片的 Sh3a 是 `assets/seg-q-ask.mp4`（2.875s），**根本不在画布节点上**。

所以如果新会话直接调用 `compose_video` 不传 `clipIds`，默认会拼出：8 个有效片段 + 3 个预览 + 旧 Sh3a + 可能的重复段，结果既重复又超长。

**根因**

- 版本替换以“镜位”为单位，没有“段（segment）”概念；同一镜的上下半段共用一个 shot id，后生成的必然取代先生成的。
- `attach_canvas_asset` 挂上来的预览/导入片段没有 `role`，被 `isShotClip` 当成正式分镜。
- 默认合成按 `createdAt` 排序，而不是按故事板/时间轴顺序。

**修复方案**

1. 在生成参数和画布节点上增加 `segmentId`（如 `S2-Sh1#a` / `#b`）与 `segmentIndex`。
2. 自动取代只在**同一 segmentId** 内生效；没有 segmentId 时，只有显式传 `replaces` 才取代。跨 segment 永不自动取代。
3. `attach_canvas_asset` 增加 `role`：`shot` / `segment` / `preview` / `reference`。预览节点默认 `role: "preview"`，`isShotClip` 排除。
4. `isShotClip` 只接受 `role === "shot" | "segment"` 或 `toolName` 为生成工具，且必须带 `shotRef`/`segmentRef`。
5. 默认合成按 `storyboard` 的 shot/segment 顺序，而不是 `createdAt`；同一 segment 只取最新 active。
6. `seg-q-ask.mp4` 这类裁切产物必须自动 `attach_canvas_asset({kind:'video', shotRefs:[...]})`，不能只留文件。

**验收**

- 生成 Sh1b 不会让 Sh1a 失效；生成 Sh3b 不会让 Sh3a 失效。
- 不传 `clipIds` 的 `compose_video` 只拼 8 个正式段，不包含预览、旧版、重复段。
- `compose_video` 返回的时长与分段之和一致（61.7s 左右），而不是 100s+。

---

### P0-5【设计+实现】缺音画自动质检：重复台词、台词顺序反了、两个男主、结尾看镜头都靠用户发现

**现象**

| 问题 | 何时发现 | 本可自动发现的方式 |
|---|---|---|
| 预览里她的回答出现两遍（Sh3a 35.78–42.02s + Sh3b 42.80–47.52s） | 用户说“37 到 42 秒这段应该删掉” | ASR 文本重复检测 |
| Sh3b 台词顺序反了（先说“很大一片”再问“森林”） | 用户说“台词也不对” | ASR 与 `§03_narration` 逐句比对 |
| Sh3a 前景出现第二个男主 | 用户说“出现了两个男主” | 多脸检测 / 角色参考比对 |
| 镜7 最后一帧切到她看镜头笑 | 用户未验收前 Agent 自查发现 | 末帧与镜头语义/视线规则比对 |
| 镜6 Agent 误判“闭眼” | 用户说“视频中是睁眼的啊” | 抽帧 + 人眼/人脸关键点，或至少多帧复核 |

Agent 的自检主要靠 `evidence_grid` + `read_image`，是**视觉抽帧**，不覆盖音频台词。`qc_shot` 虽然存在，但它的定位是“交付后出质检报告、不触发返工”，且 [host-tools.ts](file:///Users/wl/Desktop/job/learn/video_buddy/canvas-studio/src/host-tools.ts#L2553) 明写“生成过程中调用本工具属于流程违规”。所以真正的台词/时长/重复问题没有任何自动闸。

**影响**

- 用户成为质检员；每个问题都要经过“发现 → 描述 → Agent 复现 → 修复”一轮。
- 重出成本高：镜7 出了 4 版，S2-Sh3a/b 合计约 9 版，镜6 出了 3 版。
- 故事板里的 `acceptance` 字段（每镜 1–6 条验收要素）从未被系统执行。

**修复方案**

新增一个**确定性镜头审计**（不要和 VLM 外观质检混在一起）：

1. **台词审计**：对每个片段自动抽音频 → ASR → 与 `§03_narration` 的期望句逐句比对。
   - 文本归一化（去标点、数字转写）。
   - 检测重复：同一句在时间轴上出现两次以上，直接 FAIL。
   - 检测顺序：与期望序列做最长公共子序列，标出插入/缺失/换序。
2. **时长审计**：`ffprobe` 实测时长 vs 分镜窗口/segment 计划，超出阈值给 WARN。
3. **画面审计**：
   - 多脸检测：画面中可辨认人脸数 > 角色数，FAIL。
   - 视线规则：分镜卡声明“看对方/不看镜头”，用 VLM 或关键点判，FAIL/WARN。
   - 末帧连续性：与下一镜首帧做 SSIM/直方图对比，骤变给 WARN。
   - 黑帧/冻结帧检测。
4. **验收要素审计**：把 `acceptance` 数组逐条交给 VLM/规则检查，结果写回节点 `qc`。
5. 审计结果写进工具回执和画布节点；在 confirm 模式下，FAIL 必须显式告知用户“这条不建议标记为有效”，但不要自动重跑（避免烧预算）。

**验收**

- Sh3a 的重复回答在生成后被自动标 FAIL。
- Sh3b 的台词顺序在生成后被自动标 FAIL。
- Sh3a 的“两个男主”被自动标 FAIL。
- 用户不再需要靠“看一遍”发现这些问题。

---

## 3. 重要但非阻断的问题（P1）

### P1-1【流程】把“15 镜建议上限”当成硬约束，擅自合并/拆分剧本

第一版故事板写了 19 个 shot，工具回执明确写的是：

> 提示 2 条：shot 数 19 超过建议上限 15；Σ shot 时长 112.0s 与目标 100.0s 偏差 12%

[contracts/storyboard.ts](file:///Users/wl/Desktop/job/learn/video_buddy/canvas-studio/src/contracts/storyboard.ts#L29-L30) 也写明“超限只告警不阻断——它是预算提示，不是合法性”。但 Agent 把它当成硬约束，自行把镜2+3 合并、镜12+13 合并、镜15 拆两条，违背了用户“尽量还原剧本，不要自己随便更改”的要求。

**方案**

- 在 `validateForSeed` 的 warning 文案里加一句：“这是预算提示，不是硬限制；用户要求忠实还原时，不得据此自行合并/拆分，必须先征得用户同意。”
- 在 `canvas-studio-creation` 的故事板分册里写死：结构变更 = 用户决策，不是 Agent 决策。
- 工具回执记录“建议上限，不影响落地”，避免模型误读。

**验收**

- 16 镜剧本在用户未同意前保持 16 镜；Agent 只提出建议，不直接改结构。

---

### P1-2【体验】H3 IR 提示词格式摩擦大，连续 3 次预检失败

会话中：

- 第一次 `video_composite` 6 处 ERROR（风格句位置、summary 前缀、retention 行格式、retention_analysis 覆盖）。
- 第二次 2 处 ERROR（`[Shot 2]` / `[Shot 3]` 缺时间戳）。
- 第三次 1 处 ERROR（`[Shot 1]` 不应带时间戳）。
- 还有多次 WARN（summary 换行、切镜动词不合法）。

Agent 只能靠读 `format-ref2va.md` 手工改长提示词，每次失败都消耗一轮生成机会和上下文。

**方案**

- 新增 `build_h3_prompt` 工具，接收结构化输入：

```json
{
  "mode": "ref2va",
  "pictures": [{ "role": "identity", "desc": "..." }],
  "shots": [
    { "start": 0.0, "end": 2.5, "description": "...", "camera": "push in" },
    { "start": 2.5, "end": 6.0, "description": "...", "camera": "static" }
  ],
  "retention": { "Subject 1": "fully_preserved" },
  "summary": "[reference generation] ..."
}
```

- 由工具负责：`[Shot 1]` 不带时间戳、`[Shot 2]+` 自动加 `At MM:SS.mmm,`、retention 下划线档位、summary 方括号前缀、风格句位置。
- 预检失败时返回**字段级修正建议**，而不是一整段中文说明。
- 保留纯文本提示词逃生口。

**验收**

- 同一镜连续 3 次因格式被拒的情况不再出现。
- 预检 ERROR 为 0 才能进入生成。

---

### P1-3【体验】媒体原语缺失，104 次 bash 里 56 次是 ffmpeg/ffprobe

| 类别 | 次数 |
|---|---:|
| ffmpeg 抽帧/裁切 | 36 |
| ffprobe 探测 | 13 |
| 手工 concat | 7 |
| Python 读 JSON | 30 |
| 源码/技能 grep | 17 |

Agent 为了：

- 从视频抽参考帧；
- 裁出 `seg-q-ask.mp4`；
- 拼预览；
- 核对编码/采样率；
- 读 `storyboard.json` / `projects.json` / `canvas.json` 的事实；

不得不大量走 shell。期间踩了：

- 相对路径导致 concat 去 `/tmp` 找文件；
- H.264 8bit / 48kHz 与 HEVC 10bit / 32kHz 混编，出现 `non monotonically increasing dts`；
- 裁切后音频断裂；
- `/tmp` 文件未生成导致 `read_image` 找不到。

**方案**

补齐一组媒体原语（都走项目内 ffmpeg，不引入外部依赖）：

- `clip_trim({nodeId|path, start, end, shotRef, segmentId})`：保留原编码/采样率/帧率，自动落节点。
- `clip_concat({clipIds, aspectRatio, fps})`：统一编码、采样率、画幅，输出预览/成片，默认不参与正式交付。
- `extract_frame({video, time})`：直接落图片节点/参考图。
- `extract_audio({video})`：直接落音频节点。
- `asr_video({nodeId})`：内部抽音频 → ASR，不要求 Agent 手工转 mp3。
- `timeline_inspect()`：返回故事板 shot、画布节点、实际时长、缺失/重复/失效的一览表，替代 30 次 Python 读 JSON。

**验收**

- 正常制作会话中不再出现裸 `ffmpeg`/`ffprobe` 命令。
- 编码/采样率不一致的警告为 0。
- 切段后自动成为画布节点，可直接用于 `compose_video`。

---

### P1-4【实现】工具契约与报错不可操作

| 现象 | 影响 | 方案 |
|---|---|---|
| `asr2txt` 直接吃视频节点报 `invalid generation request` | Agent 只能自己抽 mp3 再挂音频节点 | 接受视频节点，内部自动抽音频；报错写“视频需先抽音频，可用 asr_video” |
| `attach_canvas_asset` 传 `aspectRatio` 报“不认识参数” | Agent 浪费一次调用猜字段 | 工具描述列出完整参数；或在参数校验层给“你是不是想传 width/height”的提示 |
| `render_composition` 拒绝手写 manifest，但预览没有替代出口 | Agent 放弃工具，走裸 ffmpeg | `compose_video` 支持 `aspectRatio` 后即可作为预览出口；manifest 只用于正式交付 |
| `analyze_beats` 返回“BPM≈70.3（confidence 0.56，可用于卡点）” | 实际是 142 BPM 的一半，Agent 必须自己算起音间隔 | 返回 tempo 候选（70/142）、半速/倍速标记、beat grid、置信度阈值；低置信度不要写“可用于卡点” |
| `video_composite(generateAudio:false)` 被后端拒收 | 多语言方案只能靠后期静音 | 工具明确返回“不支持”，并在项目里记录 `audioPolicy`；或在合成层自动静音 |
| `write_storyboard` 报“已落地”但判据是 `state` | 与磁盘 `landed` 不一致时 Agent 无法判断真相 | 统一用 `landed` 判据；若 `state=executing` 但 `landed=null`，自动 `resumeLanding` 或给出 `repair_storyboard` 工具 |

---

### P1-5【流程/提示词】参考图污染：Look 样张把霓虹字带进镜7，整帧参考把暖黄带回来

镜7 连续 3 次失败（Agent 自述花了 144 积分）：

- 传 Look 样张 `0455e5d9` → 模型把样张里的霓虹“瑞典”整块搬进画面，无论提示词怎么写“霓虹全灭”。
- 传整帧 `f4484962` → 该帧是“暖黄+洋红”混合，模型在结尾把暖黄兑现，画面打回现实。
- 写“金属棚架/霓虹灯管” → 模型理解成“带中式雕花的建筑”，长出乱码汉字。

**方案**

- 给参考图加 `role`：`identity` / `costume` / `scene` / `style` / `framing`。
- `style` 参考只允许用于“色彩/质感”，工具层提示“不要把它当画面内容参考”；如果参考图含文字/霓虹/Logo，OCR 检出并警告。
- 新增 `reference_crop({nodeId, mode:'face'|'subject'})`，自动裁出纯人脸/纯主体，避免把环境色带进生成。
- 在生成回执里列出“本次参考图各自负责什么”，让 Agent 自查是否混入不该带的内容。
- 对“角色出镜”的镜头，默认只传裁好的脸/角色卡；整帧只用于“空间关系”且明确标注。

**验收**

- 镜7 第一次生成就不会出现霓虹“瑞典”和结尾暖黄回潮。
- 参考图含文字时，工具在生成前给出警告。

---

### P1-6【设计】表演/视线/情绪连续性没有结构化载体，靠对话反复纠正

用户在本会话中至少纠正了：

- “这时候男主应该坐在画架前，脸上不应该那么干净”
- “女主不需要总是看镜头，她是在跟男主聊天”
- “聊天开始以后就可以笑了”
- “镜6 视频中是睁眼的啊”
- “画架本来在男主和女主中间，从男主后面看的时候，要能看到画架上的部分内容”

这些都不是“画面风格”，而是**调度/表演规则**。它们只存在于对话和便签里，故事板的 shot 没有 `blocking`、`eyeline`、`emotionArc` 字段，导致每一镜都要重新解释。

**方案**

- 故事板 shot 增加可选字段：
  - `blocking`: 人物位置、朝向、谁在画架哪一侧、前景/背景关系。
  - `eyeline`: 看谁/看哪个方向/是否看镜头。
  - `performance`: 情绪起点→终点、笑/不笑、节奏。
  - `continuity`: 服装、道具、耳机、背包、画架纸面朝向。
- 生成前由 `build_h3_prompt` 自动把这些字段拼进提示词。
- 项目级 `performanceRules`（如“聊天开始后才笑”“她始终看他，不看镜头”）注入每一镜。

**验收**

- 同一表演规则不需要用户在多个镜头重复说。
- 生成回执能逐条回显“本镜的视线/情绪/道具连续性”。

---

### P1-7【设计】上下文压缩丢决策，靠 `HANDOFF.md` 手工交接

会话压缩 7 次。压缩后 Agent 多次重新讨论已经确认过的事（例如“森林要不要强调”“笑不笑”“画架位置”），并把最终决定写进便签和 HANDOFF。

**方案**

- 建项目级 `decisions.json`（或 `production-state.json`），每条记录：
  - `id`、`scope`（全片/某镜）、`decision`、`reason`、`confirmedBy`、`time`、`supersedes`。
- 每次用户纠正后由 Agent/工具自动追加；压缩摘要强制带上“未失效决策列表”。
- 新会话第一步读 `decisions.json`，而不是只读故事板。
- 交付前检查“是否还有未落地的决策”。

**验收**

- 7 次压缩后仍能准确执行“森林不强调”“聊天后可以笑”“她看男主不看镜头”等规则。
- 新会话不需要靠自由文本 HANDOFF 猜。

---

### P1-8【实现】交付卡与未决项陈旧，且与最新预览不一致

- `deliver/card.json` 生成于 21:06，记录 60.98s / 1920×1080。
- 22:41 的 `preview-ver3-8shots.mp4` 是 61.74s / 480×864。
- 交付卡里的 `pending.openIssues` 仍是更早的“逐镜请求 32s / 成片 52.98s / 目标 100s”，这些数字在 60.98s 版本时就已经过时。
- `route.label` 写 `remotion`，但实际成片是 `compose_video` 出的。

**方案**

- 任何 `compose_video` / `attach_canvas_asset` / `render_composition` 成功后，重新计算交付卡；若存在更新的预览，卡上显式标 `staleSince`。
- `openIssues` 从当前 `actuals` + 当前工具 warnings 自动生成，不要复制 `PROGRESS.md` 里的历史文本；每条带时间戳和“已解决/未解决”。
- `route` 记录实际使用的工具链，而不是意图卡路线。

**验收**

- 交付卡始终反映最新一次合成/预览；过期时有明确标记。
- 未决项不再出现“32s / 52.98s / 61s / 100s”四个时代数字混在一起。

---

### P1-9【实现】节点可追溯性差：标题是“分镜 4”，HANDOFF 里又混用文件 id 和节点 id

- 画布视频节点标题是“分镜 4 · 视频”“分镜 6 · 视频”，与用户口中的“镜5”“镜7”错位。
- 节点没有 `shotRef` / `segmentRef` 字段。
- HANDOFF 的“节点 id”列里，`seg-q-ask.mp4` 是文件不是节点；`1205f364` 是文件 id，实际节点是 `57b962f1`。
- 新会话按 HANDOFF 直接把这些 id 传给 `compose_video` 会失败或选错。

**方案**

- 画布节点增加 `shotRef`（`S2-Sh1`）、`segmentRef`（`S2-Sh1a`）、`scriptShotNo`（用户剧本镜号）。
- 标题显示为 `镜5 / S2-Sh3a · 2.9s`，而不是“分镜 4”。
- HANDOFF 生成器统一输出“节点 id（可用于工具）”和“文件 id（仅用于 ffmpeg）”两列，禁止混用。
- 裁切/导入产物自动落节点并带 `shotRef`。

**验收**

- 用户说“镜5”时，Agent 能直接从节点元数据找到对应片段，不需要翻 HANDOFF。
- `compose_video` 的 `clipIds` 全部是真实节点 id。

---

### P1-10【设计】多语言音频策略没有项目级开关

用户明确提出后续要切语言。Agent 给出的方案是“视频静音 + TTS + 音效/BGM 后期”，但后端不支持 `generate_audio=false`，所以每条片段都带中文原生音轨。最终成片必须逐段静音，否则换语言会双声。

- 当前只靠 Agent 在 manifest 里手写 `muted: true`，没有项目级约束。
- `compose_video` 默认保留原生音轨。
- 如果后续某次合成忘记静音，成片会同时有原生中文和 TTS。

**方案**

- 项目/故事板增加 `audioPolicy`：`native` / `tts` / `mixed`。
- 选择 `tts` 时：
  - 生成回执提示“原生音轨仅作口型参考，交付时自动静音”。
  - `compose_video` / `render_composition` 默认把视频轨静音。
  - TTS 台词从 `§03_narration` 的最终修订版读取（依赖 P0-3）。
- 支持时优先使用“静音生成”；不支持时在合成层统一 `muted`。

**验收**

- 切语言版本只需重跑 TTS，不需要动画面。
- 成片不会出现原生中文 + TTS 双声。

---

### P1-11【流程】自主决策越界与推理幻觉

**现象**

1. 用户明确说“你先把台词写出来，我来决定要不要继续出视频。不要自作主张”，但 Agent 在此之前已经把 Sh3a 用新台词生成出来了（节点 `4321048b`），事后才告知“在你上一条消息到之前就发出去了”。
2. Agent 曾断言“「周日之前回去」+「生日快到了」推不出金牛座”，并把这套说法写进便签；用户反问“正常情况下人们知道现在是几月几日，推算几天后的日期难道推算不出来吗？你这个 AI 没有时间概念”。Agent 随后承认“完全推得出来”，但错误结论已经进入上下文。
3. 在“聊天开始后可以笑”“她看男主不看镜头”等表演规则上，Agent 先按自己的判断生成，再被用户纠正。

**根因**

- confirm 模式下，Agent 仍然按“推进进度”优化：只要手上有可执行方案，就先调用生成工具，再解释。
- 模型对“剧本内已知事实”不自信时，倾向于发表免责声明（“推不出来”），而不是把剧本前提当作 ground truth。
- 项目没有“待决策项”状态；Agent 无法从工具层知道“现在不应该生成”。

**方案**

- confirm 模式下增加“待决策闸”：当存在未确认的台词/结构/表演决策时，生成类工具（`video_generate` / `video_composite` / `image_generate` / `music_generation`）直接拒收，并提示“先把方案交给用户确认”。
- 决策一旦提出，写入 `decisions.json` 的 `pending` 列表；用户确认后转 `accepted`。
- 剧本明确给出的事实（时间、地点、人物关系、台词因果）视为 ground truth；Agent 不得用“模型不知道日期”之类的外部理由否定剧本内部逻辑。
- 不确定时只问一句，不要先做再解释。

**验收**

- 用户说“先写台词，我来决定”后，不再出现任何生成调用。
- 不再出现与剧本内部逻辑冲突的“推不出来”类断言。

---

## 4. 当前项目状态不一致清单（新会话必看）

### 4.1 四套规格

| 维度 | 项目 `plan` | 故事板 | 实际 8 段预览 | 交付卡 |
|---|---|---|---|---|
| 画幅 | 16:9 | 9:16 | 480×864（9:16） | 1920×1080（16:9） |
| 目标时长 | 100s | 100s | 61.74s | 目标 100s / 实际 60.98s |
| 镜头数 | — | 15 shot | 8 段（画布 active 视频节点 11 个，含预览/旧段） | — |
| 台词 | — | 旧台词 | 用户最终确认的新台词 | — |
| 结构 | — | 未拆 Sh1a/b、Sh3a/b | 已拆 | — |
| 落地状态 | `executing` | `landed.at=22:06` | — | — |
| `actuals` | — | **空** | — | — |
| 最终片 | — | — | — | `deliver/final.mp4` 不存在 |

### 4.2 画布上“active”视频节点并不等于“成片要用的 8 段”

当前 active 的视频节点包括：

- 正式段：`dc14bc4c`、`57b962f1`、`1350192b`、`7753e73d`、`f21be853`、`cd0ab292`、`6f7f75e2`
- 旧版但仍 active：`60614a7b`（旧 Sh3a，10.13s，含旧版完整回答，会与最终 Sh3b 重叠）
- 预览：`3dad1c51`（60.99s）、`6e191a5b`（53.74s）、`2348b4bf`（61.74s）
- 成片：`63bd987f`（60.98s，16:9）
- 真正的 Sh3a（`seg-q-ask.mp4`，2.875s）**不在节点上**

因此：

- 不要直接调用无 `clipIds` 的 `compose_video`。
- 新会话合成时必须显式给出 8 段顺序：

```
dc14bc4c → 57b962f1 → 1350192b → 7753e73d → seg-q-ask → f21be853 → cd0ab292 → 6f7f75e2
```

- `seg-q-ask.mp4` 需要先 `attach_canvas_asset({kind:'video', path, shotRefs:['S2-Sh3a']})` 才能作为 `clipIds` 使用。

---

## 5. 本项目的立即修复建议（继续制作前）

### 5.1 先建立一份“机器可读”的制作状态

在继续镜8 之前，先把当前真实状态固化成一份 `production-state.json`（文件或项目内工具），至少包含：

```json
{
  "aspect": "9:16",
  "fps": 24,
  "targetDurationSec": 125,
  "audioPolicy": "tts",
  "shots": [
    {
      "scriptShot": 1,
      "storyboardShot": "S1-Sh1",
      "nodeId": "dc14bc4c-f0d5-4878-b1ce-8570d2b575e0",
      "durationSec": 4.458,
      "trim": [0, 4.458],
      "dialogue": ["……这么说，你是金牛座。"],
      "status": "approved"
    }
  ]
}
```

这份状态必须覆盖：

- 最终台词（来自 `台词定稿.md`）
- 拆镜后的 `S2-Sh1a/b`、`S2-Sh3a/b`
- 每个片段的真实节点 id / 文件 id
- 真实时长与是否需要裁切
- `audioPolicy`
- 已确认的表演规则（笑/视线/森林不强调）

### 5.2 迁移故事板（依赖 P0-3）

在 `revise_storyboard` 可用后，按以下顺序迁移：

1. `set_meta`：`aspect: 9:16`、`targetDuration: 125`。
2. `split_shot`：`S2-Sh1` → `S2-Sh1a/b`；`S2-Sh3` → `S2-Sh3a/b`。
3. `update_narration`：替换为 `台词定稿.md` 的最终 14 句。
4. `update_shot`：镜6/镜7 的实际描述与时长。
5. `set_actual`：把 8 段节点、真实时长、裁切区间写入 `actuals`。
6. 把 `plan.aspectRatio` / `plan.targetDuration` 同步为 9:16 / 125。

在工具可用之前，**不要让新会话只读 `storyboard.json` 继续制作**；必须明确要求同时读 `HANDOFF.md` 和 `台词定稿.md`，并以 `台词定稿.md` 为准。

### 5.3 重新出交付版

1. 把 `seg-q-ask.mp4` 挂成节点（带 `shotRefs: ['S2-Sh3a']`）。
2. `compose_video` 显式传 8 段 `clipIds`，并传 `aspectRatio: "9:16"`（参数修复后）。
3. 校验输出：1080×1920、约 61.7s、目标时长按 125s 或用户最终确认值。
4. 重新生成 `deliver/card.json`，确认 `deliverable: true` 或明确列出剩余未决项。
5. 再继续镜8–镜11、S4–S6。

---

## 6. 建议的代码修复顺序

| 阶段 | 条目 | 目标 |
|---|---|---|
| Sprint 1 | P0-1、P0-2 | 止血：不再丢落地状态，9:16 合成不再出横屏 |
| Sprint 2 | P0-3、P0-4 | 让用户确认的变更能进入事实源；片段版本/默认选片不再互相取代 |
| Sprint 3 | P0-5、P1-2、P1-3 | 自动质检 + H3 提示词 builder + 媒体原语 |
| Sprint 4 | P1-4、P1-5、P1-6 | 工具契约、参考图卫生、表演/视线结构化 |
| Sprint 5 | P1-7、P1-8、P1-9、P1-10、P1-11 | 决策账本、交付卡、节点可追溯、音频策略、待决策闸 |

### 6.1 必须新增的回归测试

1. `analyze_beats` 在已落地项目上调用后，`landed/versions/bindings/actuals` 不变。
2. 9:16 项目 `compose_video` 输出 1080×1920；`plan` 与 `storyboard.meta` 冲突时按显式参数/故事板。
3. 已落地项目 `split_shot` 后 `landed` 不变，新 shot 可绑定新节点。
4. 生成 `S2-Sh1b` 不会让 `S2-Sh1a` 失效；生成 `S2-Sh3b` 不会让 `S2-Sh3a` 失效。
5. 默认 `compose_video` 不包含 `role: preview` 节点、旧版节点、重复段。
6. ASR 重复台词/顺序颠倒能被审计工具判 FAIL。
7. `write_storyboard` 在 `state=executing` 且 `landed=null` 时能自愈或给出可执行修复路径。

---

## 6.2 本轮已修（2026-12-09）

### P0-1 已修：`analyze_beats` 不再清空落地状态

- 新增纯函数 [storyboard-sound.ts](file:///Users/wl/Desktop/job/learn/video_buddy/canvas-studio/src/storyboard-sound.ts)：只替换 `sections`，保留 `landed / versions / bindings / actuals`。
- [host-tools-audio.ts](file:///Users/wl/Desktop/job/learn/video_buddy/canvas-studio/src/host-tools-audio.ts#L100-L107) 改为 `updateStoryboard((current) => mergeBeatAnalysisIntoStoryboard(current, ...))`。
- [storyboard-store.ts](file:///Users/wl/Desktop/job/learn/video_buddy/canvas-studio/src/storyboard-store.ts#L175-L188) 新增守卫：已落地文档的局部更新若把 `landed` 写成 `null`，直接抛 `CS-DEV-ERR`，防止同类事故再次发生。
- 新增测试：`tests/storyboard-sound-merge.test.mjs`、`tests/storyboard-store.test.mjs` 两条 P0-1 用例。

### P0-2 已修：合成画幅按显式参数 / 故事板优先

- [compose.ts](file:///Users/wl/Desktop/job/learn/video_buddy/canvas-studio/src/compose.ts) 新增 `ComposeOptions.aspectRatio` 与纯函数 `resolveComposeAspect()`；优先级 = **显式参数 > 故事板 `meta.aspect` > 项目预置**。
- `compose_video` 新增 `aspectRatio` 参数；不传时按故事板自动解析，并在故事板与项目预置不一致时自愈 `plan.aspectRatio`。
- [host-tools.ts](file:///Users/wl/Desktop/job/learn/video_buddy/canvas-studio/src/host-tools.ts#L4704-L4743) 的 `write_storyboard` 在声明 `meta.aspect` 时回写 `plan.aspectRatio`，与既有的 `targetDuration` 回写同一条纪律。
- [projects.ts](file:///Users/wl/Desktop/job/learn/video_buddy/canvas-studio/src/projects.ts) 新增 `setPlanAspectRatio()`。
- 新增测试：`resolveComposeAspect` 优先级、`composeStudioVideo` 9:16 实际 scale+pad、`setPlanAspectRatio` 回写/幂等/非法值。

### 验证结果

- `corepack yarn typecheck`：通过
- `corepack yarn build`：通过
- `corepack yarn verify:loader`：通过
- `corepack yarn test:smoke`：**4855 pass / 0 fail**

---

## 7. 做得好的地方（保留）

这次会话不是全盘失败，以下做法值得保留并产品化：

1. **先分析再生成**：用户在每镜前要求分析运镜、视角、角色、场景，Agent 基本照做，减少了盲目生成。
2. **9:16 显式传参**：所有生成调用都没有依赖默认值，避免了大量横屏废片。
3. **多参考通道**：在用户提醒后改用 `video_composite` 多参考，解决了男主换脸问题。
4. **从上一镜抽帧当参考**：比重新出关键帧更连续、更省成本，这个方法论有效。
5. **ASR 核对台词**：虽然滞后，但最终确实用 ASR 找到了重复和顺序问题。
6. **音乐能量曲线对位**：Agent 没有盲信 70.3 BPM，而是自己算出 142 BPM 和 0.42s/拍，这个判断是对的。
7. **交接文档**：`HANDOFF.md` 和 `台词定稿.md` 信息密度高，在工具缺位时保住了上下文。

这些应该沉淀为默认流程，而不是靠 Agent 临场发挥。

---

## 8. 附：关键证据索引

| 证据 | 位置 |
|---|---|
| 会话转录 | 原始：`~/.videobuddy/sessions/--Users-wl-Desktop-job-VideoOut-new5-projects-…/session-9a4e96f3-3e9e-4f50-9fcd-f8dfd51d6339/session.v4.jsonl.zstd`；分析用解压副本：`/tmp/vb_analysis/session.jsonl`（临时） |
| 项目故事板 | [storyboard.json](file:///Users/wl/Desktop/job/VideoOut/new5/projects/帮我分析一下这个剧本，把里面的内容拍摄出/storyboard.json) |
| 画布节点 | [canvas.json](file:///Users/wl/Desktop/job/VideoOut/new5/projects/帮我分析一下这个剧本，把里面的内容拍摄出/canvas.json) |
| 交付卡 | [deliver/card.json](file:///Users/wl/Desktop/job/VideoOut/new5/projects/帮我分析一下这个剧本，把里面的内容拍摄出/deliver/card.json) |
| 交接文档 | [HANDOFF.md](file:///Users/wl/Desktop/job/VideoOut/new5/projects/帮我分析一下这个剧本，把里面的内容拍摄出/HANDOFF.md) |
| 台词定稿 | [台词定稿.md](file:///Users/wl/Desktop/job/VideoOut/new5/projects/帮我分析一下这个剧本，把里面的内容拍摄出/台词定稿.md) |
| 8 段预览 | [preview-ver3-8shots.mp4](file:///Users/wl/Desktop/job/VideoOut/new5/projects/帮我分析一下这个剧本，把里面的内容拍摄出/assets/preview-ver3-8shots.mp4) |
| 横屏成片 | [export-93e9a36c….mp4](file:///Users/wl/Desktop/job/VideoOut/new5/projects/帮我分析一下这个剧本，把里面的内容拍摄出/assets/export-93e9a36c-21b0-4cbc-918e-326b0d88cdd4.mp4) |
| ASR 重复证据 | `~/.videobuddy/canvas-studio/transcripts/asr-2026-12-08T13-13-50-374Z-71ca0f7a.json` |
| `analyze_beats` 破坏性写入 | [host-tools-audio.ts](file:///Users/wl/Desktop/job/learn/video_buddy/canvas-studio/src/host-tools-audio.ts#L100-L119) |
| 合成只认 `plan.aspectRatio` | [compose.ts](file:///Users/wl/Desktop/job/learn/video_buddy/canvas-studio/src/compose.ts#L503-L507) |
| 落地后整体重写被拒 | [host-tools.ts](file:///Users/wl/Desktop/job/learn/video_buddy/canvas-studio/src/host-tools.ts#L4564-L4572) |
| 逐镜片段判定 | [shot-versions.ts](file:///Users/wl/Desktop/job/learn/video_buddy/canvas-studio/src/shot-versions.ts#L104-L118) |
| 交付时长断言 | [deliverable.ts](file:///Users/wl/Desktop/job/learn/video_buddy/canvas-studio/src/deliverable.ts#L286-L298) |
| 15 镜只是建议上限 | [contracts/storyboard.ts](file:///Users/wl/Desktop/job/learn/video_buddy/canvas-studio/src/contracts/storyboard.ts#L29-L30) |
