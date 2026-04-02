'use strict';
/**
 * tunnel.js
 * =========
 * Starts an ngrok HTTPS tunnel to your local WebRTC server.
 * Run standalone: node tunnel.js
 * Or set AUTO_TUNNEL=true in .env to auto-start with the server.
 *
 * FREE SETUP:
 *   1. Sign up at https://ngrok.com (free)
 *   2. Copy your token from https://dashboard.ngrok.com/get-started/your-authtoken
 *   3. Paste it in .env as NGROK_AUTHTOKEN=your_token
 *   4. node tunnel.js
 */

require('dotenv').config();
const { execSync, spawn } = require('child_process');
const http = require('http');

const PORT = process.env.PORT || 8181;

// ── Check ngrok is installed ───────────────────────────────────────────────
function isNgrokInstalled() {
  try { execSync('which ngrok', { stdio: 'pipe' }); return true; }
  catch { return false; }
}

// ── Print install instructions if missing ─────────────────────────────────
function printInstallHelp() {
  console.log('\n❌ ngrok not found. Install it:\n');
  console.log('  curl -sSL https://ngrok-agent.s3.amazonaws.com/ngrok.asc \\');
  console.log('    | sudo tee /etc/apt/trusted.gpg.d/ngrok.asc >/dev/null');
  console.log('  echo "deb https://ngrok-agent.s3.amazonaws.com buster main" \\');
  console.log('    | sudo tee /etc/apt/sources.list.d/ngrok.list');
  console.log('  sudo apt update && sudo apt install ngrok -y\n');
  process.exit(1);
}

// ── Configure ngrok authtoken if set ──────────────────────────────────────
function configureToken() {
  const token = process.env.NGROK_AUTHTOKEN;
  if (!token || token === 'YOUR_NGROK_TOKEN_HERE') {
    console.error('\n❌ NGROK_AUTHTOKEN not set in .env');
    console.error('   Get your free token at: https://dashboard.ngrok.com/get-started/your-authtoken\n');
    process.exit(1);
  }
  try {
    execSync(`ngrok config add-authtoken ${token}`, { stdio: 'pipe' });
  } catch (e) {
    // May already be configured, that's fine
  }
}

// ── Poll ngrok local API to get the public URL ─────────────────────────────
function getTunnelUrl(retries = 20) {
  return new Promise((resolve, reject) => {
    let attempts = 0;
    const poll = () => {
      attempts++;
      http.get('http://127.0.0.1:4040/api/tunnels', res => {
        let data = '';
        res.on('data', d => data += d);
        res.on('end', () => {
          try {
            const parsed = JSON.parse(data);
            const tunnel = parsed.tunnels.find(t => t.proto === 'https');
            if (tunnel) { resolve(tunnel.public_url); return; }
          } catch {}
          if (attempts < retries) setTimeout(poll, 500);
          else reject(new Error('Could not get tunnel URL after ' + retries + ' attempts'));
        });
      }).on('error', () => {
        if (attempts < retries) setTimeout(poll, 500);
        else reject(new Error('ngrok API not reachable'));
      });
    };
    poll();
  });
}

// ── Print a simple ASCII QR placeholder + the URL clearly ─────────────────
function printUrl(url) {
  const divider = '═'.repeat(60);
  console.log('\n' + divider);
  console.log('  ✅  TUNNEL IS LIVE');
  console.log(divider);
  console.log('');
  console.log('  📎  Share this URL with the other person:');
  console.log('');
  console.log(`  👉  ${url}`);
  console.log('');
  console.log('  They open it → click "Join" → enter your room code');
  console.log('');
  console.log(divider);
  console.log('  Press Ctrl+C to stop the tunnel');
  console.log(divider + '\n');
}

// ── Main ───────────────────────────────────────────────────────────────────
async function start() {
  if (!isNgrokInstalled()) printInstallHelp();
  configureToken();

  const proto = require('fs').existsSync('./certs/cert.key') ? 'https' : 'http';
  const args  = ['http', `${proto}://localhost:${PORT}`, '--host-header', `localhost:${PORT}`];

  console.log(`\n🚇 Starting ngrok tunnel → ${proto}://localhost:${PORT} …`);
  const proc = spawn('ngrok', args, { stdio: ['ignore', 'ignore', 'ignore'] });

  proc.on('error', err => { console.error('ngrok error:', err.message); process.exit(1); });

  try {
    const url = await getTunnelUrl();
    printUrl(url);
    return url;
  } catch (e) {
    console.error('❌ Failed to get ngrok URL:', e.message);
    console.error('   Check: http://127.0.0.1:4040 in your browser');
    process.exit(1);
  }
}

// Run directly
if (require.main === module) start();

module.exports = { start };
