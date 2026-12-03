// Loading-screen scouting: who you're playing with and against, from what the League client shows
// on any player's profile (rank, last 20 games, champion mastery) and the game's queue info.
//
// Flags per player:
//  - one-trick: lots of recent games or mastery on this champion (respect them),
//  - new to the champion: no recent games and little mastery,
//  - autofilled: playing a role they didn't queue for,
//  - win/loss streak over their last games,
//  - hot on the champion: winning most of their recent games on it.
//
// Plain Node: main.js passes in the client connection.

const SR = new Set([400, 420, 430, 440, 480, 490, 700]);
const ROLE_OF_LANE = { top: 'top', jungle: 'jungle', middle: 'middle', mid: 'middle', bottom: 'bottom', bot: 'bottom', utility: 'utility', support: 'utility' };

// "BOTTOM.PRIMARY.BOTTOM.JUNGLE.FILL" -> assigned role, how they got it, their preferences.
function parseRole(info) {
  const parts = String(info || '').split('.');
  if (parts.length < 2) return null;
  const how = parts[1];
  const prefs = parts.slice(2).map((x) => x.toLowerCase());
  return { assigned: parts[0].toLowerCase(), how, prefs, autofill: how === 'AUTOFILL' || how === 'FILL' };
}

// Flags from what's known so far (games may still be loading).
function describe(p, ranked, games, mastery) {
  const sr = games ? games.filter((g) => SR.has(g.queueId)) : [];
  const onChamp = sr.filter((g) => g.championId === p.championId);
  const champWins = onChamp.filter((g) => g.win).length;
  const m = mastery[p.championId] || null;
  const points = m ? m.points : 0;
  let streak = 0;
  for (const g of sr) {
    if (!streak) streak = g.win ? 1 : -1;
    else if ((streak > 0) === g.win) streak += streak > 0 ? 1 : -1;
    else break;
  }
  const role = parseRole(p.roleInfo);
  const roleGames = sr.filter((g) => ROLE_OF_LANE[g.lane] === p.position).length;
  const tags = [];
  if (onChamp.length >= 8 || points >= 250000) tags.push({ kind: 'onetrick', text: games && onChamp.length ? `One-trick: ${onChamp.length} of last ${sr.length} games${points ? `, ${Math.round(points / 1000)}k mastery` : ''}` : `One-trick: ${Math.round(points / 1000)}k mastery` });
  else if (games && onChamp.length === 0 && points < 12000) tags.push({ kind: 'new', text: points ? `New to this champion (${Math.round(points / 1000)}k mastery)` : 'First game on this champion' });
  if (role && role.autofill) tags.push({ kind: 'autofill', text: `Autofilled${role.prefs.length ? ` (queued ${role.prefs.filter((r) => r !== 'fill' && r !== 'unselected').join('/') || 'fill'})` : ''}` });
  else if (role && p.position && sr.length >= 10 && roleGames <= 1 && !role.prefs.includes(p.position)) tags.push({ kind: 'autofill', text: 'Off-role: rarely plays this position' });
  if (streak >= 4) tags.push({ kind: 'hot', text: `Won last ${streak}` });
  if (streak <= -4) tags.push({ kind: 'cold', text: `Lost last ${-streak}` });
  if (onChamp.length >= 5 && champWins / onChamp.length >= 0.7) tags.push({ kind: 'hot', text: `${champWins}-${onChamp.length - champWins} on this champion recently` });
  const form = formOf(sr);
  return {
    puuid: p.puuid,
    championId: p.championId,
    position: p.position,
    ally: p.ally,
    isMe: p.isMe,
    rank: ranked.solo || ranked.flex || null,
    rankQueue: ranked.solo ? 'solo' : ranked.flex ? 'flex' : null,
    recent: games ? { games: sr.length, wins: sr.filter((g) => g.win).length } : null,
    champ: { games: games ? onChamp.length : null, wins: champWins, points, level: m ? m.level : 0 },
    streak,
    tags,
    form,
    weak: games ? weakness(p.position, tags, form, streak) : null,
    loading: !games,
  };
}

// Averages over recent Summoner's Rift games: deaths, KDA, CS and vision per minute, win rate.
function formOf(sr) {
  if (sr.length < 3) return null;
  const tot = sr.reduce((a, g) => ({ k: a.k + (g.kills || 0), d: a.d + (g.deaths || 0), a: a.a + (g.assists || 0), cs: a.cs + (g.cs || 0), v: a.v + (g.vision || 0), min: a.min + (g.duration || 0) / 60, w: a.w + (g.win ? 1 : 0) }), { k: 0, d: 0, a: 0, cs: 0, v: 0, min: 0, w: 0 });
  const r1 = (x) => Math.round(x * 10) / 10;
  return {
    games: sr.length,
    winRate: tot.w / sr.length,
    deaths: r1(tot.d / sr.length),
    kda: r1((tot.k + tot.a) / Math.max(1, tot.d)),
    csm: tot.min ? r1(tot.cs / tot.min) : null,
    vpm: tot.min ? Math.round((tot.v / tot.min) * 100) / 100 : null,
  };
}

// How exploitable a player looks (positive = weak spot, negative = dangerous), with the reasons.
function weakness(position, tags, form, streak) {
  let score = 0;
  const why = [];
  const strong = [];
  const has = (kind) => tags.find((t) => t.kind === kind);
  if (has('new')) { score += 2.5; why.push(has('new').text); }
  if (has('autofill')) { score += 2.5; why.push(has('autofill').text.split(' (')[0]); }
  if (streak <= -3) { score += (-streak - 2) * 0.8; why.push(`Lost last ${-streak}`); }
  if (has('onetrick')) { score -= 2.5; strong.push(has('onetrick').text.split(':')[0]); }
  if (streak >= 4) { score -= 1.5; strong.push(`Won last ${streak}`); }
  if (form) {
    if (form.deaths > 5.5) { score += (form.deaths - 5.5) * 0.6; why.push(`Dies ${form.deaths} times a game`); }
    if (form.games >= 8 && form.winRate < 0.45) { score += (0.45 - form.winRate) * 12; why.push(`${Math.round(form.winRate * 100)}% win rate in last ${form.games}`); }
    if (form.kda < 2) { score += 0.8; why.push(`${form.kda} KDA`); }
    if (form.kda >= 4) { score -= 1; strong.push(`${form.kda} KDA`); }
    const csFloor = position === 'jungle' ? 4.5 : position === 'utility' ? null : 6;
    if (csFloor && form.csm != null && form.csm < csFloor) { score += (csFloor - form.csm) * 1; why.push(`${form.csm} CS/min`); }
    const visionFloor = position === 'utility' ? 1.2 : 0.5;
    if (form.vpm != null && form.vpm < visionFloor) { score += position === 'utility' ? 1 : 0.5; why.push('Barely wards'); }
  }
  return { score: Math.round(score * 10) / 10, why, strong };
}

// Season numbers from the player's public profile (when their Riot ID is known).
function withSeason(row, prof, championId) {
  if (!prof) return row;
  const q = prof.solo || prof.flex;
  const c = prof.champs[championId] || null;
  return { ...row, season: q ? { wins: q.wins, losses: q.losses, queue: prof.solo ? 'solo' : 'flex' } : null, seasonChamp: c && c.games ? c : null };
}

// Scouts everyone in the current game: ranks and mastery first (quick), then each player's recent
// games (slower), calling onUpdate as results arrive.
// profileOf(gameName, tagLine): the player's season profile (OP.GG), optional.
async function scoutGame(lcu, onUpdate, profileOf = null) {
  const game = await lcu.gamePlayers();
  if (!game) return null;
  const result = { gameId: game.gameId, queueId: game.queueId, players: game.players.map((p) => ({ ...p, loading: true, tags: [] })) };
  onUpdate(result);
  const known = await Promise.all(game.players.map(async (p) => {
    const [ranked, mastery] = await Promise.all([lcu.rankedFor(p.puuid).catch(() => ({})), lcu.masteryOf(p.puuid).catch(() => ({}))]);
    return { ranked, mastery };
  }));
  game.players.forEach((p, i) => (result.players[i] = describe(p, known[i].ranked, null, known[i].mastery)));
  onUpdate(result);
  // Riot IDs, then each player's season record overall and on their champion.
  const profiles = new Array(game.players.length).fill(null);
  if (profileOf) {
    await Promise.all(game.players.map(async (p, i) => {
      const who = await lcu.summonerByPuuid(p.puuid).catch(() => null);
      const name = who && (who.gameName || who.displayName);
      const tag = who && who.tagLine;
      if (!name || !tag) return;
      profiles[i] = await profileOf(name, tag).catch(() => null);
      result.players[i] = withSeason(result.players[i], profiles[i], p.championId);
      onUpdate(result);
    }));
  }
  let next = 0;
  const worker = async () => {
    while (next < game.players.length) {
      const i = next++;
      const games = await lcu.matchesOf(game.players[i].puuid).catch(() => []);
      result.players[i] = withSeason(describe(game.players[i], known[i].ranked, games, known[i].mastery), profiles[i], game.players[i].championId);
      onUpdate(result);
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  return result;
}

module.exports = { scoutGame, describe, parseRole, weakness, formOf };
