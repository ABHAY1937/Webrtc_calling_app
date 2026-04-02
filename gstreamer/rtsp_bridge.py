#!/usr/bin/env python3
"""
rtsp_bridge.py
==============
Creates a GStreamer RTSP server that bridges your WebRTC call to an RTSP URL.

RTSP URL exposed:  rtsp://localhost:8554/webrtc

Connect anything that reads RTSP:
  OpenCV:    cv2.VideoCapture("rtsp://localhost:8554/webrtc")
  VLC:       vlc rtsp://localhost:8554/webrtc
  FFmpeg:    ffmpeg -i rtsp://localhost:8554/webrtc output.mp4
  YOLO:      model.predict(source="rtsp://localhost:8554/webrtc")

INSTALL:
  sudo apt install -y python3-gi python3-gi-cairo gir1.2-gst-rtsp-server-1.0
  pip install PyGObject

RUN:
  python3 gstreamer/rtsp_bridge.py
"""

import sys
import gi

gi.require_version('Gst', '1.0')
gi.require_version('GstRtspServer', '1.0')
gi.require_version('GLib', '2.0')

from gi.repository import Gst, GstRtspServer, GLib

def main():
    port = sys.argv[1] if len(sys.argv) > 1 else "8554"
    path = sys.argv[2] if len(sys.argv) > 2 else "/webrtc"

    Gst.init(None)

    # ── RTSP server setup ──────────────────────────────────────────────────
    server = GstRtspServer.RTSPServer.new()
    server.set_service(port)

    # ── Media factory: defines what pipeline runs when a client connects ───
    # This pipeline:
    #   1. webrtcbin receives the browser's WebRTC stream (VP8 video, Opus audio)
    #   2. Decodes both
    #   3. Re-encodes to H264 (video) + AAC (audio)
    #   4. Muxes into MPEG-TS for RTSP transport
    factory = GstRtspServer.RTSPMediaFactory.new()
    factory.set_launch(
        "( "
        "webrtcbin name=recv bundle-policy=max-bundle "
        "  stun-server=stun://stun.l.google.com:19302 "
        # Video: VP8 → H264
        "recv. ! queue ! rtpvp8depay ! vp8dec ! videoconvert "
        "  ! x264enc tune=zerolatency bitrate=1000 speed-preset=ultrafast "
        "  ! rtph264pay name=pay0 pt=96 "
        # Audio: Opus → AAC  
        "recv. ! queue ! rtpopusdepay ! opusdec ! audioconvert ! audioresample "
        "  ! faac ! rtpmp4apay name=pay1 pt=97 "
        ")"
    )
    factory.set_shared(True)

    # Mount the stream at /webrtc
    mounts = server.get_mount_points()
    mounts.add_factory(path, factory)

    server.attach(None)

    print(f"\n{'═'*50}")
    print(f"  📡  RTSP Server running")
    print(f"{'═'*50}")
    print(f"  URL:  rtsp://localhost:{port}{path}")
    print(f"")
    print(f"  OpenCV:   cv2.VideoCapture('rtsp://localhost:{port}{path}')")
    print(f"  VLC:      vlc rtsp://localhost:{port}{path}")
    print(f"  FFmpeg:   ffmpeg -i rtsp://localhost:{port}{path} out.mp4")
    print(f"  YOLO:     model.predict(source='rtsp://localhost:{port}{path}')")
    print(f"{'═'*50}")
    print(f"  Ctrl+C to stop")
    print(f"{'═'*50}\n")

    loop = GLib.MainLoop()
    try:
        loop.run()
    except KeyboardInterrupt:
        print("\nRTSP server stopped.")

if __name__ == '__main__':
    main()
