"use client";

// Floating support-chat-style AI Editor widget ("ИИ-монтажёр") — freely draggable in both collapsed and expanded states,
// and smartly positioned clear of the Vertical mode player bar and timeline VU meter by default.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import {
	AiChat02Icon,
	ArrowExpand01Icon,
	ArrowShrink02Icon,
	Cancel01Icon,
	Delete02Icon,
	SentIcon,
	Settings01Icon,
	SparklesIcon,
	UndoIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@/components/ui/icon";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { type LayoutId, usePanelStore } from "@/editor/panel-store";
import { useLang } from "@/i18n";
import { openSettings } from "@/settings/settings-store";
import { cn } from "@/utils/ui";
import { BROWSER_LLM_MODELS, onKeyChange, readBrowserLlm, readKey, saveBrowserLlm } from "@/web/lipsync/key";
import { KeyPanel } from "@/web/lipsync/key-panel";
import { runBrowserChatTurn, undoLastBrowserChatEdit } from "./browser-agent";
import { type FloatingPoint, type ToolTrace, useBrowserChat } from "./store";

const EDGE_MARGIN = 10;
const TOP_SAFE = 48;
const DRAG_THRESHOLD_PX = 4;

function clampPoint(x: number, y: number, w: number, h: number, topMin = EDGE_MARGIN): FloatingPoint {
	const vw = typeof window !== "undefined" ? window.innerWidth : 1280;
	const vh = typeof window !== "undefined" ? window.innerHeight : 800;
	const maxX = Math.max(EDGE_MARGIN, vw - w - EDGE_MARGIN);
	const maxY = Math.max(topMin, vh - h - EDGE_MARGIN);
	return {
		x: Math.min(Math.max(EDGE_MARGIN, x), maxX),
		y: Math.min(Math.max(topMin, y), maxY),
	};
}

/**
 * Default non-overlapping anchor:
 * - In Vertical layout, the full-height player & its bottom transport bar occupy the right column (~27%):
 *   anchor cleanly at the bottom-right of the timeline column (to the left of the player and timeline VU meter).
 * - In Default / Media / Attributes layouts, clear the timeline's right VU meter (44px) and bottom edge (22px).
 */
function defaultAnchor(w: number, h: number, layout: LayoutId, isPanel: boolean): FloatingPoint {
	const vw = typeof window !== "undefined" ? window.innerWidth : 1280;
	const vh = typeof window !== "undefined" ? window.innerHeight : 800;
	const topMin = isPanel ? TOP_SAFE : EDGE_MARGIN;
	if (layout === "vertical") {
		const playerEl = typeof document !== "undefined" ? document.querySelector<HTMLElement>('[data-panel-id="player"]') : null;
		const timelineEl = typeof document !== "undefined" ? document.querySelector<HTMLElement>('[data-panel-id="timeline"]') : null;
		const rightEdge = timelineEl
			? timelineEl.getBoundingClientRect().right
			: playerEl
				? playerEl.getBoundingClientRect().left
				: vw * 0.73;
		const x = rightEdge - w - 44;
		const y = vh - h - 22;
		return clampPoint(x, y, w, h, topMin);
	}
	const x = vw - w - (isPanel ? 18 : 46);
	const y = vh - h - (isPanel ? 18 : 22);
	return clampPoint(x, y, w, h, topMin);
}

function DragGripIcon({ className }: { className?: string }) {
	return (
		<svg viewBox="0 0 8 14" fill="currentColor" aria-hidden="true" className={className}>
			<circle cx="2" cy="2.5" r="1.1" />
			<circle cx="6" cy="2.5" r="1.1" />
			<circle cx="2" cy="7" r="1.1" />
			<circle cx="6" cy="7" r="1.1" />
			<circle cx="2" cy="11.5" r="1.1" />
			<circle cx="6" cy="11.5" r="1.1" />
		</svg>
	);
}

const STARTERS_RU = [
	"Добавь стильный титр в начале ролика на 3 секунды",
	"Настрой автоцвет и добавь плавный переход на стыке",
	"Сделай динамичнее: лёгкий наезд камеры и звук перехода",
	"Напиши короткий цепляющий сценарий и промпт для ИИ-кадра",
];

const STARTERS_EN = [
	"Add a bold 3-second opening title at the start",
	"Apply Auto Color and add a smooth transition at the cut",
	"Make it more dynamic with a subtle push-in and transition sound",
	"Write a punchy short script and an AI shot prompt",
];

export function BrowserAiChat() {
	const code = useLang((s) => s.code);
	const ru = code !== "en";
	const lang = ru ? "ru" : "en";

	const open = useBrowserChat((s) => s.open);
	const wide = useBrowserChat((s) => s.wide);
	const busy = useBrowserChat((s) => s.busy);
	const status = useBrowserChat((s) => s.status);
	const calloutDismissed = useBrowserChat((s) => s.calloutDismissed);
	const messages = useBrowserChat((s) => s.messages);
	const fabPos = useBrowserChat((s) => s.fabPos);
	const panelPos = useBrowserChat((s) => s.panelPos);
	const layout = usePanelStore((s) => s.layout);
	const panelSizes = usePanelStore((s) => s.sizes);

	const hasKey = useSyncExternalStore(onKeyChange, () => Boolean(readKey()), () => false);
	const llmModel = useSyncExternalStore(onKeyChange, () => readBrowserLlm(), () => BROWSER_LLM_MODELS[0].id);

	const [input, setInput] = useState("");
	const [liveTraces, setLiveTraces] = useState<ToolTrace[]>([]);
	const [dragging, setDragging] = useState(false);
	const [livePos, setLivePos] = useState<FloatingPoint | null>(null);
	const [autoPos, setAutoPos] = useState<FloatingPoint | null>(null);
	const abortRef = useRef<AbortController | null>(null);
	const scrollRef = useRef<HTMLDivElement>(null);
	const inputRef = useRef<HTMLTextAreaElement>(null);
	const fabRef = useRef<HTMLDivElement>(null);
	const panelRef = useRef<HTMLElement>(null);
	const dragRef = useRef<{
		mode: "fab" | "panel";
		pointerId: number;
		startX: number;
		startY: number;
		originX: number;
		originY: number;
		width: number;
		height: number;
		moved: boolean;
		lastX: number;
		lastY: number;
	} | null>(null);
	const suppressClickRef = useRef(false);

	// Recompute non-overlapping anchor / clamp saved coordinates on mount, open toggle, layout switch, wide toggle, or viewport resize
	const syncPosition = useCallback(() => {
		if (typeof window === "undefined") return;
		const el = open ? panelRef.current : fabRef.current;
		const rect = el?.getBoundingClientRect();
		const fallbackW = open ? (wide ? Math.min(560, window.innerWidth - 32) : Math.min(420, window.innerWidth - 32)) : 168;
		const fallbackH = open ? Math.min(580, Math.round(window.innerHeight * 0.78)) : 44;
		const w = rect && rect.width > 0 ? rect.width : fallbackW;
		const h = rect && rect.height > 0 ? rect.height : fallbackH;
		const saved = open ? useBrowserChat.getState().panelPos : useBrowserChat.getState().fabPos;
		if (saved) {
			setAutoPos(clampPoint(saved.x, saved.y, w, h, open ? TOP_SAFE : EDGE_MARGIN));
		} else {
			setAutoPos(defaultAnchor(w, h, usePanelStore.getState().layout, open));
		}
	}, [open, wide]);

	useLayoutEffect(() => {
		syncPosition();
		// Re-measure one frame later once panel layout/splitters settle (e.g. switching to Vertical mode)
		const raf = requestAnimationFrame(syncPosition);
		return () => cancelAnimationFrame(raf);
	}, [syncPosition, layout, panelSizes, fabPos, panelPos]);

	useEffect(() => {
		const onResize = () => syncPosition();
		window.addEventListener("resize", onResize);
		return () => window.removeEventListener("resize", onResize);
	}, [syncPosition]);

	const beginDrag = (mode: "fab" | "panel", e: React.PointerEvent<HTMLElement>) => {
		if (e.button !== 0) return;
		if (mode === "panel" && (e.target as HTMLElement | null)?.closest("button, input, select, textarea, a, [role='combobox'], [data-no-drag]")) {
			return;
		}
		const targetEl = mode === "panel" ? panelRef.current : fabRef.current;
		if (!targetEl) return;
		const rect = targetEl.getBoundingClientRect();
		dragRef.current = {
			mode,
			pointerId: e.pointerId,
			startX: e.clientX,
			startY: e.clientY,
			originX: rect.left,
			originY: rect.top,
			width: rect.width,
			height: rect.height,
			moved: false,
			lastX: rect.left,
			lastY: rect.top,
		};
		try {
			e.currentTarget.setPointerCapture(e.pointerId);
		} catch {}
	};

	const moveDrag = (e: React.PointerEvent<HTMLElement>) => {
		const d = dragRef.current;
		if (!d || d.pointerId !== e.pointerId) return;
		const dx = e.clientX - d.startX;
		const dy = e.clientY - d.startY;
		if (!d.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
		if (!d.moved) {
			d.moved = true;
			setDragging(true);
		}
		const next = clampPoint(d.originX + dx, d.originY + dy, d.width, d.height, EDGE_MARGIN);
		d.lastX = next.x;
		d.lastY = next.y;
		setLivePos(next);
	};

	const endDrag = (e: React.PointerEvent<HTMLElement>) => {
		const d = dragRef.current;
		if (!d || d.pointerId !== e.pointerId) return;
		dragRef.current = null;
		try {
			if (e.currentTarget.hasPointerCapture(e.pointerId)) {
				e.currentTarget.releasePointerCapture(e.pointerId);
			}
		} catch {}
		if (d.moved) {
			suppressClickRef.current = true;
			const finalPos = { x: d.lastX, y: d.lastY };
			if (d.mode === "panel") useBrowserChat.getState().setPanelPos(finalPos);
			else useBrowserChat.getState().setFabPos(finalPos);
			setAutoPos(finalPos);
			setLivePos(null);
			setDragging(false);
			requestAnimationFrame(() => {
				suppressClickRef.current = false;
			});
		}
	};

	const effectivePos = livePos ?? autoPos;
	const viewportW = typeof window !== "undefined" ? window.innerWidth : 1280;
	const calloutBelow = (effectivePos?.y ?? 400) < 140;
	const calloutAlignLeft = (effectivePos?.x ?? 800) < viewportW / 2;

	// Global shortcut ⌃⌘K (Ctrl+Meta+K) toggles the floating AI Editor chat cleanly
	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			if (e.ctrlKey && e.metaKey && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "k") {
				e.preventDefault();
				useBrowserChat.getState().toggle();
			} else if (e.key === "Escape" && useBrowserChat.getState().open) {
				if (document.querySelector("[role=listbox], [role=dialog]")) return;
				useBrowserChat.getState().setOpen(false);
			}
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, []);

	useEffect(() => {
		if (open) {
			requestAnimationFrame(() => {
				scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
				if (hasKey) inputRef.current?.focus();
			});
		}
	}, [open, messages.length, liveTraces.length, hasKey]);

	const send = async (textOverride?: string) => {
		const text = (textOverride ?? input).trim();
		if (!text || busy) return;
		if (!hasKey) {
			toast(ru ? "Подключите ключ WaveSpeed, чтобы запустить ИИ-монтажёра" : "Connect your WaveSpeed API key to use the AI Editor");
			return;
		}
		const chat = useBrowserChat.getState();
		const history = chat.messages.slice();
		setInput("");
		setLiveTraces([]);
		chat.addMessage({ role: "user", content: text });
		chat.setBusy(true, ru ? "Читаю таймлайн…" : "Reading timeline…");

		const ctl = new AbortController();
		abortRef.current = ctl;
		try {
			const result = await runBrowserChatTurn({
				history,
				userText: text,
				lang,
				signal: ctl.signal,
				onStatus: (st) => useBrowserChat.getState().setBusy(true, st),
				onTrace: (trace) => setLiveTraces((prev) => [...prev, trace]),
			});
			useBrowserChat.getState().addMessage({
				role: "assistant",
				content: result.reply,
				traces: result.traces,
				mutated: result.mutated,
			});
		} catch (error) {
			const aborted = (error as Error)?.name === "AbortError";
			useBrowserChat.getState().addMessage({
				role: "assistant",
				content: aborted
					? ru
						? "Остановлено."
						: "Stopped."
					: (error as Error)?.message || (ru ? "Не удалось выполнить запрос. Попробуйте ещё раз." : "Request failed. Please try again."),
				error: !aborted,
			});
		} finally {
			if (abortRef.current === ctl) abortRef.current = null;
			setLiveTraces([]);
			useBrowserChat.getState().setBusy(false, "");
		}
	};

	const stop = () => {
		abortRef.current?.abort();
	};

	const starters = ru ? STARTERS_RU : STARTERS_EN;

	if (!open) {
		return (
			<div
				ref={fabRef}
				style={effectivePos ? { left: effectivePos.x, top: effectivePos.y } : { right: 46, bottom: 22 }}
				className="fixed z-50"
				data-floating-ai-chat
			>
				{!calloutDismissed && !dragging && (
					<div
						className={cn(
							"pointer-events-auto absolute flex w-[248px] items-start gap-2 rounded-xl border border-[var(--gz-ai-border)] bg-[var(--gz-s1)]/95 px-3 py-2 text-[11.5px] leading-snug text-foreground shadow-lg backdrop-blur-md",
							calloutBelow ? "top-full mt-2" : "bottom-full mb-2",
							calloutAlignLeft ? "left-0" : "right-0",
						)}
						data-floating-ai-callout
					>
						<span className="min-w-0 flex-1">
							{ru
								? "Нужны правки, титры или эффекты? Откройте ИИ-монтажёра — кнопку можно перетащить."
								: "Need edits, titles or effects? Open AI Editor — you can drag this button anywhere."}
						</span>
						<button
							type="button"
							aria-label={ru ? "Скрыть подсказку" : "Dismiss tip"}
							onClick={() => useBrowserChat.getState().dismissCallout()}
							className="text-muted-foreground hover:text-foreground -mt-0.5 -mr-1 rounded p-0.5 transition-colors"
						>
							<HugeiconsIcon icon={Cancel01Icon} className="size-3" />
						</button>
					</div>
				)}
				<button
					type="button"
					onPointerDown={(e) => beginDrag("fab", e)}
					onPointerMove={moveDrag}
					onPointerUp={endDrag}
					onPointerCancel={endDrag}
					onClick={() => {
						if (suppressClickRef.current) return;
						useBrowserChat.getState().setOpen(true);
					}}
					data-floating-ai-chat-trigger
					aria-label={ru ? "Открыть или перетащить чат ИИ-монтажёра" : "Open or drag AI Editor chat"}
					title={ru ? "ИИ-монтажёр (⌃⌘K) · можно перетаскивать" : "AI Editor (⌃⌘K) · drag to move"}
					className={cn(
						"pointer-events-auto group focus-visible:ring-ring flex h-11 touch-none select-none items-center gap-2 rounded-full border border-[var(--gz-ai-border)] bg-[var(--gz-s1)]/95 pr-4 pl-2 text-[13px] font-semibold text-foreground shadow-[0_10px_30px_rgba(0,0,0,0.38)] backdrop-blur-md transition-[border-color,background-color,box-shadow] duration-150 hover:border-[var(--gz-ai)] hover:bg-[var(--gz-s2)] focus-visible:ring-2 outline-none",
						dragging ? "cursor-grabbing shadow-[0_16px_42px_rgba(0,0,0,0.55)] ring-1 ring-[var(--gz-ai)]" : "cursor-grab",
					)}
				>
					<DragGripIcon className="text-muted-foreground/60 group-hover:text-muted-foreground ml-0.5 h-3.5 w-2 shrink-0 transition-colors" />
					<span className="relative grid size-7 shrink-0 place-items-center rounded-full border border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)] text-[var(--gz-ai)]">
						<HugeiconsIcon icon={SparklesIcon} className="size-3.5" />
						<span
							className={cn(
								"ring-background absolute -right-0.5 -bottom-0.5 size-2 rounded-full ring-2",
								hasKey ? "bg-constructive" : "bg-caution",
							)}
						/>
					</span>
					<span className="whitespace-nowrap">{ru ? "ИИ-монтажёр" : "AI Editor"}</span>
				</button>
			</div>
		);
	}

	return (
		<aside
			ref={panelRef}
			style={effectivePos ? { left: effectivePos.x, top: effectivePos.y } : { right: 18, bottom: 18 }}
			aria-label={ru ? "Чат ИИ-монтажёра" : "AI Editor chat"}
			data-floating-ai-chat-panel
			className={cn(
				"fixed z-50 flex h-[min(580px,78vh)] flex-col overflow-hidden rounded-2xl border border-[var(--gz-line)] bg-[var(--gz-s1)]/98 text-foreground shadow-[0_20px_60px_rgba(0,0,0,0.5)] backdrop-blur-xl",
				!dragging && "transition-[width] duration-150",
				dragging && "ring-1 ring-[var(--gz-ai)]/70 shadow-[0_26px_72px_rgba(0,0,0,0.62)]",
				wide ? "w-[min(560px,calc(100vw-2rem))]" : "w-[min(420px,calc(100vw-2rem))]",
			)}
		>
			{/* Draggable Header */}
			<div
				data-floating-ai-chat-handle
				title={ru ? "Перетащить окно · двойной клик — вернуть на место" : "Drag window · double-click to reset position"}
				onPointerDown={(e) => beginDrag("panel", e)}
				onPointerMove={moveDrag}
				onPointerUp={endDrag}
				onPointerCancel={endDrag}
				onDoubleClick={(e) => {
					if ((e.target as HTMLElement | null)?.closest("button, input, select, [role='combobox'], [data-no-drag]")) return;
					useBrowserChat.getState().setPanelPos(null);
				}}
				className={cn(
					"flex shrink-0 touch-none select-none items-center justify-between gap-1.5 border-b border-[var(--gz-line)] bg-[var(--gz-s2)]/80 px-2.5 py-2.5",
					dragging ? "cursor-grabbing" : "cursor-grab",
				)}
			>
				<div className="flex shrink-0 items-center gap-1.5">
					<DragGripIcon className="text-muted-foreground/55 h-3.5 w-2 shrink-0" />
					<span className="grid size-7 shrink-0 place-items-center rounded-lg border border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)] text-[var(--gz-ai)]">
						<HugeiconsIcon icon={AiChat02Icon} className="size-4" />
					</span>
					<div className="min-w-0">
						<div className="flex items-center gap-1.5">
							<span className="whitespace-nowrap text-[13px] font-semibold leading-tight">
								{ru ? "ИИ-монтажёр" : "AI Editor"}
							</span>
							<span
								className={cn(
									"size-1.5 shrink-0 rounded-full",
									hasKey ? "bg-constructive" : "bg-caution",
								)}
							/>
						</div>
						<div className="text-muted-foreground whitespace-nowrap text-[10.5px] leading-tight">
							{hasKey
								? "WaveSpeed LLM"
								: ru
									? "Подключите WaveSpeed"
									: "Connect WaveSpeed"}
						</div>
					</div>
				</div>

				<div className="flex min-w-0 items-center gap-0.5">
					{hasKey && (
						<Select value={llmModel} onValueChange={(v) => saveBrowserLlm(v)}>
							<SelectTrigger className="h-7 w-[112px] border-transparent bg-transparent px-1.5 text-[11px] hover:bg-[var(--gz-hover)]" data-chat-model-select>
								<SelectValue>
									{BROWSER_LLM_MODELS.find((m) => m.id === llmModel)?.short ?? llmModel}
								</SelectValue>
							</SelectTrigger>
							<SelectContent align="end" className="z-100">
								{BROWSER_LLM_MODELS.map((m) => (
									<SelectItem key={m.id} value={m.id} className="text-[12px]">
										{m.label}
									</SelectItem>
								))}
							</SelectContent>
						</Select>
					)}
					{messages.length > 0 && (
						<button
							type="button"
							title={ru ? "Новый чат" : "New chat"}
							aria-label={ru ? "Новый чат" : "New chat"}
							disabled={busy}
							onClick={() => useBrowserChat.getState().clear()}
							className="text-muted-foreground hover:bg-[var(--gz-hover)] hover:text-foreground grid size-6.5 place-items-center rounded-md transition-colors disabled:opacity-40"
						>
							<HugeiconsIcon icon={Delete02Icon} className="size-3.5" />
						</button>
					)}
					<button
						type="button"
						title={ru ? "Настройки WaveSpeed" : "WaveSpeed Settings"}
						aria-label={ru ? "Настройки WaveSpeed" : "WaveSpeed Settings"}
						onClick={() => openSettings("ai")}
						className="text-muted-foreground hover:bg-[var(--gz-hover)] hover:text-foreground grid size-6.5 place-items-center rounded-md transition-colors"
					>
						<HugeiconsIcon icon={Settings01Icon} className="size-3.5" />
					</button>
					<button
						type="button"
						title={wide ? (ru ? "Компактнее" : "Compact") : ru ? "Шире" : "Wider"}
						aria-label={wide ? (ru ? "Компактнее" : "Compact") : ru ? "Шире" : "Wider"}
						onClick={() => useBrowserChat.getState().toggleWide()}
						className="text-muted-foreground hover:bg-[var(--gz-hover)] hover:text-foreground hidden size-6.5 place-items-center rounded-md transition-colors sm:grid"
					>
						<HugeiconsIcon icon={wide ? ArrowShrink02Icon : ArrowExpand01Icon} className="size-3.5" />
					</button>
					<button
						type="button"
						title={ru ? "Свернуть" : "Minimize"}
						aria-label={ru ? "Свернуть" : "Minimize"}
						data-floating-ai-chat-close
						onClick={() => useBrowserChat.getState().setOpen(false)}
						className="text-muted-foreground hover:bg-[var(--gz-hover)] hover:text-foreground grid size-7 place-items-center rounded-md transition-colors"
					>
						<HugeiconsIcon icon={Cancel01Icon} className="size-4" />
					</button>
				</div>
			</div>

			{/* Messages / Setup Body */}
			<div ref={scrollRef} className="scrollbar-thin min-h-0 flex-1 overflow-y-auto px-3.5 py-3">
				{!hasKey ? (
					<div className="flex flex-col gap-3">
						<p className="text-muted-foreground text-[12px] leading-relaxed">
							{ru
								? "Подключите свой API-ключ WaveSpeed — ИИ-монтажёр сможет резать клипы, добавлять титры и анимации, настраивать цвет, писать сценарии и запускать генерации прямо на таймлайне."
								: "Connect your WaveSpeed API key so the AI Editor can cut clips, add titles & animations, grade color, write scripts, and run generations directly on your timeline."}
						</p>
						<KeyPanel lang={lang} compact />
					</div>
				) : messages.length === 0 ? (
					<div className="flex flex-col gap-3 py-2">
						<div className="text-muted-foreground text-[12px] leading-relaxed">
							{ru
								? "Опишите, что сделать с проектом — я сам внесу правки на таймлайне. Любой шаг отменяется по ⌘Z."
								: "Tell me what to change in your project — I'll apply edits directly on the timeline. Press ⌘Z anytime to undo."}
						</div>
						<div className="flex flex-col gap-1.5" data-chat-starters>
							{starters.map((prompt) => (
								<button
									key={prompt}
									type="button"
									onClick={() => void send(prompt)}
									className="rounded-xl border border-[var(--gz-line)] bg-[var(--gz-s2)] px-3 py-2 text-left text-[12px] text-foreground transition-colors hover:border-[var(--gz-ai-border)] hover:bg-[var(--gz-ai-soft)]"
								>
									{prompt}
								</button>
							))}
						</div>
					</div>
				) : (
					<div className="flex flex-col gap-3">
						{messages.map((msg) => (
							<div key={msg.id} className={cn("flex flex-col gap-1.5", msg.role === "user" ? "items-end" : "items-start")}>
								<div
									data-chat-msg={msg.role}
									className={cn(
										"max-w-[90%] rounded-2xl px-3 py-2 text-[12.5px] leading-relaxed whitespace-pre-wrap break-words",
										msg.role === "user"
											? "bg-primary text-primary-foreground rounded-br-sm"
											: msg.error
												? "border-destructive/40 bg-destructive/10 text-destructive rounded-bl-sm border"
												: "border border-[var(--gz-line)] bg-[var(--gz-s2)] text-foreground rounded-bl-sm",
									)}
								>
									{msg.content}
								</div>
								{msg.traces && msg.traces.length > 0 && (
									<div className="flex max-w-[92%] flex-wrap items-center gap-1" data-chat-traces>
										{msg.traces.map((tr, idx) => (
											<span
												key={`${msg.id}-${idx}`}
												title={tr.output}
												className={cn(
													"inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-medium",
													tr.ok
														? "border-[var(--gz-ok-border)] bg-[var(--gz-ok-soft)] text-foreground"
														: "border-destructive/30 bg-destructive/10 text-destructive",
												)}
											>
												<span>{tr.ok ? "✓" : "!"}</span>
												<span className="max-w-[170px] truncate">{tr.summary}</span>
											</span>
										))}
									</div>
								)}
								{msg.mutated && (
									<button
										type="button"
										data-chat-undo
										onClick={() => {
											if (undoLastBrowserChatEdit()) {
												toast.success(ru ? "Правка отменена" : "Edit undone");
											} else {
												toast(ru ? "Нечего отменять" : "Nothing to undo");
											}
										}}
										className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] transition-colors hover:bg-[var(--gz-hover)]"
									>
										<HugeiconsIcon icon={UndoIcon} className="size-3" />
										<span>{ru ? "Отменить правку (⌘Z)" : "Undo edit (⌘Z)"}</span>
									</button>
								)}
							</div>
						))}
						{busy && (
							<div className="flex flex-col gap-1.5" data-chat-thinking>
								<div className="text-muted-foreground inline-flex items-center gap-2 rounded-xl border border-[var(--gz-line)] bg-[var(--gz-s2)] px-3 py-2 text-[12px]">
									<Spinner className="size-3.5" />
									<span>{status || (ru ? "Работаю…" : "Working…")}</span>
								</div>
								{liveTraces.length > 0 && (
									<div className="flex flex-wrap gap-1">
										{liveTraces.map((tr, idx) => (
											<span
												key={`live-${idx}`}
												className="inline-flex items-center gap-1 rounded-full border border-[var(--gz-ok-border)] bg-[var(--gz-ok-soft)] px-2 py-0.5 text-[10.5px]"
											>
												<span>{tr.ok ? "✓" : "!"}</span>
												<span className="max-w-[160px] truncate">{tr.summary}</span>
											</span>
										))}
									</div>
								)}
							</div>
						)}
					</div>
				)}
			</div>

			{/* Composer Footer */}
			<div className="shrink-0 border-t border-[var(--gz-line)] bg-[var(--gz-s2)]/70 p-2.5">
				<div className="flex items-end gap-2 rounded-xl border border-[var(--gz-input-border)] bg-[var(--gz-well)] px-2.5 py-1.5 focus-within:border-[var(--gz-ai)]">
					<textarea
						ref={inputRef}
						rows={1}
						value={input}
						disabled={!hasKey || busy}
						onChange={(e) => setInput(e.target.value)}
						onKeyDown={(e) => {
							if (e.key === "Enter" && !e.shiftKey) {
								e.preventDefault();
								void send();
							}
						}}
						placeholder={
							hasKey
								? ru
									? "Что изменить в ролике? (Enter — отправить)"
									: "What should I edit? (Enter to send)"
								: ru
									? "Сначала подключите ключ WaveSpeed выше…"
									: "Connect your WaveSpeed key above first…"
						}
						data-floating-ai-chat-input
						className="max-h-28 min-h-[28px] flex-1 resize-none bg-transparent py-1 text-[12.5px] leading-snug text-foreground placeholder:text-muted-foreground focus:outline-none disabled:opacity-50"
					/>
					{busy ? (
						<Button type="button" size="sm" variant="outline" className="h-7 shrink-0 px-2.5 text-[11px]" onClick={stop}>
							{ru ? "Стоп" : "Stop"}
						</Button>
					) : (
						<Button
							type="button"
							size="sm"
							disabled={!hasKey || !input.trim()}
							onClick={() => void send()}
							data-floating-ai-chat-send
							aria-label={ru ? "Отправить" : "Send"}
							className="h-7 w-7 shrink-0 rounded-lg p-0"
						>
							<HugeiconsIcon icon={SentIcon} className="size-3.5" />
						</Button>
					)}
				</div>
			</div>
		</aside>
	);
}
