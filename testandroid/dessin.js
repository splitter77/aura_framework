/*!
 * dessin.js — shared drawing between the iPhone (AuraKit.link, host) and the Android phone (AuraAndroidLink, guest).
 *
 *   const drawing = new SharedDrawing({ canvas, host: true, swatches, sizeButton, undoButton, clearButton });
 *   drawing.attach(link);        // AuraKit.link() or new AuraAndroidLink(): same messages on both
 *   drawing.resize();            // after the canvas was hidden (display: none) and is shown again
 *
 * Messages: 'draw' [{ s: stroke id, c: colour, w: width, p: [x, y, …] }] (new points), 'remove' id, 'clear',
 * 'drawing' (the whole drawing, sent by the iPhone when the Android phone connects).
 */
(function (global) {
  'use strict';

  const W = 900, H = 1200;   // logical board (3:4), whatever the screen: both phones see the same picture

  class SharedDrawing {
    constructor({ canvas, host, swatches, sizeButton, undoButton, clearButton, colors }) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.host = !!host;
      this.me = (host ? 'i' : 'a') + Math.random().toString(36).slice(2, 7);
      this.strokes = new Map();     // id → { c, w, p: [x, y, …] }
      this.outbox = new Map();      // id → { s, c, w, p: points not sent yet }
      this.mine = [];
      this.sending = false;
      this.synced = this.host;      // the Android phone sends once it has the iPhone's drawing
      this.scale = 1;
      this.counter = 0;
      this.current = null;
      this.colors = colors || (host ? ['#0a84ff', '#111111', '#ff3b30', '#34c759', '#ff9f0a', '#af52de'] : ['#ff9f0a', '#111111', '#ff3b30', '#34c759', '#0a84ff', '#af52de']);
      this.color = this.colors[0];
      this.width = 6;

      if (swatches) this.colors.forEach((c) => {
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'swatch'; b.style.background = c; b.setAttribute('aria-pressed', String(c === this.color));
        b.onclick = () => { this.color = c; swatches.querySelectorAll('.swatch').forEach((x) => x.setAttribute('aria-pressed', String(x === b))); };
        swatches.appendChild(b);
      });
      if (sizeButton) sizeButton.onclick = () => { this.width = this.width === 6 ? 16 : 6; sizeButton.textContent = this.width === 6 ? 'Trait fin' : 'Trait épais'; };
      if (undoButton) undoButton.onclick = () => this.undo();
      if (clearButton) clearButton.onclick = () => this.clear();

      canvas.addEventListener('pointerdown', (e) => this._down(e));
      canvas.addEventListener('pointermove', (e) => this._move(e));
      canvas.addEventListener('pointerup', () => { this.current = null; });
      canvas.addEventListener('pointercancel', () => { this.current = null; });
      global.addEventListener('resize', () => this.resize());
      this.resize();
    }

    /** Binds to a link (call again with a new link: the old one is forgotten). */
    attach(link) {
      this.link = link;
      const mine = (fn) => (...args) => { if (this.link === link) fn(...args); };
      link.onMessage('draw', mine((batch) => { for (const b of batch || []) this._add(b.s, b.c, b.w, b.p); }));
      link.onMessage('remove', mine((id) => { this.strokes.delete(id); this.redraw(); }));
      link.onMessage('clear', mine(() => this._wipe()));
      link.onMessage('drawing', mine((list) => this._receiveAll(list)));
      link.on('connect', mine(() => {
        // The iPhone sends the whole drawing (it already holds the points not sent yet).
        if (this.host) { this.outbox.clear(); link.send('drawing', this._all()); }
      }));
      link.on('disconnect', mine(() => { this.synced = this.host; }));
      if (this.host && link.connected) link.send('drawing', this._all());
    }

    // MARK: Canvas

    resize() {
      const dpr = global.devicePixelRatio || 1, r = this.canvas.getBoundingClientRect();
      if (!r.width) return;           // hidden: done again when shown
      this.canvas.width = Math.round(r.width * dpr); this.canvas.height = Math.round(r.height * dpr);
      this.scale = this.canvas.width / W;
      this.redraw();
    }

    redraw() {
      this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
      this.strokes.forEach((s) => this._segment(s, 0));
    }

    _segment(s, from) {
      const ctx = this.ctx, p = s.p, k = this.scale;
      ctx.strokeStyle = ctx.fillStyle = s.c;
      ctx.lineWidth = s.w * k; ctx.lineCap = ctx.lineJoin = 'round';
      if (p.length === 2) { ctx.beginPath(); ctx.arc(p[0] * k, p[1] * k, s.w * k / 2, 0, Math.PI * 2); ctx.fill(); return; }
      ctx.beginPath();
      const start = Math.max(0, from - 1);
      ctx.moveTo(p[start * 2] * k, p[start * 2 + 1] * k);
      for (let i = start + 1; i < p.length / 2; i++) ctx.lineTo(p[i * 2] * k, p[i * 2 + 1] * k);
      ctx.stroke();
    }

    /** Adds points to a stroke (created if new) and draws only the new part. */
    _add(id, c, w, pts) {
      let s = this.strokes.get(id);
      if (!s) { s = { c, w, p: [] }; this.strokes.set(id, s); }
      const from = s.p.length / 2;
      for (const v of pts) s.p.push(v);
      if (s.p.length) this._segment(s, from);
    }

    // MARK: Finger

    _at(e) {
      const r = this.canvas.getBoundingClientRect();
      return [Math.round((e.clientX - r.left) / r.width * W), Math.round((e.clientY - r.top) / r.height * H)];
    }

    _down(e) {
      try { this.canvas.setPointerCapture(e.pointerId); } catch (_) {}
      this.current = this.me + '-' + (++this.counter);
      this.mine.push(this.current);
      const [x, y] = this._at(e);
      this._add(this.current, this.color, this.width, [x, y]);
      this._queue(this.current, this.color, this.width, [x, y]);
    }

    _move(e) {
      if (!this.current) return;
      const s = this.strokes.get(this.current);
      const events = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
      const pts = [];
      for (const ev of events.length ? events : [e]) {
        const [x, y] = this._at(ev);
        const lx = pts.length ? pts[pts.length - 2] : s.p[s.p.length - 2], ly = pts.length ? pts[pts.length - 1] : s.p[s.p.length - 1];
        if (Math.abs(x - lx) + Math.abs(y - ly) >= 3) pts.push(x, y);     // fewer points: less to send
      }
      if (!pts.length) return;
      this._add(this.current, this.color, this.width, pts);
      this._queue(this.current, this.color, this.width, pts);
    }

    // MARK: Sending, as fast as the link allows
    // Points pile up while a message is on its way, then leave together: the Android phone writes 20 bytes at a time,
    // so it sends fewer, bigger messages instead of falling behind.

    _queue(id, c, w, pts) {
      const o = this.outbox.get(id) || { s: id, c, w, p: [] };
      for (const v of pts) o.p.push(v);
      this.outbox.set(id, o);
      this._flush();
    }

    async _flush() {
      const link = this.link;
      if (this.sending || !this.synced || !link || !link.connected || !this.outbox.size) return;
      this.sending = true;
      const batch = [...this.outbox.values()];
      this.outbox.clear();
      const ok = await link.send('draw', batch);
      if (!ok) batch.forEach((b) => { const o = this.outbox.get(b.s); this.outbox.set(b.s, o ? Object.assign({}, b, { p: b.p.concat(o.p) }) : b); });
      this.sending = false;
      if (this.outbox.size && link.connected) this._flush();
    }

    // MARK: Undo, clear, joining late

    /** Removes my last stroke, on both phones. */
    undo() {
      const id = this.mine.pop();
      if (!id) return;
      this.strokes.delete(id); this.outbox.delete(id); this.redraw();
      if (this.link) this.link.send('remove', id);
    }

    /** Clears both phones. */
    clear() {
      this._wipe();
      if (this.link) this.link.send('clear');
    }

    _wipe() { this.strokes.clear(); this.outbox.clear(); this.mine = []; this.redraw(); }

    _all() { return [...this.strokes].map(([s, v]) => ({ s, c: v.c, w: v.w, p: v.p })); }

    /** The Android phone keeps the iPhone's drawing and sends back only the strokes the iPhone does not have. */
    _receiveAll(list) {
      const theirs = new Set((list || []).map((b) => b.s));
      const missing = this._all().filter((b) => !theirs.has(b.s));
      this.strokes.clear();
      for (const b of list || []) this.strokes.set(b.s, { c: b.c, w: b.w, p: b.p.slice() });
      this.outbox.clear();
      for (const b of missing) { this.strokes.set(b.s, { c: b.c, w: b.w, p: b.p }); this.outbox.set(b.s, { s: b.s, c: b.c, w: b.w, p: b.p.slice() }); }
      this.redraw();
      this.synced = true;
      this._flush();
    }
  }

  SharedDrawing.WIDTH = W;
  SharedDrawing.HEIGHT = H;
  global.SharedDrawing = SharedDrawing;
})(window);
