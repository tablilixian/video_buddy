# Edge TTS 音色参考 · 使用说明

> 面向两类读者：**人**（试听、选型）和 **AI**（把「想要的声音」翻译成 canvas 的 TTS 调用）。
>
> 全量目录：[`edge-tts/CATALOG.md`](./edge-tts/CATALOG.md) · 试听页：[`edge-tts/index.html`](./edge-tts/index.html) ·
> 结构化清单：[`edge-tts/manifest.json`](./edge-tts/manifest.json) / [`manifest.csv`](./edge-tts/manifest.csv) ·
> 生成脚本：[`scripts/fetch-edge-tts-voices.mjs`](../../../scripts/fetch-edge-tts-voices.mjs) ·
> 生成/刷新方法：[`README.md`](./README.md)。
>
> `edge-tts/` 是本地生成产物（音频受微软条款约束，已 gitignore）；新机器上先按 `README.md`
> 生成，否则上面几个链接暂时不存在。

## 0. 先记住三句话

1. **这是「选角 / 试听库」，不是运行时的 `voiceId` 列表。** 画布的 `tts_voiceover` /
   `tts_narration`（Drama `txt2speech` / VoxCPM2）**没有** `voiceId` 参数；把
   `zh-CN-YunxiNeural` 直接传给工具会失败或无效。
2. **声音靠 `instructPrompt` 七维自然语言 + 可选 `refaudio` 音色锚。** 七维是：语言 /
   性别 / 年龄 / 语气 / 情感 / 语速 / 方言。参考音频只负责「音色像谁」，语气与情感仍
   由 `instructPrompt` 控制。
3. **年龄只有 5 个音色有标注**（Ana、Maisie 儿童；云夏少年；晓伊、云希青年，后两者来自
   音色描述而非官方字段）；其余 `adult` 是默认归类，**不是官方年龄字段**。不要拿
   `manifest.csv` 的 `adult` 当事实去承诺。

## 1. 这套库是什么 / 不是什么

**是：**

- 303 条 Edge TTS 合成样本，覆盖 140 个 locale（目录 142 个；`iu-Cans-CA` / `iu-Latn-CA` 的 4 个音色服务端报 `Invalid voice`，见 `manifest.json` 的 `failures`）。默认排除 8 个 `*MultilingualNeural`。
- 每条 5–7 秒、24 kHz 单声道 16-bit WAV、约 −18 LUFS；单人、无 BGM、无环境声、语气中性。
- 适合：快速听「语言 × 性别 × 音色」，挑候选；也可作为 `refaudio` 的干净锚。
- 全部 30 种运行时语言都有对应 locale；中文还有粤语 / 台湾国语 / 陕西 / 辽宁（近东北）样本。

**不是：**

- 不是运行时音色表：后端不认 Edge 的 voice id。
- 不是情感 / 语气样本：样本本身是中性朗读，听不出「温柔 / 愤怒 / 哭腔」。
- 不是年龄全集：没有老年音色，中文没有儿童音色；`adult` 只是默认桶。
- 不是可再分发的素材：音色与音频受 Microsoft / Azure 条款约束，**不要提交进仓库**。

## 2. 文件地图与 AI 读取顺序

```
canvas-studio/docs/voice-refs/
├── README.md                 # 怎么生成 / 刷新 / 排障
├── VOICE-GUIDE.md            # 本文件：怎么用（人 + AI）
└── edge-tts/                 # 已 gitignore（本地生成）
    ├── index.html            # 离线试听：搜索 / 性别 / 年龄 / 语言筛选 + 连续播放
    ├── manifest.csv          # 一行一条：file / voice / gender / age / ageSource / text / duration
    ├── manifest.json         # 同上，含 failures 与 generatedAt
    ├── CATALOG.md            # 按 locale 排序的全量 Markdown 表
    └── <locale>/*.wav        # 24 kHz 单声道，文件名 <locale>-<f|m>-<age>-<Voice>.wav
```

**AI 读取顺序（省 token）：**

1. 本文件 → 规则与边界。
2. `manifest.json`（或 `manifest.csv`）→ 按 `locale` / `gender` / `age` 过滤候选。
3. `CATALOG.md` → 需要给人看的全量表格时再读。
4. `index.html` → 只给人试听，AI 不必解析 HTML。
5. 写 `instructPrompt` 前加载 `voiceover-writing` skill（运行时提示词规范）。

如果本地没有 `edge-tts/`（换了机器 / 没跑过），先按 `README.md` 生成；只想查目录可以
`corepack yarn voice-refs:edge --list --langs=zh`，不会合成。

## 3. 30 种运行时语言 + 中文方言速查

运行时 `voice-dims.ts` 的官方实测语言是 **30 种**；Edge 库是超集，多出来的语言只能当
**参考 / 试验**，不要向用户承诺运行时一定支持。

| 运行时语言 | Edge locale | 女声（短名） | 男声（短名） | 备注 |
| --- | --- | --- | --- | --- |
| 中文（普通话） | `zh-CN` | Xiaoxiao、Xiaoyi | Yunjian、Yunxi、Yunxia、Yunyang | 最常用；云夏=少年，晓伊/云希=青年 |
| 中文（台湾） | `zh-TW` | HsiaoChen、HsiaoYu | YunJhe | 台湾国语，不是闽南话 |
| 粤语 | `zh-HK` | HiuGaai、HiuMaan | WanLung | 对应方言「粤语」 |
| 陕西话 | `zh-CN-shaanxi` | Xiaoni | — | 仅女声 |
| 东北话 | `zh-CN-liaoning` | Xiaobei | — | 近似东北口音，不是严格方言 |
| 英语 | `en-US` / `en-GB` | Ava、Emma、Aria、Jenny、Michelle / Libby、Sonia | Andrew、Brian、Christopher、Eric、Guy、Roger、Steffan / Ryan、Thomas | 还有 en-AU / en-CA / en-IN 等 12 个变体 |
| 日语 | `ja-JP` | Nanami | Keita | |
| 韩语 | `ko-KR` | SunHi | InJoon | |
| 法语 | `fr-FR` | Yvette | Yves | fr-CA / fr-BE / fr-CH 见清单 |
| 德语 | `de-DE` | Tanja | Christoph | de-AT / de-CH |
| 西班牙语 | `es-ES` | Elvira、Ximena | Alvaro | 另 21 个地区变体 |
| 葡萄牙语 | `pt-BR` | Francisca | Antonio | pt-PT 另有一条 |
| 意大利语 | `it-IT` | Elsa、Isabella | Diego | |
| 俄语 | `ru-RU` | Svetlana | Dmitry | |
| 阿拉伯语 | `ar-SA` | Zariyah | Hamed | 15 个地区变体 |
| 印地语 | `hi-IN` | Swara | Madhur | |
| 泰语 | `th-TH` | Premwadee | Niwat | |
| 越南语 | `vi-VN` | HoaiMy | NamMinh | |
| 印尼语 | `id-ID` | Gadis | Ardi | |
| 马来语 | `ms-MY` | Yasmin | Osman | |
| 土耳其语 | `tr-TR` | Emel | Ahmet | |
| 荷兰语 | `nl-NL` | Colette、Fenna | Maarten | nl-BE |
| 波兰语 | `pl-PL` | Zofia | Marek | |
| 瑞典语 | `sv-SE` | Sofie | Mattias | |
| 挪威语 | `nb-NO` | Pernille | Finn | |
| 芬兰语 | `fi-FI` | Noora | Harri | |
| 丹麦语 | `da-DK` | Christel | Jeppe | |
| 希腊语 | `el-GR` | Athina | Nestoras | |
| 希伯来语 | `he-IL` | Hila | Avri | |
| 缅甸语 | `my-MM` | Nilar | Thiha | |
| 高棉语 | `km-KH` | Sreymom | Piseth | |
| 老挝语 | `lo-LA` | Keomany | Chanthavong | |
| 斯瓦希里语 | `sw-KE` | Zuri | Rafiki | sw-TZ 另有一条 |
| 他加禄语 | `fil-PH` | Blessica | Angelo | 运行时叫「他加禄语」 |

完整 voice id 是 `<locale>-<短名>Neural`，例如 `zh-CN-YunxiaNeural`、`en-US-AnaNeural`。

### 9 种中文方言：Edge 只覆盖 3 种

| 运行时方言 | Edge 有样本？ | 怎么用 |
| --- | --- | --- |
| 粤语 | ✅ `zh-HK` | 直接选 HiuGaai / HiuMaan / WanLung |
| 陕西话 | ✅ `zh-CN-shaanxi` | Xiaoni（仅女声） |
| 东北话 | ⚠️ 近似 `zh-CN-liaoning` | Xiaobei（仅女声，口音不完全等同） |
| 四川话 | ❌ | 只能 `instructPrompt: "四川话"`，或找真人样本 |
| 吴语（上海话） | ❌ | 同上 |
| 河南话 | ❌ | 同上 |
| 山东话 | ❌ | 同上 |
| 天津话 | ❌ | 同上 |
| 闽南话 | ❌ | 同上；`zh-TW` 是台湾国语，不是闽南话 |

## 4. 七维怎么映射到 Edge / 运行时

| 维度 | Edge 库能提供 | 运行时 `tts_voiceover` / `tts_narration` | 注意 |
| --- | --- | --- | --- |
| 语言 | 140 个有样本的 locale（目录 142，4 个 Inuktitut 音色合成失败），30 种运行时语言全覆盖 | 30 种官方实测；其他可试不保证 | 别把 Edge 多出来的语言当成运行时已支持 |
| 方言 | 只有粤 / 陕 / 辽宁（近东北） | 9 种中文方言 | 其余方言只能靠 `instructPrompt` |
| 性别 | 只有女 / 男 | 男 / 女 / 中性音色 | Edge 没有中性样本 |
| 年龄 | 仅 5 个有标注：Ana、Maisie（儿童）、云夏（少年）、晓伊/云希（青年，描述推断） | 自然语言写「童声 / 少年 / 30岁 / 60岁 / 老年」 | `adult` 是默认桶，不是官方结论 |
| 语气 | 样本中性，听不出语气 | `instructPrompt`：笑着说 / 悄声说 / 播音腔… | 参考样本不要拿来判断语气 |
| 情感 | 样本中性，接口无 style/emotion 字段 | `instructPrompt`：温柔 / 悲伤 / 愤怒 / 恐惧… | 情感不靠 `pitchSemitones` |
| 语速 | 样本默认 1.0×；可用 `--speed=` 生成变体 | `speed` 0.5–2.0（宿主 ffmpeg，变速不变调） | 参考锚尽量用 1.0× 中性样本 |
| 音高 | 无音高字段 | `pitchSemitones` ±12（宿主 ffmpeg，变调不变速） | 只调基频；沙哑/气声仍靠 `instructPrompt` |

## 5. 三种用法

### A. 只试听 / 选型（先做这个）

```sh
open canvas-studio/docs/voice-refs/edge-tts/index.html
```

在页面里按语言、性别、年龄筛选，点 voice id 可复制。记下候选的 `voice`、样本相对路径和
`ageSource`，再决定走 B 还是 C。

### B. 把样本当 `refaudio` 音色锚（技术路径）

Edge 样本单人、干净、中性、5–7 秒，正好符合 `voiceover-writing` 对「音色锚」的要求。
路径是：**本地文件 → 画布音频节点 → 资产库音色 → `refaudio: "lib:<id>"`**。

```jsonc
// 1) 登记到画布（必须是绝对路径；kind 可省略，按扩展名判）
attach_canvas_asset({
  "path": "/Users/you/.../canvas-studio/docs/voice-refs/edge-tts/zh-CN/zh-CN-m-teen-Yunxia.wav",
  "kind": "audio",
  "title": "音色参考 · 云夏（少年男声）"
})
// → 节点 id，例如 "node_abc123"

// 2) 入库（跨项目复用；名称全局唯一）
add_to_library({
  "nodeId": "node_abc123",
  "category": "voice",
  "name": "音色锚 · 少年云夏",
  "description": "少年男声，干净清亮，普通话；Edge TTS 参考样本",
  "tags": ["少年", "普通话", "清亮"]
})
// → refHandle: "lib:xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"

// 3) 合成：单段用 tts_voiceover，多段用 tts_narration
tts_voiceover({
  "text": "那年夏天，我第一次看见海。",
  "instructPrompt": "少年男声，干净清亮，普通话，中速",
  "refaudio": "lib:xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx",
  "shotRefs": ["分镜 1"]
})

tts_narration({
  "lines": [
    { "text": "那年夏天，我第一次看见海。", "shotRef": "分镜 1" },
    { "text": "海风是咸的，天却蓝得发亮。", "shotRef": "分镜 2" }
  ],
  "voice": {
    "instructPrompt": "少年男声，干净清亮，普通话，中速",
    "refaudio": "lib:xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
  },
  "fps": 30
})
```

要点：

- **多段必须共用同一个 `refaudio` + 逐字相同的 `instructPrompt`**；只复用 instruct 不传
  refaudio，后端每次会抽一个新音色（实测基频极差 45%）。
- `tts_narration` 不传 `voice.refaudio` 时会自动拿第一段当锚；但首段语气要中性。
- 参考样本必须是**单人、无 BGM、无环境声**；Edge 样本满足，自己录的锚也要满足。
- **授权提醒**：Edge 样本是微软合成语音，拿它当克隆参考只适合本地实验 / 原型；商业成片
  请用有授权的人类参考音（`voice-templates`）或 Azure Speech 正式订阅。

### C. 只当「描述参考」（推荐生产）

不把 Edge 音频接进项目，只把它的音色特征翻译成七维 `instructPrompt`。这样不依赖克隆、
不受后端音色漂移影响，也没有微软音频授权问题。

| 参考样本 | `instructPrompt` 起点 |
| --- | --- |
| `zh-CN-XiaoxiaoNeural` | `年轻女性，温柔亲和，普通话，中速` |
| `zh-CN-YunjianNeural` | `中年男性，沉稳浑厚，普通话，中速` |
| `zh-CN-YunxiaNeural` | `少年男声，干净清亮，普通话，中速` |
| `zh-CN-YunxiNeural` | `青年男性，干净清亮，普通话，中速` |
| `en-US-AnaNeural` | `Child voice, playful and clear, American English, medium pace` |
| `en-US-AndrewNeural` | `Adult male, warm and grounded, American English, medium pace` |
| `en-GB-MaisieNeural` | `Child voice, bright and curious, British English, medium pace` |
| `ja-JP-NanamiNeural` | `30岁女性，沉静，日语，中速` |

超出音域时再用确定性参数补：`speed`（0.5–2.0）与 `pitchSemitones`（±12）；沙哑 / 气声 /
苍老感仍要写进 `instructPrompt`，不要指望变调。

### 选 B 还是 C？

- **本地实验、原型、用户明确说「就照这个声音克隆」** → B。
- **商业交付、要稳定可复现、跨会话 / 跨项目** → C（或用有授权的人类音色锚）。
- 无论选哪条，都要把「参考样本 ≠ 运行时 voiceId」讲清楚。

## 6. AI 决策流程（可直接照做）

```text
输入：brief { language, dialect?, gender?, age?, tone?, emotion?, pace?, useCase, multiSegment? }

1. 校验语言
   - 在 30 种运行时语言内 → 继续
   - 不在 → 告诉用户「运行时官方实测只覆盖 30 种；Edge 样本只能参考/试验」
2. 校验方言
   - 9 种中文方言之一 → 继续；查 Edge 是否有样本（粤/陕/东北近似）
   - 没有样本 → 只用 instructPrompt，不要硬套 zh-CN 样本
3. 过滤候选
   - 从 manifest 按 locale（语言/方言）过滤
   - 有性别要求 → 按 gender 过滤
   - 年龄：child/teen/young 有 hint 才优先；否则选 adult 并如实说明
   - 按 useCase 排序：纪录片→沉稳/清晰；广告→明亮/年轻；儿童→Ana/Maisie；
     老年→adult + instructPrompt「60岁/老年」+ pitch −2~−3（没有原生老年样本）
4. 返回 1–3 个候选：voice id、样本路径、性别、年龄、ageSource
5. 写 instructPrompt（七维，一句自然语言，逗号分隔）
6. 选择落地方式
   - 用户要克隆 / 本地原型 → B：attach_canvas_asset → add_to_library → refaudio
   - 生产 / 只要风格 → C：只传 instructPrompt
7. 多段旁白
   - 用 tts_narration；全片同一 refaudio + 同一 instructPrompt
   - 不传 refaudio 时，第一段自动当锚（首段语气要中性）
8. 自检
   - 没把 Edge voice id 传给 tts_voiceover / tts_narration
   - 没把 adult 当官方年龄
   - 没把 Edge 音频提交进仓库
   - 时长按中文约 4 字/秒、工具预算预检约 5 字/秒估；超预算先删稿/拆批，不要换工具绕过 maxSeconds
```

### 音色卡（给 AI 的内部结构，可写进自己的选择记录）

```json
{
  "edgeVoice": "zh-CN-YunxiaNeural",
  "sample": "zh-CN/zh-CN-m-teen-Yunxia.wav",
  "locale": "zh-CN",
  "gender": "male",
  "age": "teen",
  "ageSource": "中文资料标为少年男声（云夏）",
  "useFor": ["少年第一人称", "成长叙事", "校园题材"],
  "instructPrompt": "少年男声，干净清亮，普通话，中速",
  "refaudio": null,
  "runtime": { "language": "中文", "dialect": null }
}
```

## 7. 场景速查

| 场景 | 推荐样本 | `instructPrompt` 起点 |
| --- | --- | --- |
| 中文纪录片 / 新闻旁白 | `zh-CN-YunjianNeural` / `zh-CN-YunyangNeural` | `中年男性，沉稳浑厚，普通话，中速` |
| 中文温柔叙述 | `zh-CN-XiaoxiaoNeural` | `年轻女性，温柔亲和，普通话，中速` |
| 中文青年第一人称 | `zh-CN-YunxiNeural` | `青年男性，干净清亮，普通话，中速` |
| 中文少年 | `zh-CN-YunxiaNeural` | `少年男声，干净清亮，普通话，中速` |
| 中文儿童 | 无原生儿童样本 | `童声，活泼天真，普通话，稍慢`（运行时） |
| 中文老年 | 无原生老年样本 | `60岁男性，沙哑缓慢，带着回忆，普通话，慢速` + `pitchSemitones: -2` |
| 粤语市井 | `zh-HK-WanLungNeural` | `中年男性，爽利，粤语，中速`（女声用 HiuMaan，改「中年女性」） |
| 台湾国语旁白 | `zh-TW-HsiaoChenNeural` | `年轻女性，温柔，台湾国语，中速` |
| 英语纪录片 | `en-US-AndrewNeural` / `en-GB-RyanNeural` | `Adult male, warm and grounded, standard English, medium pace` |
| 英语广告 | `en-US-AvaNeural` / `en-US-EmmaNeural` | `Young woman, bright and friendly, American English, slightly fast` |
| 英语儿童 | `en-US-AnaNeural` / `en-GB-MaisieNeural` | `Child voice, playful and clear, English, medium pace` |
| 日语旁白 | `ja-JP-NanamiNeural` | `30岁女性，沉静，日语，中速` |
| 韩语旁白 | `ko-KR-SunHiNeural` | `30岁女性，沉静，韩语，中速` |
| 法语旁白 | `fr-FR-YvetteNeural` | `30岁女性，温柔沉稳，法语，中速` |
| 德语旁白 | `de-DE-TanjaNeural` | `成年女性，平静清晰，德语，中速` |
| 西语旁白 | `es-ES-ElviraNeural` | `成年女性，温暖清晰，西班牙语，中速` |
| 阿拉伯语旁白 | `ar-SA-ZariyahNeural` | `成年女性，平静清晰，阿拉伯语，中速` |
| 印地语旁白 | `hi-IN-SwaraNeural` | `成年女性，平静清晰，印地语，中速` |
| 俄语旁白 | `ru-RU-SvetlanaNeural` | `成年女性，平静，俄语，中速` |

## 8. 年龄 / 性别 / 情绪 / 语速 / 音高的边界

- **年龄**：Edge 目录没有年龄字段。`manifest.csv` 的 `age=adult` 是默认桶；只有
  `ageSource` 不是「目录不提供年龄」时才是可参考的标注（晓伊 / 云希仍属描述推断）。
  - 儿童：Ana（en-US）、Maisie（en-GB）；本服务的中文目录没有原生儿童样本。
  - 少年：云夏（zh-CN 男）。
  - 青年：晓伊（zh-CN 女）、云希（zh-CN 男），按音色描述推断。
  - 老年：没有；用 `instructPrompt` + `pitchSemitones`，不要拿儿童/青年样本硬变调冒充。
- **性别**：Edge 只有女 / 男；运行时支持「中性音色」，但没有 Edge 中性样本。
- **情绪**：Edge 样本是中性朗读；不要从样本判断情绪。情绪写 `instructPrompt`。
- **语速**：Edge 样本默认 1.0×；要试听快慢可以用 `--speed=0.9/1.1` 重新生成。
  运行时 `speed` 是宿主 ffmpeg 后处理，不是后端参数；别和 instructPrompt 里的「慢速」重复描述。
- **音高**：Edge 没有音高字段；运行时 `pitchSemitones` 只调基频，不产生沙哑 / 气声。
- **时长**：参考样本 5–7 秒；运行时旁白时长由文本长度决定，没有「拉伸到 N 秒」参数。

## 9. 反模式（AI 最容易犯的错）

1. ❌ `tts_voiceover({ voice: "zh-CN-YunxiNeural" })` —— 没有这个参数；用 `instructPrompt` + `refaudio`。
2. ❌ 把 Edge 样本的**路径**直接填进 `refaudio` —— 它不是句柄；先 `attach_canvas_asset` 再 `add_to_library`。
3. ❌ 用 `upload_image` 上传音频 —— 它只收图片；音频走 `attach_canvas_asset`。
4. ❌ 把 `manifest.csv` 的 `adult` 当官方年龄 —— 它只是默认归类。
5. ❌ 拿儿童样本降调冒充老年 —— 年龄感不是基频；用 `instructPrompt` 描述。
6. ❌ 多段旁白每段改 `instructPrompt` —— 音色会漂；全片一份，逐字一致。
7. ❌ 把 `edge-tts/` 音频 `git add` —— 已 gitignore，且授权不允许再分发。
8. ❌ 向用户承诺「运行时支持 142 种语言」—— 运行时官方实测是 30 种 + 9 种中文方言。

## 10. `manifest` 字段

| 字段 | 类型 | 含义 |
| --- | --- | --- |
| `file` | string | 相对样本路径，如 `zh-CN/zh-CN-m-teen-Yunxia.wav` |
| `locale` | string | Edge locale，如 `zh-CN`、`en-GB` |
| `localeName` | string | 中文语言名，如 `中文（中国）` |
| `voice` | string | 完整 voice id，如 `zh-CN-YunxiaNeural` |
| `voiceShort` | string | 短名，如 `Yunxia` |
| `gender` | `female` / `male` | 性别 |
| `genderCn` | string | 女 / 男 |
| `age` | `child` / `teen` / `young` / `adult` / `senior` | 年龄桶；`adult` 是默认桶 |
| `ageCn` | string | 儿童 / 少年 / 青年 / 成人 / 老年 |
| `ageSource` | string | 年龄依据；默认桶会写「目录不提供年龄」 |
| `text` | string | 试听文案 |
| `textSource` | string | `locale` / `base` / `fallback` / `cli` / `reconstructed` |
| `durationSec` | number | ffprobe 实测时长 |
| `bytes` | number | 文件字节数 |
| `format` | string | `wav` / `mp3` |
| `speed` | number | 合成时的语速倍率（默认 1） |
| `normalized` | boolean | 是否做了 loudnorm（仅 wav） |
| `source` | string | `Edge TTS (Microsoft Azure Neural)` |
| `createdAt` | string | 生成时间（ISO） |

## 11. 刷新与扩展

```sh
# 全量：142 个 locale（成功 303 条；iu-Cans-CA / iu-Latn-CA 的 4 个音色服务端报 Invalid voice）
corepack yarn voice-refs:edge --langs=all --all-voices

# 连 8 个多语种也要：目录 315 条（iu 的 4 条仍会失败）
corepack yarn voice-refs:edge --langs=all --all-voices --include-multilingual

# 只补某个语言 / 全部音色
corepack yarn voice-refs:edge --langs=zh --all-voices

# 先看会抓什么，不合成
corepack yarn voice-refs:edge --dry-run --langs=all --all-voices

# 查服务目录（不合成）
corepack yarn voice-refs:edge --list --langs=zh

# 重抓某批
corepack yarn voice-refs:edge --langs=zh-CN --force
```

不加 `--force` 时已存在的文件会跳过；清单会合并目录里已有的音频，不会因为只跑一批就把
全量清单截断。`CATALOG.md`、`manifest.csv/json`、`index.html` 每次都会重写。

## 12. 授权提醒

`edge-tts` 是微软 Edge「大声朗读」接口的非官方封装；生成的音频**仅作本地试听 / 研究
参考**，不要再分发，也不要当成 CC0 素材提交进仓库。拿样本做 `refaudio` 克隆只适合本地
实验 / 原型；商业成片请走 Azure Speech 正式订阅，或使用有授权的人类参考音
（[`../voice-templates/`](../voice-templates/)，Common Voice / AISHELL-3，CC0 / Apache-2.0）。

## 13. 排障

- **401 / invalid API key**：镜像默认 key 是 `your_api_key_here`；用 `--api-key=` 或
  `EDGE_TTS_API_KEY` 覆盖。
- **403 / 500 带 403**：容器内 `edge-tts` 版本过旧：
  `docker exec edge-tts pip install -U edge-tts && docker restart edge-tts`。
- **偶发 500 / close code 1006**：微软侧偶发断流；脚本默认每条重试 4 次，整批失败直接
  重跑（已成功的会跳过）。
- **镜像没 ffmpeg，要 wav 却拿到 mp3**：服务会静默降级；脚本始终先要 mp3、在宿主机转
  wav，所以宿主机需要 `ffmpeg` / `ffprobe`（`brew install ffmpeg`），或加 `--format=mp3`。
- **为什么是 303 不是 315**：默认排除 8 个 `*MultilingualNeural`（315 − 8 = 307），再减去
  `iu-Cans-CA` / `iu-Latn-CA` 服务端不认的 4 条。加 `--include-multilingual` 最多 311 条。
- **`iu-Cans-CA` / `iu-Latn-CA` 报 `Invalid voice`**：这两个 Inuktitut locale 在目录里但
  合成接口不支持，重试无效；`manifest.json` 的 `failures` 会记录，不影响其余 303 条。
