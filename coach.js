// Champion pool coach: a small pool per role (a main and two backups) that you actually win on, that
// is strong this patch, and whose backups cover the main's bad matchups. Plus champions worth
// dropping. Climbing comes faster from a few champions played well than from many played a bit.
//
// Plain Node: main.js gathers the inputs (your games, mastery, OP.GG lane data) and the coverage
// numbers, this file does the scoring.

const TIER_NAMES = ['OP', 'S', 'A', 'B', 'C', 'D'];
const TIER_BONUS = [2.2, 1.6, 0.8, 0, -0.8, -1.6];

// Scores every champion you could play in a role, in win-rate points:
//  - strength: the champion's win rate in this role at your rank (main.js passes your rank's numbers),
//    pulled toward 50% by 1,000 games;
//  - you: your own record on it, trusted by its games as measured from your history (personal.trust:
//    for the first user, champions really differed by about 11 points for them, far more than
//    counter-picking is worth, so a strong record on a champion counts for a lot);
//  - comfort: mastery points, for champions you've played outside the games DraftWise has seen.
// pool: your record per champion in this role [{ championId, games, wins }]
// mastery: { championId: { points } }; lane: { name: { winRate, tier, play } }
// champs: [{ key, name, id }]; positions: { key: ['jungle', ...] } (the client's roles per champion)
// trust: { overall, k } from personal.trust (optional).
function scoreCandidates({ role, pool, mastery, lane, champs, positions, trust = null }) {
  const mine = new Map(pool.map((p) => [p.championId, p]));
  const out = [];
  for (const c of champs) {
    const you = mine.get(c.key) || null;
    const points = mastery[c.key]?.points || 0;
    const meta = lane[c.name] || null;
    const fitsRole = (positions[c.key] || []).includes(role) || (meta && meta.roleRate >= 0.15);
    if (!you && !(points >= 20000 && fitsRole && meta)) continue;
    if (!meta && !(you && you.games >= 3)) continue; // not really played in this role
    const strength = meta ? ((meta.winRate * (meta.play || 0) + 0.5 * 1000) / ((meta.play || 0) + 1000) - 0.5) * 100 : -1;
    const metaScore = strength;
    const k = trust && trust.k ? trust.k : 60;
    const overall = trust && trust.overall != null ? trust.overall : 0.5;
    const youScore = you ? (you.games / (you.games + k)) * (you.wins / you.games - overall) * 100 : 0;
    // Experience on the champion beyond the games DraftWise has seen, worth up to 3 points.
    const comfort = Math.min(3, 1.3 * Math.log10(1 + points / 5000));
    out.push({
      championId: c.key,
      id: c.id,
      name: c.name,
      score: metaScore + youScore + comfort,
      meta: meta ? { tier: meta.tier, tierName: TIER_NAMES[Math.min(meta.tier, 5)], winRate: meta.winRate } : null,
      you: you ? { games: you.games, wins: you.wins } : null,
      points,
    });
  }
  return out.sort((a, b) => b.score - a.score);
}

function reasonsFor(c) {
  const bits = [];
  if (c.meta) bits.push(`${c.meta.tierName} tier this patch (${Math.round(c.meta.winRate * 100)}% win rate)`);
  if (c.you) bits.push(`you're ${c.you.wins}-${c.you.games - c.you.wins} on it`);
  if (c.points >= 1000) bits.push(`${Math.round(c.points / 1000)}k mastery`);
  return bits;
}

// Champions you keep losing on that also aren't strong right now.
function dropList(allPool, laneByRole, champsByKey) {
  const out = [];
  for (const p of allPool) {
    if (p.games < 3) continue;
    const shrunk = (p.wins + 3) / (p.games + 6);
    if (shrunk >= 0.42) continue;
    const c = champsByKey[p.championId];
    if (!c) continue;
    const metas = Object.values(laneByRole).map((lane) => lane[c.name]).filter(Boolean);
    const best = metas.sort((a, b) => a.tier - b.tier)[0];
    if (best && best.tier <= 2) {
      out.push({ championId: p.championId, name: c.name, games: p.games, wins: p.wins, verdict: 'practice', text: `You're ${p.wins}-${p.games - p.wins}, but ${c.name} is ${TIER_NAMES[best.tier]} tier: worth learning properly, or swap for a pool champion.` });
    } else {
      out.push({ championId: p.championId, name: c.name, games: p.games, wins: p.wins, verdict: 'drop', text: `You're ${p.wins}-${p.games - p.wins} and ${c.name} isn't strong this patch: drop it for now.` });
    }
  }
  return out;
}

module.exports = { scoreCandidates, reasonsFor, dropList, TIER_NAMES };
