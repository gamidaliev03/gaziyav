# Independent peer review — Timeline drag cadence 120

Reviewer: Dept07. Date: 2026-12-11.

## Verdict

**PASS for source review and independent comparison of the completed author evidence. No production blocker found.** This reviewer ran no Bun test/build, browser, native app, or performance probe. The runtime results below belong to Dept06; source analysis, committed-source hash verification, and comparison of the saved outputs are independent.

- Reviewed source/test commit: **a57fde4838cbf905c2fb8153f078f5a2f9565436**.
- Author evidence commit: **11a4b441413521a742be7e0fe580e8f0cffccd7e**.
- Recorded baseline: `676fa394a270448aceec4447bfc537909c33f2e4`.
- Production scope: `apps/web/src/timeline/controllers/element-interaction-controller.ts` and `apps/web/src/timeline/hooks/element/use-element-interaction.ts`.

The patch replaces immediate recalculation for every active mousemove with one queued latest pointer sample. Threshold crossing remains synchronous. Alt transitions flush the pending sample immediately, and mouseup recomputes from its own coordinates and the current viewport before committing. Direct project/scene subscriptions cancel a gesture when its project, editor session, or scene changes.

## Source assessment

Read the exact committed production diff and the full relevant controller/hook paths, real manager subscriptions and preview disposal, project replacement/scene switching, the existing edge-auto-scroll hook, and the new fixture. No production edits requested.

| Concern | Assessment |
| --- | --- |
| Threshold and click selection | The pending branch still calls `beginDragFromPending` immediately. A pending press is still finished as a click on release; the new frame queue is used only after a drag has begun. The existing anchor-selection and click-suppression code is unchanged. |
| One queued preview | Active moves overwrite `pendingPreview`. A frame is requested only while `previewFrame` is null. The callback clears its handle, then consumes and clears the pending sample before invoking the existing calculation. It has no unconditional rescheduling or idle animation loop. |
| Current geometry | Coordinates are not treated as an equality key. The existing edge-auto-scroll hook changes scrollLeft and dispatches the same coordinates; the next calculation reads the current viewport. Mouseup always recalculates an active drag, so release cannot commit the last displayed position when scrolling has continued. |
| Alt press/release | The existing live Alt state is consulted. A changed copy state flushes the latest pending point synchronously and cancels its frame; without a pending point, the existing stationary-pointer replan remains. Mouseup retains its final modifier check. |
| Context lifetime | The hook supplies live project ID, session revision, and scene ID. Both manager subscriptions are installed for the gesture and removed on finish/cancel/destroy. Ordinary notifications with the same three values do not cancel. Scene/project round trips cannot restore an already cancelled gesture. |
| Actual same-ID reopen | `ProjectManager.loadProject` ultimately clears scenes, increments sessionRevision and publishes the replacement. The context subscription observes actual state replacement; it is not an assertion that a drag is cancelled at the start of an asynchronous storage request while the original project remains active. The corrected fixture calls this real load path. |
| Cleanup | `deactivate` clears the pending point/frame and both context subscriptions, then removes the four existing document listeners and canceller. `activate` also clears previous frame/subscription state. Hook unmount retains `controller.destroy()`. |
| Placement and Undo | The snap/drop/group calculations, movement commands, magnetic reorder planning, and Undo implementation are not replaced. Coalescing changes when the existing preview calculation runs. Release remains synchronous and uses the real commit path. |

Source locations: controller `activate`/`deactivate`, `clearPendingPreview`, `flushPendingPreview`, `handleMouseMove`, `handleModifierKey`, `handleMouseUp`; hook `context`; `core/managers/project-manager.ts` `openProject`/`setActiveProject`; `core/managers/scenes-manager.ts` `switchToScene`; `timeline/hooks/use-edge-auto-scroll.ts` `step`.

### Reentrant disposal and nested frames

`finishSession` calls magnetic `discardPreview` before marking the session idle and unsubscribing. This ordering warranted checking the real dependency, rather than assuming an arbitrary callback. The hook calls `TimelineManager.discardPreview`, which clears overlay/layout state **before** notifying timeline listeners; a nested discard sees empty preview state and returns. Project and scene unsubscribe functions use `Set.delete` and are idempotent. Scene switching also discards the old preview before changing the active scene. These actual paths do not establish a recursive-disposal or stale-commit blocker.

The new fixture uses a non-magnet adapter. It does **not** execute a context switch during a magnetic reorder. Existing group-drag coverage checks magnet placement separately. This combined case remains a coverage limitation of this review, not an observed regression or a claim of runtime proof.

The existing edge-auto-scroll loop and the controller's queued preview are separate callbacks. A scroll-triggered sample can be consumed on a following frame; the controller neither recursively schedules itself nor discards repeated coordinates. Actual browser frame ordering and native input-to-paint latency were not measured by this source-only review.

## Independent evidence comparison

Read the committed `before.json`, `after.json`, and logs under `evidence/timeline-preview-burst-120/` at the author evidence commit. Both JSON files match the original `/tmp/gaziyav-timeline-preview-{before,after}-120.json` byte for byte. All five recorded source hashes in each version match the corresponding baseline/source commit; the final fixture hash also matches its committed file.

The derived comparison is [evidence/peer-timeline-response-120/comparison.json](evidence/peer-timeline-response-120/comparison.json). It records input hashes, ten source bindings, the fixture binding, paired semantic fields, cleanup snapshots, and raw-log totals.

**All nine common checkpoints have equal compared semantic payloads.** Compared fields cover threshold view/selection, final burst pointer and all eight landing positions, release command and idle state, both same-coordinate scroll views, scroll-release command, Alt copy placement, and cancel/dispose/Escape end states. Only generated reserved-track UUIDs in Alt landing are normalized to their new-track slot. Counters and the new cleanup fields are evaluated separately. The raw JSON serializes `memberTimeOffsets` as an empty object, so this is not a claim that the Map's contents were independently compared.

| Recorded 512-clip / 8-selected burst, 24 active moves before a frame | Before | After |
| --- | ---: | ---: |
| Active preview calculations | 24 | 1 |
| Snap resolutions | 24 | 1 |
| Drop resolutions | 24 | 1 |
| Built views / notifications | 24 / 24 | 1 / 1 |
| Geometry reads / scene reads | 72 / 72 | 3 / 3 |
| Calculations before the queued frame | 24 | 0 |
| Queued / flushed frame callbacks | 0 / 0 | 1 / 1 |

Final pointer, current time, and all eight landing payloads match exactly. Release-before-frame commits the same `clip-0` move to tick 312000 (2.6 seconds); same-coordinate scroll release commits tick 388000. The author fixture asserts exact tracks after Undo. All eight recorded terminating scenarios have zero pending frames, document listeners, and context subscriptions; the six cancellation/context-change scenarios record zero commits and zero late callbacks. The ordinary same-context notification keeps two context subscriptions, four document listeners and one queued preview until normal completion. Final guarded execution records zero fetch attempts.

## Author-run verification and limits

| Saved author run | Result | Assertions | Bun elapsed |
| --- | --- | ---: | ---: |
| Original baseline fixture | 8 PASS, 1 expected cadence FAIL | 39 | 1294 ms |
| Final guarded fixture | 13 PASS, 0 FAIL | 86 | 826 ms |
| Legacy group-drag, separate process | 13 PASS, 0 FAIL | 45 | 819 ms |

The baseline has nine cases; the final fixture has thirteen and additional lifetime/listener/fetch accounting. It would be inaccurate to describe this as the identical full thirteen-case matrix rerun before and after. The final new fixture uses real Core/WASM/commands with a controlled frame queue and synthetic viewport. Same-ID reopening stubs only persistence/media boundaries around the real load path.

An intermediate fixture used `setActiveProject` with an unchanged ID as though it were a reopen. That API intentionally preserves the session for in-project updates. The saved intermediate log contains 25 PASS / 1 FAIL across the new and legacy files; the corrected final case uses real `loadProject`, and legacy was rerun separately to avoid dependence on the new fixture's controlled globals. This was a test-model correction, not a demonstrated production failure.

The evidence establishes fewer repeated calculations in the stated burst and preservation of the exercised semantics. It does not establish native FPS, decoder throughput, hardware input latency, or elimination of every timeline cost. Root retains integration gates and native acceptance. No additional runtime or unrelated source change is requested for this peer handoff.
