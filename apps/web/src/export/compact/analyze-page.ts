// «Compact»: the film measured in the page before the press — frame pairs drawn small by the export's own renderer
// (the timeline as the file will show it: titles, effects, every track), their motion and detail (features.ts).
import { useEffect, useState } from "react";
import type { EditorCore } from "@/core";
import { stillFramePainter } from "@/export/still-frame";
import { TICKS_PER_SECOND } from "@/wasm";
import { TALKING_HEAD } from "../compact";
import {
	boxDown,
	type FilmFeatures,
	lumaOfRgba,
	pairFeatures,
	probeSize,
	probeTimes,
	summarize,
} from "./features";

/** Draws the pairs and measures them. `start`: the film's first tick (an In→Out range), `seconds` its length. */
export async function measureFilm(
	editor: EditorCore,
	{
		start,
		seconds,
		fps,
		canvas,
		signal,
	}: {
		start: number;
		seconds: number;
		fps: number;
		canvas: { width: number; height: number };
		signal?: AbortSignal;
	},
): Promise<FilmFeatures> {
	const size = probeSize(canvas);
	// drawn large (the canvas, at most 1920 wide) and averaged down: the measure the calibration clips were read with
	const scale = Math.min(1, 1920 / Math.max(1, canvas.width));
	const big = { width: Math.max(size.width, Math.round((canvas.width * scale) / 2) * 2), height: Math.max(size.height, Math.round((canvas.height * scale) / 2) * 2) };
	const painter = stillFramePainter(editor, { width: big.width });
	const target = document.createElement("canvas");
	target.width = big.width;
	target.height = big.height;
	// the renderer may draw by WebGL: the pixels are read through a 2D canvas of their own
	const reader = document.createElement("canvas");
	reader.width = big.width;
	reader.height = big.height;
	const context = reader.getContext("2d", { willReadFrequently: true });
	if (!context) throw new Error("no 2d canvas");
	const grab = async (at: number) => {
		await painter.paint(target, Math.round(start + at * TICKS_PER_SECOND));
		context.clearRect(0, 0, big.width, big.height);
		context.drawImage(target, 0, 0);
		const luma = lumaOfRgba(context.getImageData(0, 0, big.width, big.height).data);
		return boxDown(luma, big.width, big.height, size.width, size.height);
	};
	const pairs: Array<{ motion: number; detail: number }> = [];
	try {
		for (const at of probeTimes(seconds, fps)) {
			if (signal?.aborted) throw new DOMException("Cancelled", "AbortError");
			const a = await grab(at);
			const b = await grab(at + 1 / Math.max(1, fps));
			pairs.push(pairFeatures(a, b, size.width, size.height));
		}
	} finally {
		painter.dispose();
	}
	return summarize(pairs);
}

const cache = new Map<string, FilmFeatures>();

/**
 * The film's features for the window, measured once per film (its project, range, length and content revision): null
 * while it measures; a film it can't draw counts as a talking head (`samples` 0).
 */
export function useFilmFeatures(
	editor: EditorCore,
	{
		enabled,
		key,
		start,
		seconds,
		fps,
		canvas,
	}: {
		enabled: boolean;
		key: string;
		start: number;
		seconds: number;
		fps: number;
		canvas: { width: number; height: number };
	},
): FilmFeatures | null {
	const [features, setFeatures] = useState<FilmFeatures | null>(
		() => cache.get(key) ?? null,
	);
	// biome-ignore lint/correctness/useExhaustiveDependencies: measured again only when the film (its key) changes
	useEffect(() => {
		if (!enabled || !(seconds > 0)) return;
		const known = cache.get(key);
		if (known) {
			setFeatures(known);
			return;
		}
		setFeatures(null);
		const stop = new AbortController();
		void measureFilm(editor, {
			start,
			seconds,
			fps,
			canvas,
			signal: stop.signal,
		}).then(
			(measured) => {
				cache.set(key, measured);
				if (!stop.signal.aborted) setFeatures(measured);
			},
			() => {
				// a film the renderer can't draw here: the plan counts it as a talking head (samples 0), the check after
				// the encode is the truth
				if (!stop.signal.aborted) setFeatures({ ...TALKING_HEAD, samples: 0 });
			},
		);
		return () => stop.abort();
	}, [enabled, key]);
	return enabled ? features : null;
}
