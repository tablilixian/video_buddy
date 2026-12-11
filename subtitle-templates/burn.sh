#!/usr/bin/env bash
# 把 .ass 字幕烧制成硬字幕（画面内）。用法见 README.md
set -euo pipefail

INPUT="${1:?用法: ./burn.sh 输入视频 字幕.ass 输出视频 [CRF]}"
SUB="${2:?缺少 .ass 字幕文件}"
OUTPUT="${3:?缺少输出文件名}"
CRF="${4:-18}"

if [[ ! -f "$INPUT" ]]; then echo "找不到输入视频: $INPUT" >&2; exit 1; fi
if [[ ! -f "$SUB" ]]; then echo "找不到字幕: $SUB" >&2; exit 1; fi

# 关键：subtitles/ass filter 里的路径要转义（冒号、反斜杠、单引号）
esc() { printf '%s' "$1" | sed -e 's/\\/\\\\/g' -e 's/:/\\:/g' -e "s/'/\\'/g"; }
SUB_ESC="$(esc "$SUB")"

ffmpeg -y -i "$INPUT" \
  -vf "ass=${SUB_ESC}" \
  -c:v libx264 -preset medium -crf "$CRF" \
  -pix_fmt yuv420p \
  -c:a copy \
  -movflags +faststart \
  "$OUTPUT"

echo "完成: $OUTPUT"
