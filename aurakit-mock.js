/*! AuraKit simulator — a fake window.Aura for testing pages on a computer. Never active inside Aura.
 *
 * Load it BEFORE aurakit.js. It does nothing unless the URL contains ?mock=…
 *   ?mock=host    behaves like Aura Browser   (appClip: false)
 *   ?mock=join    behaves like the App Clip    (appClip: true)
 * Open two tabs of the same browser (one host, one join): Aura.peer goes through BroadcastChannel,
 * so the iPhone-to-iPhone link, messages, shared state and rooms work between the tabs.
 * Haptics are logged to the console. Press P to toggle the proximity sensor while it is watched.
 * Flic: Aura.flic.pair() adds a fake button after 1.5 s; once armed, keys 1 / 2 / 3 send single / double / hold
 * (any of them sends down in 'immediate' mode).
 * Volume buttons: press + (or =) and - while they are watched. Status bar, rotation lock and edge swipes are logged.
 * Contact card: Aura.contact.add() shows a simple card (name, company, phone, e-mail) with a button to download the .vcf.
 * Glass buttons (experimental): drawn as CSS glass, outlined in pink, where Aura would put the native ones.
 * Bluetooth LE: "Mock Sensor", with a counter notifying every second (service FFE0, characteristic FFE1),
 * "60BP-MOCK", a Nova pen that writes a random number on a new sheet every few seconds (devices/aura-nova.js),
 * "Neosmartpen_M1-MOCK", a Super Ultra Sharpie (NeoLAB smartpen, devices/aura-ultrasharpie.js) that writes a number on a new page every 5 s and keeps
 *   two notebooks offline (&sharpie=locked: protected by the password 1234),
 * "MA_Pouce_M0CK01", a PLB thumb button (devices/aura-plb.js): hold B to press its button,
 * "MysterBox" (devices/aura-mysterbox.js), with its screen and buttons in a panel (&mysterbox=watch for the Watch),
 * "Lumen-ZY-Duo" (devices/aura-lumenduo.js), with its 160 × 80 display and L / R buttons in a panel,
 * "PITATA Remote-M0CK" (devices/aura-pitataremote.js), with its 14 keys and its light in a panel,
 * "PITATA-BOARD-MOCK" (devices/aura-pitataboard.js), a slate that writes a random number every few seconds,
 * "COSMOS Remote (mock)" (devices/aura-cosmo.js), with its keypad, bounces, capture off elsewhere and link drop in a panel,
 * and "Iarvel-M0CK" (devices/aura-iarvel.js), a writing pad that writes a random number every few seconds. */
(function () {
  'use strict';
  if (window.Aura) return;
  var params = new URLSearchParams(location.search);
  var mode = params.get('mock');
  if (!mode) return;
  var appClip = mode === 'join' || mode === 'guest' || mode === 'clip';
  var me = Math.random().toString(36).slice(2, 10);
  var listeners = {};
  var emit = function (name, detail) {
    (listeners[name] || []).slice().forEach(function (f) { try { f(detail); } catch (e) { console.error(e); } });
    window.dispatchEvent(new CustomEvent('aura:' + name, { detail: detail }));
  };
  var ok = function (v) { return new Promise(function (r) { setTimeout(function () { r(v); }, 5); }); };
  var fail = function (msg) { return Promise.reject(new Error(msg)); };
  var log = function () { console.log.apply(console, ['%c[Aura mock]', 'color:#0a84ff'].concat([].slice.call(arguments))); };

  // ---------------------------------------------------------------- peer link over BroadcastChannel
  var bc = new BroadcastChannel('aurakit-mock');
  var role = null, myName = null, hostId = null, myRoom = '';
  var peers = new Map();
  var joinResolve = null;
  var hostingStarted = false;
  var norm = function (v) { return String(v || '').toLowerCase(); };
  var copy = function (kind, data) {
    if (kind === 'binary') return new DataView(new Uint8Array(data).buffer);
    return kind === 'json' ? JSON.parse(JSON.stringify(data)) : data;
  };

  bc.onmessage = function (ev) {
    var m = ev.data;
    if (m.to && m.to !== me) return;
    if (m.type !== 'bye' && norm(m.r) !== myRoom) return;      // other rooms are invisible
    switch (m.type) {
      case 'join-req':
        if (role !== 'host' || !hostingStarted) return;
        bc.postMessage({ type: 'join-ok', from: me, to: m.from, name: myName, r: myRoom });
        if (!peers.has(m.from)) { peers.set(m.from, m.name); emit('peer.connected', { id: m.from, name: m.name }); }
        break;
      case 'join-ok':
        if (role !== 'guest' || !joinResolve) return;
        hostId = m.from; peers.set(m.from, m.name);
        emit('peer.connected', { id: m.from, name: m.name });
        joinResolve({ id: m.from, name: m.name, room: myRoom || null, role: 'guest' });
        joinResolve = null;
        break;
      case 'msg':
        if (!peers.has(m.from)) return;
        emit('peer.message', { from: m.from, kind: m.kind, data: copy(m.kind, m.data) });
        break;
      case 'bye':
        if (peers.delete(m.from)) { if (m.from === hostId) hostId = null; emit('peer.disconnected', { id: m.from }); }
        break;
    }
  };
  window.addEventListener('pagehide', function () { bc.postMessage({ type: 'bye', from: me }); });

  // ---------------------------------------------------------------- proximity (key P)
  var proxOn = false, near = false;
  window.addEventListener('keydown', function (e) {
    if (!proxOn || (e.key !== 'p' && e.key !== 'P') || /input|textarea/i.test((e.target && e.target.tagName) || '')) return;
    near = !near;
    log('proximity', near ? 'near' : 'far');
    emit('proximity', { near: near });
  });

  // ---------------------------------------------------------------- status bar, rotation, volume buttons (+ / -)
  var bar = { hidden: appClip, transparent: true };
  var lockedOrientation = null;
  var currentOrientation = function () {
    return window.matchMedia && window.matchMedia('(orientation: landscape)').matches ? 'landscapeRight' : 'portrait';
  };
  var ORIENTATIONS = ['portrait', 'landscape', 'landscapeLeft', 'landscapeRight', 'current'];
  var volumeOn = false, volume = 0.5;
  window.addEventListener('keydown', function (e) {
    if (!volumeOn || /input|textarea/i.test((e.target && e.target.tagName) || '')) return;
    var button = e.key === '+' || e.key === '=' ? 'up' : e.key === '-' ? 'down' : null;
    if (!button) return;
    log('volume button', button);
    emit('volumeButton', { button: button, volume: volume });
  });

  // ---------------------------------------------------------------- glass buttons, drawn in CSS where Aura puts native ones
  var glassLayer = null, glassEls = {};
  var glassBox = function (id) {
    if (!glassLayer) {
      glassLayer = document.createElement('div');
      glassLayer.style.cssText = 'position:absolute;left:0;top:0;width:0;height:0;z-index:2147483646';
      document.documentElement.appendChild(glassLayer);
    }
    var b = glassEls[id];
    if (!b) {
      b = glassEls[id] = document.createElement('button');
      b.type = 'button';
      b.addEventListener('click', function (e) { e.stopPropagation(); log('glass tap', id); emit('glass.tap', { id: id }); });
      glassLayer.appendChild(b);
    }
    return b;
  };
  var glassPlace = function (b, f) {
    b.style.position = f.fixed ? 'fixed' : 'absolute';
    b.style.left = (f.x || 0) + 'px'; b.style.top = (f.y || 0) + 'px';
    b.style.width = Math.max(f.width || 0, 1) + 'px'; b.style.height = Math.max(f.height || 0, 1) + 'px';
    if (typeof f.hidden === 'boolean') b.style.display = f.hidden ? 'none' : 'flex';
  };

  // ---------------------------------------------------------------- Flic (keys 1 / 2 / 3)
  var flicState = { started: false, restored: false, bluetooth: 'poweredOn', scanning: false, scanStatus: 'idle',
    armed: false, mode: 'gestures', lastError: null, buttons: [] };
  var flicCopy = function () { return JSON.parse(JSON.stringify(flicState)); };
  var flicChanged = function () { emit('flic.state', flicCopy()); return ok(flicCopy()); };
  var flicPairTimer = null;
  window.addEventListener('keydown', function (e) {
    var gesture = { 1: 'single', 2: 'double', 3: 'hold' }[e.key];
    if (!gesture || /input|textarea/i.test((e.target && e.target.tagName) || '')) return;
    if (!flicState.armed || !flicState.buttons.length) { log('flic: pair a button and arm reception first'); return; }
    if (flicState.mode === 'immediate') gesture = 'down';
    log('flic', gesture);
    emit('flic.press', { id: Math.random().toString(36).slice(2), buttonID: flicState.buttons[0].id, buttonNumber: 0, gesture: gesture, timestamp: Date.now() });
  });

  // ---------------------------------------------------------------- fake Bluetooth devices
  var DEV = { id: 'MOCK-BLE-0001', name: 'Mock Sensor', rssi: -52 };
  var scanTimer = null, notifyTimer = null, counter = 0, connected = false, lastWrite = 'hello';
  var matches = function (o) {
    o = o || {};
    if (o.name && o.name !== DEV.name) return false;
    if (o.namePrefix && DEV.name.indexOf(o.namePrefix) !== 0) return false;
    if (o.services && o.services.length && o.services.map(function (s) { return String(s).toUpperCase(); }).indexOf('FFE0') < 0) return false;
    return true;
  };

  // A Nova pen (Ophaya 60BP): writes a random number on a new sheet every few seconds, with real binary frames.
  var NOVA = { id: 'MOCK-NOVA-0001', name: '60BP-MOCK', rssi: -48 };
  var NOVA_SERVICE = '69400001-B5A3-F393-E0A9-E50E24DCCA99', NOVA_NOTIFY = '69400003-B5A3-F393-E0A9-E50E24DCCA99';
  var nova = { connected: false, timer: null, stream: [], idleUntil: 0, page: 0x00012340 };
  var novaMatches = function (o) {
    o = o || {};
    if (o.name && o.name !== NOVA.name) return false;
    if (o.namePrefix && NOVA.name.indexOf(o.namePrefix) !== 0) return false;
    if (o.services && o.services.length && o.services.map(function (s) { return String(s).toUpperCase(); }).indexOf(NOVA_SERVICE) < 0) return false;
    return true;
  };
  var arc = function (cx, cy, rx, ry, a0, a1, n) {
    var pts = [];
    for (var i = 0; i <= n; i++) { var a = (a0 + (a1 - a0) * i / n) * Math.PI / 180; pts.push([cx + rx * Math.cos(a), cy + ry * Math.sin(a)]); }
    return pts;
  };
  // Digits in a 1 × 1 box (y down), one stroke each.
  var DIGITS = [
    arc(0.5, 0.5, 0.4, 0.5, -90, 270, 24),
    [[0.3, 0.2], [0.55, 0], [0.55, 1]],
    arc(0.5, 0.28, 0.38, 0.28, -170, 30, 12).concat([[0.1, 1], [0.9, 1]]),
    arc(0.48, 0.26, 0.36, 0.26, -160, 90, 12).concat(arc(0.48, 0.74, 0.4, 0.26, -90, 160, 12)),
    [[0.65, 1], [0.65, 0], [0.05, 0.7], [0.95, 0.7]],
    [[0.85, 0], [0.2, 0], [0.15, 0.45]].concat(arc(0.5, 0.68, 0.4, 0.32, -150, 150, 14)),
    [[0.75, 0], [0.3, 0.35], [0.12, 0.7]].concat(arc(0.5, 0.72, 0.38, 0.28, 180, 540, 24)),
    [[0.05, 0], [0.95, 0], [0.35, 1]],
    arc(0.5, 0.25, 0.3, 0.25, 90, 450, 20).concat(arc(0.5, 0.75, 0.4, 0.25, -90, 270, 24)),
    arc(0.5, 0.3, 0.38, 0.3, 0, 360, 24).concat([[0.88, 0.3], [0.8, 1]]),
  ];
  // FF FE | 03 01 | 00 0A | rawX rawY pageRaw force | CRC (ignored) | FF FD
  var novaFrame = function (x, y, page, force) {
    var rawX = x == null ? 0 : (0x8000 | (x & 0x1FFF));
    var pg = page >>> 0;
    return [0xFF, 0xFE, 0x03, 0x01, 0x00, 0x0A, rawX >> 8, rawX & 255, (y >> 8) & 0x3F, y & 255,
      pg >>> 24, (pg >> 16) & 255, (pg >> 8) & 255, pg & 255, (force >> 8) & 3, force & 255, 0, 0, 0xFF, 0xFD];
  };
  var novaWrite = function () {
    var n = 1 + Math.floor(Math.random() * 99), text = String(n), bytesOut = [];
    nova.page = (nova.page + 0x100) >>> 0;
    log('Nova pen writes', n, 'on page', nova.page.toString(16));
    var ox = 1500 + Math.round(Math.random() * 300), oy = 2000 + Math.round(Math.random() * 300), H = 236, W = 150;
    text.split('').forEach(function (ch, i) {
      var pts = DIGITS[+ch].map(function (p) { return [ox + i * 210 + p[0] * W, oy + p[1] * H]; });
      for (var k = 1; k < pts.length; k++) {
        var a = pts[k - 1], b = pts[k], steps = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / 7));
        for (var j = k === 1 ? 0 : 1; j <= steps; j++) {
          var x = Math.round(a[0] + (b[0] - a[0]) * j / steps + Math.random() * 2), y = Math.round(a[1] + (b[1] - a[1]) * j / steps + Math.random() * 2);
          bytesOut.push.apply(bytesOut, novaFrame(x, y, nova.page, 350 + Math.round(Math.random() * 300)));
        }
      }
      for (var s = 0; s < 7; s++) bytesOut.push.apply(bytesOut, novaFrame(null, 0, 0xFFFFFFF8, 0));   // tip up: sentinels
    });
    nova.stream = bytesOut;
  };
  var novaStart = function () {
    clearInterval(nova.timer);
    nova.stream = []; nova.idleUntil = Date.now() + 800;
    nova.timer = setInterval(function () {
      if (!nova.stream.length) {
        if (Date.now() < nova.idleUntil) return;
        novaWrite();
        nova.idleUntil = Date.now() + 1e9;
      }
      // 10 to 30 bytes per notification: frames arrive whole, split or two at a time, as on the iPhone.
      var chunk = nova.stream.splice(0, 10 + Math.floor(Math.random() * 21));
      emit('bluetooth.notification', { id: NOVA.id, service: NOVA_SERVICE, characteristic: NOVA_NOTIFY, value: new DataView(Uint8Array.from(chunk).buffer) });
      if (!nova.stream.length) nova.idleUntil = Date.now() + 4000;
    }, 30);
  };
  var novaStop = function () { clearInterval(nova.timer); nova.timer = null; nova.stream = []; };

  // A Super Ultra Sharpie, the NeoLAB smartpen (devices/aura-ultrasharpie.js): speaks NeoLAB protocol 2.0 (handshake, password, settings,
  // live dots with a wild dot for the filter, offline notebooks). &sharpie=locked: protected by the password 1234.
  var NEO = { id: 'MOCK-SHARPIE-0001', name: 'Neosmartpen_M1-MOCK', rssi: -50 };
  var NEO_SERVICE = '19F1', NEO_WRITE = '2BA0', NEO_NOTIFY = '2BA1', NEO_128 = '4F99F138-9D53-5BFA-9E50-B147491AFE68';
  var neoLocked = /[?&]sharpie=locked\b/.test(location.search);
  var neo = {
    connected: false, notifying: false, ready: false, out: [], timer: null, writeAt: 0, rx: [], esc: false, inside: false,
    pin: neoLocked ? '1234' : null, retry: 0, maxRetry: 10, page: 1, count: 0, battery: 87, charging: false,
    autoOff: 20, cap: 1, autoOn: 1, beep: 1, hover: 0, offlineSave: 1, fsr: 0, name: 'Neosmartpen_M1-MOCK', sending: null,
    offline: null
  };
  var neoKey = function (u) { var s = String(u || '').toUpperCase(), m = /^0000([0-9A-F]{4})-0000-1000-8000-00805F9B34FB$/.exec(s); return m ? m[1] : s; };
  var neoMatches = function (o) {
    o = o || {};
    if (o.name && o.name !== NEO.name) return false;
    if (o.namePrefix && NEO.name.indexOf(o.namePrefix) !== 0) return false;
    if (o.services && o.services.length && !o.services.some(function (s) { var k = neoKey(s); return k === NEO_SERVICE || k === '19F0' || k === NEO_128; })) return false;
    return true;
  };
  var le16 = function (v) { return [v & 255, (v >>> 8) & 255]; };
  var le32 = function (v) { return [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255]; };
  var le64 = function (v) { return le32(v % 4294967296).concat(le32(Math.floor(v / 4294967296))); };
  var fixedText = function (s, n) { var a = new Array(n).fill(0); new TextEncoder().encode(s).slice(0, n).forEach(function (b, i) { a[i] = b; }); return a; };
  var neoFrame = function (cmd, payload, err) {
    var body = [cmd].concat(err == null ? [] : [err], le16(payload.length), payload), out = [0xC0];
    body.forEach(function (b) { if (b === 0xC0 || b === 0xC1 || b === 0x7D) out.push(0x7D, b ^ 0x20); else out.push(b); });
    out.push(0xC1);
    return out;
  };
  var neoSend = function (cmd, payload, err) { neo.out.push.apply(neo.out, neoFrame(cmd, payload || [], err)); };
  var neoAnswer = function (cmd, payload, err) { neoSend(cmd, payload, err || 0); };
  var neoPump = function () {
    clearInterval(neo.timer);
    neo.timer = setInterval(function () {
      if (neo.out.length && neo.notifying) {
        var chunk = neo.out.splice(0, 20);   // the pen's notifications are 20 bytes before the MTU grows
        emit('bluetooth.notification', { id: NEO.id, service: NEO_SERVICE, characteristic: NEO_NOTIFY, value: new DataView(Uint8Array.from(chunk).buffer) });
      } else if (neo.ready && !neo.sending && Date.now() > neo.writeAt) {
        neoWrite();
        neo.writeAt = Date.now() + 5000;
      }
    }, 12);
  };
  var neoSettings = function () {
    var d = [neo.pin ? 1 : 0, neo.maxRetry, neo.retry].concat(le64(Date.now()), le16(neo.autoOff), le16(1023),
      [12, neo.cap, neo.autoOn, neo.beep, neo.hover, (neo.charging ? 0x80 : 0) | neo.battery, neo.offlineSave, neo.fsr, 0, 1],
      fixedText(neo.name, 16), [0, 0, 0]);
    while (d.length < 64) d.push(0);
    return d;
  };
  // Digit strokes (DIGITS, 1 × 1 box) → dots every ~0.3 Ncode unit, one stroke per digit.
  var neoDigits = function (textValue, ox, oy) {
    var strokes = [];
    String(textValue).split('').forEach(function (ch, i) {
      var pts = DIGITS[+ch].map(function (p) { return [ox + i * 9 + p[0] * 6.5, oy + p[1] * 10]; }), dots = [];
      for (var k = 1; k < pts.length; k++) {
        var a = pts[k - 1], b = pts[k], steps = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.3));
        for (var j = k === 1 ? 0 : 1; j <= steps; j++) {
          dots.push({ x: a[0] + (b[0] - a[0]) * j / steps + Math.random() * 0.05, y: a[1] + (b[1] - a[1]) * j / steps + Math.random() * 0.05, force: 300 + Math.round(Math.random() * 400) });
        }
      }
      strokes.push(dots);
    });
    return strokes;
  };
  var neoDot = function (d, withCount) {
    var x = Math.max(0, d.x), y = Math.max(0, d.y), fx = Math.round((x % 1) * 100) % 100, fy = Math.round((y % 1) * 100) % 100;
    return (withCount ? [neo.count++ & 255] : []).concat([d.dt == null ? 8 : d.dt], le16(d.force), le16(Math.floor(x)), le16(Math.floor(y)), [fx, fy, 90, 90], le16(0));
  };
  var NEO_SECTION = 3, NEO_OWNER = 27, NEO_NOTE = 603;
  var neoWrite = function () {
    var n = 1 + Math.floor(Math.random() * 99);
    neo.page++;
    log('Super Ultra Sharpie writes', n, 'on page', neo.page, '(notebook ' + NEO_SECTION + '.' + NEO_OWNER + '.' + NEO_NOTE + ')');
    neoDigits(n, 20 + Math.random() * 10, 30 + Math.random() * 10).forEach(function (dots, s) {
      neoSend(0x69, [neo.count++ & 255].concat(le64(Date.now()), [0], le32(0xFF000000)));
      neoSend(0x6B, [neo.count++ & 255].concat(le32(((NEO_SECTION << 24) | NEO_OWNER) >>> 0), le32(NEO_NOTE), le32(neo.page)));
      dots.forEach(function (d, i) {
        neoSend(0x6C, neoDot(d, true));
        if (s === 0 && i === 12) neoSend(0x6C, neoDot({ x: d.x + 40, y: d.y + 40, force: d.force }, true));   // a wild dot: the filter drops it
      });
      neoSend(0x6A, [neo.count++ & 255].concat(le64(Date.now()), le16(dots.length), le16(0), le16(0), le16(0), le16(0)));
    });
  };
  // Two notebooks stored "offline" in the pen, as if written while no phone was connected.
  var neoOfflineInit = function () {
    var t = Date.now() - 3600 * 1000;
    neo.offline = [
      { section: NEO_SECTION, owner: NEO_OWNER, note: NEO_NOTE, pages: { 1: neoDigits('2026', 15, 20), 2: neoDigits('7', 30, 40) }, t: t },
      { section: NEO_SECTION, owner: NEO_OWNER, note: 610, pages: { 5: neoDigits('42', 25, 25) }, t: t + 600000 },
    ];
  };
  neoOfflineInit();
  var neoStrokeBytes = function (book, pageList) {
    var out = [], count = 0, t = book.t;
    Object.keys(book.pages).forEach(function (p) {
      if (pageList.length && pageList.indexOf(+p) < 0) return;
      book.pages[p].forEach(function (dots) {
        var down = t, body = [];
        dots.forEach(function (d) {
          var b = neoDot({ x: d.x, y: d.y, force: d.force, dt: 10 }, false).concat([0, 0]);
          b.push(b.reduce(function (s, v) { return s + v; }, 0) & 255);
          body.push.apply(body, b);
          t += 10;
        });
        out.push.apply(out, le32(+p).concat(le64(down), le64(t), [0], le32(0xFF000000), le16(dots.length), body));
        count++;
        t += 400;
      });
    });
    return { bytes: out, count: count };
  };
  var deflate = function (bytes) {
    var stream = new Blob([Uint8Array.from(bytes)]).stream().pipeThrough(new CompressionStream('deflate'));
    return new Response(stream).arrayBuffer().then(function (b) { return Array.from(new Uint8Array(b)); });
  };
  var neoOffline = function (p) {
    var option = p[0], zip = p[1] && typeof CompressionStream === 'function', so = (p[2] | (p[3] << 8) | (p[4] << 16) | (p[5] << 24)) >>> 0;
    var note = (p[6] | (p[7] << 8) | (p[8] << 16) | (p[9] << 24)) >>> 0, pageCount = p[10] | (p[11] << 8), pages = [];
    for (var i = 0; i < pageCount; i++) pages.push((p[14 + i * 4] | (p[15 + i * 4] << 8) | (p[16 + i * 4] << 16) | (p[17 + i * 4] << 24)) >>> 0);
    var book = neo.offline.filter(function (b) { return b.note === note && ((b.section << 24) | b.owner) >>> 0 === so >>> 0; })[0];
    if (!book) return neoAnswer(0xA3, [], 1);
    // One packet per stroke, so the transfer has a start, a middle and an end.
    var groups = [];
    Object.keys(book.pages).forEach(function (pg) {
      if (pages.length && pages.indexOf(+pg) < 0) return;
      book.pages[pg].forEach(function (dots) { var one = {}; one[pg] = [dots]; groups.push(neoStrokeBytes({ pages: one, t: book.t }, [])); });
    });
    var total = groups.reduce(function (s, g) { return s + g.bytes.length; }, 0);
    neoAnswer(0xA3, le32(groups.length).concat(le32(total), [zip ? 1 : 0]));
    if (!groups.length) return;
    log('Super Ultra Sharpie: sends notebook', note, '(' + groups.length + ' strokes' + (zip ? ', compressed)' : ')'));
    neo.sending = { groups: groups, index: 0, zip: zip, so: so, note: note, book: book, remove: option === 1, pages: pages };
    neoOfflineNext();
  };
  var neoOfflineNext = function () {
    var s = neo.sending, g = s.groups[s.index];
    var position = s.index === 0 ? 0 : s.index === s.groups.length - 1 ? 2 : 1;
    if (s.groups.length === 1) position = 2;
    (s.zip ? deflate(g.bytes) : Promise.resolve(g.bytes)).then(function (data) {
      neoSend(0x24, le16(s.index).concat([s.zip ? 1 : 0], le16(g.bytes.length), le16(s.zip ? data.length : 0), [position],
        le32(s.so), le32(s.note), le16(g.count), data));
    });
  };
  var neoCommand = function (b) {
    var cmd = b[0], ack = cmd === 0xA4, at = ack ? 2 : 1, len = b[at] | (b[at + 1] << 8), p = b.slice(at + 2, at + 2 + len);
    var u32At = function (i) { return (p[i] | (p[i + 1] << 8) | (p[i + 2] << 16) | (p[i + 3] << 24)) >>> 0; };
    if (cmd !== 0xA4) log('Super Ultra Sharpie request 0x' + cmd.toString(16));
    if (cmd === 0x01) {
      var v = fixedText('NWP-F51', 16).concat(fixedText('1.10.0', 16), fixedText('2.22', 8), fixedText('Mock Sharpie', 16), le16(1), [0x9c, 0x7b, 0xd2, 0x01, 0x02, 0x03], [0, 0, 0, 0, 0, 1]);
      neoAnswer(0x81, v);
    } else if (cmd === 0x04) neoAnswer(0x84, neoSettings());
    else if (cmd === 0x02) {
      var pin = new TextDecoder().decode(Uint8Array.from(p.filter(function (x) { return x; })));
      if (!neo.pin || pin === neo.pin) { neo.retry = 0; neoAnswer(0x82, [1, 0, neo.maxRetry]); }
      else if (++neo.retry >= neo.maxRetry) { neo.pin = null; neo.retry = 0; neoOfflineInit(); neo.offline = []; neoAnswer(0x82, [2, neo.maxRetry, neo.maxRetry]); }
      else { log('Super Ultra Sharpie: wrong password (' + neo.retry + '/' + neo.maxRetry + ')' + (neoLocked ? ' — the mock password is 1234' : '')); neoAnswer(0x82, [0, neo.retry, neo.maxRetry]); }
    } else if (cmd === 0x03) {
      var dec = function (from) { return new TextDecoder().decode(Uint8Array.from(p.slice(from, from + 16).filter(function (x) { return x; }))); };
      if ((neo.pin || '0000') === dec(1)) { neo.pin = dec(17) === '0000' ? null : dec(17); neo.retry = 0; neoAnswer(0x83, [0, neo.maxRetry]); }
      else { neo.retry++; neoAnswer(0x83, [neo.retry, neo.maxRetry], 1); }
    } else if (cmd === 0x05) {
      var type = p[0];
      if (type === 2) neo.autoOff = p[1] | (p[2] << 8);
      else if (type === 3) neo.cap = p[1]; else if (type === 4) neo.autoOn = p[1]; else if (type === 5) neo.beep = p[1];
      else if (type === 6) neo.hover = p[1]; else if (type === 7) neo.offlineSave = p[1]; else if (type === 9) neo.fsr = p[1];
      else if (type === 12) neo.name = new TextDecoder().decode(Uint8Array.from(p.slice(2, 2 + p[1])));
      else if (type === 8) log('Super Ultra Sharpie LED colour #' + [p[4], p[3], p[2]].map(function (x) { return (x < 16 ? '0' : '') + x.toString(16); }).join(''));
      if (type === 13) neoAnswer(0x85, [type, 1], 1);   // an FSR pen: no FSC sensitivity
      else neoAnswer(0x85, [type, 0]);
    } else if (cmd === 0x11) {
      neoAnswer(0x91, []);
      neo.ready = true; neo.writeAt = Date.now() + 1500;
      log('Super Ultra Sharpie ready: it writes a number on a new page every 5 s');
    } else if (cmd === 0x07) { var si = [1, 0, 0, 0, 0].concat(le32(0)); while (si.length < 128) si.push(0); neoAnswer(0x87, si); }
    else if (cmd === 0x06) neoAnswer(0x86, [1, 0]);
    else if (cmd === 0x21) {
      var list = neo.offline.filter(function (bk) { return u32At(0) === 0xFFFFFFFF || ((bk.section << 24) | bk.owner) >>> 0 === u32At(0); });
      var entries = list.map(function (bk) { return le32(((bk.section << 24) | bk.owner) >>> 0).concat(le32(bk.note)); });
      neoAnswer(0xA1, le16(list.length).concat([].concat.apply([], entries)));
    } else if (cmd === 0x22) {
      var bk = neo.offline.filter(function (x) { return x.note === u32At(4); })[0], pgs = bk ? Object.keys(bk.pages).map(Number) : [];
      neoAnswer(0xA2, le32(u32At(0)).concat(le32(u32At(4)), le16(pgs.length), [].concat.apply([], pgs.map(le32))));
    } else if (cmd === 0x23) neoOffline(p);
    else if (cmd === 0xA4) {
      var s = neo.sending;
      if (!s) return;
      var more = p[2] === 1 && s.index < s.groups.length - 1;
      if (more) { s.index++; neoOfflineNext(); return; }
      if (s.remove) neo.offline = neo.offline.filter(function (x) { return x !== s.book; });
      neo.sending = null;
      log('Super Ultra Sharpie: offline transfer finished' + (s.remove ? ', notebook erased' : ''));
    } else if (cmd === 0x25) {
      var cnt = p[4], ids = [];
      for (var i = 0; i < cnt; i++) ids.push(u32At(5 + i * 4));
      neo.offline = neo.offline.filter(function (x) { return ids.indexOf(x.note) < 0; });
      neoAnswer(0xA5, [cnt].concat.apply([cnt], ids.map(le32)));
    } else if (cmd === 0x27) {
      var b2 = neo.offline.filter(function (x) { return x.note === u32At(4); })[0], c2 = p[8], removed = [];
      for (var k = 0; k < c2; k++) { var pg = u32At(9 + k * 4); if (b2) delete b2.pages[pg]; removed.push(pg); }
      if (b2 && !Object.keys(b2.pages).length) neo.offline = neo.offline.filter(function (x) { return x !== b2; });
      neoAnswer(0xA7, [c2].concat.apply([c2], removed.map(le32)));
    }
  };
  var neoReceive = function (bytes) {
    for (var i = 0; i < bytes.length; i++) {
      var x = bytes[i];
      if (x === 0xC0) { neo.rx = []; neo.esc = false; neo.inside = true; }
      else if (x === 0xC1) { if (neo.inside && neo.rx.length >= 3) neoCommand(neo.rx); neo.rx = []; neo.inside = false; }
      else if (!neo.inside) continue;
      else if (x === 0x7D) neo.esc = true;
      else if (neo.esc) { neo.rx.push(x ^ 0x20); neo.esc = false; }
      else neo.rx.push(x);
    }
  };
  var neoReset = function () { neo.connected = neo.notifying = neo.ready = false; neo.sending = null; neo.out = []; neo.rx = []; clearInterval(neo.timer); };

  // A PLB (Marc-Antoine's thumb button, Nordic UART): answers its text commands; hold B to press the button.
  var PLB = { id: 'MOCK-PLB-0001', name: 'MA_Pouce_M0CK01', rssi: -45 };
  var NUS = '6E400001-B5A3-F393-E0A9-E50E24DCCA9E', NUS_TX = '6E400003-B5A3-F393-E0A9-E50E24DCCA9E';
  var plb = { connected: false, notifying: false, rx: '', autoOff: 3600, light: 0, longTimer: null, down: false };
  var plbNotify = function (text) {
    if (!plb.notifying) return;
    var data = new TextEncoder().encode(text);
    // 20-byte notifications, as with the default MTU.
    for (var i = 0; i < data.length; i += 20) {
      emit('bluetooth.notification', { id: PLB.id, service: NUS, characteristic: NUS_TX, value: new DataView(data.slice(i, i + 20).buffer) });
    }
  };
  var plbAnswer = function (text) { setTimeout(function () { plbNotify(text + '\r\nOK\r\n'); }, 30); };
  var plbCommand = function (line) {
    var c = line.toUpperCase(), v;
    if (!c) return;
    log('PLB command', line);
    if (c === 'GET_VER') plbAnswer('V=010 Aug 24 2025 12:00:00');
    else if (c === 'GET_ADD') plbAnswer('ADD=C0DE4D0C4B01');
    else if (c.indexOf('GET_BATT=') === 0) plbAnswer('Batt=' + (2980 + Math.round(Math.random() * 60)));
    else if (c === 'GETCFG_X') {
      var a = plb.autoOff, cfg = [0x04, 0x00, 0x55, 0xAA, a & 255, (a >> 8) & 255, (a >> 16) & 255, (a >>> 24) & 255, 9, 255, 255, 255, 255, 255, 255, 0];
      plbAnswer(cfg.map(function (x) { return (x < 16 ? '0' : '') + x.toString(16).toUpperCase(); }).join(''));
    }
    else if (c.indexOf('TMROFF=') === 0) {
      if (c.slice(7) !== '?') plb.autoOff = Math.max(60, parseInt(c.slice(7), 10) || 0);
      plbAnswer('TimeBeforeOff=' + plb.autoOff);
    } else if (c.indexOf('LAMPPWM=') === 0) {
      v = parseInt(c.slice(8), 10) || 0;
      plb.light = v > 0 && v <= 100 ? v : 0;
      log('PLB light', plb.light ? plb.light + ' %' : 'off');
      plbAnswer('LAMPPWM=' + v);
    } else if (c === 'FACT_RESET') { plb.autoOff = 3600; plbAnswer('Factory reset'); }
    else if (c === 'PWROFF' || c === 'RESTART') {
      setTimeout(function () { plb.connected = plb.notifying = false; emit('bluetooth.disconnected', { id: PLB.id }); }, 100);
    }
  };
  window.addEventListener('keydown', function (e) {
    if ((e.key !== 'b' && e.key !== 'B') || e.repeat || !plb.notifying || /input|textarea/i.test((e.target && e.target.tagName) || '')) return;
    plb.down = true;
    plbNotify('+BTN: PUSH');
    plb.longTimer = setTimeout(function () { if (plb.down) plbNotify('+BTN: LONG'); }, 1000);
  });
  window.addEventListener('keyup', function (e) {
    if ((e.key !== 'b' && e.key !== 'B') || !plb.down) return;
    plb.down = false;
    clearTimeout(plb.longTimer);
    plbNotify('+BTN: RELEASE');
  });
  var bytes = function (v) {
    if (typeof v === 'string') return new TextEncoder().encode(v);
    if (v instanceof ArrayBuffer) return new Uint8Array(v);
    if (ArrayBuffer.isView(v)) return new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
    return Uint8Array.from(v || []);
  };

  // Handwritten digits for the slates below: [[x, y], …] strokes, one per digit, sampled every `step` units.
  var inkNumber = function (n, ox, oy, w, h, gap, step) {
    var strokes = [];
    String(n).split('').forEach(function (ch, i) {
      var pts = DIGITS[+ch].map(function (p) { return [ox + i * gap + p[0] * w, oy + p[1] * h]; }), s = [];
      for (var k = 1; k < pts.length; k++) {
        var a = pts[k - 1], b = pts[k], steps = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / step));
        for (var j = k === 1 ? 0 : 1; j <= steps; j++) s.push([Math.round(a[0] + (b[0] - a[0]) * j / steps), Math.round(a[1] + (b[1] - a[1]) * j / steps)]);
      }
      strokes.push(s);
    });
    return strokes;
  };
  var mockPanel = function (id, title, color) {
    var p = document.createElement('div');
    p.id = id;
    p.style.cssText = 'position:fixed;right:8px;bottom:8px;z-index:2147483000;width:168px;padding:6px;border:1px solid ' + color + ';border-radius:14px;background:#111;font:10px system-ui;color:#888';
    p.innerHTML = '<div style="margin:0 2px 4px;display:flex;justify-content:space-between"><span>' + title + '</span><span data-led style="width:10px;height:10px;border-radius:50%;background:#333"></span></div><div data-keys style="display:grid;grid-template-columns:repeat(4,1fr);gap:3px"></div>';
    document.body.appendChild(p);
    return p;
  };

  // A PITATA Remote (devices/aura-pitataremote.js): 14 keys in a panel, light and vibration shown on the panel.
  var PREM = { id: 'MOCK-PITATAREMOTE-0001', name: 'PITATA Remote-M0CK', rssi: -46 };
  var prem = { connected: false, notifying: false, panel: null };
  var PREM_COLORS = { red: '#ff3b30', green: '#30d158', blue: '#0a84ff', yellow: '#ffd60a', violet: '#bf5af2', cyan: '#64d2ff', white: '#fff', off: '#333' };
  var premShow = function () {
    if (prem.panel || !document.body) return;
    var p = prem.panel = mockPanel('aura-mock-pitataremote', 'PITATA Remote (mock)', '#ffd60a');
    ['1', '2', '3', 'a', '4', '5', '6', 'b', '7', '8', '9', 'c', '0', 'd'].forEach(function (k) {
      var b = document.createElement('button');
      b.textContent = k.toUpperCase();
      b.style.cssText = 'padding:5px 0;border:0;border-radius:4px;background:#333;color:#fff;font:11px system-ui';
      b.onclick = function () {
        if (!prem.notifying) return;
        log('PITATA Remote key', k);
        emit('bluetooth.notification', { id: PREM.id, service: 'FFF0', characteristic: 'FFF1', value: new DataView(new TextEncoder().encode('short_' + k).buffer) });
      };
      p.querySelector('[data-keys]').appendChild(b);
    });
  };
  var premHide = function () { if (prem.panel) prem.panel.remove(); prem.panel = null; };
  var premCommand = function (text) {
    var c = text.trim();
    log('PITATA Remote command', c);
    var led = prem.panel && prem.panel.querySelector('[data-led]');
    if (c.indexOf('C_') === 0 && led) led.style.background = PREM_COLORS[c.slice(2)] || '#333';
    if (c.indexOf('V_') === 0 && prem.panel && prem.panel.animate) prem.panel.animate([{ transform: 'translateX(-3px)' }, { transform: 'translateX(3px)' }, { transform: 'none' }], { duration: 60, iterations: c === 'V_long' ? 8 : 2 });
  };

  // A COSMOS Connect Remote (devices/aura-cosmo.js): JSON commands on C05E0002, JSON frames on C05E0003.
  // Its panel: 0–9, A (backspace), B (enter); "≈A" / "≈B" = a bounce (two frames 20 ms apart),
  // "X" = another app switches capture off, "D" = the link drops (the remote comes back 2 s later).
  // As the real firmware may do, a disconnect does NOT switch capture off.
  var COSMO_SERVICE = 'C05E0001-B1AC-4B0C-8F00-C05E00000001', COSMO_COMMAND = 'C05E0002-B1AC-4B0C-8F00-C05E00000001', COSMO_STATUS = 'C05E0003-B1AC-4B0C-8F00-C05E00000001';
  var COSMO = { id: 'MOCK-COSMO-0001', name: 'COSMOS Remote (mock)', rssi: -48 };
  var cosmo = { connected: false, notifying: false, capture: false, available: true, boot: Date.now(), timer: null, panel: null };
  var cosmoWanted = function (o) { return !!(o && o.services && o.services.some(function (s) { return String(s).toUpperCase() === COSMO_SERVICE; })); };
  var cosmoUptime = function () { return Date.now() - cosmo.boot; };
  var cosmoSend = function (obj) {
    if (!cosmo.connected || !cosmo.notifying) return;
    emit('bluetooth.notification', { id: COSMO.id, service: COSMO_SERVICE, characteristic: COSMO_STATUS, value: new DataView(new TextEncoder().encode(JSON.stringify(obj)).buffer) });
  };
  var cosmoStatus = function () { cosmoSend({ v: 1, t: 'status', snapshot: { inputCapture: cosmo.capture, mode: 'stage', battery: 87, fw: 'mock-1.0', clients: 1 } }); };
  var cosmoPress = function (k) {
    var raw = { A: 'backspace', B: 'enter' }[k] || k;
    if (!cosmo.capture) { log('COSMOS Remote tap', raw, '— capture off: the remote handles it itself'); return; }
    cosmoSend({ v: 1, t: 'key', key: raw, ts: cosmoUptime() });
  };
  var cosmoDrop = function () {
    if (!cosmo.connected) return;
    log('COSMOS Remote: link dropped (back in 2 s)');
    cosmo.connected = cosmo.notifying = cosmo.available = false;
    clearInterval(cosmo.timer);
    emit('bluetooth.disconnected', { id: COSMO.id });
    setTimeout(function () { cosmo.available = true; }, 2000);
  };
  var cosmoShow = function () {
    if (cosmo.panel || !document.body) return;
    var p = cosmo.panel = mockPanel('aura-mock-cosmo', 'COSMOS Remote (mock)', '#bf5af2');
    var keys = p.querySelector('[data-keys]');
    keys.style.gridTemplateColumns = 'repeat(3,1fr)';
    [['1'], ['2'], ['3'], ['4'], ['5'], ['6'], ['7'], ['8'], ['9'], ['A'], ['0'], ['B'],
      ['≈A', function () { cosmoPress('A'); setTimeout(function () { cosmoPress('A'); }, 20); }],
      ['≈B', function () { cosmoPress('B'); setTimeout(function () { cosmoPress('B'); }, 20); }],
      ['X', function () { log('COSMOS Remote: another app switches capture off'); cosmo.capture = false; cosmoStatus(); }],
      ['D', cosmoDrop]].forEach(function (k, i) {
      var b = document.createElement('button');
      b.textContent = k[0];
      b.title = { '≈A': 'bounce A', '≈B': 'bounce B', X: 'capture off elsewhere', D: 'link drop' }[k[0]] || '';
      b.style.cssText = 'padding:5px 0;border:0;border-radius:4px;color:#fff;font:11px system-ui;background:' + (i < 12 ? '#333' : '#4a2a5a');
      b.onclick = k[1] || function () { cosmoPress(k[0]); };
      keys.appendChild(b);
    });
  };
  var cosmoHide = function () { if (cosmo.panel) cosmo.panel.remove(); cosmo.panel = null; };
  var cosmoCommand = function (text) {
    log('COSMOS Remote ←', text);
    var m; try { m = JSON.parse(text); } catch (e) { m = null; }
    setTimeout(function () {
      if (!m || m.v !== 1) { cosmoSend({ v: 1, t: 'err', id: m && m.id, code: 'bad_json', msg: 'unreadable' }); return; }
      if (m.op === 'ping') { cosmoSend({ v: 1, t: 'ack', id: m.id, ok: true, data: { uptime: cosmoUptime() } }); return; }
      if (m.op === 'setInputCapture') {
        if (!m.args || typeof m.args.enabled !== 'boolean') { cosmoSend({ v: 1, t: 'err', id: m.id, code: 'bad_args', msg: 'enabled must be a boolean' }); return; }
        cosmo.capture = m.args.enabled;
        cosmoSend({ v: 1, t: 'ack', id: m.id, ok: true });
        setTimeout(cosmoStatus, 60);
        return;
      }
      cosmoSend({ v: 1, t: 'err', id: m.id, code: 'unknown_op', msg: m.op });
    }, 25 + Math.random() * 30);
  };

  // A PITATA board (devices/aura-pitataboard.js): after BLERTMODE, writes a random number every few seconds in 10-byte records.
  var PBRD = { id: 'MOCK-PITATABOARD-0001', name: 'PITATA-BOARD-MOCK', rssi: -49 };
  var pbrd = { connected: false, notifying: false, rt: false, timer: null, stream: [], idleUntil: 0 };
  var pbrdRecord = function (x, y, p, down) {
    return [0, down ? 1 : 0, x & 255, (x >> 8) & 255, y & 255, (y >> 8) & 255, p & 255, (p >> 8) & 255, 0, 0];
  };
  var pbrdWrite = function () {
    var n = 1 + Math.floor(Math.random() * 99), out = [];
    log('PITATA board writes', n);
    // Drawn upright after the driver's quarter turn (x = rawY, y = −rawX): raw x = 20000 − y, raw y = x.
    inkNumber(n, 3000 + Math.random() * 800, 4000 + Math.random() * 800, 1400, 2200, 2000, 60).forEach(function (s) {
      s.forEach(function (pt) { out.push(pbrdRecord(20000 - pt[1], pt[0], 300 + Math.round(Math.random() * 400), true)); });
      var last = s[s.length - 1];
      out.push(pbrdRecord(20000 - last[1], last[0] + 40, 0, false));
    });
    pbrd.stream = out;
  };
  var pbrdStart = function () {
    clearInterval(pbrd.timer);
    pbrd.stream = []; pbrd.idleUntil = Date.now() + 800;
    pbrd.timer = setInterval(function () {
      if (!pbrd.rt || !pbrd.notifying) return;
      if (!pbrd.stream.length) {
        if (Date.now() < pbrd.idleUntil) return;
        pbrdWrite();
      }
      var chunk = [].concat.apply([], pbrd.stream.splice(0, 2));   // two records per notification
      emit('bluetooth.notification', { id: PBRD.id, service: 'FEE1', characteristic: 'FEE4', value: new DataView(Uint8Array.from(chunk).buffer) });
      if (!pbrd.stream.length) pbrd.idleUntil = Date.now() + 4000;
    }, 20);
  };
  var pbrdStop = function () { clearInterval(pbrd.timer); pbrd.timer = null; pbrd.stream = []; pbrd.rt = false; };

  // An Iarvel Pad (devices/aura-iarvel.js): advertises its service, writes a random number every few seconds.
  var IAR_SERVICE = '58570001-B5A3-F393-E0A9-E50E24DCCA9E', IAR_NOTIFY = '58570003-B5A3-F393-E0A9-E50E24DCCA9E';
  var IAR = { id: 'MOCK-IARVEL-0001', name: 'Iarvel-M0CK', rssi: -44 };
  var iar = { connected: false, timer: null, stream: [], idleUntil: 0 };
  var iarFrame = function (points) {
    var b = [0x58, 0x57, 0, 0, 0, 0, 0, 0, 0, 0, points.length];
    points.forEach(function (p) { b.push(p[2] ? 1 : 0, (p[0] >> 8) & 255, p[0] & 255, (p[1] >> 8) & 255, p[1] & 255); });
    return b;
  };
  var iarWrite = function () {
    var n = 1 + Math.floor(Math.random() * 99), frames = [];
    log('Iarvel Pad writes', n);
    inkNumber(n, 6000 + Math.random() * 2000, 12000 + Math.random() * 3000, 4000, 7000, 5600, 180).forEach(function (s) {
      for (var i = 0; i < s.length; i += 6) frames.push(iarFrame(s.slice(i, i + 6).map(function (p) { return [p[0], p[1], 1]; })));
      frames.push(iarFrame([]));   // count 0: pen up
    });
    iar.stream = frames;
  };
  var iarStart = function () {
    clearInterval(iar.timer);
    iar.stream = []; iar.idleUntil = Date.now() + 800;
    iar.timer = setInterval(function () {
      if (!iar.stream.length) {
        if (Date.now() < iar.idleUntil) return;
        iarWrite();
      }
      emit('bluetooth.notification', { id: IAR.id, service: IAR_SERVICE, characteristic: IAR_NOTIFY, value: new DataView(Uint8Array.from(iar.stream.shift()).buffer) });
      if (!iar.stream.length) iar.idleUntil = Date.now() + 4000;
    }, 25);
  };
  var iarStop = function () { clearInterval(iar.timer); iar.timer = null; iar.stream = []; };

  // A MysterBox (devices/aura-mysterbox.js): speaks the binary protocol and draws its screen in a small panel.
  // Click = tap, drag = swipe. &mysterbox=watch simulates the Watch.
  var boxId = function (n) { return '7A1D000' + n + '-3B6E-4F2A-9C4D-2E8F1A5B0C01'; };
  var BOX = { id: 'MOCK-MYSTERBOX-0001', name: 'MysterBox', rssi: -50 };
  var boxWatch = params.get('mysterbox') === 'watch';
  var box = { connected: false, events: false, imu: false, files: {}, upload: null, w: boxWatch ? 410 : 368, h: boxWatch ? 502 : 448,
    volume: 30, light: 100, rot: 0, face: 1, size: 160, color: '#fff', bg: '#000', text: null, image: null, lines: [], line: null,
    pen: { color: '#fff', width: 6 }, panel: null, timer: null, motionTimer: null };
  var boxRGB = function (b, i) { return 'rgb(' + b[i] + ',' + b[i + 1] + ',' + b[i + 2] + ')'; };
  var boxNotify = function (char, data) {
    if (!box.connected) return;
    emit('bluetooth.notification', { id: BOX.id, service: boxId(1), characteristic: boxId(char), value: new DataView(Uint8Array.from(data).buffer) });
  };
  var boxEvent = function (type, x, y, arg) {
    setTimeout(function () { if (box.events) boxNotify(3, [type, x & 255, (x >> 8) & 255, y & 255, (y >> 8) & 255, arg || 0]); }, 15);
  };
  var boxCRC = function (b) {
    var c = -1;
    for (var i = 0; i < b.length; i++) { c ^= b[i]; for (var k = 0; k < 8; k++) c = (c >>> 1) ^ (0xEDB88320 & -(c & 1)); }
    return (c ^ -1) >>> 0;
  };
  var boxDraw = function () {
    if (!box.panel) return;
    var screen = box.panel.querySelector('canvas'), g = screen.getContext('2d');
    screen.style.opacity = 0.2 + box.light / 125;
    g.fillStyle = box.bg; g.fillRect(0, 0, box.w, box.h);
    if (box.image) g.drawImage(box.image, (box.w - box.image.width) / 2, (box.h - box.image.height) / 2);
    g.lineCap = g.lineJoin = 'round';
    box.lines.forEach(function (l) {
      g.strokeStyle = l.color; g.lineWidth = l.width; g.beginPath();
      l.points.forEach(function (p, i) { if (i) g.lineTo(p[0], p[1]); else { g.moveTo(p[0], p[1]); g.lineTo(p[0], p[1]); } });
      g.stroke();
    });
    if (!box.text || !box.text.value) return;
    var turned = box.rot % 2, width = (turned ? box.h : box.w) - 20, height = (turned ? box.w : box.h) - 20;
    var lines, size = box.text.size;
    for (; size > 10; size -= 2) {
      g.font = size + 'px system-ui, sans-serif'; lines = [];
      box.text.value.split('\n').forEach(function (part) {
        var line = '';
        part.split(' ').forEach(function (word) {
          var next = line ? line + ' ' + word : word;
          if (line && g.measureText(next).width > width) { lines.push(line); line = word; } else line = next;
        });
        lines.push(line);
      });
      if (lines.length * size * 1.15 <= height && lines.every(function (l) { return g.measureText(l).width <= width; })) break;
    }
    g.save(); g.translate(box.w / 2, box.h / 2); g.rotate(box.rot * Math.PI / 2);
    g.fillStyle = box.text.color; g.textAlign = 'center'; g.textBaseline = 'middle';
    (lines || []).forEach(function (l, i) { g.fillText(l, 0, (i - (lines.length - 1) / 2) * size * 1.15); });
    g.restore();
  };
  var boxShow = function () {
    if (box.panel || !document.body) return;
    var p = box.panel = document.createElement('div');
    p.id = 'aura-mock-mysterbox';
    p.style.cssText = 'position:fixed;right:8px;bottom:8px;z-index:2147483000;width:140px;padding:6px;border:1px solid #ff2d92;border-radius:14px;background:#111';
    p.innerHTML = '<canvas width="' + box.w + '" height="' + box.h + '" style="display:block;width:100%;border-radius:9px;touch-action:none"></canvas><div style="display:flex;gap:3px;margin-top:5px"></div>';
    var screen = p.querySelector('canvas'), start = null;
    var at = function (e) {
      var r = screen.getBoundingClientRect();
      return [Math.max(0, Math.round((e.clientX - r.left) * box.w / r.width)), Math.max(0, Math.round((e.clientY - r.top) * box.h / r.height))];
    };
    screen.onpointerdown = function (e) { start = at(e); boxEvent(1, start[0], start[1]); };
    screen.onpointerup = function (e) {
      if (!start) return;
      var q = at(e), dx = q[0] - start[0], dy = q[1] - start[1];
      boxEvent(2, q[0], q[1]);
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 30) boxEvent(3, q[0], q[1]);
      else boxEvent(5, q[0], q[1], Math.abs(dx) > Math.abs(dy) ? (dx < 0 ? 3 : 4) : (dy < 0 ? 1 : 2));
      start = null;
    };
    [['BOOT', function () { boxEvent(6, 120, 0, 1); }], ['PWR', function () { boxEvent(6, 120, 0, 2); }],
      ['Shake', function () { boxEvent(0x21, 0, 0, 25); }], ['Turn', function () { box.face = box.face % 6 + 1; boxEvent(0x20, 0, 0, box.face); }]
    ].forEach(function (item) {
      var b = document.createElement('button');
      b.textContent = item[0]; b.onclick = item[1];
      b.style.cssText = 'flex:1;min-width:0;padding:4px 0;border:0;border-radius:4px;background:#333;color:#fff;font:9px system-ui';
      p.lastChild.appendChild(b);
    });
    document.body.appendChild(p);
    boxDraw();
  };
  var boxReset = function () {
    box.connected = box.events = box.imu = false;
    box.upload = null;
    clearInterval(box.motionTimer);
  };
  var boxCommand = function (b) {
    var op = b[0], args = b.slice(1), str = function (from) { return new TextDecoder().decode(Uint8Array.from(b.slice(from))); };
    var u16 = function (i) { return b[i] | (b[i + 1] << 8); };
    var u32 = function (i) { return (u16(i) | (u16(i + 2) << 16)) >>> 0; };
    var clear = function () { box.bg = '#000'; box.text = box.image = box.line = null; box.lines = []; };
    var soundEnd = function (code) { setTimeout(function () { boxEvent(0x23, 0, 0, code); }, 200); };
    if (op >= 0x20) box.text = { value: str(0), size: box.size, color: box.color };
    else if (op === 0x01) box.text = { value: str(1), size: box.size, color: box.color };
    else if (op === 0x11) box.text = { value: str(5), size: b[1], color: boxRGB(b, 2) };
    else if (op === 0x02) clear();
    else if (op === 0x03) box.light = b[1];
    else if (op === 0x04) { clear(); box.bg = boxRGB(b, 1); }
    else if (op === 0x05) box.size = b[1] || 160;
    else if (op === 0x06) box.color = boxRGB(b, 1);
    else if (op === 0x0F) box.rot = b[1];
    else if (op === 0x0B) box.volume = b[1];
    else if (op === 0x07 || op === 0x08 || op === 0x0E) soundEnd(0);
    else if (op === 0x09) soundEnd(box.files[str(1)] ? 0 : 4);
    else if (op === 0x0D) { clear(); box.text = { value: b[1] ? 'mode ' + b[1] : '', size: 60, color: '#0af' }; }
    else if (op === 0x1E) box.text = { value: 'card ' + args.join(' / '), size: 60, color: '#0af' };
    else if (op === 0x12) { box.pen = { color: boxRGB(b, 1), width: b[4] }; box.line = null; }
    else if (op === 0x13) {
      if (!box.line) box.lines.push(box.line = { color: box.pen.color, width: box.pen.width, points: [] });
      for (var i = 1; i + 3 < b.length; i += 4) box.line.points.push([u16(i) << 16 >> 16, u16(i + 2) << 16 >> 16]);
    } else if (op === 0x14) box.line = null;
    else if (op === 0x15) { box.lines = []; box.line = null; }
    else if (op === 0x16) {
      clearInterval(box.motionTimer);
      if (b[1]) box.motionTimer = setInterval(function () {
        if (box.imu) boxNotify(6, [0, 0, 0, 0, 0xE8, 3, 0, 0, 0, 0, 0, 0, box.face]);
      }, 1000 / Math.min(100, b[1]));
    } else if (op === 0x17) boxEvent(0x22, 4012, 7, 87);
    else if (op === 0x18) box.upload = { size: u32(1), name: str(5), data: [] };
    else if (op === 0x19) {
      var up = box.upload, code = 0;
      box.upload = null;
      if (!up) code = 7;
      else if (up.data.length !== up.size) code = 2;
      else if (b.length >= 5 && boxCRC(up.data) !== u32(1)) code = 3;
      else if (!/^[\w.-]{1,48}$/.test(up.name)) code = 6;
      else box.files[up.name] = Uint8Array.from(up.data);
      var got = up ? up.data.length : 0;
      boxEvent(0x10, got & 65535, Math.floor(got / 65536), code);
    } else if (op === 0x1A || op === 0x1D) {
      var file = box.files[str(1)];
      boxEvent(0x11, 0, 0, file ? 0 : 4);
      if (file && op === 0x1A && window.createImageBitmap) createImageBitmap(new Blob([file])).then(function (im) { box.image = im; boxDraw(); }, function () {});
    } else if (op === 0x1B) delete box.files[str(1)];
    else if (op === 0x1C) box.image = null;
    if (op !== 0x13) log('MysterBox command', '0x' + op.toString(16), args.slice(0, 24).join(' '));
    clearTimeout(box.timer);
    box.timer = setTimeout(boxDraw, 10);
  };
  var boxStatus = function () {
    return 'MysterBox 0.11.1 sd=0 root=/flash/mb imu=1 face=' + box.face + ' bat=87% 4012mV chg usb audio=1 vol=' + box.volume + ' rot=' + box.rot +
      ' board=' + (boxWatch ? 'amoled206' : 'amoled18') + ' res=' + box.w + 'x' + box.h + ' motor=' + (boxWatch ? 1 : 0) + ' heap=6981k';
  };
  var boxBusy = {};             // like the native bridge: one operation at a time per characteristic
  var boxOp = function (kind, c, run) {
    if (!box.connected) return fail('Aura: device is not connected.');
    var key = kind + String(c).toUpperCase();
    if (boxBusy[key]) return fail('Aura: a Bluetooth operation of this kind is already in progress.');
    boxBusy[key] = true;
    return ok().then(function () { delete boxBusy[key]; return run(String(c).toUpperCase()); });
  };
  var boxWrite = function (c, data, o) {
    var b = Array.from(bytes(data)), char = String(c).toUpperCase();
    if (!box.connected) return fail('Aura: device is not connected.');
    var handle = function () {
      if (char === boxId(5)) { if (box.upload) b.forEach(function (x) { box.upload.data.push(x); }); }
      else if (b.length) boxCommand(b);
    };
    if (o && o.withoutResponse) {
      if (b.length > 182) log('MysterBox: packet dropped, over the MTU (' + b.length + ' bytes)');
      else handle();
      return Promise.resolve();
    }
    return boxOp('write', char, handle);
  };

  // A Lumen Duo (devices/aura-lumenduo.js): 160 × 80 one-bit display drawn in a panel, buttons L / R,
  // battery status every 10 s. Speaks the binary commands and text notifications read from the SDK.
  var LUM = { id: 'MOCK-LUMENDUO-0001', name: 'Lumen-ZY-Duo', rssi: -47 };
  var LUM_SERVICE = '6E40FF01-B5A3-F393-E0A9-E50E24DCCA9E', LUM_WRITE = '6E40FF02-B5A3-F393-E0A9-E50E24DCCA9E',
    LUM_NOTIFY = '6E40FF03-B5A3-F393-E0A9-E50E24DCCA9E';
  var lum = { connected: false, notifying: false, w: 160, h: 80, pages: {}, colors: {}, shown: 0, light: 90, bar: false,
    charging: false, volts: 4.12, panel: null, timer: null, statusTimer: null, clearArmed: false };
  var lumPage = function (p) { return lum.pages[p] || (lum.pages[p] = new Uint8Array(lum.w / 8 * lum.h)); };
  var lumRGB = function (c) {    // RGB565 → [r, g, b]
    return [Math.round((c >> 11) * 255 / 31), Math.round(((c >> 5) & 63) * 255 / 63), Math.round((c & 31) * 255 / 31)];
  };
  var lumNotify = function (text) {
    if (!lum.notifying) return;
    emit('bluetooth.notification', { id: LUM.id, service: LUM_SERVICE, characteristic: LUM_NOTIFY, value: new DataView(new TextEncoder().encode(text).buffer) });
  };
  var lumStatus = function () {   // 11 characters: state, 000, P + digit, V + volts × 100, 0
    lumNotify((lum.charging ? '1' : '0') + '000P5V' + Math.round(lum.volts * 100) + '0');
  };
  var lumDraw = function () {
    if (!lum.panel) return;
    var screen = lum.panel.querySelector('canvas'), g = screen.getContext('2d');
    var bits = lumPage(lum.shown), c = lum.colors[lum.shown] || { bg: [0, 0, 0], fg: [255, 255, 255] }, img = g.createImageData(lum.w, lum.h);
    var bg = c.bg, fg = c.fg;
    for (var y = 0; y < lum.h; y++) for (var x = 0; x < lum.w; x++) {
      var on = bits[y * lum.w / 8 + (x >> 3)] & (1 << (x & 7)), col = on ? fg : bg, i = (y * lum.w + x) * 4;
      img.data[i] = col[0]; img.data[i + 1] = col[1]; img.data[i + 2] = col[2]; img.data[i + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    if (lum.bar) {
      g.fillStyle = 'rgba(0,0,0,.6)'; g.fillRect(0, 0, lum.w, 11);
      g.fillStyle = '#aaa'; g.font = '9px system-ui'; g.textBaseline = 'top';
      g.fillText(new Date().toTimeString().slice(0, 5), 3, 1);
      g.fillText(Math.round(Math.max(0, Math.min(1, (lum.volts - 3.5) / 0.65)) * 100) + '%', lum.w - 26, 1);
    }
    screen.style.opacity = 0.25 + lum.light / 133;
  };
  var lumShow = function () {
    if (lum.panel || !document.body) return;
    var p = lum.panel = document.createElement('div');
    p.id = 'aura-mock-lumenduo';
    p.style.cssText = 'position:fixed;left:8px;bottom:8px;z-index:2147483000;width:252px;padding:6px;border:1px solid #ff2d92;border-radius:14px;background:#111;font:10px system-ui;color:#888';
    p.innerHTML = '<div style="margin:0 2px 4px">Lumen Duo (mock)</div><canvas width="' + lum.w + '" height="' + lum.h + '" style="display:block;width:100%;image-rendering:pixelated;border-radius:6px;background:#000"></canvas><div style="display:flex;gap:3px;margin-top:5px"></div>';
    [['L', '0K0'], ['L×2', '1K0'], ['R', '0K1'], ['R×2', '1K1'], ['R long', '2K1'],
      ['Charge', function (b) { lum.charging = !lum.charging; b.style.background = lum.charging ? '#0a84ff' : '#333'; lumStatus(); }]
    ].forEach(function (item) {
      var b = document.createElement('button');
      b.textContent = item[0];
      b.onclick = typeof item[1] === 'function' ? function () { item[1](b); } : function () { log('Lumen Duo button', item[1]); lumNotify(item[1]); };
      b.style.cssText = 'flex:1;min-width:0;padding:4px 0;border:0;border-radius:4px;background:#333;color:#fff;font:9px system-ui';
      p.lastChild.appendChild(b);
    });
    document.body.appendChild(p);
    lumDraw();
  };
  var lumReset = function () { lum.connected = lum.notifying = false; clearInterval(lum.statusTimer); };
  var lumCommand = function (b) {
    var op = b[0], page = b[1] || 0;
    if (op === 0xAE) {
      var rows = lumPage(page), at = b[3] * lum.w / 8;
      for (var i = 4; i < b.length && at + i - 4 < rows.length; i++) rows[at + i - 4] = b[i];
    } else if (op === 0xE0) lum.shown = page;
    else if (op === 0xF2) lum.colors[page] = { bg: lumRGB((b[2] << 8) | b[3]), fg: lumRGB((b[4] << 8) | b[5]) };
    else if (op === 0x5A && b[1] === 0xA5) lum.clearArmed = true;
    else if (op === 0xAA && lum.clearArmed) { lum.clearArmed = false; lum.pages = {}; }
    else if (op === 0xBB) lum.light = b[1];
    else if (op === 0xE3) {
      if (lum.panel && lum.panel.animate) lum.panel.animate([{ transform: 'translateX(-3px)' }, { transform: 'translateX(3px)' }, { transform: 'none' }], { duration: 60 + b[1] * 2, iterations: 2 });
    } else if (op === 0xFB) lum.bar = !lum.bar;
    else if (op === 0xFF) setTimeout(function () { lumNotify('ZY_DUO096-V1.0.3'); }, 40);
    if (op !== 0xAE) log('Lumen Duo command', '0x' + op.toString(16), Array.from(b.slice(1, 8)).join(' '));
    clearTimeout(lum.timer);
    lum.timer = setTimeout(lumDraw, 10);
  };

  // Simulates iOS killing the app: the peer leaves and the page is replaced by a notice.
  var crash = function (why) {
    log((why || 'peer.join timeout overflow') + ': the app is killed (simulated)');
    bc.postMessage({ type: 'bye', from: me });
    peers.clear(); role = null; joinResolve = null; hostId = null;
    setTimeout(function () {
      document.title = 'Aura (closed)';
      document.body.innerHTML = '<p style="font:16px -apple-system,system-ui,sans-serif;text-align:center;margin-top:40vh;color:#888">' +
        (appClip ? 'App Clip closed' : 'Aura Browser closed') + ' (simulator)</p>';
    }, 50);
    return new Promise(function () {});
  };

  // Aura.contact : une fiche simple à la place de la fiche native, avec le .vcf à télécharger.
  var showContact = function (text) {
    var unfolded = text.replace(/\r?\n[ \t]/g, '');
    var field = function (name) {
      return unfolded.split(/\r?\n/).filter(function (l) { return l.toUpperCase().indexOf(name + ':') === 0 || l.toUpperCase().indexOf(name + ';') === 0; })
        .map(function (l) { return l.slice(l.indexOf(':') + 1).replace(/\\n/gi, '\n').replace(/\\(.)/g, '$1'); });
    };
    var old = document.getElementById('aura-mock-contact');
    if (old) old.remove();
    var box = document.createElement('div');
    box.id = 'aura-mock-contact';
    box.style.cssText = 'position:fixed;inset:0;z-index:2147483647;display:flex;align-items:flex-end;justify-content:center;background:rgba(0,0,0,.45);font:15px -apple-system,system-ui,sans-serif';
    var sheet = document.createElement('div');
    sheet.style.cssText = 'width:min(420px,100%);background:#1c1c1e;color:#fff;border-radius:14px 14px 0 0;padding:18px 18px 24px;box-sizing:border-box;text-align:center';
    var photo = field('PHOTO')[0];
    var add = function (tag, txt, css) { var el = document.createElement(tag); el.textContent = txt; el.style.cssText = css || ''; sheet.appendChild(el); return el; };
    add('div', '[Aura mock] contact card', 'color:#8e8e93;font-size:12px;margin-bottom:10px');
    if (photo) { var img = document.createElement('img'); img.src = 'data:image/jpeg;base64,' + photo; img.style.cssText = 'width:72px;height:72px;border-radius:50%;object-fit:cover'; sheet.appendChild(img); }
    add('div', field('FN')[0] || '', 'font-size:22px;font-weight:600;margin:6px 0 2px');
    var org = [field('TITLE')[0], field('ORG')[0]].filter(Boolean).join(' · ');
    if (org) add('div', org, 'color:#8e8e93');
    field('TEL').concat(field('EMAIL'), field('URL')).forEach(function (v) { add('div', v, 'color:#0a84ff;margin-top:6px'); });
    var buttons = document.createElement('div');
    buttons.style.cssText = 'display:flex;gap:10px;margin-top:16px';
    var btn = function (label, fn) {
      var b = document.createElement('button');
      b.textContent = label; b.onclick = fn;
      b.style.cssText = 'flex:1;border:0;border-radius:10px;padding:12px;font:inherit;font-weight:600;background:#2c2c2e;color:#0a84ff;cursor:pointer';
      buttons.appendChild(b);
    };
    btn('Download .vcf', function () {
      var a = document.createElement('a');
      a.href = 'data:text/vcard;charset=utf-8,' + encodeURIComponent(text);
      a.download = ((field('FN')[0] || 'contact').replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'contact') + '.vcf';
      document.body.appendChild(a); a.click(); a.remove();
    });
    btn('Close', function () { box.remove(); });
    sheet.appendChild(buttons);
    box.appendChild(sheet);
    box.addEventListener('click', function (e) { if (e.target === box) box.remove(); });
    document.body.appendChild(box);
  };

  // ---------------------------------------------------------------- photo library (read), key N = new photo
  // A fake library drawn on demand. ?photos=limited | denied | notDetermined sets the authorization
  // (default: notDetermined until requestAccess(), then authorized; the answer is kept in localStorage).
  var photoLib = (function () {
    var KEY = 'aurakit.mock.photos';
    var forced = params.get('photos');
    var status = forced || localStorage.getItem(KEY) || 'notDetermined';
    var COLORS = ['#c0392b', '#2980b9', '#27ae60', '#8e44ad', '#d35400', '#16a085', '#f39c12', '#2c3e50', '#e84393', '#00b894'];
    var DAY = 86400000;
    var assets = [];
    var now = Date.now();
    for (var i = 0; i < 120; i++) {
      var video = i % 17 === 5;
      var land = i % 6 === 0;
      assets.push({ id: 'MOCK-PH-' + (1000 + i) + '/L0/001', type: video ? 'video' : 'image', subtype: i % 11 === 3 ? ['screenshot'] : [],
        date: now - (120 - i) * 5.3 * DAY - (i * 3571000 % DAY), width: land ? 4032 : 3024, height: land ? 3024 : 4032,
        duration: video ? 4 + (i % 9) : 0, favorite: i % 13 === 0, n: i + 1 });
    }
    assets.forEach(function (a) { a.modified = a.date; });
    var granted = function () { return status === 'authorized' || status === 'limited'; };
    var visible = function () { return status === 'limited' ? assets.filter(function (a) { return a.n % 4 === 0; }) : assets; };
    var find = function (id) { return visible().filter(function (a) { return a.id === id; })[0]; };
    var noAccess = function () { return fail('Aura: no access to the photo library (' + status + ').'); };
    var paint = function (a, w, h) {
      var c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h));
      var g = c.getContext('2d');
      var grad = g.createLinearGradient(0, 0, c.width, c.height);
      grad.addColorStop(0, COLORS[a.n % COLORS.length]); grad.addColorStop(1, COLORS[(a.n * 7 + 3) % COLORS.length]);
      g.fillStyle = grad; g.fillRect(0, 0, c.width, c.height);
      g.fillStyle = 'rgba(255,255,255,.9)'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.font = 'bold ' + Math.round(Math.min(c.width, c.height) * 0.32) + 'px sans-serif';
      g.fillText(String(a.n), c.width / 2, c.height / 2);
      g.font = Math.round(Math.min(c.width, c.height) * 0.06) + 'px sans-serif';
      g.fillText(new Date(a.date).toLocaleDateString(), c.width / 2, c.height * 0.8);
      if (a.type === 'video') { g.font = Math.round(Math.min(c.width, c.height) * 0.1) + 'px sans-serif'; g.fillText('▶', c.width / 2, c.height * 0.22); }
      return c;
    };
    var jpeg = function (c, q) {
      var url = c.toDataURL('image/jpeg', q || 0.8);
      return { data: url.slice(url.indexOf(',') + 1), type: 'image/jpeg', width: c.width, height: c.height };
    };
    var fit = function (a, size, cover) {
      var s = cover ? size / Math.min(a.width, a.height) : (size ? Math.min(1, size / Math.max(a.width, a.height)) : 1);
      return { w: a.width * s, h: a.height * s };
    };
    window.addEventListener('keydown', function (e) {
      if ((e.key !== 'n' && e.key !== 'N') || /input|textarea/i.test((e.target && e.target.tagName) || '')) return;
      var n = assets.length + 1;
      var a = { id: 'MOCK-PH-' + (1000 + n) + '/L0/001', type: 'image', subtype: [], date: Date.now(), modified: Date.now(),
        width: 3024, height: 4032, duration: 0, favorite: false, n: n };
      if (status === 'limited') a.n = Math.ceil(n / 4) * 4;
      assets.push(a);
      log('photos: new photo #' + a.n + ' taken');
      emit('photos.change', { inserted: [a.id], removed: [], changed: [] });
    });
    return {
      authorization: function () { return ok({ status: status }); },
      requestAccess: function () {
        if (status === 'notDetermined') {
          status = 'authorized';
          localStorage.setItem(KEY, status);
          log('photos: access granted (add ?photos=limited or ?photos=denied to test the other answers)');
          setTimeout(function () { emit('photos.change', { inserted: [], removed: [], changed: [] }); }, 10);
        }
        return ok({ status: status });
      },
      chooseMore: function () { log('photos: limited picker (nothing to choose in the simulator)'); return ok({ status: status }); },
      list: function (o) {
        if (!granted()) return noAccess();
        o = o || {};
        var all = visible().filter(function (a) {
          if (o.media && o.media !== 'all' && a.type !== o.media) return false;
          return o.since == null || a.modified > o.since;
        }).slice().sort(function (x, y) { return o.sort === 'modified' ? x.modified - y.modified : x.date - y.date; });
        var offset = Math.max(0, o.offset || 0), limit = Math.min(2000, Math.max(1, o.limit || 500));
        var items = all.slice(offset, offset + limit).map(function (a) {
          return { id: a.id, type: a.type, subtype: a.subtype, date: a.date, modified: a.modified, width: a.width, height: a.height,
            duration: a.duration, favorite: a.favorite, name: o.names ? 'IMG_' + (1000 + a.n) + (a.type === 'video' ? '.MOV' : '.HEIC') : null };
        });
        return ok({ total: all.length, items: items });
      },
      thumbnail: function (id, o) {
        if (!granted()) return noAccess();
        var a = find(id);
        if (!a) return fail('Aura: photo ' + id + ' not found.');
        var s = fit(a, (o && o.size) || 360, true);
        return ok(jpeg(paint(a, s.w, s.h), o && o.quality));
      },
      get: function (id, o) {
        if (!granted()) return noAccess();
        var a = find(id);
        if (!a) return fail('Aura: photo ' + id + ' not found.');
        var s = fit(a, o && o.maxSize != null ? o.maxSize : 2048, false);
        if (!o || !o.maxSize) s = fit(a, 2048, false);          // the simulator never draws full 12 MP images
        return ok(Object.assign(jpeg(paint(a, s.w, s.h), o && o.quality), { name: 'IMG_' + (1000 + a.n) + '.JPG' }));
      },
      video: function (id) {
        if (!granted()) return noAccess();
        var a = find(id);
        if (!a || a.type !== 'video') return fail('Aura: video ' + id + ' not found.');
        if (!window.MediaRecorder) return fail('Aura mock: MediaRecorder is needed to make a fake video.');
        var c = paint(a, 360, 480), g = c.getContext('2d');
        var stream = c.captureStream(30), rec = new MediaRecorder(stream), chunks = [];
        var t0 = performance.now(), frame;
        (function draw() {
          var t = (performance.now() - t0) / 1000;
          var base = paint(a, 360, 480);
          g.drawImage(base, 0, 0);
          g.fillStyle = '#fff'; g.beginPath(); g.arc(180 + Math.sin(t * 3) * 120, 400, 18, 0, 7); g.fill();
          frame = requestAnimationFrame(draw);
        })();
        return new Promise(function (resolve) {
          rec.ondataavailable = function (e) { if (e.data.size) chunks.push(e.data); };
          rec.onstop = function () {
            cancelAnimationFrame(frame);
            var blob = new Blob(chunks, { type: rec.mimeType || 'video/webm' });
            var r = new FileReader();
            r.onload = function () {
              var s = String(r.result);
              resolve({ data: s.slice(s.indexOf(',') + 1), type: blob.type.split(';')[0], duration: 2, width: 360, height: 480 });
            };
            r.readAsDataURL(blob);
          };
          rec.start();
          setTimeout(function () { rec.stop(); }, 2000);
        });
      },
    };
  })();

  var Aura = {
    __mock: true,
    version: 1,
    capabilities: function () {
      return ok({ version: 1, appClip: appClip, haptics: true, customHaptics: true, bluetooth: true, peer: true, proximity: true, deviceInfo: true,
        statusBar: true, orientationLock: true, systemGestures: true, volumeButtons: true, glass: true, liquidGlass: false, contacts: true, keyboard: true, flic: true, torch: true, share: true, savePhoto: !appClip, photoLibrary: !appClip, quit: true });
    },
    deviceInfo: function () {
      var dark = !!(window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches);
      var mq = function (q) { return !!(window.matchMedia && matchMedia(q).matches); };
      var dpr = window.devicePixelRatio || 1;
      var langs = (navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language || 'en']).slice();
      var resolved = Intl.DateTimeFormat().resolvedOptions();
      var h12 = new Intl.DateTimeFormat(undefined, { hour: 'numeric' }).resolvedOptions().hour12;
      return ok({
        userId: appClip ? 'MOCK-TAG-ID' : 'MOCK-USER-ID', vendorId: 'MOCK-' + me, model: 'Simulator', systemName: 'Web', systemVersion: '1', appClip: appClip,
        modelIdentifier: 'Mock1,1', modelName: 'Simulator', idiom: 'phone',
        screen: {
          width: screen.width, height: screen.height,
          nativeWidth: Math.round(Math.min(screen.width, screen.height) * dpr), nativeHeight: Math.round(Math.max(screen.width, screen.height) * dpr),
          scale: dpr, maxFrameRate: 60, safeArea: { top: 0, left: 0, bottom: 0, right: 0 },
          orientation: screen.width > screen.height ? 'landscapeLeft' : 'portrait'
        },
        appearance: {
          colorScheme: dark ? 'dark' : 'light', contentSize: 'l', boldText: false,
          reduceMotion: mq('(prefers-reduced-motion: reduce)'), reduceTransparency: mq('(prefers-reduced-transparency: reduce)'),
          increaseContrast: mq('(prefers-contrast: more)'), voiceOver: false, invertColors: mq('(inverted-colors: inverted)')
        },
        locale: {
          languages: langs, language: langs[0].split('-')[0], region: langs[0].split('-')[1] || null, currency: null,
          timeZone: resolved.timeZone, hourCycle: h12 ? '12h' : '24h', measurementSystem: 'metric', firstWeekday: 'monday'
        }
      });
    },
    haptic: function (type, options) { log('haptic', type, options || ''); return ok(); },
    prepareHaptics: function () { return ok(); },
    on: function (name, fn) { (listeners[name] = listeners[name] || []).push(fn); return function () { Aura.off(name, fn); }; },
    off: function (name, fn) { listeners[name] = (listeners[name] || []).filter(function (f) { return f !== fn; }); },
    // Aura.keyboard : pas de barre native ici (journalisée) ; la hauteur vient de visualViewport
    // (clavier virtuel d'un téléphone ou d'une tablette), --aura-keyboard-height est tenu à jour.
    keyboard: (function () {
      var state = { visible: false, height: 0, accessoryHeight: 0, duration: 0.25 };
      var watching = false, toolbarItems = null;
      var css = function () {
        var root = document.documentElement;
        root.style.setProperty('--aura-keyboard-height', state.height + 'px');
        root.style.setProperty('--aura-keyboard-duration', state.duration + 's');
        root.classList.toggle('aura-keyboard-visible', state.visible);
      };
      var measure = function () {
        var vv = window.visualViewport;
        if (!watching || !vv) return;
        var height = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
        if (height < 80) height = 0;                       // barres du navigateur, pas un clavier
        if (height === state.height) return;
        var was = state.visible;
        state = { visible: height > 0, height: height, accessoryHeight: toolbarItems ? 64 : 0, duration: 0.25 };
        css();
        if (state.visible !== was) emit(state.visible ? 'keyboard.show' : 'keyboard.hide', state);
        emit('keyboard.change', state);
      };
      if (window.visualViewport) window.visualViewport.addEventListener('resize', measure);
      return {
        watch: function () { watching = true; css(); measure(); return ok(state); },
        unwatch: function () { watching = false; return ok(); },
        state: function () { return ok(state); },
        hide: function () { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); return ok(); },
        set: function (o) { log('keyboard.set', o || {}); return ok({ accessory: (o && o.accessory) || 'default', dismissMode: (o && o.dismissMode) || 'none' }); },
        toolbar: function (o) {
          o = Array.isArray(o) ? { items: o } : (o || {});
          toolbarItems = o.items || [];
          log('keyboard toolbar (call Aura._mockTap(id) to simulate a tap)', toolbarItems);
          return ok({ accessory: 'toolbar', dismissMode: 'none' });
        },
        update: function (id, changes) { log('keyboard toolbar update', id, changes || {}); return ok(); },
        reset: function () { toolbarItems = null; return ok(); },
      };
    })(),
    _mockTap: function (id) { emit('keyboard.toolbar.tap', { id: String(id) }); },
    flic: {
      start: function () {
        if (!flicState.started) {
          flicState.started = true;
          setTimeout(function () { flicState.restored = true; flicChanged(); }, 300);
        }
        return ok(flicCopy());
      },
      state: function () { return ok(flicCopy()); },
      pair: function () {
        if (!flicState.restored) { flicState.lastError = 'Wait for the restore and turn Bluetooth on.'; return ok(flicCopy()); }
        flicState.scanning = true; flicState.scanStatus = 'searching'; flicState.lastError = null;
        clearTimeout(flicPairTimer);
        flicPairTimer = setTimeout(function () {
          var n = flicState.buttons.length + 1;
          flicState.buttons.push({ id: 'MOCK-FLIC-' + n, name: 'Flic ' + n, ready: true, state: 'connected', batteryVoltage: 3.0 });
          flicState.scanning = false; flicState.scanStatus = 'completed';
          log('flic: paired "Flic ' + n + '" — arm reception, then press 1 / 2 / 3');
          flicChanged();
        }, 1500);
        return flicChanged();
      },
      cancelPairing: function () {
        clearTimeout(flicPairTimer);
        flicState.scanning = false; flicState.scanStatus = 'failed'; flicState.lastError = 'Pairing cancelled.';
        return flicChanged();
      },
      arm: function (value) { flicState.armed = value !== false; return flicChanged(); },
      mode: function (value) {
        if (value !== 'gestures' && value !== 'immediate') return fail("Aura: flic.mode must be 'gestures' or 'immediate'.");
        flicState.mode = value; return flicChanged();
      },
      connect: function () { return flicChanged(); },
      disconnect: function () { return flicChanged(); },
      forget: function (id) {
        flicState.buttons = flicState.buttons.filter(function (b) { return b.id !== id; });
        return flicChanged();
      },
    },
    // Same as the native bridge: a division by zero kills the app (simulated).
    quit: function (o) {
      if (!appClip && !(o && o.browser)) return Promise.reject(new Error('Aura: quit() closes the App Clip only (pass { browser: true } to close Aura Browser).'));
      return crash('division by zero');
    },
    share: function (o) {
      o = o || {};
      var files = o.files || [];
      log('share', { text: o.text, url: o.url, files: files.map(function (f) { return f.name + ' (' + f.type + ', ' + Math.round(f.data.length * 0.75 / 1024) + ' KB)'; }) });
      var hasImage = files.some(function (f) { return /^image\//.test(f.type); });
      var save = hasImage && confirm('[Aura mock] Share sheet\n\nOK = Save Image (Photos)\nCancel = close the sheet');
      return ok({ completed: hasImage ? save : true, activity: save ? 'com.apple.UIKit.activity.SaveToCameraRoll' : null, savedToPhotos: save, images: files.filter(function (f) { return /^image\//.test(f.type); }).length });
    },
    // Aura Browser only, like the native bridge: no share sheet, the image goes straight to Photos.
    photos: {
      authorization: function () { return appClip ? fail('Aura: the photo library is not available in the App Clip.') : photoLib.authorization(); },
      requestAccess: function () { return appClip ? fail('Aura: the photo library is not available in the App Clip.') : photoLib.requestAccess(); },
      chooseMore: function () { return photoLib.chooseMore(); },
      list: function (o) { return photoLib.list(o); },
      thumbnail: function (id, o) { return photoLib.thumbnail(id, o); },
      get: function (id, o) { return photoLib.get(id, o); },
      video: function (id, o) { return photoLib.video(id, o); },
      save: function (o) {
        o = o || {};
        if (appClip) return Promise.reject(new Error('Aura: photos.save is not available in the App Clip (use Aura.share and Save Image).'));
        var raw = String(o.data || '');
        var m = /^data:([^;,]*)[^,]*,/.exec(raw);
        var type = String(o.type || (m && m[1]) || '');
        var data = m ? raw.slice(m[0].length) : raw;
        if (!data) return Promise.reject(new Error('Aura: photos.save needs base64 image data.'));
        log('photos.save', (o.name || 'image') + ' (' + type + ', ' + Math.round(data.length * 0.75 / 1024) + ' KB)');
        return ok({ saved: true, type: /^video\//.test(type) ? 'video' : 'image', id: 'mock-' + Date.now() });
      },
    },
    torch: (function () {
      var level = 0;
      var state = function () { return ok({ supported: true, on: level > 0, level: level, available: true }); };
      return {
        set: function (v) {
          v = Number(v); level = isFinite(v) ? Math.min(1, Math.max(0, v)) : 1;
          log('torch ' + (level > 0 ? 'on at ' + Math.round(level * 100) + ' %' : 'off'));
          return state();
        },
        on: function (v) { return this.set(v === undefined ? 1 : v); },
        off: function () { return this.set(0); },
        get: state,
      };
    })(),
    proximity: {
      start: function () { proxOn = true; log('proximity watched — press P to cover / uncover the sensor'); return ok({ supported: true, near: near }); },
      stop: function () { proxOn = false; return ok(); },
    },
    statusBar: {
      set: function (o) {
        o = o || {};
        if (typeof o.hidden === 'boolean') bar.hidden = o.hidden;
        if (typeof o.transparent === 'boolean') bar.transparent = o.transparent;
        log('status bar', bar.hidden ? 'hidden' : 'shown' + (bar.transparent ? ' (transparent)' : ' (opaque)'));
        return ok({ hidden: bar.hidden, transparent: bar.transparent, fullScreen: true });
      },
      show: function (o) { return Aura.statusBar.set(Object.assign({}, o, { hidden: false })); },
      hide: function () { return Aura.statusBar.set({ hidden: true }); },
      get: function () { return ok({ hidden: bar.hidden, transparent: bar.transparent, fullScreen: true }); },
    },
    orientation: {
      lock: function (name) {
        name = name || 'current';
        if (ORIENTATIONS.indexOf(name) < 0) return fail('Aura: unknown orientation "' + name + '".');
        lockedOrientation = name === 'current' ? currentOrientation() : name;
        log('rotation locked:', lockedOrientation);
        return ok({ orientation: currentOrientation(), locked: lockedOrientation });
      },
      unlock: function () { lockedOrientation = null; log('rotation unlocked'); return ok({ orientation: currentOrientation(), locked: null }); },
      get: function () { return ok({ orientation: currentOrientation(), locked: lockedOrientation }); },
    },
    systemGestures: (function () {
      var EDGES = ['top', 'bottom', 'left', 'right'];
      var page = null;
      var state = function () { return ok({ deferred: (page || (appClip ? EDGES : [])).slice(), 'default': page === null }); };
      return {
        defer: function (edges) {
          var out = [];
          var list = [].concat(edges === undefined ? 'all' : edges).map(function (e) { return String(e).toLowerCase(); });
          for (var i = 0; i < list.length; i++) {
            if (list[i] === 'all') out = EDGES.slice();
            else if (list[i] === 'none') continue;
            else if (EDGES.indexOf(list[i]) < 0) return fail("Aura: unknown edge '" + list[i] + "'. Use top, bottom, left, right or all.");
            else if (out.indexOf(list[i]) < 0) out.push(list[i]);
          }
          page = out;
          log('edge swipes deferred on', out.join(', ') || 'no edge');
          return state();
        },
        allow: function () { page = []; log('edge swipes: one swipe runs the iOS gesture'); return state(); },
        reset: function () { page = null; return state(); },
        get: state,
      };
    })(),
    glass: {
      set: function (o) {
        o = o || {};
        if (!o.id) return fail('Aura: missing or invalid glass button id.');
        var b = glassBox(o.id), prominent = /^prominent/.test(o.style || '');
        b.textContent = (o.symbol ? '◆ ' : '') + (o.title || '');
        b.style.cssText += ';display:flex;align-items:center;justify-content:center;box-sizing:border-box;white-space:nowrap;overflow:hidden;margin:0;padding:0 12px;cursor:pointer;' +
          'font:' + (prominent ? '600 ' : '500 ') + (o.fontSize || 17) + 'px -apple-system,system-ui,sans-serif;' +
          'border-radius:' + (o.cornerRadius != null ? o.cornerRadius + 'px' : '999px') + ';' +
          'color:' + (o.color || (prominent ? '#fff' : o.tint || '#fff')) + ';' +
          'background:' + (prominent ? (o.tint || '#0a84ff') : /clear/i.test(o.style || '') ? 'rgba(255,255,255,0.06)' : 'rgba(255,255,255,0.16)') + ';' +
          'border:1px solid rgba(255,255,255,0.35);outline:1px dashed #ff2d95;outline-offset:2px;' +
          '-webkit-backdrop-filter:blur(14px) saturate(1.8);backdrop-filter:blur(14px) saturate(1.8);box-shadow:0 6px 20px rgba(0,0,0,0.3)';
        glassPlace(b, o);
        return ok();
      },
      frames: function (items) { (items || []).forEach(function (f) { if (glassEls[f.id]) glassPlace(glassEls[f.id], f); }); return ok(); },
      remove: function (id) { var b = glassEls[id]; if (b) { b.remove(); delete glassEls[id]; } return ok(); },
      clear: function () { Object.keys(glassEls).forEach(function (id) { glassEls[id].remove(); delete glassEls[id]; }); return ok(); },
    },
    contact: {
      add: function (card) {
        var text = typeof card === 'string' ? card : (window.AuraKit ? window.AuraKit.contact.vcard(card) : '');
        if (!/^\s*BEGIN:VCARD/i.test(text)) return fail('Aura: contact.add needs a vCard string.');
        log('contact card\n' + text);
        showContact(text);
        return ok();
      },
    },
    volumeButtons: {
      start: function (o) {
        volumeOn = true;
        log('volume buttons watched — press + and - (keepVolume: ' + !(o && o.keepVolume === false) + ')');
        return ok({ volume: volume, keepVolume: !(o && o.keepVolume === false) });
      },
      stop: function () { volumeOn = false; return ok(); },
    },
    bluetooth: {
      state: function () { return ok('poweredOn'); },
      requestDevice: function (o) {
        if (cosmoWanted(o)) return cosmo.available ? new Promise(function (r) { setTimeout(function () { r(Object.assign({}, COSMO)); }, 600); })
          : new Promise(function (_, j) { setTimeout(function () { j(new Error('No matching device found.')); }, 2000); });
        return matches(o) ? new Promise(function (r) { setTimeout(function () { r(Object.assign({}, DEV)); }, 400); })
          : new Promise(function (_, j) { setTimeout(function () { j(new Error('No matching device found.')); }, Math.min(((o && o.timeout) || 10) * 1000, 2000)); });
      },
      scan: function (o) {
        clearInterval(scanTimer);
        var found = [DEV, NOVA, NEO, PLB, BOX, LUM, PREM, PBRD, IAR, COSMO].filter(function (d) {
          if (d === COSMO) return cosmo.available && (!(o && o.services && o.services.length) || cosmoWanted(o));
          if (d === PREM || d === PBRD) return !(o && o.services && o.services.length) && (!o || !o.name || o.name === d.name);
          if (d === IAR) return !(o && o.services && o.services.length) || o.services.map(function (s) { return String(s).toUpperCase(); }).indexOf(IAR_SERVICE) >= 0;
          if (d === NEO) return neoMatches(o);
          if (d === LUM) return !o || ((!o.name || o.name === LUM.name) && (!o.namePrefix || LUM.name.indexOf(o.namePrefix) === 0) && !(o.services && o.services.length));
          if (d === BOX) return !o || ((!o.name || o.name === BOX.name) && (!o.namePrefix || BOX.name.indexOf(o.namePrefix) === 0) && !(o.services && o.services.length));
          if (d === PLB) return !(o && o.services && o.services.length) || o.services.map(function (s) { return String(s).toUpperCase(); }).indexOf(NUS) >= 0;
          return d === NOVA ? novaMatches(o) : matches(o);
        });
        if (found.length) scanTimer = setInterval(function () {
          found.forEach(function (d) { emit('bluetooth.discovered', Object.assign({}, d, { rssi: d.rssi - Math.round(Math.random() * 15) })); });
        }, 700);
        return ok();
      },
      stopScan: function () { clearInterval(scanTimer); return ok(); },
      connect: function (id) {
        if (id === LUM.id) {
          lum.connected = true;
          lum.bar = true;           // assumed: shown after power-up, so the SDK's toggle at connection hides it
          lumShow();
          clearInterval(lum.statusTimer);
          lum.statusTimer = setInterval(function () { lum.volts = Math.max(3.6, lum.volts - (lum.charging ? -0.01 : 0.005)); lumStatus(); }, 10000);
          log('Lumen Duo connected: use its panel to press L / R');
          return ok({ id: LUM.id, name: LUM.name, services: [{ uuid: LUM_SERVICE, characteristics: [
            { uuid: LUM_WRITE, properties: ['write', 'writeWithoutResponse'] }, { uuid: LUM_NOTIFY, properties: ['notify'] }] }] });
        }
        if (id === BOX.id) {
          box.connected = true;
          boxShow();
          log('MysterBox connected: use its panel to touch, press, shake or turn it');
          return ok({ id: BOX.id, name: BOX.name, services: [{ uuid: boxId(1), characteristics: [
            { uuid: boxId(2), properties: ['write', 'writeWithoutResponse'] }, { uuid: boxId(3), properties: ['notify'] },
            { uuid: boxId(4), properties: ['read'] }, { uuid: boxId(5), properties: ['writeWithoutResponse'] },
            { uuid: boxId(6), properties: ['notify', 'read'] }] }] });
        }
        if (id === NEO.id) {
          neoReset();
          neo.connected = true;
          neoPump();
          log('Super Ultra Sharpie connected' + (neo.pin ? ' (locked: the password is 1234)' : ''));
          return ok({ id: NEO.id, name: NEO.name, services: [{ uuid: NEO_SERVICE, characteristics: [
            { uuid: NEO_WRITE, properties: ['write', 'writeWithoutResponse'] }, { uuid: NEO_NOTIFY, properties: ['notify'] }] }] });
        }
        if (id === NOVA.id) {
          nova.connected = true;
          return ok({ id: NOVA.id, name: NOVA.name, services: [{ uuid: NOVA_SERVICE, characteristics: [{ uuid: '69400002-B5A3-F393-E0A9-E50E24DCCA99', properties: ['write'] }, { uuid: NOVA_NOTIFY, properties: ['notify'] }] }] });
        }
        if (id === COSMO.id) {
          if (!cosmo.available) return new Promise(function (_, j) { setTimeout(function () { j(new Error('Connection timed out.')); }, 1500); });
          cosmo.connected = true;
          cosmoShow();
          log('COSMOS Remote connected: press its keys in the panel');
          return ok({ id: COSMO.id, name: COSMO.name, services: [{ uuid: COSMO_SERVICE, characteristics: [
            { uuid: COSMO_COMMAND, properties: ['write'] }, { uuid: COSMO_STATUS, properties: ['read', 'notify'] }] }] });
        }
        if (id === PREM.id) {
          prem.connected = true;
          premShow();
          log('PITATA Remote connected: press its keys in the panel');
          return ok({ id: PREM.id, name: PREM.name, services: [{ uuid: 'FFF0', characteristics: [
            { uuid: 'FFF1', properties: ['notify'] }, { uuid: 'FFF2', properties: ['write', 'notify'] }, { uuid: 'FFF3', properties: ['notify'] }] }] });
        }
        if (id === PBRD.id) {
          pbrd.connected = true;
          pbrdStart();
          log('PITATA board connected: it writes a number every few seconds once in real-time mode');
          return ok({ id: PBRD.id, name: PBRD.name, services: [
            { uuid: 'FEE1', characteristics: [{ uuid: 'FEE2', properties: ['write'] }, { uuid: 'FEE3', properties: ['notify'] }, { uuid: 'FEE4', properties: ['notify'] }, { uuid: 'FEE5', properties: ['write', 'notify'] }] },
            { uuid: '180F', characteristics: [{ uuid: '2A19', properties: ['read', 'notify'] }] }] });
        }
        if (id === IAR.id) {
          iar.connected = true;
          return ok({ id: IAR.id, name: IAR.name, services: [{ uuid: IAR_SERVICE, characteristics: [
            { uuid: '58570002-B5A3-F393-E0A9-E50E24DCCA9E', properties: ['writeWithoutResponse'] }, { uuid: IAR_NOTIFY, properties: ['notify'] }] }] });
        }
        if (id === PLB.id) {
          plb.connected = true; plb.light = 0;
          log('PLB connected: hold B to press its button');
          return ok({ id: PLB.id, name: PLB.name, services: [{ uuid: NUS, characteristics: [{ uuid: '6E400002-B5A3-F393-E0A9-E50E24DCCA9E', properties: ['write', 'writeWithoutResponse'] }, { uuid: NUS_TX, properties: ['notify'] }] }] });
        }
        if (id !== DEV.id) return fail('Unknown device.');
        connected = true;
        return ok({ id: DEV.id, name: DEV.name, services: [{ uuid: 'FFE0', characteristics: [{ uuid: 'FFE1', properties: ['read', 'write', 'notify'] }] }] });
      },
      disconnect: function (id) {
        if (id === LUM.id) {
          var wasLum = lum.connected;
          lumReset();
          return ok().then(function () { if (wasLum) emit('bluetooth.disconnected', { id: LUM.id }); });
        }
        if (id === BOX.id) {
          var was = box.connected;
          boxReset();
          return ok().then(function () { if (was) emit('bluetooth.disconnected', { id: BOX.id }); });
        }
        if (id === NEO.id) {
          var wasNeo = neo.connected;
          neoReset();
          return ok().then(function () { if (wasNeo) emit('bluetooth.disconnected', { id: NEO.id }); });
        }
        if (id === NOVA.id) { nova.connected = false; novaStop(); return ok(); }
        if (id === PLB.id) { plb.connected = plb.notifying = false; return ok(); }
        if (id === COSMO.id) {
          cosmo.connected = cosmo.notifying = false; clearInterval(cosmo.timer); cosmoHide();
          log('COSMOS Remote disconnected, capture left', cosmo.capture ? 'ON (!)' : 'off');
          return ok();
        }
        if (id === PREM.id) { var wasPrem = prem.connected; prem.connected = prem.notifying = false; premHide(); return ok().then(function () { if (wasPrem) emit('bluetooth.disconnected', { id: PREM.id }); }); }
        if (id === PBRD.id) { var wasPbrd = pbrd.connected; pbrd.connected = pbrd.notifying = false; pbrdStop(); return ok().then(function () { if (wasPbrd) emit('bluetooth.disconnected', { id: PBRD.id }); }); }
        if (id === IAR.id) { var wasIar = iar.connected; iar.connected = false; iarStop(); return ok().then(function () { if (wasIar) emit('bluetooth.disconnected', { id: IAR.id }); }); }
        connected = false; clearInterval(notifyTimer); return ok();
      },
      read: function (id, s, c) {
        if (id === COSMO.id) return cosmo.connected ? ok(new DataView(new TextEncoder().encode(JSON.stringify({ v: 1, t: 'status', snapshot: { inputCapture: cosmo.capture } })).buffer)) : fail('Not connected.');
        if (id === PBRD.id) return pbrd.connected ? ok(new DataView(Uint8Array.from([76]).buffer)) : fail('Not connected.');
        if (id === BOX.id) return boxOp('read', c, function (char) {
          return new DataView((char === boxId(4) ? new TextEncoder().encode(boxStatus()) : Uint8Array.from([box.face])).buffer);
        });
        return connected ? ok(new DataView(bytes(lastWrite).buffer.slice(0))) : fail('Not connected.');
      },
      write: function (id, s, c, data, o) {
        if (id === BOX.id) return boxWrite(c, data, o);
        if (id === NEO.id) {
          if (!neo.connected) return fail('Aura: device is not connected.');
          if (neoKey(c) === NEO_WRITE) neoReceive(bytes(data));
          return ok();
        }
        if (id === LUM.id) {
          if (!lum.connected) return fail('Aura: device is not connected.');
          var lb = bytes(data);
          if (String(c).toUpperCase() === LUM_WRITE && lb.length) lumCommand(lb);
          return o && o.withoutResponse ? Promise.resolve() : ok();
        }
        if (id === COSMO.id) {
          if (!cosmo.connected) return fail('Not connected.');
          cosmoCommand(new TextDecoder().decode(bytes(data)));
          return ok();
        }
        if (id === PREM.id) {
          if (!prem.connected) return fail('Not connected.');
          premCommand(new TextDecoder().decode(bytes(data)));
          return ok();
        }
        if (id === PBRD.id) {
          if (!pbrd.connected) return fail('Not connected.');
          var cmd = new TextDecoder().decode(bytes(data));
          log('PITATA board command', cmd);
          if (cmd === 'BLERTMODE') {
            pbrd.rt = true;
            setTimeout(function () { emit('bluetooth.notification', { id: PBRD.id, service: 'FEE1', characteristic: 'FEE3', value: new DataView(new TextEncoder().encode('SETOK').buffer) }); }, 30);
          }
          return ok();
        }
        if (id === IAR.id) {
          if (!iar.connected) return fail('Not connected.');
          var ib = bytes(data);
          if (ib[0] === 0x58 && ib[1] === 0x57 && ib[3] === 0x24) log('Iarvel Pad shows', ib[5] + ':' + (ib[6] < 10 ? '0' : '') + ib[6], '(counter ' + ib[4] + ')');
          return Promise.resolve();
        }
        if (id === PLB.id) {
          if (!plb.connected) return fail('Not connected.');
          plb.rx += new TextDecoder().decode(bytes(data));
          var lines = plb.rx.split(/[\r\n]/);
          plb.rx = lines.pop();
          lines.forEach(plbCommand);
          return ok();
        }
        if (!connected) return fail('Not connected.'); lastWrite = new TextDecoder().decode(bytes(data)); log('bluetooth write', lastWrite); return ok(); },
      startNotifications: function (id, service, characteristic) {
        if (id === BOX.id) return boxOp('notify', characteristic, function (char) { box[char === boxId(3) ? 'events' : 'imu'] = true; });
        if (id === LUM.id) {
          if (!lum.connected) return fail('Aura: device is not connected.');
          lum.notifying = true;
          setTimeout(lumStatus, 300);
          return ok();
        }
        if (id === NEO.id) { if (!neo.connected) return fail('Aura: device is not connected.'); neo.notifying = true; return ok(); }
        if (id === NOVA.id) { if (!nova.connected) return fail('Not connected.'); novaStart(); return ok(); }
        if (id === PLB.id) { if (!plb.connected) return fail('Not connected.'); plb.notifying = true; return ok(); }
        if (id === PREM.id) { if (!prem.connected) return fail('Not connected.'); prem.notifying = true; return ok(); }
        if (id === COSMO.id) {
          if (!cosmo.connected) return fail('Not connected.');
          cosmo.notifying = true;
          clearInterval(cosmo.timer);
          cosmo.timer = setInterval(cosmoStatus, 2000);
          setTimeout(cosmoStatus, 100);
          return ok();
        }
        if (id === PBRD.id) { if (!pbrd.connected) return fail('Not connected.'); if (String(characteristic).toUpperCase() === 'FEE4') pbrd.notifying = true; return ok(); }
        if (id === IAR.id) { if (!iar.connected) return fail('Not connected.'); iarStart(); return ok(); }
        if (!connected) return fail('Not connected.');
        clearInterval(notifyTimer);
        notifyTimer = setInterval(function () {
          counter = (counter + 1) % 256;
          emit('bluetooth.notification', { id: DEV.id, service: service, characteristic: characteristic, value: new DataView(Uint8Array.from([counter]).buffer) });
        }, 1000);
        return ok();
      },
      stopNotifications: function (id, service, characteristic) {
        if (id === BOX.id) return boxOp('notify', characteristic, function (char) { box[char === boxId(3) ? 'events' : 'imu'] = false; });
        if (id === PREM.id) { prem.notifying = false; return ok(); }
        if (id === COSMO.id) { cosmo.notifying = false; clearInterval(cosmo.timer); return ok(); }
        if (id === PBRD.id) { pbrd.notifying = false; return ok(); }
        if (id === IAR.id) { iarStop(); return ok(); }
        if (id === NEO.id) neo.notifying = false; else if (id === LUM.id) lum.notifying = false; else if (id === PLB.id) plb.notifying = false; else if (id === NOVA.id) novaStop(); else clearInterval(notifyTimer); return ok(); },
    },
    peer: {
      host: function (o) {
        o = o || {};
        role = 'host'; myName = o.name || null; myRoom = norm(o.room); hostingStarted = true;
        return ok({ room: myRoom || null, role: 'host' });
      },
      join: function (o) {
        o = o || {};
        // Same overflow as the native bridge: a timeout too large for Int64 nanoseconds kills the app.
        if (typeof o.timeout === 'number' && !(o.timeout * 1e9 < 9223372036854775807)) return crash();
        return new Promise(function (resolve, reject) {
          role = 'guest'; myName = o.name || null; myRoom = norm(o.room); joinResolve = resolve;
          var timeout = (o.timeout || 30) * 1000, t0 = Date.now();
          (function tick() {
            if (!joinResolve) return;
            if (Date.now() - t0 > timeout) { joinResolve = null; reject(new Error('Aura: no device is hosting this room nearby.')); return; }
            bc.postMessage({ type: 'join-req', from: me, name: myName, r: myRoom });
            setTimeout(tick, 500);
          })();
        });
      },
      send: function (data, o) {
        o = o || {};
        if (!peers.size) return fail('Aura: not connected.');
        var kind = typeof data === 'string' ? 'text' : (data instanceof ArrayBuffer || ArrayBuffer.isView(data)) ? 'binary' : 'json';
        var payload = kind === 'binary' ? Array.from(bytes(data)) : kind === 'json' ? JSON.parse(JSON.stringify(data === undefined ? null : data)) : data;
        var size = kind === 'json' ? new TextEncoder().encode(JSON.stringify(payload)).length : kind === 'text' ? new TextEncoder().encode(data).length : payload.length;
        if (size > 65536) return fail('Aura: message too large (64 KB max).');
        bc.postMessage({ type: 'msg', from: me, to: o.to || (role === 'guest' ? hostId : null), kind: kind, data: payload, r: myRoom });
        return ok();
      },
      peers: function () { return ok(Array.from(peers, function (p) { return { id: p[0], name: p[1] }; })); },
      leave: function () {
        bc.postMessage({ type: 'bye', from: me });
        peers.clear(); role = null; hostingStarted = false; joinResolve = null; hostId = null;
        return ok();
      },
    },
  };
  window.Aura = Aura;
  log('simulating ' + (appClip ? 'the AuraClip App Clip (guest)' : 'Aura Browser (host)'));
})();
