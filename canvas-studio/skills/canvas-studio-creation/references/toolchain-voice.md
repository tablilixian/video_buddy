# 工具链分册 · 阶段三：配音 / 配乐 / 节拍 / 字幕（toolchain-voice）

> P1-3 拆分：阶段三分册 —— TTS（旁白 / 配音）、BGM 生成与裁剪、节拍分析、语音转写、硬字幕。
> 底座见 `toolchain.md`；web-native 成片混音参数见 `tool-contracts.md` §3。

## 阶段三工具表

| 工具 | 用途 | 关键参数 |
| --- | --- | --- |
| asr2txt | **语音转写**（CV-448，Drama `asr2txt` / fast-Whisper-large-v3-turbo-ct2）：把音频/视频里的语音转成文字，同时落一份**词级转写 JSON**到 `dshHomePath('canvas-studio')/transcripts/asr-*.json`，其 `transcriptPath` 可直接喂 `evidence_grid` 的 `transcriptPath`（每格叠台词词标签）。回执给三样：整篇识别文本、**词级时间戳行**、**句段时间戳行**（后两样由 Host 归组落盘）。**能力边界**：99 语种、中文一般、**不支持方言**（方言素材如实转告，别承诺识别效果）；`duration` 是**服务端耗时**不是媒体时长。**入参只有一个 `filename`**（按扩展名自动路由：音频 → `audio`、视频 → `video`；须是 `upload_image` 上传句柄或 `@ref[显示名]`，产物名必 500）。耗时按音频长度增长，占用后端单任务槽，**逐个调用** | filename（**句柄**，同 image2vl 纪律） |
| music_generation | **BGM 生成**（Drama `txt2audio` / Yue2，可用非占位）：产物音频节点自动落画布，合成时传 `compose_video` 的 `bgmNodeId` 混音（CV-209 自适应淡入淡出），**不要把音频节点传给 clipIds**。上游 skill 里的 `music-2.6` 即本工具 | prompt（整体 tags：情绪/风格/乐器/节奏，英文更稳；节奏/调性等音乐特征一律写进 prompt —— Yue2 不消费 bpm/keyscale/language 元数据参数）、duration?（**不传 = 后端缺省 30s，与成片时长无关**；贴片长推荐不传 `duration` 改传 `filmDuration` —— 见下文「BGM 时长铁律」）、filmDuration?（成片真实时长 T：宿主按 `ceil(T × durationMargin)` 自动算 BGM 时长）、durationMargin?（余量倍率 1.2 / 1.3 / 1.5，缺省 1.3）、lyrics?（纯器乐留空 → 工具发 `instrumental: true` + 请求体 `lyrics: ""`，后端保证无 Vocal）、instrumental?（纯器乐开关，可选：默认按有无歌词推导；`true` 纯器乐、`false` 歌曲） |
| tts_voiceover | **配音生成**（CV-271 占位升真，Drama `txt2speech` / VoxCPM2）：把文本合成语音，音频节点自动落画布。⚠️ **角色对白不用它**——对白走视频提示词 `<d>[语言]原话</d>`（原生口型）；本工具只做旁白/画外音/独立配音资产。**代码路线多段旁白用 `tts_narration` 一次批量、全片统一一个 `speed`**（本工具只做单句/换音色补丁，须带 `shotRefs`；逐段传不同 speed 会有的段落快有的段落慢）。**instruct_prompt 声音设计**自然语言写（语言/性别/年龄/语气/情感/语速/方言，30 语种 + 9 中文方言，写法先加载技能 `voiceover-writing`）；**时长由文本长度决定（写稿可按约 4 字/秒保守估；`tts_narration` 的预算预检默认按 5 字/秒、有本项目实测语速时用实测），无时长参数**（要精确改速用 `speed`，实测 ÷目标 即得）；**多段旁白音色一致只能靠 refaudio**——先合成第一段作「音色锚」，后段全部传同一个 `refaudio`（实测：同一串 instruct 连发 3 次，基频极差 45%，只靠复用 instruct 不保证一致）。配音节点**可以**作 `compose_video` 的 `bgmNodeId`（会按旁白轨满音量从 0 秒铺开），多句旁白优先用 `tts_narration` + `web_render_timeline.narrations`（帧级落位；生成路线用 `voiceOverNodeIds` 顺序拼装）；作 `video_generate`/`video_composite` 的 `audioRefs` 时先 `cut_audio` 裁到 ≤15s | text（成品口语稿，逐字念出——不要写舞台指令/填充词）、instructPrompt?（声音设计七维）、refaudio?（音色克隆源：上传句柄 / `@ref[节点标题]` / `lib:<音色id>` / 节点 id）、replaces?（强制原地重写旧音频节点；同镜改词重配会自动覆盖，不必传）、speed?（0.5–2，宿主 ffmpeg 确定性变速）、pitchSemitones?（±12，变调不变速）、sourceUrls?、sourceNodeIds? |
| tts_narration | **多段旁白批量合成 + 帧级排期**（P1-1，2026-10-26；2026-12-22 按路线重写）：一次调用合成 N 段旁白，**帧号由代码算好**，返回 `clips[]`（每段 `nodeId` / `duration` / `startFrame` / `endFrame`）与 `voiceOver[]`。≥2 句旁白一律用它，别手调 N 次 `tts_voiceover` 再自己累加帧号（手算帧号错了要整片重渲才发现）。**按路线分工**：**web-native** 不用 `voiceOver[]`——直接 `web_render_timeline` 的 `narrations[].path` 填 `clips[i].nodeId` → `<项目目录>/assets/<nodeId>.mp3`、`shotId` 填该段 `shotRef`；`fps` = **成片 fps**（web-native 填 `web_render_timeline` 的 `fps`，24/25/30/60），帧号只在该 fps 下成立。**音色锚由参数形状强制成立**：不传 `voice.refaudio` 就自动拿第一段当锚，后段全部克隆它（零额外合成）；首段若是哭喊/耳语这类极端语气，就另造一条中性锚存进资产库（`add_to_library` category=`voice`），再传 `voice.refaudio="lib:<id>"`。⚠️ **不是事务**：第 k 段失败时前 k-1 段已落卡且额度已花，报错里会列出已完成节点——**不要整批重跑**，用剩余文本续跑。**CV-502 E 缓存**：同一批「文本 + 音色 + 镜位」重复调用会命中缓存 —— 未变更段直接复用画布上原来的音频节点，只重合成真正改动的段；改首段稿/换首段节点会让后续段一起 miss（音色锚变了），这是正确性要求，不是 bug。**同镜一镜一段（2026-12-24）**：同一批 `lines` 里同一 `shotRef` 出现多次在合成前整批拒收（0 额度）；改稿重跑同一镜会原地覆盖既有配音节点（节点 id / 路径不变），不堆新条。**按路线预检与回写（2026-12-22）**：**代码路线（web-native / mixed，audio-first 默认）**不按镜窗口预检拒收（只对 >60 字偏长与 <8 字太薄提示），总时长预算估算超出也只给中性 `ℹ` 提示不拒收；带 `shotRef` 合成后按**实测秒数 + 0.7s 尾长**（按 `fps` 帧向上取整）自动写回故事板 `shot.duration` / `shot.frames` / §03 旁白句 `duration` 与镜页 `data-shot-seconds`。**仅生成路线（canvas/H3）以及 `meta.strictDuration:true` / `CANVAS_STUDIO_AUDIO_FIRST=0` 回退**保留窗口预检：按每镜窗口 + 预算预检语速（项目实测字/秒，无样本约 5 字/秒），超窗 15% 合成前整批拒收（0 额度）、按回执可用字数改定稿一次过；不要先合短稿再扩写重配；**全片一次调用、统一一个 `speed`**（禁止逐段调速或逐句改用 `tts_voiceover`——各段语速不一致会有的段落快有的段落慢）；代码路线密度门禁（30 字 / 因果 / 字速）只对知识型执行，网站 / 品牌 / 社媒 / UGC 允许短句 | lines[]（每段 `text` / `gapSeconds?` / `instructPrompt?` / `shotRef?`）、voice?{instructPrompt?（七维，全片一份）、refaudio?（音色锚）}、fps（**= 成片 fps**：web-native 填 `web_render_timeline` 的 `fps`，24/25/30/60）、startFrame?（首段起点，缺省 0）、gapSeconds?（全局段间隔秒，缺省 0.4；负数 = 重叠）、speed?、pitchSemitones?、maxSeconds?（预算上限：代码路线只提示不拒收；生成路线 / strictDuration / AUDIO_FIRST=0 超 15% 拒收）。返回 `clips[]` + `voiceOver[]`（web-native 用 `clips[]` 拼 `narrations[]`；生成路线按需用 `voiceOverNodeIds`） |
| cut_audio | **裁切音频片段**（Host 侧本地 ffmpeg，不调后端、秒回）：把一段音频裁成需要的区间，产物落为**新音频节点**（血缘指向源节点），可作 `bgmNodeId` / `audioRefs`。用户说「裁一下 / 只要 12–20 秒 / BGM 太长 / 只留副歌 15 秒」就用它 —— **不要自己拼 ffmpeg 命令，也不用去找 ffmpeg 在哪** | audio（画布音频节点 **id 本身**，不要加 `.mp3` / `local:` / `assets/` 前缀；或 `@ref[显示名]` / 本地资产文件名；视频节点 = 抽它的音轨）、start（秒，含）、end（秒，不含；超源长自动截到末尾并给 warnings） |
| analyze_beats | **节拍分析**（S5，CV-380）：对音频节点跑本地 ffmpeg 分析，BPM / 拍点（秒）/ confidence / 实测响度 LUFS 写回音频节点 **`beats` 字段**，并回填故事板 06_sound.bgm 的 bpm/lufs。可选 `lyricsLines`（歌词行数组，按顺序）→ 启发式歌词时间轴 `lyricsTimeline`（estimated，UI 弱化显示；人工逐句指定才用精确口径）。**confidence < 0.5 = 低置信：禁用卡点吸附**（beats 仅作参考）。卡点片 / MV 的必经步，全流程见 `mv-production` skill | nodeId（音频节点 id）、lyricsLines?（歌词行数组） |
| snap_cuts_to_beats | **卡点吸附**（S5，CV-380）：读音频节点 beats（**先跑 analyze_beats**），把有序片段的内部切点（前缀和）吸附到最近拍点（容差 ±0.5 拍，超差不吸附并告警），返回每切点吸附结果与偏移——据此用 write_storyboard 改各镜时长（frames = round(sec × fps)），**必须重算 durationInFrames 并过尾部完整性校验**（吸附会让总时长漂移，正常代价但要显式对账）。confidence < 0.5 的节点直接拒绝 | audioNodeId（已跑过 analyze_beats 且 confidence ≥0.5 的音频节点 id）、clipIds（有序视频片段节点 id）、toleranceBeats?（容差拍数，缺省 0.5） |


**BGM 生成 `music_generation`（可用，Drama txt2audio / Yue2）**：prompt 传音频整体描述 tags（情绪/风格/乐器/节奏，英文效果更稳）；纯器乐 BGM lyrics 留空（工具发 `instrumental: true` + 请求体 `lyrics: ""`，后端走官方纯器乐链路保证无 Vocal；节点仍落 `[Instrumental]` 占位供画布显示）。产物音频节点自动落画布，成片合成时传 `compose_video` 的 `bgmNodeId=<节点 id>` 混音（**CV-209 自适应淡入淡出**），不要把音频节点传给 clipIds。上游 skill（如 minimalist-product-ad-generator）中出现的 `music-2.6` 即本工具。

**音频裁剪 `cut_audio`（本地 ffmpeg，不调后端）**：手上有**现成的整首曲子**（用户上传的 mp3、`music_generation` 出的 BGM），只要其中一段时用它裁，不要重新生成：`cut_audio(audio=@ref[节点标题], start=12, end=20)` → 新音频节点落画布（源节点保留），拿它的 `nodeId` 作 `compose_video` 的 `bgmNodeId`。给 `video_generate` / `video_composite` 的 `audioRefs` 时更硬性 —— 官方规格**合计 ≤15s**，超长的音乐先裁出最想要的 15s 内片段。区间左闭右开；`start` 越界报错并给出可用区间，`end` 超长自动截到末尾（结果里的 warnings 要转告用户）。

**BGM 时长铁律（CV-138 + CV-209，余量梯度）**：
1. 先 `list_shots` 读每段**真实时长**（ffprobe 实测，请求 5s 实测常为 5.167s）→ 求和得到成片真实时长 `T`。
2. **贴片长（推荐路径）**：不传 `duration`（它不传 = 后端缺省 30s，与片长无关），改传 `filmDuration=T` ⇒ 宿主自动 `ceil(T × durationMargin)`（缺省余量 1.3，显式 1.2 / 1.3 / 1.5 覆盖）。下表是**手工算 `duration` 时的推荐余量**（要本表口径就按表算完直接传 `duration`）：

   | 成片真实时长 `T` | 推荐 BGM 时长 | 公式 |
   |---|---|---|
   | `< 15s` | `T + 3s` | 短片预留 3s 衰减 |
   | `15s ≤ T < 30s` | `T × 1.3`（向上取整） | 中片 30% 余量 |
   | `30s ≤ T < 60s` | `T + 8s` | 中长片 8s 余量 |
   | `≥ 60s` | `T × 1.2`（向上取整） | 长片 20% 余量，最长预留用于收尾 |

   **核心铁律：宁可比视频长也不要短**（你提的需求点 3）。短了 BGM 在成片终点前用完会被裁；长了 BGM 自带的尾部衰减正好做结尾渐隐，`compose_video` 的自适应淡入淡出（详见下一节）会检测头尾留白自动决定是否再叠 afade。
3. BGM 短于成片真实时长（即使加了余量仍不够）时 `compose_video` **直接报错不落成片**，报错会给出建议值（不再是"建议 ≥真值 +0.5s"而是"建议按上表余量梯度重生成"），按建议重生成即可。
4. 多镜成片**无须**强求 BGM（CV-209 重写后，多镜原生音轨已被保留为主声轨，无 BGM 仅少一层配乐，不会有无声成片）。
5. **web-native 路线例外（CV-529）**：这条「宁可比视频长」**不适用于 web-native** —— 修复前 `web_render_timeline` 不截超长 BGM，39s BGM 把 30s 片拖成 39.008s 且回执仍报通过；现在超长 BGM 会**自动截到成片长度并告警**（淡出按成片末尾算），混后实测成片时长、偏差 >0.25s 进交付 blocker。传 `bgmPath` 仍尽量贴合**成片时长**（各镜秒数之和）；要保留原曲尾部衰减就先用 `cut_audio` 裁到成片时长。

**自适应淡入淡出（CV-209）**：compose_video 检测 BGM 头/尾静默区 ≥ 2s 时**跳过**强制 `afade` 滤镜，信任音频自带的起止；不足 2s 时按 1s 淡入 / 1s 淡出兜底，避免在已静音的尾音上再叠一层"双重淡出"听感发闷。BGM prompt 也应在结尾明确"自然衰减 X 秒"以让模型直接产出正确的尾留白（music-prompt-writing §"五维必写"。

**硬字幕烧录**：`subtitle_burn`（**真实工具，Host 侧 ffmpeg + libass，不调后端、不占生成额度**）——用户明确要字幕时传视频节点 + 结构化字幕数组（cues：{start,end,en?,zh?}，单位秒），工具把字幕硬烧进画面并落一张新视频节点；字幕时间要自己给准（需要自动对时间轴先用 asr2txt）。~~`tts_voiceover`~~ **已随 CV-271 转正为真实配音工具**（见上表）。三项占位（BGM / TTS / 字幕）已全部转正，无剩余占位工具。

**CV-213 不自动字幕**：`subtitle_burn` **默认不调用**。视频生成路径（video_generate / video_composite / compose_video）默认**不**叠加任何字幕 / 字幕条 / 时间轴文字；H3 视频提示词默认**不**包含 "subtitle / caption / with subtitles" 类指令。只在用户**显式**开口要求字幕时才调 `subtitle_burn` 烧录。`<d>[语言]原话</d>` 是角色对白（角色原生说出口），不是字幕——这条允许。
