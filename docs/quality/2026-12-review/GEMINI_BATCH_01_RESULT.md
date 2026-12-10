# GEMINI_BATCH_01_RESULT — устранение DATA-REVIEW-01…04

**Статус:** `GEMINI_BATCH_01_READY` (`needs-review`)
**Ветка:** `dev/polish-107-review`
**Исходная база:** `1c5e558` (от проверенного `680cc968584ec1a5f116d477613cc9b3fab52f8f`; база аудита `cd5ffe97ae30613f02044a263c00b538e6370101`)
**Продуктовые коммиты кандидата:**
- `ffc3857` — `fix(project): preserve session ownership across recovery and version restore awaits (DATA-REVIEW-03)`
- `bfa527a` — `fix(media): guard async paste rollback across awaits and add Batch 01 regressions (DATA-REVIEW-04)`
- `a4c4c44` — `fix(storage): enforce restart-safe mirror receipts and permanent deletion tombstones (DATA-REVIEW-01, DATA-REVIEW-02)`

---

## 1. Краткое описание исправлений и обоснование протокола

### DATA-REVIEW-01 и DATA-REVIEW-02 (общий протокол disk mirror / deletion)

Оба замечания затрагивают один и тот же контракт `disk-copies.ts ↔ /api/project-files ↔ server/project-files.ts` (и связанный серверный recovery journal `studio/server/journal.ts`), поэтому протокол согласован совместно.

**DATA-REVIEW-01 (restart generation и явная квитанция сохранения):**
- **Причина:** после перезапуска renderer `generations` в `disk-copies.ts` начинался с `1`, сервер молча отвергал `incomingGeneration <= last.generation` и возвращал HTTP `200 { ok: true }`, из-за чего клиент отмечал `flush=true` и `health=idle`, оставляя на диске старую копию.
- **Решение:**
  - В `ProjectDiskCopy` (`apps/web/src/services/storage/project-copy.ts`) добавлены опциональные поля `sessionId?: string` и `writeId?: string` с валидацией в `isProjectDiskCopy`.
  - `writeProjectFile` (`apps/web/src/services/storage/server/project-files.ts`) возвращает типизированный `WriteProjectFileResult`:
    - `{ written: true, status: "written", generation?, editedAt, writeId? }` — только после `fsync` + атомарного `renameSync` + `syncDir` + **readback-верификации** файла на диске (`readWholeCopy` проверяет совпадение `editedAt`, `generation` и `writeId`).
    - `{ written: false, status: "stale", reason, currentGeneration?, currentEditedAt, currentSessionId? }` — явный отказ для `last.editedAt > incomingEditedAt` или `incomingGeneration <= last.generation`.
    - `{ written: false, status: "deleted", deletedAt }` — явный отказ при наличии tombstone.
  - `POST /api/project-files/[id]` (`apps/web/src/app/api/project-files/[[...path]]/route.ts`) мапит результат в HTTP `200` (квитанция), `409` (`stale` с `currentGeneration`/`currentEditedAt`), `410` (`deleted`).
  - `disk-copies.ts` проверяет квитанцию (`status === "written"`, совпадение `generation`, `writeId`, `editedAt`); при `409 stale` поднимает локальный floor `generations` до `max(local, currentGeneration)`. Если это действительно более новая правка (`sentEditedAt > serverEditedAt`, например свежая сессия после перезапуска), клиент один раз перебазируется на `max + 1` (подхватывая и более новый queued snapshot, если он поступил за время ожидания) и повторяет запись с проверкой квитанции. Если правка устаревшая (`sentEditedAt <= serverEditedAt`), клиент бросает `DiskCopyStaleError`, переводит `health.status = "stale"`, не подтверждает успех и не уходит в бесконечный цикл (но не теряет более новую правку, если она встала в `pending`).
  - **Совместимость старых данных:** старые disk-копии без полей `generation` / `sessionId` / `writeId` полностью валидны; более новая правка обновляет их штатно, более старая (`editedAt < legacyEditedAt`) получает `409`. В юнит-тестах минимальные mock-ответы (`new Response()`, `204`, `{ ok: true }`) сохраняют совместимость, но любой protocol-receipt или невалидный JSON строго верифицируется.

**DATA-REVIEW-02 (постоянный tombstone удаления):**
- **Причина:** `removeProjectFile` писал `{ minGeneration: maxGen + 1 }` и `writeProjectFile` разрешал POST с `generation >= minGeneration`, удаляя `.deleted` и воскрешая проект.
- **Решение:**
  - `removeProjectFile(id)` сначала атомарно и с `fsync` + `syncDir` записывает постоянный tombstone `{ v: 2, deletedAt, permanent: true }` **до** удаления `.json`, `.json.prev`, `versions/<id>` и `recovery/<id>.json`. При ошибке записи tombstone существующие файлы остаются нетронутыми и исключение пробрасывается.
  - `readTombstone(id)` трактует как постоянное удаление новый v2 (`permanent: true`), старый legacy v1 (`{ deletedAt, minGeneration }`), а также любой присутствующий нечитаемый `.deleted` (fail-closed).
  - `writeProjectFile` при наличии tombstone всегда возвращает `{ written: false, status: "deleted", deletedAt }` (HTTP `410`) независимо от `generation` (`N+1`, `N+100`, legacy/undefined) и `updatedAt`, не снимая tombstone и не создавая файлов/версий. `listProjectVersions` / `readProjectVersion` возвращают `[]` / `null`.
  - `writeJournal` / `readJournal` (`apps/web/src/studio/server/journal.ts`) и `POST /api/studio/journal/[id]` (`apps/web/src/app/api/studio/[...path]/route.ts`) проверяют `isProjectFileDeleted(id)` и возвращают `false` / `null` / HTTP `410`, чтобы удалённый проект не создавал recovery candidate.
  - В `disk-copies.ts` при `410` или `removeDiskCopy` проект фиксируется в `gone` (обычный `copyToDiskSoon` больше не снимает `gone` и не перезапускает ретраи).
  - Другие неудалённые проекты при холодном старте с пустыми browser metadata восстанавливаются из disk mirror как прежде.

### DATA-REVIEW-03 (владение editor session и revision через все await в recovery/restore)

- **Причина:** `ProjectManager.applyRecovery` и `restoreVersion` не перепроверяли владение сессией после `await storageService.replaceProjectIf(...)`, не отслеживали переключение/повторное открытие через `setActiveProject` и проверяли только `command.depth()` (пропуская `undo + edit` той же глубины); `SaveManager` использовал глобальный булев `isPaused`, а диалоги восстановления не отменяли незавершённую операцию при Cancel/Close/unmount.
- **Решение:**
  - `SaveManager` (`apps/web/src/core/managers/save-manager.ts`): заменён булев `isPaused` на счётчик глобальных пауз `globalPauseDepth` + session-scoped паузы `pause({ projectId, sessionRevision })` / `resume(token)` и `getIsPaused()`. Если во время ожидания restore пользователь открыл другой проект или новую сессию того же ID, новая сессия не остаётся на паузе.
  - `ProjectManager` (`apps/web/src/core/managers/project-manager.ts`):
    - Добавлены монотонные счётчики `sessionRevision` (с публичным `getSessionRevision()`), `activeStateRevision` и per-project `projectActivityRevisions`, обновляемые на create / load / open / close / setActiveProject / rename / thumbnail / trash / save.
    - Введены `captureRestoreOwnership` и `hasRestoreOwnershipDiverged` (проверяют `signal?.aborted`, `wasActive`, `projectActivityRevision`, `loadRevision`, `sessionRevision`, `activeStateRevision`, `active.metadata.id`, `active.metadata.name`, `command.getRevision()`, `command.depth()`, `boards`, `updatedAt`, `contentSignature`, `recoveryEntry`).
    - Проверка владения выполняется до и после **каждого** `await` в `applyRecovery({ signal })` и `restoreVersion({ id, createdAt, signal })`, включая шаг сразу **после** `replaceProjectIf`.
    - При расхождении после `replaceProjectIf`: live-состояние, `editor.command`, `editor.scenes`, `recoveryEntry` и recovery journal не трогаются; для хранилища выполняется строго условный compare-and-swap откат `revertStorageIfUnchanged` (`replaceProjectIf` с `expectedUpdatedAt: nextSerialized.metadata.updatedAt`) — если за это время уже записалась более новая сохранённая ревизия, CAS видит конфликт и **не перезаписывает** её. Safety checkpoint `before-restore` сохраняется.
  - `RestoreVersionDialog` (`apps/web/src/project/components/restore-version-dialog.tsx`) и `RecoveryDialog` (`apps/web/src/reliability/recovery-dialog.tsx`): подключён `AbortController` с явной отменой при Cancel/Close/unmount, защитой от двойного клика и без ложных тостов после отмены.

### DATA-REVIEW-04 (generation/session-защита асинхронного rollback при вставке медиа)

- **Причина:** `AddMediaAssetCommand.rollbackFailedExecution` проверял `ledger.generation === execGen` только до входа в `rollbackFailedExecution`, но не после `await storageService.deleteMediaAsset(...)`, `dropEditingOriginal` и `await loadProject`/`loadAllMediaAssets`. При `fail → cleanup awaits delete → Undo → Redo → delete resolves` старый rollback удалял live asset, timeline clip, `editingOriginal` новой генерации, сбрасывал FPS и записывал ложное уведомление об ошибке.
- **Решение:**
  - `MediaManager` (`apps/web/src/core/managers/media-manager.ts`): добавлен синхронный `detachEditingOriginal({ assetId, originalId })`, удаляющий оригинал из памяти только при совпадении `originalId`, без лишнего внеочередного `await deleteMediaAsset`.
  - `AddMediaAssetCommand` (`apps/web/src/commands/media/add-media-asset.ts`):
    - В `execute()` фиксируются `owningSession = editor.project.getSessionRevision()` и `owningMediaSession = editor.media.getSessionToken()`, а также очищается устаревшая запись `failedImports` для `(projectId, assetId)` (как и в `undo()`).
    - В `runSave` и `rollbackFailedExecution` после **каждого** `await` (`deleteMediaAsset(assetId)`, `deleteMediaAsset(originalForSave.id)`, `loadProject`, `loadAllMediaAssets`, `saveProject`) проверяется `stillOwned()` (`ledger.generation === execGen && ledger.desired === "absent"`).
    - Для активного `projectId` проверяется `isOwningLiveSession(editor)`: если проект был закрыт и заново открыт в новой сессии, старый rollback не мутирует новую сессию, её медиа, клипы, `editingOriginal`, FPS и список ошибок.
    - В `notice.retry()` добавлен guard `ledger.generation === execGen && ledger.desired === "absent"`, чтобы устаревшая кнопка Retry не конфликтовала с Undo/Redo.

---

## 2. Изменённые файлы (baseline `1c5e558` → candidate `a4c4c44`)

**Продуктовый код (12 файлов):**
1. `apps/web/src/services/storage/project-copy.ts`
2. `apps/web/src/services/storage/server/project-files.ts`
3. `apps/web/src/app/api/project-files/[[...path]]/route.ts`
4. `apps/web/src/services/storage/disk-copies.ts`
5. `apps/web/src/studio/server/journal.ts`
6. `apps/web/src/app/api/studio/[...path]/route.ts`
7. `apps/web/src/core/managers/save-manager.ts`
8. `apps/web/src/core/managers/project-manager.ts`
9. `apps/web/src/project/components/restore-version-dialog.tsx`
10. `apps/web/src/reliability/recovery-dialog.tsx`
11. `apps/web/src/core/managers/media-manager.ts`
12. `apps/web/src/commands/media/add-media-asset.ts`

**Тесты (2 файла):**
13. `apps/web/src/services/storage/__tests__/batch-01-review-regressions.test.ts` (новый: 6 расширенных регрессионных сценариев + контрпримеры для DATA-REVIEW-01..03)
14. `apps/web/src/commands/media/__tests__/paste-media-isolation-and-format.test.ts` (+4 регрессионных сценария для DATA-REVIEW-04; все 6 исходных тестов сохранены без изменений)

**Координационные Markdown (обновляются отдельным docs-коммитом поверх `a4c4c44`):**
- `docs/quality/2026-12-review/TASKS.md`
- `docs/quality/2026-12-review/HANDOFF.md`
- `docs/quality/2026-12-review/TEST_LOG.md`
- `docs/quality/2026-12-review/GEMINI_BATCH_01_RESULT.md`

---

## 3. Команды и результаты проверок (synthetic profile only)

Все прогоны выполнены из `apps/web` с Bun 1.2.18, `STUDIO_TEST=1` и свежими временными `STUDIO_DATA_DIR`, `STUDIO_SUPPORT_DIR`, `LIPSYNC_HOME` в `/Users/comp/Development/gaziyav-agy-lab/`. Пользовательский профиль, проекты и ключи не затрагивались.

| Проверка | Команда | До (`1c5e558`) | После (`a4c4c44`) | Evidence |
|---|---|---|---|---|
| 3 независимых repro (5 P1 + 1 control) | `STUDIO_TEST=1 STUDIO_DATA_DIR=... STUDIO_SUPPORT_DIR=... bun test /Users/comp/Development/gaziyav-agy-lab/batch01-repro/tests/{storage-repro,recovery-race-repro,media-rollback-repro}.test.ts` | **1 pass, 5 fail** | **6 pass, 0 fail** (12 expect) | `/Users/comp/Development/gaziyav-agy-lab/batch01-evidence/repros-after.log` |
| Существующие + новые регрессии (`storage`, `media`, `core/managers`, `project`, `commands`, `clipboard`, `toast-length`) | `STUDIO_TEST=1 STUDIO_DATA_DIR=... STUDIO_SUPPORT_DIR=... LIPSYNC_HOME=... bun test src/services/storage/__tests__/ src/commands/media/__tests__/ src/core/managers/__tests__/ src/project/__tests__/ src/commands/__tests__/ src/commands/timeline/clipboard/__tests__/ src/i18n/__tests__/toast-length.test.ts` | — | **178 pass, 0 fail** (5464 expect, 42 files) | `/Users/comp/Development/gaziyav-agy-lab/batch01-evidence/batch01-suites.log` |
| `tsc --noEmit` | `NODE_OPTIONS="--max-old-space-size=6100" node ../../node_modules/typescript/bin/tsc --noEmit --incremental false --pretty false` | PASS (0 errors) | **PASS (0 errors)** | `/Users/comp/Development/gaziyav-agy-lab/batch01-evidence/tsc-after.log` |
| `next build` | `NODE_OPTIONS="--max-old-space-size=6100" node ../../node_modules/next/dist/bin/next build` | — | **PASS** (Next.js 16.2.4 Turbopack, 18.8s compile, 37.7s TS) | Лог сборки в рабочей сессии |

Изменения harness при адаптации 3 внешних repro: заменены только пути импорта со `snapshot-680cc968` на `/Users/comp/Development/gaziyav-agy-107`; ни один assertion и ни один сценарий не менялись и не ослаблялись.

---

## 4. Оставшиеся риски и ограничения

1. **Протокол restart rebase при неизменном `updatedAt`:** если свежая сессия после перезапуска пытается отправить disk mirror с тем же или меньшим `updatedAt` (`sentEditedAt <= serverEditedAt`), сервер правомерно возвращает `409 stale` (не перезаписывая диск) и поднимает локальный floor `generations`; следующая реальная правка с новым `updatedAt` пройдёт с `generation = floor + 1`.
2. **Постоянный tombstone на диске:** `.deleted` намеренно не снимается обычным POST; если в будущем понадобится явное восстановление удалённого проекта как нового проекта, следует использовать новый `projectId` (как уже делает `saveSnapshotAsNewProject`).
3. **Вне границ Пакета 01:**
   - Глобальный `i18n-missing.test.ts` имеет предсуществующий долг (100 строк от базового `680cc96`, не относящихся к новым правкам Пакета 01).
   - Сквозной live UI E2E в установленном `/Applications/Gaziyav.app`, push в GitHub и локальная пересборка/установка приложения не выполнялись до независимой приёмки (`BATCH_01_VERIFIED <HEAD>`).
   - Прочие пакеты (RF-01..04, SVC-R01..06, дизайн/адаптация панелей, P2) в этот пакет не включались.

---

## 5. Точка остановки

**`GEMINI_BATCH_01_READY`** — продуктовые записи остановлены; ветка `dev/polish-107-review` готова к независимому snapshot и приёмке ChatGPT.
