# 随包 ffmpeg 的许可与源码提供

本文件说明 VideoBuddy 安装包内 `ffmpeg` 二进制的许可证状态、对应源码的获取方式，以及为什么不能再用旧的预构建版本。

## 1. 发布的是什么

每个平台的安装包在 `<resources>/ffmpeg/<platform>-<arch>/` 下携带一个二进制：

| 平台键 | 文件名 |
| --- | --- |
| `darwin-arm64` | `ffmpeg` |
| `darwin-x64` | `ffmpeg` |
| `win32-x64` | `ffmpeg.exe` |
| `linux-x64` | `ffmpeg` |

同目录下还有 `<platform>-<arch>.LICENSE`：先是 FFmpeg 源码树里的 `COPYING.GPLv3` **许可全文**，随后是 `LICENSE.md` 原文（说明哪些部分属 GPL）。只带 `LICENSE.md` 不够——它是一份指向 `COPYING.GPLv3` 的说明，而那个文件并不在安装包里；GPLv3 要求随二进制提供许可全文，故二者拼成一个被 sha256 钉死的文件。

二进制只以**独立子进程**方式被调用（`spawn`/`execFile`），不做动态链接。

## 2. 许可证状态

| 项 | 值 |
| --- | --- |
| 上游 | FFmpeg（https://ffmpeg.org） |
| 版本 | 6.0 |
| configure 关键项 | `--enable-gpl --enable-version3` |
| 明确**不**包含 | `--enable-nonfree` |
| 结果 | GPLv3，可随安装包再分发 |

`--enable-nonfree` 必须缺席：FFmpeg 自己的 `LICENSE.md` 写明该 flag 会让产物 **unredistributable**。仓库里有两道守卫：

- `dsh-plugin-desktop/scripts/ffmpeg/verify-artifact.mjs`：产物验收时检查 `-version` 输出；
- `dsh-plugin-desktop/scripts/ffmpeg-bundle.ts` 的 `FFMPEG_FORBIDDEN_BUILD_FLAG`：打包前 `verifyBundledFfmpeg` 再查一次。

任何一道发现 `--enable-nonfree` 都会让构建失败，而不是让不可分发的二进制进安装包。

## 3. 如何复现同一份二进制

构建脚本：

- `dsh-plugin-desktop/scripts/ffmpeg/build-unix.sh`（macOS / Linux）
- `dsh-plugin-desktop/scripts/ffmpeg/build-windows.sh`（Windows，MSYS2 MINGW64）
- `dsh-plugin-desktop/scripts/ffmpeg/sources.env`：所有上游源码版本与 SHA-256
- `dsh-plugin-desktop/scripts/ffmpeg/patches/` + `apply-patches.sh`：解压后应用的源码补丁
- `dsh-plugin-desktop/scripts/ffmpeg/verify-artifact.mjs`：产物验收 + 生成 pin

补丁是 ffmpeg.org 的 6.0 tarball 与产物实际源码之间**唯一的**差异。`patches/*.patch` 四个平台都打；`patches/win32/*.patch` 只给 Windows 腿——它只改 `ffbuild/library.mak` 的归档方式（`ar @文件` 代替把几百个目标文件名写在命令行上），不改任何被编译的源码，理由是 macOS 自带的 GNU make 3.81 没有它需要的 `$(file ...)`。每个补丁文件开头写明来自哪个上游 commit（若来自上游）、为什么需要它。

CI：`.github/workflows/ffmpeg-build.yml`，四个平台矩阵，产物作为 release 附件发布。**构建只在 GitHub Actions 上执行**，本地不跑构建脚本。

依赖全部静态编译进二进制（x264、lame、libass、freetype、fribidi、fontconfig、expat、harfbuzz、libunibreak、zlib），因此使用者的机器不需要安装任何库。ffmpeg configure 启用 `--enable-gpl --enable-version3 --enable-zlib`：`--enable-zlib` 提供 PNG/APNG 编解码能力（静态链接 `libz.a`，不依赖系统 `libz`）；freetype 与 harfbuzz 仍显式关闭 zlib，以免它们的 `.pc` 依赖图牵入隔离的 `PKG_CONFIG_LIBDIR` 之外。构建脚本会断言二进制除系统 C 库之外没有其他动态依赖。

## 4. 对应源码（GPLv3 §6）

| 组件 | 源码 | 版本 |
| --- | --- | --- |
| FFmpeg | https://ffmpeg.org/releases/ffmpeg-6.0.tar.xz | 6.0 |
| FFmpeg 补丁 | 本仓库 `dsh-plugin-desktop/scripts/ffmpeg/patches/` | 上游 `effadce6c756`（6.1 起包含）；另有仅供 Windows 的归档补丁 |
| x264 | https://code.videolan.org/videolan/x264 | `sources.env` 中的 `X264_VERSION` |
| lame | https://downloads.sourceforge.net/project/lame/lame/ | `LAME_VERSION` |
| freetype | https://download.savannah.gnu.org/releases/freetype/ | `FREETYPE_VERSION` |
| fribidi | https://github.com/fribidi/fribidi/releases | `FRIBIDI_VERSION` |
| expat | https://github.com/libexpat/libexpat/releases | `EXPAT_VERSION` |
| fontconfig | https://www.freedesktop.org/software/fontconfig/release/ | `FONTCONFIG_VERSION` |
| libass | https://github.com/libass/libass/releases | `LIBASS_VERSION` |
| harfbuzz | https://github.com/harfbuzz/harfbuzz/releases | `HARFBUZZ_VERSION` |
| libunibreak | https://github.com/adah1972/libunibreak/releases | `LIBUNIBREAK_VERSION` |
| zlib | https://zlib.net/fossils/zlib-1.3.1.tar.gz（镜像 https://github.com/madler/zlib/releases/download/v1.3.1/zlib-1.3.1.tar.gz） | `ZLIB_VERSION`（1.3.1） |

精确版本与每个归档的 SHA-256 以 `dsh-plugin-desktop/scripts/ffmpeg/sources.env` 为准；构建脚本会在下载后逐个校验。

Windows 构建使用 MSYS2 的 mingw-w64 静态包，其源码获取方式见 https://www.msys2.org/docs/package-management/（`mingw-w64-x86_64-x264`、`-lame`、`-libass`、`-freetype`、`-fontconfig`、`-harfbuzz`、`-libunibreak`、`-zlib`）。

## 5. 二进制本身的校验值

每个平台的归档、二进制、许可证文本的 SHA-256 都钉在 `dsh-plugin-desktop/scripts/ffmpeg-bundle.ts` 的 `FFMPEG_TARGETS` 里：

```text
archiveSha256  归档压缩包的 SHA-256
binarySha256   解压后可执行文件的 SHA-256
binaryBytes    解压后可执行文件的字节数
licenseSha256  随包 LICENSE 的 SHA-256
```

`fetchFfmpegBundle` 与 `verifyBundledFfmpeg` 会在下载、打包两个阶段分别核对，任何一个不符都会中止。

## 6. 与 GPLv3 相关的其他义务

- **本项目的源码**：仓库公开，安装包对应的版本以 release tag 标识，任何人都能取到构建该 tag 的源码。
- **不附加额外限制**：项目不再包含与 GPLv3 冲突的 EULA 或反逆向条款。
- **专利**：GPLv3 §11 已包含对本项目贡献者的专利授权；H.264 等标准的专利许可属于独立议题，不因 GPL 而消失。

## 7. 更新流程

升级 ffmpeg 或依赖版本时：

1. 改 `sources.env` 中的版本；
2. 以 `allow_unpinned=true` 跑一次 `.github/workflows/ffmpeg-build.yml`，把日志里的 `UNPINNED <name> <sha256>` 填回 `sources.env`；
3. 不带该开关再跑一次，确认全部校验通过；
4. 把四个 `pins-<key>.json` 的值抄进 `ffmpeg-bundle.ts` 的 `FFMPEG_TARGETS`；
5. 刷新 notices（`yarn workspace dsh-plugin-desktop verify:notices`）并提交。

以上构建与产物验收只在 GitHub Actions 的 `ffmpeg` workflow 上执行，不在本地跑 `build-unix.sh` / `build-windows.sh` / `ffmpeg:fetch`。
