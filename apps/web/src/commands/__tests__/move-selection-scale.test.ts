import { beforeAll, expect, test } from "bun:test";
import { installOpenCutWasm } from "./wasm-setup";
import type { SceneTracks, VideoElement } from "@/timeline/types";
import type { TProject } from "@/project/types";

let core: typeof import("@/core");
let commands: typeof import("@/commands/timeline");
let wasm: typeof import("@/wasm");
beforeAll(async () => {
	await installOpenCutWasm();
	core = await import("@/core");
	commands = await import("@/commands/timeline");
	wasm = await import("@/wasm");
});

function fixture(count: number) {
	core.EditorCore.reset();
	const editor = core.EditorCore.getInstance();
	editor.save.stop();
	const scene = (
		require("@/timeline/scenes") as typeof import("@/timeline/scenes")
	).buildDefaultScene({ name: "group move fixture", isMain: true });
	const t = (n: number) => wasm.mediaTime({ ticks: n });
	let visits = 0;
	const elements: VideoElement[] = Array.from({ length: count }, (_, i) => ({
		get id() {
			visits++;
			return "v" + i;
		},
		type: "video",
		mediaId: "m",
		name: "synthetic",
		startTime: t(i * 10),
		duration: t(10),
		trimStart: t(0),
		trimEnd: t(0),
		params: {},
	}));
	const tracks: SceneTracks = {
		main: { ...scene.tracks.main, elements },
		overlay: [
			{ ...scene.tracks.main, id: "destination", elements: [] },
			{ ...scene.tracks.main, id: "untouched", elements: [] },
		],
		audio: [],
	};
	const active = { ...scene, tracks };
	editor.project.setActiveProject({
		project: {
			metadata: {
				id: "moves",
				name: "moves",
				createdAt: new Date(0),
				updatedAt: new Date(0),
			},
			settings: {
				fps: { numerator: 25, denominator: 1 },
				canvasSize: { width: 480, height: 270 },
				background: { type: "color", color: "#000000" },
			},
			scenes: [active],
			currentSceneId: active.id,
			version: 1,
		} as unknown as TProject,
	});
	editor.scenes.setScenes({ scenes: [active], activeSceneId: active.id });
	const before = editor.scenes.getActiveScene().tracks;
	const moves = Array.from({ length: count / 2 }, (_, i) => ({
		elementId: "v" + (2 * i + 1),
		sourceTrackId: before.main.id,
		targetTrackId: "destination",
		newStartTime: t(i * 12 + 30),
	}));
	const command = new commands.MoveElementCommand({ moves });
	visits = 0;
	const result = command.execute();
	return { editor, command, before, moves, result, visits };
}

test("multi-clip drag resolves source clips in linear work", () => {
	const { editor, moves, visits } = fixture(1200);
	console.log("TIMELINE_GROUP_MOVE_ID_READS", visits);
	expect(visits).toBeLessThan(20_000);
	const row = editor.scenes.getActiveScene().tracks.overlay[0].elements;
	expect(row.map((e) => [e.id, e.startTime])).toEqual(
		moves.map((m) => [m.elementId, m.newStartTime]),
	);
});
test("a group drop leaves other rows unchanged, returns the new refs, and Undo restores every clip", () => {
	const { editor, command, before, moves, result } = fixture(100);
	const after = editor.scenes.getActiveScene().tracks;
	expect(after.overlay[1]).toBe(before.overlay[1]);
	expect(after.main.elements.map((e) => e.id)).toEqual(
		before.main.elements.filter((_, i) => i % 2 === 0).map((e) => e.id),
	);
	expect(result?.selection?.selectedElements).toEqual(
		moves.map((m) => ({ trackId: m.targetTrackId, elementId: m.elementId })),
	);
	command.undo();
	expect(editor.scenes.getActiveScene().tracks).toEqual(before);
});
