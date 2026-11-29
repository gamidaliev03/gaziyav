"use client";

// The window's live links to the player: a strip's kernel messages (meters, reductions, spectrum) go straight to
// canvases and DOM nodes (no React render per message), and an insert's settings are edited live then stored once.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useEditor } from "@/editor/use-editor";
import type { MixInsert } from "@/timeline/types";
import type { StripMessage } from "../player";
import { commitInsertParams } from "./actions";
import { kernelPatch } from "./model";
import { paramOf, resolveParams, storedValue } from "./registry";

/** Calls `listener` with every message of a strip's kernel node while mounted. */
export function useStripMessages(stripId: string, listener: (message: StripMessage) => void): void {
	const editor = useEditor();
	const ref = useRef(listener);
	ref.current = listener;
	useEffect(() => editor.audio.listenStrip(stripId, (message) => ref.current(message)), [editor, stripId]);
}

/** Asks a strip's kernel for the spectrum at a point while mounted (after `insertId`; "" = the chain's output). */
export function useProbe(stripId: string, insertId: string | null, post = true): void {
	const editor = useEditor();
	useEffect(() => {
		editor.audio.probeStrip(stripId, insertId, post);
		return () => editor.audio.probeStrip(stripId, null);
	}, [editor, stripId, insertId, post]);
}

export interface InsertEditor {
	/** Every setting as the kernel takes it, with what is being dragged laid over. */
	values: Record<string, number>;
	/** A setting moving (kernel number): heard at once, not stored. */
	live: (patch: Record<string, number>) => void;
	/** The settings stored as one step (kernel numbers). */
	commit: (patch: Record<string, number>) => void;
}

/** Live editing of one insert's settings. */
export function useInsertEditor(stripId: string, insert: MixInsert): InsertEditor {
	const editor = useEditor();
	const [over, setOver] = useState<Record<string, number>>({});
	const stored = useMemo(() => resolveParams(insert.type, insert.params), [insert.type, insert.params]);
	// what was dragged stays shown until the project holds it
	// biome-ignore lint/correctness/useExhaustiveDependencies: the stored settings changed
	useEffect(() => setOver({}), [stored]);
	const values = useMemo(() => ({ ...stored, ...over }), [stored, over]);
	const live = useCallback(
		(patch: Record<string, number>) => {
			setOver((now) => ({ ...now, ...patch }));
			editor.audio.previewInsert(stripId, insert.id, kernelPatch(insert.type, patch));
		},
		[editor, stripId, insert.id, insert.type],
	);
	const commit = useCallback(
		(patch: Record<string, number>) => {
			const out: Record<string, unknown> = {};
			for (const [key, value] of Object.entries(patch)) {
				const spec = paramOf(insert.type, key);
				if (!spec) continue;
				if (spec.transient) {
					editor.audio.previewInsert(stripId, insert.id, kernelPatch(insert.type, { [key]: value }));
					setOver((now) => ({ ...now, [key]: value }));
					continue;
				}
				const v = storedValue(spec, value);
				if (v !== undefined) out[key] = v;
			}
			if (Object.keys(out).length && !commitInsertParams(editor, stripId, insert.id, out)) setOver({});
		},
		[editor, stripId, insert.id, insert.type],
	);
	return { values, live, commit };
}

/** A canvas sized to its box at the device's pixel ratio; returns the 2D context in CSS pixels, or null. */
export function fitCanvas(canvas: HTMLCanvasElement): { ctx: CanvasRenderingContext2D; w: number; h: number } | null {
	const w = canvas.clientWidth;
	const h = canvas.clientHeight;
	if (w < 4 || h < 4) return null;
	const dpr = Math.max(1, window.devicePixelRatio || 1);
	if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
		canvas.width = Math.round(w * dpr);
		canvas.height = Math.round(h * dpr);
	}
	const ctx = canvas.getContext("2d");
	if (!ctx) return null;
	ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
	ctx.clearRect(0, 0, w, h);
	return { ctx, w, h };
}

/**
 * A theme colour (a variable of the look, src/themes) as canvases take it; the element's own text colour when the
 * variable is missing — never a colour of the window's own.
 */
export function themeColor(element: Element, name: string): string {
	const style = getComputedStyle(element);
	const value = style.getPropertyValue(name).trim();
	return value || style.color;
}

/** Runs `draw` every frame while mounted and `active()` says so (or `dirty` was asked); stops otherwise. */
export function useFrameLoop(draw: () => void, active: () => boolean): () => void {
	const drawRef = useRef(draw);
	drawRef.current = draw;
	const activeRef = useRef(active);
	activeRef.current = active;
	const kickRef = useRef<() => void>(() => {});
	useEffect(() => {
		let raf: number | null = null;
		let alive = true;
		const frame = () => {
			raf = null;
			if (!alive) return;
			drawRef.current();
			if (activeRef.current()) raf = requestAnimationFrame(frame);
		};
		kickRef.current = () => {
			if (raf === null && alive) raf = requestAnimationFrame(frame);
		};
		kickRef.current();
		const timer = setInterval(() => kickRef.current(), 250);
		return () => {
			alive = false;
			clearInterval(timer);
			if (raf !== null) cancelAnimationFrame(raf);
		};
	}, []);
	return useCallback(() => kickRef.current(), []);
}
