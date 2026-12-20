// Situational build advice during a game.
//
// Looks only at what the scoreboard shows (your champion, every enemy's champion, their items,
// level and KDA) plus what each champion's kit actually does, read from Riot's ability
// descriptions (kits.js). From that it scores every finished item in Riot's item data:
//  - for your kit: the damage your abilities deal, no mana items on champions without mana,
//    Spellblade items only if an ability empowers your next attack, no melee-only items on
//    ranged champions (and the reverse).
//  - against the enemy kits: anti-heal only against champions whose abilities heal, armor or magic
//    resist by the damage their kits and items deal, Shield Reaver against shields, tenacity and
//    cleanses against real crowd control, and the right answer to a fed burst champion's damage.
// Every pick comes with a short reason and a longer one naming the abilities involved.
//
// Plain Node, no Electron, so it can be tested on its own.

// Champions whose healing is central to their kit even when the ability text undersells it.
const HEALERS = new Set([
  'Soraka', 'Yuumi', 'Sona', 'Nami', 'Milio', 'Seraphine', 'Renata', 'Taric', 'Aatrox', 'Vladimir', 'Sylas',
  'Swain', 'Warwick', 'DrMundo', 'Fiddlesticks', 'Olaf', 'Briar', 'Illaoi', 'Volibear', 'Trundle', 'Zac',
  'Nasus', 'Gwen', 'Maokai', 'Darius', 'Irelia', 'Samira', 'Viego', 'Belveth', 'Kayn',
]);
const POSITIONS = { TOP: 'top', JUNGLE: 'jungle', MIDDLE: 'middle', BOTTOM: 'bottom', UTILITY: 'utility' };
// Lane covers starters and the support item; GoldPer alone is not excluded (Stormsurge has it).
const EXCLUDE_TAGS = ['Consumable', 'Trinket', 'Jungle', 'Lane'];
// Starting items and consumables: the first things to sell when the bag is full. These are the
// ones known when this was written; prepareItems also marks every lane starter in the live patch's
// item data (isStarter), so starters Riot adds later (Doran's Bow, Doran's Helm...) count too.
const SELL_FIRST = new Set([1054, 1055, 1056, 1083, 1086, 1120, 2003, 2031, 2033, 2055]);

// A lane starter or potion/ward in Riot's item.json: cheap, sold in lane, builds into nothing
// (consumables may: Refillable -> Corrupting). Not trinkets, not the support quest item.
function isStarter(it) {
  const t = it.tags || [];
  if (!t.includes('Lane') || t.includes('GoldPer') || t.includes('Trinket')) return false;
  if ((it.gold?.total || 0) > 500) return false;
  return !(it.into || []).length || t.includes('Consumable');
}
const SITUATIONAL = new Set(['gw', 'armor', 'mr', 'stasis', 'spellshield', 'shield', 'maxhp', 'apen', 'mpen', 'tenacity', 'cleanse', 'antishield', 'anticrit', 'antias', 'spellblade']);

const strip = (s) => String(s || '').replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ');
const list = (names, n = 3) => {
  const xs = names.slice(0, n);
  return xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`;
};

function features(it) {
  const s = it.stats || {};
  const t = new Set(it.tags || []);
  const d = it.desc;
  return {
    ap: (s.FlatMagicDamageMod || 0) / 80,
    ad: (s.FlatPhysicalDamageMod || 0) / 45,
    as: (s.PercentAttackSpeedMod || 0) / 0.35,
    crit: (s.FlatCritChanceMod || 0) / 0.25,
    hp: (s.FlatHPPoolMod || 0) / 400,
    armor: (s.FlatArmorMod || 0) / 45,
    mr: (s.FlatSpellBlockMod || 0) / 45,
    mana: (s.FlatMPPoolMod || 0) / 400,
    ms: (s.PercentMovementSpeedMod || 0) * 10 + (s.FlatMovementSpeedMod || 0) / 45,
    ls: (s.PercentLifeStealMod || 0) / 0.1,
    ah: t.has('AbilityHaste') || t.has('CooldownReduction') || /ability haste/.test(d) ? 1 : 0,
    apen: t.has('ArmorPenetration') || /lethality|armor penetration/.test(d) ? 1 : 0,
    mpen: t.has('MagicPenetration') || /magic penetration/.test(d) ? 1 : 0,
    gw: /\bwounds\b/.test(d) ? 1 : 0, // "Grievous Wounds", or just "wounds" in some item texts
    healshield: /heal and shield power/.test(d) ? 1 : 0,
    stasis: /stasis/.test(d) ? 1 : 0,
    spellshield: /spell shield/.test(d) ? 1 : 0,
    shield: /\bshield\b/.test(d) && !/heal and shield power|spell shield|shield reaver/.test(d) ? 1 : 0,
    maxhp: /max(imum)? health damage|% max(imum)? health/.test(d) ? 1 : 0,
    tenacity: t.has('Tenacity') || /tenacity/.test(d) ? 1 : 0,
    cleanse: /removes all crowd control/.test(d) ? 1 : 0,
    antishield: /shield reaver/.test(d) ? 1 : 0,
    anticrit: /less damage from critical strikes/.test(d) ? 1 : 0,
    antias: /reduce the attack speed of nearby/.test(d) ? 1 : 0,
    spellblade: /spellblade/.test(d) ? 1 : 0,
    cleave: /\bcleave\b/.test(d) ? 1 : 0, // melee-style splash (Hydras)
    bolts: /fire bolts/.test(d) ? 1 : 0, // ranged-only bolts (Runaan's)
    onhit: t.has('OnHit') ? 1 : 0,
    vamp: t.has('SpellVamp') || /omnivamp/.test(d) ? 1 : 0,
  };
}

// Riot's item.json -> every item (for reading enemy builds) and the finished items we can recommend.
function prepareItems(itemJson) {
  const all = {};
  const pool = [];
  const data = itemJson.data;
  const buyable = (id) => !!data[id]?.gold?.purchasable && !!data[id]?.maps?.['11'];
  const isBootsTag = (id) => (data[id]?.tags || []).includes('Boots');
  for (const [id, it] of Object.entries(data)) {
    const tags = [...(it.tags || [])];
    // Third-tier boots (Gunmetal Greaves...) are built from boots but don't carry the Boots tag:
    // without it, someone wearing them would be told to buy boots again.
    if (!tags.includes('Boots') && (it.from || []).some(isBootsTag)) tags.push('Boots');
    const item = { id: Number(id), name: it.name, gold: it.gold?.total || 0, sell: it.gold?.sell || 0, from: (it.from || []).map(Number), tags, stats: it.stats || {}, desc: strip(it.description).toLowerCase() };
    item.feat = features(item);
    item.starter = SELL_FIRST.has(item.id) || (!!it.maps?.['11'] && isStarter(it));
    all[id] = item;
    if (!it.maps?.['11'] || it.inStore === false || it.hideFromAll || it.requiredAlly || it.requiredChampion || !it.gold?.purchasable) continue;
    if (Number(id) > 99999) continue; // special-mode copies (Arena, Brawl...) that ranked games don't sell
    if (item.tags.some((t) => EXCLUDE_TAGS.includes(t))) continue;
    item.boots = item.tags.includes('Boots');
    if (item.boots) {
      if (!(it.from || []).includes('1001') || item.gold < 900) continue; // tier-2 boots only
    } else {
      // Only finished items: nothing buyable builds out of it (Whispering Circlet only turns into
      // Diadem of Songs), and it isn't a cheap component. Mejai's (1,500) is the cheapest one.
      if ((it.into || []).some(buyable) || item.gold < 1000) continue;
    }
    if (pool.some((p) => p.name === item.name)) continue; // some items are listed under two ids
    item.finished = true;
    pool.push(item);
  }
  return { all, pool };
}

// What to buy right now toward an item, with the gold you have and the parts you already own.
function buyNow(targetId, inventory, gold, all) {
  const t = all[targetId];
  if (!t) return null;
  const bag = inventory.slice();
  // Value of the pieces you already own inside an item's recipe (each owned piece counts once).
  const ownedValue = (id) => {
    const i = bag.indexOf(id);
    if (i >= 0) { bag.splice(i, 1); return all[id]?.gold || 0; }
    return (all[id]?.from || []).reduce((a, c) => a + ownedValue(c), 0);
  };
  const parts = t.from.map((id) => {
    const full = all[id]?.gold || 0;
    const have = ownedValue(id);
    return { id, remaining: Math.max(0, full - have), done: have >= full };
  });
  const combine = t.gold - t.from.reduce((a, id) => a + (all[id]?.gold || 0), 0);
  const remaining = parts.reduce((a, p) => a + p.remaining, 0) + combine;
  if (gold >= remaining) return { complete: true, items: [{ id: targetId, name: t.name, cost: remaining }], spend: remaining, remaining };
  let left = gold;
  const buy = [];
  for (const p of parts.filter((x) => !x.done).sort((a, b) => b.remaining - a.remaining)) {
    if (p.remaining <= left) {
      buy.push({ id: p.id, name: all[p.id].name, cost: p.remaining });
      left -= p.remaining;
      continue;
    }
    // Can't afford this part yet: buy what you can of its own parts.
    for (const sub of [...(all[p.id]?.from || [])].sort((a, b) => (all[b]?.gold || 0) - (all[a]?.gold || 0))) {
      const g = all[sub]?.gold || 0;
      if (g && g <= left && !inventory.includes(sub)) {
        buy.push({ id: sub, name: all[sub].name, cost: g });
        left -= g;
      }
    }
  }
  return { complete: false, items: buy, spend: gold - left, remaining };
}

// Physical, magic or mixed: the kit's ability text, checked against Riot's attack/magic ratings
// (ability text alone can mislead, e.g. Zed's passive mentions magic damage).
function damageTypeOf(champ, kit) {
  const k = kit ? kit.dmg : { magic: 0, physical: 0 };
  const text = (k.magic - k.physical) / (k.magic + k.physical + 1);
  const rating = (champ.info.magic - champ.info.attack) / 10;
  const lean = text * 0.6 + rating;
  return lean > 0.15 ? 'magic' : lean < -0.15 ? 'physical' : 'mixed';
}
const apShareOf = (type) => (type === 'magic' ? 0.85 : type === 'physical' ? 0.15 : 0.5);

// buildType: 'ap' or 'ad' when the build players actually win with says so (see buildDamage); it
// beats the guess from ability texts, which reads "magic damage" on Qiyana or Bel'Veth as AP.
function champProfile(c, kit, buildType = null) {
  let type = damageTypeOf(c, kit);
  if (buildType === 'ap' && type === 'physical') type = 'magic';
  if (buildType === 'ad' && type === 'magic') type = 'physical';
  const ap = buildType ? buildType === 'ap' : type === 'magic' || (type === 'mixed' && c.info.magic > c.info.attack);
  const tags = new Set(c.tags);
  const tag = c.tags[0];
  let w;
  if (tags.has('Marksman') && !ap) w = { ad: 0.9, as: 0.8, crit: 0.9, ls: 0.3, onhit: 0.3, apen: 0.3 };
  else if (tag === 'Tank') w = { hp: 1, armor: 0.6, mr: 0.6, ah: 0.5, ap: ap ? 0.2 : 0, ad: ap ? 0 : 0.2 };
  else if (tag === 'Support' && tags.has('Assassin') && !ap) w = { ad: 1, apen: 0.8, ah: 0.5 };
  else if (tag === 'Support' && ap && !tags.has('Tank')) w = { ap: 0.4, ah: 0.7, mana: 0.3, healshield: 1, hp: 0.2, ms: 0.2 };
  else if (tag === 'Support') w = { hp: 0.8, armor: 0.5, mr: 0.5, ah: 0.6 };
  else if (tag === 'Fighter') w = ap ? { ap: 0.8, hp: 0.6, ah: 0.5, vamp: 0.3, mpen: 0.3 } : { ad: 0.8, hp: 0.6, ah: 0.6, vamp: 0.3, apen: 0.3, maxhp: 0.2 };
  else if (tag === 'Assassin') w = ap ? { ap: 1, mpen: 0.7, ah: 0.4 } : { ad: 1, apen: 0.8, ah: 0.5 };
  else w = ap ? { ap: 1, mpen: 0.6, ah: 0.5, mana: 0.3 } : { ad: 0.9, apen: 0.4, as: 0.3 };
  // What the kit itself can use.
  if (kit) {
    if (kit.empoweredAttack) w.spellblade = 0.5;
    if (kit.onHit) w.onhit = (w.onhit || 0) + 0.3;
  }
  const enchanter = tag === 'Support' && ap && !tags.has('Tank');
  const squishy = ['Mage', 'Marksman', 'Assassin'].includes(tag) || enchanter || (tag === 'Support' && tags.has('Assassin'));
  const tanky = (!!w.hp && !w.ap && !w.ad) || tag === 'Tank';
  return {
    ap,
    type,
    tag,
    squishy,
    tanky,
    enchanter,
    marksman: tags.has('Marksman'),
    usesMana: kit ? kit.usesMana : c.partype === 'Mana',
    ranged: kit ? kit.ranged : (c.stats?.attackrange || 0) > 325,
    weights: w,
  };
}

// "game_character_displayname_MonkeyKing" -> "MonkeyKing"
const champIdOf = (p) => String(p.rawChampionName || '').split('_').pop() || String(p.championName || '').replace(/[^A-Za-z]/g, '');

function readPlayers(game, champs) {
  const me = game.activePlayer || {};
  const myKey = me.riotId || me.summonerName;
  const players = (game.allPlayers || []).map((p) => {
    const id = champIdOf(p);
    const c = champs[id];
    return {
      id: c ? c.id : id,
      champ: c || null,
      name: p.riotIdGameName || (p.riotId || p.summonerName || '').split('#')[0],
      team: p.team,
      position: POSITIONS[p.position] || '',
      level: p.level || 1,
      dead: !!p.isDead,
      scores: { kills: 0, deaths: 0, assists: 0, creepScore: 0, ...(p.scores || {}) },
      items: (p.items || []).map((i) => i.itemID).filter(Boolean),
      isMe: (p.riotId || p.summonerName) === myKey,
    };
  });
  const self = players.find((p) => p.isMe) || players[0];
  return { players, self };
}

function enemyThreats(enemies, items, kits, lanePos) {
  let ad = 0;
  let apv = 0;
  let armorStack = 0;
  let mrStack = 0;
  let hpStack = 0;
  const healers = [];
  const shielders = [];
  const cc = [];
  const stealth = [];
  const critUsers = [];
  const fed = [];
  const physicalThreats = [];
  const magicThreats = [];
  for (const e of enemies) {
    if (!e.champ) continue;
    const kit = kits[e.champ.id];
    const k = e.scores;
    const perf = (k.kills + k.assists * 0.5 + 1) / (k.deaths + 1);
    const owned = e.items.map((id) => items[id]).filter(Boolean);
    const gold = owned.reduce((a, i) => a + i.gold, 0);
    const weight = (1 + Math.min(perf, 6) * 0.25 + gold / 6000) * (lanePos && e.position === lanePos ? 1.6 : 1);
    const type = damageTypeOf(e.champ, kit);
    let apShare = apShareOf(type);
    const itAP = owned.reduce((a, i) => a + (i.stats.FlatMagicDamageMod || 0), 0);
    const itAD = owned.reduce((a, i) => a + (i.stats.FlatPhysicalDamageMod || 0) * 1.8, 0);
    if (itAP + itAD > 0) apShare = 0.5 * apShare + 0.5 * (itAP / (itAP + itAD));
    apv += weight * apShare;
    ad += weight * (1 - apShare);
    (apShare >= 0.5 ? magicThreats : physicalThreats).push({ name: e.champ.name, weight });

    // Kit-based threats, each tied to the abilities that cause it.
    const healAbilities = kit ? kit.heals : [];
    const itemHeal = owned.some((i) => !i.tags.includes('Boots') && (i.feat.ls > 0 || i.feat.vamp));
    if (healAbilities.length >= 2 || (HEALERS.has(e.champ.id) && (healAbilities.length || !kit)) || (healAbilities.length && itemHeal)) {
      healers.push({ name: e.champ.name, abilities: healAbilities.slice(0, 2) });
    }
    if (kit?.shields.length) shielders.push({ name: e.champ.name, abilities: kit.shields.slice(0, 2) });
    if (kit?.hardCc.length) cc.push({ name: e.champ.name, abilities: kit.hardCc });
    if (kit?.stealth.length) stealth.push({ name: e.champ.name, abilities: kit.stealth.slice(0, 1) });
    if (owned.some((i) => i.feat.crit > 0)) critUsers.push(e.champ.name);

    armorStack += owned.reduce((a, i) => a + (i.stats.FlatArmorMod || 0), 0);
    mrStack += owned.reduce((a, i) => a + (i.stats.FlatSpellBlockMod || 0), 0);
    hpStack += owned.reduce((a, i) => a + (i.stats.FlatHPPoolMod || 0), 0);
    if (k.kills >= 4 && perf >= 3) fed.push({ name: e.champ.name, tag: e.champ.tags[0], kda: `${k.kills}/${k.deaths}/${k.assists}`, type });
  }
  const total = ad + apv || 1;
  const byWeight = (xs) => xs.sort((a, b) => b.weight - a.weight).map((x) => x.name);
  return {
    adShare: ad / total,
    apShare: apv / total,
    healers,
    shielders,
    cc,
    ccCount: cc.reduce((a, c) => a + c.abilities.length, 0),
    stealth,
    critUsers,
    armorStack,
    mrStack,
    hpStack,
    fed,
    physicalThreats: byWeight(physicalThreats),
    magicThreats: byWeight(magicThreats),
  };
}

const pct = (x) => `${Math.round(x * 100)}%`;
const withAbilities = (xs) => list(xs.map((x) => (x.abilities.length ? `${x.name} (${x.abilities.join(', ')})` : x.name)), 3);

// Who you are, your role and your lane opponent, before any advice is worked out (main.js uses it
// to fetch the right build first).
function laneOf(game, champs) {
  const { players, self } = readPlayers(game, champs);
  if (!self || !self.champ) return null;
  const enemies = players.filter((p) => p.team !== self.team);
  const lane = self.position ? enemies.find((e) => e.position === self.position) || null : enemies.length === 1 ? enemies[0] : null;
  return { me: self.champ.id, role: self.position, opp: lane && lane.champ ? lane.champ.id : null };
}

// 'ap' or 'ad' when most of a build's core items give that kind of damage, else null (tank and
// support cores, or an even mix).
function buildDamage(build, items) {
  if (!build || !build.core) return null;
  let ap = 0;
  let ad = 0;
  for (const id of build.core) {
    const f = items[id]?.feat;
    if (!f) continue;
    if (f.ap > 0 && !(f.ad > 0)) ap++;
    else if ((f.ad > 0 || f.as > 0 || f.crit > 0) && !(f.ap > 0)) ad++;
  }
  const n = build.core.length;
  return ap * 2 > n ? 'ap' : ad * 2 > n ? 'ad' : null;
}

// The build path you're on (opgg.js corePaths): the one sharing the most of your finished items,
// the most played one on a tie. Before your first finished item: none, so the most played path
// stays. A Kayn who opens Black Cleaver gets the Rhaast path, one who opens Hubris the Shadow
// Assassin path.
function choosePath(build, owned, items) {
  if (!build || !build.paths || build.paths.length < 2) return null;
  const mine = new Set((owned || []).filter((id) => items[id]?.finished && !items[id].boots));
  if (!mine.size) return null;
  let best = null;
  let bestHits = 0;
  for (const p of build.paths.slice(0, 8)) {
    const hits = p.core.filter((id) => mine.has(id)).length;
    if (hits > bestHits) { best = p; bestHits = hits; }
  }
  return best;
}

function advise(game, { champs, items, pool, kits = {}, stats = null, build = null }) {
  const { players, self } = readPlayers(game, champs);
  if (!self || !self.champ) return null;
  const onPath = choosePath(build, self.items, items);
  if (onPath && onPath !== build.paths[0]) build = { ...build, core: onPath.core, coreGames: onPath.games, coreWin: onPath.win, corePick: onPath.share };
  const allies = players.filter((p) => p.team === self.team);
  const enemies = players.filter((p) => p.team !== self.team);
  const myKit = kits[self.champ.id];
  const prof = champProfile(self.champ, myKit, buildDamage(build, items));
  const th = enemyThreats(enemies, items, kits, self.position);

  // What this game calls for, on top of what the champion always wants.
  const w = { ...prof.weights };
  const def = prof.squishy ? 0.45 : 0.9;
  w.armor = (w.armor || 0) + th.adShare * def;
  w.mr = (w.mr || 0) + th.apShare * def;
  if (th.healers.length >= 2) w.gw = 1.4;
  else if (th.healers.length === 1) w.gw = 0.6;
  if (!prof.ap && th.shielders.length) w.antishield = th.shielders.length >= 2 ? 0.7 : 0.35;
  if (th.ccCount >= 4) w.tenacity = prof.squishy ? 0.35 : 0.5;
  if (prof.squishy && th.cc.some((c) => /suppress/i.test(c.abilities.join(' ')) || c.abilities.length >= 2)) w.cleanse = 0.45;
  if (!prof.squishy && th.critUsers.length >= 2) w.anticrit = 0.5;
  if (!prof.squishy && th.critUsers.length >= 1) w.antias = 0.3;
  if (!prof.ap && th.armorStack > 120) w.apen = (w.apen || 0) + 0.6;
  if (prof.ap && th.mrStack > 100) w.mpen = (w.mpen || 0) + 0.6;
  if (th.hpStack > 1500) w.maxhp = (w.maxhp || 0) + 0.5;
  // A fed burst champion: answer the damage they actually deal.
  const burst = th.fed.find((f) => ['Assassin', 'Fighter', 'Mage'].includes(f.tag));
  if (prof.squishy && burst) {
    if (burst.type === 'magic') Object.assign(w, { spellshield: 0.7, mr: w.mr + 0.3, shield: Math.max(w.shield || 0, 0.3) });
    else Object.assign(w, { stasis: 0.8, armor: w.armor + 0.3, shield: Math.max(w.shield || 0, 0.3) });
  }

  const myName = self.champ.name;
  const empowered = myKit?.empoweredBy?.[0];
  const reasons = {
    gw: [`Anti-heal vs ${list(th.healers.map((h) => h.name), 2)}`, `Grievous Wounds cuts the healing from ${withAbilities(th.healers)}.`],
    armor: [`Armor vs ${pct(th.adShare)} physical damage`, `Most of their damage is physical: ${list(th.physicalThreats, 3)}.`],
    mr: [`Magic resist vs ${pct(th.apShare)} magic damage`, `Their magic damage comes from ${list(th.magicThreats, 3)}.`],
    apen: th.armorStack > 120 ? ['Armor pen vs their armor', 'They are stacking armor, so penetration keeps your damage up.'] : ['Armor penetration', `More damage from ${myName}'s physical abilities and attacks.`],
    mpen: th.mrStack > 100 ? ['Magic pen vs their resist', 'They are stacking magic resist, so penetration keeps your damage up.'] : ['Magic penetration', `More damage from ${myName}'s magic abilities.`],
    maxhp: ['Max-health damage vs tanks', 'Their team is building a lot of health.'],
    stasis: burst ? [`Stasis vs ${burst.name}'s burst`, `${burst.name} is fed (${burst.kda}) and deals physical burst; stasis lets you dodge the all-in.`] : ['Stasis to survive burst', ''],
    spellshield: burst ? [`Spell shield vs ${burst.name}`, `${burst.name} is fed (${burst.kda}) and bursts with magic abilities; a spell shield blocks the first one.`] : ['Spell shield', ''],
    shield: burst ? [`Lifeline vs ${burst.name}`, `A shield when you drop low helps you survive ${burst.name} (${burst.kda}).`] : ['Lifesaving shield', ''],
    antishield: [`Cuts shields: ${list(th.shielders.map((s) => s.name), 2)}`, `Shield Reaver weakens the shields from ${withAbilities(th.shielders)}.`],
    tenacity: [`Tenacity vs ${th.ccCount} CC abilities`, `Shorter crowd control from ${withAbilities(th.cc)}.`],
    cleanse: ['Cleanse vs hard CC', `Removes crowd control from ${withAbilities(th.cc)}.`],
    anticrit: [`Less crit damage: ${list(th.critUsers, 2)}`, `${list(th.critUsers, 3)} are building critical strike.`],
    antias: [`Slows ${list(th.critUsers, 2)}'s attacks`, 'Reduces the attack speed of their auto-attackers near you.'],
    spellblade: [`Spellblade for ${empowered || myName}`, empowered ? `${myName}'s ${empowered} empowers your next attack, which Spellblade adds to.` : 'Your kit empowers your next attack.'],
    healshield: ['Stronger heals and shields', `Boosts the heals and shields in ${myName}'s kit.`],
  };
  const core = [`Strong on ${myName}`, `${prof.ap ? 'Ability power' : 'Attack damage'} for ${myName}'s ${prof.type === 'mixed' ? 'mixed' : prof.type} damage${myKit && prof.usesMana && prof.weights.mana ? ', plus mana for your abilities' : ''}.`];
  const reasonFor = (key) => reasons[key] || core;

  // Your lane opponent: same position. Practice Tool and some modes give no position; with a
  // single enemy, that's who you're up against.
  const lane = self.position ? enemies.find((e) => e.position === self.position) || null : enemies.length === 1 ? enemies[0] : null;

  // Real win rates from ranked games (stats.js), when collected: how the item does on your
  // champion in your role, and how it does against these enemy champions and your lane opponent.
  const st = stats && stats.has ? stats : null;
  const enemyKeys = enemies.filter((e) => e.champ).map((e) => e.champ.key);
  const laneKey = lane && lane.champ ? lane.champ.key : null;
  const dataFor = (it) => {
    if (!st) return null;
    const own = self.position ? st.itemWinRate(self.champ.key, self.position, it.id) : null;
    const vsTeam = st.itemLift(it.id, enemyKeys);
    const vsLane = laneKey ? st.itemLift(it.id, [laneKey]) : null;
    let score = 0;
    if (own && own.games >= 15) score += (own.score - 0.5) * 6 + Math.min(own.games / 300, 0.3);
    if (vsTeam) score += vsTeam.lift * 8;
    if (vsLane) score += vsLane.lift * 6;
    return { own, vsTeam, vsLane, score };
  };

  const owned = new Set(self.items);
  const ownsBoots = self.items.some((id) => items[id]?.tags.includes('Boots'));
  // Penetration only counts as a situational reason when they're actually stacking resists.
  const situational = new Set(SITUATIONAL);
  if (th.armorStack <= 120) situational.delete('apen');
  if (th.mrStack <= 100) situational.delete('mpen');
  const scoreItem = (it) => {
    const f = it.feat;
    let score = 0;
    let best = null;
    let bestPart = 0;
    let situ = null;
    let situPart = 0;
    for (const [k, weight] of Object.entries(w)) {
      const part = (f[k] || 0) * weight;
      score += part;
      if (part > bestPart) { bestPart = part; best = k; }
      if (situational.has(k) && part > situPart) { situPart = part; situ = k; }
    }
    // Explain the pick by the game situation whenever that was a real part of it.
    if (situ && situPart >= 0.3) best = situ;
    if (f.antishield && (w.antishield || 0) >= 0.35) best = 'antishield';
    if (f.gw && (w.gw || 0) >= 1) best = 'gw'; // anti-heal is the point when they have healers

    // Only items this champion's kit can actually use.
    const offense = f.ap || f.ad || f.as || f.crit;
    const defense = f.hp || f.armor || f.mr;
    if (!prof.tanky && prof.ap && f.ad > 0 && !f.ap) score -= 0.8;
    if (!prof.tanky && !prof.ap && f.ap > 0 && !f.ad) score -= 0.8;
    if (prof.tanky && offense && !defense) score -= 0.8;
    if (prof.tanky && ((f.ap && !prof.weights.ap) || (f.ad && !prof.weights.ad))) score -= 0.8;
    if (f.crit > 0 && !prof.marksman) score -= 0.6;
    if (f.healshield && !prof.enchanter) score -= 0.5;
    if (f.mana > 0 && !prof.usesMana) score -= 1.2; // no mana items for Garen, Zed, Katarina...
    if (f.spellblade && !w.spellblade) score -= 0.3;
    if (f.cleave && prof.ranged) score -= 1;
    if (f.bolts && !prof.ranged) score -= 1;
    // Damage dealers need their kind of damage from every item (no Thornmail on Ahri or Jinx).
    if (!prof.tanky && !prof.enchanter && !it.boots && !(prof.ap ? f.ap : f.ad || f.as || f.crit)) score -= 0.9;
    let [reason, detail] = reasonFor(best);
    const data = dataFor(it);
    if (data) {
      score += data.score;
      const pctOf = (x) => `${Math.round(x * 100)}%`;
      const lv = data.vsLane && data.vsLane.per[0];
      if (lv && lv.games >= 40 && data.vsLane.lift >= 0.03) {
        reason = `Wins ${pctOf(lv.winRate)} vs ${lane.champ.name}`;
        detail = `In ${lv.games} ranked games on patch ${st.patch}, this item won ${pctOf(lv.winRate)} of the time against ${lane.champ.name}. ${detail}`;
      } else if (data.own && data.own.games >= 40 && data.own.winRate >= 0.53 && !SITUATIONAL.has(best)) {
        reason = `${pctOf(data.own.winRate)} win rate on ${myName}`;
        detail = `Won ${pctOf(data.own.winRate)} of ${data.own.games} ranked games on ${myName} ${self.position ? 'in ' + self.position : ''} this patch.`;
      }
    }
    return { it, score, reason, detail };
  };

  // ---- The winning build (OP.GG: what players in your chosen rank range win with on this
  // champion, against this lane opponent when known). Core items come first; a counter only jumps
  // ahead of them when the threat is urgent, and otherwise goes in the later, flexible slots,
  // preferably one players actually build there.
  const poolById = new Map(pool.map((it) => [it.id, it]));
  const ownedFinished = self.items.filter((id) => items[id]?.finished && !items[id].boots);
  const slotNo = Math.min(ownedFinished.length + 1, 6);
  const coreIds = build ? build.core.filter((id) => poolById.has(id) && !poolById.get(id).boots) : [];
  const coreLeft = coreIds.filter((id) => !owned.has(id));
  const vsText = build && build.vs ? ` vs ${build.vs}` : '';
  const reasonKey = (reason) => Object.keys(reasons).find((k) => reasons[k][0] === reason) || '';
  // How often players build an item in your next slots, and how it wins there (vs that slot's average).
  const metaOf = (id) => {
    if (!build) return null;
    let best = null;
    // Late slots have few games, so from item 4 on, items 4-6 are read together.
    for (let s = Math.min(slotNo, 4); s <= 6; s++) {
      const opts = build.slots[s] || [];
      const total = opts.reduce((n, o) => n + o.games, 0);
      const avg = total ? opts.reduce((n, o) => n + o.win * o.games, 0) / total : 0.5;
      const o = opts.find((x) => x.id === id);
      if (o && o.games >= 30 && (!best || o.pick > best.pick)) best = { ...o, slot: s, edge: o.win - avg };
    }
    return best;
  };
  // Popular enough to trust, then how much more it wins than the slot's other options (pulled toward
  // the average by 150 games, so a rare item needs real evidence).
  const shrunkEdge = (m) => (m.win * m.games + (m.win - m.edge) * 150) / (m.games + 150) - (m.win - m.edge);
  const metaBonus = (m) => (m ? Math.min(m.pick, 0.6) * 2 + Math.max(-0.06, Math.min(0.06, shrunkEdge(m))) * 16 : 0);
  // Players have clear favourites for this slot: an item none of them build needs a real reason.
  const slotKnown = build && (build.slots[Math.min(slotNo, 4)] || []).length >= 3;
  const scoreBuilt = (it) => {
    const r = scoreItem(it);
    if (!build) return r;
    const m = metaOf(it.id);
    const coreIdx = coreLeft.indexOf(it.id);
    const score = r.score + metaBonus(m) + (coreIdx === 0 ? 2.2 : coreIdx > 0 ? 1.6 : 0) - (!m && coreIdx < 0 && slotKnown ? 0.4 : 0);
    let { reason, detail } = r;
    const situationalPick = situational.has(reasonKey(r.reason));
    if (coreIdx >= 0) {
      const winTxt = build.coreWin ? `${Math.round(build.coreWin * 100)}% win rate` : 'most built';
      reason = `Core ${coreIds.indexOf(it.id) + 1}/${coreIds.length}: ${winTxt}${vsText}`;
      detail = `What ${build.source} players win with on ${myName}${vsText}: ${coreIds.map((id) => items[id]?.name).filter(Boolean).join(' › ')}${build.coreGames ? ` (${build.coreGames.toLocaleString('en-US')} games)` : ''}. Build these first.`;
    } else if (m && !situationalPick) {
      reason = `Item ${m.slot}: built by ${Math.round(m.pick * 100)}%, ${Math.round(m.win * 100)}% win rate`;
      detail = `${build.source} players on ${myName}${vsText} build ${it.name} as item ${m.slot} in ${Math.round(m.pick * 100)}% of games and win ${Math.round(m.win * 100)}%. ${r.detail}`;
    } else if (m && situationalPick) {
      detail = `${r.detail} Also a proven option: ${Math.round(m.pick * 100)}% of ${build.source} players build it as item ${m.slot}.`;
    }
    return { ...r, score, reason, detail, core: coreIdx >= 0, meta: m, situational: situationalPick && coreIdx < 0 };
  };

  const ranked = pool.filter((it) => !it.boots && !owned.has(it.id)).map(scoreBuilt).sort((a, b) => b.score - a.score);
  const picks = [];
  const pushPick = (r) => {
    if (!r || picks.includes(r) || picks.length >= 3) return;
    // Keep the picks varied: one of each answer (one anti-heal item, one stasis item... is enough).
    if (['gw', 'stasis', 'antishield', 'cleanse'].some((k) => r.it.feat[k] && picks.some((p) => p.it.feat[k]))) return;
    picks.push(r);
  };
  if (build && coreIds.length) {
    const coreRanked = coreLeft.map((id) => ranked.find((r) => r.it.id === id)).filter(Boolean);
    // A counter is worth showing when the game situation is a big part of why it scores well.
    const counter = ranked.find((r) => r.situational && scoreItem(r.it).score >= 1.1);
    const urgent = counter && burst && prof.squishy && (counter.it.feat.stasis || counter.it.feat.spellshield || counter.it.feat.shield) && slotNo >= 2;
    // Two core items, then the counter; or the counter first when it's urgent.
    if (urgent) pushPick(counter);
    for (const r of coreRanked.slice(0, counter ? 2 : 3)) pushPick(r);
    if (counter) pushPick(counter);
    for (const r of coreRanked) pushPick(r);
    for (const r of ranked) pushPick(r);
  } else {
    for (const r of ranked) {
      if (picks.length >= 3) break;
      if (picks.filter((p) => p.reason === r.reason).length >= 2) continue;
      pushPick(r);
    }
  }
  const bootsScore = (it) => {
    const r = scoreItem(it);
    const o = build ? build.boots.find((b) => b.id === it.id) : null;
    if (!o) return r;
    // Most players' choice, nudged by how each pair of boots wins compared to the others.
    const total = build.boots.reduce((n, b) => n + b.games, 0) || 1;
    const avg = build.boots.reduce((n, b) => n + b.win * b.games, 0) / total;
    const edge = (o.win * o.games + avg * 200) / (o.games + 200) - avg;
    const score = r.score + Math.min(o.pick, 0.9) * 1.2 + Math.max(-0.05, Math.min(0.05, edge)) * 12;
    const top = build.boots[0] && build.boots[0].id === it.id;
    return top && !situational.has(reasonKey(r.reason))
      ? { ...r, score, reason: `Most built: ${Math.round(o.pick * 100)}% of players${vsText}`, detail: `${build.source} players on ${myName}${vsText} pick ${it.name} in ${Math.round(o.pick * 100)}% of games (${Math.round(o.win * 100)}% win rate).` }
      : { ...r, score };
  };
  let bootsPick = ownsBoots ? null : pool.filter((it) => it.boots).map(bootsScore).sort((a, b) => b.score - a.score)[0] || null;

  // ---- Six item slots (the trinket has its own) ----
  // A finished build is boots plus five items (six without boots), so never suggest more items than
  // there is room for; once the build is full, only a swap makes sense.
  const slotsUsed = self.items.filter((id) => items[id] && !items[id].tags.includes('Trinket')).length;
  const freeSlots = Math.max(0, 6 - slotsUsed);
  const myBoots = self.items.find((id) => items[id]?.boots);
  if (!myBoots && ownedFinished.length >= 6) bootsPick = null;
  const itemsLeft = Math.max(0, 6 - (myBoots || bootsPick ? 1 : 0) - ownedFinished.length);
  if (picks.length > itemsLeft) picks.length = itemsLeft;
  // The whole build, six slots: boots, what you own, then what's next.
  const finalBuild = [...(myBoots ? [{ id: myBoots, owned: true }] : bootsPick ? [{ id: bootsPick.it.id, owned: false }] : []), ...ownedFinished.map((id) => ({ id, owned: true })), ...picks.map((p) => ({ id: p.it.id, owned: false }))];
  for (const r of ranked) {
    if (finalBuild.length >= 6) break;
    if (finalBuild.some((f) => f.id === r.it.id)) continue;
    if (['gw', 'stasis', 'antishield', 'cleanse'].some((k) => r.it.feat[k] && finalBuild.some((f) => items[f.id]?.feat?.[k]))) continue;
    finalBuild.push({ id: r.it.id, owned: false, later: true });
  }
  finalBuild.length = Math.min(finalBuild.length, 6);

  // Swaps: with a (nearly) full inventory, replace the item that fits this game worst when a
  // much better counter exists. Boots too (e.g. Mercury's against heavy crowd control).
  let swap = null;
  if ((slotsUsed >= 6 || ownedFinished.length >= 5) && ranked.length) {
    // Never suggest selling a core item.
    const worst = ownedFinished.filter((id) => !coreIds.includes(id)).map((id) => ({ ...scoreBuilt(items[id]), id })).sort((a, b) => a.score - b.score)[0];
    const best = picks[0] || ranked[0];
    if (worst && best && best.score - worst.score >= 0.8) {
      swap = { sell: { id: worst.id, name: items[worst.id].name, refund: items[worst.id].sell }, buy: { id: best.it.id, name: best.it.name, gold: best.it.gold }, reason: best.reason, detail: best.detail };
    }
  }
  let bootsSwap = null;
  if (myBoots) {
    const bestBoots = pool.filter((it) => it.boots).map(bootsScore).sort((a, b) => b.score - a.score)[0];
    const current = bootsScore(items[myBoots]);
    if (bestBoots && bestBoots.it.id !== myBoots && bestBoots.score - current.score >= 0.6) {
      bootsSwap = { sell: { id: myBoots, name: items[myBoots].name, refund: items[myBoots].sell }, buy: { id: bestBoots.it.id, name: bestBoots.it.name, gold: bestBoots.it.gold }, reason: bestBoots.reason, detail: bestBoots.detail };
    }
  }
  // Buy-now: aim at the top pick, unless another of the top picks is nearly as good and the
  // parts you already carry get you much closer to it.
  const curGold = Math.floor(game.activePlayer?.currentGold || 0);
  let nextItem = null;
  let plan = null; // reassigned below for starting items
  if (!swap && picks.length) {
    const options = picks.map((p) => ({ p, plan: buyNow(p.it.id, self.items, curGold, items) })).filter((o) => o.plan);
    const best = options[0];
    const closer = options.find((o) => o !== best && best.p.score - o.p.score <= 0.4 && best.plan.remaining - o.plan.remaining >= 400);
    const chosen = closer || best;
    if (chosen) {
      nextItem = chosen.p;
      plan = chosen.plan;
    }
  }

  // Each part you buy takes a slot until it builds into something: only suggest what fits, and
  // with a full bag, what to sell first (starting items and potions) to make room.
  if (plan && !plan.complete && plan.items.length > freeSlots) {
    if (freeSlots > 0) {
      const fits = plan.items.slice(0, freeSlots);
      plan = { ...plan, items: fits, spend: fits.reduce((n, i) => n + i.cost, 0) };
    } else {
      const sellable = self.items.find((id) => SELL_FIRST.has(id) || items[id]?.starter) || self.items.find((id) => items[id] && items[id].tags.includes('Consumable'));
      plan = { ...plan, items: [], spend: 0, blocked: true, makeRoom: sellable ? { id: sellable, name: items[sellable].name, refund: items[sellable].sell } : null };
    }
  }

  // The first minutes: what to start with, if you haven't bought it yet.
  const gameTime = Math.floor(game.gameData?.gameTime || 0);
  if (build && build.starter && gameTime < 100 && !self.items.some((id) => items[id] && items[id].gold >= 400 && !items[id].tags.includes('Trinket'))) {
    const want = build.starter.ids.slice();
    for (const id of self.items) {
      const i = want.indexOf(id);
      if (i >= 0) want.splice(i, 1);
    }
    const startItems = want.filter((id) => items[id]).map((id) => ({ id, name: items[id].name, cost: items[id].gold }));
    if (startItems.length) {
      const spend = startItems.reduce((n, i) => n + i.cost, 0);
      plan = { starter: true, complete: false, items: startItems, spend, remaining: spend };
      nextItem = { it: { id: startItems[0].id, name: 'Starting items' } };
    }
  }

  // Your lane opponent at a glance, and who's ahead in items.
  let laneInfo = null;
  if (lane && lane.champ) {
    const kit = kits[lane.champ.id];
    const type = damageTypeOf(lane.champ, kit);
    const bits = [type === 'mixed' ? 'mixed damage' : `${type} damage`];
    if (kit?.heals.length) bits.push(`heals (${kit.heals[0]})`);
    if (kit?.shields.length) bits.push(`shields (${kit.shields[0]})`);
    if (kit?.hardCc.length) bits.push(`crowd control (${kit.hardCc.join(', ')})`);
    if (kit?.stealth.length) bits.push('can go invisible');
    const itemGold = (p) => p.items.reduce((a, id) => a + (items[id] && !items[id].tags.includes('Trinket') ? items[id].gold : 0), 0);
    laneInfo = {
      note: `${lane.champ.name}: ${bits.join(', ')}`,
      goldDiff: itemGold(self) - itemGold(lane),
      finished: lane.items.filter((id) => items[id]?.finished),
    };
  }

  // Tips that aren't items.
  const tips = th.stealth.map((s) => `${s.name} can go invisible (${s.abilities.join(', ')}): carry a Control Ward.`);

  const gold = Math.floor(game.activePlayer?.currentGold || 0);
  const summary = (p) => ({ id: p.id, name: p.name, level: p.level, dead: p.dead, position: p.position, items: p.items, kda: `${p.scores.kills}/${p.scores.deaths}/${p.scores.assists}`, cs: p.scores.creepScore, ward: Math.round(p.scores.wardScore || 0), isMe: p.isMe });
  const out = (r) => ({ id: r.it.id, name: r.it.name, gold: r.it.gold, reason: r.reason, detail: r.detail, core: !!r.core, counter: !!r.situational });

  return {
    gameTime: Math.floor(game.gameData?.gameTime || 0),
    mode: game.gameData?.gameMode || '',
    me: { ...summary(self), gold, damageType: prof.type },
    lane: lane ? summary(lane) : null,
    threats: {
      adShare: th.adShare,
      apShare: th.apShare,
      healers: th.healers.map((h) => h.name),
      shielders: th.shielders.map((s) => s.name),
      ccCount: th.ccCount,
      fed: th.fed,
    },
    tips,
    data: st ? { matches: st.matches, patch: st.patch } : null,
    matchup: st && laneKey && self.position ? st.matchup(self.champ.key, self.position, laneKey) : null,
    picks: picks.map(out),
    slots: { used: slotsUsed, free: freeSlots, itemsLeft },
    finalBuild,
    build: build ? { source: build.source, vs: build.vs, spells: build.spells ? build.spells.ids : [], core: coreIds, coreWin: build.coreWin, coreGames: build.coreGames, winRate: build.winRate, games: build.games, tip: build.tip || '', laneAdvantage: build.laneAdvantage || '', playStyle: build.playStyle || '' } : null,
    boots: bootsPick ? out(bootsPick) : null,
    swap,
    bootsSwap,
    buyNow: plan ? { target: { id: nextItem.it.id, name: nextItem.it.name }, ...plan } : null,
    laneInfo,
    allies: allies.map(summary),
    enemies: enemies.map(summary),
  };
}

module.exports = { prepareItems, advise, laneOf, champProfile, damageTypeOf, buyNow, isStarter, SELL_FIRST, buildDamage, choosePath };
