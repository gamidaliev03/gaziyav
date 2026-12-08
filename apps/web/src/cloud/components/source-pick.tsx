"use client";
import { isMediaPoolAsset } from "@/media/visibility";

// The inputs of a generation, picked the same way in every form (the fixed kie.ai forms and the forms built from a
// WaveSpeed model's schema): the selected timeline clip (its piece), a file in Media, or a file from the Mac.
import { type DragEvent, useEffect, useRef, useState } from "react";
import { Cancel01Icon, Image01Icon, Video01Icon, VolumeHighIcon } from "@hugeicons/core-free-icons";
import { Button } from "@/components/ui/button";
import { HugeiconsIcon } from "@/components/ui/icon";
import type { MediaAsset } from "@/media/types";
import { clipSource } from "@/nodes/components/clip-source";
import { getSourceTimeAtClipTime } from "@/retime/resolve";
import { VideoCache } from "@/services/video-cache/service";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { EditorCore } from "@/core";
import { useEditor } from "@/editor/use-editor";
import { useT } from "@/i18n";
import type { TimelineElement } from "@/timeline";
import { timelineDragInHand } from "@/timeline/drag-source";
import { cn } from "@/utils/ui";
import { TICKS_PER_SECOND } from "@/wasm";

export type SourceType = "image" | "video" | "audio";

type TimelineFrame = { from: "frame"; mediaId: string; name: string; at: number };

/** An input of a generation: a Media file, the selected timeline clip (its piece, taken when picked) or a file from the Mac. */
export type Source =
	| { from: "media"; id: string; trim?: { from: number; length: number } }
	| { from: "clip"; elementId: string; trackId?: string; mediaId: string; name: string; type: SourceType; trim?: { from: number; length: number } }
	| TimelineFrame
	| { from: "file"; file: File; seconds?: number; timelineFrame?: boolean };

const fileSignature = (file: File): string =>
	file instanceof File ? `f:${file.name}:${file.size}:${file.lastModified}` : "";

/** One input, as a double click would send it again (the same file, clip piece or Media item). */
export function sourceSig(source: Source | null | undefined): string {
	if (!source) return "";
	if (source.from === "media") return `m:${source.id}:${source.trim?.from ?? ""}:${source.trim?.length ?? ""}`;
	if (source.from === "clip") return `c:${source.elementId}:${source.trim?.from ?? ""}:${source.trim?.length ?? ""}`;
	return sourceKey(source);
}

export const MISSING_REFERENCE = "Reference unavailable. Replace or remove it.";

type TimelineClip = {
	element: TimelineElement & { mediaId: string };
	trackId: string;
	type: SourceType;
};

function timelineClips(editor: EditorCore, type: SourceType): TimelineClip[] {
	const tracks = editor.scenes.getActiveSceneOrNull()?.tracks;
	if (!tracks) return [];
	const assets = new Set(editor.media.getAssets().map((asset) => asset.id));
	return [tracks.main, ...tracks.overlay, ...tracks.audio].flatMap((track) =>
		(track.elements as TimelineElement[]).flatMap((element) => {
			if (element.type !== "video" && element.type !== "image" && element.type !== "audio") return [];
			if (!("mediaId" in element) || typeof element.mediaId !== "string" || !assets.has(element.mediaId)) return [];
			if (!fits(type, element.type) && !(type === "image" && element.type === "video")) return [];
			return [{ element: element as TimelineClip["element"], trackId: track.id, type: element.type }];
		}),
	);
}

/** Whether a source of `type` can be taken from a file of `kind` (a sound also comes from a clip's own sound). */
export const fits = (type: SourceType, kind: string) => kind === type || (type === "audio" && kind === "video");

/** A source's name and seconds now (the price before anything is uploaded). */
export function describe(editor: EditorCore, s: Source | null, type: SourceType): { name: string; seconds?: number } | null {
	if (!s) return null;
	// Drafts serialized to JSON can retain the reference without its File.
	if (s.from === "file") return s.file instanceof File ? { name: s.file.name, seconds: s.seconds } : null;
	if (s.from === "media") {
		const a = editor.media.getAssets().find((x) => x.id === s.id);
		return a && fits(type, a.type) ? { name: a.name, seconds: s.trim?.length ?? (a.duration || undefined) } : null;
	}
	if (s.from === "frame") return type === "image" && frameAsset(editor, s) ? { name: s.name } : null;
	if (!fits(type, s.type) || !editor.media.getAssets().some((a) => a.id === s.mediaId)) return null;
	return { name: s.name, seconds: s.trim?.length };
}

/** Reads duration without uploading the file. */
function fileSeconds(file: File): Promise<number | undefined> {
	return new Promise((resolve) => {
		const element = document.createElement(file.type.startsWith("audio/") ? "audio" : "video");
		const url = URL.createObjectURL(file);
		const done = (duration?: number) => {
			window.clearTimeout(timer);
			element.onloadedmetadata = null;
			element.onerror = null;
			element.removeAttribute("src");
			URL.revokeObjectURL(url);
			resolve(duration);
		};
		const timer = window.setTimeout(() => done(), 8000);
		element.preload = "metadata";
		element.onloadedmetadata = () => done(Number.isFinite(element.duration) ? element.duration : undefined);
		element.onerror = () => done();
		element.src = url;
	});
}

const ACCEPT: Record<SourceType, string> = { image: "image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp", video: "video/mp4,video/quicktime,video/webm,.mp4,.mov,.m4v,.webm", audio: "audio/*,video/mp4,video/quicktime,.mp3,.wav,.m4a,.aac,.mp4,.mov" };
function acceptsFile(type: SourceType, file: File): boolean {
	const mime = file.type.toLowerCase();
	const name = file.name.toLowerCase();
	return ACCEPT[type].split(",").some((format) =>
		format.startsWith(".") ? name.endsWith(format) : format.endsWith("/*") ? mime.startsWith(format.slice(0, -1)) : mime === format,
	);
}
const TYPE_ICON = { image: Image01Icon, video: Video01Icon, audio: VolumeHighIcon };

function SourceThumbnail({ type, asset, file }: { type: SourceType; asset?: MediaAsset; file?: File }) {
	const [local, setLocal] = useState<{ file: File; url: string }>();
	const [failed, setFailed] = useState<string>();
	const attached = file ?? asset?.file;
	const provided = asset?.thumbnailUrl ?? (type === "image" ? asset?.url : undefined);
	useEffect(() => {
		if (!attached || provided || type === "audio") return;
		const url = URL.createObjectURL(attached);
		setLocal({ file: attached, url });
		return () => URL.revokeObjectURL(url);
	}, [attached, provided, type]);
	const url = type === "audio" ? undefined : provided ?? (local && local.file === attached ? local.url : undefined);
	return (
		<div aria-hidden="true" className="bg-background/70 text-muted-foreground grid h-11 w-[4.5rem] shrink-0 place-items-center overflow-hidden rounded-md">
			{url && url !== failed && (provided || type === "image") ? (
				// Local object URLs and Media thumbnails already belong to the active project.
				// eslint-disable-next-line @next/next/no-img-element
				<img alt="" data-reference-thumbnail className="size-full object-cover" src={url} onError={() => setFailed(url)} />
			) : url && url !== failed ? (
				<video aria-hidden="true" data-reference-thumbnail className="size-full object-cover" src={url + "#t=0.1"} muted playsInline preload="auto" onError={() => setFailed(url)} />
			) : (
				<HugeiconsIcon className="size-4" icon={TYPE_ICON[type]} />
			)}
		</div>
	);
}

function captureFrame(editor: EditorCore, clip: TimelineClip, asset: MediaAsset): TimelineFrame {
	const { element } = clip;
	const elapsed = editor.playback.getCurrentTime() - element.startTime;
	const relative = elapsed > 0 && elapsed < element.duration ? elapsed : 0;
	const retime = "retime" in element ? element.retime : undefined;
	const offset = getSourceTimeAtClipTime({ clipTime: relative, duration: element.duration, retime });
	const seconds = Math.max(0, (element.trimStart + offset) / TICKS_PER_SECOND);
	const at = asset.duration ? Math.min(seconds, Math.max(0, asset.duration - 0.001)) : seconds;
	return { from: "frame", mediaId: asset.id, at, name: `${asset.name.replace(/\.[^.]+$/, "")} · ${at.toFixed(2)}s.png` };
}

function frameAsset(editor: EditorCore, source: TimelineFrame): MediaAsset | undefined {
	if (!Number.isFinite(source.at) || source.at < 0) return undefined;
	return editor.media.getAssets().find((asset) => asset.id === source.mediaId && asset.type === "video" && (!asset.duration || source.at < asset.duration));
}

async function readFrame(source: TimelineFrame, asset: MediaAsset, fallback: string): Promise<File> {
	const cache = new VideoCache();
	try {
		const frame = await cache.getFrameAt({ mediaId: asset.id, file: asset.file, time: source.at });
		if (!frame) throw new Error(fallback);
		const canvas = frame.canvas;
		const blob = "convertToBlob" in canvas
			? await canvas.convertToBlob({ type: "image/png" })
			: await new Promise<Blob>((resolve, reject) =>
				canvas.toBlob((data) => data ? resolve(data) : reject(new Error(fallback)), "image/png"),
			);
		return new File([blob], source.name, { type: "image/png" });
	} finally {
		cache.clearAll();
	}
}

const frameFiles = new WeakMap<TimelineFrame, { original: File; frame: Promise<File> }>();

function frameFile(source: TimelineFrame, asset: MediaAsset, fallback: string): Promise<File> {
	const saved = frameFiles.get(source);
	if (saved?.original === asset.file) return saved.frame;
	const frame = readFrame(source, asset, fallback).catch((error: unknown) => {
		if (frameFiles.get(source)?.frame === frame) frameFiles.delete(source);
		throw error;
	});
	frameFiles.set(source, { original: asset.file, frame });
	return frame;
}

/** The bytes and optional trim used by both generation forms. */
export async function resolveSourceUpload(editor: EditorCore, source: Source, fallback: string): Promise<{ file: File; trim?: { from: number; length: number } }> {
	if (source.from === "file") {
		if (source.file instanceof File) return { file: source.file };
		throw new Error(fallback);
	}
	if (source.from === "frame") {
		const asset = frameAsset(editor, source);
		if (!asset) throw new Error(fallback);
		return { file: await frameFile(source, asset, fallback) };
	}
	const id = source.from === "media" ? source.id : source.mediaId;
	const asset = editor.media.getAssets().find((item) => item.id === id);
	if (!asset?.file) throw new Error(fallback);
	return { file: asset.file, trim: source.trim };
}

/** The same reference picker for fixed and model-defined generation forms. */
export function SourcePick({ type, value, onChange, placeholder, field, optional = false }: { type: SourceType; value: Source | null; onChange: (s: Source | null) => void; placeholder: string; field: string; optional?: boolean }) {
	const t = useT();
	const editor = useEditor();
	const assets = useEditor((e) => e.media.getAssets(), ["media"]);
	const tracks = useEditor((e) => e.scenes.getActiveSceneOrNull()?.tracks, ["scenes", "timeline"]);
	const selection = useEditor((e) => e.selection.getSelectedElements(), ["selection"]);
	const clips = tracks ? timelineClips(editor, type) : [];
	const selected = new Set(selection.map(({ elementId }) => elementId));
	const orderedClips = [...clips].sort((a, b) => Number(selected.has(b.element.id)) - Number(selected.has(a.element.id)));
	const library = assets.filter((asset) => fits(type, asset.type) && isMediaPoolAsset(asset));
	const fileInput = useRef<HTMLInputElement>(null);
	const operation = useRef(0);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	const [draggingOver, setDraggingOver] = useState(false);
	const [framePreview, setFramePreview] = useState<{ source: TimelineFrame; original: File; file?: File }>();
	useEffect(() => () => { operation.current++; }, []);
	const sourceId = value?.from === "media" ? value.id : value?.from === "clip" ? value.mediaId : undefined;
	const asset = assets.find((item) => item.id === sourceId);
	const captured = value?.from === "frame" ? value : null;
	const original = captured ? frameAsset(editor, captured) : undefined;
	const currentFrame = framePreview && framePreview.source === captured && framePreview.original === original?.file ? framePreview : undefined;
	const chosen = currentFrame && !currentFrame.file ? null : describe(editor, value, type);
	const sourceLabel = value?.from === "media" ? t("Media pool") : value?.from === "clip" ? t("Timeline") : value?.from === "frame" || value?.timelineFrame ? t("Timeline frame") : t("File");
	const frameUnavailable = t("The frame can't be taken");
	useEffect(() => {
		if (!captured || !original) return;
		let current = true;
		void frameFile(captured, original, frameUnavailable).then(
			(file) => { if (current) setFramePreview({ source: captured, original: original.file, file }); },
			() => { if (current) setFramePreview({ source: captured, original: original.file }); },
		);
		return () => { current = false; };
	}, [captured, original, frameUnavailable]);
	const soundOf = (kind: string, name: string) => type === "audio" && kind === "video" ? t("Sound of {name}", { name }) : name;

	function selectSource(source: Source | null) {
		operation.current++;
		setBusy(false);
		setError("");
		onChange(source);
	}

	function refuseFile() {
		operation.current++;
		setBusy(false);
		setError(t("Choose a file that matches this input."));
	}

	async function selectFile(file: File) {
		if (!acceptsFile(type, file)) {
			refuseFile();
			return;
		}
		const request = ++operation.current;
		setBusy(type !== "image");
		setError("");
		const seconds = type === "image" ? undefined : await fileSeconds(file);
		if (operation.current === request) selectSource({ from: "file", file, seconds });
	}

	function draggedMedia() {
		const drag = timelineDragInHand();
		if (drag?.type !== "media") return;
		return (drag.ids ?? [drag.id]).find((id) => library.some((item) => item.id === id));
	}

	function onDrop(event: DragEvent<HTMLDivElement>) {
		setDraggingOver(false);
		const mediaId = draggedMedia();
		const files = [...event.dataTransfer.files];
		if (!mediaId && !files.length) return;
		event.preventDefault();
		event.stopPropagation();
		if (mediaId) {
			selectSource({ from: "media", id: mediaId });
			return;
		}
		const file = files.find((candidate) => acceptsFile(type, candidate));
		if (file) void selectFile(file);
		else refuseFile();
	}

	async function selectTimeline(id: string) {
		const clip = clips.find(({ element }) => element.id === id);
		if (!clip) return;
		if (type === "image" && clip.type === "video") {
			const media = assets.find((item) => item.id === clip.element.mediaId);
			if (!media) return;
			const request = ++operation.current;
			setBusy(true);
			setError("");
			try {
				const frame = captureFrame(editor, clip, media);
				await frameFile(frame, media, frameUnavailable);
				if (operation.current === request) selectSource(frame);
			} catch {
				if (operation.current === request) setError(t("The frame can't be taken"));
			} finally {
				if (operation.current === request) setBusy(false);
			}
			return;
		}
		const ref = clipSource(clip.element, clip.trackId, type === "image" ? "picture" : type);
		if (ref && ref.type !== "text") selectSource({ ...ref, type: ref.type });
	}

	return (
		<div
			className={cn("flex min-w-0 flex-col gap-1.5 rounded-md", draggingOver && "bg-accent ring-primary ring-1")}
			data-reference-field={field}
			aria-busy={busy}
			onDragOver={(event) => {
				if (!draggedMedia() && !event.dataTransfer.types.includes("Files")) return;
				event.preventDefault();
				event.stopPropagation();
				event.dataTransfer.dropEffect = "copy";
				setDraggingOver(true);
			}}
			onDragLeave={(event) => {
				if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDraggingOver(false);
			}}
			onDrop={onDrop}
		>
			<div className="flex items-baseline gap-1.5">
				<span className="text-foreground/85 min-w-0 truncate text-xs font-medium" title={placeholder}>{placeholder}</span>
				{optional && <span className="text-muted-foreground text-[10px]">{t("Optional")}</span>}
			</div>
			{value && (
				<div className="border-border/70 bg-accent/45 flex min-w-0 items-center gap-2 rounded-lg border p-1.5" data-reference-preview={chosen ? "" : undefined} data-reference-missing={!chosen ? "" : undefined}>
					<SourceThumbnail type={type} asset={chosen ? asset : undefined} file={chosen && value.from === "file" ? value.file : currentFrame?.file} />
					<div className="min-w-0 grow">
						{chosen ? (
							<>
								<div className="truncate text-xs font-medium" title={chosen.name}>{chosen.name}</div>
								<div className="text-muted-foreground truncate text-[11px]">
									{sourceLabel}{chosen.seconds != null ? ` · ${t("{s} s", { s: chosen.seconds.toFixed(1) })}` : ""}
								</div>
							</>
						) : (
							<p className="text-caution text-[11px]">{t(MISSING_REFERENCE)}</p>
						)}
					</div>
					<Button variant="ghost" size="icon" className="size-6 shrink-0" aria-label={t("Remove reference")} data-remove-reference onClick={() => selectSource(null)}>
						<HugeiconsIcon icon={Cancel01Icon} className="size-3.5" />
					</Button>
				</div>
			)}
			<div className="grid min-w-0 grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] gap-1.5">
				<Select value="" onValueChange={(id) => selectSource({ from: "media", id })}>
					<SelectTrigger aria-label={`${placeholder} — ${t("Media pool")}`} className="h-7 min-w-0 px-1.5 text-[11px]" data-video-field={field} title={t("Media pool")}>
						<SelectValue placeholder={t("Media pool")} />
					</SelectTrigger>
					<SelectContent>
						{library.length === 0 && <SelectItem value="empty" disabled>{t("No compatible media")}</SelectItem>}
						{library.map((item) => (
							<SelectItem key={item.id} value={item.id} textValue={item.name} className="text-xs" data-video-option={`media:${item.name}`}>
								{soundOf(item.type, item.name)}
							</SelectItem>
						))}
					</SelectContent>
				</Select>
				<Select value="" onValueChange={(id) => { void selectTimeline(id); }}>
					<SelectTrigger aria-label={`${placeholder} — ${t("Timeline")}`} className="h-7 min-w-0 px-1.5 text-[11px]" data-reference-timeline={field} title={t("Timeline")}>
						<SelectValue placeholder={t("Timeline")} />
					</SelectTrigger>
					<SelectContent>
						{orderedClips.length === 0 && <SelectItem value="empty" disabled>{t("No compatible timeline clips")}</SelectItem>}
						{orderedClips.map(({ element, type: kind }) => (
							<SelectItem key={element.id} value={element.id} textValue={element.name} className="text-xs" data-video-option={selected.has(element.id) ? "clip" : `clip:${element.id}`}>
								{type === "image" && kind === "video" ? t("Frame of {name}", { name: element.name }) : soundOf(kind, element.name)}
							</SelectItem>
						))}
					</SelectContent>
				</Select>
				<Button variant="outline" size="sm" className="h-7 px-2 text-[11px]" data-video-option="file" onClick={() => fileInput.current?.click()}>
					{t("File")}…
				</Button>
			</div>
			{error && <p role="alert" className="text-destructive text-xs">{error}</p>}
			{busy && <p role="status" className="text-muted-foreground text-xs">{t("Preparing reference…")}</p>}
			<input
				ref={fileInput}
				type="file"
				accept={ACCEPT[type]}
				className="hidden"
				data-video-file={field}
				onChange={(e) => {
					const file = e.target.files?.[0];
					e.target.value = "";
					if (file) void selectFile(file);
				}}
			/>
		</div>
	);
}

/** Small select for a setting (shape, length, resolution). */
export function Choice({ value, options, onChange, label, field, title }: { value: string; options: string[]; onChange: (v: string) => void; label?: (v: string) => string; field: string; title: string }) {
	return (
		<Select value={value} onValueChange={onChange}>
			{/* never wider than the panel: a long choice is cut with «…» (at 294 px one stuck out) */}
			<SelectTrigger className="h-8 min-w-[4.5rem] max-w-full flex-auto overflow-hidden px-2 text-xs [&>span]:min-w-0 [&>span]:truncate" data-video-field={field} title={title}>
				<SelectValue />
			</SelectTrigger>
			<SelectContent>
				{options.map((o) => (
					<SelectItem key={o} value={o} className="text-xs" data-video-option={o}>
						{label ? label(o) : o}
					</SelectItem>
				))}
			</SelectContent>
		</Select>
	);
}

/** Upload identity: both Media handovers and picked clips can carry a range of the same file. */
export function sourceKey(source: Source | null): string {
	if (!source) return "";
	if (source.from === "file") return fileSignature(source.file);
	if (source.from === "frame") return JSON.stringify(["frame", source.mediaId, source.at]);
	const id = source.from === "media" ? source.id : source.mediaId;
	const trim = source.trim;
	// Match the millisecond precision used by pointUpload.
	return JSON.stringify([id, trim?.from.toFixed(3), trim?.length.toFixed(3)]);
}
