// A sample in-game state shaped exactly like League's live game data, for previewing the
// in-game advice and overlay without being in a match. Items are picked from Riot's current
// item data so the preview stays believable patch to patch.

const { champProfile } = require('./advisor');

const ME = { champ: 'Ahri', position: 'MIDDLE', scores: [2, 3, 4, 118], level: 9 };
const ALLIES = [
  { champ: 'Garen', position: 'TOP', name: 'Ironclad', scores: [3, 2, 1, 102], level: 10 },
  { champ: 'LeeSin', position: 'JUNGLE', name: 'Kickflip', scores: [2, 4, 5, 64], level: 8 },
  { champ: 'Jinx', position: 'BOTTOM', name: 'Rocketeer', scores: [1, 2, 3, 121], level: 8 },
  { champ: 'Thresh', position: 'UTILITY', name: 'Lanternist', scores: [0, 3, 6, 18], level: 7 },
];
const ENEMIES = [
  { champ: 'Aatrox', position: 'TOP', name: 'Darkin Main', scores: [4, 2, 2, 110], level: 10 },
  { champ: 'Vi', position: 'JUNGLE', name: 'Punch Out', scores: [3, 3, 6, 70], level: 9 },
  { champ: 'Zed', position: 'MIDDLE', name: 'Shadow Step', scores: [8, 1, 2, 125], level: 11 },
  { champ: 'Caitlyn', position: 'BOTTOM', name: 'Headshot', scores: [2, 1, 3, 130], level: 9 },
  { champ: 'Soraka', position: 'UTILITY', name: 'Wishmaker', scores: [0, 2, 9, 15], level: 8 },
];

// The finished items that best suit a champion, ignoring the enemy (good enough for sample builds).
function sampleItems(champ, pool, count, boots = false) {
  const prof = champProfile(champ);
  return pool
    .filter((it) => it.boots === boots)
    .map((it) => {
      let s = 0;
      for (const [k, w] of Object.entries(prof.weights)) s += (it.feat[k] || 0) * w;
      if (prof.ap && it.feat.ad && !it.feat.ap) s -= 1;
      if (!prof.ap && it.feat.ap && !it.feat.ad) s -= 1;
      if (it.feat.crit && !prof.marksman) s -= 1;
      if (it.feat.healshield && prof.tag !== 'Support') s -= 1;
      return { it, s };
    })
    .sort((a, b) => b.s - a.s)
    .slice(0, count)
    .map((x) => x.it.id);
}

// Early game for the first 15 seconds, then late game: a full build without anti-heal against a
// team with healers, to show a swap alert.
function previewGame({ champs, pool }, startedAt) {
  const elapsed = (Date.now() - startedAt) / 1000;
  const late = elapsed >= 15;
  const player = (p, team, isMe, itemCount) => {
    const c = champs[p.champ];
    const count = late ? itemCount + 2 : itemCount;
    let items = c ? sampleItems(c, pool, isMe && late ? 12 : count) : [];
    if (isMe && late && c) items = items.filter((id) => !pool.find((it) => it.id === id)?.feat.gw).slice(0, 5);
    if (c && (!isMe || late)) items.push(...sampleItems(c, pool, 1, true)); // you haven't bought boots yet early on
    return {
      championName: c ? c.name : p.champ,
      rawChampionName: `game_character_displayname_${p.champ}`,
      riotId: `${isMe ? 'You' : p.name}#DW`,
      riotIdGameName: isMe ? 'You' : p.name,
      summonerName: isMe ? 'You' : p.name,
      team,
      position: p.position,
      level: p.level,
      // Late game: two enemies just died, to show the "take Baron" call.
      isDead: late && DEAD_LATE[p.name] > 0,
      respawnTimer: late ? DEAD_LATE[p.name] || 0 : 0,
      // Late game: CS and vision grow with the clock (about 31 minutes in).
      scores: { kills: p.scores[0], deaths: p.scores[1], assists: p.scores[2], creepScore: late ? Math.round(p.scores[3] * 2.05) : p.scores[3], wardScore: late ? 34 : 12 },
      items: items.map((id, slot) => ({ itemID: id, slot })),
    };
  };
  const me = player(ME, 'ORDER', true, 1);
  return {
    activePlayer: {
      riotId: 'You#DW',
      summonerName: 'You',
      currentGold: late ? 900 : 1380,
      level: late ? 16 : ME.level,
      // One skill point waiting to be spent in both phases.
      abilities: late
        ? { Q: { abilityLevel: 5 }, W: { abilityLevel: 3 }, E: { abilityLevel: 5 }, R: { abilityLevel: 2 } }
        : { Q: { abilityLevel: 4 }, W: { abilityLevel: 2 }, E: { abilityLevel: 1 }, R: { abilityLevel: 1 } },
    },
    allPlayers: [
      ...ALLIES.slice(0, 2).map((p) => player(p, 'ORDER', false, 1)),
      me,
      ...ALLIES.slice(2).map((p) => player(p, 'ORDER', false, 1)),
      ...ENEMIES.map((p) => player(p, 'CHAOS', false, p.champ === 'Zed' ? 2 : 1)),
    ],
    gameData: { gameMode: 'CLASSIC', gameTime: (late ? 31 * 60 + 5 : 14 * 60 + 32) + elapsed, mapNumber: 11 },
    events: late ? [...EVENTS_EARLY, ...EVENTS_LATE] : EVENTS_EARLY,
  };
}

const DEAD_LATE = { 'Shadow Step': 38, Headshot: 31 };
const EVENTS_EARLY = [
  { EventName: 'DragonKill', EventTime: 372, DragonType: 'Fire', KillerName: 'Punch Out' },
  { EventName: 'HordeKill', EventTime: 410, KillerName: 'Kickflip' },
  { EventName: 'TurretKilled', EventTime: 790, TurretKilled: 'Turret_T2_R_03_A', KillerName: 'Rocketeer' },
];
const EVENTS_LATE = [
  { EventName: 'DragonKill', EventTime: 1015, DragonType: 'Ocean', KillerName: 'Kickflip' },
  { EventName: 'DragonKill', EventTime: 1340, DragonType: 'Mountain', KillerName: 'Kickflip' },
  { EventName: 'TurretKilled', EventTime: 1180, TurretKilled: 'Turret_T1_L_03_A', KillerName: 'Darkin Main' },
  { EventName: 'TurretKilled', EventTime: 1410, TurretKilled: 'Turret_T2_C_04_A', KillerName: 'You' },
  { EventName: 'DragonKill', EventTime: 1665, DragonType: 'Chemtech', KillerName: 'Punch Out' },
];

module.exports = { previewGame };
