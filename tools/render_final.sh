#!/bin/bash
# The delivery render (HyperFrames pieces): 1080x1920, 60 fps, high-quality H.264. About 2-3 min for an 80 s video.
# Use: tools/render_final.sh motion/<topic>/<part> <name>   ->  <piece>/renders/<name>.mp4
# Do not draw at 4K and shrink: measured 2027-01-01, 5 to 6 times slower and no visible gain in the text.
set -euo pipefail
engine=$(cat "$(dirname "$0")/hyperframes-version")   # the one place the engine version is set
piece=$(cd "$1" && pwd); name=$2
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
mkdir -p "$piece/renders"; cd "$piece"
echo "hyperframes $engine"
npx --yes "hyperframes@$engine" render --sdr --fps 60 --crf 12 --keyframe-interval 2 -o "$tmp/final.mp4"
mv "$tmp/final.mp4" "renders/$name.mp4"   # the old file is replaced only when the new one is complete
ffprobe -v error -select_streams v -show_entries stream=width,height,r_frame_rate,nb_frames,bit_rate -of compact "renders/$name.mp4"
