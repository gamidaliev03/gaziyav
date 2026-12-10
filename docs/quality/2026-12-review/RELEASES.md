# Выпуски и установленное приложение

## 1.0.110 — установлен и записан на GitHub (студийный редизайн ИИ-инструментов и Холста нод)

- **Source HEAD (сборка и тег):** `f1ad052805d90a60c9c330e2d0bfa065759c812c`
- **Tag:** `v1.0.110` (аннотированный тег на `f1ad052805d90a60c9c330e2d0bfa065759c812c`; публикация исходников, без загрузки DMG и без web deployment)
- **Установка:** `/Applications/Gaziyav.app`, 11 декабря 2026, 00:30 Asia/Saigon (`2026-12-10T17:30:00Z`)
- **Backup предыдущей 1.0.109:** `/Users/comp/Development/gaziyav-review-107/installed-backups/Gaziyav-1.0.109-20261210T172915Z.app` (резервные копии `1.0.108` и `1.0.107` также сохранены в `installed-backups/`)
- **Next BUILD_ID:** `aQxOsMueIHXtKbWQlY6iN`
- **Binary SHA-256 (`Contents/MacOS/Gaziyav`):** `e1be87e9d075848d2f49df136873868bc5347e8dd9cc70c3581619d0c41c103c`
- **Bundled WASM SHA-256 (`opencut_wasm_bg.wasm`):** `3451c3a52147134733d462f49955f1e6fc477a6463905f6ced8f2d72bdb54675` (точное совпадение в SSR и клиентских чанках)
- **Официальная сборка:** `desktop/build.sh` arm64, `122s`, `codesign --verify --deep --strict` **PASS**
- **Независимые QA-проверки всех 3 отделов редизайна (Round-2 PASS):**
  - Dept A (`e3df5d60`, Studio AI Video/Image & WaveSpeed/Modal UX): 243/243 tests, 1,539/1,539 adaptive browser checks, 0 missing RU, 0 tsc errors, 9 real-Chromium PNGs visually inspected
  - Dept B (`de7051b0`, AI Hub, Video Translator & Unified Studio UI): 110/110 tests, 1,539/1,539 adaptive browser checks, 0 missing RU, 0 tsc errors, 17 real-Chromium StrictMode+MP4 PNGs visually inspected
  - Dept C (`2351c01d`, Node Canvas Anti-Cockpit UX): 147/147 tests + 5/5 audit probes, 0 missing RU, 0 tsc errors
- **Единый интеграционный прогон:** 1,027/1,027 web tests (165 файлов, 114,973 assertions), Adaptive Browser Contract 1,539/1,539, Desktop Node 36/36 (0 fail), `i18n-missing.mjs --strict` **0 missing**, fresh `tsc --noEmit` **0 errors**
- **Финальная независимая native-приёмка собранного `1.0.110` (`Round-2 VERDICT: PASS`, после правки `DEF-110-01`):**
  - Official smoke: **7/7 PASS**
  - Live Native Electron + CDP Studio AI & Node Canvas Suite: **29/29 PASS** (AI Hub, AI Video узкий/широкий RU/EN + ModelPicker + StudioWelcome, AI Image + Edit dropzone + раздельные ФОРМАТ/РАЗМЕР, Переводчик узкий и 2-колоночный с живым `<video>` и русскими языками, Озвучка, Липсинк `1280×800 @ 150%` 0px overflow + Tab-ловушка, Холст нод галерея + 4-нодный граф с цветными проводами и одиночным `+` на свёрнутых доп. входах + меню «+ Добавить шаг», 0 page errors/rejections/crashes, 0 платных ИИ-вызовов)
  - Все 15/15 живых скриншотов визуально проверены QA и куратором
- **Повторный smoke установленного `/Applications/Gaziyav.app`:** **7/7 PASS**, `Info.plist` / `app/package.json` = `1.0.110`, пользовательские проекты/настройки/Keychain не изменялись
- **Provenance:** `/Users/comp/Development/gaziyav-review-107/builds/1.0.110-final/evidence/{build-record,install-receipt,github-receipt}.json` и `/Users/comp/Development/gaziyav-review-107/qa-runs/1.0.110-final-native/VERDICT.md`

## 1.0.109 — предыдущий установленный выпуск (сохранён в backup)

- **Source HEAD (сборка и тег):** `d06c7ee6ec9e8ca00b237c1e7c1fa30c3bdf6443`
- **Tag:** `v1.0.109` (аннотированный тег на `d06c7ee6ec9e8ca00b237c1e7c1fa30c3bdf6443`; публикация исходников, без загрузки DMG и без web deployment)
- **Установка:** `/Applications/Gaziyav.app`, 10 декабря 2026, 22:51 Asia/Saigon (`15:51 UTC`)
- **Backup предыдущей 1.0.108:** `/Users/comp/Development/gaziyav-review-107/installed-backups/Gaziyav-1.0.108-20261210T155033Z.app` (более ранний backup 1.0.107 также сохранён в `installed-backups/`)
- **Next BUILD_ID:** `OinHYEvKVlt1Tq709PxDj`
- **Binary SHA-256 (`Contents/MacOS/Gaziyav`):** `ba88bb19f4adccb2aa03a75eabaa0b04be7436958695357262061740c5d781a1`
- **Bundled WASM SHA-256 (`opencut_wasm_bg.wasm`):** `3451c3a52147134733d462f49955f1e6fc477a6463905f6ced8f2d72bdb54675` (точное совпадение в SSR и клиентских чанках)
- **Официальная сборка:** `desktop/build.sh` arm64, `116s`, `codesign --verify --deep --strict` **PASS** (32,356 sealed files)
- **Независимые QA-проверки всех 6 отделов (PASS):**
  - Dept A (`RF-01..RF-10`, `7a5f469d`): Rust/Metal GPU 22/22, 514 web tests, 8 adversarial, 3/3 original repros
  - Dept B (`SVC-R01..04, SVC-R06, SVC-R07, SVC-R10`, `c543dfca`): 399 web tests, 36 desktop tests, 10/10 original repros, 28/28 adversarial image/bypass checks
  - Dept C (`FX-SVC-R01..03, UX-FX-SVC-R04`, `a8907b9c`): 147 export tests, 21/21 + 120/120 + 168/168 real FFmpeg GIF probes, 7/7 adversarial
  - Dept D (`DATA-REVIEW-05..10` + `DATA-REVIEW-01..04`/`B01-R1..R5`, `78ea5277`): 483 tests, 10/10 original repros, 18/18 adversarial
  - Dept E (`QA-REVIEW-01..02, UX-SVC-R08`, `552d873c`): 58 tests, 0 untranslated keys, 6/6 adversarial
  - Dept F (`DEF-109-01, DEF-109-02`, RU Export wrap, `e69417a9`): 1539 adaptive browser checks (656 matrix rows incl. 125%/150% scale), 70 real-Chromium CDP Tab/UI checks, 11 inspected PNGs
- **Единый интеграционный прогон:** 1,386/1,386 web tests (241 файлов, 641,490 assertions), Rust + Metal GPU 22/22, Desktop Node 40/40, `i18n-missing.mjs --strict` **0 missing**, fresh `tsc --noEmit` **0 errors**
- **Финальная независимая native-приёмка собранного `1.0.109` (`VERDICT: PASS`):**
  - Official smoke: **7/7 PASS**
  - Comprehensive native Electron + CDP suite: **32/32 PASS** (DEF-109-01 0px overflow @ 125%/150%, DEF-109-02 real Tab wrapping 20/20 Lipsync & 12/12 Voice-over & Source Monitor, RU Export wrap 184===184px, Paste Over sparse/replace-range hatched preview + Esc, Source 9:16 RU, Color + Grade LUT `clean` 0 issues, Settings RU, live Edit/Undo/Redo + Save + **cold restart** + reopen byte-exact parity, real H.264 MP4 `1920×1080` 105 frames `verified`, real GIF `240×136` `53/53 frames` `verified`, 0 page errors/rejections/crashes)
  - 8 живых скриншотов визуально проверены QA и владельцем
- **Повторный smoke установленного `/Applications/Gaziyav.app`:** **7/7 PASS**, `Info.plist` / `app/package.json` = `1.0.109`, пользовательские проекты/настройки/Keychain не изменялись
- **Provenance:** `/Users/comp/Development/gaziyav-review-107/builds/1.0.109-final/evidence/{build-record,install-receipt,github-receipt}.json` и `/Users/comp/Development/gaziyav-review-107/qa-runs/1.0.109-final-native/{VERDICT.md,acceptance-result.json}`

## 1.0.108 — предыдущий установленный выпуск (сохранён в backup)

- Source HEAD: `f20565ebb637254763923bfd908e87cd3a7500e7`.
- Tag: `v1.0.108` (`https://github.com/gamidaliev03/gaziyav/releases/tag/v1.0.108`).
- Backup 1.0.107: `/Users/comp/Development/gaziyav-review-107/installed-backups/Gaziyav-1.0.107-20261210T132634Z.app`.
- Backup 1.0.108: `/Users/comp/Development/gaziyav-review-107/installed-backups/Gaziyav-1.0.108-20261210T155033Z.app`.
