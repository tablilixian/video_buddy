# web-native 镜页嵌入图片 / 视频 / 音频素材 —— 完整方案（2026-12-16）

> 背景：正定隆兴寺会话（session-ff63999d）走通 web-native 9 镜后，模型想往 HTML 里放真实图片 / 视频素材，
> 只能 bash `cp` 进镜目录；`upload_image` 只上传不落画布本地参考；外链图片无正式下载工具；页面 `<video>`
> 逐帧渲染不 seek 视频；页面 `<audio>` 被 WN-09 硬拒。本文给出「素材进入镜页 → 页面引用 → 逐帧确定性渲染
> → 音频归属」的完整链路与落地批次。

## 1. 三条不可违背的既有约束

| 约束 | 来源 | 对素材方案的硬性含义 |
|---|---|---|
| 沙箱 opaque origin + CSP `connect-src 'none'` | H2 / §1.3 | 页面**禁外链**（WN-01）；所有素材必须落在镜目录内（相对路径）或 `data:` |
| 预检 WN-04 本地资产齐全 | `web-native/rules/media.ts` | 页面引用的每个相对路径必须在 `web-native/<shotId>/` 下真实存在 |
| 渲染 = 逐帧 seek + `captureBitmap()`，不采集页面音频 | `render-seek.ts` / `render-shot.ts` | 页面 `<audio>` / WebAudio 必静音且不同步（WN-09）；音轨只能来自后置 ffmpeg mux |

## 2. 素材从哪来（入口通道）

### 2.1 图片 —— `download_image(url)`（新增，R3）
- 入参：`url`（http/https）、可选 `title` / `name`。
- 链路：`assertSafeDownloadUrl`（CR-011 SSRF：拒 loopback/私网/链路本地/云元数据）→ `downloadBytes`
  （32MB / 4min，CR-010）→ **魔数嗅探**（png / jpg / webp / gif / bmp；拒 svg 与未知内容）→
  `saveLocalAssetBytes`（唯一落盘口，进资产历史）→ 画布图片节点（`isReference:true, referenceRole:'image'`，
  `toolName:'download_image'`）。
- 返回：`nodeId`（画布节点 id，`@ref` 可直接用）、`localPath`（`<项目>/assets/<assetId>.<ext>`）、
  `url`（同源托管 `/canvas-studio/assets/<projectId>/<file>`）、尺寸与字节。
- 与 `upload_image` 分工：`upload_image` 仍是「素材上传拿 Drama asset_id」的旧通道（外链图片也会补参考节点）；
  `download_image` 是「外链 → 本地参考素材」的正规入口，**不花钱、不依赖 Drama 后端**，专供创作参考与
  web-native 素材嵌入。

### 2.2 视频
- 视频页链接：既有 `download_video`（抖音 / B站 / YouTube 白名单 → yt-dlp → 项目资产 + 参考视频节点）。
- 本地文件：`attach_canvas_asset`（现成产物 → 画布节点）。
- 生成产物：`video_generate` / `video_composite` 自动落节点。

### 2.3 素材进入镜页 —— `web_attach_shot_asset`（新增，R4）
统一把「已在项目里的素材」复制（或派生）进 `web-native/<shotId>/assets/`，返回页面可直接引用的**相对路径**：

- 来源三选一：`nodeId`（画布节点 id） / `assetUrl`（同源托管 `/canvas-studio/assets/<pid>/<file>`，
  仅限当前项目） / `path`（项目目录内的本地绝对路径）。**外链 http(s) 拒绝**并提示先 `download_image`。
- 安全：来源路径必须落在本项目目录内（realpath 前缀校验 + `resolveAssetPathIn` 文件名白名单）；
  目标文件名 `[A-Za-z0-9._-]{1,96}`；大小按 `MEDIA_UPLOAD_LIMITS`；魔数与扩展名必须一致（`sniffMediaKind`）。
- 图片：原样复制 → `./assets/<name>.<ext>`。支持 png / jpg / webp / gif / bmp（与 `media-extension.ts` 白名单同源；svg 不在白名单 —— 矢量图直接内联 `<svg>`）。
- 视频三种模式（`videoMode`）：
  - `copy`（默认）：`ffmpeg -i src -c copy -an` 去音轨再落镜目录 → 页面写
    `<video src="./assets/xxx.mp4" muted playsinline preload="auto">`。去音轨保证「成片音轨只来自 mux」，
    不靠 `muted` 属性自律。
  - `poster`（+ `atSec`，默认 0）：抽该时刻一帧 PNG 当静态图，零运行时风险；页面用 `<img>` + CSS 动画。
  - `frames`（+ `frameFps` 默认 12 / `maxFrames` 默认 300 / 可选 `width`）：导出帧序列
    `./assets/frames/xxx/f_0001.jpg…`，页面用 `steps()` / `<img>` 序列或 canvas 精灵播放；
    帧序列是「胶片式」确定性画面，适合短镜头。
- 音频（filename ext = mp3/wav/m4a…）：**不复制**。明确拒收并指路：
  - 旁白：`tts_narration` → `web_render_timeline({ narrations:[{path, shotId}] })`
  - BGM：`music_generation` / `cut_audio` → `web_render_timeline({ bgmPath })`
- 回执：相对引用串（如 `./assets/<file>`）、落点、字节、视频的时长/尺寸/是否有音轨（去音轨后说明）、
  下一步用法（页面写 `<img src="./assets/…">` / `<video … muted>`，写完 `web_write_shot_html` 预检 WN-04 会核对）。

## 3. 页面引用与逐帧确定性（渲染侧改造）

### 3.1 图片 / 字体 / CSS / SVG
- 现有 WN-01 / WN-04 / `resources.ts` 已支持同目录相对路径（`<img src>`、`<image href>`、CSS `url()`、
  `@font-face`）；`./assets/...` 子路径经 `localPathOf` `normalize(join(dir, ref))` 天然可用。
- 无需改渲染：图片是静态像素，逐帧截屏即确定性。

### 3.2 页面 `<video>` —— 逐帧 video seek（R4 核心）
现状：`seekRuntimeScript` 只对 `document.getAnimations()` 做 `currentTime = timeMs`；`<video>` 的
`currentTime` 不在动画表内，逐帧截屏会停在首帧或按真实墙钟播放 ⇒ **不确定**。

方案：扩展 seek runtime（`src/web-native/render-seek.ts`）：
1. 新增第三参数 `hasVideo`（缺省 `false`）。`inject-runtime.ts` 静态检测页面含 `<video\b` 时传 `true`。
   **`hasThree=false && hasVideo=false` 时输出与历史一字不变**（既有镜零回归）。
2. `handle()` 在 `applyTime(timeMs)` 之后、两拍 rAF 与预热 tick 之前调用 `seekVideos(timeMs/1000)`：
   - 等所有 `<video>` 进入 `readyState ≥ 1`（`loadedmetadata`，超时 10s 报 ack `ok:false` 指明 `video#i`）；
   - `pause()` 每个 video（禁真实播放，杜绝墙钟漂移）；目标时间 = `min(t, duration - ε)`；
   - 设 `currentTime = target`，等 `seeked` 事件（超时 3s 判失败）或目标已达成（`|currentTime - target| ≤ 0.05`）；
   - 若 `requestVideoFrameCallback` 可用，seek 后再等一帧呈现回调（超时 500ms 容忍）；
   - 回读 `currentTime`，把 `videoSeeked` / `videoDriftMs` 写进 ack；任何 video 失败 ⇒ ack `ok:false` + reason
     （定位到第几个 video）。
3. `judgeSeekAck` 不变：`ok:false` 即拒收并进入 `badAck`；动画 drift 仍按 1ms 判，video 自己的量化误差
   （1/videoFps）由 runtime 内部按 0.05s 容差处理，不混进动画 drift。
4. WN-09 收紧：`<video>` 仍为 warning 级（合法画面素材），但**缺 `muted` 属性判 error**：
   逐帧渲染不采页面音频、且未静音的视频在真机上可能自动播放；去音轨由 `web_attach_shot_asset copy` 负责，
   `muted` 是第二道保险。页面自带 `<audio>` / WebAudio 仍硬拒。
5. 性能与边界：逐帧 `currentTime` seek 在 Chromium 上 ~5–30ms/帧（长片建议 `frames` 或 `poster`）；
   视频编解码器需 Chromium 支持（H.264 mp4 / VP9 webm）；页面里视频的裁切、缓动、层叠仍由 CSS 动画完成
   （CSS `transform` / `clip-path` 对 `<video>` 元素生效），与 video 内部帧率解耦。

### 3.3 音频
- 页面内音频继续硬拒（WN-09 不动摇）。
- 既有：逐镜旁白 `narrations`、整条旁白 `narrationPath`、BGM `bgmPath`（`web_render_timeline` 就地混音 +
  −16 LUFS 响度对齐）。
- 规划（下一批）：`web_render_timeline` 增 `audioCues: [{ path, atSec, volume? }]`，按成片绝对时间用
  `adelay + amix` 混入，服务页内音效（SFX）；本轮只落设计，不动 `mux.ts` 回归面。

## 4. 缓存与指纹

- `web_render_shot` 的无变更复用指纹（`source-fingerprint.ts`）：除 `index.html / data.json / tokens.css` +
  渲染参数外，**把镜目录 `assets/**`（递归、排序、相对路径 + 大小 + sha256）纳入指纹**；任何素材增删改
  ⇒ 指纹变化 ⇒ 重渲，不会拿旧成片冒充。
- `web_render_timeline` 的 `judgeSegmentReuse`（mtime 口径）：取镜目录 `assets/**` 的最新 mtime 作为
  `assetMtimeMs` 一并比较，素材比 mp4 新即重渲该镜。

## 5. 预检（WN）变化清单

| 规则 | 变化 |
|---|---|
| WN-01 | 不变（外链仍 error） |
| WN-04 | 不变（`./assets/...` 必须存在；attach 已落盘） |
| WN-09 | `<video>` 缺 `muted` 由「仅告警」升级为 **error**（文案指路：`muted` + `web_attach_shot_asset copy` 已去音轨）；合规 `<video src muted>` 仍 warning（既有测试口径不变） |
| 新增 | 无新增规则 ID（素材大小/格式在 attach 工具层拒收） |

## 6. 工具与文档登记清单

- 新工具 2 个：`download_image`、`web_attach_shot_asset`（`src/host-tools-web-media.ts`）。
- 接线：`host-tools.ts` spread；`tests/tool-registry.test.mjs` 名单与计数；`src/tool-presentation.ts` 展示表；
  `tests/skill-tool-refs.test.mjs` TOOL_SOURCES 补新文件。
- 文档：`docs/canvas-studio-tools.md` 两行；`skills/canvas-studio-creation/references/toolchain-*.md` 表格行
  （web-native 契约同步门禁要求参数双向对账）；`web-native-authoring.md` 素材嵌入章节；
  `upload_image` 描述补「外链图片正规入口是 download_image」。
- 预算：`stage-budget.ts` 的 S2 `STAGE_DELIVERABLES` 已含 `download_image` / `web_attach_shot_asset`；
  联网调研计量 `webResearch`（`web_search / web_fetch / web_image_search`）不占产出闸。

## 7. 落地分期

| 期 | 内容 | 状态 |
|---|---|---|
| P1（本轮） | `download_image`、`web_attach_shot_asset`（copy/poster/frames）、指纹纳入 assets、`<video>` 逐帧 seek、WN-09 muted error、文档与测试 | 实现中 |
| P2（下批） | `web_render_timeline.audioCues`（页内音效按成片时间混入）、`poster + ken-burns` 配方示例、精灵图帧序自动生成 helper | 设计完成，未动工 |
| P3（观察后） | 逐镜缓存跨会话复用、`assets` 体积配额 warning、视频帧率与镜 fps 对齐提示 | 待真机数据 |
