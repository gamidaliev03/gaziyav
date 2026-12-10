# Очередь исправлений

Статусы: queued → assigned → implementing → needs-review → verified → committed → released. Отдельно blocked с причиной и точкой продолжения.

## Пакет 01 — надёжность проекта и Undo/Redo

Владелец реализации: Gemini (ветка `dev/polish-107-review`; финальная доработка `B01-R5` / `DATA-REVIEW-03-R2` зафиксирована в `335bda6`, продуктовые записи остановлены до приёмки ChatGPT).
Источник: `/Users/comp/Development/gaziyav-review-107/data/findings-data-edit-v1.md`, `/Users/comp/Development/gaziyav-review-107/data/GEMINI_BATCH_01.md`, `docs/quality/2026-12-review/BATCH_01_REVIEW_CHANGES_REQUESTED.md`, `docs/quality/2026-12-review/BATCH_01_REVISION_REVIEW_R5.md`.
Отчёты пакета: `docs/quality/2026-12-review/GEMINI_BATCH_01_RESULT.md`, `docs/quality/2026-12-review/GEMINI_BATCH_01_REVISION_RESULT.md`, `docs/quality/2026-12-review/GEMINI_BATCH_01_FINAL_RESULT.md`.

| ID | Приоритет | Задача | Статус |
|---|---|---|---|
| DATA-REVIEW-01 | P1 | После restart disk mirror не должен молча оставаться старым при успешном ack (`B01-R1`, `B01-R2` проверены PASS) | needs-review |
| DATA-REVIEW-02 | P1 | Поздний save не должен снимать permanent-deletion tombstone | needs-review |
| DATA-REVIEW-03 | P1 | Recovery/Restore не может заменить новую live session после await (`B01-R3` PASS; `B01-R5` rollback↔mirror исправлен в `335bda6`) | needs-review |
| DATA-REVIEW-04 | P1 | Старый rollback вставки не удаляет успешно повторённый Redo (`B01-R4` проверен PASS) | needs-review |

## Следующие пакеты

1. RF-01..04: strict rendering, custom LUT, ресурсы кадра и неизвестные переходы.
2. SVC-R01..04/06 и FX-SVC-R02: журнал расходов, staging leases, visual evidence, подтверждение публикации, GIF frame contract.
3. Дизайн и адаптация: Lipsync, Voice-over, Source Monitor, Color inspector; общий responsive contract.
4. Оставшиеся P2 DATA/EDIT/render/services и интеграция UI-команд.
5. Живой монтаж, экспорт и независимая регрессия на проверенной сборке.
6. Следующая согласованная версия, GitHub и безопасная локальная установка.

Полный реестр заполняется из итогового независимого обзора. Не считать пункты закрытыми по одной этой очереди.
