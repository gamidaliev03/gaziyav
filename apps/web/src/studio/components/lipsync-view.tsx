"use client";

// The Lipsync window (WISHES 94, 27.11): a generator of the left panel's AI tab, laid out the way a person works, top to
// bottom — the clip that will speak → the sound (words to say, or a recording) → the voice (the SAME picker as the Voice
// generator and the Translator, with «＋ Add voice») → the lipsync model (the price-sorted list) → «More settings»
// (folded, remembered: result, where it goes, length, captions, mute) — and one button with the price at the foot, never
// scrolled away. What was made sits under the form as result cards, like every generator's. The press is the consent; a
// dialog only above the limit of Settings → Services. Everything belongs to the clip: its draft, its run, its card —
// several clips run at once. Nothing reaches the timeline except as «Where» (the user's own pick) says; «Only Media»
// leaves the timeline as it is.

import { useEffect, useMemo, useRef, useState } from "react";
import { DEMO } from "@/demo/flag";
import { HugeiconsIcon } from "@/components/ui/icon";
import { ArrowDown01Icon, ArrowUp01Icon, PauseIcon, PlayIcon, Settings01Icon } from "@hugeicons/core-free-icons";
import { toast } from "sonner";
import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { ToolLayout } from "@/generate/components/tool-layout";
import { GenCard } from "@/generate/components/gen-card";
import { useAssetsPanelStore } from "@/components/editor/panels/assets/assets-panel-store";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useEditor } from "@/editor/use-editor";
import { cn } from "@/utils/ui";
import { mediaTimeFromSeconds, TICKS_PER_SECOND } from "@/wasm";
import { aiScript, applyLipVersion, chosenModel, lipsyncPlan, lipsyncSample, preflight, refreshServer, sampleKey, speakAndLipsync, speechIsCurrent, voiceOnly, voiceover } from "@/studio/client/actions";
import { type Preflight, studioApi } from "@/studio/client/api";
import { type ClipRef, currentClip, placeOnTimeline, projectFps, videoClipCount } from "@/studio/client/editor-bridge";
import type { FitChoice } from "@/studio/client/fit";
import { draftKey, isRunning, type LipDest, placeOf, type Run, useStudioStore, versionKey } from "@/studio/client/studio-store";
import { ownOnOffer } from "@/owngpu/catalog";
import { useTimelineStore } from "@/timeline/timeline-store";
import { setVoiceFromFile } from "@/studio/client/voice-file";
import { audioUnder, setVoiceFromAsset, setVoiceFromTimeline } from "@/studio/client/voice-timeline";
import { estimateSpeechSeconds, formatNumber, LIPSYNC_TAIL_SECONDS } from "@/studio/shared/models";
import { ModelLadder } from "./model-ladder";
import { optionsOfService } from "@/settings/jobs";
import { chooseHere } from "@/settings/project-defaults";
import { ServiceSwitch, useJobService } from "@/settings/service-switch";
import { PhotoAvatar, useSelectedPhoto } from "./photo-avatar";
import { SamplePlayer } from "./sample-player";
import { TakeButton } from "./take-button";
import { ResultCard } from "./result-card";
import { RunProgress, RunStatus, sayStudio } from "./run-status";
import { ScriptButton } from "./script-button";
import { myCards, type VoiceCard, VoicePicker } from "@/generate/components/voice-picker";
import { useCanAddVoice, useLibraryCards, useVoiceFitsModel } from "@/generate/service-voices";
import { AddVoiceDialog, removeSavedVoice, useSavedVoices } from "@/generate/components/my-voices";
import { t as tr, useLang, useT } from "@/i18n";
import { falChoice, openFalSettings, useFal, useKeys } from "@/fal/client";
import { VoiceModelSelect } from "@/fal/components/voice-model-select";
import { apiOf, type FalModel, falModel, modelsFor, price, usd } from "@/fal/models";
import { isOwnId } from "@/owngpu/catalog";
import { OwnResumeLine } from "@/owngpu/components/machine-line";

/** 0:01.2 */
const tc = (s: number) => {
	const t = Math.max(0, s);
	return `${Math.floor(t / 60)}:${formatNumber(t % 60, 1).padStart(4, "0")}`;
};
/** «6.0 s» (RU: «6,0 с»). */
const sec = (s: number) => tr("{s} s", { s: formatNumber(s, 1) });

/** Speech previews autoplay once per voice-over, even if the panel is re-opened. */
const autoplayed = new Set<string>();

type SoundSource = "text" | "timeline" | "file";

/** The four answers to «Where the result goes» (the user's permission for the timeline). */
const PLACES: Array<{ value: LipDest; label: string }> = [
	{ value: "replace", label: "In place" },
	{ value: "above", label: "Above the clip" },
	{ value: "insert", label: "Insert and shift" },
	{ value: "media", label: "Only Media" },
];

export function LipsyncView() {
	const t = useT();
	const editor = useEditor();
	const projectId = useEditor((e) => e.project.getActiveOrNull()?.metadata.id ?? "");
	// Primitive snapshots of the timeline, so the window follows the selection without re-rendering on every frame.
	const pins = useStudioStore((s) => s.pins);
	const clipKey = useEditor((e) => {
		const c = currentClip(e);
		return c ? [c.elementId, c.asset.id, c.start, c.length, c.at, c.asset.name, c.element.retime?.rate ?? 1] : [];
	});
	const hasSelection = useEditor((e) => e.selection.getSelectedElements().length > 0);
	const photo = useSelectedPhoto();
	const videoCount = useEditor((e) => videoClipCount(e));
	const audioBelow = useEditor((e) => {
		const c = currentClip(e);
		return c ? audioUnder(e, c.at, c.at + c.length).length : 0;
	});
	const audioFiles = useEditor((e) =>
		e.media
			.getAssets()
			.filter((a) => a.type === "audio" && !a.ephemeral)
			.slice(-12)
			.reverse()
			.map((a) => `${a.id}\t${a.name}`),
	);
	// biome-ignore lint/correctness/useExhaustiveDependencies: the pin changes the picked clip
	const clip = useMemo(() => (clipKey.length ? currentClip(editor) : null), [clipKey.join("|"), pins, editor]);
	// Everything below is this clip's: its draft, its run, its card (another clip never shows them).
	const key = clip ? draftKey(projectId, clip.elementId) : projectId;
	const clipId = clip?.elementId ?? null;

	const server = useStudioStore((s) => s.server);
	const drafts = useStudioStore((s) => s.drafts);
	const clipRuns = useStudioStore((s) => s.clipRuns);
	const versionsAll = useStudioStore((s) => s.versions);
	const limit = useStudioStore((s) => s.confirmAbove);
	const more = useStudioStore((s) => s.lipMore);
	const { patch: patchKey, setRun, pin, draft: getDraft, setLipMore } = useStudioStore.getState();
	const patch = (p: Parameters<typeof patchKey>[1]) => patchKey(key, p);
	// biome-ignore lint/correctness/useExhaustiveDependencies: drafts/server feed the getter
	const draft = useMemo(() => getDraft(key), [drafts, key, server, getDraft]);
	const fal = useFal((s) => s.status);

	useEffect(() => {
		void refreshServer();
		void useFal.getState().refresh();
	}, []);

	// The clip shown here is the lipsync clip of the project (it stays chosen after the selection is cleared).
	useEffect(() => {
		if (projectId && clipId && pins[projectId] !== clipId) pin(projectId, clipId);
	}, [projectId, clipId, pins, pin]);

	// Lipsync works like an effect on the selected clip: an old "whole edit" draft goes back to the clip.
	// biome-ignore lint/correctness/useExhaustiveDependencies: patch writes this clip's draft
	useEffect(() => {
		if (projectId && draft.source !== "clip") patch({ source: "clip" });
	}, [projectId, key, draft.source]);

	const voiceRun = clipRuns[`voiceover|${key}`];
	const ownLip = clipRuns[`lipsync|${key}`];
	// The result clip shows the card of the run that made it (the clip it came from is gone from the timeline).
	const madeHere = clipId && !ownLip?.done ? Object.values(clipRuns).find((r) => r.kind === "lipsync" && r.done && r.result?.elementId === clipId) : undefined;
	const lipRun = ownLip;
	const cardRun = lipRun?.done ? lipRun : madeHere;
	// lip5: the clip's sample (rule E) is a run of its own: it plays in the panel, nothing lands on the timeline
	const sampleRun = clipRuns[`lipsync|${sampleKey(key)}`];
	const busyVoice = isRunning(voiceRun);
	const busyLip = isRunning(lipRun);
	const busySample = isRunning(sampleRun);
	const busy = busyVoice || busyLip || busySample;

	const settings = server?.settings;
	const text = draft.text.trim();
	const audioOnly = !!draft.audioOnly;
	// biome-ignore lint/correctness/useExhaustiveDependencies: the plan reads the timeline and the draft
	const plan = useMemo(() => (projectId ? lipsyncPlan(editor, projectId, clipId) : null), [editor, projectId, clip, draft]);
	// The magnet as the timeline button shows it now (the editor's own flag follows it a moment later).
	const magnetOn = useTimelineStore((s) => s.rippleEditingEnabled);
	const lastPlace = useStudioStore((s) => s.lastPlace);
	const lastFit = useStudioStore((s) => s.lastFit);
	const videoSeconds = plan?.videoSeconds ?? 0;
	const estimateSeconds = estimateSpeechSeconds(text.length, settings?.speechSpeed ?? 1);
	const source: SoundSource = draft.voice === "timeline" ? "timeline" : draft.voice === "file" ? "file" : "text";
	// Words | Recording: what the person chose to give the clip. Switching to Recording changes nothing until a recording
	// is picked; back to Words brings the voice picked for words back.
	const [mode, setMode] = useState<"words" | "recording">(source === "text" ? "words" : "recording");
	// biome-ignore lint/correctness/useExhaustiveDependencies: another clip starts on its own draft's sound
	useEffect(() => setMode(source === "text" ? "words" : "recording"), [key]);
	useEffect(() => {
		if (source !== "text") setMode("recording");
	}, [source]);
	const waitingRecording = mode === "recording" && source === "text";
	const lang = useLang((s) => s.code);
	const current = speechIsCurrent(key) && !!draft.speech;
	const speech = waitingRecording ? undefined : draft.speech;
	// New words still to be voiced: the button voices them first (one run), the price includes the voice.
	const needVoice = source === "text" && !current && !waitingRecording;
	const speechSeconds = speech && current ? speech.seconds : text ? estimateSeconds : videoSeconds || 5;
	// biome-ignore lint/correctness/useExhaustiveDependencies: drafts and the status feed the model
	const model = useMemo(() => chosenModel(key, speechSeconds), [key, speechSeconds, drafts, fal]);
	// the lipsync models of the service chosen for Lipsync only (Settings → Services, or this project's pick; WISHES 122):
	// WaveSpeed's, kie.ai's or the own card's, never mixed; the quiet word beside the ladder is the service and its switch
	const keys = useKeys();
	const { row: lipRow, service: lipService } = useJobService("lipsync");
	const models = useMemo(() => {
		const listed = lipRow ? optionsOfService(lipRow.options, lipService).map((o) => falModel(o.id)).filter((m): m is FalModel => !!m) : [];
		return listed.length ? listed : modelsFor("lipsync", keys).filter((m) => String(apiOf(m)) === String(apiOf(falModel(model.id))));
	}, [lipRow, lipService, keys, model.id]);
	// a clip's draft keeps its model only while it is of the job's service: another service's pick runs the job's model
	// biome-ignore lint/correctness/useExhaustiveDependencies: only a change of the service (or of the clip) re-checks it
	useEffect(() => {
		if (lipRow && draft.model && !models.some((m) => m.id === draft.model)) patch({ model: "" });
	}, [lipService, key]);
	const lipApi = apiOf(falModel(model.id));
	// «My voices» of the picked voice model only (a voice belongs to one platform)
	const savedVoices = useSavedVoices();
	const [addingVoice, setAddingVoice] = useState(false);
	// One picker everywhere (Voice-over, the Translator, here): the voices he added for the picked voice model's platform,
	// then that model's own ready voices — the same cards, groups and samples. Nothing is cloned by itself.
	const libraryCards = useLibraryCards(lang === "ru" ? "ru" : "en");
	const voiceCards = useMemo<VoiceCard[]>(() => [...myCards(savedVoices), ...libraryCards], [savedVoices, libraryCards]);
	// The voice follows the voice model: one of its platform stays (through a change of the model too), any other — and a
	// new draft — is the model's first ready voice.
	const voiceNow = useVoiceFitsModel(source === "text" ? draft.voice : (draft.wordsVoice ?? ""), (v) => (source === "text" ? patch({ voice: v, voiceName: "" }) : patch({ wordsVoice: v })));
	const canAddVoice = useCanAddVoice();
	const audioInput = useRef<HTMLInputElement>(null);
	const pickVoice = (v: string) => patch({ voice: v, wordsVoice: v, voiceName: voiceCards.find((x) => x.id === v)?.name ?? "" });
	const pickRecording = (v: string) => {
		if (v === "pick-file") return audioInput.current?.click();
		if (v === "timeline") {
			if (!clip) return toast.error(t("Select the video clip on the timeline first"));
			// The marked In/Out piece when there is one: its own sound, not the whole clip's.
			const span = plan?.piece ?? { start: clip.at, end: clip.at + clip.length };
			setVoiceFromTimeline(editor, key, span.start, span.end).catch((err) => toast.error(sayStudio((err as Error).message)));
			return;
		}
		if (v.startsWith("media:")) {
			const asset = editor.media.getAssets().find((a) => a.id === v.slice(6));
			if (!asset) return;
			setVoiceFromAsset(key, asset).catch((err) => toast.error(sayStudio((err as Error).message)));
		}
	};
	const chooseMode = (m: string) => {
		if (m === "words") {
			setMode("words");
			if (source !== "text") patch({ voice: draft.wordsVoice ?? "", voiceName: "" });
		} else setMode("recording");
	};
	const fit = plan?.fit ?? "loop";
	const fitChoices = current ? plan?.options : null;
	// the key of the service the chosen lipsync model runs on: an own-card model needs the Vast.ai key, not WaveSpeed's
	// (an own-card-only setup was told «Add your WaveSpeed key first» and the button stayed off: a dead end)
	const ownLips = String(lipApi) === "own";
	const noKey = !!fal && (ownLips ? !ownOnOffer() : !(lipApi === "kie" ? fal.kie.key : fal.key));

	// Every price comes from the pre-flight (the server's table, the run's own plan): the page computes none.
	const tts = falChoice("tts");
	// A lipsync of this clip paid before the window reloaded and not picked up yet: it comes back, nothing is charged again.
	const heldLip = useStudioStore((s) => Object.values(s.pending).some((j) => j.kind === "lipsync" && j.projectId === projectId && ((j.meta as { key?: string }).key === key || (j.meta as { clip?: { elementId?: string } }).clip?.elementId === clipId)));
	// What goes (and is paid): as long as the speech — the clip is cut to it, or made as long — except the whole clip
	// (pad), the voice fitted to the clip (speed) or cut to it (cut). Before the voice exists: its estimated length.
	const sentVideo = needVoice
		? (lastFit === "pad" && estimateSeconds < videoSeconds ? videoSeconds : estimateSeconds)
		: fit === "pad" || fit === "speed" || fit === "cut"
			? videoSeconds
			: speech
				? speechSeconds
				: videoSeconds;
	// biome-ignore lint/correctness/useExhaustiveDependencies: lastPlace is read by placeOf
	const place: LipDest = useMemo(() => placeOf(draft, magnetOn), [draft, magnetOn, lastPlace]);
	const magnetic = !!clip && magnetOn && clip.trackId === editor.scenes.getActiveScene().tracks.main.id;
	const trims = fit === "trim" || (needVoice && estimateSeconds < videoSeconds - 0.4 && (lastFit ?? "trim") === "trim");
	// what «Where» does to the timeline, in one quiet line (it is the permission, so it stays said)
	const placeHint =
		place === "media"
			? "Into Media · the timeline stays as it is"
			: place === "above"
				? trims
					? "A new track above · the clip is trimmed to it and muted"
					: "A new track above, same start · the clip is muted under it"
				: trims
					? magnetic || place === "insert"
						? "The clip takes the voice's length · what follows moves up"
						: "The clip takes the voice's length · a gap stays after it"
					: place === "insert" || magnetic
						? magnetic && place === "replace"
							? "Magnetic main track: what follows moves along, no gaps"
							: "What follows moves by the difference"
						: "Same start · the rest of the clip follows · nothing is covered";

	// Pre-flight: re-checked whenever the clip, the words, the speech or the model changes. It holds THE price: the voice
	// still to make (typed words) and the lipsync of what goes — the run's own plan (only the speech, in pieces).
	// «estimate»: the words are not voiced yet; «voice»: the voice under the clip only; «real»: the sound exists.
	const checkMode: "real" | "estimate" | "voice" | null = !projectId || !clip || waitingRecording ? null : needVoice ? (audioOnly ? (text ? "voice" : null) : "estimate") : speech && current && !audioOnly ? "real" : null;
	const [check, setCheck] = useState<{ loading: boolean; result?: Preflight | null; error?: string; for?: string }>({ loading: false });
	const voiceAsk = needVoice && text ? { chars: text.length } : undefined;
	// no words yet: every model's price for the whole clip (the list compares them); the button stays without a price
	const askSeconds = text ? estimateSeconds : videoSeconds || 5;
	const estimateFit = needVoice && lastFit === "pad" ? "pad" : "trim";
	// A finished lipsync is checked again: the same one now comes from the cache (free), and the price must say so.
	const checkKey = [key, checkMode, speech?.fileId, current, model.id, audioOnly, fal?.key, fal?.kie.key, plan?.sent?.start, plan?.sent?.end, cardRun?.result?.assetId ?? "", sampleRun?.sample?.fileId ?? "", needVoice ? `${voiceAsk?.chars}:${draft.voice}:${askSeconds.toFixed(2)}:${estimateFit}:${tts.id}` : "", ...clipKey].join("|");
	// biome-ignore lint/correctness/useExhaustiveDependencies: checkKey lists everything the pre-flight depends on
	useEffect(() => {
		if (!checkMode) {
			setCheck({ loading: false });
			return;
		}
		const abort = new AbortController();
		setCheck({ loading: true, for: checkKey });
		const timer = setTimeout(() => {
			preflight(editor, projectId, abort.signal, clipId, checkMode === "real" ? {} : { voice: voiceAsk, estimateSeconds: askSeconds, voiceOnly: checkMode === "voice", fit: estimateFit })
				.then((result) => !abort.signal.aborted && setCheck({ loading: false, result, for: checkKey }))
				.catch((e) => !abort.signal.aborted && setCheck({ loading: false, error: (e as Error).message, for: checkKey }));
		}, 300);
		return () => {
			clearTimeout(timer);
			abort.abort();
		};
	}, [checkKey]);

	// The new voice plays once as soon as it is ready — listen while the lipsync runs.
	const audio = useRef<HTMLAudioElement>(null);
	useEffect(() => {
		if (!voiceRun?.done || !speech?.fileId || autoplayed.has(speech.fileId)) return;
		autoplayed.add(speech.fileId);
		if (voiceRun.chain) return; // «voice → lipsync»: the result plays, not the voice alone
		void audio.current?.play().catch(() => {});
	}, [voiceRun?.done, speech?.fileId]);

	// A finished result is brought into view under the form (the results lie under it, as every generator's do).
	const results = useRef<HTMLDivElement>(null);
	useEffect(() => {
		if (cardRun?.done) requestAnimationFrame(() => results.current?.scrollIntoView({ block: "nearest" }));
	}, [cardRun?.done, cardRun?.result?.assetId]);

	type Press = { fresh?: boolean; voiceOnly?: boolean; sample?: boolean; seed?: number; guidance?: number };
	const [confirm, setConfirm] = useState<null | Press>(null);
	const [queued, setQueued] = useState<null | Press>(null);
	const [ladderOpen, setLadderOpen] = useState(false);
	// biome-ignore lint/correctness/useExhaustiveDependencies: a press waiting for its price belongs to this clip only
	useEffect(() => setQueued(null), [key]);
	const [fitting, setFitting] = useState(false);

	// The versions of this piece (the clip's original media and where the piece starts in it).
	const pieceStart = clip ? clip.start + (plan?.piece ? plan.piece.start - clip.at : 0) : 0;
	// A clip that shows a version already belongs to that piece's list; else the list of the clip's own piece.
	const vKey = clip ? (Object.keys(versionsAll).find((k) => k.startsWith(`${projectId}|`) && versionsAll[k].some((v) => v.assetId === clip.asset.id)) ?? versionKey(projectId, clip.asset.id, pieceStart)) : "";
	const versions = versionsAll[vKey] ?? [];
	const showing = clip?.asset.id;
	const root = useRef<HTMLDivElement>(null);
	// the card's quiet line: the model, the length and the price of the version it shows
	const cardVersion = cardRun?.result ? Object.values(versionsAll).flat().find((v) => v.assetId === cardRun.result?.assetId) : undefined;
	const cardMeta = [cardVersion?.model ?? "", cardVersion?.cost && !isOwnId(String(cardVersion.model ?? "")) ? usd(cardVersion.cost) : ""].filter(Boolean);

	const shorten = async () => {
		if (!settings?.agent) {
			toast.error(t("The AI agent needs a WaveSpeed key: Settings → Services."));
			return;
		}
		setFitting(true);
		try {
			await aiScript(key, { kind: "fit" }, { seconds: videoSeconds, context: clip?.asset.name ?? "clip" });
		} catch (e) {
			toast.error(sayStudio((e as Error).message.split("\n\nDetails:")[0]));
		} finally {
			setFitting(false);
		}
	};

	const pf = check.result && check.for === checkKey ? check.result : null;
	const checked = !checkMode || (!check.loading && check.for === checkKey && (!!check.result || !!check.error));
	const problem: string | null = noKey
		? ownLips
			? "Add the Vast.ai key first"
			: "Add your WaveSpeed key first"
		: !clip
			? "Select a video clip on the timeline"
			: waitingRecording
				? "Choose a recording"
				: source === "text" && !text && !current
					? audioBelow === 0
						? "No sound under the clip — type the words or choose a sound"
						: "Type what they say"
					: source !== "text" && !speech
						? "Choose the sound first"
						: source !== "text" && !current
							? "The sound changed — choose it again"
							: checkMode && checked && !pf && check.error
								? sayStudio(check.error)
								: audioOnly
									? null
									: (pf?.blocking ?? null);
	// the answered pre-flight, for the department's walk (test/lipsync-walk.mjs compares the panel with it)
	useEffect(() => {
		if (pf) (window as unknown as { __lipsyncPreflight?: unknown }).__lipsyncPreflight = pf;
	}, [pf]);
	// The same piece, voice and model were lipsynced before: it comes back free.
	const remade = !!pf?.cached;
	const pfChecks = (pf?.checks ?? []).filter((c) => !(fitChoices && /^Speech ≈/.test(c.text)));
	const pfWarnings = pfChecks.filter((c) => c.level !== "ok");

	// One total for what this press sends, as the server states it: the voice still to make, plus the lipsync (none when
	// it was made before). The same number goes to the limit check and is what the run is charged.
	const onCardLip = isOwnId(String(model.id));
	const onCardVoice = isOwnId(String(tts?.id ?? ""));
	const voiceUsd = onCardVoice ? 0 : (pf?.voiceUsd ?? 0);
	const lipUsd = onCardLip ? 0 : (pf?.usd ?? 0);
	const total = heldLip ? 0 : onCardLip || onCardVoice ? voiceUsd + (onCardLip ? 0 : Math.max(0, (pf?.total ?? 0) - (pf?.voiceUsd ?? 0))) : (pf?.total ?? 0);
	const exact = !!pf && !pf.estimated;
	// money as every generator writes it (fal/models.ts usd): the sum that is charged, or «from» before the voice exists
	const money = usd;
	const priced = !checkMode ? !needVoice : !!pf && !(needVoice && !text);
	const priceText = !checked || !priced ? "" : heldLip ? t("paid") : total <= 0 ? (remade ? t("free · made before") : onCardLip || onCardVoice ? "" : t("free")) : exact ? money(total) : t("up to {price}", { price: money(total) });
	const ready = !problem && checked && priced && !busy;
	/** What a press costs, as the server states it: a sample its `sample.usd`; a new take the lipsync again. */
	const pressSum = (o: Press) => (o.voiceOnly ? voiceUsd : o.sample ? (sampleOffer?.usd ?? 0) : o.fresh ? (needVoice ? voiceUsd : 0) + lipUsd : total);
	// lip5: the result's length as the run will make it — the pre-flight's plan (its frames + the tail it bills), not a guess
	const planSeconds = pf?.plan && pf.plan.wholeSeconds > (falModel(model.id)?.minSeconds ?? 0) + LIPSYNC_TAIL_SECONDS ? pf.plan.wholeSeconds - LIPSYNC_TAIL_SECONDS : undefined;
	const resultSeconds = planSeconds ?? pf?.seconds ?? 0;
	const serverSample = !audioOnly && !remade && !needVoice && pf?.sample && pf.sample.usd > 0 ? pf.sample : null;
	// lip5 A2: a per-second model is sampled itself (3 s of it is cheap, priced by the same table the run bills by); a
	// flat-priced one falls back to the server's pick — the button's tooltip names it
	const chosenFal = falModel(model.id);
	const sampleOffer = serverSample
		? chosenFal?.unit === "second" && !chosenFal.api
			? { ...serverSample, model: chosenFal.id, usd: price(chosenFal, serverSample.seconds), own: true }
			: { ...serverSample, own: serverSample.model === model.id }
		: null;
	const sampleTitle = (id: string) => falModel(id)?.title ?? id;
	const sampleShown = sampleRun?.sample && !busy ? sampleRun : undefined;
	// a reason in place of the label when the press can't run for want of words or sound (the button never lies)
	const reasonOnButton = problem === "No sound under the clip — type the words or choose a sound";

	const watch = () => {
		editor.playback.seek({ time: mediaTimeFromSeconds({ seconds: cardRun?.resultAt ?? 0 }) });
		editor.playback.play();
	};
	const hideCard = () => cardRun && setRun("lipsync", undefined, cardRun.key);
	const undo = () => {
		// The panel shows the button again and the timeline the original: no toast over that button.
		editor.command.undo();
		hideCard();
	};
	const tryAnother = () => {
		if (cardRun?.result?.replaced && editor.media.getAssets().some((a) => a.id === cardRun.result?.assetId)) editor.command.undo();
		hideCard();
	};

	/** The press: the run (voice → lipsync, or the voice under the clip). `agreed`:
	 * the total the press consented to (the lipsync after a new voice may not cost more than that or the limit). */
	const run = (o: Press = {}, agreed = 0) => {
		if (!clip) return;
		const id = clip.elementId;
		if (o.sample) {
			void lipsyncSample(editor, projectId, id, undefined, { sampleModel: sampleOffer?.own && sampleOffer.model !== pf?.sample?.model ? sampleOffer.model : undefined });
			return;
		}
		if (o.voiceOnly) {
			void voiceover(editor, projectId, undefined, { clipId: id });
			return;
		}
		if (audioOnly) {
			void (async () => {
				if (needVoice) {
					const v = await voiceover(editor, projectId, undefined, { clipId: id });
					if (!v?.done) return;
				}
				voiceOnly(editor, projectId, id);
			})();
			return;
		}
		void speakAndLipsync(editor, projectId, id, { fresh: o.fresh, seed: o.seed, guidance: o.guidance, agreedUsd: needVoice ? Math.max(limit, agreed) : undefined });
	};
	/** The button: no question under the limit of Settings → Services; above it, one dialog with the total. A press while the
	 * pre-flight is still answering waits for its price (⌘↵ right after the typing is never lost, never unpriced). */
	const go = (o: Press = {}) => {
		if (!checked && !busy) {
			setQueued(o);
			return;
		}
		if (o.voiceOnly ? !pf : !ready) return;
		if (o.sample && !sampleOffer) return;
		const sum = pressSum(o);
		if (sum > limit + 1e-9) {
			setConfirm(o);
			return;
		}
		run(o, sum);
	};
	// biome-ignore lint/correctness/useExhaustiveDependencies: go reads the answered pre-flight
	useEffect(() => {
		if (!queued || !checked) return;
		setQueued(null);
		go(queued);
	}, [queued, checked]);

	const footerRun: Run | undefined = busyVoice ? voiceRun : busyLip ? lipRun : busySample ? sampleRun : lipRun?.error ? lipRun : sampleRun?.error ? sampleRun : voiceRun?.error ? voiceRun : undefined;
	const label = audioOnly ? (needVoice ? "Voice it under the clip" : "Put the voice under the clip") : needVoice ? "Voice and lipsync" : "Lipsync";
	// «voice → lipsync» as one run: the voice's steps first, then the lipsync's
	const chainSteps = (r: Run) => (r.kind === "voiceover" ? (r.chain ? { offset: 0, total: (r.job?.stages.length ?? 3) + 2 } : undefined) : voiceRun?.chain && voiceRun.done ? { offset: voiceRun.job?.stages.length ?? 3, total: (voiceRun.job?.stages.length ?? 3) + (r.job?.stages.length ?? 2) } : undefined);

	const piece = plan?.piece;
	const pieceLine = clip ? (piece ? `${t("In/Out piece")} ${tc(piece.start)}–${tc(piece.end)} · ${sec(piece.end - piece.start)}` : `${t("Whole clip")} · ${sec(clip.length)}`) : "";

	const recordingValue = source === "timeline" ? "timeline" : source === "file" ? (speech?.mediaId ? `media:${speech.mediaId}` : "file") : "";
	const fileName = source === "file" ? draft.voiceName || t("Audio file") : "";
	const toggles: Array<{ id: string; on: boolean; label: string; set: (v: boolean) => void; show: boolean }> = [
		{ id: "captions", on: draft.captions, label: "Captions", set: (v) => patch({ captions: v }), show: source === "text" },
		{ id: "mute", on: draft.muteOriginal, label: "Mute the original", set: (v) => patch({ muteOriginal: v }), show: audioOnly || place === "above" },
	];
	// the folded row says what is not the usual inside it, so a closed fold never hides why the button reads otherwise
	const foldSummary = [audioOnly ? t("Voice under the clip") : "", !audioOnly && clip ? t(PLACES.find((p) => p.value === place)?.label ?? "") : ""].filter(Boolean).join(" · ");

	if (!projectId) return null;

	return (
		<ToolLayout
			rootRef={root}
			attrs={{ "data-lipsync-window": "", "data-lipsync-key": key }}
			form={
			<div className="flex shrink-0 grow flex-col gap-2 px-2 pt-1 pb-2" data-lipsync-form>
			<input
				ref={audioInput}
				type="file"
				accept="audio/*,.mp3,.wav,.m4a"
				className="hidden"
				data-testid="voice-file"
				onChange={(e) => {
					const f = e.target.files?.[0];
					e.target.value = "";
					if (!f) return;
					setVoiceFromFile(editor, key, f).catch((err) => toast.error(sayStudio((err as Error).message)));
				}}
			/>
				{noKey && (
					<button type="button" onClick={openFalSettings} className="bg-primary/10 ring-primary/25 flex items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs ring-1" data-lipsync-nokey>
						<HugeiconsIcon icon={Settings01Icon} className="size-3.5 shrink-0" />
						<span className="flex-1">{t(ownLips ? "The own card runs on your Vast.ai key." : "Lipsync and voices run on your WaveSpeed key.")}</span>
						<span className="font-medium">{t("Add key")}</span>
					</button>
				)}

				{/* 1 · the clip that will speak (a selected photo becomes one first) */}
				{photo ? <PhotoAvatar /> : <ClipLine clip={clip} piece={pieceLine} empty={videoCount === 0 ? "Put a video on the timeline, then select it" : hasSelection ? "Pick a video clip on the timeline" : "Select a video clip on the timeline"} />}

				{/* 2 · the sound: words to say, or a recording */}
				<Segmented
					id="lip-source"
					value={mode}
					options={[
						{ value: "words", label: t("Words") },
						{ value: "recording", label: t("Recording") },
					]}
					onChange={chooseMode}
				/>
				{mode === "words" ? (
					<div className="flex flex-col gap-1.5">
						<Textarea
							rows={3}
							className="field-sizing-content min-h-20 max-h-48 shrink-0 resize-none text-sm"
							aria-label={t("Voice-over text")}
							placeholder={t("What they say")}
							data-lipsync-text
							value={draft.text}
							onChange={(e) => patch({ text: e.target.value })}
							onKeyDown={(e) => {
								// ⌘↵ (Ctrl+Enter): the one button
								if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
									e.preventDefault();
									e.stopPropagation();
									go();
								}
							}}
						/>
						<div className="flex flex-wrap items-center justify-end gap-1.5">
							<span className="text-muted-foreground min-w-[5rem] flex-1 text-[11px] tabular-nums" data-testid="text-length">
								{text ? `${text.length} · ≈ ${sec(estimateSeconds)}${videoSeconds > 0 ? ` / ${sec(videoSeconds)}` : ""}` : ""}
							</span>
							{text && videoSeconds > 0 && estimateSeconds > videoSeconds + 0.4 && (
								<Button size="sm" variant="ghost" className="h-7 px-2 text-xs" disabled={fitting} onClick={() => void shorten()}>
									{fitting && <Spinner className="size-3" />}
									{t("Shorten")}
								</Button>
							)}
							<ScriptButton projectId={key} seconds={videoSeconds || 10} context={clip?.asset.name ?? ""} />
						</div>
					</div>
				) : (
					<Select value={recordingValue || undefined} onValueChange={pickRecording}>
						<SelectTrigger className="h-8 min-w-0 text-xs" data-lipsync-sound aria-label={t("Recording")}>
							<SelectValue placeholder={t("Choose a recording")}>
								{recordingValue && (
									<span className="block min-w-0 truncate" data-no-translate={source === "file" ? true : undefined}>
										{source === "file" ? fileName : t("Audio under the clip")}
									</span>
								)}
							</SelectValue>
						</SelectTrigger>
						<SelectContent>
							<SelectItem value="timeline" disabled={!clip || audioBelow === 0} className="text-xs" data-lipsync-sound-option="timeline">
								{t("Audio under the clip")}
								{audioBelow > 0 ? <span className="text-muted-foreground ml-1.5">· {audioBelow}</span> : null}
							</SelectItem>
							{audioFiles
								.map((x) => x.split("\t"))
								.map(([id, name]) => (
									<SelectItem key={id} value={`media:${id}`} className="text-xs" data-lipsync-sound-option={`media:${id}`}>
										<span data-no-translate>{name}</span>
									</SelectItem>
								))}
							<SelectItem value="pick-file" className="text-xs" data-lipsync-sound-option="pick-file">
								{t("Choose a file…")}
							</SelectItem>
						</SelectContent>
					</Select>
				)}
				{speech && (
					<div className="flex items-center gap-2" data-speech>
						{/* biome-ignore lint/a11y/useMediaCaption: speech preview */}
						<audio ref={audio} controls src={studioApi.fileUrl(speech.fileId)} className="h-8 min-w-0 flex-1 [color-scheme:dark]" preload="metadata" />
						<span className={cn("shrink-0 text-[11px] tabular-nums", current ? "text-muted-foreground" : "text-amber-500")}>{current ? sec(speech.seconds) : t("outdated")}</span>
					</div>
				)}

				{/* 3 · the voice: the voice model, then the one shared picker (with «＋ Add voice» where the platform clones) */}
				{mode === "words" && (
					<>
						<Field label="Voice model">
							<VoiceModelSelect className="h-auto min-h-8 py-1 [&_.truncate]:whitespace-normal" />
						</Field>
						<div data-lipsync-voice={voiceNow}>
							<VoicePicker
								label="lipsync"
								title="Voice"
								cards={voiceCards}
								value={voiceNow}
								onPick={pickVoice}
								onAdd={canAddVoice ? () => setAddingVoice(true) : undefined}
								onRemove={(id) => void removeSavedVoice(id, t).then((gone) => gone && voiceNow === id && patch({ voice: "", wordsVoice: "", voiceName: "" }))}
							/>
						</div>
						<AddVoiceDialog open={addingVoice} onOpenChange={setAddingVoice} onAdded={pickVoice} />
					</>
				)}

				{/* 4 · the lipsync model, cheapest first, this clip's price on each */}
				{!audioOnly && (
					<Field label="Model">
						<div className="flex min-w-0 items-center gap-1 [&>button:first-child]:min-w-0 [&>button:first-child]:flex-1">
						<ModelLadder
							models={models}
							chosen={{ id: model.id, title: model.title }}
							pf={pf}
							checked={checked}
							sentSeconds={sentVideo}
							money={money}
							exact={exact}
							remade={remade}
							open={ladderOpen}
							onOpenChange={setLadderOpen}
							onChoose={(id) => {
								patch({ model: id });
								void chooseHere("lipsync", id).catch(() => {});
							}}
						/>
						<ServiceSwitch job="lipsync" />
						</div>
					</Field>
				)}

				{/* 5 · everything rarely touched, folded and remembered */}
				<button
					type="button"
					aria-expanded={more}
					className="text-muted-foreground hover:text-foreground -mx-0.5 flex min-w-0 items-center gap-1 rounded px-0.5 py-1 text-left text-[11px]"
					onClick={() => setLipMore(!more)}
					data-lipsync-more={more ? "open" : "closed"}
				>
					<HugeiconsIcon icon={more ? ArrowUp01Icon : ArrowDown01Icon} className="size-3 shrink-0" />
					<span className="shrink-0">{t(more ? "Fewer settings" : "More settings")}</span>
					{!more && foldSummary && <span className="min-w-0 truncate opacity-70">· {foldSummary}</span>}
				</button>
				{more && (
					<div className="flex flex-col gap-2" data-lipsync-more-body>
						{clip && (
							<Field label="Result">
								<Segmented
									id="lip-result"
									value={audioOnly ? "audio" : "lipsync"}
									options={[
										{ value: "lipsync", label: t("Lipsync") },
										{ value: "audio", label: t("Voice under the clip") },
									]}
									onChange={(v) => patch({ audioOnly: v === "audio" })}
								/>
							</Field>
						)}
						{!audioOnly && clip && (
							<Field label="Where">
								<div className="flex min-w-0 flex-col gap-1">
									<Segmented id="place" value={place} options={PLACES.map((p) => ({ value: p.value, label: t(p.label) }))} onChange={(v) => patch({ place: v as LipDest, replaceClip: v !== "above" })} />
									<span className="text-muted-foreground text-[10.5px] leading-tight" data-testid="place-hint">
										{t(placeHint)}
									</span>
								</div>
							</Field>
						)}
						{!audioOnly && fitChoices && speech && (
							<Field label="Length">
								<Select value={fit} onValueChange={(v) => patch({ fit: v as FitChoice })}>
									<SelectTrigger className="h-auto min-h-8 py-1 text-xs" data-testid="fit">
										<SelectValue>
											<span className="block min-w-0 text-left whitespace-normal">{t(fitChoices.find((o) => o.id === fit)?.label ?? "")}</span>
										</SelectValue>
									</SelectTrigger>
									<SelectContent>
										{fitChoices.map((o) => (
											<SelectItem key={o.id} value={o.id} className="text-xs" data-fit-option={o.id}>
												{t(o.label)} <span className="text-muted-foreground ml-1.5">{t(o.hint, Object.fromEntries(Object.entries(o.vars ?? {}).map(([k, v]) => [k, k === "n" ? v : sec(v)])))}</span>
											</SelectItem>
										))}
									</SelectContent>
								</Select>
							</Field>
						)}
						{!audioOnly && clip && speech && current && plan?.base && (
							<LengthBars
								clipSeconds={plan.base.end - plan.base.start}
								speechSeconds={speech.seconds}
								sentFrom={plan.offset}
								sentSeconds={sentVideo}
								fit={fit}
								maxOffset={plan.maxOffset}
								step={1 / projectFps(editor)}
								onOffset={(v) => patch({ offset: v })}
							/>
						)}
						<div className="flex flex-wrap gap-1.5 empty:hidden" data-lipsync-toggles>
							{toggles
								.filter((x) => x.show)
								.map((x) => (
									<button
										key={x.id}
										type="button"
										aria-pressed={x.on}
										data-lipsync-toggle={x.id}
										onClick={() => x.set(!x.on)}
										className={cn("inline-flex h-6 items-center rounded-full border px-2.5 text-[11px] transition-colors", x.on ? "border-primary/60 bg-primary/15 text-foreground" : "text-muted-foreground hover:text-foreground border-border")}
									>
										{x.on ? "✓ " : ""}
										{t(x.label)}
									</button>
								))}
						</div>
					</div>
				)}

				{/* the checks: only what is wrong, and the result's length */}
				{speech && current && !audioOnly && (
					<div className="flex flex-col gap-1 text-[11px] empty:hidden" data-testid="preflight">
						{check.error && checked && <span className="text-destructive">{sayStudio(check.error)}</span>}
						{pf && checked && (
							<span className="text-muted-foreground tabular-nums" data-testid="result-seconds" data-seconds={String(resultSeconds)}>
								{t("Result ≈ {s}", { s: sec(resultSeconds) })}
							</span>
						)}
						{pf &&
							checked &&
							pfWarnings.map((c) => (
								<span key={c.text} className={cn(c.level === "warn" ? "text-amber-500" : "text-destructive")}>
									{c.level === "warn" ? "! " : "✕ "}
									{sayStudio(c.text)}
								</span>
							))}
					</div>
				)}

			</div>
			}
			// what was made: under the form, as every generator's results (beside it in a wide window)
			results={
				<div ref={results} className="flex flex-col gap-2 px-2 pb-2 empty:hidden" data-lipsync-results>
					{sampleShown && (
						<SamplePlayer
							run={sampleShown}
							wholePrice={checked && priced && !problem ? priceText : ""}
							reuse={!!pf?.sample?.reuse && pf.sample.model === model.id}
							wholeModel={model.title}
							onWhole={() => go()}
							onOtherModel={() => {
								root.current?.querySelector("[data-lipsync-ladder]")?.scrollIntoView({ block: "nearest" });
								setLadderOpen(true);
							}}
							onHide={() => setRun("lipsync", undefined, sampleKey(key))}
						/>
					)}
					{cardRun?.done && !busy && cardRun.result?.toMedia && <MediaResultCard run={cardRun} meta={cardMeta} onHide={hideCard} />}
					{cardRun?.done && !busy && !cardRun.result?.toMedia && <ResultCard run={cardRun} meta={cardMeta} onTryAnother={tryAnother} onUndo={undo} onWatch={watch} onHide={hideCard} />}
					{cardRun?.done && !busy && !audioOnly && <TakeButton price={checked && pf?.usd != null ? money(lipUsd) : ""} disabled={!ready} onTake={(o) => go({ fresh: true, ...o })} />}
					{versions.length > 0 && (
						<div className="flex flex-wrap items-center gap-1.5" data-lipsync-versions>
							<span className="text-muted-foreground text-[11px]">{t("Versions")}</span>
							{versions.map((v, i) => (
								<button
									key={v.assetId}
									type="button"
									data-lipsync-version={v.assetId}
									data-no-translate
									title={`${v.name} · ${sec(v.length)}${v.cost ? ` · ${money(v.cost)}` : ""}`}
									onClick={() => showing !== v.assetId && applyLipVersion(editor, vKey, v.assetId)}
									className={cn("inline-flex h-6 items-center rounded-md border px-2 text-[11px] tabular-nums", showing === v.assetId ? "border-primary bg-primary/15" : "hover:bg-accent border-border")}
								>
									{t("v{n}", { n: versions.length - i })} · {v.model || "—"}
								</button>
							))}
						</div>
					)}
				</div>
			}
			foot={
			<>
			{/* the foot: the problem in one line, the one button with its price, the quiet second actions */}
			<div className="bg-background flex shrink-0 flex-col gap-2 border-t px-2 pt-2 pb-2.5" data-lipsync-footer>
				{problem && !reasonOnButton && (
					<p className="text-[11px] leading-snug text-amber-500" data-testid="footer-hint">
						{t(problem)}
						{noKey && !DEMO && (
							<button type="button" className="text-foreground -my-1 ml-0.5 inline-flex min-h-6 items-center rounded-md px-1 align-middle underline underline-offset-2" onClick={openFalSettings} data-ai-open-settings>
								{t("Settings → Services")}
							</button>
						)}
					</p>
				)}
				{footerRun && isRunning(footerRun) && <RunProgress run={footerRun} eta={footerRun.kind === "lipsync" ? undefined : t("10–30 s")} steps={chainSteps(footerRun)} />}
				{footerRun?.error && !busy && (
					<RunStatus run={footerRun} onDismiss={() => setRun(footerRun.kind, undefined, footerRun === sampleRun ? sampleKey(key) : key)} onRetry={() => (footerRun === sampleRun ? go({ sample: true }) : footerRun.kind === "voiceover" && !footerRun.chain ? go({ voiceOnly: true }) : go())} />
				)}
				{!busy && (
					<>
						<OwnResumeLine job="lipsync" />
						<Button data-testid="lipsync-go" data-lipsync-go title="⌘↵" className="h-auto min-h-9 w-full justify-between gap-2 whitespace-normal py-1.5" disabled={!ready && !(checkMode && !checked && !problem)} onClick={() => go()}>
							<span className="min-w-0 text-left leading-tight" data-lipsync-reason={reasonOnButton ? "" : undefined}>
								{t(reasonOnButton && problem ? problem : label)}
							</span>
							{!reasonOnButton && (
								<span className="shrink-0 tabular-nums opacity-80" data-testid="lipsync-price" data-usd={pf && checked ? String(total) : undefined}>
									{checked || !checkMode ? priceText : <Spinner className="size-3" />}
								</span>
							)}
						</Button>
						{((source === "text" && !audioOnly && needVoice && text && !problem) || (sampleOffer && ready) || (remade && !audioOnly && ready && !cardRun?.done)) && (
							<div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1 text-[11px]">
								{/* the words voiced only (listen first) */}
								{source === "text" && !audioOnly && needVoice && text && !problem && (
									<button type="button" className="text-muted-foreground hover:text-foreground inline-flex h-6 items-center gap-1 tabular-nums underline-offset-2 hover:underline" data-testid="voice-go" onClick={() => go({ voiceOnly: true })}>
										{t("Voice only")} <span data-testid="voice-price">{pf ? money(voiceUsd) : ""}</span>
									</button>
								)}
								{/* lip5: a sample of the hardest ~3 s first (rule E) — its price is the server's */}
								{sampleOffer && ready && (
									<button
										type="button"
										className="text-muted-foreground hover:text-foreground inline-flex h-6 items-center gap-1 tabular-nums underline-offset-2 hover:underline"
										data-testid="sample-go"
										data-usd={String(sampleOffer.usd)}
										data-sample-model={sampleOffer.model}
										title={sampleOffer.own ? undefined : t("Sample by {model}", { model: sampleTitle(sampleOffer.model) })}
										onClick={() => go({ sample: true })}
									>
										{t("Sample · {s} s ≈ {sum}", { s: formatNumber(Math.max(1, Math.round(sampleOffer.to - sampleOffer.from)), 0), sum: money(sampleOffer.usd) })}
									</button>
								)}
								{remade && !audioOnly && ready && !cardRun?.done && (
									<button type="button" className="text-muted-foreground hover:text-foreground inline-flex h-6 items-center gap-1 tabular-nums underline-offset-2 hover:underline" data-confirm-fresh onClick={() => go({ fresh: true, seed: Math.floor(Math.random() * 2 ** 31) })}>
										{t("Another take")} {money(lipUsd)}
									</button>
								)}
							</div>
						)}
					</>
				)}
			</div>

			<AlertDialog open={confirm !== null} onOpenChange={(o) => !o && setConfirm(null)}>
				<AlertDialogContent>
					<AlertDialogHeader>
						<AlertDialogTitle>{t("Spend {sum}?", { sum: money(pressSum(confirm ?? {})) })}</AlertDialogTitle>
						<AlertDialogDescription asChild>
							<div className="flex flex-col gap-1.5 text-sm" data-lipsync-confirm>
								{needVoice && <span>{t("Voice: {n} characters, {model} · {sum}", { n: text.length, model: tts.title, sum: money(voiceUsd) })}</span>}
								{!confirm?.voiceOnly && !confirm?.sample && !audioOnly && <span>{t("Lipsync: {s} of video, {model} · {sum}", { s: sec(pf?.plan?.secondsSent ?? pf?.seconds ?? sentVideo), model: model.title, sum: money(lipUsd) })}</span>}
								<span className="text-muted-foreground text-xs">{t("Above the limit of Settings → Services ({sum})", { sum: money(limit) })}</span>
							</div>
						</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter>
						<AlertDialogCancel>{t("Cancel")}</AlertDialogCancel>
						<AlertDialogAction
							data-confirm-go
							onClick={() => {
								const o = confirm ?? {};
								setConfirm(null);
								run(o);
							}}
						>
							{t(confirm?.voiceOnly ? "Voice only" : confirm?.sample ? "Sample" : label)}
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
			</>
			}
		/>
	);
}

/** A labelled row: the label on the left, its control on the right (the same grid as the shared voice picker). */
function Field({ label, children }: { label: string; children: React.ReactNode }) {
	const t = useT();
	return (
		<div className="grid grid-cols-[4.25rem_minmax(0,1fr)] items-center gap-2">
			<span className="text-muted-foreground text-[11px]">{t(label)}</span>
			{children}
		</div>
	);
}

/** The clip in one line: a small preview that plays only the piece, its name and piece. */
function ClipLine({ clip, piece, empty }: { clip: ClipRef | null; piece: string; empty: string }) {
	const t = useT();
	if (!clip) {
		return (
			<div className="text-muted-foreground rounded-md border border-dashed px-3 py-3 text-center text-xs" data-testid="clip-empty">
				{t(empty)}
			</div>
		);
	}
	return (
		<div className="flex min-w-0 items-center gap-2.5" data-testid="clip-card">
			<div className="w-24 shrink-0">
				<ClipPreview url={clip.asset.url} poster={clip.asset.thumbnailUrl} start={clip.start} length={clip.length} />
			</div>
			<div className="flex min-w-0 flex-1 flex-col">
				<span className="truncate text-xs font-medium" data-no-translate title={clip.asset.name}>
					{clip.asset.name}
				</span>
				<span className="text-muted-foreground text-[11px] tabular-nums [overflow-wrap:anywhere]">
					{tc(clip.at)}–{tc(clip.at + clip.length)} · {piece}
				</span>
			</div>
		</div>
	);
}

/** «Only Media»: the result is in Media and the timeline is as it was — it plays here, and goes onto the timeline only
 * by the press of «Add to timeline» (at the playhead). */
function MediaResultCard({ run, meta, onHide }: { run: Run; meta?: string[]; onHide: () => void }) {
	const editor = useEditor();
	const asset = useEditor((e) => e.media.getAssets().find((a) => a.id === run.result?.assetId));
	return (
		<GenCard
			kind="video"
			state="done"
			name={asset?.name ?? ""}
			meta={meta}
			url={asset?.url}
			attrs={{ "data-lipsync-card": "", "data-lipsync-media-result": run.result?.assetId }}
			addAttrs={{ "data-lipsync-add-timeline": "" }}
			onAdd={() => asset && placeOnTimeline(editor, asset, editor.playback.getCurrentTime() / TICKS_PER_SECOND)}
			onReveal={() => asset && useAssetsPanelStore.getState().requestRevealMedia(asset.id)}
			download={asset?.url ? { url: asset.url, name: asset.name } : undefined}
			onRemove={onHide}
			dragData={asset ? { id: asset.id, type: "media", name: asset.name, mediaType: "video" } : undefined}
			hand={asset ? async () => asset : undefined}
		/>
	);
}

/** The trimmed piece of the clip: click to play it with sound, it stops at the clip's end. */
function ClipPreview({ url, poster, start, length }: { url?: string; poster?: string; start: number; length: number }) {
	const video = useRef<HTMLVideoElement>(null);
	const [playing, setPlaying] = useState(false);
	// biome-ignore lint/correctness/useExhaustiveDependencies: a new length reloads the preview
	useEffect(() => {
		const v = video.current;
		if (!v || !url) return;
		v.pause();
		const seek = () => {
			v.currentTime = start + 0.001;
		};
		if (v.readyState >= 1) seek();
		else v.addEventListener("loadedmetadata", seek, { once: true });
	}, [url, start, length]);
	const toggle = () => {
		const v = video.current;
		if (!v) return;
		if (v.paused) {
			if (v.currentTime < start || v.currentTime >= start + length - 0.05) v.currentTime = start;
			void v.play().catch(() => {});
		} else v.pause();
	};
	if (!url) return null;
	return (
		<div className="relative overflow-hidden rounded-lg bg-black">
			{/* biome-ignore lint/a11y/useMediaCaption: clip preview */}
			<video
				ref={video}
				src={url}
				poster={poster}
				playsInline
				preload="auto"
				data-testid="clip-preview"
				className="aspect-video h-auto w-full cursor-pointer object-contain"
				onClick={toggle}
				onPlay={() => setPlaying(true)}
				onPause={() => setPlaying(false)}
				onTimeUpdate={(e) => {
					const v = e.currentTarget;
					if (v.currentTime >= start + length) {
						v.pause();
						v.currentTime = start;
					}
				}}
			/>
			<div className="pointer-events-none absolute right-1 bottom-1 left-1 flex items-center justify-between">
				<button type="button" aria-label={playing ? "Pause the clip" : "Play the clip"} className="pointer-events-auto flex size-6 items-center justify-center rounded-full bg-black/60 text-white" onClick={toggle}>
					<HugeiconsIcon icon={playing ? PauseIcon : PlayIcon} className="size-3" />
				</button>
			</div>
		</div>
	);
}

/** A quiet segmented control (same look as the editor's toggles). */
function Segmented({ id, value, options, onChange }: { id?: string; value: string; options: Array<{ value: string; label: string }>; onChange: (v: string) => void }) {
	return (
		<div className="bg-accent flex flex-wrap gap-0.5 rounded-md p-0.5" role="radiogroup" data-segmented={id}>
			{options.map((o) => (
				<button
					key={o.value}
					type="button"
					role="radio"
					aria-checked={value === o.value}
					data-option={o.value}
					className={cn(
						"flex min-h-7 min-w-fit flex-1 items-center justify-center rounded-sm px-1.5 py-1 text-center text-xs leading-tight transition-colors",
						value === o.value ? "bg-background text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground",
					)}
					onClick={() => onChange(o.value)}
				>
					{o.label}
				</button>
			))}
		</div>
	);
}

/**
 * The clip and the voice as two bars on one scale: the part of the clip that is sent is lit (with the slider for where
 * it starts when the voice is shorter); a longer voice shows the video's made-up part (loop, ping-pong, still) or, for
 * «Cut the voice», the voice's cut-off part dimmed.
 */
function LengthBars({
	clipSeconds,
	speechSeconds,
	sentFrom,
	sentSeconds,
	fit,
	maxOffset,
	step,
	onOffset,
}: {
	clipSeconds: number;
	speechSeconds: number;
	sentFrom: number;
	sentSeconds: number;
	fit: FitChoice;
	maxOffset: number;
	step: number;
	onOffset: (v: number) => void;
}) {
	const t = useT();
	const total = Math.max(clipSeconds, speechSeconds, 0.1);
	const pct = (s: number) => `${Math.max(0, Math.min(100, (s / total) * 100))}%`;
	const longer = speechSeconds > clipSeconds + 0.05;
	const made = longer && fit !== "cut" && fit !== "speed" && fit !== "extend";
	const cut = longer && fit === "cut";
	const lit = Math.min(sentSeconds, clipSeconds);
	return (
		<div className="flex flex-col gap-1.5 rounded-md border px-2.5 py-2" data-testid="length-bars">
			<div className="grid grid-cols-[3rem_minmax(0,1fr)_3.25rem] items-center gap-2 text-[11px]">
				<span className="text-muted-foreground">{t("Clip")}</span>
				<div className="bg-accent/50 relative h-3 overflow-hidden rounded-sm">
					<div className="bg-muted-foreground/25 absolute inset-y-0 left-0 rounded-sm" style={{ width: pct(clipSeconds) }} />
					<div className="bg-primary/80 absolute inset-y-0 rounded-sm" style={{ left: pct(sentFrom), width: pct(lit) }} data-testid="sent-window" />
					{made && <div className="bg-primary/35 absolute inset-y-0 rounded-sm [background-image:repeating-linear-gradient(45deg,transparent_0_3px,rgba(0,0,0,.25)_3px_6px)]" style={{ left: pct(clipSeconds), width: pct(speechSeconds - clipSeconds) }} />}
				</div>
				<span className="text-muted-foreground text-right tabular-nums">{sec(clipSeconds)}</span>
				<span className="text-muted-foreground">{t("Voice")}</span>
				<div className="bg-accent/50 relative h-3 overflow-hidden rounded-sm">
					<div className="absolute inset-y-0 rounded-sm bg-emerald-500/70" style={{ left: pct(sentFrom), width: pct(cut ? clipSeconds : speechSeconds) }} />
					{cut && <div className="absolute inset-y-0 rounded-sm bg-emerald-500/20" style={{ left: pct(clipSeconds), width: pct(speechSeconds - clipSeconds) }} />}
				</div>
				<span className="text-muted-foreground text-right tabular-nums">{sec(speechSeconds)}</span>
			</div>
			<span className="text-muted-foreground text-[10.5px] tabular-nums" data-testid="sent-line">
				{t("Sent: {s} of video", { s: sec(sentSeconds) })}
				{maxOffset > 0 ? ` · ${t("from {t} of the clip", { t: sec(sentFrom) })}` : ""}
			</span>
			{maxOffset > 0 && (
				<div className="flex items-center gap-2" data-testid="offset">
					<span className="text-muted-foreground shrink-0 text-[11px]">{t("Start")}</span>
					<Slider min={0} max={maxOffset} step={step} value={[sentFrom]} onValueChange={([v]) => onOffset(v)} aria-label={t("Start of the piece")} className="flex-1" />
				</div>
			)}
		</div>
	);
}
