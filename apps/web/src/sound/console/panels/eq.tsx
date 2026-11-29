"use client";

// The equalizer's panel: the live spectrum behind (the kernel's probe after the equalizer, or the strip's analyser),
// the summed curve and the selected band's own curve — both computed by the kernel that makes the sound — and a node
// per band: drag for frequency and gain, ⌥-drag or the wheel for Q, double-click on a node resets its gain,
// double-click on empty space switches on a free band there, right-click picks the band's shape.
import { useEffect, useMemo, useRef, useState } from "react";
import type { MeterTap } from "@/core/managers/audio-manager";
import { useEditor } from "@/editor/use-editor";
import { useT } from "@/i18n";
import type { MixInsert } from "@/timeline/types";
import { cn } from "@/utils/ui";
import { ChoiceKeys, Key, ParamKnob, formatHz } from "../controls";
import { fitCanvas, themeColor, useFrameLoop, useInsertEditor, useProbe, useStripMessages } from "../hooks";
import { pageKernel } from "../kernel";
import { EQ_BANDS, EQ_BAND_TYPES, eqBandParams, eqKey, paramOf } from "../registry";

const F_MIN = 20;
const F_MAX = 20000;
const DB_RANGE = 24;
const LX = Math.log(F_MIN);
const RX = Math.log(F_MAX);
const CUTS = new Set([3, 4]);
const NOTCH = 5;

const xOf = (f: number, w: number) => ((Math.log(Math.max(F_MIN, f)) - LX) / (RX - LX)) * w;
const fOf = (x: number, w: number) => Math.exp(LX + (Math.min(w, Math.max(0, x)) / w) * (RX - LX));
const yOf = (db: number, h: number) => h / 2 - (db / DB_RANGE) * (h / 2 - 6);
const dbOf = (y: number, h: number) => ((h / 2 - y) / (h / 2 - 6)) * DB_RANGE;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const round = (v: number, step: number) => Math.round(v / step) * step;

export function EqPanel({ stripId, insert }: { stripId: string; insert: MixInsert }) {
	const editor = useEditor();
	const t = useT();
	const edit = useInsertEditor(stripId, insert);
	const values = edit.values;
	const canvas = useRef<HTMLCanvasElement>(null);
	const [band, setBand] = useState(() => {
		for (let b = 1; b <= EQ_BANDS; b++) if (values[eqKey(b, "on")] > 0.5) return b;
		return 1;
	});
	const [menu, setMenu] = useState<{ band: number; x: number; y: number } | null>(null);
	const valuesRef = useRef(values);
	valuesRef.current = values;
	const bandRef = useRef(band);
	bandRef.current = band;
	const dirty = useRef(true);
	// biome-ignore lint/correctness/useExhaustiveDependencies: a new picture when the settings or the band change
	useEffect(() => {
		dirty.current = true;
	}, [values, band]);

	// the spectrum after the equalizer: the kernel's probe; the strip's analyser while the probe says nothing
	useProbe(stripId, insert.id, true);
	const spectrum = useRef<{ data: Float32Array | null; at: number }>({ data: null, at: 0 });
	useStripMessages(stripId, (message) => {
		if (!message.spectrum) return;
		spectrum.current = { data: message.spectrum, at: performance.now() };
		dirty.current = true;
	});
	const tap = useRef<MeterTap | null>(null);
	const fallback = useRef<{ buf: Float32Array<ArrayBuffer>; sum: Float32Array } | null>(null);
	useEffect(() => () => tap.current?.release(), []);

	const freqs = useRef<Float32Array>(new Float32Array(0));
	const out = useRef<Float32Array>(new Float32Array(0));
	const one = useRef<Float32Array>(new Float32Array(0));

	const nodes = useRef<Array<{ band: number; x: number; y: number }>>([]);

	useFrameLoop(
		() => {
			const playing = editor.playback.getIsPlaying();
			if (!canvas.current || (!dirty.current && !playing)) return;
			dirty.current = false;
			const fit = fitCanvas(canvas.current);
			if (!fit) return;
			const { ctx, w, h } = fit;
			const el = canvas.current;
			const fg = themeColor(el, "--foreground");
			const accent = themeColor(el, "--primary");
			const rate = editor.audio.getSampleRate();
			const v = valuesRef.current;
			// grid
			ctx.strokeStyle = fg;
			ctx.lineWidth = 1;
			ctx.globalAlpha = 0.08;
			for (const f of [50, 100, 200, 500, 1000, 2000, 5000, 10000]) {
				const x = Math.round(xOf(f, w)) + 0.5;
				ctx.beginPath();
				ctx.moveTo(x, 0);
				ctx.lineTo(x, h);
				ctx.stroke();
			}
			for (const db of [-12, 0, 12]) {
				const y = Math.round(yOf(db, h)) + 0.5;
				ctx.globalAlpha = db === 0 ? 0.18 : 0.08;
				ctx.beginPath();
				ctx.moveTo(0, y);
				ctx.lineTo(w, y);
				ctx.stroke();
			}
			ctx.globalAlpha = 0.45;
			ctx.fillStyle = fg;
			ctx.font = "9px ui-sans-serif, system-ui";
			for (const f of [100, 1000, 10000]) ctx.fillText(formatHz(f), xOf(f, w) + 2, h - 3);
			for (const db of [-12, 12]) ctx.fillText(db > 0 ? `+${db}` : `−${-db}`, 2, yOf(db, h) - 2);
			// spectrum
			let data = spectrum.current.data;
			const fresh = data && performance.now() - spectrum.current.at < 500;
			let binHz = data ? rate / (2 * data.length) : 0;
			if (!fresh && playing) {
				tap.current ??= editor.audio.acquireStripMeter(stripId);
				const a = tap.current?.analysers;
				if (a) {
					const n = a[0].frequencyBinCount;
					if (!fallback.current || fallback.current.buf.length !== n) fallback.current = { buf: new Float32Array(n), sum: new Float32Array(n) };
					const fb = fallback.current;
					a[0].getFloatFrequencyData(fb.buf);
					fb.sum.set(fb.buf);
					a[1].getFloatFrequencyData(fb.buf);
					for (let i = 0; i < n; i++) fb.sum[i] = Math.max(fb.sum[i], fb.buf[i]);
					data = fb.sum;
					binHz = rate / (2 * n);
				}
			} else if (!fresh) data = null;
			if (data && binHz > 0) {
				ctx.globalAlpha = 0.18;
				ctx.fillStyle = fg;
				ctx.beginPath();
				ctx.moveTo(0, h);
				for (let x = 0; x <= w; x += 2) {
					const k = Math.min(data.length - 1, Math.max(1, Math.round(fOf(x, w) / binHz)));
					// −90 … 0 dBFS over the height
					const db = Number.isFinite(data[k]) ? data[k] : -120;
					ctx.lineTo(x, h - clamp((db + 90) / 90, 0, 1) * h);
				}
				ctx.lineTo(w, h);
				ctx.closePath();
				ctx.fill();
			}
			// curves
			const n = Math.max(2, Math.floor(w / 2));
			if (freqs.current.length !== n) {
				freqs.current = new Float32Array(n);
				out.current = new Float32Array(n);
				one.current = new Float32Array(n);
				for (let i = 0; i < n; i++) freqs.current[i] = fOf((i / (n - 1)) * w, w);
			}
			const kernel = pageKernel();
			const draw = (curve: Float32Array, alpha: number, width: number, color: string) => {
				ctx.globalAlpha = alpha;
				ctx.strokeStyle = color;
				ctx.lineWidth = width;
				ctx.beginPath();
				for (let i = 0; i < n; i++) {
					const x = (i / (n - 1)) * w;
					const y = clamp(yOf(curve[i], h), 0, h);
					if (i === 0) ctx.moveTo(x, y);
					else ctx.lineTo(x, y);
				}
				ctx.stroke();
			};
			try {
				if (v[eqKey(bandRef.current, "on")] > 0.5) {
					kernel.response("eq", v, rate, freqs.current, one.current, bandRef.current);
					draw(one.current, 0.5, 1, accent);
				}
				kernel.response("eq", v, rate, freqs.current, out.current);
				draw(out.current, 1, 1.6, accent);
			} catch {}
			// nodes
			const list: Array<{ band: number; x: number; y: number }> = [];
			for (let b = 1; b <= EQ_BANDS; b++) {
				if (v[eqKey(b, "on")] <= 0.5) continue;
				const type = Math.round(v[eqKey(b, "type")]);
				const x = xOf(v[eqKey(b, "freq")], w);
				const y = CUTS.has(type) || type === NOTCH ? yOf(0, h) : yOf(v[eqKey(b, "gain")], h);
				list.push({ band: b, x, y });
				ctx.globalAlpha = 1;
				ctx.beginPath();
				ctx.arc(x, y, b === bandRef.current ? 6 : 4.5, 0, Math.PI * 2);
				ctx.fillStyle = b === bandRef.current ? accent : fg;
				ctx.fill();
				ctx.fillStyle = themeColor(el, "--background");
				ctx.font = "bold 8px ui-sans-serif, system-ui";
				ctx.fillText(String(b), x - 2.3, y + 2.8);
			}
			ctx.globalAlpha = 1;
			nodes.current = list;
			const text = JSON.stringify(list.map((node) => ({ band: node.band, x: Math.round(node.x), y: Math.round(node.y) })));
			if (el.dataset.eqNodes !== text) el.dataset.eqNodes = text;
		},
		() => editor.playback.getIsPlaying() || dirty.current,
	);

	const drag = useRef<{ band: number; moved: boolean; patch: Record<string, number>; q: boolean; y: number; q0: number } | null>(null);
	const wheel = useRef<{ patch: Record<string, number>; timer: ReturnType<typeof setTimeout> | null }>({ patch: {}, timer: null });
	const commitRef = useRef(edit.commit);
	commitRef.current = edit.commit;
	// a wheel gesture left unfinished when the panel closes is stored, not lost
	useEffect(
		() => () => {
			const w = wheel.current;
			if (!w.timer) return;
			clearTimeout(w.timer);
			commitRef.current(w.patch);
		},
		[],
	);
	const hit = (x: number, y: number) => {
		let best: { band: number; d: number } | null = null;
		for (const node of nodes.current) {
			const d = Math.hypot(node.x - x, node.y - y);
			if (d <= 9 && (!best || d < best.d)) best = { band: node.band, d };
		}
		return best?.band ?? null;
	};
	const local = (event: React.PointerEvent | React.MouseEvent) => {
		const r = (event.currentTarget as HTMLElement).getBoundingClientRect();
		return { x: event.clientX - r.left, y: event.clientY - r.top, w: r.width, h: r.height };
	};
	const freqSpec = paramOf("eq", eqKey(1, "freq"));
	const qSpec = paramOf("eq", eqKey(1, "q"));

	const bandSpecs = useMemo(() => eqBandParams(band), [band]);
	const type = Math.round(values[eqKey(band, "type")] ?? 0);
	const shown = bandSpecs.filter((spec) => {
		if (spec.key.endsWith(".on") || spec.key.endsWith(".type")) return false;
		if (spec.key.endsWith(".gain")) return !CUTS.has(type) && type !== NOTCH;
		if (spec.key.endsWith(".slope")) return CUTS.has(type);
		return true;
	});
	const outputSpec = paramOf("eq", "output");

	return (
		<div className="flex h-full min-h-0 gap-2" data-console-eq-panel={insert.id}>
			<div className="relative min-w-0 flex-1">
				<canvas
					ref={canvas}
					data-console-eq={insert.id}
					aria-label={t("Equalizer")}
					className="bg-foreground/[0.03] h-full w-full touch-none rounded-sm"
					onPointerDown={(event) => {
						if (event.button !== 0) return;
						const p = local(event);
						const b = hit(p.x, p.y);
						if (b === null) return;
						event.preventDefault();
						event.currentTarget.setPointerCapture(event.pointerId);
						setBand(b);
						drag.current = { band: b, moved: false, patch: {}, q: event.altKey, y: p.y, q0: valuesRef.current[eqKey(b, "q")] };
					}}
					onPointerMove={(event) => {
						const d = drag.current;
						if (!d || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
						const p = local(event);
						const patch: Record<string, number> = {};
						if (d.q && qSpec) {
							patch[eqKey(d.band, "q")] = clamp(round(d.q0 * 2 ** ((d.y - p.y) / 40), 0.01), qSpec.min, qSpec.max);
						} else {
							if (freqSpec) patch[eqKey(d.band, "freq")] = clamp(Math.round(fOf(p.x, p.w)), freqSpec.min, freqSpec.max);
							const bt = Math.round(valuesRef.current[eqKey(d.band, "type")]);
							if (!CUTS.has(bt) && bt !== NOTCH) patch[eqKey(d.band, "gain")] = clamp(round(dbOf(p.y, p.h), 0.1), -DB_RANGE, DB_RANGE);
						}
						d.moved = true;
						d.patch = { ...d.patch, ...patch };
						edit.live(patch);
					}}
					onPointerUp={(event) => {
						const d = drag.current;
						drag.current = null;
						if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
						if (d?.moved) edit.commit(d.patch);
					}}
					onWheel={(event) => {
						const p = local(event);
						const b = hit(p.x, p.y);
						if (b === null || !qSpec) return;
						const q = clamp(round(valuesRef.current[eqKey(b, "q")] * 2 ** (-event.deltaY / 400), 0.01), qSpec.min, qSpec.max);
						// heard while the wheel turns; stored once it rests (one gesture = one undo step)
						edit.live({ [eqKey(b, "q")]: q });
						wheel.current.patch = { ...wheel.current.patch, [eqKey(b, "q")]: q };
						if (wheel.current.timer) clearTimeout(wheel.current.timer);
						wheel.current.timer = setTimeout(() => {
							const patch = wheel.current.patch;
							wheel.current = { patch: {}, timer: null };
							edit.commit(patch);
						}, 350);
					}}
					onDoubleClick={(event) => {
						const p = local(event);
						const b = hit(p.x, p.y);
						if (b !== null) {
							edit.commit({ [eqKey(b, "gain")]: 0 });
							return;
						}
						for (let free = 1; free <= EQ_BANDS; free++) {
							if (valuesRef.current[eqKey(free, "on")] > 0.5) continue;
							edit.commit({ [eqKey(free, "on")]: 1, [eqKey(free, "type")]: 0, [eqKey(free, "freq")]: Math.round(fOf(p.x, p.w)), [eqKey(free, "gain")]: clamp(round(dbOf(p.y, p.h), 0.1), -DB_RANGE, DB_RANGE), [eqKey(free, "q")]: 1 });
							setBand(free);
							return;
						}
					}}
					onContextMenu={(event) => {
						const p = local(event);
						const b = hit(p.x, p.y);
						if (b === null) return;
						event.preventDefault();
						setBand(b);
						setMenu({ band: b, x: p.x, y: p.y });
					}}
				/>
				{menu && (
					<div className="bg-popover absolute z-10 flex flex-col rounded-md border p-0.5 text-[11px] shadow-md" style={{ left: Math.max(0, menu.x - 10), top: Math.max(0, menu.y - 10) }} onPointerLeave={() => setMenu(null)}>
						{EQ_BAND_TYPES.map((option, index) => (
							<button
								key={option.value}
								type="button"
								data-console-eq-type={option.value}
								className={cn("hover:bg-accent h-6 cursor-pointer rounded-sm px-2 text-left", Math.round(values[eqKey(menu.band, "type")]) === index && "text-primary")}
								onClick={() => {
									edit.commit({ [eqKey(menu.band, "type")]: index });
									setMenu(null);
								}}
							>
								{t(option.label)}
							</button>
						))}
					</div>
				)}
			</div>
			<div className="flex w-[262px] shrink-0 flex-col gap-1.5">
				<div className="flex gap-px" role="tablist" aria-label={t("Bands")}>
					{Array.from({ length: EQ_BANDS }, (_, i) => i + 1).map((b) => (
						<button
							key={b}
							type="button"
							role="tab"
							aria-selected={b === band}
							data-console-eq-band={b}
							onClick={() => setBand(b)}
							className={cn("relative h-6 flex-1 cursor-pointer rounded-sm text-[11px]", b === band ? "bg-foreground/15 text-foreground" : "text-muted-foreground hover:bg-foreground/[0.07]")}
						>
							{b}
							{values[eqKey(b, "on")] > 0.5 && <span className="bg-primary absolute top-[2px] right-[2px] size-[4px] rounded-full" />}
						</button>
					))}
				</div>
				<div className="flex items-end gap-1.5">
					<div className="flex flex-col items-center gap-px">
						<span className="text-muted-foreground text-[9px] leading-[11px]">{t("Band {n}", { n: band })}</span>
						<Key on={values[eqKey(band, "on")] > 0.5} tone="accent" label={t("On")} data-console-param={`${insert.id}-${eqKey(band, "on")}`} onClick={() => edit.commit({ [eqKey(band, "on")]: values[eqKey(band, "on")] > 0.5 ? 0 : 1 })}>
							{values[eqKey(band, "on")] > 0.5 ? t("On") : t("Off")}
						</Key>
					</div>
					{(() => {
						const spec = paramOf("eq", eqKey(band, "type"));
						return spec ? <ChoiceKeys spec={{ ...spec, options: spec.options?.map((o) => ({ ...o, label: SHORT_TYPE[o.value] ?? o.label })) }} value={type} dataId={`${insert.id}-${eqKey(band, "type")}`} onChange={(index) => edit.commit({ [eqKey(band, "type")]: index })} /> : null;
					})()}
				</div>
				<div className="flex flex-wrap items-end gap-1.5">
					{shown.map((spec) => (
						<ParamKnob key={spec.key} spec={spec} value={values[spec.key] ?? spec.default} dataId={`${insert.id}-${spec.key}`} onLive={(v) => edit.live({ [spec.key]: v })} onCommit={(v) => edit.commit({ [spec.key]: v })} />
					))}
					{outputSpec && <ParamKnob spec={outputSpec} value={values.output ?? 0} dataId={`${insert.id}-output`} onLive={(v) => edit.live({ output: v })} onCommit={(v) => edit.commit({ output: v })} />}
				</div>
			</div>
		</div>
	);
}

/** The shapes as a row of keys has room for them. */
const SHORT_TYPE: Record<string, string> = { bell: "Bell", lowshelf: "LS", highshelf: "HS", highpass: "LC", lowpass: "HC", notch: "Notch" };
