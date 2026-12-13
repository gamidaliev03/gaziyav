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
import { type Job, jobCenter } from "@/jobs/store";
import { generateUUID } from "@/utils/id";
import Image from "next/image";
import { CONVERTIBLE_ACCEPT } from "@/media/convert";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
import { isTileEnter } from "@/keyboard/navigation";

type DisplaySort = MediaSortKey | "relevance";

export function MediaView() {
	const t = useT();
	const editor = useEditor();
	// a file's kept subtitles come with each new placement of it (subtitles/media-captions.ts)
	useEffect(() => void import("@/subtitles/media-captions").then((m) => m.watch()), []);
	const mediaFiles = useEditor((e) => e.media.getAssets(), ["media"]);
	// Only the id: the project object changes on every timeline edit.
	const activeProjectId = useEditor((e) => e.project.getActive()?.metadata.id);

	const {
		mediaViewMode,
		setMediaViewMode,
		mediaReveal,
		clearHighlight,
		mediaSortBy,
		mediaSortOrder,
		setMediaSort,
	} = useAssetsPanelStore();

	const [isProcessing, setIsProcessing] = useState(false);
	const [progress, setProgress] = useState(0);

	const processFiles = async ({ files: picked }: { files: File[] }) => {
		if (!picked || picked.length === 0) return;
		if (!activeProjectId) {
			toast.error(t("No active project"));
			return;
		}
		// A file that is already in Media is shown, not added a second time.
		const sceneId = editor.scenes.getActiveSceneOrNull()?.id;
		const { fresh: files, known } = await splitKnownFiles({
			files: picked,
			assets: editor.media.getAssets(),
			originalOf: (id) => editor.media.getEditingOriginal(id)?.file,
		});
		if (known.length > 0 && editor.project.getActiveOrNull()?.metadata.id === activeProjectId) {
			useAssetsPanelStore.getState().requestRevealMedia(known[0].assetId);
			toast(known.length === 1 ? t("{name} is already in Media", { name: known[0].file.name }) : t("{n} files are already in Media", { n: known.length }));
		}
		if (files.length === 0) return;

		setIsProcessing(true);
		setProgress(0);
		// Each file is in Media at once (grey, its picture when it is one), and lands in its place when it has been read:
		// no toast, the items themselves show it (the owner, 13.11).
		const slots = files.map((file) => {
			const assetId = generateUUID();
			const type: "video" | "image" | "audio" = file.type.startsWith("image/") ? "image" : file.type.startsWith("audio/") ? "audio" : "video";
			const still = type === "image" ? URL.createObjectURL(file) : undefined;
			const jobId = jobCenter.start({
				kind: "other",
				title: file.name,
				tab: "media",
				place: { media: { assetId, projectId: activeProjectId, name: file.name, type, origin: "source", still } },
			});
			return { file, assetId, jobId, still };
		});
		try {
			const added = [];
			let done = 0;
			for (const slot of slots) {
				try {
					const [asset] = await processMediaAssets({
						files: [slot.file],
						job: slot.jobId,
						onProgress: ({ progress }: { progress: number }) => setProgress(Math.round(((done + progress / 100) / slots.length) * 100)),
					});
					const landed = asset
						? await editor.media.addMediaAsset({ projectId: activeProjectId, asset: { ...asset, origin: "source", id: slot.assetId } })
						: null;
					// Not read (unsupported, damaged — processMediaAssets said why) or no room: the item goes.
					if (landed) {
						// Activity retains finished jobs after the temporary import preview is released.
						jobCenter.update(slot.jobId, {
							place: { media: {
								assetId: landed.id, projectId: activeProjectId, name: landed.name, type: landed.type, origin: "source",
								still: landed.thumbnailUrl?.startsWith("data:") ? landed.thumbnailUrl : undefined,
							} },
						});
						jobCenter.finish(slot.jobId);
					} else jobCenter.remove(slot.jobId);
					added.push(landed);
				} catch (error) {
					console.error("Error processing files:", error);
					jobCenter.remove(slot.jobId);
				} finally {
					if (slot.still) setTimeout(() => URL.revokeObjectURL(slot.still as string), 2000);
					done++;
				}
			}
			if (editor.project.getActiveOrNull()?.metadata.id === activeProjectId && editor.scenes.getActiveSceneOrNull()?.id === sceneId) {
				placeFirstVideoIfEmpty(editor, added);
				// shown as new in Media for a moment, NOT selected (place D)
				useImportedSelection.getState().set(added.flatMap((asset) => (asset ? [asset.id] : [])));
			}
		} finally {
			setIsProcessing(false);
			setProgress(0);
		}
	};

	const importedPick = useImportedSelection((state) => state.pick);
	const { isDragOver, dragProps, openFilePicker, fileInputProps } =
		useFileUpload({
			accept: `image/*,video/*,audio/*,${CONVERTIBLE_ACCEPT}`,
			multiple: true,
			onFilesSelected: (files) => processFiles({ files }),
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
					<div className="group/source h-full" {...{ [SOURCE_SCOPE_ATTR]: "" }}>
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
						isProcessing={isProcessing}
						sortBy={displaySort}
						sortOrder={mediaSortOrder}
						searching={searching}
						onSort={handleSort}
						onImport={openFilePicker}
						onWeb={() => openWebSearch()}
					/>
				}
				className={cn(isDragOver && "bg-accent/30")}
				contentClassName="h-full"
				{...dragProps}
			>
				<div className="flex h-full flex-col gap-3">
					{/* What a press on a tile did: the tile is marked with a ring and the panel says what a double-click does with it (effects/components/tile-selection.ts). */}
					<TileHint hint="Double-click to add at the playhead, or drag onto the timeline" />
					{webMode && !searching && !isDragOver ? (
						<p className="text-muted-foreground px-1 text-xs">{t("Search for images and clips on the web")}</p>
					) : !searching && (isDragOver || (filteredMediaItems.length === 0 && pending.length === 0 && compounds.length === 0)) ? (
						<div className="min-h-0 flex-1">
							<MediaDragOverlay
								isVisible={true}
								isProcessing={isProcessing}
								progress={progress}
								isDragOver={isDragOver}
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
							<MediaScopeRegistrar />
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


function MediaScopeRegistrar() {
	useSelectionScope();
	const { getOrderedSelection } = useSelection();
	useEffect(() => registerCutSelection(getOrderedSelection), [getOrderedSelection]);
	return null;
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

	return (
		<DraggableItem
			name={item.name}
			stackCount={stackIds?.length ?? 1}
			preview={
				// One click selects and shows the item in the player (CapCut); ▶ on hover does the same; double-click / ↵
				// insert it at the playhead.
				<div className="relative size-full">
					{preview}
					{selected && variant === "card" && (
						<span
							aria-hidden="true"
							data-media-selected-indicator=""
							className="bg-primary text-primary-foreground pointer-events-none absolute top-1 right-1 z-10 grid size-4 place-items-center rounded-full"
						>
							<HugeiconsIcon icon={Tick02Icon} className="size-2.5" />
						</span>
					)}
					<button
						type="button"
						data-source-open
						aria-label={playingHere ? t("Pause {name} in the player", { name: item.name }) : t("Play {name} in the player", { name: item.name })}
						title={playingHere ? t("Pause") : t("Play in the player — mark In / Out while it plays")}
						className={cn(
							"focus-visible:ring-ring absolute top-1 left-1 grid size-6 cursor-pointer place-items-center rounded-full bg-black/70 text-white transition-opacity duration-[var(--gz-dur-micro)] ease-[var(--gz-ease-out)] hover:bg-black/85 focus-visible:ring-2 focus-visible:outline-hidden motion-reduce:transition-none [[data-gz-motion=reduced]_&]:transition-none",
							!playingHere && "opacity-0 group-hover:opacity-100 group-focus-visible/media:opacity-100 focus-visible:opacity-100",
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
				</div>
			}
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
			// «+» and a double-click add THIS tile only, whatever is selected (after an import all the files are selected:
			// one «+» must give one clip — the lead, place-B2); ↵ in Media adds the whole selection, in Media's order (rule B)
			onAddToTimeline={() => insertMediaIntoRow({ editor, assets: stackIds && isTileEnter() ? mediaInOrder(editor.media.getAssets(), stackIds) : [item] })}
			variant={variant}
			aspectRatio={1}
			isRounded={isRounded}
			containerClassName={variant === "card" ? "w-full" : undefined}
		/>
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
			{handItems.some((asset) => asset.type !== "audio") && (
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
							isGrid ? "min-w-0 rounded-lg p-[2px]" : "w-full px-1.5 py-0.5",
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
		<div data-timecode="" className="pointer-events-none absolute bottom-1 left-1 rounded bg-black/75 px-1 font-mono text-[10px] leading-[15px] font-medium tabular-nums text-white">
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
	variant,
}: {
	icon: IconSvgElement;
	label: string;
	duration?: number;
	variant: "muted" | "bordered";
}) {
	const iconClassName = cn("size-6", variant === "bordered" && "mb-1");

	return (
		<div
			className={cn(
				"text-muted-foreground flex size-full flex-col items-center justify-center rounded",
				variant === "muted" ? "bg-muted/30" : "border",
			)}
		>
			<HugeiconsIcon icon={icon} className={iconClassName} />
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
				variant="muted"
			/>
		);
	}

	if (item.type === "audio") {
		if (variant === "grid") {
			return (
				<div className="relative size-full">
					<AudioTileWaveform asset={item} />
					<MediaDurationBadge duration={item.duration} />
					<MarksBar asset={item} />
				</div>
			);
		}
		return (
			<MediaTypePlaceholder
				icon={MusicNote01Icon}
				label="Audio"
				duration={item.duration}
				variant="bordered"
			/>
		);
	}

	return (
		<MediaTypePlaceholder icon={Image02Icon} label="Unknown" variant="muted" />
	);
}

function MediaActions({
	mediaViewMode,
	setMediaViewMode,
	isProcessing,
	sortBy,
	sortOrder,
	searching,
	onSort,
	onImport,
	onWeb,
}: {
	mediaViewMode: MediaViewMode;
	setMediaViewMode: (mode: MediaViewMode) => void;
	isProcessing: boolean;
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
			<AddMediaMenu isProcessing={isProcessing} onImport={onImport} onWeb={onWeb} />
			<TooltipProvider>
				<Tooltip>
					<DropdownMenu>
						<TooltipTrigger asChild>
							<DropdownMenuTrigger asChild>
								<Button
									size="icon"
									variant="ghost"
									disabled={isProcessing}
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
	isProcessing,
	onImport,
	onWeb,
}: {
	isProcessing: boolean;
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
				<DropdownMenuItem onSelect={onImport} disabled={isProcessing}>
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
