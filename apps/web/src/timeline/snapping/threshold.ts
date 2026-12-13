import { BASE_TIMELINE_PIXELS_PER_SECOND } from "@/timeline/scale";
import { TICKS_PER_SECOND } from "@/wasm";

export const DEFAULT_TIMELINE_SNAP_THRESHOLD_PX = 10;

export function getTimelineSnapThresholdInTicks({
	zoomLevel,
	snapThresholdPx = DEFAULT_TIMELINE_SNAP_THRESHOLD_PX,
}: {
	zoomLevel: number;
	snapThresholdPx?: number;
}): number {
	if (
		!Number.isFinite(zoomLevel) ||
		zoomLevel <= 0 ||
		!Number.isFinite(snapThresholdPx) ||
		snapThresholdPx <= 0
	) {
		return 0;
	}
	const pixelsPerSecond = BASE_TIMELINE_PIXELS_PER_SECOND * zoomLevel;
	return Math.round((snapThresholdPx / pixelsPerSecond) * TICKS_PER_SECOND);
}
