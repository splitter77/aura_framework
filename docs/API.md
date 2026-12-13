# AuraKit reference

1. [Loading](#1-loading)
2. [Environment: `AuraKit.ready()`](#2-environment-aurakitready)
3. [Haptics: `AuraKit.haptics`](#3-haptics-aurakithaptics)
4. [Link between two iPhones: `AuraKit.link()`](#4-link-between-two-iphones-aurakitlink)
5. [Shared state: `link.shared()`](#5-shared-state-linkshared)
6. [Bluetooth LE: `AuraKit.ble`](#6-bluetooth-le-aurakitble)
7. [Proximity: `AuraKit.proximity`](#7-proximity-aurakitproximity)
8. [Screen and buttons: `statusBar`, `orientation`, `volumeButtons`](#8-screen-and-buttons-statusbar-orientation-volumebuttons) — with [swipes from the screen edges](#swipes-from-the-screen-edges-aurakitsystemgestures) and the experimental [Liquid Glass buttons](#liquid-glass-buttons-experimental-aurakitexperimentalglass)
9. [Keyboard: `AuraKit.keyboard`](#9-keyboard-aurakitkeyboard)
10. [Camera and torch: `AuraKit.camera`](#10-camera-and-torch-aurakitcamera)
11. [Flic buttons: `AuraKit.flic`](#11-flic-buttons-aurakitflic)
12. [Contact cards and links to other apps: `AuraKit.contact`](#12-contact-cards-and-links-to-other-apps-aurakitcontact)
13. [Device info: `AuraKit.device()`](#13-device-info-aurakitdevice)
14. [Events and raw calls](#14-events-and-raw-calls)
15. [iframes](#15-iframes)
16. [UI helpers: `aurakit-ui.js`](#16-ui-helpers-aurakit-uijs)
17. [Translations: `aurakit-i18n.js`](#17-translations-aurakit-i18njs)
18. [Simulator: `aurakit-mock.js`](#18-simulator-aurakit-mockjs)
19. [Device drivers: `devices/`](#19-device-drivers-devices)
20. [Wire format](#20-wire-format)
21. [The native `window.Aura` bridge](#21-the-native-windowaura-bridge)

---

## 1. Loading

```html
<link rel="stylesheet" href="aurakit-ui.css">                                   <!-- optional -->
<script src="aurakit-i18n.js" data-default="fr" data-languages="fr,en"></script> <!-- optional -->
<script src="aurakit-mock.js"></script>                                          <!-- optional, before aurakit.js -->
<script src="aurakit.js"></script>
<script src="aurakit-ui.js"></script>                                            <!-- optional, after aurakit.js -->
```

`aurakit.js` defines a single global, `AuraKit`. It runs in iOS Safari 15+ (the WebKit used by Aura) and in any current desktop browser.

## 2. Environment: `AuraKit.ready()`

```js
const env = await AuraKit.ready();
if (!env.available) console.log(env.reason);
```

Resolves once (later calls return the same promise) to:

| Field | Meaning |
| --- | --- |
| `available` | `true` when native features work on this page. |
| `appClip` | `true` in the AuraClip App Clip. |
| `browser` | `true` in Aura Browser. |
| `caps` | `Aura.capabilities()`: `{ version, appClip, haptics, customHaptics, bluetooth, peer, proximity, deviceInfo, statusBar, orientationLock, systemGestures, volumeButtons, glass, liquidGlass, keyboard }`, or `null` (`statusBar` to `liquidGlass` are missing before Aura 1.9, `keyboard` in older versions; `liquidGlass` is `true` on iOS 26 or later; `systemGestures` is missing in older versions). |
| `frame` | `true` when the page is inside an iframe. |
| `proxied` | `true` when an iframe uses Aura through its parent page (see [iframes](#15-iframes)). |
| `mock` | `true` with the desktop simulator. |
| `reason` | Why native features are not available (not in Aura, domain not in bookmarks, not HTTPS…). |
| `version` | AuraKit version. |

Shortcuts, filled once `ready()` has resolved: `AuraKit.env`, `AuraKit.available`, `AuraKit.isAppClip`, `AuraKit.isBrowser`. `AuraKit.inFrame` is known immediately. `AuraKit.version` is the framework version.

You never have to wait for `ready()` before calling the rest of the API: every function waits for it internally.

### Quitting the App Clip: `AuraKit.quitAppClip()`

```js
quitButton.onclick = () => AuraKit.quitAppClip().catch((e) => alert(e.message));
```

Closes the App Clip. iOS gives App Clips no official way to close themselves, so this crashes the native bridge on purpose. When it works the promise never settles, because the App Clip is gone.

- Recent Aura versions (`capabilities().quit`): `Aura.quit()` divides by zero in native code. Nothing else is needed.
- Older versions: `Aura.peer.join()` converts its `timeout` to nanoseconds without a bound, and an oversized value overflows. Bluetooth must be on and allowed, otherwise `peer.join` fails before reaching the overflow.
- `await AuraKit.quitAppClip.method()` says which one applies: `'divideByZero'`, `'bluetooth'` or `null`.

It rejects when the page is not in the App Clip (Aura Browser, plain browser), when it is called from an iframe, or when the App Clip is still running afterwards. Test page: [`examples/quit.html`](../examples/quit.html).

## 3. Haptics: `AuraKit.haptics`

```js
AuraKit.haptics.tap();                 // medium impact
AuraKit.haptics.success();
AuraKit.haptics.preset('heartbeat');
AuraKit.haptics.morse('SOS');
```

| Function | Effect |
| --- | --- |
| `impact(style = 'medium', intensity?)` / `tap(style, intensity?)` | Impact. `style`: `light`, `medium`, `heavy`, `soft`, `rigid`. `intensity` 0–1. |
| `light()` `medium()` `heavy()` `soft()` `rigid()` | Impact shortcuts. |
| `success()` `warning()` `error()` | Notification feedback. |
| `selection()` | Selection tick. |
| `pattern(events)` | Core Haptics pattern. `events`: `[{ time, intensity, sharpness, duration }]`, times in seconds, values 0–1; `duration` 0 or missing = a tap, > 0 = continuous. |
| `buzz(seconds = 0.4, intensity = 1, sharpness = 0.3)` | Continuous vibration. |
| `preset(name)` | Named pattern: `tick`, `double`, `triple`, `heartbeat`, `knock`, `alarm`, `ramp`, `drumroll`, `buzz`. `presets` holds them (add your own: `AuraKit.haptics.presets.mine = [...]`). |
| `morse(text, { unit = 0.08 })` | Plays text (letters and digits) or a code made of `.`, `-`, spaces and `/`. Returns the duration in seconds. |
| `morseCode(text)` | Text → Morse code string (`'SOS'` → `'... --- ...'`). |
| `play(...)` | Raw call, same arguments as `Aura.haptic()`. |
| `vibrate(pattern)` | `navigator.vibrate` (works in Aura, does nothing in Safari). |
| `prepare()` | Removes the latency of the first haptic. Called automatically on the first touch of the page. |

Fallbacks: on hardware without Core Haptics, patterns are played as a sequence of impacts; outside Aura, everything is mapped to `navigator.vibrate` (Android browsers).

## 4. Link between two iPhones: `AuraKit.link()`

```js
const link = AuraKit.link(options);
```

Creates the page's link on the first call and returns the **same object** on later calls (the native link is shared by the whole page). It starts by itself:

- In **Aura Browser** it **hosts**: it advertises over Bluetooth and waits, retrying every 3 s if Bluetooth is off or the permission prompt is open.
- In the **App Clip** it **joins**: it searches for the host, in a loop, and searches again whenever the link drops.
- **Pairing is automatic**: without a `room`, the App Clip only connects to the Aura Browser of the person whose tag or link opened it, even with several Aura users nearby. With a `room`, any two Aura pages using the same code connect.

### Options

| Option | Default | Meaning |
| --- | --- | --- |
| `room` | automatic | Room code (case-insensitive, 64 characters max). Same code on both iPhones. |
| `role` | `'auto'` | `'host'`, `'guest'` (or `'join'`), or `'auto'` (Aura Browser hosts, App Clip joins). |
| `name` | `'Aura Browser'` / `'App Clip'` | Name shown to the other iPhone. |
| `joinTimeout` | `15` | Seconds of each search attempt. |
| `retryDelay` | `3000` | Milliseconds between two `host()` attempts after an error. |
| `autoStart` | `true` | `false` to call `link.start()` yourself. |
| `urlParams` | `true` | Read `?room=` and `?role=` from the URL (they win over the options). |
| `rememberRoom` | `true` | Keep the code given to `setRoom()` in `localStorage` (`aurakit.room`) and reuse it. |
| `debug` | `false` | Log every step to the console. |

### Properties

| Property | Meaning |
| --- | --- |
| `status` | `idle`, `starting`, `waiting` (host, advertising), `searching` (guest), `connected`, `error`, `stopped`, `unavailable`. |
| `error` | Last error message, with `status === 'error'` or `'unavailable'`. |
| `connected` | `true` while at least one other iPhone is connected. |
| `role` / `isHost` / `isGuest` | `'host'` or `'guest'` once started. |
| `room` | Current room code, or `undefined` for automatic pairing. |
| `peers` | `Map` of connected iPhones: id → name. A host can accept several guests. |
| `logs` | Last 200 steps, newest first: `[{ time: Date, text }]`. |
| `transport` | `'native'` (main frame) or `'frame'` (inside an iframe). |

### Messages

```js
link.send('card', 'Q♥');                         // → Promise<boolean>
link.onMessage('card', (card, from) => show(card));
```

| Function | Meaning |
| --- | --- |
| `send(type, data, { to })` | Sends a message. `type`: any non-empty string not starting with `~`. `data`: anything JSON can hold. Resolves to `true` once handed to Bluetooth, `false` when not connected. `to` (host only): one guest id instead of all. Messages over 64 KB are split and put back together automatically (a few KB/s: fine for a photo thumbnail, slow for big files). |
| `onMessage(type, fn)` | `fn(data, from)` for each message of that type. `'*'` receives every message: `fn(type, data, from)`. Returns a function that removes the handler. |
| `request(type, data, { timeout = 8000, to })` | Sends a question and resolves with the answer, or rejects after `timeout` ms. |
| `answer(type, fn)` | `fn(data, from)` returns (or resolves to) the answer to `request(type)`. If it throws, `request()` rejects with its message. |
| `onSync(fn)` | `fn({ peer, role })` each time the link connects: on the guest when it connects, on the host when a guest is ready to receive. Send your current state there, so a late guest catches up. |
| `sendRaw(data, options)` | `Aura.peer.send()` without the AuraKit envelope, to talk to pages that do not use AuraKit. |

Messages from pages that do not use AuraKit arrive as type `'text'` (string), `'binary'` (`DataView`) or `'json'` (object). An object with a string `t` field arrives as type `t` (e.g. `{ t: 'card', card: 'AS' }` → `onMessage('card', (obj) => …)`), so AuraKit pages can talk to existing Aura pages.

### Control

| Function | Meaning |
| --- | --- |
| `start()` | Starts the link (automatic unless `autoStart: false`). |
| `stop()` | Closes it until `start()` or `restart()`. |
| `restart()` | Closes and opens it again. |
| `setRoom(code, { remember = true })` | Changes the room (empty = automatic pairing) and restarts. |
| `log(text)` | Adds a line to `logs`. |

### Events

`link.on(name, fn)` returns a function that removes the listener; `link.once()` and `link.off()` also exist.

| Event | Arguments |
| --- | --- |
| `status` | `(status, error)` |
| `connect` | `({ id, name })` |
| `disconnect` | `({ id, name })` |
| `sync` | `({ peer, role })` (same as `onSync`) |
| `message` | `(type, data, from)` for every message |
| `progress` | `({ id, received, total, from })` while a message larger than 64 KB arrives |
| `log` | `({ time, text })` |
| `error` | `(Error)` when `host()` or `join()` fails (the link keeps retrying) |

## 5. Shared state: `link.shared()`

```js
const game = link.shared('game', { round: 1, score: 0 });
game.subscribe((value, { local }) => render(value));
game.patch({ score: game.get().score + 10 });
```

A value kept identical on both iPhones. Either side can change it; the last change wins. When the link connects, the guest takes the host's value.

| Member | Meaning |
| --- | --- |
| `link.shared(name, initial)` | Creates (or returns) the state named `name`. The value must be JSON-compatible. |
| `get()` / `value` | Current value. |
| `set(value)` | Replaces the value and sends it. |
| `patch(object)` | Merges an object into the value (shallow) and sends it. |
| `update(fn)` | `fn(copy)` returns the new value. |
| `subscribe(fn)` | `fn(value, { local, initial })` now and after each change. `local` is `false` when the change came from the other iPhone. Returns an unsubscribe function. |
| `on('change', fn)` | Same as `subscribe` without the first call. |

Each `set` sends the whole value: keep shared states small (a few KB), and use one state per topic.

## 6. Bluetooth LE: `AuraKit.ble`

```js
const sensor = await AuraKit.ble.connect({ services: ['180D'] }, { autoReconnect: true });
await sensor.notify('180D', '2A37', (value) => console.log('Heart rate', value.getUint8(1)));
const battery = await sensor.read('180F', '2A19');
await sensor.write('FFE0', 'FFE1', 'hello');
```

UUIDs are 16-bit (`'180D'`, any case) or full; `'0000180d-0000-1000-8000-00805f9b34fb'` and `'180D'` are the same. Data to write can be a string (UTF-8), an array of bytes, an `ArrayBuffer` or a typed array. Values read arrive as a `DataView`.

| Function | Meaning |
| --- | --- |
| `state()` | `'poweredOn'`, `'poweredOff'`, `'unauthorized'`, `'unsupported'`, `'resetting'` or `'unknown'`. |
| `find({ services, name, namePrefix, timeout = 10 })` | First matching device: `{ id, name, rssi }`. |
| `scan(filter, onDevice)` | Continuous scan. `onDevice(device, seen)` for each advertisement; `seen` is a `Map` id → device. Resolves to an async `stop()` that returns the devices seen. |
| `connect(target, { autoReconnect = false, timeout = 10, reconnectDelay = 1500 })` | `target`: a filter (as `find`), a device from `find`/`scan`, or an id. Resolves to a `BleDevice`. |
| `text(value)` / `bytes(value)` / `hex(value)` | `DataView` → string / `Uint8Array` / `'0a 1b …'`. |
| `shortUUID(uuid)` | Normalizes a UUID (`'0000180d-…'` → `'180D'`). |

### `BleDevice`

| Member | Meaning |
| --- | --- |
| `id`, `name`, `services`, `connected` | `services`: `[{ uuid, characteristics: [{ uuid, properties }] }]`. |
| `read(service, characteristic)` | `DataView`. |
| `readText(service, characteristic)` | String (UTF-8). |
| `write(service, characteristic, data, { withoutResponse, chunkSize, delay })` | `chunkSize` splits the data into packets, `delay` ms apart (for devices with small buffers). |
| `notify(service, characteristic, fn)` | `fn(DataView, detail)` for each value. Resolves to an async function that stops it. |
| `disconnect()` | — |
| Events | `disconnect` (`{ manual }`), `reconnecting`, `reconnect`, `notification` (every value). With `autoReconnect`, notifications are turned on again after a reconnection. |

The first Bluetooth call shows the iOS permission prompt. Bluetooth only works while the page is on screen.

## 7. Proximity: `AuraKit.proximity`

```js
const watcher = await AuraKit.proximity.watch(({ near }) => console.log(near ? 'covered' : 'uncovered'));
if (!watcher.supported) console.log('no sensor');
watcher.stop();
```

`watch(fn)` resolves to `{ supported, near, stop() }`. Several watchers can run; the sensor stops with the last one. `AuraKit.proximity.near` is the last known state. While it is watched, iOS turns the screen off when the sensor is covered.

## 8. Screen and buttons: `statusBar`, `orientation`, `volumeButtons`

These need Aura 1.9 or later; with an older Aura they reject with "needs a newer version of Aura". Like everything else, they are reset when another page loads: the status bar goes back to the bookmark's setting, the rotation is unlocked, the volume buttons are released.

### Status bar: `AuraKit.statusBar`

```js
await AuraKit.statusBar.hide();
await AuraKit.statusBar.show();                         // keeps the current transparency
await AuraKit.statusBar.show({ transparent: false });   // the bar gets its own band, the page starts below it
await AuraKit.statusBar.toggle();
const { hidden, transparent, fullScreen } = await AuraKit.statusBar.get();
```

| Member | Meaning |
| --- | --- |
| `set({ hidden, transparent })` | Both optional. `transparent: true`: the page runs under the bar (use `env(safe-area-inset-top)`); `false`: an opaque band in the page's `theme-color`. Resolves to `{ hidden, transparent, fullScreen }`. |
| `hide()`, `show({ transparent })`, `toggle()` | Shortcuts for `set()`. |
| `get()` | Current state. |
| `hidden`, `transparent` | Last known state (`null` before the first call). |

It works in the App Clip and in Aura Browser's full-screen mode (`fullScreen: true`). With Aura Browser's navigation bar, the status bar always stays visible and `set()` changes nothing.

### Rotation: `AuraKit.orientation`

```js
await AuraKit.orientation.lock();             // stays as it is now
await AuraKit.orientation.lock('portrait');   // turns to portrait if needed, then stays there
await AuraKit.orientation.unlock();
```

| Member | Meaning |
| --- | --- |
| `lock(name = 'current')` | `'portrait'`, `'landscape'` (both sides), `'landscapeLeft'`, `'landscapeRight'`, or `'current'`. The screen turns at once if it is not in an allowed orientation. Resolves to `{ orientation, locked }`. |
| `unlock()` | Back to free rotation (portrait and both landscapes on iPhone). |
| `get()` | `{ orientation, locked }`: the current orientation and the locked one (`null` if free). |
| `locked` | Last known locked orientation. |

`landscapeLeft` and `landscapeRight` are iOS interface orientations: in `landscapeRight` the top of the iPhone (Dynamic Island) is on the left, in `landscapeLeft` it is on the right. When in doubt, turn the phone the way you want and call `lock()`.

### Volume buttons: `AuraKit.volumeButtons`

```js
const watcher = await AuraKit.volumeButtons.watch(({ button }) => {
  if (button === 'up') reveal(); else hide();
});
watcher.stop();

AuraKit.volumeButtons.onUp(() => nextCard());      // only one button
```

| Member | Meaning |
| --- | --- |
| `watch(fn, { keepVolume = true })` | `fn({ button: 'up' \| 'down', volume })` on each press. Resolves to `{ volume, stop() }`. Several watchers can run; the buttons are released with the last one. |
| `onUp(fn, options)`, `onDown(fn, options)` | Same, for one button. |

With `keepVolume` (default), the volume goes back to where it was after each press and iOS shows no volume indicator: the buttons are only triggers. If the volume is at the maximum (or at zero) when watching starts, it is moved one step down (or up), or that button could not be detected. With `keepVolume: false`, the volume changes normally and the iOS indicator appears.

Notes:
- Presses are detected while the page is on screen, not when the phone is locked.
- Watching activates the app's audio session in a mode that does not stop music from other apps.
- In the **App Clip**, Apple does not give App Clips the framework Aura uses to hide the indicator and keep the volume (Media Player): presses are still detected, but the iOS volume indicator may appear and the volume may move, and once the volume reaches the maximum (or zero) that button is no longer detected. Test it on your device.

### Keep the screen on: `AuraKit.keepScreenAwake()`

```js
startButton.onclick = async () => {
  const { active } = await AuraKit.keepScreenAwake();   // AuraKit.keepScreenAwake(false) lets it sleep again
};
```

Stops the iPhone from dimming and locking while the page is on screen. It uses the web's Screen Wake Lock API (iOS 16.4 and later), so it needs nothing from Aura Browser or the App Clip and works in any browser that supports it.

Resolves to `{ active, wanted, supported }`. iOS releases the lock whenever the page leaves the screen; AuraKit asks for it again when the page comes back. If a request is refused (some browsers want a tap first), AuraKit retries at the next tap anywhere on the page, so calling it from a button is the safest. A page inside a cross-origin iframe needs `allow="screen-wake-lock"` on the `<iframe>`.

### Swipes from the screen edges: `AuraKit.systemGestures`

A swipe from an edge of the screen normally goes to iOS: the Home screen from the bottom, Control Center and the notifications from the top. On a **deferred** edge, the first swipe goes to the page instead, as ordinary touch events, and only a second swipe right after does what it normally does. iOS never lets a page block these gestures completely.

```js
await AuraKit.systemGestures.defer();                    // every edge
await AuraKit.systemGestures.defer(['bottom', 'top']);   // some edges
await AuraKit.systemGestures.allow();                    // one swipe runs the iOS gesture again
await AuraKit.systemGestures.reset();                    // back to the default
const { deferred, default: isDefault } = await AuraKit.systemGestures.get();
```

| Member | Meaning |
| --- | --- |
| `defer(edges = 'all')` | `'all'`, or an array of `'top'`, `'bottom'`, `'left'`, `'right'`. Replaces the previous choice. Resolves to `{ deferred, default }`. |
| `allow()` | No edge deferred. |
| `reset()` | Back to the default: every edge in the App Clip, none in Aura Browser. |
| `get()` | `{ deferred, default }`: the deferred edges, and whether it is the default. |
| `deferred` | Last known deferred edges (`null` before the first call). |

Without a call, the App Clip defers every edge (as before), and Aura Browser defers none. Like the rest of this section, it goes back to the default when another page loads. Handle the touches as usual, and add `touch-action: none` on the drawing or game area so the page does not scroll.

Older Aura versions do not have it (`AuraKit.systemGestures` rejects with "needs a newer version of Aura"): their App Clip always defers every edge, and so does their Aura Browser.

### Liquid Glass buttons (experimental): `AuraKit.experimental.glass`

> **Experimental.** The API may change, and the result is not perfect yet (see the limits below).

Aura draws **native** buttons over HTML elements: real **Liquid Glass** on iOS 26 or later, the system blur before. The HTML element is made transparent and stays in the page, so it still gives the button its place, its size and its click handler. A tap on the native button clicks the element.

```html
<button data-aura-glass>Normal</button>
<button data-aura-glass="prominent" data-aura-tint="#0a84ff" data-aura-symbol="plus">Add</button>
<button data-aura-glass data-aura-symbol="heart.fill" data-aura-title="" aria-label="like">♥</button>
```

Elements with `data-aura-glass` are attached by themselves when the page loads. From JavaScript:

```js
const glass = AuraKit.experimental.glass;
const button = await glass.attach(document.querySelector('#go'), { style: 'prominent', symbol: 'play.fill' });
button.on('tap', () => console.log('tapped'));
await button.update({ title: 'Stop', symbol: 'stop.fill' });
await button.remove();                         // the HTML element shows again
```

| Option (attribute) | Meaning |
| --- | --- |
| `style` (`data-aura-glass="…"`) | `'regular'` (default), `'prominent'` (coloured), `'clear'` (more transparent), `'prominentClear'`. |
| `title` (`data-aura-title`) | Text of the native button. Default: the element's text. `""` for an icon only. |
| `symbol` (`data-aura-symbol`) | Name of an SF Symbol shown before the title, e.g. `star.fill`. With a title, AuraKit widens the element so both fit. |
| `tint` (`data-aura-tint`) | CSS colour (`#rgb`, `#rrggbb`, `#rrggbbaa`, `rgb()`, `rgba()`): background of a prominent button, text and symbol of the others. |
| `color` (`data-aura-color`) | Colour of the text and symbol. |
| `fontSize` (`data-aura-font-size`) | In CSS px. Default: the element's font size. |
| `cornerRadius` (`data-aura-corner-radius`) | In CSS px. Default: capsule. |
| `click` | `false`: a tap only fires the `tap` event, without `element.click()`. |

| Member | Meaning |
| --- | --- |
| `attach(element \| selector, options)` | Resolves to a `GlassButton` (`id`, `element`, `native`, `options`, `update(options)`, `remove()`, event `tap`). Attaching the same element again updates it. |
| `attachAll(selector = '[data-aura-glass]', root)` | `attach()` for every match. |
| `buttons()`, `clear()` | Every attached button / removes them all. |
| `refresh()` | Sends every position again (if elements moved in a way AuraKit could not see). |
| `native` | `true` when Aura draws the buttons. |
| `liquid` | `true` when they are real Liquid Glass (iOS 26 or later). |

How the buttons follow the page: AuraKit sends each element's frame in CSS pixels. A normal element is placed in document coordinates, inside the WebView's scroll view, so it **scrolls with the page natively, with no lag**. An element that is (or is inside) `position: fixed` or `sticky` is placed over the WebView in screen coordinates. AuraKit sends a frame again when the page scrolls or is resized, when the DOM changes, when an element changes size, at the end of transitions and animations, and once a second in any case.

Known limits:
- An element moved by an animation, a transform or a sticky position is followed with a delay (up to a frame, or a second for some animations): the native button lags behind.
- Pinch zoom is approximated; HTML content drawn over the element (a menu opening above it) does not cover the native button: the native button is always on top.
- Not in iframes; at most 64 buttons; the buttons are removed when another page loads.
- Outside Aura (plain browser, iframe, older Aura) nothing native is drawn: the element gets the CSS class `ak-glass`, which `aurakit-ui.css` styles as frosted glass.

Demo: `examples/glass.html`.

## 9. Keyboard: `AuraKit.keyboard`

What appears above the iOS keyboard, and where the keyboard is. Main frame only (not in iframes). Needs an Aura version with `capabilities().keyboard`; outside Aura, `watch()` and `stick()` use `visualViewport` and the other functions do nothing.

The kind of keyboard (numbers, email, the Return key label “Go” / “Search” / “Send”…) comes from standard HTML attributes: `inputmode`, `type`, `enterkeyhint`, `autocapitalize`, `autocorrect`, `autocomplete`.

```js
// Text formatting bar for a rich text field (bold, italic… highlighted with the selection):
AuraKit.keyboard.formatting('#editor');

// Input bar glued to the keyboard, like Messages (and no bar above the keyboard for it):
AuraKit.keyboard.stick('.composer');

// Your own buttons for one field:
AuraKit.keyboard.bind('#note', {
  style: 'bar',
  items: [
    { id: 'check', symbol: 'checklist', onTap: () => addChecklist() },
    { id: 'photo', symbol: 'camera', onTap: () => pickPhoto() },
    { type: 'space' },
    { id: 'done', title: 'Done', action: 'hide' },
  ],
});

// No bar at all for a search field, and close the keyboard when the results scroll:
AuraKit.keyboard.bind('#search', 'none');
AuraKit.keyboard.dismissOnScroll('onDrag');
```

| Function | Effect |
| --- | --- |
| `formatting(el, { items, style, tint, done, extra })` | Formatting bar while `el` (a `contenteditable`) has the focus. `items` among `bold`, `italic`, `underline`, `strikeThrough`, `insertUnorderedList`, `insertOrderedList`, `link` (default: all but the numbered list); `done: false` removes the close button; `extra` adds your own items. Returns `unbind()`. |
| `stick(el, { offset, hideBar })` | Makes `el` `position: fixed` right above the keyboard, following its animation. Removes the bar above the keyboard while a field inside `el` has the focus (`hideBar: false` to keep it). Returns `stop()`. |
| `bind(el, bar)` | Gives `el` (a field, or every field inside it) its own bar while it has the focus: toolbar options, `'none'` or `'default'`. WebKit's bar comes back on blur. Returns `unbind()`. |
| `toolbar({ items, style, tint })` | Shows native buttons above the keyboard now, for every field. Resolves to `{ native, update(id, changes), remove() }`. |
| `update(id, changes)` | Changes one button: `symbol`, `title`, `selected`, `enabled`, `tint`, `action`. |
| `none()` / `restore()` | No bar / WebKit's bar (⌃ ⌄ Done). |
| `hide()` | Closes the keyboard. |
| `dismissOnScroll(mode)` | `'interactive'` (or `true`): drag the page down to pull the keyboard away. `'onDrag'`: closes as soon as the page scrolls. `'none'` (or `false`). |
| `watch(fn)` | `fn({ visible, height, accessoryHeight, duration })` on each change. Resolves to `{ native, visible, height, stop() }`. |
| `on('show' \| 'hide' \| 'change', fn)` | Keyboard events while watched. Returns `off()`. |
| `visible`, `height`, `accessoryHeight`, `supported` | Last known state; `supported` is `true` when Aura can change the bar (after `AuraKit.ready()`). |

Toolbar items: `{ id, symbol, title, selected, enabled, tint, label, action: 'hide', onTap }`, `{ type: 'space' }` (flexible) and `{ type: 'fixedSpace', width }`. `symbol` is an [SF Symbol](https://developer.apple.com/sf-symbols/) name. `style` is `'glass'` (a capsule, Liquid Glass on iOS 26) or `'bar'` (full width). Tapping a button keeps the keyboard open and the text selection, so `onTap` can act on the text.

While the keyboard is watched (`watch()` or `stick()`), `<html>` gets `--aura-keyboard-height` (CSS pixels covered at the bottom, bar included), `--aura-keyboard-duration` and the `aura-keyboard-visible` class:

```css
.composer { bottom: var(--aura-keyboard-height, 0px); }
html:not(.aura-keyboard-visible) .composer { padding-bottom: env(safe-area-inset-bottom); }
```

In the simulator (`?mock=host`), toolbars are logged to the console and `Aura._mockTap(id)` simulates a tap.

## 10. Camera and torch: `AuraKit.camera`

```js
await AuraKit.camera.open({ facing: 'environment', video: document.querySelector('video') });
await AuraKit.camera.torch(true);
await AuraKit.camera.torch.level(0.3);                           // torch power, 0 to 1 (Aura)
const jpeg = await AuraKit.camera.snapshot({ maxSize: 240 });   // data URL, small enough for link.send()
AuraKit.camera.close();
```

| Member | Meaning |
| --- | --- |
| `open({ facing = 'environment', audio = false, video })` | Opens the camera (`'user'` = front) and shows it in `video` if given. Resolves to the `MediaStream`. |
| `torch(on = true)` | Turns the torch on or off, opening the back camera if needed. Resolves to the state reported by the camera. |
| `torch.level(value)` | Torch power from `0` (off) to `1` (strongest available). Resolves to the level applied. Without an argument, resolves to the current level. In Aura it is set natively, with no camera opened; iOS may cap it when the iPhone is hot. Elsewhere the web only knows on/off: any level above 0 turns the torch fully on. |
| `hasTorch()` | `true` if Aura's native torch is available or the open camera has a torch. |
| `snapshot({ maxSize = 240, quality = 0.7, type = 'image/jpeg' })` | Data URL of the current frame, scaled down to `maxSize` px. |
| `close()` | Stops the camera. |
| `stream`, `facing`, `video`, `track()` | Current stream, side, video element, video track. |

In Aura, `torch()` and `torch.level()` drive the torch natively when the page has no back camera open (no camera permission needed). With a back camera open, `torch()` uses its `torch` constraint.

These use the standard web APIs; Aura adds the iOS permissions they need. Microphone and location work with the standard APIs too (`getUserMedia({ audio: true })`, `navigator.geolocation`).

### Share sheet: `AuraKit.share()`

```js
const r = await AuraKit.share({ image: canvas, text: 'My drawing' });
if (r.savedToPhotos) AuraUI.toast('Saved to Photos');
```

| Option | Meaning |
| --- | --- |
| `image`, `images`, `files` | One or several: data URL, URL, `Blob` / `File`, `<canvas>`, `<img>`, or `{ data, type, name }`. |
| `text`, `url` | Text and link added to what is shared. |
| `title` | Title (Web Share API only). |

Resolves to `{ completed, activity, savedToPhotos, native }`. `activity` is the iOS activity chosen (`'com.apple.UIKit.activity.SaveToCameraRoll'` for Save Image, `'com.apple.UIKit.activity.AirDrop'`…) or `null`; `completed` is `false` if the sheet was closed.

In Aura images are handed to iOS as images, so the sheet offers **Save Image** (saved to Photos; iOS asks once for permission to add photos). In the **App Clip**, Apple does not give App Clips the Photos framework: Save Image may be missing or fail, while AirDrop, Messages and the rest work. Test it on your device, and check `savedToPhotos`. Outside Aura, `share()` uses the Web Share API (`activity` is then always `null`).

### Save to Photos: `AuraKit.savePhoto()`

```js
const r = await AuraKit.savePhoto(canvas, { name: 'drawing.png' });
if (r.saved) AuraUI.toast('Saved to Photos');
```

Takes the same items as `share()`: data URL, URL, `Blob` / `File`, `<canvas>`, `<img>`, or `{ data, type, name }`. In **Aura Browser** the image goes straight to Photos, with no share sheet (iOS asks once for permission to add photos). Where that is not offered (**App Clip**, older Aura versions, plain browser), it opens the share sheet instead; pass `{ fallback: false }` to get an error there.

Resolves to `{ saved, method, id }`: `method` is `'photos'` (saved directly) or `'share'` (share sheet; `saved` is `false` if it was closed without Save Image, and always `false` outside Aura).

### Reading the photo library: `AuraKit.photos`

> **Proposal.** Needs the native functions described in [PHOTO-LIBRARY.md](PHOTO-LIBRARY.md) (`capabilities().photoLibrary`). The simulator (`?mock=host`) already has them; until Aura does, `supported` is `false`.

```js
await AuraKit.ready();
if (AuraKit.photos.supported) {
  let status = await AuraKit.photos.status();
  if (status === 'notDetermined') status = await AuraKit.photos.requestAccess();   // from a tap
  if (AuraKit.photos.granted(status)) {
    const items = await AuraKit.photos.list();                  // whole library, oldest first
    const { blob } = await AuraKit.photos.thumbnail(items[0].id);
    img.src = URL.createObjectURL(blob);
    AuraKit.photos.onChange(() => refresh());
  }
}
```

| Member | Meaning |
| --- | --- |
| `supported` | `true` when this Aura can read the library (after `AuraKit.ready()`): Aura Browser only, never the App Clip. |
| `status()` | `'notDetermined'`, `'authorized'`, `'limited'` (the user chose some photos), `'denied'`, `'restricted'`, or `'unavailable'` (not supported here). Never prompts. |
| `requestAccess()` | Shows the iOS prompt when the status is `notDetermined`. Resolves to the status. Call it from a tap. |
| `granted(status)` | `true` for `authorized` and `limited`. |
| `chooseMore()` | With `limited` access: the iOS picker to change which photos the page sees. |
| `list({ media, since, sort, limit, pageSize = 1000, onPage })` | Every asset, oldest first, fetched page by page: `[{ id, type, subtype, date, modified, width, height, duration, favorite }]`. `media`: `'all'`, `'image'`, `'video'`. `since`: only assets modified after that time (ms). `onPage(items, total)` after each page. |
| `thumbnail(id, { size = 360, quality = 0.8 })` | `{ blob, url, type, width, height }`: JPEG, smaller side about `size` px. At most four run at once; the others wait. |
| `get(id, { maxSize = 2048, quality = 0.9 })` | The image for full-screen display (`maxSize` 0 = full size, HEIC converted to JPEG). |
| `video(id, { quality = 'medium' })` | The video as MP4 (`'low'`, `'medium'`, `'high'`). Can be large: call it when the user opens the video. |
| `onChange(fn)` | `fn({ inserted, removed, changed })` when the library changes (arrays of ids, possibly empty: then list again). Returns `off()`. |
| `save(item, options)` | Same as `AuraKit.savePhoto()`. |

`blob` is `null` when Aura answers with a `url` (the optional `aura-photo:` scheme): use `url` then. Every call rejects when the page has no access.

## 11. Flic buttons: `AuraKit.flic`

Flic 2 buttons in Aura Browser and in the App Clip, through the official Flic library built into the app. The page chooses the mode, the gestures and what each button does.

```js
await AuraKit.ready();
if (AuraKit.flic.supported) {
  const flic = await AuraKit.flic.use({
    mode: 'gestures',                         // single, double, hold — or 'immediate' (down only)
    actions: {
      single: () => nextStep(),
      double: () => undo(),
      hold:   () => reveal(),
    },
    buttons: { 'Red': { single: () => start() } },  // per button (name or id), checked first
    haptic: true,                             // short haptic when a press triggers something
    pair: true,                               // pair a button first if none is paired yet
  });
  // flic.disarm() while an animation runs, flic.arm() afterwards, flic.stop() to let go
}
```

Without JavaScript, put `data-flic` on any clickable element: it is clicked on that gesture while `use()` is active.

```html
<button data-flic="single">Next</button>
<button data-flic="double" data-flic-button="Red">Back</button>   <!-- only the button named Red -->
```

### `use(options)`

| Option | Meaning |
| --- | --- |
| `mode` | `'gestures'` (default): `single`, `double`, `hold`, with the short wait needed to tell a single from a double. `'immediate'`: one `down` event as soon as the button is pressed, nothing else. |
| `actions` | `{ single, double, hold, down }`: functions called with the event. |
| `buttons` | `{ 'name or id': { single, double, hold, down } }`. Checked before `actions`; when it handles the gesture, `actions` is skipped. |
| `only` | Name or id (or a list): presses from other buttons are ignored. |
| `elements` | `false` to ignore `data-flic` elements (default `true`). Hidden and disabled elements are skipped. |
| `haptic` | `true` (selection) or a preset name: played when a press triggers an action or an element. |
| `pair` | `true`: if no button is paired yet, start pairing first (`pairTimeout`, default 60 s). |
| `armed` | `false` to set everything up without receiving presses yet. |

`use()` resolves to `{ state, arm(), disarm(), stop() }`. Calling it again replaces the configuration.

### Other functions

| Function | Meaning |
| --- | --- |
| `supported` | `true` when this Aura version has Flic support (after `AuraKit.ready()`). |
| `start()` | Starts Flic (iOS asks for Bluetooth the first time) and waits until the paired buttons are restored. Resolves to the state. |
| `pair({ timeout })` | Ask the user to hold the Flic button for 7 seconds near the phone. Resolves to the new button `{ id, name, … }`; rejects on error or timeout. |
| `cancelPairing()` | Stops pairing. |
| `arm(true \| false)` / `disarm()` | Reception on or off. Off by default, and switched off again on every new page. |
| `mode('gestures' \| 'immediate')` | Changes the mode. |
| `buttons` | Paired buttons: `[{ id, name, ready, state, batteryVoltage }]`. |
| `connect(id)`, `disconnect(id)`, `forget(id)` | Connection control; `forget` unpairs the button. |
| `state` | `{ started, restored, bluetooth, scanning, scanStatus, armed, mode, lastError, buttons }`. |
| `refresh()` | Reads the state again. |
| `on(name, fn)` / `off(name, fn)` | `press`, `single`, `double`, `hold`, `down`, `state`. `fn(event)` with `{ id, gesture, button: { id, name, number }, timestamp }`. Returns `off()`. |

Safety built in:

- Nothing is received until the page arms reception; a new page load disarms it.
- Presses queued while a button was out of range are never delivered, and a press older than 1.5 s is dropped.
- `gestures` and `immediate` are exclusive, so one press never triggers two actions. Do not route the same action from `on('press')` and from `single`.
- Pairings are kept by the app (Aura Browser and the App Clip each keep their own). In the App Clip, iOS may delete them when it removes the App Clip's data.
- The phone must stay awake with the page on screen: a page in the background does not run. `AuraKit.keepScreenAwake()` keeps the screen on.

## 12. Contact cards and links to other apps: `AuraKit.contact`

Shows the iOS contact card so the visitor can save it to their iPhone: a virtual business card.

```js
saveButton.onclick = () => AuraKit.contact.add({
  firstName: 'Marie', lastName: 'Dupont',
  org: 'Aura', title: 'Founder',
  phone: '+33 6 12 34 56 78',          // string or array
  email: 'marie@example.com',          // string or array
  url: 'https://example.com',
  address: '1 rue de la Paix, Paris',
  note: 'Met at VivaTech',
  photo: 'data:image/jpeg;base64,…',   // optional, JPEG
});
```

| Member | Meaning |
| --- | --- |
| `add(card)` | Shows the contact card. `card` is the object above or a ready-made vCard string. Resolves to `{ native: true }` in Aura, `{ native: false }` outside Aura, where the card is handed over as a `.vcf` file instead (Safari on iPhone shows the same card, a computer downloads it). Call it from a tap. |
| `vcard(card)` | The vCard 3.0 text of a card. A vCard string is returned as is. |
| `href(card)` | A `data:text/vcard,…` link for `<a href>`. |
| `download(card, fileName)` | Downloads the card as a `.vcf` file (named after the contact unless `fileName` is given). |
| `supported` | `true` when Aura can show the native card (after `AuraKit.ready()`). |

- **Aura Browser**: the native contact sheet ("Create New Contact" / "Add to Existing Contact"). No Contacts permission is asked: the visitor decides on the sheet.
- **App Clip**: Apple does not allow the Contacts framework in App Clips, so the card is shown with Quick Look, which also offers to save it.
- With an older Aura, `add()` rejects with "needs a newer version of Aura". It works from an iframe too, through the parent page.

**Without JavaScript.** In Aura, on any page (even one that is not in your bookmarks), a link to a `.vcf` file, a link to a page answered with `text/vcard`, and a `data:text/vcard,…` link open the same contact card:

```html
<a href="marie-dupont.vcf">Save my contact</a>
<a id="save">Save my contact</a>
<script>document.getElementById('save').href = AuraKit.contact.href({ fullName: 'Marie Dupont', phone: '+33 6 12 34 56 78' });</script>
```

### Links to other apps

In Aura, a link whose scheme is not a web one (`http`, `https`, `data`, `blob`, `about`, `javascript`) opens the app that handles it, with no code: `tel:`, `sms:`, `mailto:`, `facetime:`, `maps:`, `whatsapp://send?text=…`, `shortcuts://run-shortcut?name=…`, and any app's own scheme. If no app handles the scheme, nothing happens. Use plain links, or `location.href = 'shortcuts://run-shortcut?name=' + encodeURIComponent(name)` from a tap. Universal links (`https://wa.me/…`) also work and fall back to the web page when the app is not installed.

## 13. Device info: `AuraKit.device()`

```js
const info = await AuraKit.device();   // null outside Aura
// {
//   userId, vendorId, model, systemName, systemVersion, appClip,
//   modelIdentifier: 'iPhone16,2', modelName: 'iPhone 15 Pro Max', idiom: 'phone',
//   screen: { width, height, nativeWidth, nativeHeight, scale, maxFrameRate,
//             safeArea: { top, left, bottom, right }, orientation },
//   appearance: { colorScheme: 'dark', contentSize: 'l', boldText, reduceMotion,
//                 reduceTransparency, increaseContrast, voiceOver, invertColors },
//   locale: { languages: ['fr-FR', 'en-FR'], language: 'fr', region: 'FR', currency: 'EUR',
//             timeZone: 'Europe/Paris', hourCycle: '24h', measurementSystem: 'metric', firstWeekday: 'monday' }
// }
```

`userId` is the Aura identifier: in Aura Browser it follows your iCloud Keychain; in the App Clip it is the identifier of the scanned tag or link. `vendorId` is specific to this device (empty in the App Clip).

| Field | Meaning |
| --- | --- |
| `modelIdentifier` | Hardware identifier (`iPhone16,2`). In the iOS simulator, the simulated model. |
| `modelName` | Marketing name, or `null` for a model Aura does not know yet (map `modelIdentifier` yourself). |
| `idiom` | `phone`, `pad`, `mac`, `vision` or `unknown`. |
| `screen.width` / `height` | Screen size in points, in the current orientation. |
| `screen.nativeWidth` / `nativeHeight` | Physical pixels, in portrait. |
| `screen.scale`, `maxFrameRate` | Pixels per point (2 or 3); 60 or 120 (ProMotion). |
| `screen.safeArea` | Insets in points (notch or Dynamic Island, home indicator). |
| `screen.orientation` | `portrait`, `portraitUpsideDown`, `landscapeLeft`, `landscapeRight` or `unknown`. |
| `appearance.colorScheme` | `light` or `dark`: the phone setting, even when Aura draws its status bar in another theme. |
| `appearance.contentSize` | Text size: `xs`, `s`, `m`, `l` (default), `xl`, `xxl`, `xxxl`, `accessibility-m` … `accessibility-xxxl`. |
| `appearance.*` (booleans) | Bold text, reduce motion, reduce transparency, increase contrast, VoiceOver running, invert colors. |
| `locale.languages` | Preferred languages, in order. |
| `locale.language`, `region`, `currency` | `fr`, `FR`, `EUR` (or `null`). |
| `locale.timeZone` | IANA name (`Europe/Paris`). |
| `locale.hourCycle` | `12h` or `24h`. |
| `locale.measurementSystem` | `metric`, `us` or `uk`. |
| `locale.firstWeekday` | `monday`, `sunday`… |

The result is not cached: call `device()` again to get the current theme, orientation or text size. Older Aura versions return only the first six fields.

### Recording App Clip phones: `AuraKit.registerDevice()`

```js
AuraKit.registerDevice()
  .then((r) => { if (r.registered) console.log('phone', r.id, 'launch #' + r.launches); })
  .catch((e) => console.warn(e.message));
```

Records the phone that opened the page in the App Clip in a `devices_appcliped/` folder on the page's server, one JSON file per phone, updated on every launch. [`server/`](../server/) holds a demo ready to upload, with the files it needs. AuraKit only runs in the phone, so the writing is done by a small PHP script: copy [`server/aurakit-devices.php`](../server/aurakit-devices.php) next to your page (any PHP host, Hostinger shared hosting included). It creates `devices_appcliped/` next to itself, with an `.htaccess` that keeps the folder private (Apache, LiteSpeed; on nginx, deny it in the server config).

The phone's id: Aura gives the App Clip no identifier of its own for the phone (`vendorId` is empty, `userId` is the tag's, the same for every phone that scans it). `AuraKit.deviceId()` makes one: a random UUID created on the first call and kept in the site's `localStorage` (`aurakit.deviceId`). It stays the same across launches until iOS deletes the App Clip's data (after a long time without use, or when the user removes it); the phone then gets a new id. It is per site, and Aura Browser and the App Clip each have their own.

| Option | Default | Meaning |
| --- | --- | --- |
| `url` | `'aurakit-devices.php'` | The script, relative to the page. |
| `appClipOnly` | `true` | Outside the App Clip, send nothing and resolve with `{ registered: false, id, reason }`. `false` also records Aura Browser and plain browsers. |
| `extra` | none | Any JSON value to keep with the phone (a show name, a code…). Replaced on each launch. |
| `timeout` | `8000` | Milliseconds to wait for the server. |

Resolves to `{ registered: true, id, status, launches, firstSeen, lastSeen, isNew }`. Rejects with a readable message when the server cannot be reached or answers an error (script missing, folder not writable).

What a file holds (`devices_appcliped/<id>.json`):

```json
{
  "id": "3f1c…", "status": "on", "first_seen": "2026-11-24T20:31:05+00:00", "last_seen": "2026-11-24T21:02:44+00:00", "launches": 3,
  "app_clip": true, "tag": "<userId of the tag>", "page": "https://example.com/show/",
  "model": "iPhone", "model_identifier": "iPhone16,2", "model_name": "iPhone 15 Pro Max",
  "system_name": "iOS", "system_version": "26.1", "language": "fr", "region": "FR", "time_zone": "Europe/Paris",
  "screen": "1290x2796", "user_agent": "…", "extra": null
}
```

The script accepts only a POST from the same site (add others to `ALLOWED_ORIGINS`), bodies under 16 KB and ids that are UUIDs. This keeps casual misuse out, not a determined one: anyone can post to a public URL, so do not trust the files as proof that a phone really ran the App Clip.

In the simulator (`?mock=join`) the call is sent like in the App Clip; both tabs share `localStorage`, so they share one id. `python3 -m http.server` does not run PHP: use `php -S localhost:8770` to test the script.

### Turning a phone off: `AuraKit.checkDevice()`

```html
<head>
  <script src="aurakit.js"></script>
  <script>
    AuraKit.checkDevice({ redirect: 'blocked.html' })
      .then((r) => { if (!r.redirected) AuraKit.registerDevice(); });
  </script>
</head>
```

Every file in `devices_appcliped/` has a `"status"`: `"on"` for a new phone. To turn a phone off, edit its file on the server (Hostinger file manager, FTP…) and set `"status": "off"`. On its next launch, `checkDevice()` asks the script for this phone's status and sends the phone to `redirect`; with `"on"` the page goes on as usual. `registerDevice()` keeps the status you set.

Call it in the `<head>`, right after `aurakit.js`: the page stays hidden (`visibility: hidden` on `<html>`) until the server answers, so a phone that is off never sees it. The redirect replaces the page in the history, so Back does not return to it.

| Option | Default | Meaning |
| --- | --- | --- |
| `redirect` | none | Page for a phone that is off, relative to the current page or a full URL. Without it, nothing redirects: read `status` yourself. |
| `url` | `'aurakit-devices.php'` | The script, relative to the page. |
| `appClipOnly` | `true` | Outside the App Clip, check nothing and go on (`status: 'skipped'`). |
| `unknown` | `'continue'` | A phone with no file yet (its first launch): `'continue'` or `'redirect'`. `'redirect'` lets in only phones you have recorded before. |
| `onError` | `'continue'` | Server unreachable, script missing, timeout: `'continue'` (the show goes on if the network fails) or `'redirect'`. |
| `hidePage` | `true` | Hide the page until the answer. |
| `timeout` | `5000` | Milliseconds to wait for the server. |

Resolves to `{ status, id, redirected, reason }`, `status` being `'on'`, `'off'`, `'unknown'` (no file), `'error'` or `'skipped'`. It never rejects. A `redirect` that points to the current page is ignored, to avoid a loop.

The check happens in the phone: it keeps casual users out, not someone who reads the page's source. The script answers `GET aurakit-devices.php?id=<id>` with `{ ok, id, found, status }`.

### Admin page: `server/aurakit-admin.php`

Instead of editing the files by hand, copy [`server/aurakit-admin.php`](../server/aurakit-admin.php) next to `aurakit-devices.php`, open it on the server and set `ADMIN_PASSWORD` (the page refuses to open while it is empty). Then open `https://your-site/…/aurakit-admin.php` in any browser:

- the list of the phones recorded in `devices_appcliped/`, most recent first: status, model, iOS, id, `extra`, last and first launch, number of launches;
- **Set off / Set on** on each row;
- check boxes and **Selection off / on** for several phones;
- **All off / All on** for every phone (or every phone of the chosen page, when the folder holds phones from several pages).

The change takes effect at the phone's next launch, through `checkDevice()`. The page needs the password once per browser session, protects its forms against cross-site requests, waits two seconds after a wrong password and is not indexed. Use HTTPS, and pick a long password: anyone who has it can turn phones off.

## 14. Events and raw calls

```js
const off = AuraKit.on('bluetooth.state', ({ state }) => console.log(state));
const state = await AuraKit.call('bluetooth.state');
```

| Function | Meaning |
| --- | --- |
| `AuraKit.on(name, fn)` / `AuraKit.off(name, fn)` | Native events: `peer.connected`, `peer.message`, `peer.disconnected`, `bluetooth.discovered`, `bluetooth.notification`, `bluetooth.state`, `bluetooth.disconnected`, `proximity`, `volumeButton`, `glass.tap`, `keyboard.show`, `keyboard.hide`, `keyboard.change`, `keyboard.toolbar.tap`, `flic.press`, `flic.state`. They also work in iframes (except `peer.*`, which go through the link). |
| `AuraKit.call(path, ...args)` | Any native function by its path, e.g. `AuraKit.call('haptic', 'impact', { style: 'rigid' })`. |
| `AuraKit.Emitter` | The small event class used everywhere (`on`, `once`, `off`, `emit`), for your own objects. |
| `AuraKit.params` | `URLSearchParams` of the page. |
| `AuraKit.sleep(ms)` | Promise that resolves after `ms`. |

## 15. iframes

Aura does not answer pages inside an iframe. AuraKit fixes that: **load `aurakit.js` on both the parent page and the iframe page**, and the iframe gets the same API through its parent, with no extra code.

- `AuraKit.ready()` in the iframe resolves with `available: true` and `proxied: true`.
- Haptics, Bluetooth, proximity, status bar, rotation, volume buttons, contact cards, device identifiers and native events go through the parent.
- `AuraKit.link()` in the iframe uses the parent's link (the parent creates it if it has not already). Messages, `request`/`answer`, `onSync` and shared states work as usual; a shared state changed in the iframe is also seen by the parent page and by its other iframes.
- The camera is not proxied: open it in the parent page, or allow it on the iframe (`<iframe allow="camera">`).

By default only iframes from the **same origin** are served. To allow others, call on the parent page:

```js
AuraKit.frames.allow(['https://other.example']);
```

and in an iframe whose parent has a different origin:

```js
AuraKit.frames.parentOrigin('https://parent.example');
```

`env(safe-area-inset-*)` is 0 inside an iframe; pass the values from the parent if you need them.

## 16. UI helpers: `aurakit-ui.js`

Load `aurakit-ui.css` and `aurakit-ui.js` (after `aurakit.js`), and put `class="ak"` on `<body>` for the base theme.

### HTML attributes (bound automatically)

| Attribute | Effect |
| --- | --- |
| `data-aura-status` | Connection pill: coloured dot + status + name of the other iPhone. |
| `data-aura-log` | Timestamped link log (use on a `<pre class="ak-log">`). |
| `<form data-aura-room>` | Room code form: its `<input>` holds the code, submitting calls `link.setRoom()`. |
| `data-aura-needs-peer` | Disabled while the other iPhone is not connected. |
| `data-aura-env` | `Aura Browser`, `App Clip`, `Simulator · …` or `Not in Aura`. |
| `data-aura-role` | `Host` / `Guest`. |
| `data-aura-peer` | Name of the other iPhone. |

Elements that need the link create it with default options, unless the page already called `AuraKit.link(options)` in a script before the page finished loading.

Classes on `<html>`: `ak-in-aura`, `ak-app-clip`, `ak-connected`. CSS helpers: `.ak-only-aura`, `.ak-only-connected`, `.ak-hide-in-aura`, `.ak-hide-connected`.

### JavaScript

| Function | Effect |
| --- | --- |
| `AuraUI.toast(text, ms = 2200)` | Short message at the bottom. |
| `AuraUI.flash(color = '#fff')` | Flashes the screen. |
| `AuraUI.reveal(text, { html, onClose })` | Full-screen text, tap to close. Returns `close()`. |
| `AuraUI.bindStatus(el, link)`, `bindLog(el, link)`, `bindRoomForm(form, link)` | The bindings above, by hand. |

### CSS classes

`ak-card`, `ak-row`, `ak-grid`, `ak-btn` (`.primary`, `.green`, `.red`), `ak-input`, `ak-log`, `ak-pill`, `ak-muted`, `ak-big`, `ak-list`, `ak-kv`, `ak-back`, `ak-lang`. Colours and radius are CSS variables (`--ak-bg`, `--ak-surface`, `--ak-accent`, `--ak-radius`…), and `--ak-safe-top` / `--ak-safe-bottom` hold the iPhone safe areas.

Labels follow `aurakit-i18n.js` when it is loaded (French or English), otherwise the page's `lang`.

## 17. Translations: `aurakit-i18n.js`

```html
<script src="aurakit-i18n.js" data-default="fr" data-languages="fr,en"></script>

<title data-en="Card trick">Tour de cartes</title>
<h1 data-en="Pick a card">Choisissez une carte</h1>
<p data-en-html="Scan the <b>tag</b>">Scannez le <b>tag</b></p>
<input placeholder="Mot" data-en-placeholder="Word">
<nav class="ak-lang"><button data-set-lang="fr">Français</button><button data-set-lang="en">English</button></nav>
```

| Script attribute | Default | Meaning |
| --- | --- | --- |
| `data-languages` | `fr,en` | Supported languages. |
| `data-default` | first language | Language the markup is written in. |
| `data-key` | `aurakit.lang` | `localStorage` key of the saved choice. |

Element attributes, for each language other than the default (`xx` = language code): `data-xx` (text), `data-xx-html`, `data-xx-placeholder`, `data-xx-aria` (aria-label), `data-xx-title`.

Language: `?lang=xx`, else the saved choice, else the phone language, else the default.

| JavaScript | Meaning |
| --- | --- |
| `t('Bonjour', 'Hello')` | String in the current language (arguments in the order of `data-languages`). Also `t({ fr: 'Bonjour', en: 'Hello' })`. Defined as `window.t` unless the page already has one; always available as `AuraI18n.t`. |
| `AuraI18n.lang` | Current language. |
| `AuraI18n.set('en')` | Saves the choice and reloads (the link reconnects by itself). `[data-set-lang]` buttons call it. |
| `AuraI18n.apply(root)` | Translates elements added later. |

## 18. Simulator: `aurakit-mock.js`

A fake `window.Aura` for desktop browsers. Load it **before** `aurakit.js`. It does nothing unless the URL has `?mock=`, and never runs inside Aura.

| URL | Simulates |
| --- | --- |
| `?mock=host` | Aura Browser |
| `?mock=join` | The App Clip |

- `Aura.peer` goes through `BroadcastChannel`: open two tabs of the same browser. Rooms are respected, messages over 64 KB are refused like on the iPhone.
- Haptics are logged to the console.
- Proximity: press **P** to cover / uncover the sensor while it is watched.
- Glass buttons: drawn in CSS, outlined in pink, exactly where Aura would put the native ones; click them like on the iPhone.
- Keyboard: the height comes from `visualViewport` (a phone's or tablet's on-screen keyboard), toolbars are logged to the console and `Aura._mockTap(id)` simulates a tap on a button.
- Contact card: `contact.add()` shows a simple card (name, company, phone, e-mail) with a button to download the `.vcf`; the vCard is logged to the console.
- Volume buttons: press **+** (or **=**) and **-** while they are watched. Status bar and rotation lock calls are logged and keep their state.
- Bluetooth: one device, **Mock Sensor** (`id` `MOCK-BLE-0001`, service `FFE0`, characteristic `FFE1`: read returns the last value written, notifications send a counter every second).
- Bluetooth: a Nova pen, **60BP-MOCK** (`id` `MOCK-NOVA-0001`), found by an unfiltered scan: once connected it writes a random number on a new sheet every few seconds, with real binary frames split across notifications.
- Bluetooth: a Super Ultra Sharpie, **Neosmartpen_M1-MOCK** (`id` `MOCK-SHARPIE-0001`), found by a scan for its service `19F1`: it speaks NeoLAB protocol 2.0, writes a random number on a new page every 5 seconds once connected, and keeps two notebooks offline. `&sharpie=locked` protects it with the password `1234`.
- Bluetooth: a PLB, **MA_Pouce_M0CK01** (`id` `MOCK-PLB-0001`), that answers the PLB text commands: hold **B** to press its button (held one second: long press).
- Bluetooth: a **MysterBox** (`id` `MOCK-MYSTERBOX-0001`) that speaks the binary protocol and draws its screen in a panel: click = tap, drag = swipe, plus BOOT, PWR, shake and turn buttons. `&mysterbox=watch` simulates the Watch.
- Bluetooth: a Lumen Duo, **Lumen-ZY-Duo** (`id` `MOCK-LUMENDUO-0001`), that speaks the protocol read from its SDK and shows its 160 × 80 display in a panel, with **L** / **R** button presses (single, double, long), a charging toggle and a battery status every 10 seconds.
- `deviceInfo()` returns fake identifiers; screen, appearance and locale come from the desktop browser.
- Flic: `pair()` adds a fake button after 1.5 s. Once reception is armed, keys **1**, **2**, **3** send `single`, `double`, `hold` (any of them sends `down` in `immediate` mode).
- Photo library: a fake library of 120 drawn photos and videos over about two years. `requestAccess()` grants full access (kept in `localStorage`); `&photos=limited`, `&photos=denied` or `&photos=notDetermined` test the other answers. Press **N** to “take” a new photo (sends `photos.change`).
- `quitAppClip()` (any `peer.join` whose timeout overflows) replaces the page with a “closed” notice, as if iOS had killed the app.

The tabs share `localStorage`: a room code saved in one tab is used by the other one after a reload.

## 19. Device drivers: `devices/`

`devices/aura-atom.js` (Electricks **Atom 2**), `devices/aura-peeksmith.js` (Electricks **PeekSmith 3**) `devices/aura-nova.js` (**Nova Pen**, below), `devices/aura-ultrasharpie.js` (**Super Ultra Sharpie**, below), `devices/aura-plb.js` (**PLB**, below), `devices/aura-mysterbox.js` (**MysterBox**, below), `devices/aura-lumenduo.js` (**Lumen Duo**, below), `devices/aura-pitataremote.js` (**PITATA Remote**, below), `devices/aura-pitataboard.js` (**PITATA board**, below) and `devices/aura-iarvel.js` (**Iarvel Pad**, below) drive these devices over `window.Aura.bluetooth`. They run in the main frame.

```js
const atom = await AuraAtom.connect({ timeout: 15, lang: 'en' });
atom.on('click', ({ button }) => console.log('button', button));
await atom.vibrate('..');

const ps = await AuraPeekSmith.connect({ lang: 'en' });
await ps.text('Q♥');
```

Main members: `connect(options)` (`timeout`, `name`, `autoReconnect`, `lang`), `disconnect()`, `vibrate(pattern)`, `battery()`, `on(event, fn)`; Atom: `led(color, { blink })`, `configureButtons()`, `runScript(code)`; PeekSmith: `text(value)`, `clear()`, `brightness()`, `font()`, `align()`, `rotate()`, `subscribeTaps()`. Events: `button`, `press`, `release`, `click`, `longpress`, `status`, `connect`, `disconnect`… Protocols: [Electricks developer docs](https://developers.electricks.info/docs/bluetooth/devices/atom-2).

### Nova Pen: `devices/aura-nova.js`

`AuraNova` reads the **Nova Pen** (Ophaya 60BP optical smartpen) live. Demo: `examples/aura_nova.html`.

```js
const pen = await AuraNova.connect({ lang: 'en' });
pen.on('point', ({ x, y, force, page }) => console.log(x, y, force));
pen.on('stroke', (points) => console.log('stroke of', points.length, 'points'));
pen.on('page', ({ page }) => console.log('new sheet', page));
pen.on('change', () => pen.draw(canvas));
```

The pen does not advertise its service, so `connect()` scans without a filter and keeps the first device whose name contains `60BP`, `AFPEN`, `OPHAYA`, `SMARTPEN` or `APEN`. It needs no pairing and no init command: it subscribes to `69400003-B5A3-F393-E0A9-E50E24DCCA99` and receives about 33 points per second. The pen never says when the tip lifts: AuraNova infers it from sentinel frames, or from 120 ms without a point. A new page id must hold for 5 frames before it counts.

| Member | Meaning |
| --- | --- |
| `connect(options)` | `timeout` (20 s), `name` (exact name instead of the hints), `nameHints`, `autoReconnect` (`true`), `clearOnPageChange` (`true`), `lang`. |
| `disconnect()` | Disconnects and stops reconnecting. |
| `strokes` | Strokes of the current sheet: `[[{ x, y, force }]]`, in pen units (`AuraNova.UNITS_PER_MM` ≈ 23.6 per mm; force 0 to 1023). |
| `page`, `connected`, `name`, `stats` | Current sheet id, connection, pen name, `{ frames, rejects, sentinels, hz }`. |
| `clear()` / `undo()` | Forgets all strokes / the last one. |
| `bounds()` | Bounding box of the ink, or `null`. |
| `draw(canvas, { color, lineWidth, background, maxScale })` | Draws the ink fitted to the canvas. |
| `toDataURL({ width = 500, height = 800, lineWidth = 15 })` | Black ink on white, fitted (JPEG): ready to send to a handwriting recognition service. |
| `toSVG({ color, strokeWidth, margin })` | The ink as SVG, in millimetres. |

Events: `point`, `down` (first point of a stroke), `up` (`{ stroke }`), `stroke` (the finished points), `page`, `change`, `stats` (every second), `discovered` (each device seen while scanning), `status` (`scanning`, `connecting`, `connected`, `reconnecting`, `disconnected`), `connect`, `disconnect`. The decoder is exposed for tests: `AuraNova.decodeFrame`, `AuraNova.FrameAssembler`, `AuraNova.StreamProcessor`.

### Super Ultra Sharpie: `devices/aura-ultrasharpie.js`

`AuraUltraSharpie` reads the **Super Ultra Sharpie**, the NeoLAB smartpen (Neo smartpen M1+, and the other NeoLAB pens: N2, M1, Dimo…) on Ncode paper. It is a different product from the Nova Pen above, with its own protocol. It does what `SuperUltraSharpieManager` and `penplugin` do in acaat_swift with the `NISDK3` pod, in a web page. Demo: `examples/ultrasharpie.html`.

```js
const pen = await AuraUltraSharpie.connect({ lang: 'en' });          // scan 19F1, handshake, password '0000', every notebook
pen.on('point', ({ x, y, force, page }) => console.log(x, y, force));   // Ncode units (2.371 mm), force 0 to 1
pen.on('stroke', (points) => console.log('stroke of', points.length, 'points'));
pen.on('change', () => pen.draw(canvas, { pressure: true }));
await pen.setBeep(false);
const notes = await pen.offlineNotes();                          // written while no phone was connected
const { strokes } = await pen.downloadOffline(notes[0]);
```

The protocol was ported from the source of NeoLAB's iOS SDK (NISDK3): service `19F1` (write `2BA0`, notify `2BA1`) or `4F99F138-…`, packets `C0 … C1` with `7D` escaping, little-endian numbers, handshake version → settings → password → notebooks, and the SDK's dot filter. A locked pen gets `'0000'` once; if it is refused, `connect()` rejects with `{ code: 'password', left }` and `unlock(code)` finishes the connection. Settings (`setBeep`, `setHover`, `setAutoPowerOff`, `setLedColor`, `setSensitivity`, `setName`, `changePassword`…), offline notebooks (`offlineNotes`, `offlinePages`, `downloadOffline`, `deleteOffline`), ink export (`draw`, `toDataURL`, `toSVG`), events and the byte-level protocol: **[ULTRASHARPIE.md](ULTRASHARPIE.md)**.

### PLB: `devices/aura-plb.js`

`AuraPLB` drives the **PLB**, Marc-Antoine's thumb button with a light (nRF52, firmware 010). Demo: `examples/plb.html`.

```js
const plb = await AuraPLB.connect({ lang: 'en' });   // hold the PLB's button meanwhile
plb.on('push', () => console.log('pressed'));
plb.on('release', ({ duration, long }) => console.log('released after', duration, 'ms'));
plb.on('longpress', () => console.log('held one second'));
await plb.light(60);                                   // 60 %; light(0) turns it off
console.log(await plb.battery(), 'mV');
```

The PLB is named `MA_Pouce_XXXXXX` and speaks text over the Nordic UART Service (`6E400001-…`): commands written to `6E400002` end with `\n`, answers come on `6E400003` as `<answer>\r\nOK\r\n`, and the button sends `+BTN: PUSH`, `+BTN: RELEASE` and `+BTN: LONG` with no line ending. Power behaviour, read from the firmware:

- With no app connected, the PLB is only awake while its button is held, and the light turns on after 200 ms. **Hold the button until the page is connected.** Connecting turns the light off, and from then on the button only sends events: the page decides what the light does.
- Once connected it stays on until `autoOff` seconds pass with no press and no command (1 hour by default), `powerOff()`, or the disconnection: a disconnected PLB turns itself off. With `autoReconnect`, the page connects again the next time someone holds the button.
- It turns itself off under 2850 mV; under 2950 mV the battery is low.

| Member | Meaning |
| --- | --- |
| `connect(options)` | `timeout` (20 s), `name` (exact name instead of the hints `MA_POUCE`, `PLB`), `autoReconnect` (`true`), `keepAwake` (`false`, `true` = every 30 s, or seconds), `lang`. |
| `disconnect()` | Disconnects and stops reconnecting (the PLB then turns itself off). |
| `light(percent)` / `lightOff()` | Light level 1 to 100 %, 0 = off. Resolves with the level applied. |
| `battery()` / `batteryStatus()` | Millivolts / `{ millivolts, low }`. |
| `firmware()` | `{ version: '010', build: 'Aug 24 2025 12:00:00' }`. |
| `address()` | Bluetooth address, 12 hex digits. |
| `autoOff(seconds?)` | Reads, or sets and saves, the auto-off delay (at least 60 s). |
| `config()` | Stored configuration: `{ version, autoOff, channel, buttonIds }`. |
| `setKeepAwake(value)` | Sends an empty command periodically so the auto-off never fires. |
| `powerOff()` / `restart()` / `factoryReset()` | `PWROFF`, `RESTART` (the PLB then sleeps unless its button is held), `FACT_RESET`. |
| `send(command)` / `query(command, prefix)` | Raw command / raw command and its answer. |
| `connected`, `pressed`, `level`, `name` | Connection, button held, last light level, PLB name. |

Events: `push`, `release` (`{ duration, long }`), `longpress` (`{ duration }`), `click` (release of a press that was not long), `button` (all, with `{ event }`), `message` (`{ text }`, every answer), `data` (raw text), `discovered`, `status` (`permission`, `scanning`, `connecting`, `connected`, `reconnecting`, `disconnected`), `connect`, `disconnect`. The parser is exposed for tests: `AuraPLB.StreamParser`, `AuraPLB.parseConfig`.

### MysterBox: `devices/aura-mysterbox.js`

`AuraMysterBox` drives the **MysterBox** and the **MysterBox Watch**, the secret displays of MysterSmith. Demo: `examples/mysterbox.html`.

```js
const box = await AuraMysterBox.connect({ lang: 'en', settings: { brightness: 40, volume: 0 } });
await box.text('Q♥', { color: '#ff3b30', only: true });
box.on('tap', () => box.black());
box.on('button', ({ button }) => console.log(button));   // 'boot' or 'power'
await box.showPicture(file, { fit: 'cover' });            // resized, uploaded, shown
if (box.hasMotor) await box.vibrate('double');
```

It covers the whole protocol: text, live drawing, files, images, sounds, robot and dice screens, vibration, battery and motion. Every method, option and event, with the user guide of the device: **[MYSTERBOX.md](MYSTERBOX.md)**.

### Lumen Duo: `devices/aura-lumenduo.js`

`AuraLumenDuo` drives the **Lumen Duo** (Lumen S Eye), a 160 × 80 one-bit display clipped on glasses, with two buttons and a vibration motor. Demo: `examples/lumenduo.html`.

```js
const duo = await AuraLumenDuo.connect({ lang: 'en', brightness: 80 });
await duo.text('Q♥', { color: '#ff3b30', background: '#000' });   // drawn by the page, sent as a picture
await duo.image(file, { dither: true });                          // fitted into 160 × 80, one bit per pixel
duo.on('click', ({ button }) => console.log(button));              // 'left' | 'right'
duo.on('doubleclick', ({ button }) => console.log('double', button));
duo.on('battery', ({ volts, charging }) => console.log(volts, charging));
await duo.vibrate(0.5);
```

The protocol was read from the manufacturer's closed iOS framework (no source, no document): commands written without response to `6E40FF02-B5A3-F393-E0A9-E50E24DCCA9E`, text notifications on `6E40FF03-…` for the buttons (`0K0` … `2K1`), the battery and the firmware version. It was not tested with real glasses. Methods, events, the byte-level protocol and the list of what still needs checking on the device: **[LUMENDUO.md](LUMENDUO.md)**.

### PITATA Remote: `devices/aura-pitataremote.js`

`AuraPitataRemote` drives the **PITATA Remote**, a remote with 14 keys (`0` to `9`, `A` to `D`), a coloured light and a vibration motor. Demo: `examples/pitataremote.html`.

```js
const remote = await AuraPitataRemote.connect({ lang: 'en' });
remote.on('press', ({ key }) => console.log(key));   // '0' … '9', 'a' … 'd'
remote.on('key:a', () => remote.vibrate());
await remote.color('green');                          // red, green, blue, yellow, violet, cyan, white, off
await remote.vibrate(true);                           // long; vibrate() is short
```

Ported from `PitataRemoteSDK.swift` (acaat_swift): the remote is found by its name (`PITATA Remote`), sends ASCII text on `FFF1`, `FFF2` and `FFF3` (`short_5` for a press of key 5) and takes ASCII commands ending with `\r\n` on `FFF2`: `C_<colour>`, `V_short`, `V_long`.

| Member | Meaning |
| --- | --- |
| `connect(options)` | `timeout` (20 s), `name` (exact name instead of the hint `PITATA REMOTE`), `autoReconnect` (`true`), `lang`. |
| `disconnect()` | Disconnects and stops reconnecting. |
| `color(name)` / `lightOff()` | Light colour, one of `AuraPitataRemote.COLORS`. |
| `vibrate(long = false)` | Short or long vibration. |
| `send(command)` | Raw ASCII command (`\r\n` added). |
| `connected`, `lastColor`, `name` | Connection, last colour sent, remote name. |

Events: `press` (`{ key, kind, raw }`), `key:<key>` (one key), `data` (`{ text }`, each notification), `discovered`, `status`, `connect`, `disconnect`. The parser is exposed for tests: `AuraPitataRemote.parseKey`.

### PITATA board: `devices/aura-pitataboard.js`

`AuraPitataBoard` drives the **PITATA board** (Memo Smart Board), a Bluetooth writing slate with a pressure-sensitive stylus. Demo: `examples/pitataboard.html`. It gives the strokes; it does not read the handwriting.

```js
const board = await AuraPitataBoard.connect({ lang: 'en' });
board.on('point', ({ x, y, pressure }) => console.log(x, y, pressure));
board.on('stroke', (stroke) => console.log(stroke.length, 'points'));
board.on('change', () => board.draw(canvas));
console.log(await board.battery(), '%');
```

Ported from `PitataBoardSDK.swift` (acaat_swift) and the maker's BLE document: private service `FEE1` (`FEE2` commands, `FEE3` answers, `FEE4` real-time points). After connecting, the driver writes `BLERTMODE` (the board answers `SETOK`). `FEE4` carries 10-byte records, little-endian: byte 1 bit 0 = stylus down, bytes 2-3 x, 4-5 y, 6-7 pressure. As in the app the points are turned a quarter turn left (`x = y`, `y = −x`); `rotate: false` keeps them raw.

| Member | Meaning |
| --- | --- |
| `connect(options)` | `timeout` (20 s), `name` (exact name instead of the hints `PITATA`, `BOARD`, `MSBOD`, `6BBB`; names with `REMOTE` are skipped), `autoReconnect` (`true`), `rotate` (`true`), `lang`. |
| `disconnect()` | Disconnects and stops reconnecting. |
| `battery()` | Battery level 0 to 100 (standard service `180F`). |
| `startRealtime()` / `send(command)` | Sends `BLERTMODE` again / a raw ASCII command to `FEE2`. |
| `clear()` / `undo()` / `bounds()` | Ink: forget everything / remove the last stroke / bounding box. |
| `draw(canvas, options)` / `toDataURL(options)` / `toSVG(options)` | Ink fitted to a canvas / as a PNG image (black on white) / as SVG. |
| `connected`, `realtime`, `down`, `strokes`, `name` | Connection, `SETOK` received, stylus down, `[[{ x, y, pressure }]]`, board name. |

Events: `point` and `down` (`{ x, y, pressure }`), `up` (`{ stroke }`), `stroke`, `hover` (stylus close, not touching), `change` (strokes), `message` (`{ text }`, answers on `FEE3`), `discovered`, `status`, `connect`, `disconnect`. Decoding is exposed for tests: `AuraPitataBoard.decodeRecord`, `AuraPitataBoard.decodeNotification`.

### Iarvel Pad: `devices/aura-iarvel.js`

`AuraIarvel` drives the **Iarvel Pad**, a Bluetooth writing pad that can also show a time. Demo: `examples/iarvel.html`. It gives the strokes; it does not read the handwriting.

```js
const pad = await AuraIarvel.connect({ lang: 'en' });
pad.on('point', ({ x, y, u, v }) => console.log(u, v));   // u, v from 0 to 1 across the pad
pad.on('change', () => pad.draw(canvas));
await pad.time(21, 45);
```

Ported from `IarvelPadManager` (`IarvelPadSettingsView.swift`, acaat_swift): service `58570001-B5A3-F393-E0A9-E50E24DCCA9E`, advertised, so the scan is filtered on it; `58570002` write without response, `58570003` notify. A drawing notification starts with `58 57`, byte 10 is the number of points, then 5 bytes per point: state (0 = pen up), x and y on two big-endian bytes; a count of 0 ends the stroke. The pad spans about 27293 × 43430 units (`AuraIarvel.WIDTH`, `HEIGHT`). The time command is `58 57 05 24 <counter> <hour> <minute> 00` followed by the first 4 bytes of the SHA-1 of the same bytes with `68 78` in place of `00` (needs `crypto.subtle`, so HTTPS). The app computed x and y as `high × 255 + low`; the driver uses `high × 256 + low`: to be checked on the pad.

| Member | Meaning |
| --- | --- |
| `connect(options)` | `timeout` (20 s), `name` (exact name; any pad with the service otherwise), `autoReconnect` (`true`), `lang`. |
| `disconnect()` | Disconnects and stops reconnecting. |
| `time(hour, minute)` | Shows a time on the pad. |
| `write(bytes)` | Raw bytes to `58570002`. |
| `clear()` / `undo()` / `bounds()` | Ink: forget everything / remove the last stroke / bounding box. |
| `draw(canvas, options)` / `toDataURL(options)` / `toSVG(options)` | Ink fitted to a canvas / as a PNG image (black on white) / as SVG. |
| `connected`, `down`, `strokes`, `name` | Connection, pen down, `[[{ x, y, u, v }]]`, pad name. |

Events: `point` and `down` (`{ x, y, u, v }`), `up` (`{ stroke }`), `stroke`, `change` (strokes), `discovered`, `status`, `connect`, `disconnect`. Decoding is exposed for tests: `AuraIarvel.decodeFrame`, `AuraIarvel.timeCommand`.

## 20. Wire format

Each `link.send(type, data)` is one `Aura.peer.send()` of the JSON object `{ t: type, d: data }`. Types starting with `~` are used by AuraKit:

| `t` | `d` | Purpose |
| --- | --- | --- |
| `~sync` | `null` | Guest → host once connected: “send me your state”. Triggers `sync` on the host. |
| `~req` | `{ id, type, data }` | `request()`. |
| `~res` | `{ id, data }` or `{ id, error }` | Answer to a `~req`. |
| `~state` | `{ name, value, ts, by, full }` | Shared state change; `full: true` when the host sends its states on sync. Newer `ts` wins (ties: higher `by`). |
| `~chunk` | `{ id, i, n, s }` | Piece `i` of `n` of a JSON envelope longer than 60 KB, `s` being up to 16 000 characters. |

## 21. The native `window.Aura` bridge

AuraKit is built on the bridge that Aura Browser and the App Clip inject into trusted pages (HTTPS, main frame, bookmarked domain or the App Clip's domain). You can mix both: everything below stays available as `window.Aura`.

| Function | Returns |
| --- | --- |
| `Aura.capabilities()` | `{ version, appClip, haptics, customHaptics, bluetooth, peer, proximity, deviceInfo, statusBar, orientationLock, systemGestures, volumeButtons, glass, liquidGlass, contacts, keyboard, flic, torch, share, savePhoto, quit }` (a key is missing on older Aura versions) |
| `Aura.deviceInfo()` | `{ userId, vendorId, model, systemName, systemVersion, appClip, modelIdentifier, modelName, idiom, screen, appearance, locale }` (see [section 13](#13-device-info-aurakitdevice); older Aura versions return only the first six) |
| `Aura.haptic(type, options)` / `Aura.haptic({ type: 'pattern', events })` | `impact` (`style`, `intensity`), `notification` (`style`), `selection`, or a pattern. |
| `Aura.prepareHaptics()` | — |
| `Aura.bluetooth.state()`, `requestDevice(o)`, `scan(o)`, `stopScan()`, `connect(id, o)`, `disconnect(id)`, `read(id, s, c)`, `write(id, s, c, data, o)`, `startNotifications(id, s, c)`, `stopNotifications(id, s, c)` | See [section 6](#6-bluetooth-le-aurakitble). |
| `Aura.peer.host({ room, name })` | `{ room, role: 'host' }` once advertising. |
| `Aura.peer.join({ room, name, timeout })` | The host `{ id, name, room, role: 'guest' }`, or rejects with “no device is hosting this room nearby”. |
| `Aura.peer.send(data, { to })` | Strings → `text`, `ArrayBuffer` / typed arrays → `binary`, anything else → `json`. 64 KB max. |
| `Aura.peer.peers()` / `Aura.peer.leave()` | `[{ id, name }]` / — |
| `Aura.proximity.start()` / `stop()` | `{ supported, near }` / — |
| `Aura.quit({ browser = false })` | Never settles: the App Clip crashes on purpose (division by zero). Refused in Aura Browser unless `browser: true` |
| `Aura.share({ text, url, files: [{ data, type, name }] })` | `{ completed, activity, savedToPhotos, images }` (`data` in base64) |
| `Aura.photos.save({ data, type, name })` | `{ saved, type, id }`. Aura Browser only: saves straight to Photos, no share sheet (`data` in base64 or a data URL; the type is read from a data URL). Rejects in the App Clip, where `capabilities().savePhoto` is `false`. |
| `Aura.photos.authorization()` / `requestAccess()` / `chooseMore()` / `list(o)` / `thumbnail(id, o)` / `get(id, o)` / `video(id, o)` | **Proposal**, `capabilities().photoLibrary`: reading the photo library, event `photos.change`. See [PHOTO-LIBRARY.md](PHOTO-LIBRARY.md). |
| `Aura.torch.set(level)` / `on(level = 1)` / `off()` / `get()` | `{ supported, on, level, available }` (level 0 to 1, 0 = off) |
| `Aura.statusBar.set({ hidden, transparent })` / `show({ transparent })` / `hide()` / `get()` | `{ hidden, transparent, fullScreen }` |
| `Aura.orientation.lock(name)` / `unlock()` / `get()` | `{ orientation, locked }` |
| `Aura.systemGestures.defer(edges = 'all')` / `allow()` / `reset()` / `get()` | `{ deferred, default }`. `edges`: `'all'` or some of `'top'`, `'bottom'`, `'left'`, `'right'`. |
| `Aura.volumeButtons.start({ keepVolume })` / `stop()` | `{ volume, keepVolume }` / —; event `volumeButton` `{ button, volume }` |
| `Aura.glass.set({ id, x, y, width, height, fixed, hidden, title, symbol, style, tint, color, fontSize, cornerRadius })` / `frames([{ id, x, y, width, height, fixed, hidden }])` / `remove(id)` / `clear()` | Experimental. Frames in CSS px (document coordinates, or viewport when `fixed`); event `glass.tap` `{ id }` |
| `Aura.flic.start()`, `state()`, `pair()`, `cancelPairing()`, `arm(value)`, `mode(value)`, `connect(id)`, `disconnect(id)`, `forget(id)` | The state `{ started, restored, bluetooth, scanning, scanStatus, armed, mode, lastError, buttons }`. Events `flic.press` `{ id, buttonID, buttonNumber, gesture, timestamp }` (only while armed) and `flic.state`. See [section 11](#11-flic-buttons-aurakitflic). |
| `Aura.keyboard.watch()` / `unwatch()` / `state()` / `hide()` | `{ visible, height, accessoryHeight, duration }`; events `keyboard.show`, `keyboard.hide`, `keyboard.change` with the same object. Main frame only. |
| `Aura.keyboard.set({ accessory, dismissMode })` | `accessory`: `'default'` (WebKit's ⌃ ⌄ Done bar), `'none'`, `'toolbar'`; `dismissMode`: `'none'`, `'onDrag'`, `'interactive'`. |
| `Aura.keyboard.toolbar({ items, style, tint })` / `update(id, changes)` / `reset()` | Native buttons above the keyboard (see [section 9](#9-keyboard-aurakitkeyboard)); event `keyboard.toolbar.tap` `{ id }`. `reset()` puts back WebKit's bar. |
| `Aura.contact.add(card)` | Shows the contact card (see [section 12](#12-contact-cards-and-links-to-other-apps-aurakitcontact)); `card` is a vCard string or the same object as `AuraKit.contact.add()`. |
| `Aura.on(name, fn)` / `Aura.off(name, fn)` | Events; each one is also dispatched on `window` as `aura:<name>`. |

Limits: no motion sensors (Apple blocks Core Motion in App Clips); every new page load closes the link, disconnects Bluetooth devices, stops the proximity sensor and the volume buttons, unlocks the rotation and gives the status bar back to the bookmark's setting, which is why a multi-screen experience should stay on one page (use `#hash` navigation or show/hide sections).
