# metadata.skatehive.app

See which of your Hive photos leak **GPS, device and time**, and swap them for clean copies — in one go.

- **Scan**: reads every post and comment of an account, opens the *original* files and lists the ones with sensitive metadata (GPS, serial numbers, city, owner name; optionally camera and date).
- **Clean** (default): strips EXIF/XMP/IPTC without re-encoding the image (orientation and color profile are kept).
- **Decoy** (optional): writes fake GPS (public landmarks), camera and date instead, to poison scrapers.
- **Text** (new): finds personal data in post titles, bodies and tags — words you type (real name, nickname, street; accent- and case-insensitive, never saved), contact (email, phone), ID numbers (CPF, RG, CNPJ), age and birthday mentions. Matches are replaced (or deleted) in the same edit as the photo swap. Links that contain one of your words are removed; photo links are never touched. Birthday mentions only flag the post: the fix is *Encrypt*.
- **Filters**: one checkbox per kind (GPS, serial, place, author, everything else; terms, contact, ID, age, birthday). The plan only includes what is ticked, and single photos or posts can be unticked.
- **Encrypt**: plan B for what is left: encrypts title and body with the account's own memo key.
- **Report**: a Markdown file with everything found and done, generated and downloaded in the browser.
- **Swap**: uploads the clean copy to `images.hive.blog` and edits the post to point to it. Both steps are signed by **Hive Keychain** with the Posting key. No keys, no backend state.
- **Donation**: optional, at the end, to `@skatehive`.

## What it does not do
The old file stays on whatever server hosted it, and the old post version stays in chain history. Swapping removes the photo from the shop window (apps, search, scrapers), not from the past. For images pinned on SkateHive's own IPFS, unpinning is a separate step.

## How it works
| File | Role |
|---|---|
| `meta.js` | Reads metadata (exifr) and rewrites JPEG/PNG/WebP metadata blocks byte-level (piexif for the new EXIF). |
| `texto.js` | Text detector and replacer (terms, contact, ID, age, birthday), skipping media links. |
| `app.js` | Scan → plan → upload/edit loop, with backoff on rate limits and resume via `localStorage`. |
| `api/raw.js` | Edge function returning the **unmodified bytes** of public images from hosts without CORS (allowlist only). The Hive image proxy is never used for reading: it strips GPS and would hide the problem. |
| `vendor/` | exifr 7.1.3, piexifjs 1.0.6, Joystix font. Vendored, no CDN at runtime. |

## Develop
```
python3 -I dev.py 8801   # static + /api/raw on 127.0.0.1:8801
```
Deploy: Vercel (static + one edge function), domain `metadata.skatehive.app`.
