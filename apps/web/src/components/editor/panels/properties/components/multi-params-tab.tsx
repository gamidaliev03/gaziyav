"use client";

import { useMemo } from "react";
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

type Item = { trackId: string; element: TimelineElement };
type NumberParam = ElementParamDefinition & NumberParamDefinition;

// Registry arrays are shared between all elements of the same kind. Do
// the key search once per schema, even for a long selection of captions.
const fields = new WeakMap<readonly ElementParamDefinition[], ReadonlyMap<string, ElementParamDefinition>>();
function fieldsOf(element: TimelineElement) {
	const schema = getElementParams({ element });
	let cached = fields.get(schema);
	if (!cached) {
		const byKey = new Map<string, ElementParamDefinition>();
		for (const field of schema) if (!byKey.has(field.key)) byKey.set(field.key, field);
		cached = byKey;
		fields.set(schema, cached);
	}
	return cached;
}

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
	const animatedKeys = useMemo(() => {
		const keys = new Set<string>();
		for (const { element } of items) {
			for (const propertyPath of Object.keys(element.animations ?? {})) {
				if (!keys.has(propertyPath) && hasKeyframesForPath({ animations: element.animations, propertyPath })) keys.add(propertyPath);
			}
		}
		return keys;
	}, [items]);
	const playheadTime = useEditor((e) => (animatedKeys.size ? e.playback.getCurrentTime() : ZERO_MEDIA_TIME), ["playback"]);
	const playheadOf = (element: TimelineElement) =>
		getElementPlayhead({ playheadTime, startTime: element.startTime, duration: element.duration });
	const schemas = useMemo(() => [...new Set(items.map(({ element }) => fieldsOf(element)))], [items]);
	const common = (key: string): ElementParamDefinition | null =>
		schemas.every((schema) => schema.has(key)) ? schemas[0]?.get(key) ?? null : null;
	/** What the clip shows now: for a keyframed value, its value at the playhead (as for one clip). */
	const valueAt = ({ element, param }: { element: TimelineElement; param: ElementParamDefinition }): ParamValue => {
		const own = fieldsOf(element).get(param.key) ?? param;
		const base = readElementParamValue({ element, param: own }) ?? param.default;
		return resolveAnimationPathValueAtTime({
			animations: element.animations,
			propertyPath: own.key,
			localTime: playheadOf(element).localTime,
			fallbackValue: base,
		});
	};
	const valuesOf = (param: ElementParamDefinition) => items.map(({ element }) => valueAt({ element, param }));
	const isMixed = (values: ParamValue[]) => values.some((v) => v !== values[0]);

	/**
	 * One preview for all clips; `build` gives each clip's new values. A keyframed value gets a key at the
	 * playhead, like the inspector does for one clip: writing its base value changed nothing on screen
	 * while the panel showed the new number.
	 */
	const preview = (build: (element: TimelineElement) => Array<{ key: string; value: ParamValue }>) => {
		const current = editor.timeline.getElementsWithTracks({
			elements: items.map(({ trackId, element }) => ({ trackId, elementId: element.id })),
		});
		editor.timeline.previewElements({
			updates: current.map(({ track, element }) => {
				const params = fieldsOf(element);
				const entries = build(element).flatMap(({ key, value }) => {
					const param = params.get(key);
					return param ? [{ param, value }] : [];
				});
				const { localTime, isPlayheadWithinElementRange } = playheadOf(element);
				return {
					trackId: track.id,
					elementId: element.id,
					updates: buildParamUpdates({ element, entries, localTime, isPlayheadWithinElementRange }),
				};
			}),
		});
	};
	const commit = () => editor.timeline.commitPreview();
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
				resetClearsKeys={animatedKeys.has(key)}
				onPreview={(value) => setAll(key, value)}
				onCommit={commit}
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
	const setScale = (percent: number) =>
		preview((element) => {
			const sx = scaleX ? Number(valueAt({ element, param: scaleX })) : 1;
			const sy = scaleY ? Number(valueAt({ element, param: scaleY })) : 1;
			const magnitude = Math.max(MIN_TRANSFORM_SCALE, percent / 100);
			const ratio = Math.abs(sx) > 0 ? Math.abs(sy) / Math.abs(sx) : 1;
			return [
				{ key: "transform.scaleX", value: Math.sign(sx || 1) * magnitude },
				{ key: "transform.scaleY", value: Math.sign(sy || 1) * Math.max(MIN_TRANSFORM_SCALE, magnitude * ratio) },
			];
		});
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
					const own = fieldsOf(element).get(key);
					return own ? [{ param: own, value }] : [];
				}),
		});
	/** Several parameters back to their defaults in one step (the row's ↺), in every chosen clip. */
	const resetKeys = (keys: string[]) =>
		resetOf((element) => {
			const params = fieldsOf(element);
			return keys.flatMap((key) => {
				const own = params.get(key);
				return own ? [{ key, value: own.default }] : [];
			});
		});
	/** One parameter back to its default, in every chosen clip. */
	const reset = (key: string) => resetKeys([key]);
	/** Scale back to its default in every chosen clip (a flip stays a flip), as for one clip. */
	const resetScale = (atPlayhead = false) => {
		if (!scaleX || !scaleY) return;
		const entries = (element: TimelineElement) => {
			const params = fieldsOf(element);
			const ownX = params.get(scaleX.key);
			const ownY = params.get(scaleY.key);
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
							<InspectorRow
								rowId="position"
								label="Position"
								isDefault={xs.every((x) => x === posX.default) && ys.every((y) => y === posY.default)}
								resetClearsKeys={animatedKeys.has(posX.key) || animatedKeys.has(posY.key)}
								onReset={() => resetKeys([posX.key, posY.key])}
							>
								<Split stackWhenNarrow>
									<NumberParamField param={posX} value={xs[0]} mixed={isMixed(xs)} icon="X" onPreview={(v) => setAll(posX.key, v)} onCommit={commit} onReset={() => reset(posX.key)} />
									<NumberParamField param={posY} value={ys[0]} mixed={isMixed(ys)} icon="Y" onPreview={(v) => setAll(posY.key, v)} onCommit={commit} onReset={() => reset(posY.key)} />
								</Split>
							</InspectorRow>
						);
					})()}
					<InspectorRow
						rowId="scale"
						label="Scale"
						isDefault={scaleValues.every((value) => value === scaleX.default * 100)
							&& items.every(({ element }) => Math.abs(Number(readElementParamValue({ element, param: scaleY }) ?? scaleY.default)) === scaleY.default)}
						resetClearsKeys={animatedKeys.has(scaleX.key) || animatedKeys.has(scaleY.key)}
						onReset={() => resetScale()}
						onLabelPointerDown={labelScrub({ editor, value: scaleValues[0] ?? 100, perPixel: 1, onPreview: (v) => setScale(Math.round(v)), onCommit: commit })}
					>
						<Split slider>
							<InspectorSlider label="Scale" min={1} max={400} step={1} value={scaleValues[0] ?? 100} resetValue={100} onChange={setScale} onCommit={commit} onReset={() => resetScale(true)} />
							<NumberParamField
								param={{ ...scaleX, min: MIN_TRANSFORM_SCALE * 100, max: undefined, step: 1, displayMultiplier: 1 }}
								value={scaleValues[0] ?? 100}
								mixed={isMixed(scaleValues)}
								unit="%"
								onPreview={setScale}
								onCommit={commit}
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
