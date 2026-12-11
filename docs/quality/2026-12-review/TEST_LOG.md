# Журнал независимых проверок

Снимок: `680cc968584ec1a5f116d477613cc9b3fab52f8f`. До исправлений.

- TypeScript tsc --noEmit --incremental false: PASS, 0 ошибок.
- DATA/EDIT: 17 existing test files, 96 pass; 8 reviewer assertions desired-behavior fail, 2 positive controls pass. Пять P1 сценариев повторены независимым reviewer.
- FX/PERF: PERF 15 pass; FX/PERF 52 pass / 1 fail. Отдельный повтор FX07/08 6 pass / 1 fail: зависимость теста от registry bootstrap. Это не объявлено production transition defect.
- Services/export: 87 существующих targeted tests pass; новые контрпримеры описаны отдельно. Services crosscheck: 7 controls, 91 assertion pass.
- Native installed app: синтетический проект с landscape/portrait/video/audio/image; 18 размеров редактора (9×chat open/closed), 16 настроек (8×2 размера), 8 размеров RU export dialog.
- У settings и export в проверенной матрице нет горизонтального overflow; footer доступен.
- UI defects: Lipsync form672px при внутренней ширине1902; Voice-over form415px/empty results1486px на широком окне; Source Monitor подтверждённое обрезание control row при ширине296; короткая высота уменьшает portrait preview; Color inspector маленькие targets и высокая toolbar.
- Платные AI/API, реальная публикация соцсетей, многосуточный soak и все codec/platform combinations не выполнялись.
- Микробенчмарки helpers не являются FPS или input-to-paint тестом полного приложения.

Новые результаты добавлять с commit, точной командой, профилем, expected/actual и evidence path. Не складывать повторные исполнения одного теста как число уникальных покрытых возможностей.

---

## 2026-12-10 — Пакет 01 (`DATA-REVIEW-01..04`), исполнитель Gemini

### 1. Воспроизведение дефектов до правок (baseline RED)

- **Commit:** `1c5e558` (ветка `dev/polish-107-review`, исходная кодовая база `680cc968584ec1a5f116d477613cc9b3fab52f8f`)
- **Профиль:** синтетический (`STUDIO_TEST=1`, свежие `STUDIO_DATA_DIR` / `STUDIO_SUPPORT_DIR` в `/Users/comp/Development/gaziyav-agy-lab/batch01-repro/`, без доступа к пользовательскому профилю)
- **Команда:** `bun test /Users/comp/Development/gaziyav-agy-lab/batch01-repro/tests/{storage-repro,recovery-race-repro,media-rollback-repro}.test.ts` (cwd `apps/web`, Bun 1.2.18)
- **Expected:** 1 control pass, 5 desired-behavior failures (повторение независимого ревью)
- **Actual:** **1 pass, 5 fail** — все 5 сценариев воспроизведены точно:
  1. `storage-repro` restart: `ack=true`, `health.status="idle"`, на диске осталось `BEFORE_RESTART` (`generation=20`).
  2. `storage-repro` delete fence: поздний POST `gen=6` после `removeProjectFile` воскресил файл (`readAfterLatePost != null`, `listed=true`) и снял tombstone.
  3. `recovery-race-repro` restoreVersion: задержанный `replaceProjectIf` подменил открытую сессию `USER_EDIT_AFTER_CANCEL` на `OLDER_VERSION_B` и обнулил `history: 1 → 0`.
  4. `recovery-race-repro` applyRecovery: задержанный commit `review-recovery-A` вернул `active=review-recovery-A` поверх `ACTIVE_PROJECT_B` и обнулил `history: 1 → 0`.
  5. `media-rollback-repro`: rollback после `await deleteMediaAsset` удалил повторённый Redo asset/clip (`assetPresent=false`, `clipCount=0`, при `diskPresent=true`).

### 2. Проверка после исправлений (candidate GREEN)

- **Product commits:** `ffc3857` (DATA-REVIEW-03), `bfa527a` (DATA-REVIEW-04 + тесты), `a4c4c44` (DATA-REVIEW-01/02)
- **Профиль:** синтетический (`STUDIO_TEST=1`, свежие `STUDIO_DATA_DIR` / `STUDIO_SUPPORT_DIR` / `LIPSYNC_HOME` в `mktemp -d /Users/comp/Development/gaziyav-agy-lab/batch01-final-verify-XXXXXX`)
- **Независимые репро-тесты (адаптированный импорт на рабочий репозиторий, assertions не менялись):**
  - Команда: `STUDIO_TEST=1 STUDIO_DATA_DIR="$SCRATCH/data1" STUDIO_SUPPORT_DIR="$SCRATCH/support1" LIPSYNC_HOME="$SCRATCH/lipsync1" bun test /Users/comp/Development/gaziyav-agy-lab/batch01-repro/tests/storage-repro.test.ts /Users/comp/Development/gaziyav-agy-lab/batch01-repro/tests/recovery-race-repro.test.ts /Users/comp/Development/gaziyav-agy-lab/batch01-repro/tests/media-rollback-repro.test.ts` (cwd `apps/web`, Bun 1.2.18)
  - Expected: 6 pass, 0 fail
  - Actual: **6 pass, 0 fail (12 expect() calls, 3 files)**
    - restart: `ack=true`, `health.status="idle"`, `lastConfirmedGeneration=21`, на диске `AFTER_RESTART_NEW_EDIT` (`generation=21`).
    - deletion fence: `readAfterLatePost=null`, `listed=false`.
    - restoreVersion race: `ok=false`, `name="USER_EDIT_AFTER_CANCEL"`, `history=1`.
    - applyRecovery race: `ok=false`, `id="review-active-B"`, `name="ACTIVE_PROJECT_B"`, `history=1`.
    - media rollback race: `diskPresent=true`, `assetPresent=true`, `clipCount=1`.
  - Evidence: `/Users/comp/Development/gaziyav-agy-lab/batch01-evidence/repros-after.log`
- **Существующие и новые регрессионные тесты репозитория:**
  - Команда: `STUDIO_TEST=1 STUDIO_DATA_DIR="$SCRATCH/data2" STUDIO_SUPPORT_DIR="$SCRATCH/support2" LIPSYNC_HOME="$SCRATCH/lipsync2" bun test src/services/storage/__tests__/ src/commands/media/__tests__/ src/core/managers/__tests__/ src/project/__tests__/ src/commands/__tests__/ src/commands/timeline/clipboard/__tests__/ src/i18n/__tests__/toast-length.test.ts` (cwd `apps/web`, Bun 1.2.18)
  - Expected: все тесты проходят без ослабления существующих assertions (включая `data-01-to-04.test.ts` [8 tests], `paste-media-isolation-and-format.test.ts` [10 tests: 6 исходных + 4 новых DATA-REVIEW-04], `batch-01-review-regressions.test.ts` [6 tests для DATA-REVIEW-01..03])
  - Actual: **178 pass, 0 fail (5464 expect() calls, 42 files)**
  - Evidence: `/Users/comp/Development/gaziyav-agy-lab/batch01-evidence/batch01-suites.log`
- **TypeScript typecheck gate:**
  - Команда: `NODE_OPTIONS="--max-old-space-size=6100" node ../../node_modules/typescript/bin/tsc --noEmit --incremental false --pretty false` (cwd `apps/web`)
  - Expected: 0 errors, exit 0
  - Actual: **PASS, 0 errors, exit 0**
  - Evidence: `/Users/comp/Development/gaziyav-agy-lab/batch01-evidence/tsc-after.log`
- **Next.js production build gate:**
  - Команда: `NODE_OPTIONS="--max-old-space-size=6100" node ../../node_modules/next/dist/bin/next build` (cwd `apps/web`, на том же коде `a4c4c44`)
  - Expected: exit 0
  - Actual: **PASS, exit 0** (`Next.js 16.2.4 (Turbopack)`, `Compiled successfully in 18.8s`, `Finished TypeScript in 37.7s`, 8/8 static pages)
- **Проверка i18n-покрытия (`scripts/i18n-missing.mjs --strict`):**
  - В новых/изменённых строках Пакета 01 (`restore-version-dialog.tsx`, `recovery-dialog.tsx`, `disk-copies.ts`, `save-manager.ts`, `media-manager.ts`) не добавлено ни одной непереведённой UI-строки. Существующий глобальный долг `i18n-missing.test.ts` (100 строк от базового `680cc96`) не входит в Пакет 01 и оставлен без изменений.

---

## 2026-12-10 — Пакет 01, Ревизия 1 (`B01-R1..R4` по `BATCH_01_REVIEW_CHANGES_REQUESTED.md`), исполнитель Gemini

### 1. Воспроизведение 4 остаточных дефектов до правок (baseline RED на `a7f27c2`)

- **Commit:** `a7f27c2242691be28e57c8c2573740efdb12a917` (ветка `dev/polish-107-review`)
- **Профиль:** синтетический (`STUDIO_TEST=1`, свежие `STUDIO_DATA_DIR` / `STUDIO_SUPPORT_DIR` / `LIPSYNC_HOME` в `/Users/comp/Development/gaziyav-agy-lab/batch01-rev-red-*`)
- **Команда:** `bun test /Users/comp/Development/gaziyav-agy-lab/batch01-rev-repro/tests/{receipt-adversarial,recovery-candidate-deep,retry-undo-pending-repro}.test.ts` (cwd `apps/web`, Bun 1.2.18; импорты перенаправлены с frozen copy на `/Users/comp/Development/gaziyav-agy-107`, assertions не изменены)
- **Expected:** 4 control pass, 5 adversarial failures (повторение независимого ревью)
- **Actual:** **4 pass, 5 fail (48 expect() calls, 3 files)** — все 4 остаточных дефекта воспроизведены точно:
  1. `B01-R1` (`receipt-adversarial`): `empty200`, `empty204`, `okOnly`, `bodyError` дали `ack=true`, `health.status="idle"`, при этом на диске осталось `BEFORE`.
  2. `B01-R2` (`receipt-adversarial`): зависшее тело ответа (`writeTimeoutMs=20`) оставило `first=false`, `second=false`, `health.status="writing"`, `calls=1`, `disk=null`.
  3. `B01-R3` (`recovery-candidate-deep`, оба режима `version` и `recovery`): после `controller.abort()` и `UpdateProjectSettingsCommand` `liveColor="#234567"`, `history=1`, но `during.dirty=false`, `dirty=false`, `storedColor="#000000"`, `saveWrites=0`.
  4. `B01-R4` (`retry-undo-pending-repro`): `afterUndo` дал `live=false, disk=false, clips=0`, но после завершения отложенного `retrySave` стало `disk=true, retryResult=true`.
- **Evidence:** `/Users/comp/Development/gaziyav-agy-lab/batch01-rev-repro/evidence/rev-baseline-red.log`

### 2. Проверка после исправлений ревизии (candidate GREEN на `8b49101`)

- **Product commits:** `7fc8e01` (`B01-R1`, `B01-R2`), `9fccffd` (`B01-R3`), `8b49101` (`B01-R4`)
- **Профиль:** синтетический (`STUDIO_TEST=1`, свежие `STUDIO_DATA_DIR` / `STUDIO_SUPPORT_DIR` / `LIPSYNC_HOME` в `mktemp -d /Users/comp/Development/gaziyav-agy-lab/batch01-rev-final-XXXXXX`)
- **Все 6 независимых repro-файлов (3 ревизионных + 3 исходных Batch 01, assertions не ослаблялись):**
  - Команда: `STUDIO_TEST=1 STUDIO_DATA_DIR="$SCRATCH/data1" STUDIO_SUPPORT_DIR="$SCRATCH/support1" LIPSYNC_HOME="$SCRATCH/lipsync1" bun test /Users/comp/Development/gaziyav-agy-lab/batch01-rev-repro/tests/{receipt-adversarial,recovery-candidate-deep,retry-undo-pending-repro}.test.ts /Users/comp/Development/gaziyav-agy-lab/batch01-repro/tests/{storage-repro,recovery-race-repro,media-rollback-repro}.test.ts` (cwd `apps/web`, Bun 1.2.18)
  - Expected: 15 pass, 0 fail
  - Actual: **15 pass, 0 fail (65 expect() calls, 6 files)**
    - `B01-R1`: все 4 варианта (`empty200`, `empty204`, `okOnly`, `bodyError`) → `ack=false`, `health.status="stale"`, `disk="BEFORE"`.
    - `B01-R2`: `first=false`, `firstHealth.status="stale"`, `second=true`, `secondHealth.status="idle"`, `calls=2`, `disk="SECOND"`.
    - `B01-R3` (`version` & `recovery`): `ok=false`, `during.dirty=true`, `paused=false`, `dirty=true`, `liveColor="#234567"`, `history=1`; оба control-теста нормального восстановления проходят.
    - `B01-R4`: `afterUndo: live=false, disk=false, clips=0`; `afterRetry: live=false, disk=false, clips=0, retryResult=false`.
  - Evidence: `/Users/comp/Development/gaziyav-agy-lab/batch01-rev-repro/evidence/rev-repros-after.log`
- **Все затронутые существующие и новые регрессии репозитория (42 файла):**
  - Команда: `STUDIO_TEST=1 STUDIO_DATA_DIR="$SCRATCH/data2" STUDIO_SUPPORT_DIR="$SCRATCH/support2" LIPSYNC_HOME="$SCRATCH/lipsync2" bun test src/services/storage/__tests__/ src/commands/media/__tests__/ src/core/managers/__tests__/ src/project/__tests__/ src/commands/__tests__/ src/commands/timeline/clipboard/__tests__/ src/i18n/__tests__/toast-length.test.ts` (cwd `apps/web`, Bun 1.2.18)
  - Expected: все 178 исходных + 6 новых регрессионных тестов (`B01-R1..R4`) проходят без ослабления assertions
  - Actual: **184 pass, 0 fail (5,576 expect() calls, 42 files)**
  - Evidence: `/Users/comp/Development/gaziyav-agy-lab/batch01-rev-repro/evidence/rev-repo-suites.log`
- **TypeScript typecheck gate:**
  - Команда: `NODE_OPTIONS="--max-old-space-size=6100" node ../../node_modules/typescript/bin/tsc --noEmit --incremental false --pretty false` (cwd `apps/web`)
  - Expected: 0 errors, exit 0
  - Actual: **PASS, 0 errors, exit 0**
  - Evidence: `/Users/comp/Development/gaziyav-agy-lab/batch01-rev-repro/evidence/rev-tsc-after.log`
- **Next.js production build gate:**
  - Команда: `NODE_OPTIONS="--max-old-space-size=6100" node ../../node_modules/next/dist/bin/next build` (cwd `apps/web`)
  - Expected: exit 0
  - Actual: **PASS, exit 0** (Next.js 16.2.4 Turbopack; compile 21.2s, TS 39.3s, 8/8 static pages; сохранены 17 предсуществующих Turbopack/NFT tracing warnings в логе — не являются продуктовой регрессией DATA и не маскировались; это тайминги сборки, не бенчмарки производительности приложения)
  - Evidence: `/Users/comp/Development/gaziyav-agy-lab/batch01-rev-repro/evidence/rev-next-build.log`

---

## 2026-12-10 — Batch 01 R5 (`B01-R5` / `DATA-REVIEW-03-R2`, Gemini, ветка `dev/polish-107-review`)

### 1. Воспроизведение интеграционного дефекта до правок (baseline RED на `aa17d82`)

- **Профиль:** синтетический (`STUDIO_TEST=1`, свежие `STUDIO_DATA_DIR` / `STUDIO_SUPPORT_DIR` / `LIPSYNC_HOME` в `mktemp -d /tmp/...`).
- **Команда:** `STUDIO_TEST=1 STUDIO_DATA_DIR="$TMP/data" STUDIO_SUPPORT_DIR="$TMP/support" LIPSYNC_HOME="$TMP/lipsync" bun test /Users/comp/Development/gaziyav-agy-lab/batch01-r5-repro/tests/rollback-mirror-integration-v2.test.ts` (cwd `apps/web`, Bun 1.2.18; файл — адаптация только пути импортов от `/Users/comp/Development/gaziyav-review-107/batch01-revision-review/root/rollback-mirror-integration-v2.test.ts` без изменения assertions).
- **Expected:** контроль (`overlap=false`) проходит, overlap (`overlap=true`) воспроизводит `B01-R5`.
- **Actual:** **1 pass, 1 fail (7 expect() calls)** — точное совпадение с отчётом ревьюера:
  - `overlap=false`: PASS (`local="KEPT_CURRENT"`, `disk="KEPT_CURRENT"`, `reopened="KEPT_CURRENT"`, `fromBackup=false`).
  - `overlap=true`: FAIL — первый POST записал `CANCELLED_OLD_VERSION` (gen 1, `2026-12-10T12:15:32.333Z`), компенсирующий откат отправил `KEPT_CURRENT` со старым `updatedAt="2026-01-01T00:00:20.000Z"` и получил HTTP `409 { ok: false, status: "stale", reason: "older-edit" }`; в итоге `localBeforeReopen="KEPT_CURRENT"`, `disk="CANCELLED_OLD_VERSION"`, `reopened="CANCELLED_OLD_VERSION"`, `fromBackup=true`, `health.status="stale"`.
- **Evidence:** `/Users/comp/Development/gaziyav-agy-lab/batch01-r5-repro/evidence/r5-baseline-red.log`

### 2. Проверка после исправления `B01-R5` (candidate GREEN на `335bda6`)

- **Product commit:** `335bda62a467f1a14fba3e3bf0365e5d4a30e0c0` (`335bda6`)
- **Профиль:** синтетический (`STUDIO_TEST=1`, свежие `STUDIO_DATA_DIR` / `STUDIO_SUPPORT_DIR` / `LIPSYNC_HOME` в `mktemp -d /tmp/gaziyav-b01r5-gate-XXXXXX`).
- **Все 7 независимых repro-файлов (R5 + 3 ревизионных `B01-R1..R4` + 3 исходных Batch 01, assertions не ослаблялись):**
  - Команда: `STUDIO_TEST=1 STUDIO_DATA_DIR="$TMP_PROFILE/data1" STUDIO_SUPPORT_DIR="$TMP_PROFILE/support1" LIPSYNC_HOME="$TMP_PROFILE/lipsync1" bun test /Users/comp/Development/gaziyav-agy-lab/batch01-r5-repro/tests/rollback-mirror-integration-v2.test.ts /Users/comp/Development/gaziyav-agy-lab/batch01-rev-repro/tests/*.test.ts /Users/comp/Development/gaziyav-agy-lab/batch01-repro/tests/*.test.ts` (cwd `apps/web`, Bun 1.2.18)
  - Expected: 17 pass, 0 fail
  - Actual: **17 pass, 0 fail (73 expect() calls, 7 files, 818ms)**
    - `rollback-mirror-integration-v2` (`overlap=true`): `restored=false`, `firstAck=true` (`CANCELLED_OLD_VERSION`, gen 1, `2026-12-10T12:31:48.307Z`), `finalAck=true` (`KEPT_CURRENT`, gen 2, `2026-12-10T12:31:48.308Z`, HTTP 200), `localBeforeReopen="KEPT_CURRENT"`, `disk="KEPT_CURRENT"`, `reopened="KEPT_CURRENT"`, `fromBackup=false`, `health.status="idle"`.
    - Все 15 тестов по `B01-R1..R4` и `DATA-REVIEW-01..04` — PASS без регрессий.
  - Evidence: `/Users/comp/Development/gaziyav-agy-lab/batch01-r5-repro/evidence/r5-all-repros-after.log`
- **Все затронутые существующие и новые регрессии репозитория (43 файла, включая новый `b01-r5-rollback-mirror-integration.test.ts`):**
  - Команда: `STUDIO_TEST=1 STUDIO_DATA_DIR="$TMP_PROFILE/data2" STUDIO_SUPPORT_DIR="$TMP_PROFILE/support2" LIPSYNC_HOME="$TMP_PROFILE/lipsync2" bun test src/services/storage/__tests__ src/commands/media/__tests__ src/core/managers/__tests__ src/project/__tests__ src/commands/__tests__ src/commands/timeline/clipboard/__tests__ src/i18n/__tests__/toast-length.test.ts` (cwd `apps/web`, Bun 1.2.18)
  - Expected: 189 pass, 0 fail (184 существующих + 5 новых интеграционных тестов `B01-R5`)
  - Actual: **189 pass, 0 fail (5,645 expect() calls, 43 files, 9.69s)**
  - Evidence: `/Users/comp/Development/gaziyav-agy-lab/batch01-r5-repro/evidence/r5-repo-suites.log`
- **TypeScript typecheck gate:**
  - Команда: `NODE_OPTIONS="--max-old-space-size=6100" node ../../node_modules/typescript/bin/tsc --noEmit --incremental false --pretty false` (cwd `apps/web`)
  - Expected: 0 errors, exit 0
  - Actual: **PASS, 0 errors, exit 0** (0 bytes output)
  - Evidence: `/Users/comp/Development/gaziyav-agy-lab/batch01-r5-repro/evidence/r5-tsc-after.log`
- **Next.js production build:** намеренно не запускался повторно по прямому указанию координатора в `BATCH_01_REVISION_REVIEW_R5.md` (полный package/live gate выполняет root после приёмки).


---

## 2026-12-10 — Полная интеграция 6 QA-принятых отделов (39/39 + DEF-109-01/02) в кандидат `1.0.109` (Gemini)

- **Ветка:** `dev/polish-107-review` (объединены 6 независимо принятых QA-веток: Dept A `7a5f469d`, Dept B `c543dfca`, Dept C `a8907b9c`, Dept D `78ea5277`, Dept E `552d873c`, Dept F `e69417a9` + финализация RU i18n и очистки реестра `4569aa2b`).
- **QA-отчёты отделов (все PASS):**
  - `/Users/comp/Development/gaziyav-review-107/qa-runs/dept-a-qa/VERDICT.md` (PASS: Rust/Metal 22/22, 514 web tests, 8 adversarial, 3 original repros)
  - `/Users/comp/Development/gaziyav-review-107/qa-runs/dept-b-qa/VERDICT.md` (Round-2 PASS: 399 web tests, 36 desktop tests, 10/10 original repros, 28/28 adversarial image/bypass tests)
  - `/Users/comp/Development/gaziyav-review-107/qa-runs/dept-c-qa/VERDICT.md` (Round-2 PASS: 147 export tests, 21/21 + 120/120 + 168/168 real FFmpeg GIF probes, 7/7 adversarial)
  - `/Users/comp/Development/gaziyav-review-107/qa-runs/dept-d-qa/VERDICT.md` (Round-2 PASS: 483 tests, 10/10 original repros incl. DATA-REVIEW-01..04, 18/18 adversarial)
  - `/Users/comp/Development/gaziyav-review-107/qa-runs/dept-e-qa/VERDICT.md` (PASS: 58 settings/i18n tests, 0 untranslated keys, 6/6 adversarial)
  - `/Users/comp/Development/gaziyav-review-107/qa-runs/dept-f-qa/VERDICT.md` (PASS: 1539 adaptive browser checks across 656 matrix rows incl. 125%/150% scale, 70 real-Chromium CDP Tab/UI checks, 11 visually inspected PNGs)
- **Единый интеграционный прогон (на `4569aa2b` с синхронизированным `opencut-wasm` SHA-256 `3451c3a5...`):**
  - `bun scripts/i18n-missing.mjs --strict`: **PASS (`0 places, 0 strings without Russian`)**
  - Fresh `tsc --noEmit --incremental false --pretty false`: **PASS (`exit 0`, 0 errors)**
  - `cargo test` (включая Metal GPU): **22 passed, 0 failed**
  - Desktop Node tests (`STUDIO_BIN_DIR=/Applications/Gaziyav.app/Contents/Resources/bin node --test desktop/test/*.test.cjs`): **40 passed, 0 failed, 0 skipped**
  - Web Bun suites (Waves A–E, исключая известный pre-existing Bun stream timeout в `src/export/__tests__/place.test.ts:115`): **1,386 passed, 0 failed (641,490 assertions across 241 files)**
    - Wave A (Render/FX/Transitions/Colour/Settings/i18n/Keyboard/Actions): 457 pass, 0 fail (76 files, 625,259 expects)
    - Wave B (Services/Share/WaveSpeed/Fal/Modal/AI/MCP/Cloud): 404 pass, 0 fail (63 files, 4,054 expects)
    - Wave C (Data/Source/Library/Relink/Clipboard/Media/Storage/Managers/Project): 366 pass, 0 fail (75 files, 9,983 expects)
    - Wave D (Export + `frame-encoder.test.ts` standalone): 152 pass, 0 fail (26 files, 2,175 expects)
    - Wave E (`fx-07-08-transitions-retime-keyframes.test.ts` standalone): 7 pass, 0 fail (1 file, 19 expects)

- **Официальная сборка macOS arm64 (`1.0.109`, source `d06c7ee6ec9e8ca00b237c1e7c1fa30c3bdf6443`):**
  - Артефакт: `/Users/comp/Development/gaziyav-review-107/builds/1.0.109-final/artifact/Gaziyav.app` (`116s`, Next BUILD_ID `OinHYEvKVlt1Tq709PxDj`, binary SHA-256 `ba88bb19f4adccb2aa03a75eabaa0b04be7436958695357262061740c5d781a1`, bundled WASM SHA-256 `3451c3a52147134733d462f49955f1e6fc477a6463905f6ced8f2d72bdb54675`).
  - `codesign --verify --deep --strict`: **PASS** (exit 0, 32,356 sealed files).
- **Финальная независимая native-приёмка собранного `1.0.109` (`VERDICT: PASS`):**
  - Official smoke (`STUDIO_PORT=3595`): **7/7 PASS**
  - Comprehensive Native Electron + CDP Acceptance Suite (`STUDIO_PORT=3596`): **32/32 PASS** (DEF-109-01 0px overflow @ 125%/150% EN/RU, DEF-109-02 Tab/Shift+Tab wrapping inside Lipsync 20/20 & Voice-over 12/12 & Source Monitor traversal, RU Export 184===184px wrap, Paste Over Sparse/Replace Range hatched overlay + Esc, Source 9:16 RU, Color + Grade LUT `clean` 0 issues, Settings RU, live Edit/Undo/Redo + Save + cold restart + reopen byte-exact fixture parity, real H.264 MP4 `1920×1080` 105f `verified`, real GIF `240×136` `53/53f` `verified`, 0 page errors/rejections/crashes).
  - 8 живых скриншотов проверены визуально: `/Users/comp/Development/gaziyav-review-107/qa-runs/1.0.109-final-native/`.
- **Безопасная установка в `/Applications/Gaziyav.app` и post-install smoke:**
  - Backup `1.0.108`: `/Users/comp/Development/gaziyav-review-107/installed-backups/Gaziyav-1.0.108-20261210T155033Z.app`.
  - Installed `/Applications/Gaziyav.app` verified (`1.0.109`, `OinHYEvKVlt1Tq709PxDj`, `codesign --verify --deep --strict` PASS, пользовательские данные не затронуты).
  - Isolated post-install smoke (`STUDIO_PORT=3598`): **7/7 PASS**, 0 page errors.

## 2026-12-11 — Интеграция студийного редизайна ИИ-инструментов и Холста нод в кандидат `1.0.110` (Gemini)

- **Ветка:** `dev/polish-107-review` (объединены 3 независимо принятых QA-отдела редизайна с нулём конфликтов: Dept A `e3df5d60`, Dept B `de7051b0`, Dept C `2351c01d` + локализация селекта/кнопки Переводчика видео `583c4009`).
- **QA-отчёты отделов (все Round-2 PASS):**
  - `/Users/comp/Development/gaziyav-review-107/qa-runs/redesign-a-qa/VERDICT.md` (PASS: 243/243 tests, 1,539/1,539 adaptive browser checks, 0 missing RU strings, 0 tsc errors, 9 real-Chromium PNGs visually inspected)
  - `/Users/comp/Development/gaziyav-review-107/qa-runs/redesign-b-qa/VERDICT.md` (PASS: 110/110 tests, 1,539/1,539 adaptive browser checks, 0 missing RU strings, 0 tsc errors, 17 real-Chromium StrictMode+MP4 PNGs visually inspected)
  - `/Users/comp/Development/gaziyav-review-107/qa-runs/redesign-c-qa/VERDICT.md` (PASS: 147/147 tests + 5/5 audit probes, 0 missing RU strings, 0 tsc errors, progressive port disclosure & wire drag safety verified)
- **Единый интеграционный прогон (на `583c4009` с синхронизированным `opencut-wasm` SHA-256 `3451c3a5...`):**
  - `bun scripts/i18n-missing.mjs --strict`: **PASS (`0 places, 0 strings without Russian`)**
  - Fresh `tsc --noEmit --incremental false --pretty false`: **PASS (`exit 0`, 0 errors)**
  - Integrated web Bun suite (cloud, generate, nodes, fal, wavespeed, i18n, assets, renderer, effects, storage, settings, keyboard, actions, share, studio client): **1,027 passed, 0 failed (114,973 assertions across 165 files)**
  - Adaptive Browser Contract (real headless Chromium): **1,539 passed, 0 failed (656 matrix rows, 0 failures)**
  - Desktop Node unit suite: **36 passed, 0 failed** (4 prores/native-IPC skipped without native ffmpeg in PATH)
- **Официальная финальная сборка macOS arm64 (`1.0.110`, source `f1ad052805d90a60c9c330e2d0bfa065759c812c`, включая фикс `DEF-110-01`):**
  - Артефакт: `/Users/comp/Development/gaziyav-review-107/builds/1.0.110-final/artifact/Gaziyav.app` (`122s`, Next BUILD_ID `aQxOsMueIHXtKbWQlY6iN`, binary SHA-256 `e1be87e9d075848d2f49df136873868bc5347e8dd9cc70c3581619d0c41c103c`, bundled WASM SHA-256 `3451c3a52147134733d462f49955f1e6fc477a6463905f6ced8f2d72bdb54675`).
  - `codesign --verify --deep --strict`: **PASS** (exit 0).
  - Регрессия `DEF-110-01` (`node-card.tsx` + `ru-1127-canvas.ts` + `node-canvas-redesign.test.tsx`): `i18n-missing --strict` **0 missing**, `bun test src/nodes src/i18n` **147/147 PASS**, fresh `tsc --noEmit` **0 errors**.
- **Финальная независимая native-приёмка собранного `1.0.110` (`Round-2 VERDICT: PASS`):**
  - Official smoke (`STUDIO_PORT=3595`): **7/7 PASS**
  - Live Native Electron + CDP Acceptance Suite (`STUDIO_PORT=3596`, `/Users/comp/Development/gaziyav-review-107/qa-runs/1.0.110-final-native/r2/`): **29/29 PASS** (0 page errors/rejections/crashes, 0 horizontal overflow, DEF-109-01/02 & DEF-110-01 verified, 0 paid AI jobs, 15/15 скриншотов проверены визуально).
- **Безопасная установка в `/Applications/Gaziyav.app` и post-install smoke:**
  - Backup `1.0.109`: `/Users/comp/Development/gaziyav-review-107/installed-backups/Gaziyav-1.0.109-20261210T172915Z.app`.
  - Installed `/Applications/Gaziyav.app` verified (`1.0.110`, `aQxOsMueIHXtKbWQlY6iN`, `codesign --verify --deep --strict` PASS, пользовательские данные не затронуты).
  - Isolated post-install smoke (`STUDIO_PORT=3598`): **7/7 PASS**, 0 page errors.

## 2026-12-11 — Ночной слепой аудит, 4 QA-принятых отдела и выпуск `1.0.111` (Gemini)

- **Слепой аудит `1.0.110`:**
  - Живой обход `/Applications/Gaziyav.app` (`1.0.110`, 52 PNG, `1440×900`, `1024×600`, `1280×800 @ 150%`): `/Users/comp/Development/gaziyav-review-107/qa-runs/blind-audit-111/LIVE_UI_AUDIT.md` (21 подтверждённый дефект `DEF-01..DEF-21`).
  - Глубокий аудит безопасности Electron IPC + 43 API-маршрутов + песочницы Remotion + аудит утечек/анимаций/тестов.
- **Независимые QA-отчёты 4 отделов (все PASS):**
  - `/Users/comp/Development/gaziyav-review-107/qa-runs/111-dept-1-qa/VERDICT.md` (Round-4 PASS @ `3f79021f`: 25/25 adversarial security probes, 48/48 desktop tests, 305/305 web tests, browser bundle PASS, 0 tsc errors)
  - `/Users/comp/Development/gaziyav-review-107/qa-runs/111-dept-2-qa/VERDICT.md` (Round-2 PASS @ `f5b46020`: 1,055/1,055 web tests, 1,539/1,539 adaptive browser, 6/6 fresh Chromium PNGs)
  - `/Users/comp/Development/gaziyav-review-107/qa-runs/111-dept-3-qa/VERDICT.md` (Round-3 PASS @ `5f7017a2`: 251/251 web tests, 20/20 desktop chat tests, all Chromium PNGs verified)
  - `/Users/comp/Development/gaziyav-review-107/qa-runs/111-dept-4-qa/VERDICT.md` (Round-2 PASS @ `c7c60d55`: 285/285 tests, 1,539/1,539 adaptive browser, 14/14 Dark/Light/Drag Chromium PNGs)
- **Единый интеграционный прогон (`b7c9e0e`):**
  - `bun scripts/i18n-missing.mjs --strict`: **PASS (`0 places, 0 strings without Russian`)**
  - Fresh `tsc --noEmit --incremental false --pretty false`: **PASS (`exit 0`, 0 errors)**
  - Desktop Node (`STUDIO_BIN_DIR=/Applications/Gaziyav.app/Contents/Resources/bin node --test desktop/test/*.test.cjs`): **48 passed, 0 failed, 0 skipped**
  - Integrated Web Bun suites (375 files, включая `place.test.ts`, `voiceover-chain.test.ts`, `motion-alpha.test.ts`, `verify-and-proven.test.ts`, `monitor-splitter-wiring.test.ts`, `frame-encoder.test.ts` standalone и 4 пакета `audit-111-*`): **2,429 passed, 0 failed**
  - Adaptive Browser Contract (real Chromium): **1,539 passed, 0 failed** (656 matrix rows)
- **Официальная сборка macOS arm64 (`1.0.111`, source `bfa059a05a03e2dbd00c6794981447d9adf2b794`):**
  - Артефакт: `/Users/comp/Development/gaziyav-review-107/builds/1.0.111/artifact/Gaziyav.app` (`116s`, Next BUILD_ID `ICItYqMCcqnUplhKGD47e`, binary SHA-256 `57432f32c277e7e9ef6ef7c1a9f74d0296a010028ef52f08a39f65da7a8e35cd`, bundled WASM SHA-256 `3451c3a52147134733d462f49955f1e6fc477a6463905f6ced8f2d72bdb54675`, `codesign --verify --deep --strict` PASS).
- **Финальная независимая native-приёмка собранного `1.0.111` (`VERDICT: PASS`):**
  - Official smoke (`STUDIO_PORT=3625`): **7/7 PASS**
  - Live Native Electron + CDP Acceptance (`STUDIO_PORT=3626`): **ALL PASS** (DEF-01..DEF-21 verified live, 0 JS/network/409/400 errors, real H.264 MP4 `1920×1080` `240f` `verified`, real `gaziyav-chat://` WebContentsView verified, 16/16 PNGs visually audited: `/Users/comp/Development/gaziyav-review-107/qa-runs/1.0.111-final-native/shots/`).
- **Безопасная установка в `/Applications/Gaziyav.app` и post-install smoke:**
  - Backup `1.0.110`: `/Users/comp/Development/gaziyav-review-107/installed-backups/Gaziyav-1.0.110-20261210T215428Z.app`.
  - Installed `/Applications/Gaziyav.app` verified (`1.0.111`, `ICItYqMCcqnUplhKGD47e`, `codesign --verify --deep --strict` PASS, пользовательские данные не затронуты).
  - Isolated post-install smoke (`STUDIO_PORT=3628`): **7/7 PASS**, 0 page errors.


## 2026-12-11 — Закрытие всех 10 замечаний `CHATGPT_111_REVIEW.md`, 3 QA-принятых отдела и выпуск `1.0.112` (Gemini)

- **Входное независимое ревью:** `docs/quality/2026-12-review/CHATGPT_111_REVIEW.md` (1 P1 + 9 P2: `UIST-111-01..06`, `DATA111-LIB-01`, `DATA111-RELINK-02`, `RS111-01`, `RS111-02`, плюс раздел 7 `UIST-111-C02`, `UIST-111-C04`, `RS111-RISK-01`). Все 10 проблем и положительные контроли независимо воспроизведены на `43bf21e` до внесения правок.
- **Независимые QA-отчёты 3 отделов (все Round-2 PASS):**
  - `/Users/comp/Development/gaziyav-review-112/qa-runs/dept-a-qa/VERDICT.md` (Round-2 PASS @ `0de563f`: закрыты 2 P2 регрессии QA R1 — пауза скрытого `GenStage` медиа и `narrow+short` `scroll-padding-bottom`/скроллбар + 150% wrap; 23/23 dev & prod adversarial Chromium, точный replay `run-resize.mjs`, 5 PNG проверены глазами)
  - `/Users/comp/Development/gaziyav-review-112/qa-runs/dept-b-qa/VERDICT.md` (Round-2 PASS @ `267c2ca`: закрыты 3 краевых случая QA R1 — вложенные диалоги А→Б→В, `⋯` Esc в `Segmented`, `dynamicWord` с `vars`; точные replays `run-keyboard.mjs` и `check-i18n.ts`, реальный CDP drag + 8 граней + Esc откат, 151/151 тест)
  - `/Users/comp/Development/gaziyav-review-112/qa-runs/dept-c-qa/VERDICT.md` (Round-2 PASS @ `771b74a`: закрыт баг HTML5 `300×150` default canvas в `encodeCoverSource`; точные replays `library-retry-starvation.test.ts`, `library-partial-repro.test.ts`, `relink-candidate-blob-leak.test.ts`, и `independent-faults.ts` + adversarial в реальном Node `v24.22.0` с `--unhandled-rejections=throw`)
- **Единый интеграционный прогон (`dev/polish-112-review`, merge `2b242932` → candidate `6484b164`):**
  - `bun scripts/i18n-missing.mjs --strict`: **PASS (`0 places, 0 strings without Russian`)**
  - `npx tsc --noEmit --incremental false`: **PASS (`0` errors)**
  - Desktop Node (`9 files`, `desktop/test/*.test.cjs`): **PASS**
  - 24+ изолированных regression-файлов (включая `verify-and-proven.test.ts` 14/14 с встроенным FFmpeg 9.0, `DATA-REVIEW-01..10`, `B01-R1..R5`, `RS111-01/02` Node 24): **PASS**
  - Legacy + Compare Chromium Matrix (`run-legacy-tool-layout-browser.ts`): **825/825 dev + 825/825 prod PASS**
  - Adaptive Chromium Matrix (`run-adaptive-browser.ts`): **1,539/1,539 PASS** (656 matrix rows)
- **Официальная сборка macOS arm64 (`1.0.112`, source `6484b164d8eaf04d2f38e2dafacc4b732b502da6`):**
  - Артефакт: `/Users/comp/Development/gaziyav-review-107/builds/1.0.112/artifact/Gaziyav.app` (`121s`, Next BUILD_ID `huqjL1QfqjOJ8pTR6AODJ`, binary SHA-256 `bf4cc14d4fcaabd4403ac4ae9ecfd84528204e8897bb48fcb692b427ae2c4128`, SSR+static WASM SHA-256 `3451c3a52147134733d462f49955f1e6fc477a6463905f6ced8f2d72bdb54675`, `codesign --verify --deep --strict` PASS).
- **Финальная независимая native-приёмка собранного `1.0.112` (`VERDICT: PASS`):**
  - Отчёт: `/Users/comp/Development/gaziyav-review-112/qa-runs/1.0.112-final-native/VERDICT.md`
  - Official smoke (`STUDIO_PORT=3631`): **7/7 PASS**
  - Live Native Electron + CDP Acceptance (`STUDIO_PORT=3632`): **19/19 PASS** (`UIST-111-01..06`, `C02`, Export `720×600` & `1280×800 @ 24px`, Play/Pause `00:00:00:00→00:00:01:22`, Save/Reopen, реальный H.264 MP4 экспорт `10,031,569` байт `verified` via `/api/export/verify`, 0 JS/console/panel/rejection ошибок, 9/9 свежих PNG визуально проверены QA и куратором).
- **Безопасная установка в `/Applications/Gaziyav.app` и post-install smoke:**
  - Pre-install Acceptance Table оформлена в `GEMINI_112_ACCEPTANCE_AND_HANDOFF.md`.
  - Backup `1.0.111`: `/Users/comp/Development/gaziyav-review-107/installed-backups/Gaziyav-1.0.111-20261211T015045Z.app`.
  - Installed `/Applications/Gaziyav.app` verified (`1.0.112`, `huqjL1QfqjOJ8pTR6AODJ`, `codesign --verify --deep --strict` PASS, `user_data_touched: false`).
  - Isolated post-install smoke (`STUDIO_PORT=3638`): **7/7 PASS**, 0 page errors.


## 2026-12-11 — Визуальный фикс углов карточек Холста нод и выпуск `1.0.113` (Gemini)

- **Дефект (скриншот пользователя):** В `apps/web/src/nodes/components/node-card.tsx` тонкая полоска `h-[2.5px]` с `rounded-t-[calc(1rem-1px)]` сжимала радиус до `2.5px` (плюс `--radius-2xl` в теме равен `1.25rem = 20px`), а подложка заголовка `accent.headerWash` не имела скругления — оба уголка вылезали за скруглённую синюю рамку выделенной карточки.
- **Исправление (`0686c52b`):** Полоска и `accent.headerWash` объединены в `[data-node-header-chrome]` (`overflow-hidden rounded-t-[calc(var(--radius-2xl)-1px)]`) внутри `42px` заголовка (`chromeH=41px`, `chromeRadius=19px`, `cardRadius=20px`), выходной `<Port>` остался снаружи без обрезки.
- **Проверка:** `bun test src/nodes/` **135/135 PASS** (включая новый regression guard в `node-canvas-redesign.test.tsx`), `i18n-missing --strict` = 0, `tsc --noEmit` = 0, официальная сборка `1.0.113` (`66v7nwjqCswpZuMyIaQo_`, `codesign --strict` PASS, WASM SHA-256 `3451c3a5...`), 2× live close-up скриншот выделенной `Video`-ноды проверен глазами, backup `1.0.112` сохранён, установленный `/Applications/Gaziyav.app` прошёл изолированный post-install `smoke.mjs` **7/7 PASS** (`STUDIO_PORT=3645`, `user_data_touched: false`).

## 2026-12-11 — установленная 1.0.114: отдельный checkpoint ChatGPT + Gemini

Source `91addcb6f10c9addd79514a8ea37e3763c1efba1`, ветка `dev/chatgpt-ui-followup-112`, build `IrONl0l4c5ca93gUm2skQ`. Guard остановил замену новой Gemini113 старой 113qa1; объединены наши 7 fixes 5bef2402 и Node 0686c52b. Независимо подтверждены прежние 22 fix/test/runner blobs и оба Node blobs. Старые QA-результаты Gemini выше не пересчитываются.

Evidence root E: `/Users/comp/Development/gaziyav-visual-review-111`.

| Проверка | Факт и предел |
|---|---|
| Fresh 114 build | Node 19 PASS/232 assertions; typecheck0 за 35.29 с; build0 за 79.89 с; independent codesign verify0. `E/candidate-114/{BUILD_MANIFEST,BUILD_STEPS,PACKAGING_RECEIPT}.json`. |
| Original 7 fixes | Полные scoped native сценарии выполнены на 113qa1; исходники сохранены в 114. Независимый evidence review не является вторым UI driver. Все 3 wheels и compound Speed — отдельный headless/handler scope. |
| Native114 integration | Новый процесс сохранил 3 clip records; Speed 100 при Inspector 252 px60/60; Text/Voice headers zoom 1/2 radius19 px; menu/Escape,3port hits при 1x и Textoutput при 2x; header drag250,321→286,339 и один Undo. Не все Node types/zoom/wirecreation. `E/candidate-114/NATIVE_ACCEPTANCE_114.json`. |
| Export114 | Реальный UI17 с 1280×720H.264/30fps+AAC48k2ch;510 decoded frame hashes и PCM совпали с baseline111. MP4 hashes разные, контейнеры не идентичны. `E/candidate-114/native/export-regression.json`. |
| Установка | `/Applications/Gaziyav.app`,09:43:46 Asia/Saigon /02:43:46 UTC. Backup113: `/Users/comp/Development/gaziyav-weekly-2026-12-11/backups/Gaziyav-1.0.113-before-114.app`; codesign_verify0, no_installed_app_main_running_before_replace=true, user_data_untouched=true. |
| Installed restart | 09:45:51 Asia/Saigon /02:45:51 UTC; точный installed bundle, собственный profile, PID 12457 во время проверки; затем exit 0. Все 3 clip states совпали с SHA `d5d40180eda3185ff181652e90eff0036f9f248a29c7be0a8244d6a2a96f6cf4`. `E/release-114/INSTALL_RECEIPT.json`, `native/{rpc-results.jsonl,health-after-installed-restart.json,app-exit.json}`. |

Health114candidate: errors/rejections/panels/console/invariant violations пусты, crashfalse; loafs 421/205 мс и 12 canceled network aborts. Installed restart: те же error-группы пусты, loafs[],2 canceled aborts. Это короткие checkpoint, не общий performance/stability PASS.

Проверены четыре `app-exit.json`: `E/native/`(111), `E/candidate-112/native/`(113qa1), `E/candidate-114/native/`, `E/release-114/native/`. В каждом exit 0, одна строка `net::ERR_FILE_NOT_FOUND` и одна `own-gpu wake answered410`. Источник/ущерб не расследован; существующая до 114 диагностика не объявляется новойрегрессией и не скрывается за фразой «все logs clean». Следующий targeted SEARCH должен установить источник перед fix.

Исходный commit `91addcb6f10c9addd79514a8ea37e3763c1efba1` отправлен без force в GitHub `refs/heads/dev/chatgpt-ui-followup-112` в 09:53:36 Asia/Saigon; `ls-remote` подтвердил тот же SHA. Receipt: `/Users/comp/Development/gaziyav-visual-review-111/release-114/SOURCE_PUSH_RECEIPT.json`. GitHub Release и web deployment не создавались. Документационный checkpoint не меняет установленный source; его итоговый commit указан в журнале.
