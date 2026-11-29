"use client";

// the reference to compare against (and switches Wipe on); a double-click puts its grade on the target (one ⌘Z); the
// right-click menu does either or deletes it.
import { useEffect } from "react";
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger } from "@/components/ui/context-menu";
import { useEditor } from "@/editor/use-editor";
import { useT } from "@/i18n";
import { cn } from "@/utils/ui";
import { pasteGrade } from "../clipboard";
import type { GradeTarget } from "../edit";
import { useCompare } from "./compare";
import { deleteStill, loadStills, type Still, useStills } from "./stills";

export function StillsRow({ target }: { target: GradeTarget }) {
	const projectId = useEditor((e) => e.project.getActive()?.metadata.id ?? null, ["project"]);
	const stills = useStills((s) => s.stills);
	// biome-ignore lint/correctness/useExhaustiveDependencies: read again when the open project changes
	useEffect(() => {
		void loadStills();
	}, [projectId]);
	const t = useT();
	if (stills.length === 0) return null;
	return (
		<div className="flex w-[132px] shrink-0 flex-col border-r" data-grade-stills>
			<div className="text-muted-foreground flex h-8 shrink-0 items-center px-3 text-[11px] font-medium whitespace-nowrap">{t("Gallery")}</div>
			<div className="scrollbar-thin flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-2 pb-2">
			{stills.map((still, i) => (
				<StillTile key={still.id} still={still} index={i} target={target} />
			))}
			</div>
		</div>
	);
}

function StillTile({ still, index, target }: { still: Still; index: number; target: GradeTarget }) {
	const t = useT();
	const active = useCompare((s) => s.mode !== "off" && s.reference === still.id);
	const pick = () => {
		const { mode, set } = useCompare.getState();
		set({ reference: still.id, mode: mode === "off" || mode === "original" ? "wipe" : mode });
	};
	const apply = () => pasteGrade([target], still.grade);
	return (
		<ContextMenu>
			<ContextMenuTrigger asChild>
				<button
					type="button"
					data-grade-still={still.id}
					data-grade-still-index={index}
					aria-pressed={active}
					title={`${t("Still {n}", { n: index + 1 })} · ${still.sourceName}`}
					className={cn("relative w-full shrink-0 overflow-hidden rounded-[6px] border", active ? "border-primary ring-primary/40 ring-1" : "border-transparent hover:border-foreground/25")}
					style={{ aspectRatio: `${still.width} / ${still.height}` }}
					onClick={pick}
					onDoubleClick={apply}
				>
					{/* biome-ignore lint/performance/noImgElement: a stored JPEG thumbnail */}
					<img src={still.thumb} alt="" draggable={false} className="size-full object-cover" />
					<span className="absolute bottom-1 left-1.5 text-[11px] leading-none font-medium text-white tabular-nums [text-shadow:0_0_2px_rgba(0,0,0,0.9)]">{index + 1}</span>
				</button>
			</ContextMenuTrigger>
			<ContextMenuContent>
				<ContextMenuItem data-grade-still-menu="compare" onSelect={pick}>
					{t("Compare")}
				</ContextMenuItem>
				<ContextMenuItem data-grade-still-menu="apply" onSelect={apply}>
					{t("Apply this grade")}
				</ContextMenuItem>
				<ContextMenuSeparator />
				<ContextMenuItem
					data-grade-still-menu="delete"
					onSelect={() => {
						if (useCompare.getState().reference === still.id) useCompare.getState().set({ reference: "original" });
						void deleteStill(still.id);
					}}
				>
					{t("Delete still")}
				</ContextMenuItem>
			</ContextMenuContent>
		</ContextMenu>
	);
}
