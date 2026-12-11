# Department 08 — Export and background-task access, release 119

Date: 2026-12-11

## Scope and decision

Baseline: `d0a53703da30f60eda878b2498c3c8bc803dc275`. Source and regression-test commit: `c2c9365108339ed90305819a625b8ce2711568f7`. Worktree: `/Users/comp/Development/gaziyav-review-117/export-next`, branch `dev/chatgpt-119-export`.

Selected one confirmed issue: the Background tasks popup clipped lower jobs and their Cancel/Retry controls in short windows. The production fix changes three class declarations in **`apps/web/src/jobs/components/jobs-chip.tsx`**.

The accepted release-116 browser-download state fix is preserved. Export producers, save/retry ownership, progress percentages, stage classification, native delivery, global CSS, and shared component primitives are unchanged.

## Inventory

| Area | Finding |
| --- | --- |
| Export status model, `export/stage.ts` | Browser handoff remains “Download started”; only explicit verified completion permits successful-verification styling |
| Save/result UI, `components/editor/export-button.tsx` | Save-dialog wait, failed save, verification, inconclusive result, cancellation and verified result retain their separate states and actions |
| Export dialog layout | Existing body/footer regression tests pass; this patch does not change the dialog |
| Job store/progress | Existing monotonic progress and aggregate/placeholder checks pass |
| Background tasks popup | Confirmed lower controls are outside the clipped visible popup even after scrolling the list |
| Motion | Existing popup entry/exit and reduced-motion behavior are retained; this fix adds no animation, timer, observer, or playback subscription |

## D08-119-01 — Lower task controls clipped in short windows

### Before

The real `JobsChip` mounts a Radix popup with a maximum height derived from the available viewport. Its task list separately allows 384px of height. The popup used `overflow-hidden` without a flex layout, so clamping the popup did not shrink the inner list.

In a 512×240 viewport, the popup was 188px high and ended at y=232, while the task list was 384px high and ended at y=467. Scrolling that list to its maximum moved it only 11px. The final Cancel button stayed at y=411–435, outside the visible popup.

A real CDP pointer click at that button's center invoked the synthetic cancel callback **zero times** and left the job in the real job store. The same clipped state reproduced at 360×240 and 512×320; the 1024×768 control case fit.

### Change

- The popup is a flex column within Radix's existing viewport height limit.
- The header does not shrink.
- The inner task list can shrink to the remaining space and scroll there, keeping its existing 384px maximum in taller windows.

This keeps the current visual design, status colors, compact rows, long-filename truncation, focus cues, and motion. It fixes the scroll geometry without adding runtime work.

### After

| Viewport | Popup height | Inner list behavior | Final Cancel |
| --- | ---: | --- | --- |
| 512×240 | 188px | Shrinks to approximately 148px and scrolls internally | Visible and hittable |
| 360×240, Russian and in-app reduced motion | 188px | Same bounded scrolling; no popup animation | Visible and hittable |
| 512×320 | 268px | Shrinks to approximately 228px | Visible and hittable |
| 1024×768 | Approximately 424px | Retains the existing 384px maximum | Visible and hittable |

The actual pointer click now calls Cancel once and removes the intended synthetic job from the store. Keyboard Enter invokes Retry once. Escape from the persistent header closes the popup and returns focus to the Background tasks trigger after its existing short exit transition.

The before/after 512×240 screenshots were inspected visually. Before, the list is cut off after its first few rows; after, scrolling reaches the failed and running jobs with their action buttons while the header remains visible.

## Verification

The browser fixture uses the actual `JobsChip`, `JobObjectRow`, job store, popover, icons, i18n, and compiled application CSS. Its seven synthetic jobs include measured export progress, a browser download handoff, explicit verified completion, verification in progress, inconclusive verification, and failure; filenames are deliberately long. Native/provider connections are disabled.

| Check | Result |
| --- | --- |
| New browser regression against unchanged baseline | Expected failure: lower Cancel remains clipped and pointer callback is not invoked |
| New browser regression against fix | **1 pass, 0 fail, 33 assertions** |
| Release-116 browser download truthfulness suite | Pass in English and Russian |
| Existing job-progress and export-dialog layout suites | Pass |
| Related suites combined | **14 pass, 0 fail, 128 assertions** |
| `git diff --check` | Pass |

Total fixed-code checks: **15 tests, 161 assertions, no failures**.

The browser test verifies task-list bounds, header separation, final-control visibility and hit testing, absence of horizontal overflow with long filenames, actual Cancel input, keyboard Retry, Escape/focus restoration, in-app reduced-motion animation suppression, and zero runtime errors.

## Evidence and reproduction

Evidence is in [evidence/dept08-export-119](evidence/dept08-export-119):

- `before-compact.png` and `after-compact.png`.
- `before-layout.json` and `after-layout.json`.
- `before-browser.log`, `after-browser.log`, `related-tests.log`.
- `browser-receipt.json` records baseline identity and exit codes.

From `apps/web` with frozen release-117 dependencies:

```sh
ACTIVITY_119_EVIDENCE=/tmp/gaziyav-activity-119 \
ACTIVITY_119_PHASE=after \
bun test src/jobs/__tests__/activity-compact-119.test.ts

bun test src/export/__tests__/browser-download-state.test.ts \
  src/jobs/__tests__/progress.test.ts \
  src/export/__tests__/render-dialog-layout.test.ts
```

The tests depend on Department 05's already accepted additive browser helper, original commit `4a253743cd0c4dfbaeb72fc5675d3399cdf7a482`. It was reused in this worktree as `b0c44f9`; it is not a second production change and need not be integrated twice.

For the before comparison in a disposable worktree, restore only `jobs/components/jobs-chip.tsx` from the baseline and retain the new fixture/test. The test saves the clipping/cancel evidence before attempting any keyboard operation dependent on the popup remaining open.

## Limits and handoff

This is a browser/component check with synthetic jobs, not a native encoding or delivery test. It proves action reachability and callback dispatch; it does not prove provider cancellation completion, real file verification, or save-dialog behavior. The accepted producer/state suites cover their existing contracts separately.

No native build, full typecheck, paid API, real profile, version change, install, deployment, or push was performed. Native integration and release ownership remain with root.
