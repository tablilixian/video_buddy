#!/usr/bin/env bash
# Apply the source backports in patches/ to an extracted ffmpeg tree.
#
# Usage: apply-patches.sh <ffmpeg-source-dir> [win32]
#
# `patches/*.patch` are applied on every leg; `patches/win32/*.patch` only when
# the second argument is `win32`. The tree is extracted from the pinned tarball,
# so the patches are the only difference between what ffmpeg.org publishes and
# what the artifacts are built from. They are listed in
# docs/legal/ffmpeg-source-offer.md; each one carries its own rationale and, for
# the code patches, the upstream commit it was taken from.
#
# Idempotent: the workflow caches $WORK, so a tree can already be patched when
# this runs. A reverse dry-run tells the two apart, and a patch that neither
# applies forward nor reverses is an error rather than a silently mixed build.
set -euo pipefail

dir="${1:?usage: apply-patches.sh <ffmpeg-source-dir> [win32]}"
platform="${2:-}"
here="$(cd "$(dirname "$0")" && pwd)"

command -v patch >/dev/null 2>&1 || {
  echo "apply-patches: patch(1) is not installed" >&2
  exit 1
}
[ -f "$dir/configure" ] || {
  echo "apply-patches: $dir does not look like an ffmpeg source tree" >&2
  exit 1
}

apply_set() {
  local set="$1" label="$2" patchfile name
  for patchfile in "$set"/*.patch; do
    [ -f "$patchfile" ] || continue
    name="$label$(basename "$patchfile")"
    if patch -p1 -d "$dir" -R --dry-run -s -f < "$patchfile" >/dev/null 2>&1; then
      printf '  patched    %s (already applied)\n' "$name"
      continue
    fi
    if ! patch -p1 -d "$dir" -s < "$patchfile"; then
      echo "apply-patches: cannot apply $name to $dir" >&2
      exit 1
    fi
    printf '  patched    %s\n' "$name"
  done
}

apply_set "$here/patches" ""

case "$platform" in
  "") ;;
  win32) apply_set "$here/patches/win32" "win32/" ;;
  *) echo "apply-patches: unknown platform '$platform'" >&2; exit 1 ;;
esac
