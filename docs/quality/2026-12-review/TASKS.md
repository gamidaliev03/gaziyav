# Очередь исправлений (Полный реестр 39/39 + 1.0.109 UI QA)

Статусы: `queued → assigned → implementing → needs-review → verified → committed → released`.
Последнее обновление: 2026-12-10 22:51 UTC+7 (релиз **1.0.109** собран, принят финальной независимой native QA-проверкой **PASS**, установлен в `/Applications/Gaziyav.app` после бэкапа `1.0.108`, post-install smoke **7/7 PASS**).

## Выпущено в 1.0.108 (регрессия повторно подтверждена PASS в интеграции)

| ID | Приоритет | Задача | Статус |
|---|---|---|---|
| DATA-REVIEW-01 | P1 | Устойчивая ревизия disk mirror после restart (`B01-R1`, `B01-R2`) | released (1.0.108) |
| DATA-REVIEW-02 | P1 | Поздний save не снимает permanent-deletion tombstone | released (1.0.108) |
| DATA-REVIEW-03 | P1 | Ownership сессии через await в recovery/restore (`B01-R3`, `B01-R5`) | released (1.0.108) |
| DATA-REVIEW-04 | P1 | Старый rollback не удаляет повторённый через Redo asset/clip (`B01-R4`) | released (1.0.108) |

## Интегрировано в кандидат 1.0.109 (все 6 отделов прошли независимую QA-проверку PASS; далее — официальная сборка и native-приёмка)

| ID | Приоритет | Отдел | Задача | Статус |
|---|---|---|---|---|
| UX-SVC-R09 | P2 | UI + Dept F | Адаптивный Lipsync + `rem` брейкпоинты 125%/150% (`DEF-109-01`) + `Tab` (`DEF-109-02`) | released (1.0.109) |
| UI-01 | P2 | UI + Dept F | Адаптивный Voice-over + `Tab` (`DEF-109-02`) | released (1.0.109) |
| UI-02 | P2 | UI + Dept F | Адаптивный Source Monitor + `Tab` (`DEF-109-02`) | released (1.0.109) |
| UI-03 | P2 | UI + Dept E | Корректные RU термины Source In/Out | released (1.0.109) |
| UI-04 | P2 | UI | Компактный Color Inspector и `>=28px` Reset/Remove | released (1.0.109) |
| RF-01 | P1 | Dept A | Явный `null`/`Option<String>` для aux-слотов (JS + Rust/WASM + Metal GPU) | released (1.0.109) |
| RF-02 | P1 | Dept A | Валидация обязательных custom LUT до свёртки пассов + UI-диагностика | released (1.0.109) |
| RF-03 | P1 | Dept A | Кадровый `LutLease`, реэмиссия, `128³→33³`, очистка при закрытии проекта | released (1.0.109) |
| RF-04 | P1 | Dept A | Сохранение активных неизвестных переходов для strict-отклонения и preview | released (1.0.109) |
| RF-05 | P2 | Dept A | Уведомление и ограниченный `Retry` (≤3) при сбое шейдера без кэша битого кадра | released (1.0.109) |
| RF-06 | P2 | Dept A | Изоляция `GPUDevice` на каждый `WasmCompositor` | released (1.0.109) |
| RF-07 | P2 | Dept A | Атомарная очистка выделения ключевых кадров в Undo/Redo Color Reset | released (1.0.109) |
| RF-08 | P2 | Dept A | Поэлементная и сессионная ревизия для перекрывающихся async LUT импортов | released (1.0.109) |
| RF-09 | P2 | Dept A | Сохранение эффектов (Grain и др.) и точные счётчики в смешанных пресетах | released (1.0.109) |
| RF-10 | P2 | Dept A | Автономный бутстрап и чистая изоляция реестра в `fx-07-08` | released (1.0.109) |
| SVC-R01 | P1 | Dept B | Неизменяемая привязка аккаунта WaveSpeed без синтетического `default` | released (1.0.109) |
| SVC-R02 | P1 | Dept B | Сохранность повреждённых журналов расходов WaveSpeed (`total: null`) | released (1.0.109) |
| SVC-R03 | P1 | Dept B | Защита повреждённых lease-реестров и staged-видео от удаления | released (1.0.109) |
| SVC-R04 | P1 | Dept B | Реальная проверка PNG/JPEG таблиц/GIF LZW/WebP пикселей в `agent-host.js` | released (1.0.109) |
| SVC-R06 | P1 | Dept B | Артефактная привязка согласия TikTok, мульти-вариантный превью и полный хэш проекта | released (1.0.109) |
| SVC-R07 | P2 | Dept B | Привязка медиа-грантов Modal к origin и ревизии рабочего пространства | released (1.0.109) |
| SVC-R10 | P2 | Dept B | Строгий контроль YouTube `artwork.kind === "frame"` с паузой и повтором | released (1.0.109) |
| FX-SVC-R01 | P2 | Dept C | Версионирование manifest-записей по `(artifactId, attempt)` и защита `409` | released (1.0.109) |
| FX-SVC-R02 | P1 | Dept C | Строгий контроль кадров/задержек GIF, согласованный с мастером (`eof_action=pass`) | released (1.0.109) |
| FX-SVC-R03 | P2 | Dept C | Строгие контракты аудио/видео, точный CFR (`30/1` vs `30000/1001`) и проверка VFR | released (1.0.109) |
| UX-FX-SVC-R04 | P2 | Dept C | Неблокирующее уведомление в Экспорте при неизмеримом свободном месте | released (1.0.109) |
| DATA-REVIEW-05 | P2 | Dept D | Согласование `onMediaPlay`/`play()` и сброс autoplay на Stop/seek в Source | released (1.0.109) |
| DATA-REVIEW-06 | P2 | Dept D | Фиксация конечных координат `pointerUp` в `createSourceRangeDragController` | released (1.0.109) |
| DATA-REVIEW-07 | P2 | Dept D | Безопасный медиа-до-метаданных `Restore as New Project` + кнопки в диалогах | released (1.0.109) |
| DATA-REVIEW-08 | P2 | Dept D | Постоянный `RelinkReviewDialog` (прогресс, Cancel, выбор кандидатов, Retry) | released (1.0.109) |
| DATA-REVIEW-09 | P2 | Dept D | Визуальная штриховка `Paste Over` и явный `Replace Range` на таймлайне | released (1.0.109) |
| DATA-REVIEW-10 | P2 | Dept D | Частичный 503/пустой JSON в `library/downloads.ts` сохраняет статусы и повторяет пакет | released (1.0.109) |
| QA-REVIEW-01 | P2 | Dept E | Привязка очистки черновиков ключей Settings к сессии и ревизии | released (1.0.109) |
| QA-REVIEW-02 | P2 | Dept E | Разделение области ошибки и подтверждения `role="status"` при смене ИИ-провайдера | released (1.0.109) |
| UX-SVC-R08 | P2 | Dept E + Int | Полный русский перевод UI (`0` непереведённых строк по `i18n-missing --strict`) | released (1.0.109) |
