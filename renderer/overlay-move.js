// Move mode for overlay widgets (Ctrl+Shift+M, or "Move overlays" in Settings): drag the widget
// anywhere; the position is saved when you let go.
(function () {
  const api = window.dw;
  let last = null;
  let pending = [0, 0];
  let frame = 0;

  const flush = () => {
    frame = 0;
    if (pending[0] || pending[1]) api.overlayDrag(pending[0], pending[1]);
    pending = [0, 0];
  };

  document.addEventListener('pointerdown', (e) => {
    if (!document.body.classList.contains('move') || e.button !== 0) return;
    last = { x: e.screenX, y: e.screenY };
    e.target.setPointerCapture(e.pointerId);
    e.preventDefault();
  });
  document.addEventListener('pointermove', (e) => {
    if (!last) return;
    pending[0] += e.screenX - last.x;
    pending[1] += e.screenY - last.y;
    last = { x: e.screenX, y: e.screenY };
    if (!frame) frame = requestAnimationFrame(flush);
  });
  const end = () => {
    if (!last) return;
    last = null;
    flush();
    api.overlayDragEnd();
  };
  document.addEventListener('pointerup', end);
  document.addEventListener('pointercancel', end);

  api.onOverlayState((s) => document.body.classList.toggle('move', !!s.moveMode));
  api.overlayState().then((s) => document.body.classList.toggle('move', !!s.moveMode));
})();
