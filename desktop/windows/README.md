# Gaziyav для Windows x64 — редакция браузерного редактора

Это автономная настольная оболочка того же редактора, который доступен в браузере. Она не содержит нативные модули и серверную часть приложения для Mac.

- Windows 10/11 x64, видеокарта/драйверы с поддержкой нужных браузерных медиакодеков. Скорость и доступные кодеки зависят от устройства.
- Распакуйте **всю папку**, затем запустите `Gaziyav.exe`. Администраторские права не нужны. Пока пакет не подписан отдельно разработчиком, Windows может показать уведомление SmartScreen.
- Основные инструменты браузерной версии, локальные проекты, импорт, таймлайн и браузерный экспорт. Для доступных сетевых функций ИИ нужны интернет и собственные ключи; оплата и возможности совпадают с браузерной редакцией. Нет нативных Mac-моделей, фонового сервера, системных инструментов Apple и возможностей захвата экрана/камеры/микрофона.
- Экспорт использует штатную браузерную загрузку через Windows-оболочку. Прямой экспорт потоком в выбранный файл через File System Access Save As отключён; длинные проекты могут требовать существенно больше оперативной памяти. Это не нативный Mac-экспорт.
- Проекты хранятся отдельно от браузера в профиле `%APPDATA%\Gaziyav Browser Edition`. Удаление или замена **распакованной программы** не удаляет этот профиль. Не удаляйте профиль без резервной копии. Проекты из обычного браузера автоматически не мигрируют.
- Обновление: закройте редактор, распакуйте новый проверенный выпуск в отдельную папку и запустите его. Локальный адрес 127.0.0.1:47931 намеренно фиксирован; если занят, программа сообщит об этом, а не откроет пустую библиотеку на новом порту.
- Скачивайте исходно проверенный ZIP и сверяйте опубликованный SHA-256 всего архива. Упакованная браузерная часть проверяется на целостность при запуске. Не заменяйте отдельные файлы программы.

## Для сборки (не пользовательская установка)

`desktop/windows/package.cjs` takes the official Windows x64 Electron 44.9.1 distribution, the exact published Pages checkout and its commit plus the current source commit; it refuses a wrong architecture or version and verifies the complete asset manifest twice. No user data or configuration is packaged. The workflow runs only when explicitly dispatched with a specific Pages commit, runs the original edit/undo/redo/cold-reopen checks plus an ordinary UI MP4 browser download to an isolated folder. The native File System Access Save As path is not a supported portable Windows feature; OPFS remains enabled. A separately pinned Gyan FFmpeg (test runner only, linked by ffmpeg.org) independently decodes picture and sound and verifies exact frame count before the workflow uploads the portable ZIP and SHA-256 as workflow artifacts. Do not publish an artifact before its Windows run passed. The workflow does not publish a release or change Pages itself.

Mac features are intentionally not emulated. A separate Windows parity project would need dedicated platform-native modules, codec/helper licenses, render/AI tests and deployment.
