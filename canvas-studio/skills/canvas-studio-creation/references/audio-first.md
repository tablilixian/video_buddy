# 声音规划（audio-first）—— S4 分册 · 2026-10-28

> 总纲第 2d 步的完整细则。背景：S2b 收口后，多镜成片走「视频母版 + 音轨从零装配」——
> 原生环境声按各镜真实时长落位、BGM 铺底（0.35）、旁白满音量、`voiceOverNodeIds`
> 多句排布、短 BGM 自动补静音并明确告知。**纪律换参数**：这套模型让「BGM 时长铁律」
> 从「agent 必须守约」变成「守约有奖、违约兜底」，但按真值规划仍然是最优解。

## 一、开工前先定死三件事（第 2d 步清单）

| 事项 | 取值 | 落点 |
|---|---|---|
| **人声/纯器乐** | 对白片/口播 → 人声路径；氛围片 → 纯器乐 | `music_generation` 的 lyrics 留空（发 `instrumental: true` + `lyrics: ""`，节点落 `[Instrumental]` 占位；后端保证无 Vocal） |
| **有没有旁白** | 有字幕/台词 → 必配（阶段一在意图卡 / 声音规划里定死，可 `ask_user_choice` 问，计入 ≤3 提问预算；按形态默认：对白片必配、纯图文卡不配） | 结论写进 storyboard 的 `narration` / `sound` |
| **BGM 目标时长** | = 预计成片总时长（余量梯度见 toolchain-voice.md「BGM 时长铁律」） | `music_generation` 的 `duration` |

## 二、两条路线

### 路线 A：音乐先行（推荐，MV / 卡点片 / 情绪驱动片）

1. 需求澄清后**立即** `music_generation`（duration = 预计总时长 × 梯度系数）；
2. 产物节点落画布 → **记下节点 id**（bgmNodeId）；
3. **MV / 卡点片 → 紧接着对音频节点跑 `analyze_beats`**（有歌词行一并传 `lyricsLines`，
   顺带产出歌词时间轴）：拍点与 confidence 落进节点 `beats` 字段；confidence ≥ 0.5
   才允许卡点吸附（吸附口径见 `music-prompt-writing/references/beat-editing.md`）；
4. 分镜时**按乐段结构写节奏**（前奏 N 秒起画面、副歌对应高潮镜——音乐长度已知，切镜有依据；
   卡点片的切点吸附走 `snap_cuts_to_beats`）；
5. 合成时 `compose_video(bgmNodeId=…)`。

**失败判据**：分镜总时长与 BGM 时长差 > 容差 → 以**成片真值**为准（见路线 B 第 3 步的对齐纪律），不要重生成 BGM 除非结构性错误（风格不对 / 长度差 > 30%）。

### 路线 B：视频先行 + 事后对齐（默认降级路线）

1. 正常走完 1–9 步（视频全出）；
2. `list_shots` / compose 缺省选片估计总时长；**成片真值以 H3 帧量化后为准**（请求 5s → 5.167s，多镜累计放大——`compose_video` 结果里的时长漂移提示会说）；
3. 按**真值 + 余量**生成 BGM → `compose_video(bgmNodeId=…)`。
4. BGM 已经生成但偏短 → **不必重生成**：S2b 起装配自动补静音并在结果里明确告知「已自动补 N.Ns 静音」；若尾段静音不可接受（音乐在高潮处戛然而止），再按真值重生成。

**失败判据**：结果 warnings 含「已自动补静音」且用户在意 → 重生成；含「未探测混入音源时长」 → 用 `cut_audio` / 重新 `music_generation` 修，不要无视。

## 三、多句旁白写法（compose 路径）

**两句及以上旁白 → `compose_video` 的 `voiceOverNodeIds: string[]`**（与 `bgmNodeId` 并存）：

- 数组**顺序 = 播放顺序**：第一句从 0s 起，后续句零间隙紧跟前一句结束处；
- 每句满音量、不加淡入淡出、允许短于成片（旁白说完就静是正常形态）；
- 结果文本逐句回显起止 —— **合成后必读回显核对**，与分镜对不上就用 `cut_audio` 裁句长或改写台词。

**每句起始秒怎么算**（需要错落分布时）：`startSec = 该镜头起始秒 + 入点留白(0.2–0.5s)`。
镜头起始秒 = 该镜前面所有片段真实时长之和（`list_shots` 的 duration 真值累加；成片结果
文本的「音轨装配」摘要也会回显每段落位，可对账）。**禁止**自己在 shell 里算 ffmpeg 参数——
装配是 Host 的事。

需要逐句精确到帧（MV 跟唱、卡点字幕）→ web-native 片用 `web_render_timeline` 的
`narrations: [{ path, shotId }]`（按各镜起点自动落位）；生成片段卡点先用 `analyze_beats` / `snap_cuts_to_beats` 对齐拍点。

## 四、单句旁白与角色

- 单句旁白：直接 `compose_video(bgmNodeId=<tts_voiceover 节点 id>)` —— 按 `resolveAudioMixRole`
  自动识别为旁白轨（满音量、无淡变、允许短于成片），音轨构成报「旁白」不报「纯 BGM」。
- 用户想调音量/淡变/duck → 时间轴「混音」面板（写回音频节点，装配时生效）；agent 侧
  不要替用户拍这些审美参数。

## 五、验收自查（合成后必做）

1. 结果文本「音轨装配（N 段）」摘要：每段起止与分镜预期一致？
2. `warnings` 有无「无原生音轨」「已自动补静音」「未探到时长」——每条都要么处置、要么向用户说明；
3. 音轨构成（native+bgm / bgm+voiceOver / none…）与设计一致 —— `none` 而你以为是 `native+bgm` 说明 clipIds 选错或 BGM 节点失效。

## 六、旁白优先主流程（代码路线 audio-first，2026-12-17）

> 适用于 **web-native / mixed**（`durationAuthority: 'audio'`）；生成路线（canvas/H3）
> 仍走旧口径（`durationAuthority: 'planned'`，文字向镜长看齐）。开关：`CANVAS_STUDIO_AUDIO_FIRST=0` 回退旧窗口口径。

**顺序**：故事板（镜长估算占位）→ 落地 → **`tts_narration` 旁白先行（W0）** → 实测时长自动写回 → 写 HTML / 预览 / 逐镜渲染（W1–W3）→ BGM（W4）→ `web_render_timeline`（W5）→ `media_probe`（W6）。

> **故事板阶段试音（2026-12-26，可选但推荐）**：故事板落地后、W0 批量前，先 `tts_narration({ audition: true, lines: [{ text: "首镜或最长镜台词" }], fps, voice: { instructPrompt, refaudio? }, maxSeconds: 目标镜长或总时长 })` 合成 1 句代表台词试听 —— 回执给**实测时长 / 等效字每秒 / 建议 speed**，不绑镜、不回写镜长、不改 §03、不走预算台账；试音节点可作 W0 的 `voice.refaudio` 锚。确认音色与语速后，再 W0 一次批量合成全片。
> - 试音解决的是「**音色/语速档先定下来**」（避免 W0 之后用户换音色或嫌语速 → 全片重配，真机 da5f7832 换音色后 64 次逐段 `tts_voiceover`、96.5 分钟）；
> - **不替代 W0 实测回写**：每镜台词的真实时长仍以 W0 合成后的 ffprobe 为准，镜长 = 实测 + 0.7s 尾自动写回（故事板阶段的镜长永远只是估算占位，不必先和旁白对齐）。
> - 代码路线下**无 `shotRefs` 的 `tts_voiceover` 会被拒收**（0 额度）：单镜补丁/换音色传 `shotRefs`（原地覆盖 + 回写镜长），替换旧条传 `replaces`，整片通铺用 `tts_narration`（不写 shotRef 即通铺）。

1. **写故事板时镜长只是估算**：旁白按目标时长分配到各镜，回执「⏱ 时长估算」逐镜给「旁白 N 字 ≈ 音频 Xs → 预计镜长 Ys」，仅预览（**目标时长是节奏参考，不是硬约束**；实测多少目标就跟到多少）。
   - **知识型（科普 / 讲解 / 原理 / 机制）**：**每镜 ≥30 字**（短钩子/转场镜计划镜长 <4s 豁免）、**整片 ≥4.0 字/秒**、**每镜 ≥1 句因果/转折**、`keyPoints` 词面覆盖 ≥35%；**§03 薄旁白（<30 字且计划镜长 ≥4s）阻断落地**，按「还差 N 字」补齐。
   - **非知识型（网站 / 品牌 / 社媒 / UGC / 产品宣传等短句体裁）**：只输出字数与预计镜长估算，**不设 30 字 / 因果句 / 字速下限、不阻断落地**（短句是合法体裁形态；为凑 30 字硬补句会把旁白从 60s 涨到 95s，诱发重配 TTS 调速返工）。
2. **落地后立刻 `tts_narration`（一镜一段 `shotRef`）**：**一个镜的旁白合成一段**——同镜多句合并成一条 `text`（句号 / 逗号连接），`lines` 里同一 `shotRef` 只出现一次（`web_render_timeline.narrations` 同一镜只能一段；一句一条会让镜长被反复回写、分镜托盘残留大量废音频，session-603d7fe5 因此把 23 句返工成 8 段、多花约 14 分钟）；代码路线不按镜窗口拦截（只对 >60 字偏长、<8 字太薄提示），一次定稿合成；远端 TTS 失败会自动切本地 TTS 兜底（edge 本地服务 → macOS `say`，账单类错误不兜），回执带 warnings。
   - **全片一次批量、统一语速（纪律）**：多段旁白只用一次 `tts_narration` 调用、全片只定一个 `speed`；**禁止逐句改用 `tts_voiceover` 绕过 `tts_narration`**，也禁止逐段设不同 `speed` 或为追旧目标反复重配——各段语速不一致会让观众明显感觉「有的段落快、有的段落慢」，audio-first 本来就是为了让全片按统一声音节奏走。确需单句换音色补丁时才用 `tts_voiceover`，且**必须传 `shotRefs`**（同镜自动原地覆盖旧配音，代码路线同样按实测回写镜长）。
   - **实测超目标不重配**：`tts_narration` 合成后实测时长超过旧目标属正常（audio-first 下旁白就是时长权威），不要删稿/提速/重跑；目标总时长会随实测自动同步。
3. **镜长自动写回与锁定**：每镜 `实测秒数 + 0.7s 尾长`、按 `fps` 帧向上取整（`ceil((audioSec + 0.7) × fps) / fps`），**无条件写回**故事板 `shot.duration` / `shot.frames`（同时记 `shot.narrationMeasuredSec`）、§03 旁白句 `duration`（标 `measured:true`）、镜页 `data-shot-seconds`，并在回执 amendments / notes 里记录「计划 X → 实测 + 尾 = Y」；过短 <1.5s 或过长 >20s 只提示、不阻断。同镜多段旁白按镜求和后再加一次尾长。
   - **总时长目标随实测同步（2026-12-22）**：`meta.targetDuration` 按各镜实测合计更新（并同步项目 plan）——偏差 ≤10% 静默采纳、10–30% 采纳并给一条提示、>30% 仍采纳但只给提示（不报错、不阻断后续流程；不要为旧目标重配旁白或调 speed）。
   - **实测镜长锁定**：已有 `narrationMeasuredSec` 的镜，`write_storyboard` patch 不得把镜长改回（会拒收并点名实测值），`web_write_shot_html` / `web_render_shot` 显式传入的 `shotSeconds` 不采用（以故事板实测镜长为唯一值）。没有实测记录的镜不锁。
   - **严格时长（仅存量/显式项目配置）**：`meta.strictDuration:true` 会让该片退回旧的 `durationAuthority:'planned'` 口径（旁白按稿控字数、超窗提示/拒收、实测仅 ±15% 且 ≤20s 回写）。**故事板写入阶段不得由模型自行开启**：`write_storyboard` 会忽略模型写入的 `strictDuration:true` 并回执说明——默认一律 audio-first，用户只是给了目标时长/节奏参考时禁写。
4. **下游按权威镜长走**：`web_write_shot_html` 不传 `shotSeconds` 自动取故事板当前镜长；已实测镜传入不一致值不采用（回执说明按锁定值写入），未实测镜可显式指定（回执提示与故事板不同）。**HTML / CSS 动画时长必须读页面 `data-shot-seconds` 或按相对比例（`%` / `calc(var(--shot) * …)`）排布，禁止硬编码旧估算秒数**——否则 TTS 实测回写镜长后要手动改 CSS 并重渲（真机 2026-12-25 中文 60s 片先写 HTML 再因第三次 TTS 改镜长重改 CSS：务必 W0 旁白定稿后再写 W1 HTML）。
5. **BGM 与拼片**：BGM 按成片实测总时长（各镜回写后之和）生成；`web_render_timeline` 用 `narrations: [{ path, shotId }]` 按各镜起点落位（旁白长于镜只提示、不诱导重配）。

**回退与分流**：`CANVAS_STUDIO_AUDIO_FIRST=0`（或 `false` / `off`）时，代码路线回到旧窗口口径（旁白按 `镜长 × 5 字/秒 × 0.9` 写、`tts_narration` 超窗预检拒收、实测 ±15% 且 ≤20s 才回写、密度按窗口利用率 60% 体检）；生成路线任何情况下都不走 audio-first。
