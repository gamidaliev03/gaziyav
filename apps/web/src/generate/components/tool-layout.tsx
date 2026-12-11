"use client";

// One creation surface for every AI tool: input and model controls, a persistent run action, and takes/history.
// The same form and result nodes stay mounted at every width, so resizing never clears a draft or a playing preview.
// narrow: one column, with a compact result scroller below the run action; wide: form + results;
// stage: form + a large chosen-take preview + takes. Only the editor's semantic colour/material tokens are used.
import { createContext, type CSSProperties, type ReactNode, type RefObject, useContext, useLayoutEffect, useRef, useState } from "react";
import { Album02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@/components/ui/icon";
import { useT } from "@/i18n";
import { cn } from "@/utils/ui";
import { createGenScope, GenScope, GenStage } from "./gen-stage";
import styles from "./tool-layout.module.css";

export const WIDE_AT = 720;
/** From here the tool shows the chosen take big between the form and the takes. */
export const STAGE_AT = 1180;

type Attrs = Record<string, string | undefined>;
export type ToolMode = "narrow" | "wide" | "stage";

export const toolModeFor = (width: number): ToolMode => (width >= STAGE_AT ? "stage" : width >= WIDE_AT ? "wide" : "narrow");

const ToolMode = createContext<ToolMode>("narrow");
/** How much room the tool has (its window or a wide panel lays the model's settings out instead of folding them). */
export const useToolMode = () => useContext(ToolMode);

type ComposerKind = "voice" | "lipsync";
type ResultsState = "empty" | "populated";
type ToolLayoutProps = {
	form: ReactNode;
	results?: ReactNode;
	emptyStage?: ReactNode;
	customResultsVisible?: boolean;
	foot?: ReactNode;
	attrs?: Attrs;
	className?: string;
	rootRef?: RefObject<HTMLDivElement | null>;
} & (
	| { adaptive?: undefined; resultsState?: never }
	| { adaptive: ComposerKind; resultsState: ResultsState }
);

/** Stable authoring groups: CSS moves the groups, never their fields or media nodes. */
export function ToolFormGrid({ kind, source, input, controls, status, attrs }: { kind: ComposerKind; source?: ReactNode; input: ReactNode; controls: ReactNode; status?: ReactNode; attrs?: Attrs }) {
	const t = useT();
	return (
		<div className={styles.composer} data-tool-composer={kind} {...attrs}>
			<div data-tool-composer-status>{status}</div>
			<section data-tool-source aria-label={t("Source")}>{source}</section>
			<section data-tool-input aria-label={t("Voice-over text")}>{input}</section>
			<section data-tool-controls aria-label={t("Settings")}>{controls}</section>
		</div>
	);
}

export function ToolLayout({ form, results, emptyStage, foot, attrs, className, rootRef, customResultsVisible = false, adaptive, resultsState }: ToolLayoutProps) {
	const t = useT();
	const own = useRef<HTMLDivElement>(null);
	const root = rootRef ?? own;
	const footerRef = useRef<HTMLDivElement>(null);
	const [mode, setMode] = useState<ToolMode>("narrow");
	// A short side panel becomes one scrolling column. A real tool window keeps its run action at the bottom edge.
	const [short, setShort] = useState(false);
	const [scope] = useState(createGenScope);
	const takeCount = scope((s) => s.items.length);
	// Legacy generators keep their existing result contract. Authoring tools distinguish an empty
	// history component from actual content; an empty React node must not reserve most of the window.
	const hasResults = adaptive ? resultsState === "populated" : results !== undefined;
	useLayoutEffect(() => {
		const el = root.current;
		if (!el) return;
		const syncFooter = () => {
			const f = footerRef.current;
			if (!f) return;
			const next = `${Math.ceil(f.getBoundingClientRect().height)}px`;
			if (el.style.getPropertyValue("--tool-footer-h") !== next) {
				el.style.setProperty("--tool-footer-h", next);
			}
		};
		const on = () => {
			const r = el.getBoundingClientRect();
			setMode(toolModeFor(r.width));
			setShort(r.height < 420 && (!!adaptive || !el.closest("[data-tool-window]")));
			if (adaptive) el.style.setProperty("--tool-height", `${r.height}px`);
			syncFooter();
		};
		on();
		const ro = new ResizeObserver(on);
		ro.observe(el);
		const f = footerRef.current;
		if (f) ro.observe(f);
		return () => ro.disconnect();
	}, [root, adaptive]);
	// Keep --tool-footer-h synchronously up to date on React commits (e.g. when a validation banner
	// appears inside foot) so scrollIntoView immediately reserves room above the sticky footer.
	useLayoutEffect(() => {
		const el = root.current;
		const f = footerRef.current;
		if (!el || !f) return;
		const next = `${Math.ceil(f.getBoundingClientRect().height)}px`;
		if (el.style.getPropertyValue("--tool-footer-h") !== next) {
			el.style.setProperty("--tool-footer-h", next);
		}
	});
	const wide = mode !== "narrow" && hasResults;
	// Adaptive results retain a compact chosen preview below the form or next to it. Keeping this
	// node mounted and accessible also keeps playback alive when crossing either width boundary.
	const staged = takeCount > 0 && (adaptive ? hasResults : mode === "stage");
	useLayoutEffect(() => {
		scope.setState({ staged });
	}, [scope, staged]);

	const heading = (
		<div className="border-[var(--gz-divider,var(--border))] flex h-9 shrink-0 items-center gap-2 border-b px-3" data-tool-results-heading>
			<HugeiconsIcon icon={Album02Icon} className="size-4 text-[var(--gz-ai)]" />
			<span className="min-w-0 flex-1 truncate text-xs font-semibold">{t("Takes")}</span>
			{takeCount > 0 && (
				<span className="rounded-full border border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)] px-1.5 py-px text-[10px] font-semibold text-[var(--gz-ai)] tabular-nums">
					{takeCount}
				</span>
			)}
		</div>
	);

	if (adaptive) return (
		<GenScope.Provider value={scope}>
			<ToolMode.Provider value={mode}>
				<div
					ref={root}
					className={cn(styles.adaptive, className)}
					data-tool-layout={wide ? "wide" : "narrow"}
					data-tool-mode={mode}
					data-tool-short={short ? "" : undefined}
					data-tool-adaptive={adaptive}
					data-tool-results-state={resultsState}
					{...attrs}
				>
					<section data-tool-create aria-label={t("Create")}>
						<div className="scrollbar-hidden" data-tool-form>
							<div data-tool-form-body>{form}</div>
						</div>
						<div ref={footerRef} data-tool-footer>{foot}</div>
					</section>
					<div data-tool-results-region data-tool-has-preview={staged ? "" : undefined}>
						<section data-tool-stage hidden={!staged} aria-label={t("Preview")}>
							<GenStage scope={scope} />
						</section>
						<section data-tool-results aria-label={t("Takes")}>
							{heading}
							{results}
							{!hasResults && <p data-tool-results-empty>{t("No takes yet")}</p>}
						</section>
					</div>
				</div>
			</ToolMode.Provider>
		</GenScope.Provider>
	);

	const legacyVars = {
		"--tool-legacy-form": "clamp(19rem,34%,26rem)",
		"--tool-legacy-takes": "clamp(17rem,26%,22rem)",
	} as CSSProperties;

	return (
		<GenScope.Provider value={scope}>
			<ToolMode.Provider value={mode}>
				<div
					ref={root}
					className={cn(styles.legacy, className)}
					style={legacyVars}
					data-tool-layout={wide ? "wide" : "narrow"}
					data-tool-mode={mode}
					data-tool-short={short ? "" : undefined}
					data-tool-staged={staged ? "" : undefined}
					data-tool-custom-results={customResultsVisible ? "" : undefined}
					{...attrs}
				>
					<section className="scrollbar-hidden" data-tool-form aria-label={t("Create")}>
						<div data-tool-form-body>{form}</div>
					</section>

					<div ref={footerRef} data-tool-footer>{foot}</div>

					<section data-tool-stage hidden={!staged} aria-label={t("Preview")}>
						<GenStage scope={scope} />
					</section>

					{hasResults && (
						<section className="group/results scrollbar-hidden" data-tool-results aria-label={t("Takes")}>
							{heading}
							<div
								data-tool-results-body
								data-tool-has-empty-stage={!customResultsVisible && emptyStage ? "" : undefined}
							>
								{results}
							</div>
							{!customResultsVisible && (
								emptyStage ? (
									<div data-tool-results-empty="stage">
										{emptyStage}
									</div>
								) : (
									<div data-tool-results-empty="default" data-gz-empty>
										<span className="grid size-12 place-items-center rounded-2xl border border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)] text-[var(--gz-ai)]">
											<HugeiconsIcon icon={Album02Icon} className="size-6" strokeWidth={1.5} />
										</span>
										<span className="text-foreground text-xs font-semibold">{t("No takes yet")}</span>
										<span className="max-w-56 text-[11px] leading-4">{t("Your results and history will appear here")}</span>
									</div>
								)
							)}
						</section>
					)}
				</div>
			</ToolMode.Provider>
		</GenScope.Provider>
	);
}
