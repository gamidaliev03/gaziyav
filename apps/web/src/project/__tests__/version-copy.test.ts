import { afterEach, expect, mock, spyOn, test } from "bun:test";
import { EditorCore } from "@/core";
import { emptyDoc, makeNode, nodeSig, type BoardsDoc } from "@/nodes/model";
import { boardOf, useNodesStore } from "@/nodes/store";
import { createEngine } from "@/nodes/engine";
import { storageService } from "@/services/storage/service";
import type { SerializedProject } from "@/services/storage/types";
import { mediaTime } from "@/wasm";
import { openVersionAsCopy, type ProjectVersion } from "../versions";

const id = "saved-project";
const at = 1_700_000_000_000;
const iso = new Date(at).toISOString();
const requested: ProjectVersion = { where: "browser", reason: "open", key: String(at), at };

function editorWithVersion(boards?: BoardsDoc) {
	const project: SerializedProject = {
		metadata: { id, name: "Original", duration: mediaTime({ ticks: 0 }), createdAt: iso, updatedAt: iso },
		scenes: [],
		currentSceneId: "",
		settings: { canvasSize: { width: 1080, height: 1920 }, fps: { numerator: 30, denominator: 1 }, background: { type: "color", color: "#000" } },
		version: 30,
		...(boards && { boards }),
	};
	const editor = EditorCore.getInstance();
	editor.save.stop();
	editor.project.setActiveProject({ project: storageService.deserializeProject({ serializedProject: project }) });
	const flush = spyOn(editor.save, "flush").mockResolvedValue(true);
	spyOn(editor.project, "listVersions").mockResolvedValue([{ project, projectId: id, createdAt: at, reason: "open" }]);
	spyOn(editor.project, "loadAllProjects").mockResolvedValue();
	const file = new File(["clip"], "clip.mov");
	const load = spyOn(storageService, "loadAllMediaAssets").mockResolvedValue([{ id: "clip", name: file.name, type: "video", file }]);
	const saveFile = spyOn(storageService, "saveMediaAsset").mockResolvedValue({ inPlace: false });
	const saveProject = spyOn(storageService, "saveSerializedProject").mockResolvedValue();
	const clear = spyOn(storageService, "deleteProjectMedia").mockResolvedValue();
	const remove = spyOn(storageService, "deleteProject").mockResolvedValue();
	return { clear, flush, load, remove, saveFile, saveProject, project, editor };
}

afterEach(() => {
	EditorCore.peekInstance()?.save.stop();
	EditorCore.reset();
	mock.restore();
});

test("a version is upgraded and its media staged before publishing an independent project", async () => {
	const { saveFile, saveProject } = editorWithVersion();
	saveProject.mockImplementationOnce(async () => { expect(saveFile).toHaveBeenCalledTimes(1); });
	const idOfCopy = await openVersionAsCopy(id, requested, "Restored copy");
	expect(idOfCopy).toBeTruthy();
	expect(idOfCopy).not.toBe(id);
	expect(saveFile.mock.calls[0][0].projectId).toBe(idOfCopy!);
	expect(saveProject.mock.calls[0][0].serialized).toMatchObject({
		metadata: { id: idOfCopy!, name: "Restored copy" },
		version: 31,
	});
});

test("a version copy failure rolls back its staged media and never publishes a partial project", async () => {
	const { clear, remove, saveFile, saveProject } = editorWithVersion();
	const ioError = new Error("disk full");
	saveFile.mockRejectedValueOnce(ioError);
	const failure = await openVersionAsCopy(id, requested, "Restored copy").catch(error => error);
	expect(failure).toBeInstanceOf(Error);
	expect(failure.message).toContain("Couldn't copy media");
	expect(failure.cause).toBe(ioError);
	const failedId = saveFile.mock.calls[0][0].projectId;
	expect(clear).toHaveBeenCalledWith({ projectId: failedId });
	// No project metadata was published, so only staged bytes need cleanup.
	expect(remove).not.toHaveBeenCalled();
	expect(saveProject).not.toHaveBeenCalled();
});

test("opening a version cannot leave a project whose unsaved edits failed to flush", async () => {
	const { flush, load, saveProject } = editorWithVersion();
	flush.mockResolvedValueOnce(false);
	expect(await openVersionAsCopy(id, requested, "Restored copy")).toBeNull();
	expect(load).not.toHaveBeenCalled();
	expect(saveProject).not.toHaveBeenCalled();
});


test("opening a saved version as an independent project never recovers the original's node receipt", async () => {
	const boards = emptyDoc();
	const b = boards.list[0];
	const node = makeNode("picture", { x: 0, y: 0 }, { mode: "generate", params: { prompt: "Synthetic image" }, output: { type: "picture", mediaId: "clip", madeAt: 1, sig: "old" } });
	b.nodes.push(node);
	node.job = { api: "cloud", id: "version-source-receipt", startedAt: 1, sig: nodeSig(b, node.id) };
	const before = structuredClone(boards);
	const { saveFile, saveProject, project, editor } = editorWithVersion(boards);
	const copyId = await openVersionAsCopy(id, requested, "Independent synthetic version");
	expect(copyId).toBeTruthy();
	expect(copyId).not.toBe(id);
	expect(saveFile.mock.calls[0][0].projectId).toBe(copyId!);
	const copied = saveProject.mock.calls[0][0].serialized;
	expect(copied.metadata.id).toBe(copyId!);
	const S = () => useNodesStore.getState();
	const off = S().setSaver(() => true);
	try {
		S().openFor(copyId!, copied.boards);
		const follows: string[] = [];
		const engine = createEngine({ "picture:generate": {
			price: () => ({ usd: 0, steps: 1 }),
			run: async () => { throw new Error("No new generation in fixture"); },
			reattach: async (_n, receipt, ctl) => { follows.push(`${ctl.projectId}:${receipt.id}`); return null; },
		} }, {
			board: bid => boardOf(S(), bid), projectId: () => S().projectId ?? "",
			setOutput: (bid, nid, output) => S().setOutput(nid, output, bid), setJob: (bid, nid, receipt) => S().setJob(nid, receipt, bid), setRun: (nid, run) => S().setRun(nid, run),
		});
		for (const board of S().doc!.list) await engine.reattach(board);
		expect(follows).toEqual([]);
		expect(copied.boards?.list[0].nodes[0].job).toBeUndefined();
		expect(copied.boards?.list[0].nodes[0].output).toEqual(node.output);
		expect(project.boards).toEqual(before);
		expect(editor.project.getActive().boards).toEqual(before);
	} finally {
		S().unload(); off();
	}
});
