"use client";

// One primaries wheel (Lift, Gamma, Gain or Offset): the puck pushes the colour (Cb / Cr, no change of luma — the same
// directions as the vectorscope), the slider under it is the master, three fields are the exact R, G, B numbers.
// Drag moves the puck from where it is (⇧ fine), a double-click centres it, arrow keys nudge it.
import { useRef, useState } from "react";
import { Slider } from "@/components/ui/slider";
import type { ColorEdit } from "@/effects/components/color-controls";
import { useT } from "@/i18n";
import type { ParamValues } from "@/params";
import { cn } from "@/utils/ui";
import { nodeNumber, puckToRgb, type RGB, rgbToPuck, WHEEL_SPEC, type WheelId, wheelParam } from "../math";

/** The master slider's range (the fields take the whole range). */
const MASTER_RANGE: Record<WheelId, [number, number, number]> = {
	lift: [-0.5, 0.5, 0.001],
	gamma: [0.5, 1.5, 0.001],
	gain: [0, 2, 0.001],
	offset: [-0.5, 0.5, 0.001],
};
/** The wheels keep the names colourists say (the owner's decision, 27.11): not translated. */
const NAMES: Record<WheelId, string> = { lift: "Lift", gamma: "Gamma", gain: "Gain", offset: "Offset" };

const round = (v: number) => Math.round(v * 10000) / 10000;

// Each channel has room for its label and the longest display value, such as -1.00.
export const WHEEL_COLUMN_MIN = 3 * 48 + 2 * 6;

/** The ring's colours: the push each direction makes, around mid grey. */
const RING = (() => {
	const stops: string[] = [];
	for (let deg = 0; deg <= 360; deg += 30) {
		// CSS conic angles run clockwise from the top; the wheel's maths angle runs counter-clockwise from the right
		const a = ((90 - deg) * Math.PI) / 180;
		const d = puckToRgb(Math.cos(a), Math.sin(a), 0.32);
		const c = d.map((v) => Math.round(Math.min(1, Math.max(0, 0.5 + v)) * 255));
		stops.push(`rgb(${c[0]},${c[1]},${c[2]}) ${deg}deg`);
	}
	return `conic-gradient(${stops.join(",")})`;
})();

export function GradeWheel({ wheel, params, edit }: { wheel: WheelId; params: ParamValues; edit: ColorEdit }) {
	const t = useT();
	const spec = WHEEL_SPEC[wheel];
	const keys = [wheelParam(wheel, "R"), wheelParam(wheel, "G"), wheelParam(wheel, "B")];
	const masterKey = wheelParam(wheel, "M");
	const deltas = keys.map((k) => nodeNumber(params, k) - spec.neutral) as RGB;
	const [px, py] = rgbToPuck(deltas, spec.amount);
	const master = nodeNumber(params, masterKey);
	const changed = deltas.some((d) => Math.abs(d) > 1e-6) || Math.abs(master - spec.neutral) > 1e-6;
	const pad = useRef<HTMLDivElement>(null);
	const drag = useRef<{ x: number; y: number; px: number; py: number; luma: RGB } | null>(null);

	/** The channel values for a puck position, keeping the luma part the fields gave. */
	const valuesAt = (x: number, y: number, luma: RGB): ParamValues => {
		const len = Math.hypot(x, y);
		const k = len > 1 ? 1 / len : 1;
		const push = puckToRgb(x * k, y * k, spec.amount);
		return Object.fromEntries(keys.map((key, i) => [key, round(Math.min(spec.max, Math.max(spec.min, spec.neutral + luma[i] + push[i])))]));
	};
	const lumaPart = (): RGB => {
		const flat = puckToRgb(px, py, spec.amount);
		return deltas.map((d, i) => d - flat[i]) as RGB;
	};

	return (
		<div className="flex min-w-0 flex-1 flex-col items-center gap-1.5" data-grade-wheel={wheel}>
			<div className="flex h-6 w-full items-center justify-center gap-2">
				<span className="text-[11px] font-medium" data-no-translate>
					{NAMES[wheel]}
				</span>
				{changed && (
					<button
						type="button"
						data-grade-wheel-reset={wheel}
						title={t("Reset")}
						aria-label={`${t("Reset")} ${NAMES[wheel]}`}
						className="text-muted-foreground hover:text-foreground hover:bg-accent h-6 min-w-6 rounded-[6px] px-1.5 text-[11px]"
						onClick={() => edit.apply({ ...Object.fromEntries(keys.map((k) => [k, spec.neutral])), [masterKey]: spec.neutral })}
					>
						{t("Reset")}
					</button>
				)}
			</div>
			<div
				ref={pad}
				role="slider"
				tabIndex={0}
				aria-label={NAMES[wheel]}
				aria-valuemin={-100}
				aria-valuemax={100}
				aria-valuenow={Math.round(px * 100)}
				aria-valuetext={`${Math.round(px * 100)}, ${Math.round(py * 100)}`}
				data-grade-wheel-pad={wheel}
				className="relative aspect-square w-full max-w-[var(--gz-wheel,8.25rem)] cursor-crosshair touch-none rounded-full ring-1 ring-foreground/10 focus-visible:ring-2 focus-visible:ring-[var(--ring)] outline-none"
				// the centre is the surface the wheel lies on, in either look and variant (it was a fixed dark grey)
				style={{ background: `radial-gradient(circle, var(--popover) 0%, color-mix(in srgb, var(--popover) 60%, transparent) 48%, transparent 72%), ${RING}` }}
				onPointerDown={(event) => {
					if (event.button !== 0) return;
					event.currentTarget.setPointerCapture(event.pointerId);
					drag.current = { x: event.clientX, y: event.clientY, px, py, luma: lumaPart() };
					edit.start();
				}}
				onPointerMove={(event) => {
					const d = drag.current;
					const r = pad.current?.getBoundingClientRect();
					if (!d || !r) return;
					const scale = (event.shiftKey ? 0.25 : 1) / (r.width / 2);
					edit.preview(valuesAt(d.px + (event.clientX - d.x) * scale, d.py - (event.clientY - d.y) * scale, d.luma));
				}}
				onPointerUp={() => {
					if (!drag.current) return;
					drag.current = null;
					edit.end();
				}}
				onLostPointerCapture={() => {
					if (!drag.current) return;
					drag.current = null;
					edit.end();
				}}
				onDoubleClick={() => edit.apply(valuesAt(0, 0, lumaPart()))}
				onKeyDown={(event) => {
					const steps: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };
					const s = steps[event.key];
					if (!s) return;
					event.preventDefault();
					event.stopPropagation();
					const k = event.shiftKey ? 0.005 : 0.02;
					edit.apply(valuesAt(px + s[0] * k, py + s[1] * k, lumaPart()));
				}}
			>
				<span className="pointer-events-none absolute top-1/2 left-1/2 size-1 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white/30" />
				<span
					className="pointer-events-none absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border border-black/50 bg-white shadow"
					style={{ left: `${50 + Math.max(-1, Math.min(1, px)) * 50}%`, top: `${50 - Math.max(-1, Math.min(1, py)) * 50}%` }}
				/>
			</div>
			<Slider
				aria-label={`${NAMES[wheel]} · ${t("Master")}`}
				data-grade-wheel-master={wheel}
				className="h-6 w-full max-w-[var(--gz-wheel,8.25rem)]"
				min={MASTER_RANGE[wheel][0]}
				max={MASTER_RANGE[wheel][1]}
				step={MASTER_RANGE[wheel][2]}
				resetValue={spec.neutral}
				origin={spec.neutral}
				value={[Math.min(MASTER_RANGE[wheel][1], Math.max(MASTER_RANGE[wheel][0], master))]}
				onValueChange={([v]) => {
					edit.start();
					edit.preview({ [masterKey]: round(v) });
				}}
				onValueCommit={edit.end}
				onDoubleClick={() => edit.apply({ [masterKey]: spec.neutral })}
				trackClassName="relative h-[3px] w-full grow overflow-hidden rounded-full bg-[var(--track,rgba(255,255,255,.16))]"
				thumbSize={12}
				thumbClassName="block size-3 rounded-full border-0 bg-white shadow-[0_1px_3px_rgba(0,0,0,.55),0_0_0_.5px_rgba(0,0,0,.3)] focus-visible:ring-2 focus-visible:ring-[var(--ring)] outline-none"
			/>
			<div className="grid w-full grid-cols-3 gap-1.5" style={{ maxWidth: `max(var(--gz-wheel, 8.25rem), ${WHEEL_COLUMN_MIN}px)` }}>
				{keys.map((key, i) => (
					<NumberBox key={key} channel={"RGB"[i]} value={nodeNumber(params, key)} neutral={spec.neutral} min={spec.min} max={spec.max} onCommit={(v) => edit.apply({ [key]: round(v) })} dataKey={key} />
				))}
			</div>
		</div>
	);
}

/** A compact exact field: the channel letter and its number; Enter or leaving it applies, Esc gives up. */
export function NumberBox({
	channel,
	value,
	neutral,
	min,
	max,
	onCommit,
	dataKey,
}: {
	channel: string;
	value: number;
	neutral: number;
	min: number;
	max: number;
	onCommit: (value: number) => void;
	dataKey: string;
}) {
	const [draft, setDraft] = useState<string | null>(null);
	const cancelBlur = useRef(false);
	const shown = draft ?? value.toFixed(2);
	const commit = () => {
		const next = cancelBlur.current ? null : draft;
		cancelBlur.current = false;
		setDraft(null);
		if (next === null) return;
		const v = Number.parseFloat(next.replace(",", "."));
		if (Number.isFinite(v)) onCommit(Math.min(max, Math.max(min, v)));
	};
	return (
		<label className={cn("bg-foreground/[0.06] flex h-6 min-w-0 items-center gap-1 rounded-[4px] px-1", Math.abs(value - neutral) > 1e-6 && "text-foreground")}>
			<span className="text-muted-foreground shrink-0 text-[10px] font-medium" data-no-translate>
				{channel}
			</span>
			<input
				data-grade-field={dataKey}
				data-handles-escape
				inputMode="decimal"
				aria-label={`${dataKey}`}
				className="h-6 w-full min-w-0 bg-transparent text-right text-[11px] tabular-nums outline-none"
				value={shown}
				onFocus={(event) => event.currentTarget.select()}
				onChange={(event) => setDraft(event.target.value)}
				onBlur={commit}
				onKeyDown={(event) => {
					event.stopPropagation();
					if (event.key !== "Enter" && event.key !== "Escape") return;
					event.preventDefault();
					cancelBlur.current = event.key === "Escape";
					event.currentTarget.blur();
				}}
			/>
		</label>
	);
}
