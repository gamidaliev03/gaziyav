# RS119 — export stream error/close lifecycle

## Verdict and candidate

**Confirmed lifecycle defect, corrected with an observed-close barrier.** The export pump could remove its error listener while a queued destroy error still awaited delivery. The success path also treated finish as permission to publish a file before close, allowing a late closing error to arrive after a successful result.

- Baseline: **f81b183f79fca9cda7b1083d15478b110bb1784b**.
- Source and regression commit: **9cf9b9fedc3da628f6322693d4c4e624b904f6b4**.
- Worktree: /Users/comp/Development/gaziyav-review-117/stream-pump119.
- Branch: dev/chatgpt-119-stream-pump.
- Production change: only apps/web/src/export/server/files.ts, within writeBody.
- Existing RS111-02 tests were not changed or weakened.
- New tests: rs119-stream-close-lifecycle.test.ts and its fixtures/stream-close-lifecycle.ts helper.
- No dependencies, encoder settings, output formats, or export UI were changed.

Root's frozen 119 gate first reported 555 PASS / 1 FAIL. The failing RS111-02 Bun case raised ERR_UNHANDLED_ERROR wrapping AbortError: Cancelled from emitErrorNT. The existing Node 24 companion passed. The exact archived gate log and its SHA-256 are in the receipt; its relevant excerpt is included below.

## Root cause

At baseline, writeBody attached persistent error and close handlers before streaming. Its own outClosed flag changed only when onClose actually ran.

The failure cleanup nevertheless accepted either outClosed **or the stream's .closed property** as completion. The latter can become true before queued error and close events are delivered. Once cleanup saw it, finally removed the persistent error handler. The delayed destroy error was then emitted with no listener.

The success path had the same boundary error from another direction. onFinish resolved the end promise; finally removed the handlers; the code then fsynced and published the part. A subsequent close error could no longer reject that successful operation.

### The property/event distinction exists in real runtimes

A separate small probe uses the runtime's real node:stream Writable, not the controlled regression fixture. Its synchronous destroy callback returns an error, while error/close delivery remains queued.

Both **Node v24.22.0** and **Bun 1.2.18** report:

1. Immediately after destroy: closed=true, no observed error/close.
2. After another promise microtask: closed=true, still no observed error/close.
3. Later: error, then close.

The probe keeps a normal per-stream error listener and records these events. It installs no process-global error handler. This confirms that the controlled regression's ordering is a real stream contract boundary, not a Bun-only assumption.

## Deterministic before/after evidence

The original RS111-02 test was first run alone at the baseline and passed 2/2. That result was recorded, but was not used to dismiss the full-gate failure.

The new fixture calls the actual saveToFolder implementation. It replaces only the writable boundary with an EventEmitter-based stream whose close events are released explicitly. The .closed property becomes true before those events, matching the real-runtime ordering above. No timers or process-global uncaught/unhandled handlers determine the assertions.

It captures a direct emit("error") failure locally so that a missing listener becomes a deterministic test assertion; such a failure is never treated as success.

| Controlled scenario | Baseline before delivered close | Corrected behavior |
| --- | --- | --- |
| Abort during pending read | Operation already settled; error listener count 0; delayed AbortError emit throws | Operation remains pending with one error listener; AbortError remains the result; producer cancelled; part removed |
| ENOSPC during pending read, followed by a delayed EIO on close | Cleanup removes the listener before the delayed error | Listener remains through close; original ENOSPC object is preserved; secondary error does not replace it |
| finish followed by a delayed ENOSPC | Operation already succeeds; fsync count 2; final file already published; late error unhandled | No fsync or publication before close; close error rejects; no final file or part remains |
| Successful 128-chunk upload with drain backpressure | Publishes before close | Waits for close, then fsyncs and publishes the exact expected byte count |

These same cases run under Bun and in a separately bundled **actual Node 24 process**.

- Before: **0/2 tests pass**. Both runtime tests fail on premature settlement.
- After: **4/4 tests pass**, **182 assertions**, including both new runtime tests and the unchanged RS111-02 Bun/Node tests.
- The unchanged companion retains checks for real EACCES using a temporary 0555 directory, controlled ENOSPC, premature close, abort before/during transfer, backpressure, producer cancellation, part removal, and normal fsync/placement.
- All controlled failure scenarios have zero direct unhandled error emissions after the fix.
- Per-stream error/close listener counts return to zero.
- Measured listener peaks remain 2, including 128 chunks with drain handling. The pump's per-read failure waiter remains unchanged and O(1).

Tests create only owned synthetic files beneath a temporary directory and remove them afterward. No user project, application process, network service, real disk-full condition, or paid API is involved.

## Production correction

A small waitForClose helper now accepts only the locally observed outClosed flag or the future close event.

Failure cleanup destroys the output as before, then waits for that event while retaining the persistent error listener. It still rejects with the original operation error.

Successful finish now waits for observed close, checks the recorded stream error and abort signal, and only then proceeds to fsync and final placement. Thus a closing failure cannot be published as a successful export.

The helper is used only at stream completion/cleanup; no per-chunk listener or promise collection was added. fs.createWriteStream uses its default autoClose/emitClose behavior. No extra timers or failure suppression were introduced.

## Reproduction

From apps/web with the existing repository dependencies and Node 24 on PATH:

~~~sh
bun test src/export/__tests__/rs119-stream-close-lifecycle.test.ts \
  src/export/__tests__/rs111-02-stream-pump.test.ts
~~~

The new Node test bundles the same fixture with the existing Bun binary for the Node target, executes it using node, verifies v24.*, and applies the same assertions as the Bun case.

To reproduce the before result, use a separate worktree at f81b183, copy only the two new regression files from 9cf9b9f, and run that command. Do not revert an integration tree or weaken the assertions.

The real-runtime ordering probe can be executed independently:

~~~sh
node docs/quality/2026-12-review/evidence/stream-close-119/native-writable-order.mjs
bun docs/quality/2026-12-review/evidence/stream-close-119/native-writable-order.mjs
~~~

## Evidence

- [Root gate failure excerpt](evidence/stream-close-119/root-gate-excerpt.log)
- [Original test in isolation, before fix](evidence/stream-close-119/baseline-isolated.log)
- [New deterministic failures, before fix](evidence/stream-close-119/before-lifecycle.log)
- [Before facts: Bun](evidence/stream-close-119/before-bun.json) and [Node](evidence/stream-close-119/before-node.json)
- [Targeted four-test pass, after fix](evidence/stream-close-119/after-targeted.log)
- [After facts: Bun](evidence/stream-close-119/after-bun.json) and [Node](evidence/stream-close-119/after-node.json)
- [Real Writable ordering probe](evidence/stream-close-119/native-writable-order.mjs)
- [Real Writable facts: Bun](evidence/stream-close-119/native-writable-bun.json) and [Node](evidence/stream-close-119/native-writable-node.json)
- [Exact commits, source hashes, and archived gate-log hash](evidence/stream-close-119/receipt.json)

## Review and limits

Dept08 independently source-reviewed the final diff and found no concrete blocker. The review confirmed that the permanent onClose handler is registered before any completion waiter, that the error listener survives both finish→close and destroy→close, and that post-close error/abort checks precede publication. It found no new wait hang under the default fs.createWriteStream close behavior. The reviewer did not claim an independent runtime rerun.

The existing behavior of awaiting reader.cancel remains unchanged; a custom producer whose cancellation promise never settles is a separate concern. This patch introduces no such producer or new cancellation wait.

No full tsc/build or native export was run by this department. Root owns the exact-source full gates, packaging, native close/export acceptance, and installation. Targeted results here do not substitute for those release gates.
