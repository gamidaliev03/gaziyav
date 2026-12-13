#!/bin/bash
# Original Gaziyav coastal footage. Offline on a Mac with Apple Metal and FFmpeg.
set -euo pipefail
cd "$(dirname "$0")"
clang++ -O2 -fobjc-arc sea.mm -o sea -framework Metal -framework Foundation
mkdir -p editor/sample
encode(){
  local shot="$1" dimensions="$2" fps="$3" n="$4" rate="$5" crf="$6" path="$7"
  local duration
  duration=$(LC_ALL=C awk "BEGIN { printf \"%.9f\", $n / $fps }")
  ./sea "$shot" "${dimensions%x*}" "${dimensions#*x}" 0 "$n" "$fps" 3 |
    ffmpeg -y -nostdin -v error -filter_threads 1 -threads 1 \
      -f rawvideo -pix_fmt rgba -s "$dimensions" -r "$fps" -i pipe:0 \
      -f lavfi -i "anullsrc=r=$rate:cl=stereo" \
      -map 0:v:0 -map 1:a:0 -vf "setsar=1,fps=$fps" -t "$duration" \
      -c:v libx264 -preset slow -crf "$crf" -pix_fmt yuv420p -profile:v high \
      -threads:v 2 -x264-params "lookahead-threads=1" -movflags +faststart -r "$fps" \
      -c:a aac -b:a 32k -threads:a 1 -shortest "$path"
}
art(){
  local movie="$1" poster="$2" strip="$3"
  ffmpeg -y -nostdin -v error -threads 1 -filter_threads 1 -i "$movie" -frames:v 1 -c:v libwebp -q:v 90 -threads 1 "$poster"
  ffmpeg -y -nostdin -v error -threads 1 -filter_threads 1 -i "$movie" \
    -vf "fps=84/31,scale=144:80:flags=lanczos,tile=14x1" -frames:v 1 -c:v libwebp -q:v 83 -threads 1 "$strip"
}
for shot in 1 2 3; do
  encode "$shot" 1280x720 30 120 48000 30 "editor/sample/clip-$shot.mp4"
done
encode 0 864x480 24 124 32000 23 h3-sample.mp4
art h3-sample.mp4 h3-sample-poster.webp h3-timeline.webp
encode 4 864x480 24 124 32000 23 hero-coast.mp4
art hero-coast.mp4 hero-coast.webp hero-timeline.webp
