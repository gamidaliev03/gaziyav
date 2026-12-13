import { afterEach, expect, mock, spyOn, test } from "bun:test";
import { flushPendingMediaWrites } from "@/commands/media/add-media-asset";
import { EditorCore } from "@/core";
import * as processing from "@/media/processing";
import { storageService } from "@/services/storage/service";
import { buildDefaultScene } from "@/timeline/scenes";
import { mediaTime } from "@/wasm";
import { placeResult, resultScope } from "../../result";
import { createTask, packResult, readResult } from "../format";

afterEach(async () => {
	await flushPendingMediaWrites("handoff-A");
	await flushPendingMediaWrites("handoff-B");
	mock.restore();
	EditorCore.reset();
});

async function reply() {
	const task = await createTask("image", "Morning");
	const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAA0AAAAHCAYAAADTcMcaAAAAJUlEQVR4AeyQoQ0AAAjDyDQX8wf3gtkDm16Typqid04VZZCI0x4AAP//EDyLSAAAAAZJREFUAwDBLRth24Wt6gAAAABJRU5ErkJggg==", "base64");
	const { blob } = await packResult(task, new File([png], "image.png"), new AbortController().signal);
	return { task, response: new File([blob], "reply.gzresult") };
}

test("cancellation during the final digest prevents .gzresult delivery", async () => {
	const { task, response } = await reply();
	const job = new AbortController();
	const reason = new DOMException("Cancelled", "AbortError");
	const digest = crypto.subtle.digest.bind(crypto.subtle);
	let calls = 0;
	spyOn(crypto.subtle, "digest").mockImplementation((algorithm, data) => {
		const sum = digest(algorithm, data);
		// One block, then the digest of the request and block hashes.
		if (++calls === 2) job.abort(reason);
		return sum;
	});
	await expect(readResult(task, response, job.signal)).rejects.toBe(reason);
});

async function setup() {
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const save = spyOn(storageService, "saveMediaAsset").mockResolvedValue({ inPlace: false });
	const scene = buildDefaultScene({ name: "Main", isMain: true });
	// Duplicated projects can have the same scene id.
	function open(id: string) {
		editor.project.setActiveProject({ project: {
			metadata: { id, name: id, createdAt: new Date(0), updatedAt: new Date(0), duration: mediaTime({ ticks: 0 }) },
			scenes: [scene], currentSceneId: scene.id, version: 31,
			settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 640, height: 360 }, background: { type: "color", color: "#000000" } },
		} });
		editor.scenes.setScenes({ scenes: [scene], activeSceneId: scene.id });
	}
	open("handoff-A");
	const scope = resultScope(editor);
	const { task, response } = await reply();
	const signal = new AbortController().signal;
	const file = await readResult(task, response, signal);
	const asset = { file, name: file.name, type: "image" as const, width: 13, height: 7 };
	const process = spyOn(processing, "processMediaAssets").mockResolvedValue([asset]);
	const apply = (signal: AbortSignal) => placeResult(editor, file, "image", signal, () => {}, scope);
	return { editor, open, process, save, apply, signal, asset };
}

test("a verified .gzresult cannot follow a stale Apply action into B or a reopened A", async () => {
	const { editor, open, process, save, apply, signal } = await setup();
	for (const id of ["handoff-B", "handoff-A", null]) {
		if (id) open(id);
		else editor.project.closeProject();
		const revision = editor.command.getRevision();
		await expect(apply(signal)).rejects.toThrow("stale");
		expect(editor.command.getRevision()).toBe(revision);
		expect(editor.media.getAssets()).toHaveLength(0);
	}
	expect(process).not.toHaveBeenCalled();
	expect(save).not.toHaveBeenCalled();
});

test("cancel and switch while importing a .gzresult releases the late asset without inserting it", async () => {
	const { editor, open, process, save, apply, asset } = await setup();
	const job = new AbortController();
	const url = URL.createObjectURL(asset.file);
	const revoke = spyOn(URL, "revokeObjectURL");
	const pending = Promise.withResolvers<processing.ProcessedMediaAsset[]>();
	process.mockReturnValueOnce(pending.promise);
	const inserting = apply(job.signal);
	expect(process).toHaveBeenCalledTimes(1);
	job.abort();
	open("handoff-B");
	const revision = editor.command.getRevision();
	pending.resolve([{ ...asset, url }]);
	await expect(inserting).rejects.toBe(job.signal.reason);
	expect(revoke).toHaveBeenCalledWith(url);
	await expect(apply(new AbortController().signal)).rejects.toThrow("stale");
	expect(process).toHaveBeenCalledTimes(1);
	expect(editor.command.getRevision()).toBe(revision);
	expect(editor.media.getAssets()).toHaveLength(0);
	expect(save).not.toHaveBeenCalled();
});

test("the same session can insert the verified file once", async () => {
	const { editor, save, apply, signal } = await setup();
	await apply(signal);
	await flushPendingMediaWrites("handoff-A");
	expect(editor.media.getAssets()).toHaveLength(1);
	expect(editor.scenes.getActiveScene().tracks.main.elements).toHaveLength(1);
	expect(save).toHaveBeenCalledTimes(1);
	expect(save.mock.calls[0][0].projectId).toBe("handoff-A");
});
