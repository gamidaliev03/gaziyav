"use client";

// The master's Spectrum and Phase tabs: read from the programme after the master (the level meter's own tap), drawn
// on canvases while the film plays, nothing while it rests.
import { useEffect, useRef } from "react";
import type { MeterTap } from "@/core/managers/audio-manager";
import { useEditor } from "@/editor/use-editor";
import { useT } from "@/i18n";
import { formatHz } from "./controls";
import { fitCanvas, themeColor, useFrameLoop } from "./hooks";
import { MASTER_STRIP } from "./model";

function useMasterTap() {
	const editor = useEditor();
	const tap = useRef<MeterTap | null>(null);
	useEffect(
		() => () => {
			tap.current?.release();
			tap.current = null;
		},
		[],
	);
	return () => {
		if (!editor.playback.getIsPlaying()) return null;
		tap.current ??= editor.audio.acquireStripMeter(MASTER_STRIP);
		return tap.current;
	};
}

export function SpectrumScope() {
	const editor = useEditor();
	const canvas = useRef<HTMLCanvasElement>(null);
	const take = useMasterTap();
	const bufs = useRef<{ l: Float32Array<ArrayBuffer>; r: Float32Array<ArrayBuffer>; hold: Float32Array } | null>(null);
	useFrameLoop(
		() => {
			const el = canvas.current;
			if (!el) return;
			const fit = fitCanvas(el);
			if (!fit) return;
			const { ctx, w, h } = fit;
			const fg = themeColor(el, "--foreground");
			const accent = themeColor(el, "--primary");
			const lx = Math.log(20);
			const rx = Math.log(20000);
			const xOf = (f: number) => ((Math.log(f) - lx) / (rx - lx)) * w;
			ctx.strokeStyle = fg;
			ctx.globalAlpha = 0.08;
			for (const f of [50, 100, 200, 500, 1000, 2000, 5000, 10000]) {
				ctx.beginPath();
				ctx.moveTo(Math.round(xOf(f)) + 0.5, 0);
				ctx.lineTo(Math.round(xOf(f)) + 0.5, h);
				ctx.stroke();
			}
			ctx.globalAlpha = 0.45;
			ctx.fillStyle = fg;
			ctx.font = "9px ui-sans-serif, system-ui";
			for (const f of [100, 1000, 10000]) ctx.fillText(formatHz(f), xOf(f) + 2, h - 3);
			const tap = take();
			if (!tap) return;
			const n = tap.analysers[0].frequencyBinCount;
			if (!bufs.current || bufs.current.l.length !== n) bufs.current = { l: new Float32Array(n), r: new Float32Array(n), hold: new Float32Array(n).fill(-120) };
			const b = bufs.current;
			tap.analysers[0].getFloatFrequencyData(b.l);
			tap.analysers[1].getFloatFrequencyData(b.r);
			const binHz = editor.audio.getSampleRate() / (2 * n);
			const yOf = (db: number) => h - Math.max(0, Math.min(1, (db + 96) / 96)) * h;
			ctx.globalAlpha = 0.3;
			ctx.fillStyle = accent;
			ctx.beginPath();
			ctx.moveTo(0, h);
			for (let x = 0; x <= w; x += 2) {
				const k = Math.max(1, Math.min(n - 1, Math.round(Math.exp(lx + (x / w) * (rx - lx)) / binHz)));
				const db = Math.max(b.l[k], b.r[k]);
				b.hold[k] = Math.max(db, b.hold[k] - 0.4);
				ctx.lineTo(x, yOf(db));
			}
			ctx.lineTo(w, h);
			ctx.closePath();
			ctx.fill();
			ctx.globalAlpha = 0.8;
			ctx.strokeStyle = accent;
			ctx.beginPath();
			for (let x = 0; x <= w; x += 2) {
				const k = Math.max(1, Math.min(n - 1, Math.round(Math.exp(lx + (x / w) * (rx - lx)) / binHz)));
				if (x === 0) ctx.moveTo(x, yOf(b.hold[k]));
				else ctx.lineTo(x, yOf(b.hold[k]));
			}
			ctx.stroke();
			ctx.globalAlpha = 1;
		},
		() => editor.playback.getIsPlaying(),
	);
	return <canvas ref={canvas} data-console-spectrum="" aria-hidden className="bg-foreground/[0.03] h-full w-full rounded-sm" />;
}

export function PhaseScope() {
	const editor = useEditor();
	const t = useT();
	const gonio = useRef<HTMLCanvasElement>(null);
	const bar = useRef<HTMLDivElement>(null);
	const value = useRef<HTMLSpanElement>(null);
	const take = useMasterTap();
	const bufs = useRef<{ l: Float32Array<ArrayBuffer>; r: Float32Array<ArrayBuffer> } | null>(null);
	const smooth = useRef(0);
	useFrameLoop(
		() => {
			const el = gonio.current;
			if (!el) return;
			const fit = fitCanvas(el);
			if (!fit) return;
			const { ctx, w, h } = fit;
			const fg = themeColor(el, "--foreground");
			const accent = themeColor(el, "--primary");
			const c = Math.min(w, h) / 2;
			const cx = w / 2;
			const cy = h / 2;
			ctx.strokeStyle = fg;
			ctx.globalAlpha = 0.12;
			ctx.beginPath();
			ctx.moveTo(cx, cy - c);
			ctx.lineTo(cx, cy + c);
			ctx.moveTo(cx - c, cy);
			ctx.lineTo(cx + c, cy);
			ctx.stroke();
			const tap = take();
			if (!tap) return;
			const n = tap.analysers[0].fftSize;
			if (!bufs.current || bufs.current.l.length !== n) bufs.current = { l: new Float32Array(n), r: new Float32Array(n) };
			const { l, r } = bufs.current;
			tap.analysers[0].getFloatTimeDomainData(l);
			tap.analysers[1].getFloatTimeDomainData(r);
			let lr = 0;
			let ll = 0;
			let rr = 0;
			ctx.globalAlpha = 0.5;
			ctx.fillStyle = accent;
			for (let i = 0; i < n; i++) {
				lr += l[i] * r[i];
				ll += l[i] * l[i];
				rr += r[i] * r[i];
				if (i % 2) continue;
				// mid up, side across
				const side = (l[i] - r[i]) * 0.7071;
				const mid = (l[i] + r[i]) * 0.7071;
				ctx.fillRect(cx + side * c, cy - mid * c, 1, 1);
			}
			ctx.globalAlpha = 1;
			const corr = ll > 1e-9 && rr > 1e-9 ? lr / Math.sqrt(ll * rr) : 0;
			smooth.current += (corr - smooth.current) * 0.2;
			const s = smooth.current;
			if (bar.current) {
				bar.current.style.left = `${Math.min(s, 0) * 50 + 50}%`;
				bar.current.style.width = `${Math.abs(s) * 50}%`;
			}
			if (value.current) value.current.textContent = s.toFixed(2);
		},
		() => editor.playback.getIsPlaying(),
	);
	return (
		<div className="flex h-full min-h-0 flex-col gap-1.5" data-console-phase="">
			<canvas ref={gonio} aria-hidden className="bg-foreground/[0.03] min-h-0 w-full flex-1 rounded-sm" />
			<div className="flex items-center gap-1.5 text-[9px]">
				<span className="text-muted-foreground">{t("Correlation")}</span>
				<span className="text-muted-foreground">−1</span>
				<div className="bg-foreground/[0.08] relative h-[6px] flex-1 rounded-full">
					<div className="bg-foreground/30 absolute top-0 left-1/2 h-full w-px" />
					<div ref={bar} className="bg-primary absolute top-0 h-full rounded-full" style={{ left: "50%", width: 0 }} />
				</div>
				<span className="text-muted-foreground">+1</span>
				<span ref={value} data-console-corr="" className="w-7 text-right tabular-nums">
					0.00
				</span>
			</div>
		</div>
	);
}
