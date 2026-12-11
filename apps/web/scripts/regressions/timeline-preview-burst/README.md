# Timeline preview cadence regression

This bounded Bun probe runs the real `ElementInteractionController`, Core managers, WASM timeline math, snap/drop/group placement and command Undo. Only the process-local animation-frame queue, pointer events and viewport geometry are controlled. Method wrappers count calls while invoking the real implementations; algorithms are not replaced. Synthetic projects are process-local, autosave is stopped, and every attempted `fetch` is rejected and fails the probe. The same-ID reopen case calls real `loadProject` with in-memory storage/media boundary stubs.

## Run

From `apps/web`, in an approved runtime window:

```sh
GAZIYAV_TIMELINE_BURST_OUTPUT=/tmp/gaziyav-timeline-preview-after-120.json \
  /usr/bin/nice -n 15 /Users/comp/Development/gaziyav-agy-lab/bin/bun \
  test scripts/regressions/timeline-preview-burst/preview-burst.test.ts
```

`GAZIYAV_TEST_SOURCE_ROOT` optionally points to another checkout. It defaults to the checkout containing this probe. Use the repository root, not `apps/web`. The output contains source hashes and the probe hash. The process has a 20-second watchdog.

Run the existing controller regression in a **separate Bun process**, so the new probe's controlled globals cannot supply APIs missing from its fixture:

```sh
/usr/bin/nice -n 15 /Users/comp/Development/gaziyav-agy-lab/bin/bun \
  test src/timeline/group-move/__tests__/group-drag.test.ts
```

The new probe is outside `src`: acceptance commands that enumerate only `src/**/__tests__` must include it explicitly.

## Assertions

- The drag threshold and initial anchor selection remain synchronous.
- Twenty-four active pointer events before a frame cause zero calculations immediately, then one latest-position snap/drop/view notification in the frame.
- Release before the frame uses the release coordinates and commits one reversible change.
- Identical pointer coordinates still recompute after auto-scroll, including release before the queued frame.
- Alt press and release flush the latest pending position synchronously.
- Cancel, destruction and Escape discard pending work without a late commit.
- Same-context track notifications keep the gesture; scene/project A → B → A and real same-ID project reopen cancel it permanently.
- Frame handles, document listeners and project/scene subscriptions are removed on termination.

## Recorded baseline and limits

The original 9-case baseline on integration120 `676fa394a270448aceec4447bfc537909c33f2e4` passed 8 controls and failed the cadence budget. With 512 synthetic clips and 8 selected, 24 events caused 24 snap/drop/view passes, 72 geometry reads and 72 scene reads. The final 13-case probe reduced these to 1 pass and 3 reads each. Four lifetime cases and listener/fetch accounting were added after the initial baseline; the report distinguishes those stages.

An intermediate test-only failure used `setActiveProject` with the same ID as a supposed reopen. That method intentionally preserves the session for in-project edits. The corrected test uses the actual `loadProject` path. The production patch did not change between these runs, and the failed fixture log is retained in the evidence.

The fixture proves scheduling, placement, Undo and lifetime behavior. It does not measure native input-to-paint latency, playback FPS or full-project responsiveness. No browser, app build, native profile, provider job or real project is involved. Full integration gates and native visual acceptance remain with the release owner.
