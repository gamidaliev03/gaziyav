import type {
	AnimationPath,
	ElementAnimations,
} from "@/animation/types";
import type { TimelineElement, TimelineTrack } from "@/timeline";
import { getElementKeyframes } from "@/animation";
import { KEYFRAME_LANE_HEIGHT_PX } from "./layout";
import { getExtraLanes, useKeyframeLanesStore } from "@/timeline/keyframes/lanes-store";

export interface ExpandedRow {
	propertyPath: AnimationPath;
	label: string;
}

interface PropertyGroupDefinition {
	matchesPath: (path: AnimationPath) => boolean;
}

const PROPERTY_GROUPS: PropertyGroupDefinition[] = [
	{ matchesPath: (path) => path.startsWith("transform.") || path === "opacity" },
	{ matchesPath: (path) => path === "volume" || path === "color" },
	{ matchesPath: (path) => path.startsWith("background.") },
	{ matchesPath: (path) => path.startsWith("params.") },
	{ matchesPath: (path) => path.startsWith("effects.") },
];

const PROPERTY_LABELS: Partial<Record<string, string>> = {
	"transform.positionX": "Position X",
	"transform.positionY": "Position Y",
	"transform.scaleX": "Scale X",
	"transform.scaleY": "Scale Y",
	"transform.rotate": "Rotation",
	opacity: "Opacity",
	volume: "Volume",
	color: "Color",
	"background.color": "BG Color",
	"background.paddingX": "BG Pad X",
	"background.paddingY": "BG Pad Y",
	"background.offsetX": "BG Offset X",
	"background.offsetY": "BG Offset Y",
	"background.cornerRadius": "Corner Radius",
	pan: "Pan",
};

export function getPropertyLabel(path: AnimationPath): string {
	if (PROPERTY_LABELS[path]) return PROPERTY_LABELS[path];
	if (path.startsWith("params.")) return path.slice("params.".length);
	if (path.startsWith("effects.")) {
		const parts = path.split(".");
		return parts[parts.length - 1];
	}
	return path;
}

/**
 * The lanes of an open clip: one per animated parameter (in the groups' order), then the lanes added with «+» that
 * have no key yet (timeline/keyframes/lanes-store).
 */
export function getExpandedRows({
	animations,
	elementId,
}: {
	animations: ElementAnimations | undefined;
	elementId?: string;
}): ExpandedRow[] {
	const keyframes = getElementKeyframes({ animations });
	const propertyPaths = [...new Set(keyframes.map((kf) => kf.propertyPath))];
	const extra = elementId ? getExtraLanes(elementId) : [];
	if (propertyPaths.length === 0 && extra.length === 0) return [];

	const rows: ExpandedRow[] = [];

	// a lane added with «+» keeps its place when it gets its first key (it jumped above the others under the pointer)
	for (const group of PROPERTY_GROUPS) {
		const groupPaths = propertyPaths.filter((path) =>
			group.matchesPath(path) && !extra.includes(path),
		);
		for (const path of groupPaths) {
			rows.push({ propertyPath: path, label: getPropertyLabel(path) });
		}
	}
	// an animated parameter of no group (the pan) still gets its lane
	for (const path of propertyPaths) {
		if (!extra.includes(path) && !rows.some((row) => row.propertyPath === path)) rows.push({ propertyPath: path, label: getPropertyLabel(path) });
	}
	for (const path of extra) {
		if (!rows.some((row) => row.propertyPath === path)) rows.push({ propertyPath: path, label: getPropertyLabel(path) });
	}

	return rows;
}

/** An open clip's lanes and the «+» row under them, each KEYFRAME_LANE_HEIGHT_PX. */
export function getExpansionHeight({ rows }: { rows: ExpandedRow[] }): number {
	return (rows.length + 1) * KEYFRAME_LANE_HEIGHT_PX;
}

type ExtraLanesMap = Record<string, AnimationPath[]>;

const expansionHeightCache = new WeakMap<
	ReadonlySet<string>,
	WeakMap<ExtraLanesMap, WeakMap<readonly TimelineElement[], number>>
>();

const expandedRowsCache = new WeakMap<
	ReadonlySet<string>,
	WeakMap<ExtraLanesMap, WeakMap<readonly TimelineElement[], ExpandedRow[]>>
>();

function getElementCache<V>(
	root: WeakMap<
		ReadonlySet<string>,
		WeakMap<ExtraLanesMap, WeakMap<readonly TimelineElement[], V>>
	>,
	expandedElementIds: ReadonlySet<string>,
	extraLanes: ExtraLanesMap,
): WeakMap<readonly TimelineElement[], V> {
	let byExtra = root.get(expandedElementIds);
	if (!byExtra) {
		byExtra = new WeakMap();
		root.set(expandedElementIds, byExtra);
	}
	let byElements = byExtra.get(extraLanes);
	if (!byElements) {
		byElements = new WeakMap();
		byExtra.set(extraLanes, byElements);
	}
	return byElements;
}

export function computeTrackExpansionHeight({
	track,
	expandedElementIds,
	extraLanes,
}: {
	track: TimelineTrack;
	expandedElementIds: ReadonlySet<string>;
	extraLanes?: ExtraLanesMap;
}): number {
	if (expandedElementIds.size === 0 || track.elements.length === 0) return 0;

	const resolvedExtraLanes = extraLanes ?? useKeyframeLanesStore.getState().extra;
	const byElements = getElementCache(
		expansionHeightCache,
		expandedElementIds,
		resolvedExtraLanes,
	);
	const cached = byElements.get(track.elements);
	if (cached !== undefined) return cached;

	let maxHeight = 0;
	for (const element of track.elements) {
		if (!expandedElementIds.has(element.id)) continue;
		const rows = getExpandedRows({ animations: element.animations, elementId: element.id });
		maxHeight = Math.max(maxHeight, getExpansionHeight({ rows }));
	}
	byElements.set(track.elements, maxHeight);
	return maxHeight;
}

export function getTrackExpandedRows({
	track,
	expandedElementIds,
	extraLanes,
}: {
	track: TimelineTrack;
	expandedElementIds: ReadonlySet<string>;
	extraLanes?: ExtraLanesMap;
}): ExpandedRow[] {
	if (expandedElementIds.size === 0 || track.elements.length === 0) return [];

	const resolvedExtraLanes = extraLanes ?? useKeyframeLanesStore.getState().extra;
	const byElements = getElementCache(
		expandedRowsCache,
		expandedElementIds,
		resolvedExtraLanes,
	);
	const cached = byElements.get(track.elements);
	if (cached !== undefined) return cached;

	let maxHeight = 0;
	let maxRows: ExpandedRow[] = [];

	for (const element of track.elements) {
		if (!expandedElementIds.has(element.id)) continue;
		const rows = getExpandedRows({ animations: element.animations, elementId: element.id });
		const height = getExpansionHeight({ rows });
		if (height > maxHeight) {
			maxHeight = height;
			maxRows = rows;
		}
	}

	byElements.set(track.elements, maxRows);
	return maxRows;
}
