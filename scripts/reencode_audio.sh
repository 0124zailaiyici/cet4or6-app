#!/bin/bash
# Re-encode all MP3 files to 48kbps for WeChat compatibility
set -e

cd /opt/cet4/audio
mkdir -p ../audio_orig

for f in *.mp3 *.MP3; do
  [ -f "$f" ] || continue

  bitrate=$(ffprobe -v quiet -show_entries format=bit_rate -of csv=p=0 "$f" 2>/dev/null | head -1)
  size=$(stat -c%s "$f")
  size_mb=$((size / 1048576))

  echo "=== $f ==="
  echo "  size: ${size_mb}MB  bitrate: $((bitrate / 1000))kbps"

  if [ "$size_mb" -le 12 ]; then
    echo "  skip (already small)"
    continue
  fi

  mv "$f" "../audio_orig/$f"
  /opt/cet4/ffmpeg -y -i "../audio_orig/$f" -c:a libmp3lame -b:a 48k -ac 1 -ar 22050 "$f" 2>/dev/null
  new_size=$(stat -c%s "$f")
  new_mb=$((new_size / 1048576))
  echo "  done -> ${new_mb}MB"
done

echo "=== All done ==="
