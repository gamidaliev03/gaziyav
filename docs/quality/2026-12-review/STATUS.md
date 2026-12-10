# Gaziyav — текущее состояние

Обновлено: 2026-12-10, Asia/Saigon (UTC+7). Точный heartbeat и владельцы — RUN_STATE.json.

## Установленная версия и порядок выпусков

- Сейчас в /Applications/Gaziyav.app установлена **1.0.108**, source f20565e; живой API и повторный installed smoke подтверждены.
- **1.0.108** — ближайший выпуск: сохранение, восстановление и повторный импорт, включая подтверждённые остаточные ошибки R1–R5.
- **1.0.109** — следующий отдельный выпуск: адаптивные Lipsync/Voice, Source и Color.
- Каждый принятый этап получает следующий номер, полную сборку, проверку, резервную копию предыдущего приложения и установку в «Приложения». GitHub обновляется после проверок. Подробности: RELEASE_POLICY.md.
- **1.0.108 установлена; ветка, tag и запись выпуска на GitHub проверены.** Следующие номера остаются целями до фактической приёмки. См.RELEASES.md.

## Текущий кандидат DATA

Gemini передал GEMINI_BATCH_01_FINAL_READY и остановил продуктовые записи.
HEAD: 3c6dc96c8b7dd496acbc5909e3f298f1499456bb.
Продуктовая правка R5:335bda62a467f1a14fba3e3bf0365e5d4a30e0c0.
Замороженная копия:/Users/comp/Development/gaziyav-review-107/candidates/batch01-3c6dc96c.

Root независимо повторил 4 исходных reviewer-файла, изменив только корень импортов:
**11 PASS / 0 FAIL / 61 assertions**. Логи:/Users/comp/Development/gaziyav-review-107/batch01-final-review/root.
Сценарии подтверждают строгую квитанцию записи, таймаут чтения ответа, сохранение dirty-правок при отмене восстановления, отсутствие воскресшего media после Undo и согласованность local/disk/reopen после rollback.
R5 использует детерминированную FIFO-модель IndexedDB; storage, server routes и файловое зеркало настоящие. Это не выдано за native жест в приложении.
Standalone recovery fixture не предоставляет browser emergency journal; по нему не делается отдельного вывода о journal.

На3c6dc96c независимо подтверждены189 PASS/0 FAIL (43 файла,5645 assertions), fresh TypeScript0 и отсутствие изменений исходников во время тестов. Исходный R5 принят.

До108 закрываем два дополнительных подтверждённых случая. Root commit0e3093c исправляет прежнюю проблему часов, отстающих от времени проекта: floor учитывает загруженную и успешно записанную ревизию; no-op save не меняет время карточки. Три новые regression проверки сначала упали и после узкого исправления прошли; вместе с исходными R5:8 PASS/105 assertions. Независимый peer идёт.

DATA04 late Retry: независимо подтверждены1 control PASS/3 FAIL. Реальные Rename и flush показали перезапись сохранённого имени устаревшими metadata и раннее завершение flush. Same-ID замена содержимого подтверждена на API, доступность именно такого переиспользования ID в UI не заявляется. Render исправляет только isolated work-media-retry-final. Все проверки используют синтетические adapters, ограничения описаны в evidence.
Полная упаковка и проверка собранного приложения обязательны до установки.
Старые отрицательные результаты a7f27c22 и aa17d821 сохранены как история, а не текущий verdict.

## Параллельные изменения интерфейса

| Область | Изолированная ветка | Commit | Проверки до native-приёмки |
|---|---|---|---|
| Lipsync/Voice | dev/polish-ui-adaptive-review | cc18ce0e55333765e3bdf31c0c3e4ff95808326f | 480 mounted состояний,1007 проверок,tsc0 |
| Source | dev/polish-ui-source-review | 1e5c646f9489bde1897e82472d8ea60ae81dc37e | 21 tests/246assertions,tsc0,static peer |
| Color | dev/polish-ui-color-review | 9fd95d354cfbca6cc3462c8464808cce003bf51c | 10 tests/170assertions,tsc0,static peer |

Изменения ещё не объединены с основной веткой и не установлены. Root проверит actual rectangles, focus, menus, playback continuity и доступность контролов на разных размерах в полном приложении.
Изолированная работа SVC-R02/R03 (receipts/leases) продолжается в work-service-durability. Gemini получил RF-01/RF-02 LUT/strict render в отдельной work-render-strict; сообщение доставлено в прежний чат и подтверждено наблюдаемым чтением repro.

## Владение и ограничения

Основной checkout:/Users/comp/Development/gaziyav-agy-107, ветка dev/polish-107-review.
После FINAL_READY main index координирует root. Не запускать второго писателя без HANDOFF и проверки RUN_STATE.
Разрешены проверенные исправления, локальные установки и GitHub updates. Web deployment, платные тестовые AI-вызовы и реальные публикации в соцсетях не выполняются.
Все тесты используют синтетические профили; реальные проекты, ключи и настройки сохраняются.
Astra/Codex пока не подтверждён доступным, DeepSeek исключён.

## Исторический аудит

39 подтверждённых findings (14 P1/25 P2),102 строки покрытия исходного аудита. Отчёт относится к680cc968 и не переименовывается под новый выпуск.
Mac:/Users/comp/Development/gaziyav-review-107/final/GAZIYAV_107_INDEPENDENT_REVIEW.md
JSON:/Users/comp/Development/gaziyav-review-107/final/combined-findings.json
Оба файла сверены по SHA256, документы и иллюстрированный HTML также сохранены в файлах пользователя.

## Продолжение без присутствия пользователя

Горизонт задачи:10 января2027. Настроенная почасовая задача сейчас PAUSED,requires_user_action=true; причина не раскрыта, результат первого запуска пуст. См.SCHEDULE.md.
Текущий интерактивный цикл работает. Непрерывный месяц работы и мгновенные уведомления о лимитах не обещаны; блокировку фонового запуска не обходим.

## Кандидат1.0.108 подготовлен

Clock follow-up0e3093c независимо принят:9/9 targeted tests,125assertions,0 drift. DATA04 final01627d5 независимо принят и cherry-picked;46 media tests PASS, services4 original probes+22 media tests PASS. desktop/package.json теперь1.0.108. Установленная версия всё ещё1.0.107 до package/native gate.

## Продолжение после1.0.108

1.0.108 завершена:199 tests,37 native checks,8 installed smoke; GitHub release создан. Root объединяет UI в1.0.109. SVC-R02/R03 commitadc190ab независимо принят в scope и ожидает своего следующего этапа. RF01/RF02 commit1c21978f прошёл independent JS и native Metal; packaged gate ещё впереди, перед Next нужно обновить file-dependency opencut-wasm.
