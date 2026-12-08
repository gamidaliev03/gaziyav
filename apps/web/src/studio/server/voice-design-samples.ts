import fs from "node:fs";
import path from "node:path";
import { voiceDesignInfo } from "@/wavespeed/voice-design";

interface SampleFolder {
	dir: string;
	nested: boolean;
}

function sampleFolders(): SampleFolder[] {
	const override = process.env.STUDIO_VOICE_DESIGN_DIR;
	if (override) return [{ dir: override, nested: false }];
	const bin = process.env.STUDIO_BIN_DIR;
	return [
		...(bin ? [{ dir: path.resolve(bin, "../modal-backend/studio/voice_samples"), nested: true }] : []),
		{ dir: path.resolve("public/voice-design-samples"), nested: false },
		{ dir: path.resolve("../../modal-studio/studio/voice_samples"), nested: true },
		{ dir: path.resolve("../../../modal-studio/studio/voice_samples"), nested: true },
	];
}

function recording(folder: SampleFolder, id: string): string | undefined {
	const base = folder.nested ? path.join(folder.dir, id, "sample") : path.join(folder.dir, id);
	return [base + ".m4a", base + ".wav"].find((file) => {
		const stat = fs.statSync(file, { throwIfNoEntry: false });
		return stat?.isFile() && stat.size > 500;
	});
}

export function bundledVoiceDesignSample(id: string): string | null {
	if (!voiceDesignInfo(id)) return null;
	for (const folder of sampleFolders()) {
		const file = recording(folder, id);
		if (file) return file;
	}
	return null;
}

/** Read the picker and its recordings from the same shipped folder, including the desktop bundle. */
export function bundledVoiceDesignCatalog(): Array<{ id: string; language: string }> {
	for (const folder of sampleFolders()) {
		const file = path.join(folder.dir, "manifest.json");
		if (!fs.existsSync(file)) continue;
		try {
			const manifest = JSON.parse(fs.readFileSync(file, "utf8")) as { samples?: Array<{ id?: string } | null> };
			if (!Array.isArray(manifest?.samples)) continue;
			return manifest.samples.flatMap((row) => {
				const info = voiceDesignInfo(row?.id);
				return info && recording(folder, info.id) ? [{ id: info.id, language: info.language }] : [];
			});
		} catch {
			// A damaged installation can still have a complete catalog in the other shipped location.
		}
	}
	return [];
}
