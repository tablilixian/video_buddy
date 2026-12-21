# VideoBuddy 首页（Lobby）全量改版交接文档

> 日期：2026-12-21  
> 交接范围：从 P0 Phase 1 到 P1/P2 的**完整首页改版**，不再只限第一阶段。  
> 新会话目标：直接落盘实现、跑通检查、在真实 Electron 中截图验收，不要只做调研或输出计划。

## 1. 仓库与当前状态

- 工作目录：`/Users/wl/Desktop/job/learn/video_buddy`
- 分支：`dev`
- 上游 `deepseek-harness/` 是固定子模块，**绝对不要修改其中任何文件**。
- 桌面自有改动放在：
  - `canvas-studio/`：画布插件、Lobby、主题、计费、技能、资产、Host 路由等。
  - `dsh-plugin-desktop/`：桌面壳、标题栏、Electron bootstrap、原生窗口、打包。
- 已批准效果图：`docs/ui-lobby-redesign-2026-12-21.html`
- 已批准调整方案：`docs/plans/VideoBuddy首页改版调整方案-20261221.md`
- 预览素材：`docs/ui-lobby-assets/`
- 前一窗口只完成了调研和方案评审，**没有修改任何生产代码**。
- 工作区已有未跟踪文件，不要删除或覆盖：
  - `canvas-studio/docs/demos/2026-12-11-视频节点词语编辑面-改前改后.html`
  - `canvas-studio/docs/protos/`
  - 根目录几份用户自己的 md
  - 上述 mockup / plan / assets
- 本轮质量目标高于保守的“少改文件”目标：**允许拆分大文件、新增组件、重构样式和调整过时守卫测试**，以高质量完成改版为最高优先级。

## 2. 产品目标与已确认决策

### 2.1 总体目标

当前首页的主要问题不是“不好看”，而是产品完整度不足：

- 多套品牌名同屏：`Canvas Studio` / `创意工厂` / `探索未至之境` / `预览版` / `v2.0.4`。
- 首屏重复品牌条、巨大浮卡、信息层级和留白不合理。
- 已有积分、订阅、主题、项目、技能、资产能力没有在首屏有效露出。
- 默认分辨率 `480P`、截断的项目元信息等开发态细节泄漏。
- 缺少作品证据、能力说明和清晰的内容轴线。

改版要统一成 **VideoBuddy** 的一体化首页，亮 / 暗双主题同构，首屏清晰表达“这是什么、能做什么、现在能开始”。

### 2.2 品牌决策

- 对外主名暂定：`VideoBuddy`
- 副标题：`AI 视频工作台`
- 旧品牌 / 旧文案从首屏和标题栏退场：
  - `Canvas Studio`
  - `创意工厂`
  - `探索未至之境`
  - `预览版`
  - 标题栏 `v2.0.4` / 版本号
- 版本号只保留在「关于」页。
- 名称后续仍可能调整，因此：
  - 优先集中到 `canvas-studio/src/brand-copy.ts` 和字典，避免散落硬编码。
  - 广泛文档 / 包描述 / userData 目录迁移可作为后续独立批次；但本轮需要完成界面、标题栏、登录页、关于页等用户可见品牌统一，避免首屏混用旧名。
- 首页 Hero 文案：
  - 主标题：`把灵感，拍成片`
  - `拍成片` 使用渐变文字。
  - 副文案：`一句话生成分镜、角色、场景与成片 — 导演、摄影、剪辑，交给 VideoBuddy Agent。`
- 保留品牌语气与现有 i18n 体系：`studio.common` / `studio.ui` / `studio.state` 等字典仍按现有架构使用，不要把中文散落回组件。

### 2.3 入口与商业化真实性

**任何没有真实后端的入口都必须隐藏或做 feature flag，不得做假按钮 / 假数据 / 假通知。**

已确认：

- 邀请 / 推荐：**不存在后端，不做邀请有礼入口**。
- 搜索：没有真实全局搜索后端，**不渲染假搜索框**。
- 通知：没有真实通知中心，**不渲染假通知按钮 / 红点**。
- 官方活动：没有真实运营内容时**隐藏官方活动 Tab / 区块**；有真实可维护内容后再开。
- 新人礼包：存在注册赠送积分，但后端标记尚未确认，**本轮不做 GiftToast**；等真实权益事件 / 标记确认后再做。
- 推荐案例：案例素材后续由用户提供，**不要自己编造案例、封面、播放量、视频地址**。先搭数据结构和组件，使用用户提供的真实素材 / 仓库已有官方示例，并明确标注。
- 积分、套餐、用户身份必须来自真实 store：
  - `credits-store` 的 `available_balance` / `creditsState.view`
  - `billing-store` 的 `planName`
  - `auth` 状态与真实用户
- 禁止写死：`2,451`、`Pro`、`李丽贤`、假 UID、假余额、假头像数据。
- 未登录 / 本地模式按现有 `ACCOUNT_COPY` 和字典显示中性状态。
- 四套旧品牌配色预设不参与本次视觉设计；视觉只要求亮 / 暗两套与 mockup 一致。保留现有 preset API 与必要测试兼容，不要为改版无故删除兼容层。

### 2.4 主题

- 默认深色，支持亮 / 暗切换。
- 顶栏太阳 / 月亮按钮调用 `ctx.theme.setTheme('light' | 'dark')`，沿用现有 `ThemeRuntime` / `theme presenter` / `body[data-ds-dark-theme]` 机制，不另起一套主题系统。
- 亮 / 暗两套使用同一 DOM 与布局，只切换语义 token。
- 默认跟随系统 / 手动切换持久化沿用现有 theme 能力，不破坏设置页「外观」里的主题控件。
- Mockup 中完整 token 值见 `docs/ui-lobby-redesign-2026-12-21.html` 的 `:root`、`[data-theme="dark"]`、`[data-theme="light"]` 段。

## 3. 全量阶段拆分

> 用户要求全量推进，不再只做 Phase 1。下面按依赖关系拆分，但新会话应持续推进到全部完成，并在每个大阶段后跑检查 / 截图，避免最后一次性爆雷。

### Phase 1（P0）：品牌、首屏骨架、主题基础、顶栏、侧栏、创作台

1. **品牌与文案统一**
   - `brand-copy.ts`：主名 `VideoBuddy`、副标题 `AI 视频工作台`、tagline / positioning / subline 与新首页一致；更新过时注释。
   - `studio-locale-dicts.ts`：`brandNameZh`、`tagline`、`welcome`、Hero 文案等改为新口径；保持 zh/en key 对齐与占位符一致。
   - 首屏移除 `Canvas Studio` / `创意工厂` / `未开拍的现场` / `探索未至之境` / `预览版`。
   - 标题栏去掉版本号；版本保留到「关于」。
   - 登录页 / 关于页 / 其他首屏可见位置统一 VideoBuddy（不要漏掉 `LoginModal`、桌面标题栏等）。
   - 后续文档全面同步可在品牌名最终确认后单独收口，但界面可见旧名本轮清干净。

2. **首屏布局瘦身**
   - 去掉 lobby 顶部重复品牌条和巨大浮卡外壳。
   - 内容区域 `max-width: 1180px` 居中，Hero、创作台、后续案例 / 技能共用同一内容轴线。
   - 侧栏宽度按 mockup 约 236px（注意现有 grid / strip 守卫，见 §5）。
   - Hero 结构：主标题 + 副文案 + 创作台；公告胶囊仅在真实内容存在时展示（没有真实更新公告可先不做，不要假公告）。
   - 保持 `.csChat` / `renderSlot('main')` 常驻挂载，通过 CSS grid 重排，不条件卸载。

3. **主题语义 token**
   - 在 `canvas-studio/src/brand.ts` 增加亮 / 暗语义 token，映射 mockup：
     - `bg / bg-2 / sidebar / surface / surface-solid / surface-2 / surface-3`
     - `border / border-strong / text / text-2 / muted`
     - `accent / accent-2 / pink / amber / green`
     - `accent-soft / accent-border / glow`
     - `shadow / card-shadow / grid-line / titlebar / composer-bg`
     - `chip-bg / chip-bg-hover / overlay / grad-text`
     - `hero-glow-1 / hero-glow-2 / hero-glow-3`
     - `case-thumb-bg / toast-shadow`
   - `brandCssText()` 同时输出浅色 `body[data-cs-brand="<id>"]` 和深色 `body[data-ds-dark-theme][data-cs-brand="<id>"]`；新增 token 两轨都要有定义。
   - 保持 `--cs-*` 命名空间纪律，避免在组件中硬编码 mockup 的十六进制色值；若某个 mockup 值只适合作为默认主题常量，放进 token 并让组件消费。

4. **内容区顶栏**
   - 新增独立组件（建议 `ContentTopbar.tsx`），不要继续膨胀 `StudioFrame.tsx`。
   - 真实入口：积分余额、升级 Pro、主题切换、用户头像 / 用户入口。
   - 不渲染邀请、假搜索、假通知。
   - 积分 / 升级接既有 `openBilling` / `BillingPage`；套餐、积分显示真实值；无数据时显示中性占位或隐藏，不能写死。
   - 顶栏放置需保证：
     - 与 mockup 的 `.main > .topbar + .scroll` 信息层级一致。
     - 不破坏 `.csFrame[data-mode="lobby"]` grid。
     - 不卸载 `.csChat`。
     - work 态不要出现假的全局入口；可只在 lobby / lobby-pending 展示，或按产品需要统一展示真实入口。
   - 桌面标题栏 `dsh-plugin-desktop/src/client/ExtendedTitlebar.tsx` 移除 `DesktopVersionControl` 的版本展示，样式同步；检查 `extended-styles.ts` 和桌面测试。

5. **侧栏与最近项目**
   - 品牌行：Logo + `VideoBuddy` + 副标题 `AI 视频工作台` + 收起按钮；`PRO` 标签必须基于真实 `planName`，无真实套餐时不显示或显示中性状态。
   - 新建按钮、导航（首页 / 技能 / 资产 / 项目）、最近项目区按 mockup 重排。
   - 项目行：约 38px 封面（现有首字 / tone fallback 可继续用；没有项目图片字段不要伪造图片）、标题、可读元信息（镜头数 / 状态 / 相对时间）、状态 badge、hover 操作。
   - 底部「查看全部项目 →」或等价入口：必须接到真实行为（例如展开 / 进入项目视图），不能是假 toast。
   - 保留现有分组、重命名、删除、移动分组等真实能力，不要为了外观删功能。
   - `UserCard`：显示头像 + 名字 + 真实套餐 / 积分副行（如 `Pro · 2,451 积分` 的数据全部来自真实 store），不再展示裸邮箱作为主副行；弹层内继续保留 `CreditsCard`、设置、外观、退出等真实入口。

6. **Hero / 创作台**
   - `LobbyHero.tsx` 改为 mockup 的居中 Hero 标题 + 副文案 + 现有资产库入口（`csWelcomeSample` 与 `t('library')` 兼容守卫）。
   - 保留问候 / 语言切换 / 用户名逻辑与测试约定，不要引入假用户兜底。
   - 创作台仍使用上游 composer：
     - 保留 `renderSlot('main')` 常驻。
     - 保留 `conversation.input.left` / `.right` 的规格 chips 与模式 chip。
     - 保留发送按钮锚 `data-cs-send` 与「开始创作」药丸外观。
     - 视觉按 mockup 重塑：圆角卡片、渐变描边、glow、工具行、发送按钮。
     - 不要使用上游哈希 CSS Modules 类名；用现有稳定 DOM 钩子和自有类名。
   - 上游 hero 的 `探索未至之境` 标题、鱼形 Logo、`预览版` 徽章需要隐藏 / 替换：
     - 上游 `HeroShell.tsx` 渲染 fish + headline + previewBadge；`conversation.hero.brand.mark` 槽当前注册 `HeroBrandMark`。
     - 可用槽替换、CSS 作用域或组合方案；必须在真实 Electron 验证不影响输入框、草稿、滚动和 work 态。
   - 默认分辨率改 `1080P`：
     - 检查 `src/resolution-tiers.ts`、`src/resolution-display.ts`、`src/host-config.ts`、`src/lobby-spec.ts`、`LobbySpecRow.tsx`。
     - 同步更新 `tests/lobby-spec.test.mjs` 及所有默认分辨率断言。
     - 关注费用披露 / 设置项默认值影响，必要时在相关位置说明或保留可配置覆盖。
   - 占位文案改成视频场景示例，去掉技术说明式底注或按新设计调整（注意 CV-182 对 `[data-composer-card]::after` 文案的旧守卫，如产品确认去掉需同步更新测试）。
   - 可先做 mockup 中的创作台主体；今日灵感 chips、六阶段流水线属于 Phase 2。

### Phase 2（P1）：推荐案例、官方活动、技能网格、今日灵感、流水线

1. **推荐案例与官方活动**
   - 新增独立组件（建议 `CaseGallery.tsx` + `CasePreviewModal.tsx`）。
   - 桌面 5 列、窄屏 3 / 2 列；卡片 16:10 缩略图 + 模型 / 风格 / 时长 + 角标 + hover 播放。
   - 点击打开预览弹窗；支持 Esc / 遮罩 / 关闭按钮；底部操作可「用同款技能」「以此为参考创作」，接到真实填入 prompt 行为。
   - 数据源必须是真实可维护清单（例如 `canvas-studio/assets/showcase/cases.json` 或 Host route + contract）；字段建议 `id/title/cover/videoUrl/model/style/duration/badge/skillName/prompt`。
   - **没有用户提供素材前不要编造案例**；使用仓库已有官方示例 / 用户提供的文件，并标明「官方示例」，不伪造播放量。
   - 官方活动与案例同区域 Tab 切换；**仅在存在真实可维护活动内容时显示**，否则隐藏 Tab / 不渲染。
   - 视频点击后再挂载 `<video>`，封面懒加载，关闭弹窗释放视频资源。

2. **技能网格**
   - 将 `SkillCarousel` 替换 / 新增为 `SkillGrid.tsx`：桌面 4 列 × 2 行、平板 2 列；卡片横向布局（缩略图 84×56 + 标题 / 简介 / 标签）。
   - 整卡可点，填入提示词并聚焦输入框；「技能广场 →」接 `setSkillMarketOpen(true)`。
   - 分类筛选 chips：全部 / 品牌营销 / 动画 / 游戏 / 知识科普 / 风格实验；若现有 `skill-catalog.ts` 没有分类元数据，先补元数据，筛选为前端显隐，保留键盘可达和 `aria-pressed`。
   - 媒体性能：首帧静态图，hover / 进入视口再播放短 webm/mp4，不要首屏加载全部大 GIF。
   - 删除「点使用填进输入框」的说明文案，交互自解释。

3. **今日灵感 chips**
   - 输入框下方 4 个可点击灵感 chip，点击填入提示词并聚焦输入框。
   - 内容可由配置维护；如无真实配置先用明确可维护的本地配置，不要伪装成后端动态数据。
   - 沿用 `StudioFrame` 的 lobby 输入状态 / 填词回调，不另造第二份输入状态。

4. **六阶段流水线**
   - Hero 下方紧凑流水线：创意 → 分镜 → 角色 → 场景 → 关键帧 → 成片 +「Agent 自动编排」。
   - 阶段定义复用 `workflow-stage.ts`，不另造概念。
   - 只做静态 / 当前阶段展示，不做假的进度动画。

### Phase 3（P2）：主题精修、壳层与发布包装、增长闭环

1. **亮暗主题细节验收**
   - 检查 Hero 氛围光、创作台渐变描边、案例卡、技能缩略图、Toast、弹窗遮罩在亮 / 暗两套下都清晰。
   - 无硬编码颜色残留；对比度达标；`prefers-reduced-motion` 生效；hover / focus-visible / 键盘可访问。
   - 默认跟随系统 / 顶栏手动切换并持久化。

2. **启动画面与原生窗口**
   - Host 启动 + Web 加载期间显示 VideoBuddy 品牌 splash，遮住冷启空窗（`dsh-plugin-desktop`）。
   - Recovery / Dialog 等 `native-ui` 窗口替换默认灰白样式为 VideoBuddy 品牌色 / Logo。
   - 所有原生 / 壳层窗口品牌统一，但版本号只在关于页。

3. **安装与关于**
   - 关于页保留版本、许可、检查更新、隐私声明；版本号不在标题栏 / 首屏。
   - 安装器、应用图标、关于页、检查更新、隐私 / 许可声明统一 VideoBuddy 品牌。
   - 若主品牌名最终确认，再统一包描述、README、官网截图、docs 旧名和计数；若仍可能改名，保持品牌常量集中，不做不可逆的大规模文档迁移。

4. **增长闭环**
   - 新人礼包：等真实权益状态 / 注册赠送标记确认后，用真实事件驱动可关闭 Toast，不写死「3,000 积分」。
   - 邀请有礼：目前无后端，**不实现假入口**；后续有真实推荐系统再开。
   - 官方活动：有真实运营配置和内容源后再开放。
   - 未接通能力统一 feature flag 隐藏。

## 4. 代码结构与关键落点

### 4.1 主要文件

| 文件 | 作用 / 注意点 |
| --- | --- |
| `canvas-studio/src/brand-copy.ts` | 品牌文案集中源；更新 `BRAND`、空态 / 错误态中旧品牌描述 |
| `canvas-studio/src/brand.ts` | `--cs-*` token 生成、presets、`SURFACE_LIGHT/DARK`、`brandCssText()`、favicon；新增 mockup 语义 token 要两轨都有 |
| `canvas-studio/src/client/studio-locale-dicts.ts` | `studio.common` zh/en；key 必须一一对应，占位符一致 |
| `canvas-studio/src/client/studio-ui-dicts.ts` | UI 文案 key；顶栏、侧栏、案例、技能、主题等新文案优先加这里 |
| `canvas-studio/src/client/LobbyHero.tsx` | 现为品牌条；改为 Hero 标题 + 副文案 + 资产库入口；保留 locale / greeting / library 约定 |
| `canvas-studio/src/client/StudioFrame.tsx` | 3400+ 行核心容器；lobby / lobby-pending / work 布局、侧栏、`.csChat` 常驻、主题订阅、billing / credits / auth / slot 接线 |
| `canvas-studio/src/client/styles.ts` | 12000+ 行样式；有大量视觉守卫（见 §5）；建议把新的大块样式拆到独立模块或按需放宽守卫 |
| `canvas-studio/src/client/ProjectList.tsx` | 项目行 / 分组 / hover 操作；保留 `csProjectsHeader`、`renderRows(ungrouped)`、`csProjectFlatDivider` 等测试约定或同步更新 |
| `canvas-studio/src/client/UserCard.tsx` | 用户条 / 弹层；真实 auth / credits / plan；禁止 `useStudioLocale()`、`localeOptions`、`setStudioLocale`、`theme.setTheme`（现有测试） |
| `canvas-studio/src/client/CreditsCard.tsx` | 积分 / 套餐卡；真实 `AccountCreditsView` / `planName`；`csCreditsUpgrade" onClick={onOpenBilling}` 等守卫 |
| `canvas-studio/src/client/LobbySpecRow.tsx` | 规格 chips / 模式 chip / 发送按钮锚；默认分辨率与费用展示 |
| `canvas-studio/src/client/LobbyPopover.tsx` / `LobbyStashBar.tsx` | 规格气泡与参考内容暂存条 |
| `canvas-studio/src/client/SkillCarousel.tsx` / `SkillCard.tsx` | Phase 2 技能区；可改为 / 新增 `SkillGrid.tsx` |
| `canvas-studio/src/client/index.ts` | 3300+ 行；slot 注册、theme presenter、lobby 发送认领、Host 接线 |
| `canvas-studio/src/lobby-spec.ts` / `src/resolution-tiers.ts` / `src/resolution-display.ts` / `src/host-config.ts` | 默认分辨率 / 规格真值 |
| `canvas-studio/src/project-cover.ts` / `src/project-row.ts` / `src/project-store.ts` | 项目封面 fallback、元信息、项目数据 |
| `canvas-studio/src/skill-catalog.ts` | 技能目录 / 分类元数据 |
| `canvas-studio/src/workflow-stage.ts` | 六阶段流水线定义复用 |
| `dsh-plugin-desktop/src/client/ExtendedTitlebar.tsx` + `extended-styles.ts` | 桌面标题栏品牌 / 版本展示 |
| `dsh-plugin-desktop/src/native-ui/*` | 原生窗口品牌化（P2） |
| `dsh-plugin-desktop/src/index.ts` | 桌面壳 / splash / userData / 启动流程（P2） |

### 4.2 已确认架构事实

- `StudioFrame.tsx` lobby 渲染顺序：
  - `.csFrame[data-mode="lobby"]` > `.csProjects` 侧栏 > `<main className="csCanvas">`（lobby 时是 `LobbyHero`）> `<aside className="csChat">`（`.csConversation` + `renderSlot('main')`）> `.csLobbyTail`（技能横滚）> overlays / pages。
- `.csChat` 在三种模式下始终挂载，只通过 CSS grid 重排。**禁止** JSX 条件搬家 / 卸载 conversation slot。
- lobby / lobby-pending grid 当前为 3 列，lobby 第三列 0px；`.csChat` 在中栏第 2 行居中，`.csLobbyTail` 第 3 行。
- `StudioFrame` 已订阅主题：
  - `ctx.theme` 类型 `ThemeRuntime` 暴露 `getTheme()` / `setTheme(id)`。
  - `ctx.on('theme/change')` + `useSyncExternalStore`，`sbLight = themeSnapshot.active.colorScheme === 'light'`。
  - `index.ts` `applyThemeToDom` 切换 `body[data-ds-dark-theme]` 与 color-scheme。
  - `SettingsModal` 已有主题 / 语言 / 外观控件，不要破坏。
- `StudioFrame` 已有 `signedInName = auth.status === 'signed-in' ? auth.user?.name : undefined` 作为唯一身份判据，`LobbyHero` / `RailStrip` 共用。
- `ProjectList` 无项目图片封面字段，当前用 `coverInitial` / `coverToneClass` 六档首字色块；若要做真实图片封面需另补 Host 数据，不要伪造。
- `CreditsCard` 全真实数据；`localMode` 返回 null；未登录 / 无数据有中性展示。
- 上游 Hero DOM 稳定钩子：
  - `data-phase`（main 根节点，hero / active / settling）
  - `data-content-phase`（embedded）
  - `data-conversation-scroll`（滚动容器）
  - `data-composer-card`（输入卡）
  - `data-sidebar-right-expand`（右栏展开按钮）
  - `data-slot`（槽渲染点）
  - 上游 CSS Modules 类名是哈希，**不要尝试用哈希类名覆盖**。
- 上游 `HeroShell.tsx` 渲染 fish + `hero.headline`（`探索未至之境`）+ `hero.preview`（`预览版`）；`conversation.hero.brand.mark` 槽当前注册 `HeroBrandMark`；composer 在 `ConversationRoot` 中独立于 HeroShell 保持挂载。
- 上游 `ConversationRoot` hero 态有 workspace row（`WorkspaceChip` 等），现有 CSS 已隐藏部分下拉 / 模型座椅，注意不要破坏 CV-259 等守卫。
- `dsh-plugin-desktop` 当前标题栏显示 `VideoBuddy` + `DesktopVersionControl`（`v2.0.4`）；`profile.spec.ts` 中仍有 `preset.name === 'Canvas Studio'` 等旧品牌断言，需要随新品牌更新。
- 现有 `brand-copy.ts` 有 `BRAND.name='Canvas Studio'`、`nameZh='创意工厂'`、`tagline='From idea to final cut.'`、`taglineZh='从创意到成片'`、`positioning`、`positioningFull`、`subline`，以及 `EMPTY_COPY` / `LOBBY_COPY` / `SLATE_COPY` / `ACCOUNT_COPY` / `LOADING_COPY` / `ERROR_COPY`。注释里也有旧品牌描述，需要同步更新。

## 5. 测试与守卫：先读懂，再合理调整

仓库测试很严格。**不要为了省事直接删除测试**；但产品需求明确变化时，应更新断言到新真值，必要时把过时守卫替换为更合理的新守卫。允许放宽“行数 / 文件大小 / 单文件必须包含所有规则”等实现约束，但不要放宽安全、数据真实性、可访问性、不卸载 conversation 等本质约束。

### 5.1 必读测试

- `canvas-studio/tests/visual-tokens.test.mjs`
- `canvas-studio/tests/studio-locale.test.mjs`
- `canvas-studio/tests/user-identity-switch.test.mjs`
- `canvas-studio/tests/lobby-spec.test.mjs`
- `canvas-studio/tests/brand.test.mjs`
- `canvas-studio/tests/lobby-stash.test.mjs`
- `canvas-studio/tests/host-boundary.test.mjs`（如存在）
- `canvas-studio/tests/account-format.test.mjs`、`account-state.test.mjs`、`account-ledger-quote.test.mjs` 等计费相关测试
- `dsh-plugin-desktop/tests/profile.spec.ts` 及其他桌面测试

### 5.2 现有重要守卫摘要

- `styles.ts` 当前有严格文本守卫：
  - 恰好 2 个反引号（模板字面量分隔符），内部不能有反引号。
  - 所有引用的 `--cs-*` 必须在 `brand.ts` 定义；死 token 基线目前包括 `--cs-accent-deep`、`--cs-fs-2xl`、`--cs-space-7`。
  - `@keyframes` 只允许 `csDevelop*` / `csAdvance*` / `csYield*` 及遗留 `csToastIn` / `csLogoPulse`。
  - `backdrop-filter` 全文件配额 3 条，且必须用 `--dsw-mask-blur`。
  - C7：`.csLobbyHero` 必须引用 `--cs-canvas-bg-l1`、`--cs-canvas-grid-major`、`--cs-canvas-grid`，保留 `background-size: ... 120px 120px, 24px 24px` 与第一层 accent-soft radial-gradient。
  - DD-10：lobby / lobby-pending `.csChat` 必须共用同一条规则，保留 `--cs-canvas-bg-l1`、网格 token、120/24、第一层 accent-soft 光晕、`--cs-line` 边框。
  - C9：`.csFrame` 保留 `grid-template-columns: minmax(200px, 280px) minmax(320px, 1fr) minmax(320px, 480px)`、`min-width: 840px`、`overflow-x: auto`。
  - DD-08：`styles.ts` 中每个 `[data-*]` / `[aria-*]` 选择器必须由 `.tsx` 写入，或在宿主注入 allowlist（`ds-dark-theme`、`data-phase`、`data-slot`、`data-conversation-scroll`、`data-content-phase`、`data-sidebar-right-expand`）。
  - CV-259：必须保留 `.csChat [data-phase="hero"] button[aria-haspopup="menu"] { display: none !important; }`，不要恢复模型座椅白名单（当前产品口径：hero 隐藏模型选择）。
  - CV-182：`[data-composer-card]::after` 必须保留 `content: 'Enter 提交 · Shift + Enter 换行'`；`.csLobbyThumbPeek` 保持 `bottom: calc(100% + 8px)` 且无 `top:`。如果新设计决定移除底部技术提示，需要同步更新测试而不是静默删掉。
  - CV-262：hero / settling 滚动条规则保留 `scrollbar-gutter: auto`、`scrollbar-width: none`、不写 `overflow`，配对 `::-webkit-scrollbar`，且 embedded `data-content-phase` 版本也要有；禁止无相位 `.csChat [data-conversation-scroll]` 规则。
  - DD-09/b：`.csFrame[data-rail="strip"]` / `[data-chat="strip"]` / 组合态列宽与 min-width 不能破坏；chat strip 绝对定位隐藏规则保留。
  - CV-181：`.csLobbyActions .csWelcomeSample` 规则和 `LobbyHero.tsx` 消费方保留。
  - REQ-030：`csRailCreate` + `goHome`、`csRailMenu` + `aria-disabled="true"` 灵感占位 + `setSkillMarketOpen(true)` + `setLibOpen(true)`、`UserCard` 内 `<CreditsCard>` / `creditsView={creditsState.view}`、`CreditsCard` 的 `csCreditsUpgrade" onClick={onOpenBilling}`、`ProjectList` 的 `csProjectsHeader` / `renderRows(ungrouped)` / `csProjectFlatDivider` 等保持或按新结构同步更新。
  - 规格行类名与样式双向配对清单（`visual-tokens.test.mjs`）要求新 `csLobby*` 类既有规则又有消费者；新增类时同步维护守卫或拆分样式并更新守卫。
  - 视觉 token 守卫对 `--cs-*`、C7 / DD-10 / C9 / DD-08 等是“真实 DOM 契约”测试，不要用绕过方式削弱；如果新布局确实改变规则，更新测试使其继续验证新布局的本质。
- `studio-locale.test.mjs`：
  - `studio.common` zh/en key 集合必须一致；`greeting` 占位符 `{name}` + `{welcome}`，`tagline` `{tagline}`。
  - `LobbyHero.tsx` 必须包含 `useStudioLocale()`、精确 `t('greeting', { name: greet, welcome: t('welcome') })`、`t('tagline', { tagline:`、`t('library')`，不能出现 `你好，{greet}`。如果重构 LobbyHero 文案结构，要同步更新这条守卫并保留“走字典、中英占位符一致”的本质。
  - `UserCard.tsx` 不得包含 `useStudioLocale()`、`localeOptions`、`setStudioLocale`、`theme.setTheme`（语言留在设置通用页，主题切换由顶栏 / 设置承载；若产品改变此决策再同步改测试）。
  - `SettingsModal` 必须保留语言 / 主题 / 外观页签控件。
  - 残余中文白名单 `RESIDUAL_CHINESE_WHITELIST`：`src/client` 新增或修改 `.ts/.tsx` 如果代码层（剥注释后）含中文，必须迁到双语字典，或按 `dict` / `logic` / `p6a/b/c` 登记；过期条目要删。新组件优先走字典 key。
- `user-identity-switch.test.mjs`：
  - 禁止 `USER_MOCK`、真人假名、假 UID、假账号身份。
  - `StudioFrame` 保持唯一 `signedInName` 判据，`LobbyHero` / `RailStrip` 共用；无身份用 `GuestAvatar` / 中性称呼。
- `brand.test.mjs`：
  - `brandCssText` 必须包含 preset 选择器、深 / 浅 `--cs-accent` 值、fixed colors、non-color tokens、所有 token 在 preset 中都有定义；DD-03 敏感 token 明暗两轨都要存在（`--cs-glow-accent`、`--cs-gate`、`--cs-scrim`、`--cs-node`、`--cs-node-hi`、`--cs-line`、`--cs-line-hi`、`--cs-canvas-bg`、`--cs-float`）。
- `lobby-spec.test.mjs`：
  - 当前有 `DEFAULT_LOBBY_RESOLUTION === '480p'` 断言；改 1080P 时更新它以及所有相关默认值 / 费用展示测试。
- 若新增测试文件 / 类名 / token / 数据 contract，优先补行为测试（纯函数 + 源码 / 组件接线 + 真 Electron 截图验收）。

### 5.3 关于“放宽限制”

允许并且鼓励：

- 拆分 `StudioFrame.tsx` / `styles.ts` / `index.ts` 为多个组件和样式模块，避免继续把大文件撑大。
- 把仅服务于旧设计 / 旧文案的守卫测试更新为新设计契约，或拆成更合理的新测试。
- 把 `styles.ts` 的严格文本配额守卫（反引号数量、backdrop-filter 配额、必须写在同一文件等）改为适应拆分后的结构，但不能删除对真实安全 / 布局 / token 定义的验证。
- 只要不修改 `deepseek-harness/`、不破坏真实数据、不卸载 conversation、不引入假入口，质量优先。

## 6. 推荐执行顺序

1. **先读守卫测试和当前实现**，列出会受影响的断言与文件。
2. 改品牌常量 / 字典 / 首屏文案，清理可见旧品牌。
3. 设计并落主题语义 token（亮 / 暗两轨），先保证 `brand.test` 和 token 守卫通过。
4. 拆出 `ContentTopbar`、案例 / 技能 / 流水线 / 今日灵感等新组件，避免继续堆大文件。
5. 重构 lobby 布局与侧栏 / 项目行 / 用户卡 / Hero / composer 样式。
6. 接真实顶栏能力（credits / billing / theme / auth）并移除标题栏版本号。
7. 实现 Phase 2 组件与数据契约 / 真实素材接入；没有真实数据的入口隐藏。
8. 做 Phase 3 的主题细节、splash / native-ui / about / 品牌包装；未就绪增长功能用 feature flag 隐藏。
9. 同步更新测试和守卫，补充必要的新测试。
10. 运行完整验证链并修复：
    - `corepack yarn typecheck`
    - `corepack yarn build`
    - `corepack yarn verify:loader`
    - `corepack yarn test:smoke`
    - 或根目录 `corepack yarn check`
    - 桌面测试按仓库脚本运行
11. 启动真实 Electron 验证并截图（暗 / 亮两套，1440×900 与 1920×1080），与 mockup 对照；至少覆盖：
    - 首屏不出现旧品牌 / 旧 Hero 文案 / 版本号；
    - 顶栏只有真实入口，积分 / 套餐 / 用户来自 store；
    - 侧栏最近项目可读、封面 fallback 正常、用户卡真实；
    - Hero 标题 / 副文案 / 创作台 / 发送按钮视觉对齐；
    - 主题切换实时生效并持久化；
    - 输入框草稿、滚动位置、会话在模式切换 / 页面交互中不丢；
    - 亮 / 暗主题和窄窗口无横向溢出；
    - 推荐案例 / 技能 / 今日灵感 / 流水线交互正常，无假数据；
    - 弹窗 Esc / 遮罩 / 关闭按钮、键盘 focus-visible、`prefers-reduced-motion` 正常。
12. 最后汇报修改文件、新增 / 更新测试、验证命令结果、Electron 截图路径，以及任何仍需用户确认的品牌名 / 素材 / 后端未就绪项。

## 7. 验收清单

- **品牌**：首页、标题栏、登录页、关于页只出现 `VideoBuddy` 主品牌；首屏无 `Canvas Studio` / `创意工厂` / `探索未至之境` / `预览版`；版本号仅在关于页。
- **首屏**：1440×900 与 1920×1080 下首屏可见 Hero + 创作台 + 推荐案例 + 推荐技能首行；无横向滚动条；Hero、案例、技能左边界对齐。
- **双主题**：亮 / 暗切换无闪烁、无硬编码色残留；文字对比度达标；图片与卡片在两种主题下都清晰。
- **交互**：今日灵感 / 技能卡点击填入提示词并聚焦；技能筛选正确；案例 / 活动 Tab 切换正确；案例弹窗可打开、Esc / 遮罩 / 按钮关闭；「以此为参考创作」填入提示词；开始创作空输入有提示。
- **数据真实**：积分、套餐、用户身份来自真实 store；案例来自官方 / 用户提供清单且不伪造播放量；活动配置可维护；未接入后端入口隐藏。
- **性能**：首屏不加载全部大 GIF；案例封面懒加载；弹窗关闭释放视频；`prefers-reduced-motion` 生效。
- **稳定性**：`deepseek-harness/` 零修改；`.csChat` / `renderSlot('main')` 始终挂载；无未处理类型 / 构建 / 守卫错误。
- **测试**：相关单测、守卫、smoke 与完整 check 通过；新功能有对应测试。

## 8. 需要新会话注意的开放项

- 主品牌 `VideoBuddy` 仍是暂定，可能后续改名：界面先统一，但避免不可逆的大规模包名 / userData 目录 / 全量文档迁移，除非用户明确确认。
- 推荐案例素材、官方活动内容、新人礼包后端标记、邀请 / 搜索 / 通知后端均未就绪：按 §2.3 隐藏或做 feature flag，不要造假。
- 真实项目图片封面字段需要 Host 数据支持；没有之前用现有首字 / tone fallback，不伪造图片。
- 顶栏与上游 hero 标题替换需要在真实 Electron DOM 中验证；禁止改 `deepseek-harness/`，优先用稳定钩子 / 槽 / 自有组件组合。
- 允许重构和拆分大文件，允许更新过时守卫测试，但必须以真实用户可用、真实数据、亮暗双主题、Electron 实测为最终标准。

---

## 9. 可直接给新会话的简短提示词

```text
请接手 `/Users/wl/Desktop/job/learn/video_buddy` 的 VideoBuddy 首页全量改版（P0/P1/P2 全部推进）。先完整阅读交接文档 `docs/plans/VideoBuddy首页改版全量交接-20261221.md`，再直接开始实现代码并验证，不要只输出计划。严格不修改 `deepseek-harness/` 子模块；以高质量完成任务为最高目标，可拆分大文件、重构样式、更新过时守卫测试，但必须保留真实数据、不造假入口、`.csChat`/`renderSlot('main')` 常驻挂载、亮暗双主题和 Electron 实测。完成后跑完整检查并汇报修改文件、测试结果、截图路径和仍需确认的事项。
```
