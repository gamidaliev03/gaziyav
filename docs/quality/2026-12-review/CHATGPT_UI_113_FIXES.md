# Gaziyav — семь UI-исправлений: QA113qa1 и установленная1.0.114

Дата записи: 11 декабря 2026, Asia/Saigon. Ветка: `dev/chatgpt-ui-followup-112`.
Рабочая копия: `/Users/comp/Development/gaziyav-ui-followup-112`.

## Результат и статус выпуска

**Семь подтверждённых P2 исправлены и прошли целевые тесты, независимое ревью и нативную приёмку на изолированном candidate `1.0.113-qa.1`.** Короткий экспорт и возврат в список проектов с повторным открытием синтетического проекта также прошли описанные ниже проверки.

Исходный commit `91addcb6f10c9addd79514a8ea37e3763c1efba1` отправлен без force в GitHub `refs/heads/dev/chatgpt-ui-followup-112` в 09:53:36 Asia/Saigon; `ls-remote` подтвердил тот же SHA. Receipt: `/Users/comp/Development/gaziyav-visual-review-111/release-114/SOURCE_PUSH_RECEIPT.json`. GitHub Release и web deployment не создавались. Документационный checkpoint не меняет установленный source; его итоговый commit указан в журнале.

Ошибки первоначально воспроизведены в установленной 1.0.111. Их применимость перепроверена на интеграционной базе Gemini `2b2429326a55ad4fd5182253627de12017a63c66`. Перед сборкой выполнен fast-forward на release 112 `6484b164d8eaf04d2f38e2dafacc4b732b502da6`: между этими базами менялись только номер версии в `desktop/package.json` и `docs/releases/1.0.112.md`; продуктовые runtime-изменения отсутствовали. Семь карточек ниже — отдельный новый проход; предыдущие десять находок аудита не пересчитываются и не объявляются автоматически закрытыми этим этапом.

«Новые находки» не означает семь новых регрессий 111. Crop, Source, общий Enter, Settings labels и keyboard color wheel существовали раньше. Paste Over handler появился в 110. Конкретное сжатие Speed связано с узким flex-layout 111; старые native 109/110 для сравнения геометрии не запускались.

## Идентичность проверенной сборки

| Поле | Значение |
|---|---|
| Candidate | `1.0.113-qa.1` |
| База | `6484b164d8eaf04d2f38e2dafacc4b732b502da6` |
| SHA-256 применённого к базе product/test diff | `c012b10b2ab5adbc771b2a10b90f4bc6ab60eb4f0cffc9ff25275e8e5e39fda0` |
| Web Build ID | `fTo8LMml1SuuREW-9FD7P` |
| Info.plist | `CFBundleShortVersionString=1.0.113`, `CFBundleVersion=11301` |
| Typecheck / production web build | Exit 0 / exit 0 |
| Подпись изолированного app | Независимый `codesign --verify --deep --strict`: exit 0; это не notarization |
| Нативная оболочка | Изолированный clone 111; desktop runtime совпадает с release 112, web заменён проверенной production-сборкой |

Корень внешних доказательств на Mac далее обозначен **E**:
`/Users/comp/Development/gaziyav-visual-review-111`.

`E/candidate-112/` — **историческое имя каталога**, фактическая версия внутри — 1.0.113-qa.1. Manifest: `E/candidate-112/BUILD_MANIFEST.json`; неизменность diff при fast-forward: `E/candidate-112/base-fastforward.json`. После изменения общего Dialog, Button, Timeline, Inspector или i18n результаты нужно перепроверять для нового состава сборки.

## Семь исправлений

| ID / P2 | Наблюдавшийся дефект | Изменение и точные product paths |
|---|---|---|
| **VE111-EDIT-01** | Enter на Crop «Отмена» подтверждал кадрирование и менял клип. | Удалён общий bubbling Enter→confirm на DialogContent. Явный Confirm отмечен `data-dialog-confirm`; кнопки Cancel, Reset и preset сохраняют собственную клавиатурную активацию. Файл: `apps/web/src/timeline/components/crop-dialog.tsx`. |
| **VE111-EDIT-02** | В RU клик по Timeline оставлял Source видео играть, потому что функциональный selector ожидал английский aria-label. | Добавлен стабильный `data-timeline-panel`; pointer handoff и keyboard focus используют его, а доступная подпись продолжает переводиться. Файлы: `apps/web/src/timeline/components/index.tsx`, `apps/web/src/components/editor/panels/assets/source/source-monitor.tsx`, `apps/web/src/components/editor/panels/assets/source/source-store.ts`, связанная строка `apps/web/src/keyboard/navigation.ts`. |
| **VE111-EDIT-03** | Enter в открытом Versions подтверждал ожидающий Paste Over за модальным окном. | Capture handler проверяет `defaultPrevented`, `isComposing` и существующий `isKeyboardOverlayOpen()` до Enter/Escape. Обычное подтверждение и собственные кнопки preview сохранены. Файл: `apps/web/src/timeline/components/paste-over-preview.tsx`. |
| **VSHELL-111-01** | В RU Add Voice при disabled primary Enter в имени выбирал «Отмена», теряя черновик. | Общий Enter определяет confirm/cancel по семантике, учитывает верхний overlay, фокус, disabled/hidden/inert и native controls. Disabled primary не подменяется другой кнопкой или implicit submit; trusted autoRepeat закрыт отдельным regression. Button публикует действующий `data-variant`; destructive «Cancel scan» явно отмечен cancel. Файлы: `apps/web/src/keyboard/navigation.ts`, `apps/web/src/components/ui/button.tsx`, `apps/web/src/relink/relink-review-dialog.tsx`. |
| **VSHELL-111-02** | Числовые поля Settings/Edit имели видимые подписи, но пустые вычисленные AX names. | SettingRow создаёт стабильный id подписи; NumberField связывается через `aria-labelledby`. Help/error остаются отдельным `aria-describedby`. Файлы: `apps/web/src/settings/parts.tsx`, `apps/web/src/settings/settings-dialog.tsx`. |
| **VTOOLS-111-01** | В узком Inspector стандартные 100% не помещались: скрытый slider оставлял пустой flex-слот своей оболочки. | Одинаковое responsive-скрытие применено ко всей оболочке slider в обычном и compound Speed: `@max-[17.5rem]/insp:hidden`. Общий Split, парсер скорости и commit/Undo не переписывались. Файлы: `apps/web/src/speed/components/speed-tab.tsx`, `apps/web/src/montage/components/compound-speed-section.tsx`. |
| **VTOOLS-111-02** | Стрелки color wheel сохраняли (1,1), выводя маркер за круг; pointer уже ограничивал значение диском. | Общая нормализация вектора используется обоими способами ввода с прежним округлением до сотых. Level и другие параметры не сбрасываются. Файл: `apps/web/src/effects/components/color-controls.tsx`. |

Изменения выполнены тремя отделами в согласованных файлах одной отдельной рабочей копии. Продуктовые diffs прошли взаимный read-only review. Недостаток первой версии общего Enter с autoRepeat выявлен независимым проверяющим, исправлен до интеграции и закреплён тестом. Данные настоящих проектов и provider accounts не использовались.

## Целевые тесты: что именно прошло

Числа в таблице относятся к разным наборам, повторным запускам и уровням проверки. **Они не складываются в безусловный итог уникальных тестов приложения.** PASS внутри набора не означает полный regression или security audit.

| Набор | Фактический результат | Scope и ограничения |
|---|---|---|
| Tools / Effects | **50 PASS, 0 FAIL; 2201 assertions; 5 файлов** | Wheel production handlers, grade passes, speed percent/input и реальная browser geometry. Геометрическая часть уже включена: один browser test, 32 сочетания и 168 assertions. |
| Shell / Settings | **42 теста в выполненном наборе** | Основной запуск 41 PASS уже включает 2 новых Enter tests; отдельно Settings AX component 1 PASS. После узкого autoRepeat hardening повторно выполнены 4 browser tests: 4 PASS / 86 assertions. Не утверждается, что все 42 повторно запускались после последней правки. |
| Editing существующие регрессии | **26 PASS, 0 FAIL; 470 assertions** | Crop, Source skim/remediation, Paste Over UI. CLI warnings о browser storage не выдаются за проверку дисковой сохранности. |
| Editing реальный component/browser runner | **18 PASS, 0 FAIL**, page/console errors отсутствуют | React/Radix, EditorCore, clipboard/Undo и настоящие CDP pointer/key events; отдельный профиль. Timeline targets упрощены; это не полный editor или видеодекодер. Переносимый runner повторён отдельно, без удвоения счётчика18. |

### Чувствительность к старому дефекту

- Editing harness с четырьмя исходными handler-модулями из `2b24293`: **3 ожидаемых FAIL и 3 controls PASS**. Старые Crop Cancel/Enter, Source RU и Paste/Versions обнаруживаются; Crop mouse Cancel, Source EN и Versions mouse Cancel проходят. Это targeted baseline modules, не полная старая сборка.
- До исправления production wheel handler tests: **15 FAIL и 6 PASS**; после исправления все 21 новых wheel cases проходят.
- Speed saved production markup до/после: при 252 px / root 16 input 22 px против scroll 23/30 стал 70/70, пустой wrapper 42.125 px стал 0. Browser before/after: 1 PASS / 18 assertions.
- Первый editing fixture перекрывал Timeline абсолютным Source-контейнером: исправлена только геометрия fixture, добавлен hit-test. Его неудачные попытки сохранены, но не считаются продуктовым дефектом.
- Полноценный Enter включает character data `text:"\r"`. Раннее наблюдение о неработающем Enter на собственной Paste Cancel снято как ошибка helper, обходной product fix не добавлялся.

### Воспроизводимые команды

Из `apps/web` общей рабочей копии, Bun `/Users/comp/Development/gaziyav-agy-lab/bin/bun`:

```sh
bun test src/effects/__tests__/color-wheel-input.test.tsx src/colour/grade/__tests__/grade-passes.test.ts src/speed/__tests__/percent.test.ts src/speed/__tests__/speed-input.test.ts src/speed/__tests__/speed-layout.test.tsx

bun test src/keyboard/__tests__ src/settings/__tests__/settings-qa.test.tsx src/components/ui/__tests__/dialog-focus.test.ts src/actions/components/__tests__/paste-attributes-dialog.test.ts

bun test src/keyboard/__tests__/dialog-enter.test.ts src/settings/__tests__/settings-accessible-names.test.ts src/components/ui/__tests__/dialog-focus.test.ts

bun test src/timeline/__tests__/crop.test.ts src/components/editor/panels/assets/source/__tests__/skim.test.ts src/components/editor/panels/assets/source/__tests__/source-monitor-remediation.test.ts src/commands/timeline/clipboard/__tests__/data-review-09-paste-over-ui.test.tsx
```

Переносимый editing browser runner: `apps/web/scripts/regressions/editing-ownership/run.mjs`; инструкции, browser/output variables и режим baseline — в соседнем `README.md`. Он не требует новых dependencies.

Доказательства: `E/tools/FIX_REPORT.md`, `E/tools/fixes-112/targeted-final.log`, `speed-current-geometry.json`, `speed-before-after-geometry.json`; `E/shell/fix-112/FIX_REPORT.md`; `E/editing/FIX_REPORT.md`, `E/editing/fix-tests/after-results.json`, `baseline-results.json`, `targeted-bun.log`, `portable/after-results.json`.

Полный lint не объявляется зелёным: targeted Tools lint содержит прежние замечания в неизменённых участках; base/final comparison не выявил новых сообщений в проверенных файлах. Typecheck и production build отдельно завершились exit 0. Первый build остановился из-за внешних symlink node_modules и границы Turbopack filesystem; после исправления только изолированного dependency окружения повторный production build завершился успешно за 73.46 с. Это отказ среды первой попытки, не продуктовый баг и не скрытый успешный запуск.

## Нативная приёмка candidate: 7 scoped PASS

Root управлял единственным native app. Независимый shell/UI проверяющий прочитал raw RPC, AX tree и manifest; это независимая проверка доказательств, **не второй самостоятельный native прогон**.

Основной журнал: `E/candidate-112/native/rpc-results.jsonl`. Номера ниже — строки с 1. Независимый отчёт: `E/shell/fix-112/INDEPENDENT_NATIVE_EVIDENCE_REVIEW_113QA1.md`; его JSON: `NATIVE_EVIDENCE_REVIEW_113QA1.json`.

| ID | Принятый фактический результат | Evidence / граница |
|---|---|---|
| VE111-EDIT-01 | RU 9:16 + focused Cancel Enter закрывает Crop без изменения параметров. В 720×600 Confirm Enter применяет crop; один Undo полностью возвращает параметры. | RPC 120–141, screenshot 130. Не отключён весь Enter; намеренное подтверждение работает. |
| VE111-EDIT-02 | При настоящем playing video клик по Timeline закрывает Source в RU и EN. | RPC 148–153 и 181–185, screenshot 131. Проверено video, не только изображение; не все кодеки/источники. |
| VE111-EDIT-03 | Versions Cancel Enter закрывает modal, сохраняет preview и точный список клипов. Own Cancel Enter отменяет preview; Apply меняет клип; один Undo восстанавливает список. | RPC 237, 239–260, screenshot 134. Native Escape под Versions этим срезом отдельно не доказан; имеется component coverage. |
| VSHELL-111-01 | В RU disabled Add Voice сохраняет имя/форму после Enter и trusted autoRepeat; focused Cancel закрывает штатно. EN disabled сценарий также сохраняет draft. | RPC 194–227, screenshot 133. Без provider calls. Trusted repeat компонентно проверен для RU disabled explicit/two-primary и EN enabled native-submit. Отдельный EN disabled Add Voice repeat не заявляется. |
| VSHELL-111-02 | Обоим textbox присвоены правильные RU/EN computed AX names; help отдельно, значения 10/5 сохранены. | RPC 158–162, 175–178; `settings-ax-ru.json`, `settings-ax-en.json`; screenshot 132. Не личный прогон VoiceOver. |
| VTOOLS-111-01 | Inspector 252 px: 100 и draft 1000 имеют clientWidth/scrollWidth 60/60, wrapper 0×0. После расширения 370.945 px значение 100 имеет 62/62. | RPC 8–20, screenshots 126–127. Draft 1000 отменён Escape; это геометрия, не playback rate 1000%. Compound/rootfont stress — компонентный scope. |
| VTOOLS-111-02 | Lift после 20 Right + 20 Up: (0.66,0.75), radius 0.99905, marker внутри диска. Undo/Redo, реальный pointer 71/71 и reset 0/0 работают. | RPC 67–120, screenshot 129. Все три круга/квадранты покрыты handler tests; native показан Lift. Округление допускает малый выход нормы за 1. |

Файлы screenshots/JSON находятся в `E/candidate-112/native/screens/`. Неудачные helper обращения, непринятый первый wheel focus, раннее обращение к ещё закрытому Settings и неверный selector исключены из PASS. Успешные повторения с проверенным фокусом и реальными DOM targets описаны независимым отчётом.

## Playback, экспорт, сохранение и health

### Короткий playback smoke

`E/candidate-112/native/playback-candidate-113qa1.json`: при видимой странице и quality=full время Timeline продвинулось с 16000 до 1216000 MediaTime units за 10002.2 мс, playing=true. Получено 590 requestAnimationFrame samples: median 16.7 мс, p95 18.6 мс, max 183.4 мс, один интервал >50 мс. Это короткое измерение одного сценария; не стабильные 60 fps, не счётчик декодированных видеокадров и не длительный performance PASS.

### Экспорт candidate против baseline 111

Реальный candidate export завершён через UI; screenshots 135–136. Отдельная проверка файла находится в `E/candidate-112/native/export-regression.json`.

| Параметр | Baseline 111 и candidate 113qa1 |
|---|---|
| Длительность |17.000000 с |
| Видео |H.264, 1280×720, 30 fps, 510 кадров |
| Аудио |AAC, 48 kHz, stereo |
| Полная декодировка видео |Все 510 кадров в обоих файлах |
| SHA-256 списка decoded frame MD5 |В обоих `44df0abb62232009ba2b47913277d03684d3cdcbd3ad007629df5dca2bd1fc7a` |
| MD5 декодированного PCM |В обоих `d6d018fc55593eb9938e4ea229c84f1a` |

Сами MP4 имеют разные SHA-256; **побайтовая идентичность контейнеров не утверждается**. Подтверждена идентичность сравниваемых декодированных кадров и аудио этого конкретного 17 с синтетического проекта. Это не все export codecs, LUT/effect combinations, HDR, длинные проекты или AI output.

Файлы:
`E/native/exports/audit-111-visual-synthetic-17s.mp4`;
`E/native/exports/audit-113qa1-visual-synthetic-17s.mp4`.
Общий каталог 111 в пути не меняет фактическую версию candidate файла.

### Возврат в проекты и повторное открытие

`E/candidate-112/native/persist-reopen-results.json`, `persist-before.json`, screenshot 137: после перехода в список проектов и открытия того же синтетического проекта **все 3 clip states совпали** с сохранённым снимком. Before/after SHA-256 одинаковый:
`d5d40180eda3185ff181652e90eff0036f9f248a29c7be0a8244d6a2a96f6cf4`.

Это штатный navigation/reopen, не cold process restart, crash recovery, migration или исчерпывающая проверка всех хранилищ.

### Граница health snapshot

`E/candidate-112/native/health-after-regression.json` снят **после page reopen**. Page-level errors, rejections, panel failures и invariant violations в этом новом page snapshot пусты; это не доказательство отсутствия ошибок за всю предыдущую жизнь страницы. CDP consoleErrors за собранную сессию — 0. Network log содержит 53 `net::ERR_ABORTED`, все с `canceled:true`; они не скрыты и не пересчитаны в «0 network errors». Причины каждого отменённого запроса отдельно не расследовались. Общий «все health/performance проверки PASS» из этого снимка не выводится.

## Что остаётся за пределами этого закрытия

1. **P3 и дизайн — следующий пакет Gemini, не часть семи исправленных P2.** Сохраняются отдельные наблюдения: английская инструкция Crop в RU; достижимый только дополнительной внешней прокруткой Video footer при коротком окне с connection banner; кандидаты читаемости AI captions CTA и сокращённых checkbox labels. Последние не повышаются в firm P2 по одному снимку. Перед правками Gemini должен повторить их на актуальной версии.
2. Требования владельца к масштабированию, пропорциям, крупным/узким окнам, разделённому экрану, длинным RU строкам и визуальному языку оформлены отдельно: `E/final/GAZIYAV_DESIGN_REQUIREMENTS.md` и `E/final/GAZIYAV_VISUAL_AUDIT_114.md`. Актуальную приёмку этих семи определяют candidate evidence и финальный отчёт.
3. Не заявлено полное тестирование всех кнопок, conditional dialogs, AI/provider APIs, backend security, всех экспортов, реальных больших проектов, холодного recovery или системного scaling macOS. CSS root font 24 — stress test, не системное масштабирование.
4. Native geometry проверена для обычного Speed, native wheel — Lift. Compound Speed, все три wheels и дополнительные keyboard/overlay состояния имеют отдельные component/handler evidence, а не выдуманный native PASS.
5. Gemini должен выполнить взаимный recheck после интеграции/редизайна: повторить семь исходных сценариев, сверить сборку, проверять функциональные keyboard hooks и отрицательные контроли. При изменении общего компонента прежний PASS не переносится автоматически.

## Установленный checkpoint1.0.114 и передача

Историческое имя файла сохраняет QA113. Guard остановил установку старой 113qa1 поверх новой Gemini113; merge `91addcb6f10c9addd79514a8ea37e3763c1efba1` сохранил все 22 наших fix/test/runner файла и Gemini NodeCard/test. Независимый source/package review: `E/shell/fix-112/FINAL_SOURCE_RELEASE_REVIEW_114.md`.

Fresh 114 build `IrONl0l4c5ca93gUm2skQ`: Node 19 PASS/232 assertions, typecheck/build0, codesign0. `E/candidate-114/NATIVE_ACCEPTANCE_114.json` подтверждает processrestart3 clips, Speed 252 px, Text/VoiceNode zoom 1/2, menu/Escape/porthit/headerdragUndo и 17 с 720pH.264/AACexport:510decodedframes+PCM совпали с baseline111. Полный повтор всех 7 native сценариев на 114 не заявляется.

Установка `/Applications/Gaziyav.app` —11 декабря 2026 **09:43:46 Asia/Saigon**; installedrestart в собственном profile принят **09:45:51**, PID 12457 затем закрыт exit 0. Все 3 clip states сохранены, SHA `d5d40180eda3185ff181652e90eff0036f9f248a29c7be0a8244d6a2a96f6cf4`. BackupGemini113: `/Users/comp/Development/gaziyav-weekly-2026-12-11/backups/Gaziyav-1.0.113-before-114.app`.

Receipts: `E/candidate-114/INSTALL_RECEIPT.json`, `E/release-114/INSTALL_RECEIPT.json`, `E/release-114/native/`. User_data_untouched=true записан в receipt. Rendererhealth checkpoint чист по errors/rejections/console/invariants; cancelledrequests,longframes и существующая 111/113qa1 диагностика `ERR_FILE_NOT_FOUND`/ownGPU410 честно описаны в TEST_LOG.

Source установленного бинарника — `91addcb6`; doc-only checkpoint не меняет продукт. Исходный commit `91addcb6f10c9addd79514a8ea37e3763c1efba1` отправлен без force в GitHub `refs/heads/dev/chatgpt-ui-followup-112` в 09:53:36 Asia/Saigon; `ls-remote` подтвердил тот же SHA. Receipt: `/Users/comp/Development/gaziyav-visual-review-111/release-114/SOURCE_PUSH_RECEIPT.json`. GitHub Release и web deployment не создавались. Документационный checkpoint не меняет установленный source; его итоговый commit указан в журнале.
