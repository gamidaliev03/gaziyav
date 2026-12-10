# Batch 01 revision — R5 integration changes requested

Reviewed exact HEAD: aa17d821ef3456030d49f0d72508fea74295c78b.
Frozen source: /Users/comp/Development/gaziyav-review-107/candidates/batch01-aa17d821.
Date: 2026-12-10.

## Decision

B01-R1..R4 reviewer probes now independently PASS: receipt tests 3/3, recovery dirty tests 5/5, retry/Undo test 1/1, total 9 pass / 0 fail. These are the unchanged reviewer probes with only the source import root adapted.

One newly confirmed integration defect still blocks acceptance: canceling a restore can leave its canceled version in the disk mirror, and actual loadProjectOrBackup chooses that mirror on the next open. Resume product changes only for this integration defect. Do not discard the accepted receipt/timeout/dirty/media repairs.

## B01-R5 / DATA-REVIEW-03-R2 — compensation must also restore the authoritative disk revision

Original test:
 /Users/comp/Development/gaziyav-review-107/batch01-review/data/rollback-mirror-integration-v2.test.ts

Original evidence:
 /Users/comp/Development/gaziyav-review-107/batch01-review/data/rollback-mirror-integration-v2.log
 /Users/comp/Development/gaziyav-review-107/batch01-review/data/candidate-data-integration-addendum.md

Independent services repeat on a7f27c22:
 /Users/comp/Development/gaziyav-review-107/batch01-review/build/rollback-mirror-services-independent.log

Root repeat on the NEW aa17d821 candidate:
 /Users/comp/Development/gaziyav-review-107/batch01-revision-review/root/rollback-mirror-integration-v2.test.ts
 /Users/comp/Development/gaziyav-review-107/batch01-revision-review/root/rollback-mirror-integration-v2.test.log

Each run: no-overlap positive control passes; overlap invariant fails. Root repetition used exactly the same script with only import roots changed.

### Actual path and interleaving

The test uses actual EditorCore / ProjectManager.restoreVersion, StorageService.saveSerializedProject/replaceProjectIf/loadProjectOrBackup, disk-copies client, POST/GET API route and on-disk server files. It substitutes only a deterministic FIFO project adapter and isolated backup fixtures; no real user data or remote provider is involved. A native Chromium IndexedDB gesture was not executed. The FIFO adapter models a readonly transaction queued behind a pending restore write, ahead of the subsequent rollback transaction.

1. Local project and mirror contain KEPT_CURRENT.
2. An ordinary disk snapshot is already pending.
3. restoreVersion starts the conditional write of CANCELLED_OLD_VERSION, with a new updatedAt.
4. While that write is pending, the disk snapshot queues a readonly transaction.
5. Cancel the restore and let the write complete. The readonly snapshot observes the temporarily restored version before the compensating rollback.
6. Restore correctly returns false and local project is rolled back to KEPT_CURRENT.
7. The snapshot writes CANCELLED_OLD_VERSION to the mirror with the new updatedAt.
8. The rollback snapshot sends KEPT_CURRENT with its OLD updatedAt. Server correctly rejects it with HTTP409 older-edit.
9. Actual loadProjectOrBackup then selects CANCELLED_OLD_VERSION as the newer backup (fromBackup=true).

Observed on aa17d821:
- restored=false
- localBeforeReopen=KEPT_CURRENT
- disk=CANCELLED_OLD_VERSION
- reopened=CANCELLED_OLD_VERSION
- firstAck=true; finalAck=false; health=stale, lastError older-edit

The older-edit guard predates this repair cycle. Do not remove it to make this test green. The new conditional compensation writes historical metadata back without ensuring a newer authoritative revision, creating the incompatibility.

### Required invariants

- Once canceled restore compensation completes successfully, normal next open cannot resurrect the canceled snapshot from the backup mirror.
- Treat compensation as an authoritative current operation with correct revision/ordering semantics, or prevent tentative restored state from being published. Choose a design that preserves concurrency guards; do not merely hide the error.
- Preserve content, original creation metadata, project ID, media links and safety checkpoint. Avoid reverting newer accepted local edits or writes from another session.
- Preserve permanent tombstones, strict matching receipts, monotonic stale-write rejection, deadline recovery and valid normal restore.
- Cover equivalent applyRecovery compensation if it uses the same mechanism.
- Add controls for queued snapshot + cancel, normal restore, cancel without overlap, a newer same-session edit, competing session/write, and a delayed earlier disk response. Validate actual reopened project, not just the in-memory rollback.
- Do not weaken the review assertion, skip the test, or accept an old timestamp simply to silence the server.

## Reporting and handoff

Record the exact diagnosis, changed paths, before/after commands and synthetic profile. Add the test to the repository using suitable fixture setup. After targeted verification plus relevant suite/typecheck, commit and write GEMINI_BATCH_01_FINAL_READY with exact HEAD, then stop product writes for independent acceptance.

Root has already prepared offline build prerequisites and will do the full exact-HEAD app packaging and native acceptance. Avoid a redundant expensive Next build if the final edit is still being reviewed; root will build the accepted integrated candidate.

Parallel UI work is isolated, not in your working tree: Lipsync/Voice, Source Monitor and Color Inspector each have their own /Users/comp/Development/gaziyav-review-107/work-ui-* copies. Do not edit those areas or merge their branches yourself. Root coordinates integration.

No release push or installed app replacement before acceptance. Root-owned coordination files remain owned by root.
