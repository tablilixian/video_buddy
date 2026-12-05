# Edge TTS 音色参考

从**本地 Docker 里的 Edge TTS 服务**抓一批可试听的音色参考，用来给画布的旁白 / 配音
做选型和对照。脚本是 `scripts/fetch-edge-tts-voices.mjs`。

> 和 [`../voice-templates/`](../voice-templates/) 的分工：那边是**真人录音**（Common Voice
> / AISHELL-3，CC0 / Apache-2.0），适合做音色克隆与真人质感参考；这里是**微软合成
> 音色**，语言覆盖更全、文案统一，适合快速听「语言 × 性别 × 年龄」的候选音色。
> 两套不要混在同一个目录里，授权与用途不同。
>
> **选到音色之后怎么用**（人怎么试听、AI 怎么把候选翻译成 `tts_voiceover` /
> `tts_narration` 的 `instructPrompt` + `refaudio`）：见 [VOICE-GUIDE.md](./VOICE-GUIDE.md)。
> 本文件只讲「怎么生成 / 刷新 / 排障」。

## 快速开始

```sh
# 1. 确认容器在跑（默认端口 5050）
docker ps --filter name=edge-tts

# 2. 先看会抓哪些，不合成
corepack yarn voice-refs:edge --dry-run

# 3. 正式抓（默认 20 种语言；每语言每性别 2 条）
corepack yarn voice-refs:edge
```

抓完会打印试听页地址，直接打开：

```sh
open canvas-studio/docs/voice-refs/edge-tts/index.html
```

## 输出

产物默认落在 `canvas-studio/docs/voice-refs/edge-tts/`（**已 gitignore**，因为音色与
合成音频受 Microsoft / Azure 条款约束，不适合进 MIT 仓库）：

```
edge-tts/
├── index.html                    # 离线试听页：搜索 / 性别 / 年龄 / 语言筛选 + 连续播放
├── manifest.csv                  # 文件、voice id、性别、年龄依据、文案、时长
├── manifest.json                 # 同上，含 failures（失败原因）
├── CATALOG.md                    # 按 locale 排序的全量 Markdown 表（给人翻查）
├── zh-CN/
│   ├── zh-CN-f-adult-Xiaoxiao.wav
│   ├── zh-CN-f-young-Xiaoyi.wav
│   ├── zh-CN-m-teen-Yunxia.wav
│   ├── zh-CN-m-young-Yunxi.wav
│   └── zh-CN-m-adult-Yunjian.wav
└── ...
```

音频统一为 **24 kHz 单声道 16-bit WAV**，默认 `loudnorm I=-18 LUFS`（与
`voice-templates` 的响度口径一致，方便 A/B）。`--no-normalize` 可只转格式不归响度；
`--format=mp3` 则直接存 mp3（不依赖宿主机 ffmpeg）。

文件名规则：`<locale>-<f|m>-<age>-<Voice>.wav`，例如
`en-US-f-child-Ana.wav`、`zh-CN-m-teen-Yunxia.wav`。

## 语言与音色怎么选

默认 20 种语言：`zh-CN zh-TW zh-HK en-US en-GB ja-JP ko-KR fr-FR de-DE es-ES it-IT
pt-BR ru-RU ar-SA hi-IN tr-TR vi-VN th-TH id-ID nl-NL`。

```sh
# 只抓指定语言；也可以写基础语言，zh = 全部中文 locale
corepack yarn voice-refs:edge --langs=zh-CN,en-US,ja-JP
corepack yarn voice-refs:edge --langs=zh --all-voices

# 每个 locale 每性别 3 条
corepack yarn voice-refs:edge --per-gender=3

# 全部 142 个 locale（315 个音色默认排除 8 个多语种；实际成功 303 条，
# iu-Cans-CA / iu-Latn-CA 的 4 个音色服务端报 Invalid voice）
corepack yarn voice-refs:edge --langs=all --all-voices

# 查看服务目录里到底有哪些音色
corepack yarn voice-refs:edge --list --langs=zh
```

默认会排除 `*MultilingualNeural`（多语种音色），需要时加 `--include-multilingual`。

## 年龄为什么大多是「成人」

Edge TTS 的 `/v1/voices/all` **没有年龄字段**，只有 `name / gender / language`。脚本
只给有公开依据或音色描述支撑的音色标年龄（晓伊 / 云希属描述推断）：

| 音色 | 标注 | 依据 |
| --- | --- | --- |
| `en-US-AnaNeural` | 儿童 | 微软儿童音色 |
| `en-GB-MaisieNeural` | 儿童 | 微软儿童音色 |
| `zh-CN-YunxiaNeural` | 少年 | 中文资料标为少年男声（云夏） |
| `zh-CN-XiaoyiNeural` | 青年 | 音色描述偏年轻（非官方年龄字段） |
| `zh-CN-YunxiNeural` | 青年 | 音色描述偏年轻（非官方年龄字段） |

其余全部按 `adult` 归类，`manifest.csv` 的 `ageSource` 会写明「目录不提供年龄」。
**没有用变声器伪造儿童 / 老年音色**；如果需要那类参考，走
[`scripts/fetch-voice-templates.mjs`](../../../scripts/fetch-voice-templates.mjs) 的真人样本，
或在本项目里用 `speech-post.ts` 的 `pitchSemitones` 做后期补丁。

## 常见问题

**401 / Missing or invalid API key**

镜像默认 key 是 `your_api_key_here`。用 `--api-key=` 或 `EDGE_TTS_API_KEY` 覆盖：

```sh
EDGE_TTS_API_KEY=your_key corepack yarn voice-refs:edge
```

**403、或 500 但 body 里带 403**

镜像里的 `edge-tts` 版本过旧，微软握手被拒（2026-12 实测 7.2.7 会 403，升到 7.4.2 恢复）：

```sh
docker exec edge-tts pip install -U edge-tts
docker restart edge-tts
```

注意这改的是**当前容器**；如果 `docker compose up --force-recreate` 重建容器，需要重做，
或者自己构建一个把 `edge-tts` 升到新版的镜像。

**镜像没装 ffmpeg，`response_format=wav` 却拿到 mp3**

这个镜像确实没带 ffmpeg，服务会静默降级成 mp3。本脚本始终先要 mp3、再在宿主机转
wav，所以不受影响；宿主机需要 `ffmpeg` / `ffprobe`（`brew install ffmpeg`），或加
`--format=mp3`。

**偶发 500 / close code 1006（服务没吐出音频就断流）**

微软侧偶发，和音色、文案无关。脚本默认每条重试 4 次；整批跑失败时直接重跑即可
（已成功的文件会跳过）：

```sh
corepack yarn voice-refs:edge --langs=zh-TW
```

**`iu-Cans-CA` / `iu-Latn-CA` 一直 500：`Invalid voice`**

这两个 Inuktitut locale 在服务目录里，但合成接口不认（2026-12 实测 4 条全部失败，
重试无效）。属于上游 `edge-tts` 的能力缺口，不是网络问题；全量跑完的 `manifest.json`
会把这 4 条记在 `failures`，其余 303 条正常。需要因纽特语请另找真人样本。

**重抓某批**

```sh
corepack yarn voice-refs:edge --langs=zh-CN --force
```

不加 `--force` 时，已存在的文件会跳过并复用缓存清单；想清空重来就删目录：

```sh
rm -rf canvas-studio/docs/voice-refs/edge-tts canvas-studio/.cache/edge-tts-voices
```

## 授权提醒

`edge-tts` 是微软 Edge「大声朗读」接口的非官方封装；生成的音频**仅作本地试听 / 研究
参考**，不要再分发，也不要当成 CC0 素材提交进仓库。真要用于商业成片，请走 Azure
Speech 的正式订阅与对应条款。
