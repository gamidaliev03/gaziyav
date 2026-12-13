import type { FrameRate } from "opencut-wasm";
import { BASE_TIMELINE_PIXELS_PER_SECOND } from "@/timeline/scale";
import { frameRateToFloat } from "@/fps/utils";

/**
 * frame intervals for labels - starts at 2 so there's always at least
 * one tick between labels even at max zoom.
 * pattern: 2, 3, 5, 10, 15 (matches CapCut)
 */
const LABEL_FRAME_INTERVALS = [2, 3, 5, 10, 15] as const;

/**
 * frame intervals for ticks - can go down to 1 for max granularity.
 */
const TICK_FRAME_INTERVALS = [1, 2, 3, 5, 10, 15] as const;

/**
 * second intervals for when we're zoomed out past frame-level detail.
 */
const SECOND_MULTIPLIERS = [
	1, 2, 3, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600,
] as const;

/**
 * minimum pixel spacing between labels to keep them readable
 */
const MIN_LABEL_SPACING_PX = 120;

/**
 * minimum pixel spacing between ticks. much denser than labels.
 */
const MIN_TICK_SPACING_PX = 18;

export interface RulerConfig {
	/** time interval in seconds between each label */
	labelIntervalSeconds: number;
	/** time interval in seconds between each tick */
	tickIntervalSeconds: number;
}

/** Build an evenly subdivided ruler, from a frame close-up to an hours-long overview. */
export function getRulerConfig({
	zoomLevel,
	fps,
}: {
	zoomLevel: number;
	fps: FrameRate;
}): RulerConfig {
	const measuredFps = frameRateToFloat(fps);
	const fpsFloat = Number.isFinite(measuredFps) && measuredFps > 0 ? measuredFps : 30;
	const safeZoom = Number.isFinite(zoomLevel) && zoomLevel > 0 ? zoomLevel : 1;
	const pixelsPerSecond = BASE_TIMELINE_PIXELS_PER_SECOND * safeZoom;
	const pixelsPerFrame = pixelsPerSecond / fpsFloat;

	const labelIntervalSeconds = labelSpacing({ pixelsPerFrame, pixelsPerSecond, fps: fpsFloat });

	// Count subdivisions in frames, then divide the actual label span. At 29.97 fps six groups
	// of 15 frames take 3.003 s. Repeating those intervals missed every label on a 3 s ruler.
	const labelFrames = Math.round(labelIntervalSeconds * fpsFloat);
	for (const frames of TICK_FRAME_INTERVALS) {
		if (labelFrames % frames !== 0) continue;
		const tickIntervalSeconds = labelIntervalSeconds / (labelFrames / frames);
		if (tickIntervalSeconds * pixelsPerSecond >= MIN_TICK_SPACING_PX) {
			return { labelIntervalSeconds, tickIntervalSeconds };
		}
	}

	for (const seconds of SECOND_MULTIPLIERS) {
		if (labelIntervalSeconds % seconds === 0 && seconds * pixelsPerSecond >= MIN_TICK_SPACING_PX) {
			return { labelIntervalSeconds, tickIntervalSeconds: seconds };
		}
	}

	return { labelIntervalSeconds, tickIntervalSeconds: labelIntervalSeconds };
}

function labelSpacing({
	pixelsPerFrame,
	pixelsPerSecond,
	fps,
}: {
	pixelsPerFrame: number;
	pixelsPerSecond: number;
	fps: number;
}): number {
	for (const frames of LABEL_FRAME_INTERVALS) {
		if (pixelsPerFrame * frames >= MIN_LABEL_SPACING_PX) return frames / fps;
	}
	for (const seconds of SECOND_MULTIPLIERS) {
		if (pixelsPerSecond * seconds >= MIN_LABEL_SPACING_PX) return seconds;
	}
	// A narrow phone can fit several hours. Keep whole-hour spacing instead of falling back to 60 s.
	return 3600 * Math.ceil(MIN_LABEL_SPACING_PX / (3600 * pixelsPerSecond));
}

/** Classify existing ticks in time space. A midpoint is drawn only where a tick already lands. */
export function getRulerTickKind({
	time,
	labelIntervalSeconds,
}: {
	time: number;
	labelIntervalSeconds: number;
}): "label" | "midpoint" | "minor" {
	const epsilon = 0.0001;
	const remainder = time % labelIntervalSeconds;
	if (remainder < epsilon || remainder > labelIntervalSeconds - epsilon) return "label";
	return Math.abs(remainder - labelIntervalSeconds / 2) < epsilon ? "midpoint" : "minor";
}

/**
 * formats a ruler tick label.
 *
 * - on second boundaries: "MM:SS" (e.g., "00:00", "01:30")
 * - between seconds: "Xf" (e.g., "5f", "15f")
 */
export function formatRulerLabel({
	timeInSeconds,
	fps,
}: {
	timeInSeconds: number;
	fps: FrameRate;
}): string {
	const measuredFps = frameRateToFloat(fps);
	const fpsFloat = Number.isFinite(measuredFps) && measuredFps > 0 ? measuredFps : 30;
	if (isSecondBoundary({ timeInSeconds, fps: fpsFloat })) {
		return formatTimestamp({ timeInSeconds });
	}

	const frameWithinSecond = getFrameWithinSecond({ timeInSeconds, fps: fpsFloat });
	return `${frameWithinSecond}f`;
}

/**
 * checks if a time falls on a second boundary. At NTSC rates a whole second is not a whole number of frames
 * (30 frames at 29.97 are 1.001 s), so the tolerance is half a frame: the label on that frame says 00:01.
 */
function isSecondBoundary({
	timeInSeconds,
	fps,
}: {
	timeInSeconds: number;
	fps: number;
}): boolean {
	const epsilon = Number.isFinite(fps) && fps > 0 ? Math.min(0.01, 0.5 / fps) : 0.0001;
	const remainder = timeInSeconds % 1;
	return remainder < epsilon || remainder > 1 - epsilon;
}

/**
 * gets the frame number within the current second.
 */
function getFrameWithinSecond({
	timeInSeconds,
	fps,
}: {
	timeInSeconds: number;
	fps: number;
}): number {
	const fractionalPart = timeInSeconds % 1;
	const maxFrame = Math.max(0, Math.ceil(fps) - 1);
	// Rounding a fraction near the next second used to print one frame too many («30f» at 29.97, «24f» at 23.976).
	const frame = Math.floor(fractionalPart * fps + 1e-6);
	return Math.min(maxFrame, Math.max(0, frame));
}

/**
 * formats a timestamp as MM:SS or H:MM:SS when >= 1 hour.
 */
function formatTimestamp({ timeInSeconds }: { timeInSeconds: number }): string {
	const totalSeconds = Math.round(timeInSeconds);
	const hours = Math.floor(totalSeconds / 3600);
	const minutes = Math.floor((totalSeconds % 3600) / 60);
	const seconds = totalSeconds % 60;

	const mm = minutes.toString().padStart(2, "0");
	const ss = seconds.toString().padStart(2, "0");

	if (hours > 0) {
		return `${hours}:${mm}:${ss}`;
	}

	return `${mm}:${ss}`;
}
