# Выпуски и установленное приложение

## 1.0.114 — установлен локально из отдельной интеграционной ветки

- **Source / ветка:** `91addcb6f10c9addd79514a8ea37e3763c1efba1` / `dev/chatgpt-ui-followup-112`; наши 7 fixes 5bef2402 + Gemini113/Node 0686c52.
- **Next BUILD_ID:** `IrONl0l4c5ca93gUm2skQ`; package/Info.plist1.0.114, codesign_verify0.
- **Установка:** `/Applications/Gaziyav.app`, 11 декабря 2026, **09:43:46 Asia/Saigon** (`02:43:46 UTC`).
- **Backup113:** `/Users/comp/Development/gaziyav-weekly-2026-12-11/backups/Gaziyav-1.0.113-before-114.app`.
- **Installed restart:** **09:45:51 Asia/Saigon**, собственный profile,3 clip states совпали; затем exit 0. Receipt: user_data_untouched=true.
- **Приёмка:** original 7 native 113qa1 scoped PASS и source сохранён; fresh 114 Node 19 tests/232 assertions, typecheck/build, targeted restart/Speed/Node zoom 1/2/menu/porthit/dragUndo,17 с export510 frames+PCM. Не all-features PASS и не второй полный прогон 7 сценариев.
- **Source push:** Исходный commit `91addcb6f10c9addd79514a8ea37e3763c1efba1` отправлен без force в GitHub `refs/heads/dev/chatgpt-ui-followup-112` в 09:53:36 Asia/Saigon; `ls-remote` подтвердил тот же SHA. Receipt: `/Users/comp/Development/gaziyav-visual-review-111/release-114/SOURCE_PUSH_RECEIPT.json`. GitHub Release и web deployment не создавались. Документационный checkpoint не меняет установленный source; его итоговый commit указан в журнале.
- **Provenance:** `/Users/comp/Development/gaziyav-visual-review-111/candidate-114/{BUILD_MANIFEST,NATIVE_ACCEPTANCE_114,INSTALL_RECEIPT}.json`, `release-114/INSTALL_RECEIPT.json`, `release-114/native/`; подробности — TEST_LOG и `docs/releases/1.0.114.md`.

## 1.0.113 — предыдущий выпуск Gemini, сохранён в backup и на GitHub

- **Source HEAD (сборка и тег):** `0686c52be3e863503b691298a8a0a06ec86b4acc`
- **Tag:** `v1.0.113` (аннотированный тег на `0686c52be3e863503b691298a8a0a06ec86b4acc`; публикация исходников, без загрузки DMG и без web deployment)
- **Установка:** `/Applications/Gaziyav.app`, 11 декабря 2026, 09:09 Asia/Saigon (`2026-12-11T02:09:51Z`)
- **Backup предыдущей 1.0.112:** `/Users/comp/Development/gaziyav-review-107/installed-backups/Gaziyav-1.0.112-20261211T020904Z.app`
- **Next BUILD_ID:** `66v7nwjqCswpZuMyIaQo_`
- **Binary SHA-256 (`Contents/MacOS/Gaziyav`):** `3015342cbb4bae6e8c41bf697708e6c8fc6b320179ebd4057d304d473c08c500`
- **Bundled WASM SHA-256 (`opencut_wasm_bg.wasm`, SSR + static):** `3451c3a52147134733d462f49955f1e6fc477a6463905f6ced8f2d72bdb54675`
- **Что исправлено и проверено:** `apps/web/src/nodes/components/node-card.tsx` — верхняя цветная полоска и мягкий tint заголовка объединены в единый `overflow-hidden rounded-t-[calc(var(--radius-2xl)-1px)]` слой внутри 42px заголовка (`chromeRadius=19px`, `cardRadius=20px`); тесты `src/nodes/` 135/135 PASS, `tsc` 0, `i18n` 0, 2× live close-up скриншот проверен глазами, `codesign --strict` PASS, post-install `smoke.mjs` **7/7 PASS** (`user_data_touched: false`).

## 1.0.112 — предыдущий установленный выпуск (сохранён в backup)

- **Source HEAD (сборка и тег):** `6484b164d8eaf04d2f38e2dafacc4b732b502da6`
- **Development-ветка:** `dev/polish-112-review` (объединена `--ff-only` в `dev/polish-107-review`)
- **Tag:** `v1.0.112` (аннотированный тег на `6484b164d8eaf04d2f38e2dafacc4b732b502da6`; публикация исходников, без загрузки DMG и без web deployment)
- **Установка:** `/Applications/Gaziyav.app`, 11 декабря 2026, 08:52 Asia/Saigon (`2026-12-11T01:52:18Z`)
- **Backup предыдущей 1.0.111:** `/Users/comp/Development/gaziyav-review-107/installed-backups/Gaziyav-1.0.111-20261211T015045Z.app`
- **Next BUILD_ID:** `huqjL1QfqjOJ8pTR6AODJ`
- **Binary SHA-256 (`Contents/MacOS/Gaziyav`):** `bf4cc14d4fcaabd4403ac4ae9ecfd84528204e8897bb48fcb692b427ae2c4128`
- **Bundled WASM SHA-256 (`opencut_wasm_bg.wasm`, SSR + static):** `3451c3a52147134733d462f49955f1e6fc477a6463905f6ced8f2d72bdb54675`
- **Официальная сборка:** `desktop/build.sh` arm64, `121s`, `codesign --verify --deep --strict` **PASS**
- **Независимые QA-проверки всех 3 отделов (все Round-2 PASS):**
  - Dept A (`0de563f`, `UIST-111-01` P1, `UIST-111-02` P2, `UIST-111-C04`): Round-2 PASS — 23/23 dev & prod adversarial Chromium, точный replay `run-resize.mjs`, `legacy-tool-layout.browser.tsx` 825/825 dev + 825/825 prod, `adaptive` 1,539/1,539, 5 свежих PNG проверены глазами
  - Dept B (`267c2ca`, `UIST-111-03..06` P2, `UIST-111-C02`): Round-2 PASS — точный replay `run-keyboard.mjs` & `check-i18n.ts`, реальный CDP drag/8 граней/Esc откат, 2/3-уровневые вложенные диалоги, 151/151 тест (2,079 assertions), 0 i18n missing, 0 tsc
  - Dept C (`771b74a`, `DATA111-LIB-01`, `DATA111-RELINK-02`, `RS111-01/02`, `RS111-RISK-01`): Round-2 PASS — точные replays `library-retry-starvation.test.ts`, `library-partial-repro.test.ts`, `relink-candidate-blob-leak.test.ts`, `independent-faults.ts` в реальном Node `v24.22.0` (`--unhandled-rejections=throw`), включая `300×150` default canvas fix
- **Финальная независимая native-приёмка кандидата `1.0.112` (`VERDICT: PASS`):**
  - Official smoke: **7/7 PASS**
  - Live Native Electron + CDP Acceptance Suite: **19/19 PASS** (`UIST-111-01..06`, `C02`, Export `720×600` + `1280×800 @ 24px`, Save/Reopen, Play/Pause, реальный H.264 MP4 экспорт `10,031,569` байт `verified` через `/api/export/verify`, 0 JS/console/panel/rejection ошибок, 9/9 свежих PNG визуально проверены QA и куратором)
- **Повторный smoke установленного `/Applications/Gaziyav.app`:** **7/7 PASS** (`STUDIO_PORT=3638`), `user_data_touched: false`
- **Provenance:** `GEMINI_112_ACCEPTANCE_AND_HANDOFF.md`, `/Users/comp/Development/gaziyav-review-107/builds/1.0.112/evidence/{build-record,install-receipt,github-receipt}.json`, `/Users/comp/Development/gaziyav-review-112/qa-runs/1.0.112-final-native/VERDICT.md`

## 1.0.111 — предыдущий установленный выпуск (сохранён в backup)

- **Source HEAD (сборка и тег):** `bfa059a05a03e2dbd00c6794981447d9adf2b794`
- **Tag:** `v1.0.111` (аннотированный тег на `bfa059a05a03e2dbd00c6794981447d9adf2b794`; публикация исходников, без загрузки DMG и без web deployment)
- **Установка:** `/Applications/Gaziyav.app`, 11 декабря 2026, 04:55 Asia/Saigon (`2026-12-10T21:55:14Z`)
- **Backup предыдущей 1.0.110:** `/Users/comp/Development/gaziyav-review-107/installed-backups/Gaziyav-1.0.110-20261210T215428Z.app`
- **Next BUILD_ID:** `ICItYqMCcqnUplhKGD47e`
- **Binary SHA-256 (`Contents/MacOS/Gaziyav`):** `57432f32c277e7e9ef6ef7c1a9f74d0296a010028ef52f08a39f65da7a8e35cd`
- **Bundled WASM SHA-256 (`opencut_wasm_bg.wasm`):** `3451c3a52147134733d462f49955f1e6fc477a6463905f6ced8f2d72bdb54675`
- **Официальная сборка:** `desktop/build.sh` arm64, `116s`, `codesign --verify --deep --strict` **PASS**
- **Независимые QA-проверки всех 4 отделов (все PASS):**
  - Dept 1 (`3f79021f`, Security, Electron IPC, Acorn AST Remotion Sandbox & Stability): Round-4 PASS — 25/25 adversarial security probes, 48/48 desktop tests, 305/305 web tests, browser bundle PASS, 0 tsc errors
  - Dept 2 (`f5b46020`, Editor Scaling 125–150%, StrictMode Object URLs & Core Fixes): Round-2 PASS — 1,055/1,055 web tests, 1,539/1,539 adaptive browser checks, 6/6 fresh Chromium PNGs verified
  - Dept 3 (`5f7017a2`, Ecosystem UI Unification: Projects, Export, Settings, Shortcuts, Cmd+K, AI Chat): Round-3 PASS — 251/251 web tests, 20/20 desktop chat tests, all Chromium PNGs verified
  - Dept 4 (`c7c60d55`, Unified 60fps Laconic Motion System & Global RU i18n): Round-2 PASS — 285/285 tests, 1,539/1,539 adaptive browser checks, 14/14 Dark/Light/Drag Chromium PNGs verified
- **Единый интеграционный прогон:** 2,429/2,429 web tests (375 файлов), Desktop Node 48/48, Adaptive Browser 1,539/1,539, `i18n-missing.mjs --strict` **0 missing**, fresh `tsc --noEmit` **0 errors**
- **Финальная независимая native-приёмка собранного `1.0.111` (`VERDICT: PASS`):**
  - Official smoke: **7/7 PASS**
  - Live Native Electron + CDP Acceptance Suite: **ALL PASS** (все 21 дефектов `DEF-01..DEF-21` закрыты вживую, 0 JS errors / rejections / crashes, 0 HTTP 409/400/failed network requests, реальный H.264 MP4 `1920×1080` `240f` `verified`, реальный `gaziyav-chat://` WebContentsView verified, 16/16 живых PNG визуально проверены QA и куратором)
- **Повторный smoke установленного `/Applications/Gaziyav.app`:** **7/7 PASS**, пользовательские проекты/настройки/Keychain не изменялись
- **Provenance:** `/Users/comp/Development/gaziyav-review-107/builds/1.0.111/evidence/{build-record,install-receipt,github-receipt}.json`, `/Users/comp/Development/gaziyav-review-107/qa-runs/1.0.111-final-native/VERDICT.md`, `GEMINI_111_HANDOFF_FOR_CHATGPT.md`

## 1.0.110 — предыдущий установленный выпуск (сохранён в backup)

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
