# Auto Lyrics project and scene lifetime — candidate 120

## Status

Confirmed defect and a narrow source fix. Production source is restricted to `apps/web/src/subtitles/components/captions-tab.tsx` and `apps/web/src/subtitles/lyrics.ts`. The working baseline is `bdba1970956063ccc17c376e16deae3699ee6b98`; this work lives on `dev/chatgpt-120-ai-lifetime` in `ai-lifetime120`. Root owns integration, full gates, native acceptance, and packaging. Frozen119 and the installed app were not changed.

Source and regression commit: `5d2d282a301418090c53126c9e5f05568560b8cd`. Production hashes and the exact evidence inventory are recorded in `evidence/lyrics-lifetime-120/receipt.json`.

Before the shared performance hold, the real-component/core baseline reproduced six failures with two successful controls; the expanded after-fix regression passed 14/14. No page or console errors occurred. Root subsequently requested an immediate stop to new browser/compile/test/build runs while investigating reported application lag. All of this agent's runners, synthetic Chromium instances, and local server listeners were already closed. Further runs remain paused until root releases that hold.

## Verified defect

Auto Lyrics captured the current music for asynchronous extraction/transcription but checked only explicit cancellation before calling `insertCaptionChunksAsTextTrack`. That function resolves the currently active project and scene. The component neither invalidated a run on project/scene changes nor aborted it on unmount.

The fixture started recognition in synthetic project A, switched real editor state to B, and resolved the old recognition. In add mode, B received an extra lyric track. With **Delete current lyrics** enabled, B1 changed from `Original B1` at tick 240000/duration 120000 to `Late A lyrics` at tick 262000/duration 152000. The late A result replaced B's original lyric through the actual command system. This is an observed mutation, not an inference from comments or mocked insertion.

The same baseline also mutated an unintended context after scene A1 → A2, scene A1 → A2 → A1, project A → B → A, and component unmount/remount. Explicit Cancel already blocked a late successful result, and the normal same-project replace/Undo control passed before the fix.

## New contract and implementation

Each Auto Lyrics run captures project id, project session revision, and scene id before starting. It observes only project and scene manager notifications while active. A context transition aborts that run synchronously; reopening the same id does not revive it. These are manager listeners, not playback subscriptions or per-frame React updates.

Only the current, non-aborted run that still owns its source may update the progress label, insert lyrics, or show an error. The insertion guard executes immediately before the synchronous existing insertion call. Old completion/finally code cannot clear a newer run's busy state or controller.

Cancel releases the form and both ownership listeners immediately. Unmount clears the component ref before aborting, so cleanup releases resources without updating the unmounted component. Normal completion/failure also releases both listeners. The real manager unsubscribe functions use idempotent Set deletion, so abort followed by finally is safe.

`generateLyrics` now checks for an already-aborted signal before starting extraction and for cancellation after recognition, while retaining the existing check after extraction. It suppresses progress from an aborted request. A mix that finishes after cancellation cannot start a later transcription job. Music track selection, extraction duration/ranges, recognition options, caption styling/replacement, and command/Undo behavior are unchanged.

The existing `captions-progress-layout.test.ts` editor double gains only `project.getSessionRevision`, `project.subscribe`, and `scenes.subscribe`. Root explicitly authorized those fixture methods. No existing assertion was removed or weakened.

## Verification

The dedicated host under `apps/web/scripts/regressions/lyrics-lifetime` uses real CaptionsTab, generateLyrics, EditorCore managers, WASM, caption insertion, and Undo. It uses production Tailwind/global/skin/theme CSS and actual buttons/icons/material panels. Project transitions use the real project/session setters plus scene initialization; scene transitions use real `switchToScene`. These are synthetic in-memory editor projects, not disk-backed user project openings.

Only the audio extraction and transcription imports specific to generateLyrics are controlled. Their promises intentionally remain pending after AbortSignal delivery in some cases. That proves suppression even when a backend resolves late, and lets the test distinguish signal delivery from actual computation termination. Subscription accounting wraps the real subscribe/unsubscribe functions without replacing state or notification logic.

| Case | Before evidence | After evidence |
|---|---|---|
| A → B, add | B gained A's lyric track | B unchanged; old signal aborted |
| A → B, replace | B's original lyric replaced | B unchanged; old signal aborted |
| A1 → A2 | A2 mutated | Both scenes unchanged |
| A1 → A2 → A1 | Returned scene mutated by stale run | Old run stays invalid |
| A → B → A | Reopened project mutated | Session revision rejects old run |
| Unmount/remount | Old handler inserted into live scene | Abort and no insertion |
| Explicit Cancel, ignored abort completion | Passed | Passed; single abort |
| Same-context replacement and Undo | Passed | Passed; exact track restoration |
| Immediate retry; old progress/error/finally | Not in executed eight-case before matrix | Passed; current progress/controller preserved; no stale toast |
| Start B while old A resolves | Not in executed before matrix | Passed; B only receives its own result; Undo restores B |
| Held mix then Cancel | Not in executed before matrix | Passed; zero transcription starts after release |
| Held mix then project switch | Not in executed before matrix | Passed; zero transcription starts after release |
| Held mix then unmount | Not in executed before matrix | Passed; zero transcription starts after release |
| Current failure then retry | Not in executed before matrix | Passed; error shown, listeners released, retry and Undo work |

Before: **6 FAIL / 2 PASS controls**. After: **14 PASS / 0 FAIL**, with zero page errors and zero console errors. The after run recorded only 14 local GET `/api/studio/import-engine` initialization requests and **zero POSTs**. No recognition/provider endpoint or paid provider was contacted. Source-only independent peer review by Dept07 found no concrete new blocker; that peer did not run the tests and does not independently certify runtime results.

The successful control checks that the mixer receives one real audio track starting at tick 240000 (2 seconds at 120000 ticks/second), the matching project's media id, and no main-track elements. This is input-routing/range preservation evidence, not audio decode validation.

Portable evidence is in `evidence/lyrics-lifetime-120/{before,after}`: JSON, run logs, and live form screenshots. JSON proves the track mutations and their suppression; the screenshots show form state, not a full timeline render. The compiled browser bundle is intentionally not committed.

## Pending gates and limits

The final expanded before-14 rerun, existing captions layout regression after its fixture update, lint/type/full gates, and native acceptance were not performed after root's explicit performance hold. The source was already exercised by all 14 after-fix real-core cases before that hold. Root should run the listed bounded probes only in an agreed quiet window; broad gates and native packaging remain root-owned.

`extractTimelineAudio` has no AbortSignal parameter. This fix prevents subsequent recognition and stale attachment, releases ownership listeners/UI, and forwards cancellation to active recognition; it does **not** prove that an already-running mix immediately stops decoding or releases CPU. Retrying can begin a new mix while an old uninterruptible mix finishes. No claim is made about native transcription quality, device audio decoding, paid-provider cancellation, or storage-backed project loading.

No import-file behavior, general job store, cancel-on-close policy, shared UI/theme source, or provider route was changed.

## Reproduction commands

Run from the repository root with existing dependencies and a discoverable Chromium executable:

```sh
GAZIYAV_TEST_OUTPUT=/tmp/gaziyav-lyrics-after bun apps/web/scripts/regressions/lyrics-lifetime/run.mjs
```

The before control replaces only the two owned source modules with the exact baseline version and intentionally returns a nonzero result for reproduced contract failures:

```sh
GAZIYAV_TEST_BASELINE=1 GAZIYAV_TEST_BASE_REVISION=bdba1970956063ccc17c376e16deae3699ee6b98 GAZIYAV_TEST_OUTPUT=/tmp/gaziyav-lyrics-before bun apps/web/scripts/regressions/lyrics-lifetime/run.mjs
```

Existing layout regression, when the hold is lifted:

```sh
cd apps/web
bun test src/subtitles/__tests__/captions-progress-layout.test.ts
```
