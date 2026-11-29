// A canvas Voice node's own service and voice model (WISHES 158, the final gate: «a voice node shows no service menu»):
// like the Picture, Video and Lipsync nodes, the node lists exactly what Settings → Services offers for Voice — the
// services (WaveSpeed, the own card…) and, of the one it runs on, the voice models — and starts on Settings' choice.
// A node may run on a service of its own (marked on the node); its model then is its pick among that service's, else
// the service's start. The runner sends that model with the words (studio/server/generate.ts takes `model`).
import { falChoice, unitPrice } from "@/fal/client";
import { apiOf, byPrice, comparable, type FalModel, falModel, modelsFor } from "@/fal/models";
import { type JobRow, optionsOfService } from "@/settings/jobs";
import { useServices } from "@/settings/services-store";
import { platformOf } from "@/wavespeed/voice-platforms";
import { nodeService, PARAM, str } from "@/nodes/params";

const ttsRow = (): JobRow | null => useServices.getState().state?.jobs?.find((r) => r.id === "tts") ?? null;

/** The voice models of a service, as Settings → Services lists them (the ones that make voices), cheapest first. */
export function voiceModelsOf(row: JobRow | null, service: string): FalModel[] {
	const listed = row
		? optionsOfService(row.options, service).map((o) => falModel(o.id)).filter((m): m is FalModel => !!m)
		: modelsFor("tts").filter((m) => String(apiOf(m)) === service);
	return byPrice(listed.filter((m) => platformOf(m.id)), (m) => comparable(m, unitPrice(m)));
}

/** The service a Voice node runs on: its own, else Settings' (the project's pick first). */
export function nodeVoiceService(params: Record<string, unknown>, row: JobRow | null = ttsRow(), chosen: FalModel = falChoice("tts")): string {
	return nodeService(params) ?? (row ? (row.projectService ?? row.service) : String(apiOf(chosen)));
}

/**
 * The voice model a Voice node speaks on: its own pick when that is a model of the service it runs on; else, on a
 * service of its own, that service's start (its cheapest when none is named); else Settings' choice.
 */
export function nodeVoiceModel(params: Record<string, unknown>, row: JobRow | null = ttsRow(), chosen: FalModel = falChoice("tts")): FalModel {
	const service = nodeVoiceService(params, row, chosen);
	const models = voiceModelsOf(row, service);
	const picked = str(params[PARAM.model]);
	const own = models.find((m) => m.id === picked);
	if (own) return own;
	if (!nodeService(params)) return chosen;
	const start = row?.services.find((s) => s.id === service)?.start;
	return models.find((m) => m.id === start) ?? models[0] ?? chosen;
}
