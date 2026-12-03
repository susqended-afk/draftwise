// Post-game review: the few things that decided your last game, compared with targets for your
// role (roughly what Emerald-level players manage), from the client's match details and timeline.
//
// Plain Node: main.js passes in the game details, timeline and your puuid.

const { roleOf } = require('./personal');

const CS10 = { top: 70, jungle: 60, middle: 72, bottom: 75 };
const VISION = { top: 0.7, jungle: 1.0, middle: 0.7, bottom: 0.7, utility: 1.8 }; // vision score per minute
const KP = { top: 0.45, jungle: 0.6, middle: 0.5, bottom: 0.5, utility: 0.6 }; // kill participation
const DMG = { top: 0.2, middle: 0.24, bottom: 0.25 }; // share of your team's damage to champions

const grade = (ok, good) => (good ? 'good' : ok ? 'ok' : 'bad');
const pct = (x) => `${Math.round(x * 100)}%`;
const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;

function reviewGame(full, timeline, puuid, champName = (id) => String(id)) {
  const ident = (full.participantIdentities || []).find((x) => x.player?.puuid === puuid);
  if (!ident) return null;
  const me = (full.participants || []).find((p) => p.participantId === ident.participantId);
  if (!me) return null;
  const role = roleOf(me.timeline, me.stats, (full.gameDuration || 0) / 60);
  const team = full.participants.filter((p) => p.teamId === me.teamId);
  const enemies = full.participants.filter((p) => p.teamId !== me.teamId);
  const opp = role ? enemies.find((p) => roleOf(p.timeline, p.stats, (full.gameDuration || 0) / 60) === role) : null;
  const s = me.stats || {};
  const minutes = (full.gameDuration || 1) / 60;
  const frames = timeline?.frames || [];
  const frameAt = (min) => frames[Math.min(min, frames.length - 1)]?.participantFrames || {};
  const pf = (min, p) => {
    const f = frameAt(min);
    return Object.values(f).find((x) => x.participantId === p.participantId) || null;
  };
  const cs = (min, p) => {
    const x = pf(min, p);
    return x ? (x.minionsKilled || 0) + (x.jungleMinionsKilled || 0) : null;
  };
  const kills = frames.flatMap((f) => f.events || []).filter((e) => e.type === 'CHAMPION_KILL');
  const myDeaths = kills.filter((e) => e.victimId === me.participantId);
  const earlyDeaths = myDeaths.filter((e) => e.timestamp < 14 * 60000);
  const teamKills = team.reduce((n, p) => n + (p.stats?.kills || 0), 0);
  const kp = teamKills ? ((s.kills || 0) + (s.assists || 0)) / teamKills : 0;
  const teamDmg = team.reduce((n, p) => n + (p.stats?.totalDamageDealtToChampions || 0), 0);
  const dmgShare = teamDmg ? (s.totalDamageDealtToChampions || 0) / teamDmg : 0;
  const vision = (s.visionScore || 0) / minutes;

  const metrics = [];
  const fixes = [];
  const strengths = [];
  const oppName = opp ? champName(opp.championId) : 'your lane opponent';

  // Farming.
  if (CS10[role] && frames.length > 10) {
    const c10 = cs(10, me);
    const t = CS10[role];
    const g = grade(c10 >= t * 0.8, c10 >= t * 0.95);
    metrics.push({ key: 'cs10', label: 'CS at 10:00', value: String(c10), num: c10, goal: t, target: `${t}+`, grade: g });
    if (g === 'bad') fixes.push({ weight: (t - c10) / t, text: `CS at 10:00 was ${c10} (target ${t}). That's about ${Math.round((t - c10) * 21)} gold missed: last-hit every minion you can, and catch side waves after you recall.` });
    else if (g === 'good') strengths.push(`Strong early farm: ${c10} CS at 10:00.`);
  }
  // Lane lead at 14 minutes.
  if (opp && frames.length > 14 && role !== 'utility') {
    const mine = pf(14, me)?.totalGold || 0;
    const theirs = pf(14, opp)?.totalGold || 0;
    const diff = mine - theirs;
    const g = grade(diff > -600, diff >= 300);
    metrics.push({ key: 'gold14', num: diff, goal: 0, label: `Gold vs ${oppName} at 14:00`, value: `${diff >= 0 ? '+' : '−'}${Math.abs(diff).toLocaleString('en-US')}`, target: '0+', grade: g });
    if (g === 'bad') fixes.push({ weight: Math.min(1, -diff / 2000), text: `You were ${Math.abs(diff).toLocaleString('en-US')} gold behind ${oppName} at 14:00. Check the matchup tips in champion select, trade when their key ability is down, and don't fight when behind.` });
    else if (g === 'good') strengths.push(`You won your lane: ${diff.toLocaleString('en-US')} gold ahead of ${oppName} at 14:00.`);
  }
  // Early deaths.
  {
    const n = earlyDeaths.length;
    const g = grade(n <= 2, n <= 1);
    metrics.push({ key: 'deaths14', label: 'Deaths before 14:00', value: String(n), num: n, goal: 2, target: '0–2', grade: g });
    if (g === 'bad') {
      const times = earlyDeaths.map((e) => mmss(e.timestamp / 1000)).join(', ');
      fixes.push({ weight: Math.min(1, (n - 2) / 3 + 0.4), text: `You died ${n} times before 14:00 (at ${times}). Early deaths cost the most: ward the river, back off when the enemy jungler isn't on the map, and recall before you're low.` });
    } else if (g === 'good') strengths.push(n === 0 ? 'No deaths before 14:00.' : 'Only one death before 14:00.');
  }
  // Vision.
  if (VISION[role]) {
    const t = VISION[role];
    const g = grade(vision >= t * 0.75, vision >= t);
    metrics.push({ key: 'vision', label: 'Vision per minute', value: vision.toFixed(1), num: vision, goal: t, target: `${t}+`, grade: g });
    if (g === 'bad') fixes.push({ weight: 0.35 + (role === 'utility' || role === 'jungle' ? 0.3 : 0), text: `Vision score ${vision.toFixed(1)} per minute (target ${t}). Buy a Control Ward every time you recall and use your trinket whenever it's up.` });
    else if (g === 'good') strengths.push(`Good vision: ${vision.toFixed(1)} per minute.`);
  }
  // Kill participation.
  if (KP[role] && teamKills >= 8) {
    const t = KP[role];
    const g = grade(kp >= t * 0.8, kp >= t);
    metrics.push({ key: 'kp', label: 'Kill participation', value: pct(kp), num: kp, goal: t, target: `${pct(t)}+`, grade: g });
    if (g === 'bad') fixes.push({ weight: 0.4, text: `You were in ${pct(kp)} of your team's kills (target ${pct(t)}). After laning, group with your team for dragons, Baron and fights instead of farming alone.` });
    else if (g === 'good') strengths.push(`Involved in ${pct(kp)} of your team's kills.`);
  }
  // Damage (carries).
  if (DMG[role]) {
    const t = DMG[role];
    const g = grade(dmgShare >= t * 0.8, dmgShare >= t);
    metrics.push({ key: 'dmg', label: 'Team damage share', value: pct(dmgShare), num: dmgShare, goal: t, target: `${pct(t)}+`, grade: g });
    if (g === 'bad') fixes.push({ weight: 0.3, text: `You dealt ${pct(dmgShare)} of your team's damage to champions (target ${pct(t)}). Position where you can keep hitting in fights, and finish your core items sooner.` });
    else if (g === 'good') strengths.push(`Carried the damage: ${pct(dmgShare)} of your team's.`);
  }

  return {
    gameId: full.gameId,
    created: full.gameCreation,
    queue: full.queueId,
    duration: full.gameDuration,
    win: !!s.win,
    champ: me.championId,
    role,
    opp: opp ? opp.championId : null,
    kda: [s.kills || 0, s.deaths || 0, s.assists || 0],
    metrics,
    fixes: fixes.sort((a, b) => b.weight - a.weight).slice(0, 3).map((f) => f.text),
    strengths: strengths.slice(0, 3),
  };
}

module.exports = { reviewGame };
