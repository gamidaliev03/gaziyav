import { useEffect, useReducer, useState } from "react";
import { useEditor } from "@/editor/use-editor";
import { useCommittedRef } from "@/hooks/use-committed-ref";
import { useKeyframeSelection } from "./use-keyframe-selection";
import { registerCanceller } from "@/editor/cancel-interaction";
import {
	KeyframeDragController,
	type KeyframeDragConfig,
	type KeyframeDragState,
} from "@/timeline/controllers/keyframe-drag-controller";
import type { TimelineElement } from "@/timeline";
import type { MediaTime } from "@/wasm";

export type { KeyframeDragState };

export function useKeyframeDrag({
	zoomLevel,
	element,
	displayedStartTime,
	active = true,
}: {
	zoomLevel: number;
	element: TimelineElement;
	displayedStartTime: MediaTime;
	/** False while the clip shows no keyframes (not selected, not expanded): no selection subscription. */
	active?: boolean;
}) {
	const editor = useEditor();
	const {
		selectedKeyframes,
		isKeyframeSelected,
		setKeyframeSelection,
		toggleKeyframeSelection,
		selectKeyframeRange,
	} = useKeyframeSelection({ active });

	const config: KeyframeDragConfig = {
		context: {
			getSnapshot: () => ({
				projectId: editor.project.getActiveOrNull()?.metadata.id ?? null,
				sessionRevision: editor.project.getSessionRevision(),
				sceneId: editor.scenes.getActiveSceneOrNull()?.id ?? null,
			}),
			subscribe: (listener) => {
				const project = editor.project.subscribe(listener);
				const scenes = editor.scenes.subscribe(listener);
				return () => { project(); scenes(); };
			},
		},
		zoomLevel,
		element,
		displayedStartTime,
		getFps: () => editor.project.getActive()?.settings.fps ?? null,
		selectedKeyframes,
		isKeyframeSelected,
		setKeyframeSelection,
		toggleKeyframeSelection,
		selectKeyframeRange,
		executeCommand: (command) => editor.command.execute({ command }),
		seek: ({ time }) => editor.playback.seek({ time }),
		getTotalDuration: () => editor.timeline.getTotalDuration(),
	};
	const configRef = useCommittedRef(config);
	const [controller] = useState(
		() => new KeyframeDragController({ configRef }),
	);

	const [, rerender] = useReducer((n: number) => n + 1, 0);
	useEffect(() => controller.subscribe(rerender), [controller]);

	useEffect(() => {
		if (!controller.isActive) return;
		return registerCanceller({ fn: () => controller.cancel() });
	}, [controller.isActive, controller]);

	useEffect(() => () => controller.destroy(), [controller]);

	return {
		keyframeDragState: controller.keyframeDragState,
		handleKeyframeMouseDown: controller.onKeyframeMouseDown,
		handleKeyframeClick: controller.onKeyframeClick,
		getVisualOffsetPx: controller.getVisualOffsetPx,
	};
}
