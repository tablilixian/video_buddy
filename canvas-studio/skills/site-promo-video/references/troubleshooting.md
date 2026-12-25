# 故障排查（网站推广片）

> 先查这张表；表里没有的，契约类问题查 `canvas-studio-creation/references/tool-contracts.md` 与 `quick-reference.md`，不要读插件源码（`src/` / `lib/` / `scripts/` / `tests/` / `docs/` 会被工具层拒收）。

## 1 站点抓取与素材

| 症状 | 原因 | 修法 |
|---|---|---|
| `web_fetch` 返回内容很少 / 只有导航 | 站点是前端渲染（SPA）或内容在子页 | 再抓 1 个关键子页（功能 / 定价 / 关于）；仍拿不到就用 `web_search` 找公开介绍，或请用户贴一段官网文案；**不假装看到了页面** |
| `site_probe` 的 `images[]` / `videos[]` 为空 | 资源由前端 JS 动态拼接或需登录，静态源码里没有字面量；也可能官网本身就没有视频（如 PlaysOut） | 先确认页面/资源里是否真的没有视频：确实没有就立刻改用官网真实图片 + HTML/CSS/SVG 图形动效，不要空转找视频、不要伪造视频或界面；只是抓不到静态资源时，不写 `bash curl + grep` 刨源码，请用户上传截图 / 录屏或改纯排版镜 |
| `site_probe` 报流向受限网络 / 重定向被拒 | SSRF 护栏命中环回 / 私网 / 云元数据（含 302 后目标） | 停止换路重试；只用用户给定的公网官网地址，不绕过护栏 |
| `site_probe` 资源标 `confidence: "medium"` | 来自同源 JS 字符串字面量，非 DOM 确定属性 | 下载后 `read_image` / `media_probe` 核实是否真实可访问，再入镜 |
| `web_fetch` 返回登录墙 / 验证页 | 需要登录或反爬 | 不绕过；请用户提供截图或文案，或只用公开页面能确认的事实 |
| 不知道官网配色 | `web_fetch` 不返回 CSS 与截图 | `site_probe.brandColors` 仅作候选；`download_image` 下官网 logo / 图标 / OG 图 → `inspect_image` 的 `colors` / `sample` 取实测近似色；非 PNG 用 `read_image` 目测 |
| `download_image` 报「不是可识别的图片」 | 链接指向网页、SVG 或视频 | 换图片直链（png / jpg / webp / gif / bmp）；SVG logo 找官网 PNG 形态（apple-touch-icon、og:image）或请用户上传 |
| `download_video` 报不支持该站点 | 它只支持抖音 / B 站 / YouTube 视频页白名单 | 官网自托管视频改走 `site_probe` → `download_site_video({ url })`；拿不到直链请用户在画布上传，再用节点 id 接入 |
| `download_site_video` 报「不是可识别的 MP4 / WebM」 | 直链指向网页 / 图片 / 需登录，或返回了 HTML 兜底页 | 换 `site_probe.videos[]` 里的其他直链；仍失败就请用户上传，不用 bash curl 绕过护栏 |
| 不知道官网视频该截哪几秒 | 视频较长、画面信息密度不均 | `video_contact_sheet({ nodeId })` 出一张拼贴图 + 一次 `read_image`，按「格号→秒数」映射写 `data-wn-start` / `data-wn-end`；不反复 `bash ffmpeg tile` |
| 预检 WN-04「资产不存在」 | 直接写了 `./assets/x.png` 但没搬素材 | 先 `web_attach_shot_asset({ shotId, nodeId | assetUrl | path })`，用回执给的相对引用再写 `src` |
| 透明叠层带底色 / 边缘发黑 | 叠加层不是透明 PNG，或复制时被压平 | `inspect_image({ filePath, mode: "profile" })` 确认色彩类型为 RGBA；不是透明图就不要做三层叠层，改静态卡片 |
| 卡片里的图被拉伸变形 | 写死宽高又没设 `object-fit` | `.card img { width: 100%; height: 100%; object-fit: cover; }` 或 `contain` |

## 2 写 HTML 与预检

| 症状 / 规则 | 原因 | 修法 |
|---|---|---|
| `web_write_shot_html` 拒收 `@file:` | 不接受文件引用 | 把整份 HTML 字符串作为 `html` 传入 |
| 拒收「route 未锁定」 | 意图卡没填 `route` | 意图卡 `route` 填 `web-native`；已落地后改路线重调 `confirm_intent_card` |
| WN-01 | 页面里有 `http(s)://`、`@import` 远程、CDN 字体 | 全部删掉，素材走 `./assets/…` |
| WN-02 / WN-06 | 写了 `<script>`、`rAF` / `setTimeout` / `Math.random` / `Date.now`，或动画太短 | 非 3D 镜零 `<script>`；动画改纯 CSS `@keyframes`，时长撑到镜长 60% 以上（见 `references/motion-recipes.md`） |
| WN-03 | 写了系统字体名或远程字体 | 只用 `var(--wn-font-display)` / `var(--wn-font-body)` |
| WN-05 | `body` 缺 `data-canvas` 或画幅写错 | 16:9 写 `data-canvas="1920x1080"`，竖屏写 `data-canvas="1080x1920"` |
| WN-07 | `data-bind` 的键不在 `dataJson`、占位不是 `___`、绑在带子元素的容器上 | 键逐字对齐；绑最内层纯文本元素；`dataJson` 与 HTML 同一次调用传 |
| WN-09 | 页面有 `<audio>` / `AudioContext`，或 `<video>` 没 `muted` | 删音频元素；`<video>` 加 `muted`；声音只走 `web_render_timeline` |
| WN-11 / WN-12 / WN-13 | SVG 表现属性里写 `var()`；`<svg>` 里放 `<div>`；虚线长度对不上 | 改 `style="fill:var(...)"`；换 SVG 元素或包 `<foreignObject>`；`stroke-dasharray` 等于线长 |
| 文案写死也能过预检，但改稿要重写全文 | 没有走 `data-bind` | 所有可见文字 / 数字都绑 `data-bind`，改稿只改 `dataJson` 或 HTML 一次 |

## 3 画面与预览

| 症状 | 原因 | 修法 |
|---|---|---|
| 三帧预览里看不到标题 / chips | 入场动画延迟太晚，或父容器 `overflow: hidden` 裁掉 | 把延迟提前到镜长的前 25%；检查遮罩容器高度是否 ≥ 行高 |
| 切点发黑 / 首帧全空 | 所有元素都从 `opacity:0` + 延迟入场，t=0 没有任何可见层 | t=0 保留底色/框架/标题锚/主体至少一层可见；必要时让第一条入场在 0s 立即生效 |
| 视频只剩局部 / 被裁到只看见左上或某个角 / 放大发糊 | 用超尺寸 `.pan` 容器 + 负偏移局部放大（如 `2560×1440; left:-640; top:-300`），或把 16:9 视频 `cover` 塞进 9:16 容器 | 改完整 16:9 原比例画框 / 上下留黑 / 分屏；轻裁保持关键主体/UI 完整（可见 ≥80%、放大 ≤1.25×）；下载后先抽原片关键帧确认再写布局 |
| 竖屏里视频缩成小卡、大标题压住视频 | 版式把文字当主角、卡片太矮，视频只剩邮票大小 | 给视频留出主要视觉面积（宽占画面主体、高度足够看清内容）；大标题与视频分层，不压主体；至少 7 镜（或该片核心镜）让动态素材成为主角 |
| 相邻镜一会浅色一会深色、风格跳 | 故事板 §02 没定主底或逐镜翻转底色，整屏覆盖 `.paperbg` 未被 token 检查拦住 | 全片固定主底；反白只在章节边界 1–2 次并配转场；交付前看整片拼条人眼核对明暗连续性 |
| 字幕单行溢出 / 按钮重叠 | 旁白句太长或 CTA 与字幕都放在底边 | 提前把长句拆短/分行；字幕与 CTA 分处独立区域；成片抽帧检查安全边距与重叠 |
| 站点视频不动 / 只显示首帧 | `videoMode` 是 `poster`；或 `<video>` 没 `muted`；或 `data-wn-start` / `data-wn-end` 超出源片时长 | 重新用 `videoMode: "copy"` 入镜；`<video muted playsinline preload="auto">`；先 `media_probe` 看源片时长再定片段 |
| 站点视频出现得太早 / 太晚 | `data-wn-delay` 没设或设错 | `data-wn-delay` 是镜内起始秒；要等卡片入场后再播就设 0.3–0.6 |
| 竖屏画面挤成一团 | 直接套了 16:9 版式 | 按 `references/workflow-and-storyboard.md` 的竖屏版式重排：单列、卡片 ≤960px 宽、底部留空 |
| 文字溢出画幅 | 字数超了或字号太大 | 16:9 大字每行 ≤14 字、9:16 ≤10 字；手动 `<br>` 换行；必要时降字号 |
| 多块面板同时出现 | 轮播 keyframes 的 `0%` 没写 `opacity: 0` | 带延迟的面板用 `both` 时延迟期间取 0% 状态，0% 必须是隐藏态（见 R6） |

## 4 故事板与时长

| 症状 | 原因 | 修法 |
|---|---|---|
| 写故事板被拒「薄旁白」 | 仅知识型：某镜旁白 <30 字且计划镜长 ≥4s（网站推广片不设此门禁） | 知识型按回执「还差 N 字」补齐；网站推广片不会因短句被阻断，直接落地 |
| 被拒「有阻断项」 | `assets` 有 `pending`、总时长与 `meta.targetDuration` 不符、缺 `promptEn` / `acceptance`、旁白缺 `shotRef` | 逐项清：素材改 `ready` 或 `waived`；时长对齐；补字段 |
| 镜长和写 HTML 时不一致 | 旁白实测回写改了镜长 | 以故事板回写值为准：改 `data-shot-seconds` 与动画秒数 → 重新 `web_write_shot_html` → 三帧预览 → `web_render_shot` |
| 想改某镜时长被拒 | 已实测镜的镜长锁定 | 改旁白文本重调 `tts_narration`，由实测重新回写；不要手改已锁定的镜长 |
| 旁白超 12 段 / 有镜没合 | `lines` 上限 12 段，或同一 `shotRef` 写了多条 | 一镜一段、合并多句；镜数 >12 时分多次调用 `tts_narration` |

## 5 旁白、配乐与成片

| 症状 | 原因 | 修法 |
|---|---|---|
| 调 `tts_narration` / `music_generation` 被拒收 | 未加载对应能力槽位 skill | 先 `skill(name=…)` 加载 `voiceover-writing` / `music-prompt-writing` |
| `web_render_timeline` 报「旁白文件不存在」 | `path` 用了 `clips[].url` 或相对路径 | 用 `<项目目录>/assets/<nodeId>.mp3` 绝对路径；先 `ls <项目目录>/assets` 确认文件名 |
| 报「narrations 的 shotId 不在 shotIds 里」 | `shotId` 拼错或大小写不一致 | 逐字用故事板镜 id（如 `S1-Sh2`，不是 `s1-sh2`） |
| 报「narrationPath 与 narrations 互斥」 | 两个都传了 | 逐镜旁白只传 `narrations` |
| 成片时长比目标长 | BGM 比成片长（自动截断仍告警）或旁白回写拉长了镜长 | 先 `cut_audio` 把 BGM 裁到成片时长；旁白超长则改短文本重合成 |
| 成片响度 / 真峰超交付闸 | 混音没校正或 BGM 过响 | 看回执「混音与响度」行；调 `bgmVolume` 后再调一次 `web_render_timeline`，**不要手写 ffmpeg 压限** |
| 改了一镜但成片没变 | 没有覆盖写同一 `shotId`，或跳过了逐镜 `web_render_shot` | 改稿覆盖写同一 `shotId` → 三帧预览 → `web_render_shot` → 再 `web_render_timeline` 一次 |
| `web_render_shot` 渲了 draft 想升级 | 先渲了草稿 | 直接 `web_render_timeline({ shotIds, quality: "high" })` 会自动把草稿镜升级，不必逐镜重调 |
| 分镜托盘没有逐镜片段 | 跳过了逐镜 `web_render_shot` 直接 timeline | timeline 不落逐镜节点也不绑托盘；补跑逐镜 `web_render_shot`（顺序：先逐镜再 timeline） |
| `cd` 进子目录命令超时 / 被拒 | 创作会话禁止 `cd` 进子目录 | 用相对路径操作，例如 `ls -1 web-native` |
