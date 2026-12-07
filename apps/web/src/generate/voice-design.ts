import { useEffect, useState } from "react";
import { DEMO } from "@/demo/flag";
import { platformOf } from "@/wavespeed/voice-platforms";
import { voiceDesignInfo } from "@/wavespeed/voice-design";
import type { VoiceCard, VoiceGroup } from "./components/voice-picker";

interface PresetRow {
	id: string;
	language?: string;
}

/** The bundled manifest of the 240 prerecorded VoiceDesign samples (public/voice-design-samples/manifest.json). */
let bundled: Promise<PresetRow[]> | null = null;
function bundledRows(language: "russian" | "english"): Promise<PresetRow[]> {
	bundled ??= fetch("/voice-design-samples/manifest.json")
		.then((response) => (response.ok ? (response.json() as Promise<{ samples?: Array<{ id?: unknown; language?: unknown }> }>) : { samples: [] }))
		.then((data) => (data.samples ?? []).filter((row) => typeof row.id === "string" && typeof row.language === "string").map((row) => ({ id: row.id as string, language: row.language as string })))
		.catch(() => { bundled = null; return []; });
	return bundled.then((rows) => rows.filter((row) => row.language === language));
}

function cardsOf(rows: PresetRow[], platform: string): VoiceCard[] {
	return rows.flatMap((row) => {
		const info = voiceDesignInfo(row.id);
		if (!info) return [];
		const category: VoiceGroup = info.delivery === "energetic" ? "character" : "narration";
		return [{
			id: info.id,
			name: info.name,
			hint: info.hint,
			sample: `/api/voice-sample/${encodeURIComponent(`vd:${info.id}`)}`,
			groups: [category, info.gender === "female" ? "female" : "male", `platform:${platform}`],
		}];
	});
}

export function useDesignedVoiceCards(modelId: string, language: "en" | "ru"): VoiceCard[] {
	const [cards, setCards] = useState<VoiceCard[]>([]);
	useEffect(() => {
		const platform = platformOf(modelId);
		if (DEMO || !platform) {
			setCards([]);
			return;
		}
		const controller = new AbortController();
		const wanted = language === "ru" ? "russian" : "english";
		setCards([]);
		void bundledRows(wanted).then((rows) => {
			if (!controller.signal.aborted) setCards(cardsOf(rows, platform.id));
		});
		return () => controller.abort();
	}, [modelId, language]);
	return cards;
}
