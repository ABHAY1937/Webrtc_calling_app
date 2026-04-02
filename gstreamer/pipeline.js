'use strict';
/**
 * gstreamer/pipeline.js
 * =====================
 * Server-side GStreamer integration for WebRTC recording, restreaming, and HLS.
 *
 * INSTALL GSTREAMER (Ubuntu/Debian — run install.sh or manually):
 * ────────────────────────────────────────────────────────────────
 *   sudo apt install -y \
 *     gstreamer1.0-tools \
 *     gstreamer1.0-plugins-base \
 *     gstreamer1.0-plugins-good \
 *     gstreamer1.0-plugins-bad \
 *     gstreamer1.0-plugins-ugly \
 *     gstreamer1.0-libav
 *
 *   gst-inspect-1.0 webrtcbin   # verify it's there
 *
 * HOW IT WORKS:
 * ─────────────
 * GStreamer's `webrtcbin` element is a full WebRTC peer — just like a browser.
 * It connects to YOUR signaling server (server.js) and exchanges SDP+ICE
 * exactly as CLIENT1/CLIENT2 do. No browser changes needed at all.
 *
 *   Browser ──WebRTC──▶ GStreamer ──▶ record to .webm / stream to RTMP / HLS
 *
 * ENABLE:
 *   Set GSTREAMER_ENABLED=true in .env
 *   Optionally set RTMP_URL=rtmp://live.twitch.tv/live/YOUR_KEY
 */

const { spawn, execSync } = require('child_process');
const path = require('path');
const fs   = require('fs');

/** The most recently started GStreamer process (for server.js to reference) */
let lastProcess = null;

// ── Availability check ─────────────────────────────────────────────────────
function isAvailable() {
  try {
    execSync('gst-inspect-1.0 webrtcbin', { stdio: 'pipe' });
    return true;
  } catch {
    return false;
  }
}

// ── Internal: spawn a pipeline and wire up logging ──────────────────────────
function _spawn(args, label) {
  const proc = spawn('gst-launch-1.0', ['-e', ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
  proc.stdout.on('data', d => process.stdout.write(`[GST:${label}] ${d}`));
  proc.stderr.on('data', d => {
    const s = d.toString();
    // Only show real errors, not GStreamer's normal verbose output
    if (s.includes('ERROR') || s.includes('WARNING')) {
      process.stderr.write(`[GST:${label}] ${s}`);
    }
  });
  proc.on('close', code => console.log(`[GST:${label}] Pipeline closed (exit ${code})`));
  lastProcess = proc;
  return proc;
}

// ── PIPELINE 1: Record to .webm ────────────────────────────────────────────
/**
 * Records the incoming WebRTC stream to a .webm file.
 * @param {string} outputPath  e.g. './recordings/call-123.webm'
 */
function startRecording(outputPath = './recordings/call.webm') {
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });

  // Pipeline:
  //   webrtcbin receives from browser via SDP/ICE
  //   → decode VP8 video + Opus audio
  //   → re-encode into WebM container
  //   → write to file
  const pipeline = [
    'webrtcbin', 'name=recv', 'bundle-policy=max-bundle',
    'stun-server=stun://stun.l.google.com:19302',

    // video path
    'recv.', '!', 'queue', '!', 'rtpvp8depay', '!', 'vp8dec',
    '!', 'videoconvert', '!', 'vp8enc', 'deadline=1',
    '!', 'queue', '!', 'mux.',

    // audio path
    'recv.', '!', 'queue', '!', 'rtpopusdepay', '!', 'opusdec',
    '!', 'audioconvert', '!', 'opusenc',
    '!', 'queue', '!', 'mux.',

    // mux to file
    `webmmux name=mux ! filesink location="${outputPath}"`,
  ];

  console.log(`[GStreamer] Recording → ${outputPath}`);
  return _spawn(pipeline, 'record');
}

// ── PIPELINE 2: RTMP restream (YouTube/Twitch/Facebook) ────────────────────
/**
 * Pushes the WebRTC stream to an RTMP endpoint.
 * @param {string} rtmpUrl  e.g. 'rtmp://live.twitch.tv/live/YOUR_KEY'
 */
function startRTMPRestream(rtmpUrl) {
  const pipeline = [
    'webrtcbin', 'name=recv', 'bundle-policy=max-bundle',
    'stun-server=stun://stun.l.google.com:19302',

    'recv.', '!', 'queue', '!', 'rtpvp8depay', '!', 'vp8dec',
    '!', 'videoconvert',
    '!', 'x264enc', 'tune=zerolatency', 'bitrate=2000', 'speed-preset=ultrafast',
    '!', 'video/x-h264,profile=baseline', '!', 'h264parse',
    '!', 'queue', '!', 'mux.',

    'recv.', '!', 'queue', '!', 'rtpopusdepay', '!', 'opusdec',
    '!', 'audioconvert', '!', 'audioresample',
    '!', 'audio/x-raw,rate=44100',
    '!', 'lamemp3enc', '!', 'queue', '!', 'mux.',

    `flvmux name=mux streamable=true ! rtmpsink location="${rtmpUrl}" sync=false`,
  ];

  console.log(`[GStreamer] RTMP stream → ${rtmpUrl}`);
  return _spawn(pipeline, 'rtmp');
}

// ── PIPELINE 3: HLS output (serve via nginx or Express) ────────────────────
/**
 * Generates HLS segments. After starting, serve hlsDir via static files.
 * Viewers access: http://yourserver/hls/stream.m3u8
 * @param {string} hlsDir  e.g. './public/hls'
 */
function startHLSOutput(hlsDir = './public/hls') {
  fs.mkdirSync(hlsDir, { recursive: true });

  const playlist = path.join(hlsDir, 'stream.m3u8');
  const segments = path.join(hlsDir, 'segment%05d.ts');

  const pipeline = [
    'webrtcbin', 'name=recv', 'bundle-policy=max-bundle',
    'stun-server=stun://stun.l.google.com:19302',

    'recv.', '!', 'queue', '!', 'rtpvp8depay', '!', 'vp8dec',
    '!', 'videoconvert',
    '!', 'x264enc', 'tune=zerolatency',
    '!', 'h264parse', '!', 'mux.',

    'recv.', '!', 'queue', '!', 'rtpopusdepay', '!', 'opusdec',
    '!', 'audioconvert', '!', 'aacenc', '!', 'mux.',

    `hlssink2 name=mux`,
    `playlist-location=${playlist}`,
    `location=${segments}`,
    'target-duration=2',
    'max-files=5',
  ];

  console.log(`[GStreamer] HLS output → ${playlist}`);
  return _spawn(pipeline, 'hls');
}

// ── PIPELINE 4: Test signal (colour bars + tone) ────────────────────────────
/**
 * Generates a test pattern and audio tone as a WebRTC source.
 * Useful to test your signaling pipeline without a real camera.
 */
function startTestSignal() {
  const pipeline = [
    'webrtcbin', 'name=send', 'bundle-policy=max-bundle',
    'stun-server=stun://stun.l.google.com:19302',

    'videotestsrc', 'is-live=true', 'pattern=ball',
    '!', 'videoconvert', '!', 'vp8enc', 'deadline=1', '!', 'rtpvp8pay',
    '!', 'application/x-rtp,media=video,encoding-name=VP8,payload=97',
    '!', 'send.sink_0',

    'audiotestsrc', 'is-live=true', 'wave=sine',
    '!', 'audioconvert', '!', 'opusenc', '!', 'rtpopuspay',
    '!', 'application/x-rtp,media=audio,encoding-name=OPUS,payload=96',
    '!', 'send.sink_1',
  ];

  console.log('[GStreamer] Test signal started (ball pattern + sine tone)');
  return _spawn(pipeline, 'test');
}

module.exports = {
  isAvailable,
  startRecording,
  startRTMPRestream,
  startHLSOutput,
  startTestSignal,
  get lastProcess() { return lastProcess; }
};
