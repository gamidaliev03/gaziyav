# Gaziyav — текущее состояние

Обновлено: 2026-12-11, 04:55 Asia/Saigon (2026-12-10T21:55 UTC).

## Установленная версия

- Сейчас в `/Applications/Gaziyav.app` установлена **1.0.111** (source `bfa059a05a03e2dbd00c6794981447d9adf2b794`, Next BUILD_ID `ICItYqMCcqnUplhKGD47e`, `codesign --verify --deep --strict` PASS).
- Повторный изолированный smoke установленного `/Applications/Gaziyav.app`: **7/7 PASS**, пользовательские данные, проекты, настройки и Keychain не изменялись.
- Резервные копии сохранены:
  - `1.0.110`: `/Users/comp/Development/gaziyav-review-107/installed-backups/Gaziyav-1.0.110-20261210T215428Z.app`
  - `1.0.109`: `/Users/comp/Development/gaziyav-review-107/installed-backups/Gaziyav-1.0.109-20261210T172915Z.app`
  - `1.0.108`: `/Users/comp/Development/gaziyav-review-107/installed-backups/Gaziyav-1.0.108-20261210T155033Z.app`
  - `1.0.107`: `/Users/comp/Development/gaziyav-review-107/installed-backups/Gaziyav-1.0.107-20261210T132634Z.app`
- **Выпуск `1.0.111` (Единая студийная экосистема, 60fps микроанимации и усиление безопасности)** реализован по итогам тройного слепого аудита `1.0.110` четырьмя изолированными отделами (`Dept 1` безопасность/IPC/AST-песочница/стабильность, `Dept 2` масштабирование/утечки StrictMode/инспектор/таймлайн, `Dept 3` единый UI проектов/экспорта/настроек/`⌘K`/ИИ-чата, `Dept 4` 60fps система движения и чистка русской локализации), принят независимыми QA по всем 4 отделам (**PASS**), собран официальным конвейером macOS arm64 и прошёл финальную независимую живую приёмку (**PASS**: `7/7` smoke, `0` JS/network/409/400 ошибок, реальный верифицированный H.264 MP4 экспорт, `16/16` визуально проверенных скриншотов).

## Сводка проверок финального релиза 1.0.111

- **Интеграционные автотесты:** 2,429/2,429 web tests (375 файлов, >821,000 assertions, включая `place.test.ts`, `voiceover-chain.test.ts`, `motion-alpha.test.ts`, `monitor-splitter-wiring.test.ts`, `verify-and-proven.test.ts` + 4 новых пакета `audit-111-*`), Desktop Node 48/48 (0 fail, 0 skip), 25/25 независимых adversarial security-проб, Adaptive Browser Contract 1,539/1,539 (656 строк матрицы), `i18n-missing.mjs --strict` — **0 непереведённых строк**, fresh `tsc --noEmit` — **0 ошибок**.
- **Нативная проверка собранного `1.0.111`:** все 21 дефектов слепого аудита (`DEF-01..DEF-21`) подтверждены закрытыми вживую, реальный экспорт H.264 MP4 `1920×1080` `240f` `verified`, реальный `gaziyav-chat://` WebContentsView проверен (6 цветных карточек, русский перевод усилий, рабочая кнопка закрытия `×`), `0` ошибок страницы/сети/консоли.

## Границы и ограничения

- Платные AI API-вызовы, реальные публикации в соцсети, загрузка DMG на GitHub и web deployment не выполнялись.
- См. также `RELEASES.md`, `TEST_LOG.md`, `HANDOFF.md` и `GEMINI_111_HANDOFF_FOR_CHATGPT.md`.
