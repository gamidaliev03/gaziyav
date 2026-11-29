"use client";

// The node strip: «Clip adjust» (the Color effect, first and fixed), then the nodes in the order they run, then «+».
// A click selects; dragging a node sideways moves it among the nodes; its dot switches it off and on (bypass); the
// right-click menu resets, duplicates or deletes it. Each change is one ⌘Z.
import { Add01Icon } from "@hugeicons/core-free-icons";
import { useRef, useState } from "react";
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger } from "@/components/ui/context-menu";
import { HugeiconsIcon } from "@/components/ui/icon";
import type { Effect } from "@/effects/types";
import { useT } from "@/i18n";
import { cn } from "@/utils/ui";
import { addNode, duplicateNode, type GradeTarget, MAX_NODES, moveNode, removeNode, resetNode, setNodeEnabled } from "../edit";
import { type GradeRow, useGrading } from "../store";

const chip = (active: boolean) =>
	cn(
		"flex h-8 shrink-0 items-center gap-2 rounded-full border px-3 text-[12px] font-medium whitespace-nowrap",
		active ? "border-primary/70 bg-primary/15 text-foreground" : "bg-accent/60 text-foreground/70 hover:bg-accent hover:text-foreground border-transparent",
	);

export function NodeStrip({ target, nodes, row }: { target: GradeTarget; nodes: Effect[]; row: GradeRow }) {
	const t = useT();
	const setRow = useGrading((s) => s.setRow);
	const list = useRef<HTMLDivElement>(null);
	const [dragging, setDragging] = useState<{ id: string; dx: number } | null>(null);
	const press = useRef<{ id: string; x: number; moved: boolean } | null>(null);

	/** Where a node dropped at clientX lands among the nodes. */
	const indexAt = (clientX: number, id: string) => {
		const chips = [...(list.current?.querySelectorAll<HTMLElement>("[data-grade-node]") ?? [])].filter((el) => el.dataset.gradeNode !== id);
		let index = 0;
		for (const el of chips) {
			const r = el.getBoundingClientRect();
			if (clientX > r.left + r.width / 2) index++;
		}
		return index;
	};

	return (
		<div ref={list} className="scrollbar-hidden flex h-11 shrink-0 items-center gap-2 overflow-x-auto border-b px-3" data-grade-node-strip>
			<button type="button" data-grade-row="colour" aria-pressed={row === "colour"} className={chip(row === "colour")} onClick={() => setRow("colour")}>
				{target.kind === "layer" ? t("Layer adjust") : t("Clip adjust")}
			</button>
			{nodes.map((node, i) => {
				const active = row === node.id;
				return (
					<ContextMenu key={node.id}>
						<ContextMenuTrigger asChild>
							<div
								data-grade-node={node.id}
								data-grade-node-index={i}
								data-grade-node-enabled={node.enabled ? "on" : "off"}
								className={cn(chip(active), "relative gap-1 pr-1 pl-1", !node.enabled && "opacity-60")}
								style={dragging?.id === node.id ? { transform: `translateX(${dragging.dx}px)`, zIndex: 1 } : undefined}
							>
								<button
									type="button"
									data-grade-node-bypass={node.id}
									aria-pressed={!node.enabled}
									aria-label={t("Bypass")}
									title={t("Bypass")}
									className="hover:bg-foreground/10 grid size-6 place-items-center rounded-full"
									onClick={() => setNodeEnabled(target, node.id, !node.enabled)}
								>
									<span className={cn("size-1.5 rounded-full", node.enabled ? "bg-primary" : "ring-foreground/50 ring-1")} />
								</button>
								<button
									type="button"
									data-grade-node-select={node.id}
									aria-pressed={active}
									className="h-6 min-w-6 cursor-grab touch-none px-1.5 tabular-nums active:cursor-grabbing"
									onPointerDown={(event) => {
										if (event.button !== 0) return;
										event.currentTarget.setPointerCapture(event.pointerId);
										press.current = { id: node.id, x: event.clientX, moved: false };
									}}
									onPointerMove={(event) => {
										const p = press.current;
										if (!p) return;
										const dx = event.clientX - p.x;
										if (!p.moved && Math.abs(dx) < 4) return;
										p.moved = true;
										setDragging({ id: p.id, dx });
									}}
									onPointerUp={(event) => {
										const p = press.current;
										press.current = null;
										setDragging(null);
										if (!p) return;
										if (p.moved) moveNode(target, p.id, indexAt(event.clientX, p.id));
										else setRow(p.id);
									}}
									onPointerCancel={() => {
										press.current = null;
										setDragging(null);
									}}
									onKeyDown={(event) => {
										if (event.key === "Enter" || event.key === " ") {
											event.preventDefault();
											setRow(node.id);
										}
										if (event.altKey && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
											event.preventDefault();
											event.stopPropagation();
											moveNode(target, node.id, i + (event.key === "ArrowLeft" ? -1 : 1));
										}
									}}
								>
									{typeof node.params.label === "string" && node.params.label ? node.params.label : i + 1}
								</button>
							</div>
						</ContextMenuTrigger>
						<ContextMenuContent className="text-xs">
							<ContextMenuItem data-grade-node-menu="bypass" onSelect={() => setNodeEnabled(target, node.id, !node.enabled)}>
								{t("Bypass")}
							</ContextMenuItem>
							<ContextMenuItem data-grade-node-menu="reset" onSelect={() => resetNode(target, node.id)}>
								{t("Reset node")}
							</ContextMenuItem>
							<ContextMenuItem
								data-grade-node-menu="duplicate"
								disabled={nodes.length >= MAX_NODES}
								onSelect={() => {
									const id = duplicateNode(target, node.id);
									if (id) setRow(id);
								}}
							>
								{t("Duplicate node")}
							</ContextMenuItem>
							<ContextMenuSeparator />
							<ContextMenuItem
								data-grade-node-menu="delete"
								onSelect={() => {
									removeNode(target, node.id);
									if (active) setRow(nodes[i - 1]?.id ?? nodes[i + 1]?.id ?? "colour");
								}}
							>
								{t("Delete node")}
							</ContextMenuItem>
						</ContextMenuContent>
					</ContextMenu>
				);
			})}
			<button
				type="button"
				data-grade-node-add
				aria-label={t("Add node")}
				title={t("Add node")}
				disabled={nodes.length >= MAX_NODES}
				className="text-muted-foreground hover:bg-accent hover:text-foreground grid size-8 shrink-0 place-items-center rounded-full disabled:opacity-40"
				onClick={() => {
					const id = addNode(target, row !== "colour" ? row : null);
					if (id) setRow(id);
				}}
			>
				<HugeiconsIcon icon={Add01Icon} className="size-4" />
			</button>
		</div>
	);
}
