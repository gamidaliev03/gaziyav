# Independent peer review — Foundation 120

## Verdict

**PASS for the reviewed shared-component scope. No production edit requested.**

Reviewed production: `2013db7a271640a7dd3ef7454fa90309f41ab066`.
Author evidence: `95ab07683fb78474d744c61ef0c9c9398227c2f8`.
Baseline: `b637cb9774fb036fb79e0f6da2ec1dcb9af77248`.

Reviewer worktree: `/Users/comp/Development/gaziyav-review-117/review-foundation120`; branch: `dev/chatgpt-120-peer-foundation`.

The source diff is limited to Button, ToolWindow and themes.css. I reviewed the actual cascade against globals.css, skin.css and the theme engine. The Button marker is additive, the existing raw-button fallback remains, custom AI fills are excluded, and the existing ToolWindow active state is only exposed as an attribute. No event, geometry, timer, store or editor parameter changed. The existing timeline active-transform exemption remains in force.

## Independent runtime evidence

The reviewer wrote `apps/web/src/components/ui/__tests__/foundation-peer-120.test.ts`. It uses the shared headless transport but a separate fixture and assertions. It renders real Button, ToolWindow, Dialog, Progress, Tooltip and icons with production globals/Tailwind, skin.css, themes.css and theme-engine output. The existing test harness stubs only native display/chat boundaries.

The corrected final run passed **1 bounded workflow test, 397 assertions, 0 failures**, in **9.77 s**. It performs 16 computed-style combinations and then real keyboard/pointer/window workflows in one isolated browser. The final runtime has no captured page or unhandled-rejection errors. No application build, full TypeScript run, native launch, provider call, installation or push was performed.

### Counterexamples deliberately tested

The matrix uses custom **yellow `#ffff00`, black `#000000`, cyan `#00ffff`, and magenta `#ff00ff`**, each in Minimal and Glass, both light and dark: 4 × 2 × 2 = **16 cases**. This extends the author's default/gold samples.

For each case, the test checks responsive `h-auto` primary buttons, nested `.panel` inheritance, raw primary buttons, `asChild` links, destructive actions and custom AI fills. It reads the browser's resolved foreground/background/gradient colors. An independent sRGB calculation checks gradient endpoints and an interpolated midpoint rather than trusting the theme engine's promised token pairs.

| Measurement | Minimum observed |
| --- | ---: |
| Enabled sampled label contrast | **4.5083:1** |
| Primary hover label contrast | **4.5083:1** |
| Keyboard outline against its surrounding panel | **4.5058:1** |
| Sampled window/dialog title contrast | **11.2628:1** |

These are sample measurements, not a guarantee for every palette, surface or user color combination. Disabled labels are not included in the enabled-text contrast minimum.

Real Tab input reaches the responsive primary with a solid 2 px outline, then skips the native-disabled button. Native-disabled and marked aria-disabled primary controls remain flat; the custom AI fill does not gain a primary gradient. Enter on the actual `asChild` anchor invokes its callback exactly once.

Actual pointerdown is recorded while each tested precision control is `:active`. The shared default and outline buttons within `data-timeline-tracks-scroll` have no transform or transition. The raw legacy button also has no transform; its existing theme transition declaration remains, so this review does not claim that all raw controls have `transition: none`.

### Window, focus and motion checks

- The actual ToolWindow enters with the existing `gz-window-in` animation at 180 ms, then has no running animations.
- Deactivation changes the header paint while preserving both the window/header rectangles and the same focused action node.
- A Dialog is opened from inside the ToolWindow. Real Tab reaches its action. The same node retains keyboard focus through live theme, font and viewport changes: **360 × 320 at 125% root font**, then **1024 × 720 at 100%**.
- At the small size, the focused action occupies **x=155.656–323, y=223.195–268.195** inside the 360 × 320 viewport. Its actual Russian label is `Сохранить результат`. No extra scroll/reveal action was needed.
- Escape closes the nested Dialog and returns focus to its connected ToolWindow opener.
- Application reduced motion removes the pressed transform and transitions. Actual determinate Progress changes to `aria-valuenow="64"` with `transition: none` and `0s` duration. Reopening the ToolWindow has no entrance animation, and the settled running-animation list is empty.

The OS reduced-motion rule was reviewed in source and the author's separate OS-media run was inspected (1 pass, 6 assertions). This peer independently reran the application preference; it did not duplicate the OS run or claim native performance measurements.

## Author evidence cross-check

I inspected the author's raw before/after measurements, logs and report. The nine window/header/primary/Cancel comparisons were recomputed from the individual JSON files; their maximum geometry delta is **0 CSS px**. This confirms the authored geometry claim for those sampled states. The existing 45-test focused author run and separate OS run are supporting evidence, distinct from the independent 397-assertion run above.

See [author geometry cross-check](evidence/peer-foundation-120/author-geometry-crosscheck.json), [independent result](evidence/peer-foundation-120/peer-results.json), [summary](evidence/peer-foundation-120/summary.json), and [run log](evidence/peer-foundation-120/browser.log).

## Corrected fixture issue — no product finding

An early peer fixture used `String.raw` for JSX text and rendered Unicode escape sequences literally, artificially expanding Russian labels. That invalid fixture produced a short-dialog clipping report. The report was explicitly retracted before any production change was proposed.

The corrected fixture uses a cooked JSX template and first asserts the exact rendered Russian label. The final screenshots were visually inspected and contain normal Cyrillic text. The clipping claim **does not reproduce** in the corrected live-resize scenario, so there is no follow-up Dialog fix from this review. Earlier screenshots/measurements are excluded from this evidence commit. This was not a native119 minimum-window finding.

## Evidence and reproduction

Only the corrected final run is preserved:

- [Nested Dialog with keyboard focus](evidence/peer-foundation-120/nested-dialog-dark.png)
- [Reduced-motion ToolWindow](evidence/peer-foundation-120/reduced-tool.png)
- [Source and artifact receipt](evidence/peer-foundation-120/receipt.json)

From `apps/web`, with the frozen dependencies and headless Chrome available:

```sh
PEER_FOUNDATION_120_EVIDENCE=/tmp/gaziyav-foundation120-peer-check \
bun test src/components/ui/__tests__/foundation-peer-120.test.ts
```

The receipt records the exact reviewed production blobs and tested fixture/evidence hashes. Production files in the reviewer worktree remain unchanged.

## Scope limits

This validates the shared components and actual precision-editing CSS contract in a local isolated host. It does not render the entire Timeline, prove native frame rate, inspect decoder work, exercise user projects, or replace root's integrated/native acceptance. It does not alter the AI layout work or the author's theme foundation. Root owns native review and installation.
