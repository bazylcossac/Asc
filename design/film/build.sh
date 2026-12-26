#!/bin/sh
# Draws the film, makes its music and puts both into videos.
set -e
cd "$(dirname "$0")"
[ -d node_modules ] || npm install
node render.mjs film
[ "$(ls film | wc -l)" -eq 2304 ] || { echo "Frames are missing. Draw them with ONLY=from-until node render.mjs film"; exit 1; }
node music.mjs
ffmpeg -v error -y -f f32le -ar 48000 -ac 2 -i music.f32 -af "bass=g=-2:f=110,treble=g=6:f=4200:width_type=s:w=0.6,volume=-0.9dB,alimiter=limit=0.88:level=false" -ar 48000 -c:a pcm_f32le music.wav
ffmpeg -v error -y -framerate 60 -i film/%05d.jpg -i music.wav -vf "scale=in_range=pc:out_range=tv:in_color_matrix=bt601:out_color_matrix=bt709,format=yuv420p" -c:v libx264 -profile:v high -preset slow -crf 20 -g 120 -colorspace bt709 -color_primaries bt709 -color_trc bt709 -color_range tv -c:a aac -b:a 192k -movflags +faststart -t 38.4 ../../videos/asc-demo.mp4
ffmpeg -v error -y -framerate 60 -i film/%05d.jpg -vf "fps=12,scale=480:-1:flags=lanczos" -c:v libwebp_anim -quality 68 -compression_level 4 -loop 0 ../../videos/asc-demo.webp
