"use client";

import { t } from "@/i18n";
import { Add01Icon, ArrowDown01Icon } from "@hugeicons/core-free-icons";
import { fold, HugeiconsIcon } from "@/components/ui/icon";
import type { CSSProperties } from "react";
import { cn } from "@/utils/ui";
import { stopTileDoubleClick } from "./tile-activation";

/**
 * CapCut's material tile: a 76 pt square, the same in every tab (media, stickers, effects, text, captions, filters…).
 * A wider panel fits more tiles in a row; it never zooms them or stretches them into rectangles. Measured on CapCut
 * 9.5: columns 15 pt apart, rows 11 pt — taken to the 4-point grid (DESIGN.md G1, des2 D5): 16 and 12.
 */
export const MATERIAL_TILE = 76;
// The virtualized sticker rows must use the same gaps as the CSS grid.
export const GRID_COLUMN_GAP = 16;
export const GRID_ROW_GAP = 12;

/** The grid of material tiles; `tile` is only for the 9:16 template covers. */
export function materialGrid(tile = MATERIAL_TILE): CSSProperties {
	return { display: "grid", gridTemplateColumns: `repeat(auto-fill, ${tile}px)`, columnGap: GRID_COLUMN_GAP, rowGap: GRID_ROW_GAP };
}

/** A tile's square thumbnail (inside a `group` tile) and the name under it. */
export const TILE_THUMB =
	"aspect-square w-full overflow-hidden rounded-md border-2 border-transparent transition-colors duration-[var(--gz-dur-micro)] ease-[var(--gz-ease-out)] group-hover:border-foreground/30 motion-reduce:transition-none [[data-gz-motion=reduced]_&]:transition-none";
// two lines, never one cut in half («Вращение с исчез…»); the name wraps inside the 76 px tile
// hyphens: a long Russian word breaks at a syllable with a hyphen, not anywhere (polish3, 11.11)
export const TILE_LABEL = "text-muted-foreground w-full line-clamp-2 break-words hyphens-auto text-left text-[11px] leading-tight";

/**
 * A heading INSIDE a scrolling list of tiles (the owner, 27.11: «заголовок мьюзик и снизу эффекты мьюзик, ниже заголовок
 * фитнес… скроллингом, а не сверху раздел»): a topic in Effects, Transitions, Text and Motion graphics, a kind in Media
 * («Video», «Photos», «Audio»). One quiet line, the same in every list. With `onToggle` the whole line is the button
 * that folds its group (Media); `count` says how many it holds, so a folded group is not a mystery.
 */
export function ListHeading({
	id,
	label,
	count,
	open = true,
	onToggle,
	className,
}: {
	/** What the heading groups by (a topic id, a media kind): `data-list-heading`. */
	id: string;
	/** English; drawn in the interface language. */
	label: string;
	count?: number;
	open?: boolean;
	onToggle?: () => void;
	className?: string;
}) {
	const line = "text-foreground/90 flex h-6 w-full min-w-0 items-center gap-1.5 rounded-md px-1 text-left text-xs font-semibold";
	const heading = (
		<>
			<span className="truncate">{t(label)}</span>
			{count != null && <span className="text-muted-foreground shrink-0 text-[11px] font-medium tabular-nums">{count}</span>}
		</>
	);
	if (!onToggle) {
		return (
			<h3 data-list-heading={id} className={cn(line, className)}>
				{heading}
			</h3>
		);
	}
	return (
		<h3 className={cn("m-0", className)}>
			<button
				type="button"
				data-list-heading={id}
				data-list-fold={open ? "open" : "folded"}
				aria-expanded={open}
				onClick={onToggle}
				className={cn(line, "cursor-pointer hover:bg-[var(--gz-hover)] hover:text-foreground focus-visible:ring-ring outline-hidden transition-colors duration-[var(--gz-dur-micro)] focus-visible:ring-2 focus-visible:ring-inset motion-reduce:transition-none [[data-gz-motion=reduced]_&]:transition-none")}
			>
				<HugeiconsIcon icon={ArrowDown01Icon} className={cn("size-3 shrink-0 [[data-gz-motion=reduced]_&]:transition-none", fold(open))} />
				{heading}
			</button>
		</h3>
	);
}

/**
 * CapCut's «+» at the thumbnail's bottom-right corner, shown on hover: adds the material at the playhead, as a
 * double-click, ↵ or a drag onto the timeline do — one way to add in every tab. `at="tile"`: placed in the tile's
 * `group relative` box next to (not inside) the tile's own button, the square thumbnail at the box's top;
 * `at="thumb"`: inside the thumbnail itself.
 */
export function TileAddButton({
	onAdd,
	label = "Add at the playhead",
	at = "tile",
	thumbHeight = MATERIAL_TILE,
}: {
	onAdd: () => void;
	label?: string;
	at?: "tile" | "thumb";
	/** The thumbnail's height when it is not the 76 px square (the 9:16 template covers). */
	thumbHeight?: number;
}) {
	return (
		<button
			type="button"
			data-tile-add
			aria-label={t(label)}
			title={t(label)}
			onClick={(event) => {
				event.preventDefault();
				event.stopPropagation();
				onAdd();
			}}
			onDoubleClick={stopTileDoubleClick}
			style={at === "tile" ? { top: thumbHeight - 22 } : undefined}
			className={cn(
				// before: the hit area is 24 px while the drawn «+» stays CapCut's 18 px (a small hover target is missed)
				"bg-primary text-primary-foreground pointer-events-none absolute right-1 z-10 grid size-[18px] place-items-center rounded-[4px] opacity-0 shadow outline-none transition-opacity duration-[var(--gz-dur-micro)] ease-[var(--gz-ease-out)] before:absolute before:-inset-[3px] before:content-[''] group-hover:pointer-events-auto group-hover:opacity-100 focus-visible:pointer-events-auto focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none [[data-gz-motion=reduced]_&]:transition-none",
				at === "thumb" && "bottom-1 group-focus-visible/media:pointer-events-auto group-focus-visible/media:opacity-100",
			)}
		>
			<HugeiconsIcon icon={Add01Icon} className="size-3" strokeWidth={3} />
		</button>
	);
}
