"use client";
import { isMediaPoolAsset } from "@/media/visibility";

import { ListHeading, materialGrid } from "@/components/editor/panels/assets/material-grid";
import { DEMO } from "@/demo/flag";
import { handOptions, handOver } from "@/generate/handover";
import { AddVoiceDialog } from "@/generate/components/my-voices";
import { MediaClipToolDialog } from "@/generate/components/media-clip-tools";
import { MediaFileRows } from "@/complete/media-file-rows";
import { mediaCopy } from "@/complete/media-actions";
import { TileHint } from "@/effects/components/tile-selection";
import { canvasChoicesFor, openCanvasWith } from "@/nodes/components/open-canvas";
import { type MediaRow, PendingMediaTile, SETTLE_CLASS, landingAssetIds, usePendingMedia, withPending } from "@/jobs/components/pending-media";
import { type Job, jobCenter, useJobsStore } from "@/jobs/store";
import { generateUUID } from "@/utils/id";
import Image from "next/image";
import { CONVERTIBLE_ACCEPT } from "@/media/convert";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { PanelView } from "@/components/editor/panels/assets/views/base-panel";
import { MediaDragOverlay } from "@/components/editor/panels/assets/drag-overlay";
import { DraggableItem } from "@/components/editor/panels/assets/draggable-item";
import { Button } from "@/components/ui/button";
import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { toast } from "sonner";
import {
	ContextMenu,
	ContextMenuContent,
	ContextMenuItem,
	ContextMenuSeparator,
	ContextMenuShortcut,
	ContextMenuTrigger,
} from "@/components/ui/context-menu";
import {
	DropdownMenu,
	DropdownMenuCheckboxItem,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuShortcut,
	DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
	Tooltip,
	TooltipContent,
	TooltipProvider,
	TooltipTrigger,
} from "@/components/ui/tooltip";
import { useEditor } from "@/editor/use-editor";
import { useFileUpload } from "@/media/use-file-upload";
import { invokeAction } from "@/actions";
import { processMediaAssets } from "@/media/processing";
import { splitKnownFiles } from "./known-files";
import { createMediaImportQueue } from "./media-import-queue";
import {
	SelectableItem,
	SelectableSurface,
	useSelection,
	useSelectionScope,
} from "@/selection";
import {
	type MediaSortKey,
	type MediaSortOrder,
	type MediaViewMode,
	useAssetsPanelStore,
} from "@/components/editor/panels/assets/assets-panel-store";
import { mediaInOrder } from "@/timeline/drag-media";
import { MASKABLE_ELEMENT_TYPES } from "@/timeline";
import type { MediaAsset } from "@/media/types";
import { cn } from "@/utils/ui";
import { placeFirstVideoIfEmpty, useImportedSelection } from "./auto-place";
import { WebImages } from "./web-images";
import { MediaCompounds, useMediaCompoundItems } from "./media-compounds";
import { insertMediaIntoRow } from "../source/source-monitor";
import { mediaDelete, requestPlayOnOpen, SOURCE_SCOPE_ATTR, sourceControls, useSourceStore } from "../source/source-store";
import { AudioTileWaveform, HoverScrubVideo, MarksBar } from "../source/tile-media";
import { searchMedia } from "@/search/media-search";
import { compareMedia } from "@/search/media-sort";
import { Input } from "@/components/ui/input";
import { groupByKind, groupWithPending, kindHeading } from "./media-groups";
import { useMediaGroupStore } from "./media-group-store";
import { useProjectMediaSearch } from "./use-project-media-search";
import { useStudioStore } from "@/studio/client/studio-store";
import {
	CloudUploadIcon,
	GridViewIcon,
	LeftToRightListDashIcon,
	SortingOneNineIcon,
	AiImageIcon,
	AiVideoIcon,
	Image02Icon,
	MusicNote01Icon,
	Video01Icon,
	YoutubeIcon,
	Search01Icon,
	Globe02Icon,
	Cancel01Icon,
	Add01Icon,
	PauseIcon,
	PlayIcon,
	Tick02Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon, type IconSvgElement } from "@/components/ui/icon";
import { useLang, useT } from "@/i18n";
import { getCutDirectorLabel, openCutDirector, registerCutSelection } from "@/agent/director/open";
import { tileActivation } from "../tile-activation";
import { isTileEnter } from "@/keyboard/navigation";

type DisplaySort = MediaSortKey | "relevance";

const imports = createMediaImportQueue();

export function MediaView() {
	const t = useT();
	const editor = useEditor();
	// a file's kept subtitles come with each new placement of it (subtitles/media-captions.ts)
	useEffect(() => void import("@/subtitles/media-captions").then((m) => m.watch()), []);
	const mediaFiles = useEditor((e) => e.media.getAssets(), ["media"]);
	// Only the id: the project object changes on every timeline edit.
	const activeProjectId = useEditor((e) => e.project.getActive().metadata.id, ["project"]);
	const session = useEditor((e) => e.media.getSessionToken(), ["project", "media"]);
	const [footer, setFooter] = useState<HTMLDivElement | null>(null);

	const {
		mediaViewMode,
		setMediaViewMode,
		mediaReveal,
		clearHighlight,
		mediaSortBy,
		mediaSortOrder,
		setMediaSort,
	} = useAssetsPanelStore();

	const isProcessing = imports.useProgress((job) => !!job && job.projectId === activeProjectId && job.session === session);

	const processFiles = (picked: File[]) => {
		if (!picked.length) return;
		if (!activeProjectId) {
			toast.error(t("No active project"));
			return;
		}
		const sceneId = editor.scenes.getActiveSceneOrNull()?.id;
		const current = () => editor.media.getSessionToken() === session && editor.project.getActiveOrNull()?.metadata.id === activeProjectId;
		void imports.enqueue({ projectId: activeProjectId, session }, async (signal, update) => {
			if (!current()) return;
			// Empty files have no media to decode. Report them once, ahead of routine duplicate notices.
			const empty = picked.filter((file) => file.size === 0);
			if (empty.length) {
				const message = empty.length === 1
					? t("Empty file. Choose another copy.")
					: t("Empty files skipped · {count}", { count: empty.length });
				toast.error(message, { description: empty.slice(0, 3).map((file) => file.name).join(", ") });
			}
			const { fresh: files, known } = await splitKnownFiles({
				files: empty.length ? picked.filter((file) => file.size > 0) : picked,
				assets: editor.media.getAssets(),
				originalOf: (id) => editor.media.getEditingOriginal(id)?.file,
				signal,
			});
			if (signal.aborted || !current()) return;
			if (known.length > 0 && !empty.length) {
				const panel = useAssetsPanelStore.getState();
				if (panel.activeTab === "media") panel.requestRevealMedia(known[0].assetId);
				toast(known.length === 1 ? t("{name} is already in Media", { name: known[0].file.name }) : t("{n} files are already in Media", { n: known.length }));
			}
			if (!files.length) return;

			const slots = files.map((file) => {
				const assetId = generateUUID();
				const type = file.type.startsWith("image/") ? "image" : file.type.startsWith("audio/") ? "audio" : "video";
				const still = type === "image" ? URL.createObjectURL(file) : undefined;
				const jobId = jobCenter.start({
					kind: "other",
					title: file.name,
					tab: "media",
					place: { media: { assetId, projectId: activeProjectId, name: file.name, type, origin: "source", still } },
				});
				return { file, assetId, jobId, still };
			});
			const added: MediaAsset[] = [];
			for (const [index, slot] of slots.entries()) {
				let landed = false;
				let temporaryUrl: string | undefined;
				const cancelConversion = () => useJobsStore.getState().jobs.find((job) => job.id === slot.jobId)?.cancel?.();
				try {
					if (signal.aborted || !current()) continue;
					update({ stage: "importing", current: index + 1, total: slots.length, name: slot.file.name });
					signal.addEventListener("abort", cancelConversion);
					const [asset] = await processMediaAssets({ files: [slot.file], job: slot.jobId });
					if (!asset) continue; // The decoder already reported the reason.
					temporaryUrl = asset.url;
					// The decoder may finish after Stop, a project switch, or reopening the same project.
					const saved = !signal.aborted && current()
						? await editor.media.addMediaAsset({ projectId: activeProjectId, asset: { ...asset, origin: "source", id: slot.assetId } })
						: null;
					if (!saved) {
						if (!signal.aborted && current()) toast.error(t("Couldn't import {name}", { name: slot.file.name }));
						continue;
					}
					temporaryUrl = undefined; // MediaManager owns it after a successful save.
					added.push(saved);
					// Activity retains finished jobs after the temporary import preview is released.
					jobCenter.update(slot.jobId, {
						place: { media: {
							assetId: saved.id, projectId: activeProjectId, name: saved.name, type: saved.type, origin: "source",
							still: saved.thumbnailUrl?.startsWith("data:") ? saved.thumbnailUrl : undefined,
						} },
					});
					jobCenter.finish(slot.jobId);
					landed = true;
				} catch (error) {
					console.error("Error processing files:", error);
					if (!signal.aborted && current()) toast.error(t("Couldn't import {name}", { name: slot.file.name }));
				} finally {
					signal.removeEventListener("abort", cancelConversion);
					if (!landed) jobCenter.remove(slot.jobId);
					if (temporaryUrl?.startsWith("blob:")) URL.revokeObjectURL(temporaryUrl);
					if (slot.still) URL.revokeObjectURL(slot.still);
				}
			}
			if (added.length && !signal.aborted && current() && editor.scenes.getActiveSceneOrNull()?.id === sceneId) {
				placeFirstVideoIfEmpty(editor, added);
				useImportedSelection.getState().set(added.map((asset) => asset.id));
			}
		}, () => {
			if (current()) toast.error(t("Selected file could not be read"));
		});
	};

	const importedPick = useImportedSelection((state) => state.pick);
	const { isDragOver, dragProps, openFilePicker, fileInputProps } =
		useFileUpload({
			accept: `image/*,video/*,audio/*,${CONVERTIBLE_ACCEPT}`,
			multiple: true,
			onFilesSelected: processFiles,
		});

	// Media the timeline uses asks first (CapCut): its clips go with it. Unused media goes at once. ⌘Z brings either back.
	const [pendingRemove, setPendingRemove] = useState<{ ids: string[]; uses: number } | null>(null);
	const removeNow = (ids: string[]) => invokeAction("remove-media-assets", { projectId: activeProjectId, assetIds: ids });
	const handleRemove = ({
		event,
		ids,
	}: {
		event: React.MouseEvent;
		ids: string[];
	}) => {
		event.stopPropagation();
		requestRemove(ids);
	};
	/** The tile menu's «Delete» and the ⌫ / Delete key (source-store.ts deleteSelectedMedia). */
	const requestRemove = (ids: string[]) => {
		const wanted = new Set(ids);
		const uses = editor.scenes
			.getScenes()
			.flatMap((scene) => [scene.tracks.main, ...scene.tracks.overlay, ...scene.tracks.audio])
			.flatMap((track) => track.elements as Array<{ mediaId?: string }>)
			.filter((element) => element.mediaId && wanted.has(element.mediaId)).length;
		if (uses > 0) setPendingRemove({ ids, uses });
		else removeNow(ids);
	};

	const filteredMediaItems = useMemo(() => mediaFiles
		.filter((item) => isMediaPoolAsset(item))
		.sort((a, b) => compareMedia(a, b, mediaSortBy, mediaSortOrder)), [mediaFiles, mediaSortBy, mediaSortOrder]);
	const [projectQuery, setProjectQuery] = useState("");
	const [webQuery, setWebQuery] = useState<string | null>(null);
	const [rankSearch, setRankSearch] = useState(true);
	const webMode = webQuery !== null;
	const query = webQuery ?? projectQuery;
	const searching = query.trim().length > 0;
	const displaySort = searching && rankSearch ? "relevance" : mediaSortBy;
	const handleSort = ({ key }: { key: DisplaySort }) => {
		setRankSearch(!searching || key === "relevance");
		if (key === "relevance") return;
		const order = displaySort === key && mediaSortOrder === "asc" ? "desc" : "asc";
		setMediaSort({ key, order });
	};
	const compounds = useMediaCompoundItems(query, mediaSortBy, mediaSortOrder, rankSearch);
	const searchRef = useRef<HTMLInputElement>(null);
	const openWebSearch = (text = "") => {
		setWebQuery(text);
		searchRef.current?.focus();
	};
	const updateSearch = (text: string) => {
		if (webMode) setWebQuery(text);
		else setProjectQuery(text);
		if (!text.trim()) setRankSearch(true);
	};
	const closeOrClearSearch = () => {
		if (webMode) setWebQuery(null);
		else updateSearch("");
	};
	// The user chose "Find it free on the web" on a generation card.
	const mediaQuery = useAssetsPanelStore((s) => s.mediaQuery);
	useEffect(() => {
		if (!mediaQuery) return;
		if (!DEMO) setWebQuery(mediaQuery);
		useAssetsPanelStore.getState().clearMediaQuery();
	}, [mediaQuery]);
	// Smart search (WISHES 111, src/search/media-search.ts): a kind said in words («видео», «фото», «музыка», «голос»),
	// a name typed loosely (typos, the other layout, translit), the words spoken in a clip (the captions heard in it —
	// nothing is transcribed for a search), what a generated item was made from, a length («длинные», «до 10 с»).
	const items = useProjectMediaSearch(filteredMediaItems, query, rankSearch);
	// (a generated picture, a lipsync take, a YouTube piece) are all media, in the order the user sorts by.
	// By kind (WISHES 110): Video, Photos, Audio… under headings inside the list, each folded or open as the user left it.
	// ⇧-click and the arrows go in the order the list shows; a folded group's items are not in it.
	const groupedByKind = useMediaGroupStore((s) => s.groupByKind);
	const folded = useMediaGroupStore((s) => s.folded);
	const orderedMediaIds = useMemo(
		() => (groupedByKind ? groupByKind(items, (item) => item.type).filter((g) => searching || !folded.includes(g.kind)).flatMap((g) => g.items) : items).map((item) => item.id),
		[items, groupedByKind, folded, searching],
	);
	const revealed = useRef<typeof mediaReveal>(null);
	const reveal = !webMode && mediaReveal && orderedMediaIds.includes(mediaReveal.id) ? mediaReveal : null;
	useEffect(() => {
		if (!mediaReveal) return;
		if (reveal) {
			revealed.current = reveal;
			return;
		}
		// Once shown, a later filter or fold belongs to the user. Only a new request can reveal the item again.
		if (revealed.current === mediaReveal) {
			clearHighlight(mediaReveal);
			return;
		}
		const item = filteredMediaItems.find((asset) => asset.id === mediaReveal.id);
		if (!item) {
			clearHighlight(mediaReveal);
			return;
		}
		if (webMode) {
			setWebQuery(null);
			return;
		}
		if (!items.includes(item)) {
			setProjectQuery("");
			setRankSearch(true);
		}
		if (groupedByKind) useMediaGroupStore.getState().unfold(item.type);
	}, [mediaReveal, reveal, filteredMediaItems, webMode, items, groupedByKind, clearHighlight]);
	// Items on their way (a YouTube piece, a web picture, a file being read): there already, where they will land.
	const assetIds = useMemo(() => new Set(mediaFiles.map((a) => a.id)), [mediaFiles]);
	const pendingJobs = usePendingMedia(activeProjectId, assetIds);
	const pending = useMemo(() => searchMedia({
		items: pendingJobs,
		query,
		fieldsOf: (job) => {
			const media = job.place?.media;
			return { name: media?.name ?? job.title, kind: media?.type ?? "", seconds: media?.duration, generated: media?.origin === "result", tags: [job.title] };
		},
	}), [pendingJobs, query]);
	const landing = landingAssetIds();

	return (
		<>
			<input {...fileInputProps} />
			<AlertDialog open={!!pendingRemove} onOpenChange={(open) => !open && setPendingRemove(null)}>
				<AlertDialogContent data-media-delete-confirm="">
					<AlertDialogHeader>
						<AlertDialogTitle>{t("Delete media used on the timeline?")}</AlertDialogTitle>
						<AlertDialogDescription>
							{(pendingRemove?.uses ?? 0) === 1
								? t("A clip on the timeline uses it. It goes too. ⌘Z brings everything back.")
								: t("{n} clips on the timeline use it. They go too. ⌘Z brings everything back.", { n: pendingRemove?.uses ?? 0 })}
						</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter>
						<AlertDialogCancel>{t("Cancel")}</AlertDialogCancel>
						<AlertDialogAction
							data-media-delete-go=""
							onClick={() => {
								if (pendingRemove) removeNow(pendingRemove.ids);
								setPendingRemove(null);
							}}
						>
							{t("Delete")}
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>

			{/* Media input: right-click anywhere in Media for every way to add media. */}
			<ContextMenu>
				<ContextMenuTrigger asChild>
					{/* Source scope: with the focus here, Space / J K L / I O act on the source preview. */}
					<div className="group/source relative flex h-full flex-col" {...{ [SOURCE_SCOPE_ATTR]: "" }} {...dragProps}>
			<PanelView
				title="Media"
				headerContent={
					<div className="relative w-full">
						<HugeiconsIcon icon={webMode ? Globe02Icon : Search01Icon} className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 z-10 size-3.5 -translate-y-1/2" />
						<Input
							ref={searchRef}
							value={query}
							onChange={(e) => updateSearch(e.target.value)}
							onKeyDown={(e) => {
								if (e.key !== "Escape" || (!webMode && !query)) return;
								e.stopPropagation();
								closeOrClearSearch();
							}}
							placeholder={t(webMode ? "Search the web" : "Search project media")}
							aria-label={t(webMode ? "Search the web" : "Search project media")}
							className={cn("h-7 pl-8 text-xs", (webMode || query) && "pr-7")}
							data-testid="media-search"
						/>
						{(webMode || query) && (
							<button
								type="button"
								className="text-muted-foreground hover:text-foreground absolute inset-y-0 right-0 grid w-7 place-items-center rounded"
								aria-label={t(webMode ? "Back to project search" : "Clear search")}
								title={t(webMode ? "Back to project search" : "Clear search")}
								data-media-search-close
								onClick={() => { closeOrClearSearch(); searchRef.current?.focus(); }}
							>
								<HugeiconsIcon icon={Cancel01Icon} className="size-3.5" />
							</button>
						)}
					</div>
				}
				actions={
					<MediaActions
						mediaViewMode={mediaViewMode}
						setMediaViewMode={setMediaViewMode}
						sortBy={displaySort}
						sortOrder={mediaSortOrder}
						searching={searching}
						onSort={handleSort}
						onImport={openFilePicker}
						onWeb={() => openWebSearch()}
					/>
				}
				className="min-h-0 flex-1"
				contentClassName="h-full"
			>
				<div className="flex h-full flex-col gap-3">
					{/* What a press on a tile did: the tile is marked with a ring and the panel says what a double-click does with it (effects/components/tile-selection.ts). */}
					<TileHint hint="Double-click to add at the playhead, or drag onto the timeline" />
					{webMode && !searching ? (
						<p className="text-muted-foreground px-1 text-xs">{t("Search for images and clips on the web")}</p>
					) : !searching && filteredMediaItems.length === 0 && pending.length === 0 && compounds.length === 0 ? (
						<div className="min-h-0 flex-1">
							<MediaDragOverlay
								isVisible={!isDragOver && !isProcessing}
								onClick={openFilePicker}
							/>
						</div>
					) : (
						<SelectableSurface
							// the box starts anywhere in the panel's empty space, its side margins too (as in Finder): the
							// surface runs under the panel's 8 px padding (a drag from just outside the tiles selected nothing)
							className="-mx-2 px-2"
							ariaLabel="Media"
							orderedIds={orderedMediaIds}
							reveal={reveal}
							newIds={importedPick}
							onRevealComplete={clearHighlight}
						>
							<MediaScopeRegistrar footer={footer} items={items} />
							<MediaDeleteKey onRemove={requestRemove} />
							<div className="flex flex-col gap-3 pb-3">
								{items.length + pending.length > 0 && (
									<MediaItemList
										items={items}
										pending={pending}
										landing={landing}
										sortBy={displaySort}
										expandGroups={searching}
										sortOrder={mediaSortOrder}
										mode={mediaViewMode}
										grouped={groupedByKind}
										onRemove={handleRemove}
									/>
								)}
								<MediaCompounds grid={mediaViewMode === "grid"} items={compounds} />
								{!webMode && searching && items.length + pending.length + compounds.length === 0 && (
									<div
										data-gz-empty=""
										className="flex flex-col items-start gap-2 rounded-xl border border-[var(--gz-line)] bg-[var(--gz-s2)] p-3"
									>
										<p className="text-muted-foreground text-xs">{t("No media matches “{q}”", { q: query.trim() })}</p>
										{!DEMO && <Button type="button" variant="outline" size="sm" onClick={() => openWebSearch(query)}>{t("Search the web")}</Button>}
									</div>
								)}
								{webMode && searching && !DEMO && <WebImages query={query} />}
							</div>
						</SelectableSurface>
					)}
				</div>
			</PanelView>
			<div ref={setFooter} className="shrink-0" hidden={isProcessing} />
			{isProcessing && <ImportStatus onStop={() => searchRef.current?.focus({ preventScroll: true })} />}
			{/* Keep the selection provider and its scroll position alive through drop and dragleave. */}
			{isDragOver && (
				<div aria-hidden="true" className="bg-background/90 pointer-events-none absolute inset-0 z-20 grid items-center overflow-hidden p-2">
					<MediaDragOverlay isVisible isDragOver />
				</div>
			)}
					</div>
				</ContextMenuTrigger>
				<ContextMenuContent>
					<ContextMenuItem onSelect={openFilePicker}>
						Import files…
						<ContextMenuShortcut>⌘I</ContextMenuShortcut>
					</ContextMenuItem>
					{/* the browser edition has neither (a clip by link and web pictures need the app) */}
					{!DEMO && (
						<>
							<ContextMenuItem onSelect={() => useStudioStore.getState().setYoutubeOpen(true)}>
								YouTube link…
								<ContextMenuShortcut>⇧⌘Y</ContextMenuShortcut>
							</ContextMenuItem>
							<ContextMenuItem
								onSelect={() => window.setTimeout(() => openWebSearch(), 50)}
							>
								Web images…
							</ContextMenuItem>
						</>
					)}
				</ContextMenuContent>
			</ContextMenu>
		</>
	);
}


function ImportStatus({ onStop }: { onStop: () => void }) {
	const job = imports.useProgress();
	const t = useT();
	if (!job) return null;
	const stopLabel = t("Stop importing and clear the queue");
	const text = job.stage === "importing"
		? t("Importing {current} of {total}", { current: job.current, total: job.total })
		: job.stage === "checking" ? t("Checking for duplicates") : t("Stopping import…");
	return (
		<div data-media-import-status="" className="flex shrink-0 items-center gap-2 border-t px-2 text-xs tabular-nums">
			<div role="status" className="min-w-0 flex-1 py-1.5">
				<div>{text}</div>
				{job.stage === "importing" && <div className="text-muted-foreground truncate" title={job.name}>{job.name}</div>}
				{job.waiting > 0 && <div className="text-muted-foreground">{t("Queued batches · {count}", { count: job.waiting })}</div>}
			</div>
			{job.stage !== "stopping" && (
				<Button type="button" size="sm" variant="ghost" className="min-w-11 pointer-coarse:min-h-11"
					aria-label={stopLabel}
					title={stopLabel}
					onClick={() => { imports.stop(); onStop(); }}
				>
					{t("Stop")}
				</Button>
			)}
		</div>
	);
}

function canOpenDraft(assets: MediaAsset[]) {
	return assets.some((asset) => asset.type !== "audio") && assets.every((asset) => asset.file?.size > 0);
}

function MediaScopeRegistrar({ footer, items }: { footer: HTMLElement | null; items: MediaAsset[] }) {
	useSelectionScope();
	const t = useT();
	const lang = useLang((s) => s.lang);
	const { selectedIds, getOrderedSelection, isSelected } = useSelection();
	useEffect(() => registerCutSelection(getOrderedSelection), [getOrderedSelection]);
	if (!footer || selectedIds.length < 2) return null;
	const selection = getOrderedSelection();
	if (selection.length < 2) return null;
	// Desktop has the same ordered selection available in the header.
	const canDraft = !!footer.closest(".gz-mobile") && canOpenDraft(items.filter((asset) => isSelected(asset.id)));
	return createPortal(
		<div data-media-selection="" className="flex flex-wrap items-center justify-between gap-x-2 border-t px-2 py-1 text-xs tabular-nums"
			onMouseDown={(e) => e.stopPropagation()}
			onClick={(e) => e.stopPropagation()}
		>
			<span role="status">{t("Selected · {count}", { count: selection.length })}</span>
			{canDraft && (
				<Button type="button" size="sm" variant="ghost" className="text-primary pointer-coarse:min-h-11"
					aria-haspopup="dialog"
					onClick={(event) => {
						// WebKit does not focus tapped buttons. Give the dialog a return target.
						event.currentTarget.focus({ preventScroll: true });
						openCutDirector(selection);
					}}
				>
					{getCutDirectorLabel(lang)}
				</Button>
			)}
		</div>,
		footer,
	);
}

/** ⌫ / Delete removes the files selected in Media (the key dispatcher asks through source-store.ts). */
function MediaDeleteKey({ onRemove }: { onRemove: (ids: string[]) => void }) {
	const { selectedIds } = useSelection();
	const selected = useRef(selectedIds);
	selected.current = selectedIds;
	const remove = useRef(onRemove);
	remove.current = onRemove;
	useEffect(() => {
		mediaDelete.current = () => {
			if (selected.current.length === 0) return false;
			remove.current([...selected.current]);
			return true;
		};
		return () => {
			mediaDelete.current = null;
		};
	}, []);
	return null;
}

function MediaAssetDraggable({
	item,
	preview,
	variant,
	isRounded,
}: {
	item: MediaAsset;
	preview: React.ReactNode;
	variant: "card" | "compact";
	isRounded?: boolean;
}) {
	const t = useT();
	const editor = useEditor();
	// A selected tile dragged with others selected takes them all along, in the order Media shows them.
	const { isSelected, selectedIds, getOrderedSelection } = useSelection();
	const selected = isSelected(item.id);
	const stackIds =
		selected && selectedIds.length > 1 ? getOrderedSelection() : null;
	// CapCut: one click on a media item shows it in the player — play it, mark In / Out (I, O) and add that part with
	// «+» or by dragging. A click on the timeline (or Play) brings the player back to the timeline.
	const onlySelected = selectedIds.length === 1 ? selectedIds[0] : null;
	useEffect(() => {
		if (onlySelected === item.id) useSourceStore.getState().open(item.id);
	}, [onlySelected, item.id]);
	// A click on the tile that is already the only selection opens it again: after «Back to timeline», or a press in the
	// timeline, the selection did not change, so the effect above stayed silent and the click did nothing (the owner,
	// 22.11, «попадания мимо» in Media).
	const onlySelectedRef = useRef(onlySelected);
	onlySelectedRef.current = onlySelected;
	// ▶ on the tile: opens the item in the player and PLAYS it (it only opened it, so a press looked like nothing);
	// pressed again it pauses; the glyph is the source's own state while it shows this item.
	const playingHere = useSourceStore((state) => state.assetId === item.id && state.playing);
	const playFromTile = useCallback(() => {
		const state = useSourceStore.getState();
		if (state.assetId === item.id && sourceControls.current) {
			sourceControls.current.toggle();
			return;
		}
		requestPlayOnOpen(item.id);
		state.open(item.id);
	}, [item.id]);
	const openOnClick = useCallback(() => {
		if (onlySelectedRef.current === item.id) useSourceStore.getState().open(item.id);
	}, [item.id]);

	const indicator = selected && (
		<span
			aria-hidden="true"
			data-media-selected-indicator=""
			className={cn(
				"bg-primary text-primary-foreground pointer-events-none absolute z-10 grid size-4 place-items-center rounded-full",
				variant === "card" ? "top-1 right-1" : "top-1/2 right-2 -translate-y-1/2",
			)}
		>
			<HugeiconsIcon icon={Tick02Icon} className="size-2.5" />
		</span>
	);
	const play = (
		<button
			type="button"
			data-source-open
			aria-label={playingHere ? t("Pause {name} in the player", { name: item.name }) : t("Play {name} in the player", { name: item.name })}
			title={playingHere ? t("Pause") : t("Play in the player — mark In / Out while it plays")}
			className={cn(
				"focus-visible:ring-ring absolute grid size-6 cursor-pointer place-items-center rounded-full bg-black/70 text-white transition-opacity duration-[var(--gz-dur-micro)] ease-[var(--gz-ease-out)] hover:bg-black/85 focus-visible:ring-2 focus-visible:outline-hidden motion-reduce:transition-none [[data-gz-motion=reduced]_&]:transition-none",
				variant === "card" ? "top-1 left-1" : "top-1/2 left-3 -translate-y-1/2",
				!playingHere && "opacity-0 group-hover/media:opacity-100 group-focus-visible/media:opacity-100 focus-visible:opacity-100",
			)}
			// The press stays on the button: the tile's selection surface would capture the pointer and take the click.
			onPointerDown={(event) => event.stopPropagation()}
			onClick={(event) => {
				event.stopPropagation();
				playFromTile();
			}}
			onDoubleClick={(event) => event.stopPropagation()}
		>
			<HugeiconsIcon icon={playingHere ? PauseIcon : PlayIcon} className="size-3" />
		</button>
	);
	const addToTimeline = () => insertMediaIntoRow({
		editor,
		assets: stackIds && isTileEnter() ? mediaInOrder(editor.media.getAssets(), stackIds) : [item],
	});
	// Keep numbered takes such as 01_v2.mp4 distinct even with a long shared prefix.
	const characters = Array.from(item.name);
	const ending = characters.length > 16
		? characters.slice(-9).join("").replace(/^[ _-]+/u, "")
		: "";
	const tail = /^\d+[ _-]/u.test(ending)
		? ending
		: ending.replace(/^.*[ _-](?=[^ _-]+\.)/u, "");
	const label = (
		<span aria-hidden="true" className={variant === "compact" && tail ? "flex" : undefined}>
			{tail ? (
				<>
					<span className="block truncate">{item.name.slice(0, -tail.length)}</span>
					<span className={variant === "card" ? "block truncate font-medium tabular-nums" : "shrink-0 tabular-nums"}>{tail}</span>
				</>
			) : item.name}
		</span>
	);
	// In list mode the row itself is a button. Its playback control must be a sibling.
	const tile = (
		<DraggableItem
			name={item.name}
			compactLabel={label}
			stackCount={stackIds?.length ?? 1}
			preview={variant === "card" ? (
				<div className="relative size-full">
					{preview}
					{indicator}
					{play}
				</div>
			) : preview}
			dragData={{
				id: item.id,
				type: "media",
				mediaType: item.type,
				name: item.name,
				...(stackIds
					? { ids: stackIds }
					: item.type !== "audio" && {
							targetElementTypes: [...MASKABLE_ELEMENT_TYPES],
						}),
			}}
			shouldShowPlusOnDrag={false}
			onTileClick={openOnClick}
			// dragged out of the window: the file itself, into Finder or a chat
			dragOut={item.file ? { id: item.id, name: item.name, file: item.file } : undefined}
			// Enter adds the selection in display order. Double-click and + add this tile alone.
			onAddToTimeline={addToTimeline}
			shouldShowLabel={variant !== "card"}
			variant={variant}
			aspectRatio={1}
			isRounded={isRounded}
			containerClassName={variant === "card" ? "w-full" : item.duration ? "pr-20" : "pr-5"}
		/>
	);
	if (variant === "card") {
		return (
			<>
				{tile}
				<span
					title={item.name}
					onDoubleClick={tileActivation(addToTimeline).onDoubleClick}
					className={cn(
						"mt-1 line-clamp-2 w-full cursor-pointer text-left text-[11px] leading-tight [overflow-wrap:anywhere] group-hover/media:text-foreground group-focus-visible/media:text-foreground",
						selected ? "text-foreground" : "text-muted-foreground",
					)}
				>
					<span className="sr-only">{item.name}</span>
					{label}
				</span>
			</>
		);
	}
	return (
		<>
			{tile}
			{item.duration ? (
				<span className="pointer-events-none absolute top-1/2 right-8 -translate-y-1/2">
					<MediaDurationLabel duration={item.duration} />
				</span>
			) : null}
			{indicator}
			{play}
		</>
	);
}

function MediaItemWithContextMenu({
	item,
	children,
	onRemove,
}: {
	item: MediaAsset;
	children: React.ReactNode;
	onRemove: ({
		event,
		ids,
	}: {
		event: React.MouseEvent;
		ids: string[];
	}) => void;
}) {
	const [cloning, setCloning] = useState(false);
	const [mediaTool, setMediaTool] = useState<"lipsync" | "translate" | null>(null);
	return (
		<>
			<ContextMenu>
				<ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
				<ContextMenuContent>
					<MediaItemMenuActions item={item} onRemove={onRemove} onCloneVoice={() => setCloning(true)} onMediaTool={setMediaTool} />
				</ContextMenuContent>
			</ContextMenu>
			{mediaTool && <MediaClipToolDialog asset={item} kind={mediaTool} onClose={() => setMediaTool(null)} />}
			{cloning && <AddVoiceDialog open={cloning} onOpenChange={setCloning} onAdded={() => setCloning(false)} file={item.file} />}
		</>
	);
}

// Radix mounts this child only while the menu is present, including its exit animation.
// Closed tiles do not resolve the selection or build model/canvas choices.
function MediaItemMenuActions({ item, onRemove, onCloneVoice, onMediaTool }: {
	item: MediaAsset;
	onRemove: ({ event, ids }: { event: React.MouseEvent; ids: string[] }) => void;
	onCloneVoice: () => void;
	onMediaTool: (kind: "lipsync" | "translate") => void;
}) {
	const editor = useEditor();
	const tr = useT();
	const lang = useLang((s) => s.lang);
	const t = tr;
	const { isSelected, selectedIds, getOrderedSelection } = useSelection();
	const idsToDelete = isSelected(item.id) ? selectedIds : [item.id];
	const deleteLabel = idsToDelete.length > 1 ? tr("Delete {n} items", { n: idsToDelete.length }) : tr("Delete");

	// «Insert at the playhead»: this item; the selection's own row adds every selected item in Media's order (rule B)
	const addAtPlayhead = () => insertMediaIntoRow({ editor, assets: [item] });
	const selection = isSelected(item.id) && selectedIds.length > 1 ? getOrderedSelection() : null;
	const addSelection = () =>
		selection && insertMediaIntoRow({ editor, assets: mediaInOrder(editor.media.getAssets(), selection) });

	const handItems = mediaInOrder(editor.media.getAssets(), selection ?? [item.id]);
	const handChoices = DEMO ? [] : handOptions(handItems);
	const canvasItems = handItems.map((asset) => ({ mediaId: asset.id, type: asset.type, name: asset.name }));
	const soundFiles = handItems.filter((asset) => asset.file.size > 0 && (asset.type === "audio" || (asset.type === "video" && asset.hasAudio !== false)));
	// The original file, through the app's Save dialog.
	const saveCopy = () => {
		const copy = mediaCopy(editor, item);
		const url = URL.createObjectURL(copy.file);
		const link = document.createElement("a");
		link.href = url;
		link.download = copy.name;
		document.body.appendChild(link);
		link.click();
		link.remove();
		window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
	};

	return (
		<>
			<ContextMenuItem onSelect={() => useSourceStore.getState().open(item.id)}>Open in the source preview</ContextMenuItem>
			<ContextMenuItem onSelect={addAtPlayhead}>Insert at the playhead</ContextMenuItem>
			{selection && (
				<ContextMenuItem data-add-selection="" onSelect={addSelection}>
					Add the selected to the timeline
				</ContextMenuItem>
			)}
			{canOpenDraft(handItems) && (
				<ContextMenuItem data-media-auto-edit="" onSelect={() => openCutDirector(selection ?? [item.id])}>
					<span className="text-primary font-medium">{getCutDirectorLabel(lang)}</span>
					{selection && <ContextMenuShortcut>{selection.length}</ContextMenuShortcut>}
				</ContextMenuItem>
			)}
			{/* hand on to AI video (generate/handover.ts): this item, or the selection in Media's order */}
			{handChoices.length > 0 && <ContextMenuSeparator />}
			{handChoices.map((o) => (
				<ContextMenuItem key={o.action} data-hand={o.action} onSelect={() => void handOver(o.action, handItems).catch((e) => toast.error((e as Error).message))}>
					{t(o.label)}
				</ContextMenuItem>
			))}
			{handChoices.length > 0 && <ContextMenuSeparator />}
			{/* «В канве»: the node canvas's ready chain for what is selected (nodes/components/open-canvas.ts) */}
			{!DEMO && canvasChoicesFor(canvasItems).map((c) => (
				<ContextMenuItem key={c.id} data-hand={`canvas-${c.id}`} onSelect={() => openCanvasWith(canvasItems, c.id)}>
					{t("In the canvas")}: {t(c.title)}
				</ContextMenuItem>
			))}
			{/* a clip not on the timeline: the Lipsync and Translator services with the file itself (result into Media) */}
			{!DEMO && item.type === "video" && (
				<ContextMenuItem data-hand="lipsync" onSelect={() => onMediaTool("lipsync")}>
					{t("Lipsync…")}
				</ContextMenuItem>
			)}
			{!DEMO && (item.type === "video" || item.type === "audio") && (
				<ContextMenuItem data-hand="translate" onSelect={() => onMediaTool("translate")}>
					{t("Translate…")}
				</ContextMenuItem>
			)}
			{/* Sound tools create Media results for the selected files that have sound. */}
			{!DEMO && (item.type === "audio" || item.type === "video") &&
				([
					["voiceEnhance", "Clean up the sound"],
					["separate", "Split voice and music"],
					["voiceChange", "Change the voice"],
				] as const).map(([fam, label]) => (
					<ContextMenuItem
						key={fam}
						data-hand={`sound-${fam}`}
						disabled={!soundFiles.length}
						title={soundFiles.length ? undefined : t("This file has no sound")}
						onSelect={() => {
							const projectId = editor.project.getActiveOrNull()?.metadata.id;
							if (!projectId) return;
							void import("@/neural/apply")
								.then(({ processMediaFiles }) => processMediaFiles(projectId, soundFiles, fam))
								.catch((error) => toast.error((error as Error).message));
						}}
					>
						{t(label)}
					</ContextMenuItem>
				))}
			{/* the sound as the Lipsync tool's voice (the clip chosen there, or the one selected on the timeline) */}
			{!DEMO && item.type === "audio" && (
				<ContextMenuItem
					data-hand="for-lipsync"
					onSelect={() =>
						void (async () => {
							const pid = editor.project.getActiveOrNull()?.metadata.id;
							if (!pid) return;
							const { setVoiceFromAsset } = await import("@/studio/client/voice-timeline");
							const { currentClip } = await import("@/studio/client/editor-bridge");
							const { draftKey } = await import("@/studio/client/studio-store");
							// the draft the Lipsync tool shows: the clip chosen there, else the project's own
							const clip = currentClip(editor);
							await setVoiceFromAsset(clip ? draftKey(pid, clip.elementId) : pid, item);
							const { useAiWindows } = await import("../ai-windows-store");
							if (!useAiWindows.getState().open.includes("photo")) {
								const panel = useAssetsPanelStore.getState();
								panel.setActiveTab("avatar");
								panel.setSection("avatar", "photo");
							}
						})().catch((e) => toast.error((e as Error).message))
					}
				>
					{t("For lipsync")}
				</ContextMenuItem>
			)}
			{/* subtitles heard in the file, kept with it: captions under its clips now and every later one */}
			{(item.type === "audio" || item.type === "video") && (
				<ContextMenuItem
					data-hand="subtitles"
					onSelect={() => {
						const id = toast.loading(t("Hearing the speech"));
						void import("@/subtitles/media-captions")
							.then((m) => m.subtitlesFromMediaFile(item))
							.then((r) => toast.success(r.placed ? t("Subtitles are on the timeline under the clip") : t("Subtitles are kept with the file: they come with it onto the timeline"), { id }))
							.catch((e) => toast.error(t((e as Error).message), { id }));
					}}
				>
					{t("Subtitles from speech")}
				</ContextMenuItem>
			)}
			{!DEMO && item.type === "audio" && (
				<ContextMenuItem data-hand="clone-voice" onSelect={onCloneVoice}>
					{t("Clone voice…")}
				</ContextMenuItem>
			)}
			{/* Show in Finder · Rename… · Replace file… (complete/media-file-rows.tsx) */}
			<MediaFileRows item={item} />
			<ContextMenuItem onSelect={saveCopy}>Save a copy…</ContextMenuItem>
			<ContextMenuItem
				variant="destructive"
				onClick={(event: React.MouseEvent<HTMLDivElement>) =>
					onRemove({ event, ids: idsToDelete })
				}
			>
				{deleteLabel}
			</ContextMenuItem>
		</>
	);
}

function MediaItemList({
	items,
	pending = [],
	landing,
	sortBy = "name",
	sortOrder = "asc",
	mode,
	grouped = false,
	expandGroups = false,
	onRemove,
}: {
	items: MediaAsset[];
	/** Items on their way, shown where they will land (src/jobs/components/pending-media.tsx). */
	pending?: Job[];
	/** Items that just took their placeholder's place: they settle in. */
	landing?: ReadonlySet<string>;
	sortBy?: string;
	sortOrder?: "asc" | "desc";
	mode: MediaViewMode;
	/** Under kind headings (Video, Photos, Audio…), each folding. */
	grouped?: boolean;
	expandGroups?: boolean;
	onRemove: ({
		event,
		ids,
	}: {
		event: React.MouseEvent;
		ids: string[];
	}) => void;
}) {
	const folded = useMediaGroupStore((s) => s.folded);
	const toggleFolded = useMediaGroupStore((s) => s.toggleFolded);
	if (!grouped) return <MediaRows rows={withPending(items, pending, sortBy, sortOrder)} landing={landing} mode={mode} onRemove={onRemove} />;
	// An item on its way stands in the group it lands in, where the sort puts it there.
	const groups = groupWithPending(items, pending, (asset) => asset.type, (job) => job.place?.media?.type ?? "other");
	return (
		<div className="flex flex-col gap-1">
			{groups.map((group) => {
				const open = expandGroups || !folded.includes(group.kind);
				return (
					<section key={group.kind} data-media-group={group.kind} className={cn(open && "pb-2")}>
						<ListHeading
							id={group.kind}
							label={kindHeading(group.kind)}
							count={group.assets.length + group.pending.length}
							open={open}
							onToggle={expandGroups ? undefined : () => toggleFolded(group.kind)}
							className="mb-1"
						/>
						{open && <MediaRows rows={withPending(group.assets, group.pending, sortBy, sortOrder)} landing={landing} mode={mode} onRemove={onRemove} />}
					</section>
				);
			})}
		</div>
	);
}

function MediaRows({
	rows,
	landing,
	mode,
	onRemove,
}: {
	rows: MediaRow<MediaAsset>[];
	landing?: ReadonlySet<string>;
	mode: MediaViewMode;
	onRemove: ({ event, ids }: { event: React.MouseEvent; ids: string[] }) => void;
}) {
	const isGrid = mode === "grid";

	return (
		<div
			className={cn(!isGrid && "flex flex-col gap-1.5")}
			style={isGrid ? materialGrid() : undefined}
			data-material-grid={isGrid ? "" : undefined}
		>
			{rows.map((row: MediaRow<MediaAsset>) =>
				"pending" in row ? (
					<PendingMediaTile key={row.pending.place?.media?.assetId} job={row.pending} variant={isGrid ? "grid" : "compact"} />
				) : (
				<MediaItemWithContextMenu item={row.asset} onRemove={onRemove} key={row.asset.id}>
					<SelectableItem
						data-media-tile={row.asset.id}
						className={cn(
							"rounded-xl border border-transparent group/media outline-none transition-colors duration-[var(--gz-dur-micro)] ease-[var(--gz-ease-out)] hover:border-[var(--gz-line)] hover:bg-[var(--gz-hover)] aria-selected:ring-0 aria-selected:border-[var(--gz-accent-border)] aria-selected:bg-[var(--gz-accent-soft)] focus-visible:outline-2 focus-visible:outline-dashed focus-visible:outline-ring focus-visible:outline-offset-1 motion-reduce:transition-none [[data-gz-motion=reduced]_&]:transition-none",
							// A 70px thumbnail leaves room for the timecode and + without changing the grid pitch.
							isGrid ? "group min-w-0 rounded-lg p-[2px]" : "w-full px-1.5 py-0.5",
							landing?.has(row.asset.id) && SETTLE_CLASS,
						)}
						id={row.asset.id}
					>
						<MediaAssetDraggable
							item={row.asset}
							preview={
								<MediaPreview
									item={row.asset}
									variant={isGrid ? "grid" : "compact"}
								/>
							}
							variant={isGrid ? "card" : "compact"}
							isRounded={isGrid ? true : undefined}
						/>
					</SelectableItem>
				</MediaItemWithContextMenu>
				),
			)}
		</div>
	);
}

function formatDuration({ duration }: { duration: number }) {
	const min = Math.floor(duration / 60);
	const sec = Math.floor(duration % 60);
	return `${min}:${sec.toString().padStart(2, "0")}`;
}

function MediaDurationBadge({ duration }: { duration?: number }) {
	if (!duration) return null;

	return (
		// Bottom left: the «+» of the tile takes the bottom-right corner on hover.
		<div
			data-timecode=""
			style={duration >= 100 * 60 ? { paddingInline: 2, fontSize: 10 } : undefined}
			className="pointer-events-none absolute bottom-1 left-1 rounded bg-black/80 px-1 font-mono text-[11px] leading-4 font-semibold tabular-nums text-white"
		>
			{formatDuration({ duration })}
		</div>
	);
}

function MediaDurationLabel({ duration }: { duration?: number }) {
	if (!duration) return null;

	return (
		<span data-timecode="" className="font-mono text-xs tabular-nums opacity-70">{formatDuration({ duration })}</span>
	);
}

function MediaTypePlaceholder({
	icon,
	label,
	duration,
}: {
	icon: IconSvgElement;
	label: string;
	duration?: number;
}) {
	return (
		<div className="text-muted-foreground bg-muted/30 flex size-full flex-col items-center justify-center rounded">
			<HugeiconsIcon icon={icon} className="size-6" />
			<span className="text-xs">{label}</span>
			<MediaDurationLabel duration={duration} />
		</div>
	);
}

export function MediaPreview({
	item,
	variant = "grid",
}: {
	item: MediaAsset;
	variant?: "grid" | "compact";
}) {
	const shouldShowDurationBadge = variant === "grid";
	// A list thumbnail is just 24px. The time belongs beside the name.
	if (variant === "compact" && (item.type === "audio" || (item.type === "video" && !item.thumbnailUrl))) {
		return (
			<span className="text-muted-foreground bg-muted/40 grid size-full place-items-center">
				<HugeiconsIcon icon={item.type === "audio" ? MusicNote01Icon : Video01Icon} className="size-4" />
			</span>
		);
	}

	if (item.type === "image") {
		return (
			<div className="relative flex size-full items-center justify-center bg-muted">
				<Image
					src={item.url ?? ""}
					alt={item.name}
					fill
					sizes="100vw"
					className="object-cover"
					loading="lazy"
					unoptimized
				/>
				{/* A still has no duration badge: without a mark a flat photo read as a broken placeholder. */}
				<div className="absolute bottom-1 left-1 grid size-5 place-items-center rounded bg-black/70 text-white" title="Image">
					<HugeiconsIcon icon={Image02Icon} className="size-3" />
				</div>
			</div>
		);
	}

	if (item.type === "video") {
		if (item.thumbnailUrl) {
			return (
				<div className="relative size-full">
					<Image
						src={item.thumbnailUrl}
						alt={item.name}
						fill
						sizes="100vw"
						className="rounded object-cover"
						loading="lazy"
						unoptimized
					/>
					{variant === "grid" && <HoverScrubVideo asset={item} />}
					{shouldShowDurationBadge ? (
						<MediaDurationBadge duration={item.duration} />
					) : null}
					<MarksBar asset={item} />
				</div>
			);
		}

		return (
			<MediaTypePlaceholder
				icon={Video01Icon}
				label="Video"
				duration={item.duration}
			/>
		);
	}

	if (item.type === "audio") {
		return (
			<div className="relative size-full">
				<AudioTileWaveform asset={item} />
				<MediaDurationBadge duration={item.duration} />
				<MarksBar asset={item} />
			</div>
		);
	}

	return (
		<MediaTypePlaceholder icon={Image02Icon} label="Unknown" />
	);
}

function MediaActions({
	mediaViewMode,
	setMediaViewMode,
	sortBy,
	sortOrder,
	searching,
	onSort,
	onImport,
	onWeb,
}: {
	mediaViewMode: MediaViewMode;
	setMediaViewMode: (mode: MediaViewMode) => void;
	sortBy: DisplaySort;
	sortOrder: MediaSortOrder;
	searching: boolean;
	onSort: ({ key }: { key: DisplaySort }) => void;
	onImport: () => void;
	onWeb: () => void;
}) {
	return (
		// The search, «+» (every way to add) and one menu for the view and the order (the owner, 12.11: nothing twice).
		<div className="flex gap-1">
			<AddMediaMenu onImport={onImport} onWeb={onWeb} />
			<TooltipProvider>
				<Tooltip>
					<DropdownMenu>
						<TooltipTrigger asChild>
							<DropdownMenuTrigger asChild>
								<Button
									size="icon"
									variant="ghost"
									aria-label="View and sort"
									data-media-view-menu
									className="items-center justify-center"
								>
									<HugeiconsIcon icon={SortingOneNineIcon} />
								</Button>
							</DropdownMenuTrigger>
						</TooltipTrigger>
						<DropdownMenuContent align="end">
							<DropdownMenuItem onSelect={() => setMediaViewMode(mediaViewMode === "grid" ? "list" : "grid")}>
								<HugeiconsIcon icon={mediaViewMode === "grid" ? LeftToRightListDashIcon : GridViewIcon} />
								{mediaViewMode === "grid" ? "List" : "Grid"}
							</DropdownMenuItem>
							<GroupByKindItem />
							<DropdownMenuSeparator />
							{searching && <SortMenuItem label="Relevance" sortKey="relevance" currentSortBy={sortBy} currentSortOrder={sortOrder} onSort={onSort} />}
							<SortMenuItem
								label="Name"
								sortKey="name"
								currentSortBy={sortBy}
								currentSortOrder={sortOrder}
								onSort={onSort}
							/>
							<SortMenuItem
								label="By kind"
								sortKey="type"
								currentSortBy={sortBy}
								currentSortOrder={sortOrder}
								onSort={onSort}
							/>
							<SortMenuItem
								label="Duration"
								sortKey="duration"
								currentSortBy={sortBy}
								currentSortOrder={sortOrder}
								onSort={onSort}
							/>
							<SortMenuItem
								label="File size"
								sortKey="size"
								currentSortBy={sortBy}
								currentSortOrder={sortOrder}
								onSort={onSort}
							/>
							<SortMenuItem label="Date modified" sortKey="date" currentSortBy={sortBy} currentSortOrder={sortOrder} onSort={onSort} />
							<SortMenuItem label="Source or result" sortKey="origin" currentSortBy={sortBy} currentSortOrder={sortOrder} onSort={onSort} />
						</DropdownMenuContent>
					</DropdownMenu>
					<TooltipContent>
						<p>View and sort</p>
					</TooltipContent>
				</Tooltip>
			</TooltipProvider>
		</div>
	);
}

/** «Group by kind»: a switch in the «View and sort» menu, on from the start (WISHES 110). The menu stays open. */
function GroupByKindItem() {
	const on = useMediaGroupStore((s) => s.groupByKind);
	const set = useMediaGroupStore((s) => s.setGroupByKind);
	return (
		<DropdownMenuCheckboxItem checked={on} onCheckedChange={(value) => set(value === true)} data-media-group-switch="">
			Group by kind
		</DropdownMenuCheckboxItem>
	);
}

/** Every way to add media behind one compact button (fits the narrowest panel); same items as the right-click menu. */
function AddMediaMenu({
	onImport,
	onWeb,
}: {
	onImport: () => void;
	onWeb: () => void;
}) {
	// "Search images on the web" focuses the search field: the menu must not take the focus back when it closes.
	const keepFocus = useRef(false);
	// 14.11, «зачем вообще это нужно». The files on that shelf stay on disk untouched; the editor imports from Finder.)
	return (
		<>
		<DropdownMenu>
			<DropdownMenuTrigger asChild>
				<Button
					variant="ghost"
					size="icon"
					className="shrink-0 items-center justify-center"
					title="Add"
					aria-label="Add"
					data-testid="media-add"
				>
					<HugeiconsIcon icon={Add01Icon} className="size-4" />
				</Button>
			</DropdownMenuTrigger>
			<DropdownMenuContent
				align="start"
				className="min-w-64"
				onCloseAutoFocus={(event) => {
					if (!keepFocus.current) return;
					keepFocus.current = false;
					event.preventDefault();
				}}
			>
				<DropdownMenuItem onSelect={onImport}>
					<HugeiconsIcon icon={CloudUploadIcon} />
					Import files…
					<DropdownMenuShortcut>⌘I</DropdownMenuShortcut>
				</DropdownMenuItem>
				{/* the browser edition has neither (a clip by link and web pictures need the app): they opened nothing there */}
				{!DEMO && (
					<>
						<DropdownMenuItem onSelect={() => useStudioStore.getState().setYoutubeOpen(true)}>
							<HugeiconsIcon icon={YoutubeIcon} />
							YouTube link…
							<DropdownMenuShortcut>⇧⌘Y</DropdownMenuShortcut>
						</DropdownMenuItem>
						<DropdownMenuItem
							onSelect={() => {
								keepFocus.current = true;
								window.setTimeout(onWeb, 50);
							}}
						>
							<HugeiconsIcon icon={Image02Icon} />
							Web images…
						</DropdownMenuItem>
					</>
				)}
				<DropdownMenuItem onSelect={() => useAssetsPanelStore.getState().openSection("media", "ai-image")} data-media-add="ai-image">
					<HugeiconsIcon icon={AiImageIcon} />
					AI photo…
				</DropdownMenuItem>
				<DropdownMenuItem onSelect={() => useAssetsPanelStore.getState().openSection("media", "ai-video")} data-media-add="ai-video">
					<HugeiconsIcon icon={AiVideoIcon} />
					AI video…
				</DropdownMenuItem>
			</DropdownMenuContent>
		</DropdownMenu>
		</>
	);
}

function SortMenuItem({
	label,
	sortKey,
	currentSortBy,
	currentSortOrder,
	onSort,
}: {
	label: string;
	sortKey: DisplaySort;
	currentSortBy: DisplaySort;
	currentSortOrder: MediaSortOrder;
	onSort: ({ key }: { key: DisplaySort }) => void;
}) {
	const t = useT();
	const isActive = currentSortBy === sortKey;
	const arrow = !isActive ? "" : sortKey === "relevance" ? "✓" : currentSortOrder === "asc" ? "↑" : "↓";

	return (
		<DropdownMenuItem onSelect={() => onSort({ key: sortKey })} data-media-sort={sortKey}>
			{t(label)} {arrow}
		</DropdownMenuItem>
	);
}
