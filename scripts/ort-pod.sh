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
rm -rf "$DEST" && mkdir -p "$DEST"
if [ -s "$ZIP" ]; then
  unzip -q "$ZIP" -d "$DEST"
else
  # Fallback: Microsoft's official NuGet package carries the same iOS library (for .NET iOS apps).
  NUPKG="$CACHE/onnxruntime-$ORT_VERSION.nupkg"
  [ -s "$NUPKG" ] || curl -fsSL --retry 5 --retry-delay 10 -o "$NUPKG" \
    "https://api.nuget.org/v3-flatcontainer/microsoft.ml.onnxruntime/$ORT_VERSION/microsoft.ml.onnxruntime.$ORT_VERSION.nupkg"
  WORK="$(mktemp -d)"
  unzip -q "$NUPKG" -d "$WORK/pkg"
  echo "iOS files in the NuGet package:"; find "$WORK/pkg" -ipath '*ios*' -maxdepth 4 | head -20
  XCZIP="$(find "$WORK/pkg" -ipath '*ios*' -name 'onnxruntime.xcframework.zip' | head -1)"
  if [ -n "$XCZIP" ]; then unzip -q "$XCZIP" -d "$DEST"; else
    XC="$(find "$WORK/pkg" -ipath '*ios*' -name 'onnxruntime.xcframework' -type d | head -1)"
    [ -n "$XC" ] || { echo "No iOS onnxruntime.xcframework in the NuGet package"; exit 1; }
    cp -R "$XC" "$DEST/"
  fi
  [ -d "$DEST/onnxruntime.xcframework" ] || { echo "Unexpected layout:"; find "$DEST" -maxdepth 3; exit 1; }
  mkdir -p "$DEST/Headers"
  find "$WORK/pkg" -path '*build/native/include/*' -name '*.h' -exec cp {} "$DEST/Headers/" \;
  find "$DEST/onnxruntime.xcframework" -path '*Headers/*.h' -exec cp -n {} "$DEST/Headers/" \; 2>/dev/null || true
  cp "$WORK/pkg/LICENSE"* "$DEST/LICENSE" 2>/dev/null || echo "MIT" > "$DEST/LICENSE"
  ls "$DEST/Headers" | head
fi
curl -fsSL "https://raw.githubusercontent.com/CocoaPods/Specs/master/Specs/3/a/a/onnxruntime-c/$ORT_VERSION/onnxruntime-c.podspec.json" \
  -o "$DEST/onnxruntime-c.podspec.json"
if find "$DEST/onnxruntime.xcframework" -name '*.a' | grep -q .; then STATIC=true; else STATIC=false; fi
python3 - "$DEST/onnxruntime-c.podspec.json" "$STATIC" <<'PY'
import json, sys
p, static = sys.argv[1], sys.argv[2] == 'true'
spec = json.load(open(p))
spec['static_framework'] = static
json.dump(spec, open(p, 'w'), indent=2)
print('static_framework =', static)
PY
ls "$DEST"

grep -q "pod 'onnxruntime-c'" ios/Podfile || \
  sed -i '' "/pod 'onnxruntime-react-native'/a\\
  pod 'onnxruntime-c', :path => './ort-c'
" ios/Podfile
grep -n "onnxruntime" ios/Podfile
