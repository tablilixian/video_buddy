# VideoBuddy 文档

[English documentation](README.en.md)

这里是 VideoBuddy 的文档索引。根目录的 [`README.md`](../README.md) 是 30 秒的产品入口；本页告诉你每篇文档解决什么问题、该在什么时候读。

想参与贡献？见[参与贡献](../CONTRIBUTING.md)。

## 按你要做的事选

### 我要用这个产品出一支片

| 文档 | 你会得到什么 | 状态 |
| --- | --- | --- |
| [用户指南](user-guide.md) | 从装上到导出成片的完整上手 | 更新中：旧版只覆盖安装、profile、终端与插件命令，主功能（画布、分镜、素材、配音、字幕、成片）尚未成篇 |
| [常见问题](faq.md) | 高频问题的直答 | 更新中：问题清单正在按当前产品重排 |
| [故障排查](troubleshooting.md) | 出问题先看这里：症状 → 原因 → 自查步骤，含已知边界与反馈模板 | ✅ 可用 |
| [为什么做 VideoBuddy](why-video-buddy.md) | 我们解决什么问题、为什么本地优先、为什么用上游做底座、刻意不做什么 | ✅ 可用 |
| [隐私政策](../PRIVACY.zh.md) | 数据存在哪、哪些会离开本机、发给谁 | 更新中：待补法律主体与联系邮箱，并走一次法务复核 |

### 我要搞懂这个产品

| 文档 | 你会得到什么 | 状态 |
| --- | --- | --- |
| [架构说明](architecture.md) | 三层结构（桌面壳 / DSH 底座 / 画布层）怎么拼起来、谁拥有哪块界面、数据流与持久化、打包闭包、扩展点、明确不做 | ✅ 可用 |
| [插件开发](plugin-development.md) | 普通 DSH 插件与 Desktop 插件的写法、生命周期与调试 | 维护中：口径仍按 DSH 底座写，等 DSH 升级批次统一 |
| [插件生态倡议书](plugin-ecosystem.md) | 开放、可组合、可持续的生态愿景与三条原则 | 维护中：同上 |

### 我要改这个产品

| 文档 | 你会得到什么 | 状态 |
| --- | --- | --- |
| [参与贡献](../CONTRIBUTING.md) | 怎么装环境、仓库结构与硬边界、验证链、提交与编号规范、文档双语规则 | ✅ 可用 |
| [桌面包参考](../dsh-plugin-desktop/README.md) | 桌面包的完整构建、运行、发布与已知限制 | 维护中 |
| [Desktop service 参考](../dsh-plugin-desktop/docs/plugin-services.md) | 两个公开 service 的稳定契约与 TypeScript 示例 | ✅ 可用 |
| [Canvas Studio 架构评审](../canvas-studio/docs/canvas-studio-architecture-review.md) | 画布层的模块地图与完成度矩阵 | ✅ 可用 |

## 状态约定

文档里的能力标注统一用三态：

| 标注 | 含义 |
| --- | --- |
| **✅ 可用** | 当前安装包里就有，文档可直接照做 |
| **实验性** | 能用，但行为可能变，不要当成稳定契约依赖 |
| **规划中** | 还没做。**「规划中」不等于已经进了安装包** |

> 这条约定是有来历的：旧文档里「插件市场已内置」和「市场尚无页面」两种说法同时存在，把人带沟里了。现在宁可写「没做」，也不要写得像已经能用。

## 事实来源约定

同一个事实只写一处，其它地方引用：

| 事实 | 唯一来源 |
| --- | --- |
| 画布能力与状态 | [`canvas-studio/docs/STATUS.md`](../canvas-studio/docs/STATUS.md) |
| 上游版本与 commit | [`upstream.json`](../upstream.json) |
| 错误码与抛出位置 | [`canvas-studio/src/errors/catalog.ts`](../canvas-studio/src/errors/catalog.ts)（代码是事实源，手册是索引） |
| 第三方许可清单 | [`dsh-plugin-desktop/THIRD_PARTY_NOTICES.md`](../dsh-plugin-desktop/THIRD_PARTY_NOTICES.md) |

**文档不复制状态表的内容**，只引用。要确认某个能力有没有做，去查上面那份。

## 内部文档说明

下面这些是工程记录，不进用户文档索引，但改动前值得看一眼：

| 位置 | 是什么 | 什么时候看 |
| --- | --- | --- |
| `docs/plans/**` | 方案与决策文档 | 想知道某个设计为什么这么做 |
| `docs/evidence/**` | 验收证据（安装包、升级实测等） | 需要核实某个结论的证据 |
| `docs/archive/**` | 归档的历史材料 | 追溯旧口径 |
| `docs/2026-*.md`、`docs/代码审查-*/**` | 过程分析与代码审查记录 | 排查某次改动的影响面 |
| `docs/canvas-studio-error-handbook.md`、`docs/canvas-studio-error-system.md`、`docs/canvas-studio-task-timeout-spec.md` | 错误系统与超时纪律的工程文档 | 改错误处理或超时时 |
| `canvas-studio/docs/**`（约 80 份） | 画布层的状态表、技术方案、skill 文档、验收记录 | 改画布层之前 |
| `canvas-studio/skills/**` | Agent 的能力装配与分册 | 改提示词或工具契约 |
| `deepseek-harness/**` | **固定版本的上游子模块** | 只读；它自己的文档不属于本项目 |

## README 文件怎么分工

外层仓库有两份正式的产品 README，外加一个旧路径的兼容入口：

- [`README.md`](../README.md) —— 中文产品入口。
- [`README.en.md`](../README.en.md) —— 英文产品入口，与中文 README 保持同一产品范围。
- [`README.zh.md`](../README.zh.md) —— 旧中文路径的兼容页，不维护独立内容。

`README.i18n.yaml` 只记录这两个正式入口的双语 hash。`dsh-plugin-desktop/README.md` 与 `dsh-plugin-desktop/README.zh.md` 是 npm 包随包发布的包级参考，比根 README 更技术化。`dsh-plugin-desktop/docs/` 是稳定 API 合同。`.agents/notes/implemented/` 是日期化的维护者决策记录，追溯取舍用，不替代用户文档。

## 维护规则

1. **改了产品行为，就同步改对应文档。** 文档不是发布后的补丁。
2. **双语成对**：改了 `.md` 就同批改 `.en.md`，并在同一批里更新该双语对的 `.i18n.yaml` git blob hash。门禁是 `corepack yarn check:bilingual-docs`。
3. **不写没验证的事。** 每条能力声明要么有代码／文档出处，要么标注「实验性」或「规划中」。
4. **商标与许可不删。** 商标声明、第三方许可清单、`LICENSE` 全部保留。
5. **描述上游时只说「底座 + 兼容」**，不承诺上游内部行为，避免上游升级后文档失真。
