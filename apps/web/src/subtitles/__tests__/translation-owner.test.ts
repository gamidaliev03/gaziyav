import { beforeAll, expect, spyOn, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { TextElement, TextTrack } from "@/timeline";
import type { TProject } from "@/project/types";

beforeAll(installOpenCutWasm);
const gate = () => { let release!: () => void; const promise = new Promise<void>(resolve => { release = resolve; }); return { promise, release }; };
const staleMessage = "The captions changed during translation. Try again.";

for (const mode of ["only", "bilingual"] as const) for (const scenario of ["project", "scene", "roundtrip", "edit", "stop", "unrelated", "same"] as const) test(`caption ${mode} translation keeps correct ownership after ${scenario}`, async () => {
	const { EditorCore } = await import("@/core");
	const { buildDefaultScene } = await import("@/timeline/scenes");
	const { buildTextElement } = await import("@/timeline/element-utils");
	const { mediaTimeFromSeconds } = await import("@/wasm");
	const { translateCaptionTrack, trackCaptions } = await import("../translate");
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const initial = buildDefaultScene({ name: "Fixture", isMain: true });
	const firstCaption: TextElement = { ...buildTextElement({ raw: { name: "Caption 1", duration: mediaTimeFromSeconds({ seconds: 2 }), params: { content: "Original A", "caption.style": "clean", fontSize: 8 } }, startTime: mediaTimeFromSeconds({ seconds: 1 }) }), id: "same-caption" } as TextElement;
	const track: TextTrack = { id: "same-track", name: "Captions", type: "text", hidden: false, elements: [firstCaption] };
	const original = { ...initial, id: "same-scene", tracks: { ...initial.tracks, overlay: [track] } };
	const otherTrack = { ...track, elements: [{ ...firstCaption, params: { ...firstCaption.params, content: "Other caption B", fontSize: 17 } }] };
	const other = { ...original, tracks: { ...original.tracks, overlay: [otherTrack] } };
	const open = (projectId: string, scene: typeof original) => {
		editor.project.setActiveProject({ project: {
			metadata: { id: projectId, name: "Fixture only", createdAt: new Date(0), updatedAt: new Date(0) },
			scenes: [scene], currentSceneId: scene.id,
			settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 640, height: 360 }, background: { type: "color", color: "#000" } },
			version: 1,
		} as TProject });
		editor.scenes.setScenes({ scenes: [scene], activeSceneId: scene.id });
	};
	const snapshot = () => JSON.stringify(editor.scenes.getActiveScene().tracks);
	const texts = () => editor.scenes.getActiveScene().tracks.overlay.flatMap(track => track.elements.filter((e): e is TextElement => e.type === "text").map(e => String(e.params.content)));
	const held = gate(), entered = gate();
	const controller = new AbortController();
	const calls: unknown[] = [], unexpected: string[] = [];
	const http = spyOn(globalThis, "fetch").mockImplementation((async (input: RequestInfo | URL, init?: RequestInit) => {
		const url = String(input);
		if (url === "/api/captions/translate" && init?.method === "POST") {
			calls.push(JSON.parse(String(init.body))); entered.release(); await held.promise;
			return Response.json({ lines: ["Translated A"] });
		}
		unexpected.push(url); throw Error("Unexpected mock route");
	}) as unknown as typeof globalThis.fetch);
	let task: Promise<unknown> | undefined;
	try {
		open("fixture-project-a", original);
		task = translateCaptionTrack({ editor, trackId: track.id, to: "English", mode, signal: controller.signal }).catch((error: Error) => error.message);
		await entered.promise;
		if (scenario === "project") open("fixture-project-b", other);
		else if (scenario === "scene") open("fixture-project-a", { ...other, id: "other-scene" });
		else if (scenario === "roundtrip") { open("fixture-project-b", other); open("fixture-project-a", original); }
		else if (scenario === "stop") controller.abort();
		else if (scenario === "unrelated") {
			const scene = editor.scenes.getActiveScene();
			const unrelated = { ...otherTrack, id: "different-track", elements: [{ ...otherTrack.elements[0], id: "different-caption", params: { ...otherTrack.elements[0].params, content: "Other safe" } }] };
			editor.scenes.setScenes({ scenes: [{ ...scene, tracks: { ...scene.tracks, overlay: [...scene.tracks.overlay, unrelated] } }], activeSceneId: scene.id });
		}
		else if (scenario === "edit") {
			editor.timeline.updateElements({ updates: [{ trackId: track.id, elementId: firstCaption.id, patch: { params: { ...firstCaption.params, content: "User edited caption", fontSize: 21 } } }] });
		}
		const before = snapshot(), beforeText = texts(), depth = editor.command.depth();
		held.release();
		const result = await task;
		expect(calls).toEqual([{ to: "English", lines: ["Original A"] }]);
		if (scenario !== "same" && scenario !== "unrelated") {
			expect(texts()).toEqual(beforeText);
			expect(snapshot()).toBe(before);
			expect(editor.command.depth()).toBe(depth);
			expect(result).toBe(scenario === "stop" ? 0 : staleMessage);
		} else {
			expect(result).toBe(1);
			expect(editor.command.depth()).toBe(depth + 1);
			if (mode === "only") {
				expect(texts()).toEqual(scenario === "unrelated" ? ["Translated A", "Other safe"] : ["Translated A"]);
				expect(trackCaptions(editor, track.id)[0].params.fontSize).toBe(8);
			} else {
				expect(texts()).toEqual(scenario === "unrelated" ? ["Translated A", "Original A", "Other safe"] : ["Translated A", "Original A"]);
				expect(trackCaptions(editor, track.id)[0].params.content).toBe("Original A");
			}
			editor.command.undo();
			expect(snapshot()).toBe(before);
		}
		expect(unexpected).toEqual([]);
	} finally { held.release(); await task; http.mockRestore(); }
});
