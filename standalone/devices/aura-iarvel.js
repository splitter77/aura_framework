/*!
 * aura-iarvel.js — Iarvel Pad (Bluetooth writing pad) for Aura pages.
 *
 * Uses the app's Bluetooth LE bridge (window.Aura.bluetooth). Main frame only.
 *
 *   const pad = await AuraIarvel.connect();
 *   pad.on('point', ({ x, y, u, v }) => …);     // x, y in pad units; u, v from 0 to 1 across the pad
 *   pad.on('stroke', (stroke) => …);            // [{ x, y, u, v }] once the pen lifts
 *   pad.draw(canvas);                           // fits the ink in a canvas
 *   await pad.time(21, 45);                     // shows a time (hour, minute) on the pad
 *
 * Protocol (ported from acaat_swift IarvelPadSettingsView.swift, IarvelPadManager):
 *   - service 58570001-B5A3-F393-E0A9-E50E24DCCA9E, advertised: scan filtered on it;
 *     58570002 write (without response), 58570003 notify;
 *   - a notification starts with 58 57; byte 10 = number of points; then 5 bytes per point:
 *     state (0 = pen up), x (2, big-endian), y (2, big-endian); a count of 0 also ends the stroke;
 *   - the pad spans about 27293 × 43430 units;
 *   - time command: 58 57 05 24 <counter> <hour> <minute> 00 + the first 4 bytes of the SHA-1 of
 *     58 57 05 24 <counter> <hour> <minute> 68 78; the counter goes from 1 to 126 and loops.
 *   The app computed x and y as high × 255 + low; this driver uses high × 256 + low (two plain bytes).
 */
(function (global) {
  'use strict';

  const SERVICE = '58570001-B5A3-F393-E0A9-E50E24DCCA9E';
  const WRITE = '58570002-B5A3-F393-E0A9-E50E24DCCA9E';
  const NOTIFY = '58570003-B5A3-F393-E0A9-E50E24DCCA9E';
  const WIDTH = 27293;
  const HEIGHT = 43430;
  const HEADER = [0x58, 0x57];

  const MESSAGES = {
    fr: {
      noAura: "window.Aura indisponible : ouvrez cette page dans Aura, en HTTPS, sur un domaine présent dans vos favoris.",
      notTrusted: "Aura refuse le Bluetooth à cette page : ajoutez son domaine à vos favoris Aura, puis rechargez-la.",
      bluetooth: (s) => `Bluetooth indisponible (${s}).`,
      unauthorized: "Accès Bluetooth refusé : autorisez-le dans Réglages › Aura › Bluetooth.",
      poweredOff: 'Le Bluetooth est éteint : allumez-le et réessayez.',
      noAnswer: "Bluetooth sans réponse : acceptez la demande d'accès au Bluetooth, puis réessayez.",
      notFound: 'Aucun Iarvel Pad trouvé. Allumez-le et réessayez.',
      notPad: "Cet appareil n'a pas le service Iarvel : ce n'est pas un Iarvel Pad.",
      notConnected: 'Iarvel Pad non connecté.',
      badTime: 'Heure invalide : heure de 0 à 23, minute de 0 à 59.',
      noCrypto: "SHA-1 indisponible : la page doit être servie en HTTPS.",
    },
    en: {
      noAura: 'window.Aura is unavailable: open this page in Aura, over HTTPS, on a domain in your bookmarks.',
      notTrusted: 'Aura refuses Bluetooth to this page: add its domain to your Aura bookmarks, then reload it.',
      bluetooth: (s) => `Bluetooth is unavailable (${s}).`,
      unauthorized: 'Bluetooth access was denied: allow it in Settings › Aura › Bluetooth.',
      poweredOff: 'Bluetooth is turned off: turn it on and try again.',
      noAnswer: 'Bluetooth does not answer: accept the Bluetooth access request, then try again.',
      notFound: 'No Iarvel Pad found. Turn it on and try again.',
      notPad: 'This device has no Iarvel service: it is not an Iarvel Pad.',
      notConnected: 'The Iarvel Pad is not connected.',
      badTime: 'Invalid time: hour from 0 to 23, minute from 0 to 59.',
      noCrypto: 'SHA-1 is unavailable: the page must be served over HTTPS.',
    },
  };
  const defaultLang = () =>
    ((global.navigator && navigator.language) || 'fr').toLowerCase().startsWith('fr') ? 'fr' : 'en';

  const sameUUID = (a, b) => String(a || '').toUpperCase() === String(b || '').toUpperCase();
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // ------------------------------------------------------------------ Decoding (pure, no Bluetooth)

  /** One notification → [{ down, x, y }] (empty for a count of 0), or null if it is not a drawing frame. */
  function decodeFrame(b) {
    if (b.length < 11 || b[0] !== HEADER[0] || b[1] !== HEADER[1]) return null;
    const count = b[10];
    const out = [];
    for (let i = 0, at = 11; i < count && at + 5 <= b.length; i++, at += 5) {
      out.push({ down: b[at] > 0, x: (b[at + 1] << 8) | b[at + 2], y: (b[at + 3] << 8) | b[at + 4] });
    }
    return out;
  }

  /** Bytes of the time command (async: SHA-1 through crypto.subtle). */
  async function timeCommand(counter, hour, minute) {
    const head = [0x58, 0x57, 0x05, 0x24, counter & 0xFF, hour & 0xFF, minute & 0xFF];
    const digest = new Uint8Array(await global.crypto.subtle.digest('SHA-1', Uint8Array.from(head.concat([0x68, 0x78]))));
    return Uint8Array.from(head.concat([0x00], Array.from(digest.slice(0, 4))));
  }

  // ------------------------------------------------------------------ Ink helpers
  function bounds(strokes) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const s of strokes) for (const p of s) {
      if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y;
    }
    return isFinite(minX) ? { x: minX, y: minY, width: maxX - minX, height: maxY - minY } : null;
  }

  /** Draws strokes centred and scaled to fit (w × h) on a 2D context. */
  function paint(ctx, strokes, w, h, o) {
    const box = bounds(strokes);
    if (!box) return;
    const pad = o.padding || 0;
    const scale = Math.min((w - 2 * pad) / Math.max(box.width, 1), (h - 2 * pad) / Math.max(box.height, 1), o.maxScale || Infinity) * (o.fill || 0.9);
    const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
    ctx.save();
    ctx.strokeStyle = o.color; ctx.fillStyle = o.color;
    ctx.lineWidth = o.lineWidth; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    for (const s of strokes) {
      if (!s.length) continue;
      const X = (p) => w / 2 + (p.x - cx) * scale, Y = (p) => h / 2 + (p.y - cy) * scale;
      if (s.length === 1) { ctx.beginPath(); ctx.arc(X(s[0]), Y(s[0]), o.lineWidth / 2, 0, Math.PI * 2); ctx.fill(); continue; }
      ctx.beginPath();
      ctx.moveTo(X(s[0]), Y(s[0]));
      for (let i = 1; i < s.length; i++) ctx.lineTo(X(s[i]), Y(s[i]));
      ctx.stroke();
    }
    ctx.restore();
  }

  // ------------------------------------------------------------------ Driver
  class AuraIarvel {
    static isAvailable() { return !!(global.Aura && global.Aura.bluetooth); }

    /**
     * Finds the first Iarvel Pad nearby and connects to it.
     * @param {{ timeout?: number, name?: string, autoReconnect?: boolean, lang?: 'fr'|'en' }} options
     */
    static async connect(options = {}) {
      const pad = new AuraIarvel(options);
      await pad.connect();
      return pad;
    }

    constructor(options = {}) {
      this.options = Object.assign({ timeout: 20, autoReconnect: true }, options);
      this._t = MESSAGES[this.options.lang] || MESSAGES[defaultLang()];
      this.id = null;
      this.name = '';
      this.connected = false;
      this.strokes = [];           // [[{ x, y, u, v }]]
      this.down = false;
      this._counter = 0;
      this._listeners = {};
      this._queue = Promise.resolve();
      this._manual = false;
      this._unsubscribers = [];
    }

    // MARK: Connection

    async connect() {
      if (!AuraIarvel.isAvailable()) throw new Error(this._t.noAura);
      const bt = global.Aura.bluetooth;
      this._manual = false;
      await this._ready();

      if (!this.id) {
        this._emit('status', { state: 'scanning' });
        const device = await this._find();
        this.id = device.id;
        this.name = device.name || 'Iarvel Pad';
      }
      this._emit('status', { state: 'connecting', name: this.name });
      let info;
      try { info = await bt.connect(this.id, { timeout: this.options.timeout }); } catch (e) { throw this._bridgeError(e); }
      const services = (info && info.services) || [];
      if (services.length && !services.some((s) => sameUUID(s.uuid, SERVICE))) {
        try { await bt.disconnect(this.id); } catch (_) {}
        this.id = null;
        throw new Error(this._t.notPad);
      }
      this._listen();
      this.down = false;
      await bt.startNotifications(this.id, SERVICE, NOTIFY);
      this.connected = true;
      this._emit('status', { state: 'connected', name: this.name, id: this.id });
      this._emit('connect', { name: this.name, id: this.id });
      return this;
    }

    async disconnect() {
      this._manual = true;
      if (this.id && this.connected) {
        try { await global.Aura.bluetooth.disconnect(this.id); } catch (_) {}
      }
      this._dropped();
    }

    /** Waits for Bluetooth to be usable (the first call makes iOS ask for the Bluetooth permission). */
    async _ready() {
      const bt = global.Aura.bluetooth;
      let state;
      try { state = await bt.state(); } catch (e) { throw this._bridgeError(e); }
      if (state === 'unknown' || state === 'resetting') {
        this._emit('status', { state: 'permission' });
        state = await new Promise((resolve) => {
          const off = global.Aura.on('bluetooth.state', (d) => {
            if (d && d.state !== 'unknown' && d.state !== 'resetting') { clearInterval(poll); off(); resolve(d.state); }
          });
          const t0 = Date.now();
          const poll = setInterval(async () => {
            let s = 'unknown';
            try { s = await bt.state(); } catch (_) {}
            if ((s !== 'unknown' && s !== 'resetting') || Date.now() - t0 > AuraIarvel.PERMISSION_TIMEOUT * 1000) {
              clearInterval(poll); off(); resolve(s);
            }
          }, 500);
        });
      }
      if (state === 'poweredOn') return;
      if (state === 'unauthorized') throw new Error(this._t.unauthorized);
      if (state === 'poweredOff') throw new Error(this._t.poweredOff);
      if (state === 'unknown' || state === 'resetting') throw new Error(this._t.noAnswer);
      throw new Error(this._t.bluetooth(state));
    }

    _bridgeError(e) {
      const msg = String((e && e.message) || e);
      if (/not allowed to use native features|only the page opened by the App Clip/i.test(msg)) return new Error(this._t.notTrusted);
      if (/permission was denied/i.test(msg)) return new Error(this._t.unauthorized);
      if (/turned off/i.test(msg)) return new Error(this._t.poweredOff);
      return e instanceof Error ? e : new Error(msg);
    }

    /** Scan filtered on the Iarvel service; the first device seen (or the one named options.name). */
    _find() {
      const bt = global.Aura.bluetooth;
      const matches = (d) => !this.options.name || String(d.name || '').toUpperCase() === String(this.options.name).toUpperCase();
      return new Promise((resolve, reject) => {
        let done = false;
        const finish = (fn, value) => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          off();
          Promise.resolve(bt.stopScan()).catch(() => {}).then(() => fn(value));
        };
        const off = global.Aura.on('bluetooth.discovered', (d) => {
          this._emit('discovered', d);
          if (matches(d)) finish(resolve, d);
        });
        const timer = setTimeout(() => finish(reject, new Error(this._t.notFound)), this.options.timeout * 1000);
        Promise.resolve(bt.scan({ services: [SERVICE] })).catch((e) => finish(reject, this._bridgeError(e)));
      });
    }

    _listen() {
      this._unsubscribers.forEach((off) => off());
      this._unsubscribers = [
        global.Aura.on('bluetooth.notification', (d) => {
          if (d.id !== this.id || !sameUUID(d.characteristic, NOTIFY)) return;
          this._receive(d.value);
        }),
        global.Aura.on('bluetooth.disconnected', (d) => {
          if (d.id !== this.id) return;
          this._dropped();
          if (this.options.autoReconnect && !this._manual) this._reconnect();
        }),
      ];
    }

    _dropped() {
      const was = this.connected;
      this.connected = false;
      if (this._lift()) this._emit('change', this.strokes);
      if (was) {
        this._emit('status', { state: 'disconnected' });
        this._emit('disconnect', { manual: this._manual });
      }
    }

    async _reconnect() {
      let attempt = 0;
      while (!this._manual && !this.connected) {
        attempt++;
        this._emit('status', { state: 'reconnecting', attempt });
        await sleep(Math.min(1500 * attempt, 6000));
        if (this._manual || this.connected) return;
        try { await this.connect(); return; } catch (_) {}
      }
    }

    // MARK: Reception

    _receive(dataView) {
      const bytes = new Uint8Array(dataView.buffer, dataView.byteOffset, dataView.byteLength);
      const points = decodeFrame(bytes);
      if (!points) return;
      let changed = false;
      if (!points.length && this._lift()) changed = true;
      for (const r of points) {
        if (!r.down) { if (this._lift()) changed = true; continue; }
        const p = { x: r.x, y: r.y, u: r.x / WIDTH, v: r.y / HEIGHT };
        if (!this.down) {
          this.down = true;
          this.strokes.push([]);
          this._emit('down', p);
        }
        this.strokes[this.strokes.length - 1].push(p);
        this._emit('point', p);
        changed = true;
      }
      if (changed) this._emit('change', this.strokes);
    }

    /** Closes the open stroke. → true if there was one. */
    _lift() {
      if (!this.down) return false;
      this.down = false;
      const stroke = this.strokes[this.strokes.length - 1] || [];
      this._emit('up', { stroke });
      this._emit('stroke', stroke);
      return true;
    }

    // MARK: Commands

    /** Writes raw bytes to 58570002 (without response). Writes are queued: one at a time. */
    write(bytes) {
      if (!this.connected) return Promise.reject(new Error(this._t.notConnected));
      const data = bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes);
      const job = this._queue.then(() => global.Aura.bluetooth.write(this.id, SERVICE, WRITE, data, { withoutResponse: true }));
      this._queue = job.catch(() => {});
      return job;
    }

    /** Shows a time on the pad: hour 0-23, minute 0-59. */
    async time(hour, minute) {
      hour = Math.floor(Number(hour)); minute = Math.floor(Number(minute));
      if (!(hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59)) throw new Error(this._t.badTime);
      if (!this.connected) throw new Error(this._t.notConnected);
      if (!(global.crypto && global.crypto.subtle)) throw new Error(this._t.noCrypto);
      this._counter = this._counter >= 126 ? 0 : this._counter + 1;
      await this.write(await timeCommand(this._counter, hour, minute));
    }

    // MARK: Ink

    /** Forgets the strokes. */
    clear() {
      this.strokes = [];
      this.down = false;
      this._emit('change', this.strokes);
    }

    /** Removes the last stroke. */
    undo() {
      if (this.down) return;
      this.strokes.pop();
      this._emit('change', this.strokes);
    }

    /** Bounding box of the ink in pad units, or null. */
    bounds() { return bounds(this.strokes); }

    /**
     * Draws the ink fitted to a canvas (clears it first, uses its CSS size × devicePixelRatio).
     * @param {HTMLCanvasElement} canvas
     * @param {{ color?: string, lineWidth?: number, background?: string, maxScale?: number }} options
     */
    draw(canvas, options = {}) {
      const o = Object.assign({ color: '#0a84ff', lineWidth: 2.5, background: null, maxScale: 0.1, fill: 0.9 }, options);
      const dpr = global.devicePixelRatio || 1;
      const w = canvas.clientWidth || canvas.width, h = canvas.clientHeight || canvas.height;
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
      }
      const ctx = canvas.getContext('2d');
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      if (o.background) { ctx.fillStyle = o.background; ctx.fillRect(0, 0, w, h); }
      paint(ctx, this.strokes, w, h, o);
    }

    /** The ink as an image (black on white, fitted). */
    toDataURL(options = {}) {
      const o = Object.assign({ width: 500, height: 800, lineWidth: 15, type: 'image/png', quality: 0.9 }, options);
      const canvas = document.createElement('canvas');
      canvas.width = o.width; canvas.height = o.height;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, o.width, o.height);
      paint(ctx, this.strokes, o.width, o.height, { color: '#000', lineWidth: o.lineWidth, padding: 10, fill: 0.9 });
      return canvas.toDataURL(o.type, o.quality);
    }

    /** The ink as SVG in pad units, cropped to the ink with a margin. */
    toSVG({ color = '#000', strokeWidth = 60, margin = 300 } = {}) {
      const box = this.bounds() || { x: 0, y: 0, width: 0, height: 0 };
      const w = box.width + 2 * margin, h = box.height + 2 * margin;
      const paths = this.strokes.filter((s) => s.length).map((s) =>
        '<path d="' + s.map((p, i) => (i ? 'L' : 'M') + (p.x - box.x + margin) + ' ' + (p.y - box.y + margin)).join(' ') + '"/>').join('');
      return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}">` +
        `<g fill="none" stroke="${color}" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round">${paths}</g></svg>`;
    }

    // MARK: Events

    /**
     * 'point' ({ x, y, u, v }), 'down' (same, first point of a stroke), 'up' ({ stroke }), 'stroke' (the finished stroke),
     * 'change' (strokes), 'discovered' (each device seen while scanning), 'status' ({ state: 'permission' | 'scanning' |
     * 'connecting' | 'connected' | 'reconnecting' | 'disconnected' }), 'connect', 'disconnect'. Returns off().
     */
    on(name, callback) {
      (this._listeners[name] = this._listeners[name] || new Set()).add(callback);
      return () => this.off(name, callback);
    }

    off(name, callback) {
      if (this._listeners[name]) this._listeners[name].delete(callback);
    }

    _emit(name, detail) {
      (this._listeners[name] || []).forEach((cb) => {
        try { cb(detail); } catch (e) { console.error(e); }
      });
    }
  }

  AuraIarvel.SERVICE = SERVICE;
  AuraIarvel.WRITE_CHARACTERISTIC = WRITE;
  AuraIarvel.NOTIFY_CHARACTERISTIC = NOTIFY;
  AuraIarvel.WIDTH = WIDTH;
  AuraIarvel.HEIGHT = HEIGHT;
  /** Seconds left to the user to answer the iOS Bluetooth permission request. */
  AuraIarvel.PERMISSION_TIMEOUT = 60;
  AuraIarvel.decodeFrame = decodeFrame;
  AuraIarvel.timeCommand = timeCommand;
  global.AuraIarvel = AuraIarvel;
})(window);
