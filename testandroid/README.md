# Test Android ↔ Aura

A web page on an **Android phone** (Chrome) and a page opened in **Aura Browser** on an iPhone talk to each other over **Bluetooth LE**, with no network and no server. Everything needed is in this folder: upload it as it is.

| File | Opened on | Role |
| --- | --- | --- |
| `index.html` | either | Explains and sends each phone to its page. |
| `aura.html` | iPhone, in **Aura Browser** | Hosts the room with `AuraKit.link({ room, role: 'host' })`. |
| `android.html` | Android, in **Chrome** | Joins the room with `aura-android-link.js`. |
| `dessin.html` | both | Shared drawing: what is drawn on one phone appears on the other. The same page on both: it hosts in Aura, joins in Chrome. |
| `aura-android-link.js` | Android | The guest side of Aura's link, over Web Bluetooth. |
| `dessin.js` | both | The shared drawing (`SharedDrawing`), used by the « Dessin » tab and by `dessin.html`. |
| `aurakit.js`, `aurakit-ui.css`, `aurakit-mock.js` | — | Copies of the framework files (see [Updating](#updating)). |

Both pages show the same things: messages, a button that buzzes the other phone, a round-trip timer and a **shared counter** that stays identical on both phones.

### Shared drawing: « ✏️ Dessin »

In `aura.html` and `android.html`, the **✏️ Dessin** button switches to the drawing **inside the same page**: the Bluetooth link stays open, nothing to choose again (it comes back with **💬 Messages**; `#dessin` at the end of the address opens it directly). `dessin.html` is the same drawing as a page of its own. Draw with a finger on either one: the stroke appears on the other as it is drawn. Colours, two line widths, **Annuler** (removes your own last stroke on both phones) and **Effacer tout** (clears both).

- The board is a fixed 900 × 1200 (3:4) area, so both phones show the same picture whatever their screen.
- Points are grouped while a message is on its way and leave together, so the Android phone, which writes 20 bytes at a time, never falls behind: on a slow link the stroke arrives in bigger steps.
- When the Android phone connects (or reconnects), the iPhone sends it the whole drawing, and it sends back only the strokes drawn while they were apart.
- Simulator: `dessin.html?mock=host` and `dessin.html?mock=join` in two tabs.

## Trying it

1. Upload the folder to your HTTPS domain, which must be in your **Aura bookmarks**.
2. iPhone: open `…/testandroid/aura.html` in **Aura Browser** (not in the App Clip: the browser hosts). It says “waiting for the Android…”.
3. Android: open `…/testandroid/android.html` in **Chrome**, with **Bluetooth** and **location** turned on.
4. **The first time only**, tap **Connecter** (or anywhere on the page): Chrome shows the nearby devices that host the room. Choose **iPhone**, then **Pair / Associer**.
5. Write, buzz, count. Both screens must stay on.

### Automatic connection

- **iPhone:** `aura.html` and `dessin.html` host the room as soon as they open, and accept the Android phone whenever it comes.
- **Android:** Chrome needs one tap and one choice in its list the very first time; no web page can skip that. After that, `android.html` and `dessin.html` connect **by themselves** when they open: Chrome remembers the iPhone (`navigator.bluetooth.getDevices()`), the page waits until it sees it advertise (`watchAdvertisements()`) and connects. The status says “recherche de l’iPhone…” meanwhile.
- **If the link drops** (iPhone page reloaded, out of range, screen locked), the Android page reconnects on its own as soon as the iPhone is back.
- **Depends on Chrome.** Remembering the iPhone from one page load to the next needs Chrome's new Web Bluetooth permissions, still experimental on Android in many versions. Without them, Chrome forgets the iPhone at each load and asks again: the journal then says « ce Chrome ne mémorise pas les appareils (getDevices) ». To turn them on, open `chrome://flags/#enable-web-bluetooth-new-permissions-backend` in Chrome on the Android phone, set **Use the new permissions backend for Web Bluetooth** to **Enabled**, and relaunch Chrome. Choose the iPhone once more; after that the pages reconnect by themselves.
- iOS also changes the iPhone's Bluetooth address from time to time; if the automatic connection stops finding it, one tap on **Connecter** picks it again.
- Whatever Chrome does, switching between messages and drawing never asks again: it happens inside the page.

### Journal

On the Android phone, the **Journal** (and **Journal Bluetooth** in `dessin.html`) shows each step with a 🔵: the room's service, the choice in Chrome's list, GATT connection, service, subscription, name sent, “liaison prête”. If something fails, the last line says where.

The room is `testandroid`. To use another one, add `?room=name` to both addresses (or type it in the Android page): the two must match.

## How it works

Two phones cannot both be Bluetooth “centrals”: one of them has to be the device the other connects to. Chrome on Android cannot play that role, but Aura can. In Aura Browser, `Aura.peer.host()` publishes a Bluetooth LE GATT service (see `fsbrowser/PeerLinkController.swift`). `aura-android-link.js` connects to it the way the App Clip does:

- **Service** of the room: the first 16 bytes of SHA-256(`"aura.peer|room|" + room in lower case`), with the UUID version 4 and variant bits set. For `testandroid` that is `3b7ec81e-33d6-46b8-a228-2222b3580e20`.
- **One characteristic**, `6E1F0001-A0B1-4C2D-8E3F-415552415045`: the guest writes (with response), the host notifies.
- **Packets**: `[header][bytes]`, header = `(kind << 1) | last packet`; kind 0 binary, 1 text, 2 JSON, 3 *hello*. Right after subscribing, the guest sends *hello* with its name: that is when the Aura page sees it connect.
- **Messages**: AuraKit's JSON `{ t: type, d: data }`, including its own types: `~sync` (the guest asks for the shared state), `~state` (shared state), `~req` / `~res` (request and answer), `~chunk` (messages over 60 KB, in pieces).

So `android.html` works with any page that uses `AuraKit.link({ room })` in Aura Browser.

### The library

```js
const link = new AuraAndroidLink({ room: 'testandroid', name: 'Android' });
button.onclick = () => link.connect();              // must come from a tap: Chrome shows its chooser
link.onMessage('chat', (text) => console.log(text));
link.send('chat', 'Hello');                         // resolves true when sent
const count = link.shared('count', 0);              // same name as in the Aura page
count.subscribe((value) => …); count.update((n) => n + 1);
const answer = await link.request('ping', Date.now());   // link.answer('ping', fn) in the Aura page
link.answer('ping', (data) => data);                     // link.request('ping') from the Aura page
link.on('status', (status) => …);   // idle, searching, choosing, connecting, connected, reconnecting, disconnected, error
```

`link.autoConnect({ timeout })` connects without a tap to the iPhone chosen on a previous visit and resolves `true`, or `false` when there is nothing to reconnect to (then `connect()` from a tap). It keeps waiting for the iPhone for `timeout` seconds (default: until `disconnect()`).

Options: `room`, `name` (shown in the Aura page, 20 characters), `autoReconnect` (`true`: after a drop it reconnects to the same iPhone without the chooser), `packetSize` (`20`), `requestTimeout` (10 s).

## On a computer

No Bluetooth needed: the simulator links two tabs. Serve this folder and open:

```text
http://localhost:8770/aura.html?mock=host      (the iPhone)
http://localhost:8770/android.html?mock=join   (the Android phone)
http://localhost:8770/dessin.html?mock=host    (shared drawing, iPhone side)
http://localhost:8770/dessin.html?mock=join    (shared drawing, Android side)
```

```bash
python3 -m http.server 8770
```

## What to know

- **Chrome on Android only.** Web Bluetooth exists in Chrome, Edge and Samsung Internet on Android (and desktop Chrome), not in Firefox and not on iPhone. The page must be served over **HTTPS**.
- **Location.** Android may refuse to scan for Bluetooth devices while location is off.
- **The iPhone must host from Aura Browser.** The App Clip can only join, so it cannot receive the Android phone.
- **Speed.** Each write carries 20 bytes (19 of data), because Web Bluetooth does not tell the page the MTU and Aura does not accept long writes. Short messages are instant; a 150 KB message takes a while. If both phones agree on a bigger MTU, `packetSize` can be raised (at most the MTU − 3).
- **Not tested on real phones yet.** The protocol comes from Aura's source and the exchange was checked in the simulator, which uses another transport: the Bluetooth part (chooser, service, writes, notifications) still has to be tried with an Android phone and an iPhone.

## Updating

`aurakit.js`, `aurakit-ui.css` and `aurakit-mock.js` are copies of the files at the root of the framework. After changing the framework, copy them again from the repository root:

```bash
cp aurakit.js aurakit-ui.css aurakit-mock.js testandroid/
```
