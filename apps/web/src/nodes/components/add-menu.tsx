"use client";

// The grouped studio node picker that opens from «+», a double-click on the canvas, or a wire let go on the ground
// (then only the kinds that take — or feed — that wire). From «+» with one card selected, compatible next steps come
// first («After …»: added wired), followed by the remaining options. Every item carries a colored kind badge and a
// concise 1-line subtitle so each step is self-explanatory. ↑ ↓ and ↵ pick, Esc or a press outside closes.
import { useEffect, useRef, useState } from "react";
import { HugeiconsIcon } from "@/components/ui/icon";
import { DEMO } from "@/demo/flag";
import { useT } from "@/i18n";
import { cn } from "@/utils/ui";
import type { NodeKind, NodeMode } from "../model";
import type { WireChoice } from "./flow";
import { KIND_ACCENT, KIND_ICON, kindName } from "./kinds";

export interface AddMenuState {
	/** Where it opens (client pixels) and where the node goes (board units). */
	x: number;
	y: number;
	at: { x: number; y: number };
	/** A wire let go on the ground: only these, and the wire is made to the new node. */
	choices?: WireChoice[];
	/** …and the handle it was pulled from. */
	from?: { nodeId: string; id: string | null; type: "source" | "target" };
	/** «+» with this card selected: `choices` come after it, wired; the other kinds follow unwired. */
	after?: { nodeId: string; name: string };
}

export type AddMenuRow = WireChoice | { kind: NodeKind; port?: undefined; mode?: NodeMode };

export interface AddMenuSection {
	id: "after" | "other" | "ai" | "media" | "wire";
	title?: string;
	titleVars?: Record<string, string>;
	rows: AddMenuRow[];
}

/** A row's name: «AI picture» / «Picture from a file» where a kind has both rows, else the kind's own name. */
export function rowName(row: AddMenuRow): string {
	if (row.kind === "picture") return row.mode === "generate" ? "AI picture" : "Picture from a file";
	if (row.kind === "video") return row.mode === "generate" ? "AI video" : "Video from a file";
	return kindName(row.kind);
}

/** Short 1-line subtitle explaining what each node does (English key for t()). */
export function rowSubtitle(row: AddMenuRow): string {
	switch (row.kind) {
		case "picture":
			return row.mode === "generate" ? "Generate an image from a prompt" : "Import an image from Mac or Media";
		case "video":
			return row.mode === "generate" ? "Animate a frame or describe a shot" : "Use a clip from Mac, Media, or timeline";
		case "voice":
			return "Turn text into natural speech";
		case "lipsync":
			return "Match speech to a face or clip";
		case "dub":
			return "Dub a video into another language";
		case "text":
			return "Write a script, prompt, or dialogue";
		case "audio":
			return "Bring music, voice, or sound effects";
	}
}

const AI_ROWS: readonly AddMenuRow[] = [
	{ kind: "picture", mode: "generate" },
	{ kind: "video", mode: "generate" },
	{ kind: "voice" },
	{ kind: "lipsync" },
	...(DEMO ? [] : [{ kind: "dub" as const }]),
];

const MEDIA_ROWS: readonly AddMenuRow[] = [
	{ kind: "text" },
	{ kind: "picture" },
	{ kind: "video" },
	{ kind: "audio" },
];

const ALL_ROWS: readonly AddMenuRow[] = [...AI_ROWS, ...MEDIA_ROWS];

/** Builds grouped sections for AddMenu (tested directly). */
export function menuSections(state: Pick<AddMenuState, "after" | "choices">): AddMenuSection[] {
	if (state.after) {
		const fits = state.choices ?? [];
		const rest = ALL_ROWS.filter((r) => !fits.some((f) => f.kind === r.kind && (f.mode ?? "") === (r.mode ?? "")));
		const out: AddMenuSection[] = [];
		if (fits.length) out.push({ id: "after", title: "After «{name}»", titleVars: { name: state.after.name }, rows: fits });
		if (rest.length) out.push({ id: "other", title: "Not connected", rows: rest });
		return out;
	}
	if (state.choices) {
		return [{ id: "wire", rows: state.choices }];
	}
	return [
		{ id: "ai", title: "AI Generation", rows: [...AI_ROWS] },
		{ id: "media", title: "Bring your own media", rows: [...MEDIA_ROWS] },
	];
}

export function AddMenu({ state, onPick, onClose }: { state: AddMenuState; onPick: (choice: AddMenuRow) => void; onClose: () => void }) {
	const t = useT();
	const box = useRef<HTMLDivElement>(null);
	const sections = menuSections(state);
	const rows = sections.flatMap((s) => s.rows);
	const [at, setAt] = useState(0);
	// kept inside the window: a menu opened near the right or bottom edge opens to the other side
	const [pos, setPos] = useState({ left: state.x, top: state.y });
	useEffect(() => {
		const r = box.current?.getBoundingClientRect();
		if (!r) return;
		setPos({ left: Math.max(8, Math.min(state.x, window.innerWidth - r.width - 8)), top: Math.max(8, Math.min(state.y, window.innerHeight - r.height - 8)) });
	}, [state.x, state.y]);
	useEffect(() => {
		box.current?.focus();
		const away = (e: PointerEvent) => {
			if (!box.current?.contains(e.target as Node)) onClose();
		};
		// Esc closes the menu, not the canvas (the host leaves Esc alone while a [data-canvas-popup] is open)
		const esc = (e: KeyboardEvent) => {
			if (e.key !== "Escape") return;
			e.preventDefault();
			e.stopPropagation();
			onClose();
		};
		window.addEventListener("pointerdown", away, true);
		window.addEventListener("keydown", esc, true);
		return () => {
			window.removeEventListener("pointerdown", away, true);
			window.removeEventListener("keydown", esc, true);
		};
	}, [onClose]);

	let flatIndex = 0;
	return (
		<div
			ref={box}
			role="menu"
			tabIndex={-1}
			data-canvas-popup
			data-canvas-add-menu={state.choices ? "wire" : "all"}
			className="border-border/80 bg-popover/95 text-popover-foreground fixed z-50 flex max-h-[min(78vh,30rem)] w-68 flex-col overflow-y-auto rounded-xl border p-1.5 shadow-2xl backdrop-blur-xl outline-none"
			style={pos}
			onKeyDown={(e) => {
				if (e.key === "ArrowDown" || e.key === "ArrowUp") {
					e.preventDefault();
					if (rows.length) setAt((i) => (i + (e.key === "ArrowDown" ? 1 : rows.length - 1)) % rows.length);
				} else if (e.key === "Enter" && rows[at]) {
					e.preventDefault();
					onPick(rows[at]);
				}
			}}
		>
			{rows.length === 0 && <span className="text-muted-foreground px-2.5 py-2 text-xs">{t("Nothing takes this")}</span>}
			{sections.map((section, sIdx) => (
				<div key={section.id} className={cn("flex flex-col gap-0.5", sIdx > 0 && "border-border/60 mt-1.5 border-t pt-1.5")}>
					{section.title && (
						<span
							className="text-muted-foreground/85 truncate px-2 py-1 text-[10px] font-semibold tracking-wider uppercase"
							data-canvas-add-section={section.id}
						>
							{t(section.title, section.titleVars)}
						</span>
					)}
					{section.rows.map((row) => {
						const idx = flatIndex++;
						const accent = KIND_ACCENT[row.kind];
						return (
							<button
								key={`${section.id}:${row.kind}:${row.mode ?? ""}:${row.port ?? ""}`}
								type="button"
								role="menuitem"
								onPointerEnter={() => setAt(idx)}
								onClick={() => onPick(row)}
								className={cn(
									"flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-left transition-colors",
									idx === at ? "bg-accent text-accent-foreground" : "hover:bg-accent/60",
								)}
								data-canvas-add-kind={row.kind}
								data-canvas-add-mode={row.mode ?? ""}
								data-canvas-add-after={state.after && row.port ? "" : undefined}
							>
								<span className={cn("grid size-7 shrink-0 place-items-center rounded-lg", accent.icon)}>
									<HugeiconsIcon icon={KIND_ICON[row.kind]} className="size-3.5" />
								</span>
								<span className="flex min-w-0 flex-1 flex-col gap-0.5">
									<span className="truncate text-xs leading-tight font-medium">{t(rowName(row))}</span>
									<span className="text-muted-foreground truncate text-[10px] leading-tight">{t(rowSubtitle(row))}</span>
								</span>
							</button>
						);
					})}
				</div>
			))}
		</div>
	);
}
