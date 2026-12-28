import { beforeAll, expect, test } from "bun:test";
import { installOpenCutWasm } from "@/commands/__tests__/wasm-setup";
import type { EditorCore } from "@/core";
import type { MediaAsset } from "@/media/types";

let finishMediaImport: typeof import("../auto-place").finishMediaImport;
let imported: typeof import("../auto-place").useImportedSelection;
beforeAll(async () => {
	await installOpenCutWasm();
	const module = await import("../auto-place");
	finishMediaImport = module.finishMediaImport;
	imported = module.useImportedSelection;
});

function fixture() {
	const first: MediaAsset = { id: "first", name: "first.png", type: "image", file: new File(["1"], "first.png") };
	const second: MediaAsset = { id: "second", name: "second.png", type: "image", file: new File(["2"], "second.png") };
	let sessionToken = 1, projectId = "origin", sceneId = "scene";
	let assets = [first, second], commandCount = 0;
	const editor = {
		media: { getSessionToken: () => sessionToken, getAssets: () => assets },
		project: { getActiveOrNull: () => ({ metadata: { id: projectId }, settings: {} }) },
		scenes: { getActiveSceneOrNull: () => ({ id: sceneId, tracks: { main: { elements: [{}] }, overlay: [], audio: [] } }) },
		command: { execute: () => { commandCount++; } },
	} as unknown as EditorCore;
	const context = { projectId, sceneId, sessionToken };
	return { editor, context, first, second, commandCount: () => commandCount,
		reopen: () => { sessionToken++; },
		switchProject: () => { projectId = "another"; },
		switchScene: () => { sceneId = "next"; },
		removeFirst: () => { assets = [second]; },
	};
}

test("a reopened project or switched scene does not accept the previous import's placement or highlight", () => {
	for (const change of ["reopen", "switchProject", "switchScene"] as const) {
		const f = fixture();
		imported.getState().set(["untouched"]);
		f[change]();
		finishMediaImport(f.editor, f.context, [f.first, f.second]);
		expect(imported.getState().pick?.ids).toEqual(["untouched"]);
		expect(f.commandCount()).toBe(0);
	}
});

test("the current multi-file batch excludes a clip removed while its following file imported", () => {
	const f = fixture();
	imported.getState().set(["untouched"]);
	f.removeFirst();
	finishMediaImport(f.editor, f.context, [f.first, f.second]);
	expect(imported.getState().pick?.ids).toEqual(["second"]);
	expect(f.commandCount()).toBe(0); // nonempty timeline remains unchanged
});
