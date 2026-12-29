import { expect, spyOn, test } from "bun:test";
import { EditorCore } from "@/core";
import type { TProject } from "@/project/types";
import { storageService } from "@/services/storage/service";
import { mediaTime } from "@/wasm";
import { createEngine } from "../engine";
import { boardsForProjectCopy, emptyDoc, makeNode, makeEdge, type BoardsDoc, type NodeJob, nodeSig, type NodeOutput } from "../model";
import { boardOf, shownBoard, useNodesStore } from "../store";
import type { EngineHooks, NodeRunner } from "../types";

const S = () => useNodesStore.getState();
const hooks: EngineHooks = {
	board: id => boardOf(S(), id), projectId: () => S().projectId ?? "",
	setOutput: (b, n, o) => S().setOutput(n, o, b), setJob: (b, n, j) => S().setJob(n, j, b),
	setRun: (n, r) => S().setRun(n, r), deferNodeChange: (p, b, n, change) => S().deferNodeChange(p, b, n, change),
};
const out = (type: NodeOutput["type"], mediaId: string): NodeOutput => ({ type, mediaId, sig: "fixture-old-output", madeAt: 1 });

// Practice duplicate/delete against the real ProjectManager with an entirely in-memory storage service.
// A synthetic runner records any attempt to reattach the original owner's accepted order.
test("duplicating a project never copies running node receipts, even when the original is deleted", async () => {
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const A = "fixture-duplicate-receipt-original";
	const boards = emptyDoc();
	const first = boards.list[0];
	const picture = makeNode("picture", { x: 0, y: 0 }, { mode: "generate", params: { prompt: "Synthetic picture" }, output: out("picture", "image-result"), takes: [out("picture", "image-older")] });
	const text = makeNode("text", { x: 0, y: 200 }, { params: { text: "Synthetic words" } });
	const voice = makeNode("voice", { x: 300, y: 200 }, { output: out("audio", "voice-result") });
	const video = makeNode("video", { x: 0, y: 400 }, { mode: "media", source: { from: "media", id: "video-source" } });
	const lip = makeNode("lipsync", { x: 600, y: 200 }, { output: out("video", "lip-result") });
	first.nodes.push(picture, text, voice, video, lip);
	first.edges.push(makeEdge({ node: text.id, port: "out" }, { node: voice.id, port: "text" }), makeEdge({ node: voice.id, port: "out" }, { node: lip.id, port: "sound" }), makeEdge({ node: video.id, port: "out" }, { node: lip.id, port: "face" }));
	for (const [node, api] of [[picture, "cloud"], [voice, "voice"], [lip, "studio"]] as const) node.job = { api, id: `${api}-original-receipt`, startedAt: 10, sig: nodeSig(first, node.id) } satisfies NodeJob;
	const another = emptyDoc();
	const second = another.list[0];
	const videoGen = makeNode("video", { x: 0, y: 0 }, { mode: "generate", params: { prompt: "Synthetic video" }, output: out("video", "video-result") });
	second.nodes.push(videoGen);
	videoGen.job = { api: "cloud", id: "other-board-receipt", startedAt: 10, sig: nodeSig(second, videoGen.id) };
	boards.list.push(second);
	const before = structuredClone(boards);
	const project: TProject = { metadata: { id: A, name: "Synthetic original", duration: mediaTime({ ticks: 0 }), createdAt: new Date(0), updatedAt: new Date(0) }, scenes: [], currentSceneId: "", settings: { fps: { numerator: 30, denominator: 1 }, canvasSize: { width: 640, height: 360 }, background: { type: "color", color: "#000" } }, version: 31, boards };
	const assets = ["image-result", "image-older", "voice-result", "video-source", "lip-result", "video-result"].map(id => ({ id, name: id, type: id.startsWith("image") ? "image" as const : id.startsWith("voice") ? "audio" as const : "video" as const, file: new File([`fixture-${id}`], id) }));
	const saved = new Map<string, TProject>([[A, project]]);
	const load = spyOn(storageService, "loadProject").mockImplementation(async ({ id }) => saved.has(id) ? { project: saved.get(id)! } : null);
	const write = spyOn(storageService, "saveProject").mockImplementation(async ({ project }) => { saved.set(project.metadata.id, project); });
	const loadMedia = spyOn(storageService, "loadAllMediaAssets").mockImplementation(async ({ projectId }) => { expect(projectId).toBe(A); return assets; });
	const inventory = spyOn(storageService, "listProjectMediaMetadata").mockImplementation(async ({ projectId }) => { expect(projectId).toBe(A); return assets.map(({ file, ...meta }) => ({ ...meta, size: file.size, lastModified: file.lastModified })); });
	const writeMedia = spyOn(storageService, "saveMediaAsset").mockResolvedValue({ inPlace: false });
	const deleteMock = spyOn(storageService, "deleteProjectWithResult").mockImplementation(async ({ id }) => { saved.delete(id); return { mirrorRemoved: true }; });
	const deleteMedia = spyOn(storageService, "deleteProjectMedia").mockResolvedValue();
	const off = S().setSaver(() => true);
	try {
		const [B] = await editor.project.duplicateProjects({ ids: [A] });
		expect(B).not.toBe(A);
		const duplicate = saved.get(B)!;
		expect(duplicate.boards?.list.map(b => b.id)).toEqual(before.list.map(b => b.id));
		expect(duplicate.boards?.list.flatMap(b => b.nodes.map(n => n.id))).toEqual(before.list.flatMap(b => b.nodes.map(n => n.id)));
		expect(project.boards).toEqual(before);
		expect(writeMedia.mock.calls.map(([args]) => [args.projectId, args.mediaAsset.id])).toEqual(assets.map(a => [B, a.id]));
		// The original has actually been removed from the mocked project storage via ProjectManager.
		expect(await editor.project.deleteProjects({ ids: [A] })).toEqual([A]);
		expect(saved.has(A)).toBe(false);
		expect(saved.has(B)).toBe(true);

		const follows: Array<{ id: string | undefined; projectId: string }> = [];
		let starts = 0;
		const runner: NodeRunner = {
			price: () => ({ usd: 0, steps: 1 }),
			run: async () => { starts++; throw new Error("No fresh order in fixture"); },
			reattach: async (_node, receipt, ctl) => { follows.push({ id: receipt.id, projectId: ctl.projectId }); return null; },
		};
		const engine = createEngine({ "picture:generate": runner, "video:generate": runner, voice: runner, lipsync: runner }, hooks);
		S().openFor(B, duplicate.boards);
		for (const b of S().doc!.list) await engine.reattach(b);
		expect(follows).toEqual([]); // the copied board must never access the deleted original's service receipts
		expect(starts).toBe(0);
		expect(S().doc!.list.flatMap(b => b.nodes).every(n => !n.job)).toBe(true);
		const expected = before.list.map(b => ({ ...b, nodes: b.nodes.map(({ job: _job, ...n }) => n) }));
		expect(duplicate.boards?.list).toEqual(expected);
		expect(project.boards).toEqual(before);
		// A normal board edit and Undo/Redo can never restore a receipt into the copy.
		S().setParams(picture.id, { prompt: "Edited synthetic picture" });
		S().undo();
		expect(shownBoard(S())?.nodes.find(n => n.id === picture.id)?.output).toEqual(picture.output);
		expect(shownBoard(S())?.nodes.find(n => n.id === picture.id)?.takes).toEqual(picture.takes);
		S().redo();
		expect(shownBoard(S())?.nodes.find(n => n.id === picture.id)?.job).toBeUndefined();
	} finally {
		S().unload(); off();
		for (const m of [load, write, loadMedia, inventory, writeMedia, deleteMock, deleteMedia]) m.mockRestore();
		editor.save.stop(); EditorCore.reset();
	}
});


test("copying a legacy malformed optional board cannot block the project copy", () => {
	const raw = { v: 1, shown: "legacy", list: [null, { id: "legacy" }, { id: "valid", nodes: [null, { id: "n", job: { id: "old-service-receipt" }, output: { mediaId: "finished" } }] }] } as unknown as BoardsDoc;
	const copied = boardsForProjectCopy(raw);
	expect(copied.list[0]).toBeNull();
	expect(copied.list[1] as unknown).toEqual({ id: "legacy" });
	expect(copied.list[2].nodes as unknown).toEqual([null, { id: "n", output: { mediaId: "finished" } }]);
	expect(raw.list[2].nodes[1].job as unknown).toEqual({ id: "old-service-receipt" });
});
