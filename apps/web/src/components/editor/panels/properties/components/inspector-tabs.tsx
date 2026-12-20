"use client";

import { useLayoutEffect, useRef, type KeyboardEvent } from "react";
import { useT } from "@/i18n";
import { cn } from "@/utils/ui";
import type { BlockId, InspectorBlockSpec } from "../layout";

/** A stable rail: the content below can remount without discarding tab focus or horizontal scroll. */
export function InspectorTabs({
	blocks,
	active,
	panelId,
	onTabChange,
}: {
	blocks: Pick<InspectorBlockSpec, "id" | "title">[];
	active: BlockId;
	panelId: string;
	onTabChange: (tab: BlockId) => void;
}) {
	const t = useT();
	const railRef = useRef<HTMLDivElement>(null);
	const labels = blocks.map((block) => t(block.title));
	const labelKey = labels.join("\u0000");

	useLayoutEffect(() => {
		const rail = railRef.current;
		if (!rail) return;
		const revealSelected = () => {
			const selected = rail.querySelector<HTMLElement>(
				'[aria-selected="true"]',
			);
			if (!selected) return;
			const viewport = rail.getBoundingClientRect();
			const tab = selected.getBoundingClientRect();
			// Scroll only this rail, not the Inspector's body or the page. The inset keeps the focus ring visible.
			const left = tab.left - viewport.left - 4;
			const right = tab.right - viewport.right + 4;
			const delta = left < 0 ? left : right > 0 ? right : 0;
			if (Math.abs(delta) > 0.5)
				rail.scrollTo({ left: rail.scrollLeft + delta, behavior: "instant" });
		};
		revealSelected();
		// One observer handles panel resizing and font/translated-label widths. No React updates or playback subscriptions.
		const observer = new ResizeObserver(revealSelected);
		observer.observe(rail);
		for (const tab of rail.querySelectorAll<HTMLElement>('[role="tab"]'))
			observer.observe(tab);
		return () => observer.disconnect();
	}, [active, labelKey]);

	const navigate = ({
		event,
		index,
	}: {
		event: KeyboardEvent<HTMLButtonElement>;
		index: number;
	}) => {
		if (
			event.defaultPrevented ||
			event.altKey ||
			event.ctrlKey ||
			event.metaKey ||
			event.shiftKey
		)
			return;
		const direction =
			getComputedStyle(event.currentTarget).direction === "rtl" ? -1 : 1;
		let next: number;
		switch (event.key) {
			case "ArrowRight":
				next = (index + direction + blocks.length) % blocks.length;
				break;
			case "ArrowLeft":
				next = (index - direction + blocks.length) % blocks.length;
				break;
			case "Home":
				next = 0;
				break;
			case "End":
				next = blocks.length - 1;
				break;
			default:
				return;
		}
		event.preventDefault();
		event.stopPropagation();
		railRef.current
			?.querySelectorAll<HTMLButtonElement>('[role="tab"]')
			[next]?.focus({ preventScroll: true });
		onTabChange(blocks[next].id);
	};

	if (blocks.length === 0) return null;
	return (
		<div
			ref={railRef}
			role="tablist"
			aria-orientation="horizontal"
			data-inspector-tabs
			className="bg-background scrollbar-hidden border-border/70 relative flex shrink-0 flex-nowrap items-center gap-0.5 overflow-x-auto border-b px-2 py-1.5"
		>
			{blocks.map((block, index) => {
				const selected = block.id === active;
				return (
					<button
						key={block.id}
						id={`${panelId}-tab-${block.id}`}
						type="button"
						role="tab"
						aria-selected={selected}
						aria-controls={panelId}
						tabIndex={selected ? 0 : -1}
						data-inspector-tab-button={block.id}
						onClick={() => onTabChange(block.id)}
						onKeyDown={(event) => navigate({ event, index })}
						className={cn(
							"relative flex h-7 shrink-0 cursor-pointer items-center rounded-md px-2.5 text-xs font-medium whitespace-nowrap outline-none transition-colors duration-[var(--gz-dur-micro)] ease-[var(--gz-ease-out)] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring motion-reduce:transition-none [[data-gz-motion=reduced]_&]:transition-none @max-[17.5rem]/insp:px-1.5",
							selected
								? "bg-[var(--gz-accent-soft)] text-foreground"
								: "text-muted-foreground hover:bg-[var(--gz-hover)] hover:text-foreground",
						)}
					>
						{labels[index]}
						{selected && (
							<span
								aria-hidden="true"
								data-inspector-tab-indicator=""
								className="bg-primary pointer-events-none absolute inset-x-1.5 bottom-0 h-[2px] rounded-full"
							/>
						)}
					</button>
				);
			})}
		</div>
	);
}
