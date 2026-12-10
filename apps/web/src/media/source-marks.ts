import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { MediaAsset } from "@/media/types";
import { stillDuration } from "@/timeline/creation";
import { buildElementFromMedia } from "@/timeline/element-utils";
import { cutToVideoEnd, SONG_SECONDS } from "@/library/client";
import type { CreateTimelineElement, SceneTracks } from "@/timeline";
import { type MediaTime, mediaTime, mediaTimeFromSeconds, TICKS_PER_SECOND } from "@/wasm";
import { floatToFrameRate } from "@/fps/utils";
import type { FrameRate } from "opencut-wasm";

/**
 * Source In/Out marks per media item (pro-editor style): I / O in the source preview mark a
 * range of the clip; double-click, Insert or drag then put only that range on the timeline.
 * Remembered per media item (seconds in the source file). The stored Out is the edge after the Out frame (the frame on
 * screen when O is pressed belongs to the range, as in Premiere / Final Cut): the monitor adds that frame on O.
 */
export interface SourceMarks {
	in?: number;
	out?: number;
}

interface SourceMarksState {
	marks: Record<string, SourceMarks>;
	setIn: (args: { id: string; seconds: number }) => void;
	setOut: (args: { id: string; seconds: number }) => void;
	setMarks: (args: { id: string; marks: SourceMarks | undefined }) => void;
	clearIn: (args: { id: string }) => void;
	clearOut: (args: { id: string }) => void;
	clear: (args: { id: string }) => void;
}

const MIN_RANGE = 0.001; // a range of one frame is a range (Out is inclusive)

function pad2(value: number): string {
	return String(Math.max(0, Math.floor(value))).padStart(2, "0");
}

function pad3(value: number): string {
	return String(Math.max(0, Math.floor(value))).padStart(3, "0");
}

export const useSourceMarks = create<SourceMarksState>()(
	persist(
		(set) => ({
			marks: {},
			setIn: ({ id, seconds }) =>
				set((state) => {
					const prev = state.marks[id] ?? {};
					const out = prev.out !== undefined && prev.out <= seconds + MIN_RANGE ? undefined : prev.out;
					return { marks: { ...state.marks, [id]: { in: Math.max(0, seconds), out } } };
				}),
			setOut: ({ id, seconds }) =>
				set((state) => {
					const prev = state.marks[id] ?? {};
					const inPoint = prev.in !== undefined && prev.in >= seconds - MIN_RANGE ? undefined : prev.in;
					return { marks: { ...state.marks, [id]: { in: inPoint, out: Math.max(0, seconds) } } };
				}),
			setMarks: ({ id, marks }) =>
				set((state) => {
					if (!marks || (marks.in === undefined && marks.out === undefined)) {
						const { [id]: _removed, ...rest } = state.marks;
						return { marks: rest };
					}
					const nextIn = marks.in !== undefined ? Math.max(0, marks.in) : undefined;
					const nextOut = marks.out !== undefined ? Math.max(0, marks.out) : undefined;
					if (nextIn !== undefined && nextOut !== undefined && nextOut <= nextIn + MIN_RANGE / 2) {
						return state;
					}
					return {
						marks: {
							...state.marks,
							[id]: {
								...(nextIn !== undefined ? { in: nextIn } : {}),
								...(nextOut !== undefined ? { out: nextOut } : {}),
							},
						},
					};
				}),
			clearIn: ({ id }) =>
				set((state) => {
					const out = state.marks[id]?.out;
					if (out === undefined) {
						const { [id]: _removed, ...rest } = state.marks;
						return { marks: rest };
					}
					return { marks: { ...state.marks, [id]: { out } } };
				}),
			clearOut: ({ id }) =>
				set((state) => {
					const inPoint = state.marks[id]?.in;
					if (inPoint === undefined) {
						const { [id]: _removed, ...rest } = state.marks;
						return { marks: rest };
					}
					return { marks: { ...state.marks, [id]: { in: inPoint } } };
				}),
			clear: ({ id }) =>
				set((state) => {
					const { [id]: _removed, ...rest } = state.marks;
					return { marks: rest };
				}),
		}),
		{ name: "studio-source-marks", version: 1 },
	),
);

/** Resolves the exact rational frame rate of a video source asset, or null for non-video media. */
export function resolveSourceFrameRate(
	asset: Pick<MediaAsset, "type" | "fps"> | null | undefined,
): FrameRate | null {
	if (!asset || asset.type !== "video") return null;
	const fpsValue = asset.fps && Number.isFinite(asset.fps) && asset.fps > 0 ? asset.fps : 30;
	return floatToFrameRate(fpsValue);
}

/** Converts source seconds to a 0-based integer source frame index at `fps`. */
export function secondsToSourceFrame(seconds: number, fps: FrameRate): number {
	return Math.max(0, Math.floor((Math.max(0, seconds) * fps.numerator) / fps.denominator + 0.01));
}

/** Converts an integer source frame index to exact rational seconds at `fps`. */
export function sourceFrameToSeconds(frame: number, fps: FrameRate): number {
	return (Math.max(0, Math.round(frame)) * fps.denominator) / fps.numerator;
}

/** Total whole frames in a video clip of length `duration` seconds at `fps`. */
export function totalSourceFrames(duration: number, fps: FrameRate): number {
	if (!Number.isFinite(duration) || duration <= 0) return 0;
	return Math.max(1, Math.floor((duration * fps.numerator) / fps.denominator + 0.01));
}

/** Exact frame-aligned In point (seconds) for marking In at `currentSeconds`. */
export function computeMarkInSeconds(
	asset: Pick<MediaAsset, "type" | "fps" | "duration">,
	currentSeconds: number,
): number {
	const rate = resolveSourceFrameRate(asset);
	if (!rate) {
		const maxDur = asset.duration && asset.duration > 0 ? asset.duration : Infinity;
		return Math.max(0, Math.min(maxDur, currentSeconds));
	}
	const maxFrames =
		asset.duration && asset.duration > 0 ? totalSourceFrames(asset.duration, rate) : Infinity;
	const lastValidFrame = Number.isFinite(maxFrames) ? Math.max(0, maxFrames - 1) : Infinity;
	const frame = Math.min(lastValidFrame, secondsToSourceFrame(currentSeconds, rate));
	return sourceFrameToSeconds(frame, rate);
}

/** Exact frame-aligned exclusive Out boundary (seconds) for marking Out on the frame shown at `currentSeconds`. */
export function computeMarkOutSeconds(
	asset: Pick<MediaAsset, "type" | "fps" | "duration">,
	currentSeconds: number,
): number {
	const rate = resolveSourceFrameRate(asset);
	if (!rate) {
		const maxDur = asset.duration && asset.duration > 0 ? asset.duration : Infinity;
		return Math.max(MIN_RANGE, Math.min(maxDur, currentSeconds));
	}
	const maxFrames =
		asset.duration && asset.duration > 0 ? totalSourceFrames(asset.duration, rate) : Infinity;
	const lastValidFrame = Number.isFinite(maxFrames) ? Math.max(0, maxFrames - 1) : Infinity;
	const frame = Math.min(lastValidFrame, secondsToSourceFrame(currentSeconds, rate));
	const exclusiveOut = sourceFrameToSeconds(frame + 1, rate);
	return asset.duration && asset.duration > 0 ? Math.min(asset.duration, exclusiveOut) : exclusiveOut;
}

/** Seeks to the inclusive Out frame itself (one frame before the stored exclusive Out boundary). */
export function computeGotoOutSeconds(
	asset: Pick<MediaAsset, "type" | "fps" | "duration">,
	storedOutSeconds: number,
): number {
	const rate = resolveSourceFrameRate(asset);
	if (!rate) {
		return Math.max(0, storedOutSeconds - MIN_RANGE);
	}
	const exclusiveFrame = Math.max(1, secondsToSourceFrame(storedOutSeconds, rate));
	return sourceFrameToSeconds(exclusiveFrame - 1, rate);
}

/** The marked range of a media item in seconds, or null when nothing (useful) is marked. */
export function markedRange({
	asset,
	marks,
}: {
	asset: Pick<MediaAsset, "id" | "type" | "duration" | "fps">;
	marks?: SourceMarks;
}): { start: number; end: number } | null {
	if (asset.type === "image" || !asset.duration) return null;
	const m = marks ?? useSourceMarks.getState().marks[asset.id];
	if (!m || (m.in === undefined && m.out === undefined)) return null;
	const start = Math.min(Math.max(0, m.in ?? 0), asset.duration);
	const end = Math.min(asset.duration, Math.max(start, m.out ?? asset.duration));
	if (end - start < MIN_RANGE) return null;
	const bothExplicit = m.in !== undefined && m.out !== undefined;
	if (!bothExplicit && start <= 0.001 && end >= asset.duration - 0.001) return null;
	return { start, end };
}

export interface SourceMarkedFrameBounds {
	start: number;
	end: number;
	lastValidTime: number;
	inFrame?: number;
	outExclusiveFrame?: number;
	lastValidFrame?: number;
	frameCount?: number;
}

/** Resolves exact frame-accurate `[In, Out)` selection bounds for playback and duration display (EDIT-10, EDIT-11). */
export function resolveMarkedFrameBounds({
	asset,
	marks,
}: {
	asset: Pick<MediaAsset, "id" | "type" | "duration" | "fps">;
	marks?: SourceMarks;
}): SourceMarkedFrameBounds | null {
	const range = markedRange({ asset, marks });
	if (!range) return null;
	const rate = resolveSourceFrameRate(asset);
	if (!rate) {
		return {
			start: range.start,
			end: range.end,
			lastValidTime: Math.max(range.start, range.end - MIN_RANGE),
		};
	}
	const inFrame = secondsToSourceFrame(range.start, rate);
	const outExclusiveFrame = Math.max(inFrame + 1, secondsToSourceFrame(range.end, rate));
	const lastValidFrame = outExclusiveFrame - 1;
	const start = sourceFrameToSeconds(inFrame, rate);
	const end =
		asset.duration && asset.duration > 0
			? Math.min(asset.duration, sourceFrameToSeconds(outExclusiveFrame, rate))
			: sourceFrameToSeconds(outExclusiveFrame, rate);
	return {
		start,
		end,
		lastValidTime: sourceFrameToSeconds(lastValidFrame, rate),
		inFrame,
		outExclusiveFrame,
		lastValidFrame,
		frameCount: outExclusiveFrame - inFrame,
	};
}

export function isDropFrameEligible(fps: FrameRate): boolean {
	return fps.denominator === 1001 && (fps.numerator === 30_000 || fps.numerator === 60_000);
}

/**
 * Formats an integer video source frame position as `HH:MM:SS:FF` (or `HH:MM:SS;FF` when
 * `dropFrame` is explicitly enabled on a 29.97 / 59.94 NTSC rate) with zero 60-second remainder bugs (EDIT-10).
 */
export function formatSourceVideoTimecode({
	frame,
	fps,
	dropFrame = false,
}: {
	frame: number;
	fps: FrameRate;
	dropFrame?: boolean;
}): string {
	const safeFrame = Math.max(0, Math.round(Number.isFinite(frame) ? frame : 0));
	const nominal = Math.max(1, Math.round(fps.numerator / fps.denominator));

	if (dropFrame && isDropFrameEligible(fps)) {
		const dropFrames = nominal === 60 ? 4 : 2;
		const framesPerHour = nominal * 3600;
		const framesPer24Hours = framesPerHour * 24;
		const framesPer10Minutes = nominal * 600 - dropFrames * 9;
		const framesPerMinute = nominal * 60 - dropFrames;

		const clamped = safeFrame % framesPer24Hours;
		const d = Math.floor(clamped / framesPer10Minutes);
		const m = clamped % framesPer10Minutes;
		const adjusted =
			clamped +
			dropFrames * 9 * d +
			(m >= dropFrames ? dropFrames * Math.floor((m - dropFrames) / framesPerMinute) : 0);

		const ff = adjusted % nominal;
		const ss = Math.floor(adjusted / nominal) % 60;
		const mm = Math.floor(adjusted / (nominal * 60)) % 60;
		const hh = Math.floor(adjusted / framesPerHour) % 24;
		return `${pad2(hh)}:${pad2(mm)}:${pad2(ss)};${pad2(ff)}`;
	}

	const ff = safeFrame % nominal;
	const totalSeconds = Math.floor(safeFrame / nominal);
	const ss = totalSeconds % 60;
	const mm = Math.floor(totalSeconds / 60) % 60;
	const hh = Math.floor(totalSeconds / 3600);
	return `${pad2(hh)}:${pad2(mm)}:${pad2(ss)}:${pad2(ff)}`;
}

/**
 * Formats audio time as `HH:MM:SS.mmm` by rounding total milliseconds BEFORE decomposing units,
 * preventing any `0:60.0` or `00:00:60.000` carry defects (EDIT-10).
 */
export function formatSourceAudioTime(seconds: number): string {
	const safeSeconds = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
	const totalMs = Math.round(safeSeconds * 1000);
	const ms = totalMs % 1000;
	const totalSeconds = Math.floor(totalMs / 1000);
	const ss = totalSeconds % 60;
	const mm = Math.floor(totalSeconds / 60) % 60;
	const hh = Math.floor(totalSeconds / 3600);
	return `${pad2(hh)}:${pad2(mm)}:${pad2(ss)}.${pad3(ms)}`;
}

export function formatSourcePosition({
	seconds,
	asset,
	dropFrame = false,
}: {
	seconds: number;
	asset: Pick<MediaAsset, "type" | "fps">;
	dropFrame?: boolean;
}): string {
	const rate = resolveSourceFrameRate(asset);
	if (rate) {
		return formatSourceVideoTimecode({
			frame: secondsToSourceFrame(seconds, rate),
			fps: rate,
			dropFrame,
		});
	}
	return formatSourceAudioTime(seconds);
}

export function formatSourceTotalDuration({
	duration,
	asset,
	dropFrame = false,
}: {
	duration: number;
	asset: Pick<MediaAsset, "type" | "fps">;
	dropFrame?: boolean;
}): string {
	const rate = resolveSourceFrameRate(asset);
	if (rate) {
		const frames = duration > 0 ? totalSourceFrames(duration, rate) : 0;
		return formatSourceVideoTimecode({
			frame: frames,
			fps: rate,
			dropFrame,
		});
	}
	return formatSourceAudioTime(duration);
}

export function formatSourceMarkedDuration({
	asset,
	range,
	translate,
	dropFrame = false,
}: {
	asset: Pick<MediaAsset, "id" | "type" | "fps" | "duration">;
	range: { start: number; end: number };
	translate?: (key: string, vars?: Record<string, string | number>) => string;
	dropFrame?: boolean;
}): { label: string; accessibleLabel: string; frameCount?: number } {
	const tr =
		translate ??
		((key: string, vars?: Record<string, string | number>) => {
			if (!vars) return key;
			return key.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? `{${k}}`));
		});

	const rate = resolveSourceFrameRate(asset);
	if (rate) {
		const inFrame = secondsToSourceFrame(range.start, rate);
		const outExclusiveFrame = Math.max(inFrame + 1, secondsToSourceFrame(range.end, rate));
		const frameCount = outExclusiveFrame - inFrame;
		if (frameCount === 1) {
			const oneFrame = tr("1 frame");
			return { label: oneFrame, accessibleLabel: oneFrame, frameCount: 1 };
		}
		const tc = formatSourceVideoTimecode({ frame: frameCount, fps: rate, dropFrame });
		return {
			label: tc,
			accessibleLabel: tr("{n} frames ({timecode})", { n: frameCount, timecode: tc }),
			frameCount,
		};
	}

	const durationSec = Math.max(MIN_RANGE, range.end - range.start);
	const audioTc = formatSourceAudioTime(durationSec);
	return {
		label: audioTc,
		accessibleLabel: audioTc,
	};
}

/** Slides a marked `[start, end)` range by `deltaSeconds`, clamping to `[0, duration]` and quantizing video to source frames (EDIT-13). */
export function slideSourceRange({
	originRange,
	deltaSeconds,
	duration,
	asset,
}: {
	originRange: { start: number; end: number };
	deltaSeconds: number;
	duration: number;
	asset: Pick<MediaAsset, "type" | "fps">;
}): { start: number; end: number } {
	const safeDuration = Math.max(0, duration);
	const rate = resolveSourceFrameRate(asset);
	if (rate && safeDuration > 0) {
		const inFrame = secondsToSourceFrame(originRange.start, rate);
		const outExclusiveFrame = Math.max(inFrame + 1, secondsToSourceFrame(originRange.end, rate));
		const spanFrames = outExclusiveFrame - inFrame;
		const totalFrames = totalSourceFrames(safeDuration, rate);
		const deltaFrames = Math.round((deltaSeconds * rate.numerator) / rate.denominator);
		const maxStartFrame = Math.max(0, totalFrames - spanFrames);
		const nextStartFrame = Math.max(0, Math.min(maxStartFrame, inFrame + deltaFrames));
		const nextEndFrame = Math.min(totalFrames, nextStartFrame + spanFrames);
		return {
			start: sourceFrameToSeconds(nextStartFrame, rate),
			end: Math.min(safeDuration, sourceFrameToSeconds(nextEndFrame, rate)),
		};
	}

	const span = Math.max(MIN_RANGE, originRange.end - originRange.start);
	const maxStart = Math.max(0, safeDuration - span);
	const nextStart = Math.max(0, Math.min(maxStart, originRange.start + deltaSeconds));
	return {
		start: nextStart,
		end: Math.min(safeDuration, nextStart + span),
	};
}

/** Keyboard / handle adjustment of a single boundary (`in` or `out`) quantized to source frames (EDIT-13). */
export function adjustSourceBoundary({
	boundary,
	marks,
	targetSeconds,
	duration,
	asset,
}: {
	boundary: "in" | "out";
	marks: SourceMarks | undefined;
	targetSeconds: number;
	duration: number;
	asset: Pick<MediaAsset, "type" | "fps" | "duration">;
}): SourceMarks {
	const safeDuration = Math.max(0, duration);
	const rate = resolveSourceFrameRate(asset);

	if (rate && safeDuration > 0) {
		const totalFrames = totalSourceFrames(safeDuration, rate);
		const currentInFrame =
			marks?.in !== undefined ? secondsToSourceFrame(marks.in, rate) : 0;
		const currentOutExclusive =
			marks?.out !== undefined
				? Math.max(1, secondsToSourceFrame(marks.out, rate))
				: totalFrames;

		if (boundary === "in") {
			const maxInFrame =
				marks?.out !== undefined
					? Math.max(0, currentOutExclusive - 1)
					: Math.max(0, totalFrames - 1);
			const nextInFrame = Math.max(
				0,
				Math.min(maxInFrame, Math.round((Math.max(0, targetSeconds) * rate.numerator) / rate.denominator)),
			);
			return {
				in: sourceFrameToSeconds(nextInFrame, rate),
				...(marks?.out !== undefined ? { out: marks.out } : {}),
			};
		}

		const minOutExclusive = marks?.in !== undefined ? Math.min(totalFrames, currentInFrame + 1) : 1;
		const nextOutExclusive = Math.max(
			minOutExclusive,
			Math.min(
				totalFrames,
				Math.round((Math.max(0, targetSeconds) * rate.numerator) / rate.denominator),
			),
		);
		return {
			...(marks?.in !== undefined ? { in: marks.in } : {}),
			out: Math.min(safeDuration, sourceFrameToSeconds(nextOutExclusive, rate)),
		};
	}

	const clamped = Math.max(0, Math.min(safeDuration, targetSeconds));
	if (boundary === "in") {
		const maxIn = marks?.out !== undefined ? Math.max(0, marks.out - MIN_RANGE) : safeDuration;
		return {
			in: Math.min(clamped, maxIn),
			...(marks?.out !== undefined ? { out: marks.out } : {}),
		};
	}
	const minOut = marks?.in !== undefined ? Math.min(safeDuration, marks.in + MIN_RANGE) : MIN_RANGE;
	return {
		...(marks?.in !== undefined ? { in: marks.in } : {}),
		out: Math.max(clamped, minOut),
	};
}

/** A timeline element for the media item: only its marked range when one is set, else the whole clip. */
export function buildSourceRangeElement({
	asset,
	startTime,
}: {
	asset: MediaAsset;
	startTime: MediaTime;
}): CreateTimelineElement {
	const full = asset.duration != null ? mediaTimeFromSeconds({ seconds: asset.duration }) : stillDuration();
	const element = buildElementFromMedia({
		mediaId: asset.id,
		mediaType: asset.type,
		name: asset.name,
		duration: full,
		startTime,
	});
	const range = markedRange({ asset });
	if (!range || asset.duration == null || !("trimStart" in element)) return element;
	// On the file's own frames: I and O read the player's time, a hair off a frame — at 29.97 an In a tick before frame
	// 12 showed frame 11 first. The frame on screen when the key was pressed (pro-core, 09.11).
	const onFrame = sourceFrameTicks(asset);
	const startTicks = onFrame(range.start);
	const endTicks = Math.max(startTicks + 1, onFrame(range.end));
	const trimStart = mediaTime({ ticks: startTicks });
	const duration = mediaTime({ ticks: endTicks - startTicks });
	const trimEnd = mediaTime({ ticks: Math.max(0, full - endTicks) });
	return { ...element, duration, trimStart, trimEnd, sourceDuration: full } as CreateTimelineElement;
}

/**
 * Seconds of a file → ticks at the start of the file's frame they fall in (a video with a known rate), else as they are.
 * The player's time lands a few microseconds short of a frame it was stepped to (it keeps whole microseconds, and each
 * step adds to the last reading): a time within 1 % of a frame from the next one is that next frame.
 */
export function sourceFrameTicks(asset: Pick<MediaAsset, "type" | "fps">): (seconds: number) => number {
	const fps = asset.type === "video" && asset.fps && asset.fps > 0 ? floatToFrameRate(asset.fps) : null;
	if (!fps) return (seconds) => mediaTimeFromSeconds({ seconds });
	return (seconds) => {
		const frame = Math.floor((Math.max(0, seconds) * fps.numerator) / fps.denominator + 0.01);
		return Math.round((frame * fps.denominator * TICKS_PER_SECOND) / fps.numerator);
	};
}

/**
 * A media item as it lands on the timeline (drop, «+», drop on the player): the marked range, or the whole item — but an
 * imported song is cut to the end of the video like library music (a 3-minute track made a 15 s video 3 minutes long).
 */
export function buildLandingElement({
	asset,
	startTime,
	tracks,
}: {
	asset: MediaAsset;
	startTime: MediaTime;
	tracks: SceneTracks | undefined;
}): CreateTimelineElement {
	const element = buildSourceRangeElement({ asset, startTime });
	if (element.type !== "audio" || markedRange({ asset }) || (asset.duration ?? 0) < SONG_SECONDS) return element;
	return cutToVideoEnd(element, tracks);
}
