// AI layers as transparent clips: a layer is rendered once into a transparent video (HEVC with alpha) and placed at its
// own track position like any clip. In the preview only the layers covered by clips ABOVE them get one (so the clips
// really cover them); a layer with nothing above keeps the live Remotion overlay (instant while editing). At export
// EVERY layer becomes a clip (engine plan E4): the film then streams to disk in one encode, with no in-memory round
// trip and no software x264 pass over it. Each track's layers are rendered in stretches (layer-groups.ts), not whole.
import { t } from "@/i18n";
import { create } from "zustand";
import { EditorCore } from "@/core";
import { processMediaAssets } from "@/media/processing";
import { downloadMediaFile } from "@/media/download-file";
import type { OverlayTrack, SceneTracks, TimelineElement, TimelineTrack } from "@/timeline";
import { buildElementFromMedia } from "@/timeline/element-utils";
import { mediaTimeFromSeconds, TICKS_PER_SECOND } from "@/wasm";
import { addFollowPaths } from "@/motion/follow";
import { type Flattened, flattenCompositions } from "./flatten";
import { coveredFrames, planGroups, TOP_TRACK } from "./layer-groups";
import { pictureRangeDependencies, type PictureRange } from "@/services/renderer/picture-range";
import type { MontageInput, MontageItem } from "./types";
import type { CompositionSnapshot } from "./compositions";
import type { TProjectSettings } from "@/project/types";

export interface LayerGroup {
	key: string;
	zTrack: string;
	items: MontageItem[];
}

interface Ready {
	assetId: string;
	offset: number;
}

interface ProxyState {
	ready: Record<string, Ready>;
	running: Record<string, true>;
	version: number;
	/** An export is laying out its tracks: every AI layer is a clip, not only the covered ones. */
	exportAll: boolean;
}

export const useLayerProxies = create<ProxyState>(() => ({ ready: {}, running: {}, version: 0, exportAll: false }));

/** The export switches every AI layer to its clip while it runs (version bumps, so the flattened tracks are rebuilt). */
export function setExportAll(on: boolean) {
	if (useLayerProxies.getState().exportAll === on) return;
	useLayerProxies.setState((s) => ({ exportAll: on, version: s.version + 1 }));
}

function hash(text: string): string {
	let h = 5381;
	for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0;
	return (h >>> 0).toString(36);
}

const isVisual = (e: TimelineElement) => e.type !== "audio" && !("hidden" in e && e.hidden);

/** Groups of AI layers (per track, in stretches) drawn as clips: the covered ones, or all of them while an export runs. */
export function coveredGroups(flat: Flattened, canvas: { width: number; height: number }, fps: number): LayerGroup[] {
	return layerGroups(flat, canvas, fps, useLayerProxies.getState().exportAll);
}

function layerGroups(flat: Flattened, canvas: { width: number; height: number }, fps: number, all: boolean): LayerGroup[] {
	if (!flat.items.length) return [];
	const order = [...flat.tracks.overlay.map((t) => t.id), flat.tracks.main.id];
	// Layers that follow a tracked clip carry their path into the render (the live overlay draws the same).
	const items = addFollowPaths(flat.items, flat.tracks, canvas);
	const covered = (stretch: MontageItem[], _z: string, index: number) => {
		const above = flat.tracks.overlay.slice(0, index) as TimelineTrack[];
		return stretch.some((it) =>
			above.some(
				(t) =>
					!("hidden" in t && t.hidden) &&
					(t.elements as TimelineElement[]).some((e) => {
						if (!isVisual(e)) return false;
						const a = (e.startTime as number) / TICKS_PER_SECOND;
						const b = a + (e.duration as number) / TICKS_PER_SECOND;
						return a < it.from + it.dur && b > it.from;
					}),
			),
		);
	};
	return planGroups({ items, order, all, covered }).map((g) => ({
		...g,
		key: hash(JSON.stringify({ items: g.items, w: canvas.width, h: canvas.height, fps })),
	}));
}

/** Ids (with owner) of the items drawn by ready proxies — the live overlay and the export composite skip them. */
export function proxiedItemKeys(groups: LayerGroup[]): Set<string> {
	const ready = useLayerProxies.getState().ready;
	const keys = new Set<string>();
	for (const g of groups) if (ready[g.key]) for (const it of g.items) keys.add(`${it.owner ?? ""}:${it.id}`);
	return keys;
}

/** The flattened tracks with each ready proxy on its own track right above the AI layer's track. */
export function withProxies(tracks: SceneTracks, groups: LayerGroup[]): SceneTracks {
	const ready = useLayerProxies.getState().ready;
	const assets = EditorCore.getInstance().media.getAssets();
	let result = tracks;
	for (const g of groups) {
		const r = ready[g.key];
		const asset = r && assets.find((a) => a.id === r.assetId);
		if (!r || !asset) continue;
		const element = {
			...buildElementFromMedia({
				mediaId: asset.id,
				mediaType: "video",
				name: "AI layer",
				duration: mediaTimeFromSeconds({ seconds: asset.duration ?? 1 }),
				startTime: mediaTimeFromSeconds({ seconds: r.offset }),
			}),
			id: `ai-proxy~${g.key}`,
			isSourceAudioEnabled: false,
		} as TimelineElement;
		const track = { id: `ai-proxy-track~${g.key}`, name: "AI layer", type: "video", elements: [element], hidden: false, muted: true } as OverlayTrack;
		result = withLayerTrack(result, g.zTrack, track);
	}
	return result;
}

/** Puts a raster layer in the same slot as the editable layer it represents. */
export function withLayerTrack(tracks: SceneTracks, zTrack: string, track: OverlayTrack): SceneTracks {
	const { overlay } = tracks;
	const index = zTrack === TOP_TRACK ? 0 : overlay.findIndex((candidate) => candidate.id === zTrack);
	const at = index < 0 ? overlay.length : index;
	return { ...tracks, overlay: [...overlay.slice(0, at), track, ...overlay.slice(at)] };
}

const headers = { "X-Studio": "1" };

/** A ready clip whose media is gone (the project was reopened, the asset removed) is rendered again, not trusted. */
function dropStale(key: string) {
	const r = useLayerProxies.getState().ready[key];
	if (!r || EditorCore.getInstance().media.getAssets().some((a) => a.id === r.assetId)) return;
	useLayerProxies.setState((s) => {
		const ready = { ...s.ready };
		delete ready[key];
		return { ready, version: s.version + 1 };
	});
}

async function renderGroup(group: LayerGroup, base: Omit<MontageInput, "items" | "durationInFrames">, signal?: AbortSignal, onProgress?: (fraction: number) => void): Promise<boolean> {
	const editor = EditorCore.getInstance();
	const projectId = editor.project.getActiveOrNull()?.metadata.id;
	if (!projectId) return false;
	dropStale(group.key);
	// Another render of the same layer (the background one) is awaited; when it stops without a clip (cancelled as
	// superseded, or failed) this caller renders it itself.
	while (useLayerProxies.getState().running[group.key]) {
		if (signal?.aborted) return false;
		await new Promise((r) => setTimeout(r, 250));
	}
	if (useLayerProxies.getState().ready[group.key]) return true;
	if (signal?.aborted) return false;
	useLayerProxies.setState((s) => ({ running: { ...s.running, [group.key]: true } }));
	let handout: string | undefined;
	let temp: Awaited<ReturnType<typeof downloadMediaFile>> | undefined;
	let pendingUrl: string | undefined;
	try {
		const end = group.items.reduce((m, it) => Math.max(m, it.from + it.dur), 0);
		const input: MontageInput = { ...base, items: group.items, durationInFrames: Math.max(2, Math.ceil(end * base.fps) + 1) };
		const start = await fetch("/api/montage/layer-proxy", { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify({ input }) });
		const accepted = (await start.json().catch(() => null)) as { id: string; status: string; error?: string; result?: { fileId: string; name: string; offset: number }; stages?: { id: string; progress?: number }[] } | null;
		if (!start.ok || !accepted?.id) throw new Error(accepted?.error || t("The graphics renderer could not start."));
		let job = accepted;
		while (job.status === "running") {
			if (signal?.aborted) {
				await fetch(`/api/montage/jobs/${job.id}`, { method: "DELETE", headers }).catch(() => {});
				return false;
			}
			await new Promise((r) => setTimeout(r, 300));
			const poll: Response = await fetch(`/api/montage/jobs/${job.id}`);
			const updated = (await poll.json().catch(() => null)) as typeof job | null;
			if (!poll.ok || !updated?.status) throw new Error(updated?.error || t("The graphics renderer lost the job status. Try Export again."));
			job = updated;
			const p = job?.stages?.find((st) => st.id === "render")?.progress;
			if (onProgress && typeof p === "number") onProgress(p);
		}
		if (job.status !== "done" || !job.result) {
			if (job.error) throw new Error(job.error);
			return false;
		}
		handout = `/api/studio/file/${job.result.fileId}`;
		if (signal?.aborted) return false;
		const webm = job.result.name?.endsWith(".webm");
		temp = await downloadMediaFile({ url: handout, name: webm ? "AI layer.webm" : "AI layer.mov", type: webm ? "video/webm" : "video/quicktime", signal });
		const [processed] = await processMediaAssets({ files: [temp.file] });
		pendingUrl = processed?.url;
		if (!processed || signal?.aborted || editor.project.getActiveOrNull()?.metadata.id !== projectId) return false;
		const asset = await editor.media.addMediaAsset({ projectId, asset: { ...processed, ephemeral: true }, useStoredFile: !!temp.release });
		if (!asset) throw new Error(t("There is not enough disk space to save the graphics layer. Free some space and export again."));
		pendingUrl = undefined;
		if (signal?.aborted || editor.project.getActiveOrNull()?.metadata.id !== projectId) return false;
		useLayerProxies.setState((s) => ({ ready: { ...s.ready, [group.key]: { assetId: asset.id, offset: job!.result!.offset } }, version: s.version + 1 }));
		return true;
	} catch (error) {
		if (signal?.aborted) return false;
		if (error instanceof DOMException && error.name === "QuotaExceededError") {
			throw new Error(t("There is not enough disk space to save the graphics layer. Free some space and export again."));
		}
		throw error;
	} finally {
		if (pendingUrl?.startsWith("blob:")) URL.revokeObjectURL(pendingUrl);
		await temp?.release?.().catch(() => {});
		if (handout) await fetch(handout, { method: "DELETE", headers, signal: AbortSignal.timeout(3000) }).catch(() => {});
		useLayerProxies.setState((s) => {
			const running = { ...s.running };
			delete running[group.key];
			return { running };
		});
	}
}

function baseInput(settings = EditorCore.getInstance().project.getActiveOrNull()?.settings): Omit<MontageInput, "items" | "durationInFrames"> | null {
	if (!settings) return null;
	const fps = settings.fps.denominator > 0 ? settings.fps.numerator / settings.fps.denominator : 30;
	return { words: [], origin: window.location.origin, width: settings.canvasSize.width, height: settings.canvasSize.height, fps };
}

let rendererAsked = false;
/**
 * The first AI layer of a session (a motion graphic added, a project with one opened) starts fetching the browser its
 * export renders with: once, in the background (studio/server/components.ts), so the export never waits for it.
 */
export function prefetchRenderer() {
	if (rendererAsked || typeof window === "undefined") return;
	rendererAsked = true;
	void fetch("/api/studio/components/chrome", { method: "POST", headers }).catch(() => {
		rendererAsked = false;
	});
}

let pending: number | null = null;
/** Background renders by layer key: a render the timeline no longer needs (the layer was edited again) is cancelled. */
const background = new Map<string, AbortController>();
/** Called on every preview rebuild: renders the missing proxies a moment after the last edit. */
export function scheduleProxies(groups: LayerGroup[]) {
	const wanted = new Set(groups.map((g) => g.key));
	for (const [key, controller] of background) if (!wanted.has(key)) controller.abort();
	const missing = groups.filter((g) => !useLayerProxies.getState().ready[g.key]);
	if (!missing.length) return;
	if (pending) window.clearTimeout(pending);
	pending = window.setTimeout(() => {
		pending = null;
		const base = baseInput();
		if (!base) return;
		void (async () => {
			for (const g of missing) {
				if (useLayerProxies.getState().ready[g.key] || background.has(g.key)) continue;
				const controller = new AbortController();
				background.set(g.key, controller);
				try {
					await renderGroup(g, base, controller.signal).catch(() => false);
				} finally {
					background.delete(g.key);
				}
			}
		})();
	}, 1500);
}

/** Export: every AI layer is rendered first (the export then places it like any clip). Unchanged ones are reused. */
export async function ensureProxies(groups: LayerGroup[], settings: TProjectSettings, isCancelled: () => boolean, onProgress?: (fraction: number) => void): Promise<boolean> {
	if (isCancelled()) return false;
	const base = baseInput(settings);
	if (!base) return false;
	const controller = new AbortController();
	const timer = window.setInterval(() => isCancelled() && controller.abort(), 200);
	try {
		for (let i = 0; i < groups.length; i++) {
			const ok = await renderGroup(groups[i], base, controller.signal, (p) => onProgress?.((i + Math.min(1, Math.max(0, p))) / groups.length));
			if (!ok) return false;
			onProgress?.((i + 1) / groups.length);
		}
		return true;
	} finally {
		window.clearInterval(timer);
	}
}

/** Every AI-layer group of what the export will render (the same tracks, and keys, as playbackTracks during it). */
export function exportGroups(base: SceneTracks, { settings, scenes }: CompositionSnapshot, range?: PictureRange): LayerGroup[] {
	const fps = settings.fps.denominator > 0 ? settings.fps.numerator / settings.fps.denominator : 30;
	const flat = flattenCompositions({ tracks: base, scenes, canvas: settings.canvasSize, fps });
	const groups = layerGroups(flat, settings.canvasSize, fps, true);
	return range ? proxyGroupsForPictureRange(groups, flat.tracks, fps, range) : groups;
}

/**
 * Preserve the original grouping/key/covered frame placement, and only prepare groups whose proxy clips may
 * actually be drawn during this marked range. Model the same one-proxy-per-track layout before fetching/rendering
 * a single group; this also catches held extended frames under an adjustment-layer pair transition.
 */
export function proxyGroupsForPictureRange(groups: LayerGroup[], tracks: SceneTracks, fps: number, range: PictureRange): LayerGroup[] {
	let planned = tracks;
	for (const group of groups) {
		const end = Math.max(...group.items.map(it => it.from + it.dur));
		const [first, last] = coveredFrames({ items: group.items, fps, durationInFrames: Math.max(2, Math.ceil(end * fps) + 1) });
		const element = {
			...buildElementFromMedia({
				mediaId: "",
				mediaType: "video",
				name: "AI layer",
				duration: mediaTimeFromSeconds({ seconds: (last - first + 1) / fps }),
				startTime: mediaTimeFromSeconds({ seconds: first / fps }),
			}),
			id: "ai-proxy~" + group.key,
			isSourceAudioEnabled: false,
		} as TimelineElement;
		const track = { id: "ai-proxy-track~" + group.key, name: "AI layer", type: "video", elements: [element], hidden: false, muted: true } as OverlayTrack;
		planned = withLayerTrack(planned, group.zTrack, track);
	}
	const needed = new Set(pictureRangeDependencies(planned, range).overlay.flatMap(track => track.elements.map(el => el.id)));
	return groups.filter(group => needed.has("ai-proxy~" + group.key));
}
