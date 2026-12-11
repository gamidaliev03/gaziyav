# Department 05 — Timeline toolbar, release 119

Date: 2026-12-11  
Status: implemented and verified in isolated headless Chromium; native integration review belongs to root.

## Source and scope

- Baseline: `8b2a1414e509fb7f45c34a989df6097576f0f4ce`.
- Additive browser fixture support: `4a253743cd0c4dfbaeb72fc5675d3399cdf7a482`.
- Production fix and regression tests: `ffc062961a3892d5cb043d1d55097c81e2a855bc`.
- Branch: `dev/chatgpt-119-timeline`.
- Worktree: `/Users/comp/Development/gaziyav-review-117/timeline-next`.

The only production file changed is `apps/web/src/timeline/components/timeline-toolbar.tsx`. The change concerns toolbar layout and continuous access to the zoom slider. Editing commands, selection, undo history, zoom calculations, timeline tracks, media, Player, Inspector, and global CSS were not modified.

Root explicitly authorized the backward-compatible test-only additions to `components/ui/__tests__/_browser-harness.ts`: actual CDP pointer clicks, viewport resize, and PNG capture. Browser launch defaults and cleanup remain unchanged.

## D05-119-01 — Essential controls clipped in compact timelines

### Confirmed baseline

The real `TimelineToolbar` was mounted with production button, slider, menu, icon, and theme components. The fixture supplies synthetic editor state: a selected video, an available keyframe curve control, and active recording. It uses an isolated browser profile and does not open or edit a user project.

At 480px panel width, the toolbar required 545px but hid its horizontal scrollbar. The three zoom buttons extended outside the panel; the centers of Zoom out and Zoom in could not be hit. At 360px, Linkage, Mixer, and the zoom controls were also outside the visible panel.

| Panel width | Before scroll width | Before visible result | After scroll width | After toolbar height |
| --- | ---: | --- | ---: | ---: |
| 1440px | 1440px | All controls visible | 1440px | 32px |
| 720px | 720px | Buttons visible; zoom slider hidden | 720px | 32px |
| 480px | 545px | Fit partly clipped; −/+ inaccessible by pointer | 480px | 64px |
| 360px | 545px | Linkage, Mixer, and zoom clipped | 360px | 64px |

The baseline input run confirms a user-visible consequence, independently of CSS class names:

- A real CDP mouse click at the Zoom in button's center in the 480px panel left zoom at 1, because another surface received the click.
- Tabbing through the 360px toolbar partly clipped Auto snapping, then scrolled the hidden container to `scrollLeft=185` to reach the remaining controls.
- At 360px the zoom slider was hidden and could not receive keyboard focus; ArrowRight left zoom unchanged.
- The final regression suite run against the unchanged baseline toolbar failed all three new tests for these observed behaviors.

The original 1260px slider cutoff alone was not treated as a defect. The fix was selected after the overflow and input failures above were reproduced.

### Fix and visual behavior

The toolbar now wraps its edit and mode/zoom groups into compact rows when they no longer fit side by side. It uses the existing 28px targets, icon sizes, active accents, separators, and focus cues. The old hidden horizontal scroll wrapper is removed.

The zoom slider remains mounted and visible. Its rail is 112px normally and 64px in a container at or below 420px. This lets the compact row fit while retaining a useful direct zoom control and preserving its keyboard focus during resize. Wide panels retain the original 32px toolbar height; the verified compact cases use 64px.

The implementation uses CSS layout only. It adds no transition, animation, layout observer, playback subscription, or scrub-time work.

## Verification

| Check | Result |
| --- | --- |
| New real-component browser regressions on baseline | 0 pass, 3 fail; expected failures captured |
| New real-component browser regressions on fix | **3 pass, 0 fail, 82 assertions** |
| Existing D3 editing-surface and zoom suites | **21 pass, 0 fail, 265 assertions** |
| `git diff --check` | Pass |

Total fixed-code checks: **24 tests, 347 assertions, no failures**.

The new tests are in `apps/web/src/timeline/__tests__/toolbar-responsive-119.test.ts`, with synthetic boundaries defined in `_toolbar-fixture-119.ts`. They exercise the actual component instead of a copied toolbar layout.

The new browser cases cover:

1. Bounding rectangles and actual hit targets at 360, 400, 420, 480, 560, 640, 720, 1024, and 1440px. Every visible control stays inside its panel; there is no horizontal overflow. The slider stays visible.
2. Native CDP pointer input at 480px: Zoom in changes 1 → 1.7, Zoom out restores 1, and Zoom to fit invokes its existing action. All 15 enabled controls are reached with Tab at 360px, remain visible, and require no horizontal scrolling.
3. ArrowRight on the zoom slider at 360px, then 360 → 720 → 1440 → 360px width changes. Focus remains on Zoom and the changed value is preserved. In a 512×240 viewport with in-app reduced motion, the actual More menu stays within the viewport and scrolls internally; Escape closes it and restores focus to More.
4. No browser runtime errors during these scenarios.

The existing suites include real EditorCore split, trim, move, Undo/Redo, exact tick preservation, and zoom-window checks. Their pass result provides a scoped regression check; it is not a claim that the entire editor was revalidated.

## Reproduction

Use a disposable worktree with the two source commits above and the frozen release-117 dependencies. From `apps/web`:

```sh
TIMELINE_119_EVIDENCE=/tmp/gaziyav-timeline-119 \
TIMELINE_119_PHASE=after \
bun test src/timeline/__tests__/toolbar-responsive-119.test.ts

bun test \
  src/timeline/__tests__/d3-editing-surfaces.test.ts \
  src/timeline/__tests__/zoom-utils.test.ts \
  src/timeline/__tests__/zoom-ramp.test.ts \
  src/timeline/__tests__/zoom-render-window.test.ts
```

For the baseline comparison, keep the tests and browser helper and restore only `apps/web/src/timeline/components/timeline-toolbar.tsx` from baseline SHA `8b2a1414e509fb7f45c34a989df6097576f0f4ce` in that disposable worktree. Run the same browser suite with `TIMELINE_119_PHASE=before`. Restore the fixed source afterwards. The committed receipt records baseline exit code 1 and fixed exit code 0.

The observed run used Bun 1.2.18 and isolated headless Chromium on the authorized Mac. Screenshots are component fixtures, not screenshots of the native application.

## Evidence

All evidence below is in [evidence/dept05-timeline-119](evidence/dept05-timeline-119):

- [Before, 360px](evidence/dept05-timeline-119/before-360.png) and [after, 360px](evidence/dept05-timeline-119/after-360.png).
- [Before, 480px](evidence/dept05-timeline-119/before-480.png) and [after, 480px](evidence/dept05-timeline-119/after-480.png).
- [After, 720px](evidence/dept05-timeline-119/after-720.png) and [after, 1440px](evidence/dept05-timeline-119/after-1440.png).
- [After, short viewport with More open](evidence/dept05-timeline-119/after-short-more.png).
- `before-layout.json` / `after-layout.json`: all nine widths, every control's geometry and hit result.
- `before-input.json` / `after-input.json`: native pointer zoom and each Tab stop.
- `before-resize.json` / `after-resize.json`: zoom focus/value preservation and actual menu bounds.
- `before-browser.log`, `after-browser.log`, `related-tests.log`, `browser-receipt.json`: execution results and source identity.

The before/after 360px screenshot pair was inspected visually. The fixed toolbar shows every edit and mode/zoom control without clipping, with the existing restrained active-state styling.

## Limits and integration handoff

No native application was launched, installed, versioned, or pushed by Department 05. No paid API was called and no real project or profile was changed.

The fixture deliberately isolates editor/provider state. Its Fit check verifies dispatch to the existing action; the existing zoom tests cover the math separately. It does not prove full native zoom anchoring, native VoiceOver behavior, every language/theme, every enlarged-font setting, or widths below 360px.

Root should verify the integrated native timeline at normal and compact widths, including active recording and a selected keyframe curve. The material tradeoff is that a compact toolbar now uses a second 32px row to keep its controls accessible; the timeline track area consequently has 32px less vertical space at those widths. Playback and drag performance have not been separately profiled in this department, although this patch adds no work to those paths.
