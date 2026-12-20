"use client";
import { isMediaPoolAsset } from "@/media/visibility";

// What an empty board shows: a Flora/Higgsfield-style studio workflow gallery — visual cards with colored node-type
// mini-pills connected by arrows, one press to build & lay out the full chain, plus saved «My chains» and a quiet
// shortcut tip at the bottom.
import { ArrowRight01Icon, Cancel01Icon, WorkflowSquare01Icon } from "@hugeicons/core-free-icons";
import { useReactFlow } from "@xyflow/react";
import { HugeiconsIcon } from "@/components/ui/icon";
import { EditorCore } from "@/core";
import { DEMO } from "@/demo/flag";
import { useT } from "@/i18n";
import { cn } from "@/utils/ui";
import type { NodeKind } from "../model";
import { mediaFits } from "./node-body";
import { buildRecipe, RECIPES, type Recipe } from "../recipes";
import { useNodesStore } from "../store";
import { useCanvasFocus } from "./canvas-state";
import { KIND_ACCENT, KIND_ICON, kindName } from "./kinds";
import { buildSaved, removeChain, type SavedChain, useMyChains } from "./my-chains";

/** Builds a chain in the middle of the view, frames it, and puts the cursor in its first field. */
export function buildChain(recipe: Recipe, at: { x: number; y: number }): string[] {
	const assets = EditorCore.getInstance().media.getAssets().filter(isMediaPoolAsset);
	const hasMedia = (kind: NodeKind) => assets.some((a) => mediaFits(kind, a.type) && a.type !== "audio");
	const built = buildRecipe(recipe, at, hasMedia);
	const ids = useNodesStore.getState().addGraph(built.nodes, built.edges);
	window.setTimeout(() => {
		window.dispatchEvent(new Event("gz-canvas-fit"));
		const card = document.querySelector(`[data-node-card="${built.first}"]`);
		const field = card?.querySelector<HTMLElement>("[data-node-field], [data-node-media-pick], [data-node-upload]");
		field?.focus();
	}, 120);
	return ids;
}

export function ReadyChains() {
	const t = useT();
	const rf = useReactFlow();
	const mine = useMyChains((s) => s.list);
	const corner = () => {
		const box = document.querySelector("[data-canvas-board]")?.getBoundingClientRect();
		const at = rf.screenToFlowPosition({ x: (box?.left ?? 0) + 48, y: (box?.top ?? 0) + 48 });
		return { x: Math.round(at.x), y: Math.round(at.y) };
	};
	const press = (recipe: Recipe) => buildChain(recipe, corner());
	const pressMine = (chain: SavedChain) => {
		const built = buildSaved(chain, corner());
		useNodesStore.getState().addGraph(built.nodes, built.edges);
		useCanvasFocus.setState({ id: built.first });
		window.setTimeout(() => window.dispatchEvent(new Event("gz-canvas-fit")), 120);
	};
	return (
		<div className="pointer-events-none absolute inset-0 grid place-items-center overflow-y-auto p-6" data-canvas-ready data-gz-empty>
			<div className="pointer-events-auto flex w-full max-w-2xl flex-col gap-4">
				<div className="flex flex-col gap-1">
					<span className="text-muted-foreground inline-flex items-center gap-1.5 text-[11px] font-medium tracking-wider uppercase">
						<HugeiconsIcon icon={WorkflowSquare01Icon} className="size-3.5 text-[var(--gz-ai)]" />
						{t("Workflows")}
					</span>
					<p className="text-foreground text-[17px] leading-6 font-semibold tracking-[-0.015em]">
						{t("Start with a ready workflow")}
					</p>
				</div>
				<div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
					{(DEMO ? RECIPES.filter((r) => r.id !== "dub") : RECIPES).map((r) => {
						const count = r.nodes.length;
						return (
							<button
								key={r.id}
								type="button"
								onClick={() => press(r)}
								className="group border-[var(--gz-panel-edge,var(--border))] bg-card/90 hover:border-[var(--gz-ai-border)] hover:bg-card focus-visible:ring-ring flex min-w-0 flex-col items-start gap-3 rounded-2xl border p-4 text-left shadow-lg backdrop-blur-md transition-[border-color,background-color,box-shadow,transform] outline-none hover:-translate-y-0.5 hover:shadow-xl focus-visible:ring-2"
								data-canvas-recipe={r.id}
							>
								<span className="flex w-full flex-wrap items-center gap-1" aria-hidden="true" data-canvas-recipe-steps="">
									{r.nodes.map((n, i) => {
										const accent = KIND_ACCENT[n.kind];
										return (
											<span key={n.key} className="inline-flex items-center gap-1" data-canvas-recipe-step={i}>
												<span className={cn("inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] leading-tight font-medium", accent.pill)}>
													<HugeiconsIcon icon={KIND_ICON[n.kind]} className="size-3 shrink-0" />
													<span>{t(kindName(n.kind))}</span>
												</span>
												{i < r.nodes.length - 1 && (
													<HugeiconsIcon icon={ArrowRight01Icon} className="text-muted-foreground/60 size-3 shrink-0" />
												)}
											</span>
										);
									})}
								</span>
								<span className="flex w-full min-w-0 flex-col gap-0.5">
									<span className="flex w-full min-w-0 items-center justify-between gap-2">
										<span className="text-foreground group-hover:text-primary min-w-0 flex-1 truncate text-[13.5px] font-semibold transition-colors">
											{t(r.title)}
										</span>
										<span className="bg-muted/50 text-muted-foreground shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium tabular-nums" data-canvas-recipe-count="">
											{count === 1 ? t("1 step") : t("{n} steps", { n: count })}
										</span>
									</span>
									<span className="text-muted-foreground text-xs leading-relaxed">{t(r.line)}</span>
								</span>
							</button>
						);
					})}
				</div>
				{mine.length > 0 && (
					<div className="flex flex-col gap-2 pt-1">
						<p className="text-muted-foreground text-[11px] font-medium tracking-wider uppercase">{t("My chains")}</p>
						<div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
							{mine.map((c) => (
								<div key={c.id} className="border-border/80 bg-card/85 hover:border-border flex min-w-0 items-center gap-2 rounded-xl border p-1.5 pl-3 shadow-sm backdrop-blur-md transition-colors">
									<span className="flex shrink-0 items-center gap-1" aria-hidden="true">
										{c.nodes.slice(0, 4).map((n) => (
											<span key={n.key} className={cn("size-2 rounded-full", KIND_ACCENT[n.kind].dot)} />
										))}
									</span>
									<button type="button" onClick={() => pressMine(c)} className="hover:text-primary min-w-0 flex-1 truncate py-1.5 text-left text-[13px] font-medium transition-colors" title={c.name} data-canvas-my-chain={c.id}>
										{c.name}
									</button>
									<button type="button" onClick={() => removeChain(c.id)} aria-label={t("Remove from my chains")} title={t("Remove from my chains")} className="text-muted-foreground hover:bg-accent hover:text-foreground grid size-7 shrink-0 place-items-center rounded-lg transition-colors" data-canvas-my-chain-remove={c.id}>
										<HugeiconsIcon icon={Cancel01Icon} className="size-3.5" />
									</button>
								</div>
							))}
						</div>
					</div>
				)}
				<div className="flex items-center justify-center pt-1">
					<p className="border-border/60 bg-card/70 text-muted-foreground rounded-full border px-3 py-1 text-[11px] backdrop-blur-sm">
						{t("Double-click canvas or press + to add a node")}
					</p>
				</div>
			</div>
		</div>
	);
}
