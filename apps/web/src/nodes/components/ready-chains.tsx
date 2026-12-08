"use client";
import { isMediaPoolAsset } from "@/media/visibility";

// What an empty board shows: the ready chains (recipes.ts), one press each — the chain comes wired and laid out, the
// view frames it and the first field to fill takes the focus; then the person's own saved chains (my-chains.ts), each
// with its ×. Under them, one quiet line for the other way in.
import { ArrowRight01Icon, Cancel01Icon } from "@hugeicons/core-free-icons";
import { useReactFlow } from "@xyflow/react";
import { HugeiconsIcon } from "@/components/ui/icon";
import { EditorCore } from "@/core";
import { useT } from "@/i18n";
import type { NodeKind } from "../model";
import { mediaFits } from "./node-body";
import { buildRecipe, RECIPES, type Recipe } from "../recipes";
import { useNodesStore } from "../store";
import { useCanvasFocus } from "./canvas-state";
import { KIND_ICON } from "./kinds";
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
		<div className="pointer-events-none absolute inset-0 grid place-items-center p-6" data-canvas-ready>
			<div className="pointer-events-auto flex w-full max-w-xl flex-col gap-3">
				<p className="text-[15px] leading-6 font-semibold">{t("Start with a ready chain")}</p>
				<div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
					{RECIPES.map((r) => (
						<button
							key={r.id}
							type="button"
							onClick={() => press(r)}
							className="bg-card hover:bg-accent focus-visible:ring-ring flex min-w-0 flex-col items-start gap-2 rounded-xl border p-3 text-left shadow-[var(--pc-card-shadow)] transition-colors outline-none focus-visible:ring-2"
							data-canvas-recipe={r.id}
						>
							<span className="flex items-center gap-1" aria-hidden="true">
								{r.nodes.map((n, i) => (
									<span key={n.key} className="flex items-center gap-1">
										{i > 0 && <HugeiconsIcon icon={ArrowRight01Icon} className="text-muted-foreground size-3" />}
										<span className="bg-primary/15 text-primary grid size-6 place-items-center rounded">
											<HugeiconsIcon icon={KIND_ICON[n.kind]} className="size-3.5" />
										</span>
									</span>
								))}
							</span>
							<span className="flex min-w-0 flex-col gap-0.5">
								<span className="truncate text-[13px] font-semibold">{t(r.title)}</span>
								<span className="text-muted-foreground text-xs leading-snug">{t(r.line)}</span>
							</span>
						</button>
					))}
				</div>
				{mine.length > 0 && (
					<>
						<p className="mt-1 text-[13px] leading-5 font-semibold">{t("My chains")}</p>
						<div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
							{mine.map((c) => (
								<div key={c.id} className="bg-card flex min-w-0 items-center gap-1 rounded-xl border p-1 pl-3 shadow-[var(--pc-card-shadow)]">
									<button type="button" onClick={() => pressMine(c)} className="hover:text-primary min-w-0 flex-1 truncate py-2 text-left text-[13px] font-medium" title={c.name} data-canvas-my-chain={c.id}>
										{c.name}
									</button>
									<button type="button" onClick={() => removeChain(c.id)} aria-label={t("Remove from my chains")} title={t("Remove from my chains")} className="text-muted-foreground hover:bg-accent hover:text-foreground grid size-7 shrink-0 place-items-center rounded-md" data-canvas-my-chain-remove={c.id}>
										<HugeiconsIcon icon={Cancel01Icon} className="size-4" />
									</button>
								</div>
							))}
						</div>
					</>
				)}
				<p className="text-muted-foreground text-xs">{t("Or double-click the board to add one step")}</p>
			</div>
		</div>
	);
}
