# Gaziyav — текущее состояние

Обновлено: 2026-12-11, 00:30 Asia/Saigon (17:30 UTC).

## Установленная версия

- Сейчас в `/Applications/Gaziyav.app` установлена **1.0.110** (source `f1ad052805d90a60c9c330e2d0bfa065759c812c`, Next BUILD_ID `aQxOsMueIHXtKbWQlY6iN`, `codesign --verify --deep --strict` PASS).
- Повторный изолированный smoke установленного `/Applications/Gaziyav.app`: **7/7 PASS**, пользовательские данные, проекты, настройки и Keychain не изменялись.
- Резервные копии сохранены:
  - `1.0.109`: `/Users/comp/Development/gaziyav-review-107/installed-backups/Gaziyav-1.0.109-20261210T172915Z.app`
  - `1.0.108`: `/Users/comp/Development/gaziyav-review-107/installed-backups/Gaziyav-1.0.108-20261210T155033Z.app`
  - `1.0.107`: `/Users/comp/Development/gaziyav-review-107/installed-backups/Gaziyav-1.0.107-20261210T132634Z.app`
- **Выпуск `1.0.110` (Студийный редизайн ИИ-инструментов и Холста нод)** полностью реализован поверх 39/39 закрытых пунктов аудита `1.0.109` тремя независимыми отделами (Dept A: ИИ-видео/ИИ-картинки/WaveSpeed/Modal UX; Dept B: ИИ-студия, Переводчик видео, Озвучка и Липсинк; Dept C: Холст нод без «кабины Боинга»), прошёл независимые QA-аудиты всех отделов (**PASS**), финальную независимую живую native-приёмку в реальном Electron (**Round-2 PASS**: `29/29` native checks + `7/7` smoke + `15/15` визуально проверенных скриншотов) и установлен.

## Сводка проверок финального релиза 1.0.110

- **Интеграционные автотесты:** 1,027/1,027 web tests (165 файлов, 114,973 assertions), Adaptive Browser Contract 1,539/1,539 (656 строк матрицы), Desktop Node 36/36 (0 fail), `i18n-missing.mjs --strict` — **0 непереведённых строк**, fresh `tsc --noEmit` — **0 ошибок**.
- **Нативная проверка собранного `1.0.110`:** ИИ-студия, ИИ-видео (узкий и широкий RU/EN, визуальные dropzone, ModelPicker с WaveSpeed/Modal, PromptComposer, StudioWelcome), ИИ-картинка (раздельные «Формат» и «Размер» + Edit dropzone), Переводчик видео (узкий и полноширинный 2-колоночный с живым `<video>` и русскими языками), Озвучка, Липсинк @ 150% + Tab-ловушка, Холст нод (галерея сценариев, 4-нодный граф с цветными проводами, свёрнутые доп. входы без двойного `+`, меню «+ Добавить шаг»), 0 ошибок страницы/отказов/крашей, 0 платных ИИ-вызовов.

## Границы и ограничения

- Платные AI API-вызовы, реальные публикации в соцсети, загрузка DMG на GitHub и web deployment не выполнялись.
- Исторический аудит `1.0.107` (`680cc968`) остаётся неизменным в `/Users/comp/Development/gaziyav-review-107/final/`. См. также `RELEASES.md`, `TASKS.md`, `TEST_LOG.md` и `HANDOFF.md`.
