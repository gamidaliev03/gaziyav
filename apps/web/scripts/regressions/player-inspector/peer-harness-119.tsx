// Independent reviewer extension: keep the real PropertiesPanel/layout, then add
// other element kinds and the production global action handlers.
import "./harness";
import React, { useEffect } from "react";
import { createRoot } from "react-dom/client";
import { EditorCore } from "@/core";
import { useEditorActions } from "@/actions/use-editor-actions";
import {
	buildElementFromMedia,
	buildEffectElement,
	buildTextElement,
} from "@/timeline/element-utils";
import { revealInspectorSection } from "@/components/editor/panels/properties/reveal";
import { mediaTime, TICKS_PER_SECOND } from "@/wasm";
import type { ElementRef } from "@/timeline/types";

const editor = EditorCore.getInstance();
const sec = (seconds: number) =>
	mediaTime({ ticks: Math.round(seconds * TICKS_PER_SECOND) });
const tracks = () => {
	const t = editor.scenes.getActiveScene().tracks;
	return [...t.overlay, t.main, ...t.audio];
};
const refs: Record<string, ElementRef> = {
	video: {
		trackId: editor.scenes.getActiveScene().tracks.main.id,
		elementId: editor.scenes.getActiveScene().tracks.main.elements[0].id,
	},
};
editor.media.setAssets({
	assets: [
		...editor.media.getAssets(),
		{
			id: "peer-image-119",
			name: "Peer photograph / Проверка фотографии",
			type: "image",
			file: new File([], "peer-image.png", { type: "image/png" }),
			url: "",
			width: 1920,
			height: 1080,
		},
	],
});
editor.timeline.insertElement({
	element: buildElementFromMedia({
		mediaId: "peer-image-119",
		mediaType: "image",
		name: "peer-image",
		startTime: sec(12),
		duration: sec(12),
	}),
	placement: { mode: "explicit", trackId: refs.video.trackId },
});
editor.timeline.insertElement({
	element: buildTextElement({
		raw: { name: "peer-text", duration: sec(12) },
		startTime: sec(0),
	}),
	placement: { mode: "auto" },
});
editor.timeline.insertElement({
	element: {
		...buildEffectElement({
			effectType: "studio.color",
			startTime: sec(0),
			duration: sec(12),
		}),
		name: "peer-adjustment",
	},
	placement: { mode: "auto" },
});
for (const track of tracks())
	for (const element of track.elements)
		for (const kind of ["image", "text", "adjustment"])
			if (element.name === `peer-${kind}`)
				refs[kind] = { trackId: track.id, elementId: element.id };
if (Object.keys(refs).length !== 4)
	throw new Error("The independent fixture needs four real element kinds");
editor.selection.setSelectedElements({ elements: [refs.video] });
editor.command.clear();
editor.save.stop();

const snapshot = () => ({
	tracks: tracks(),
	history: {
		depth: editor.command.depth(),
		canUndo: editor.command.canUndo(),
		canRedo: editor.command.canRedo(),
	},
	currentTime: editor.playback.getCurrentTime(),
	canvas: editor.project.getActive().settings.canvasSize,
});
(window as any).__INSPECTOR_PEER__ = {
	refs,
	select: (kind: string) =>
		editor.selection.setSelectedElements({ elements: [refs[kind]] }),
	reveal: (sectionId: string, kind: string) =>
		revealInspectorSection(sectionId, refs[kind]),
	snapshot,
	seek: (seconds: number) => editor.playback.seek({ time: sec(seconds) }),
	editOpacity: () => {
		const ref = refs.video;
		const [{ element }] = editor.timeline.getElementsWithTracks({
			elements: [ref],
		});
		editor.timeline.updateElements({
			updates: [
				{
					...ref,
					patch: { params: { ...element.params, opacity: 0.73 } },
				},
			],
		});
	},
};
function ProductionActions() {
	useEditorActions();
	useEffect(() => {
		(window as any).__INSPECTOR_PEER__.actionsReady = true;
	}, []);
	return (
		<button
			type="button"
			data-peer-outside=""
			className="fixed right-3 bottom-3 rounded border bg-background px-2 py-1 text-xs"
		>
			Peer shortcut control
		</button>
	);
}
const actionsRoot = document.createElement("div");
document.body.append(actionsRoot);
createRoot(actionsRoot).render(<ProductionActions />);
