"use client";

import { MoreHorizontalIcon } from "@hugeicons/core-free-icons";
import * as React from "react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { HugeiconsIcon } from "@/components/ui/icon";
import { useT } from "@/i18n";
import { cn } from "@/utils/ui";

export interface SegmentedItem<T extends string> {
	value: T;
	label: React.ReactNode;
	/** Shown as the button's tooltip and accessible name when the label is an icon or shortened. */
	title?: string;
	disabled?: boolean;
}

interface SegmentedProps<T extends string> {
	value: T;
	onValueChange: (value: T) => void;
	items: readonly SegmentedItem<T>[];
	"aria-label": string;
	/** sm: 24 px, in panel headers and dense rows; md: 28 px, in forms and dialogs. */
	size?: "sm" | "md";
	/** Keep all tabs mounted when the caller lays them out in multiple rows. */
	multiline?: boolean;
	className?: string;
	/** Extra attributes per item (test ids, data-* hooks the views already rely on). */
	itemProps?: (value: T) => React.ButtonHTMLAttributes<HTMLButtonElement> & Record<`data-${string}`, string>;
}

/** The segment an arrow key moves to: the next enabled one, wrapping around; null when nothing else can be chosen. */
export function stepSegment<T extends string>(
	items: readonly SegmentedItem<T>[],
	value: T,
	direction: 1 | -1,
): T | null {
	const enabled = items.filter((item) => !item.disabled);
	if (enabled.length === 0) return null;
	const at = enabled.findIndex((item) => item.value === value);
	// From a value that isn't enabled (or none): → lands on the first segment, ← on the last.
	const from = at < 0 ? (direction === 1 ? -1 : 0) : at;
	const next = enabled[(from + direction + enabled.length) % enabled.length];
	return next && next.value !== value ? next.value : null;
}

/** The «⋯» segment's width (a 28 px box less the track's padding). */
export const FOLD_SEGMENT_PX = 28;

/**
 * Which segments stay in the row when their whole labels need `widths` (px, in order) and the row has `room` px: all of
 * them when they fit; else as many from the start as fit beside the «⋯» segment, the chosen one always among them (it
 * takes the place of the last one that fits). Returns the indexes shown, in order.
 */
export function segmentsThatFit(widths: readonly number[], room: number, chosen: number): number[] {
	const all = widths.map((_, i) => i);
	if (widths.reduce((a, b) => a + b, 0) <= room + 0.5) return all;
	const shown: number[] = [];
	let used = FOLD_SEGMENT_PX;
	for (const i of all) {
		if (used + widths[i] > room + 0.5) break;
		shown.push(i);
		used += widths[i];
	}
	if (chosen >= 0 && !shown.includes(chosen)) {
		while (shown.length && used + widths[chosen] > room + 0.5) used -= widths[shown.pop() as number];
		shown.push(chosen);
		shown.sort((a, b) => a - b);
	}
	return shown;
}

function findSegmentButton(container: HTMLElement | null, segment: string): HTMLButtonElement | null {
	if (!container) return null;
	if (typeof CSS !== "undefined" && typeof CSS.escape === "function") {
		return container.querySelector<HTMLButtonElement>(`[data-segment="${CSS.escape(segment)}"]`);
	}
	for (const button of container.querySelectorAll<HTMLButtonElement>("button[data-segment]")) {
		if (button.dataset.segment === segment) return button;
	}
	return null;
}

/**
 * The one tab style of the editor: a segmented control. Section switches at the top of a panel (Text |
 * Captions, Sounds | Music…), choices in forms (MP4 | WebM). Categories that filter a list are chips, not this.
 * ←/→ move between segments, as in macOS.
 * Lack of room (the rule, 28.11): a label is never cut. The whole labels are measured; when they do not fit the row, the
 * last segments fold into «⋯» (a menu of the rest), the chosen one always stays in the row.
 */
export function Segmented<T extends string>({
	value,
	onValueChange,
	items,
	size = "sm",
	multiline = false,
	className,
	itemProps,
	"aria-label": ariaLabel,
}: SegmentedProps<T>) {
	const t = useT();
	const row = React.useRef<HTMLDivElement>(null);
	const measure = React.useRef<HTMLDivElement>(null);
	const [shownIdx, setShownIdx] = React.useState<number[] | null>(null);
	const shown = React.useRef<number[] | null>(null);
	shown.current = shownIdx;
	const pendingFocusRef = React.useRef<T | null>(null);
	const menuOpenRef = React.useRef(false);
	const chosen = items.findIndex((item) => item.value === value);
	const labels = items.map((item) => (typeof item.label === "string" ? item.label : item.value)).join("\u0000");
	React.useLayoutEffect(() => {
		const el = row.current, m = measure.current;
		if (!el || !m || multiline) return;
		const fit = () => {
			const widths = [...m.children].map((c) => (c as HTMLElement).getBoundingClientRect().width);
			const cs = getComputedStyle(el);
			const room = el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
			// a row that is already folded may have shrunk to what it shows: a little slack, so it never folds further by rounding
			const next = segmentsThatFit(widths, room + (shown.current ? 1.5 : 0), chosen);
			if (next.length === items.length) menuOpenRef.current = false;
			const active = document.activeElement;
			if (active instanceof HTMLElement && el.contains(active)) {
				const activeSeg = active.dataset.segment;
				const activeIndex = activeSeg !== undefined ? items.findIndex((item) => item.value === activeSeg) : -1;
				const focusedControlUnmounting =
					(activeIndex >= 0 && next.length < items.length && !next.includes(activeIndex)) ||
					(active.hasAttribute("data-segment-more") && next.length === items.length);
				if (focusedControlUnmounting) pendingFocusRef.current = value;
			}
			setShownIdx((old) => (next.length === items.length ? null : old && old.join() === next.join() ? old : next));
		};
		fit();
		const watch = new ResizeObserver(fit);
		watch.observe(el);
		return () => watch.disconnect();
	}, [labels, chosen, size, items.length, multiline, value]);
	React.useLayoutEffect(() => {
		if (pendingFocusRef.current !== value || menuOpenRef.current) return;
		const button = findSegmentButton(row.current, value);
		if (!button?.isConnected) return;
		button.focus();
		if (document.activeElement === button) pendingFocusRef.current = null;
	}, [value, shownIdx]);
	const folded = !multiline && shownIdx ? items.filter((_, i) => !shownIdx.includes(i)) : [];
	const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
		if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
		if (menuOpenRef.current) return;
		if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return;
		event.preventDefault();
		event.stopPropagation();
		const next = stepSegment(items, value, event.key === "ArrowRight" ? 1 : -1);
		if (next === null) return;
		pendingFocusRef.current = next;
		onValueChange(next);
		const button = findSegmentButton(event.currentTarget, next);
		if (button?.isConnected) {
			button.focus();
			pendingFocusRef.current = null;
		}
	};
	return (
		<div
			role="tablist"
			aria-label={ariaLabel}
			onKeyDown={onKeyDown}
			ref={row}
			className={cn("bg-muted relative flex min-w-0 rounded-md p-0.5", className)}
		>
			{/* the whole labels, measured (never seen, never in the tab order) */}
			<div ref={measure} aria-hidden className="pointer-events-none invisible absolute inset-x-0 top-0 flex overflow-hidden whitespace-nowrap">
				{items.map((item) => (
					<span key={item.value} className={cn("min-w-6 shrink-0 px-2 font-medium", size === "sm" ? "text-xs" : "text-[13px]", "@max-[17.5rem]/insp:px-1 @max-[17.5rem]/insp:text-[11px]")}>
						{item.label}
					</span>
				))}
			</div>
			{items.map((item, index) => {
				if (!multiline && shownIdx && !shownIdx.includes(index)) return null;
				const active = item.value === value;
				return (
					<button
						key={item.value}
						type="button"
						role="tab"
						aria-selected={active}
						tabIndex={active ? 0 : -1}
						// a label cut to «…» in a narrow panel is whole one hover away (DESIGN.md G5)
						title={item.title ?? (typeof item.label === "string" ? item.label : undefined)}
						disabled={item.disabled}
						data-segment={item.value}
						onClick={() => {
							pendingFocusRef.current = null;
							onValueChange(item.value);
						}}
						{...itemProps?.(item.value)}
						className={cn(
							// flex-auto: a long label («Transitions») takes the room a short one («Color») doesn't need
							// never under the 24 px hit target, even for one letter (R G B)
							"focus-visible:ring-ring min-w-6 flex-auto cursor-pointer truncate rounded-[5px] px-2 font-medium transition-[background-color,color,box-shadow] duration-140 ease-out focus-visible:ring-1 focus-visible:outline-hidden disabled:cursor-not-allowed disabled:opacity-40",
							size === "sm" ? "h-6 text-xs" : "h-7 text-[13px]",
							// in a narrow inspector («Saturation» · «Luminance» at 245 px) a little smaller, never cut
							"@max-[17.5rem]/insp:px-1 @max-[17.5rem]/insp:text-[11px]",
							active
								? "bg-background text-foreground shadow-sm"
								: // muted-foreground on bg-muted was 3.8:1; this is about 5:1
									"text-foreground/65 hover:text-foreground",
						)}
					>
						{item.label}
					</button>
				);
			})}
			{folded.length > 0 && (
				<DropdownMenu
					onOpenChange={(open) => {
						menuOpenRef.current = open;
					}}
				>
					<DropdownMenuTrigger asChild>
						<button
							type="button"
							aria-label={t("More")}
							title={t("More")}
							data-segment-more=""
							className={cn("text-foreground/65 hover:text-foreground focus-visible:ring-ring grid shrink-0 cursor-pointer place-items-center rounded-[5px] transition-[background-color,color] duration-140 ease-out focus-visible:ring-1 focus-visible:outline-hidden", size === "sm" ? "h-6" : "h-7")}
							style={{ width: FOLD_SEGMENT_PX - 4 }}
						>
							<HugeiconsIcon icon={MoreHorizontalIcon} className="size-4" />
						</button>
					</DropdownMenuTrigger>
					<DropdownMenuContent
						align="end"
						onCloseAutoFocus={(event) => {
							event.preventDefault();
							event.stopPropagation();
							const target = pendingFocusRef.current;
							if (target) {
								const button = findSegmentButton(row.current, target);
								if (button?.isConnected) {
									button.focus();
									if (document.activeElement === button) pendingFocusRef.current = null;
								}
								return;
							}
							const active = document.activeElement;
							if (active && active !== document.body && active !== document.documentElement && !row.current?.contains(active)) {
								return;
							}
							const moreButton = row.current?.querySelector<HTMLButtonElement>("[data-segment-more]");
							if (moreButton?.isConnected) {
								moreButton.focus();
								return;
							}
							const activeButton = findSegmentButton(row.current, value);
							if (activeButton?.isConnected) activeButton.focus();
						}}
					>
						{folded.map((item) => (
							// a folded item says what its button said on hover (e.g. «needs a Pexels key» for a greyed service)
							<DropdownMenuItem
								key={item.value}
								disabled={item.disabled}
								title={item.title}
								onSelect={() => {
									pendingFocusRef.current = item.value;
									onValueChange(item.value);
								}}
								{...(itemProps?.(item.value) as Record<string, string>)}
							>
								{item.label}
							</DropdownMenuItem>
						))}
					</DropdownMenuContent>
				</DropdownMenu>
			)}
		</div>
	);
}
