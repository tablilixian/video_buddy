# UGC mixed 逐镜混排配方（cookbook）

> 配套 `ugc-selling-video-generator/SKILL.md`。本册只给 UGC 带货常用做法与可照抄骨架；
> 字段级契约仍以 `canvas-studio-creation/references/tool-contracts.md`、`web-native-authoring.md`、
> `toolchain-assemble.md` 为准，审批门禁归 `canvas-studio-creation`。

## 0. 硬边界（先记牢）

- 路线在意图卡写 `route: "mixed"`，故事板逐镜写 `【制作方式】canvas 生成…` / `【制作方式】web-native HTML…`。
- **同 fps + 同画幅 + 硬切**；跨 fps/画幅会被拼装端点名拒跑。
- 画面生成镜走 `video_generate` / `video_composite`；信息层/字幕/价格条走 `web_write_shot_html` → `web_preview_open` → `web_render_shot`。
- 混排片由 `compose_video` 收口；**`web_render_timeline` 只接纯 HTML 镜整片**，不要拿它拼混排。
- OutputSpec（画幅 / 清晰度 / 像素尺寸 / fps）以项目创建页锁定为准；9:16 自写 HTML 逻辑画布用 `1080x1920`、16:9 用 `1920x1080`，成片像素由 OutputSpec 决定。
- 文案、价格、规格、卖点必须来自用户/产品图事实；`filename` / `filenames` 只接 `@ref[节点标题]` 或 `upload_image` 的 `asset_id`，**不接裸画布节点 id**（`CS-USER-002`）。

## 1. 开始制作前检查

1. 故事板已落地；`route: "mixed"`；每镜有制作方式标注、旁白 `narrationRef`、验收要点 `acceptance`。
2. 已加载 `social-ad-format-director` + `ugc-selling-video-generator`；按生成工具加载 `krea2-turbo-writing`（无参考图生图）、`krea2-edit-writing`（带参考图改图）、`h3-prompt-writing`（视频生成/合成）、`voiceover-writing`、`music-prompt-writing`。
3. 已读 `references/step-cards.md` 的 mixed 分支 M1–M5，并确认 `intent-card` 路线未被改动。
4. 产物输出规格：画幅 / 分辨率 / fps / 目标时长；不确定时读项目 plan 或问一句（只问只有用户能答的）。

## 2. 推荐镜级分工（12–15s UGC）

| 镜 | 制作 | 职责 | 备注 |
| --- | --- | --- | --- |
| Sh1 | canvas 生成 + HTML 叠层（或纯生成） | 真人举产品钩子 | 人物闭口/微笑/点头，钩子字幕由 HTML 叠层给 |
| Sh2 | canvas 生成 | 使用动作/产品微距 | 一个连续动作（倒茶/开盖/喝/上身） |
| Sh3 | web-native HTML（可嵌生成视频做背景） | 卖点卡 → 对比/证明 → 价格条 + CTA | 整片信息收束；文字全走 `data-bind` |

纯生成镜就够时也可以 3 镜全 canvas；只要 HTML 卖点/价格条，就至少留 1 个 HTML 镜或叠层镜。验收以「钩子在前 3 秒 + 一个 CTA + 文字可静音阅读」为准。

## 3. 生成镜执行要点

- **产品/人物锚点先锁定**（见 `ugc-playbook.md` §5–§6）：产品图先 `read_image(file_path=…)` + `inspect_image` 核对；一张人物参考 + 固定描述贯穿所有生成镜。
- 生成提示词只写**一个主动作或一个表情变化**；不要写「说台词」「开盖再倒茶再转身」这类多状态。人物口播统一由 `tts_narration` 产旁白，避免视频模型原生人声与旁白双声道。
- `video_generate` / `video_composite` 按主链第 9 步：显式 `generateAudio=true`、参考 ≥3 张更稳、同镜多节拍合并一条 prompt、返工传 `replaces`；同镜拆段用 `segments`，不要按 shot 数逐条生成。
- 生成镜时长与 fps 记入故事板；生成后 `media_probe` 核对真实时长与帧率，再进拼装（真值可能比请求略长）。
- 报 `CS-GEN-206` / `internal error` 时先检查参考图与 prompt 组合（是否引用了不存在的参考/超长/自造镜头切换），换参数重试一次；连续失败就保留成果并告知用户，不要原样连刷。

## 4. HTML 镜 / 叠层（W0–W3）

### 4.1 旁白先行（W0）

- 对需要口播的镜先 `tts_narration` **一镜一段**（同镜多句合并一条 `text`；同一 `shotRef` 只出现一次）；实测时长会自动写回故事板镜长/帧数，再按回写后的镜长写 HTML。
- 旁白音色优先用内置 `lib:<音色id>` 或用户给的参考音；只用 `voice.instructPrompt` 起新音色锚时，合成后用 `media_probe` 看响度，异常明显偏小就换有参考音色的 voice 重合成，不把异常小声文件硬塞进成片。
- 旁白稿与画面动作对齐：旁白说「倒出来看这杯」时，这一镜画面就应是倒茶/茶汤，不要旁白讲产品而画面还在举空盒。

### 4.2 素材入镜目录

```
web_attach_shot_asset({ shotId: "S1-Sh3", nodeId: "<生成视频节点 id>", videoMode: "copy" })
```

- 返回 `relativePath`（如 `./assets/clip.mp4`）再写进 HTML；`path` 只收项目目录内本地绝对路径；外链先 `download_image`。
- 视频默认 `copy` 模式自动去音轨并复制；页面 `<video>` **必须 muted**（WN-09；缺 muted 判 error）。
- 用 `data-wn-start` / `data-wn-end` / `data-wn-delay` 从源片截取片段（源片秒）；`loop` 只在 `[start,end)` 内循环；不带 `loop` 播到出点定格。
- 页面禁止 `<audio>`、WebAudio、带音轨的视频（页面发声不进成片）；旁白/BGM 由拼装层加。

### 4.3 9:16 叠层骨架（可直接改）

```html
<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<title>S1-Sh3 卖点与 CTA</title>
<link rel="stylesheet" href="tokens.css">
<style>
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; overflow: hidden; }
  body {
    width: 1080px; height: 1920px;
    font-family: var(--wn-font-body);
    background: #10130F; color: var(--wn-color-fg);
    -webkit-font-smoothing: antialiased;
  }
  .stage { position: absolute; inset: 0; overflow: hidden; animation: push 8s linear both; }
  @keyframes push { from { transform: scale(1); } to { transform: scale(1.03); } }
  .bg { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
  .scrim {
    position: absolute; left: 0; right: 0; bottom: 0; height: 680px;
    background: linear-gradient(to top, rgba(8,12,8,.62), rgba(8,12,8,.18) 55%, transparent);
  }
  /* 卖点卡：右/左侧安全区，避开上下 14% / 35% */
  .point {
    position: absolute; left: 90px; top: 420px;
    font-family: var(--wn-font-display);
    font-size: 78px; font-weight: 700; line-height: 1.1;
    color: #FFF8EC; text-shadow: 0 6px 22px rgba(0,0,0,.45);
    animation: pointIn 2.4s var(--wn-ease) 0.2s both;
  }
  @keyframes pointIn {
    0% { opacity: 0; transform: translateY(24px); }
    14% { opacity: 1; transform: none; }
    82% { opacity: 1; transform: none; }
    100% { opacity: 0; transform: translateY(-10px); }
  }
  /* 价格条 + CTA：放底部安全区（高于底部 35%） */
  .priceBar {
    position: absolute; left: 90px; bottom: 620px;
    padding: 22px 34px 26px; border-radius: 30px;
    background: rgba(14,24,16,.88);
    box-shadow: 0 18px 40px rgba(0,0,0,.30);
    animation: priceIn 0.6s var(--wn-ease) 5.2s both;
  }
  @keyframes priceIn {
    from { opacity: 0; transform: translateY(30px) scale(.97); }
    to { opacity: 1; transform: none; }
  }
  .priceRow { display: flex; align-items: baseline; gap: 12px; }
  .price { font-family: var(--wn-font-display); font-size: 96px; font-weight: 700; color: #F6EFE2; }
  .priceUnit { font-size: 36px; font-weight: 700; color: rgba(246,239,226,.82); }
  .cta {
    display: inline-block; margin-top: 12px; padding: 12px 28px; border-radius: 999px;
    background: #C9963F; color: #23180A;
    font-family: var(--wn-font-display); font-size: 40px; font-weight: 700;
  }
</style>
</head>
<body data-canvas="1080x1920" data-shot-seconds="8">
  <div class="stage">
    <video class="bg" src="./assets/clip.mp4" muted playsinline preload="auto"
           data-wn-start="0" data-wn-end="8"></video>
    <div class="scrim"></div>
  </div>

  <div class="point" data-bind="point">___</div>

  <div class="priceBar">
    <div class="priceRow">
      <span class="price" data-bind="price">___</span>
      <span class="priceUnit" data-bind="priceUnit">___</span>
    </div>
    <div class="cta" data-bind="cta">___</div>
  </div>
</body>
</html>
```

配套 `dataJson` 把每个 `data-bind` 的键填成字符串/数字（例如 `{ point: "冷泡一整夜，入口更清爽", price: "¥19.9", priceUnit: "/ 6 瓶", cta: "点左下角小黄车" }`）。写完后：

1. `web_write_shot_html({ shotId, html, dataJson })` —— 看预检族（WN-01 无网络引用 / WN-02 动画可枚举 / WN-04 本地资产 / WN-05 画幅 / WN-06 动作撑到片尾 / WN-07 绑定 / WN-09 无音轨 / WN-12 svg 内不混 html）；改到 error 清零。
2. `web_preview_open({ shotId })` 看三帧构图与文字可读性，再 `web_render_shot({ shotId })`（`quality: "high"`；这一步会落画布节点并自动绑分镜托盘）。
3. 文案改动只覆盖同 `shotId` 的 HTML + `dataJson`，再预览/重渲该镜；不要整片重做。

## 5. 声音与混排拼装（M4–M5）

1. `tts_narration` 一镜一段（由 `shotRef` 绑定）；`music_generation` 生成纯器乐 BGM（`lyrics` 留空/`instrumental`），长度 ≥ 成片目标时长；超长可 `cut_audio` 或让 `compose_video` 自动截断并告警。
2. 镜头齐备：
   - HTML 镜已 `web_render_shot`（已自动带 `shotRefs` 进分镜托盘，不需要再 `attach_canvas_asset`）；
   - 生成镜本身就是画布视频节点；
   - 外部/手工产物才需要 `attach_canvas_asset` 挂回画布。
3. 一次拼装：

```js
compose_video({
  clipIds: ["<镜1节点id>", "<镜2节点id>", "<镜3节点id>"], // 顺序 = 成片顺序；也可省略取时间轴全部视频
  bgmNodeId: "<BGM 节点 id>",
  voiceOverNodeIds: ["<旁白1节点 id>", "<旁白2节点 id>"], // 如需旁白；顺序即播放顺序
  fps: 30,               // 与各镜一致；不一致会被拒收
  aspectRatio: "9:16"    // 缺省按故事板/项目；画幅与 OutputSpec 保持一致
})
```

- **没有 `bgmVolume` 参数**：BGM 固定 0.35 铺底、旁白满音量；要调 BGM 音量/淡变走时间轴混音面板，不要塞未知参数（会被参数守卫拒收）。
- **`voiceOverNodeIds` 是零间隙顺序排布**：第一段从 0s 起、后面紧跟前一段结束，**不会按镜起点自动跳**。每段旁白时长要贴合对应镜长（HTML 镜以 `tts_narration` 回写的镜长为准；生成镜按真实时长写旁白/剪镜），合成后读回执「音轨装配（N 段）」逐段核对起止；错位就改旁白长度/镜长或裁音频再合成，别带着错位交付。
- `compose_video` 渲染完成自动按 OutputSpec 出 `deliver/final.mp4` 并写交付卡；随后 `media_probe(deliver/final.mp4)` 做一次成片真值核对（分辨率/fps/时长/响度/真峰）。
- 混排片不要用 `web_render_timeline`（它只服务纯 HTML 镜整片）。不要自己写 ffmpeg 拼片/混音命令。

## 6. 常见报错与处理

| 现象 | 原因 | 修法 |
| --- | --- | --- |
| `CS-USER-002` / filename 被拒 | 传了裸画布节点 id | 改 `@ref[节点标题]` 或 `upload_image` 的 `asset_id` |
| WN-09 error | 页面有 `<audio>` / WebAudio / `<video>` 缺 `muted` | 删音频标签；视频加 `muted playsinline preload="auto"`；旁白/BGM 交拼装层 |
| WN-04 error | 相对素材路径不在镜目录 | 先 `web_attach_shot_asset` 复制进 `web-native/<shotId>/assets/`，再写 `./assets/…` |
| WN-06 动作过早结束 | 入场动画在镜长 60% 前结束 | 加入覆盖整镜的缓慢推拉/背景动画，或延长主动画到镜尾 |
| 合成报跨 fps/画幅 | 生成镜与 HTML 镜 fps/画幅不同 | 重渲不一致镜或检查生成参数；统一到 OutputSpec 后再拼装 |
| 旁白比画面早/晚 | 把 `voiceOverNodeIds` 当按镜起点排 | 按零间隙顺序重排或调整镜长/旁白长度，核对音轨装配回执 |
| 成片更短/更长 | 生成镜真实时长与故事板估算差 | 以 `media_probe`/合成回执真值为准，必要时重写故事板镜长或重生成 BGM |
| 生成服务 `internal error` | 参考图/提示词组合或服务异常 | 简化提示词/换参考组合重试一次，仍失败如实告知用户并保留已成功镜 |
| 交付卡 openIssues 过时 | 重合成后旧的自动装配告警还在 | 以最新回执为准，必要时按总纲重新合成一次并核对卡片；交付回复如实说明 |

## 7. 自检清单（交付前）

- [ ] 前 3 秒有钩子（人/产品动作 + 钩子句），不是 logo/空镜/欢迎语。
- [ ] 人物、服装、场景、产品跨镜一致（对照人物/产品锚点）。
- [ ] 生成镜动作连续、无状态跳变；没有视频模型原生台词与旁白双重人声。
- [ ] HTML 叠层每行文案可静音阅读、在 9:16 安全区内、不挡产品主体；无 WN error。
- [ ] 价格/卖点/证据有来源；无编造功效/销量；广告合作标识按需保留。
- [ ] 成片画幅/分辨率/fps/时长符合 OutputSpec；响度约 −16 LUFS、真峰 ≤ −1.5 dBTP。
- [ ] 交付卡 route = `mixed`、无未处置告警；最终回复复述未决项。
