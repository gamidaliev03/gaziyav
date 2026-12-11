# Gaziyav 1.0.115 — независимый review D3/D6 и исправление статуса браузерного экспорта

Дата: 11 декабря 2026, Asia/Saigon.
Проверяемая исходная версия: 1.0.115, commit e0d1e0d095693e361526a74449ab35ddf062a771.
Ветка исправления: dev/chatgpt-115-export-fix.
Исполнитель: специализированный агент review115_edit_export; root выполняет независимую приёмку и интеграцию.

## Подтверждённая проблема D6-115-EXPORT-01

Приоритет: P2. Область: браузерный экспорт, при котором отсутствует desktop onDownload bridge.

После передачи подготовленного файла браузеру watchDownload сохраняет Job с status=done, verification=written-unchecked, сообщением Download started for {file} и размером в messageDetail. Это означает, что запрос на скачивание передан браузеру. Подтверждения записи файла на диск или проверки файла у этого пути нет.

Модель D6 в исходной 115 распознавала наличие messageDetail как основание для зелёного Export done. Индикатор Checking становился done, isExportVerifiedDone возвращал true. Одновременно stage.verified оставался false. ExportFinished ориентировался на kind=done, поэтому показывал галочку успеха и запускал завершающую анимацию вопреки собственному флагу verification. Activity и ExportFill тоже давали ложное подтверждение.

Пользователь мог принять начавшееся скачивание за подтверждённый и проверенный экспорт. Это дефект обратной связи; потеря или повреждение экспортного файла данным воспроизведением не установлены. Desktop export с настоящим onDownload и проверкой файла не объявляется сломанным.

### Доказательство

Исполнено точное тело production watchDownload из export-button.tsx, затем реальные resolveExportStage, exportStepStates и isExportVerifiedDone из исходной 115. Внешняя передача браузеру заменена завершающимся Promise, без сохранения реального файла или обращения к провайдерам.

В первом изолированном воспроизведении использован in-memory JobStore. Новый repository regression test использует настоящий jobCenter/useJobsStore, createExportRunRef и onceClose, выполняет тот же production producer, затем рендерит настоящие ExportFinished, ExportDoneBar, JobObjectRow и ExportFill через React SSR на EN и RU.

| Состояние | Исходная 115 | Исправление |
| --- | --- | --- |
| Браузер принял скачивание, written-unchecked + size | Зелёный Done, Checking done, helper verified=true при stage.verified=false | Download started, нейтральный акцент, проверка не подтверждена, без success badge/animation |
| Старое завершённое задание без verification | Done и verified=true | Not verified, предупредительный статус |
| Явный verified без необязательных reveal/messageDetail | Ошибочно Saving | Verified Done |
| Desktop Save dialog ещё открыт | Saving | Saving сохранён |
| Verifying / Inconclusive / Invalid / Cancelled | Специальные состояния | Сохранены |

Последние два контрпримера проверяют контракт классификатора. Отсутствие необязательных полей у явного verified не заявляется как отдельный воспроизведённый пользовательский баг: это положительный контроль, который предотвращает неверную зависимость успеха от оформления строки.

### Почему прежних проверок было недостаточно

Существующий D6 suite проходил все свои 16 тестов. Он проверял written-unchecked только без messageDetail — то есть ожидание desktop Save dialog. Завершённый browser handoff с размером отсутствовал в матрице. Название теста «zero false success» не было доказательством полноты этой матрицы.

Новый тест на исходных production-файлах e0d1e0d дал 3 ожидаемых FAIL и 1 control PASS. Никакие старые ожидания для получения зелёного результата не ослаблялись.

## Изменения

- stage.ts различает ожидание Save dialog, передачу скачивания браузеру, отсутствие доказательства проверки и явно verified.
- isExportVerifiedDone допускает успех только при status=done и verification=verified.
- ExportFinished и ExportDoneBar показывают новый статус без ложной галочки. Для браузера добавлена практическая подсказка проверить загрузки.
- Activity использует тот же классификатор для новых состояний. Существующие success badges/анимации срабатывают только на подтверждённой проверке.
- Добавлены русские строки: «Скачивание началось», «Не проверено» и подсказка проверить загрузки браузера.
- Producer, кодирование, запись, lifecycle и повторная проверка файла не изменены. Новые таймеры, сетевые запросы или анимационные циклы не добавлены.

Состояние written-unchecked сохранено. Различение browser handoff и ожидания desktop Save использует существующий контракт producer: после передачи браузеру он записывает размер; во время ожидания Save dialog размер/путь ещё отсутствуют. Локализованный текст сообщения не участвует в классификации.

## Проверки

| Проверка | Результат |
| --- | --- |
| Исходная 115: D3 + D6 | 27 PASS, включая существующий live headless Chromium D3 test |
| Известный baseline toast-length.test.ts | 1 FAIL: project-manager.ts:1551, текст 96 символов при пределе 72 |
| Новый тест на исходных production-файлах 115 | 3 ожидаемых FAIL, 1 control PASS |
| Исправление: новый producer/UI test + существующий D6 + export lifecycle | 31 PASS, 0 FAIL, 501 assertions, 2.349 s wall time |
| i18n-missing.mjs --strict через Bun | Exit 0, 0 мест / 0 строк без русского перевода |
| TypeScript --noEmit --incremental false | Exit 0, 35.518 s |
| git diff --check | Без ошибок |

Числа относятся к названным наборам, а не к полной проверке приложения. Первый запуск i18n через Node не смог разрешить extensionless TypeScript import; затем тот же штатный скрипт успешно выполнен Bun. Первоначально TypeScript нашёл слишком широкий string в таблице ожиданий нового теста; тип уточнён до ExportStageKind, все утверждения сохранены, окончательный typecheck прошёл.

## Границы review

Изучены изменения D3/D6 между принятой 114 и текущей 115, жизненный цикл InspectorGroup, основные visual/keyboard изменения Timeline/Preview, новый export stage model и его UI-проекции. Независимо запущены существующие D3/D6 тесты, воспроизведён и исправлен конкретный D6 дефект.

В этом проходе не запускались native Electron, пользовательские проекты, платные AI jobs, публикация в сервисы или реальное сохранение браузерного скачивания. SSR-проверка не заменяет полный end-to-end тест браузерного экспорта. Тесты D3 дают указанное ограниченное покрытие, а не доказательство исправности каждого окна или всех операций монтажа.

Открытые пункты, не включённые в данный commit:

- VE111-EDIT-L10N-01: точная английская инструкция Crop остаётся в timeline/components/crop-dialog.tsx:196; это прежний низкоприоритетный пробел локализации.
- toast-length.test.ts: известный baseline FAIL, не регрессия данного исправления. Пользовательский ущерб от длины строки отдельно не воспроизводился.
- Прочие кандидаты AI/voice-picker и native diagnostics проверяются другими исполнителями.

## Доказательства на Mac

Каталог: /Users/comp/Development/gaziyav-review-115/edit-export-evidence

- browser-export-truthfulness.ts / .json — исходное воспроизведение production producer и classifiers.
- existing-suites.log / .json — исходная 115, D3/D6 и отдельный baseline toast failure.
- new-tests-on-baseline115.log — отрицательный контроль нового теста.
- targeted-regression-final.log — 31 PASS / 501 assertions.
- i18n-strict-bun.log — успешная проверка локализации.
- typecheck-final.log — успешный окончательный typecheck.
- fix-verification-final.json — команды, результаты и длительности.

Принятие новой общей версии, сборка, установка и отправка Gemini выполняются root после собственного review. Этот commit сам по себе не означает, что новая сборка уже установлена.
