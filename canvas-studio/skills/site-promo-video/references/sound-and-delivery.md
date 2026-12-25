# 旁白、配乐与交付（网站推广片 · 阶段二后半）

> 工具参数与返回结构以 `canvas-studio-creation/references/tool-contracts.md` 为准；本册只给网站推广片的写法与顺序。
> 顺序铁律：**旁白先行（定镜长）→ 写逐镜 HTML → 三帧预览 → 逐镜 `web_render_shot` → BGM → `web_render_timeline` 一次成片 → `media_probe` 一次**。

## 1 旁白（`tts_narration`）

- 调 `tts_narration` 前必须先加载 `voiceover-writing`（能力槽位门禁）。
- **一镜一段**：`lines` 每项对应一个镜并写 `shotRef`（镜 id 与故事板逐字一致，如 `S1-Sh2`）；同一 `shotRef` 只出现一次——故事板里同镜的多条 `lines` 在这里合并成一条 `text`（句号连接）。
- `fps` 必填且与成片一致（默认 30）；`lines` 最多 12 段（镜数超过 12 时拆成多次调用，注意每次只传未合成的镜）。
- 合成后按**实测秒数 + 0.7s 尾长**（按 fps 向上取整）自动写回故事板镜长、帧数与 `data-shot-seconds`；已实测镜的镜长锁定，后续 `web_write_shot_html` 显式传 `shotSeconds` 也不会生效——所以**先合成旁白，再写 HTML**。

### 1.1 网站推广片的旁白写法

| 镜 | 写法 | 例（骨架，替换【】为官网事实） |
|---|---|---|
| 钩子 | 动词开头的一句话定位，≤30 字 | 「【官网一句话定位】，现在只要一个网址。」 |
| 首屏 | 主标题 + 三个能力词，一句因果 | 「打开首页就能看到【首屏主标题】；【能力1】、【能力2】、【能力3】都在一屏里。」 |
| 能力 A | 一个能力 + 它替用户省了什么 | 「【能力名】把【原来的麻烦】变成【结果】，【一句官网事实】。」 |
| 能力 B / C | 三个子能力并列，每句一个 | 「【子能力1】、【子能力2】、【子能力3】，不用来回切工具。」 |
| 证据 | 官网原话的数字 + 出处 | 「官网写着【数字 + 单位】，这是【出处页】上的原话。」（没有就改场景句） |
| CTA | 行动号召 + 网址 | 「打开【短域名】，【官网按钮原话】。」 |

- **网站推广片允许短句**：非知识型不设 30 字 / 因果 / 字速门禁、不阻断故事板落地、不补字凑密度（目标时长是节奏参考，镜长以 TTS 实测 + 0.7s 尾回写为准）。
- **全片一次 `tts_narration`、统一一个 `speed`**：不要逐句改用 `tts_voiceover` 或逐段调速（各段语速不同会有的段落快有的段落慢）；改写某镜文本后才重跑该镜。
- 只复述官网事实表里的内容；不写「第一」「最好」「唯一」这类官网没写的最高级。
- 旁白语言与画面文字语言一致（跟官网与投放场景走）。
- 读起来要像人说话：短句、少定语、数字读法写清楚（「三十秒」而不是「30s」）。

### 1.2 拿旁白路径

`tts_narration` 回执 `clips[i].nodeId` → 本地路径 = `<项目目录>/assets/<nodeId>.mp3`（`<项目目录>` 就是会话 cwd）。`clips[].url` 是同源 URL，**不能**直接当 `path` 传给 `web_render_timeline`。

## 2 配乐（`music_generation`）

- 调 `music_generation` 前必须先加载 `music-prompt-writing`（能力槽位门禁）。
- 网站推广片默认**纯器乐**：`lyrics` 留空，`prompt` 写清风格 / 乐器 / 节奏 / 速度 / 情绪，并在末尾加 `instrumental, no vocals`。
- 时长：按各镜实测秒数之和给 `duration`（或 `filmDuration` + `durationMargin`）；BGM 尽量与成片等长。
- 参考提示词（按官网气质选一条改）：

| 官网气质 | 提示词骨架 |
|---|---|
| 工具 / SaaS / 效率 | `clean modern electronic, soft plucks and warm pad, steady 100 bpm, confident and light, subtle build, instrumental, no vocals` |
| 创作 / 设计 / 影像 | `airy ambient electronic, glassy keys and gentle pulse, 96 bpm, inspiring and calm, slow lift, instrumental, no vocals` |
| 企业 / 服务 / 专业 | `minimal corporate ambient, piano and soft synth pad, 92 bpm, trustworthy and clear, steady motion, instrumental, no vocals` |

- BGM 超长：先 `cut_audio({ audio: "<nodeId>", start: 0, end: <成片时长> })` 裁到成片时长，再用裁后节点的 `nodeId` 拼 `bgmPath`；不要手写 ffmpeg 裁剪。
- 没有合适的配乐就省略 `bgmPath`（纯旁白成片同样可交付），不要用不合气质的曲子硬配。

## 3 成片（`web_render_timeline`）

```text
web_render_timeline({
  shotIds: ["S1-Sh1", "S1-Sh2", "S1-Sh3", "S1-Sh4", "S1-Sh5", "S1-Sh6"],
  quality: "high",
  fps: 30,
  narrations: [
    { path: "<项目目录>/assets/<nodeId1>.mp3", shotId: "S1-Sh1" },
    { path: "<项目目录>/assets/<nodeId2>.mp3", shotId: "S1-Sh2" }
  ],
  bgmPath: "<项目目录>/assets/<bgmNodeId>.mp3",
  bgmVolume: 0.35,
  outputName: "site-promo-16x9.mp4"
})
```

- `narrations` 与 `narrationPath` 互斥；同一镜只能一段旁白；`shotId` 必须在 `shotIds` 里。
- `bgmVolume` 是创作比例（缺省 0.35），不是响度旋钮——响度由工具自动校正到 −16 LUFS、真峰目标 −2 dBTP（交付闸 −1.5 dBTP），不要为试响度反复混。
- 逐镜 `web_render_shot` 渲过的镜会被 timeline 复用（不重渲）；`index.html` / `data.json` / `tokens.css` / `assets/**` 任一改过才重渲。
- 成片落 `deliver/final.mp4`；**只对成片调一次 `media_probe`**，不要逐个探中间 mp3 或旧混音件。
- 不手写 ffmpeg 拼片 / 混音 / 裁剪（会跳过响度判据、真峰复测与交付卡）。

## 4 返工环

| 改了什么 | 要做什么 |
|---|---|
| 某镜 HTML / 文案 / 素材 | `web_write_shot_html` 覆盖写 → `web_preview_open` 三帧 → `web_render_shot`（只重渲这一镜）→ 再 `web_render_timeline` 一次 |
| 某镜旁白 | 重调 `tts_narration`（只传改动的镜）→ 镜长可能被回写 → 该镜 HTML 的 `data-shot-seconds` 与动画秒数同步 → 三帧预览 → `web_render_shot` → 再 timeline 一次 |
| BGM | 重调 `music_generation` / `cut_audio` → 只重调 `web_render_timeline` 一次（镜复用） |
| 画幅 / 时长大改 | 回故事板改分镜（`mode: "patch"`）→ 走一遍总纲的落地流程 |

## 5 交付前检查清单

1. 每镜都过了三帧预览（0 / 中段 / 末帧前）与 `web_render_shot`；分镜托盘有逐镜片段。
2. 画面文字全部 `data-bind`，与官网事实表一致；没有编造的数字 / 最高级 / 客户 logo。
3. logo、截图、站点视频来自官网或用户；没有重绘或生成近似界面。
4. 站点视频真实播放（`muted` + `data-wn-start` / `data-wn-end` / `data-wn-delay`），不是静止封面冒充。
5. 画面无文字溢出、无被卡片遮挡、无孤字换行；竖屏单独排过版。
6. 旁白一镜一段、音色一致、没有错读数字；总时长与各镜之和一致。
7. 成片响度与真峰在交付闸内（回执「混音与响度」行）；成片时长偏差 ≤0.25s。
8. 成片 `deliver/final.mp4` 已 probe 一次；画布上有成片节点。
9. 交付前复述未决项：官网未提供的数字、缺的素材、未做画面自检的部分、主色为近似值。
