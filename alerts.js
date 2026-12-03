// Short in-game alerts for moments that change how you should play, from what the scoreboard
// shows: your lane opponent or their jungler reaching level 6 (ultimate), an enemy becoming fed,
// and the one-time objectives that are easy to forget (Voidgrubs at 8:00, Rift Herald at 15:00).
// Dragon and Baron timers are handled with the best move (winchance.js).
//
// Nothing here reads cooldowns or anything hidden: levels and scores are on the scoreboard.
// Plain Node, no Electron, so it can be tested on its own.
const TIMED = [
  { id: 'grubs', at: 480, text: 'Voidgrubs spawn at 8:00 in the Baron pit. Push your wave first so you can move.' },
  { id: 'herald', at: 900, text: 'Rift Herald spawns at 15:00 in the Baron pit. Push your wave first so you can move.' },
];
const SHOW_FOR = 14; // seconds of game time an alert stays current

function createAlerts() {
  let seen = null;
  let queue = [];
  let current = null;
  let count = 0;
  const push = (tag, text) => queue.push({ id: ++count, tag, text });
  return {
    reset() {
      seen = null;
      queue = [];
      current = null;
    },
    // state: { gameTime, mode, me: { level }, laneId, enemies: [{ id, name, level, position }],
    //          fed: [{ name, kda, type }], ultOf: { [championId]: ultimate name } }
    step(state) {
      const t = state.gameTime || 0;
      const first = !seen;
      if (first) seen = { levels: {}, fed: new Set(), timed: new Set() };
      for (const e of state.enemies || []) {
        const before = seen.levels[e.id] || (first ? e.level : 1);
        seen.levels[e.id] = e.level;
        if (first) continue;
        const ult = (state.ultOf && state.ultOf[e.id]) || 'their ultimate';
        const isLane = e.id === state.laneId;
        const crossed = (n) => before < n && e.level >= n;
        if (crossed(6)) {
          const behind = isLane && state.me && state.me.level < 6 ? ` You are level ${state.me.level}: give ground until you have yours.` : '';
          if (isLane) push('Level 6', `${e.name} hit 6: ${ult} is available.${behind}`);
          else if (e.position === 'jungle') push('Level 6', `Their jungler ${e.name} hit 6: ganks now come with ${ult}.`);
        } else if (isLane && (crossed(11) || crossed(16))) {
          push(`Level ${e.level >= 16 ? 16 : 11}`, `${e.name} has the next rank of ${ult}.`);
        }
      }
      for (const f of state.fed || []) {
        if (seen.fed.has(f.name)) continue;
        seen.fed.add(f.name);
        if (first) continue;
        const answer = f.type === 'physical' ? ' Armor is worth more now.' : f.type === 'magic' ? ' Magic resist is worth more now.' : '';
        push('Fed', `${f.name} is ${f.kda}: don't fight them alone.${answer}`);
      }
      if (state.mode === 'CLASSIC') {
        for (const o of TIMED) {
          if (seen.timed.has(o.id) || t < o.at - 60) continue;
          seen.timed.add(o.id);
          if (t < o.at) push('Objective', o.text);
        }
      }
      if (current && t - current.at >= SHOW_FOR) current = null;
      if (!current && queue.length) current = { ...queue.shift(), at: t };
      return current ? { id: current.id, tag: current.tag, text: current.text } : null;
    },
  };
}

module.exports = { createAlerts };
