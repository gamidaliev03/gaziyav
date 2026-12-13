"use client";
import { isMediaPoolAsset } from "@/media/visibility";

// The inputs of a generation, picked the same way in every form (the fixed kie.ai forms and the forms built from a
// WaveSpeed model's schema): the selected timeline clip (its piece), a file in Media, or a file from the Mac.
import { type ClipboardEvent, type DragEvent, useEffect, useRef, useState } from "react";
import { Add01Icon, Cancel01Icon, Film01Icon, Folder01Icon, Image01Icon, Refresh01Icon, Upload04Icon, Video01Icon, VolumeHighIcon } from "@hugeicons/core-free-icons";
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
import { formatFrameTimestamp, formatTrimSummary, SourcePickerPopover } from "./source-picker-popover";

export type SourceType = "image" | "video" | "audio";

export type TimelineFrame = { from: "frame"; mediaId: string; name: string; at: number };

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
export function fits(type: SourceType, kind: string): boolean {
	return kind === type || (type === "audio" && kind === "video");
}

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
export function fileSeconds(file: File): Promise<number | undefined> {
	if (typeof document === "undefined" || typeof URL === "undefined" || typeof URL.createObjectURL !== "function") {
		return Promise.resolve(undefined);
	}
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
const DROP_HINT: Record<SourceType, string> = {
	image: "Drop an image or click to browse",
	video: "Drop a video or click to browse",
	audio: "Drop audio or click to browse",
};

function CompactSourceThumbnail({
	type,
	asset,
	file,
}: {
	type: SourceType;
	asset?: MediaAsset;
	file?: File;
}) {
	const [objectUrl, setObjectUrl] = useState<{ file: File; url: string } | null>(null);
	const [failedSrc, setFailedSrc] = useState<string | null>(null);

	// Prefer explicit image File (OS image upload or decoded playhead frame PNG), else cached thumbnail/image URL.
	// Strictly ZERO <video> elements and strict URL.revokeObjectURL cleanup on unmount/change!
	const provided =
		type === "audio"
			? undefined
			: asset?.thumbnailUrl ?? (type === "image" ? asset?.url : undefined);
	const objectFile =
		type === "image"
			? (file ?? (!provided ? asset?.file : undefined))
			: undefined;

	useEffect(() => {
		if (!objectFile || typeof URL === "undefined" || typeof URL.createObjectURL !== "function") {
			setObjectUrl(null);
			return;
		}
		const url = URL.createObjectURL(objectFile);
		setObjectUrl({ file: objectFile, url });
		return () => {
			URL.revokeObjectURL(url);
		};
	}, [objectFile]);

	const activeObjectUrl = objectUrl && objectUrl.file === objectFile ? objectUrl.url : undefined;
	const src =
		type === "audio"
			? undefined
			: activeObjectUrl && activeObjectUrl !== failedSrc
				? activeObjectUrl
				: provided && provided !== failedSrc
					? provided
					: undefined;

	return (
		<span
			aria-hidden="true"
			className="border-border/60 bg-muted/40 grid size-9 shrink-0 place-items-center overflow-hidden rounded-md border"
		>
			{src ? (
				// eslint-disable-next-line @next/next/no-img-element
				<img
					alt=""
					data-reference-thumbnail=""
					className="size-full object-cover"
					src={src}
					draggable={false}
					onError={() => setFailedSrc(src)}
				/>
			) : (
				<HugeiconsIcon className="size-4 text-[var(--gz-ai)]" icon={TYPE_ICON[type]} />
			)}
		</span>
	);
}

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
		<div aria-hidden="true" className="border-border/60 bg-muted/40 text-muted-foreground grid h-14 w-24 shrink-0 place-items-center overflow-hidden rounded-lg border">
			{url && url !== failed && (provided || type === "image") ? (
				// Local object URLs and Media thumbnails already belong to the active project.
				// eslint-disable-next-line @next/next/no-img-element
				<img alt="" data-reference-thumbnail className="size-full object-cover" src={url} onError={() => setFailed(url)} />
			) : url && url !== failed ? (
				<video aria-hidden="true" data-reference-thumbnail className="size-full object-cover" src={url + "#t=0.1"} muted playsInline preload="auto" onError={() => setFailed(url)} />
			) : (
				<HugeiconsIcon className="text-primary/80 size-5" icon={TYPE_ICON[type]} />
			)}
		</div>
	);
}

export function captureTimelineFrame(editor: EditorCore, clip: { element: TimelineElement }, asset: MediaAsset): TimelineFrame {
	const { element } = clip;
	const elapsed = editor.playback.getCurrentTime() - element.startTime;
	const relative = elapsed > 0 && elapsed < element.duration ? elapsed : 0;
	const retime = "retime" in element ? element.retime : undefined;
	const offset = getSourceTimeAtClipTime({ clipTime: relative, duration: element.duration, retime });
	const seconds = Math.max(0, (element.trimStart + offset) / TICKS_PER_SECOND);
	const at = asset.duration ? Math.min(seconds, Math.max(0, asset.duration - 0.001)) : seconds;
	return { from: "frame", mediaId: asset.id, at, name: `${asset.name.replace(/\.[^.]+$/, "")} · ${at.toFixed(2)}s.png` };
}

export function frameAsset(editor: EditorCore, source: TimelineFrame): MediaAsset | undefined {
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

export function frameFile(source: TimelineFrame, asset: MediaAsset, fallback: string): Promise<File> {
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
export function SourcePick({
	type,
	value,
	onChange,
	placeholder,
	field,
	optional = false,
	variant = "classic",
}: {
	type: SourceType;
	value: Source | null;
	onChange: (s: Source | null) => void;
	placeholder: string;
	field: string;
	optional?: boolean;
	variant?: "classic" | "compact";
}) {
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
	const [replacing, setReplacing] = useState(false);
	const [framePreview, setFramePreview] = useState<{ source: TimelineFrame; original: File; file?: File }>();
	useEffect(() => () => { operation.current++; }, []);
	const sourceId = value?.from === "media" ? value.id : value?.from === "clip" || value?.from === "frame" ? value.mediaId : undefined;
	const asset = assets.find((item) => item.id === sourceId);
	const captured = value?.from === "frame" ? value : null;
	const original = captured ? frameAsset(editor, captured) : undefined;
	const currentFrame = framePreview && framePreview.source === captured && framePreview.original === original?.file ? framePreview : undefined;
	// In compact mode, a valid timeline frame with its backing video asset stays chosen even if optional frame decode is unavailable (falling back to original.thumbnailUrl).
	const chosen = variant === "compact"
		? describe(editor, value, type)
		: currentFrame && !currentFrame.file
			? null
			: describe(editor, value, type);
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
		setReplacing(false);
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

	function onPaste(event: ClipboardEvent<HTMLDivElement>) {
		const files = Array.from(event.clipboardData?.files ?? []);
		if (!files.length) return;
		event.preventDefault();
		event.stopPropagation();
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
				const frame = captureTimelineFrame(editor, clip, media);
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

	if (variant === "compact") {
		const singleRole = [{ id: field, label: placeholder, accept: [type], max: 1, required: !optional, allowPlayheadFrame: type === "image" }];
		const compactTiming =
			value?.from === "frame"
				? t("Frame {time}", { time: formatFrameTimestamp(value.at) })
				: value?.from === "clip" || value?.from === "media"
					? formatTrimSummary(value.trim, chosen?.seconds, t)
					: chosen?.seconds != null
						? t("{s} s", { s: chosen.seconds.toFixed(1) })
						: null;
		const compactThumbFile =
			chosen && value?.from === "file" && value.file instanceof File
				? value.file
				: chosen && value?.from === "frame"
					? currentFrame?.file
					: undefined;
		const compactThumbAsset = chosen ? (value?.from === "frame" ? (original ?? asset) : asset) : undefined;
		return (
			<div
				className={cn(
					"relative flex min-w-0 flex-col gap-1 rounded-lg transition-colors duration-[var(--gz-dur-micro)] motion-reduce:transition-none",
					draggingOver && "bg-[var(--gz-ai-soft)] ring-2 ring-[var(--gz-ai-border)]",
				)}
				data-source-pick={field}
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
				onPaste={onPaste}
			>
				{value ? (
					<div
						className={cn(
							"flex min-h-[46px] min-w-0 items-center gap-2 rounded-lg border px-1.5 py-1",
							chosen
								? "border-[var(--gz-panel-edge,var(--border))] bg-[var(--gz-well,var(--card))]"
								: "border-[var(--gz-warn-border)] bg-[var(--gz-warn-soft)]",
						)}
						data-reference-preview={chosen ? "" : undefined}
						data-reference-missing={!chosen ? "" : undefined}
					>
						<CompactSourceThumbnail type={type} asset={compactThumbAsset} file={compactThumbFile} />
						<div className="flex min-w-0 flex-1 flex-col gap-0.5">
							{chosen ? (
								<>
									<span className="text-foreground truncate text-xs font-medium" title={chosen.name}>{chosen.name}</span>
									<div className="flex min-w-0 items-center gap-1.5 text-[10px] text-muted-foreground">
										<span className="border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)] truncate rounded border px-1 py-px font-medium text-[var(--gz-ai)]">{placeholder}</span>
										<span className="truncate">{sourceLabel}</span>
										{compactTiming && <span className="shrink-0 tabular-nums" data-source-timing="">{compactTiming}</span>}
									</div>
								</>
							) : (
								<p className="text-caution text-[11px] leading-snug font-medium">{t(MISSING_REFERENCE)}</p>
							)}
						</div>
						<div className="flex shrink-0 items-center gap-0.5">
							<SourcePickerPopover
								roles={singleRole}
								accept={[type]}
								allowBatch={false}
								remainingSlots={1}
								allowPlayheadFrame={type === "image"}
								fileInputField={field}
								onPick={(picked) => { if (picked[0]) selectSource(picked[0]); }}
								onError={(msg) => setError(msg)}
								trigger={
									<button
										type="button"
										data-replace-reference=""
										data-source-replace={field}
										aria-label={t("Replace")}
										title={t("Replace")}
										className="text-muted-foreground hover:bg-accent hover:text-foreground grid size-6 shrink-0 cursor-pointer place-items-center rounded-md transition-colors outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring"
									>
										<HugeiconsIcon icon={Refresh01Icon} className="size-3.5" />
									</button>
								}
							/>
							<button
								type="button"
								aria-label={t("Remove reference")}
								title={t("Remove reference")}
								data-remove-reference=""
								onClick={() => selectSource(null)}
								className="text-muted-foreground hover:bg-destructive/15 hover:text-destructive grid size-6 shrink-0 cursor-pointer place-items-center rounded-md transition-colors outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring"
							>
								<HugeiconsIcon icon={Cancel01Icon} className="size-3.5" />
							</button>
						</div>
					</div>
				) : (
					<div className="flex min-w-0 items-center gap-2">
						<SourcePickerPopover
							roles={singleRole}
							accept={[type]}
							allowBatch={false}
							remainingSlots={1}
							allowPlayheadFrame={type === "image"}
							fileInputField={field}
							onPick={(picked) => { if (picked[0]) selectSource(picked[0]); }}
							onError={(msg) => setError(msg)}
							trigger={
								<button
									type="button"
									data-attachment-add=""
									className="border-[var(--gz-input-border,var(--border))] bg-[var(--gz-well,var(--card))] text-foreground hover:border-[var(--gz-ai-border)] hover:bg-[var(--gz-ai-soft)] hover:text-[var(--gz-ai)] inline-flex h-8 min-w-0 cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors duration-[var(--gz-dur-micro)] outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring motion-reduce:transition-none"
								>
									<HugeiconsIcon icon={Add01Icon} className="size-3.5 shrink-0 text-[var(--gz-ai)]" />
									<span className="truncate">{placeholder}</span>
								</button>
							}
						/>
						<span className={cn(
							"shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-medium",
							optional ? "bg-accent/85 text-muted-foreground" : "border border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)] text-[var(--gz-ai)]",
						)}>
							{t(optional ? "Optional" : "Required")}
						</span>
					</div>
				)}
				{error && <p role="alert" className="text-destructive text-xs">{error}</p>}
				{busy && <p role="status" className="text-muted-foreground text-xs">{t("Preparing reference…")}</p>}
			</div>
		);
	}

	const quickSources = (
		<div className="border-border/50 bg-accent/25 grid min-w-0 grid-cols-2 gap-1.5 border-t px-2.5 py-2 @min-[19rem]/sp:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
			<Select value="" onValueChange={(id) => selectSource({ from: "media", id })}>
				<SelectTrigger
					variant="outline"
					icon={<HugeiconsIcon icon={Folder01Icon} className="size-3" />}
					aria-label={`${placeholder} — ${t("Media pool")}`}
					className="border-border/70 bg-background/80 hover:bg-accent h-7 w-full min-w-0 rounded-lg px-2 text-[11px]"
					data-video-field={field}
					data-source-media={field}
					title={t("Media pool")}
				>
					<SelectValue placeholder={t("Media")} />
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
				<SelectTrigger
					variant="outline"
					icon={<HugeiconsIcon icon={Film01Icon} className="size-3" />}
					aria-label={`${placeholder} — ${t("Timeline")}`}
					className="border-border/70 bg-background/80 hover:bg-accent h-7 w-full min-w-0 rounded-lg px-2 text-[11px]"
					data-reference-timeline={field}
					data-source-timeline={field}
					title={t("Timeline")}
				>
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
			<Button
				variant="outline"
				size="sm"
				className="border-border/70 bg-background/80 hover:bg-accent col-span-2 h-7 gap-1 rounded-lg px-2 text-[11px] font-medium @min-[19rem]/sp:col-span-1"
				data-video-option="file"
				data-source-file={field}
				onClick={() => fileInput.current?.click()}
			>
				<HugeiconsIcon icon={Upload04Icon} className="size-3 shrink-0" />
				<span className="truncate">{t("File")}…</span>
			</Button>
		</div>
	);

	const showReplace = !chosen || replacing;

	return (
		<div
			className={cn(
				"@container/sp relative flex min-w-0 flex-col overflow-hidden rounded-xl border transition-colors duration-150",
				value
					? "border-[var(--gz-panel-edge,var(--border))] bg-card shadow-2xs"
					: "border-dashed border-[var(--gz-input-border,var(--border))] bg-[var(--gz-well,var(--card))] hover:border-[var(--gz-ai-border)] hover:bg-accent/40",
				draggingOver && "border-solid border-[var(--gz-ai)] bg-[var(--gz-ai-soft)] ring-[var(--gz-ai-border)] ring-2",
			)}
			data-source-pick={field}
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
			onPaste={onPaste}
		>
			{draggingOver && (
				<div className="bg-background/85 pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center gap-1 rounded-xl backdrop-blur-[2px]" data-reference-drop-overlay>
					<div className="grid size-8 place-items-center rounded-full border border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)] text-[var(--gz-ai)]">
						<HugeiconsIcon icon={Upload04Icon} className="size-4" />
					</div>
					<span className="text-foreground text-xs font-semibold">{t("Drop to attach")}</span>
				</div>
			)}

			{value ? (
				<div className="flex min-w-0 flex-col" data-reference-preview={chosen ? "" : undefined} data-reference-missing={!chosen ? "" : undefined}>
					<div className="border-[var(--gz-divider,var(--border))] flex min-w-0 items-center gap-2 border-b px-2.5 py-1.5">
						<span className="grid size-5 shrink-0 place-items-center rounded-md border border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)] text-[var(--gz-ai)]">
							<HugeiconsIcon icon={TYPE_ICON[type]} className="size-3" />
						</span>
						<span className="text-foreground/90 min-w-0 flex-1 truncate text-[11px] font-medium" title={placeholder}>
							{placeholder}
						</span>
						<div className="flex shrink-0 items-center gap-1">
							{chosen && (
								<button
									type="button"
									aria-expanded={showReplace}
									data-replace-reference
									data-source-replace={field}
									onClick={() => setReplacing((cur) => !cur)}
									className={cn(
										"inline-flex h-6 cursor-pointer items-center gap-1 rounded-md px-1.5 text-[11px] font-medium transition-colors",
										showReplace ? "bg-[var(--gz-ai-soft)] text-[var(--gz-ai)]" : "text-muted-foreground hover:bg-accent hover:text-foreground",
									)}
									title={t("Replace")}
								>
									<HugeiconsIcon icon={Refresh01Icon} className="size-3 shrink-0" />
									<span className="hidden @min-[14rem]/sp:inline">{t("Replace")}</span>
								</button>
							)}
							<Button
								variant="ghost"
								size="icon"
								className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive size-6 shrink-0 rounded-md"
								aria-label={t("Remove reference")}
								data-remove-reference
								onClick={() => selectSource(null)}
							>
								<HugeiconsIcon icon={Cancel01Icon} className="size-3.5" />
							</Button>
						</div>
					</div>
					<div className="flex min-w-0 items-center gap-2.5 p-2.5">
						<SourceThumbnail type={type} asset={chosen ? asset : undefined} file={chosen && value.from === "file" ? value.file : currentFrame?.file} />
						<div className="flex min-w-0 flex-1 flex-col gap-1">
							{chosen ? (
								<>
									<div className="text-foreground truncate text-xs font-medium" title={chosen.name}>{chosen.name}</div>
									<div className="flex flex-wrap items-center gap-1">
										<span className="bg-accent/85 text-muted-foreground inline-flex max-w-full truncate rounded-md px-1.5 py-0.5 text-[10px] font-medium">
											{sourceLabel}
										</span>
										{chosen.seconds != null && (
											<span className="inline-flex shrink-0 rounded-md border border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--gz-ai)] tabular-nums">
												{t("{s} s", { s: chosen.seconds.toFixed(1) })}
											</span>
										)}
									</div>
								</>
							) : (
								<p className="text-caution text-[11px] leading-snug font-medium">{t(MISSING_REFERENCE)}</p>
							)}
						</div>
					</div>
					{showReplace && quickSources}
				</div>
			) : (
				<>
					<div className="flex min-w-0 items-center gap-2 px-2.5 pt-2.5 pb-1.5">
						<span className="grid size-6 shrink-0 place-items-center rounded-lg border border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)] text-[var(--gz-ai)]">
							<HugeiconsIcon icon={TYPE_ICON[type]} className="size-3.5" />
						</span>
						<span className="text-foreground min-w-0 flex-1 truncate text-xs font-medium" title={placeholder}>{placeholder}</span>
						<span className={cn(
							"shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-medium",
							optional ? "bg-accent/85 text-muted-foreground" : "border border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)] text-[var(--gz-ai)]",
						)}>
							{t(optional ? "Optional" : "Required")}
						</span>
					</div>
					<button
						type="button"
						data-reference-dropzone={field}
						onClick={() => fileInput.current?.click()}
						className="group border-border/55 bg-background/55 hover:border-[var(--gz-ai-border)] hover:bg-[var(--gz-ai-soft)]/50 focus-visible:ring-ring mx-2.5 mb-2 flex min-w-0 cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border px-2.5 py-2.5 text-center transition-colors outline-none focus-visible:ring-2"
					>
						<span className="bg-accent/85 text-muted-foreground group-hover:bg-[var(--gz-ai-soft)] group-hover:text-[var(--gz-ai)] grid size-7 place-items-center rounded-full transition-colors">
							<HugeiconsIcon icon={Upload04Icon} className="size-3.5" />
						</span>
						<span className="text-muted-foreground group-hover:text-foreground text-[11px] leading-snug break-words transition-colors">
							{t(DROP_HINT[type])}
						</span>
					</button>
					{quickSources}
				</>
			)}

			{error && <p role="alert" className="text-destructive px-2.5 pb-2 text-xs">{error}</p>}
			{busy && <p role="status" className="text-muted-foreground px-2.5 pb-2 text-xs">{t("Preparing reference…")}</p>}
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
export function Choice({
	value,
	options,
	onChange,
	label,
	field,
	title,
	icon,
	caption,
	className,
	dataPointField,
}: {
	value: string;
	options: string[];
	onChange: (v: string) => void;
	label?: (v: string) => string;
	field: string;
	title: string;
	icon?: Parameters<typeof HugeiconsIcon>[0]["icon"];
	caption?: string;
	className?: string;
	dataPointField?: string;
}) {
	return (
		<Select value={value} onValueChange={onChange}>
			{/* never wider than the panel: a long choice is cut with «…» (at 294 px one stuck out) */}
			<SelectTrigger
				variant="outline"
				icon={icon ? <HugeiconsIcon icon={icon} className="size-3.5 text-[var(--gz-ai)]" /> : undefined}
				className={cn(
					caption ? "h-10 py-1" : "h-8",
					"border-[var(--gz-input-border,var(--border))] bg-[var(--gz-well,var(--card))] hover:border-[var(--gz-ai-border)] hover:bg-accent/60 min-w-[4.75rem] max-w-full flex-auto overflow-hidden rounded-lg px-2.5 text-xs shadow-2xs transition-colors [&>span]:min-w-0 [&>span]:truncate",
					className,
				)}
				data-video-field={field}
				data-point-field={dataPointField}
				title={title}
			>
				{caption ? (
					<div className="flex min-w-0 flex-col items-start text-left leading-tight">
						<span className="text-muted-foreground max-w-full truncate text-[9px] font-medium tracking-wide uppercase">{caption}</span>
						<span className="text-foreground max-w-full truncate text-xs font-medium"><SelectValue /></span>
					</div>
				) : (
					<SelectValue />
				)}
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
