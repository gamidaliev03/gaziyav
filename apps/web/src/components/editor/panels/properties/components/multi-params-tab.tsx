"use client";

import { hasKeyframesForPath, resolveAnimationPathValueAtTime } from "@/animation";
import { MIN_TRANSFORM_SCALE } from "@/animation/transform";
import { useEditor } from "@/editor/use-editor";
import { useT } from "@/i18n";
import type { NumberParamDefinition, ParamValue } from "@/params";
import {
	getElementParams,
	readElementParamValue,
	type ElementParamDefinition,
} from "@/params/registry";
import type { TimelineElement } from "@/timeline";
import { ZERO_MEDIA_TIME } from "@/wasm";
import { buildParamUpdates } from "../hooks/apply-params";
import { resetParamsOfClips } from "../hooks/reset-params";
import { labelScrub } from "../hooks/label-scrub";
import { getElementPlayhead } from "../hooks/use-element-playhead";
import { InspectorGroup, InspectorMore, InspectorRow, InspectorSlider, Split } from "./inspector-ui";
import { NumberParamField, PropertyParamField } from "./property-param-field";
import { applyVisibleRowValues } from "./row-value-menu";

type Item = { trackId: string; element: TimelineElement };
type NumberParam = ElementParamDefinition & NumberParamDefinition;

/** Text style shared by several selected text/caption clips. */
const TEXT_KEYS: Array<{ key: string; label: string }> = [
	{ key: "fontFamily", label: "Font" },
	{ key: "fontSize", label: "Size" },
	{ key: "fontWeight", label: "Weight" },
	{ key: "color", label: "Color" },
	{ key: "textTransform", label: "Case" },
	{ key: "stroke.enabled", label: "Stroke" },
	{ key: "stroke.color", label: "Stroke color" },
	{ key: "stroke.width", label: "Stroke width" },
	{ key: "shadow.enabled", label: "Shadow" },
	{ key: "highlight.mode", label: "Highlight" },
	{ key: "highlight.color", label: "Highlight color" },
];

/**
 * Several clips selected: only what they all have, in the same groups and rows as for one clip.
 * A change goes to every selected clip in one step (one ⌘Z). Values that differ read "Mixed".
 */
export function MultiParamsTab({ items }: { items: Item[] }) {
	const t = useT();
	const editor = useEditor();
	// The playhead matters only for animated clips (their value is the one at the playhead); the others
	// don't re-render the panel on every frame of playback.
	const anyAnimated = items.some(({ element }) => Object.keys(element.animations ?? {}).length > 0);
	const playheadTime = useEditor((e) => (anyAnimated ? e.playback.getCurrentTime() : ZERO_MEDIA_TIME));
	const playheadOf = (element: TimelineElement) =>
		getElementPlayhead({ playheadTime, startTime: element.startTime, duration: element.duration });
	const perElement = items.map(({ element }) => getElementParams({ element }));
	const common = (key: string): ElementParamDefinition | null => {
		const defs = perElement.map((params) => params.find((p) => p.key === key));
		return defs.every(Boolean) ? (defs[0] as ElementParamDefinition) : null;
	};
	/** What the clip shows now: for a keyframed value, its value at the playhead (as for one clip). */
	const valueAt = ({ element, param }: { element: TimelineElement; param: ElementParamDefinition }): ParamValue => {
		const own = getElementParams({ element }).find((p) => p.key === param.key) ?? param;
		const base = readElementParamValue({ element, param: own }) ?? param.default;
		const place = playheadOf(element);
		// Outside this particular clip, a multi-row edit writes its base.
		// Use that value for display, Mixed detection and copying as well.
		return place.isPlayheadWithinElementRange
			? resolveAnimationPathValueAtTime({
				animations: element.animations,
				propertyPath: own.key,
				localTime: place.localTime,
				fallbackValue: base,
			})
			: base;
	};
	const valuesOf = (param: ElementParamDefinition) => items.map(({ element }) => valueAt({ element, param }));
	const isMixed = (values: ParamValue[]) => values.some((v) => v !== values[0]);

	/**
	 * One preview for all clips; `build` gives each clip's new values. A keyframed value gets a key at the
	 * playhead, like the inspector does for one clip: writing its base value changed nothing on screen
	 * while the panel showed the new number.
	 */
	const preview = (build: (element: TimelineElement) => Array<{ key: string; value: ParamValue }>) => {
		editor.timeline.previewElements({
			updates: items.map(({ trackId, element }) => {
				const params = getElementParams({ element });
				const entries = build(element).flatMap(({ key, value }) => {
					const param = params.find((p) => p.key === key);
					return param ? [{ param, value }] : [];
				});
				const { localTime, isPlayheadWithinElementRange } = playheadOf(element);
				return {
					trackId,
					elementId: element.id,
					updates: buildParamUpdates({ element, entries, localTime, isPlayheadWithinElementRange }),
				};
			}),
		});
	};
	const commit = () => editor.timeline.commitPreview();
	const cancel = () => editor.timeline.discardPreview();
	const setAll = (key: string, value: ParamValue) => preview(() => [{ key, value }]);

	const row = (key: string, label?: string, override?: Partial<NumberParamDefinition>, unit?: string) => {
		const param = common(key);
		if (!param) return null;
		const values = valuesOf(param);
		const shown = override ? ({ ...param, ...override } as ElementParamDefinition) : param;
		return (
			<PropertyParamField
				key={key}
				param={shown}
				label={label}
				unit={unit}
				value={values[0]}
				mixed={isMixed(values)}
				mixedHasAnimation={items.some(({ element }) => hasKeyframesForPath({ animations: element.animations, propertyPath: key }))}
				onPreview={(value) => setAll(key, value)}
				// Pasting an already-visible value on an animated source is
				// not a request to insert another key. Use the same skip policy
				// as the row's Apply to selection action.
				onPasteValue={(value) => { applyVisibleRowValues(editor, { [key]: value }, "selected"); }}
				onCommit={commit}
				onScrubCancel={cancel}
				// The row's ↺: the parameter's keys go and its default comes back, in every chosen clip (as for one clip).
				// A text parameter has no reset at all (as for one clip: a typed text is not «a default to go back to»).
				onReset={param.type === "text" ? undefined : () => reset(key)}
			/>
		);
	};

	const posX = common("transform.positionX") as NumberParam | null;
	const posY = common("transform.positionY") as NumberParam | null;
	const scaleX = common("transform.scaleX") as NumberParam | null;
	const scaleY = common("transform.scaleY") as NumberParam | null;
	const allText = items.every(({ element }) => element.type === "text");
	const hasTransform = Boolean(posX && posY && scaleX && scaleY);
	const hasOpacity = Boolean(common("opacity"));
	const hasAudio = Boolean(common("volume"));

	const scaleValues = scaleX ? valuesOf(scaleX).map((v) => Math.abs(Number(v)) * 100) : [];
	const setScale = (percent: number) => {
		// Inspector items contain live preview values. Repeatedly deriving
		// the aspect ratio from those rounded/clamped values distorts it,
		// especially when the drag passes through the 1% minimum. Each
		// selected clip's committed axes at this playhead own the ratio.
		const origins = new Map(editor.timeline.getElementsWithTracks({
			elements: items.map(({ trackId, element }) => ({ trackId, elementId: element.id })),
		}).map(({ element }) => [element.id, element]));
		preview((element) => {
			const origin = origins.get(element.id) ?? element;
			const sx = scaleX ? Number(valueAt({ element: origin, param: scaleX })) : 1;
			const sy = scaleY ? Number(valueAt({ element: origin, param: scaleY })) : 1;
			const magnitude = Math.max(MIN_TRANSFORM_SCALE, percent / 100);
			const ratio = Math.abs(sx) > 0 ? Math.abs(sy) / Math.abs(sx) : 1;
			return [
				{ key: "transform.scaleX", value: Math.sign(sx || 1) * magnitude },
				{ key: "transform.scaleY", value: Math.sign(sy || 1) * Math.max(MIN_TRANSFORM_SCALE, magnitude * ratio) },
			];
		});
	};
	/**
	 * The reset of a row with several clips chosen: the same as for one clip (../hooks/reset-params) — the parameter's
	 * keys go and its default comes back — for every chosen clip in one step (one ⌘Z). Writing the default as a
	 * preview instead left an animated Scale or Rotation with its key: the number showed the default, the picture
	 * kept moving.
	 */
	const resetOf = (entriesFor: (element: TimelineElement) => Array<{ key: string; value: ParamValue }>) =>
		resetParamsOfClips({
			editor,
			clips: items,
			entriesFor: (element) =>
				entriesFor(element).flatMap(({ key, value }) => {
					const own = getElementParams({ element }).find((p) => p.key === key);
					return own ? [{ param: own, value }] : [];
				}),
		});
	/** Several parameters back to their defaults in one step (the row's ↺), in every chosen clip. */
	const resetKeys = (keys: string[]) =>
		resetOf((element) => {
			const params = getElementParams({ element });
			return keys.flatMap((key) => {
				const own = params.find((p) => p.key === key);
				return own ? [{ key, value: own.default }] : [];
			});
		});
	/** One parameter back to its default, in every chosen clip. */
	const reset = (key: string) => resetKeys([key]);
	/** Scale back to its default in every chosen clip (a flip stays a flip), as for one clip. */
	const resetScale = (atPlayhead = false) => {
		if (!scaleX || !scaleY) return;
		const entries = (element: TimelineElement) => {
			const params = getElementParams({ element });
			const ownX = params.find((p) => p.key === scaleX.key);
			const ownY = params.find((p) => p.key === scaleY.key);
			if (!ownX || !ownY) return [];
			const sx = Number(valueAt({ element, param: ownX }));
			const sy = Number(valueAt({ element, param: ownY }));
			return [
				{ key: ownX.key, value: Math.sign(sx || 1) * Number(ownX.default) },
				{ key: ownY.key, value: Math.sign(sy || 1) * Number(ownY.default) },
			];
		};
		if (atPlayhead) {
			preview(entries);
			commit();
		} else resetOf(entries);
	};

	if (!allText && !hasTransform && !hasOpacity && !hasAudio) {
		return (
			<div data-inspector-tab="multi" data-multi-empty="" className="px-4 py-6">
				<div className="border-border/70 bg-muted/25 text-muted-foreground rounded-lg border px-3.5 py-4 text-center text-xs leading-relaxed">
					{t("Selected clips have no common parameters")}
				</div>
			</div>
		);
	}

	return (
		<div data-inspector-tab="multi">
			{allText && (
				<InspectorGroup id="multi.text" title="Text style">
					{TEXT_KEYS.map(({ key, label }) => row(key, label))}
				</InspectorGroup>
			)}
			{hasTransform && posX && posY && scaleX && scaleY && (
				<InspectorGroup id="transform" title="Transform">
					{(() => {
						const xs = valuesOf(posX).map(Number);
						const ys = valuesOf(posY).map(Number);
						return (
							<InspectorRow rowId="position" label="Position" onReset={() => resetKeys([posX.key, posY.key])}>
								<Split stackWhenNarrow>
									<NumberParamField param={posX} value={xs[0]} mixed={isMixed(xs)} icon="X" onPreview={(v) => setAll(posX.key, v)} onCommit={commit} onScrubCancel={cancel} onReset={() => reset(posX.key)} />
									<NumberParamField param={posY} value={ys[0]} mixed={isMixed(ys)} icon="Y" onPreview={(v) => setAll(posY.key, v)} onCommit={commit} onScrubCancel={cancel} onReset={() => reset(posY.key)} />
								</Split>
							</InspectorRow>
						);
					})()}
					<InspectorRow rowId="scale" label="Scale" onReset={() => resetScale()} onLabelPointerDown={labelScrub({ value: scaleValues[0] ?? 100, perPixel: 1, onPreview: (v) => setScale(Math.round(v)), onCommit: commit, onCancel: cancel, cancelOnReturnToStart: !isMixed(scaleValues) })}>
						<Split slider>
							<InspectorSlider label="Scale" min={1} max={400} step={1} value={scaleValues[0] ?? 100} resetValue={100} onChange={setScale} onCommit={commit} onCancel={cancel} cancelOnReturnToStart={!isMixed(scaleValues)} onReset={() => resetScale(true)} />
							<NumberParamField
								param={{ ...scaleX, min: MIN_TRANSFORM_SCALE * 100, max: undefined, step: 1, displayMultiplier: 1 }}
								value={scaleValues[0] ?? 100}
								mixed={isMixed(scaleValues)}
								unit="%"
								onPreview={setScale}
								onCommit={commit}
								onScrubCancel={cancel}
								onReset={() => resetScale()}
							/>
						</Split>
					</InspectorRow>
					{row("transform.rotate", "Rotate", undefined, "°")}
				</InspectorGroup>
			)}
			{hasOpacity && (
				<InspectorGroup id="opacity" title="Opacity">
					{row("opacity", "Opacity", { min: 0, max: 100, step: 1, displayMultiplier: 100 }, "%")}
					<InspectorMore id="opacity.more">{row("blendMode", "Blend mode")}</InspectorMore>
				</InspectorGroup>
			)}
			{hasAudio && (
				<InspectorGroup id="audio.volume" title="Volume">
					{row("volume", "Volume", undefined, "dB")}
					{row("muted", "Mute")}
				</InspectorGroup>
			)}
		</div>
	);
}
