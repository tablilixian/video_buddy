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
pacman -S --noconfirm --needed \
  mingw-w64-x86_64-nasm \
  mingw-w64-x86_64-pkgconf \
  mingw-w64-x86_64-x264 \
  mingw-w64-x86_64-lame \
  mingw-w64-x86_64-libass \
  mingw-w64-x86_64-freetype \
  mingw-w64-x86_64-fontconfig

SOURCES_FILE="$(dirname "$0")/sources.env"
# shellcheck disable=SC1090
[ -f "$SOURCES_FILE" ] && . "$SOURCES_FILE"

sha256sum_file() { sha256sum "$1" | awk '{print $1}'; }

fetch() {
  local name="$1" url="$2" dest="$3"
  local var="SHA256_$(echo "$name" | tr '[:lower:].-' '[:upper:]__')"
  local expected="${!var:-}"
  if [ ! -f "$dest" ]; then
    log "fetch $name"
    curl -fsSL --retry 3 --retry-delay 2 --max-time 900 "$url" -o "$dest"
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
  fetch ffmpeg "https://ffmpeg.org/releases/ffmpeg-$FFMPEG_VERSION.tar.xz" "$SRC/ffmpeg.tar.xz"
  tar -xJf "$SRC/ffmpeg.tar.xz" -C "$SRC"
fi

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
    --enable-fontconfig
  make -j"$JOBS"
)

BIN="$local_ffmpeg/ffmpeg.exe"
[ -f "$BIN" ] || { echo "build-windows: ffmpeg.exe missing" >&2; exit 1; }

log "package $KEY"
strip "$BIN" || true
gzip -9 -n -c "$BIN" > "$OUT/ffmpeg-$KEY.gz"
cp "$local_ffmpeg/LICENSE.md" "$OUT/$KEY.LICENSE"

log "done: $OUT/ffmpeg-$KEY.gz"
