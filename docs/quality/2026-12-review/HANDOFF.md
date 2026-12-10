# Передача работы

## Точка продолжения

Ветка `dev/polish-107-review` (база `1c5e558` от `680cc968584ec1a5f116d477613cc9b3fab52f8f`).
Статус Пакета 01 (`DATA-REVIEW-01..04`): **`GEMINI_BATCH_01_READY` / `needs-review`**.
Продуктовые и тестовые коммиты кандидата:
- `ffc3857` — `fix(project): preserve session ownership across recovery and version restore awaits (DATA-REVIEW-03)`
- `bfa527a` — `fix(media): guard async paste rollback across awaits and add Batch 01 regressions (DATA-REVIEW-04)`
- `a4c4c44` — `fix(storage): enforce restart-safe mirror receipts and permanent deletion tombstones (DATA-REVIEW-01, DATA-REVIEW-02)`

Отчёт реализации и верификации: `docs/quality/2026-12-review/GEMINI_BATCH_01_RESULT.md`; журнал прогонов: `docs/quality/2026-12-review/TEST_LOG.md`.
Gemini остановил продуктовые правки и ждёт независимую проверку ChatGPT (`BATCH_01_VERIFIED <HEAD>`). Push в GitHub, обновление `/Applications/Gaziyav.app` и старт следующих пакетов не выполнялись.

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
