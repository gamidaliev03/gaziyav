# Batch 01 Final Result — `B01-R5` (`DATA-REVIEW-03-R2`)

- **Статус:** `GEMINI_BATCH_01_FINAL_READY` (`needs-review`)
- **Ветка:** `dev/polish-107-review`
- **База до правки R5:** `aa17d821ef3456030d49f0d72508fea74295c78b` (все 9 reviewer tests по `B01-R1..R4` PASS)
- **Продуктовый коммит R5:** `335bda62a467f1a14fba3e3bf0365e5d4a30e0c0` (`fix(project): make restore rollback compensation monotonic for disk mirror consistency (B01-R5)`)
- **Спецификация:** `docs/quality/2026-12-review/BATCH_01_REVISION_REVIEW_R5.md`
- **Ограничения соблюдены:** `older-edit` fence на сервере не ослаблен и не снят; принятые фиксы `DATA-REVIEW-01..04` и `B01-R1..R4` не затронуты; повторный `next build` намеренно пропущен по указанию координатора (полный package/live gate выполняет root); UI-ветки (`work-ui-*`), GitHub push и `/Applications/Gaziyav.app` не трогались; все прогоны выполнены в изолированном синтетическом профиле.

---

## 1. Диагноз и причина (`B01-R5` / `DATA-REVIEW-03-R2`)

При отмене `restoreVersion` или `applyRecovery` во время `storageService.replaceProjectIf`:

1. Первая запись (`replaceProjectIf`) временно фиксировала в локальном хранилище отменяемую версию (`CANCELLED_OLD_VERSION`) с новым `updatedAt = T_restore`.
2. Если в этот момент в очереди IndexedDB стоял readonly-снимок disk mirror (`flushPendingDiskCopy` → `diskCopyOf`), он читал именно `CANCELLED_OLD_VERSION` (`T_restore`) и успешно записывал её на диск (HTTP 200, generation 1).
3. Затем `hasRestoreOwnershipDiverged` срабатывал и вызывал `revertStorageIfUnchanged`, который откатывал локальное хранилище к `previousStored` (`KEPT_CURRENT`) со **старым** `updatedAt = T_prev < T_restore`.
4. Серверный `older-edit` fence в `apps/web/src/services/storage/server/project-files.ts` корректно отклонял `KEPT_CURRENT` кодом `409 { status: "stale", reason: "older-edit" }`. В результате локально оставался `KEPT_CURRENT`, а на диске — `CANCELLED_OLD_VERSION` с более новым `updatedAt`, и следующий `storageService.loadProjectOrBackup` восстанавливал отменённую версию (`fromBackup=true`).

---

## 2. Реализованное решение (Option A — монотонная авторитетная компенсация)

Изменён только `apps/web/src/core/managers/project-manager.ts` (серверный `older-edit` fence в `project-files.ts` остался нетронутым):

1. **Per-project monotonic floor (`minNextUpdatedAtByProject`)**:
   - Добавлены хелперы `noteMonotonicUpdatedAt(projectId, timeMs)` и `nextMonotonicUpdatedAtMs(projectId, ...candidateFloors)`, гарантирующие строго возрастающий `updatedAt` (`Math.max(Date.now(), maxFloor + 1)`).
2. **Авторитетная CAS-компенсация в `revertStorageIfUnchanged`**:
   - При откате после `hasRestoreOwnershipDiverged` (единый путь для `restoreVersion` и `applyRecovery`) компенсация формируется как новая авторитетная ревизия с `compensatedMs = nextMonotonicUpdatedAtMs(id, committedMs, previousMs)` (`compensatedMs > committedMs` и `> previousMs`).
   - Содержимое проекта (`scenes`, `settings`, `boards`, `timelineViewState`), `metadata.id`, `metadata.createdAt`, ссылки на медиа и safety checkpoint (`before-restore`) сохраняются полностью без искажений.
   - Сохраняется строгий CAS `storageService.replaceProjectIf({ id, expectedUpdatedAt: committedUpdatedAt, serialized: compensated })`: если между временной записью и компенсацией уже легла более новая конкурирующая запись, CAS видит конфликт и **не** перезаписывает её.
   - При успешной замене (`result.replaced === true`) `storageService.replaceProjectIf` планирует актуальный disk copy с `compensatedMs`, а `ProjectManager` фиксирует `noteMonotonicUpdatedAt(id, compensatedMs)`.
3. **Согласованность последующих правок в той же сессии (включая ту же миллисекунду)**:
   - `buildProjectForSave`, `renameProject` (`renameOpen`), `applyRecovery` и `restoreVersion` учитывают `minNextUpdatedAtByProject`, поэтому любая принятая правка или переименование сразу после отменённого restore получает `updatedAt > compensatedMs` и принимается как локально, так и на disk mirror без ложного `older-edit`. Для обычных открытий без restore/компенсации `floorTime === 0`, так что no-op сохранения по-прежнему не меняют `updatedAt`.

---

## 3. Изменённые файлы

- `apps/web/src/core/managers/project-manager.ts` — монотонная авторитетная CAS-компенсация в `revertStorageIfUnchanged` и per-project monotonic floor в `applyRecovery`, `restoreVersion`, `buildProjectForSave`, `renameProject`.
- `apps/web/src/services/storage/__tests__/b01-r5-rollback-mirror-integration.test.ts` — новый интеграционный набор из 5 тестов (69 `expect()`), покрывающий:
  1. `restoreVersion` cancel с `overlap=false` и `overlap=true` (`local`, `disk`, `loadProjectOrBackup`, `fromBackup=undefined`, `createdAt`, `mediaId`, `before-restore` checkpoint, `health.status="idle"`).
  2. `applyRecovery` cancel с `overlap=true` (`local`, `disk`, `reopen`, `mediaId`).
  3. Новая правка в той же сессии (`UpdateProjectSettingsCommand` + немедленный `save.flush()`) во время отменённого restore с overlap (проверяет, что `#234567` переживает и local, и disk mirror, и `loadProjectOrBackup`).
  4. Конкурирующая запись другой сессии сразу после временного restore commit (CAS не откатывает `COMPETING_NEWER_WRITE`).
  5. Задержанный in-flight `CANCELLED_OLD_VERSION` POST, завершающийся после коммита компенсации (mirror всё равно сходится к `KEPT_CURRENT`), а также повторный/запоздалый `CANCELLED_OLD_VERSION` POST напрямую на `/api/project-files/[id]` (серверный `older-edit` fence возвращает HTTP `409 stale / older-edit`).
  6. Позитивный контроль: обычный непрерывный `restoreVersion` корректно сохраняет `RESTORED_VERSION` в local, disk mirror и reopen с сохранённым `before-restore` checkpoint.

*(Примечание по изоляции тестов: в ходе полного прогона всех 43 тест-файлов в одном процессе Bun обнаружено, что 5 предсуществующих файлов `src/core/managers/__tests__/{new-clip-save,save-dirty-event,save-guard,save-triggers,typed-text-save}.test.ts` перезаписывают own-property `storageService.saveSerializedProject` на синглтоне без восстановления. Предсуществующие тесты вне скоупа R5 не трогались; новый `b01-r5-rollback-mirror-integration.test.ts` изолирует и восстанавливает собственные дескрипторы `storageService` и `window` в `cleanup`/`afterEach`, обеспечивая детерминированный PASS при любом порядке запуска.)*

---

## 4. Проверки и доказательства

Все проверки после правки выполнены на точном продуктовом HEAD `335bda62a467f1a14fba3e3bf0365e5d4a30e0c0` в чистом синтетическом профиле (`STUDIO_TEST=1`, изолированные `STUDIO_DATA_DIR`, `STUDIO_SUPPORT_DIR`, `LIPSYNC_HOME`):

| Проверка | До (`aa17d82`) | После (`335bda6`) | Лог |
|---|---|---|---|
| Reviewer repro `rollback-mirror-integration-v2.test.ts` | **1 pass, 1 fail** (`overlap=true` → `409 older-edit`, `disk="CANCELLED_OLD_VERSION"`, `reopened="CANCELLED_OLD_VERSION"`, `fromBackup=true`) | **2 pass, 0 fail** (`overlap=true` → HTTP 200 gen 2, `disk="KEPT_CURRENT"`, `reopened="KEPT_CURRENT"`, `fromBackup=false`, `health="idle"`) | `/Users/comp/Development/gaziyav-agy-lab/batch01-r5-repro/evidence/r5-baseline-red.log` → `r5-all-repros-after.log` |
| Все 7 независимых repro-файлов (`R5` + `B01-R1..R4` + `DATA-REVIEW-01..04`) | — | **17 pass, 0 fail** (73 `expect()`, 7 files, 818ms) | `/Users/comp/Development/gaziyav-agy-lab/batch01-r5-repro/evidence/r5-all-repros-after.log` |
| Все 43 регрессионных тест-файла репозитория | 184 pass (42 files) | **189 pass, 0 fail** (5,645 `expect()`, 43 files, 9.69s) | `/Users/comp/Development/gaziyav-agy-lab/batch01-r5-repro/evidence/r5-repo-suites.log` |
| `tsc --noEmit --incremental false --pretty false` (`apps/web`) | PASS | **PASS (0 errors, exit 0)** | `/Users/comp/Development/gaziyav-agy-lab/batch01-r5-repro/evidence/r5-tsc-after.log` |
| `next build` | PASS на `8b49101` | намеренно пропущен по указанию координатора (полный package/live gate выполняет root) | — |

---

## 5. Оставшиеся риски и границы

- **Реальный packaged build и live smoke:** намеренно отложены на root package/live gate после независимой приёмки `B01-R5`.
- **Поведение при `applyRecovery` на проекте без ранее сохранённой записи (`previousStored === null`):** если в IndexedDB вообще не было записи до вызова `applyRecovery`, компенсировать нечего (поведение прежнее, `revertStorageIfUnchanged` возвращает `false`).
- **Обновление метаданных карточки `updatedAt` при отменённом restore:** компенсация увеличивает `metadata.updatedAt` на минимально необходимое (+1ms поверх `committedUpdatedAt` или `Date.now()`), не изменяя `createdAt`, контент и checkpoint. Это ожидаемое и необходимое свойство монотонного контракта disk mirror (Option A из `BATCH_01_REVISION_REVIEW_R5.md`).
- Продуктовые правки на ветке `dev/polish-107-review` полностью остановлены до решения ChatGPT.
