import { beforeAll, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";

beforeAll(async () => { await installOpenCutWasm(); });

test("stopping an assistant edit leaves an independently started manual export running", async () => {
	const { EditorCore } = await import("@/core");
	const { buildDefaultScene } = await import("@/timeline/scenes");
	const { buildElementFromMedia } = await import("@/timeline/element-utils");
	const { runTool } = await import("../tools");
	const { jobCenter, useJobsStore } = await import("@/jobs/store");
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
	const ac = new AbortController();
	let cancelled = 0;
	const alreadyStopped = new AbortController();
	alreadyStopped.abort();
	const before = editor.command.depth();
	await expect(runTool("speed", JSON.stringify({ id, rate: 2 }), alreadyStopped.signal)).rejects.toThrow();
	expect(editor.command.depth()).toBe(before);
	const result = runTool("speed", JSON.stringify({ id, rate: 1, opticalFlow: true }), ac.signal);
	// Same event-loop ordering as a person starting Export while the chat command is settling.
	const manual = jobCenter.start({ kind: "export", title: "Manual export", cancel: () => { cancelled++; } });
	try {
		ac.abort();
		await result.catch((err: Error) => { if (err.name !== "AbortError") throw err; });
		expect(cancelled).toBe(0);
		expect(useJobsStore.getState().jobs.find((job) => job.id === manual)?.status).toBe("running");
	} finally {
		jobCenter.remove(manual);
	}
});
