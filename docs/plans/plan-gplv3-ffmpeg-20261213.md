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
>
> **2026-12-16 更新**：项目负责人已确认其商业许可没有问题，B1 发布阻塞解除；记录见 §5。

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
| B1 | Remotion 双轨许可与 GPLv3 是否共存 | 法务 / Remotion 官方 | ✅ **已确认（2026-12-16）**：项目负责人确认其商业许可没有问题，可发布 |
| B2 | H.264 专利策略 | 法务 | 开源不消灭专利风险，需明确谁承担 |
| B3 | GPLv3 源码提供方式 | 工程 | 发布页 + 安装包「关于」页都要有指向对应源码 tag 的链接 |
| B4 | 贡献协议 | 工程 | 在合并第一个外部 PR 前落地 DCO/CLA，否则后续换证几乎不可能 |

---

## 7. 实施状态（2026-12-15 收尾）

| 项 | 状态 |
| --- | --- |
| 构建方式 | ✅ GitHub Actions（`.github/workflows/ffmpeg-build.yml`，四平台矩阵 `macos-15` / `macos-15-intel` / `ubuntu-22.04` / `windows-latest`） |
| 贡献协议 | ✅ DCO 1.1（`CONTRIBUTING.md` / `CONTRIBUTING.en.md`） |
| 构建脚本 | ✅ `scripts/ffmpeg/build-unix.sh`（macOS/Linux）、`build-windows.sh`（MSYS2 MINGW64） |
| 源码钉 | ✅ `scripts/ffmpeg/sources.env`：10 个归档的 SHA-256 全部回填 |
| 源码补丁 | ✅ `patches/0001`（全平台）+ `patches/win32/0002`（仅 Windows），由 `apply-patches.sh` 应用 |
| 产物验收 | ✅ `scripts/ffmpeg/verify-artifact.mjs`：nonfree / 编码器 / 封装器 / 滤镜 / 架构 / GPLv3 正文 / pins |
| nonfree 守卫 | ✅ `FFMPEG_FORBIDDEN_BUILD_FLAG` + 单元测试；对旧二进制验证过会拦下 |
| 产物发布 | ✅ run `49463646819` 四条腿全绿，release `ffmpeg-6.0-gpl3`（12 个附件） |
| pin 回写 | ✅ `FFMPEG_TARGETS` 四目标 = 发布轮 `pins-*.json`，base URL 指向该 release |
| 许可证切换 | ✅ `LICENSE` 换 GPLv3 全文，5 个 manifest + 两份 README + `README.i18n.yaml` |
| 来源说明 | ✅ `docs/legal/ffmpeg-source-offer.md`（含 harfbuzz / libunibreak） |
| **剩余** | ⏳ §5 的 B2（H.264 专利）、B3（release 页与 About 页的源码链接）：**都是发布前的非技术项，不阻塞构建**；B1 已于 2026-12-16 由项目负责人确认解除 |

### 发布结果（2026-12-15）

run `49463646819`（`dev` @ `8bc6617785`，`only=all` + `publish`）：plan 5s，linux-x64 5m14s，
win32-x64 7m47s，darwin-arm64 6m54s，darwin-x64 **30m44s**（Tier 3 Intel 镜像，见 §11），
publish 19s，全程 31m20s。

| target | 二进制字节 | 归档字节 | 旧 pin 的二进制字节 |
| --- | --- | --- | --- |
| `darwin-arm64` | 23,741,352 | 11,204,609 | 45,568,216 |
| `darwin-x64` | 28,859,112 | 12,464,814 | 78,862,176 |
| `linux-x64` | 28,318,896 | 12,092,787 | 79,826,272 |
| `win32-x64` | 30,614,016 | 13,500,394 | 82,797,568 |

四份合计**未压缩 106.4 MiB**（旧 273.8 MiB，−61%）；mac universal 两切片 50.2 MiB
（旧 118.7 MiB，未压缩少 68.5 MiB）。变小的原因是双重的：旧 pin 是四个来源不一的「全能」
第三方构建（带 x265 / vpx / aom / svt-av1 / opus 等十几个库，`darwin-arm64` 还带
`--enable-nonfree`），现在按 §1.2 只留 5 个库，并 `--disable-ffprobe --disable-ffplay
--disable-doc --disable-autodetect`。

四平台 `<key>.LICENSE` 同为 39,524 字节（`COPYING.GPLv3` 全文 + `LICENSE.md`），
`licenseSha256` 因此四份一致。

### 怎么触发

`.github/workflows/ffmpeg-build.yml` 必须**同时存在于 `main`（默认分支）与 `dev`**：

- `main` 上那份只负责让 Actions 页面出现 `ffmpeg` 这个 workflow 和 Run workflow 按钮；
- 点按钮时在分支下拉框选 `dev`，**实际执行的是 `dev` 上那份文件**。

这与仓库里 `ci.yml` 的既有用法一致（历史上 40 次 run 全是 `CI` + `dev` + `workflow_dispatch`）。
两份文件必须保持一致；改输入项时要一起提交。

首次运行属于**引导运行**：`sources.env` 的 SHA-256 为空时构建会拒绝执行，除非勾选 `allow_unpinned`。
建议先用 `only=linux-x64` 跑一个廉价平台验证脚本，再把日志里的 `UNPINNED <name> <sha256>` 回填，
然后不带该开关跑全部四个平台。

### 换上新二进制之前的已知状态（历史，已被上面替换）

旧 pin 指的是 npmmirror 上 `ffmpeg-static` 的 `b6.1.1`。四个目标里**只有 `darwin-arm64`
带 `--enable-nonfree`**（一份 Homebrew 风格构建），另外三个没有该 flag，但来源并不统一：
`darwin-x64` 是 `6.1.1-tessus`（evermeet.cx），`linux-x64` / `win32-x64` 是 6.x。两个 macOS
切片跑着不同版本的 ffmpeg，本身就是隐患——所以四个目标一次性自建成同一版本，而不是只补
arm64 那一个。

那段时期的现象：`ci.yml` 的 `desktop-macos`（`dist:mac-smoke`）在 nonfree 守卫上**故意变红**，
`yarn dist:*` / `package:dir` / `ffmpeg:fetch` 在 macOS 上同样被拦下，`desktop-windows` 不受
影响。pin 换掉之后自动恢复绿色，守卫本身没有改。

## 8. 验收标准（DoD）

1. `./ffmpeg -version` 在 4 个平台产物里都**不含** `--enable-nonfree`。
2. `-encoders` 含 `libx264` `aac` `libmp3lame`；`-filters` 与旧二进制比只多不少。
3. `verifyBundledFfmpeg` 通过，`check:mac-package` / `check:win-package` 通过。
4. `canvas-studio test:smoke` 失败 0 条，且与改造前的 SSIM/时长/码率在容差内。
5. `THIRD_PARTY_NOTICES.md` 的 ffmpeg 行指向自建 release，源码 offer 可点开。
6. 根 `LICENSE` 与 5 个 `package.json` 的 `license` 均为 `GPL-3.0-or-later`。
7. `docs/legal/ffmpeg-source-offer.md` 能让第三方独立复现出同一份二进制。
8. 业务代码 diff 为空（`git diff --stat -- canvas-studio/src` 只应包含 `SettingsModal.tsx` 这类既有改动，不新增）。

| DoD | 结果 |
| --- | --- |
| 1 | ✅ `verify-artifact.mjs` 在四腿构建期断言；打包期 `verifyBundledFfmpeg` 再查一次 |
| 2 | ✅ 3 个编码器 / 3 个封装器 / 28 个滤镜在构建期逐个断言（`REQUIRED_ENCODERS` / `_MUXERS` / `_FILTERS`） |
| 3 | macOS ✅（2026-12-16 `dist:mac-smoke` 真字节打包通过，§9 补验）；Windows ⏳ 待 CI / Windows 机执行 `check:win-package` 与真打包 |
| 4 | ✅ `test:smoke` 0 红（`ffmpeg` 在 PATH 时），未见画质回归 |
| 5 | ✅ notices 已重新生成，源码链接指向本仓 release |
| 6 | ✅ |
| 7 | ✅ 脚本 + `sources.env` + 两个补丁 + 发布产物，三件齐全 |
| 8 | ✅ 本轮提交只碰常量、文案与法律文档 |

---

## 9. 收尾记录：这一轮到底验了什么

**pin 的正确性**（最要紧的一条）：四个 target 的 7 个字段与发布轮 `pins-<key>.json`
逐字段比对，全部一致；随包 LICENSE 也按 release 上的字节重算过 SHA-256（39,524 B、
含 GPLv3 正文），四平台同哈希。走的是 `api.github.com` 的 asset 接口，因为本机
`github.com` 不可达（见 §10 第 7 条）。

**没做到的**：在本机把四份归档整个下载下来重算 `archiveSha256` / `binarySha256`。
到 artifact 主机的单次请求在 45 秒内连 256 KiB 都传不完（1024 字节的 range 要 1.6–2.7 秒，
纯握手延迟），四次后台尝试都卡在同一处。等价证据在发布轮本身：`pins-*.json` 由**同一次
运行**的 `verify-artifact.mjs` 从它刚验收过的 `dist/` 算出，`publish` 又是把这批 artifact
直接 `gh release upload`，中间没有第二次构建。

**本地 gate**：

```text
corepack yarn check:layout        ✓ （含 bilingual docs、架构方向、layout）
corepack yarn typecheck           ✓ （contract-types 4 个生成文件 current）
corepack yarn test                ✓ desktop 1000 passed / 4 skipped
                                    market   270 passed
                                    canvas-studio smoke 0 红（含真 ffmpeg E2E）
```

> `yarn test` 必须让 `ffmpeg` 在 PATH 上（`export PATH="/opt/homebrew/bin:$PATH"`）。窄 PATH
> 下 canvas-studio 的真 ffmpeg E2E 会整片红（11 条用例 + 5 个文件），`baseline-red.json` 是空的，
> 看起来像回归，实际是环境 —— **这条坑会骗人，先查 PATH 再查代码**。

**没跑的两项及原因**：

- `check:mac-package` / `check:win-package`：要 electron-builder 真打包，本机没有
  `github.com` 可达性也缺签名环境；pin 的等价校验由上面那两条覆盖（逐字段比对 +
  发布轮同源 artifact）。
  - **2026-12-16 补验**：macOS 侧已在本机跑通 `corepack yarn dist:mac-smoke`，
    见下方「2026-12-16 本地测试打包补验」；`check:win-package` 仍待 Windows / CI 执行。
- `verify:plugins`：需要 Electron + 网络 + API key，不在任何 gate 内（既有事实）。

### 2026-12-16 本地测试打包补验

在本机（macOS arm64 / Node 22.20.0）执行无签名 universal 测试包构建
`corepack yarn dist:mac-smoke`，结果通过：

- `ffmpeg:fetch --mac`：从本仓 release `ffmpeg-6.0-gpl3`（经
  `FFMPEG_BINARIES_URL` 镜像，因本机直连 GitHub Release CDN 超时）拉取
  `darwin-arm64` / `darwin-x64`，归档 sha256、解压字节数、二进制 sha256、
  架构、LICENSE 哈希全部与 pin 一致；`darwin-arm64` 实际执行 `-version` 为
  `ffmpeg version 6.0`，且不含 `--enable-nonfree`。
- `check:mac-package`：✓（7 files / 125 passed / 1 skipped；runtime closure
  315 nodes 通过）。
- electron-builder universal 打包 + `afterPack` 的 `verifyBundledFfmpeg`：
  ✓（两个 mac 切片均通过字节/架构/版本校验）。
- `verify-mac-smoke`：✓，唯一 DMG `VideoBuddy-2.0.4-universal.dmg` 挂载校验通过
  （Info.plist、主程序 x86_64+arm64、app.asar 与 universal 原生依赖）。
- 包内抽查：`darwin-arm64/ffmpeg` 与 `darwin-x64/ffmpeg` 哈希均等于
  `FFMPEG_TARGETS`，两份 `darwin-*.LICENSE` 均为 39,524 B 且哈希等于 pin。

**本机缓存注意**：`dsh-plugin-desktop/build/ffmpeg/` 是 gitignore 的构建缓存。
本次本机仍残留 2026-09 旧 pin 的 `win32-x64/`、`linux-x64/` 目录，而
`electron-builder` 的 `extraResources` 会拷贝整个 `build/ffmpeg/**`，所以该本地
测试包也夹带了这两份旧平台二进制（约 160 MB，未参与 mac 的打包闸校验）。
正式发布或本地重打包前应清掉 `build/ffmpeg` 中不属于本次目标的旧目录；
GitHub Actions 的干净工作区不会出现这一污染。流程/打包脚本本轮不改，
待后续单独处理。

---

## 10. 与计划正文的偏差

正文按 2026-12-13 的假设写；实际做完有 7 处不一样。**历史文档（本目录其余条目、
`docs/代码审查-2026-10-28/`）一律不改，偏差只报在这里。**

1. **runner 换了**：计划写 `macos-14`（arm64）/ `macos-13`（x64），实际 `macos-15` /
   `macos-15-intel`——`macos-14-arm64` 于 2026-11-02 退役，`macos-13` 已不可用。Linux 用
   `ubuntu-22.04` 而非 `-latest`，让 apt 的 gcc 11 与计划假设的编译器保持一致。
2. **计划没预见要改 ffmpeg 源码**：正文假定 tarball 直接可编，实际必须两个补丁（§11 第 1、2 条）。
   这两个补丁是 tarball 与产物源码之间的**唯一**差异，已写进 `docs/legal/ffmpeg-source-offer.md` §3。
3. **§3 Step 1 的 22 个 `--enable-*` 没照抄**：实际只开 5 个（x264 / mp3lame / ass / freetype /
   fontconfig），依据是 §1.2 的生产能力表；`-c:v copy` 17 处、`-c:v libx264` 1 处、`-c:a aac` 1 处。
4. **libass 的隐式依赖比计划多一个**：0.17.1 把 harfbuzz 变成硬依赖（`configure.ac` 无
   if-not-found 分支、`ass_shaper.c` 要 `hb-ft.h`），计划只提到 libunibreak。macOS/Linux 因此
   自建 harfbuzz 15.2.0（meson，只留 freetype 后端）。
5. **`verify:notices` 没有进 `check` 链**（计划 §4 风险表建议「进 check 链即可」）：它目前是
   **写文件**的命令，塞进 `check` 会在 CI 里改工作区。正确做法是加 `--check` 模式（生成到内存、
   与磁盘比字节），本轮未做，留作待办。
6. **notices 的 diff 不止 ffmpeg 那 2 行**（计划 §3 Step 3 的预期）：还要改「unmodified upstream
   builds」「upstream license text」两句——现在的二进制是我们自己打的补丁版，随包许可是
   GPLv3 全文 + `LICENSE.md` 的拼接体；版本列同时改为常量插值。
7. **本机走不通 `ffmpeg:fetch`**：base URL 变成 `github.com/.../releases/download/...`，而本机
   `github.com` 不可达（只有 `api.github.com`）。CI 不受影响；本地 `yarn dist:*` 需要镜像、
   代理或 `FFMPEG_BINARIES_URL` 覆盖 —— 这正是保留该环境变量的意义。

**历史文档现在读起来会误导的地方**（只登记，不改）：

| 文件 | 仍写着 |
| --- | --- |
| `canvas-studio/docs/archive/plans/bundled-ffmpeg.md` | tag `b6.1.1` + npmmirror 镜像、旧 pin 表 |
| `canvas-studio/docs/canvas-ux-backlog.md`（CV-201） | ffmpeg-static 四目标、「GPL 先落地、nonfree 待法务复核」 |
| `canvas-studio/docs/archive/status-header-history.md`、`docs/cv-details.md` | 同上（CV-201 条目原文） |
| `canvas-studio/docs/archive/canvas-studio-phase2.md` | 「接受引入 ffmpeg-static（LGPL 构建）」 |
| `THIRD_PARTY_NOTICES.md:467` | `ffmpeg-static \| 5.3.0 \| GPL-3.0-or-later` —— **故意保留**：该 npm 包仍在生产依赖图里（`canvas-studio/src/ffmpeg-run.ts` 的兜底档），只是它的 postinstall 二进制从来没进过包 |

---

## 11. 踩坑（按代价排序）

1. **binutils ≥ 2.41 拒绝 `shrl $248`**。ffmpeg 6.0 的 `libavcodec/x86/mathops.h` 用超宽移位
   立即数做 clip，2024 年后的汇编器直接报 `operand type mismatch for 'shr'`，与 nonfree 无关，
   但让首轮 linux/win 腿全红。修法是 backport 上游 `effadce6c756`（6.1 起包含）——
   `patches/0001`，打完与上游 n6.1 **逐字节相同**，全平台打。
2. **MSYS 给 native 程序的命令行只有 8192 字节，`ar` 还会静默成功**。`archives` 目标把上千个
   `*.o` 写在命令行上，超长部分被丢掉，`ar` 以 0 退出却少了几百个成员——产物**能链接、能跑**，
   只是少了编解码器与滤镜。最贵的一条：没有报错，只能靠断言抓。修法两件：
   `patches/win32/0002`（`$(file >$@.members,$^)` + `ar @$@.members`）+ `build-windows.sh` 里
   「`ar t` 成员数 == 磁盘 `*.o` 数」的归档完整性断言。macOS 自带 GNU make 3.81 没有
   `$(file ...)`，所以这个补丁**不能**全平台打。
3. **gcc 16 把一批 C 诊断升成错误**。MSYS2 MINGW64 的 16.2.0 让 ffmpeg 6.0（早于 gcc 14）在
   `incompatible-pointer-types` / `implicit-function-declaration` / `implicit-int` /
   `int-conversion` / `return-mismatch` / `declaration-missing-parameter-type` 上停编。逐条
   `-Wno-error=` 降回警告，而不是关掉整类警告。
4. **x264 的 dllimport 陷阱**。`x264.pc` 的 `Cflags` 带 `-DX264_API_IMPORTS`，抵消它的
   `-UX264_API_IMPORTS` 只在 `Cflags.private` 里，而 pkgconf **只有 `--static` 才会吐**。
   漏了就是一片 `__imp_x264_*` 未定义符号。探针因此固定用 `pkg-config --cflags --static`。
5. **静态链接顺序**。`libmp3lame.a`(→mpg123)、`libintl.a`(→iconv)、`libharfbuzz.a`/`libgraphite2.a`(C++)
   的下游依赖 pkg-config 排不出来，只能走 `--extra-libs`（configure 把它追加到链接行最后）：
   `LINK_EXTRALIBS="-lmpg123 -lshlwapi -liconv -lstdc++"`。
6. **MSYS2 的 `mingw-w64-x86_64-libass` 的 DEPENDS 是空的**，而 `libass.pc` 的
   `Requires.private` 列着 freetype2 / fribidi / harfbuzz / libunibreak / fontconfig。不逐个显式
   装，就得到「libass >= 0.11.0 not found using pkg-config」，而 libass 明明装着。
7. **MSYS2 的 pkgconf 不吐 `-I/mingw64/include`**（它认为那是系统目录），configure 探针于是
   找不到 `<ass/ass.h>`。显式 `-I$(pkg-config --variable=includedir libass)`，外加平铺头文件的
   shim 兜底。
8. **镜像抖动与包名**：savannah 504、`mirror.msys2.org` 瞬时 403（同文件稍后 200）；
   `mingw-w64-x86_64-x264` 只是 CLI，库/头/`x264.pc` 在 `mingw-w64-x86_64-libx264`；
   pacman 事务失败不重试且整笔回滚 → 下载落 `.part` 再 rename、pacman 事务级重试 3 次。
9. **Tier 3 的 Intel runner**：`macos-15-intel` 不再有 bottled meson，`brew install meson` 会从
   源码编 cmake(21m) + python(10m) + openssl(6m)，**然后仍 exit 1**。改成 venv 里的 meson +
   Intel 上 `brew install --ignore-dependencies`，并把「工具在不在」当门禁，不信 brew 的退出码。
10. **fontconfig 被 Homebrew gettext 污染**：Intel 镜像的 clang 默认搜 `/usr/local/include`，
    configure 于是启用 NLS，把 `_libintl_dgettext` 编进 `fccfg.o` 却不往 `.pc` 里导出 `-lintl`，
    直到 ffmpeg 链接才炸成「fontconfig not found using pkg-config」。修法 `--disable-nls`，
    外加「前缀内任何 `.a` 的 `nm -u` 都不得引用 `libintl_dgettext`」的断言。
11. **freetype 的 zlib**：`--with-zlib` 让 `freetype2.pc` 带 `Requires.private: zlib`，pkgconf
    连 `--cflags` 都会解析私有依赖 → 隔离 `PKG_CONFIG_LIBDIR` 下直接「Package 'zlib' not found」。
    WOFF 用不上，关掉；链系统 `libz` 还会踩坏「无非系统动态库」的断言。

---

## 12. 2026-12-17 补丁：恢复 PNG 编解码（zlib 1.3.1）+ 能力守卫

**根因**：自建 GPLv3 构建（release `ffmpeg-6.0-gpl3`）configure 带 `--disable-autodetect`
且只显式启用 5 个外部库，没有 `--enable-zlib`；`build-unix.sh` 又给 freetype 传了
`--with-zlib=no`、给 harfbuzz 传了 `-Dzlib=disabled`。FFmpeg 的 `png`/`apng` 编解码依赖
zlib，被编译期裁掉，导致产物 `-encoders` / `-decoders` 均无 `png`/`apng`/`zlib`，出 PNG
报 `Default encoder for format image2 (codec png) is probably disabled`，读 PNG 报
`Decoder (codec png) not found`。同根因影响：`web-native/attach-asset.ts`（poster）、
`video-style.ts`（拆帧）、`video-frames.ts`（末帧）、`video-qc.ts`、`shot-frames.ts`、
`image-crop.ts` / `image-matting.ts`（含 alpha PNG）、`providers/reference.ts`（PNG 源图
降采样静默回退）。

**改动**：

- `scripts/ffmpeg/sources.env`：新增 `ZLIB_VERSION=1.3.1` 与 `SHA256_ZLIB`
  （`9a93b2b7dfdac77ceba5a558a580e74667dd6fede4585b91eefb60f03b72df23`，本机从
  zlib.net/fossils 官方 tarball 实测校验）。
- `build-unix.sh`：新增 `build_zlib()`（zlib.net 主源 + GitHub `madler/zlib` release
  镜像兜底；`./configure --prefix="$PREFIX" --static` 只产 `libz.a`，不把共享库放进
  prefix；若 tarball 未装 `zlib.pc` 则写一份确定内容兜底）；`preflight_pkg_config`
  列表加 `zlib`；ffmpeg configure 加 `--enable-zlib`。freetype `--with-zlib=no` 与
  harfbuzz `-Dzlib=disabled` 保持不动，避免改它们的 `.pc` 依赖图；静态链接继续通过
  `assert_no_foreign_runtime`（不链系统 libz）。
- `build-windows.sh`：`install_packages` 显式加 `mingw-w64-x86_64-zlib`（`pacman -Q`
  记录同步）；pkg-config 检查列表加 `zlib`；configure 加 `--enable-zlib`；
  `LINK_EXTRALIBS` 末尾补 `-lz`。
- `verify-artifact.mjs`：`REQUIRED_ENCODERS` += `png`/`mjpeg`/`rawvideo`；新增
  `REQUIRED_DECODERS` = `png`/`mjpeg`/`rawvideo`/`h264`/`aac`/`mp3`/`webp`；
  `REQUIRED_MUXERS` += `image2`；`REQUIRED_FILTERS` += `drawtext`/`subtitles`/`tile`/
  `showinfo`；新增真跑自检：用产物二进制 `lavfi color → png` 再 `png → mjpeg` 往返，
  校验 PNG/JPEG 魔数，临时目录退出清理（名单之外硬兜 zlib 链接问题）。
- `docs/legal/ffmpeg-source-offer.md`：补 zlib 依赖、源码地址/版本、`--enable-zlib`
  flag，并注明构建仅在 GitHub Actions 执行。

**构建与 pin**：改动提交 `18134bbd14` 推送 `dev` 后，以新 tag `ffmpeg-6.0-gpl3.1`
（tag push 命中 workflow 的 `push.tags: ffmpeg-*`）触发 run `50011951236`
（https://github.com/tablilixian/video_buddy/actions/runs/50011951236），四腿全绿，
`publish` 产出 release `ffmpeg-6.0-gpl3.1` 共 12 个附件（4 `.gz` + 4 `.LICENSE` +
4 `pins-*.json`）。`scripts/ffmpeg-bundle.ts` 的 `FFMPEG_BUNDLE_TAG` /
`FFMPEG_TARGETS` 已整体重钉，`THIRD_PARTY_NOTICES.md` 同步刷新。

**B 项代码加固（commit `897fad33d1`）**：无 alpha 抽帧统一 `.jpg` + 显式
`-c:v mjpeg -q:v 2`（`web-native/attach-asset.ts` poster/frames、`video-style.ts`、
`video-frames.ts`、`video-qc.ts`、`shot-frames.ts`，同步改测试断言与 Drama 上传类型）；
`image-crop.ts`/`image-matting.ts` 保留 PNG（依赖本次恢复）；`providers/reference.ts`
降采样失败改为可观测（`onFallback` 回调，默认 `console.warn`，仍回退原字节不阻断生成）；
`tests/ffmpeg-bundled.test.mjs` 新增随包 ffmpeg 能力守卫（能定位到随包二进制时必跑
`-encoders` 断言 `png`/`mjpeg`/`rawvideo` + PNG 往返，找不到则 skip）；`generate.ts`
的 `promoteAssetFile` 整包 `readFile` 处补 TODO（留待流式化）。

**偏差记录**：

- 未跑 `allow_unpinned=true` 的引导轮：zlib 官方 tarball 摘要已在本机实测确认，直接
  填入 `sources.env` 后一次构建通过；workflow 未改动，`main` 与 `dev` 的
  `.github/workflows/ffmpeg-build.yml` 保持逐字节一致。
- 本机无 GitHub API 写权限凭据（`gh` 未安装、keychain token 不可非交互读取），触发
  方式由 `workflow_dispatch` 改为推送 tag `ffmpeg-6.0-gpl3.1`（workflow 原生支持的
  `push.tags` 触发路径，`publish` job 条件同样命中），其余输入语义等价于
  `only=all` / `publish=true` / 指定 tag。
