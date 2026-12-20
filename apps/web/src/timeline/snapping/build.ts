import type { SnapPoint, TimelineSnapPointSource } from "./types";

export const SORTED_SNAP_POINTS = new WeakSet<SnapPoint[]>();

export function buildTimelineSnapPoints({
	sources,
}: {
	sources: TimelineSnapPointSource[];
}): SnapPoint[] {
	const snapPoints: SnapPoint[] = [];

	for (const source of sources) {
		for (const snapPoint of source()) {
			snapPoints.push(snapPoint);
		}
	}

	if (snapPoints.length > 1) {
		snapPoints.sort((a, b) => a.time - b.time);
	}
	SORTED_SNAP_POINTS.add(snapPoints);
	return snapPoints;
}
