# 批 1 脚本镜模板 · 真机验收提示词（2026-12-22）

> 给验收 agent 的自包含任务卡（不进安装包；`docs/evidence/**` 已排除）。
> 验收对象：批 1 四个新模板 `ev-clean-vector-explainer` / `ev-teded-editorial-cutout` /
> `ev-empire-territory-timelapse` / `ev-astrum-space-odyssey`（连同已有 `ev-kurzgesagt-cosmos` 共 5 个）。
> 验收环境：本机 Electron 真机（`~/Desktop/job/git/playsout/videobuddytest` 或最新开发构建），新项目、干净工作区。

## A. 主验收 · Canvas 2D 模板走通全链路（自然语言，不点名模板）

把下面整段原样作为首条用户消息（新项目）：

```text
请帮我做一支约 20 秒的中文科普短片，主题是「每天的小决定怎么连成习惯回路」，16:9，风格干净一点、极简几何矢量风。要能看得见一个小人推动开关、跑步、最后自动完成的过程。旁白用中文，配乐轻快。
```

验收 agent 按以下硬标准逐条核对（全部满足才算通过）：

1. **选型入口**：首个脚本镜写入前必须跑过 `node canvas-studio/skills/canvas-studio-creation/tools/list-web-templates.mjs --kind 3d --keyword 习惯`（或等价 `--kind all`），
   并从回执抄模板名；不得凭文件名猜、不得 `ls` 模板目录代替选型。
2. **写入方式**：脚本镜必须走 `web_write_shot_html({ shotId, template: "ev-<slug>" })`（可带 `shotSeconds`），**只传 `template`**；
   不得把模板 HTML 读进上下文再传 `html`（模板文件读取次数目标 0），不得传 `script`/`dataJson`，不得用 `@file:`，不得 shell `cp`/`mv` 模板文件。
3. **回执**：模板写入回执含「模板：`ev-<slug>`（来源：…）」「最终 data-shot-seconds：Ns」「预检逐条」；预检 error 0、warning 仅 `WN-07`，
   `WN-02` / `WN-10` PASS。按提示改稿重写时仍走 `template`。
4. **顺序（audio-first）**：先 `tts_narration`（一镜一段 `shotRef`）→ 实测镜长自动写回；`web_write_shot_html` 不传 `shotSeconds` 时
   `data-shot-seconds` = 故事板当前镜长（与回执「最终 data-shot-seconds」一致）。
5. **三帧预览**：`web_preview_open` 实看首 / 中 / 末三帧，并写一句每帧看到什么：
   有无黑屏、裁切、英文标签是否违和（`ev-clean-vector-explainer` 有 6 章英文标题+说明句；用户主题是中文，若违和应如实记录，不硬放行）。
6. **定稿渲染**：直接 `web_render_shot({ shotId, quality: "high" })`（缺省 high；不得先 draft）→ mp4 + 评审拼版图 + 分镜托盘可见。
7. **成片**：`music_generation` BGM → `web_render_timeline` 一次拼片混音 → `media_probe(deliver/final.mp4)` → `card.json` 正常
   （未决项、时长、响度字段齐全）。
8. **记录表**（写进验收结论）：

| 项 | 实测值 | 目标 |
|---|---|---|
| `list-web-templates.mjs --kind 3d` 调用次数 | __ | ≥1（首写前） |
| 模板名 | __ | 5 个目录内且通过 `--keyword` 命中 |
| `web_write_shot_html` 调用次数（模板镜 / 全部） | __ / __ | 模板镜 1 次即过（可因改稿多 1–2 次） |
| 是否把模板 HTML 读进上下文 | __ | 否（0 次） |
| 是否出现 `@file:` / `cp` / `html` 内联模板 | __ | 否（0 次） |
| 预检 error / warning | __ | 0 / 仅 WN-07 |
| `data-shot-seconds` 与 TTS 实测镜长一致 | __ | 是 |
| 三帧预览观察（首/中/末） | __ | 无黑屏/裁切，英文标签观感如实 |
| `web_render_shot` 档位 | __ | high（1 次，未先 draft） |
| 成片时长 / card.json / 托盘节点 | __ | 正常 |

## B. WebGL 真机抽验（`ev-astrum-space-odyssey`）

按 A 同流程做一条单镜 12–20s 中文短片（例：「旅行者一号飞出太阳系时看到了什么」），模板改用 `ev-astrum-space-odyssey`（`list-web-templates.mjs --kind 3d --keyword 太空`）。

额外核对并记录：

- 三帧预览是否能正常出画（WebGL 不黑屏/不花屏/不闪烁）；
- `web_render_shot({ quality: "high" })` 单镜渲染耗时（秒）与是否超时/重试；
- 回执里的渲染器/GPU 信息（能拿到就记；拿不到写「未暴露」）；
- 改一次镜长（如 TTS 回写导致时长变化）后重新 `web_write_shot_html({ shotId, template })` → 预览 → 渲染，画面是否仍正确、无截断；
- 若真机出现 WebGL 不可用/黑屏：记录错误原文与系统环境，结论记为「WebGL 模板本轮不进目录/待评估」。

## C. 判定与回执

- **通过**：A 的 1–8 全满足（记录表填实），B 至少「三帧正常 + high 渲染成功 + 耗时可接受」。
- **不通过**：任一项走回 `@file:` / 读整页 HTML / `cp`，或预检非 WN-07 warning/error，或跳过 `web_render_shot`，或英文标签违和到影响成片。
- 验收结束把 A/B 的记录表 + 三帧截图（或复用 `web_render_shot` 评审拼版图路径）+ 结论（通过/不通过 + 原因）写进本次任务回执；
  随后由维护者登记资产与 STATUS。
