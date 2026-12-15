# CompositionManifest 契约（组装必读）

## 首轮必读速查表（组装前先读；真机返工八成出在这四条）

| 坑 | 规则 | 报错时怎么改（**不要去读源码**） |
| --- | --- | --- |
| z-order | `tracks` **数组靠后 = 更上层**；全屏 image/video 轨排在内容轨之后会盖住文字 | 把全屏媒体轨移到数组最前，或给它加 `box` 限定局部区域；**补字幕卡只会新增更多被盖配对，不是解法** |
| sourceRect | `{x,y,w,h}` 是**百分比 0–100**；`x+w≤100` 且 `y+h≤100`，负值 / 零尺寸 / 非数值硬失败 | 报错给的是当前 `x+w / y+h`：缩小 `w/h`，或把 `x/y` 左移上移；别去改画布尺寸 |
| 轨道 id | 全 manifest 唯一；video / image 轨 `id` = 画布节点 id（`list_shots` / `list_references` 取），纯呈现轨用本地唯一 id | 给重复的那条轨换唯一 id，不要删轨、不要改 type |
| box × animate | 轨有 `box` 时位置已由它决定，`animate.from/to` 与 `exit.to` **不得含 x/y**；scale / rotation / opacity 可留 | 删掉 from / to 里的 x/y 键；需要位移改走别的运动字段 |

**校验在宿主侧**：这四类由 `validateManifest` 与 manifest lint 检查，**不在 `assets/manifest-builder.mjs` 里**。
报错已经给修法，就按提示改那一条轨，**不要 bash sed `src/remotion/**` 去找「校验写在哪」**；
生成物确实没覆盖到的缺口：按纪律节点名缺口并写进交付未决项，**不要读源码**（创作会话源码禁读，工具层会拒收）。

> **字段名与枚举取值看 [`manifest-fields.generated.md`](./manifest-fields.generated.md)** —— 那份由 `src/remotion/manifest.ts` **机器生成**（`node scripts/gen-manifest-fields.mjs`，有门禁守着不漂）。要确认「这个字段叫什么 / 必填吗 / 有哪几个取值」直接查它，**不要再去读 src/remotion/manifest.ts**（读一次平均 30 秒以上，而那份文件里就有答案）。
>
> **合法值 / 各结构合法键 / 默认常量看 [`component-contract.generated.md`](./component-contract.generated.md)**：`SHAPES`、`EFFECTS`、`TRACK_FX`、`KNOWN_TRACK_KEYS.<轨型>`、reveal 默认帧、组件默认色都由源码 AST 抽出（`node scripts/gen-component-contract.mjs`，漂移门禁守着）。这些以前只能 bash 读 `src/remotion/**` 才拿得到 —— 现在别读了，读一次就把上一版设计推翻一次的循环就是这么来的。

`render_composition` 的 manifest 入参二选一：字段 `manifest`（一段 JSON 字符串），或字段 `manifestPath`（manifest JSON 文件的**绝对路径**）。本文是该结构的字段手册与硬约束；工具参数见 `skills/canvas-studio-creation/references/toolchain.md`（阶段导览）与其 `canvas-studio-creation/references/toolchain-assemble.md`（`render_composition` 等合成工具）。

**长片必须走 `manifestPath`**：先把 manifest 写进项目内文件（如 `build/manifest.json`），再把绝对路径传给 `manifestPath`。原因：内联 JSON 过大时会被工具入参截断——宿主的「尾部完整性校验」会拦下缩水的 manifest（`meta.durationInFrames` 必须 = 全部轨道的最大结束帧，少一帧都报 `CS-USER-ERR`），但那已经浪费了一轮调用；文件通道没有入参体积风险。短 manifest（草稿迭代）内联即可。

**时长自洽是硬约束**：组装完成时自查一遍 `meta.durationInFrames == max(track.startFrame + track.durationInFrames)`（字幕末句卡与收尾轨都应到达总时长），不成立先自己改对再调用——别等宿主报「尾部完整性校验失败」再返工。

**字段写了会怎样，看 [`animation-and-assets.md`](./animation-and-assets.md)**：逐字动画的帧语义（`wordDelayFrames` 缺省值、整卡 vs 逐行）、图片 `fit` 三档与 kenburns 的推幅、素材核对何时硬失败、形状几何的顶点与拉伸规则——这些都是**读源码才拿得到**的事实，不要靠字段名推测，也不要为了确认它去读组件源码。

## 模板通道（1 · CV-463）：**先看有没有模板，再考虑从零写**

模板 = 已经验过效果的整片（版式 + 时序 + 槽位合同 + 音效 + 装饰构件）。用模板时你**不写 manifest**，
只填内容：

```
list_templates({ requirements: { contentChars, itemCount, assetCount, durationSeconds } })
   → scaffold_manifest({ templateId, slots: {…}, writeTo: "build/manifest.json" })
   → render_composition({ manifestPath })
```

**没有** `render_composition({ templateId })` 这条通道：模板产物就是一份普通 manifest 文件，
可以继续加轨 / 改配色 / 换文案。用法与纪律见 [`template-usage.md`](./template-usage.md)。

模板产物的两个 meta 标记（都是可选字段，手写 manifest 不需要）：

| 字段 | 谁写 | 含义 |
|---|---|---|
| `meta.generatedBy` | `scaffold_manifest` / 模板编译器 | `'manifest-builder'` = 由 builder 产出。缺失 ⇒ `render_composition` 发「疑似手写绕过校验」的告警（模板片必须带） |
| `meta.templateId` | 模板编译器 | 产出它的模板 id（`family/id`），用于回溯「这条片是哪个模板 + 哪些槽位值」 |

`MANIFEST_CONTRACT_VERSION`（`src/remotion/manifest.ts`）是**契约版本的单一事实源**：模板的
`meta.json` 里 `contractVersion` 与它不符 ⇒ 编译期**拒绝**（不是 warning —— 静默降级会产出
「模板以为有、渲染器没有」的假成功）。

装饰构件（四角括线 / 进度条 / 星点）在**编译期**展开成普通 `shape` 轨（id 统一 `fx-` 前缀），
渲染器不认识构件；手写等价物见 [`motion-patterns.md`](./motion-patterns.md) §5。

## 顶层结构

```jsonc
{
  "id": "cmp-0001",              // 唯一 id（便于血缘与重试）
  "meta": {
    "title": "全球老龄化速览",
    "width": 1920,               // 与画幅对齐：16:9 用 1920×1080、9:16 用 1080×1920
    "height": 1080,
    "fps": 30,
    "durationInFrames": 900,     // 总帧数 = max(track.startFrame + track.durationInFrames)
    "backgroundColor": "#0B1020"
  },
  "tracks": [ /* 见下 */ ],
  "audio": {                     // 可选
    "bgmUrl": "/canvas-studio/assets/p1/bgm.mp3",
    "voiceOverUrl": "/canvas-studio/assets/p1/vo.mp3",
    "mix": { "bgmVolume": 0.35, "voiceVolume": 1 }
  },
  "global": {                    // 可选
    "fontFamily": "Source Han Sans SC",
    "theme": "dark",
    "brandColor": "#3B82F6"
  }
}
```

> `audioComposition`（成片角标）**不是** manifest 输入：它由宿主在校验通过后派生，你不要产出该字段。

## 轨道共同字段

每条轨道都有 `id` / `startFrame` / `durationInFrames` / `type`：

- `startFrame`：≥ 0 的整数（帧）。
- `durationInFrames`：正整数（帧）。
- `id`：唯一。**video / image 轨的 `id` 必须是该素材的画布节点 id**（宿主据此产出血缘）；textCard / shape / transition 用本地 id 即可。
- `transform`（可选）：**静态姿势** —— `{ "x"?, "y"?, "scale"?, "rotation"? }`。`x` / `y` 是 0–100 的
  画布百分比坐标（50 = 居中），`scale` 必须 > 0，`rotation` 单位是度。**六种轨通用**。
- `box`（可选，2026-10-26）：**区域声明** —— `{ "x", "y", "w", "h" }`，0–100 画布百分比，
  **`x` / `y` 是区域中心**（不是左上角）。把本轨约束到该子区域：video / image / textCard /
  shape / chart / callout 生效（内容铺满盒子、溢出裁掉）；transition / audioViz 给 box 直接拒收。
  与 `transform` / `animate` / `exit` 的 `x` / `y` **互斥**（`scale` / `rotation` / `opacity`
  可同用）；出画布会被拒收（报错带修正算式）。**shape 轨豁免互斥与出画布检查**（沿用其
  既有语义：box 是缺省落点、显式 x/y 覆盖之）。**分屏 / 画中画 / 底部信息条等布局先抄
  `canvas-studio-creation/references/layout-recipes.md` 的配方改参数，不要手算 `scale`。**
- `animate`（可选）：**帧级动画** —— 一条，或一个数组（多条按顺序叠加，后者覆盖它声明过的维度）。
- `orbit`（可选，二期）：**公转** —— 绕某点做圆周运动，见下节。与 `transform` / `animate` 的
  `x` / `y` **互斥**（同一条轨只能有一处决定位置，同时写直接校验失败）。
- `fx`（可选，二期）：**视觉效果** —— `glow` / `stroke` / `shadow` / `blur` / `maskFade`，见下节。
- `fadeFrames`（可选）：首尾淡入淡出帧数 —— `0` = 硬切；缺省 6。`subtitle` 卡缺省即 `0`。
- `exit`（可选，三期）：**退场** —— 片尾/离场怎么走，见「三期：编排与质感」节。有它时
  `fadeFrames` 的**尾部**淡化自动让位（只保留首部），不会双淡出。
- `startAfter`（可选，三期）：**顺序衔接** —— 用「接在上一轨之后」代替手算绝对帧号，
  与 `startFrame` **互斥**（同时写直接报错）。`gapFrames` 负数 = 与上一轨**重叠**（转场必用）。
- `blend`（可选，三期）：`normal` / `screen` / `multiply` / `overlay` / `soft-light` —— 图层混合模式。**当前不生效**（渲染器不解析 mix-blend-mode，写合法值校验会放行但回执提示「已忽略」）；字段保留，升级后自动生效。
- `colorShift`（可选，三期）：颜色随帧过渡（`shape.color` / `textCard.accentColor` / `audioViz.color`）。
- `reveal`（可选，P3 · 2026-11-03）：**分区揭示** —— `{ "kind": "wipe" | "spotlight", "direction"?, "durationInFrames"?, "startFrame"?, "center"?, "out"? }`。
  `wipe` = 帘式擦除（`direction` = 揭示行进方向，缺省 `right` 从左往右揭开）；`spotlight` = 聚光圆从
  `center`（缺省画布中心）半径 0 扩到 85%。揭示时长缺省 18 帧、`startFrame` 轨内相对缺省 0；揭示没开始时
  内容**全遮**，走完后恒等（老 manifest 不写此字段逐像素不变）。用于：重点卡的擦除显现、聚光强调；
  `transition` 轨写了只告警（自身不可见）。
- `reveal.out`（可选，P2 · 2026-11-04）：**退场擦除** —— `{ "direction": "left" | "right" | "up" | "down", "durationInFrames"?, "gapFrames"? }`。
  只对 `kind:"wipe"` 生效。区间锚在**轨尾**：`[轨长 - gapFrames - durationInFrames, 轨长 - gapFrames)`
  （与 `exit` 同口径，时长缺省 18、`gapFrames` 缺省 0 = 贴着轨道末尾擦出去）。
  ⚠️ **方向口径与 `direction` 相反，勿混用**：`direction`（进场）= 可见区**展开**的行进方向、隐藏侧 = 该方向；
  `out.direction`（退场）= 内容**退去**的方向、隐藏侧 = 该方向的**对侧**。
  即「右面板向右擦出去」写 `out.direction:"right"`（遮左侧），**不是** `direction:"right"`（那是自左向右展开）。

## 帧级动画 `animate`

**画面不动就是幻灯片。** 这一节是"让东西动起来"的唯一入口。

```jsonc
{
  "from": { "x": 115, "opacity": 0 },   // 起点（必填）
  "to":   { "x": 50,  "opacity": 1 },   // 终点（必填）
  "startFrame": 0,                       // 轨内相对帧，缺省 0
  "durationInFrames": 18,                // 动画时长（帧），缺省 = 整轨长
  "easing": "easeOutCubic"               // 13 档白名单，见「三期：编排与质感」节（缺省 easeInOut）
}
```

`from` / `to` 里可写 `x` / `y` / `scale` / `rotation` / `opacity` 的任意组合。

三条要诀：

1. **要动的维度，`from` 与 `to` 都写**。只写一边时另一边取 `transform` 的值；两边都没有则取该维度的缺省
   （`x`/`y` = 50、`scale` = 1、`rotation` = 0、`opacity` = 1）。只动 `x` **不会**影响 `scale`。
2. **不要用 CSS 动画的思路**：契约里没有 `@keyframes` / `transition`。逐帧渲染要求"同一帧号永远同一画面"，
   所以只接受这种声明式插值。要往复（脉动 / 呼吸）就写**两条首尾相接的 `animate`**。
3. `startFrame` 是**轨内相对帧**（不是全片帧）。多个元素"依次出场"= 各轨错开自己的 `startFrame`，
   各自的 `animate` 从 0 开始即可。

⚠️ **动画段必须落在轨内，否则整层会静默消失**（2026-11-04 新增静态校验，阻断渲染）：
命中窗口是 `轨内帧 >= startFrame && 轨内帧 < startFrame + durationInFrames`。于是

- `startFrame + durationInFrames > 轨长` ⇒ **段尾被截断**（warning）；
- `startFrame >= 轨长` ⇒ **段永不命中**（error：多半是把全片绝对帧误写进来了）；
- 段只剩 1 帧命中且 `from.opacity = 0` ⇒ 该帧 progress 恒为 0 ⇒ **整层 opacity 恒 0，
  这条轨渲染出来是空白**（error）。

真实事故：32 帧的轨上写 `startFrame: 31, durationInFrames: 1` + `from.opacity: 0` ⇒
该段唯一命中帧 progress = 0 ⇒ 引线标注全程透明（画面上什么都没有）。
**淡入段要写 `startFrame: 0` 起、时长覆盖到轨尾之前**，别贴着轨尾写。

三个可直接照抄的例子：

```jsonc
// ① 要点卡从画面右侧滑入（"依次出场"就是每张卡错开 startFrame + 同样的 animate）
{ "type": "textCard", "id": "pt-1", "startFrame": 90, "durationInFrames": 120,
  "variant": "bullets", "text": ["木星直径约为地球的 11 倍"],
  "animate": { "from": { "x": 115, "opacity": 0 }, "to": { "x": 50, "opacity": 1 }, "durationInFrames": 18 } }

// ② 尺寸对比：行星圆从小到大长到目标尺寸
{ "type": "shape", "id": "jupiter", "startFrame": 60, "durationInFrames": 150,
  "shape": "circle", "color": "#E8B26A", "box": { "x": 30, "y": 50, "w": 22, "h": 22 },
  "animate": { "from": { "scale": 0.4 }, "to": { "scale": 1 }, "durationInFrames": 24 } }

// ③ 周期往复（脉动 / 呼吸）：两条首尾相接的 animate
{ "type": "shape", "id": "sun-pulse", "startFrame": 0, "durationInFrames": 900,
  "shape": "circle", "color": "#F6C445", "box": { "x": 50, "y": 50, "w": 14, "h": 14 },
  "animate": [
    { "from": { "scale": 1 },    "to": { "scale": 1.08 }, "startFrame": 0,  "durationInFrames": 30 },
    { "from": { "scale": 1.08 }, "to": { "scale": 1 },    "startFrame": 30, "durationInFrames": 30 }
  ] }
```

**讲"过程 / 关系"怎么落**（比逐个元素硬编码更省事的四种套路）：

| 想表达的 | 怎么写 |
| --- | --- |
| 多个元素**依次出场** | 各轨错开 `startFrame`，`animate` 都从 0 开始 |
| **尺寸 / 数量对比** | 各元素的 `to.scale` 按比例给不同值（起始可都相同） |
| **周期往复**（脉动 / 呼吸 / 闪烁） | 数组里给两条首尾相接的 `animate` |
| **绕中心转圈**（公转 / 环绕） | **用 `orbit` 一行声明**（见下节），不要手算关键帧 |

## 公转 `orbit`（二期 A1 · 关系类动画的一等声明）

```jsonc
{ "type": "shape", "id": "earth", "startFrame": 0, "durationInFrames": 300,
  "shape": "circle", "color": "#4EA8DE", "box": { "x": 0, "y": 0, "w": 6, "h": 6 },
  "orbit": { "center": { "x": 50, "y": 50 }, "radius": 26, "startAngle": -90, "periodInFrames": 300, "direction": "ccw" } }
```

字段：

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `center` | ✓ | 圆心 `{x,y}`，0–100 百分比坐标（与 `transform.x/y` 同域） |
| `radius` | ✓ | 半径，`(0, 100]`，百分比单位（画布宽的百分比） |
| `startAngle` | | 起始角（度）。**0° = 正右**，角度增大 = 顺时针（屏幕 y 向下）；缺省 0 |
| `periodInFrames` | | 转一圈的帧数（> 0）。缺省 = 本轨 `durationInFrames`（即整轨正好一圈） |
| `direction` | | `cw`（顺时针，缺省）/ `ccw` |

要诀：

1. **位置三选一，不许叠加**：一条轨的位置来源只能是 `orbit`、或 `transform`/`animate` 的 `x`/`y`、
   或都不写（缺省居中）。**同时声明 `orbit` 与 `x`/`y` 会直接校验失败**（报错会点名该轨）。
   需要"边公转边改变自身尺寸/透明度"是合法的 —— `scale` / `rotation` / `opacity` 不受限制。
2. `box` 仍要给（决定形状自身多大），但它的 `x` / `y` 会被 `orbit` 覆盖 —— 直接写 `0` 即可。
3. 多颗星同向公转 = 各自 `orbit` 给不同 `radius` / `startAngle`，`periodInFrames` 按开普勒式
   比例给（内圈快、外圈慢）看起来更真；要"同一面朝向观众"就不要加 `rotation` 动画。

## 视觉特效 `fx`（二期 A2）

```jsonc
{ "type": "textCard", "id": "t1", "startFrame": 0, "durationInFrames": 120,
  "variant": "title", "text": "全球老龄化", "fx": "glow" }
```

| `fx` | 效果 | 典型用法 |
| --- | --- | --- |
| `glow` | 冷蓝外发光（文字带辉光） | 标题、发光数据点 |
| `stroke` | 文字描边 + 投影（深色描边压亮背景） | 亮底上的白字字幕 |
| `shadow` | 较大范围柔和投影 | 卡片 / 图形浮起 |
| `blur` | 轻微模糊（3px） | 背景层虚化、失焦前后景 |
| `maskFade` | 底部渐隐遮罩 | 波形条 / 列表底部淡出 |

**单值枚举，不写数组**（组合会让画面失控）。给哪条轨都行（六种轨通用）；`fx` 与 `fadeFrames` 可叠加。

⚠️ 曲线与路径的**唯一**合法写法：圆周运动用 `orbit`，SVG 路径用 `shape:"path"` + `d` + `draw`（见下节）。
别写 `bezier` / `keyframes` / `motionPath` 这类字段 —— 它们不在契约内，**不会生效**，宿主会把它们列进
`warnings` 回传（看到这类 warning 请照本手册改字段名，不要当成"已经生效"）。

## 六种轨道

### `video`（素材视频）

```jsonc
{ "type": "video", "id": "<画布节点 id>", "startFrame": 0, "durationInFrames": 150,
  "src": "/canvas-studio/assets/p1/clip.mp4", "kenBurns": false }
```

`durationInFrames` 必须按 `list_shots` 的真值取整（见 `references/source-duration.md`）。

三期加的五个媒体字段（**都是可选**，不写 = 与以前完全一样）：

| 字段 | 说明 |
| --- | --- |
| `trimBeforeFrames` | 从素材第几帧开始用（≥0 整数，**输出帧号域**）。一条 8s 素材只用其中 2.5s 就靠它 |
| `playbackRate` | 播放速率 `(0.1, 4]`。`0.5` = 慢动作，`2` = 快放 |
| `muted` | `true` = 关掉这段素材的原声（默认开声） |
| `volume` | 素材原声音量 0–1（与 `muted` 二选一即可；`muted:true` 优先） |
| `loop` | `true` = 素材比轨道短时循环填满 |

⚠️ `trimBeforeFrames + durationInFrames × playbackRate` 不能超过素材真实时长 —— 超了尾部会是黑帧。
拿不准就先用 `list_shots` 看真值。

### `image`（静态图）

```jsonc
{ "type": "image", "id": "<画布节点 id>", "startFrame": 150, "durationInFrames": 90,
  "src": "/canvas-studio/assets/p1/still.png", "fit": "cover", "caption": "图注" }
```

`fit` 取 `cover`（默认，填满）/ `contain`（留边）/ `kenburns`（缓推）。

- `sourceRect`（CV-392，可选）：精灵图子区域裁切 —— 百分比 `{ "x": 50, "y": 0, "w": 50, "h": 50 }`（0–100，与 `box` 同口径；越界硬失败）。圈出的**子区域**按 `fit` 语义铺进轨道层（「把圈出的区域当作这张图」；`kenburns` 仍可叠加）。用途：一张精灵图/拼图素材切多块复用，多条 image 轨各取一格。不写 = 整图，老 manifest 逐帧不变。

### `textCard`（字幕卡 / 数据卡 / 标题卡 / 要点）

```jsonc
{ "type": "textCard", "id": "sub-1", "startFrame": 0, "durationInFrames": 120,
  "variant": "subtitle", "text": "世界人口已突破 80 亿", "accentColor": "#F59E0B" }
```

- `variant` 取 `subtitle` / `dataCard` / `title` / `bullets`。
- `text`：字符串，或字符串数组（`bullets` 每行一条）。
- `data`：仅 `dataCard` 用，键值对数组，如 `[{ "k": "全球老龄化", "v": "16%" }]`。
- **`dataSource`（B-4 · 数据溯源，观察期）**：`data[].v` 是**可溯源数字**（温标 / 百分比 /
  量级等）时必填 —— 数据集名 + 来源 URL，或 `'observed'`（自测值）/ `'inline'`（占位演示）。
  BPM / 时长 / 计数等元数据豁免。缺失只收观察期 warning，**成片前请补** —— L3 数据保真判据
  的前置（数字对不上原表 = 重做该卡）。
- **`countUp`（P2' · 数位滚动，仅 `dataCard`）**：`true` 时 `data[].v` 里的数值在前 45 帧
  从 0 缓出滚到目标值（easeOutCubic，端点精确收敛），前后缀（`%` / `¥` / `亿`）原样保留，
  小数位与目标值对齐。**口径从严**：`v` 必须是「前后缀 + 恰好一段连续数字」（`16%` / `¥3.2` /
  `45.1亿` 可滚；`12abc34` / 纯文案静态显示，不报错）。KPI 揭晓 / 增长冲击力的标准语言；
  非 dataCard 变体写了只收 warning 不生效。
- **`subtitle` 的 `durationInFrames` 是屏上时长**：相邻字幕卡必须**首尾相接**（每句延伸到下一句
  `startFrame`，末句到总帧），不留空白帧 —— 详见 `references/subtitle-timing.md`。
- `subtitle` 缺省**硬切**（等价于写 `fadeFrames: 0`），避免句间接缝闪背景；`title` / `dataCard` /
  `bullets` 缺省保留淡入淡出（6 帧）。要改就显式写 `fadeFrames`（`0` = 硬切，值越大越柔）。
- **三期 · 文本动效**（`anim`，可选；缺省 = 整块按 `fadeFrames` 淡入，与以前一样）：

| `anim` | 观感 | 适合 |
| --- | --- | --- |
| `fadeUp` | 整体上浮淡入 | 标题、结论句 |
| `maskReveal` | 自上而下揭开（遮罩） | 大标题、金句 |
| `typewriter` | 逐字打出（带光标） | 引语、数据揭示 |
| `wordStagger` | 逐词落位 | 标题、要点 |

  `animOptions` 可微调：`{ "wordDelayFrames": 3, "offsetY": 14, "blur": 4 }`（词间延迟 / 上浮距离 px / 起始模糊 px）。
  ⚠️ 动效作用于**整张卡**，不要为了让它动而把一句话拆成多张卡（拆了反而丢了对齐与断行）。

### `shape`（形状 / 色块 / 路径）

```jsonc
{ "type": "shape", "id": "bg-1", "startFrame": 0, "durationInFrames": 900,
  "shape": "gradient", "color": "#111827", "box": { "x": 50, "y": 50, "w": 100, "h": 100 } }
```

`shape` 取 `rect` / `circle` / `line` / `gradient` / `arrow` / `triangle` / `star` / `polygon` / `path`；
`box` 按画布百分比（0–100）给出**形状中心与宽高**：`x` / `y` 是中心点（实现是 `left/top` +
`translate(-50%,-50%)`），`w` / `h` 是宽高。**铺满全屏用 `50,50,100,100`**；写成 `0,0,100,100`
只会铺左上四分之一（片头卡大面积纯黑就是这个原因）。`arrow` / `triangle` / `star` / `polygon` 与 4 种基础形状用法
完全相同（`box` + `color`），几何由宿主纯函数算顶点，`polygon` 额外可给边数：

```jsonc
{ "type": "shape", "id": "tri", "startFrame": 30, "durationInFrames": 90,
  "shape": "triangle", "color": "#F59E0B", "box": { "x": 70, "y": 40, "w": 8, "h": 8 } }
```

**`shape:"path"`（二期 · 路径生长）** —— 画箭头轨迹、示意图轮廓、手绘风线条：

```jsonc
{ "type": "shape", "id": "route", "startFrame": 60, "durationInFrames": 120,
  "shape": "path", "color": "#7DD3FC", "strokeWidth": 0.8,
  "d": "M 12 74 C 32 40, 58 88, 86 30",
  "draw": { "to": 1, "durationInFrames": 90, "easing": "easeInOut" } }
```

- `d` **必填**，坐标空间是 **0–100 的双轴百分比**（`viewBox="0 0 100 100"` + `preserveAspectRatio="none"`），
  与 `box` 同域。注意它**非等比**：16:9 画布上，x 方向 10 个单位比 y 方向 10 个单位长 16/9 倍。
  画"正圆感"的曲线要按画幅比补偿（16:9 时 `rx : ry ≈ 1 : 0.5625`）。
- `strokeWidth`：描边宽度，百分比单位（缺省 `0.5`，相对 100 单位盒）。
- `draw`：描边从无到有的生长 —— `to`（0–1，缺省 1）、`startFrame`（轨内相对帧，缺省 0）、
  `durationInFrames`（缺省 = 整轨）、`easing`（同 `animate` 白名单）。区间之前不画、之后恒为 `to`
  （端点收敛，不跳变）。
- `path` 轨**不需要 `box`**（`transform` 的 x/y 仍可用来整体挪位置）。给非 `path` 形状写 `d` / `draw`
  不报错，但会收到"只在 shape:'path' 上生效"的 warning。

**`pivot`（P1 · 旋转轴心）** —— 旋转 / 缩放绕哪个点转，相对**形状自身盒**的百分比
（CSS `transform-origin` 同口径），缺省 50/50 = 盒中心：

```jsonc
{ "type": "shape", "id": "needle", "startFrame": 0, "durationInFrames": 90,
  "shape": "rect", "color": "#F59E0B", "box": { "x": 50, "y": 42, "w": 0.8, "h": 16 },
  "pivot": { "x": 50, "y": 100 },
  "animate": { "from": { "rotation": -120 }, "to": { "rotation": 30 }, "durationInFrames": 60, "easing": "easeOutCubic" } }
```

- 轴心**静止落点 = box 中心 + (pivot−50)% × 盒尺寸**（`box` 仍是中心语义，pivot 不改变落点，
  只决定绕哪转）。上例：细长指针绕底端从 −120° 甩到 30°，底端静止在 (50, 50)。
- 指针 / 仪表盘 / 钟摆 / 偏心圆环自转都靠它 + `animate.rotation`（rotation 插值与缓动白名单
  对所有维度同规则）。`shape:'path'` 的渲染层是铺满画布的层，此时 pivot 按**画布百分比**解释
  （例：圆环画在 (30,50)，配 `pivot:{x:30,y:50}` 让它绕自己的圆心自转）。
- 校验：`pivot.x` / `pivot.y` 必须是 0–100 的有限数；未声明 = 中心，老 manifest 逐像素不变。

### `transition`（转场）

```jsonc
{ "type": "transition", "id": "tr-1", "startFrame": 140, "durationInFrames": 20,
  "effect": "fade", "fromTrackId": "clip-a", "toTrackId": "clip-b" }
```

`effect` 取 `fade` / `slide` / `zoom` / `dissolve` / `wipeLeft` / `wipeRight` / `clock` / `flipX` / `zoomBlur` / `linearBlur` / `crossWarp`：

| effect | 观感 |
| --- | --- |
| `fade` / `dissolve` | 淡入淡出（`dissolve` 更柔） |
| `slide` | 后一轨从右侧推入 |
| `zoom` | 推近切换 |
| `wipeLeft` / `wipeRight` | **硬边擦除**（幕布左→右 / 右→左推进）—— 章节切换、时间线推进 |
| `clock` | **扇形扫描**（钟表指针式转场）—— 数据揭晓、循环感 |
| `flipX` | **2D 压扁翻面**（水平压到 0 换面再展开）—— 前后对照、卡片翻页（CSR 下无真 3D 透视，已按渲染器能力降级） |
| `zoomBlur` | **径向模糊推近**（A 放大糊出、B 糊入）—— 强调揭晓、冲击切换 |
| `linearBlur` | **方向模糊横移**（A 向左糊出、B 从右糊入）—— 高速运动感换段 |
| `crossWarp` | **水平挤压交换**（中线对折 warp 观感）—— 快节奏换镜头 |

`fromTrackId` / `toTrackId` 必须指向**真实存在且互不相同**的两条轨道；两轨**必须重叠**——首尾相接（无重叠）会退化为硬切（warning），完全不相交会直接报错。

**三期参数化三个可选字段**（不写 = 与以前逐像素一致）：

| 字段 | 说明 |
| --- | --- |
| `easing` | 转场推进的缓动，白名单同 `animate`（缺省线性 —— 保住老片子观感） |
| `softness` | `0`–`1`。`> 0` 时把**硬边擦除换成软边渐变**（只对 `wipeLeft` / `wipeRight` 生效）。`0.3`–`0.4` 就明显「贵」一档 |
| `direction` | `left` / `right` / `up` / `down`（只对 `slide` / `wipe` 生效；缺省按效果自身语义） |

⚠️ `softness` 上了 `0.8` 以上基本看不出在擦除（等于是个淡入），**0.2–0.45 是可用区间**。

### `audioViz`（音频可视化，二期 B1）

```jsonc
{ "type": "audioViz", "id": "wave", "startFrame": 0, "durationInFrames": 600,
  "src": "/canvas-studio/assets/p1/bgm.mp3", "bars": 32, "mode": "mirror",
  "gain": 1.6, "heightPercent": 24, "position": "bottom", "color": "#38BDF8", "fx": "maskFade" }
```

柱高由音频真实振幅驱动（客户端解码 → 纯函数按帧取样），所以**同一 manifest 渲两次柱高完全一致**。

| 字段 | 缺省 | 说明 |
| --- | --- | --- |
| `src` | 必填 | 音频资产 URL（同源约束同上） |
| `bars` | 24 | 柱数，1–128 整数 |
| `mode` | `bars` | `bars` 单向 / `mirror` 上下对称 / `line` 连续波形线（三期） |
| `gain` | 1.6 | 振幅增益 0–4（人声比配乐轻，给 1.4–2.2） |
| `heightPercent` | 30 | 波形区高度（占画布高百分比） |
| `position` | `bottom` | `bottom` / `top` |
| `color` | 主题蓝 | 柱色 |
| `smoothing` | 0 | 三期：帧间指数平滑 0–0.9。低帧率素材或抖动明显的曲子给 0.3–0.5 |
| `gradient` | 无 | 三期：柱体渐变 `{ "from": "#38BDF8", "to": "rgba(0,0,0,0)" }` |
| `bandSplit` | `false` | **分频段**（能力基准 #06 收口）：六级低通拆低/中/高能量，柱高取各自频段包络、柱色按频段族（低蓝→高红）。只对 `bars` / `mirror` 生效；与 `gradient` 同给时 gradient 不生效 |
| `bandColors` | 六色族 | 分频段柱色（低→高，2–6 项，如低蓝 `#5ad2ff` → 高红 `#ff5c5c`） |

用法要点：波形轨放 `tracks` 数组**靠后**（后写在上层）；配 `fx:"maskFade"` 让底部自然淡出；
`durationInFrames` 不必等于音频总长（超出部分按静音画基线）。

### `chart`（数据图表，能力基准 #04 收口 · 2026-10-31）

```jsonc
{ "type": "chart", "id": "c1", "startFrame": 0, "durationInFrames": 300,
  "variant": "dual", "labels": ["shot1", "shot2", "shot3"],
  "values": [8, 7.27, 8], "unit": "s",
  "lineValues": [8, 15.27, 23.27], "lineLabel": "累计", "lineUnit": "s" }
```

数据驱动的柱状图 / 双轴图 / 折线图（纯 DOM/SVG，零依赖）。**数据由这里显式声明**（不要编假数；
柱高与 `values` 严格成比例，校验会查长度、非负、不全零）。动画是纯帧函数：柱子错峰生长、
数值标签长完后出现、折线从左往右揭示 —— 同一 manifest 渲两次逐帧一致。

| 字段 | 缺省 | 说明 |
| --- | --- | --- |
| `source` | 内联数据 | `'timeline'` = 从 manifest 的 video 轨真值推导（按时间线排序，值 = ffprobe 校正后的每镜时长秒数；`dual` 折线 = 累计时长，labels 自动 `镜1..n`，单位秒）。**与内联 labels/values/lineValues 互斥**；无 video 轨拒收 |
| `variant` | 必填 | `bars` 柱状图 / `dual` 柱状+折线双轴 / `line` 独立折线图（P2'）/ `pie` 饼图 / `donut` 环形图 / `gauge` 进度环（4.1） |
| `labels` | 必填 | 类目标签数组（1–32 项，与 `values` 一一对应）；`pie`/`donut` 进右侧图例，`gauge` 取第 1 项落环下 |
| `values` | 必填 | 柱数据（非负有限数，至少一个 > 0）；`line` 时 = 折线数据；`pie`/`donut` 时 = 份额（v/sum）；**`gauge` 必须恰好 1 项**（进度值，不得大于 `gaugeMax`） |
| `lineValues` | 无 | `dual` 必填：折线数据（长度同 `labels`；右轴量纲独立）。其余变体下写了只收 warning 不生效 |
| `lineLabel` | 无 | 折线图例文案（`dual` 时显示在右上角） |
| `unit` / `lineUnit` | 无 | 轴与数值标签的单位后缀（如 `s` / `%`） |
| `color` / `lineColor` | 主题蓝 / 琥珀 | 柱色 / 折线色；`line` 的折线与左轴用 `color`；`pie`/`donut`/`gauge` 的主色（第 0 片 / 环）用 `color` |
| `gaugeMax` | 100 | `gauge` 专用：进度分母（正数；缺省 100 = 百分比环） |
| `palette` | 内置 8 色板 | `pie`/`donut` 扇形配色（非空字符串数组，逐片取用、超出循环） |
| `dataSource` | 无（观察期） | **B-4 数据溯源**：数据集名 + 可复核入口（如 `NASA GISTEMP v4（J-D 列），https://data.giss.nasa.gov/gistemp/`）。内联数值时缺了收观察期 warning；`source:'timeline'` 豁免（出处 = 本片 video 轨） |
| `baseline` | 无（观察期） | **B-4 口径 / 基准**：这条序列的统计口径（如 `1951–1980 基线距平`）。混基准序列会画出错误结论（RUN-2 实证：同图两段口径不同，30 年升温被画高 0.27 ℃）—— 同图多序列必须同口径，不同口径要让读者可辨 |

**`line`（P2' · 独立折线）**：主序列 `values` 直接画折线（左轴、折线色 `color`），不画柱子；
同一 30%→55% 从左往右揭示动画，揭示波前扫过的点**依次弹出数值标签**。适合趋势 / 增长 /
时间序列叙事（占比仍用 dataCard，对比用 bars，双量纲用 dual）。

用法要点：`box` 可用（内容轨）—— 半屏图表用 `{x:50,y:50,w:60,h:70}`；与 `textCard` 的
`dataCard` 分工：`dataCard` 是 2–4 个大数字键值卡，`chart` 是 ≥3 项的完整图表；类别多时
字号自动收缩，标签超长会截断（控制在 6 字内）。

**`gauge` 几何铁律（2026-11-13 真机 40 分钟拉锯实证，改 box 前必读）**：

1. **绘图区 ≠ box 全域**：图表层在 box 内**不对称内缩** `CHART_PLOT = {左 9%, 右 8%, 上 7%, 下 12%}`（`src/remotion/chart-layout.ts`）。左右内缩不等 ⇒ 你按对称直觉改 `w` 时环的表现必然偏一侧。
2. **box 层 `overflow: hidden`**：任何超出绘图区的绘制直接平切，不缩放、不出界、不提示。
3. **环是描边圆**：外径 = `GAUGE_R + strokeWidth/2 = 48.5`（≤ viewBox 50，2026-11-13 已修：此前 r=46 时外径 50.5 被 SVG 缺省裁边，环永远带 0.5% 平切口——与 box 大小无关）。

**安全 box 公式**：环完整显示需要 `min(boxW × 1920 × 0.83, boxH × 1080 × 0.81) ≥ 环径目标 px × 1.02`。换算成百分比口径（1080p）：单环想要约 `D` px 直径，给 `h ≥ D / 878 × 100`、`w ≥ D / 1594 × 100`，并各留 2% 余量。三环并排时先按 0.83/0.81 算完绘图区再核对环径，**不要拿 box 宽高当环径**。同一几何问题渲染试错 ≥3 次仍未收敛 ⇒ 允许点名读对应组件源码（Chart.tsx / chart-layout.ts），禁止继续盲猜。

### `callout`（引线标注，P3 · 2026-11-03）

「指着一个东西讲」的原语：一条轨收齐**锚点 + 引线 + 标签**（此前要 shape 线 / shape 点 /
textCard 三轨手拼坐标）。

```jsonc
{ "type": "callout", "id": "co1", "startFrame": 30, "durationInFrames": 90,
  "anchor": { "x": 62, "y": 40 },
  "box": { "x": 30, "y": 30, "w": 22, "h": 9 },
  "text": "日冕层温度反超光球", "line": "elbow", "color": "#ffb454" }
```

| 字段 | 缺省 | 说明 |
| --- | --- | --- |
| `anchor` | 必填 | `{x, y}` 画布百分比 0–100 —— 引线指着的那个点 |
| `box` | 必填 | 标签盒（画布百分比中心语义，同区域声明口径） |
| `text` | 必填 | 单行文案（≤80 字符，建议 ≤24 字；超宽自动截断） |
| `line` | `elbow` | `elbow` 肘线（先直后折）/ `straight` 直线；出线点自动取标签盒朝锚点一侧的边缘中点 |
| `color` | 琥珀 `#ffb454` | 线、锚点圆点、标签文字同色 |
| `labelBackground` | 深色玻璃 | 标签底色 |

动画是内置纯帧函数：引线 0→20 帧描边生长 → 锚点圆点 18→26 帧弹出 → 标签 14→26 帧淡入落位；
BaseTrack 的 `transform` / `animate` / `exit` / `reveal` 照常可用（作用于整层）。配合
`inspect_image` 的 bbox（换算成画布百分比）可以给生成图做标注。

### `caption`（词级字幕 / 卡拉OK，能力基准 #05 收口 · 2026-10-31）

```jsonc
{ "type": "caption", "id": "cap1", "startFrame": 0, "durationInFrames": 130,
  "src": "/canvas-studio/assets/p1/line1.mp3", "text": "凌晨三点，门外有人。" }
```

单句一条轨：`src` 是该句旁白 mp3（**本轨自播**，不要再挂 `audio.voiceOver` —— 会双重人声，
校验层会告警）。词级高亮推进与音频对齐：缺省走**能量谷推导**（±1–3 帧 @30fps 中文 TTS）；
有外部词级时间戳时用 `words` 显式声明（即插即用口）。与 `textCard` 的句级字幕**并存**：
句级硬切字幕走 textCard（保留纪律不变），逐字卡拉OK走本轨。

| 字段 | 缺省 | 说明 |
| --- | --- | --- |
| `src` | 必填 | 该句旁白 mp3（同源约束同上） |
| `text` | 必填 | 同步文本（单句、不含换行；标点不参与切分，骑在前后字间隙） |
| `words` | 无（推导） | `[{text, from, to}]` 显式词级戳（帧），长度 = 口播字符数（不含标点） |
| `fontSize` | 画布高×0.11 | 字号 px（8–400） |
| `widthPercent` | 66 | 折行最大宽度（占画布宽 %；measureText 真测宽贪心折行） |
| `color` / `activeColor` / `dimColor` | 白 / 青 / 28% 白 | 已读 / 当前（带辉光）/ 未读 |

`srcMode`（S6，2026-11-28）：`selfPlay`（缺省，本轨自播 `src`）/ `displayOnly`（**纯显示，`src` 可省**）。
**多句旁白 + 逐句字幕的正解：字幕全部 `srcMode:'displayOnly'` + 音频走 `audio.voiceOver` 连续段**。
两条红线：① **不要把整段 mp3 复制给每句的 src** —— 每条 caption 自播一遍，整段旁白重复 N 遍
（校验期会点名，warning「同一 src 被 N 条 caption 自播」）；② **不要切音频** —— mp3 帧边界量化
每屏累积 260–290ms（会话实测），切出来的段越拼越偏。

用法要点：多句 = 多条 caption 轨（每句一个 mp3、各自 startFrame）；三态观感 = 已读白、
当前青色放大辉光、未读暗；`box` 可用（默认贴底安全区）。
推导方法与精度边界见 `subtitle-timing.md` 的词级章节。

## 三期新增：编排与质感（速查）

这一节是「让片子从网页截图变成成片」的全部开关。**所有字段都可选，不写 = 与二期逐像素一致**，
所以老 manifest 不用改；但新做的片子不写这些，观感就还停在二期。

### 全片调色 `meta.look`（最省事的一次观感升级）

```jsonc
"meta": {
  "look": { "contrast": 1.06, "saturation": 1.12, "brightness": 1.02,
            "temperature": 0.12, "vignette": 0.35, "grain": 0.16 }
}
```

| 字段 | 缺省 | 范围 | 说明 |
| --- | --- | --- | --- |
| `contrast` | 1 | 0–4 | 对比度，`1.06` 起步就够（过 1.3 容易死黑/死白） |
| `saturation` | 1 | 0–4 | 饱和度，`1.1`–`1.15` 最稳 |
| `brightness` | 1 | 0–4 | 亮度 |
| `temperature` | 0 | −1–1 | 正 = 暖（琥珀），负 = 冷（青蓝） |
| `vignette` | 0 | 0–1 | 暗角，`0.3`–`0.4` 是「电影感」的甜点区 |
| `grain` | 0 | 0–1 | 颗粒，`0.12`–`0.2` |

**调色是全片统一的**（`meta` 级，不是逐轨）——逐轨调必然花，且会让相邻两镜色调打架。
逐轨只保留 `blend`。`vignette` / `grain` 上到 `0.6` 以上会明显糊，不要贪。

### 质量档 `quality`（工具参数，不是 manifest 字段）

`render_composition` 的入参里另有 `quality`：

| 档 | 用途 | 代价 |
| --- | --- | --- |
| `draft` | 半分辨率 / 低码率 / 10s 关键帧间隔，**自动跳过渲染前预览闸门** | 画质粗，画布角标标「草稿」 |
| `standard` | 缺省。与二期完全一致的默认值 | — |
| `high` | 交付 / 发布（高码率 / 2s 关键帧） | 文件大、慢一些 |

节奏与排版没定之前一律用 `draft` 迭代，定稿再 `standard` / `high` 重渲一版。

### 顺序衔接 `startAfter`（治「帧号算错」）

```jsonc
// 紧接：下一轨从上一轨结束处开始
{ "id": "t4", "startAfter": { "trackId": "t3", "gapFrames": 4 }, "durationInFrames": 90, ... }

// 叠化：负 gapFrames = 与引用轨「重叠」这么多帧（-12 正好配 12 帧转场）
{ "id": "t4", "startAfter": { "trackId": "t3", "gapFrames": -12 }, "durationInFrames": 90, ... }
```

- 解析结果 = `引用轨的 startFrame + 引用轨的 durationInFrames + gapFrames`（负号自己就是减法）；
- **`gapFrames` 可以是负数**：`-12` = 与引用轨重叠 12 帧。**片子用 `transition` 时必须写负值**
  —— 转场要求两轨重叠，`0` 只会首尾相接、退化成硬切。建议 `gapFrames` 的绝对值 = 该转场轨
  的 `durationInFrames`（一起写 `-12` / 12），低于 6 帧会触发 ML-06；
- 重叠量不能超过引用轨起点能容纳的范围（解析出负起始帧会被拒收）；
- **与 `startFrame` 互斥**（同时写 = 报错）；**只能引用数组里更靠前的轨**（天然无环）；
- 宿主解析后会回一行「顺序衔接已解析：…」，照那行核对即可，不要再自己手算。

### 相对锚定 `anchor`（REQ-036 C4 · 治「换文案时机漂移」，2026-11-03）

`animate` / `draw` / `colorShift` 的 `startFrame`（轨内相对帧）可以改用 `anchor` —— 把事件的
时机**挂在 caption 轨的句/词窗口上**。变体替换文案后词数变化 → 能量谷重排，绝对帧字段必然
漂移（SKILL §5 自曝的「批量裂变」根因）；锚定字段在组合期按当版词级 timing 重新解析，
**换几遍文案时机自动跟对**。

```jsonc
// 形态一：锚句内的某个词（词级）
"animate": [{ "from": {"opacity":0}, "to": {"opacity":1},
              "anchor": { "ref": "cap-1", "phrase": 2, "word": 5, "from": "start", "offsetFrames": 0 } }]

// 形态二：锚整句窗口（句级，无需词索引）
"animate": [{ "from": {"opacity":0}, "to": {"opacity":1},
              "anchor": { "ref": "cap-1", "phrase": 2, "from": "end", "offsetFrames": 3 } }]
```

| 字段 | 缺省 | 说明 |
| --- | --- | --- |
| `ref` | 必填 | 目标 caption 轨 id（**该轨必须带 `src` 旁白**，否则无词级 timing 可锚） |
| `phrase` | 必填 | 句索引，0 起（caption 轨 `text` 按句末标点 `。！？!?；;…` 与换行分句） |
| `word` | 整句窗口 | 词索引，0 起 = 该句内第几个**口播字**（标点不占索引） |
| `from` | `start` | 锚窗口 `start`（起点）/ `end`（终点） |
| `offsetFrames` | 0 | 相对偏移（帧，可负） |

- **与 `startFrame` 互斥**（同时写 = 校验报错）；
- **fail-fast**：`ref` 轨不存在 / 被锚轨无 `src` / `phrase`·`word` 越界 → 渲染体检**硬失败**
  （错误信息含轨道 id 与索引），绝不静默回退 0 帧 —— 锚错帧的成片比报错贵得多；
- 解析在**客户端组合期**完成：caption 词级 timing（显式 `words` 优先，缺省能量谷推导）
  先算，anchor 后解析成绝对帧再减轨道起点，渲染器只见数字 `startFrame`；
- 批量裂变纪律：换文案只换 `text` / `words` / `src`，**锚定事件不用重算**。

### 退场 `exit`（治「硬消失」）

```jsonc
"exit": { "to": { "y": 44, "opacity": 0 }, "durationInFrames": 8, "easing": "easeIn", "gapFrames": 0 }
```

- `from` **自动**取「入场动画在退场起点处的读数」⇒ 不会跳变，所以只写 `to`；
- `durationInFrames` 缺省 = `clamp(入场时长 × 0.6, 4, 12)`（退场比进场快，观感才利落）；
- `gapFrames`：提前多少帧结束退场（缺省 0 = 退到轨道末尾为止）；
- 有 `exit` 时 `fadeFrames` 的**尾部**淡化自动让位（只保留首部），不会双淡出。

### 颜色过渡 `colorShift`

```jsonc
"colorShift": { "from": "#4f9cf9", "to": "#ff7a59", "durationInFrames": 60, "easing": "easeInOut" }
```

作用于 `shape.color` / `textCard.accentColor` / `audioViz.color`。区间外取端点（不循环）。
适合「同一元素从冷到暖表示状态变化」，别整条片子每个元素都在变色。

### 图层混合 `blend`

`normal`（缺省）/ `screen`（光晕叠加）/ `multiply`（纹理压暗）/ `overlay` / `soft-light`（双重曝光）。
**当前不生效**（CV-477：渲染器 4.0.535 不解析 mix-blend-mode；设了不报错、也不起作用，别指望它做视觉分层——要分层就调透明度/颜色）。

### 缓动白名单（13 档）与 `spring`

| 类别 | 取值 | 什么时候用 |
| --- | --- | --- |
| 老四档 | `linear` / `easeIn` / `easeOut` / `easeInOut` | 与二期公式一字不差，老片子保持原样 |
| 收束感 | `easeOutCubic` / `easeOutQuart` / `easeOutExpo` / `easeOutCirc` | **入场首选**：前 30–40% 走完 70–88% 行程，利落 |
| 发力感 | `easeInCubic` / `easeInOutCubic` / `easeInOutExpo` | 离场、镜头整体位移 |
| 过冲 | `backOut` | 卡片弹入（过冲 10%，`opacity` 自动 clamp） |
| 弹性 | `spring` | 「有重量」的落位，配 `spring: { stiffness, damping, mass }` |

`spring` 缺省参数 = `stiffness 170 / damping 18 / mass 1`（ζ≈0.69 ⇒ 过冲约 5%，落位有「重量感」）。
想更弹就降 `damping`（10 左右很像 iOS 的弹入），想更稳就抬到 26（几乎不过冲）。
**`opacity` 永远被 clamp 在 0–1**（过冲只作用于 `x`/`y`/`scale`/`rotation`），所以大胆给 `backOut` / `spring`。

### 音频包络与 BGM 闪避

```jsonc
// 单句旁白
"audio": { "bgmUrl": "…", "voiceOverUrl": "…",
           "fadeInSeconds": 0.6, "fadeOutSeconds": 1.2, "duck": { "amount": 0.55 } }

// 多句旁白：voiceOver 数组，按 startFrame 落到时间轴（与 voiceOverUrl 互斥）
"audio": { "bgmUrl": "…",
           "voiceOver": [
             { "src": "…/vo-1.mp3", "startFrame": 78 },
             { "src": "…/vo-2.mp3", "startFrame": 212, "volume": 0.9 },
             { "src": "…/vo-3.mp3", "startFrame": 357 }
           ],
           "mix": { "bgmVolume": 0.35, "voiceVolume": 1 } }
```

- `fadeInSeconds` / `fadeOutSeconds`：BGM 整轨线性淡入淡出；
- `duck.amount`：**字幕在屏时** BGM 压到该倍率（前后各 6 帧过渡）。依据是字幕轨窗口，不是音频分析 ⇒ 确定、零成本；
- 近似说明：旁白间隙不恢复（字幕连续时 BGM 全程压低）。
- **`voiceOver` 数组（O-10）**：多句旁白逐条给 `{src, startFrame?, volume?}`（`startFrame` 是**绝对帧**，
  上限 64 条）。**不要自己用 ffmpeg 拼一条长音轨** —— 终端用户跑不了 ffmpeg，这条路对用户是断的。
  `voiceOverUrl` 与 `voiceOver` 二选一：单句用前者，多句用后者（同时写会拒收）。

**模板通道的配乐位（A1）**：`scaffold_manifest({ templateId, dryRun: true })` 会列出模板声明的配乐位
（生成提示 / 目标时长 / 建议音量）。模板**不自带音频文件**（授权与体积），要 BGM 就得自己生成一条：

1. 用音乐生成工具生成一条 ≥ 目标时长的**纯器乐**（提示词直接用模板给的那句）；
2. 把产物 URL 传给 `scaffold_manifest({ templateId, slots, bgmUrl })` **重编**（slots 原样重发，覆盖同一个文件）——
   音量与淡入淡出按模板建议值自动写入。

**不要手改 `build/manifest.json` 的 `audio` 段**：那是改错 JSON 的第一高发地，且模板建议值会丢。
不配乐也是合法成片，但回复里必须说明「本条未配乐」。

### 音效事件 `audio.sfx[]`（0A · CV-460）

一次给全片的**点状音效**（卡片弹出、翻页、落字），与 `voiceOver` / `bgmUrl` 并行，渲染时混进同一条音轨。

```jsonc
"audio": {
  "bgmUrl": "…",
  "sfx": [
    // ① 跟随轨道（首选）：轨起点响
    { "src": "/canvas-studio/remotion/sfx/card.wav", "anchor": { "trackId": "card1", "at": "start" }, "gain": 0.5, "type": "card" },
    // ② 跟随轨道终点 + 偏移（负 = 提前）
    { "src": "/canvas-studio/remotion/sfx/thud.wav", "anchor": { "trackId": "hook", "at": "end", "offsetSec": -0.1 }, "gain": 0.6, "type": "thud" },
    // ③ 绝对帧（GT 复刻验收用它，绕开秒→帧舍入）
    { "src": "/canvas-studio/remotion/sfx/swoosh.wav", "startFrame": 150, "gain": 0.4, "type": "swoosh" }
  ]
}
```

- **三定位必须恰好给一个**：`anchor` / `startFrame` / `startSec`（两个或零个都拒收）。
- `anchor.trackId` 必须是 `tracks[]` 里**真实存在**的 id（否则 error）；`at` 二选一 `start` / `end`，`offsetSec` 可负。
- `gain` 0–2（缺省 1，1 = 原音量）；`type` 是给人看和给体检用的**标签**，不影响混音。
- `fadeInSec` 可用；`fadeOutSec` **只在显式给了 `durationInFrames` 时生效**（渲染器不知道素材真实时长）。
- `pan` 仅对**本仓合成库**产出的素材生效；指向外部素材会被忽略并发 warning。
- 上限 **64 条**，超了整份拒收。
- **可用素材只有下面 12 个**（`assets/audio/sfx/`，Mixkit Free License，路由前缀 `/canvas-studio/remotion/fx/`）。旧的 `/canvas-studio/remotion/sfx/*.wav` 五支仍可播（历史数据兼容），但**新产出只用这 12 支**。
- ⚠️ `src` 必须写完整文件名（含 `.mp3`）。路由只认 `^[a-z0-9-]+\.mp3$`，多一层目录或换扩展名都会 400 硬失败。

| URL（`src`） | 时长 | 什么时候响 |
|---|---|---|
| `/canvas-studio/remotion/fx/click-camera.mp3` | 0.39s | 卡片弹出 / 轻点状 UI（**最短**，点状场景首选） |
| `/canvas-studio/remotion/fx/transition-snap.mp3` | 0.60s | 收尾 / 翻页 / 定版 |
| `/canvas-studio/remotion/fx/camera-shutter-hard.mp3` | 0.68s | 硬切点 / 描线落定 |
| `/canvas-studio/remotion/fx/sweep-fast-small.mp3` | 0.81s | 长卷急刹 / 快速扫过 |
| `/canvas-studio/remotion/fx/glitch-electric-small.mp3` | 1.07s | 扫描标注 / 识别命中 / 故障感 |
| `/canvas-studio/remotion/fx/bass-hit-short.mp3` | 1.15s | 句子落地 / 数字跳出 / 结论重拍 |
| `/canvas-studio/remotion/fx/impact-zoom-quick.mp3` | 1.25s | 元素砸落 / 快速推近 |
| `/canvas-studio/remotion/fx/sweep-scifi-fast.mp3` | 1.25s | 数据飞线 / 弧线生长 / 字句浮现 |
| `/canvas-studio/remotion/fx/whoosh-fast.mp3` | 1.80s | 通用转场 / 元素飞出 |
| `/canvas-studio/remotion/fx/shimmer-sparkle-sweep.mp3` | 3.03s | 高光扫过 / 强调 / 加冕 |
| `/canvas-studio/remotion/fx/impact-deep-whoosh.mp3` | 4.10s | 段首 / 大标题进场（长尾） |
| `/canvas-studio/remotion/fx/camera-autofocus.mp3` | 9.64s | 槽位轮换 / 换词咔哒（**太长，非连续对焦场景别用**） |

> ⚠️ **sfx 条目一旦触发就整条播完，无法裁剪**（契约里没有 `durationInFrames`）。素材时长 = 实际占用时长，排布时按上表避让；表格按定时长升序，点状场景优先用前几行。
> 这 12 支都是外部素材 ⇒ **`pan` 一律被忽略并发 warning**，别写。
> 混音总量：`gain` 合计建议 ≤ 2，否则旁白会被压。授权与 SHA-256 见 `assets/audio/sfx/ATTRIBUTION.md`。

### 编排体检回执（lint）

`validateManifest` 会在返回值的 `warnings` 里带上 `[编排体检 ML-xx] …` 条目，`render_composition`
的结果里还有 `report.lint: [{ code, at }]` 可计数。**只 warning、不拒收**。12 条：

| Code | 触发 | 怎么改 |
| --- | --- | --- |
| ML-01 | ≥3 条内容轨同帧入场且都带动画 | 错峰 3–6 帧，或用 `startAfter` |
| ML-02 | 轨在片尾前结束、无 `exit`、无尾部淡化/转场 | 加 `exit` |
| ML-03 | `animate.durationInFrames < 6` | 低于 6 帧观感是抖动 |
| ML-04 | 动画 > 45 帧且位移 < 10% | 缩到 18–30 帧或加大位移 |
| ML-05 | 有位移/缩放却用 `linear` | 换 `easeOutCubic` 及以上 |
| ML-06 | 转场窗口 < 6 帧 | 拉长到 8–20 帧 |
| ML-07 | 同帧 ≥4 条轨在动 | 1 主 2 次，其余错峰 |
| ML-08 | 全片 `exit` 数为 0 且轨数 ≥ 5 | 片尾统一退场 |
| ML-09 | 动画端点 `x`/`y` 超出 0–100 | 元素会跑出画 |
| ML-10 | 静态时长占比 > 70% | 加运动或缩短镜头 |
| ML-11 | 字幕超 3 行（720p） | 拆句或缩字号 |
| ML-12 | 单行超 28 字 | 同上 |

不想要这些提示可在 `meta` 里写 `"lint": "off"`。

### 渲后抽帧与报告（自查用）

`render_composition` 的结果里：

- `frames: [{ frame, url }]` —— **结构帧**（0 / 末帧 / 各轨起止 ±2）∪ spot-check 请求帧，
  再补 4 张均匀抽帧 + 转场中点，总计上限 8（CV-447 P1-C：结构帧优先，防漏检「双地球」「0 帧空画面」）。
  图片是 **JPEG q0.85**（CV-447 P1-B；同预算可多回灌 4 倍张数），判据类看它、像素级精读走 `image_crop`（PNG）。
  **先看这几张图再向用户汇报**：字压边、元素出画、转场叠影只能在这上面看出来；
- `report: { quality, frames, totalMs, msPerFrame, encodeMs, bytes, bitrateKbps, width, height, sampledFrames, warm, lint }`
  —— 这条片花了多久、质量档是否生效、哪几条 lint 命中。慢得离谱时先看 `msPerFrame` 与 `encodeMs` 的占比。

## 实现细节（读源码才看得到，2026-10 真机踩过）

> 这一节是**组件层实现事实**，不是约定。写 manifest 时按它避开，比渲染完再改省一轮。
> `tests/manifest-contract-doc.test.mjs` 会把这批"文档断言"回去对源码 —— 源码改了而文档没跟，测试会红。

| # | 实现事实 | 你该怎么做 |
| --- | --- | --- |
| 1 | `shape:"circle"` 的直径**只由 `box.w` 决定**（实现是 `height:0` + `paddingBottom: w%`，高度按父**宽**解析），**`box.h` 被忽略** | 画圆只给 `w`；想要椭圆用 `shape:"path"` 或 `transform.scale` 拉一个圆 |
| 2 | `shape:"line"` 的 `box.x` 是**左边缘**，不是中心（它把居中用的 `translateX(-50%)` 换成了 `translateX(0)`） | 要让一条线看起来居中，`x` 按 `50 - w/2` 写 |
| 3 | `bullets` 的文字色**硬编码** `#e6edf3`；`accentColor` 只改**圆点**颜色 | 表盘/卡片里要多色文字，只能用 `shape` 拼，或换 `subtitle` |
| 4 | `bullets` 的圆点**常显、无开关**；圆点 18px + 右边距 24px ⇒ 文字左缘固定偏 **42px**；容器宽 = `min(900, max(300, 画布宽×90%))`，**折行用的文字可用宽再扣这 42px**（0B/CV-461 起；此前是写死 900 且折行也按 900 算） | 按像素对齐时把这 42px 算进去；480p（864 宽）上容器会收到画布内，不再溢出画面 |
| 5 | `bullets` 的 `anim:"typewriter"` 用**整卡的轨内帧**推进，多行会同时开始打字 | 要"一行打完再打下一行"，必须**拆成多条 textCard 轨**，各自错开 `startFrame` |
| 6 | `variant:"title"` 带**全屏蒙版** `rgba(0,0,0,0.35)`；`variant:"subtitle"` 固定**底部居中** | 想要"左栏大标题"用 `bullets` + `transform.x`，不要用 title 硬挪 |
| 7 | 自动排版**只缩不放**：`fitTextPolicy` 从 `baseFontPx` 以 0.94 递减收缩，永不放大 | 想让标题更大，改 `transform.scale`，别指望字号自适应 |
| 8 | `shape` 的 `box` **不能被 `animate` 动画**；`shapeTransform` 只有 `scale` / `rotation`，**没有位移** | 用 `animate` 的 `x/y` 动位置（见第 9 条），不要试图动画 `box` |
| 9 | 但 `animate.from/to` 里的 `x/y` **会覆盖 `box.x/y`**（`positionDeclared` 以 animate 为准） | "以 `box` 定初始位置、只动 y"是可行的：`animate` 里只写 `y`，`x` 保持 `box` |
| 10 | `transition` 作用于 `fromTrackId` / `toTrackId` 的**整条轨**，不是单个元素 | "只擦除某一行/某个块"做不到；要么拆轨，要么用 `exit` 淡出模拟 |
| 11 | `fx:"glow"` 的发光色**固定冷蓝** `rgba(120,190,255,…)`，不可配 | 要暖色光晕就用 `shape` + 半透明径向渐变自己画 |
| 12 | `meta.look.temperature` 的角度**按强度缩放**：暖（正）= `sepia(0.28·t)` + `hue-rotate(-12·t)°`；冷（负）= `saturate(1-0.22·t)` + `hue-rotate(+14·t)°`（`t=|temperature|`，不垫 sepia） | **要冷调必须给负值**（如 `-0.55`），给 0 等于不调、给正数是反方向；冷调是「低饱和+微偏青」，不是整幅换色相 |
| 13 | `shape:"path"` 的 `d` 是 **0–100 双轴百分比**且 `preserveAspectRatio="none"`（非等比） | 16:9 下画"正圆感"的曲线要按 `rx : ry ≈ 1 : 0.5625` 补偿 |
| 14 | `box` 的 `w` / `h` 是**画布百分比**，不是像素；父容器变了它跟着变 | 换算像素时一律 `百分比 × 画布宽/高 ÷ 100`，别写死 px |
| 15 | `meta.durationInFrames` 必须 **等于** `max(startFrame + durationInFrames)`；`exit.durationInFrames` 必须 **≤ 轨道时长** | 改末尾轨的时长后同步改 `meta`；`exit` 只能在长轨上用，别给 1 帧轨写 10 帧退场 |
| 16 | `render_composition` **不要传 `projectId`**（省略即按当前项目解析）；长 manifest 走 `manifestPath` 绝对路径 | 内联超 ~30KB 会被入参截断，尾部完整性校验会当场拒收，白烧一轮 |

> 像素定位（素材上的屏幕/主体矩形）：用 `inspect_image` —— 先 `mode:"grid"` 看空间分布，
> 再用 `bbox-dark` + `region` 拿精确矩形。它给的是**扫描区内的包络**，不是连通域；
> 深色目标压在深色背景上时会退化成整块区域（覆盖率 >90% 会显式告警），别拿那次结果去定位。

## 文字放不下时会发生什么（0B · CV-461）

三条事实，写文案前先认清：

1. **渲染只缩字号，不截断**：从基准号（`title` 84 / `bullets` 48 / `subtitle` 44 或按盒高算）以
   0.94 递减，最低到 **0.55×基准**；再放不下就是「溢出」。
   **基准号是按 1080 高画布的设计值**，实际字号 = 基准号 × (画布高 ÷ 1080)：16:9 的
   1920×1080 恰好是 84，竖版 1080×1920 是 149。所以竖版能塞的字比横版少，别照抄横版字数。
2. **溢出会被那一层的 `overflow:hidden` 静默裁掉** —— 所以 0B 起有两条出口：
   - **校验期**（`validateManifest`，Node 无 canvas，只能按字符宽估算）：出 **warning**，
     **不拒收**（估算没资格拦一份能渲的 manifest；也是为了让校验期就能早发现）；
   - **渲染前**（浏览器里按真实字形实测）：逐条进 `report.textFit`
     （`overflow` / `atMinFont` / `lines` / `maxWidthPx` / `fontPx`），溢出的同时进 `warnings`，
     文案里带「压到 N 字以内 / 加大 box」两条出路。
3. **看到 `overflow: true` 怎么改**（按优先级）：
   ① 把文案压到建议字数以内（建议值按汉字全角宽反算，中英混排能多装几个）；
   ② 加宽 / 加高该轨 `box`（`atMinFont: true` = 缩号已经救不回来，必须动文案或盒子）；
   ③ 换形态：`title` 只有 2 行、`bullets` 6 行、`subtitle` 按盒高 1–3 行、`dataCard` 标题
      折行数超过设计行数会被盒子上下裁。

> **"校验通过" ≠ "字都在"** —— 0B 之前正是这个空档：`validateManifest` 说 `ok`、`warnings` 空，
> 成片却把字裁了（`原型-check-fit.mjs` 的最小复现）。现在以 `report.textFit` 为准，
> `report` 里没有这一项 = 客户端没上报（老版本），不代表没问题。

## 硬约束（违反即校验失败或不达预期）

0. **顶层 `id` 必填**（非空字符串，如 `"cmp-0001"`）。校验器会直接报 `manifest.id 必须是非空字符串`；
   上面「顶层结构」的示例里它只写了"唯一 id"，容易被当成可选项 —— 它不是。
   不想手写整份时用 `scaffold_manifest` 生成骨架（已带 `id` / `meta` / 时长自洽），再往上加轨道。
1. `meta.durationInFrames` 与 `max(track.endFrame)` 偏差 > 1 帧会 warning，请让两者一致；任一轨超出总时长会 warning 并在渲染时按 `meta` 裁切。
2. 轨道 `id` 必须唯一，否则报错。
3. **`src` 只接受** `/canvas-studio/assets/...` 同源 URL，或**位于本项目资产目录内**的绝对路径（宿主会物化为同源 URL；目录外的绝对路径会被拒收 —— 渲染进程在浏览器环境取不到域外文件）；任何 `http(s)://`、协议相对 `//` 一律拒绝（防外链）。
4. `meta.width` / `height` / `fps` / `durationInFrames` 必须是有限正数（帧数为正整数）。
5. CSS 层叠（z-index）在客户端渲染器里**不支持**：叠放顺序由 `tracks` 数组顺序决定，后写在上层——要压底先把背景 shape 放前面。
6. 转场窗口应落在相邻两轨的重叠区，否则过渡可能不可见（warning）。
7. `animate.easing` 只接受「三期新增：编排与质感」那节列的 13 档白名单；`scale` 必须 > 0；
   `opacity` 限 0–1；`fadeFrames` 是 ≥ 0 的整数。**契约外字段不会生效**（例如把 `animate` 写成
   `animation`、把 `transform` 写成 `position`）—— 宿主会把它们列进 `warnings` 回传。
   看到这类 warning 请照本手册改正字段名后重跑，**不要当成"已经生效"**。
8. **位置来源互斥**：`orbit` 与 `transform.x/y`、`animate.from/to` 的 `x/y` 只能有一处（同时写即报错）。
9. `orbit.radius` 必须在 `(0, 100]`；`orbit.center.x/y` 必须在 0–100；`periodInFrames` 若显式给必须 > 0
   （不给则取本轨 `durationInFrames`，此时该轨时长必须合法）。
10. `shape:"path"` 必须给 `d`；`strokeWidth` 在 `(0, 100]`；`draw.to` 在 0–1，
    `draw.durationInFrames` 是正整数（不给则取本轨时长，该轨时长必须合法）。
11. `fx` 是单值枚举（`glow` / `stroke` / `shadow` / `blur` / `maskFade`），**不要传数组**。
12. `audioViz` 的 `bars` 是 1–128 整数、`gain` 在 0–4、`heightPercent` 在 `(0, 100]`、
    `mode` 只允许 `bars` / `mirror` / `line`、`position` 只允许 `bottom` / `top`、
    `smoothing` 在 0–0.9；`src` 同样受同源约束。
13. 三期字段的类型边界：`exit.durationInFrames` / `exit.gapFrames` / `trimBeforeFrames` 是 ≥0 整数，
    `playbackRate` 在 `(0.1, 4]`，`volume` / `softness` / `smoothing` / `look.*` 是 0–1（`contrast` /
    `saturation` / `brightness` 除外），`blend` 是单值枚举。越界会直接报错点名该轨。

## 事件与一致性

- Manifest 引用的每条素材轨 `src` 要能解析到本项目资产；宿主会核对存在性 —— **缺失或不可用即拒绝渲染**（`CS-USER-ERR`，不落节点）。video 轨的声明时长与 ffmpeg 真值偏差 > 0.5s 会以 warning 回传并按真值校正（见 SKILL.md「缺素材会被直接拒收」）。
- `global.fontFamily` / `global.fonts` 的写法见 `references/fonts.md`。
- 科普脚本与卡片节奏见 `references/explainer-patterns.md`。
