# Дополнительные подтверждённые случаи перед1.0.108

## Часы компьютера позади времени проекта

Это прежний дефект, воспроизведённый также наaa17 без restore. Не регрессия Gemini335bda6.
Corrected saved-signature fixture: будущий metadata.updatedAt, отменённое восстановление, два Rename, настоящий UpdateProjectSettingsCommand. Поздний save получал более ранний updatedAt; disk mirror правильно отвечал409 older-edit.
Root также подтвердил вариант первого редактирования через настоящий ProjectManager.loadProject (migrations/media decoding/recovery discovery — заглушены как не относящиеся к выбору ревизии).
Исправление0e3093cbbcde13b43df5c4b7a2bb3592c88e8526: запоминать принятую ревизию после load/save, поднимать только отстающий timestamp, сохранять дату no-op save. Server fence/CAS не ослаблялись.
Tests: b01-r5-rollback-mirror-integration.test.ts — исходные5 сохранены, добавлены3 end-to-end regressions. Red2→green2 и red1→green1, итог8/8,105 assertions. Отдельный peer до combined gate.
Evidence:/Users/comp/Development/gaziyav-review-107/batch01-final-review/root/clock-floor-followup; независимый исходный fixture:batch01-review/data/r5-final-independent.
Первый one-rename fixture имел неполный contentSignature setup и не используется как доказательство. Исправленный сценарий и baseline/positive controls сохранены.

## DATA04: late Retry / metadata / flush

На3c6dc96c реальный EditorCore/MediaManager/StorageService, синтетические file/metadata adapters:
- Retry→Undo→Redo возвращает A: контрольPASS.
- Rename после этого сохраняет B user name; late Retry возвращает diskNameA.png при liveNameB:FAIL.
- flushPendingMediaWrites завершается при pending Retry:FAIL.
- Same-ID API replacementB затем lateRetryA даёт liveB/storedA:FAIL; этот вариант не объявляется доказанным обычным UI reuse-ID.
Render и services независимо повторили1PASS/3FAIL,23 assertions.
Evidence:batch01-review/media/final-r4-content/retry-content.test.ts; независимый лог:batch01-final-review/services/r4-content-services-independent.log.
Владелец исправления:render, отдельные work-media-retry-final / dev/polish-media-retry-final. Main не затрагивается до cherry-pick root.
После корректного включения Retry во flush тест должен сначала подтвердить pending flush, затем освободить задержанную запись и ждать completion. Старый await-flush-before-release создавал бы сам искусственный deadlock; конечные data assertions сохраняются.

1.0.108 остаётся целью до combined tests, package/native acceptance и фактической установки.
