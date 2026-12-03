// Live win chance and the best move right now, from Riot's Live Client Data: everyone's items,
// levels and death timers (the scoreboard) and the game's event feed (dragons, barons, towers,
// inhibitors). Only what both teams can see on the scoreboard and in the kill feed.
//
// The chance is a logistic model with weights in the range that published solo-queue studies find:
// about +8% per 1k gold at 15 minutes (less later on), a few percent per tower and dragon, and large
// swings for soul, Baron and Elder.

const DRAGON_FIRST = 300;
const DRAGON_RESPAWN = 300;
const ELDER_RESPAWN = 360;
const BARON_FIRST = 1200;
const BARON_RESPAWN = 360;
const BARON_BUFF = 180;
const ELDER_BUFF = 150;
const INHIB_RESPAWN = 300;

const sigmoid = (x) => 1 / (1 + Math.exp(-x));
const fmtTime = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

function teamOfName(players, name) {
  if (!name) return null;
  const n = String(name).toLowerCase();
  const p = players.find((x) => [x.riotIdGameName, x.summonerName, (x.riotId || '').split('#')[0], x.riotId].some((v) => v && String(v).toLowerCase() === n));
  return p ? p.team : null;
}

// What has happened so far, per team: dragons, soul, towers, inhibitors down, active buffs, and
// when the next dragon and Baron spawn.
function objectives(events, players, now) {
  const st = {
    ORDER: { dragons: 0, towers: 0, inhibs: [], baronUntil: 0, elderUntil: 0, grubs: 0, heralds: 0 },
    CHAOS: { dragons: 0, towers: 0, inhibs: [], baronUntil: 0, elderUntil: 0, grubs: 0, heralds: 0 },
    nextDragon: DRAGON_FIRST,
    nextBaron: BARON_FIRST,
    elderPhase: false,
  };
  const other = (t) => (t === 'ORDER' ? 'CHAOS' : 'ORDER');
  for (const e of events || []) {
    const t = e.EventTime || 0;
    const team = teamOfName(players, e.KillerName);
    switch (e.EventName) {
      case 'DragonKill':
        if (e.DragonType === 'Elder') {
          if (team) st[team].elderUntil = t + ELDER_BUFF;
          st.nextDragon = t + ELDER_RESPAWN;
        } else {
          if (team) st[team].dragons += 1;
          st.elderPhase = st.ORDER.dragons >= 4 || st.CHAOS.dragons >= 4;
          st.nextDragon = t + (st.elderPhase ? ELDER_RESPAWN : DRAGON_RESPAWN);
        }
        break;
      case 'BaronKill':
        if (team) st[team].baronUntil = t + BARON_BUFF;
        st.nextBaron = t + BARON_RESPAWN;
        break;
      case 'HeraldKill':
        if (team) st[team].heralds += 1;
        break;
      case 'HordeKill':
        if (team) st[team].grubs += 1;
        break;
      case 'TurretKilled': {
        const name = String(e.TurretKilled || '');
        const lost = /_T1_/.test(name) ? 'ORDER' : /_T2_/.test(name) ? 'CHAOS' : null;
        if (lost) st[other(lost)].towers += 1;
        break;
      }
      case 'InhibKilled': {
        const name = String(e.InhibKilled || '');
        const lost = /_T1_/.test(name) ? 'ORDER' : /_T2_/.test(name) ? 'CHAOS' : null;
        if (lost) st[lost].inhibs.push({ name, until: t + INHIB_RESPAWN });
        break;
      }
      case 'InhibRespawned': {
        const name = String(e.InhibRespawned || '');
        for (const side of ['ORDER', 'CHAOS']) st[side].inhibs = st[side].inhibs.filter((x) => x.name !== name);
        break;
      }
      default:
    }
  }
  for (const side of ['ORDER', 'CHAOS']) st[side].inhibsDown = st[side].inhibs.filter((x) => x.until > now).length;
  return st;
}

function winChance(game, items) {
  const players = game && game.allPlayers;
  const ap = game && game.activePlayer;
  if (!players || !players.length || !ap) return null;
  const myKey = ap.riotId || ap.summonerName;
  const me = players.find((p) => (p.riotId || p.summonerName) === myKey);
  if (!me) return null;
  const us = me.team;
  const them = us === 'ORDER' ? 'CHAOS' : 'ORDER';
  const now = game.gameData?.gameTime || 0;
  const mins = now / 60;
  const side = (team) => players.filter((p) => p.team === team);
  const itemGold = (p) => (p.items || []).filter((it) => !it.consumable).reduce((s, it) => s + ((items && items[it.itemID]?.gold) || it.price || 0), 0);
  const sum = (list, f) => list.reduce((s, p) => s + f(p), 0);
  const ours = side(us);
  const theirs = side(them);
  const goldDiff = sum(ours, itemGold) - sum(theirs, itemGold);
  const levelDiff = (sum(ours, (p) => p.level || 1) - sum(theirs, (p) => p.level || 1)) / 5;
  const obj = objectives(game.events, players, now);
  const o = obj[us];
  const t = obj[them];
  const soul = (x) => (x.dragons >= 4 ? 1 : 0);
  const terms = [
    { key: 'gold', label: `Items ${goldDiff >= 0 ? '+' : '−'}${(Math.abs(goldDiff) / 1000).toFixed(1)}k gold`, v: (0.4 * goldDiff) / 1000 / (1 + mins / 30) },
    { key: 'levels', label: `Levels ${levelDiff >= 0 ? '+' : '−'}${Math.abs(levelDiff).toFixed(1)} avg`, v: 0.18 * levelDiff },
    { key: 'towers', label: `Towers ${o.towers}–${t.towers}`, v: 0.1 * (o.towers - t.towers) },
    { key: 'dragons', label: `Dragons ${o.dragons}–${t.dragons}`, v: 0.12 * (Math.min(o.dragons, 4) - Math.min(t.dragons, 4)) + 0.6 * (soul(o) - soul(t)) },
    { key: 'grubs', label: `Voidgrubs ${o.grubs}–${t.grubs}`, v: 0.03 * (o.grubs - t.grubs) },
    { key: 'inhibs', label: `Inhibitors down ${t.inhibsDown}–${o.inhibsDown}`, v: 0.45 * (t.inhibsDown - o.inhibsDown) },
    { key: 'baron', label: o.baronUntil > now ? 'Baron buff' : 'Enemy Baron buff', v: 0.7 * ((o.baronUntil > now ? 1 : 0) - (t.baronUntil > now ? 1 : 0)) },
    { key: 'elder', label: o.elderUntil > now ? 'Elder buff' : 'Enemy Elder buff', v: 0.9 * ((o.elderUntil > now ? 1 : 0) - (t.elderUntil > now ? 1 : 0)) },
  ];
  const logit = terms.reduce((s, x) => s + x.v, 0);
  const chance = Math.max(0.03, Math.min(0.97, sigmoid(logit)));
  const factors = terms
    .filter((x) => Math.abs(x.v) > 0.01)
    .map((x) => ({ label: x.label, pct: Math.round((chance - sigmoid(logit - x.v)) * 100) }))
    .filter((x) => x.pct !== 0)
    .sort((a, b) => Math.abs(b.pct) - Math.abs(a.pct))
    .slice(0, 4);
  const move = bestMove({ now, ours, theirs, o, t, obj, logit, chance });
  return { chance, factors, move, gameTime: now, next: { dragon: obj.nextDragon, baron: obj.nextBaron, elder: obj.elderPhase, dragons: [o.dragons, t.dragons] } };
}

// What to do right now, with how much it should swing the win chance.
function bestMove({ now, ours, theirs, o, t, obj, logit, chance }) {
  const gain = (dv) => Math.round((sigmoid(logit + dv) - sigmoid(logit)) * 100);
  const deadThem = theirs.filter((p) => p.isDead && (p.respawnTimer || 0) >= 8).sort((a, b) => a.respawnTimer - b.respawnTimer);
  const deadUs = ours.filter((p) => p.isDead && (p.respawnTimer || 0) >= 8).sort((a, b) => a.respawnTimer - b.respawnTimer);
  const window = deadThem.length ? Math.round(deadThem[0].respawnTimer) : 0;
  const usWindow = deadUs.length ? Math.round(deadUs[0].respawnTimer) : 0;
  const names = (list) => list.slice(0, 3).map((p) => p.championName).join(', ');
  const dragonUp = now >= obj.nextDragon;
  const baronUp = now >= obj.nextBaron;
  const dragonIn = Math.max(0, Math.round(obj.nextDragon - now));
  const baronIn = Math.max(0, Math.round(obj.nextBaron - now));
  const alive = ours.length - deadUs.length;
  const aliveThem = theirs.length - deadThem.length;
  const dragonValue = o.dragons === 3 ? 0.12 + 0.6 : 0.12;
  const enemySoulPoint = t.dragons === 3 && !obj.elderPhase;

  if (o.elderUntil > now) return { tone: 'go', text: `Elder buff for ${Math.round(o.elderUntil - now)}s: force a fight and end the game.` };
  if (o.baronUntil > now) return { tone: 'go', text: `Baron buff for ${Math.round(o.baronUntil - now)}s: group and siege towers and inhibitors now.` };
  if (deadUs.length >= 2 && usWindow >= 12 && alive < aliveThem) return { tone: 'warn', text: `${deadUs.length} of your team dead for ${usWindow}s: don't contest anything. Defend and clear waves under tower.` };
  if (baronUp && now >= BARON_FIRST && deadThem.length >= 2 && window >= 20 && alive >= 4) return { tone: 'go', text: `Take Baron now: ${names(deadThem)} dead for ${window}s.`, gain: gain(0.7) };
  if (dragonUp && deadThem.length >= 1 && window >= 15 && alive >= 3) {
    const what = obj.elderPhase ? 'Elder Dragon' : o.dragons === 3 ? 'dragon for SOUL' : 'dragon';
    return { tone: 'go', text: `Take ${what}: ${names(deadThem)} dead for ${window}s.`, gain: gain(obj.elderPhase ? 0.9 : dragonValue) };
  }
  if (deadThem.length >= 2 && window >= 15) return { tone: 'go', text: `${deadThem.length} enemies dead for ${window}s: push a tower now.`, gain: gain(0.1) };
  if (enemySoulPoint && dragonIn <= 90) return { tone: 'warn', text: `Enemy is on soul point: dragon in ${fmtTime(dragonIn)}. Shove waves, ward, and contest it as five.` };
  if (now >= BARON_FIRST - 60 && baronIn > 0 && baronIn <= 60) return { tone: chance >= 0.5 ? 'go' : 'warn', text: chance >= 0.5 ? `Baron in ${baronIn}s: shove mid and bot, then ward around the pit.` : `Baron in ${baronIn}s: you're behind, so ward it and only fight if they make a mistake.` };
  if (dragonIn > 0 && dragonIn <= 60) return { tone: chance >= 0.45 ? 'go' : 'warn', text: chance >= 0.45 ? `${obj.elderPhase ? 'Elder' : 'Dragon'} in ${dragonIn}s: shove bot and mid, then ward the pit.` : `${obj.elderPhase ? 'Elder' : 'Dragon'} in ${dragonIn}s: you're behind, so take a tower or Voidgrubs on the other side instead.` };
  if (chance >= 0.62) return { tone: 'go', text: 'You\'re ahead: group up and force the next objective. Don\'t give shutdowns away.' };
  if (chance <= 0.38) return { tone: 'warn', text: 'You\'re behind: farm safely, ward deep, and wait for them to make a mistake.' };
  return { tone: 'neutral', text: 'Even game: farm, keep vision on the next objective, and only fight with more people.' };
}

module.exports = { winChance, objectives, bestMove };
