import { beforeAll, expect, spyOn, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { ImageElement } from "@/timeline";
import type { TProject } from "@/project/types";
import { DEMO } from "@/demo/flag";

beforeAll(installOpenCutWasm);
const sleep = () => new Promise<void>((resolve) => setTimeout(resolve, 5));
const until = async (check: () => boolean) => {
	for (let i = 0; i < 200 && !check(); i++) await sleep();
	if (!check()) throw new Error("Fixture local job did not start");
};

for (const duplicate of ["project", "scene"] as const) test(`a local photo effect and Stop belong to the original ${duplicate} even when clip IDs are duplicated`, async () => {
	expect(DEMO).toBe(false);
	const { EditorCore } = await import("@/core");
	const { buildDefaultScene } = await import("@/timeline/scenes");
	const { buildElementFromMedia } = await import("@/timeline/element-utils");
	const { startClipEffect, jobIdsOfClip } = await import("../apply");
	const { mediaTimeFromSeconds } = await import("@/wasm");
	const { useJobsStore } = await import("@/jobs/store");
	const processing = await import("@/media/processing");
	const { storageService } = await import("@/services/storage/service");
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const root = buildDefaultScene({ name: "Fixture A", isMain: true });
	const source = new File(["fixture-a"], "fixture-a.png", { type: "image/png" });
	const another = duplicate === "project" ? new File(["fixture-b"], "fixture-b.png", { type: "image/png" }) : source;
	const clip = { ...buildElementFromMedia({ mediaId: "same-media", mediaType: "image", name: "Fixture photo", duration: mediaTimeFromSeconds({ seconds: 2 }), startTime: mediaTimeFromSeconds({ seconds: 0 }) }), id: `same-clip-${duplicate}` } as ImageElement;
	const first = { ...root, id: `fixture-${duplicate}-scene-a`, tracks: { ...root.tracks, main: { ...root.tracks.main, elements: [clip] } } };
	const second = { ...first, id: duplicate === "scene" ? `fixture-${duplicate}-scene-b` : first.id, tracks: { ...first.tracks, main: { ...first.tracks.main, elements: [{ ...clip }] } } };
	const projectA = `fixture-${duplicate}-project-a`;
	const projectB = duplicate === "project" ? `fixture-${duplicate}-project-b` : projectA;
	const open = (projectId: string, scene: typeof first, file: File) => {
		const project = {
			metadata: { id: projectId, name: "QA only", createdAt: new Date(0), updatedAt: new Date(0) },
			scenes: [scene], currentSceneId: scene.id,
			settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 640, height: 360 }, background: { type: "color", color: "#000" } },
			version: 1,
		} as TProject;
		editor.project.setActiveProject({ project });
		editor.scenes.setScenes({ scenes: [scene], activeSceneId: scene.id });
		editor.media.setAssets({ assets: [{ id: clip.mediaId, name: file.name, type: "image", file }] });
	};
	const requests: Array<{ signal: AbortSignal; complete: (response: Response) => void }> = [];
	const fetchMock = spyOn(globalThis, "fetch").mockImplementation((async (input, init) => {
		if (!String(input).startsWith("/api/studio/neural/photo?") || !init?.signal) throw new Error("Unexpected fixture route");
		const signal = init.signal;
		return await new Promise<Response>((resolve, reject) => {
			requests.push({ signal, complete: resolve });
			signal.addEventListener("abort", () => reject(new DOMException("Cancelled", "AbortError")), { once: true });
		});
	}) as typeof fetch);
	const save = spyOn(storageService, "saveMediaAsset").mockResolvedValue({ inPlace: false });
	const process = spyOn(processing, "processMediaAssets").mockImplementation(async ({ files }) => Array.from(files, (file) => ({ file, name: file.name, type: "image" as const, width: 640, height: 360 })));
	const oldJobs = useJobsStore.getState().jobs;
	useJobsStore.setState({ jobs: [] });
	const aIds: string[] = [], bIds: string[] = [];
	let aTask: Promise<unknown> | null = null, bTask: Promise<unknown> | null = null;
	try {
		open(projectA, first, source);
		aTask = startClipEffect(first.tracks.main.id, clip.id, "quality", { size: "2" }, id => aIds.push(id));
		await until(() => requests.length === 1 && aIds.length === 1);
		expect(jobIdsOfClip(clip.id)).toEqual(aIds);
		expect(requests[0].signal.aborted).toBe(false);

		// The Inspector's Cancel button comes from exactly this list. If an identically
		// named clip in the other project/scene sees A's job, the same button would stop A.
		open(projectB, second, another);
		const foreign = jobIdsOfClip(clip.id);
		for (const job of useJobsStore.getState().jobs.filter(j => foreign.includes(j.id) && j.status === "running")) job.cancel?.();
		expect(requests[0].signal.aborted).toBe(false);
		expect(foreign).toEqual([]);

		bTask = startClipEffect(second.tracks.main.id, clip.id, "quality", { size: "2" }, id => bIds.push(id));
		await until(() => requests.length === 2 && bIds.length === 1);
		expect(jobIdsOfClip(clip.id)).toEqual(bIds);
		const intendedStop = useJobsStore.getState().jobs.find(j => jobIdsOfClip(clip.id).includes(j.id) && j.status === "running");
		expect(intendedStop?.id).toBe(bIds[0]);
		intendedStop?.cancel?.();
		expect(await bTask).toBeNull();
		expect(requests[1].signal.aborted).toBe(true);
		expect(requests[0].signal.aborted).toBe(false);

		// Finish A while B is on screen: a real MediaManager stores to A (mock disk),
		// and the clip in B must not be changed even though all element IDs match.
		requests[0].complete(new Response(new Blob(["local result"], { type: "image/png" })));
		expect(await aTask).not.toBeNull();
		expect(save.mock.calls.map(([entry]) => entry.projectId)).toEqual([projectA]);
		expect((editor.scenes.getActiveScene().tracks.main.elements[0] as ImageElement).mediaId).toBe(clip.mediaId);
		expect(editor.media.getAssets().length).toBe(duplicate === "project" ? 1 : 2);
	} finally {
		for (const job of useJobsStore.getState().jobs) if (job.status === "running") job.cancel?.();
		await Promise.allSettled([aTask,bTask]);
		fetchMock.mockRestore();
		save.mockRestore();
		process.mockRestore();
		useJobsStore.setState({ jobs: oldJobs });
	}
});
