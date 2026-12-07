// Voice nodes pick only a model from the shared Modal speech catalog. Legacy provider choices never filter this list.
import { falChoice, unitPrice } from "@/fal/client";
import { byPrice, comparable, type FalModel } from "@/fal/models";
import type { JobRow } from "@/settings/jobs";
import { nodeVoiceModel as modalVoiceModel, nodeVoiceModels } from "@/nodes/params";

/** Preset/design speech models, cheapest first; old row/service arguments are ignored for connector compatibility. */
export function voiceModelsOf(_row?: JobRow | null, _service?: string): FalModel[] {
	return byPrice(nodeVoiceModels(), (m) => comparable(m, unitPrice(m)));
}

/** A valid saved model wins; the current Modal default is used only when no model was saved. */
export function nodeVoiceModel(params: Record<string, unknown>, _row: JobRow | null = null, chosen: FalModel = falChoice("tts")): FalModel {
	return modalVoiceModel(params, chosen);
}
