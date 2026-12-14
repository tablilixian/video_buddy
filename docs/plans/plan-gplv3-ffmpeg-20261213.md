# 路线 ① 落地计划：GPLv3 + 去 nonfree 的随包 ffmpeg

> 决策：产品许可证切换为 `GPL-3.0-or-later`，随包 ffmpeg 重编时只去掉 `--enable-nonfree`，
> 保留 `libx264` 等全部组件。**目标：业务代码零改动、测试断言零改动、画质与性能零变化。**

## 0. 边界

**在范围内**

- 重新产出 4 个平台的 ffmpeg 二进制（去掉 `--enable-nonfree`），并在代码里重新钉 pin。
- 把「宿主不可再分发」变成「GPLv3 可再分发」，并补齐 GPL 对应源码的提供方式。
- 产品许可证 MIT → GPL-3.0-or-later（根 LICENSE、各 workspace、README、贡献协议）。

**不在范围内**

- `libx264` 的 4 个调用点（`web-native/encode.ts:92`、`subtitle-burn.ts:234`、`compare-video.ts:86`、`compose.ts:300`）与 20 个测试文件：**一行都不动**。
- `encoder-probe.ts` 接线、LGPL 构建、BYO（用户自装）、Remotion 替换。
- `deepseek-harness/` 子模块。上游是 MIT，与 GPLv3 组合合法，不碰。

**红线**

- 不改业务逻辑、不改 UI、不改测试期望值。
- 二进制只换「同一份源码、同一组 flags、少一个 `--enable-nonfree`」。

---

## 1. 已核对的事实基线

### 1.1 当前随包二进制

`ffmpeg -version`（darwin-arm64，`build/ffmpeg/darwin-arm64/ffmpeg`）：

```text
ffmpeg version 6.0 Copyright (c) 2000-2023 the FFmpeg developers
configuration: --enable-gpl ... --enable-version3 ... --enable-nonfree ...
```

- `--enable-gpl` + `--enable-libx264` + `--enable-version3` → 整包是 **GPLv3**。
- `--enable-nonfree` → 按随包 `darwin-arm64.LICENSE:124-125` 原文，产物 **unredistributable**。这是唯一硬阻断。
- **关键核对**：`-encoders` 里没有任何 nonfree 组件（无 `libfdk_aac`，无 `nvenc`/`qsv`/`amf`/`mf`/`decklink`/`openssl`/`smbclient`）。所以 `--enable-nonfree` 在这个构建里是**空挂的**，去掉它不损失任何能力。

### 1.2 生产实际依赖的 ffmpeg 能力（重编验收基线）

| 类别 | 必需项 |
| --- | --- |
| 视频编码 | `libx264` |
| 音频编码 | `aac`（原生）、`libmp3lame` |
| 字幕/字体 | `ass` 滤镜 + `libass` + `freetype` + `fontconfig` |
| 滤镜 | `scale` `pad` `fps` `eq` `trim` `fade` `format` `concat` `loop` `hue` `overlay` `crop` `colorkey` `amix` `adelay` `afade` `atempo` `atrim` `aresample` `aformat` `anullsrc` `loudnorm` `ebur128` `silencedetect` `astats` `reverse` `hstack` |
| 封装/解码 | mp4 muxer、`-c copy`、常规解码 |

### 1.3 pin 位点（全部要重算）

`dsh-plugin-desktop/scripts/ffmpeg-bundle.ts`

- `:35` `FFMPEG_STATIC_VERSION = '5.3.0'`
- `:38` `FFMPEG_STATIC_TAG = 'b6.1.1'`
- `:41-42` `FFMPEG_DEFAULT_BASE_URL = https://registry.npmmirror.com/-/binary/ffmpeg-static/b6.1.1`
- `:83-126` 4 个 target，每个 5 个字段：

| target | binary | architecture | 需要重算 |
| --- | --- | --- | --- |
| `darwin-arm64` | `ffmpeg` | `mach-o:arm64` | archiveSha256 / licenseSha256 / binaryBytes / binarySha256 |
| `darwin-x64` | `ffmpeg` | `mach-o:x64` | 同上 |
| `win32-x64` | `ffmpeg.exe` | `pe:x64` | 同上 |
| `linux-x64` | `ffmpeg` | `elf:x64` | 同上 |

- `:313` 下载地址 = `${baseUrl}/${target.archive}`，产物命名必须保持 `ffmpeg-<key>.gz` + `<key>.LICENSE`。
- `verifyBundledFfmpeg`（`:409` 起）会校验字节数、SHA-256、架构、license 文本，并对宿主那份跑一次 `-version`。**pin 错一个字节就打不出包。**

### 1.4 许可面

601 个生产包，除 Remotion 外全部 GPLv3 兼容（MIT 500 / Apache-2.0 55 / BSD+ISC 等 31 / MPL-2.0 7 / LGPL 2 / GPL 2）。
仓库里**没有 EULA、没有用户协议、没有反逆向条款**（已 grep 确认），所以 GPLv3 不需要删除任何限制性条款。

> ⚠️ Remotion（`remotion` / `@remotion/media` / `@remotion/web-renderer` 4.0.535，运行时依赖，37 个源文件在用）是**非 OSI 的双轨商业许可**，与 GPLv3 是否可共存需要书面确认。这条不阻塞施工，但**阻塞发布**，见 §5 的 B1。

---

## 2. 改动范围（文件级）

### A. 二进制再钉（核心）

| # | 文件 | 动作 |
| --- | --- | --- |
| A1 | `dsh-plugin-desktop/scripts/ffmpeg-bundle.ts:34-42` | 常量改名 `FFMPEG_STATIC_*` → `FFMPEG_BUNDLE_*`；版本/发布 tag 指向自建产物；base URL 改为自有 release（保留 `FFMPEG_BINARIES_URL` 覆盖能力） |
| A2 | 同文件 `:83-126` | 4 个 target 的 4 组 pin 全部重算 |
| A3 | 同文件 `:76-80` 注释 | 从「取自 ffmpeg-static 镜像」改为「自建，构建脚本见 docs/legal」 |
| A4 | 同文件 `verifyBundledFfmpeg`（`:409`）| **新增守卫**：`-version` 输出含 `--enable-nonfree` 时直接失败（防止 pin 回退到旧的不可分发构建） |

### B. 通知与来源提供

| # | 文件 | 动作 |
| --- | --- | --- |
| B1 | `dsh-plugin-desktop/scripts/verify-licenses.mjs:19` | import 常量改名 |
| B2 | 同文件 `:89` | 表格里版本号改为常量插值，说明改为「自建 GPLv3 构建」 |
| B3 | 同文件 `:96` | 源码 offer 链接由 `eugeneware/ffmpeg-static` 改为**我们自己的**构建脚本 + 源码 tag |
| B4 | `dsh-plugin-desktop/THIRD_PARTY_NOTICES.md` | 由 `yarn workspace dsh-plugin-desktop verify:notices` 重新生成，逐行 review diff |
| B5 | 新增 `docs/legal/ffmpeg-source-offer.md` | 记录：ffmpeg 源码 tag、完整 configure flags、构建脚本路径、产物下载地址、GPLv3 全文位置 |
| B6 | `README.md` / `README.en.md` | 新增「第三方组件与源码获取」小节，指向 B5 |

### C. 许可证切换

| # | 文件 | 动作 |
| --- | --- | --- |
| C1 | `LICENSE` | 全文替换为 GPLv3，`Copyright (c) 2026 Anywhere Labs` |
| C2 | `package.json:6` | `"license": "GPL-3.0-or-later"` |
| C3 | `canvas-studio/package.json`、`dsh-plugin-desktop/package.json`、`dsh-community-market/package.json`、`dsh-community-fabric/package.json` | 同上 |
| C4 | `README.md:19`、`:227` | 徽章 `license-GPLv3--blue`；正文改为 GPL-3.0-or-later |
| C5 | `README.en.md:19`、`:227` | 同上 |
| C6 | `CONTRIBUTING.md` / `CONTRIBUTING.en.md` | 新增「贡献许可」段：**DCO + `Signed-off-by`**（推荐）或 CLA，二选一；并同步 PR 模板 |
| C7 | `dsh-plugin-desktop/scripts/license-policy.ts:36-37` | 更新注释：GPL 来源已从 ffmpeg-static 改为自建构建 |

### D. 明确不改

- 4 个 `libx264` 调用点、20 个测试文件、`encoder-probe.ts`。
- `canvas-studio/package.json:90` 的 `ffmpeg-static` 依赖：**保留**。`src/ffmpeg-run.ts` 仍把它当「包内二进制存在时」的兜底路径；删除会牵动解析逻辑与 `ffmpeg-bundled.test.mjs`，与合规无关，另案处理。
- `docs/plans/*`、`docs/代码审查-*` 里所有历史 MIT 表述：历史快照，不改。

---

## 3. 执行步骤

### Step 0 · 冻结决策（0.5 天）

- [ ] 确认最终许可证文本：`GPL-3.0-or-later`（与 `--enable-version3` 对齐）。
- [ ] 确认贡献协议：DCO（推荐）还是 CLA。
- [ ] 确认 Remotion 处置方向（§5 B1），至少确定「谁去问、什么时候要答复」。
- [ ] 确认 ffmpeg 版本 pin：建议继续 **6.0**（当前版本），避免任何行为差异；升级到 6.1/7.x 需单独评估滤镜行为。

### Step 1 · 产出新二进制（0.5–1 天）

构建矩阵（Go/CI 无关，四个原生 runner 最省事）：

| target | runner |
| --- | --- |
| `darwin-arm64` | `macos-14`（arm64） |
| `darwin-x64` | `macos-13`（x64，或 macos-14 上 `-arch x86_64`） |
| `win32-x64` | `windows-latest` + MSYS2/MinGW 静态依赖 |
| `linux-x64` | `ubuntu-latest` + 静态 pkg-config 依赖 |

configure flags = **当前 buildconf 原样，删掉 `--enable-nonfree` 这一项**：

```text
--enable-gpl --enable-version3
--enable-libx264 --enable-libx265 --enable-libmp3lame --enable-libopus
--enable-libass --enable-libfreetype --enable-fontconfig
--enable-libvpx --enable-libwebp --enable-libaom --enable-libsvtav1 --enable-libkvazaar
--enable-libopenjpeg --enable-libtheora --enable-libvorbis --enable-libsnappy
--enable-libvidstab --enable-libzimg --enable-libvmaf --enable-libbluray
--enable-postproc --enable-runtime-cudetect
```

> 若某些可选库（libbluray / libvmaf / libkvazaar）在新环境里编不动，可以先裁剪，但必须用 §3 Step 1 的 diff 命令确认生产用到的编码器/滤镜一个没少。

**实际实现（`build-unix.sh` / `build-windows.sh`）裁剪到 §1.2 的必需项**：`libx264` +
`libmp3lame` + `libass` / `libfreetype` / `fontconfig`。生产代码里 `codestream` 只出现
`-c:v copy`（17 处）、`-c:v libx264`（1 处）、`-c:a aac`（1 处），`libx265` / `libvpx` /
`libopus` 等只存在于文档与归档计划中（`rg` 已确认），所以不启用它们不改变任何现有行为。
真要加回时按上面的 flag 列表逐个补静态依赖即可。

`libass` 另外显式启用 `libunibreak`（8.0.1）。缺它时 libass 只在空格处折行
（`ar.c` 里 `ALLOWBREAK(glyph) = (glyph == ' ')`），中文长句会溢出画面而不是换行；
Windows 那份本来就从 MSYS2 的 `mingw-w64-libass` 带上了它，不补反而会让平台间不一致。

`libass` 0.17.1 还把 **harfbuzz 变成必需依赖**（`configure.ac` 里的
`PKG_CHECK_MODULES([HARFBUZZ], ...)` 没有 if-not-found 分支，`ass_shaper.c` 又要
`hb-ft.h`），所以 macOS/Linux 必须自建 harfbuzz 15.2.0（meson，只开 `freetype` 后端，
glib/cairo/icu/zlib/coretext/graphite2 全关）。Windows 那份同样由 MSYS2 提供。

产物要求：

```text
ffmpeg-darwin-arm64.gz   + darwin-arm64.LICENSE
ffmpeg-darwin-x64.gz     + darwin-x64.LICENSE
ffmpeg-win32-x64.gz      + win32-x64.LICENSE
ffmpeg-linux-x64.gz      + linux-x64.LICENSE
```

命名必须与 `target.archive` / `target.license` 完全一致（`ffmpeg-bundle.ts:313` 直接拼接）。

**二进制自检（每个 target 都做）**：

```bash
# 1) 不再有 nonfree
./ffmpeg -hide_banner -version | grep -c -- '--enable-nonfree'      # 期望 0
# 2) 必需编码器仍在
./ffmpeg -hide_banner -encoders | grep -E ' (libx264|aac|libmp3lame) '
# 3) 必需滤镜仍在（与旧二进制 diff）
./ffmpeg -hide_banner -filters | awk '{print $2}' | sort > /tmp/new.txt
# 旧二进制同样导出一份，diff 应为「新增」或「一致」，不能丢 ass/loudnorm/ebur128 等
# 4) 架构正确
file ./ffmpeg
```

### Step 2 · 重新钉 pin（0.5 天）

```bash
# archive 校验
shasum -a 256 ffmpeg-darwin-arm64.gz | awk '{print $1}'          # → archiveSha256
# 解压后二进制
gunzip -c ffmpeg-darwin-arm64.gz > /tmp/ffmpeg-arm64 && chmod +x /tmp/ffmpeg-arm64
shasum -a 256 /tmp/ffmpeg-arm64 | awk '{print $1}'               # → binarySha256
stat -f%z /tmp/ffmpeg-arm64                                     # → binaryBytes（macOS）
# license
shasum -a 256 darwin-arm64.LICENSE | awk '{print $1}'            # → licenseSha256
```

- 更新 `ffmpeg-bundle.ts:83-126` 四个 target 的全部字段。
- 更新 `FFMPEG_BUNDLE_VERSION` / `FFMPEG_BUNDLE_TAG` / `FFMPEG_DEFAULT_BASE_URL`。
- 本地跑 `yarn workspace dsh-plugin-desktop ffmpeg:fetch` 确认能从新地址拉到并通过校验。

### Step 3 · 通知与来源（0.5 天）

- [ ] 改 `verify-licenses.mjs:89,96` 的模板（版本走常量、源码 offer 指向自建 release）。
- [ ] `yarn workspace dsh-plugin-desktop verify:notices`，review `THIRD_PARTY_NOTICES.md` diff：应只有 ffmpeg 那 2 行变化。
- [ ] 写 `docs/legal/ffmpeg-source-offer.md`（tag / flags / 脚本 / 产物地址 / GPLv3 文本位置）。
- [ ] README 中英双份补「第三方组件与源码获取」小节。

### Step 4 · 许可证切换（0.5 天）

- [ ] `LICENSE` → GPLv3 全文。
- [ ] 5 个 `package.json` 的 `license` 字段。
- [ ] `README.md` / `README.en.md` 徽章与正文。
- [ ] `CONTRIBUTING.md` / `CONTRIBUTING.en.md` 加贡献许可段（DCO）。
- [ ] `license-policy.ts:36-37` 注释更新。

### Step 5 · 门禁验证（0.5 天）

```bash
export PATH="/usr/local/bin:$PATH"

corepack yarn workspace dsh-plugin-desktop typecheck          # 0
corepack yarn workspace dsh-plugin-desktop test               # 100 files / 998 passed / 4 skipped 不变
corepack yarn workspace dsh-plugin-desktop build              # 0
corepack yarn workspace dsh-plugin-desktop verify:licenses    # 601 packages
corepack yarn workspace dsh-plugin-desktop verify:notices
corepack yarn workspace dsh-plugin-desktop verify:closure
corepack yarn workspace dsh-plugin-desktop verify:loader
corepack yarn workspace dsh-plugin-desktop verify:profile

# 打包路径（会真正校验 pin 与架构）
corepack yarn workspace dsh-plugin-desktop check:mac-package
corepack yarn workspace dsh-plugin-desktop check:win-package

# canvas 冒烟（画质/编码链路零回归的直接证据）
FFMPEG_PATH="$(pwd)/dsh-plugin-desktop/build/ffmpeg/darwin-arm64/ffmpeg" \
  corepack yarn workspace canvas-studio test:smoke
# 期望：失败 0 条
```

发布前再补一次「旧二进制 vs 新二进制同素材对拍」：同一段素材跑 `test:smoke` 两遍，比较码率、时长、SSIM/PSNR 输出，确认无差异。

---

## 4. 风险与回滚

| 风险 | 影响 | 处置 |
| --- | --- | --- |
| 自建构建丢了某个滤镜 | 生产链路在运行时才炸 | Step 1 的 `-filters` / `-encoders` diff 是硬门禁 |
| `macos-13`（x64）runner 退役 | darwin-x64 无法原生构建 | 用 `macos-14` + `-arch x86_64`，并保留 `mac-x64arch.spec.ts` 校验 |
| 字节数/校验和写错 | 打不出包（fail loud，不会静默发错文件） | 用 Step 2 的脚本逐字段核对；`verifyBundledFfmpeg` 就是为此存在 |
| 二进制体积变化 | 安装包变大/变小 | 记录新旧 `binaryBytes` 差异，作为发布说明的一行 |
| 忘记同步 notices | 门禁红 | `verify:notices` 进 `check` 链即可 |

**回滚**：所有改动集中在 `ffmpeg-bundle.ts` 一组常量 + 一个 notices 文件 + 许可证文件。回滚 = `git revert` 这一次提交，旧二进制仍在历史 release 里，pin 可直接指回。

---

## 5. 发布前必须清掉的阻塞项

| 编号 | 事项 | 谁来做 | 结论 |
| --- | --- | --- | --- |
| B1 | Remotion 双轨许可与 GPLv3 是否共存 | 法务 / Remotion 官方 | ① 拿到书面许可或例外；② 主张渲染进程聚合；③ 替换 Remotion。**未解决不得发版** |
| B2 | H.264 专利策略 | 法务 | 开源不消灭专利风险，需明确谁承担 |
| B3 | GPLv3 源码提供方式 | 工程 | 发布页 + 安装包「关于」页都要有指向对应源码 tag 的链接 |
| B4 | 贡献协议 | 工程 | 在合并第一个外部 PR 前落地 DCO/CLA，否则后续换证几乎不可能 |

---

## 7. 实施状态（2026-12-13）

| 项 | 状态 |
| --- | --- |
| 构建方式 | ✅ 已定：GitHub Actions（`.github/workflows/ffmpeg-build.yml`，四平台矩阵） |
| 贡献协议 | ✅ 已定：DCO 1.1（`CONTRIBUTING.md` / `CONTRIBUTING.en.md` 已写） |
| 构建脚本 | ✅ `scripts/ffmpeg/build-unix.sh`（macOS/Linux）、`build-windows.sh`（MSYS2） |
| 产物验收 | ✅ `scripts/ffmpeg/verify-artifact.mjs`：nonfree / 编码器 / 封装器 / 滤镜 / 架构 / pins |
| 源码钉 | ✅ `scripts/ffmpeg/sources.env`（首次运行 `allow_unpinned` 回填 SHA-256） |
| nonfree 守卫 | ✅ `FFMPEG_FORBIDDEN_BUILD_FLAG` + 单元测试；已用真实的旧二进制验证会拦下 |
| 许可证切换 | ✅ `LICENSE` 换 GPLv3，5 个 manifest + 两份 README 已改 |
| 来源说明 | ✅ `docs/legal/ffmpeg-source-offer.md` |
| **待办** | ⏳ A1–A3：跑通首次 CI、回填 `sources.env`、用 `pins-*.json` 覆盖 `FFMPEG_TARGETS` |

### 怎么触发

`.github/workflows/ffmpeg-build.yml` 必须**同时存在于 `main`（默认分支）与 `dev`**：

- `main` 上那份只负责让 Actions 页面出现 `ffmpeg` 这个 workflow 和 Run workflow 按钮；
- 点按钮时在分支下拉框选 `dev`，**实际执行的是 `dev` 上那份文件**。

这与仓库里 `ci.yml` 的既有用法一致（历史上 40 次 run 全是 `CI` + `dev` + `workflow_dispatch`）。
两份文件必须保持一致；改输入项时要一起提交。

首次运行属于**引导运行**：`sources.env` 的 SHA-256 为空时构建会拒绝执行，除非勾选 `allow_unpinned`。
建议先用 `only=linux-x64` 跑一个廉价平台验证脚本，再把日志里的 `UNPINNED <name> <sha256>` 回填，
然后不带该开关跑全部四个平台。

### 换上新二进制之前的已知状态

`FFMPEG_TARGETS` 仍指向 npmmirror 的 `b6.1.1`。四个目标里**只有 `darwin-arm64` 带
`--enable-nonfree`**（那是一份 Homebrew 风格的构建，`--prefix=/Volumes/tempdisk/sw`）；
另外三个没有该 flag，但来源并不统一：

| 目标 | 版本 | nonfree | 说明 |
| --- | --- | --- | --- |
| darwin-arm64 | 6.0 | ❌ 有 | 不可分发，CI 红的唯一原因 |
| darwin-x64 | 6.1.1-tessus | ✅ 无 | 来自 evermeet.cx，与 arm64 **版本不同** |
| linux-x64 | 6.x | ✅ 无 | |
| win32-x64 | 6.x | ✅ 无 | CI 的 `dist:win` 已通过守卫，可独立佐证 |

两个 macOS 切片跑着不同版本的 ffmpeg，本身就是隐患（滤镜行为、默认参数都可能不同），
所以四个目标要一次性自建成同一版本，而不是只补 arm64 那一个。

在此之前：

- 本地 `yarn dev` / `yarn build` / `yarn check` / `yarn test` **完全不受影响**（都不经过 ffmpeg fetch）；
- `ci.yml` 的 `desktop-macos`（`dist:mac-smoke`）会在 nonfree 守卫上**故意变红**，
  因为它在 arm64 runner 上要打包的正是那份不可分发的二进制；
- `desktop-windows` 不受影响（win32 二进制本来就没有 nonfree flag）；
- `yarn dist:*` / `package:dir` / `ffmpeg:fetch` 在 macOS 上同样会被拦下。

换完 pin 与 base URL 后自动恢复绿色，守卫本身不需要改。

## 8. 验收标准（DoD）

1. `./ffmpeg -version` 在 4 个平台产物里都**不含** `--enable-nonfree`。
2. `-encoders` 含 `libx264` `aac` `libmp3lame`；`-filters` 与旧二进制比只多不少。
3. `verifyBundledFfmpeg` 通过，`check:mac-package` / `check:win-package` 通过。
4. `canvas-studio test:smoke` 失败 0 条，且与改造前的 SSIM/时长/码率在容差内。
5. `THIRD_PARTY_NOTICES.md` 的 ffmpeg 行指向自建 release，源码 offer 可点开。
6. 根 `LICENSE` 与 5 个 `package.json` 的 `license` 均为 `GPL-3.0-or-later`。
7. `docs/legal/ffmpeg-source-offer.md` 能让第三方独立复现出同一份二进制。
8. 业务代码 diff 为空（`git diff --stat -- canvas-studio/src` 只应包含 `SettingsModal.tsx` 这类既有改动，不新增）。
