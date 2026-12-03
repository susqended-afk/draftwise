// LP and session tracker: your rank over time, the LP each ranked game won or lost, and how the
// current session is going (wins, losses, LP, streak) against a goal.
//
// After every game the League client keeps an "LP change" record (game, LP delta, new rank); the
// tracker saves each one it sees, plus a snapshot of your rank whenever it changes. Stored per account
// in the app's data folder.
//
// Plain Node: main.js passes in the client connection and the folder.

const fs = require('fs');
const path = require('path');

const TIERS = ['IRON', 'BRONZE', 'SILVER', 'GOLD', 'PLATINUM', 'EMERALD', 'DIAMOND'];
const DIVS = { IV: 0, III: 1, II: 2, I: 3 };
const SESSION_GAP = 3 * 60 * 60 * 1000; // a 3-hour break starts a new session

// One number for a rank, so LP across divisions and tiers can be compared: Iron IV 0 LP = 0,
// each division 100, Master+ continues from Diamond I.
function ladder(tier, division, lp) {
  const t = TIERS.indexOf(String(tier).toUpperCase());
  if (t >= 0) return t * 400 + (DIVS[division] ?? 0) * 100 + (lp || 0);
  if (['MASTER', 'GRANDMASTER', 'CHALLENGER'].includes(String(tier).toUpperCase())) return TIERS.length * 400 + (lp || 0);
  return null;
}

function createSession(dir) {
  let file = null;
  let store = { snapshots: [], games: [] };

  function load(puuid) {
    const f = path.join(dir, `ranked-${String(puuid).replace(/[^\w-]/g, '')}.json`);
    if (f === file) return;
    file = f;
    try {
      store = JSON.parse(fs.readFileSync(file, 'utf8'));
      store.snapshots ||= [];
      store.games ||= [];
    } catch {
      store = { snapshots: [], games: [] };
    }
  }
  function save() {
    if (!file) return;
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file, JSON.stringify(store));
  }

  // Reads your current rank and the latest LP change from the client; returns true if anything new.
  // timeOf(gameId): when that game ended (from your saved games), so an LP record read later still
  // lands in the right session.
  async function update(lcu, { timeOf = () => null } = {}) {
    if (!lcu.connected || !lcu.summoner?.puuid) return false;
    load(lcu.summoner.puuid);
    let changed = false;
    const [stats, note] = await Promise.all([
      lcu.get('/lol-ranked/v1/current-ranked-stats').catch(() => null),
      lcu.get('/lol-ranked/v1/current-lp-change-notification').catch(() => null),
    ]);
    for (const [queue, key] of [['solo', 'RANKED_SOLO_5x5'], ['flex', 'RANKED_FLEX_SR']]) {
      const q = stats?.queueMap?.[key];
      if (!q || !q.tier || q.tier === 'NONE') continue;
      const snap = { at: Date.now(), queue, tier: q.tier, division: q.division, lp: q.leaguePoints, wins: q.wins, losses: q.losses };
      const last = [...store.snapshots].reverse().find((s) => s.queue === queue);
      if (!last || last.tier !== snap.tier || last.division !== snap.division || last.lp !== snap.lp || last.wins !== snap.wins || last.losses !== snap.losses) {
        // A finished game with no LP record (e.g. the app was closed): count it from the snapshots.
        if (last && snap.wins + snap.losses === last.wins + last.losses + 1) {
          const recent = store.games.find((g) => g.queue === queue && Date.now() - g.at < 10 * 60 * 1000);
          if (!recent) store.games.push({ at: snap.at, queue, gameId: null, delta: (ladder(snap.tier, snap.division, snap.lp) ?? 0) - (ladder(last.tier, last.division, last.lp) ?? 0), win: snap.wins > last.wins, estimated: true });
        }
        store.snapshots.push(snap);
        changed = true;
      }
    }
    if (note && note.gameId && note.changeReason === 'GAME_END' && !store.games.some((g) => g.gameId === note.gameId)) {
      const queue = note.queueType === 'RANKED_FLEX_SR' ? 'flex' : 'solo';
      // Replace a game estimated from snapshots in the last few minutes with the exact record.
      const est = store.games.findIndex((g) => g.estimated && g.queue === queue && Date.now() - g.at < 10 * 60 * 1000);
      const game = { at: timeOf(note.gameId) || Date.now(), queue, gameId: note.gameId, delta: note.leaguePointsDelta, win: note.leaguePointsDelta > 0 || (note.leaguePointsDelta === 0 && note.winStreak > 0), tier: note.tier, division: note.division, lp: note.leaguePoints };
      if (est >= 0) store.games[est] = { ...game, at: store.games[est].at };
      else store.games.push(game);
      changed = true;
    }
    if (store.snapshots.length > 400) store.snapshots = store.snapshots.slice(-400);
    if (store.games.length > 400) store.games = store.games.slice(-400);
    if (changed) save();
    return changed;
  }

  function summary(goal = 0) {
    const out = {};
    for (const queue of ['solo', 'flex']) {
      const snaps = store.snapshots.filter((s) => s.queue === queue);
      const cur = snaps[snaps.length - 1];
      if (!cur) continue;
      const games = store.games.filter((g) => g.queue === queue).sort((a, b) => b.at - a.at);
      // This session: games back to the first 3-hour break (empty if the last game was over 3 hours ago).
      const session = [];
      let prev = Date.now();
      for (const g of games) {
        if (prev - g.at > SESSION_GAP) break;
        session.push(g);
        prev = g.at;
      }
      let streak = 0;
      for (const g of games) {
        if (!streak) streak = g.win ? 1 : -1;
        else if ((streak > 0) === g.win) streak += streak > 0 ? 1 : -1;
        else break;
      }
      const lp = session.reduce((n, g) => n + (g.delta || 0), 0);
      out[queue] = {
        current: { tier: cur.tier, division: cur.division, lp: cur.lp, wins: cur.wins, losses: cur.losses, ladder: ladder(cur.tier, cur.division, cur.lp) },
        session: { games: session.length, wins: session.filter((g) => g.win).length, losses: session.filter((g) => !g.win).length, lp, goal, goalReached: goal > 0 && lp >= goal },
        streak,
        games: games.slice(0, 12).map((g) => ({ at: g.at, delta: g.delta, win: g.win, estimated: !!g.estimated })),
        history: snaps.slice(-40).map((s) => ({ at: s.at, ladder: ladder(s.tier, s.division, s.lp), tier: s.tier, division: s.division, lp: s.lp })),
      };
    }
    return out;
  }

  return { load, update, summary };
}

module.exports = { createSession, ladder };
