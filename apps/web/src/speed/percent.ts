// A clip's speed as the timeline writes it on the clip: a percent of the normal speed («50 %», «200 %»), the inspector's
// Speed in another notation (0.5×, 2×). One value: both read the clip's retime and both set it through speed/commit.ts.
import { DEFAULT_RETIME_RATE } from "@/retime/rate";
import { getRetimeCurveTable } from "@/retime/resolve";
import type { RetimeConfig } from "@/timeline/types";
import { parseSpeedInput } from "./speed-input";

/** Closer to 1× than this is the normal speed (a frame's worth of rounding after a stretch). */
const SAME_SPEED = 0.0005;

/** The clip's speed: the constant rate, or a ramp's average (its source span ÷ its length). */
export function averageSpeed(retime: RetimeConfig | undefined): number {
	if (!retime) return DEFAULT_RETIME_RATE;
	const rate = getRetimeCurveTable(retime)?.rate ?? retime.rate;
	return Number.isFinite(rate) && rate > 0 ? rate : DEFAULT_RETIME_RATE;
}

/** The speed changes along the clip (Speed → Curve). */
export const hasSpeedCurve = (retime: RetimeConfig | undefined): boolean => getRetimeCurveTable(retime) !== null;

/** The clip does not play at 100 %: it wears the retime bar. */
export function isRetimed(retime: RetimeConfig | undefined): boolean {
	if (!retime) return false;
	return hasSpeedCurve(retime) || Math.abs(averageSpeed(retime) - DEFAULT_RETIME_RATE) >= SAME_SPEED;
}

/**
 * The percent as a number: whole («50», «200») when the speed is within a twentieth of a percent of it, else with one
 * decimal («73.4»: an edge dragged to a place gives the speed that fits). Never «100» for a clip whose speed is changed.
 */
export function speedPercent(rate: number): number {
	const percent = rate * 100;
	const whole = Math.round(percent);
	if (Math.abs(percent - whole) < 0.05 && !(whole === 100 && Math.abs(rate - 1) >= SAME_SPEED)) return whole;
	const tenth = Math.round(percent * 10) / 10;
	return tenth === 100 ? (rate < 1 ? 99.9 : 100.1) : tenth;
}

/** «50 %» (a no-break space before the sign). */
export const formatSpeedPercent = (rate: number): string => `${speedPercent(rate)} %`;

/**
 * A typed speed for the bar on the clip: a percent («200», «50 %», «12,5»), or a multiplier when it says so («2x»,
 * «0.5×»). Bounded and stepped as the inspector's Speed field (0.1× … 10×, 0.01×). Null: not a number.
 */
export function parseSpeedPercent(input: string): number | null {
	const text = input.trim().toLowerCase().replace(",", ".");
	const times = /^[x×]\s*[\d.]+$|^[\d.]+\s*[x×]$/.test(text);
	const number = Number.parseFloat(text.replace(/[x×%\s]/g, ""));
	if (!Number.isFinite(number) || !/^[x×]?\s*\d*\.?\d+\s*[x×%]?$/.test(text)) return null;
	return parseSpeedInput({ input: String(times ? number : number / 100) });
}


/** The inspector displays percentages. Keep arithmetic in those units, but convert
 * an explicit rate before the shared number field evaluates it or nudges it. */
export function normalizeSpeedFieldText(input: string): string {
	if (!/[x×%]/i.test(input)) return input;
	const rate = parseSpeedPercent(input);
	return rate === null ? "" : String(speedPercent(rate));
}
