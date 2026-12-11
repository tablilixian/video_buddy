# 项目音频清单

一张离线试听页，把**项目里除 Edge TTS 合成音色以外的全部音频**收在一处：真人音色模板、
音效库、API 探测样本、演示配乐、测试夹具、构建产物。

```sh
open canvas-studio/docs/audio-library/index.html
```

## 和 `voice-refs/edge-tts/` 的分工

| | 本页 | [voice-refs/edge-tts/](../voice-refs/README.md) |
| --- | --- | --- |
| 内容 | 真人音色模板 / 音效 / 探测样本 / 演示 / 夹具 / 构建产物 | 微软 Edge TTS 合成音色 303 条 |
| 授权 | 逐条可溯源（CC0 / Apache-2.0 / Mixkit 免署名商用 / 自产） | Microsoft / Azure 条款，**不可再分发** |
| 是否入库 | 多数入库 | 目录已 gitignore |
| 用途 | 找现成素材、核对授权 | 快速试听「语言 × 性别 × 年龄」的候选音色 |

**两套授权不同，不要混用**，本页也不是 Edge TTS 参考库的替代品。页面上留了跳转链接指向
那份参考页，那份页面不随本页改动。

## 覆盖范围

| 分组 | 条数 | 位置 | 入库状态 |
| --- | --- | --- | --- |
| 真人音色模板 | 89 | `docs/voice-templates/` | 入库 |
| 音效库 · Mixkit | 31 | `assets/audio/sfx/` | 入库 |
| 音效库 · 构建期合成 | 5 | `assets/sfx/` | 入库 |
| API 探测样本 | 26 | `docs/api-probe/` | 入库 |
| 演示页配乐配音 | 6 | `docs/demos/` | 部分入库 |
| 测试夹具 | 3 | `tests/fixtures/audio/` | 未入库（本地） |
| playsout 复刻构建产物 | 158 | `build/assets/playsout/` | 未入库（构建产物） |
| UI 复刻页素材 | 1 | `docs/ui-replica-assets/`（仓库根） | 未入库（本地） |

页面里的每条都带**时长 / 采样率 / 声道 / 体积**（ffprobe 实测），真人音色模板与构建期
合成音效另带 manifest 里的性别、年龄、许可、用途标签。

> 未入库的两组（测试夹具、playsout 构建产物、UI 复刻素材）只在本地存在：换了机器或跑过
> `yarn clean` 之后这些条目会消失，属预期。重新 stage 源工程后再跑一次生成脚本即可复原。

## 重新生成

```sh
cd canvas-studio

# 重写生成物
corepack yarn gen:audio-library

# 只比对当前仓库状态与生成物是否一致，不一致退出 1（CI 用）
corepack yarn gen:audio-library --check
```

脚本：`scripts/gen-audio-library.mjs`。扫全仓音频（wav / mp3 / m4a / aac / flac / ogg /
opus / aiff / wma），用 ffprobe 取元数据，套上既有 manifest 的标签，渲染成静态页。

> ⚠️ 需要 ffprobe（`brew install ffmpeg`）；PATH 里没有时脚本会自动回退到
> `/opt/homebrew/bin/ffprobe`。

**新增音频不用改脚本**：只要文件落在上表某个分组目录下，重新跑生成命令就会被收进去。
要新增一个分组，改脚本里的 `GROUPS` 数组即可。

## 页面用法

- 搜索框：按文件名、相对路径、标签、语言、许可自由匹配。
- 「全部类型」：人声 / 音效 / 探测样本 / 演示配乐 / 测试夹具 / 构建产物。
- 「全部来源」：按上表的分组筛。
- 「试听当前筛选」：连播当前可见的音频（每条播完自动接下一条），「停止」中断。
- 卡片上的路径点击即复制。
