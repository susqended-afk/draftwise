// Discord Rich Presence: shows "Playing League using DraftWise" on your Discord profile with what you're doing
// in League (in queue, champion select, in game on a champion). Talks to the Discord app on this
// PC over its local pipe; nothing is sent anywhere else, and nothing happens when Discord isn't
// running. Turned on and off in Settings.
//
// Plain Node (net only), so it can be tested on its own.
const net = require('net');
const path = require('path');
const os = require('os');

const pipePath = (n) => (process.platform === 'win32'
  ? `\\\\?\\pipe\\discord-ipc-${n}`
  : path.join(process.env.XDG_RUNTIME_DIR || process.env.TMPDIR || os.tmpdir(), `discord-ipc-${n}`));

function frame(op, payload) {
  const body = Buffer.from(JSON.stringify(payload));
  const head = Buffer.alloc(8);
  head.writeInt32LE(op, 0);
  head.writeInt32LE(body.length, 4);
  return Buffer.concat([head, body]);
}

class DiscordPresence {
  // pathOf: swap in another pipe location (used by tests).
  constructor(clientId, { pathOf = pipePath, retryMs = 15000 } = {}) {
    this.clientId = String(clientId);
    this.pathOf = pathOf;
    this.retryMs = retryMs;
    this.sock = null;
    this.ready = false;
    this.connecting = false;
    this.lastTry = 0;
    this.wanted = null; // the activity that should be showing (null = nothing)
    this.sentKey = '';
    this.nonce = 0;
  }

  // activity: { details, state, start (ms), image, imageText } or null to clear.
  set(activity) {
    this.wanted = activity || null;
    if (this.ready) return this.flush();
    if (this.wanted) this.connect();
  }

  connect() {
    if (this.connecting || this.ready || Date.now() - this.lastTry < this.retryMs) return;
    this.connecting = true;
    this.lastTry = Date.now();
    const attempt = (n) => {
      if (n > 9) { this.connecting = false; return; }
      const sock = net.createConnection(this.pathOf(n));
      let buf = Buffer.alloc(0);
      let opened = false;
      sock.once('connect', () => {
        opened = true;
        sock.write(frame(0, { v: 1, client_id: this.clientId }));
      });
      sock.on('data', (chunk) => {
        buf = Buffer.concat([buf, chunk]);
        while (buf.length >= 8) {
          const len = buf.readInt32LE(4);
          if (buf.length < 8 + len) break;
          const op = buf.readInt32LE(0);
          let msg = null;
          try { msg = JSON.parse(buf.subarray(8, 8 + len).toString()); } catch {}
          buf = buf.subarray(8 + len);
          if (op === 3) sock.write(frame(4, msg)); // ping -> pong
          else if (op === 2) sock.destroy(); // Discord closed the connection
          else if (op === 1 && msg && msg.evt === 'READY') {
            this.sock = sock;
            this.ready = true;
            this.connecting = false;
            this.sentKey = '';
            this.flush();
          }
        }
      });
      sock.on('error', () => {});
      sock.on('close', () => {
        if (this.sock === sock || opened) {
          if (this.sock === sock) this.sock = null;
          this.ready = false;
          this.connecting = false;
          this.sentKey = '';
        } else attempt(n + 1); // nothing listening on this pipe: try the next one
      });
    };
    attempt(0);
  }

  flush() {
    const a = this.wanted;
    const key = JSON.stringify(a);
    if (!this.ready || key === this.sentKey) return;
    this.sentKey = key;
    const activity = a && {
      details: a.details,
      state: a.state || undefined,
      timestamps: a.start ? { start: Math.floor(a.start) } : undefined,
      assets: a.image ? { large_image: a.image, large_text: a.imageText || undefined } : undefined,
      instance: false,
    };
    this.sock.write(frame(1, { cmd: 'SET_ACTIVITY', args: { pid: process.pid, activity: activity || null }, nonce: String(++this.nonce) }));
    if (!a) setTimeout(() => { if (!this.wanted) this.close(); }, 500); // nothing to show: let go of Discord
  }

  close() {
    if (this.sock) this.sock.destroy();
    this.sock = null;
    this.ready = false;
    this.sentKey = '';
  }
}

module.exports = { DiscordPresence };
