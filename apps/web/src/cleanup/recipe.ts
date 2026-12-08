import type { MediaAsset } from "@/media/types";
import type { NeuralAssetInfo } from "@/services/storage/types";
import type { CleanupMarks } from "./run";

type Params = NeuralAssetInfo["params"];

/** Map a frame back to the user's media, including cropped and reversed intermediates. */
function sourceClock(assets: readonly MediaAsset[], source: MediaAsset) {
	const byId = new Map(assets.map((asset) => [asset.id, asset]));
	const seen = new Set<string>();
	let current = source;
	let offset = 0;
	let direction = 1;
	while ((current.neural || current.motionProxy) && current.neural?.scope !== "media") {
		if (seen.has(current.id)) throw new Error("The source media chain contains a loop.");
		seen.add(current.id);
		const proxy = current.motionProxy;
		const link = current.neural;
		const parentId = link?.sourceId ?? proxy?.of;
		if (!parentId) throw new Error("The original media for CleanUp is missing.");
		if (proxy?.reverse) {
			direction = -direction;
			offset = proxy.b - offset;
		} else {
			offset += link?.offset ?? proxy?.a ?? 0;
		}
		const parent = byId.get(parentId);
		if (!parent) throw new Error("The original media for CleanUp is missing.");
		current = parent;
	}
	return { id: current.id, offset, direction };
}

export function cleanupSourceTime(assets: readonly MediaAsset[], source: MediaAsset, at: number) {
	const clock = sourceClock(assets, source);
	return { id: clock.id, at: clock.offset + clock.direction * at };
}

export async function encodeCleanupMarks(marks: CleanupMarks, anchor: { id: string; at: number }): Promise<Params> {
	let brush = "";
	if (marks.brush) {
		const bytes = new Uint8Array(await marks.brush.arrayBuffer());
		let binary = "";
		for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
		brush = btoa(binary);
	}
	return { source: anchor.id, at: anchor.at, points: JSON.stringify(marks.points), brush };
}

export function readCleanupMarks(params: Params, assets: readonly MediaAsset[], source: MediaAsset): CleanupMarks {
	const clock = sourceClock(assets, source);
	if (params.source !== clock.id || typeof params.at !== "number" || !Number.isFinite(params.at)) {
		throw new Error("CleanUp could not locate the marked frame in this source.");
	}
	const at = (params.at - clock.offset) * clock.direction;
	if (at < -0.05 || (source.duration != null && at > source.duration + 0.05)) throw new Error("The frame marked for CleanUp is outside this clip.");
	const points: unknown = JSON.parse(String(params.points));
	if (!Array.isArray(points) || points.length > 16 || !points.every((p) => Array.isArray(p) && p.length === 3 && p.slice(0, 2).every((n) => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 1) && (p[2] === 0 || p[2] === 1))) {
		throw new Error("The saved CleanUp points are invalid.");
	}
	const brush = params.brush ? new Blob([Uint8Array.from(atob(String(params.brush)), (c) => c.charCodeAt(0))], { type: "image/png" }) : null;
	return { at: Math.max(0, at), points: points as CleanupMarks["points"], brush };
}

export async function cleanupCacheKey(id: string, from: number, to: number, params: Params): Promise<string> {
	const data = new TextEncoder().encode(JSON.stringify(["cleanup-v1", id, from, to, params]));
	const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
	return Array.from(digest, (n) => n.toString(16).padStart(2, "0")).join("");
}
