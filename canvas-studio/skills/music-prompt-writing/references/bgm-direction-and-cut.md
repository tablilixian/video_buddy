# BGM 方向、选段与替换音轨（bgm-direction-and-cut）

> 何时读：决定「用视频模型原生音频还是单独生成 BGM」、给某类片子写固定 BGM 方向、
> 或成片前做音乐分析 / 选段 / 替换音轨时。
> 来源：从 `minimalist-product-ad-generator/references/video-and-audio.md` 第 3–5 节的
> 音乐部分泛化而来（原为苹果风产品广告，现整理成跨风格可复用的口径；原分册仍保留该风格原文）。
> 工具调用：生成用 `music_generation`、裁段用 `cut_audio`、卡点吸附用 `analyze_beats` +
> `snap_cuts_to_beats`（机器口径见 `beat-editing.md`）、成片混音用 `compose_video` 的
> `bgmNodeId`（**不要把音频节点传给 `clipIds`**）。

## 一、先选路：原生音频 vs 独立 BGM

1. 视频生成**默认先走视频模型（H3）原生音频**，把配乐方向直接写进视频提示词；
   原生音频默认开启，除非用户明确要求静音。
2. 出现以下任一情况，改用 `music_generation` 生成**更长的独立器乐 BGM** 并替换视频音轨：
   原生音乐难听 / 太响 / 太弱 / 不同步 / 用户要求换音乐。
3. 不要默认用 ElevenLabs 或 TTS 做配乐；只有用户明确要求严格目标时长时才考虑，
   并遵守费用确认规则。
4. 独立 BGM 的时长按 `toolchain-voice.md` §「BGM 时长铁律」取（**宁可比视频长也不要短**）；
   只要长曲里的一段（如「只留副歌 15 秒」）用 `cut_audio` 裁，不要重新生成整段。

## 二、BGM 方向配方（写进 Caption）

固定风格的片子可以沉淀一段**可复用的 BGM 方向**，作为 `music_generation` 的 `prompt`
（或写进视频提示词的原生音频段）。结构 = 速度/律动 + 和声/织体 + 主奏音色 + 低频与打击 +
结尾形态 + 负面清单。

**示例：苹果风科技产品感（上游原文，约 100 BPM）**

```text
Around 100 BPM, fast tech feeling, block chords, pluck and airy noise bed,
kick + sub-bass + sine sweep, wooden percussion, sudden cut-off,
within 0.5s everything stops, leaving only the pluck tail to decay.
```

延伸解读（写同类方向时照这个尺度拿捏）：

- 气质：科技感、苹果式、产品发布感；允许节奏驱动，但不能变成廉价 EDM。
- 主奏：pluck 要清脆、悦耳、前冲；气噪（airy noise bed）要有高级感。
- 低频与打击：kick 与 sub-bass 只服务剪辑点，避免轰底低音；木质打击提供触感纹理，
  不要复杂鼓循环。
- 结尾：骤然收停（sudden cut-off），0.5s 内全停、只留 pluck 尾音自然衰减。
- 负面清单：禁人声、禁 synthwave、禁复古、禁游戏感、禁廉价企业 stock 音乐。
- 纯器乐走默认路径（不传 `lyrics` / 显式 `instrumental: true` → 请求体
  `instrumental: true` + `lyrics: ""`，后端保证无 Vocal）；上面的「禁人声」等负面词
  是提示词质量加分项，与排除词 `instrumental, no vocals, no choir, no hum,
  no wordless vocal, no vocal pad, no ad-libs` 一起写更干净（见 `caption-lyrics-rules.md` §4）。

> 做其他风格（悬疑 / 温馨 / 史诗 / 国风…）时按同一结构改写：先定 BPM 与律动，
> 再定和声织体与主奏音色、低频与打击的分工、结尾形态与负面清单；别只堆形容词。

## 三、音乐分析与选段（先分析，再剪）

终版交付前要**基于音乐分析**做剪辑或合成，不要只是把音乐整段铺在视频下面。

1. 找出节奏、强拍、能量段与清晰的单音击打点（跑 `analyze_beats` 拿 BPM / 拍点 /
   confidence / 实测响度 LUFS；低置信 confidence < 0.5 只当参考，不启用卡点吸附）。
2. 选一段 **8–12 秒、声音连续、能量适合展示主体**的片段；**不要盲目用前 10 秒**。
3. 优先选：有清晰入口、后半没有静音或能量塌陷、且给终帧留足稳定时间的片段。
4. 选中后用 `cut_audio(audio=<音频节点>, start=…, end=…)` 裁成新音频节点
   （本地 ffmpeg、秒回、不花积分）；裁完把它的 `nodeId` 作 `compose_video` 的 `bgmNodeId`。

## 四、替换音轨的合成规则

- 保留视频画面，切一段连续音乐替换视频音轨；**原视频音轨静音，只留新音乐**。
- 响度克制：不要拉满、不要激进限幅、不要推太高；但也不要压到 pluck、节奏点与主体展示
  失去清晰度（可参考 `analyze_beats` 回填的实测 LUFS）。
- 不要长淡出；需要时只做 **0.1–0.3s** 的尾音淡出。`compose_video` 的自适应淡入淡出
  （头/尾静默 ≥2s 时信任音频自带起止，不足 2s 才补 1s afade）与这条不冲突：
  BGM prompt 结尾写清「自然衰减 X 秒」即可（见主文 §2.0 起止形态）。
- 合成后检查：长静音、可听见的信号断点、后半是否还有声、成片总时长是否与画面一致。
- 卡点（切点吸附到拍点）是另一条机器路径：`analyze_beats` → `snap_cuts_to_beats`
  （±0.5 拍容差、吸附后重算 `durationInFrames`、低置信禁用），细则见 `beat-editing.md`；
  本文只管「音乐本身选哪段、怎么换音轨」。

## 五、失败处理

| 现象 | 处理 |
|---|---|
| 音乐质量差 / 气质不对 | 用 `music_generation` 改 Caption 重试（换乐器组合 / 改速度调性词 / 改起止形态）；不要硬凑时长，从长曲里 `cut_audio` 切最好的片段 |
| 终版合成后半没声音 | 重新分析音乐、选**连续有声**片段（避开能量塌陷段），用直接音轨替换重混 |
| 原生音频难听 / 太响 / 太弱 / 不同步 | 改走独立 BGM：`music_generation` 生成 → `cut_audio` 选段 → `compose_video` 的 `bgmNodeId` 替换 |
| BGM 比成片短 | 回到 `toolchain-voice.md`「BGM 时长铁律」重算时长（宁长勿短），不要变速拉伸 |
| 有人声 | 先确认纯器乐调用是否真的发了 `instrumental: true`（不是把 `[Instrumental]` 当歌词提交）；见主文 §零 / C-7 |
