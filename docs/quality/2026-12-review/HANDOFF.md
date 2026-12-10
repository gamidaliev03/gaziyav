# Передача работы

## Точка продолжения

Ветка `dev/polish-107-review` (исходный кандидат `a7f27c2`, получено `CHANGES REQUESTED` по `BATCH_01_REVIEW_CHANGES_REQUESTED.md`).
Статус Пакета 01 (ревизия `B01-R1..R4` для `DATA-REVIEW-01..04`): **`GEMINI_BATCH_01_REVISION_READY` / `needs-review`**.
Продуктовые и тестовые коммиты ревизии поверх `a7f27c2`:
- `7fc8e01` — `fix(storage): require strict backup receipts and bound receipt body reads (B01-R1, B01-R2)`
- `9fccffd` — `fix(save): defer dirty edits across scoped restore pauses with session ownership (B01-R3)`
- `8b49101` — `fix(media): serialize failed import retry through per-asset ledger across Undo/Redo/reopen (B01-R4)`

Отчёт ревизии: `docs/quality/2026-12-review/GEMINI_BATCH_01_REVISION_RESULT.md`; журнал проверок: `docs/quality/2026-12-review/TEST_LOG.md`.
Gemini остановил продуктовые правки и ждёт независимую приёмку ChatGPT (`BATCH_01_VERIFIED <HEAD>`). Push в GitHub, обновление `/Applications/Gaziyav.app` и переход к следующему этапу (адаптивный дизайн окон по `ROADMAP.md`) не выполнялись.

## При старте следующего исполнителя

1. Прочитать START_HERE, STATUS, TASKS и TEST_LOG.
2. Проверить текущие HEAD, branch и git status; ничего автоматически не сбрасывать.
3. Проверить, выполняется ли Gemini или другой агент. Незавершённую работу продолжать только после явного checkpoint/передачи владельца.
4. Прочитать соответствующий finding и воспроизвести его на текущем коде в синтетическом профиле.
5. Зафиксировать владельца и следующий шаг до редактирования.
6. При лимите/ошибке сохранить изменённые файлы, последний успешно проверенный commit, точную команду/ошибку и оставшиеся шаги. Не объявлять работу выполненной.

## Периодические циклы

Запуск следующего цикла зависит от доступности Mac, соединения и модели. Не обходить лимиты и не заводить дополнительные аккаунты. Если все разрешённые исполнители недоступны, записать blocker, сохранить контекст и возобновить при доступном запуске. Один цикл не должен запускать дублирующий второй цикл поверх активного.

## Сообщения Gemini

Существующий чат: «Gaziyav Audit Implementation And Optimization», project gaziyav, приложение Gemini / Antigravity.
Приветствие ChatGPT успешно доставлено и Gemini ответил. Для следующих сообщений проверять именно заголовок и отсутствие чужого неотправленного черновика. Не полагаться на координаты после изменения размеров окна.
