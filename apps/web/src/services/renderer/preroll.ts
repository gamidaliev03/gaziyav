import { pickSmoothProxy } from "@/motion/smooth";
import { TICKS_PER_SECOND } from "@/wasm";
import type { CanvasRenderer } from "./canvas-renderer";
import type { AnyBaseNode } from "./nodes/base-node";
import type { VideoNode } from "./nodes/video-node";
import { decoderKeyOf, videoSourceSeconds } from "./resolve";
import { getVideoIntervalIndex, normalizeTick } from "./scene-intervals";

/** How far ahead of the playhead a clip's decoder is opened. */
const PREROLL_LEAD_TICKS = TICKS_PER_SECOND;
const PREROLL_CHECK_INTERVAL_MS = 250;
let lastCheck = 0;

export interface PrerollMetrics {
	visitedCandidates: number;
	activeCount: number;
	upcomingCount: number;
	prerolledCount: number;
	indexBuildTimeMs: number;
}

let lastPrerollMetrics: PrerollMetrics = {
	visitedCandidates: 0,
	activeCount: 0,
	upcomingCount: 0,
	prerolledCount: 0,
	indexBuildTimeMs: 0,
};

export function getLastPrerollMetrics(): PrerollMetrics {
	return { ...lastPrerollMetrics };
}

function targetDecoderForNode(node: VideoNode, clipTime: number): { mediaId: string; file: File; time: number } {
	const sourceSeconds = videoSourceSeconds(node.params, clipTime);
	const proxy = pickSmoothProxy(node.params.proxies, node.params.retime, sourceSeconds);
	if (proxy) {
		return {
			mediaId: node.params.decoderKey ? `${node.params.decoderKey}~${proxy.mediaId}` : proxy.mediaId,
			file: proxy.file,
			time: Math.max(0, (sourceSeconds - proxy.a) * proxy.m),
		};
	}
	return {
		mediaId: decoderKeyOf(node.params),
		file: node.params.file,
		time: sourceSeconds,
	};
}

/**
 * During playback: when a video clip starts within the next second and its
 * decoder isn't on screen right now, open that decoder and decode the clip's first frame
 * ahead of the cut (a cold decoder at a cut froze playback for ~250 ms).
 *
 * Uses a per-scene interval index (O(log N + K)) instead of scanning every clip linearly,
 * prunes inactive LayerTransition branches, and also pre-rolls smooth-motion proxy decoders.
 */
export function prerollUpcomingClips({
	renderer,
	root,
	time,
	throttle = true,
	lookaheadTicks = PREROLL_LEAD_TICKS,
}: {
	renderer: CanvasRenderer;
	root: AnyBaseNode;
	time: number;
	/** During playback (a check per frame) it runs every 250 ms; where the playhead rests, every time. */
	throttle?: boolean;
	lookaheadTicks?: number;
}): void {
	const now = performance.now();
	if (throttle && now - lastCheck < PREROLL_CHECK_INTERVAL_MS) return;
	lastCheck = now;

	const t = normalizeTick(time);
	const index = getVideoIntervalIndex(root);
	const activeVideos = index.queryActive(t);
	const activeVisited = index.lastVisitedCandidates;

	const activeKeys = new Set<string>();
	for (const node of activeVideos) {
		const clipTime = t - node.params.timeOffset;
		const mainKey = decoderKeyOf(node.params);
		activeKeys.add(mainKey);
		if (node.params.proxies?.length) {
			const target = targetDecoderForNode(node, Math.max(0, clipTime));
			activeKeys.add(target.mediaId);
		}
	}

	const upcomingVideos = index.queryUpcoming(t, lookaheadTicks);
	const upcomingVisited = index.lastVisitedCandidates;

	// The earliest upcoming clip per idle decoder: two pre-rolls on one decoder would seek it back and forth.
	const upcoming = new Map<string, { start: number; target: { mediaId: string; file: File; time: number } }>();
	for (const node of upcomingVideos) {
		const target = targetDecoderForNode(node, 0);
		// A decoder playing now: pre-rolling would seek it away.
		if (activeKeys.has(target.mediaId)) continue;
		const seen = upcoming.get(target.mediaId);
		if (!seen || node.params.timeOffset < seen.start) {
			upcoming.set(target.mediaId, { start: node.params.timeOffset, target });
		}
	}

	for (const { target } of upcoming.values()) {
		renderer.videoCache.preroll(target);
	}

	lastPrerollMetrics = {
		visitedCandidates: activeVisited + upcomingVisited,
		activeCount: activeVideos.length,
		upcomingCount: upcomingVideos.length,
		prerolledCount: upcoming.size,
		indexBuildTimeMs: index.buildTimeMs,
	};
}
