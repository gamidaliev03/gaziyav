import type { WrappedCanvas } from "mediabunny";
import { CompoundGroupNode } from "./nodes/compound-group-node";
import { resolveCompoundGroup } from "./compound-group";
import { videoCache as sharedVideoCache } from "@/services/video-cache/service";
import { toast } from "sonner";
import { type FollowOffset, followPlace } from "@/motion/follow";
import { resolveTextAnimFrame } from "@/animation/presets";
import { mediaTimeToSeconds, roundMediaTime, TICKS_PER_SECOND } from "@/wasm";
import { getElementLocalTime } from "@/animation";
import { resolveEffectParamsAtTime } from "@/animation/effect-param-channel";
import {
	buildGaussianBlurPasses,
	intensityToSigma,
} from "@/effects/definitions/blur";
import {
	buildEffectTimeContext,
	effectsRegistry,
	resolveEffectPasses,
	validateEffectResources,
} from "@/effects";
import { runWithLutLease, type LutLease } from "@/effects/luts/looks";
import type { Effect, EffectDefinition, EffectPass, EffectTimeContext } from "@/effects/types";
import type { ParamValues } from "@/params";
import { getSourceTimeAtClipTime } from "@/retime";
import { applyTrackerFx, hasActiveFx } from "@/motion/region-fx";
import { pickSmoothProxy } from "@/motion/smooth";
import {
	DEFAULT_GRAPHIC_SOURCE_SIZE,
	resolveGraphicElementParamsAtTime,
} from "@/graphics";
import {
	buildTextBackgroundFromElement,
	buildTextPaintFromElement,
	getTextMeasurementContext,
	measureTextElement,
} from "@/text/measure-element";
import { resolveColorAtTime, resolveOpacityAtTime } from "@/animation/values";
import { resolveTransformAtTime } from "@/rendering/animation-values";
import type { CanvasRenderer } from "./canvas-renderer";
import { attachPassGroupOwner, IncompleteRenderError, type RenderIssue } from "./compositor/types";
import type { AnyBaseNode } from "./nodes/base-node";
import {
	BlurBackgroundNode,
	type BackdropSource,
	type ResolvedBlurBackgroundNodeState,
} from "./nodes/blur-background-node";
import {
	EffectLayerNode,
	type ResolvedEffectLayerNodeState,
} from "./nodes/effect-layer-node";
import {
	GraphicNode,
	type ResolvedGraphicNodeState,
} from "./nodes/graphic-node";
import { ImageNode, loadImageSource } from "./nodes/image-node";
import { RootNode } from "./nodes/root-node";
import { StickerNode, loadStickerSource } from "./nodes/sticker-node";
import { TextNode, type ResolvedTextNodeState } from "./nodes/text-node";
import { VideoNode } from "./nodes/video-node";
import {
	TransitionNode,
	type ResolvedTransitionNodeState,
} from "./nodes/transition-node";
import { getTransitionDefinition } from "@/transitions/definitions";
import { layerTransitionProgress } from "@/transitions/layer";
import {
	LayerTransitionNode,
	type ResolvedLayerTransitionNodeState,
} from "./nodes/layer-transition-node";
import type {
	ResolvedVisualNodeState,
	ResolvedVisualSourceNodeState,
	VisualNodeParams,
} from "./nodes/visual-node";
import {
	clearResolvedSubtree,
	getSceneRootIndex,
	isInHalfOpenBounds,
	isInHalfOpenInterval,
	normalizeTick,
} from "./scene-intervals";

/**
 * While the user scrubs: how long a video layer may take to reach the new time. A layer whose decoder is still
 * seeking shows its last frame, and `late` collects those seeks — the frame is drawn again once they are done.
 * `deadlineMs` is a single absolute `performance.now()` deadline shared across proxies, foreground layers, and
 * blurred backgrounds so one scrub frame never multiplies timeout stalls (PERF-10).
 */
export type FrameBudget = {
	ms: number;
	deadlineMs?: number;
	late: Promise<unknown>[];
};

export interface ResolveMetrics {
	visitedCandidates: number;
	activeCount: number;
	exitedCount: number;
	indexBuildTimeMs: number;
}

let lastResolveMetrics: ResolveMetrics = {
	visitedCandidates: 0,
	activeCount: 0,
	exitedCount: 0,
	indexBuildTimeMs: 0,
};

export function getLastResolveMetrics(): ResolveMetrics {
	return { ...lastResolveMetrics };
}

export interface ResolveTreeResult {
	issues: RenderIssue[];
	missingLayers: RenderIssue[];
}

type ResolveContext = {
	renderer: CanvasRenderer;
	time: number;
	budget?: FrameBudget;
	strict: boolean;
	signal?: AbortSignal;
	lutLease?: LutLease;
	issues: RenderIssue[];
	seenIssues: Set<string>;
	missingLayers: RenderIssue[];
	/** Per-frame deduplicated decode promises shared across foreground video & blurred backdrop (PERF-10). */
	frameRequests: Map<string, Promise<WrappedCanvas | null>>;
};

/** Maximum exact-time decode retries for a required active video sample on strict/export renders (FX-12). */
const EXPORT_MISSING_FRAME_RETRIES = 2;

const fileIdentityMap = new WeakMap<object, number>();
let nextFileIdentity = 1;
function fileIdentity(file: unknown): number {
	if (typeof file !== "object" || file === null) return 0;
	let id = fileIdentityMap.get(file);
	if (id === undefined) {
		id = nextFileIdentity++;
		fileIdentityMap.set(file, id);
	}
	return id;
}

function recordIssue(context: ResolveContext, issue: RenderIssue): void {
	const key = `${issue.kind}|${issue.effectType ?? ""}|${issue.effectId ?? ""}|${issue.clipId ?? ""}|${issue.mediaId ?? ""}|${issue.shader ?? ""}|${issue.resource ?? ""}|${issue.reason ?? ""}`;
	if (context.seenIssues.has(key)) return;
	context.seenIssues.add(key);
	context.issues.push(issue);
}

/**
 * Validates required serialized resources on an active effect BEFORE `resolveEffectPasses`
 * can collapse an invalid payload into 0 passes (RF-02). Records typed issues carrying clip &
 * effect IDs for preview diagnosis, and throws `IncompleteRenderError` in strict/export mode.
 */
function checkEffectResources({
	definition,
	effectParams,
	effectType,
	effectId,
	clipId,
	context,
}: {
	definition: EffectDefinition;
	effectParams: ParamValues;
	effectType: string;
	effectId?: string;
	clipId?: string;
	context: ResolveContext;
}): void {
	const resourceIssues = validateEffectResources({ definition, effectParams });
	if (resourceIssues.length === 0) return;
	const targetParts: string[] = [];
	if (clipId) targetParts.push(`clip: ${clipId}`);
	if (effectId) targetParts.push(`effect: ${effectId}`);
	const targetSuffix = targetParts.length > 0 ? ` (${targetParts.join(", ")})` : "";
	const issues: RenderIssue[] = resourceIssues.map((item) => ({
		kind: "invalid-effect-resource",
		effectType,
		...(effectId ? { effectId } : {}),
		...(clipId ? { clipId } : {}),
		resource: item.resource,
		reason: item.reason,
		message: `${item.message}${targetSuffix}`,
	}));
	for (const issue of issues) recordIssue(context, issue);
	if (context.strict) {
		throw new IncompleteRenderError(issues[0].message, issues);
	}
}

function throwIfAborted(signal?: AbortSignal): void {
	if (signal?.aborted) {
		const error = new Error("Render cancelled");
		error.name = "AbortError";
		throw error;
	}
}

export async function resolveRenderTree({
	node,
	renderer,
	time,
	budget,
	strict,
	signal,
	lutLease,
}: {
	node: AnyBaseNode;
	renderer: CanvasRenderer;
	time: number;
	budget?: FrameBudget;
	/** Fail loudly on unavailable active effects or unrecoverable missing video samples (default: export cache). */
	strict?: boolean;
	signal?: AbortSignal;
	/** Optional frame-scoped LUT lease keeping active frame LUTs pinned through GPU upload (RF-03). */
	lutLease?: LutLease;
}): Promise<ResolveTreeResult> {
	throwIfAborted(signal);
	const normalizedTime = normalizeTick(time);
	if (budget && budget.deadlineMs === undefined) {
		budget.deadlineMs = performance.now() + budget.ms;
	}
	const isStrict = strict ?? renderer.videoCache !== sharedVideoCache;
	const context: ResolveContext = {
		renderer,
		time: normalizedTime,
		budget,
		strict: isStrict,
		signal,
		lutLease,
		issues: [],
		seenIssues: new Set(),
		missingLayers: [],
		frameRequests: new Map(),
	};
	await resolveNode({
		node,
		context,
	});
	return {
		issues: context.issues,
		missingLayers: context.missingLayers,
	};
}

/**
 * A video file that can't be read (damaged, emptied, not a format the decoder knows) must not take the whole picture
 * down: one such clip blanked the player for every layer and stopped the export with no name (targeted test 05.11). In
 * the player the clip is left out and the user is told once which file it is; an export stops and names the file.
 */
const brokenTold = new Set<string>();
async function readable<T>(
	context: ResolveContext,
	file: { name?: string } | undefined,
	key: string,
	request: Promise<T | null>,
): Promise<T | null> {
	try {
		return await request;
	} catch (error) {
		if (error instanceof Error && error.name === "AbortError") throw error;
		const name = file?.name || "a video";
		if (context.strict || context.renderer.videoCache !== sharedVideoCache) {
			throw new Error(
				`Couldn't read «${name}»: the file is damaged or not a video Gaziyav can open. Replace it in Media (right-click → Replace) or delete its clip, then export again.`,
			);
		}
		if (!brokenTold.has(key)) {
			brokenTold.add(key);
			console.warn("Unreadable video", name, error);
			toast.error("A video file can't be read — the rest of the project plays", {
				id: `unreadable-${key}`,
				description: `${name} · replace it in Media (right-click → Replace) or delete its clip`,
				duration: 10_000,
			});
		}
		return null;
	}
}

/**
 * The decoder's frame at the asked time, or within the shared scrub deadline its last compatible
 * frame (`late` gets the seek). Uses `budget.deadlineMs` when set so proxies, foreground clips,
 * and blurred backgrounds all share one absolute deadline per frame (PERF-10).
 */
export async function frameWithin<T>(
	context: { budget?: FrameBudget },
	request: Promise<T | null>,
	shown: () => T | null,
): Promise<T | null> {
	const budget = context.budget;
	if (!budget) return request;
	const remainingMs =
		budget.deadlineMs !== undefined
			? Math.max(0, budget.deadlineMs - performance.now())
			: budget.ms;

	let first: T | null | typeof LATE;
	if (remainingMs <= 0) {
		// Deadline already elapsed: accept an already-resolved request without waiting, else fall back immediately.
		first = await Promise.race([request, Promise.resolve(LATE)]);
	} else {
		let timer: ReturnType<typeof setTimeout> | undefined;
		const late = new Promise<typeof LATE>((resolve) => {
			timer = setTimeout(() => resolve(LATE), remainingMs);
		});
		first = await Promise.race([request, late]);
		clearTimeout(timer);
	}

	if (first !== LATE) return first;
	const last = shown();
	// A layer that never showed a frame waits for it (nothing safe to substitute on cold start).
	if (!last) return request;
	if (!budget.late.includes(request)) {
		budget.late.push(request);
	}
	return last;
}
const LATE = Symbol("late");

/** The moment each decoder last came back empty on a still frame (one redraw per decoder and moment, no loop). */
const emptyAt = new Map<string, number>();
/** How long after an empty layer the still frame is drawn again. */
export const EMPTY_LAYER_REDRAW_MS = 120;

/**
 * A video layer that is on screen at this moment but got no frame (its decoder was closed or had none yet) leaves a
 * picture without it: on a still frame (the player paused, `budget` set) that picture is drawn again once, shortly,
 * through the late-layer path the preview already redraws on — never a silent frame with a layer missing (polish3,
 * 11.11). Playback draws the next frame anyway; the export has no budget and gets its errors thrown.
 */
export function redrawOnceWithout(context: { budget?: FrameBudget }, decoderKey: string, sourceSeconds: number): boolean {
	const budget = context.budget;
	if (!budget) return false;
	if (emptyAt.get(decoderKey) === sourceSeconds) return false;
	emptyAt.set(decoderKey, sourceSeconds);
	budget.late.push(new Promise<void>((resolve) => setTimeout(resolve, EMPTY_LAYER_REDRAW_MS)));
	return true;
}

/** Deduplicated per-frame video cache request shared across foreground video & blurred backdrop. */
function requestSharedVideoFrame(
	context: ResolveContext,
	{
		decoderKey,
		file,
		sourceSeconds,
		errorKey,
	}: {
		decoderKey: string;
		file: File;
		sourceSeconds: number;
		errorKey: string;
	},
): Promise<WrappedCanvas | null> {
	const reqKey = `${decoderKey}|${fileIdentity(file)}|${sourceSeconds.toFixed(6)}`;
	const existing = context.frameRequests.get(reqKey);
	if (existing) return existing;
	const promise = readable(
		context,
		file,
		errorKey,
		context.renderer.videoCache.getFrameAt({
			mediaId: decoderKey,
			file,
			time: sourceSeconds,
			signal: context.signal,
		}),
	);
	context.frameRequests.set(reqKey, promise);
	return promise;
}

async function resolveNode({
	node,
	context,
}: {
	node: AnyBaseNode;
	context: ResolveContext;
}): Promise<void> {
	throwIfAborted(context.signal);

	if (node instanceof RootNode) {
		const index = getSceneRootIndex(node);
		const { active, exited } = index.selectAt(context.time);
		for (let i = 0; i < exited.length; i++) {
			clearResolvedSubtree(exited[i]);
		}
		lastResolveMetrics = {
			visitedCandidates: index.lastVisitedCount,
			activeCount: active.length,
			exitedCount: exited.length,
			indexBuildTimeMs: index.buildTimeMs,
		};
		if (active.length === 0) return;
		if (active.length === 1) {
			await resolveNode({ node: active[0].node, context });
			return;
		}
		await Promise.all(active.map((entry) => resolveNode({ node: entry.node, context })));
		return;
	}

	if (node instanceof VideoNode) {
		node.resolved = await resolveVideoNode({ node, context });
	} else if (node instanceof ImageNode) {
		node.resolved = await resolveImageNode({ node, context });
	} else if (node instanceof StickerNode) {
		node.resolved = await resolveStickerNode({ node, context });
	} else if (node instanceof GraphicNode) {
		node.resolved = resolveGraphicNode({ node, context });
	} else if (node instanceof TextNode) {
		node.resolved = resolveTextNode({ node, context });
	} else if (node instanceof BlurBackgroundNode) {
		node.resolved = await resolveBlurBackgroundNode({ node, context });
	} else if (node instanceof EffectLayerNode) {
		node.resolved = resolveEffectLayerNode({ node, context });
	} else if (node instanceof CompoundGroupNode) {
		node.resolved = resolveCompoundGroup(node, context.time, context.renderer);
	} else if (node instanceof LayerTransitionNode) {
		node.resolved = resolveLayerTransitionNode({ node, context });
		// Inside a pair's window only sides A and B are drawn (the live composite below is not decoded at all).
		const sides = node.resolved ? node.sides : null;
		if (sides) {
			if (node.children[0]) clearResolvedSubtree(node.children[0]);
			await Promise.all(sides.map((child) => resolveNode({ node: child, context })));
		} else {
			for (let i = 1; i < node.children.length; i++) clearResolvedSubtree(node.children[i]);
			if (node.children[0]) await resolveNode({ node: node.children[0], context });
		}
		return;
	} else if (node instanceof TransitionNode) {
		node.resolved = resolveTransitionNode({ node, context });
		if (!node.resolved) {
			for (const child of node.children) clearResolvedSubtree(child);
			return;
		}
	}

	if (node.children.length === 0) return;
	await Promise.all(
		node.children.map((child) => resolveNode({ node: child, context })),
	);
}

export function rendererFps(renderer: CanvasRenderer): number {
	const fps = renderer.fps;
	return fps && fps.denominator > 0 ? fps.numerator / fps.denominator : 30;
}

export function effectTimeFor({
	renderer,
	localTicks,
	durationTicks,
}: {
	renderer: CanvasRenderer;
	localTicks: number;
	durationTicks: number;
}): EffectTimeContext {
	return buildEffectTimeContext({
		localTicks,
		durationTicks,
		ticksPerSecond: TICKS_PER_SECOND,
		fps: rendererFps(renderer),
	});
}

function resolveEffectPassGroups({
	effects,
	animations,
	localTime,
	width,
	height,
	time,
	context,
	clipId,
}: {
	effects: Effect[] | undefined;
	animations: VisualNodeParams["animations"];
	localTime: number;
	width: number;
	height: number;
	time?: EffectTimeContext;
	context: ResolveContext;
	clipId?: string;
}): EffectPass[][] {
	const groups: EffectPass[][] = [];
	for (const effect of effects ?? []) {
		if (effect.enabled === false) continue;
		if (!effectsRegistry.has(effect.type)) {
			const issue: RenderIssue = {
				kind: "missing-effect",
				effectType: effect.type,
				effectId: effect.id,
				clipId,
				message: `Active effect «${effect.type}» (id: ${effect.id}${clipId ? `, clip: ${clipId}` : ""}) is unavailable`,
			};
			recordIssue(context, issue);
			if (context.strict) {
				throw new IncompleteRenderError(issue.message, [issue]);
			}
			continue;
		}
		const definition = effectsRegistry.get(effect.type);
		const resolvedParams = resolveEffectParamsAtTime({
			effectId: effect.id,
			params: effect.params,
			animations,
			localTime,
			paramDefinitions: definition.params,
		});
		const passes = runWithLutLease(context.lutLease, () => {
			checkEffectResources({
				definition,
				effectParams: resolvedParams,
				effectType: effect.type,
				effectId: effect.id,
				clipId,
				context,
			});
			return resolveEffectPasses({
				definition,
				effectParams: resolvedParams,
				width,
				height,
				time,
			});
		});
		if (passes.length > 0) {
			attachPassGroupOwner(passes, {
				effectType: effect.type,
				effectId: effect.id,
				...(clipId ? { clipId } : {}),
			});
			groups.push(passes);
		}
	}
	return groups;
}

function resolveVisualState({
	params,
	context,
	sourceWidth,
	sourceHeight,
	clipId,
}: {
	params: VisualNodeParams;
	context: ResolveContext;
	sourceWidth: number;
	sourceHeight: number;
	clipId?: string;
}): ResolvedVisualNodeState | null {
	if (!isInHalfOpenInterval(context.time, params.timeOffset, params.duration)) {
		return null;
	}
	if (isExcluded({ params, time: context.time })) {
		return null;
	}

	// FX-08: Anchor transform, opacity, clip animation presets, and effect clocks to immutable authored time.
	// Pre-roll handles (time < authoredStart) hold at 0; tail handles hold at authoredDuration.
	const authoredStart = params.authoredTimeOffset ?? params.timeOffset;
	const authoredDuration = params.authoredDuration ?? params.duration;
	const localTime = getElementLocalTime({
		timelineTime: context.time,
		elementStartTime: authoredStart,
		elementDuration: authoredDuration,
	});
	let transform = withFollow(
		resolveTransformAtTime({
			baseTransform: params.transform,
			animations: params.animations,
			localTime,
		}),
		params.followOffset?.(context.time),
	);
	let opacity = resolveOpacityAtTime({
		baseOpacity: params.opacity,
		animations: params.animations,
		localTime,
	});
	// In / Out / Loop presets of a video, photo or sticker (same function in preview and export)
	if (params.clipAnim) {
		const frame = resolveTextAnimFrame({
			params: params.clipAnim,
			animations: params.animations,
			duration: authoredDuration,
			localTime,
			canvasWidth: context.renderer.width,
			canvasHeight: context.renderer.height,
		});
		transform = {
			...transform,
			position: { x: transform.position.x + frame.offsetX, y: transform.position.y + frame.offsetY },
			scaleX: transform.scaleX * frame.scale,
			scaleY: transform.scaleY * frame.scale,
			rotate: transform.rotate + frame.rotate,
		};
		opacity *= frame.opacity;
	}
	const containScale = Math.min(
		context.renderer.width / sourceWidth,
		context.renderer.height / sourceHeight,
	);
	const effectWidth = Math.round(
		Math.abs(sourceWidth * containScale * transform.scaleX),
	);
	const effectHeight = Math.round(
		Math.abs(sourceHeight * containScale * transform.scaleY),
	);

	return {
		localTime,
		transform,
		opacity,
		effectPasses: resolveEffectPassGroups({
			effects: params.effects,
			animations: params.animations,
			localTime,
			width: effectWidth,
			height: effectHeight,
			time: effectTimeFor({
				renderer: context.renderer,
				localTicks: localTime,
				durationTicks: authoredDuration,
			}),
			context,
			clipId,
		}),
	};
}

/** A layer that follows a tracker keeps its own position/scale relative to the tracked object. */
function withFollow<T extends { position: { x: number; y: number }; scaleX: number; scaleY: number; rotate: number }>(
	transform: T,
	offset: FollowOffset | null | undefined,
): T {
	if (!offset) return transform;
	// A layer on a tracked object: carried, scaled and turned with it (motion/follow.ts followPlace).
	const p = followPlace({ x: transform.position.x, y: transform.position.y, scaleX: transform.scaleX, scaleY: transform.scaleY, rotate: transform.rotate }, offset);
	return { ...transform, position: { x: p.x, y: p.y }, scaleX: p.scaleX, scaleY: p.scaleY, rotate: p.rotate };
}

const rendererIds = new WeakMap<object, number>();
const fxVersions = new WeakMap<object, number>();
let motionCounter = 0;
function idOf(map: WeakMap<object, number>, key: object): number {
	let id = map.get(key);
	if (id === undefined) {
		id = ++motionCounter;
		map.set(key, id);
	}
	return id;
}

function isExcluded({
	params,
	time,
}: {
	params: VisualNodeParams;
	time: number;
}): boolean {
	const ranges = params.excludeRanges;
	if (!ranges) return false;
	return ranges.some((range) => isInHalfOpenBounds(time, range.start, range.end));
}

/** The decoder a video clip reads from: its lane or transition key, else its media. */
export function decoderKeyOf(params: VideoNode["params"]): string {
	return params.decoderKey ?? params.mediaId;
}

/**
 * Source time (s) shown at `clipTime` (ticks into the active clip span): evaluates against the
 * immutable authored clip start/duration/trimStart so speed-ramped transition handles preserve
 * authored source mapping and extrapolate smoothly using endpoint speeds (FX-07).
 */
export function videoSourceSeconds(params: VideoNode["params"], clipTime: number): number {
	const authoredStart = params.authoredTimeOffset ?? params.timeOffset;
	const authoredDuration = params.authoredDuration ?? params.duration;
	const authoredTrimStart = params.authoredTrimStart ?? params.trimStart;
	const authoredClipTime = params.timeOffset + clipTime - authoredStart;
	let sourceTimeTicks =
		authoredTrimStart +
		getSourceTimeAtClipTime({
			clipTime: authoredClipTime,
			retime: params.retime,
			duration: authoredDuration,
		});
	const clamp = params.sourceClamp;
	if (clamp) {
		sourceTimeTicks = Math.min(clamp.max, Math.max(clamp.min, sourceTimeTicks));
	}
	return mediaTimeToSeconds({ time: roundMediaTime({ time: sourceTimeTicks }) });
}

async function resolveVideoNode({
	node,
	context,
}: {
	node: VideoNode;
	context: ResolveContext;
}): Promise<ResolvedVisualSourceNodeState | null> {
	if (!isInHalfOpenInterval(context.time, node.params.timeOffset, node.params.duration)) {
		return null;
	}

	if (isExcluded({ params: node.params, time: context.time })) {
		return null;
	}

	throwIfAborted(context.signal);

	const clipTime = context.time - node.params.timeOffset;
	const sourceSeconds = videoSourceSeconds(node.params, clipTime);
	const decoderKey = decoderKeyOf(node.params);

	// Smooth slow motion: participates in the SAME scrub deadline as regular layers (PERF-10).
	const proxy = pickSmoothProxy(node.params.proxies, node.params.retime, sourceSeconds);
	let smoothFrame: WrappedCanvas | null = null;
	if (proxy) {
		const proxyDecoderKey = node.params.decoderKey ? `${node.params.decoderKey}~${proxy.mediaId}` : proxy.mediaId;
		const proxySeconds = Math.max(0, (sourceSeconds - proxy.a) * proxy.m);
		const proxyReq = requestSharedVideoFrame(context, {
			decoderKey: proxyDecoderKey,
			file: proxy.file,
			sourceSeconds: proxySeconds,
			errorKey: proxy.mediaId,
		});
		smoothFrame = await frameWithin(
			context,
			proxyReq,
			() =>
				context.renderer.videoCache.shownFrame(proxyDecoderKey, proxy.file) ??
				context.renderer.videoCache.shownFrame(decoderKey, node.params.file),
		);
	}

	let frame: WrappedCanvas | null = smoothFrame;
	if (!frame) {
		const mainReq = requestSharedVideoFrame(context, {
			decoderKey,
			file: node.params.file,
			sourceSeconds,
			errorKey: node.params.mediaId,
		});
		frame = await frameWithin(
			context,
			mainReq,
			() => context.renderer.videoCache.shownFrame(decoderKey, node.params.file),
		);
	}

	// FX-12: On strict/export renders, perform a bounded exact-time retry for a required active sample
	// rather than silently dropping the layer, and abort immediately if cancelled.
	if (!frame && context.strict) {
		for (let attempt = 0; attempt < EXPORT_MISSING_FRAME_RETRIES && !frame; attempt++) {
			throwIfAborted(context.signal);
			frame = await readable(
				context,
				node.params.file,
				node.params.mediaId,
				context.renderer.videoCache.getFrameAt({
					mediaId: decoderKey,
					file: node.params.file,
					time: sourceSeconds,
					signal: context.signal,
				}),
			);
		}
		throwIfAborted(context.signal);
		if (!frame) {
			const fps = rendererFps(context.renderer);
			const frameIndex = Math.round((context.time / TICKS_PER_SECOND) * fps);
			const clipId = node.params.elementId ?? node.params.mediaId;
			const issue: RenderIssue = {
				kind: "missing-video-frame",
				clipId,
				mediaId: node.params.mediaId,
				sourceSeconds,
				frame: frameIndex,
				message: `Missing decoded frame for clip «${clipId}» (media: ${node.params.mediaId}) at source ${sourceSeconds.toFixed(4)}s (frame ${frameIndex})`,
			};
			recordIssue(context, issue);
			throw new IncompleteRenderError(issue.message, [issue]);
		}
	}

	if (!frame) {
		const fps = rendererFps(context.renderer);
		const frameIndex = Math.round((context.time / TICKS_PER_SECOND) * fps);
		const clipId = node.params.elementId ?? node.params.mediaId;
		const issue: RenderIssue = {
			kind: "missing-video-frame",
			clipId,
			mediaId: node.params.mediaId,
			sourceSeconds,
			frame: frameIndex,
			message: `Pending/missing preview frame for clip «${clipId}» at ${sourceSeconds.toFixed(4)}s`,
		};
		context.missingLayers.push(issue);
		redrawOnceWithout(context, decoderKey, sourceSeconds);
		return null;
	}
	emptyAt.delete(decoderKey);

	// Tracker actions (blur / pixelate / spotlight / colour pop) drawn into the picture itself.
	let source: CanvasImageSource = frame.canvas;
	let sourceKey: number | string = frame.timestamp;
	if (node.params.trackers && hasActiveFx(node.params.trackers)) {
		const fxCanvas = applyTrackerFx({
			key: `${idOf(rendererIds, context.renderer)}:${node.params.decoderKey ?? ""}:${node.params.elementId ?? node.params.mediaId}`,
			source: frame.canvas,
			width: frame.canvas.width,
			height: frame.canvas.height,
			trackers: node.params.trackers,
			sourceTime: sourceSeconds,
		});
		if (fxCanvas) {
			source = fxCanvas;
			sourceKey = `${frame.timestamp}:fx${idOf(fxVersions, node.params.trackers)}`;
		}
	}

	const visualState = resolveVisualState({
		params: node.params,
		context,
		sourceWidth: frame.canvas.width,
		sourceHeight: frame.canvas.height,
		clipId: node.params.elementId ?? node.params.mediaId,
	});
	if (!visualState) {
		return null;
	}

	return {
		...visualState,
		source,
		// pooled decoder canvases are reused for other frames: key the upload by timestamp too
		sourceKey: smoothFrame ? `${sourceKey}:smooth` : sourceKey,
		sourceSeconds,
		sourceWidth: frame.canvas.width,
		sourceHeight: frame.canvas.height,
	};
}

async function resolveImageNode({
	node,
	context,
}: {
	node: ImageNode;
	context: ResolveContext;
}): Promise<ResolvedVisualSourceNodeState | null> {
	if (!isInHalfOpenInterval(context.time, node.params.timeOffset, node.params.duration)) {
		return null;
	}
	if (isExcluded({ params: node.params, time: context.time })) {
		return null;
	}
	const source = await loadImageSource({
		url: node.params.url,
		maxSourceSize: node.params.maxSourceSize,
	});
	const visualState = resolveVisualState({
		params: node.params,
		context,
		sourceWidth: source.width,
		sourceHeight: source.height,
		clipId: node.params.elementId,
	});
	if (!visualState) {
		return null;
	}

	return {
		...visualState,
		source: source.source,
		sourceWidth: source.width,
		sourceHeight: source.height,
	};
}

async function resolveStickerNode({
	node,
	context,
}: {
	node: StickerNode;
	context: ResolveContext;
}): Promise<ResolvedVisualSourceNodeState | null> {
	if (!isInHalfOpenInterval(context.time, node.params.timeOffset, node.params.duration)) {
		return null;
	}
	if (isExcluded({ params: node.params, time: context.time })) {
		return null;
	}
	const source = await loadStickerSource({ stickerId: node.params.stickerId });
	const sourceWidth = node.params.intrinsicWidth ?? source.width;
	const sourceHeight = node.params.intrinsicHeight ?? source.height;
	const visualState = resolveVisualState({
		params: node.params,
		context,
		sourceWidth,
		sourceHeight,
		clipId: node.params.elementId,
	});
	if (!visualState) {
		return null;
	}

	return {
		...visualState,
		source: source.source,
		sourceWidth,
		sourceHeight,
	};
}

function resolveGraphicNode({
	node,
	context,
}: {
	node: GraphicNode;
	context: ResolveContext;
}): ResolvedGraphicNodeState | null {
	const visualState = resolveVisualState({
		params: node.params,
		context,
		sourceWidth: DEFAULT_GRAPHIC_SOURCE_SIZE,
		sourceHeight: DEFAULT_GRAPHIC_SOURCE_SIZE,
		clipId: node.params.elementId,
	});
	if (!visualState) {
		return null;
	}

	// generators are seeded by the clip's frame number (player = export = after ⌘Z), never the clock
	const rate = context.renderer.fps;
	const fps = rate && rate.denominator > 0 ? rate.numerator / rate.denominator : 30;
	const frame = Math.round((Math.max(0, visualState.localTime) / TICKS_PER_SECOND) * fps);
	return {
		...visualState,
		resolvedParams: resolveGraphicElementParamsAtTime({
			element: node.params,
			localTime: visualState.localTime,
		}),
		frame,
		fps,
	};
}

function resolveTextNode({
	node,
	context,
}: {
	node: TextNode;
	context: ResolveContext;
}): ResolvedTextNodeState | null {
	if (!isInHalfOpenInterval(context.time, node.params.startTime, node.params.duration)) {
		return null;
	}

	// FX-08: Anchor text keyframes and animation presets to authored start/duration.
	const authoredStart = node.params.authoredStartTime ?? node.params.startTime;
	const authoredDuration = node.params.authoredDuration ?? node.params.duration;
	const localTime = getElementLocalTime({
		timelineTime: context.time,
		elementStartTime: authoredStart,
		elementDuration: authoredDuration,
	});
	const background = buildTextBackgroundFromElement({ element: node.params });
	const textColor = resolveColorAtTime({
		baseColor:
			typeof node.params.params.color === "string"
				? node.params.params.color
				: "#ffffff",
		animations: node.params.animations,
		propertyPath: "color",
		localTime,
	});

	// Text animation presets (in/out/loop) — same function for preview and export.
	const canvasWidth = node.params.canvasCenter.x * 2;
	const animFrame = resolveTextAnimFrame({
		params: node.params.params,
		animations: node.params.animations,
		duration: authoredDuration,
		localTime,
		canvasWidth,
		canvasHeight: node.params.canvasHeight,
	});
	const baseTransform = withFollow(
		resolveTransformAtTime({
			baseTransform: node.params.transform,
			animations: node.params.animations,
			localTime,
		}),
		(node.params as { followOffset?: VisualNodeParams["followOffset"] }).followOffset?.(context.time),
	);

	return {
		paint: buildTextPaintFromElement({
			element: node.params,
			textColor,
			localTime,
			animFrame,
		}),
		transform: {
			...baseTransform,
			position: {
				x: baseTransform.position.x + animFrame.offsetX,
				y: baseTransform.position.y + animFrame.offsetY,
			},
			scaleX: baseTransform.scaleX * animFrame.scale,
			scaleY: baseTransform.scaleY * animFrame.scale,
			rotate: baseTransform.rotate + animFrame.rotate,
		},
		opacity:
			resolveOpacityAtTime({
				baseOpacity: node.params.opacity,
				animations: node.params.animations,
				localTime,
			}) * animFrame.opacity,
		textColor: resolveColorAtTime({
			baseColor:
				typeof node.params.params.color === "string"
					? node.params.params.color
					: "#ffffff",
			animations: node.params.animations,
			propertyPath: "color",
			localTime,
		}),
		backgroundColor: resolveColorAtTime({
			baseColor: background.color,
			animations: node.params.animations,
			propertyPath: "background.color",
			localTime,
		}),
		effectPasses: resolveEffectPassGroups({
			effects: node.params.effects,
			animations: node.params.animations,
			localTime,
			width: context.renderer.width,
			height: context.renderer.height,
			time: effectTimeFor({
				renderer: context.renderer,
				localTicks: localTime,
				durationTicks: authoredDuration,
			}),
			context,
			clipId: node.params.id,
		}),
		measuredText: measureTextElement({
			element: node.params,
			canvasHeight: node.params.canvasHeight,
			canvasWidth,
			animFrame,
			localTime,
			ctx: getTextMeasurementContext(),
		}),
	};
}

async function resolveBlurBackgroundNode({
	node,
	context,
}: {
	node: BlurBackgroundNode;
	context: ResolveContext;
}): Promise<ResolvedBlurBackgroundNodeState | null> {
	if (!isInHalfOpenInterval(context.time, node.params.timeOffset, node.params.duration)) {
		return null;
	}

	const clipTime = context.time - node.params.timeOffset;
	const backdropSource = await resolveBackdropSource({
		node,
		clipTime,
		context,
	});
	if (!backdropSource) {
		return null;
	}

	return {
		backdropSource,
		passes: buildGaussianBlurPasses({
			sigmaX: intensityToSigma({
				intensity: node.params.blurIntensity,
				resolution: context.renderer.width,
				reference: 1920,
			}),
			sigmaY: intensityToSigma({
				intensity: node.params.blurIntensity,
				resolution: context.renderer.height,
				reference: 1080,
			}),
		}),
	};
}

async function resolveBackdropSource({
	node,
	clipTime,
	context,
}: {
	node: BlurBackgroundNode;
	clipTime: number;
	context: ResolveContext;
}): Promise<BackdropSource | null> {
	if (node.params.mediaType === "video") {
		const sourceTimeTicks =
			node.params.trimStart +
			getSourceTimeAtClipTime({
				clipTime,
				retime: node.params.retime,
				duration: node.params.duration,
			});
		const sourceSeconds = mediaTimeToSeconds({ time: roundMediaTime({ time: sourceTimeTicks }) });
		const decoderKey = node.params.decoderKey ?? node.params.mediaId;

		// PERF-10: Share the in-flight frame request with the foreground VideoNode AND apply the same scrub deadline.
		const sharedReq = requestSharedVideoFrame(context, {
			decoderKey,
			file: node.params.file,
			sourceSeconds,
			errorKey: node.params.mediaId,
		}).catch(() => null);

		let frame = await frameWithin(
			context,
			sharedReq,
			() => context.renderer.videoCache.shownFrame(decoderKey, node.params.file),
		);
		// Only perform a one-shot retry when NOT constrained by an already-spent scrub deadline.
		if (!frame && (!context.budget || (context.budget.deadlineMs ?? 0) > performance.now())) {
			const retryReq = context.renderer.videoCache
				.getFrameAt({
					mediaId: decoderKey,
					file: node.params.file,
					time: sourceSeconds,
					signal: context.signal,
				})
				.catch(() => null);
			frame = await frameWithin(
				context,
				retryReq,
				() => context.renderer.videoCache.shownFrame(decoderKey, node.params.file),
			);
		}
		if (!frame) {
			return null;
		}

		return {
			source: frame.canvas,
			width: frame.canvas.width,
			height: frame.canvas.height,
		};
	}

	const source = await loadImageSource({ url: node.params.url });
	return {
		source: source.source,
		width: source.width,
		height: source.height,
	};
}

function resolveEffectLayerNode({
	node,
	context,
}: {
	node: EffectLayerNode;
	context: ResolveContext;
}): ResolvedEffectLayerNodeState | null {
	// FX-06: Strict integer-tick half-open interval `[timeOffset, timeOffset + duration)` (no ±1e-6 overlap).
	if (!isInHalfOpenInterval(context.time, node.params.timeOffset, node.params.duration)) {
		return null;
	}

	const effectId = node.params.effectId ?? node.params.animation?.effectId;
	if (!effectsRegistry.has(node.params.effectType)) {
		const issue: RenderIssue = {
			kind: "missing-effect",
			effectType: node.params.effectType,
			effectId,
			clipId: node.params.elementId,
			message: `Active adjustment-layer effect «${node.params.effectType}» is unavailable`,
		};
		recordIssue(context, issue);
		if (context.strict) {
			throw new IncompleteRenderError(issue.message, [issue]);
		}
		return null;
	}
	const definition = effectsRegistry.get(node.params.effectType);
	const authoredStart = node.params.authoredTimeOffset ?? node.params.timeOffset;
	const authoredDuration = node.params.authoredDuration ?? node.params.duration;
	const localTicks = getElementLocalTime({
		timelineTime: context.time,
		elementStartTime: authoredStart,
		elementDuration: authoredDuration,
	});
	const animation = node.params.animation;
	const resolvedParams = animation
		? resolveEffectParamsAtTime({
				effectId: animation.effectId,
				params: node.params.effectParams,
				animations: animation.channels,
				localTime: localTicks,
				paramDefinitions: definition.params,
			})
		: node.params.effectParams;
	const passes = runWithLutLease(context.lutLease, () => {
		checkEffectResources({
			definition,
			effectParams: resolvedParams,
			effectType: node.params.effectType,
			effectId,
			clipId: node.params.elementId,
			context,
		});
		return resolveEffectPasses({
			definition,
			effectParams: resolvedParams,
			width: context.renderer.width,
			height: context.renderer.height,
			time: effectTimeFor({
				renderer: context.renderer,
				localTicks,
				durationTicks: authoredDuration,
			}),
		});
	});
	if (passes.length === 0) {
		return null;
	}

	attachPassGroupOwner(passes, {
		effectType: node.params.effectType,
		...(effectId ? { effectId } : {}),
		...(node.params.elementId ? { clipId: node.params.elementId } : {}),
	});

	return {
		passes,
	};
}

function resolveTransitionNode({
	node,
	context,
}: {
	node: TransitionNode;
	context: ResolveContext;
}): ResolvedTransitionNodeState | null {
	const { start, duration, transitionType, transitionParams, transitionId, fromElementId } = node.params;
	if (!isInHalfOpenInterval(context.time, start, duration)) {
		return null;
	}
	const definition = getTransitionDefinition(transitionType);
	if (!definition) {
		const issue: RenderIssue = {
			kind: "missing-transition",
			effectType: transitionType,
			...(transitionId ? { effectId: transitionId } : {}),
			...(fromElementId ? { clipId: fromElementId } : {}),
			message: `Active transition «${transitionType}» is unavailable`,
		};
		recordIssue(context, issue);
		if (context.strict) {
			throw new IncompleteRenderError(issue.message, [issue]);
		}
		return null;
	}
	const time = effectTimeFor({
		renderer: context.renderer,
		localTicks: context.time - start,
		durationTicks: duration,
	});
	const passes: EffectPass[] = [
		{
			shader: definition.type,
			uniforms: {
				u_time: time.time,
				u_progress: time.progress,
				u_frame: time.frame,
				u_params: (definition.pack?.(transitionParams) ?? [0]).slice(0, 32),
			},
		},
	];
	attachPassGroupOwner(passes, {
		effectType: transitionType,
		...(transitionId ? { effectId: transitionId } : {}),
		...(fromElementId ? { clipId: fromElementId } : {}),
	});
	return { passes };
}

function resolveLayerTransitionNode({
	node,
	context,
}: {
	node: LayerTransitionNode;
	context: ResolveContext;
}): ResolvedLayerTransitionNodeState | null {
	const { start, end, cut, transitionType, transitionParams, transitionId, elementId } = node.params;
	if (!isInHalfOpenBounds(context.time, start, end)) {
		return null;
	}
	const definition = getTransitionDefinition(transitionType);
	if (!definition) {
		const issue: RenderIssue = {
			kind: "missing-transition",
			effectType: transitionType,
			...(transitionId ? { effectId: transitionId } : {}),
			...(elementId ? { clipId: elementId } : {}),
			message: `Active layer transition «${transitionType}» is unavailable`,
		};
		recordIssue(context, issue);
		if (context.strict) {
			throw new IncompleteRenderError(issue.message, [issue]);
		}
		return null;
	}
	// The shader's clock runs with its progress (time = progress × length), so the cut is its middle in both.
	const duration = end - start;
	const progress = layerTransitionProgress({ start, end, cut }, context.time);
	const time = effectTimeFor({
		renderer: context.renderer,
		localTicks: progress * duration,
		durationTicks: duration,
	});
	const passes: EffectPass[] = [
		{
			shader: definition.type,
			uniforms: {
				u_time: time.time,
				u_progress: progress,
				u_frame: time.frame,
				u_params: (definition.pack?.(transitionParams) ?? [0]).slice(0, 32),
			},
		},
	];
	attachPassGroupOwner(passes, {
		effectType: transitionType,
		...(transitionId ? { effectId: transitionId } : {}),
		...(elementId ? { clipId: elementId } : {}),
	});
	return { passes };
}
