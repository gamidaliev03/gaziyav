"use client";

// One card for every kind: the header (the kind's icon and name — the grip of the card —, the price this card adds to
// the board's «Run», and ⋯), the source switch, the in-ports with what is wired into them, the kind's own controls, the
// result, the card's state in one line (waiting · making with its percent — the own card's start ring while the card
// starts — · done · out of date · what it needs, pointing at the port that needs a wire), the next steps it offers once
// it has made something, and the one button «Make» with the price of everything it will run. Ports are dots on the
// card's edge in the colour of their type; while a wire is pulled only the ports that take it stay lit, the card under
// the hand lights when it takes the wire, and a card that cannot take it dims.
import { AlertCircleIcon, CheckmarkCircle02Icon, MoreHorizontalIcon, RefreshIcon, StopIcon } from "@hugeicons/core-free-icons";
import { Handle, type NodeProps, Position, useConnection } from "@xyflow/react";
import { memo, type ReactNode, useEffect, useState } from "react";
import { toast } from "sonner";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuShortcut, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { HugeiconsIcon } from "@/components/ui/icon";
import { Segmented } from "@/components/ui/segmented";
import { usd } from "@/fal/models";
import { useEditor } from "@/editor/use-editor";
import { useT } from "@/i18n";
import { OwnStartOr, StartRingCard } from "@/owngpu/components/start-ring";
import { cn } from "@/utils/ui";
import { type Board, type BoardNode, canConnect, edgesInto, freshness, isPicked, MODES, modeOf, type NodeMode, nodeById, OUT_TYPE, portsOf } from "../model";
import { shownBoard, useNodesStore } from "../store";
import { BLOCK_TEXT, type ChainPrice } from "../types";
import { type QuoteSession, useCanvasPricing } from "./canvas-pricing";
import { useWireHover } from "./canvas-state";
import { chainOf, saveChain } from "./my-chains";
import { nodeEngine } from "./engine-slot";
import { copyInit, isRunnable, makeLabel, type Need, NODE_W, needOf, nextSteps, OUT, sayNeed, wireVerdict } from "./flow";
import { KIND_ICON, kindName, MODE_LABEL, TYPE_DOT, TYPE_LABEL } from "./kinds";
import { FIELD, NodeBody } from "./node-body";
import { NodeResult } from "./node-result";

/** The chain's price for the same graph and services as the board preview. */
function useChainPrice(session: QuoteSession | undefined, nodeId: string, on: boolean): ChainPrice | null {
	const [result, setResult] = useState<{ session: QuoteSession; price: ChainPrice }>();
	useEffect(() => {
		const board = session?.board;
		if (!on || !board) return;
		let off = false;
		const timer = window.setTimeout(() => {
			const engine = nodeEngine();
			engine
				.priceOf(engine.plan(board, nodeId, "node"), board, session.quotes)
				.then((price) => { if (!off) setResult({ session, price }); })
				.catch(() => { if (!off) setResult(undefined); });
		}, 350);
		return () => {
			off = true;
			window.clearTimeout(timer);
		};
	}, [session, nodeId, on]);
	return on && result?.session === session ? result?.price ?? null : null;
}

/** A port: a 20 px target (the hand finds it) around a 10 px dot on the card's edge. */
function Port({ type, id, side, lit, dim, title }: { type: "source" | "target"; id: string; side: Position; lit: boolean; dim: boolean; title: string }) {
	return (
		<Handle
			type={type}
			id={id}
			position={side}
			title={title}
			className={cn("!size-5 !min-h-0 !min-w-0 !rounded-full !border-0 !bg-transparent grid cursor-crosshair place-items-center", dim && "opacity-30")}
			data-node-port={id}
			data-port-lit={lit ? "1" : undefined}
		>
			<span className={cn("pointer-events-none size-2.5 rounded-full ring-2 ring-[var(--card)] transition-transform", lit && "ring-primary scale-125")} />
		</Handle>
	);
}

function PortRow({ node, board, port, lit, dim, needed }: { node: BoardNode; board: Board; port: ReturnType<typeof portsOf>["inputs"][number]; lit: boolean; dim: boolean; needed: boolean }) {
	const t = useT();
	const feeders = edgesInto(board, node.id).filter((e) => e.to.port === port.id);
	const names = feeders.map((e) => {
		const from = nodeById(board, e.from.node);
		return from ? from.title || t(kindName(from.kind)) : "";
	});
	return (
		<div className="relative flex h-6 items-center gap-1.5 px-3 text-[11px]" data-node-in={port.id} data-port-needed={needed ? "" : undefined}>
			<Port type="target" id={port.id} side={Position.Left} lit={lit} dim={dim} title={t("This port takes {type}", { type: port.accepts.map((a) => t(TYPE_LABEL[a])).join(" / ") })} />
			<span className={cn("size-1.5 shrink-0 rounded-full", TYPE_DOT[port.accepts[0]])} />
			<span className="text-muted-foreground shrink-0">{t(port.label)}</span>
			<span className={cn("min-w-0 flex-1 truncate text-right", names.length ? "text-foreground" : needed ? "text-destructive" : "text-muted-foreground/60")}>{names.length ? names.join(", ") : port.required ? t("connect") : "—"}</span>
		</div>
	);
}

/** The own card's ring speaks of what it starts for. */
const RING_KIND = { text: "audio", audio: "audio", voice: "audio", picture: "image", video: "video", lipsync: "video", dub: "video" } as const;

/**
 * The card's state in one line: waiting · making (stage and percent; the own card's start ring while the card starts) ·
 * done · out of date · what it needs from the person (in plain words; the port that needs a wire is marked too).
 */
function StateLine({ node, need, fresh }: { node: BoardNode; need: string | null; fresh: "empty" | "fresh" | "stale" }) {
	const t = useT();
	const run = useNodesStore((s) => s.runs[node.id]);
	const busy = run?.status === "running" || run?.status === "waiting";
	if (!busy && run?.status !== "error" && run?.status !== "cancelled") {
		if (need)
			return (
				<p className="text-foreground flex items-start gap-1.5 text-[11px] leading-snug" data-node-need>
					<HugeiconsIcon icon={AlertCircleIcon} className="text-destructive mt-px size-3.5 shrink-0" />
					<span className="min-w-0">{need}</span>
				</p>
			);
		if (fresh === "stale")
			return (
				<p className="text-muted-foreground flex items-center gap-1.5 text-[11px]" data-node-stale title={t("Something it is made from changed. «Run» makes it again.")}>
					<HugeiconsIcon icon={RefreshIcon} className="size-3.5 shrink-0" />
					{t("Out of date")}
				</p>
			);
		if (run?.status === "done" && fresh === "fresh")
			return (
				<p className="text-muted-foreground flex items-center gap-1.5 text-[11px]" data-node-stage="done">
					<HugeiconsIcon icon={CheckmarkCircle02Icon} className="text-primary size-3.5 shrink-0" />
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
		<div className="flex min-w-0 flex-wrap items-center gap-1.5" data-node-next-steps>
			<span className="text-muted-foreground text-[11px]">{t("Next:")}</span>
			{steps.map((s) => (
				<button
					key={`${s.kind}:${s.port}`}
					type="button"
					onClick={() => useNodesStore.getState().addAfter(node.id, s.kind, s.port, s.mode ? { mode: s.mode } : undefined)}
					className={cn(FIELD, "border-input hover:bg-accent flex h-7 min-w-0 items-center gap-1.5 rounded-md border px-2 text-[11px] font-medium transition-colors")}
					data-node-next={s.kind}
					title={t("Add «{kind}» after this, connected", { kind: t(kindName(s.kind)) })}
				>
					<HugeiconsIcon icon={KIND_ICON[s.kind]} className="text-primary size-3.5 shrink-0" />
					<span className="truncate">{t(kindName(s.kind))}</span>
				</button>
			))}
		</div>
	);
}

function RunLine({ nodeId }: { nodeId: string }) {
	const t = useT();
	const run = useNodesStore((s) => s.runs[nodeId]);
	if (!run || run.status === "idle" || run.status === "done") return null;
	if (run.status === "error") {
		return (
			<p className="text-destructive text-[11px] leading-snug select-text" data-node-error>
				{t(run.error ?? "Something went wrong")}
			</p>
		);
	}
	const pct = run.progress !== undefined ? Math.round(run.progress * 100) : null;
	const words = run.status === "waiting" ? t("Waiting its turn") : run.status === "cancelled" ? t(run.stage ?? "Stopped") : `${t(run.stage ?? "Working")}${pct !== null ? ` · ${pct}%` : ""}`;
	return (
		<p className="text-muted-foreground truncate text-[11px] tabular-nums" data-node-stage={run.status}>
			{words}
		</p>
	);
}

function MakeButton({ node, board }: { node: BoardNode; board: Board }) {
	const t = useT();
	const run = useNodesStore((s) => s.runs[node.id]);
	const busy = run?.status === "running" || run?.status === "waiting";
	const canRetry = !!node.job?.id;
	const pricing = useCanvasPricing();
	const price = useChainPrice(pricing?.session, node.id, !busy && !canRetry);
	const recoveringTake = price?.perNode[node.id]?.recovering === true;
	const fresh = freshness(board, node.id);
	// every hook before the busy branch (React error #300: «Создать» made the card render one hook fewer while it ran)
	const held = pricing?.preview?.held[node.id];
	if (busy) {
		const pct = run?.progress !== undefined ? Math.round(run.progress * 100) : 0;
		return (
			<button
				type="button"
				onClick={() => nodeEngine().cancel(node.id)}
				className={cn(FIELD, "bg-muted relative flex h-8 items-center justify-center gap-1.5 overflow-hidden rounded-md text-xs font-medium")}
				data-node-stop
			>
				<span className="bg-primary/25 absolute inset-y-0 left-0 transition-[width] duration-300" style={{ width: `${pct}%` }} />
				<HugeiconsIcon icon={StopIcon} className="relative size-3.5" />
				<span className="relative">{t("Stop")}</span>
			</button>
		);
	}
	const blocking = canRetry ? undefined : price?.blocking;
	const retryPrice = blocking && Object.values(price?.perNode ?? {}).some((quote) => quote.retryable && quote.blocking === blocking);
	// the card's own need is said once, on its state line; here only a reason that lies elsewhere (a card before it)
	const saidAbove = !!blocking && (blocking === held || blocking === BLOCK_TEXT.pick || blocking === BLOCK_TEXT.input);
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
		<div className="flex flex-col gap-1">
			<button
				type="button"
				disabled={!canRetry && (!price || !!blocking)}
				onClick={() => void press()}
				className={cn(FIELD, "bg-primary text-primary-foreground hover:bg-primary/90 disabled:bg-muted disabled:text-muted-foreground h-8 rounded-md px-3 text-xs font-medium transition-colors")}
				data-node-make={!canRetry && !recoveringTake ? "" : undefined}
				data-node-retry={canRetry || recoveringTake ? "" : undefined}
				data-node-price={canRetry ? "" : price?.usd ?? ""}
				data-node-steps={canRetry ? "" : price?.steps ?? ""}
			>
				{canRetry ? t("Retry") : recoveringTake ? t("Recover take") : price ? makeLabel(t, price, fresh) : t("Checking the price…")}
			</button>
			{blocking && !saidAbove && (
				<p className="text-muted-foreground text-[11px] leading-snug" data-node-blocked>
					{t(blocking)}
				</p>
			)}
			{retryPrice && (
				<button type="button" onClick={pricing?.refresh} className={cn(FIELD, "hover:bg-muted h-7 rounded-md border px-2 text-xs")} data-node-retry-price>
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
				className={cn(FIELD, "bg-background h-6 min-w-0 flex-1 rounded px-1 text-xs font-semibold outline-none")}
			/>
		);
	}
	return (
		<span className="min-w-0 flex-1 truncate text-xs font-semibold" onDoubleClick={() => setEditing(true)} data-node-title>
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
			<DropdownMenuContent align="end" className="min-w-40">
				<DropdownMenuItem onSelect={() => duplicateNodes([node.id])} data-node-duplicate>
					{t("Duplicate")}
					<DropdownMenuShortcut>⌘D</DropdownMenuShortcut>
				</DropdownMenuItem>
				{isRunnable(node) && (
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
				<DropdownMenuItem onSelect={() => useNodesStore.getState().removeNodes([node.id])} data-node-delete>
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
	if (!board || !node) return null;
	const ports = portsOf(node);
	const modes = MODES[node.kind];
	const mode = modeOf(node);

	// while a wire is pulled: which of this card's ports take it; the card under the hand lights or says no; a card
	// that cannot take it at all dims
	const from = conn.inProgress ? conn.fromHandle : null;
	const pulling = !!from && from.nodeId !== node.id;
	const takes = pulling && from ? wireVerdict(board, { nodeId: from.nodeId, handleId: from.id ?? null, type: from.type }, node.id).ok : true;
	const need = needOf(board, node.id);
	const inLit = (portId: string) => !!from && from.type === "source" && pulling && canConnect(board, { node: from.nodeId, port: from.id ?? OUT }, { node: node.id, port: portId }).ok;
	const outLit = !!from && from.type === "target" && pulling && canConnect(board, { node: node.id, port: OUT }, { node: from.nodeId, port: from.id ?? "" }).ok;
	const picked = isPicked(node) || mode === "timeline" || mode === "typed";
	const outType = OUT_TYPE[node.kind];
	const fresh = freshness(board, node.id);

	return (
		<CardFrame node={node} selected={!!selected} dim={pulling && !takes} fresh={fresh} mode={mode}>
			{/* the header is the card's grip */}
			<div className="gz-node-grip relative flex h-9 cursor-grab items-center gap-1.5 border-b pr-6 pl-2.5 active:cursor-grabbing">
				<span className="bg-primary/15 text-primary grid size-5 shrink-0 place-items-center rounded">
					<HugeiconsIcon icon={KIND_ICON[node.kind]} className="size-3" />
				</span>
				<Title node={node} />
				<StepPrice nodeId={node.id} />
				<CardMenu node={node} />
				<span className="absolute top-1/2 right-0 h-0 w-0">
					<Port type="source" id={OUT} side={Position.Right} lit={outLit} dim={!!from && pulling && from.type === "target" && !outLit} title={t("Out: {type}", { type: t(TYPE_LABEL[outType]) })} />
				</span>
			</div>
			{modes.length > 1 && (
				<div className="@container/source px-2.5 pt-2">
					<Segmented<NodeMode>
						multiline
						aria-label={t("Source")}
						value={mode as NodeMode}
						onValueChange={(m) => useNodesStore.getState().setMode(node.id, m)}
						className={cn(FIELD, "grid w-full grid-flow-col auto-cols-fr @max-[17.5rem]/source:grid-flow-row @max-[17.5rem]/source:grid-cols-2 [&>button]:px-1")}
						items={modes.map((m) => ({ value: m, label: t(MODE_LABEL[m].short), title: t(MODE_LABEL[m].long) }))}
						itemProps={(m) => ({ "data-node-mode-pick": m })}
					/>
				</div>
			)}
			{ports.inputs.length > 0 && (
				<div className="flex flex-col pt-1.5">
					{ports.inputs.map((p) => (
						<PortRow key={p.id} node={node} board={board} port={p} lit={inLit(p.id)} dim={!!from && pulling && from.type === "source" && !inLit(p.id)} needed={need?.port === p.id} />
					))}
				</div>
			)}
			<div className="flex flex-col gap-2 p-2.5">
				<NodeBody node={node} board={board} />
				<NodeResult node={node} />
				<CardState node={node} need={need} fresh={fresh} />
				<NextSteps node={node} board={board} />
				{!picked && isRunnable(node) && <MakeButton node={node} board={board} />}
			</div>
		</CardFrame>
	);
});

/** The card's box: lit while a wire in the hand would land on it, dimmed while it cannot take that wire. */
function CardFrame({ node, selected, dim, fresh, mode, children }: { node: BoardNode; selected: boolean; dim: boolean; fresh: string; mode: string | undefined; children: ReactNode }) {
	const hover = useWireHover((s) => (s.over === node.id ? (s.ok ? "ok" : "no") : null));
	return (
		<div
			className={cn(
				"bg-card text-card-foreground flex flex-col rounded-xl border shadow-[var(--pc-card-shadow)] transition-[border-color,box-shadow,opacity]",
				hover === "ok" ? "border-primary ring-primary/40 ring-2" : hover === "no" ? "border-destructive/60" : selected ? "border-primary/70" : "border-border",
				dim && "opacity-45",
			)}
			style={{ width: node.w ?? NODE_W }}
			data-node-card={node.id}
			data-node-kind={node.kind}
			data-node-mode={mode ?? ""}
			data-node-fresh={fresh}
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
		<span className="text-muted-foreground shrink-0 text-[11px] tabular-nums" title={t("What this step adds to «Run»")} data-node-step-price={q.usd}>
			{q.estimated ? t("up to {price}", { price: usd(q.usd) }) : usd(q.usd)}
		</span>
	);
}

/** The state line, with the need in words: the pick or wire it lacks (flow.ts needOf), else the runner's own reason. */
function CardState({ node, need, fresh }: { node: BoardNode; need: Need | undefined; fresh: "empty" | "fresh" | "stale" }) {
	const t = useT();
	const held = useCanvasPricing()?.preview?.held[node.id];
	// one truth with Media: a pick or a result whose Media item was removed is said on the card (undo brings it back)
	const pickId = node.source?.from === "media" ? node.source.id : node.source?.from === "clip" ? node.source.mediaId : undefined;
	const gone = useEditor((e) => {
		const has = (id: string | undefined) => !id || e.media.getAssets().some((a) => a.id === id);
		return !has(pickId) ? "pick" : !has(node.output?.mediaId) ? "result" : null;
	}, ["media"]);
	const goneName = gone === "pick" ? (node.source?.from === "clip" ? node.source.name : "") : (node.output?.name ?? "");
	const text =
		gone === "pick"
			? t("«{name}» is no longer in Media: pick another, or undo its removal", { name: goneName || t("The item") })
			: gone === "result"
				? t("«{name}» was removed from Media: «Run» makes it again, or undo its removal", { name: goneName || t("The result") })
				: need
					? sayNeed(t, need)
					: held
						? t(held)
						: null;
	return <StateLine node={node} need={text} fresh={fresh} />;
}
