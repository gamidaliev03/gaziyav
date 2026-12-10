# GEMINI_BATCH_01_REVISION_RESULT — закрытие остаточных замечаний `B01-R1…R4`

**Статус:** `GEMINI_BATCH_01_REVISION_READY` (`needs-review`)
**Ветка:** `dev/polish-107-review`
**Предыдущий кандидат:** `a7f27c2242691be28e57c8c2573740efdb12a917` (`CHANGES REQUESTED` в `BATCH_01_REVIEW_CHANGES_REQUESTED.md`)
**Продуктовые коммиты ревизии поверх `a7f27c2`:**
- `7fc8e01` — `fix(storage): require strict backup receipts and bound receipt body reads (B01-R1, B01-R2)`
- `9fccffd` — `fix(save): defer dirty edits across scoped restore pauses with session ownership (B01-R3)`
- `8b49101` — `fix(media): serialize failed import retry through per-asset ledger across Undo/Redo/reopen (B01-R4)`

---

## 1. Устранённые остаточные дефекты

### `B01-R1` — строгий протокол квитанций backup без production-обходов (`DATA-REVIEW-01`)
- **Файл:** `apps/web/src/services/storage/disk-copies.ts` (`parseReceiptJson`, `write`)
- **Что исправлено:**
  - Полностью удалён production-bypass для пустого тела (`200`/`204`), голого `{ ok: true }`, неполных объектов и проглоченных ошибок чтения `response.text()`.
  - Успешный `2xx`-ответ теперь принимается **только** при наличии валидного JSON-объекта со всеми подтверждающими полями запроса: `ok === true`, `status === "written"`, `generation === sentGeneration`, `writeId === sentWriteId`, `editedAt === sentEditedAt` (конечное число).
  - Любая отсутствующая, нечитаемая, битая или несовпадающая квитанция бросает ошибку, переводит `health.status = "stale"`, не обновляет `lastConfirmedGeneration`/`lastConfirmedEditedAt` и возвращает `false`.
  - Загрузка старых (legacy) disk-копий без `generation`/`writeId` при чтении с диска (`readProjectFile` / `isProjectDiskCopy`) сохранена отдельно и полностью совместима.
- **Адаптация старых unit-fixtures (без ослабления assertions):**
  - В `apps/web/src/services/storage/__tests__/disk-copies.test.ts` и `apps/web/src/services/storage/__tests__/data-01-to-04.test.ts` моки `POST /api/project-files/...` обновлены так, чтобы возвращать реалистичную серверную квитанцию (`{ ok: true, status: "written", generation, editedAt, writeId }`). Ни один assertion не изменён и не ослаблен.

### `B01-R2` — ограничение чтения тела ответа по дедлайну и безопасное освобождение writer (`DATA-REVIEW-01`)
- **Файл:** `apps/web/src/services/storage/disk-copies.ts` (`readResponseTextBounded`, `write`, `flush`)
- **Что исправлено:**
  - Введён единый `attemptDeadline = Date.now() + timeouts.writeTimeoutMs` на весь HTTP-обмен попытки: заголовки `fetch(...)` + потоковое чтение тела ответа через `response.body.getReader()` внутри `readResponseTextBounded`.
  - При истечении `writeTimeoutMs`, `AbortController.abort()` или ошибке потока reader немедленно отменяется (`reader.cancel(reason)`), обработчик abort снимается, lock освобождается в `finally`, `write()` завершается отказом, а `flush().finally` освобождает `writing` и `inFlightControllers`.
  - Следующий здоровый backup для того же `projectId` запускается сразу без зависания; позднее закрытие/данные старого потока не могут повлиять на состояние нового writer.
  - Если более новый snapshot встал в `pending` во время зависшей попытки (даже при `retryDelaysMs: []`), `.finally` планирует его немедленно (`hasNewerPending`). Идемпотентный ретрай того же snapshot после обрыва ответа проходит с `generation + 1`.

### `B01-R3` — сохранение dirty / emergency journal / autosave при scoped restore pause (`DATA-REVIEW-03`)
- **Файлы:** `apps/web/src/core/managers/save-manager.ts`, `apps/web/src/core/managers/project-manager.ts`
- **Что исправлено:**
  - `SavePauseScope` получил флаг `deferDirty?: boolean`, разделяющий два режима паузы:
    - глобальная пауза загрузки (`openProject`, шаг синхронного коммита `initializeScenes`): режим `"drop"` — подавляет синтетические события гидрации сцен.
    - scoped-пауза на время асинхронных шагов `applyRecovery` / `restoreVersion`: режим `"defer"` — **не отбрасывает** `markDirty()` / `markViewDirty()`, фиксирует `dirtyOwner = { projectId, sessionRevision }` и `hasPendingSave = true` (так что `getIsDirty()` сразу `true` и `writeEmergencyJournal()` сразу защищает принятую правку), при этом откладывает запуск `queueSave()` до `resume(pauseToken)`.
  - При `resume(pauseToken)` после отмены/дивергенции restore `SaveManager` проверяет совпадение `dirtyOwner` с активной сессией и сразу ставит автосохранение в очередь (`queueSave()`).
  - При переключении на другой проект/сессию `dropForeignDirtyState()` сбрасывает чужой `dirtyOwner`, гарантируя, что отложенная правка проекта A никогда не сохранится в проект B.
  - При успешном непрерванном restore коммит `initializeScenes` + `clearDirty()` выполняется в короткой синхронной глобальной паузе `pause()`/`resume()`, оставляя `getIsDirty() === false` и `getIsPaused() === false`.
- **Точность формулировки охвата:** проверка подтверждает core API и инвариант конкурентности `SaveManager` + `ProjectManager` (`restoreVersion` / `applyRecovery` с `AbortSignal` и реальным `UpdateProjectSettingsCommand`), а не отдельный нативный UI-жест клика «Cancel» в `RecoveryDialog` (где «Don't restore» отключена во время активного восстановления).

### `B01-R4` — сериализация `notice.retry()` через per-asset ledger с проверкой после `await` (`DATA-REVIEW-04`)
- **Файл:** `apps/web/src/commands/media/add-media-asset.ts` (`retryFailedImport`)
- **Что исправлено:**
  - `notice.retry()` больше не вызывает `MediaManager.addMediaAsset(...)` в обход per-asset ledger.
  - Перед стартом retry ждёт завершения текущей цепочки `ledger.chain` (если есть), проверяет `ledger.generation === expectedGen && ledger.desired === "absent"`, владение сессией и отсутствие повторно занятого `assetId` в live media; затем регистрирует новую генерацию `retryGen = ++ledger.generation`, `ledger.desired = "present"`.
  - После каждого `await storageService.saveMediaAsset(...)` (для основного файла и для `editingOriginal`) заново проверяется владение `retryGen` и сессией:
    - Если за время ожидания выполнен `Undo` (и `ledger.desired === "absent"`), устаревшая запись немедленно компенсируется сериализованным удалением через `ledger.chain` (`enqueueReconcileDelete`), не оставляя воскрешённый файл (и `editingOriginal`) на диске и возвращая `false`.
    - Если выполнен `Undo → Redo` (`ledger.desired === "present"`) или открыта новая сессия того же `projectId`, уже владеющая этим `assetId`, удаление пропускается — активный asset новой генерации/сессии не трогается, возвращается `false`.
    - При переключении на другой проект B во время pending retry осиротевшая запись проекта A очищается на диске, проект B остаётся нетронутым.
    - Обычный успешный `Retry` сохраняет asset + `editingOriginal`, снимает notice и корректно откатывается последующим `Undo`.

---

## 2. Изменённые файлы (ревизия `a7f27c2` → `8b49101`)

**Продуктовый код (4 файла):**
1. `apps/web/src/services/storage/disk-copies.ts`
2. `apps/web/src/core/managers/save-manager.ts`
3. `apps/web/src/core/managers/project-manager.ts`
4. `apps/web/src/commands/media/add-media-asset.ts`

**Тесты (4 файла):**
5. `apps/web/src/services/storage/__tests__/disk-copies.test.ts` (реалистичная серверная квитанция в mock-ответах)
6. `apps/web/src/services/storage/__tests__/data-01-to-04.test.ts` (реалистичная серверная квитанция из `writeProjectFile` в mock-обработчике)
7. `apps/web/src/services/storage/__tests__/batch-01-review-regressions.test.ts` (+3 новых теста: `B01-R1`, `B01-R2`, `B01-R3`, плюс изоляция `projectBackups.add` spy)
8. `apps/web/src/commands/media/__tests__/paste-media-isolation-and-format.test.ts` (+3 новых теста `B01-R4`: `Retry→Undo` + `Retry after Undo`, `Retry→Undo→Redo`, `session switch` + `same-ID reuse` + `ordinary successful Retry→Undo`)

---

## 3. Верификация (synthetic profile only, HEAD `8b49101`)

| Проверка | До (`a7f27c2`) | После (`8b49101`) | Evidence |
|---|---|---|---|
| 3 ревизионных adversarial repro (`B01-R1..R4`) | **4 pass, 5 fail** (48 expect) | **9 pass, 0 fail** (в общем прогоне 6 repro-файлов: **15 pass, 0 fail**, 65 expect) | [rev-baseline-red.log](file:///Users/comp/Development/gaziyav-agy-lab/batch01-rev-repro/evidence/rev-baseline-red.log) → [rev-repros-after.log](file:///Users/comp/Development/gaziyav-agy-lab/batch01-rev-repro/evidence/rev-repros-after.log) |
| 3 исходных Batch 01 repro (`storage`, `recovery-race`, `media-rollback`) | 6 pass, 0 fail | **6 pass, 0 fail** (в составе 15/15 выше) | [rev-repros-after.log](file:///Users/comp/Development/gaziyav-agy-lab/batch01-rev-repro/evidence/rev-repros-after.log) |
| Все 42 регрессионных и targeted-файла репозитория | 178 pass, 0 fail | **184 pass, 0 fail** (5,576 expect, 42 files) | [rev-repo-suites.log](file:///Users/comp/Development/gaziyav-agy-lab/batch01-rev-repro/evidence/rev-repo-suites.log) |
| `tsc --noEmit --incremental false --pretty false` | PASS (0 errors) | **PASS (0 errors)** | [rev-tsc-after.log](file:///Users/comp/Development/gaziyav-agy-lab/batch01-rev-repro/evidence/rev-tsc-after.log) |
| `next build` (`Next.js 16.2.4 Turbopack`) | PASS | **PASS** (compile 21.2s, TS 39.3s, 8/8 static pages; 17 pre-existing Turbopack/NFT warnings сохранены в логе) | [rev-next-build.log](file:///Users/comp/Development/gaziyav-agy-lab/batch01-rev-repro/evidence/rev-next-build.log) |

---

## 4. Оставшиеся ограничения и замечания вне рамок ревизии

1. **Упаковка релиза (`montage-bundle`):** pre-step `montage-bundle` в текущей копии пропускается из-за отсутствия `@remotion/bundler` в `vendor/arm64/remotion` (предсуществующая предпосылка релизной сборки, не связанная с DATA-правками; проверить до полной упаковки приложения).
2. **Turbopack / NFT warnings:** 17 предсуществующих предупреждений широкого паттерна трассировки в сторонних серверных модулях (`library`, `own`, `whisper`, `modal`, `production`) сохранены в логе `rev-next-build.log`.
3. **Покрытие переводов (`ru.ts`):** часть ранее существовавших сообщений восстановления (`project-manager.ts`, `add-media-asset.ts`) остаётся в базовом долге `i18n-missing` от `680cc96`.
4. **Границы этапа:** release push в GitHub, замена `/Applications/Gaziyav.app` и следующий этап (`ROADMAP.md` — адаптивный дизайн окон) не запускались. Root-owned файлы (`RUN_STATE.json`, `ROADMAP.md`, `SCHEDULE.md`, `START_HERE.md`, `STATUS.md`, `BATCH_01_REVIEW_CHANGES_REQUESTED.md`, `GEMINI_BATCH_01_REVISION_REQUEST.md`) не изменялись.

---

## 5. Точка остановки

**`GEMINI_BATCH_01_REVISION_READY`** — продуктовые правки остановлены; кандидат готов к независимой приёмке ChatGPT (`BATCH_01_VERIFIED <HEAD>`).
