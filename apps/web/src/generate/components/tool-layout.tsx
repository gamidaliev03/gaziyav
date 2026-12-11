"use client";

// One creation surface for every AI tool: input and model controls, a persistent run action, and takes/history.
// The same form and result nodes stay mounted at every width, so resizing never clears a draft or a playing preview.
// narrow: one column, with a compact result scroller below the run action; wide: form + results;
// stage: form + a large chosen-take preview + takes. Only the editor's semantic colour/material tokens are used.
import {
	createContext,
	type CSSProperties,
	type KeyboardEvent,
	type PointerEvent,
	type ReactNode,
	type RefObject,
	useContext,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { Album02Icon, ViewIcon, ViewOffIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@/components/ui/icon";
import { useT } from "@/i18n";
import { cn } from "@/utils/ui";
import { createGenScope, GenScope, GenStage } from "./gen-stage";
import styles from "./tool-layout.module.css";

export const WIDE_AT = 720;
/** From here the tool shows the chosen take big between the form and the takes. */
export const STAGE_AT = 1180;

/** State-driven unified composer layout thresholds (rem-aware for 125%/150% UI scale). */
export const UNIFIED_SPLIT_REM = 52;
export const UNIFIED_SPLIT_MIN_HEIGHT = 480;
export const UNIFIED_MIN_COMPOSER_PX = 360;
export const UNIFIED_MIN_RESULTS_PX = 320;
export const UNIFIED_SPLITTER_PX = 8;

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
	/** Optional result count badge for unified Show results / Results tab controls (defaults to GenScope take count). */
	resultsCount?: number;
	/** Keep the single active/error footer reachable from compact Results without changing the selected pane. */
	keepFooterVisible?: boolean;
	/** Short forms keep the one action area near their content; Results retain their own full-height column. */
	footerPlacement?: "edge" | "content";
} & (
	| { adaptive?: undefined; composerMode?: undefined; resultsState?: never }
	| { adaptive?: undefined; composerMode: "unified"; resultsState: ResultsState }
	| { adaptive: ComposerKind; composerMode?: undefined; resultsState: ResultsState }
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

export function ToolLayout({
	form,
	results,
	emptyStage,
	foot,
	attrs,
	className,
	rootRef,
	customResultsVisible = false,
	adaptive,
	resultsState,
	composerMode,
	resultsCount,
	keepFooterVisible = false,
	footerPlacement = "edge",
}: ToolLayoutProps) {
	const t = useT();
	const own = useRef<HTMLDivElement>(null);
	const root = rootRef ?? own;
	const footerRef = useRef<HTMLDivElement>(null);
	const [mode, setMode] = useState<ToolMode>("narrow");
	// A short side panel becomes one scrolling column. A real tool window keeps its run action at the bottom edge.
	const [short, setShort] = useState(false);
	const [metrics, setMetrics] = useState({ width: 0, height: 0, rootFs: 16 });
	const [resultsHidden, setResultsHidden] = useState(false);
	const [activePane, setActivePane] = useState<"create" | "results">("create");
	const [splitPx, setSplitPx] = useState<number | null>(null);
	const [draggingSplit, setDraggingSplit] = useState(false);
	const dragCleanupRef = useRef<(() => void) | null>(null);
	const [scope] = useState(createGenScope);
	const takeCount = scope((s) => s.items.length);

	const unified = !adaptive && composerMode === "unified";
	const displayCount = resultsCount ?? takeCount;
	// Strictly driven by the caller's real project job/history state (queued, running, failed, done, saved history) —
	// NEVER derived from GenStage.takeCount (which only tracks finished URLs and unregisters on unmount).
	const unifiedHasResults = unified && resultsState === "populated";

	// Legacy generators keep their existing result contract. Authoring tools distinguish an empty
	// history component from actual content; an empty React node must not reserve most of the window.
	const hasResults = adaptive ? resultsState === "populated" : results !== undefined;

	// When results become empty again, restore default pane & un-hide results so the next generation shows immediately.
	useEffect(() => {
		if (!unified || unifiedHasResults) return;
		setResultsHidden(false);
		setActivePane("create");
	}, [unified, unifiedHasResults]);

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
			if (unified) {
				const fs = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
				setMetrics((prev) =>
					Math.abs(prev.width - r.width) < 0.5 &&
					Math.abs(prev.height - r.height) < 0.5 &&
					Math.abs(prev.rootFs - fs) < 0.1
						? prev
						: { width: r.width, height: r.height, rootFs: fs },
				);
			}
			syncFooter();
		};
		on();
		const ro = new ResizeObserver(on);
		ro.observe(el);
		const f = footerRef.current;
		if (f) ro.observe(f);
		return () => ro.disconnect();
	}, [root, adaptive, unified]);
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

	const splitCapable =
		unified &&
		metrics.width >= UNIFIED_SPLIT_REM * metrics.rootFs &&
		metrics.height >= UNIFIED_SPLIT_MIN_HEIGHT;
	const resultsCollapsed = unified && (!unifiedHasResults || resultsHidden);
	const splitActive = splitCapable && !resultsCollapsed;
	const compactSwitchActive = unified && unifiedHasResults && !splitCapable;
	const unifiedResultsVisible = unified && !resultsCollapsed && (!compactSwitchActive || activePane === "results");

	const minComposerPx = Math.max(UNIFIED_MIN_COMPOSER_PX, Math.round(22.5 * metrics.rootFs));
	const minResultsPx = Math.max(UNIFIED_MIN_RESULTS_PX, Math.round(20 * metrics.rootFs));
	const maxComposerPx = Math.max(minComposerPx, Math.floor(metrics.width - minResultsPx - UNIFIED_SPLITTER_PX));
	const defaultComposerPx = Math.round(
		Math.min(maxComposerPx, Math.max(minComposerPx, metrics.width * 0.48)),
	);
	const effectiveComposerPx =
		splitPx === null
			? defaultComposerPx
			: Math.min(maxComposerPx, Math.max(minComposerPx, Math.round(splitPx)));
	const resultsPanePx = Math.max(0, metrics.width - effectiveComposerPx - UNIFIED_SPLITTER_PX);

	const wide = unified ? splitActive : mode !== "narrow" && hasResults;
	// Adaptive results retain a compact chosen preview below the form or next to it. Keeping this
	// node mounted and accessible also keeps playback alive when crossing either width boundary.
	const staged = unified
		? takeCount > 0 && unifiedResultsVisible && splitActive && resultsPanePx >= Math.max(640, minResultsPx * 2)
		: takeCount > 0 && (adaptive ? hasResults : mode === "stage");
	useLayoutEffect(() => {
		scope.setState({ staged });
	}, [scope, staged]);

	useEffect(() => () => {
		dragCleanupRef.current?.();
	}, []);

	function handleSplitterPointerDown(event: PointerEvent<HTMLDivElement>) {
		if (!splitActive || event.button !== 0) return;
		event.preventDefault();
		dragCleanupRef.current?.();
		const target = event.currentTarget;
		const pointerId = event.pointerId;
		const startX = event.clientX;
		const startWidth = effectiveComposerPx;
		const minW = minComposerPx;
		const maxW = maxComposerPx;
		try {
			target.setPointerCapture(pointerId);
		} catch {}
		setDraggingSplit(true);
		const onMove = (moveEvent: globalThis.PointerEvent) => {
			if (moveEvent.pointerId !== pointerId) return;
			const next = Math.min(maxW, Math.max(minW, startWidth + (moveEvent.clientX - startX)));
			setSplitPx(next);
		};
		const finish = (upEvent?: globalThis.PointerEvent) => {
			if (upEvent && upEvent.pointerId !== pointerId) return;
			window.removeEventListener("pointermove", onMove);
			window.removeEventListener("pointerup", finish);
			window.removeEventListener("pointercancel", finish);
			dragCleanupRef.current = null;
			setDraggingSplit(false);
			try {
				target.releasePointerCapture(pointerId);
			} catch {}
		};
		window.addEventListener("pointermove", onMove);
		window.addEventListener("pointerup", finish);
		window.addEventListener("pointercancel", finish);
		dragCleanupRef.current = () => finish();
	}

	function handleSplitterKeyDown(event: KeyboardEvent<HTMLDivElement>) {
		if (!splitActive) return;
		const step = event.shiftKey ? 48 : 24;
		if (event.key === "ArrowLeft") {
			event.preventDefault();
			setSplitPx(Math.max(minComposerPx, effectiveComposerPx - step));
		} else if (event.key === "ArrowRight") {
			event.preventDefault();
			setSplitPx(Math.min(maxComposerPx, effectiveComposerPx + step));
		} else if (event.key === "Home") {
			event.preventDefault();
			setSplitPx(minComposerPx);
		} else if (event.key === "End") {
			event.preventDefault();
			setSplitPx(maxComposerPx);
		} else if (event.key === "Enter" || event.key === "0") {
			event.preventDefault();
			setSplitPx(null);
		}
	}

	const headingCount = unified ? displayCount : takeCount;
	const heading = (
		<div className="border-[var(--gz-divider,var(--border))] flex h-9 shrink-0 items-center gap-2 border-b px-3" data-tool-results-heading>
			<HugeiconsIcon icon={Album02Icon} className="size-4 text-[var(--gz-ai)]" />
			<span className="min-w-0 flex-1 truncate text-xs font-semibold">{t("Takes")}</span>
			{headingCount > 0 && (
				<span className="rounded-full border border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)] px-1.5 py-px text-[10px] font-semibold text-[var(--gz-ai)] tabular-nums">
					{headingCount}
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

	const legacyVars: CSSProperties = unified
		? ({
				"--tool-split-form": splitActive ? `${effectiveComposerPx}px` : undefined,
			} as CSSProperties)
		: ({
				"--tool-legacy-form": "clamp(19rem,34%,26rem)",
				"--tool-legacy-takes": "clamp(17rem,26%,22rem)",
			} as CSSProperties);

	return (
		<GenScope.Provider value={scope}>
			<ToolMode.Provider value={mode}>
				<div
					ref={root}
					className={cn(unified ? styles.unified : styles.legacy, className)}
					style={legacyVars}
					data-tool-layout={wide ? "wide" : "narrow"}
					data-tool-mode={mode}
					data-tool-short={short ? "" : undefined}
					data-tool-staged={staged ? "" : undefined}
					data-tool-custom-results={customResultsVisible ? "" : undefined}
					data-tool-composer-mode={unified ? "unified" : undefined}
					data-tool-results-state={unified ? (unifiedHasResults ? "populated" : "empty") : undefined}
					data-tool-split={splitActive ? "true" : undefined}
					data-results-collapsed={resultsCollapsed ? "true" : undefined}
					data-tool-pane={compactSwitchActive ? activePane : undefined}
					data-tool-keep-footer={unified && keepFooterVisible ? "" : undefined}
					data-tool-footer-placement={unified && footerPlacement === "content" ? "content" : undefined}
					{...attrs}
				>
					{unified && (
						<div
							data-tool-unified-bar=""
							hidden={!unifiedHasResults}
							className="border-[var(--gz-divider,var(--border))] bg-background/95 flex min-w-0 shrink-0 items-center justify-between gap-2 border-b px-3 py-1.5"
						>
							{compactSwitchActive ? (
								<div
									role="tablist"
									aria-label={t("View")}
									data-tool-pane-switch=""
									className="bg-[var(--gz-well,var(--muted))]/75 inline-grid min-w-0 flex-1 grid-cols-2 gap-0.5 rounded-lg p-0.5"
								>
									<button
										type="button"
										role="tab"
										aria-selected={activePane === "create"}
										data-tool-pane-tab="create"
										onClick={() => setActivePane("create")}
										className={cn(
											"inline-flex h-7 min-w-0 cursor-pointer items-center justify-center gap-1 rounded-md px-2 text-xs font-medium transition-colors outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring",
											activePane === "create"
												? "bg-background text-foreground shadow-2xs"
												: "text-muted-foreground hover:text-foreground",
										)}
									>
										<span className="truncate">{t("Create")}</span>
									</button>
									<button
										type="button"
										role="tab"
										aria-selected={activePane === "results"}
										data-tool-pane-tab="results"
										onClick={() => setActivePane("results")}
										className={cn(
											"inline-flex h-7 min-w-0 cursor-pointer items-center justify-center gap-1 rounded-md px-2 text-xs font-medium transition-colors outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring",
											activePane === "results"
												? "bg-background text-foreground shadow-2xs"
												: "text-muted-foreground hover:text-foreground",
										)}
									>
										<span className="truncate">{t("Results")}</span>
										{displayCount > 0 && (
											<span className="shrink-0 rounded-full border border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)] px-1.5 py-px text-[10px] font-semibold text-[var(--gz-ai)] tabular-nums">
												{displayCount}
											</span>
										)}
									</button>
								</div>
							) : (
								<span className="min-w-0 flex-1" />
							)}

							{splitCapable && (
								<button
									type="button"
									data-results-toggle=""
									aria-expanded={!resultsHidden}
									onClick={() => setResultsHidden((hidden) => !hidden)}
									className="border-border/80 bg-[var(--gz-well,var(--card))] text-foreground hover:border-[var(--gz-ai-border)] hover:bg-[var(--gz-ai-soft)] inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring"
								>
									<HugeiconsIcon
										icon={resultsHidden ? ViewIcon : ViewOffIcon}
										className="size-3.5 shrink-0 text-[var(--gz-ai)]"
									/>
									<span>
										{resultsHidden
											? displayCount > 0
												? t("Show results ({n})", { n: displayCount })
												: t("Show results")
											: t("Hide results")}
									</span>
								</button>
							)}
						</div>
					)}

					<section
						className="scrollbar-hidden"
						data-tool-form
						data-tool-scroll={unified ? "" : undefined}
						data-pane-hidden={compactSwitchActive && activePane !== "create" ? "true" : undefined}
						aria-label={t("Create")}
					>
						<div
							data-tool-form-body
							className={unified ? cn("@container/composer", styles.unifiedFormBody) : undefined}
						>
							{form}
						</div>
					</section>

					<div
						ref={footerRef}
						data-tool-footer
						data-pane-hidden={compactSwitchActive && activePane !== "create" && !keepFooterVisible ? "true" : undefined}
					>
						{foot}
					</div>

					{unified && (
						<div
							role="separator"
							aria-orientation="vertical"
							aria-label={t("Resize panels")}
							aria-valuemin={minComposerPx}
							aria-valuemax={maxComposerPx}
							aria-valuenow={Math.round(effectiveComposerPx)}
							tabIndex={splitActive ? 0 : -1}
							hidden={!splitActive}
							data-tool-splitter=""
							data-dragging={draggingSplit ? "true" : undefined}
							onPointerDown={handleSplitterPointerDown}
							onKeyDown={handleSplitterKeyDown}
							onDoubleClick={() => setSplitPx(null)}
						/>
					)}

					<section data-tool-stage hidden={!staged} aria-label={t("Preview")}>
						<GenStage scope={scope} />
					</section>

					{hasResults && (
						<section
							className="group/results scrollbar-hidden"
							data-tool-results
							data-results-collapsed={resultsCollapsed ? "true" : undefined}
							data-pane-hidden={compactSwitchActive && activePane !== "results" ? "true" : undefined}
							aria-label={t("Takes")}
						>
							{heading}
							<div
								data-tool-results-body
								data-tool-has-empty-stage={!unified && !customResultsVisible && emptyStage ? "" : undefined}
							>
								{results}
							</div>
							{!unified && !customResultsVisible && (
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
