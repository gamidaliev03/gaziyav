# Native close/save durability — release 119

## Verdict and exact source

**Confirmed P1, corrected in the source candidate.** The old desktop close handler closed the editor after a failed, rejected, or timed-out save. Its recovery journal did not guarantee survival: both local storage and the server mirror can fail independently of the primary save.

The candidate keeps the window open unless the renderer explicitly returns true or the person explicitly chooses **Close Without Saving**. Failed or unavailable saves show one native choice, with **Keep Open** as both default and cancel. A second bounded save validates any edits made while cloud cleanup was pending.

- Audited baseline: **2f12646f425d401d4a08a0050097964620e8a606**.
- First policy fix and tests: **7c99dc55f2e391a0c2cf9d0be2b354b215b40477**.
- Required follow-up for the cleanup/edit race: **989202550c57b924afaf3a2411d793b0822e64e0**.
- Apply both commits in that order; the first commit alone is an intermediate checkpoint.
- Worktree: /Users/comp/Development/gaziyav-review-117/save-durability120.
- Branch: dev/chatgpt-120-save-durability. Despite its branch suffix, root selected this fix for the blocked 119 release.
- Production ownership: only desktop/main.js and desktop/modules/close-guard.js. No preload/renderer bridge, project storage, version, packaging, or design changes.

Root owns exact packaged Electron acceptance and installation. This report records controlled source execution; it does not claim a native dialog or real disk test.

## Proven failure path

At the baseline, desktop/main.js lines 757–781 ran renderer saving and cloud cancellation together inside Promise.allSettled, raced them against 2500 ms, and unconditionally set closeState to ready in finally. An explicit false result had no effect. A rejected executeJavaScript also settled the aggregate. A hung promise lost to the deadline. The will-prevent-unload listener then unconditionally permitted unloading.

There are no guarantees in the remaining chain that make this safe:

1. The actual native beforeClose callback in apps/web/src/components/editor/native-bridge.tsx writes an emergency journal, but ignores its Boolean result. It does return false when the real flush or pending disk-copy acknowledgement fails.
2. The actual SaveManager keeps the current session dirty on a failed primary write and schedules a later retry.
3. The actual recovery module reports localSaved=false when localStorage throws and mirrorConfirmed.ok=false for HTTP 503/rejection. The server journal uses a separate asynchronous acknowledgement; queuing a mirror is not durability.
4. The actual desktop beforeunload callback in apps/web/src/components/providers/editor-provider.tsx writes the journal and starts another unawaited flush, then returns without preventing unload. pagehide attempts the journal again.
5. Known disk-copy queues can be empty even while the editor has unsaved in-memory changes. An empty queue is not proof that those changes reached disk.

A successful local journal can preserve data even when the close callback returns false. The test includes that control and does **not** equate every false return with actual data loss.

### Executed counterexamples

The fixture uses a synthetic project named UNSAVED_NEW_CUT, with OLDER_SAVED_CUT as its last persisted in-memory snapshot. It executes the real SaveManager, recovery receipt/mirror code, native beforeClose callback, and desktop beforeunload/pagehide callbacks. Primary persistence and the minimum project interface are controlled boundaries; no user project, Electron process, network, IndexedDB database, or disk save is touched.

| Scenario | Old behavior | Final candidate |
| --- | --- | --- |
| Primary write throws, localStorage throws, mirror returns 503 | Closes immediately; callback false; editor dirty; only older snapshot exists | One native choice; Keep Open leaves editor dirty and open; cloud cancel count 0 |
| Primary write never settles, local journal fails, mirror returns 503 | Closes at 2500 ms; callback pending; dirty latest snapshot has no durable sink | At 2500 ms shows choice; keeps editor open; cloud cancel count 0 |
| A timed-out save later succeeds after Keep Open | Window was already closed | New snapshot is saved, but late completion never closes the window |
| Primary save succeeds | Closes with the new snapshot saved | Closes only after the final acknowledgement; no failure choice |
| Primary save fails but local recovery succeeds | Closes despite explicit false | Keeps the window open; evidence distinguishes a recoverable journal from a fully failed set of sinks |
| Primary save succeeds but disk-copy acknowledgement is false | Closes anyway | Keeps the window open and honors false |
| Retry after a failed real save | No retry choice | Fresh save succeeds; final validation succeeds; exactly one cloud cleanup |
| CmdQ while all sinks fail | Closes and retains quit intent | Keeps editor open, clears main quit intent, and does not cancel cloud jobs |

### Cleanup/edit race found during review

The first policy fix still awaited cloud cleanup after a true save acknowledgement. During that wait the renderer remained editable. Root's review required a concrete counterexample.

A controlled test held the cleanup promise, changed the real SaveManager's active synthetic project to NEWER_UNSAVED_CUT, marked it dirty, and made subsequent persistence fail. The intermediate 7c99dc5 source closed with dirty=true, disk=UNSAVED_NEW_CUT, and no local or mirrored copy of the newer cut. The test failed.

The required 9892025 follow-up now calls the existing renderer beforeClose again after the bounded cleanup. The same failure leaves the newer edit in the open window. A successful final save writes NEWER_UNSAVED_CUT before closing. A hung final save gets its own 2500 ms deadline and cannot close later after Keep Open.

## Final close contract

- Each window has one active transaction. Repeated close/CmdQ requests during saving or a native choice share it.
- Only result === true permits the automatic path. False, missing hook, undefined/null, truthy non-Boolean values, rejection, and timeout require a native choice.
- Keep Open and a missing/rejected native dialog leave the editor open. The main process quitting flag is reset.
- Try Saving Again starts a fresh bounded attempt. A timed-out previous promise cannot approve that attempt.
- Close Without Saving deliberately permits discard; it is not a default or cancel action.
- Automatic close performs: initial true acknowledgement → bounded cloud cleanup → fresh bounded acknowledgement → close. No asynchronous main-process work is inserted between the final acknowledgement and the close call.
- Each save attempt is bounded to 2500 ms. Cloud cleanup is bounded to 2000 ms. User-requested retries are new attempts, rather than an unexplained infinite wait.
- A first failed save followed by Keep Open performs **zero calls** to /api/cloud/cancel-on-close.
- If an initial save succeeds, cleanup may run before a new edit causes final validation to fail. Keeping the window open then cannot undo that already attempted cleanup. This distinction is explicit and covered by the cleanup/edit test.
- Destroying a window invalidates pending approval. Late save, choice, or cleanup completions cannot close a different/later window.
- will-prevent-unload is overridden only after explicit save/discard permission.
- Closing the initial splash still works without renderer persistence. A per-window main-frame internal-navigation latch ends this exception permanently. The old !serverReady bypass was unsafe because recoverServer sets it false after editing; the crashed-renderer bypass has also been removed.

The navigation listener is installed before loadURL. It accepts the current Electron details Event fields and the deprecated positional URL/isMainFrame fields. Both forms are tested. API reference: https://www.electronjs.org/docs/latest/api/web-contents/#event-did-start-navigation .

## Verification and reproducibility

The final run is **30/30 PASS**, with no skipped tests, in approximately half a second of Node execution:

- 19 policy/main-binding tests: strict acknowledgement, failure/rejection, deadlines, retry, stale completion, native-dialog failure/defaults, explicit discard, bounded cleanup, disposal, safe startup, both navigation event forms, post-start server/crash failure, CmdQ cancellation/retry, close/prompt deduplication, DOM unload permission, and final validation.
- 11 actual-callback tests: failed/hung sinks, local-journal control, primary success, backup failure, retry, CmdQ, dirty edits during cleanup, final persistence success, and late completion of a final save.

The same 11 actual-callback assertions against baseline 2f12646 produce **10 FAIL / 1 PASS**. The passing case is the successful-save control. The isolated cleanup-race assertion against intermediate 7c99dc5 produces **1 FAIL**. These expected failures are retained as evidence, not suppressed.

From the repository root with its existing dependencies installed:

~~~sh
node --test desktop/test/close-guard.test.cjs desktop/test/close-durability.test.cjs

STUDIO_CLOSE_SOURCE_REF=2f12646f425d401d4a08a0050097964620e8a606 \
  node --test desktop/test/close-durability.test.cjs

STUDIO_CLOSE_SOURCE_REF=7c99dc55f2e391a0c2cf9d0be2b354b215b40477 \
  node --test --test-name-pattern='cleanup wait' desktop/test/close-durability.test.cjs
~~~

The optional source-ref mode reads both historical main.js and its matching close-guard.js, if present. The unchanged renderer modules are loaded from the working tree. The fixture transpiles these TypeScript modules with the repository's existing TypeScript dependency.

All five source/test files pass node --check. git diff --check passes. No full build/tsc/native suite was run by this department while root owned those gates.

Portable evidence:

- [Before: baseline contract failures](evidence/save-close-119/before-node.tap)
- [Before: intermediate cleanup/edit race](evidence/save-close-119/before-cleanup-race.tap)
- [After: 30 passing tests](evidence/save-close-119/after-node.tap)
- [Exact source commits and SHA-256 receipt](evidence/save-close-119/receipt.json)

## Independent review

Dept07 independently source-reviewed the final main.js/close-guard.js contract and found no concrete blocker. The review checked mandatory final validation, single cleanup across retries, late first/second promise suppression, Keep Open/choice-failure reset of main quit intent, disposal, and the navigation latch. It explicitly did not claim an independent rerun of the 30 tests or native execution.

Root's independent review found the intermediate cleanup/edit race. The counterexample and required correction are recorded above, rather than treating the first passing policy suite as sufficient.

## Root native acceptance

Use only root's isolated test profile and exact packaged source. Existing studioApp.testMenu('close-window-now') reaches BrowserWindow.close; no production IPC hook was added. Root confirmed accessibility control of the own QA process, allowing a real modal sheet to be inspected and clicked.

Keep the original renderer beforeClose hook for the real-save control. Controlled replacements are confined to that synthetic profile.

| Native scenario | Required observation |
| --- | --- |
| Hook returns false | Window remains; one native sheet; Keep Open is default and cancel; latest state remains |
| Escape/default Keep Open | Sheet dismisses, window remains usable; another close gets a fresh attempt |
| Hook rejects or is absent | Same guarded result; no silent close |
| Hook remains pending | Choice appears after the bounded wait; no hung/unexplained permanent closing state |
| Resolve that old hook after Keep Open | Window remains open |
| Repeat close/CmdQ while sheet is open | One sheet, one active transaction |
| First save fails; Retry restores original successful hook | Fresh save and final validation finish, then close |
| CmdQ then Keep Open | App remains; later CmdQ with successful save still quits |
| Explicit Close Without Saving | Only selecting that button permits discard |
| Original real-save hook with an edited synthetic project | Saved current state survives reopening; automatic success calls the hook again after cleanup |
| Initial splash before internal navigation | Close remains available |
| Post-start unavailable server/renderer | Does not take the splash bypass |

Native results, screenshots, exact packaged module hashes, and install acceptance belong to root's release report. This source report must not be used as a substitute for those observations.

## Scope and remaining boundaries

This patch protects ordinary native close and CmdQ against the confirmed failed-save paths. It does not change force quit, OS termination, power loss, or recovery after the renderer is already gone.

The existing render-process-gone handler offers/starts reload, and the unresponsive handler offers Wait/Reload and may crash the renderer before reloading. Those separate recovery paths and their existing save claims were not changed. No new automatic close exception was introduced for them.

The unchanged renderer API returns a Boolean, not a saved-revision token, and this patch does not freeze editor input. The explicit cleanup wait is now followed by fresh validation; native acceptance still needs to verify the ordinary Electron event sequence.

Other before-quit subscribers remain outside this production scope: own-gpu.js can hand back a lease and retry app.quit, while displays.js records its own quitting flag for secondary-display close handling. The tested cloud count concerns main.js's /api/cloud/cancel-on-close endpoint. These separate subscribers were source-read but not exercised against real GPU services or display windows here.

The follow-up backend audit will inspect cancellation ownership and project isolation independently. No claim is made here that the endpoint cancels only one project's jobs.
