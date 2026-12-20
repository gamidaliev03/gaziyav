"use client";

import { useMemo, useState } from "react";
import { Add01Icon, ArrowRight01Icon, Cancel01Icon, Search01Icon, Tick02Icon } from "@hugeicons/core-free-icons";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { HugeiconsIcon } from "@/components/ui/icon";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Hint } from "@/components/ui/tooltip";
import { useAssetsPanelStore } from "@/components/editor/panels/assets/assets-panel-store";
import { useEditor } from "@/editor/use-editor";
import { effectsRegistry } from "@/effects";
import { EFFECT_CATEGORY_ORDER } from "@/effects/definitions";
import { effectCategory } from "@/effects/clip-effect-list";
import { useT } from "@/i18n";
import { ru } from "@/i18n/ru";
import { cn } from "@/utils/ui";
import { applyEffectToSelection } from "./apply-effect";

const CANONICAL_ORDER = [
	"Color",
	"Filters",
	"Camera",
	"Light",
	"Glitch",
	"Retro",
	"Film",
	"Blur",
	"Style",
	"Distort",
	"Frame",
	"Weather",
	"Party",
	"Lens",
	"Tools",
	"Effects",
] as const;

export function categoryRank(category: string): number {
	const idx = CANONICAL_ORDER.indexOf(category as (typeof CANONICAL_ORDER)[number]);
	if (idx >= 0) return idx;
	const libIdx = EFFECT_CATEGORY_ORDER.indexOf(category);
	return libIdx >= 0 ? CANONICAL_ORDER.length + libIdx : 999;
}

/**
 * Categorized in-inspector effect picker so the user can browse and apply effects by category
 * directly inside the Inspector (with search + one-click jump to the visual Effects library).
 */
export function QuickAddEffectPopover({
	triggerVariant = "icon",
}: {
	triggerVariant?: "icon" | "button";
}) {
	const t = useT();
	const [open, setOpen] = useState(false);
	const [query, setQuery] = useState("");
	const [activeCategory, setActiveCategory] = useState<string>("All");
	const appliedEffectTypes = useEditor(
		(e) => {
			if (!open) return "";
			const selected = e.selection.getSelectedElements();
			if (selected.length === 0) return "";
			const types = new Set<string>();
			for (const { element } of e.timeline.getElementsWithTracks({ elements: selected })) {
				if ("effects" in element && Array.isArray(element.effects)) {
					for (const fx of element.effects) {
						if (fx.enabled) types.add(fx.type);
					}
				}
			}
			return [...types].sort().join("\0");
		},
		["selection", "timeline"],
	);
	const appliedSet = useMemo(
		() => new Set(appliedEffectTypes ? appliedEffectTypes.split("\0") : []),
		[appliedEffectTypes],
	);

	const catalog = useMemo(() => {
		const all = effectsRegistry.getAll().filter((def) => !def.hidden);
		const byCategory = new Map<string, typeof all>();
		for (const def of all) {
			const cat = effectCategory(def.type, def.category);
			const list = byCategory.get(cat) ?? [];
			list.push(def);
			byCategory.set(cat, list);
		}
		const categories = [...byCategory.keys()].sort((a, b) => categoryRank(a) - categoryRank(b) || a.localeCompare(b));
		return { all, byCategory, categories };
	}, []);

	const q = query.trim().toLowerCase();
	const visibleGroups = useMemo(() => {
		const cats = activeCategory === "All" ? catalog.categories : catalog.categories.filter((c) => c === activeCategory);
		return cats
			.map((cat) => {
				const list = (catalog.byCategory.get(cat) ?? []).filter((def) => {
					if (!q) return true;
					const localized = t(def.name).toLowerCase();
					const ruName = ru(def.name).toLowerCase();
					const catLocalized = t(cat).toLowerCase();
					return (
						def.name.toLowerCase().includes(q) ||
						localized.includes(q) ||
						ruName.includes(q) ||
						cat.toLowerCase().includes(q) ||
						catLocalized.includes(q) ||
						(def.keywords ?? []).some((kw) => kw.toLowerCase().includes(q))
					);
				});
				return { category: cat, items: list };
			})
			.filter((group) => group.items.length > 0);
	}, [activeCategory, catalog, q, t]);

	const handleApply = (effectType: string, effectName: string) => {
		const applied = applyEffectToSelection({ effectType });
		if (applied > 0) {
			toast.success(t("{name} applied", { name: t(effectName) }), { duration: 1500 });
			setOpen(false);
		} else {
			toast.info(t("Select an unlocked picture clip or effect layer."));
		}
	};

	const openLibrary = () => {
		setOpen(false);
		useAssetsPanelStore.getState().setActiveTab("effects");
	};

	return (
		<Popover
			open={open}
			onOpenChange={(next) => {
				setOpen(next);
				if (next) {
					setQuery("");
					setActiveCategory("All");
				}
			}}
		>
			{triggerVariant === "icon" ? (
				<Hint label={t("Add effect")}>
					<PopoverTrigger asChild>
						<button
							type="button"
							aria-label={t("Add effect")}
							data-add-effect=""
							className="text-muted-foreground hover:bg-[var(--gz-hover)] hover:text-foreground focus-visible:ring-[var(--ring)] flex size-6 shrink-0 items-center justify-center rounded-sm outline-none transition-colors focus-visible:ring-2"
						>
							<HugeiconsIcon icon={Add01Icon} className="size-3.5" />
						</button>
					</PopoverTrigger>
				</Hint>
			) : (
				<PopoverTrigger asChild>
					<Button
						type="button"
						variant="outline"
						size="sm"
						data-add-effect-empty=""
						className="h-7 gap-1.5 rounded-lg px-2.5 text-xs font-medium"
					>
						<HugeiconsIcon icon={Add01Icon} className="size-3.5" />
						<span>{t("Add effect")}</span>
					</Button>
				</PopoverTrigger>
			)}
			<PopoverContent
				align="end"
				sideOffset={6}
				collisionPadding={8}
				data-inspector-effect-picker=""
				className="flex w-[min(21rem,calc(var(--gz-editor-w,100vw)-2rem))] flex-col gap-2 overflow-hidden rounded-xl p-2 shadow-xl"
			>
				<div className="relative">
					<HugeiconsIcon
						icon={Search01Icon}
						className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2"
					/>
					<input
						type="search"
						value={query}
						onChange={(event) => setQuery(event.target.value)}
						placeholder={t("Search effects")}
						aria-label={t("Search effects")}
						data-effect-picker-search=""
						className="border-[var(--gz-input-border)] bg-[var(--gz-well)] focus-visible:border-primary focus-visible:ring-[var(--gz-accent-soft)] placeholder:text-muted-foreground h-8 w-full rounded-lg border pr-7 pl-8 text-xs outline-none transition-colors focus-visible:ring-2 [&::-webkit-search-cancel-button]:hidden"
					/>
					{query && (
						<button
							type="button"
							aria-label={t("Clear search")}
							onClick={() => setQuery("")}
							className="text-muted-foreground hover:text-foreground absolute top-1/2 right-1.5 grid size-5 -translate-y-1/2 place-items-center rounded-full"
						>
							<HugeiconsIcon icon={Cancel01Icon} className="size-3" />
						</button>
					)}
				</div>

				<div
					className="scrollbar-hidden flex items-center gap-1 overflow-x-auto pb-0.5"
					role="tablist"
					aria-label={t("Categories")}
					data-effect-picker-categories=""
				>
					{["All", ...catalog.categories].map((cat) => {
						const active = activeCategory === cat;
						return (
							<button
								key={cat}
								type="button"
								role="tab"
								aria-selected={active}
								data-effect-picker-category={cat}
								onClick={() => setActiveCategory(cat)}
								className={cn(
									"focus-visible:ring-ring shrink-0 rounded-md border px-2 py-1 text-[11px] font-medium transition-colors outline-none focus-visible:ring-2",
									active
										? "border-[var(--gz-accent-border)] bg-[var(--gz-accent-soft)] text-foreground"
										: "border-transparent text-muted-foreground hover:bg-[var(--gz-hover)] hover:text-foreground",
								)}
							>
								{t(cat)}
							</button>
						);
					})}
				</div>

				<div className="scrollbar-thin flex max-h-64 flex-col gap-2 overflow-y-auto pr-0.5" data-effect-picker-list="">
					{visibleGroups.map(({ category, items }) => (
						<div key={category} className="flex flex-col gap-1" data-effect-picker-group={category}>
							<div className="text-muted-foreground flex items-center justify-between px-1.5 text-[10px] font-semibold tracking-[0.06em] uppercase">
								<span>{t(category)}</span>
								<span className="tabular-nums opacity-70">{items.length}</span>
							</div>
							<div className="grid grid-cols-2 gap-1">
								{items.map((def) => {
									const isApplied = appliedSet.has(def.type);
									return (
										<button
											key={def.type}
											type="button"
											data-effect-picker-item={def.type}
											data-effect-applied={isApplied ? "true" : undefined}
											onClick={() => handleApply(def.type, def.name)}
											className={cn(
												"hover:bg-[var(--gz-hover)] focus-visible:ring-ring text-foreground flex min-w-0 cursor-pointer items-center justify-between gap-1 rounded-lg border px-2 py-1.5 text-left text-xs transition-colors outline-none focus-visible:ring-2",
												isApplied
													? "border-[var(--gz-accent-border)] bg-[var(--gz-accent-soft)]/70"
													: "border-transparent bg-[var(--gz-s2)]/70 hover:border-[var(--gz-line)]",
											)}
											title={isApplied ? `${t(def.name)} · ${t("Applied on clip")}` : t(def.name)}
										>
											<span className="min-w-0 truncate">{t(def.name)}</span>
											{isApplied && (
												<HugeiconsIcon icon={Tick02Icon} className="text-primary size-3 shrink-0" aria-hidden="true" />
											)}
										</button>
									);
								})}
							</div>
						</div>
					))}
					{visibleGroups.length === 0 && (
						<p className="text-muted-foreground py-6 text-center text-xs">{t("Nothing found")}</p>
					)}
				</div>

				<div className="border-t border-[var(--gz-divider)] pt-1.5">
					<button
						type="button"
						onClick={openLibrary}
						data-effect-picker-open-library=""
						className="text-muted-foreground hover:bg-[var(--gz-hover)] hover:text-foreground focus-visible:ring-ring flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-xs font-medium transition-colors outline-none focus-visible:ring-2"
					>
						<span>{t("Open full library")}</span>
						<HugeiconsIcon icon={ArrowRight01Icon} className="size-3.5" />
					</button>
				</div>
			</PopoverContent>
		</Popover>
	);
}
