// Reads what a champion's kit actually does from Riot's ability descriptions (Data Dragon).
//
// Used two ways by the build advisor:
//  - for you: what damage your abilities deal, whether your kit empowers your next attack
//    (Spellblade items), applies on-hit, uses mana, and whether you're melee or ranged.
//  - for enemies: who heals, who shields, who has hard crowd control, who can go invisible, and
//    whether their damage is physical or magic, each tied to the ability that does it.
//
// Plain Node, no Electron.

const RX = {
  magic: /magic damage/g,
  physical: /physical damage/g,
  trueDmg: /true damage/g,
  heal: /\b(heals?|healing|restores? (?:\w+ ){0,3}health|regenerates? (?:\w+ ){0,3}health|life ?steal|omnivamp|drains?)\b/,
  notHeal: /grievous wounds|reduc\w* healing|healing reduction/,
  shield: /\bshield(s|ed|ing)?\b/,
  notShield: /spell shield|shield reaver|breaks? (?:\w+ )?shields?/,
  hardCc: /\b(stun(s|ned|ning)?|binds?|bound|immobiliz\w*|roots?|rooted|snares?|knock(s|ed)? (up|back|aside|airborne)|knocks? (?:\w+ ){0,2}(up|back)|airborne|suppress(es|ed|ion)?|charm(s|ed)?|taunt(s|ed)?|fear(s|ed)?|flee|sleep|asleep|polymorph|pulls?|grounded)\b/,
  stealth: /\b(invisib\w*|camouflag\w*|stealth)\b/,
  empoweredAttack: /\bnext (basic )?attack|empowers? (?:\w+ ){0,2}(next )?(basic )?attack|(basic )?attacks? (?:\w+ ){0,3}deal bonus/,
  onHit: /on-hit/,
};

const count = (text, rx) => (text.match(rx) || []).length;

// detail: the champion's Data Dragon detail (passive + spells with plain-text descriptions).
// summary: the champion's entry from champion.json (for attack range and resource).
function analyzeKit(detail, summary) {
  const abilities = [detail.passive, ...detail.spells].map((a) => ({ name: a.name, key: a.key, text: String(a.desc || '').toLowerCase() }));
  const all = abilities.map((a) => a.text).join(' ');
  const which = (rx, not) => abilities.filter((a) => rx.test(a.text) && !(not && not.test(a.text) && !rx.test(a.text.replace(not, '')))).map((a) => a.name);
  const dmg = { magic: count(all, RX.magic), physical: count(all, RX.physical), true: count(all, RX.trueDmg) };
  return {
    id: detail.id,
    name: detail.name,
    dmg,
    heals: which(RX.heal, RX.notHeal),
    shields: which(RX.shield, RX.notShield),
    hardCc: which(RX.hardCc),
    stealth: which(RX.stealth),
    empoweredAttack: RX.empoweredAttack.test(all),
    empoweredBy: which(RX.empoweredAttack),
    onHit: RX.onHit.test(all),
    usesMana: (summary?.partype || detail.partype) === 'Mana',
    resource: summary?.partype || detail.partype || '',
    ranged: (summary?.stats?.attackrange || 0) > 325,
  };
}

module.exports = { analyzeKit };
