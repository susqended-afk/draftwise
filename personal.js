// Your own games, from the League client's match history (no Riot key needed).
//
// The client only ever returns your latest 20 games, so Draftwise saves each game it sees and
// keeps adding new ones after you play: the history grows the more you use it. From it:
//  - your champion pool per role (games, wins),
//  - your record against each lane opponent (overall and per champion you played),
//  - the lane opponents you've lost to most (shown on the profile; too few games each to be ban reasons),
//  - how much your record on a champion says about you on it (trust, estimate).
// Stored per account in the app's data folder. Nothing leaves your PC.
//
// Plain Node, no Electron: main.js passes in the client connection and the folder.

const fs = require('fs');
const path = require('path');

const SR_QUEUES = new Set([400, 420, 430, 440, 480, 490, 700]); // Summoner's Rift: draft, ranked, blind, flex, swiftplay, quickplay, clash
const RANKED = new Set([420, 440]);

// Legacy lane/role fields in the client's game details -> our role names.
// The support item (and its upgrades): only supports buy it. These are the ones known when this was
// written; learnSupportItems adds whatever the live patch has, so a reworked or new support item
// still marks its owner as the support.
const SUPPORT_ITEMS = new Set([3865, 3866, 3867, 3869, 3870, 3871, 3876, 3877]);

// Riot's item.json: the support quest item and its upgrades are the Summoner's Rift lane items that
// pay gold over time (tags Lane and GoldPer).
function supportItemIds(itemJson) {
  const ids = [];
  for (const [id, it] of Object.entries((itemJson && itemJson.data) || {})) {
    const t = it.tags || [];
    if (it.maps?.['11'] && Number(id) <= 99999 && t.includes('GoldPer') && t.includes('Lane')) ids.push(Number(id));
  }
  return ids;
}
function learnSupportItems(itemJson) {
  for (const id of supportItemIds(itemJson)) SUPPORT_ITEMS.add(id);
}

// s: the player's end-of-game stats and minutes: the game length, to tell supports from bot laners when
// the client doesn't say which is which.
function roleOf(t, s = null, minutes = 0) {
  const lane = String(t?.lane || '').toUpperCase();
  const role = String(t?.role || '').toUpperCase();
  if (lane === 'TOP') return 'top';
  if (lane === 'JUNGLE') return 'jungle';
  if (lane === 'MIDDLE' || lane === 'MID') return 'middle';
  if (lane === 'BOTTOM' || lane === 'BOT') {
    if (s && minutes >= 10) {
      const items = [s.item0, s.item1, s.item2, s.item3, s.item4, s.item5, s.item6];
      if (items.some((id) => SUPPORT_ITEMS.has(id)) || (s.totalMinionsKilled || 0) / minutes < 2.5) return 'utility';
      return 'bottom';
    }
    return role === 'DUO_SUPPORT' ? 'utility' : 'bottom';
  }
  return '';
}

const rate = (w, g) => (g ? w / g : 0);
// Pulls small samples toward 50% so 1-0 doesn't outrank 14-6.
const score = (w, g) => (w + 2) / (g + 4);
// Lower bound of the 80% Wilson interval: how good a record is, counting how sure we can be.
function wilson(w, g, z = 1.28) {
  if (!g) return 0;
  const p = w / g;
  return (p + (z * z) / (2 * g) - z * Math.sqrt((p * (1 - p) + (z * z) / (4 * g)) / g)) / (1 + (z * z) / g);
}

function createPersonal(dir) {
  let file = null;
  let store = { games: {} };
  let syncing = false;

  function load(puuid) {
    const f = path.join(dir, `games-${String(puuid).replace(/[^\w-]/g, '')}.json`);
    if (f === file) return;
    file = f;
    try {
      store = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (!store.games) store.games = {};
      // Support games saved as bot lane before 0.17: the support item gives them away. Reviewed again.
      for (const g of Object.values(store.games)) {
        if (g.role !== 'bottom' || !(g.items || []).some((id) => SUPPORT_ITEMS.has(id))) continue;
        g.role = 'utility';
        g.opp = null;
        delete g.review;
        delete g.noReview;
      }
    } catch {
      store = { games: {} };
    }
  }
  function save() {
    if (!file) return;
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file, JSON.stringify(store));
  }

  function summarize(full, puuid) {
    const ids = full.participantIdentities || [];
    const me = ids.find((x) => x.player?.puuid === puuid);
    if (!me) return null;
    const ps = full.participants || [];
    const mine = ps.find((p) => p.participantId === me.participantId);
    if (!mine) return null;
    const minutes = (full.gameDuration || 0) / 60;
    const role = roleOf(mine.timeline, mine.stats, minutes);
    const enemies = ps.filter((p) => p.teamId !== mine.teamId);
    const opp = role ? enemies.find((p) => roleOf(p.timeline, p.stats, minutes) === role) : null;
    const s = mine.stats || {};
    return {
      id: full.gameId,
      created: full.gameCreation,
      queue: full.queueId,
      patch: String(full.gameVersion || '').split('.').slice(0, 2).join('.'),
      duration: full.gameDuration,
      champ: mine.championId,
      role,
      win: !!s.win,
      kda: [s.kills || 0, s.deaths || 0, s.assists || 0],
      items: [s.item0, s.item1, s.item2, s.item3, s.item4, s.item5].filter(Boolean),
      opp: opp ? opp.championId : null,
      enemies: enemies.map((p) => p.championId),
      allies: ps.filter((p) => p.teamId === mine.teamId && p !== mine).map((p) => p.championId),
    };
  }

  // Adds any of your latest games that aren't saved yet. lcu: a connected LCU instance.
  async function sync(lcu) {
    if (syncing || !lcu.connected || !lcu.summoner?.puuid) return 0;
    syncing = true;
    let added = 0;
    try {
      const puuid = lcu.summoner.puuid;
      load(puuid);
      const list = await lcu.get('/lol-match-history/v1/products/lol/current-summoner/matches?begIndex=0&endIndex=19');
      for (const g of list?.games?.games || []) {
        if (!SR_QUEUES.has(g.queueId) || store.games[g.gameId] || (g.gameDuration || 0) < 600) continue;
        try {
          const sum = summarize(await lcu.get(`/lol-match-history/v1/games/${g.gameId}`), puuid);
          if (sum) {
            store.games[g.gameId] = sum;
            added += 1;
          }
        } catch {}
      }
      if (added) save();
    } finally {
      syncing = false;
    }
    return added;
  }

  const all = () => Object.values(store.games);

  function pool(role) {
    const by = new Map();
    for (const g of all()) {
      if (role && g.role !== role) continue;
      const v = by.get(g.champ) || { championId: g.champ, games: 0, wins: 0, ranked: 0 };
      v.games += 1;
      if (g.win) v.wins += 1;
      if (RANKED.has(g.queue)) v.ranked += 1;
      by.set(g.champ, v);
    }
    return [...by.values()].map((v) => ({ ...v, winRate: rate(v.wins, v.games), score: wilson(v.wins, v.games) })).sort((a, b) => b.score - a.score || b.games - a.games);
  }

  // How much your own record on a champion says about how you'll do on it, measured from your games:
  // your results per champion (3+ games) are compared with the spread chance alone would give. The
  // real part becomes K in games / (games + K): how many games of a champion it takes before your
  // record there counts as much as your overall win rate. For the first user it was K = 19 (an 11-point
  // real spread between champions, several times what counter-picking is worth). With too little data
  // (under 8 champions or 60 games) or no real spread, a cautious K = 60 is used.
  // Returns { overall, k, measured }.
  function trust() {
    const games = all();
    const n = games.length;
    const p = n ? games.filter((g) => g.win).length / n : 0.5;
    const by = new Map();
    for (const g of games) { const v = by.get(g.champ) || { n: 0, w: 0 }; v.n++; if (g.win) v.w++; by.set(g.champ, v); }
    const cs = [...by.values()].filter((v) => v.n >= 3);
    const N = cs.reduce((s, v) => s + v.n, 0);
    if (cs.length < 8 || N < 60 || p <= 0 || p >= 1) return { overall: p, k: 60, measured: false };
    const chi = cs.reduce((s, v) => s + (v.w - v.n * p) ** 2 / (v.n * p * (1 - p)), 0);
    const tau2 = ((chi - cs.length) * p * (1 - p)) / N;
    if (tau2 <= 0) return { overall: p, k: 60, measured: true };
    return { overall: p, k: Math.max(10, Math.min(200, Math.round((p * (1 - p)) / tau2))), measured: true };
  }
  // Your estimated win rate on a champion: your overall win rate plus as much of your record on it as
  // its games can be trusted. edge: that minus your overall win rate.
  function estimate(v, t = trust()) {
    if (!v || !v.games) return { winRate: t.overall, edge: 0 };
    const w = v.games / (v.games + t.k);
    const edge = w * (v.wins / v.games - t.overall);
    return { winRate: t.overall + edge, edge };
  }

  // Your record against a lane opponent (all your champions, and on a given champion).
  function versus(oppId, champId) {
    const games = all().filter((g) => g.opp === oppId);
    const on = champId ? games.filter((g) => g.champ === champId) : [];
    const sum = (xs) => ({ games: xs.length, wins: xs.filter((g) => g.win).length });
    return { overall: sum(games), onChamp: champId ? sum(on) : null };
  }

  // Lane opponents that beat you most (in a role, or overall): ban candidates.
  function toughest(role, n = 3) {
    const by = new Map();
    for (const g of all()) {
      if (!g.opp || (role && g.role !== role)) continue;
      const v = by.get(g.opp) || { championId: g.opp, games: 0, wins: 0 };
      v.games += 1;
      if (g.win) v.wins += 1;
      by.set(g.opp, v);
    }
    return [...by.values()].filter((v) => v.games >= 2 && v.wins / v.games < 0.5).map((v) => ({ ...v, losses: v.games - v.wins, score: score(v.wins, v.games) })).sort((a, b) => a.score - b.score || b.games - a.games).slice(0, n);
  }

  function summary() {
    const games = all();
    const roles = {};
    for (const g of games) roles[g.role || 'other'] = (roles[g.role || 'other'] || 0) + 1;
    const mainRole = Object.entries(roles).filter(([r]) => r !== 'other').sort((a, b) => b[1] - a[1])[0]?.[0] || '';
    return { games: games.length, wins: games.filter((g) => g.win).length, roles, mainRole, since: games.length ? Math.min(...games.map((g) => g.created)) : null };
  }

  // Post-game reviews are kept with the game they describe.
  function saveReview(id, review) {
    if (!store.games[id]) return;
    store.games[id].review = review;
    save();
  }
  function latestReview() {
    return all().filter((g) => g.review).sort((a, b) => b.created - a.created)[0]?.review || null;
  }
  function reviews(n = 10) {
    return all().filter((g) => g.review).sort((a, b) => b.created - a.created).slice(0, n).map((g) => g.review);
  }
  function needsReview() {
    return all().filter((g) => !g.review && !g.noReview).sort((a, b) => b.created - a.created)[0] || null;
  }
  function markNoReview(id) {
    if (store.games[id]) { store.games[id].noReview = true; save(); }
  }

  // When to stop: how you do after losing streaks and late at night, from your saved games. A
  // "session" is games less than 3 hours apart.
  function tilt() {
    const games = all().sort((a, b) => a.created - b.created);
    const after = { 2: { games: 0, wins: 0 }, 3: { games: 0, wins: 0 } };
    const late = { games: 0, wins: 0 };
    const day = { games: 0, wins: 0 };
    let streak = 0; // losses in a row before this game, same session
    let prevEnd = 0;
    for (const g of games) {
      if (g.created - prevEnd > 3 * 60 * 60 * 1000) streak = 0;
      for (const k of [2, 3]) if (streak >= k) { after[k].games += 1; if (g.win) after[k].wins += 1; }
      const hour = new Date(g.created).getHours();
      const bucket = hour < 5 ? late : day;
      bucket.games += 1;
      if (g.win) bucket.wins += 1;
      streak = g.win ? 0 : streak + 1;
      prevEnd = g.created + (g.duration || 0) * 1000;
    }
    const recent = Date.now() - prevEnd < 3 * 60 * 60 * 1000;
    return { after, late, day, currentLosses: recent ? streak : 0, games: games.length };
  }

  return { load, sync, pool, versus, toughest, summary, all, trust, estimate, saveReview, latestReview, needsReview, markNoReview, tilt, reviews };
}

module.exports = { createPersonal, roleOf, learnSupportItems, supportItemIds, SUPPORT_ITEMS };
