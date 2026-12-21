# VideoBuddy 首页（Lobby）改版调整方案

> 日期：2026-12-21  
> 效果图：`docs/ui-lobby-redesign-2026-12-21.html`（浏览器直接打开，支持亮 / 暗双主题切换）  
> 预览素材：`docs/ui-lobby-assets/`（从仓库现有 demo 资产复制，仅用于效果图预览）

## 1. 结论与目标

当前首页的问题不是「不好看」，而是**产品完整度信号不足**：多套品牌名同屏、首屏重复信息、只有技能没有作品证据、已有积分/订阅能力没有露出、默认 `480P` 和截断的项目列表泄漏了开发态。

这次改版按四条线收口：

1. **一个主品牌**：对外统一为 **VideoBuddy**，副标题「AI 视频工作台」；`Canvas Studio` / `创意工厂` / `探索未至之境` / `预览版` / `v2.0.4` 从首屏和标题栏退场（版本号挪到「关于」）。
2. **一屏说清能力**：Hero 创作台 + 今日灵感 + 六阶段流水线 + 推荐案例 + 推荐技能；亮 / 暗双主题同构。
3. **露出商业与账号体系**：积分余额、升级 Pro、邀请有礼、新人礼包、通知、主题切换进入顶栏；侧栏用户卡显示套餐与积分，不再展示裸邮箱。
4. **给结果证据**：新增「推荐案例」与「官方活动」；视频产品必须先让人看到「能做成什么样」。

## 2. 效果图里已经体现的改动

打开 `docs/ui-lobby-redesign-2026-12-21.html` 可以看到：

- **亮 / 暗双主题**：默认暗色，右下角「主题预览」或顶栏太阳/月亮按钮可实时切换；两套使用同一套语义令牌。
- **品牌收口**：标题栏只有 `VideoBuddy · AI 视频工作台`；侧栏 `VideoBuddy PRO` + 自定义场记板播放 Logo。
- **首屏结构**：公告胶囊 → 主标题「把灵感，拍成片」→ 副文案 → 创作台 → 今日灵感 chips → 六阶段流水线。
- **创作台**：参考内容、模型（H3 极速）、比例、时长、清晰度（默认 `1080P`）、自动执行、开始创作；去掉「Enter 提交…」这类实现说明。
- **推荐案例**：5 张横排大卡，真实成片缩略图 + 模型/风格/时长 + hover 播放按钮；点击打开预览弹窗，可「以此为参考创作」。
- **官方活动**：与推荐案例同区域 Tab 切换，展示活动运营位。
- **推荐技能**：4×2 紧凑网格（桌面 4 列 / 平板 2 列），整卡可点直接填入提示词；支持分类筛选（全部 / 品牌营销 / 动画 / 游戏 / 知识科普 / 风格实验）；不再需要「点使用填进输入框」的说明。
- **账号与增长**：顶栏 `邀请有礼 / 2,451 积分 / 升级 Pro / 通知 / 主题 / 头像`；右上角可关闭的「新人礼包 · 3,000 积分已到账」Toast。
- **最近项目**：带封面、标题、镜头数/状态、时间，替换现在 `镜头·1… 2…` 的截断列表。
- **可交互演示**：今日灵感 / 技能卡填入提示词、筛选、Tab 切换、案例预览弹窗、主题切换、操作反馈 Toast。

> 效果图里的积分、活动、通知等均为静态示意数据；正式实现必须从现有 `credits-store` / `billing-store` 读取，不能写死。

## 3. 调整清单

### P0：品牌与首屏结构（先做，收益最大）

| 模块 | 现状 | 调整方案 | 代码落点 |
| --- | --- | --- | --- |
| 品牌主名 | 包描述 DSH Desktop、userData `VideoBuddy`、界面 `Canvas Studio` / `创意工厂`、Hero `探索未至之境`、标题栏 `v2.0.4` 并存 | 对外主名统一 **VideoBuddy**；副标题「AI 视频工作台」；标题栏去掉版本号；`关于` 页保留版本与许可；首屏移除「预览版」徽章 | `canvas-studio/src/brand-copy.ts`、`studio-locale-dicts.ts`、`StudioFrame.tsx`、`dsh-plugin-desktop/src/index.ts`、`src/native-ui/*` |
| Hero 文案 | `未开拍的现场——从创意到成片` + 问候 + Hero 三句叠加 | 统一为：主标题「把灵感，拍成片」；副文案「一句话生成分镜、角色、场景与成片 — 导演、摄影、剪辑，交给 VideoBuddy Agent。」；公告胶囊承接新版本/新能力 | `LobbyHero.tsx`、`studio-locale-dicts.ts`、`brand-copy.ts` |
| 首屏布局 | 顶部重复品牌条 + 巨大白/深色浮卡 + 大面积留白；Hero 与技能区左边界不一致 | 去掉顶部重复品牌条和浮卡外壳；内容 `max-width: 1180px` 居中；Hero、创作台、案例、技能共用同一内容轴线；侧栏 236px | `StudioFrame.tsx` lobby 分支、`styles.ts` 中 lobby 样式、`LobbyHero.tsx` |
| 创作台 | 默认 `16:9 · 480P`；占位文案和底部提示偏技术；工具分散 | 默认清晰度改 `1080P`（或「高清」友好标签）；工具收进底部一行：参考内容 / 模型 / 比例 / 时长 / 清晰度 / 自动执行 / 开始创作；模型显示 `H3 极速`；占位文案用视频场景示例 | `LobbyHero.tsx`、`LobbySpecRow.tsx`、`LobbyPopover.tsx`、`studio-locale-dicts.ts` |
| 今日灵感 | 无 | 输入框下方 4 个可点击灵感 chip，点击填入提示词并聚焦；内容可由配置维护 | `LobbyHero.tsx` 或新增 `QuickPrompts.tsx` |
| 六阶段流水线 | 生产阶段能力已在代码中，但首页不可见 | Hero 下方增加一条紧凑流水线：创意 → 分镜 → 角色 → 场景 → 关键帧 → 成片 + 「Agent 自动编排」；阶段定义复用 `workflow-stage.ts`，不另造概念 | `workflow-stage.ts`、新增 `PipelineStrip.tsx` |
| 最近项目 | 列表行 `帮我制作一…`、`镜头·1… 2…` 截断，缺少封面与状态 | 每项展示 38px 封面、标题、`3 镜头 · 12 分钟前` / `待剪辑 · 昨天` 等可读元信息；空态给引导；底部「查看全部项目 →」 | `ProjectList.tsx`、`project-store.ts`、`styles.ts` |
| 顶栏账号/商业入口 | 积分/套餐藏在左下用户弹层；无邀请、通知、主题入口 | 顶栏从左到右：搜索（⌘K）｜邀请有礼｜积分余额｜升级 Pro｜通知｜主题切换｜头像；积分读取 `creditsState.view`，点击打开 `BillingPage`；用户卡显示 `Pro · 2,451 积分`，不再显示邮箱 | `StudioFrame.tsx`、`CreditsCard.tsx`、`billing-store.ts`、`credits-store.ts`、`BillingPage.tsx`、`UserCard.tsx` |
| 新人礼包 Toast | 无 | 首次登录/领取后显示可关闭 Toast；由真实权益状态驱动，不写死 | 复用账户/积分事件，新增 `GiftToast.tsx` 或统一 Toast 组件 |

### P1：推荐案例、官方活动、技能网格

| 模块 | 调整方案 | 代码落点 |
| --- | --- | --- |
| 推荐案例 | 新增 `CaseGallery`：桌面 5 列（窄屏 3 / 2 列），每卡 16:10 缩略图 + 模型/风格/时长 + 角标 + hover 播放；点击打开预览弹窗；弹窗底部「用同款技能」「以此为参考创作」 | 新增 `CaseGallery.tsx`、`CasePreviewModal.tsx`；样式进入 `styles.ts` 或拆 `styles-lobby.ts` |
| 案例数据源 | 新增只读清单（建议 `canvas-studio/assets/showcase/cases.json` 或 host route），字段：`id/title/cover/videoUrl/model/style/duration/badge/skillName/prompt`；首期用真实成片或仓库已有官方示例，标注「官方示例」，不伪造播放量 | `canvas-studio/src/contracts/showcase.ts`、host route、`assets/showcase/` |
| 官方活动 | 与推荐案例同区域 Tab 切换；活动卡可由运营配置（征集中 / 新人专享 / 本周精选）；点击打开详情页或活动弹窗 | 新增 `EventsGrid.tsx` 或合并进 `CaseGallery`；活动配置同源 JSON |
| 技能网格 | 替换横滚 `SkillCarousel` 为 `SkillGrid`：桌面 4 列 × 2 行、平板 2 列；卡片横向布局（缩略图 84×56 + 标题/简介/标签）；整卡可点填入提示词；删除「点使用…」说明；「技能广场 →」承接全量 32 个技能 | `SkillCarousel.tsx` → 新增 `SkillGrid.tsx`；复用 `SkillCard.tsx` / `skill-catalog.ts` / `VISIBLE_CATALOG` |
| 技能筛选 | 分类 chips：全部 / 品牌营销 / 动画 / 游戏 / 知识科普 / 风格实验；筛选仅做前端显隐，保留键盘可达与 `aria-pressed` | `SkillGrid.tsx` + catalog 分类字段（如暂无分类则先补元数据） |
| 媒体性能 | 预览素材不要首屏同时加载 8 个全尺寸 GIF；技能卡首帧用静态图，hover/进入视口再播放短 webm/mp4；案例封面懒加载，视频点击弹窗后再加载 | `SkillCard.tsx`、`CaseGallery.tsx`、静态资源管线 |

### P1/P2：亮暗双主题与视觉令牌

| 项 | 调整方案 |
| --- | --- |
| 语义令牌 | 把效果图的令牌映射进现有 `brand.ts` / `styles.ts`：`bg / surface / surface-2 / border / text / text-2 / muted / accent / accent-2 / accent-soft / glow / card-shadow / overlay / grad-text / hero-glow-*` |
| 亮暗同构 | 两套主题共用同一 DOM 与布局，只切换令牌；重点检查：Hero 氛围光、创作台渐变描边、案例卡白底/深底对比、技能缩略图、Toast、弹窗遮罩 |
| 主题策略 | 默认跟随系统，顶栏太阳/月亮按钮手动切换并持久化；保留现有 4 套配色预设（电影紫 / 海洋蓝 / 炽焰紫 / 琥珀金）时，确保与语义令牌兼容，避免硬编码颜色 |
| 动效与可访问性 | Hero 光晕、hover 抬升、弹窗入场保持克制；`prefers-reduced-motion` 下关闭动画；按钮/卡片键盘 focus-visible；弹窗 Esc 关闭、焦点管理；对比度满足 WCAG AA |

### P2：壳层与发布包装

| 项 | 调整方案 | 落点 |
| --- | --- | --- |
| 启动画面 | Host 启动 + Web 加载期间显示 VideoBuddy 品牌 splash，遮住冷启空窗 | `dsh-plugin-desktop`（审计报告 B-2） |
| 原生窗口 | Recovery / Dialog 等 `native-ui` 窗口替换 shadcn 默认灰白样式为 VideoBuddy 品牌色与 Logo | `dsh-plugin-desktop/src/native-ui/*`（B-3） |
| 安装与关于 | 安装器、应用图标、关于页、检查更新、隐私/许可声明统一 VideoBuddy 品牌；版本号只出现在关于页 | `dsh-plugin-desktop`、`docs/legal/*`（B-1/B-5） |
| 发布门面 | README / 官网截图统一用新首页（亮 + 暗双主题）；文档中的品牌名与旧计数同步清理 | `README.md`、`README.zh.md`、`docs/*` |
| 增长闭环 | 新人礼包、邀请有礼、官方活动按后端就绪度逐步开放；未接通前用 feature flag 隐藏，不展示假数据 | `billing-store.ts`、账户体系、运营配置 |

## 4. 组件拆分与状态建议

`StudioFrame.tsx` 已有 3400+ 行（审计 P2-3 也建议拆巨文件），这次新增内容建议独立组件，避免继续膨胀：

```text
LobbyHero.tsx             主标题 / 副文案 / 创作台 / 今日灵感
  └─ PipelineStrip.tsx    六阶段流水线
  └─ QuickPrompts.tsx     今日灵感 chips
CaseGallery.tsx           推荐案例 / 官方活动 Tab + 卡片
  └─ CasePreviewModal.tsx 预览弹窗
SkillGrid.tsx             技能网格 + 分类筛选
GiftToast.tsx             新人礼包 Toast（或复用全局 Toast）
styles-lobby.ts           仅 lobby 的样式（或继续在 styles.ts 分区维护）
```

状态建议：

- 主题：沿用 `ctx.theme` / 现有 theme presenter；增加显式切换与持久化，不另起一套主题机制。
- 提示词填入：沿用 `StudioFrame` 当前的 lobby 输入框状态与 `routeStudioSend()`；`QuickPrompts` / `SkillGrid` / 案例弹窗只调用同一 `fillPrompt(text)` 回调。
- 案例与活动：首期静态 JSON + host route；图片走本地静态资源，视频点击后再挂载 `<video>`；不新增全局定时器（遵守画布事件驱动持久化约束）。
- 积分/套餐：只读 `credits-store` / `billing-store` 快照；未登录/本地模式按 `ACCOUNT_COPY` 显示中性文案，不伪造用户或余额。

## 5. 验收标准

- **品牌**：首页、标题栏、登录页、关于页只出现 `VideoBuddy` 主品牌；不再出现 `Canvas Studio` / `创意工厂` / `探索未至之境` / `预览版`；版本号仅在关于页。
- **首屏**：1440×900 与 1920×1080 下，首屏可见 Hero + 创作台 + 推荐案例 + 推荐技能首行；无横向滚动条；Hero、案例、技能左边界对齐。
- **双主题**：亮色 / 暗色切换无闪烁、无硬编码颜色残留；文字对比度达标；图片与卡片在两种主题下都清晰。
- **交互**：今日灵感/技能卡点击填入提示词并聚焦；技能筛选正确；案例/活动 Tab 切换正确；案例弹窗可打开、Esc/遮罩/按钮关闭；「以此为参考创作」填入提示词；开始创作空输入有提示。
- **数据真实**：积分、套餐、用户身份来自真实 store；案例来自官方清单且不伪造播放量；活动配置可维护。
- **性能**：首屏不加载全部大 GIF；案例封面懒加载；弹窗关闭后释放视频；`prefers-reduced-motion` 生效。
- **测试**：新增纯函数（筛选、案例数据校验、提示词拼装）配单测；lobby 关键交互补组件/烟测；按仓库验证链跑 `corepack yarn typecheck && corepack yarn build && corepack yarn verify:loader && corepack yarn test:smoke`。

## 6. 建议排期

| 阶段 | 内容 | 预估 |
| --- | --- | --- |
| Phase 1（P0） | 品牌/文案统一、首屏布局瘦身、创作台默认 1080P、顶栏积分/升级/主题、最近项目封面化 | 1–2 人日 |
| Phase 2（P1） | 推荐案例 + 官方活动 + 预览弹窗、技能网格与筛选、今日灵感、六阶段流水线 | 2–3 人日 |
| Phase 3（P2） | 亮暗主题细节验收、splash / 原生窗口品牌、关于/更新/许可、发布截图与文档清理 | 2–4 人日 |

## 7. 待确认 / 风险

1. **主品牌迁移范围**：`VideoBuddy` 定为对外主名后，`brand-copy.ts` 的 `Canvas Studio`、userData 目录、包描述、文档中的旧名需要一次性列清单迁移，避免只改界面不改壳层。
2. **案例素材来源与版权**：需要确认首批「推荐案例」用哪些真实成片、是否有可公开的视频文件与封面；没有视频时先用官方示例静帧 + 标注「官方示例」，不要虚构播放量。
3. **积分 / 邀请 / 新人礼后端就绪度**：效果图里是占位数字；如果后端未就绪，先隐藏对应入口或 feature flag，不要写死余额。
4. **GIF / 视频体积**：效果图为了展示动效复制了约 15MB 现有 GIF 到 `docs/ui-lobby-assets/`；正式实现建议改为静态首帧 + 按需加载短 webm/mp4，或直接复用现有资产管线，避免重复资源。
5. **四套配色预设**：现有 `brand.ts` 有 4 套 accent 预设，新令牌体系需保证预设切换后 Hero 渐变、按钮、边框仍然协调。
