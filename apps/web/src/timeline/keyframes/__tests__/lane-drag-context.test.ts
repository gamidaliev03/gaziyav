/* eslint-disable @typescript-eslint/no-unsafe-type-assertion, opencut/prefer-object-params -- DOM pointer stand-ins, real core managers */
import { beforeAll, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { TProject } from "@/project/types";
import type { SceneTracks, TimelineElement } from "@/timeline/types";
import type { LaneScale } from "../geometry";

let core: typeof import("@/core");
let scenes: typeof import("@/timeline/scenes");
let drag: typeof import("../drag");
let cancelInteraction: typeof import("@/editor/cancel-interaction").cancelInteraction;
beforeAll(async () => {
	await installOpenCutWasm();
	core = await import("@/core");
	scenes = await import("@/timeline/scenes");
	drag = await import("../drag");
	({ cancelInteraction } = await import("@/editor/cancel-interaction"));
	const storage = await import("@/services/storage/service");
	(storage.storageService as unknown as Record<string, unknown>).saveProject = async () => {};
});
const S = 120000, FPS = { numerator: 25, denominator: 1 };
const clip = (id: string, value = .25) => ({
	id, name: id, type: "video", mediaId: "source", startTime: 0, duration: 5 * S, trimStart: 0, trimEnd: 0, sourceDuration: 5 * S, params: { opacity: 1 },
	animations: { opacity: { keys: [{ id: "key-1", time: S, value, segmentToNext: "linear", tangentMode: "auto" }, { id: "key-2", time: 2 * S, value: .75, segmentToNext: "linear", tangentMode: "auto" }] } },
}) as unknown as TimelineElement;
const scale: LaneScale = { kind: "range", min: 0, max: 1, floor: 0, ceiling: 1, fitted: false };
type Editor = ReturnType<typeof core.EditorCore.getInstance>;
type Fixture = {
	editor: Editor;
	aId: string;
	bId: string;
	aTracks: SceneTracks;
	bTracks: SceneTracks;
	fire: (type: string, x: number, y?: number) => void;
	listeners: Map<string, Set<(event: unknown) => void>>;
	ends: () => number;
	clicks: () => number;
	getTracks: (id: string) => SceneTracks | undefined;
};
async function withDrag(kind: "key" | "handle", run: (f: Fixture) => Promise<void>, { sameIds = true, pending = false }: { sameIds?: boolean; pending?: boolean } = {}) {
	core.EditorCore.reset();
	const editor = core.EditorCore.getInstance();
	editor.save.stop();
	const a = scenes.buildDefaultScene({ name: "A", isMain: true }), b = scenes.buildDefaultScene({ name: "B", isMain: false });
	const element = clip("picture");
	a.tracks = { ...a.tracks, main: { ...a.tracks.main, elements: [element] } } as SceneTracks;
	b.tracks = { ...b.tracks, main: { ...b.tracks.main, id: sameIds ? a.tracks.main.id : b.tracks.main.id, elements: [clip(sameIds ? "picture" : "other", .45)] } } as SceneTracks;
	const project = { metadata: { id: "lane-drag-context", name: "Test", createdAt: new Date(0), updatedAt: new Date(0) }, scenes: [a, b], currentSceneId: a.id, version: 1, settings: { fps: FPS, canvasSize: { width: 1280, height: 720 }, background: { type: "color", color: "#000000" } } } as unknown as TProject;
	editor.project.setActiveProject({ project });
	editor.scenes.setScenes({ scenes: [a, b], activeSceneId: a.id });
	editor.command.clear();
	const listeners = new Map<string, Set<(event: unknown) => void>>();
	const win = {
		setTimeout, clearTimeout,
		addEventListener(type: string, fn: (event: unknown) => void) {
			const set = listeners.get(type) ?? new Set(); set.add(fn); listeners.set(type, set);
		},
		removeEventListener(type: string, fn: (event: unknown) => void) { listeners.get(type)?.delete(fn); },
	};
	const oldWindow = Object.getOwnPropertyDescriptor(globalThis, "window"), oldDoc = Object.getOwnPropertyDescriptor(globalThis, "document");
	const fire = (type: string, x: number, y = 50) => { for (const fn of [...(listeners.get(type) ?? [])]) fn({ pointerId: 1, clientX: x, clientY: y, buttons: type === "pointerup" ? 0 : 1, button: 0, isTrusted: true, shiftKey: false, altKey: false, preventDefault() {} }); };
	let endCount = 0, clickCount = 0;
	const getTracks = (id: string) => editor.scenes.getScenes().find(s => s.id === id)?.tracks;
	try {
		Object.defineProperty(globalThis, "window", { configurable: true, value: win });
		// The drag tip is purely cosmetic; skip it, track actual preview/commands through real editor.
		Object.defineProperty(globalThis, "document", { configurable: true, value: undefined });
		const key1 = { propertyPath: "opacity", keyframeId: "key-1" } as const;
		if (kind === "key") drag.startKeyDrag({
			trackId: a.tracks.main.id, element, keys: [key1, { propertyPath: "opacity", keyframeId: "key-2" }], grabbed: key1,
			pointerId: 1, startX: 100, startY: 50, pps: 50, copy: false, scaleOf: () => scale,
			axis: "time", onClick: () => { clickCount++; }, onEnd: () => { endCount++; },
		});
		else drag.startHandleDrag({
			trackId: a.tracks.main.id, element, path: "opacity", keyframeId: "key-1",
			pointerId: 1, startX: 100, startY: 50, pps: 50, side: "right",
			lane: { getBoundingClientRect: () => ({ left: 50, top: 10, height: 100 }) } as HTMLElement,
			scale, keyTime: S, keyValue: .25,
		});
		if (!pending) {
			fire("pointermove", 130, kind === "handle" ? 20 : 50);
			expect(editor.timeline.getPreviewTracks()).not.toEqual(a.tracks);
			expect(editor.scenes.getActiveScene().tracks).toEqual(a.tracks);
			expect(editor.command.depth()).toBe(0);
		}
		await run({ editor, aId: a.id, bId: b.id, aTracks: a.tracks, bTracks: b.tracks, fire, listeners, ends: () => endCount, clicks: () => clickCount, getTracks });
	} finally {
		cancelInteraction();
		editor.audio.dispose();
		if (oldWindow) Object.defineProperty(globalThis, "window", oldWindow); else Reflect.deleteProperty(globalThis, "window");
		if (oldDoc) Object.defineProperty(globalThis, "document", oldDoc); else Reflect.deleteProperty(globalThis, "document");
	}
}
for (const kind of ["key", "handle"] as const) {
	for (const back of [false, true]) {
		test(`${kind} lane drag cancelled A→B${back ? "→A" : ""}; stale pointer cannot change a key's time/value/handle in either scene`, async () => {
			await withDrag(kind, async ({ editor, aId, bId, aTracks, bTracks, fire, getTracks, listeners, ends }) => {
				await editor.scenes.switchToScene({ sceneId: bId });
				const detached = (listeners.get("pointermove")?.size ?? 0) === 0;
				const endAtSwitch = ends();
				if (back) await editor.scenes.switchToScene({ sceneId: aId });
				fire("pointermove", 150, 30); fire("pointerup", 160, 35);
				expect({ detached, endAtSwitch, depth: editor.command.depth(), a: getTracks(aId), b: getTracks(bId), preview: editor.timeline.getPreviewTracks() }).toEqual({
					detached: true, endAtSwitch: kind === "key" ? 1 : 0, depth: 0, a: aTracks, b: bTracks, preview: back ? aTracks : bTracks,
				});
			});
		});
	}
	test(`${kind} stays active for a same-project metadata update; commits once and Undo restores`, async () => {
		await withDrag(kind, async ({ editor, aTracks, bTracks, bId, fire, getTracks, listeners }) => {
			const project = editor.project.getActive()!;
			editor.project.setActiveProject({ project: { ...project, metadata: { ...project.metadata, name: "Rename" } } });
			expect(listeners.get("pointermove")?.size).toBe(1);
			fire("pointerup", 160, 35);
			expect(editor.scenes.getActiveScene().tracks).not.toEqual(aTracks);
			expect(editor.command.depth()).toBe(1);
			expect(getTracks(bId)).toEqual(bTracks);
			editor.command.undo();
			expect(editor.scenes.getActiveScene().tracks).toEqual(aTracks);
		});
	});
}
test("project replacement with matching legacy IDs must immediately remove expanded key preview", async () => {
	await withDrag("key", async ({ editor, aTracks, fire, listeners, ends }) => {
		const project = editor.project.getActive()!;
		editor.project.setActiveProject({ project: { ...project, metadata: { ...project.metadata, id: "different-project" } } });
		const detached = (listeners.get("pointermove")?.size ?? 0) === 0;
		const previewAtSwitch = editor.timeline.getPreviewTracks();
		fire("pointerup", 160);
		expect({ detached, previewAtSwitch, ends: ends(), depth: editor.command.depth(), tracks: editor.scenes.getActiveScene().tracks }).toEqual({ detached: true, previewAtSwitch: aTracks, ends: 1, depth: 0, tracks: aTracks });
	});
});
test("pending click after a switch to distinct IDs must not select a key from the old timeline", async () => {
	await withDrag("key", async ({ editor, bId, aTracks, bTracks, aId, getTracks, fire, ends, clicks }) => {
		await editor.scenes.switchToScene({ sceneId: bId });
		fire("pointerup", 100);
		expect({ ends: ends(), clicks: clicks(), depth: editor.command.depth(), a: getTracks(aId), b: getTracks(bId) }).toEqual({ ends: 1, clicks: 0, depth: 0, a: aTracks, b: bTracks });
	}, { sameIds: false, pending: true });
});
