import { useEffect, useState } from "react";
import { DEMO } from "@/demo/flag";
import { LANGUAGES } from "@/i18n/languages";
import { platformOf } from "@/wavespeed/voice-platforms";
import { voiceDesignInfo } from "@/wavespeed/voice-design";
import type { VoiceCard, VoiceGroup } from "./components/voice-picker";

interface PresetRow {
	id: string;
	language?: string;
}

/** The catalog lists only presets with a recording available on this installation. */
let bundled: Promise<PresetRow[]> | null = null;
function bundledRows(language: "russian" | "english"): Promise<PresetRow[]> {
	bundled ??= fetch("/api/voice-sample/designs")
		.then((response) => {
			if (!response.ok) throw new Error("The voice catalog could not be read.");
			return response.json() as Promise<{ samples?: Array<{ id?: unknown; language?: unknown }> }>;
		})
		.then((data) => (data.samples ?? []).filter((row) => typeof row.id === "string" && typeof row.language === "string").map((row) => ({ id: row.id as string, language: row.language as string })))
		.catch(() => { bundled = null; return []; });
	return bundled.then((rows) => rows.filter((row) => row.language === language));
}

const ru: Record<string, string> = {
	female: "женский", male: "мужской",
	"young-adult": "молодой голос", adult: "взрослый голос", senior: "возрастной голос",
	warm: "Тёплый", bright: "Звонкий", deep: "Глубокий", soft: "Мягкий", husky: "Хрипловатый",
	calm: "спокойная речь", energetic: "энергичная речь", narrative: "повествование", confident: "уверенная речь",
};

function cardsOf(rows: PresetRow[], platform: string, ui: "en" | "ru"): VoiceCard[] {
	return rows.flatMap((row) => {
		const info = voiceDesignInfo(row.id);
		if (!info) return [];
		const category: VoiceGroup = info.delivery === "energetic" ? "character" : "narration";
		return [{
			id: info.id,
			name: ui === "ru" ? `${ru[info.timbre]} ${ru[info.gender]} голос · ${ru[info.delivery]}` : info.name,
			hint: ui === "ru" ? `${LANGUAGES.find((lang) => lang.en === info.languageName)?.ru ?? info.languageName} · ${ru[info.age]}` : info.hint,
			sample: `/api/voice-sample/${encodeURIComponent(`vd:${info.id}`)}`,
			groups: [category, info.gender === "female" ? "female" : "male", `platform:${platform}`],
		}];
	});
}

const EMPTY_CARDS: VoiceCard[] = [];

export function useDesignedVoiceCards(modelId: string, language: "en" | "ru", ui: "en" | "ru"): VoiceCard[] {
	const platform = platformOf(modelId);
	const supported = platform?.id === "own" || platform?.id === "wavespeed-qwen";
	const scope = !DEMO && supported ? `${platform.id}/${language}/${ui}` : null;
	const [loaded, setLoaded] = useState<{ scope: string; cards: VoiceCard[] } | null>(null);
	useEffect(() => {
		if (!scope || !platform) return;
		let current = true;
		const wanted = language === "ru" ? "russian" : "english";
		void bundledRows(wanted).then((rows) => {
			if (current) setLoaded({ scope, cards: cardsOf(rows, platform.id, ui) });
		});
		return () => { current = false; };
	}, [scope, platform, language, ui]);
	return loaded && loaded.scope === scope ? loaded.cards : EMPTY_CARDS;
}
