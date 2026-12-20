// Win-rate data straight from Riot's official API (developer.riotgames.com).
//
// Collects high-elo ranked Solo/Duo games on the current patch and counts, per champion and role:
//  - wins against each lane opponent (who counters whom),
//  - wins with each finished item and each keystone,
//  - for every item, wins against each enemy champion (which items do better against whom),
//  - the order abilities were levelled in (from match timelines), until each champion and role
//    has enough samples.
// Everything is stored on disk per patch and region, so collection can stop and resume.
//
// Rate limits follow Riot's development-key limits (20 requests per second, 100 per 2 minutes).
// A production key from Riot raises these a lot; set RATE below to match it.
//
// Plain Node, no Electron.

const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');

const ROUTING = {
  na1: 'americas', br1: 'americas', la1: 'americas', la2: 'americas',
  euw1: 'europe', eun1: 'europe', tr1: 'europe', ru: 'europe', me1: 'europe',
  kr: 'asia', jp1: 'asia',
  oc1: 'sea', sg2: 'sea', tw2: 'sea', vn2: 'sea',
};
const REGION_NAMES = {
  na1: 'North America', euw1: 'Europe West', eun1: 'Europe Nordic & East', kr: 'Korea', br1: 'Brazil',
  la1: 'Latin America North', la2: 'Latin America South', oc1: 'Oceania', tr1: 'Turkey', ru: 'Russia',
  jp1: 'Japan', me1: 'Middle East', sg2: 'Southeast Asia', tw2: 'Taiwan', vn2: 'Vietnam',
};
const ROLES = { TOP: 'top', JUNGLE: 'jungle', MIDDLE: 'middle', BOTTOM: 'bottom', UTILITY: 'utility' };
const RATE = [{ max: 18, ms: 1000 }, { max: 95, ms: 120000 }]; // a little under the dev-key limits

// Which players' games to learn from. Climbing advice should come from your rank and above.
const BRACKETS = {
  master: { label: 'Master+', apex: ['challengerleagues', 'grandmasterleagues', 'masterleagues'], tiers: [] },
  diamond: { label: 'Diamond+', apex: ['challengerleagues', 'grandmasterleagues', 'masterleagues'], tiers: ['DIAMOND'] },
  emerald: { label: 'Emerald+', apex: ['challengerleagues', 'grandmasterleagues', 'masterleagues'], tiers: ['DIAMOND', 'EMERALD'] },
};

const bump = (obj, key, win) => {
  const v = obj[key] || (obj[key] = [0, 0]);
  v[0] += 1;
  if (win) v[1] += 1;
};
const dig = (obj, ...keys) => keys.reduce((o, k) => o[k] || (o[k] = {}), obj);

// Win rate pulled toward 50% when there are few games, so small samples don't top the lists.
const smoothed = ([g, w], prior = 10) => (w + prior * 0.5) / (g + prior);

class StatsCollector extends EventEmitter {
  constructor(dir) {
    super();
    this.dir = dir;
    this.data = null;
    this.running = false;
    this.calls = [];
  }

  file(patch, region, bracket) {
    return path.join(this.dir, bracket === 'master' ? `${patch}-${region}.json` : `${patch}-${region}-${bracket}.json`);
  }

  // Loads the dataset for a patch, region and rank range (empty if none yet).
  load(patch, region, bracket = 'master') {
    if (!BRACKETS[bracket]) bracket = 'master';
    if (this.data && this.data.patch === patch && this.data.region === region && (this.data.bracket || 'master') === bracket) return this.data;
    try {
      this.data = JSON.parse(fs.readFileSync(this.file(patch, region, bracket), 'utf8'));
      this.data.bracket = bracket;
    } catch {
      this.data = { patch, region, bracket, matches: 0, players: 0, updatedAt: null, seen: [], champs: {}, matchups: {}, items: {}, itemVsChamp: {}, keystones: {}, skills: {} };
    }
    this.seen = new Set(this.data.seen);
    if (!this.data.skills) this.data.skills = {};
    return this.data;
  }

  save() {
    if (!this.data) return;
    fs.mkdirSync(this.dir, { recursive: true });
    this.data.seen = [...this.seen];
    this.data.updatedAt = new Date().toISOString();
    fs.writeFileSync(this.file(this.data.patch, this.data.region, this.data.bracket || 'master'), JSON.stringify(this.data));
  }

  async waitForSlot() {
    for (;;) {
      const now = Date.now();
      this.calls = this.calls.filter((t) => now - t < RATE[RATE.length - 1].ms);
      const wait = Math.max(0, ...RATE.map(({ max, ms }) => {
        const recent = this.calls.filter((t) => now - t < ms);
        return recent.length >= max ? ms - (now - recent[recent.length - max]) + 50 : 0;
      }));
      if (!wait) break;
      this.emit('progress', { ...this.status(), waiting: Math.ceil(wait / 1000) });
      await new Promise((r) => setTimeout(r, Math.min(wait, 5000)));
      if (!this.running) throw new Error('stopped');
    }
    this.calls.push(Date.now());
  }

  async riot(host, urlPath) {
    for (let attempt = 0; attempt < 4; attempt++) {
      if (!this.running) throw new Error('stopped');
      await this.waitForSlot();
      const res = await fetch(`https://${host}.api.riotgames.com${urlPath}`, { headers: { 'X-Riot-Token': this.key }, signal: AbortSignal.timeout(15000) });
      if (res.ok) return res.json();
      if (res.status === 429 || res.status >= 500) {
        const wait = (Number(res.headers.get('retry-after')) || 5) * 1000;
        await new Promise((r) => setTimeout(r, wait));
        continue;
      }
      if (res.status === 401 || res.status === 403) {
        const err = new Error('Riot rejected the API key. Development keys expire every 24 hours; get a fresh one at developer.riotgames.com.');
        err.fatal = true;
        throw err;
      }
      if (res.status === 404) return null;
      throw new Error(`Riot API returned ${res.status}`);
    }
    throw new Error('Riot API kept asking us to slow down. Try again in a few minutes.');
  }

  status() {
    const d = this.data || {};
    return { running: this.running, patch: d.patch, region: d.region, bracket: d.bracket || 'master', bracketLabel: (BRACKETS[d.bracket] || BRACKETS.master).label, matches: d.matches || 0, players: d.players || 0, updatedAt: d.updatedAt, target: this.target };
  }

  // finishedItems: Set of item ids that count as finished items (legendaries and tier-2 boots).
  async collect({ key, region, patch, finishedItems, target = 2000, bracket = 'master' }) {
    if (this.running) return;
    if (!ROUTING[region]) throw new Error('Unknown region');
    this.key = key;
    this.running = true;
    this.target = target;
    this.load(patch, region, bracket);
    const routing = ROUTING[region];
    const range = BRACKETS[this.data.bracket] || BRACKETS.master;
    const finished = finishedItems;
    this.emit('progress', this.status());
    try {
      // Players in the chosen rank range, highest first, mixed so every tier is represented.
      const soft = (err) => { if (err.fatal || err.message === 'stopped') throw err; return null; };
      const groups = [];
      for (const tier of range.apex) {
        const league = await this.riot(region, `/lol/league/v4/${tier}/by-queue/RANKED_SOLO_5x5`);
        groups.push((league?.entries || []).map((e) => e.puuid).filter(Boolean));
      }
      for (const tier of range.tiers) {
        for (const division of ['I', 'II', 'III', 'IV']) {
          const page = await this.riot(region, `/lol/league-exp/v4/entries/RANKED_SOLO_5x5/${tier}/${division}?page=1`).catch(soft)
            || await this.riot(region, `/lol/league/v4/entries/RANKED_SOLO_5x5/${tier}/${division}?page=1`).catch(soft);
          groups.push((page || []).map((e) => e.puuid).filter(Boolean));
        }
      }
      const puuids = [];
      for (let i = 0; puuids.length < 1500 && groups.some((g) => i < g.length); i++) for (const g of groups) if (g[i]) puuids.push(g[i]);
      for (const puuid of puuids) {
        if (!this.running || this.data.matches >= target) break;
        const ids = (await this.riot(routing, `/lol/match/v5/matches/by-puuid/${puuid}/ids?queue=420&type=ranked&start=0&count=20`)) || [];
        this.data.players += 1;
        let oldInARow = 0;
        for (const id of ids) {
          if (!this.running || this.data.matches >= target) break;
          if (this.seen.has(id)) continue;
          this.seen.add(id);
          const match = await this.riot(routing, `/lol/match/v5/matches/${id}`);
          if (!match) continue;
          const version = String(match.info.gameVersion || '').split('.').slice(0, 2).join('.');
          if (version !== patch) {
            // Match lists are newest first: once games are from an older patch, move on.
            if (++oldInARow >= 2) break;
            continue;
          }
          oldInARow = 0;
          if (this.add(match.info, finished)) {
            await this.addSkills(id, match.info, routing);
            this.data.matches += 1;
            if (this.data.matches % 20 === 0) this.save();
            this.emit('progress', this.status());
          }
        }
      }
    } catch (err) {
      if (err.message !== 'stopped') {
        this.running = false;
        this.save();
        this.emit('progress', { ...this.status(), error: err.message });
        return;
      }
    }
    this.running = false;
    this.save();
    this.emit('progress', { ...this.status(), done: true });
  }

  stop() {
    this.running = false;
  }

  // Skill level-up order per player, from the match timeline. Only fetched while some champion and
  // role in this match still needs samples, since it costs a second request per match.
  async addSkills(id, info, routing) {
    const ps = info.participants || [];
    const need = ps.some((p) => {
      const role = ROLES[p.teamPosition];
      const orders = this.data.skills?.[p.championId]?.[role] || {};
      return Object.values(orders).reduce((a, v) => a + v[0], 0) < 40;
    });
    if (!need) return;
    let tl;
    try {
      tl = await this.riot(routing, `/lol/match/v5/matches/${id}/timeline`);
    } catch (err) {
      if (err.fatal || err.message === 'stopped') throw err;
      return;
    }
    const orders = {};
    for (const f of tl?.info?.frames || []) {
      for (const e of f.events || []) {
        if (e.type === 'SKILL_LEVEL_UP' && e.levelUpType === 'NORMAL' && e.skillSlot >= 1 && e.skillSlot <= 4) {
          (orders[e.participantId] || (orders[e.participantId] = [])).push('QWER'[e.skillSlot - 1]);
        }
      }
    }
    for (const p of ps) {
      const seq = (orders[p.participantId] || []).slice(0, 15).join('');
      const role = ROLES[p.teamPosition];
      if (seq.length >= 9 && role) bump(dig(this.data.skills, p.championId, role), seq, !!p.win);
    }
  }

  // Counts one match. Returns false for remakes and games without roles.
  add(info, finished) {
    if ((info.gameDuration || 0) < 600) return false;
    const ps = info.participants || [];
    if (ps.length !== 10 || ps.some((p) => !ROLES[p.teamPosition])) return false;
    const d = this.data;
    for (const p of ps) {
      const role = ROLES[p.teamPosition];
      const cid = p.championId;
      const win = !!p.win;
      const enemies = ps.filter((x) => x.teamId !== p.teamId);
      const opp = enemies.find((x) => x.teamPosition === p.teamPosition);
      bump(dig(d.champs, cid), role, win);
      if (opp) bump(dig(d.matchups, cid, role), opp.championId, win);
      const items = [p.item0, p.item1, p.item2, p.item3, p.item4, p.item5].filter((i) => i && finished.has(i));
      for (const item of new Set(items)) {
        bump(dig(d.items, cid, role), item, win);
        for (const e of enemies) bump(dig(d.itemVsChamp, item), e.championId, win);
      }
      const keystone = p.perks?.styles?.[0]?.selections?.[0]?.perk;
      if (keystone) bump(dig(d.keystones, cid, role), keystone, win);
    }
    return true;
  }
}

// ---- Reading the data ----

// 95% margin of error for a win rate from n games.
const margin = (p, n) => (n ? 1.96 * Math.sqrt((p * (1 - p)) / n) : 1);

function createQueries(d) {
  const has = !!(d && d.matches);
  const wr = (v) => (v ? v[1] / v[0] : null);
  // A champion's overall win rate in a role (smoothed), the baseline matchups are measured against.
  const base = (cid, role) => {
    const v = d?.champs?.[cid]?.[role];
    return v ? smoothed(v, 30) : 0.5;
  };
  // How a matchup went compared to what both champions' usual win rates predict.
  // Positive delta = this pick does better against that opponent than expected: a real counter.
  const measure = (cid, role, oppCid, v) => {
    const winRate = v[1] / v[0];
    const expected = base(cid, role) - base(oppCid, role) + 0.5;
    return { championId: Number(cid), games: v[0], winRate, smoothed: smoothed(v, 20), delta: smoothed(v, 20) - expected, margin: margin(winRate, v[0]) };
  };
  // Counters and best/worst matchups go by who actually wins the matchup, not by "better than both
  // champions' usual win rates predict" (delta): a pick can beat that and still lose the matchup.

  // The role a champion is played in most.
  function mainRole(cid) {
    const roles = d?.champs?.[cid];
    if (!roles) return null;
    return Object.entries(roles).sort((a, b) => b[1][0] - a[1][0])[0]?.[0] || null;
  }
  function champGames(cid) {
    return Object.values(d?.champs?.[cid] || {}).reduce((a, v) => a + v[0], 0);
  }
  function roleShare(cid, role) {
    const roles = d?.champs?.[cid] || {};
    const total = Object.values(roles).reduce((a, v) => a + v[0], 0);
    return total ? (roles[role]?.[0] || 0) / total : 0;
  }
  function matchup(cid, role, oppCid) {
    const v = d?.matchups?.[cid]?.[role]?.[oppCid];
    return v ? measure(cid, role, oppCid, v) : null;
  }
  // Real counters to oppCid in this role: picks that win the matchup, most often first.
  function countersTo(oppCid, role, min = 15, n = 6) {
    const out = [];
    for (const [cid, roles] of Object.entries(d?.matchups || {})) {
      const v = roles[role]?.[oppCid];
      if (v && v[0] >= min) out.push(measure(cid, role, oppCid, v));
    }
    return out.filter((x) => x.winRate >= 0.5).sort((a, b) => b.smoothed - a.smoothed).slice(0, n);
  }
  function matchupsFor(cid, role, min = 15) {
    const all = Object.entries(d?.matchups?.[cid]?.[role] || {})
      .filter(([, v]) => v[0] >= min)
      .map(([opp, v]) => measure(cid, role, opp, v));
    return {
      best: all.filter((x) => x.winRate >= 0.5).sort((a, b) => b.smoothed - a.smoothed).slice(0, 6),
      worst: all.filter((x) => x.winRate < 0.5).sort((a, b) => a.smoothed - b.smoothed).slice(0, 6),
    };
  }
  function itemsFor(cid, role, min = 15, n = 8) {
    const roles = d?.champs?.[cid]?.[role];
    const total = roles ? roles[0] : 0;
    return Object.entries(d?.items?.[cid]?.[role] || {})
      .filter(([, v]) => v[0] >= min)
      .map(([item, v]) => ({ itemId: Number(item), games: v[0], winRate: v[1] / v[0], pickRate: total ? v[0] / total : 0, score: smoothed(v), delta: smoothed(v, 20) - base(cid, role) }))
      .sort((a, b) => b.pickRate * 0.6 + b.score - (a.pickRate * 0.6 + a.score))
      .slice(0, n);
  }
  function keystonesFor(cid, role, min = 15) {
    return Object.entries(d?.keystones?.[cid]?.[role] || {})
      .filter(([, v]) => v[0] >= min)
      .map(([perk, v]) => ({ perkId: Number(perk), games: v[0], winRate: v[1] / v[0] }))
      .sort((a, b) => b.games - a.games);
  }
  // How much better an item does against these enemy champions than it does on average.
  function itemLift(itemId, enemyCids, min = 25) {
    const row = d?.itemVsChamp?.[itemId];
    if (!row) return null;
    const totals = Object.values(row).reduce((a, v) => [a[0] + v[0], a[1] + v[1]], [0, 0]);
    if (!totals[0]) return null;
    const base = totals[1] / totals[0];
    let weight = 0;
    let lift = 0;
    const per = [];
    for (const cid of enemyCids) {
      const v = row[cid];
      if (!v || v[0] < min) continue;
      const l = (v[1] + 20 * base) / (v[0] + 20) - base; // small samples pulled toward the item's average
      lift += l * v[0];
      weight += v[0];
      per.push({ championId: cid, games: v[0], winRate: v[1] / v[0], lift: l });
    }
    return weight ? { lift: lift / weight, games: weight, per } : null;
  }
  // The most common skill order (first 15 level-ups) for a champion in a role.
  function skillOrder(cid, role, min = 8) {
    const orders = Object.entries(d?.skills?.[cid]?.[role] || {}).filter(([, v]) => v[0] >= min);
    if (!orders.length) return null;
    const [order, v] = orders.sort((a, b) => b[1][0] - a[1][0])[0];
    return { order, games: v[0], winRate: v[1] / v[0] };
  }
  // score: 0.5 plus how much better the item does than this champion usually does in the role,
  // so an item on a strong champion doesn't look good just because the champion is.
  function itemWinRate(cid, role, itemId) {
    const v = d?.items?.[cid]?.[role]?.[itemId];
    return v ? { games: v[0], winRate: v[1] / v[0], score: 0.5 + smoothed(v, 20) - base(cid, role) } : null;
  }

  return { has, champGames, matches: d?.matches || 0, patch: d?.patch, region: d?.region, bracket: d?.bracket || 'master', bracketLabel: (BRACKETS[d?.bracket] || BRACKETS.master).label, mainRole, roleShare, matchup, countersTo, matchupsFor, itemsFor, keystonesFor, itemLift, itemWinRate, skillOrder, wr };
}

module.exports = { StatsCollector, createQueries, ROUTING, REGION_NAMES, BRACKETS };
