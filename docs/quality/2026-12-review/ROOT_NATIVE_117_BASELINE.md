# Независимый native baseline 117 — ChatGPT root

Source `1682ce9`, копия установленной 117 в `native117/Gaziyav-117-QA.app`, BUILD_ID `FDNqIQuGtC8OYjocjrizf`. Изолированная копия синтетического profile116, origin `127.0.0.1:3715`. Реальный пользовательский профиль и запущенное приложение не изменены.

## Подтверждено в Electron

- Voice 1920×1080: textarea160px, input624.5px, controls y791.5; большой пустой разрыв подтверждён DOM и лично просмотренным снимком.
- Lipsync: единственный target clip после trusted click × возвращается немедленно. Это снятие выбора, не удаление исходного файла.
- Recording: настоящий timeline picker показывает 0:02–0:05 · 3s; после выбора chip и длительность становятся8s. Синтетический8sWAV, timeline trim2–5 создан существующей editor command. AI execution не запускалось.
- Искусственная ошибка preflight показывается дважды в широком Lipsync, независимо подтверждая duplicate-status UI.
- AI Video Reference: общий плюс, настоящий Media picker и thumbnail работают; empty results имеют0×0; одна вертикальная прокрутка720×600. Captures1440/1920/1280/720. Большое расстояние от компактной формы до нижнегоCTA на высоком окне — дизайн-кандидат, не новыйP1.
- Синтетический17sпроект: те же3assets и3timeline elements; snapshot сохранён.
- Последнийhealth:0page errors/rejections/panel crashes/invariant violations. Network failures — canceled ERR_ABORTED, см.JSON. Это не утверждение о всех логах и всех сценариях.

## Границы и настройка стенда

Voice no-key baseline — реальныйUI. ДляImage/Video иLipsync использованы page-local mock-готовность/цена провайдера, реальные каталоги локального приложения и блокировкаAI mutations. Тестовая цена не доказательство live billing. Разрешён локальныйupload только синтетическогоWAV. Без платных генераций, реальныхключей, аккаунтов или публикации.

Captures не равны проверке каждого окна. Финальная118приёмка впереди. Setup corrections (первоначальныйlocalhost origin, Maximise locator, устаревшая позиция клика) выделены в BASELINE_117.json и не считаются багами продукта. После исправления стенда получены действительные снимки и trusted clicks. Проблемный первый shell-запуск сохранения summary завершился parser error; повтор выполнен ASCII script без изменения продукта.

## Evidence

`/Users/comp/Development/gaziyav-review-117/native117/BASELINE_117.json`

`/Users/comp/Development/gaziyav-review-117/native117/rpc-results.jsonl`

`/Users/comp/Development/gaziyav-review-117/native117/screens/`

`/Users/comp/Development/gaziyav-review-117/native117/golden17s-snapshot.json`

Root native117 закрыт; native118 ведёт толькоroot. ACTIVE_WORK остаётсяactive для реализации/приёмки118.
