# 参与贡献

感谢你愿意参与 VideoBuddy。

VideoBuddy 是一个**本地优先的 AI 视频生产工作台**：项目、素材和成片都留在这台机器上，一张画布把剧本、分镜、素材、声音、字幕和最终成片全部摊开——改哪一步都在同一个地方看得见、改得动、能重跑。

无论你是普通用户、插件作者还是开发者，都有适合你的贡献方式。

> **命名口径**：本仓库的应用名、数据目录与包名统一为 `VideoBuddy`（应用标识 `com.videobuddy.desktop`，数据目录 `~/.videobuddy`），对外展示用的品牌名另行确定。请在文档、界面文案与提交信息里沿用 `VideoBuddy`，不要混用其它名称。

## 普通用户：使用、反馈与传播

- 遇到问题或异常，在[仓库 Issues](https://github.com/tablilixian/video_buddy/issues)提 issue，写清操作系统（macOS / Windows）、应用版本和复现步骤。
- 有功能想法或改进建议，同样提 issue 讨论。
- 写使用教程、体验文章，或者帮我们校对和翻译文档。
- 提 issue 前先扫一眼[常见问题](docs/faq.md)和[故障排查指南](docs/troubleshooting.md)，能省掉一份重复报告。

完整的上手流程见[用户指南](docs/user-guide.md)。

## 插件作者：扩展生态

VideoBuddy 的底座是上游 DeepSeek Harness（下文简称 DSH），插件模型沿用 DSH 的插件体系。写插件前请先读：

- [插件开发](docs/plugin-development.md)：普通 DSH 插件与 Desktop 插件的写法、生命周期、兼容模式与调试方式。
- [DSH 插件生态倡议书](docs/plugin-ecosystem.md)：开放、可组合、可持续的生态愿景，以及组合优先、声明清晰、兼容优先三条原则。
- [DSH Community Fabric Draft](dsh-community-fabric/README.zh.md)：Manifest、Capability、Host Descriptor 与事件契约的公开讨论。
- [Community Market 设计](dsh-community-market/docs/market-shell.zh.md)：市场如何发现插件，以及为什么「被收录」不等于「通过安全审核」。

> `dsh-community-fabric` 与 `dsh-community-market` 目前**只有文档、尚不可加载**。这两份是设计草案，不是已发布的能力。

遵循倡议书的插件更容易与其他插件共存。

## 开发者：贡献代码

### 开发环境

| 要求 | 版本 |
| --- | --- |
| Node.js | `^22.19.0` 或 `>=24.0.0` |
| 包管理器 | Yarn `4.18.0`（通过 Corepack 调用，仓库根 `packageManager` 已钉死） |
| 依赖布局 | `nodeLinker: node-modules` |

```sh
git submodule update --init --recursive   # 拉取固定版本的上游子模块
corepack yarn install --immutable         # 按锁文件安装
```

常用命令：

```sh
corepack yarn dev       # 启动桌面开发环境（需要图形界面）
corepack yarn build     # 构建四个 workspace
corepack yarn typecheck
corepack yarn test
corepack yarn check     # 完整 headless 门禁
```

上游子模块保持自己的 pnpm workspace，操作它一律走根脚本：

```sh
corepack yarn upstream:version
corepack yarn upstream:install
corepack yarn upstream:build
```

### 仓库结构

| 路径 | 职责 |
| --- | --- |
| `canvas-studio/` | 画布层：项目与画布状态、生成／合成／渲染工具、客户端界面、skills |
| `dsh-plugin-desktop/` | 桌面壳：Electron 启动、窗口与托盘、profile、终端、更新、打包与发布 |
| `dsh-community-fabric/` | 社区互操作规范草案（仅文档，尚不可加载） |
| `dsh-community-market/` | 插件市场壳设计（仅文档，尚不可加载） |
| `deepseek-harness/` | **固定版本的上游子模块**，版本与 commit 记录在 `upstream.json` |
| `patches/`、`.yarn/patches/` | 依赖补丁 |
| `scripts/` | 仓库级门禁与工具脚本 |
| `docs/` | 产品与工程文档 |

三个自有包共用外层 Yarn workspace；上游子模块不在其中。

### 不要改的东西

这些是硬边界，动了会破坏升级路径或合规声明：

- **`deepseek-harness/` 内部的任何文件。** 上游升级走**独立的 pin 提交**，不夹带在功能改动里。
- **`DSH_HOME` 机制与 `~/.videobuddy` 的数据目录隔离约定。**
- **`@deepseek-ai/*` 包的版本**，由 `upstream.json` 统一钉死。
- **模型名与 provider id。**
- **商标声明、第三方许可清单（`THIRD_PARTY_NOTICES.md`）与 `LICENSE`。**

### 验证链

全量门禁（含四个 workspace）：

```sh
corepack yarn check
```

它展开是：

| 阶段 | 内容 |
| --- | --- |
| `check:layout` | 双语文档一致性、架构依赖方向、音频引用与清单、上游 origin、`verify-layout` |
| `dsh-community-fabric check` | 草案包自身门禁 |
| `dsh-community-market check` | 市场壳自身门禁 |
| `dsh-plugin-desktop check` | 构建、类型检查、单测、运行时闭包、CLI／Loader／Profile 启动、许可、可靠性 |
| `canvas-studio check` | 三段 IIFE、类型检查、生成物一致性与编译产物、Loader 校验、冒烟 |

画布局部迭代用这一条（**顺序不能变**）：

```sh
cd canvas-studio
corepack yarn typecheck && corepack yarn build && corepack yarn verify:loader && corepack yarn test:smoke
```

- `test:smoke` 跑的是 `lib/` 里的**编译产物**，所以 `typecheck` 和 `build` 必须先过。
- `test:smoke` 是门禁包装：失败集合必须是 `tests/baseline-red.json` 的子集才算通过。基线当前已清零，**任何红都是真回归**。要跑原始 `node --test` 用 `test:smoke:raw`。

构建、类型检查、单测和冒烟都必须保持 **headless-safe**：不弹窗口、不依赖图形界面、不联网。

### 提交与 PR

- 信息格式：`type(scope): 中文摘要`，空一行后用 `-` 列要点。仓库现有惯例直接看 `git log`。
- 常用 scope：`canvas-studio` / `desktop` / `scripts` / `docs`。
- **桌面行为改动与文档改动分两笔**；上游 pin 更新单独一笔。
- `git add` 用精确路径，不要 `git add <目录>`。
- 提交前本地跑完 `corepack yarn check` 并保证全绿。**推送由负责人执行**。
- PR 描述写清三件事：改了什么、为什么、怎么验证的。

### 编号与状态账本

- **CV 号** = 画布状态表里的最大号 + 1。**写号前先 grep 整个 `docs/`**（历史上撞过三次号）。
- **状态唯一事实来源**是 `canvas-studio/docs/STATUS.md`。别的文档只引用它，不复制它。
- 改到画布行为，收尾四步：更新 `STATUS.md` 的状态列与 §8 变更记录 → 在 `canvas-studio/docs/canvas-ux-backlog.md` 写清实现方式 → 涉及 REQ／BUG 时同步 `canvas-studio/docs/tracking.md` → 提交信息带上条目号（如 `feat(canvas-studio): …（CV-528）`）。

### 文档规则

- **中英成对**：改了 `.md` 就要同批改对应的 `.en.md`。
- 同批更新该双语对的 `.i18n.yaml`，写入两份文件的 git blob hash：

  ```sh
  git hash-object --path=docs/architecture.md -- docs/architecture.md
  ```

  漏了这步 `corepack yarn check:bilingual-docs` 会红。
- 改了产品行为，就同步改对应的用户文档。

## 许可与贡献者声明

本项目以 [GNU General Public License v3.0 或更高版本](LICENSE) 发布。提交 PR 即表示你同意以同一许可证授权你的贡献。

我们采用 [Developer Certificate of Origin 1.1](https://developercertificate.org/)（DCO），不使用 CLA：

- 每个提交必须带 `Signed-off-by` 行，`git commit -s` 会自动生成。
- 该声明表示你有权提交这段代码，并同意它按本项目的许可证分发。
- 版权仍归你所有，不需要签署任何额外文件。

`Signed-off-by` 里的姓名与邮箱需要真实、可联系。

## 加入技术团队

如果你希望加入我们的技术团队，欢迎通过 [t4wefan@qq.com](mailto:t4wefan@qq.com) 联系我们。

## 行为准则

请保持友善与尊重，就事论事。我们希望这是一个欢迎新人的社区。完整的[参与者公约](CODE_OF_CONDUCT.md)适用于所有项目空间。
