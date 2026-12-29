import { beforeAll, expect, spyOn, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { ImageElement } from "@/timeline";
import type { TProject } from "@/project/types";
import type { JobState } from "@/studio/server/jobs";
import type { OndeviceState } from "@/ondevice/client";

beforeAll(installOpenCutWasm);
const gate = () => { let release!: () => void; const promise = new Promise<void>(resolve => { release = resolve; }); return { promise, release }; };
const state: OndeviceState = { models: [{ id: "cleanup", title: "Cleanup", purpose: "Synthetic", downloadBytes: 1, diskBytes: 1, installBytes: 1, installed: true, verified: true }], library: { folder: "fixture" } };
const done: JobState = { id: "outline-test", kind: "cleanup-preview", status: "done", stages: [], cost: 0, startedAt: 1, result: { fileId: "synthetic-outline", area: 0.25 } } as JobState;
const message = "The clip changed during CleanUp. Select the object again.";

for (const mode of ["project", "scene", "file", "upload", "result", "stop", "same"] as const) test(`CleanUp outline preserves exact source ownership during ${mode}`, async () => {
	const { EditorCore } = await import("@/core");
	const { buildDefaultScene } = await import("@/timeline/scenes");
	const { buildElementFromMedia } = await import("@/timeline/element-utils");
	const { mediaTimeFromSeconds } = await import("@/wasm");
	const { previewObject } = await import("../run");
	const { useOndeviceStore } = await import("@/ondevice/client");
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const root = buildDefaultScene({ name: "Fixture", isMain: true });
	const original = new File(["fixture-a"], "fixture-a.png", { type: "image/png" });
	const replacement = new File(["fixture-b"], "fixture-b.png", { type: "image/png" });
	const clip = { ...buildElementFromMedia({ mediaId: "same-media", mediaType: "image", name: "Fixture photo", duration: mediaTimeFromSeconds({ seconds: 2 }), startTime: mediaTimeFromSeconds({ seconds: 0 }) }), id: "same-clip" } as ImageElement;
	const first = { ...root, id: "fixture-a-scene", tracks: { ...root.tracks, main: { ...root.tracks.main, elements: [clip] } } };
	const second = { ...first, id: "fixture-b-scene", tracks: { ...first.tracks, main: { ...first.tracks.main, elements: [{ ...clip }] } } };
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
	const held = gate(), entered = gate();
	const files: string[] = [], starts: unknown[] = [], reads: string[] = [], cancels: string[] = [], unexpected: string[] = [];
	const controller = new AbortController();
	const shell = Object.getOwnPropertyDescriptor(globalThis, "studioApp");
	const preserved = useOndeviceStore.getState();
	const http = spyOn(globalThis, "fetch").mockImplementation((async (input: RequestInfo | URL, init?: RequestInit) => {
		const url = String(input);
		if (url === "/api/ondevice/status") {
			if (mode === "project" || mode === "scene" || mode === "file") { entered.release(); await held.promise; }
			return Response.json(state);
		}
		if (url === "/api/studio/upload-path") {
			const body = JSON.parse(String(init?.body)); files.push(body.name);
			if (mode === "upload") { entered.release(); await held.promise; }
			return Response.json({ fileId: body.name, duration: 0, hasAudio: false, hasVideo: true });
		}
		if (url === "/api/studio/jobs/cleanup-preview" && init?.method === "POST") {
			starts.push(JSON.parse(String(init.body)));
			return Response.json({ ...done, status: "running", result: undefined });
		}
		if (url === "/api/studio/jobs/outline-test" && init?.method === "DELETE") {
			cancels.push(url); return Response.json({ cancelled: true });
		}
		if (url === "/api/studio/jobs/outline-test") {
			reads.push(url);
			if (mode === "result" || mode === "stop") { entered.release(); await held.promise; }
			return Response.json(done);
		}
		unexpected.push(url); throw new Error("Unexpected mock route");
	}) as unknown as typeof fetch);
	let task: Promise<unknown> | undefined;
	try {
		// Synthetic path only; the fetch boundary is intercepted and never reads a file.
		Object.defineProperty(globalThis, "studioApp", { configurable: true, value: { pathForFile: (file: File) => `/fixture-only/${file.name}` } });
		open("fixture-project-a", first, original);
		task = previewObject(clip.id, { at: 0, points: [[0.2, 0.4, 1]], brush: null }, undefined, controller.signal, clip.mediaId).catch((error: Error) => error.name === "AbortError" ? error.name : error.message);
		if (mode !== "same") {
			await entered.promise;
			if (mode === "stop") controller.abort();
			else if (mode === "scene") open("fixture-project-a", second, original);
			else if (mode === "file") editor.media.setAssets({ assets: [{ id: clip.mediaId, name: replacement.name, type: "image", file: replacement }] });
			else open("fixture-project-b", first, replacement);
			held.release();
			const outcome = await task;
			expect(files).toEqual(mode === "upload" || mode === "result" || mode === "stop" ? [original.name] : []);
			expect(starts).toHaveLength(mode === "result" || mode === "stop" ? 1 : 0);
			expect(reads).toHaveLength(mode === "result" || mode === "stop" ? 1 : 0);
			expect(outcome).toBe(mode === "stop" ? "AbortError" : message);
		} else {
			expect(await task).toEqual({ url: "/api/studio/file/synthetic-outline", area: 0.25 });
			expect(files).toEqual([original.name]);
			expect(starts).toEqual([{ fileId: original.name, at: 0, points: [[0.2, 0.4, 1]] }]);
			expect(reads).toHaveLength(1);
		}
		expect(cancels).toHaveLength(mode === "stop" ? 1 : 0);
		expect(unexpected).toEqual([]);
	} finally {
		held.release(); await task; http.mockRestore();
		if (shell) Object.defineProperty(globalThis, "studioApp", shell); else Reflect.deleteProperty(globalThis, "studioApp");
		useOndeviceStore.setState(preserved, true);
	}
});
