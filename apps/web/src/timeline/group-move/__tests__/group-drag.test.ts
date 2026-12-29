import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { DragLanding, SceneTracks, TimelineElement, TimelineTrack } from "@/timeline";

// Selections dragged by mouse (testers 05.11): two photos or two captions of one track went to new tracks one each
// (each counted the other as in the way); a photo with a sound showed a new-track line and didn't move; a main clip
// dragged with a photo showed its ghost at 9 s and stayed at 8 s (the magnet); a ⌥ copy's ghost sat on its own row over
// the original while the copy landed on a new track. The real controller is driven here with mouse events and the
// drop is committed by the editor, so the ghost (landing, line) is checked against where the clips really are.
type Controller = typeof import("@/timeline/controllers/element-interaction-controller");
let controllerModule: Controller;
let core: typeof import("@/core");
let wasm: typeof import("@/wasm");
let layout: typeof import("@/timeline/components/track-layout");
let altDrag: typeof import("@/actions/alt-drag-duplicate");
let invariants: typeof import("@/timeline/invariants");
let selectionActions: typeof import("@/timeline/hooks/element/use-element-selection");
let trackLock: typeof import("@/timeline/track-lock");
let timelineStore: typeof import("@/timeline/timeline-store");

beforeAll(async () => {
	await installOpenCutWasm();
	core = await import("@/core");
	wasm = await import("@/wasm");
	layout = await import("@/timeline/components/track-layout");
	altDrag = await import("@/actions/alt-drag-duplicate");
	invariants = await import("@/timeline/invariants");
	selectionActions = await import("@/timeline/hooks/element/use-element-selection");
	trackLock = await import("@/timeline/track-lock");
	timelineStore = await import("@/timeline/timeline-store");
	controllerModule = await import("@/timeline/controllers/element-interaction-controller");
	// The controller listens on the document for the drag's mouse events; set after the imports (a library that finds a
	// document at load time wants a real one) and taken away after these tests.
	globals.document = new EventTarget();
});
const globals = globalThis as { document?: unknown };
const hadDocument = "document" in globalThis;
afterAll(() => {
	if (!hadDocument) delete globals.document;
});

const PX_PER_S = 50;
const sec = (s: number) => wasm.mediaTime({ ticks: Math.round(s * wasm.TICKS_PER_SECOND) });
const s = (t: number) => Math.round((t / wasm.TICKS_PER_SECOND) * 100) / 100;

function element(id: string, type: "image" | "video" | "text" | "audio", start: number, length: number): TimelineElement {
	const base = { id, name: id, startTime: sec(start), duration: sec(length), trimStart: 0, trimEnd: 0 };
	if (type === "text") return { ...base, type, params: {} } as unknown as TimelineElement;
	if (type === "audio") return { ...base, type, sourceType: "upload", mediaId: `m-${id}`, volume: 1, params: {} } as unknown as TimelineElement;
	return { ...base, type, mediaId: `m-${id}`, params: {}, ...(type === "video" ? { sourceDuration: sec(60) } : {}) } as unknown as TimelineElement;
}
function track(id: string, type: TimelineTrack["type"], elements: TimelineElement[]): TimelineTrack {
	return { id, name: id, type, muted: false, hidden: false, elements } as unknown as TimelineTrack;
}

/** O0: photos p1 @1 and p2 @7 (5 s); T0: captions m0 @1.5, m1 @3.5, m2 @8, m3 @10 (1.5 s); main: c1 @0, c2 @8 (8 s);
 * A0: a tone @0 (10 s). */
function scene(): SceneTracks {
	return {
		overlay: [
			track("O0", "video", [element("p1", "image", 1, 5), element("p2", "image", 7, 5)]),
			track("T0", "text", [element("m0", "text", 1.5, 1.5), element("m1", "text", 3.5, 1.5), element("m2", "text", 8, 1.5), element("m3", "text", 10, 1.5)]),
		],
		main: track("main", "video", [element("c1", "video", 0, 8), element("c2", "video", 8, 8)]),
		audio: [track("A0", "audio", [element("tone", "audio", 0, 10)])],
	} as unknown as SceneTracks;
}

function setupEditor(tracks: SceneTracks, magnet: boolean) {
	const { EditorCore } = core;
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const { buildDefaultScene } = require("@/timeline/scenes") as typeof import("@/timeline/scenes");
	const made = buildDefaultScene({ name: "Main", isMain: true });
	editor.project.setActiveProject({
		project: {
			metadata: { id: "group-drag", name: "Group drag", createdAt: new Date(0), updatedAt: new Date(0) },
			scenes: [made],
			currentSceneId: made.id,
			settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1080, height: 1920 }, background: { type: "color", color: "#000000" } },
			version: 1,
		} as unknown as import("@/project/types").TProject,
	});
	editor.scenes.setScenes({ scenes: [made], activeSceneId: made.id });
	editor.timeline.updateTracks(tracks);
	editor.command.isRippleEnabled = magnet;
	return editor;
}

const display = (tracks: SceneTracks) => [...tracks.overlay, tracks.main, ...tracks.audio];
const rect = (top: number, height: number) => ({ left: 0, top, right: 4000, bottom: top + height, width: 4000, height, x: 0, y: top }) as DOMRect;

/** Press `anchor` at half a second into it, drag `by` seconds along its row (or onto `row`), release. */
function drag({
	tracks,
	selected,
	anchor,
	by,
	copy = false,
	magnet = true,
	altAfterMove,
	snapping = false,
	suspendInitially = false,
	suspendAfterMove,
	lateMoveBy,
	targetRow,
	linkedAudio = false,
	undoAfter = false,
	secondaryRelease,
	groupLockPath,
}: {
	tracks: SceneTracks;
	selected: string[];
	anchor: string;
	by: number;
	copy?: boolean;
	magnet?: boolean;
	/** ⌥ pressed after the pointer stopped (no move after it). */
	altAfterMove?: boolean;
	snapping?: boolean;
	suspendInitially?: boolean;
	/** Shift or Cmd changed while the pointer was stationary. */
	suspendAfterMove?: boolean;
	/** A second pointer move whose requestAnimationFrame has not yet run. */
	lateMoveBy?: number;
	/** A vertical drag to this row, rather than staying on the original row. */
	targetRow?: string;
	linkedAudio?: boolean;
	undoAfter?: boolean;
	/** Release another mouse button while the primary button is still held; then release the primary elsewhere. */
	secondaryRelease?: { button: number; primaryReleaseBy: number; pressFirst?: boolean };
	/** Lock an actual selected group member; compare direct press with the surviving preselection. */
	groupLockPath?: { trackId: string; direct: boolean };
}) {
	const editor = setupEditor(tracks, magnet);
	// The production provider synchronizes these two magnet flags; exercise the exact same visible mode.
	timelineStore.useTimelineStore.setState({ rippleEditingEnabled: magnet });
	const liveSelection = selectionActions.buildSelectionActions(editor);
	if (groupLockPath) {
		// Real production selection + lock command. Lock drops its members from the selected refs, not the groupId.
		const ref = display(tracks).flatMap(t=>t.elements.filter(e=>e.id===anchor).map(e=>({trackId:t.id,elementId:e.id})))[0];
		liveSelection.selectElement(ref);
		expect(editor.selection.getSelectedElements().map(r=>r.elementId).sort()).toEqual(["p1","p2","tone"]);
		trackLock.toggleTrackLock(editor, groupLockPath.trackId);
		expect(editor.selection.getSelectedElements().map(r=>r.elementId).sort()).toEqual(["p1","p2"]);
		tracks = editor.scenes.getActiveScene().tracks;
		if(groupLockPath.direct) editor.selection.clearSelection();
	}
	if (linkedAudio) editor.command.linkage = { enabled: true, kinds: ["audio"] };
	const depthBefore = editor.command.depth();
	const rows = display(tracks);
	const rowTop = (index: number) => layout.getCumulativeHeightBefore({ tracks: rows, trackIndex: index });
	const refOf = (id: string) => {
		const owner = rows.find((t) => t.elements.some((e) => e.id === id));
		if (!owner) throw new Error(id);
		return { trackId: owner.id, elementId: id };
	};
	const anchorRef = refOf(anchor);
	const anchorTrackIndex = rows.findIndex((t) => t.id === anchorRef.trackId);
	const anchorElement = rows[anchorTrackIndex].elements.find((e) => e.id === anchor) as TimelineElement;
	const scroll = { getBoundingClientRect: () => rect(0, 2000), scrollLeft: 0, scrollTop: 0 } as unknown as HTMLDivElement;
	let isCopy = copy;
	let suspended = suspendInitially;
	const snapChanges: unknown[] = [];
	const view = () => controller.view;
	const deps = {
		viewport: { getZoomLevel: () => 1, getTracksScrollEl: () => scroll, getTracksContainerEl: () => scroll, getHeaderEl: () => null },
		input: { isShiftHeld: () => suspended },
		scene: { getTracks: () => editor.scenes.getActiveScene().tracks, getActiveFps: () => ({ numerator: 30, denominator: 1 }) },
		selection: groupLockPath ? {
			getSelected: liveSelection.getSelectedElements,
			isSelected: liveSelection.isElementSelected,
			groupOf: liveSelection.groupOf,
			select: liveSelection.selectElement,
			handleClick: liveSelection.handleElementClick,
			clearKeyframeSelection: () => editor.selection.clearKeyframeSelection(),
		} : {
			getSelected: () => selected.map(refOf),
			isSelected: (ref: { elementId: string }) => selected.includes(ref.elementId),
			groupOf: (ref: { trackId: string; elementId: string }) => [ref],
			select: () => {},
			handleClick: () => {},
			clearKeyframeSelection: () => {},
		},
		playback: { getCurrentTime: () => sec(0) },
		timeline: { moveElements: (args: Parameters<typeof altDrag.moveOrDuplicateOnAltDrag>[0]) => altDrag.moveOrDuplicateOnAltDrag({ ...args, editor, duplicate: isCopy }) },
		snap: { isEnabled: () => snapping, onChange: (value: unknown) => snapChanges.push(value) },
		magnet: {
			getTrackId: () => (editor.command.isRippleEnabled ? editor.scenes.getActiveScene().tracks.main.id : null),
			getTrackRowRect: () => {
				const index = tracks.overlay.length;
				return rect(rowTop(index), layout.getTrackHeight({ type: "video" }));
			},
			isCopy: () => isCopy,
			preview: () => {},
			discardPreview: () => {},
			// Both the test's pointer controller and the real hook use the actual production commit.
			commit: (args: Parameters<NonNullable<import("@/timeline/controllers/element-interaction-controller").MagnetApi>["commit"]>[0]) => altDrag.commitMagneticMainDrop({editor,...args}),
		},
	};
	const controller = new controllerModule.ElementInteractionController({ depsRef: { current: deps as never } });
	const y = rowTop(anchorTrackIndex) + layout.getTrackHeight({ type: rows[anchorTrackIndex].type }) / 2;
	const x = (s(anchorElement.startTime) + 0.5) * PX_PER_S;
	const targetIndex = targetRow ? rows.findIndex(t=>t.id===targetRow) : anchorTrackIndex;
	const targetY = rowTop(targetIndex)+layout.getTrackHeight({type:rows[targetIndex].type})/2;
	const mouse = (type: string, clientX: number) => document.dispatchEvent(Object.assign(new Event(type), { clientX, clientY: targetY }));
	controller.onElementMouseDown({
		event: { button: 0, clientX: x, clientY: y, stopPropagation: () => {}, currentTarget: scroll } as never,
		element: anchorElement,
		track: rows[anchorTrackIndex],
	});
	mouse("mousemove", x + by * PX_PER_S);
	const initialView = view();
	if (initialView.kind !== "dragging") throw new Error("no drag");
	const initialLanding = initialView.landing;
	const initialSnap = snapChanges.at(-1);
	if (secondaryRelease) {
		if (secondaryRelease.pressFirst) {
			controller.onElementMouseDown({ event: { button: secondaryRelease.button, buttons: 1 | (secondaryRelease.button === 1 ? 4 : 2), clientX: x + by * PX_PER_S, clientY: targetY, stopPropagation: () => {}, currentTarget: scroll } as never, element: anchorElement, track: rows[anchorTrackIndex] });
			const heldAfterOtherPress = { dragging: controller.isDragging, history: editor.command.depth() - depthBefore };
			expect(heldAfterOtherPress).toEqual({ dragging: true, history: 0 });
		}
		document.dispatchEvent(Object.assign(new Event("mouseup"), { clientX: x + by * PX_PER_S, clientY: targetY, button: secondaryRelease.button, buttons: 1 }));
		const heldAfterOtherRelease = { active: controller.isActive, tracks: editor.scenes.getActiveScene().tracks, history: editor.command.depth() - depthBefore };
		expect(heldAfterOtherRelease).toEqual({ active: true, tracks, history: 0 });
	}
	if (lateMoveBy !== undefined) mouse("mousemove", x + lateMoveBy * PX_PER_S);
	if (suspendAfterMove !== undefined) {
		suspended = suspendAfterMove;
		document.dispatchEvent(new Event(suspended ? "keydown" : "keyup"));
	}
	if (altAfterMove !== undefined) {
		isCopy = altAfterMove;
		document.dispatchEvent(new Event("keydown"));
	}
	const shown = view();
	if (shown.kind !== "dragging") throw new Error("no drag");
	const landing = shown.landing;
	const shownSnap = snapChanges.at(-1);
	const line = shown.dropTarget?.isNewTrack ? shown.dropTarget.trackIndex : null;
	const releaseX = x + (secondaryRelease?.primaryReleaseBy ?? lateMoveBy ?? by) * PX_PER_S;
	if (secondaryRelease) {
		document.dispatchEvent(Object.assign(new Event("mouseup"), { clientX: releaseX, clientY: targetY, button: 0, buttons: 0 }));
	} else mouse("mouseup", releaseX);
	const after=editor.scenes.getActiveScene().tracks,depthAfter=editor.command.depth();
	if(undoAfter) editor.command.undo();
	return { before: tracks, after, landing, line, copy: isCopy, initialLanding, initialSnap, shownSnap, depthBefore, depthAfter, undone:editor.scenes.getActiveScene().tracks };
}

/** Where a landing spot really is after the drop: [row (an existing track's id, or `new@<line>`), start s]. */
function landed({ before, after, copy }: { before: SceneTracks; after: SceneTracks; copy: boolean }, elementId: string): [string, number] {
	const oldIds = new Set(display(before).map((t) => t.id));
	const oldElementIds = new Set(display(before).flatMap((t) => t.elements.map((e) => e.id)));
	const rows = display(after);
	for (const [index, row] of rows.entries()) {
		// a ⌥ copy: the new clip with the original's name
		const hit = row.elements.find((e) => (copy ? !oldElementIds.has(e.id) && e.name === elementId : e.id === elementId));
		if (!hit) continue;
		const where = oldIds.has(row.id) ? row.id : `new@${rows.slice(0, index).filter((t) => oldIds.has(t.id)).length}`;
		return [where, s(hit.startTime)];
	}
	throw new Error(`${elementId} not found`);
}
const shownAt = (spot: DragLanding): [string, number] => [spot.newTrackAt === undefined ? spot.trackId : `new@${spot.newTrackAt}`, s(spot.startTime)];

function expectGhostIsResult(result: ReturnType<typeof drag>, expected: Record<string, [string, number]>) {
	const shown = Object.fromEntries(result.landing.map((spot) => [spot.elementId, shownAt(spot)]));
	expect(shown).toEqual(expected);
	const real = Object.fromEntries(Object.keys(expected).map((id) => [id, landed(result, id)]));
	expect(real).toEqual(expected);
	const overlaps = invariants.checkTimelineInvariants({ tracks: result.after, magnet: false }).filter((v) => v.rule === "no-overlap");
	expect(overlaps).toEqual([]);
}

describe("a selection dragged by mouse lands where its ghost is", () => {
	test("two photos of one track, +1.5 s: both stay on it together, no new-track line", () => {
		const result = drag({ tracks: scene(), selected: ["p1", "p2"], anchor: "p1", by: 1.5 });
		expectGhostIsResult(result, { p1: ["O0", 2.5], p2: ["O0", 8.5] });
		expect(result.line).toBeNull();
	});

	test("two captions of one track, +1 s along it: both stay on it (one new track each before)", () => {
		const result = drag({ tracks: scene(), selected: ["m0", "m1"], anchor: "m0", by: 1 });
		expectGhostIsResult(result, { m0: ["T0", 2.5], m1: ["T0", 4.5] });
		expect(result.line).toBeNull();
	});

	for (const anchor of ["tone", "p2"]) {
		test(`a photo and a sound, +1.5 s (pressed on ${anchor}): each moves on its own track`, () => {
			const result = drag({ tracks: scene(), selected: ["p2", "tone"], anchor, by: 1.5 });
			expectGhostIsResult(result, { p2: ["O0", 8.5], tone: ["A0", 1.5] });
			expect(result.line).toBeNull();
		});
	}

	test("a photo that would overlap the other photo, with a sound: the photo opens a new track above its row, shown", () => {
		const result = drag({ tracks: scene(), selected: ["p1", "tone"], anchor: "tone", by: 1.5 });
		expectGhostIsResult(result, { p1: ["new@0", 2.5], tone: ["A0", 1.5] });
		expect(result.line).toBe(0);
	});

	test("a photo and main clip 2, +1 s, magnet on: the ghost shows the main clip back at its cut, where it stays", () => {
		const result = drag({ tracks: scene(), selected: ["p1", "c2"], anchor: "p1", by: 1 });
		expectGhostIsResult(result, { p1: ["O0", 2], c2: ["main", 8] });
	});

	test("the same with the magnet off: the main clip moves as shown", () => {
		const result = drag({ tracks: scene(), selected: ["p1", "c2"], anchor: "p1", by: 1, magnet: false });
		expectGhostIsResult(result, { p1: ["O0", 2], c2: ["main", 9] });
	});

	test("⌥-drag of a photo +3 s over its original: the ghost is on the new track the copy goes to", () => {
		const result = drag({ tracks: scene(), selected: ["p2"], anchor: "p2", by: 3, copy: true });
		const [spot] = result.landing;
		expect(spot.newTrackAt).toBeDefined();
		expect(result.line).toBe(spot.newTrackAt ?? -1);
		expectGhostIsResult(result, { p2: [`new@${spot.newTrackAt}`, 10] });
		expect(landed({ ...result, copy: false }, "p2")).toEqual(["O0", 7]);
	});

	test("the same drag without ⌥ moves the photo on its row", () => {
		const result = drag({ tracks: scene(), selected: ["p2"], anchor: "p2", by: 3 });
		expectGhostIsResult(result, { p2: ["O0", 10] });
		expect(result.line).toBeNull();
	});

	test("⌥ pressed while the pointer stands still re-plans the ghost, and the drop follows it", () => {
		const result = drag({ tracks: scene(), selected: ["p2"], anchor: "p2", by: 3, altAfterMove: true });
		const [spot] = result.landing;
		expect(spot.newTrackAt).toBeDefined();
		expectGhostIsResult(result, { p2: [`new@${spot.newTrackAt}`, 10] });
	});
	test("group drag: Shift/Cmd held while mouse is stationary immediately removes the snap line and changes the ghost to the exact release", () => {
		const result = drag({tracks: scene(), selected: ["p1", "p2"], anchor: "p1", by: 0.9, magnet: false, snapping: true, suspendAfterMove: true});
		expect(Object.fromEntries(result.initialLanding.map(spot => [spot.elementId, shownAt(spot)]))).toEqual({p1:["O0",2],p2:["O0",8]});
		expect(result.initialSnap).not.toBeNull();
		expect(result.shownSnap).toBeNull();
		expectGhostIsResult(result, {p1:["O0",1.9],p2:["O0",7.9]});
	});

	test("group drag: letting go of Shift/Cmd while mouse is stationary immediately restores the snap line and the exact drop", () => {
		const result = drag({tracks: scene(), selected: ["p1", "p2"], anchor: "p1", by: 0.9, magnet: false, snapping: true, suspendInitially: true, suspendAfterMove: false});
		expect(Object.fromEntries(result.initialLanding.map(spot => [spot.elementId, shownAt(spot)]))).toEqual({p1:["O0",1.9],p2:["O0",7.9]});
		expect(result.initialSnap).toBeNull();
		expect(result.shownSnap).not.toBeNull();
		expectGhostIsResult(result, {p1:["O0",2],p2:["O0",8]});
	});

	test("a queued pointer sample is flushed with the new snap modifier, before the next animation frame or release", () => {
		const oldRaf = globalThis.requestAnimationFrame;
		const oldCancel = globalThis.cancelAnimationFrame;
		let scheduled = 0;
		const cancelled: number[] = [];
		// Do not let the expensive animation-frame preview run: the key must flush the latest sample itself.
		globalThis.requestAnimationFrame = () => ++scheduled;
		globalThis.cancelAnimationFrame = (id) => { cancelled.push(id); };
		try {
			const result = drag({tracks: scene(), selected: ["p1", "p2"], anchor: "p1", by: 0.9, magnet: false, snapping: true, lateMoveBy: 1.3, suspendAfterMove: true});
			expect(Object.fromEntries(result.initialLanding.map(spot => [spot.elementId, shownAt(spot)]))).toEqual({p1:["O0",2],p2:["O0",8]});
			expect(result.shownSnap).toBeNull();
			expectGhostIsResult(result, {p1:["O0",2.3],p2:["O0",8.3]});
			expect(scheduled).toBe(1);
			expect(cancelled).toEqual([1]);
		} finally {
			globalThis.requestAnimationFrame = oldRaf;
			globalThis.cancelAnimationFrame = oldCancel;
		}
	});

	for (const count of [1, 2]) {
		test(`protected magnetic main (${count} clip${count===1?"":"s"}): dragging every clip away advertises no legal ghost/line and changes no history`, () => {
			const base=scene();
			const tracks={...base,main:{...base.main,elements:base.main.elements.slice(0,count)}} as SceneTracks;
			const result=drag({tracks,selected:tracks.main.elements.map(e=>e.id),anchor:"c1",by:1,targetRow:"O0",magnet:true});
			expect({ghosts:result.landing,line:result.line,history:result.depthAfter-result.depthBefore,tracks:result.after}).toEqual({ghosts:[],line:null,history:0,tracks});
		});
	}

	for (const mode of ["magnet-off", "alt-copy", "leave-one"]) {
		test(`legal alternatives remain visible and commit when ${mode}`,()=>{
			const base=scene();
			const tracks={...base,main:{...base.main,elements:base.main.elements.slice(0,mode==="leave-one"?2:1)}} as SceneTracks;
			const result=drag({tracks,selected:["c1"],anchor:"c1",by:1,targetRow:"O0",magnet:mode!=="magnet-off",copy:mode==="alt-copy",undoAfter:true});
			expect(result.landing.length).toBe(1);
			expect(result.line).not.toBeNull();
			expectGhostIsResult(result,{c1:shownAt(result.landing[0])});
			expect(result.depthAfter-result.depthBefore).toBe(1);
			if(mode==="alt-copy") expect(result.after.main.elements.some(e=>e.id==="c1"&&e.startTime===0)).toBe(true);
			if(mode==="leave-one") expect(result.after.main.elements.some(e=>e.id==="c2")).toBe(true);
			expect(result.undone).toEqual(tracks);
		});
	}

	for (const button of [1, 2]) {
		test(`group drag: releasing button ${button} while primary is held does not drop until the real primary release`, () => {
			const result = drag({tracks: scene(), selected: ["p1", "p2"], anchor: "p1", by: 1.5, magnet: false, undoAfter: true, secondaryRelease: { button, primaryReleaseBy: 2.5 }});
			expect(result.landing.map(spot => [spot.elementId, shownAt(spot)])).toEqual([["p1", ["O0", 2.5]], ["p2", ["O0", 8.5]]]);
			expect([landed(result,"p1"), landed(result,"p2")]).toEqual([["O0",3.5],["O0",9.5]]);
			expect(result.depthAfter - result.depthBefore).toBe(1);
			expect(result.undone).toEqual(result.before);
		});
	}

	test("middle press + release during primary group drag leaves original drag session and final destination intact", () => {
		const result = drag({tracks: scene(), selected: ["p1", "p2"], anchor: "p1", by: 1.5, magnet: false, undoAfter: true, secondaryRelease: { button: 1, primaryReleaseBy: 2.5, pressFirst: true }});
		expect(result.landing.map(spot => [spot.elementId, shownAt(spot)])).toEqual([["p1", ["O0", 2.5]], ["p2", ["O0", 8.5]]]);
		expect([landed(result,"p1"), landed(result,"p2")]).toEqual([["O0",3.5],["O0",9.5]]);
		expect(result.depthAfter - result.depthBefore).toBe(1);
		expect(result.undone).toEqual(result.before);
	});

	for (const direct of [false,true]) {
		test(`group spanning locked audio: ${direct ? "direct drag of unselected grouped clip" : "drag after selected group member is locked"} keeps the locked member out, matches preview, Undo`,()=>{
			const base=scene();
			const grouped={...base,overlay:[{...base.overlay[0],elements:base.overlay[0].elements.map(e=>({...e,groupId:"mixed"}))},base.overlay[1]],audio:[{...base.audio[0],elements:base.audio[0].elements.map(e=>({...e,groupId:"mixed"}))}]} as SceneTracks;
			const result=drag({tracks:grouped,selected:["p1","p2"],anchor:"p1",by:1.5,magnet:false,undoAfter:true,groupLockPath:{trackId:"A0",direct}});
			const ghost=result.landing.map(spot=>[spot.elementId,shownAt(spot)]),actual=[landed(result,"p1"),landed(result,"p2")];
			expect({ghost,actual,unchangedAudio:result.after.audio,history:result.depthAfter-result.depthBefore}).toEqual({ghost:[["p1",["O0",2.5]],["p2",["O0",8.5]]],actual:[["O0",2.5],["O0",8.5]],unchangedAudio:result.before.audio,history:1});
			expect(result.undone).toEqual(result.before);
		});
	}

	test("Alt-drag direct press of a partially locked group copies only the same unlocked members, never the locked clip",()=>{
		const base=scene();
		const grouped={...base,overlay:[{...base.overlay[0],elements:base.overlay[0].elements.map(e=>({...e,groupId:"mixed"}))},base.overlay[1]],audio:[{...base.audio[0],elements:base.audio[0].elements.map(e=>({...e,groupId:"mixed"}))}]} as SceneTracks;
		const result=drag({tracks:grouped,selected:["p1","p2"],anchor:"p1",by:20,magnet:false,copy:true,undoAfter:true,groupLockPath:{trackId:"A0",direct:true}});
		expectGhostIsResult(result,{p1:["O0",21],p2:["O0",27]});
		expect(result.after.audio).toEqual(result.before.audio);
		const copies=result.after.overlay[0].elements.filter(e=>!result.before.overlay[0].elements.some(b=>b.id===e.id));
		expect(copies.length).toBe(2);
		expect(copies[0].groupId).toBeTruthy();
		expect(copies[0].groupId).toBe(copies[1].groupId);
		expect(copies[0].groupId).not.toBe("mixed");
		expect(result.before.overlay[0].elements.every(e=>result.after.overlay[0].elements.some(a=>a.id===e.id&&a.startTime===e.startTime&&a.groupId===e.groupId))).toBe(true);
		expect(result.depthAfter-result.depthBefore).toBe(1);
		expect(result.undone).toEqual(result.before);
	});

	for(const magnet of [false,true]) {
		test(`two linked videos over a locked main track (magnet ${magnet?"on":"off"}): new-track ghost becomes the actual drop, audio follows, one Undo`,()=>{
			const base=scene();
			const videos=[element("p1","video",1,5),element("p2","video",7,5)].map(e=>({...e,sourceDuration:e.duration,isSourceAudioEnabled:false} as TimelineElement));
			const sounds=videos.map((v,i)=>({...v,id:"s"+(i+1),name:"s"+(i+1),type:"audio",sourceType:"upload",detachedFrom:v.id} as unknown as TimelineElement));
			const tracks={
				...base,
				overlay:[{...base.overlay[0],elements:[...videos,element("stay","image",40,4)]},base.overlay[1]],
				main:{...base.main,locked:true},
				audio:[...base.audio,track("paired-audio","audio",sounds)],
			} as SceneTracks;
			const result=drag({tracks,selected:["p1","p2"],anchor:"p1",by:20,targetRow:"main",magnet,linkedAudio:true,undoAfter:true});
			const planned=result.landing.map(spot=>[spot.elementId,shownAt(spot)]);
			const actual=["p1","p2"].map(id=>[id,landed(result,id)]);
			const actualSounds=result.after.audio.find(t=>t.id==="paired-audio")!.elements.map(e=>[e.id,s(e.startTime),s(e.duration)]);
			const newTracks=new Set(result.landing.map(x=>x.newTrackAt));
			expect({planned,actual,actualSounds,newTracks:[...newTracks],main:result.after.main,history:result.depthAfter-result.depthBefore}).toEqual({
				planned:[["p1",["new@2",21]],["p2",["new@2",27]]],
				actual:[["p1",["new@2",21]],["p2",["new@2",27]]],
				actualSounds:[["s1",21,5],["s2",27,5]],newTracks:[2],main:tracks.main,history:1,
			});
			expect(result.undone).toEqual(tracks);
		});
	}

});

describe("magnetic Alt-copy of a detached picture carries only its matching sound", () => {
	function detachedScene({locked=false,second=true,companion=true}: {locked?:boolean;second?:boolean;companion?:boolean} = {}): SceneTracks {
		const pictures = [element("A","video",0,4), ...(second?[element("B","video",4,4)]:[])].map(e=>({...e,isSourceAudioEnabled:false} as TimelineElement));
		const sounds = companion ? pictures.map(v=>({...v,id:"sound-"+v.id,name:"sound-"+v.id,type:"audio",sourceType:"upload",detachedFrom:v.id,params:{volume:-8,pan:0.3,fadeIn:0.2}} as TimelineElement)) : [];
		return {main:track("main","video",pictures),overlay:[],audio:sounds.length?[{...track("detached","audio",sounds),locked}]:[]} as SceneTracks;
	}
	const audio = (tracks:SceneTracks)=>tracks.audio.flatMap(t=>t.elements);
	const copiedAudio = (result:ReturnType<typeof drag>)=>{
		const present=new Set(audio(result.before).map(e=>e.id));
		return audio(result.after).filter(e=>!present.has(e.id));
	};
	for (const linkedAudio of [true,false]) {
		test(`Alt-copy one picture at cut with Linkage ${linkedAudio?"on":"off"}: fresh owner, same source, existing B follows toggle, Undo`,()=>{
			const tracks=detachedScene();
			const result=drag({tracks,selected:["A"],anchor:"A",by:3,copy:true,magnet:true,linkedAudio,undoAfter:true});
			const copy=result.after.main.elements.find(e=>e.id!=="A"&&e.id!=="B")!;
			const [sound]=copiedAudio(result);
			expect(result.after.main.elements.map(e=>[s(e.startTime),s(e.duration)])).toEqual([[0,4],[4,4],[8,4]]);
			expect(copiedAudio(result)).toHaveLength(1);
			expect(sound).toMatchObject({type:"audio",sourceType:"upload",detachedFrom:copy.id,startTime:copy.startTime,duration:copy.duration,params:{volume:-8,pan:0.3,fadeIn:0.2}});
			expect(audio(result.after).find(e=>e.id==="sound-A")).toEqual(audio(tracks).find(e=>e.id==="sound-A"));
			expect(audio(result.after).find(e=>e.id==="sound-B")?.startTime).toBe(sec(linkedAudio?8:4));
			expect(result.depthAfter-result.depthBefore).toBe(1);expect(result.undone).toEqual(tracks);
		});
	}
	test("locked source audio row stays exact, copy moves to free row",()=>{
		const tracks=detachedScene({locked:true,second:false});
		const result=drag({tracks,selected:["A"],anchor:"A",by:3,copy:true,magnet:true,linkedAudio:true,undoAfter:true});
		const [sound]=copiedAudio(result);const copy=result.after.main.elements.find(e=>e.id!=="A")!;
		expect(result.after.audio.find(t=>t.id==="detached")).toEqual(tracks.audio[0]);
		expect(sound).toMatchObject({detachedFrom:copy.id,startTime:copy.startTime,duration:copy.duration});
		expect(result.after.audio.find(t=>t.elements.some(e=>e.id===sound.id))?.locked).not.toBe(true);
		expect(result.undone).toEqual(tracks);
	});
	test("two selected pictures receive distinct matching detached audio IDs, not copies of the same owner",()=>{
		const tracks=detachedScene();
		const result=drag({tracks,selected:["A","B"],anchor:"A",by:8,copy:true,magnet:true,linkedAudio:true,undoAfter:true});
		const copies=result.after.main.elements.filter(e=>e.id!=="A"&&e.id!=="B"),sounds=copiedAudio(result);
		expect(copies).toHaveLength(2);expect(sounds).toHaveLength(2);
		for(const copy of copies){
			const sound=sounds.find(e=>e.sourceType==="upload"&&e.detachedFrom===copy.id)!;
			expect(sound).toMatchObject({startTime:copy.startTime,duration:copy.duration,mediaId:copy.type==="video"?copy.mediaId:undefined});
		}
		expect(result.undone).toEqual(tracks);
	});
	test("intentionally disabled picture with no matching detached sound remains silent",()=>{
		const tracks=detachedScene({companion:false,second:false});
		const result=drag({tracks,selected:["A"],anchor:"A",by:3,copy:true,magnet:true,linkedAudio:true,undoAfter:true});
		expect(copiedAudio(result)).toHaveLength(0);
		expect(result.after.main.elements[1]).toMatchObject({isSourceAudioEnabled:false});
		expect(result.undone).toEqual(tracks);
	});
});

describe("resolveGroupMove: one track per track the clips came from", () => {
	let resolve: typeof import("@/timeline/group-move").resolveGroupMove;
	let build: typeof import("@/timeline/group-move").buildMoveGroup;
	beforeAll(async () => {
		({ resolveGroupMove: resolve, buildMoveGroup: build } = await import("@/timeline/group-move"));
	});
	const plan = (selected: [string, string][], anchorIndex: number, target: Parameters<typeof resolve>[0]["target"], by = 1) => {
		const tracks = scene();
		const refs = selected.map(([trackId, elementId]) => ({ trackId, elementId }));
		const group = build({ anchorRef: refs[anchorIndex], selectedElements: refs, tracks });
		if (!group) throw new Error("no group");
		const anchor = display(tracks).flatMap((t): TimelineElement[] => t.elements).find((e) => e.id === refs[anchorIndex].elementId) as TimelineElement;
		return resolve({ group, tracks, anchorStartTime: sec(s(anchor.startTime) + by), target, newTrackIds: ["n1", "n2", "n3"] });
	};

	test("two captions of one row onto a new track share it (they got one each)", () => {
		const result = plan([["T0", "m0"], ["T0", "m1"]], 0, { kind: "newTracks", anchorInsertIndex: 0 });
		expect(result?.createTracks).toEqual([{ id: "n1", type: "text", index: 0 }]);
		expect(result?.moves.map((m) => [m.elementId, m.targetTrackId, s(m.newStartTime)])).toEqual([["m0", "n1", 2.5], ["m1", "n1", 4.5]]);
	});

	test("a stack of two rows opens at the drop line, in its order", () => {
		const result = plan([["O0", "p1"], ["T0", "m0"]], 1, { kind: "newTracks", anchorInsertIndex: 2 });
		expect(result?.createTracks).toEqual([{ id: "n1", type: "video", index: 2 }, { id: "n2", type: "text", index: 3 }]);
	});

	test("a photo onto a new track with a sound: the sound moves in time on its own track (the plan was refused)", () => {
		const result = plan([["O0", "p1"], ["A0", "tone"]], 0, { kind: "newTracks", anchorInsertIndex: 0 });
		expect(result?.createTracks).toEqual([{ id: "n1", type: "video", index: 0 }]);
		expect(result?.moves.map((m) => [m.elementId, m.targetTrackId, s(m.newStartTime)])).toEqual([["p1", "n1", 2], ["tone", "A0", 1]]);
	});
});
