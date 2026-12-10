# Выпуски и установленное приложение

## 1.0.109 — установлен и записан на GitHub (полное закрытие аудита 39/39 + адаптивный UI)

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
