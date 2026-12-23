---
name: music-prompt-writing
description: 音乐生成提示词规范（canvas-studio 的 music_generation 工具 / Drama txt2audio，Yue2 工作流）。凡调用 music_generation 生成 BGM 或歌曲前加载：Caption 与 Lyrics 写法（速度/调性/拍号等音乐特征一律写进 Caption —— 0.7.0 对拍后工具不再有 bpm/keyscale 等元数据参数）、duration 取值边界、纯器乐与有人声两条路径、纯器乐试听验收与有界重试（官方 YuE2 的谱面层移声部流程后端未暴露，提示词只能缓解、不能保证无人声）、长音频与抽卡策略；完整标签字典与实战细则见 references/ 分册。
---

# 音乐生成提示词规范（Yue2 / txt2audio）

适用：`music_generation` 的每一次调用。

**能力边界（先记住）**：后端只暴露 text2music 最小子集，**没有** seed /
reference_audio / cover / repaint；0.7.0 对拍后**有效入参只有 caption_prompt / lyrics_prompt /
duration 三个** —— bpm / keyscale / language / timesignature 是请求模型里的兼容字段，Yue2 工作流
**不消费**（工具已不再声明它们）。→ 无法复现、无法续写、无法用参考音频统一音色；
「抽卡」只能重跑。想做跨片风格统一，只能在 Caption 里把风格标签写死复用。

## 零、纯器乐（无人声）的官方口径与本工具边界（2026-12-23）

**官方怎么做**（`multimodal-art-projection/YuE` 仓库 `skills/yue2-music/instrumental/SKILL.md`）：
默认走 **`YuE2 写谱（ABC）→ 把 Vocal 轨的全部音符（音高/起音/时值）移到 Ins 轨、Vocal 只留休止 →
用修改后的谱重新渲染`**；官方自带 `scripts/instrumental.py` 与独立环境要求（Linux、Python 3.10+、
BF16 NVIDIA 24GB 级 GPU、权重约 7.8GB）。官方明确：**提示词里的 `no vocals` 不够可靠**，纯器乐靠的
是**乐谱层没有可唱声部**；「文件/格式检查不等于已确认无人声」，「没有听音能力时不编造听感结论」。

**我们这台工具到哪一步**：`music_generation` 走 Drama `txt2audio`（`audio.yue2`），只暴露 text2music
最小子集（prompt / lyrics / duration 等），**没有** `plan / score / ABC / cot`、`Vocal→Ins`、
reference / cover / repaint。因此在本产品内：

- 提示词排除词（C-7）只能**降低**出人声概率，**不能保证无人声**——真机两例：session-603d7fe5 的
  `gentle synth pad` 出了无词哼唱；2026-12-22 批 1 BGM 写全排除词仍出了人声；
- 正确做法 = **写词降概率（C-7） + 交付前强制试听验收 + 最多 2 次结构性改词重试 + 如实告知**；
- **不得**对用户宣称「已确认纯器乐无人声 / 已关闭人声 / 已保证无哼唱」；用户确认或听检通过前，
  交付话术只写「BGM 已生成，请试听确认无人声」；
- 后端若开放谱面 / 乐器轨能力（或产品接入官方 instrumental 管线），纯器乐改走官方
  「写谱 → 移 Vocal 音符到 Ins 轨 → 渲染」；在那之前不要假装提示词能做乐谱层的事。

## 一、先定两件事

1. **时长（CV-209 升级）**：BGM 的 `duration` 按 `canvas-studio-creation/references/toolchain-voice.md` §"BGM 时长铁律"的**余量梯度表**取——**宁可比视频长也不要短**（核心铁律）。音乐短于成片时循环兜底，**禁止变速拉伸**。常见梯度：`<15s` → `T+3`；`15–30s` → `T×1.3`；`30–60s` → `T+8`；`≥60s` → `T×1.2`。≤5 分钟单次生成即可，5min 约耗时 82s。
2. **人声**：默认纯器乐 → `lyrics` 留空（工具自动填 `[Instrumental]`），Caption 同步写
   `instrumental, no vocals` 并补排除词 `no choir, no hum, no wordless vocal, no vocal pad, no ad-libs`
   （见 §2.1 硬规则 C-7 条；**这是概率性缓解，不保证无人声**，验收与重试见 §零 / C-7）；
   要歌曲才写 lyrics——language 等元数据参数已退役，语言信息直接写进 Caption / lyrics。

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
- **纯器乐 BGM 禁人声（C-7，2026-12-22 加严；2026-12-23 对齐官方口径修订）**：本节是
  **概率性缓解 + 强制验收**，不是保证（原因见 §零；后端没有谱面层人声开关）。
  - **写词（降低概率）**：Caption 不得出现 female vocal / male vocal / choir / breathy 等人声词
    （分册音色质感词表里的「vocal」同样禁用于 BGM），**也不要用易唱化（容易被人声化）的
    `ambient pad` / `synth pad` / `choir pad` / `vocal pad` / `ambient` / `ooh` / `ah` / `humming`
    以及长时间连奏弦乐铺底（`soft strings` 这类 legato 长音）**——真机 session-603d7fe5 写了
    `warm ambient minimal electronic, soft felt piano and gentle synth pad`，被渲染出无词哼唱 + 合唱垫。
    铺底改成**有明确起音**的组合：`warm analog synth arpeggio, plucked strings, marimba, felt piano`
    （要用弦乐就写 `short pizzicato strings`，别写整段连奏）；可直接抄的纯器乐骨架见
    `references/caption-lyrics-rules.md` §4。
    **必写排除词**：开头 `instrumental, no vocals`，再补一组排除词
    `no choir, no hum, no wordless vocal, no vocal pad, no ad-libs`。
  - **验收（交付前必做）**：工具**不检测人声**，回执不能当「无人声」的证明。回复用户时写一句
    「BGM 已生成，请试听是否有人声，若有我换乐器重生成」；**用户确认前不得宣称「纯器乐无人声已确认」**，
    成片说明 / 交付话术只写「待试听确认」；没有听音能力时不编造「听起来很干净」类听感结论。
  - **出了人声（用户反馈 / 试听确认）→ 有界重试**：最多重生成 **2 次**（逐级降配），且必须是**结构性改词**
    （不是只追加排除词）；工具回执里的「prompt 含易人声化词」清单就是第 1 次要删的词。
    - **第 1 次（删风险源）**：删光所有 pad / ambient / 长音连奏弦乐 / lead synth 铺底与哼唱风险词，
      主奏换成有明确起音的乐器（`solo felt piano`、`plucked strings`、`marimba`、`acoustic guitar`）+
      `light percussion`；保留五维里的风格/情绪/起止形态，重写一条新 prompt 重新调用。
    - **第 2 次（再降一层）**：只留 1–2 件乐器 + 轻打击（如 `felt piano and light shaker`），
      删掉全部氛围/合成垫/弦乐铺底描述，明确 BPM 与起止形态（仍保留排除词）。
    - **两次后仍有人声 → 停止**，如实告知：当前后端 `txt2audio` 没有乐谱层人声控制
      （官方 YuE2 纯器乐要在谱面把 Vocal 音符移到 Ins 轨再渲染，本后端未暴露），继续抽卡不能保证；
      给出选项（换纯器乐素材 / 换配器风格再试一次请用户拍板 / 等后端开放谱面能力），不要烧额度硬抽。
    - 真机两例：① session-603d7fe5 `gentle synth pad` 出无词哼唱；② 批 1 验收 A 写全排除词 + lyrics
      留空仍出人声 ⇒ 写全排除词只是降概率，不能当「已解决」。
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
4. 纯器乐走默认路径（`lyrics` 留空 → 自动填 `[Instrumental]`），画布上显示为
   「纯器乐 · 无歌词」，不会露出方括号占位串。

> 判据：调用返回里带 `lyrics` 字段，且画布音频卡片的摘要行显示的是你要的那句词
> （而不是「纯器乐 · 无歌词」）——两个都成立才算歌词真的上画布了。

## 四、参数取值边界

| 参数 | 建议 | 边界与坑 |
|---|---|---|
| `prompt`（caption） | 风格/情绪/乐器/音色/**速度·调性·拍号词汇** | 0.7.0 对拍：bpm/keyscale/language/timesignature 元数据参数已退役，音乐特征一律用文字写进 caption（如「128 BPM」「A minor」「4/4」「中文人声」） |
| `duration` | **不传 = 后端缺省 30s**（不是成片时长）；贴片长就传 `filmDuration`，宿主按余量自动算（宁长勿短） | 直接传 `duration` 时 ≤300 实测稳定；30–60s 与 2–4min 结构最好，超 4min 可能重复 |
| `lyrics` | 歌词结构（Verse/Chorus） | 纯器乐留空自动填 [Instrumental] |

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

## 分册（按需读，别一次性全读）

- `references/tag-dictionary.md` —— 117 标签字典：乐器 38 / 音色 7 / 流派 25+BPM /
  情感 8 / 调性 27 / 综合风格 12，外加万能模板与组合速记
- `references/caption-lyrics-rules.md` —— Caption 九个写作维度、Lyrics 结构/人声/能量
  标记表、纯器乐写法、AI 味五个红旗、元数据边界、输入控制总表（含后端未暴露项）
- `references/beat-editing.md` —— 按拍剪辑：节拍分析（beats.json）产出后，切点吸附到
  最近拍/半拍的算法、±0.5 拍容差、低置信禁用卡点、吸附后时长重算
