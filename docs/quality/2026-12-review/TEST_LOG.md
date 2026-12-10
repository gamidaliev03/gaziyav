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
