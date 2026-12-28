import { beforeAll, expect, spyOn, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import { DEMO } from "@/demo/flag";
beforeAll(async () => { await installOpenCutWasm(); });

test.skipIf(!DEMO)("browser chat's formerly 'free' effect does not send a file or buy a job when the user declines", async () => {
	const { EditorCore } = await import("@/core");
	const { buildDefaultScene } = await import("@/timeline/scenes");
	const { buildElementFromMedia } = await import("@/timeline/element-utils");
	const { runTool } = await import("../tools");
	const { mediaTimeFromSeconds: mt } = await import("@/wasm");
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scene = buildDefaultScene({ name: "Test", isMain: true });
	editor.project.setActiveProject({ project: {
		metadata: { id: "job-ownership", name: "Test", createdAt: new Date(0), updatedAt: new Date(0) },
		scenes: [scene], currentSceneId: scene.id, settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 640, height: 360 } }, version: 1,
	} as import("@/project/types").TProject });
	editor.scenes.setScenes({ scenes: [scene], activeSceneId: scene.id });
	const file = new File(["fixture"], "fixture.mp4", { type: "video/mp4" });
	editor.media.setAssets({ assets: [{ id: "video", type: "video", name: file.name, file, url: "blob:fixture", duration: 2 }] });
	const element = buildElementFromMedia({ mediaId: "video", mediaType: "video", name: file.name, duration: mt({ seconds: 2 }), startTime: mt({ seconds: 0 }) });
	editor.timeline.insertElement({ element, placement: { mode: "explicit", trackId: scene.tracks.main.id } });
	const id = editor.scenes.getActiveScene().tracks.main.elements[0].id;
	const { answerSpend, useSpend } = await import("@/cloud/spend");
	const descriptor = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
	const fetch = spyOn(globalThis, "fetch").mockImplementation((async () => { throw new Error("QA stops before network"); }) as unknown as typeof globalThis.fetch);
	const controller = new AbortController();
	try {
		Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: () => "test-fixture-key", setItem() {}, removeItem() {} } });
		const pending = runTool("ai_effect", JSON.stringify({ id, kind: "upscale_2x" }), controller.signal);
		for (let i = 0; i < 100 && !useSpend.getState().ask && !fetch.mock.calls.length; i++) await new Promise((r) => setTimeout(r, 5));
		const ask = useSpend.getState().ask;
		if (ask) await answerSpend("no");
		const answer = await pending;
		expect(fetch.mock.calls.map(([input]) => String(input))).toEqual([]);
		expect(ask?.what).toContain("WaveSpeed");
		expect(ask?.cost).toBeNull();
		expect(fetch).not.toHaveBeenCalled();
		expect(answer.ok).toBe(false);
		expect(editor.media.getAssets()).toHaveLength(1);
	} finally {
		if (useSpend.getState().ask) await answerSpend("no");
		controller.abort();
		fetch.mockRestore();
		if (descriptor) Object.defineProperty(globalThis, "localStorage", descriptor);
		else Reflect.deleteProperty(globalThis, "localStorage");
	}
});
