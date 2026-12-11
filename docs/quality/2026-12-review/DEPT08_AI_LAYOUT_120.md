# Dept08 — AI layout 120

## Handoff

**PASS for the bounded actual-component scope.** Production commit: `a0c9d66ffe3820885f9cba1fb2c0cbd04071fb43`, based on integration119 `b637cb9774fb036fb79e0f6da2ec1dcb9af77248`. Worktree: `/Users/comp/Development/gaziyav-review-117/ai-layout120`; branch: `dev/chatgpt-120-ai-layout`.

The four approved production files address N118-P2-02 and N118-DESIGN-01. They do not change generation requests, job stores, pricing, attachment roles, shared themes/components, native packaging, or version numbers. Root owns the integrated native acceptance and installation.

## What changed and why

At 720 px, the eight Russian video modes used a single row and clipped four names. The same existing modes now use two balanced rows of four. Wider form containers use one row; narrow containers retain the existing select fallback. All names are immediately visible, with no extra chooser or required step. The selector now has one Tab stop, Home/End and Left/Right wrap, and explicit tab/panel associations. Its existing mode setter remains responsible for mode changes.

Voice now opts into a content-positioned footer in ToolLayout. Its short form and action remain together while unused room sits below the action. When Results is beside the form, that column still spans the available height. Compact Results keeps the accepted 118 active-footer and idle-footer behavior. Form, footer and result elements stay mounted in their existing DOM positions, so resizing does not recreate their state or focus targets.

No timer, animation, observer, per-frame work, or new state subscription was added. Existing mode color transitions retain their reduced-motion guard.

### Production scope

| File | Change |
| --- | --- |
| `apps/web/src/cloud/components/video-composer.tsx` | Mode selector layout, keyboard behavior, and ARIA association only |
| `apps/web/src/generate/components/tool-layout.tsx` | Optional `footerPlacement="content"`; default behavior stays at the edge |
| `apps/web/src/generate/components/tool-layout.module.css` | Content/footer grid rows; full-height split Results |
| `apps/web/src/generate/components/generate-view.tsx` | Voice opts into content placement and aligns footer padding |

## Measurements

These values come from the real Dept02/04 headless host with production CSS, not a separate layout mock. The table uses the matching Russian dark-theme matrix rows. The same shape passed English and light-theme checks.

The Voice gap is measured between the bottom of its visible authoring content and the top of the action footer.

| Host viewport | Voice gap before | Voice gap after | Textarea height before / after | Video mode rows before / after |
| --- | ---: | ---: | ---: | ---: |
| 720 × 600 | 347 px | 16 px | 160 / 160 px | 1 / 2 |
| 1280 × 720 | 467 px | 16 px | 160 / 160 px | 1 / 1 |
| 1440 × 900 | 647 px | 16 px | 160 / 160 px | 1 / 1 |
| 1920 × 1080 | 827 px | 16 px | 160 / 160 px | 1 / 1 |

At 720 RU, the baseline clipped **Картинка, Образец, Движение, Продолжить**. The candidate clips none. The mode buttons occupy 64 px vertically instead of 30 px, an additional 34 px only where needed. Each compact button remains 30 px high; the second row is separated by 4 px. The AI video footer stays in its existing position and remains accessible.

Voice's empty-state footer is 53 px high and occupies y=216–269 on each of the four matrix sizes. Its text-to-settings internal gap remains 0 px, preserving the accepted 118 correction. The change moves spare height below the action; it does not resize the outer native window.

## Validation

### Actual component browser harness

The new reproducible harness is under `apps/web/scripts/regressions/ai-layout120/`:

- `run.mjs` extends the existing Dept02/04 `qa-tools-browser.mjs` host with explicit fixture controls, local responses, and bounded probes.
- `controls.tsx` seeds real production draft/job stores; it does not render replacement forms.
- `probes.mjs` drives production controls and records viewport, label, focus, footer, result and overflow geometry.

The host renders actual `GenerateView`/Voice, `PointView`/VideoComposer, ToolLayout, RunButton, result cards, draft stores and editor core, with real WASM and production Tailwind/skin/theme/module CSS. It uses an isolated browser profile and local fixture media. The video catalog is normalized from the repository's WaveSpeed catalog so all eight production modes are exercised.

All pricing responses are local fixture values (`$0.04`). Non-GET cloud/job operations other than estimates are rejected before any generation or upload. There were **zero attempted generation/upload requests**, zero browser console errors, and zero page errors. No paid service or real profile was used.

Baseline run: **32 matrix cases, zero failures, 23.21 s**.

Final candidate run: **32 matrix cases plus the targeted workflows below, zero failures, 30.32 s**.

The 32 cases cover 4 viewport sizes × 2 languages × 2 themes × 2 surfaces. Dark cases use normal motion; light cases use the application's reduced-motion setting. This is not a full Cartesian product of both motion modes with every other dimension.

### Meaningful behavior checks

- Every mode name is measured for clipping and actual pointer reachability; each action is checked for viewport containment and overflow.
- A selected image mode, prompt, real attached image role, options, model identity, price text, and active video job remain byte-for-byte equal through 720 → 1280 → 1440 → 1920 → 720 resizing. The focused mode button remains the same DOM element.
- Home selects the first mode, End selects the last, and Left/Right wrap. There is exactly one tab stop and every tab has a valid panel target. Enter keeps activation on the focused mode.
- Tab enters the existing first focusable composer control. With the retained image attachment that control is **Убрать материал**. Shift+Tab returns to the selected mode.
- During the existing quote debounce, the Generate button stays visible and disabled. After the local quote resolves it is enabled, pointer-reachable and shows `0.04`.
- A failed video result displays its error and a visible keyboard-focusable Retry in compact Results. The test does not activate Retry.
- Voice with an existing take and an active run keeps exactly one status and a reachable Cancel at 720 × 600, 1920 × 1080, and 720 × 320. Cancel focus stays on the same element through resizing. Results retain over 80 px of scrolling room.
- Clicking the production Cancel control dispatches the fixture cancellation exactly once. Compact Results remains selected, and its idle footer hides as accepted in 118.
- A long invalid Voice draft at 720 × 320 grows its textarea to 288 px while the disabled action stays visible at y=276–312. The prompt retains `aria-invalid="true"`.

### Existing targeted tests

`tool-layout.test.tsx` and `studio-ai-redesign.test.tsx`: **23 passed, 0 failed, 196 expectations**, 1.467 s.

Scoped ESLint comparison of the three touched production TSX files adds **zero diagnostics**. The baseline already has 20 errors and 5 warnings across those files; this is a no-regression comparison, not a claim that the files lint clean. The comparison keeps rule, severity, diagnostic prose, exact source line and column, while ignoring embedded shifted source locations in existing React compiler diagnostics.

`git diff --check` passed before the source commit.

### Fixture refinements made while testing

Early checks were corrected to respect the existing 600 ms quote debounce, the intentional pointer behavior of disabled buttons, and the real Tab order through attached-material controls. Those changes affected only the test harness. Final production source matches the bytes used for the passing final screenshots and browser run.

## Evidence

[Source and file-hash receipt](evidence/dept08-ai-layout-120/receipt.json) records the committed source and the exact screenshot/test hashes. The final browser result records the baseline HEAD because the after run preceded the production commit; the receipt verifies that all four tested source files match the committed blobs.

- [Before measurements](evidence/dept08-ai-layout-120/before/results.json)
- [After measurements and behavior](evidence/dept08-ai-layout-120/after/results.json)
- [Before browser log](evidence/dept08-ai-layout-120/before/browser.log)
- [After browser log](evidence/dept08-ai-layout-120/after/browser.log)
- [Targeted test log](evidence/dept08-ai-layout-120/targeted-tests.log)
- [Lint comparison](evidence/dept08-ai-layout-120/lint-comparison.json)

### Comparable screenshots

| Surface | Before | Candidate after |
| --- | --- | --- |
| AI video, 720 RU dark | [PNG](evidence/dept08-ai-layout-120/before/screenshots/before-ai-video-720x600-ru-dark.png) | [PNG](evidence/dept08-ai-layout-120/after/screenshots/after-ai-video-720x600-ru-dark.png) |
| Voice, 1440 RU dark | [PNG](evidence/dept08-ai-layout-120/before/screenshots/before-voice-audio-1440x900-ru-dark.png) | [PNG](evidence/dept08-ai-layout-120/after/screenshots/after-voice-audio-1440x900-ru-dark.png) |
| Voice, 1920 RU dark | [PNG](evidence/dept08-ai-layout-120/before/screenshots/before-voice-audio-1920x1080-ru-dark.png) | [PNG](evidence/dept08-ai-layout-120/after/screenshots/after-voice-audio-1920x1080-ru-dark.png) |

There are 12 matching matrix screenshots in each phase and four additional after-state screenshots: pricing pending, failed video Results, active Voice Results, and short-window Voice validation.

## Reproduction

From the worktree root, with Node/Bun and the frozen dependencies available:

```sh
GAZIYAV_LAYOUT_PHASE=after \
GAZIYAV_EXPECT_COMMIT=a0c9d66ffe3820885f9cba1fb2c0cbd04071fb43 \
GAZIYAV_QA_EVIDENCE=/tmp/gaziyav-ai-layout120-recheck \
bun apps/web/scripts/regressions/ai-layout120/run.mjs
```

Use the current checkout's exact HEAD in `GAZIYAV_EXPECT_COMMIT` if tests/docs or integration commits are present. For baseline comparison, run the same harness against a worktree at `b637cb9` with `GAZIYAV_REPO_ROOT` pointing to that worktree and `GAZIYAV_LAYOUT_PHASE=before`.

```sh
cd apps/web
bun test src/generate/components/__tests__/tool-layout.test.tsx \
  src/cloud/components/__tests__/studio-ai-redesign.test.tsx
```

## Scope limits

This is actual-component browser evidence inside the agreed Dept02/04 host, not native120 acceptance. It does not prove native-window chrome, installed-app behavior, backend generation, completed paid output, all model-catalog densities, every UI scale, or every language. The full eight-mode WaveSpeed catalog was the specific clipping regression under review. No full TypeScript check, application build, native build, version change, installation or push was performed by this department. Root remains responsible for integrated gates and native verification.
