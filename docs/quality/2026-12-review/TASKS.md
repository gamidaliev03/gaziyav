# Очередь исправлений

Статусы: queued → assigned → implementing → needs-review → verified → committed → released. Отдельно blocked с причиной и точкой продолжения.

## Пакет 01 — надёжность проекта и Undo/Redo

Владелец реализации: Gemini. Пока queued, передачу подтвердить по чату.
Источник: `/Users/comp/Development/gaziyav-review-107/data/findings-data-edit-v1.md`.

| ID | Приоритет | Задача | Статус |
|---|---|---|---|
| DATA-REVIEW-01 | P1 | После restart disk mirror не должен молча оставаться старым при успешном ack | queued |
| DATA-REVIEW-02 | P1 | Поздний save не должен снимать permanent-deletion tombstone | queued |
| DATA-REVIEW-03 | P1 | Recovery/Restore не может заменить новую live session после await | queued |
| DATA-REVIEW-04 | P1 | Старый rollback вставки не удаляет успешно повторённый Redo | queued |

## Следующие пакеты

1. RF-01..04: strict rendering, custom LUT, ресурсы кадра и неизвестные переходы.
2. SVC-R01..04/06 и FX-SVC-R02: журнал расходов, staging leases, visual evidence, подтверждение публикации, GIF frame contract.
3. Дизайн и адаптация: Lipsync, Voice-over, Source Monitor, Color inspector; общий responsive contract.
4. Оставшиеся P2 DATA/EDIT/render/services и интеграция UI-команд.
5. Живой монтаж, экспорт и независимая регрессия на проверенной сборке.
6. Следующая согласованная версия, GitHub и безопасная локальная установка.

Полный реестр заполняется из итогового независимого обзора. Не считать пункты закрытыми по одной этой очереди.
