# Dept06 — Player / Inspector, 119

Дата: 11 декабря 2026.

**Результат:** активная вкладка Inspector остаётся видимой и сохраняет фокус после выбора и уменьшения панели. Стрелки, Home и End переключают вкладки; Tab переводит фокус к настройкам выбранной вкладки. Сохранены компактный ряд, существующие theme tokens и короткие изменения цвета.

## Ревизии и границы

- База 118: `5c6eeb6667eb2d31469737defa5219c543440276`.
- Проверенный commit кода и тестов: **`38737521510c0eeecfe0a1992aa057fd3977e5fd`**.
- Ветка: `dev/chatgpt-119-player-inspector`.
- Worktree: `/Users/comp/Development/gaziyav-review-117/player-inspector-next`.
- Из production изменены только `properties/index.tsx` и новый `properties/components/inspector-tabs.tsx`.
- Timeline, AI forms, общий ToolLayout, Button, NumberField, global theme, native shell, версия и установка не менялись. В Player production-код не менялся.

Работа следует [направлению Dept04](DEPT04_DESIGN_119_DIRECTION.md): улучшение активного состояния и keyboard focus на существующей системе, без декоративного постоянного движения и новых зависимостей.

## Воспроизведённый дефект

Проверка выполнялась на реальных PropertiesPanel и PreviewToolbar, с editor core/WASM, глобальным обработчиком клавиатуры, Radix primitives, собранными globals.css → skin.css → themes.css и bundled Golos Text. Отдельный browser profile и временный проект fixture не затрагивают пользовательские данные.

Причина подтверждена поведением: tab rail находился внутри Body с изменяющимся key. Выбор вкладки пересоздавал rail, сбрасывал горизонтальную прокрутку и удалял сфокусированную кнопку.

| Сценарий | До | После |
|---|---|---|
| 720×600, RU, Inspector 240 px, нажать «Эффекты» | Контент Effects открыт, rail scrollLeft = 0, фокус = BODY. Правый край tab 656.10 при правом крае rail 608: около 48 px подписи за границей | Фокус = effects, scrollLeft = 37. Tab полностью внутри rail: правый край 619.10 при границе 623 |
| 1280×720, RU, уменьшить Inspector 400 → 220 px при активных Effects | Подпись Effects полностью за правой границей; focus = BODY | Effects остаётся видимым, фокус сохранён; scrollLeft = 57 |
| ArrowRight на Video | Вкладка не меняется; браузер прокручивает rail, подрезая текущую подпись. Пять Tab stops | Выбирается Audio, фокус на Audio, одна остановка Tab для tablist |

[Before JSON](evidence/dept06-119/baseline-results.json) содержит три ожидаемых отказа и ноль browser/console errors. Контроль загружает исходный PropertiesPanel именно из указанной базы, а не имитирует старый layout.

### 720×600, RU — до

![Inspector до: Effects обрезана](evidence/dept06-119/before-720x600-ru-effects.png)

### 720×600, RU — после

![Inspector после: активная Effects видна](evidence/dept06-119/after-720x600-ru-effects.png)

Дополнительное сравнение уменьшения панели: [до](evidence/dept06-119/before-1280x720-ru-resize.png), [после](evidence/dept06-119/after-1280x720-ru-resize.png).

## Что изменено

1. Tab rail расположен над отдельным scroll body. Переключение вкладки по-прежнему сбрасывает её контент к началу, но не пересоздаёт кнопки вкладок.
2. Новая InspectorTabs использует roving tabindex: активная вкладка имеет tabindex=0, остальные −1. ArrowLeft/ArrowRight переключают с циклическим переходом, Home/End ведут к первой/последней. Кнопки связаны с tabpanel через aria-controls / aria-labelledby.
3. Активная вкладка приводится в видимую область при смене вкладки, языка, загрузке шрифта и изменении ширины. Прокручивается только горизонтальный rail; фокус извне не перехватывается.
4. Один ResizeObserver следит за rail и размерами его кнопок. Он не вызывает React state updates и не подписывается на playback. При скрытии Activity layout effect отключается.
5. Существующие focus tokens сохранены; ring расположен внутри кнопки и не обрезается scroll-границей. Короткие color transitions остаются под OS и app reduced-motion правилами.
6. Section reveal получает небольшой scroll-margin 8 px: место под sticky tabs больше не нужно, поскольку rail находится вне content scroll.

Новая геометрия не меняет параметры клипа, порядок вкладок, групп, клавишные команды монтажа, форматы проекта или механизм Undo.

## Проверка

Финальный browser run на commit `38737521510c0eeecfe0a1992aa057fd3977e5fd`: **28/28 PASS**, **0 page exceptions**, **0 console errors**. Полный результат: [after-results.json](evidence/dept06-119/after-results.json).

| Область | Покрытие |
|---|---|
| Responsive | 720×600, 1280×720, 1440×900, 1920×1080; Inspector 220/240/280/320/360/400 px, Player 360/440/500/600/800 px |
| Языки / темы | RU и EN × Light и Dark на каждом из четырёх размеров |
| UI scale | 125% и 150% при 720×600, RU, Light |
| Focus | Pointer → selected tab; Arrow/Home/End; циклический переход; Tab в body и Shift+Tab обратно; видимый focus ring; tabpanel association |
| Состояние | Внешний reveal без перехвата focus, live RU↔EN, удлинённая подпись, hidden/reused clip panel, scroll body и сброс контента при смене вкладки |
| Reduced motion | OS reduce и in-app reduced: effective transition-property = none, animation-name = none; navigation остаётся доступной |
| Player | Видимые кнопки, timecode и Full Screen остаются внутри toolbar; timecode не перекрывает Play |
| Формат / Undo | 16:9 → 1:1 = 1080×1080; 16:9 → 9:16 = 1080×1920; Undo восстанавливает 1920×1080; данные клипов не меняются |

Примеры после: [1440×900, EN, Light](evidence/dept06-119/after-1440x900-en-light.png), [1920×1080, RU, Dark](evidence/dept06-119/after-1920x1080-ru-dark.png), [720×600, RU, Light, 150%](evidence/dept06-119/after-720x600-ru-light-150.png).

Существующие targeted Bun tests: **40 PASS / 0 FAIL**, 685 assertions, 6 файлов — toolbar shortcuts/layout, canvas format, play/pause shuttle wiring, playback selection, inspector tab/group placement, panel Tab navigation. [Лог](evidence/dept06-119/targeted-tests.log).

Scoped ESLint: новая InspectorTabs имеет **0 errors / 0 warnings**. В существующем index.tsx остаются те же **10 errors**, которые воспроизведены на базе: прежние ref-during-render / unsafe-assertion / positional-parameter диагностики вне нового tab rail. Новых диагностик нет. [Сравнение](evidence/dept06-119/lint-comparison.json). Это не утверждение о полностью зелёном lint существующего файла.

`git diff --check` прошёл. Полный tsc/build не дублировался во время release gates root.

## Повторение проверки

Runner и команды: [README](../../../apps/web/scripts/regressions/player-inspector/README.md), исходники fixture: `apps/web/scripts/regressions/player-inspector/`.

```sh
GAZIYAV_TEST_OUTPUT=/absolute/path/to/evidence \
bun apps/web/scripts/regressions/player-inspector/run.mjs

GAZIYAV_TEST_BASELINE=1 \
GAZIYAV_TEST_BASE_REVISION=5c6eeb6667eb2d31469737defa5219c543440276 \
GAZIYAV_TEST_OUTPUT=/absolute/path/to/evidence \
bun apps/web/scripts/regressions/player-inspector/run.mjs
```

Baseline считается успешной проверкой только при воспроизведении всех трёх исходных дефектов. Browser binary берётся из общего findChromeExecutable; зависимости не скачиваются.

## Ограничения и передача

Это component integration fixture с явно заданными ширинами двух панелей; на screenshots виден её служебный Player placeholder. Это не полный editor shell, native window или видеодекодирование. Метаданные test video нужны для Inspector/format commands, сам preview renderer не монтируется.

Проверка не доказывает ускорение playback или отсутствие всех возможных layout-дефектов. На 150% узкие названия существующих групп могут оставаться с ellipsis; их заголовки и кнопки здесь не перерабатывались. Активная подпись tab rail полностью видна в измеренных сценариях.

Root владеет native resize/playback smoke, общей компиляцией, performance sample, сборкой, установкой и публикацией. Изменение готово к независимому peer review; дополнительных production-областей Dept06 не запрашивает.
