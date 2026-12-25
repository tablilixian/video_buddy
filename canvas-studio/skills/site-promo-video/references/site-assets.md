# 官网素材：获取、入镜与降级（网站推广片）

> 一句话：**官网内容一律用真实素材或官网文案**——不重绘 logo、不编造界面、不假装截了图。
> 工具参数以 `canvas-studio-creation/references/tool-contracts.md` 与 `references/toolchain.md` 为准；本册只讲网站推广片的素材做法。

## 1 真实性底线

- logo、字标、产品界面、截图、站点视频：只来自**官网**或**用户授权素材**；不用生成模型重绘、近似、补全或「美化」品牌标识。
- 官网公开的图片（logo、图标、OG 图、产品图）可用于推广该网站本身；不挪用竞品素材、第三方图库图或带水印的图。
- 画面里的界面文字、功能名、数字必须与官网一致；读不清的截图宁可不用，也不猜字。

## 2 图片素材：三条来源

| 来源 | 做法 | 注意 |
|---|---|---|
| `site_probe` 拿到的官网图片直链（**主路径**） | `site_probe({ url })` → `images[]`（og:image / icon / `<img>` / CSS url / JS 字面量）→ `download_image({ url, title })` → 返回 `nodeId` / `localPath` / `url` | `download_image` 只收 png / jpg / webp / gif / bmp 直链（SVG 与网页地址会被拒收）；SSRF 护栏 + 32MB 上限；不花钱 |
| 用户上传 / 画布已有图片节点 | 直接用节点 id 或 `@ref[标题]` | 最真实、最省事；先 `list_references` / 看画布有没有现成素材 |
| 官网 SVG logo | 优先找官网的 PNG 形态（apple-touch-icon、og:image、图标 PNG） | `download_image` 不收 SVG；`site_probe` 会自动跳过 SVG 并告警；都没有就请用户上传 PNG 版，不用手描近似 |

- **图片链接从 `site_probe` 来，不要自己 `bash curl` + `grep` 刨 HTML/CSS/JS**。`web_fetch` 只给 markdown 正文（资源属性全被剥离），`site_probe` 才给结构化直链；`confidence: "medium"` 的 JS 字面量必须下载后核实内容与版权。
- 下载完先用 `read_image(file_path=…)` 看一眼图本身（是不是官网 logo、有没有水印、清不清楚）；要裁切或取局部用 `image_crop`；要定位截图里的界面区域可用 `inspect_image` 的 `grid` / `bbox-dark` / `bbox-bright`。
- 取品牌主色用 `inspect_image({ filePath, mode: "colors" })` 或 `mode: "sample"`（只支持 PNG）；非 PNG 用 `read_image` 目测近似。`site_probe.brandColors` 只是候选提示，**不得直接写进 tokens 而不核验**，别为取色去写脚本。

## 3 入镜：`web_attach_shot_asset`

`web_write_shot_html` 只写 HTML 与 `data.json`，**不搬素材**。素材必须先用 `web_attach_shot_asset` 搬进该镜目录，拿回相对引用再写进页面：

```text
web_attach_shot_asset({ shotId: "S1-Sh2", nodeId: "<画布节点 id>" })
  → 返回 ./assets/xxx.png（或 ./assets/xxx.mp4）

web_attach_shot_asset({ shotId: "S1-Sh2", path: "assets/<本地文件>.png", name: "hero" })
  → 返回 ./assets/hero.png
```

- 三种来源任选其一：`nodeId`（画布节点）/ `assetUrl`（同源资产 URL）/ `path`（项目内本地路径）；外链图片先 `download_image` 落成项目资产。
- `assets/**` 已纳入渲染指纹：换素材后 `web_render_shot` / `web_render_timeline` 会自动重渲该镜，不用手动清缓存。
- 页面里只写本地相对路径：`<img src="./assets/hero.png">` 或 CSS `url(./assets/hero.png)`；**禁** `http(s)://`、CDN、远程字体（WN-01 判 error）。

## 4 视频素材：让官网视频真实播放

**前提**：镜页里的视频文件必须已经在项目里（用户上传成画布视频节点，或项目资产目录里有文件）。`download_video` 只支持抖音 / B 站 / YouTube 视频页白名单，官网自托管的 mp4 直链不在白名单，不要拿它硬试；官网视频主路径是 **`site_probe` 拿 `videos[]` → `download_site_video({ url })` 落地并建画布节点**（见 4.3）。视频较长、不知挑哪段时先 `video_contact_sheet({ nodeId })` 一次出拼贴图 + `read_image` 一次选段。

### 4.1 三种 `videoMode`

| 模式 | 传参 | 页面写法 | 什么时候用 |
|---|---|---|---|
| `copy`（缺省） | `videoMode: "copy"` | `<video src="./assets/xxx.mp4" muted playsinline preload="auto"></video>` | 要让官网视频在成片里**真实播放**（宿主逐帧对 `<video>` 做 `currentTime` seek） |
| `poster` | `videoMode: "poster", atSec: 2` | `<img src="./assets/xxx.png">` | 拿不到可播文件、或只想用一帧静图配 CSS 推近（零运行时风险） |
| `frames` | `videoMode: "frames", frameFps: 15, maxFrames: 90` | `<img>` 序列或 `steps()` 播放 | 需要逐帧精确、又不想依赖视频解码的短片段 |

### 4.2 `copy` 模式的片段参数（源片秒）

- `data-wn-start`：入点（缺省 0）；`data-wn-end`：出点（缺省片长）；`data-wn-delay`：镜内起始秒（缺省 0，之前停在入点）。
- 带 `loop`：在 `[start, end)` 内循环；不带：播到出点定格。例：

```html
<video class="site-video" src="./assets/site-demo.mp4" muted playsinline preload="auto"
       data-wn-start="4" data-wn-end="9" data-wn-delay="0.3" loop></video>
```

- `<video>` **必须 `muted`**（WN-09：带音轨或缺 `muted` 判 error）；不要写 `autoplay` 并指望它按墙钟播——时间由宿主逐帧 seek 驱动，`autoplay` 在逐帧渲染下不可靠。
- `download_site_video` 回执已带实测时长与分辨率；要挑哪一段用 `video_contact_sheet({ nodeId })` 出一张带「格号→秒数」映射的拼贴图 + `read_image` 一次选定，再写 `data-wn-start` / `data-wn-end`（通常取官网演示里信息最密、镜头最稳的 4–6 秒），不要反复 `bash ffmpeg tile` 逐帧翻找。
- 视频在页面里的位置与尺寸按官网首屏比例摆：常见做法是放在一个圆角卡片里，卡片本身用 `overflow: hidden` + `border-radius`。**只有当卡片与源视频同为 16:9 时**才可用 `object-fit: cover`；16:9 素材要进竖屏/其他比例容器时，改用完整原比例画框、`object-fit: contain` + 留黑边或分屏，禁止把 16:9 视频 `cover` 硬裁进 9:16、禁止超尺寸容器放大填满或用负偏移裁局部（真机英文版 `.pan` 放大 2–4× 只留下原片 25–36%，主体被裁掉、画面发糊）。轻裁上限：主体/关键 UI 完整可读、可见内容 ≥80%、整体放大 ≤1.25×。

### 4.3 站点视频没有本地文件时

1. 先看用户是否已上传（`list_references` / 画布视频节点）；有就按 4.1 `copy` 接入。
2. 调 `site_probe({ url })` 拿 `videos[]`；把官网自托管的公开 `.mp4` / `.webm` 直链喂给 `download_site_video({ url })`（逐跳 SSRF 护栏 + 魔数校验 + 128MB 上限 + 建画布节点），再 `web_attach_shot_asset({ shotId, nodeId, videoMode: "copy" })` 入镜——只下官网自己的公开演示素材，不搬第三方/付费/需登录内容；`download_video` 只收抖音 / B 站 / YouTube 视频页，不要拿它试官网直链。
3. **最后兜底**：仅当 `download_site_video` 明确失败且用户已授权该直链时，才可用 `bash curl -L <url> -o <项目目录>/assets/<name>.mp4` 下载并 `web_attach_shot_asset({ shotId, path: … })`；**不得为绕开 SSRF 护栏而用 bash 重试被拒的内网 / 环回 / 云元数据地址**。
4. 抓不到直链 / 要登录：请用户上传文件，不绕过登录墙。
5. 用户拿不到视频：改用 `poster` 静图 + CSS 缓慢推近，或把这一镜改成纯排版 / 文案镜。

## 5 面板叠层（底图 + 视频 + 透明 UI 层）

当官网首屏是「界面里嵌着一段视频」（如演示面板），真实感最强的做法是三层叠放：

```html
<div class="panel">
  <img class="panel-bg" src="./assets/panel-bg.png" alt="">
  <video class="panel-video" src="./assets/panel-demo.mp4" muted playsinline preload="auto"
         data-wn-start="0" data-wn-end="6" loop></video>
  <img class="panel-ui" src="./assets/panel-ui.png" alt="">
</div>
```

```css
.panel { position: absolute; overflow: hidden; border-radius: 18px; }
.panel-bg, .panel-video, .panel-ui { position: absolute; inset: 0; width: 100%; height: 100%; }
.panel-video { object-fit: cover; } /* 仅当 .panel 与源视频同为 16:9；不同比例改 contain 并留黑边 */
.panel-ui { pointer-events: none; }
```

- 透明 UI 层必须是**用户提供或官网公开的透明 PNG 切图**：本 skill 没有浏览器截图工具，无法自己从官网截透明层；拿不到就别硬做三层，改「静态截图 + 推近」或「`poster` + 卡片边框」。
- 透明 PNG 用 `web_attach_shot_asset` 原样复制，alpha 不丢；用 `inspect_image({ mode: "profile" })` 确认色彩类型是 RGBA（不是带底色）。
- 三层几何按同一坐标系绝对定位（都用 `inset: 0` 或同一 `left/top/width/height`），避免缩放时错位。

## 6 没有截图工具时的降级决策表

本 skill 不提供网页截图 / 录屏工具（`web_fetch` 只返回 markdown 文本，`site_probe` 只解析静态 HTML/CSS/JS 源码）。按下面顺序选，**不要用生成模型画一个「像官网」的界面**：

| 手上有什么 | 怎么拍这一镜 |
|---|---|
| 用户上传了官网截图 / 录屏 | 首选：直接用画布节点 id（或项目内 `path`）`web_attach_shot_asset` 入镜；录屏按第 4 节 `copy` 播放 |
| `site_probe` 找到官网 OG 图 / 产品图 / 图标 / 视频 | `download_image` / `download_site_video` 下载后 `web_attach_shot_asset` 入镜；视频用 `video_contact_sheet` 选段 → 放进圆角卡片（卡片与源视频同比例），配缓慢推近与文案 |
| 官网没有任何视频/画布，只有图片（如 PlaysOut） | 不要等视频、不要伪造视频或界面截图；用官网真实图片（封面墙、Logo、图标）+ HTML/CSS/SVG 做数据/架构/节点图动效，至少用 8 个真实图片素材 |
| 官网素材很少 | 纯排版镜：品牌色底 + 官网文案大字（遮罩升行）+ 细线 / 进度条 / 数字，零素材风险且更快 |
| 官网只有 SVG logo | 找 PNG 形态或请用户上传 PNG；不要手描 |
| 用户要的是「真实点按操作」的录屏 | 如实说明：需要用户上传录屏；本片只能做官网内容展示，不做浏览器操作演示 |

## 7 素材清点清单（写故事板前过一遍）

- [ ] logo / 字标：PNG 可用（或用户已上传）
- [ ] 图标 / favicon：PNG 可用
- [ ] 首屏或产品截图：用户上传或官网可下载图；否则首屏镜改纯排版
- [ ] 站点视频：有本地文件（`copy`）或已决定用 `poster`
- [ ] 品牌色：`inspect_image` 取到近似值（`site_probe.brandColors` 仅作候选），或用户给了色值
- [ ] 所有素材来源记录在故事板 `assets`（`source: "user"`，状态 `ready`），交付前复述里写明来源与缺口
