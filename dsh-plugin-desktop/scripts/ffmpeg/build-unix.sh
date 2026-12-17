#!/usr/bin/env bash
#
# Build the bundled GPLv3 ffmpeg for macOS or Linux.
#
# The product ships one ffmpeg binary per platform. It must be GPLv3-compatible
# (`--enable-gpl --enable-version3`) and must never carry `--enable-nonfree`,
# because that flag makes the resulting binary unredistributable
# (see the FFmpeg LICENSE shipped beside every binary).
#
# Dependencies are compiled from pinned sources into a private prefix, then
# ffmpeg links them statically. Nothing from Homebrew or the distro may end up
# in the final binary except the C library, which `verify-artifact.mjs` checks
# and `assert_no_foreign_dylibs` enforces here.
#
# Usage:
#   ./build-unix.sh --key darwin-arm64 --out dist [--allow-unpinned]
#
# `--allow-unpinned` is the bootstrap escape hatch: it builds from the pinned
# *versions* but prints the SHA-256 of every downloaded archive instead of
# verifying it. Record those values in `sources.env` and the flag disappears
# from the workflow.

set -euo pipefail

FFMPEG_VERSION="${FFMPEG_VERSION:-6.0}"
X264_VERSION="${X264_VERSION:-stable}"
LAME_VERSION="${LAME_VERSION:-3.100}"
FREETYPE_VERSION="${FREETYPE_VERSION:-2.13.2}"
FRIBIDI_VERSION="${FRIBIDI_VERSION:-1.0.13}"
EXPAT_VERSION="${EXPAT_VERSION:-2.5.0}"
FONTCONFIG_VERSION="${FONTCONFIG_VERSION:-2.14.2}"
LIBASS_VERSION="${LIBASS_VERSION:-0.17.1}"
ZLIB_VERSION="${ZLIB_VERSION:-1.3.1}"

KEY=""
OUT=""
ALLOW_UNPINNED="${FFMPEG_ALLOW_UNPINNED:-0}"

while [ $# -gt 0 ]; do
  case "$1" in
    --key) KEY="$2"; shift 2 ;;
    --out) OUT="$2"; shift 2 ;;
    --allow-unpinned) ALLOW_UNPINNED=1; shift ;;
    *) echo "build-unix: unknown argument $1" >&2; exit 2 ;;
  esac
done

[ -n "$KEY" ] || { echo "build-unix: --key is required" >&2; exit 2; }
[ -n "$OUT" ] || { echo "build-unix: --out is required" >&2; exit 2; }

case "$KEY" in
  darwin-arm64) ARCH=arm64 ;;
  darwin-x64) ARCH=x86_64 ;;
  linux-x64) ARCH=x86_64 ;;
  *) echo "build-unix: $KEY is not a Unix target" >&2; exit 2 ;;
esac

case "$KEY" in
  darwin-*) OS=darwin ;;
  linux-*) OS=linux ;;
esac

WORK="${WORK:-$PWD/.ffmpeg-build}"
PREFIX="$WORK/prefix"
SRC="$WORK/src"
# Downloads live apart from the unpacked sources so CI can cache them without
# caching build output: a rerun after a mirror hiccup then costs nothing.
DL="$WORK/downloads"
mkdir -p "$SRC" "$PREFIX" "$OUT" "$DL"

JOBS="$(getconf _NPROCESSORS_ONLN 2>/dev/null || echo 4)"

# `PKG_CONFIG_PATH` only *prepends* to the default system path, so a
# brew- or apt-installed library would still be found and linked dynamically.
# `PKG_CONFIG_LIBDIR` *replaces* it, which is what a self-contained static build
# needs: everything resolvable at all must come from `$PREFIX`.
PKG_DIRS="$PREFIX/lib/pkgconfig:$PREFIX/lib64/pkgconfig"

# Extra configure arguments used only when cross-building the Intel slice on
# Apple silicon; empty on native builds so autoconf's defaults apply.
HOST_ARG=()

log() { printf '\n=== %s\n' "$1"; }

# Download one archive and verify it against `sources.env`.
#
# Extra arguments are fallback mirrors. That is not decoration: savannah and
# freedesktop return 5xx under load often enough that a single-URL fetch fails a
# whole CI run (the first real build died on a 504 from download.savannah.gnu.org).
# Each attempt writes `<dest>.part` and renames only after curl exits clean, so a
# truncated download is never mistaken for a cached archive on the next run.
#
# Without a pinned digest the build refuses to continue unless --allow-unpinned
# was passed, in which case the digest is printed for `sources.env`.
SOURCES_FILE="$(dirname "$0")/sources.env"
# shellcheck disable=SC1090
[ -f "$SOURCES_FILE" ] && . "$SOURCES_FILE"

fetch() {
  local name="$1" url="$2" dest="$3"
  shift 3
  local var="SHA256_$(echo "$name" | tr '[:lower:].-' '[:upper:]__')"
  local expected="${!var:-}"
  if [ ! -f "$dest" ]; then
    local mirror got=""
    for mirror in "$url" "$@"; do
      log "fetch $name"
      printf '  %s\n' "$mirror"
      # `--retry` already covers the transient class (5xx, timeouts, resets);
      # `--retry-all-errors` would also burn 50s on a genuine 404 such as a
      # mistyped version, which is exactly when a fast fallback is wanted.
      if curl -fsSL --retry 5 --retry-delay 10 \
        --connect-timeout 30 --max-time 900 "$mirror" -o "$dest.part"; then
        mv -f "$dest.part" "$dest"
        got="$mirror"
        break
      fi
      rm -f "$dest.part"
      echo "build-unix: $name download failed, trying next mirror" >&2
    done
    if [ -z "$got" ]; then
      echo "build-unix: every mirror failed for $name" >&2
      exit 1
    fi
  fi
  local actual
  actual="$(sha256sum_file "$dest")"
  if [ -n "$expected" ]; then
    if [ "$expected" != "$actual" ]; then
      echo "build-unix: $name checksum mismatch" >&2
      echo "  expected $expected" >&2
      echo "  received $actual" >&2
      exit 1
    fi
    return
  fi
  if [ "$ALLOW_UNPINNED" != "1" ]; then
    echo "build-unix: $name has no pinned digest in sources.env" >&2
    echo "  received $actual" >&2
    echo "  add SHA256_$(echo "$name" | tr '[:lower:].-' '[:upper:]__')=$actual to sources.env" >&2
    exit 1
  fi
  printf 'UNPINNED %-12s %s\n' "$name" "$actual"
  record_unpinned "$var" "$actual"
}

# Digests collected during a bootstrap run, echoed as a paste-ready block when
# the script exits. Hunting eight scattered `UNPINNED` lines in a few thousand
# lines of configure output is the least useful part of a failed build.
UNPINNED_KEYS=()
UNPINNED_VALUES=()

record_unpinned() {
  local key="$1" value="$2" seen
  for seen in "${UNPINNED_KEYS[@]+"${UNPINNED_KEYS[@]}"}"; do
    [ "$seen" = "$key" ] && return 0
  done
  UNPINNED_KEYS[${#UNPINNED_KEYS[@]}]="$key"
  UNPINNED_VALUES[${#UNPINNED_VALUES[@]}]="$value"
}

report_unpinned() {
  local i=0
  [ "${#UNPINNED_KEYS[@]}" -eq 0 ] && return 0
  printf '\n=== unpinned source digests — paste into sources.env\n'
  while [ "$i" -lt "${#UNPINNED_KEYS[@]}" ]; do
    printf '%s=%s\n' "${UNPINNED_KEYS[$i]}" "${UNPINNED_VALUES[$i]}"
    i=$((i + 1))
  done
}

trap report_unpinned EXIT

sha256sum_file() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | awk '{print $1}'
  else
    shasum -a 256 "$1" | awk '{print $1}'
  fi
}

# --- dependencies -----------------------------------------------------------

build_x264() {
  local dir="$SRC/x264"
  if [ ! -d "$dir" ]; then
    fetch x264 "https://code.videolan.org/videolan/x264/-/archive/$X264_VERSION/x264-$X264_VERSION.tar.gz" "$DL/x264.tar.gz"
    mkdir -p "$dir"
    tar -xf "$DL/x264.tar.gz" -C "$dir" --strip-components=1
  fi
  [ -f "$PREFIX/lib/libx264.a" ] && return
  log "build x264 $X264_VERSION"
  (
    cd "$dir"
    ./configure --prefix="$PREFIX" --enable-static --disable-shared \
      --disable-cli --enable-pic "${HOST_ARG[@]+"${HOST_ARG[@]}"}"
    make -j"$JOBS"
    make install
  )
}

build_lame() {
  local dir="$SRC/lame-$LAME_VERSION"
  if [ ! -d "$dir" ]; then
    fetch lame "https://downloads.sourceforge.net/project/lame/lame/$LAME_VERSION/lame-$LAME_VERSION.tar.gz" "$DL/lame.tar.gz" \
      "https://distfiles.macports.org/lame/lame-$LAME_VERSION.tar.gz"
    tar -xzf "$DL/lame.tar.gz" -C "$SRC"
  fi
  [ -f "$PREFIX/lib/libmp3lame.a" ] && return
  log "build lame $LAME_VERSION"
  (
    cd "$dir"
    ./configure --prefix="$PREFIX" --disable-shared --enable-static \
      --disable-frontend "${HOST_ARG[@]+"${HOST_ARG[@]}"}"
    make -j"$JOBS"
    make install
  )
}

build_expat() {
  local dir="$SRC/expat-$EXPAT_VERSION"
  if [ ! -d "$dir" ]; then
    fetch expat "https://github.com/libexpat/libexpat/releases/download/R_${EXPAT_VERSION//./_}/expat-$EXPAT_VERSION.tar.xz" "$DL/expat.tar.xz"
    tar -xf "$DL/expat.tar.xz" -C "$SRC"
  fi
  [ -f "$PREFIX/lib/libexpat.a" ] && return
  log "build expat $EXPAT_VERSION"
  (
    cd "$dir"
    ./configure --prefix="$PREFIX" --disable-shared --enable-static \
      --without-xmlwf --without-docbook "${HOST_ARG[@]+"${HOST_ARG[@]}"}"
    make -j"$JOBS"
    make install
  )
}

build_zlib() {
  local dir="$SRC/zlib-$ZLIB_VERSION"
  if [ ! -d "$dir" ]; then
    # zlib.net is the canonical source; the GitHub release asset is the same
    # tarball and serves as a fallback when zlib.net is slow or unreachable.
    fetch zlib "https://zlib.net/fossils/zlib-$ZLIB_VERSION.tar.gz" "$DL/zlib.tar.gz" \
      "https://github.com/madler/zlib/releases/download/v$ZLIB_VERSION/zlib-$ZLIB_VERSION.tar.gz"
    tar -xzf "$DL/zlib.tar.gz" -C "$SRC"
  fi
  [ -f "$PREFIX/lib/libz.a" ] && return
  log "build zlib $ZLIB_VERSION"
  (
    cd "$dir"
    # `--static` builds only libz.a. A shared libz in $PREFIX would win the
    # linker's `-L$PREFIX/lib -lz` lookup and turn into a foreign dylib that
    # `assert_no_foreign_runtime` rejects (and that would not exist on a user
    # machine anyway).
    ./configure --prefix="$PREFIX" --static
    make -j"$JOBS"
    make install
  )
  # zlib 1.3.1 installs zlib.pc itself; keep a deterministic fallback so a
  # tarball that stops shipping it still resolves under the isolated
  # PKG_CONFIG_LIBDIR instead of failing ffmpeg's configure.
  if [ ! -f "$PREFIX/lib/pkgconfig/zlib.pc" ]; then
    mkdir -p "$PREFIX/lib/pkgconfig"
    cat > "$PREFIX/lib/pkgconfig/zlib.pc" <<EOF
prefix=$PREFIX
exec_prefix=\${prefix}
libdir=\${exec_prefix}/lib
sharedlibdir=\${libdir}
includedir=\${prefix}/include

Name: zlib
Description: zlib compression library
Version: $ZLIB_VERSION

Requires:
Libs: -L\${libdir} -lz
Cflags: -I\${includedir}
EOF
  fi
}

build_freetype() {
  local dir="$SRC/freetype-$FREETYPE_VERSION"
  if [ ! -d "$dir" ]; then
    # savannah 5xx'd the first real build; both fallbacks serve the same tarball.
    fetch freetype "https://download.savannah.gnu.org/releases/freetype/freetype-$FREETYPE_VERSION.tar.xz" "$DL/freetype.tar.xz" \
      "https://downloads.sourceforge.net/project/freetype/freetype2/$FREETYPE_VERSION/freetype-$FREETYPE_VERSION.tar.xz" \
      "https://distfiles.macports.org/freetype/freetype-$FREETYPE_VERSION.tar.xz"
    tar -xf "$DL/freetype.tar.xz" -C "$SRC"
  fi
  [ -f "$PREFIX/lib/libfreetype.a" ] && return
  log "build freetype $FREETYPE_VERSION"
  (
    cd "$dir"
    # No zlib on purpose. `--with-zlib=yes` makes freetype2.pc carry
    # `Requires.private: zlib`, and pkgconf resolves private requirements even
    # for a plain --cflags query, so the isolated PKG_CONFIG_LIBDIR below turns
    # that into "Package 'zlib' ... not found" inside fontconfig's configure.
    # zlib only buys WOFF support, which nothing in this product opens; linking
    # the system libz.so would also break the no-foreign-dylib assertion.
    ./configure --prefix="$PREFIX" --disable-shared --enable-static \
      --with-brotli=no --with-bzip2=no --with-png=no --with-harfbuzz=no --with-zlib=no \
      "${HOST_ARG[@]+"${HOST_ARG[@]}"}"
    make -j"$JOBS"
    make install
  )
}

build_harfbuzz() {
  local dir="$SRC/harfbuzz-$HARFBUZZ_VERSION"
  if [ ! -d "$dir" ]; then
    fetch harfbuzz "https://github.com/harfbuzz/harfbuzz/releases/download/$HARFBUZZ_VERSION/harfbuzz-$HARFBUZZ_VERSION.tar.xz" "$DL/harfbuzz.tar.xz"
    tar -xf "$DL/harfbuzz.tar.xz" -C "$SRC"
  fi
  [ -f "$PREFIX/lib/libharfbuzz.a" ] && return
  log "build harfbuzz $HARFBUZZ_VERSION"
  (
    cd "$dir"
    # libass 0.17.1 makes harfbuzz mandatory: its `PKG_CHECK_MODULES(HARFBUZZ)`
    # has no if-not-found branch, and `ass_shaper.c` includes `hb-ft.h`, so the
    # freetype backend is the one piece that must stay enabled.
    #
    # Everything else is off deliberately. These options default to `auto`, and
    # meson resolves `auto` through plain pkg-config, which `PKG_CONFIG_LIBDIR`
    # also isolates — but a runner with a real glib/zlib/cairo would otherwise
    # get it linked in, and `hb-ft` plus the bundled Unicode tables is all libass
    # uses. `-Dutilities/-Dtests/-Ddocs` only cost build time.
    PKG_CONFIG_LIBDIR="$PKG_DIRS" \
    meson setup _build --prefix="$PREFIX" --libdir=lib \
      --buildtype=release --default-library=static \
      -Dfreetype=enabled \
      -Dglib=disabled -Dgobject=disabled -Dicu=disabled -Dcairo=disabled \
      -Dchafa=disabled -Dpng=disabled -Dzlib=disabled -Dgraphite2=disabled \
      -Dcoretext=disabled -Dgdi=disabled -Ddirectwrite=disabled \
      -Dfontations=disabled -Dharfrust=disabled -Dkbts=disabled -Dwasm=disabled \
      -Dsubset=disabled -Draster=disabled -Dvector=disabled -Dgpu=disabled \
      -Dgpu_demo=disabled \
      -Dintrospection=disabled -Ddocs=disabled -Dtests=disabled \
      -Dutilities=disabled -Dbenchmark=disabled
    ninja -C _build install
  )
}

build_fribidi() {
  local dir="$SRC/fribidi-$FRIBIDI_VERSION"
  if [ ! -d "$dir" ]; then
    fetch fribidi "https://github.com/fribidi/fribidi/releases/download/v$FRIBIDI_VERSION/fribidi-$FRIBIDI_VERSION.tar.xz" "$DL/fribidi.tar.xz" \
      "https://distfiles.macports.org/fribidi/fribidi-$FRIBIDI_VERSION.tar.xz"
    tar -xf "$DL/fribidi.tar.xz" -C "$SRC"
  fi
  [ -f "$PREFIX/lib/libfribidi.a" ] && return
  log "build fribidi $FRIBIDI_VERSION"
  (
    cd "$dir"
    # Meson defaults to `lib/x86_64-linux-gnu` on Debian/Ubuntu, which the
    # `$PREFIX/lib` search path below would never see (libass then reports
    # "Package requirements (fribidi >= 0.19.1) were not met").
    # Isolated search path here too: if meson finds the system glib it writes
    # `Requires.private: glib-2.0` into fribidi.pc, and libass then fails the
    # same way it just did for zlib.
    PKG_CONFIG_LIBDIR="$PKG_DIRS" \
    meson setup _build --prefix="$PREFIX" --libdir=lib --buildtype=release \
      --default-library=static -Ddocs=false -Dtests=false
    ninja -C _build install
  )
}

build_fontconfig() {
  local dir="$SRC/fontconfig-$FONTCONFIG_VERSION"
  if [ ! -d "$dir" ]; then
    fetch fontconfig "https://www.freedesktop.org/software/fontconfig/release/fontconfig-$FONTCONFIG_VERSION.tar.xz" "$DL/fontconfig.tar.xz" \
      "https://distfiles.macports.org/fontconfig/fontconfig-$FONTCONFIG_VERSION.tar.xz"
    tar -xf "$DL/fontconfig.tar.xz" -C "$SRC"
  fi
  [ -f "$PREFIX/lib/libfontconfig.a" ] && return
  log "build fontconfig $FONTCONFIG_VERSION"
  (
    cd "$dir"
    # No NLS, on purpose. On the Intel image clang searches /usr/local/include
    # by default, so configure finds Homebrew's gettext and enables translations:
    #
    #   checking for GNU gettext in libintl... yes
    #   checking how to link with libintl... -lintl -Wl,-framework -Wl,CoreFoundation
    #
    # fontconfig then compiles _libintl_dgettext into fccfg.o but never exports
    # `-lintl` in fontconfig.pc, so the static archive only fails much later,
    # when ffmpeg links it:
    #
    #   Undefined symbols for architecture x86_64: "_libintl_dgettext"
    #   ERROR: fontconfig not found using pkg-config
    #
    # Linking Homebrew's libintl.dylib would be worse than the build error: it
    # is exactly the foreign runtime the no-dylib assertion forbids. Nothing we
    # ship reads fontconfig's translated messages, so drop the dependency.
    PKG_CONFIG_LIBDIR="$PKG_DIRS" \
    ./configure --prefix="$PREFIX" --disable-shared --enable-static \
      --disable-docs --disable-nls --with-expat="$PREFIX" --with-arch="$ARCH" \
      "${HOST_ARG[@]+"${HOST_ARG[@]}"}"
    make -j"$JOBS"
    make install
  )
}

build_libunibreak() {
  local dir="$SRC/libunibreak-$LIBUNIBREAK_VERSION"
  if [ ! -d "$dir" ]; then
    # GitHub release assets are the only place this one is published.
    fetch libunibreak "https://github.com/adah1972/libunibreak/releases/download/libunibreak_${LIBUNIBREAK_VERSION//./_}/libunibreak-$LIBUNIBREAK_VERSION.tar.gz" "$DL/libunibreak.tar.gz"
    tar -xf "$DL/libunibreak.tar.gz" -C "$SRC"
  fi
  [ -f "$PREFIX/lib/libunibreak.a" ] && return
  log "build libunibreak $LIBUNIBREAK_VERSION"
  (
    cd "$dir"
    # The release tarball ships a generated `configure`; a git checkout does
    # not, so fall back to regenerating it rather than failing on a mirror that
    # serves the tagged tree.
    [ -x ./configure ] || autoreconf -fi
    ./configure --prefix="$PREFIX" --disable-shared --enable-static \
      "${HOST_ARG[@]+"${HOST_ARG[@]}"}"
    make -j"$JOBS"
    make install
  )
}

build_libass() {
  local dir="$SRC/libass-$LIBASS_VERSION"
  if [ ! -d "$dir" ]; then
    fetch libass "https://github.com/libass/libass/releases/download/$LIBASS_VERSION/libass-$LIBASS_VERSION.tar.xz" "$DL/libass.tar.xz"
    tar -xf "$DL/libass.tar.xz" -C "$SRC"
  fi
  [ -f "$PREFIX/lib/libass.a" ] && return
  log "build libass $LIBASS_VERSION"
  (
    cd "$dir"
    # libass 0.17.1 has no `--disable-harfbuzz` (it warns about unknown
    # options); isolation above is what keeps a system harfbuzz out. fontconfig
    # must stay *enabled*: the `ass` filter resolves font names through it.
    #
    # libunibreak is requested explicitly rather than left at its `check`
    # default. Without it libass wraps lines only at spaces, so a long Chinese
    # subtitle line overflows the frame instead of wrapping; with it, libass
    # would instead quietly drop to that same fallback if pkg-config ever
    # stopped finding the library. Windows already gets it through MSYS2's
    # mingw-w64-libass, so leaving it out here would also make the platforms
    # disagree.
    PKG_CONFIG_LIBDIR="$PKG_DIRS" \
    ./configure --prefix="$PREFIX" --disable-shared --enable-static \
      --enable-libunibreak "${HOST_ARG[@]+"${HOST_ARG[@]}"}"
    make -j"$JOBS"
    make install
  )
}

# --- ffmpeg -----------------------------------------------------------------

build_ffmpeg() {
  local dir="$SRC/ffmpeg-$FFMPEG_VERSION"
  if [ ! -d "$dir" ]; then
    fetch ffmpeg "https://ffmpeg.org/releases/ffmpeg-$FFMPEG_VERSION.tar.xz" "$DL/ffmpeg.tar.xz"
    tar -xf "$DL/ffmpeg.tar.xz" -C "$SRC"
  fi
  log "build ffmpeg $FFMPEG_VERSION"
  "$(dirname "$0")/apply-patches.sh" "$dir"
  (
    cd "$dir"
    export PKG_CONFIG_LIBDIR="$PKG_DIRS"
    ./configure \
      --prefix="$PREFIX" \
      --arch="$ARCH" \
      --target-os="$OS" \
      --pkg-config-flags=--static \
      --extra-cflags="-I$PREFIX/include" \
      --extra-ldflags="-L$PREFIX/lib" \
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
        # configure only ever prints "X not found using pkg-config"; the reason
        # (missing dependency in a `Requires` line, or a link error from a static
        # library) lives in ffbuild/config.log and would otherwise be lost with
        # the runner.
        echo "build-unix: ffmpeg configure failed; tail of ffbuild/config.log" >&2
        tail -n 80 ffbuild/config.log >&2 || true
        exit 1
      }
    make -j"$JOBS"
  )
}

# --- diagnostics ------------------------------------------------------------

# Print what pkg-config resolves for every library ffmpeg asks for, plus one
# real static link through fontconfig → freetype → expat.
#
# configure collapses every failure mode into "X not found using pkg-config":
# a missing `Requires` entry, a version mismatch, or a linker error from the
# static archives all look identical. The one build that died this way was on
# the Intel leg only, so the intent is to make the next failure self-explaining
# instead of costing another 10-minute run. Nothing here is fatal — configure
# stays the authority.
preflight_pkg_config() {
  log "pkg-config graph"
  local pkg version
  pc() { PKG_CONFIG_LIBDIR="$PKG_DIRS" pkg-config "$@"; }

  for pkg in x264 libass harfbuzz fribidi freetype2 fontconfig libunibreak zlib; do
    if version="$(pc --modversion "$pkg" 2>/dev/null)"; then
      printf '  ok      %-12s %-8s %s\n' "$pkg" "$version" \
        "$(pc --libs --static "$pkg" 2>/dev/null | tr -s ' \n' ' ')"
    else
      printf '  MISSING %s\n' "$pkg"
    fi
  done

  # Fatal, unlike the probes below. An archive in the prefix that references
  # libintl means some dependency detected Homebrew's gettext (it lives in
  # /usr/local/include, which clang searches by default on the Intel image) and
  # baked a dependency on that dylib into its .a without exporting `-lintl` in
  # its .pc. The failure then surfaces later and elsewhere, as ffmpeg's
  # "fontconfig not found using pkg-config". Name the archive here instead.
  local lib intl=0
  for lib in "$PREFIX"/lib/*.a; do
    # Mach-O prefixes symbols with an underscore, ELF does not.
    if nm -u "$lib" 2>/dev/null | grep -q 'libintl_dgettext'; then
      echo "  $lib still references libintl" >&2
      intl=1
    fi
  done
  [ "$intl" -eq 0 ] || {
    echo "build-unix: a prefix archive needs libintl; pass --disable-nls to whichever dependency pulled it in" >&2
    exit 1
  }

  local probe="$WORK/fc-smoke"
  printf '#include <fontconfig/fontconfig.h>\nint main(void) { return FcInit(); }\n' > "$probe.c"
  if ${CC:-cc} -I"$PREFIX/include" "$probe.c" -L"$PREFIX/lib" \
    $(pc --libs --static fontconfig) -o "$probe" 2> "$probe.err"; then
    echo "  static link through fontconfig: ok"
  else
    echo "  static link through fontconfig: FAILED" >&2
    sed 's/^/    /' "$probe.err" >&2
  fi
}

# --- packaging --------------------------------------------------------------

assert_no_foreign_runtime() {
  local bin="$1"
  log "assert no foreign runtime dependencies"
  if [ "$OS" = "darwin" ]; then
    # Anything from a package manager or our private prefix would break on a
    # user machine that never ran this build.
    local foreign
    foreign="$(otool -L "$bin" | tail -n +2 | awk '{print $1}' \
      | grep -Ev '^(/usr/lib/|/System/Library/)' || true)"
    if [ -n "$foreign" ]; then
      echo "build-unix: $bin links non-system libraries:" >&2
      echo "$foreign" >&2
      exit 1
    fi
  else
    # `ldd` prints the dynamic loader by absolute path
    # (`/lib64/ld-linux-x86-64.so.2`) and everything else by soname, so compare
    # basenames. Only the glibc family plus the compiler runtime may show up;
    # anything else means a static dependency was silently resolved from the
    # runner instead of `$PREFIX`. libstdc++ is deliberately not allowed:
    # harfbuzz is built with `-fno-exceptions -fno-rtti` precisely so that a C
    # linker can absorb it.
    #
    # Plain `sed` + `grep` rather than a `case` statement: bash 3.2 (macOS) has
    # a parser bug that rejects `case` inside a command substitution here.
    local foreign
    foreign="$(ldd "$bin" 2>/dev/null | awk '{print $1}' | sed 's#.*/##' \
      | grep -Ev '^(linux-vdso\.so|ld-linux.*\.so|libc\.so|libm\.so|libdl\.so|libpthread\.so|librt\.so|libgcc_s\.so|libatomic\.so)' \
      || true)"
    if [ -n "$foreign" ]; then
      echo "build-unix: $bin links unexpected shared libraries:" >&2
      echo "$foreign" >&2
      echo "--- ldd $bin" >&2
      ldd "$bin" >&2 || true
      exit 1
    fi
  fi
}

package_artifact() {
  local bin="$SRC/ffmpeg-$FFMPEG_VERSION/ffmpeg"
  [ -f "$bin" ] || { echo "build-unix: ffmpeg binary missing" >&2; exit 1; }

  if [ "$OS" = "darwin" ]; then
    strip -x "$bin"
  else
    strip --strip-unneeded "$bin"
  fi

  assert_no_foreign_runtime "$bin"

  log "package $KEY"
  # -n keeps the gzip header free of timestamps so the archive digest is stable
  # for identical binaries.
  gzip -9 -n -c "$bin" > "$OUT/ffmpeg-$KEY.gz"
  # A GPLv3 binary must travel with a copy of the license itself. FFmpeg's
  # LICENSE.md is only the notice: it explains which parts are GPL and points at
  # `COPYING.GPLv3` / `COPYING.LGPLv2.1`, which are separate files nobody ships
  # beside the binary. Put the license text first and the notice after it, so one
  # hash-pinned file carries both.
  {
    cat "$SRC/ffmpeg-$FFMPEG_VERSION/COPYING.GPLv3"
    printf '\n'
    cat "$SRC/ffmpeg-$FFMPEG_VERSION/LICENSE.md"
  } > "$OUT/$KEY.LICENSE"
}

case "$OS" in
  darwin)
    if [ "$ARCH" = "x86_64" ] && [ "$(uname -m)" = "arm64" ]; then
      # Cross-build the Intel slice on Apple silicon: clang targets x86_64 and
      # every configure test still runs through Rosetta.
      HOST_ARG=(--host=x86_64-apple-darwin)
      export CFLAGS="-arch x86_64"
      export LDFLAGS="-arch x86_64"
    elif [ "$ARCH" = "arm64" ] && [ "$(uname -m)" = "x86_64" ]; then
      HOST_ARG=(--host=arm64-apple-darwin)
      export CFLAGS="-arch arm64"
      export LDFLAGS="-arch arm64"
    fi
    ;;
  linux)
    ;;
esac

build_x264
build_lame
build_expat
build_zlib
build_freetype
build_harfbuzz
build_fribidi
build_fontconfig
build_libunibreak
build_libass
preflight_pkg_config
build_ffmpeg
package_artifact

log "done: $OUT/ffmpeg-$KEY.gz"
