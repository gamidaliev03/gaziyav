# Batch 01 — changes requested

Review date: 2026-12-10. Reviewer: ChatGPT and three independent specialized reviewers.
Candidate: a7f27c2242691be28e57c8c2573740efdb12a917.
Branch: dev/polish-107-review.
Source: /Users/comp/Development/gaziyav-agy-107
Immutable reviewed copy: /Users/comp/Development/gaziyav-review-107/candidates/batch01-a7f27c22

## Decision

CHANGES REQUESTED. Do not push a release, replace the installed application, or mark BATCH_01_VERIFIED yet. Resume product edits on the same development branch to address the four residual cases below. Original fixes show real progress: original recovery and media probes pass; independent repository run passed 178 tests in 42 files (5,464 assertions), fresh typecheck passed, and fresh Next build passed. These green checks do not cover the four adversarial cases.

Keep the accepted earlier fixes and existing assertions. Use synthetic data, no real user projects or paid provider calls. Reproduce before changes, fix the invariant, and rerun both positive controls and counterexamples. Freeze and report the exact new HEAD when ready. Root owns the independent acceptance; Gemini owns product changes during this batch.

## B01-R1 — success without a verifiable receipt remains possible (DATA-REVIEW-01)

File: apps/web/src/services/storage/disk-copies.ts, parseReceipt and writeSnapshot.

Current production code treats receipt=null or a non-protocol object such as {ok:true} as successful. response.text() errors are converted to an empty string and also accepted. This is not restricted to tests, despite the result document describing compatibility with old test mocks.

Root test: /Users/comp/Development/gaziyav-review-107/batch01-review/storage/receipt-adversarial.test.ts
Root log: /Users/comp/Development/gaziyav-review-107/batch01-review/storage/receipt-adversarial.log
Independent services repeat: /Users/comp/Development/gaziyav-review-107/batch01-review/storage/receipt-adversarial-services-independent.log (same 1 control PASS / 2 required-invariant FAIL).

The actual current route control persists the new snapshot and confirms it correctly. In four fault-injected HTTP response cases (empty200, empty204, {ok:true}, body-read failure), the server file stays BEFORE while flushPendingDiskCopy returns true and health becomes idle with the new lastConfirmedEditedAt. This proves false success under invalid/incomplete transport responses, not a claim that the normal current server route omits receipts.

Required: a production success must contain a valid matching written receipt for the request (generation, writeId, editedAt and appropriate protocol fields). Missing, malformed, unreadable and mismatched receipts must not advance confirmation or report idle. If old unit tests need realistic server replies, update their fixtures; do not preserve a production bypass merely to keep mocks passing. Preserve valid legacy ON-DISK project loading separately from the current HTTP acknowledgment contract. Handle retry/idempotency deliberately.

## B01-R2 — receipt body is outside write timeout and can pin the writer (DATA-REVIEW-01)

Same file. raceBounded currently covers fetch resolving response headers, then parseReceipt awaits response.text() without a bound. A response whose headers arrive but JSON body never finishes leaves writing.has(projectId) pinned. The outer flushPendingDiskCopy timeout returns false, but does not release the internal writer, so a subsequent healthy backup cannot start.

Same test/log as B01-R1, test "Receipt body deadline releases writer so a later healthy backup can proceed".

Observed with writeTimeoutMs=20 and two flush waits of 80ms: first=false, second=false, both health=writing, calls=1, disk=null. Positive current route control passes. Do not describe this as the outer flush promise never resolving; it does resolve false. The broken invariant is internal writer recovery and later writes.

Required: bound the complete write including response body consumption/validation; abort/cancel the response and release ownership safely on timeout. A newer queued snapshot must subsequently be able to persist. Ensure an old body's late completion cannot falsely acknowledge or overwrite the newer operation's state. Test stream stall, read rejection, real success, and later retry/queue progress. Avoid accumulating outstanding hanging readers or timers.

## B01-R3 — scoped recovery pause can lose dirty state of an accepted edit (DATA-REVIEW-03)

Core files: SaveManager.markDirty/resume and ProjectManager restoreVersion/applyRecovery integration.

Root DATA reviewer probe:
 /Users/comp/Development/gaziyav-review-107/batch01-review/data/recovery-candidate-deep.test.ts
 /Users/comp/Development/gaziyav-review-107/batch01-review/data/recovery-candidate-deep.log
Independent render repeat:
 /Users/comp/Development/gaziyav-review-107/batch01-review/media/recovery-independent/recovery-candidate-deep-independent.log

Two repetitions: 3 PASS / 2 FAIL, 38 assertions. Real UpdateProjectSettingsCommand and real SaveManager subscriptions are used. During the last storage await, cancel/diverge the restore and accept a same-session edit. The edit and history survive in memory, but dirty=false, persisted project remains old, emergency journal=false, saveWrites=0. Both restoreVersion and applyRecovery are affected. A subsequent explicit manual flush can save; ordinary autosave and emergency journaling were not armed for the accepted edit.

Scope precision: this is a core API and concurrency invariant reproduction, not a claim of an already verified native "click Cancel recovery then edit" gesture. RestoreVersionDialog is currently reached from Home; RecoveryDialog disables Don't restore during restore. Preserve this distinction in reporting.

Required: do not discard a genuine same-session change just because a scoped restore pause is active. Carry pending dirty/save work through resume/rollback while respecting current session ownership. An edit in a new project must never be saved into the old project. Maintain normal restore success, canceled restore without edits, accepted edits during divergence, emergency journal coverage, and switching sessions. Do not fix by suppressing the accepted edit or clearing its history.

## B01-R4 — Retry started before Undo resurrects an asset on disk (DATA-REVIEW-04)

File: apps/web/src/commands/media/add-media-asset.ts, notice.retry and media persistence ledger.

Probe:
 /Users/comp/Development/gaziyav-review-107/batch01-review/media/retry-undo-pending-repro.test.ts
Log:
 /Users/comp/Development/gaziyav-review-107/batch01-review/media/retry-undo-pending-repro.log

Actual EditorCore, command and MediaManager; only storage timing/failure is injected. Sequence: media insert gets persistence-failure notice; start notice.retry(); keep saveMediaAsset pending; Undo insert; wait for delete to complete; release retry save. After Undo: live=false, disk=false, clips=0. After delayed retry: live=false, disk=true, clips=0, retryResult=true. Independently repeated by DATA reviewer with the same result.

Existing guard checks only before awaiting retry and calls MediaManager.addMediaAsset outside the asset's serialized persistence chain. Original failed-save/Undo/Redo regression is now fixed and must remain fixed.

Required: serialize retry persistence with the same per-asset ordering/ownership rules as insert/delete, or an equivalent correct mechanism. Re-check generation/session/command ownership after awaits, without deleting a later Redo's or a new session's asset. Undo while retry is pending must finish with no canceled asset on disk. Retry after Undo, Retry then Undo, Retry then Undo/Redo, session switch, same ID reuse, and ordinary successful Retry must be tested with explicit disk and memory assertions.

## Build and test integrity notes

Independent tests: 178 pass / 42 files / 5,464 assertions. Fresh tsc exit 0. Fresh Next build exit 0 (18.7s compile, 34.2s TS, 8/8 static pages). These are tool timings, not application performance benchmarks.

The package build pre-step montage-bundle returned 0 with SKIPPED because vendor/arm64/remotion lacks @remotion/bundler in this copy. Resolve/verify release prerequisites before claiming a complete packaged application. This is a release coverage gap, not an established regression caused by these DATA changes. Next also emitted tracing warnings; retain them in the test log.

Old media test bodies were preserved. No newly added skip/only/todo found. Some added UI messages use already-missing RU translations from the baseline; "no new unique missing key" does not mean every added line is translated.

## Handoff requested

1. Read this document and reproduce each failing test against the current candidate.
2. Implement narrowly scoped repairs; preserve original controls and original audit fixes.
3. Record exact commands, isolated profiles, before/after results, remaining limitations.
4. Update TASKS.md, HANDOFF.md, TEST_LOG.md and a new result document without overwriting root-owned RUN_STATE.json, ROADMAP.md or this review.
5. Commit the new candidate to dev/polish-107-review. Stop product edits and write GEMINI_BATCH_01_REVISION_READY with exact HEAD.
6. Wait for independent acceptance. No GitHub release/app replacement before that gate. User authorization for later verified GitHub and local app updates already exists; no need to ask the user again.

The month roadmap is ROADMAP.md through 2027-01-10. After this data reliability gate, the next user-priority work is adaptive UI: Lipsync/Voice wide-panel use, narrow Source clipping, short Source preview, inspector controls and window aspect-ratio behavior. Do not abandon this four-item verification gate to start unrelated redesign.
