import type { AnyBaseNode } from "./nodes/base-node";
import { BlurBackgroundNode } from "./nodes/blur-background-node";
import { CompoundGroupNode } from "./nodes/compound-group-node";
import { EffectLayerNode } from "./nodes/effect-layer-node";
import { GraphicNode } from "./nodes/graphic-node";
import { ImageNode } from "./nodes/image-node";
import { LayerTransitionNode } from "./nodes/layer-transition-node";
import { RootNode } from "./nodes/root-node";
import { StickerNode } from "./nodes/sticker-node";
import { TextNode } from "./nodes/text-node";
import { TransitionNode } from "./nodes/transition-node";
import { VideoNode } from "./nodes/video-node";

/**
 * Normalizes a timeline tick value once to an integer tick before interval comparisons.
 * All Gaziyav frame boundaries (24, 25, 30, 60, 24000/1001, 30000/1001, 60000/1001)
 * are exact integers on the 120,000 ticks/s clock; rounding removes floating-point jitter.
 */
export function normalizeTick(time: number): number {
	return Number.isFinite(time) ? Math.round(time) : time;
}

/**
 * Half-open integer-tick interval membership: `time ∈ [start, start + duration)`.
 * Returns false when `duration <= 0`.
 */
export function isInHalfOpenInterval(time: number, start: number, duration: number): boolean {
	if (!Number.isFinite(duration) || duration <= 0) return false;
	const t = normalizeTick(time);
	const s = normalizeTick(start);
	const e = normalizeTick(start + duration);
	return e > s && t >= s && t < e;
}

/**
 * Half-open integer-tick interval membership: `time ∈ [start, end)`.
 */
export function isInHalfOpenBounds(time: number, start: number, end: number): boolean {
	const t = normalizeTick(time);
	const s = normalizeTick(start);
	const e = normalizeTick(end);
	return e > s && t >= s && t < e;
}

export interface IntervalEntry<T> {
	item: T;
	start: number;
	end: number;
	order: number;
}

interface TreeNode<T> {
	center: number;
	byStart: IntervalEntry<T>[];
	byEnd: IntervalEntry<T>[];
	left: TreeNode<T> | null;
	right: TreeNode<T> | null;
}

/**
 * Centered Interval Tree over half-open integer-tick intervals `[start, end)`.
 * Build: O(N log N). Point & range queries: O(log N + K), even with long spanning clips.
 */
export class IntervalTree<T> {
	private readonly root: TreeNode<T> | null;
	readonly size: number;
	lastVisitedCount = 0;

	constructor(entries: IntervalEntry<T>[]) {
		this.size = entries.length;
		this.root = buildTreeNode(entries);
	}

	/** Returns all entries containing `time` (i.e. `start <= time < end`), sorted by original `order`. */
	queryPoint(time: number): IntervalEntry<T>[] {
		const t = normalizeTick(time);
		const out: IntervalEntry<T>[] = [];
		let visited = 0;
		let cursor = this.root;
		while (cursor) {
			visited += 1;
			if (t < cursor.center) {
				for (let i = 0; i < cursor.byStart.length; i++) {
					const entry = cursor.byStart[i];
					visited += 1;
					if (entry.start > t) break;
					if (entry.end > t) out.push(entry);
				}
				cursor = cursor.left;
			} else {
				for (let i = 0; i < cursor.byEnd.length; i++) {
					const entry = cursor.byEnd[i];
					visited += 1;
					if (entry.end <= t) break;
					if (entry.start <= t) out.push(entry);
				}
				cursor = cursor.right;
			}
		}
		this.lastVisitedCount = visited;
		if (out.length > 1) out.sort((a, b) => a.order - b.order);
		return out;
	}

	/**
	 * Returns all entries whose `start` lies in `(afterExclusive, upToInclusive]` using O(log N + K)
	 * traversal (used for preroll lookahead).
	 */
	queryStartsInWindow(afterExclusive: number, upToInclusive: number): IntervalEntry<T>[] {
		const lo = normalizeTick(afterExclusive);
		const hi = normalizeTick(upToInclusive);
		if (hi <= lo) {
			this.lastVisitedCount = 0;
			return [];
		}
		const out: IntervalEntry<T>[] = [];
		let visited = 0;
		const stack: TreeNode<T>[] = this.root ? [this.root] : [];
		while (stack.length > 0) {
			const node = stack.pop()!;
			visited += 1;
			// Every interval in node.byStart has start <= node.center.
			// Find entries with start > lo && start <= hi via binary search on byStart.
			const list = node.byStart;
			if (list.length > 0 && list[0].start <= hi && list[list.length - 1].start > lo) {
				let l = 0;
				let r = list.length;
				while (l < r) {
					const m = (l + r) >>> 1;
					if (list[m].start <= lo) l = m + 1;
					else r = m;
				}
				for (let i = l; i < list.length; i++) {
					const entry = list[i];
					visited += 1;
					if (entry.start > hi) break;
					out.push(entry);
				}
			}
			// Left subtree contains intervals with end <= center (so start < center).
			if (node.left && lo < node.center) {
				stack.push(node.left);
			}
			// Right subtree contains intervals with start > center.
			if (node.right && hi > node.center) {
				stack.push(node.right);
			}
		}
		this.lastVisitedCount = visited;
		if (out.length > 1) out.sort((a, b) => a.order - b.order);
		return out;
	}
}

function buildTreeNode<T>(entries: IntervalEntry<T>[]): TreeNode<T> | null {
	if (entries.length === 0) return null;
	if (entries.length <= 4) {
		const byStart = entries.slice().sort((a, b) => a.start - b.start);
		const byEnd = entries.slice().sort((a, b) => b.end - a.end);
		const center = byStart[byStart.length >>> 1].start;
		return { center, byStart, byEnd, left: null, right: null };
	}

	const points = new Array<number>(entries.length);
	for (let i = 0; i < entries.length; i++) {
		points[i] = entries[i].start + Math.floor((entries[i].end - entries[i].start) / 2);
	}
	points.sort((a, b) => a - b);
	const center = points[points.length >>> 1];

	const leftEntries: IntervalEntry<T>[] = [];
	const rightEntries: IntervalEntry<T>[] = [];
	const crossing: IntervalEntry<T>[] = [];
	for (let i = 0; i < entries.length; i++) {
		const entry = entries[i];
		if (entry.end <= center) {
			leftEntries.push(entry);
		} else if (entry.start > center) {
			rightEntries.push(entry);
		} else {
			crossing.push(entry);
		}
	}

	const byStart = crossing.slice().sort((a, b) => a.start - b.start);
	const byEnd = crossing.slice().sort((a, b) => b.end - a.end);
	return {
		center,
		byStart,
		byEnd,
		left: buildTreeNode(leftEntries),
		right: buildTreeNode(rightEntries),
	};
}

/** Computes the active half-open span `[start, end)` of a render tree node, or `null` if always active. */
export function nodeIntervalBounds(node: AnyBaseNode): { start: number; end: number } | null {
	if (
		node instanceof VideoNode ||
		node instanceof ImageNode ||
		node instanceof StickerNode ||
		node instanceof GraphicNode ||
		node instanceof BlurBackgroundNode ||
		node instanceof EffectLayerNode
	) {
		const start = normalizeTick(node.params.timeOffset);
		const end = normalizeTick(node.params.timeOffset + node.params.duration);
		return { start, end };
	}
	if (node instanceof TextNode) {
		const start = normalizeTick(node.params.startTime);
		const end = normalizeTick(node.params.startTime + node.params.duration);
		return { start, end };
	}
	if (node instanceof TransitionNode) {
		const start = normalizeTick(node.params.start);
		const end = normalizeTick(node.params.start + node.params.duration);
		return { start, end };
	}
	if (node instanceof CompoundGroupNode) {
		const el = node.params.compound;
		let minStart = normalizeTick(el.startTime);
		let maxEnd = normalizeTick(el.startTime + el.duration);
		for (const child of node.children) {
			const childBounds = nodeIntervalBounds(child);
			if (!childBounds) return null;
			if (childBounds.start < minStart) minStart = childBounds.start;
			if (childBounds.end > maxEnd) maxEnd = childBounds.end;
		}
		return { start: minStart, end: maxEnd };
	}
	// ColorNode, LayerTransitionNode (wraps its live subtree outside its own transition window), RootNode, etc.
	return null;
}

export interface IndexedChild {
	node: AnyBaseNode;
	index: number;
}

export class SceneRootIndex {
	readonly version: number;
	readonly childCount: number;
	readonly buildTimeMs: number;
	private readonly alwaysActive: IndexedChild[];
	private readonly tree: IntervalTree<IndexedChild>;
	private previousActive = new Set<AnyBaseNode>();
	lastActiveEntries: IndexedChild[] | null = null;
	lastVisitedCount = 0;

	constructor(root: RootNode) {
		const t0 = performance.now();
		this.version = root.structureVersion;
		this.childCount = root.children.length;
		const alwaysActive: IndexedChild[] = [];
		const timed: IntervalEntry<IndexedChild>[] = [];

		for (let index = 0; index < root.children.length; index++) {
			const node = root.children[index];
			const bounds = nodeIntervalBounds(node);
			if (!bounds) {
				alwaysActive.push({ node, index });
			} else if (bounds.end > bounds.start) {
				timed.push({ item: { node, index }, start: bounds.start, end: bounds.end, order: index });
			}
		}

		this.alwaysActive = alwaysActive;
		this.tree = new IntervalTree(timed);
		this.buildTimeMs = performance.now() - t0;
	}

	/** Returns active children at `time` in original index order, plus exited nodes to clear. */
	selectAt(time: number): { active: IndexedChild[]; exited: AnyBaseNode[] } {
		const hits = this.tree.queryPoint(time);
		this.lastVisitedCount = this.alwaysActive.length + this.tree.lastVisitedCount;

		let active: IndexedChild[];
		if (this.alwaysActive.length === 0) {
			active = hits.map((entry) => entry.item);
		} else if (hits.length === 0) {
			active = this.alwaysActive.slice();
		} else {
			active = [...this.alwaysActive, ...hits.map((entry) => entry.item)].sort((a, b) => a.index - b.index);
		}

		const nextActiveSet = new Set<AnyBaseNode>();
		for (let i = 0; i < active.length; i++) {
			nextActiveSet.add(active[i].node);
		}
		const exited: AnyBaseNode[] = [];
		for (const prev of this.previousActive) {
			if (!nextActiveSet.has(prev)) exited.push(prev);
		}
		this.previousActive = nextActiveSet;
		this.lastActiveEntries = active;
		return { active, exited };
	}

	clearTracked(): void {
		for (const prev of this.previousActive) {
			clearResolvedSubtree(prev);
		}
		this.previousActive.clear();
		this.lastActiveEntries = null;
	}
}

export function clearResolvedSubtree(node: AnyBaseNode): void {
	node.resolved = null;
	if (node instanceof RootNode) {
		const cached = rootIndexCache.get(node);
		if (cached) {
			cached.clearTracked();
			return;
		}
	}
	for (const child of node.children) {
		clearResolvedSubtree(child);
	}
}

const rootIndexCache = new WeakMap<RootNode, SceneRootIndex>();

export function getSceneRootIndex(root: RootNode): SceneRootIndex {
	const cached = rootIndexCache.get(root);
	if (cached && cached.version === root.structureVersion && cached.childCount === root.children.length) {
		return cached;
	}
	const built = new SceneRootIndex(root);
	rootIndexCache.set(root, built);
	return built;
}

interface LayerTransitionVideoBranches {
	node: LayerTransitionNode;
	live: VideoIntervalIndex;
	sideA: VideoIntervalIndex | null;
	sideB: VideoIntervalIndex | null;
}

/**
 * Time-indexed video node lookup for preroll that respects LayerTransitionNode branches
 * and queries only active and imminent intervals in O(log N + K).
 */
export class VideoIntervalIndex {
	readonly version: number;
	readonly childCount: number;
	readonly buildTimeMs: number;
	private readonly tree: IntervalTree<VideoNode>;
	private readonly layerTransitions: LayerTransitionVideoBranches[];
	lastVisitedCandidates = 0;

	constructor(root: AnyBaseNode) {
		const t0 = performance.now();
		this.version = root.structureVersion;
		this.childCount = root.children.length;
		const entries: IntervalEntry<VideoNode>[] = [];
		const layerTransitions: LayerTransitionVideoBranches[] = [];
		let order = 0;

		const collect = (node: AnyBaseNode) => {
			if (node instanceof VideoNode) {
				const start = normalizeTick(node.params.timeOffset);
				const end = normalizeTick(node.params.timeOffset + node.params.duration);
				if (end > start) {
					entries.push({ item: node, start, end, order: order++ });
				}
				return;
			}
			if (node instanceof LayerTransitionNode) {
				const [live, sideA, sideB] = node.children;
				layerTransitions.push({
					node,
					live: live ? new VideoIntervalIndex(live) : new VideoIntervalIndex(new RootNode({ duration: 0 })),
					sideA: sideA ? new VideoIntervalIndex(sideA) : null,
					sideB: sideB ? new VideoIntervalIndex(sideB) : null,
				});
				return;
			}
			for (const child of node.children) collect(child);
		};
		collect(root);

		this.tree = new IntervalTree(entries);
		this.layerTransitions = layerTransitions;
		this.buildTimeMs = performance.now() - t0;
	}

	queryActive(time: number, out: VideoNode[] = []): VideoNode[] {
		const hits = this.tree.queryPoint(time);
		let visited = this.tree.lastVisitedCount;
		for (let i = 0; i < hits.length; i++) out.push(hits[i].item);

		for (const lt of this.layerTransitions) {
			const { start, end } = lt.node.params;
			const inWindow = isInHalfOpenBounds(time, start, end);
			if (inWindow && lt.node.params.mode === "pair" && lt.sideA && lt.sideB) {
				lt.sideA.queryActive(time, out);
				lt.sideB.queryActive(time, out);
				visited += lt.sideA.lastVisitedCandidates + lt.sideB.lastVisitedCandidates;
			} else {
				lt.live.queryActive(time, out);
				visited += lt.live.lastVisitedCandidates;
			}
		}
		this.lastVisitedCandidates = visited;
		return out;
	}

	queryUpcoming(time: number, lookaheadTicks: number, out: VideoNode[] = []): VideoNode[] {
		const t = normalizeTick(time);
		const hi = normalizeTick(time + lookaheadTicks);
		const hits = this.tree.queryStartsInWindow(t, hi);
		let visited = this.tree.lastVisitedCount;
		for (let i = 0; i < hits.length; i++) out.push(hits[i].item);

		for (const lt of this.layerTransitions) {
			const { start, end } = lt.node.params;
			const overlapsWindow = normalizeTick(end) > t && normalizeTick(start) <= hi;
			if (overlapsWindow && lt.node.params.mode === "pair" && lt.sideA && lt.sideB) {
				lt.sideA.queryUpcoming(time, lookaheadTicks, out);
				lt.sideB.queryUpcoming(time, lookaheadTicks, out);
				visited += lt.sideA.lastVisitedCandidates + lt.sideB.lastVisitedCandidates;
			}
			// Also include live branch clips outside the transition window (or all live clips if not pair).
			if (!isInHalfOpenBounds(time, start, end) || lt.node.params.mode !== "pair" || normalizeTick(end) <= hi) {
				lt.live.queryUpcoming(time, lookaheadTicks, out);
				visited += lt.live.lastVisitedCandidates;
			}
		}
		this.lastVisitedCandidates = visited;
		return out;
	}
}

const videoIndexCache = new WeakMap<AnyBaseNode, VideoIntervalIndex>();

export function getVideoIntervalIndex(root: AnyBaseNode): VideoIntervalIndex {
	const cached = videoIndexCache.get(root);
	if (cached && cached.version === root.structureVersion && cached.childCount === root.children.length) {
		return cached;
	}
	const built = new VideoIntervalIndex(root);
	videoIndexCache.set(root, built);
	return built;
}
