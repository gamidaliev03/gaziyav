"use client";

// One card for every kind: a refined studio surface with a per-kind accent stripe & tinted header grip, progressive
// port disclosure (connected/required ports stay visible; optional unconnected ports tuck into a compact toggle pill
// and expand automatically while a compatible wire is pulled), calm non-destructive guidance for fresh cards (red is
// reserved strictly for real runtime errors or missing deleted media, never duplicated below Make), next-step pills,
// and one priced «Make» action.
import { Add01Icon, AlertCircleIcon, ArrowUp01Icon, CheckmarkCircle02Icon, InformationCircleIcon, MoreHorizontalIcon, RefreshIcon, StopIcon } from "@hugeicons/core-free-icons";
import { Handle, type NodeProps, Position, useConnection, useUpdateNodeInternals } from "@xyflow/react";
import { memo, type ReactNode, useEffect, useState } from "react";
import { toast } from "sonner";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuShortcut, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { HugeiconsIcon } from "@/components/ui/icon";
import { Segmented } from "@/components/ui/segmented";
import { usd } from "@/fal/models";
import { mediaIndex } from "@/timeline/drag-media";
import { useEditor } from "@/editor/use-editor";
import { useChangePulse } from "@/generate/components/value-pulse";
import { useT } from "@/i18n";
import { OwnStartOr, StartRingCard } from "@/owngpu/components/start-ring";
import { cn } from "@/utils/ui";
import { type Board, type BoardNode, canConnect, edgesInto, freshness, type InPort, isPicked, MODES, modeOf, type NodeMode, nodeById, OUT_TYPE, type PortType, portsOf } from "../model";
import { shownBoard, useNodesStore } from "../store";
import { BLOCK_TEXT, type ChainPrice } from "../types";
import { type QuoteSession, useCanvasPricing } from "./canvas-pricing";
import { useWireHover } from "./canvas-state";
import { chainOf, saveChain } from "./my-chains";
import { DEMO } from "@/demo/flag";
import { requestPrice } from "./price-request";
import { nodeEngine } from "./engine-slot";
import { copyInit, isRunnable, makeLabel, type Need, NODE_W, needOf, nextSteps, OUT, sayNeed, wireVerdict } from "./flow";
import { KIND_ACCENT, KIND_ICON, kindName, MODE_LABEL, TYPE_DOT, TYPE_LABEL } from "./kinds";
import { CachedMediaThumb, feederMediaId, FIELD, isMediaSourceKind, isSourceMode, NodeBody } from "./node-body";
import { NodeResult } from "./node-result";

// ─── pure helpers (tested directly) ───────────────────────────────────────────────────────────────────────────────

export type CardModeSwitch =
	| { kind: "binary"; value: "source" | "generate" }
	| { kind: "modes"; modes: readonly NodeMode[]; value: NodeMode };

/**
 * Resolves the top mode toggle of a card:
 * - `picture` / `video`: clean 2-way `Source | AI` switch (all 3 source modes share the unified `+` source chip/picker)
 * - `audio`: hidden (all modes are source picks unified into one `+` picker)
 * - `text`: 3-way `Write | Timeline | AI` switch
 * - transform kinds (`voice`, `lipsync`, `dub`): hidden
 */
export function cardModeSwitch(kind: BoardNode["kind"], mode: NodeMode | undefined): CardModeSwitch | null {
	const modes = MODES[kind];
	if (modes.length <= 1) return null;
	if (isMediaSourceKind(kind)) {
		if (!modes.includes("generate")) return null;
		return { kind: "binary", value: mode === "generate" ? "generate" : "source" };
	}
	return { kind: "modes", modes, value: (mode ?? modes[0]) as NodeMode };
}

export interface PortPartition {
	/** Shown directly on the card: connected, required, needed, manually expanded, or compatible during drag. */
	visible: InPort[];
	/** Optional unconnected ports tucked behind the compact "+ N optional inputs" toggle pill. */
	hidden: InPort[];
	/** Optional unconnected ports currently exposed because the user expanded them (allows collapsing back). */
	collapsibleCount: number;
}

/**
 * Progressive port disclosure: keeps connected, required, and currently needed ports visible while collapsing
 * unconnected optional ports (e.g. Prompt, Last frame, References, Video, Sound on Video) into a compact pill.
 * While dragging a compatible wire onto the card (`pullingCompatible`), matching optional ports auto-expand instantly.
 */
export function partitionPorts({
	inputs,
	wiredPortIds,
	neededPortId,
	expanded,
	pullingCompatible,
	compatiblePortIds,
}: {
	inputs: readonly InPort[];
	wiredPortIds: ReadonlySet<string>;
	neededPortId?: string;
	expanded: boolean;
	pullingCompatible: boolean;
	compatiblePortIds?: ReadonlySet<string>;
}): PortPartition {
	const isPrimary = (p: InPort) => wiredPortIds.has(p.id) || !!p.required || neededPortId === p.id;
	const optionalCount = inputs.reduce((n, p) => n + (isPrimary(p) ? 0 : 1), 0);
	if (expanded) {
		return { visible: [...inputs], hidden: [], collapsibleCount: optionalCount };
	}
	const visible: InPort[] = [];
	const hidden: InPort[] = [];
	for (const port of inputs) {
		const promotedForDrag = pullingCompatible && (!compatiblePortIds || compatiblePortIds.has(port.id));
		if (isPrimary(port) || promotedForDrag) visible.push(port);
		else hidden.push(port);
	}
	return { visible, hidden, collapsibleCount: 0 };
}

export type NoticeTone = "hint" | "error";

export interface CardNotice {
	text: string;
	tone: NoticeTone;
}

/**
 * Resolves the single state notice shown above the Make button.
 * Destructive red tone is reserved strictly for missing deleted Media assets (`gone`); waiting-for-input states
 * (empty prompt, pick a file, connect a required port) always use the calm muted `"hint"` tone.
 */
export function resolveCardNotice({
	t,
	gone,
	goneName,
	need,
	ownBlocking,
}: {
	t: (s: string, v?: Record<string, string | number>) => string;
	gone: "pick" | "result" | null;
	goneName?: string;
	need?: Need;
	ownBlocking?: string;
}): CardNotice | null {
	if (gone === "pick") {
		return {
			text: t("«{name}» is no longer in Media: pick another, or undo its removal", { name: goneName || t("The item") }),
			tone: "error",
		};
	}
	if (gone === "result") {
		return {
			text: t(DEMO ? "«{name}» is no longer in Media: pick another, or undo its removal" : "«{name}» was removed from Media: «Run» makes it again, or undo its removal", { name: goneName || t("The result") }),
			tone: "error",
		};
	}
	if (need) return { text: sayNeed(t, need), tone: "hint" };
	if (ownBlocking) return { text: t(ownBlocking), tone: "hint" };
	return null;
}

/**
 * Prevents duplicate messages below the Make button: if the card already displays a notice above Make (or the blocker
 * is the node's own input/prompt/pick blocker), never repeat it underneath. Only a downstream card that is ready on
 * its own shows an upstream chain blocker below Make.
 */
export function shouldShowBlockedBelow({
	blocking,
	ownBlocking,
	held,
	hasNoticeAbove,
	noticeAboveText,
	translatedBlocking,
}: {
	blocking?: string;
	ownBlocking?: string;
	held?: string;
	hasNoticeAbove: boolean;
	noticeAboveText?: string | null;
	translatedBlocking?: string;
}): boolean {
	if (!blocking) return false;
	if (hasNoticeAbove) return false;
	if (blocking === held || blocking === ownBlocking) return false;
	if (blocking === BLOCK_TEXT.pick || blocking === BLOCK_TEXT.input) return false;
	if (noticeAboveText && translatedBlocking && noticeAboveText.trim() === translatedBlocking.trim()) return false;
	return true;
}

// ─── pricing & port components ────────────────────────────────────────────────────────────────────────────────────

/** The chain's price for the same graph and services as the board preview. */
function useChainPrice(session: QuoteSession | undefined, nodeId: string, on: boolean) {
	const [result, setResult] = useState<{ session: QuoteSession; nodeId: string; price: ChainPrice | null }>();
	useEffect(() => {
		if (!on || !session?.board || !nodeId) return;
		const board = session.board;
		return requestPrice(
			() => {
				const engine = nodeEngine();
				return engine.priceOf(engine.plan(board, nodeId, "node"), board, session.quotes);
			},
			(price) => setResult({ session, nodeId, price }),
			350,
			undefined,
			session.page,
		);
	}, [session, nodeId, on]);
	return on && result?.session === session && result?.nodeId === nodeId ? result : undefined;
}

/** A port: a 20 px hit target around a crisp 12 px type-colored dot on the card's edge. */
function Port({ type, id, side, portType, connected, lit, dim, title }: { type: "source" | "target"; id: string; side: Position; portType: PortType; connected?: boolean; lit: boolean; dim: boolean; title: string }) {
	return (
		<Handle
			type={type}
			id={id}
			position={side}
			title={title}
			className={cn("group/port !size-5 !min-h-0 !min-w-0 !rounded-full !border-0 !bg-transparent grid cursor-crosshair place-items-center", dim && "opacity-30")}
			data-node-port={id}
			data-port-connected={connected ? "1" : undefined}
			data-port-lit={lit ? "1" : undefined}
		>
			<span
				className={cn(
					"pointer-events-none size-3 rounded-full ring-[2.5px] ring-[var(--card)] transition-[transform,opacity,box-shadow] duration-150",
					TYPE_DOT[portType],
					connected
						? "opacity-100 shadow-[0_0_0_1px_var(--gz-panel-edge,var(--border))] group-hover/port:scale-115"
						: "opacity-80 group-hover/port:scale-120 group-hover/port:opacity-100 group-hover/port:shadow-[0_0_0_3px_var(--gz-ai-soft)]",
					lit && "ring-[var(--gz-ai)] scale-125 opacity-100 shadow-[0_0_0_4px_var(--gz-ai-soft)]",
				)}
			/>
		</Handle>
	);
}

function PortRow({ node, board, port, lit, dim, needed }: { node: BoardNode; board: Board; port: InPort; lit: boolean; dim: boolean; needed: boolean }) {
	const t = useT();
	const assets = useEditor((e) => e.media.getAssets(), ["media"]);
	const feeders = edgesInto(board, node.id)
		.filter((e) => e.to.port === port.id)
		.map((e) => nodeById(board, e.from.node))
		.filter((n): n is BoardNode => !!n);
	const connected = feeders.length > 0;
	const primaryType = port.accepts[0];
	const portTitle = port.many && feeders.length > 1 ? `${t(port.label)} (${feeders.length})` : t(port.label);
	return (
		<div
			className={cn(
				"relative flex min-h-7 items-center gap-2 py-0.5 pr-3 pl-3.5 text-[11px] transition-colors",
				lit && "bg-[var(--gz-ai-soft)] text-foreground",
				dim && "opacity-40",
			)}
			data-node-in={port.id}
			data-port-needed={needed ? "" : undefined}
		>
			<Port
				type="target"
				id={port.id}
				side={Position.Left}
				portType={primaryType}
				connected={connected}
				lit={lit}
				dim={dim}
				title={t("This port takes {type}", { type: port.accepts.map((a) => t(TYPE_LABEL[a])).join(" / ") })}
			/>
			<span className={cn("shrink-0 font-medium", connected || lit ? "text-foreground/90" : "text-muted-foreground")}>{portTitle}</span>
			<div className="flex min-w-0 flex-1 flex-wrap items-center justify-end gap-1">
				{connected ? (
					feeders.map((from) => {
						const accent = KIND_ACCENT[from.kind];
						const mediaId = feederMediaId(from);
						const asset = mediaId ? (assets.find((a) => a.id === mediaId) ?? null) : null;
						const hasThumb = !!(asset && (asset.type === "image" || (asset.type === "video" && asset.thumbnailUrl)));
						return (
							<span
								key={from.id}
								className={cn("inline-flex max-w-full items-center gap-1 rounded-full border py-0.5 pr-2 text-[10px] leading-tight font-medium", hasThumb ? "pl-0.5" : "pl-2", accent.pill)}
								data-node-port-feeder={from.id}
							>
								{hasThumb ? (
									<CachedMediaThumb asset={asset} kind={from.kind} size="xs" className="rounded-full border-0" />
								) : (
									<span className={cn("size-1.5 shrink-0 rounded-full", accent.dot)} />
								)}
								<span className="truncate">{from.title || t(kindName(from.kind))}</span>
							</span>
						);
					})
				) : port.required || needed ? (
					<span className="border-foreground/20 bg-foreground/[0.04] text-muted-foreground inline-flex items-center rounded-full border border-dashed px-2 py-0.5 text-[10px] leading-tight font-medium">
						{t("connect")}
					</span>
				) : (
					<span className="text-muted-foreground/45 text-[10px]">—</span>
				)}
			</div>
		</div>
	);
}

/** The own card's ring speaks of what it starts for. */
const RING_KIND = { text: "audio", audio: "audio", voice: "audio", picture: "image", video: "video", lipsync: "video", dub: "video" } as const;

/**
 * The card's state line: waiting · making · done · out of date · or calm guidance / missing-media error.
 * Exported so unit tests can verify calm vs destructive presentation directly.
 */
export function StateLine({ node, notice, fresh }: { node: BoardNode; notice: CardNotice | null; fresh: "empty" | "fresh" | "stale" }) {
	const t = useT();
	const run = useNodesStore((s) => s.runs[node.id]);
	const busy = run?.status === "running" || run?.status === "waiting";
	if (!busy && run?.status !== "error" && run?.status !== "cancelled") {
		if (notice) {
			const isError = notice.tone === "error";
			return (
				<p
					className={cn(
						"flex items-start gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] leading-snug",
						isError
							? "border-destructive/30 bg-destructive/10 text-destructive"
							: "border-border/60 bg-muted/35 text-muted-foreground",
					)}
					data-node-need
					data-node-need-tone={notice.tone}
				>
					<HugeiconsIcon
						icon={isError ? AlertCircleIcon : InformationCircleIcon}
						className={cn("mt-px size-3.5 shrink-0", isError ? "text-destructive" : "text-muted-foreground/75")}
					/>
					<span className="min-w-0">{notice.text}</span>
				</p>
			);
		}
		if (fresh === "stale")
			return (
				<p
					className="border-[var(--gz-warn-border)] bg-[var(--gz-warn-soft)] text-caution flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-medium"
					data-node-stale
					title={DEMO ? undefined : t("Something it is made from changed. «Run» makes it again.")}
				>
					<HugeiconsIcon icon={RefreshIcon} className="text-caution size-3.5 shrink-0" />
					{t("Out of date")}
				</p>
			);
		if (run?.status === "done" && fresh === "fresh")
			return (
				<p className="border-[var(--gz-ok-border)] bg-[var(--gz-ok-soft)] text-constructive flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-medium" data-node-stage="done">
					<HugeiconsIcon icon={CheckmarkCircle02Icon} className="size-3.5 shrink-0" />
					{t("Done")}
				</p>
			);
		return null;
	}
	// a picture / video job waiting for the own card to start: the panels' own ring with its one percent
	if (run?.status === "running" && typeof run.ownStart === "number") return <StartRingCard pct={run.ownStart} line={run.stage} kind={RING_KIND[node.kind]} />;
	return (
		<OwnStartOr stage={run?.status === "running" ? run.stage : undefined} kind={RING_KIND[node.kind]} runKey={node.job?.id ?? node.id} progress={run?.progress}>
			<RunLine nodeId={node.id} />
		</OwnStartOr>
	);
}

/** What the card offers once it has made something and feeds nothing yet: the natural next steps, one press each. */
function NextSteps({ node, board }: { node: BoardNode; board: Board }) {
	const t = useT();
	const busy = useNodesStore((s) => s.runs[node.id]?.status === "running" || s.runs[node.id]?.status === "waiting");
	const steps = nextSteps(board, node);
	if (busy || !steps.length) return null;
	return (
		<div className="flex min-w-0 flex-wrap items-center gap-1.5 pt-0.5" data-node-next-steps>
			<span className="text-muted-foreground text-[10px] font-medium uppercase tracking-wider">{t("Next:")}</span>
			{steps.map((s) => {
				const accent = KIND_ACCENT[s.kind];
				return (
					<button
						key={`${s.kind}:${s.port}`}
						type="button"
						onClick={() => useNodesStore.getState().addAfter(node.id, s.kind, s.port, s.mode ? { mode: s.mode } : undefined)}
						className={cn(FIELD, "border-border/80 bg-accent/35 hover:bg-accent/80 hover:border-border flex h-7 min-w-0 items-center gap-1.5 rounded-lg border px-2 text-[11px] font-medium transition-colors")}
						data-node-next={s.kind}
						title={t("Add «{kind}» after this, connected", { kind: t(kindName(s.kind)) })}
					>
						<span className={cn("grid size-4 shrink-0 place-items-center rounded", accent.icon)}>
							<HugeiconsIcon icon={KIND_ICON[s.kind]} className="size-2.5" />
						</span>
						<span className="truncate">{t(kindName(s.kind))}</span>
					</button>
				);
			})}
		</div>
	);
}

function runPercent(value: number | undefined) {
	if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return null;
	return value >= 1 ? 100 : Math.min(99, Math.round(value * 100));
}

function RunLine({ nodeId }: { nodeId: string }) {
	const t = useT();
	const run = useNodesStore((s) => s.runs[nodeId]);
	if (!run || run.status === "idle" || run.status === "done") return null;
	if (run.status === "error") {
		return (
			<p className="border-destructive/30 bg-destructive/10 text-destructive flex items-start gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] leading-snug select-text [overflow-wrap:anywhere]" role="alert" data-node-error>
				<HugeiconsIcon icon={AlertCircleIcon} className="mt-px size-3.5 shrink-0" />
				<span className="min-w-0">{t(run.error ?? "Something went wrong")}</span>
			</p>
		);
	}
	const pct = runPercent(run.progress);
	const words = run.status === "waiting" ? t("Waiting its turn") : run.status === "cancelled" ? t(run.stage ?? "Stopped") : `${t(run.stage ?? "Working")}${pct !== null ? ` · ${pct}%` : ""}`;
	return (
		<p
			className={cn(
				"flex items-center gap-1.5 truncate rounded-lg border px-2.5 py-1 text-[11px] font-medium tabular-nums",
				run.status === "waiting"
					? "border-[var(--gz-warn-border)] bg-[var(--gz-warn-soft)] text-caution"
					: run.status === "running"
						? "border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)] text-[var(--gz-ai)]"
						: "border-border/60 bg-muted/35 text-muted-foreground",
			)}
			data-node-stage={run.status}
		>
			{run.status === "waiting" && <span className="bg-caution size-1.5 shrink-0 rounded-full" aria-hidden="true" />}
			{run.status === "running" && <span className="bg-[var(--gz-ai)] size-1.5 shrink-0 rounded-full motion-safe:animate-pulse [[data-gz-motion=reduced]_&]:animate-none" aria-hidden="true" />}
			<span className="truncate" title={words}>{words}</span>
		</p>
	);
}

// A paused sweep looks like 33% progress. Keep only the label when motion is reduced.
const WAIT_SWEEP = "gaziyav-progress-wait absolute w-1/3 motion-reduce:hidden [[data-gz-motion=reduced]_&]:hidden";

function MakeButton({
	node,
	board,
	price,
	priceFailed,
	hasNoticeAbove,
	noticeAboveText,
}: {
	node: BoardNode;
	board: Board;
	price: ChainPrice | null;
	priceFailed: boolean;
	hasNoticeAbove: boolean;
	noticeAboveText?: string | null;
}) {
	const t = useT();
	const run = useNodesStore((s) => s.runs[node.id]);
	const busy = run?.status === "running" || run?.status === "waiting";
	const canRetry = !!node.job?.id;
	const pricing = useCanvasPricing();
	const recoveringTake = price?.perNode[node.id]?.recovering === true;
	const fresh = freshness(board, node.id);
	// every hook before the busy branch (React error #300: «Создать» made the card render one hook fewer while it ran)
	const held = pricing?.preview?.held[node.id];
	const buttonLabel = canRetry ? t("Retry") : recoveringTake ? t("Recover take") : price ? makeLabel(t, price, fresh) : t("Checking the price…");
	const pricePulse = useChangePulse(!canRetry && !recoveringTake && price ? `${price.usd}|${price.steps}|${fresh}` : "");
	if (busy) {
		const isWaiting = run?.status === "waiting";
		const pct = isWaiting ? null : runPercent(run.progress);
		return (
			<button
				type="button"
				onClick={() => nodeEngine().cancel(node.id)}
				className={cn(
					FIELD,
					"relative flex h-8 items-center justify-center gap-1.5 overflow-hidden rounded-lg border text-xs font-medium transition-colors pointer-coarse:h-11",
					isWaiting
						? "border-[var(--gz-warn-border)] bg-[var(--gz-warn-soft)] hover:brightness-105"
						: "border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)] hover:brightness-105",
				)}
				data-node-stop
			>
				{pct !== null ? (
					<span className="bg-[var(--gz-ai-fill)]/28 absolute inset-0 origin-left transition-transform duration-300 ease-out motion-reduce:transition-none [[data-gz-motion=reduced]_&]:transition-none" style={{ transform: `scaleX(${pct / 100})` }} />
				) : !isWaiting ? (
					<span aria-hidden="true" className={cn(WAIT_SWEEP, "inset-y-0 bg-[var(--gz-ai-fill)]/28")} data-indeterminate-progress />
				) : null}
				<HugeiconsIcon icon={StopIcon} className="relative size-3.5" />
				<span className="relative">{t("Stop")}</span>
			</button>
		);
	}
	if (priceFailed && !canRetry) {
		return (
			<button type="button" onClick={pricing?.refresh} className={cn(FIELD, "border-border/80 hover:bg-accent flex h-8 items-center justify-center gap-1.5 rounded-lg border px-2 text-xs transition-colors")} data-node-retry-price>
				<HugeiconsIcon icon={RefreshIcon} className="size-3.5" />
				{t("Check the price again")}
			</button>
		);
	}
	const blocking = canRetry ? undefined : price?.blocking;
	const ownBlocking = price?.perNode[node.id]?.blocking;
	const retryPrice = blocking && Object.values(price?.perNode ?? {}).some((quote) => quote.retryable && quote.blocking === blocking);
	const translatedBlocking = blocking ? t(blocking) : undefined;
	const showBlocked = shouldShowBlockedBelow({
		blocking,
		ownBlocking,
		held,
		hasNoticeAbove,
		noticeAboveText,
		translatedBlocking,
	});
	const press = async () => {
		const engine = nodeEngine();
		const current = shownBoard(useNodesStore.getState());
		if (!current) return;
		if (nodeById(current, node.id)?.job?.id) {
			await engine.reattach(current, node.id);
			return;
		}
		if (!price) return;
		const plan = engine.plan(current, node.id, "node");
		if (plan.blocked.length) {
			toast.error(t(BLOCK_TEXT[plan.blocked[0].reason]));
			return;
		}
		const report = await engine.run(plan, price);
		if (report.failed && !useNodesStore.getState().runs[report.failed.nodeId]) toast.error(t(report.failed.error));
	};
	return (
		<div className="flex flex-col gap-1.5">
			<button
				type="button"
				disabled={!canRetry && (!price || !!blocking)}
				aria-busy={!canRetry && !price}
				onClick={() => void press()}
				className={cn(
					FIELD,
					"relative overflow-hidden bg-primary text-primary-foreground hover:bg-primary/90 disabled:bg-muted/60 disabled:text-muted-foreground/80 disabled:border-border/60 disabled:border h-8.5 rounded-lg px-3 text-xs font-semibold shadow-xs transition-colors",
				)}
				data-node-make={!canRetry && !recoveringTake ? "" : undefined}
				data-node-retry={canRetry || recoveringTake ? "" : undefined}
				data-node-price={canRetry ? "" : price?.usd ?? ""}
				data-node-steps={canRetry ? "" : price?.steps ?? ""}
			>
				{!price && !canRetry && <span aria-hidden="true" className={cn(WAIT_SWEEP, "bottom-0 h-0.5 rounded-full bg-[var(--gz-ai)]")} />}
				<span key={pricePulse} className={cn("tabular-nums", pricePulse > 0 && "gz-value-pulse")}>
					{buttonLabel}
				</span>
			</button>
			{showBlocked && translatedBlocking && (
				<p className="text-muted-foreground px-0.5 text-[11px] leading-snug" data-node-blocked>
					{translatedBlocking}
				</p>
			)}
			{retryPrice && (
				<button type="button" onClick={pricing?.refresh} className={cn(FIELD, "border-border/80 hover:bg-accent h-7 rounded-lg border px-2 text-xs transition-colors")} data-node-retry-price>
					{t("Check the price again")}
				</button>
			)}
		</div>
	);
}

function Title({ node }: { node: BoardNode }) {
	const t = useT();
	const [editing, setEditing] = useState(false);
	const name = node.title || t(kindName(node.kind));
	if (editing) {
		return (
			<input
				// biome-ignore lint/a11y/noAutofocus: renaming starts in the field
				autoFocus
				defaultValue={name}
				onBlur={(e) => {
					useNodesStore.getState().renameNode(node.id, e.target.value === t(kindName(node.kind)) ? "" : e.target.value);
					setEditing(false);
				}}
				onKeyDown={(e) => {
					if (e.key === "Enter") e.currentTarget.blur();
					if (e.key === "Escape") {
						e.stopPropagation();
						setEditing(false);
					}
				}}
				className={cn(FIELD, "bg-background h-6 min-w-0 flex-1 rounded-md border px-1.5 text-xs font-semibold outline-none")}
			/>
		);
	}
	return (
		<span className="min-w-0 flex-1 truncate text-[12.5px] font-semibold tracking-[-0.01em]" onDoubleClick={() => setEditing(true)} data-node-title>
			{name}
		</span>
	);
}

function CardMenu({ node }: { node: BoardNode }) {
	const t = useT();
	return (
		<DropdownMenu>
			<DropdownMenuTrigger asChild>
				<button type="button" aria-label={t("Node actions")} className={cn(FIELD, "text-muted-foreground hover:bg-accent hover:text-foreground grid size-6 shrink-0 place-items-center rounded-md transition-colors")} data-node-menu>
					<HugeiconsIcon icon={MoreHorizontalIcon} className="size-3.5" />
				</button>
			</DropdownMenuTrigger>
			<DropdownMenuContent align="end" className="min-w-44">
				<DropdownMenuItem onSelect={() => duplicateNodes([node.id])} data-node-duplicate>
					{t("Duplicate")}
					<DropdownMenuShortcut>⌘D</DropdownMenuShortcut>
				</DropdownMenuItem>
				{!DEMO && isRunnable(node) && (
					<DropdownMenuItem onSelect={() => useNodesStore.getState().branchNode(node.id)} data-node-branch>
						{t("Try another model")}
					</DropdownMenuItem>
				)}
				<DropdownMenuItem
					onSelect={() => {
						const s = useNodesStore.getState();
						const b = shownBoard(s);
						if (!b) return;
						const ids = s.selection.nodes.length > 1 && s.selection.nodes.includes(node.id) ? s.selection.nodes : chainOf(b, node.id);
						const saved = saveChain(b, ids, t);
						if (saved) toast(t("Saved to your chains"), { description: saved.name });
					}}
					data-node-save-chain
				>
					{t("Save the chain as mine")}
				</DropdownMenuItem>
				<DropdownMenuItem onSelect={() => useNodesStore.getState().removeNodes([node.id])} className="text-destructive" data-node-delete>
					{t("Delete")}
					<DropdownMenuShortcut>⌫</DropdownMenuShortcut>
				</DropdownMenuItem>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

/** Duplicates: all the copies are one step (⌘Z takes them back together); the copies are selected. */
export function duplicateNodes(ids: string[]): string[] {
	const s = useNodesStore.getState();
	const board = shownBoard(s);
	if (!board) return [];
	const list = ids.flatMap((id) => {
		const n = nodeById(board, id);
		if (!n) return [];
		const { at, init } = copyInit(n);
		return [{ kind: n.kind, at, init }];
	});
	return s.addNodes(list);
}

export const NodeCard = memo(function NodeCard({ id, selected }: NodeProps) {
	const t = useT();
	const board = useNodesStore(shownBoard);
	const node = board ? nodeById(board, id) : undefined;
	const conn = useConnection();
	const updateNodeInternals = useUpdateNodeInternals();
	const [portsExpanded, setPortsExpanded] = useState(false);
	const pricing = useCanvasPricing();
	const run = useNodesStore((s) => s.runs[id]);
	const busy = run?.status === "running" || run?.status === "waiting";
	const canRetry = !!node?.job?.id;
	const mode = node ? modeOf(node) : undefined;
	const picked = node ? isPicked(node) || mode === "timeline" || mode === "typed" : false;
	const runnable = !DEMO && !!node && !picked && isRunnable(node);
	const quote = useChainPrice(pricing?.session, id, !!board && runnable && !busy && !canRetry);
	const price = quote?.price ?? null;

	// One truth with Media: detect a missing pick or deleted result so red destructive styling is used only for real errors.
	const pickId = node?.source?.from === "media" ? node.source.id : node?.source?.from === "clip" ? node.source.mediaId : undefined;
	const outputMediaId = node?.output?.mediaId;
	const gone = useEditor((e) => {
		const has = (assetId: string | undefined) => !assetId || mediaIndex(e.media.getAssets()).has(assetId);
		return !has(pickId) ? "pick" : !has(outputMediaId) ? "result" : null;
	}, ["media"]);

	const ports = node ? portsOf(node) : { inputs: [], outputs: [] };
	const from = conn.inProgress ? conn.fromHandle : null;
	const pulling = !!node && !!from && from.nodeId !== node.id;
	const takes = !!board && !!node && pulling && from ? wireVerdict(board, { nodeId: from.nodeId, handleId: from.id ?? null, type: from.type }, node.id).ok : true;
	const need = board && node ? needOf(board, node.id) : undefined;
	const inLit = (portId: string) => !!board && !!node && !!from && from.type === "source" && pulling && canConnect(board, { node: from.nodeId, port: from.id ?? OUT }, { node: node.id, port: portId }).ok;
	const outLit = !!board && !!node && !!from && from.type === "target" && pulling && canConnect(board, { node: node.id, port: OUT }, { node: from.nodeId, port: from.id ?? "" }).ok;
	const wiredPortIds = new Set(board && node ? edgesInto(board, node.id).map((e) => e.to.port) : []);
	const compatiblePortIds = pulling && from?.type === "source"
		? new Set(ports.inputs.filter((p) => inLit(p.id)).map((p) => p.id))
		: undefined;
	const partition = partitionPorts({
		inputs: ports.inputs,
		wiredPortIds,
		neededPortId: need?.port,
		expanded: portsExpanded,
		pullingCompatible: pulling && takes && from?.type === "source",
		compatiblePortIds,
	});
	const visiblePortKey = partition.visible.map((p) => p.id).join(",");

	// Re-measure React Flow handle bounds whenever progressive port disclosure changes the mounted handles.
	useEffect(() => {
		if (node) updateNodeInternals(node.id);
	}, [node?.id, visiblePortKey, updateNodeInternals]);

	if (!board || !node) return null;

	const modeSwitch = cardModeSwitch(node.kind, mode);
	const outType = OUT_TYPE[node.kind];
	const fresh = freshness(board, node.id);
	const accent = KIND_ACCENT[node.kind];
	const outConnected = board.edges.some((e) => e.from.node === node.id);

	const goneName = gone === "pick" ? (node.source?.from === "clip" ? node.source.name : "") : (node.output?.name ?? "");
	const held = pricing?.preview?.held[node.id];
	const ownBlocking = held ?? price?.perNode[node.id]?.blocking;
	const effectiveNeed = isMediaSourceKind(node.kind) && isSourceMode(mode) && !node.source ? { text: "Pick a source first" } : need;
	const notice = resolveCardNotice({ t, gone, goneName, need: effectiveNeed, ownBlocking });

	const running = run?.status === "running";
	const queued = run?.status === "waiting";
	return (
		<CardFrame node={node} selected={!!selected} dim={pulling && !takes} running={running} queued={queued} fresh={fresh} mode={mode}>
			{/* the header is the card's grip */}
			<div className="gz-node-grip border-[var(--gz-divider,var(--border))] relative flex h-[42px] cursor-grab items-center gap-2 border-b pt-[2px] pr-6 pl-3 active:cursor-grabbing">
				{/* clip both the top accent hairline and tinted header wash inside the 42px header (>= 19px inner radius of rounded-2xl = 1.25rem so CSS never shrinks corner radius and outer port handles remain unclipped) */}
				<div
					aria-hidden="true"
					data-node-header-chrome
					className={cn("pointer-events-none absolute inset-0 overflow-hidden rounded-t-[calc(var(--radius-2xl)-1px)]", accent.headerWash)}
				>
					<div className={cn("h-[2.5px] w-full", accent.stripe)} />
				</div>
				<div className="relative z-[1] flex min-w-0 flex-1 items-center gap-2">
					<span className={cn("grid size-6 shrink-0 place-items-center rounded-lg", accent.icon)}>
						<HugeiconsIcon icon={KIND_ICON[node.kind]} className="size-3.5" />
					</span>
					<Title node={node} />
					{queued && <span className="bg-caution size-1.5 shrink-0 rounded-full" aria-hidden="true" />}
					{running && <span className="bg-[var(--gz-ai)] size-1.5 shrink-0 rounded-full motion-safe:animate-pulse [[data-gz-motion=reduced]_&]:animate-none" aria-hidden="true" />}
					<StepPrice nodeId={node.id} />
					<CardMenu node={node} />
				</div>
				<span className="absolute top-1/2 right-0 z-[2] h-0 w-0">
					<Port
						type="source"
						id={OUT}
						side={Position.Right}
						portType={outType}
						connected={outConnected}
						lit={outLit}
						dim={!!from && pulling && from.type === "target" && !outLit}
						title={t("Out: {type}", { type: t(TYPE_LABEL[outType]) })}
					/>
				</span>
			</div>
			{modeSwitch?.kind === "binary" && (
				<div className="px-3 pt-2.5">
					<Segmented<"source" | "generate">
						aria-label={t("Source")}
						value={modeSwitch.value}
						onValueChange={(next) => {
							if (next === "generate" && mode !== "generate") useNodesStore.getState().setMode(node.id, "generate");
							else if (next === "source" && mode === "generate") useNodesStore.getState().setMode(node.id, "file");
						}}
						className={cn(FIELD, "grid w-full grid-cols-2 [&>button]:px-2")}
						items={[
							{ value: "source", label: t("Source"), title: t("Bring your own media") },
							{ value: "generate", label: t("AI"), title: t("Generate") },
						]}
						itemProps={(m) => ({ "data-node-mode-pick": m })}
					/>
				</div>
			)}
			{modeSwitch?.kind === "modes" && (
				<div className="@container/source px-3 pt-2.5">
					<Segmented<NodeMode>
						multiline
						aria-label={t("Source")}
						value={modeSwitch.value}
						onValueChange={(m) => useNodesStore.getState().setMode(node.id, m)}
						className={cn(FIELD, "grid w-full grid-flow-col auto-cols-fr @max-[17.5rem]/source:grid-flow-row @max-[17.5rem]/source:grid-cols-2 [&>button]:px-1")}
						items={modeSwitch.modes.map((m) => ({ value: m, label: t(MODE_LABEL[m].short), title: t(MODE_LABEL[m].long) }))}
						itemProps={(m) => ({ "data-node-mode-pick": m })}
					/>
				</div>
			)}
			{ports.inputs.length > 0 && (
				<div className="border-border/50 flex flex-col border-b py-1.5">
					{partition.visible.map((p) => (
						<PortRow
							key={p.id}
							node={node}
							board={board}
							port={p}
							lit={inLit(p.id)}
							dim={!!from && pulling && from.type === "source" && !inLit(p.id)}
							needed={need?.port === p.id}
						/>
					))}
					{(partition.hidden.length > 0 || partition.collapsibleCount > 0) && (
						<div className={cn("px-3", partition.visible.length > 0 && "pt-1")}>
							<button
								type="button"
								onClick={() => setPortsExpanded((v) => !v)}
								className={cn(
									FIELD,
									"border-border/75 bg-muted/25 text-muted-foreground hover:border-border hover:bg-accent/70 hover:text-foreground inline-flex h-6 items-center gap-1 rounded-full border border-dashed px-2.5 text-[10px] font-medium transition-colors",
								)}
								data-node-more-ports={portsExpanded ? "expanded" : "collapsed"}
								aria-expanded={portsExpanded}
							>
								<HugeiconsIcon icon={portsExpanded ? ArrowUp01Icon : Add01Icon} className="size-3 shrink-0" />
								{portsExpanded
									? t("Hide optional inputs")
									: partition.hidden.length === 1
										? t("1 optional input")
										: t("{n} optional inputs", { n: partition.hidden.length })}
							</button>
						</div>
					)}
				</div>
			)}
			<div className="flex flex-col gap-2.5 p-3">
				<NodeBody node={node} board={board} />
				{!(isSourceMode(mode) && !node.source) && <NodeResult node={node} />}
				<StateLine node={node} notice={notice} fresh={fresh} />
				{!(isSourceMode(mode) && !node.source) && <NextSteps node={node} board={board} />}
				{runnable && (
					<MakeButton
						node={node}
						board={board}
						price={price}
						priceFailed={quote?.price === null}
						hasNoticeAbove={!!notice}
						noticeAboveText={notice?.text}
					/>
				)}
			</div>
		</CardFrame>
	);
});

/** The card's box: layered studio surface, lit while a wire in the hand would land on it, dimmed while it cannot take that wire. */
function CardFrame({ node, selected, dim, running, queued, fresh, mode, children }: { node: BoardNode; selected: boolean; dim: boolean; running: boolean; queued: boolean; fresh: string; mode: string | undefined; children: ReactNode }) {
	const hover = useWireHover((s) => (s.over === node.id ? (s.ok ? "ok" : "no") : null));
	return (
		<div
			className={cn(
				"gz-card-enter bg-card/95 text-card-foreground flex flex-col rounded-2xl border shadow-lg backdrop-blur-md transition-[border-color,box-shadow,opacity]",
				hover === "ok"
					? "border-[var(--gz-ai)] ring-[var(--gz-ai-border)] ring-2 shadow-xl"
					: hover === "no"
						? "border-destructive/70 ring-destructive/35 ring-1"
						: running
							? "border-[var(--gz-ai)] ring-[var(--gz-ai-border)] gz-node-running ring-2"
							: queued
								? "border-[var(--gz-warn-border)] ring-[var(--gz-warn-soft)] ring-2"
								: selected
									? "border-primary/70 ring-primary/50 ring-2 shadow-xl"
									: "border-[var(--gz-panel-edge,var(--border))] hover:border-[var(--gz-input-border-hover,var(--border))]",
				dim && "opacity-40",
			)}
			style={{ width: node.w ?? NODE_W }}
			data-node-card={node.id}
			data-node-kind={node.kind}
			data-node-mode={mode ?? ""}
			data-node-fresh={fresh}
			data-node-running={running ? "" : undefined}
			data-node-queued={queued ? "" : undefined}
			data-wire-dim={dim ? "" : undefined}
			data-wire-over={hover ?? undefined}
		>
			{children}
		</div>
	);
}

/** What this card adds to the board's «Run», quiet in its header (only while «Run» would make it). */
function StepPrice({ nodeId }: { nodeId: string }) {
	const t = useT();
	const q = useCanvasPricing()?.preview?.price.perNode[nodeId];
	const busy = useNodesStore((s) => s.runs[nodeId]?.status === "running" || s.runs[nodeId]?.status === "waiting");
	if (!q || busy || q.cached || !(q.usd > 0)) return null;
	return (
		<span
			className="bg-muted/60 text-muted-foreground shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-medium tabular-nums"
			title={t("What this step adds to «Run»")}
			data-node-step-price={q.usd}
		>
			{q.estimated ? t("up to {price}", { price: usd(q.usd) }) : usd(q.usd)}
		</span>
	);
}
