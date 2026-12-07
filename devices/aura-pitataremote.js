/*!
 * aura-pitataremote.js — PITATA Remote (14-button Bluetooth remote with a light and a vibrator) for Aura pages.
 *
 * Uses the app's Bluetooth LE bridge (window.Aura.bluetooth). Main frame only.
 *
 *   const remote = await AuraPitataRemote.connect();
 *   remote.on('press', ({ key }) => …);       // key: '0' … '9', 'a', 'b', 'c', 'd'
 *   remote.on('key:5', () => …);              // one key only
 *   await remote.color('green');               // red, green, blue, yellow, violet, cyan, white, off
 *   await remote.vibrate();                    // short; remote.vibrate(true) for a long one
 *
 * Protocol (ported from acaat_swift PitataRemoteSDK.swift):
 *   - name contains "PITATA Remote"; unfiltered scan, matched on the name;
 *   - notifications on FFF1, FFF2 and FFF3: ASCII text, e.g. "short_5" for a press of key 5;
 *   - commands: ASCII text ending with \r\n, written with response to FFF2:
 *     C_red / C_green / C_blue / C_yellow / C_violet / C_cyan / C_white / C_off, V_short / V_long.
 */
(function (global) {
  'use strict';

  const NOTIFY = ['FFF1', 'FFF2', 'FFF3'];
  const WRITE = 'FFF2';
  const NAME_HINTS = ['PITATA REMOTE'];
  const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', 'a', 'b', 'c', 'd'];
  const COLORS = ['red', 'green', 'blue', 'yellow', 'violet', 'cyan', 'white', 'off'];

  const MESSAGES = {
    fr: {
      noAura: "window.Aura indisponible : ouvrez cette page dans Aura, en HTTPS, sur un domaine présent dans vos favoris.",
      notTrusted: "Aura refuse le Bluetooth à cette page : ajoutez son domaine à vos favoris Aura, puis rechargez-la.",
      bluetooth: (s) => `Bluetooth indisponible (${s}).`,
      unauthorized: "Accès Bluetooth refusé : autorisez-le dans Réglages › Aura › Bluetooth.",
      poweredOff: 'Le Bluetooth est éteint : allumez-le et réessayez.',
      noAnswer: "Bluetooth sans réponse : acceptez la demande d'accès au Bluetooth, puis réessayez.",
      notFound: 'Aucune télécommande PITATA trouvée. Allumez-la et réessayez.',
      notRemote: "Cet appareil n'a pas les caractéristiques FFF1 à FFF3 : ce n'est pas une télécommande PITATA.",
      notConnected: 'Télécommande PITATA non connectée.',
      badColor: (c) => `Couleur inconnue : ${c} (${COLORS.join(', ')}).`,
    },
    en: {
      noAura: 'window.Aura is unavailable: open this page in Aura, over HTTPS, on a domain in your bookmarks.',
      notTrusted: 'Aura refuses Bluetooth to this page: add its domain to your Aura bookmarks, then reload it.',
      bluetooth: (s) => `Bluetooth is unavailable (${s}).`,
      unauthorized: 'Bluetooth access was denied: allow it in Settings › Aura › Bluetooth.',
      poweredOff: 'Bluetooth is turned off: turn it on and try again.',
      noAnswer: 'Bluetooth does not answer: accept the Bluetooth access request, then try again.',
      notFound: 'No PITATA remote found. Turn it on and try again.',
      notRemote: 'This device has no FFF1 to FFF3 characteristics: it is not a PITATA remote.',
      notConnected: 'The PITATA remote is not connected.',
      badColor: (c) => `Unknown colour: ${c} (${COLORS.join(', ')}).`,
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

  // ------------------------------------------------------------------ Parsing (pure, no Bluetooth)
  const PRESS = /(short|long|double)_([0-9a-d])/;

  /** Text of one notification → { key, kind: 'short' | 'long' | 'double' } or null. The remote sends "short_<key>". */
  function parseKey(text) {
    const m = PRESS.exec(String(text || '').toLowerCase());
    return m ? { key: m[2], kind: m[1] } : null;
  }

  class AuraPitataRemote {
    /** True when the page runs in Aura with the bridge active (HTTPS + bookmarked domain). */
    static isAvailable() { return !!(global.Aura && global.Aura.bluetooth); }

    /**
     * Finds the first PITATA remote nearby and connects to it.
     * @param {{ timeout?: number, name?: string, nameHints?: string[], autoReconnect?: boolean, lang?: 'fr'|'en' }} options
     */
    static async connect(options = {}) {
      const remote = new AuraPitataRemote(options);
      await remote.connect();
      return remote;
    }

    constructor(options = {}) {
      this.options = Object.assign({ timeout: 20, autoReconnect: true, nameHints: NAME_HINTS }, options);
      this._t = MESSAGES[this.options.lang] || MESSAGES[defaultLang()];
      this.id = null;
      this.name = '';
      this.connected = false;
      this.lastColor = null;
      this._listeners = {};
      this._decoder = new TextDecoder();
      this._encoder = new TextEncoder();
      this._queue = Promise.resolve();
      this._notify = [];
      this._write = null;
      this._manual = false;
      this._unsubscribers = [];
    }

    // MARK: Connection

    async connect() {
      if (!AuraPitataRemote.isAvailable()) throw new Error(this._t.noAura);
      const bt = global.Aura.bluetooth;
      this._manual = false;
      await this._ready();

      if (!this.id) {
        this._emit('status', { state: 'scanning' });
        const device = await this._find();
        this.id = device.id;
        this.name = device.name || 'PITATA Remote';
      }
      this._emit('status', { state: 'connecting', name: this.name });
      let info;
      try { info = await bt.connect(this.id, { timeout: this.options.timeout }); } catch (e) { throw this._bridgeError(e); }
      if (!this._pick((info && info.services) || [])) {
        try { await bt.disconnect(this.id); } catch (_) {}
        this.id = null;
        throw new Error(this._t.notRemote);
      }
      this._listen();
      for (const n of this._notify) {
        try { await bt.startNotifications(this.id, n.service, n.characteristic); } catch (_) {}
      }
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

    /** Finds FFF1-FFF3 (notify) and FFF2 (write) in whatever service holds them. */
    _pick(services) {
      this._notify = [];
      this._write = null;
      for (const s of services) for (const c of s.characteristics || []) {
        if (NOTIFY.some((u) => sameUUID(u, c.uuid))) this._notify.push({ service: s.uuid, characteristic: c.uuid });
        if (sameUUID(c.uuid, WRITE)) this._write = { service: s.uuid, characteristic: c.uuid };
      }
      if (!services.length) {
        // The bridge did not list the services: try the usual FFF0 service.
        this._notify = NOTIFY.map((c) => ({ service: 'FFF0', characteristic: c }));
        this._write = { service: 'FFF0', characteristic: WRITE };
      }
      return this._notify.length > 0;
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
            if ((s !== 'unknown' && s !== 'resetting') || Date.now() - t0 > AuraPitataRemote.PERMISSION_TIMEOUT * 1000) {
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

    /** Unfiltered scan matched on the name. */
    _find() {
      const bt = global.Aura.bluetooth;
      const matches = (name) => {
        const n = String(name || '').toUpperCase();
        if (!n) return false;
        if (this.options.name) return n === String(this.options.name).toUpperCase();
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
          if (matches(d.name)) finish(resolve, d);
        });
        const timer = setTimeout(() => finish(reject, new Error(this._t.notFound)), this.options.timeout * 1000);
        Promise.resolve(bt.scan({ services: [] })).catch((e) => finish(reject, this._bridgeError(e)));
      });
    }

    _listen() {
      this._unsubscribers.forEach((off) => off());
      this._unsubscribers = [
        global.Aura.on('bluetooth.notification', (d) => {
          if (d.id !== this.id || !this._notify.some((n) => sameUUID(n.characteristic, d.characteristic))) return;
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
      const text = this._decoder.decode(bytes).trim();
      if (!text) return;
      this._emit('data', { text });
      const press = parseKey(text);
      if (!press) return;
      const detail = { key: press.key, kind: press.kind, raw: text };
      this._emit('press', detail);
      this._emit('key:' + press.key, detail);
    }

    // MARK: Commands

    /** Sends one raw ASCII command (\r\n is added). Commands are queued: one write at a time. */
    send(command) {
      if (!this.connected || !this._write) return Promise.reject(new Error(this._t.notConnected));
      const data = this._encoder.encode(String(command).replace(/[\r\n]+$/, '') + '\r\n');
      const w = this._write;
      const job = this._queue.then(() => global.Aura.bluetooth.write(this.id, w.service, w.characteristic, data));
      this._queue = job.catch(() => {});
      return job;
    }

    /** Light colour: 'red', 'green', 'blue', 'yellow', 'violet', 'cyan', 'white' or 'off'. */
    async color(name) {
      const c = String(name || '').toLowerCase();
      if (COLORS.indexOf(c) < 0) throw new Error(this._t.badColor(name));
      await this.send('C_' + c);
      this.lastColor = c;
    }

    lightOff() { return this.color('off'); }

    /** Vibrates: short by default, long with vibrate(true). */
    vibrate(long = false) { return this.send(long ? 'V_long' : 'V_short'); }

    // MARK: Events

    /**
     * 'press' ({ key, kind, raw }), 'key:<key>' (one key: 'key:0' … 'key:9', 'key:a' … 'key:d'), 'data' ({ text }: each
     * notification), 'discovered' (each device seen while scanning), 'status' ({ state: 'permission' | 'scanning' |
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

  AuraPitataRemote.NOTIFY_CHARACTERISTICS = NOTIFY;
  AuraPitataRemote.WRITE_CHARACTERISTIC = WRITE;
  AuraPitataRemote.NAME_HINTS = NAME_HINTS;
  AuraPitataRemote.KEYS = KEYS;
  AuraPitataRemote.COLORS = COLORS;
  /** Seconds left to the user to answer the iOS Bluetooth permission request. */
  AuraPitataRemote.PERMISSION_TIMEOUT = 60;
  AuraPitataRemote.parseKey = parseKey;
  global.AuraPitataRemote = AuraPitataRemote;
})(window);
