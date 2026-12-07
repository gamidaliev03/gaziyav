import { beforeAll, expect, spyOn, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { MediaAsset } from "@/media/types";

let core: typeof import("@/core");
let neural: typeof import("./apply");
let jobs: typeof import("@/jobs/store");
let scenes: typeof import("@/timeline/scenes");
let wasm: typeof import("@/wasm");

beforeAll(async () => {
	await installOpenCutWasm();
	[core, neural, jobs, scenes, wasm] = await Promise.all([
		import("@/core"), import("./apply"), import("@/jobs/store"), import("@/timeline/scenes"), import("@/wasm"),
	]);
});

const audio = (id: string): MediaAsset => ({ id, name: `${id}.wav`, type: "audio", file: new File([id], `${id}.wav`), duration: 3 });
const activeJob = () => jobs.useJobsStore.getState().jobs.find(({ status, tab }) => status === "running" && tab === "media");

function setup() {
	core.EditorCore.reset();
	const editor = core.EditorCore.getInstance();
	editor.save.stop();
	const scene = scenes.buildDefaultScene({ name: "Main", isMain: true });
	const project = {
		metadata: { id: "audio-project", name: "Media", duration: wasm.ZERO_MEDIA_TIME, createdAt: new Date(0), updatedAt: new Date(0) },
		scenes: [scene],
		currentSceneId: scene.id,
		settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 1280, height: 720 }, background: { type: "color" as const, color: "#000000" } },
		version: 1,
	};
	editor.project.setActiveProject({ project });
	editor.scenes.setScenes({ scenes: [scene], activeSceneId: scene.id });
	return { editor, project };
}

test("switching projects stops the remainder of the Media sound batch and its current preparation", async () => {
	const { editor, project } = setup();
	const started = Promise.withResolvers<void>();
	const pending = Promise.withResolvers<Response>();
	const request = spyOn(globalThis, "fetch").mockImplementation(Object.assign(() => {
		started.resolve();
		return pending.promise;
	}, { preconnect: fetch.preconnect }));
	try {
		const work = neural.processMediaFiles(project.metadata.id, [audio("one"), audio("two")], "voiceChange");
		await started.promise;
		const job = activeJob();
		expect(job?.cancel).toBeDefined();
		editor.project.setActiveProject({ project: { ...project, metadata: { ...project.metadata, id: "another-project" } } });
		pending.resolve(Response.json({ hit: null }));
		await work;
		expect(request).toHaveBeenCalledTimes(1);
		expect(jobs.useJobsStore.getState().jobs.some((item) => item.id === job?.id)).toBe(false);
	} finally {
		request.mockRestore();
	}
});

test("Cancel sends DELETE for the known local sound job and skips the rest of the batch", async () => {
	const { project } = setup();
	const uploaded = Promise.withResolvers<void>();
	const request = spyOn(globalThis, "fetch").mockImplementation(Object.assign(async () => Response.json({ hit: null }), { preconnect: fetch.preconnect }));
	const original = Object.getOwnPropertyDescriptor(globalThis, "XMLHttpRequest");
	let submissions = 0;
	class Upload {
		upload = {};
		status = 200;
		responseText = JSON.stringify({ job: { id: "local-sound-job", status: "running", stages: [] }, source: null });
		onload?: () => void;
		onloadend?: () => void;
		open() {}
		setRequestHeader() {}
		send() {
			submissions++;
			this.onload?.();
			this.onloadend?.();
			uploaded.resolve();
		}
	}
	Object.defineProperty(globalThis, "XMLHttpRequest", { configurable: true, writable: true, value: Upload });
	try {
		const work = neural.processMediaFiles(project.metadata.id, [audio("one"), audio("two")], "voiceChange");
		await uploaded.promise;
		const job = activeJob();
		job?.cancel?.();
		await work;
		expect(request.mock.calls.some(([url, options]) => url === "/api/studio/jobs/local-sound-job" && options?.method === "DELETE")).toBe(true);
		expect(submissions).toBe(1);
		expect(jobs.useJobsStore.getState().jobs.some((item) => item.id === job?.id)).toBe(false);
	} finally {
		if (original) Object.defineProperty(globalThis, "XMLHttpRequest", original);
		else Reflect.deleteProperty(globalThis, "XMLHttpRequest");
		request.mockRestore();
	}
});
