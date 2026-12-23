# AuraKit

A small framework for building web pages that run in **Aura Browser** and the **AuraClip App Clip** on iPhone.

It is one script with no dependencies and no build step. It wraps the native `window.Aura` bridge and takes care of the parts every page would otherwise rewrite:

| Module | What it gives you |
| --- | --- |
| `AuraKit.ready()` | Tells you where the page is running: Aura Browser, App Clip, an iframe, the desktop simulator, or a plain browser (with the reason). |
| `AuraKit.haptics` | One-line haptics (`tap()`, `success()`…), named patterns (`preset('heartbeat')`), Morse code, continuous buzz, automatic warm-up, `navigator.vibrate` fallback. |
| `AuraKit.link()` | **Link between two iPhones** over Bluetooth: automatic pairing, automatic reconnection, typed messages, request/answer, sync on connect, **shared state**, and messages **larger than 64 KB**. |
| `AuraKit.ble` | Bluetooth LE devices: scan, connect, read, write (with chunking), notifications, automatic reconnection. |
| `AuraKit.proximity` | Proximity sensor. |
| `AuraKit.flic` | **Flic 2 buttons**: pairing, single / double / hold or instant press, actions per gesture and per button, `data-flic` elements clicked without code. |
| `AuraKit.statusBar` | Show or hide the iOS status bar at any time (`hide()`, `show()`, `toggle()`). |
| `AuraKit.systemGestures` | Edge swipes: the first one goes to the page instead of iOS (`defer()`, `allow()`, `reset()`). |
| `AuraKit.orientation` | Lock the screen rotation (`lock('portrait')`, `lock()` = as it is now, `unlock()`). |
| `AuraKit.volumeButtons` | The volume buttons as triggers, without changing the volume or showing the iOS indicator. |
| `AuraKit.keyboard` | Native buttons above the keyboard, text formatting bar, input bar glued to the keyboard. |
| `AuraKit.experimental.glass` | **Experimental.** Native Liquid Glass buttons (iOS 26) over HTML elements: `<button data-aura-glass>`. |
| `AuraKit.camera` | Camera, torch with power level, JPEG snapshots. |
| `AuraKit.share()` | iOS share sheet: text, link, images (Save Image to Photos), files. |
| `AuraKit.savePhoto()` | Saves an image straight to Photos in Aura Browser (share sheet in the App Clip). |
| `AuraKit.brightness` | Read, set, fade and restore native screen brightness in Aura Browser and AuraClip. |
| `AuraKit.stayAwake()` | Prevent automatic locking with the AuraClip native bridge. |
| `AuraKit.keepScreenAwake()` | Keeps the screen on while the page is on screen (Screen Wake Lock API, nothing native needed). |
| `AuraKit.contact` | Contact card (virtual business card) ready to save: native sheet in Aura, `.vcf` file elsewhere. Links to other apps (`whatsapp://`, `shortcuts://`…) open them with no code. |
| `AuraKit.device()` | Device identifiers. |
| `AuraKit.registerDevice()` | Records each phone that opened the App Clip in a `devices_appcliped/` folder on your server (with `server/aurakit-devices.php`). `AuraKit.checkDevice()` sends a phone whose file says `"off"` to another page; `server/aurakit-admin.php` lists the phones and turns them off or on. |
| iframes | A page inside an iframe gets the same API through its parent page (Aura itself does not answer iframes). |

Optional add-ons:

| File | What it gives you |
| --- | --- |
| `aurakit-ui.css` + `aurakit-ui.js` | iOS-style dark theme, connection pill, link log, room code form, toast, screen flash, full-screen reveal, all usable with plain HTML attributes. |
| `aurakit-i18n.js` | Translate a page with HTML attributes (`data-en="…"`), language switch, `t('Bonjour', 'Hello')` in JavaScript. |
| `aurakit-mock.js` | Desktop simulator of `window.Aura`: test two iPhones with two browser tabs. |
| `devices/` | Ready-made drivers for the Electricks **Atom 2** and **PeekSmith 3**, the AuraPeek, the **Nova Pen**, the **Super Ultra Sharpie**, the **PLB** thumb button, the **MysterBox** / MysterBox Watch, the **Lumen Duo** glasses display, the **PITATA Remote**, the **PITATA board** writing slate and the **Iarvel Pad**. |

## Quick start

```html
<!doctype html>
<html>
<head>
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <link rel="stylesheet" href="aurakit-ui.css">
  <script src="aurakit-mock.js"></script>   <!-- simulator, only active with ?mock=… -->
  <script src="aurakit.js"></script>
  <script src="aurakit-ui.js"></script>
</head>
<body class="ak">
  <span data-aura-status></span>
  <button class="ak-btn" id="buzz" data-aura-needs-peer>Buzz the other iPhone</button>

  <script>
    const link = AuraKit.link();                       // pairs Aura Browser and the App Clip by itself

    document.getElementById('buzz').onclick = () => link.send('buzz');
    link.onMessage('buzz', () => AuraKit.haptics.preset('double'));
  </script>
</body>
</html>
```

Open it in Aura Browser on your iPhone, then scan your Aura tag with a second iPhone: the App Clip opens the same page, the two iPhones connect, and the button buzzes the other phone.

### Shared state in three lines

```js
const score = AuraKit.link().shared('score', 0);
score.subscribe((value) => { scoreEl.textContent = value; });
plusButton.onclick = () => score.update((n) => n + 1);
```

Both iPhones always show the same value. A guest that connects late gets the host's value.

## Requirements

- **Aura Browser** on your iPhone; the **AuraClip** App Clip, opened from your Aura tag or link, on the second iPhone.
- The page must be served over **HTTPS**, on a domain that is in your **Aura bookmarks** (in the App Clip: the domain of the page the App Clip opened). Aura only gives native features to those pages, in the main frame.
- Both screens must stay on: locking a phone or leaving the page closes the Bluetooth link.

Outside Aura, every call still works and does nothing harmful: `AuraKit.ready()` resolves with `available: false` and a `reason`, haptics fall back to `navigator.vibrate`, and the link status is `unavailable`.

## Testing on a computer

Include `aurakit-mock.js` before `aurakit.js` and serve the folder:

```bash
python3 -m http.server 8770
```

Then open two tabs of the same browser:

- `http://localhost:8770/examples/?mock=host` behaves like Aura Browser (host)
- `http://localhost:8770/examples/?mock=join` behaves like the App Clip (guest)

The link, messages, shared state, rooms and iframes work between the two tabs. Haptics are logged to the console. Press **P** to cover the proximity sensor, **+** and **-** for the volume buttons. Bluetooth shows nine fake devices: **Mock Sensor**, that sends a counter every second; **60BP-MOCK**, a Nova pen that writes a random number every few seconds; **Neosmartpen_M1-MOCK**, a Super Ultra Sharpie that writes a number on a new page every 5 s and keeps two notebooks offline (`&sharpie=locked` protects it with the password 1234); **MA_Pouce_M0CK01**, a PLB whose button you press by holding **B**; **MysterBox**, with its screen and buttons in a panel (add `&mysterbox=watch` for the Watch); **Lumen-ZY-Duo**, a Lumen Duo with its display and L / R buttons in a panel; **PITATA Remote-M0CK**, a PITATA Remote with its 14 keys and its light in a panel; **PITATA-BOARD-MOCK**, a PITATA board that writes a random number every few seconds; and **Iarvel-M0CK**, an Iarvel Pad that does the same.

## Examples and templates

| Path | Shows |
| --- | --- |
| [`examples/haptics.html`](examples/haptics.html) | Every haptic, presets, Morse, played here or on the other iPhone |
| [`examples/sensors.html`](examples/sensors.html) | Environment, device identifiers, proximity, camera, torch, photo sent to the other iPhone |
| [`examples/share.html`](examples/share.html) | Share sheet: photo from the camera or the library with a caption, Save Image to Photos, link, file |
| [`examples/quit.html`](examples/quit.html) | Quit the App Clip with one button (native division by zero) |
| [`examples/brightness.html`](examples/brightness.html) | Screen brightness, fades, reset and AuraClip’s native idle timer |
| [`examples/screen.html`](examples/screen.html) | Status bar, rotation lock, volume buttons as triggers |
| [`examples/keyboard.html`](examples/keyboard.html) | Formatting bar, your own buttons above the keyboard, input bar glued to the keyboard |
| [`examples/glass.html`](examples/glass.html) | Liquid Glass buttons (experimental): styles, symbols, fixed bar, scrolling |
| [`examples/bluetooth.html`](examples/bluetooth.html) | Scan, connect, notifications, write, PeekSmith |
| [`examples/peek.html`](examples/peek.html) | AuraPeek: text, cards, brightness, rotation |
| [`examples/aura_nova.html`](examples/aura_nova.html) | Nova Pen: live handwriting, SVG and OCR image export |
| [`examples/ultrasharpie.html`](examples/ultrasharpie.html) | Super Ultra Sharpie (NeoLAB smartpen, not the Nova Pen): live handwriting, pressure, password, settings, offline notebooks, SVG and OCR image export |
| [`examples/plb.html`](examples/plb.html) | PLB thumb button: button events, light, battery, auto-off |
| [`examples/mysterbox.html`](examples/mysterbox.html) | MysterBox and Watch: text, live drawing, pictures, robot, sounds, vibration, sensors |
| [`examples/lumenduo.html`](examples/lumenduo.html) | Lumen Duo glasses display: text in colour, pictures, buttons, brightness, vibration, battery |
| [`examples/pitataremote.html`](examples/pitataremote.html) | PITATA Remote: the 14 keys, light colour, short and long vibration |
| [`examples/pitataboard.html`](examples/pitataboard.html) | PITATA board (Memo Smart Board): live drawing, pressure, battery, SVG and image export |
| [`examples/iarvel.html`](examples/iarvel.html) | Iarvel Pad: live drawing, time shown on the pad, SVG and image export |
| [`examples/counter.html`](examples/counter.html) | Shared state |
| [`examples/chat.html`](examples/chat.html) | Messages, request/answer (round trip), screen flash, reveal, 200 KB message |
| [`examples/card.html`](examples/card.html) | Performer picks a card, spectator sees it; sync for a guest that connects late |
| [`server/`](server/) | Record App Clip phones and turn them on or off: demo page, blocked page, PHP scripts, files to upload |
| [`examples/frames/`](examples/frames/) | AuraKit inside an iframe |
| [`templates/starter/`](templates/starter/) | Starting point for a one-iPhone page |
| [`templates/two-iphones/`](templates/two-iphones/) | Starting point for a performer / spectator page, in French and English |

## Standalone folder

[`standalone/`](standalone/) holds every example and template with all the files they need (AuraKit, styles, translations, simulator, device drivers), with the paths rewritten so the folder works on its own: copy it to any HTTPS server, or run `python3 -m http.server 8770` inside it and open `http://localhost:8770/?mock=host`. It is generated: after changing the framework, the examples or the templates, run `scripts/build-standalone.sh` again.

## Files

```
aurakit.js          The framework (required)
aurakit-mock.js     Desktop simulator (only with ?mock=…, never inside Aura)
aurakit-ui.css      iOS-style dark theme (optional)
aurakit-ui.js       UI helpers and HTML attributes (optional)
aurakit-i18n.js     Translations (optional)
devices/            Atom 2, PeekSmith 3, AuraPeek, Nova Pen, Super Ultra Sharpie, PLB, MysterBox, Lumen Duo, PITATA Remote, PITATA board and Iarvel Pad drivers (optional)
server/             aurakit-devices.php (registerDevice, checkDevice), aurakit-admin.php and a demo to upload (optional, PHP)
examples/           One short HTML file per feature
templates/          Pages to copy and start from
docs/API.md         Full reference
docs/MYSTERBOX.md   MysterBox guide and driver reference
docs/LUMENDUO.md    Lumen Duo driver reference and protocol
docs/ULTRASHARPIE.md Super Ultra Sharpie driver reference and protocol
```

## Documentation

**[docs/API.md](docs/API.md)** documents every function, option, event and HTML attribute, the message format between the two iPhones, and the native `window.Aura` bridge underneath. **[docs/MYSTERBOX.md](docs/MYSTERBOX.md)** is the guide to the MysterBox: hardware, buttons, driver and protocol. **[docs/ULTRASHARPIE.md](docs/ULTRASHARPIE.md)** is the Super Ultra Sharpie driver: connection, password, settings, offline notebooks and protocol.
