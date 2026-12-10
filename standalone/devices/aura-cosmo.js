/*!
 * aura-cosmo.js — COSMOS Connect Remote (partner kit v1.0) over AuraKit.ble.
 *
 * Load after aurakit.js. Follows the partner kit PROTOCOL.md (cosmos-remote-kit), section 5:
 * scan on the service UUID → connect (never pair) → subscribe to status →
 * capture on (wait for ack) → key frames → capture off (ack or 0.5 s) → disconnect.
 *
 *   const remote = new AuraCosmo();
 *   remote.on('button', ({ button }) => console.log(button));   // '0'…'9', 'A', 'B'
 *   await remote.connect();      // capture is switched on by itself
 *   ...
 *   await remote.disconnect();   // capture off, then disconnect — ALWAYS call this
 *
 * Events: state (name), button ({ button, raw, ts, gap }), bounce ({ button, ts, dt }),
 * capture (bool, as confirmed by the remote), status (snapshot), reassert,
 * otherKey ({ raw, ts, frame }: a key frame outside 0–9 / backspace / enter, e.g. the bar at the bottom),
 * tx ({ id, op, json }), rx ({ text, frame }), ack, remoteError, foreign, unreadable, log (text).
 */
(function (global) {
  'use strict';

  const SERVICE = 'C05E0001-B1AC-4B0C-8F00-C05E00000001';
  const COMMAND = 'C05E0002-B1AC-4B0C-8F00-C05E00000001';
  const STATUS  = 'C05E0003-B1AC-4B0C-8F00-C05E00000001';
  const FIRST_ID = 1000000;                       // our ids live above this (section 2)
  const AB = { backspace: 'A', enter: 'B' };
  const now = () => (global.performance ? performance.now() : Date.now());
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const up = (s) => String(s || '').toUpperCase();

  class AuraCosmo extends AuraKit.Emitter {
    constructor(options) {
      super();
      this.options = Object.assign({
        timeout: 15,             // s, scan
        autoReconnect: true,
        captureOnConnect: true,
        keepCapture: true,       // section 5 step 8: re-assert when a status frame says off
        debounceMs: 80,          // section 3: A/B de-bounce
        ackTimeout: 3000,        // ms
        device: null,            // { id, name } found beforehand (e.g. AuraKit.ble.find): connect() skips the scan
      }, options);
      this.state = 'idle';       // idle | scanning | connecting | connected | capturing | reconnecting
      this.device = null;
      this.name = null;
      this.capture = null;       // last value confirmed by the remote (ack or status)
      this.wantsCapture = false;
      this.lastStatus = null;
      this._nextId = FIRST_ID;
      this._pending = new Map();
      this._lastCaptureSend = 0;
      this._lastAB = null;
      this._lastABTs = 0;
      this._lastKeyTs = null;
      this._buf = '';
    }

    static get UUID() { return { SERVICE, COMMAND, STATUS }; }

    get connected() { return !!(this.device && this.device.connected); }

    _setState(s) { if (this.state !== s) { this.state = s; this.emit('state', s); } }
    _log(t) { this.emit('log', t); }

    // ------------------------------------------------------------ link
    async connect() {
      if (this.device) return this;
      let found = this.options.device || null;    // { id, name }: already found by the page, no scan
      if (!found) {
        this._setState('scanning');
        this._log('Scanning for service ' + SERVICE);
        try {
          found = await AuraKit.ble.find({ services: [SERVICE], timeout: this.options.timeout });
        } catch (e) { this._setState('idle'); throw e; }
      }
      this._log('Found: ' + (found.name || found.id) + (found.rssi != null ? ' (' + found.rssi + ' dBm)' : ''));
      this._setState('connecting');
      let dev;
      try {
        dev = await AuraKit.ble.connect(found, { autoReconnect: this.options.autoReconnect, timeout: 10 });
      } catch (e) { this._setState('idle'); throw e; }
      this.device = dev;
      this.name = dev.name || found.name || 'COSMOS Remote';

      const svc = (dev.services || []).find((s) => up(s.uuid) === SERVICE);
      if (dev.services && dev.services.length && svc) {
        const chars = (svc.characteristics || []).map((c) => up(c.uuid));
        if (chars.length && (chars.indexOf(COMMAND) < 0 || chars.indexOf(STATUS) < 0)) {
          this._log('COSMOS characteristics missing');
          await this._teardown();
          throw new Error('COSMOS characteristics not found.');
        }
      }

      dev.on('disconnect', ({ manual }) => {
        if (manual) return;
        this._rejectAll('Disconnected');
        this.capture = null;
        this.emit('capture', null);
        if (this.options.autoReconnect) { this._log('Link lost — reconnecting…'); this._setState('reconnecting'); }
        else { this._log('Link lost'); this._teardown(); }
      });
      dev.on('reconnect', () => {
        this._log('Reconnected');
        this._setState('connected');
        if (this.wantsCapture) this.setCapture(true).catch((e) => this._log('Capture: ' + e.message));
      });

      try {
        this._stopNotify = await dev.notify(SERVICE, STATUS, (v) => this._onValue(v));
      } catch (e) { await this._teardown(); throw e; }
      this._setState('connected');
      this._log('Subscribed to notifications');
      if (this.options.captureOnConnect) {
        try { await this.setCapture(true); } catch (e) { this._log('Capture: ' + e.message); }
      }
      return this;
    }

    /** Capture off (wait for its ack or 0.5 s), then disconnect. Section 5 step 7. */
    async disconnect() {
      if (!this.device) { this._setState('idle'); return; }
      this.wantsCapture = false;
      if (this.connected) {
        this._log('Capture off before disconnecting');
        await Promise.race([this._command('setInputCapture', { enabled: false }).catch(() => {}), sleep(500)]);
      }
      await this._teardown();
      this._log('Disconnected');
    }

    async _teardown() {
      const dev = this.device;
      this.device = null;
      this._rejectAll('Disconnected');
      this.capture = null;
      this.emit('capture', null);
      if (dev) await dev.disconnect().catch(() => {});
      this._setState('idle');
    }

    // ------------------------------------------------------------ commands (the only three allowed)
    async setCapture(on) {
      this.wantsCapture = !!on;
      if (!on && this.state === 'capturing') this._setState('connected');
      this._lastCaptureSend = now();
      const ack = await this._command('setInputCapture', { enabled: !!on });
      this.capture = !!on;
      this.emit('capture', this.capture);
      if (this.connected) this._setState(on && this.wantsCapture ? 'capturing' : 'connected');
      return ack;
    }

    /** Resolves to the round trip in ms. */
    async ping() {
      const t0 = now();
      await this._command('ping');
      return Math.round(now() - t0);
    }

    /**
     * EXPERIMENTAL, outside the partner kit: sends any other command (e.g. a vibration guess) and
     * resolves to its ack, or rejects with the remote's err (most likely unknown_op).
     * The protocol only documents setInputCapture and ping: use this for exploring only.
     */
    async send(op, args) {
      if (!op || typeof op !== 'string') throw new Error('send() needs an op.');
      this._log('Experimental command (outside the protocol): ' + op);
      return this._command(op, args);
    }

    async _command(op, args) {
      if (!this.connected) throw new Error('Remote not connected.');
      const id = ++this._nextId;
      const msg = { v: 1, id: id, op: op };
      if (args) msg.args = args;
      const json = JSON.stringify(msg);
      const done = new Promise((resolve, reject) => {
        const timer = setTimeout(() => { this._pending.delete(id); reject(new Error('No ack for ' + op + ' #' + id)); }, this.options.ackTimeout);
        this._pending.set(id, { resolve, reject, timer, op });
      });
      done.catch(() => {});
      this.emit('tx', { id, op, json });
      try {
        await this.device.write(SERVICE, COMMAND, json);       // write WITH response
      } catch (e) {
        const p = this._pending.get(id);
        if (p) { clearTimeout(p.timer); this._pending.delete(id); }
        throw e;
      }
      return done;
    }

    _rejectAll(reason) {
      this._pending.forEach((p) => { clearTimeout(p.timer); p.reject(new Error(reason)); });
      this._pending.clear();
    }

    // ------------------------------------------------------------ frames
    _onValue(dv) {
      const text = AuraKit.ble.text(dv);
      let frame = null;
      try { frame = JSON.parse(text); this._buf = ''; }
      catch (e) {
        // A frame cut across notifications (small MTU): put the pieces back together.
        this._buf = text.trim().charAt(0) === '{' ? text : this._buf + text;
        try { frame = JSON.parse(this._buf); this._buf = ''; } catch (e2) { if (this._buf.length > 8192) this._buf = ''; }
      }
      this.emit('rx', { text, frame });
      if (!frame) { this.emit('unreadable', text); return; }
      if (frame && typeof frame === 'object') this._handle(frame);
    }

    _handle(f) {
      switch (f.t) {
        case 'key': return this._key(f);
        case 'ack': {
          const p = this._pending.get(f.id);
          if (!p) { this.emit('foreign', f); return; }
          clearTimeout(p.timer); this._pending.delete(f.id);
          this.emit('ack', f);
          if (f.ok === false) p.reject(new Error('ack ok:false for ' + p.op)); else p.resolve(f);
          return;
        }
        case 'err': {
          const p = this._pending.get(f.id);
          if (p) { clearTimeout(p.timer); this._pending.delete(f.id); p.reject(new Error((f.code || 'err') + (f.msg ? ': ' + f.msg : ''))); }
          if (p || f.id == null || f.id > FIRST_ID) this.emit('remoteError', f); else this.emit('foreign', f);
          return;
        }
        case 'status': {
          const snap = f.snapshot || {};
          this.lastStatus = snap;
          this.emit('status', snap);
          if (typeof snap.inputCapture !== 'boolean') return;
          if (snap.inputCapture !== this.capture) { this.capture = snap.inputCapture; this.emit('capture', this.capture); }
          if (!this.connected) return;
          if (this.wantsCapture && !snap.inputCapture) {
            if (this.state === 'capturing') this._setState('connected');
            if (this.options.keepCapture && now() - this._lastCaptureSend > 1500) {
              this._log('Capture switched off elsewhere — switching it back on');
              this.emit('reassert');
              this.setCapture(true).catch((e) => this._log('Capture: ' + e.message));
            }
          } else if (this.wantsCapture && snap.inputCapture && this.state === 'connected') {
            this._setState('capturing');
          }
          return;
        }
        default: return;   // unknown frame types are ignored on purpose
      }
    }

    _key(f) {
      const raw = String(f.key);
      const ts = Number(f.ts) >>> 0;
      if (!this.wantsCapture) { this._log('Button ignored (capture not wanted): ' + raw); return; }
      const button = AB[raw] || (/^[0-9]$/.test(raw) ? raw : null);
      if (!button) { this._log('Unknown key: ' + raw); this.emit('otherKey', { raw, ts, frame: f }); return; }
      if (button === 'A' || button === 'B') {
        const dt = (ts - this._lastABTs) >>> 0;
        if (this._lastAB === button && dt < this.options.debounceMs) { this.emit('bounce', { button, ts, dt }); return; }
        this._lastAB = button; this._lastABTs = ts;
      }
      const gap = this._lastKeyTs == null ? null : ((ts - this._lastKeyTs) >>> 0);
      this._lastKeyTs = ts;
      this.emit('button', { button, raw, ts, gap });
    }
  }

  global.AuraCosmo = AuraCosmo;
})(typeof window !== 'undefined' ? window : this);
