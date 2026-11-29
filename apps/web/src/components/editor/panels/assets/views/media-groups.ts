// is laid out under headings inside it — Video, Photos, Audio, then any other kind the project holds — and an item on
// its way (a download, a generation) stands in the group it will land in. Free of React and of the editor.

/** The kinds in the order their headings stand. */
export const KIND_ORDER = ["video", "image", "audio"] as const;

/** A kind's heading (English; drawn in the interface language). */
export const KIND_HEADING: Record<string, string> = { video: "Video", image: "Photos", audio: "Audio" };

export function kindHeading(kind: string): string {
	return KIND_HEADING[kind] ?? "Other";
}

export interface KindGroup<T> {
	kind: string;
	items: T[];
}

/**
 * The items under their kinds: Video, Photos, Audio, then the rest in the order met. Inside a group the items keep the
 * order they came in (the sort, or the search's ranking). Kinds with no items are not returned.
 */
export function groupByKind<T>(items: readonly T[], kindOf: (item: T) => string): KindGroup<T>[] {
	const byKind = new Map<string, T[]>();
	for (const item of items) {
		const kind = kindOf(item) || "other";
		const list = byKind.get(kind);
		if (list) list.push(item);
		else byKind.set(kind, [item]);
	}
	const groups: KindGroup<T>[] = [];
	for (const kind of KIND_ORDER) {
		const list = byKind.get(kind);
		if (list) groups.push({ kind, items: list });
	}
	for (const [kind, list] of byKind) if (!(KIND_ORDER as readonly string[]).includes(kind)) groups.push({ kind, items: list });
	return groups;
}

/**
 * The kinds of the assets and the items on their way, as one list of groups: `pendingKind` says where each pending
 * item will land. Each group holds its assets and its pending items apart (the panel orders the pending ones in).
 */
export function groupWithPending<A, P>(
	assets: readonly A[],
	pending: readonly P[],
	kindOf: (asset: A) => string,
	pendingKind: (item: P) => string,
): Array<{ kind: string; assets: A[]; pending: P[] }> {
	const tagged = [...assets.map((asset) => ({ asset, kind: kindOf(asset) })), ...pending.map((item) => ({ item, kind: pendingKind(item) }))];
	return groupByKind(tagged, (entry) => entry.kind).map(({ kind, items }) => ({
		kind,
		assets: items.flatMap((entry) => ("asset" in entry ? [entry.asset] : [])),
		pending: items.flatMap((entry) => ("item" in entry ? [entry.item] : [])),
	}));
}
