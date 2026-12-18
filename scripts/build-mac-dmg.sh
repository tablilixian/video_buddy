#!/usr/bin/env bash
# 构建 VideoBuddy macOS 安装包（DMG）
#
# 用法：
#   ./scripts/build-mac-dmg.sh              # 默认：构建当前机器架构的 DMG（最快，适合本机走「安装 → 启动」流程）
#   ./scripts/build-mac-dmg.sh --universal  # 构建 Intel + Apple Silicon 通用 DMG（走仓库官方 smoke 门禁，较慢，需联网下载 x64 ffmpeg）
#   ./scripts/build-mac-dmg.sh --signed     # 签名 + 公证的正式发布 DMG（需要 Developer ID 证书与公证凭证）
#
# 产物：
#   默认模式     dsh-plugin-desktop/dist/mac-local/VideoBuddy-<version>-<arch>.dmg
#   --universal  dsh-plugin-desktop/dist/mac-smoke/VideoBuddy-<version>-universal.dmg
#   --signed     dsh-plugin-desktop/dist/mac-release/VideoBuddy-<version>-universal.dmg
#
# 缓存与镜像：
#   默认模式会优先复用本机已有缓存（Electron 压缩包 / node_modules/electron/dist、
#   build/ffmpeg/darwin-<arch>/ffmpeg），命中缓存时不发起任何下载。
#   确需联网下载时，默认使用 npmmirror 国内镜像，可用环境变量 ELECTRON_MIRROR、
#   ELECTRON_BUILDER_BINARIES_MIRROR 覆盖。
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DESKTOP="$ROOT/dsh-plugin-desktop"
MODE="host"

usage() {
  sed -n '2,18p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
}

for arg in "$@"; do
  case "$arg" in
    --universal) MODE="universal" ;;
    --signed) MODE="signed" ;;
    -h|--help) usage; exit 0 ;;
    *) echo "错误：未知参数 $arg" >&2; echo >&2; usage >&2; exit 2 ;;
  esac
done

step() { printf '\n\033[1;36m==> %s\033[0m\n' "$*"; }
info() { printf '    %s\n' "$*"; }
fail() { printf '\033[1;31m错误：%s\033[0m\n' "$*" >&2; exit 1; }

# ---------- 环境检查 ----------
[[ "$(uname -s)" == "Darwin" ]] || fail "macOS 安装包只能在 macOS 上构建。"
command -v node >/dev/null 2>&1 || fail "未找到 node，请先安装 Node.js 22.19+ 或 24.x。"
command -v corepack >/dev/null 2>&1 || fail "未找到 corepack，请使用自带 Corepack 的 Node.js 22.19+ 或 24.x。"

NODE_VERSION="$(node -v)"
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
NODE_MINOR="$(node -p 'process.versions.node.split(".")[1]')"
if ! { [[ "$NODE_MAJOR" == "22" && "$NODE_MINOR" -ge 19 ]] || [[ "$NODE_MAJOR" == "24" ]]; }; then
  fail "需要 Node.js 22.19+ 或 24.x，当前为 ${NODE_VERSION}。"
fi
info "Node $NODE_VERSION / Yarn $(corepack yarn --version 2>/dev/null || echo '?')"

[[ -d "$ROOT/node_modules" && -d "$DESKTOP/node_modules" ]] \
  || fail "依赖尚未安装，请先在仓库根目录执行：corepack yarn install --immutable"

# 磁盘空间：host 模式约需 4GB，universal/signed 约需 8GB
NEED_KB=$((4 * 1024 * 1024))
[[ "$MODE" != "host" ]] && NEED_KB=$((8 * 1024 * 1024))
AVAIL_KB="$(df -k "$ROOT" | awk 'NR==2 {print $4}')"
if [[ -n "$AVAIL_KB" && "$AVAIL_KB" -lt "$NEED_KB" ]]; then
  fail "磁盘剩余空间不足：需要约 $((NEED_KB / 1024 / 1024))GB，当前约 $((AVAIL_KB / 1024 / 1024))GB。请先清理旧产物（如 dsh-plugin-desktop/dist）。"
fi

cd "$ROOT"

# ---------- 正式签名发布 ----------
if [[ "$MODE" == "signed" ]]; then
  step "构建签名并公证的正式 DMG（dist:mac）"
  info "需要 Developer ID Application 证书及 Apple 公证凭证（APPLE_ID / APPLE_APP_SPECIFIC_PASSWORD / APPLE_TEAM_ID 等）"
  corepack yarn dist:mac
  OUT_DIR="$DESKTOP/dist/mac-release"
else
  # ---------- 先构建三个 workspace ----------
  step "构建 canvas-studio / dsh-community-market / dsh-plugin-desktop"
  corepack yarn build

  cd "$DESKTOP"

  # 国内镜像兜底：本地缓存缺失、确实需要联网下载时才用到；已有缓存时不会发起下载
  export ELECTRON_MIRROR="${ELECTRON_MIRROR:-https://npmmirror.com/mirrors/electron/}"
  export ELECTRON_BUILDER_BINARIES_MIRROR="${ELECTRON_BUILDER_BINARIES_MIRROR:-https://npmmirror.com/mirrors/electron-builder-binaries/}"
  ELECTRON_VERSION="$(node -p "require('./package.json').devDependencies.electron")"

  if [[ "$MODE" == "universal" ]]; then
    step "构建通用 DMG（dist:mac-smoke，含完整检查门禁）"
    info "会联网下载 darwin-x64 的 ffmpeg（首次下载后缓存在 build/ffmpeg/darwin-x64，后续复用）"
    cd "$ROOT"
    corepack yarn dist:mac-smoke
    OUT_DIR="$DESKTOP/dist/mac-smoke"
  else
    # ---------- 本机架构 DMG ----------
    ARCH="$(uname -m)"
    if [[ "$ARCH" == "arm64" ]]; then
      BUILDER_ARCH="arm64"
    else
      BUILDER_ARCH="x64"
    fi

    step "准备本机架构（${ARCH}）的 ffmpeg 与原生运行时"
    FFMPEG_DIR="$DESKTOP/build/ffmpeg/darwin-${ARCH}"
    if [[ -x "$FFMPEG_DIR/ffmpeg" ]]; then
      info "复用已缓存的 ffmpeg：$FFMPEG_DIR/ffmpeg"
    else
      info "本地没有 ffmpeg，开始下载（仅首次）"
      node scripts/fetch-ffmpeg.ts --host
    fi
    node --input-type=module -e \
      "import { prepareInstalledMacUniversalRuntime } from './scripts/mac-universal.ts'; prepareInstalledMacUniversalRuntime(process.cwd())"

    # 复用已下载的 Electron，避免每次打包重新下载上百 MB 的 zip
    ELECTRON_SOURCE=""
    ELECTRON_CACHE_ZIP="$(find "$HOME/Library/Caches/electron" -type f -name "electron-v${ELECTRON_VERSION}-darwin-${BUILDER_ARCH}.zip" 2>/dev/null | head -1)"
    ELECTRON_DIST="$DESKTOP/node_modules/electron/dist"
    if [[ -n "$ELECTRON_CACHE_ZIP" ]] && unzip -tq "$ELECTRON_CACHE_ZIP" >/dev/null 2>&1; then
      ELECTRON_SOURCE="$ELECTRON_CACHE_ZIP"
      info "复用已缓存的 Electron ${ELECTRON_VERSION} 压缩包：$ELECTRON_CACHE_ZIP"
    elif [[ -f "$ELECTRON_DIST/Electron.app/Contents/MacOS/Electron" && "$(cat "$ELECTRON_DIST/version" 2>/dev/null)" == "$ELECTRON_VERSION" ]]; then
      ELECTRON_SOURCE="$ELECTRON_DIST"
      info "复用 node_modules 中已解压的 Electron ${ELECTRON_VERSION}：$ELECTRON_DIST"
    else
      info "本地没有可复用的 Electron ${ELECTRON_VERSION}，将走镜像下载：$ELECTRON_MIRROR"
    fi

    OUT_DIR="$DESKTOP/dist/mac-local"
    step "electron-builder 打包 ${BUILDER_ARCH} DMG（ad-hoc 签名，仅用于本机安装验证）"
    rm -rf "$OUT_DIR"
    BUILDER_ARGS=(
      --mac dmg "--$BUILDER_ARCH"
      --publish never
      --config.mac.identity=-
      --config.mac.hardenedRuntime=false
      --config.mac.notarize=false
      --config.npmRebuild=false
      "--config.directories.output=$OUT_DIR"
    )
    if [[ -n "$ELECTRON_SOURCE" ]]; then
      BUILDER_ARGS+=("--config.electronDist=$ELECTRON_SOURCE")
    else
      BUILDER_ARGS+=(
        "--config.electronDownload.mirror=$ELECTRON_MIRROR"
        "--config.electronDownload.customDir=$ELECTRON_VERSION"
      )
    fi
    CSC_IDENTITY_AUTO_DISCOVERY=false node node_modules/electron-builder/cli.js "${BUILDER_ARGS[@]}"
  fi
fi

# ---------- 校验产物 ----------
step "校验生成的 DMG"
DMG="$(find "$OUT_DIR" -maxdepth 1 -type f -name '*.dmg' | head -1)"
[[ -n "$DMG" && -f "$DMG" ]] || fail "在 $OUT_DIR 中没有找到 .dmg 产物。"

MOUNT_POINT="$(mktemp -d "${TMPDIR:-/tmp}/videobuddy-dmg.XXXXXX")"
cleanup() {
  hdiutil detach "$MOUNT_POINT" -quiet >/dev/null 2>&1 || true
  rmdir "$MOUNT_POINT" >/dev/null 2>&1 || true
}
trap cleanup EXIT

hdiutil attach "$DMG" -mountpoint "$MOUNT_POINT" -nobrowse -readonly -quiet
APP="$MOUNT_POINT/VideoBuddy.app"
[[ -d "$APP" ]] || fail "DMG 中没有 VideoBuddy.app。"
plutil -lint "$APP/Contents/Info.plist" >/dev/null
EXECUTABLE="$APP/Contents/MacOS/VideoBuddy"
[[ -x "$EXECUTABLE" ]] || fail "缺少可执行文件：$EXECUTABLE"
ARCHS="$(lipo -archs "$EXECUTABLE")"
SIGN_INFO="$(codesign -dv "$APP" 2>&1 | grep -E '^(Signature|Authority|TeamIdentifier)=' | tr '\n' ' ' || true)"
hdiutil detach "$MOUNT_POINT" -quiet

DMG_SIZE="$(du -h "$DMG" | awk '{print $1}')"
DMG_SHA="$(shasum -a 256 "$DMG" | awk '{print $1}')"
info "架构：$ARCHS"
info "签名：${SIGN_INFO:-（无签名信息）}"
info "大小：$DMG_SIZE"
info "SHA256：$DMG_SHA"

step "完成"
echo "安装包路径："
echo "  $DMG"
echo
echo "本机验证步骤："
echo "  1. 双击 DMG，把 VideoBuddy 拖入 Applications"
echo "  2. 从「应用程序」启动 VideoBuddy"
echo "  3. 若提示「无法验证开发者」：右键 App → 打开；或执行"
echo "     xattr -dr com.apple.quarantine /Applications/VideoBuddy.app"
