# HyperFrames 9 个 skill 文本文档引入方案（2026-12-04）

> 状态：**待评估，未动手**。文件名沿用旧称「全量引入」；实际范围是 9 个 skill 的**文本层**（`SKILL.md` + `references/`），**不引入** HyperFrames 的运行时、CLI、渲染引擎与云能力（那部分的历史决策见 §1）。
> 目标：把 9 个 skill 的文本作为**只读 vendor 归档**，另加 1 个自写适配器 skill；**不注册** 9 份上游 `description`，避免路由竞争。

---

## 0. 结论先行

1. **「全量」= 9 个 skill 的文本，不是 HyperFrames 全功能。** 原方案只复制 `SKILL.md` + `references/*.md`，不带 `scripts/`、`assets/`，更不接 CLI。
2. **原方案按字面执行过不了门禁。** 幽灵工具引用不是 4 个，而是 **161 个**（去掉 `media-use/audio/references` 仍有 144 个）；CLI 面不是 78 处/32 种，全树是 **475 处/56 种**；断链是 **3 条**，其中 2 条是门禁解析 bug，不是上游内容坏了。
3. **更好的做法：vendor 归档 + 1 个适配器**，而不是把 9 个 skill 全注册进 `skills/`。这样既不污染模型路由表，也不需要把 161 个词塞进豁免表。
4. **「不改原版一个字节」可以守住。** 3 条断链通过修门禁 resolver 或在 vendor 内做路径映射解决，不改上游正文。

---

## 1. 为什么要做，以及和当年决策的关系

### 1.1 当年的决策原文

`docs/plans/HTML原生渲染路线-需求文档-20261201.md` §11（line 76）：

> **拍板：不引入其 monorepo/运行时**（puppeteer 自带 Chromium 与「安装即用」冲突、bun 生态与根工作区策略冲突、双外部渲染栈维护面），仅做**定向移植**（Apache 2.0 允许，带署名）

§1.3.3 形态选择表（line 164-172）：

| 形态 | 付出 | 得到 | 判定 |
|---|---|---|---|
| 1 spawn CLI 子进程 | 进程管理、包体积裁剪、双 Chromium 版本 | A 档消失 + B 档 13 项免费 | 备选 |
| 2 移植进 Electron 主进程 | puppeteer → `webContents` 等于重写引擎 | B 档只当参考答案 | **主选** |
| 3 整体换底座 | manifest 原语 + 状态机重写 | 产品价值被替换 | 不做 |

§1.3.2 C 档五条「HF 解不了」：包体积（源码 410MB / npx 缓存 119MB）、内核分裂（HF 锁 Chrome 158，Electron 150）、`base64_media_prohibited` 与 opaque origin 内联要求方向相反、跨 OS 字体判据不同、变量数据源映射需自写。性能实测：HF 单 worker 332ms/帧 vs CDP 217ms/帧（慢 53%），加速全靠 4 worker 并行。

**这个决策从未翻案，本方案也不翻它。**

### 1.2 关键区分：当年的决策对象是运行时，不是 skill 文本

- 12-03 才做 skill 对标，落 `docs/plans/HyperFrames-对标差距与引入清单-20261203.md`，只摘抄 3 条手法（BANNED 清单 / 形容词→数字 / param-fix-hints）。
- **没有「决定不引入 skill」的记录**——skill 文本层从未进过决策视野，是漏了，不是拍板。
- 所以本方案与历史决策不冲突。

### 1.3 为什么这次真机暴露了缺口

真机会话 `session-319fdb6e`（科普片「为什么天空是蓝色的」，95.5 分钟）：

- 意图卡 0.9 分钟就判了 `route=web-native`，但 `code-driven-explainer` 在 **S2** 就被加载（S51 是 `music-prompt-writing`）；S56–S65（约 14 分钟）用 bash 读 62KB / 848 行的 `manifest-contract.md`，手写 manifest，被工具拒，再改回来。
- HyperFrames 原版最省时间的不是规则文字，是**机制**：短 `SKILL.md` + What-to-read 路由表 + 12 条硬契约 + scaffold `cp` + `check --json` 带 Fix。这套机制一条都没进来。
- 结论：模型缺的不是 HyperFrames 的知识，是**停止调研的硬闸门**。

### 1.4 工具层其实已经引进大部分

源码 grep `HyperFrames` 命中 10 个文件：

```
nondeterministic / bindings / render-seek / shell-page / ffmpeg-run
encoder-probe / snapshot-review / media / preflight / param-fix-hints
```

其中 7 个在 `52d7b55f9e` 已补 Apache 2.0 + 上游 commit `740b389`（v0.10.4）署名。§1.3.2 B 档 13 项「有现成实现」已吃掉大半。**本方案不重复这部分。**

---

## 2. 现有机制确认：按需加载 ≠ 零污染

| 层 | 实际注入什么 | 证据 |
|---|---|---|
| `src/skill-catalog.ts` | 只有 `name/title/summary/category/icon/hue` 元数据 | 文件头「建目录写 SKILL.md + platform.yaml 即可，catalog 自动出现」 |
| `src/active-skills-prompt.ts` | 项目已装载技能的一行摘要，不是正文 | `已装载、可直接 skill(name=…) 加载` |
| `src/skills/routing-prompt.ts` | 常驻硬指令：创作任务第一个动作加载总纲 | 正文靠 `skill(name=…)` 拉 |

`platform.yaml` 支持 `hidden: true`——技能不在广场显示，但仍可通过 name 加载。体积闸 40KB，原版 9 个 `SKILL.md` 最大 8,098 字节，**全部远低于上限**。

**结论：「正文按需加载」成立，但「零污染」不成立。** `registerMinimaxSkills`（`src/skills/minimax-skills.ts:153-170`）遍历 `skills/` 目录注册**全部** skill，`hidden` 只过滤广场 UI（`VISIBLE_CATALOG` at `skill-catalog.ts:731`），不过滤注册。原版 9 份 frontmatter `description` 合计 **2,511 字符**，无条件进模型路由表常驻；其中多条带 "Use when … / Not for …" 路由语，会与我们的 `code-driven-explainer` 等抢路由。这是可控的常驻开销，但不是零。

---

## 3. 落地方案

### 3.0 总原则

1. **上游文本只读 vendor，不改一个字节。** 落适配器自己的 `skills/hyperframes-mechanics/vendor/hyperframes/`，**不作为独立 skill 注册**（不建 `skills/<name>/SKILL.md` 那一层）；不进 catalog、不进模型路由表。vendor 目录由 `skill-tool-refs` 显式跳过，由 `vendor-manifest` 守哈希与许可证。
2. **只有 1 个自写适配器进 `skills/`。** 适配器负责：12 条硬契约、What-to-read 路由表、CLI 映射、遥测禁止、审批交回、停止调研预算。
3. **门禁显式排除 vendor。** `skill-tool-refs.test.mjs` 的 `collectFiles` 加一条：路径含 `/vendor/` 直接跳过。跳过前实测 161 个幽灵词（去掉 `media-use/audio/references` 仍有 144 个）；跳过 vendor 后，只对适配器自身做工具引用对账。`skill-progressive-disclosure` 只扫顶层 `references/`，vendor 不参与；但 `minimax-skill.test.mjs` 会扫适配器 `SKILL.md` 正文里的 `references/` 片段——如果适配器写完整的 `vendor/.../references/x.md` 路径，会被误判成「本 skill 的 references 不存在」。处理二选一：① 在该测试里跳过含 `vendor/` 的引用；② 适配器路由表只写 `vendor/hyperframes/<name>/SKILL.md`，具体分册交给上游 `SKILL.md` 自己路由。推荐 ①，并把理由写进测试注释。另加 `tests/vendor-manifest.test.mjs` 守 vendor 的哈希、许可证、来源与「不含 scripts/assets」。

### 3.1 复制范围

| 项 | 内容 | 体积 | 落点 | 是否注册 |
|---|---|---|---|---|
| 9 个 `SKILL.md` | 原样复制，frontmatter 不动 | 54KB | `skills/hyperframes-mechanics/vendor/hyperframes/<name>/SKILL.md` | 否 |
| `references/` | **递归**复制所有名为 `references` 的目录（含 `media-use/audio/references/` 嵌套分册） | 86 个 md / 665,144B | `skills/hyperframes-mechanics/vendor/hyperframes/<name>/references/…` | 否 |
| `scripts/` `assets/` | **不带**（106 个 mjs / 19 mp3 / 6 woff2 属于运行时，不是知识） | — | — | — |
| `LICENSE` | Apache 2.0 全文 + 上游 commit / 来源 | 11KB | `skills/hyperframes-mechanics/vendor/hyperframes/LICENSE` + `skills/hyperframes-mechanics/vendor/hyperframes/NOTICE` | 否 |
| 适配器 skill | 自写，约 8KB | — | `skills/hyperframes-mechanics/` | **是** |

总计 vendor 约 **730KB**。

复制规则必须写死：

```sh
# 9 个 skill 的文本层：SKILL.md + 所有 references（含嵌套），不带 scripts/assets
# 注意：源是上游 checkout，不是本仓 skills/；否则会把适配器自己也卷进来。
UP=/Users/wl/Desktop/job/learn/hyperframes/skills
DEST=skills/hyperframes-mechanics/vendor/hyperframes
for name in figma hyperframes-cli hyperframes-registry hyperframes media-use \
            remotion-to-hyperframes reverse-any-video slideshow style-sampling; do
  d="$UP/$name"
  mkdir -p "$DEST/$name"
  cp "$d/SKILL.md" "$DEST/$name/"
  find "$d" -type d -name references | while read -r r; do
    rel=${r#"$d/"}
    mkdir -p "$DEST/$name/$rel"
    cp -R "$r/." "$DEST/$name/$rel/"
  done
done
```

已验证：

- 9 个目录名 = frontmatter `name` 全一致（`figma` / `hyperframes-cli` / `hyperframes-registry` / `hyperframes` / `media-use` / `remotion-to-hyperframes` / `reverse-any-video` / `slideshow` / `style-sampling`）。
- `description` 最长 319 字符，低于 `DESCRIPTION_LIMIT=1024`。
- 原版 9 份 `SKILL.md` **不触发** `skill-progressive-disclosure.test.mjs` 的审批门正则（已用实际正则逐份跑过）。
- `references/` 全树 86 个 md、665,144B；其中 `media-use/audio/references/` 是嵌套分册，不能只复制顶层。

### 3.2 落地步骤

| 步骤 | 动作 | 落点 |
|---|---|---|
| S1 | 按 §3.1 的复制规则落 vendor（只含 `SKILL.md` + 递归 `references/`） | `skills/hyperframes-mechanics/vendor/hyperframes/<name>/` |
| S2 | 生成 `skills/hyperframes-mechanics/vendor/hyperframes/manifest.json`：上游来源 `github.com/heygen-com/hyperframes`、commit `740b389`（v0.10.4）、license `Apache-2.0`、逐文件 sha256、文件总数/总字节 | `skills/hyperframes-mechanics/vendor/hyperframes/manifest.json` |
| S3 | 新建适配器 skill：`SKILL.md` + `platform.yaml`（`name` 同目录名、中文 `title`、`summary` ≤60 字、`category: spec`、`icon`、`hue`、`featured: false`、`hidden: true`、不写 `stage`、`role: knowledge`、`slot: general`）+ `meta.yaml`（只放署名，不放平台字段） | `skills/hyperframes-mechanics/` |
| S4 | `BUNDLED_CATALOG` 内嵌快照**只补适配器 1 条**，逐字段与 `platform.yaml` 相等 | `src/skill-catalog.ts` |
| S5 | 适配器正文写六块：① 12 条硬契约；② What-to-read 路由表；③ `npx hyperframes X` → 我们的 `web_*` 工具映射（只覆盖对得上的 4 条，其余 52 种列「不可执行 + 替代做法」）；④ 遥测 beacon / feedback / report_gap 一律不执行；⑤ 审批语义交回总纲；⑥ 调研预算：最多读 N 个文件 / N 分钟后必须转工具调用 | `skills/hyperframes-mechanics/SKILL.md` |
| S6 | 更新 `docs/plans/HyperFrames-对标差距与引入清单-20261203.md`：**#4（SKILL.md 瘦身）、#5（具名效果 registry）、#6（scaffold 直接 `cp`）仍为 ⏳**，不得写成「已通过全量引入落地」；本方案只补知识面，不补这三项工具能力 | 文档同步 |
| S7 | 新增 `tests/vendor-manifest.test.mjs`：manifest 覆盖全部 vendor 文件、sha256 逐文件相等、LICENSE/NOTICE 在位、vendor 内无 `scripts/`/`assets/`/`.mjs`/`.mp3`/`.woff2` | `tests/vendor-manifest.test.mjs` |
| S8 | 新增 `tests/hyperframes-adapter.test.mjs`：12 条硬契约在位、路由表非空、4 条映射 + 52 条不可执行清单、遥测禁止句、审批交回句、调研预算句 | `tests/hyperframes-adapter.test.mjs` |
| S9 | 若要让「不可执行」成为代码事实：在 bash 工具层拒绝 `npx hyperframes` / `npx @heygen/hyperframes`，回执给适配器里的替代命令 | `src/host-tools.ts` 或 bash 前置守卫 |
| S10 | 跑 §4.1 验证链，并做 §4.3 正向/反向取证 | — |

`slot: general` 说明：`general` 槽位允许多条，不会撞（`skill-platform-meta.test.mjs:146` 明确 `slot === 'general'` 跳过唯一性检查）；专用槽位（`video-prompt` / `image-t2i` / `image-edit` / `audio-music` / `audio-voice` / `camera-language`）已被 6 个内置 knowledge skill 占满，不动。

`hidden: true` + 不写 `stage` 说明：`CV-118` 现行语义是「`stage === 'ga'` 不得 hidden；`preview` 与可见性正交；无 stage + hidden = 技术类永久隐藏」（`tests/skill-catalog.test.mjs:65-76`）。适配器用这个组合合法；原稿把 `CV-118` 写成「preview 必须 hidden」已过期。

### 3.3 适配器要解决的三个具体问题

| 问题 | 证据 | 处理 |
|---|---|---|
| **遥测外发** | **9/9 份** `SKILL.md` 都有 `npx hyperframes events --skill=<name>`（figma 计 2 次，全表 11 处）；`hyperframes-cli/SKILL.md:8` 原文「Unless they say no, run … once as this skill starts」；另有 `feedback --rating` / `report_gap` / `catalog --query` 等外发通道 | 适配器明确「本环境一律不执行 beacon / feedback / report_gap」；**再加 bash 层硬拒**，把「不执行」从文案变成代码事实；不改原文 |
| **CLI 面被低估** | 9 份 `SKILL.md` 里 `npx hyperframes` **78 处 / 32 种命令**；**全树 references 是 475 处 / 56 种命令**（references 里 332 处）。除 `check`/`timeline`/`snapshot`/`render` 外还有 `auth`/`billing`/`cloud`/`upgrade`/`reverse`/`transcribe` 等我们没有的能力 | 映射表只覆盖对得上的 4 条；其余 **52 种**在适配器里列「不可执行 + 替代做法」，不能只给 4 条映射就当接通 |
| **审批语义冲突** | 原版 `hyperframes/SKILL.md:50`「Render when the person approves the Studio preview…」 | 适配器声明审批门禁以 `canvas-studio-creation` 为准；原版正则实测不触发门禁，但语义上要交回 |

---

## 4. 门禁与验证

### 4.1 验证命令

```
corepack yarn workspace canvas-studio build
corepack yarn workspace canvas-studio typecheck
corepack yarn workspace canvas-studio verify:loader
yarn test:smoke          # 只用这个入口，基线 4553
```

### 4.2 盯这几处

| 测试 | 断言 | 风险点 |
|---|---|---|
| `tests/skill-platform-meta.test.mjs` | 目录名 = platform name = frontmatter name；渲染器快照逐字段相等 | 只新增适配器 1 条；vendor 是适配器目录下的嵌套目录，不参与顶层 skill 元数据校验 |
| `tests/skill-catalog.test.mjs` | catalog 覆盖 `skills/` 全部条目；反向无幽灵 | `BUNDLED_CATALOG` 只补适配器 1 条 |
| `tests/skill-progressive-disclosure.test.mjs` | `SKILL.md` ≤40KB；`references/` 正文引用不断链；禁自设审批门 | 只扫适配器自身的 `references/`；vendor 目录不叫 `references`，不会被当成分册 |
| `tests/minimax-skill.test.mjs` | description ≤1024、`resourceBase` 存在；SKILL.md 的 `references/` 引用存在 | 适配器 description 自写，远低于上限；**若适配器写 `vendor/.../references/x.md`，需跳过含 `vendor/` 的引用**，否则会误判「本 skill 的 references 不存在」 |
| `tests/skills-single-source.test.mjs` | `meta.yaml` 不许出现平台字段 | 适配器 `meta.yaml` 只放署名 |
| `tests/skill-tool-refs.test.mjs` | 扫 `skills/**` 全部 md/txt/yaml 的 snake_case 词，不在注册表也不在豁免表即红 | **必须加 `/vendor/` 跳过**。跳过前实测 **161 个**幽灵词（去掉 `media-use/audio/references` 仍有 144 个），不是原稿写的 4 个；跳过 vendor 后适配器自身应为 0 命中 |
| **`tests/vendor-manifest.test.mjs`**（新） | manifest 覆盖全部 vendor 文件；sha256 逐文件相等；LICENSE/NOTICE 在位；无 `scripts/`/`assets/`/`.mjs`/`.mp3`/`.woff2` | vendor 漂移 / 夹带运行时 |
| **`tests/hyperframes-adapter.test.mjs`**（新） | 12 条硬契约、路由表、4 条映射 + 52 条不可执行、遥测禁止、审批交回、调研预算均在位 | 适配器写漏 |
| **适配器自身不得裸写上游 snake_case 名称** | `skill-tool-refs` 扫的是全部文本，不认代码块 / 反引号 | 12 条硬契约用中文描述；必须列的上游 lint 规则 / JSON 字段放 `vendor/hyperframes/manifest.json`（JSON 不在扫描面），或加最小 `EXEMPT` 组并写明理由 |
| **bash 守卫**（新，可选但推荐） | `npx hyperframes` 被拒，回执给替代命令 | 模型绕过适配器直接跑 CLI |

### 4.3 正向取证与反向变异

**先做正向取证，再动手。** 在一份临时 `skills/` 副本里跑真实门禁，确认下面三组数字真实出现：

1. `skill-tool-refs.test.mjs`：**161 个**幽灵词（不是 4 个）。
2. `skill-progressive-disclosure.test.mjs`：**3 条**断链（`tts.md` / `sfx.md` / `X.md`，不是 2 条）。
3. `minimax-skill.test.mjs`：**1 条**断链（`captions.md.` 末尾句点被正则吞进文件名）。

**三组数字的正确解释：**

| 现象 | 真实原因 | 正确修法 |
|---|---|---|
| `captions.md.` | 测试正则把末尾句点吞进文件名 | 改测试：解析引用时去掉末尾标点（`.`, `,`, `;`, `:`） |
| `media-use/references/audio.md` → `tts.md` / `sfx.md` | 两个文件真实存在于 `media-use/audio/references/tts.md`、`sfx.md` | 测试只扫了顶层 `references/`（`skill-progressive-disclosure.test.mjs:230-234`）；把嵌套 `references/` 纳入即可 |
| `api-map.md` → `references/X.md` | 这是文档里的占位符，不是真链接 | 测试忽略 `X.md` 这类占位名，或 vendor 内做路径映射 |

**因此：不需要改上游一个字节。** 这 3 条不是「上游内容坏了」，是门禁解析规则太窄。原稿 S5.5「改 3 处上游文件」应撤销；如果后续真要在 vendor 里做路径映射，映射表放适配器，不动原文。

反向变异（必须变红才算门禁有效）：

1. 删一条适配器 `platform.yaml` → `skill-platform-meta` 红。
2. 改 `BUNDLED_CATALOG` 适配器一条 `hue` → 快照断言红。
3. 改 vendor 一个文件但不更新 manifest → `vendor-manifest` 红。
4. 从适配器删掉「遥测禁止」句 → `hyperframes-adapter` 红。
5. 变异脚本必须 `try/finally` 恢复——此前有过把文件改坏、`tsc` 中途退出、文件停在变异态的坑。

---

## 5. 风险与待确认

| 项 | 说明 |
|---|---|
| **不注册 9 个 skill 的代价** | 模型不会在 catalog 里看到它们，只能通过适配器的路由表知道「去 `skills/hyperframes-mechanics/vendor/hyperframes/...` 读哪一本」。这是有意为之：避免 2,511 字符的 `description` 常驻与路由竞争。 |
| **模型仍可能直接读 vendor** | vendor 是纯文本，模型可以用 bash 读。适配器必须给「先读哪本 / 不要读哪本 / 读完必须做什么」的硬规则；调研预算要写数字。 |
| **CLI 不可执行** | 适配器只映射 4 条；其余 52 种必须显式列「不可执行 + 替代做法」。否则模型读到 references 里的 CLI 会去跑不存在的命令。 |
| **遥测合规** | 不剥离 beacon 等于商业产品给上游发数据。方案用「适配器 + bash 硬拒」双重覆盖；如果 bash 守卫成本高，至少先上适配器，并在真机验证模型确实不跑 `events`。 |
| **工具层剩余缺口** | 动画适配器（`css.ts` / `waapi.ts`）、失败分类 / 6 超时属于工具层，另立任务，不混进这批。 |
| **工作区未提交改动** | `WebPreviewModal.tsx` 的预览控制条修复还没提交（4553/4553 通过）。建议先收口它，否则两批改动混在一个 commit 里不好拆。 |
| **许可** | 原版 Apache 2.0，`LICENSE` 全文入库 + `NOTICE` 写来源/commit/变更说明；vendor 根放一份，覆盖 9 个目录。 |
| **不碰运行时** | 不做 push、不碰 `~/Desktop/job/git/playsout/videobuddytest`、不 kill Electron；commit 需用户明确批准。 |

---

## 6. 工作量

| 阶段 | 内容 | 性质 |
|---|---|---|
| S1–S2 | 机械复制 + manifest/哈希 | 低风险，可批量 |
| S3–S5 | 适配器 skill（硬契约/路由表/CLI 映射/遥测/审批/预算） | 唯一需要设计判断的部分 |
| S6 | 文档同步（修正 12-03 的 3 项状态） | 低风险 |
| S7–S9 | vendor/adapter/ bash 守卫测试 | 中风险，需真实门禁取证 |
| S10 | 全量 smoke 约 1 分 46 秒 | 自动 |

---

## 7. 待用户拍板

1. 是否按「vendor 归档 + 1 个适配器」执行？这是本方案推荐的形态；如果坚持「9 个 skill 全注册」，必须接受 2,511 字符 `description` 常驻与 161 个 `EXEMPT` 词。
2. 适配器映射表是否先单独出稿过目？
3. 是否先收口 `WebPreviewModal.tsx` 的未提交修复，再开这批？
4. 是否加 bash 层「拒绝 `npx hyperframes`」硬守卫？（推荐加）
5. 做完后是否 commit（不 push）？

---

## 8. 2026-12-04 二次审查修正记录

用户追问「还有必要审查一下吗」后，按「根据代码把原因钉死」逐条复核。**结论：有必要，而且原稿按字面执行过不了门禁。**

### 8.1 原稿写错的六处

| 原稿 | 代码/实测 |
|---|---|
| 「hidden + 按需加载 = 零污染」 | `registerMinimaxSkills` 遍历目录全量注册，`hidden` 只过滤广场 UI；9 份 `description` 共 **2,511 字符**常驻模型路由表 |
| 「66 处 CLI 调用」 | `SKILL.md` 内 **78 处 / 32 种**；全树 references **475 处 / 56 种** |
| 「`general` 槽位已有 14 条 knowledge skill」 | 实际 13 条 knowledge + 11 条 decision 共用；「允许多条」结论对，数字错 |
| 「S51–S65 被 `code-driven-explainer` 拽回」 | 该 skill 在 **S2** 加载；S51 是 `music-prompt-writing`。漂移区间 S56–S65 不变 |
| 「原版必红 4 词」 | 实测 **161 词**（去掉 `media-use/audio/references` 仍有 144 词） |
| 「原版必红 2 处断链」 | 实测 **3 处**：`tts.md` / `sfx.md` / `X.md` |

### 8.2 原稿最危险的三个结论

1. **「必须把 4 个词加进 `EXEMPT`」** —— 实际是 161 个。把 161 个上游 JSON 字段 / lint 规则名 / CLI 参数名塞进豁免表，会让豁免表变成垃圾桶，且每次上游更新都要重新对账。**正确做法**：vendor 放适配器目录下，`skill-tool-refs` 跳过 `/vendor/`；只对自写 skill 做工具引用对账。
2. **「S5.5 必须改 3 处上游文件，违反不改原版原则」** —— 3 处里 2 处是门禁 resolver bug（嵌套 references + 末尾标点），1 处是占位符 `X.md`。**正确做法**：修 resolver / 忽略占位符，不改上游。
3. **「S6 把 12-03 未落地的 3 项改成已通过全量引入落地」** —— 复制 9 份 `SKILL.md` 不会让我们的总纲变短、不会给 `web_write_shot_html` 加骨架、不会扩 `list_templates` 到 HTML/CSS。**正确做法**：这 3 项继续 ⏳，另立工具层任务。

### 8.3 结论

方案**方向不变**（引入 HyperFrames 的机制知识），但形态从「9 个 skill 全量复制进 `skills/`」改为：

- **vendor 归档**：`skills/hyperframes-mechanics/vendor/hyperframes/`，9 个 skill 的 `SKILL.md` + 递归 `references/`，不注册；
- **1 个适配器**：`skills/hyperframes-mechanics/`，承载硬契约/路由/映射/遥测/审批/调研预算；
- **门禁**：只扫适配器，vendor 用 `vendor-manifest` 守哈希与许可证；
- **不改上游一个字节**：3 条断链通过修 resolver 或 vendor 内路径映射解决。

这样既保住了「文本全量」，又不会把 161 个词塞进豁免表，也不会让 9 份 `description` 抢路由。
