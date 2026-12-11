# Dept10 — независимое review compact Results footer, candidate 118

Дата: 2026-12-11. Reviewer не является автором Dept04.

**Вердикт: PASS в проверенной области. Новых blocker не найдено.**

Проверен реальный combined source `f9df654518406348cc19cbee2b0f3bf5cd502388`. Все шесть проверенных production-файлов побайтно совпадают с финальным candidate source `5c6eeb6667eb2d31469737defa5219c543440276` по `git diff --exit-code` (exit 0). Это не заменяет нативную приёмку установленной 1.0.118.

## Объект review

| Объект | Ревизия / путь |
| --- | --- |
| Авторский footer fix | `ca34c3a65bf9a5e9261b5138806857da82429353` |
| Исходный HEAD reviewer tree | `f9df654518406348cc19cbee2b0f3bf5cd502388` |
| Финальный candidate для source comparison | `5c6eeb6667eb2d31469737defa5219c543440276` |
| Reviewer branch | `dev/chatgpt-118-peer-footer` |
| Reviewer worktree | `/Users/comp/Development/gaziyav-review-117/review-footer` |
| Независимые probes и evidence | `docs/quality/2026-12-review/evidence/peer-footer/` |

Прочитаны исходный diff Dept04, полный ToolLayout и соответствующий CSS, четыре caller: Voice, MediaClipToolDialog, LipsyncView, VideoTranslator. Проверены текущие условия busy/running/error, перевод Translator stage/error в footer и пути Cancel/Retry. Текущая combined-версия уже включает root translator lifecycle/cancellation corrections.

Reviewer не менял production, профили, проекты, установленное приложение или версию. Проверки прошли в отдельном headless Chromium с временным профилем, локальными Media fixtures и mock API. Paid provider не вызывался.

## Почему изменение соответствует задаче

ToolLayout продолжает рендерить один footer. Новый default-false `keepFooterVisible` сохраняет его в compact Results только для active/error состояния caller. Data attribute меняет Results grid-row с `2 / 4` на `2`, освобождая третью строку footer. ActivePane не сбрасывается; те же form/results/footer nodes остаются смонтированными.

Caller conditions согласованы с их существующими состояниями:

| Caller | Когда footer остаётся видимым |
| --- | --- |
| Voice | активный voice run |
| MediaClipToolDialog | непустой busy stage |
| LipsyncView | busy или ошибка footerRun |
| VideoTranslator | busy или error |

Translator больше не содержит вторую stage/error строку внутри скрываемой формы. В проверенных состояниях статус объявляется один раз. Spinners внутри существующего status являются presentation, что не добавляет лишний role=status.

## Независимая живая проверка

Использованы production компоненты, EditorCore, WASM, state stores и скомпилированные production CSS. Reused только инфраструктура Dept02/04: локальный host, синтетические assets и методы установки контролируемых job states. **Все probes/assertions для этого review написаны отдельно** в `peer-footer.probes.mjs`.

Важное отличие сценария: для Voice, Lipsync и Translator сначала выбирается Results, затем появляется новый active/error state при уже существующем take. Это проверяет изменение footer без смены выбранной панели. MediaClip проходит первый законченный take и второй запуск через реальные кнопки.

**Результат: 318 checks, 0 failures; 32 live states, 7 idle states, 4 empty states; exit 0; 9.021 s.** Console errors = 0; page errors = 0; tracked tree clean до/после.

Каждый live сценарий проверен при 720×600 → 720×320 → 1440×900 → 720×320:

- Voice active с длинным stage и сохранённым текстом.
- Lipsync active, затем длинный error и Retry.
- MediaClip second take active.
- Translator translation с длинным stage.
- Translator error до появления translated script.
- Translator pending dubbing с уже подготовленным script.
- Translator timeline dubbing.

Проверены реальный keyboard tab order, Enter для активации Cancel/Retry, число actions, hit testing кнопки, отсутствие горизонтального overflow и перекрытия footer/result, сохранение DOM identity и Results selection. Для Lipsync Cancel и Retry fixture callbacks вызваны ровно по одному разу. MediaClip/Translator Cancel передаёт AbortSignal соответствующего контролируемого запуска.

В Translator error без script новая кнопка Retry не вводилась этим исправлением. Проверен существующий путь: Create tab → доступная активная Translate, затем возврат Results; error остаётся в единственном footer. Это явно отличено от Lipsync, где Retry доступен непосредственно в footer.

## Измерения при 720×320

| Сценарий | Высота Results | Footer bottom / root bottom | Контроль |
| --- | ---: | ---: | --- |
| Voice active | 218 px | 320 / 320 px | один Cancel, доступен |
| Lipsync active | 168.86 px | 320 / 320 px | один Cancel, доступен |
| Lipsync error | 156 px | 320 / 320 px | один Retry, доступен |
| MediaClip second take | 97.75 px | 303 / 303 px | один Cancel, доступен |
| Translator translation | 212 px | 320 / 320 px | один Cancel, доступен |
| Translator error без script | 190 px | 320 / 320 px | один error; Translate через Create |
| Translator pending dubbing | 158.88 px | 320 / 320 px | один Cancel, доступен |
| Translator timeline dubbing | 97.73 px | 320 / 320 px | один Cancel, доступен |

MediaClip root ниже viewport из-за внешнего Dialog header/margins — измерение делается относительно его реальной области, а не всей страницы.

После семи cancel/clear переходов footer снова скрыт, `data-tool-keep-footer` снят, Results bottom совпадает с root bottom в пределах 1 px; pane остаётся Results, nodes не пересозданы. У всех четырёх инструментов до первого take Results collapsed, невидимы и не занимают пустую колонку Takes.

Визуально просмотрены независимые screenshots `peer-footer-translator-pending-720x320.png` и `peer-footer-lipsync-error-720x320.png`. Pending Cancel находится внутри окна; длинная ошибка прокручивается внутри своей области и оставляет Retry доступным. Остальные screenshots сохранены рядом.

## Точная воспроизводимая команда

На reviewer source `f9df654518406348cc19cbee2b0f3bf5cd502388`, с untracked reviewer probes:

```sh
GAZIYAV_REPO_ROOT=/Users/comp/Development/gaziyav-review-117/review-footer \
GAZIYAV_EXPECT_COMMIT=f9df654518406348cc19cbee2b0f3bf5cd502388 \
GAZIYAV_QA_EVIDENCE=/Users/comp/Development/gaziyav-review-117/review-footer/docs/quality/2026-12-review/evidence/peer-footer/run \
/Users/comp/Development/gaziyav-agy-lab/bin/bun \
/Users/comp/Development/gaziyav-review-117/review-footer/docs/quality/2026-12-review/evidence/peer-footer/peer-footer-browser.mjs
```

После cherry-pick документации использовать текущий exact HEAD в `GAZIYAV_EXPECT_COMMIT`; production comparison выше фиксирует отсутствие отличий проверенной области.

Evidence:

- `evidence/peer-footer/peer-footer.log` — stdout, exact command, source, exit, duration.
- `evidence/peer-footer/run/results.json` — все измерения, 318 checks, 0 failures, empty/idle/live states и clean-tree marker.
- `evidence/peer-footer/run/screenshots/` — четыре независимых screenshots.
- `evidence/peer-footer/peer-footer-browser.mjs` и `peer-footer.probes.mjs` — воспроизводимая fixture adapter и отдельные reviewer assertions.

Перед коммитом `git diff --cached --check` завершился exit 0. Изменения reviewer содержат только документацию, probes и evidence.

## Ограничения

Это проверка реального browser UI с контролируемыми job states, а не end-to-end provider generation. Retry callback и Cancel propagation проверены; выполнение реальной платной задачи после Retry не проверялось. Native WebView, window manager и VoiceOver остаются у root native acceptance.

Полный TypeScript gate, author suite, unrelated timeline/export/AI provider tests не запускались reviewer повторно: root выполняет финальные gates отдельно. Optional дополнительные прогоны остановлены после закрытия конкретного риска compact Results.

Рекомендация для root native acceptance: на установленной 118 открыть existing take, запустить следующую задачу, выбрать Results при 720×320/600; подтвердить один status и Cancel/Retry, затем cancel и возврат полной высоты Results. Отдельно посмотреть Translator pending dubbing и длинную Lipsync error.
