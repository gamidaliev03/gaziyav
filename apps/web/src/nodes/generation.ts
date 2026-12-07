// Pure request rules for Picture / Video nodes. No editor, React, fetch or provider runtime is imported here.
import type { Kind, PointInput, PointModel } from "@/cloud/client";
import type { VideoMode } from "@/fal/video";
import { modalGenModel } from "@/modal/gen-catalog";
import { modalParam } from "@/modal/models";
import { wsDefaults } from "@/wavespeed/schema";
import type { BoardNode } from "./model";
import { num, PARAM, str } from "./params";

/** The same model family in another video tab; a different family is never substituted silently. */
export function modelInMode(picked: string, kind: Kind, mode: VideoMode | undefined, rows: ReadonlyArray<Pick<PointModel, "id">>): string | undefined {
	if (kind === "video" && mode) {
		const base = /^(modal\/.*)\/(?:text|image|frames|reference)$/.exec(picked)?.[1];
		if (base) {
			const variant = `${base}/${mode}`;
			return rows.some((m) => m.id === variant) ? variant : undefined;
		}
	}
	return rows.some((m) => m.id === picked) ? picked : undefined;
}

/** Submit only the settings defined by this model's schema. */
export function generationInput(node: BoardNode, kind: Kind, model: string, prompt: string, mode?: VideoMode, portrait?: boolean, row?: PointModel): PointInput {
	const p = node.params;
	const schema = row?.fields ? { fields: row.fields, kind: kind === "image" ? "image" as const : "video" as const, mode: row.mode } : modalGenModel(model);
	const allowed = new Set((schema?.fields ?? []).filter((f) => !f.media && f.role !== "prompt").map((f) => f.name));
	const raw = p[PARAM.fields] ?? p.values;
	const source = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
	const values: Record<string, unknown> = Object.fromEntries(Object.entries(source).filter(([name, value]) => allowed.has(name) && value !== undefined));
	const put = (name: string, value: unknown) => {
		if (allowed.has(name) && value !== undefined && value !== "" && values[name] === undefined) values[name] = value;
	};
	// Older fixed forms kept these at the top level. Carry them into the current schema, never beside it as extra fields.
	put("aspect", str(p[PARAM.aspect]) || str(p.aspect_ratio) || undefined);
	const duration = num(p[PARAM.duration]) ?? num(p.duration_seconds);
	put("duration", duration);
	put("duration_max", duration);
	put("resolution", str(p[PARAM.quality]) || undefined);
	put("resolution_max", str(p[PARAM.quality]) || undefined);
	put("audio", typeof p.generate_audio === "boolean" ? p.generate_audio : undefined);
	put("negative", str(p.negative_prompt) || undefined);
	put("seed", num(p.seed));
	if (schema && portrait !== undefined) {
		for (const [name, value] of Object.entries(wsDefaults(schema, portrait))) put(name, value);
	}
	return {
		kind,
		model,
		...(row?.api === "wavespeed" && { backend: "wavespeed" as const }),
		...(row?.api === "modal" && { backend: "modal" as const }),
		prompt: prompt.trim(),
		...(mode ? { mode } : {}),
		...(Object.keys(values).length ? { fields: values } : {}),
	};
}

export function generationTextProblem(prompt: string, kind: Kind, model?: PointModel): string | undefined {
	if (model?.api === "wavespeed" && model.fields && !model.fields.some((field) => field.role === "prompt")) return;
	const limit = model?.limits?.max_prompt_characters ?? modalParam("prompt").max_length ?? 4000;
	if (Array.from(prompt.trim()).length > limit) return "The prompt is too long for this model.";
	if (!prompt.trim()) return kind === "image" ? "Describe what to generate." : "Describe what happens in the shot.";
}

export function imageReferenceProblem(model: string, count: number, row?: PointModel): string | undefined {
	if (!count) return;
	const fields = row?.fields ?? modalGenModel(model)?.fields;
	const reference = fields?.find((field) => field.role === "images") ?? fields?.find((field) => field.role === "image");
	if (!reference) return "This model does not take reference pictures. Choose an image editing model or disconnect References.";
	if (count > (reference.maxItems ?? (reference.many ? Infinity : 1))) return "Too many reference pictures for this model.";
}

/** Only the connectors consumed by this mode; stale wires never cause uploads or leak into another tab's request. */
export function generationFilePorts(kind: Kind, mode?: VideoMode): readonly string[] {
	if (kind === "image") return ["refs"];
	if (kind !== "video") return [];
	switch (mode ?? "text") {
		case "image":
			return ["start"];
		case "frames":
			return ["start", "end"];
		case "reference":
			return ["start", "refs", "clip", "sound"];
		case "motion":
			return ["start", "clip"];
		case "avatar":
			return ["start", "sound"];
		case "edit":
		case "extend":
			return ["clip"];
		default:
			return [];
	}
}
