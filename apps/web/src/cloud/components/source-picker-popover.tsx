"use client";

import { type KeyboardEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import {
	Add01Icon,
	Camera01Icon,
	Cancel01Icon,
	Film01Icon,
	Folder01Icon,
	Image01Icon,
	Mic01Icon,
	Search01Icon,
	Tick02Icon,
	Upload04Icon,
	Video01Icon,
	VolumeHighIcon,
} from "@hugeicons/core-free-icons";
import { Button } from "@/components/ui/button";
import { HugeiconsIcon } from "@/components/ui/icon";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useEditor } from "@/editor/use-editor";
import { useT } from "@/i18n";
import type { MediaAsset } from "@/media/types";
import { isMediaPoolAsset } from "@/media/visibility";
import { clipSource } from "@/nodes/components/clip-source";
import { smartFilter } from "@/search/smart";
import type { TimelineElement, TimelineTrack } from "@/timeline";
import { cn } from "@/utils/ui";
import { mediaTimeToSeconds } from "@/wasm";
import {
	acceptedFileMimeString,
	acceptedSourceTypes,
	acceptsFileForSpecs,
	type AttachmentRoleSpec,
} from "./attachment-roles";
import {
	captureTimelineFrame,
	fileSeconds,
	fits,
	type Source,
	type SourceType,
} from "./source-pick";

export type PickerTab = "timeline" | "media";

export interface SourcePickerPopoverProps {
	roles: readonly AttachmentRoleSpec[];
	/** Optional explicit accepted SourceTypes override (defaults to types from `roles`). */
	accept?: readonly SourceType[];
	/** Allow selecting multiple media items or files in one pass. */
	allowBatch?: boolean;
	/** Maximum number of items that can be added in this pick session. */
	remainingSlots?: number;
	/** Allow capturing the current frame at the timeline playhead. */
	allowPlayheadFrame?: boolean;
	/** Optional audio recording callback; renders a compact Record action when provided. */
	onRecord?: () => void;
	/** Invoked with one or more picked sources. */
	onPick: (sources: Source[]) => void;
	/** Invoked when a selected computer file is unsupported or cannot be read. */
	onError?: (message: string) => void;
	/** Controlled open state. */
	open?: boolean;
	onOpenChange?: (open: boolean) => void;
	/** Default tab when opening (`timeline` by default). */
	defaultTab?: PickerTab;
	/** Custom trigger element; defaults to a compact `+` button with `data-attachment-add`. */
	trigger?: ReactNode;
	/** Accessible label for default trigger. */
	triggerLabel?: string;
	side?: "top" | "bottom" | "left" | "right";
	align?: "start" | "center" | "end";
	disabled?: boolean;
	/** Optional data attribute value forwarded to the file input for automation parity. */
	fileInputField?: string;
}

const TYPE_ICON: Record<SourceType, Parameters<typeof HugeiconsIcon>[0]["icon"]> = {
	image: Image01Icon,
	video: Video01Icon,
	audio: VolumeHighIcon,
};

const TYPE_LABEL: Record<SourceType, string> = {
	image: "Photo",
	video: "Video",
	audio: "Audio",
};

/** Formats seconds as `m:ss` (e.g. `0:02`, `1:14`). */
export function formatClockTime(seconds: number): string {
	const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
	const whole = Math.floor(safe);
	const mins = Math.floor(whole / 60);
	const secs = whole % 60;
	return `${mins}:${String(secs).padStart(2, "0")}`;
}

/** Formats a playhead frame timestamp as `m:ss.d` (e.g. `0:04.2`, `1:05.0`). */
export function formatFrameTimestamp(seconds: number): string {
	const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
	const mins = Math.floor(safe / 60);
	const rem = safe - mins * 60;
	const whole = Math.floor(rem);
	const tenth = Math.floor((rem - whole) * 10 + 1e-6);
	return `${mins}:${String(whole).padStart(2, "0")}.${tenth}`;
}

type DurationTranslate = (key: string, vars?: Record<string, string | number>) => string;

const TRACK_TYPE_LABEL: Record<TimelineTrack["type"], string> = {
	video: "Video",
	audio: "Audio",
	text: "Text",
	graphic: "Graphic",
	effect: "Effects",
};

/** Formats duration succinctly (`6 s` / `6 с`, `4.2 s` / `4.2 с`, `1:05`). */
export function formatShortDuration(seconds: number, translate?: DurationTranslate): string {
	const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
	if (safe >= 60) return formatClockTime(safe);
	const rounded = Math.round(safe * 10) / 10;
	const num = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
	return translate ? translate("{s} s", { s: num }) : `${num} s`;
}

/** Formats a clip trim range with exact start–end and duration (`0:02–0:08 · 6 s` / `0:02–0:08 · 6 с`). */
export function formatTrimSummary(
	trim?: { from: number; length: number },
	fallbackDuration?: number,
	translate?: DurationTranslate,
): string | null {
	if (trim && trim.length > 0) {
		const start = formatClockTime(trim.from);
		const end = formatClockTime(trim.from + trim.length);
		return `${start}–${end} · ${formatShortDuration(trim.length, translate)}`;
	}
	if (fallbackDuration && fallbackDuration > 0) {
		return formatShortDuration(fallbackDuration, translate);
	}
	return null;
}

interface TimelineClipEntry {
	element: TimelineElement & { mediaId: string };
	trackId: string;
	trackLabel: string;
	type: SourceType;
	asset: MediaAsset;
	selected: boolean;
	trim?: { from: number; length: number };
	durationSec?: number;
}

function AssetThumb({ asset, type }: { asset?: MediaAsset; type: SourceType }) {
	const [failedSrc, setFailedSrc] = useState<string | null>(null);
	// Strictly use pre-cached thumbnails (or direct image URL for photos). NEVER decode or autoplay <video>.
	const src = type === "audio" ? undefined : asset?.thumbnailUrl ?? (type === "image" ? asset?.url : undefined);
	return (
		<span
			aria-hidden="true"
			className={cn(
				"border-border/60 bg-[var(--gz-well,var(--muted))]/60 text-muted-foreground relative grid size-9 shrink-0 place-items-center overflow-hidden rounded-md border",
			)}
		>
			{src && src !== failedSrc ? (
				// eslint-disable-next-line @next/next/no-img-element
				<img
					src={src}
					alt=""
					className="size-full object-cover"
					loading="lazy"
					draggable={false}
					onError={() => setFailedSrc(src)}
				/>
			) : (
				<HugeiconsIcon icon={TYPE_ICON[type]} className="size-4 text-[var(--gz-ai)]" />
			)}
		</span>
	);
}

/**
 * Unified `+` Source Picker serving Timeline / Media pool / From computer (+ optional Record).
 * Uses Radix Popover with viewport collision flipping and available-height clamping so it stays
 * crisp and fully reachable in short (720×600 / 719×380) and narrow (320×600) windows alike.
 */
export function SourcePickerPopover({
	roles,
	accept,
	allowBatch = false,
	remainingSlots = 1,
	allowPlayheadFrame,
	onRecord,
	onPick,
	onError,
	open: controlledOpen,
	onOpenChange,
	defaultTab = "timeline",
	trigger,
	triggerLabel,
	side,
	align = "start",
	disabled = false,
	fileInputField,
}: SourcePickerPopoverProps) {
	const t = useT();
	const editor = useEditor();
	const assets = useEditor((e) => e.media.getAssets(), ["media"]);
	const tracks = useEditor((e) => e.scenes.getActiveSceneOrNull()?.tracks ?? null, ["scenes", "timeline"]);
	const selection = useEditor((e) => e.selection.getSelectedElements(), ["selection"]);
	const playheadTime = useEditor((e) => e.playback.getCurrentTime(), ["playback"]);

	const [internalOpen, setInternalOpen] = useState(false);
	const [autoSide, setAutoSide] = useState<"top" | "bottom">("bottom");
	const triggerRef = useRef<HTMLButtonElement>(null);
	const isControlled = controlledOpen !== undefined;
	const open = isControlled ? controlledOpen : internalOpen;
	const setOpen = (next: boolean) => {
		if (next && !side && typeof window !== "undefined") {
			const rect = triggerRef.current?.getBoundingClientRect();
			if (rect) {
				const spaceBelow = window.innerHeight - rect.bottom;
				const spaceAbove = rect.top;
				setAutoSide(spaceBelow < 280 && spaceAbove > spaceBelow ? "top" : "bottom");
			}
		}
		if (!isControlled) setInternalOpen(next);
		onOpenChange?.(next);
	};

	const [tab, setTab] = useState<PickerTab>(defaultTab);
	const [query, setQuery] = useState("");
	const [typeFilter, setTypeFilter] = useState<"all" | SourceType>("all");
	const [selectedIds, setSelectedIds] = useState<string[]>([]);
	const [activeIndex, setActiveIndex] = useState(0);
	const [keyboardNavigated, setKeyboardNavigated] = useState(false);

	const fileInputRef = useRef<HTMLInputElement>(null);
	const searchInputRef = useRef<HTMLInputElement>(null);
	const listRef = useRef<HTMLDivElement>(null);
	const tabRefs = useRef<Record<PickerTab, HTMLButtonElement | null>>({ timeline: null, media: null });
	const mountedRef = useRef(true);
	useEffect(() => {
		mountedRef.current = true;
		return () => {
			mountedRef.current = false;
		};
	}, []);

	// Reset transient picker UI state cleanly on each open (never touches draft/attachments).
	useEffect(() => {
		if (!open) return;
		setTab(defaultTab);
		setQuery("");
		setTypeFilter("all");
		setSelectedIds([]);
		setActiveIndex(0);
		setKeyboardNavigated(false);
	}, [open, defaultTab]);

	const effectiveRoles = useMemo<AttachmentRoleSpec[]>(() => {
		if (accept?.length) {
			return [{ id: "pick", label: "Media", accept: [...accept], max: Math.max(1, remainingSlots) }];
		}
		return [...roles];
	}, [accept, remainingSlots, roles]);

	const acceptedTypes = useMemo<SourceType[]>(
		() => (accept?.length ? [...accept] : acceptedSourceTypes(roles)),
		[accept, roles],
	);
	const acceptMime = useMemo(() => acceptedFileMimeString(effectiveRoles), [effectiveRoles]);
	const audioOnly = acceptedTypes.length === 1 && acceptedTypes[0] === "audio";
	const canCapturePlayhead =
		(allowPlayheadFrame ?? roles.some((role) => role.allowPlayheadFrame && role.accept.includes("image"))) &&
		acceptedTypes.includes("image");
	const batchEnabled = allowBatch && remainingSlots > 1;

	const assetById = useMemo(() => new Map(assets.map((asset) => [asset.id, asset])), [assets]);
	const selectedElementIds = useMemo(
		() => new Set(selection.map((entry) => entry.elementId)),
		[selection],
	);

	// Compatible timeline clips, selected clips sorted first, preserving exact clip identity & trim range.
	const timelineEntries = useMemo<TimelineClipEntry[]>(() => {
		if (!tracks) return [];
		const orderedTracks: Array<{ track: TimelineTrack; isMain: boolean }> = [
			{ track: tracks.main, isMain: true },
			...tracks.overlay.map((track) => ({ track, isMain: false })),
			...tracks.audio.map((track) => ({ track, isMain: false })),
		];
		const entries: TimelineClipEntry[] = [];
		for (const { track, isMain } of orderedTracks) {
			const trackLabel =
				track.label ||
				(track.name ? t(track.name) : "") ||
				(isMain ? t("Main") : t(TRACK_TYPE_LABEL[track.type]));
			for (const element of track.elements as TimelineElement[]) {
				if (element.type !== "video" && element.type !== "image" && element.type !== "audio") continue;
				if (!("mediaId" in element) || typeof element.mediaId !== "string") continue;
				const asset = assetById.get(element.mediaId);
				if (!asset) continue;
				if (!acceptedTypes.some((wanted) => fits(wanted, element.type))) continue;
				const kind = element.type === "image" ? "picture" : element.type;
				const ref = clipSource(element, track.id, kind);
				const durationSec =
					ref?.trim?.length ??
					(element.type !== "image" ? mediaTimeToSeconds({ time: element.duration }) : undefined);
				entries.push({
					element: element as TimelineElement & { mediaId: string },
					trackId: track.id,
					trackLabel,
					type: element.type,
					asset,
					selected: selectedElementIds.has(element.id),
					trim: ref?.trim,
					durationSec,
				});
			}
		}
		entries.sort((a, b) => Number(b.selected) - Number(a.selected));
		return entries;
	}, [tracks, assetById, acceptedTypes, selectedElementIds, t]);

	// Visual video clip under the current playhead for one-click "Current frame at playhead" capture.
	// Uses half-open [startTime, startTime + duration) matching preview/element-bounds.ts so exact cut
	// boundaries select the incoming clip, and skips hidden tracks.
	const playheadClip = useMemo(() => {
		if (!canCapturePlayhead || !tracks) return null;
		const visualTracks: TimelineTrack[] = [...[...tracks.overlay].reverse(), tracks.main];
		for (const track of visualTracks) {
			if (track.type !== "video" || track.hidden) continue;
			for (const element of track.elements as TimelineElement[]) {
				if (element.type !== "video") continue;
				if (!("mediaId" in element) || typeof element.mediaId !== "string") continue;
				if (playheadTime < element.startTime || playheadTime >= element.startTime + element.duration) continue;
				const asset = assetById.get(element.mediaId);
				if (asset && asset.type === "video") {
					return { element: element as TimelineElement & { mediaId: string }, trackId: track.id, asset };
				}
			}
		}
		return null;
	}, [canCapturePlayhead, tracks, playheadTime, assetById]);

	// Compatible Media pool assets.
	const compatibleMedia = useMemo(() => {
		return assets.filter(
			(asset) => isMediaPoolAsset(asset) && acceptedTypes.some((wanted) => fits(wanted, asset.type)),
		);
	}, [assets, acceptedTypes]);

	const availableFilterTypes = useMemo<SourceType[]>(() => {
		const present = new Set<SourceType>();
		for (const wanted of acceptedTypes) {
			present.add(wanted);
			if (wanted === "audio") present.add("video");
		}
		const ordered: SourceType[] = ["image", "video", "audio"];
		return ordered.filter((type) => present.has(type));
	}, [acceptedTypes]);

	const filteredMedia = useMemo(() => {
		const byType =
			typeFilter === "all"
				? compatibleMedia
				: compatibleMedia.filter((asset) => asset.type === typeFilter);
		return smartFilter({
			items: byType,
			query,
			fields: (asset) => [asset.name, asset.type],
		});
	}, [compatibleMedia, typeFilter, query]);

	useEffect(() => {
		setActiveIndex(0);
		setKeyboardNavigated(false);
	}, [tab, query, typeFilter]);

	useEffect(() => {
		if (!open || !keyboardNavigated) return;
		const activeEl = listRef.current?.querySelector<HTMLElement>('[data-picker-active="true"]');
		activeEl?.scrollIntoView?.({ block: "nearest" });
	}, [open, tab, activeIndex, keyboardNavigated]);

	function emitAndClose(sources: Source[]) {
		if (!sources.length) return;
		onPick(sources);
		setOpen(false);
	}

	function handlePlayheadCapture() {
		if (!playheadClip) return;
		const frame = captureTimelineFrame(editor, { element: playheadClip.element }, playheadClip.asset);
		emitAndClose([frame]);
	}

	function handlePickClip(entry: TimelineClipEntry) {
		const kind = entry.type === "image" ? "picture" : entry.type;
		const ref = clipSource(entry.element, entry.trackId, kind);
		if (!ref || ref.type === "text") return;
		emitAndClose([{ ...ref, type: ref.type }]);
	}

	function toggleMediaSelect(assetId: string) {
		setSelectedIds((prev) => {
			if (prev.includes(assetId)) return prev.filter((id) => id !== assetId);
			if (prev.length >= Math.max(1, remainingSlots)) return prev;
			return [...prev, assetId];
		});
	}

	function handlePickMedia(asset: MediaAsset) {
		if (batchEnabled && selectedIds.length > 0) {
			toggleMediaSelect(asset.id);
			return;
		}
		emitAndClose([{ from: "media", id: asset.id }]);
	}

	function handleConfirmBatch() {
		if (!selectedIds.length) return;
		emitAndClose(selectedIds.map((id) => ({ from: "media", id })));
	}

	function openComputerDialog() {
		fileInputRef.current?.click();
		setOpen(false);
	}

	async function handleComputerFiles(fileList: FileList | null) {
		const files = Array.from(fileList ?? []);
		if (!files.length) return;
		const accepted: File[] = [];
		let rejected = 0;
		for (const file of files) {
			if (acceptsFileForSpecs(effectiveRoles, file)) accepted.push(file);
			else rejected += 1;
		}
		const rejectedMessage = rejected > 0 ? t("Unsupported file type for this model") : null;
		if (accepted.length === 0) {
			if (rejectedMessage) onError?.(rejectedMessage);
			return;
		}
		// In batch mode, pass ALL accepted files so AttachmentComposer matches each file against
		// its own media-type role slots instead of blindly truncating before role assignment.
		const toResolve = batchEnabled ? accepted : accepted.slice(0, 1);
		const resolved: Source[] = await Promise.all(
			toResolve.map(async (file) => {
				const isImage = file.type.toLowerCase().startsWith("image/") || /\.(png|jpe?g|webp|gif|avif)$/i.test(file.name);
				const seconds = isImage ? undefined : await fileSeconds(file);
				return { from: "file", file, ...(seconds !== undefined ? { seconds } : {}) };
			}),
		);
		if (!mountedRef.current) return;
		onPick(resolved);
		// Notify after onPick so mixed selections ([valid.png, bad.txt]) preserve the rejection notice.
		if (rejectedMessage) onError?.(rejectedMessage);
	}

	function activateHighlightedItem(): boolean {
		if (tab === "timeline") {
			if (playheadClip && activeIndex === 0) {
				handlePlayheadCapture();
				return true;
			}
			const entry = timelineEntries[activeIndex - (playheadClip ? 1 : 0)];
			if (entry) {
				handlePickClip(entry);
				return true;
			}
			return false;
		}
		if (batchEnabled && selectedIds.length > 0) {
			handleConfirmBatch();
			return true;
		}
		const asset = filteredMedia[activeIndex];
		if (asset) {
			handlePickMedia(asset);
			return true;
		}
		return false;
	}

	function handleContentKeyDown(event: KeyboardEvent<HTMLDivElement>) {
		if (event.key === "Escape") {
			// Let Radix Popover close and restore focus to the `+` trigger cleanly.
			return;
		}
		// Never leak keyboard shortcuts (Space, J/K/L, Backspace, etc.) to the editor timeline while picker is open.
		event.stopPropagation();

		if (event.nativeEvent.isComposing || event.keyCode === 229) return;

		const totalItems =
			tab === "timeline"
				? timelineEntries.length + (playheadClip ? 1 : 0)
				: filteredMedia.length;

		if (event.key === "ArrowDown" && totalItems > 0) {
			event.preventDefault();
			setKeyboardNavigated(true);
			setActiveIndex((prev) => (prev + 1) % totalItems);
			return;
		}
		if (event.key === "ArrowUp" && totalItems > 0) {
			event.preventDefault();
			setKeyboardNavigated(true);
			setActiveIndex((prev) => (prev - 1 + totalItems) % totalItems);
			return;
		}
		if (event.key === "Enter") {
			const targetEl = event.target instanceof HTMLElement ? event.target : null;
			const isSearch = targetEl === searchInputRef.current;
			const isNonOptionControl = Boolean(
				targetEl?.closest(
					"[data-picker-close], [data-picker-computer], [data-picker-record], [data-picker-filter], [data-picker-check], [data-picker-add-selected], [data-picker-search-clear]",
				),
			);
			const isExplicitOption = Boolean(
				targetEl?.closest("[data-picker-clip], [data-picker-media], [data-picker-playhead-frame]"),
			);
			// If user navigated with ArrowUp/ArrowDown, is in search input, or focus is on container/tab after arrowing,
			// confirm the highlighted option cleanly on BOTH Timeline and Media tabs.
			if (!isNonOptionControl && !isExplicitOption && (isSearch || keyboardNavigated || !targetEl?.closest("button"))) {
				if (activateHighlightedItem()) {
					event.preventDefault();
				}
			}
		}
	}

	function handleTabListKeyDown(event: KeyboardEvent<HTMLDivElement>) {
		let nextTab: PickerTab | null = null;
		if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
			nextTab = tab === "timeline" ? "media" : "timeline";
		} else if (event.key === "Home") {
			nextTab = "timeline";
		} else if (event.key === "End") {
			nextTab = "media";
		}
		if (!nextTab) return;
		event.preventDefault();
		event.stopPropagation();
		setTab(nextTab);
		setKeyboardNavigated(false);
		tabRefs.current[nextTab]?.focus();
	}

	const defaultTrigger = (
		<button
			type="button"
			disabled={disabled}
			data-attachment-add
			aria-label={triggerLabel ?? t("Add media")}
			title={triggerLabel ?? t("Add media")}
			className={cn(
				"border-[var(--gz-input-border,var(--border))] bg-[var(--gz-well,var(--card))] text-foreground hover:border-[var(--gz-ai-border)] hover:bg-[var(--gz-ai-soft)] hover:text-[var(--gz-ai)] inline-flex h-8 cursor-pointer items-center justify-center gap-1 rounded-lg border px-2.5 text-xs font-medium transition-colors duration-[var(--gz-dur-micro)] outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50 motion-reduce:transition-none",
			)}
		>
			<HugeiconsIcon icon={Add01Icon} className="size-3.5 shrink-0" />
			<span>{triggerLabel ?? t("Add media")}</span>
		</button>
	);

	return (
		<>
			<Popover open={open} onOpenChange={setOpen}>
				<PopoverTrigger ref={triggerRef} asChild disabled={disabled}>
					{trigger ?? defaultTrigger}
				</PopoverTrigger>
				<PopoverContent
					side={side ?? autoSide}
					align={align}
					sideOffset={6}
					collisionPadding={8}
					avoidCollisions
					data-source-picker-popover=""
					aria-label={t("Source picker")}
					onKeyDown={handleContentKeyDown}
					className="border-[var(--gz-panel-edge,var(--border))] flex max-h-[min(22rem,var(--radix-popover-content-available-height))] w-[min(21.5rem,calc(100vw-1rem))] flex-col overflow-hidden rounded-xl p-0"
				>
					{/* Header: Source Tabs + Close */}
					<div className="border-[var(--gz-divider,var(--border))] flex shrink-0 flex-col gap-1.5 border-b px-2.5 pt-2 pb-2">
						<div className="flex items-center gap-1.5">
							<div
								role="tablist"
								aria-label={t("Source picker")}
								onKeyDown={handleTabListKeyDown}
								className="bg-[var(--gz-well,var(--muted))]/70 grid min-w-0 flex-1 grid-cols-2 gap-0.5 rounded-lg p-0.5"
							>
								<button
									ref={(el) => {
										tabRefs.current.timeline = el;
									}}
									type="button"
									role="tab"
									tabIndex={tab === "timeline" ? 0 : -1}
									aria-selected={tab === "timeline"}
									data-picker-tab="timeline"
									onClick={() => setTab("timeline")}
									className={cn(
										"inline-flex h-7 min-w-0 cursor-pointer items-center justify-center gap-1.5 rounded-md px-2 text-xs font-medium transition-colors outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring",
										tab === "timeline"
											? "bg-background text-foreground shadow-2xs"
											: "text-muted-foreground hover:text-foreground",
									)}
								>
									<HugeiconsIcon icon={Film01Icon} className="size-3.5 shrink-0" />
									<span className="truncate">{t("Timeline")}</span>
								</button>
								<button
									ref={(el) => {
										tabRefs.current.media = el;
									}}
									type="button"
									role="tab"
									tabIndex={tab === "media" ? 0 : -1}
									aria-selected={tab === "media"}
									data-picker-tab="media"
									onClick={() => setTab("media")}
									className={cn(
										"inline-flex h-7 min-w-0 cursor-pointer items-center justify-center gap-1.5 rounded-md px-2 text-xs font-medium transition-colors outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring",
										tab === "media"
											? "bg-background text-foreground shadow-2xs"
											: "text-muted-foreground hover:text-foreground",
									)}
								>
									<HugeiconsIcon icon={Folder01Icon} className="size-3.5 shrink-0" />
									<span className="truncate">{t("Media pool")}</span>
								</button>
							</div>
							<button
								type="button"
								data-picker-close
								aria-label={t("Close")}
								title={t("Close")}
								onClick={() => setOpen(false)}
								className="text-muted-foreground hover:bg-accent hover:text-foreground grid size-7 shrink-0 cursor-pointer place-items-center rounded-md transition-colors outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring"
							>
								<HugeiconsIcon icon={Cancel01Icon} className="size-3.5" />
							</button>
						</div>

						{/* Direct 1-click OS computer picker (+ optional audio Record) */}
						<div className="flex min-w-0 items-center gap-1.5">
							<button
								type="button"
								data-picker-computer
								onClick={openComputerDialog}
								className="border-border/80 bg-background/80 text-foreground hover:border-[var(--gz-ai-border)] hover:bg-[var(--gz-ai-soft)] inline-flex h-7 min-w-0 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring"
							>
								<HugeiconsIcon icon={Upload04Icon} className="size-3.5 shrink-0 text-[var(--gz-ai)]" />
								<span className="truncate">{t("From computer…")}</span>
							</button>
							{onRecord && (
								<button
									type="button"
									data-picker-record
									onClick={() => {
										setOpen(false);
										onRecord();
									}}
									className="border-border/80 bg-background/80 text-foreground hover:border-[var(--gz-ai-border)] hover:bg-[var(--gz-ai-soft)] inline-flex h-7 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring"
								>
									<HugeiconsIcon icon={Mic01Icon} className="size-3.5 shrink-0 text-[var(--gz-ai)]" />
									<span>{t("Record")}</span>
								</button>
							)}
						</div>
					</div>

					{/* Timeline Tab Panel */}
					{tab === "timeline" && (
						<div
							ref={listRef}
							role="tabpanel"
							data-picker-panel="timeline"
							className="scrollbar-thin flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto p-2"
						>
							{playheadClip && (
								<button
									type="button"
									data-picker-playhead-frame
									data-picker-active={activeIndex === 0 ? "true" : undefined}
									onMouseEnter={() => setActiveIndex(0)}
									onClick={handlePlayheadCapture}
									className={cn(
										"border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)] text-foreground hover:brightness-105 flex w-full min-w-0 cursor-pointer items-center gap-2.5 rounded-lg border px-2.5 py-2 text-left transition-colors outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring",
										activeIndex === 0 && "ring-1 ring-[var(--gz-ai)]",
									)}
								>
									<span className="bg-background/80 text-[var(--gz-ai)] grid size-8 shrink-0 place-items-center rounded-md">
										<HugeiconsIcon icon={Camera01Icon} className="size-4" />
									</span>
									<span className="flex min-w-0 flex-1 flex-col">
										<span className="truncate text-xs font-semibold">{t("Current frame at playhead")}</span>
										<span className="text-muted-foreground truncate text-[11px] tabular-nums">
											{playheadClip.asset.name} · {formatClockTime(mediaTimeToSeconds({ time: playheadTime }))}
										</span>
									</span>
								</button>
							)}

							{timelineEntries.length === 0 ? (
								<div
									data-picker-empty-timeline
									className="text-muted-foreground flex flex-col items-center justify-center gap-1 px-3 py-6 text-center text-xs"
								>
									<HugeiconsIcon icon={Film01Icon} className="size-5 opacity-60" />
									<span>{t("No compatible timeline clips")}</span>
								</div>
							) : (
								timelineEntries.map((entry, idx) => {
									const rowIdx = idx + (playheadClip ? 1 : 0);
									const rangeText = formatTrimSummary(entry.trim, entry.durationSec, t);
									const badgeText =
										audioOnly && entry.type === "video" ? t("Sound") : t(TYPE_LABEL[entry.type]);
									return (
										<button
											key={entry.element.id}
											type="button"
											data-picker-clip={entry.element.id}
											data-picker-active={activeIndex === rowIdx ? "true" : undefined}
											onMouseEnter={() => setActiveIndex(rowIdx)}
											onClick={() => handlePickClip(entry)}
											className={cn(
												"hover:bg-accent/80 flex w-full min-w-0 cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 text-left transition-colors outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring",
												activeIndex === rowIdx && "bg-accent",
											)}
										>
											<AssetThumb asset={entry.asset} type={entry.type} />
											<span className="flex min-w-0 flex-1 flex-col gap-0.5">
												<span className="flex min-w-0 items-center gap-1.5">
													<span className="text-foreground min-w-0 flex-1 truncate text-xs font-medium" title={entry.element.name}>
														{entry.element.name}
													</span>
													{entry.selected && (
														<span className="shrink-0 rounded-full border border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)] px-1.5 py-px text-[10px] font-medium text-[var(--gz-ai)]">
															{t("Selected")}
														</span>
													)}
												</span>
												<span className="text-muted-foreground flex min-w-0 items-center gap-1.5 text-[10px]">
													<span className="bg-accent/90 text-foreground/80 shrink-0 rounded px-1 py-px font-medium">
														{badgeText}
													</span>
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
						<div
							role="tabpanel"
							data-picker-panel="media"
							className="flex min-h-0 flex-1 flex-col overflow-hidden"
						>
							<div className="border-[var(--gz-divider,var(--border))] flex shrink-0 flex-col gap-1.5 border-b px-2.5 py-2">
								<div className="border-border/80 bg-[var(--gz-well,var(--background))] focus-within:border-[var(--gz-ai)] flex items-center gap-1.5 rounded-lg border px-2">
									<HugeiconsIcon icon={Search01Icon} className="text-muted-foreground size-3.5 shrink-0" />
									<input
										ref={searchInputRef}
										type="search"
										value={query}
										onChange={(e) => setQuery(e.target.value)}
										placeholder={t("Search media…")}
										aria-label={t("Search media…")}
										data-picker-search
										className="text-foreground placeholder:text-muted-foreground h-7 min-w-0 flex-1 bg-transparent text-xs outline-none"
									/>
									{query.length > 0 && (
										<button
											type="button"
											aria-label={t("Clear search")}
											data-picker-search-clear
											onClick={() => setQuery("")}
											className="text-muted-foreground hover:text-foreground grid size-5 shrink-0 cursor-pointer place-items-center rounded"
										>
											<HugeiconsIcon icon={Cancel01Icon} className="size-3" />
										</button>
									)}
								</div>

								{availableFilterTypes.length > 1 && (
									<div className="flex flex-wrap items-center gap-1" data-picker-type-filters>
										<button
											type="button"
											data-picker-filter="all"
											aria-pressed={typeFilter === "all"}
											onClick={() => setTypeFilter("all")}
											className={cn(
												"cursor-pointer rounded-full border px-2 py-0.5 text-[10px] font-medium transition-colors outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring",
												typeFilter === "all"
													? "border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)] text-[var(--gz-ai)]"
													: "border-border/70 text-muted-foreground hover:text-foreground",
											)}
										>
											{t("All")}
										</button>
										{availableFilterTypes.map((kind) => (
											<button
												key={kind}
												type="button"
												data-picker-filter={kind}
												aria-pressed={typeFilter === kind}
												onClick={() => setTypeFilter(kind)}
												className={cn(
													"cursor-pointer rounded-full border px-2 py-0.5 text-[10px] font-medium transition-colors outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring",
													typeFilter === kind
														? "border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)] text-[var(--gz-ai)]"
														: "border-border/70 text-muted-foreground hover:text-foreground",
												)}
											>
												{t(TYPE_LABEL[kind])}
											</button>
										))}
									</div>
								)}
							</div>

							<div ref={listRef} className="scrollbar-thin flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto p-2">
								{filteredMedia.length === 0 ? (
									query.trim().length > 0 ? (
										<div
											data-picker-empty-search
											className="text-muted-foreground flex flex-col items-center justify-center gap-1 px-3 py-6 text-center text-xs"
										>
											<HugeiconsIcon icon={Search01Icon} className="size-5 opacity-60" />
											<span className="break-words">{t("Nothing found for «{q}»", { q: query.trim() })}</span>
										</div>
									) : (
										<div
											data-picker-empty-media
											className="text-muted-foreground flex flex-col items-center justify-center gap-1 px-3 py-6 text-center text-xs"
										>
											<HugeiconsIcon icon={Folder01Icon} className="size-5 opacity-60" />
											<span>{t("No compatible media in project")}</span>
										</div>
									)
								) : (
									filteredMedia.map((asset, idx) => {
										const checked = selectedIds.includes(asset.id);
										const badgeText =
											audioOnly && asset.type === "video" ? t("Sound") : t(TYPE_LABEL[asset.type]);
										return (
											<div
												key={asset.id}
												data-picker-media-row={asset.id}
												className={cn(
													"hover:bg-accent/80 flex w-full min-w-0 items-center gap-1.5 rounded-lg px-1.5 py-1 transition-colors",
													(activeIndex === idx || checked) && "bg-accent",
												)}
												onMouseEnter={() => setActiveIndex(idx)}
											>
												{batchEnabled && (
													<button
														type="button"
														role="checkbox"
														aria-checked={checked}
														aria-label={asset.name}
														data-picker-check={asset.id}
														onClick={(e) => {
															e.stopPropagation();
															toggleMediaSelect(asset.id);
														}}
														className={cn(
															"grid size-4 shrink-0 cursor-pointer place-items-center rounded border transition-colors outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring",
															checked
																? "border-[var(--gz-ai)] bg-[var(--gz-ai)] text-[var(--gz-ai-fg)]"
																: "border-border bg-background",
														)}
													>
														{checked && <HugeiconsIcon icon={Tick02Icon} className="size-3" />}
													</button>
												)}
												<button
													type="button"
													data-picker-media={asset.id}
													data-picker-active={activeIndex === idx ? "true" : undefined}
													onClick={() => handlePickMedia(asset)}
													className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-md py-0.5 text-left outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring"
												>
													<AssetThumb asset={asset} type={asset.type} />
													<span className="flex min-w-0 flex-1 flex-col gap-0.5">
														<span className="text-foreground truncate text-xs font-medium" title={asset.name}>
															{asset.name}
														</span>
														<span className="text-muted-foreground flex min-w-0 items-center gap-1.5 text-[10px]">
															<span className="bg-accent/90 text-foreground/80 shrink-0 rounded px-1 py-px font-medium">
																{badgeText}
															</span>
															{asset.duration != null && asset.duration > 0 && (
																<span className="shrink-0 tabular-nums">
																	{formatShortDuration(asset.duration, t)}
																</span>
															)}
														</span>
													</span>
												</button>
											</div>
										);
									})
								)}
							</div>

							{batchEnabled && selectedIds.length > 0 && (
								<div className="border-[var(--gz-divider,var(--border))] bg-background/95 flex shrink-0 items-center justify-end gap-2 border-t px-2.5 py-2">
									<Button
										type="button"
										size="sm"
										data-picker-add-selected
										onClick={handleConfirmBatch}
										className="h-7 rounded-lg px-3 text-xs font-medium"
									>
										{t("Add selected ({n})", { n: selectedIds.length })}
									</Button>
								</div>
							)}
						</div>
					)}
				</PopoverContent>
			</Popover>

			{/* Mounted outside the popover portal so closing the popover before OS dialog return never drops files. */}
			<input
				ref={fileInputRef}
				type="file"
				accept={acceptMime}
				multiple={batchEnabled}
				className="hidden"
				data-picker-file-input=""
				data-video-file={fileInputField}
				onChange={(event) => {
					const files = event.target.files;
					void handleComputerFiles(files).finally(() => {
						if (fileInputRef.current) fileInputRef.current.value = "";
					});
				}}
			/>
		</>
	);
}
