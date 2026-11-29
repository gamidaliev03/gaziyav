"use client";

// The gallery's part of the grading workspace: «Grab still» and «Looks & LUTs» (Save as look, Export .cube, Export /
// Import .cdl) as header tools (they fold into the header's «⋯» when the window is narrow), and the viewer's mode
// switch — Graded / Original / Split / Wipe — with the reference (Original or a still) beside the transport.
import { ArrowDown01Icon } from "@hugeicons/core-free-icons";
import { useRef, useState } from "react";
import { toast } from "sonner";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuRadioGroup,
	DropdownMenuRadioItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { HugeiconsIcon } from "@/components/ui/icon";
import { Segmented } from "@/components/ui/segmented";
import { type WorkspaceTool, WsHint, WsTextButton } from "@/components/ui/workspace-window";
import { t as tt, useT } from "@/i18n";
import { activeGradeRow, type GradeTarget, gradeNodes } from "../edit";
import { useGrading } from "../store";
import { exportCdl, exportCube, importCdl, saveGradeLook } from "./actions";
import { type CompareMode, useCompare } from "./compare";
import { grabStill, useStills } from "./stills";

/** The node the exchange works on: the selected row when it is a node of the target. */
function useNodeId(target: GradeTarget | null): string | null {
	const row = useGrading((s) => s.row);
	if (!target) return null;
	// the row the palettes show (the first node too, once it exists)
	const shown = activeGradeRow(target, row);
	return shown !== "colour" && gradeNodes(target).some((n) => n.id === shown) ? shown : null;
}

/** The hidden file field «Import .cdl» opens; mounted once by the workspace (outside anything that folds). */
export function useCdlImport(target: GradeTarget | null) {
	const input = useRef<HTMLInputElement>(null);
	const row = useGrading((s) => s.row);
	const field = (
		<input
			ref={input}
			type="file"
			accept=".cdl,.cc,.ccc,.xml"
			className="hidden"
			data-grade-import-cdl-input
			onChange={(event) => {
				const picked = event.target.files?.[0];
				event.target.value = "";
				if (!picked || !target) return;
				const nodeId = row !== "colour" && gradeNodes(target).some((n) => n.id === row) ? row : null;
				void importCdl(target, picked, nodeId);
			}}
		/>
	);
	return { field, open: () => input.current?.click() };
}

/** «Grab still» and «Looks & LUTs» as header tools (none without a target). */
export function useGalleryTools(target: GradeTarget | null, openCdl: () => void): WorkspaceTool[] {
	const t = useT();
	const nodeId = useNodeId(target);
	const [grabbing, setGrabbing] = useState(false);
	if (!target) return [];
	const grab = async () => {
		setGrabbing(true);
		try {
			if (!(await grabStill(target))) toast.error(tt("Couldn't grab the frame"));
		} catch {
			toast.error(tt("Couldn't grab the frame"));
		} finally {
			setGrabbing(false);
		}
	};
	const exchange = (
		<>
			<DropdownMenuItem data-grade-save-look onSelect={() => saveGradeLook(target)}>
				{t("Save as look")}
			</DropdownMenuItem>
			<DropdownMenuSeparator />
			<DropdownMenuItem data-grade-export-cube onSelect={() => exportCube(target)}>
				{t("Export .cube")}
			</DropdownMenuItem>
			<DropdownMenuItem data-grade-export-cdl disabled={!nodeId} onSelect={() => nodeId && exportCdl(target, nodeId)}>
				{t("Export .cdl")}
			</DropdownMenuItem>
			<DropdownMenuItem data-grade-import-cdl onSelect={openCdl}>
				{t("Import .cdl")}
			</DropdownMenuItem>
		</>
	);
	return [
		{
			id: "grab-still",
			node: (
				<WsTextButton data-grade-grab-still disabled={grabbing} hint={t("Keep this frame, graded, in the gallery")} onClick={() => void grab()}>
					{t("Grab still")}
				</WsTextButton>
			),
			menu: (
				<DropdownMenuItem data-grade-grab-still-menu disabled={grabbing} onSelect={() => void grab()}>
					{t("Grab still")}
				</DropdownMenuItem>
			),
		},
		{
			id: "exchange",
			node: (
				<DropdownMenu>
					<DropdownMenuTrigger asChild>
						<WsTextButton data-grade-more className="flex items-center gap-1.5 pr-2">
							{t("Looks & LUTs")}
							<HugeiconsIcon icon={ArrowDown01Icon} className="text-muted-foreground size-4" />
						</WsTextButton>
					</DropdownMenuTrigger>
					<DropdownMenuContent align="end" collisionPadding={8} className="min-w-48">
						{exchange}
					</DropdownMenuContent>
				</DropdownMenu>
			),
			menu: (
				<>
					<DropdownMenuSeparator />
					<DropdownMenuLabel className="text-muted-foreground text-[11px]">{t("Looks & LUTs")}</DropdownMenuLabel>
					{exchange}
				</>
			),
		},
	];
}

const MODES: Array<{ value: CompareMode; label: string }> = [
	{ value: "off", label: "Graded" },
	{ value: "original", label: "Original" },
	{ value: "split", label: "Side by side" },
	{ value: "wipe", label: "Wipe" },
];

/** The viewer's mode switch and, while comparing, what it compares against. */
export function ViewerModes() {
	const t = useT();
	const mode = useCompare((s) => s.mode);
	const reference = useCompare((s) => s.reference);
	const stills = useStills((s) => s.stills);
	const set = useCompare.getState().set;
	const refValue = reference === "original" || stills.some((s) => s.id === reference) ? reference : "original";
	const refName = refValue === "original" ? t("Original") : t("Still {n}", { n: stills.findIndex((s) => s.id === refValue) + 1 });
	return (
		<div className="flex shrink-0 items-center gap-2" data-grade-viewer-modes="">
			<Segmented<CompareMode>
				aria-label={t("Viewer")}
				size="md"
				value={mode}
				onValueChange={(v) => set(v === "original" ? { mode: v, reference: "original" } : { mode: v })}
				items={MODES.map((m) => ({ value: m.value, label: t(m.label) }))}
				itemProps={(v) => ({ "data-grade-compare-mode": v })}
			/>
			{(mode === "split" || mode === "wipe") && stills.length > 0 && (
				<DropdownMenu>
					<WsHint label={t("Compare against")}>
						<DropdownMenuTrigger asChild>
							<WsTextButton data-grade-compare-menu className="flex max-w-40 items-center gap-1.5 pr-2">
								<span className="truncate" data-ws-truncate="">
									{refName}
								</span>
								<HugeiconsIcon icon={ArrowDown01Icon} className="text-muted-foreground size-4 shrink-0" />
							</WsTextButton>
						</DropdownMenuTrigger>
					</WsHint>
					<DropdownMenuContent align="end" collisionPadding={8} className="min-w-40">
						<DropdownMenuRadioGroup value={refValue} onValueChange={(v) => set({ reference: v })}>
							<DropdownMenuRadioItem value="original" data-grade-compare-reference="original">
								{t("Original")}
							</DropdownMenuRadioItem>
							{stills.map((still, i) => (
								<DropdownMenuRadioItem key={still.id} value={still.id} data-grade-compare-reference={still.id}>
									{t("Still {n}", { n: i + 1 })}
								</DropdownMenuRadioItem>
							))}
						</DropdownMenuRadioGroup>
					</DropdownMenuContent>
				</DropdownMenu>
			)}
		</div>
	);
}
