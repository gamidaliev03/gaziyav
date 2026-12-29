"use client";

// CapCut's fade handles on a clip: a dot in each top corner. Dragged inward, the clip fades in / out over that length —
// its sound (params fadeIn / fadeOut: audio, and video with sound; the mix envelope plays and exports them) and its
// picture (the In / Out animation «fade»: video and pictures). The faded part is shaded as a wedge. Previewed while
// dragging, one ⌘Z for the step.
// A dot shows only when the pointer comes near ITS edge of the clip (about 12 frames: the owner, 27.11 — it used to
// show on a hover anywhere over the clip), and stays shown while a fade is set or dragged.
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useEditor } from "@/editor/use-editor";
import { registerCanceller } from "@/editor/cancel-interaction";
import type { TimelineElement } from "@/timeline/types";
import { TICKS_PER_SECOND } from "@/wasm";
import { useT } from "@/i18n";
import { cn } from "@/utils/ui";

import { fadeLimit, fadeNearPx, fadeNearSide, fadeOf, fadeParams, type FadeSide as Side } from "@/timeline/fades";
import { ticksPerFrame } from "@/timeline/trim/core";

const MAX_FADE_S = 10;
const STEP_S = 0.05;

interface FadeDrag {
	side: Side;
	pointerId: number;
	target: HTMLButtonElement;
	startX: number;
	start: number;
	other: number;
	pps: number;
	changed: boolean;
	unregister: () => void;
	stopContext: () => void;
}

export function FadeHandles({ element, trackId }: { element: TimelineElement; trackId: string }) {
	const editor = useEditor();
	const t = useT();
	const surface = useRef<HTMLDivElement>(null);
	const drag = useRef<FadeDrag | null>(null);
	const [tip, setTip] = useState<{ x: number; y: number; text: string } | null>(null);
	const [near, setNear] = useState<Side | null>(null);
	const duration = element.duration / TICKS_PER_SECOND;
	const durationRef = useRef(duration);
	durationRef.current = duration;

	const finish = useCallback((commit: boolean) => {
		const active = drag.current;
		if (!active) return;
		drag.current = null;
		active.unregister();
		active.stopContext();
		// Release only our captured pointer. lostpointercapture may call end again; the ref is already empty.
		if (active.target.hasPointerCapture(active.pointerId)) active.target.releasePointerCapture(active.pointerId);
		setTip(null);
		if (commit && active.changed) editor.timeline.commitPreview();
		else editor.timeline.discardPreview();
	}, [editor]);

	useEffect(() => () => finish(false), [finish]);

	/** The side whose edge the pointer is near now (null: over the middle, or off the clip). */
	const sideAt = useCallback(
		(clientX: number, clientY: number): Side | null => {
			const rect = surface.current?.getBoundingClientRect();
			const seconds = durationRef.current;
			if (!rect || rect.width <= 0 || seconds <= 0) return null;
			if (clientY < rect.top || clientY > rect.bottom || clientX < rect.left - 4 || clientX > rect.right + 4) return null;
			const fps = editor.project.getActiveOrNull()?.settings.fps;
			const frame = fps ? ticksPerFrame(fps) / TICKS_PER_SECOND : 1 / 30;
			return fadeNearSide(clientX - rect.left, rect.width, fadeNearPx(rect.width / seconds, frame));
		},
		[editor],
	);

	// The clip itself reports the pointer (this layer lets it through): near an edge that side's dot comes out.
	useEffect(() => {
		const clip = surface.current?.closest<HTMLElement>("[data-timeline-element-id]");
		if (!clip) return;
		const onMove = (event: PointerEvent) => {
			if (!drag.current) setNear(sideAt(event.clientX, event.clientY));
		};
		const onLeave = () => {
			if (!drag.current) setNear(null);
		};
		clip.addEventListener("pointermove", onMove);
		clip.addEventListener("pointerleave", onLeave);
		return () => {
			clip.removeEventListener("pointermove", onMove);
			clip.removeEventListener("pointerleave", onLeave);
		};
	}, [sideAt]);
	const fadeIn = fadeOf(element, "in");
	const fadeOut = fadeOf(element, "out");
	// a side may take all the clip the other side leaves (they never cross)
	const limitOf = (side: Side) => fadeLimit(duration, side === "in" ? fadeOut : fadeIn, MAX_FADE_S);
	// A clip with sound shows its fades on its own volume line (it bends at the fade): no second line over it. Only a
	// picture, which has no volume line, gets the shaded wedge.
	const wedge = element.type === "image";

	const begin = useCallback(
		(side: Side) => (event: React.PointerEvent<HTMLButtonElement>) => {
			if (event.button !== 0 || !event.isPrimary || drag.current) return;
			event.preventDefault();
			event.stopPropagation();
			const rect = surface.current?.getBoundingClientRect();
			if (!rect || duration <= 0) return;
			editor.selection.setSelectedElements({ elements: [{ trackId, elementId: element.id }] });
			// A held fade belongs to the original project/session/timeline, not a new one reusing its clip ID.
			const snapshot = () => ({
				projectId: editor.project.getActiveOrNull()?.metadata.id ?? null,
				sessionRevision: editor.project.getSessionRevision(),
				sceneId: editor.scenes.getActiveSceneOrNull()?.id ?? null,
			});
			const origin = snapshot();
			const changedContext = () => {
				const next = snapshot();
				if (next.projectId !== origin.projectId || next.sessionRevision !== origin.sessionRevision || next.sceneId !== origin.sceneId) {
					setNear(null);
					finish(false);
				}
			};
			const stopProject = editor.project.subscribe(changedContext);
			const stopScenes = editor.scenes.subscribe(changedContext);
			drag.current = {
				side, pointerId: event.pointerId, target: event.currentTarget,
				startX: event.clientX, start: side === "in" ? fadeIn : fadeOut, other: side === "in" ? fadeOut : fadeIn,
				pps: rect.width / duration, changed: false,
				unregister: registerCanceller({ fn: () => finish(false) }),
				stopContext: () => { stopProject(); stopScenes(); },
			};
			setNear(side);
			event.currentTarget.setPointerCapture(event.pointerId);
		},
		[duration, editor, element.id, fadeIn, fadeOut, finish, trackId],
	);

	const move = useCallback(
		(event: React.PointerEvent<HTMLButtonElement>) => {
			const d = drag.current;
			if (!d || d.pointerId !== event.pointerId) return;
			event.preventDefault();
			// Inward is longer: right for the fade in, left for the fade out.
			const dx = (event.clientX - d.startX) * (d.side === "in" ? 1 : -1);
			// In steps, then held to the limit: rounded after the limit, a fade-in took 3.55 s of the 3.53 s a 1.5 s
			// fade-out leaves on a 151-frame clip, and the two crossed (pro-core, 09.11).
			const movement = dx / d.pps;
			const stepped = Math.abs(movement) < STEP_S / 2 ? d.start : Math.round((d.start + movement) / STEP_S) * STEP_S;
			const seconds = Math.max(0, Math.min(fadeLimit(duration, d.other, MAX_FADE_S), stepped));
			d.changed = Math.abs(seconds - d.start) > 1e-6;
			editor.timeline.previewElements({
				updates: [{ trackId, elementId: element.id, updates: { params: fadeParams(element, d.side, seconds) } as Partial<TimelineElement> }],
			});
			setTip({ x: event.clientX + 10, y: event.clientY - 26, text: t(d.side === "in" ? "Fade in {s} s" : "Fade out {s} s", { s: seconds.toFixed(2) }) });
		},
		[duration, editor, element, t, trackId],
	);

	const end = useCallback(
		(event: React.PointerEvent<HTMLButtonElement>) => {
			const d = drag.current;
			if (!d || d.pointerId !== event.pointerId) return;
			if (event.type === "pointerup" && event.button !== 0 && (event.buttons & 1) !== 0) return;
			const commit = event.type === "pointerup" && event.button === 0;
			// The release coordinate is authoritative, including a quick release past the last move event.
			if (commit) move(event);
			setNear(sideAt(event.clientX, event.clientY));
			finish(commit);
		},
		[finish, move, sideAt],
	);

	const stop = (event: React.SyntheticEvent) => event.stopPropagation();
	const pct = (seconds: number) => `${duration > 0 ? Math.min(100, (seconds / duration) * 100) : 0}%`;
	const handle = (side: Side, seconds: number) => (
		<button
			type="button"
			tabIndex={-1}
			aria-label={t(side === "in" ? "Fade in" : "Fade out")}
			title={t(side === "in" ? "Fade in — drag right" : "Fade out — drag left")}
			data-fade-handle={side}
			data-fade-shown={seconds > 0 || near === side ? "" : undefined}
			onPointerDown={begin(side)}
			onPointerMove={move}
			onPointerUp={end}
			onPointerCancel={end}
			onLostPointerCapture={end}
			onMouseDown={stop}
			onClick={stop}
			className={cn(
				"pointer-events-auto absolute top-4 z-10 size-2 -translate-x-1/2 touch-none cursor-ew-resize rounded-full border-[1.5px] border-black/85 bg-white before:absolute before:-inset-0.5 before:content-['']",
				seconds > 0 || near === side ? "opacity-90" : "opacity-0",
			)}
			// 16 px in from the corner at least: clear of the 12 px trim handle on the clip's edge (a trim started at the top
			// corner set a fade instead — blind test 05.11). Below the 14 px name bar: on it the dot hid the clip's name.
			style={{ left: side === "in" ? `max(16px, ${pct(seconds)})` : `min(calc(100% - 16px), calc(100% - ${pct(seconds)}))` }}
		/>
	);

	return (
		<div ref={surface} className="pointer-events-none absolute inset-y-0 group-data-[narrow]/clip:hidden" style={{ left: 2.5, right: 2.5 }} data-fade-handles="">
			{/* The faded parts: a wedge from the corner, as the sound or the picture rises from nothing. */}
			{wedge && fadeIn > 0 && (
				<svg aria-hidden className="absolute inset-y-0 left-0 h-full" style={{ width: pct(fadeIn) }} preserveAspectRatio="none" viewBox="0 0 100 100" data-fade-wedge="in">
					<polygon points="0,0 100,0 0,100" className="fill-black/35" />
					<line x1="0" y1="100" x2="100" y2="0" className="stroke-white/70" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
				</svg>
			)}
			{wedge && fadeOut > 0 && (
				<svg aria-hidden className="absolute inset-y-0 right-0 h-full" style={{ width: pct(fadeOut) }} preserveAspectRatio="none" viewBox="0 0 100 100" data-fade-wedge="out">
					<polygon points="0,0 100,0 100,100" className="fill-black/35" />
					<line x1="0" y1="0" x2="100" y2="100" className="stroke-white/70" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
				</svg>
			)}
			{limitOf("in") > 0 && handle("in", fadeIn)}
			{limitOf("out") > 0 && handle("out", fadeOut)}
			{tip &&
				createPortal(
					<div className="bg-popover text-popover-foreground pointer-events-none fixed z-[400] rounded-md border px-2 py-1 text-[11px] tabular-nums shadow-md" style={{ left: tip.x, top: tip.y }}>
						{tip.text}
					</div>,
					document.body,
				)}
		</div>
	);
}
