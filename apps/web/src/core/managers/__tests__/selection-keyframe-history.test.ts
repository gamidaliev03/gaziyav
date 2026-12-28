import { expect, test } from "bun:test";
import { EditorCore } from "@/core";
import { buildDefaultScene } from "@/timeline/scenes";
import { buildElementFromMedia } from "@/timeline/element-utils";
import { getKeyframeAtTime } from "@/animation";
import { UpsertKeyframeCommand } from "@/commands/timeline/element/keyframes/upsert-keyframe";
import type { TProject } from "@/project/types";
import { SelectionManager } from "../selection-manager";
import { mediaTimeFromSeconds } from "@/wasm";

test("removing a timeline-selected keyframe using the inspector clears only that key, including on redo", () => {
	EditorCore.reset();
	const editor = EditorCore.getInstance();
	editor.save.stop();
	const scene = buildDefaultScene({ name: "Main", isMain: true });
	const project = {
		metadata:{ id: "keyframe-selection-test", name: "synthetic", createdAt: new Date(0), updatedAt: new Date(0) },
		scenes:[scene], currentSceneId:scene.id,
		settings: { fps: { numerator:30,denominator:1 }, canvasSize:{ width:1920,height:1080 }, background:{ type:"color",color:"#000000" } },
		version:1,
	} as unknown as TProject;
	editor.project.setActiveProject({ project });
	editor.scenes.setScenes({ scenes:[scene], activeSceneId:scene.id });
	try {
		const sec = (seconds: number) => mediaTimeFromSeconds({ seconds });
		const asset = { id:"picture", name:"picture.png", type:"image" as const, file: new File([], "picture.png", {type:"image/png"}) };
		editor.media.setAssets({ assets:[asset] });
		const trackId = scene.tracks.main.id;
		editor.timeline.insertElement({
			element: buildElementFromMedia({ mediaId:asset.id, mediaType:"image", name:asset.name, duration:sec(6), startTime:sec(0) }),
			placement:{mode:"explicit",trackId},
		});
		const clip = () => editor.scenes.getActiveScene().tracks.main.elements[0];
		const elementId = clip().id;
		const propertyPath = "opacity";
		const keys = [1, 3].map((seconds) => {
			editor.command.execute({ command: new UpsertKeyframeCommand({ trackId, elementId, propertyPath, time:sec(seconds), value:.7 }) });
			const key = getKeyframeAtTime({ animations:clip().animations, propertyPath, time:sec(seconds) });
			expect(key).not.toBeNull();
			return { trackId, elementId, propertyPath, keyframeId:key!.id };
		});
		editor.selection.setSelectedElements({ elements:[{trackId,elementId}] });
		editor.selection.setSelectedKeyframes({ keyframes:keys,anchorKeyframe:keys[0] });
		const full = editor.selection.getSnapshot();
		// A valid key must still follow its clip when the clip moves to a different row.
		const checkMove = new SelectionManager(editor);
		checkMove.restoreSnapshot({ snapshot: full });
		const tracks = editor.scenes.getActiveScene().tracks;
		const previousRefs = checkMove.getSelectedKeyframes();
		let notifications = 0;
		checkMove.subscribe(() => notifications++);
		checkMove.keepPresent({ tracks });
		expect(checkMove.getSelectedKeyframes()).toBe(previousRefs);
		expect(notifications).toBe(0);
		checkMove.keepPresent({ tracks: { ...tracks,
			main:{ ...tracks.main,elements:[] },
			overlay:[{...tracks.main,id:"moved-row"},...tracks.overlay],
		} });
		expect(checkMove.getSelectedKeyframes()).toEqual(keys.map(key=>({...key,trackId:"moved-row"})));
		expect(notifications).toBe(1);
		// This is the same public timeline-manager removal the inspector's ◆ toggle uses.
		editor.timeline.removeKeyframes({ keyframes:[keys[0]] });
		const selected = () => editor.selection.getSelectedKeyframes();
		expect(getKeyframeAtTime({ animations:clip().animations, propertyPath, time:sec(1) })).toBeNull();
		expect(selected()).toEqual([keys[1]]);
		expect(editor.selection.getKeyframeSelectionAnchor()).toBeNull();
		expect(editor.selection.getSelectedElements()).toEqual([{trackId,elementId}]);
		editor.command.undo();
		expect(editor.selection.getSnapshot()).toEqual(full);
		expect(getKeyframeAtTime({ animations:clip().animations, propertyPath, time:sec(1) })).not.toBeNull();
		editor.command.redo();
		expect(selected()).toEqual([keys[1]]);
		expect(editor.selection.getKeyframeSelectionAnchor()).toBeNull();
		editor.timeline.removeKeyframes({ keyframes:[keys[1]] });
		expect(selected()).toEqual([]);
		expect(editor.selection.getActiveSelectionKind()).toBe("elements");
		editor.command.undo();
		expect(selected()).toEqual([keys[1]]);
		editor.command.redo();
		expect(selected()).toEqual([]);
		expect(editor.selection.getActiveSelectionKind()).toBe("elements");
	} finally { EditorCore.reset(); }
});
