// Extend clip: which models it offers and the lengths each allows (pure: unit tested).
import type { PointModel } from "@/cloud/client";

export interface ExtendModel extends PointModel {
	/** It continues a video: it gets the clip's tail, not one frame. */
	continues: boolean;
	lengths: number[];
}

const fieldOf = (m: PointModel, ...roles: string[]) =>
	m.fields?.find((f) => roles.includes(f.role));

/** The lengths (whole seconds) a model allows: its schema's list or range, kie.ai's listed lengths, else 5 s. */
export function modelLengths(
	m: Pick<PointModel, "fields" | "limits">,
): number[] {
	const f = m.fields?.find((x) => x.role === "duration");
	if (f?.options?.length) {
		const list = [
			...new Set(
				f.options.map(Number).filter((n) => Number.isFinite(n) && n > 0),
			),
		].sort((a, b) => a - b);
		if (list.length) return list;
	}
	if (f && (f.min !== undefined || f.max !== undefined)) {
		const lo = Math.max(1, Math.ceil(f.min ?? 1));
		const hi = Math.max(
			lo,
			Math.min(Math.floor(f.max ?? Math.max(lo, 10)), lo + 29),
		);
		return Array.from({ length: hi - lo + 1 }, (_, i) => lo + i);
	}
	const listed = m.limits?.supported_durations_seconds?.filter((n) => n > 0);
	if (listed?.length) return [...new Set(listed)].sort((a, b) => a - b);
	return [5];
}

/** Where the length starts: 5 s when allowed, else the nearest allowed. */
export function startLength(lengths: number[], wanted = 5): number {
	if (!lengths.length) return wanted;
	return lengths.reduce((a, b) =>
		Math.abs(b - wanted) < Math.abs(a - wanted) ? b : a,
	);
}

const byPrice = (a: PointModel, b: PointModel) =>
	(a.usd && a.usd > 0 ? a.usd : Number.POSITIVE_INFINITY) -
	(b.usd && b.usd > 0 ? b.usd : Number.POSITIVE_INFINITY);

/**
 * The models Extend offers: the catalog's video models that continue a clip (only when there is a video clip to give
 * them, and only WaveSpeed's that take a video), then its image-to-video models; each group cheapest first.
 */
export function extendRows(
	image: PointModel[],
	extend: PointModel[],
	withClip: boolean,
): ExtendModel[] {
	const continuing = withClip
		? extend.filter(
				(m) =>
					m.api !== "kie" &&
					m.mode === "extend" &&
					!!fieldOf(m, "video", "videos"),
			)
		: [];
	const fromFrame = image
		.filter((m) => m.mode === undefined || m.mode === "image")
		.filter((m) => !m.fields || !!fieldOf(m, "image", "images"));
	return [
		...[...continuing]
			.sort(byPrice)
			.map((m) => ({ ...m, continues: true, lengths: modelLengths(m) })),
		...[...fromFrame]
			.sort(byPrice)
			.map((m) => ({ ...m, continues: false, lengths: modelLengths(m) })),
	];
}
