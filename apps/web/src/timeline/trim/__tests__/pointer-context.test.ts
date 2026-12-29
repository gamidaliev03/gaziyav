import { beforeAll, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { TProject } from "@/project/types";
import type { SceneTracks, TimelineElement } from "@/timeline/types";

let core: typeof import("@/core");
let scenes: typeof import("@/timeline/scenes");
let pointer: typeof import("../pointer");
let store: typeof import("../store");
let timelineStore: typeof import("@/timeline/timeline-store");
beforeAll(async () => {
	await installOpenCutWasm();
	core = await import("@/core");
	scenes = await import("@/timeline/scenes");
	pointer = await import("../pointer");
	store = await import("../store");
	timelineStore = await import("@/timeline/timeline-store");
	const storage = await import("@/services/storage/service");
	(storage.storageService as unknown as Record<string, unknown>).saveProject = async () => {};
});

const S = 120000, FPS = { numerator: 25, denominator: 1 };
const picture = (id: string, start: number) => ({
	id, name: id, type: "video", mediaId: id, isSourceAudioEnabled: false, startTime: start * S,
	duration: 4 * S, trimStart: 2 * S, trimEnd: 4 * S, sourceDuration: 10 * S, params: {},
}) as unknown as TimelineElement;
const sound = (clip: TimelineElement) => ({
	...clip, id: "sound-" + clip.id, type: "audio", sourceType: "upload", detachedFrom: clip.id,
}) as unknown as TimelineElement;

class FakeElement extends EventTarget {
	dataset: Record<string, string> = {};
	scrollLeft = 0;
	parentElement: FakeElement | null = null;
	constructor(private readonly ancestors: Record<string, FakeElement> = {}) { super(); }
	closest(selector: string) { return this.ancestors[selector] ?? null; }
	getBoundingClientRect() { return { left: 0, top: 0 }; }
	hasAttribute(name: string) { return name in this.dataset; }
	matches() { return true; }
}

type Editor = ReturnType<typeof core.EditorCore.getInstance>;
type Fixture = {
	editor: Editor; controller: InstanceType<typeof pointer.TrimPointer>;
	aId: string; bId: string; initialA: SceneTracks; initialB: SceneTracks;
	doc: EventTarget & { documentElement: FakeElement };
	fire: (name: string, x: number, buttons?: number, modifiers?: { shiftKey?: boolean; metaKey?: boolean; button?: number }) => void;
	key: (name: "keydown" | "keyup", key: "Shift" | "Meta", held: boolean) => void;
	scroll: (left: number, mode?: "sync" | "queued" | "silent") => void;
	interrupt: (type: "blur" | "pointercancel") => void;
	press: () => void;
};
async function withRoll(run: (fixture: Fixture) => Promise<void>, { snap = false, initialMove = true }: { snap?: boolean; initialMove?: boolean } = {}) {
	core.EditorCore.reset();
	const editor = core.EditorCore.getInstance();
	editor.save.stop();
	const a = scenes.buildDefaultScene({ name: "A", isMain: true });
	const b = scenes.buildDefaultScene({ name: "B", isMain: false });
	const clips = [picture("a", 0), picture("b", 4)];
	a.tracks = { ...a.tracks, main: { ...a.tracks.main, elements: clips }, audio: [{ id: "sounds", name: "Sounds", type: "audio", elements: clips.map(sound), muted: false }] } as SceneTracks;
	// Stronger legacy fixture: deliberately reuse track and clip IDs between distinct timelines.
	b.tracks = structuredClone(a.tracks);
	const project = { metadata: { id: "advanced-trim-context", name: "Test", createdAt: new Date(0), updatedAt: new Date(0) }, scenes: [a, b], currentSceneId: a.id, version: 1, settings: { fps: FPS, canvasSize: { width: 1280, height: 720 }, background: { type: "color", color: "#000000" } } } as unknown as TProject;
	editor.project.setActiveProject({ project });
	editor.scenes.setScenes({ scenes: [a, b], activeSceneId: a.id });
	editor.command.isRippleEnabled = true;
	editor.command.linkage = { enabled: true, kinds: ["audio"] };
	editor.command.clear();
	const initialA = editor.scenes.getActiveScene().tracks, initialB = b.tracks;
	const scroller = new FakeElement();
	const row = new FakeElement();
	row.dataset.timelineTrackRow = initialA.main.id;
	const wrapper = new FakeElement();
	wrapper.dataset.timelineElementId = clips[0].id;
	const button = new FakeElement();
	const handle = new FakeElement({ "[data-timeline-track-row]": row, "[data-timeline-element-id]": wrapper, button });
	const doc = Object.assign(new EventTarget(), { documentElement: new FakeElement(), activeElement: null, body: new FakeElement() });
	const win = Object.assign(new EventTarget(), { setTimeout, clearTimeout });
	const frames = new Map<number, FrameRequestCallback>();
	let next = 1;
	const globals = { document: doc, window: win, HTMLElement: FakeElement, SVGElement: FakeElement, requestAnimationFrame: (fn: FrameRequestCallback) => { const id = next++; frames.set(id, fn); return id; }, cancelAnimationFrame: (id: number) => frames.delete(id) };
	const previous = new Map<string, PropertyDescriptor | undefined>();
	const controller = new pointer.TrimPointer({ editor, getScroller: () => scroller as unknown as HTMLElement, getPps: () => 100 });
	const oldTool = timelineStore.useTimelineStore.getState().tool;
	const oldSnapping = timelineStore.useTimelineStore.getState().snappingEnabled;
	const flushFrames = () => {
		const scheduled = [...frames.values()];
		frames.clear();
		for (const fn of scheduled) fn(performance.now());
	};
	const fire = (name: string, x: number, buttons = name === "mouseup" ? 0 : 1, modifiers: { shiftKey?: boolean; metaKey?: boolean; button?: number } = {}) => {
		const event = Object.assign(new Event(name), { clientX: x, clientY: 20, button: 0, buttons, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...modifiers });
		doc.dispatchEvent(event);
		flushFrames();
		if (name === "mouseup") win.dispatchEvent(new Event("click"));
	};
	const key = (name: "keydown" | "keyup", key: "Shift" | "Meta", held: boolean) => {
		doc.dispatchEvent(Object.assign(new Event(name), { key, shiftKey: key === "Shift" && held, metaKey: key === "Meta" && held, altKey: false }));
		flushFrames();
	};
	const scroll = (left: number, mode: "sync" | "queued" | "silent" = "sync") => {
		scroller.scrollLeft = left;
		if (mode !== "silent") scroller.dispatchEvent(new Event("scroll"));
		if (mode === "sync") flushFrames();
	};
	const interrupt = (type: "blur" | "pointercancel") => {
		(type === "blur" ? win : doc).dispatchEvent(new Event(type));
		flushFrames();
	};
	const press = () => {
		(controller as unknown as { onDown(event: MouseEvent): void }).onDown({
			target: handle, clientX: 400, clientY: 20, button: 0, buttons: 1, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false,
			stopPropagation() {}, preventDefault() {},
		} as unknown as MouseEvent);
	};
	let detach: (() => void) | undefined;
	try {
		for (const [key, value] of Object.entries(globals)) {
			previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
			Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
		}
		timelineStore.useTimelineStore.setState({ tool: "trim", snappingEnabled: snap });
		if (snap) editor.playback.seek({ time: 4.6 * S as never });
		detach = controller.attach(scroller as unknown as HTMLElement);
		store.useTrimUi.getState().select(null);
		// Minimal DOM hit targets, real pointer, zone classification, TrimSession, linkage, and scene managers.
		press();
		if (initialMove) {
			fire("mousemove", snap ? 454 : 450);
			expect(store.useTrimUi.getState().readout?.kind).toBe("roll");
			expect(Number(editor.timeline.getPreviewTracks()!.main.elements[0].duration)).toBe((snap ? 4.6 : 4.52) * S);
		} else {
			expect(editor.timeline.isPreviewActive()).toBe(false);
			expect(store.useTrimUi.getState().readout).toBeNull();
		}
		expect(controller.isDragging).toBe(true);
		expect(doc.documentElement.dataset.trimDrag).toBe("roll");
		expect(editor.scenes.getActiveScene().tracks).toBe(initialA);
		expect(editor.command.depth()).toBe(0);
		await run({ editor, controller, aId: a.id, bId: b.id, initialA, initialB, doc, fire, key, scroll, interrupt, press });
	} finally {
		detach?.();
		controller.cancel();
		// In the outside-window case no click comes back; let the real click-suppression timer expire.
		await new Promise((resolve) => setTimeout(resolve, 1));
		editor.audio.dispose();
		store.useTrimUi.getState().select(null);
		timelineStore.useTimelineStore.setState({ tool: oldTool, snappingEnabled: oldSnapping });
		for (const [key, descriptor] of previous) {
			if (descriptor) Object.defineProperty(globalThis, key, descriptor);
			else delete (globalThis as unknown as Record<string, unknown>)[key];
		}
	}
}

for (const back of [false, true]) {
	test(`held Roll is cancelled A→B${back ? "→A" : ""}; no stale two-up, geometry, selection or history`, async () => {
		await withRoll(async ({ editor, controller, aId, bId, initialA, initialB, doc, fire }) => {
			await editor.scenes.switchToScene({ sceneId: bId });
			const cancelled = !controller.isDragging, markerGone = doc.documentElement.dataset.trimDrag === undefined;
			const clearReadout = store.useTrimUi.getState().readout === null, clearTwoUp = store.useTrimUi.getState().twoUp === null;
			if (back) await editor.scenes.switchToScene({ sceneId: aId });
			fire("mousemove", 480);
			const noStalePreview = !editor.timeline.isPreviewActive();
			fire("mouseup", 490);
			const observed = {
				cancelled, markerGone, clearReadout, clearTwoUp, noStalePreview, depth: editor.command.depth(),
				a: editor.scenes.getScenes().find((s) => s.id === aId)?.tracks, b: editor.scenes.getScenes().find((s) => s.id === bId)?.tracks,
				picked: store.useTrimUi.getState().selection,
			};
			expect(observed).toEqual({ cancelled: true, markerGone: true, clearReadout: true, clearTwoUp: true, noStalePreview: true, depth: 0, a: initialA, b: initialB, picked: null });
		});
	});
}

test("same-project metadata refresh leaves the held Roll active; current preview commits once and Undo restores", async () => {
	await withRoll(async ({ editor, controller, bId, initialA, initialB, fire }) => {
		const project = editor.project.getActive()!;
		editor.project.setActiveProject({ project: { ...project, metadata: { ...project.metadata, name: "Renamed" } } });
		expect(controller.isDragging).toBe(true);
		fire("mousemove", 480);
		const preview = editor.timeline.getPreviewTracks()!;
		expect(Number(preview.main.elements[0].duration)).toBe(4.8 * S);
		expect(Number(preview.audio[0].elements[0].duration)).toBe(4.8 * S);
		fire("mouseup", 480);
		expect(editor.scenes.getActiveScene().tracks).toEqual(preview);
		expect(editor.command.depth()).toBe(1);
		expect(editor.scenes.getScenes().find((s) => s.id === bId)?.tracks).toEqual(initialB);
		editor.command.undo();
		expect(editor.scenes.getActiveScene().tracks).toEqual(initialA);
	});
});

const rollPreview = (editor: Editor) => {
	const tracks = editor.timeline.getPreviewTracks()!;
	return { video: Number(tracks.main.elements[0].duration), sound: Number(tracks.audio[0].elements[0].duration), snap: store.useTrimUi.getState().snapTime, delta: store.useTrimUi.getState().readout?.delta };
};
const snapped = { video: 4.6 * S, sound: 4.6 * S, snap: 4.6 * S, delta: .6 * S };
const unsnapped = { video: 4.56 * S, sound: 4.56 * S, snap: null, delta: .56 * S };

for (const mod of ["Shift", "Meta"] as const) {
	test(`stationary Roll: ${mod} immediately removes playhead snap and releasing it restores the exact preview`, async () => {
		await withRoll(async ({ editor, key, fire, initialA }) => {
			expect(rollPreview(editor)).toEqual(snapped);
			key("keydown", mod, true);
			const free = rollPreview(editor);
			key("keyup", mod, false);
			const restored = rollPreview(editor);
			fire("mouseup", 454);
			const duration = Number(editor.scenes.getActiveScene().tracks.main.elements[0].duration);
			expect({ free, restored, duration, depth: editor.command.depth() }).toEqual({ free: unsnapped, restored: snapped, duration: 4.6 * S, depth: 1 });
			editor.command.undo();
			expect(editor.scenes.getActiveScene().tracks).toEqual(initialA);
		}, { snap: true });
	});
}

test("same-x release with changed actual modifier commits un-snapped Roll, including detached audio and one Undo", async () => {
	await withRoll(async ({ editor, fire, initialA }) => {
		expect(rollPreview(editor)).toEqual(snapped);
		// The release itself carries the authoritative modifier even if no key event reached this document.
		fire("mouseup", 454, 0, { shiftKey: true });
		const tracks = editor.scenes.getActiveScene().tracks;
		expect({ video: Number(tracks.main.elements[0].duration), sound: Number(tracks.audio[0].elements[0].duration), depth: editor.command.depth() }).toEqual({ video: unsnapped.video, sound: unsnapped.sound, depth: 1 });
		editor.command.undo();
		expect(editor.scenes.getActiveScene().tracks).toEqual(initialA);
	}, { snap: true });
});

test("lost release outside the window retains the last held position and modifier, not the returning pointer", async () => {
	await withRoll(async ({ editor, fire, initialA }) => {
		// The gesture at 454px snaps to 4.60s. A later mousemove returning without buttons is not a new release coordinate.
		fire("mousemove", 490, 0, { shiftKey: true });
		const tracks = editor.scenes.getActiveScene().tracks;
		expect({ video: Number(tracks.main.elements[0].duration), sound: Number(tracks.audio[0].elements[0].duration), depth: editor.command.depth() }).toEqual({ video: snapped.video, sound: snapped.sound, depth: 1 });
		editor.command.undo();
		expect(editor.scenes.getActiveScene().tracks).toEqual(initialA);
	}, { snap: true });
});

for (const button of [1, 2]) {
	test(`secondary button ${button} release while primary remains held must not commit Roll or stop subsequent drag`, async () => {
		await withRoll(async ({ editor, controller, doc, fire, initialA }) => {
			fire("mousemove", 450, button === 1 ? 5 : 3);
			fire("mouseup", 450, 1, { button });
			const afterSecondary = { active: controller.isDragging, depth: editor.command.depth(), committedIntact: editor.scenes.getActiveScene().tracks === initialA, marker: doc.documentElement.dataset.trimDrag, live: Number(editor.timeline.getPreviewTracks()!.main.elements[0].duration) };
			fire("mousemove", 480, 1);
			const continued = { active: controller.isDragging, depth: editor.command.depth(), live: Number(editor.timeline.getPreviewTracks()!.main.elements[0].duration) };
			fire("mouseup", 480, 0);
			const tracks = editor.scenes.getActiveScene().tracks;
			const final = { active: controller.isDragging, depth: editor.command.depth(), video: Number(tracks.main.elements[0].duration), sound: Number(tracks.audio[0].elements[0].duration) };
			expect({ afterSecondary, continued, final }).toEqual({
				afterSecondary: { active: true, depth: 0, committedIntact: true, marker: "roll", live: 4.52 * S },
				continued: { active: true, depth: 0, live: 4.8 * S },
				final: { active: false, depth: 1, video: 4.8 * S, sound: 4.8 * S },
			});
			editor.command.undo();
			expect(editor.scenes.getActiveScene().tracks).toEqual(initialA);
		});
	});
}

test("lost primary release while middle button is still held uses last primary-held position, not returning pointer", async () => {
	await withRoll(async ({ editor, controller, fire, initialA }) => {
		fire("mousemove", 490, 4);
		const ended = !controller.isDragging;
		const tracks = editor.scenes.getActiveScene().tracks;
		expect({ ended, depth: editor.command.depth(), video: Number(tracks.main.elements[0].duration), sound: Number(tracks.audio[0].elements[0].duration) }).toEqual({
			ended: true, depth: 1, video: 4.52 * S, sound: 4.52 * S,
		});
		editor.command.undo();
		expect(editor.scenes.getActiveScene().tracks).toEqual(initialA);
	});
});

test("primary release is real even while middle stays held, and commits actual last coordinate once", async () => {
	await withRoll(async ({ editor, controller, fire, initialA }) => {
		fire("mousemove", 450, 5);
		fire("mouseup", 480, 4, { button: 0 });
		const tracks = editor.scenes.getActiveScene().tracks;
		expect({ ended: !controller.isDragging, depth: editor.command.depth(), video: Number(tracks.main.elements[0].duration), sound: Number(tracks.audio[0].elements[0].duration) }).toEqual({
			ended: true, depth: 1, video: 4.8 * S, sound: 4.8 * S,
		});
		editor.command.undo();
		expect(editor.scenes.getActiveScene().tracks).toEqual(initialA);
	});
});

test("held Roll follows horizontal scroll at an entirely stationary pointer; preview and commit match with detached audio", async () => {
	await withRoll(async ({ editor, controller, scroll, fire, initialA }) => {
		scroll(80);
		const preview = editor.timeline.getPreviewTracks()!;
		const observed = { active: controller.isDragging, preview: editor.timeline.isPreviewActive(), readout: store.useTrimUi.getState().readout?.delta, video: Number(preview.main.elements[0].duration), sound: Number(preview.audio[0].elements[0].duration), depth: editor.command.depth() };
		fire("mouseup", 400, 0);
		const committed = editor.scenes.getActiveScene().tracks;
		expect({ observed, exact: JSON.stringify(committed) === JSON.stringify(preview), committedVideo: Number(committed.main.elements[0].duration), depth: editor.command.depth() }).toEqual({
			observed: { active: true, preview: true, readout: .8 * S, video: 4.8 * S, sound: 4.8 * S, depth: 0 }, exact: true, committedVideo: 4.8 * S, depth: 1,
		});
		editor.command.undo();
		expect(editor.scenes.getActiveScene().tracks).toEqual(initialA);
	}, { initialMove: false });
});

for (const mode of ["queued", "silent"] as const) {
	test(`horizontal scroll followed by immediate same-X release (${mode} scroll event) still commits the current timeline location`, async () => {
		await withRoll(async ({ editor, controller, scroll, fire, initialA }) => {
			scroll(80, mode);
			fire("mouseup", 400, 0);
			const committed = editor.scenes.getActiveScene().tracks;
			expect({ active: controller.isDragging, video: Number(committed.main.elements[0].duration), sound: Number(committed.audio[0].elements[0].duration), depth: editor.command.depth() }).toEqual({ active: false, video: 4.8 * S, sound: 4.8 * S, depth: 1 });
			editor.command.undo();
			expect(editor.scenes.getActiveScene().tracks).toEqual(initialA);
		}, { initialMove: false });
	});
}

test("stationary click with no substantive scroll remains a picked edit, without timeline changes or history", async () => {
	await withRoll(async ({ editor, controller, scroll, fire, initialA }) => {
		scroll(1);
		fire("mouseup", 400, 0);
		expect({ active: controller.isDragging, before: editor.scenes.getActiveScene().tracks === initialA, picked: store.useTrimUi.getState().selection?.kind, depth: editor.command.depth() }).toEqual({ active: false, before: true, picked: "roll", depth: 0 });
	}, { initialMove: false });
});

for (const B of ["blur", "pointercancel"] as const) {
	test(`held Roll is cancelled by ${B} like other editing gestures; late release cannot write history and next press is normal`, async () => {
		await withRoll(async ({ editor, controller, doc, interrupt, press, fire, initialA }) => {
			interrupt(B);
			const cancelled = { active: controller.isDragging, preview: editor.timeline.isPreviewActive(), marker: Object.hasOwn(doc.documentElement.dataset, "trimDrag") ? doc.documentElement.dataset.trimDrag : null, twoUp: store.useTrimUi.getState().twoUp, readout: store.useTrimUi.getState().readout, depth: editor.command.depth() };
			fire("mousemove", 480, 1);
			fire("mouseup", 490, 0);
			const late = { depth: editor.command.depth(), before: editor.scenes.getActiveScene().tracks === initialA, picked: store.useTrimUi.getState().selection };
			expect({ cancelled, late }).toEqual({
				cancelled: { active: false, preview: false, marker: null, twoUp: null, readout: null, depth: 0 },
				late: { depth: 0, before: true, picked: null },
			});
			// A later genuine press succeeds and creates exactly one new transaction.
			press();fire("mousemove", 480, 1);fire("mouseup", 480, 0);
			const tracks = editor.scenes.getActiveScene().tracks;
			expect({ depth: editor.command.depth(), video: Number(tracks.main.elements[0].duration), sound: Number(tracks.audio[0].elements[0].duration) }).toEqual({ depth: 1, video: 4.8 * S, sound: 4.8 * S });
			editor.command.undo();
			expect(editor.scenes.getActiveScene().tracks).toEqual(initialA);
		});
	});
}
