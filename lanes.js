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

// How likely each enemy is to be in each role, given who else is on their team.
// Every way of giving the picked enemies different roles is weighed by how often each champion is
// played there; a champion's chance for a role is the share of that weight where they hold it. So
// Yasuo next to Zed is far more likely top or bot than Yasuo alone would be, and a flexible pick
// stays uncertain instead of being forced into one lane. Roles nobody picked yet stay open: the
// chances for a role across the picked enemies add up to less than 1 until all five are in.
// Returns one { role, confidence, probs: { role: 0..1 } } per enemy; role is their most likely one
// in the single most likely line-up, confidence the chance they really are there.
function roleChances(weights) {
  const n = Math.min(weights.length, ROLES.length);
  if (!n) return [];
  const FLOOR = 0.005;
  const norm = weights.slice(0, n).map((w) => {
    const total = ROLES.reduce((s, r) => s + Math.max(w[r] || 0, 0), 0);
    return Object.fromEntries(ROLES.map((r) => [r, Math.max(total > 0 ? (w[r] || 0) / total : 1 / ROLES.length, FLOOR)]));
  });
  const sums = norm.map(() => Object.fromEntries(ROLES.map((r) => [r, 0])));
  let total = 0;
  let best = [];
  let bestScore = -1;
  const pick = [];
  const used = new Set();
  (function walk(i, score) {
    if (i === n) {
      total += score;
      pick.forEach((r, k) => (sums[k][r] += score));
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
      walk(i + 1, score * norm[i][r]);
      used.delete(r);
      pick.pop();
    }
  })(0, 1);
  return weights.map((w, i) => {
    if (i >= n) return { role: '', confidence: 0, probs: {} };
    const probs = Object.fromEntries(ROLES.map((r) => [r, total ? sums[i][r] / total : 0]));
    return { role: best[i] || '', confidence: best[i] ? probs[best[i]] : 0, probs };
  });
}

module.exports = { ROLES, roleWeights, assignRoles, roleChances };
