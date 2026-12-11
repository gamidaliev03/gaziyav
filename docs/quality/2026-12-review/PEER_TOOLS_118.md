# Dept04 — независимая приёмка Tools 118

Дата: 11 декабря 2026. **Итог: исходный кандидат заблокирован одной подтверждённой P2; узкое исправление реализовано, все описанные проверки исправленного состояния PASS.** Root/Dept10 выполняют независимую приёмку моей дополнительной правки и нативный проход.

## Проверенные ревизии

- Dept02: `9eaaa1ec92bfb6c9f3cf6dee4a058e8dfa8c44c0`, база 117: `1682ce97e215b7ab877ef5919168272353f97c1d`.
- Изолированная ветка: `dev/chatgpt-118-peer-tools`, worktree: `/Users/comp/Development/gaziyav-review-117/review-tools`.
- Dept01 `a51496be78df4c895b7a4b175dc2339cc37635e5` применён в этом worktree как `9d726fb67f2f75a49a09e3dbabd853e61f75f45a`. Это точный совместный baseline для before.
- **Отдельный source-only fix: `ca34c3a65bf9a5e9261b5138806857da82429353`**, 6 файлов, 36 добавленных / 33 удалённых строки.
- Зависимости: симлинки на замороженные root/apps/web node_modules из integration-ai-ux-117. Авторские worktree, integration, пользовательский профиль, установленное приложение, версия и внешние сервисы этим департаментом не изменялись.

Изучены полный [отчёт Dept02](DEPT02_TOOLS_118.md), diff и контракт Dept01 `media-tools.ts`. Caller передаёт `modelId` и `signal`; эти параметры реально поддерживает обновлённый helper Dept01. Одного Dept02 для полной MediaClip cancellation недостаточно. Отдельная backend-приёмка принадлежит Dept09.

## Подтверждённая P2: активный запуск терял статус и Cancel во вкладке Results

**Воспроизведение:** окно 720×600, уже есть готовый take, начинается следующий Voice или MediaClip запуск, пользователь выбирает Results. `ToolLayout` скрывал footer через `data-pane-hidden="true"`. После удаления повторяющихся строк в Takes этот footer стал единственным местом статуса/Cancel. Запуск продолжался, но статус и Cancel имели нулевой `getClientRects()`, footer — `display:none`. Тот же контракт скрывал Lipsync Stop/Retry. Translator прятал translation Cancel внутри формы.

Это обычный второй take, без гонки и без внешнего провайдера. Первый run без результатов, проверенный автором, этого не выявляет.

Доказательства:

- [before/results.json](evidence/dept04/before/results.json): точный чистый baseline `9d726fb`, 24 измерения шести состояний, 58 проваленных требований видимости/доступности.
- [Voice до](evidence/dept04/before/screenshots/peer-voice-results-active-720x600.png) и [после](evidence/dept04/after/screenshots/peer-voice-results-active-720x600.png).
- [MediaClip до](evidence/dept04/before/screenshots/peer-media-results-active-720x600.png) и [после](evidence/dept04/after/screenshots/peer-media-results-active-720x600.png).
- [after/results.json](evidence/dept04/after/results.json): точный чистый source commit `ca34c3a`, **40 измерений / 10 состояний, 0 failures; consoleErrors=[], pageErrors=[]**.

### Что изменено

`ToolLayout.keepFooterVisible?: boolean` по умолчанию false. Во время активной работы или ошибки исходный footer остаётся видимым в compact Results. У Results в этом состоянии одна свободная grid-строка над footer. DOM footer не дублируется, вкладка не переключается, расчёт наличия результатов не меняется. Idle Results снова занимает полную высоту.

Voice передаёт running, MediaClip — busy, Lipsync — busy/error, Translator — busy/error. У Voice и MediaClip нет локального footer error/Retry: их ошибки показываются toast; таких возможностей здесь не заявляем.

В Translator существующие translation stage/Cancel и error перенесены в единственный footer с сохранением selectors/errorRef. Для dubbing до появления stage используется существующий Cancel с надписью Starting. Spinners внутри текстового status декоративные. Backend, approval, задания и обработчики не менялись.

### Результаты после исправления

Во всех состояниях проверены 720×600 → 720×320 → 1440×900 → 720×600. В compact остаётся Results, в wide сохраняется один footer. Cancel/Retry проверены реальным Tab и попаданием через `elementFromPoint`; после нажатия проверено прерывание сигнала либо единственный вызов отмены.

| Состояние | Высота Results при 720×320 |
|---|---:|
| Voice active | 218 px |
| MediaClip active | 97.75 px |
| Lipsync active | 168.86 px |
| Lipsync long error / Retry | 156 px |
| Translator translation / Cancel | 212 px |
| Translator error до готового текста | 190 px |

Дополнительно PASS: Translator media dubbing, waiting без stage, timeline dubbing и error после готового текста. Во всех 40 измерениях остаётся не менее 97.73 px для результатов. Все 10 переходов в idle возвращают полный Results и скрывают idle footer, сохраняя выбранную вкладку.

## Независимая проверка исходных исправлений Dept02

| Риск | Проверка / результат |
|---|---|
| Recording trim | Повторен полный реальный UI fixture на точном `9eaaa1e`: 8-секундный исходник → выбранные 2–5 с → 3-секундный WAV, 264644 bytes |
| Remount / stale server file ID | Production preflight повторно загружает подготовленный WAV через его Media identity, а не исходные 8 с |
| Cancel / project changes | Авторский adversarial fixture независимо выполнен: до запуска/на upload/processing нет позднего draft patch; UI MediaClip A cancel → B → поздний A stage/finally не портит B |
| Sole clip × | Clear → remount остаётся пустым; явный выбор timeline снова привязывает клип |
| Canonical status | Первое выполнение без готовых takes не создаёт пустую Results панель; один progress/status/Stop; длинная русская ошибка имеет один alert/Retry |
| Voice layout | Собственный resize probe: 21 сочетание ширины/высоты и root font 16/20/24 px, вплоть до 2560 px; поле сохраняет DOM-узел и текст, CTA не перекрыт |
| Достижимый breakpoint | Смена на две колонки ровно на 42rem: 672/840/1008 px. При max 64rem компоновка доступна. Input остаётся 11rem (176/220/264 px), без старого растягивания |
| Очень короткие окна | Длинная RU error/Retry: 320×320, 720×320, 720×420, 720×600, 1440×420; hit-test PASS, один alert, нет horizontal overflow |
| Reduced motion | Voice indeterminate: normal — существующая animation; in-app reduced и OS reduce — animationName=none. Длинный status не перекрывает Cancel |
| Native | Ранее выполненные root baseline/screenshot доказательства 117 учтены. Этот департамент не запускал native UI и не выдаёт headless за нативную приёмку |

Полный повтор авторского fixture: [author-replay.json](evidence/dept04/author-replay.json), [лог](evidence/dept04/author-replay.log). Проверяется настоящий React, EditorCore, WASM и production CSS; API заменён локальными ответами.

### Аудио: отдельный waveform probe, а не повтор DC-проверки автора

[peer-tools-audio.mjs](evidence/dept04/peer-tools-audio.mjs) использует настоящий WebAudio и `renderClipRecording`. Стерео 48 kHz: вне выбранного диапазона разные частоты, внутри 2–5 с — 440 Hz с уровнями каналов 0.4/0.8. После mono averaging RMS ≈0.42422, peak ≈0.59996.

- Trim: ровно 3 с, mono 44.1 kHz, 264644 bytes, частота 440 Hz в начале и конце.
- 2× без maintainPitch: 1.5 с / 880 Hz; с maintainPitch: 1.5 с / ≈439.86 Hz.
- 0.5× без maintainPitch: 6 с / 220 Hz; с maintainPitch: 6 с / ≈439.93 Hz.
- Speed curve с maintainPitch: 3.246077 с, ожидаемая длительность 3.246064 с (разница <1 sample); начало/конец ≈440 Hz.
- Байты исходного File не меняются. Wrong track, пустой диапазон и предварительная отмена отклоняются.

[Измерения](evidence/dept04/peer-tools-audio.json), [лог](evidence/dept04/audio.log). Этот probe не доказывает качество растяжения любой речи и не является стресс-тестом многочасовых файлов.

## Проверки и воспроизводимость

- После исправления существующие ToolLayout + Hub/Translator tests: **16 pass, 0 fail, 180 expectations**, [лог](evidence/dept04/layout-tests.log).
- Удалено устаревшее static assertion, требовавшее два JSX места для ошибки Translator. Оно заменено доказательством поведения в реальном browser probe, а не проверкой нового флага в исходнике.
- `git diff --check`: PASS. Полный tsc не дублировался: финальную интеграционную сборку выполняет root.
- Не добавлены observers, timers, playback callbacks или анимационные циклы. Layout fix — условная видимость существующего footer и CSS grid.

Из корня соответствующего checkout:

```sh
GAZIYAV_REPO_ROOT=/absolute/path/to/checkout \
GAZIYAV_EXPECT_COMMIT=FULL_CHECKED_SHA \
GAZIYAV_QA_EVIDENCE=/absolute/path/to/evidence \
/Users/comp/Development/gaziyav-agy-lab/bin/bun \
  docs/quality/2026-12-review/evidence/dept04/peer-tools-browser.mjs

/Users/comp/Development/gaziyav-agy-lab/bin/bun \
  docs/quality/2026-12-review/evidence/dept04/peer-tools-audio.mjs
```

Browser adapter использует только реальный host/CSS/local API из переносимого Dept02 fixture, заменяя его сценарии своими. Требует Dept01 translator-session. Tracked files должны быть чистыми; `GAZIYAV_QA_ALLOW_DIRTY=1` существует только для разработки. Исторический before содержит первые шесть состояний; after дополнен четырьмя состояниями Translator для нового render-переноса.

Одна ранняя попытка остановилась из-за сериализации DOM-узла самим probe, ещё одна — из-за сравнения высоты 150% UI с фиксированным пиксельным лимитом. Исправлены тесты; это не дефекты продукта. Гарантия точного after получена отдельным повтором на чистом `ca34c3a`.

## Передача

Интегратору нужны Dept01 + Dept02 и дополнительный source commit `ca34c3a`, затем docs/tests commit этого review. Root/Dept10 должны независимо повторить compact Results с уже готовым take, активным запуском и ошибкой, затем native smoke. Платная генерация, упаковка, установка и push не выполнялись.

Дизайн следующей версии: [DEPT04_DESIGN_119_DIRECTION.md](DEPT04_DESIGN_119_DIRECTION.md). Эти предложения не расширяют 118.
