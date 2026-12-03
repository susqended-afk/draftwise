// Works out which enemy plays which role in champion select (the client hides the enemy team's roles).
//
// Each enemy gets a likelihood per role: from the ranked data (how often the champion is played
// there) when collected, otherwise from the client's recommended roles for that champion. Then
// every way of giving the enemies different roles is tried and the most likely one kept, so a team
// with Zed and Talon doesn't get two mid laners.

const ROLES = ['top', 'jungle', 'middle', 'bottom', 'utility'];

// The role each champion class usually plays, used to break ties when client position list is all we have.
const CLASS_ROLE = { Marksman: 'bottom', Support: 'utility', Assassin: 'middle', Mage: 'middle', Fighter: 'top', Tank: 'top' };

// clientRoles: the client's roles for this champion. tags: its classes. share(role): 0..1 or null.
// Used as last-resort fallback when OP.GG role-rate data is unavailable.
function roleWeights(clientRoles = [], tags = [], share = null) {
  const favoured = new Set(tags.map((t) => CLASS_ROLE[t]).filter(Boolean));
  const w = {};
  for (const r of ROLES) {
    // A champion with one role is surely there; one with four could be in any of them.
    let client = clientRoles.includes(r) ? 1 / Math.sqrt(clientRoles.length) : 0;
    if (client && favoured.has(r) && clientRoles.length > 1) client = Math.min(1, client * 1.15);
    const s = share ? share(r) : null;
    w[r] = s == null ? client : 0.7 * s + 0.3 * client;
  }
  return w;
}

// weights: one { role: likelihood } per enemy. Returns each enemy's role (or '' if more enemies than roles)
// and how sure we are of it (that role's likelihood as a 0..1 confidence).
// Uses log-probability scoring so teams with no conflicts score the highest joint probability.
function assignRoles(weights) {
  const n = Math.min(weights.length, ROLES.length);
  // Small floor avoids -Infinity when a champion has 0 weight in a slot,
  // but is tiny enough that a genuine 0 still loses badly to any positive weight.
  const FLOOR = 0.005;
  let best = [];
  let bestScore = -Infinity;
  const pick = [];
  const used = new Set();
  (function walk(i, score) {
    if (i === n) {
      if (score > bestScore) {
        bestScore = score;
        best = pick.slice();
      }
      return;
    }
    for (const r of ROLES) {
      if (used.has(r)) continue;
      used.add(r);
      pick.push(r);
      walk(i + 1, score + Math.log(Math.max(weights[i][r] || 0, FLOOR)));
      used.delete(r);
      pick.pop();
    }
  })(0, 0);
  return weights.map((w, i) => ({ role: best[i] || '', confidence: best[i] ? w[best[i]] || 0 : 0 }));
}

module.exports = { ROLES, roleWeights, assignRoles };
