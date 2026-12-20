#!/usr/bin/env bash
# ONNX Runtime's iOS library (the onnxruntime-c pod) downloads from download.onnxruntime.ai, which is often
# unreachable from build Macs. Fetch it ourselves (cached between builds, with retries and a second host),
# then point the Podfile at the local copy. Run after `expo prebuild`, before `pod install`.
set -euo pipefail
ORT_VERSION="${ORT_VERSION:-1.24.3}"
CACHE="${ORT_CACHE:-$HOME/ort-cache}"
ZIP="$CACHE/onnxruntime-c-$ORT_VERSION.zip"
DEST="ios/ort-c"
mkdir -p "$CACHE"

if [ ! -s "$ZIP" ]; then
  for url in \
    "https://download.onnxruntime.ai/pod-archive-onnxruntime-c-$ORT_VERSION.zip" \
    "https://onnxruntimepackages.z14.web.core.windows.net/pod-archive-onnxruntime-c-$ORT_VERSION.zip"; do
    for attempt in 1 2 3 4; do
      echo "Downloading $url (try $attempt)"
      if curl -fsSL --retry 3 --retry-delay 10 -o "$ZIP.part" "$url"; then mv "$ZIP.part" "$ZIP"; break 2; fi
      sleep 30
    done
  done
fi
[ -s "$ZIP" ] || { echo "Couldn't download the ONNX Runtime pod from any host"; exit 1; }

rm -rf "$DEST" && mkdir -p "$DEST"
unzip -q "$ZIP" -d "$DEST"
curl -fsSL "https://raw.githubusercontent.com/CocoaPods/Specs/master/Specs/3/a/a/onnxruntime-c/$ORT_VERSION/onnxruntime-c.podspec.json" \
  -o "$DEST/onnxruntime-c.podspec.json"
ls "$DEST"

grep -q "pod 'onnxruntime-c'" ios/Podfile || \
  sed -i '' "/pod 'onnxruntime-react-native'/a\\
  pod 'onnxruntime-c', :path => './ort-c'
" ios/Podfile
grep -n "onnxruntime" ios/Podfile
