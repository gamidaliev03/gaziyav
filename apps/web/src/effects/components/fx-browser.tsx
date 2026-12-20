"use client";

import { ListHeading, MATERIAL_TILE, materialGrid } from "@/components/editor/panels/assets/material-grid";
import { groupByTopic } from "@/components/editor/panels/assets/topics";
import { HugeiconsIcon } from "@/components/ui/icon";
import { Cancel01Icon, Search01Icon } from "@hugeicons/core-free-icons";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useT } from "@/i18n";
import { cn } from "@/utils/ui";
import { registerThumbnailScrollRoot } from "./fx-thumbnail";

/** Tiles mounted in the first frame, then this many more a frame: Effects' hundreds at once were a 65 ms task, 60 still ~70 ms. */
const TILES_PER_FRAME = 24;

/**
 * The height the sticky category column may take: the visible height of the panel's scroll area. A column taller than
 * that (16 categories in Effects, a 450 px panel at 1440×900) sticks to the top and never scrolls with the tiles, so its
 * last categories were out of reach (B1, 05.11). Given a max height it scrolls inside itself instead.
 */
function useStickyMaxHeight(ref: React.RefObject<HTMLElement | null>): number | undefined {
	const [max, setMax] = useState<number>();
	useEffect(() => {
		const nav = ref.current;
		if (!nav) return;
		let scroller: HTMLElement | null = nav.parentElement;
		while (scroller && !/(auto|scroll)/.test(getComputedStyle(scroller).overflowY)) scroller = scroller.parentElement;
		if (!scroller) return;
		const area = scroller;
		// From the column's own top to the area's bottom: with something above it (Filters at 1024×640) the column began
		// lower than the area's top, so a column as tall as the whole area ran past the window and its last category could
		// not be scrolled into view (panels-walk 09.11). Sticky, it climbs as the area scrolls: measured again then.
		let frame = 0;
		const measure = () => {
			cancelAnimationFrame(frame);
			frame = requestAnimationFrame(() => {
				const style = getComputedStyle(area);
				const box = area.getBoundingClientRect();
				const top = Math.max(nav.getBoundingClientRect().top, box.top + parseFloat(style.paddingTop));
				setMax(Math.max(96, Math.floor(box.bottom - parseFloat(style.paddingBottom) - top)));
			});
		};
		measure();
		const observer = new ResizeObserver(measure);
		observer.observe(area);
		area.addEventListener("scroll", measure, { passive: true });
		return () => {
			cancelAnimationFrame(frame);
			observer.disconnect();
			area.removeEventListener("scroll", measure);
		};
	}, [ref]);
	return max;
}

/**
 * A tile library as in CapCut's materials panel (Effects, Transitions, Filters, Templates): the categories down the
 * left, search and the grid on the right. «All» shows every group, one after the other (the column names them); a
 * category shows only its tiles. `flat`: no column (a short list needs no categories).
 * With `getTopic` the list on the right is laid out under topic headings («Music» and its tiles, below it «Fitness»
 * and its tiles — WISHES 109): the column picks the category, the headings are the one hierarchy inside the list, no
 * control for topics over it. The search looks through every topic of what the column shows.
 * Filtering is in-memory; tiles render their thumbnails lazily.
 */
export function FxBrowser<T>({
	items,
	getKey,
	getName,
	getCategory,
	getKeywords,
	categoryOrder,
	getTopic,
	topicOrder,
	topicLabel,
	renderTile,
	renderGroupFooter,
	placeholder,
	tile = MATERIAL_TILE,
	flat = false,
}: {
	items: T[];
	getKey: (item: T) => string;
	getName: (item: T) => string;
	getCategory: (item: T) => string;
	getKeywords?: (item: T) => string[];
	categoryOrder?: string[];
	/** The item's topic (its first one: «music», «fitness»…); none — it stands before the headings. */
	getTopic?: (item: T) => string | null | undefined;
	/** The order of the topic headings (topics with no items are not drawn). */
	topicOrder?: readonly string[];
	/** A topic's English name for its heading (drawn in the interface language). */
	topicLabel?: (topic: string) => string;
	renderTile: (item: T) => ReactNode;
	/** Shown under a group's tiles (e.g. the settings of the AI tile that is open). */
	renderGroupFooter?: (category: string) => ReactNode;
	placeholder: string;
	/** Narrowest tile, px. */
	tile?: number;
	/** Was CapCut's group over the categories («Transitions ▴»); not drawn since polish3 D (the tab's switch names it). */
	groupLabel?: string;
	/** No category column: every tile in one grid. */
	flat?: boolean;
}) {
	const t = useT();
	const [query, setQuery] = useState("");
	const [category, setCategory] = useState<string>("All");
	const q = query.trim();

	const categories = useMemo(() => {
		const seen = [...new Set(items.map(getCategory))];
		const order = categoryOrder ?? [];
		return seen.sort((a, b) => {
			const ia = order.indexOf(a);
			const ib = order.indexOf(b);
			return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.localeCompare(b);
		});
	}, [items, getCategory, categoryOrder]);

	const groups = useMemo(() => {
		const lower = q.toLowerCase();
		const match = (item: T) =>
			!lower ||
			getName(item).toLowerCase().includes(lower) ||
			getCategory(item).toLowerCase().includes(lower) ||
			(getKeywords?.(item) ?? []).some((k) => k.toLowerCase().includes(lower));
		const visible = items.filter((item) => (category === "All" || getCategory(item) === category) && match(item));
		return categories
			.map((name) => [name, visible.filter((item) => getCategory(item) === name)] as const)
			.filter(([, list]) => list.length > 0);
	}, [items, q, category, categories, getName, getCategory, getKeywords]);

	// What the list draws: a section per category (no heading: the column names them), or — with topics — a section per
	// topic under its heading, the tiles inside in the column's category order (an item once, under its first topic).
	const sections = useMemo(() => {
		if (!getTopic) return groups.map(([name, list]) => ({ key: `category:${name}`, topic: null as string | null, category: name as string | null, list: [...list] }));
		return groupByTopic(groups.flatMap(([, list]) => list), getTopic, topicOrder).map(({ topic, items: list }) => ({ key: `topic:${topic ?? ""}`, topic, category: null as string | null, list }));
	}, [groups, getTopic, topicOrder]);

	const total = groups.reduce((n, [, list]) => n + list.length, 0);
	const [shown, setShown] = useState(TILES_PER_FRAME);
	// biome-ignore lint/correctness/useExhaustiveDependencies: a new category or search starts from the first frame again
	useEffect(() => setShown(TILES_PER_FRAME), [q, category]);
	useEffect(() => {
		if (shown >= total) return;
		const frame = requestAnimationFrame(() => setShown((n) => n + TILES_PER_FRAME));
		return () => cancelAnimationFrame(frame);
	}, [shown, total]);
	let index = 0;
	const rootRef = useRef<HTMLDivElement>(null);
	const navRef = useRef<HTMLElement>(null);
	const navMax = useStickyMaxHeight(navRef);

	// Scope thumbnail scroll deferral strictly to this browser grid and its scroll container,
	// so unrelated scrolling (e.g. timeline) never starves visible effect tiles.
	useEffect(() => {
		const root = rootRef.current;
		if (!root) return;
		const cleanups: Array<() => void> = [registerThumbnailScrollRoot(root)];
		let scroller: HTMLElement | null = root.parentElement;
		while (scroller && !/(auto|scroll)/.test(getComputedStyle(scroller).overflowY)) {
			scroller = scroller.parentElement;
		}
		if (scroller) cleanups.push(registerThumbnailScrollRoot(scroller));
		return () => {
			for (const cleanup of cleanups) cleanup();
		};
	}, []);

	return (
		<div ref={rootRef} className="@container/fx flex min-h-full gap-2" data-fx-browser>
			{/* lack of room (the rule, 28.11): under 20rem the category column gives way to one category field over the tiles */}
			<nav
				ref={navRef}
				hidden={flat}
				aria-label={t("Categories")}
				data-fx-categories
				style={navMax ? { maxHeight: navMax } : undefined}
				className="scrollbar-hidden sticky top-0 flex w-[8.5rem] shrink-0 flex-col gap-0.5 self-start overflow-y-auto overscroll-contain pt-0.5 @max-[20rem]/fx:hidden"
			>
				{/* no group header (polish3 D, 13.11): the tab's switch above already names the group — «Переходы» twice */}
				{!flat && ["All", ...categories].map((name) => {
					const active = category === name;
					return (
					<button
						key={name}
						type="button"
						data-fx-category={name}
						data-active={active ? "true" : undefined}
						aria-pressed={active}
						onClick={() => setCategory(name)}
						className={cn(
							// shrink-0: in a column shorter than its list a truncating row shrank to half its height, the text cut (user, 08.11)
							"focus-visible:ring-[var(--ring)] relative flex shrink-0 items-center gap-1.5 rounded-md border px-2 py-1.5 text-left text-xs outline-none transition-colors focus-visible:ring-2",
							active
								? "border-[var(--gz-accent-border)] bg-[var(--gz-accent-soft)] text-foreground font-medium"
								: "border-transparent text-muted-foreground hover:bg-[var(--gz-hover)] hover:text-foreground",
						)}
						title={t(name)}
					>
						{active && <span aria-hidden="true" className="bg-primary h-3 w-[2px] shrink-0 rounded-full" />}
						<span className="min-w-0 truncate">{t(name)}</span>
					</button>
					);
				})}
			</nav>
			<div className="flex min-w-0 flex-1 flex-col gap-2">
				{/* Sticks over the panel's top padding too: tiles never show above the search while scrolling. */}
				<div className="bg-background sticky -top-2 z-10 -mt-2 pt-2 pb-1">
					{!flat && (
						<select
							aria-label={t("Categories")}
							data-fx-category-select=""
							value={category}
							onChange={(event) => setCategory(event.target.value)}
							className="border-[var(--gz-input-border)] bg-[var(--gz-well)] hover:border-[var(--gz-input-border-hover)] focus-visible:ring-[var(--ring)] mb-1.5 hidden h-7 w-full rounded-md border px-2 text-xs outline-none transition-colors focus-visible:ring-2 @max-[20rem]/fx:block"
						>
							{["All", ...categories].map((name) => (
								<option key={name} value={name}>
									{t(name)}
								</option>
							))}
						</select>
					)}
					<div className="relative">
						<HugeiconsIcon icon={Search01Icon} className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2" />
						<input
							type="search"
							value={query}
							onChange={(event) => setQuery(event.target.value)}
							onKeyDown={(event) => {
								if (event.key === "Escape" && query) {
									event.stopPropagation();
									setQuery("");
								}
							}}
							placeholder={placeholder}
							aria-label={placeholder}
							className="border-[var(--gz-input-border)] bg-[var(--gz-well)] hover:border-[var(--gz-input-border-hover)] focus-visible:border-primary focus-visible:ring-[var(--gz-accent-soft)] placeholder:text-muted-foreground h-8 w-full rounded-[10px] border pr-7 pl-8 text-xs outline-none transition-colors focus-visible:ring-2 [&::-webkit-search-cancel-button]:hidden"
						/>
						{query && (
							<button
								type="button"
								aria-label={t("Clear search")}
								onClick={() => setQuery("")}
								className="text-muted-foreground hover:text-foreground focus-visible:ring-[var(--ring)] absolute top-1/2 right-1.5 grid size-5 -translate-y-1/2 place-items-center rounded-full outline-none focus-visible:ring-2"
							>
								<HugeiconsIcon icon={Cancel01Icon} className="size-3" />
							</button>
						)}
					</div>
				</div>
				{total === 0 && (
					<div className="text-muted-foreground flex flex-col items-center gap-2 rounded-lg border border-[var(--gz-divider)] bg-[var(--gz-s2)]/70 px-3 py-6 text-center text-xs" data-fx-empty>
						<p>{t("Nothing found")}</p>
						{q && (
							<button type="button" onClick={() => setQuery("")} className="text-foreground focus-visible:ring-[var(--ring)] rounded-md border border-[var(--gz-input-border)] bg-[var(--gz-s2)] px-2.5 py-1 text-xs font-medium outline-none transition-colors hover:border-[var(--gz-input-border-hover)] hover:bg-[var(--gz-hover)] focus-visible:ring-2">
								{t("Clear search")}
							</button>
						)}
					</div>
				)}
				{sections.map((section) => (
					<section key={section.key} className="pb-2" data-fx-topic={getTopic ? (section.topic ?? "") : undefined}>
						{/* no heading per category: the column on the left names them (polish3 D, 13.11: said once); a topic
						    has one — it is the list's own order (WISHES 109), not a second filter */}
						{section.topic && <ListHeading id={section.topic} label={topicLabel?.(section.topic) ?? section.topic} className="mb-1" />}
						<div style={materialGrid(tile)} data-material-grid>
							{section.list.map((item) => {
								// a tile not mounted yet keeps its square, so the list does not grow under the pointer
								const ready = index++ < shown;
								return (
									<div key={getKey(item)} style={ready ? undefined : { height: tile }}>
										{ready ? renderTile(item) : null}
									</div>
								);
							})}
						</div>
						{section.category && renderGroupFooter?.(section.category)}
					</section>
				))}
			</div>
		</div>
	);
}
