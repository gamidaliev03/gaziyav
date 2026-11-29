// A grade out of Gaziyav and back: a .cube baked from the JS mirror of the whole grade (the Color effect, then every
// node in order), and the ASC CDL of one node (.cdl / .cc in, .cdl out). Pure: no editor here (actions.ts calls it).
//
// ASC CDL: the American Society of Cinematographers Color Decision List, v1.2 (published spec): per channel
// out = (in × slope + offset) ^ power, then saturation with Rec.709 luma. A node's white balance, lift, gain and
// offset are exactly a slope and an offset (math.ts `primaryNumbers`: wb, then + offset, then × slope), its gamma is
// the power, its saturation the CDL's; the rest of a node (contrast, curves, hue, LUT…) has no place in a CDL.
import { type LutStrip, type RGB, gradeColor, NODE_NUMBER_DEFAULTS, nodeNumber, primaryNumbers } from "@/colour/grade/math";
import { gradeLutTextureId, isGradeGroupNeutral } from "@/effects/definitions/studio/grade";
import { buildCube, type Cube, LUT_SIZE } from "@/effects/luts/cube";
import { getLutStrip } from "@/effects/luts/looks";
import type { ParamValues } from "@/params";
import { colorEffectColor, hasVignette } from "./mirror";

export interface BakeInput {
	/** The Color effect's settings (null: none, or switched off). */
	color: ParamValues | null;
	/** The nodes that are on, in order, with their settings at the playhead. */
	nodes: ParamValues[];
}

export interface Baked {
	cube: Cube;
	/** Nodes left out: they work on a part of the frame (a qualifier or a window), which no LUT can hold. */
	skipped: number;
	/** The Color effect has a vignette: left out too. */
	vignette: boolean;
}

/** A node that keys a part of the frame (the qualifier and windows of later stages). */
export function isSpatialNode(p: ParamValues): boolean {
	if (p.qOn === true || p.qOn === "true") return true;
	const windows = typeof p.windows === "string" ? p.windows.trim() : "";
	return windows !== "" && windows !== "[]";
}

function nodeLut(p: ParamValues): LutStrip | null {
	const id = gradeLutTextureId(p);
	const strip = id ? getLutStrip(id) : null;
	return strip ? { size: strip.height, pixels: strip.pixels } : null;
}

/** The colour function of a whole grade (what the player does to one colour, minus the dither). */
export function gradeFunction({ color, nodes }: BakeInput): { fn: (c: RGB) => RGB; skipped: number; vignette: boolean } {
	const kept = nodes.filter((p) => !isSpatialNode(p));
	const luts = kept.map(nodeLut);
	const fn = (input: RGB): RGB => {
		let c = color ? colorEffectColor(input, color) : input;
		kept.forEach((p, i) => {
			c = gradeColor(c, p, luts[i]);
		});
		return c;
	};
	return { fn, skipped: nodes.length - kept.length, vignette: !!color && hasVignette(color) };
}

export function bakeGrade(input: BakeInput, size = LUT_SIZE): Baked {
	const { fn, skipped, vignette } = gradeFunction(input);
	return { cube: buildCube((r, g, b) => fn([r, g, b]), size), skipped, vignette };
}

// ---------------------------------------------------------------- ASC CDL

export interface Cdl {
	id: string;
	slope: RGB;
	offset: RGB;
	power: RGB;
	saturation: number;
}

/** One node's primaries as a CDL. */
export function nodeToCdl(p: ParamValues, id = "gaziyav"): Cdl {
	const { wb, offset, slope, gamma } = primaryNumbers(p);
	return {
		id,
		slope: [0, 1, 2].map((i) => wb[i] * slope[i]) as RGB,
		offset: [0, 1, 2].map((i) => offset[i] * slope[i]) as RGB,
		power: gamma,
		saturation: nodeNumber(p, "saturation"),
	};
}

/** The node settings that make exactly this CDL (gain = slope, offset = offset ÷ slope, gamma = 1 ÷ power). */
export function cdlToNodeParams(cdl: Cdl): ParamValues {
	const out: ParamValues = {};
	const ch = ["R", "G", "B"] as const;
	ch.forEach((c, i) => {
		const slope = Math.max(1e-4, cdl.slope[i]);
		out[`gain${c}`] = slope;
		out[`offset${c}`] = cdl.offset[i] / slope;
		out[`gamma${c}`] = 1 / Math.max(1e-4, cdl.power[i]);
		out[`lift${c}`] = 0;
	});
	for (const m of ["liftM", "offsetM"]) out[m] = 0;
	for (const m of ["gainM", "gammaM"]) out[m] = 1;
	out.saturation = cdl.saturation;
	out.temperature = 0;
	out.tint = 0;
	if (cdl.id) out.label = cdl.id;
	return out;
}

/** The node's settings a CDL cannot carry, when they are not at their defaults. */
export function cdlLosses(p: ParamValues): string[] {
	const keys = ["contrast", "pivot", "hue", "vibrance", "shadows", "highlights", "mix"];
	const lost = keys.filter((k) => Math.abs(nodeNumber(p, k) - NODE_NUMBER_DEFAULTS[k]) > 1e-6);
	if (!isGradeGroupNeutral("curves", p)) lost.push("curves");
	if (!isGradeGroupNeutral("lut", p)) lost.push("lut");
	if (isSpatialNode(p)) lost.push("qualifier");
	// contrast about a pivot other than 1 changes nothing when contrast is 1
	return nodeNumber(p, "contrast") === 1 ? lost.filter((k) => k !== "pivot") : lost;
}

const n6 = (v: number) => (Math.round(v * 1e6) / 1e6).toString();
const triple = (v: RGB) => v.map(n6).join(" ");
const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function formatCdl(cdl: Cdl, description = ""): string {
	return [
		'<?xml version="1.0" encoding="UTF-8"?>',
		'<ColorDecisionList xmlns="urn:ASC:CDL:v1.2">',
		"  <ColorDecision>",
		`    <ColorCorrection id="${xml(cdl.id)}">`,
		"      <SOPNode>",
		...(description ? [`        <Description>${xml(description)}</Description>`] : []),
		`        <Slope>${triple(cdl.slope)}</Slope>`,
		`        <Offset>${triple(cdl.offset)}</Offset>`,
		`        <Power>${triple(cdl.power)}</Power>`,
		"      </SOPNode>",
		"      <SatNode>",
		`        <Saturation>${n6(cdl.saturation)}</Saturation>`,
		"      </SatNode>",
		"    </ColorCorrection>",
		"  </ColorDecision>",
		"</ColorDecisionList>",
		"",
	].join("\n");
}

/**
 * Every ColorCorrection of a .cdl, .cc or .ccc file (namespaces and order of the nodes as the spec allows; a missing
 * node is the identity). Throws an English message when there is none.
 */
export function parseCdl(text: string): Cdl[] {
	const blocks = [...text.matchAll(/<(?:\w+:)?ColorCorrection\b([^>]*)>([\s\S]*?)<\/(?:\w+:)?ColorCorrection>/g)];
	const tag = (body: string, name: string) => body.match(new RegExp(`<(?:\\w+:)?${name}\\b[^>]*>([^<]*)</(?:\\w+:)?${name}>`))?.[1]?.trim() ?? null;
	const three = (value: string | null, fallback: number): RGB => {
		const parts = (value ?? "").split(/[\s,]+/).filter(Boolean).map(Number);
		return parts.length >= 3 && parts.slice(0, 3).every(Number.isFinite) ? (parts.slice(0, 3) as RGB) : [fallback, fallback, fallback];
	};
	const out = blocks.map(([, attrs, body]) => {
		const sat = Number(tag(body, "Saturation") ?? "1");
		return {
			id: attrs.match(/\bid\s*=\s*"([^"]*)"/)?.[1] ?? "",
			slope: three(tag(body, "Slope"), 1),
			offset: three(tag(body, "Offset"), 0),
			power: three(tag(body, "Power"), 1),
			saturation: Number.isFinite(sat) ? sat : 1,
		};
	});
	if (out.length === 0) throw new Error("Not an ASC CDL file: no ColorCorrection in it.");
	return out;
}
