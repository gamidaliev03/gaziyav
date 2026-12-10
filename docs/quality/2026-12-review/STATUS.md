# Gaziyav — текущее состояние

Обновлено: 2026-12-10, 22:51 Asia/Saigon (15:51 UTC).

## Установленная версия и итог аудита

- Сейчас в `/Applications/Gaziyav.app` установлена **1.0.109** (source `d06c7ee6ec9e8ca00b237c1e7c1fa30c3bdf6443`, Next BUILD_ID `OinHYEvKVlt1Tq709PxDj`, `codesign --verify --deep --strict` PASS).
- Повторный изолированный smoke установленного `/Applications/Gaziyav.app`: **7/7 PASS**, пользовательские данные, проекты, настройки и Keychain не изменялись.
- Резервные копии сохранены:
  - `1.0.108`: `/Users/comp/Development/gaziyav-review-107/installed-backups/Gaziyav-1.0.108-20261210T155033Z.app`
  - `1.0.107`: `/Users/comp/Development/gaziyav-review-107/installed-backups/Gaziyav-1.0.107-20261210T132634Z.app`
- **Все 39/39 подтверждённых находок независимого аудита (`14 P1`, `25 P2`) + 2 выявленных дефекта адаптивного интерфейса (`DEF-109-01`, `DEF-109-02`) + обрезание подписи в русском Экспорте** реализованы, прошли независимую QA-проверку по каждому из 6 отделов (**PASS**), объединены в `dev/polish-107-review`, собраны официальным конвейером macOS arm64 и прошли финальную независимую живую приёмку (**32/32 native checks + 7/7 smoke + 8 визуально проверенных скриншотов**).

## Сводка проверок финального релиза 1.0.109

- **Интеграционные автотесты:** 1,386/1,386 web tests (241 файл, 641,490 assertions), Rust + Metal GPU 22/22, Desktop Node 40/40, Adaptive Browser Contract 1,539/1,539 (656 строк матрицы включая масштаб 125%/150%), `i18n-missing.mjs --strict` — **0 непереведённых строк**, fresh `tsc --noEmit` — **0 ошибок**.
- **Нативная проверка собранного `1.0.109`:** импорт 16:9/9:16/1:1, Source Monitor RU (`Точка входа/выхода исходника`), адаптивный Lipsync @ 125%/150% (0px overflow), `Tab`/`Shift+Tab` внутри Lipsync/Voice-over/Source Monitor, RU Export без обрезания, Paste Over (штриховка Sparse и Replace Range + Esc), Color + Grade LUT `clean` (0 ошибок рендера), Settings RU, монтаж + Undo/Redo + сохранение + холодный перезапуск + побайтовая проверка медиа, реальный экспорт H.264 MP4 (`verified`) и GIF (`53/53` кадров, `verified`), 0 ошибок страницы/отказов/крашей.

## Границы и ограничения

- Платные AI API-вызовы, реальные публикации в соцсети, загрузка DMG на GitHub и web deployment не выполнялись.
- Известный предсуществующий Bun stream timeout в legacy-тесте `apps/web/src/export/__tests__/place.test.ts:115` и предсуществующая английская шапка `{pairs.length} clips selected` в мульти-инспекторе (`properties/index.tsx:457`, с v1.0.42) зафиксированы отдельно как неблокирующие наблюдения.
- Исторический аудит `1.0.107` (`680cc968`) остаётся неизменным в `/Users/comp/Development/gaziyav-review-107/final/`. См. также `RELEASES.md`, `TASKS.md`, `TEST_LOG.md` и `HANDOFF.md`.
