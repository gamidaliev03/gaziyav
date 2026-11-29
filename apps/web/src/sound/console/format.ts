// How the Mixer window writes values (pure, no unit: the label says it).
import { formatDb, formatPan } from "../mixer/fader-law";
import { type ParamSpec, RATIO_INFINITE } from "./registry";

export function formatHz(hz: number): string {
	if (hz >= 10000) return `${(hz / 1000).toFixed(1).replace(/\.0$/, "")}k`;
	if (hz >= 1000) return `${(hz / 1000).toFixed(2).replace(/0$/, "").replace(/\.0$/, "")}k`;
	return String(Math.round(hz));
}

/** A setting as its control shows it (no unit: the label above says it). */
export function formatParam(spec: ParamSpec, value: number): string {
	if (spec.kind === "toggle") return value > 0.5 ? "On" : "Off";
	if (spec.kind === "choice") return spec.options?.[Math.round(value)]?.label ?? "";
	switch (spec.unit) {
		case "dB":
			return formatDb(value);
		case "Hz":
			return spec.key === "monoBelow" && value <= 0 ? "Off" : formatHz(value);
		case "ms":
			return value < 10 ? value.toFixed(1) : String(Math.round(value));
		case "s":
			return value.toFixed(1);
		case "%":
			return String(Math.round(value));
		case ":1":
			return value >= RATIO_INFINITE ? "∞" : value.toFixed(1);
		case "dB/oct":
			return String(Math.round(value));
		default:
			return spec.key === "balance" ? formatPan(value) : value.toFixed(2);
	}
}
