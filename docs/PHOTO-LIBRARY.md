# Reading the photo library: `Aura.photos` (proposal)

> **Status: proposal.** AuraKit (`AuraKit.photos`) and the simulator (`aurakit-mock.js`) already implement this
> contract. Aura Browser has to implement the native side described here; until it does, `AuraKit.photos.supported`
> is `false` and pages fall back to the iOS photo picker (`<input type="file">`).

Today the bridge can only **add** to Photos (`Aura.photos.save`, “add only” permission). A web page cannot read the
library: the photo picker gives it the photos the user taps, one import at a time. This proposal lets a trusted page
(HTTPS, bookmarked domain, main frame) **read** the library through PhotoKit, so a page such as a gallery can show the
iPhone's photos and stay in sync by itself.

## Capability

`Aura.capabilities().photoLibrary === true` when the functions below exist.

- **Aura Browser:** yes.
- **App Clip:** `false`. Apple does not give App Clips the Photos framework (`save` is already unavailable there).

## Permission

Needs `NSPhotoLibraryUsageDescription` in Aura Browser's `Info.plist` (read and write access), for example
“Pages you trust can show your photos.” The existing `NSPhotoLibraryAddUsageDescription` only covers adding.

| Function | Returns |
| --- | --- |
| `Aura.photos.authorization()` | `{ status }`: `'notDetermined'`, `'authorized'`, `'limited'`, `'denied'` or `'restricted'` (`PHPhotoLibrary.authorizationStatus(for: .readWrite)`). Never shows a prompt. |
| `Aura.photos.requestAccess()` | `{ status }` after the iOS prompt (`PHPhotoLibrary.requestAuthorization(for: .readWrite)`). Shows the prompt only when the status is `notDetermined`; otherwise answers at once. Must be called from a user gesture on the page (AuraKit does). |
| `Aura.photos.chooseMore()` | `{ status }`. With `limited` access, shows the iOS picker to change which photos the app may see (`PHPhotoLibrary.shared().presentLimitedLibraryPicker(from:)`); resolves once it is closed. With `authorized` it does nothing. |

Every function below rejects with `"Aura: no access to the photo library (<status>)."` when the status is neither
`authorized` nor `limited`.

## Listing

```js
Aura.photos.list({ offset: 0, limit: 500, media: 'all', sort: 'date' })
// → { total: 5321, items: [ { id, type, subtype, date, modified, width, height, duration, favorite, hidden, burst, name }, … ] }
```

| Option | Default | Meaning |
| --- | --- | --- |
| `offset`, `limit` | `0`, `500` | Page of the result (max `limit`: 2000). |
| `media` | `'all'` | `'all'`, `'image'` or `'video'`. |
| `since` | none | Milliseconds since 1970: only assets whose `modified` is later (to fetch changes). |
| `sort` | `'date'` | `'date'` (creation date, oldest first) or `'modified'`. |

`PHAsset.fetchAssets(with: options)` with `sortDescriptors` on `creationDate`, `includeHiddenAssets = false`,
`includeAllBurstAssets = false`; `offset`/`limit` index into the `PHFetchResult` (no need to load everything).

| Field | Meaning |
| --- | --- |
| `id` | `asset.localIdentifier`. |
| `type` | `'image'`, `'video'` (or `'audio'`, `'unknown'`). |
| `subtype` | Array among `'live'`, `'panorama'`, `'hdr'`, `'screenshot'`, `'portrait'`, `'slomo'`, `'timelapse'`, `'cinematic'`, `'spatial'` (from `mediaSubtypes`). |
| `date` | `creationDate` in ms since 1970 (`null` if unknown). |
| `modified` | `modificationDate` in ms. |
| `width`, `height` | `pixelWidth`, `pixelHeight`. |
| `duration` | Seconds (videos), else `0`. |
| `favorite` | `isFavorite`. |
| `name` | Original file name (`PHAssetResource.assetResources(for:).first?.originalFilename`), or `null`. Optional: can be slow, so only when asked with `{ names: true }`. |

## Images

```js
Aura.photos.thumbnail(id, { size: 360, quality: 0.8 })
// → { data: '<base64>', type: 'image/jpeg', width, height }
Aura.photos.get(id, { maxSize: 2048, quality: 0.9 })
// → { data: '<base64>', type: 'image/jpeg', width, height, name }
```

- `thumbnail`: `PHImageManager.requestImage(for:targetSize:contentMode: .aspectFill, options:)` with
  `deliveryMode = .highQualityFormat`, `resizeMode = .fast`, `isNetworkAccessAllowed = true`; the smaller side is
  about `size` px. Encoded as JPEG. Called a lot (one per grid cell): keep it fast and allow several at once.
- `get`: the image for full-screen display, the longer side at most `maxSize` px (`0` = full size), JPEG
  (HEIC converted). `isNetworkAccessAllowed = true` so iCloud photos are downloaded.
- For a video, `thumbnail` gives its poster frame and `get` gives a still; use `video()` to play it.

```js
Aura.photos.video(id, { quality: 'medium' })
// → { data: '<base64>', type: 'video/mp4', duration, width, height }
```

`PHImageManager.requestExportSession(forVideo:options:exportPreset:)` to MP4 (`'low'`, `'medium'`, `'high'` →
`AVAssetExportPresetLowQuality`, `…MediumQuality`, `…HighestQuality`). Videos can be large: the page should call it
only when the user opens one.

All three reject with `"Aura: photo <id> not found."` when the asset no longer exists.

### Optional, faster: URLs instead of base64

If Aura registers a `WKURLSchemeHandler` for `aura-photo:`, it can also return a URL the page puts straight in
`<img src>` or `<video src>`, with no base64 round trip:

- `aura-photo://thumb/<urlencoded id>?size=360`
- `aura-photo://image/<urlencoded id>?maxSize=2048`
- `aura-photo://video/<urlencoded id>` (answer byte ranges for `<video>`)

`thumbnail()`, `get()` and `video()` then add `url` to their result. AuraKit uses `url` when present and `data`
otherwise, so this can come later.

## Changes

Event `photos.change` (`Aura.on('photos.change', fn)`), from `PHPhotoLibraryChangeObserver`, at most once a second:

```js
{ inserted: ['id', …], removed: ['id', …], changed: ['id', …] }
```

Fill the arrays from `PHFetchResultChangeDetails` when it is easy; empty arrays are allowed and mean “something
changed, list again”. Also sent when the authorization changes (limited selection edited, access given in Settings).

## Swift sketch

```swift
import Photos

func authorization() -> [String: Any] { ["status": statusName(PHPhotoLibrary.authorizationStatus(for: .readWrite))] }

func list(_ o: [String: Any]) throws -> [String: Any] {
    try requireAccess()
    let options = PHFetchOptions()
    options.sortDescriptors = [NSSortDescriptor(key: (o["sort"] as? String) == "modified" ? "modificationDate" : "creationDate", ascending: true)]
    if let since = o["since"] as? Double {
        options.predicate = NSPredicate(format: "modificationDate > %@", Date(timeIntervalSince1970: since / 1000) as NSDate)
    }
    let media = o["media"] as? String ?? "all"
    let result = media == "all" ? PHAsset.fetchAssets(with: options)
                                : PHAsset.fetchAssets(with: media == "video" ? .video : .image, options: options)
    let offset = max(0, o["offset"] as? Int ?? 0)
    let limit = min(2000, max(1, o["limit"] as? Int ?? 500))
    var items: [[String: Any]] = []
    if offset < result.count {
        for i in offset..<min(result.count, offset + limit) {
            let a = result.object(at: i)
            items.append([
                "id": a.localIdentifier,
                "type": a.mediaType == .video ? "video" : a.mediaType == .image ? "image" : "unknown",
                "subtype": subtypeNames(a.mediaSubtypes),
                "date": a.creationDate.map { $0.timeIntervalSince1970 * 1000 } as Any,
                "modified": a.modificationDate.map { $0.timeIntervalSince1970 * 1000 } as Any,
                "width": a.pixelWidth, "height": a.pixelHeight,
                "duration": a.duration, "favorite": a.isFavorite,
            ])
        }
    }
    return ["total": result.count, "items": items]
}

func thumbnail(_ id: String, size: CGFloat, quality: CGFloat, done: @escaping (Result<[String: Any], Error>) -> Void) {
    guard let asset = PHAsset.fetchAssets(withLocalIdentifiers: [id], options: nil).firstObject else { return done(.failure(notFound(id))) }
    let opts = PHImageRequestOptions()
    opts.deliveryMode = .highQualityFormat
    opts.resizeMode = .fast
    opts.isNetworkAccessAllowed = true
    let scale = size / CGFloat(max(1, min(asset.pixelWidth, asset.pixelHeight)))
    let target = CGSize(width: CGFloat(asset.pixelWidth) * scale, height: CGFloat(asset.pixelHeight) * scale)
    PHImageManager.default().requestImage(for: asset, targetSize: target, contentMode: .aspectFill, options: opts) { image, _ in
        guard let image, let jpeg = image.jpegData(compressionQuality: quality) else { return done(.failure(notFound(id))) }
        done(.success(["data": jpeg.base64EncodedString(), "type": "image/jpeg",
                       "width": Int(image.size.width * image.scale), "height": Int(image.size.height * image.scale)]))
    }
}
```

`get` is the same call with `targetSize` from `maxSize` (or `PHImageManagerMaximumSize`) and `contentMode: .aspectFit`.

## AuraKit

See `AuraKit.photos` in [API.md](API.md#reading-the-photo-library-aurakitphotos): it pages through `list()`, turns
`data` into `Blob`s (or uses `url`), and throttles thumbnail calls.
