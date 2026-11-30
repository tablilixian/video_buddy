<!-- 机器生成：node scripts/gen-card-rules.mjs；请勿手改（改卡注册表后重跑，门禁 tests/card-rules-drift.test.mjs 会红） -->

# 卡解析规则（从注册表 + generate() 产物生成）

> **这是「copy 到底怎么拆」的唯一权威清单**——卡目录（`card-catalog.generated.md`）只答
> 「有哪些卡、内容放哪」，本表答「怎么写 copy / label、卡支持什么、坏了换哪张」。
> **选卡读卡目录，写 copy 读本表。** 每一格都是探针跑出来的产物观察，不是源码注释。

列口径：

- **copy 解析规则**：`分段` = 实测能把多段拆开的分隔符；`→` 后面是段落的去向字段。
  「每段整句上画面」= 键:值 写法不会拆 k/v（写了冒号也当普通文字）。
- **容量**（`条 / 行`）：**这张卡装得下多少**——喂 8 条探针后产物里还剩几条（`不限条` = 不截断，但超出行数会溢出/缩字，不是"安全"），以及正文最多显示几行（由 textCard 变体决定）。**写文案前先看这列**：`4 条 / 3 行` 的卡塞 6 条要点，后 2 条会直接消失。
- **素材槽**：`assetSlots` 里能写的**键名**（`(选)` = 可选槽，缺图自动降级、不报错）。卡目录的「素材」列只说几张，槽名只有本列有 —— 猜错名字不会报错，图会静默丢掉。
- **highlights / dataSource**：`✓` = 传了真的进产物（R11 的分段着色 / 数据来源标注）；`—` = 不支持，传了被忽略。
- **data 键**（D5）：该卡消费的 `ctx.data` 结构化数值键（spec 写 `data: { "半径": 384 }` 时能传哪些键）；`—` = 不消费。键由卡注册时 `dataKeys` 声明，产物响应该卡的单测保证。
- **同义卡**：主体轨型相同且素材依赖相同（渲染坏了 / 想换观感时按这列换，第 0 档降级）。

| 卡 | copy 解析规则 | 容量 | 素材槽 | label | highlights | dataSource | data 键 | 同义卡 |
|---|---|---|---|---|---|---|---|---|
| A1 | 多行 ｜ 分段: 换行 ｜ 每段整句上画面 → text | 不限条 / 2 行 | — | 多行 | ✓ | — | — | A2 A4 A5 A6 ANA1 |
| A2 | 多行 ｜ 分段: 换行 ｜ 每段整句上画面 → text | 不限条 / 2 行 | — | 多行 | ✓ | — | — | A1 A4 A5 A6 ANA1 |
| A4 | 多行 ｜ 分段: 换行 / 全角； / 半角; ｜ 每段整句上画面 → text | 6 条 / 3 行 | — | 多行 | — | ✓ | — | A1 A2 A5 A6 ANA1 |
| A5 | 多行 ｜ 分段: 换行 ｜ 每段整句上画面 → text | 不限条 / 2 行 | — | 多行 | ✓ | — | — | A1 A2 A4 A6 ANA1 |
| A6 | 多行 ｜ 分段: 换行 ｜ 每段整句上画面 → text | 不限条 / 2 行 | — | 多行 | ✓ | — | — | A1 A2 A4 A5 ANA1 |
| ANA1 | 多行 ｜ 分段: 换行 ｜ 每段整句上画面 → text | 不限条 / 2 行 | — | 多行 | — | — | panel ratioText accentA accentB axisFlow left right | A1 A2 A4 A5 A6 |
| B1 | 键:值 ｜ 分段: 换行 / 全角； / 半角; / 半角竖线 / 全角｜ ｜ 段内按冒号拆 → k + v | 4 条 / 3 行 | — | 多行 | — | ✓ | dataSource | A1 A2 A4 A5 A6 |
| C2 | 多行 ｜ 分段: 换行 ｜ 每段整句上画面 → text | 不限条 / 2 行 | mainVisual(选) | 多行 | — | — | — | DAT4 DAT5 FX1 FX2 FX4 |
| CAM1 | 多行 ｜ 分段: 换行 ｜ 每段整句上画面 → text | 不限条 / 3 行 | shotImage(选) | 不用 | — | — | zoomTarget shakePower | E1 UI1 |
| CAM2 | 多行 ｜ 分段: 换行 ｜ 每段整句上画面 → text | 不限条 / 3 行 | shotImage(选) | 不用 | — | — | — | CAM4 DEM1 FX3 OUT1 RHY2 |
| CAM3 | 多行 ｜ 分段: 换行 ｜ 每段整句上画面 → text | 不限条 / 2 行 | shotImage(选) | 多行 | — | — | — | A1 A2 A4 A5 A6 |
| CAM4 | 多行 ｜ 分段: 换行 ｜ 每段整句上画面 → text | 不限条 / 2 行 | shotImage(选) | 多行 | — | — | — | CAM2 DEM1 FX3 OUT1 RHY2 |
| DAT1 | 数值串 ｜ 分段: 换行 ｜ 数字对被单独取用 → text（非数字落 0 且不显字，实测 DAT1） | — | — | 多行 | — | — | — | A1 A2 A4 A5 A6 |
| DAT2 | 数值串 ｜ 分段: 换行 ｜ 数字对被单独取用 → v（非数字落 0 且不显字，实测 DAT1） | 1 条 | — | 多行 | — | — | — | A1 A2 A4 A5 A6 |
| DAT3 | 键:值 ｜ 分段: 换行 / 全角； / 半角; / 半角竖线 / 全角｜ ｜ 段内按冒号拆 → labels+values | 5 条 / 3 行 | — | 多行 | — | — | — | — |
| DAT4 | 不用 copy（写了也不上画面） | — | shotBefore(选) shotAfter(选) | 多行 | — | — | — | C2 DAT5 FX1 FX2 FX4 |
| DAT5 | 多行 ｜ 分段: 换行 ｜ 每段整句上画面 → text | 不限条 / 3 行 | wideShot(选) | 不用 | — | — | — | C2 DAT4 FX1 FX2 FX4 |
| DAT6 | 键:值 ｜ 分段: 换行 / 全角； / 半角; ｜ 段内按冒号拆 → labels+values | 不限条 / 3 行 | — | 多行 | — | — | — | A1 A2 A4 A5 A6 |
| DAT7 | 多行 ｜ 分段: 换行 ｜ 每段整句上画面 → text | 不限条 / 3 行 | — | 多行 | — | — | periodA periodB alignAt | A1 A2 A4 A5 A6 |
| DEM1 | 多行 ｜ 分段: 换行 ｜ 每段整句上画面 → text | 不限条 / 3 行 | — | 多行 | — | — | path span periodSec radius radiusY bodies arrowLen count distribution motion dotPx flow keys | CAM2 CAM4 FX3 OUT1 RHY2 |
| DEM2 | 多行 ｜ 分段: 换行 ｜ 每段整句上画面 → text | 不限条 / 3 行 | — | 多行 | — | — | amp waves periodSec points spread grow | A1 A2 A4 A5 A6 |
| DEM3 | 多行 ｜ 分段: 换行 ｜ 每段整句上画面 → text | 不限条 / 3 行 | — | 多行 | — | — | rings periodSec count distribution motion dotPx | — |
| E1 | 多行 ｜ 分段: 换行 ｜ 每段整句上画面 → text | 不限条 / 3 行 | scene(选) | 多行 | — | — | — | CAM1 UI1 |
| FX1 | 多行 ｜ 分段: 换行 ｜ 每段整句上画面 → text | 2 条 / 3 行 | shotImage(选) | 多行 | — | — | — | C2 DAT4 DAT5 FX2 FX4 |
| FX2 | 多行 ｜ 分段: 换行 ｜ 每段整句上画面 → text | 不限条 / 2 行 | shotImage(选) | 不用 | — | — | zoomTarget flashFrames | C2 DAT4 DAT5 FX1 FX4 |
| FX3 | 多行 ｜ 分段: 换行 ｜ 每段整句上画面 → text | 不限条 / 3 行 | — | 不用 | — | — | — | CAM2 CAM4 DEM1 OUT1 RHY2 |
| FX4 | 多行 ｜ 分段: 换行 ｜ 每段整句上画面 → text | 不限条 / 3 行 | shotImage(选) | 不用 | — | — | — | C2 DAT4 DAT5 FX1 FX2 |
| FX5 | 多行 ｜ 分段: 换行 ｜ 每段整句上画面 → text | 不限条 / 2 行 | shotImage(选) | 不用 | — | — | — | C2 DAT4 DAT5 FX1 FX2 |
| FX6 | 不用 copy（写了也不上画面） | — | — | 不用 | — | — | cols rows waveSpeed travel overshoot secondWaveStart hotThreshold | — |
| INT1 | 多行 ｜ 分段: 换行 ｜ 每段整句上画面 → text | 不限条 / 3 行 | shotImage(选) | 不用 | — | — | — | C2 DAT4 DAT5 FX1 FX2 |
| INT2 | 多行 ｜ 分段: 换行 ｜ 每段整句上画面 → text | 5 条 / 3 行 | shotImage(选) | 多行 | — | — | — | C2 DAT4 DAT5 FX1 FX2 |
| INT3 | 多行 ｜ 分段: 换行 ｜ 每段整句上画面 → text | 不限条 / 3 行 | — | 多行 | — | — | — | UI4 |
| INT4 | 多行 ｜ 分段: 换行 ｜ 每段整句上画面 → text | 不限条 / 3 行 | voiceClip(选) | 不用 | — | — | — | A1 A2 A4 A5 A6 |
| OPN1 | 多行 ｜ 分段: 换行 ｜ 每段整句上画面 → text | 不限条 / 2 行 | — | 不用 | — | — | — | A1 A2 A4 A5 A6 |
| OPN2 | 多行 ｜ 分段: 换行 ｜ 每段整句上画面 → text | 不限条 / 2 行 | shotImage(选) | 不用 | — | — | — | A1 A2 A4 A5 A6 |
| OPN3 | label 缺省时用 copy（整段原样；label 优先，填了 label 就不看 copy） | — | — | 多行 | — | — | — | A1 A2 A4 A5 A6 |
| OPN4 | 多行 ｜ 分段: 换行 ｜ 每段整句上画面 → text | 不限条 / 3 行 | shotImage(选) | 不用 | — | — | — | C2 DAT4 DAT5 FX1 FX2 |
| ORB1 | 多行 ｜ 分段: 换行 ｜ 每段整句上画面 → text | 不限条 / 3 行 | core(选) satellite(选) | 多行 | — | — | radiusX radiusY eccentricity periodSec startAngle bodies scaleNearFar tiltX labels | A1 A2 A4 A5 A6 |
| OUT1 | 多行 ｜ 分段: 换行 ｜ 每段整句上画面 → text | 不限条 / 2 行 | — | 不用 | — | — | — | CAM2 CAM4 DEM1 FX3 RHY2 |
| OUT2 | 多行 ｜ 分段: 换行 / 半角; ｜ 每段整句上画面 → text | 3 条 | — | 不用 | — | — | — | — |
| OUT3 | 多行 ｜ 分段: 换行 ｜ 每段整句上画面 → text | 不限条 / 2 行 | shotA(选) shotB(选) shotC(选) | 多行 | — | — | — | A1 A2 A4 A5 A6 |
| P1 | 多行 ｜ 分段: 换行 ｜ 每段整句上画面 → text | 不限条 / 2 行 | partnerLogos(选) | 不用 | — | — | — | — |
| P3 | 多行 ｜ 分段: 换行 / 全角； / 半角; ｜ 每段整句上画面 → k | 不限条 / 3 行 | — | 多行 | — | — | — | A1 A2 A4 A5 A6 |
| P5 | 多行 ｜ 分段: 换行 ｜ 每段整句上画面 → text | 不限条 / 2 行 | — | 多行 | — | — | fontPx scrollSpeed | — |
| RHY1 | 不用 copy（写了也不上画面） | — | shotA(选) shotB(选) shotC(选) | 不用 | — | — | — | C2 DAT4 DAT5 FX1 FX2 |
| RHY2 | 多行 ｜ 分段: 换行 ｜ 每段整句上画面 → text | 不限条 / 3 行 | shotImage(选) | 不用 | — | — | — | CAM2 CAM4 DEM1 FX3 OUT1 |
| RHY3 | 多行 ｜ 分段: 换行 ｜ 每段整句上画面 → text | 不限条 / 3 行 | shotA(选) shotB(选) | 不用 | — | — | — | C2 DAT4 DAT5 FX1 FX2 |
| RHY4 | 不用 copy（写了也不上画面） | — | shotA(选) shotB(选) shotC(选) shotD(选) | 不用 | — | — | — | C2 DAT4 DAT5 FX1 FX2 |
| TRN1 | 多行 ｜ 分段: 换行 ｜ 每段整句上画面 → text | 不限条 / 2 行 | shotNext(选) | 不用 | — | — | — | A1 A2 A4 A5 A6 |
| TRN2 | 多行 ｜ 分段: 换行 ｜ 每段整句上画面 → text | 不限条 / 3 行 | shotNext(选) | 不用 | — | — | — | A1 A2 A4 A5 A6 |
| TRN3 | 多行 ｜ 分段: 换行 ｜ 每段整句上画面 → text | 不限条 / 3 行 | shotNext(选) | 不用 | — | — | — | A1 A2 A4 A5 A6 |
| TRN4 | 不用 copy（写了也不上画面） | — | — | 多行 | — | — | — | A1 A2 A4 A5 A6 |
| TRN5 | 多行 ｜ 分段: 换行 ｜ 每段整句上画面 → text | 不限条 / 3 行 | tiles(选) | 不用 | — | — | — | — |
| TYP1 | 多行 ｜ 分段: 换行 ｜ 每段整句上画面 → text | 不限条 / 2 行 | — | 多行 | — | — | — | A1 A2 A4 A5 A6 |
| TYP2 | 多行 ｜ 分段: 换行 ｜ 每段整句上画面 → text | 不限条 / 2 行 | — | 不用 | — | — | — | A1 A2 A4 A5 A6 |
| TYP3 | 多行 ｜ 分段: 换行 / 全角； / 半角; / 半角竖线 / 全角｜ ｜ 每段整句上画面 → text | 3 条 / 2 行 | — | 不用 | — | — | — | CAM2 CAM4 DEM1 FX3 OUT1 |
| TYP4 | 多行 ｜ 分段: 换行 ｜ 每段整句上画面 → text | 不限条 / 2 行 | — | 不用 | — | — | — | A1 A2 A4 A5 A6 |
| TYP5 | 首段（只用第一段，整段原样上画面；后面的段不上画面） | 1 条 / 2 行 | — | 不用 | — | — | — | A1 A2 A4 A5 A6 |
| TYP6 | 多行 ｜ 分段: 换行 ｜ 每段整句上画面 → text | 不限条 / 2 行 | — | 不用 | — | — | — | CAM2 CAM4 DEM1 FX3 OUT1 |
| UI1 | 多行 ｜ 分段: 换行 ｜ 每段整句上画面 → text | 6 条 | — | 不用 | — | — | — | CAM1 E1 |
| UI2 | 多行 ｜ 分段: 换行 ｜ 每段整句上画面 → text | 不限条 / 3 行 | cardShot(选) | 不用 | — | — | — | C2 DAT4 DAT5 FX1 FX2 |
| UI3 | 多行 ｜ 分段: 换行 ｜ 每段整句上画面 → text | 4 条 / 6 行 | — | 不用 | — | — | — | A1 A2 A4 A5 A6 |
| UI4 | 多行 ｜ 分段: 换行 ｜ 每段整句上画面 → text | 5 条 / 3 行 | — | 多行 | — | — | — | INT3 |
| UI5 | 键:值 ｜ 分段: 换行 / 全角； / 半角; / 半角竖线 / 全角｜ ｜ 段内按冒号拆 → text+k + v+w | 3 条 | — | 不用 | — | — | — | A1 A2 A4 A5 A6 |
| UI6 | 多行 ｜ 分段: 换行 ｜ 每段整句上画面 → text | 不限条 / 3 行 | — | 不用 | — | — | — | A1 A2 A4 A5 A6 |

## 已知坑（实测踩过，别再踩）

- **键:值 卡的 v 非数字会落序号**：写 `买入\n卖出` 得到 labels=[买入,卖出]、values=[1,2]——
  想要真数值必须写 `买入:99`。数值串卡（DAT1 式）相反：非数字直接落 0 且不显字。
- 逐字卡（OPN3 式）把字符逐个上画面：copy 长度就是字数，分段符无意义。
- 「同义卡」只保证**主体轨型相同**，观感细节（动效 / 配色）仍有差异——换卡后重跑 scaffold_manifest 看体检回执。
