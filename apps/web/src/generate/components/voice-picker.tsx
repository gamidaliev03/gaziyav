"use client";

// One voice picker wherever a voice is chosen (Text to speech, Voice changer, Video translator, the Lipsync voice), and
// it is the editor's own list: a labelled field with the voices grouped (My voices · Ready voices · Voice
// effects) and, beside it, ▶ for the chosen voice's sample and × to remove one of «My voices» (the owner, 17.11:
// «убрать плиточки голосов и оставить вызывающийся список» — one system, one style, as the Lipsync panel has).
// The voices are the picked voice model's own (generate/service-voices.ts); where its platform can clone, the list ends
// with «＋ Add voice» (27.11) — the one way a new voice comes.
import { Cancel01Icon, PencilEdit02Icon, PlayIcon, StopIcon, VoiceIcon } from "@hugeicons/core-free-icons";
import { studioApi } from "@/studio/client/api";
import { useStudioStore } from "@/studio/client/studio-store";
import { HugeiconsIcon } from "@/components/ui/icon";
import { setToolPlayer } from "../space";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useEffect, useMemo, useState } from "react";
import { chooseHere } from "@/settings/project-defaults";
import { create } from "zustand";
import { t, useLang, useT } from "@/i18n";
import { trendSampleUrl, trendVoicesFor } from "@/trending/voices";
import { platformById, platformOf } from "@/wavespeed/voice-platforms";
import { ELEVEN_WITH_PREVIEW } from "@/wavespeed/eleven-previews";
import { toast } from "sonner";
import { Spinner } from "@/components/ui/spinner";
import { usd } from "@/fal/models";
import { loadKeptSamples, madeSampleUrl, makeSample, samplePrice, sampleKey, useKeptSamples } from "../voice-samples";
import { EditorCore } from "@/core";
import { registerAudioPreview } from "@/preview/audio-focus";

/** A card's groups; `platform:<id>` = the voices of one voice platform (its group in the list). */
export type VoiceGroup = "trending" | "narration" | "character" | "female" | "male" | "mine" | "filters" | `platform:${string}`;

export interface VoiceCard {
	id: string;
	name: string;
	/** What it sounds like (one line under the name in the list). */
	hint?: string;
	/** Its sample (a URL), or null when there is none yet. */
	sample: string | null;
	groups: VoiceGroup[];
	/** No recording here and no public preview: the first ▶ makes the sample on this speech model (generate/voice-samples.ts). */
	make?: { model: string };
	/** A voice of another voice model than the picked one: picking it makes this the voice model. */
	model?: string;
}

const FEMALE = new Set(["vivian", "serena", "ono_anna", "sohee"]);
const NARRATION = new Set(["ryan", "eric", "uncle_fu", "serena", "narrator", "trailer", "news"]);
const CHARACTER = new Set(["dylan", "ono_anna", "chipmunk", "robot", "demon", "asmr"]);
const groupsOf = (id: string, speaker: string, extra: VoiceGroup[] = []): VoiceGroup[] => [
	...extra,
	...(NARRATION.has(id) ? (["narration"] as const) : []),
	...(CHARACTER.has(id) ? (["character"] as const) : []),
	FEMALE.has(speaker) ? "female" : "male",
];

/**
 * The ready voices of a voice model: its platform's own, in the platform's order. Qwen's nine have their recordings in
 * the app (Resources/voices); ElevenLabs' premade ones play its official preview; any other voice's sample is made by its
 * first ▶ and kept (generate/voice-samples.ts).
 */
export function platformCards(modelId: string): VoiceCard[] {
	const platform = platformOf(modelId);
	if (!platform) return [];
	// Qwen3 TTS on WaveSpeed and on the own card speak the same nine speakers: one recording each, in the app
	// the app's recordings are WaveSpeed Qwen3's; the own card's voices get their own samples, never shared
	const recorded = platform.id === "qwen";
	const speaker = (id: string) => id.replace(/^own:/, "");
	// ElevenLabs: its own official preview of each premade voice (wavespeed/eleven-previews.ts)
	const sampleOf = (v: { id: string; voice: string }) => (v.voice.startsWith("lib:") ? `/api/voice-sample/${encodeURIComponent(v.voice)}` : recorded ? `/api/voice-sample/${speaker(v.id)}` : platform.id === "eleven" && ELEVEN_WITH_PREVIEW.has(v.voice) ? `/api/voice-sample/el:${v.voice}` : null);
	// every other voice: its sample is made by the first ▶ and kept (no voice is left without one)
	return platform.voices.map((v) => {
		const own = sampleOf(v);
		return { id: v.id, name: v.name, hint: v.tone, sample: own ?? madeSampleUrl(v.id, modelId), ...(own ? {} : { make: { model: modelId } }), groups: v.voice.startsWith("lib:") ? [] : recorded ? groupsOf(speaker(v.id), speaker(v.id)) : [] };
	});
}

/** The trending looks (a ready voice + its sound), `trend:<id>`: names in the interface's language, the sample in the
 * text's (Russian or English). */
export function trendCards(ui: "en" | "ru", sample: "en" | "ru" = ui): VoiceCard[] {
	return trendVoicesFor(ui).map((v) => ({ id: `trend:${v.id}`, name: v.label, hint: v.line, sample: trendSampleUrl(v.id, sample), groups: groupsOf(v.id, v.speaker, ["trending"]) }));
}

/** «My voices» (added with «＋ Add voice»), `local:<key>`: the key is what a voice-over speaks with. */
export const myCards = (voices: Array<{ id: string; name: string; seconds?: number }>): VoiceCard[] =>
	voices.map((v, i) => ({ id: v.id, name: humanVoiceName(v.name, i), hint: "My voice", sample: `/api/voice-sample/${encodeURIComponent(v.id)}`, groups: ["mine"] }));

/** A made voice always reads as a name: one saved under a file's id («2cb18801-cec0-…») shows as «Мой голос N». */
export function humanVoiceName(name: string, i: number): string {
	const n = name.trim();
	return !n || /^[0-9a-f]{8}-[0-9a-f]{4}-|^[0-9a-f]{12,}$|^local:|^(my voice|voice)$/i.test(n) ? t("My voice {n}", { n: i + 1 }) : n;
}

// ── one sample at a time, shared by every picker ──
const usePlaying = create<{ id: string | null }>(() => ({ id: null }));
// The timeline starting to play stops this sample (preview/audio-focus.ts).
registerAudioPreview(stopSample);
let player: HTMLAudioElement | null = null;

export function stopSample() {
	player?.pause();
	player = null;
	usePlaying.setState({ id: null });
}

/** ▶'s words for a card: «Listen», or what the first press does (makes the sample, at its price). */
function useListenLabel(card: VoiceCard | undefined): { label: string; making: boolean } {
	const t = useT();
	const lang = useLang((s) => s.lang);
	const sk = card ? sampleKey(card.id, card.make?.model ?? "") : "";
	const kept = useKeptSamples((s) => !!card && s.ids.has(sk));
	const making = useKeptSamples((s) => !!card && s.making.has(sk));
	useEffect(() => loadKeptSamples(), []);
	if (!card?.make || kept) return { label: t("Listen to this voice"), making: false };
	if (making) return { label: t("Making the sample"), making: true };
	const price = samplePrice(card.make.model, lang);
	return { label: price == null ? t("Listen: the first press makes a sample on your card, then it's kept") : t("Listen: the first press makes a sample for {price}, then it's kept", { price: usd(price) }), making: false };
}

function playSample(card: VoiceCard | undefined, made?: string) {
	// a voice with no sample yet: the first press makes it (paid once, kept), then it plays
	const sk = card ? sampleKey(card.id, card.make?.model ?? "") : "";
	if (!made && card?.make && !useKeptSamples.getState().ids.has(sk)) {
		if (useKeptSamples.getState().making.has(sk)) return;
		const lang = useLang.getState().lang;
		void makeSample(card.id, card.make.model, lang)
			// the URL it gives plays (the kept file, or the made one itself when keeping it failed): never a silent ▶
			.then((url) => playSample(card, url))
			.catch((e) => toast.error((e as Error).message));
		return;
	}
	// Space now plays / stops this voice while the press stays in the tool (generate/space.ts)
	if (card?.sample) setToolPlayer(() => playSample(card));
	const was = usePlaying.getState().id;
	// One sound at a time: the timeline stops for a voice sample, and the sample stops when the timeline starts.
	try {
		const playback = EditorCore.getInstance().playback;
		if (playback.getIsPlaying()) playback.pause();
	} catch {}
	stopSample();
	const src = made ?? card?.sample ?? undefined;
	if (!card || (!made && was === card.id) || !src) return;
	const audio = new Audio(src);
	player = audio;
	// The tests listen to it (currentTime grows while it plays).
	(window as unknown as { __voiceSample?: HTMLAudioElement }).__voiceSample = audio;
	const end = () => {
		if (player === audio) usePlaying.setState({ id: null });
	};
	audio.onended = end;
	audio.onerror = end;
	usePlaying.setState({ id: card.id });
	void audio.play().catch(end);
}

/** The list's groups, in the order a person means them: the voices he added, the looks, the model's ready voices, the effects. */
export function useVoiceGroups(cards: VoiceCard[]) {
	return useMemo(() => {
		const of = (key: VoiceGroup) => cards.filter((c) => c.groups.includes(key));
		// one group per voice platform, in the cards' order (the picked model's first), named by the platform (a product name)
		const platforms = [...new Set(cards.flatMap((c) => c.groups.filter((g) => g.startsWith("platform:"))))] as VoiceGroup[];
		const named = new Set<string>(platforms.flatMap((g) => of(g).map((c) => c.id)));
		const ready = cards.filter((c) => !named.has(c.id) && !c.groups.includes("mine") && !c.groups.includes("trending") && !c.groups.includes("filters"));
		// where a service's samples come from, in one line under its name (the owner, 29.11: «непонятно, откуда голоса,
		// где лежат и как воспроизводятся»)
		const noteOf = (g: VoiceGroup, items: VoiceCard[]): string => {
			const made = items.filter((c) => c.make).length;
			const own = g.slice(9).startsWith("own");
			if (!made) return "Samples are in Gaziyav: ▶ plays at once";
			if (made === items.length) return own ? "The first ▶ makes the sample on your card (turn it on), then it's kept on this Mac" : "The first ▶ makes the sample on your key once, then it's kept on this Mac";
			return own ? "Most play at once; the rest are made by the first ▶ on your card, then kept" : "Most play at once; the rest are made by the first ▶ on your key once, then kept";
		};
		return [
			{ key: "mine", label: "My voices (clones)", items: of("mine"), raw: false, note: "" },
			...platforms.map((g) => ({ key: g, label: platformById(g.slice(9))?.title ?? "Ready voices", items: of(g), raw: true, note: noteOf(g, of(g)) })),
			{ key: "ready", label: "Ready voices", items: ready, raw: false, note: "" },
			{ key: "filters", label: "Voice effects", items: of("filters"), raw: false, note: "" },
		].filter((g) => g.items.length > 0);
	}, [cards]);
}

/** A row's own ▶ inside the open list: plays the sample (the first press makes one where none is kept), never picks the row. */
function RowPlay({ card }: { card: VoiceCard }) {
	const t = useT();
	const playing = usePlaying((s) => s.id === card.id);
	const listen = useListenLabel(card);
	const stop = (e: React.SyntheticEvent) => {
		e.preventDefault();
		e.stopPropagation();
	};
	return (
		<span
			role="button"
			tabIndex={-1}
			aria-label={playing ? t("Stop") : listen.label}
			title={playing ? t("Stop") : listen.label}
			data-voice-row-play={card.id}
			data-voice-row-make={card.make ? "" : undefined}
			className="hover:bg-accent text-muted-foreground hover:text-foreground grid size-6 shrink-0 place-items-center rounded-md"
			onPointerDown={stop}
			onPointerUp={stop}
			onMouseDown={stop}
			onClick={(e) => {
				stop(e);
				playSample(card);
			}}
		>
			{listen.making ? <Spinner className="size-3" /> : <HugeiconsIcon icon={playing ? StopIcon : PlayIcon} className="size-3.5" />}
		</span>
	);
}

/** The groups as the items of a list (the shared picker's, the Lipsync window's own «Sound» list). */
export function VoiceGroupItems({ groups, add }: { groups: ReturnType<typeof useVoiceGroups>; add?: string }) {
	const t = useT();
	// «My voices (clones)» stands first, with «＋ Clone a voice» in it, even before the first clone (where clones are)
	const shown = add && !groups.some((g) => g.key === "mine") ? [{ key: "mine", label: "My voices (clones)", items: [] as VoiceCard[], raw: false, note: "" }, ...groups] : groups;
	return (
		<>
			{shown.map((g) => (
				<SelectGroup key={g.key}>
					<SelectLabel data-voice-filter={g.key}>{g.raw ? <span data-no-translate>{g.label}</span> : t(g.label)}</SelectLabel>
					{g.note ? (
						<div className="text-muted-foreground px-2 pb-1 text-[10px] leading-snug" data-voice-source-note={g.key}>
							{t(g.note)}
						</div>
					) : null}
					{g.key === "mine" && add ? (
						<SelectItem value={add} className="text-xs" data-testid="my-voices-add">
							＋ {t("Clone a voice")}
						</SelectItem>
					) : null}
					{g.items.map((c) => (
						// ▶ on the row: hear the voice without picking it (the owner, 28.11: «откуда я знаю, кого выбрать, если не
						// слышу»), in ONE column at the row's right edge («кнопки плей вразнобой»)
						<SelectItem key={c.id} value={c.id} className="text-xs" note={c.hint ? t(c.hint) : undefined} data-voice-card={c.id} trailing={<RowPlay card={c} />}>
							<span className="block truncate" data-no-translate>
								{c.name}
							</span>
						</SelectItem>
					))}
				</SelectGroup>
			))}
		</>
	);
}

/** The list's last row («＋ Add voice»), as a value no voice has. */
const ADD = "__add_voice__";

export function VoicePicker({
	cards,
	value,
	onPick,
	onAdd,
	onRemove,
	label,
	title = "Voice",
}: {
	cards: VoiceCard[];
	value: string;
	onPick: (id: string) => void;
	/** «＋ Add voice», the last line of the list: passed only where the picked voice model's platform can clone. */
	onAdd?: () => void;
	onRemove?: (id: string) => void;
	/** The data attribute tests and the panel's own styling look for. */
	label?: string;
	/** The field's name (Voice, Sound…); hidden with an empty string. */
	title?: string;
}) {
	const t = useT();
	const playing = usePlaying((s) => s.id);
	useEffect(() => () => stopSample(), []);
	const picked = cards.find((c) => c.id === value);
	const listen = useListenLabel(picked);
	// the search field on top of the list: by name, its line, its platform
	const [query, setQuery] = useState("");
	const q = query.trim().toLowerCase();
	const shown = useMemo(() => (q ? cards.filter((c) => `${c.name} ${c.hint ?? ""} ${c.hint ? t(c.hint) : ""} ${c.groups.map((g) => (g.startsWith("platform:") ? platformById(g.slice(9))?.title ?? "" : "")).join(" ")}`.toLowerCase().includes(q)) : cards), [cards, q, t]);
	const groups = useVoiceGroups(shown);
	const removable = !!onRemove && !!picked?.groups.includes("mine");
	const mine = !!picked?.groups.includes("mine") && picked.id.startsWith("local:");
	const [renaming, setRenaming] = useState<string | null>(null);
	const rename = (name: string) => {
		const id = picked?.id;
		setRenaming(null);
		if (!id || !name.trim()) return;
		void studioApi
			.renameVoice(id, name.trim())
			.then((s) => useStudioStore.getState().setServer(s))
			.catch((e) => toast.error((e as Error).message));
	};
	return (
		<div className="grid grid-cols-[4.25rem_minmax(0,1fr)] items-center gap-2" data-voice-picker={label ?? ""}>
			{title ? <span className="text-muted-foreground text-[11px]">{t(title)}</span> : <span />}
			<div className="flex min-w-0 items-center gap-1">
				{renaming !== null ? (
					<input
						// biome-ignore lint/a11y/noAutofocus: the rename the person just asked for
						autoFocus
						value={renaming}
						onChange={(e) => setRenaming(e.target.value)}
						onKeyDown={(e) => {
							if (e.key === "Enter") rename(renaming);
							if (e.key === "Escape") setRenaming(null);
							e.stopPropagation();
						}}
						onBlur={() => rename(renaming)}
						maxLength={60}
						aria-label={t("Rename this voice")}
						className="border-input bg-background h-8 min-w-0 flex-1 rounded-md border px-2 text-xs"
						data-voice-rename-input
					/>
				) : (
				<Select
					value={picked ? value : undefined}
					onValueChange={(v) => {
						if (v === ADD) return onAdd?.();
						setQuery("");
						// a voice of another voice model: that model becomes the voice model first, then the voice is picked
						const card = cards.find((c) => c.id === v);
						if (card?.model) {
							void chooseHere("tts", card.model)
								.then(() => onPick(v))
								.catch((e) => toast.error((e as Error).message));
							return;
						}
						onPick(v);
					}}
					onOpenChange={(o) => !o && setQuery("")}
				>
					<SelectTrigger className="h-8 min-w-0 flex-1 text-xs" data-voice-trigger aria-label={t(title || "Voice")}>
						<SelectValue placeholder={t("Choose a voice")}>
							{picked && (
								<span className="flex min-w-0 items-center gap-1.5">
									<HugeiconsIcon icon={VoiceIcon} className="text-primary size-3.5 shrink-0" />
									<span className="truncate font-medium" data-no-translate>
										{picked.name}
									</span>
								</span>
							)}
						</SelectValue>
					</SelectTrigger>
					<SelectContent data-voice-list>
						{cards.length > 8 && (
							<div className="bg-popover sticky top-0 z-10 p-1">
								<input
									value={query}
									onChange={(e) => setQuery(e.target.value)}
									onKeyDown={(e) => e.stopPropagation()}
									onPointerDown={(e) => e.stopPropagation()}
									placeholder={t("Find a voice")}
									aria-label={t("Find a voice")}
									className="border-input bg-background h-7 w-full rounded-md border px-2 text-xs outline-none"
									data-voice-search
								/>
							</div>
						)}
						<VoiceGroupItems groups={groups} {...(onAdd ? { add: ADD } : {})} />
					</SelectContent>
				</Select>
				)}
								{/* ▶ the chosen voice's own recording (one sample at a time, shared by every picker) */}
				<Button
					type="button"
					size="icon"
					variant="ghost"
					className="size-8 shrink-0 aria-disabled:opacity-40"
					data-voice-play={picked?.id}
					aria-disabled={!picked?.sample}
					aria-label={!picked?.sample ? t("Choose a voice") : playing === picked?.id ? t("Stop") : listen.label}
					title={!picked?.sample ? t("Choose a voice") : playing === picked?.id ? t("Stop") : listen.label}
					onClick={() => playSample(picked)}
				>
					{listen.making ? <Spinner className="size-3" /> : <HugeiconsIcon icon={playing === picked?.id ? StopIcon : PlayIcon} className="size-3.5" />}
				</Button>
				{/* ✎ one of «My voices»: its name, typed in place (Enter keeps it, Esc leaves it) */}
				{mine && renaming === null && (
					<Button type="button" size="icon" variant="ghost" className="text-muted-foreground hover:text-foreground size-8 shrink-0" data-voice-rename={picked?.id} aria-label={t("Rename this voice")} title={t("Rename this voice")} onClick={() => setRenaming(picked?.name ?? "")}>
						<HugeiconsIcon icon={PencilEdit02Icon} className="size-3.5" />
					</Button>
				)}
				{/* × one of «My voices» — its own button, so the tick of a picked voice never covers it (the owner, 17.11) */}
				{removable && (
					<Button
						type="button"
						size="icon"
						variant="ghost"
						className="text-muted-foreground hover:text-foreground size-8 shrink-0"
						data-voice-remove={picked?.id}
						aria-label={t("Remove this voice")}
						title={t("Remove this voice")}
						onClick={() => picked && onRemove?.(picked.id)}
					>
						<HugeiconsIcon icon={Cancel01Icon} className="size-3.5" />
					</Button>
				)}
			</div>
		</div>
	);
}

/** The interface's language, and the samples' (the typed text's language, else the interface's). */
export function useVoiceLang(text = ""): { ui: "en" | "ru"; sample: "en" | "ru" } {
	const ui = useLang((s) => s.lang);
	return { ui, sample: text.trim() ? (/[а-яё]/i.test(text) ? "ru" : "en") : ui };
}

