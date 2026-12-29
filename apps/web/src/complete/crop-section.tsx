"use client";

// Inspector → the clip's own tab → «Cropping» (WISHES 150, the w150 walk: «no Кадрировать row in the inspector»), as
// Final Cut's Crop and DaVinci's Cropping: how much is cut off each side, in % of the frame — typed, dragged or slid —
// with the crop's ◆ (all four sides keyed together at the playhead, like Position's X and Y), ‹ › to its keys, and
// «Crop…» for the frame with its handles over the picture (timeline/components/crop-dialog.tsx). Every change is one ⌘Z.
import { getKeyframeAtTime } from "@/animation";
import { InspectorGroup, InspectorRow, InspectorSlider, Split } from "@/components/editor/panels/properties/components/inspector-ui";
import { NumberParamField } from "@/components/editor/panels/properties/components/property-param-field";
import { applyParamValues, keyframeState, keyStepper, toggleKeyframes } from "@/components/editor/panels/properties/hooks/apply-params";
import { resetParams } from "@/components/editor/panels/properties/hooks/reset-params";
import { useElementPlayhead } from "@/components/editor/panels/properties/hooks/use-element-playhead";
import { registerInspectorSection } from "@/components/editor/panels/properties/slots";
import { Button } from "@/components/ui/button";
import { useEditor } from "@/editor/use-editor";
import type { NumberParamDefinition } from "@/params";
import { type ElementParamDefinition, getElementParam } from "@/params/registry";
import { useCropDialog } from "@/timeline/components/crop-dialog";
import { CROP_PARAM_KEYS } from "@/timeline/crop";
import type { TimelineElement } from "@/timeline/types";
import { CROP_CHANNELS, cropAtTime } from "./crop-params";

type Side = "left" | "right" | "top" | "bottom";
const SIDES: Array<{ side: Side; label: string }> = [
	{ side: "left", label: "Left side" },
	{ side: "right", label: "Right side" },
	{ side: "top", label: "Top side" },
	{ side: "bottom", label: "Bottom side" },
];
/** What is left of the frame at least (normalizeCrop's 2 %). */
const MIN_KEPT = 0.02;
const PERCENT: NumberParamDefinition = { key: "crop.side", label: "Crop", type: "number", default: 0, min: 0, max: 98, step: 0.1, displayMultiplier: 1 };

function CropSection({ element, trackId }: { element: TimelineElement; trackId: string }) {
	const editor = useEditor();
	const { localTime, isPlayheadWithinElementRange } = useElementPlayhead({
		startTime: element.startTime,
		duration: element.duration,
		animated: CROP_CHANNELS.some((key) => !!element.animations?.[key]),
	});
	const params = CROP_CHANNELS.map((key) => getElementParam({ element, key })).filter((p): p is ElementParamDefinition => !!p);
	if (params.length !== 4) return null;
	const crop = cropAtTime({ params: "params" in element ? element.params : undefined, animations: element.animations, localTime }) ?? { x: 0, y: 0, width: 1, height: 1 };
	const sides: Record<Side, number> = {
		left: crop.x,
		right: Math.max(0, 1 - crop.x - crop.width),
		top: crop.y,
		bottom: Math.max(0, 1 - crop.y - crop.height),
	};
	const values = (next: Record<Side, number>): Record<string, number> => ({
		[CROP_PARAM_KEYS.x]: next.left,
		[CROP_PARAM_KEYS.y]: next.top,
		[CROP_PARAM_KEYS.width]: Math.max(MIN_KEPT, 1 - next.left - next.right),
		[CROP_PARAM_KEYS.height]: Math.max(MIN_KEPT, 1 - next.top - next.bottom),
	});
	const write = (side: Side, percent: number, commit = false) => {
		const next = { ...sides };
		// a side never passes the opposite one: 2 % of the frame stays
		const opposite = side === "left" ? sides.right : side === "right" ? sides.left : side === "top" ? sides.bottom : sides.top;
		next[side] = Math.min(Math.max(0, percent / 100), 1 - MIN_KEPT - opposite);
		const v = values(next);
		applyParamValues({
			editor,
			element,
			trackId,
			entries: params.map((param) => ({ param, value: v[param.key] })),
			localTime,
			isPlayheadWithinElementRange,
			commit,
		});
	};
	const commit = () => editor.timeline.commitPreview();
	// Cancelling a numeric handle must not write the rounded displayed side back into all four crop channels.
	const cancel = () => editor.timeline.discardPreview();
	const now = values(sides);
	const paths = params.map((p) => p.key);
	const state = keyframeState({ element, paths, localTime, isPlayheadWithinElementRange });
	const keyframe = {
		...state,
		...keyStepper({ editor, element, paths, localTime }),
		isDisabled: !isPlayheadWithinElementRange,
		keys: isPlayheadWithinElementRange
			? paths.flatMap((path) => {
					const key = getKeyframeAtTime({ animations: element.animations, propertyPath: path, time: localTime });
					return key ? [{ trackId, elementId: element.id, propertyPath: path, keyframeId: key.id }] : [];
				})
			: undefined,
		onToggle: () => toggleKeyframes({ editor, element, trackId, localTime, channels: paths.map((path) => ({ path, value: now[path] })) }),
		// ↺ of the keyed crop: its keys go and the whole frame comes back (one ⌘Z)
		onReset: () => resetParams({ editor, trackId, element, entries: params.map((param) => ({ param, value: param.default as number })) }),
	};
	return (
		<InspectorGroup id="crop@basic" title="Cropping">
			{SIDES.map(({ side, label }) => {
				const percent = Math.round(sides[side] * 1000) / 10;
				return (
					<InspectorRow
						key={side}
						rowId={`crop.${side}`}
						label={label}
						isDefault={sides[side] < 1e-4}
						onReset={() => write(side, 0, true)}
						keyframe={keyframe}
					>
						<Split slider>
							<InspectorSlider label={label} min={0} max={98} step={0.1} value={percent} resetValue={0} onChange={(p) => write(side, p)} onCommit={commit} onCancel={cancel} cancelOnReturnToStart />
							<NumberParamField param={{ ...PERCENT, label }} value={percent} unit="%" onPreview={(p) => write(side, p)} onCommit={commit} onScrubCancel={cancel} />
						</Split>
					</InspectorRow>
				);
			})}
			<InspectorRow rowId="crop.frame" label="Crop window" inline>
				<Button size="sm" variant="secondary" className="h-7" data-crop-open="" onClick={() => useCropDialog.getState().open({ trackId, elementId: element.id })}>
					Crop…
				</Button>
			</InspectorRow>
		</InspectorGroup>
	);
}

registerInspectorSection({
	id: "crop@basic",
	tab: "basic",
	title: "Cropping",
	order: 220,
	bare: true,
	defaultOpen: false,
	appliesTo: (element) => element.type === "video" || element.type === "image",
	render: ({ element, trackId }) => <CropSection element={element} trackId={trackId} />,
});
