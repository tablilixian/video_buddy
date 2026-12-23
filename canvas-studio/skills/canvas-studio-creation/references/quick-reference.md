# 工具速查与失败对照表（先读这一页，别 grep 源码）

> **为什么有这页**：真机 session-f5535cf0 做一支 8 秒片，前 17 分钟全花在 `grep`/`sed` 源码上
> （22 万字符推理，30+ 次 bash 翻 `narration.ts` / `mux.ts` / `host-tools*.js` /
> `reference-resolve.js` / `segment-binding.js`），只为确认"这个参数到底叫什么、该传什么形态"。
> 本页把那些高频问题**一次答完**。契约类问题只认本页、`tool-contracts.md`（字段级：参数 → 返回 → 下一步）
> 与 `toolchain.md`（公共底座：能力槽位/平台事实/调用节奏）及四篇阶段分册 `toolchain-storyboard.md` / `toolchain-shots.md` / `toolchain-voice.md` / `toolchain-assemble.md`；**不要去翻 `lib/`、`src/` 或任何插件源码**——实现会变，且翻实现得出的"用法"经常是错的
> （真机就是这样把 `shotRefs` 传成裸数字触发 P1-1 的）；2026-12-15 复测又出现 34 分钟 / 46 次 bash 翻源码，
> 创作会话读插件源码现在会被工具层直接拒绝。

## 1. 高频契约速查（真机反复 grep 的符号，答案在这里）

| 符号 / 疑问 | 权威答案 | 别踩 |
|---|---|---|
| `tts_narration` 返回什么 / 音频绝对路径怎么拿 | 返回 `clips[]: {index,nodeId,url,duration,startFrame,endFrame,text}`（**没有 path**）；本地路径 = `<项目目录>/assets/<clips[i].nodeId>.mp3`；`bgmPath` 同理取 `music_generation.nodeId` | 别把 `url` / `voiceOver[].src` 当 `path` 传；逐镜字段表见 `tool-contracts.md` §3 |
| `web_write_shot_html` 的 `shotId` | 只允许 `[A-Za-z0-9_-]{1,64}`；**改稿覆盖写同一个 id**，不要新建 id | 新建 id = 多出一镜，不是改稿 |
| `web_write_shot_html` 固定场景镜 / 不想读整页 | 传 `template: "ev-<slug>"`（仅 `shotId` + `template`）：先 `list-web-templates.mjs --kind 3d --keyword <题材>` 核对 `topicMatch`/`notFor`/`sceneBeats`（固定场景镜 fixed scene，只做 `data-shot-seconds` 等比映射、不是可换题模板；**题材不匹配不要硬套，改自写或不用**），Host 读白名单固定场景、按故事板镜长写 `data-shot-seconds`、走统一预检；选型表见 `references/code-video-3d-templates/README.md` | **不要**读整份固定场景 HTML 塞 `html`、**不要**传 `script`/`dataJson`（互斥拒收）、**不要** `@file:` 或 shell `cp`；固定场景镜无 `data-bind`，回执 WN-07 warning 是预期 |
| 画幅从哪来 | `body` 上 `data-canvas="1080x1920"` + `data-shot-seconds`；或工具参数 `width`/`height` 成对给 | 只给宽不给高 = 画幅不确定 |
| 数字 / 文案怎么落 | `data-bind="token"` + `dataJson`（只放字符串/数字/布尔），不许写死进 HTML | 写死正文 = 改稿时漏改、预览与成片不一致 |
| `shotRefs` 形态 | 分镜卡节点 id、「分镜 N · 景别」标题、「分镜 N」镜号、**裸数字 `N`**、sbRef 镜号「S1-Sh1」——五种都认（`resolveShotRefs`） | 别再猜"是不是要写 `分镜 N`"；也别传视频节点 id 当镜号 |
| `segmentRef` | 分镜卡指向 spec 段的指针，**只有 `scaffold_manifest` 会补**；故事板落地时只有 `sbRef` | 没有它 `web_render_shot` 拒绑托盘（T-22）——见 §2 |
| `narrationPath` | `tts_narration` / 音频资产的**绝对路径**，传给 `web_render_timeline`：给了就在工具内混音 + 自动校正响度 + 交付；多段产物直接传 `narrations: [{ path, shotId }]`（不必先合成） | 不要传相对路径或 `@ref` 令牌；**不要因为旁白是多段就改用 ffmpeg 手工拼片混音**（拼片、响度、交付卡都在 `web_render_timeline` 里） |
| `tts_narration` 的 `lines[].shotRef` | 镜内旁白**按镜必填（一镜一段）**（镜号三种写法同上）；同镜多句合并成一条 `text`，同一 `shotRef` 只出现一次；整片通铺才不写 | 不写 = 血缘空，历程视图堆进「音频」节；一句一条 = 分镜托盘堆废音频（session-603d7fe5） |
| `tts_narration` 的 `fps` | 必须与成片 `manifest.meta.fps` **完全一致**（24/25/30/60） | 不一致 = 整条旁白按比例错位 |
| `voiceOver` 的 `src` | `tts_narration` 返回值里已是同源 URL，**原样抄进 manifest** | 改成 `@ref` / 节点 id 会被 `validateAssetRefField` 拒 |
| `voiceOverNodeIds` / `COMPOSE_VOICE_OVER_PARAM` | 多句旁白铺时间轴用 `voiceOverNodeIds`；起点 = 镜头起始秒 + 入点留白 | **禁止自己算 ffmpeg 帧号**（手算换算是最高频错位源） |
| `ManifestVideoTrack` / `meta` 字段 | 写 manifest 前先 `list_templates` 过五判据，命中就抄模板骨架 | 手写 manifest 绕过 builder = 回执报「缺 generatedBy」 |
| `quality` 档位 | `draft`（1x 看节奏）→ `standard`（2x crf23）→ `high`（2x crf18 交付） | **每一档只渲一次**：draft 看过就直奔 high，别 draft→draft、high→high |
| `shards` | 整数 1–16，缺省 1（**默认关**）；≥2 才分片并行，不值得时自动回落单实例 | 拼接路径尚未真机验收，别为了"用了并行"而传 |
| 响度口径 | 交付闸 −16 LUFS ±2 / 真峰 ≤−1.5 dBTP；`audio-compose` 装配音轨已内置 `loudnorm` 到同一口径 | **不要手工跑 ffmpeg 预降 dB**（真机为此浪费 20 分钟/9 步）；混完复测不达标再说 |
| web-native 混音响度 | `web_render_timeline` 混完**先复测、再自动做输出增益校正、再复测**（回执三行：首混 / 校正量 / 复测）；混音目标 −16 ±1 LU / 真峰 −2 dBTP 是质量余量，判据与交付闸同口径 −1.5 dBTP（−2～−1.5 间只提示余量警告、不判失败） | **不要手写 ffmpeg 试 `bgmVolume`**：它改的是人声与 BGM 的**创作比例**，不是响度旋钮。校正后仍不达标 = 音源本身有问题（过轻 / 只有 BGM / 已削波），换音源或重配 TTS |
| `web_render_shot` vs `web_render_timeline`（CV-529 标准链路） | **逐镜必做 `web_render_shot`**（出该镜 mp4 + 落画布节点 + 绑分镜卡进托盘 + 版本链 + 首帧封面；评审拼版图/评审大图只落盘、回执给路径，不落画布）→ 声音定稿 → **`web_render_timeline` 一次拼片混音交付**（复用已渲镜、不重渲、写 `deliver/final.mp4` + `card.json` + 成片节点）。同内核 `renderShot()`，质量无差；差别在托盘/版本链 vs 混音/交付卡 | **不要跳过 `web_render_shot` 直接 timeline**：timeline 不落逐镜节点、不绑托盘 ⇒ 分镜托盘没有片段；**不要先 timeline 再补 shot**：timeline 不写渲染指纹，后补会重渲该镜 |
| `bgmPath` 长度 | BGM 尽量与成片等长（各镜秒数之和）；**超长会被自动截到成片长度并告警**（淡出按成片末尾算），混完还会实测成片时长（CV-529 已修）；要保留原曲尾部衰减就先 `cut_audio` 裁到成片时长 | 修复前 39s BGM 把 30s 片拖成 39.008s 且回执仍报通过；现在看回执「时长」行与 warnings，偏差 >0.25s 进交付 blocker |

## 2. 症状 → 修法（真机踩过的坑，照抄即可）

| 症状 | 原因 | 修法 |
|---|---|---|
| 回执「分镜卡「3」未找到」 | 旧版 `shotRefs` 只认「分镜 N」；**现已支持裸数字** | 写 `shotRefs: [3]` 或 `['分镜 3']` 都行；还找不到就 `list_shots` 抄卡片标题 |
| 渲完托盘空、只有文字卡 | `web_render_shot` 被 T-22 拒绑：分镜卡没有 `segmentRef` | **渲第一镜前**先 `list_shots` 确认有 `segmentRef`；没有就先 `scaffold_manifest` + `patch_spec_section` 补段指针，再渲 |
| 分镜托盘没有视频片段（成片已落、托盘却空） | 跳过了 `web_render_shot`，直接 `web_render_timeline`：timeline 不落逐镜节点、不绑托盘（用例 1 全程 0 次 `web_render_shot`） | 按标准链路补：逐镜 `web_render_shot({ shotId, quality:"high" })`（会复用已渲镜或只重渲该镜、自动绑分镜卡）→ 再 `web_render_timeline` 一次 |
| 成片比目标时长长、画面停在末帧 | 旧版 `bgmPath` 超长不截断（`amix duration=longest`）；CV-529 已自动截断 + 混后复测时长 | 先读回执「时长」行 / `warnings` 与交付卡 `card.json` 的 `durationCheck`；若仍不一致，先 `cut_audio` 裁 BGM 到成片时长再重跑 `web_render_timeline`（已渲镜复用），BGM 偏短则按成片时长重生成 |
| `subtitle_burn` 传节点 id 报「未知类型…不在可烧范围」 | 旧版只判 `isAssetFileName` 就跳过节点查找（CV-529 已修：裸节点 id 先查节点） | 直接传节点 id（不要加 `.mp4` / `local:` / `assets/` 前缀）；仍报错再传资产文件名 `<nodeId>.mp4` |
| `assemble` 抛 `unknown prompt variable "{{token}}"` | 落地故事板 §08 约束含花括号，被当 prompt 变量 | 已修（`interpolate:false`）；若仍见，说明运行时代码未更新——去 pull/build |
| 交付被拒「真峰 −1.4 dBTP 超 −1.5」 | 混编路径音轨没归一化 | 已修：`audio-compose` 装配时内置 `loudnorm`。复测仍超再看音源本身 |
| 交付被拒「时长不符」 | 成片时长 ≠ 目标时长（故事板优先、plan 自愈） | 核对 `storyboard.json` 的各镜秒数之和与请求目标，别改 `final.mp4` |
| 「manifest 缺 generatedBy 标记」 | 手写 manifest 绕过 `scaffold_manifest` | 删掉手写那份，从 `scaffold_manifest` 骨架重新开始，`patch_spec_section` 局部改 |
| 预览黑屏 / 标题被裁 | CSP 或画幅适配 | 见 `web-native-authoring.md` §2 骨架与 §8 自检；宽高都要算适配比 |
| 卡上 `pending.openIssues`（未填）但有未决 | 旧版只读 `anchor-state.json` | 已修：交付直读 `PROGRESS.md`「已知未决」；把未决写进那里即可 |
| 工具报门禁错「确认落地」 | 越了工作流顺序 | **不要重试**；等用户在覆盖层点「确认落地」 |
| 回执拒收「不解析文件引用（`@file:`）」 | `html` 参数传了 `@file:...` 路径（不读盘、直接拒收，不落半截页） | 套用固定场景镜先核对题材匹配，命中改传 `template: "ev-<slug>"`；自写页传完整 HTML 字符串（`<!DOCTYPE html>` 开头） |
| 回执「参数互斥：`template` 不能与 … 同传」/「未知固定场景镜」 | `template` 与 `html`/`script`/`dataJson` 混传，或名字不在白名单 | 只传 `{ shotId, template, shotSeconds? }`；名字用 `list-web-templates.mjs --kind 3d --keyword <题材>` 回执里的 `ev-<slug>` 原样抄，别自己猜；题材不匹配不要硬套，改自写或不用 |
| 意图卡拖到第 40 分钟才调 | 一直想"先查全信息" | 读完总纲 + 1–2 本分册立刻 `confirm_intent_card`；工具调用数到 6 还没调就停下先调 |

## 3. 一句话纪律（开工前默念）

1. **意图卡最先**：读完总纲 + 最多 2 本分册就调 `confirm_intent_card`。
2. **骨架先抄**：能 `list_templates` 命中就别手写 manifest / HTML；写代码前先看 `web-native-authoring.md` §2 骨架；程序化 Canvas/3D 镜先 `list-web-templates.mjs --kind 3d` 核对固定场景镜（fixed scene）的 `topicMatch`/`notFor`/`sceneBeats`，命中才传 `template` 不读整页；**题材不匹配不要硬套，改自写或不用**。
3. **参数只认本页**：契约问题查 `tool-contracts.md` / `quick-reference.md` / `toolchain.md`（按阶段读对应分册：故事板→`toolchain-storyboard.md`，素材→`toolchain-shots.md`，声音→`toolchain-voice.md`，合成→`toolchain-assemble.md`），不 grep 源码；故事板阶段只查 `tool-contracts.md` §1。
4. **渲前先绑卡**：第一镜前确认 `segmentRef`，没有先 `scaffold_manifest`。
5. **每档只渲一次**：改稿覆盖同一 id，draft 通过就直奔 high。
6. **响度不手搓**：`audio-compose` 已内置归一化，复测不达标再排查音源。
7. **阶段留痕**：每阶段 `write_note` + 1–3 行可见文本，不让用户只看滚动思考。
8. **形容词换数字、默认值点名禁**：写 prompt 前过 `look.md` §12 的对照表和 `BANNED by default`，别让画面长成「暗底 + 发光 + 居中」。
9. **大文档按节读（P2-1）**：读分册 / 参考文档先 `grep` 标题行拿行号，再 `read` 的 `offset` / `limit` 只读那一节（单次 ≤200 行且 ≤12,000 字符），不要整篇一次读完。读文档 / 命令类工具结果超过 12,000 字符会被工具层截断成「头 + 截断说明 + 尾」——看见截断说明就按节重读，不要重读整篇、更不要转去读源码。
10. **web-native 逐镜必渲、整片只拼一次（CV-529）**：`web_write_shot_html` → 三帧 `web_preview_open` → 逐镜 `web_render_shot`（必做：进分镜托盘 / 版本链 / 首帧封面；评审图只落盘、不落画布）→ 声音定稿 → `web_render_timeline` 一次拼片混音交付；跳过 `web_render_shot` ⇒ 托盘空，先 timeline 后 shot ⇒ 重渲；BGM 偏长会被自动截到成片长度并告警（要保留原曲尾部衰减先 `cut_audio`），混后复测时长。
