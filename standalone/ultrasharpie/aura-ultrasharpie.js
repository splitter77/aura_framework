/*!
 * aura-ultrasharpie.js — Super Ultra Sharpie (the NeoLAB smartpen: Neo smartpen M1+, also N2, M1, Dimo…) for Aura pages.
 * Not the Nova Pen (Ophaya, devices/aura-nova.js): another product, another protocol.
 *
 * Uses the app's Bluetooth LE bridge (window.Aura.bluetooth). Main frame only.
 *
 *   const pen = await AuraUltraSharpie.connect();              // scans, connects, unlocks with '0000', subscribes to every notebook
 *   pen.on('point', ({ x, y, force, page }) => …);      // Ncode units (1 unit = 2.371 mm), force 0 to 1
 *   pen.on('stroke', (stroke) => …);                    // [{ x, y, force, time, … }] once the tip lifts
 *   pen.on('page', ({ section, owner, note, page }) => …);
 *   pen.draw(canvas);                                   // fits the ink in a canvas
 *   const jpeg = pen.toDataURL();                       // white image for handwriting recognition
 *   const notes = await pen.offlineNotes();             // what was written while the pen was not connected
 *   const { strokes } = await pen.downloadOffline(notes[0]);
 *
 * Protocol 2.0, ported from the official NeoLAB iOS SDK (NISDK3, used by acaat_swift's SuperUltraSharpieManager and penplugin):
 *   - service 19F1 (write 2BA0, notify 2BA1), or 4F99F138-… (write 8BC8CC7D-…, notify 64CD86B1-…) on newer pens;
 *   - packets: C0 | cmd | [error code, answers only] | length (2) | payload | C1, with 7D escaping (byte ^ 0x20);
 *   - every number is little-endian;
 *   - handshake: version (0x01) → settings (0x04) → password (0x02) if the pen is locked → notebooks (0x11).
 */
(function (global) {
  'use strict';

  const SERVICE = '19F1';
  const PAIR_SERVICE = '19F0';              // advertised while the pen button is held 3 s
  const WRITE = '2BA0';
  const NOTIFY = '2BA1';
  const SERVICE_128 = '4F99F138-9D53-5BFA-9E50-B147491AFE68';
  const WRITE_128 = '8BC8CC7D-88CA-56B0-AF9A-9BF514D0D61A';
  const NOTIFY_128 = '64CD86B1-2256-5AEB-9F04-2CAF6C60AE57';
  const UNITS_PER_MM = 600 / 56 / 25.4;   // an Ncode unit is 56/600 inch (2.371 mm)
  const STX = 0xC0, ETX = 0xC1, DLE = 0x7D;
  const WRITE_CHUNK = 20;                  // the SDK writes 20 bytes at a time until it knows the MTU

  const CMD = {
    VERSION: 0x01, PASSWORD: 0x02, CHANGE_PASSWORD: 0x03, SETTINGS: 0x04, SETUP: 0x05, SYSTEM_CHANGE: 0x06, SYSTEM_INFO: 0x07,
    NOTES: 0x11, OFFLINE_NOTES: 0x21, OFFLINE_PAGES: 0x22, OFFLINE_DATA: 0x23, OFFLINE_PACKET: 0x24,
    OFFLINE_DELETE_NOTES: 0x25, OFFLINE_DELETE_PAGES: 0x27, OFFLINE_ACK: 0xA4,
    // pen → phone
    LOW_BATTERY: 0x61, POWER_OFF: 0x62, UPDOWN: 0x63, PAGE: 0x64, DOT: 0x65, DOT2: 0x66, DOT3: 0x67, DOT_ERROR: 0x68,
    NEW_DOWN: 0x69, NEW_UP: 0x6A, NEW_PAGE: 0x6B, NEW_DOT: 0x6C, NEW_DOT_ERROR: 0x6D, HOVER: 0x6F,
    R_VERSION: 0x81, R_PASSWORD: 0x82, R_CHANGE_PASSWORD: 0x83, R_SETTINGS: 0x84, R_SETUP: 0x85, R_SYSTEM_CHANGE: 0x86,
    R_SYSTEM_INFO: 0x87, R_NOTES: 0x91, R_OFFLINE_NOTES: 0xA1, R_OFFLINE_PAGES: 0xA2, R_OFFLINE_INFO: 0xA3,
    R_OFFLINE_DELETE_NOTES: 0xA5, R_OFFLINE_DELETE_PAGES: 0xA7,
  };
  const SETUP = { time: 1, autoPowerOff: 2, capOff: 3, autoPowerOn: 4, beep: 5, hover: 6, offlineSave: 7, ledColor: 8, fsr: 9, usbMode: 10, downSampling: 11, name: 12, fsc: 13 };
  const POWER_OFF_REASONS = ['timeout', 'lowBattery', 'update', 'powerButton', 'capClosed', 'error', 'usb', 'passwordError'];
  const LED_COLORS = { violet: 0x9C3FCD, blue: 0x3C6BF0, gray: 0xBDBDBD, yellow: 0xFBCB26, pink: 0xFF2084, mint: 0x27E0C8, red: 0xF93610, black: 0x000000 };
  const NAME_HINTS = ['NEO', 'NWP', 'SMARTPEN', 'DIMO', 'LAMY'];

  const MESSAGES = {
    fr: {
      noAura: "window.Aura indisponible : ouvrez cette page dans Aura, en HTTPS, sur un domaine présent dans vos favoris.",
      notTrusted: "Aura refuse le Bluetooth à cette page : ajoutez son domaine à vos favoris Aura, puis rechargez-la.",
      bluetooth: (s) => `Bluetooth indisponible (${s}).`,
      unauthorized: "Accès Bluetooth refusé : autorisez-le dans Réglages › Aura › Bluetooth.",
      poweredOff: 'Le Bluetooth est éteint : allumez-le et réessayez.',
      noAnswer: "Bluetooth sans réponse : acceptez la demande d'accès au Bluetooth, puis réessayez.",
      notFound: 'Aucun Super Ultra Sharpie trouvé à proximité. Allumez-le (ou appuyez 3 s sur son bouton) et réessayez.',
      notPen: "Cet appareil n'a pas le service du Super Ultra Sharpie (19F1) : ce n'est pas le stylo.",
      notConnected: "Le stylo n'est pas connecté.",
      timeout: (what) => `Le stylo ne répond pas (${what}).`,
      refused: (what, code) => `Le stylo a refusé la demande (${what}, code ${code}).`,
      needPassword: (left) => `Le stylo est protégé par un mot de passe : appelez unlock(code).${left != null ? ` Essais restants avant remise à zéro : ${left}.` : ''}`,
      wrongPassword: (left) => `Mot de passe refusé.${left != null ? ` Essais restants avant remise à zéro du stylo (données effacées) : ${left}.` : ''}`,
      passwordReset: 'Trop de mauvais mots de passe : le stylo a été remis à zéro.',
      badPassword: 'Le mot de passe doit faire 4 chiffres, et pas « 0000 » pour un nouveau mot de passe.',
      notSupported: (what) => `Ce stylo ne gère pas ${what}.`,
      offlineFailed: 'Le transfert des données hors ligne a échoué.',
      busy: 'Un transfert hors ligne est déjà en cours.',
    },
    en: {
      noAura: 'window.Aura is unavailable: open this page in Aura, over HTTPS, on a domain in your bookmarks.',
      notTrusted: 'Aura refuses Bluetooth to this page: add its domain to your Aura bookmarks, then reload it.',
      bluetooth: (s) => `Bluetooth is unavailable (${s}).`,
      unauthorized: 'Bluetooth access was denied: allow it in Settings › Aura › Bluetooth.',
      poweredOff: 'Bluetooth is turned off: turn it on and try again.',
      noAnswer: 'Bluetooth does not answer: accept the Bluetooth access request, then try again.',
      notFound: 'No Super Ultra Sharpie found nearby. Turn it on (or hold its button 3 s) and try again.',
      notPen: 'This device has no Super Ultra Sharpie service (19F1): it is not the pen.',
      notConnected: 'The pen is not connected.',
      timeout: (what) => `The pen does not answer (${what}).`,
      refused: (what, code) => `The pen refused the request (${what}, code ${code}).`,
      needPassword: (left) => `The pen is protected by a password: call unlock(code).${left != null ? ` Attempts left before reset: ${left}.` : ''}`,
      wrongPassword: (left) => `Wrong password.${left != null ? ` Attempts left before the pen resets (data erased): ${left}.` : ''}`,
      passwordReset: 'Too many wrong passwords: the pen was reset.',
      badPassword: 'The password must be 4 digits, and not "0000" for a new password.',
      notSupported: (what) => `This pen does not support ${what}.`,
      offlineFailed: 'The offline data transfer failed.',
      busy: 'An offline transfer is already running.',
    },
  };
  const defaultLang = () =>
    ((global.navigator && navigator.language) || 'fr').toLowerCase().startsWith('fr') ? 'fr' : 'en';

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const now = () => performance.now() / 1000;
  /** '19F1', '000019f1-0000-1000-8000-00805f9b34fb' → '19F1'; other 128-bit UUIDs upper case. */
  const uuidKey = (u) => {
    const s = String(u || '').toUpperCase();
    const m = /^0000([0-9A-F]{4})-0000-1000-8000-00805F9B34FB$/.exec(s);
    return m ? m[1] : s;
  };
  const sameUUID = (a, b) => uuidKey(a) === uuidKey(b);

  // ------------------------------------------------------------------ Bytes (little-endian)
  const u16 = (d, i) => d[i] | (d[i + 1] << 8);
  const u32 = (d, i) => (d[i] | (d[i + 1] << 8) | (d[i + 2] << 16) | (d[i + 3] << 24)) >>> 0;
  const i64 = (d, i) => u32(d, i) + u32(d, i + 4) * 4294967296;   // milliseconds: exact below 2^53
  const w16 = (v) => [v & 255, (v >>> 8) & 255];
  const w32 = (v) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
  const w64 = (v) => w32(v % 4294967296).concat(w32(Math.floor(v / 4294967296)));
  const text = (d, from, to) => {
    const bytes = Array.from(d.slice(from, to)).filter((b) => b !== 0);
    try { return new TextDecoder().decode(Uint8Array.from(bytes)).trim(); } catch (_) { return String.fromCharCode.apply(null, bytes); }
  };
  const fixed = (s, n) => {
    const out = new Array(n).fill(0);
    new TextEncoder().encode(String(s || '')).slice(0, n).forEach((b, i) => { out[i] = b; });
    return out;
  };
  const onOff = (b) => (b === 1 ? true : b === 0 ? false : null);
  const sectionOwner = (section, owner) => (((section & 255) << 24) | (owner & 0xFFFFFF)) >>> 0;
  const splitSectionOwner = (v) => ({ section: v >>> 24, owner: v & 0xFFFFFF });
  const hexColor = (argb) => '#' + (argb & 0xFFFFFF).toString(16).padStart(6, '0');
  const pageKey = (p) => (p ? `${p.section}.${p.owner}.${p.note}.${p.page}` : '');

  // ------------------------------------------------------------------ Packets
  /** cmd + payload → C0 … C1 with escaping (requests have no error code, except the offline ack). */
  function encode(cmd, payload = [], errorCode) {
    const body = [cmd];
    if (errorCode != null) body.push(errorCode);
    body.push(...w16(payload.length), ...payload);
    const out = [STX];
    for (const b of body) {
      if (b === STX || b === ETX || b === DLE) out.push(DLE, b ^ 0x20); else out.push(b);
    }
    out.push(ETX);
    return Uint8Array.from(out);
  }

  /** Unescapes the notification stream and returns whole packets (one notification can hold several, or half of one). */
  class PacketParser {
    constructor() { this.reset(); }
    reset() { this.buffer = []; this.escape = false; this.inside = false; }
    feed(bytes) {
      const out = [];
      for (let k = 0; k < bytes.length; k++) {
        const b = bytes[k];
        if (b === STX) { this.buffer = []; this.escape = false; this.inside = true; }
        else if (b === ETX) { if (this.inside) out.push(Uint8Array.from(this.buffer)); this.buffer = []; this.escape = false; this.inside = false; }
        else if (!this.inside) continue;
        else if (b === DLE) this.escape = true;
        else if (this.escape) { this.buffer.push(b ^ 0x20); this.escape = false; }
        else this.buffer.push(b);
        if (this.buffer.length > PacketParser.MAX) this.reset();
      }
      return out;
    }
  }
  PacketParser.MAX = 32000;

  /** Unescaped packet → { cmd, error, payload } or null. Answers (cmd ≥ 0x80) carry an error code after the command. */
  function decodePacket(p) {
    if (!p || p.length < 3) return null;
    const cmd = p[0];
    const answer = cmd >= 0x80;
    if (answer && p.length < 4) return null;
    const at = answer ? 2 : 1;
    const len = u16(p, at);
    const payload = p.slice(at + 2, at + 2 + len);
    if (payload.length < len) return null;
    return { cmd, error: answer ? p[1] : 0, payload };
  }

  // ------------------------------------------------------------------ Payloads
  /** Dot (0x65: 13 bytes, 0x6C: count + 13, offline: 13 + 2 reserved + checksum). */
  function decodeDot(d, at, maxForce) {
    return {
      timeDelta: d[at],
      force: Math.min(1, u16(d, at + 1) / (maxForce || 256)),
      x: u16(d, at + 3) + d[at + 7] * 0.01,
      y: u16(d, at + 5) + d[at + 8] * 0.01,
      tiltX: d[at + 9], tiltY: d[at + 10], twist: u16(d, at + 11),
    };
  }

  function decodePageInfo(d, at) {
    if (d.length - at < 12) return null;
    return { section: d[at + 3], owner: u32(d, at) & 0xFFFFFF, note: u32(d, at + 4), page: u32(d, at + 8) };
  }

  function decodeVersion(d) {
    const v = {
      deviceName: text(d, 0, 16), firmware: text(d, 16, 32), protocol: text(d, 32, 40), subName: text(d, 40, 56),
      deviceType: d.length >= 58 ? ({ 1: 'pen', 2: 'eraser', 3: 'player' }[u16(d, 56)] || 'pen') : 'pen',
      mac: d.length >= 64 ? Array.from(d.slice(58, 64), (b) => b.toString(16).padStart(2, '0')).join(':') : '',
      pressureSensor: d.length >= 65 && d[64] === 1 ? 'FSC' : 'FSR',
      compression: false,
    };
    if (parseFloat(v.protocol) >= 2.22 && d.length >= 70) v.compression = d[69] !== 0;
    return v;
  }

  function decodeSettings(d) {
    const s = {
      locked: d[0] === 1, maxRetry: d[1], retryCount: d[2],
      time: d.length >= 11 ? i64(d, 3) : null,
      autoPowerOff: d.length >= 13 ? u16(d, 11) : null,
      maxPressure: d.length >= 15 ? u16(d, 13) : 0,
      memoryUsed: d[15], capOff: onOff(d[16]), autoPowerOn: onOff(d[17]), beep: onOff(d[18]), hover: onOff(d[19]),
      charging: d.length > 20 ? (d[20] >> 7) === 1 : null, battery: d.length > 20 ? d[20] & 0x7F : null,
      offlineSave: onOff(d[21]), sensitivity: d[22], usbMode: d[23], downSampling: onOff(d[24]),
      name: d.length >= 41 ? text(d, 25, 41) : '',
      ndacErrorSave: onOff(d[42]), systemSetting: onOff(d[43]),
    };
    for (const k in s) if (s[k] === undefined) s[k] = null;
    return s;
  }

  /** The SDK's offline stroke parser: 27-byte header then 16-byte dots, each with a checksum. */
  function decodeOfflineStrokes(d, count, maxForce, ref) {
    const strokes = [];
    let pos = 0;
    for (let n = 0; n < count && pos + 27 <= d.length; n++) {
      const page = u32(d, pos), downTime = i64(d, pos + 4), upTime = i64(d, pos + 12);
      const tip = d[pos + 20] === 1 ? 'eraser' : 'pen', color = hexColor(u32(d, pos + 21)), dotCount = u16(d, pos + 25);
      pos += 27;
      const stroke = [];
      let time = downTime;
      for (let k = 0; k < dotCount && pos + 16 <= d.length; k++) {
        let sum = 0;
        for (let j = 0; j < 15; j++) sum += d[pos + j];
        if ((sum & 255) === d[pos + 15]) {
          const dot = decodeDot(d, pos, maxForce);
          time += dot.timeDelta;
          stroke.push({ x: dot.x, y: dot.y, force: dot.force, time, tiltX: dot.tiltX, tiltY: dot.tiltY, twist: dot.twist });
        }
        pos += 16;
      }
      Object.assign(stroke, { section: ref.section, owner: ref.owner, note: ref.note, page, downTime, upTime, tip, color });
      strokes.push(stroke);
    }
    return strokes;
  }

  async function inflate(bytes) {
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate'));   // zlib, as the pen's compress()
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  // ------------------------------------------------------------------ Dot filter (NISDK3 DotFilter, same rules)
  /**
   * Drops the wild dots the camera sometimes reports: a dot more than 10 units away from both of its neighbours,
   * in the same direction, is removed. Works on 3 dots, so each dot comes out one dot late.
   */
  class DotFilter {
    constructor(out) { this.out = out; this.reset(); }
    reset() { this.d1 = DotFilter.EMPTY; this.d2 = DotFilter.EMPTY; this.second = true; this.third = true; }
    put(dot) {
      if (dot.note > DotFilter.MAX_NOTE || dot.page > DotFilter.MAX_PAGE) return;
      if (dot.type === 'down') {
        this.d1 = dot;
      } else if (dot.type === 'move') {
        if (this.second) { this.d2 = dot; this.second = false; }
        else if (this.third) {
          if (this.start(this.d1, this.d2, dot)) {
            this.out(this.d1);
            if (this.middle(this.d1, this.d2, dot)) { this.out(this.d2); this.d1 = this.d2; this.d2 = dot; } else this.d2 = dot;
          } else { this.d1 = this.d2; this.d2 = dot; }
          this.third = false;
        } else if (this.middle(this.d1, this.d2, dot)) { this.out(this.d2); this.d1 = this.d2; this.d2 = dot; }
        else this.d2 = dot;
      } else if (dot.type === 'up') {
        let startOk = true, middleOk = true;
        if (this.second) this.d2 = this.d1;
        if (this.third && this.d1.type === 'down') {
          if (this.start(this.d1, this.d2, dot)) this.out(this.d1); else startOk = false;
        }
        if (this.middle(this.d1, this.d2, dot)) {
          if (!startOk) this.out(Object.assign({}, dot, { type: 'down' }));
          this.out(this.d2);
        } else middleOk = false;
        if (this.end(this.d1, this.d2, dot)) {
          if (!startOk && !middleOk) this.out(Object.assign({}, dot, { type: 'down' }));
          if (this.third && !middleOk) this.out(Object.assign({}, dot, { type: 'move' }));
          this.out(dot);
        } else {
          this.out(Object.assign({}, this.d2, { type: 'up' }));
        }
        this.reset();
      }
    }
    static inside(d) { return d.x <= DotFilter.MAX_X && d.x >= 1 && d.y <= DotFilter.MAX_Y && d.y >= 1; }
    // A dot is rejected when it lies beyond both neighbours on the same side, by more than delta.
    start(d1, d2, d3) {
      if (!DotFilter.inside(d1)) return false;
      const D = DotFilter.DELTA;
      if ((d3.x > d1.x) === (d2.x > d1.x) && Math.abs(d3.x - d1.x) > D && Math.abs(d1.x - d2.x) > D) return false;
      if ((d3.y > d1.y) === (d2.y > d1.y) && Math.abs(d3.y - d1.y) > D && Math.abs(d1.y - d2.y) > D) return false;
      return true;
    }
    middle(d1, d2, d3) {
      if (!DotFilter.inside(d2)) return false;
      const D = DotFilter.DELTA;
      if ((d3.x > d2.x) === (d1.x > d2.x) && Math.abs(d3.x - d2.x) > D && Math.abs(d1.x - d2.x) > D) return false;
      if ((d1.y > d2.y) === (d3.y > d2.y) && Math.abs(d3.y - d2.y) > D && Math.abs(d1.y - d2.y) > D) return false;
      return true;
    }
    end(d1, d2, d3) {
      if (!DotFilter.inside(d3)) return false;
      const D = DotFilter.DELTA;
      if ((d3.x > d1.x) === (d3.x > d2.x) && Math.abs(d3.x - d1.x) > D && Math.abs(d3.x - d2.x) > D) return false;
      if ((d3.y > d1.y) === (d3.y > d2.y) && Math.abs(d3.y - d1.y) > D && Math.abs(d3.y - d2.y) > D) return false;
      return true;
    }
  }
  DotFilter.EMPTY = { x: 0, y: 0, type: 'move' };
  DotFilter.DELTA = 10;
  DotFilter.MAX_X = 15070;
  DotFilter.MAX_Y = 8480;
  DotFilter.MAX_NOTE = 16384;
  DotFilter.MAX_PAGE = 262143;

  // ------------------------------------------------------------------ Ink helpers
  function bounds(strokes) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const s of strokes) for (const p of s) {
      if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y;
    }
    return isFinite(minX) ? { x: minX, y: minY, width: maxX - minX, height: maxY - minY } : null;
  }

  /** Draws strokes centred and scaled to fit (w × h) on a 2D context. o.pressure: line width follows the force. */
  function paint(ctx, strokes, w, h, o) {
    const box = bounds(strokes);
    if (!box) return;
    const pad = o.padding || 0;
    const scale = Math.min((w - 2 * pad) / Math.max(box.width, 0.1), (h - 2 * pad) / Math.max(box.height, 0.1), o.maxScale || Infinity) * (o.fill || 0.9);
    const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
    const X = (p) => w / 2 + (p.x - cx) * scale, Y = (p) => h / 2 + (p.y - cy) * scale;
    ctx.save();
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    for (const s of strokes) {
      if (!s.length || (s.tip === 'eraser' && !o.showEraser)) continue;
      const color = o.useInkColor && s.color && s.color !== '#000000' ? s.color : o.color;
      ctx.strokeStyle = color; ctx.fillStyle = color;
      if (s.length === 1) { ctx.beginPath(); ctx.arc(X(s[0]), Y(s[0]), o.lineWidth / 2, 0, Math.PI * 2); ctx.fill(); continue; }
      if (o.pressure) {
        for (let i = 1; i < s.length; i++) {
          ctx.lineWidth = Math.max(0.5, o.lineWidth * (0.4 + 1.2 * ((s[i].force || 0) + (s[i - 1].force || 0)) / 2));
          ctx.beginPath(); ctx.moveTo(X(s[i - 1]), Y(s[i - 1])); ctx.lineTo(X(s[i]), Y(s[i])); ctx.stroke();
        }
        continue;
      }
      ctx.lineWidth = o.lineWidth;
      ctx.beginPath();
      ctx.moveTo(X(s[0]), Y(s[0]));
      for (let i = 1; i < s.length; i++) ctx.lineTo(X(s[i]), Y(s[i]));
      ctx.stroke();
    }
    ctx.restore();
  }

  class PenError extends Error {
    constructor(message, code, detail) { super(message); this.name = 'PenError'; this.code = code; Object.assign(this, detail); }
  }

  // ------------------------------------------------------------------ Driver
  class AuraUltraSharpie {
    static isAvailable() { return !!(global.Aura && global.Aura.bluetooth); }

    /**
     * Finds the first Super Ultra Sharpie nearby, connects, unlocks it and subscribes to every notebook.
     * @param {object} options see the constructor.
     */
    static async connect(options = {}) {
      const pen = new AuraUltraSharpie(options);
      await pen.connect();
      return pen;
    }

    /**
     * @param {{ timeout?: number, id?: string, name?: string, nameHints?: string[], password?: string|null,
     *   notes?: 'all'|Array<{ section: number, owner: number, note?: number }>, setTime?: boolean, filter?: boolean,
     *   hover?: boolean, autoReconnect?: boolean, clearOnPageChange?: boolean, remember?: boolean, pauseDelay?: number,
     *   lang?: 'fr'|'en' }} options
     */
    constructor(options = {}) {
      this.options = Object.assign({
        timeout: 20, password: '0000', notes: 'all', setTime: true, filter: true, autoReconnect: true, clearOnPageChange: false,
        remember: true, pauseDelay: 800,
      }, options);
      this._t = MESSAGES[this.options.lang] || MESSAGES[defaultLang()];
      this.id = this.options.id || (this.options.remember ? AuraUltraSharpie.rememberedId() : null);
      this._fromMemory = !this.options.id && !!this.id;
      this.name = '';
      this.connected = false;      // Bluetooth link up and pen unlocked: dots arrive
      this.linked = false;         // Bluetooth link up (maybe still locked)
      this.info = null;            // version answer: { deviceName, firmware, protocol, subName, mac, pressureSensor, … }
      this.settings = null;        // last settings answer: { battery, charging, autoPowerOff, beep, hover, … }
      this.page = null;            // { section, owner, note, page } of the current sheet
      this.strokes = [];           // strokes of the current sheet: [[{ x, y, force, time, tiltX, tiltY, twist }]]
      this.pages = new Map();      // 'section.owner.note.page' → strokes
      this.hz = 0;
      this.dots = 0;
      this._listeners = {};
      this._parser = new PacketParser();
      this._filter = new DotFilter((d) => this._ink(d));
      this._pending = new Map();
      this._chain = Promise.resolve();
      this._writes = Promise.resolve();
      this._pin = this.options.password;
      this._autoTried = false;
      this._manual = false;
      this._unsubscribers = [];
      this._resetStream();
    }

    get stats() { return { dots: this.dots, hz: this.hz }; }
    get battery() { return this.settings ? { level: this.settings.battery, charging: this.settings.charging } : null; }

    // MARK: Connection

    async connect() {
      if (!AuraUltraSharpie.isAvailable()) throw new Error(this._t.noAura);
      const bt = global.Aura.bluetooth;
      this._manual = false;
      await this._ready();

      if (!this.id) {
        this._emit('status', { state: 'scanning' });
        const device = await this._find();
        this.id = device.id;
        this.name = device.name || 'Super Ultra Sharpie';
      }
      this._emit('status', { state: 'connecting', name: this.name });
      let info;
      try {
        // The pen remembered from the last time (as SuperUltraSharpieManager): a short try, then a scan.
        info = await bt.connect(this.id, { timeout: this._fromMemory ? Math.min(this.options.timeout, 5) : this.options.timeout });
      } catch (e) {
        if (this._fromMemory) { this._fromMemory = false; this.id = null; return this.connect(); }
        throw this._bridgeError(e);
      }
      this._fromMemory = false;
      if (info && info.name) this.name = info.name;
      const target = this._pickCharacteristics((info && info.services) || []);
      if (!target) {
        try { await bt.disconnect(this.id); } catch (_) {}
        if (!this.options.id) this.id = null;
        throw new Error(this._t.notPen);
      }
      this._target = target;
      this._listen();
      this._parser.reset();
      this._resetStream();
      await bt.startNotifications(this.id, target.service, target.notify);
      this.linked = true;
      this._emit('status', { state: 'handshake', name: this.name });
      try {
        await sleep(AuraUltraSharpie.HANDSHAKE_DELAY);      // the SDK waits 0.7 s before its first request
        await this._handshake();
      } catch (e) {
        if (e.code !== 'password') { try { await bt.disconnect(this.id); } catch (_) {} this._dropped(); }
        throw e;
      }
      return this;
    }

    /** Disconnects, stops reconnecting and forgets the pen (the next connect() scans again), as the app does. */
    async disconnect() {
      this._manual = true;
      this.forget();
      if (this.id && this.linked) {
        try { await global.Aura.bluetooth.disconnect(this.id); } catch (_) {}
      }
      this._dropped();
    }

    /** Version → settings → password if needed → notebooks. Resolves once dots can arrive. */
    async _handshake() {
      this.info = await this._request(CMD.VERSION, [...new Array(16).fill(0), ...w16(0x1211), ...fixed('1.0', 16), ...fixed('2.18', 8)], CMD.R_VERSION, 'version');
      this._emit('info', this.info);
      const settings = await this.requestSettings();
      if (!settings.locked) return this._authorized();
      const left = settings.maxRetry ? settings.maxRetry - settings.retryCount : null;
      // One automatic attempt only: each wrong password brings the pen closer to a reset that erases it.
      if (this._pin != null && !this._autoTried) {
        this._autoTried = true;
        return this.unlock(this._pin);
      }
      this._emit('status', { state: 'password', name: this.name });
      this._emit('password', { retryCount: settings.retryCount, maxRetry: settings.maxRetry, left });
      throw new PenError(this._t.needPassword(left), 'password', { retryCount: settings.retryCount, maxRetry: settings.maxRetry, left });
    }

    /**
     * Sends the 4-digit password of a locked pen. Resolves once the pen is unlocked (and connect() can be forgotten).
     * Rejects with { code: 'password', left } when it is wrong. Careful: after maxRetry wrong attempts the pen resets.
     */
    async unlock(pin) {
      if (!this.linked) throw new Error(this._t.notConnected);
      const r = await this._request(CMD.PASSWORD, fixed(String(pin), 16), CMD.R_PASSWORD, 'password');
      if (r.status === 1) { this._pin = String(pin); return this._authorized(); }
      const left = r.maxRetry ? r.maxRetry - r.retryCount : null;
      this._emit('status', { state: 'password', name: this.name });
      this._emit('password', { retryCount: r.retryCount, maxRetry: r.maxRetry, left, wrong: true, reset: r.status === 2 });
      if (r.status === 2) throw new PenError(this._t.passwordReset, 'reset');
      throw new PenError(this._t.wrongPassword(left), 'password', { retryCount: r.retryCount, maxRetry: r.maxRetry, left, wrong: true });
    }

    async _authorized() {
      this.connected = true;
      this._autoTried = false;
      this._startTimer();
      // As the SDK and acaat_swift: the pen sends nothing until it is told which notebooks to report.
      try { await this.useNotes(this.options.notes); } catch (e) { console.warn('[AuraUltraSharpie] notebooks:', e.message); }
      if (this.options.setTime) this.setTime().catch(() => {});
      if (this.options.hover != null) this.setHover(this.options.hover).catch(() => {});
      if (this.options.remember) AuraUltraSharpie.remember(this.id);
      this._emit('status', { state: 'connected', name: this.name, id: this.id });
      this._emit('authorized', { settings: this.settings });
      this._emit('connect', { name: this.name, id: this.id, info: this.info, settings: this.settings });
      return this;
    }

    /**
     * Waits for Bluetooth to be usable. The first call creates the native manager, which makes iOS show
     * the Bluetooth permission request: the state stays 'unknown' until the user answers it.
     */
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
            if ((s !== 'unknown' && s !== 'resetting') || Date.now() - t0 > AuraUltraSharpie.PERMISSION_TIMEOUT * 1000) {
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

    /**
     * The pen advertises its service (19F1, 19F0 in pairing mode, or the 128-bit one): filtered scan, as the SDK.
     * With options.name, an unfiltered scan matched on the name.
     */
    _find() {
      const bt = global.Aura.bluetooth;
      const byName = !!this.options.name || !!this.options.nameHints;
      const hints = this.options.name ? [this.options.name] : (this.options.nameHints || NAME_HINTS);
      const matches = (d) => {
        if (!byName) return true;
        const n = String(d.name || '').toUpperCase();
        if (!n) return false;
        return this.options.name ? n === this.options.name.toUpperCase() : hints.some((h) => n.includes(String(h).toUpperCase()));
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
        Promise.resolve(bt.scan({ services: byName ? [] : [SERVICE, PAIR_SERVICE, SERVICE_128] })).catch((e) => finish(reject, this._bridgeError(e)));
      });
    }

    _pickCharacteristics(services) {
      const pairs = [[SERVICE, WRITE, NOTIFY], [SERVICE_128, WRITE_128, NOTIFY_128]];
      for (const [service, write, notify] of pairs) {
        const s = services.find((x) => sameUUID(x.uuid, service));
        if (!s) continue;
        const chars = s.characteristics || [];
        if (!chars.length) return { service: s.uuid, write, notify };   // the bridge did not list them: documented ones
        const w = chars.find((c) => sameUUID(c.uuid, write)), n = chars.find((c) => sameUUID(c.uuid, notify));
        if (w && n) return { service: s.uuid, write: w.uuid, notify: n.uuid };
      }
      return services.length ? null : { service: SERVICE, write: WRITE, notify: NOTIFY };
    }

    _listen() {
      this._unsubscribers.forEach((off) => off());
      this._unsubscribers = [
        global.Aura.on('bluetooth.notification', (d) => {
          if (d.id !== this.id || !this._target || !sameUUID(d.characteristic, this._target.notify)) return;
          this._receive(d.value);
        }),
        global.Aura.on('bluetooth.disconnected', (d) => {
          if (d.id !== this.id) return;
          this._dropped();
          if (this.options.autoReconnect && !this._manual) this._reconnect();
        }),
      ];
    }

    /** Forgets the remembered pen. */
    forget() { AuraUltraSharpie.remember(null); }

    _dropped() {
      clearTimeout(this._pauseTimer);
      const was = this.linked;
      this.linked = false;
      this.connected = false;
      this._stopTimer();
      if (this._open) this._closeStroke();
      this._filter.reset();
      this._parser.reset();
      for (const [, p] of this._pending) { clearTimeout(p.timer); p.reject(new Error(this._t.notConnected)); }
      this._pending.clear();
      if (this._offline) { this._offline.fail(new Error(this._t.notConnected)); }
      if (was) {
        this._emit('status', { state: 'disconnected' });
        this._emit('disconnect', { manual: this._manual });
      }
    }

    async _reconnect() {
      let attempt = 0;
      while (!this._manual && !this.linked) {
        attempt++;
        this._emit('status', { state: 'reconnecting', attempt });
        await sleep(Math.min(1500 * attempt, 6000));
        if (this._manual || this.linked) return;
        try { await this.connect(); return; } catch (e) { if (e.code === 'password' || e.code === 'reset') return; }
      }
    }

    _startTimer() {
      this._stopTimer();
      this._hzCount = 0; this._hzStart = now();
      this._timer = setInterval(() => {
        const t = now();
        if (t - this._hzStart >= 1) {
          this.hz = this._hzCount / (t - this._hzStart);
          this._hzCount = 0; this._hzStart = t;
          this._emit('stats', this.stats);
        }
      }, 250);
    }

    _stopTimer() { clearInterval(this._timer); this._timer = null; }

    // MARK: Requests

    /** Writes a packet in 20-byte chunks, one write at a time (as the SDK before it learns the MTU). */
    _send(bytes) {
      const bt = global.Aura.bluetooth;
      const id = this.id, t = this._target;
      const job = this._writes.then(async () => {
        if (!this.linked || !t) throw new Error(this._t.notConnected);
        for (let i = 0; i < bytes.length; i += WRITE_CHUNK) {
          await bt.write(id, t.service, t.write, Array.from(bytes.slice(i, i + WRITE_CHUNK)), { withoutResponse: false });
        }
      });
      this._writes = job.catch(() => {});
      return job;
    }

    /** One request at a time: sends cmd + payload and waits for the answer `expect`. */
    _request(cmd, payload, expect, what, timeout = AuraUltraSharpie.REQUEST_TIMEOUT) {
      const job = this._chain.then(() => new Promise((resolve, reject) => {
        if (!this.linked) { reject(new Error(this._t.notConnected)); return; }
        const timer = setTimeout(() => { this._pending.delete(expect); reject(new PenError(this._t.timeout(what), 'timeout')); }, timeout);
        this._pending.set(expect, { resolve, reject, timer, what });
        this._send(encode(cmd, payload)).catch((e) => { clearTimeout(timer); this._pending.delete(expect); reject(e); });
      }));
      this._chain = job.catch(() => {});
      return job;
    }

    _answer(cmd, error, value) {
      const p = this._pending.get(cmd);
      if (!p) return false;
      clearTimeout(p.timer);
      this._pending.delete(cmd);
      if (error) p.reject(new PenError(this._t.refused(p.what, error), 'refused', { errorCode: error }));
      else p.resolve(value);
      return true;
    }

    // MARK: Reception

    _receive(dataView) {
      const bytes = new Uint8Array(dataView.buffer, dataView.byteOffset, dataView.byteLength);
      for (const raw of this._parser.feed(bytes)) {
        const packet = decodePacket(raw);
        if (packet) {
          try { this._handle(packet); } catch (e) { console.error('[AuraUltraSharpie]', e); }
        }
      }
    }

    _resetStream() {
      this._down = false;          // next dot starts a stroke
      this._last = null;           // last dot, re-sent as 'up' when the tip lifts
      this._open = false;
      this._time = 0;
      this._tip = 'pen';
      this._color = '#000000';
      this._current = null;        // page info of the dots
    }

    _handle({ cmd, error, payload: d }) {
      switch (cmd) {
        case CMD.DOT: case CMD.NEW_DOT: {
          if (d.length < 13 || !this._current) return;
          const dot = decodeDot(d, cmd === CMD.NEW_DOT && d.length >= 14 ? 1 : 0, this.settings && this.settings.maxPressure);
          this._time += dot.timeDelta;
          Object.assign(dot, this._current, { time: this._time, tip: this._tip, color: this._color, type: this._down ? 'down' : 'move' });
          this._down = false;
          this._dot(dot);
          this._last = dot;
          break;
        }
        case CMD.DOT2: case CMD.DOT3: {
          // Old low-speed formats without pressure (section 0 pens).
          if (!this._current) return;
          const big = cmd === CMD.DOT2;
          if (d.length < (big ? 7 : 5)) return;
          const dot = big ? { timeDelta: d[0], x: u16(d, 1) + d[5] * 0.01, y: u16(d, 3) + d[6] * 0.01 } : { timeDelta: d[0], x: d[1] + d[3] * 0.01, y: d[2] + d[4] * 0.01 };
          this._time += dot.timeDelta;
          Object.assign(dot, this._current, { force: 0.5, tiltX: 90, tiltY: 90, twist: 0, time: this._time, tip: this._tip, color: this._color, type: this._down ? 'down' : 'move' });
          this._down = false;
          this._dot(dot);
          this._last = dot;
          break;
        }
        case CMD.UPDOWN: {
          if (d.length < 14) return;
          if (d[0] === 0) this._penDown(i64(d, 1), d[9], u32(d, 10));
          else this._penUp();
          break;
        }
        case CMD.NEW_DOWN: if (d.length >= 14) this._penDown(i64(d, 1), d[9], u32(d, 10)); break;
        case CMD.NEW_UP: this._penUp(); break;
        case CMD.PAGE: case CMD.NEW_PAGE: {
          const p = decodePageInfo(d, cmd === CMD.NEW_PAGE && d.length >= 13 ? 1 : 0);
          if (!p) return;
          // A new page during a stroke ends it; the next dot starts a new one (SDK behaviour).
          if (this._last) { this._dot(Object.assign({}, this._last, { type: 'up' })); this._last = null; this._down = true; }
          this._current = p;
          this._setPage(p);
          break;
        }
        case CMD.HOVER: {
          if (d.length < 7) return;
          this._emit('hover', Object.assign({ x: u16(d, 1) + d[5] * 0.01, y: u16(d, 3) + d[6] * 0.01 }, this._current || {}));
          break;
        }
        case CMD.DOT_ERROR: case CMD.NEW_DOT_ERROR: {
          if (d.length < 9) return;
          const o = d.length > 11 ? 1 : 0;
          this._emit('dotError', { force: u16(d, o + 1), brightness: d[o + 3], exposureTime: d[o + 4], processTime: d[o + 5], labelCount: u16(d, o + 6), code: d[o + 8] });
          break;
        }
        case CMD.LOW_BATTERY:
          if (this.settings) this.settings.battery = d[0];
          this._emit('lowBattery', { level: d[0] });
          this._emit('battery', { level: d[0], charging: this.settings ? this.settings.charging : null });
          break;
        case CMD.POWER_OFF:
          this._emit('powerOff', { reason: POWER_OFF_REASONS[d[0]] || 'unknown', code: d[0] });
          break;
        case CMD.R_VERSION: this._answer(cmd, error, error ? null : decodeVersion(d)); break;
        case CMD.R_SETTINGS: {
          if (error) { this._answer(cmd, error); break; }
          const s = decodeSettings(d);
          this.settings = s;
          this._emit('settings', s);
          if (s.battery != null) this._emit('battery', { level: s.battery, charging: s.charging });
          this._answer(cmd, 0, s);
          break;
        }
        case CMD.R_PASSWORD: this._answer(cmd, error, { status: d[0], retryCount: d[1], maxRetry: d[2] }); break;
        case CMD.R_CHANGE_PASSWORD: this._answer(cmd, error, { retryCount: d[0], maxRetry: d[1] }); break;
        case CMD.R_SETUP: {
          const type = d[0];
          if (!error) {
            this._emit('setup', { type: Object.keys(SETUP).find((k) => SETUP[k] === type) || type });
          }
          this._answer(cmd, error, { type, ok: !error });
          break;
        }
        case CMD.R_NOTES: this._answer(cmd, error, true); break;
        case CMD.R_SYSTEM_INFO:
          this._answer(cmd, error, error ? null : { performanceEnabled: d[0] === 1, performance: d.length >= 9 && u32(d, 5) === 1 ? 'high' : 'low' });
          break;
        case CMD.R_SYSTEM_CHANGE: this._answer(cmd, error, { type: d[0], status: d[1] }); break;
        case CMD.R_OFFLINE_NOTES: {
          const notes = [];
          if (!error && d.length >= 2) {
            for (let i = 0, n = u16(d, 0), pos = 2; i < n && pos + 8 <= d.length; i++, pos += 8) {
              notes.push(Object.assign(splitSectionOwner(u32(d, pos)), { note: u32(d, pos + 4) }));
            }
          }
          this._answer(cmd, error, notes);
          break;
        }
        case CMD.R_OFFLINE_PAGES: {
          const pages = [];
          if (!error && d.length >= 10) {
            for (let i = 0, n = u16(d, 8), pos = 10; i < n && pos + 4 <= d.length; i++, pos += 4) pages.push(u32(d, pos));
          }
          this._answer(cmd, error, pages);
          break;
        }
        case CMD.R_OFFLINE_INFO:
          if (this._offline) this._offline.info(error, d);
          break;
        case CMD.OFFLINE_PACKET:
          if (this._offline) this._offline.packet(d);
          break;
        case CMD.R_OFFLINE_DELETE_NOTES: case CMD.R_OFFLINE_DELETE_PAGES: {
          const ids = [];
          if (!error && d.length) for (let i = 0; i < d[0] && 1 + i * 4 + 4 <= d.length; i++) ids.push(u32(d, 1 + i * 4));
          this._answer(cmd, error, ids);
          break;
        }
        default: break;
      }
    }

    _penDown(time, tip, color) {
      this._down = true;
      this._time = time;
      this._tip = tip === 1 ? 'eraser' : 'pen';
      this._color = hexColor(color);
    }

    _penUp() {
      if (!this._last) return;
      this._dot(Object.assign({}, this._last, { type: 'up' }));
      this._last = null;
    }

    _dot(dot) {
      this.dots++;
      this._hzCount = (this._hzCount || 0) + 1;
      if (this.options.filter) this._filter.put(dot); else this._ink(dot);
    }

    _setPage(p) {
      const key = pageKey(p);
      if (this.page && pageKey(this.page) === key) return;
      if (this._open) this._closeStroke();
      this.page = Object.assign({}, p);
      if (this.options.clearOnPageChange || !this.pages.has(key)) this.pages.set(key, []);
      this.strokes = this.pages.get(key);
      this._emit('page', Object.assign({ key }, p));
      this._emit('change', this.strokes);
    }

    /** Filtered dot → strokes and events. */
    _ink(dot) {
      if (dot.section != null && (!this.page || pageKey(dot) !== pageKey(this.page))) this._setPage(dot);
      const p = { x: dot.x, y: dot.y, force: dot.force, time: dot.time, tiltX: dot.tiltX, tiltY: dot.tiltY, twist: dot.twist };
      const detail = Object.assign({}, p, { section: dot.section, owner: dot.owner, note: dot.note, page: dot.page, tip: dot.tip, color: dot.color });
      if (!this._open) {
        if (dot.type === 'up') return;
        const stroke = [];
        Object.assign(stroke, { section: dot.section, owner: dot.owner, note: dot.note, page: dot.page, tip: dot.tip, color: dot.color, downTime: dot.time });
        this.strokes.push(stroke);
        this._open = true;
        this._emit('down', detail);
      }
      const stroke = this.strokes[this.strokes.length - 1];
      const prev = stroke[stroke.length - 1];
      if (!prev || prev.x !== p.x || prev.y !== p.y) {
        stroke.push(p);
        this._emit('point', detail);
      }
      if (this.options.pauseDelay > 0) {
        // No dot for pauseDelay ms: the writing is probably finished (the app starts its recognition here).
        clearTimeout(this._pauseTimer);
        this._pauseTimer = setTimeout(() => { if (!this._open) this._emit('pause', { strokes: this.strokes, page: this.page }); }, this.options.pauseDelay);
      }
      if (dot.type === 'up') this._closeStroke(dot.time);
      else this._emit('change', this.strokes);
    }

    _closeStroke(time) {
      this._open = false;
      const stroke = this.strokes[this.strokes.length - 1] || [];
      stroke.upTime = time != null ? time : (stroke.length ? stroke[stroke.length - 1].time : null);
      this._emit('up', { stroke });
      this._emit('stroke', stroke);
      this._emit('change', this.strokes);
    }

    // MARK: Settings

    /** Asks the pen for its settings (battery, memory, auto power off…). Also sets pen.settings. */
    requestSettings() { return this._request(CMD.SETTINGS, [], CMD.R_SETTINGS, 'settings'); }

    async _setup(type, value, what) {
      this._requireAuthorized();
      const r = await this._request(CMD.SETUP, [type, ...value], CMD.R_SETUP, what);
      this.requestSettings().catch(() => {});
      return r;
    }

    _requireAuthorized() { if (!this.connected) throw new Error(this._t.notConnected); }

    /** Sets the pen clock (dots and offline strokes are time-stamped with it). */
    setTime(date = new Date()) { return this._setup(SETUP.time, w64(+date), 'time'); }
    /** Minutes without use before the pen turns itself off. */
    setAutoPowerOff(minutes) { return this._setup(SETUP.autoPowerOff, w16(Math.max(0, Math.min(65535, Math.round(minutes)))), 'auto power off'); }
    /** Closing the cap turns the pen off. */
    setCapOff(on) { return this._setup(SETUP.capOff, [on ? 1 : 0], 'cap off'); }
    /** Pressing the tip (or opening the cap) turns the pen on. */
    setAutoPowerOn(on) { return this._setup(SETUP.autoPowerOn, [on ? 1 : 0], 'auto power on'); }
    setBeep(on) { return this._setup(SETUP.beep, [on ? 1 : 0], 'beep'); }
    /** Hover: 'hover' events while the tip is just above the paper (not every pen). */
    setHover(on) { return this._setup(SETUP.hover, [on ? 1 : 0], 'hover'); }
    /** Keep what is written while no phone is connected (read it back with offlineNotes / downloadOffline). */
    setOfflineSave(on) { return this._setup(SETUP.offlineSave, [on ? 1 : 0], 'offline save'); }
    /** LED colour: 'violet', 'blue', 'gray', 'yellow', 'pink', 'mint', 'red', 'black', '#rrggbb' or 0xRRGGBB. */
    setLedColor(color) {
      let v = typeof color === 'number' ? color : LED_COLORS[String(color).toLowerCase()];
      if (v == null) v = parseInt(String(color).replace('#', ''), 16);
      if (!isFinite(v)) throw new Error('setLedColor: unknown colour ' + color);
      return this._setup(SETUP.ledColor, [0, v & 255, (v >> 8) & 255, (v >> 16) & 255, 0xFF], 'LED colour');
    }
    /** Pressure sensitivity: FSR pens 0 (most sensitive) to 4; FSC pens 0 to 100. */
    setSensitivity(step) {
      if (this.info && this.info.pressureSensor === 'FSC') {
        if (this.settings && this.settings.sensitivity === 255) return Promise.reject(new Error(this._t.notSupported('sensitivity')));
        return this._setup(SETUP.fsc, [Math.max(0, Math.min(100, step | 0))], 'sensitivity');
      }
      return this._setup(SETUP.fsr, [Math.max(0, Math.min(4, step | 0))], 'sensitivity');
    }
    /** Bluetooth name of the pen (16 bytes at most). */
    setName(name) {
      const bytes = fixed(name, 16);
      return this._setup(SETUP.name, [bytes.filter((b) => b !== 0).length, ...bytes], 'name');
    }

    /**
     * Changes the password (4 digits). The SDK then sends the new password at once, so the pen stays unlocked.
     * Careful: wrong old passwords count towards the reset (which erases the pen).
     */
    async changePassword(oldPin, newPin) {
      this._requireAuthorized();
      if (!/^\d{4}$/.test(String(newPin)) || String(newPin) === '0000' || !/^\d{4}$/.test(String(oldPin || '0000'))) throw new Error(this._t.badPassword);
      let r;
      try {
        r = await this._request(CMD.CHANGE_PASSWORD, [1, ...fixed(oldPin || '0000', 16), ...fixed(newPin, 16)], CMD.R_CHANGE_PASSWORD, 'password');
      } catch (e) {
        if (e.code === 'refused') throw new PenError(this._t.wrongPassword(null), 'password', { wrong: true });
        throw e;
      }
      this._pin = String(newPin);
      await this._request(CMD.PASSWORD, fixed(this._pin, 16), CMD.R_PASSWORD, 'password').catch(() => {});
      return r;
    }

    /**
     * Notebooks the pen reports live: 'all' (default), or [{ section, owner, note? }] (no note = every note of that owner).
     */
    useNotes(list = 'all') {
      if (list === 'all' || !list) return this._request(CMD.NOTES, w16(0xFFFF), CMD.R_NOTES, 'notebooks');
      const payload = w16(list.length);
      for (const n of list) payload.push(...w32(sectionOwner(n.section, n.owner)), ...(n.note == null ? [0xFF, 0xFF, 0xFF, 0xFF] : w32(n.note)));
      return this._request(CMD.NOTES, payload, CMD.R_NOTES, 'notebooks');
    }

    /** { performanceEnabled, performance: 'low' | 'high' } (recent pens only). */
    systemInfo() { return this._request(CMD.SYSTEM_INFO, [], CMD.R_SYSTEM_INFO, 'system info'); }
    /** 'high' = more dots per second (recent pens only). */
    async setPerformance(step) {
      const r = await this._request(CMD.SYSTEM_CHANGE, [1, 0xFE, 0xFE, 0xFE, 0xFE, ...w32(step === 'high' || step === 1 ? 1 : 0)], CMD.R_SYSTEM_CHANGE, 'performance');
      if (r.status === 1) throw new Error(this._t.notSupported('performance'));
      return r;
    }

    // MARK: Offline data

    /** Notebooks with strokes stored in the pen: [{ section, owner, note }]. */
    offlineNotes(filter) {
      this._requireAuthorized();
      const so = filter ? sectionOwner(filter.section, filter.owner) : 0xFFFFFFFF;
      return this._request(CMD.OFFLINE_NOTES, w32(so), CMD.R_OFFLINE_NOTES, 'offline notes');
    }

    /** Page numbers stored in the pen for one notebook. */
    offlinePages({ section, owner, note }) {
      this._requireAuthorized();
      return this._request(CMD.OFFLINE_PAGES, [...w32(sectionOwner(section, owner)), ...w32(note)], CMD.R_OFFLINE_PAGES, 'offline pages');
    }

    /**
     * Downloads the strokes stored in the pen for one notebook (or some of its pages).
     * Resolves with { section, owner, note, strokes } — each stroke is [{ x, y, force, time, … }] with page, downTime, upTime, tip, color.
     * @param {{ section: number, owner: number, note: number }} notebook
     * @param {{ pages?: number[], deleteAfter?: boolean, onProgress?: (percent: number) => void, timeout?: number }} options
     */
    downloadOffline(notebook, options = {}) {
      this._requireAuthorized();
      const o = Object.assign({ deleteAfter: false, timeout: 15000 }, options);
      const zip = typeof global.DecompressionStream === 'function';
      const pages = o.pages || [];
      const payload = [o.deleteAfter ? 1 : 2, zip ? 1 : 0, ...w32(sectionOwner(notebook.section, notebook.owner)), ...w32(notebook.note), ...w32(pages.length)];
      pages.forEach((p) => payload.push(...w32(p)));
      const job = this._chain.then(() => new Promise((resolve, reject) => {
        if (!this.linked) { reject(new Error(this._t.notConnected)); return; }
        const strokes = [];
        let total = 0, received = 0, queue = Promise.resolve(), timer = null, finished = false;
        const progress = (pct) => { this._emit('offlineProgress', { percent: pct, notebook }); if (o.onProgress) o.onProgress(pct); };
        const arm = () => { clearTimeout(timer); timer = setTimeout(() => done(new PenError(this._t.timeout('offline'), 'timeout')), o.timeout); };
        const done = (err) => {
          if (finished) return;
          finished = true;
          clearTimeout(timer);
          this._offline = null;
          if (err) reject(err);
          else resolve({ section: notebook.section, owner: notebook.owner, note: notebook.note, strokes });
        };
        this._offline = {
          fail: done,
          info: (error, d) => {
            if (error) return done(new PenError(this._t.offlineFailed, 'refused', { errorCode: error }));
            const strokeCount = d.length >= 4 ? u32(d, 0) : 0;
            total = d.length >= 8 ? u32(d, 4) : 0;
            this._emit('offlineStart', { notebook, strokes: strokeCount, size: total });
            progress(0);
            if (!strokeCount || !total) { progress(100); done(); } else arm();
          },
          packet: (d) => {
            arm();
            queue = queue.then(async () => {
              if (finished || d.length < 18) return;
              const packetId = u16(d, 0), isZip = d[2], before = u16(d, 3), after = u16(d, 5), position = d[7];
              const ref = Object.assign(splitSectionOwner(u32(d, 8)), { note: u32(d, 12) });
              const count = u16(d, 16);
              const last = position === 2;
              let data, ok = true;
              try {
                data = isZip ? await inflate(d.slice(18, 18 + after)) : d.slice(18, 18 + before);
              } catch (e) { ok = false; }
              // Ack first (0: success, 1: failure; then 1: continue, 0: stop), as the SDK.
              this._send(encode(CMD.OFFLINE_ACK, [...w16(packetId), last ? 0 : 1], ok ? 0 : 1)).catch(() => {});
              if (ok) strokes.push(...decodeOfflineStrokes(data, count, this.settings && this.settings.maxPressure, ref));
              received += before;
              progress(last ? 100 : Math.min(99, total ? (received * 100) / total : 0));
              if (last) done(ok ? null : new PenError(this._t.offlineFailed, 'inflate'));
            });
          },
        };
        this._send(encode(CMD.OFFLINE_DATA, payload)).then(arm, done);
      }));
      this._chain = job.catch(() => {});
      return job;
    }

    /** Erases notebooks from the pen memory: [{ section, owner, note }]. Resolves with the ids erased. */
    async deleteOffline(notebooks) {
      this._requireAuthorized();
      const groups = new Map();
      for (const n of [].concat(notebooks)) {
        const so = sectionOwner(n.section, n.owner);
        if (!groups.has(so)) groups.set(so, []);
        groups.get(so).push(n.note);
      }
      const erased = [];
      for (const [so, notes] of groups) {
        const payload = [...w32(so), notes.length];
        notes.forEach((n) => payload.push(...w32(n)));
        erased.push(...await this._request(CMD.OFFLINE_DELETE_NOTES, payload, CMD.R_OFFLINE_DELETE_NOTES, 'offline delete'));
      }
      return erased;
    }

    /** Erases some pages of one notebook from the pen memory. */
    deleteOfflinePages({ section, owner, note }, pages) {
      this._requireAuthorized();
      const payload = [...w32(sectionOwner(section, owner)), ...w32(note), pages.length];
      pages.forEach((p) => payload.push(...w32(p)));
      return this._request(CMD.OFFLINE_DELETE_PAGES, payload, CMD.R_OFFLINE_DELETE_PAGES, 'offline delete');
    }

    // MARK: Ink

    /** Forgets the strokes of the current sheet (all sheets with { all: true }). */
    clear({ all = false } = {}) {
      if (all) this.pages.clear();
      this.strokes.length = 0;
      if (this.page) this.pages.set(pageKey(this.page), this.strokes);
      this._open = false;
      this._emit('change', this.strokes);
    }

    /** Removes the last stroke. */
    undo() {
      if (this._open) return;
      this.strokes.pop();
      this._emit('change', this.strokes);
    }

    /** Bounding box of the ink in Ncode units, or null. */
    bounds(strokes = this.strokes) { return bounds(strokes); }

    /**
     * Draws the ink fitted to a canvas (clears it first, uses its CSS size × devicePixelRatio).
     * @param {HTMLCanvasElement} canvas
     * @param {{ strokes?: Array, color?: string, lineWidth?: number, background?: string, maxScale?: number,
     *   pressure?: boolean, useInkColor?: boolean, showEraser?: boolean }} options
     *   maxScale (default 15 screen px per Ncode unit, as acaat_swift's NeoSmartpenDrawView) keeps a lone dot small.
     */
    draw(canvas, options = {}) {
      const o = Object.assign({ color: '#0a84ff', lineWidth: 2.5, background: null, maxScale: 15, fill: 0.9 }, options);
      const dpr = global.devicePixelRatio || 1;
      const w = canvas.clientWidth || canvas.width, h = canvas.clientHeight || canvas.height;
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
      }
      const ctx = canvas.getContext('2d');
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      if (o.background) { ctx.fillStyle = o.background; ctx.fillRect(0, 0, w, h); }
      paint(ctx, o.strokes || this.strokes, w, h, o);
    }

    /**
     * The ink as an image (black on white, thick lines, fitted): ready for handwriting recognition.
     * @param {{ strokes?: Array, width?: number, height?: number, lineWidth?: number, type?: string, quality?: number }} options
     */
    toDataURL(options = {}) {
      const o = Object.assign({ width: 500, height: 800, lineWidth: 15, type: 'image/jpeg', quality: 0.8 }, options);
      const canvas = document.createElement('canvas');
      canvas.width = o.width; canvas.height = o.height;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, o.width, o.height);
      paint(ctx, o.strokes || this.strokes, o.width, o.height, { color: '#000', lineWidth: o.lineWidth, padding: 10, fill: 0.9 });
      return canvas.toDataURL(o.type, o.quality);
    }

    /** The ink as SVG, in millimetres (1 Ncode unit = 2.371 mm), cropped to the ink with a margin. */
    toSVG({ strokes = this.strokes, color = '#000', strokeWidth = 0.4, margin = 5 } = {}) {
      const box = bounds(strokes) || { x: 0, y: 0, width: 0, height: 0 };
      const mm = (v) => +(v / UNITS_PER_MM).toFixed(2);
      const w = mm(box.width) + 2 * margin, h = mm(box.height) + 2 * margin;
      const paths = strokes.filter((s) => s.length && s.tip !== 'eraser').map((s) =>
        '<path d="' + s.map((p, i) => (i ? 'L' : 'M') + (mm(p.x - box.x) + margin) + ' ' + (mm(p.y - box.y) + margin)).join(' ') + '"/>').join('');
      return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}mm" height="${h}mm" viewBox="0 0 ${w} ${h}">` +
        `<g fill="none" stroke="${color}" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round">${paths}</g></svg>`;
    }

    // MARK: Events

    /**
     * Ink: 'point' ({ x, y, force, time, tiltX, tiltY, twist, section, owner, note, page, tip, color }), 'down' (same, first
     * point), 'up' ({ stroke }), 'stroke' (the finished points), 'page' ({ key, section, owner, note, page }), 'change' (strokes),
     * 'hover' ({ x, y, … }), 'dotError'. Pen: 'info', 'settings', 'battery' ({ level, charging }), 'lowBattery', 'powerOff'
     * ({ reason }), 'setup' ({ type }), 'password' ({ retryCount, maxRetry, left, wrong }), 'authorized', 'stats' ({ dots, hz }),
     * 'pause' ({ strokes, page }: no dot for pauseDelay ms, time to run handwriting recognition).
     * Offline: 'offlineStart', 'offlineProgress' ({ percent }). Link: 'discovered', 'status' ({ state: 'permission' | 'scanning' |
     * 'connecting' | 'handshake' | 'password' | 'connected' | 'reconnecting' | 'disconnected' }), 'connect', 'disconnect'. Returns off().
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

  AuraUltraSharpie.SERVICE = SERVICE;
  AuraUltraSharpie.SERVICE_128 = SERVICE_128;
  AuraUltraSharpie.PAIR_SERVICE = PAIR_SERVICE;
  AuraUltraSharpie.WRITE_CHARACTERISTIC = WRITE;
  AuraUltraSharpie.NOTIFY_CHARACTERISTIC = NOTIFY;
  AuraUltraSharpie.NAME_HINTS = NAME_HINTS;
  AuraUltraSharpie.UNITS_PER_MM = UNITS_PER_MM;
  AuraUltraSharpie.LED_COLORS = LED_COLORS;
  AuraUltraSharpie.CMD = CMD;
  /** Seconds left to the user to answer the iOS Bluetooth permission request. */
  AuraUltraSharpie.PERMISSION_TIMEOUT = 60;
  AuraUltraSharpie.HANDSHAKE_DELAY = 700;
  AuraUltraSharpie.STORAGE_KEY = 'AuraUltraSharpie.lastId';
  /** Bluetooth id of the last pen connected on this site, or null. */
  AuraUltraSharpie.rememberedId = () => { try { return localStorage.getItem(AuraUltraSharpie.STORAGE_KEY); } catch (_) { return null; } };
  AuraUltraSharpie.remember = (id) => {
    try { if (id) localStorage.setItem(AuraUltraSharpie.STORAGE_KEY, id); else localStorage.removeItem(AuraUltraSharpie.STORAGE_KEY); } catch (_) {}
  };
  AuraUltraSharpie.REQUEST_TIMEOUT = 5000;
  // Exposed for tests and for the simulator.
  AuraUltraSharpie.encode = encode;
  AuraUltraSharpie.decodePacket = decodePacket;
  AuraUltraSharpie.PacketParser = PacketParser;
  AuraUltraSharpie.DotFilter = DotFilter;
  AuraUltraSharpie.decodeOfflineStrokes = decodeOfflineStrokes;
  global.AuraUltraSharpie = AuraUltraSharpie;
})(window);
