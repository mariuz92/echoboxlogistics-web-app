# Google Play listing graphics

Made by `scripts/screenshots/play-store.mjs` (see [docs/DEVELOPMENT.md](../../docs/DEVELOPMENT.md#google-play-pictures)).
Italian (`it/`) and English (`en/`) sets, same layout.

| Folder / file | Size | Play Console field |
|---|---|---|
| `app-icon-512.png` | 512 x 512, PNG with alpha | App icon |
| `<lang>/feature-graphic.png` | 1024 x 500, no alpha | Feature graphic |
| `<lang>/phone/` | 1080 x 1920 (9:16), 3 pictures, no alpha | Phone screenshots (2 to 8) |
| `<lang>/alt-text.md` | | Alt text for each picture (140 characters at most) |

**These are placeholders, not the final screenshots.** Google Play only accepts pictures that show what the Android app
really does ("Screenshots must demonstrate the actual in-app experience"; false or misleading screenshots are not
allowed). The pictures here are the web app in a phone-size window with invented demo data (fake phone numbers, `.example`
e-mail addresses, landmark addresses), limited to what the mobile app also has: rider deliveries, orders and the
occupied-channel warning. Before publishing, replace them with real screenshots of the mobile app
(`MOBILE_DIR`, see the docs), taken with a clean status bar, and leave out anything the store version cannot do yet
(shifts, the guide's tracking link and booking page, subscription screens).

Not included on purpose: tablet pictures (optional for Play, and they say the app supports tablets; `PLAY_TABLET` makes
plain 16:9 app screens with no text if the Android app really has a tablet layout), browser pages for guides, and the
web admin screens. No device frames, no ranking, price or call-to-action wording.
