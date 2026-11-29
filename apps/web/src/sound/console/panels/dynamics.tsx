"use client";

// The compressor's and the gate's panel: the static curve (the kernel's own, makeup included) with a dot at the level
// its detector hears now, the gain reduction with ten seconds of history, and every setting.
import { useRef } from "react";
import { useEditor } from "@/editor/use-editor";
import { useT } from "@/i18n";
import type { MixInsert } from "@/timeline/types";
import { fitCanvas, themeColor, useFrameLoop, useInsertEditor, useStripMessages } from "../hooks";
import { pageKernel } from "../kernel";
import { processorOf } from "../registry";
import { ParamRow, ReductionMeter } from "./parts";

export function DynamicsPanel({ stripId, insert }: { stripId: string; insert: MixInsert }) {
	const editor = useEditor();
	const t = useT();
	const edit = useInsertEditor(stripId, insert);
	const canvas = useRef<HTMLCanvasElement>(null);
	const valuesRef = useRef(edit.values);
	const dirty = useRef(true);
	if (valuesRef.current !== edit.values) {
		valuesRef.current = edit.values;
		dirty.current = true;
	}
	const level = useRef(Number.NEGATIVE_INFINITY);
	useStripMessages(stripId, (message) => {
		const db = message.level?.[insert.id];
		if (typeof db === "number") {
			level.current = db;
			dirty.current = true;
		}
	});
	const lo = insert.type === "gate" ? -80 : -60;

	useFrameLoop(
		() => {
			if (!canvas.current || !dirty.current) return;
			dirty.current = false;
			const fit = fitCanvas(canvas.current);
			if (!fit) return;
			const { ctx, w, h } = fit;
			const el = canvas.current;
			const fg = themeColor(el, "--foreground");
			const accent = themeColor(el, "--primary");
			const span = 0 - lo;
			const x = (db: number) => ((db - lo) / span) * w;
			const y = (db: number) => h - ((Math.max(lo, Math.min(12, db)) - lo) / (span + 12)) * h;
			ctx.strokeStyle = fg;
			ctx.lineWidth = 1;
			ctx.globalAlpha = 0.08;
			for (let db = lo; db <= 0; db += 12) {
				ctx.beginPath();
				ctx.moveTo(x(db) + 0.5, 0);
				ctx.lineTo(x(db) + 0.5, h);
				ctx.moveTo(0, y(db) + 0.5);
				ctx.lineTo(w, y(db) + 0.5);
				ctx.stroke();
			}
			// the unity line
			ctx.globalAlpha = 0.18;
			ctx.beginPath();
			ctx.moveTo(0, y(lo));
			ctx.lineTo(w, y(0));
			ctx.stroke();
			const kernel = pageKernel();
			const v = valuesRef.current;
			const curve = (inDb: number) => {
				try {
					return kernel.curve(insert.type, v, inDb);
				} catch {
					return inDb;
				}
			};
			ctx.globalAlpha = 1;
			ctx.strokeStyle = accent;
			ctx.lineWidth = 1.6;
			ctx.beginPath();
			for (let i = 0; i <= w; i += 2) {
				const inDb = lo + (i / w) * span;
				const yy = y(curve(inDb));
				if (i === 0) ctx.moveTo(i, yy);
				else ctx.lineTo(i, yy);
			}
			ctx.stroke();
			// threshold
			const threshold = v.threshold;
			if (Number.isFinite(threshold)) {
				ctx.globalAlpha = 0.35;
				ctx.setLineDash([3, 3]);
				ctx.beginPath();
				ctx.moveTo(x(threshold) + 0.5, 0);
				ctx.lineTo(x(threshold) + 0.5, h);
				ctx.stroke();
				ctx.setLineDash([]);
			}
			const now = level.current;
			if (Number.isFinite(now) && now > lo && editor.playback.getIsPlaying()) {
				ctx.globalAlpha = 1;
				ctx.fillStyle = fg;
				ctx.beginPath();
				ctx.arc(x(Math.min(0, now)), y(curve(Math.min(0, now))), 4, 0, Math.PI * 2);
				ctx.fill();
			}
			ctx.globalAlpha = 0.45;
			ctx.fillStyle = fg;
			ctx.font = "9px ui-sans-serif, system-ui";
			ctx.fillText(String(lo), 2, h - 3);
			ctx.fillText("0", w - 8, h - 3);
			ctx.globalAlpha = 1;
		},
		() => editor.playback.getIsPlaying() || dirty.current,
	);

	const def = processorOf(insert.type);
	return (
		<div className="flex h-full min-h-0 gap-2" data-console-dyn-panel={insert.id}>
			<canvas ref={canvas} data-console-curve={insert.id} aria-label={t(def?.name ?? insert.type)} className="bg-foreground/[0.03] aspect-square h-full shrink-0 rounded-sm" />
			<ReductionMeter stripId={stripId} insertId={insert.id} className="h-full w-[120px] shrink-0" />
			<div className="min-w-0 flex-1 overflow-y-auto">
				<ParamRow specs={def?.params ?? []} edit={edit} insertId={insert.id} />
			</div>
		</div>
	);
}
