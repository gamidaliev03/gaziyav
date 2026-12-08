// Nested inputs whose public WaveSpeed snapshots omit the row schema. These keys match the model playground schemas.
import type { WsProblem } from "./schema";

export const PIXVERSE_V6_REFERENCE = "pixverse/pixverse-v6/reference-to-video";

export type WsRowMember = {
	name: string;
	label: string;
	type: "text" | "integer" | "number" | "image";
	required?: boolean;
	default?: string | number;
	options?: readonly string[];
	min?: number;
	max?: number;
	maxLength?: number;
	noSpaces?: boolean;
};

export interface WsRowSpec {
	title: string;
	add: string;
	singular: string;
	max: number;
	members: readonly WsRowMember[];
	sequentialId?: boolean;
}

const text = (name: string, label: string, settings: Partial<WsRowMember> = {}): WsRowMember => ({ name, label, type: "text", ...settings });
const image = (name: string, label: string): WsRowMember => ({ name, label, type: "image", required: true });
const integer = (name: string, label: string, min?: number): WsRowMember => ({ name, label, type: "integer", required: true, min });

const assets: WsRowSpec = {
	title: "Story assets", add: "Add a story asset", singular: "Story asset", max: 14, sequentialId: true,
	members: [
		text("name", "Asset name", { required: true, maxLength: 30 }),
		text("type", "Asset type", { required: true, default: "character", options: ["character", "scene", "tool"] }),
		image("image_uri", "Asset picture"),
		text("description", "Description", { maxLength: 600 }),
	],
};
const krea: WsRowSpec = {
	title: "Style references", add: "Add a style reference", singular: "Style reference", max: 10,
	members: [image("image", "Reference picture"), { name: "strength", label: "Reference strength", type: "number", default: 1, min: -2, max: 2 }],
};
const products: WsRowSpec = {
	title: "Products", add: "Add product photo", singular: "Product", max: 20,
	members: [image("image", "Product picture"), integer("x", "Position X"), integer("y", "Position Y"), integer("width", "Width", 1), integer("height", "Height", 1)],
};
const pixverse: WsRowSpec = {
	title: "Named reference pictures", add: "Add a reference picture", singular: "Reference picture", max: 10,
	members: [
		image("image", "Reference picture"),
		text("type", "Reference type", { default: "subject", options: ["subject", "background"] }),
		text("ref_name", "Reference name", { noSpaces: true }),
	],
};
const kling: WsRowSpec = {
	title: "Reference voices", add: "Add a reference voice", singular: "Reference voice", max: 2,
	members: [text("voice_id", "Kling voice ID", { required: true })],
};
const terminology: WsRowSpec = {
	title: "Translation glossary", add: "Add a glossary term", singular: "Glossary term", max: 100,
	members: [text("src", "Source term", { required: true }), text("tgt", "Translated term", { required: true })],
};

const models: Record<string, Record<string, WsRowSpec>> = {
	"vidu/q3/drama": { assets },
	"vidu/q3/drama-clip": { assets },
	"bria/embed-product": { products },
	[PIXVERSE_V6_REFERENCE]: { images: pixverse },
	"wavespeed-ai/krea-v2-large/text-to-image": { reference: krea },
	"wavespeed-ai/krea-v2-medium-turbo/text-to-image": { reference: krea },
	"kwaivgi/kling-v2.6-pro/image-to-video": { voice_list: kling },
	"alibaba/qwen-image/translate": { terminologies: terminology },
};

export const wsRowSpec = (model: string, field: string): WsRowSpec | undefined =>
	Object.hasOwn(models, model) && Object.hasOwn(models[model], field) ? models[model][field] : undefined;
/** Internal upload slots. The provider receives only the original nested object keys. */
export const wsRowMedia = (field: string, index: number, member: string): string => `${field}.${index}.${member}`;

const rowOf = (row: unknown): Record<string, unknown> | undefined =>
	row && typeof row === "object" && !Array.isArray(row) ? row as Record<string, unknown> : undefined;

function memberValue(member: WsRowMember, value: unknown): string | number | undefined {
	if (value == null || (typeof value === "string" && !value.trim())) return member.default;
	if (member.type === "image") {
		return typeof value === "string" && /^(https?:\/\/|data:image\/)/i.test(value.trim()) ? value.trim() : undefined;
	}
	if (member.type === "text") {
		if (typeof value !== "string") return undefined;
		const clean = value.trim();
		if (member.options && !member.options.includes(clean) || member.noSpaces && /\s/.test(clean) || member.maxLength && Array.from(clean).length > member.maxLength) return undefined;
		return clean;
	}
	if (typeof value !== "number" && typeof value !== "string") return undefined;
	const number = Number(value);
	if (!Number.isFinite(number) || member.type === "integer" && !Number.isInteger(number) || member.min !== undefined && number < member.min || member.max !== undefined && number > member.max) return undefined;
	return number;
}

export function wsRowsProblem(
	spec: WsRowSpec, field: string, required: boolean, values: unknown, have: Record<string, number>,
): WsProblem {
	if (values != null && !Array.isArray(values)) return { text: "Review the rows for {group}.", vars: { group: spec.title } };
	const rows: unknown[] = values ?? [];
	if (rows.length > spec.max) return { text: "{group} allows at most {n} rows.", vars: { group: spec.title, n: spec.max } };
	if (!rows.length && required) return { text: "Add at least one row for {group}.", vars: { group: spec.title } };
	for (const [index, entry] of rows.entries()) {
		const row = rowOf(entry);
		if (!row) return { text: "Review the rows for {group}.", vars: { group: spec.title } };
		for (const member of spec.members) {
			const raw = row[member.name];
			const count = member.type === "image" ? have[wsRowMedia(field, index, member.name)] ?? 0 : 0;
			const provided = raw != null && (typeof raw !== "string" || !!raw.trim());
			if (count === 1 || count === 0 && (memberValue(member, raw) !== undefined || !provided && !member.required)) continue;
			return { text: "Check {field} in row {n} of {group}.", vars: { field: member.label, n: index + 1, group: spec.title } };
		}
	}
	return null;
}

export function wsRowInput(spec: WsRowSpec, field: string, values: unknown, links: Record<string, string[]>): Record<string, unknown>[] {
	if (!Array.isArray(values)) return [];
	const rows: Record<string, unknown>[] = [];
	for (const [index, entry] of values.slice(0, spec.max).entries()) {
		const row = rowOf(entry);
		if (!row) return [];
		const one: Record<string, unknown> = spec.sequentialId ? { id: String(index + 1).padStart(2, "0") } : {};
		for (const member of spec.members) {
			const linked = member.type === "image" ? links[wsRowMedia(field, index, member.name)]?.[0] : undefined;
			const value = linked || memberValue(member, row[member.name]);
			// Quote-only requests can be missing pending uploads. Send the array only when every row is complete.
			if (value === undefined && member.required) return [];
			if (value !== undefined) one[member.name] = value;
		}
		rows.push(one);
	}
	return rows;
}
