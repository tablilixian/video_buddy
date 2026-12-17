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
# Every compiler, linker and library has to come from this one installation. The
# runner image also puts a second mingw-w64 toolchain on PATH (C:/mingw64, gcc
# 15.2) and its linker searches only its own lib directory, so nothing pacman
# installs below is visible to it:
#
#   cannot find -lass / -lfribidi / -lunibreak / -lintl / -lpcre2-8 ...
#
# `mingw-w64-x86_64-gcc` is part of the same transaction as the libraries, so
# headers, CRT, libgcc and libstdc++ all come from one tree.
MINGW_ROOT="/mingw64"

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
#
# pacman aborts the whole transaction on the first failed download and never
# retries, while the MSYS2 mirrors do answer with transient 403/5xx (a 403 for
# one file, served fine a minute later, was seen while writing this). Retry the
# transaction, not the job.
install_packages() {
  local attempt
  for attempt in 1 2 3; do
    if pacman -S --noconfirm --needed "$@"; then return 0; fi
    printf '\nbuild-windows: pacman failed (attempt %s of 3), retrying\n' "$attempt" >&2
    sleep "$((attempt * 10))"
  done
  return 1
}

# libmp3lame.a calls mpg123_* and libintl.a calls libiconv. Both arrive today
# only as dependencies of lame / gettext-runtime, but the link names them.
# `patch` is an MSYS package, not part of the base system, and apply-patches.sh
# needs it.
install_packages \
  mingw-w64-x86_64-gcc \
  mingw-w64-x86_64-nasm \
  mingw-w64-x86_64-pkgconf \
  mingw-w64-x86_64-x264 \
  mingw-w64-x86_64-lame \
  mingw-w64-x86_64-libass \
  mingw-w64-x86_64-fribidi \
  mingw-w64-x86_64-harfbuzz \
  mingw-w64-x86_64-libunibreak \
  mingw-w64-x86_64-freetype \
  mingw-w64-x86_64-fontconfig \
  mingw-w64-x86_64-expat \
  mingw-w64-x86_64-zlib \
  mingw-w64-x86_64-gettext-runtime \
  mingw-w64-x86_64-pcre2 \
  mingw-w64-x86_64-graphite2 \
  mingw-w64-x86_64-brotli \
  mingw-w64-x86_64-mpg123 \
  mingw-w64-x86_64-libiconv \
  patch

# Record what actually landed. A failure is a mismatch between the toolchain and
# the packages, and the versions are the only way to tell that apart from a
# missing header in a log that is gone by the next morning.
log "installed versions"
pacman -Q mingw-w64-x86_64-gcc mingw-w64-x86_64-binutils mingw-w64-x86_64-libass \
  mingw-w64-x86_64-harfbuzz mingw-w64-x86_64-freetype mingw-w64-x86_64-fontconfig \
  mingw-w64-x86_64-glib2 mingw-w64-x86_64-x264 mingw-w64-x86_64-lame \
  mingw-w64-x86_64-zlib \
  mingw-w64-x86_64-gettext-runtime mingw-w64-x86_64-libiconv 2>&1 || true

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

log "apply source backports"
"$(dirname "$0")/apply-patches.sh" "$local_ffmpeg" win32

log "check the static pkg-config graph"
# ffmpeg only says "X not found using pkg-config" when any transitive
# `Requires.private` entry is missing, and the MSYS2 packaging split makes that
# easy to hit. Name what pkg-config actually resolves instead. Non-fatal:
# configure is still the authority, and the module names here must be the
# .pc names (`x264`), not ffmpeg's `--enable-libx264` spelling.
for pkg in libass harfbuzz fribidi freetype2 fontconfig libunibreak x264 zlib; do
  if version="$(pkg-config --modversion "$pkg" 2>/dev/null)"; then
    printf '  ok      %-12s %s\n' "$pkg" "$version"
  else
    printf '  MISSING %s\n' "$pkg"
  fi
done

log "resolve header directories"
# ffmpeg includes <ass/ass.h> and <fontconfig/fontconfig.h>, both reached through
# `-I${includedir}` in the respective .pc files. The pkgconf that MSYS2 builds
# treats its own `/mingw64/include` as a system directory and therefore never
# emits that flag, so configure's probe compiled a file whose first line was
# `#include <ass/ass.h>` with no way to find it:
#
#   fatal error: ass/ass.h: No such file or directory
#   ERROR: libass >= 0.11.0 not found using pkg-config
#
# The header was installed all along. Pass the directory explicitly instead of
# relying on pkgconf to repeat the prefix; it covers every flat package header
# (expat, fontconfig, libass) at once.
INC="$(pkg-config --variable=includedir libass)"
LIBDIR="$(pkg-config --variable=libdir libass)"
[ -n "$INC" ] || { echo "build-windows: libass.pc has no includedir" >&2; exit 1; }
[ -n "$LIBDIR" ] || { echo "build-windows: libass.pc has no libdir" >&2; exit 1; }
printf '  gcc        %s (%s)\n' "$MINGW_ROOT/bin/gcc" "$("$MINGW_ROOT/bin/gcc" -dumpmachine)"
printf '  includedir %s\n' "$INC"
printf '  libdir     %s\n' "$LIBDIR"
printf '  cflags     %s\n' "$(pkg-config --cflags --static libass)"
printf '  libs       %s\n' "$(pkg-config --libs --static libass)"

EXTRA_CFLAGS="-I$INC"
if [ ! -f "$INC/ass/ass.h" ]; then
  # Some packagings install the libass headers flat. Give ffmpeg the `ass/`
  # layout it asks for instead of dying on a packaging detail.
  if [ -f "$INC/ass.h" ] && [ -f "$INC/ass_types.h" ]; then
    mkdir -p "$WORK/shim/ass"
    cp "$INC/ass.h" "$INC/ass_types.h" "$WORK/shim/ass/"
    EXTRA_CFLAGS="$EXTRA_CFLAGS -I$WORK/shim"
    printf '  shim       %s (flat libass headers)\n' "$WORK/shim"
  else
    echo "build-windows: neither $INC/ass/ass.h nor a flat $INC/ass.h exists" >&2
    exit 1
  fi
fi

# ffmpeg 6.0 predates gcc 14, which turned several C diagnostics into errors by
# default. The other legs never see them (clang, and apt's gcc 11 on Linux), so
# downgrade them back to warnings rather than let a modern compiler stop a build
# that has always been valid C11.
EXTRA_CFLAGS="$EXTRA_CFLAGS -Wno-error=incompatible-pointer-types"
EXTRA_CFLAGS="$EXTRA_CFLAGS -Wno-error=implicit-function-declaration"
EXTRA_CFLAGS="$EXTRA_CFLAGS -Wno-error=implicit-int"
EXTRA_CFLAGS="$EXTRA_CFLAGS -Wno-error=int-conversion"
EXTRA_CFLAGS="$EXTRA_CFLAGS -Wno-error=return-mismatch"
EXTRA_CFLAGS="$EXTRA_CFLAGS -Wno-error=declaration-missing-parameter-type"

log "probe the static link ffmpeg will perform"
# configure turns any failed pkg-config probe into "libass >= 0.11.0 not found",
# with the real linker error buried in ffbuild/config.log — which is how a
# missing library looked like a missing library *version* twice. Reproduce the
# same compile and link once, up front, and print the command and error if it
# fails. This is the exact set of libraries `--enable-libx264
# --enable-libmp3lame --enable-libass --enable-libfreetype --enable-fontconfig`
# needs.
printf '  gcc        %s\n' "$("$MINGW_ROOT/bin/gcc" --version | head -n 1)"
printf '  ld         %s\n' "$("$MINGW_ROOT/bin/ld" --version | head -n 1)"
# make and ar are the two programs that see the whole object list, and the MSYS
# command-line truncation happens between them; log both, since neither survives
# in the runner after the job.
printf '  make       %s (%s)\n' "$(command -v make)" \
  "$(make --version 2>/dev/null | head -n 1)"
printf '  ar         %s (%s)\n' "$(command -v ar)" \
  "$("$MINGW_ROOT/bin/ar" --version 2>/dev/null | head -n 1)"
PROBE="$WORK/probe"
rm -rf "$PROBE"
mkdir -p "$PROBE"
cat > "$PROBE/probe.c" <<'PROBE_SOURCE'
#include <ass/ass.h>
#include <fontconfig/fontconfig.h>
#include <ft2build.h>
#include FT_FREETYPE_H
#include <lame/lame.h>
#include <x264.h>

int main(void) {
  ASS_Library *library = ass_library_init();
  ass_library_done(library);
  FcConfig *fc = FcInitLoadConfigAndFonts();
  FcConfigDestroy(fc);
  FT_Library ft;
  FT_Init_FreeType(&ft);
  FT_Done_FreeType(ft);
  x264_param_t param;
  x264_param_default(&param);
  lame_global_flags *lame = lame_init();
  lame_close(lame);
  return param.i_width;
}
PROBE_SOURCE
# `--static` is not optional: MSYS2's x264.pc marks the whole API
# `-DX264_API_IMPORTS` (dllimport) and cancels it with `-UX264_API_IMPORTS` in
# its `Cflags.private`, which pkgconf only emits in `--static` mode. Everything
# here links libx264.a, so without it every call becomes an `__imp_x264_*`
# reference a static archive cannot satisfy. The run log confirms it works:
# the probe's compile line carries `-UX264_API_IMPORTS` and no `-D`.
PROBE_CFLAGS="$(pkg-config --cflags --static libass fontconfig freetype2 x264)"
PROBE_LIBS="$(pkg-config --libs --static libass fontconfig freetype2 x264)"
# Static linking searches an archive only for symbols that are still undefined
# when ld reaches it, so every library a .pc file names under `Requires.private`
# has to come *after* the library that calls it. pkg-config output cannot
# express that for the two below, because ffmpeg does not use pkg-config for
# them, and `--extra-libs` is the one knob configure appends at the very end
# (`FFEXTRALIBS := $(LDLIBS…) $(EXTRALIBS-…) $(EXTRALIBS)`):
#
#   -lmpg123   MSYS2's libmp3lame.a contains mpglib_interface.o, which calls
#              mpg123_*; lame.pc declares that in `Requires.private`, but
#              ffmpeg enables libmp3lame with a bare `-lmp3lame` probe.
#   -lshlwapi  libmpg123.pc's own `Libs.private`.
#   -liconv    libintl.a calls libiconv/libiconv_open and intl.pc does not
#              repeat it; the -liconv that glib2 pulls in sits *earlier* on the
#              link line and is already consumed by the time libintl.a is read.
#   -lstdc++   libharfbuzz.a and libgraphite2.a are C++ and harfbuzz.pc does not
#              carry -lstdc++.
#   -lz        zlib is linked statically via pkg-config for ffmpeg's PNG/APNG
#              support; repeating it at the tail guarantees it resolves after
#              every archive that may call into it.
LINK_EXTRALIBS="-lmpg123 -lshlwapi -liconv -lstdc++ -lz"
# shellcheck disable=SC2086 # both strings are flag lists and must word-split
probe_static_link() {
  "$MINGW_ROOT/bin/gcc" -c $PROBE_CFLAGS -I"$INC" -o "$PROBE/probe.o" "$PROBE/probe.c" \
    && "$MINGW_ROOT/bin/gcc" -static -o "$PROBE/probe.exe" "$PROBE/probe.o" \
      $PROBE_LIBS -lmp3lame $LINK_EXTRALIBS
}
if ! probe_static_link; then
  {
    echo "build-windows: the static link ffmpeg needs does not work"
    echo "  compile: gcc -c $PROBE_CFLAGS -I$INC -o probe.o probe.c"
    echo "  link:    gcc -static -o probe.exe probe.o $PROBE_LIBS -lmp3lame $LINK_EXTRALIBS"
    echo "  pkg-config --libs --static libass: $(pkg-config --libs --static libass || true)"
  } >&2
  exit 1
fi
printf '  probe      linked %s\n' "$PROBE/probe.exe"

log "build ffmpeg $FFMPEG_VERSION"
(
  cd "$local_ffmpeg"
  # Scope the PATH change to the build. The image's second toolchain (C:/mingw64)
  # wins the `gcc` lookup otherwise, and its linker cannot see any of the static
  # archives that were just installed into $MINGW_ROOT.
  export PATH="$MINGW_ROOT/bin:$PATH"
  case "$(command -v gcc)" in
    "$MINGW_ROOT"/*) ;;
    *) echo "build-windows: gcc resolves to $(command -v gcc), not $MINGW_ROOT/bin/gcc" >&2
       exit 1 ;;
  esac
  # `--extra-libs` carries the libraries that pkg-config cannot order for us
  # (see LINK_EXTRALIBS above); configure appends it after every other library
  # in both its probes and the final link. `-L$LIBDIR` is redundant with a
  # same-tree toolchain but keeps the link working if pkgconf ever filters the
  # system libdir again.
  ./configure \
    --arch=x86_64 \
    --target-os=mingw32 \
    --pkg-config-flags=--static \
    --extra-cflags="$EXTRA_CFLAGS" \
    --extra-ldflags="-L$LIBDIR -static" \
    --extra-libs="$LINK_EXTRALIBS" \
    --enable-static --disable-shared \
    --disable-debug --disable-doc --disable-ffplay --disable-ffprobe \
    --disable-autodetect \
    --enable-gpl --enable-version3 \
    --enable-zlib \
    --enable-libx264 \
    --enable-libmp3lame \
    --enable-libass \
    --enable-libfreetype \
    --enable-fontconfig \
    || {
      echo "build-windows: ffmpeg configure failed; tail of ffbuild/config.log" >&2
      tail -n 160 ffbuild/config.log >&2 || true
      exit 1
    }
  make -j"$JOBS"
)

log "assert the archives hold every object"
# The MSYS runtime truncates a native program's command line at 8192 characters
# (patches/win32/0002 has the details). A truncated `ar` call that happens to
# cut between two members exits 0 and leaves an archive silently missing a few
# hundred objects — ffmpeg would still link, just without those codecs,
# demuxers and filters. Count the members against the objects on disk so that
# can never pass unnoticed.
archives_failed=0
for lib in libavutil libavcodec libavformat libavdevice libavfilter \
           libswresample libswscale; do
  archive="$local_ffmpeg/$lib/$lib.a"
  if [ ! -f "$archive" ]; then
    echo "build-windows: $archive missing" >&2
    archives_failed=1
    continue
  fi
  on_disk="$(find "$local_ffmpeg/$lib" -name '*.o' | wc -l | tr -d ' ')"
  in_archive="$("$MINGW_ROOT/bin/ar" t "$archive" | wc -l | tr -d ' ')"
  printf '  %-12s %4s objects on disk, %4s in archive\n' \
    "$lib" "$on_disk" "$in_archive"
  if [ "$on_disk" != "$in_archive" ]; then
    echo "build-windows: $archive holds $in_archive of $on_disk objects" >&2
    "$MINGW_ROOT/bin/ar" t "$archive" | sort > "$WORK/archive-$lib.txt"
    (cd "$local_ffmpeg" && find "$lib" -name '*.o' | sort) > "$WORK/disk-$lib.txt"
    echo "  first objects not in the archive:" >&2
    comm -13 "$WORK/archive-$lib.txt" "$WORK/disk-$lib.txt" | head -n 20 >&2
    archives_failed=1
  fi
done
[ "$archives_failed" -eq 0 ] || exit 1

BIN="$local_ffmpeg/ffmpeg.exe"
[ -f "$BIN" ] || { echo "build-windows: ffmpeg.exe missing" >&2; exit 1; }

log "package $KEY"
# The same-tree strip; a foreign one would still work, but nothing about this
# build should depend on which toolchain the image happens to expose.
"$MINGW_ROOT/bin/strip" "$BIN" || true
gzip -9 -n -c "$BIN" > "$OUT/ffmpeg-$KEY.gz"
# Same composition as the Unix legs: the GPLv3 text itself, then FFmpeg's notice.
{
  cat "$local_ffmpeg/COPYING.GPLv3"
  printf '\n'
  cat "$local_ffmpeg/LICENSE.md"
} > "$OUT/$KEY.LICENSE"

log "done: $OUT/ffmpeg-$KEY.gz"
