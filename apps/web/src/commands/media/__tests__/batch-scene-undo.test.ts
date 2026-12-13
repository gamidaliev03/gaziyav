import { afterEach, expect, mock, spyOn, test } from "bun:test";
import { BatchCommand } from "@/commands/batch-command";
import { AddMediaAssetCommand, flushPendingMediaWrites } from "@/commands/media/add-media-asset";
import { UpdateProjectSettingsCommand } from "@/commands/project/update-project-settings";
import { InsertElementCommand } from "@/commands/timeline/element/insert-element";
import { TracksSnapshotCommand } from "@/commands/timeline/tracks-snapshot";
import { EditorCore } from "@/core";
import { addEpisode, episodeScope } from "@/episode/edit";
import { planEpisode } from "@/episode/plan";
import { episodeScore } from "@/episode/score";
import { takeFor } from "@/episode/speech";
import type { TProject } from "@/project/types";
import { storageService } from "@/services/storage/service";
import { buildElementFromMedia } from "@/timeline/element-utils";
import { buildDefaultScene } from "@/timeline/scenes";
import { mediaTime, TICKS_PER_SECOND, ZERO_MEDIA_TIME } from "@/wasm";

const projectId = "batch-scene-undo";
const name = "camera.png";
const portrait = { width: 1080, height: 1920 };

function picture(mediaId: string) {
	const clip = buildElementFromMedia({
		mediaType: "image", mediaId, name,
		duration: mediaTime({ ticks: 5 * TICKS_PER_SECOND }), startTime: ZERO_MEDIA_TIME,
	});
	if (clip.type !== "image") throw new Error("Expected an image");
	return clip;
}

function setup() {
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const main = buildDefaultScene({ name: "Main", isMain: true });
	const other = buildDefaultScene({ name: "Other", isMain: false });
	other.nested = true;
	other.inMedia = true;
	const project: TProject = {
		metadata: { id: projectId, name: "Test", duration: ZERO_MEDIA_TIME, createdAt: new Date(0), updatedAt: new Date(0) },
		scenes: [main], currentSceneId: main.id, version: 1,
		settings: {
			fps: { numerator: 30, denominator: 1 },
			canvasSize: { width: 1920, height: 1080 },
			background: { type: "color", color: "#000000" },
		},
	};
	editor.project.setActiveProject({ project });
	editor.scenes.setScenes({ scenes: [main], activeSceneId: main.id });
	const keep = { id: "keep", type: "image" as const, name, file: new File(["original"], name) };
	editor.media.setAssets({ assets: [keep] });
	other.tracks.main.elements.push({ ...picture(keep.id), id: "untouched" });
	const otherTracks = structuredClone(other.tracks);
	const disk = new Map([[keep.id, keep.file]]);
	const writes = Promise.withResolvers<void>();
	resumeWrites = writes.resolve;
	spyOn(storageService, "saveMediaAsset").mockImplementation(async ({ mediaAsset }) => {
		await writes.promise;
		disk.set(mediaAsset.id, mediaAsset.file);
		return { inPlace: false };
	});
	spyOn(storageService, "deleteMediaAsset").mockImplementation(async ({ id }) => { disk.delete(id); });
	// Register the second scene without putting a create-scene step above the edit.
	const attachOther = () => editor.scenes.setScenes({ scenes: [...editor.scenes.getScenes(), other], activeSceneId: main.id });
	const switchAway = () => editor.scenes.switchToScene({ sceneId: other.id });
	const checkOther = () => {
		expect(editor.scenes.getScenes().find(scene => scene.id === other.id)?.tracks).toEqual(otherTracks);
		expect(editor.project.getActive().scenes.find(scene => scene.id === other.id)?.tracks).toEqual(otherTracks);
		expect(editor.media.getAssets()[0]).toBe(keep);
		expect(disk.get(keep.id)).toBe(keep.file);
	};
	const add = (content: string) => new AddMediaAssetCommand({
		projectId, sceneId: main.id,
		asset: { type: "image", name, file: new File([content], name), ...portrait },
	});
	return { editor, main, other, project, disk, attachOther, switchAway, checkOther, add, resume: writes.resolve };
}

let resumeWrites: (() => void) | undefined;
afterEach(async () => {
	resumeWrites?.();
	resumeWrites = undefined;
	await flushPendingMediaWrites(projectId);
	mock.restore();
	EditorCore.reset();
});

async function checkHistory({ editor, main, project, disk, switchAway, checkOther, resume }: ReturnType<typeof setup>) {
	const after = structuredClone(editor.scenes.getActiveScene().tracks);
	const ids = editor.media.getAssets().map(asset => asset.id);
	expect(editor.command.depth()).toBe(1);
	expect(editor.project.getActive().settings.canvasSize).toEqual(portrait);

	await switchAway();
	editor.command.undo();
	expect(editor.scenes.getActiveScene().id).toBe(main.id);
	expect(editor.scenes.getActiveScene().tracks).toEqual(main.tracks);
	expect(editor.project.getActive().settings).toEqual(project.settings);
	expect(editor.media.getAssets()).toHaveLength(1);
	expect(editor.command.canUndo()).toBe(false);
	checkOther();

	// The first saves are still pending when the user redoes the edit.
	await switchAway();
	editor.command.redo();
	expect([...disk.keys()]).toEqual(["keep"]);
	resume();
	await flushPendingMediaWrites(projectId);
	expect(editor.scenes.getActiveScene().id).toBe(main.id);
	expect(editor.scenes.getActiveScene().tracks).toEqual(after);
	expect(editor.media.getAssets().map(asset => asset.id)).toEqual(ids);
	expect([...disk.keys()].sort()).toEqual([...ids].sort());
	checkOther();

	await switchAway();
	editor.command.undo();
	await flushPendingMediaWrites(projectId);
	expect([...disk.keys()]).toEqual(["keep"]);
	checkOther();
}

test("undo two pasted images from another scene with a same-name photo", async () => {
	const state = setup();
	const { editor, add } = state;
	state.attachOther();
	const commands = [add("one"), add("two")].flatMap(command => [
		command, new InsertElementCommand({
			element: picture(command.getAssetId()),
			placement: { mode: "auto", trackType: "video" },
		}),
	]);
	editor.command.execute({ command: new BatchCommand(commands) });
	const { main, overlay } = editor.scenes.getActiveScene().tracks;
	const clips = [main, ...overlay].flatMap(row => row.elements.map(clip =>
		"mediaId" in clip ? clip.mediaId : null,
	));
	const assets = editor.media.getAssets();
	expect(clips.sort()).toEqual(assets.slice(1).map(asset => asset.id).sort());
	expect(await Promise.all(assets.map(asset => asset.file.text()))).toEqual(["original", "one", "two"]);
	await checkHistory(state);
});

test("undo a new episode from another scene, including its voices and score", async () => {
	const state = setup();
	const { editor } = state;
	const film = planEpisode("Табуретки, 9:16, 7 секунд", true);
	// Use a short PCM cue for each voice slot. No speech model is needed.
	const wav = new Blob([episodeScore([{ action: "jump", seconds: 0.2 }])]);
	const take = await takeFor(wav, "kid");
	addEpisode(editor, episodeScope(editor), film, true, film.scenes.map(() => take));
	const { overlay, audio } = editor.scenes.getActiveScene().tracks;
	const count = film.scenes.length;
	expect(overlay.map(track => track.elements.length)).toEqual([count, count]);
	expect(audio.map(track => track.elements.length)).toEqual([count, 1]);
	expect(editor.media.getAssets()).toHaveLength(count + 2);
	state.attachOther();
	await checkHistory(state);
});

test("a snapshot targeting a scene left before commit rolls back earlier media additions", async () => {
	const { editor, main, other, disk, attachOther, switchAway, checkOther, add, resume } = setup();
	resume();
	attachOther();
	const assets = [add("one"), add("two")];
	const before = main.tracks;
	const elements = assets.map((asset, index) => ({
		...picture(asset.getAssetId()), id: `clip-${index}`,
		startTime: mediaTime({ ticks: index * 5 * TICKS_PER_SECOND }),
	}));
	const after = { ...before, main: { ...before.main, elements } };
	const command = new BatchCommand([
		new UpdateProjectSettingsCommand({ canvasSize: portrait }, { projectId }),
		...assets,
		new TracksSnapshotCommand({ sceneId: main.id, before, after }),
	]);
	await switchAway();
	const { status } = editor.command.executeWithStatus({ command });
	await flushPendingMediaWrites(projectId);
	expect({
		status,
		history: editor.command.depth(),
		canvas: editor.project.getActive().settings.canvasSize,
		media: editor.media.getAssets().map(asset => asset.id),
		saved: [...disk.keys()],
	}).toEqual({
		status: "rejected", history: 0, canvas: { width: 1920, height: 1080 },
		media: ["keep"], saved: ["keep"],
	});
	expect(editor.scenes.getActiveScene().id).toBe(other.id);
	expect(editor.scenes.getScenes()[0].tracks).toEqual(before);
	checkOther();
});
