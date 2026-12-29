/* eslint-disable @typescript-eslint/no-unsafe-type-assertion, opencut/prefer-object-params -- actual React handlers / core, DOM pointer capture stand-in only */
import { beforeAll, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { TProject } from "@/project/types";
import type { TimelineElement, SceneTracks } from "@/timeline/types";

let core: typeof import("@/core");
let scenes: typeof import("@/timeline/scenes");
let fades: typeof import("../components/fade-handles");
let cancelInteraction: typeof import("@/editor/cancel-interaction").cancelInteraction;
beforeAll(async () => {
	await installOpenCutWasm();
	core = await import("@/core");
	scenes = await import("@/timeline/scenes");
	fades = await import("../components/fade-handles");
	({ cancelInteraction } = await import("@/editor/cancel-interaction"));
	const storage = await import("@/services/storage/service");
	(storage.storageService as unknown as Record<string, unknown>).saveProject = async () => {};
});
const S = 120000;
type Kind = "video" | "image" | "audio";
type Side = "in" | "out";
const paramsFor = (kind: Kind, value: number) => ({
	...(kind !== "image" ? { fadeIn: value, fadeOut: 0 } : {}),
	...(kind !== "audio" ? { "anim.in": value ? "fade" : "none", "anim.inDuration": value, "anim.out": "none", "anim.outDuration": 0 } : {}),
});
const clip = (kind: Kind, id: string, value: number) => ({
	id, type: kind, name: id, mediaId: "synthetic", startTime: 0, duration: 4 * S, trimStart: 0, trimEnd: 0, sourceDuration: 4 * S, params: paramsFor(kind, value),
}) as unknown as TimelineElement;
type Editor = ReturnType<typeof core.EditorCore.getInstance>;
type PtrProps = { [k: string]: unknown; onPointerDown: (event: unknown) => void; onPointerMove: (event: unknown) => void; onPointerUp: (event: unknown) => void; onPointerCancel: (event: unknown) => void };
type CapturedElement = { ref: { current: unknown }; children: Array<{ props: PtrProps } | false | null> };
type Fixture = {
	editor: Editor; aId: string; bId: string;
	fire: (type: "pointerdown" | "pointermove" | "pointerup" | "pointercancel", x: number, button?: number, buttons?: number) => void;
	committed: () => unknown; preview: () => Record<string, unknown>; captured: () => boolean;
};
async function withFade(run: (f: Fixture) => Promise<void>, { kind = "video", side = "in", pending = false }: { kind?: Kind; side?: Side; pending?: boolean } = {}) {
	core.EditorCore.reset();
	const editor = core.EditorCore.getInstance();
	editor.save.stop();
	const a = scenes.buildDefaultScene({ name: "A", isMain: true }), b = scenes.buildDefaultScene({ name: "B", isMain: false });
	// Older timelines may contain matching track/element ids. The second one's fades are independently .2s.
	const first = clip(kind, "picture", 0), other = clip(kind, "picture", .2);
	const trackId = kind === "audio" ? "sound-track" : a.tracks.main.id;
	const set = (base: SceneTracks, element: TimelineElement) => (kind === "audio"
		? { ...base, audio: [{ id: trackId, name: "Sound", type: "audio", muted: false, elements: [element] }] }
		: { ...base, main: { ...base.main, id: trackId, elements: [element] } }) as SceneTracks;
	a.tracks = set(a.tracks, first); b.tracks = set(b.tracks, other);
	const project = { metadata: { id: "fade-gesture", name: "Test", createdAt: new Date(0), updatedAt: new Date(0) }, scenes: [a, b], currentSceneId: a.id, version: 1, settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1280, height: 720 }, background: { type: "color", color: "#000000" } } } as unknown as TProject;
	editor.project.setActiveProject({ project });
	editor.scenes.setScenes({ scenes: [a, b], activeSceneId: a.id });
	editor.command.clear();
	const rendered: { current: ReturnType<typeof fades.FadeHandles> | null } = { current: null };
	function Harness() {
		rendered.current = fades.FadeHandles({ element: first, trackId });
		return rendered.current;
	}
	// React renders the real component. No UI effects/re-render: probe its actual event closures & real preview/Undo.
	renderToString(createElement(Harness));
	if (!rendered.current) throw new Error("Expected fade handles");
	const props = rendered.current.props as unknown as CapturedElement;
	props.ref.current = { getBoundingClientRect: () => ({ left: 0, right: 200, top: 0, bottom: 80, width: 200 }) };
	const btn = props.children.find((x): x is { props: PtrProps } => !!x && x.props["data-fade-handle"] === side);
	if (!btn) throw new Error("Missing real fade handle " + side);
	let capture = false;
	const target = { setPointerCapture() { capture = true; }, hasPointerCapture() { return capture; }, releasePointerCapture() { capture = false; } };
	const fire: Fixture["fire"] = (type, x, button = 0, buttons = type === "pointerup" ? 0 : 1) => {
		const event = { type, clientX: x, clientY: 20, button, buttons, isPrimary: true, pointerId: 1, preventDefault() {}, stopPropagation() {}, currentTarget: target };
		const fn = type === "pointerdown" ? btn.props.onPointerDown : type === "pointermove" ? btn.props.onPointerMove : type === "pointerup" ? btn.props.onPointerUp : btn.props.onPointerCancel;
		fn(event);
	};
	const read = (tracks: SceneTracks) => (kind === "audio" ? tracks.audio[0].elements[0] : tracks.main.elements[0]).params as Record<string, unknown>;
	const committed = () => editor.scenes.getScenes().map(s => ({ name: s.name, params: read(s.tracks) }));
	const preview = () => read(editor.timeline.getPreviewTracks()!);
	try {
		fire("pointerdown", 100);
		if (!pending) fire("pointermove", side === "in" ? 120 : 80);
		expect(editor.command.depth()).toBe(0);
		expect(committed()).toEqual([{ name: "A", params: paramsFor(kind, 0) }, { name: "B", params: paramsFor(kind, .2) }]);
		await run({ editor, aId: a.id, bId: b.id, fire, committed, preview, captured: () => capture });
	} finally {
		cancelInteraction();
		editor.audio.dispose();
	}
}
const expectedVideo = [{ name: "A", params: paramsFor("video", 0) }, { name: "B", params: paramsFor("video", .2) }];
test("video fade release applies the final pointer position to both picture and sound, one Undo", async () => {
	await withFade(async ({ editor, fire, committed, preview }) => {
		expect(preview()).toMatchObject({ fadeIn: .4, "anim.in": "fade", "anim.inDuration": .4 });
		fire("pointerup", 150);
		expect(committed()).toEqual([{ name: "A", params: paramsFor("video", 1) }, expectedVideo[1]]);
		expect(editor.command.depth()).toBe(1); editor.command.undo(); expect(committed()).toEqual(expectedVideo);
	});
});
test("audio-only fade out uses final pointer, does not add picture animation", async () => {
	await withFade(async ({ editor, fire, committed, preview }) => {
		expect(preview()).toEqual({ fadeIn: 0, fadeOut: .4 });
		fire("pointerup", 50);
		expect(committed()).toEqual([{ name: "A", params: { fadeIn: 0, fadeOut: 1 } }, { name: "B", params: { fadeIn: .2, fadeOut: 0 } }]);
		expect(editor.command.depth()).toBe(1); editor.command.undo();
		expect(committed()).toEqual([{ name: "A", params: paramsFor("audio", 0) }, { name: "B", params: paramsFor("audio", .2) }]);
	}, { kind: "audio", side: "out" });
});
test("image-only fade in uses final pointer, leaves audio absent", async () => {
	await withFade(async ({ editor, fire, committed }) => {
		fire("pointerup", 150);
		expect(committed()).toEqual([{ name: "A", params: paramsFor("image", 1) }, { name: "B", params: paramsFor("image", .2) }]);
		expect(editor.command.depth()).toBe(1);
	}, { kind: "image" });
});
for (const back of [false, true]) {
	test(`held fade press cancelled on A→B${back ? "→A" : ""}; matching legacy IDs must not transfer sound or picture fade`, async () => {
		await withFade(async ({ editor, aId, bId, fire, committed, preview, captured }) => {
			await editor.scenes.switchToScene({ sceneId: bId });
			const detached = !captured(), atB = preview();
			if (back) await editor.scenes.switchToScene({ sceneId: aId });
			fire("pointermove", 150); fire("pointerup", 160);
			expect({ detached, atB, depth: editor.command.depth(), committed: committed() }).toEqual({ detached: true, atB: paramsFor("video", .2), depth: 0, committed: expectedVideo });
		});
	});
}
test("project replacement cancels held fade even when element IDs remain identical", async () => {
	await withFade(async ({ editor, fire, committed, preview, captured }) => {
		const project = editor.project.getActive()!;
		editor.project.setActiveProject({ project: { ...project, metadata: { ...project.metadata, id: "other-project" } } });
		const detached = !captured(), afterChange = preview();
		fire("pointerup", 150);
		expect({ detached, afterChange, committed: committed(), depth: editor.command.depth() }).toEqual({ detached: true, afterChange: paramsFor("video", 0), committed: expectedVideo, depth: 0 });
	});
});
test("secondary pointer release cannot commit primary fade; actual primary release commits once", async () => {
	await withFade(async ({ editor, fire, committed, captured }) => {
		fire("pointerup", 125, 1, 1);
		const held = { depth: editor.command.depth(), committed: committed(), captured: captured() };
		fire("pointermove", 130); fire("pointerup", 150);
		expect({ held, committed: committed(), depth: editor.command.depth() }).toEqual({
			held: { depth: 0, committed: expectedVideo, captured: true },
			committed: [{ name: "A", params: paramsFor("video", 1) }, expectedVideo[1]], depth: 1,
		});
	});
});
test("Escape cancels without submitting fade or resurrecting on late move/release; capture is released", async () => {
	await withFade(async ({ editor, fire, committed, captured }) => {
		expect(cancelInteraction()).toBe(true);
		const detached = !captured();
		fire("pointermove", 150); fire("pointerup", 150);
		expect({ detached, committed: committed(), depth: editor.command.depth() }).toEqual({ detached: true, committed: expectedVideo, depth: 0 });
	});
});
test("same-project metadata change retains active fade, ordinary pointer cancel leaves no Undo", async () => {
	await withFade(async ({ editor, fire, committed, preview }) => {
		const project = editor.project.getActive()!;
		editor.project.setActiveProject({ project: { ...project, metadata: { ...project.metadata, name: "Rename" } } });
		fire("pointermove", 130);
		expect(Number(preview().fadeIn)).toBeCloseTo(.6, 10);
		expect(Number(preview()["anim.inDuration"])).toBeCloseTo(.6, 10);
		fire("pointercancel", 130);
		expect(committed()).toEqual(expectedVideo); expect(editor.command.depth()).toBe(0);
	});
});
test("a press and release without motion adds no command", async () => {
	await withFade(async ({ editor, fire, committed }) => {
		fire("pointerup", 100);
		expect(committed()).toEqual(expectedVideo); expect(editor.command.depth()).toBe(0);
	}, { pending: true });
});
