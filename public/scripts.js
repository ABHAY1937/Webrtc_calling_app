/**
 * scripts.js
 * ==========
 * Core WebRTC logic — faithfully based on robertbunch/webrtcCourse
 * signalingPeerConnection/scripts.js
 *
 * Original functions preserved exactly:
 *   call(), answerOffer(), addAnswer(), fetchUserMedia(),
 *   createPeerConnection(), addNewIceCandidate()
 *
 * Added on top:
 *   - Audio/video mute toggles
 *   - Camera / mic / audio-output device switching (replaceTrack)
 *   - Screen share (getDisplayMedia)
 *   - MediaRecorder recording + playback
 *   - Hang up (local + remote notify)
 *   - Status log helper
 *   - GStreamer-ready hooks (commented)
 */

// ── Identity (same random username scheme as repo) ──────────────────────────
const userName = 'User-' + Math.floor(Math.random() * 100000);
const password = 'x'; // repo uses password "x"
// Note: #user-name is set by the lobby in index.html after room is entered

// ── Room state (written by lobby logic in index.html) ────────────────────────
// currentRoomCode and isCallerRole are declared in socketListeners.js
// and are available globally across all scripts

// ── Socket connection ─────────────────────────────────────────────────────────
// On ngrok: location.host is already the right host (port 443 via tunnel)
// On localhost: need to specify :8181
const proto = location.protocol === 'https:' ? 'https' : 'http';
const isExternal = location.hostname !== 'localhost' && location.hostname !== '127.0.0.1';
const socketUrl  = isExternal
  ? `${proto}://${location.host}`
  : `${proto}://${location.hostname}:8181`;
const socket = io.connect(socketUrl, {
  auth: { userName, password }
});

// ── DOM refs ────────────────────────────────────────────────────────────────
const localVideoEl  = document.querySelector('#local-video');
const remoteVideoEl = document.querySelector('#remote-video');

// ── State vars (same names as repo) ─────────────────────────────────────────
let localStream;       // holds the local MediaStream
let remoteStream;      // holds the remote MediaStream
let peerConnection;    // the RTCPeerConnection between the two clients
let didIOffer = false; // tracks whether this tab created the offer

// peerConfiguration is loaded from stunServers.js (same as repo)

// ── Extra state ─────────────────────────────────────────────────────────────
let screenStream      = null; // getDisplayMedia stream for screen share
let mediaRecorder     = null; // MediaRecorder instance
let recordedBlobs     = [];   // collected recording chunks

// ────────────────────────────────────────────────────────────────────────────
// CORE WEBRTC FUNCTIONS  (repo originals, comments preserved)
// ────────────────────────────────────────────────────────────────────────────

/**
 * call() — CLIENT1 / Caller / Offerer
 * Step 1-9 from repo's taskList.txt
 */
const call = async e => {
  await fetchUserMedia();
  await createPeerConnection();

  try {
    log('Creating offer…');
    const offer = await peerConnection.createOffer();
    log('Offer created — setting local description');
    peerConnection.setLocalDescription(offer);
    didIOffer = true;
    socket.emit('newOffer', offer, currentRoomCode); // send offer + room code to signaling server
    showWaiting(true);
    setButtons('calling');
  } catch (err) {
    log('Error creating offer: ' + err, 'error');
    console.error(err);
  }
};

/**
 * answerOffer() — CLIENT2 / Answerer
 * Steps 12-20 from taskList.txt
 * Called when a user clicks one of the injected answer buttons.
 */
const answerOffer = async offerObj => {
  await fetchUserMedia();
  await createPeerConnection(offerObj);

  const answer = await peerConnection.createAnswer({});
  await peerConnection.setLocalDescription(answer); // CLIENT2 sets its local desc to its answer
  log('Answer created — sending to signaling server');

  offerObj.answer = answer;
  // emitWithAck: server sends back ICE candidates it already has for this offer
  const offerIceCandidates = await socket.emitWithAck('newAnswer', offerObj);
  offerIceCandidates.forEach(c => {
    peerConnection.addIceCandidate(c);
    log('Added buffered ICE candidate');
  });

  setButtons('incall');
  updateRemoteLabel(offerObj.offererUserName);
};

/**
 * addAnswer() — called by socketListeners when CLIENT1 receives answerResponse
 * CLIENT1 now sets the remote description (the answer from CLIENT2)
 */
const addAnswer = async offerObj => {
  await peerConnection.setRemoteDescription(offerObj.answer);
  log('Remote description (answer) set — P2P negotiation complete');
  setButtons('incall');
};

/**
 * fetchUserMedia() — get camera + mic
 * Repo uses { video: true, audio: true }
 * We add constraint options for resolution and device switching support.
 */
const fetchUserMedia = () => {
  return new Promise(async (resolve, reject) => {
    try {
      const videoDeviceId = document.querySelector('#video-input').value;
      const audioDeviceId = document.querySelector('#audio-input').value;

      const constraints = {
        video: videoDeviceId
          ? { deviceId: { exact: videoDeviceId }, width: { ideal: 1280 }, height: { ideal: 720 } }
          : { width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: audioDeviceId
          ? { deviceId: { exact: audioDeviceId }, echoCancellation: true, noiseSuppression: true }
          : { echoCancellation: true, noiseSuppression: true }
      };

      localStream = await navigator.mediaDevices.getUserMedia(constraints);
      localVideoEl.srcObject = localStream;
      log('Local stream ready (' + localStream.getTracks().map(t => t.kind).join(', ') + ')');

      // Populate device dropdowns now that permission is granted
      await enumerateDevices();
      resolve();
    } catch (err) {
      log('getUserMedia failed: ' + err.message, 'error');
      reject(err);
    }
  });
};

/**
 * createPeerConnection() — repo core function
 * Creates RTCPeerConnection, attaches local tracks, wires events.
 * @param {object} offerObj — pass only when CLIENT2 is answering
 */
const createPeerConnection = offerObj => {
  return new Promise(async (resolve, reject) => {
    // RTCPeerConnection with STUN servers (from stunServers.js, same as repo)
    peerConnection = new RTCPeerConnection(peerConfiguration);
    remoteStream   = new MediaStream();
    remoteVideoEl.srcObject = remoteStream;

    // Add local tracks so they will be sent once connection is established
    localStream.getTracks().forEach(track => {
      peerConnection.addTrack(track, localStream);
    });

    // Signaling state changes (repo logs these)
    peerConnection.addEventListener('signalingstatechange', event => {
      log('Signaling state: ' + peerConnection.signalingState);
    });

    // ICE candidate found — send to signaling server
    peerConnection.addEventListener('icecandidate', e => {
      if (e.candidate) {
        log('ICE candidate found → sending to server');
        socket.emit('sendIceCandidateToSignalingServer', {
          iceCandidate: e.candidate,
          iceUserName:  userName,
          didIOffer,
        });
      }
    });

    // ICE connection state — update the badge in the UI
    peerConnection.addEventListener('iceconnectionstatechange', () => {
      const state = peerConnection.iceConnectionState;
      log('ICE connection state: ' + state);
      setConnBadge(state);
      if (state === 'failed') {
        log('ICE failed — attempting restart', 'warn');
        peerConnection.restartIce();
      }
    });

    // Remote track arrived — add to remoteStream
    peerConnection.addEventListener('track', e => {
      log('Remote track received: ' + e.track.kind);
      const stream = e.streams && e.streams[0];
      if (stream) {
        stream.getTracks().forEach(track => remoteStream.addTrack(track));
      } else {
        remoteStream.addTrack(e.track);
      }
      // Re-assign srcObject and force play so video always shows
      remoteVideoEl.srcObject = remoteStream;
      remoteVideoEl.play().catch(() => {});
      // Enable recording and screen share buttons once we have a call
      enableCallButtons(true);
    });

    if (offerObj) {
      // CLIENT2 path: set the remote description to the offer before resolving
      await peerConnection.setRemoteDescription(offerObj.offer);
      log('Remote description (offer) set');
    }
    resolve();
  });
};

/**
 * addNewIceCandidate() — called by socketListeners when server forwards ICE
 * (repo function, unchanged)
 */
const addNewIceCandidate = iceCandidate => {
  peerConnection.addIceCandidate(iceCandidate);
  log('ICE candidate added');
};

// ────────────────────────────────────────────────────────────────────────────
// HANG UP
// ────────────────────────────────────────────────────────────────────────────

const hangup = () => {
  if (peerConnection) {
    peerConnection.close();
    peerConnection = null;
  }
  if (localStream) {
    localStream.getTracks().forEach(t => t.stop());
    localStream = null;
  }
  if (screenStream) {
    screenStream.getTracks().forEach(t => t.stop());
    screenStream = null;
  }
  localVideoEl.srcObject  = null;
  remoteVideoEl.srcObject = null;
  didIOffer = false;
  showWaiting(false);
  setButtons('idle');
  enableCallButtons(false);
  setConnBadge('closed');
  socket.emit('hangup');
  log('Call ended');
};

// Alias used by socketListeners.js when remote peer hangs up
const doHangUp = hangup;

// ────────────────────────────────────────────────────────────────────────────
// DEVICE ENUMERATION  (from repo's gumPlayground/inputOutput.js)
// ────────────────────────────────────────────────────────────────────────────

const enumerateDevices = async () => {
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const videoSel  = document.querySelector('#video-input');
    const audioSel  = document.querySelector('#audio-input');
    const outputSel = document.querySelector('#audio-output');

    // Remember selections
    const prevVideo  = videoSel.value;
    const prevAudio  = audioSel.value;
    const prevOutput = outputSel.value;

    videoSel.innerHTML = audioSel.innerHTML = outputSel.innerHTML = '';

    devices.forEach((d, i) => {
      const opt   = document.createElement('option');
      opt.value   = d.deviceId;
      opt.text    = d.label || `Device ${i + 1}`;
      if (d.kind === 'videoinput')  videoSel.appendChild(opt);
      if (d.kind === 'audioinput')  audioSel.appendChild(opt);
      if (d.kind === 'audiooutput') outputSel.appendChild(opt);
    });

    // Restore previous selections if still available
    if (prevVideo)  videoSel.value  = prevVideo;
    if (prevAudio)  audioSel.value  = prevAudio;
    if (prevOutput) outputSel.value = prevOutput;
  } catch (err) {
    log('enumerateDevices failed: ' + err.message, 'error');
  }
};

// ────────────────────────────────────────────────────────────────────────────
// DEVICE SWITCHING  (replaceTrack — works mid-call without renegotiation)
// ────────────────────────────────────────────────────────────────────────────

/**
 * Switch camera mid-call using RTCRtpSender.replaceTrack()
 * This is the production approach — no offer/answer renegotiation needed.
 */
const switchCamera = async deviceId => {
  try {
    const newStream = await navigator.mediaDevices.getUserMedia({
      video: { deviceId: { exact: deviceId } },
      audio: false
    });
    const newTrack = newStream.getVideoTracks()[0];

    // Replace in peer connection
    if (peerConnection) {
      const sender = peerConnection.getSenders().find(s => s.track?.kind === 'video');
      if (sender) {
        await sender.replaceTrack(newTrack);
        log('Camera switched (replaceTrack)');
      }
    }

    // Replace in local stream and preview
    if (localStream) {
      localStream.getVideoTracks().forEach(t => { t.stop(); localStream.removeTrack(t); });
      localStream.addTrack(newTrack);
      localVideoEl.srcObject = localStream;
    }
  } catch (err) {
    log('Camera switch failed: ' + err.message, 'error');
  }
};

/**
 * Switch microphone mid-call
 */
const switchMic = async deviceId => {
  try {
    const newStream = await navigator.mediaDevices.getUserMedia({
      video: false,
      audio: { deviceId: { exact: deviceId }, echoCancellation: true, noiseSuppression: true }
    });
    const newTrack = newStream.getAudioTracks()[0];

    if (peerConnection) {
      const sender = peerConnection.getSenders().find(s => s.track?.kind === 'audio');
      if (sender) {
        await sender.replaceTrack(newTrack);
        log('Microphone switched (replaceTrack)');
      }
    }

    if (localStream) {
      localStream.getAudioTracks().forEach(t => { t.stop(); localStream.removeTrack(t); });
      localStream.addTrack(newTrack);
    }
  } catch (err) {
    log('Mic switch failed: ' + err.message, 'error');
  }
};

/**
 * Switch audio output (speaker/headphones)
 * Uses HTMLMediaElement.setSinkId() — Chrome/Edge only
 */
const switchAudioOutput = async deviceId => {
  try {
    if (typeof remoteVideoEl.setSinkId === 'function') {
      await remoteVideoEl.setSinkId(deviceId);
      log('Audio output switched');
    } else {
      log('setSinkId not supported in this browser', 'warn');
    }
  } catch (err) {
    log('Audio output switch failed: ' + err.message, 'error');
  }
};

// ────────────────────────────────────────────────────────────────────────────
// MUTE TOGGLES
// ────────────────────────────────────────────────────────────────────────────

const toggleAudio = checked => {
  if (!localStream) return;
  localStream.getAudioTracks().forEach(t => { t.enabled = checked; });
  log('Microphone ' + (checked ? 'unmuted' : 'muted'));
};

const toggleVideo = checked => {
  if (!localStream) return;
  localStream.getVideoTracks().forEach(t => { t.enabled = checked; });
  log('Camera ' + (checked ? 'on' : 'off'));
};

// ────────────────────────────────────────────────────────────────────────────
// SCREEN SHARE  (from repo's gumPlayground/shareScreen.js)
// ────────────────────────────────────────────────────────────────────────────

const shareScreen = async () => {
  try {
    const options = {
      video: true,
      audio: false,
      surfaceSwitching: 'include' // repo uses this exact option
    };
    screenStream = await navigator.mediaDevices.getDisplayMedia(options);
    const screenTrack = screenStream.getVideoTracks()[0];

    // Replace the video track in the peer connection
    if (peerConnection) {
      const sender = peerConnection.getSenders().find(s => s.track?.kind === 'video');
      if (sender) {
        await sender.replaceTrack(screenTrack);
        log('Screen share started — sending to remote peer');
      }
    }
    // Show screen in local preview
    localVideoEl.srcObject = screenStream;

    // When user stops screen share via browser chrome, revert to camera
    screenTrack.onended = async () => {
      log('Screen share stopped — reverting to camera');
      const videoDeviceId = document.querySelector('#video-input').value;
      await switchCamera(videoDeviceId);
    };
  } catch (err) {
    log('Screen share failed: ' + err.message, 'error');
  }
};

// ────────────────────────────────────────────────────────────────────────────
// RECORDING  (from repo's gumPlayground/screenRecorder.js)
// Uses MediaRecorder on the localStream
// ────────────────────────────────────────────────────────────────────────────

const startRecording = () => {
  if (!localStream) { log('No stream to record', 'error'); return; }
  recordedBlobs = [];
  // Use the local stream (same as repo — you could also record remoteStream)
  mediaRecorder = new MediaRecorder(localStream);
  mediaRecorder.ondataavailable = e => {
    log('Recording chunk received');
    recordedBlobs.push(e.data);
  };
  mediaRecorder.start();
  log('Recording started…');

  document.querySelector('#stop-record').disabled  = false;
  document.querySelector('#start-record').disabled = true;
};

const stopRecording = () => {
  if (!mediaRecorder) { log('No active recording', 'error'); return; }
  mediaRecorder.stop();
  log('Recording stopped');
  document.querySelector('#play-record').disabled  = false;
  document.querySelector('#stop-record').disabled  = true;
  document.querySelector('#start-record').disabled = false;
};

const playRecording = () => {
  if (!recordedBlobs.length) { log('Nothing recorded yet', 'warn'); return; }
  const superBuffer = new Blob(recordedBlobs); // repo's "superBuffer"
  remoteVideoEl.src      = window.URL.createObjectURL(superBuffer);
  remoteVideoEl.controls = true;
  remoteVideoEl.play();
  log('Playing recording');
};

// ────────────────────────────────────────────────────────────────────────────
// UI HELPERS
// ────────────────────────────────────────────────────────────────────────────

const updateRemoteLabel = name => {
  const el = document.querySelector('#remote-label');
  if (el) el.textContent = name;
};

const showWaiting = show => {
  const el = document.querySelector('#waiting');
  if (el) el.style.display = show ? 'block' : 'none';
};

/** conn-badge states */
const setConnBadge = state => {
  const el = document.querySelector('#conn-state');
  if (!el) return;
  const map = {
    new:          ['⚪ new',          'bg-secondary'],
    checking:     ['🟡 checking…',    'bg-warning text-dark'],
    connected:    ['🟢 connected',    'bg-success'],
    completed:    ['🟢 connected',    'bg-success'],
    disconnected: ['🔴 disconnected', 'bg-danger'],
    failed:       ['🔴 failed',       'bg-danger'],
    closed:       ['⚫ closed',       'bg-dark border border-secondary'],
  };
  const [text, cls] = map[state] || ['⏳ ' + state, 'bg-secondary'];
  el.textContent = text;
  el.className   = 'conn-badge ' + cls;
};

/**
 * setButtons() — controls which buttons are active
 * idle → calling → incall
 */
const setButtons = mode => {
  const callBtn   = document.querySelector('#call');
  const hangupBtn = document.querySelector('#hangup');
  if (mode === 'idle') {
    callBtn.disabled   = false;
    hangupBtn.disabled = true;
  } else if (mode === 'calling') {
    callBtn.disabled   = true;
    hangupBtn.disabled = false;
  } else if (mode === 'incall') {
    callBtn.disabled   = true;
    hangupBtn.disabled = false;
  }
};

const enableCallButtons = on => {
  document.querySelector('#start-record').disabled  = !on;
  document.querySelector('#share-screen').disabled  = !on;
};

/** Append a line to the on-screen status log */
const log = (msg, level = 'info') => {
  const el = document.querySelector('#status-log');
  if (!el) return;
  const ts  = new Date().toLocaleTimeString();
  const col = level === 'error' ? '\x1b[31m' : level === 'warn' ? '\x1b[33m' : '';
  const line = document.createElement('div');
  line.className = level === 'error' ? 'text-danger' : level === 'warn' ? 'text-warning' : 'text-success';
  line.textContent = `[${ts}] ${msg}`;
  el.appendChild(line);
  el.scrollTop = el.scrollHeight;
  console.log(`[${ts}] ${msg}`);
};

// ────────────────────────────────────────────────────────────────────────────
// EVENT LISTENERS
// ────────────────────────────────────────────────────────────────────────────

document.querySelector('#call').addEventListener('click', call);
document.querySelector('#hangup').addEventListener('click', hangup);
document.querySelector('#start-record').addEventListener('click', startRecording);
document.querySelector('#stop-record').addEventListener('click', stopRecording);
document.querySelector('#play-record').addEventListener('click', playRecording);
document.querySelector('#share-screen').addEventListener('click', shareScreen);

// Device selectors — switch mid-call using replaceTrack
document.querySelector('#video-input').addEventListener('change', e => switchCamera(e.target.value));
document.querySelector('#audio-input').addEventListener('change', e => switchMic(e.target.value));
document.querySelector('#audio-output').addEventListener('change', e => switchAudioOutput(e.target.value));

// Mute toggles
document.querySelector('#toggle-audio').addEventListener('change', e => toggleAudio(e.target.checked));
document.querySelector('#toggle-video').addEventListener('change', e => toggleVideo(e.target.checked));

// Device hotplug — re-enumerate if user plugs in a new device
navigator.mediaDevices.addEventListener('devicechange', enumerateDevices);

// ────────────────────────────────────────────────────────────────────────────
// SOCKET EVENTS (connected to socketListeners.js)
// ────────────────────────────────────────────────────────────────────────────

socket.on('connect', () => log('Connected to signaling server as ' + userName));
socket.on('connect_error', e => log('Socket error: ' + e.message, 'error'));

// Peer hung up — clean up our side
socket.on('peerHungUp', () => {
  log('Remote peer hung up');
  if (peerConnection) {
    peerConnection.close();
    peerConnection = null;
  }
  remoteVideoEl.srcObject = null;
  showWaiting(false);
  setButtons('idle');
  enableCallButtons(false);
  setConnBadge('closed');
});

// ────────────────────────────────────────────────────────────────────────────
// GSTREAMER INTEGRATION HOOKS  (future — uncomment when ready)
// ────────────────────────────────────────────────────────────────────────────
//
// GStreamer sits on the SERVER side and acts as a WebRTC peer, just like a
// second browser. It handles SDP offer/answer through the same signaling
// server. No changes to this file are needed — you add a GStreamer pipeline
// in server.js that:
//   1. Creates an RTCPeerConnection via gst-webrtc (webrtcbin element)
//   2. Uses your signaling server to exchange SDP + ICE
//   3. Receives the MediaStream on the server
//   4. Pipes it through GStreamer elements (record, transcode, restream)
//
// Quick test pipeline (run on your server):
//   gst-launch-1.0 webrtcbin name=recv \
//     stun-server=stun://stun.l.google.com:19302 \
//     recv. ! queue ! rtpvp8depay ! vp8dec ! videoconvert ! autovideosink
//
// Full Python example in the GStreamer repo:
//   https://gitlab.freedesktop.org/gstreamer/gstreamer/-/tree/main/subprojects/gst-examples/webrtc