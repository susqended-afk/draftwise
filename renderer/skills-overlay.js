// Skill widget: your ability ranks, which one to level now (highlighted, with a +), and the next
// few level-ups in the plan. Only the parts that change are redrawn.
const api = window.dw;
const $ = (sel) => document.querySelector(sel);

const cache = new Map();
function html(el, value) {
  if (cache.get(el) === value) return;
  cache.set(el, value);
  morph(el, value); // only the changed parts (morph.js), so icons don't flash
}

function render(a) {
  const sk = a && a.skills;
  $('#panel').classList.toggle('hidden', !sk);
  if (!sk) return;
  const keys = ['Q', 'W', 'E', 'R'];

  // Header: "Level up Q" when there's a point to spend, otherwise the max order.
  $('#head').classList.toggle('up', !!sk.next);
  html($('#title'), sk.next ? `Level up ${sk.next}` : 'Skills');
  html($('#max'), `max <b>${sk.maxOrder.join(' › ')}</b>`);
  html($('#level'), `Lv ${sk.level}`);

  html($('#abilities'), keys.map((k) => {
    const max = k === 'R' ? Math.min(sk.rMax || 3, 6) : 5;
    const rank = sk.ranks[k] || 0;
    const bars = Array.from({ length: max }, (_, i) => `<i class="${i < rank ? 'on' : ''}"></i>`).join('');
    return `<div class="ab ${k === 'R' ? 'r' : ''} ${sk.next === k ? 'next' : ''}" title="${k}: ${sk.names[k] || ''}"><span class="k">${k}</span><span class="bars">${bars}</span></div>`;
  }).join(''));

  // The next few level-ups, starting with the point you can spend now.
  const spent = keys.reduce((n, k) => n + (sk.ranks[k] || 0), 0);
  const from = Math.min(spent, sk.sequence.length);
  const upcoming = [];
  for (let i = from; i < sk.sequence.length && upcoming.length < 5; i++) upcoming.push({ level: i + 1, key: sk.sequence[i] });
  if (sk.next && upcoming.length) upcoming[0] = { level: from + 1, key: sk.next };
  html($('#seq'), `<span class="lbl">Next</span>` + (upcoming.length
    ? upcoming.map((u, i) => `<span class="s ${i === 0 && sk.next ? 'now' : ''} ${u.key === 'R' ? 'r' : ''}"><small>${u.level}</small><b>${u.key}</b></span>`).join('')
    : '<span class="s"><b>All abilities maxed</b></span>'));
}

api.onAdvice(render);
api.ingame().then(render);
