/*!
 * aura-android-link.js — joins, from Chrome on Android, a room hosted by a page opened in Aura on an iPhone.
 *
 * Aura Browser hosts `AuraKit.link({ room })` as a Bluetooth LE GATT server (fsbrowser/PeerLinkController.swift).
 * Chrome on Android cannot host, but it can connect to it with Web Bluetooth and play the guest:
 *
 *   const link = new AuraAndroidLink({ room: 'testandroid', name: 'Android' });
 *   button.onclick = () => link.connect();               // a tap is required: Chrome shows its device chooser
 *   link.onMessage('chat', (text) => …);                 // same messages as AuraKit.link()
 *   link.send('chat', 'Hello');
 *   const count = link.shared('count', 0);               // same shared state as AuraKit.link().shared()
 *
 * Protocol (read from Aura's source):
 *   - service UUID = first 16 bytes of SHA-256("aura.peer|room|" + room in lower case), version 4 / variant bits set;
 *   - one characteristic 6E1F0001-A0B1-4C2D-8E3F-415552415045: the guest writes (with response), the host notifies;
 *   - each message is cut into packets [header][bytes], header = (kind << 1) | lastPacket,
 *     kind 0 binary, 1 text, 2 JSON, 3 hello (the guest's name, sent right after subscribing);
 *   - AuraKit sends JSON { t: type, d: data }; '~sync', '~state', '~req', '~res', '~chunk' are its own types.
 *
 * Needs Chrome (or Edge, Samsung Internet) on Android, over HTTPS (or http://localhost), Bluetooth and location on.
 * On a computer, ?mock=join talks to an Aura page opened with ?mock=host in another tab (aurakit-mock.js), no Bluetooth.
 */
(function (global) {
  'use strict';

  const CHARACTERISTIC = '6e1f0001-a0b1-4c2d-8e3f-415552415045';
  const KIND = { binary: 0, text: 1, json: 2, hello: 3 };
  const KIND_NAME = ['binary', 'text', 'json', 'hello'];
  const MAX_MESSAGE = 64 * 1024;          // Aura's limit after reassembly
  const CHUNK_LIMIT = 60000;              // bigger JSON goes in '~chunk' pieces, as AuraKit
  const CHUNK_SIZE = 16000;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
  const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  const utf8 = (s) => new TextEncoder().encode(s);

  /** Service UUID of a room, exactly as Aura computes it (PeerLinkController.serviceUUID). */
  async function serviceUUID(room) {
    if (!global.crypto || !crypto.subtle) throw new Error('crypto.subtle is unavailable: open this page over HTTPS.');
    const key = 'aura.peer|room|' + String(room || '').trim().toLowerCase();
    const b = new Uint8Array(await crypto.subtle.digest('SHA-256', utf8(key))).slice(0, 16);
    b[6] = (b[6] & 0x0F) | 0x40;
    b[8] = (b[8] & 0x3F) | 0x80;
    const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
  }

  /** Cuts a message in packets of `size` bytes (header included). */
  function packets(bytes, kind, size) {
    const n = Math.max(1, size - 1), out = [];
    let i = 0;
    do {
      const part = bytes.slice(i, i + n);
      i += n;
      const p = new Uint8Array(part.length + 1);
      p[0] = (kind << 1) | (i >= bytes.length ? 1 : 0);
      p.set(part, 1);
      out.push(p);
    } while (i < bytes.length);
    return out;
  }

  class Emitter {
    constructor() { this._l = {}; }
    on(name, fn) { (this._l[name] = this._l[name] || new Set()).add(fn); return () => this.off(name, fn); }
    off(name, fn) { if (this._l[name]) this._l[name].delete(fn); }
    emit(name, ...args) { (this._l[name] || []).forEach((fn) => { try { fn(...args); } catch (e) { console.error(e); } }); }
  }

  /** The same value on the Android phone and in the Aura page (AuraKit's shared state, last write wins). */
  class SharedState extends Emitter {
    constructor(link, name, initial) {
      super();
      this.link = link; this.name = name;
      this.value = clone(initial === undefined ? null : initial);
      this.stamp = { ts: 0, by: '' };
    }
    get() { return this.value; }
    set(value) {
      this.value = clone(value);
      this.stamp = { ts: Math.max(Date.now(), this.stamp.ts + 1), by: this.link.id };
      this.emit('change', this.value, { local: true });
      this.link.send('~state', { name: this.name, value: this.value, ts: this.stamp.ts, by: this.stamp.by, full: false });
      return this.value;
    }
    patch(partial) { return this.set(Object.assign({}, this.value, partial)); }
    update(fn) { return this.set(fn(clone(this.value))); }
    subscribe(fn) { fn(this.value, { local: true, initial: true }); return this.on('change', fn); }
    _remote(m) {
      // full: the host's value when we connect — the guest takes it.
      if (!m.full && !(m.ts > this.stamp.ts || (m.ts === this.stamp.ts && m.by > this.stamp.by))) return;
      this.value = m.value;
      this.stamp = { ts: m.ts, by: m.by };
      this.emit('change', this.value, { local: false });
    }
  }

  class AuraAndroidLink extends Emitter {
    static isSupported() { return !!(global.navigator && navigator.bluetooth); }
    static serviceUUID(room) { return serviceUUID(room); }

    /**
     * @param {{ room: string, name?: string, autoReconnect?: boolean, packetSize?: number, requestTimeout?: number,
     *   mock?: boolean }} options  packetSize: bytes per write, header included (20 = always safe, see the README).
     */
    constructor(options = {}) {
      super();
      const params = new URLSearchParams(global.location ? location.search : '');
      this.options = Object.assign({
        room: params.get('room') || 'testandroid', name: 'Android', autoReconnect: true, packetSize: 20, requestTimeout: 10000,
        mock: params.get('mock') === 'join',
      }, options);
      this.room = String(this.options.room || '').trim().toLowerCase();
      if (!this.room) throw new Error('AuraAndroidLink: a room name is required (the same as in the Aura page).');
      this.id = 'android-' + uid();
      this.status = 'idle';          // idle | searching | choosing | connecting | connected | reconnecting | disconnected | error
      this.error = null;
      this.peer = null;              // { id, name } of the Aura page once connected
      this._types = new Map();
      this._answers = new Map();
      this._pending = new Map();
      this._chunks = new Map();
      this._shared = new Map();
      this._inbox = [];
      this._writes = Promise.resolve();
      this._manual = false;
    }

    get connected() { return this.status === 'connected'; }

    // MARK: Connection

    /** Shows Chrome's chooser (call it from a tap), connects and says hello. Resolves once messages can flow. */
    async connect() {
      this._manual = false;
      this.error = null;
      this._token = (this._token || 0) + 1;     // stops a running autoConnect()
      if (this.options.mock) return this._mockConnect();
      if (!AuraAndroidLink.isSupported()) {
        throw this._fail(new Error('Web Bluetooth indisponible : ouvrez cette page dans Chrome sur Android, en HTTPS.'));
      }
      // An automatic attempt may be connecting to an old address: cancel it, the chooser takes over.
      try { if (this.device && this.device.gatt.connected) this.device.gatt.disconnect(); } catch (_) {}
      this.service = await serviceUUID(this.room);
      this._setStatus('choosing');
      this._log('liste Chrome : appareils qui annoncent ' + this.service);
      let device;
      try {
        device = await navigator.bluetooth.requestDevice({ filters: [{ services: [this.service] }], optionalServices: [this.service] });
      } catch (e) {
        this._setStatus('idle');
        this._log('liste fermée : ' + (e && e.name) + ' ' + (e && e.message));
        if (e && e.name === 'NotFoundError') throw new Error(`Aucun iPhone choisi. La liste doit montrer « iPhone » : la page Aura du salon « ${this.room} » doit être ouverte et l'écran de l'iPhone allumé.`);
        if (e && e.name === 'SecurityError') throw this._fail(new Error('Chrome refuse le Bluetooth ici : il faut une touche sur la page et une adresse en HTTPS.'));
        throw this._fail(e);
      }
      this._log('choisi : ' + (device.name || '?') + ' (' + device.id + ')');
      this._adopt(device);
      await this._open();
      return this;
    }

    _adopt(device) {
      this.device = device;
      this._watched = this._watched || new WeakSet();
      if (!this._watched.has(device)) {
        this._watched.add(device);
        device.addEventListener('gattserverdisconnected', () => { if (device === this.device) this._dropped(); });
      }
      try { localStorage.setItem(this._storageKey(), device.id); } catch (_) {}
    }

    _storageKey() { return 'AuraAndroidLink.device.' + this.room; }

    _log(msg) { this.emit('log', msg); }

    /**
     * Connects without a tap to the iPhone chosen on a previous visit: Chrome remembers the permission
     * (navigator.bluetooth.getDevices), the page waits until the iPhone is seen (watchAdvertisements) and connects.
     * Resolves true once connected, false if there is nothing to reconnect to or after `timeout` seconds (then
     * connect() from a tap). connect() and disconnect() stop it. In the simulator (?mock=join) it simply connects.
     */
    async autoConnect({ timeout = 60 } = {}) {
      this._manual = false;
      const token = this._token = (this._token || 0) + 1;
      if (this.options.mock) { try { await this._mockConnect(); return true; } catch (_) { return false; } }
      if (!AuraAndroidLink.isSupported()) return false;
      if (!navigator.bluetooth.getDevices) { this._log('connexion auto impossible : ce Chrome ne mémorise pas les appareils (getDevices)'); return false; }
      this.service = await serviceUUID(this.room);
      let devices = [];
      try { devices = await navigator.bluetooth.getDevices(); } catch (e) { this._log('getDevices refusé : ' + e.message); return false; }
      let id = null;
      try { id = localStorage.getItem(this._storageKey()); } catch (_) {}
      const device = devices.find((d) => d.id === id) || (devices.length === 1 ? devices[0] : null);
      if (!device) { this._log('aucun iPhone mémorisé : touchez « Connecter » une première fois'); return false; }
      this._log('iPhone mémorisé : ' + (device.name || '?') + ', recherche…');
      if (this.device !== device) this._adopt(device);
      const t0 = Date.now();
      for (let attempt = 1; !this._manual && token === this._token; attempt++) {
        this._setStatus('searching', null, attempt);
        try { await this._open(token); return true; } catch (e) { this._log('essai ' + attempt + ' : ' + e.message); }
        if (token !== this._token || this._manual) return false;
        if (Date.now() - t0 > timeout * 1000) break;
        await this._seen(Math.min(2000 * attempt, 8000));
      }
      if (token === this._token && this.status !== 'connected') {
        this._setStatus('idle');
        this._log('iPhone mémorisé introuvable : touchez « Connecter »');
      }
      return false;
    }

    /** Waits until the iPhone advertises again (or `ms` at most when Chrome cannot watch advertisements). */
    _seen(ms) {
      const d = this.device;
      if (!d || !d.watchAdvertisements) return sleep(ms);
      return new Promise((resolve) => {
        const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
        let over = false;
        const done = () => { if (over) return; over = true; clearTimeout(timer); d.removeEventListener('advertisementreceived', done); if (ctrl) ctrl.abort(); resolve(); };
        const timer = setTimeout(done, Math.max(ms, 15000));
        d.addEventListener('advertisementreceived', done);
        d.watchAdvertisements(ctrl ? { signal: ctrl.signal } : undefined).catch(() => { if (over) return; over = true; clearTimeout(timer); d.removeEventListener('advertisementreceived', done); sleep(ms).then(resolve); });
      });
    }

    /** GATT connection, service, characteristic, notifications, hello. Each step has a time limit. */
    async _open(token) {
      const stale = () => token !== undefined && token !== this._token;
      const step = (promise, what, ms = 10000) => Promise.race([promise,
        new Promise((_, reject) => setTimeout(() => reject(new Error(what + ' : pas de réponse en ' + ms / 1000 + ' s')), ms))]);
      if (token === undefined) this._setStatus('connecting');
      try {
        this._log('connexion GATT…');
        const server = await step(this.device.gatt.connect(), 'connexion');
        if (stale()) throw new Error('annulé');
        this._log('connecté, recherche du service du salon…');
        const service = await step(server.getPrimaryService(this.service), 'service du salon');
        this.characteristic = await step(service.getCharacteristic(CHARACTERISTIC), 'caractéristique');
        this.characteristic.addEventListener('characteristicvaluechanged', (e) => this._packet(new Uint8Array(e.target.value.buffer)));
        await step(this.characteristic.startNotifications(), 'abonnement');
        this._log('abonné, envoi du nom…');
        this._inbox = [];
        await step(this._write(utf8(this.options.name), KIND.hello), 'envoi du nom');   // the host announces us with this name
      } catch (e) {
        this.characteristic = null;
        this._opening = true;            // the disconnect below is ours: not a drop to reconnect from
        try { if (this.device.gatt.connected) this.device.gatt.disconnect(); } catch (_) {}
        this._opening = false;
        let msg = e && e.message ? e.message : String(e);
        if (e && e.name === 'NotFoundError') msg = "l'iPhone ne présente pas le service du salon « " + this.room + " » (page Aura fermée, ou autre salon)";
        if (token === undefined) throw this._fail(new Error(msg));
        throw new Error(msg);
      }
      this._log('liaison prête');
      this._connected({ id: this.device.id, name: this.device.name || 'iPhone' });
    }

    _connected(peer) {
      this.peer = peer;
      this._setStatus('connected');
      this.emit('connect', peer);
      this._send({ t: '~sync', d: null });     // as an AuraKit guest: "send me your shared state"
    }

    /** Closes the link and stops reconnecting (and any automatic attempt). */
    disconnect() {
      this._manual = true;
      this._token = (this._token || 0) + 1;
      if (this.options.mock) { this._mockBye(); this._dropped(); return; }
      if (this.device && this.device.gatt.connected) this.device.gatt.disconnect();
      else this._dropped();
    }

    _dropped() {
      if (this._opening) return;
      const was = this.status === 'connected';
      this.characteristic = null;
      this.peer = null;
      for (const [, p] of this._pending) { clearTimeout(p.timer); p.reject(new Error('Déconnecté.')); }
      this._pending.clear();
      if (!was) { if (this._manual) this._setStatus('disconnected'); return; }
      this._log('liaison coupée');
      this._setStatus('disconnected');
      this.emit('disconnect', { manual: this._manual });
      if (!this._manual && this.options.autoReconnect && (this.device || this.options.mock)) this._reconnect();
    }

    async _reconnect() {
      const token = this._token = (this._token || 0) + 1;
      for (let attempt = 1; !this._manual && token === this._token && this.status !== 'connected'; attempt++) {
        this._setStatus('reconnecting', null, attempt);
        if (this.options.mock) await sleep(Math.min(1000 * attempt, 5000)); else await this._seen(Math.min(1000 * attempt, 5000));
        if (this._manual || token !== this._token || this.status === 'connected') return;
        try { if (this.options.mock) await this._mockConnect(); else await this._open(token); return; } catch (e) { this._log('reconnexion ' + attempt + ' : ' + e.message); }
      }
    }

    _setStatus(status, error, attempt) {
      this.status = status;
      if (error !== undefined) this.error = error;
      this.emit('status', status, this.error, attempt);
    }

    _fail(e) {
      const err = e instanceof Error ? e : new Error(String(e));
      this._setStatus('error', err.message);
      return err;
    }

    // MARK: Sending

    /** Like AuraKit's link.send(type, data): resolves true when sent, false otherwise. */
    async send(type, data) {
      if (!this.connected) return false;
      try { await this._send({ t: type, d: data === undefined ? null : data }); return true; }
      catch (e) { console.warn('[AuraAndroidLink] send failed:', e.message); return false; }
    }

    async _send(envelope) {
      const json = JSON.stringify(envelope);
      if (utf8(json).length <= CHUNK_LIMIT) return this._sendJSON(json);
      const id = uid(), n = Math.ceil(json.length / CHUNK_SIZE);
      for (let i = 0; i < n; i++) {
        await this._sendJSON(JSON.stringify({ t: '~chunk', d: { id, i, n, s: json.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE) } }));
      }
    }

    _sendJSON(json) {
      if (this.options.mock) return this._mockSend(JSON.parse(json));
      return this._write(utf8(json), KIND.json);
    }

    /** Writes packets one at a time, with response (Aura answers each write). */
    _write(bytes, kind) {
      if (bytes.length > MAX_MESSAGE) return Promise.reject(new Error('Message too large (64 KB max).'));
      const job = this._writes.then(async () => {
        if (!this.characteristic) throw new Error('Not connected.');
        for (const p of packets(bytes, kind, this.options.packetSize)) {
          const c = this.characteristic;
          if (c.writeValueWithResponse) await c.writeValueWithResponse(p); else await c.writeValue(p);
        }
      });
      this._writes = job.catch(() => {});
      return job;
    }

    /** Asks the Aura page and waits for its answer (link.answer(type, fn) there). */
    request(type, data, { timeout } = {}) {
      const id = uid();
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => { this._pending.delete(id); reject(new Error('No answer from the Aura page.')); }, timeout || this.options.requestTimeout);
        this._pending.set(id, { resolve, reject, timer });
        this.send('~req', { id, type, data: data === undefined ? null : data }).then((ok) => {
          if (!ok) { clearTimeout(timer); this._pending.delete(id); reject(new Error('Not connected.')); }
        });
      });
    }

    /** Answers the Aura page's link.request(type, data): fn(data) returns the answer (or a promise). */
    answer(type, fn) { this._answers.set(type, fn); return () => this._answers.delete(type); }

    /** Messages of a type: fn(data). '*' receives everything: fn(type, data). Returns off(). */
    onMessage(type, fn) {
      if (!this._types.has(type)) this._types.set(type, new Set());
      this._types.get(type).add(fn);
      return () => this._types.get(type).delete(fn);
    }

    /** The shared state named `name` (same name in the Aura page). */
    shared(name, initial) {
      if (!this._shared.has(name)) this._shared.set(name, new SharedState(this, name, initial));
      return this._shared.get(name);
    }

    // MARK: Reception

    _packet(p) {
      if (!p.length) return;
      const header = p[0], kind = header >> 1;
      for (let i = 1; i < p.length; i++) this._inbox.push(p[i]);
      if (this._inbox.length > MAX_MESSAGE) { this._inbox = []; return; }
      if (!(header & 1)) return;
      const bytes = Uint8Array.from(this._inbox);
      this._inbox = [];
      const name = KIND_NAME[kind];
      if (name === 'text') this._receive({ t: 'text', d: new TextDecoder().decode(bytes) });
      else if (name === 'json') {
        let data = null;
        try { data = JSON.parse(new TextDecoder().decode(bytes)); } catch (_) { return; }
        this._receive(data && typeof data === 'object' && typeof data.t === 'string' ? { t: data.t, d: 'd' in data ? data.d : data } : { t: 'json', d: data });
      } else if (name === 'binary') this._receive({ t: 'binary', d: new DataView(bytes.buffer) });
    }

    _receive({ t, d }) {
      if (t === '~chunk') return this._chunk(d);
      if (t === '~sync') return;            // only the guest (us) sends it
      if (t === '~req') { this._answer(d); return; }
      if (t === '~res') {
        const p = d && this._pending.get(d.id);
        if (!p) return;
        this._pending.delete(d.id); clearTimeout(p.timer);
        if (d.error) p.reject(new Error(d.error)); else p.resolve(d.data);
        return;
      }
      if (t === '~state') {
        if (!this._shared.has(d.name)) this._shared.set(d.name, new SharedState(this, d.name, d.value));
        this._shared.get(d.name)._remote(d);
        return;
      }
      if (t.charAt(0) === '~') return;
      (this._types.get(t) || []).forEach((fn) => { try { fn(d); } catch (e) { console.error(e); } });
      (this._types.get('*') || []).forEach((fn) => { try { fn(t, d); } catch (e) { console.error(e); } });
      this.emit('message', t, d);
    }

    async _answer(req) {
      const fn = req && this._answers.get(req.type);
      if (!fn) return;
      try { this.send('~res', { id: req.id, data: await fn(req.data) }); }
      catch (e) { this.send('~res', { id: req.id, error: (e && e.message) || String(e) }); }
    }

    _chunk(c) {
      const e = this._chunks.get(c.id) || { parts: [], count: 0 };
      if (e.parts[c.i] === undefined) { e.parts[c.i] = c.s; e.count++; }
      this._chunks.set(c.id, e);
      this.emit('progress', { id: c.id, received: e.count, total: c.n });
      if (e.count < c.n) return;
      this._chunks.delete(c.id);
      try { this._receive(JSON.parse(e.parts.join(''))); } catch (_) { console.warn('[AuraAndroidLink] bad chunked message'); }
    }

    // MARK: Simulation (?mock=join): aurakit-mock.js's BroadcastChannel, in place of Bluetooth

    async _mockConnect() {
      this._setStatus('connecting');
      if (!this._bc) {
        this._me = 'android-' + uid();
        this._bc = new BroadcastChannel('aurakit-mock');
        this._bc.onmessage = (ev) => {
          const m = ev.data;
          if (m.to && m.to !== this._me) return;
          if (m.type === 'join-ok' && String(m.r || '') === this.room && this._joinOk) this._joinOk(m);
          else if (m.type === 'msg' && this._host && m.from === this._host) {
            if (m.kind === 'json') this._receive(m.data && typeof m.data.t === 'string' ? { t: m.data.t, d: 'd' in m.data ? m.data.d : m.data } : { t: 'json', d: m.data });
            else this._receive({ t: m.kind, d: m.data });
          } else if (m.type === 'bye' && m.from === this._host) { this._host = null; this._dropped(); }
        };
        global.addEventListener('pagehide', () => this._mockBye());
      }
      const host = await new Promise((resolve, reject) => {
        const t0 = Date.now();
        this._joinOk = (m) => { this._joinOk = null; resolve(m); };
        const ask = () => {
          if (!this._joinOk) return;
          if (Date.now() - t0 > 15000) { this._joinOk = null; reject(this._fail(new Error(`No Aura page hosts the room "${this.room}" (simulator).`))); return; }
          this._bc.postMessage({ type: 'join-req', from: this._me, name: this.options.name, r: this.room });
          setTimeout(ask, 500);
        };
        ask();
      });
      this._host = host.from;
      this._connected({ id: host.from, name: host.name || 'Aura' });
      return this;
    }

    _mockSend(envelope) {
      if (!this._host) return Promise.reject(new Error('Not connected.'));
      this._bc.postMessage({ type: 'msg', from: this._me, to: this._host, kind: 'json', data: envelope, r: this.room });
      return sleep(5);
    }

    _mockBye() { if (this._bc) this._bc.postMessage({ type: 'bye', from: this._me }); this._host = null; }
  }

  AuraAndroidLink.CHARACTERISTIC = CHARACTERISTIC;
  AuraAndroidLink.packets = packets;
  global.AuraAndroidLink = AuraAndroidLink;
})(window);
