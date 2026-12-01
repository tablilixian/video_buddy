# Web-Native 路线 · 开工前置标定（2026-12-01）

> 对应需求文档 [`HTML原生渲染路线-需求文档-20261201.md`](../../plans/HTML原生渲染路线-需求文档-20261201.md) §12.1 的三个阻塞决策（A/B/C）、§9.1 任务 8（性能标定）与 §8.3（确定性）。
> 全部数字为**本机实测**：MacBook / Apple M3 / 8 核 / 16GB / macOS，Electron 43.4.0（Chromium 150.0.7871.224）/ Node 24.18.1。
> 素材 = 真雪橇页 `hf-test/sled/index.html`（17KB，61 个动画实例，16 处 `infinite`，纯 CSS、零外链、系统字体）。

## 0. 结论速览

| 项 | 结论 | 是否推翻原文档 |
|---|---|---|
| **决策 A 分辨率** | `capturePage` 尺寸只由「窗口 DIP × 物理 DPR」决定，`enableDeviceEmulation` 的 `deviceScaleFactor` **完全无效** | **推翻 H3** |
| **决策 B 字体** | 强制内联 Noto Sans SC（项目已有 1MB woff2 / GB2312 6962 字 / OFL 合规）；沙箱下**必须**有 `ACAO`，现有路由没有 | **推翻「零外链即安全」** |
| **决策 C 音轨** | 页面内 `<audio>` 确认无声（成片只有 video 流），且走墙钟不同步 ⇒ 禁止自带音轨 | 补规范第 7 条 |
| **决策 F 软件 GL** | 软 GL 下 **WebGL 直接不可用**；且软 GL 也不给位级一致 ⇒ **不强制** | 维持 H6，但理由更新 |
| **性能（任务 8）** | 4K 900 帧 **108.1s**；1x 1080p **34.5s**；2x 降采样 **115.8s（比 4K 还慢）** | **推翻 §6.5 全部预算** |
| **`toPNG` 瓶颈** | 4K 单帧 **297.5ms**；换 `toBitmap` 直喂 rawvideo 降到 **82.4ms**（3.6×） | **H5 从 M3 优化升级为 M1 必做** |
| **LLM 过闸** | 原判据 **0/6**；修判据后 **5/6（83%）**，静态约束 6/6 全过 | **规则不修则产品不可用** |
| **确定性** | 视觉确定（PSNR 49.5dB / SSIM 0.9993），**位级不确定**（连续渲染 0 帧 md5 相同） | **推翻 §8.3「逐帧 md5 全等」** |

---

## 1. 环境底数

| 项 | 值 | 备注 |
|---|---|---|
| Electron | 43.4.0 | 项目 `dsh-plugin-desktop` 自带 |
| Chromium | 150.0.7871.224 | |
| Node（Electron 内置） | 24.18.1 | |
| 平台 | darwin / arm64 | Apple M3，8 核，16GB |
| 系统 Chrome | 158.0.8127.37 | 跨内核对照基准 |
| **随包 ffmpeg** | **6.0**（`Resources/ffmpeg/darwin-arm64/ffmpeg`） | `--enable-gpl --enable-nonfree` |
| 随包 ffmpeg 编码器 | `libx264` / `h264_videotoolbox` / `hevc_videotoolbox` / `prores_videotoolbox` / `libvpx-vp9` | **§6.5「硬件编码器待验」已验证存在** |
| 系统 ffmpeg | 7.1.1 (homebrew) | 探针此前用的是它，结论不可直接当随包结论 |
| 项目内置中文字体 | `noto-sans-sc-400.woff2` 0.95MB / `-700` 0.98MB | GB2312 全集 6962 字，OFL.txt 随包 |

> ⚠️ 随包 ffmpeg 是 `--enable-nonfree` 构建，与已知 **CV-201（发布前换 LGPL）** 同一笔债，本次不新增但需在交付清单里继承。

---

## 2. 决策 A：交付分辨率

### 2.1 硬事实（先纠正文档 H3 的错误假设）

实测四种控制方式，同一页同一视口 1920×1080：

| 方案 | 窗口 DIP | zoom | dsf | `innerWidth` | `capturePage()` 输出 |
|---|---|---|---|---|---|
| 基线 | 1920×1080 | 1 | 2 | 1920 | **3840×2160** |
| 强制 dsf=1 | 1920×1080 | 1 | **1** | 1920 | **3840×2160**（没变） |
| 960 DIP | 960×540 | 1 | — | 960 | 1920×1080（**裁切**，非缩放） |
| 960 DIP + zoom 0.5 | 960×540 | 0.5 | — | **1920** | **1920×1080** |

两条必须写进实现的约束：

1. **`enableDeviceEmulation` 必须在 `loadFile` 之后调用**。建窗前调用直接 **SIGSEGV**（复现两次）。
2. **`deviceScaleFactor` 只改 `devicePixelRatio`，不改 `capturePage` 的像素尺寸**。输出尺寸 = 窗口 DIP × 物理 DPR。因此文档 H3 写的「用 `enableDeviceEmulation({deviceScaleFactor:2})` 固定 DPR + 断言 `W*2`」在 1x 屏上**断言必失败**（1x 屏窗口 1920 DIP × 1 = 1920 像素），在 2x 屏上则是**恒真**（无法区分是否真的 2x 渲染）。
3. **`zoomFactor` 是 origin 级持久化的**。同一 `file://` origin 上一次设 0.5，下一次新窗口即使传 `zoom=1` 也继承 0.5。每次必须显式 `setZoomFactor` 并断言 `innerWidth`。

### 2.2 900 帧三档实测（真雪橇页，BGRA 直喂）

| 模式 | 捕获 / 交付 | 总耗时 | 吞吐 | 截图 | 序列化 | drain | 峰值内存 | 成片 | 管道 |
|---|---|---|---|---|---|---|---|---|---|
| **1x 原生** | 1920×1080 / 1080p | **34.5s** | 26.84 fps | 6.6ms | 23.7ms | 6.4ms | **491MB** | 2.16MB | 7.1GB |
| **2x 降采样** | 3840×2160 / 1080p | **115.8s** | 7.82 fps | 14.1ms | 93.3ms | 19.9ms | 667MB | 1.94MB | 28.5GB |
| **2x 直出** | 3840×2160 / 4K | **108.1s** | 8.38 fps | 14.1ms | 89.9ms | 14.7ms | 672MB | 5.20MB | 28.5GB |

**关键反常**：`2x 降采样`比`2x 直出`**还慢 7.7s**（多一道 lanczos scale，drain 从 14.7 涨到 19.9ms）。文档 §6.2 B 档写的「降采样编码成本与 1x 持平」只对了编码环节，**总成本仍是 1x 的 3.3 倍**。

### 2.3 画质（同帧 30，1920×1080）

| 对比 | SSIM | PSNR |
|---|---|---|
| 1x 原生 vs 2x 降采样 | **0.9541** | 26.1 dB |
| 4K 缩放 vs 2x 降采样 | 0.9928 | — |

差分图显示差异**只落在字形轮廓**（文字边缘发光），构图与色块零偏移。即：**2x 超采样的收益就是文字抗锯齿**。

### 2.4 建议

- **画质档 = 2x 直出 4K**（108.1s / 5.2MB / 最锐）。
- **草稿档 = 1x 原生 1080p**（34.5s，快 3.1 倍，代价是 SSIM 0.954）。
- **不推荐 2x 降采样**：比 4K 慢且只省 3.3MB，没有存在意义。
- 若必须交付 1080p 且要超采样画质：用 4K 直出后**离线**降采样（不占渲染时间），而不是在渲染管道里塞 `scale`。
- 体积口径：雪橇页 30s 4K = 5.2MB（纯 CSS 大色块，属压缩率上限）。真实内容按 3–5 倍估 ≈ **15–25MB/30s**，不是文档说的 50–200MB。

---

## 3. 决策 B：字体

### 3.1 沙箱加载矩阵（sandbox="allow-scripts"，无 allow-same-origin）

判据用 canvas `measureText` 实测宽度（差 4.65px = 字体真的生效；差 0 = 静默 fallback）。

| 用例 | 宽度差 | `fonts.status` | `fonts.check()` | 结果 |
|---|---|---|---|---|
| 沙箱 + `http` **无 CORS** | **0** | **`loaded`** | `false` | **静默失败** |
| 沙箱 + `http` `ACAO: *` | 4.65px | loaded | `true` | 成功 |
| 沙箱 + `http` `ACAO: null` | 4.65px | loaded | `true` | 成功 |
| 沙箱 + `data:` URL | 4.65px | loaded | `true` | 成功 |
| 无沙箱 + `http` | 4.65px | loaded | `true` | 成功 |

**三条结论**：

1. **`document.fonts.status` 不能作为 WN-03 判据**。不只是「纯系统字体页恒 `loaded`」——**连 `@font-face` 加载失败的页也恒 `loaded`**。文档 §5.2 只说了前一半。
2. **`document.fonts.check()` 是可靠的**：失败时返回 `false`，成功时 `true`。
3. **`measureText` 宽度差是最硬的判据**（能抓到 fallback），建议 `check()` + `measureText` 双验。

### 3.2 架构冲突（本次最重要的发现之一）

实测沙箱 iframe 请求子资源时的请求头：

```json
{ "origin": "null", "sec-fetch-site": "cross-site", "sec-fetch-mode": "cors", "sec-fetch-dest": "font" }
```

对照 `src/routes.ts`：

- `studioAuthority()`（`routes.ts:480`）：`if (... || context.secFetchSite === 'cross-site') return undefined` ⇒ **403**
- 字体路由（`routes.ts:3707`）**没有** `Access-Control-Allow-Origin` 头

**⇒ 按现设计，沙箱镜页连 `tokens.css`、字体、图片都取不到。** 这不是字体一条的问题，是 §6.2 H2（沙箱）与 §4.2（本地相对路径资产）、§6.6（tokens.css link）三者的**架构级冲突**。

三种解法，必须开工前选一：

| 方案 | 做法 | 代价 | 风险 |
|---|---|---|---|
| **S1 渲染专用放行路由**（推荐） | 新增 `/canvas-studio/web-native/<projectId>/…`，接受 `Origin: null` + `cross-site`，响应带 `ACAO: null`，只读、只服务项目 `web-native/` 目录 | 一处 `studioAuthority` 加白名单分支 | 需守卫：仅该前缀放行，且只 GET、只读、路径锁在项目目录内 |
| S2 全内联 | 字体 base64 + tokens 内联进每镜 HTML | 每镜 +1.4MB（woff2 base64 膨胀 33%） | 图片/视频素材无法内联，方案不完整 |
| S3 放弃沙箱 | 顶层同源加载 | 零改动 | **不可接受**：LLM 的 JS 可直打同源写接口（H2 的原始动机） |

### 3.3 建议

- **强制 Noto Sans SC**（项目现成，OFL 合规，GB2312 全覆盖），**不允许系统字体**——跨机掉字形不可检测、不可复现。
- 走 **S1 放行路由**（字体 + tokens.css + 镜内资产统一一条）。
- WN-03 判据：`hasFontFace ? (check() && measureTextDiff > 0.5) : FAIL`（没有 `@font-face` 且用系统字体 ⇒ 直接拒，不再只是 warning）。
- 单镜 HTML 体积：**不增加**（字体走路由，不进 HTML）。

---

## 4. 决策 C：HTML 镜自带音轨

实测页（CSS 动画 + `<audio autoplay loop>` 内联 440Hz 正弦 wav）：

```
__AUDIO__  {"state":"playing","paused":false,"ct":0,"vol":1}
__AFTER__  {"state":"playing","ct":0.451661}       ← 30 帧渲染完，音频才走 0.45s
成片流：  Stream #0:0 Video: h264 ...              ← 只有视频，无音频流
__OFFLINE__ {"ok":true,"len":8000,"peak":1}        ← OfflineAudioContext 可用
```

**结论**：

1. `<audio>` **确实在播**（`playState=playing`，`currentTime` 推进），但 `capturePage` 只取画面 ⇒ **成片恒无音轨**。
2. 更麻烦的是**时轴不一致**：音频走真实墙钟（0.45s），渲染走帧号（1.0s）。即使能采集，也对不上帧。
3. `OfflineAudioContext` 可用，是唯一潜在的「页面内程序化音效」路径，但需要把 AudioBuffer 导出 WAV 再交给 mux，且必须用帧号参数化 —— 复杂度高，**建议先进 §11「明确不做」**。

**建议**：规范加第 7 条「禁止 `<audio>` / `<video>` 音频轨 / `AudioContext` 发声」；WN 加 **WN-09**：扫 `audio`/`video` 标签与 `AudioContext` 构造，命中即 error。音轨唯一来源 = mux（TTS + BGM）。

---

## 5. 决策 F：是否强制软件 GL

### 5.1 能力差

| 后端 | WebGL | 渲染器 |
|---|---|---|
| 默认（硬件） | **可用**（WebGL2） | `ANGLE (Apple, ANGLE Metal Renderer: Apple M3)` |
| `--use-gl=swiftshader` | **`webgl: false`（完全不可用）** | — |

⇒ 强制软 GL 会**直接废掉所有 WebGL/3D 内容**。

### 5.2 确定性（跳帧 vs 连续）

| 场景 | 后端 | 两次渲染结果 |
|---|---|---|
| 跳帧（0/450/899，每帧等 120ms） | 硬件 | `f450`/`f899` **IDENTICAL**；`f000` **DIFF** |
| 跳帧 | 软件 | **全部 IDENTICAL** |
| 连续 120 帧（逐帧不等） | 硬件 | **0 帧相同**，PSNR 49.5dB / SSIM 0.9993 |
| 连续 120 帧 | 软件 | **0 帧相同**，PSNR 51.3dB |

补充诊断：

- 逐帧 PNG 比对显示**分叉点是随机的**（frame 0 DIFF、1–3 SAME、4 DIFF、5 SAME…），不是累积漂移。
- 分叉时读回的 `currentTime` **完全正确**（0 / 33.333 / 66.667 / 100），61 个动画数量与 timing 也一致（往返后 `DIFFCOUNT=0`）。
- ⇒ 不是 seek 逻辑问题，是 **GPU 光栅化在快速连续重绘下的微小舍入**。

### 5.3 结论

- **不强制 SwiftShader**：废 WebGL、慢 37%（16.8 vs 26.8 fps），且**依然不给位级一致**。
- 确定性口径正式收窄为两级：
  - **L1 视觉确定**（可作为验收判据）：同一输入两次渲染 **PSNR ≥ 45dB 且 SSIM ≥ 0.999**。实测 49.5dB / 0.9993，留有余量。
  - **L2 位级确定**（不承诺）：需要每帧充分等待 + 稳定 GL 上下文，代价数倍，收益仅「好看」。
- **md5 只用于「同帧连截」**：同一位置连截两次 **完全一致**（已验证 `sameSettle=0`），这才是截图 API 的可靠断言面。
- 对外文案：**禁止裸写「确定性」**，必须带「同机同驱动 + 视觉一致（PSNR≥45dB）」的限定。

---

## 6. 任务 8：性能标定与 `toPNG` 瓶颈

### 6.1 像素路径对比（60 帧，1080p 与 4K）

| 路径 | 1080p 序列化 | 1080p 吞吐 | 4K 序列化 | 4K 吞吐 | 4K 900 帧外推 |
|---|---|---|---|---|---|
| `toPNG()` | 95.2ms | 9.41 fps | **297.5ms** | **3.14 fps** | **286s（4.8 min）** |
| `toBitmap()` 直喂 rawvideo | 19.9ms | **27.7 fps** | 82.4ms | 9.25 fps | **97s** |

- 1080p 提速 **2.9×**，4K 提速 **2.9×**（序列化 3.6×）。
- **4K + PNG 直接击穿 3.5 分钟预算**（286s），且这是纯 CSS 大色块的下界。
- `Buffer.from(toBitmap())` 的额外深拷贝**无收益**（19.75 → 19.89ms，噪声内），不必加。
- `h264_videotoolbox` 相比 `libx264` **无提升**（28.34 vs 27.73 fps，噪声内）——瓶颈不在编码器，在像素搬运。videotoolbox 只让成片从 0.23MB 涨到 1.33MB。

### 6.2 空间与内存

- 峰值内存 **491MB（1x）/ 672MB（4K）**，**远低于 1.5GB 预算**。
- 管道流量：1x 7.1GB / 4K 28.5GB（900 帧），**零中间帧落盘**（H4 背压生效，`drainCount=900` 说明每帧都触发过背压，队列深度≈1）。
- 成片：雪橇页 30s @1080p = 2.16MB，@4K = 5.20MB。

### 6.3 对文档的修正

| 文档原表述 | 实测 |
|---|---|
| §6.5「单实例 ≤3.5 分钟，实测外推 77s」 | 77s 是**纯色块 + PNG 路径**的巧合；真实雪橇页 4K 需**108s（BGRA）/ 286s（PNG）** |
| §6.2 H5「`toPNG` 不得在主线程，M3 前解」 | **必须 M1 就解**：不解则 4K 不可用。解法不是「移出主线程」，是**换 `toBitmap` 直喂 rawvideo**（更简单，且省掉整个 PNG 编码环节） |
| §6.2 B 档「降采样编码成本与 1x 持平」 | 总成本是 1x 的 **3.3 倍**（115.8s vs 34.5s） |
| §6.5「硬件编码器待验」 | 已验证存在（videotoolbox 三个编码器），但**无性能收益**，可作兼容性后备而非常规路径 |

---

## 7. LLM 过闸通过率

### 7.1 采样方法

- **双盲**：只给创作规范（§4 的 1–6 条 + 视觉要求），**不给任何 WN 规则与判据**，避免针对性规避。
- 题材：6 镜科普（为什么天空是蓝色的），每镜 5s / 1920×1080。
- 判据：自写 WN 静态检查器（WN-01/02/03/04/05/07）+ 运行时检查器（WN-06/08）。
- **检查器先做反向变异自证**：5 个应拒样本全部抓到（CDN / `Math.random` / `setTimeout` / 缺资产 / `{{token}}`），2 个不该误报样本全部放过（`<pre>` 里的 `Math.random()`、`new Date(固定值)`）。

### 7.2 结果

| 规则 | 通过 | 说明 |
|---|---|---|
| WN-01 零外链 | **6/6** | 全部零外链 |
| WN-02 零不确定源 | **6/6** | **零 `<script>` 标签**，全部纯 CSS 动画 |
| WN-03 字体 | 6/6 | 全部用 `"Noto Sans SC"` + `tokens.css` |
| WN-04 本地资产 | 6/6 | |
| WN-05 画幅 | 6/6 | 全部 1920×1080 + `overflow:hidden` |
| WN-07 `data-bind` | **2/6** | 4 个样本没用绑定机制（规范这条执行率最低） |
| WN-06 时长覆盖（**原判据**） | **0/6** | 见下 |
| WN-06（**修正判据**：finite 覆盖 ≥60%） | **5/6** | 唯一失分 shot-01 只覆盖 45% |
| WN-08 seek（**原判据**：diff=0） | **1/6** | 见下 |
| WN-08（**修正判据**：同帧连截一致） | **6/6** | |

### 7.3 三个规则缺陷（都是「会挡死正常素材」）

**① WN-06 原判据要求 `maxEndTime ≈ 镜时长`，挡死「入场动画 + 末态静止」**

LLM 的典型写法是 `fadeIn 0.9s ease 0.15s both`：2.25s 播完，剩下 2.75s 静止。这是**正常且专业**的分镜做法，但原判据判 FAIL（0/6）。改为「finite 动画覆盖 ≥60% 镜时长」后 5/6。

**② WN-08 原判据要求「像素 diff = 0」，真实素材达不到**

雪橇页往返 seek 同一帧：60 帧差 0 字节，300 帧差 60 像素（0.0007%），700 帧差 442 像素（0.0053%，最大通道差 34）。差异是**抗锯齿边缘**，视觉不可见。原判据会让**所有真实素材 FAIL**。

**③ WN-03 用 `document.fonts.status` 是空转**

见 §3.1：连 `@font-face` 加载失败的页都返回 `loaded`。

### 7.4 结论

- **LLM 完全能写出过闸的 HTML**：静态约束（无外链、无脚本、无随机、定尺）**100% 遵守**，6 个样本零 `<script>`。
- **通过率的天花板由规则判据决定，不是模型能力**：原判据 0/6，修判据后 **5/6（83%）**。
- **WN-07 是唯一真实的内容短板（2/6）**：规范需给出正例（`<span data-bind="x">___</span>`）并把「数字必须占位」提到更靠前的位置。
- 修正后的 WN 规则集（见 §8）可直接作为 M1 的判据基线。

---

## 8. 需求文档需要同步的修正（清单）

| # | 位置 | 原表述 | 应改为 |
|---|---|---|---|
| 1 | §6.2 **H3** | `enableDeviceEmulation` 固定 DPR + 断言 `W*2` | 断言改为「`capturePage` 尺寸 = 窗口 DIP × 物理 DPR」，并**显式断言 `innerWidth === 画幅`**（zoom 生效）；`enableDeviceEmulation` 只在 load 后调，且不得用于改输出尺寸 |
| 2 | §6.2 **H5** | `toPNG` 移出主线程（M3 前置） | **M1 必做**：改用 `toBitmap()` + `-f rawvideo -pix_fmt bgra`；`toPNG` 仅保留给封面单帧 |
| 3 | §6.2 **B 档** | 降采样「编码成本与 1x 持平」 | 总成本 3.3×，**取消该档**，改「4K 直出 + 离线降采样」 |
| 4 | §5.1 **WN-06** | finite 要求 `maxEndTime ≈ 镜时长` | finite 改「覆盖 ≥60% 镜时长」；infinite 单周期超镜时长降为 warning |
| 5 | §5.2 **WN-03** | `fonts.status` 判据 + 系统字体 warning | 补「status 对 @font-face 失败页也恒 loaded」；判据改为 `check()` + `measureText` 双验；系统字体从 warning 升为 **FAIL** |
| 6 | §5 **WN-08** | 像素 diff = 0 | 改为「同帧连截一致」（严格）+「往返差异 ≤0.01% 像素」（告警） |
| 7 | §5 | 无音轨规则 | 新增 **WN-09**：禁 `audio`/`video` 音频轨/`AudioContext` 发声 |
| 8 | **新增 §5.5** | — | 沙箱子资源可达性：`Origin: null` + `sec-fetch-site: cross-site` 被 `studioAuthority` 拒绝；需渲染专用放行路由 + `ACAO` |
| 9 | §8.3 | 「两次渲染逐帧 md5 全等」 | 改为「PSNR ≥45dB 且 SSIM ≥0.999」；md5 仅用于同帧连截 |
| 10 | §6.5 | 性能预算表 | 用 §2.2 / §6.1 实测值替换 |

---

## 9. 复现命令

```bash
# 探针与检查器均在 /tmp（M1 时挑必要项落 scripts/probe/）
FF=~/Desktop/job/learn/video_buddy/dsh-plugin-desktop/node_modules/electron/dist/Electron.app/Contents/Resources/ffmpeg/darwin-arm64/ffmpeg
BIN=~/Desktop/job/learn/video_buddy/dsh-plugin-desktop/node_modules/.bin/electron

# 900 帧三档性能（§2.2）
cd /tmp/pf-probe
env -u ELECTRON_RUN_AS_NODE ELECTRON_DISABLE_SANDBOX=1 $BIN render2.mjs \
  --html ~/Desktop/job/learn/hf-test/sled/index.html --frames 900 --fps 30 \
  --mode 4k --pixfmt bgra --ffmpeg $FF --out /tmp/900-4k.mp4 --tag 900-4k

# 字体沙箱矩阵（§3.1）：逐例单进程，避免连续建窗崩溃
cd /tmp/font-test
env -u ELECTRON_RUN_AS_NODE ELECTRON_DISABLE_SANDBOX=1 $BIN one.mjs --idx 2 --kind http --sandbox 1 --cors star

# GL 后端对照（§5）
cd /tmp/pf-probe
env -u ELECTRON_RUN_AS_NODE ELECTRON_DISABLE_SANDBOX=1 $BIN gl-probe.mjs --outdir /tmp/glS1 --gl swiftshader

# WN 检查（§7）
cd /tmp/wn-check
node static.mjs /tmp/llm-samples/shot-01.html
env -u ELECTRON_RUN_AS_NODE ELECTRON_DISABLE_SANDBOX=1 $BIN runtime.mjs --file /tmp/llm-samples/shot-01.html --seconds 5
```

### 已知坑（会重复踩）

- `enableDeviceEmulation` 建窗前调用 ⇒ **SIGSEGV**。
- 连续 `new BrowserWindow` + `destroy` 太快 ⇒ 下一个 `loadFile` 报 `ERR_FAILED (-2)`；用例必须**单进程跑**。
- `/bin/ps` 在沙箱内 **EPERM**；ffmpeg 内存用 `-benchmark` 的 `maxrss`（macOS 上标称 kB 实为 bytes）。
- `sed -i ''` 在本机 shell 下会失败，文本替换用编辑工具或 python。
