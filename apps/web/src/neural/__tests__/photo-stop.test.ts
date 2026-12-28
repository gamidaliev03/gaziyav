import { beforeAll, expect, test, spyOn } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { ImageElement } from "@/timeline";
import { DEMO } from "@/demo/flag";

beforeAll(async () => { await installOpenCutWasm(); });
const sleep = () => new Promise<void>((resolve) => setTimeout(resolve, 5));
for (const family of ["background", "quality"] as const) test(`stopping a photo ${family} keeps its source and does not resubmit`, async () => {
	const { EditorCore } = await import("@/core");
	const { buildDefaultScene } = await import("@/timeline/scenes");
	const { buildElementFromMedia } = await import("@/timeline/element-utils");
	const { applyToPhoto, startClipEffect } = await import("../apply");
	const { mediaTimeFromSeconds } = await import("@/wasm");
	const { useSpend, answerSpend } = await import("@/cloud/spend");
	const { useJobsStore } = await import("@/jobs/store");
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scene = buildDefaultScene({ name: "Test", isMain: true });
	editor.project.setActiveProject({ project: {
		metadata: { id: "photo-stop", name: "Test", createdAt: new Date(0), updatedAt: new Date(0) },
		scenes: [scene], currentSceneId: scene.id, settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 640, height: 360 } }, version: 1,
	} as import("@/project/types").TProject });
	editor.scenes.setScenes({ scenes: [scene], activeSceneId: scene.id });
	const file = new File(["fixture"], "fixture.png", { type: "image/png" });
	editor.media.setAssets({ assets: [{ id: "photo", type: "image", name: file.name, file, url: "blob:fixture" }] });
	const built = buildElementFromMedia({ mediaId: "photo", mediaType: "image", name: "Photo", duration: mediaTimeFromSeconds({ seconds: 2 }), startTime: mediaTimeFromSeconds({ seconds: 0 }) });
	editor.timeline.insertElement({ element: built, placement: { mode: "explicit", trackId: scene.tracks.main.id } });
	const clip = () => editor.scenes.getActiveScene().tracks.main.elements[0] as ImageElement;
	const id = clip().id, originalJobs = useJobsStore.getState().jobs;
	const storageDescriptor = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
	const fixtureStorage = { getItem: (key: string) => key === "gz-web-wavespeed-key" ? "fake-test-key" : null, setItem() {}, removeItem() {} };
	const calls: string[] = [];
	let signal: AbortSignal | null | undefined;
	const http = spyOn(globalThis, "fetch").mockImplementation((async (input: RequestInfo | URL, init: RequestInit = {}) => {
		const url = String(input); calls.push(url);
		if (DEMO && url.endsWith("/media/upload/binary")) return Response.json({ data: { download_url: "https://cdn.wavespeed.ai/fixture.png" } });
		if (DEMO && (url.includes("image-background-remover") || url.includes("image-upscaler"))) return Response.json({ data: { id: "test-id", status: "created" } });
		if (DEMO && url.endsWith("/cancel")) return Response.json({ data: {} });
		if (DEMO ? !url.endsWith("/test-id/result") : !url.startsWith("/api/studio/neural/photo?")) throw new Error("Unexpected test route");
		signal = init.signal;
		return new Promise<Response>((_, reject) => signal?.addEventListener("abort", () => reject(signal?.reason), { once: true }));
	}) as unknown as typeof fetch);
	try {
		Object.defineProperty(globalThis, "localStorage", { configurable: true, value: fixtureStorage });
		useJobsStore.setState({ jobs: [] });
		const claimed: string[] = [];
		const task = family === "quality" ? startClipEffect(scene.tracks.main.id, id, family, { size: "2" }, (jobId) => claimed.push(jobId)) : null;
		if (family === "background") expect(applyToPhoto(scene.tracks.main.id, id, {})).toBe(true);
		else expect(task).not.toBeNull();
		for (let i = 0; i < 100 && !calls.some((url) => DEMO ? url.endsWith("/result") : url.startsWith("/api/studio/neural/photo?")); i++) {
			if (DEMO && useSpend.getState().ask) await answerSpend("once");
			await sleep();
		}
		const job = useJobsStore.getState().jobs[0];
		expect(typeof job?.cancel).toBe("function");
		if (family === "quality") expect(claimed).toEqual([job.id]);
		expect(signal?.aborted).toBe(false);
		job.cancel!();
		for (let i = 0; i < 100 && useJobsStore.getState().jobs.some((j) => j.id === job.id && j.status === "running"); i++) await sleep();
		if (task) expect(await task).toBeNull();
		expect(signal?.aborted).toBe(true);
		expect(useJobsStore.getState().jobs.find((j) => j.id === job.id)).toBeUndefined(); // standard cancellation removes the job; no error with Retry
		expect(clip().mediaId).toBe("photo");
		expect(editor.media.getAssets()).toHaveLength(1);
		if (DEMO) expect(calls.filter((url) => url.endsWith("/cancel"))).toHaveLength(1);
		expect(calls.filter((url) => DEMO ? /image-background-remover|image-upscaler/.test(url) : url.startsWith("/api/studio/neural/photo?"))).toHaveLength(1);
	} finally {
		http.mockRestore();
		if (storageDescriptor) Object.defineProperty(globalThis, "localStorage", storageDescriptor);
		else Reflect.deleteProperty(globalThis, "localStorage");
		useJobsStore.setState({ jobs: originalJobs });
	}
});
