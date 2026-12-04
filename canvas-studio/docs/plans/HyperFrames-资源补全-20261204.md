# HyperFrames 资源补全方案（2026-12-04）

> 对象：`skills/hyperframes-mechanics/vendor/hyperframes/` 的归档范围。
> 结论先说：**文本引进来了，但「可抄的成品资源」被一条过窄的白名单切掉了 16 个 Markdown**，
> 其中 13 份正是上游 13 套视觉风格的设计令牌规格。本文只做「补全 + 修口径」，
> 不新增能力、不做风格映射、不引上游运行时。

---

## 1. 现状（都是核实过的，不是推断）

### 1.1 已经进来的

| 项 | 值 | 位置 |
|---|---|---|
| 文件 | 95 个 Markdown | `vendor/hyperframes/**` |
| 体积 | 719,308 B | — |
| 构成 | 9 册 `SKILL.md` + 86 篇 `references/` | `manifest.json` 的 `perSkill` |
| 完整性 | 逐文件 sha256 + 合计字节 | `manifest.json`，`tests/vendor-manifest.test.mjs` 守 |
| 许可 | `LICENSE`（Apache-2.0 全文）+ `NOTICE` | 同目录 |

### 1.2 运行期怎么读到（这点已确认，不是假设）

`src/skills/minimax-skills.ts:registerMinimaxSkills` 注册时给每个 skill 带
`resourceBase: { kind: 'directory', path: skills/<name> }`；harness 在
`@deepseek-ai/dsh-skill` 的 `renderResourceHint()` 里对模型明说：
「Resolve relative paths mentioned by this skill against the base directory」。
⇒ 适配器 §2 里写的 `vendor/hyperframes/<slug>/SKILL.md` 是**可读的真实路径**，
`read` 工具按 skill 基目录解析即可，不受 `references/` 前缀限制。

### 1.3 缺口（本轮要修的）

上游 9 册目录里有 **116 个 md**，我们归档了 95 个，差 21 个。差的这 21 个里：

| 类别 | 数量 | 字节 | 判断 |
|---|---|---|---|
| `hyperframes/assets/frame-presets/*/FRAME.md` | 13 | ~230KB | **该进**：13 套风格的设计令牌规格（色板 / 字号阶梯 / 版式 / 语气 / 动效边界），是可直接抄的结构 |
| `hyperframes-registry/examples/add-block.md`、`add-component.md` | 2 | 少 | **该进**：组件与效果的完整写法走查（HTML 包裹 → CSS → timeline 调用） |
| `media-use/audio/assets/sfx/CREDITS.md` | 1 | 1,183 | **该进**：音效授权署名（合规相关，即便音频本身不进） |
| `media-use/luts/README.md` | 1 | 1,087 | 不进：LUT 目录整体不进，单留一份 README 是孤儿 |
| `remotion-to-hyperframes/assets/test-corpus/*/README.md` | 4 | — | 不进：上游自己的测试夹具说明 |

**16 个文件 / 232,881 B** 是本文要补的部分（95 → 111 个文件，719,308 → 952,189 B）。

### 1.4 缺口为什么产生（根因，不是「忘了」）

1. 适配器 `SKILL.md` §0 把 vendor 范围写成「只放 `SKILL.md` 与递归 `references/`」；
2. `scripts/gen-vendor-manifest.mjs` 的 `scope.included` 写死 `['*/SKILL.md', '**/references/**/*.md']`、
   `scope.excluded` 写死 `['scripts/**', 'assets/**', '*.mjs', '*.mp3', '*.woff2']`；
3. 门禁 `tests/vendor-manifest.test.mjs` 的「只归档知识」用例把 `assets/`、`scripts/`
   **按目录名**直接判红。

⇒ 「在 `assets/` 下但内容是知识」的文件被规则机械切除。判据选错了维度：
该禁的是**可执行与二进制**，不是目录名。

### 1.5 已有与残留的死链（agent 照着上游文本读会 404）

**补全（S1）后解除的**：

| 位置 | 上游原文指向 | 结果 |
|---|---|---|
| `vendor/hyperframes/hyperframes-registry/references/wiring-components.md:32` | "See `examples/add-component.md` for the full shimmer-sweep walkthrough" | 不在归档里；S1 后解除 |
| `vendor/hyperframes/hyperframes/references/look.md:27` | "Each folder in `../assets/frame-presets/` holds a `FRAME.md` spec, a `caption-skin.html` and a `frame-showcase.html` contact sheet" | FRAME.md 部分 S1 后解除；两个 html 仍不在（§2-S4 需补说明） |

**残留（可接受，记账）——全部指向 §5 故意排除的运行时 / 夹具，本仓无消费者**：

| 位置 | 指向 | 性质 |
|---|---|---|
| `remotion-to-hyperframes/references/api-map.md:153` | [`scripts/lint_source.py`](../scripts/lint_source.py) 真链接 | markdown 链接 404；脚本是迁移 lint 工具，本仓不跑上游迁移流程 |
| `remotion-to-hyperframes/references/api-map.md:154` | [tier-4-escape-hatch](../assets/test-corpus/tier-4-escape-hatch/) 真链接 | markdown 链接 404；上游测试夹具，§1.3 已定不进 |
| `remotion-to-hyperframes/references/eval.md:27` | `python3 ../../scripts/lint_source.py …` | bash 示例里的命令，同上不可执行 |
| `slideshow/references/standalone-harness.md:38-39` | `../../../packages/player/dist/*.global.js` | 代码围栏内的上游仓库路径 |
| `media-use/references/grading.md:154` | `luts/index.json` | 提及未归档运行时目录（LUT 目录整体不进，§5.6） |
| 13 个 `FRAME.md` frontmatter | "companion to …'s design.md" | 描述性提及；该文件上游整个 repo 都不存在（已核实），正文 0 次引用，非读取指令 |

`look.md` 这篇正是「Look 采集 / 视觉风格怎么落」的主路径 —— 我们自己的
`canvas-studio-creation` 也讲 Look，两边对不上时模型会去读它指向的东西，然后读空。

---

## 2. 方案（六步，每步都可单独验证）

### S1 复制 16 个文件（保持上游相对路径，字节不改）

从上游 checkout `/Users/wl/Desktop/job/learn/hyperframes`（commit `740b389`）复制到
`skills/hyperframes-mechanics/vendor/hyperframes/` 下同名相对路径：

```
hyperframes/assets/frame-presets/{biennale-yellow,blockframe,blue-professional,bold-poster,
  broadside,capsule,cartesian,cobalt-grid,code-editorial,coral,creative-mode,daisy-days,
  editorial-forest}/FRAME.md                     # 13 个
hyperframes-registry/examples/add-block.md
hyperframes-registry/examples/add-component.md
media-use/audio/assets/sfx/CREDITS.md
```

纪律：`cp` 原样，不改一个字；不复制同目录的 `*.html`、`fonts/`、`*.mp3`。

**验**：`diff -q` 逐文件与上游一致（或 S2 的 sha256 生成即等于上游文件哈希）。

### S2 刷新清单

```bash
node scripts/gen-vendor-manifest.mjs          # 重算 sha256（不改生成器逻辑，.md 天然被 walk 收入）
node scripts/gen-vendor-manifest.mjs --check  # 应退出 0
```

同时改 `scope` 文案（`scripts/gen-vendor-manifest.mjs` 的 `buildManifest` 里那三行，约在
`scope: { included, excluded, note }`）：

- `included`：`['*/SKILL.md', '**/references/**/*.md', '**/assets/**/*.md', '**/examples/**/*.md']`
  （注意是 `**/assets/**` 而不是 `*/assets/**`：sfx 的 CREDITS.md 在 `media-use/audio/assets/` 下，assets 前有两层目录）
- `excluded`：`['scripts/**', '*.mjs', '*.py', '*.mp3', '*.woff2', '*.html', '*.tsx', '*.json（除 manifest 自身）']`
- `note`：改成「只归档知识（Markdown，含 assets/ 与 examples/ 下的规格与示例）；
  上游运行时（可执行脚本、字体、音效、HTML 模板）一个文件都不带」

### S3 改门禁判据（`tests/vendor-manifest.test.mjs`）

| 用例 | 现在 | 改成 |
|---|---|---|
| `B5-1 归档在位` | `counts.files === 95` | `=== 111`（`counts.skills` 仍 9） |
| `B5-1 逐文件 sha256` | 与盘上比对 | 不变（自动覆盖新文件） |
| `B5-1 只归档知识` | 目录名 `scripts`/`assets` 直接判红 | **只按扩展名判**（禁 `.mjs/.py/.mp3/.woff2/.html/.tsx/.js`），并显式禁 `scripts/` 目录；`assets/` 放行但其中只允许 `.md` |
| `B5-1 清单覆盖` | 每 skill 必须有 `SKILL.md`；无 `references/` 则恰好 1 个文件 | 不变（新增文件都落在已有 `references/` 的 skill 下，不会触发 `files===1` 断言） |

注意：`ALLOWED_EXT = ['.md']` 已经是按扩展名判的那一半，S3 只是把**目录名**那条并列判据删掉。

### S4 改适配器口径与指针（`skills/hyperframes-mechanics/SKILL.md`）

1. §0 表格里「只放 `SKILL.md` 与递归 `references/`（95 个 Markdown、719,308 字节）」
   → 「`SKILL.md` + 全部 `references/` + `assets/frame-presets/*/FRAME.md` + `examples/` 下两份
   写法走查 + 音效署名（111 个 Markdown、952,189 字节）；仍不含任何可执行文件与二进制」。
2. §2 路由表补两行：
   - 「要套一套现成的视觉风格（13 套：biennale-yellow / blockframe / … / editorial-forest）」
     → `vendor/hyperframes/hyperframes/assets/frame-presets/<name>/FRAME.md`（拿到色板、字号阶梯、
     版式与动效边界；**只抄结构，不挂它的 HTML**）
   - 「要抄一个具体组件/效果的写法（shimmer、计数器、卡片…）」
     → `vendor/hyperframes/hyperframes-registry/examples/add-component.md`、`add-block.md`
3. §2 末尾「渐进披露」那段补一句**路径基准**（这是最容易拼错的地方）。
   **措辞纪律**：示例不能用 `references/<文件名>` 的字面形态 —— `tests/minimax-skill.test.mjs`
   会把 skill 正文里该形态解析成该 skill 自身 `references/` 下的文件并判存在性，
   占位符与跨 vendor 路径都会红（本轮实测踩过）。要写成「裸文件名相对那一册的
   `references/` 子树解析」：
   > 上游正文里指到分册的裸文件名相对**那一册的 `references/` 子树**解析，别把层级
   > 重复一层；`../assets/…` 相对那一册目录的**上级**（`vendor/hyperframes/`）。
   > 例：`look.md`（hyperframes 册）写 `../assets/frame-presets/` ⇒ 实际是
   > `vendor/hyperframes/hyperframes/assets/frame-presets/`。
4. §6 调研预算里「719KB」→「952KB」，其余（2 册 / 4 文件 / 6 分钟）不动 ——
   多进来的 233KB 全是「要抄的时候才打开」的资源，不该放宽读的配额。
5. §2 末尾（渐进披露那段之后）补一句**两类 html 未归档**（审核判断：必须补，不能裸留残留 ——
   `look.md:27` 原文明确指示「read them for treatments」，不补说明 agent 会照读然后 404）：
   > 上游 FRAME 预设目录里还有 `caption-skin.html` 与 `frame-showcase.html` 两类参考代码，
   > **未归档**（内含外链字体，撞 WN 契约第 4 条）。预设只读 `FRAME.md`；
   > `look.md` 里「读两个 html 学手法」的指示在本仓按「读 FRAME.md 的令牌与版式」替代。

### S5 更新 `NOTICE`

「95 files, 719,308 bytes of Markdown」→「111 files, 952,189 bytes of Markdown」；
「Deliberately NOT archived」那段的目录白名单改成扩展名白名单，并说明
`assets/**` 与 `examples/**` 下的 **Markdown 规格/示例是知识，已归档**；
`assets/**` 下的 HTML/字体/音效仍不进。

### S6 回归

```bash
corepack yarn typecheck
corepack yarn build
node --test tests/vendor-manifest.test.mjs tests/hyperframes-adapter.test.mjs \
  tests/skill-progressive-disclosure.test.mjs tests/skill-tool-refs.test.mjs
corepack yarn test:smoke     # 收口时一次全量
```

已确认不受影响的两处（别去改）：
- `tests/skill-progressive-disclosure.test.mjs` 的 `referenceFiles()` 里有
  `if (name === 'vendor') continue`（CV-500 B0-2 就为这件事加的）⇒ 新文件不进披露扫描面；
- `tests/skill-tool-refs.test.mjs` 同样跳过 `vendor/`；
- `src/skills/minimax-skills.ts` 只认 `skills/<name>/SKILL.md` ⇒ `FRAME.md` 不会被误注册成 skill。

---

## 3. 反向验证（必做，否则不知道门禁是否真的在守）

| 变异 | 期望 |
|---|---|
| 删一个 `FRAME.md`，不跑生成器 | `vendor-manifest` 红（清单覆盖：盘上有、清单没有） |
| 改 `FRAME.md` 里一个字符 | 红（sha256 漂移） |
| 往 vendor 塞一个 `foo.mjs` | 红（S3 改后的扩展名判据） |
| 往 `assets/frame-presets/x/` 塞一个 `frame-showcase.html` | 红（`.html` 不在白名单） |
| 门禁判据改回「按目录名禁 assets」 | 16 个新文件立刻全红 ⇒ 证明新判据不是空转 |

---

## 4. 验收（真机一问即可）

新会话里问：

```
我想做一镜 8 秒的网页动画，风格要「code-editorial」那种编辑感（奶油纸底 + 砖红点缀 + 衬线标题）。
这一镜的色板、字号阶梯、版式比例你打算怎么定？
```

- **过**：它给出具体的色值 / 字号阶梯 / 留白比例，并且能说出「用了 code-editorial 这套的
  FRAME 规格」；问它「FRAME.md 里对动效是怎么限定的」它能答（那是 `motion out of scope`）
- **过**：它**没有**去 `npx hyperframes` 或下载任何东西
- **不过**：它答「没有这套风格的资料」或读文件报 404 —— 说明 S1/S2 没生效

---

## 5. 明确不做（每条都给理由与证据；不成立的理由不要写进来）

> 本节第一版把三条理由写成了「授权与体积问题」—— 核实后**是错的**：6 个 `.woff2` 全是 OFL
> （同目录带 `OFL-*.txt`，允许再分发），19 个 `.mp3` 是 Pixabay Content License（商用免费、
> 免署名，见 `CREDITS.md`），合计也只有 144KB 与数百 KB。真正的理由是「没有接入点 / 会诱导
> 违反本仓硬契约」。理由写错比不写更坏 —— 下一个人会照着错理由做决策。

1. **不做风格映射（本仓根本没有「13 档风格」这个东西）**
   - 本仓风格面是两套：`skills/canvas-studio-creation/references/style-presets.md` 的
     **11 类垂直方向预设**（成片风格，Look 采集的出口）+ `src/visual-styles.ts` 的
     **12 个画风 id**（`cinematic` / `anime-cel` / `ink-wash` / `cyber-neon` / `oil-painting` …）。
     `13` 是**上游** `frame-presets/` 的套数，把它和我们的风格数并成一个数字是错的。
   - 语义层级不同：上游 FRAME 是**帧级版式规格**（1920×1080 的色板、字号阶梯、留白、中英混排）；
     我们的 11 类是**给图像/视频模型的提示词措辞**（光线、材质、情绪）。硬映射会让「选 A 风格」
     同时派生两套互不相认的口径：生成端看措辞，排版端看 px 与色值。
   - 更根本：映射是**产品决策**，要定「哪套版式配哪种片型」得先有真机数据。归档只承诺
     「读得到」，映射是「自动选」，现在拍板＝拍脑袋。
   - 真要做：另开一条「版式预设（layout-presets）」需求，把它当**排版参考**喂给
     `web_write_shot_html` 的令牌，**不要**塞进 `style-presets.md`。

2. **不引 `.html`（26 个 / 611,952 B）—— 硬理由是会诱导违反我们自己的契约**
   - `hyperframes/assets/frame-presets/code-editorial/frame-showcase.html` 里直接有
     `https://fonts.googleapis.com/css2?family=…` 与 `fonts.gstatic.com`
     ⇒ 撞 WN 硬契约第 4 条「零外部资源：无 `http(s)://`、无远程字体、无 CDN」
     （`skills/hyperframes-mechanics/SKILL.md` §1 表第 4 行）。
     模型抄它，就会抄出一个在 sandbox 里白屏的页面。
   - 上游自己定性为 reference code：「read them for treatments, **never mount them**」
     （`vendor/hyperframes/hyperframes/references/look.md:27`）。
     一份「只能读不能挂」的 600KB 参考代码，收益（学手法）远不如 13 份 FRAME.md
     （230KB，全是可直接抄的令牌）。
   - 代价：`look.md:27` 那句仍会指空（已知残留，§1.5 已记账）。可接受 —— 字体与色板的权威
     在 `style-tokens.ts` + `tokens.css`，不该让模型顺着上游那颗外链字体走。

3. **不引 `scripts/`（106 个 `.mjs` / `.py`）—— 硬**
   本仓不跑上游 CLI，`src/bash-policy.ts` 已在 `tools/pre-execute` 拒 `npx hyperframes …`。
   把可执行脚本放进 vendor ＝ 先告诉模型「这儿有个能跑的」，再用守卫去拦 —— 自造冲突。

4. **不引字体（6 个 `.woff2` / 144KB）—— 授权没问题，问题是没接入点**
   本仓 web-native 的字体是**随包字体 + `--wn-font-body` / `--wn-font-display` 令牌**
   （WN 硬契约第 5 条「字体走令牌，不写系统字体名」），页面里禁止 `@font-face` 指外部文件。
   引进来没有任何工具会引用它，只会诱导模型在 HTML 里写 `@font-face` 指向
   `vendor/hyperframes/.../fonts/X.woff2` —— 那条路径在用户项目的构建目录里不存在。

5. **不引音效（19 个 `.mp3` / Pixabay 免费商用）—— 没消费者**
   `web_render_timeline` 的混音只吃 `narrationPath` / `bgmPath` 两个入参，没有
   「按名字取一个音效」的入口，也没有 sfx 选择器。引进来＝看得见用不上，
   比不引更糟（模型会去猜一个不存在的参数）。

6. **不引 LUT（`.cube`）—— 上游给了最硬的理由**
   `vendor/hyperframes/media-use/references/grading.md:20`：
   "**Never `cat`/read a `.cube` file into context.** … It bloats context and carries zero
   human/agent-legible signal." 且验证/应用只能靠 `hyperframes grade-compare`（本仓没有）。

7. **不动上游一个字节**：只复制，不改写；需要语境就在我们自己的适配器里补说明。

---

## 6. 编号与登记

- 开工前取号：`grep -oE "CV-[0-9]+" docs/STATUS.md | sort -t- -k2 -n | tail -1`
  （本轮收口时最高是 **CV-500**，本次大概率取 CV-501，**以 grep 结果为准，不预领**）。
- 验收通过后再登记三层（`STATUS.md` §4.1 索引行 ≤40 字符 + `cv-details.md` 的
  `#### CV-xxx · 标题` + `changelog.md` 一行），再跑 `node scripts/status-summary.mjs` 重算 §1。
- 未验收前不写 STATUS（避免「已修复」与「待验收」混着）。

---

## 7. 执行顺序 checklist

- [ ] S1 复制 16 个 md（字节不改）
- [ ] S2 `node scripts/gen-vendor-manifest.mjs` + 改 `scope` 文案
- [ ] S3 改 `tests/vendor-manifest.test.mjs`（111 / 扩展名判据）
- [ ] S4 适配器 §0 / §2 / §6 口径 + 两行指针 + 路径基准那句
- [ ] S5 `NOTICE` 数字与白名单说明
- [ ] S6 定向测试 → 反向变异五条 → 全量 `test:smoke`
- [ ] 真机一问（§4）
- [ ] 取号 + 三层登记（验收通过后）
- [ ] 提交（精确路径；**不 push**）
