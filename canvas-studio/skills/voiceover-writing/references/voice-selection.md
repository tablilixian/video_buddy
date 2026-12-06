# 音色选型分册：语言 / 方言 / 年龄 / 场景速查

> 本册是 `voiceover-writing` 的**选型分册**，与 `voice-design.md`（写法分册）互补：
> 先在这里把「用什么语言、什么声音、参考谁」定下来，再去写七维 `instructPrompt`。
> 完整版（含 303 条 Edge 样本清单与试听页）见 `docs/voice-refs/VOICE-GUIDE.md`；
> 本册把**发布后仍然可用**的部分压进 skill，不依赖本地音频文件。

---

## 零、三句话边界（先记住）

1. **运行时没有 `voiceId`**：`tts_voiceover` / `tts_narration` 只认 `instructPrompt` + `refaudio`。
2. **参考样本 ≠ 运行时音色**：Edge TTS / 真人模板都只是「听感参考」或「克隆锚」，不是可直接传的 voice id。
3. **商业成片只用有授权的真人样本**：`list_voice_templates` 的 CC0 / Apache-2.0 真人库；Edge 合成音只用于试听 / 反推，不要拿来做商业成片。

---

## 一、30 种运行时语言 + 方言速查

运行时 `voice-dims.ts` 官方实测 **30 种语言**；Edge 目录是超集（142 locale），
多出来的语言只能参考 / 试验，**不要向用户承诺运行时一定支持**。

| 运行时语言 | Edge locale | 代表女声 | 代表男声 | 备注 |
| --- | --- | --- | --- | --- |
| 中文（普通话） | `zh-CN` | Xiaoxiao、Xiaoyi | Yunjian、Yunxi、Yunxia、Yunyang | 云夏=少年，晓伊/云希=青年 |
| 中文（台湾） | `zh-TW` | HsiaoChen、HsiaoYu | YunJhe | 台湾国语，不是闽南话 |
| 粤语 | `zh-HK` | HiuGaai、HiuMaan | WanLung | 对应方言「粤语」 |
| 陕西话 | `zh-CN-shaanxi` | Xiaoni | — | 仅女声 |
| 东北话 | `zh-CN-liaoning` | Xiaobei | — | 近似东北口音 |
| 英语 | `en-US` / `en-GB` | Ava、Emma、Aria、Jenny / Libby、Sonia | Andrew、Brian、Guy / Ryan、Thomas | 另有 en-AU / en-CA / en-IN 等变体 |
| 日语 | `ja-JP` | Nanami | Keita | |
| 韩语 | `ko-KR` | SunHi | InJoon | |
| 法语 | `fr-FR` | Yvette | Yves | fr-CA / fr-BE / fr-CH |
| 德语 | `de-DE` | Tanja | Christoph | de-AT / de-CH |
| 西班牙语 | `es-ES` | Elvira、Ximena | Alvaro | 另有 21 个地区变体 |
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

完整 voice id = `<locale>-<短名>Neural`（如 `zh-CN-YunxiaNeural`）。

> **运行时清单之外也有真人模板**：印度次大陆（孟加拉 / 泰米尔 / 泰卢固 / 马拉地 /
> 马拉雅拉姆 / 旁遮普 / 乌尔都 / 阿萨姆 / 奥里亚）与中东 / 高加索（波斯 / 希伯来 /
> 库尔德 / 普什图 / 阿塞拜疆 / 亚美尼亚 / 格鲁吉亚）已补进 `docs/voice-templates/`。
> 这些语言不在 30 种官方实测清单里：可以用 `refaudio` 克隆锚**试合成**，但必须
> 向用户说明「运行时未官方验证」，不要承诺一定支持。覆盖明细见 §一末尾。

### 9 种中文方言：Edge 只覆盖 3 种

| 运行时方言 | Edge 有样本？ | 怎么用 |
| --- | --- | --- |
| 粤语 | ✅ `zh-HK` | HiuGaai / HiuMaan / WanLung |
| 陕西话 | ✅ `zh-CN-shaanxi` | Xiaoni（仅女声） |
| 东北话 | ⚠️ 近似 `zh-CN-liaoning` | Xiaobei（仅女声，口音不完全等同） |
| 四川话 | ❌ | 只能 `instructPrompt: "四川话"`，或找真人样本 |
| 吴语（上海话） | ❌ | 同上 |
| 河南话 | ❌ | 同上 |
| 山东话 | ❌ | 同上 |
| 天津话 | ❌ | 同上 |
| 闽南话 | ❌ | 同上；`zh-TW` 是台湾国语，不是闽南话 |

### 真人模板扩展：印度次大陆 + 中东 / 高加索

以下语言的**真人模板**已随包（`docs/voice-templates/`），可直接
`list_voice_templates({ lang })` 取路径。覆盖以 `manifest.csv` 为准：
「女 / 男」表示两种性别都有样本；只写「男」的是 Common Voice 22 原始标注里
没有足够女声，模板不伪造。表格里的年龄是 `cvAge` 实际标注，不是界面上的
`young` 桶。

| 区域 | 语言（manifest `lang`） | 真人模板覆盖 | Edge 试听样本 | 运行时清单内？ |
| --- | --- | --- | --- | --- |
| 印度次大陆 | 孟加拉语 `bn` | 女 / 男（均 20s） | ✅ 4 条 | ❌ |
| 印度次大陆 | 泰米尔语 `ta` | 女（40s）/ 男（30s） | ✅ 8 条 | ❌ |
| 印度次大陆 | 泰卢固语 `te` | 女 / 男（均 20s） | ✅ 2 条 | ❌ |
| 印度次大陆 | 马拉地语 `mr` | 女（20s）/ 男（30s） | ✅ 2 条 | ❌ |
| 印度次大陆 | 马拉雅拉姆语 `ml` | 女（20s）/ 男（40s） | ✅ 2 条 | ❌ |
| 印度次大陆 | 旁遮普语 `pa-IN` | 女 / 男（均 30s） | ❌ | ❌ |
| 印度次大陆 | 乌尔都语 `ur` | 女（20s）/ 男（teens） | ✅ 4 条 | ❌ |
| 印度次大陆 | 阿萨姆语 `as` | **仅男**（女声标注不足） | ❌ | ❌ |
| 印度次大陆 | 奥里亚语 `or` | 女 / 男（均 30s） | ❌ | ❌ |
| 中东 / 高加索 | 波斯语 `fa` | 女（20s）/ 男（30s） | ✅ 2 条 | ❌ |
| 中东 / 高加索 | 希伯来语 `he` | 女（40s）/ 男 | ✅ 2 条 | ✅ `he-IL` |
| 中东 / 高加索 | 中库尔德语 `ckb` | 女（30s）/ 男（20s） | ❌ | ❌ |
| 中东 / 高加索 | 北库尔德语 `kmr` | 女 / 男（均 20s） | ❌ | ❌ |
| 中东 / 高加索 | 普什图语 `ps` | 女（20s）/ 男（30s） | ✅ 2 条 | ❌ |
| 中东 / 高加索 | 阿塞拜疆语 `az` | **仅男**（20s） | ✅ 2 条 | ❌ |
| 中东 / 高加索 | 亚美尼亚语 `hy-AM` | 女（30s）/ 男（20s） | ❌ | ❌ |
| 中东 / 高加索 | 格鲁吉亚语 `ka` | 女（30s）/ 男（20s） | ✅ 2 条 | ❌ |

> 印地语 `hi`（印度）与阿拉伯语 `ar`（中东）本来就在 30 种运行时语言 + 原 57 条模板内。
> 「运行时清单内？」为 ❌ 的语言只能用 `refaudio` 克隆锚**试合成**，交付时必须说明
> 「运行时未官方验证」；`instructPrompt` 仍按目标语言写（如孟加拉语用
> `যুবক, শান্ত কণ্ঠস্বর, বাংলা, মাঝারি গতি`），不要用中文描述去驱动外语发音。

---

## 二、七维怎么映射

| 维度 | 参考库能提供 | 运行时手段 | 注意 |
| --- | --- | --- | --- |
| 语言 | Edge 142 locale + 真人模板（含印度 / 中东扩展） | 30 种官方实测 | 别把 Edge / 模板多出来的语言当运行时已支持 |
| 方言 | 只有粤 / 陕 / 辽宁（近东北） | 9 种中文方言 | 其余只能靠 `instructPrompt` |
| 性别 | 只有女 / 男 | 男 / 女 / 中性音色 | Edge 没有中性样本 |
| 年龄 | 仅 5 个有标注：Ana、Maisie（儿童）、云夏（少年）、晓伊/云希（青年，描述推断） | 自然语言「童声 / 少年 / 30岁 / 60岁 / 老年」 | `adult` 是默认桶，不是官方结论 |
| 语气 | 样本中性，听不出语气 | `instructPrompt` | 参考样本不要拿来判断语气 |
| 情感 | 样本中性，接口无 style/emotion 字段 | `instructPrompt` | 情感不靠 `pitchSemitones` |
| 语速 | 样本默认 1.0× | `speed` 0.5–2.0（宿主 ffmpeg，变速不变调） | 参考锚尽量用 1.0× 中性样本 |
| 音高 | 无音高字段 | `pitchSemitones` ±12（宿主 ffmpeg，变调不变速） | 只调基频；沙哑/气声仍靠 `instructPrompt` |

**年龄边界**：儿童只有 Ana（en-US）/ Maisie（en-GB）；少年只有云夏（zh-CN 男）；
青年有晓伊（zh-CN 女）/ 云希（zh-CN 男，描述推断）；**没有原生老年样本** ——
老年用 `instructPrompt`「60岁 / 老年」+ `pitchSemitones: -2 ~ -3`，不要拿儿童/青年样本硬变调冒充。

---

## 三、场景速查（instructPrompt 起点）

| 场景 | 参考样本（有则用） | `instructPrompt` 起点 |
| --- | --- | --- |
| 中文纪录片 / 新闻旁白 | `zh-CN-YunjianNeural` / `zh-CN-YunyangNeural` | `中年男性，沉稳浑厚，普通话，中速` |
| 中文温柔叙述 | `zh-CN-XiaoxiaoNeural` | `年轻女性，温柔亲和，普通话，中速` |
| 中文青年第一人称 | `zh-CN-YunxiNeural` | `青年男性，干净清亮，普通话，中速` |
| 中文少年 | `zh-CN-YunxiaNeural` | `少年男声，干净清亮，普通话，中速` |
| 中文儿童 | 无原生儿童样本 | `童声，活泼天真，普通话，稍慢` |
| 中文老年 | 无原生老年样本 | `60岁男性，沙哑缓慢，带着回忆，普通话，慢速` + `pitchSemitones: -2` |
| 粤语市井 | `zh-HK-WanLungNeural` | `中年男性，爽利，粤语，中速`（女声用 HiuMaan） |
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

> 表里的 Edge 短名只用于「描述参考」：**不要**把 `zh-CN-YunxiNeural` 传给
> `tts_voiceover` 的 `refaudio` 或任何 voice 参数（没有这个参数）。要克隆真人样本，
> **先查库**：`list_library_assets(category="voice")` 里已有「音色模板 · …」就直接用
> `refaudio: "lib:<id>"`；库里没有才走 `list_voice_templates` → `attach_canvas_asset`
> → `add_to_library`。重复入库会多出一套同名条目。

---

## 四、AI 决策流程

```text
输入：brief { language, dialect?, gender?, age?, tone?, emotion?, pace?, useCase, multiSegment? }

1. 校验语言
   - 在 30 种运行时语言内 → 继续
   - 不在 → 先查真人模板 `list_voice_templates({ lang })`：有样本就用 `refaudio`
     试合成，但明确告诉用户「运行时未官方验证」；连模板也没有才只用 instructPrompt
2. 校验方言
   - 9 种中文方言之一 → 继续；查 Edge 是否有样本（粤 / 陕 / 东北近似）
   - 没有样本 → 只用 instructPrompt，不要硬套 zh-CN 样本
3. 定参考（先查库，再查模板）
   - 先 `list_library_assets(category="voice")`：已有「音色模板 · …」→ 直接记 `lib:<id>`
   - 库里没有再 `list_voice_templates` 找真人样本（lang / gender / age 过滤）
   - 只要风格 / 本地试听 → 参考 Edge 短名，翻译成七维 instructPrompt（C 路径）
4. 返回 1–3 个候选：参考名、语言、性别、年龄、年龄依据
5. 写 instructPrompt（七维，一句自然语言，逗号分隔；见 voice-design.md）
6. 选择落地方式
   - 库里已有音色模板 → 直接 `refaudio: "lib:<id>"`（**不要重复入库**）
   - 库里没有 → attach_canvas_asset → add_to_library → refaudio "lib:<id>"
   - 生产 / 只要风格 → 只传 instructPrompt
7. 多段旁白
   - 用 tts_narration；全片同一 refaudio + 同一 instructPrompt
   - 不传 refaudio 时第一段自动当锚（首段语气要中性）
8. 自检
   - 没把参考 voice id 传给 tts_voiceover / tts_narration
   - 没把 adult 当官方年龄
   - 没把 Edge 合成音用于商业成片
   - 时长按中文约 4 字/秒估；超预算先删稿/拆批，不要换工具绕过 maxSeconds
```

### 音色卡（写进自己的选择记录）

```json
{
  "reference": "zh-CN-YunxiaNeural 或 voice-templates/zh/zh-m-young-01.wav",
  "locale": "zh-CN",
  "gender": "male",
  "age": "teen",
  "ageSource": "中文资料标为少年男声（云夏）",
  "useFor": ["少年第一人称", "成长叙事", "校园题材"],
  "instructPrompt": "少年男声，干净清亮，普通话，中速",
  "refaudio": null
}
```

---

## 五、反模式

1. ❌ `tts_voiceover({ voice: "zh-CN-YunxiNeural" })` —— 没有这个参数。
2. ❌ 把参考样本的**路径**直接填进 `refaudio` —— 它不是句柄；先 `attach_canvas_asset` 再 `add_to_library`。
3. ❌ 用 `upload_image` 上传音频 —— 它只收图片；音频走 `attach_canvas_asset`。
4. ❌ 把 manifest 的 `adult` 当官方年龄 —— 它只是默认归类。
5. ❌ 拿儿童样本降调冒充老年 —— 年龄感不是基频；用 `instructPrompt` 描述。
6. ❌ 多段旁白每段改 `instructPrompt` —— 音色会漂；全片一份，逐字一致。
7. ❌ 把 Edge 合成音用于商业成片 —— 微软音频授权不允许再分发 / 商用；改用真人模板。
8. ❌ 向用户承诺「运行时支持 142 种语言」—— 官方实测是 30 种 + 9 种中文方言。

---

## 六、参考库缺失时

- **真人模板**：先调 `list_voice_templates`；回执说目录缺失时，安装版说明安装不完整（该目录随包提供，重装即可），开发环境在仓库根目录运行 `node scripts/fetch-voice-templates.mjs` 补齐（Common Voice 22.0 / AISHELL-3）。
- **Edge 试听库**：`corepack yarn voice-refs:edge --langs=all --all-voices` 生成到
  `canvas-studio/docs/voice-refs/edge-tts/`（默认 gitignore，不随包发布；需要本地
  `edge-tts` 容器在 `http://localhost:5050`）。
- **两者都没有**：只写七维 `instructPrompt`，不影响合成；不要在回复里假装试听过。
