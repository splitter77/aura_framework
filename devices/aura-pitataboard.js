/*!
 * aura-pitataboard.js — PITATA board (Memo Smart Board, Bluetooth writing slate) for Aura pages.
 *
 * Uses the app's Bluetooth LE bridge (window.Aura.bluetooth). Main frame only.
 *
 *   const board = await AuraPitataBoard.connect();
 *   board.on('point', ({ x, y, pressure }) => …);   // board units
 *   board.on('stroke', (stroke) => …);               // [{ x, y, pressure }] once the stylus lifts
 *   board.draw(canvas);                              // fits the ink in a canvas
 *   const svg = board.toSVG();
 *
 * Protocol (ported from acaat_swift PitataBoardSDK.swift and the maker's BLE document):
 *   - private service FEE1: FEE2 commands (write), FEE3 answers (notify), FEE4 real-time points (notify);
 *   - name contains PITATA, BOARD, MSBOD or 6BBB (but not REMOTE: that is the PITATA Remote); unfiltered scan, matched on the name;
 *   - after connecting, the ASCII command "BLERTMODE" on FEE2 starts the real-time mode (answer "SETOK");
 *   - FEE4 carries 10-byte records, little-endian: [1] status (bit 0 = stylus down), [2-3] x, [4-5] y, [6-7] pressure;
 *     an all-zero record is padding;
 *   - by default the points are turned a quarter turn left (x = y, y = −x), as in the app: option rotate: false keeps them raw;
 *   - battery level: standard service 180F, characteristic 2A19 (0 to 100).
 */
(function (global) {
  'use strict';

  const SERVICE = 'FEE1';
  const TX = 'FEE2';        // write: commands
  const RX = 'FEE3';        // notify: answers
  const RT = 'FEE4';        // notify: real-time points
  const BATTERY_SERVICE = '180F';
  const BATTERY_LEVEL = '2A19';
  const NAME_HINTS = ['PITATA', 'BOARD', 'MSBOD', '6BBB'];
  const NOT_BOARD = ['REMOTE'];   // "PITATA Remote" also contains PITATA
  const RECORD = 10;

  const MESSAGES = {
    fr: {
      noAura: "window.Aura indisponible : ouvrez cette page dans Aura, en HTTPS, sur un domaine présent dans vos favoris.",
      notTrusted: "Aura refuse le Bluetooth à cette page : ajoutez son domaine à vos favoris Aura, puis rechargez-la.",
      bluetooth: (s) => `Bluetooth indisponible (${s}).`,
      unauthorized: "Accès Bluetooth refusé : autorisez-le dans Réglages › Aura › Bluetooth.",
      poweredOff: 'Le Bluetooth est éteint : allumez-le et réessayez.',
      noAnswer: "Bluetooth sans réponse : acceptez la demande d'accès au Bluetooth, puis réessayez.",
      notFound: 'Aucune ardoise PITATA trouvée. Allumez-la et réessayez.',
      notBoard: "Cet appareil n'a pas le service FEE1 : ce n'est pas une ardoise PITATA.",
      notConnected: 'Ardoise PITATA non connectée.',
      noBattery: "Cette ardoise n'indique pas sa batterie.",
    },
    en: {
      noAura: 'window.Aura is unavailable: open this page in Aura, over HTTPS, on a domain in your bookmarks.',
      notTrusted: 'Aura refuses Bluetooth to this page: add its domain to your Aura bookmarks, then reload it.',
      bluetooth: (s) => `Bluetooth is unavailable (${s}).`,
      unauthorized: 'Bluetooth access was denied: allow it in Settings › Aura › Bluetooth.',
      poweredOff: 'Bluetooth is turned off: turn it on and try again.',
      noAnswer: 'Bluetooth does not answer: accept the Bluetooth access request, then try again.',
      notFound: 'No PITATA board found. Turn it on and try again.',
      notBoard: 'This device has no FEE1 service: it is not a PITATA board.',
      notConnected: 'The PITATA board is not connected.',
      noBattery: 'This board does not report its battery.',
    },
  };
  const defaultLang = () =>
    ((global.navigator && navigator.language) || 'fr').toLowerCase().startsWith('fr') ? 'fr' : 'en';

  const shortUUID = (u) => {
    const s = String(u || '').toUpperCase();
    const m = /^0000([0-9A-F]{4})-0000-1000-8000-00805F9B34FB$/.exec(s);
    return m ? m[1] : s;
  };
  const sameUUID = (a, b) => shortUUID(a) === shortUUID(b);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // ------------------------------------------------------------------ Decoding (pure, no Bluetooth)

  /** One 10-byte record → { x, y, pressure, down } in raw board units, or null for padding. */
  function decodeRecord(b, i = 0) {
    if (b.length - i < 8) return null;
    const x = b[i + 2] | (b[i + 3] << 8);
    const y = b[i + 4] | (b[i + 5] << 8);
    const pressure = b[i + 6] | (b[i + 7] << 8);
    if (!x && !y && !pressure) return null;
    return { x, y, pressure, down: (b[i + 1] & 0x01) !== 0 };
  }

  /** A notification → [records]. */
  function decodeNotification(bytes) {
    const out = [];
    for (let i = 0; i + RECORD <= bytes.length; i += RECORD) {
      const r = decodeRecord(bytes, i);
      if (r) out.push(r);
    }
    return out;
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
  class AuraPitataBoard {
    static isAvailable() { return !!(global.Aura && global.Aura.bluetooth); }

    /**
     * Finds the first PITATA board nearby and connects to it.
     * @param {{ timeout?: number, name?: string, nameHints?: string[], autoReconnect?: boolean, rotate?: boolean, lang?: 'fr'|'en' }} options
     */
    static async connect(options = {}) {
      const board = new AuraPitataBoard(options);
      await board.connect();
      return board;
    }

    constructor(options = {}) {
      this.options = Object.assign({ timeout: 20, autoReconnect: true, nameHints: NAME_HINTS, rotate: true }, options);
      this._t = MESSAGES[this.options.lang] || MESSAGES[defaultLang()];
      this.id = null;
      this.name = '';
      this.connected = false;
      this.realtime = false;       // true once the board answered SETOK to BLERTMODE
      this.strokes = [];           // [[{ x, y, pressure }]]
      this.down = false;
      this._listeners = {};
      this._decoder = new TextDecoder();
      this._encoder = new TextEncoder();
      this._queue = Promise.resolve();
      this._service = SERVICE;
      this._hasBattery = false;
      this._manual = false;
      this._unsubscribers = [];
    }

    // MARK: Connection

    async connect() {
      if (!AuraPitataBoard.isAvailable()) throw new Error(this._t.noAura);
      const bt = global.Aura.bluetooth;
      this._manual = false;
      await this._ready();

      if (!this.id) {
        this._emit('status', { state: 'scanning' });
        const device = await this._find();
        this.id = device.id;
        this.name = device.name || 'PITATA';
      }
      this._emit('status', { state: 'connecting', name: this.name });
      let info;
      try { info = await bt.connect(this.id, { timeout: this.options.timeout }); } catch (e) { throw this._bridgeError(e); }
      const services = (info && info.services) || [];
      const main = services.find((s) => sameUUID(s.uuid, SERVICE));
      if (services.length && !main) {
        try { await bt.disconnect(this.id); } catch (_) {}
        this.id = null;
        throw new Error(this._t.notBoard);
      }
      this._service = main ? main.uuid : SERVICE;
      this._hasBattery = services.some((s) => sameUUID(s.uuid, BATTERY_SERVICE));
      this._listen();
      this.down = false;
      this.realtime = false;
      await bt.startNotifications(this.id, this._service, RT);
      try { await bt.startNotifications(this.id, this._service, RX); } catch (_) {}
      this.connected = true;
      await this.send('BLERTMODE');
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
            if ((s !== 'unknown' && s !== 'resetting') || Date.now() - t0 > AuraPitataBoard.PERMISSION_TIMEOUT * 1000) {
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

    /** Unfiltered scan matched on the name (or on the FEE1 service when the bridge reports it). */
    _find() {
      const bt = global.Aura.bluetooth;
      const matches = (d) => {
        const n = String(d.name || '').toUpperCase();
        if (this.options.name) return n === String(this.options.name).toUpperCase();
        if ((d.services || []).some((s) => sameUUID(s, SERVICE))) return true;
        if (!n || NOT_BOARD.some((x) => n.includes(x))) return false;
        return this.options.nameHints.some((h) => n.includes(String(h).toUpperCase()));
      };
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
        Promise.resolve(bt.scan({ services: [] })).catch((e) => finish(reject, this._bridgeError(e)));
      });
    }

    _listen() {
      this._unsubscribers.forEach((off) => off());
      this._unsubscribers = [
        global.Aura.on('bluetooth.notification', (d) => {
          if (d.id !== this.id) return;
          if (sameUUID(d.characteristic, RT)) this._receivePoints(d.value);
          else if (sameUUID(d.characteristic, RX)) this._receiveAnswer(d.value);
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
      this.realtime = false;
      this._lift();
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

    _receiveAnswer(dataView) {
      const text = this._decoder.decode(new Uint8Array(dataView.buffer, dataView.byteOffset, dataView.byteLength)).replace(/\0+$/, '').trim();
      if (!text) return;
      if (/SETOK/i.test(text)) this.realtime = true;
      this._emit('message', { text });
    }

    _receivePoints(dataView) {
      const bytes = new Uint8Array(dataView.buffer, dataView.byteOffset, dataView.byteLength);
      let changed = false;
      for (const r of decodeNotification(bytes)) {
        const x = this.options.rotate ? r.y : r.x;
        const y = this.options.rotate ? -r.x : r.y;
        const p = { x, y, pressure: r.pressure };
        if (r.down) {
          if (!this.down) {
            this.down = true;
            this.strokes.push([]);
            this._emit('down', p);
          }
          this.strokes[this.strokes.length - 1].push(p);
          this._emit('point', p);
          changed = true;
        } else {
          if (this._lift()) changed = true;
          this._emit('hover', p);
        }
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

    /** Sends one raw ASCII command to FEE2 (no line ending). Commands are queued: one write at a time. */
    send(command) {
      if (!this.connected) return Promise.reject(new Error(this._t.notConnected));
      const data = this._encoder.encode(String(command));
      const job = this._queue.then(() => global.Aura.bluetooth.write(this.id, this._service, TX, data));
      this._queue = job.catch(() => {});
      return job;
    }

    /** Sends BLERTMODE again (real-time mode). */
    startRealtime() { return this.send('BLERTMODE'); }

    /** Battery level, 0 to 100 (standard battery service). */
    async battery() {
      if (!this.connected) throw new Error(this._t.notConnected);
      if (!this._hasBattery) throw new Error(this._t.noBattery);
      const v = await global.Aura.bluetooth.read(this.id, BATTERY_SERVICE, BATTERY_LEVEL);
      return v.getUint8(0);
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

    /** Bounding box of the ink in board units, or null. */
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

    /** The ink as SVG in board units, cropped to the ink with a margin. */
    toSVG({ color = '#000', strokeWidth = 20, margin = 100 } = {}) {
      const box = this.bounds() || { x: 0, y: 0, width: 0, height: 0 };
      const w = box.width + 2 * margin, h = box.height + 2 * margin;
      const paths = this.strokes.filter((s) => s.length).map((s) =>
        '<path d="' + s.map((p, i) => (i ? 'L' : 'M') + (p.x - box.x + margin) + ' ' + (p.y - box.y + margin)).join(' ') + '"/>').join('');
      return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}">` +
        `<g fill="none" stroke="${color}" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round">${paths}</g></svg>`;
    }

    // MARK: Events

    /**
     * 'point' ({ x, y, pressure }), 'down' (same, first point of a stroke), 'up' ({ stroke }), 'stroke' (the finished stroke),
     * 'hover' ({ x, y, pressure }: stylus near the surface, not touching), 'change' (strokes), 'message' ({ text }: answers
     * on FEE3, e.g. SETOK), 'discovered' (each device seen while scanning), 'status' ({ state: 'permission' | 'scanning' |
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

  AuraPitataBoard.SERVICE = SERVICE;
  AuraPitataBoard.TX_CHARACTERISTIC = TX;
  AuraPitataBoard.RX_CHARACTERISTIC = RX;
  AuraPitataBoard.RT_CHARACTERISTIC = RT;
  AuraPitataBoard.NAME_HINTS = NAME_HINTS;
  /** Seconds left to the user to answer the iOS Bluetooth permission request. */
  AuraPitataBoard.PERMISSION_TIMEOUT = 60;
  AuraPitataBoard.decodeRecord = decodeRecord;
  AuraPitataBoard.decodeNotification = decodeNotification;
  global.AuraPitataBoard = AuraPitataBoard;
})(window);
