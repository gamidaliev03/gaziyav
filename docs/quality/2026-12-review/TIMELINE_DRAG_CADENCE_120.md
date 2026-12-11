# Timeline active-drag preview cadence — 120

## Result and exact source

A controlled burst of 24 active mouse events used to perform 24 full snap/drop/view passes before the next frame. The patched actual controller performs one pass at the latest pointer position. Geometry and scene reads fall from 72 to 3 in that burst; the complete final serialized drag view, including eight landing spots, is identical before and after.

Source + test commit: **`a57fde4838cbf905c2fb8153f078f5a2f9565436`**, branch `dev/chatgpt-120-timeline-response`, worktree `/Users/comp/Development/gaziyav-review-117/ai-lifetime120`. Root integrated this as `7de68c2` and froze candidate120 at `da694ee359e05199fda0eeef4c87941fb55d4c9d` for its exact-source gates. This report does not claim those integration or native gates have completed.

The worktree retained the accepted AutoLyrics ancestry to avoid checkout I/O during the user's responsiveness investigation. Both owned production files matched integration120 `676fa394a270448aceec4447bfc537909c33f2e4` byte-for-byte before the Timeline edit. Root needs only the new Timeline commit; no earlier work is part of this patch.

Production ownership is limited to:

- `apps/web/src/timeline/controllers/element-interaction-controller.ts`
- `apps/web/src/timeline/hooks/element/use-element-interaction.ts`

The production diff is 71 insertions and 8 deletions. Snap, group placement, drop-target algorithms, selection manager, clip rendering, theme, native app and release tooling are unchanged. The additional owned files are the bounded regression and its README under `apps/web/scripts/regressions/timeline-preview-burst/`.

## Confirmed baseline

The probe imports the real controller, real Core managers, the repository's real WASM bindings, snap/drop/group-move logic and the actual move/duplicate commands. It controls the event target, animation-frame queue and viewport geometry. Wrappers count calls to real methods; they do not substitute the algorithms.

The baseline uses 512 synthetic image clips, eight selected clips and 24 active mouse moves before any frame is released. The initial threshold crossing is outside the counted burst. The mouse advances by 0.08 px each event; the probe checks that the latest position is retained.

| Work within the measured burst | Before | After, before frame | After, one frame flushed |
| --- | ---: | ---: | ---: |
| Active drag calculations | 24 | 0 | 1 |
| Snap calculations | 24 | 0 | 1 |
| Drop/group-placement calculations | 24 | 0 | 1 |
| View rebuilds | 24 | 0 | 1 |
| Controller subscriber notifications | 24 | 0 | 1 |
| Geometry reads | 72 | 0 | 3 |
| Scene reads | 72 | 0 | 3 |
| Queued animation frames | 0 | 1 | 0 |

This establishes redundant work at input-event frequency. It does not establish that this path alone caused the user's reported lag, nor does it measure native FPS or input-to-paint latency.

The original nine-case baseline returned **8 PASS / 1 expected cadence failure / 39 assertions**, Bun-reported 1,294 ms. The failure expected zero immediate active calculations and observed 24. The remaining controls passed. The final fixture adds four lifetime cases and stronger modifier/cleanup/network assertions; the report does not describe the baseline as a run of the final thirteen-case fixture.

## Change and preserved behavior

`handleMouseMove` still crosses the drag threshold synchronously. Once dragging, it retains only the latest pointer coordinates and schedules at most one pending animation-frame callback. The callback runs the same `updateActiveDrag` pipeline as before. There is no change to snap tie ordering, group resolution or destination selection.

Release cancels the pending callback and recalculates from the release coordinates and fresh viewport before commit. It does this even when coordinates match the last displayed position: edge auto-scroll dispatches synthetic mouse moves at unchanged pointer coordinates after changing `scrollLeft`. An equality shortcut would lose that movement.

An Alt change flushes the latest pending position synchronously using the current copy state. With no pending pointer, the existing immediate replan stays in place. Cancel, destruction and Escape clear pending work; no queued callback can commit after them. Mouse-down, click threshold and anchor selection behavior remain synchronous.

The production hook supplies project ID, project session revision and scene ID, plus transient manager subscriptions. The controller captures these at activation and cancels when any changes. Synchronous notification prevents A → B → A from reviving a gesture before its deferred callback runs. Same-context track notifications are ignored. The subscriptions exist only for the active press/gesture and are removed with its document listeners. Pure controller adapters that have no editor lifetime may omit this optional dependency; the production hook always supplies it. There is no test-environment scheduling fallback.

The lifetime guard is required to make deferred work safe. This task does not claim a separately reproduced pre-existing project-switch data-loss defect in the old synchronous controller.

## Validation

Final new probe: **13/13 PASS, 86 reported assertions**, Bun 1.2.18, 826 ms reported test time / 0.852 s wrapper wall time. The existing `src/timeline/group-move/__tests__/group-drag.test.ts` ran in a **separate fresh Bun process**: **13/13 PASS, 45 reported assertions**, 819 ms reported test time / 0.844 s wall time. Its fixture and assertions were not edited, and it could not inherit the new probe's fake document or frame queue.

The new cases cover:

1. Synchronous threshold crossing and anchor selection.
2. Twenty-four events coalesced into one latest-position preview.
3. Release before the frame, one actual commit at the release position, and exact original tracks restored by Undo.
4. Same-coordinate auto-scroll recalculated on the next frame.
5. Same-coordinate auto-scroll followed by release before the pending frame.
6. Alt press and release while a latest pointer sample is pending.
7. Cancel, destruction and Escape: no queued frame, no late commit, unchanged tracks.
8. Same-context track notifications preserve the active gesture.
9. Real scene A → B → A cancellation.
10. Real project A → B → A cancellation.
11. Real same-ID project reopen through `loadProject` cancels the gesture, with zero document listeners, zero lifetime subscriptions and no remaining frame.

Every fixture uses an isolated synthetic project. Autosave is stopped. The reopen case replaces only persistence/media boundaries with in-memory stubs; real `loadProject`/`openProject`, scene clearing and manager notifications run. A process-local fail-closed `fetch` override is installed before imports and restored afterward. Final evidence records **zero attempted fetches**. No browser, provider request, native profile, real project or server was used.

The final frame, document listener and project/scene subscription counts are asserted on termination. Tool PIDs 35798, 36167 and 36333 finished; a subsequent `ps -p` check returned no matching process. No listener port was created. All bounded runtime checks were coordinated with root and used `nice -n 15`. `git diff --check` passed before commit.

### Intermediate fixture correction

The first expanded combined run returned 25 PASS / 1 FAIL. Its failing test incorrectly treated `setActiveProject({ project: sameID })` as a project reopen. `ProjectManager.setActiveProject` deliberately keeps the same session for updates within a project; actual `loadProject` increments the session on open, including the same ID. The test was corrected to call that real path, preserving its cancellation and cleanup assertions. The production diff did not change. The failed fixture log, report and execution receipt are retained under `fixture-error.*`; this was not a product failure.

### Source check of visual scheduling

`TimelineTrackRows`, `ElementMoveLanding` and `ElementDragLine` subscribe through `useSyncExternalStore`. `TimelineElement` and `LiteClip` set the dragged wrapper transform directly from the published view in React render; `MoveLanding` sets its position directly. None adds another animation-frame callback for the pointer position.

Selected keyframe indicators can rerender with the wrapper. The ordinary media inner body remains memoized independently of the dragged start position. Waveform/filmstrip draw batching still serves its existing zoom, scroll, trim, resize and committed clip-move triggers; the wrapper's drag transform itself does not schedule that extra canvas/SVG frame. This is source-path evidence. Actual paint timing, moving media appearance at viewport boundaries and native responsiveness remain acceptance items for root; no FPS improvement is claimed here.

## Reproduction and integration gate

See `apps/web/scripts/regressions/timeline-preview-burst/README.md` for the commands. The new probe lives outside `src`; a gate that only enumerates `src/**/__tests__` must include it explicitly. Run it and the legacy group-drag fixture in separate processes.

To reproduce only the baseline cadence failure with the final probe, point `GAZIYAV_TEST_SOURCE_ROOT` to an unchanged baseline checkout and filter the test name to `24 active moves within one frame`. Use an isolated approved runtime window; no app or project needs to be open.

Root owns complete type/lint/regression gates and native acceptance. Recommended native checks on a synthetic project are a multi-clip move with Undo, quick release before the next frame, edge auto-scroll while holding the pointer still, Alt press/release during movement, and Escape with a pending movement. Confirm that the floating clips and dashed landing contour agree with the committed positions.

## Evidence

Portable raw artifacts are in `docs/quality/2026-12-review/evidence/timeline-preview-burst-120/`:

- `before.json` / `before.log`: original nine-case baseline and observed cadence failure.
- `after.json` / `after.log`: final guarded thirteen-case probe.
- `legacy-separate.log`: unchanged legacy fixture in a separate process.
- `run-receipts.json`: commands, working directories, elapsed time and CPU usage for corrected runs.
- `fixture-error.json`, `fixture-error.log`, `fixture-error-receipt.json`: disclosed invalid reopen fixture and its result.
- `receipt.json`: exact source commit, source/probe/artifact hashes, outcome counts and limits.

Final controller SHA-256: `28c1e5bb8970616412a9b9e47b79d2753f5537a68646ee3e47b8eb2f7ad47c42`.

Final hook SHA-256: `9befa919d8d0fca9b76dc3adf3b8a0eaa0d3e344b9459240f4c787746831c81b`.

Final probe SHA-256: `7c74c9f96dcdcc5abff2cb4ed7e53666c2e72ec82c9696918433f1d1936fbe49`.

Independent Dept07 source review is being delivered separately to root; this author report does not substitute for that review or claim an independent runtime rerun.
