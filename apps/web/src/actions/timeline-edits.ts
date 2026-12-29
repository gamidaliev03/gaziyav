/**
 * Pure timeline edits behind the hotkeys (tracks in → tracks out). No editor access here,
 * so every rule is unit-tested; `use-editor-actions.ts` commits the result as one command.
 */
import { applyRippleAdjustments, computeRippleAdjustments } from "@/ripple";
import { clampAnimationsToDuration, splitAnimationsAtTime } from "@/animation";
import {
	getChannelsFromData,
	isCompositeChannelData,
	isLeafChannelData,
} from "@/animation/channel-data";
import { buildEffectParamPath, parseEffectParamPath, parseGraphicParamPath } from "@/animation/param-paths";
import type { AnimationChannel, ChannelData, ElementAnimations } from "@/animation/types";
import { isEffectTarget } from "@/effects/targets";
import type { Effect } from "@/effects/types";
import { generatorSpec } from "@/generators/catalog";
import { CARRIER_DEFINITION, GEN_DEFINITION_PREFIX, GEN_ID_PARAM, GEN_VERSION_PARAM, withCarrierSynced } from "@/generators/document";
import { graphicsRegistry, registerDefaultGraphics } from "@/graphics";
import { COMPOSITION_DEF } from "@/montage/flatten";
import type { ParamValues } from "@/params";
import { getBuiltInElementParams, getElementParams } from "@/params/registry";
import { getSourceSpanAtClipTime, getTimelineDurationForSourceSpan } from "@/retime";
import { AUDIO_FX } from "@/sounds/mix/fx";
import { isRetimableElement } from "@/timeline";
import {
	RETIMABLE_ELEMENT_TYPES,
	type ElementRef,
	type ElementType,
	type RetimeConfig,
	type SceneTracks,
	type TimelineElement,
	type TimelineTrack,
} from "@/timeline/types";
import { generateUUID } from "@/utils/id";
import { type MediaTime, roundMediaTime, ZERO_MEDIA_TIME } from "@/wasm";
import { buildEmptyTrack } from "@/timeline/placement/track-factory";

export function listTracks(tracks: SceneTracks): TimelineTrack[] {
	return [...tracks.overlay, tracks.main, ...tracks.audio];
}

function mapTrackElements<TTrack extends TimelineTrack>({
	track,
	map,
}: {
	track: TTrack;
	map: (elements: TimelineElement[], track: TimelineTrack) => TimelineElement[];
}): TTrack {
	const elements = map(track.elements, track);
	if (elements === track.elements) return track;
	// Elements keep their own type; the track's element union is preserved.
	// eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion
	return { ...track, elements } as TTrack;
}

export function mapSceneElements({
	tracks,
	map,
}: {
	tracks: SceneTracks;
	map: (elements: TimelineElement[], track: TimelineTrack) => TimelineElement[];
}): SceneTracks {
	return {
		overlay: tracks.overlay.map((track) => mapTrackElements({ track, map })),
		main: mapTrackElements({ track: tracks.main, map }),
		audio: tracks.audio.map((track) => mapTrackElements({ track, map })),
	};
}

function refKey({ trackId, elementId }: ElementRef): string {
	return `${trackId}\u0000${elementId}`;
}

/** Closes the gaps an edit left on the edited tracks (the engine's ripple rule). */
export function rippleTracks({
	before,
	after,
}: {
	before: SceneTracks;
	after: SceneTracks;
}): SceneTracks {
	const adjustments = computeRippleAdjustments({
		beforeTracks: before,
		afterTracks: after,
	});
	return applyRippleAdjustments({ tracks: after, adjustments });
}

export function removeElements({
	tracks,
	elements,
}: {
	tracks: SceneTracks;
	elements: ElementRef[];
}): SceneTracks {
	const keys = new Set(elements.map(refKey));
	return mapSceneElements({
		tracks,
		map: (list, track) => {
			const kept = list.filter(
				(element) => !keys.has(refKey({ trackId: track.id, elementId: element.id })),
			);
			return kept.length === list.length ? list : kept;
		},
	});
}

/** ⇧⌫: delete and pull later clips on the same track left to close the gap. */
export function rippleDeleteElements({
	tracks,
	elements,
}: {
	tracks: SceneTracks;
	elements: ElementRef[];
}): SceneTracks {
	return rippleTracks({
		before: tracks,
		after: removeElements({ tracks, elements }),
	});
}

/** Sorted unique cut points: 0, every clip start and end. */
export function getEditPoints(tracks: SceneTracks): number[] {
	const points = new Set<number>([0]);
	for (const track of listTracks(tracks)) {
		for (const element of track.elements) {
			points.add(element.startTime);
			points.add(element.startTime + element.duration);
		}
	}
	return [...points].sort((a, b) => a - b);
}

/** ↑ / ↓: the nearest edit point strictly before / after `time`. */
export function findAdjacentEditPoint({
	tracks,
	time,
	direction,
}: {
	tracks: SceneTracks;
	time: number;
	direction: "previous" | "next";
}): number | null {
	const points = getEditPoints(tracks);
	if (direction === "next") {
		return points.find((point) => point > time) ?? null;
	}
	for (let index = points.length - 1; index >= 0; index--) {
		if (points[index] < time) return points[index];
	}
	return null;
}

/** Elements whose span contains `time` (start inclusive, end exclusive). */
export function getElementsUnderPlayhead({
	tracks,
	time,
}: {
	tracks: SceneTracks;
	time: number;
}): ElementRef[] {
	const result: ElementRef[] = [];
	for (const track of listTracks(tracks)) {
		for (const element of track.elements) {
			if (time >= element.startTime && time < element.startTime + element.duration) {
				result.push({ trackId: track.id, elementId: element.id });
			}
		}
	}
	return result;
}

/**
 * , / . (⌥← / ⌥→ in Kadr): move the selected clips by `delta` ticks on their tracks.
 * Clamped at 0; returns null when nothing can move (start of timeline or a clip in the way).
 */
export function nudgeElements({
	tracks,
	elements,
	delta,
}: {
	tracks: SceneTracks;
	elements: ElementRef[];
	delta: number;
}): SceneTracks | null {
	if (elements.length === 0 || delta === 0) return null;
	const keys = new Set(elements.map(refKey));
	let effectiveDelta = delta;
	for (const track of listTracks(tracks)) {
		for (const element of track.elements) {
			if (!keys.has(refKey({ trackId: track.id, elementId: element.id }))) continue;
			if (element.startTime + effectiveDelta < 0) effectiveDelta = -element.startTime;
		}
	}
	if (effectiveDelta === 0) return null;

	let blocked = false;
	const next = mapSceneElements({
		tracks,
		map: (list, track) => {
			const moving = list.filter((element) =>
				keys.has(refKey({ trackId: track.id, elementId: element.id })),
			);
			if (moving.length === 0) return list;
			const staying = list.filter((element) => !moving.includes(element));
			for (const element of moving) {
				const start = element.startTime + effectiveDelta;
				const end = start + element.duration;
				const overlaps = staying.some(
					(other) =>
						start < other.startTime + other.duration && end > other.startTime,
				);
				if (overlaps) blocked = true;
			}
			return list.map((element) =>
				moving.includes(element)
					? { ...element, startTime: (element.startTime + effectiveDelta) as typeof element.startTime }
					: element,
			);
		},
	});
	return blocked ? null : next;
}

// ---------------------------------------------------------------------------------
// Copy / paste attributes (⌥⌘C / ⌥⌘V)

/**
 * Structural identity, nested scene ownership, content, gap/fitting flags, generator identity,
 * and provider/media metadata that must NEVER be transferred by Paste Attributes (EDIT-03).
 */
const PROTECTED_PARAM_KEYS: ReadonlySet<string> = new Set([
	// Content & spoken word bindings
	"content",
	"highlight.index",
	"caption.words",
	"caption.source",
	"design.sub",
	// Composition / nested scene identity & generated history
	"sceneId",
	"compound",
	"versions",
	"version",
	"chat",
	"lastPrompt",
	"underlay",
	"code",
	"jsx",
	// Intentional gap & film-fitting flags
	"gap",
	"gapVersion",
	"fitFilm",
	// Generator document identity
	GEN_ID_PARAM,
	GEN_VERSION_PARAM,
	// Media identity & AI provider metadata
	"id",
	"mediaId",
	"assetId",
	"sourceId",
	"originalId",
	"sourceUrl",
	"url",
	"file",
	"stickerId",
	"definitionId",
	"provider",
	"model",
	"prompt",
	"negativePrompt",
	"seed",
	"jobId",
	"requestId",
	"cost",
	"credits",
]);

function isProtectedParamKey(key: string): boolean {
	if (PROTECTED_PARAM_KEYS.has(key)) return true;
	if (key.startsWith("__") || key.startsWith("provider.") || key.startsWith("meta.")) return true;
	return false;
}

export interface ElementAttributes {
	type: ElementType;
	definitionId?: string;
	isCompound?: boolean;
	params: ParamValues;
	effects?: Effect[];
	animations?: ElementAnimations;
	/** The clip's speed (none = normal); only clips with a picture or sound have one. */
	retime?: RetimeConfig;
	hasRetime?: boolean;
}

/** Clip types with a speed (RETIMABLE_ELEMENT_TYPES): video and audio. */
const hasSpeed = (type: ElementType): boolean => (RETIMABLE_ELEMENT_TYPES as readonly ElementType[]).includes(type);

export function captureAttributes(element: TimelineElement): ElementAttributes {
	const definitionId =
		element.type === "graphic" && typeof element.definitionId === "string"
			? element.definitionId
			: undefined;
	const isCompound =
		element.type === "graphic" && element.params?.compound === true ? true : undefined;
	return {
		type: element.type,
		...(definitionId !== undefined ? { definitionId } : {}),
		...(isCompound !== undefined ? { isCompound } : {}),
		params: { ...element.params },
		effects:
			"effects" in element && element.effects
				? element.effects.map((effect) => ({ ...effect, params: { ...effect.params } }))
				: undefined,
		animations: element.animations ? structuredClone(element.animations) : undefined,
		// only a clip with a picture or sound that plays has a speed (a photo's or a title's «no speed» never resets a video's)
		hasRetime: hasSpeed(element.type),
		retime: "retime" in element && element.retime ? structuredClone(element.retime) : undefined,
	};
}

/** What «Paste Attributes…» can paste, each on its own checkbox. */
export type AttributeGroup = "transform" | "color" | "effects" | "speed" | "sound" | "keyframes" | "style";
export const ATTRIBUTE_GROUPS: ReadonlyArray<{ id: AttributeGroup; label: string; hint: string }> = [
	{ id: "transform", label: "Transform", hint: "Position, scale, rotation, opacity, blend" },
	{ id: "color", label: "Color", hint: "Color corrections and looks" },
	{ id: "effects", label: "Effects", hint: "The other effects of the clip" },
	{ id: "speed", label: "Speed", hint: "Speed and speed ramps" },
	{ id: "sound", label: "Sound", hint: "Volume, mute, fades, ducking" },
	{ id: "keyframes", label: "Keyframes", hint: "The animation of what is pasted" },
	{ id: "style", label: "Style", hint: "Text and caption look: font, stroke, shadow…" },
];
export const ALL_ATTRIBUTE_GROUPS: ReadonlySet<AttributeGroup> = new Set(ATTRIBUTE_GROUPS.map((group) => group.id));

const TRANSFORM_PARAM_KEYS: ReadonlySet<string> = new Set([
	"transform.positionX",
	"transform.positionY",
	"transform.scaleX",
	"transform.scaleY",
	"transform.rotate",
	"opacity",
	"blendMode",
	"crop.x",
	"crop.y",
	"crop.width",
	"crop.height",
]);

const BASE_SOUND_PARAM_KEYS: ReadonlySet<string> = new Set([
	"volume",
	"pan",
	"muted",
	"fadeIn",
	"fadeOut",
	"duckUnderVoice",
	"voiceRole",
]);

const AUDIO_FX_PARAM_KEYS: ReadonlySet<string> = (() => {
	const keys = new Set<string>(["fx.voice.bands"]);
	for (const fx of AUDIO_FX) {
		keys.add(fx.param);
		for (const sub of fx.params) {
			keys.add(`${fx.param}.${sub.key}`);
		}
	}
	return keys;
})();

const VISUAL_MOTION_STYLE_KEYS: ReadonlySet<string> = new Set([
	"anim.in",
	"anim.inDuration",
	"anim.out",
	"anim.outDuration",
	"anim.loop",
	"anim.loopDuration",
]);

const VISUAL_TYPES: ReadonlySet<ElementType> = new Set([
	"video",
	"image",
	"text",
	"sticker",
	"graphic",
]);

function resolveEffectiveGraphicId(
	definitionId: string | undefined,
	params: ParamValues | undefined,
): string | null {
	if (!definitionId || typeof definitionId !== "string") return null;
	if (definitionId.startsWith(GEN_DEFINITION_PREFIX)) {
		const spec = generatorSpec(definitionId.slice(GEN_DEFINITION_PREFIX.length));
		return spec ? `${GEN_DEFINITION_PREFIX}${spec.id}` : definitionId;
	}
	if (definitionId === CARRIER_DEFINITION) {
		const genId = params?.[GEN_ID_PARAM];
		if (typeof genId === "string") {
			const spec = generatorSpec(genId);
			if (spec) return `${GEN_DEFINITION_PREFIX}${spec.id}`;
		}
	}
	return definitionId;
}

/** Builds the explicit set of allowed presentation parameter keys for an element or captured attributes. */
function allowedPresentationKeysFor({
	type,
	definitionId,
	isCompound,
	params,
}: {
	type: ElementType;
	definitionId?: string;
	isCompound?: boolean;
	params?: ParamValues;
}): Set<string> {
	const compound = type === "graphic" && (isCompound === true || params?.compound === true);
	const schemaDefs = compound
		? getElementParams({
				element: { type: "graphic", params: { compound: true } } as unknown as TimelineElement,
			})
		: getBuiltInElementParams({ type });

	const allowed = new Set<string>();
	for (const def of schemaDefs) {
		if (!isProtectedParamKey(def.key)) {
			allowed.add(def.key);
		}
	}

	// Audio FX detail settings apply whenever the element schema supports clip audio ("volume")
	if (allowed.has("volume")) {
		for (const fxKey of AUDIO_FX_PARAM_KEYS) {
			allowed.add(fxKey);
		}
	}

	// Clip In/Out/Loop motion presets apply on visual clip types
	if (VISUAL_TYPES.has(type)) {
		for (const motionKey of VISUAL_MOTION_STYLE_KEYS) {
			allowed.add(motionKey);
		}
	}

	// Graphic definition presentation params (explicitly typed per compatible definition, excluding text content)
	if (type === "graphic") {
		const effectiveId = resolveEffectiveGraphicId(definitionId, params);
		if (effectiveId === COMPOSITION_DEF) {
			allowed.add("alpha");
			if (!compound) {
				allowed.add("style");
			}
		} else if (effectiveId?.startsWith(GEN_DEFINITION_PREFIX)) {
			const spec = generatorSpec(effectiveId.slice(GEN_DEFINITION_PREFIX.length));
			if (spec) {
				for (const param of spec.params) {
					if (param.type !== "text" && !isProtectedParamKey(param.key)) {
						allowed.add(param.key);
					}
				}
			}
		} else if (effectiveId) {
			registerDefaultGraphics();
			if (graphicsRegistry.has(effectiveId)) {
				const def = graphicsRegistry.get(effectiveId);
				for (const param of def.params) {
					if (param.type !== "text" && !isProtectedParamKey(param.key)) {
						allowed.add(param.key);
					}
				}
			}
		}
	}

	return allowed;
}

/**
 * Classifies a schema-validated presentation parameter key into its explicit AttributeGroup,
 * or returns null for protected, structural, content, or unknown keys (EDIT-03).
 */
export function attributeGroupOfParam(key: string): AttributeGroup | null {
	if (isProtectedParamKey(key)) return null;
	if (TRANSFORM_PARAM_KEYS.has(key)) return "transform";
	if (BASE_SOUND_PARAM_KEYS.has(key) || AUDIO_FX_PARAM_KEYS.has(key)) return "sound";
	return "style";
}

function compatibleParamKeysForPair({
	source,
	target,
	include,
}: {
	source: ElementAttributes;
	target: TimelineElement;
	include: ReadonlySet<AttributeGroup>;
}): Set<string> {
	const sourceAllowed = allowedPresentationKeysFor({
		type: source.type,
		definitionId: source.definitionId,
		isCompound: source.isCompound,
		params: source.params,
	});
	const targetAllowed = allowedPresentationKeysFor({
		type: target.type,
		definitionId: target.type === "graphic" ? target.definitionId : undefined,
		isCompound: target.type === "graphic" && target.params?.compound === true,
		params: target.params,
	});

	// Text-shadow ("shadow.offsetX/Y") vs layer-shadow ("shadow.distance/angle") have distinct semantics:
	// do not cross-paste `shadow.enabled`, `shadow.color`, `shadow.blur` between `text` and non-text layers.
	const shadowMismatch = (source.type === "text") !== (target.type === "text");

	// Graphic definition-specific params require matching effective graphic definition IDs.
	const graphicDefMismatch =
		source.type === "graphic" &&
		target.type === "graphic" &&
		resolveEffectiveGraphicId(source.definitionId, source.params) !==
			resolveEffectiveGraphicId(target.definitionId, target.params);

	const sharedBaseGraphicKeys = graphicDefMismatch
		? allowedPresentationKeysFor({ type: "graphic" })
		: null;

	const compatible = new Set<string>();
	for (const key of sourceAllowed) {
		if (!targetAllowed.has(key)) continue;
		if (shadowMismatch && key.startsWith("shadow.")) continue;
		if (sharedBaseGraphicKeys && !sharedBaseGraphicKeys.has(key)) continue;
		const group = attributeGroupOfParam(key);
		if (!group || !include.has(group)) continue;
		compatible.add(key);
	}
	return compatible;
}

export function hasCompatibleAttributes({
	source,
	target,
	include = ALL_ATTRIBUTE_GROUPS,
	isColorEffect = () => false,
}: {
	source: ElementAttributes;
	target: TimelineElement;
	include?: ReadonlySet<AttributeGroup>;
	isColorEffect?: (effect: Effect) => boolean;
}): boolean {
	if (compatibleParamKeysForPair({ source, target, include }).size > 0) {
		return true;
	}
	const pasteColor = include.has("color");
	const pasteOther = include.has("effects");
	if (isEffectTarget(target) && (pasteColor || pasteOther)) {
		const pasted = (effect: Effect) => (isColorEffect(effect) ? pasteColor : pasteOther);
		if (source.effects?.some(pasted) || target.effects?.some(pasted)) {
			return true;
		}
	}
	if (include.has("speed") && source.hasRetime && hasSpeed(target.type)) {
		return true;
	}
	return false;
}



function stripChannelKeyIds(channel: AnimationChannel): Record<string, unknown> {
	const { keys, ...rest } = channel;
	return {
		...rest,
		keys: keys.map(({ id: _id, ...keyRest }) => keyRest),
	};
}

function stripChannelDataKeyIds(data: ChannelData): unknown {
	if (isLeafChannelData(data)) {
		return stripChannelKeyIds(data);
	}
	if (isCompositeChannelData(data)) {
		return Object.entries(data)
			.filter(([, channel]) => channel !== undefined)
			.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
			.map(([componentKey, channel]) => [
				componentKey,
				channel ? stripChannelKeyIds(channel) : undefined,
			]);
	}
	return data;
}

/** Same channels with the same keys (ignoring keyframe IDs and channel order). */
function isSameAnimations(a: ElementAnimations | undefined, b: ElementAnimations | undefined): boolean {
	const channels = (x: ElementAnimations | undefined) =>
		JSON.stringify(
			Object.entries(x ?? {})
				.filter(([, channel]) => channel !== undefined)
				.sort(([p], [q]) => (p < q ? -1 : p > q ? 1 : 0))
				.map(([path, channel]) => [path, channel ? stripChannelDataKeyIds(channel) : undefined]),
		);
	return channels(a) === channels(b);
}

function cloneLeafChannelWithFreshIds({
	channel,
	keyIdMap,
	newKeyframeId,
}: {
	channel: AnimationChannel;
	keyIdMap: Map<string, string>;
	newKeyframeId: () => string;
}): AnimationChannel {
	const cloned = structuredClone(channel);
	const sorted = [...cloned.keys].sort((a, b) => a.time - b.time);
	const deduped: typeof sorted = [];
	for (const key of sorted) {
		let nextId = keyIdMap.get(key.id);
		if (!nextId) {
			nextId = newKeyframeId();
			keyIdMap.set(key.id, nextId);
		}
		const updatedKey = { ...key, id: nextId };
		const prev = deduped[deduped.length - 1];
		if (prev && prev.time === updatedKey.time) {
			deduped[deduped.length - 1] = updatedKey;
		} else {
			deduped.push(updatedKey);
		}
	}
	return {
		...cloned,
		keys: deduped,
	} as AnimationChannel;
}

function cloneChannelDataWithFreshIds({
	data,
	newKeyframeId,
}: {
	data: ChannelData;
	newKeyframeId: () => string;
}): ChannelData {
	const keyIdMap = new Map<string, string>();
	if (isLeafChannelData(data)) {
		return cloneLeafChannelWithFreshIds({ channel: data, keyIdMap, newKeyframeId });
	}
	if (isCompositeChannelData(data)) {
		return Object.fromEntries(
			Object.entries(data).map(([componentKey, channel]) => [
				componentKey,
				channel
					? cloneLeafChannelWithFreshIds({ channel, keyIdMap, newKeyframeId })
					: undefined,
			]),
		);
	}
	return structuredClone(data);
}

/**
 * Bounds a pasted animation channel (scalar, discrete, or composite) to `[0, targetDuration]`
 * preserving in-range local times and sampling boundary values when source keys extend past the
 * destination bounds, then mints fresh unique keyframe IDs (EDIT-08).
 */
function preparePastedChannelData({
	path,
	data,
	targetDuration,
	newKeyframeId,
}: {
	path: string;
	data: ChannelData;
	targetDuration: MediaTime;
	newKeyframeId: () => string;
}): ChannelData | undefined {
	if (targetDuration <= ZERO_MEDIA_TIME) {
		return undefined;
	}

	const channels = getChannelsFromData({ data });
	const hasNegative = channels.some((channel) =>
		channel.keys.some((key) => key.time < ZERO_MEDIA_TIME),
	);
	const hasPastEnd = channels.some((channel) =>
		channel.keys.some((key) => key.time > targetDuration),
	);

	let boundedData: ChannelData | undefined = data;
	if (hasNegative || hasPastEnd) {
		let working: ElementAnimations | undefined = { [path]: structuredClone(data) };
		if (hasNegative) {
			working = splitAnimationsAtTime({
				animations: working,
				splitTime: ZERO_MEDIA_TIME,
				shouldIncludeSplitBoundary: true,
			}).rightAnimations;
		}
		if (working && hasPastEnd) {
			working = clampAnimationsToDuration({
				animations: working,
				duration: targetDuration,
			});
		}
		boundedData = working?.[path];
	}

	if (!boundedData) {
		return undefined;
	}

	return cloneChannelDataWithFreshIds({
		data: boundedData,
		newKeyframeId,
	});
}

/** The clip param an animation path keys ("opacity", "params.size" → "size"). */
function animatedParamKey(path: string): string {
	return parseGraphicParamPath({ propertyPath: path })?.paramKey ?? path;
}

/**
 * The target's animations after a paste. Keyframes are part of the look (Premiere pastes them too): every pasted
 * param takes the source's keys (bounded to `[0, targetDuration]` with fresh independent IDs), or none when the
 * source holds it still (the target's own keys would hide the pasted value). Pasted effects bring their keys
 * under their new ids; the replaced effects' keys go. Animations of anything not pasted stay. Undefined when
 * nothing is animated.
 */
function pasteAnimations({
	source,
	target,
	targetDuration,
	pastedKeys,
	effectIds,
	replacedEffectIds,
	includeKeyframes,
	newKeyframeId,
}: {
	source: ElementAttributes;
	target: TimelineElement;
	targetDuration: MediaTime;
	pastedKeys: ReadonlySet<string>;
	effectIds: ReadonlyMap<string, string>;
	replacedEffectIds: ReadonlySet<string>;
	includeKeyframes: boolean;
	newKeyframeId: () => string;
}): ElementAnimations | undefined {
	const next: ElementAnimations = {};
	for (const [path, channel] of Object.entries(target.animations ?? {})) {
		if (!channel) continue;
		const effect = parseEffectParamPath({ propertyPath: path });
		if (effect && replacedEffectIds.has(effect.effectId)) continue;
		if (!effect && includeKeyframes && pastedKeys.has(animatedParamKey(path))) continue;
		next[path] = channel;
	}
	for (const [path, channel] of Object.entries(includeKeyframes ? source.animations ?? {} : {})) {
		if (!channel) continue;
		const effect = parseEffectParamPath({ propertyPath: path });
		if (!effect) {
			if (pastedKeys.has(animatedParamKey(path))) {
				const prepared = preparePastedChannelData({
					path,
					data: channel,
					targetDuration,
					newKeyframeId,
				});
				if (prepared) next[path] = prepared;
			}
			continue;
		}
		const effectId = effectIds.get(effect.effectId);
		if (effectId) {
			const remappedPath = buildEffectParamPath({ effectId, paramKey: effect.paramKey });
			const prepared = preparePastedChannelData({
				path: remappedPath,
				data: channel,
				targetDuration,
				newKeyframeId,
			});
			if (prepared) next[remappedPath] = prepared;
		}
	}
	return Object.keys(next).length > 0 ? next : undefined;
}

function resolveEffectiveTargetDuration({
	target,
	patch,
}: {
	target: TimelineElement;
	patch: Partial<TimelineElement>;
}): MediaTime {
	if (!("retime" in patch) || !isRetimableElement(target)) {
		return target.duration;
	}
	const nextRetime = patch.retime as RetimeConfig | undefined;
	const sourceDuration =
		typeof target.sourceDuration === "number"
			? target.sourceDuration
			: target.trimStart +
				getSourceSpanAtClipTime({
					clipTime: target.duration,
					retime: target.retime,
					duration: target.duration,
				}) +
				target.trimEnd;
	const visibleSourceSpan = Math.max(0, sourceDuration - target.trimStart - target.trimEnd);
	return roundMediaTime({
		time: getTimelineDurationForSourceSpan({
			sourceSpan: visibleSourceSpan,
			retime: nextRetime,
		}),
	});
}

/**
 * Patch that gives `target` the look of `source`: every param both clips have
 * (except content) with its keyframes, plus the effect stack for clips and adjustment layers. Null when nothing applies.
 */
export function buildAttributesPatch({
	source,
	target,
	newId = generateUUID,
	newKeyframeId = generateUUID,
	include = ALL_ATTRIBUTE_GROUPS,
	isColorEffect = () => false,
}: {
	source: ElementAttributes;
	target: TimelineElement;
	newId?: () => string;
	newKeyframeId?: () => string;
	/** The checked groups of «Paste Attributes…» (all by default). */
	include?: ReadonlySet<AttributeGroup>;
	/** Color effects (corrections, looks) go with «Color», the rest with «Effects» (the app passes the registry's category). */
	isColorEffect?: (effect: Effect) => boolean;
}): Partial<TimelineElement> | null {
	const compatibleKeys = compatibleParamKeysForPair({ source, target, include });
	const params: ParamValues = {};
	const pastedKeys = new Set<string>();
	let changed = false;
	for (const [key, value] of Object.entries(source.params)) {
		if (!compatibleKeys.has(key)) continue;
		pastedKeys.add(key);
		if (target.params[key] === value) continue;
		params[key] = value;
		changed = true;
	}
	const patch: Partial<TimelineElement> = {};
	if (changed) {
		const merged = { ...target.params, ...params };
		patch.params =
			target.type === "graphic" && target.definitionId === CARRIER_DEFINITION
				? withCarrierSynced(merged)
				: merged;
	}
	const effectIds = new Map<string, string>();
	const replacedEffectIds = new Set<string>();
	const pasteColor = include.has("color");
	const pasteOther = include.has("effects");
	if (source.effects && isEffectTarget(target) && (pasteColor || pasteOther)) {
		// Each pasted effect gets its own id so the clips stay independent. A group left unchecked keeps the
		// target's own effects of that kind.
		const pasted = (effect: Effect) => (isColorEffect(effect) ? pasteColor : pasteOther);
		const kept = (target.effects ?? []).filter((effect) => {
			if (!pasted(effect)) return true;
			replacedEffectIds.add(effect.id);
			return false;
		});
		const incoming = source.effects.filter(pasted).map((effect) => {
			const id = newId();
			effectIds.set(effect.id, id);
			return { ...effect, id, params: { ...effect.params } };
		});
		if (replacedEffectIds.size > 0 || incoming.length > 0) {
			Object.assign(patch, { effects: [...kept, ...incoming] });
			changed = true;
		}
	}
	if (include.has("speed") && source.hasRetime && hasSpeed(target.type)) {
		const current = "retime" in target ? target.retime : undefined;
		if (JSON.stringify(current ?? null) !== JSON.stringify(source.retime ?? null)) {
			Object.assign(patch, { retime: source.retime ? structuredClone(source.retime) : undefined });
			changed = true;
		}
	}
	const includeKeyframes = include.has("keyframes");
	if (includeKeyframes || replacedEffectIds.size > 0) {
		const targetDuration = resolveEffectiveTargetDuration({ target, patch });
		const animations = pasteAnimations({
			source,
			target,
			targetDuration,
			pastedKeys,
			effectIds,
			replacedEffectIds,
			includeKeyframes,
			newKeyframeId,
		});
		if (!isSameAnimations(animations, target.animations)) {
			patch.animations = animations;
			changed = true;
		}
	}
	return changed ? patch : null;
}

/**
 * ⌥-drag: the dragged clips stay where they were and copies land at the drop point (`moved` is the scene after a plain
 * move: the dragged clips at the drop point, new tracks included). A copy that would overlap a clip on its track —
 * its own original after a short drag — makes room instead of turning the copy into a move: on the magnetic track
 * the copies go in at the next cut and push the rest right (titles after the cut follow, as with the magnet's other
 * edits); on any other track they go to a new track beside it.
 */
export function placeDragCopies({
	before,
	moved,
	moves,
	newId,
	magnetTrackId,
	copyElement = (element, id) => ({ ...element, id }),
}: {
	before: SceneTracks;
	moved: SceneTracks;
	moves: ReadonlyArray<{ elementId: string; sourceTrackId: string; targetTrackId: string }>;
	newId: () => string;
	/** The main track while the magnet is on, else null. */
	magnetTrackId: string | null;
	/** Makes the copy (the editor gives it fresh keyframe ids too). */
	copyElement?: (element: TimelineElement, id: string) => TimelineElement;
}): { tracks: SceneTracks; copies: ElementRef[] } {
	const copyIds = new Map(moves.map((move) => [move.elementId, newId()]));
	const originalsByTrack = new Map<string, TimelineElement[]>();
	for (const move of moves) {
		const original = listTracks(before)
			.find((track) => track.id === move.sourceTrackId)
			?.elements.find((element) => element.id === move.elementId);
		if (!original) continue;
		const list = originalsByTrack.get(move.sourceTrackId) ?? [];
		list.push(original);
		originalsByTrack.set(move.sourceTrackId, list);
	}

	const byStart = (a: TimelineElement, b: TimelineElement) => a.startTime - b.startTime;
	const overlaps = (a: TimelineElement, b: TimelineElement) =>
		a.startTime < b.startTime + b.duration && a.startTime + a.duration > b.startTime;

	const copiesByTrack = new Map<string, TimelineElement[]>();
	const baseByTrack = new Map<string, TimelineElement[]>();
	for (const track of listTracks(moved)) {
		const copies: TimelineElement[] = [];
		const rest: TimelineElement[] = [];
		for (const element of track.elements) {
			const copyId = copyIds.get(element.id);
			if (copyId) {
				let copy = copyElement(element, copyId);
				// The pasted/duplicated caption and detached sound must belong to their new
				// source clip, never to the original. A standalone companion keeps its source.
				if (copy.type === "audio" && copy.sourceType === "upload" && copy.detachedFrom) {
					const owner = copyIds.get(copy.detachedFrom);
					if (owner) copy = { ...copy, detachedFrom: owner };
				} else if (copy.type === "text" && typeof copy.params?.["caption.source"] === "string") {
					const owner = copyIds.get(copy.params["caption.source"]);
					if (owner) copy = { ...copy, params: { ...copy.params, "caption.source": owner } };
				}
				copies.push(copy);
			} else rest.push(element);
		}
		if (copies.length > 0) copiesByTrack.set(track.id, copies);
		baseByTrack.set(track.id, [...rest, ...(originalsByTrack.get(track.id) ?? [])].sort(byStart));
	}

	// Where each track's copies go: the same track, an insert on the magnetic track, or a new track.
	let insert: { cut: number; length: number } | null = null;
	const toNewTrack: string[] = [];
	for (const [trackId, copies] of copiesByTrack) {
		const base = baseByTrack.get(trackId) ?? [];
		if (!copies.some((copy) => base.some((other) => overlaps(copy, other)))) {
			baseByTrack.set(trackId, [...base, ...copies].sort(byStart));
			continue;
		}
		if (trackId === magnetTrackId) {
			const blockStart = Math.min(...copies.map((copy) => copy.startTime));
			const blockEnd = Math.max(...copies.map((copy) => copy.startTime + copy.duration));
			// The next cut at or after the drop point: the end of the clip the copies landed in.
			const landedIn = base.find((other) => other.startTime < blockStart && other.startTime + other.duration > blockStart);
			const cut = landedIn ? landedIn.startTime + landedIn.duration : blockStart;
			const length = blockEnd - blockStart;
			const shift = cut - blockStart;
			baseByTrack.set(
				trackId,
				[
					...base.map((other) => (other.startTime >= cut ? { ...other, startTime: (other.startTime + length) as MediaTime } : other)),
					...copies.map((copy) => ({ ...copy, startTime: (copy.startTime + shift) as MediaTime })),
				].sort(byStart),
			);
			insert = { cut, length };
			continue;
		}
		toNewTrack.push(trackId);
	}

	const withElements = <TTrack extends TimelineTrack>(track: TTrack): TTrack => {
		let elements = baseByTrack.get(track.id) ?? track.elements;
		// Titles after an insert on the magnetic track move with the clips they belong to.
		if (insert && track.type === "text" && track.id !== magnetTrackId) {
			const { cut, length } = insert;
			elements = elements.map((other) => (other.startTime >= cut ? { ...other, startTime: (other.startTime + length) as MediaTime } : other));
		}
		return { ...track, elements } as TTrack;
	};
	let tracks: SceneTracks = {
		overlay: moved.overlay.map(withElements),
		main: withElements(moved.main),
		audio: moved.audio.map(withElements),
	};

	const copies: ElementRef[] = [];
	for (const [trackId, list] of copiesByTrack) {
		if (toNewTrack.includes(trackId)) continue;
		for (const copy of list) copies.push({ trackId, elementId: copy.id });
	}
	for (const trackId of toNewTrack) {
		const source = listTracks(tracks).find((track) => track.id === trackId);
		const list = copiesByTrack.get(trackId) ?? [];
		if (!source) continue;
		const track = { ...buildEmptyTrack({ id: newId(), type: source.type }), elements: [...list].sort(byStart) } as TimelineTrack;
		if (source.type === "audio") {
			const at = tracks.audio.findIndex((candidate) => candidate.id === trackId);
			tracks = { ...tracks, audio: [...tracks.audio.slice(0, at + 1), track as never, ...tracks.audio.slice(at + 1)] };
		} else {
			// Above the track (the main track's copies go to a video track right above it).
			const at = trackId === tracks.main.id ? tracks.overlay.length : tracks.overlay.findIndex((candidate) => candidate.id === trackId);
			tracks = { ...tracks, overlay: [...tracks.overlay.slice(0, at), track as never, ...tracks.overlay.slice(at)] };
		}
		for (const copy of list) copies.push({ trackId: track.id, elementId: copy.id });
	}
	return { tracks, copies };
}
