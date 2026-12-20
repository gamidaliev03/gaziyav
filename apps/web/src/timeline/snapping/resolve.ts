import type { SnapPoint, SnapResult } from "./types";
import { SORTED_SNAP_POINTS } from "./build";
import type { MediaTime } from "@/wasm";

export function resolveTimelineSnap({
	targetTime,
	snapPoints,
	maxSnapDistance,
}: {
	targetTime: MediaTime;
	snapPoints: SnapPoint[];
	maxSnapDistance: number;
}): SnapResult {
	let closestSnapPoint: SnapPoint | null = null;
	let closestDistance = Infinity;

	if (SORTED_SNAP_POINTS.has(snapPoints) && snapPoints.length > 16) {
		// Binary search for the first snap point >= targetTime (O(log N) instead of O(N))
		let lo = 0;
		let hi = snapPoints.length;
		while (lo < hi) {
			const mid = (lo + hi) >>> 1;
			if (snapPoints[mid].time < targetTime) lo = mid + 1;
			else hi = mid;
		}
		for (let i = lo - 1; i >= 0; i--) {
			const distance = targetTime - snapPoints[i].time;
			if (distance > maxSnapDistance) break;
			if (distance < closestDistance) {
				closestDistance = distance;
				closestSnapPoint = snapPoints[i];
			}
		}
		for (let i = lo; i < snapPoints.length; i++) {
			const distance = snapPoints[i].time - targetTime;
			if (distance > maxSnapDistance) break;
			if (distance < closestDistance) {
				closestDistance = distance;
				closestSnapPoint = snapPoints[i];
			}
		}
	} else {
		for (const snapPoint of snapPoints) {
			const distance = Math.abs(targetTime - snapPoint.time);
			if (distance <= maxSnapDistance && distance < closestDistance) {
				closestDistance = distance;
				closestSnapPoint = snapPoint;
			}
		}
	}

	return {
		snappedTime: closestSnapPoint ? closestSnapPoint.time : targetTime,
		snapPoint: closestSnapPoint,
		snapDistance: closestDistance,
	};
}
