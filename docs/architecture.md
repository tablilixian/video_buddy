# VideoBuddy 架构

> 面向维护者。产品怎么用见[用户指南](user-guide.md)，出问题见[故障排查](troubleshooting.md)，怎么改见[参与贡献](../CONTRIBUTING.md)。
>
> 本文只描述**本仓库自己拥有的东西**。上游 DeepSeek Harness（下文简称 DSH）的内部行为不在本文承诺范围内——那部分由上游自己负责。

## 1. 三层总览

VideoBuddy 由三层拼成。分清这三层，是读懂这个仓库的第一步。

```mermaid
flowchart TB
  subgraph Shell["① 桌面壳 · dsh-plugin-desktop/"]
    Win[Electron 窗口 / 托盘 / 对话框]
    Prof[profile 与内置 pnpm]
    Upd[更新检查与下载]
    Term[内置终端]
  end
  subgraph Base["② DSH 底座 · 上游 deepseek-harness/"]
    Host[Cordis Host · Loader · 插件组合]
    Agent[Agent 运行时 / 会话 / 工具调用]
    Model[模型接入 / 凭证 / 设置]
    Web[Web carrier（回环 HTTP + WebSocket）]
  end
  subgraph Canvas["③ 画布层 · canvas-studio/"]
    Reg[项目注册表 / 画布状态]
    Tools[生成 · 合成 · 渲染 工具面]
    Frame[StudioFrame 客户端界面]
    Skill[skills 与提示词装配]
  end

  Shell --> Host
  Host --> Agent
  Host --> Model
  Host --> Web
  Canvas --> Host
  Web --> Frame
  Agent --> Tools
  Tools --> Reg
  Frame --> Reg
```

| 层 | 归属 | 职责 | 不负责 |
| --- | --- | --- | --- |
| ① 桌面壳 | 本仓库 `dsh-plugin-desktop/` | 原生外壳：窗口、托盘、profile、内置终端、更新、诊断打包、发布 | 不做界面主区，不碰上游实现 |
| ② DSH 底座 | 上游 `deepseek-harness/`（钉版） | Agent 运行时、会话、模型接入、凭证、设置、插件加载、Web carrier | 不含任何画布与成片概念 |
| ③ 画布层 | 本仓库 `canvas-studio/` | 项目与画布状态、媒体生成／合成／渲染工具、整个主界面、skills | 不自建 Agent 运行时，不自建插件加载器 |

> **为什么是三层而不是两层**：DSH 提供的是「模型 + Agent + 会话」的能力，画布提供的是「一支成片」的产能。两者职责不同、版本节奏也不同——底座要跟着上游走，画布要跟着成片质量走。所以底座用**钉版的上游发布包**，画布用**自有的 Cordis 插件**实现，两者在 Cordis Host 上相遇。

### 三层怎么拼起来

拼装点集中在 `dsh-plugin-desktop/cordis.patch.yml`——一份对上游默认插件表打补丁的声明：

- **插入**桌面自有插件：`desktop-shell`（兼容模式）、`desktop-terminal`、`desktop-diagnostics`、`desktop-notifications`、`desktop-pnpm`、`desktop-profiles`、`desktop-updates`，以及 `canvas-studio`。
- **禁用**上游 `ui-layout` 与 `ui-sidebar`：画布层接管整个根座位，上游侧边栏与根布局随之退出。
- **保留**上游对话座位：`StudioFrame` 在右侧渲染官方 conversation slot，所以聊天在画布里依然可用。
- **保留**上游 `web-runtime` 的默认行为，只关掉「启动即开浏览器」和「打印 URL」——桌面启动没有终端操作员在等那行就绪输出。

## 2. 启动顺序

1. Electron 取单实例锁，读桌面私有的 profile／模式状态。
2. Launcher 准备激活 profile，但**不会为了列举 profile 而改写用户 profile**。
3. Launcher 提供当前 generation 的 native runtime、`desktopProfiles` bootstrap 与内置 pnpm 环境。
4. Cordis root 启动 Loader entries。**桌面自有 service 在第三方插件能读到之前注册完毕。**
5. 上游 `dsh-base`、`dsh-web-app` 与 profile 里的第三方 bundle 组成 Web carrier。
6. Host 默认绑定回环地址（用户明确确认风险后才可绑所有网卡）；Electron 创建 `BrowserWindow`，从回环地址加载同源页面。
7. **Web surface 成功加载后**才创建托盘，并提交 profile 的 last-known-good 状态。

任何 profile 或模式切换都会**dispose 当前 generation 再启新的**。Service reference、窗口对象和 subprocess handle **不得跨 generation 缓存**——这是整个桌面壳最容易被违反、也最难查的一条约束。

平台差异（目录选择、菜单、Dock 图标、原生材质、更新下载）集中在启动时选择一次的 `ElectronPlatformStrategy` seam；generation 与 runtime 里只保留各平台共享的生命周期流程。

## 3. 谁拥有哪块界面

| 界面区域 | 拥有者 | 说明 |
| --- | --- | --- |
| 主区（根座位） | **画布层** | `StudioFrame` 顶替上游默认页面；上游 `ui-layout` 被禁用，画布层提供它期待的 `ctx.layout` 服务 |
| 右侧对话 | **上游** | conversation slot 原样保留并由画布层渲染，聊天在画布里可用 |
| 侧边栏 | **无** | 上游 `ui-sidebar` 被禁用；侧边栏客户端静态依赖 `ui-layout`，留着会让客户端 Loader 失败 |
| 原生窗口边框、托盘、菜单 | **桌面壳** | 桌面级确认／警告／错误走独立的沙箱模态窗口，不进 Web 组件树 |
| 设置与模型面板 | **画布层** | 画布层提供模型目录、账号与计费视图 |

> **兼容模式**要求上游默认客户端**不带任何覆盖**地运行。上游行为若必须改变，走「自有 client 插件替换文档化槽位」的路子，而不是改上游包。

## 4. 数据流

用户的一次成片请求，主线是这样走的：

```mermaid
sequenceDiagram
  participant U as 用户
  participant F as StudioFrame（画布层）
  participant A as DSH Agent
  participant T as 画布工具面
  participant R as 项目注册表
  U->>F: 说清楚要做什么
  F->>A: 提交对话（带项目 cwd）
  A->>T: 调用 write_screenplay / write_storyboard / video_generate / compose …
  T->>R: 落盘画布节点与资产
  T-->>A: 返回工具结果（节点 id、@ref 句柄）
  A-->>F: 回写对话
  F->>R: 渲染成片，落盘并回填节点指针
```

三条横切规则：

1. **工具是唯一的落盘入口。** 画布状态只能经由画布工具面写入，不允许 UI 直接改状态文件。
2. **`@ref` 句柄是唯一的素材引用方式。** 工具结果里返回的句柄是模型引用素材的唯一凭据。
3. **成片产物自动落画布。** 渲染完成后产物回填到对应节点，并带上血缘指针。

## 5. 状态与持久化

| 数据 | 落点 | 说明 |
| --- | --- | --- |
| 数据 home | `~/.videobuddy` | 可用 `$VIDEOBUDDY_HOME` 覆盖 |
| 上游运行时 home | `$DSH_HOME`（**指向上面那个目录**） | 桌面启动时**自己设定**；用户自装的 DSH CLI 导出的 `$DSH_HOME` 一律不采纳 |
| 项目注册表 | `$DSH_HOME/canvas-studio/` | 项目记录、资产库、设备标识 `device.json` |
| 画布状态 | 项目目录内 | 每个项目一份画布 JSON，事件驱动落盘 |
| 会话记录 | `$DSH_HOME` 下 | 由上游 DSH 管理 |
| 应用日志 / 安装标识 / profile 选择 | macOS `~/Library/Application Support/VideoBuddy`，Windows `%APPDATA%\VideoBuddy` | 安装标识在 `identity/installation-id` |

> **一条容易被忽略的约定**：桌面从不采纳外部 `$DSH_HOME`。这样用户自装的 DSH CLI 不会污染 VideoBuddy 的数据目录，两边互不干扰。改数据目录请用 `$VIDEOBUDDY_HOME`。

## 6. 打包与运行时闭包

- 发布包用 Electron Builder + `app.asar`。需要物理 unpack 的依赖（pnpm、node-pty、Windows ACL／native 文件）落在 `app.asar.unpacked`。
- 打包运行时闸会检查 ASAR 入口与物理运行时入口；**profile 兜底不允许把符号链接指向 Node 无法解析的虚拟 ASAR 路径**。
- 根 workspace 用 Yarn `4.18.0`；钉死的上游子模块保持自己的 pnpm workspace，操作上游一律走根的 `upstream:*` 脚本。
- 品牌资产是**构建期派生**的：托盘图标与应用图标同源于 `canvas-studio/assets/brand/icon-mono.svg`，由 `dsh-plugin-desktop/scripts/` 下的脚本生成，不维护第二份拷贝。
- ffmpeg 随包分发，由 `dsh-plugin-desktop/scripts/fetch-ffmpeg.ts` 拉取并校验；对应许可见 [ffmpeg 源码提供](legal/ffmpeg-source-offer.md) 与 `dsh-plugin-desktop/THIRD_PARTY_NOTICES.md`。

## 7. 扩展点

| 位置 | 谁能接 | 说明 |
| --- | --- | --- |
| `dsh-plugin-desktop/profile-service` | 桌面插件 | profile 的只读发现与切换（切换通过重启生效） |
| `dsh-plugin-desktop/pnpm` | 桌面插件 | 内置 pnpm 与插件运行 |
| Cordis 插件加载器 | profile 内第三方插件 | 由上游 Loader 管理；桌面插件在第三方之前注册 |
| 画布 Host 工具面 | `canvas-studio/src/host-tools.ts` | 注册给 Agent 的工具；改这里要同步 `canvas-studio/docs/canvas-studio-tools.md` |
| 画布 HTTP 面 | `canvas-studio/src/routes.ts` | `/canvas-studio/*` 前缀；读接口要求回环请求，写接口额外要求同源 |
| 画布 skills | `canvas-studio/skills/` | Agent 的能力装配；分册与 `SKILL.md` 受渐进披露门禁约束 |

## 8. 明确不做

- **不改上游。** 不改 `deepseek-harness/` 内部，不给 `@deepseek-ai/*` 打 patch，不覆盖上游槽位，不动依赖版本 pin。上游升级走独立批次，**单独一笔提交**。
- **不引入第二个事实源。** 画布能力状态只有一处说了算：`canvas-studio/docs/STATUS.md`。其它文档只引用。
- **不让数据目录被外部污染。** `$DSH_HOME` 由桌面自己设定，`$VIDEOBUDDY_HOME` 才是对外的迁移入口。
- **不把插件市场当卖点。** 市场壳能力在，但默认关闭、对外不介绍。
- **不让文档承诺上游行为。** 本文与其它文档只描述上游的「底座 + 兼容」定位。

## 9. 维护者深入阅读

- [Canvas Studio 架构评审](../canvas-studio/docs/canvas-studio-architecture-review.md) —— 画布层的模块地图与完成度矩阵。
- [Desktop service contract](../dsh-plugin-desktop/docs/plugin-services.md) —— 两个公开 service 的稳定契约与 TypeScript 示例。
- [桌面包参考](../dsh-plugin-desktop/README.md) —— 完整的构建、运行、发布与已知限制。
- [状态总表](../canvas-studio/docs/STATUS.md) —— 画布能力状态的唯一事实来源。
- [故障排查手册](canvas-studio-error-handbook.md) —— 错误码索引与排查路径。
