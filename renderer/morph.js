// Updates an element to new HTML by changing only what's different: a gold number ticks over, an
// icon's image swaps, but nothing is rebuilt, so icons don't flash and entrance animations don't
// replay while the game updates several times a second.
function morph(el, html) {
  if (!el || el._html === html) return;
  el._html = html;
  const next = document.createElement('template');
  next.innerHTML = html;
  morphChildren(el, next.content);
}

function morphChildren(parent, next) {
  const now = [...parent.childNodes];
  const want = [...next.childNodes];
  want.forEach((n, i) => {
    const o = now[i];
    if (!o) return parent.appendChild(n);
    if (o.nodeType !== n.nodeType || o.nodeName !== n.nodeName) return parent.replaceChild(n, o);
    if (o.nodeType !== 1) {
      if (o.nodeValue !== n.nodeValue) o.nodeValue = n.nodeValue;
      return;
    }
    for (const a of [...o.attributes]) if (!n.hasAttribute(a.name)) o.removeAttribute(a.name);
    for (const a of [...n.attributes]) if (o.getAttribute(a.name) !== a.value) o.setAttribute(a.name, a.value);
    morphChildren(o, n);
  });
  for (let i = now.length - 1; i >= want.length; i--) parent.removeChild(now[i]);
}
