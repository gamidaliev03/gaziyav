# Dept09 — независимая проверка Translator 1.0.118

Дата: 2026-12-11. Reviewer worktree: `/Users/comp/Development/gaziyav-review-117/review-translator`, ветка `dev/chatgpt-118-peer-translator`.

## Вердикт и точные ревизии

Исходный авторский коммит `a51496be78df4c895b7a4b175dc2339cc37635e5` на базе `1682ce97e215b7ab877ef5919168272353f97c1d`: **BLOCK**, обнаружены ещё две воспроизводимые ошибки отмены.

После двух отдельно разрешённых координатором исправлений: **PASS для проверенных клиентских границ**. Нативная приёмка объединённого приложения и итоговый release gate остаются у координатора.

| Изменение | Source commit reviewer | Коммит после интеграции у координатора |
| --- | --- | --- |
| Per-run отмена голосовой генерации | `ff9af0d2d47c233d443ba7477088b522970aca56` | `3d4ba01` |
| Отмена при смене проекта без смонтированного Translator | `6a3ea3027eb78ab7356a3f13d5278480276cab8c` | `5e2565f` |

В обоих source-коммитах отсутствуют правки JSX/layout. В первом изменены `generate/run.ts`, `studio/client/media-tools.ts`, передача signal в voice-only ветке `video-translator.tsx` и два файла тестов. Во втором изменены `translator-session.ts`, начало/finally двух операций в caller и добавлен отдельный lifecycle-тест.

Evidence: `/Users/comp/Development/gaziyav-review-117/peer-translator-evidence/`. `SOURCE_RECEIPT.json` содержит полные SHA и SHA-256 семи изменённых source/test-файлов. В момент фиксации receipt tracked worktree чистый; только согласованные symlink на замороженные зависимости остаются untracked.

## P1-PEER-01: Cancel до принятия voice-job всё ещё отправлял платный запрос

**Исходное поведение.** Новый MediaClip caller из `9eaaa1ec92bfb6c9f3cf6dee4a058e8dfa8c44c0` передаёт `signal` в `translateMediaClip`. В voice-only ветке helper проверял signal до и после `generate()`, но не передавал его внутрь. Общий генератор создавал собственный AbortController. Cancel диалога поэтому не останавливал незавершённый quote/approval. После позднего ответа всё ещё отправлялся `POST /api/studio/jobs/generate-voice`.

**Независимое доказательство.** `media-tools-peer-boundaries.test.ts` выполняет настоящий `generate()`, локально подменяя только API и побочные операции. Caller signal отменяется при разрешении `quoteGenerateVoice`, то есть до согласования и принятия job. Без исправления проверка «POST должно быть 0» получает **1**. Сам helper затем выдаёт AbortError, но это происходит после отправки запроса. Это не оговорённый случай уже принятой voice-job, которая может закончить работу в исходном проекте.

**Исправление.**

- `generate()` принимает необязательный signal конкретного вызова; уже отменённый вызов не начинает quote.
- Signal связан только с локальным controller и сохранённым ID принятой задачи этого вызова.
- Проверки выполняются после quote/approval, до submission и после завершения/импорта; отменённый вызов не сообщает успешный результат.
- Если Cancel пришёл до ответа с принятым job ID, ответ сохраняется, отмена направляется ровно этой задаче один раз, принятая задача отслеживается до terminal state.
- Listener удаляется в finally. Отмена controller завершённого вызова не затрагивает следующий run.
- Helper и прямая voice-only ветка Translator передают этот signal. Глобальный `cancelGenerate` для нового пути не использован.
- Ветка без caller signal сохраняет существующую возможность закончить принятую voice-job в A после переключения UI в B; callback для B не вызывается.

**Baseline → fixed.** Один и тот же независимый helper-файл: baseline **10 PASS / 1 FAIL / 29 assertions**; после исправления ошибочный POST отсутствует. Отдельные тесты `run-signal.test.ts` проверяют quote, approval, late accepted ID, повторную отмену, cleanup, старый controller против новой задачи и импорт в исходный проект. Существующий тест Stop → late accepted ID → DELETE → terminal GET также проходит.

Файлы: `independent-boundaries.log`, `independent-boundaries-baseline.json`, `fixed-signal-boundaries.log`, `fixed-signal-boundaries.json`.

## P1-PEER-02: реальная смена проекта не отменяла run, когда Translator был закрыт

**Исходное поведение.** `activateTranslatorProject` вызывался из effect смонтированного VideoTranslator. Сохранение задачи при panel/window remount работало, однако при полном unmount observer смены проекта исчезал. Проверка текущего projectId после await не замечала переход A → B → A, если оба переключения происходили до следующего ответа.

**Независимое доказательство.** Использован headless Chromium с настоящими production React-компонентами, EditorCore, CSS и обработкой тестовых медиа; ответы AI endpoint заменены локальными fixtures. В A начат lipsync, затем выполнен настоящий unmount, `setActiveProject(B)`, `setActiveProject(A)), после чего отпущен задержанный job. Во время B controller A оставался живым с `aborted=false`; DELETE отсутствовал. После возврата в A завершился старый run и число Translator takes увеличилось с 1 до 2.

| Наблюдение | До lifecycle-исправления | После |
| --- | --- | --- |
| Controller A во время B | Жив, signal не отменён | Удалён после отмены |
| DELETE исходной lipsync-job | 0 | 1 |
| Число takes после A → B → A | 1 → 2 | 1 → 1 |
| Активный remount в том же проекте | Busy и один progress сохранены | Busy и один progress сохранены |

**Исправление.** `watchTranslatorProject(projectId, controller)` подписывается на ProjectManager только на время конкретной операции. Подписка не зависит от view. Смена проекта синхронно отменяет controller и очищает старую активность. Abort немедленно удаляет listener; обычный finally также выполняет идемпотентный cleanup. Постоянного глобального observer нет. Файлы и завершённые takes A не удаляются.

Новый `translator-project-lifecycle.test.ts` использует реальные уведомления ProjectManager и проверяет семь сценариев: A → B → A без view, уведомление того же проекта, явный Abort, старый finish против retry, закрытие проекта с двумя runtime-слотами, уже отменённый controller и несовпадающий проект в момент старта. Отдельно проверено, что observer отсутствует после отмены/finish и что File и take A сохранены.

Файлы baseline: `baseline-unmounted-project.mjs`, `baseline-unmounted-project.log`, `baseline-unmounted-project.json`, `baseline-unmounted-project-receipt.json`. Baseline: exit 1, 8.36 s, source `ff9af0d`.

Файлы fixed: `unmounted-project.mjs`, `fixed-unmounted-project.log`, `fixed-unmounted-project.json`, `fixed-unmounted-project-receipt.json`. Fixed: exit 0, 8.27 s. Финальные source bytes после проверки вошли в `6a3ea30`; receipt фиксирует их SHA-256. Скрипт поддерживает `REVIEW_REPO` и `REVIEW_COMMIT` для отдельного checkout и проверяет выбранный HEAD.

## Остальные проверенные контракты

| Область | Результат |
| --- | --- |
| Quote → submission | Одна scoped approval; отдельные voice/lipsync ceilings; выбранные model и fit доходят до request; expectedAccount и возвращённый expectedConnection переданы |
| Авторитетная длина источника | В quote и start используется duration server upload; отдельная проверка 12 s metadata против 6.25 s upload проходит |
| Цена и fit | Loop, pad и speed не подменяются другим fit ради цены; не утверждается, что любой fit оплачивает всю длину исходного файла |
| Неверифицированная цена | NaN, Infinity, отрицательная voice price и quoteUnavailable отвергаются до approval/submission |
| Cached voice | Voice ceiling равен 0; combined approval содержит только незакешированную lipsync часть |
| Отмена на границах | Quote/approval, upload источника, voice, upload голоса, late accepted job, poll, fetch и уже начатый import проверены |
| Проект A → B | Поздний результат не направляется в B; уже начатый import сохраняет destination A и не возвращает поздний успех вызывающему коду |
| Timeline draft | Media helper не меняет модель закреплённого timeline draft; проверка author regression повторена |
| Готовые takes | Ссылки сгруппированы по projectId, File не сериализуется в results; видимость разрешается по актуальной Media |
| File registry | Последовательные замены/удаление освобождают старый UID; два владельца сохраняют общий File до удаления последнего; remount и новая отмена проекта File A не удаляют |
| MediaClip caller 9eaaa | Shape modelId/signal совместим с helper; обнаруженная voice-only отмена устранена общей per-run связью |

Проверка server `pipeline.ts` подтверждает исходную оговорку автора: estimatePreflight и реальная подготовка зависят от fit. `video.length` означает исходный сегмент; механически считать любую операцию по полной длине нельзя. Исправления reviewer не меняют pricing planner, fit или выбранные модели.

`editor-bridge.importToMedia` передаёт исходный projectId и при необходимости сохраняет непосредственно в storage исходного проекта. `MediaManager.addMediaAsset` проверяет активный projectId перед изменением видимого набора assets. Это поддерживает контракт уже начатого импорта; отмена не является обещанием отката уже записанного ассета A.

## Проверки и воспроизведение

Последний собственный focused run: **47 PASS / 0 FAIL / 370 assertions, 6 файлов, 1.61 s**, process exit 0. Это замена предыдущему run 40/40, а не дополнительное число, которое нужно суммировать.

В `apps/web` reviewer worktree:

```sh
/Users/comp/Development/gaziyav-agy-lab/bin/bun test \
  src/generate/components/__tests__/translator-project-lifecycle.test.ts \
  src/generate/components/__tests__/translator-session.test.ts \
  src/studio/client/__tests__/media-tools-peer-boundaries.test.ts \
  src/generate/__tests__/run-signal.test.ts \
  src/studio/client/__tests__/media-tools-ownership.test.ts \
  src/generate/__tests__/voice-spend.test.ts
```

Лог/команда/exit: `fixed-lifecycle-boundaries.log` и `fixed-lifecycle-boundaries.json`. Bun warnings о недоступном localStorage в store unit-тестах не трактуются как проверка браузерного persist; production lifecycle отдельно проверен в Chromium.

`git diff --check` и staged diff-check прошли перед обоими коммитами. Полный tsc повторно не запускался по указанию координатора; общий type/build gate выполняет интегратор. После перехода reviewer к исправлениям координатор независимо прочитал патчи и повторил свои focused suites: первый source fix включён как `3d4ba01`, второй — как `5e2565f`; координатор сообщил PASS. Эти независимые числа не прибавляются к reviewer 47.

## Read-only проверка безопасного завершения приложения

Дополнительно просмотрены `desktop/main.js`, `components/editor/native-bridge.tsx`, `SaveManager`, `ProjectManager` и `services/storage/disk-copies.ts`. Никаких UI-действий, закрытия пользовательского процесса или изменений данных reviewer не выполнял.

- `before-quit` только устанавливает флаг quitting.
- Window close запускает `window.__studioBeforeClose()` и cloud cancel-on-close. Main process ждёт максимум 2500 ms и затем закрывает окно даже при false, rejection или timeout.
- Native bridge сначала делает синхронную попытку recovery journal, затем ждёт project save и disk copies; thumbnail получает только остаток бюджета.
- `SaveManager.flush()` включает pending Canvas state, ждёт уже идущий save и возвращает boolean нового сохранения. При ошибке dirty остаётся для retry.
- `ProjectManager.saveCurrentProject()` сериализует записи по projectId; при ошибке пишет recovery journal и не обещает восстановление, если запись журнала не подтверждена.
- `prepareExit()` дополнительно ждёт pending media writes до и после save. При этом media errors ловятся, а boolean disk-copy flush не используется как собственный gate.
- `will-quit` завершает сервер и host-процессы; normal quit не является доказательством полного disk flush.

Для замены установленного bundle безопасный практический gate: законченные импорты/экспорты/активные задачи, подтверждённый успешный save и disk-copy flush, отсутствие новых dirty/pending writes, затем штатный quit и наблюдаемый выход приложения. Профиль, workspace и каталоги данных должны сохраняться. Одного факта исчезновения окна недостаточно из-за 2.5 s таймера. Не предлагался force-kill.

## Пределы этого PASS

Платные AI-запросы, настоящий backend/account switch, работа внешнего провайдера после отмены, нативный Electron UI, сборка, установка, версия и push не выполнялись. Проверки AI использовали локальные ответы. Отмена уже принятой внешней задачи является запросом; немедленная остановка провайдера не гарантируется. Начатый import может корректно закончить сохранение в A.

Неимпортированный Computer File остаётся session-only, как указано автором: после полного перезапуска source UID не восстанавливает File из localStorage. Замена исходника, panel/window remount и смена проекта в текущем renderer проверены; сохранение такого File через рестарт не заявляется.

Замечание координатора о footer на compact Results исправляется другим департаментом. Его JSX/layout и объединённая нативная приёмка не входят в этот verdict.
