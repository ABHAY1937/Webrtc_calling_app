# 📡 WebRTC Video Call App

<div align="center">

![WebRTC Demo](webrtc.gif)

<br/>

[![Node.js](https://img.shields.io/badge/Node.js-18+-339933?style=flat-square&logo=node.js&logoColor=white)](https://nodejs.org)
[![Socket.io](https://img.shields.io/badge/Socket.io-4.6-010101?style=flat-square&logo=socket.io&logoColor=white)](https://socket.io)
[![WebRTC](https://img.shields.io/badge/WebRTC-Native-4285F4?style=flat-square&logo=googlechrome&logoColor=white)](https://webrtc.org)
[![GStreamer](https://img.shields.io/badge/GStreamer-1.24-FF6600?style=flat-square)](https://gstreamer.freedesktop.org)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg?style=flat-square)](LICENSE)

**Real-time peer-to-peer video calling in the browser — zero latency, no video servers**

[Quick Start](#-quick-start) · [YouTube Streaming](#-stream-to-youtube-live) · [Computer Vision](#-computer-vision--rtsp) · [Deploy](#-production-deployment)

</div>

---

## ✨ Features

- 🔗 **Room-based calling** — create a room, share a link, instant call
- 📹 **P2P video/audio** — direct browser-to-browser, server never touches your video
- 🌐 **Works anywhere** — built-in ngrok tunnel, no port forwarding needed
- 🔀 **Device switching** — change camera or mic mid-call without reconnecting
- 🖥 **Screen sharing** — share your screen with one click
- ⏺ **Recording** — record calls locally in the browser
- 📺 **YouTube Live** — stream your call live to YouTube via GStreamer
- 📡 **RTSP output** — expose call as RTSP for OpenCV, YOLO, FFmpeg
- 🤖 **Computer vision ready** — face detection, motion detection, YOLO support
- 🔒 **HTTPS** — self-signed certs included, Let's Encrypt for production
- 🛡 **Production hardened** — Helmet, rate limiting, Winston logging

---

## 🚀 Quick Start

```bash
git clone https://github.com/YOUR_USERNAME/webrtc-video-call.git
cd webrtc-video-call
npm install
npm start
```

Open **https://localhost:8181** in your browser. Accept the self-signed cert warning.

> **Camera access requires HTTPS or localhost.** HTTP on a remote IP will not work.

---

## 📞 Making a Call

```
Person A (You)                         Person B (Anyone, anywhere)
──────────────                         ──────────────────────────
1. Open the app
2. Click "Create Room"
3. Get room code: ABC123          →    4. Open the shared link
4. Click "Copy Link"              →       or enter code ABC123
5. Click "Start Call"                  5. App auto-joins → video starts!
```

The **Waiting for other person…** overlay disappears the moment they answer.  
The **🟢 connected** badge confirms the P2P connection is live.

---

## 🌐 Share with Anyone (ngrok Tunnel)

Without a public server, use the free ngrok tunnel to make your app accessible from anywhere.

**Step 1 — Install ngrok**
```bash
curl -sSL https://ngrok-agent.s3.amazonaws.com/ngrok.asc \
  | sudo tee /etc/apt/trusted.gpg.d/ngrok.asc >/dev/null
echo "deb https://ngrok-agent.s3.amazonaws.com buster main" \
  | sudo tee /etc/apt/sources.list.d/ngrok.list
sudo apt update && sudo apt install ngrok -y
```

**Step 2 — Get free token** at [dashboard.ngrok.com](https://dashboard.ngrok.com/get-started/your-authtoken)

**Step 3 — Add to `.env`**
```env
NGROK_AUTHTOKEN=your_token_here
```

**Step 4 — Start**
```bash
# Terminal 1
npm start

# Terminal 2
node tunnel.js
```

Output:
```
👉  https://chronoscopically-unemotioned-boris.ngrok-free.app
```

Share that URL. It works over any connection — mobile data, USB tethering, any network.

---

## 🏗 Architecture

```
Browser A ──WebRTC──┐
                    ├──► Signaling Server (Node.js + Socket.io, port 8181)
Browser B ──WebRTC──┘         │
                               ├── ngrok → public HTTPS URL
                               ├── GStreamer (optional) → YouTube / RTSP / record
                               └── REST API: /api/room  /api/iceconfig  /api/recordings

Browser A ◄══════════ Direct P2P video/audio (DTLS-SRTP encrypted) ══════════► Browser B
                       (Server never sees or touches your video)
```

### How WebRTC signaling works

```
CLIENT1 (Caller)              Signaling Server              CLIENT2 (Answerer)
     │                              │                              │
     │── getUserMedia() ────────────│                              │
     │── createOffer() ─────────────│                              │
     │── setLocalDescription() ─────│                              │
     │────────── newOffer ──────────►│                              │
     │                              │──── newOfferAwaiting ────────►│
     │                              │                    getUserMedia()
     │                              │                    createAnswer()
     │                              │◄──── newAnswer ──────────────│
     │◄────────── answerResponse ───│                              │
     │── setRemoteDescription() ────│                              │
     │◄════════════ ICE trickle both ways ══════════════════════════│
     │◄════════════════ P2P video/audio ════════════════════════════│
```

---

## 📺 Stream to YouTube Live

**Requires:** GStreamer with `webrtcbin` and `x264enc` plugins

```bash
# Install GStreamer
bash gstreamer/install.sh

# Enable in .env
GSTREAMER_ENABLED=true
RTMP_URL=rtmp://a.rtmp.youtube.com/live2/YOUR_STREAM_KEY
```

**Or stream manually:**
```bash
bash gstreamer/youtube-stream.sh YOUR_YOUTUBE_STREAM_KEY
```

**Get your stream key:**
1. Go to [YouTube Studio](https://studio.youtube.com)
2. Click **Go Live** → **Stream** tab
3. Copy the stream key

GStreamer receives your WebRTC call on the server, transcodes VP8→H264 and Opus→MP3, then pushes to YouTube's RTMP endpoint. No browser plugin needed.

---

## 📡 Computer Vision / RTSP

Expose your live WebRTC call as an RTSP stream that any tool can consume.

**Start the RTSP bridge:**
```bash
python3 gstreamer/rtsp_bridge.py
# → rtsp://localhost:8554/webrtc
```

**Connect OpenCV:**
```python
import cv2
cap = cv2.VideoCapture("rtsp://localhost:8554/webrtc")
while True:
    ret, frame = cap.read()
    cv2.imshow("Live", frame)
    if cv2.waitKey(1) == ord('q'): break
```

**Run the full CV demo (face detection + motion + optional YOLO):**
```bash
pip install opencv-python numpy
python3 scripts/opencv_consumer.py
```

```
Controls:
  q  →  quit
  s  →  save current frame to disk
  m  →  toggle motion detection
```

**Connect real RTSP IP cameras instead of WebRTC:**
```bash
# Works with any RTSP source — replace the URL
python3 scripts/opencv_consumer.py rtsp://admin:password@192.168.1.100:554/stream

# Common camera URLs:
# Hikvision:  rtsp://admin:pass@IP:554/Streaming/Channels/101
# Dahua:      rtsp://admin:pass@IP:554/cam/realmonitor?channel=1&subtype=0
# Reolink:    rtsp://admin:pass@IP:554/h264Preview_01_main
```

**Use YOLO for object detection:**
```bash
pip install ultralytics
# Then set USE_YOLO = True in scripts/opencv_consumer.py
python3 scripts/opencv_consumer.py
```

---

## 📁 Project Structure

```
webrtc-video-call/
│
├── server.js                   ← Signaling server (HTTPS, Socket.io, rate limiting)
├── tunnel.js                   ← ngrok tunnel manager
├── .env                        ← All configuration
├── package.json
│
├── gstreamer/
│   ├── pipeline.js             ← Node.js GStreamer recording/streaming
│   ├── install.sh              ← One-command GStreamer setup
│   ├── youtube-stream.sh       ← Stream call to YouTube Live
│   ├── rtsp-server.sh          ← Expose call as RTSP
│   └── rtsp_bridge.py          ← Python GStreamer RTSP server
│
├── scripts/
│   └── opencv_consumer.py      ← OpenCV + YOLO computer vision demo
│
├── certs/
│   ├── cert.key                ← TLS key (self-signed for dev)
│   └── cert.crt                ← TLS cert
│
├── recordings/                 ← Saved call recordings (auto-created)
├── logs/                       ← Server logs (auto-created)
│
└── public/
    ├── index.html              ← Lobby + call UI
    ├── scripts.js              ← Core WebRTC logic (offer/answer/ICE)
    ├── socketListeners.js      ← Socket.io event handlers
    ├── stunServers.js          ← ICE/STUN/TURN configuration
    └── styles.css              ← Dark theme UI
```

---

## ⚙️ Configuration (`.env`)

```env
# Server
PORT=8181
PASSWORD=x                        # Socket.io auth password

# Tunnel
NGROK_AUTHTOKEN=your_token        # Get free at ngrok.com
AUTO_TUNNEL=false                 # true = auto-start tunnel with server

# GStreamer
GSTREAMER_ENABLED=false           # true = record every call
RECORDINGS_DIR=./recordings       # where to save .webm files
RTMP_URL=                         # rtmp://a.rtmp.youtube.com/live2/KEY

# TURN server (for strict corporate NATs)
# TURN_URL=turn:yourdomain.com:3478
# TURN_USER=user
# TURN_PASS=password
```

---

## 🚀 Production Deployment

**On any Ubuntu VPS (DigitalOcean, Hetzner, AWS, etc.):**

```bash
# 1. Get a real SSL cert (required — camera needs HTTPS on non-localhost)
sudo apt install certbot
sudo certbot certonly --standalone -d yourdomain.com

# 2. Use the real cert
cp /etc/letsencrypt/live/yourdomain.com/privkey.pem certs/cert.key
cp /etc/letsencrypt/live/yourdomain.com/fullchain.pem certs/cert.crt

# 3. Open firewall port
sudo ufw allow 8181

# 4. Keep running after logout (PM2)
npm install -g pm2
pm2 start server.js --name webrtc
pm2 save && pm2 startup
```

**For strict NATs — install TURN server:**
```bash
sudo apt install coturn
# Configure /etc/turnserver.conf
# Add TURN_URL/TURN_USER/TURN_PASS to .env
```

---

## 🔌 Socket Events Reference

Based on [robertbunch/webrtcCourse](https://github.com/robertbunch/webrtcCourse)

| Event | Direction | Purpose |
|-------|-----------|---------|
| `newOffer` | Client→Server | Caller sends SDP offer |
| `newAnswer` *(with ack)* | Client→Server | Answerer sends answer, receives buffered ICE back |
| `sendIceCandidateToSignalingServer` | Client→Server | Trickle ICE candidate |
| `hangup` | Client→Server | End call, clean up |
| `availableOffers` | Server→Client | Existing offers sent on connect |
| `newOfferAwaiting` | Server→Client | New offer broadcast to all peers |
| `answerResponse` | Server→Client | Answer forwarded to caller |
| `receivedIceCandidateFromServer` | Server→Client | ICE candidate forwarded |
| `peerHungUp` | Server→Client | Remote peer ended the call |
| `onlineCount` | Server→Client | Live count of connected users |

---

## 🛠 Tech Stack

| Layer | Technology |
|-------|-----------|
| Signaling | Node.js, Express, Socket.io |
| WebRTC | Native browser RTCPeerConnection |
| NAT traversal | STUN (Google), optional TURN (Coturn) |
| Tunneling | ngrok |
| Media server | GStreamer (optional) |
| CV / AI | OpenCV, YOLOv8 (optional) |
| Security | Helmet, express-rate-limit |
| Logging | Winston |
| TLS | OpenSSL / Let's Encrypt |

---

## 📄 License

MIT — do whatever you want with it.

---

<div align="center">
Built with ❤️ based on <a href="https://github.com/robertbunch/webrtcCourse">robertbunch/webrtcCourse</a>
</div>
