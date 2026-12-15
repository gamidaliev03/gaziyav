"use client";
import { DEMO } from "@/demo/flag";
import { browserStep } from "../browser-step";
import { BrowserNodeStep } from "./browser-step";
import { isMediaPoolAsset } from "@/media/visibility";

// A node's own controls, under its source switch: the words, the unified source picker (a file, a Media item, or a
// timeline clip), or the generator's settings — the SAME lists the left panel uses (pointModels for pictures and
// video, the voice model and voice picker of the Voice panel, the lipsync models of the Lipsync window, the
// Translator's languages). Every value lives in the node's params/source (params.ts/model.ts), so it is saved with the
// board as plain JSON and undone with it — never raw File objects or cloud IDs.
import {
	Add01Icon,
	AlertCircleIcon,
	ArrowDown01Icon,
	ArrowUp01Icon,
	AspectRatioIcon,
	Cancel01Icon,
	Clock01Icon,
	Film01Icon,
	Folder01Icon,
	MaximizeScreenIcon,
	Refresh01Icon,
	Search01Icon,
	SlidersHorizontalIcon,
	SparklesIcon,
	Upload04Icon,
} from "@hugeicons/core-free-icons";
import { type DragEvent, type KeyboardEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { DUB_LANGUAGES } from "@/assist/languages";
import { type Kind, type PointModel, usePoint } from "@/cloud/client";
import { Choice } from "@/cloud/components/source-pick";
import { useAssetUrl } from "@/components/editor/panels/assets/source/tile-media";
import { Button } from "@/components/ui/button";
import { HugeiconsIcon, type IconSvgElement } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { EditorCore } from "@/core";
import { useEditor } from "@/editor/use-editor";
import { unitPrice, useChoice } from "@/fal/client";
import { type FalModel, priceLine, usd } from "@/fal/models";
import { type VideoMode, videoModelsFor } from "@/fal/video";
import { AddVoiceDialog, removeSavedVoice, useAllSavedVoices } from "@/generate/components/my-voices";
import { VoiceLanguage } from "@/generate/components/voice-language";
import { myCards, platformCards, useVoiceLang, VoicePicker } from "@/generate/components/voice-picker";
import { useCanAddVoice } from "@/generate/service-voices";
import { useDesignedVoiceCards } from "@/generate/voice-design";
import { useLang, useT } from "@/i18n";
import { mediaTypeFromExtension } from "@/media/convert";
import { getMediaTypeFromFile } from "@/media/media-utils";
import type { MediaAsset } from "@/media/types";
import { modalParam } from "@/modal/models";
import { smartFilter } from "@/search/smart";
import { importToMedia } from "@/studio/client/editor-bridge";
import { useStudioStore } from "@/studio/client/studio-store";
import type { TimelineElement, TimelineTrack } from "@/timeline";
import { cn } from "@/utils/ui";
import { mediaTimeToSeconds } from "@/wasm";
import { type WsField, type WsGenModel, wsLabel } from "@/wavespeed/schema";
import { platformOf, sharesVoices } from "@/wavespeed/voice-platforms";
import { generationInput } from "../generation";
import { type Board, type BoardNode, edgesInto, MODES, modeOf, nodeById, type NodeMode, OUT_TYPE, type SourceRef } from "../model";
import { nodeLipModel, nodeLipModels, nodeVoiceId, nodeVoiceModel, nodeVoiceModels, obj, PARAM, str, unsupportedNodeModel, videoModeOf } from "../params";
import { modelInMode, modelsFor as nodeModelList } from "../run/cloud";
import { shownBoard, useNodesStore } from "../store";
import { clipSource, selectedClipFor } from "./clip-source";
import { KIND_ACCENT, KIND_ICON, kindName, TYPE_DOT } from "./kinds";
import { NodeModelSelect, providerBadge } from "./model-select";

/** Everything inside a card that takes the pointer is «nodrag nowheel»: the board does not move under a press there. */
export const FIELD = "nodrag nowheel";

const ACCEPT: Record<string, string> = {
	audio: "audio/*,video/mp4,video/quicktime,.mp3,.wav,.m4a,.aac",
	picture: "image/png,image/jpeg,image/webp,image/heic",
	video: "video/mp4,video/quicktime,video/webm,.mp4,.mov,.m4v,.webm",
};

const UPLOAD_EXTS: Record<string, string> = {
	audio: "MP3 · WAV · M4A",
	picture: "PNG · JPG · WebP",
	video: "MP4 · MOV · WebM",
};

/** Micro-label & icon for primary model parameters so users never stare at unlabeled 16:9 / 1k / 5 s boxes. */
function paramMeta(role: WsField["role"] | "quality" | undefined, fallback: string): { icon: IconSvgElement; label: string } {
	switch (role) {
		case "aspect":
			return { icon: AspectRatioIcon, label: "Aspect" };
		case "duration":
			return { icon: Clock01Icon, label: "Duration" };
		case "resolution":
			return { icon: SparklesIcon, label: "Resolution" };
		case "quality":
			return { icon: SparklesIcon, label: "Quality" };
		case "size":
			return { icon: MaximizeScreenIcon, label: "Size" };
		default:
			return { icon: SlidersHorizontalIcon, label: fallback };
	}
}

/** Media items a kind can be (a sound may be a video's own sound). */
export const mediaFits = (kind: BoardNode["kind"], type: string) =>
	kind === "picture" ? type === "image" : kind === "video" ? type === "video" : kind === "audio" ? type === "audio" || type === "video" : false;

/** Detects a local file's media type via MIME with extension fallback (e.g. macOS HEIC or empty-MIME drops). */
export function detectUploadMediaType(file: File): ReturnType<typeof getMediaTypeFromFile> {
	return getMediaTypeFromFile({ file }) ?? mediaTypeFromExtension(file.name);
}

/** Whether a local file matches the node's kind before importing it into the Media pool. */
export function fileFitsNodeKind(kind: BoardNode["kind"], file: File): boolean {
	const detected = detectUploadMediaType(file);
	return !!detected && mediaFits(kind, detected);
}

const setParams = (id: string, patch: Record<string, unknown>) => useNodesStore.getState().setParams(id, patch);

function Words({ node, name, placeholder, rows = 3, maxLength = 5000 }: { node: BoardNode; name: string; placeholder: string; rows?: number; maxLength?: number }) {
	const t = useT();
	return (
		<Textarea
			value={str(node.params[name])}
			onChange={(e) => setParams(node.id, { [name]: e.target.value })}
			placeholder={t(placeholder)}
			rows={rows}
			maxLength={maxLength}
			className={cn(
				FIELD,
				"border-[var(--gz-input-border,var(--border))] bg-[var(--gz-well,var(--input))] placeholder:text-muted-foreground/60 focus-visible:border-[var(--gz-ai)] focus-visible:ring-[var(--gz-ai-soft)] min-h-[4.25rem] resize-none rounded-lg px-2.5 py-2 text-xs leading-relaxed transition-colors",
			)}
			data-node-field={name}
		/>
	);
}

/** Whether a node kind uses the unified media source picker (`picture`, `video`, `audio`). */
export function isMediaSourceKind(kind: BoardNode["kind"]): boolean {
	return kind === "picture" || kind === "video" || kind === "audio";
}

/** Whether a persisted node mode is a source mode (`file`, `media`, or `timeline`). */
export function isSourceMode(mode: NodeMode | undefined): mode is "file" | "media" | "timeline" {
	return mode === "file" || mode === "media" || mode === "timeline";
}

/** Formats seconds as `m:ss` (e.g. `0:02`, `1:14`). */
export function formatClockTime(seconds: number): string {
	const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
	const whole = Math.floor(safe);
	const mins = Math.floor(whole / 60);
	const secs = whole % 60;
	return `${mins}:${String(secs).padStart(2, "0")}`;
}

type Tr = (key: string, vars?: Record<string, string | number>) => string;

/** Formats duration succinctly (`6 s` / `6 с`, `4.2 s`, `1:05`). Uses `t("{s} s")` when provided for locale parity. */
export function formatShortDuration(seconds: number, t?: Tr): string {
	const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
	if (safe >= 60) return formatClockTime(safe);
	const rounded = Math.round(safe * 10) / 10;
	const numText = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
	return t ? t("{s} s", { s: numText }) : `${numText} s`;
}

/** Formats a timeline trim range (`0:02–0:08 · 6 s`) or fallback media duration (`6 s`). */
export function formatTrimSummary(trim?: { from: number; length: number }, fallbackDuration?: number, t?: Tr): string | null {
	if (trim && trim.length > 0) {
		const start = formatClockTime(trim.from);
		const end = formatClockTime(trim.from + trim.length);
		return `${start}–${end} · ${formatShortDuration(trim.length, t)}`;
	}
	if (fallbackDuration && fallbackDuration > 0) {
		return formatShortDuration(fallbackDuration, t);
	}
	return null;
}

/** Semantic media-type badge key for a node source chip (`Photo` / `Video` / `Audio` / `Sound`). */
export function sourceTypeBadge(kind: BoardNode["kind"], assetType?: string): string {
	if (kind === "picture") return "Photo";
	if (kind === "video") return "Video";
	if (kind === "audio") return assetType === "video" ? "Sound" : "Audio";
	return "Text";
}

/**
 * Graph-safe source pick commit: atomically persists ONLY JSON-serializable `SourceRef` (never raw `File`/cloud URLs)
 * and updates `mode` (`"file" | "media" | "timeline"`) in ONE single undoable history step so saved boards reload
 * identically and 1-step Undo restores the exact previous source & mode.
 */
export function applyNodeSourcePick(
	nodeId: string,
	targetMode: "file" | "media" | "timeline",
	source: SourceRef,
): boolean {
	const state = useNodesStore.getState();
	const board = shownBoard(state);
	const current = board ? nodeById(board, nodeId) : undefined;
	if (!current || !MODES[current.kind].includes(targetMode)) return false;
	state.setSourceWithMode(nodeId, targetMode, source);
	return true;
}

/**
 * Graph-safe source clear: clears ONLY the node's own local source pick (`node.source` + derived picked `output`).
 * NEVER changes `node.mode`, NEVER disconnects wires, NEVER deletes Media assets or Timeline clips.
 */
export function clearNodeSource(nodeId: string): void {
	useNodesStore.getState().setSource(nodeId, undefined);
}

/**
 * Graph-safe wire disconnect: removes ONLY the specified edge in 1 undo step.
 * NEVER clears the upstream node's source or deletes any Media asset or Timeline clip.
 */
export function disconnectNodeWire(edgeId: string): void {
	useNodesStore.getState().disconnect([edgeId]);
}

/** Semantic role label key aligned with AI Composer for a wired node input port. */
export function wiredRoleLabel(
	nodeKind: BoardNode["kind"],
	portId: string,
	opts?: { videoMode?: VideoMode; feederKind?: BoardNode["kind"] },
): string {
	switch (portId) {
		case "prompt":
			return "Prompt";
		case "text":
			return "Text";
		case "idea":
			return "Idea";
		case "start":
			return opts?.videoMode === "avatar" ? "Portrait" : "First frame";
		case "end":
			return "Last frame";
		case "refs":
			return "References";
		case "clip":
			return "Source clip";
		case "sound":
			return opts?.feederKind === "voice" ? "Voice" : "Sound";
		case "face":
			return "Video or picture";
		case "video":
			return nodeKind === "dub" ? "Source video" : "Source clip";
		default:
			return "Source";
	}
}

/** Resolves the current media asset ID of an upstream feeder node (active output take first, then picked source). */
export function feederMediaId(feeder: BoardNode): string | undefined {
	if (feeder.output?.mediaId) return feeder.output.mediaId;
	if (feeder.source?.from === "media") return feeder.source.id;
	if (feeder.source?.from === "clip" && feeder.source.mediaId) return feeder.source.mediaId;
	return undefined;
}

const TEXT_INPUT_PORTS = new Set(["prompt", "text", "idea"]);

/** Compact wired-source badge shown when a text/prompt/idea port is fed by an upstream node, with explicit Disconnect. */
function WiredTextBanner({ node, board, portId }: { node: BoardNode; board: Board; portId: "prompt" | "text" | "idea" }) {
	const t = useT();
	const edge = edgesInto(board, node.id).find((e) => e.to.port === portId);
	const feeder = edge ? nodeById(board, edge.from.node) : undefined;
	if (!edge || !feeder) return null;
	const feederTitle = feeder.title || t(kindName(feeder.kind));
	const roleText = t(wiredRoleLabel(node.kind, portId, { feederKind: feeder.kind }));
	const snippet = feeder.output?.text?.trim() || (typeof feeder.params.text === "string" ? feeder.params.text.trim() : "");
	const accent = KIND_ACCENT[feeder.kind];

	return (
		<div
			className={cn(FIELD, "border-border/75 bg-accent/25 flex min-w-0 items-start gap-2 rounded-lg border px-2.5 py-1.5")}
			data-node-wired-banner={portId}
			data-node-wired-from={feeder.id}
			data-node-wired-edge={edge.id}
			data-node-wired-prompt={portId === "prompt" ? "" : undefined}
			data-node-wired-text={portId === "text" ? "" : undefined}
		>
			<span className={cn("mt-1.5 size-2 shrink-0 rounded-full", TYPE_DOT.text)} aria-hidden="true" />
			<div className="flex min-w-0 flex-1 flex-col gap-0.5">
				<span className="flex min-w-0 flex-wrap items-center gap-1 text-[11px] leading-tight">
					<span className="text-muted-foreground font-medium">← {roleText}</span>
					<span className={cn("inline-flex max-w-full items-center gap-1 rounded-full border px-1.5 py-px text-[10px] font-medium", accent.pill)}>
						<span className="truncate">{feederTitle}</span>
					</span>
				</span>
				{snippet && (
					<span className="text-muted-foreground truncate text-[11px] leading-snug" title={snippet} data-node-wired-preview data-no-translate>
						{snippet}
					</span>
				)}
			</div>
			<button
				type="button"
				onClick={() => disconnectNodeWire(edge.id)}
				aria-label={t("Disconnect")}
				title={t("Disconnect")}
				className={cn(
					FIELD,
					"border-border/75 bg-background/80 text-muted-foreground hover:border-destructive/40 hover:bg-destructive/10 hover:text-destructive grid size-6 shrink-0 cursor-pointer place-items-center rounded-md border transition-colors outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring",
				)}
				data-node-wire-disconnect={edge.id}
			>
				<HugeiconsIcon icon={Cancel01Icon} className="size-3" />
			</button>
		</div>
	);
}

/**
 * Compact semantic role preview strip for wired upstream media inputs (`First frame`, `Last frame`, `References (N)`,
 * `Source clip`, `Source video`, `Voice`, `Portrait`, `Video or picture`) with cached take thumbnails and explicit
 * keyboard-accessible Disconnect buttons (strictly separate from clearing a local source — Risk #6).
 */
function WiredInputsStrip({
	node,
	board,
	videoMode,
}: {
	node: BoardNode;
	board: Board;
	videoMode?: VideoMode;
}) {
	const t = useT();
	const assets = useEditor((e) => e.media.getAssets(), ["media"]);
	const assetById = useMemo(() => new Map(assets.map((asset) => [asset.id, asset])), [assets]);

	const mediaEdges = edgesInto(board, node.id).filter((edge) => !TEXT_INPUT_PORTS.has(edge.to.port));
	if (!mediaEdges.length) return null;

	const portTotals = new Map<string, number>();
	for (const edge of mediaEdges) {
		portTotals.set(edge.to.port, (portTotals.get(edge.to.port) ?? 0) + 1);
	}
	const portIndex = new Map<string, number>();

	return (
		<div className="flex min-w-0 flex-col gap-1.5" data-node-wired-strip={node.kind}>
			{mediaEdges.map((edge) => {
				const feeder = nodeById(board, edge.from.node);
				if (!feeder) return null;
				const total = portTotals.get(edge.to.port) ?? 1;
				const idx = (portIndex.get(edge.to.port) ?? 0) + 1;
				portIndex.set(edge.to.port, idx);

				const mediaId = feederMediaId(feeder);
				const asset = mediaId ? (assetById.get(mediaId) ?? null) : null;
				const feederTitle = feeder.title || t(kindName(feeder.kind));
				const baseRole = t(wiredRoleLabel(node.kind, edge.to.port, { videoMode, feederKind: feeder.kind }));
				const roleLabel = total > 1 ? `${baseRole} (${idx}/${total})` : baseRole;
				const accent = KIND_ACCENT[feeder.kind];
				const dotClass = TYPE_DOT[OUT_TYPE[feeder.kind]];
				const trim = feeder.output?.trim ?? (feeder.source?.from === "clip" ? feeder.source.trim : undefined);
				const rangeSummary = formatTrimSummary(trim, feeder.output?.seconds ?? asset?.duration, t);
				const hasTake = !!feeder.output?.mediaId;

				return (
					<div
						key={edge.id}
						className={cn(
							FIELD,
							"border-border/75 bg-accent/25 flex min-w-0 items-center gap-2 rounded-xl border p-1.5",
						)}
						data-node-wired-item={edge.id}
						data-node-wired-port={edge.to.port}
						data-node-wired-from={feeder.id}
						data-node-wired-media={mediaId ?? ""}
					>
						<CachedMediaThumb asset={asset} kind={feeder.kind} size="sm" />
						<div className="flex min-w-0 flex-1 flex-col gap-0.5">
							<span className="flex min-w-0 items-center gap-1 text-[10px] leading-tight">
								<span className={cn("size-1.5 shrink-0 rounded-full", dotClass)} aria-hidden="true" />
								<span className={cn("inline-flex shrink-0 items-center rounded border px-1 py-px font-medium", accent.pill)} data-node-wired-role>
									{roleLabel}
								</span>
								{hasTake && (
									<span className="bg-constructive size-1.5 shrink-0 rounded-full" title={t("Ready")} aria-hidden="true" />
								)}
							</span>
							<span className="text-foreground flex min-w-0 items-center gap-1 text-[11px] leading-tight">
								<span className="truncate font-medium" title={feederTitle}>
									← {feederTitle}
								</span>
								{rangeSummary && (
									<span className="text-muted-foreground shrink-0 text-[10px] tabular-nums" data-node-wired-range>
										· {rangeSummary}
									</span>
								)}
							</span>
						</div>
						<button
							type="button"
							onClick={() => disconnectNodeWire(edge.id)}
							aria-label={t("Disconnect")}
							title={t("Disconnect")}
							className={cn(
								FIELD,
								"border-border/75 bg-background/80 text-muted-foreground hover:border-destructive/40 hover:bg-destructive/10 hover:text-destructive grid size-6.5 shrink-0 cursor-pointer place-items-center rounded-md border transition-colors outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring",
							)}
							data-node-wire-disconnect={edge.id}
						>
							<HugeiconsIcon icon={Cancel01Icon} className="size-3" />
						</button>
					</div>
				);
			})}
		</div>
	);
}

/**
 * Cached media thumbnail for chips, picker rows, and wired-source previews.
 * Strictly reuses pre-cached thumbnails (`asset.thumbnailUrl`) or image URLs (`useAssetUrl` for photos).
 * NEVER mounts `<video>` elements or triggers extra video decoding.
 */
export function CachedMediaThumb({
	asset,
	kind,
	size = "md",
	missing = false,
	className,
}: {
	asset: MediaAsset | null;
	kind: BoardNode["kind"];
	size?: "xs" | "sm" | "md";
	missing?: boolean;
	className?: string;
}) {
	const [failedSrc, setFailedSrc] = useState<string | null>(null);
	const needsImageUrl = asset?.type === "image" && !asset.thumbnailUrl;
	const imageUrl = useAssetUrl(needsImageUrl ? asset : null);
	const src =
		asset?.type === "audio"
			? null
			: asset?.type === "video"
				? (asset.thumbnailUrl ?? null)
				: asset?.type === "image"
					? (asset.thumbnailUrl ?? imageUrl)
					: null;
	const accent = KIND_ACCENT[kind];
	const boxSize = size === "xs" ? "size-4 rounded" : size === "sm" ? "size-9 rounded-md" : "size-11 rounded-lg";
	const iconWrap = size === "xs" ? "size-3" : size === "sm" ? "size-5 rounded" : "size-6 rounded-md";
	const iconSize = size === "xs" ? "size-2.5" : size === "sm" ? "size-3.5" : "size-4";

	return (
		<span
			aria-hidden="true"
			data-node-cached-thumb={size}
			className={cn(
				"border-border/60 bg-[var(--gz-well,var(--muted))]/70 relative grid shrink-0 place-items-center overflow-hidden border",
				boxSize,
				missing && "border-destructive/40 bg-destructive/10",
				className,
			)}
		>
			{src && src !== failedSrc ? (
				// eslint-disable-next-line @next/next/no-img-element
				<img
					src={src}
					alt=""
					draggable={false}
					loading="lazy"
					className="size-full object-cover"
					onError={() => setFailedSrc(src)}
				/>
			) : missing ? (
				<HugeiconsIcon icon={AlertCircleIcon} className={cn(iconSize, "text-destructive")} />
			) : (
				<span className={cn("grid place-items-center", iconWrap, accent.icon)}>
					<HugeiconsIcon icon={KIND_ICON[kind]} className={iconSize} />
				</span>
			)}
		</span>
	);
}

type NodePickerTab = "timeline" | "media";

interface NodeTimelineClipEntry {
	ref: Extract<SourceRef, { from: "clip" }>;
	trackLabel: string;
	asset: MediaAsset | null;
	selected: boolean;
	durationSec?: number;
}

function trackTypeLabel(type: TimelineTrack["type"]): string {
	switch (type) {
		case "video":
			return "Video";
		case "audio":
			return "Audio";
		case "text":
			return "Text";
		case "effect":
			return "Effect";
		default:
			return "Overlay";
	}
}

/**
 * Unified `+` Source Picker popover for Node Canvas source nodes (`picture`, `video`, `audio`):
 * Timeline / Media pool / Upload a file, with search, cached thumbnails, trim×speed display,
 * upward collision flip, and full keyboard navigation without leaking shortcuts to the canvas.
 */
function NodeSourcePopover({
	node,
	open,
	onOpenChange,
	onBrowseFile,
	busy,
	trigger,
}: {
	node: BoardNode;
	open: boolean;
	onOpenChange: (open: boolean) => void;
	onBrowseFile: () => void;
	busy: boolean;
	trigger: ReactNode;
}) {
	const t = useT();
	const assets = useEditor((e) => e.media.getAssets(), ["media"]);
	const tracks = useEditor((e) => e.scenes.getActiveSceneOrNull()?.tracks ?? null, ["scenes", "timeline"]);
	const selection = useEditor((e) => e.selection.getSelectedElements(), ["selection"]);

	const [tab, setTab] = useState<NodePickerTab>("timeline");
	const [query, setQuery] = useState("");
	const [activeIndex, setActiveIndex] = useState(0);
	const [autoSide, setAutoSide] = useState<"top" | "bottom">("bottom");
	const triggerRef = useRef<HTMLButtonElement>(null);
	const timelineTabRef = useRef<HTMLButtonElement>(null);
	const mediaTabRef = useRef<HTMLButtonElement>(null);
	const searchRef = useRef<HTMLInputElement>(null);
	const listRef = useRef<HTMLDivElement>(null);

	const assetById = useMemo(() => new Map(assets.map((asset) => [asset.id, asset])), [assets]);
	const selectedElementIds = useMemo(() => new Set(selection.map((entry) => entry.elementId)), [selection]);

	const timelineEntries = useMemo<NodeTimelineClipEntry[]>(() => {
		if (!tracks) return [];
		const orderedTracks: Array<{ track: TimelineTrack; isMain: boolean }> = [
			{ track: tracks.main, isMain: true },
			...tracks.overlay.map((track) => ({ track, isMain: false })),
			...tracks.audio.map((track) => ({ track, isMain: false })),
		];
		const entries: NodeTimelineClipEntry[] = [];
		for (const { track, isMain } of orderedTracks) {
			const trackLabel = track.label || track.name || t(isMain ? "Main" : trackTypeLabel(track.type));
			for (const element of track.elements as TimelineElement[]) {
				const ref = clipSource(element, track.id, node.kind);
				if (!ref) continue;
				const asset = ref.mediaId ? (assetById.get(ref.mediaId) ?? null) : null;
				if (node.kind !== "text" && !asset) continue;
				const durationSec =
					ref.trim?.length ??
					(element.type !== "image" && element.type !== "text" ? mediaTimeToSeconds({ time: element.duration }) : undefined);
				entries.push({
					ref,
					trackLabel,
					asset,
					selected: selectedElementIds.has(element.id),
					durationSec,
				});
			}
		}
		entries.sort((a, b) => Number(b.selected) - Number(a.selected));
		return entries;
	}, [tracks, assetById, node.kind, selectedElementIds, t]);

	const compatibleMedia = useMemo(() => {
		const currentId = node.source?.from === "media" ? node.source.id : undefined;
		return assets.filter(
			(asset) => (isMediaPoolAsset(asset) || asset.id === currentId) && mediaFits(node.kind, asset.type),
		);
	}, [assets, node.kind, node.source]);

	const filteredMedia = useMemo(() => {
		return smartFilter({
			items: compatibleMedia,
			query,
			fields: (asset) => [asset.name, asset.type],
		});
	}, [compatibleMedia, query]);

	const mode = modeOf(node);

	const handleOpenChange = (next: boolean) => {
		if (next) {
			if (typeof window !== "undefined") {
				const rect = triggerRef.current?.getBoundingClientRect();
				if (rect) {
					const spaceBelow = window.innerHeight - rect.bottom;
					const spaceAbove = rect.top;
					setAutoSide(spaceBelow < 280 && spaceAbove > spaceBelow ? "top" : "bottom");
				}
			}
			const preferred: NodePickerTab =
				mode === "timeline"
					? "timeline"
					: mode === "media"
						? "media"
						: timelineEntries.length > 0
							? "timeline"
							: "media";
			setTab(preferred);
			setQuery("");
			setActiveIndex(0);
		}
		onOpenChange(next);
	};

	useEffect(() => {
		setActiveIndex(0);
	}, [tab, query]);

	useEffect(() => {
		if (!open) return;
		const activeEl = listRef.current?.querySelector<HTMLElement>('[data-node-picker-active="true"]');
		activeEl?.scrollIntoView?.({ block: "nearest" });
	}, [open, tab, activeIndex]);

	const pickTimeline = (entry: NodeTimelineClipEntry) => {
		applyNodeSourcePick(node.id, "timeline", entry.ref);
		onOpenChange(false);
	};

	const pickMedia = (asset: MediaAsset) => {
		applyNodeSourcePick(node.id, "media", { from: "media", id: asset.id });
		onOpenChange(false);
	};

	const focusTab = (next: NodePickerTab) => {
		setTab(next);
		(next === "timeline" ? timelineTabRef : mediaTabRef).current?.focus();
	};

	const onContentKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
		if (event.key === "Escape") return;
		event.stopPropagation();
		if (event.nativeEvent.isComposing || event.keyCode === 229) return;

		const target = event.target instanceof HTMLElement ? event.target : null;
		const total = tab === "timeline" ? timelineEntries.length : filteredMedia.length;

		if ((event.key === "ArrowDown" || event.key === "ArrowUp") && total > 0) {
			event.preventDefault();
			const nextIndex = event.key === "ArrowDown" ? (activeIndex + 1) % total : (activeIndex - 1 + total) % total;
			setActiveIndex(nextIndex);
			if (target?.closest("[data-node-picker-clip], [data-node-picker-media]")) {
				const options = listRef.current?.querySelectorAll<HTMLElement>("[data-node-picker-clip], [data-node-picker-media]");
				options?.[nextIndex]?.focus();
			}
			return;
		}

		if (event.key === "Enter" && total > 0) {
			// Keep explicit action buttons (Close, Upload a file, Clear search) and focused option buttons on native Enter.
			if (
				target?.closest(
					"[data-node-picker-close], [data-node-picker-computer], [data-node-picker-search-clear], [data-node-picker-clip], [data-node-picker-media]",
				)
			) {
				return;
			}
			event.preventDefault();
			if (tab === "timeline" && timelineEntries[activeIndex]) {
				pickTimeline(timelineEntries[activeIndex]);
			} else if (tab === "media" && filteredMedia[activeIndex]) {
				pickMedia(filteredMedia[activeIndex]);
			}
		}
	};

	const onTabListKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
		if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
			event.preventDefault();
			event.stopPropagation();
			focusTab(tab === "timeline" ? "media" : "timeline");
			return;
		}
		if (event.key === "Home") {
			event.preventDefault();
			event.stopPropagation();
			focusTab("timeline");
			return;
		}
		if (event.key === "End") {
			event.preventDefault();
			event.stopPropagation();
			focusTab("media");
		}
	};

	return (
		<Popover open={open} onOpenChange={handleOpenChange}>
			<PopoverTrigger ref={triggerRef} asChild>
				{trigger}
			</PopoverTrigger>
			<PopoverContent
				side={autoSide}
				align="start"
				sideOffset={6}
				collisionPadding={8}
				avoidCollisions
				data-canvas-popup={open ? "" : undefined}
				data-node-source-popover=""
				aria-label={t("Source")}
				onKeyDown={onContentKeyDown}
				className={cn(
					FIELD,
					"border-[var(--gz-panel-edge,var(--border))] flex max-h-[min(22rem,var(--radix-popover-content-available-height))] w-[min(20rem,calc(100vw-1rem))] flex-col overflow-hidden rounded-xl p-0",
				)}
			>
				{/* Header: Timeline | Media pool tabs + Close + direct Upload a file */}
				<div className="border-[var(--gz-divider,var(--border))] flex shrink-0 flex-col gap-1.5 border-b px-2.5 pt-2 pb-2">
					<div className="flex items-center gap-1.5">
						<div
							role="tablist"
							aria-label={t("Source")}
							onKeyDown={onTabListKeyDown}
							className="bg-[var(--gz-well,var(--muted))]/70 grid min-w-0 flex-1 grid-cols-2 gap-0.5 rounded-lg p-0.5"
						>
							<button
								ref={timelineTabRef}
								type="button"
								role="tab"
								tabIndex={tab === "timeline" ? 0 : -1}
								aria-selected={tab === "timeline"}
								data-node-picker-tab="timeline"
								onClick={() => setTab("timeline")}
								className={cn(
									FIELD,
									"inline-flex h-7 min-w-0 cursor-pointer items-center justify-center gap-1.5 rounded-md px-2 text-xs font-medium transition-colors outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring",
									tab === "timeline" ? "bg-background text-foreground shadow-2xs" : "text-muted-foreground hover:text-foreground",
								)}
							>
								<HugeiconsIcon icon={Film01Icon} className="size-3.5 shrink-0" />
								<span className="truncate">{t("Timeline")}</span>
							</button>
							<button
								ref={mediaTabRef}
								type="button"
								role="tab"
								tabIndex={tab === "media" ? 0 : -1}
								aria-selected={tab === "media"}
								data-node-picker-tab="media"
								onClick={() => setTab("media")}
								className={cn(
									FIELD,
									"inline-flex h-7 min-w-0 cursor-pointer items-center justify-center gap-1.5 rounded-md px-2 text-xs font-medium transition-colors outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring",
									tab === "media" ? "bg-background text-foreground shadow-2xs" : "text-muted-foreground hover:text-foreground",
								)}
							>
								<HugeiconsIcon icon={Folder01Icon} className="size-3.5 shrink-0" />
								<span className="truncate">{t("Media pool")}</span>
							</button>
						</div>
						<button
							type="button"
							data-node-picker-close
							aria-label={t("Close")}
							title={t("Close")}
							onClick={() => onOpenChange(false)}
							className={cn(
								FIELD,
								"text-muted-foreground hover:bg-accent hover:text-foreground grid size-7 shrink-0 cursor-pointer place-items-center rounded-md transition-colors outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring",
							)}
						>
							<HugeiconsIcon icon={Cancel01Icon} className="size-3.5" />
						</button>
					</div>

					<button
						type="button"
						disabled={busy}
						data-node-picker-computer
						onClick={() => {
							onOpenChange(false);
							onBrowseFile();
						}}
						className={cn(
							FIELD,
							"border-border/80 bg-background/80 text-foreground hover:border-[var(--gz-ai-border)] hover:bg-[var(--gz-ai-soft)] inline-flex h-7 w-full min-w-0 cursor-pointer items-center justify-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring disabled:opacity-50",
						)}
					>
						<HugeiconsIcon icon={Upload04Icon} className="size-3.5 shrink-0 text-[var(--gz-ai)]" />
						<span className="truncate">{t(busy ? "Adding…" : "Upload a file")}</span>
					</button>
				</div>

				{/* Timeline Tab Panel */}
				{tab === "timeline" && (
					<div
						ref={listRef}
						role="tabpanel"
						data-node-picker-panel="timeline"
						className="scrollbar-thin flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto p-2"
					>
						{timelineEntries.length === 0 ? (
							<div
								data-node-picker-empty-timeline
								className="text-muted-foreground flex flex-col items-center justify-center gap-1 px-3 py-5 text-center text-xs"
							>
								<HugeiconsIcon icon={Film01Icon} className="size-5 opacity-60" />
								<span>{t("No compatible timeline clips")}</span>
							</div>
						) : (
							timelineEntries.map((entry, idx) => {
								const rangeText = formatTrimSummary(entry.ref.trim, entry.durationSec, t);
								const badgeText = t(sourceTypeBadge(node.kind, entry.ref.type));
								const isCurrent = node.source?.from === "clip" && node.source.elementId === entry.ref.elementId;
								return (
									<button
										key={entry.ref.elementId}
										type="button"
										data-node-picker-clip={entry.ref.elementId}
										data-node-picker-active={activeIndex === idx ? "true" : undefined}
										onMouseEnter={() => setActiveIndex(idx)}
										onFocus={() => setActiveIndex(idx)}
										onClick={() => pickTimeline(entry)}
										className={cn(
											FIELD,
											"hover:bg-accent/80 flex w-full min-w-0 cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-left transition-colors outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring",
											(activeIndex === idx || isCurrent) && "bg-accent",
										)}
									>
										<CachedMediaThumb asset={entry.asset} kind={node.kind} size="sm" />
										<span className="flex min-w-0 flex-1 flex-col gap-0.5">
											<span className="flex min-w-0 items-center gap-1.5">
												<span className="text-foreground min-w-0 flex-1 truncate text-xs font-medium" title={entry.ref.name} data-no-translate>
													{entry.ref.name}
												</span>
												{entry.selected && (
													<span className="shrink-0 rounded-full border border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)] px-1.5 py-px text-[10px] font-medium text-[var(--gz-ai)]">
														{t("Clip")}
													</span>
												)}
											</span>
											<span className="text-muted-foreground flex min-w-0 items-center gap-1.5 text-[10px]">
												<span className="bg-accent/90 text-foreground/80 shrink-0 rounded px-1 py-px font-medium">{badgeText}</span>
												<span className="truncate">{entry.trackLabel}</span>
												{rangeText && (
													<>
														<span aria-hidden="true">·</span>
														<span className="shrink-0 tabular-nums">{rangeText}</span>
													</>
												)}
											</span>
										</span>
									</button>
								);
							})
						)}
					</div>
				)}

				{/* Media Pool Tab Panel */}
				{tab === "media" && (
					<div role="tabpanel" data-node-picker-panel="media" className="flex min-h-0 flex-1 flex-col overflow-hidden">
						<div className="border-[var(--gz-divider,var(--border))] flex shrink-0 border-b px-2.5 py-2">
							<div className="border-border/80 bg-[var(--gz-well,var(--background))] focus-within:border-[var(--gz-ai)] flex w-full items-center gap-1.5 rounded-lg border px-2">
								<HugeiconsIcon icon={Search01Icon} className="text-muted-foreground size-3.5 shrink-0" />
								<input
									ref={searchRef}
									type="search"
									value={query}
									onChange={(e) => setQuery(e.target.value)}
									placeholder={t("Search project media")}
									aria-label={t("Search project media")}
									data-node-picker-search
									className={cn(FIELD, "text-foreground placeholder:text-muted-foreground h-7 min-w-0 flex-1 bg-transparent text-xs outline-none")}
								/>
								{query.length > 0 && (
									<button
										type="button"
										aria-label={t("Clear search")}
										data-node-picker-search-clear
										onClick={() => setQuery("")}
										className={cn(FIELD, "text-muted-foreground hover:text-foreground grid size-5 shrink-0 cursor-pointer place-items-center rounded")}
									>
										<HugeiconsIcon icon={Cancel01Icon} className="size-3" />
									</button>
								)}
							</div>
						</div>

						<div ref={listRef} className="scrollbar-thin flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto p-2">
							{filteredMedia.length === 0 ? (
								query.trim().length > 0 ? (
									<div
										data-node-picker-empty-search
										className="text-muted-foreground flex flex-col items-center justify-center gap-1 px-3 py-5 text-center text-xs"
									>
										<HugeiconsIcon icon={Search01Icon} className="size-5 opacity-60" />
										<span className="break-words">{t("No media matches “{q}”", { q: query.trim() })}</span>
									</div>
								) : (
									<div
										data-node-picker-empty-media
										className="text-muted-foreground flex flex-col items-center justify-center gap-1 px-3 py-5 text-center text-xs"
									>
										<HugeiconsIcon icon={Folder01Icon} className="size-5 opacity-60" />
										<span>{t("No compatible media")}</span>
									</div>
								)
							) : (
								filteredMedia.map((asset, idx) => {
									const isCurrent = node.source?.from === "media" && node.source.id === asset.id;
									const displayName = node.kind === "audio" && asset.type === "video" ? t("Sound of {name}", { name: asset.name }) : asset.name;
									const badgeText = t(sourceTypeBadge(node.kind, asset.type));
									const durationText = asset.duration ? formatShortDuration(asset.duration, t) : null;
									return (
										<button
											key={asset.id}
											type="button"
											data-node-picker-media={asset.id}
											data-node-picker-active={activeIndex === idx ? "true" : undefined}
											onMouseEnter={() => setActiveIndex(idx)}
											onFocus={() => setActiveIndex(idx)}
											onClick={() => pickMedia(asset)}
											className={cn(
												FIELD,
												"hover:bg-accent/80 flex w-full min-w-0 cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-left transition-colors outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring",
												(activeIndex === idx || isCurrent) && "bg-accent",
											)}
										>
											<CachedMediaThumb asset={asset} kind={node.kind} size="sm" />
											<span className="flex min-w-0 flex-1 flex-col gap-0.5">
												<span className="text-foreground truncate text-xs font-medium" title={displayName} data-no-translate>
													{displayName}
												</span>
												<span className="text-muted-foreground flex min-w-0 items-center gap-1.5 text-[10px]">
													<span className="bg-accent/90 text-foreground/80 shrink-0 rounded px-1 py-px font-medium">{badgeText}</span>
													{durationText && <span className="shrink-0 tabular-nums">{durationText}</span>}
												</span>
											</span>
										</button>
									);
								})
							)}
						</div>
					</div>
				)}
			</PopoverContent>
		</Popover>
	);
}

/**
 * Unified compact source control for `picture`, `video`, and `audio` nodes in any source mode (`file` | `media` | `timeline`).
 * - Empty: ONE clean `+` trigger (`Timeline / Media pool / Upload a file`) + direct file drag-and-drop onto the card.
 * - Populated: ONE compact visual thumbnail chip (`44px` cached thumb, media-type badge, origin tag, filename, duration/trim,
 *   plus always-visible keyboard-accessible Replace & Clear buttons — zero hover-only traps).
 * - Preserves the project/board guard before importing dropped/picked computer files and stores ONLY persisted `SourceRef` IDs.
 */
function NodeSourcePicker({ node }: { node: BoardNode }) {
	const t = useT();
	const input = useRef<HTMLInputElement>(null);
	const busyRef = useRef(false);
	const [busy, setBusy] = useState(false);
	const [dragOver, setDragOver] = useState(false);
	const [pickerOpen, setPickerOpen] = useState(false);

	const source = node.source;
	const mode = modeOf(node);
	const mediaId = source?.from === "media" ? source.id : source?.from === "clip" ? source.mediaId : undefined;
	const asset = useEditor(
		(e) => (mediaId ? (e.media.getAssets().find((a) => a.id === mediaId) ?? null) : null),
		["media"],
	);
	const accent = KIND_ACCENT[node.kind];

	const pickFile = async (file: File) => {
		if (busyRef.current) return;
		if (!fileFitsNodeKind(node.kind, file)) {
			toast.error(t("Choose a file that matches this node."));
			return;
		}
		const editor = EditorCore.getInstance();
		const projectId = editor.project.getActiveOrNull()?.metadata.id;
		const boardId = useNodesStore.getState().doc?.shown;
		if (!projectId || !boardId) return;
		busyRef.current = true;
		setBusy(true);
		try {
			const imported = await importToMedia(editor, file, projectId, "source");
			if (!mediaFits(node.kind, imported.type)) {
				toast.error(t("Choose a file that matches this node."));
				return;
			}
			const canvas = useNodesStore.getState();
			if (canvas.projectId === projectId && canvas.doc?.shown === boardId) {
				applyNodeSourcePick(node.id, "file", { from: "media", id: imported.id });
			}
		} catch (e) {
			toast.error(t((e as Error).message));
		} finally {
			busyRef.current = false;
			setBusy(false);
		}
	};

	const onDragOver = (e: DragEvent<HTMLDivElement>) => {
		if (busyRef.current || busy || !e.dataTransfer.types.includes("Files")) return;
		e.preventDefault();
		e.stopPropagation();
		e.dataTransfer.dropEffect = "copy";
		setDragOver(true);
	};

	const onDragLeave = (e: DragEvent<HTMLDivElement>) => {
		if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget)) setDragOver(false);
	};

	const onDrop = (e: DragEvent<HTMLDivElement>) => {
		setDragOver(false);
		const file = e.dataTransfer.files?.[0];
		if (!file) return;
		e.preventDefault();
		e.stopPropagation();
		if (busyRef.current || busy) return;
		void pickFile(file);
	};

	const hasSource = source?.from === "media" || source?.from === "clip";
	const missingAsset = hasSource && !!mediaId && !asset;
	const displayName =
		source?.from === "clip"
			? source.name || asset?.name || t("Clip")
			: asset
				? node.kind === "audio" && asset.type === "video"
					? t("Sound of {name}", { name: asset.name })
					: asset.name
				: t("The item");
	const typeBadge = t(sourceTypeBadge(node.kind, source?.from === "clip" ? source.type : asset?.type));
	const originBadge = source?.from === "clip" ? t("Timeline") : mode === "media" ? t("Media") : t("File");
	const rangeSummary =
		source?.from === "clip"
			? formatTrimSummary(source.trim, asset?.duration, t)
			: formatTrimSummary(undefined, asset?.duration, t);

	return (
		<div
			className={cn(FIELD, "rounded-xl transition-colors", dragOver && "ring-primary/50 ring-2")}
			onDragOver={onDragOver}
			onDragLeave={onDragLeave}
			onDrop={onDrop}
			data-node-dropzone={dragOver ? "active" : "idle"}
			data-node-source-kind={node.kind}
		>
			{hasSource ? (
				<div
					className={cn(
						"border-border/80 bg-accent/30 flex min-w-0 items-center gap-2 rounded-xl border p-1.5",
						missingAsset && "border-destructive/40 bg-destructive/5",
						dragOver && "border-primary/70 bg-primary/10",
					)}
					data-node-source-chip={source.from}
					data-node-clip={source.from === "clip" ? source.elementId : undefined}
				>
					<CachedMediaThumb asset={asset} kind={node.kind} size="md" missing={missingAsset} />
					<div className="flex min-w-0 flex-1 flex-col gap-0.5">
						<span className="text-foreground truncate text-xs leading-tight font-medium" title={displayName} data-no-translate>
							{displayName}
						</span>
						<span className="text-muted-foreground flex min-w-0 flex-wrap items-center gap-1 text-[10px] leading-tight">
							<span className={cn("inline-flex shrink-0 items-center rounded border px-1 py-px font-medium", accent.pill)} data-node-source-type>
								{typeBadge}
							</span>
							<span className="bg-muted/60 text-muted-foreground shrink-0 rounded px-1 py-px font-medium" data-node-source-origin>
								{originBadge}
							</span>
							{rangeSummary && (
								<span className="shrink-0 tabular-nums" data-node-source-range>
									{rangeSummary}
								</span>
							)}
						</span>
					</div>
					<div className="flex shrink-0 items-center gap-1">
						<NodeSourcePopover
							node={node}
							open={pickerOpen}
							onOpenChange={setPickerOpen}
							onBrowseFile={() => input.current?.click()}
							busy={busy}
							trigger={
								<button
									type="button"
									disabled={busy}
									aria-label={t("Replace")}
									title={t("Replace")}
									className={cn(
										FIELD,
										"border-border/80 bg-background/80 text-muted-foreground hover:border-[var(--gz-ai-border)] hover:bg-accent hover:text-foreground grid size-7 shrink-0 cursor-pointer place-items-center rounded-lg border transition-colors outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring disabled:opacity-50",
									)}
									data-node-source-replace=""
									data-node-upload=""
								>
									<HugeiconsIcon icon={Refresh01Icon} className="size-3.5" />
								</button>
							}
						/>
						<button
							type="button"
							disabled={busy}
							onClick={() => clearNodeSource(node.id)}
							aria-label={t("Clear")}
							title={t("Clear")}
							className={cn(
								FIELD,
								"border-border/80 bg-background/80 text-muted-foreground hover:border-destructive/40 hover:bg-destructive/10 hover:text-destructive grid size-7 shrink-0 cursor-pointer place-items-center rounded-lg border transition-colors outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring disabled:opacity-50",
							)}
							data-node-source-clear=""
						>
							<HugeiconsIcon icon={Cancel01Icon} className="size-3.5" />
						</button>
					</div>
				</div>
			) : (
				<NodeSourcePopover
					node={node}
					open={pickerOpen}
					onOpenChange={setPickerOpen}
					onBrowseFile={() => input.current?.click()}
					busy={busy}
					trigger={
						<button
							type="button"
							disabled={busy}
							className={cn(
								FIELD,
								"border-border/90 bg-muted/20 hover:border-[var(--gz-ai-border)] hover:bg-accent/45 flex w-full min-w-0 cursor-pointer items-center gap-2.5 rounded-xl border border-dashed p-2.5 text-left transition-colors outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring disabled:opacity-50",
								dragOver && "border-primary bg-primary/10",
							)}
							data-node-source-trigger=""
							data-node-upload=""
						>
							<span className={cn("grid size-8 shrink-0 place-items-center rounded-lg", accent.icon)}>
								<HugeiconsIcon icon={dragOver ? Upload04Icon : Add01Icon} className="size-4" />
							</span>
							<span className="flex min-w-0 flex-1 flex-col gap-0.5">
								<span className="text-foreground truncate text-xs font-medium">
									{t(busy ? "Adding…" : dragOver ? "Drop to attach" : "Drop a file or browse")}
								</span>
								<span className="text-muted-foreground/85 truncate text-[10px]">
									<span>{t("Timeline")}</span>
									{" · "}
									<span>{t("Media")}</span>
									{UPLOAD_EXTS[node.kind] && (
										<>
											{" · "}
											<span data-no-translate>{UPLOAD_EXTS[node.kind]}</span>
										</>
									)}
								</span>
							</span>
							<HugeiconsIcon icon={KIND_ICON[node.kind]} className="text-muted-foreground/70 size-3.5 shrink-0" />
						</button>
					}
				/>
			)}
			<input
				ref={input}
				type="file"
				accept={ACCEPT[node.kind]}
				className="hidden"
				onChange={(e) => {
					const file = e.target.files?.[0];
					e.target.value = "";
					if (file) void pickFile(file);
				}}
			/>
		</div>
	);
}

/** From the timeline for Text nodes: picks the selected text clip's words, with explicit Clear. */
function TextTimelinePick({ node }: { node: BoardNode }) {
	const t = useT();
	const can = useEditor((e) => !!selectedClipFor(e, node.kind));
	const src = node.source?.from === "clip" ? node.source : null;
	const take = () => {
		const ref = selectedClipFor(EditorCore.getInstance(), node.kind);
		if (ref) applyNodeSourcePick(node.id, "timeline", ref);
	};
	return (
		<div className="flex min-w-0 flex-col gap-1.5">
			<div className="flex min-w-0 items-center gap-1.5">
				<button
					type="button"
					disabled={!can}
					onClick={take}
					title={can ? undefined : t("Select a clip on the timeline first")}
					className={cn(FIELD, "border-border/80 bg-accent/35 hover:bg-accent/65 h-8.5 min-w-0 flex-1 rounded-lg border px-2.5 text-left text-xs font-medium transition-colors disabled:opacity-50")}
					data-node-take-clip
				>
					{t(src ? "Take the selected clip again" : "Take the selected clip")}
				</button>
				{src && (
					<button
						type="button"
						onClick={() => clearNodeSource(node.id)}
						aria-label={t("Clear")}
						title={t("Clear")}
						className={cn(
							FIELD,
							"border-border/80 bg-background/80 text-muted-foreground hover:border-destructive/40 hover:bg-destructive/10 hover:text-destructive grid size-8.5 shrink-0 cursor-pointer place-items-center rounded-lg border transition-colors outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring",
						)}
						data-node-source-clear=""
					>
						<HugeiconsIcon icon={Cancel01Icon} className="size-3.5" />
					</button>
				)}
			</div>
			{src && (
				<div className="border-border/70 bg-muted/25 flex min-w-0 flex-col gap-0.5 rounded-lg border px-2.5 py-1.5 text-[11px]" data-node-clip={src.elementId}>
					<span className="text-foreground truncate font-medium" data-no-translate>
						{src.name}
					</span>
					{src.text && (
						<span className="text-muted-foreground line-clamp-2 text-[11px]" data-no-translate>
							{src.text}
						</span>
					)}
				</div>
			)}
		</div>
	);
}

/** The schema helpers read a Modal catalog row in the AI panels' established form shape. */
const asModel = (m: PointModel, kind: Kind): WsGenModel => ({ id: m.id, api: m.api === "wavespeed" ? "wavespeed" : "modal", kind: kind === "image" ? "image" : "video", type: "", mode: m.mode, title: m.title, maker: m.maker ?? "", note: m.note ?? "", usd: m.usd ?? 0, unit: m.unit ?? "run", fields: m.fields ?? [], spicy: !!m.spicy });

const SHAPES = ["9:16", "16:9", "1:1", "4:5", "3:4", "4:3"];
const rangeOf = (f: WsField): number[] | null =>
	f.min !== undefined && f.max !== undefined && Number.isInteger(f.min) && Number.isInteger(f.max) && f.max - f.min <= 60 ? Array.from({ length: f.max - f.min + 1 }, (_, i) => (f.min as number) + i) : null;

/** A number as typed: kept as text while it is not a number yet («0.»), sent as a number once it is. */
const asNumber = (text: string): number | string => {
	const v = text.replace(",", ".").replace(/[^\d.-]/g, "");
	return v !== "" && Number.isFinite(Number(v)) && !v.endsWith(".") ? Number(v) : v;
};

/** One more setting of a model's schema, by its type: LoRA rows (link and strength), negative words, a number, a text. */
function FreeField({ field: f, label, value, onChange }: { field: WsField; label: string; value: unknown; onChange: (v: unknown) => void }) {
	const t = useT();
	if (f.role === "loras") {
		const max = f.maxItems ?? 3;
		const rows = (Array.isArray(value) ? (value as Array<{ path: string; scale: number | string }>) : []).slice(0, max);
		const shown = rows.length < max ? [...rows, { path: "", scale: 1 }] : rows;
		return (
			<div className={cn(FIELD, "flex flex-col gap-1")} data-node-setting={f.name}>
				<span className="text-muted-foreground text-[11px]">{label}</span>
				{shown.map((row, i) => (
					// biome-ignore lint/suspicious/noArrayIndexKey: rows have no identity but their place
					<div key={i} className="flex gap-1.5">
						<Input
							value={row.path}
							placeholder={t("link or name")}
							className="h-8 min-w-0 flex-1 text-xs"
							onChange={(e) => onChange([...rows.slice(0, i), { ...row, path: e.target.value }, ...rows.slice(i + 1)].filter((r) => r.path.trim()))}
						/>
						<Input value={String(row.scale)} inputMode="decimal" title={t("Strength")} aria-label={t("Strength")} className="h-8 w-14 text-xs" onChange={(e) => onChange([...rows.slice(0, i), { ...row, scale: asNumber(e.target.value) }, ...rows.slice(i + 1)])} />
					</div>
				))}
			</div>
		);
	}
	const numeric = f.type === "integer" || f.type === "number";
	const text = value === undefined || value === null ? "" : String(value);
	if (f.role === "negative" || (!numeric && f.type === "string" && /prompt|negative/i.test(f.name)))
		return (
			<Textarea value={text} onChange={(e) => onChange(e.target.value || undefined)} placeholder={label} rows={2} className={cn(FIELD, "min-h-12 resize-none text-xs")} data-node-setting={f.name} />
		);
	return (
		<span className={cn(FIELD, "flex min-w-0 items-center gap-2 text-xs")}>
			<span className="text-muted-foreground min-w-0 flex-1 truncate">{label}</span>
			<Input
				value={text}
				inputMode={numeric ? "decimal" : undefined}
				placeholder={numeric && f.min !== undefined && f.max !== undefined ? `${f.min}–${f.max}` : f.default !== undefined ? String(f.default) : ""}
				onChange={(e) => onChange(e.target.value === "" ? undefined : numeric ? asNumber(e.target.value) : e.target.value)}
				className="h-8 w-24 text-xs"
				aria-label={label}
				data-node-setting={f.name}
			/>
		</span>
	);
}

/** The model a node runs when none was picked: the list's own start (as the panels pick it). */
export const startModel = (list: PointModel[]) => list.find((m) => m.default) ?? list[0];

/** Pictures and video use the selected service model and its settings. */
function GenerateControls({ node, board }: { node: BoardNode; board: Board }) {
	const t = useT();
	const kind: Kind = node.kind === "picture" ? "image" : "video";
	const mode = kind === "video" ? videoModeOf(board, node.id) : undefined;
	const backend = usePoint((state) => state.status?.backend ?? "modal");
	const [loaded, setLoaded] = useState<{ backend: typeof backend; mode: typeof mode; models: PointModel[] } | null>(null);
	const models = loaded?.backend === backend && loaded.mode === mode ? loaded.models : null;
	const [more, setMore] = useState(false);
	useEffect(() => {
		let off = false;
		nodeModelList(kind, mode, backend)
			.then((list) => !off && setLoaded({ backend, mode, models: list }))
			.catch((e) => !off && (setLoaded({ backend, mode, models: [] }), toast.error((e as Error).message)));
		return () => {
			off = true;
		};
	}, [kind, mode, backend]);
	const canvas = useEditor((e) => e.project.getActiveOrNull()?.settings.canvasSize ?? null, ["project"]);
	// a model's description through the AI windows' rule (t()); in another language an untranslated one is not shown
	const english = useLang((s) => s.lang) === "en";
	const noteOf = (note: string | undefined) => {
		if (!note) return undefined;
		const said = t(note);
		return english || said !== note ? said : undefined;
	};
	const portrait = !canvas || canvas.height >= canvas.width;
	const picked = str(node.params[PARAM.model]);
	const inMode = models && picked ? modelInMode(picked, kind, mode, models) : undefined;
	const unsupported = !!models && !!picked && !inMode;
	const offerReference = mode && (mode === "motion" || mode === "edit" || mode === "avatar") && models?.length === 0 && videoModelsFor("reference", { kie: false, backend }).length > 0;
	const model = models ? (picked ? models.find((m) => m.id === inMode) : startModel(models)) : undefined;
	const promptWired = edgesInto(board, node.id).some((e) => e.to.port === "prompt");
	const ws = model?.fields?.length ? asModel(model, kind) : null;
	const fields = obj(node.params[PARAM.fields]);
	// A mode/model switch keeps compatible choices but never displays or submits another schema's leftover fields.
	const currentFields = ws ? Object.fromEntries(Object.entries(fields).filter(([name]) => ws.fields.some((f) => !f.media && f.name === name))) : fields;
	const values = model ? generationInput(node, kind, model.id, "", mode, portrait, model).fields ?? {} : currentFields;
	const setField = (name: string, v: unknown) => setParams(node.id, { [PARAM.fields]: { ...currentFields, [name]: v } });

	const choice = (f: WsField, labeled = false) => {
		if (f.role === "size" && !f.options?.length) return null;
		const options = f.options?.map(String) ?? rangeOf(f)?.map(String);
		if (!options?.length) return null;
		const numeric = f.type === "integer" || f.type === "number";
		const title = t(wsLabel(f, ws as WsGenModel));
		const control = (
			<Choice
				field={f.name}
				title={title}
				value={String(values[f.name] ?? "")}
				options={options}
				label={f.role === "duration" ? (v) => t("{s} s", { s: v }) : f.role === "aspect" ? (v) => (v === "auto" || v === "adaptive" ? t("As the picture") : v) : undefined}
				onChange={(v) => setField(f.name, numeric ? Number(v) : v)}
			/>
		);
		if (!labeled) {
			return (
				<span key={f.name} className={cn(FIELD, "flex min-w-0 [&_button]:h-7.5 [&_button]:rounded-lg [&_button]:bg-[var(--gz-well,var(--input))] [&_button]:hover:border-[var(--gz-ai-border)] [&_button]:border-[var(--gz-input-border,var(--border))]")} title={title}>
					{control}
				</span>
			);
		}
		const meta = paramMeta(f.role, wsLabel(f, ws as WsGenModel));
		return (
			<div
				key={f.name}
				className={cn(FIELD, "flex min-w-[4.75rem] flex-1 flex-col gap-1 [&_button]:h-7.5 [&_button]:w-full [&_button]:rounded-lg [&_button]:bg-[var(--gz-well,var(--input))] [&_button]:hover:border-[var(--gz-ai-border)] [&_button]:border-[var(--gz-input-border,var(--border))] [&_button]:text-[11px]")}
				title={title}
				data-node-param-pill={f.name}
			>
				<span className="text-muted-foreground/85 flex items-center gap-1 px-0.5 text-[10px] leading-none font-medium">
					<HugeiconsIcon icon={meta.icon} className="size-3 shrink-0 opacity-75" />
					<span className="truncate">{t(meta.label)}</span>
				</span>
				{control}
			</div>
		);
	};
	const toggle = (f: WsField) => {
		const id = `${node.id}-${f.name}`;
		return (
			<span key={f.name} className="flex items-center gap-2 text-xs">
				<Switch id={id} className={FIELD} checked={values[f.name] === true} onCheckedChange={(v) => setField(f.name, v)} />
				<label htmlFor={id}>{t(wsLabel(f, ws as WsGenModel))}</label>
			</span>
		);
	};
	const settings = ws?.fields.filter((f) => !f.media && f.role !== "prompt") ?? [];
	const main = settings.filter((f) => f.role === "aspect" || f.role === "duration" || f.role === "resolution" || f.role === "size");
	const switches = settings.filter((f) => f.type === "boolean" && !main.includes(f));
	const rest = settings.filter((f) => !main.includes(f) && !switches.includes(f) && (f.options?.length || rangeOf(f)));
	// everything else the model takes (seed, negative words, guidance, steps, strength, LoRA…): the canvas is the place
	// for full control, so none of the schema is hidden — one press («More settings») away
	const free = settings.filter((f) => !main.includes(f) && !switches.includes(f) && !rest.includes(f) && f.type !== "boolean");

	// A row without a schema can still expose its shape, length and quality limits.
	const limits = !ws ? model?.limits : undefined;
	const fixed = (name: string, title: string, role: "aspect" | "duration" | "quality", options: Array<string | number> | undefined, fallback: string) => {
		if (!options?.length) return null;
		const meta = paramMeta(role, title);
		return (
			<div
				key={name}
				className={cn(FIELD, "flex min-w-[4.75rem] flex-1 flex-col gap-1 [&_button]:h-7.5 [&_button]:w-full [&_button]:rounded-lg [&_button]:bg-[var(--gz-well,var(--input))] [&_button]:hover:border-[var(--gz-ai-border)] [&_button]:border-[var(--gz-input-border,var(--border))] [&_button]:text-[11px]")}
				data-node-param-pill={name}
			>
				<span className="text-muted-foreground/85 flex items-center gap-1 px-0.5 text-[10px] leading-none font-medium">
					<HugeiconsIcon icon={meta.icon} className="size-3 shrink-0 opacity-75" />
					<span className="truncate">{t(meta.label)}</span>
				</span>
				<Choice
					field={name}
					title={t(title)}
					value={String(node.params[name] ?? fallback)}
					options={options.map(String)}
					label={name === PARAM.duration ? (v) => t("{s} s", { s: v }) : undefined}
					onChange={(v) => setParams(node.id, { [name]: name === PARAM.duration ? Number(v) : v })}
				/>
			</div>
		);
	};
	const aspects = limits?.supported_aspect_ratios;
	const fallbackShape = aspects?.includes(portrait ? "9:16" : "16:9") ? (portrait ? "9:16" : "16:9") : (aspects?.[0] ?? "");
	const durations = limits?.supported_durations_seconds;

	return (
		<div className="flex flex-col gap-2">
			<WiredInputsStrip node={node} board={board} videoMode={mode} />
			<ModelLine />
			{offerReference && (
				<div className="border-border/70 bg-muted/25 flex flex-col gap-1.5 rounded-lg border p-2">
					<p className="text-muted-foreground text-[11px]">
						{t(mode === "avatar" ? "Use a Lipsync node to match speech to a face. References guide a new video generation." : "References use your inputs to guide a new video.")}
					</p>
					<Button type="button" size="sm" variant="outline" className={cn(FIELD, "h-8 text-xs")} onClick={() => setParams(node.id, { mode: "reference", [PARAM.model]: undefined, [PARAM.fields]: undefined })}>
						{t("Use wired media as references")}
					</Button>
				</div>
			)}
			<NodeModelSelect
				label={t("Model")}
				placeholder={t(models ? "No models for this" : "Loading models…")}
				value={model?.id}
				unsupported={unsupported ? picked : undefined}
				models={(models ?? []).map((m) => ({
					id: m.id,
					title: m.title,
					maker: m.maker,
					provider: providerBadge(m.api, backend),
					note: noteOf(m.note),
					price: typeof m.usd === "number" && m.usd > 0 ? (m.unit === "second" ? t("{price}/s", { price: usd(m.usd) }) : usd(m.usd)) : undefined,
				}))}
				onChange={(id) => setParams(node.id, { [PARAM.model]: id, [PARAM.fields]: undefined })}
			/>
			{unsupported && <span className="text-destructive text-[11px]">{t(unsupportedNodeModel(picked))}</span>}
			{promptWired ? (
				<WiredTextBanner node={node} board={board} portId="prompt" />
			) : (
				(!ws || ws.fields.some((f) => f.role === "prompt")) && (
					<Words node={node} name={PARAM.prompt} maxLength={model?.limits?.max_prompt_characters ?? modalParam("prompt").max_length} placeholder={kind === "image" ? "Describe the picture: subject, setting, light, style…" : "What happens in the shot: subject, action, camera, light, style…"} />
				)
			)}
			{ws ? (
				<>
					{main.length > 0 && <div className="flex flex-wrap gap-2">{main.map((f) => choice(f, true))}</div>}
					{switches.length > 0 && <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 pt-0.5">{switches.map(toggle)}</div>}
					{rest.length + free.length > 0 && (
						<div className="flex flex-col gap-1.5">
							<button
								type="button"
								className={cn(
									FIELD,
									"border-border/70 bg-muted/25 text-muted-foreground hover:bg-accent/70 hover:text-foreground inline-flex h-6.5 items-center gap-1.5 self-start rounded-lg border px-2 text-[11px] font-medium transition-colors",
								)}
								onClick={() => setMore((v) => !v)}
							>
								<HugeiconsIcon icon={SlidersHorizontalIcon} className="size-3 shrink-0" />
								<span>{t(more ? "Fewer settings" : "More settings")}</span>
								<HugeiconsIcon icon={more ? ArrowUp01Icon : ArrowDown01Icon} className="size-3 shrink-0 opacity-75" />
							</button>
							{more && (
								<div className="border-border/60 bg-muted/20 flex flex-col gap-2 rounded-lg border p-2.5">
									{rest.map((f) => (
										<span key={f.name} className="flex min-w-0 items-center gap-2 text-xs">
											<span className="text-muted-foreground min-w-0 flex-1 truncate">{t(wsLabel(f, ws))}</span>
											{choice(f, false)}
										</span>
									))}
									{free.map((f) => (
										<FreeField key={f.name} field={f} label={t(wsLabel(f, ws))} value={currentFields[f.name]} onChange={(v) => setField(f.name, v)} />
									))}
								</div>
							)}
						</div>
					)}
				</>
			) : (
				limits && (
					<div className="flex flex-wrap gap-2">
						{fixed(PARAM.aspect, "Frame shape", "aspect", aspects?.length ? aspects : kind === "image" ? SHAPES : undefined, fallbackShape)}
						{kind === "video" && fixed(PARAM.duration, "Length", "duration", durations, String(durations?.includes(5) ? 5 : (durations?.[0] ?? "")))}
						{kind === "video" && fixed(PARAM.quality, "Quality", "quality", limits.supported_qualities, limits.supported_qualities?.[0] ?? "")}
					</div>
				)
			)}
		</div>
	);
}

/** Voice: the voice model of the project (the Voice panel's own select), its voices, the language, the words. */
function VoiceControls({ node, board }: { node: BoardNode; board: Board }) {
	const t = useT();
	const words = str(node.params[PARAM.text]);
	const lang = useVoiceLang(words);
	const chosen = useChoice("tts");
	const models = useMemo(() => nodeVoiceModels(chosen.api), [chosen.api]);
	const pickedModel = str(node.params[PARAM.model]);
	const unsupported = !!pickedModel && !models.some((m) => m.id === pickedModel);
	const model = models.length ? nodeVoiceModel(unsupported ? {} : node.params, chosen) : chosen;
	const platform = platformOf(model.id);
	// the voices of THAT model's platform: its ready voices (with the looks where it has them) and My voices of it
	const all = useAllSavedVoices();
	const voicesRead = useStudioStore((s) => !!s.server);
	const saved = useMemo(() => all.filter((v) => sharesVoices(v.platform, platform?.id)), [all, platform?.id]);
	const library = useMemo(() => platformCards(model.id), [model.id]);
	const designed = useDesignedVoiceCards(model.id, lang.sample, lang.ui);
	const cards = useMemo(() => [...myCards(saved), ...library, ...designed], [saved, library, designed]);
	const picked = str(node.params[PARAM.voice]);
	// a voice of another model's platform is not offered: the model's first ready voice shows (and runs) in its place
	const value = nodeVoiceId(model.id, picked, voicesRead ? all : undefined);
	const wired = edgesInto(board, node.id).some((e) => e.to.port === "text");
	// «＋ Add voice»: the Voice panel's own dialog, offered where the chosen voice model can clone (and the node speaks on
	// that platform: the dialog adds the voice for Settings' model)
	const canAdd = useCanAddVoice() && platformOf(chosen.id)?.id === platform?.id;
	const [adding, setAdding] = useState(false);
	const pick = (id: string) => setParams(node.id, { [PARAM.voice]: id });
	return (
		<div className="flex flex-col gap-1.5">
			{wired ? (
				<WiredTextBanner node={node} board={board} portId="text" />
			) : (
				<Words node={node} name={PARAM.text} maxLength={modalParam("tts_text").max_length} placeholder="What should the voice say?" />
			)}
			<ModelLine />
			<NodeVoiceModelSelect node={node} models={models} value={model} />
			<div className={FIELD}>
				<VoicePicker
					label="node"
					title="Voice"
					cards={cards}
					value={value}
					onPick={pick}
					onAdd={canAdd ? () => setAdding(true) : undefined}
					onRemove={(id) => void removeSavedVoice(id, t).then((gone) => gone && picked === id && setParams(node.id, { [PARAM.voice]: undefined }))}
				/>
			</div>
			<AddVoiceDialog open={adding} onOpenChange={setAdding} onAdded={pick} />
			<div className={FIELD}>
				<VoiceLanguage
					modelId={model.id}
					value={str(node.params[PARAM.lang]) || "auto"}
					onChange={(code) => setParams(node.id, { [PARAM.lang]: code })}
					onModelChange={(id, code) => setParams(node.id, { [PARAM.model]: id, [PARAM.lang]: code })}
				/>
			</div>
			{!value && <span className="text-muted-foreground text-[11px]">{t("Choose a voice")}</span>}
		</div>
	);
}

/** A Voice node's model from the shared Modal speech catalog. */
function NodeVoiceModelSelect({ node, models, value }: { node: BoardNode; models: FalModel[]; value: FalModel }) {
	const t = useT();
	const picked = str(node.params[PARAM.model]);
	const unsupported = !!picked && !models.some((m) => m.id === picked);
	if (!models.length && !unsupported) {
		return (
			<span className="text-muted-foreground flex h-8 items-center text-xs" data-node-model-none="">
				{t("No models")}
			</span>
		);
	}
	return (
		<>
			<NodeModelSelect
				voice
				label={t("Voice model")}
				placeholder={t("Model")}
				value={value.id}
				unsupported={unsupported ? picked : undefined}
				models={models.map((m) => ({ id: m.id, title: m.title, provider: providerBadge(m.api), price: priceLine(m, unitPrice(m), t) }))}
				onChange={(id) => setParams(node.id, { [PARAM.model]: id })}
			/>
			{unsupported && <span className="text-destructive text-[11px]">{t(unsupportedNodeModel(picked))}</span>}
		</>
	);
}

/** The caption over a media model list; execution has no provider switch. */
function ModelLine() {
	const t = useT();
	return (
		<div className={cn(FIELD, "flex h-4 items-center gap-1 px-0.5")}>
			<span className="text-muted-foreground/80 min-w-0 flex-1 truncate text-[10px] font-medium tracking-wider uppercase">{t("Model")}</span>
		</div>
	);
}

/**
 * A node that runs on one service only (the text writer: Gaziyav AI): the same «Model · service» line as the other AI
 * nodes, with no menu — there is nothing else to pick, and a control that opens a one-item menu that changes nothing is
 * a dead end. The name itself says where the service is chosen (Settings → Services).
 */
function FixedServiceLine({ name }: { name: string }) {
	const t = useT();
	return (
		<div className={cn(FIELD, "flex h-5 items-center gap-1 px-0.5")} data-node-service-line title={t("As in Settings → Services")}>
			<span className="text-muted-foreground/80 min-w-0 flex-1 truncate text-[10px] font-medium tracking-wider uppercase">{t("Model")}</span>
			<span className="border-border/70 bg-accent/40 text-muted-foreground flex h-5 max-w-44 shrink-0 items-center gap-1 truncate rounded-md border px-1.5 text-[10px] font-medium" data-node-service={name}>
				<span className="truncate">{t(name)}</span>
			</span>
		</div>
	);
}

/** The shared Modal lipsync catalog, without a provider or Settings service filter. */
export function useLipModels(): { models: FalModel[]; chosen: FalModel } {
	const preferred = useChoice("lipsync");
	const models = useMemo(() => nodeLipModels(preferred.api), [preferred.api]);
	const fallback = models.length ? nodeLipModel({}, preferred).id : preferred.id;
	return { models, chosen: models.find((m) => m.id === fallback) ?? preferred };
}

function LipsyncControls({ node, board, showWired = true }: { node: BoardNode; board: Board; showWired?: boolean }) {
	const t = useT();
	const { models, chosen } = useLipModels();
	const value = str(node.params[PARAM.model]);
	const unsupported = !!value && !models.some((m) => m.id === value);
	const current = unsupported ? value : value || chosen.id;
	if (!models.length && !unsupported) {
		return (
			<div className="flex flex-col gap-1.5">
				{showWired && <WiredInputsStrip node={node} board={board} />}
				<ModelLine />
				<span className="text-muted-foreground flex h-8 items-center text-xs" data-node-model-none="">
					{t("No models")}
				</span>
			</div>
		);
	}
	return (
		<div className="flex flex-col gap-1.5">
			{showWired && <WiredInputsStrip node={node} board={board} />}
			<ModelLine />
			<NodeModelSelect
				label={t("Lipsync model")}
				placeholder={t("Model")}
				value={current}
				unsupported={unsupported ? value : undefined}
				models={models.map((m) => ({ id: m.id, title: m.title, provider: providerBadge(m.api), price: priceLine(m, unitPrice(m), t) }))}
				onChange={(id) => setParams(node.id, { [PARAM.model]: id })}
			/>
			{unsupported && <span className="text-destructive text-[11px]">{t(unsupportedNodeModel(value))}</span>}
		</div>
	);
}

/** Dub: the Modal lipsync model and the Translator's languages; speech uses the shared Modal voice default. */
function DubControls({ node, board }: { node: BoardNode; board: Board }) {
	const t = useT();
	const langs = DUB_LANGUAGES.filter((l) => l.local);
	const value = str(node.params[PARAM.language]) || "en";
	return (
		<div className="flex flex-col gap-2">
			<WiredInputsStrip node={node} board={board} />
			<LipsyncControls node={node} board={board} showWired={false} />
			<div className="flex items-center gap-2">
				<span className="text-muted-foreground shrink-0 text-[11px] font-medium">{t("Translate into")}</span>
				<Select value={value} onValueChange={(code) => setParams(node.id, { [PARAM.language]: code })}>
					<SelectTrigger className={cn(FIELD, "border-border/80 bg-accent/35 hover:bg-accent/65 h-8 min-w-0 flex-1 rounded-lg text-xs transition-colors")} aria-label={t("Language")} data-node-language>
						<SelectValue />
					</SelectTrigger>
					<SelectContent>
						{langs.map((l) => (
							<SelectItem key={l.code} value={l.code} className="text-xs">
								{l.name}
							</SelectItem>
						))}
					</SelectContent>
				</Select>
			</div>
		</div>
	);
}

export function NodeBody({ node, board }: { node: BoardNode; board: Board }) {
	const mode = modeOf(node);
	if (DEMO && (mode === "generate" || node.kind === "voice" || node.kind === "lipsync" || node.kind === "dub")) {
		const step = browserStep(board, node);
		const { port, wired } = step;
		return (
			<>
				{wired && <WiredTextBanner node={node} board={board} portId={port} />}
				{(!wired || port === "idea") && (mode === "generate" || node.kind === "voice") && (
					<Words node={node} name={port === "text" ? PARAM.text : PARAM.prompt} placeholder={port === "text" ? "Type the text" : "Prompt"} />
				)}
				<BrowserNodeStep {...step} board={board} node={node} />
			</>
		);
	}
	switch (node.kind) {
		case "voice":
			return <VoiceControls node={node} board={board} />;
		case "lipsync":
			return <LipsyncControls node={node} board={board} />;
		case "dub":
			return <DubControls node={node} board={board} />;
	}
	if (mode === "typed") return <Words node={node} name={PARAM.text} placeholder="Type the text" rows={4} />;
	if (isMediaSourceKind(node.kind) && isSourceMode(mode)) return <NodeSourcePicker node={node} />;
	if (mode === "timeline") return <TextTimelinePick node={node} />;
	if (mode === "generate") {
		if (node.kind === "text")
			return (
				<div className="flex flex-col gap-1.5">
					<WiredTextBanner node={node} board={board} portId="idea" />
					{/* the text is written by Gaziyav AI (nodes/run/sources.ts generateTextRunner): its one service, named as the others */}
					<FixedServiceLine name="Gaziyav AI" />
					<Words node={node} name={PARAM.prompt} placeholder="What should the text be about?" />
				</div>
			);
		return <GenerateControls node={node} board={board} />;
	}
	return null;
}
