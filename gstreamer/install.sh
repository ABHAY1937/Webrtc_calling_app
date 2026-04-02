#!/bin/bash
# ═══════════════════════════════════════════════════════════════
#  GStreamer Installation Script
#  Handles the version conflict seen on Ubuntu 20.04 + PPA
# ═══════════════════════════════════════════════════════════════

set -e

echo ""
echo "═══════════════════════════════════════════════"
echo "  Installing GStreamer + WebRTC plugins"
echo "═══════════════════════════════════════════════"
echo ""

# Detect GStreamer version already installed
INSTALLED=$(gst-launch-1.0 --version 2>/dev/null | grep -oP '\d+\.\d+\.\d+' | head -1 || echo "none")
echo "Current GStreamer version: $INSTALLED"

# ── If running Ubuntu 20.04 with version conflict (like you have) ──────────
# The savoury1 PPA has 1.24 but plugins-bad may be held at 1.20
# Solution: use the savoury1 PPA for ALL gstreamer packages together

if apt-cache policy gstreamer1.0-plugins-bad 2>/dev/null | grep -q "savoury1\|1.24"; then
  echo ""
  echo "Detected GStreamer 1.24 from savoury1 PPA — using PPA-specific install"
  echo ""
  
  # Add the PPA if not already added
  if ! grep -r "savoury1" /etc/apt/sources.list.d/ &>/dev/null; then
    sudo add-apt-repository ppa:savoury1/multimedia -y
  fi
  sudo add-apt-repository ppa:savoury1/gstreamer -y 2>/dev/null || true
  sudo apt update -qq

  # Install plugins-bad from savoury1 (matches 1.24)
  sudo apt install -y \
    gstreamer1.0-plugins-bad \
    gstreamer1.0-nice \
    gstreamer1.0-rtsp \
    libgstreamer-plugins-bad1.0-0 \
    --allow-downgrades 2>/dev/null || \
  sudo apt install -y -t focal \
    gstreamer1.0-plugins-bad \
    gstreamer1.0-nice || true

else
  echo "Standard install..."
  sudo apt update -qq
  sudo apt install -y \
    gstreamer1.0-tools \
    gstreamer1.0-plugins-base \
    gstreamer1.0-plugins-good \
    gstreamer1.0-plugins-bad \
    gstreamer1.0-plugins-ugly \
    gstreamer1.0-libav \
    gstreamer1.0-nice \
    gstreamer1.0-rtsp \
    libgstreamer1.0-dev \
    gir1.2-gst-plugins-bad-1.0
fi

# ── Python RTSP server support ─────────────────────────────────────────────
echo ""
echo "Installing Python GStreamer bindings (for RTSP bridge)..."
sudo apt install -y \
  python3-gi \
  python3-gst-1.0 \
  gir1.2-gstreamer-1.0 \
  gir1.2-gst-rtsp-server-1.0 \
  libgstrtspserver-1.0-dev 2>/dev/null || true

# ── Python OpenCV ──────────────────────────────────────────────────────────
echo ""
echo "Installing Python OpenCV (for computer vision)..."
pip install opencv-python numpy --quiet 2>/dev/null || \
pip3 install opencv-python numpy --quiet 2>/dev/null || true

# ── Verify ─────────────────────────────────────────────────────────────────
echo ""
echo "═══════════════════════════════════════════════"
echo "  Verification"
echo "═══════════════════════════════════════════════"

gst-launch-1.0 --version
echo ""

if gst-inspect-1.0 webrtcbin &>/dev/null; then
  echo "✅ webrtcbin  — OK"
else
  echo "❌ webrtcbin  — MISSING (recording/streaming won't work)"
fi

if gst-inspect-1.0 x264enc &>/dev/null; then
  echo "✅ x264enc    — OK (YouTube streaming ready)"
else
  echo "⚠️  x264enc    — missing (run: sudo apt install gstreamer1.0-plugins-ugly)"
fi

if gst-inspect-1.0 rtspserver &>/dev/null || python3 -c "import gi; gi.require_version('GstRtspServer','1.0')" &>/dev/null; then
  echo "✅ RTSP server — OK (computer vision bridge ready)"
else
  echo "⚠️  RTSP server — limited (RTSP bridge may need manual setup)"
fi

python3 -c "import cv2; print(f'✅ OpenCV {cv2.__version__} — OK')" 2>/dev/null || \
  echo "⚠️  OpenCV — run: pip install opencv-python"

echo ""
echo "Installation complete. Set GSTREAMER_ENABLED=true in .env"
echo ""
