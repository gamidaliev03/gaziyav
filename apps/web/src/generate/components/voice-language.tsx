"use client";

// The language beside the voice (one control everywhere a voice is chosen): «Авто» = the text's own; otherwise the
// language the speech model is told (MiniMax: language_boost; Qwen: its language). The list is the voice model's own
// (fal/model-voices.ts); a model with no language field (ElevenLabs reads the language from the text) shows no control.
import { toast } from "sonner";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectSeparator, SelectTrigger, SelectValue } from "@/components/ui/select";
import { unitPrice, useChoice } from "@/fal/client";
import { compatibleSpeechLanguage, languagesOf } from "@/fal/model-voices";
import { apiOf, falModel, modelsFor } from "@/fal/models";
import { useLang, useT } from "@/i18n";
import { chooseHere } from "@/settings/project-defaults";
import { platformOf } from "@/wavespeed/voice-platforms";

/** The languages the picked model lacks that another speech model of the same service speaks: the cheapest one each (the
 * checker, 28.11: a language the model can't speak leads to a voice that can — never a dead end). */
function otherLanguages(modelId: string): Array<{ code: string; en: string; ru: string; model: string; title: string }> {
	const own = new Set(languagesOf(modelId).map((l) => l.code));
	const api = apiOf(falModel(modelId));
	const models = modelsFor("tts", { kie: false, backend: api === "wavespeed" ? "wavespeed" : "modal" })
		.filter((m) => platformOf(m.id) && apiOf(m) === api && m.id !== modelId)
		.sort((a, b) => unitPrice(a) - unitPrice(b));
	const out = new Map<string, { code: string; en: string; ru: string; model: string; title: string }>();
	for (const m of models) for (const l of languagesOf(m.id)) if (!own.has(l.code) && !out.has(l.code)) out.set(l.code, { code: l.code, en: l.en, ru: l.ru, model: m.id, title: m.title });
	return [...out.values()].sort((a, b) => a.en.localeCompare(b.en));
}

export function VoiceLanguage({ value, onChange, modelId, onModelChange }: {
	value: string;
	onChange: (code: string) => void;
	modelId?: string;
	onModelChange?: (modelId: string, code: string) => void;
}) {
	const t = useT();
	const ru = useLang((s) => s.lang) === "ru";
	const defaultModel = useChoice("tts").id;
	const model = modelId ?? defaultModel;
	const langs = languagesOf(model);
	const now = compatibleSpeechLanguage(model, value);
	const others = !modelId || onModelChange ? otherLanguages(model) : [];
	if (!langs.length) return null;
	const pick = (v: string) => {
		if (!v.startsWith("other:")) return onChange(v);
		const o = others.find((x) => x.code === v.slice(6));
		if (!o) return;
		if (onModelChange) return onModelChange(o.model, o.code);
		// the model that speaks it becomes the voice model (here: this project's pick), then the language is set
		void chooseHere("tts", o.model)
			.then(() => onChange(o.code))
			.catch((e) => toast.error((e as Error).message));
	};
	return (
		<div className="grid grid-cols-[4.25rem_minmax(0,1fr)] items-center gap-2" data-voice-language>
			<span className="text-muted-foreground text-[11px]">{t("Language")}</span>
			<Select value={now} onValueChange={pick}>
				<SelectTrigger className="h-8 min-w-0 text-xs" aria-label={t("Language")} data-voice-language-trigger>
					<SelectValue />
				</SelectTrigger>
				<SelectContent>
					<SelectItem value="auto" className="text-xs" data-voice-language-option="auto">
						{t("Auto (the text's language)")}
					</SelectItem>
					{langs.map((l) => (
						<SelectItem key={l.code} value={l.code} className="text-xs" data-voice-language-option={l.code}>
							<span data-no-translate>{ru ? l.ru : l.en}</span>
						</SelectItem>
					))}
					{others.length > 0 && (
						<>
							<SelectSeparator />
							<SelectGroup>
								<SelectLabel>{t("Other voice models")}</SelectLabel>
								{others.map((l) => (
									<SelectItem key={l.code} value={`other:${l.code}`} className="text-xs" data-voice-language-option={`other:${l.code}`} data-voice-language-model={l.model}>
										<span data-no-translate>
											{ru ? l.ru : l.en} · {l.title}
										</span>
									</SelectItem>
								))}
							</SelectGroup>
						</>
					)}
				</SelectContent>
			</Select>
		</div>
	);
}
