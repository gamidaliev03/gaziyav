"use client";

// The small list of kinds that opens where it was asked for: from «+», a double-click on the ground, or a wire let go
// on the ground (then only the kinds that take — or feed — that wire). From «+» with one card selected, the kinds that
// take what it makes come first («After …»: the new card comes after it, wired), the rest under them. A Picture and a
// Video are offered twice: one you bring, one made by AI. ↑ ↓ and ↵ pick, Esc or a press outside closes.
import { useEffect, useRef, useState } from "react";
import { HugeiconsIcon } from "@/components/ui/icon";
import { useT } from "@/i18n";
import { cn } from "@/utils/ui";
import type { NodeKind, NodeMode } from "../model";
import type { WireChoice } from "./flow";
import { KIND_ICON, kindName, MENU_KINDS } from "./kinds";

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

type Row = WireChoice | { kind: NodeKind; port?: undefined; mode?: NodeMode };

/** A row's name: «ИИ-картинка» / «Картинка из файла» where a kind has both rows, else the kind's own name. */
function rowName(row: Row): string {
	if (row.kind === "picture") return row.mode === "generate" ? "AI picture" : "Picture from a file";
	if (row.kind === "video") return row.mode === "generate" ? "AI video" : "Video from a file";
	return kindName(row.kind);
}

/** Every kind, the two that can be brought or made by AI twice. */
const ALL_ROWS: Row[] = MENU_KINDS.flatMap((kind): Row[] => (kind === "picture" || kind === "video" ? [{ kind }, { kind, mode: "generate" }] : [{ kind }]));

export function AddMenu({ state, onPick, onClose }: { state: AddMenuState; onPick: (choice: Row) => void; onClose: () => void }) {
	const t = useT();
	const box = useRef<HTMLDivElement>(null);
	const fits = state.after ? (state.choices ?? []) : [];
	const rest = state.after ? ALL_ROWS.filter((r) => !fits.some((f) => f.kind === r.kind && (f.mode ?? "") === (r.mode ?? ""))) : [];
	const rows: Row[] = state.after ? [...fits, ...rest] : (state.choices ?? ALL_ROWS);
	const [at, setAt] = useState(0);
	// kept inside the window: a menu opened near the right or bottom edge opens to the other side
	const [pos, setPos] = useState({ left: state.x, top: state.y });
	useEffect(() => {
		const r = box.current?.getBoundingClientRect();
		if (!r) return;
		setPos({ left: Math.min(state.x, window.innerWidth - r.width - 8), top: Math.min(state.y, window.innerHeight - r.height - 8) });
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
	return (
		<div
			ref={box}
			role="menu"
			tabIndex={-1}
			data-canvas-popup
			data-canvas-add-menu={state.choices ? "wire" : "all"}
			className="bg-popover text-popover-foreground fixed z-50 flex min-w-44 flex-col rounded-lg border p-1 shadow-lg outline-none"
			style={pos}
			onKeyDown={(e) => {
				if (e.key === "ArrowDown" || e.key === "ArrowUp") {
					e.preventDefault();
					setAt((i) => (i + (e.key === "ArrowDown" ? 1 : rows.length - 1)) % rows.length);
				} else if (e.key === "Enter" && rows[at]) {
					e.preventDefault();
					onPick(rows[at]);
				}
			}}
		>
			{rows.length === 0 && <span className="text-muted-foreground px-2 py-1.5 text-xs">{t("Nothing takes this")}</span>}
			{rows.map((row, i) => (
				<div key={`${row.kind}:${row.mode ?? ""}:${row.port ?? ""}`} className="contents">
				{state.after && (i === 0 || i === fits.length) && (
					<span className={cn("text-muted-foreground truncate px-2 pt-1.5 pb-1 text-[11px]", i > 0 && "mt-1 border-t")} data-canvas-add-section={i === 0 && fits.length ? "after" : "other"}>
						{i === 0 && fits.length ? t("After «{name}»", { name: state.after.name }) : t("Not connected")}
					</span>
				)}
				<button
					type="button"
					role="menuitem"
					onPointerEnter={() => setAt(i)}
					onClick={() => onPick(row)}
					className={cn("flex h-8 items-center gap-2 rounded-md px-2 text-left text-xs", i === at && "bg-accent")}
					data-canvas-add-kind={row.kind}
					data-canvas-add-mode={row.mode ?? ""}
					data-canvas-add-after={state.after && row.port ? "" : undefined}
				>
					<HugeiconsIcon icon={KIND_ICON[row.kind]} className="text-primary size-3.5 shrink-0" />
					{/* one name per row: a picture / a video brought in, or made by AI (the final gate: two «Картинка» rows) */}
					<span className="flex-1">{t(rowName(row))}</span>
				</button>
				</div>
			))}
		</div>
	);
}
