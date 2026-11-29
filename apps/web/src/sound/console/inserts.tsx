"use client";

// A strip's insert slots: power dot (bypass; ⌥-click on the slot too), the processor's name (click opens its panel),
// a thin gain-reduction bar for dynamics. Drag a slot up or down to reorder; + adds; ⌫ removes; ⌘C / ⌘V copy and
// paste the whole chain between strips; right-click for the same in a menu.
import { useRef } from "react";
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger } from "@/components/ui/context-menu";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useEditor } from "@/editor/use-editor";
import { useT } from "@/i18n";
import type { MixInsert } from "@/timeline/types";
import { cn } from "@/utils/ui";
import { addInsert, chainOf, moveInsert, pasteChain, removeInsert, toggleBypass } from "./actions";
import { StripPresetsSub } from "../presets/menu";
import { useStripMessages } from "./hooks";
import { MAX_INSERTS } from "./model";
import { PROCESSORS, processorOf } from "./registry";
import { useConsole } from "./store";

const SLOT_H = 24;

export function InsertSlots({ stripId, inserts, slots = MAX_INSERTS }: { stripId: string; inserts: readonly MixInsert[]; slots?: number }) {
	const editor = useEditor();
	const t = useT();
	const selected = useConsole((s) => s.selected);
	const select = useConsole((s) => s.select);
	const clipboard = useConsole((s) => s.clipboard);
	const setClipboard = useConsole((s) => s.setClipboard);
	const bars = useRef(new Map<string, HTMLDivElement>());
	const list = useRef<HTMLDivElement>(null);
	const drag = useRef<{ id: string; y: number; from: number; to: number; moved: boolean } | null>(null);
	const ghost = useRef<HTMLDivElement>(null);

	// the reduction bars follow the kernel's messages directly
	useStripMessages(stripId, (message) => {
		if (!message.gr) return;
		for (const [id, bar] of bars.current) {
			const db = message.gr[id] ?? 0;
			const width = `${Math.min(100, (Math.max(0, -db) / 20) * 100)}%`;
			if (bar.style.width !== width) bar.style.width = width;
		}
	});

	const add = (type: string) => {
		const id = addInsert(editor, stripId, type);
		if (id) select({ strip: stripId, insert: id });
	};
	const copy = () => setClipboard(chainOf(editor, stripId));
	const paste = () => {
		if (clipboard?.length) pasteChain(editor, stripId, clipboard);
	};

	const empty = Math.max(0, Math.min(slots, MAX_INSERTS) - inserts.length);
	return (
		<div ref={list} className="relative flex w-full shrink-0 flex-col gap-px" data-insert-list={stripId}>
			{inserts.map((insert, index) => {
				const def = processorOf(insert.type);
				const on = insert.on !== false;
				const isSelected = selected?.strip === stripId && selected.insert === insert.id;
				return (
					<ContextMenu key={insert.id}>
						<ContextMenuTrigger asChild>
							<div
								role="button"
								tabIndex={0}
								data-insert-slot={insert.id}
								data-insert-type={insert.type}
								data-insert-on={on ? "1" : "0"}
								data-insert-index={index}
								aria-label={t(def?.name ?? insert.type)}
								aria-pressed={isSelected}
								title={t(def?.name ?? insert.type)}
								className={cn(
									"focus-visible:ring-ring relative flex w-full cursor-pointer items-center gap-0.5 overflow-hidden rounded-[5px] pr-1 text-[11px] leading-none outline-hidden select-none focus-visible:ring-1",
									isSelected ? "bg-primary/20 text-foreground" : "bg-foreground/[0.07] hover:bg-foreground/[0.12]",
									!on && "text-muted-foreground",
								)}
								style={{ height: SLOT_H }}
								onPointerDown={(event) => {
									if (event.button !== 0) return;
									if (event.altKey) {
										event.preventDefault();
										toggleBypass(editor, stripId, insert.id);
										return;
									}
									event.currentTarget.setPointerCapture(event.pointerId);
									drag.current = { id: insert.id, y: event.clientY, from: index, to: index, moved: false };
								}}
								onPointerMove={(event) => {
									const d = drag.current;
									if (!d || d.id !== insert.id) return;
									const dy = event.clientY - d.y;
									if (!d.moved && Math.abs(dy) < 4) return;
									d.moved = true;
									d.to = Math.max(0, Math.min(inserts.length - 1, d.from + Math.round(dy / (SLOT_H + 1))));
									if (ghost.current) {
										ghost.current.style.display = "block";
										ghost.current.style.top = `${d.to * (SLOT_H + 1) + (d.to > d.from ? SLOT_H : -1)}px`;
									}
								}}
								onPointerUp={(event) => {
									const d = drag.current;
									drag.current = null;
									if (ghost.current) ghost.current.style.display = "none";
									if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
									if (!d) return;
									if (d.moved) {
										if (d.to !== d.from) moveInsert(editor, stripId, insert.id, d.to);
									} else select({ strip: stripId, insert: insert.id });
								}}
								onDoubleClick={() => select({ strip: stripId, insert: insert.id })}
								onKeyDown={(event) => {
									const mod = event.metaKey || event.ctrlKey;
									if (event.key === "Backspace" || event.key === "Delete") removeInsert(editor, stripId, insert.id);
									else if (event.key === "Enter" || event.key === " ") select({ strip: stripId, insert: insert.id });
									else if (mod && event.key.toLowerCase() === "c") copy();
									else if (mod && event.key.toLowerCase() === "v") paste();
									else if (event.key === "ArrowUp" && event.altKey) moveInsert(editor, stripId, insert.id, index - 1);
									else if (event.key === "ArrowDown" && event.altKey) moveInsert(editor, stripId, insert.id, index + 1);
									else return;
									event.preventDefault();
									event.stopPropagation();
								}}
							>
								<button
									type="button"
									aria-label={t("Bypass")}
									aria-pressed={!on}
									data-insert-power={insert.id}
									onPointerDown={(event) => event.stopPropagation()}
									onClick={(event) => {
										event.stopPropagation();
										toggleBypass(editor, stripId, insert.id);
									}}
									className="hover:bg-foreground/10 grid size-6 shrink-0 cursor-pointer place-items-center rounded-[5px]"
								>
									<span className={cn("size-[7px] rounded-full", on ? "bg-primary" : "border-muted-foreground border bg-transparent")} />
								</button>
								<span className="min-w-0 flex-1 truncate">{t(def?.short ?? insert.type)}</span>
								{def?.reduces && (
									<div
										ref={(node) => {
											if (node) bars.current.set(insert.id, node);
											else bars.current.delete(insert.id);
										}}
										data-insert-gr={insert.id}
										className="bg-caution absolute right-0 bottom-0 h-[2px]"
										style={{ width: "0%" }}
									/>
								)}
							</div>
						</ContextMenuTrigger>
						<ContextMenuContent className="text-xs">
							<ContextMenuItem onSelect={() => toggleBypass(editor, stripId, insert.id)}>{on ? t("Bypass") : t("On")}</ContextMenuItem>
							<ContextMenuItem onSelect={copy}>{t("Copy chain")}</ContextMenuItem>
							<ContextMenuItem disabled={!clipboard?.length} onSelect={paste}>
								{t("Paste chain")}
							</ContextMenuItem>
							<StripPresetsSub stripId={stripId} menu="context" canSave />
							<ContextMenuSeparator />
							<ContextMenuItem data-insert-remove={insert.id} onSelect={() => removeInsert(editor, stripId, insert.id)}>
								{t("Remove")}
							</ContextMenuItem>
						</ContextMenuContent>
					</ContextMenu>
				);
			})}
			<div ref={ghost} aria-hidden className="bg-primary pointer-events-none absolute right-0 left-0 hidden h-px" />
			{inserts.length < MAX_INSERTS && (
				<DropdownMenu>
					<DropdownMenuTrigger asChild>
						<button
							type="button"
							aria-label={t("Add processor")}
							title={t("Add processor")}
							data-insert-add={stripId}
							onKeyDown={(event) => {
								const mod = event.metaKey || event.ctrlKey;
								if (mod && event.key.toLowerCase() === "v") {
									event.preventDefault();
									event.stopPropagation();
									paste();
								}
							}}
							className="text-muted-foreground hover:bg-foreground/[0.08] hover:text-foreground focus-visible:ring-ring flex w-full cursor-pointer items-center justify-center rounded-sm border border-dashed border-current/25 text-[11px] leading-none outline-hidden focus-visible:ring-1"
							style={{ height: SLOT_H }}
						>
							+
						</button>
					</DropdownMenuTrigger>
					<DropdownMenuContent align="start" className="min-w-36 text-xs">
						{PROCESSORS.map((def) => (
							<DropdownMenuItem key={def.id} data-insert-add-type={def.id} onSelect={() => add(def.id)}>
								{t(def.name)}
							</DropdownMenuItem>
						))}
						{!!clipboard?.length && (
							<DropdownMenuItem data-insert-paste="" onSelect={paste}>
								{t("Paste chain")}
							</DropdownMenuItem>
						)}
						<DropdownMenuSeparator />
						<StripPresetsSub stripId={stripId} menu="dropdown" canSave={inserts.length > 0} />
					</DropdownMenuContent>
				</DropdownMenu>
			)}
			{Array.from({ length: Math.max(0, empty - 1) }, (_, i) => (
				<div key={`e${i}`} aria-hidden className="bg-foreground/[0.03] w-full rounded-sm" style={{ height: SLOT_H }} />
			))}
		</div>
	);
}
