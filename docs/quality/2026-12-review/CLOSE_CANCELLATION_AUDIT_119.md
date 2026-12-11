# Close cancellation audit — read-only source assessment

## Verdict

The native close guard protects an **initial** failed save followed by Keep Open: no cloud cleanup is invoked. That behavior is already covered by the save-durability tests.

The cleanup endpoint is **process-wide for active Modal submissions**, not scoped to the current project or window. If an initial save succeeds, cleanup runs, and a later edit makes final validation fail, Keep Open preserves the editor but cannot restore remote jobs whose cancellation was already requested. Some cancellations can arrive after the native two-second cleanup deadline.

This is a confirmed source path and a limitation of the accepted close transaction. It is not evidence of a wrong-account request, and it is not a new real-provider execution: this audit made no network requests, ran no paid jobs, and changed no production source.

Audited exact candidate: **2e34e5e1204ba6ecfa700d333972dc1294dcc52a**.

Worktree: /Users/comp/Development/gaziyav-review-117/close-cancel-audit119, branch dev/chatgpt-119-close-cancel-audit.

## Exact call path and selection

| Source | Behavior |
| --- | --- |
| desktop/modules/close-guard.js, attempt | Initial true starts one cleanup; a new bounded save follows it. Final false/rejection/timeout can still lead to Keep Open after cleanup. |
| desktop/main.js, cancelJobs | POST /api/cloud/cancel-on-close, X-Studio:1, with a 2000 ms fetch abort signal. No project or window identifier is sent. |
| apps/web/src/app/api/cloud/[...path]/route.ts, POST case at 100–102 | Calls stopModalJobsOnClose() without a body, ownership selector, or req.signal. It does not call general cancelGeneration. |
| apps/web/src/modal/provider.ts, 611–617 | Snapshots all submissions with no terminal state, not already marked cancelled, and watchers > 0. Marks each cancelled before awaiting its job ID, then requests cancellation through its saved connection. |
| provider.ts, 523–530 | cancelModalJob uses the supplied connection, encodes the job ID, and calls its /api/jobs/:id/cancel endpoint with a 15-second request budget. Errors produce null; 404 produces missing. |

The endpoint touches Modal submissions only. WaveSpeed/Kie jobs are not included by this route.

The submissions map is process-global. Its identity includes the provider account and request content, or a separate attempt key. A Submission stores a scalar watcher count and its provider connection; it does not carry project/window owners. A job can have multiple followers and still qualifies for close cancellation.

The stored connection is used together with the ID from that same submission. This path does not substitute the currently selected provider account for a prior job's owner. Provider account isolation and project/window isolation are different questions here.

Completed submissions, already-marked cancellations, and submissions with no current watchers are excluded. The active list is captured once; jobs added afterward are not part of that invocation.

## Late cancellation path

The following sequence follows the current source:

1. The first renderer save returns true.
2. The main process calls cancel-on-close.
3. The endpoint snapshots an active submission and marks it cancelled.
4. That submission's paid POST is still pending, so the endpoint waits for sub.posted.
5. The main fetch reaches its two-second deadline. Aborting that fetch is not connected to the provider operation.
6. A new editor change causes final save validation to fail; the person chooses Keep Open.
7. The earlier paid POST eventually returns a job ID. The still-running endpoint calls cancelModalJob for it.

No provider request was executed to demonstrate this sequence; it is a direct composition of the inspected awaits and callbacks. The existing controlled close test proves the main guard's initial-true → cleanup → new-save-failure → open-window branch, while this read-only audit identifies the backend work that cleanup starts.

Unlike per-caller cancellation in runModal (provider.ts 831–857), stopModalJobsOnClose does not subtract one watcher and preserve a job for other followers. Its comment explicitly describes stopping every generation followed by the process when the last editor window closes. It is therefore an app-wide stop policy, not a project cancellation API.

## Smallest safe next strategy

For a guarantee that **every Keep Open outcome performs zero destructive job cancellation**, cleanup must be committed only after actual close permission can no longer be withdrawn.

A focused lifecycle design would validate/save first, complete the real editor-window close, then run bounded app-wide cleanup. CmdQ would keep the local server alive only for that cleanup budget before final process termination. A Keep Open branch would never enter that committed cleanup stage. This requires coordinated close/will-quit tests; simply moving one await after the final save would reopen the edit-during-cleanup race.

If the intended product policy is instead to stop only one project's or one window's jobs, an endpoint argument alone is insufficient. Ownership must be represented for each submission follower; cancelling one owner must leave a shared paid job running for the others. The existing account/result scope is not a substitute for a project owner ID.

For release 119, root retains the existing authorized app-wide Modal cleanup policy: the initial close intent authorizes that cleanup. No additional 119 source edit follows from this audit. The stronger lifecycle below is a future design proposal, not a tested or implemented change.

## Proposed future cancellation/abort semantics

A reversible close intent and a committed job-stop request should have separate states:

1. **Prepare:** validate/save the editor while the close can still be cancelled. Record an intent ID and the intended app-wide scope, without setting submission.cancelled or sending provider cancellation.
2. **Commit:** after the editor window has actually completed its permitted close, commit that intent once. Keep the local server alive for the bounded cleanup budget during CmdQ. Snapshot the affected submissions and retain each stored provider connection.
3. **Withdraw:** Keep Open before commit withdraws the intent. A pending submission's eventual POST result must check that its intent is still committed immediately before dispatching remote cancellation. A stale continuation cannot turn a withdrawn intent into a cancel.
4. **Report uncertainty:** a two-second client/transport timeout means the stop result is unknown, not that provider cancellation was reversed. Return or persist per-job attempted/confirmed/pending/failed status. Do not label all jobs stopped merely because Promise.allSettled completed.
5. **After dispatch:** an already-sent remote cancel is not reversible. Preserve the paid job ID and reconcile its actual remote status; a retry must not buy a replacement automatically. If pending cancellation must survive process exit, store the committed intent alongside the existing durable job record and reconcile it on restart.

Transport abort and user withdrawal must not be conflated. A committed close may disconnect while its requested stop should continue; an uncommitted intent may be deliberately withdrawn while the process remains alive. req.signal alone cannot express both meanings. A committed-intent check gives the late sub.posted continuation an explicit rule.

This design would need controlled tests for withdrawal before/after job-ID arrival, duplicate commit, late POST resolution, provider cancellation failure, shared followers, and shutdown budget expiry. No paid-provider test is needed to specify or exercise those contracts.

## Proposed failed-save disclosure

The current native choice does not expose the difference between an initial save failure and a failure after cloud cleanup. A future UI change should receive that stage from the coordinator; it should not infer it from an error message.

- **Initial failure, cleanup never attempted:** keep the current save-only explanation. Do not imply that any cloud job was stopped.
- **Failure after attempted cleanup:** add a short conditional explanation. Suggested English: “Stop requests for active Modal jobs may already have been sent. Keeping this window open does not restart stopped jobs.” Suggested Russian: «Запросы остановки активных заданий Modal уже могли быть отправлены. Если оставить окно открытым, остановленные задания не запустятся заново».
- **Confirmed backend receipt:** the UI may describe actual confirmed stops. Without that receipt, it must preserve the uncertainty above.

Keep Open remains the default/cancel action. The disclosure does not add another approval step and does not promise a refund, resumption, or a new paid attempt. Existing paid-job status reconciliation remains authoritative.

## Verification limits

This was source inspection only on the exact candidate above. No new test process, real provider, native window, project, or user data was touched.

The save-close source report already records main's zero-cleanup initial failure tests and the post-cleanup revalidation boundary. Separate before-quit subscribers in own-gpu.js and displays.js remain outside this endpoint audit; their earlier source findings still apply.

The original save-loss defect and export stream lifecycle defect have their own tested fixes. This audit neither changes those fixes nor claims that their runtime tests cover backend ownership policy.
