// The voices of the voice model that is picked, and only its (the owner: «выбрал минимакс — голоса минимакса в списке,
// выбрал елевенлабс — голоса от елевенлабса; чтобы не смешивались голоса между платформами»): the ready voices of the
// model's platform (wavespeed/voice-platforms.ts: Qwen3 TTS, MiniMax or ElevenLabs — exactly the voices its page names),
// beside the voices added for that platform («＋ Add voice», never by itself). A voice of another platform is not in the
// list; changing the model keeps a voice that belongs to the new one and moves any other to its first ready voice.
// kie.ai makes no voices, and no «service» voices exist.
import { useEffect, useMemo } from "react";
import { platformCards, type VoiceCard } from "./components/voice-picker";
import { unitPrice, useChoice, useFal, useKeys } from "@/fal/client";
import { apiOf, modelsFor } from "@/fal/models";
import { useStudioStore } from "@/studio/client/studio-store";
import { firstVoiceOf, platformOf, VOICE_PLATFORMS, type VoicePlatform } from "@/wavespeed/voice-platforms";
import { voiceForModel } from "@/wavespeed/voice-rules";
import { useAllSavedVoices } from "./components/my-voices";

/** The platform of the picked voice model (undefined: a model that makes no voices). */
export const useVoicePlatform = (): VoicePlatform | undefined => platformOf(useChoice("tts").id);

/** Whether a voice can be added for the picked voice model («＋ Add voice» is in the list only then). */
export const useCanAddVoice = (): boolean => !!useVoicePlatform()?.clone;

/** The first ready voice of a model: where a new draft starts. */
export const defaultVoiceFor = (modelId: string): string => firstVoiceOf(modelId);

/**
 * The ready voices of the picked model (with the looks where its platform has them): the same cards and samples in every
 * voice picker. «My voices» of the same platform come from useSavedVoices() (generate/components/my-voices.tsx).
 */
export function useLibraryCards(ui: "en" | "ru", sample: "en" | "ru" = ui): VoiceCard[] {
	const model = useChoice("tts").id;
	// the voices of EVERY voice model he can use, one group per platform, the picked model's first (the owner, 28.11,
	// WISHES 165: «просто список голосов каждой модели и мои созданные голоса» — and no invented «Trending» looks); a
	// voice of another model carries that model: picking it switches the voice model (generate/components/voice-picker.tsx)
	void ui;
	void sample;
	const keys = useKeys();
	return useMemo(() => {
		const here = platformOf(model);
		const usable = modelsFor("tts").filter((m) => platformOf(m.id) && (apiOf(m) === "own" || (apiOf(m) === "kie" ? !!keys?.kie : keys?.wavespeed !== false)));
		const groupOf = (id: string): VoiceCard["groups"][number] => `platform:${id}`;
		const own: VoiceCard[] = platformCards(model).map((c) => ({ ...c, groups: [...c.groups, groupOf(here?.id ?? "")] }));
		const others: VoiceCard[] = VOICE_PLATFORMS.filter((p) => p.id !== here?.id).flatMap((p) => {
			const m = usable.filter((x) => platformOf(x.id)?.id === p.id).sort((a, b) => unitPrice(a) - unitPrice(b))[0];
			return m ? platformCards(m.id).map((c) => ({ ...c, model: m.id, groups: [groupOf(p.id)], ...(c.make ? { make: { model: m.id } } : {}) })) : [];
		});
		// only the picked model's own voices; the others stay in their own models
		void others;
		return own;
	}, [model, keys]);
}

/**
 * The voice a picker shows and sends under the picked voice model. A voice of the model's platform stays as it is — also
 * through a change of the model inside one platform; a voice of another platform (a ready one, a look, one of My voices)
 * or one that no list has any more goes to the model's first ready voice, and `set` is told so. Nothing is judged before
 * the picked model is known (a MiniMax voice must not be thrown out while the default model stands in for it).
 */
export function useVoiceFitsModel(voice: string, set: (id: string) => void): string {
	const model = useChoice("tts").id;
	const known = useFal((s) => !!s.status);
	const saved = useAllSavedVoices();
	const read = useStudioStore((s) => !!s.server);
	// the picked model is read where a picker opens before anything else asked for it (the inspector, the translator)
	useEffect(() => {
		if (!useFal.getState().status) void useFal.getState().refresh();
	}, []);
	const fit = known ? voiceForModel(voice, model, read ? saved : undefined) : voice;
	// biome-ignore lint/correctness/useExhaustiveDependencies: only a voice that no longer fits is replaced
	useEffect(() => {
		if (fit !== voice) set(fit);
	}, [fit, voice]);
	return fit;
}
