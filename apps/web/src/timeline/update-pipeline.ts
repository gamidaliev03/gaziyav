import { clampAnimationsToDuration, splitAnimationsAtTime } from "@/animation";
import { getChannelsFromData, isAnimationStorageKey } from "@/animation/channel-data";
import { remapAnimationsForContentChange } from "@/animation/remap-time";
import type { ElementAnimations } from "@/animation/types";
import { remapBeats } from "@/timeline/beats";
import {
	clampRetimeRate,
	getRetimeCurveTable,
	getSourceSpanAtClipTime,
	getTimelineDurationForSourceSpan,
} from "@/retime";
import type { RetimeConfig, SceneTracks, TimelineElement } from "@/timeline";
import { isRetimableElement } from "@/timeline";
import { type MediaTime, TICKS_PER_SECOND, ZERO_MEDIA_TIME, roundMediaTime } from "@/wasm";

type ElementUpdateField = keyof TimelineElement | string;

type StartEntry = { id: string; startTime: MediaTime };
interface MainStartBounds {
	elements: readonly TimelineElement[];
	first: StartEntry | null;
	second: StartEntry | null;
}

/**
 * A group trim previews many elements against a single, committed main row. Only its two earliest distinct
 * IDs matter for the "first clip starts at zero" rule, whatever the row's storage order. Prepare them once
 * for that preview; a later edit/new row cannot accidentally reuse the result.
 */
export function prepareMainStartBounds(elements: readonly TimelineElement[]): MainStartBounds | undefined {
	let first: StartEntry | null = null;
	let second: StartEntry | null = null;
	for (const element of elements) {
		const id = element.id;
		const startTime = element.startTime;
		// Preserve the original scan even for a malformed old project, whose NaN comparisons may depend on order.
		if (!Number.isFinite(startTime)) return undefined;
		if (!first || startTime < first.startTime) {
			if (first && first.id !== id) second = first;
			first = { id, startTime };
		} else if (first.id !== id && (!second || startTime < second.startTime)) {
			second = { id, startTime };
		}
	}
	return { elements, first, second };
}

export interface ElementUpdateContext {
	tracks: SceneTracks;
	trackId: string;
	/** Only group-trim preview supplies this, scoped to its committed row. Commands still perform the ordinary scan. */
	mainStartBounds?: MainStartBounds;
}

interface ElementUpdateRuleResult {
	element: TimelineElement;
	changedFields?: ElementUpdateField[];
}

interface ElementUpdateRuleParams {
	element: TimelineElement;
	originalElement: TimelineElement;
	patch: Partial<TimelineElement>;
	context: ElementUpdateContext;
}

interface ElementUpdateRule {
	triggers: ElementUpdateField[];
	apply: (params: ElementUpdateRuleParams) => ElementUpdateRuleResult;
}

const deriveRules: ElementUpdateRule[] = [
	{
		triggers: ["retime"],
		apply: ({ element, originalElement, patch }) => {
			if (!("retime" in patch) || !isRetimableElement(element)) {
				return { element };
			}

			// Smooth slow motion (src/motion) survives speed edits that don't mention it.
			const keepSmooth =
				patch.retime && !("smooth" in patch.retime) && isRetimableElement(originalElement) && originalElement.retime?.smooth
					? { smooth: true }
					: {};
			const nextRetime = patch.retime
				? {
						...keepSmooth,
						...patch.retime,
						rate: clampRetimeRate({ rate: patch.retime.rate }),
					}
				: undefined;

			// A trim patch that supplies both `retime` (the sliced/extended speed curve) and exact
			// `duration` already resolved them jointly (EDIT-05): honor `patch.duration` instead of
			// re-deriving duration from average speed.
			if ("duration" in patch && patch.duration !== undefined) {
				return {
					element: {
						...element,
						retime: nextRetime,
					},
					changedFields: ["retime"],
				};
			}

			const sourceDuration = getSourceDuration({
				trimStart: originalElement.trimStart,
				trimEnd: originalElement.trimEnd,
				duration: originalElement.duration,
				sourceDuration: isRetimableElement(originalElement)
					? originalElement.sourceDuration
					: undefined,
				retime: isRetimableElement(originalElement)
					? originalElement.retime
					: undefined,
			});
			const visibleSourceSpan = Math.max(
				0,
				sourceDuration - element.trimStart - element.trimEnd,
			);
			const nextDuration = roundMediaTime({
				time: getTimelineDurationForSourceSpan({
					sourceSpan: visibleSourceSpan,
					retime: nextRetime,
				}),
			});

			return {
				element: {
					...element,
					retime: nextRetime,
					duration: nextDuration,
				},
				changedFields: ["retime", "duration"],
			};
		},
	},
];

const enforceRules: ElementUpdateRule[] = [
	{
		// Keys and beat marks stay on their frame of the picture: a left trim moves them, a speed change
		// stretches them (keys9). A patch that sets either explicitly (split, resize) keeps its own values.
		triggers: ["trimStart", "retime"],
		apply: ({ element, originalElement, patch }) => {
			const before = {
				trimStart: originalElement.trimStart,
				retime: isRetimableElement(originalElement) ? originalElement.retime : undefined,
			};
			const after = {
				trimStart: element.trimStart,
				retime: isRetimableElement(element) ? element.retime : undefined,
			};
			const isCurveTrim =
				"duration" in patch &&
				("trimStart" in patch || "trimEnd" in patch) &&
				(getRetimeCurveTable(before.retime) !== null || getRetimeCurveTable(after.retime) !== null);
			if (isCurveTrim) {
				// Speed-ramp trims preserve frame timing across the retained subcurve: a right trim does
				// not shift clip-local times at all; a left trim shifts retained frames by `newDuration - oldDuration`
				// at 1:1 clip time (scale = 1), matching `split-elements.ts` (EDIT-05).
				if (element.trimStart === originalElement.trimStart) {
					return { element };
				}
				const clipTimeShift = element.duration - originalElement.duration;
				const shiftBefore = { trimStart: 0 };
				const shiftAfter = { trimStart: -clipTimeShift };
				return {
					element: {
						...element,
						...("animations" in patch
							? {}
							: {
									animations: remapAnimationsForContentChange({
										animations: element.animations,
										before: shiftBefore,
										after: shiftAfter,
										duration: element.duration,
									}),
								}),
						...("beats" in patch
							? {}
							: {
									beats: remapBeats({
										beats: element.beats,
										before: shiftBefore,
										after: shiftAfter,
										duration: element.duration,
									}),
								}),
					},
				};
			}
			return {
				element: {
					...element,
					...("animations" in patch
						? {}
						: {
								animations: remapAnimationsForContentChange({
									animations: element.animations,
									before,
									after,
									duration: element.duration,
								}),
							}),
					...("beats" in patch
						? {}
						: {
								beats: remapBeats({
									beats: element.beats,
									before,
									after,
									duration: element.duration,
								}),
							}),
				},
			};
		},
	},
	{
		triggers: ["duration", "animations"],
		apply: ({ element }) => ({
			element: {
				...element,
				animations: boundAnimationsToDuration({
					animations: element.animations,
					duration: element.duration,
				}),
			},
		}),
	},
	{
		// A fade never runs past its clip, and in + out fit in it (CapCut): typed 99 s on a 5 s sound it was stored as 10 s
		// and drew a tent-shaped volume line (targeted test 05.11). Also after the clip got shorter.
		triggers: ["params", "duration"],
		apply: ({ element }) => {
			const params = element.params as Record<string, unknown> | undefined;
			const fadeIn = typeof params?.fadeIn === "number" ? params.fadeIn : 0;
			const fadeOut = typeof params?.fadeOut === "number" ? params.fadeOut : 0;
			if (!fadeIn && !fadeOut) return { element };
			const length = Math.max(0, element.duration / TICKS_PER_SECOND);
			const nextIn = Math.min(fadeIn, length);
			const nextOut = Math.min(fadeOut, Math.max(0, length - nextIn));
			if (nextIn === fadeIn && nextOut === fadeOut) return { element };
			const round = (seconds: number) => Math.floor(seconds * 100) / 100;
			return { element: { ...element, params: { ...params, fadeIn: round(nextIn), fadeOut: round(nextOut) } } as TimelineElement };
		},
	},
	{
		triggers: ["startTime"],
		apply: ({ element, context }) => {
			const requestedStartTime =
				element.startTime < ZERO_MEDIA_TIME
					? ZERO_MEDIA_TIME
					: element.startTime;
			if (context.trackId !== context.tracks.main.id) {
				return {
					element: {
						...element,
						startTime: requestedStartTime,
					},
				};
			}

			const { mainStartBounds } = context;
			const earliestElement = mainStartBounds?.elements === context.tracks.main.elements
				? (mainStartBounds.first?.id === element.id ? mainStartBounds.second : mainStartBounds.first)
				: context.tracks.main.elements
					.filter((candidate) => candidate.id !== element.id)
					.reduce<TimelineElement | null>((earliest, candidate) => {
						if (!earliest || candidate.startTime < earliest.startTime) {
							return candidate;
						}
						return earliest;
					}, null);

			return {
				element: {
					...element,
					startTime:
						!earliestElement || requestedStartTime <= earliestElement.startTime
							? ZERO_MEDIA_TIME
							: requestedStartTime,
				},
			};
		},
	},
];

export function applyElementUpdate({
	element,
	patch,
	context,
}: {
	element: TimelineElement;
	patch: Partial<TimelineElement>;
	context: ElementUpdateContext;
}): TimelineElement {
	const mergedParams = {
		...element.params,
		...(patch.params ?? {}),
	};
	// Preserve destination composition ownership and intentional gap discriminators across generic element updates (EDIT-03).
	if (
		element.type === "graphic" &&
		typeof element.params.sceneId === "string" &&
		element.params.sceneId.length > 0
	) {
		mergedParams.sceneId = element.params.sceneId;
		if ("compound" in element.params) {
			mergedParams.compound = element.params.compound;
		} else {
			delete mergedParams.compound;
		}
	}
	if (
		element.type === "image" &&
		element.hidden === true &&
		element.mediaId === "" &&
		element.params.gap === true
	) {
		mergedParams.gap = true;
		if ("gapVersion" in element.params) {
			mergedParams.gapVersion = element.params.gapVersion;
		}
	}

	let nextElement = {
		...element,
		...patch,
		id: element.id,
		type: element.type,
		...(element.type === "graphic" ? { definitionId: element.definitionId } : {}),
		params: mergedParams,
	} as TimelineElement;
	const changedFields = new Set(
		Object.keys(patch) as ElementUpdateField[],
	);

	for (const rule of deriveRules) {
		if (!shouldApplyRule({ rule, changedFields })) {
			continue;
		}

		const result = rule.apply({
			element: nextElement,
			originalElement: element,
			patch,
			context,
		});
		nextElement = result.element;
		for (const field of result.changedFields ?? []) {
			changedFields.add(field);
		}
	}

	for (const rule of enforceRules) {
		if (!shouldApplyRule({ rule, changedFields })) {
			continue;
		}

		nextElement = rule.apply({
			element: nextElement,
			originalElement: element,
			patch,
			context,
		}).element;
	}

	return nextElement;
}

function shouldApplyRule({
	rule,
	changedFields,
}: {
	rule: ElementUpdateRule;
	changedFields: Set<ElementUpdateField>;
}): boolean {
	return rule.triggers.some((trigger) => changedFields.has(trigger));
}

function getSourceDuration({
	trimStart,
	trimEnd,
	duration,
	sourceDuration,
	retime,
}: {
	trimStart: number;
	trimEnd: number;
	duration: number;
	sourceDuration?: number;
	retime?: RetimeConfig;
}): number {
	if (typeof sourceDuration === "number") {
		return sourceDuration;
	}

	return (
		trimStart +
		getSourceSpanAtClipTime({
			clipTime: duration,
			retime,
			duration,
		}) +
		trimEnd
	);
}

/**
 * Enforces `[0, duration]` bounds across scalar, discrete, and compound animation channels
 * whenever duration or animations change (EDIT-08). Channels already inside `[0, duration]`
 * are kept intact without introducing spurious boundary keys or mutating keyframe IDs.
 */
function boundAnimationsToDuration({
	animations,
	duration,
}: {
	animations: ElementAnimations | undefined;
	duration: MediaTime;
}): ElementAnimations | undefined {
	if (!animations || duration <= 0) {
		return undefined;
	}

	let changed = false;
	const next: ElementAnimations = {};
	for (const [propertyPath, data] of Object.entries(animations)) {
		if (!data) continue;
		if (!isAnimationStorageKey({ key: propertyPath })) {
			next[propertyPath] = data;
			continue;
		}
		const channels = getChannelsFromData({ data });
		const hasNegative = channels.some((channel) =>
			channel.keys.some((key) => key.time < ZERO_MEDIA_TIME),
		);
		const hasPastEnd = channels.some((channel) =>
			channel.keys.some((key) => key.time > duration),
		);
		if (!hasNegative && !hasPastEnd) {
			next[propertyPath] = data;
			continue;
		}

		changed = true;
		let bounded: ElementAnimations | undefined = { [propertyPath]: data };
		if (hasNegative) {
			bounded = splitAnimationsAtTime({
				animations: bounded,
				splitTime: ZERO_MEDIA_TIME,
				shouldIncludeSplitBoundary: true,
			}).rightAnimations;
		}
		if (bounded && hasPastEnd) {
			bounded = clampAnimationsToDuration({
				animations: bounded,
				duration,
			});
		}
		const resolvedData = bounded?.[propertyPath];
		if (resolvedData) {
			next[propertyPath] = resolvedData;
		}
	}

	if (!changed) {
		return animations;
	}
	return Object.keys(next).length > 0 ? next : undefined;
}
