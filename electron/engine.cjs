/**
 * DraftWise AI Coaching Engine — Pure Node.js
 *
 * Watches your game live through:
 *   1. Game Client API (localhost:2999) — structured data (gold, items, kills, CS, events)
 *   2. Screen capture — screenshots sent to Claude Vision for map awareness
 *   3. TTS — speaks callouts through your headset
 *
 * No Python. No external dependencies beyond npm packages.
 */

const https = require('https');
const http = require('http');
const { exec } = require('child_process');
const fs = require('fs');
const path = require('path');

// Config — user edits in the Settings panel
let CONFIG = {
  anthropicKey: '',
  captureInterval: 4000,     // ms between AI screenshots
  pollInterval: 1000,        // ms between game client polls
  ttsEnabled: true,
  ttsVoice: '',              // empty = system default; name like "Microsoft David", "Microsoft Zira"
  ttsSpeed: 1.15,            // speech rate multiplier
  cooldowns: { urgent: 3000, tactical: 10000, strategic: 30000 },
};

const CONFIG_PATH = path.join(
  process.env.APPDATA || path.join(require('os').homedir(), '.config'),
  'draftwise', 'config.json'
);

function loadConfig() {
  try {
    if (fs.existsSync(CONFIG_PATH)) {
      const saved = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
      CONFIG = { ...CONFIG, ...saved };
    }
  } catch (e) { /* use defaults */ }
}

function saveConfig() {
  try {
    const dir = path.dirname(CONFIG_PATH);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(CONFIG_PATH, JSON.stringify(CONFIG, null, 2));
  } catch (e) { /* ignore */ }
}

// ── Game Client API ──────────────────────────────────────────────────

const GAME_API = 'https://127.0.0.1:2999';

// Accept self-signed cert from the game client
const agent = new https.Agent({ rejectUnauthorized: false });

function gameApiGet(endpoint) {
  return new Promise((resolve) => {
    const req = https.get(`${GAME_API}${endpoint}`, { agent, timeout: 2000 }, (res) => {
      let body = '';
      res.on('data', (chunk) => body += chunk);
      res.on('end', () => {
        try { resolve(JSON.parse(body)); } catch { resolve(null); }
      });
    });
    req.on('error', () => resolve(null));
    req.on('timeout', () => { req.destroy(); resolve(null); });
  });
}

async function isInGame() {
  const stats = await gameApiGet('/liveclientdata/gamestats');
  return !!stats;
}

async function pollGameState() {
  const [stats, active, players, events] = await Promise.all([
    gameApiGet('/liveclientdata/gamestats'),
    gameApiGet('/liveclientdata/activeplayer'),
    gameApiGet('/liveclientdata/playerlist'),
    gameApiGet('/liveclientdata/eventdata'),
  ]);

  if (!stats) return null;

  const state = {
    connected: true,
    gameTime: stats.gameTime || 0,
    gameMode: stats.gameMode || '',
    activeGold: active?.currentGold || 0,
    activeLevel: active?.level || 0,
    players: [],
    events: [],
    allyTeam: '',
    allyKillLead: 0,
  };

  if (players && Array.isArray(players)) {
    state.players = players.map(p => ({
      champion: p.championName || '',
      team: p.team || '',
      level: p.level || 0,
      kills: p.scores?.kills || 0,
      deaths: p.scores?.deaths || 0,
      assists: p.scores?.assists || 0,
      cs: p.scores?.creepScore || 0,
      items: (p.items || []).map(i => i.displayName || ''),
      summonerSpells: Object.values(p.summonerSpells || {}).map(s => s?.displayName || ''),
      isDead: p.isDead || false,
      respawnTimer: p.respawnTimer || 0,
    }));

    // Identify your team
    if (active && active.summonerName) {
      const me = state.players.find(p =>
        players.find(raw => raw.summonerName === active.summonerName && raw.team === p.team)
      );
      if (me) state.allyTeam = me.team;
    }

    const allyKills = state.players.filter(p => p.team === state.allyTeam).reduce((s, p) => s + p.kills, 0);
    const enemyKills = state.players.filter(p => p.team !== state.allyTeam).reduce((s, p) => s + p.kills, 0);
    state.allyKillLead = allyKills - enemyKills;
  }

  if (events?.Events) {
    state.events = events.Events.slice(-15).map(e => {
      const t = e.EventTime || 0;
      const m = Math.floor(t / 60), s = Math.floor(t % 60);
      const ts = `${m}:${s.toString().padStart(2, '0')}`;
      switch (e.EventName) {
        case 'ChampionKill': return `[${ts}] ${e.KillerName} killed ${e.VictimName}`;
        case 'DragonKill': return `[${ts}] ${e.KillerName}'s team took ${e.DragonType} Dragon`;
        case 'BaronKill': return `[${ts}] ${e.KillerName}'s team took Baron`;
        case 'HeraldKill': return `[${ts}] ${e.KillerName}'s team took Herald`;
        case 'TurretKilled': return `[${ts}] Turret destroyed`;
        case 'InhibKilled': return `[${ts}] Inhibitor destroyed`;
        default: return null;
      }
    }).filter(Boolean);
  }

  return state;
}

// ── Screen Capture ───────────────────────────────────────────────────

let screenshotDesktop;
try {
  screenshotDesktop = require('screenshot-desktop');
} catch {
  screenshotDesktop = null;
}

async function captureScreen() {
  if (!screenshotDesktop) return null;
  try {
    const buf = await screenshotDesktop({ format: 'jpg' });
    return buf.toString('base64');
  } catch {
    return null;
  }
}

// ── Claude Vision AI ─────────────────────────────────────────────────

const SYSTEM_PROMPT = `You are a high-elo League of Legends coach watching a live game through screenshots and game data. Give short, sharp callouts like a duo partner in voice comms.

WHAT TO WATCH FOR (in priority order):
1. GANKS: If you see enemies missing from lanes or approaching through fog/river on minimap, call "GANK INCOMING" immediately
2. JUNGLE TRACKING: Note where enemy jungler was last seen, predict their path, warn lanes
3. MAP AWARENESS: Call out enemies visible on minimap that the player might not notice
4. DEATHS: When teammates die, adjust calls — "play safe, 4v5 for 30 seconds"
5. OBJECTIVES: Dragon/Baron timers, when to rotate, when enemy is doing them
6. ITEM SPIKES: When you or enemies complete key items, adjust aggression calls
7. WAVE STATE: If wave is in a dangerous position, warn about it

RULES:
- 5-12 words MAX per callout
- Be direct: "Jungler bot river, back off" not "I think the jungler might be..."
- If you see danger on the minimap the player isn't reacting to, that's URGENT
- Track death timers — "Their mid dead 20s, push mid now"
- If nothing important: {"priority":"none","callout":"...","reasoning":"nothing actionable"}

RESPOND AS JSON:
{"priority":"urgent"|"tactical"|"strategic"|"none","callout":"short message","reasoning":"why"}`;

async function askClaude(gameState, screenBase64) {
  if (!CONFIG.anthropicKey) return null;

  const content = [];

  if (screenBase64) {
    content.push({
      type: 'image',
      source: { type: 'base64', media_type: 'image/jpeg', data: screenBase64 },
    });
  }

  content.push({
    type: 'text',
    text: `LIVE GAME DATA:\n${formatGameState(gameState)}\n\nWhat's your callout? JSON only.`,
  });

  return new Promise((resolve) => {
    const payload = JSON.stringify({
      model: 'claude-sonnet-4-20250514',
      max_tokens: 200,
      system: SYSTEM_PROMPT,
      messages: [{ role: 'user', content }],
    });

    const req = https.request({
      hostname: 'api.anthropic.com',
      path: '/v1/messages',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': CONFIG.anthropicKey,
        'anthropic-version': '2023-06-01',
      },
    }, (res) => {
      let body = '';
      res.on('data', (chunk) => body += chunk);
      res.on('end', () => {
        try {
          const data = JSON.parse(body);
          const text = data.content?.[0]?.text || '';
          const clean = text.replace(/```json?\n?/g, '').replace(/```/g, '').trim();
          resolve(JSON.parse(clean));
        } catch {
          resolve(null);
        }
      });
    });
    req.on('error', () => resolve(null));
    req.write(payload);
    req.end();
  });
}

function formatGameState(s) {
  if (!s) return 'No game data';
  const m = Math.floor(s.gameTime / 60), sec = Math.floor(s.gameTime % 60);
  const lines = [`Game: ${m}:${sec.toString().padStart(2, '0')} | Gold: ${Math.round(s.activeGold)} | Level: ${s.activeLevel}`];

  const allies = s.players.filter(p => p.team === s.allyTeam);
  const enemies = s.players.filter(p => p.team !== s.allyTeam);

  lines.push('\nALLIES:');
  allies.forEach(p => {
    lines.push(`  ${p.champion} Lv${p.level} ${p.kills}/${p.deaths}/${p.assists} ${p.cs}cs${p.isDead ? ' [DEAD]' : ''}`);
  });
  lines.push('\nENEMIES:');
  enemies.forEach(p => {
    lines.push(`  ${p.champion} Lv${p.level} ${p.kills}/${p.deaths}/${p.assists} ${p.cs}cs${p.isDead ? ' [DEAD]' : ''}`);
  });

  if (s.events.length) {
    lines.push('\nRECENT:');
    s.events.slice(-5).forEach(e => lines.push(`  ${e}`));
  }

  return lines.join('\n');
}

// ── Text-to-Speech ───────────────────────────────────────────────────

let say;
try {
  say = require('say');
} catch {
  say = null;
}

function speak(text) {
  if (!CONFIG.ttsEnabled || !text || text === '...') return;
  const voice = CONFIG.ttsVoice || null;
  const speed = CONFIG.ttsSpeed || 1.15;
  if (say) {
    say.speak(text, voice, speed);
  } else {
    // Fallback: Windows SAPI via PowerShell
    if (process.platform === 'win32') {
      const escaped = text.replace(/'/g, "''");
      const voiceLine = voice
        ? `$s.SelectVoice('${voice}');`
        : '';
      exec(`powershell -Command "Add-Type -AssemblyName System.Speech; $s = New-Object System.Speech.Synthesis.SpeechSynthesizer; ${voiceLine} $s.Rate=${Math.round((speed - 1) * 10)}; $s.Speak('${escaped}')"`,
        { timeout: 10000 });
    }
  }
}

function getAvailableVoices() {
  return new Promise((resolve) => {
    if (process.platform === 'win32') {
      exec(`powershell -Command "Add-Type -AssemblyName System.Speech; (New-Object System.Speech.Synthesis.SpeechSynthesizer).GetInstalledVoices() | ForEach-Object { $_.VoiceInfo.Name }"`,
        { timeout: 5000 }, (err, stdout) => {
          if (err) return resolve([]);
          resolve(stdout.trim().split('\n').filter(Boolean).map(v => v.trim()));
        });
    } else {
      resolve([]);
    }
  });
}

// ── Main Engine ──────────────────────────────────────────────────────

class CoachEngine {
  constructor({ onGameState, onCallout, onStatus }) {
    this.onGameState = onGameState;
    this.onCallout = onCallout;
    this.onStatus = onStatus;
    this._running = false;
    this._wasInGame = false;
    this._lastCapture = 0;
    this._lastCallout = { urgent: 0, tactical: 0, strategic: 0 };
    this._pollTimer = null;
    loadConfig();
  }

  start() {
    this._running = true;
    this.onStatus({ status: 'ready', detail: 'Waiting for League game...' });
    this._poll();
  }

  stop() {
    this._running = false;
    if (this._pollTimer) clearTimeout(this._pollTimer);
  }

  setConfig(key, value) {
    CONFIG[key] = value;
    saveConfig();
  }

  getStatus() {
    return {
      running: this._running,
      inGame: this._wasInGame,
      hasApiKey: !!CONFIG.anthropicKey,
      ttsEnabled: CONFIG.ttsEnabled,
    };
  }

  async _poll() {
    if (!this._running) return;

    try {
      const inGame = await isInGame();

      if (inGame && !this._wasInGame) {
        this._wasInGame = true;
        this.onStatus({ status: 'in_game', detail: 'Game detected — coaching active!' });
        speak('Coach online. Let\'s go.');
      } else if (!inGame && this._wasInGame) {
        this._wasInGame = false;
        this.onStatus({ status: 'idle', detail: 'Game ended' });
        speak('Good game.');
      }

      if (inGame) {
        const state = await pollGameState();
        if (state) {
          this.onGameState(state);

          // AI analysis on interval
          const now = Date.now();
          if (CONFIG.anthropicKey && (now - this._lastCapture) >= CONFIG.captureInterval) {
            this._lastCapture = now;
            this._analyze(state);
          }
        }
      }
    } catch (e) {
      console.error('[engine]', e.message);
    }

    this._pollTimer = setTimeout(() => this._poll(), CONFIG.pollInterval);
  }

  async _analyze(state) {
    try {
      const screenshot = await captureScreen();
      const result = await askClaude(state, screenshot);

      if (result && result.priority !== 'none' && result.callout !== '...') {
        // Cooldown check
        const now = Date.now();
        const cd = CONFIG.cooldowns[result.priority] || 5000;
        if ((now - (this._lastCallout[result.priority] || 0)) < cd) return;
        this._lastCallout[result.priority] = now;

        this.onCallout(result);
        speak(result.callout);
      }
    } catch (e) {
      console.error('[engine] AI error:', e.message);
    }
  }
}

module.exports = { CoachEngine, CONFIG, loadConfig, saveConfig, CONFIG_PATH, getAvailableVoices };
