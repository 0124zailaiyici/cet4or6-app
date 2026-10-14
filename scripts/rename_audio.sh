#!/bin/bash
# Rename audio files on server to match listening.ts naming convention
set -e
cd /opt/cet4/audio

# Map: old_name -> new_name
rename() {
  if [ -f "$1" ]; then
    echo "RENAME: $1 -> $2"
    mv "$1" "$2"
  else
    echo "SKIP: $1 not found"
  fi
}

rename "2018.06四级听力第1套.mp3"  "2018年06月四级听力第1套.mp3"
rename "2018.06四级听力第2套.mp3"  "2018年06月四级听力第2套.mp3"
rename "2020.07-CET4 听力.mp3"   "2020年07月四级听力第1套.mp3"
rename "2020年09月四级听力全1套.mp3" "2020年09月四级听力第1套.mp3"
rename "2021年6月四级听力第1套.mp3"  "2021年06月四级听力第1套.mp3"
rename "2021年6月四级听力第2套.mp3"  "2021年06月四级听力第2套.mp3"
rename "2021.12四级听力第1套.MP3"   "2021年12月四级听力第1套.mp3"
rename "2021.12四级听力第2套.MP3"   "2021年12月四级听力第2套.mp3"
rename "2022年06月四级听力（全1套）.mp3" "2022年06月四级听力第1套.mp3"
rename "2022.12四级真题第1套听力.mp3" "2022年12月四级听力第1套.mp3"
rename "2022.12四级真题第2套听力.mp3" "2022年12月四级听力第2套.mp3"
rename "2023年03月四级真题（3套相同）听力音频.mp3" "2023年03月四级听力第1套.mp3"
rename "2023.06四级真题第1套听力音频.mp3" "2023年06月四级听力第1套.mp3"
rename "2023.06四级真题第2套听力音频.mp3" "2023年06月四级听力第2套.mp3"
rename "2017.12四级听力第1套.mp3"   "2017年12月四级听力第1套.mp3"
rename "2017.12四级听力第2套.mp3"   "2017年12月四级听力第2套.mp3"
rename "2017年6月四级听力第1套.MP3"  "2017年06月四级听力第1套.mp3"
rename "2017年6月四级听力第2套.MP3"  "2017年06月四级听力第2套.mp3"
rename "2024年12月四级听力音频第1套.MP3" "2024年12月四级听力音频第1套.mp3"

echo "=== Done ==="
