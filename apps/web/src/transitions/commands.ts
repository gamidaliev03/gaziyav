import { create } from "zustand";
import { toast } from "sonner";
import { t } from "@/i18n";
import { EditorCore } from "@/core";
import { TracksSnapshotCommand } from "@/commands/timeline";
import type { SceneTracks, TimelineElement, VideoTrack } from "@/timeline";
import { generateUUID } from "@/utils/id";
import { addMediaTime } from "@/wasm";
import { warmShader } from "@/services/renderer/compositor/pipeline-warmup";
import { wasmCompositor } from "@/services/renderer/compositor/wasm-compositor";
import { TICKS_PER_SECOND } from "@/wasm";
import { DEFAULT_TRANSITION_PARAMS, getTransitionDefinition } from "./definitions";
import type { TimelineTransition } from "./types";
import { previewTransitionEdit, type TransitionEdit } from "./edit-session";

/** Clips closer than this (ticks) count as touching. */
const ADJACENT_TOLERANCE = TICKS_PER_SECOND / 50;
export { MAX_TRANSITION_SECONDS, MIN_TRANSITION_SECONDS } from "./limits";
import { MAX_TRANSITION_SECONDS, MIN_TRANSITION_SECONDS } from "./limits";

export interface CutRef {
	trackId: string;
	fromElementId: string;
	toElementId: string;
}

export interface CutInfo extends CutRef {
	locked?: boolean;
	time: number;
	from: TimelineElement;
	to: TimelineElement;
	transition: TimelineTransition | null;
}

/** The cut the user clicked on the timeline (Transitions tab acts on it). */
export const useSelectedCut = create<{
	cut: CutRef | null;
	setCut: (cut: CutRef | null) => void;
}>((set, get) => {
	let stopWatching: (() => void) | undefined;
	return {
		cut: null,
		setCut: (cut) => {
			stopWatching?.();
			stopWatching = undefined;
			if (cut) {
				const editor = EditorCore.getInstance();
				const snapshot = () => ({
					projectId: editor.project.getActiveOrNull()?.metadata.id ?? null,
					sessionRevision: editor.project.getSessionRevision(),
					sceneId: editor.scenes.getActiveSceneOrNull()?.id ?? null,
					activationRevision: editor.scenes.getActivationRevision(),
				});
				const owner = snapshot();
				const clearIfContextChanged = () => {
					const next = snapshot();
					// CutRefs are timeline-local: even equal clip IDs on another timeline must not turn
					// a previous pick into a Delete/Copy target. Ordinary edits in the same scene keep it.
					if (
						EditorCore.peekInstance() !== editor ||
						next.projectId !== owner.projectId ||
						next.sessionRevision !== owner.sessionRevision ||
						next.sceneId !== owner.sceneId ||
						// Restore can replace the active timeline without changing its saved IDs or session.
						next.activationRevision !== owner.activationRevision
					) get().setCut(null);
				};
				const stopProject = editor.project.subscribe(clearIfContextChanged);
				const stopScenes = editor.scenes.subscribe(clearIfContextChanged);
				// CapCut: picking a clip releases a transition. Subscribe to this pick's actual editor.
				const stopSelection = editor.selection.subscribe(() => {
					if (editor.selection.getSelectedElements().length > 0) get().setCut(null);
				});
				stopWatching = () => { stopProject(); stopScenes(); stopSelection(); };
			}
			set({ cut });
		},
	};
});

function getTracks(): SceneTracks | null {
	return EditorCore.getInstance().scenes.getActiveSceneOrNull()?.tracks ?? null;
}

function videoTracks(tracks: SceneTracks): VideoTrack[] {
	return [tracks.main, ...tracks.overlay.filter((t): t is VideoTrack => t.type === "video")];
}

export function getTransitions(track: VideoTrack): TimelineTransition[] {
	return (track as VideoTrack & { transitions?: TimelineTransition[] }).transitions ?? [];
}

/** Every cut (two touching clips) of a video track, in time order. */
export function listTrackCuts(track: VideoTrack): CutInfo[] {
	const elements = track.elements.slice().sort((a, b) => a.startTime - b.startTime);
	const transitions = getTransitions(track);
	const cuts: CutInfo[] = [];
	for (let i = 0; i + 1 < elements.length; i++) {
		const from = elements[i];
		const to = elements[i + 1];
		if (Math.abs(from.startTime + from.duration - to.startTime) > ADJACENT_TOLERANCE) continue;
		cuts.push({
			trackId: track.id,
			...(track.locked ? { locked: true } : {}),
			fromElementId: from.id,
			toElementId: to.id,
			time: to.startTime,
			from,
			to,
			transition:
				transitions.find((t) => t.fromElementId === from.id && t.toElementId === to.id) ?? null,
		});
	}
	return cuts;
}

export function findCut(cut: CutRef, tracks: SceneTracks | null = getTracks()): CutInfo | null {
	if (!tracks) return null;
	const track = videoTracks(tracks).find((t) => t.id === cut.trackId);
	if (!track) return null;
	return (
		listTrackCuts(track).find(
			(c) => c.fromElementId === cut.fromElementId && c.toElementId === cut.toElementId,
		) ?? null
	);
}

/** Cut nearest to `time` — main track first, then other video tracks. */
export function findNearestCut(time: number): CutInfo | null {
	const tracks = getTracks();
	if (!tracks) return null;
	let best: CutInfo | null = null;
	for (const track of videoTracks(tracks)) {
		for (const cut of listTrackCuts(track)) {
			if (!best || Math.abs(cut.time - time) < Math.abs(best.time - time)) best = cut;
		}
		if (best && track === tracks.main) break;
	}
	return best;
}

function withTrackTransitions(
	tracks: SceneTracks,
	trackId: string,
	update: (list: TimelineTransition[]) => TimelineTransition[],
): SceneTracks {
	const patch = (track: VideoTrack): VideoTrack =>
		({ ...track, transitions: update(getTransitions(track)) }) as VideoTrack;
	if (tracks.main.id === trackId) return { ...tracks, main: patch(tracks.main) };
	return {
		...tracks,
		overlay: tracks.overlay.map((t) => (t.id === trackId && t.type === "video" ? patch(t) : t)),
	};
}

function commit(before: SceneTracks, after: SceneTracks) {
	EditorCore.getInstance().command.execute({
		command: new TracksSnapshotCommand({ before, after }),
	});
}

/** Applies (or replaces) a transition on a cut. One ⌘Z. */
export function applyTransition({ cut, type }: { cut: CutRef; type: string }): boolean {
	// Starts its compile now (the player shows the plain cut until it is ready, never a frozen frame).
	warmShader(type, wasmCompositor.getOwnerDevice());
	const tracks = getTracks();
	const definition = getTransitionDefinition(type);
	const info = findCut(cut);
	if (!tracks || !definition || !info || !acceptsTransition(info, true)) return false;
	const existing = info.transition;
	// Never longer than the two clips allow: on short clips the default length ran past them (fuzz, 03.11).
	const duration = clampTransitionTicks(existing?.duration ?? Math.round(definition.defaultDuration * TICKS_PER_SECOND), info);
	const next: TimelineTransition = {
		id: existing?.id ?? generateUUID(),
		type,
		fromElementId: cut.fromElementId,
		toElementId: cut.toElementId,
		duration,
		params: existing?.type === type ? existing.params : DEFAULT_TRANSITION_PARAMS(definition),
	};
	const after = withTrackTransitions(tracks, cut.trackId, (list) => [
		...list.filter((t) => !(t.fromElementId === cut.fromElementId && t.toElementId === cut.toElementId)),
		next,
	]);
	commit(tracks, after);
	return true;
}

/** The source of a clip as it is read on the timeline: its media, and the ranges its two halves would join back on. */
const mediaOf = (element: TimelineElement): string => (element as TimelineElement & { mediaId?: string }).mediaId ?? "";
const plainClip = (element: TimelineElement): boolean =>
	!(element as TimelineElement & { retime?: unknown }).retime &&
	!(element.animations && Object.values(element.animations).some(Boolean)) &&
	!(Array.isArray((element as TimelineElement & { beats?: unknown[] }).beats) && ((element as TimelineElement & { beats?: unknown[] }).beats?.length ?? 0) > 0);

/** A join replaces the right clip. Keep edits to either half when their settings no longer agree. */
function joinedParams(from: TimelineElement, to: TimelineElement): TimelineElement["params"] | null {
	const a = from.params ?? {};
	const b = to.params ?? {};
	if (Number(a.fadeOut) > 0 || Number(b.fadeIn) > 0 || (a["anim.out"] && a["anim.out"] !== "none") || (b["anim.in"] && b["anim.in"] !== "none")) return null;
	const edges = ["fadeIn", "fadeOut", "anim.in", "anim.out"];
	for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
		if (!edges.includes(key) && a[key] !== b[key] && JSON.stringify(a[key]) !== JSON.stringify(b[key])) return null;
	}
	const result = { ...a };
	for (const key of ["fadeOut", "anim.out"]) {
		if (b[key] === undefined) delete result[key];
		else result[key] = b[key];
	}
	return result;
}

const splitFields = new Set(["id", "startTime", "duration", "trimStart", "trimEnd", "params", "animations", "beats"]);

/** Split halves initially share effects, masks, audio, trackers and other clip settings. */
function sameClipSettings(from: TimelineElement, to: TimelineElement): boolean {
	const left = Object.entries(from);
	const right = new Map(Object.entries(to));
	for (const [key, value] of left) {
		if (!splitFields.has(key) && value !== right.get(key) && JSON.stringify(value) !== JSON.stringify(right.get(key))) return false;
		right.delete(key);
	}
	return [...right].every(([key, value]) => splitFields.has(key) || value === undefined);
}

/** Close enough, in ticks: a split rounds one point and derives both halves from it, so the halves are exact; a
 *  trimmed-back edge may be a tick off. */
const SAME_SOURCE_TICKS = 2;

/**
 * Whether the cut is two halves of ONE clip cut in two (a split), so ⌫ can put the clip back together: the same media,
 * the right half exactly where the left one ends in the source, and nothing else hanging on the right half (a clip with
 * speed, animations or beats is left alone: joining it would silently drop them).
 */
export function canJoinCut(info: CutInfo | null | undefined): boolean {
	if (!info || info.locked || info.transition) return false;
	const { from, to } = info;
	if (from.type !== to.type || !mediaOf(from) || mediaOf(from) !== mediaOf(to)) return false;
	if (!plainClip(from) || !plainClip(to)) return false;
	if (from.startTime + from.duration !== to.startTime) return false;
	// The left half ends in the source where the right one starts, and both end at the same place (split-elements.ts).
	const leftEnds = addMediaTime({ a: from.trimStart, b: from.duration });
	if (Math.abs(leftEnds - to.trimStart) > SAME_SOURCE_TICKS) return false;
	const rightEnds = addMediaTime({ a: to.trimEnd, b: to.duration });
	if (Math.abs(rightEnds - from.trimEnd) > SAME_SOURCE_TICKS) return false;
	if (!sameClipSettings(from, to) || !joinedParams(from, to)) return false;
	// Nothing may still point at the right half: a transition on its far cut would be orphaned by the join.
	const tracks = getTracks();
	const track = tracks ? videoTracks(tracks).find((t) => t.id === info.trackId) : undefined;
	if (!track) return false;
	return !getTransitions(track).some((t) => t.fromElementId === to.id || t.toElementId === to.id);
}

/** Puts a cut clip back together: the left half takes the right one's length and source end, the right one goes. One ⌘Z
 *  brings the cut back (the whole scene is the undo step, as every other cut command). */
export function joinCut(cut: CutRef): boolean {
	const info = findCut(cut);
	const tracks = getTracks();
	if (!tracks || !info || !canJoinCut(info)) return false;
	const merged: TimelineElement = {
		...info.from,
		params: joinedParams(info.from, info.to)!,
		duration: addMediaTime({ a: info.from.duration, b: info.to.duration }),
		trimEnd: info.to.trimEnd,
	};
	const patchTrack = <T extends { id: string; elements: TimelineElement[] }>(track: T): T =>
		track.id === cut.trackId
			? { ...track, elements: track.elements.filter((e) => e.id !== info.to.id).map((e) => (e.id === info.from.id ? merged : e)) }
			: track;
	const after = {
		...tracks,
		main: patchTrack(tracks.main),
		overlay: tracks.overlay.map((t) => (t.type === "video" ? patchTrack(t) : t)),
		audio: tracks.audio.map((t) => patchTrack(t)),
	} as SceneTracks;
	commit(tracks, after);
	return true;
}

export function removeTransition(cut: CutRef): void {
	const tracks = getTracks();
	if (!tracks || videoTracks(tracks).some((track) => track.id === cut.trackId && track.locked)) return;
	const after = withTrackTransitions(tracks, cut.trackId, (list) =>
		list.filter((t) => !(t.fromElementId === cut.fromElementId && t.toElementId === cut.toElementId)),
	);
	commit(tracks, after);
}

const sameCut = (a: CutRef, b: CutRef) => a.trackId === b.trackId && a.fromElementId === b.fromElementId && a.toElementId === b.toElementId;

/**
 * A transition dragged from one cut to another: it leaves the first and lands on the second with its type, options
 * and length (clamped to what the new clips allow), in one undo step. Nothing changes when both are the same cut.
 */
export function moveTransition({ from, to }: { from: CutRef; to: CutRef }): boolean {
	const tracks = getTracks();
	const source = findCut(from);
	const target = findCut(to);
	if (!tracks || !source?.transition || !target || sameCut(from, to)) return false;
	if (!acceptsTransition(source, true) || !acceptsTransition(target, true)) return false;
	const moved: TimelineTransition = {
		...source.transition,
		fromElementId: to.fromElementId,
		toElementId: to.toElementId,
		duration: clampTransitionTicks(source.transition.duration, target),
	};
	const without = withTrackTransitions(tracks, from.trackId, (list) =>
		list.filter((t) => !(t.fromElementId === from.fromElementId && t.toElementId === from.toElementId)),
	);
	const after = withTrackTransitions(without, to.trackId, (list) => [
		...list.filter((t) => !(t.fromElementId === to.fromElementId && t.toElementId === to.toElementId)),
		moved,
	]);
	commit(tracks, after);
	return true;
}

/** A render-only patch to a cut during its own gesture. */
export function previewTransitionPatch(cut: CutRef, patch: Partial<Pick<TimelineTransition, "duration" | "params">>, edit: TransitionEdit | null): void {
	const read = (tracks: SceneTracks) => findCut(cut, tracks)?.transition;
	previewTransitionEdit(edit, read, (tracks) => {
		const info = findCut(cut, tracks);
		if (!info?.transition || info.locked) return tracks;
		const next = { ...info.transition, ...patch };
		if (JSON.stringify(next) === JSON.stringify(info.transition)) return tracks;
		return withTrackTransitions(tracks, cut.trackId, (list) => list.map((t) =>
			t.id === info.transition!.id ? next : t,
		));
	});
}

export function transitionDurationLimit(info: CutInfo): number {
	return Math.min(MAX_TRANSITION_SECONDS * TICKS_PER_SECOND, info.from.duration, info.to.duration);
}

/** A target that cannot retain the transition must leave the source and history alone. */
export function acceptsTransition(info: CutInfo, explain = false): boolean {
	if (info.locked) {
		if (explain) toast.info(t("The track is locked: unlock it to edit its clips"));
		return false;
	}
	if (transitionDurationLimit(info) < MIN_TRANSITION_SECONDS * TICKS_PER_SECOND) {
		if (explain) toast.info(t("Both clips need at least {seconds} s for a transition.", { seconds: MIN_TRANSITION_SECONDS }));
		return false;
	}
	return true;
}

export function clampTransitionTicks(ticks: number, info: CutInfo): number {
	const max = transitionDurationLimit(info);
	return Math.round(Math.max(MIN_TRANSITION_SECONDS * TICKS_PER_SECOND, Math.min(max, ticks)));
}
