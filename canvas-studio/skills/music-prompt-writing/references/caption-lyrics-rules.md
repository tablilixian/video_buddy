# Caption 与 Lyrics 编写规则（Drama txt2audio / Yue2 工作流）

> 与 `tag-dictionary.md` 配套：那边是「有哪些词可挑」，这边是「怎么组织、有哪些红线」。

---

## 1. 输入控制总表（我们能用哪几个）

| 类别 | 参数 | 作用 | 我们的工具 |
|---|---|---|---|
| 文本输入 | `caption_prompt` | 风格、情绪、乐器、音色等整体描述 | `prompt` |
| 文本输入 | `lyrics_prompt` | 时序要素：歌词、结构演进、演唱方式、起止方式；纯音乐填 `[Instrumental]` | `lyrics` |
| 音乐元数据 | `bpm` / `keyscale` / `timesignature` / `vocal_language` | 速度 / 调性 / 拍号 / 人声语言 | ❌ 0.7.0 对拍：Yue2 工作流**不消费**，工具已不再声明 —— 写进 Caption |
| 音乐元数据 | `duration` | 目标时长（秒） | `duration` |
| 音频参考 | `reference_audio` | 全局声学特征参考 | ❌ 后端未暴露 |
| 音频参考 | `src_audio` | 源音频（cover / repaint 任务用） | ❌ 后端未暴露 |
| 音频参考 | `audio_codes` | cover 模式的语义 codes（复用 / 拼接 / 衍生） | ❌ 后端未暴露 |
| 区间控制 | `repainting_start/end` | repaint / lego 的时间区间 | ❌ 后端未暴露 |

**用音频控制音频的四种方式**（Reference / Source-Cover / Repaint / Lego·Complete）
官方都支持，但我们后端只开了 text2music 一条路 —— 需要变奏、续写、音色统一时，
只有「改 Caption 重跑」这一招。

---

## 2. Caption 的九个写作维度

| 维度 | 示例 |
|---|---|
| 风格 / 流派 | pop, rock, jazz, electronic, hip-hop, R&B, folk, classical, lo-fi, synthwave |
| 情绪 / 氛围 | melancholic, uplifting, energetic, dreamy, dark, nostalgic, euphoric, intimate |
| 乐器 | acoustic guitar, piano, synth pads, 808 drums, strings, brass, electric bass |
| 音色质感 | warm, bright, crisp, muddy, airy, punchy, lush, raw, polished |
| 时代参考 | 80s synth-pop, 90s grunge, 2010s EDM, vintage soul, modern trap |
| 制作风格 | lo-fi, high-fidelity, live recording, studio-polished, bedroom pop |
| 人声特点 | female vocal, male vocal, breathy, powerful, falsetto, raspy, choir |
| 速度 / 节奏 | slow tempo, mid-tempo, fast-paced, groovy, driving, laid-back |
| 结构提示 | building intro, catchy chorus, dramatic bridge, fade-out ending |

> ⚠️ **纯器乐 BGM 的风险词（C-7，2026-12-22；2026-12-23 修订；2026-12-23 二修）**：上表「乐器」里的 `synth pads`，以及
> `ambient pad` / `choir pad` / `vocal pad` / `ambient`（含 `electronic ambient`）/ `ooh` / `ah` / `humming` / `choir`
> 以及长时间连奏弦乐铺底（`soft strings` 这类 legato 长音）都可能被渲染成无词哼唱或合唱垫
> （session-603d7fe5：`gentle synth pad` + `warm ambient` 出了人声哼唱）。
> BGM 铺底改用**有明确起音**的组合：`warm analog synth arpeggio` / `plucked strings`（弦乐短弓/拨弦，别写整段连奏）/ `marimba` / `felt piano` / `gentle arpeggio`，
> 并必写 `instrumental, no vocals, no choir, no hum, no wordless vocal, no vocal pad, no ad-libs`。
> **但写全也只能降低概率，不能保证无人声**：官方 YuE2 纯器乐要在乐谱层把 Vocal 音符移到 Ins 轨再渲染，
> 而我们的 Drama `txt2audio` 未暴露谱面 / ABC / `cot` / 乐器轨参数——所以必须请用户试听确认
> （工具不检测人声），确认前不得宣称已确认无人声；出了人声按主文 C-7 结构性改词、最多重试 2 次，
> 仍不行就如实说明后端能力限制并停止。

形式不敏感：简单风格词、逗号分隔 tags、复杂自然语言描述都行，训练时已兼容。

### 七条实用原则

1. **具体优于模糊** —— `sad piano ballad with female breathy vocal` 远好于 `a sad song`
2. **组合多维度** —— 单一维度给模型太多发挥空间
3. **善用参考** —— `in the style of 80s synthwave`、`reminiscent of Bon Iver`
4. **质感词很有用** —— warm / crisp / airy / punchy 直接影响混音与音色
5. **不必追求完美** —— Caption 是起点不是终点，先写方向再迭代
6. **描述粒度决定自由度** —— 写少惊喜多，写细更可控
7. **避免冲突词汇** —— 互斥组合容易劣化

### 冲突怎么解

```
// 方法一：重复强化更想要的那个
cinematic strings, cinematic strings, heavy metal, cinematic strings

// 方法二：转译成时间轴上的"演变"
开头是柔和的弦乐，中段变成噪杂动态的金属摇滚，结尾转为 hip-hop
```

**推荐做法**：Caption 写全风格 / 情绪 / 乐器 / 音色，**速度、调性、拍号也写进
Caption**（如「128 BPM」「A minor」「4/4」—— 0.7.0 对拍后没有独立元数据参数）。

---

## 3. Lyrics 编写规则（时间脚本）

Caption = 整体画像（风格 / 氛围 / 音色），Lyrics = 分镜脚本（随时间展开）。
**两者必须讲同一个故事。**

### 3.1 结构标记 Meta Tags

| 类别 | 标记 | 说明 |
|---|---|---|
| 基础结构 | `[Intro]` | 开场，建立氛围 |
| 基础结构 | `[Verse]` / `[Verse 1]` | 主歌，叙事推进 |
| 基础结构 | `[Pre-Chorus]` | 导歌，积蓄能量 |
| 基础结构 | `[Chorus]` | 副歌，情感高潮 |
| 基础结构 | `[Bridge]` | 桥段，转折或升华 |
| 基础结构 | `[Outro]` | 结尾，收束 |
| 动态段落 | `[Build]` | 能量逐渐攀升 |
| 动态段落 | `[Drop]` | 电子乐的能量释放 |
| 动态段落 | `[Breakdown]` | 配器减少，留白 |
| 器乐段落 | `[Instrumental]` | 纯器乐，无人声 |
| 器乐段落 | `[Guitar Solo]` | 吉他独奏 |
| 器乐段落 | `[Piano Interlude]` | 钢琴间奏 |
| 特殊标记 | `[Fade Out]` | 渐弱结束 |
| 特殊标记 | `[Silence]` | 静默 |

用 `-` 组合：**`[Chorus - anthemic]` 优于 `[Chorus]`**。
❌ 不要堆叠 `[Chorus - anthemic - stacked harmonies - high energy - powerful - epic]`：
模型可能把标记当歌词唱出来，指令过多也会让它困惑。结构标记保持简洁，
复杂风格描述放 Caption。

### 3.2 人声控制标记

| 标记 | 效果 |
|---|---|
| `[raspy vocal]` | 沙哑、有质感的人声 |
| `[whispered]` | 轻声细语 |
| `[falsetto]` | 假声 |
| `[powerful belting]` | 高亢有力的演唱 |
| `[spoken word]` | 说唱 / 朗诵 |
| `[harmonies]` | 和声层叠 |
| `[call and response]` | 一呼一应 |
| `[ad-lib]` | 即兴装饰音 |

### 3.3 能量与情绪标记

| 标记 | 效果 |
|---|---|
| `[high energy]` | 高能量、激昂 |
| `[low energy]` | 低能量、内敛 |
| `[building energy]` | 能量递增 |
| `[explosive]` | 爆发性能量 |
| `[melancholic]` | 忧郁 |
| `[euphoric]` | 欣快 |
| `[dreamy]` | 梦幻 |
| `[aggressive]` | 激进 |

### 3.4 歌词文本写作技巧

1. **控制音节数**：每行 6–10 个音节最佳。模型把音节对齐到节拍，一行 6 音节、
   下一行 14 音节会让节奏变怪；同位置的行保持 ±1–2 音节。
2. **用大小写控制力度**：大写 = 更强演唱力度，如 `WE ARE THE CHAMPIONS!`
3. **括号表示背景人声**：`We rise together (together)` —— 括号内被处理为和声层
4. **延长元音**：`Feeeling so aliiive`，效果不稳定，慎用
5. **段落之间用空行分隔**，模型才分得清边界

```
✗ 我站在窗前看着外面的世界一切都在改变（18 音节）
  你好（2 音节）
✓ 我站在窗前（5）
  看着外面世界（6）
  一切都在改变（6）
```

### 3.5 避免「AI 味」：五个红旗

| 红旗 | 说明 |
|---|---|
| 形容词堆砌 | 「neon skies, electric hearts, endless dreams」—— 一段里塞满模糊意象 |
| 押韵混乱 | 押韵模式不一致，或刻意凑韵导致语义断裂 |
| 段落边界模糊 | 歌词内容跨越结构标记，Verse 的内容「流」进了 Chorus |
| 没有呼吸感 | 每行太长，无法一口气唱完 |
| 隐喻混用 | 第一段水、第二段火、第三段飞翔 —— 听众无法锚定 |

**隐喻纪律**：一首歌坚持一个核心隐喻，深挖它的多个切面。选了「水」，就写它如何绕过
障碍、可以是细雨也可以是洪流、能倒映对方、握不住却真实存在。

---

## 4. 纯器乐写法（BGM 默认路径）

```
[Instrumental]   // 最简单：整段纯器乐
```

或用结构标记描述器乐展开：

```
[Intro - ambient]
[Main Theme - piano]
[Climax - powerful]
[Outro - fade out]
```

我们工具的 `lyrics` 留空时会自动填 `[Instrumental]`，所以**纯器乐 BGM 直接不传 lyrics 即可**
（不要再依赖已退役的 `language` 参数）。

**可直接抄的纯器乐 Caption 骨架**（五维 + 排除词，把 `<…>` 换成题材）：

```text
instrumental, no vocals, <流派> with <有明确起音的乐器：warm analog synth arpeggio / plucked strings / felt piano / marimba> and light <percussion>, crisp clean pulse, <BPM> BPM, <调性>, <情绪> tone, no choir, no hum, no wordless vocal, no vocal pad, no ad-libs. Story: <一句话剧情>. Scene: <场景声学>. Start: soft arpeggio enters from near silence at 0:00. End: natural decay with 2s fade-out tail.
```

**风险词 → 安全替换**（第一次改词先做这一张表）：

| 别写（易人声化） | 改写成（有明确起音） |
|---|---|
| `ambient` / `electronic ambient` / `ambient pad` | `warm analog synth arpeggio` / `felt piano ostinato` |
| `synth pad` / `choir pad` / `vocal pad` | `plucked synth arpeggio` / `short pizzicato strings` |
| `soft strings`（整段连奏） | `plucked strings` / `pizzicato strings` / `staccato strings` |
| `choir` / `humming` / `ooh` / `ah` / `wordless vocal` | 删掉；要中频铺底写 `warm analog synth` |
| `female vocal` / `male vocal` / `song` / `singing` | 删掉；纯器乐不写人声词 |

**出了人声的两级重试阶梯**（主文 C-7，最多 2 次）：第 1 次按上表删光风险词、主奏换成有起音乐器；第 2 次再降到
1–2 件乐器 + 轻打击（如 `felt piano and light shaker`）并删掉全部氛围/合成垫/弦乐铺底；两次后仍有人声就停止并如实告知。

> ⚠️ **能力边界（2026-12-23 对齐官方）**：`[Instrumental]` + 排除词只是**概率性缓解**，不是保证。
> 官方 YuE2 纯器乐是乐谱层流程——**YuE2 写谱（ABC）→ 把 Vocal 轨音符移入 Ins 轨 → 用修改后的谱重新渲染**
> （`multimodal-art-projection/YuE` 仓库 `skills/yue2-music/instrumental/SKILL.md`，要求独立 GPU 环境）；
> 我们的 Drama `txt2audio` 未暴露谱面 / `cot` / 乐器轨参数，无法在工具内执行这一步。
> 因此：**交付前必须请用户试听确认无人声**（工具不检测人声；「文件检查不等于确认无人声」）；
> 确认出了人声就按主文 C-7 **结构性改词、最多重试 2 次**，仍不行就如实说明是后端能力限制并停止重抽，
> 不得宣称「已保证 / 已确认纯器乐无人声」。后端若开放谱面 / 乐器轨能力，改走官方流程。

## 5. 完整示例（Caption 与 Lyrics 一致）

```
Caption: female vocal, piano ballad, emotional, intimate atmosphere, strings, building to powerful chorus

[Intro - piano]

[Verse 1]
月光洒在窗台上
我听见你的呼吸
城市在远处沉睡
只有我们还醒着

[Pre-Chorus]
这一刻如此安静
却藏着汹涌的心

[Chorus - powerful]
让我们燃烧吧
像夜空中的烟火
短暂却绚烂
这就是我们的时刻

[Verse 2]
时间在指尖流过
我们抓不住什么
但至少此刻拥有
彼此眼中的火焰

[Bridge - whispered]
如果明天一切消散
至少我们曾经闪耀

[Final Chorus]
让我们燃烧吧
像夜空中的烟火
短暂却绚烂
THIS IS OUR MOMENT!

[Outro - fade out]
```

**一致性检查清单**：① Caption 的乐器 ↔ Lyrics 的器乐段落标记
② Caption 的情绪 ↔ Lyrics 的能量标记 ③ Caption 的人声描述 ↔ Lyrics 的人声控制标记。

---

## 6. 元数据：控制的边界

> 官方原话：**模型是「参考」而非「执行」**。设 `bpm=120`，结果是 118 或 122 这样的
> 分布采样 —— 像告诉乐手「大概 120」，他会自然演奏而非死跟节拍器。

| 参数 | 范围 | 说明 |
|---|---|---|
caption 里的速度 / 调性 / 拍号词汇（如「128 BPM」「A minor」「4/4」「中文人声」）
是**风格引导**：模型会向它靠拢，但不是硬约束 —— 不可能精确到 1/4–1/8 拍格，「按拍拆镜」
只能按镜头时长均分 + 大致踩点（CV-126 已知折损）。

**历史教训（已收口）**：曾把 `bpm` / `keyscale` / `timesignature` 作为工具入参透传，
实测后端对部分取值做无原因 500 硬校验（`Em`、`E minor` 被拒、`C major` 可过）且存在
偶发失败 —— 为此工具曾内置「摘字段重试 + degradedFields 回显」。0.7.0 对拍确认 Yue2
工作流**根本不消费**这四个字段，参数连同降级机制一并退役，音乐特征一律写进 Caption。
