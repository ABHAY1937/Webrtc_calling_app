'use strict';
require('dotenv').config();

const fs      = require('fs');
const path    = require('path');
const express = require('express');
const helmet  = require('helmet');
const rateLimit = require('express-rate-limit');
const winston = require('winston');
const { v4: uuidv4 } = require('uuid');

// ── Logger (winston — production-grade structured logging) ─────────────────
const logger = winston.createLogger({
  level: process.env.LOG_LEVEL || 'info',
  format: winston.format.combine(
    winston.format.timestamp(),
    winston.format.colorize(),
    winston.format.printf(({ timestamp, level, message }) =>
      `[${timestamp}] ${level}: ${message}`
    )
  ),
  transports: [
    new winston.transports.Console(),
    new winston.transports.File({ filename: 'logs/error.log', level: 'error' }),
    new winston.transports.File({ filename: 'logs/combined.log' })
  ]
});
fs.mkdirSync('logs', { recursive: true });

// ── Express app ────────────────────────────────────────────────────────────
const app = express();

// Security headers (production hardening)
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc:  ["'self'", "'unsafe-inline'", "cdn.jsdelivr.net"],
      styleSrc:   ["'self'", "'unsafe-inline'", "cdn.jsdelivr.net"],
      mediaSrc:   ["'self'", "blob:"],
      connectSrc: ["'self'", "wss:", "ws:", "https:"],
      imgSrc:     ["'self'", "data:", "blob:"],
    }
  }
}));

// Rate limiter — prevents abuse on the REST API
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 100,
  standardHeaders: true,
  legacyHeaders: false,
});
app.use('/api/', apiLimiter);

app.use(express.static(path.join(__dirname, 'public')));
app.use(express.json());

// ngrok bypass header — removes the ngrok browser warning page
app.use((req, res, next) => {
  res.setHeader('ngrok-skip-browser-warning', '1');
  next();
});

// ── Room API ───────────────────────────────────────────────────────────────
// POST /api/room  → create a fresh room code
app.post('/api/room', (req, res) => {
  const code = uuidv4().slice(0, 6).toUpperCase();
  logger.info(`Room created: ${code}`);
  res.json({ code });
});

// GET /api/room/:code → check if someone is waiting (caller's offer exists)
app.get('/api/room/:code', (req, res) => {
  const code  = req.params.code.toUpperCase();
  const offer = offers.find(o => o.roomCode === code && !o.answererUserName);
  res.json({ exists: !!offer });
});

// GET /api/iceconfig → returns TURN server config (if set in .env)
app.get('/api/iceconfig', (req, res) => {
  const iceServers = [];
  if (process.env.TURN_URL) {
    iceServers.push({
      urls:       process.env.TURN_URL,
      username:   process.env.TURN_USER || 'user',
      credential: process.env.TURN_PASS || 'password'
    });
  }
  res.json({ iceServers });
});

// GET /api/recordings → list saved recordings (GStreamer)
app.get('/api/recordings', (req, res) => {
  const dir = process.env.RECORDINGS_DIR || './recordings';
  fs.mkdirSync(dir, { recursive: true });
  const files = fs.readdirSync(dir)
    .filter(f => f.endsWith('.webm') || f.endsWith('.mp4'))
    .map(f => ({ name: f, url: `/recordings/${f}`, size: fs.statSync(path.join(dir, f)).size }));
  res.json({ recordings: files });
});

// Serve recordings
const recDir = path.resolve(process.env.RECORDINGS_DIR || './recordings');
fs.mkdirSync(recDir, { recursive: true });
app.use('/recordings', express.static(recDir));

// ── HTTPS / HTTP auto-detect ───────────────────────────────────────────────
let server;
const KEY_PATH  = path.join(__dirname, 'certs', 'cert.key');
const CERT_PATH = path.join(__dirname, 'certs', 'cert.crt');

if (fs.existsSync(KEY_PATH) && fs.existsSync(CERT_PATH)) {
  const https = require('https');
  server = https.createServer({ key: fs.readFileSync(KEY_PATH), cert: fs.readFileSync(CERT_PATH) }, app);
  logger.info('HTTPS mode — certs loaded from ./certs/');
} else {
  const http = require('http');
  server = http.createServer(app);
  logger.warn('HTTP mode — no certs. Camera access requires localhost or HTTPS.');
}

// ── Socket.io ──────────────────────────────────────────────────────────────
const { Server } = require('socket.io');
const io = new Server(server, {
  cors: { origin: '*', methods: ['GET', 'POST'] },
  pingTimeout: 30000,
  pingInterval: 10000,
});

// ── In-memory state ────────────────────────────────────────────────────────
// Exact same structure as robertbunch/webrtcCourse
const offers          = [];   // active offers waiting for answers
const connectedSockets = [];  // { socketId, userName, connectedAt }

// ── GStreamer (optional) ───────────────────────────────────────────────────
let GStreamer = null;
if (process.env.GSTREAMER_ENABLED === 'true') {
  try {
    GStreamer = require('./gstreamer/pipeline');
    logger.info('GStreamer module loaded — recording enabled');
  } catch (e) {
    logger.warn('GStreamer module not found — running without recording');
  }
}

// ── Socket connection ──────────────────────────────────────────────────────
io.on('connection', socket => {

  // Auth (repo uses password "x")
  const userName = socket.handshake.auth.userName;
  const password = socket.handshake.auth.password;

  if (password !== (process.env.PASSWORD || 'x')) {
    socket.disconnect(true);
    return;
  }

  connectedSockets.push({ socketId: socket.id, userName, connectedAt: Date.now() });
  logger.info(`[+] ${userName} connected (${socket.id}) — ${connectedSockets.length} online`);

  // Send existing offers to new client (repo original)
  if (offers.length) {
    socket.emit('availableOffers', offers);
  }

  // Emit current online count to all
  io.emit('onlineCount', connectedSockets.length);

  // ── newOffer (CLIENT1/Caller creates an offer) ──────────────────────────
  socket.on('newOffer', (newOffer, roomCode) => {
    offers.push({
      offererUserName:      userName,
      offer:                newOffer,
      offerIceCandidates:   [],
      answererUserName:     null,
      answer:               null,
      answererIceCandidates:[],
      roomCode:             roomCode || null,
      createdAt:            Date.now()
    });
    logger.info(`[Offer] ${userName} → room:${roomCode || 'none'}`);
    socket.broadcast.emit('newOfferAwaiting', offers.slice(-1));
  });

  // ── newAnswer (CLIENT2/Answerer answers with ack) ───────────────────────
  socket.on('newAnswer', (offerObj, ackFunction) => {
    logger.info(`[Answer] ${userName} → ${offerObj.offererUserName}`);

    const socketToAnswer = connectedSockets.find(s => s.userName === offerObj.offererUserName);
    if (!socketToAnswer) { logger.warn('[Answer] No socket for offerer'); return; }

    const offerToUpdate = offers.find(o => o.offererUserName === offerObj.offererUserName);
    if (!offerToUpdate) { logger.warn('[Answer] No offer to update'); return; }

    // ACK back to CLIENT2 with buffered ICE candidates
    ackFunction(offerToUpdate.offerIceCandidates);

    offerToUpdate.answer           = offerObj.answer;
    offerToUpdate.answererUserName = userName;
    socket.to(socketToAnswer.socketId).emit('answerResponse', offerToUpdate);

    // ── GStreamer hook: start recording when call is connected ─────────────
    if (GStreamer && process.env.GSTREAMER_ENABLED === 'true') {
      const filename = `call-${Date.now()}.webm`;
      const outPath  = path.join(recDir, filename);
      GStreamer.startRecording(outPath);
      logger.info(`[GStreamer] Recording started → ${outPath}`);

      // Store pipeline ref on offer so we can stop it on hangup
      offerToUpdate._gstProcess = GStreamer.lastProcess;
    }
  });

  // ── ICE candidates (trickle ICE, same as repo) ──────────────────────────
  socket.on('sendIceCandidateToSignalingServer', iceCandidateObj => {
    const { didIOffer, iceUserName, iceCandidate } = iceCandidateObj;

    if (didIOffer) {
      const offerInOffers = offers.find(o => o.offererUserName === iceUserName);
      if (offerInOffers) {
        offerInOffers.offerIceCandidates.push(iceCandidate);
        if (offerInOffers.answererUserName) {
          const dest = connectedSockets.find(s => s.userName === offerInOffers.answererUserName);
          if (dest) socket.to(dest.socketId).emit('receivedIceCandidateFromServer', iceCandidate);
        }
      }
    } else {
      const offerInOffers = offers.find(o => o.answererUserName === iceUserName);
      if (!offerInOffers) return;
      const dest = connectedSockets.find(s => s.userName === offerInOffers.offererUserName);
      if (dest) socket.to(dest.socketId).emit('receivedIceCandidateFromServer', iceCandidate);
    }
  });

  // ── Hangup ──────────────────────────────────────────────────────────────
  socket.on('hangup', () => {
    logger.info(`[-] ${userName} hung up`);
    _cleanupUser(userName, socket);
  });

  // ── Disconnect ──────────────────────────────────────────────────────────
  socket.on('disconnect', () => {
    const idx = connectedSockets.findIndex(s => s.socketId === socket.id);
    if (idx !== -1) connectedSockets.splice(idx, 1);
    _cleanupUser(userName, socket);
    io.emit('onlineCount', connectedSockets.length);
    logger.info(`[-] ${userName} disconnected — ${connectedSockets.length} online`);
  });
});

// ── Cleanup helper ─────────────────────────────────────────────────────────
function _cleanupUser(userName, socket) {
  // Was caller?
  const oIdx = offers.findIndex(o => o.offererUserName === userName);
  if (oIdx !== -1) {
    const offer = offers[oIdx];
    if (offer.answererUserName) {
      const dest = connectedSockets.find(s => s.userName === offer.answererUserName);
      if (dest) socket.to(dest.socketId).emit('peerHungUp');
    }
    if (offer._gstProcess) { offer._gstProcess.kill('SIGINT'); logger.info('[GStreamer] Recording stopped'); }
    offers.splice(oIdx, 1);
    return;
  }
  // Was answerer?
  const offer = offers.find(o => o.answererUserName === userName);
  if (offer) {
    const dest = connectedSockets.find(s => s.userName === offer.offererUserName);
    if (dest) socket.to(dest.socketId).emit('peerHungUp');
    if (offer._gstProcess) { offer._gstProcess.kill('SIGINT'); logger.info('[GStreamer] Recording stopped'); }
    offer.answererUserName      = null;
    offer.answer                = null;
    offer.answererIceCandidates = [];
  }
}

// ── Stale offer cleanup (every 10 min, remove offers older than 30 min) ────
setInterval(() => {
  const cutoff = Date.now() - 30 * 60 * 1000;
  const before = offers.length;
  offers.splice(0, offers.length, ...offers.filter(o => o.createdAt > cutoff));
  if (offers.length < before) logger.info(`[Cleanup] Removed ${before - offers.length} stale offers`);
}, 10 * 60 * 1000);

// ── Tunnel auto-start ──────────────────────────────────────────────────────
if (process.env.AUTO_TUNNEL === 'true' && process.env.NGROK_AUTHTOKEN &&
    process.env.NGROK_AUTHTOKEN !== 'YOUR_NGROK_TOKEN_HERE') {
  require('./tunnel').start().catch(e => logger.warn('Tunnel failed: ' + e.message));
}

// ── Start server ───────────────────────────────────────────────────────────
const PORT = process.env.PORT || 8181;
server.listen(PORT, () => {
  const proto = fs.existsSync(KEY_PATH) ? 'https' : 'http';
  logger.info('');
  logger.info('╔══════════════════════════════════════╗');
  logger.info(`║  WebRTC Signaling Server v2          ║`);
  logger.info(`║  ${proto}://localhost:${PORT}              ║`);
  logger.info('╚══════════════════════════════════════╝');
  logger.info('');
  if (process.env.NGROK_AUTHTOKEN && process.env.NGROK_AUTHTOKEN !== 'YOUR_NGROK_TOKEN_HERE') {
    logger.info('  Run: node tunnel.js  to get a public URL');
  } else {
    logger.info('  Add NGROK_AUTHTOKEN to .env for public access');
  }
});

module.exports = { app, io, server };
