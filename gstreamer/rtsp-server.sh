#!/bin/bash
# ═══════════════════════════════════════════════════════════════
#  rtsp-server.sh
#  Expose your WebRTC call as an RTSP stream
#  → OpenCV, YOLO, FFmpeg, VLC can all connect to it
# ═══════════════════════════════════════════════════════════════
#
#  WHAT THIS DOES:
#    Creates an RTSP server at:  rtsp://localhost:8554/webrtc
#
#    Any tool that reads RTSP can now consume your WebRTC stream:
#      - OpenCV:   cv2.VideoCapture("rtsp://localhost:8554/webrtc")
#      - VLC:      vlc rtsp://localhost:8554/webrtc
#      - FFmpeg:   ffmpeg -i rtsp://localhost:8554/webrtc ...
#      - YOLO:     model.predict(source="rtsp://localhost:8554/webrtc")
#
#  REQUIRES:
#    pip install gst-rtsp-server   OR
#    sudo apt install gstreamer1.0-rtsp
#
#  USAGE:
#    bash gstreamer/rtsp-server.sh
#
# ═══════════════════════════════════════════════════════════════

set -e

RTSP_PORT="${RTSP_PORT:-8554}"
RTSP_PATH="${RTSP_PATH:-/webrtc}"

echo ""
echo "═══════════════════════════════════════════════"
echo "  📡  WebRTC → RTSP Bridge"
echo "═══════════════════════════════════════════════"
echo "  RTSP URL: rtsp://localhost:${RTSP_PORT}${RTSP_PATH}"
echo "  Connect OpenCV, VLC, YOLO, FFmpeg to that URL"
echo "  Press Ctrl+C to stop"
echo "═══════════════════════════════════════════════"
echo ""

if ! gst-inspect-1.0 rtspclientsink &>/dev/null && \
   ! gst-inspect-1.0 rtspsink &>/dev/null; then
  echo "Installing RTSP server plugin..."
  sudo apt install -y gstreamer1.0-rtsp libgstrtspserver-1.0-dev 2>/dev/null || true
fi

# ── Pipeline: WebRTC → decode → RTSP output ────────────────────────────────
# We use GStreamer's test RTSP server (gst-rtsp-server example)
# Falls back to writing raw frames if RTSP server isn't available

# Check if the python RTSP bridge is available
if command -v python3 &>/dev/null; then
  python3 "$(dirname "$0")/rtsp_bridge.py" "$RTSP_PORT" "$RTSP_PATH"
else
  # Fallback: pipe WebRTC frames to stdout (useful for piping to ffmpeg)
  echo "Using FFmpeg fallback — pipe to stdout"
  gst-launch-1.0 -e \
    webrtcbin name=recv bundle-policy=max-bundle \
      stun-server=stun://stun.l.google.com:19302 \
    recv. ! queue ! rtpvp8depay ! vp8dec \
      ! videoconvert ! video/x-raw,format=BGR \
      ! fdsink fd=1
fi
