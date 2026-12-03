// Game plan for the loading screen: who out-scales whom, what each team is built to do, the enemy's
// weak spots and threats, and the items this enemy team calls for. Pre-game planning only.
//
// Plain Node: main.js passes in the champions (with kits and scaling) and the scouting flags.

const MAGE_POKE = new Set(['Xerath', 'Ziggs', 'Vel\'Koz', 'Lux', 'Jayce', 'Varus', 'Nidalee', 'Zoe', 'Hwei', 'Karma', 'Brand', 'Seraphine', 'Ezreal', 'Corki', 'Mel']);
const PICK = new Set(['Blitzcrank', 'Thresh', 'Pyke', 'Nautilus', 'Morgana', 'Ahri', 'LeBlanc', 'Elise', 'Rengar', 'Kha\'Zix', 'Evelynn', 'Zed', 'Talon', 'Qiyana', 'Naafiri', 'Nocturne', 'Twisted Fate', 'Pantheon']);
const SPLIT = new Set(['Fiora', 'Jax', 'Tryndamere', 'Camille', 'Yorick', 'Nasus', 'Trundle', 'Gwen', 'Shen', 'Master Yi', 'Irelia', 'Riven', 'Sion', 'Udyr', 'Kayle', 'Briar', 'Yone', 'Yasuo']);
const ENCHANT = new Set(['Lulu', 'Janna', 'Soraka', 'Yuumi', 'Nami', 'Sona', 'Milio', 'Karma', 'Renata Glasc', 'Seraphine', 'Ivern', 'Taric']);

// champs: [{ name, tags, ranged, hardCc, heals, shields, type ('physical'|'magic'|'mixed'), tank, slope }]
function teamStyle(champs) {
  const s = { teamfight: 0, poke: 0, pick: 0, split: 0, protect: 0 };
  for (const c of champs) {
    if (c.tank || c.hardCc >= 2) s.teamfight += 1;
    if (MAGE_POKE.has(c.name)) s.poke += 1;
    if (PICK.has(c.name) || c.tags.includes('Assassin')) s.pick += 1;
    if (SPLIT.has(c.name)) s.split += 1;
    if (ENCHANT.has(c.name)) s.protect += 1;
    if (c.tags.includes('Marksman') && champs.some((x) => ENCHANT.has(x.name))) s.protect += 0.5;
  }
  const best = Object.entries(s).sort((a, b) => b[1] - a[1])[0];
  return best[1] >= 1.5 ? best[0] : 'balanced';
}
const STYLE_TEXT = {
  teamfight: 'teamfight and engage',
  poke: 'poke and siege',
  pick: 'pick-offs and assassins',
  split: 'split-push and side lanes',
  protect: 'protect the carry',
  balanced: 'balanced',
};
// How to play your style into theirs, in one line.
function styleAdvice(us, them) {
  if (us === 'teamfight' && them === 'poke') return 'Engage fast and commit together; don\'t sit in their poke.';
  if (us === 'teamfight' && them === 'pick') return 'Move as five and ward the river: they want to catch someone alone, you win grouped fights.';
  if (us === 'teamfight' && them === 'split') return 'Force 5v5 fights and objectives while their split-pusher is away.';
  if (us === 'teamfight') return 'Group for dragons and fights; your team wins the 5v5.';
  if (us === 'poke') return 'Chip them down before objectives; avoid fights until they are low.';
  if (us === 'pick') return 'Catch players alone in their jungle and river, then take objectives.';
  if (us === 'split') return 'Pressure side lanes and make them send players to stop you.';
  if (us === 'protect') return 'Fight around your carry and peel for them; don\'t dive.';
  if (them === 'pick') return 'Move together and ward the river: they want to catch someone alone.';
  if (them === 'poke') return 'Engage or flank; standing still in their range loses.';
  return 'Play to your lanes that are ahead and group for dragons.';
}

// players: [{ ally, name, champ (with kit fields above), flags: [{kind, text}], position }]
// myLane: { text, short } for your lane matchup, or null. Each line has a short version for in game.
function gamePlan(players, myLane) {
  const ally = players.filter((p) => p.ally);
  const enemy = players.filter((p) => !p.ally);
  const avgSlope = (xs) => {
    const v = xs.map((p) => p.champ.slope).filter((x) => x != null);
    return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
  };
  const lines = [];
  // Scaling.
  const us = avgSlope(ally);
  const them = avgSlope(enemy);
  let scaling = null;
  if (us != null && them != null) {
    const d = us - them;
    scaling = d >= 0.012 ? 'us' : d <= -0.012 ? 'them' : 'even';
    lines.push({
      kind: 'scaling',
      text: scaling === 'us' ? 'Your team out-scales theirs: play safe early and win the late game.' : scaling === 'them' ? 'Their team out-scales yours: press early leads and try to end before 30 minutes.' : 'Both teams scale about the same: the lanes that win early decide it.',
      short: scaling === 'us' ? 'You out-scale them: play safe early, win late.' : scaling === 'them' ? 'They out-scale you: press leads, end before 30 min.' : 'Even scaling: early lanes decide it.',
    });
  }
  // Styles.
  const ourStyle = teamStyle(ally.map((p) => p.champ));
  const theirStyle = teamStyle(enemy.map((p) => p.champ));
  lines.push({ kind: 'style', text: `You: ${STYLE_TEXT[ourStyle]}. Them: ${STYLE_TEXT[theirStyle]}. ${styleAdvice(ourStyle, theirStyle)}`, short: styleAdvice(ourStyle, theirStyle) });
  // Weak spots and threats (scouting).
  const weak = enemy.filter((p) => (p.flags || []).some((f) => ['new', 'autofill', 'cold'].includes(f.kind)));
  const threats = enemy.filter((p) => (p.flags || []).some((f) => f.kind === 'onetrick' || f.kind === 'hot'));
  if (weak.length) lines.push({ kind: 'weak', text: `${weak.slice(0, 2).map((p) => `${p.name} (${p.flags.find((f) => ['new', 'autofill', 'cold'].includes(f.kind)).text.split(':')[0].split(' (')[0].toLowerCase()})`).join(', ')}. Play around those lanes.` });
  if (threats.length) lines.push({ kind: 'threat', text: `${threats.slice(0, 2).map((p) => `${p.name} (${p.flags.find((f) => f.kind === 'onetrick' || f.kind === 'hot').text.split(':')[0].toLowerCase()})`).join(', ')}. Don't fight them alone.` });
  // Items this enemy team calls for.
  const items = [];
  const brief = [];
  const phys = enemy.filter((p) => p.champ.type === 'physical').length;
  const magic = enemy.filter((p) => p.champ.type === 'magic').length;
  const healers = enemy.filter((p) => p.champ.heals);
  const shields = enemy.filter((p) => p.champ.shields);
  const cc = enemy.reduce((n, p) => n + p.champ.hardCc, 0);
  const tanks = enemy.filter((p) => p.champ.tank).length;
  if (phys >= 4) { items.push('armor pays off (they are mostly physical; Plated Steelcaps are strong)'); brief.push('armor (mostly physical)'); }
  else if (magic >= 4) { items.push('magic resist pays off (they are mostly magic; Mercury\'s Treads are strong)'); brief.push('magic resist (mostly magic)'); }
  if (healers.length >= 2) { items.push(`anti-heal by your 2nd or 3rd item (${healers.slice(0, 3).map((p) => p.name).join(', ')} heal)`); brief.push('anti-heal by item 2–3'); }
  if (cc >= 8) { items.push(`tenacity (${cc} hard crowd-control abilities)`); brief.push(`tenacity (${cc} hard CC)`); }
  if (shields.length >= 2) { items.push(`a shield breaker if you deal physical damage (${shields.slice(0, 2).map((p) => p.name).join(', ')} shield)`); brief.push('a shield breaker'); }
  if (tanks >= 2) { items.push('penetration or max-health damage against their tanks'); brief.push('penetration vs tanks'); }
  const cap = (s) => s.replace(/^./, (c) => c.toUpperCase());
  if (items.length) lines.push({ kind: 'items', text: cap(`${items.slice(0, 3).join('; ')}.`), short: cap(brief.slice(0, 3).join(' · ')) });
  if (myLane) lines.push({ kind: 'lane', text: myLane.text, short: myLane.short });
  return { scaling, ourStyle, theirStyle, lines };
}

module.exports = { gamePlan, teamStyle };
