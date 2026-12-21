# Google Play listing graphics

Made by `scripts/screenshots/play-store.mjs` (see [docs/DEVELOPMENT.md](../../docs/DEVELOPMENT.md#google-play-pictures)).
Italian (`it/`) and English (`en/`) sets, same layout.

| Folder / file | Size | Play Console field |
|---|---|---|
| `app-icon-512.png` | 512 x 512, PNG with alpha | App icon |
| `<lang>/feature-graphic.png` | 1024 x 500 | Feature graphic |
| `<lang>/phone/` | 1080 x 1920 (9:16), 6 pictures | Phone screenshots (2 to 8) |
| `<lang>/tablet-7/` | 1920 x 1080 (16:9), 6 pictures | 7-inch tablet screenshots |
| `<lang>/tablet-10/` | 2560 x 1440 (16:9), 6 pictures | 10-inch tablet screenshots |

The screens are the web app in a phone or tablet window with invented demo data. Play expects pictures of the app that
people download: replace them with real screenshots of the mobile app (`MOBILE_DIR`, see the docs) before publishing, and
leave out pictures of features the store app does not have yet (shifts, the guide's tracking link).
