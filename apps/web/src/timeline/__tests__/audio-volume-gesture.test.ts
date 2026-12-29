/* eslint-disable @typescript-eslint/no-unsafe-type-assertion, opencut/prefer-object-params -- actual React handlers/core, DOM capture stand-in */
import { beforeAll, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { TProject } from "@/project/types";
import type { AudioCapableElement } from "@/timeline/audio-state";
import type { SceneTracks } from "@/timeline/types";

let core: typeof import("@/core");
let scenes: typeof import("@/timeline/scenes");
let volume: typeof import("../components/audio-volume-line");
let cancelInteraction: typeof import("@/editor/cancel-interaction").cancelInteraction;
beforeAll(async () => {
	await installOpenCutWasm();
	core = await import("@/core");
	scenes = await import("@/timeline/scenes");
	volume = await import("../components/audio-volume-line");
	({ cancelInteraction } = await import("@/editor/cancel-interaction"));
	const storage = await import("@/services/storage/service");
	(storage.storageService as unknown as Record<string, unknown>).saveProject = async () => {};
});
const S = 120000;
type Kind = "video" | "audio";
const clip = (kind: Kind, value: number) => ({
	id: "same-legacy-id", type: kind, name: "Synthetic tone", mediaId: "synthetic", startTime: 0, duration: 4 * S, trimStart: 0, trimEnd: 0, sourceDuration: 4 * S, params: { volume: value },
}) as unknown as AudioCapableElement;
type Editor = ReturnType<typeof core.EditorCore.getInstance>;
type EventKind = "pointerdown" | "pointermove" | "pointerup" | "pointercancel" | "lostpointercapture";
type PointerProps = { [k: string]: unknown; onPointerDown: (event: unknown) => void; onPointerMove: (event: unknown) => void; onPointerUp: (event: unknown) => void; onPointerCancel: (event: unknown) => void; onLostPointerCapture: (event: unknown) => void };
type CapturedElement = { ref: { current: unknown }; children: Array<{ props: PointerProps } | false | null> };
type Fixture = {
	editor: Editor; aId: string; bId: string;
	fire: (type: EventKind, y: number, shift?: boolean, pointerId?: number, isPrimary?: boolean, button?: number, buttons?: number) => void;
	committed: () => number[]; preview: () => number; captured: () => boolean;
};
async function withVolume(run: (f: Fixture) => Promise<void>, { kind = "video", pending = false }: { kind?: Kind; pending?: boolean } = {}) {
	core.EditorCore.reset();
	const editor = core.EditorCore.getInstance();
	editor.save.stop();
	const a = scenes.buildDefaultScene({ name: "A", isMain: true }), b = scenes.buildDefaultScene({ name: "B", isMain: false });
	const first = clip(kind, 0), other = clip(kind, -10);
	const trackId = kind === "audio" ? "sound-track" : a.tracks.main.id;
	const set = (base: SceneTracks, element: AudioCapableElement) => (kind === "audio"
		? { ...base, audio: [{ id: trackId, name: "Sound", type: "audio", muted: false, elements: [element] }] }
		: { ...base, main: { ...base.main, id: trackId, elements: [element] } }) as SceneTracks;
	a.tracks = set(a.tracks, first); b.tracks = set(b.tracks, other);
	const project = { metadata: { id: "volume-gesture", name: "Test", createdAt: new Date(0), updatedAt: new Date(0) }, scenes: [a, b], currentSceneId: a.id, version: 1, settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1280, height: 720 }, background: { type: "color", color: "#000000" } } } as unknown as TProject;
	editor.project.setActiveProject({ project });
	editor.scenes.setScenes({ scenes: [a, b], activeSceneId: a.id });
	editor.command.clear();
	const rendered: { current: ReturnType<typeof volume.AudioVolumeLine> | null } = { current: null };
	function Harness() {
		rendered.current = volume.AudioVolumeLine({ element: first, trackId });
		return rendered.current;
	}
	// SSR mounts real React closures; this is not a browser or a React unmount proof.
	renderToString(createElement(Harness));
	if (!rendered.current) throw new Error("Expected volume line");
	const props = rendered.current.props as unknown as CapturedElement;
	props.ref.current = { getBoundingClientRect: () => ({ left: 0, right: 200, top: 0, bottom: 100, width: 200, height: 100 }) };
	const line = props.children.find((x): x is { props: PointerProps } => !!x && Object.hasOwn(x.props, "data-volume-line"));
	if (!line) throw new Error("Missing real volume line");
	let capture: number | null = null;
	const target = { setPointerCapture(id: number) { capture = id; }, hasPointerCapture(id: number) { return capture === id; }, releasePointerCapture(id: number) {
		if (capture === id) {
			capture = null;
			line.props.onLostPointerCapture({ type: "lostpointercapture", pointerId: id });
		}
	} };
	const fire: Fixture["fire"] = (type, y, shift = false, pointerId = 1, isPrimary = true, button = 0, buttons = type === "pointerup" ? 0 : 1) => {
		const event = { type, clientX: 100, clientY: y, button, buttons, isPrimary, pointerId, altKey: false, shiftKey: shift, preventDefault() {}, stopPropagation() {}, currentTarget: target };
		const fn = type === "pointerdown" ? line.props.onPointerDown : type === "pointermove" ? line.props.onPointerMove : type === "pointerup" ? line.props.onPointerUp : type === "pointercancel" ? line.props.onPointerCancel : line.props.onLostPointerCapture;
		if (type === "lostpointercapture" && capture === pointerId) capture = null;
		fn(event);
	};
	const read = (tracks: SceneTracks) => Number((kind === "audio" ? tracks.audio[0].elements[0] : tracks.main.elements[0]).params.volume);
	const committed = () => editor.scenes.getScenes().map(s => read(s.tracks));
	const preview = () => read(editor.timeline.getPreviewTracks()!);
	try {
		fire("pointerdown", 50);
		if (!pending) {
			fire("pointermove", 20);
			expect(preview()).toBeCloseTo(6.7, 8);
		}
		expect(editor.command.depth()).toBe(0); expect(committed()).toEqual([0, -10]);
		await run({ editor, aId: a.id, bId: b.id, fire, committed, preview, captured: () => capture !== null });
	} finally {
		cancelInteraction();
		editor.timeline.discardPreview();
		editor.audio.dispose();
	}
}

test("video sound line Escape cancels the draft, releases only its capture and does not commit on late move/up", async () => {
	await withVolume(async ({ editor, fire, committed, preview, captured }) => {
		const cancelled = cancelInteraction(), detached = !captured(), draft = preview();
		fire("pointermove", 10); fire("pointerup", 10);
		expect({ cancelled, detached, draft, committed: committed(), depth: editor.command.depth() }).toEqual({ cancelled: true, detached: true, draft: 0, committed: [0, -10], depth: 0 });
	});
});
for (const back of [false, true]) {
	test(`held clip volume cancelled on timeline A→B${back ? "→A" : ""}, even if IDs match`, async () => {
		await withVolume(async ({ editor, aId, bId, fire, committed, preview, captured }) => {
			await editor.scenes.switchToScene({ sceneId: bId });
			const detached = !captured(), draft = preview();
			if (back) await editor.scenes.switchToScene({ sceneId: aId });
			fire("pointermove", 10); fire("pointerup", 10);
			expect({ detached, draft, committed: committed(), depth: editor.command.depth() }).toEqual({ detached: true, draft: -10, committed: [0, -10], depth: 0 });
		});
	});
}
test("project replacement cancels held volume without editing a reused ID", async () => {
	await withVolume(async ({ editor, fire, committed, preview, captured }) => {
		const project = editor.project.getActive()!;
		editor.project.setActiveProject({ project: { ...project, metadata: { ...project.metadata, id: "other-project" } } });
		const detached = !captured(), draft = preview();
		fire("pointermove", 10); fire("pointerup", 10);
		expect({ detached, draft, committed: committed(), depth: editor.command.depth() }).toEqual({ detached: true, draft: 0, committed: [0, -10], depth: 0 });
	});
});
test("ordinary audio-only volume line commits final release, once; Undo restores", async () => {
	await withVolume(async ({ editor, fire, committed, captured }) => {
		fire("pointerup", 10);
		expect(committed()[0]).toBeCloseTo(8.5, 8); expect(committed()[1]).toBe(-10);
		expect(editor.command.depth()).toBe(1); editor.command.undo(); expect(committed()).toEqual([0, -10]);
	}, { kind: "audio" });
});
test("Shift fine sensitivity reanchors without volume jump or extra Undo", async () => {
	await withVolume(async ({ editor, fire, committed, preview }) => {
		fire("pointermove", 20, true);
		expect(preview()).toBeCloseTo(6.7, 8);
		fire("pointermove", 10, true);
		const fine = preview();
		expect(fine).toBeGreaterThan(6.7); expect(fine).toBeLessThan(8.5);
		fire("pointermove", 10, false);
		expect(preview()).toBe(fine);
		fire("pointerup", 10);
		expect(committed()[0]).toBe(fine);
		expect(editor.command.depth()).toBe(1); editor.command.undo(); expect(committed()).toEqual([0, -10]);
	});
});
test("same-project metadata update keeps drag alive; pointercancel discards", async () => {
	await withVolume(async ({ editor, fire, committed, preview }) => {
		const project = editor.project.getActive()!;
		editor.project.setActiveProject({ project: { ...project, metadata: { ...project.metadata, name: "Rename" } } });
		fire("pointermove", 10);
		expect(preview()).toBeCloseTo(8.5, 8);
		fire("pointercancel", 10);
		expect(committed()).toEqual([0, -10]); expect(editor.command.depth()).toBe(0);
	});
});
test("trusted pointer capture loss retains visible volume with one Undo (existing policy)", async () => {
	await withVolume(async ({ editor, fire, committed }) => {
		fire("lostpointercapture", 10);
		expect(committed()[0]).toBeCloseTo(6.7, 8);
		expect(editor.command.depth()).toBe(1); editor.command.undo(); expect(committed()).toEqual([0, -10]);
	});
});
test("stationary press/release adds no history", async () => {
	await withVolume(async ({ editor, fire, committed }) => {
		fire("pointerup", 50);
		expect(committed()).toEqual([0, -10]); expect(editor.command.depth()).toBe(0);
	}, { pending: true });
});
