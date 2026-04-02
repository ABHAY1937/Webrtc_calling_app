/**
 * stunServers.js
 * ==============
 * ICE server configuration.
 * Fetches TURN credentials from server if configured.
 */

// Base STUN servers (free, Google)
let peerConfiguration = {
  iceServers: [
    {
      urls: [
        'stun:stun.l.google.com:19302',
        'stun:stun1.l.google.com:19302',
        'stun:stun2.l.google.com:19302'
      ]
    }
  ],
  // Aggressive ICE gathering — tries all candidates simultaneously
  iceCandidatePoolSize: 10
};

// If the server has TURN configured, fetch and add it
(async function loadTurnConfig() {
  try {
    const res = await fetch('/api/iceconfig');
    if (res.ok) {
      const cfg = await res.json();
      if (cfg.iceServers && cfg.iceServers.length > 0) {
        peerConfiguration.iceServers.push(...cfg.iceServers);
        console.log('[ICE] TURN servers loaded from server');
      }
    }
  } catch {
    // Server doesn't have /api/iceconfig — use STUN only
  }
})();
