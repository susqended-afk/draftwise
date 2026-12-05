// Talks to the League client running on this PC (the "LCU" API).
//
// While the client is open it serves a local HTTPS API on 127.0.0.1. The port and password are
// in the "lockfile" in the install folder, and on the LeagueClientUx.exe command line. Nothing
// here leaves the PC: every request goes to 127.0.0.1.
//
// Emits: 'status' ({ connected, phase, summoner }), 'champselect' (session or null).

const https = require('https');
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { EventEmitter } = require('events');

// The client uses its own self-signed certificate. We only ever talk to 127.0.0.1 with it.
const agent = new https.Agent({ rejectUnauthorized: false, keepAlive: true });

const COMMON_DIRS = [
  'C:\\Riot Games\\League of Legends',
  'D:\\Riot Games\\League of Legends',
  'E:\\Riot Games\\League of Legends',
  path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Riot Games', 'League of Legends'),
];

function readLockfile(dir) {
  try {
    const [, , port, password, protocol] = fs.readFileSync(path.join(dir, 'lockfile'), 'utf8').trim().split(':');
    if (port && password) return { port: Number(port), password, protocol: protocol || 'https' };
  } catch {}
  return null;
}

// Fallback: read the port and password from the running client's command line.
function fromProcess() {
  if (process.platform !== 'win32') return Promise.resolve(null);
  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', "(Get-CimInstance Win32_Process -Filter \"Name='LeagueClientUx.exe'\").CommandLine"],
      { windowsHide: true, timeout: 8000 },
      (err, out) => {
        const s = String(out || '');
        const port = s.match(/--app-port=(\d+)/)?.[1];
        const password = s.match(/--remoting-auth-token=([\w-]+)/)?.[1];
        const dir = s.match(/--install-directory=([^"]+?)(?:"|\s--)/)?.[1];
        resolve(port && password ? { port: Number(port), password, protocol: 'https', dir: dir?.trim() } : null);
      }
    );
  });
}

class LCU extends EventEmitter {
  constructor() {
    super();
    this.creds = null;
    this.installDir = null;
    this.phase = 'None';
    this.summoner = null;
    this.lastSession = '';
    this.timer = null;
    this.lastProcessCheck = 0;
    this.misses = 0; // requests in a row that got no answer
    this.lastError = '';
  }

  get connected() {
    return !!this.creds;
  }

  request(method, urlPath, body, timeout = 8000) {
    if (!this.creds) return Promise.reject(new Error('League client is not running'));
    const { port, password } = this.creds;
    const data = body === undefined ? null : JSON.stringify(body);
    return new Promise((resolve, reject) => {
      const req = https.request(
        {
          host: '127.0.0.1',
          port,
          path: urlPath,
          method,
          agent,
          timeout,
          headers: {
            Authorization: 'Basic ' + Buffer.from(`riot:${password}`).toString('base64'),
            Accept: 'application/json',
            ...(data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {}),
          },
        },
        (res) => {
          let raw = '';
          res.on('data', (c) => (raw += c));
          res.on('end', () => {
            let json = null;
            try { json = raw ? JSON.parse(raw) : null; } catch {}
            if (res.statusCode >= 200 && res.statusCode < 300) resolve(json);
            else {
              const err = new Error(json?.message || `Client returned ${res.statusCode}`);
              err.status = res.statusCode;
              reject(err);
            }
          });
        }
      );
      req.on('timeout', () => req.destroy(new Error('Client did not answer')));
      req.on('error', reject);
      if (data) req.write(data);
      req.end();
    });
  }

  get(p, timeout) { return this.request('GET', p, undefined, timeout); }

  start() {
    const tick = async () => {
      try { await this.poll(); } catch {}
      this.timer = setTimeout(tick, this.phase === 'ChampSelect' ? 1000 : 2000);
    };
    tick();
  }

  stop() {
    clearTimeout(this.timer);
  }

  async findCreds() {
    for (const dir of [this.installDir, ...COMMON_DIRS].filter(Boolean)) {
      const c = readLockfile(dir);
      if (c) { this.installDir = dir; return c; }
    }
    // Asking Windows for the process list is slower, so only do it every 10 seconds.
    if (Date.now() - this.lastProcessCheck < 10000) return null;
    this.lastProcessCheck = Date.now();
    const c = await fromProcess();
    if (c?.dir) this.installDir = c.dir;
    return c;
  }

  async poll() {
    if (!this.creds) {
      const creds = await this.findCreds();
      if (!creds) return;
      this.creds = creds;
      try {
        this.summoner = await this.get('/lol-summoner/v1/current-summoner');
      } catch (err) {
        // Client is still starting up (or the lockfile was stale). Try again next tick.
        this.lastError = `sign-in check: ${String(err.code || err.message || err)}`;
        this.creds = null;
        return;
      }
      this.misses = 0;
      this.emitStatus();
    }

    let phase;
    try {
      phase = await this.get('/lol-gameflow/v1/gameflow-phase');
    } catch (err) {
      if (err.status) return; // client answered with an error; keep the connection
      // No answer. A closed client refuses the connection straight away; a busy one (it slows
      // right down while a game is running, TFT especially) just times out now and then. Only a
      // refusal, or several misses in a row, counts as the client being gone.
      this.lastError = String(err.code || err.message || err);
      this.misses++;
      if (err.code === 'ECONNREFUSED' ? this.misses >= 2 : this.misses >= 8) this.disconnect();
      return;
    }
    this.misses = 0;
    if (phase !== this.phase) {
      this.phase = phase;
      if (phase !== 'ChampSelect') this.emitSession(null);
      this.emitStatus();
    }
    if (phase === 'ChampSelect') {
      try {
        this.emitSession(await this.get('/lol-champ-select/v1/session'));
      } catch {}
    }
  }

  emitSession(session) {
    const key = session ? JSON.stringify([session.myTeam, session.theirTeam, session.bans, session.timer?.phase, session.actions]) : '';
    if (key === this.lastSession) return;
    this.lastSession = key;
    this.emit('champselect', session);
  }

  disconnect() {
    if (!this.creds) return;
    this.creds = null;
    this.summoner = null;
    this.phase = 'None';
    this.emitSession(null);
    this.emitStatus();
  }

  emitStatus() {
    this.emit('status', { connected: this.connected, phase: this.phase, summoner: this.summoner, lastError: this.lastError });
  }

  // ---- Features ----

  async rankedFor(puuid) {
    const stats = await this.get(puuid ? `/lol-ranked/v1/ranked-stats/${encodeURIComponent(puuid)}` : '/lol-ranked/v1/current-ranked-stats');
    const q = stats?.queueMap || {};
    const pick = (x) => (x && x.tier && x.tier !== 'NONE' ? { tier: x.tier, division: x.division, lp: x.leaguePoints, wins: x.wins, losses: x.losses } : null);
    return { solo: pick(q.RANKED_SOLO_5x5), flex: pick(q.RANKED_FLEX_SR) };
  }

  async summonerByPuuid(puuid) {
    return this.get(`/lol-summoner/v2/summoners/puuid/${encodeURIComponent(puuid)}`);
  }

  async mastery() {
    const list = await this.get('/lol-champion-mastery/v1/local-player/champion-mastery');
    return (Array.isArray(list) ? list : []).slice(0, 8).map((m) => ({ championId: m.championId, level: m.championLevel, points: m.championPoints }));
  }

  async matches(count = 20) {
    const data = await this.get(`/lol-match-history/v1/products/lol/current-summoner/matches?begIndex=0&endIndex=${count - 1}`);
    return (data?.games?.games || []).map((g) => {
      const p = g.participants?.[0] || {};
      const s = p.stats || {};
      return {
        id: g.gameId,
        queueId: g.queueId,
        mode: g.gameMode,
        created: g.gameCreation,
        duration: g.gameDuration,
        championId: p.championId,
        win: !!s.win,
        kills: s.kills || 0,
        deaths: s.deaths || 0,
        assists: s.assists || 0,
        cs: (s.totalMinionsKilled || 0) + (s.neutralMinionsKilled || 0),
      };
    });
  }

  // The server this account plays on, e.g. "NA" (cached).
  async region() {
    if (this.regionCode) return this.regionCode;
    const r = await this.get('/riotclient/region-locale').catch(() => null);
    if (r && r.region) this.regionCode = String(r.region).toUpperCase();
    return this.regionCode || null;
  }

  // The players in the current game (from the loading screen on): puuid, champion, position and
  // queue role preferences for both teams.
  async gamePlayers() {
    const s = await this.get('/lol-gameflow/v1/session');
    const gd = s?.gameData;
    if (!gd || !gd.gameId) return null;
    const me = this.summoner?.puuid;
    const side = (gd.teamOne || []).some((p) => p.puuid === me) ? 'teamOne' : 'teamTwo';
    const map = (list, ally) => (list || []).filter((p) => p.championId).map((p) => ({ puuid: p.puuid, championId: p.championId, position: String(p.selectedPosition || '').toLowerCase(), roleInfo: p.selectedRole || '', ally, isMe: p.puuid === me }));
    return {
      gameId: gd.gameId,
      queueId: gd.queue?.id || 0,
      players: [...map(gd[side], true), ...map(side === 'teamOne' ? gd.teamTwo : gd.teamOne, false)],
    };
  }

  // Another player's latest games (the client's own match history, up to 20).
  async matchesOf(puuid) {
    // Another player's history can take the client several seconds the first time.
    const url = `/lol-match-history/v1/products/lol/${encodeURIComponent(puuid)}/matches?begIndex=0&endIndex=19`;
    const data = await this.get(url, 20000).catch(() => this.get(url, 20000));
    return (data?.games?.games || []).map((g) => {
      const p = g.participants?.[0] || {};
      const s = p.stats || {};
      return {
        queueId: g.queueId, created: g.gameCreation, duration: g.gameDuration, championId: p.championId, win: !!s.win,
        lane: String(p.timeline?.lane || '').toLowerCase(), role: String(p.timeline?.role || ''),
        kills: s.kills || 0, deaths: s.deaths || 0, assists: s.assists || 0,
        cs: (s.totalMinionsKilled || 0) + (s.neutralMinionsKilled || 0), vision: s.visionScore || 0,
      };
    });
  }

  // Mastery points per champion for any player (the local player when puuid is omitted).
  async masteryOf(puuid) {
    const list = await this.get(puuid ? `/lol-champion-mastery/v1/${encodeURIComponent(puuid)}/champion-mastery` : '/lol-champion-mastery/v1/local-player/champion-mastery');
    return Object.fromEntries((Array.isArray(list) ? list : []).map((m) => [m.championId, { level: m.championLevel, points: m.championPoints, lastPlayed: m.lastPlayTime }]));
  }

  // Each champion's usual roles according to the client, e.g. { 103: ['middle'], 238: ['jungle', 'middle'] }.
  // Lets us work out who the enemy laner is in champion select without any win-rate data.
  async championPositions() {
    if (this.positions) return this.positions;
    const raw = await this.get('/lol-perks/v1/recommended-champion-positions');
    const out = {};
    for (const [id, v] of Object.entries(raw || {})) {
      const list = Array.isArray(v) ? v : v?.recommendedPositions || [];
      out[id] = list.map((p) => String(p).toLowerCase()).filter((p) => ['top', 'jungle', 'middle', 'bottom', 'utility'].includes(p));
    }
    if (Object.keys(out).length) this.positions = out;
    return out;
  }

  // Riot's own recommended rune pages for a champion and role.
  async recommendedRunes(championId, position, mapId = 11) {
    const tries = [position, position?.toUpperCase(), 'NONE', 'none'].filter((v, i, a) => v && a.indexOf(v) === i);
    for (const pos of tries) {
      try {
        const pages = await this.get(`/lol-perks/v1/recommended-pages/champion/${championId}/position/${pos}/map/${mapId}`);
        if (Array.isArray(pages) && pages.length) {
          return pages.map((p) => ({
            primaryStyleId: p.primaryPerkStyleId,
            subStyleId: p.secondaryPerkStyleId,
            perkIds: (p.perks || []).map((x) => x.id),
            keystoneName: p.keystone?.name || p.perks?.[0]?.name || '',
            position: p.position || pos,
          }));
        }
      } catch {}
    }
    return [];
  }

  // Puts a build into the in-game shop as an item set for one champion. Only ever replaces a set
  // Draftwise made; every other set (yours, U.GG's...) is sent back exactly as it was.
  async importItemSet(champKey, title, blocks) {
    const sid = this.summoner?.summonerId;
    if (!sid) throw new Error('League client is not ready');
    const url = `/lol-item-sets/v1/item-sets/${sid}/sets`;
    const cur = await this.get(url);
    if (!cur || !Array.isArray(cur.itemSets)) throw new Error("Couldn't read your item sets");
    const others = cur.itemSets.filter((s) => !/^draftwise/i.test(String(s.title || '')));
    const set = {
      associatedChampions: [Number(champKey)],
      associatedMaps: [11],
      blocks: blocks.filter((b) => b.items.length).map((b) => {
        const counts = new Map();
        for (const id of b.items) counts.set(String(id), (counts.get(String(id)) || 0) + 1);
        return { hideIfSummonerSpell: '', showIfSummonerSpell: '', type: b.type.slice(0, 60), items: [...counts].map(([id, count]) => ({ count, id })) };
      }),
      map: 'any',
      mode: 'any',
      preferredItemSlots: [],
      sortrank: 0,
      startedFrom: 'blank',
      title: title.slice(0, 75),
      type: 'custom',
      uid: require('crypto').randomUUID(),
    };
    await this.request('PUT', url, { accountId: cur.accountId, itemSets: [set, ...others], timestamp: Date.now() });
    return true;
  }

  // Writes a rune page into the client and selects it. Only ever replaces a page Draftwise made.
  async importRunes(page, name) {
    const pages = await this.get('/lol-perks/v1/pages');
    const inventory = await this.get('/lol-perks/v1/inventory').catch(() => null);
    const ours = pages.find((p) => p.isDeletable && /^draftwise/i.test(String(p.name)));
    if (ours) await this.request('DELETE', `/lol-perks/v1/pages/${ours.id}`);
    const editable = pages.filter((p) => p.isDeletable && p !== ours).length;
    const limit = inventory?.ownedPageCount;
    if (limit && editable >= limit) {
      const err = new Error('Your rune pages are full. Delete one in the League client, then try again.');
      err.full = true;
      throw err;
    }
    await this.request('POST', '/lol-perks/v1/pages', {
      name: `DraftWise: ${name}`.slice(0, 50),
      primaryStyleId: page.primaryStyleId,
      subStyleId: page.subStyleId,
      selectedPerkIds: page.perkIds,
      current: true,
    });
    return true;
  }

  // Sets your two summoner spells in champion select. A spell you already have keeps its key,
  // so Flash stays on D or F wherever you put it.
  async setSpells(ids) {
    const want = [...new Set((ids || []).map(Number).filter(Boolean))].slice(0, 2);
    if (want.length < 2) throw new Error('No summoner spell recommendation yet.');
    const s = await this.get('/lol-champ-select/v1/session').catch(() => ({}));
    const me = (s.myTeam || []).find((p) => p.cellId === s.localPlayerCellId);
    if (!me) throw new Error('Not in champion select.');
    let [d, f] = want;
    if (me.spell2Id === d || me.spell1Id === f) [d, f] = [f, d];
    if (me.spell1Id === d && me.spell2Id === f) return { spell1Id: d, spell2Id: f, changed: false };
    await this.request('PATCH', '/lol-champ-select/v1/session/my-selection', { spell1Id: d, spell2Id: f });
    return { spell1Id: d, spell2Id: f, changed: true };
  }
}

module.exports = { LCU };
