#!/usr/bin/env bash
#
# Build the bundled GPLv3 ffmpeg for win32-x64.
#
# Run this inside an MSYS2 MINGW64 shell. The dependency libraries come from
# MSYS2's mingw-w64 package set (which ships static archives) and ffmpeg is
# linked with `-static`, so the resulting ffmpeg.exe needs nothing but the
# Windows system DLLs.
#
# Usage:
#   ./build-windows.sh --key win32-x64 --out dist

set -euo pipefail

FFMPEG_VERSION="${FFMPEG_VERSION:-6.0}"

KEY=""
OUT=""
while [ $# -gt 0 ]; do
  case "$1" in
    --key) KEY="$2"; shift 2 ;;
    --out) OUT="$2"; shift 2 ;;
    *) echo "build-windows: unknown argument $1" >&2; exit 2 ;;
  esac
done

[ "$KEY" = "win32-x64" ] || { echo "build-windows: --key must be win32-x64" >&2; exit 2; }
[ -n "$OUT" ] || { echo "build-windows: --out is required" >&2; exit 2; }

WORK="${WORK:-$PWD/.ffmpeg-build}"
SRC="$WORK/src"
mkdir -p "$SRC" "$OUT"
JOBS="${NUMBER_OF_PROCESSORS:-4}"

log() { printf '\n=== %s\n' "$1"; }

log "install mingw-w64 static dependencies"
# `mingw-w64-x86_64-libass` declares an *empty* DEPENDS (it statically bundles
# nothing), while its `libass.pc` still carries
#
#   Requires.private: freetype2, fribidi, harfbuzz, libunibreak, fontconfig
#
# so pacman never installed fribidi/harfbuzz/libunibreak and ffmpeg's configure
# reported "libass >= 0.11.0 not found using pkg-config" with libass installed.
# Every package named in that line has to be requested explicitly.
pacman -S --noconfirm --needed \
  mingw-w64-x86_64-nasm \
  mingw-w64-x86_64-pkgconf \
  mingw-w64-x86_64-x264 \
  mingw-w64-x86_64-lame \
  mingw-w64-x86_64-libass \
  mingw-w64-x86_64-fribidi \
  mingw-w64-x86_64-harfbuzz \
  mingw-w64-x86_64-libunibreak \
  mingw-w64-x86_64-freetype \
  mingw-w64-x86_64-fontconfig

SOURCES_FILE="$(dirname "$0")/sources.env"
# shellcheck disable=SC1090
[ -f "$SOURCES_FILE" ] && . "$SOURCES_FILE"

sha256sum_file() { sha256sum "$1" | awk '{print $1}'; }

# Same layout as build-unix.sh so the workflow can cache one path per runner.
DL="$WORK/downloads"
mkdir -p "$DL"

# Same contract as build-unix.sh: retry transient mirror errors, write to
# `<dest>.part` and rename only on success, and print digests when unpinned.
fetch() {
  local name="$1" url="$2" dest="$3"
  local var="SHA256_$(echo "$name" | tr '[:lower:].-' '[:upper:]__')"
  local expected="${!var:-}"
  if [ ! -f "$dest" ]; then
    log "fetch $name"
    printf '  %s\n' "$url"
    curl -fsSL --retry 5 --retry-delay 10 \
      --connect-timeout 30 --max-time 900 "$url" -o "$dest.part" \
      || { echo "build-windows: download failed for $name" >&2; exit 1; }
    mv -f "$dest.part" "$dest"
  fi
  local actual
  actual="$(sha256sum_file "$dest")"
  if [ -n "$expected" ]; then
    if [ "$expected" != "$actual" ]; then
      echo "build-windows: $name checksum mismatch (expected $expected, received $actual)" >&2
      exit 1
    fi
    return
  fi
  if [ "${FFMPEG_ALLOW_UNPINNED:-0}" != "1" ]; then
    echo "build-windows: $name has no pinned digest in sources.env (received $actual)" >&2
    exit 1
  fi
  printf 'UNPINNED %-12s %s\n' "$name" "$actual"
}

local_ffmpeg="$SRC/ffmpeg-$FFMPEG_VERSION"
if [ ! -d "$local_ffmpeg" ]; then
  fetch ffmpeg "https://ffmpeg.org/releases/ffmpeg-$FFMPEG_VERSION.tar.xz" "$DL/ffmpeg.tar.xz"
  tar -xf "$DL/ffmpeg.tar.xz" -C "$SRC"
fi

log "check the static pkg-config graph"
# ffmpeg only says "X not found using pkg-config" when any transitive
# `Requires.private` entry is missing, and the MSYS2 packaging split makes that
# easy to hit. Name what pkg-config actually resolves instead. Non-fatal:
# configure is still the authority, and the module names here must be the
# .pc names (`x264`), not ffmpeg's `--enable-libx264` spelling.
for pkg in libass harfbuzz fribidi freetype2 fontconfig libunibreak x264; do
  if version="$(pkg-config --modversion "$pkg" 2>/dev/null)"; then
    printf '  ok      %-12s %s\n' "$pkg" "$version"
  else
    printf '  MISSING %s\n' "$pkg"
  fi
done

log "build ffmpeg $FFMPEG_VERSION"
(
  cd "$local_ffmpeg"
  ./configure \
    --arch=x86_64 \
    --target-os=mingw32 \
    --pkg-config-flags=--static \
    --extra-ldflags=-static \
    --enable-static --disable-shared \
    --disable-debug --disable-doc --disable-ffplay --disable-ffprobe \
    --disable-autodetect \
    --enable-gpl --enable-version3 \
    --enable-libx264 \
    --enable-libmp3lame \
    --enable-libass \
    --enable-libfreetype \
    --enable-fontconfig \
    || {
      echo "build-windows: ffmpeg configure failed; tail of ffbuild/config.log" >&2
      tail -n 80 ffbuild/config.log >&2 || true
      exit 1
    }
  make -j"$JOBS"
)

BIN="$local_ffmpeg/ffmpeg.exe"
[ -f "$BIN" ] || { echo "build-windows: ffmpeg.exe missing" >&2; exit 1; }

log "package $KEY"
strip "$BIN" || true
gzip -9 -n -c "$BIN" > "$OUT/ffmpeg-$KEY.gz"
cp "$local_ffmpeg/LICENSE.md" "$OUT/$KEY.LICENSE"

log "done: $OUT/ffmpeg-$KEY.gz"
