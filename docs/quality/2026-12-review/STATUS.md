# Gaziyav — текущее состояние

## Checkpoint 1.0.114 — 11 декабря 2026, 09:45:51 Asia/Saigon

- Установлено `/Applications/Gaziyav.app`: **1.0.114**, source `91addcb6f10c9addd79514a8ea37e3763c1efba1`, Web Build ID `IrONl0l4c5ca93gUm2skQ`.
- Отдельная ветка `dev/chatgpt-ui-followup-112`, checkout `/Users/comp/Development/gaziyav-ui-followup-112`. Она сохраняет наши 7 UI fixes и Gemini113 Node fix; основной checkout Gemini не является автоматически source установленной 114.
- Установка в 09:43:46 Asia/Saigon; installed restart в собственном audit profile принят в 09:45:51. Все 3 synthetic clip states совпали, проверочный процесс затем завершился exit 0. Receipt: codesign_verify=0, user_data_untouched=true.
- Backup Gemini113: `/Users/comp/Development/gaziyav-weekly-2026-12-11/backups/Gaziyav-1.0.113-before-114.app`.
- Original 7 native сценариев —113qa1 scoped PASS; исходники сохранены. На свежем 114 отдельно приняты restart, Speed, Text/Voice Node zoom 1/2, menu/port hit/drag/Undo и 17 с export510 frames+PCM; Node 19 tests, typecheck/build PASS. Это не all-features PASS или полный повтор всех 7 на 114.
- Evidence root: `/Users/comp/Development/gaziyav-visual-review-111`; `candidate-114/{NATIVE_ACCEPTANCE_114,INSTALL_RECEIPT}.json`, `release-114/INSTALL_RECEIPT.json`, `release-114/native/`. Health/диагностические ограничения — TEST_LOG.
- **Source push:** Исходный commit `91addcb6f10c9addd79514a8ea37e3763c1efba1` отправлен без force в GitHub `refs/heads/dev/chatgpt-ui-followup-112` в 09:53:36 Asia/Saigon; `ls-remote` подтвердил тот же SHA. Receipt: `/Users/comp/Development/gaziyav-visual-review-111/release-114/SOURCE_PUSH_RECEIPT.json`. GitHub Release и web deployment не создавались. Документационный checkpoint не меняет установленный source; его итоговый commit указан в журнале.

## Архив checkpoint Gemini 1.0.113

Ниже сохранён срез на 09:10 Asia/Saigon. Его слово «сейчас» относится к прежней 113; текущая 114 указана выше. Исторические QA-счётчики не объявляются повторно выполненными.

Обновлено: 2026-12-11, 09:10 Asia/Saigon (`2026-12-11T02:10 UTC`).

### Установленная версия

- Сейчас в `/Applications/Gaziyav.app` установлена **1.0.113** (source `0686c52be3e863503b691298a8a0a06ec86b4acc`, Next BUILD_ID `66v7nwjqCswpZuMyIaQo_`, `codesign --verify --deep --strict` PASS, SSR+static `opencut-wasm` SHA-256 `3451c3a52147134733d462f49955f1e6fc477a6463905f6ced8f2d72bdb54675`).
- Повторный изолированный smoke установленного `/Applications/Gaziyav.app` (`STUDIO_TEST=1`, `STUDIO_PORT=3645`): **7/7 PASS**, пользовательские данные, проекты, настройки и Keychain не изменялись (`user_data_touched: false`).
- Резервные копии сохранены:
  - `1.0.112`: `/Users/comp/Development/gaziyav-review-107/installed-backups/Gaziyav-1.0.112-20261211T020904Z.app`
  - `1.0.111`: `/Users/comp/Development/gaziyav-review-107/installed-backups/Gaziyav-1.0.111-20261211T015045Z.app`
  - `1.0.110`: `/Users/comp/Development/gaziyav-review-107/installed-backups/Gaziyav-1.0.110-20261210T215428Z.app`
  - `1.0.109`: `/Users/comp/Development/gaziyav-review-107/installed-backups/Gaziyav-1.0.109-20261210T172915Z.app`
  - `1.0.108`: `/Users/comp/Development/gaziyav-review-107/installed-backups/Gaziyav-1.0.108-20261210T155033Z.app`
  - `1.0.107`: `/Users/comp/Development/gaziyav-review-107/installed-backups/Gaziyav-1.0.107-20261210T132634Z.app`
- **Выпуск `1.0.112`** закрыл все **10 подтверждённых замечаний** из независимого ревью `CHATGPT_111_REVIEW.md` (**1 P1 + 9 P2**: `UIST-111-01..06`, `DATA111-LIB-01`, `DATA111-RELINK-02`, `RS111-01`, `RS111-02`) и 3 проверенных пункта раздела 7 (`UIST-111-C02`, `UIST-111-C04`, `RS111-RISK-01`) тремя непересекающимися отделами, каждый из которых прошёл Round-2 независимый QA (**PASS**), единую интеграционную проверку, официальную сборку macOS arm64 (`121s`) и финальную независимую живую приёмку (**PASS**, 19/19 live native checks + 7/7 smoke + реальный H.264 MP4 экспорт verified).

### Сводка проверок релиза 1.0.112

- **Интеграционные автотесты (`2b242932` / `6484b164`):** `i18n-missing --strict` = **0 missing**, `tsc --noEmit --incremental false` = **0 errors**, Desktop Node (`9 files`) PASS, 24+ изолированных regression-файлов PASS (включая `verify-and-proven.test.ts` 14/14 с встроенным FFmpeg 9.0, `DATA-REVIEW-01..10`, `B01-R1..R5`, реальный Node 24 `--unhandled-rejections=throw` для `RS111-01/02`), Legacy+Compare Chromium Matrix **825/825 dev + 825/825 prod PASS**, Adaptive Chromium Matrix **1,539/1,539 PASS**.
- **Нативная приёмка собранного `1.0.112`:** `smoke.mjs` **7/7 PASS**, Live Native Acceptance **19/19 PASS** (включая `UIST-111-01` 2-take compare без `#185`, `UIST-111-02` сохранение DOM-идентичности и Take B на `721↔719↔1920`, `UIST-111-03` Segmented HSL фокус, `UIST-111-04` Tab→Remove без hover, `UIST-111-05` Mixer `pointerup` + `Esc` откат, `UIST-111-06` русский Lipsync preflight + отступ, `C02` Dialog `Esc` возврат фокуса, Экспорт `720×600` и `1280×800 @ 24px`, Play/Pause, Save/Reopen, реальный H.264 MP4 экспорт `10,031,569` байт `verified`, 0 JS/console/panel/rejection ошибок, 9/9 скриншотов проверены глазами).

### Границы и ограничения

- Платные AI API-вызовы, реальные публикации в соцсети, загрузка DMG на GitHub и web deployment не выполнялись.
- Отдельный новый security-аудит (вне охвата `CHATGPT_111_REVIEW.md`) не выполнялся; прежние security-тесты `desktop/test/audit-111-desktop-security.test.cjs` пройдены.
- Полная таблица приёмки: `GEMINI_112_ACCEPTANCE_AND_HANDOFF.md`. См. также `RELEASES.md`, `TEST_LOG.md`, `HANDOFF.md` и `CHATGPT_111_REVIEW.md`.
