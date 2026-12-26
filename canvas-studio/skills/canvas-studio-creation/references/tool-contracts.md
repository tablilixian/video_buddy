# 工具契约卡（字段级：参数 → 返回 → 下一步）

> **何时读这页**：调用工具前要确认「参数怎么传、会返回什么、下一步接什么」时读对应那一节。
> **为什么不读源码**：真机 session-88feed01（2026-12-15）为查 `tts_narration` 返回什么、`narrations.path`
> 从哪来，花了 **34 分钟、46 次 bash 读 `canvas-studio/src`**，故事板一个字没写。下面这些答案全在这里，
> 创作会话读 `src/` / `lib/` 会被工具层直接拒绝。分册没写的细节，按本页契约先调一次，用工具回执纠错。

## 0 三条调用纪律

1. **按阶段取用**：故事板阶段只看 §1；落地后才看 §2 / §3。不要为了下游工具提前通读。
2. **每个工具的参数都是独立 schema**：`write_storyboard` 的节参数是 **JSON 字符串**（不是对象）；`dataJson` 是对象（也接受它的 JSON 字符串，自动解析）。
3. **契约以工具回执为准**：本页与回执冲突时信回执；回执没写的按本页。
4. **bash 用项目根相对路径**：会话 cwd 就是项目根，不要 `cd` 进 `web-native` 等子目录再 `ls/mv`
   （真机 PTY 下 `cd "<项目>/web-native" && ls` 会 120s 超时；创作会话会被工具层直接拒收）：
   写 `ls -1 web-native`、`mv web-native/s1-sh1 web-native/S1-Sh1`，不要 `cd`。

---

## 1 阶段一 · 意图卡 / 便签 / 故事板

### 1.1 `confirm_intent_card`（需求澄清唯一闸口）

| 参数 | 必填 | 形态 |
|---|---|---|
| `fields` | 是 | JSON 字符串：字段数组，每项 `{key,label,value,source,reason?,confidence?,kind?,options?}`；1–16 项、key 唯一；`source` ∈ explicit/inferred/conflict/needsUser/defaults；`kind` ∈ choice/text/readonly。**知识型必带 `memoryPoint` / `structure` / `keyPoints` 三项**（值为字符串，`keyPoints` 写在一项里用顿号分隔） |
| `question` | 否 | 卡片标题（缺省「请核对本次制作的意图与假设」） |
| `route` | **强烈建议填** | 三选一：`web-native`（逐镜 HTML）、`canvas`（H3 逐镜生成）或 `mixed`（两者逐镜混排）。填了路线工具层才按它拒另一条路的工具；写否定句（如「不走 web-native」）按未声明处理 |

- 返回：`text`（意图卡 JSON / 默认值说明 + 路线锁定行）。
- 下一步：**立即 `write_storyboard`**（见 1.3），不要再读下游分册。
- 知识型（科普 / 讲解 / 原理 / 机制）：`fields` 必带 `memoryPoint` / `structure`（T1–T6，编号+规范名）/ `keyPoints` 三字段，并先加载 `explainer-format-director` 完成定向。

### 1.2 `write_note`（过程便签）

| 参数 | 必填 | 形态 |
|---|---|---|
| `title` | 是 | 短标题（≤20 字） |
| `text` | 是 | Markdown 风格纯文本；不许占位载荷 |
| `anchorNodeId` / `sourceIds` | 否 | 挂靠的节点 id |

- 返回：`text`（含便签节点 id）。每次调用新建一张，不覆盖旧便签。
- 用途：阶段收尾把「本轮做了什么 / 假设与风险」摊给用户看。

### 1.3 `write_storyboard`（拍摄定稿，唯一写入口）

所有节参数都是 **JSON 字符串**；**分节合并**（传了的替换、没传的保留）。短稿（≤60s 且九节 ≤10k 字符）
允许一笔九节齐传 + `awaitingLanding:true`。

| 参数 | 形态（JSON 字符串内容） |
|---|---|
| `title` | 片名（普通字符串） |
| `meta` | `{"genre":"科普短片","targetDuration":15,"aspect":"16:9","audience":"大众"}` |
| `creative` | `{"brief":"一句话意图（季节/时间/地域前提也写这里）","memoryPoint":"看完记住哪一件事","structure":"T4 原理拆解型","keyPoints":["要点1","要点2","要点3"]}`（后三项为知识型信息骨架，≤15s 至少 2 条要点，>15s 至少 3 条、最多 5 条） |
| `visual` | `{"tokens":[{"k":"色彩","v":"…"},{"k":"光线","v":"…"},{"k":"材质","v":"…"},{"k":"镜头语汇","v":"…"},{"k":"节奏","v":"…"}]}` |
| `storyboard` | `{"scenes":[{"id":"S1","title":"开场","shots":[{"id":"S1-Sh1","duration":8,"frames":240,"camera":"缓慢推近","visual":"…","audio":"…","narrationRef":"V1","promptEn":"…","acceptance":["观众必须看见什么","几何是否成立"]}]}]}` |
| `narration` | `{"lines":[{"id":"V1","text":"…","duration":7,"shotRef":"S1-Sh1"}]}`（旁白只在这里写一次） |
| `characters` | `[{"id":"C1","label":"ROLE A","name":"…","tags":["…"],"profile":{"temperament":"…","face":"…","costume":"…"},"palette":{"base":"…","accent":"…"},"appearsIn":["S1"],"gen":{"lockedPrompt":"…","negativePrompt":"…"}}]`（`gen.lockedPrompt` 必填） |
| `sound` | `{"bgm":{"bpm":60,"lufs":-16,"sidechain":"…"},"sfx":[]}` |
| `facts` | `{"facts":[{"claim":"…","source":"https://…","status":"verified"}]}`（搜不到标 `pending`，不虚构） |
| `assets` | **裸数组**：`[{"name":"…","type":"image|video|audio|text","status":"ready|pending|waived","ref":{"kind":"canvasNode|file","id":"…"},"neededBy":["S1-Sh1"],"source":"generated|user|library|stock"}]`（`pending` 会阻断落地） |
| `constraints` | **裸数组**：`["每个 shot prompt 只保留一个 camera motion 动词"]` |
| `awaitingLanding` | 布尔的普通参数（不是 JSON 字符串）：**收尾笔必传 `true`**；中间笔不传 |
| `baseRevision` | 数字：填**上一笔回执里的 `revision=`**（CAS 乐观写回）；首笔不传 |
| `mode` / `patch` | 落地后改分镜才用 `mode:"patch"` + `patch:"{…}"`；规划期不要传 |

最小示例（15s 科普、两镜、短稿一笔写完）：

```json
write_storyboard({
  "title": "为什么冰块里会有气泡",
  "meta": "{\"genre\":\"科普短片\",\"targetDuration\":15,\"aspect\":\"16:9\",\"audience\":\"大众\"}",
  "creative": "{\"brief\":\"用微观动画解释水结冰时气泡被冰晶前沿封进冰里的过程\",\"memoryPoint\":\"气泡是水里的空气被冰晶挤出来封进冰里的，不是冰里长出的气\",\"structure\":\"T4 原理拆解型\",\"keyPoints\":[\"水里溶着空气\",\"冰晶前沿把空气挤走\",\"气泡被前进的冰面封住\"]}",
  "visual": "{\"tokens\":[{\"k\":\"色彩\",\"v\":\"冰蓝底 + 深蓝文字\"},{\"k\":\"光线\",\"v\":\"冷白散射柔光\"},{\"k\":\"材质\",\"v\":\"透明水体与冰晶\"},{\"k\":\"镜头语汇\",\"v\":\"正视剖面固定机位\"},{\"k\":\"节奏\",\"v\":\"舒缓匀速\"}]}",
  "storyboard": "{\"scenes\":[{\"id\":\"S1\",\"title\":\"气泡的来历\",\"shots\":[{\"id\":\"S1-Sh1\",\"duration\":8,\"frames\":240,\"camera\":\"缓慢推近\",\"visual\":\"水中溶解的气体分子随冰晶前沿推进被推向未冻结的水\",\"audio\":\"水流环境音\",\"narrationRef\":\"V1\",\"promptEn\":\"Microscopic cross-section: dissolved gas molecules pushed ahead of the advancing ice front\",\"acceptance\":[\"冰晶前沿在画面内推进\",\"气体分子被推向未冻结水\"]},{\"id\":\"S1-Sh2\",\"duration\":7,\"frames\":210,\"camera\":\"固定\",\"visual\":\"气体聚成气泡被前进的冰面封进冰里\",\"audio\":\"轻微气泡声\",\"narrationRef\":\"V2\",\"promptEn\":\"Gas molecules coalesce into bubbles trapped by the ice front\",\"acceptance\":[\"气泡形成并被冰面封住\"]}]}]}",
  "narration": "{\"lines\":[{\"id\":\"V1\",\"text\":\"水里其实溶着空气。\",\"duration\":2.5,\"shotRef\":\"S1-Sh1\"},{\"id\":\"V2\",\"text\":\"结冰时冰晶前沿把空气挤走。\",\"duration\":2.5,\"shotRef\":\"S1-Sh1\"},{\"id\":\"V3\",\"text\":\"所以空气聚成气泡，被冰面封住。\",\"duration\":3,\"shotRef\":\"S1-Sh2\"}]}",
  "sound": "{\"bgm\":{\"bpm\":60,\"lufs\":-16},\"sfx\":[]}",
  "facts": "{\"facts\":[{\"claim\":\"水结冰时溶解气体被生长中的冰晶前沿排斥\",\"source\":\"https://en.wikipedia.org/wiki/Ice\",\"status\":\"verified\"}]}",
  "assets": "[]",
  "constraints": "[\"每镜只保留一个 camera motion 动词\"]",
  "awaitingLanding": true
})
```

- 返回：`text` —— 落盘结果 + **`revision=N`**（下一笔 `baseRevision=N`）+ 落地状态 / 阻断项清单。
- 落地门禁：`write_storyboard` 只落盘、**不会自动落地**；阻断项清零且 `awaitingLanding:true` 时 Host 结束本回合，等用户在覆盖层点「确认落地」，**不要重试**（画布出现分镜卡 = 用户已确认落地）。
- 阻断项常见来源：`assets` 里有 `status:"pending"`、总时长与 `meta.targetDuration` 不符、分镜缺 `promptEn`/`acceptance`、旁白缺 `shotRef`。
- **内容密度体检**（按路线两套口径，确定性计数）：回执单列「内容密度体检 N 条」+ **「信息覆盖表」**，点名到节。
  - **代码路线（audio-first 2026-12-17）**：按预计镜长（字数 ÷ 5.0 字/秒 + 0.7s 尾）逐镜给出「旁白 N 字 ≈ 音频 Xs → 预计镜长 Ys · 因果句 N ← 偏薄（需 ≥30 字，还差 N 字）」；判据（**仅知识型**）= 每镜 ≥30 字、整片 ≥4.0 字/秒、每镜 ≥1 句因果/转折、要点词面覆盖 ≥35%。**§03 薄旁白（知识型：<30 字且计划镜长 ≥4s）进阻断项、阻断落地**（按「还差 N 字」一次补齐，可多镜一起补）；**非知识型（网站/品牌/社媒/UGC）只显示估算、不设下限、不阻断**；计划镜长 <4s 的短钩子/转场镜只提示不阻断；§00 骨架（`memoryPoint`/`structure`/`keyPoints`）与 §04 `acceptance` 仅知识型片检查、只提示不阻断。
  - **生成路线 / 开关回退（窗口口径）**：逐镜「字数 / 窗口 / 建议区间 / 利用率 / 因果句」、要点词面覆盖 ≥25%、全片 ≥2 字/秒；全部只提示不阻断。
  - 这只是确定性代码计数：按覆盖表把缺的镜一次补齐再交付（可一次补多镜），不要读回全文反复自评；好不好由覆盖层用户裁决。

---

## 2 阶段二 · web-native 逐镜 HTML（仅 `route=web-native`）

链路（CV-529 + audio-first 2026-12-17）：`write_storyboard`（已落地）→ **`tts_narration` 旁白先行（一镜一段 `shotRef` 合成——同镜多句合并成一条 `text`，同一 `shotRef` 只出现一次；实测时长自动写回故事板镜长/帧数/§03 `duration`）** → `web_write_shot_html`（缺省取故事板当前镜长）→ `web_preview_open`（三帧）→ `web_render_shot`（逐镜 `high`，**必做**）→ `music_generation`（BGM）→ `web_render_timeline`（一次拼片混音交付）。`web_render_shot` 负责落画布节点 / 绑分镜卡（分镜托盘里的逐镜片段来自这一步）/ 版本链 / 首帧封面（抽帧评审拼版图/评审大图只落盘、不落画布）；`web_render_timeline` 只复用或补渲并拼成片、写交付卡，**不把逐镜 mp4 落画布或绑托盘** —— 不要跳过 `web_render_shot` 直接 timeline。

### 2.1 `web_write_shot_html`

| 参数 | 必填 | 说明 |
|---|---|---|
| `shotId` | 是 | 只允许 `[A-Za-z0-9_-]{1,64}`；**改稿覆盖写同一个 id**（与故事板镜 id 对齐，如 `S1-Sh1`） |
| `html` | 与 `template` 二选一 | 整份 HTML（含 `<!DOCTYPE html>`）；骨架照抄 `web-native-authoring.md` §2。**不接受 `@file:` 文件引用**（不解析、直接拒收）；套用固定场景镜先核对题材匹配，命中改传 `template` |
| `template` | 与 `html` 二选一 | 固定场景镜（fixed scene）名 `ev-<slug>`（白名单 `code-video-3d-templates/catalog.json`；先 `list-web-templates.mjs --kind 3d --keyword <题材>` 选型并核对 `topicMatch`/`notFor`/`sceneBeats`，**题材不匹配不要硬套，改自写或不用**）。Host 读取固定场景、按故事板当前镜长写 `body[data-shot-seconds]`、走同一套预检并回执逐条结果。**与 `html`/`script`/`dataJson` 互斥**；首轮画幅固定 1920×1080（传其它 `width`/`height` 拒收）；固定场景无 `data-bind`（WN-07 warning 预期），**不要读整份 HTML、不要 `cp`、不要传 `script`**；只做 `data-shot-seconds` 等比映射，不是可换题通用模板 |
| `dataJson` | 否 | 对象（也接受其 JSON 字符串）：与页面 `data-bind` 一一对应（只放字符串/数字/布尔；嵌套按 `a.b` 路径）；**与 `template` 互斥** |
| `script` | 否 | 仅自写 3D 镜：纯 JS，暴露 `window.__wn3d = { buildReady, renderAt(t) }`；**与 `template` 互斥** |
| `patch` | 否（改稿首选） | 局部补丁数组 `[{ find, replace, all? }]`：只改**已有** HTML 的几处，不必重传整份。每条按顺序在上一条结果上替换；`find` 缺省必须**恰好命中 1 处**（0 处或 >1 处整批不落盘并点名第几条），`all:true` 才全部替换；`replace` 传空串即删除。**与 `html` / `template` / `script` 互斥**，可与 `dataJson` / `shotSeconds` 同传；补丁后照常跑 WN 预检 / 绑定摘要 / 写入台账（**替代 `bash`/`sed -i`/`edit` 直改 `web-native/<shotId>/index.html`**） |
| `shotSeconds` / `width` / `height` / `fps` | 否 | 画幅/时长/帧率（`shotSeconds` 缺省优先取故事板该镜当前时长（audio-first 下是 TTS 实测回写后的权威值），再退页面 `data-shot-seconds`；**已实测镜忽略显式传入**（按故事板锁定值写入，页面 `data-shot-seconds` 一并改回）；未实测镜与故事板当前镜长不同时按传入值写入并给 `ℹ` 提示；帧率缺省 30fps）。`template` 模式下 `shotSeconds` 同样缺省取故事板当前镜长并写入固定场景页 |

示例（固定场景镜）：`web_write_shot_html({ shotId: "S1-Sh1", template: "ev-kurzgesagt-cosmos" })` —— 只传 `shotId` + `template`（+ 必要时 `shotSeconds`），题材须命中 `topicMatch` 且不踩 `notFor`。

- 落点：`<项目目录>/web-native/<shotId>/index.html`（+ `data.json`、自动生成 `tokens.css` 与随包字体）。
- 返回：`text`（预检逐条 + 绑定摘要 + 下一步）。**预检不过也会写入**：按回执点名的 WN 规则改 HTML 再写一次。
  `template` 模式回执额外给「固定场景镜：`ev-<slug>`（来源：上游 slug @ commit · 中文名）」「最终 data-shot-seconds：Ns（页内 renderAt 按它等比映射）」
  「题材匹配检查：适用 topicMatch；不适用 notFor；场景分段 sceneBeats。题材不匹配不要硬套——改自写或不用」与逐条预检摘要；
  **预期只有 WN-07 warning，WN-02/WN-10 必须 PASS**。
- 写入前拒收（不落盘、不产生半截页面）：非白名单/非法固定场景名（含 `../` 路径）、`template` 与 `html`/`script`/`dataJson` 同传、
  `@file:` 开头、缺 `html`/`template`、`template` 模式传非 1920×1080 画幅。按回执点名的冲突/修法改参数重调即可。
  固定场景边界（无 `data-bind`、剧情与英文标签写死、只改镜长等比映射、不是通用模板）见 `code-video-3d-templates/README.md`。
- 可用的 `tokens.css` 变量（只用这些，禁系统字体名/远程字体）：
  `--wn-color-bg` `--wn-color-bg-layer` `--wn-color-fg` `--wn-color-accent` `--wn-color-accent-2` `--wn-color-muted`
  `--wn-font-display` `--wn-font-body` `--wn-radius` `--wn-space-1`…`--wn-space-6` `--wn-shadow` `--wn-ease` `--wn-motion-unit`
- 预检规则（error 级会拒渲）：WN-01 无网络引用 · WN-02 动画可枚举/零不确定源 · WN-03 字体就绪 ·
  WN-04 本地资产齐全 · WN-05 画幅合法（`body[data-canvas="1920x1080"]`）· WN-06 时长覆盖（finite 动画 ≥ 镜长 60%）·
  WN-07 变量绑定完备 · WN-08 seek 幂等 · WN-09 无音轨 · WN-10 3D 脚本契约。
  质量 warning：WN-11 SVG 表现属性里不用 `var()` · WN-12 `svg` 内不留 html 元素 · WN-13 虚线周期=线长 · WN-14 机制镜几何自洽。
- 必须：非 3D 镜**零 `<script>`**；文案/数字全走 `data-bind` + `dataJson`；页面零音频；`overflow:hidden`。

### 2.2 `web_preview_open`

参数：`shotId`（必填）、`atFrame` / `width` / `height`（可选）。
返回：`text`（预览地址 + 画幅 + 该镜 data.json 状态 + 注入自检 + **三帧静帧 PNG 绝对路径（0 / 中段 / 末段前，`read_image` 直接看）+ 首帧有效像素自检**）。不产生 mp4（也不触发版本链），约 2–3s；改完 HTML 重新 `web_write_shot_html` 再 `web_preview_open` 看新三帧。
**预览阶段一律用它**，不要用 `draft` 渲染代替预览；确认构图后定稿直接 `web_render_shot({ shotId, quality: "high" })`（缺省就是 high）。

### 2.3 `web_render_shot`

参数：`shotId`（必填，须与故事板逐字一致）；`quality` = `draft`（1x 采集 + crf23）/ `standard`（2x 采集 + crf23）/ `high`（2x 采集超采样 + crf18 交付，缺省）——**成片尺寸按项目输出规格（创建页画幅+清晰度），三档只差采集/编码质量，不会把 1080P 变 4K**；
`shotSeconds` / `width` / `height` / `fps`（`width`/`height` 只是设计画布，不是成片分辨率；**已实测镜忽略显式 `shotSeconds`**，以故事板锁定值为准；未实测镜与故事板镜长不同时按传入值渲染并给 `ℹ` 提示）；`withCover` / `withSnapshot`（缺省 true）；`force`（源码未变也重渲）。

- **定稿一次到位**：预览构图用 `web_preview_open`；定稿直接缺省 `high` 渲一次（回执自带抽帧评审拼版图，可 `read_image` 核对 acceptance：只读观察、不据此重渲）。
  **不要「先 draft 再 high」**（session-3db418cc 3 镜多渲 5 次 draft 白花约 2.5 分钟）。
- 盘上已有旧镜：尺寸/帧率不符合项目输出规格的会自动按规格重渲；符合规格且源文件未变的复用（不必逐镜再调 `web_render_shot high`）。
返回：`text`（预检结果 / 帧数 / 时长真值 / 产物路径 / 编码分辨率 / 码率 / 路线标注 / **首帧自检 + 首帧图路径**）。
产物：`<项目目录>/build/web-native/<shotId>.mp4`。**每档只渲一次**：草稿看过就直奔 `high`；预检有 error 不启动渲染。
- **它同时负责「这一镜进画布」**：渲完自动落画布节点 + 绑对应分镜卡（分镜托盘可见）+ 写版本链（取代旧成片）+ 首帧封面（抽帧评审拼版图/评审大图只落盘给 agent 核对 acceptance：只读观察、不据此重渲，不落画布）；`web_render_timeline` 不产生这些。逐镜定稿渲染不能跳过（跳过 ⇒ 托盘空、无逐镜节点/版本链）。
- **顺序**：逐镜 `web_render_shot` → 音频定稿 → `web_render_timeline`；不要反过来补 shot（timeline 不写渲染指纹，后补 `web_render_shot` 会重渲该镜）。

---

## 3 阶段三 · 旁白 / 配乐 / 成片（web-native 混音）

### 3.1 `tts_narration`（多段旁白一次合成 + 算帧）

| 参数 | 必填 | 说明 |
|---|---|---|
| `lines` | 是 | 1–12 段；每项 `{text, gapSeconds?, instructPrompt?, shotRef?}`；**一镜一段：每项对应一个镜并写 `shotRef`**（镜 id 如 `S1-Sh1`）；**同一 `shotRef` 只能出现一次**——同镜多句合并成一条 `text`（句号连接），不要一句一条（`web_render_timeline.narrations` 同一镜只能一段；一句一条会让分镜托盘残留大量废音频、镜长被反复回写，session-603d7fe5 因此把 23 句返工成 8 段）；**全片一次调用、统一语速**：多段旁白不要逐句改用 `tts_voiceover` 或逐段调速（各段语速不一致会有的段落快有的段落慢） |
| `fps` | 是 | 24/25/30/60，必须与成片一致 |
| `voice` | 否 | `{instructPrompt?, refaudio?}`；`refaudio` 是音色锚（`lib:<音色id>` / `@ref[音频节点标题]` / 节点 id）；不给则第一段当锚 |
| `startFrame` | 否 | 第一段起始帧（缺省 0） |
| `gapSeconds` | 否 | 全局段间隔（秒） |
| `speed` / `pitchSemitones` | 否 | 0.5–2.0 / -12~+12；`speed` 全片只定一个（别逐段调） |
| `maxSeconds` | 否 | 合成前预算上限（秒）；缺省取交付目标时长，两者都有取更严。**生成路线 / `strictDuration:true` / `CANVAS_STUDIO_AUDIO_FIRST=0`**：估算超 15% 直接拒收且不合成；**代码路线 audio-first**：只给 `ℹ` 提示、不拒收（镜长与目标随实测走） |
| `audition` | 否 | 试音模式（故事板阶段用，2026-12-26）：`true` 时只合成 1 句代表台词（`lines` 必须 1 段），不绑镜、不回写镜长、不改 §03、不走预算/拆批台账；回执给实测时长 / 等效字每秒 / 建议 speed（传 `maxSeconds` 时）。确认音色与语速后再一次批量合成全片 |

**返回（`NarrationToolResult`，没有 `path` 字段！）**：

```
{
  anchorNodeId, anchorSource: "given"|"first-line", fps,
  clips: [{ index, nodeId, url, duration, startFrame, endFrame, text }],
  voiceOver: [{ src, startFrame }],      // 旁白帧级排期参考；web-native 用 web_render_timeline.narrations
  totalFrames, estimatedSeconds, estimatedCharsPerSecond,
  charsPerSecondSource: "default"|"measured", cacheHits, warnings: string[]
}
```

- **要本地绝对路径（`web_render_timeline.narrations[].path`）**：音频落盘在
  `<项目目录>/assets/<nodeId>.mp3` —— 文件名就是 `clips[i].nodeId`，`<项目目录>` 就是会话 cwd。
  例：`clips[0].nodeId = "4445595b-…"` ⇒ `/…/projects/<项目名>/assets/4445595b-….mp3`。
  （`clips[].url` 是同源 URL `/canvas-studio/assets/<projectId>/<nodeId>.mp3`，**不能**直接当 `path` 传。）
- 同批同文本+音色+镜位命中缓存 → 复用旧节点（`cacheHits`），不重复扣额度。
- **按路线定稿（2026-12-22 重写）**：本工具会真合成、花额度，调用前按所属路线把台词一次定稿。
  - **代码路线 audio-first（默认）**：不按镜窗口拦截；只对 >60 字（偏长，不拦截）与 <8 字（知识点太薄）提示；总时长预算估算超出只给中性 `ℹ` 提示（不拒收、不阻断，镜长与目标随实测同步）。旁白密度门禁（30 字 / 因果 / 字速）只对知识型执行；网站 / 品牌 / 社媒 / UGC 等短句体裁允许短句、不补字凑密度。
    **带 `shotRef` 合成后按实测秒数 + 0.7s 尾长（按 `fps` 帧向上取整）无条件自动写回**故事板 `shot.duration` / `shot.frames` / §03 旁白句 `duration`，并同步镜页 `data-shot-seconds`；回执给写回明细（计划 → 实测 + 尾）与 amendments；过短 <1.5s / 过长 >20s 只告警。**因此代码路线应在 `web_write_shot_html` 之前先跑本工具**（W0 旁白先行），再用回写后的镜长写页面。
  - **生成路线 / `strictDuration:true` / `CANVAS_STUDIO_AUDIO_FIRST=0` 回退**：按每镜窗口 + 预算预检语速（本项目实测字/秒，无样本约 5 字/秒）；超窗或超预算 15% 合成前拒收（**0 额度**，回执告诉「最多约 N 字」），按它改完一次定稿；**不要先合短稿再扩写重配**（session-3db418cc 先 52 字 → 扩 95 字被拒 → 缩 73 字重配，多花 95 秒 + 一轮）；实测 ±15% 且 ≤20s 内才回写镜长。
  - **本地 TTS 兜底（2026-12-17）**：远端 TTS 失败（网络 / 生成服务 / 无码错误）会自动切本地 TTS（先 edge 本地 OpenAI 兼容服务 `CANVAS_STUDIO_LOCAL_TTS_URL`，再 macOS `say`），回执带 warnings 与 `localTts` 标记；账单类错误（CS-BILL-*）不兜底、直接报错。**不要用 bash 自己调 TTS / say / edge-tts 绕过本工具**（那样不走额度、缓存与写回）。
- **一镜一段（2026-12-22）**：`lines` 按镜给——同一 `shotRef` 只出现一次，同镜多句合并成一条 `text`（句号连接）；`web_render_timeline.narrations` 同一镜只能一段，分句合成会在分镜托盘留下多段废音频、镜长被反复回写（session-603d7fe5：23 句返工成 8 段，多花约 14 分钟）。
- 下一步：把 `narrations: [{ path, shotId }]` 传给 `web_render_timeline`。
- **故事板阶段试音（2026-12-26）**：故事板落地后、W0 批量前，可先 `tts_narration({ audition: true, lines: [{ text: "首镜或最长镜台词" }], fps, voice: { instructPrompt, refaudio? }, maxSeconds: 目标镜长或总时长 })` 合成 1 句试听：回执给实测时长 / 等效字每秒 / 建议 speed，不绑镜、不回写镜长、不改 §03。确认音色与语速后再一次 `tts_narration` 批量合成全片（镜长仍按实测 + 0.7s 尾自动回写）。代码路线下无 `shotRefs` 的 `tts_voiceover` 会被拒收（单镜补丁传 `shotRefs`，替换旧条传 `replaces`）。

### 3.2 `music_generation`（可选 BGM）

参数：`prompt`（必填：情绪/风格/乐器/节奏/速度）；`duration`（秒）或 `filmDuration` + `durationMargin`（缺省 1.3）；`lyrics`（纯器乐留空）。
返回：`{ url, filename, nodeId, duration, declaredDuration, lyrics, attempts, variants }`。
`bgmPath` 取法同 3.1：`<项目目录>/assets/<nodeId>.mp3`。
BGM 太长先裁短（`cut_audio`，见 3.4），再用裁后节点的 `nodeId` 拼 `bgmPath`。

### 3.3 `web_render_timeline`（拼片 + 混音 + 响度校正 + 交付，唯一成片出口）

| 参数 | 必填 | 说明 |
|---|---|---|
| `shotIds` | 是 | 按播放顺序的镜 id（≥1） |
| `quality` | 否 | `high`(缺省) / `standard` / `draft`；只控采集倍率/编码质量，成片尺寸始终按项目输出规格（创建页画幅+清晰度）；盘上尺寸或帧率不符规格的旧镜自动重渲，符合规格的复用 |
| `fps` | 否 | 缺省 30，必须与各镜一致 |
| `narrations` | 否 | `[{ path, shotId }]`：逐镜旁白；**同一镜只能一段**；`shotId` 必须在 `shotIds` 里；`path` 必须存在（绝对路径） |
| `narrationPath` | 否 | 单文件旁白绝对路径；与 `narrations` **互斥** |
| `bgmPath` / `bgmVolume` | 否 | BGM 绝对路径 / 混音比（缺省 0.35，不是响度旋钮） |
| `subtitles` | 否 | 成片硬字幕数组 `[{ start, end, zh?, en?, text? }]`（秒；`text` 是 `zh` 简写，与 `subtitle_burn` 同格式）。拼片/混音完成后**一次** veryfast 重编码烧入（按项目输出规格），交付即带字幕版；**不要**另调 `subtitle_burn` 烧整片，更不要分镜烧字幕再 `compose_video` |
| `outputName` | 否 | 缺省 `timeline-<镜数>shots.mp4`（落 `<项目目录>/build/web-native/`） |
| `force` | 否 | 缺省 `false`。镜片 / 旁白 / BGM / 字幕 / 参数与上次成片完全一致时直接返回上次交付摘要（0 耗时、不重跑 concat/混音/烧字幕）；确需重拼传 `true` |

返回：`text`（逐镜时长 / 总和 / 成片 ffprobe 真值 / 差几帧 / 分辨率 / 帧率 / 混音与响度三行 / 交付卡）。
混音后自动校正到 −16 LUFS / 真峰目标 −2 dBTP（交付闸 −1.5 dBTP）；**不要手写 ffmpeg 拼片或混音**。

- **定稿后只调一次**：旁白定稿（3.1）、BGM 定长（3.2/3.4）、镜头 HTML 与渲染定稿后再拼一次；
  `bgmVolume` 是创作比例、响度由工具自动校正，不要为试响度反复混（session-3db418cc 调 4 次 timeline）。
- **内容没变不重拼**：镜片 / 旁白 / BGM / 字幕 / 参数与上次成片一致 ⇒ 0 耗时返回上次摘要（`force: true` 强制重拼）；
  只改了 `build/PROGRESS.md`「已知未决」⇒ 只刷新交付卡（不重拼）。未决项统一写 `build/PROGRESS.md` 的「## 已知未决」（根目录写法兼容读，权威落点仍是 `build/PROGRESS.md`）。
- **成片已实测，无需再 `media_probe`**：回执已给出 `deliver/final.mp4` 的时长 / 分辨率 / 响度 / 真峰（W6 已并入 W5 回执）；不要逐个探中间 mp3 / 未混音 timeline / 旧混音件。
- **成片节点去重**：重复交付复用/更新同一个 `videoRoute: { route: "web-native", scope: "film" }` 画布节点（不新增副本）。
- **不落逐镜节点 / 不绑托盘**：timeline 内部渲染或复用的逐镜 mp4 只落 `build/web-native/<shotId>.mp4`，画布上只有最终成片节点（无 shotRefs）；逐镜片段要进分镜托盘须先逐镜 `web_render_shot`。
- **BGM 尽量与成片等长**（按成片目标 / 真值生成）：CV-529 起超长 BGM 会在 mux 里自动截到成片长度并告警（淡出按成片末尾算），混后实测成片时长、偏差 >0.25s 进交付 blocker；要保留原曲尾部衰减就先用 `cut_audio` 裁到成片时长再传 `bgmPath`。
- **复用**：逐镜 `web_render_shot` 渲过的镜会被 timeline 复用（不重渲）；`index.html` / `data.json` / `tokens.css` 任一改过才重渲。字幕烧录按「源片文件戳 + 字幕 cues + 画幅」指纹缓存，命中直接复用 `-sub.mp4`。

### 3.4 `cut_audio`（BGM 超长时裁短）

| 参数 | 必填 | 说明 |
|---|---|---|
| `audio` | 是 | 画布音频/视频节点 **id 本身**（如 `2b97416c-…`；**不要**加 `.mp3` / `local:` / `assets/` 前缀）、`@ref[节点标题]`，或纯资产文件名 `<nodeId>.mp3` |
| `start` | 是 | 起点（秒，含） |
| `end` | 是 | 终点（秒，不含；超源长自动截到末尾并给 warnings） |

返回：`url` / `nodeId`（新音频节点）/ `duration` / `start` / `end` / `warnings?`。
裁后路径 = `<项目目录>/assets/<nodeId>.mp3`，可直接作 `web_render_timeline` 的 `bgmPath`。

---

## 4 高频疑问 → 字段位置（别再猜 / 别再翻源码）

| 疑问 | 答案 |
|---|---|
| `web_render_timeline` 的 `narrations.path` 用什么 | `tts_narration` 回执 `clips[i].nodeId` → `<项目目录>/assets/<nodeId>.mp3`（不是 `clips[].url`，不是 `voiceOver[].src`） |
| `tts_narration` 返回里为什么没有 path | 只有 `nodeId` / `url`；本地路径按上一条公式拼（节点 id = 文件名） |
| `bgmPath` 用什么 | `music_generation` 回执 `nodeId` → `<项目目录>/assets/<nodeId>.mp3` |
| 镜 id 怎么写 | 故事板 `04_storyboard.scenes[].shots[].id` 原样（如 `S1-Sh1`，大小写敏感）；大小写不符或不在故事板里会被工具直接拒收并给出正确镜号 |
| 画幅 / 帧数写在哪 | HTML 的 `body[data-canvas="1920x1080"]` 与 `body[data-shot-seconds]` |
| 页面文案为什么不能被预检拦 | 每个文案/数字都要 `data-bind="token"` + `web_write_shot_html` 的 `dataJson` 键名一致 |
| 写故事板回执的 `revision` 用在哪 | 下一笔 `write_storyboard` 的 `baseRevision` |
| 意图卡路线值 | `confirm_intent_card` 的 `route`：`web-native` / `canvas` / `mixed` |

## 5 常见错误 → 修法

| 回执 / 现象 | 修法 |
|---|---|
| `narrations 的 shotId ... 不在 shotIds 里` | `shotId` 必须是本次 `shotIds` 里的原样字符串 |
| `旁白文件不存在：…` | 用 `<项目目录>/assets/<nodeId>.mp3` 绝对路径；先 `ls <项目目录>/assets` 确认文件名 |
| `narrationPath 与 narrations 互斥` | 逐镜旁白只传 `narrations`，删掉 `narrationPath` |
| 预检 WN-02 / WN-06 失败 | 删 `rAF` / `setInterval` / `Math.random` / `Date.now`；动画改纯 CSS `@keyframes`，finite 动画撑到镜长 60% |
| 预检 WN-07 失败 | 每个 `data-bind` 键都在 `dataJson` 里有值；不留 `{{token}}`；不写死正文 |
| 预检 WN-09 失败 | 页面里删掉 `<audio>` / `AudioContext` / 带音轨 `<video>`；声音只走 `web_render_timeline` |
| 写故事板被拒「有阻断项」 | 清 `assets` 的 `pending`（备齐改 `ready`，不要的改 `waived`）；补齐 `promptEn`；总时长对齐 `meta.targetDuration` |
| `shotId` 大小写不一致 / 不在已落地故事板里 | 逐字用回执点名的故事板镜号（如 `S1-Sh1` 不是 `s1-sh1`）；不要先落小写目录再改名（改名走相对路径，不要 `cd` 进子目录） |
| `cut_audio` 报「未知类型：<id> 不在可裁范围」或「没有可引用的节点」 | `audio` 传画布节点 **id 本身**（不带 `.mp3` / `local:` / `assets/` 前缀）；节点不存在时才用纯文件名 `<nodeId>.mp3` |
| `cd "<项目>/web-native" && ls/mv` 超时 120s | 不要 cd 进子目录：用相对路径 `ls -1 web-native`、`mv web-native/s1-sh1 web-native/S1-Sh1`（创作会话会被工具层拒收） |
