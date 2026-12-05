// The TFT overlay: the comp you pinned in the TFT tab, kept on screen during a TFT game. It shows
// that comp's units, items and level plan as chosen beforehand; it does not read the game.
const api = window.dw;
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let data = null;
let state = { mode: 'compact', moveMode: false };

function draw() {
  const panel = $('#panel');
  const d = data && data.decks.find((x) => x.id === data.pin);
  panel.classList.toggle('hidden', !d);
  panel.classList.toggle('move', !!state.moveMode);
  if (!d) return;
  const champ = (id) => data.champions[id] || { name: String(id).replace(/^DA_|\d+$/g, ''), cost: 0, icon: '' };
  const item = (id) => data.items[id] || { name: String(id).replace(/^DA_/, ''), icon: '', recipe: [] };
  const face = (id, cls = '') => `<span class="tf-unit c${champ(id).cost} ${cls}" title="${esc(champ(id).name)}">${champ(id).icon ? `<img src="${esc(champ(id).icon)}" alt="" />` : ''}<i>${esc(champ(id).name.slice(0, 2))}</i></span>`;
  const pic = (id) => `<span class="tf-item" title="${esc(item(id).name)}">${item(id).icon ? `<img src="${esc(item(id).icon)}" alt="" />` : ''}<i>${esc(item(id).name.split(' ').map((w) => w[0]).join('').slice(0, 2))}</i></span>`;
  $('#title').textContent = d.name;
  $('#tier').textContent = d.rollLevel ? `Roll at ${d.rollLevel}` : '';
  const carries = d.units.filter((u) => u.items.length).sort((a, b) => (a.priority || 9) - (b.priority || 9));
  const byCost = d.units.slice().sort((a, b) => champ(a.id).cost - champ(b.id).cost);
  const stage = (b, label) => (b ? `<div class="tf-line"><span class="tf-tag">${label}</span><span class="tf-units">${b.units.map((u) => face(u.id, 'sm')).join('')}</span></div>` : '');
  $('#body').innerHTML = `
    <div class="tf-units">${byCost.map((u) => face(u.id, u.core ? 'core' : '')).join('')}</div>
    ${carries.map((u) => `<div class="tf-carry">${face(u.id, 'sm')}<b>${esc(champ(u.id).name)}</b><span class="tf-its">${u.items.map((it) => `${pic(it)}${item(it).recipe.length === 2 ? `<span class="tf-recipe">${item(it).recipe.map((c) => pic(c)).join('')}</span>` : ''}`).join('')}</span></div>`).join('')}
    ${stage(d.early, `Lv ${d.early ? d.early.level : ''}`)}
    ${stage(d.middle, `Lv ${d.middle ? d.middle.level : ''}`)}
    <div class="tf-traits">${d.traits.slice(0, 5).map((t) => `<span><b>${t.units}</b> ${esc((data.traits[t.id] || { name: String(t.id).replace(/^DA_|\d+$/g, '') }).name)}</span>`).join('')}</div>`;
}
document.addEventListener('error', (e) => { if (e.target.tagName === 'IMG') e.target.remove(); }, true);

async function load() {
  data = await api.tftBundle().catch(() => null);
  draw();
}
api.onTftPin(() => load());
api.onTftGame(() => load());
api.onOverlayState((s) => { state = s || state; draw(); });
api.overlayState().then((s) => { state = s || state; draw(); });
load();
