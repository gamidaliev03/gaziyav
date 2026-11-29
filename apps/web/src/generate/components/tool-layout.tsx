"use client";

// One layout for every generator's form (WISHES 124 / 125): the form (what goes in → the model with its service → the
// model's own controls), its results, and the foot with the one button and its price, always in view.
//   narrow (the left panel, a small window): one column — the form (it scrolls), the foot with the button and its
//   wide (≥ 720 px: the tool's own window, a wide panel): the form in a column of a fixed reading width on the left with
//   its foot under it, the results on the right growing with the room;
//   stage (≥ 1180 px, WISHES 137): form | the chosen take big, played in place | the takes.
// The form keeps its place in the tree in both, so nothing typed is lost when the width crosses the line.
import { createContext, type ReactNode, type RefObject, useContext, useLayoutEffect, useRef, useState } from "react";
import { Album02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@/components/ui/icon";
import { useT } from "@/i18n";
import { cn } from "@/utils/ui";
import { createGenScope, GenScope, GenStage } from "./gen-stage";

export const WIDE_AT = 720;
/** From here the tool shows the chosen take big between the form and the takes. */
export const STAGE_AT = 1180;

type Attrs = Record<string, string | undefined>;
type Mode = "narrow" | "wide" | "stage";

const ToolMode = createContext<Mode>("narrow");
/** How much room the tool has (its window or a wide panel lays the model's settings out instead of folding them). */
export const useToolMode = () => useContext(ToolMode);

export function ToolLayout({ form, results, foot, attrs, className, rootRef }: { form: ReactNode; results?: ReactNode; foot?: ReactNode; attrs?: Attrs; className?: string; rootRef?: RefObject<HTMLDivElement | null> }) {
	const t = useT();
	const own = useRef<HTMLDivElement>(null);
	const root = rootRef ?? own;
	const [mode, setMode] = useState<Mode>("narrow");
	// a short panel (under 420 px: a 1024×640 window leaves ~300 px): the results join the form's one scrolling column, nothing is
	const [short, setShort] = useState(false);
	const [scope] = useState(createGenScope);
	const hasTakes = scope((s) => s.items.length > 0);
	useLayoutEffect(() => {
		const el = root.current;
		if (!el) return;
		const on = () => {
			const r = el.getBoundingClientRect();
			const w = r.width;
			setMode(w >= STAGE_AT ? "stage" : w >= WIDE_AT ? "wide" : "narrow");
			// only a panel folds its foot into the column; a tool window keeps the one button at its bottom edge (the
			// checker, 28.11), and a panel tall enough for the form keeps it pinned there too
			setShort(r.height < 420 && !el.closest("[data-tool-window]"));
		};
		on();
		const ro = new ResizeObserver(on);
		ro.observe(el);
		return () => ro.disconnect();
	}, []);
	const wide = mode !== "narrow";
	const staged = mode === "stage" && hasTakes;
	useLayoutEffect(() => {
		scope.setState({ staged });
	}, [scope, staged]);
	return (
		<GenScope.Provider value={scope}>
		<ToolMode.Provider value={mode}>
			<div ref={root} className={cn("flex h-full min-h-0 min-w-0", wide ? "flex-row" : "flex-col", className)} data-tool-layout={wide ? "wide" : "narrow"} data-tool-mode={mode} data-tool-short={short ? "" : undefined} {...attrs}>
				<div className={cn("flex min-h-0 flex-col", wide ? "w-[26rem] shrink-0 border-r" : "min-w-0 flex-1")}>
					<div className="scrollbar-hidden flex min-h-0 flex-1 flex-col overflow-y-auto" data-tool-form>
						<div className="flex shrink-0 grow flex-col" data-tool-form-body>
							{form}
						</div>
						{/* short: ONE scrolling column in the one order — the form, the button with its price, the results; the
						    button sticks to the bottom edge while the form runs past it, so it is always in view (the checker,
						    28.11: ⌥L brought the window with its button under the timeline) */}
						{!wide && short && (
							<div className="bg-background sticky bottom-0 z-10" data-tool-foot-sticky>
								{foot}
							</div>
						)}
						{!wide && short && <div data-tool-results>{results}</div>}
					</div>
					{(wide || !short) && foot}
					{/* narrow: one order top to bottom — what goes in → the model → its controls → the button with its price →
					    the results, in their own scroller under the button (never over the form; shown once there is one) */}
					{!wide && !short && (
						<div className="scrollbar-hidden hidden max-h-[50%] min-h-0 shrink-0 flex-col overflow-y-auto border-t pt-2 has-[[data-gen-card]]:flex" data-tool-results>
							{results}
						</div>
					)}
				</div>
				{/* widest: the chosen take big in the middle, played in place */}
				{staged && (
					<div className="min-h-0 min-w-0 flex-1 border-r">
						<GenStage scope={scope} />
					</div>
				)}
				{wide && (
					<div className={cn("group/results scrollbar-hidden relative min-h-0 min-w-0 overflow-y-auto pt-2", staged ? "w-[22rem] shrink-0" : "flex-1")} data-tool-results>
						{results}
						{/* before the first take: a quiet mark of where the takes will lie (no words: the button says what happens) */}
						<div className="text-muted-foreground pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 group-has-[[data-gen-card]]/results:hidden" data-tool-results-empty>
							<HugeiconsIcon icon={Album02Icon} className="size-16 opacity-30" strokeWidth={1} />
							<span className="text-xs">{t("Your takes appear here, the chosen one large")}</span>
						</div>
					</div>
				)}
			</div>
		</ToolMode.Provider>
		</GenScope.Provider>
	);
}
