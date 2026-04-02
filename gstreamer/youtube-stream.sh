#!/bin/bash
# ═══════════════════════════════════════════════════════════════
#  youtube-stream.sh
#  Stream your WebRTC call LIVE to YouTube using GStreamer
# ═══════════════════════════════════════════════════════════════
#
#  HOW TO GET YOUR YOUTUBE STREAM KEY:
#  1. Go to https://studio.youtube.com
#  2. Click "Go Live" (top right)
#  3. Choose "Stream" tab
#  4. Copy the "Stream key" — looks like: xxxx-xxxx-xxxx-xxxx-xxxx
#
#  USAGE:
#    bash gstreamer/youtube-stream.sh YOUR_STREAM_KEY
#
#  WHAT HAPPENS:
#    GStreamer acts as a second WebRTC "browser" on your server.
#    It receives the video/audio from your call and pushes it
#    directly to YouTube's RTMP server in H.264/AAC format.
#
# ═══════════════════════════════════════════════════════════════

set -e

STREAM_KEY="$1"

if [ -z "$STREAM_KEY" ]; then
  echo ""
  echo "❌ Missing YouTube stream key"
  echo ""
  echo "Usage: bash gstreamer/youtube-stream.sh YOUR_STREAM_KEY"
  echo ""
  echo "Get your key at: https://studio.youtube.com → Go Live → Stream tab"
  exit 1
fi

RTMP_URL="rtmp://a.rtmp.youtube.com/live2/${STREAM_KEY}"

echo ""
echo "═══════════════════════════════════════════════"
echo "  📺  Starting YouTube Live Stream"
echo "═══════════════════════════════════════════════"
echo "  RTMP: $RTMP_URL"
echo "  Press Ctrl+C to stop"
echo "═══════════════════════════════════════════════"
echo ""

# Check GStreamer is available
if ! command -v gst-launch-1.0 &>/dev/null; then
  echo "❌ GStreamer not found. Run: bash gstreamer/install.sh"
  exit 1
fi

if ! gst-inspect-1.0 webrtcbin &>/dev/null; then
  echo "❌ webrtcbin plugin missing. Run: bash gstreamer/install.sh"
  exit 1
fi

# ── GStreamer pipeline ──────────────────────────────────────────────────────
# webrtcbin   → receives WebRTC stream from your browser call
# vp8dec      → decode VP8 video (what browsers send)
# x264enc     → re-encode to H.264 (what YouTube needs)
# opusdec     → decode Opus audio
# lamemp3enc  → re-encode to MP3 (inside FLV for RTMP)
# flvmux      → pack into FLV container (RTMP standard)
# rtmpsink    → push to YouTube
# ───────────────────────────────────────────────────────────────────────────
gst-launch-1.0 -e \
  webrtcbin name=recv bundle-policy=max-bundle \
    stun-server=stun://stun.l.google.com:19302 \
  \
  recv. ! queue ! rtpvp8depay ! vp8dec ! videoconvert \
    ! video/x-raw,format=I420 \
    ! x264enc tune=zerolatency bitrate=2500 speed-preset=ultrafast \
      key-int-max=60 \
    ! video/x-h264,profile=baseline ! h264parse \
    ! queue ! mux. \
  \
  recv. ! queue ! rtpopusdepay ! opusdec ! audioconvert \
    ! audioresample ! audio/x-raw,rate=44100,channels=2 \
    ! lamemp3enc bitrate=128 \
    ! queue ! mux. \
  \
  flvmux name=mux streamable=true \
    ! rtmpsink location="${RTMP_URL} live=1" sync=false

echo ""
echo "Stream ended."
