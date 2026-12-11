# Gaziyav 120 — отзывчивость существующих инструментов

Рабочий документ. Установленная принятая версия —119;120 ещё не собрана и не установлена. Владелец просит доводить каждую деталь, не добавлять лишние панели или функции ради новизны.

## Что проверено

| Область | Наблюдение | Исправление и статус |
|---|---|---|
| Source preview | Реальный controller + Zustand: seek на новую позицию6 уведомлений при1 содержательном изменении; повтор той же позиции6 при0.23 checkpoint,108 уведомлений. | Три equality guard в существующем store. После:1/0, общий trace22. Все23 пары совпали по содержательным изменениям, snapshot, media writes, pause/load и pending frames.19 tests/343 assertions PASS. Интегрировано в0355b27; author6b1833, evidence5cc600b. |
| Медиапул | Настоящий MediaView с64 синтетическими файлами. Закрытые меню: один выбор64 find/2080 сравнений +192 handOptions; Select All4096 find/133120 сравнений +192 handOptions над12288 items. | Вычисления переносятся в локальный дочерний компонент существующего ContextMenuContent. Radix сохраняет содержимое во время exit animation; диалоги остаются у внешнего владельца. Source peer/root PASS. Полные paired browser проверки: baseline50/after59 assertions PASS,10 identical semantic checkpoints; closed menu work0. |
| Перемещение на Timeline | Настоящий controller/WASM:24 pointer samples для512 клипов/8 выбранных дают24 snap/drop/view прохода и72 geometry reads между кадрами.8 контрольных сценариев PASS, cadence contract FAIL до правки. | Планирование только активного preview один раз на кадр с последней позицией. Порог drag и финальный release остаются синхронными. Auto-scroll с теми же координатами, Alt, отмена и context lifetime учитываются. Source review PASS; после13/13 новых и13/13 прежних controller tests PASS в отдельных процессах.24 прохода стали1,72 geometry/scene reads стали3. Independent source peer завершается. |
| Auto Lyrics | Поздний ответ изA вставляет/заменяет lyrics вB; подтверждены смена сцены, roundtrip и unmount. | Project/session/scene + current-run fence, cleanup/cancellation.14 author cases PASS; интегрировано4f1215e. Точная integrated/full/native проверка впереди. |

В строке source приводятся уведомления store, а не число перерисовок React. Сокращение лишней работы не означает такой же множитель FPS. Медиапул всё ещё рисует существующую сетку; не заявляется полная виртуализация или отсутствие любой работы при выделении.

## Нагрузка от проверок

После жалобы пользователя новые тяжёлые проверки были остановлены. Три агента подтвердили отсутствие своих живых Bun/Chrome/server процессов. Контрольный Mac sample17:49:36+07:72.38% CPU idle; Spotlight mds_stores120.8% в единицах одного ядра; за2s нет прироста swap, thermal warning не зарегистрирован. Одного sample недостаточно, чтобы объявить Spotlight единственной причиной лагов.

Дальнейшие воспроизведения выполняются по одному, с nice15. Pure source tests использовали меньше1s CPU; фоновые I/O приоритеты дали19s wall. Первый Media fixture с background-I/O не прошёл этап Bun.build за55s; повтор с nice-only и timestamped harness прошёл build324ms/CSS509ms и дошёл до сценария за1.787s. Причина первого setup stall окончательно не установлена. Это не product failure и не результат производительности MediaView.

Общие gates120 подготовлены последовательно. Browser/typecheck/build не запускаются одновременно. После каждого запуска закрываются только принадлежащие ему процессы. Пользовательское приложение не завершается принудительно; установка требует закрытого приложения и резервной копии.

## Контракты, которые сохраняем

- Source: точные seek/frame/In/Out, rollback на Escape, transport/retry/diagnostics, фильтрация старых asset/token.
- Media: обычный/групповой/Shift выбор, порядок отображения для передачи, правый клик по выбранному и невыбранному, клавиатура, long press, действия/диалоги после закрытия меню.
- Timeline: немедленный порог начала, последний release, same-coordinate auto-scroll, modifier changes, один Undo, Escape/dispose/context switch без отложенного изменения.
- Дизайн: существующие инструменты, контраст/focus/reduced motion, сохранность активной панели при resize, расположение основного действия рядом с вводом.

## Открытая очередь после120

1. MediaAssetDraggable всё ещё вычисляет orderedIds.filter(selectedIds.includes) для каждой выбранной карточки. Проверить масштаб и возможность общего/ленивого результата, не менять порядок многоклипового drag.
2. Audio thumbnails запрашивают waveform для невидимых элементов; проверить реальный concurrency/cancellation перед изменением.
3. SourcePlayer detach: media.current может стать null раньше passive dispose. Нужна actual-component проверка, не доказанная утечка. Наивный pause/reset в inline ref(null) запрещён: он может останавливать обычные snapshot rerenders. Проверять StrictMode, URL/retry и быстрый A→B.
4. FX Clear search focus — неподтверждённый кандидат; fixture подготовлена, production не изменён.

Эта очередь не объявляется списком всех багов и не блокирует проверенный полезный пакет120 без доказанной регрессии.

## Exact gate retry: test typing only

The first frozen gate on da694ee passed 569 runtime cases (1 OS-motion skip, 0 failures), 13 Timeline cases and 30 desktop close cases. TypeScript then rejected two new test expectations: an unbranded time sum and an untyped browser snapshot. Both one-line fixes preserve assertion semantics; no production source changed. Original failure evidence is retained in evidence120-types-beforefix. The final full sequence is rerun on the new commit, including the separate OS-reduced-motion case. Timeline author and independent peer documents are included before refreezing.
