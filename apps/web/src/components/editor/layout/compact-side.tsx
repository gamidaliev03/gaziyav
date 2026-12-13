"use client";

// Media and the inspector share the column beside the player. Each tab keeps its panel open.
// The fold button or dragging the divider to its minimum leaves a rail. A click on the rail
// opens it again. The panel elements themselves are the ones of the wide layout (page.tsx's hosts): nothing remounts.
import { ArrowLeft01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@/components/ui/icon";
import { useEffect } from "react";
import { useAssetsPanelStore } from "@/components/editor/panels/assets/assets-panel-store";
import { type CompactSide, usePanelStore } from "@/editor/panel-store";
import { useT } from "@/i18n";
import { cn } from "@/utils/ui";

const TABS: { id: CompactSide; label: string }[] = [
	{ id: "media", label: "Media" },
	{ id: "details", label: "Inspector" },
];

/** Keep the last side the user worked in when a wide layout narrows to one column. */
export function useCompactSideFollows(active: boolean) {
	const setSide = usePanelStore((state) => state.setCompactSide);
	useEffect(() => {
		const remember = (event: Event) => {
			if (!(event.target instanceof Element)) return;
			const side = event.target.closest("[data-panel-host]")?.getAttribute("data-panel-host");
			if ((side === "media" || side === "details") && side !== usePanelStore.getState().compactSide) {
				// Wide interactions choose the next compact panel, without undoing an explicit fold.
				setSide(side);
			}
		};
		document.addEventListener("pointerdown", remember, true);
		document.addEventListener("focusin", remember, true);
		const unsub = useAssetsPanelStore.subscribe((state, before) => {
			if (state.activeTab !== before.activeTab) setSide("media", active);
		});
		// A tool or shortcut explicitly reveals a panel; unfold only when it is sharing the column.
		const reveal = () => setSide("details", active);
		window.addEventListener("gz-reveal-inspector", reveal);
		return () => {
			unsub();
			document.removeEventListener("pointerdown", remember, true);
			document.removeEventListener("focusin", remember, true);
			window.removeEventListener("gz-reveal-inspector", reveal);
		};
	}, [active, setSide]);
}

export function CompactTabs({ rail = false }: { rail?: boolean }) {
	const t = useT();
	const side = usePanelStore((state) => state.compactSide);
	const folded = usePanelStore((state) => state.compactFolded);
	const setSide = usePanelStore((state) => state.setCompactSide);
	const setFolded = usePanelStore((state) => state.setCompactFolded);
	return (
		<div
			role="group"
			data-compact-rail={rail ? "" : undefined}
			data-compact-tabs
			className={cn(
				"panel bg-background flex shrink-0 gap-1 rounded-sm border p-1",
				rail ? "h-full w-9 flex-col items-center" : "h-9 items-center",
			)}
		>
			{TABS.map((tab) => {
				const open = !folded && side === tab.id;
				return (
					<button
						key={tab.id}
						type="button"
						aria-pressed={open}
						data-compact-tab={tab.id}
						onClick={() => setSide(tab.id, true)}
						className={cn(
							"text-muted-foreground hover:text-foreground flex items-center justify-center rounded-[5px] text-xs font-medium whitespace-nowrap transition-colors",
							rail ? "w-7 px-0 py-3 [writing-mode:vertical-rl] rotate-180" : "h-7 px-3",
							open && "bg-accent text-foreground",
						)}
					>
						{t(tab.label)}
					</button>
				);
			})}
			{!rail && <button type="button" aria-label={t("Fold the side panel")} title={t("Fold the side panel")} data-compact-fold
				className="text-muted-foreground hover:bg-accent ml-auto grid size-7 place-items-center rounded-md" onClick={() => setFolded(true)}>
				<HugeiconsIcon icon={ArrowLeft01Icon} className="size-4" />
			</button>}
		</div>
	);
}
