// Atomic multi-layer template placement (DATA-10): resolves and validates every layer against one
// consistent (project, scene, canvas, timeline revision) snapshot BEFORE mutating anything, then
// commits a single isolated TracksSnapshotCommand synchronously — zero global-undo loops, zero
// orphaned layers on rejection or conflict.
import { TracksSnapshotCommand } from "@/commands/timeline/tracks-snapshot";
import { EditorCore } from "@/core";
import { graphicsRegistry, registerDefaultGraphics } from "@/graphics";
import { MOGRAPH_BY_KIND } from "@/montage/mograph";
import { mographElement } from "@/montage/mograph-insert";
import { buildPresetElement } from "@/text/insert-preset";
import { TEXT_PRESETS } from "@/text/presets";
import type { CreateTimelineElement, ElementRef, SceneTracks, TimelineElement } from "@/timeline";
import { DEFAULT_NEW_ELEMENT_DURATION } from "@/timeline/creation";
import { endOnFrame } from "@/timeline/frame-grid";
import { applyPlacement, resolveTrackPlacement } from "@/timeline/placement";
import { lockedTracksChanged } from "@/timeline/track-lock";
import { generateUUID } from "@/utils/id";
import { mediaTime, roundMediaTime, TICKS_PER_SECOND } from "@/wasm";
import { layerParams, placeTemplate, type Template } from "./catalog";
import { presetSeconds } from "./cover";

export type ApplyTemplateResult =
	| { applied: true; inserted: ElementRef[] }
	| { applied: false; reason: "no-project" | "empty" | "build-failed" | "conflict" | "placement-denied" | "locked" };

export interface ApplyTemplateOptions {
	editor?: EditorCore;
	/** Injectable font loader for deterministic testing. */
	fontLoader?: (family: string) => Promise<unknown>;
	/** Optional placement override for testing denied placements. */
	resolvePlacement?: typeof resolveTrackPlacement;
}

let latestActivation = 0;

function materializeElement(
	raw: CreateTimelineElement,
	fps: { numerator: number; denominator: number } | undefined,
): TimelineElement {
	const built = {
		...raw,
		id: generateUUID(),
		startTime: raw.startTime,
		trimStart: raw.trimStart ?? 0,
		trimEnd: raw.trimEnd ?? 0,
		duration: raw.duration ?? DEFAULT_NEW_ELEMENT_DURATION,
	} as TimelineElement;
	return fps ? endOnFrame(built, fps) : built;
}

function validateLayer(element: CreateTimelineElement): boolean {
	if (!Number.isFinite(element.startTime) || element.startTime < 0) return false;
	const dur = element.duration ?? DEFAULT_NEW_ELEMENT_DURATION;
	if (!Number.isFinite(dur) || dur <= 0) return false;
	if (element.type === "graphic") {
		registerDefaultGraphics();
		if (!element.definitionId || !graphicsRegistry.has(element.definitionId)) return false;
	}
	if (element.type === "text" && !element.params?.content) return false;
	return true;
}

/** Every layer of the template onto the timeline, each at its moment of the video; one atomic ⌘Z step. */
export async function applyTemplate(
	template: Template,
	options: ApplyTemplateOptions = {},
): Promise<ApplyTemplateResult> {
	const editor = options.editor ?? EditorCore.getInstance();
	const project = editor.project.getActiveOrNull();
	const scene = editor.scenes.getActiveSceneOrNull();
	if (!project || !scene) return { applied: false, reason: "no-project" };

	const activationId = ++latestActivation;
	const projectId = project.metadata.id;
	const sceneId = scene.id;
	const canvasWidth = project.settings.canvasSize.width;
	const canvasHeight = project.settings.canvasSize.height;
	const fps = project.settings.fps;
	const beforeTracks = scene.tracks;
	const beforeRevision = editor.command.getRevision();
	const videoSeconds = editor.timeline.getTotalDuration() / TICKS_PER_SECOND;
	const playheadSeconds = editor.playback.getCurrentTime() / TICKS_PER_SECOND;

	// Phase 1: Resolve and build all layers asynchronously before mutating any editor state.
	const planned: CreateTimelineElement[] = [];
	try {
		for (const { part, start, dur } of placeTemplate(template, videoSeconds, presetSeconds)) {
			if ("mg" in part) {
				const kind = MOGRAPH_BY_KIND.get(part.mg);
				if (!kind || start == null) continue;
				const element = mographElement(kind, start);
				element.params = layerParams(template, part);
				if (dur != null) element.duration = mediaTime({ ticks: Math.round(dur * TICKS_PER_SECOND) });
				if (!validateLayer(element)) return { applied: false, reason: "build-failed" };
				planned.push(element);
				continue;
			}
			const preset = TEXT_PRESETS.find((p) => p.id === part.text);
			if (!preset) continue;
			const { element } = await buildPresetElement({
				editor,
				preset,
				canvasHeight,
				totalSeconds: videoSeconds,
				playheadSeconds,
				...(options.fontLoader ? { fontLoader: options.fontLoader } : {}),
				...(start != null ? { at: start } : {}),
				...(part.content ? { content: part.content } : {}),
			});
			if (!validateLayer(element)) return { applied: false, reason: "build-failed" };
			planned.push(element);
		}
	} catch (error) {
		console.warn("[templates] failed to prepare template layers:", error);
		return { applied: false, reason: "build-failed" };
	}

	if (planned.length === 0) return { applied: false, reason: "empty" };

	// Phase 2: Re-verify project, scene, canvas, activation, and timeline revision before committing.
	const currentProject = editor.project.getActiveOrNull();
	const currentScene = editor.scenes.getActiveSceneOrNull();
	if (
		activationId !== latestActivation ||
		!currentProject ||
		currentProject.metadata.id !== projectId ||
		currentProject.settings.canvasSize.width !== canvasWidth ||
		currentProject.settings.canvasSize.height !== canvasHeight ||
		!currentScene ||
		currentScene.id !== sceneId ||
		currentScene.tracks !== beforeTracks ||
		editor.command.getRevision() !== beforeRevision
	) {
		return { applied: false, reason: "conflict" };
	}

	// Phase 3: Compute the complete target SceneTracks purely and verify track locks before publishing.
	const resolveFn = options.resolvePlacement ?? resolveTrackPlacement;
	let workingTracks: SceneTracks = beforeTracks;
	const inserted: ElementRef[] = [];

	for (const raw of planned) {
		const element = materializeElement(raw, fps);
		const placementResult = resolveFn({
			tracks: workingTracks,
			elementType: element.type,
			timeSpans: [{ startTime: element.startTime, duration: element.duration }],
			strategy: { type: "firstAvailable" },
		});
		if (!placementResult) {
			return { applied: false, reason: "placement-denied" };
		}
		const elementToPlace =
			placementResult.kind === "existingTrack" && placementResult.adjustedStartTime !== undefined
				? { ...element, startTime: roundMediaTime({ time: placementResult.adjustedStartTime }) }
				: element;
		const appliedPlacement = applyPlacement({
			tracks: workingTracks,
			placementResult,
			elements: [elementToPlace],
		});
		if (!appliedPlacement) {
			return { applied: false, reason: "placement-denied" };
		}
		workingTracks = appliedPlacement.updatedTracks;
		inserted.push({ trackId: appliedPlacement.targetTrackId, elementId: elementToPlace.id });
	}

	if (lockedTracksChanged(beforeTracks, workingTracks).length > 0) {
		return { applied: false, reason: "locked" };
	}
	if (workingTracks === beforeTracks) {
		return { applied: false, reason: "empty" };
	}

	// Phase 4: Commit all template layers synchronously in one isolated command (single ⌘Z entry).
	editor.command.execute({
		command: new TracksSnapshotCommand({
			before: beforeTracks,
			after: workingTracks,
			sceneId,
			selection: inserted,
		}),
	});
	return { applied: true, inserted };
}
