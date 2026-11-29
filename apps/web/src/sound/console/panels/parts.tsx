"use client";

// Pieces the processor panels share: the knobs of a list of settings, a gain-reduction meter with ten seconds of
// history, all painted from the kernel's messages.
import { useRef } from "react";
import { useEditor } from "@/editor/use-editor";
import { useT } from "@/i18n";
import { ChoiceKeys, Key, ParamKnob } from "../controls";
import { type InsertEditor, fitCanvas, themeColor, useFrameLoop, useStripMessages } from "../hooks";
import type { ParamSpec } from "../registry";

/** One control per setting: a knob for a number, a key for a switch, keys for a choice. */
export function ParamRow({ specs, edit, insertId }: { specs: readonly ParamSpec[]; edit: InsertEditor; insertId: string }) {
	const t = useT();
	return (
		<div className="flex flex-wrap items-end gap-x-1.5 gap-y-2">
			{specs.map((spec) => {
				const value = edit.values[spec.key] ?? spec.default;
				if (spec.kind === "choice") return <ChoiceKeys key={spec.key} spec={spec} value={value} dataId={`${insertId}-${spec.key}`} onChange={(index) => edit.commit({ [spec.key]: index })} />;
				if (spec.kind === "toggle")
					return (
						<div key={spec.key} className="flex flex-col items-center gap-px">
							<span className="text-muted-foreground text-[9px] leading-[11px]">{t(spec.label)}</span>
							<Key on={value > 0.5} tone="accent" label={t(spec.label)} data-console-param={`${insertId}-${spec.key}`} onClick={() => edit.commit({ [spec.key]: value > 0.5 ? 0 : 1 })}>
								{value > 0.5 ? t("On") : t("Off")}
							</Key>
						</div>
					);
				return <ParamKnob key={spec.key} spec={spec} value={value} dataId={`${insertId}-${spec.key}`} onLive={(v) => edit.live({ [spec.key]: v })} onCommit={(v) => edit.commit({ [spec.key]: v })} />;
			})}
		</div>
	);
}

const HISTORY = 300;
/** dB at the bottom of the reduction history. */
const GR_RANGE = 24;

/** The insert's gain reduction now (a bar) and over the last ten seconds (a trace), from the kernel's messages. */
export function ReductionMeter({ stripId, insertId, className }: { stripId: string; insertId: string; className?: string }) {
	const editor = useEditor();
	const t = useT();
	const canvas = useRef<HTMLCanvasElement>(null);
	const text = useRef<HTMLSpanElement>(null);
	const ring = useRef({ values: new Float32Array(HISTORY), at: 0, last: 0, changed: true });
	useStripMessages(stripId, (message) => {
		if (!message.gr) return;
		const db = Math.min(0, message.gr[insertId] ?? 0);
		const r = ring.current;
		r.values[r.at] = db;
		r.at = (r.at + 1) % HISTORY;
		r.last = db;
		r.changed = true;
	});
	useFrameLoop(
		() => {
			const r = ring.current;
			if (!r.changed || !canvas.current) return;
			r.changed = false;
			const fit = fitCanvas(canvas.current);
			if (text.current) text.current.textContent = r.last < -0.05 ? r.last.toFixed(1) : "0.0";
			if (!fit) return;
			const { ctx, w, h } = fit;
			const barW = 6;
			const histW = w - barW - 4;
			ctx.fillStyle = themeColor(canvas.current, "--foreground");
			ctx.globalAlpha = 0.07;
			ctx.fillRect(0, 0, histW, h);
			ctx.fillRect(w - barW, 0, barW, h);
			ctx.globalAlpha = 0.9;
			ctx.fillStyle = themeColor(canvas.current, "--caution");
			ctx.beginPath();
			ctx.moveTo(0, 0);
			for (let i = 0; i < HISTORY; i++) {
				const v = r.values[(r.at + i) % HISTORY];
				ctx.lineTo((i / (HISTORY - 1)) * histW, (Math.min(GR_RANGE, -v) / GR_RANGE) * h);
			}
			ctx.lineTo(histW, 0);
			ctx.closePath();
			ctx.globalAlpha = 0.45;
			ctx.fill();
			ctx.globalAlpha = 1;
			ctx.fillRect(w - barW, 0, barW, (Math.min(GR_RANGE, -r.last) / GR_RANGE) * h);
		},
		() => editor.playback.getIsPlaying(),
	);
	return (
		<div className={className}>
			<div className="text-muted-foreground flex items-baseline justify-between text-[9px] leading-[11px]">
				<span>{t("Gain reduction")}</span>
				<span ref={text} data-console-gr={insertId} className="text-foreground/85 tabular-nums">
					0.0
				</span>
			</div>
			<canvas ref={canvas} aria-hidden className="mt-0.5 h-[calc(100%-14px)] w-full" />
		</div>
	);
}
