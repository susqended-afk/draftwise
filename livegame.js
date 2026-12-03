// Reads the game while you play, from League's Live Client Data API (https://127.0.0.1:2999).
//
// Split by how fast things change, so the overlay reacts quickly without re-reading everything:
//   /liveclientdata/activeplayer  5x a second  your gold, level and ability ranks (small)
//   /liveclientdata/playerlist    every 0.4 s  everyone's champion, items, level and KDA
//   /liveclientdata/gamestats     every 2 s    the game clock and mode
// A 'data' event fires only when something relevant changed. The API only exists while a game
// is running; between games it's checked every 2 seconds.
//
// Emits: 'data' ({ activePlayer, allPlayers, gameData }), 'end' when the game closes.

const https = require('https');
const { EventEmitter } = require('events');

// The game uses a self-signed certificate. Only ever used for 127.0.0.1.
const agent = new https.Agent({ rejectUnauthorized: false, keepAlive: true, maxSockets: 4 });

function get(path) {
  return new Promise((resolve, reject) => {
    const req = https.get({ host: '127.0.0.1', port: 2999, path, agent, timeout: 1500 }, (res) => {
      let raw = '';
      res.on('data', (c) => (raw += c));
      res.on('end', () => {
        if (res.statusCode !== 200) return reject(new Error(`status ${res.statusCode}`));
        try {
          const json = JSON.parse(raw);
          if (json && json.errorCode) return reject(new Error(json.errorCode)); // e.g. still loading
          resolve(json);
        } catch (err) {
          reject(err);
        }
      });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}

class LiveGame extends EventEmitter {
  // getter: swap in another data source (used by tests); defaults to the game's local API.
  constructor({ getter } = {}) {
    super();
    this.get = getter || get;
    this.active = false;
    this.game = null;
    this.timers = [];
    this.keys = {};
    this.failures = 0;
  }

  start() {
    this.stopped = false;
    this.probe();
  }

  stop() {
    this.stopped = true;
    this.active = false;
    for (const t of this.timers) clearTimeout(t);
    this.timers = [];
  }

  // Waits for a game: all three parts must answer before we call it started.
  async probe() {
    if (this.stopped) return;
    try {
      const [gameData, allPlayers, activePlayer] = await Promise.all([this.get('/liveclientdata/gamestats'), this.get('/liveclientdata/playerlist'), this.get('/liveclientdata/activeplayer')]);
      if (!Array.isArray(allPlayers) || !allPlayers.length || !activePlayer || !activePlayer.level) throw new Error('loading');
      this.game = { gameData, allPlayers, activePlayer };
      this.active = true;
      this.failures = 0;
      this.keys = {};
      this.emit('data', this.game);
      this.loop(200, () => this.readActivePlayer());
      this.loop(400, () => this.readPlayers());
      this.loop(2000, () => this.readStats());
    } catch {
      this.timers.push(setTimeout(() => this.probe(), 2000));
    }
  }

  loop(ms, fn) {
    const tick = async () => {
      if (!this.active || this.stopped) return;
      try {
        await fn();
        this.failures = 0;
      } catch {
        // A few misses in a row means the game closed (one miss can just be a hiccup).
        if (++this.failures >= 8) return this.end();
      }
      if (this.active) this.timers.push(setTimeout(tick, ms));
    };
    tick();
  }

  changed(name, key) {
    if (this.keys[name] === key) return false;
    this.keys[name] = key;
    return true;
  }

  async readActivePlayer() {
    const me = await this.get('/liveclientdata/activeplayer');
    const ab = me.abilities || {};
    const key = [me.level, Math.floor(me.currentGold || 0), ...['Q', 'W', 'E', 'R'].map((k) => ab[k]?.abilityLevel || 0)].join('|');
    if (this.changed('me', key)) {
      this.game = { ...this.game, activePlayer: me };
      this.emit('data', this.game);
    }
  }

  async readPlayers() {
    const players = await this.get('/liveclientdata/playerlist');
    const key = JSON.stringify(players.map((p) => [p.championName, p.level, p.isDead, p.position, (p.items || []).map((i) => i.itemID), p.scores]));
    if (this.changed('players', key)) {
      this.game = { ...this.game, allPlayers: players };
      this.emit('data', this.game);
    }
  }

  async readStats() {
    const [gameData, ev] = await Promise.all([this.get('/liveclientdata/gamestats'), this.get('/liveclientdata/eventdata').catch(() => null)]);
    const events = ev && Array.isArray(ev.Events) ? ev.Events : this.game.events || [];
    // Dead timers tick every second; re-check the win chance and best move every few seconds anyway.
    const tick = Math.floor((gameData.gameTime || 0) / 6);
    const fresh = this.changed('events', `${events.length}|${tick}`);
    this.game = { ...this.game, gameData, events };
    if (fresh) this.emit('data', this.game);
  }

  end() {
    if (!this.active) return;
    this.active = false;
    for (const t of this.timers) clearTimeout(t);
    this.timers = [];
    this.emit('end');
    this.timers.push(setTimeout(() => this.probe(), 3000));
  }
}

module.exports = { LiveGame };
