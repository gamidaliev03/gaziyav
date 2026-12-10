"use client";
import { isMediaPoolAsset } from "@/media/visibility";

// The project's Media beside the board (the editor's Media panel is under the canvas): a tile dragged onto the board
// becomes a node of its kind holding that item; a click puts it in the middle of the view. The drag is the pointer's
// own (not the browser's drag and drop), so it follows the hand exactly and a real mouse in a test drives it the same.
import { AudioWave01Icon, Image02Icon, Search01Icon, SortingOneNineIcon, Video01Icon } from "@hugeicons/core-free-icons";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAssetsPanelStore } from "@/components/editor/panels/assets/assets-panel-store";
import { useAssetUrl } from "@/components/editor/panels/assets/source/tile-media";
import { groupByKind, kindHeading } from "@/components/editor/panels/assets/views/media-groups";
import { useProjectMediaSearch } from "@/components/editor/panels/assets/views/use-project-media-search";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { HugeiconsIcon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { useEditor } from "@/editor/use-editor";
import { useT } from "@/i18n";
import type { MediaAsset } from "@/media/types";
import { compareMedia, type MediaSortKey } from "@/search/media-sort";
import { cn } from "@/utils/ui";
import { KIND_ACCENT } from "./kinds";

export type DropAsset = (assetId: string, client: { x: number; y: number } | null) => void;

function Thumb({ asset }: { asset: MediaAsset }) {
	const url = useAssetUrl(asset.type === "image" ? asset : null);
	const src = asset.type === "image" ? url : asset.thumbnailUrl;
	const accent = asset.type === "audio" ? KIND_ACCENT.audio : asset.type === "video" ? KIND_ACCENT.video : KIND_ACCENT.picture;
	if (asset.type === "audio" || !src) {
		return (
			<span className="border-border/60 bg-muted/40 grid aspect-video w-full place-items-center rounded-lg border">
				<span className={cn("grid size-7 place-items-center rounded-md", accent.icon)}>
					<HugeiconsIcon icon={asset.type === "audio" ? AudioWave01Icon : asset.type === "video" ? Video01Icon : Image02Icon} className="size-3.5" />
				</span>
			</span>
		);
	}
	return <img src={src} alt="" draggable={false} loading="lazy" className="border-border/60 bg-muted/40 aspect-video w-full rounded-lg border object-cover" />;
}

function Tile({ asset, onDrop }: { asset: MediaAsset; onDrop: DropAsset }) {
	const start = useRef<{ x: number; y: number; id: number; moved: boolean } | null>(null);
	const [ghost, setGhost] = useState<{ x: number; y: number } | null>(null);
	const cancel = useCallback(() => {
		start.current = null;
		setGhost(null);
		window.removeEventListener("blur", cancel);
	}, []);
	useEffect(() => () => window.removeEventListener("blur", cancel), [cancel]);
	return (
		<>
			<button
				type="button"
				title={asset.name}
				className="hover:border-border/80 hover:bg-accent/70 focus-visible:ring-ring flex min-w-0 cursor-grab touch-none flex-col gap-1.5 rounded-xl border border-transparent p-1.5 text-left transition-colors outline-none focus-visible:ring-2 active:cursor-grabbing"
				data-canvas-media-tile={asset.id}
				data-canvas-media-type={asset.type}
				onPointerDown={(e) => {
					if (e.button !== 0 || !e.isPrimary) return;
					e.currentTarget.setPointerCapture(e.pointerId);
					start.current = { x: e.clientX, y: e.clientY, id: e.pointerId, moved: false };
					window.addEventListener("blur", cancel, { once: true });
				}}
				onPointerMove={(e) => {
					const s = start.current;
					if (s?.id !== e.pointerId || (!s.moved && Math.hypot(e.clientX - s.x, e.clientY - s.y) < 4)) return;
					s.moved = true;
					setGhost({ x: e.clientX, y: e.clientY });
				}}
				onPointerUp={(e) => {
					const s = start.current;
					if (s?.id !== e.pointerId || e.button !== 0) return;
					const { clientX: x, clientY: y } = e;
					cancel();
					if (s.moved || Math.hypot(x - s.x, y - s.y) >= 4) onDrop(asset.id, { x, y });
					else if (e.currentTarget.contains(document.elementFromPoint(x, y))) onDrop(asset.id, null);
				}}
				onPointerCancel={(e) => { if (start.current?.id === e.pointerId) cancel(); }}
				onLostPointerCapture={(e) => { if (start.current?.id === e.pointerId) cancel(); }}
				onClick={(e) => { if (e.detail === 0) onDrop(asset.id, null); }}
				onKeyDown={(e) => {
					if (e.key !== "Enter" || e.nativeEvent.isComposing || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
					e.preventDefault();
					e.stopPropagation();
					if (!e.repeat) onDrop(asset.id, null);
				}}
			>
				<Thumb asset={asset} />
				<span className="text-foreground/90 w-full truncate px-0.5 text-[11px] leading-tight" data-no-translate>
					{asset.name}
				</span>
			</button>
			{ghost && (
				<div className="pc-glass pointer-events-none fixed z-50 max-w-44 truncate rounded-lg px-2.5 py-1 text-[11px] font-medium shadow-xl" style={{ left: ghost.x + 10, top: ghost.y + 10 }} data-no-translate>
					{asset.name}
				</div>
			)}
		</>
	);
}

const SORTS: ReadonlyArray<{ key: MediaSortKey; label: string }> = [
	{ key: "name", label: "Name" },
	{ key: "type", label: "Type" },
	{ key: "duration", label: "Duration" },
	{ key: "size", label: "Size" },
	{ key: "date", label: "Date modified" },
	{ key: "origin", label: "Source or result" },
];

export function MediaDrawer({ onDrop }: { onDrop: DropAsset }) {
	const t = useT();
	const assets = useEditor((e) => e.media.getAssets(), ["media"]);
	const sortBy = useAssetsPanelStore((s) => s.mediaSortBy);
	const order = useAssetsPanelStore((s) => s.mediaSortOrder);
	const [query, setQuery] = useState("");
	const [rank, setRank] = useState(true);
	const searching = !!query.trim();
	const sorted = useMemo(() => assets
		.filter((a) => isMediaPoolAsset(a) && (a.type === "image" || a.type === "video" || a.type === "audio"))
		.sort((a, b) => compareMedia(a, b, sortBy, order)), [assets, sortBy, order]);
	const matches = useProjectMediaSearch(sorted, query, rank);
	const groups = useMemo(() => groupByKind(matches, (asset) => asset.type), [matches]);
	return (
		<aside aria-label={t("Media")} className="border-border/80 bg-card/60 flex w-52 max-w-[44%] shrink-0 flex-col border-r backdrop-blur-md" data-canvas-media>
			<div className="text-muted-foreground flex h-9 shrink-0 items-center justify-between gap-1 px-2.5 text-xs font-semibold">
				<span className="flex items-center gap-1.5">
					<span>{t("Media")}</span>
					{sorted.length > 0 && (
						<span className="bg-muted/70 text-muted-foreground rounded-full px-1.5 py-px text-[10px] font-medium tabular-nums">
							{sorted.length}
						</span>
					)}
				</span>
				<DropdownMenu>
					<DropdownMenuTrigger asChild>
						<button type="button" aria-label={t("Sort by")} title={t("Sort by")} className="hover:bg-accent hover:text-foreground focus-visible:ring-ring grid size-6.5 place-items-center rounded-md transition-colors outline-none focus-visible:ring-2" data-canvas-media-sort>
							<HugeiconsIcon icon={SortingOneNineIcon} className="size-4" />
						</button>
					</DropdownMenuTrigger>
					<DropdownMenuContent align="end">
						{searching && <DropdownMenuItem data-canvas-media-sort-by="relevance" onSelect={() => setRank(true)}>{t("Relevance")} {rank && "✓"}</DropdownMenuItem>}
						{SORTS.map(({ key, label }) => {
							const active = sortBy === key && !(searching && rank);
							return (
								<DropdownMenuItem key={key} data-canvas-media-sort-by={key} onSelect={() => {
									setRank(false);
									useAssetsPanelStore.getState().setMediaSort({ key, order: active && order === "asc" ? "desc" : "asc" });
								}}>
									{t(label)} {active && (order === "asc" ? "↑" : "↓")}
								</DropdownMenuItem>
							);
						})}
					</DropdownMenuContent>
				</DropdownMenu>
			</div>
			<div className="relative mx-2.5 mb-2 shrink-0">
				<HugeiconsIcon icon={Search01Icon} className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-3 -translate-y-1/2" />
				<Input
					type="search"
					value={query}
					onChange={(e) => { setQuery(e.currentTarget.value); if (!e.currentTarget.value.trim()) setRank(true); }}
					onKeyDown={(e) => {
						if (e.key !== "Escape" || !query) return;
						e.preventDefault();
						e.stopPropagation();
						setQuery("");
						setRank(true);
					}}
					aria-label={t("Search project media")}
					placeholder={t("Search project media")}
					className="border-border/80 bg-background/60 h-7.5 rounded-lg pl-7 text-xs"
					data-canvas-media-search
				/>
			</div>
			<div className="scrollbar-hidden min-h-0 flex-1 overflow-y-auto px-1.5 pb-3">
				{groups.length === 0 && (
					<p role="status" className="text-muted-foreground px-2 py-2 text-[11px] [overflow-wrap:anywhere]">
						{searching ? t("No media matches “{q}”", { q: query.trim() }) : t("Media is empty")}
					</p>
				)}
				{groups.map(({ kind, items }) => (
					<section key={kind} data-canvas-media-group={kind} className="mb-1.5">
						<h3 className="text-muted-foreground/85 px-2 pt-1.5 pb-1 text-[10px] font-semibold tracking-wider uppercase">{t(kindHeading(kind))}</h3>
						<div className="grid grid-cols-2 gap-1">
							{items.map((asset) => <Tile key={asset.id} asset={asset} onDrop={onDrop} />)}
						</div>
					</section>
				))}
			</div>
		</aside>
	);
}
