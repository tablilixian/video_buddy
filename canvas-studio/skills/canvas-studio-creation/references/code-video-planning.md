# 代码视频拍点规划（从 Admuse 复刻路由翻译）

> **什么时候用**：web-native 路线、分镜定稿之后、写 HTML 之前。机制镜先过 `web-native-authoring.md` §3.5
> 的「要素清单 + 机位 + 可见性」；**所有镜**都过这一页的「拍点表 + 运动结构」。
> 来源：Admuse `rea-remake-v2/routes/code.md` / `code-standard.md` / `code-precise.md`（按我们的分镜制改写，
> 不引入它的 `pages` / `motion_groups` JSON 记录格式）。

## 1 拍点表：写镜前先填这张表

每个上屏元素一行；没有表就不开写。填完它，页面结构（DOM 层序）、`@keyframes` 起止秒、`data-bind` 槽位键就都定了。

| 元素 | 槽位键（`data-bind`） | 入场（起止秒 + 动作） | 停留 | 退场 | 运动结构（10 选 1） | 取自哪个模板部件 |
|---|---|---|---|---|---|---|
| 主标题第一行 | `l1` | 0.2–0.9s 上浮 48px + 淡入 | 0.9–5.2s | 无（整镜） | `simple_transform` | c02 文字层 |
| 强调条 | `l2` | 0.6–1.1s 横向生长 | 1.1–5.2s | 无 | `mask_morph` | 自写（`scaleX`） |
| 三张商品卡 | `l3_1`–`l3_3` | 1.2 / 1.32 / 1.44s 依次滑入 | 到 6s | 结尾淡出 | `stagger` | c06 逐字结构 |

写法约定：

- **起止秒**一律用**镜局部秒**（0 = 本镜首帧），与 `data-shot-seconds` 同一口径；跟旁白走的元素写「取 `tts_narration` 实测 / 词时间」，不要写估算值。
- **槽位键**与 `dataJson` 同名；同一文案在多个位置出现（如 marquee 重复 3 份）可以共用一个键。
- **运动结构**只选一个主结构；确实同时具备两种（如「逐字出现 + 遮罩揭示」）就写两个，按最高档定档。
- **模板部件**写 `code-video-templates/` 里的文件名或「自写」；能从模板抄就不要自写。

## 2 十种运动结构（Admuse 原表翻译 + CSS 实现提示）

| 结构 | 含义 | 档位 | web-native 做法（纯 CSS） |
|---|---|---|---|
| `static` | 静止阶段 | 标准 | 无动画（WN-06 允许静态镜）；静止段与运动段分开记 |
| `simple_transform` | 整组普通淡入 / 平移 / 缩放 / 旋转，无内部错峰 | 标准 | 单条 `@keyframes` + `animation-delay` |
| `speech_reveal` | 普通随词显隐、打字、换行、点亮 | 标准 | `steps()` 离散关键帧，或按旁白时间切 `visibility` 窗口 |
| `stagger` | 多元素 / 字母按各自轨迹、姿态或不同节奏错峰 | **精修** | 每个元素独立 `animation-delay`；错峰步长写进拍点表 |
| `reassembly` | 元素拆散、重组、成句、再拆散 | **精修** | 多 `<span>` 各自 `@keyframes`；整组用父级 `animation-delay` 串联 |
| `mask_morph` | 复杂遮罩、形状变形、透视变化或揭示 | **精修** | `clip-path` / `mask` 关键帧；`transform: perspective()` 做透视 |
| `linked_motion` | 父子层、外框与内容差异运动、视差、相互带动 | **精修** | 父子不同位移/缩放曲线；同一条 `@keyframes` 内分属性写 |
| `cut_crossing` | 同一元素在切点两侧连续运动 | **精修** | 跨镜同元素在相邻两镜用同向同速位移，尾帧/首帧位置对齐（三帧预览重点查切点） |
| `zoom_ui` | 整屏推拉摇移与界面 / 内容联动 | **精修** | 整镜 `push`（`scale`）+ 内容层反向/差分位移 |
| `counter` | 计数器、进度条、数字滚动 | **精修** | 进度条 `scaleX` / `stroke-dashoffset`；数字滚动用 `@property` + `counter()` 或逐位 `steps()` |

**定档规则**：拍点表里任一元素命中精修结构 ⇒ 本镜按精修档走（见 §3）；整镜只有 `static` / `simple_transform` / `speech_reveal` ⇒ 标准档。

## 3 两档做法（标准 / 精修）

### 标准档（本作业 agent 自行实现）

- 优先从 `code-video-templates/` 选模板改（见 `web-native-authoring.md` §2.1），或照 §2 骨架写。
- 模板时长（2.3–4.5s）与真实镜长不一致时，先复制到镜目录再用
  `node canvas-studio/skills/canvas-studio-creation/tools/code-video-retime.mjs --html <镜页.html> --to <镜长秒>` 整体缩放时间轴（关键帧百分比不动）。
  **不要写 `canvas-studio/scripts/...`**：创作会话的禁读源码守卫会拒收该路径（真机 2026-12-21 连撞 10 次）；工具在 `skills/` 下，守卫放行。
- 缩放只拉长既有节拍，**模板原有的空档与满屏斜纹也会被等比拉长**：工具改完会自动把 >0.35s 的满屏斜纹压到 0.35s，并打印「时间轴自检」空拍清单（时刻 + 占比 + 「把 lN 提前到 ≤X%」）。
  **必须按提示改 `-vis` 百分比 / 补层，再用 `--audit` 复查到 `✅ 无空拍` 才去写镜**（见 `code-video-templates/README.md`「空拍 / 满屏斜纹层」）；末段不得留纯底，也不得出现被画幅裁切的半个字。
- 写镜前填拍点表；写完按 `web-native-authoring.md` §7 三帧预览（0 / 中段 / 末段）自查。
- 预览时刻取**每拍入场后 0.3s** 与**末段**，不要只取整镜均匀四帧。

### 精修档（逐状态对照）

- 在标准档基础上加两项：
  1. **逐状态预览**：按拍点表每个元素的「入场 / 停留 / 退场」各取一帧（`web_preview_open` 的 `atFrame` 对应到秒），逐个元素核对位置、尺寸、时间误差 ≤ 1 帧；
  2. **同帧对照**：复刻类任务把参考片同一时刻的帧与页面帧并排看（`web_render_shot` 的评审拼版图 + 参考片截图），逐项写「哪一格看到什么」。
- 精修档仍是一镜一个页面、一份 `dataJson`；**不拆成多段产物**，也不引入第二套时间轴。
- CSS 做不了的（逐帧物理、粒子、3D 着色器）：3D 走 `web-native-authoring.md` §2.5 的 `data-wn-three` 脚本契约；仍做不了就换 Remotion 路线，**不要硬用 CSS 糊**。

## 4 时间轴口径

- `t=0` 对应本镜首帧；`data-shot-seconds` 取故事板当前镜长（代码路线以 `tts_narration` 实测回写为准，见 `web-native-authoring.md` §6）。
- 跟旁白走的元素：出现 / 变色 / 退出按旁白实测时间换算成镜局部秒。
- 跟画面动作走的元素：按分镜 `acceptance` 里写的动作时刻。
- 动效关键帧按动作段内的**归一化进度**排：动作段 `[a, b]` 内第 40% 处发生的事，写成关键帧 `a + 0.4*(b-a)`。
- 末段必须有实质动作撑到镜时长 60% 之后（WN-06）；`infinite` 环境循环不算覆盖。

## 5 翻译说明与边界

- 本文的「10 种运动结构 / 标准与精修两档 / 归一化进度 / 同帧对照」来自 Admuse `rea-remake-v2` 的 code 路由文档；
  「拍点表」是把它的 `elements` + `motion_groups` + `animations` 记录压成写镜前的一张表，字段名换成我们的分镜口径。
- **不搬**它的 `pages` / `motion_groups` / `execution.json` 记录格式与 Python 脚本链：我们的 SSOT 是故事板 + 镜目录 HTML。
- 结构表里的「CSS 实现提示」是我们补的，不是 Admuse 原文；做不到的结构已明确标注「换 Remotion / 3D 契约」。
