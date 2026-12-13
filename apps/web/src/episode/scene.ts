import type { GraphicDefinition } from "@/graphics/types";
import { mouthAt } from "./speech";
import { drawScene } from "./draw";

// Store a plain rectangle on disk. An older player can still open the file,
// play the score and edit the text, even when it cannot draw these scenes.
export const episodeGraphic: GraphicDefinition = {
	id: "ai.episode",
	name: "Cartoon",
	keywords: [],
	params: [],
	animated: true,
	render({ ctx, params, width, height, time = 0, duration = 1 }) {
		const cast = params["episode.cast"];
		const action = params["episode.action"];
		const actor = params["episode.actor"];
		const lead = params["episode.lead"];
		const openness = mouthAt(params["episode.energy"], time - (typeof lead === "number" ? lead : 0));
		const progress = duration > 0 ? Math.min(1, Math.max(0, time / duration)) : 0;
		drawScene(ctx, width, height,
			cast === "cats" || cast === "cups" || cast === "boxes" ? cast : "stools",
			action === "jump" || action === "race" || action === "hide" || action === "stack" ||
				action === "dance" || action === "home" ? action : "gather",
			progress, typeof actor === "number" && openness !== undefined ? { actor, openness } : undefined,
			params["episode.night"] === true);
	},
};
