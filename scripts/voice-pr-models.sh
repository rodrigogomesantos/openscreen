#!/usr/bin/env bash
set -euo pipefail
profile=scripts/voice-packaged-profile
mkdir -p "$profile"/{models/voice-treatment,recordings,appdata,localappdata}
curl -fLsS --retry 4 -o "$profile/models/voice-treatment/dpdfnet2_48khz_hr.onnx" "https://huggingface.co/AudioSRonnx/dpdfnet/resolve/e1b60686e2d6c7bdf2376bef189c670755d94a2c/dpdfnet2_48khz_hr.onnx"
if [[ "$(node -p 'process.platform + process.arch')" != win32arm64 ]]; then
  curl -fLsS --retry 4 -o "$profile/models/voice-treatment/sidon-v0.1-q8_0.gguf" "https://huggingface.co/cstr/Sidon-GGUF/resolve/c4003fa18e69df2b7baa5aa6c7d32c2d6b47da5b/sidon-v0.1-q8_0.gguf"
fi
video_encoder=(mpeg4)
case "$(node -p process.platform)" in
  win32) video_encoder=(libopenh264) ;;
  darwin) video_encoder=(h264_videotoolbox -allow_sw 1) ;;
esac
"$1" -hide_banner -loglevel error -y \
  -f lavfi -i 'color=c=gray:s=640x360:r=24' \
  -f lavfi -i 'sine=frequency=240:sample_rate=48000' \
  -t 9 -c:v "${video_encoder[@]}" -c:a aac "$profile/recordings/voice-fixture.mp4"
