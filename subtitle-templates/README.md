# 字幕模板与烧制说明

一套可直接用的 ASS 字幕模板 + ffmpeg 硬字幕烧制脚本。样式写死在文件里，换机器、换工具结果一致。

## 文件

| 文件 | 用途 | 主字体 |
|---|---|---|
| `zh-CN.ass` | 中文单语 | PingFang SC |
| `en-US.ass` | 英文单语 | Arial |
| `ja-JP.ass` | 日文单语 | Hiragino Sans |
| `zh-en-shortvideo.ass` | **中英双语唯一模板**：英文小字在上、中文大字在下，白字粗黑边 | Arial Rounded MT Bold + PingFang SC |
| `burn.sh` | 烧制脚本 | — |

以上字体均已确认存在于本机（macOS），烧制时不会 fallback。

**双语只有一套，且与项目内置 `subtitle_burn` 工具视觉一致**（内置按 `PlayResY=864` 等比换算：英文 26px/26→26、中文 38px、MarginV 77/30；独立模板按 `PlayResY=1080`：英文 32px、中文 48px、MarginV 96/38）。命令行走 `zh-en-shortvideo.ass`，项目里 agent 调 `subtitle_burn` 传 `en`/`zh` 两个槽，出来的样式是同一套。

## 怎么用

1. 复制一份对应模板，只改 `[Events]` 里 `Dialogue:` 行的时间轴和文字，样式段（`[V4+ Styles]`）别动。
2. 时间轴格式 `时:分:秒.百分秒`，例如 `0:00:01.50` = 1.5 秒。
3. 烧制（hardsub，字幕进画面，不可关闭）：

```bash
cd subtitle-templates
./burn.sh ../input.mp4 zh-CN.ass ../output.mp4
# 第 4 个参数是画质 CRF，越小越清晰、文件越大，默认 18
./burn.sh ../input.mp4 zh-en-shortvideo.ass ../output.mp4 16
```

只封装不烧制（软字幕，播放器可开关）不需要重编码：
```bash
ffmpeg -i input.mp4 -i zh-CN.ass -c copy -map 0 -map 1 output.mkv
```
注意：软字幕的样式由播放器决定，ASS 样式在部分播放器（尤其 QuickTime、手机自带播放器）不生效或表现不同——想要"到处一样"，必须烧制。

## 改样式的字段（都在 `Style:` 行）

字段顺序：`Name,Fontname,Fontsize,PrimaryColour,OutlineColour,...Outline,Shadow,Alignment,MarginV,...`

| 字段 | 含义 | 常用值 |
|---|---|---|
| Fontname | 字体名 | PingFang SC / Arial / Hiragino Sans |
| Fontsize | 字号 | 1080p 用 48~56；4K 翻倍 |
| PrimaryColour | 文字色 | `&H00FFFFFF` 白，`&H000000FF` 红 |
| OutlineColour | 描边色 | `&H00000000` 黑 |
| Bold | 加粗 | -1 开 / 0 关 |
| Outline | 描边粗细 | 2~3 |
| Shadow | 阴影 | 0~1 |
| Alignment | 位置 | 2=底部居中，8=顶部居中，5=正中 |
| MarginV | 距底边像素 | 48 左右；数值越大字幕越靠上 |

**颜色是 `&HAABBGGRR`（注意是 BGR 不是 RGB）**：白色 `&H00FFFFFF`，黑色 `&H00000000`，红色 `&H000000FF`，黄色 `&H0000FFFF`。

## 分辨率适配

模板按 1920×1080 写（`PlayResX/PlayResY`）。换成竖屏或 4K 时：
- 把 `PlayResX/PlayResY` 改成视频实际分辨率；
- `ScaledBorderAndShadow: yes` 已开启，描边和字号会按比例自动缩放，通常无需再改字号。

## 一行命令烧 SRT（如果你手上只有 SRT）

SRT 本身无样式，样式靠 `force_style` 现场指定：
```bash
ffmpeg -i in.mp4 \
  -vf "subtitles=sub.srt:force_style='FontName=PingFang SC,FontSize=24,PrimaryColour=&HFFFFFF,Outline=2,Alignment=2,MarginV=40'" \
  out.mp4
```

## 常见坑
- **中文字变方块**：字体名写错或系统没装。本机可用：`PingFang SC`、`Hiragino Sans GB`、`Arial Unicode MS`。
- **颜色不对**：ASS 是 BGR，别按 RGB 填。
- **字幕忽大忽小**：`PlayResX/Y` 和视频分辨率不一致 → 改成一致，或确认 `ScaledBorderAndShadow: yes`。
- **路径报错**：文件名带 `:` 或空格，`burn.sh` 已做转义；直接手写命令时记得转义。

## 双语模板细节（zh-en-shortvideo.ass）

英文小字在上（Arial Rounded 32px）、中文大字在下（PingFang SC 48px），纯白字 + 粗黑描边，底部居中。两行用独立 Style + 独立 Dialogue 各自定位（EN MarginV=96 上排，ZH MarginV=38 下排），字号/描边/位置互不干扰。竖屏按 608×1080 写（`PlayResY=1080` 固定，横屏等比缩放）。效果见 `previews/shortvideo.png`（独立模板）与 `previews/builtin.png`（项目内置工具）。

注意：如果源视频自带字幕，烧制前先确认——同一位置会出现双层字幕（截图取帧时踩过这个坑）。
