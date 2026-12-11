# Dept10 — независимое review вложений candidate 118

Дата: 2026-12-11. Reviewer независим от автора Dept03.

**Вердикт: PASS в проверенной области после корневого исправления `085584b4e9251376b05ca140dc437fabe6b177c8`. Исходный авторский коммит `353251d94751b9130201e6984f6f43482da5ce4f` получил BLOCK по новому P2, описанному ниже.**

Это scoped review attachment roles/composer/schema, а не приёмка установленного приложения или всей объединённой версии.

## Ревизии и независимость

| Объект | Ревизия / путь |
| --- | --- |
| Installed117 baseline | `1682ce97e215b7ab877ef5919168272353f97c1d` |
| Авторский production+tests | `353251d94751b9130201e6984f6f43482da5ce4f` |
| Исходный HEAD review | `58bfe09d18f03ceb1b66b0a583bf9c2ec376043f` — добавляет авторский отчёт |
| Корневое исправление P2 | `085584b4e9251376b05ca140dc437fabe6b177c8` |
| Его cherry-pick в reviewer tree | `6fa84716e85f3a09e23bae56c1b2cd02fddaf6ca` |
| Reviewer branch | `dev/chatgpt-118-peer-attachments` |
| Reviewer tree | `/Users/comp/Development/gaziyav-review-117/review-attachments` |

Прочитан production diff от installed117, целиком проверены изменённые функции assignment/capacity/reconcile/reassign/validate, их callers в AttachmentComposer, schema role builder и schema reconciliation. Прочитаны авторские тесты и отчёт; отдельно просмотрены raw evidence `accepted-regression.log`, `accepted-gates.json`, `b-fixed-gate.json`, `b-fixed-results.json` с ordinary-plus и explicit-mask payload.

Reviewer написал собственные тесты; production не редактировал. Исправление выполнил root после получения воспроизведения. Чужие worktree, проекты, профили, нативное приложение, версии и установка не менялись. Paid API не вызывался.

## PEER118-ATT-01 — P2: pending role блокировал модель без подходящего входа

### Независимое воспроизведение

1. Реальная схема WaveSpeed FLUX Dev: обычный Source image уже заполнен.
2. Обычный «+» → Media добавляет вторую фотографию; она корректно получает `needsRole=true`, не попадает в mask payload.
3. Переключить модель на реальную `modal/qwen-image-2.1`, у которой `schemaAttachmentRoles()=[]`.
4. Оба фото остаются видимыми. Но авторский код оставлял второе с «Choose role…», `canSend=false`, а селекторов роли в DOM уже **0**. Пользователь не мог выполнить предложенный выбор в текущей модели.

Это подтверждено отдельно через `validateSchemaAttachments` с реальными каталогами и через управляемый production AttachmentComposer с настоящими плюс/picker, reconciliation и validation. Browser fixture использует настоящий compiled CSS и real catalog role specs; внешний редактор/Media storage заменён локальным стабильным fixture. Это не полный PointView и не нативный скриншот.

Причина: исходная ветка `needsRole` в reconciliation обходила inactive/type/cap проверки; validation ставила глобальный blocker до проверки существования и совместимости роли.

### Проверка исправления root

Root ограничил pending role совместимым активным слотом; inactive и overflow получают соответствующую причину. Validation проверяет несовместимость и тип до blocker выбора роли. Сам `needsRole` сохраняется.

Независимо доказано после cherry-pick:

- Text-only: оба UID/source сохранены; sendable media = {}; `canSend=true`; DOM CTA enabled; оба чипа показывают «Not used by this model»; селекторов роли 0.
- Возврат FLUX: второе фото снова требует выбора; `needsRole=true`; mask bucket пуст; CTA disabled.
- Явный выбор Mask после возврата: CTA enabled.
- Image → audio-only/video-only: четыре комбинации типа и совпадающего/другого role ID не блокируют неиспользуемым фото текущий запрос.
- Возврат из каждого из этих состояний сохраняет фото и pending choice.
- Уменьшение optional cap 2→1 делает pending overflow неактивным; увеличение 1→2 возвращает необходимость выбора. Проверены общий и schema reconciliation.
- Нулевая ёмкость pending-роли сохраняет источник, не создаёт blocker и не одобряет его автоматически после реактивации.

## Остальные проверенные свойства

| Область | Вердикт | Независимое основание |
| --- | --- | --- |
| Missing Media со stale `status:ready` | PASS | admission/remaining capacity и assignment согласованы; missing не вытесняет live source; восстановление/удаление источника не превышает max в sendable и не теряет UID |
| Ordinary second image | PASS | сериализация draft и повторная reconciliation сохраняют pending; mask bucket пуст; pending резервирует единственный слот |
| Явное назначение Mask | PASS | explicit reassign снимает needsRole и разрешает отправку |
| Swap generic ↔ specialized | PASS | вытесненное фото не получает разрешение на mask автоматически |
| Swap specialized ↔ specialized | PASS | явный переход одного фото в Background требует нового выбора для вытесненного фото в Mask |
| Mode/model change | PASS после root fix | реальный text-only catalog + несовместимые типы + возврат с теми же UID/source |
| Narrow long-name chips | PASS в браузерной области | EN/RU × normal/compact × pending image/trimmed video, контейнер 260 px |
| Narrow keyboard actions | PASS в браузерной области | непустые aria-label, tabIndex≥0; role/replace/remove внутри чипа; реальный Tab с Replace переводит focus на Remove |

В 8 независимых narrow комбинациях ширина чипа **244 px**, доступная ширина длинного имени **128 px** в normal и **108 px** в compact. Горизонтального overflow нет. Full filename сохранён в title. Проверены длинные имена и длинный trim metadata, а не только короткий happy path.

Авторский recovery browser test также проверяет замену и вставку; reviewer прочитал соответствующие production paths. Эти конкретные действия не объявлены заново независимо выполненными данным reviewer.

## Команды и результаты

Bun: `/Users/comp/Development/gaziyav-agy-lab/bin/bun`.

Рабочая директория: `/Users/comp/Development/gaziyav-review-117/review-attachments/apps/web`.

Финальная независимая команда:

```sh
/Users/comp/Development/gaziyav-agy-lab/bin/bun test src/cloud/__tests__/attachment-peer-118.test.ts src/cloud/__tests__/attachment-peer-browser-118.test.ts
```

**9 pass / 0 fail / 176 assertions; exit 0; 4.090 s.** Source SHA записан в конце `peer-attachments-118-after.log`: `6fa84716e85f3a09e23bae56c1b2cd02fddaf6ca`.

| Evidence рядом с этим отчётом | Значение |
| --- | --- |
| `peer-attachments-118-unit.log` | Первое независимое воспроизведение: 3 pass / 1 fail / 49 assertions, text-only blocker |
| `peer-attachments-118-before.log` | Добавленный incompatible-type probe падает; ранние browser fixture bundle errors отдельно видны и не считаются продуктовым дефектом |
| `peer-attachments-118-browser-before.log` | Исправный baseline browser fixture: 1 pass / 1 fail / 60 assertions; CTA disabled при 0 role selectors; geometry PASS |
| `peer-attachments-118-after-initial.log` | Первый extended after-run: 7 pass / 1 fail; излишнее ожидание для synthetic cap0 уже подтверждённой роли, см. границу ниже |
| `peer-attachments-118-after.log` | Финальные 9/9, exact command/cwd/source/exit |
| `peer-attachments-118-catalog.log` | Инвентаризация 834 реальных schema models: zero-cap attachment roles = [] |

Перед коммитом `git diff --cached --check` завершился exit 0. `git diff --exit-code 085584b4e9251376b05ca140dc437fabe6b177c8 HEAD -- apps/web/src/cloud/components/attachment-roles.ts` также дал exit 0: проверенный production файл точно совпадает с корневым исправлением.

Полный TypeScript gate и авторские 32 теста повторно не запускались reviewer: root уже выполнил их на своём исправлении. Независимый результат выше относится только к выполненным reviewer проверкам.

### Честный учёт fixture и synthetic probe

Первая browser fixture импортировала полный schema form в browser bundle и упала из-за неполного WASM stub. Затем была ограничена проверяемыми production компонентом/helpers, с role specs, сериализованными из реальных каталогов. Также исправлена нестабильная ссылка mock scene. Эти инфраструктурные ошибки не объявлены product failures.

Дополнительный synthetic probe с `max=0` и уже подтверждённой маской ожидал, что общий reconciler восстановит её прошлую роль после промежуточного remap. Этот более широкий контракт не относится к pending flag; schema-specific guard такую роль сохраняет. Случай не объявлен пользовательским багом: inventory `wsCatalog("wavespeed") + modalGenModelsFor("image") + modalGenModelsFor("video")` дал 834 модели и **0** ролей с max=0. Среди проверенных callers только schema builder задаёт `requiresExplicitRole`; fixed image/video roles не задают специализированное согласие. Финальный тест cap0 проверяет только сохранение и реактивацию pending choice. Проверка max2→1→2 с уже подтверждённой маской осталась отдельным проходящим тестом.

## Ограничения и финальная нативная приёмка

PASS не покрывает всю объединённую ветку, native WebView, реальный provider payload transport, VoiceOver и платную генерацию. Fixture Generate привязан к production attachment validation; его enabled состояние не заменяет проверку всей native формы, цены и backend.

Root следует повторить на установленной 118 в изолированном профиле:

1. AI Image FLUX: second ordinary photo → Choose role → text-only → back → explicit Mask, с сохранением обоих источников.
2. Missing Media → plus/replacement/remove, затем Undo/relink: предупреждение остаётся явным, переполнение не отправляется.
3. EN/RU на 720×600 и узкой docked панели: длинное имя/trim, Tab/Shift+Tab, role select, Replace и Remove, без горизонтального overflow.
4. Сохранить/открыть проект и переместить форму panel↔window, пока фото ожидает роли: choice не теряется и mask не подтверждается автоматически.

Reviewer готов принимать следующий отдельный diff; текущий attachment P2 закрыт независимым воспроизведением до и после исправления.
