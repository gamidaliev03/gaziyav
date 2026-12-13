"use client";

// One voice picker wherever a voice is chosen (Text to speech, Voice changer, Video translator, the Lipsync voice), and
// it is the editor's own list: a labelled field with the voices grouped (My voices · Ready voices · Voice
// effects) and, beside it, ▶ for the chosen voice's sample and × to remove one of «My voices» (the owner, 17.11:
// «убрать плиточки голосов и оставить вызывающийся список» — one system, one style, as the Lipsync panel has).
// The voices are the picked voice model's own (generate/service-voices.ts); where its platform can clone, the list ends
// with «＋ Add voice» (27.11) — the one way a new voice comes.
import { Cancel01Icon, PencilEdit02Icon, PlayIcon, StopIcon, VoiceIcon } from "@hugeicons/core-free-icons";
import { DEMO } from "@/demo/flag";
import { studioApi } from "@/studio/client/api";
import { useStudioStore } from "@/studio/client/studio-store";
import { HugeiconsIcon } from "@/components/ui/icon";
import { clearToolPlayer, setToolPlayer } from "../space";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useEffect, useMemo, useRef, useState } from "react";
import { create } from "zustand";
import { t, useLang, useT } from "@/i18n";
import { trendSampleUrl, trendVoicesFor } from "@/trending/voices";
import { platformById, platformOf } from "@/wavespeed/voice-platforms";
import { toast } from "sonner";
import { Spinner } from "@/components/ui/spinner";
import { usd } from "@/fal/models";
import { loadKeptSamples, makeSample, samplePrice, sampleKey, sampleUrlFor, useKeptSamples } from "../voice-samples";
import { EditorCore } from "@/core";
import { registerAudioPreview } from "@/preview/audio-focus";
import { cn } from "@/utils/ui";
import { useChangePulse } from "./value-pulse";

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
	/** The speech model that owns this card and its preview. */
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

/** Qwen's nine Modal presets keep their established `own:` card ids and bundled recordings. */
export function platformCards(modelId: string): VoiceCard[] {
	const platform = platformOf(modelId);
	if (!platform) return [];
	if (platform.id !== "own" && platform.id !== "wavespeed-qwen") return [];
	return platform.voices.map((v) => {
		const speaker = v.id.replace(/^own:/, "");
		const sample = DEMO ? `./voice-samples/ready/${speaker}.m4a` : `/api/voice-sample/${speaker}`;
		return { id: v.id, model: modelId, name: v.name, hint: v.tone, sample, groups: groupsOf(speaker, speaker) };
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

let playRequest = 0;
let replaySample: (() => void) | null = null;

export function getPlayingVoiceId(): string | null {
	return usePlaying.getState().id;
}

export function stopSample() {
	playRequest++;
	if (replaySample) clearToolPlayer(replaySample);
	replaySample = null;
	stopAudio();
}

function stopAudio() {
	const audio = player;
	player = null;
	if (audio) {
		audio.onended = audio.onerror = null;
		audio.pause();
		if (audio.src.startsWith("blob:")) URL.revokeObjectURL(audio.src);
		audio.removeAttribute("src");
		audio.load();
	}
	usePlaying.setState({ id: null });
}

/** True when this voice has no local/kept recording yet and requires an explicit sample-creation step first. */
export function needsSampleCreation(card: VoiceCard | undefined): boolean {
	if (!card?.make) return false;
	return !useKeptSamples.getState().ids.has(sampleKey(card.id, card.make.model));
}

export function formatVoiceAuditionLabel({
	card,
	playing,
	making,
	kept,
	lang,
	translate = t,
}: {
	card: VoiceCard | undefined;
	playing: boolean;
	making: boolean;
	kept: boolean;
	lang: "en" | "ru";
	translate?: typeof t;
}): string {
	if (!card) return translate("Choose a voice");
	if (playing) return translate("Stop {name}", { name: card.name });
	if (!card.make || kept) return translate("Listen to {name}", { name: card.name });
	if (making) return translate("Creating sample for {name}", { name: card.name });
	const price = samplePrice(card.make.model, lang);
	return price == null
		? translate("Create and listen to {name}", { name: card.name })
		: translate("Create and listen to {name} ({price})", { name: card.name, price: usd(price) });
}

/** ▶'s words for a card: «Listen to <name>», «Stop <name>», or an explicit create-sample label. */
function useListenLabel(card: VoiceCard | undefined, playing: boolean): { label: string; making: boolean; needsCreate: boolean } {
	const translate = useT();
	const lang = useLang((s) => s.lang);
	const sk = card ? sampleKey(card.id, card.make?.model ?? "") : "";
	const kept = useKeptSamples((s) => !!card && s.ids.has(sk));
	const making = useKeptSamples((s) => !!card && s.making.has(sk));
	useEffect(() => loadKeptSamples(), []);
	const needsCreate = !!card?.make && !kept;
	const label = formatVoiceAuditionLabel({ card, playing, making, kept, lang, translate });
	return { label, making, needsCreate };
}

export interface VoiceAudioDeps {
	createAudio?: (src: string) => HTMLAudioElement;
	makeSample?: typeof makeSample;
	pauseTimeline?: () => void;
}

function defaultPauseTimeline() {
	try {
		const playback = EditorCore.getInstance().playback;
		if (playback.getIsPlaying()) playback.pause();
	} catch {}
}

/** Plays an existing voice recording immediately without ever invoking sample creation. */
export function playExistingSample(
	card: VoiceCard | undefined,
	srcOverride?: string,
	deps?: VoiceAudioDeps,
): boolean {
	if (!card) return false;
	const src = srcOverride ?? sampleUrlFor(card) ?? undefined;
	if (!src) return false;
	(deps?.pauseTimeline ?? defaultPauseTimeline)();
	stopSample();
	const request = playRequest;
	if (card.make || card.sample) {
		replaySample = () => {
			void auditionVoice(card, { allowCreate: true });
		};
		setToolPlayer(replaySample);
	}
	const audio = (deps?.createAudio ?? ((u: string) => new Audio(u)))(src);
	player = audio;
	if (typeof window !== "undefined") {
		(window as unknown as { __voiceSample?: HTMLAudioElement }).__voiceSample = audio;
	}
	const end = () => {
		if (player === audio && request === playRequest) stopAudio();
	};
	const failed = () => {
		if (player !== audio || request !== playRequest) return;
		end();
		toast.error(t("The voice sample couldn't be played. Press Play to try again."));
	};
	audio.onended = end;
	audio.onerror = failed;
	usePlaying.setState({ id: card.id });
	void Promise.resolve(audio.play()).catch(failed);
	return true;
}

/** Explicitly creates a missing voice sample and plays it only if no newer audition or stop superseded it. */
export async function createAndPlaySample(
	card: VoiceCard | undefined,
	deps?: VoiceAudioDeps,
): Promise<boolean> {
	if (!card?.make) return playExistingSample(card, undefined, deps);
	stopSample();
	const request = playRequest;
	const lang = useLang.getState().lang;
	try {
		const url = await (deps?.makeSample ?? makeSample)(card.id, card.make.model, lang);
		if (request !== playRequest) {
			if (url.startsWith("blob:")) URL.revokeObjectURL(url);
			return false;
		}
		return playExistingSample(card, url, deps);
	} catch (error) {
		const e = error as Error;
		if (request === playRequest && e?.name !== "AbortError") {
			toast.error(t("The voice sample couldn't be played. Press Play to try again."), { description: e.message });
		}
		return false;
	}
}

/**
 * Auditions a voice without changing the committed picker selection.
 * Toggles Stop if already playing that voice; requires `allowCreate: true` before creating a missing sample.
 */
export function auditionVoice(
	card: VoiceCard | undefined,
	options?: { allowCreate?: boolean; deps?: VoiceAudioDeps },
): Promise<boolean> {
	if (!card) return Promise.resolve(false);
	if (usePlaying.getState().id === card.id) {
		stopSample();
		return Promise.resolve(false);
	}
	if (needsSampleCreation(card)) {
		if (!options?.allowCreate) return Promise.resolve(false);
		return createAndPlaySample(card, options.deps);
	}
	return Promise.resolve(playExistingSample(card, undefined, options?.deps));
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
		const noteOf = (_g: VoiceGroup, items: VoiceCard[]): string => {
			const made = items.filter((c) => c.make).length;
			if (!made) return "Samples are in Gaziyav: ▶ plays at once";
			if (made === items.length) return "The first ▶ makes the sample on Modal, then it's kept on this Mac";
			return "Most play at once; the rest are made by the first ▶ on Modal, then kept";
		};
		return [
			{ key: "mine", label: "My voices (clones)", items: of("mine"), raw: false, note: "" },
			...platforms.map((g) => ({ key: g, label: platformById(g.slice(9))?.title ?? "Ready voices", items: of(g), raw: true, note: noteOf(g, of(g)) })),
			{ key: "ready", label: "Ready voices", items: ready, raw: false, note: "" },
			{ key: "filters", label: "Voice effects", items: of("filters"), raw: false, note: "" },
		].filter((g) => g.items.length > 0);
	}, [cards]);
}

/** A row's own ▶ inside the open list: plays the sample (or explicitly creates one where none is kept), never picks the row. */
function RowPlay({ card }: { card: VoiceCard }) {
	const playing = usePlaying((s) => s.id === card.id);
	const listen = useListenLabel(card, playing);
	const stop = (e: React.SyntheticEvent) => {
		e.preventDefault();
		e.stopPropagation();
	};
	return (
		<button
			type="button"
			tabIndex={-1}
			aria-pressed={playing}
			aria-label={listen.label}
			title={listen.label}
			data-voice-row-play={card.id}
			data-voice-row-make={listen.needsCreate ? "" : undefined}
			className="hover:bg-accent text-muted-foreground hover:text-foreground grid size-6 shrink-0 place-items-center rounded-md"
			onPointerDown={stop}
			onPointerUp={stop}
			onMouseDown={stop}
			onClick={(e) => {
				stop(e);
				void auditionVoice(card, { allowCreate: true });
			}}
		>
			{listen.making ? <Spinner className="size-3" /> : <HugeiconsIcon icon={playing ? StopIcon : PlayIcon} className="size-3.5" />}
		</button>
	);
}

/** The groups as the items of a list (the shared picker's, the Lipsync window's own «Sound» list). */
export function VoiceGroupItems({
	groups,
	add,
	onHighlight,
}: {
	groups: ReturnType<typeof useVoiceGroups>;
	add?: string;
	onHighlight?: (card: VoiceCard) => void;
}) {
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
						// ▶ on the row (or Space while highlighted): hear the voice without committing it as the selected value
						<SelectItem
							key={c.id}
							value={c.id}
							className="text-xs"
							note={c.hint ? t(c.hint) : undefined}
							data-voice-card={c.id}
							trailing={<RowPlay card={c} />}
							onFocus={() => onHighlight?.(c)}
							onPointerMove={() => onHighlight?.(c)}
							onKeyDown={(e) => {
								if (e.key === " " || e.code === "Space") {
									e.preventDefault();
									e.stopPropagation();
									void auditionVoice(c, { allowCreate: true });
								}
							}}
						>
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

/** Explicit preview bar inside the open list for the currently highlighted voice (leaves committed selection intact). */
function HighlightedAuditionBar({ card }: { card: VoiceCard }) {
	const translate = useT();
	const playing = usePlaying((s) => s.id === card.id);
	const listen = useListenLabel(card, playing);
	const stop = (e: React.SyntheticEvent) => {
		e.preventDefault();
		e.stopPropagation();
	};
	return (
		<div
			className="bg-popover border-border/60 sticky bottom-0 z-10 mt-1 flex items-center justify-between gap-2 border-t px-2 py-1.5"
			data-voice-audition-bar={card.id}
			onPointerDown={stop}
			onMouseDown={stop}
		>
			<button
				type="button"
				tabIndex={-1}
				data-voice-highlighted-play={card.id}
				aria-pressed={playing}
				aria-label={listen.label}
				title={listen.label}
				className="hover:bg-accent text-foreground flex min-w-0 flex-1 items-center gap-1.5 rounded-sm px-1.5 py-0.5 text-left text-[11px]"
				onClick={(e) => {
					stop(e);
					void auditionVoice(card, { allowCreate: true });
				}}
			>
				{listen.making ? <Spinner className="size-3 shrink-0" /> : <HugeiconsIcon icon={playing ? StopIcon : PlayIcon} className="size-3 shrink-0" />}
				<span className="truncate">{listen.label}</span>
			</button>
			<span className="text-muted-foreground shrink-0 text-[10px]" aria-hidden="true">
				{translate("Space to listen")}
			</span>
		</div>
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
	const picked = cards.find((c) => c.id === value);
	const voicePulse = useChangePulse(picked?.id ?? "");
	const cardModel = cards.find((c) => c.model)?.model;
	useEffect(() => () => stopSample(), [cardModel, value]);
	const canPlay = !!picked && (!!picked.sample || !!picked.make);
	const listen = useListenLabel(picked, playing === picked?.id);
	// the search field on top of the list: by name, its line, its platform
	const [query, setQuery] = useState("");
	const [open, setOpen] = useState(false);
	const searchRef = useRef<HTMLInputElement>(null);
	const listRef = useRef<HTMLDivElement>(null);
	const searchOwnsFocus = useRef(false);
	const [highlightedId, setHighlightedId] = useState<string | null>(null);
	const highlighted = useMemo(
		() => cards.find((c) => c.id === highlightedId) ?? picked ?? null,
		[cards, highlightedId, picked],
	);
	const q = query.trim().toLowerCase();
	const shown = useMemo(() => (q ? cards.filter((c) => `${c.name} ${c.hint ?? ""} ${c.hint ? t(c.hint) : ""} ${c.groups.map((g) => (g.startsWith("platform:") ? platformById(g.slice(9))?.title ?? "" : "")).join(" ")}`.toLowerCase().includes(q)) : cards), [cards, q, t]);
	const groups = useVoiceGroups(shown);
	const handleOpenChange = (next: boolean) => {
		setOpen(next);
		searchOwnsFocus.current = false;
		setHighlightedId(next ? value || null : null);
		if (!next) setQuery("");
	};
	const pickValue = (id: string) => {
		if (id === ADD) return onAdd?.();
		setQuery("");
		if (cards.some((card) => card.id === id)) onPick(id);
	};
	const focusSearchOption = (last: boolean, includeActions: boolean) => {
		const selector = includeActions ? '[role="option"]:not([data-disabled])' : '[data-voice-card][role="option"]:not([data-disabled])';
		const options = listRef.current?.querySelectorAll<HTMLElement>(selector);
		const option = last ? options?.[options.length - 1] : options?.[0];
		if (!option) return;
		searchOwnsFocus.current = false;
		option.focus({ preventScroll: true });
		option.scrollIntoView({ block: "nearest" });
	};
	const handleSearchKey = (event: React.KeyboardEvent<HTMLInputElement>) => {
		// Radix typeahead must not consume letters, spaces or text-editing keys from the search field.
		event.stopPropagation();
		if (event.defaultPrevented || event.nativeEvent.isComposing || event.keyCode === 229 || event.altKey || event.ctrlKey || event.metaKey) return;
		if (event.key === "ArrowDown" || event.key === "ArrowUp" || event.key === "Tab") {
			event.preventDefault();
			focusSearchOption(event.key === "ArrowUp" || (event.key === "Tab" && event.shiftKey), event.key === "Tab");
		} else if (event.key === "Enter") {
			event.preventDefault();
			if (event.repeat) return;
			const visible = groups.flatMap((group) => group.items);
			const next = visible.find((card) => card.id === highlightedId) ?? visible[0];
			if (!next) return;
			if (next.id !== value) pickValue(next.id);
			handleOpenChange(false);
		}
	};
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
					open={open}
					value={picked ? value : undefined}
					onValueChange={pickValue}
					onOpenChange={handleOpenChange}
				>
					<SelectTrigger className="h-8 min-w-0 flex-1 text-xs" data-voice-trigger aria-label={t(title || "Voice")}>
						<SelectValue placeholder={t("Choose a voice")}>
							{picked && (
								<span key={voicePulse} className={cn("flex min-w-0 items-center gap-1.5", voicePulse > 0 && "gz-value-pulse")}>
									<HugeiconsIcon icon={VoiceIcon} className="size-3.5 shrink-0 text-[var(--gz-ai)]" />
									<span className="truncate font-medium" data-no-translate>
										{picked.name}
									</span>
								</span>
							)}
						</SelectValue>
					</SelectTrigger>
					<SelectContent
						ref={listRef}
						data-voice-list
						onFocusCapture={(event) => {
							// Filtering out the selected item makes Radix focus the listbox. Keep an active search intact.
							if (event.target === event.currentTarget && searchOwnsFocus.current) {
								searchRef.current?.focus({ preventScroll: true });
							}
						}}
						onKeyDown={(event) => {
							if (event.key === "Tab" && searchRef.current) {
								event.preventDefault();
								searchRef.current.focus({ preventScroll: true });
							}
						}}
					>
						{cards.length > 8 && (
							<div className="bg-popover sticky top-0 z-10 p-1">
								<input
									ref={searchRef}
									value={query}
									onChange={(e) => setQuery(e.target.value)}
									onFocus={() => { searchOwnsFocus.current = true; }}
									onBlur={(e) => {
										if (e.relatedTarget !== listRef.current) searchOwnsFocus.current = false;
									}}
									onKeyDown={handleSearchKey}
									onPointerDown={(e) => e.stopPropagation()}
									placeholder={t("Find a voice")}
									aria-label={t("Find a voice")}
									className="border-input bg-background h-7 w-full rounded-md border px-2 text-xs outline-none"
									data-voice-search
								/>
							</div>
						)}
						<VoiceGroupItems
							groups={groups}
							{...(onAdd ? { add: ADD } : {})}
							onHighlight={(card) => setHighlightedId(card.id)}
						/>
						{highlighted && <HighlightedAuditionBar card={highlighted} />}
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
					aria-disabled={!canPlay}
					aria-pressed={playing === picked?.id}
					aria-label={!canPlay ? t("Choose a voice") : listen.label}
					title={!canPlay ? t("Choose a voice") : listen.label}
					onClick={() => void auditionVoice(picked, { allowCreate: true })}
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

