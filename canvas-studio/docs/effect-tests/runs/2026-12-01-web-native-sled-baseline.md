# T-17 雪橇页 900 帧 4K 复渲对照

- 时间：2026-12-01T06:27:41.874Z
- 素材：`tests/fixtures/web-native/sled/index.html`（Noto 版）
- Electron 43.4.0 / Chromium 150.0.7871.224 / Node 24.18.1
- 机器：darwin-arm64，2240×1260 @ 2x

ffmpeg：/Users/wl/Desktop/job/learn/video_buddy/dsh-plugin-desktop/node_modules/electron/dist/Electron.app/Contents/Resources/ffmpeg/darwin-arm64/ffmpeg
- 预检 WN-03：PASS 用到的 noto sans sc 全部有 @font-face 覆盖（noto sans sc）
- 预检 WN-04：PASS 全部本地引用均可解析
- 预检 WN-09：PASS 无 <audio> / 无 WebAudio / 无 <video>

staging：字体 1.93MB（真随包字体，覆盖 fixture 里的占位）
计划：窗口 1920×1080 DIP zoom=1 ⇒ 期望 3840×2160
- 父页读子帧窗口：false（"true/false" 都说明没抛错；opaque origin 下窗口句柄不可读是预期）
- PASS 首帧几何：视口=画幅、截图=4K：A 档 2x 直出：视口 1920×1080，截图 3840×2160
  进度 0%（内存 0MB）
  进度 10%（内存 705MB）
  进度 20%（内存 705MB）
  进度 20%（内存 705MB）
  进度 30%（内存 705MB）
  进度 40%（内存 705MB）
  进度 50%（内存 705MB）
  进度 60%（内存 705MB）
  进度 70%（内存 705MB）
  进度 80%（内存 705MB）
  进度 90%（内存 705MB）
  进度 100%（内存 705MB）
  进度 100%（内存 705MB）

渲染 + 编码总耗时：**124.0s**（2.07 分钟，预算 210s）
逐帧：p50 132ms / p95 165ms / max 1488ms
帧数：900；产物 5.15MB；冷启 + 首帧 930ms（含在总耗时之外）
峰值内存：**705MB**（上限 1536MB；全量缓冲会需要 28477MB）

- PASS 全部帧 seek 回执通过：0 帧未过
- PASS 编码帧数 = 900：900
- PASS 总耗时 ≤ 3.5 分钟：124.0s
- PASS 峰值内存 < 1.5GB：705MB
- PASS SSIM ≥ 0.98（第 0 帧 vs 参考帧）：SSIM 0.99689
- PASS 中间帧零落盘：
- PASS 该页过 WN-03/04/09：WN-03=OK WN-04=OK WN-09=OK
- PASS 成片 3840×2160 / yuv420p / 30fps：Stream #0:0[0x1](und): Video: h264 (High) (avc1 / 0x31637661), yuv420p(progressive), 3840x2160, 1437 kb/s, 30 fps, 30 tbr, 15360 t

逐帧耗时分布：1488, 130, 133, 122, 136, 140, 125, 135, 133, 141 …

**结果：9/9 项通过**
