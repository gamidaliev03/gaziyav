import { afterAll, afterEach, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import type { EditorCore } from "@/core";
import type { TProject } from "@/project/types";
import type { ElementInteractionDeps } from "@/timeline/controllers/element-interaction-controller";
import type { SceneTracks, TimelineElement, TimelineTrack } from "@/timeline/types";

const ROOT = process.env.GAZIYAV_TEST_SOURCE_ROOT || resolve(import.meta.dir, "../../../../..");
const WEB = join(ROOT, "apps/web");
const OUT = process.env.GAZIYAV_TIMELINE_BURST_OUTPUT;
const records: unknown[] = [];
const deadline = setTimeout(() => {
 console.error("Timeline preview probe exceeded its 20-second process budget");
 process.exit(124);
}, 20_000);
deadline.unref();
const globalKeys = ["document", "requestAnimationFrame", "cancelAnimationFrame", "fetch"] as const;
const originalGlobals = globalKeys.map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
let core: typeof import("@/core");
let wasm: typeof import("@/wasm");
let sceneModule: typeof import("@/timeline/scenes");
let controllerModule: typeof import("@/timeline/controllers/element-interaction-controller");
let altDrag: typeof import("@/actions/alt-drag-duplicate");
let cancellation: typeof import("@/editor/cancel-interaction");
let cleanupActive: (() => void) | null = null;
let editorActive: EditorCore | null = null;
let frameId = 0;
const frames = new Map<number, FrameRequestCallback>();
const blockedFetches: string[] = [];

// Pass through actual EventTarget dispatch while accounting for the controller's transient listeners.
class TrackedDocument extends EventTarget {
 private readonly listeners = new Map<string, Set<EventListenerOrEventListenerObject>>();
 get listenerCount() { return [...this.listeners.values()].reduce((sum, entries) => sum + entries.size, 0); }
 override addEventListener(type: string, callback: EventListenerOrEventListenerObject | null, options?: AddEventListenerOptions | boolean) {
  super.addEventListener(type, callback, options);
  if (!callback) return;
  const key = type + ":" + (typeof options === "boolean" ? options : !!options?.capture);
  const entries = this.listeners.get(key) ?? new Set<EventListenerOrEventListenerObject>();
  entries.add(callback);
  this.listeners.set(key, entries);
 }
 override removeEventListener(type: string, callback: EventListenerOrEventListenerObject | null, options?: EventListenerOptions | boolean) {
  super.removeEventListener(type, callback, options);
  if (!callback) return;
  const key = type + ":" + (typeof options === "boolean" ? options : !!options?.capture);
  this.listeners.get(key)?.delete(callback);
 }
}

beforeAll(async () => {
 Object.defineProperty(globalThis, "fetch", { configurable: true, value: async (input: RequestInfo | URL) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  blockedFetches.push(url);
  throw new Error("Unexpected fetch in isolated Timeline probe: " + url);
 } });
 const setup = await import(join(WEB, "src/commands/__tests__/wasm-setup.ts"));
 await setup.installOpenCutWasm();
 core = await import(join(WEB, "src/core"));
 wasm = await import(join(WEB, "src/wasm"));
 sceneModule = await import(join(WEB, "src/timeline/scenes"));
 altDrag = await import(join(WEB, "src/actions/alt-drag-duplicate"));
 cancellation = await import(join(WEB, "src/editor/cancel-interaction"));
 controllerModule = await import(join(WEB, "src/timeline/controllers/element-interaction-controller"));
 // Only the process-local clock and viewport are controlled. All drag, snap, placement and command code is real.
 Object.defineProperty(globalThis, "requestAnimationFrame", { configurable: true, value: (cb: FrameRequestCallback) => { const id = ++frameId; frames.set(id, cb); return id; } });
 Object.defineProperty(globalThis, "cancelAnimationFrame", { configurable: true, value: (id: number) => { frames.delete(id); } });
});
afterEach(() => {
 cleanupActive?.();
 cleanupActive = null;
 expect((document as unknown as TrackedDocument).listenerCount).toBe(0);
 expect(frames.size).toBe(0);
 expect(blockedFetches).toEqual([]);
 editorActive?.save.stop();
 editorActive = null;
 frames.clear();
});
afterAll(() => {
 cleanupActive?.();
 editorActive?.save.stop();
 core?.EditorCore.reset();
 clearTimeout(deadline);
 for (const [key, descriptor] of originalGlobals) {
  if (descriptor) Object.defineProperty(globalThis, key, descriptor);
  else Reflect.deleteProperty(globalThis, key);
 }
 const sourceFiles = [
  "src/timeline/controllers/element-interaction-controller.ts",
  "src/timeline/hooks/element/use-element-interaction.ts",
  "src/timeline/group-move/snap.ts",
  "src/timeline/group-move/resolve-move.ts",
  "src/timeline/components/drop-target.ts",
 ];
 const report = {
  sourceRoot: ROOT,
  blockedFetches,
  probeSha256: createHash("sha256").update(readFileSync(import.meta.path)).digest("hex"),
  runtime: { bun: process.versions.bun, nodeCompatibility: process.versions.node },
  sourceSha256: Object.fromEntries(sourceFiles.map((file) => [file, createHash("sha256").update(readFileSync(join(WEB, file))).digest("hex")])),
  mode: "actual controller + real Core/WASM/commands; deterministic frame queue and synthetic viewport; no browser or inference",
  records,
 };
 console.log("TIMELINE_PREVIEW_REPORT", JSON.stringify(report));
 if (OUT) { mkdirSync(dirname(OUT), { recursive: true }); writeFileSync(OUT, JSON.stringify(report, null, 2) + "\n"); }
});

const sec = (n: number) => wasm.mediaTime({ ticks: Math.round(n * wasm.TICKS_PER_SECOND) });
function clip(id: string, start: number): TimelineElement {
 return { id, name: id, type: "image", mediaId: "synthetic-image", startTime: sec(start), duration: sec(1), trimStart: sec(0), trimEnd: sec(0), params: {} } as TimelineElement;
}
function row(id: string, elements: TimelineElement[]): TimelineTrack {
 return { id, name: id, type: "video", muted: false, hidden: false, elements } as TimelineTrack;
}
function flushFrame() {
 const callbacks = [...frames.values()];
 frames.clear();
 for (const callback of callbacks) callback(16);
 return callbacks.length;
}
function makeFixture({ clips = 32, selectedCount = 1 }: { clips?: number; selectedCount?: number } = {}) {
 core.EditorCore.reset();
 const editor = core.EditorCore.getInstance();
 editorActive = editor;
 editor.save.stop();
 const scene = sceneModule.buildDefaultScene({ name: "Synthetic drag probe", isMain: true });
 const otherScene = sceneModule.buildDefaultScene({ name: "Synthetic second scene", isMain: false });
 editor.project.setActiveProject({ project: {
  metadata: { id: "qa-preview-burst-120", name: "Isolated drag probe", createdAt: new Date(0), updatedAt: new Date(0), duration: sec(0) },
  scenes: [scene, otherScene], currentSceneId: scene.id,
  settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1920, height: 1080 }, background: { type: "color", color: "#000000" } },
  version: 31,
 } });
 editor.scenes.initializeScenes({ scenes: [scene, otherScene], currentSceneId: scene.id });
 const overlay = row("overlay", Array.from({ length: clips }, (_, i) => clip("clip-" + i, 2 + i * 3)));
 const main = row("main", [{ ...clip("main-clip", 0), duration: sec(60) }]);
 const tracks = { overlay: [overlay], main, audio: [] } as SceneTracks;
 editor.timeline.updateTracks(tracks);
 editor.command.isRippleEnabled = false;
 editor.command.clear();
 editor.save.stop();
 const selected = Array.from({ length: selectedCount }, (_, i) => ({ trackId: "overlay", elementId: "clip-" + i * 2 }));
 editor.selection.setSelectedElements({ elements: selected });
 const documentTarget = new TrackedDocument();
 Object.defineProperty(globalThis, "document", { configurable: true, value: documentTarget });
 const counts = { activeUpdates: 0, snapResolutions: 0, dropResolutions: 0, builtViews: 0, notifications: 0, geometryReads: 0, sceneReads: 0, selectionCalls: 0, commits: 0, contextSubscriptions: 0 };
 const scroll = {
  scrollLeft: 0, scrollTop: 0,
  getBoundingClientRect: () => {
   counts.geometryReads++;
   return { x: 0, y: 0, left: 0, right: 1600, top: 0, bottom: 600, width: 1600, height: 600 } as DOMRect;
  },
 } as HTMLDivElement;
 let copying = false;
 let lastCommit: Parameters<ElementInteractionDeps["timeline"]["moveElements"]>[0] | null = null;
 const deps: ElementInteractionDeps = {
  context: {
   getSnapshot: () => ({ projectId: editor.project.getActiveOrNull()?.metadata.id ?? null, sessionRevision: editor.project.getSessionRevision(), sceneId: editor.scenes.getActiveSceneOrNull()?.id ?? null }),
   subscribe: (listener) => {
    const project = editor.project.subscribe(listener), scene = editor.scenes.subscribe(listener);
    counts.contextSubscriptions += 2;
    let active = true;
    return () => { project(); scene(); if (active) { active = false; counts.contextSubscriptions -= 2; } };
   },
  },
  viewport: { getZoomLevel: () => 1, getTracksScrollEl: () => scroll, getTracksContainerEl: () => scroll, getHeaderEl: () => null },
  input: { isShiftHeld: () => false },
  scene: { getTracks: () => { counts.sceneReads++; return editor.scenes.getActiveScene().tracks; }, getActiveFps: () => ({ numerator: 30, denominator: 1 }) },
  selection: {
   getSelected: () => editor.selection.getSelectedElements(),
   isSelected: (ref) => editor.selection.getSelectedElements().some((s) => s.trackId === ref.trackId && s.elementId === ref.elementId),
   groupOf: (ref) => [ref],
   select: (ref) => { counts.selectionCalls++; editor.selection.setSelectedElements({ elements: [ref] }); },
   handleClick: ({ trackId, elementId }) => editor.selection.setSelectedElements({ elements: [{ trackId, elementId }] }),
   clearSubselection: () => {
    const kind = editor.selection.getActiveSelectionKind();
    if (kind === "keyframes" || kind === "mask-points") editor.selection.clearMostSpecificSelection();
   },
  },
  playback: { getCurrentTime: () => sec(0) },
  timeline: { moveElements: (args) => { counts.commits++; lastCommit = args; altDrag.moveOrDuplicateOnAltDrag({ editor, ...args, duplicate: copying }); } },
  snap: { isEnabled: () => true },
  magnet: { getTrackId: () => null, getTrackRowRect: () => null, isCopy: () => copying, preview: () => {}, discardPreview: () => {}, commit: () => { throw new Error("Unexpected main reorder"); } },
 };
 const controller = new controllerModule.ElementInteractionController({ depsRef: { current: deps } });
 for (const [method, counter] of [
  ["updateActiveDrag", "activeUpdates"], ["snapResult", "snapResolutions"], ["updateDropTarget", "dropResolutions"], ["buildView", "builtViews"],
 ] as const) {
  const original = Reflect.get(controller, method);
  if (typeof original !== "function") throw new Error("Missing actual controller method " + method);
  Object.defineProperty(controller, method, { configurable: true, value: function(this: unknown, ...args: unknown[]) {
   counts[counter]++;
   return Reflect.apply(original, this, args);
  } });
 }
 const unsubscribe = controller.subscribe(() => { counts.notifications++; });
 const snapshot = () => ({ ...counts, documentListeners: documentTarget.listenerCount, pendingFrames: frames.size, view: controller.view, lastCommit });
 const mouse = (type: "mousemove" | "mouseup", x: number, y = 20) => {
  documentTarget.dispatchEvent(Object.assign(new Event(type), { clientX: x, clientY: y, buttons: type === "mouseup" ? 0 : 1 }));
 };
 const startX = 110; // 2 seconds + a 0.2-second grab offset at the real base 50 px/sec.
 const down = () => controller.onElementMouseDown({
  event: { button: 0, clientX: startX, clientY: 20, stopPropagation: () => {}, currentTarget: scroll } as never,
  element: overlay.elements[0], track: overlay,
 });
 const begin = () => { down(); mouse("mousemove", startX + 12); };
 cleanupActive = () => { controller.destroy(); unsubscribe(); editor.save.stop(); };
 return { editor, controller, tracks, otherScene, scroll, counts, snapshot, mouse, down, begin, startX, setCopy: (value: boolean) => { copying = value; }, key: (type = "keydown") => documentTarget.dispatchEvent(new Event(type)) };
}
const difference = (after: ReturnType<ReturnType<typeof makeFixture>["snapshot"]>, before: ReturnType<ReturnType<typeof makeFixture>["snapshot"]>) => ({
 activeUpdates: after.activeUpdates - before.activeUpdates,
 snapResolutions: after.snapResolutions - before.snapResolutions,
 dropResolutions: after.dropResolutions - before.dropResolutions,
 builtViews: after.builtViews - before.builtViews,
 notifications: after.notifications - before.notifications,
 geometryReads: after.geometryReads - before.geometryReads,
 sceneReads: after.sceneReads - before.sceneReads,
});

describe("bounded actual-controller preview cadence", () => {
 test("threshold and anchor selection remain synchronous", () => {
  const f = makeFixture();
  f.editor.selection.clearSelection();
  f.down();
  f.mouse("mousemove", f.startX + 3);
  expect(f.controller.isDragging).toBe(false);
  expect(f.counts.builtViews).toBe(0);
  f.mouse("mousemove", f.startX + 12);
  records.push({ name: "threshold", result: f.snapshot() });
  expect(f.controller.isDragging).toBe(true);
  expect(f.counts.selectionCalls).toBe(1);
  expect(f.counts.builtViews).toBe(1);
  expect(frames.size).toBe(0);
 });
 test("24 active moves within one frame perform one latest preview", () => {
  const f = makeFixture({ clips: 512, selectedCount: 8 });
  f.begin();
  const start = f.snapshot();
  let lastX = f.startX + 12;
  for (let i = 0; i < 24; i++) { lastX += 0.08; f.mouse("mousemove", lastX); }
  const during = f.snapshot();
  const flushed = flushFrame();
  const after = f.snapshot();
  records.push({ name: "burst-24", clips: 512, selectedCount: 8, during: difference(during, start), after: difference(after, start), queued: during.pendingFrames, flushed, lastX, lastView: after.view });
  expect(difference(during, start).activeUpdates).toBe(0);
  expect(during.pendingFrames).toBe(1);
  expect(flushed).toBe(1);
  expect(difference(after, start).dropResolutions).toBe(1);
  expect(difference(after, start).builtViews).toBe(1);
  expect(difference(after, start).notifications).toBe(1);
  expect(after.view.kind === "dragging" && after.view.currentMouseX).toBe(lastX);
 });
 test("release before the frame uses release coordinates and exact Undo", () => {
  const f = makeFixture();
  f.begin();
  f.mouse("mousemove", f.startX + 18);
  f.mouse("mouseup", f.startX + 30);
  const release = f.snapshot();
  const afterTracks = f.editor.scenes.getActiveScene().tracks;
  records.push({ name: "release", release, frameCallbacksAfterRelease: flushFrame() });
  expect(release.commits).toBe(1);
  expect(release.pendingFrames).toBe(0);
  expect(release.documentListeners).toBe(0);
  expect(release.contextSubscriptions).toBe(0);
  expect(afterTracks.overlay[0].elements.find((e) => e.id === "clip-0")?.startTime).toBe(sec(2.6));
  expect(f.controller.isActive).toBe(false);
  f.editor.command.undo();
  expect(f.editor.scenes.getActiveScene().tracks).toEqual(f.tracks);
 });
 test("same-coordinate auto-scroll is recomputed on the next frame", () => {
  const f = makeFixture();
  f.begin();
  const before = f.controller.view;
  f.scroll.scrollLeft = 50;
  f.mouse("mousemove", f.startX + 12);
  flushFrame();
  const after = f.controller.view;
  records.push({ name: "same-coordinate-scroll", before, after });
  expect(before.kind).toBe("dragging");
  expect(after.kind).toBe("dragging");
  if (before.kind !== "dragging" || after.kind !== "dragging") throw new Error("Missing drag");
  expect(after.currentMouseX).toBe(before.currentMouseX);
  expect(after.currentTime - before.currentTime).toBe(sec(1));
 });
 test("same-coordinate release flushes pending scroll work before commit", () => {
  const f = makeFixture();
  f.begin();
  const before = f.controller.view;
  if (before.kind !== "dragging") throw new Error("Missing drag");
  f.scroll.scrollLeft = 50;
  f.mouse("mousemove", f.startX + 12);
  f.mouse("mouseup", f.startX + 12);
  const result = f.snapshot();
  records.push({ name: "scroll-release", result, callbacksAfterRelease: flushFrame() });
  expect(result.pendingFrames).toBe(0);
  expect(result.documentListeners).toBe(0);
  expect(result.contextSubscriptions).toBe(0);
  expect(result.commits).toBe(1);
  expect(f.editor.scenes.getActiveScene().tracks.overlay[0].elements.find((e) => e.id === "clip-0")?.startTime).toBe(wasm.mediaTime({ ticks: before.currentTime + sec(1) }));
 });
 test("Alt while pending replans the latest pointer synchronously", () => {
  const f = makeFixture();
  f.begin();
  const lastX = f.startX + 22;
  f.mouse("mousemove", lastX);
  f.setCopy(true);
  f.key();
  const keyResult = f.snapshot();
  const callbacks = flushFrame();
  records.push({ name: "alt-pending", keyResult, callbacks });
  expect(keyResult.pendingFrames).toBe(0);
  expect(callbacks).toBe(0);
  expect(keyResult.view.kind === "dragging" && keyResult.view.currentMouseX).toBe(lastX);
  expect(keyResult.view.kind === "dragging" && keyResult.view.landing.some((p) => p.newTrackAt !== undefined)).toBe(true);
  const releasedX = lastX + 8;
  f.mouse("mousemove", releasedX);
  f.setCopy(false);
  f.key("keyup");
  const released = f.snapshot();
  records.push({ name: "alt-release-pending", released, callbacks: flushFrame() });
  expect(released.pendingFrames).toBe(0);
  expect(released.view.kind === "dragging" && released.view.currentMouseX).toBe(releasedX);
  expect(released.view.kind === "dragging" && released.view.landing.every((p) => p.newTrackAt === undefined)).toBe(true);
 });
 for (const how of ["cancel", "dispose", "escape"] as const) {
  test(how + " clears any pending frame and cannot commit later", () => {
   const f = makeFixture();
   f.begin();
   f.mouse("mousemove", f.startX + 22);
   if (how === "cancel") f.controller.cancel();
   if (how === "dispose") f.controller.destroy();
   if (how === "escape") expect(cancellation.cancelInteraction()).toBe(true);
   const stopped = f.snapshot();
   const callbacks = flushFrame();
   f.mouse("mouseup", f.startX + 22);
   const after = f.snapshot();
   records.push({ name: how, stopped, callbacks, after });
   expect(stopped.pendingFrames).toBe(0);
   expect(stopped.contextSubscriptions).toBe(0);
   expect(stopped.documentListeners).toBe(0);
   expect(callbacks).toBe(0);
   expect(after.activeUpdates).toBe(stopped.activeUpdates);
   expect(after.commits).toBe(0);
   expect(f.editor.scenes.getActiveScene().tracks).toEqual(f.tracks);
  });
 }
 test("same-context track notifications preserve the gesture and its one queued preview", () => {
  const f = makeFixture();
  f.begin();
  f.mouse("mousemove", f.startX + 22);
  const current = f.editor.scenes.getActiveScene().tracks;
  f.editor.timeline.updateTracks({ ...current, main: { ...current.main } });
  const pending = f.snapshot();
  records.push({ name: "same-context-notification", pending });
  expect(f.controller.isDragging).toBe(true);
  expect(pending.contextSubscriptions).toBe(2);
  expect(pending.pendingFrames).toBe(1);
  flushFrame();
  f.controller.cancel();
  expect(f.snapshot().contextSubscriptions).toBe(0);
 });
 test("real scene A → B → A cancels the queued gesture permanently", async () => {
  const f = makeFixture();
  const originScene = f.editor.scenes.getActiveScene().id;
  f.begin();
  f.mouse("mousemove", f.startX + 22);
  await f.editor.scenes.switchToScene({ sceneId: f.otherScene.id });
  await f.editor.scenes.switchToScene({ sceneId: originScene });
  const switched = f.snapshot();
  const callbacks = flushFrame();
  f.mouse("mouseup", f.startX + 22);
  records.push({ name: "scene-roundtrip", switched, callbacks, final: f.snapshot() });
  expect(f.controller.isActive).toBe(false);
  expect(switched.pendingFrames).toBe(0);
  expect(switched.contextSubscriptions).toBe(0);
  expect(switched.documentListeners).toBe(0);
  expect(callbacks).toBe(0);
  expect(f.counts.commits).toBe(0);
  expect(f.editor.scenes.getActiveScene().tracks).toEqual(f.tracks);
 });
 test("real project session A → B → A cannot revive queued work", () => {
  const f = makeFixture();
  const origin = { ...f.editor.project.getActive(), scenes: f.editor.scenes.getScenes(), currentSceneId: f.editor.scenes.getActiveScene().id };
  const initialSession = f.editor.project.getSessionRevision();
  f.begin();
  f.mouse("mousemove", f.startX + 22);
  const nextScene = sceneModule.buildDefaultScene({ name: "Other project", isMain: true });
  f.editor.project.setActiveProject({ project: { ...origin, metadata: { ...origin.metadata, id: "qa-preview-burst-other" }, scenes: [nextScene], currentSceneId: nextScene.id } });
  f.editor.scenes.initializeScenes({ scenes: [nextScene], currentSceneId: nextScene.id });
  f.editor.project.setActiveProject({ project: origin });
  f.editor.scenes.initializeScenes({ scenes: origin.scenes, currentSceneId: origin.currentSceneId });
  const switched = f.snapshot();
  const callbacks = flushFrame();
  f.mouse("mouseup", f.startX + 22);
  records.push({ name: "project-roundtrip", switched, callbacks, final: f.snapshot() });
  expect(f.editor.project.getSessionRevision()).not.toBe(initialSession);
  expect(f.controller.isActive).toBe(false);
  expect(switched.pendingFrames).toBe(0);
  expect(switched.contextSubscriptions).toBe(0);
  expect(switched.documentListeners).toBe(0);
  expect(callbacks).toBe(0);
  expect(f.counts.commits).toBe(0);
  expect(f.editor.scenes.getActiveScene().tracks).toEqual(f.tracks);
 });

 test("actual same-project reopen cancels pending work despite unchanged IDs", async () => {
  const f = makeFixture();
  const active = f.editor.project.getActive();
  const origin: TProject = { ...active, metadata: { ...active.metadata, thumbnail: "synthetic-thumbnail" }, scenes: [f.editor.scenes.getActiveScene()], currentSceneId: f.editor.scenes.getActiveScene().id, timelineModel: 1 };
  const initialSession = f.editor.project.getSessionRevision();
  const storage = await import(join(WEB, "src/services/storage/service"));
  const boundaries = f.editor.project as unknown as {
   ensureStorageMigrations: () => Promise<void>;
   findNewerRecoveryJournal: () => Promise<null>;
   backupInBackground: () => void;
  };
  // In-memory persistence boundary only: real loadProject/openProject, scene clearing and lifetime notifications run.
  const mocks = [
   spyOn(boundaries, "ensureStorageMigrations").mockResolvedValue(undefined),
   spyOn(boundaries, "findNewerRecoveryJournal").mockResolvedValue(null),
   spyOn(boundaries, "backupInBackground").mockImplementation(() => {}),
   spyOn(storage.storageService, "loadProjectOrBackup").mockResolvedValue({ project: origin }),
   spyOn(f.editor.media, "loadProjectMedia").mockResolvedValue(undefined),
  ];
  try {
   f.begin();
   f.mouse("mousemove", f.startX + 22);
   await f.editor.project.loadProject({ id: origin.metadata.id });
  } finally {
   f.editor.save.stop();
   for (const mock of mocks) mock.mockRestore();
  }
  const replaced = f.snapshot();
  const callbacks = flushFrame();
  f.mouse("mouseup", f.startX + 22);
  records.push({ name: "same-project-session", replaced, callbacks, final: f.snapshot() });
  expect(f.editor.project.getActive().metadata.id).toBe(origin.metadata.id);
  expect(f.editor.project.getSessionRevision()).not.toBe(initialSession);
  expect(f.controller.isActive).toBe(false);
  expect(replaced.pendingFrames).toBe(0);
  expect(replaced.contextSubscriptions).toBe(0);
  expect(replaced.documentListeners).toBe(0);
  expect(callbacks).toBe(0);
  expect(f.counts.commits).toBe(0);
  expect(f.editor.scenes.getActiveScene().tracks).toEqual(f.tracks);
 });
});
