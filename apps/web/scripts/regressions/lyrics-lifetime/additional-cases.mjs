import assert from "node:assert/strict";
export async function runAdditionalCases({ record, click, start, finish, snapshot, flush, evalJs, waitFor, changed, compact }) {
 await record("Cancel releases immediately; old progress/error/finally cannot overwrite the retry", async (d) => {
  const initial = await snapshot();
  await start();
  await click("[data-lyrics-cancel]");
  const cancelled = await snapshot(); d.cancelled = compact(cancelled);
  assert.equal(cancelled.disabled, false, "Cancel must not wait for the cancelled promise");
  assert.deepEqual(cancelled.subscriptions, initial.subscriptions, "Cancel releases ownership listeners");
  await click("[data-lyrics-generate]");
  await waitFor("window.__LYRICS_BACKEND__.requests.length === 2");
  await evalJs('window.__LYRICS_BACKEND__.requests[1].progress("Current retry", 0.42)'); await flush();
  const retry = await snapshot();
  await evalJs('window.__LYRICS_BACKEND__.requests[0].progress("Stale progress", 0.99); window.__LYRICS_BACKEND__.requests[0].reject("Stale failure")'); await flush();
  const late = await snapshot(); d.late = compact(late);
  assert.equal(late.disabled, true);
  assert.equal(late.status, retry.status);
  assert.equal(late.requests[1].aborted, false);
  assert.equal(late.toasts.some((t) => t?.includes("Stale failure")), false);
  assert.deepEqual(late.subscriptions, retry.subscriptions);
  assert.equal(changed(initial, late), false);
  await finish(1, "Successful retry");
  const completed = await snapshot(); d.completed = compact(completed);
  assert.equal(completed.disabled, false);
  assert.deepEqual(completed.subscriptions, initial.subscriptions);
  await evalJs("window.__LYRICS_QA__.undo()"); await flush();
  assert.deepEqual((await snapshot()).projects, initial.projects);
 });
 await record("B can start after A is cancelled; an old resolve cannot finish B", async (d) => {
  await start({ replace: true });
  await evalJs('window.__LYRICS_QA__.activate("B")'); await flush();
  const initialB = await snapshot(); d.before = compact(initialB);
  assert.equal(initialB.disabled, false);
  await click("[data-lyrics-generate]");
  await waitFor("window.__LYRICS_BACKEND__.requests.length === 2");
  await evalJs('window.__LYRICS_BACKEND__.requests[1].progress("B recognition", 0.25)'); await flush();
  const pendingB = await snapshot();
  await finish(0, "Old A completion");
  const oldDone = await snapshot(); d.oldDone = compact(oldDone);
  assert.equal(changed(initialB, oldDone), false);
  assert.equal(oldDone.status, pendingB.status);
  assert.equal(oldDone.disabled, true);
  assert.equal(oldDone.requests[1].aborted, false);
  await finish(1, "Current B completion");
  const completed = await snapshot(); d.completed = compact(completed);
  assert.equal(completed.projects.B[0].tracks.overlay.some((t) => t.elements.some((e) => e.params.content === "Current B completion")), true);
  assert.deepEqual(completed.mixes[1].media, ["music-B"]);
  assert.deepEqual(completed.projects.A, initialB.projects.A);
  await evalJs("window.__LYRICS_QA__.undo()"); await flush();
  assert.deepEqual((await snapshot()).projects, initialB.projects);
 });
 for (const action of ["cancel", "project", "unmount"]) {
  await record(`held mix + ${action}: no later recognition starts`, async (d) => {
   const initial = await snapshot();
   await evalJs("window.__LYRICS_BACKEND__.holdMix = true");
   await click("[data-lyrics-generate]");
   await waitFor("window.__LYRICS_BACKEND__.mixes.length === 1");
   if (action === "cancel") await click("[data-lyrics-cancel]");
   if (action === "project") await evalJs('window.__LYRICS_QA__.activate("B")');
   if (action === "unmount") {
    await evalJs('window.__LYRICS_QA__.setSection("add")'); await flush();
    await evalJs('window.__LYRICS_QA__.setSection("lyrics")');
   }
   await flush();
   const stopped = await snapshot(); d.stopped = compact(stopped);
   assert.equal(stopped.disabled, false);
   assert.deepEqual(stopped.subscriptions, initial.subscriptions);
   await evalJs("window.__LYRICS_BACKEND__.mixes[0].resolve()"); await flush();
   const settled = await snapshot(); d.settled = compact(settled);
   assert.equal(settled.requests.length, 0, "A cancelled mix must not start a transcription job");
   assert.equal(changed(stopped, settled), false);
   assert.equal(settled.disabled, false);
  });
 }
 await record("current failure releases listeners; retry and Undo still work", async (d) => {
  const initial = await snapshot();
  await start();
  await evalJs('window.__LYRICS_BACKEND__.requests[0].reject("Controlled current failure")'); await flush();
  const failed = await snapshot(); d.failed = compact(failed);
  assert.equal(failed.disabled, false);
  assert.deepEqual(failed.subscriptions, initial.subscriptions);
  assert.equal(changed(initial, failed), false);
  assert.equal(failed.toasts.some((t) => t?.includes("Controlled current failure")), true);
  await click("[data-lyrics-generate]");
  await waitFor("window.__LYRICS_BACKEND__.requests.length === 2");
  await finish(1, "Recovered lyrics");
  assert.deepEqual((await snapshot()).subscriptions, initial.subscriptions);
  await evalJs("window.__LYRICS_QA__.undo()"); await flush();
  assert.deepEqual((await snapshot()).projects, initial.projects);
 });
}
