"use client";

import { useEffect, useRef } from "react";
import { useEditor } from "@/editor/use-editor";
import { mediaTime, TICKS_PER_SECOND } from "@/wasm";
import { resolveInOutRange, useInOutStore, type InOutRange } from "./store";

/**
 * In→Out band on the timeline ruler (I / O / X marks, ⌥X clears). Drag an edge to move
 * In or Out, its middle to slide both; the small × clears it.
 */
export function InOutRangeOverlay({
	pixelsPerSecond,
}: {
	pixelsPerSecond: number;
}) {
	const rootRef = useRef<HTMLDivElement>(null);
	const endDragRef = useRef<(() => void) | null>(null);
	useEffect(() => () => endDragRef.current?.(), []);
	const editor = useEditor();
	const inPoint = useInOutStore((s) => s.inPoint);
	const outPoint = useInOutStore((s) => s.outPoint);
	const duration = useEditor((e) => e.timeline.getTotalDuration());
	const projectId = useEditor((e) => e.project.getActiveOrNull()?.metadata.id ?? null);
	// ScenesManager clears the range before notifying a different timeline; no render-time cleanup race.
	const range = resolveInOutRange({ inPoint, outPoint, duration });
	if (!range) return null;

	const left = (range.start / TICKS_PER_SECOND) * pixelsPerSecond;
	const width = Math.max(
		2,
		((range.end - range.start) / TICKS_PER_SECOND) * pixelsPerSecond,
	);

	// Own only this press. The live range is edited on move, but a keyboard mark / clear or a timeline
	// change is a newer edit, not part of the gesture. In particular ⌥X must not resurrect on the next mousemove.
	const beginGesture = ({
		onPosition,
		onRelease,
	}: {
		onPosition: (event: MouseEvent, write: (range: InOutRange) => void) => void;
		onRelease?: (event: MouseEvent) => void;
	}) => {
		endDragRef.current?.();
		const { contextRevision } = useInOutStore.getState();
		let ended = false;
		let ownWrite: InOutRange | null = null;
		const write = ({ start, end }: InOutRange) => {
			if (ended) return;
			ownWrite = { start: Math.max(0, start), end };
			try {
				useInOutStore.getState().setRange({ start, end, projectId, contextRevision });
			} finally {
				ownWrite = null;
			}
		};
		const detach = () => {
			if (ended) return;
			ended = true;
			stopMarks();
			window.removeEventListener("mousemove", onMove);
			window.removeEventListener("mouseup", onUp);
			if (endDragRef.current === detach) endDragRef.current = null;
		};
		const onMove = (move: MouseEvent) => {
			if (ended) return;
			// If the button was released outside the window, keep the last visible range, not the new cursor.
			if (move.isTrusted && (move.buttons & 1) === 0) { detach(); return; }
			onPosition(move, write);
		};
		const onUp = (up: MouseEvent) => {
			if (ended || up.button !== 0) return;
			onPosition(up, write); // The actual release coordinate, not merely the last rendered move.
			if (!ended) onRelease?.(up);
			detach();
		};
		const stopMarks = useInOutStore.subscribe((next, previous) => {
			if (next.contextRevision !== previous.contextRevision || next.projectId !== previous.projectId) {
				detach();
				return;
			}
			if (next.inPoint === previous.inPoint && next.outPoint === previous.outPoint) return;
			if (ownWrite && next.inPoint === ownWrite.start && next.outPoint === ownWrite.end) return;
			detach();
		});
		endDragRef.current = detach;
		window.addEventListener("mousemove", onMove);
		window.addEventListener("mouseup", onUp);
	};

	const startEdgeDrag = (edge: "in" | "out") => (event: React.MouseEvent) => {
		if (event.button !== 0) return;
		event.preventDefault();
		event.stopPropagation();
		const ruler = rootRef.current?.parentElement;
		if (!ruler) return;
		const x0 = event.clientX;
		let moved = false;
		const toTicks = (clientX: number) => {
			const x = clientX - ruler.getBoundingClientRect().left;
			const ticks = Math.round((x / pixelsPerSecond) * TICKS_PER_SECOND);
			return Math.max(0, Math.min(duration, ticks));
		};
		beginGesture({
			onPosition: (move, write) => {
				if (!moved && move.clientX === x0) return;
				moved = true;
				const time = toTicks(move.clientX);
				const store = useInOutStore.getState();
				const current = resolveInOutRange({ inPoint: store.inPoint, outPoint: store.outPoint, duration });
				if (!current) return;
				if (edge === "in" && time < current.end) write({ start: time, end: current.end });
				else if (edge === "out" && time > current.start) write({ start: current.start, end: time });
			},
		});
	};

	// The whole range by its middle: In and Out slide together, the length kept. A press that does not
	// move stays what it was — a click on the ruler: the playhead goes there.
	const startRangeDrag = (event: React.MouseEvent) => {
		if (event.button !== 0) return;
		const ruler = rootRef.current?.parentElement;
		const marks = useInOutStore.getState();
		const from = resolveInOutRange({ inPoint: marks.inPoint, outPoint: marks.outPoint, duration });
		if (!ruler || !from) return;
		event.preventDefault();
		event.stopPropagation();
		const x0 = event.clientX;
		const length = from.end - from.start;
		let moved = false;
		beginGesture({
			onPosition: (move, write) => {
				const dx = move.clientX - x0;
				if (!moved && Math.abs(dx) < 3) return;
				moved = true;
				const shift = Math.round((dx / pixelsPerSecond) * TICKS_PER_SECOND);
				const start = Math.max(0, Math.min(Math.max(0, duration - length), from.start + shift));
				write({ start, end: start + length });
			},
			onRelease: (up) => {
				if (moved) return;
				const x = up.clientX - ruler.getBoundingClientRect().left;
				const ticks = Math.max(0, Math.min(duration, Math.round((x / pixelsPerSecond) * TICKS_PER_SECOND)));
				editor.playback.seek({ time: mediaTime({ ticks }) });
			},
		});
	};

	const stop = (event: React.MouseEvent) => event.stopPropagation();

	return (
		<div
			ref={rootRef}
			data-testid="in-out-range"
			aria-label="In / Out range"
			className="bg-primary/25 pointer-events-none absolute inset-y-0 z-10"
			style={{ left, width }}
		>
			<div
				className="pointer-events-auto absolute inset-y-0 right-1 left-1 cursor-grab active:cursor-grabbing"
				title="Drag to move the range"
				data-testid="in-out-body"
				onMouseDown={startRangeDrag}
			/>
			<div
				className="bg-primary pointer-events-auto absolute inset-y-0 -left-0.5 w-1 cursor-ew-resize"
				title="Drag to move In"
				data-testid="in-out-in-handle"
				onMouseDown={startEdgeDrag("in")}
			/>
			<div
				className="bg-primary pointer-events-auto absolute inset-y-0 -right-0.5 w-1 cursor-ew-resize"
				title="Drag to move Out"
				data-testid="in-out-out-handle"
				onMouseDown={startEdgeDrag("out")}
			/>
			<div
				className="bg-primary text-primary-foreground pointer-events-auto absolute top-0 left-1.5 flex h-3.5 items-center rounded-b px-0.5 text-[10px] leading-none font-medium"
				data-testid="in-out-chip"
				onMouseDown={stop}
				onClick={stop}
			>
				{/* no «In … · Out … · … s» words (the owner, 14.11: «эта сноска на марках не нужна нигде… только возможность
				    удалить, крестик маленький») — the range itself shows where it is */}
				<button
					type="button"
					aria-label="Clear In / Out (⌥X)"
					title="Clear In / Out (⌥X)"
					className="hover:bg-primary-foreground/20 rounded px-0.5"
					data-testid="in-out-clear"
					onClick={() => useInOutStore.getState().clear()}
				>
					×
				</button>
			</div>
		</div>
	);
}
