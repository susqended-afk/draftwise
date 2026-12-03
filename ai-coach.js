// AI Coach: watches your screen + game data via Claude Vision and speaks callouts.
// Plugs into the existing LiveGame data stream. Uses Electron's built-in desktopCapturer
// for screenshots (no npm packages needed) and Windows SAPI for TTS.

const https = require('https');
const { exec } = require('child_process');
const { EventEmitter } = require('events');
let desktopCapturer = null;
try { desktopCapturer = require('electron').desktopCapturer; } catch {}

const SYSTEM_PROMPT = `You are a high-elo League of Legends coach watching a live game through screenshots and structured game data. Give short, sharp callouts like a duo partner in voice comms.

PRIORITY ORDER:
1. GANK DETECTION: enemies missing from lanes, approaching through fog/river on minimap → "GANK INCOMING [lane]" immediately
2. JUNGLE TRACKING: where enemy jungler was last seen, predict their path, warn lanes
3. MAP AWARENESS: enemies visible on minimap that the player might not notice
4. DEATHS: when teammates die → "4v5 for 30s, play safe"
5. OBJECTIVES: dragon/baron timers, when to rotate, when enemy is doing them
6. ITEM SPIKES: when you or enemies complete key items, adjust aggression
7. WAVE STATE: dangerous wave positions

RULES:
- 5-12 words MAX per callout
- Be direct: "Jungler bot river, back off" not "I think the jungler might be..."
- If you see danger on the minimap the player isn't reacting to, that's URGENT
- Track death timers — "Their mid dead 20s, push mid now"
- If nothing important: {"priority":"none","callout":"...","reasoning":"nothing actionable"}

RESPOND AS JSON:
{"priority":"urgent"|"tactical"|"strategic"|"none","callout":"short message","reasoning":"why"}`;

class AICoach extends EventEmitter {
  constructor() {
    super();
    this._apiKey = '';
    this._enabled = false;
    this._ttsEnabled = true;
    this._ttsVoice = '';
    this._ttsSpeed = 1.15;
    this._captureMs = 4000;
    this._lastCapture = 0;
    this._lastCallout = {};
    this._cooldowns = { urgent: 3000, tactical: 10000, strategic: 30000 };
    this._latestGame = null;
    this._active = false;
  }

  configure({ apiKey, enabled, ttsEnabled, ttsVoice, ttsSpeed, captureInterval }) {
    if (apiKey !== undefined) this._apiKey = apiKey;
    if (enabled !== undefined) this._enabled = enabled;
    if (ttsEnabled !== undefined) this._ttsEnabled = ttsEnabled;
    if (ttsVoice !== undefined) this._ttsVoice = ttsVoice;
    if (ttsSpeed !== undefined) this._ttsSpeed = ttsSpeed;
    if (captureInterval !== undefined) this._captureMs = captureInterval;
  }

  status() {
    return {
      enabled: this._enabled,
      hasApiKey: !!this._apiKey,
      ttsEnabled: this._ttsEnabled,
      ttsVoice: this._ttsVoice,
      ttsSpeed: this._ttsSpeed,
      captureInterval: this._captureMs,
      active: this._active,
    };
  }

  // Called by main.js when LiveGame emits 'data'
  onGameData(game) {
    this._latestGame = game;
    if (!this._active) {
      this._active = true;
      this.speak("Coach online. Let's go.");
      this.emit('status', { active: true, text: 'AI Coach active' });
    }
    this._maybeAnalyze();
  }

  // Called by main.js when LiveGame emits 'end'
  onGameEnd() {
    if (this._active) {
      this._active = false;
      this.speak('Good game.');
      this.emit('status', { active: false, text: 'Game ended' });
    }
    this._latestGame = null;
  }

  // Test without a live game — screenshots current screen, sends to Claude, speaks result
  async test() {
    if (!this._apiKey) return { ok: false, error: 'No API key set' };
    try {
      const screenshot = await this._capture();
      if (!screenshot) return { ok: false, error: 'Screenshot failed — screenshot-desktop may not be installed' };

      const fakeGame = {
        activePlayer: { currentGold: 3200, level: 8, summonerName: 'TestPlayer' },
        allPlayers: [
          { championName: 'Jinx', team: 'ORDER', level: 8, isDead: false, scores: { kills: 3, deaths: 1, assists: 5, creepScore: 142 } },
          { championName: 'Thresh', team: 'ORDER', level: 7, isDead: false, scores: { kills: 0, deaths: 2, assists: 8, creepScore: 22 } },
          { championName: 'Ahri', team: 'ORDER', level: 9, isDead: false, scores: { kills: 5, deaths: 0, assists: 3, creepScore: 168 } },
          { championName: 'Lee Sin', team: 'ORDER', level: 8, isDead: false, scores: { kills: 2, deaths: 3, assists: 6, creepScore: 98 } },
          { championName: 'Darius', team: 'ORDER', level: 8, isDead: false, scores: { kills: 1, deaths: 2, assists: 2, creepScore: 135 } },
          { championName: 'Zed', team: 'CHAOS', level: 9, isDead: false, scores: { kills: 4, deaths: 1, assists: 2, creepScore: 155 } },
          { championName: 'Vi', team: 'CHAOS', level: 8, isDead: false, scores: { kills: 3, deaths: 2, assists: 4, creepScore: 105 } },
          { championName: 'Caitlyn', team: 'CHAOS', level: 8, isDead: false, scores: { kills: 2, deaths: 1, assists: 3, creepScore: 150 } },
          { championName: 'Lulu', team: 'CHAOS', level: 7, isDead: false, scores: { kills: 0, deaths: 3, assists: 7, creepScore: 18 } },
          { championName: 'Garen', team: 'CHAOS', level: 8, isDead: true, scores: { kills: 1, deaths: 4, assists: 1, creepScore: 120 } },
        ],
        gameData: { gameTime: 960 },
        events: [
          { EventName: 'ChampionKill', EventTime: 920, KillerName: 'Ahri', VictimName: 'Garen' },
          { EventName: 'DragonKill', EventTime: 890, KillerName: 'Lee Sin', DragonType: 'Infernal' },
        ],
      };

      this.emit('status', { active: true, text: 'Testing AI Coach...' });
      const result = await this._askAI(fakeGame, screenshot);
      if (!result) return { ok: false, error: 'No response — unknown error' };
      if (result._error) return { ok: false, error: result._error };

      this.speak(result.callout);
      this.emit('callout', result);
      this.emit('status', { active: false, text: 'Test complete' });
      return { ok: true, data: result };
    } catch (e) {
      return { ok: false, error: e.message };
    }
  }

  async _maybeAnalyze() {
    if (!this._enabled || !this._apiKey) return;
    const now = Date.now();
    if (now - this._lastCapture < this._captureMs) return;
    this._lastCapture = now;

    try {
      const screenshot = await this._capture();
      const result = await this._askAI(this._latestGame, screenshot);
      if (!result || result._error || result.priority === 'none') return;

      // Cooldown check
      const cd = this._cooldowns[result.priority] || 5000;
      if (now - (this._lastCallout[result.priority] || 0) < cd) return;
      this._lastCallout[result.priority] = now;

      this.emit('callout', result);
      this.speak(result.callout);
    } catch (e) {
      // Silently continue
    }
  }

  async _capture() {
    if (!desktopCapturer) return null;
    try {
      const sources = await desktopCapturer.getSources({
        types: ['screen'],
        thumbnailSize: { width: 1920, height: 1080 },
      });
      if (!sources || !sources.length) return null;
      const img = sources[0].thumbnail;
      const buf = img.toJPEG(70);
      return buf.toString('base64');
    } catch { return null; }
  }

  async _askAI(game, screenBase64) {
    if (!this._apiKey) return { _error: 'No API key configured' };

    const prompt = `${SYSTEM_PROMPT}\n\nLIVE GAME DATA:\n${this._formatGame(game)}\n\nWhat's your callout? JSON only.`;

    // Use Google Gemini (free tier: 15 req/min, vision supported)
    const parts = [];
    if (screenBase64) {
      parts.push({ inlineData: { mimeType: 'image/jpeg', data: screenBase64 } });
    }
    parts.push({ text: prompt });

    const payload = JSON.stringify({
      contents: [{ parts }],
      generationConfig: { maxOutputTokens: 200, temperature: 0.3 },
    });

    const apiPath = `/v1beta/models/gemini-3.8-flash:generateContent`;

    return new Promise((resolve) => {
      const req = https.request({
        hostname: 'generativelanguage.googleapis.com',
        path: apiPath,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': this._apiKey,
        },
      }, (res) => {
        let body = '';
        res.on('data', (c) => body += c);
        res.on('end', () => {
          try {
            const data = JSON.parse(body);
            if (data.error) {
              resolve({ _error: `API error: ${data.error.message || JSON.stringify(data.error)}` });
              return;
            }
            const text = (data.candidates?.[0]?.content?.parts?.[0]?.text || '').replace(/```json?\n?/g, '').replace(/```/g, '').trim();
            if (!text) {
              resolve({ _error: `Empty response: ${body.slice(0, 200)}` });
              return;
            }
            resolve(JSON.parse(text));
          } catch (e) {
            resolve({ _error: `Parse error: ${e.message} — raw: ${body.slice(0, 200)}` });
          }
        });
      });
      req.on('error', (e) => resolve({ _error: `Network error: ${e.message}` }));
      req.write(payload);
      req.end();
    });
  }

  _formatGame(g) {
    if (!g) return 'No game data';
    const me = g.activePlayer;
    const gt = g.gameData?.gameTime || 0;
    const m = Math.floor(gt / 60), s = Math.floor(gt % 60);
    const lines = [`Game: ${m}:${String(s).padStart(2, '0')} | Gold: ${Math.round(me?.currentGold || 0)} | Level: ${me?.level || 0}`];

    if (g.allPlayers && me) {
      const myName = me.riotId || me.summonerName || '';
      const myTeam = (g.allPlayers.find(p => (p.riotId || p.summonerName) === myName) || {}).team;
      const allies = g.allPlayers.filter(p => p.team === myTeam);
      const enemies = g.allPlayers.filter(p => p.team !== myTeam);

      lines.push('\nALLIES:');
      allies.forEach(p => {
        const sc = p.scores || {};
        lines.push(`  ${p.championName} Lv${p.level} ${sc.kills || 0}/${sc.deaths || 0}/${sc.assists || 0} ${sc.creepScore || 0}cs${p.isDead ? ' [DEAD]' : ''}`);
      });
      lines.push('\nENEMIES:');
      enemies.forEach(p => {
        const sc = p.scores || {};
        lines.push(`  ${p.championName} Lv${p.level} ${sc.kills || 0}/${sc.deaths || 0}/${sc.assists || 0} ${sc.creepScore || 0}cs${p.isDead ? ' [DEAD]' : ''}`);
      });
    }

    if (g.events && g.events.length) {
      const recent = g.events.slice(-8);
      lines.push('\nRECENT EVENTS:');
      recent.forEach(e => {
        const t = e.EventTime || 0;
        const em = Math.floor(t / 60), es = Math.floor(t % 60);
        const ts = `${em}:${String(es).padStart(2, '0')}`;
        if (e.EventName === 'ChampionKill') lines.push(`  [${ts}] ${e.KillerName} killed ${e.VictimName}`);
        else if (e.EventName === 'DragonKill') lines.push(`  [${ts}] ${e.KillerName}'s team took ${e.DragonType} Dragon`);
        else if (e.EventName === 'BaronKill') lines.push(`  [${ts}] ${e.KillerName}'s team took Baron`);
        else if (e.EventName === 'HeraldKill') lines.push(`  [${ts}] ${e.KillerName}'s team took Herald`);
        else if (e.EventName === 'TurretKilled') lines.push(`  [${ts}] Turret destroyed`);
      });
    }

    return lines.join('\n');
  }

  speak(text) {
    if (!this._ttsEnabled || !text || text === '...') return;
    if (process.platform === 'win32') {
      const escaped = text.replace(/'/g, "''");
      const voiceLine = this._ttsVoice ? `$s.SelectVoice('${this._ttsVoice}');` : '';
      const rate = Math.round((this._ttsSpeed - 1) * 10);
      exec(
        `powershell -Command "Add-Type -AssemblyName System.Speech; $s = New-Object System.Speech.Synthesis.SpeechSynthesizer; ${voiceLine} $s.Rate=${rate}; $s.Speak('${escaped}')"`,
        { timeout: 15000 }
      );
    }
  }
}

function getAvailableVoices() {
  return new Promise((resolve) => {
    if (process.platform === 'win32') {
      exec(
        `powershell -Command "Add-Type -AssemblyName System.Speech; (New-Object System.Speech.Synthesis.SpeechSynthesizer).GetInstalledVoices() | ForEach-Object { $_.VoiceInfo.Name }"`,
        { timeout: 5000 },
        (err, stdout) => {
          if (err) return resolve([]);
          resolve(stdout.trim().split('\n').filter(Boolean).map(v => v.trim()));
        }
      );
    } else {
      resolve([]);
    }
  });
}

module.exports = { AICoach, getAvailableVoices };
