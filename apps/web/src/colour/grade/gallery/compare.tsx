"use client";

// - Graded ("off"): the picture as the player shows it;
// - Original: the reference over the whole picture;
// - Split: the reference and the graded picture side by side, each whole (the viewer lays them out);
// - Wipe: the reference over the picture, cut by a vertical line that drags (the reference on its left).
// The reference is «Original» — this very frame without the target's grade, drawn again whenever the paused frame or
// the grade changes — or a still. A DOM layer inside the viewer (never in an export); only the line takes the pointer.
// While the film plays an «Original» is not shown (it would be a frame behind): the viewer shows the graded picture.
import { type PointerEvent as ReactPointerEvent, useEffect, useRef, useState } from "react";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { Box } from "@/components/ui/workspace-viewer";
import { useEditor } from "@/editor/use-editor";
import { tracksNow } from "@/effects/components/adjustment-view";
import { useT } from "@/i18n";
import type { GradeTarget } from "../edit";
import { useGrading } from "../store";
import { renderFrame, withoutGrade } from "./snapshot";
import { useStills } from "./stills";

export type CompareMode = "off" | "original" | "split" | "wipe";
/** "original", or a still's id. */
export type CompareRef = string;

interface CompareState {
	mode: CompareMode;
	reference: CompareRef;
	/** Where the wipe line is, 0…1 of the frame, left → right. */
	at: number;
	set: (patch: Partial<Pick<CompareState, "mode" | "reference" | "at">>) => void;
}

export const useCompare = create<CompareState>()(
	persist(
		(set) => ({ mode: "off", reference: "original", at: 0.5, set: (patch) => set(patch) }),
		// (the mode is not kept: a comparison is switched on when it is wanted)
		{ name: "gaziyav.colour.compare", partialize: (s) => ({ at: s.at }) },
	),
);

/** «Original»: the paused frame drawn without the target's grade, again after every change (a little after). */
function useOriginal(target: GradeTarget | null, wanted: boolean): string | null {
	const [blob, setBlob] = useState<Blob | null>(null);
	const [url, setUrl] = useState<string | null>(null);
	const playing = useEditor((e) => e.playback.getIsPlaying(), ["playback"]);
	const key = useEditor((e) => (wanted && target ? `${e.playback.getCurrentTime()}` : ""), ["playback"]);
	const tracks = useEditor(() => (wanted ? tracksNow() : null), ["timeline", "scenes"]);
	const elementId = target?.element.id ?? null;
	// biome-ignore lint/correctness/useExhaustiveDependencies: the target is followed by its element id
	useEffect(() => {
		if (!wanted || !target || playing || !tracks) return;
		let cancelled = false;
		const timer = setTimeout(async () => {
			const frame = await renderFrame(withoutGrade(tracks, target)).catch(() => null);
			if (cancelled || !frame) return;
			setBlob(frame.blob);
		}, 140);
		return () => {
			cancelled = true;
			clearTimeout(timer);
		};
	}, [wanted, elementId, playing, key, tracks]);
	useEffect(() => {
		if (!wanted || playing || !blob) {
			setUrl(null);
			return;
		}
		const next = URL.createObjectURL(blob);
		setUrl(next);
		return () => {
			URL.revokeObjectURL(next);
			setUrl((current) => (current === next ? null : current));
		};
	}, [wanted, playing, blob]);
	return wanted && !playing ? url : null;
}

/** A still's picture as an object URL while it is the reference. */
function useStillUrl(id: string | null): string | null {
	const still = useStills((s) => (id ? (s.stills.find((x) => x.id === id) ?? null) : null));
	const [url, setUrl] = useState<string | null>(null);
	useEffect(() => {
		if (!still) {
			setUrl(null);
			return;
		}
		const next = URL.createObjectURL(still.png);
		setUrl(next);
		return () => URL.revokeObjectURL(next);
	}, [still]);
	return url;
}

/** The reference picture of the comparison now on (null while it is off, being drawn, or the film plays). */
export function useReference(target: GradeTarget | null): { mode: CompareMode; src: string | null; reference: CompareRef } {
	const mode = useCompare((s) => s.mode);
	const reference = useCompare((s) => s.reference);
	const open = useGrading((s) => s.open);
	const stills = useStills((s) => s.stills);
	const on = open && mode !== "off";
	const ref = reference === "original" || stills.some((s) => s.id === reference) ? reference : "original";
	const original = useOriginal(target, on && ref === "original");
	const still = useStillUrl(on && ref !== "original" ? ref : null);
	return { mode: on ? mode : "off", src: ref === "original" ? original : still, reference: ref };
}

/** The reference as a whole picture (Split's left half). */
export function ReferencePicture({ src, reference }: { src: string | null; reference: CompareRef }) {
	const t = useT();
	return (
		<div className="absolute inset-0" data-grade-compare="split" data-grade-compare-ref={reference === "original" ? "original" : "still"} data-grade-compare-ready={src ? "1" : "0"}>
			{src ? (
				// biome-ignore lint/performance/noImgElement: an object URL of a rendered frame
				<img src={src} alt="" draggable={false} data-grade-compare-image="" className="absolute inset-0 size-full select-none" />
			) : (
				<span className="absolute inset-0 grid place-items-center text-[12px] text-white/60">{t("Shown when paused")}</span>
			)}
			<span className="pointer-events-none absolute top-2 left-2 rounded-[6px] bg-black/55 px-1.5 py-0.5 text-[11px] leading-4 text-white/90">
				{reference === "original" ? t("Original") : t("Still frame")}
			</span>
		</div>
	);
}

/** Original and Wipe: the reference laid over the viewer's picture, in its exact rectangle (`box`). */
export function CompareLayer({ mode, src, reference, box }: { mode: CompareMode; src: string | null; reference: CompareRef; box: Box }) {
	const at = useCompare((s) => s.at);
	const drag = useRef<DOMRect | null>(null);
	if (mode !== "wipe" && mode !== "original") return null;
	const wipe = mode === "wipe";
	const percent = wipe ? Math.round(at * 10000) / 100 : 100;
	const move = (event: ReactPointerEvent) => {
		const r = drag.current;
		if (!r) return;
		useCompare.getState().set({ at: Math.min(1, Math.max(0, (event.clientX - r.left) / r.width)) });
	};
	return (
		<div
			className="pointer-events-none absolute overflow-hidden"
			style={box}
			data-grade-compare={mode}
			data-grade-compare-ref={reference === "original" ? "original" : "still"}
			data-grade-compare-ready={src ? "1" : "0"}
			data-grade-compare-at={at.toFixed(3)}
		>
			{src && (
				// biome-ignore lint/performance/noImgElement: an object URL of a rendered frame
				<img
					src={src}
					alt=""
					draggable={false}
					data-grade-compare-image=""
					className="absolute inset-0 size-full select-none"
					style={{ clipPath: `inset(0 ${100 - percent}% 0 0)` }}
				/>
			)}
			{wipe && (
				// the line: 1 px drawn, 24 px to take
				// biome-ignore lint/a11y/noStaticElementInteractions: a drag handle for the pointer; the position is not needed by keyboard
				<div
					data-grade-compare-line=""
					className="pointer-events-auto absolute inset-y-0 w-6 -translate-x-1/2 cursor-ew-resize touch-none"
					style={{ left: `${percent}%` }}
					onPointerDown={(event) => {
						if (event.button !== 0) return;
						event.stopPropagation();
						event.currentTarget.setPointerCapture(event.pointerId);
						drag.current = (event.currentTarget.parentElement as HTMLElement).getBoundingClientRect();
					}}
					onPointerMove={move}
					onPointerUp={() => {
						drag.current = null;
					}}
					onPointerCancel={() => {
						drag.current = null;
					}}
					onDoubleClick={() => useCompare.getState().set({ at: 0.5 })}
				>
					<div className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-white/85 shadow-[0_0_0_0.5px_rgba(0,0,0,0.5)]" />
				</div>
			)}
		</div>
	);
}
