"use client";

import { materialGrid, TileAddButton } from "@/components/editor/panels/assets/material-grid";
import { tileActivation } from "../tile-activation";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { useEditor } from "@/editor/use-editor";
import { processMediaAssets } from "@/media/processing";
import { buildElementFromMedia } from "@/timeline/element-utils";
import { stillDuration } from "@/timeline/creation";
import { creditLine, PROVIDER_NAME, type WebImage, type WebImageSearchResult } from "@/media/web-images/types";
import { mediaTimeFromSeconds } from "@/wasm";
import { SourceSwitch, useSearchSource } from "../source-switch";
import { useT } from "@/i18n";
import { jobCenter } from "@/jobs/store";
import { generateUUID } from "@/utils/id";
import { toast } from "sonner";
import { cn } from "@/utils/ui";
import { t as tr } from "@/i18n";
import type { EditorCore } from "@/core";
import type { MediaAsset } from "@/media/types";
import type { SourceFileDragData } from "@/timeline/drag";
import { TICKS_PER_SECOND } from "@/wasm";
import { insertMediaIntoRow } from "../source/source-monitor";
import { placeRestAfter } from "./web-drop";
import { nextWebSelection } from "./web-selection";

/** A response body read with its progress (Content-Length known), as a Blob. */
async function readWithProgress(res: Response, onProgress: (f: number) => void): Promise<Blob> {
	const total = Number(res.headers.get("content-length")) || 0;
	if (!res.body || !total) return res.blob();
	const reader = res.body.getReader();
	const parts: Uint8Array[] = [];
	let got = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		parts.push(value);
		got += value.byteLength;
		onProgress(Math.min(1, got / total));
	}
	return new Blob(parts as BlobPart[], { type: res.headers.get("content-type") ?? "" });
}


/** A found clip of the free web or a keyed service (find_content stock's items, the same server search). */
interface WebClip {
	item: string;
	title: string;
	source: string;
	seconds?: number;
	width?: number;
	height?: number;
	mb?: number;
	license?: string;
	thumb?: string;
}

const CLIP_SOURCE: Record<string, string> = { pixabay: "Pixabay", pexels: "Pexels", commons: "Wikimedia Commons", archive: "Internet Archive" };

/** The source's name in a tile's corner (every result says where it came from). */
function SourceMark({ name }: { name: string }) {
	return (
		<span className="pointer-events-none absolute bottom-0.5 left-0.5 max-w-[calc(100%-4px)] truncate rounded-sm bg-black/60 px-1 text-[9px] leading-[14px] text-white" data-source-mark={name} data-no-translate>
			{name}
		</span>
	);
}

/** Pictures and clips from the web for the current search, by the source switch. One click adds one at the playhead. */
export function WebImages({ query }: { query: string }) {
	const t = useT();
	const editor = useEditor();
	const { pick } = useSearchSource("picture");
	const [clips, setClips] = useState<{ items: WebClip[]; notes: string[] } | null>(null);
	const [clipsLoading, setClipsLoading] = useState(false);
	const [result, setResult] = useState<WebImageSearchResult | null>(null);
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const q = query.trim();
	const [pageSearch, setPageSearch] = useState({ query: q, source: pick, page: 1 });
	const newSearch = pageSearch.query !== q || pageSearch.source !== pick;
	if (newSearch) setPageSearch({ query: q, source: pick, page: 1 });
	const page = newSearch ? 1 : pageSearch.page;

	// Clips from the web: the same server search as the chat's find_content stock.
	useEffect(() => {
		if (q.length < 2 || pick === "library") {
			setClips(null);
			setClipsLoading(false);
			return;
		}
		const abort = new AbortController();
		setClips(null);
		setClipsLoading(true);
		const timer = window.setTimeout(async () => {
			try {
				const c = editor.project.getActiveOrNull()?.settings.canvasSize;
				const res = await fetch(`/api/images/clips?q=${encodeURIComponent(q)}&vertical=${c && c.width > c.height ? 0 : 1}&source=${pick}`, { signal: abort.signal });
				const data = (await res.json()) as { items?: WebClip[]; notes?: string[]; error?: string };
				if (!abort.signal.aborted) setClips({ items: data.items ?? [], notes: data.notes ?? (data.error ? [data.error] : []) });
			} catch {
				if (!abort.signal.aborted) setClips({ items: [], notes: [] });
			} finally {
				if (!abort.signal.aborted) setClipsLoading(false);
			}
		}, 600);
		return () => { window.clearTimeout(timer); abort.abort(); };
	}, [q, pick, editor]);

	useEffect(() => {
		if (q.length < 2 || pick === "library") {
			setResult(null);
			setError(null);
			setLoading(false);
			return;
		}
		const abort = new AbortController();
		if (page === 1) setResult(null);
		setError(null);
		setLoading(true);
		const timer = window.setTimeout(async () => {
			try {
				const res = await fetch(`/api/images/search?q=${encodeURIComponent(q)}&page=${page}&source=${pick}`, { signal: abort.signal });
				const data = (await res.json()) as WebImageSearchResult & { error?: string };
				if (abort.signal.aborted) return;
				if (!res.ok) throw new Error(data.error || "Image search failed — try again.");
				setResult((prev) => (page > 1 && prev ? { ...data, items: [...prev.items, ...data.items] } : data));
				setError(data.items.length ? null : (data.error ?? null));
			} catch (e) {
				if (!abort.signal.aborted) setError(e instanceof Error ? e.message : "Image search failed — try again.");
			} finally {
				if (!abort.signal.aborted) setLoading(false);
			}
		}, page > 1 ? 0 : 500);
		return () => { window.clearTimeout(timer); abort.abort(); };
	}, [q, page, pick]);

	// A picture asked for is in Media at once (grey, its thumbnail) and fills with colour as it downloads — the same
	// progress a download shows. «+» / a double-click put it at the playhead when it lands; a drag onto the timeline puts
	// it where it was dropped (WISHES 112). A failed fetch leaves nothing behind and says so in one line.
	const add = async (image: WebImage) => {
		const got = await fetchWebImage(editor, image).catch((e: Error) => {
			toast.error(e.message);
			return null;
		});
		if (got && editor.project.getActiveOrNull()?.metadata.id === got.projectId) insertMediaIntoRow({ editor, assets: [got.asset] });
	};

	// Found pictures select as Media tiles do: a click picks one, ⌘-click adds or takes one off, ⇧-click the run from the
	// last picked. Picked ones are dragged together and land one after another.
	const [picked, setPicked] = useState<string[]>([]);
	const anchor = useRef<string | null>(null);
	// biome-ignore lint/correctness/useExhaustiveDependencies: a new search starts with nothing picked
	useEffect(() => {
		setPicked([]);
		anchor.current = null;
	}, [q, pick]);
	const onPick = (event: React.MouseEvent, id: string) => {
		const order = result?.items.map((image) => image.id) ?? [];
		const next = nextWebSelection({ order, picked, anchor: anchor.current, id, toggle: event.metaKey || event.ctrlKey, range: event.shiftKey });
		setPicked(next.picked);
		anchor.current = next.anchor;
	};
	const onDragStart = (event: React.DragEvent, image: WebImage) => {
		const together = picked.includes(image.id) && picked.length > 1;
		const images = together ? (result?.items ?? []).filter((i) => picked.includes(i.id)) : [image];
		if (!together) {
			setPicked([image.id]);
			anchor.current = image.id;
		}
		event.dataTransfer.setDragImage(emptyDragImage(), 0, 0);
		const dragData: SourceFileDragData = {
			id: `web-image:${image.id}`,
			type: "source-file",
			name: images.length > 1 ? tr("{n} pictures", { n: images.length }) : image.title,
			mediaType: "image",
			dur: (Number(stillDuration()) / TICKS_PER_SECOND) * images.length,
			take: () => takeWebImages(editor, images),
		};
		editor.timeline.dragSource.begin({ dataTransfer: event.dataTransfer, dragData });
	};
	const onDragEnd = () => editor.timeline.dragSource.end();

	// A clip: in Media at once (grey, its still), filled as it downloads, on the timeline at the playhead when it lands.
	const addClip = async (clip: WebClip, assetId = generateUUID()) => {
		const project = editor.project.getActiveOrNull();
		if (!project) return;
		const projectId = project.metadata.id;
		const at = editor.playback.getCurrentTime();
		const controller = new AbortController();
		const jobId = jobCenter.start({
			id: `web-clip:${assetId}`,
			kind: "other",
			title: clip.title,
			tab: "media",
			progress: 0,
			place: { media: { assetId, projectId, name: `${clip.title.slice(0, 60)}.mp4`, type: "video", origin: "source", ...(clip.thumb ? { still: clip.thumb } : {}) } },
			cancel: () => controller.abort(),
		});
		try {
			const res = await fetch(`/api/mcp/stock/file?item=${encodeURIComponent(clip.item.replace(/^stock:/, ""))}`, { headers: { "X-Studio": "1" }, signal: controller.signal });
			if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error || "The clip didn't download.");
			const blob = await readWithProgress(res, (f) => jobCenter.update(jobId, { progress: 0.9 * f }));
			jobCenter.update(jobId, { progress: 0.92, cancel: undefined });
			const license = res.headers.get("x-license") ?? clip.license ?? "free licence";
			const name = `${clip.title.slice(0, 60).replace(/[/\\:]/g, " ")}.${blob.type.includes("webm") ? "webm" : "mp4"}`;
			const [processed] = await processMediaAssets({ files: [new File([blob], name, { type: blob.type || "video/mp4" })] });
			if (!processed) throw new Error("The editor couldn't read this clip.");
			const source = CLIP_SOURCE[clip.source] ?? clip.source;
			const asset = await editor.media.addMediaAsset({ projectId, asset: { ...processed, id: assetId, origin: "source", attribution: { title: clip.title, author: license.split(" · ")[1] ?? source, license: license.split(" · ")[0], sourceUrl: license.split(" · ")[2] ?? "" } } });
			if (!asset) throw new Error("Not enough editor storage space — free some disk space and retry.");
			if (editor.project.getActiveOrNull()?.metadata.id === projectId) {
				editor.timeline.insertElement({
					element: buildElementFromMedia({ mediaId: asset.id, mediaType: asset.type, name: asset.name, duration: mediaTimeFromSeconds({ seconds: asset.duration ?? clip.seconds ?? 5 }), startTime: at }),
					placement: { mode: "auto" },
				});
			}
			jobCenter.finish(jobId, `${clip.title} · ${source}`);
		} catch (e) {
			if (controller.signal.aborted) {
				jobCenter.cancelled(jobId);
				return;
			}
			jobCenter.fail(jobId, e instanceof Error && e.message ? e.message : "The clip didn't download.");
			jobCenter.update(jobId, { retry: () => { jobCenter.remove(jobId); void addClip(clip, assetId); } });
		}
	};

	if (q.length < 2) return null;

	return (
		<div className="flex flex-col gap-2" data-testid="web-images">
			<h4 className="text-muted-foreground text-xs font-medium">From the web</h4>
			<SourceSwitch kinds={["picture", "video"]} />
			{pick !== "library" && result?.note && <p className="text-muted-foreground text-[10px]">{result.note}</p>}
			{error && <p className="text-destructive text-xs">{error}</p>}
			{pick !== "library" && !error && !loading && result && result.items.length === 0 && (
				<p className="text-muted-foreground text-xs">{t("No images for “{q}”. Try other words.", { q })}</p>
			)}
			<div style={materialGrid()} data-material-grid>
				{result?.items.map((image) => (
					<div key={image.id} className="group relative">
						<button
							type="button"
							title={creditLine(image)}
							{...tileActivation(() => add(image))}
							onClick={(event) => onPick(event, image.id)}
							// a press here is a pick or a drag, never the start of Media's selection box
							onMouseDown={(event) => event.stopPropagation()}
							draggable
							onDragStart={(event) => onDragStart(event, image)}
							onDragEnd={onDragEnd}
							data-no-translate
							data-web-image={image.id}
							data-selected={picked.includes(image.id) ? "" : undefined}
							aria-pressed={picked.includes(image.id)}
							className={cn(
								"bg-accent relative aspect-square w-full overflow-hidden rounded-md border-2 outline-hidden [&::-webkit-drag-ghost]:opacity-0",
								picked.includes(image.id) ? "border-primary" : "border-transparent group-hover:border-foreground/30",
							)}
						>
							{/* biome-ignore lint/performance/noImgElement: remote thumbnails, no optimisation server */}
							<img src={image.thumbUrl} alt={image.title} loading="lazy" draggable={false} className="size-full object-cover" />
							<SourceMark name={PROVIDER_NAME[image.provider] ?? image.provider} />
						</button>
						<TileAddButton onAdd={() => add(image)} />
					</div>
				))}
			</div>
			{loading && (
				<div className="text-muted-foreground flex items-center gap-2 text-xs">
					<Spinner className="size-3.5" /> Searching…
				</div>
			)}
			{!loading && result?.hasMore && (
				<Button variant="ghost" size="sm" className="self-start text-xs" onClick={() => setPageSearch({ query: q, source: pick, page: page + 1 })}>
					More images
				</Button>
			)}
			{pick !== "library" && (clipsLoading || (clips && clips.items.length > 0)) && (
				<div className="flex flex-col gap-2" data-web-clips>
					<h4 className="text-muted-foreground text-xs font-medium">Clips from the web</h4>
					{clips && clips.items.length > 0 && (
						<div style={materialGrid()} data-material-grid>
							{clips.items.map((clip) => (
								<div key={clip.item} className="group relative">
									<button
										type="button"
										title={`${clip.title} · ${CLIP_SOURCE[clip.source] ?? clip.source}${clip.seconds ? ` · ${Math.round(clip.seconds)} s` : ""}${clip.license ? ` · ${clip.license}` : ""}\n${tr("Double-click to add at the playhead")}`}
										{...tileActivation(() => addClip(clip))}
										data-no-translate
										data-web-clip={clip.item}
										className="bg-accent relative aspect-square w-full overflow-hidden rounded-md"
									>
										{clip.thumb ? (
											// biome-ignore lint/performance/noImgElement: remote stills, no optimisation server
											<img src={clip.thumb} alt={clip.title} loading="lazy" className="size-full object-cover" />
										) : (
											<span className="text-muted-foreground absolute inset-1 line-clamp-3 text-[10px]">{clip.title}</span>
										)}
										{clip.seconds ? <span className="pointer-events-none absolute top-0.5 right-0.5 rounded-sm bg-black/60 px-1 text-[9px] leading-[14px] text-white tabular-nums">{Math.round(clip.seconds)} s</span> : null}
										<SourceMark name={CLIP_SOURCE[clip.source] ?? clip.source} />
									</button>
									<TileAddButton onAdd={() => addClip(clip)} />
								</div>
							))}
						</div>
					)}
					{clipsLoading && (
						<div className="text-muted-foreground flex items-center gap-2 text-xs">
							<Spinner className="size-3.5" /> Searching…
						</div>
					)}
				</div>
			)}
		</div>
	);
}

let emptyImage: HTMLImageElement | null = null;
function emptyDragImage(): HTMLImageElement {
	if (!emptyImage) {
		emptyImage = new window.Image();
		emptyImage.src = "data:image/gif;base64,R0lGODlhAQABAIAAAAUEBAAAACwAAAAAAQABAAACAkQBADs=";
	}
	return emptyImage;
}

/**
 * One found picture into Media: a pending tile at once (its thumbnail, the download's progress), the asset when it
 * lands. A failure takes the pending tile away and rejects with one line. Nothing is put on the timeline here.
 */
export async function fetchWebImage(editor: EditorCore, image: WebImage, assetId = generateUUID()): Promise<{ asset: MediaAsset; projectId: string }> {
	const project = editor.project.getActiveOrNull();
	if (!project) throw new Error(tr("The picture could not be fetched."));
	const projectId = project.metadata.id;
	const controller = new AbortController();
	const title = image.title.slice(0, 60).replace(/[/\\:]/g, " ");
	const jobId = jobCenter.start({
		id: `web-image:${assetId}`,
		kind: "other",
		title: image.title,
		tab: "media",
		progress: 0,
		place: { media: { assetId, projectId, name: `${title}.jpg`, type: "image", origin: "source", still: image.thumbUrl } },
		cancel: () => controller.abort(),
	});
	try {
		let res = await fetch(`/api/images/file?u=${encodeURIComponent(image.fullUrl)}`, { signal: controller.signal });
		if (!res.ok) res = await fetch(`/api/images/file?u=${encodeURIComponent(image.thumbUrl)}`, { signal: controller.signal });
		if (!res.ok) throw new Error();
		const blob = await readWithProgress(res, (f) => jobCenter.update(jobId, { progress: 0.9 * f }));
		jobCenter.update(jobId, { progress: 0.92, cancel: undefined });
		const ext = blob.type.includes("png") ? "png" : blob.type.includes("webp") ? "webp" : blob.type.includes("gif") ? "gif" : "jpg";
		const name = `${title}.${ext}`;
		const [processed] = await processMediaAssets({ files: [new File([blob], name, { type: blob.type })] });
		if (!processed) throw new Error();
		const asset = await editor.media.addMediaAsset({
			projectId,
			asset: {
				...processed,
				id: assetId,
				origin: "source",
				attribution: { title: image.title, author: image.author, license: image.license, sourceUrl: image.sourceUrl },
			},
		});
		if (!asset) throw new Error(tr("Not enough disk space for the picture."));
		jobCenter.finish(jobId, creditLine(image));
		return { asset, projectId };
	} catch (e) {
		jobCenter.remove(jobId);
		if (controller.signal.aborted) throw new Error(tr("The picture was not added."));
		throw new Error(e instanceof Error && e.message ? e.message : tr("The picture could not be fetched."));
	}
}

/**
 * The drop of found pictures on the timeline (source-file → take): all fetched at once into Media; the first one is
 * handed to the timeline, which places it where it was dropped; the others go right after it on the same track. The
 * ones that failed are left out and said in one line; none fetched — the drop places nothing and says so.
 */
export async function takeWebImages(editor: EditorCore, images: readonly WebImage[]): Promise<MediaAsset> {
	const settled = await Promise.allSettled(images.map((image) => fetchWebImage(editor, image)));
	const got = settled.flatMap((s) => (s.status === "fulfilled" ? [s.value.asset] : []));
	const failed = settled.length - got.length;
	if (got.length === 0) {
		const first = settled.find((s) => s.status === "rejected") as PromiseRejectedResult | undefined;
		throw new Error(images.length > 1 ? tr("The pictures could not be fetched.") : ((first?.reason as Error)?.message ?? tr("The picture could not be fetched.")));
	}
	if (failed > 0) toast.error(tr("Not fetched: {n} of {m} pictures.", { n: failed, m: images.length }));
	const [first, ...rest] = got;
	// the timeline places the first one as it handles the drop (right after this resolves); the rest follow it
	if (rest.length > 0) window.setTimeout(() => placeRestAfter(editor, first, rest), 0);
	return first;
}
