#!/bin/zsh
# Regenerate the procedural scenes and music on macOS. The checked-in narration
# uses Tiny Voca and Tiny Voca RU. See THIRD-PARTY-NOTICES.md for credits.
set -eu
O="${1:-.}"
HERE="${0:A:h}"
mkdir -p "$O"
bash "$HERE/coast/render.sh"
cp "$HERE"/coast/editor/sample/clip-*.mp4 "$O/"
if [[ "${O:A}" != "$HERE/sample" ]]; then
	cp "$HERE"/sample/voice-*.m4a "$O/"
fi
# a slow two-chord pad with a soft pulse, faded in and out
ffmpeg -y -v error -f lavfi -i "aevalsrc='0.08*(sin(2*PI*220*t)+sin(2*PI*277.18*t)+sin(2*PI*329.63*t))*(0.6+0.4*sin(2*PI*2*t))*(lt(mod(t,4),2))+0.08*(sin(2*PI*196*t)+sin(2*PI*246.94*t)+sin(2*PI*293.66*t))*(0.6+0.4*sin(2*PI*2*t))*(gte(mod(t,4),2))|0.08*(sin(2*PI*220.5*t)+sin(2*PI*277.6*t)+sin(2*PI*330*t))*(0.6+0.4*sin(2*PI*2*t))*(lt(mod(t,4),2))+0.08*(sin(2*PI*196.4*t)+sin(2*PI*247.3*t)+sin(2*PI*294*t))*(0.6+0.4*sin(2*PI*2*t))*(gte(mod(t,4),2))':s=44100:d=12,afade=t=in:d=1.5,afade=t=out:st=10:d=2,lowpass=f=2500" -c:a aac -b:a 64k "$O/music.m4a"
