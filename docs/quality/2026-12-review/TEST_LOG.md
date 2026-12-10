# Журнал независимых проверок

Снимок: `680cc968584ec1a5f116d477613cc9b3fab52f8f`. До исправлений.

- TypeScript tsc --noEmit --incremental false: PASS, 0 ошибок.
- DATA/EDIT: 17 existing test files, 96 pass; 8 reviewer assertions desired-behavior fail, 2 positive controls pass. Пять P1 сценариев повторены независимым reviewer.
- FX/PERF: PERF 15 pass; FX/PERF 52 pass / 1 fail. Отдельный повтор FX07/08 6 pass / 1 fail: зависимость теста от registry bootstrap. Это не объявлено production transition defect.
- Services/export: 87 существующих targeted tests pass; новые контрпримеры описаны отдельно. Services crosscheck: 7 controls, 91 assertion pass.
- Native installed app: синтетический проект с landscape/portrait/video/audio/image; 18 размеров редактора (9×chat open/closed), 16 настроек (8×2 размера), 8 размеров RU export dialog.
- У settings и export в проверенной матрице нет горизонтального overflow; footer доступен.
- UI defects: Lipsync form672px при внутренней ширине1902; Voice-over form415px/empty results1486px на широком окне; Source Monitor подтверждённое обрезание control row при ширине296; короткая высота уменьшает portrait preview; Color inspector маленькие targets и высокая toolbar.
- Платные AI/API, реальная публикация соцсетей, многосуточный soak и все codec/platform combinations не выполнялись.
- Микробенчмарки helpers не являются FPS или input-to-paint тестом полного приложения.

Новые результаты добавлять с commit, точной командой, профилем, expected/actual и evidence path. Не складывать повторные исполнения одного теста как число уникальных покрытых возможностей.
