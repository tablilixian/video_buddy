# 工具链分册 · 阶段四：合成 / 渲染 / 拼片 / 交付（toolchain-assemble）

> 从 `toolchain.md`（原 67KB 单文件，P1-3）拆出的**阶段四**分册：manifest 骨架与校验、Remotion 渲染、视频拼接、web-native 逐镜 HTML 链路、模板与质检。
> 底座见 `toolchain.md`；逐镜 HTML 创作规范见 `web-native-authoring.md`，web-native 契约见 `tool-contracts.md` §2 / §3。

## 阶段四工具表

| 工具 | 用途 | 关键参数 |
| --- | --- | --- |
| validate_manifest | **离线 manifest 体检**（R9-P1b，2026-11-14 复盘 #10）：毫秒级、零副作用（不渲染/不落盘/不建节点）。传 `manifestPath`（绝对路径）⇒ 三段式报告一次列全：schema 全量错误 + 编排体检（C2 合并形态）+ 文字容量预估（估算口径）+ 字体存在性预检。手写/脚本 manifest 渲染前必过；渲染报错后用它定位全部问题，修完确认全绿再渲（别用渲染试错） | manifestPath（manifest JSON 绝对路径） |
| qc_shot | **镜头一致性质检（CV-240 起仅用于项目完成时的《质检报告》）**：视觉模型对照资产卡 lockedPrompt 核对画面（外貌/服装/道具；基准含 Look 卡时逐项核对风格维度 色彩/光线/材质/镜头语汇，「节奏」单帧不可判不参与）→ PASS / FAIL / WARN + 漂移项，结论写回该节点。缺省基准**按角色分组**：角色/场景卡逐项一致、Look 卡整体调性（允许轻微波动、不允许调性反转）。⚠️ **过程中不要调用**——质检不参与生成流程、不触发返工（CV-214 起 FAIL/WARN 一律不自动重跑，CV-240 起连过程中调用也取消）；仅在成片交付后逐镜运行并把结果汇总进《质检报告》供用户参考；用户未明确要求时不要调用**（opt-in，无自动跳过旁路） | filename（被检镜头图，**句柄**：`upload_image` 返回或 `@ref[显示名]`——刚生成的镜头图用 `@ref` 最省事）、expect?（缺省取资产卡 lockedPrompt）、shotRefs?（**必传**，报告按镜标注）、budget?（默认 2） |
| attach_canvas_asset | **本地现成产物 → 画布节点**（2026-11-10 香水样本 P0-2）：**已经存在**的产物（上一轮合成好的成片、手写脚本产出的 mp4、用户电脑里现成的素材）一步挂上画布 —— 落进项目资产目录 + 建同源节点（进资产账、合并保护齐备），用户立刻看得见。**这就是「画布上没看到草稿」的合法出路**：不要手写 `build/manifest.json`（会被「先 scaffold_manifest」拒收），**更不要**改 `canvas.json`（绕过唯一写口 ⇒ 无版本、无事件、并发保存会丢节点）。分工：要重新生成 → `image_generate` / `video_composite` / `render_composition`；要 Drama 句柄做生成输入 → `upload_image`（只上传不建节点）；视频页链接 → `download_video`；文本 → `write_note` | path（本地**绝对路径**；http(s) 与相对路径一律拒收）、kind?（image/video/audio，缺省按扩展名判；显式传须与扩展名一致，不一致即拒收）、title?（缺省文件名）、duration?（缺省 ffmpeg 实测）、width? / height?、asReference?（标为参考素材进托盘与 §07；成片草稿默认不标） |
| import_csv | **CSV 导入**（4.2）：CSV 文本 → chart 轨可直接使用的 `{labels, values}` 建议（分隔符自动嗅探，支持引号包裹；数值列自动识别，千分位 / % 收口，**文本列不会被猜成数字**）。返回行数 / 表头 / 每列数值占比 / 建议数组——原样写进 chart 轨的 labels / values（超 32 行先截断或聚合）。**只做结构化不做数据加工**：不排序、不聚合、不猜缺失值 | content（CSV 全文，首行表头）、limit?（建议行数，缺省 12 上限 32） |
| list_shots | **镜头清单**：列画布上所有视频片段（节点 id / 分镜卡 / 版本号 / 状态 / 时长）。**返工或精确合成前必调** | includeRetired?（默认只列有效片段） |
| list_templates | **整片模板清单**（1/CV-463，第 52 号工具）：列 `assets/templates/` 下的整片级模板（版式 + 时序 + 槽位合同 + 音效 + 装饰构件都已固化）。可选 `family` 过滤；传 `requirements` 则按**五条判据**（容量 / 素材 / 时长 / 条目数 / 信息充足度 35%）机器判定适配性，每条模板给 ✅/❌ 与原因，末尾给「恰好 1 个 / 0 个 / 多个」结论 —— **恰好 1 个**才可自主选择，**≥2 个必须列给用户挑**。契约版本不符的模板标 ❌ 且**不进候选**（渲出来不报错、只会渲错）。只读，不动画布 | family?（体裁过滤，10 个：data / outro / press / product / promo / report / science / tech / ui / vo-ad）、requirements?（contentChars / itemCount / assetCount / durationSeconds）、minInfoRatio?（缺省 0.35 = 五判据里信息充足度的阈值） |
| scaffold_manifest | **结构骨架生成**（REQ-035）：`title` + `durationSeconds` → 合法 manifest（底色 + 片头 + 片尾），返回前已过 validateManifest。**时长自洽一次算对**（meta.durationInFrames = 最大结束帧、exit ≤ 轨道时长）；改末尾轨时长后必须同步 meta，否则会被尾部完整性校验拒收。**模板通道（1/CV-463）**：改传 `templateId` + `slots` ⇒ 按 `assets/templates/` 的整片模板编译（版式 / 时序 / 音效 / 装饰构件已固化），`title` / `durationSeconds` 由模板固定（**传了就拒收**）；`dryRun:true` 回完整槽位合同 | title（片名）、durationSeconds（秒，>0）、fps?（24/25/30/60，缺省 30）、aspect?（16:9/9:16/1:1，缺省 16:9）、theme?（cold-tech / ink-press / warm-ember / neon-data；展开成底色 + 强调色 + 动效基线，manifest 不存 themeId）、recipe?（explainer-cards 零素材 / product-walkthrough 需 1 张产品图 / story-arc 需 2 张场景图 / product-promo-60s 十二段促销 / demo-explainer 六段演示·双面板类比·零素材；**接管 tracks 骨架** + 给时间轴 + 给 §07 素材清单）、assetSlots?（段id → 槽名 → URL 对象，或其 JSON 字符串——自动解析）、templateId?（`list_templates` 里**恰好 1 个 ✅ 适配**才可自主选；≥2 个必须列给用户；与 recipe 互斥）、slots?（槽位值对象，键 = 该模板 `slots.json` 的 `id`；字符串数组保数组 = 多行）、dryRun?（只回槽位合同与干跑校验，不落盘）、bgmUrl?（**模板配乐位**：先生成一条 ≥ 模板时长的纯器乐，再把产物 URL 传这里重编 —— 音量/淡入淡出按模板建议值自动写入 `audio`，**不要手改 manifest 的 audio 段**） |
| patch_spec_section | **段级原子改**（R11-B3）：只改 spec 某一屏的**一个**字段（文案 / 标签 / 单元文案 / 单元卡 / 数据来源），整份复校后写回 spec，可选立刻重编 manifest。**一次只改一处**（多字段补丁的 diff 无法一眼核对「范围有没有跑出去」）；units 型屏改 `copy` 会被拒收（那字段不上屏、改了看不到效果），请用 `unitIndex` + `unitCopy`。定位二选一：`segmentId`（spec 段 id）或 `shotNodeId`（画布分镜卡，靠卡上 `segmentRef` 找段 —— 卡没指针会说明原因，绝不猜一个段去改）。**建议传 `writeTo`**：一步重编，下一步就能出片 | specPath（绝对路径）、segmentId? / shotNodeId?（二选一）、copy? / label? / unitCopy? / unitCard?（一次只给一个）、unitIndex?（0 基，unitCopy / unitCard 必带）、dataSource?（数据集 + 可复核 URL / observed / inline）、writeTo?（建议 build/manifest.json） |
| patch_segment_tracks | **段级手工轨**（REQ-041 F6）：给某一屏加 spec 表达不了的轨（沿路径运动 / 分段停顿 / 引线标注 —— `orbit` / `animate` / `exit` / `reveal` 都是**轨级字段**，不需要新轨型），存 `build/overrides/<段>.json`。**这是「改一屏效果」的唯一合法入口**：手改 `build/manifest.json` 会被下次 `scaffold_manifest` 整份覆盖（真机事故：手工椭圆轨道静默消失，模型只能靠记性「重编后恢复」）。**只做新增**（id 不能与既有轨同名 —— 要改 spec 产出的轨请改 spec）；时间窗必须落在**本段内**（绝对帧号）；写完画面不会自己变，紧接着 `rerender_segment` 只重渲这一段 | ref（`spec:s2` 或裸 `s2`）/ segmentId / shotNodeId（三选一）、mode?（set 缺省 / add / remove / clear / show）、tracks?（manifest 轨形状，≤8 条；set/add 必填）、ids?（mode=remove） |
| compose_video | 拼接时间轴已有视频片段成成片（可混 BGM / 挂文案）。**缺省只取有效片段**（失效版本自动排除）。⚠️ 多句旁白 `voiceOverNodeIds` 按数组顺序**零间隙**排布（第一句从 0s 起、后续紧跟前一句结束，**不按镜起点**）；旁白短于镜长时 V2/V3 会挤进前面镜头 —— 要逐镜起点用 `render_composition` 的 `audio.voiceOver: [{src,startFrame}]`（web-native 用 `web_render_timeline` 的 `narrations`） | clipIds?、bgmNodeId?、scriptId?、colorGrade?（默认开，统一调色；false 关闭） |
| render_composition | **代码驱动合成**（Remotion，REQ-034）：按 manifest 渲染字幕卡 / 数据卡 / 转场 / 图文幻灯片成成片。返回结构与 `compose_video` **完全相同**（另加 `frames` 抽帧 + `report` 渲染报告）。客户端渲染、不占后端；素材先 `list_references` 对账。**节奏/排版没定前用 `quality:"draft"` 迭代**（半分辨率、跳过渲染前预览闸门、快 2.5×+），定稿再 `standard`/`high` 重渲 | manifest / manifestPath（**二选一**：JSON 字符串，或先把 manifest 写入项目内文件再传绝对路径——长片推荐后者，入参过大被截断会在渲染前被尾部完整性校验拦下）、projectId?、quality?（`draft`/`standard`/`high`，缺省 standard） |

## web-native 路线工具（HTML 原生渲染，CV-500）

**两条产出路线，工具名不许混用**：Remotion 路线 = `render_composition`（渲 manifest）；
web-native 路线 = `web_write_shot_html` + `web_render_shot` + `web_render_timeline` + `web_preview_open`（素材入镜用 `web_attach_shot_asset`；外链图片先 `download_image`）
（渲一镜 HTML）。路由判据见 `intent-card.md` 的「裁决行（HTML 原生渲染路线）」。

| 工具 | 什么时候用 | 关键参数 | 边界 |
|---|---|---|---|
| `web_write_shot_html` | 逐镜 HTML 的**唯一写入通道**：把这一镜的页面落到 `<project>/web-native/<shotId>/`，首次写入自动生成 `tokens.css` 与随包字体 | `shotId`、`html`、`template?`（固定场景镜 fixed scene 名 `ev-<slug>`，仅题材命中 `topicMatch` 且不踩 `notFor` 时用；与 `html`/`script`/`dataJson` 互斥）、`dataJson?`、`script?`（3D 镜的作者脚本）、`shotSeconds?`、`width?`/`height?`（画幅）、`fps?` | **预检不过也照样写入**（改稿是循环），但回执点名哪几条 WN 规则没过、该镜不会被渲染。路径锁死：`shotId` 只许 `[A-Za-z0-9_-]{1,64}`，跨项目写入直接拒 |
| `web_render_shot` | 单镜定稿出片（**逐镜必做**）：预检 → 隐藏 Chromium 逐帧渲染 → 随包 ffmpeg 编码 → 落 `build/web-native/<shotId>.mp4`，并自动落画布节点、绑分镜卡（分镜托盘可见）、写版本链 + 首帧封面（抽帧评审拼版图/评审大图只落盘、不落画布；预览用 `web_preview_open`；定稿直接缺省 `high` 一次出片，不要先 draft 再 high） | `shotId`、`quality?`（`high` 2x 直出 / `standard` 2x crf23 / `draft` 1x 快速草稿）、`shotSeconds?`、`width?`/`height?`、`fps?`、`withCover?`、`withSnapshot?`、`shards?`、`force?` | 已实测镜忽略显式 `shotSeconds`（以故事板锁定值为准）；未实测镜与故事板镜长不同时按传入值渲染并给 `ℹ` 提示。**源码未变不重渲**：`index.html` / `data.json` / `tokens.css` + 渲染参数指纹命中就复用上一次成片（不新增版本节点），回执说明；`force:true` 才同稿重渲。**预检有 error 时不启动渲染**（回执会说过不了哪几条；渲染前预检读的是**盘上**的 `data.json`，缺键 / 坏文件同样挡渲染）。回执七字段：预检 / 帧数 / 时长真值 / 产物路径 / 实际编码分辨率 / 码率 / 路线标注 |
| `web_render_timeline` | **纯 web-native 片**的成片一步到位：已有 mp4 复用（`index.html` / `data.json` / `tokens.css` 任一改过就重渲）、缺的当场渲，画面轨 `-f concat -c copy` **零重编码**拼接；给了音源就地混音、自动校正响度并交付（混了 Remotion 镜的片不走它，见下「混排成片」） | `shotIds[]`（顺序即播放顺序）、`quality?`（缺省 `high`：盘上 1x 草稿镜自动按成片档重渲升级，不必逐镜再调 high；仅显式 `draft` 才留草稿）、`fps?`、`outputName?`、`narrationPath?`、`narrations?`（逐镜旁白 `{ path, shotId }`，按各镜起点自动落位；与 `narrationPath` 互斥）、`bgmPath?`、`bgmVolume?` | 不走 `compose_video`（会把 30fps 重采样成 25fps，帧等价关系断掉）。尺寸/帧率不一致会**点名到镜**拒跑。**音频在本工具内加**：给了 `narrationPath` / `bgmPath` 就在拼接后混音，成片响度自动校正到 −16 LUFS / 真峰目标 −2 dBTP（交付闸 −1.5 dBTP，复测编码后成片），并写交付卡 `deliver/final.mp4` + `card.json`；没给音源就是无声纯拼接。**不要自己用 ffmpeg 拼片或混音**（会跳过响度判据与交付卡）；`tts_narration` 的多段旁白直接传 `narrations: [{ path, shotId }]`（按各镜起点自动落位，不必先合成）；单文件旁白才用 `narrationPath`。**不落逐镜节点、不绑分镜托盘**（内部渲/复用的逐镜 mp4 只落 `build/web-native/`，画布上只落最终成片节点）；逐镜片段进托盘须先逐镜 `web_render_shot`；**BGM 超长会自动截到成片长度并告警**（CV-529 已修；要保留原曲尾部衰减先 `cut_audio` 裁到成片时长），混后复测时长 |
| `web_preview_open` | 弹层预览某一镜（拖动条 + 播放/暂停），改完 HTML 刷新即生效 | `shotId`、`atFrame?`、`width?`/`height?` | 预览与成片吃**同一份下发内容**（seek runtime 由路由注入），所以「预览第 N 帧 = 成片第 N 帧」成立 |
| `web_attach_shot_asset` | 把项目素材（画布节点 / 同源资产 URL / 项目内本地路径）搬进 `web-native/<shotId>/assets/` 并返回相对引用（图片原样复制；视频 `videoMode`=`copy` 去音轨复制 / `poster` 抽一帧 / `frames` 帧序列） | `shotId`、`nodeId` / `assetUrl` / `path`（三选一）、`name?`、`videoMode?`、`atSec?`、`frameFps?`、`maxFrames?`、`width?` | 外链先 `download_image`；音频不入镜页（WN-09 禁 `<audio>`，音轨只来自 `web_render_timeline` 混音）；`<video>` 必须 `muted`；`assets/**` 已纳入渲染指纹与 timeline 复用判据 |

**混排成片（§2.3 / 决策 D=A）**：同一支片可以逐镜路由（视觉风格镜 web-native、数据讲解镜 Remotion），硬边界 = **同 fps + 同画幅 + 硬切**；跨 fps / 跨画幅由消费端点名拒跑，不做隐式重采样。装配路径：web-native 镜 mp4 用 `attach_canvas_asset` 带 `shotRefs` 入分镜托盘 → 拼装层（`compose_video` / manifest video 轨）统一拼；**只有纯 web-native 片**才用 `web_render_timeline`（画面轨 `concat -c copy` 零重编码；音轨、响度校正与交付卡在它自己的 mux 阶段加）。转场不归镜内，`xfade` 在拼装层另立 CV。

### web-native 标准流程（CV-529 + audio-first 2026-12-17：旁白先行 + 逐镜产物 + 整片交付）

按顺序走，不要跳步：

1. **`tts_narration`（W0 旁白先行）**：**一镜一段**带 `shotRef` 一次定稿合成（同镜多句合并成一条 `text`，同一 `shotRef` 只出现一次；`web_render_timeline.narrations` 同一镜只能一段，一句一条会在分镜托盘堆废音频——session-603d7fe5）；代码路线不按镜窗口拦截，每镜 ≥30 字、整片 ≥4.0 字/秒；只对 >60 字偏长与 <8 字太薄提示）；合成后按实测秒数 + 0.7s 尾长按帧向上取整**自动写回**故事板 `shot.duration` / `shot.frames` / §03 旁白句 `duration`。远端失败会自动切本地 TTS 兜底（回执带 warnings）。
2. **`web_write_shot_html`** 逐镜写 HTML / `dataJson`（覆盖写同一 `shotId`；`shotSeconds` 缺省取故事板当前镜长（TTS 回写后的权威值），已实测镜忽略显式传入（按故事板锁定值写入并回执说明），未实测镜与故事板不同按传入值写入并给 `ℹ` 提示；按回执 WN 规则改到预检无 error）。
3. **`web_preview_open`** 三帧预览（0 / 中 / 末）确认构图（不产 mp4、不耗时、免计次）。
4. **`web_render_shot({ shotId, quality: "high" })`** 逐镜定稿渲染（**必做，不可跳过**）：产出 `build/web-native/<shotId>.mp4` + 画布节点 + 绑分镜卡（分镜托盘可见）+ 版本链 + 首帧封面（评审图只落盘、不落画布）。
5. **`music_generation`**（W4 BGM：按成片实测总时长生成，不短于成片；超长会由 mux 自动截到成片长度并告警，要保留原曲尾部衰减则先用 `cut_audio` 裁到成片时长）。
6. **`web_render_timeline`** 一次拼片：复用已渲镜（不重渲）、`concat -c copy` 零重编码、就地混音 + 响度校正 + 写 `deliver/final.mp4` 与 `card.json` + 自动落成片节点。
7. **收尾**：只对 `deliver/final.mp4` 调一次 `media_probe`；`write_note` 落交付卡 + 1–3 行回复。

**分工边界（为什么第 3 步不能省）**：

| 能力 | `web_render_shot` | `web_render_timeline` |
|---|---|---|
| 单镜 mp4（`build/web-native/<shotId>.mp4`） | ✅ 渲 / 复用 | ✅ 复用已渲镜，缺的当场渲 |
| 落画布节点 + 绑分镜卡（进分镜托盘）+ 版本链 + 首帧封面（评审图只落盘） | ✅ | ❌ 只落最终成片节点（不带 shotRefs） |
| 多镜拼接 + 混音 + 响度校正 + 交付卡 | ❌ | ✅ |
| 适用时机 | 逐镜定稿 / 单镜返工 / 要托盘与版本链 | 全片镜头与音频定稿后的一次拼片交付 |

**返工环**：某镜要改 → `web_write_shot_html` 覆盖同 id → `web_preview_open` 复看 → `web_render_shot` 重渲该镜（版本链 +1）→ `web_render_timeline` 复用其余镜重拼重混并重写交付卡。顺序不要倒：先 `web_render_timeline` 再补 `web_render_shot` 会因 timeline 不写渲染指纹而重渲该镜。

**写 HTML 的规范在分册**：`references/web-native-authoring.md`（§0 是 `data-bind` 正例、
§2 是可抄的过闸骨架、§3.5 是机制镜写镜前检查、§8 是交稿自检十一条）。下面四条只是提要，别拿它当全部：

**写 HTML 的四条硬约束**（预检会逐条拦，别等渲染才发现）：

1. **数字/文案一律 `data-bind`**：`<span data-bind="kpi_value">___</span>` + `dataJson` 里的同名键。
   写死在 HTML 里的数字无法随分镜更新，且 WN-07 会判缺键。`{{token}}` 模板串**永远注入不进去**（直接判红）。
2. **页面不自带外链、不自带音轨**（WN-01 / WN-09）：字体走 `tokens.css` 的 `@font-face`，
   颜色走 `--wn-*` 变量；旁白/BGM 一律由后续 mux 加。
3. **动画只走 CSS `animation`/`@keyframes`**（WN-02）：时间轴必须能被 `getAnimations()` 枚举并 seek，
   `Math.random()` / `Date.now()` / 网络时序一律禁止（测不到 = 不可复现）。
4. **画幅与时长声明在 `body` 上**：`data-canvas="1920x1080"`、`data-shot-seconds="6"`。
   镜时长以分镜为准（决策 I），页面声明是它的落地形态。
