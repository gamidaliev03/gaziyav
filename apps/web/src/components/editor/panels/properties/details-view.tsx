"use client";

import { useState } from "react";

// Nothing selected (CapCut 9.5 «Details»): the project's facts in two columns — the project, a divider, then its
// timeline — and Modify at the bottom opens the project settings. Every value says what is true in Gaziyav.
import { HugeiconsIcon } from "@/components/ui/icon";
import { HelpCircleIcon } from "@hugeicons/core-free-icons";
import { useShellStore } from "@/components/editor/shell-store";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useEditor } from "@/editor/use-editor";
import { create } from "zustand";
import { cn } from "@/utils/ui";
import { ProjectTab } from "./project-tab";
import { frameRateToFloat } from "@/fps/utils";
import { useT } from "@/i18n";
import { formatOf } from "@/preview/canvas-format";
import { canLinkOriginals } from "@/media/originals";

type Row = { label: string; value: string; hint?: string };

/** A rate as editors write it, the Export window's way: 25fps, 29.97fps, 23.976fps (it read 25.00fps and 23.98fps). */
export function fpsLabel(rate: number): string {
	const ntsc = [23.976, 29.97, 59.94].find((value) => Math.abs(value - rate) < 0.01);
	return `${ntsc ?? Number(rate.toFixed(2))}fps`;
}

/** The tab chosen when nothing is selected; kept while clips are selected and back. */
const useDetailsTab = create<{ tab: "project" | "details"; setTab: (tab: "project" | "details") => void }>()((set) => ({ tab: "details", setTab: (tab) => set({ tab }) }));

export function DetailsView() {
	const t = useT();
	const project = useEditor((e) => e.project.getActiveOrNull(), ["project"]);
	const setDialog = useShellStore((s) => s.setDialog);
	const hasClips = useEditor((e) => (e.scenes.getActiveSceneOrNull()?.tracks.main.elements.length ?? 0) > 0, ["timeline"]);
	const tab = useDetailsTab((s) => s.tab);
	const setTab = useDetailsTab((s) => s.setTab);
	if (!project) return null;
	const { canvasSize, fps } = project.settings;
	const linksOriginals = canLinkOriginals();
	const projectRows: Row[] = [
		{ label: t("Name"), value: project.metadata.name },
		{ label: t("Path"), value: t("Gaziyav library") },
		{ label: t("Floating-point"), value: t("Turned off"), hint: t("Colours are processed in 8 bits per channel.") },
		{
			label: t("Imported media"),
			value: t(linksOriginals ? "Linked or copied" : "Copied to project"),
			hint: t(linksOriginals
				? "Ordinary files stay linked to their original locations. Gaziyav copies files from temporary folders and removable drives. Use Collect files into the project before moving linked originals."
				: "Imported files are stored with this project. Moving the originals doesn’t affect the project."),
		},
	];
	const timelineRows: Row[] = [
		{ label: t("Aspect ratio"), value: formatOf(canvasSize) ?? t("Custom") },
		{ label: t("Resolution"), value: `${canvasSize.width}×${canvasSize.height}` },
		{ label: t("Frame rate"), value: fpsLabel(frameRateToFloat(fps)) },
		{ label: t("Color space"), value: "Rec. 709 SDR" },
	];
	return (
		<>
			{/* CapCut: «Project · Details» once the project has clips (an empty one shows Details alone). */}
			<div className="bg-background scrollbar-hidden border-border/70 flex shrink-0 flex-nowrap items-center gap-0.5 overflow-x-auto border-b px-2 py-1.5">
				{hasClips && (
					<button
						type="button"
						data-inspector-tab-project
						aria-pressed={tab === "project"}
						onClick={() => setTab("project")}
						className={cn(
							"focus-visible:ring-ring relative flex h-6 shrink-0 cursor-pointer items-center rounded-md px-2 text-xs font-medium whitespace-nowrap outline-none transition-colors duration-[var(--gz-dur-micro)] ease-[var(--gz-ease-out)] focus-visible:ring-2 motion-reduce:transition-none [[data-gz-motion=reduced]_&]:transition-none",
							tab === "project"
								? "bg-foreground/[0.1] text-foreground"
								: "text-muted-foreground hover:text-foreground hover:bg-[var(--gz-hover)]",
						)}
					>
						{t("Project")}
						{tab === "project" && (
							<span
								aria-hidden="true"
								data-inspector-tab-indicator=""
								className="bg-primary pointer-events-none absolute inset-x-1.5 bottom-0 h-[2px] rounded-full"
							/>
						)}
					</button>
				)}
				<button
					type="button"
					data-details-header
					aria-pressed={tab === "details" || !hasClips}
					onClick={() => setTab("details")}
					className={cn(
						"focus-visible:ring-ring relative flex h-6 shrink-0 cursor-pointer items-center rounded-md px-2 text-xs font-medium whitespace-nowrap outline-none transition-colors duration-[var(--gz-dur-micro)] ease-[var(--gz-ease-out)] focus-visible:ring-2 motion-reduce:transition-none [[data-gz-motion=reduced]_&]:transition-none",
						tab === "details" || !hasClips
							? "bg-foreground/[0.1] text-foreground"
							: "text-muted-foreground hover:text-foreground hover:bg-[var(--gz-hover)]",
					)}
				>
					{t("Details")}
					{(tab === "details" || !hasClips) && (
						<span
							aria-hidden="true"
							data-inspector-tab-indicator=""
							className="bg-primary pointer-events-none absolute inset-x-1.5 bottom-0 h-[2px] rounded-full"
						/>
					)}
				</button>
			</div>
			{hasClips && tab === "project" ? (
				<ProjectTab />
			) : (
			<>
			<div data-inspector-body data-inspector-empty data-project-details className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 py-3">
				<div
					data-details-guide=""
					className="border-[var(--gz-divider)] bg-[var(--gz-s2)] text-muted-foreground mb-3 rounded-lg border px-3 py-2.5 text-xs leading-relaxed"
				>
					{t("Select a clip on the timeline to edit its video, audio, speed, color, or effects.")}
				</div>
				<Rows rows={projectRows} />
				<div className="border-foreground/[0.08] my-2 border-t" />
				<Rows rows={timelineRows} />
			</div>
			<div className="flex shrink-0 justify-end border-t border-[var(--gz-divider)] px-4 py-2">
				<Button size="sm" variant="secondary" className="h-7 px-3.5 text-xs" data-project-modify onClick={() => setDialog("settings")}>
					{t("Project settings")}
				</Button>
			</div>
			</>
			)}
		</>
	);
}

function Rows({ rows }: { rows: Row[] }) {
	return (
		<dl className="@container flex flex-col">
			{rows.map((row) => (
				<div key={row.label} className="grid grid-cols-1 items-baseline gap-x-3 gap-y-1 @min-[250px]:grid-cols-2 py-2 text-[13px] leading-4">
					<dt className="text-muted-foreground flex min-w-0 items-center gap-1">
						<span className="[overflow-wrap:anywhere]">{row.label}</span>
						{row.hint && <HintIcon hint={row.hint} />}
					</dt>
					<dd className="min-w-0 tabular-nums [overflow-wrap:anywhere]" data-no-translate title={row.value}>
						{row.value}
					</dd>
				</div>
			))}
		</dl>
	);
}

/** CapCut's ⓘ next to a Details row: its hint shows on hover, on focus and on a click (a click used to do nothing). */
function HintIcon({ hint }: { hint: string }) {
	const [open, setOpen] = useState(false);
	// The tooltip closes itself on a press; preventing that keeps it open for the click.
	const show = (event: React.SyntheticEvent) => {
		event.preventDefault();
		setOpen(true);
	};
	return (
		<Tooltip open={open} onOpenChange={setOpen}>
			<TooltipTrigger asChild>
				<button type="button" aria-label={hint} data-details-hint onPointerDown={show} onClick={show} className="text-muted-foreground/70 hover:text-foreground -m-1 inline-flex size-6 items-center justify-center">
					{/* a 24 px target (G4) around a 16 px icon (I2); the negative margin keeps the row as it was */}
					<HugeiconsIcon icon={HelpCircleIcon} className="size-4" />
				</button>
			</TooltipTrigger>
			<TooltipContent className="max-w-60">{hint}</TooltipContent>
		</Tooltip>
	);
}
