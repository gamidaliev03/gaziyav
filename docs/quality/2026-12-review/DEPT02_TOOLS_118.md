# Dept02 — Lipsync, Voice, Media Clip Tools и AI Hub

Дата: 11 декабря 2026. Статус: **исправления реализованы и проверены; независимая приёмка и нативная сборка остаются у интегратора**.

База: Gaziyav 1.0.117, commit `1682ce97e215b7ab877ef5919168272353f97c1d`.
Ветка: `dev/chatgpt-117-tools`.
Worktree: `/Users/comp/Development/gaziyav-review-117/tools-fix`.

Изучен полный `qa-worktree-c2-VERDICT.md` Gemini. До изменения кода основные замечания воспроизведены в настоящих React-компонентах, с EditorCore, WASM, production CSS и локальными синтетическими медиа. Платные провайдеры заменены локальными API-ответами. Это проверка поведения приложения и границы запроса, а не качества внешней генерации.

## Что подтверждено и исправлено

| Замечание | Поведение на 1.0.117 | Исправление и проверенное поведение |
|---|---|---|
| C2 P1-2: Recording игнорирует trim | Picker показывает 0:02–0:05, 3 с, но загружается весь исходник 8 с | Отдельный WAV выбранного диапазона. На upload уходит 3 с; chip и speech.seconds показывают 3 с. Исходник 8 с сохранён |
| C2 P1-3: разрыв в Voice | Поле текста 160 px внутри input 539 px; настройки y=621. 70rem недостижимы внутри 64rem | Локальная сетка Voice переключается на 42rem. В 1440×900 текст и настройки на y=78; input 176 px, controls 177 px. Узкая ширина — одна колонка |
| C2 P2-1: повтор ошибки/прогресса | Один failed/run показывается дважды и открывает пустой Takes | Один текущий run в footer; Results содержит готовые takes. Запуск без результатов не резервирует пустую панель |
| C2 P2-2: дубли engine badge | У Voice два подключения, у Lipsync/Translator два engine badge | Убран повтор OpenTool. Состояние и Settings остаются внутри инструмента и на главной полке Hub |
| C2 P2-3: удалённый sole clip возвращается | × снимает pin/selection, currentClip тут же подставляет sole video | Явно очищенная цель сохраняется в проектном draft. После × и remount цель пуста; явный timeline выбор снова привязывает клип |
| C2 P2-4: гонка MediaClip | Старый await/finally способен обновить состояние после смены проекта/запуска | Controller каждого запуска; stage/result/error/finally проверяют его идентичность и проект. B переживает поздний stage/finally отменённого A |
| MediaClip: отмена и модель | Во время работы Close неактивна; модель менялась через StudioStore закреплённого клипа | Доступна Cancel. modelId/signal передаются непосредственно в helper Dept01 без изменения pinned draft |
| Accessibility status | Spinner имел свой role=status внутри текстового status | Локальные индикаторы и согласованная одна строка RunProgress декоративные. Один текстовый status, один progress, одна Stop/Cancel |
| Локализация MediaClip | Названия языков напрямую | t(l.name). Strict i18n: 0 отсутствующих строк |

Интегратор независимо сообщил воспроизведение в установленной нативной 1.0.117: 3 с → 8 с Recording, возврат sole clip после ×, разрыв Voice, двойная ошибка preflight. Это не выдаётся за выполненную этим департаментом нативную приёмку.

## Recording: граница данных и восстановление

Новый `studio/client/voice-clip-recording.ts` разрешает точный elementId + mediaId + trackId, берёт source range и retime. Используется существующий `renderRetimedBuffer`: constant rate, maintainPitch и speed curve идут через действующий механизм.

Результат — mono PCM16 WAV 44.1 kHz. Тестовый диапазон 2–5 с: **264644 байта = 44 + 132300 samples × 2**. Исходный WAV имел 8 с при 16 kHz, поэтому размер файла сам по себе не равен длительности.

В Media добавляется отдельный файл. Speech.mediaId указывает на него; optional recordingSource сохраняет имя/ID оригинала и диапазон. В UI отдельно показывается source range, а длительность chip соответствует реальному подготовленному аудио, включая retime.

Проверено:

- Синтетический исходник содержит разные уровни сигнала в 0–2, 2–5, 5–8 с. В выходных 3 с только средний участок — проверены реальные PCM samples.
- 2× из 6 с исходника даёт 3 с; 0.5× из 3 с даёт 6 с.
- maintainPitch и кривая скорости дают ожидаемую длительность и правильный порядок участков.
- Без picked.trim диапазон вычисляется из текущего element и retime.
- Исходный File сохранён побайтно.
- JSON round-trip Speech сохраняет связь с подготовленным Media.
- Полный browser fixture делает panel remount, заменяет server fileId на заведомо старый ID и вызывает настоящий production preflight → speechFile. Повторно загружен WAV 264644 байта с новым audioFileId. UI остаётся 3 с, Source 0:02–0:05.
- Отмена до начала не вызывает upload/import/patch. Отмена на upload и смена проекта на upload/processing не импортируют файл и не меняют draft.
- Отсутствующий clip, пустой range и выход за decoded duration отклоняются до upload.

Подготовка выполняется только при выборе Recording. Постоянные observers, timers или работа на playback frame не добавлены. DecodeAudioData читает источник целиком; отдельный стресс-тест многочасовых файлов не выполнен, постоянная стоимость для файлов любого размера не обещается. Этот режим материализует звук конкретного клипа с trim/retime. Timeline mix и insert effects остаются отдельным действием «Audio under the clip».

## Canonical status и небольшие окна

Готовые takes сохраняют preview, drag, reveal и сохранение. Активный run и ошибка находятся в footer. В специальном тесте 720×600 с длинной русской ошибкой:

- один alert, одна Retry;
- ошибка ограничена по высоте и прокручивается;
- Retry достижима прокруткой, bottom = 545 при viewport 600;
- footer заканчивается y=600, horizontal overflow отсутствует;
- задача имеет один status, один RunProgress и одну Stop; нажатие вызывает одну отмену.

MediaClip: реальный компонент получает управляемый promise на границе helper. Cancel прерывает signal и позволяет новый запуск B. Затем от старого A доставлены stage и resolve; B сохраняет свой статус и busy. Смена проекта прерывает B; поздние события не добавляют takes в новый проект.

Backend-обработка AbortSignal, quote и стоимости MediaClip принадлежит Dept01 `studio/client/media-tools.ts`. Мой caller передаёт modelId/signal, не делает отдельного approval и не меняет pin/model другого клипа. Для 1.0.118 требуется интеграция **обоих** коммитов.

## Проверки

| Проверка | Результат |
|---|---|
| Baseline, точный чистый commit 117 | Дефекты воспроизведены до изменения |
| Повторный headless с настоящими компонентами и production CSS | PASS |
| Дополнительные assertions trim/reopen, remove/remount/reselect, RU error, Cancel, late finally | PASS |
| ai-tools-ux + studio-hub-and-translator + accepted116 VoicePicker keyboard + Recording boundary | **27 tests PASS, 0 FAIL, 445 assertions**, 13.99 с |
| Отдельный WebAudio boundary | PASS, 13 сценариев, реальные WAV/AudioBuffer |
| tsc --noEmit --incremental false | exit 0 |
| bun scripts/i18n-missing.mjs --strict | 0 places / 0 strings without Russian |
| git diff --check | PASS |
| Owned surfaces: 320×600 RU Dark; 720×600 EN Light; 1440×900 EN Dark; 1920×1080 RU Light | Нет horizontal overflow / console errors / page errors |

Регрессия сохраняет Voice draft panel → window → Bring back → Audio, keyboard search RU/EN, Enter/Escape, выбор голоса, audition, Clone, rename/remove и четыре placement варианта Lipsync. VoicePicker не изменён.

Plain Node не смог запустить i18n из-за extensionless TS imports. Правильный запуск проектным Bun прошёл. Первые дополнительные browser run остановились на ошибке ожидания mount в самом тесте. После исправления теста assertion обнаружил реальный вложенный Spinner status; он исправлен до итогового PASS. Неуспешные попытки не считаются успешной валидацией.

## Производительность

Одинаковый headless сценарий Lipsync 1440×900:

| Метрика | Baseline 117 | Первый fixed прогон |
|---|---:|---:|
| Медиана mount из 5 запусков | 33.1 мс | 33.2 мс |
| Среднее время ввода символа, серия 30 | 3.34 мс | 3.49 мс |
| P95 ввода | 4.3 мс | 4.8 мс |

Локальные измерения на работающем компьютере не дают статистического доказательства ускорения. Заявления «быстрее на X%» не делаются. Не добавлены анимационные циклы, resize listeners или работа на каждый playback frame. Убраны лишние деревья status; обработка звука запускается только при выборе Recording.

## Доказательства и повторение

Рядом, в `evidence/dept02/`:

- baseline-117.json и fixed-tools.json — измерения owned поверхностей;
- voice-before-117.png, voice-after-tools.png, long-ru-error-720x600.png — реальные screenshots с синтетическим контентом;
- regression.log, audio-boundary.log, guard.log, i18n-bun.log;
- qa-tools-browser.mjs — переносимый полный сценарий. Оставшиеся в общей fixture поля Translator не означают приёмку его чужих дефектов.

Полные исходные результаты: `/Users/comp/Development/gaziyav-review-117/tools-evidence/`.

Из `apps/web`:

```sh
/Users/comp/Development/gaziyav-agy-lab/bin/bun test \
  src/generate/__tests__/voice-picker-keyboard.browser.test.ts \
  src/studio/client/__tests__/voice-clip-recording.browser.test.ts \
  src/generate/components/__tests__/studio-hub-and-translator.test.tsx \
  src/generate/__tests__/ai-tools-ux.test.ts
/Users/comp/.local/node/bin/node node_modules/typescript/bin/tsc --noEmit --incremental false
/Users/comp/Development/gaziyav-agy-lab/bin/bun scripts/i18n-missing.mjs --strict
```

Из корня repo:

```sh
/Users/comp/Development/gaziyav-agy-lab/bin/bun \
  docs/quality/2026-12-review/evidence/dept02/qa-tools-browser.mjs
```

QA требует чистых tracked files, игнорируя dependency symlinks. GAZIYAV_EXPECT_COMMIT фиксирует проверяемый commit; GAZIYAV_REPO_ROOT выбирает integration worktree; GAZIYAV_QA_EVIDENCE задаёт output directory. Запускаются отдельный headless профиль и localhost API. Пользовательский нативный профиль не открывается.

## Границы следующего этапа

Нативный запуск, упаковка, установка, версия и GitHub push этим департаментом не выполнялись. После merge Dept01 + Dept02 интегратор повторяет Recording upload и MediaClip Cancel/quote на общей сборке и выполняет нативную приёмку. Внешняя оплаченная генерация и качество внешнего lipsync не проверялись.

Translator, VoicePicker, AttachmentComposer, общий ToolLayout и CSS не изменены. Согласованные исключения: **optional metadata в interface Speech** и **одна декоративная Spinner строка в RunProgress**. Общий Spinner не изменён.
