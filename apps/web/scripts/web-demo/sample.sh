#!/bin/zsh
# The browser editor’s example: three seascape 4 s clips (1280×720, 30 fps, H.264 + silent AAC), a voice line in each language
# (the Mac's own voices) and a soft music bed (sines). Nothing downloaded, nothing of anyone's.
set -e
O="${1:-.}"
V=(-c:v libx264 -preset slow -crf 30 -pix_fmt yuv420p -profile:v high -movflags +faststart -r 30)
A=(-f lavfi -i anullsrc=r=48000:cl=stereo -c:a aac -b:a 32k -shortest)
ASSETS="${0:A:h:h:h:h:h}/assets/showcase"
# Three angles using only the two examples distributed with Gaziyav.
for n in 1 2 3; do
	source_clip="$ASSETS/minimax-h3-wavespeed.mp4"
	cut="scale=1280:720:force_original_aspect_ratio=increase,crop=1280:720"
	[[ $n == 2 ]] && source_clip="$ASSETS/minimax-h3-modal.mp4"
	[[ $n == 3 ]] && cut="crop=520:292:120:42,scale=1280:720"
	ffmpeg -y -v error -i "$source_clip" $A -map 0:v:0 -map 1:a:0 -vf "$cut,setsar=1,fps=30" -t 4 $V "$O/clip-$n.mp4"
done
say -v Samantha -o /tmp/gzdemo-en.aiff "Hi! This is Gaziyav, running right in your browser. Cut me, trim me, add a title."
say -v Milena -o /tmp/gzdemo-ru.aiff "Привет! Это Газияв, прямо в вашем браузере. Режьте, подрезайте, добавьте титр."
ffmpeg -y -v error -i /tmp/gzdemo-en.aiff -ac 1 -ar 44100 -c:a aac -b:a 48k "$O/voice-en.m4a"
ffmpeg -y -v error -i /tmp/gzdemo-ru.aiff -ac 1 -ar 44100 -c:a aac -b:a 48k "$O/voice-ru.m4a"
rm -f /tmp/gzdemo-en.aiff /tmp/gzdemo-ru.aiff
# a slow two-chord pad with a soft pulse, faded in and out
ffmpeg -y -v error -f lavfi -i "aevalsrc='0.08*(sin(2*PI*220*t)+sin(2*PI*277.18*t)+sin(2*PI*329.63*t))*(0.6+0.4*sin(2*PI*2*t))*(lt(mod(t,4),2))+0.08*(sin(2*PI*196*t)+sin(2*PI*246.94*t)+sin(2*PI*293.66*t))*(0.6+0.4*sin(2*PI*2*t))*(gte(mod(t,4),2))|0.08*(sin(2*PI*220.5*t)+sin(2*PI*277.6*t)+sin(2*PI*330*t))*(0.6+0.4*sin(2*PI*2*t))*(lt(mod(t,4),2))+0.08*(sin(2*PI*196.4*t)+sin(2*PI*247.3*t)+sin(2*PI*294*t))*(0.6+0.4*sin(2*PI*2*t))*(gte(mod(t,4),2))':s=44100:d=12,afade=t=in:d=1.5,afade=t=out:st=10:d=2,lowpass=f=2500" -c:a aac -b:a 64k "$O/music.m4a"
