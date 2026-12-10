// Single shared numeric setting parser & validation policy for Settings → Edit (QA-03).
// Keeps raw input separate from committed preferences, normalizes decimal commas, enforces
// integer vs 0.1-increment rounding, and reports localized range + unit messages on invalid edits.

export type NumericSettingId = "step-frames" | "image-duration";

export interface NumericSettingSpec {
	readonly id: NumericSettingId;
	readonly min: number;
	readonly max: number;
	readonly step: number;
	readonly integer: boolean;
	readonly unit: "frames" | "s";
}

export const SETTING_NUMBER_SPECS: Record<NumericSettingId, NumericSettingSpec> = {
	"step-frames": {
		id: "step-frames",
		min: 1,
		max: 100,
		step: 1,
		integer: true,
		unit: "frames",
	},
	"image-duration": {
		id: "image-duration",
		min: 0.1,
		max: 60,
		step: 0.1,
		integer: false,
		unit: "s",
	},
};

export type NumericValidationReason = "empty" | "format" | "integer" | "range";

export type NumericParseResult =
	| { ok: true; value: number; normalized: string; rounded: boolean }
	| { ok: false; reason: NumericValidationReason };

const DECIMAL_PATTERN = /^(?:\d+(?:\.\d+)?|\.\d+)$/;
const INTEGER_PATTERN = /^\d+$/;

export function formatNumericSettingValue(spec: NumericSettingSpec, value: number): string {
	if (spec.integer) return String(Math.round(value));
	const rounded = Math.round(value * 10) / 10;
	return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

/**
 * Parses raw user text against a numeric setting spec.
 * - Trims surrounding whitespace.
 * - Normalizes decimal comma (e.g. "1,5" -> "1.5").
 * - Rejects empty input, lone "." / ",", signs ("-1"), scientific notation ("1e3"), and non-digits.
 * - For integer specs (step-frames), rejects fractional values such as "1.5".
 * - For decimal specs (image-duration), validates range [0.1, 60] then rounds to 0.1 increments
 *   (e.g. "0.15" -> 0.2, "1,5" -> 1.5).
 */
export function parseSettingNumber(spec: NumericSettingSpec, raw: string): NumericParseResult {
	const trimmed = raw.trim();
	if (trimmed === "") return { ok: false, reason: "empty" };

	const dotNormalized = trimmed.replace(",", ".");
	// Reject multiple separators, signs, scientific notation (e/E), lone "." or ",", and letters
	if (spec.integer) {
		if (DECIMAL_PATTERN.test(dotNormalized) && dotNormalized.includes(".")) {
			return { ok: false, reason: "integer" };
		}
		if (!INTEGER_PATTERN.test(dotNormalized)) {
			return { ok: false, reason: "format" };
		}
		const parsed = Number(dotNormalized);
		if (!Number.isSafeInteger(parsed)) return { ok: false, reason: "range" };
		if (parsed < spec.min || parsed > spec.max) return { ok: false, reason: "range" };
		return {
			ok: true,
			value: parsed,
			normalized: formatNumericSettingValue(spec, parsed),
			rounded: false,
		};
	}

	if (!DECIMAL_PATTERN.test(dotNormalized)) {
		return { ok: false, reason: "format" };
	}
	const parsed = Number(dotNormalized);
	if (!Number.isFinite(parsed)) return { ok: false, reason: "format" };
	if (parsed < spec.min || parsed > spec.max) return { ok: false, reason: "range" };

	const roundedValue = Math.round(parsed * 10) / 10;
	if (roundedValue < spec.min || roundedValue > spec.max) return { ok: false, reason: "range" };
	return {
		ok: true,
		value: roundedValue,
		normalized: formatNumericSettingValue(spec, roundedValue),
		rounded: Math.abs(roundedValue - parsed) > 1e-9,
	};
}

/** Validates a programmatic numeric value through the exact same parser policy. */
export function normalizeNumericSettingValue(spec: NumericSettingSpec, value: number): number | null {
	if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return null;
	// Avoid scientific notation stringification for finite in-range numbers
	if (value < spec.min || value > spec.max) return null;
	if (spec.integer) {
		if (!Number.isInteger(value)) return null;
		return value;
	}
	const rounded = Math.round(value * 10) / 10;
	return rounded >= spec.min && rounded <= spec.max ? rounded : null;
}

/** Always discloses the valid range and unit in the active language (EN / RU). */
export function formatNumericSettingError(
	spec: NumericSettingSpec,
	reason: NumericValidationReason,
	lang: string,
): string {
	const ru = lang === "ru";
	if (spec.id === "step-frames") {
		if (reason === "integer") {
			return ru
				? "Введите целое число от 1 до 100 кадров (без дробной части)."
				: "Enter a whole number from 1 to 100 frames (decimals are not allowed).";
		}
		return ru
			? "Введите целое число от 1 до 100 кадров."
			: "Enter a whole number from 1 to 100 frames.";
	}
	return ru
		? "Введите значение от 0,1 до 60 с (шаг 0,1 с)."
		: "Enter a value from 0.1 to 60 s (0.1 s steps).";
}
