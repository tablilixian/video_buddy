# 站点信息提取与分镜（网站推广片 · 阶段一）

> 配套：流程、审批门禁与工具契约以 `canvas-studio-creation` 为准；本册只给网站推广片在阶段一要用的模板与字段写法。
> 场景骨架总表在 `SKILL.md`；素材获取见 `references/site-assets.md`；逐镜 HTML 见 `references/motion-recipes.md`。

## 1 两阶段落地对照

| 阶段 | 本 skill 要做的事 | 出口 |
|---|---|---|
| 阶段一 · 故事板阶段 | `web_fetch` + `site_probe` 并行抓站点事实与资源清单 → 下载官网图并 `inspect_image` 取品牌色 → `confirm_intent_card`（`route: "web-native"`，`genre` 默认 `"product"`）→ 加载对应体裁壳 → `write_storyboard` 九节 | 拍摄定稿落盘；覆盖层「确认落地」由 Host 路由，审批语义归总纲 |
| 阶段二 · 落地后阶段 | `tts_narration` 旁白先行 → `web_write_shot_html` → `web_render_shot` → `music_generation` → `web_render_timeline` → `media_probe` | 成片 `deliver/final.mp4` + 交付卡 |

- **体裁壳**：按总纲 `clarification.md` §体裁壳互斥判据 裁决——官网素材真实、要展示功能 / 界面 / 能力 ⇒ `genre: "product"` + `product-format-director`（**默认**）；只有官网只有品牌叙事、没有产品功能页才 `genre: "brand"` + `brand-format-director`。不要按「网站推广 = 品牌宣传」的字面直觉选 brand。
- **路线**：意图卡 `route` 明确填 `web-native`，否则工具层不锁路线，后续 `web_write_shot_html` 会被拒收或时长按生成口径算。
- **提问预算**：站点事实能从官网抓到的（定位、能力、数字、网址）不要问用户；只在「时长 / 画幅 / 语言」这类只有用户能定的点上用 `ask_user_choice`，且守总纲的阶段一提问限量。

## 2 站点事实表（抓完先填这张表，再写故事板）

`web_fetch({ url })` 返回 markdown 正文（脚本、样式、隐藏节点已移除）；**同一步调 `site_probe({ url })`** 补静态资源清单与品牌色候选。按下面五项各抄一句，抄不到的标「未提供」：

| 项 | 从哪里读 | 写法约束 |
|---|---|---|
| 品牌名 + 一句话定位 | `site_probe.title` 与 `web_fetch` 的 `<title>`、首屏大标题、副标题 | 用官网原话；画面大字可压缩到 ≤14 字（16:9）/ ≤10 字（9:16），不换卖点 |
| 3–4 个核心能力 | 首页功能段 / 特性卡片；不够再 `web_fetch` 一个功能子页 | 每条 ≤8 字短名 + 一句收益；一镜讲一个 |
| 可核对的数字 | 首页数据条、案例、价格表 | 只抄官网写明的数字与单位；记下出处页；没有就删掉证据镜 |
| CTA 与网址 | 首屏按钮、页脚 | 网址用短域名（如 `example.com`），CTA 用官网按钮原话 |
| 语言 | 官网主语言与投放场景 | 官网中文 → 画面与旁白中文；全球站英文 → 英文；不机械跟对话语言 |

- 只抓「首页 + 最多 1 个关键子页」。`web_search` 只用来补官网查不到、且片子确实需要核对的公开事实（例如公司成立年份）；补不到就标 `pending` 并告知用户，不写进成片数字。
- 不把整页正文读进上下文：抓完立刻落成事实表，后续只用表里的句子。

## 3 品牌视觉 → tokens 映射

`web_fetch` 拿不到 CSS 变量与截图配色；`site_probe.brandColors` 给出 meta / CSS 变量候选，**正式 tokens 仍只认官网图片实测色或用户给的值**：

1. `site_probe({ url })` 拿 `images[]` → `download_image({ url })` 下载官网 logo / 图标 / OG 图（png / jpg / webp / gif / bmp 直链；svg 不收）。
2. PNG 用 `inspect_image({ filePath, mode: "colors", topN: 6 })` 看主色分布，或 `mode: "sample", points: "x,y"` 取某个点的颜色；非 PNG 用 `read_image(file_path=…)` 目测近似。
3. 按用途映射到 `tokens.css`（首次 `web_write_shot_html` 自动生成；要改色就改这份整片共享的 tokens，不在单镜里硬编码）：

| 官网观察 | tokens 变量 | 用法 |
|---|---|---|
| 官网主背景（深色官网 / 浅色官网） | `--wn-color-bg`、`--wn-color-bg-layer` | 页面底色与卡片底色 |
| 正文 / 大标题色 | `--wn-color-fg`、`--wn-color-muted` | 大字用 `--wn-color-fg`，辅助说明用 `--wn-color-muted` |
| logo 主色 / 主按钮色 | `--wn-color-accent` | 按钮、强调字、进度条 |
| 第二强调色（渐变或高亮） | `--wn-color-accent-2` | 数字、高亮块；没有就与 accent 同色 |
| 圆角 / 间距 | `--wn-radius`、`--wn-space-*` | 卡片圆角与版心留白 |

- 色值用 `inspect_image` 读到的近似值即可，不编造「品牌官方色值」；交付前复述里写明「主色取自官网 logo 近似」。
- 字体只用 `var(--wn-font-display)` / `var(--wn-font-body)`；不写系统字体名，不写远程字体。

## 4 分镜模板（`write_storyboard` 字段映射）

九节参数都是 JSON 字符串；短稿（≤60s 且九节 ≤10k 字符）可一笔九节齐传并带 `awaitingLanding: true`。字段级契约查 `canvas-studio-creation/references/tool-contracts.md`，下面只给网站推广片的填法。

### 4.1 `meta` / `creative` / `visual`

```json
{
  "meta": { "genre": "product", "targetDuration": 42, "aspect": "16:9", "audience": "官网访客" },
  "creative": {
    "brief": "把 example.com 的官网内容做成一条推广片：一句话定位 → 首屏 → 三个核心能力 → 一个可核对数字 → CTA",
    "memoryPoint": "看完记住这个网站能替访客做成哪一件事",
    "structure": "T1 陈述型",
    "keyPoints": ["一句话定位", "三个核心能力", "一个官网可核对的数字"]
  },
  "visual": {
    "tokens": [
      { "k": "色彩", "v": "官网主色作 accent，深色底 + 亮字（取自官网 logo 近似）" },
      { "k": "主底策略", "v": "全片固定同一个主底色，用强调色/构图/动效区分段落；不逐镜明暗翻转，反白段落最多在章节边界 1–2 次并配转场" },
      { "k": "光线", "v": "无实拍光线，扁平界面感" },
      { "k": "材质", "v": "官网真实截图 / 站点视频 + 透明 UI 叠层" },
      { "k": "镜头语汇", "v": "整镜缓慢推近 + 遮罩升行 + 卡片错峰点亮" },
      { "k": "节奏", "v": "钩子快、首屏稳、能力段匀速、CTA 收住" }
    ]
  }
}
```

- `meta.targetDuration` 先按分镜各镜时长之和写；代码路线下写故事板时镜长是估算占位，落地后 `tts_narration` 实测回写会同步总时长，所以估算尽量贴近（每镜字数 ÷ 5 字/秒 + 0.7s）。
- `meta.aspect` 与 HTML 的 `data-canvas` 一致：`16:9` ↔ `1920x1080`，`9:16` ↔ `1080x1920`。

### 4.2 `storyboard`（每镜必填 `promptEn` 与 `acceptance`）

```json
{
  "scenes": [
    {
      "id": "S1",
      "title": "定位钩子",
      "shots": [
        {
          "id": "S1-Sh1",
          "duration": 6,
          "frames": 180,
          "camera": "静止 + 文字遮罩升起",
          "visual": "品牌色底，一句话定位分两行升起，品牌名小字在左上",
          "audio": "旁白 + 轻推镜音",
          "narrationRef": "V1",
          "promptEn": "Bold website tagline rising line by line on brand-color background, small brand name top-left",
          "acceptance": ["两行定位文字完整在画幅内", "品牌名可读", "末段画面仍有动作"]
        }
      ]
    }
  ]
}
```

- 每镜的 `acceptance` 写成「观众必须看见什么 / 文字是否溢出 / 末段是否还在动」三条以内，写 HTML 时逐条对照；用到官网视频的镜再加一条「16:9 原片完整可读、主体/界面不被裁掉」；每镜再加一条「t=0 首帧有可见主体/底色（无全黑切点）」。
- 镜 id 用 `S1-Sh1` 这种大小写稳定的写法：`web_write_shot_html`、`tts_narration`、`web_render_shot`、`web_render_timeline` 都按它逐字对齐。

### 4.3 `narration`（旁白只写在这一节）

```json
{
  "lines": [
    { "id": "V1", "text": "（一镜一段：把官网一句话定位压成 30–45 字的口播，动词开头，句号收尾）", "duration": 6, "shotRef": "S1-Sh1" }
  ]
}
```

- 代码路线（audio-first）口径：**网站推广片允许短句**（非知识型体裁，不设 30 字 / 因果 / 字速门禁、不补字凑密度、不阻断落地）；**目标时长是节奏参考**，镜长以 `tts_narration` 实测 + 0.7s 尾自动回写为准。全片一次批量合成、统一一个 `speed`（不要逐句改用 `tts_voiceover`——会造成有的段落快有的段落慢）。
- 故事板里一镜可以有多条 `lines`（同 `shotRef`），但调 `tts_narration` 时**必须合并成一镜一段**（同一 `shotRef` 只出现一次，多句用句号连接）——见 `references/sound-and-delivery.md`。
- 旁白只复述官网事实表里的内容；不写「业内第一」「最好用」这类官网没写的最高级。

### 4.4 `facts` / `assets` / `sound` / `constraints`

- `facts`：官网能核对的事实（定位、能力、数字）各一条，`source` 写官网链接，`status: "verified"`；查不到但片子想说的标 `pending` 并告知用户，不进成片数字。
- `assets`：官网 logo / 图标 / 截图 / 站点视频登记为 `type: "image" | "video"`、`status: "ready"`（用户上传或已下载到画布节点时 `ref.kind: "canvasNode"`），`source: "user"`；还没下载到的先不登记或标 `pending` 并说清缺什么——`pending` 会阻断落地。
- `sound`：`{"bgm":{"bpm":100,"lufs":-16},"sfx":[]}`——网站推广片默认轻电子 / 氛围器乐，BPM 90–110，交付响度归 `web_render_timeline` 自动校正。
- `constraints`：例如「画面文字只用官网原话或压缩」「不生成、不重绘 logo 与界面」「站点视频只播官网素材」。

## 5 文案与版式纪律

| 项 | 16:9（1920×1080） | 9:16（1080×1920） |
|---|---|---|
| 单行大字 | ≤14 字，字号 96–150px | ≤10 字，字号 88–132px |
| 标题行数 | 1–2 行 | 1–2 行（必要时手动换行） |
| 辅助说明 | ≥30px，与主标题拉开层级 | ≥32px |
| 安全边距 | 左右 ≥96px，上下 ≥72px | 左右 ≥72px，上下 ≥140px（避开平台 UI） |
| 卡片 | 单卡宽 ≤1680px，圆角 24px 左右 | 单卡宽 ≤960px，高 ≤1100px |
| 每镜信息点 | 1 个 | 1 个 |

- 竖屏不是把 16:9 裁一刀：重新排版——首屏卡居中、chips 竖排或 2×2、字幕区留空。
- **视频取景（16:9 → 9:16）**：以完整 16:9 原比例画框 / 上下留黑 / 分屏呈现；仅在不切坏主体的前提下轻裁（关键内容可见 ≥80%、放大 ≤1.25×）；禁止超尺寸容器放大局部、负偏移裁切或把 16:9 视频 `object-fit: cover` 塞进竖屏容器。视频是画面主角，占主要视觉面积，不要缩成邮票小卡被大标题压住。
- **主底与版式原型**：全片固定一个主底色；6 镜以上至少轮换 2–3 种版式原型（Hero 大标题 / 数据横幅 / 三栏能力 / 封面墙 / 架构流程 / CTA）；每镜 t=0 至少有底色或主体/标题锚点可见（不要全元素 `opacity:0` 入场造成黑帧）；字幕/CTA 留安全区、不溢出、不重叠。
- 多义词先判语义：英文 `line` 是「一句文案」不是线条；不要把词面字画成贯穿全片的线条母题（母题用字体、构图、色块、转场或声音节拍更稳）。
- 数字与单位拆两个元素各绑一个 `data-bind`；同一 token 可以绑多处（如页眉页脚都绑品牌名）。
- 不在页面里写死正文：每个可见文字都进 `dataJson`，改稿只改数据或文案一次。

## 6 故事板自检（提交前 60 秒）

1. 每镜时长之和约等于 `meta.targetDuration`（节奏参考；定稿后以旁白实测回写为准）；每镜旁白一句一个信息点（短句即可，不必凑 30 字）。
2. 每镜有 `promptEn` 与 `acceptance`；镜 id 全部形如 `S1-Sh1`。
3. `assets` 无 `pending`；缺的素材要么改成不依赖素材的纯排版镜，要么在回复里点名缺什么。
4. `facts` 里的数字都能在官网找到原句；没有的数字镜已删或改成场景镜。
5. 画面文字总字数没超上表；竖屏单独排过版。
6. 片长与画幅和意图卡一致；语言跟官网与投放场景一致。
7. 全片主底色统一（不逐镜明暗翻转）；6 镜以上有 2–3 种版式原型轮换，不是同模板复制。
8. 用到视频的镜：16:9 素材完整可读、放大 ≤1.25×、无超尺寸容器/负偏移/cover 硬裁；视频是画面主角。
9. 每镜 t=0 首帧有可见主体/底色（无全黑切点）；英文多义词未被字面画成线条母题；字幕/CTA 无溢出、无重叠。
