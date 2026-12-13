import assert from "node:assert/strict";
import { runAdditionalCases } from "./additional-cases.mjs";
const sleep = (ms = 40) => new Promise((r) => setTimeout(r, ms));
const compact = (s) => ({
 activeProject: s.activeProject, activeScene: s.activeScene, session: s.session,
 requests: s.requests, status: s.status, disabled: s.disabled, subscriptions: s.subscriptions, toasts: s.toasts,
 projects: Object.fromEntries(Object.entries(s.projects).map(([id, scenes]) => [id, scenes.map((scene) => ({
  name: scene.name, texts: scene.tracks.overlay.filter((t) => t.type === "text").flatMap((t) => t.elements.map((e) => ({
   text: e.params.content, lyric: e.params["caption.lyrics"], startTime: e.startTime, duration: e.duration,
  }))),
 }))])),
});
export async function runCases({ evalJs, cdp, openView, shot, baseline }) {
 const results = [];
 const flush = () => evalJs("new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))");
 const snapshot = () => evalJs("window.__LYRICS_QA__.snapshot()");
 const waitFor = async (expression) => {
  for (let i = 0; i < 100; i++) { if (await evalJs(expression)) return; await sleep(25); }
  throw new Error("Timed out: " + expression);
 };
 const click = async (selector) => {
  const point = await evalJs(`(() => {const n=document.querySelector(${JSON.stringify(selector)});if(!n)throw new Error("Missing target");const r=n.getBoundingClientRect();if(!n.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)))throw new Error("Target not hittable");return {x:r.left+r.width/2,y:r.top+r.height/2};})()`);
  await cdp("Input.dispatchMouseEvent", { type: "mousePressed", button: "left", clickCount: 1, ...point });
  await cdp("Input.dispatchMouseEvent", { type: "mouseReleased", button: "left", clickCount: 1, ...point });
  await flush();
 };
 const start = async ({ replace = false } = {}) => {
  if (replace) await click("#lyrics-replace");
  await click("[data-lyrics-generate]");
  await waitFor("window.__LYRICS_BACKEND__.requests.length > 0");
 };
 const finish = async (index = 0, text = "Late A lyrics") => {
  await evalJs(`window.__LYRICS_BACKEND__.requests[${index}].resolve(${JSON.stringify(text)})`);
  await flush();
 };
 const record = async (name, run) => {
  const details = {};
  try {
   await openView("captions", { width: 720, height: 600, lang: "ru" });
   await waitFor("Boolean(window.__ready)");
   await run(details);
   results.push({ name, status: "PASS", details });
  } catch (error) {
   details.observed = compact(await snapshot());
   results.push({ name, status: "FAIL", error: String(error.message ?? error), details });
  }
  console.log("[CASE]", name, results.at(-1).status);
 };
 const changed = (before, after) => JSON.stringify(before.projects) !== JSON.stringify(after.projects);
 for (const replace of [false, true]) {
  await record(`project A → B late completion, replace=${replace}`, async (d) => {
   await start({ replace });
   await evalJs('window.__LYRICS_QA__.activate("B")');
   const before = await snapshot();
   d.before = compact(before);
   await finish();
   const after = await snapshot();
   d.after = compact(after);
   d.screenshot = await shot(`${baseline ? "before" : "after"}-project-switch-${replace ? "replace" : "add"}.png`);
   assert.equal(changed(before, after), false, "Late A completion mutated project B");
   assert.equal(after.requests[0].aborted, true, "Project switch must abort the old recognition");
  });
 }
 for (const roundTrip of [false, true]) {
  await record(`scene A1 → A2${roundTrip ? " → A1" : ""} invalidates old lyrics`, async (d) => {
   await start({ replace: true });
   await evalJs('window.__LYRICS_QA__.switchScene("A2")');
   if (roundTrip) await evalJs('window.__LYRICS_QA__.switchScene("A1")');
   const before = await snapshot();
   d.before = compact(before);
   await finish();
   const after = await snapshot(); d.after = compact(after);
   assert.equal(changed(before, after), false, "Late completion mutated a different scene/session");
   assert.equal(after.requests[0].aborted, true);
  });
 }
 await record("project A → B → A rejects a previous editor session", async (d) => {
  await start();
  const original = await snapshot();
  await evalJs('window.__LYRICS_QA__.activate("B"); window.__LYRICS_QA__.activate("A")');
  const before = await snapshot(); d.before = compact(before);
  assert.notEqual(before.session, original.session);
  await finish();
  const after = await snapshot(); d.after = compact(after);
  assert.equal(changed(before, after), false, "Late completion mutated a reopened project");
  assert.equal(after.requests[0].aborted, true);
 });
 await record("unmount and remount ignores an old completion", async (d) => {
  await start();
  await evalJs('window.__LYRICS_QA__.setSection("add")'); await flush();
  await evalJs('window.__LYRICS_QA__.setSection("lyrics")'); await flush();
  const before = await snapshot(); d.before = compact(before);
  await finish();
  const after = await snapshot(); d.after = compact(after);
  assert.equal(changed(before, after), false, "Unmounted lyrics handler inserted into the live scene");
  assert.equal(after.requests[0].aborted, true);
 });
 await record("explicit Cancel suppresses a provider that resolves late", async (d) => {
  await start();
  const before = await snapshot(); d.before = compact(before);
  await click("[data-lyrics-cancel]");
  await finish();
  const after = await snapshot(); d.after = compact(after);
  assert.equal(changed(before, after), false);
  assert.equal(after.requests[0].aborted, true);
  assert.equal(after.requests[0].aborts, 1);
  assert.equal(after.disabled, false);
 });
 await record("same-project completion inserts real lyrics and Undo restores exactly", async (d) => {
  const before = await snapshot(); d.before = compact(before);
  await start({ replace: true });
  await finish(0, "Current A lyrics");
  const after = await snapshot(); d.after = compact(after);
  assert.equal(changed(before, after), true);
  assert.equal(after.requests[0].aborted, false);
  const current = after.projects.A.find((s) => s.name === "A1");
  assert.equal(current.tracks.overlay.some((t) => t.elements.some((e) => e.params.content === "Current A lyrics")), true);
  assert.equal(after.mixes[0].tracks.main.elements.length, 0);
  assert.equal(after.mixes[0].tracks.audio.length, 1);
  assert.equal(after.mixes[0].tracks.audio[0].elements[0].startTime, 240000);
  assert.deepEqual(after.mixes[0].media, ["music-A"]);
  await evalJs("window.__LYRICS_QA__.undo()"); await flush();
  const undone = await snapshot(); d.undone = compact(undone);
  assert.deepEqual(undone.projects, before.projects, "Undo must restore all original tracks");
 });
 await runAdditionalCases({ record, click, start, finish, snapshot, flush, evalJs, waitFor, changed, compact });
 return results;
}
