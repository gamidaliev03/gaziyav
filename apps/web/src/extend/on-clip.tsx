"use client";

// Extend clip on the timeline clip itself (one line in timeline/components/timeline-element.tsx): the small window at
// the clip while it is open, and the job's card on the clip while the piece is being made.
import { DEFAULT_GENERATION_BACKEND } from "@/ai/generation-backend";
import { Cancel01Icon } from "@hugeicons/core-free-icons";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { bindAction } from "@/actions/registry";
import { usePoint } from "@/cloud/client";
import { Button } from "@/components/ui/button";
import { HugeiconsIcon } from "@/components/ui/icon";
import {
	Select,
	SelectContent,
	SelectGroup,
	SelectItem,
	SelectLabel,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { useEditor } from "@/editor/use-editor";
import { usd } from "@/fal/models";
import { useT } from "@/i18n";
import { modalParam } from "@/modal/models";
import { cn } from "@/utils/ui";
import type { ExtendJoin } from "./place";
import { ClipToolOn, useClipTool } from "./clip-tools";
import { TextTranslateOn, useTextTranslate } from "@/complete/translate-text";
import {
	type ClipRef,
	dismissExtend,
	type ExtendModel,
	findClip,
	hasTail,
	loadExtendModels,
	openExtend,
	pointOf,
	quoteExtend,
	startExtend,
	startLength,
	stopExtend,
	tailSecondsOf,
	useExtend,
} from "./run";

// ⌘K «Extend clip» and any key bound to it: the window at the selected clip (or the one under the playhead)
bindAction("extend-clip", () => openExtend());

export function ExtendOnClip({
	trackId,
	elementId,
}: {
	trackId: string;
	elementId: string;
}) {
	const projectId = useEditor((e) => e.project.getActiveOrNull()?.metadata.id, ["project"]);
	const sceneId = useEditor((e) => e.scenes.getActiveSceneOrNull()?.id, ["scenes"]);
	const run = useExtend(
		(s) => s.runs.find((r) => r.projectId === projectId && r.sceneId === sceneId && r.ref.trackId === trackId && r.ref.elementId === elementId) ?? null,
	);
	return run ? <ExtendCard jobId={run.jobId} state={run.state} error={run.error} model={run.model} /> : null;
}

/** Keep tool inputs and requests alive while the clip switches renderers or scrolls out of view. */
export function TimelineClipToolWindows() {
	const extend = useExtend((s) => s.open);
	const tool = useClipTool((s) => s.open);
	const text = useTextTranslate((s) => s.open);
	const scope = useEditor((editor) => JSON.stringify([editor.project.getActiveOrNull()?.metadata.id, editor.scenes.getActiveSceneOrNull()?.id]), ["project", "scenes"]);
	useLayoutEffect(() => () => {
		useExtend.getState().setOpen(null);
		useClipTool.setState({ open: null });
		useTextTranslate.setState({ open: null });
	}, [scope]);
	return (
		<>
			{extend && <ExtendPopover key={extend.elementId} clip={extend} />}
			{tool && <ClipToolOn key={tool.elementId} trackId={tool.trackId} elementId={tool.elementId} />}
			{text && <TextTranslateOn key={text.elementId} trackId={text.trackId} elementId={text.elementId} />}
		</>
	);
}

/** The job on the clip: the model, its percent (or Queued), Stop; a refusal stays as one line until dismissed. */
function ExtendCard({
	jobId,
	state,
	error,
	model,
}: {
	jobId: string;
	state: "running" | "landing" | "failed";
	error?: string;
	model: string;
}) {
	const t = useT();
	const job = usePoint((s) => s.jobs.find((j) => j.id === jobId) ?? null);
	const failed = state === "failed";
	return (
		<div
			data-extend-card={state}
			title={failed ? error : model}
			className={cn(
				"pointer-events-auto absolute top-[16px] right-1 z-[5] flex h-6 max-w-[calc(100%-8px)] items-center gap-1 rounded-md pr-0 pl-1.5 text-[11px] leading-4 shadow-sm",
				failed ? "bg-destructive/90 text-white" : "bg-black/70 text-white",
			)}
			onPointerDown={(e) => e.stopPropagation()}
			onMouseDown={(e) => e.stopPropagation()}
			onClick={(e) => e.stopPropagation()}
			onDoubleClick={(e) => e.stopPropagation()}
		>
			{!failed && <Spinner className="size-2.5 shrink-0" />}
			<span className="min-w-0 truncate">{failed ? error : model}</span>
			{!failed && (
				<span className="shrink-0 tabular-nums" data-extend-progress>
					{state === "landing"
						? "100%"
						: !job || job.state === "queued"
							? t("Queued")
							: `${job.progress}%`}
				</span>
			)}
			<button
				type="button"
				aria-label={failed ? t("Dismiss") : t("Stop")}
				data-extend-stop
				title={failed ? t("Dismiss") : t("Stop")}
				className="grid size-6 shrink-0 place-items-center rounded-md opacity-80 hover:bg-white/15 hover:opacity-100"
				onClick={() => (failed ? dismissExtend(jobId) : stopExtend(jobId))}
			>
				<HugeiconsIcon icon={Cancel01Icon} className="size-3" />
			</button>
		</div>
	);
}

const WIDTH = 320;

/** Where the window stands: over the clip at the playhead (below it when there is no room above), inside the window. */
export function useAnchor(elementId: string) {
	const [pos, setPos] = useState<{
		left: number;
		top?: number;
		bottom?: number;
	} | null>(null);
	useLayoutEffect(() => {
		const node = document.querySelector<HTMLElement>(
			`[data-timeline-element-id="${elementId}"]`,
		);
		const r = node?.getBoundingClientRect();
		if (!r) {
			setPos({ left: Math.max(8, (window.innerWidth - WIDTH) / 2), bottom: 72 });
			return;
		}
		const head = document
			.querySelector<HTMLElement>("[data-timeline-playhead], [data-playhead]")
			?.getBoundingClientRect();
		const x =
			head && head.left >= r.left && head.left <= r.right
				? head.left
				: r.left + Math.min(r.width / 2, 60);
		const left = Math.max(
			8,
			Math.min(window.innerWidth - WIDTH - 8, x - WIDTH / 2),
		);
		setPos(
			r.top > 340
				? { left, bottom: window.innerHeight - r.top + 6 }
				: { left, top: r.bottom + 6 },
		);
	}, [elementId]);
	return pos;
}

function ExtendPopover({ clip }: { clip: ClipRef }) {
	const t = useT();
	const box = useRef<HTMLDivElement>(null);
	const pos = useAnchor(clip.elementId);
	const remembered = useExtend.getState();
	const element = findClip(clip);
	const withTail = hasTail(element);
	const backend = usePoint((state) => state.status?.backend ?? DEFAULT_GENERATION_BACKEND);
	const [loaded, setModels] = useState<{ backend: typeof backend; withTail: boolean; rows: ExtendModel[] } | null>(null);
	const models = loaded?.backend === backend && loaded.withTail === withTail ? loaded.rows : null;
	const [loadError, setLoadError] = useState<string | null>(null);
	const [modelId, setModelId] = useState<string | undefined>(remembered.model);
	const [seconds, setSeconds] = useState<number | undefined>(
		remembered.seconds,
	);
	const [join, setJoin] = useState<ExtendJoin>(remembered.join);
	const [prompt, setPrompt] = useState("");
	const [priceState, setPrice] = useState<{ key: string; cost: number; exact: boolean } | null>(null);
	const [busy, setBusy] = useState(false);
	const [problem, setProblem] = useState<string | null>(null);
	const [quoteProblem, setQuoteProblem] = useState<string | null>(null);
	const submission = useRef<AbortController | null>(null);
	const close = () => useExtend.getState().setOpen(null);
	useEffect(() => () => submission.current?.abort(), []);

	useEffect(() => {
		let live = true;
		setLoadError(null);
		loadExtendModels(withTail, backend)
			.then((rows) => live && setModels({ rows, backend, withTail }))
			.catch((e) => live && setLoadError((e as Error).message));
		return () => {
			live = false;
		};
	}, [withTail, backend]);

	const model = models?.find((m) => m.id === modelId) ?? models?.[0] ?? null;
	const lengths = model?.lengths ?? [];
	const length = model
		? seconds !== undefined && lengths.includes(seconds)
			? seconds
			: startLength(lengths)
		: undefined;
	const tail =
		element && model?.continues
			? tailSecondsOf(element, pointOf(element).frameAt)
			: 0;

	const quoteKey = JSON.stringify([backend, model?.id, prompt, length, tail]);
	const price = priceState?.key === quoteKey ? priceState : null;
	// the price of exactly this request (asked again after a pause in typing)
	useEffect(() => {
		setPrice(null);
		setQuoteProblem(null);
		if (!model || length === undefined || !prompt.trim()) return;
		let live = true;
		const timer = window.setTimeout(() => {
			quoteExtend(model, prompt, length, tail)
				.then((p) => live && setPrice({ key: quoteKey, ...p }))
				.catch((error) => live && setQuoteProblem((error as Error).message));
		}, 450);
		return () => {
			live = false;
			window.clearTimeout(timer);
		};
	}, [model, length, tail, prompt, quoteKey]);

	// Esc closes; a press outside closes (a list of this window, drawn elsewhere, is inside it)
	useEffect(() => {
		const down = (e: PointerEvent) => {
			const el = e.target as HTMLElement | null;
			if (
				!el ||
				box.current?.contains(el) ||
				el.closest("[data-radix-popper-content-wrapper], [role=listbox]")
			)
				return;
			close();
		};
		const key = (e: KeyboardEvent) => {
			// an open list of the window closes first (its own Esc)
			if (e.key === "Escape" && !document.querySelector("[role=listbox]")) {
				e.stopPropagation();
				close();
			}
		};
		window.addEventListener("pointerdown", down, true);
		window.addEventListener("keydown", key, true);
		return () => {
			window.removeEventListener("pointerdown", down, true);
			window.removeEventListener("keydown", key, true);
		};
	}, []);

	const go = async () => {
		if (!model || length === undefined || submission.current || !price) return;
		if (!prompt.trim()) {
			setProblem(t("Write what happens next."));
			return;
		}
		setBusy(true);
		setProblem(null);
		const controller = new AbortController();
		submission.current = controller;
		try {
			await startExtend({
				ref: clip, model, prompt, seconds: length, join, allowed: price.cost, signal: controller.signal,
				onQuoteChanged: (cost) => setPrice({ key: quoteKey, cost, exact: true }),
			});
			submission.current = null;
			close();
		} catch (e) {
			if (!controller.signal.aborted) setProblem((e as Error).message);
		} finally {
			submission.current = null;
			setBusy(false);
		}
	};

	if (!pos || typeof document === "undefined") return null;
	const label =
		!price || !(price.cost > 0)
			? t("Extend clip")
			: price.exact
				? t("Extend · {price}", { price: usd(price.cost) })
				: t("Extend · from {price}", { price: usd(price.cost) });
	const continuing = models?.filter((m) => m.continues) ?? [];
	const fromFrame = models?.filter((m) => !m.continues) ?? [];
	const row = (m: ExtendModel) => (
		<SelectItem
			key={m.id}
			value={m.id}
			className="text-xs"
			data-extend-model={m.id}
			data-model-usd={m.usd ?? ""}
			data-extend-continues={m.continues ? "1" : "0"}
		>
			{m.title}{" "}
			<span className="text-muted-foreground ml-1">
				{[m.maker, m.usd && !String(m.id).startsWith("own/") ? t("{price}/s", { price: usd(m.usd) }) : ""]
					.filter(Boolean)
					.join(" · ")}
			</span>
		</SelectItem>
	);

	return createPortal(
		<div
			ref={box}
			role="dialog"
			aria-label={t("Extend clip")}
			data-extend-popover={clip.elementId}
			className="bg-popover text-popover-foreground fixed z-[290] flex flex-col gap-1.5 rounded-md border p-2 shadow-xl"
			style={{
				width: WIDTH,
				left: pos.left,
				...(pos.top !== undefined ? { top: pos.top } : { bottom: pos.bottom }),
			}}
			// a portal still passes React's events up to the clip: none of them may pick up, select or open the clip
			onPointerDown={(e) => e.stopPropagation()}
			onMouseDown={(e) => e.stopPropagation()}
			onClick={(e) => e.stopPropagation()}
			onDoubleClick={(e) => e.stopPropagation()}
			onContextMenu={(e) => e.stopPropagation()}
			onKeyDown={(e) => {
				if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) void go();
				e.stopPropagation();
			}}
		>
			<Textarea
				autoFocus
				value={prompt}
				onChange={(e) => setPrompt(e.target.value)}
				placeholder={t("What happens next")}
				className="min-h-14 resize-none text-xs"
				maxLength={modalParam("prompt").max_length ?? 4000}
				data-extend-field="prompt"
			/>
			<Select
				value={model?.id ?? ""}
				onValueChange={(v) => setModelId(v)}
				disabled={!models?.length}
			>
				<SelectTrigger
					className="h-7 w-full text-xs"
					data-extend-field="model"
				>
					<SelectValue
						placeholder={loadError ?? (models ? t("No models") : "…")}
					>
						{model?.title}
					</SelectValue>
				</SelectTrigger>
				<SelectContent>
					{continuing.length > 0 && fromFrame.length > 0 ? (
						<>
							<SelectGroup>
								<SelectLabel className="text-muted-foreground text-[10px]">
									{t("Continues the clip")}
								</SelectLabel>
								{continuing.map(row)}
							</SelectGroup>
							<SelectGroup>
								<SelectLabel className="text-muted-foreground text-[10px]">
									{t("From the frame")}
								</SelectLabel>
								{fromFrame.map(row)}
							</SelectGroup>
						</>
					) : (
						(models ?? []).map(row)
					)}
				</SelectContent>
			</Select>
			{/* the model's maker and price whole, on their own line (in the trigger they were cut: «$0.002…») */}
			{model && (
				<span className="text-muted-foreground -mt-0.5 truncate px-0.5 text-[11px] tabular-nums" data-extend-model-line>
					{[model.maker, model.usd && !String(model.id).startsWith("own/") ? t("{price}/s", { price: usd(model.usd) }) : ""].filter(Boolean).join(" · ")}
				</span>
			)}
			<div className="flex items-center gap-1.5">
				<Select
					value={length !== undefined ? String(length) : ""}
					onValueChange={(v) => setSeconds(Number(v))}
					disabled={lengths.length < 2}
				>
					<SelectTrigger
						className="h-7 w-[72px] shrink-0 text-xs"
						data-extend-field="length"
						aria-label={t("Clip length")}
					>
						<SelectValue />
					</SelectTrigger>
					<SelectContent>
						{lengths.map((s) => (
							<SelectItem
								key={s}
								value={String(s)}
								className="text-xs"
								data-extend-length={s}
							>
								{t("{s} s", { s })}
							</SelectItem>
						))}
					</SelectContent>
				</Select>
				<div
					role="radiogroup"
					aria-label={t("How it joins")}
					className="bg-muted grid min-w-0 flex-1 grid-cols-2 gap-0.5 rounded-md p-0.5"
				>
					{(["push", "top"] as const).map((j) => (
						<button
							key={j}
							type="button"
							role="radio"
							aria-checked={join === j}
							data-extend-join={j}
							title={t(
								j === "push"
									? "The piece goes after the playhead; the clips after it move on"
									: "The piece lies on a track above from the playhead; nothing moves",
							)}
							onClick={() => setJoin(j)}
							className={cn(
								"h-6 min-w-0 truncate rounded-[5px] px-1 text-[11px] font-medium transition-colors",
								join === j
									? "bg-background text-foreground shadow-sm"
									: "text-foreground/65 hover:text-foreground",
							)}
						>
							{t(j === "push" ? "Push the rest" : "On top")}
						</button>
					))}
				</div>
			</div>
			{(problem || quoteProblem) && (
				<p
					className="text-destructive text-[11px] leading-snug"
					data-extend-error
				>
					{problem || quoteProblem}
				</p>
			)}
			<Button
				size="sm"
				className="h-7 w-full text-xs"
				disabled={!model || busy || !price}
				onClick={() => void go()}
				data-extend-run
				data-extend-price={price?.cost ?? ""}
			>
				{busy ? <Spinner className="size-3" /> : label}
			</Button>
		</div>,
		document.body,
	);
}
