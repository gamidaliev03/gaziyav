# Dept07 — Shared visual foundation, 1.0.120

## Handoff

Production commit: `2013db7a271640a7dd3ef7454fa90309f41ab066` (`style(ui): refine shared window and button feedback`). Base: `b637cb9774fb036fb79e0f6da2ec1dcb9af77248`.

Worktree: `/Users/comp/Development/gaziyav-review-117/design-foundation120`; branch: `dev/chatgpt-120-design-foundation`.

This change gives the existing common windows a restrained accent header and surface rim, makes responsive primary buttons follow their active theme, and restores a visible keyboard outline. It also repairs the foreground token inherited by buttons inside panels and makes determinate Progress respect the app's reduced-motion setting. It uses existing theme colors, surfaces, icons and motion tokens. It does not change window layout, editor state, providers, paid actions or stored projects.

The production diff is confined to three owned files:

| File | Change |
| --- | --- |
| `apps/web/src/components/ui/button.tsx` | Semantic `data-gz-button` marker; explicit focus-visible outline instead of a shadow-based focus ring; theme-neutral comment. |
| `apps/web/src/components/ui/tool-window.tsx` | Expose the existing active state as `data-tool-window-active`; no new state or event logic. |
| `apps/web/src/themes/themes.css` | Shared surface/header/footer paint, semantic primary-button styling with legacy fallback, foreground inheritance, focus, short entrance and reduced-motion rules. |

`skin.css`, `dialog.tsx`, ToolLayout and studio flows are unchanged. Dialog and WorkspaceWindow already expose the semantic surface/header attributes needed by this layer.

## Verified baseline and resulting behavior

The before run uses the production components and CSS from the base commit. These are computed browser observations, not inferred from class names alone.

| Observation before | Result after | Evidence |
| --- | --- | --- |
| A primary Button reached by Tab had `:focus-visible`, but computed outline style was `none`; its theme shadow was identical to its idle shadow. Theme declarations masked the Tailwind ring. | A solid 2 px theme-ring outline with 2 px offset is independent of the theme's shadow. The sampled button rectangle is unchanged. Secondary buttons retain the same visible keyboard signal. | Five `before/after-buttons-*.json` pairs; actual Tab and Enter assertions. |
| A responsive `h-auto min-h-9` primary Button had no background image or theme shadow while its neighboring fixed-height primary had the theme gradient. | Marked shared primary buttons receive the same active-theme texture at either height. | Same five button pairs, including long RU text. |
| A custom gold primary inside `.panel` inherited white text, giving minimum endpoint contrast 2.1289:1. The engine already selected dark ink, but the panel overrode the foreground token. | Panel foreground tokens inherit the engine's selection. The gold primary uses `rgb(11, 11, 12)` and minimum endpoint contrast is 7.8605:1. | `before/after-buttons-gold-dark.json`, `interaction-metrics.json`. |
| The app's reduced-motion setting left the Progress indicator's transform transition at 0.3 s. | The same visible determinate value updates with no transition; `aria-valuenow` remains 64. | `before/after-reduced-motion.json`. |
| Window headings used the body surface without a distinct shared active accent. | Header track fill, a subdued accent wash and an inset accent rim identify the active window. Inactive ToolWindow loses that accent without moving. | Actual ToolWindow/Dialog/WorkspaceWindow pairs and active/inactive interaction assertions. |

The shared Button marker extends the old selector. It does not replace the legacy height-based primary button/anchor selectors. That matters because existing raw controls must continue to get the current theme rather than falling back to the older skin's amber paint. The marker also still requires `.bg-primary`: custom AI-background buttons keep their custom treatment. Native-disabled buttons and aria-disabled marked primary anchors stay flat.

Primary hover swaps the existing, contrast-checked gradient endpoints. Press uses the existing bottom endpoint. These are static paints; no gradient, shadow or filter animation was added. The explicit focus outline does not depend on either paint. Timeline controls inside `data-timeline-tracks-scroll` keep their precision behavior: actual pointerdown reports `:active`, but transform and transition remain `none`.

Window entrance keeps the existing `gz-dialog-in` and `gz-window-in` names and scale-only behavior. The scoped duration is 180 ms using the existing base token. The global panel token remains 200 ms, avoiding a global motion-contract change. OS and app reduced motion suppress entrance and press movement; app reduced motion additionally suppresses the determinate Progress transition.

## Actual-component verification

Fixture: `apps/web/src/components/ui/__tests__/_foundation-fixture-120.ts`. Tests: `apps/web/src/components/ui/__tests__/foundation-120.test.ts`.

The shared browser harness compiles production globals/Tailwind. The fixture additionally loads full production `skin.css`, `themes.css` and `themeCss` output, plus real Button, Dialog, ToolWindow, WorkspaceWindow, Progress and Hugeicons. It uses synthetic bilingual content and local callback counters. Native display/chat boundaries use the harness's existing stubs; the real common window behavior and CSS execute in isolated headless Chromium.

The button matrix covers Minimal dark/light, Glass dark/light and custom gold dark. It includes static and responsive primaries, secondary, outline, destructive, native-disabled, custom AI background, `asChild` links, an aria-disabled link and a raw legacy primary. A real `asChild` ref still resolves to an anchor, its href remains intact, and Enter calls the intended callback. Pointer tests use CDP mouse input and verify `elementFromPoint` hits before clicking. Keyboard tests use real Tab/Enter/Escape.

| Actual window | Theme | Viewport | Language / CSS root font |
| --- | --- | --- | --- |
| ToolWindow | Minimal dark | 720 × 540 | EN / 16 px |
| ToolWindow | Minimal dark | 320 × 320 | RU / 20 px (125%) |
| ToolWindow | Minimal light | 360 × 320 | RU / 24 px (150%) |
| ToolWindow | Glass dark | 720 × 540 | EN / 16 px |
| ToolWindow | Glass light | 720 × 540 | RU / 16 px |
| Dialog | Minimal dark | 720 × 540 | EN / 16 px |
| Dialog | Minimal light | 360 × 360 | RU / 20 px (125%) |
| Dialog | Glass dark | 720 × 540 | RU / 16 px |
| WorkspaceWindow | Minimal light | 720 × 540 | RU / 16 px |

All nine sampled window/header/primary/Cancel rectangles have a maximum before/after delta of **0 CSS px** (`geometry-comparison.json`). Window content frames remain within the viewport, with no horizontal content overflow. Floating resize handles intentionally extend outside their frame and are excluded from the content-overflow measurement. The background component-gallery page is synthetic; its scrollbar is not evidence of editor-shell behavior.

The action remains keyboard reachable and pointer hittable in every window case. Its callback is checked. Escape closes the correct surface and restores the connected opener. At the wider ToolWindow sizes, deactivate/reactivate changes only header paint; maximize then restore returns the exact original rectangle and does not replay entrance. Existing drag and Dialog focus-restoration regressions run alongside this fixture.

Sampled primary endpoint contrast is 4.5085:1 for Minimal/Glass dark, 4.6432:1 for Minimal/Glass light, and 7.8605:1 for custom gold dark. Destructive text contrast ranges from 5.4647:1 to 10.3438:1 in those cases. Existing theme contrast/surface tests also pass. These are measured samples, not a claim about every possible user color combination or all product screens.

After each bounded settling interval, sampled `document.getAnimations()` running lists are empty. Normal Dialog entry is measured at 180 ms. App reduced-motion and a separate Chromium OS-media-preference run keep controls and progress visible without entrance or pressed transforms. This establishes the sampled CSS motion behavior; it is not native frame-rate or decoder-throughput evidence.

## Results and reproduction

| Run | Result | Log |
| --- | --- | --- |
| Base production components, before mode | 3 pass, 1 OS-only skip, 0 fail; 253 assertions | `before.log` |
| Final normal browser fixture plus focused existing drag/focus/theme gates | 45 pass, 1 OS-only skip, 0 fail; 1,452 assertions across 6 files | `regression.log` |
| OS reduced-motion browser mode | 1 pass, 3 normal-mode skips, 0 fail; 6 assertions | `os-reduced.log` |
| Targeted ESLint (Button and both new fixture/test files) | Exit 0 | `lint.log` |
| Git whitespace check | Clean | Receipt |

No full build or full TypeScript run was started by this task. The OS run uses Chromium's `--force-prefers-reduced-motion`; no Mac accessibility preference was changed.

From `apps/web`, with the existing frozen dependencies available:

```sh
FOUNDATION120_EVIDENCE=/absolute/evidence/path bun test \
  src/components/ui/__tests__/foundation-120.test.ts \
  src/components/ui/__tests__/tool-window-drag.test.ts \
  src/components/ui/__tests__/dialog-focus.test.ts \
  src/themes/__tests__/d1-system.test.ts \
  src/themes/__tests__/surfaces.test.ts \
  src/themes/__tests__/themes.test.ts
```

For the baseline, use the same fixture/test files in a disposable checkout of the base commit and set `FOUNDATION120_PHASE=before`. For the OS run, point `CHROME_EXECUTABLE` to a wrapper that executes the installed headless Chrome with `--force-prefers-reduced-motion`, and set `FOUNDATION120_OS_REDUCED=1`. The actual run used Bun 1.2.18 and Chrome headless shell 159.0.8154.59. The evidence receipt records source/test hashes and artifact hashes.

## Representative before / after

All after images include the foreground-inheritance repair. These are actual component screenshots from the final focused run, not an installed 1.0.120 release.

### ToolWindow — Minimal dark

![Before: actual ToolWindow, Minimal dark](evidence/dept07-foundation-120/before-tool-minimal-dark-720-16.png)

![After: actual ToolWindow, Minimal dark](evidence/dept07-foundation-120/after-tool-minimal-dark-720-16.png)

### Dialog — narrow RU, Minimal light, 125% root font

![Before: actual narrow Dialog](evidence/dept07-foundation-120/before-dialog-minimal-light-360-20.png)

![After: actual narrow Dialog](evidence/dept07-foundation-120/after-dialog-minimal-light-360-20.png)

### Custom gold buttons — foreground and focus

![Before: custom gold Button gallery](evidence/dept07-foundation-120/before-buttons-gold-dark.png)

![After: custom gold Button gallery](evidence/dept07-foundation-120/after-buttons-gold-dark.png)

The evidence directory includes the remaining Light/Glass and RU 150% window pairs, all raw computed JSON, geometry/interaction summaries and final logs. Visual inspection included both materials and the compact light RU case. The short Dialog's scroll viewport may clip part of the external outline at its edge; tested focus is visible, the action remains contained and hittable, and no claim is made that every outline pixel is unoccluded in every scroll position.

## Review and boundaries

Dept06 supplied read-only cascade review before implementation, including the legacy-selector fallback, `asChild`, disabled styling, independent focus paint and the unchanged motion-name/global-token contract. Final independent source/UX review is assigned to Dept08 and is separate from this author evidence.

This task does not validate complete editor workflows, media import, saving, exporting, provider calls or native window performance. Synthetic fixture callbacks establish common-component interaction behavior only. It neither changes nor claims validation of the responsive editor shell. No user project, native profile, paid API, install, version bump or push was used.
