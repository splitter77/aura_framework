# Super Ultra Sharpie

`devices/aura-ultrasharpie.js` drives the **Super Ultra Sharpie**, the NeoLAB smartpen (a Neo smartpen M1+; the other NeoLAB pens, N2, M1, Dimo…, speak the same protocol): live handwriting on Ncode paper, the pen's settings, its password, and the notebooks it keeps in memory while no phone is connected. It goes through Aura's Bluetooth LE bridge (`window.Aura.bluetooth`) and runs in the main frame. Demo: [`examples/ultrasharpie.html`](../examples/ultrasharpie.html).

> **Not the Nova Pen.** The Nova Pen (`devices/aura-nova.js`) is an Ophaya pen, another product with another protocol. The Super Ultra Sharpie is the NeoLAB pen.

It does in a web page what acaat_swift does with the `NISDK3` pod in `SuperUltraSharpieManager.swift` and `penplugin/NeoSmartpenManager.swift`: scan, connect, send the default password `0000`, subscribe to every notebook, collect the strokes and draw them fitted to a view, remember the pen for the next time, and say when the writing pauses (0.8 s without a dot) so the page can run handwriting recognition. It also covers the rest of the SDK that the app did not use: settings, password change, hover, offline notebooks, system performance.

```html
<script src="aurakit-mock.js"></script>               <!-- simulator, only with ?mock=… -->
<script src="devices/aura-ultrasharpie.js"></script>
<script>
  const pen = await AuraUltraSharpie.connect({ lang: 'en' });
  pen.on('point', ({ x, y, force }) => console.log(x, y, force));     // Ncode units, force 0 to 1
  pen.on('stroke', (points) => console.log('stroke of', points.length, 'points'));
  pen.on('page', ({ section, owner, note, page }) => console.log('page', page, 'of notebook', note));
  pen.on('change', () => pen.draw(canvas));
  const image = pen.toDataURL();                                      // black on white, for handwriting recognition
</script>
```

> **Where the protocol comes from.** It was ported from the source of NeoLAB's official iOS SDK, `NISDK3` (in `acaat_swift/Pods/NISDK3`), the one the app uses: same UUIDs, same packets, same handshake, same dot filter. The simulator follows it byte for byte. It was **not tested with a real pen through Aura**. See [What was not checked](#what-was-not-checked).

## Connecting

`AuraUltraSharpie.connect(options)` (or `new AuraUltraSharpie(options)` then `connect()`) does what the SDK and the plugin do:

1. **The remembered pen** (the last one connected on this site, as the app's `LastSuperUltraSharpieUUID`): a direct connection, 5 s at most. If it fails, or there is none:
2. **Scan** for the pen's service, `19F1` (or `19F0` while the pen button is held 3 s, or the 128-bit `4F99F138-…` of newer pens), and keep the first pen found.
3. **Connect**, subscribe to the notification characteristic (`2BA1` or `64CD86B1-…`), wait 0.7 s like the SDK.
4. **Version** (pen model, firmware, protocol), then **settings** (battery, memory, lock…).
5. If the pen is **locked**, send the password once (`'0000'` by default, as the plugin). If it is refused, `connect()` rejects with `{ code: 'password', left }` and the link **stays open**: ask the user for the password and call `pen.unlock(code)`.
6. **Notebooks**: tell the pen to report every notebook (`useNotes('all')`): it sends nothing before that. Then set its clock.

`connect()` resolves when dots can arrive. If the link drops, the driver reconnects on its own (1.5 s, 3 s, 4.5 s, then every 6 s) until `disconnect()` is called (which also forgets the pen, as in the app), and unlocks again with the password that worked. It stops if the password is refused.

| Option | Default | Meaning |
| --- | --- | --- |
| `timeout` | `20` | Seconds to find and to connect. |
| `id` | — | Bluetooth id of a known pen: no scan. |
| `remember` | `true` | Remember the pen in `localStorage` and connect to it directly the next time. |
| `pauseDelay` | `800` | Milliseconds without a dot before the `pause` event (as the app's recognition delay). `0`: no `pause` event. |
| `name` | — | Exact name to look for: unfiltered scan, matched on the name. |
| `nameHints` | — | Parts of the name that are accepted (unfiltered scan), e.g. `['NWP', 'NEO']`. Use it if the service scan finds nothing. |
| `password` | `'0000'` | Sent once if the pen is locked. `null`: never send one automatically. |
| `notes` | `'all'` | Notebooks reported live: `'all'` or `[{ section, owner, note? }]`. |
| `setTime` | `true` | Set the pen clock after connecting. |
| `hover` | — | `true` / `false`: turn hover on or off after connecting. |
| `filter` | `true` | The SDK's dot filter (removes wild dots, see [Dots](#dots)). |
| `clearOnPageChange` | `false` | `true`: a page starts empty each time the pen comes back to it. |
| `autoReconnect` | `true` | Reconnect after an unexpected disconnection. |
| `lang` | browser | `'fr'` or `'en'`, for error messages. |

> **Careful with passwords.** Each wrong password brings the pen closer to a reset: after `maxRetry` wrong attempts (10 on most pens) the pen **erases itself**. That is why the driver tries the default password only once, and why `unlock()` reports the attempts left (`left`).

## Dots

Coordinates are in **Ncode units**: 1 unit = 56/600 inch = **2.371 mm** (`AuraUltraSharpie.UNITS_PER_MM` ≈ 0.42). The origin is the top-left corner of the Ncode page. `force` is 0 to 1 (raw pressure ÷ the pen's maximum pressure). Each point also has `time` (ms since 1970, from the pen clock), `tiltX`, `tiltY` (0 to 180, 90 = upright) and `twist`.

A page is identified by four numbers: **section**, **owner**, **note** (the notebook) and **page**. `pen.page` is the current one, `pen.strokes` its strokes, and `pen.pages` keeps the strokes of every page seen (`'section.owner.note.page'` → strokes), so going back to a page shows its ink again.

Each stroke is an array of points with `section`, `owner`, `note`, `page`, `tip` (`'pen'` or `'eraser'`), `color` (the pen's ink colour, `'#rrggbb'`), `downTime` and `upTime`.

The **dot filter** is the SDK's: it looks at 3 dots at a time and drops a dot that is more than 10 units away from both of its neighbours on the same side (a camera misread). Each dot therefore comes out one dot late; the last ones come out when the tip lifts. `filter: false` gives the raw dots.

## Methods

| Member | Meaning |
| --- | --- |
| `connect()` / `disconnect()` | See above. `disconnect()` also stops the reconnection and forgets the pen. |
| `forget()` | Forgets the remembered pen: the next `connect()` scans. `AuraUltraSharpie.rememberedId()` gives it. |
| `unlock(code)` | Sends the password of a locked pen. Resolves once unlocked; rejects with `{ code: 'password', left }` if wrong, `{ code: 'reset' }` if the pen reset. |
| `changePassword(old, new)` | 4 digits; `old` is `'0000'` when the pen has no password. The pen stays unlocked. `'0000'` cannot be a new password. |
| `requestSettings()` | Reads the settings again (also sets `pen.settings`). |
| `setTime(date)` | Pen clock (default now). |
| `setAutoPowerOff(minutes)` | Minutes without use before the pen turns off. |
| `setCapOff(on)` / `setAutoPowerOn(on)` | Closing the cap turns it off / pressing the tip or opening the cap turns it on. |
| `setBeep(on)` | Pen sounds. |
| `setHover(on)` | `hover` events while the tip is just above the paper (not every pen). |
| `setOfflineSave(on)` | Keep what is written while no phone is connected. |
| `setLedColor(color)` | `'violet'`, `'blue'`, `'gray'`, `'yellow'`, `'pink'`, `'mint'`, `'red'`, `'black'`, `'#rrggbb'` or `0xRRGGBB`. |
| `setSensitivity(step)` | Pressure sensitivity: 0 (most sensitive) to 4 on FSR pens, 0 to 100 on FSC pens (`pen.info.pressureSensor`). |
| `setName(name)` | Bluetooth name (16 bytes at most). |
| `useNotes(list)` | Notebooks reported live: `'all'` or `[{ section, owner, note? }]` (no `note` = every notebook of that owner). |
| `systemInfo()` / `setPerformance('low' \| 'high')` | Dot rate of recent pens. |
| `offlineNotes()` | Notebooks stored in the pen: `[{ section, owner, note }]`. |
| `offlinePages(notebook)` | Page numbers stored for one notebook. |
| `downloadOffline(notebook, { pages, deleteAfter, onProgress, timeout })` | Downloads the strokes stored for a notebook (or some `pages`). Resolves with `{ section, owner, note, strokes }`. `deleteAfter: true` erases them from the pen once sent. |
| `deleteOffline(notebooks)` / `deleteOfflinePages(notebook, pages)` | Erases notebooks / pages from the pen memory. Resolves with the ids erased. |
| `clear({ all })` / `undo()` | Forgets the strokes of the current page (of every page with `all: true`) / the last stroke. |
| `bounds(strokes)` | Bounding box of the ink in Ncode units, or `null`. |
| `draw(canvas, { strokes, color, lineWidth, background, maxScale, pressure, useInkColor, showEraser })` | Draws the ink fitted to the canvas, like the plugin's `NeoSmartpenDrawView` (`maxScale` 15 px per unit, 90 % of the view). `pressure: true`: the line width follows the force. `strokes`: draw other strokes (e.g. offline ones). |
| `toDataURL({ strokes, width = 500, height = 800, lineWidth = 15 })` | Black ink on white, fitted (JPEG): ready for a handwriting recognition service (Google Vision, OpenAI…), as `SuperUltraSharpieManager` does in the app. |
| `toSVG({ strokes, color, strokeWidth, margin })` | The ink as SVG, in millimetres. |
| `connected`, `linked`, `name`, `id`, `info`, `settings`, `battery`, `page`, `strokes`, `pages`, `stats` | State. `linked`: Bluetooth up (maybe still locked); `connected`: unlocked, dots arrive. `info`: `{ deviceName, firmware, protocol, subName, mac, pressureSensor, compression }`. `settings`: `{ locked, retryCount, maxRetry, battery, charging, memoryUsed, autoPowerOff, maxPressure, capOff, autoPowerOn, beep, hover, offlineSave, sensitivity, name, … }`. |

Requests go one at a time; each waits for the pen's answer (5 s) and rejects with `{ code: 'timeout' }` or `{ code: 'refused', errorCode }`.

## Events

`pen.on(name, fn)` returns a function that removes the listener.

| Event | Detail |
| --- | --- |
| `point` | `{ x, y, force, time, tiltX, tiltY, twist, section, owner, note, page, tip, color }` for each dot. |
| `down` | Same, first point of a stroke. |
| `up` / `stroke` | `{ stroke }` / the finished stroke. |
| `page` | `{ key, section, owner, note, page }` when the pen writes on another page. |
| `change` | The strokes of the current page, after each change: redraw here. |
| `hover` | `{ x, y, section, owner, note, page }` while hovering (if turned on). |
| `dotError` | The camera could not read the paper: `{ force, brightness, exposureTime, code, … }`. |
| `info` / `settings` | Version / settings answers. |
| `battery` | `{ level, charging }` (from the settings) and `lowBattery` `{ level }` when the pen warns. |
| `powerOff` | `{ reason }`: `timeout`, `lowBattery`, `update`, `powerButton`, `capClosed`, `error`, `usb`, `passwordError`. The pen then drops the link. |
| `setup` | `{ type }` when a setting was applied. |
| `password` | `{ retryCount, maxRetry, left, wrong }` when the pen asks for its password. |
| `authorized` | The pen is unlocked. |
| `offlineStart` / `offlineProgress` | `{ strokes, size }` / `{ percent }` during `downloadOffline`. |
| `pause` | `{ strokes, page }` when no dot came for `pauseDelay` ms after the tip lifted: run the handwriting recognition here (`toDataURL()`), as the app does. |
| `stats` | `{ dots, hz }` every second. |
| `status` | `{ state }`: `permission`, `scanning`, `connecting`, `handshake`, `password`, `connected`, `reconnecting` (with `attempt`), `disconnected`. |
| `connect`, `disconnect`, `discovered` | Connection (`{ name, id, info, settings }`), disconnection (`{ manual }`), each device seen while scanning. |

## Protocol

Protocol 2.0 of NeoLAB, as `NISDK3` implements it.

**Bluetooth.** Service `19F1` with write `2BA0` and notify `2BA1`; newer pens: service `4F99F138-9D53-5BFA-9E50-B147491AFE68`, write `8BC8CC7D-88CA-56B0-AF9A-9BF514D0D61A`, notify `64CD86B1-2256-5AEB-9F04-2CAF6C60AE57`. Pens in pairing mode (button held 3 s) advertise `19F0`. Writes are **with response**, in 20-byte chunks (the SDK's size until it learns the MTU).

**Packets.** `C0` · command · [error code, only in answers from the pen, command ≥ `0x80`] · length (2 bytes) · payload · `C1`. Inside, `C0`, `C1` and `7D` are sent as `7D` followed by the byte XOR `0x20`. **Every number is little-endian.** Strings are fixed-size, padded with zeros.

### Requests

| Command | Payload | Answer |
| --- | --- | --- |
| `01` version | 16 × `00` (connection code), app type `1211`, app version (16), protocol `"2.18"` (8) | `81`: device name (16), firmware (16), protocol (8), sub-name (16), type (2), MAC (6), pressure sensor (1: 0 FSR, 1 FSC), … byte 69 = compression (protocol ≥ 2.22) |
| `04` settings | — | `84`: lock, max retry, retry count, time (8), auto power off (2), max pressure (2), memory %, cap off, auto power on, beep, hover, battery (bit 7 = charging), offline save, sensitivity, USB mode, down-sampling, name (16), … (64 bytes) |
| `02` password | password (16) | `82`: status (0 wrong, 1 ok, 2 reset), retry count, max retry |
| `03` change password | `01`, old (16), new (16) | `83`: retry count, max retry (error code ≠ 0 = refused) |
| `05` setting | type, value | `85`: type. Types: 1 time (8), 2 auto power off (2), 3 cap off, 4 auto power on, 5 beep, 6 hover, 7 offline save, 8 LED (`00` B G R `FF`), 9 FSR step, 12 name (length + 16), 13 FSC step |
| `11` notebooks | count (2) = `FFFF` for all, or count + (section·owner (4), note (4) or `FFFFFFFF`) each | `91` |
| `07` / `06` system | — / `01 FE FE FE FE` + step (4) | `87` (128 bytes: enabled, …, step at 5) / `86`: type, status |
| `21` offline notebooks | section·owner (4), `FFFFFFFF` = all | `A1`: count (2), then section·owner (4) + note (4) each |
| `22` offline pages | section·owner (4), note (4) | `A2`: section·owner, note, count (2), pages (4 each) |
| `23` offline data | option (1 delete, 2 keep), compression (1), section·owner, note, page count (4), pages (4 each) | `A3`: stroke count (4), size (4), compressed, then `24` packets |
| `A4` offline ack | **error code** (0 ok, 1 failed), length, packet id (2), continue (1) / stop (0) | — |
| `25` / `27` erase | section·owner, count (1), notes (4 each) / section·owner, note, count (1), pages | `A5` / `A7`: count, ids |

`section·owner` is `section << 24 | owner` (owner on 24 bits).

### Events from the pen

| Command | Payload |
| --- | --- |
| `69` pen down | counter, time (8), tip (0 pen, 1 eraser), colour (ARGB, 4) |
| `6B` page | counter, section·owner (4), note (4), page (4). Old pens: `64` without the counter. |
| `6C` dot | counter, time delta (ms), force (2), x (2), y (2), x fraction (1/100), y fraction, tilt x, tilt y, twist (2). Old pens: `65` without the counter. |
| `6A` pen up | counter, time (8), dot count (2), image counts (4 × 2) |
| `63` up/down (old pens) | 0 down / 1 up, time (8), tip, colour |
| `6F` hover | time delta, x (2), y (2), fractions |
| `68` / `6D` dot error | force, brightness, exposure, … |
| `61` low battery | level % |
| `62` power off | reason |
| `24` offline packet | packet id (2), compressed, size before (2), size after (2), position (0 first, 1 middle, 2 last), section·owner, note, stroke count (2), then the (zlib) data: per stroke page (4), down time (8), up time (8), tip, colour (4), dot count (2), then 16 bytes per dot (the 13 bytes of a dot, 2 reserved, checksum = sum of the 15 bytes) |

Compressed offline data is zlib (`compress()`); the driver inflates it with `DecompressionStream('deflate')` (iOS 16.4 and later). On an older iOS it asks the pen for uncompressed data.

## Simulator

With `?mock=host` or `?mock=join`, `aurakit-mock.js` adds a fake Super Ultra Sharpie, **Neosmartpen_M1-MOCK** (`id` `MOCK-SHARPIE-0001`), found by the service scan. It answers the whole handshake, the settings and the system requests, and once told which notebooks to report, it writes a random number on a new page of notebook `3.27.603` every 5 seconds, with real packets in 20-byte notifications and one wild dot that the filter removes. It keeps two notebooks offline (`3.27.603`, pages 1 and 2, and `3.27.610`, page 5), sent compressed packet by packet, waiting for each ack. Add `&sharpie=locked` to protect it with the password **1234** (the automatic `0000` is then refused, as on a real locked pen).

```text
http://localhost:8770/examples/ultrasharpie.html?mock=host
http://localhost:8770/examples/ultrasharpie.html?mock=host&sharpie=locked
```

## What was not checked

The simulator was built from the same reading of the SDK, so it cannot catch a misreading. With a real pen through Aura, check:

- **Service scan.** The driver scans for `19F1`, `19F0` and the 128-bit service. If Aura's bridge does not filter on them, or the pen does not advertise them, use `nameHints: ['NWP', 'NEO']` (or the exact `name`).
- **Writes of 20 bytes with response.** The SDK writes with response; the version request (45 bytes) is split in 3 writes. If the handshake times out at `version`, this is the first suspect.
- **Notifications larger than 20 bytes.** Offline packets can be long; the parser reassembles them from `C0` to `C1`, whatever the notification size.
- **Maximum pressure.** `force` divides by `maxPressure` from the settings; a pen that reports 0 is divided by 256.
- **Not ported:** firmware update (`31`/`32`/`B1`/`B2`), pen profiles (`41`/`C1`), and the Touch-and-play sound pen commands (`73`–`77`, `F4`, `F5`). The encrypted connection code (`KeyEncoder`) is left at zeros, as when the SDK has no encoder.
