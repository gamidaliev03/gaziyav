import fs from "node:fs";
import path from "node:path";
import { voiceDesignInfo } from "@/wavespeed/voice-design";

export function bundledVoiceDesignSample(id: string): string | null {
	if (!voiceDesignInfo(id)) return null;
	const override = process.env.STUDIO_VOICE_DESIGN_DIR;
	const packagedBin = process.env.STUDIO_BIN_DIR;
	const candidates = override
		? [path.join(override, id + ".m4a"), path.join(override, id + ".wav")]
		: [
			// The desktop bundle and clean source trees ship the checked recordings with the Modal runtime.
			...(packagedBin ? [path.resolve(packagedBin, "..", "modal-backend", "studio", "voice_samples", id, "sample.m4a")] : []),
			path.resolve("public", "voice-design-samples", id + ".m4a"),
			path.resolve("public", "voice-design-samples", id + ".wav"),
			path.resolve("../../modal-studio", "studio", "voice_samples", id, "sample.m4a"),
			path.resolve("../../../modal-studio", "studio", "voice_samples", id, "sample.m4a"),
		];
	return candidates.find((file) => {
		const stat = fs.statSync(file, { throwIfNoEntry: false });
		return stat?.isFile() && stat.size > 500;
	}) ?? null;
}
