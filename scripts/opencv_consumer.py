#!/usr/bin/env python3
"""
opencv_consumer.py
==================
Reads your live WebRTC stream via RTSP and runs computer vision on it.

Demonstrates:
  - Face detection (Haar cascade — no GPU needed)
  - YOLO object detection (if ultralytics installed)
  - Motion detection
  - Frame saving

REQUIRES:
  pip install opencv-python numpy

OPTIONAL (for YOLO):
  pip install ultralytics

USAGE:
  # 1. Start your WebRTC server:     npm start
  # 2. Start the RTSP bridge:        python3 gstreamer/rtsp_bridge.py
  # 3. Run this script:              python3 scripts/opencv_consumer.py

  # Or use a real RTSP IP camera instead:
  python3 scripts/opencv_consumer.py rtsp://192.168.1.100:554/stream

RTSP CAMERA BRANDS AND DEFAULT URLS:
  Hikvision:  rtsp://admin:password@IP:554/Streaming/Channels/101
  Dahua:      rtsp://admin:password@IP:554/cam/realmonitor?channel=1&subtype=0
  Reolink:    rtsp://admin:password@IP:554/h264Preview_01_main
  Amcrest:    rtsp://admin:password@IP:554/cam/realmonitor?channel=1&subtype=0
  Generic:    rtsp://user:pass@IP:554/stream1
"""

import cv2
import numpy as np
import sys
import time
import os
from datetime import datetime

# ── Config ──────────────────────────────────────────────────────────────────
RTSP_URL   = sys.argv[1] if len(sys.argv) > 1 else "rtsp://localhost:8554/webrtc"
SHOW_FPS   = True
SAVE_FRAMES = False          # set True to save detection frames to disk
SAVE_DIR   = "./recordings/frames"
USE_YOLO   = False           # set True if ultralytics is installed

# ── Load face detector (built into OpenCV — no download needed) ─────────────
face_cascade = cv2.CascadeClassifier(
    cv2.data.haarcascades + 'haarcascade_frontalface_default.xml'
)
eye_cascade = cv2.CascadeClassifier(
    cv2.data.haarcascades + 'haarcascade_eye.xml'
)

# ── Load YOLO if available ───────────────────────────────────────────────────
yolo_model = None
if USE_YOLO:
    try:
        from ultralytics import YOLO
        yolo_model = YOLO('yolov8n.pt')   # nano model — fast, downloads automatically
        print("[YOLO] YOLOv8 nano loaded")
    except ImportError:
        print("[YOLO] ultralytics not installed — pip install ultralytics")
        print("[YOLO] Falling back to face detection only")

# ── Motion detector state ────────────────────────────────────────────────────
prev_gray   = None
motion_thresh = 25

def detect_motion(frame, prev_frame):
    """Simple frame-difference motion detection."""
    if prev_frame is None:
        return frame, False
    gray     = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
    gray     = cv2.GaussianBlur(gray, (21, 21), 0)
    diff     = cv2.absdiff(prev_frame, gray)
    thresh   = cv2.threshold(diff, motion_thresh, 255, cv2.THRESH_BINARY)[1]
    thresh   = cv2.dilate(thresh, None, iterations=2)
    contours,_ = cv2.findContours(thresh, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    motion_detected = False
    for c in contours:
        if cv2.contourArea(c) < 500: continue
        (x, y, w, h) = cv2.boundingRect(c)
        cv2.rectangle(frame, (x, y), (x+w, y+h), (0, 255, 255), 1)
        motion_detected = True
    return gray, motion_detected

def draw_faces(frame):
    """Detect and draw face + eye bounding boxes."""
    gray   = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
    faces  = face_cascade.detectMultiScale(gray, 1.3, 5, minSize=(30, 30))
    for (x, y, w, h) in faces:
        cv2.rectangle(frame, (x, y), (x+w, y+h), (0, 255, 0), 2)
        cv2.putText(frame, 'Face', (x, y-8),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.5, (0, 255, 0), 1)
        # Detect eyes within the face region
        roi_gray  = gray[y:y+h, x:x+w]
        roi_color = frame[y:y+h, x:x+w]
        eyes = eye_cascade.detectMultiScale(roi_gray, 1.1, 3)
        for (ex, ey, ew, eh) in eyes:
            cv2.rectangle(roi_color, (ex, ey), (ex+ew, ey+eh), (255, 0, 0), 1)
    return len(faces)

def draw_yolo(frame):
    """Run YOLO detection and draw bounding boxes."""
    if yolo_model is None: return 0
    results = yolo_model(frame, verbose=False)[0]
    count   = 0
    for box in results.boxes:
        x1, y1, x2, y2 = map(int, box.xyxy[0])
        conf  = float(box.conf[0])
        label = results.names[int(box.cls[0])]
        if conf < 0.4: continue
        cv2.rectangle(frame, (x1, y1), (x2, y2), (255, 128, 0), 2)
        cv2.putText(frame, f'{label} {conf:.2f}',
                    (x1, y1-8), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (255, 128, 0), 1)
        count += 1
    return count

def main():
    global prev_gray

    print(f"\n{'═'*50}")
    print(f"  🎥  WebRTC OpenCV Consumer")
    print(f"{'═'*50}")
    print(f"  Source: {RTSP_URL}")
    print(f"  Face detection: ON")
    print(f"  Motion detection: ON")
    print(f"  YOLO: {'ON' if yolo_model else 'OFF (pip install ultralytics)'}")
    print(f"{'═'*50}")
    print(f"  Press 'q' to quit | 's' to save frame | 'm' toggle motion\n")

    if SAVE_FRAMES:
        os.makedirs(SAVE_DIR, exist_ok=True)

    cap = cv2.VideoCapture(RTSP_URL)

    # Buffer size — keep low for live streams
    cap.set(cv2.CAP_PROP_BUFFERSIZE, 1)

    if not cap.isOpened():
        print(f"❌ Cannot open stream: {RTSP_URL}")
        print("   Is the RTSP bridge running? python3 gstreamer/rtsp_bridge.py")
        sys.exit(1)

    show_motion = True
    fps_time    = time.time()
    frame_count = 0

    while True:
        ret, frame = cap.read()
        if not ret:
            print("Stream ended or connection lost — retrying...")
            time.sleep(1)
            cap = cv2.VideoCapture(RTSP_URL)
            continue

        frame_count += 1
        overlay = frame.copy()

        # ── Computer vision ──────────────────────────────────────────────
        face_count = draw_faces(overlay)

        if yolo_model:
            obj_count = draw_yolo(overlay)
        else:
            obj_count = 0

        if show_motion:
            prev_gray, motion = detect_motion(overlay, prev_gray)
            if motion:
                cv2.putText(overlay, 'MOTION', (10, 60),
                           cv2.FONT_HERSHEY_SIMPLEX, 0.7, (0, 255, 255), 2)
        else:
            prev_gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
            prev_gray = cv2.GaussianBlur(prev_gray, (21,21), 0)

        # ── FPS overlay ──────────────────────────────────────────────────
        if SHOW_FPS and frame_count % 10 == 0:
            elapsed = time.time() - fps_time
            fps     = 10 / elapsed if elapsed > 0 else 0
            fps_time = time.time()
            cv2.putText(overlay, f'FPS: {fps:.1f}', (10, 30),
                       cv2.FONT_HERSHEY_SIMPLEX, 0.6, (255,255,255), 1)

        # ── Status bar ───────────────────────────────────────────────────
        ts = datetime.now().strftime('%H:%M:%S')
        cv2.putText(overlay, f'{ts} | Faces:{face_count}',
                   (10, overlay.shape[0]-10),
                   cv2.FONT_HERSHEY_SIMPLEX, 0.5, (200,200,200), 1)

        cv2.imshow('WebRTC — Computer Vision', overlay)

        key = cv2.waitKey(1) & 0xFF
        if key == ord('q'):
            break
        elif key == ord('s'):
            fname = os.path.join(SAVE_DIR, f'frame_{int(time.time())}.jpg')
            cv2.imwrite(fname, overlay)
            print(f"Saved: {fname}")
        elif key == ord('m'):
            show_motion = not show_motion
            print(f"Motion detection: {'ON' if show_motion else 'OFF'}")

    cap.release()
    cv2.destroyAllWindows()
    print("Done.")

if __name__ == '__main__':
    main()
