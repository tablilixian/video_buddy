---
name: music-prompt-writing
description: 音乐生成提示词规范（canvas-studio 的 music_generation 工具 / Drama txt2audio，Yue2 工作流）。凡调用 music_generation 生成 BGM 或歌曲前加载：Caption 与 Lyrics 写法（速度/调性/拍号等音乐特征一律写进 Caption —— 0.7.0 对拍后工具不再有 bpm/keyscale 等元数据参数）、duration 取值边界、纯器乐（instrumental 开关，后端保证无 Vocal）与有人声两条路径、排除词与易唱化词的提示词质量加分项、长音频与抽卡策略；完整标签字典与实战细则见 references/ 分册。
---

# 音乐生成提示词规范（Yue2 / txt2audio）

适用：`music_generation` 的每一次调用。

**能力边界（先记住）**：后端只暴露 text2music 最小子集，**没有** seed /
reference_audio / cover / repaint；0.7.0 对拍后**有效入参是 caption_prompt / lyrics_prompt /
duration / instrumental 四个**（`instrumental` 为 2026-12-24 后端新增的纯器乐开关）—— bpm /
keyscale / language / timesignature 是请求模型里的兼容字段，Yue2 工作流**不消费**（工具已不再
声明它们）。→ 无法复现、无法续写、无法用参考音频统一音色；「抽卡」只能重跑。想做跨片风格统一，
只能在 Caption 里把风格标签写死复用。

## 零、纯器乐（无人声）：后端 instrumental 开关（2026-12-24 起）

后端 `txt2audio` 已新增 **`input.instrumental`（boolean，默认 false）**：`true` = 纯器乐。
实测（`docs/api-probe/txt2audio-instrumental-20261224/`）：`instrumental: true` + `lyrics: ""`
真实创建成功，返回 succeeded，下载 mp3 时长与请求一致。**后端走官方纯器乐链路（乐谱层）**：写谱 →
把 Vocal 轨的全部音符（音高/起音/时值）移到 Ins 轨、Vocal 只留休止 → 用修改后的谱重新渲染，
**保证无 Vocal**。

在本产品内（`music_generation`）：

- **纯器乐是默认路径**：`lyrics` 不传（或显式 `instrumental: true`）→ 工具发
  `instrumental: true` + 请求体 `lyrics: ""`（**统一传空字符串**，不提交歌词内容；节点
  `lyrics` 仍落 `[Instrumental]` 占位供画布显示「纯器乐 · 无歌词」）。
- 传了非空 `lyrics` → 自动 `instrumental: false`（歌曲）；也可显式 `instrumental: false`
  强制歌曲（需同时给歌词）。
- 旧口径（「排除词防人声 + 交付前强制试听验收 + 有界改词重试」）**已退役**：
  纯器乐不再依赖提示词防人声，也**不再要求**「请试听确认无人声」式交付话术。
- 提示词里的 `instrumental, no vocals` 与排除词（`no choir, no hum, no wordless vocal,
  no vocal pad, no ad-libs`）、避开易唱化词（`ambient pad` / `synth pad` / 长音连奏弦乐铺底）
  仍然**建议写**，但降级为**提示词质量加分项**（编曲更干净、更贴近器乐意图），不再承担
  「防人声」职责；工具回执里的 lint 提示也已降级为 `ℹ️` 建议，不是告警。

## 一、先定两件事

1. **时长（CV-209 升级）**：BGM 的 `duration` 按 `canvas-studio-creation/references/toolchain-voice.md` §"BGM 时长铁律"的**余量梯度表**取——**宁可比视频长也不要短**（核心铁律）。音乐短于成片时循环兜底，**禁止变速拉伸**。常见梯度：`<15s` → `T+3`；`15–30s` → `T×1.3`；`30–60s` → `T+8`；`≥60s` → `T×1.2`。≤5 分钟单次生成即可，5min 约耗时 82s。
2. **人声**：默认纯器乐 → `lyrics` 留空（工具发 `instrumental: true` + 请求体 `lyrics: ""`，
   节点落 `[Instrumental]` 占位），Caption 仍建议写 `instrumental, no vocals` 并补排除词
   `no choir, no hum, no wordless vocal, no vocal pad, no ad-libs`（见 §2.1 硬规则 C-7 条；
   **2026-12-24 起这是提示词质量加分项，不再承担防人声职责**——后端 instrumental 开关已保证无
   Vocal，见 §零）；要歌曲才写 lyrics（自动 `instrumental: false`，也可显式传 `instrumental: false`）
   —— language 等元数据参数已退役，语言信息直接写进 Caption / lyrics。

## 二、Caption（prompt 参数）写法

### 2.0 CV-209 五维必写：剧情对齐（必做）

**每一段 BGM prompt 都要把"剧情五维"明确写进去**——这是 v1 "拼 tags" 与新策略的核心区别。缺任何一维都会让 BGM 与画面情感脱节，听着"对但不对"。

| 维度 | 必写什么 | 示例 |
|---|---|---|
| **剧情 / 情节** | 一句话点明本片在讲什么（call-to-action / 主角动机 / 关系转折） | `a short film about a daughter's goodbye letter to her father` |
| **对白 / 关键台词** | 摘 1–3 句最能代表情绪的对白（让 BGM 知道何时压低何时扬起） | `key spoken line: "I'll come back next spring."` |
| **风格 / 体裁** | 体裁 + 时代坐标 + 制作风格（独立于流派） | `cinematic folk, intimate bedroom recording, 4-track tape warmth` |
| **环境 / 场景声学** | 影片场地的物理声学（雨夜广场声、海边回声、室内静谧）—— 让乐器配器向环境靠拢 | `recorded in a small brick-walled room near the river; slight room hum under the piano` |
| **起止形态** | 开头如何进入、结尾如何散场——**直接决定是否需要强制淡入淡出**（CV-209 自适应淡入淡出的根本输入） | `starts from absolute silence at 0:00, swells slowly, decays naturally with 4s of fade-out tail at the end` |

**写法规约**：
- 五维可融入 Caption，也可拆为"主 prompt + 起止行"两段，**起止形态独立成行不被乐器覆盖**：
  ```
  Caption: cinematic folk, acoustic guitar and piano, intimate, melancholic
  Story: a daughter's goodbye letter to her father in early winter
  Spoken: "I'll come back next spring."
  Scene: small brick-walled room, rain outside
  Start: from absolute silence at 0:00, guitar and piano enter softly
  End: natural decay with 4s of reverb tail, fade-out at very end
  ```
- 起止形态至少 1 句话写结尾（"natural decay with Xs tail" / "abrupt cut" / "long reverb trail"）。
- 多镜叙事片应在起 / 中 / 转 / 止四段分别交代（开场 / 主体 / 转折 / 收尾），但**仍生成一条主音频**（不加时间码）——让模型自己安排强度曲线。

### 2.1 基础拼装顺序

拼装顺序 `流派 → 乐器组合 → 音色 → 情感`（**速度 / 调性 / 拍号直接写进 caption**——0.7.0 对拍后没有 bpm 等参数，想让曲子快就写「upbeat, 128 BPM」这类速度词）：

1. 定流派 —— 见分册 ③，每流派带推荐 BPM 区间
2. 挑乐器组合 —— 见分册 ①（38 条）
3. 加音色质感词 —— dark / warm / bright / soft / vocal（分册 ②）
4. 加情感 —— sad / melancholic / uplifting / intense…（分册 ④）
5. 需要时补维度：时代参考 / 制作风格 / 人声特点 / 结构提示（分册「Caption 九个写作维度」）

例：`jazz, piano and double bass, warm, melancholic`

### 硬规则

- **具体优于模糊**：`sad piano ballad with female breathy vocal` ≫ `a sad song`
- **速度 / 调性 / 拍号直接写进 Caption**（C-6：本条此前误写「禁止写 BPM——走专门参数」，
  与 §2.1 自相矛盾且是 0.6 时代残留——0.7.0 后没有 bpm 等元数据参数，不存在「专门参数」；
  矛盾口径会让 agent 产出「走专门参数」类多余内容）。想让曲子快就写 `upbeat, 128 BPM` 这类速度词
- **纯器乐 BGM 禁人声（C-7，2026-12-24 对齐后端 instrumental 开关）**：**防人声靠参数**
  （`instrumental: true`，请求体 `lyrics: ""`；后端走「写谱 → Vocal 轨音符移入 Ins 轨 → 重新
  渲染」，保证无 Vocal），提示词只是**质量加分项**，不是保证手段。
  - **参数（唯一硬保证）**：纯器乐调用不传 `lyrics` 或显式 `instrumental: true`；工具发
    `instrumental: true` + `lyrics: ""`。**不要**为了「纯器乐」在 `lyrics` 里写 `[Instrumental]`
    当歌词提交（旧口径已废；节点里的 `[Instrumental]` 只是画布显示占位）。
  - **写词（加分项）**：Caption 建议写 `instrumental, no vocals`，并补一组排除词
    `no choir, no hum, no wordless vocal, no vocal pad, no ad-libs`。纯器乐 BGM 仍不建议写
    female vocal / male vocal / choir / breathy 等人声词（分册音色质感词表里的「vocal」同样
    不建议用于 BGM），也尽量避开易唱化（容易被人声化）的 `ambient pad` / `synth pad` /
    `choir pad` / `vocal pad` / `ambient` / `ooh` / `ah` / `humming` 以及长时间连奏弦乐铺底
    （`soft strings` 这类 legato 长音）——它们会让人声倾向/编曲更糊，虽已不会导致交付有人声，
    但编曲干净度仍受影响（真机 session-603d7fe5 的 `gentle synth pad` 曾出无词哼唱，那是开关
    上线前）。铺底建议改成**有明确起音**的组合：`warm analog synth arpeggio, plucked strings,
    marimba, felt piano`（要用弦乐就写 `short pizzicato strings`）；可直接抄的纯器乐骨架见
    `references/caption-lyrics-rules.md` §4。
  - **回执 lint**：工具仍会体检 prompt 里的易唱化词 / 缺失排除词，但已降级为 `ℹ️` 提示
    （「不影响交付；想编曲更干净可换有明确起音的乐器」），**不是告警、不触发重试**。
  - **不再需要的旧动作**：无需「请试听确认无人声」式交付话术，无需因「疑似人声」做最多 2 次
    结构性改词重试；用户反馈仍有明显人声时，先确认调用是否真的发了 `instrumental: true`
    （而不是把 `[Instrumental]` 当歌词提交），再让用户重新生成。
- **避免互斥描述**（古典弦乐 + 硬核金属会劣化）；要冲突就转译成时间轴演变
  （开头弦乐 → 中段金属 → 结尾 hip-hop）
- 善用参考式表达：`in the style of 80s synthwave` 能一句话传达复杂美学
- 中英文均可，中文提示词同样有效
- 描述粒度 = 自由度：写少 → 惊喜多；写细 → 更可控

## 三、Lyrics（仅有人声时写）

- **结构标记要克制**：`[Chorus - anthemic]` 可以；❌ 不要堆成
  `[Chorus - anthemic - stacked harmonies - high energy - powerful - epic]`
  （模型可能把标记当歌词唱出来）
- 每行 **6–10 音节**，同一位置的行保持 ±1–2 音节；段落之间空行分隔
- 大写 = 更强力度（`THIS IS OUR MOMENT!`）；括号 = 背景和声（`We rise together (together)`）
- **一致性三条**：Caption 乐器 ↔ Lyrics 器乐段落标记；Caption 情绪 ↔ Lyrics 能量标记；
  Caption 人声 ↔ Lyrics 人声控制标记。模型不擅长解决冲突，矛盾描述直接拉低质量。

完整的标记表、纯器乐写法与示例见 `references/caption-lyrics-rules.md`。

### 歌词要「交出去」——它会落到画布上（CV-130）

**写歌词 = 写成品，不是写提示词。** 你传给 `lyrics` 的内容会**原样存进音频节点并
显示在画布上**（卡片显示首行摘要，双击节点打开的播放器窗口显示全文），用户随时
能读到、能对着核对。所以：

1. **有歌词就一定要通过 `lyrics` 参数交出去**——不要在对话里贴一段歌词就算交付，
   那段词不会进音频、不会上画布，用户看到的歌曲和你说的不是一回事。
2. **写完整的成品歌词**（含结构标记与分段空行），不要写 `[Chorus]` 之后留空、
   也不要写「（此处重复副歌）」这类占位——画布上显示的就是你写的字。
3. **改词要重新调用 `music_generation`**，传新的 `lyrics`。只说「我把词改了」不会
   改变任何产物。
4. 纯器乐走默认路径（`lyrics` 留空 → 工具发 `instrumental: true` + `lyrics: ""`；节点
   `lyrics` 落 `[Instrumental]` 占位），画布上显示为「纯器乐 · 无歌词」，不会露出方括号占位串。

> 判据：调用返回里带 `lyrics` 字段，且画布音频卡片的摘要行显示的是你要的那句词
> （而不是「纯器乐 · 无歌词」）——两个都成立才算歌词真的上画布了。

## 四、参数取值边界

| 参数 | 建议 | 边界与坑 |
|---|---|---|
| `prompt`（caption） | 风格/情绪/乐器/音色/**速度·调性·拍号词汇** | 0.7.0 对拍：bpm/keyscale/language/timesignature 元数据参数已退役，音乐特征一律用文字写进 caption（如「128 BPM」「A minor」「4/4」「中文人声」） |
| `duration` | **不传 = 后端缺省 30s**（不是成片时长）；贴片长就传 `filmDuration`，宿主按余量自动算（宁长勿短） | 直接传 `duration` 时 ≤300 实测稳定；30–60s 与 2–4min 结构最好，超 4min 可能重复 |
| `lyrics` | 歌词结构（Verse/Chorus） | 纯器乐留空（工具发 `instrumental: true` + `lyrics: ""`，后端保证无 Vocal）；传了歌词即自动 `instrumental: false` |
| `instrumental` | 纯器乐开关（boolean，可选） | 默认按有无歌词推导（无歌词→true、有歌词→false）；`true` 时不提交歌词内容（统一 `lyrics: ""`），后端走官方纯器乐链路保证无 Vocal；`false` 为歌曲（需同时给 `lyrics`） |

⚠️ **不要产生错觉**：caption 里的速度/调性词是**风格引导**，不是硬约束 —— 后端可能
不完全按它生成。禁止向用户声称「已严格按 E minor 生成」，说「按 A minor 风格生成」。
后端另有**偶发 500**（同参数一次成功一次失败，实测存在）。工具会自动同参数重试，
重试成功是正常现象，不要当成故障报告给用户。

⚠️ 响应里的 `duration` 字段是**生成耗时**（30s 音频返回 8.56、5min 返回 81.5），
**不是音频时长**，不要拿它当音频长度用。

## 五、抽卡与迭代

- 无 seed ⇒ 不可复现。结果不满意优先**改 Caption**（加维度 / 换乐器组合 / 调整速度与调性词汇）；不要靠堆形容词。
- 单次成本参考：30s≈9s、60s≈17s、5min≈82s —— 值得多跑几次选优。
- **跨镜头 BGM 只生成一条主音频**覆盖全片，不要每段镜头各生成一条（会断裂）。

## 六、BGM 用法：原生音频 vs 独立 BGM、选段与替换音轨

- **默认先走视频模型（H3）原生音频**，配乐方向写进视频提示词；原生音乐难听 / 太响 / 太弱 /
  不同步或用户要换音乐时，再用 `music_generation` 生成独立纯器乐 BGM 替换音轨。
- **固定风格可沉淀 BGM 方向配方**（速度/律动 + 和声织体 + 主奏音色 + 低频与打击 + 结尾形态 +
  负面清单）；示例（苹果风科技产品感，约 100 BPM）与改写方法见
  `references/bgm-direction-and-cut.md` §二。
- **先分析再剪**：选一段 8–12 秒、声音连续、有清晰入口、后半不塌陷、给终帧留足稳定时间的片段
  （别盲用前 10 秒）→ `cut_audio` 裁段 → `compose_video` 的 `bgmNodeId` 替换音轨（原音轨静音、
  响度克制、不要长淡出，需要时 0.1–0.3s 尾音淡出）。卡点吸附（±0.5 拍）走 `analyze_beats` +
  `snap_cuts_to_beats`，见 `references/beat-editing.md`。

## 分册（按需读，别一次性全读）

- `references/tag-dictionary.md` —— 117 标签字典：乐器 38 / 音色 7 / 流派 25+BPM /
  情感 8 / 调性 27 / 综合风格 12，外加万能模板与组合速记
- `references/caption-lyrics-rules.md` —— Caption 九个写作维度、Lyrics 结构/人声/能量
  标记表、纯器乐写法、AI 味五个红旗、元数据边界、输入控制总表（含后端未暴露项）
- `references/beat-editing.md` —— 按拍剪辑：节拍分析（beats.json）产出后，切点吸附到
  最近拍/半拍的算法、±0.5 拍容差、低置信禁用卡点、吸附后时长重算
- `references/bgm-direction-and-cut.md` —— BGM 方向配方（原生音频 vs 独立 BGM）、音乐分析
  与 8–12s 选段、替换音轨合成规则、失败处理（音乐质量差 / 后半没声 / 时长不够）
