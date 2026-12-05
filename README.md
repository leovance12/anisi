# Test build: letters-only recitation checker (Qalun / Hafs)
Static web app. Runs fully on the phone. No server, no accounts, no recordings stored.
Checks letters only. Does not check vowels, madd, or the Qalun/Hafs difference.
Model: Abdou/quran-asr-small (MIT). Texts: KFGQPC Qalun v10 and Hafs v18.


## Development
- No build step: serve the folder over HTTP (for example `python3 -m http.server`) and open index.html.
- Tests: `node --test tests/*.test.mjs` (Node 22, no dependencies). They cover the letter alignment, the voice segmentation,
  and release checks (cached files exist, versions match). CI runs them on every push.
- Add `?debug` to the address to expose `window.__anisi.applyHyp(text)`, which judges a transcript as if it had been recited.
- Release: bump `VERSION` in sw.js and `APP_VERSION` in app.js together (a test checks they match).
- Android: the APK workflow takes its version from sw.js. Add the repository secrets `ANDROID_KEYSTORE_B64` and
  `ANDROID_KEYSTORE_PASS` (key alias `anisi`) so every APK is signed with the same key and installs as an update.

## Credits and licenses
- Quran text: King Fahd Glorious Quran Printing Complex (KFGQPC), Qalun v10 and Hafs v18, shown unmodified, used for a free non-commercial test. Rights belong to KFGQPC.
- Recognition model: Abdou/quran-asr-small (MIT), trained in part on tarteel-ai/tlog (CC-BY-4.0).
- Speech runtime: ONNX Runtime (MIT, Microsoft).

## Identity and data sources
- App icon and store banner: designed by the project owner (icon-192.png, icon-512.png, favicon-48.png, banner.jpg).
- Quran font: "Anisi Quran" (fonts/anisi-quran.woff2) is a subset of Scheherazade New by SIL Global, renamed as the SIL Open Font License 1.1 requires for modified versions. License: fonts/OFL.txt.
- Tests (in the app, and tests.html which now opens them): Qalun page starts from the official KFGQPC Qaloon data (King Fahd Complex); Hafs page starts from Tanzil metadata; similar verses (mutashabihat) from github.com/Waqar144/Quran_Mutashabihat_Data (CC0), based on the work of Qari Idrees Al Asim.


Hizb / rub' / thumn boundaries (Qalun verse numbering): quran-center/quran-meta (MIT), github.com/quran-center/quran-meta.
