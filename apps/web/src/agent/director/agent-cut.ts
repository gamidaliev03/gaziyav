import { buildVariations } from "./variations";
import type { EditorCore } from "@/core";
import { applyCut, inputs, prepareCut } from "./edit";

// edit.ops[].rough_cut is the same operation as the local composer, including its
// project guard. An omitted destination is accepted only for an empty timeline.
export async function roughCut(editor: EditorCore, args: Record<string, unknown>, signal: AbortSignal) {
	const brief = typeof args.brief === "string" && args.brief.trim();
	if (!brief) throw new Error("Give the edit brief, e.g. Fast 12s 9:16 reel with music.");
	if (editor.timeline.getTotalDuration() && args.mode !== "replace" && args.mode !== "append") {
		throw new Error("This timeline has clips. Use mode append to keep them. Only use mode replace for an explicit recut.");
	}
	if (!Array.isArray(args.sources) || !args.sources.length || args.sources.some((id) => typeof id !== "string" || !id.trim())) {
		throw new Error("Give sources as an ordered list of Media ids from get_project.");
	}
	const assets = inputs(editor.media.getAssets());
	const ids = args.sources.map((id: string) => {
		const exact = assets.find((a) => a.id === id);
		if (exact) return id;
		const matches = assets.filter((a) => a.id.startsWith(id.trim()));
		if (matches.length !== 1) throw new Error("A Media id is ambiguous or unavailable. Check get_project.");
		return matches[0].id;
	});
	const variant = args.variant ?? "original";
	if (variant !== "original" && variant !== "pulse" && variant !== "story")
		throw new Error("Choose original, pulse or story.");
	const base = await prepareCut(editor, { brief: brief.slice(0, 1000), ids, replace: args.mode === "replace", signal })
		.catch((error: Error) => {
			if (error.message === "locked") throw new Error("Cannot replace locked tracks.");
			if (error.message === "picture") throw new Error("Include an available video or photo matching the brief.");
			throw error;
		});
	signal.throwIfAborted();
	const draft = variant === "original" ? base :
		buildVariations(base).find(item => item.id === variant)?.draft;
	if (!draft) throw new Error("This footage has no distinct cut in that style. Choose original or select more material.");
	const result = applyCut(editor, draft);
	const { format, plan, intent, music, bpm } = draft;
	return [
		`${plan.shots.length} shots, ${result.seconds.toFixed(2)} s, ${format.width}×${format.height}. One undo.`,
		variant !== "original" ? "Cut version · " + variant : "",
		plan.frames < plan.target ? "Shortened to available footage." : "",
		intent.music && !music ? "No music file supplied." : music ? bpm ? `Music grid ≈ ${bpm} BPM.` : "Music placed without beat detection." : "",
		intent.title ? "Opening title added." : "",
		"Check framing and cuts with look.",
	].filter(Boolean).join(" ");
}
