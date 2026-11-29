"use client";

// The frame's histogram behind a node's Luma / R / G / B curve: the picture the player shows (a 96 × 54 copy of the
// frame the compositor draws, read in the same task, at most four times a second; frames of an export are not looked
// at). Neutral grey, under the grid: it says where the picture's levels are, the curve stays the thing in front.
import { useEffect, useState } from "react";
import { KB, KG, KR } from "@/colour/scopes/math";
import { onCompositorFrame, requestCompositorRedraw } from "@/services/renderer/canvas-renderer";
import type { CurveKey } from "../textures";

const W = 96;
const H = 54;
const BINS = 64;
const EVERY_MS = 250;

type Histogram = Record<CurveKey, Float32Array>;

/** Four histograms (Y', R, G, B) of RGBA pixels, each scaled to its tallest bin (square root: a dark frame still shows). */
export function histogramOf(data: Uint8ClampedArray): Histogram {
	const out: Histogram = { curveM: new Float32Array(BINS), curveR: new Float32Array(BINS), curveG: new Float32Array(BINS), curveB: new Float32Array(BINS) };
	const bin = (v: number) => Math.min(BINS - 1, Math.floor((v / 256) * BINS));
	for (let i = 0; i < data.length; i += 4) {
		const r = data[i];
		const g = data[i + 1];
		const b = data[i + 2];
		out.curveR[bin(r)]++;
		out.curveG[bin(g)]++;
		out.curveB[bin(b)]++;
		out.curveM[bin(KR * r + KG * g + KB * b)]++;
	}
	for (const row of Object.values(out)) {
		let max = 0;
		for (const v of row) max = Math.max(max, Math.sqrt(v));
		for (let k = 0; k < row.length; k++) row[k] = max > 0 ? Math.sqrt(row[k]) / max : 0;
	}
	return out;
}

function useFrameHistogram(): Histogram | null {
	const [hist, setHist] = useState<Histogram | null>(null);
	useEffect(() => {
		let last = 0;
		const copy = document.createElement("canvas");
		copy.width = W;
		copy.height = H;
		const ctx = copy.getContext("2d", { willReadFrequently: true });
		const untap = onCompositorFrame((frame) => {
			if (frame.exporting || !ctx) return;
			const now = performance.now();
			if (now - last < EVERY_MS) return;
			last = now;
			ctx.drawImage(frame.canvas, 0, 0, W, H);
			setHist(histogramOf(ctx.getImageData(0, 0, W, H).data));
		});
		requestCompositorRedraw();
		return untap;
	}, []);
	return hist;
}

/** The histogram as an area in the curve field's 0…100 view box. */
export function CurveHistogram({ channel }: { channel: CurveKey }) {
	const hist = useFrameHistogram();
	if (!hist) return null;
	const row = hist[channel];
	const step = 100 / BINS;
	let d = "M0,100";
	for (let k = 0; k < BINS; k++) d += ` L${(k * step).toFixed(2)},${(100 - row[k] * 92).toFixed(2)} L${((k + 1) * step).toFixed(2)},${(100 - row[k] * 92).toFixed(2)}`;
	d += " L100,100 Z";
	return <path d={d} fill="rgba(255,255,255,.07)" stroke="none" data-grade-curve-histogram={channel} pointerEvents="none" />;
}
