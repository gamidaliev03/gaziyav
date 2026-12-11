# Independent peer review: JobsChip compact popup, release 119

## Verdict

**PASS — no blocker found in the reviewed change.** The constrained popup keeps its header fixed and the scrollable job list inside the available height. The final Cancel and Retry controls remain reachable by pointer and keyboard, including while the live queue changes. No production source edits were required by this review.

Reviewed production commit: `c2c9365108339ed90305819a625b8ce2711568f7`.

Reviewed author tests and documentation: `04a43b5e7ccb9cb580d5f2733967028daefb6151`.

Independent worktree: `/Users/comp/Development/gaziyav-review-117/review-jobs-119`, branch `dev/chatgpt-119-peer-jobs`, created at the author documentation commit. This handoff adds only the independent test, this report and evidence.

## Source assessment

The production patch changes three class declarations in `jobs/components/jobs-chip.tsx`: the popup becomes a flex column, the header cannot shrink, and the list can shrink within the popup using `min-h-0 flex-1`. The existing list maximum height remains in place.

The shared popover already limits its height to the available viewport space. The change lets that limit constrain the actual scroll area. Job identifiers, row keys, store mutations, Cancel and Retry callbacks, result badges, progress calculation and export producers are unchanged.

The author's report documents a baseline counterexample at a 512 × 240 viewport: the last Cancel button remained below the clipped popup after scrolling, and the pointer callback count was zero. **This peer review did not independently replay the old source baseline.** It exercised the fixed production source with a separate, larger queue and different interaction counterexamples.

## Independent fixture and method

The new test is `apps/web/src/jobs/__tests__/activity-peer-119.test.ts`. It mounts the actual production JobsChip, job rows, shared Popover, buttons, icons, translations and Zustand job store in headless Chromium. It compiles production globals/Tailwind and also loads the complete skin CSS, theme CSS and generated default theme variables.

Only the producer/native boundary stubs are reused from the author's fixture. The peer fixture has its own 18-job queue, UI mounting, measurements and action assertions. Each job callback records its own identifier, so a neighboring job receiving Cancel or Retry cannot satisfy the test.

The queue includes browser download handoff, verified output, verification in progress, inconclusive verification, a failed neighboring job, twelve measured running jobs, and a final running or failed target. Long Cyrillic filenames are used. The actual job store adds two jobs, removes one middle job and updates another while focus is on the final target.

The tests use CDP pointer events, actual Tab traversal and Enter/Escape key events. Pointer clicks first confirm that the button center passes `elementFromPoint`. Scroll containment, fixed header geometry, visible target bounds and focus identity are asserted separately.

## Layout and interaction results

All measurements below come from the independent fixed-source run. List heights are rounded to the nearest CSS pixel. The header's top and bottom coordinates remained unchanged between the top and bottom of the list in every case.

| Viewport | Language / appearance | Root font | Popup height | List height | Last action after scrolling |
| --- | --- | --- | ---: | ---: | --- |
| 320 × 240 | Russian / dark | 16 px | 188 px | 148 px | Inside the list and pointer hittable |
| 360 × 220 | English / light | 16 px | 168 px | 128 px | Inside the list and pointer hittable |
| 320 × 240 | Russian / light | 20 px | 182 px | 137 px | Inside the list and pointer hittable |
| 720 × 600 | English / dark | 16 px | 424 px | 384 px | Inside the list and pointer hittable |

The 20 px root-font case is a 125% root-font stress scenario, not a claim about native display zoom. None of the measured popups had horizontal overflow.

At 320 × 240, actual pointer clicks on the final Cancel and final Retry invoked only `target-last`. The adjacent running and failed jobs remained present. The Clear finished header action removed finished rows and left all running jobs intact; it then disappeared when no finished rows remained.

For both final Cancel and final Retry, real Tab traversal reached the target with a visible focus indication. While that target remained focused, two jobs were added at the front, a different job was removed, and another progress value changed. The focused element still belonged to `target-last`, its center remained hittable, and the header stayed fixed. Enter invoked the target callback exactly once, without invoking the neighboring jobs.

Escape was sent immediately after the focused target removed itself, without manually refocusing another element. The popup closed and focus returned to the Jobs chip. The test waits for the existing exit animation before checking DOM removal. Removing all jobs while the popup remained open produced the actual Russian empty state, “Ничего не выполняется”.

No window error or unhandled rejection was observed in the sampled states.

## Release 116 state semantics retained

The test inspects the actual rendered row attributes and badges:

| Job condition | Observed production row behavior |
| --- | --- |
| Browser download started, written but unchecked | Primary tone, download badge, no verified badge and no displayed 100% |
| Explicitly verified output | Done tone and verified completion badge |
| Verification in progress | Caution tone, verifying indicator and no displayed 100% |
| Verification inconclusive | Caution tone and Retry; no verified completion badge |
| Failed export | Error tone and Retry |
| Measured running export | Primary tone and 38% |

The inconclusive verification Retry also exercises the existing special case: its callback sees the same row still present, updates that row to verifying, and keeps its identifier. In contrast, ordinary failed-job Retry removes that failed row before invoking its callback. Both behaviors passed.

The existing browser-download/result-state, progress and render-dialog-layout tests were included in the bounded regression run.

## Verification

Final bounded run: **17 tests passed, 0 failed, 255 assertions across 5 files in 11.11 seconds.** This consists of the two independent peer tests, the author's compact-popup regression, and fourteen existing export/progress/layout tests. The tests did execute in Chromium; they were not skipped.

Targeted ESLint on the new peer test passed with no output. Prettier reported no remaining formatting changes. No full build or full TypeScript gate was run by this peer reviewer; those remain with the root release process.

Run from `apps/web`:

```sh
JOBS_PEER_119_EVIDENCE=/absolute/path/to/evidence \
  /Users/comp/Development/gaziyav-agy-lab/bin/bun test \
  src/jobs/__tests__/activity-peer-119.test.ts \
  src/jobs/__tests__/activity-compact-119.test.ts \
  src/export/__tests__/browser-download-state.test.ts \
  src/jobs/__tests__/progress.test.ts \
  src/export/__tests__/render-dialog-layout.test.ts
```

The shared browser harness locates the installed headless Chromium. The evidence environment uses the frozen release-117 dependency symlinks.

## Visual evidence

Russian light appearance at 320 × 240 with a 20 px root font, after scrolling to the final Cancel:

![Constrained Russian popup with larger root font and reachable final Cancel](evidence/peer-jobs-119/peer-320x240-ru-20.png)

Russian dark appearance at 320 × 240, with keyboard focus retained on final Retry after queue additions and removal:

![Keyboard focus on final Retry after live queue changes](evidence/peer-jobs-119/peer-live-queue-retry.png)

Raw geometry, action-state samples, screenshots, regression output, targeted lint output and a SHA-256 receipt are in [evidence/peer-jobs-119](evidence/peer-jobs-119/).

## Scope and limits

This review verifies production React, production CSS, the actual job store and actual controls using controlled job inputs. It does not prove native worker termination, external-provider cancellation, real filesystem verification or export throughput. It does not use a native user profile, open a user project, call a paid API, install a build or push changes. Those operations were outside this peer task.

No new motion is introduced by the reviewed production patch. The peer fixture uses the existing in-app reduced-motion setting; this report does not claim a separate native or OS motion audit.

The reviewed change is small, coherent and preserves the tested result and progress meanings while fixing containment. No source change is requested.
