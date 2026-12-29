"use client";

import { useState, useMemo, useRef, useEffect, useCallback, type CSSProperties } from "react";
import { List, type RowComponentProps } from "react-window";
import {
	Popover,
	PopoverContent,
	PopoverTrigger,
} from "@/components/ui/popover";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { loadFullFont } from "@/fonts/google-fonts";
import { SYSTEM_FONTS } from "@/fonts/system-fonts";
import type { FontAtlas, FontAtlasEntry } from "@/fonts/types";
import { useFontAtlas } from "@/fonts/use-font-atlas";
import { BUNDLED_FONT_GROUPS, BUNDLED_FONTS, isBundledFont, loadBundledFont, onFontReady } from "@/fonts/bundled";
import { cn } from "@/utils/ui";
import { ArrowDown01Icon, Search01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@/components/ui/icon";
import { TextIcon } from "@hugeicons/core-free-icons";

const FONT_TABS = [
	{ key: "bundled", label: "Built-in" },
	{ key: "all", label: "Google (online)" },
] as const;

type FontTab = (typeof FONT_TABS)[number]["key"];

const ROW_HEIGHT = 40;
const PREVIEW_SCALE = 0.8;
const LIST_WIDTH = 288;
const MAX_LIST_HEIGHT = 288;
const OVERSCAN = 15;

interface FontPickerProps {
	defaultValue?: string;
	onValueChange?: (value: string) => void;
	/** An Inspector choice must still belong to the same live edit when its font finishes loading. */
	isOwnerCurrent?: () => boolean;
	className?: string;
}

export function FontPicker({
	defaultValue,
	onValueChange,
	isOwnerCurrent,
	className,
}: FontPickerProps) {
	const [open, setOpen] = useState(false);
	const [search, setSearch] = useState("");
	const [activeTab, setActiveTab] = useState<FontTab>("bundled");
	const searchInputRef = useRef<HTMLInputElement>(null);
	const latestSelection = useRef(0);
	const { atlas, status, fontNames, retry: handleRetry } = useFontAtlas({
		open: open && activeTab === "all",
	});

	const filteredFonts = useMemo(() => {
		if (!search) return fontNames;
		const query = search.toLowerCase();
		return fontNames.filter((name) => name.toLowerCase().includes(query));
	}, [fontNames, search]);

	const listHeight = Math.min(
		MAX_LIST_HEIGHT,
		filteredFonts.length * ROW_HEIGHT,
	);

	const handleSelect = useCallback(
		async ({ family }: { family: string }) => {
			if (isOwnerCurrent && !isOwnerCurrent()) return;
			const selection = ++latestSelection.current;
			if (!SYSTEM_FONTS.has(family) || isBundledFont(family)) {
				try {
					await loadFullFont({ family });
				} catch {
					// ignore load failure, font will fall back to system default
				}
			}
			// The font list remains usable during a slow font load. Never let an older
			// choice that completes last overwrite the user’s newer choice.
			if (selection !== latestSelection.current || (isOwnerCurrent && !isOwnerCurrent())) return;
			onValueChange?.(family);
			setOpen(false);
		},
		[onValueChange, isOwnerCurrent],
	);

	useEffect(() => {
		if (!open) {
			setSearch("");
			setActiveTab("bundled");
		}
	}, [open]);


	return (
		<Popover open={open} onOpenChange={setOpen}>
			<PopoverTrigger
				className={cn(
					"border-border bg-accent flex h-7 w-full cursor-pointer items-center justify-between gap-1 rounded-md border px-2.5 text-sm whitespace-nowrap focus-visible:border-primary focus-visible:ring-0 focus:outline-hidden",
					className,
				)}
			>
				<div className="flex min-w-0 items-center gap-1.5">
					<span className="text-muted-foreground [&_svg]:size-3.5 shrink-0">
						<HugeiconsIcon icon={TextIcon} />
					</span>
					<span className="truncate" style={{ fontFamily: defaultValue }}>
						{defaultValue ?? "Select a font"}
					</span>
				</div>
				<HugeiconsIcon icon={ArrowDown01Icon} className="size-3 shrink-0 opacity-50" />
			</PopoverTrigger>
			<PopoverContent
				className="w-72 p-0 overflow-hidden"
				align="start"
				side="left"
				onOpenAutoFocus={(event) => {
					event.preventDefault();
					searchInputRef.current?.focus();
				}}
				onCloseAutoFocus={(event) => {
					event.preventDefault();
					event.stopPropagation();
				}}
			>
				<div className="relative px-3 py-1.5">
					<HugeiconsIcon icon={Search01Icon} className="absolute left-3 top-1/2 -translate-y-1/2 size-3.5 shrink-0 opacity-50" />
					<Input
						ref={searchInputRef}
						placeholder="Search fonts"
						value={search}
						onChange={(event) => setSearch(event.target.value)}
						size="xs"
						className="w-full pl-5 bg-transparent border-none! shadow-none!"
					/>
				</div>
				<div className="flex border-b px-3">
					{FONT_TABS.map((tab) => (
						<button
							key={tab.key}
							type="button"
							className={cn(
								"px-3 py-1.5 text-xs border-b-2 -mb-px",
								activeTab === tab.key
									? "border-foreground text-foreground"
									: "border-transparent text-muted-foreground hover:text-foreground",
							)}
							onClick={() => setActiveTab(tab.key)}
						>
							{tab.label}
						</button>
					))}
				</div>
				{activeTab === "bundled" && (
					<BundledFontList
						search={search}
						selectedFont={defaultValue}
						onFontSelect={handleSelect}
					/>
				)}
				{activeTab === "all" && (
					<>
				{status === "loading" && (
					<div className="py-8 text-center text-sm text-muted-foreground">
						Loading fonts…
					</div>
				)}
				{status === "error" && (
					<div className="flex flex-col items-center gap-3 py-8 px-4">
						<p className="text-sm text-muted-foreground text-center">
							Google Fonts is unreachable. Built-in fonts work offline.
						</p>
						<Button variant="outline" size="sm" onClick={handleRetry}>
							Retry
						</Button>
					</div>
				)}
				{status === "idle" &&
					fontNames.length > 0 &&
					filteredFonts.length === 0 && (
						<div className="py-6 text-center text-sm text-muted-foreground">
							No fonts found
						</div>
					)}
				{status === "idle" && atlas && filteredFonts.length > 0 && (
					<List
						rowCount={filteredFonts.length}
						rowHeight={ROW_HEIGHT}
						overscanCount={OVERSCAN}
						rowComponent={FontRow}
						rowProps={{
							atlas,
							filteredFonts,
							selectedFont: defaultValue,
							onFontSelect: handleSelect,
						}}
						style={{ height: listHeight, width: LIST_WIDTH }}
					/>
				)}
					</>
				)}
			</PopoverContent>
		</Popover>
	);
}

function FontSpritePreview({ entry }: { entry: FontAtlasEntry }) {
	return (
		<div
			className="shrink-0"
			style={{
				width: entry.w,
				height: ROW_HEIGHT,
				backgroundColor: "currentColor",
				WebkitMaskImage: `url(/fonts/font-chunk-${entry.ch}.avif)`,
				WebkitMaskPosition: `-${entry.x}px -${entry.y}px`,
				WebkitMaskRepeat: "no-repeat",
				maskImage: `url(/fonts/font-chunk-${entry.ch}.avif)`,
				maskPosition: `-${entry.x}px -${entry.y}px`,
				maskRepeat: "no-repeat",
				transform: `scale(${PREVIEW_SCALE})`,
				transformOrigin: "left center",
			}}
		/>
	);
}

type FontRowProps = {
	atlas: FontAtlas;
	filteredFonts: string[];
	selectedFont: string | undefined;
	onFontSelect: (params: { family: string }) => void;
};

function FontRow({
	index,
	style,
	atlas,
	filteredFonts,
	selectedFont,
	onFontSelect,
}: RowComponentProps<FontRowProps>) {
	const fontName = filteredFonts[index];
	const entry = atlas.fonts[fontName];
	const isSelected = fontName === selectedFont;
	const isSystemFont = SYSTEM_FONTS.has(fontName);

	return (
		<button
			type="button"
			style={style as CSSProperties}
			className={cn(
				"flex w-full cursor-pointer items-center gap-2 px-3 outline-hidden hover:bg-popover-hover",
				isSelected && "bg-popover-hover",
			)}
			onClick={() => onFontSelect({ family: fontName })}
			onKeyDown={(event) => {
				if (event.key === "Enter" || event.key === " ") {
					event.preventDefault();
					onFontSelect({ family: fontName });
				}
			}}
			aria-label={fontName}
		>
			<div className="min-w-0 overflow-hidden">
				{isSystemFont ? (
					<span className="text-xl text-foreground/85" style={{ fontFamily: fontName }}>
						{fontName}
					</span>
				) : (
					<FontSpritePreview entry={entry} />
				)}
			</div>
		</button>
	);
}

function BundledFontList({
	search,
	selectedFont,
	onFontSelect,
}: {
	search: string;
	selectedFont: string | undefined;
	onFontSelect: (params: { family: string }) => void;
}) {
	const [, setLoadedTick] = useState(0);
	const listRef = useRef<HTMLDivElement>(null);

	useEffect(() => onFontReady(() => setLoadedTick((n) => n + 1)), []);

	const query = search.trim().toLowerCase();
	const groups = BUNDLED_FONT_GROUPS.map((group) => ({
		group,
		fonts: BUNDLED_FONTS.filter(
			(font) =>
				font.group === group &&
				(!query || font.family.toLowerCase().includes(query)),
		),
	})).filter((entry) => entry.fonts.length > 0);

	// Load visible built-in fonts on demand so previews in the picker show their actual typefaces.
	useEffect(() => {
		const root = listRef.current;
		if (!root || typeof IntersectionObserver === "undefined") return;
		const observer = new IntersectionObserver(
			(entries) => {
				for (const entry of entries) {
					if (!entry.isIntersecting) continue;
					const family = (entry.target as HTMLElement).dataset.fontFamily;
					if (family) {
						void loadBundledFont(family);
						observer.unobserve(entry.target);
					}
				}
			},
			{ root, rootMargin: "120px" },
		);
		for (const el of root.querySelectorAll<HTMLElement>("[data-font-family]")) observer.observe(el);
		return () => observer.disconnect();
	}, [query]);

	if (groups.length === 0) {
		return (
			<div className="py-6 text-center text-sm text-muted-foreground">
				No fonts found
			</div>
		);
	}

	return (
		<div ref={listRef} className="overflow-y-auto py-1" style={{ maxHeight: MAX_LIST_HEIGHT }}>
			{groups.map(({ group, fonts }) => (
				<div key={group}>
					<div className="text-muted-foreground px-3 pt-2 pb-1 text-[11px]">
						{group}
					</div>
					{fonts.map((font) => (
						<button
							key={font.family}
							type="button"
							data-font-family={font.family}
							className={cn(
								"flex h-9 w-full cursor-pointer items-center px-3 text-left outline-hidden hover:bg-popover-hover",
								selectedFont === font.family && "bg-popover-hover",
							)}
							onMouseEnter={() => void loadBundledFont(font.family)}
							onClick={() => onFontSelect({ family: font.family })}
							aria-label={font.family}
						>
							<span
								className="min-w-0 flex-1 truncate text-lg text-foreground/85"
								style={{ fontFamily: `"${font.family}"` }}
							>
								{font.family}
							</span>
							<span
								className="text-muted-foreground shrink-0 pl-2 text-sm"
								style={{ fontFamily: `"${font.family}"` }}
							>
								Ёжик 500 ₽
							</span>
						</button>
					))}
				</div>
			))}
		</div>
	);
}
