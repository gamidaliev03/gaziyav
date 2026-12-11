# Gaziyav — 10 направлений самостоятельной работы ChatGPT

Обновлено: 11 декабря 2026, Asia/Saigon. Прямое поручение владельца: ChatGPT ведёт frontend, backend и полный редизайн всего приложения, без ожидания Gemini. Gemini на лимите; его117 требует независимого завершения. Работать параллельными волнами по фактическим слотам (root +3 активных субагента). Не заявлять о10 одновременно работающих агентах.

## Общие правила

- У каждого направления отдельный worktree, явное владение файлами, meaningful baseline→fixed evidence, Markdown и exact commit. Писать только в своё дерево; shared files — после назначения root.
- Root единственный native UI driver. Другие агенты используют read-only, Bun и headless Chromium; платные AI/публикации/реальные проекты не задействовать.
- После автора — независимый reviewer; после интеграции — проверки точной сборки. Новая версия только за полезное проверенное изменение.
- Автоустановка с backup после safe-close проверки. Сейчас реальное приложение117 открыто: не завершать чужой процесс и не заменять его во время монтажа.
- При остановке/лимите: записать exact HEAD, изменённые файлы, команды/результаты, pending process IDs, следующий безопасный шаг. Рабочие часы не обещать как непрерывный процесс.

## Назначения

| № | Направление | Задача текущей волны | Статус/владелец | Владение |
|---|---|---|---|---|
| 01 | Translator, проекты, async jobs | C2 P1-1/P1-4/P2-4: project takes, duration/model/price/abort, File lifecycle; duplicate status | AUTHOR DONE a51496b; PEER FIXED ff9af0d + 6a3ea30; native pending | video-translator.tsx; studio/client/media-tools.ts; собственный store/helpers/tests |
| 02 | Voice, Lipsync, clip tools, AI Hub | Trim audio, wide Voice gap, duplicate progress/status, remove explicit target, header duplicate, stage race | AUTHOR DONE 9eaaa1e; PEER compact-footer fix ca34c3a under final review | lipsync-view.tsx; generate-view.tsx; media-clip-tools.tsx; ai-hub.tsx; scoped helpers/tests |
| 03 | Attachments, AI Image/Video | AI117-ATT-01 controlled repro/fix, narrow filename, independent B Round2 | PEER PASS after root085584b; tests/docs cf5a9c3 | attachment-roles/composer/source-picker/source-pick; B сначала read-only |
| 04 | Дизайн-система всего приложения | Проверить и улучшить размеры/плотность/иконки/типографику/видимость фокуса, состояния кнопок, аккуратные reduced-motion transitions | ACTIVE dept04_design_review: finish scoped footer fix/evidence; design direction119 | Назначить после чтения кода; shared CSS только один владелец |
| 05 | Timeline и монтажные операции | Живой drag/trim/split/zoom/scroll, hotkeys/selection/undo, узкие окна; плавность без анимаций точного монтажа | ACTIVE dept05_timeline: verified narrow toolbar clipping; next119 branch | Timeline UI + соответствующие commands, отдельный scope |
| 06 | Player, Inspector, эффекты/LUT | Размеры/соотношения сторон, числовые поля/панели, preview parity, эффекты/LUT и отмена; render contract | QUEUED | Preview/Inspector/effects, без пересечения Timeline |
| 07 | Media, Text/Captions, Audio | Навигация/импорт/поиск/empty states, читабельностьRU/EN, меню и кнопки в узких/коротких окнах | QUEUED | Assets/text/captions/audio кроме Voice/Lipsync |
| 08 | Export, jobs, progress | Честные progress/stage/error/retry/cancel, доступность окон/CTA, export lifecycle/backend cancellation | QUEUED | Export/jobs; сохранять accepted116 truthful browser status |
| 09 | Backend, storage, API robustness | Project isolation/save/recovery, resource lifetime, API validation/abort/retry/error, performance; без production mutations | PEER PASS c225649; root retests PASS; no native mutation | По отдельной границе после code inventory; прочитать migrations/AGENTS при попадании в область |
| 10 | Независимая QA, accessibility, performance | Peer review каждой интеграции, честная coverage, отсутствие regressions, сборка/package audit, контроль зависимостей | ACTIVE dept10_independent_attachments: second independent footer review | Read-only reviewer; native только root |

## Текущий выпуск

- Base117: 1682ce97e215b7ab877ef5919168272353f97c1d; установленная117 BUILD_ID FDNqIQuGtC8OYjocjrizf прочитан изbundle.
- Root worktree: /Users/comp/Development/gaziyav-review-117/integration, dev/chatgpt-review-117. Резерв номера1.0.118.
- Главные evidence: /Users/comp/Development/gaziyav-review-117/. У dept01/02/03 собственные translator-evidence/tools-evidence/attachments-evidence.
- Последняя независимая принятая база116: source8c5e8a0, docs250e404. Сохранять Voice keyboard, dialog/window focus, truthful export и все предшествующие полезные изменения.
- Обязательный контроль118: smoke, exactsource/bundle/signature, unified regression, реальные окна720×600/1280×720/1440×900/1920×1080, Dark/Light,RU/EN,reduced motion, project copy persistence, real17s export, независимая code review.

## Продолжение

Читать START_HERE.md → ACTIVE_WORK.json/PHASE.json → JOURNAL.md → этот файл → evidence конкретного отдела. Перед назначением следующего отдела обновить статус и ownership; не считать QUEUED выполненным. Почасовая задача обновлена на самостоятельную работу ChatGPT; незавершённые операции продолжать с checkpoint.
