# Gemini — следующий этап: обязательные LUT и строгий рендер

Root проверил кандидат3c6dc96c:11 reviewer tests PASS,189 repository tests PASS,tsc0. Отдельный пограничный тест monotonic floor ещё разбирается. Это не окончательное release approval.
Основной checkout теперь принадлежит root для финальной приёмки, version bump, сборки и установки1.0.108. UI-ветки готовятся к отдельной1.0.109.
Не редактировать main /Users/comp/Development/gaziyav-agy-107, его индекс, root-документы или work-ui-*.

## Твоя отдельная рабочая копия

Сначала проверь, не существует ли уже незавершённая работа. Если нет, создай локальную APFS CoW-копию **/Users/comp/Development/gaziyav-review-107/candidates/batch01-3c6dc96c** в **/Users/comp/Development/gaziyav-review-107/work-render-strict**.
В ней создай ветку **dev/polish-render-strict-review** с собственным .git/index. Никаких symlink worktree/index. Зафиксируй baseline HEAD3c6dc96c8b7dd496acbc5909e3f298f1499456bb.
Пиши RESULT/HANDOFF только в docs/quality/2026-12-review/RENDER_STRICT_RESULT.md внутри новой копии.

## Подтверждённые задачи — сначала повтори на текущем коде

Канонический исторический отчёт:/Users/comp/Development/gaziyav-review-107/final/combined-findings.json, IDs RF-01 и RF-02.
Исходный реальный repro:/Users/comp/Development/gaziyav-review-107/render/strict-frame-repro.ts. Меняй только import root для baseline-повтора; не меняй ожидания ради зелёного теста.

**RF-01/P1:** Grade LUT clean + нейтральные curves проходит resolveRenderTree(strict:true), но buildFrameDescriptor(strict:true) считает placeholder grade:none обязательной текстурой и падает. Контроль с настоящей curveR проходит. Исправить представление необязательного binding согласованно в definition/collector/frame/Rust, не ослабив запрет на реально отсутствующий LUT.
См.apps/web/src/effects/definitions/studio/grade.ts,services/renderer/compositor/aux-textures.ts,frame-descriptor.ts,rust/crates/effects/src/pipeline.rs.

**RF-02/P1:** активный Color look:custom или Grade lut:custom с missing/corrupt lutData (например not-valid-base64!) исчезает до строгой проверки:0passes,issues[],strictAccepted=true. Ошибка обязательного custom ресурса должна сохраняться как typed issue с clip/effect ID; строгий export отказывается с понятным сообщением, preview показывает диагноз. Disabled/none/корректный identity LUT должны продолжать работать.
Это повреждённое сериализованное состояние; обычный UI импорт уже отвергает битый .cube. Не выдавай это за сломанный здоровый импорт.

## Приёмка и границы

- Тестировать actual project→scene→resolve→strict frame цепочку, positive controls, disabled state и настоящие недостающие ресурсы.
- При изменении Rust согласовать реальный WASM/build artifact с исходниками через существующий build path; не объявлять TS-only проверку Rust/GPU проверкой.
- Сравнить эффект исправного LUT в preview/export на синтетическом материале, если доступен настоящий render path. Ясно пометить оставшуюся native-приёмку.
- Не удалять strict fence, не превращать ошибки в silent skip, не менять чужие tests, не рефакторить соседние RF-задачи.
- Только синтетические проекты. Никаких платных AI calls, social post, deployment, удаления данных, самостоятельной установки или GitHub push.
- Root назначает номер и выполняет install после независимой приёмки. Сам version не bump.
- Сохрани narrow commits, тестовые команды, логи, before/after и ограничения. После готовности напиши **GEMINI_RENDER_STRICT_READY <exact HEAD>**, останови записи в этой копии.
