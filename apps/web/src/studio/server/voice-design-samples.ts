import fs from "node:fs";
import path from "node:path";
import { voiceDesignInfo } from "@/wavespeed/voice-design";

export function bundledVoiceDesignSample(id: string): string | null {
	if (!voiceDesignInfo(id)) return null;
	const directory = process.env.STUDIO_VOICE_DESIGN_DIR || path.join(process.cwd(), "public", "voice-design-samples");
	for (const extension of ["m4a", "wav"]) {
		const file = path.join(directory, `${id}.${extension}`);
		if (fs.existsSync(file) && fs.statSync(file).size > 500) return file;
	}
	return null;
}
