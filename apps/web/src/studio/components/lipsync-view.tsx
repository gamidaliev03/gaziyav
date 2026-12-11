"use client";

// Clip, sound and a priced action. The model and timeline options stay available in More settings.
// While a job runs, its source preview and cancellable progress stay reachable without losing the draft.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
	ArrowDown01Icon,
	ArrowUp01Icon,
	Cancel01Icon,
	Film01Icon,
	PauseIcon,
	PlayIcon,
	Refresh01Icon,
	VolumeHighIcon,
} from "@hugeicons/core-free-icons";
import { toast } from "sonner";
import type { GenerationConnection } from "@/ai/generation-backend";
import type { SpendAccount, SpendAllowance } from "@/cloud/allowance";
import { usePoint } from "@/cloud/client";
import { AttachmentComposer } from "@/cloud/components/attachment-composer";
import type { AttachedItem, AttachmentRoleSpec } from "@/cloud/components/attachment-roles";
import type { Source } from "@/cloud/components/source-pick";
import { SourcePickerPopover } from "@/cloud/components/source-picker-popover";
import { suggestedBudget } from "@/cloud/spend";
import { useAssetsPanelStore } from "@/components/editor/panels/assets/assets-panel-store";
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
import { HugeiconsIcon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { useEditor } from "@/editor/use-editor";
import { keysOf, openFalSettings, useApiKey, useChoice, useFal } from "@/fal/client";
import { VoiceModelSelect } from "@/fal/components/voice-model-select";
import { falModel, modelsFor, usd } from "@/fal/models";
import { GenCard } from "@/generate/components/gen-card";
import { AddVoiceDialog, removeSavedVoice, useSavedVoices } from "@/generate/components/my-voices";
import { ToolFormGrid, ToolLayout } from "@/generate/components/tool-layout";
import { VoiceLanguage } from "@/generate/components/voice-language";
import { myCards, type VoiceCard, VoicePicker } from "@/generate/components/voice-picker";
import { useHandover } from "@/generate/handover";
import { useDraft } from "@/generate/run";
import { useCanAddVoice, useLibraryCards, useVoiceFitsModel } from "@/generate/service-voices";
import { t as tr, useLang, useT } from "@/i18n";
import { chooseHere } from "@/settings/project-defaults";
import {
	aiScript,
	applyLipVersion,
	chosenModel,
	lipsyncPlan,
	lipsyncSample,
	preflight,
	refreshServer,
	resumePaid,
	sampleKey,
	speakAndLipsync,
	speechIsCurrent,
	voiceOnly,
	voiceover,
} from "@/studio/client/actions";
import { type Preflight, studioApi, uploadOnce } from "@/studio/client/api";
import {
	type ClipRef,
	currentClip,
	importToMedia,
	placeOnTimeline,
	projectFps,
	selectedVideoId,
	videoClipCount,
} from "@/studio/client/editor-bridge";
import type { FitChoice } from "@/studio/client/fit";
import {
	lipsyncAllowanceScope,
	reserveLipsyncAllowance,
	sameGenerationConnection,
} from "@/studio/client/lipsync-consent";
import {
	draftKey,
	isRunning,
	type LipDest,
	placeOf,
	type Run,
	useStudioStore,
	versionKey,
} from "@/studio/client/studio-store";
import { showTake, takesOf } from "@/studio/client/takes";
import { setVoiceFromFile } from "@/studio/client/voice-file";
import { setVoiceFromClip } from "@/studio/client/voice-clip-recording";
import { audioUnder, setVoiceFromAsset, setVoiceFromTimeline } from "@/studio/client/voice-timeline";
import { estimateSpeechSeconds, formatNumber, LIPSYNC_TAIL_SECONDS } from "@/studio/shared/models";
import type { TimelineElement } from "@/timeline";
import { useTimelineStore } from "@/timeline/timeline-store";
import { cn } from "@/utils/ui";
import { mediaTimeFromSeconds, TICKS_PER_SECOND } from "@/wasm";
import { ModelLadder } from "./model-ladder";
import { PhotoAvatar, useSelectedPhoto } from "./photo-avatar";
import { ResultCard } from "./result-card";
import { RunProgress, RunStatus, sayStudio } from "./run-status";
import { SamplePlayer } from "./sample-player";
import { ScriptButton } from "./script-button";
import { TakeButton } from "./take-button";

/** 0:01.2 */
const tc = (s: number) => {
	const t = Math.max(0, s);
	return `${Math.floor(t / 60)}:${formatNumber(t % 60, 1).padStart(4, "0")}`;
};
/** «6.0 s» (RU: «6,0 с»). */
const sec = (s: number) => tr("{s} s", { s: formatNumber(s, 1) });

/** Speech previews autoplay once per voice-over, even if the panel is re-opened. */
const autoplayed = new Set<string>();

/** In-memory cache of local recording files (e.g. video-as-audio) keyed by uploaded `fileId` for compact chip display. */
const recordingFileCache = new Map<string, File>();

type SoundSource = "text" | "timeline" | "file";

/** The four answers to «Where the result goes» (the user's permission for the timeline). */
const CONFIRMATION_SERVICES = { modal: "Modal", wavespeed: "WaveSpeed", kie: "Kie.ai", argo: "Argo" } as const;

const PLACES: Array<{ value: LipDest; label: string }> = [
	{ value: "replace", label: "In place" },
	{ value: "above", label: "Above the clip" },
	{ value: "insert", label: "Insert and shift" },
	{ value: "media", label: "Only Media" },
];

const LIPSYNC_TARGET_ROLES: AttachmentRoleSpec[] = [
	{ id: "target_clip", label: "Target clip", accept: ["video", "image"], max: 1, required: true },
];

const LIPSYNC_AUDIO_ROLES: AttachmentRoleSpec[] = [
	{ id: "recording", label: "Voice audio", accept: ["audio"], max: 1, required: true },
];

function isAudioOnlyFile(file: File): boolean {
	return file.type.startsWith("audio/") || /\.(mp3|wav|m4a|aac|ogg|flac)$/i.test(file.name);
}

export function LipsyncView() {
	const t = useT();
	const editor = useEditor();
	const projectId = useEditor((e) => e.project.getActiveOrNull()?.metadata.id ?? "");
	const incomingSound = useHandover((s) => (s.lipsyncAudio?.projectId === projectId ? s.lipsyncAudio : null));
	const assets = useEditor((e) => e.media.getAssets(), ["media"]);
	const photo = useSelectedPhoto();
	const [targetCleared, setTargetCleared] = useDraft("lipsync.targetCleared", false);
	const selectedClipId = useEditor((e) => selectedVideoId(e));
	useEffect(() => {
		if (selectedClipId) setTargetCleared(false);
	}, [selectedClipId, setTargetCleared]);

	// Primitive snapshots of the timeline, so the window follows the selection without re-rendering on every frame.
	const pins = useStudioStore((s) => s.pins);
	const clipKey = useEditor((e) => {
		const c = currentClip(e);
		return c ? [c.elementId, c.asset.id, c.start, c.length, c.at, c.asset.name, c.element.retime?.rate ?? 1] : [];
	});
	const hasSelection = useEditor((e) => e.selection.getSelectedElements().length > 0);
	const videoCount = useEditor((e) => videoClipCount(e));
	const audioBelow = useEditor((e) => {
		const c = currentClip(e);
		return c ? audioUnder(e, c.at, c.at + c.length).length : 0;
	});
	// biome-ignore lint/correctness/useExhaustiveDependencies: the pin changes the picked clip
	const clip = useMemo(() => (!photo && clipKey.length && (!targetCleared || selectedClipId) ? currentClip(editor) : null), [clipKey.join("|"), photo, pins, editor, targetCleared, selectedClipId]);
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
	const generationService = usePoint((s) => s.status?.backend);
	const generationPairing = usePoint((s) => s.status?.account);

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
	const madeHere =
		clipId && !ownLip?.done
			? Object.values(clipRuns).find((r) => r.kind === "lipsync" && r.done && r.result?.elementId === clipId)
			: undefined;
	const lipRun = ownLip;
	const cardRun = lipRun?.done ? lipRun : madeHere;
	// lip5: the clip's sample (rule E) is a run of its own: it plays in the panel, nothing lands on the timeline.
	const sampleRun = clipRuns[`lipsync|${sampleKey(key)}`];
	const busyVoice = isRunning(voiceRun);
	const busyLip = isRunning(lipRun);
	const busySample = isRunning(sampleRun);
	const [recordingPending, setRecordingPending] = useState(false);
	const recording = useRef<AbortController | null>(null);
	useEffect(() => {
		setRecordingPending(false);
		return () => {
			recording.current?.abort();
			recording.current = null;
		};
	}, [key]);
	const running = busyVoice || busyLip || busySample;
	const busy = running || recordingPending;

	const settings = server?.settings;
	const text = draft.text.trim();
	const audioOnly = !!draft.audioOnly;
	// biome-ignore lint/correctness/useExhaustiveDependencies: the plan reads the timeline and the draft
	const plan = useMemo(() => (projectId && clipId ? lipsyncPlan(editor, projectId, clipId) : null), [editor, projectId, clip, draft]);
	// The magnet as the timeline button shows it now (the editor's own flag follows it a moment later).
	const magnetOn = useTimelineStore((s) => s.rippleEditingEnabled);
	const lastPlace = useStudioStore((s) => s.lastPlace);
	const lastFit = useStudioStore((s) => s.lastFit);
	const videoSeconds = plan?.videoSeconds ?? 0;
	const estimateSeconds = estimateSpeechSeconds(text.length, settings?.speechSpeed ?? 1);
	const source: SoundSource = draft.voice === "timeline" ? "timeline" : draft.voice === "file" ? "file" : "text";
	// Words | Recording: switching to Recording changes nothing until a recording is picked; back to Words brings the words voice back.
	const [mode, setMode] = useState<"words" | "recording">(source === "text" ? "words" : "recording");
	// biome-ignore lint/correctness/useExhaustiveDependencies: another clip starts on its own draft's sound
	useEffect(() => setMode(source === "text" ? "words" : "recording"), [key]);
	useEffect(() => {
		if (source !== "text") setMode("recording");
	}, [source]);
	const waitingRecording = mode === "recording" && source === "text";
	const lang = useLang((s) => s.code);
	const tts = useChoice("tts");
	// «My voices» of the picked voice model only (a voice belongs to one platform).
	const savedVoices = useSavedVoices();
	const [addingVoice, setAddingVoice] = useState(false);
	// One shared VoicePicker everywhere (read-only consumption).
	const libraryCards = useLibraryCards(lang === "ru" ? "ru" : "en");
	const voiceCards = useMemo<VoiceCard[]>(() => [...myCards(savedVoices), ...libraryCards], [savedVoices, libraryCards]);
	const voiceNow = useVoiceFitsModel(
		source === "text" ? draft.voice : (draft.wordsVoice ?? ""),
		(v) => (source === "text" ? patch({ voice: v, voiceName: "" }) : patch({ wordsVoice: v })),
	);
	const selectedVoice = { modelId: tts.id, voiceId: voiceNow };
	const current = speechIsCurrent(key, source === "text" ? selectedVoice : undefined);
	const speech = waitingRecording ? undefined : draft.speech;
	// New words still to be voiced: the button voices them first (one run), the price includes the voice.
	const needVoice = source === "text" && !current && !waitingRecording;
	const speechSeconds = speech && current ? speech.seconds : text ? estimateSeconds : videoSeconds || 5;
	// biome-ignore lint/correctness/useExhaustiveDependencies: drafts and the status feed the model
	const model = useMemo(() => chosenModel(key, speechSeconds), [key, speechSeconds, drafts, fal]);
	const models = useMemo(() => modelsFor("lipsync", keysOf(fal)), [fal]);
	const canAddVoice = useCanAddVoice();
	const pickVoice = (v: string) =>
		patch({ voice: v, wordsVoice: v, voiceName: voiceCards.find((x) => x.id === v)?.name ?? "" });

	const prepareRecording = async (prepare: (signal: AbortSignal) => Promise<void>) => {
		recording.current?.abort();
		const next = new AbortController();
		recording.current = next;
		setRecordingPending(true);
		try {
			await prepare(next.signal);
		} catch (error) {
			if (!next.signal.aborted) toast.error(sayStudio((error as Error).message));
		} finally {
			if (recording.current === next) {
				recording.current = null;
				setRecordingPending(false);
			}
		}
	};

	const setRecordingFromSource = (picked: Source) => {
		if (picked.from === "file") {
			if (!(picked.file instanceof File)) return;
			const file = picked.file;
			if (isAudioOnlyFile(file)) {
				void prepareRecording((signal) => setVoiceFromFile(editor, key, file, signal));
			} else {
				// Video-as-audio extraction (Risk #2 & #5): upload & extract audio track via server without rejecting MP4/MOV.
				void prepareRecording(async (signal) => {
					const up = await uploadOnce(`voicevideo:${file.name}:${file.size}:${file.lastModified}`, file);
					signal.throwIfAborted();
					if (!up.hasAudio) throw new Error("This file has no sound");
					recordingFileCache.set(up.fileId, file);
					useStudioStore.getState().patch(key, {
						voice: "file",
						voiceName: file.name,
						speech: { fileId: up.fileId, name: file.name, seconds: up.duration, text: "", voiceId: "file" },
					});
				});
			}
			return;
		}
		if (picked.from === "media") {
			const asset = editor.media.getAssets().find((a) => a.id === picked.id);
			if (!asset) return;
			void prepareRecording((signal) => setVoiceFromAsset(key, asset, signal));
			return;
		}
		if (picked.from === "clip") void prepareRecording((signal) => setVoiceFromClip(editor, key, picked, signal));
	};

	const useAudioUnderClip = () => {
		if (!clip) return toast.error(t("Select the video clip on the timeline first"));
		// The marked In/Out piece when there is one: its own sound, not the whole clip's.
		const span = plan?.piece ?? { start: clip.at, end: clip.at + clip.length };
		void prepareRecording((signal) => setVoiceFromTimeline(editor, key, span.start, span.end, signal));
	};

	const clearRecording = () => {
		recording.current?.abort();
		recording.current = null;
		setRecordingPending(false);
		patch({ voice: draft.wordsVoice ?? "", voiceName: "", speech: undefined });
	};

	// Unified `+` target clip / face handler: selects existing timeline clip or brings chosen Media/Computer clip onto timeline.
	const applyTargetSource = async (picked: Source) => {
		if (running || !projectId) return;
		const selectOrPlaceAsset = (assetId: string) => {
			const tracks = editor.scenes.getActiveSceneOrNull()?.tracks;
			if (tracks) {
				for (const track of [tracks.main, ...tracks.overlay]) {
					if (track.locked) continue;
					const existing = (track.elements as TimelineElement[]).find(
						(el) => (el.type === "video" || el.type === "image") && "mediaId" in el && el.mediaId === assetId,
					);
					if (existing) {
						editor.selection.setSelectedElements({ elements: [{ trackId: track.id, elementId: existing.id }] });
						if (existing.type === "video") pin(projectId, existing.id);
						return;
					}
				}
			}
			const asset = editor.media.getAssets().find((a) => a.id === assetId);
			if (!asset) return;
			const beforeIds = new Set(
				tracks
					? [tracks.main, ...tracks.overlay].flatMap((tr) => (tr.elements as TimelineElement[]).map((el) => el.id))
					: [],
			);
			placeOnTimeline(editor, asset, editor.playback.getCurrentTime() / TICKS_PER_SECOND);
			const afterTracks = editor.scenes.getActiveSceneOrNull()?.tracks;
			if (!afterTracks) return;
			for (const track of [afterTracks.main, ...afterTracks.overlay]) {
				const inserted = (track.elements as TimelineElement[]).find(
					(el) => !beforeIds.has(el.id) && "mediaId" in el && el.mediaId === asset.id,
				);
				if (inserted) {
					editor.selection.setSelectedElements({ elements: [{ trackId: track.id, elementId: inserted.id }] });
					if (inserted.type === "video") pin(projectId, inserted.id);
					return;
				}
			}
		};

		if (picked.from === "clip") {
			let trackId = picked.trackId;
			if (!trackId) {
				const tracks = editor.scenes.getActiveSceneOrNull()?.tracks;
				if (tracks) {
					for (const tr of [tracks.main, ...tracks.overlay]) {
						if ((tr.elements as TimelineElement[]).some((el) => el.id === picked.elementId)) {
							trackId = tr.id;
							break;
						}
					}
				}
			}
			if (trackId) {
				editor.selection.setSelectedElements({ elements: [{ trackId, elementId: picked.elementId }] });
			}
			if (picked.type === "video") {
				pin(projectId, picked.elementId);
				setTargetCleared(false);
			}
			return;
		}
		if (picked.from === "media") {
			selectOrPlaceAsset(picked.id);
			return;
		}
		if (picked.from === "file" && picked.file instanceof File) {
			try {
				const imported = await importToMedia(editor, picked.file, projectId, "source");
				if (editor.project.getActiveOrNull()?.metadata.id !== projectId) return;
				selectOrPlaceAsset(imported.id);
			} catch (error) {
				toast.error(sayStudio(error instanceof Error ? error.message : String(error)));
			}
		}
	};

	const targetItems = useMemo<AttachedItem[]>(() => {
		if (!clip) return [];
		return [
			{
				uid: `lipsync-target-${clip.elementId}`,
				source: {
					from: "clip",
					elementId: clip.elementId,
					trackId: clip.trackId,
					mediaId: clip.asset.id,
					name: clip.asset.name,
					type: "video",
					trim: { from: clip.start, length: clip.length },
				},
				roleId: "target_clip",
				status: "ready",
			},
		];
	}, [clip]);

	const recordingItems = useMemo<AttachedItem[]>(() => {
		if (source !== "file" || !speech) return [];
		if (speech.mediaId && assets.some((a) => a.id === speech.mediaId)) {
			return [
				{
					uid: `lipsync-rec-${speech.fileId}`,
					source: { from: "media", id: speech.mediaId },
					roleId: "recording",
					status: "ready",
				},
			];
		}
		const cached = recordingFileCache.get(speech.fileId);
		if (cached instanceof File) {
			return [
				{
					uid: `lipsync-rec-${speech.fileId}`,
					source: { from: "file", file: cached, seconds: speech.seconds },
					roleId: "recording",
					status: "ready",
				},
			];
		}
		return [];
	}, [source, speech, assets]);

	// A completed sound can arrive directly from another AI window. Only a real video in this project can receive it.
	// eslint-disable-next-line react-hooks/exhaustive-deps -- the preparation belongs to the chosen clip and runs once per handover.
	useEffect(() => {
		if (!incomingSound || !clipId || running) return;
		useHandover.setState({ lipsyncAudio: null });
		const asset = editor.media.getAssets().find((item) => item.id === incomingSound.mediaId);
		if (!asset) {
			toast.error(t("This audio file is not available any more. Import it again."));
			return;
		}
		void prepareRecording((signal) => setVoiceFromAsset(key, asset, signal));
	}, [incomingSound, clipId, running, key, editor, t]);

	const chooseMode = (m: string) => {
		if (m === "words") {
			recording.current?.abort();
			recording.current = null;
			setRecordingPending(false);
			setMode("words");
			if (source !== "text") patch({ voice: draft.wordsVoice ?? "", voiceName: "" });
		} else {
			setMode("recording");
		}
	};

	const fit = plan?.fit ?? "loop";
	const fitChoices = current ? plan?.options : null;
	// A lipsync of this clip paid before the window reloaded and not picked up yet: it comes back, nothing is charged again.
	const pendingLip = useStudioStore((s) =>
		Object.values(s.pending).find((j) => {
			const meta = j.meta as { key?: string; clip?: { elementId?: string }; sample?: boolean };
			return (
				j.kind === "lipsync" &&
				!meta.sample &&
				j.projectId === projectId &&
				(meta.key === key || (!!clipId && meta.clip?.elementId === clipId))
			);
		}),
	);
	const heldLip = !audioOnly && !!pendingLip;
	const sentVideo = needVoice
		? lastFit === "pad" && estimateSeconds < videoSeconds
			? videoSeconds
			: estimateSeconds
		: fit === "pad" || fit === "speed" || fit === "cut"
			? videoSeconds
			: speech
				? speechSeconds
				: videoSeconds;
	// biome-ignore lint/correctness/useExhaustiveDependencies: lastPlace is read by placeOf
	const place: LipDest = useMemo(() => placeOf(draft, magnetOn), [draft, magnetOn, lastPlace]);
	const magnetic = !!clip && magnetOn && clip.trackId === editor.scenes.getActiveScene().tracks.main.id;
	const trims = fit === "trim" || (needVoice && estimateSeconds < videoSeconds - 0.4 && (lastFit ?? "trim") === "trim");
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

	// Pre-flight: re-checked whenever the clip, the words, the speech or the model changes.
	// Skip firing /api/studio/preflight when no words/speech exist and the model ladder is closed so opening Lipsync emits zero HTTP 400 noise.
	const [ladderOpen, setLadderOpen] = useState(false);
	const hasPreflightInput = Boolean(text.trim() || draft.speech || ladderOpen);
	const checkMode: "real" | "estimate" | "voice" | null =
		heldLip || !projectId || !clip || waitingRecording || !hasPreflightInput
			? null
			: needVoice
				? audioOnly
					? text
						? "voice"
						: null
					: "estimate"
				: speech && current && !audioOnly
					? "real"
					: null;
	const [check, setCheck] = useState<{ loading: boolean; result?: Preflight | null; error?: string; for?: string }>({
		loading: false,
	});
	const voiceAsk = needVoice && text ? { ...selectedVoice, chars: Array.from(text).length } : undefined;
	const askSeconds = text ? estimateSeconds : videoSeconds || 5;
	const estimateFit = needVoice && lastFit === "pad" ? "pad" : "trim";
	const [quoteRevision, setQuoteRevision] = useState(0);
	const checkKey = [
		quoteRevision,
		generationService,
		generationPairing,
		key,
		checkMode,
		speech?.fileId,
		current,
		model.id,
		fit,
		audioOnly,
		plan?.sent?.start,
		plan?.sent?.end,
		cardRun?.result?.assetId ?? "",
		sampleRun?.sample?.fileId ?? "",
		needVoice ? `${text}:${voiceNow}:${askSeconds.toFixed(2)}:${estimateFit}:${tts.id}:${draft.dub?.language ?? ""}` : "",
		...clipKey,
	].join("|");
	// biome-ignore lint/correctness/useExhaustiveDependencies: checkKey lists everything the pre-flight depends on
	useEffect(() => {
		if (!checkMode) {
			setCheck({ loading: false });
			return;
		}
		const abort = new AbortController();
		setCheck({ loading: true, for: checkKey });
		const timer = setTimeout(() => {
			preflight(
				editor,
				projectId,
				abort.signal,
				clipId,
				checkMode === "real"
					? { modelId: model.id }
					: { voice: voiceAsk, estimateSeconds: askSeconds, voiceOnly: checkMode === "voice", fit: estimateFit, modelId: model.id },
			)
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
		if (voiceRun.chain) return;
		void audio.current?.play().catch(() => {});
	}, [voiceRun?.done, speech?.fileId]);

	const results = useRef<HTMLDivElement>(null);
	useEffect(() => {
		if (cardRun?.done) requestAnimationFrame(() => results.current?.scrollIntoView({ block: "nearest" }));
	}, [cardRun?.done, cardRun?.result?.assetId]);

	type Press = { fresh?: boolean; voiceOnly?: boolean; sample?: boolean };
	type PendingPress = { key: string; press: Press };
	type Approval = PendingPress & {
		usd: number;
		connection?: GenerationConnection;
		scope?: SpendAccount;
		grant?: SpendAllowance;
		voiceAccount?: string;
		lipsyncAccount?: string;
	};
	const [confirm, setConfirm] = useState<Approval | null>(null);
	const [allowanceAmount, setAllowanceAmount] = useState("");
	const [reserving, setReserving] = useState(false);
	const checking = useRef(new Set<string>());
	const submitting = useRef(new Set<string>());
	const [queued, setQueued] = useState<PendingPress | null>(null);
	const sceneId = editor.scenes.getActiveSceneOrNull()?.id;
	const pressKey = JSON.stringify([sceneId, checkKey, text, source, place, draft.muteOriginal, draft.captions, limit]);
	const latestPress = useRef(pressKey);
	useLayoutEffect(() => {
		latestPress.current = pressKey;
	}, [pressKey]);
	const confirmation = confirm?.key === pressKey ? confirm : null;
	const [fitting, setFitting] = useState(false);

	// The versions of this piece (the clip's original media and where the piece starts in it).
	const pieceStart = clip ? clip.start + (plan?.piece ? plan.piece.start - clip.at : 0) : 0;
	const vKey = clip
		? (Object.keys(versionsAll).find(
				(k) => k.startsWith(`${projectId}|`) && versionsAll[k].some((v) => v.assetId === clip.asset.id),
			) ?? versionKey(projectId, clip.asset.id, pieceStart))
		: "";
	const versions = versionsAll[vKey] ?? [];
	const showing = clip?.asset.id;
	const root = useRef<HTMLDivElement>(null);
	const cardVersion = cardRun?.result
		? Object.values(versionsAll)
				.flat()
				.find((v) => v.assetId === cardRun.result?.assetId)
		: undefined;
	const cardMeta = [cardVersion?.model ?? "", cardVersion?.cost ? usd(cardVersion.cost) : ""].filter(Boolean);

	const shorten = async () => {
		if (!settings?.agent) {
			toast.error(t("Connect the AI agent in Settings → Services first."));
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
	const problem: string | null = !clip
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
								? source === "timeline"
									? "This voice is already on the timeline. Use Lipsync for the face."
									: null
								: (pf?.blocking ?? null);
	const problemText = !problem
		? null
		: !audioOnly && pf?.blocking && problem === pf.blocking && pf.blockingI18n
			? t(pf.blockingI18n.key, pf.blockingI18n.params)
			: t(problem);
	useEffect(() => {
		if (pf) (window as unknown as { __lipsyncPreflight?: unknown }).__lipsyncPreflight = pf;
	}, [pf]);
	const remade = !!pf?.cached;
	const pfChecks = (pf?.checks ?? []).filter((c) => !(fitChoices && /^Speech ≈/.test(c.text)));
	const pfWarnings = pfChecks.filter((c) => c.level !== "ok");

	const voiceUsd = pf?.voiceUsd ?? 0;
	const lipUsd = pf?.usd ?? 0;
	const newTakeUsd = Math.max(lipUsd, pf?.plan?.freshUsd ?? pf?.plan?.wholeUsd ?? 0);
	const total = heldLip ? 0 : (pf?.total ?? 0);
	const exact = !!pf && !pf.estimated;
	const money = usd;
	const priced = !checkMode ? !needVoice : !!pf && !(needVoice && !text);
	const displayedTotal = pf?.voiceEstimated
		? `≈ ${money(total)}`
		: exact && falModel(model.id)?.api !== "modal"
			? money(total)
			: t("up to {price}", { price: money(total) });
	const priceText =
		heldLip || !checked || !priced ? "" : total <= 0 ? (remade ? t("free · made before") : t("free")) : displayedTotal;
	const ready = !busy && (heldLip || (!problem && checked && priced));
	const allows = (press: Press) => !busy && (press.voiceOnly ? !!pf && needVoice && !!text : ready);
	const pressSum = (o: Press) => (o.voiceOnly ? voiceUsd : o.sample ? (sampleOffer?.usd ?? 0) : o.fresh ? voiceUsd + newTakeUsd : total);
	const planSeconds =
		pf?.plan && pf.plan.wholeSeconds > (falModel(model.id)?.minSeconds ?? 0) + LIPSYNC_TAIL_SECONDS
			? pf.plan.wholeSeconds - LIPSYNC_TAIL_SECONDS
			: undefined;
	const resultSeconds = planSeconds ?? pf?.seconds ?? 0;
	const serverSample = !audioOnly && !remade && !needVoice && pf?.sample && pf.sample.usd > 0 ? pf.sample : null;
	const sampleOffer = serverSample ? { ...serverSample, own: serverSample.model === model.id } : null;
	const sampleTitle = (id: string) => falModel(id)?.title ?? id;
	const sampleShown = sampleRun?.sample && !busy ? sampleRun : undefined;
	const reasonOnButton = !heldLip && problem === "No sound under the clip — type the words or choose a sound";
	const preflightFailed = Boolean(
		checkMode && checked && !pf && check.error && problem === sayStudio(check.error) && !reasonOnButton,
	);

	const watch = () => {
		editor.playback.seek({ time: mediaTimeFromSeconds({ seconds: cardRun?.resultAt ?? 0 }) });
		editor.playback.play();
	};
	const hideCard = () => cardRun && setRun("lipsync", undefined, cardRun.key);
	const take = clip && cardRun?.result?.replaced ? takesOf(editor, projectId, clip.elementId) : null;
	const showOriginal =
		take?.shown && clip
			? () => {
					if (!showTake(editor, projectId, clip.elementId, 0)) toast.error(t("The original take is unavailable."));
				}
			: undefined;
	const tryAnother = () => {
		setLipMore(true);
		requestAnimationFrame(() => root.current?.querySelector("[data-lipsync-ladder]")?.scrollIntoView({ block: "nearest" }));
		setLadderOpen(true);
	};

	const run = (approval: Approval) => {
		if (!clip || submitting.current.has(key)) return;
		const { press: o, usd: agreed, connection: expectedConnection, voiceAccount, lipsyncAccount } = approval;
		const id = clip.elementId;
		submitting.current.add(key);
		void (async () => {
			try {
				if (o.sample) {
					await lipsyncSample(editor, projectId, id, undefined, {
						sampleModel: sampleOffer?.model,
						maxUsd: agreed,
						expectedAccount: lipsyncAccount,
						expectedConnection,
					});
				} else if (o.voiceOnly) {
					await voiceover(editor, projectId, undefined, {
						...selectedVoice,
						clipId: id,
						maxUsd: agreed,
						expectedAccount: voiceAccount,
						expectedConnection,
					});
				} else if (audioOnly) {
					if (needVoice) {
						const v = await voiceover(editor, projectId, undefined, {
							...selectedVoice,
							clipId: id,
							maxUsd: agreed,
							expectedAccount: voiceAccount,
							expectedConnection,
						});
						if (!v?.done) return;
					}
					voiceOnly(editor, projectId, id);
				} else {
					await speakAndLipsync(editor, projectId, id, {
						fresh: o.fresh,
						agreedUsd: agreed,
						voiceBudget: needVoice ? voiceUsd : undefined,
						voiceAccount,
						lipsyncAccount,
						connection: expectedConnection,
						voice: selectedVoice,
						lipsyncModelId: model.id,
					});
				}
			} catch (error) {
				toast.error(sayStudio(error instanceof Error ? error.message : String(error)));
			} finally {
				submitting.current.delete(key);
			}
		})();
	};
	const stillCurrent = (approval: Approval) =>
		!!root.current?.isConnected &&
		latestPress.current === approval.key &&
		editor.project.getActiveOrNull()?.metadata.id === projectId &&
		editor.scenes.getActiveSceneOrNull()?.id === sceneId;
	const staleApproval = (approval: Approval) => {
		if (!stillCurrent(approval)) return;
		setConfirm(null);
		setQuoteRevision((revision) => revision + 1);
		toast.error(t("The generation account changed. Check the price and run again."));
	};
	const confirmPress = async (approval: Approval, total?: number) => {
		if (!stillCurrent(approval) || !allows(approval.press) || checking.current.has(key)) return;
		const { scope, connection, usd, grant } = approval;
		if (total != null && (!scope || !connection)) return;
		checking.current.add(key);
		setReserving(true);
		try {
			if (total != null && scope && connection) {
				const result = await reserveLipsyncAllowance({ scope, usd, connection }, () => stillCurrent(approval), {
					total,
					previous: grant?.id ?? null,
				});
				if (result.stale) return staleApproval(approval);
				if (!result.approved) throw new Error();
				if (!stillCurrent(approval)) return await result.release?.();
			} else if (connection && !(await sameGenerationConnection(connection))) {
				return staleApproval(approval);
			}
			if (!stillCurrent(approval)) return;
			setConfirm(null);
			run(approval);
		} catch {
			if (stillCurrent(approval)) {
				toast.error(
					t(
						total != null
							? "Could not save spending permission. Review the amount and try again."
							: "Could not check the connection. Try again.",
					),
				);
			}
		} finally {
			checking.current.delete(key);
			setReserving(false);
		}
	};
	const go = (o: Press = {}) => {
		if (busy || submitting.current.has(key) || checking.current.has(key)) return;
		if (heldLip && pendingLip) {
			if (!o.fresh && !o.sample && !o.voiceOnly) void resumePaid(editor, pendingLip);
			return;
		}
		if (checkMode && !checked) {
			setQueued({ key: pressKey, press: o });
			return;
		}
		if (!allows(o)) return;
		if (o.sample && !sampleOffer) return;
		const sum = pressSum(o);
		const variant = o.sample ? "sample" : o.fresh ? "fresh" : "current";
		const api = falModel(o.sample ? (sampleOffer?.model ?? model.id) : model.id)?.api;
		const scope = lipsyncAllowanceScope(
			pf,
			api === "modal" || api === "wavespeed" ? api : undefined,
			variant,
			sum,
			!needVoice && !audioOnly && !o.voiceOnly,
		);
		const approval: Approval = {
			key: pressKey,
			press: o,
			usd: sum,
			connection: sum > 0 ? pf?.connection : undefined,
			scope,
			voiceAccount: pf?.voiceAccount,
			lipsyncAccount: pf?.spend?.[variant]?.account ?? pf?.lipsyncAccount,
		};
		if (sum <= 0 && !o.fresh) return run(approval);
		const ask = (option: Approval) => {
			if (!stillCurrent(option)) return;
			setAllowanceAmount(String(suggestedBudget(option.usd)));
			setConfirm(option);
		};
		if (!approval.scope || !approval.connection || typeof indexedDB === "undefined") return ask(approval);
		const reservable = { scope: approval.scope, usd: approval.usd, connection: approval.connection };
		checking.current.add(key);
		void (async () => {
			try {
				const result = await reserveLipsyncAllowance(reservable, () => stillCurrent(approval));
				if (result.stale) return staleApproval(approval);
				if (!stillCurrent(approval)) return await result.release?.();
				if (result.approved) {
					toast(t("{cost} for {what}", { cost: money(approval.usd), what: t(o.sample ? "Sample" : "Lipsync") }), {
						description: t("Permission remaining: {left}", { left: money(result.grant?.left ?? 0) }),
					});
					run(approval);
				} else if (!result.grant && !o.fresh && sum <= limit + 1e-9) {
					run(approval);
				} else {
					ask({ ...approval, grant: result.grant });
				}
			} catch {
				ask({ ...approval, scope: undefined });
			} finally {
				checking.current.delete(key);
			}
		})();
	};
	// biome-ignore lint/correctness/useExhaustiveDependencies: go reads the answered pre-flight
	useEffect(() => {
		if (!queued || (queued.key === pressKey && !checked)) return;
		setQueued(null);
		if (queued.key === pressKey) go(queued.press);
	}, [queued, checked, pressKey]);

	const footerRun: Run | undefined = busyVoice
		? voiceRun
		: busyLip
			? lipRun
			: busySample
				? sampleRun
				: lipRun?.error
					? lipRun
					: sampleRun?.error
						? sampleRun
						: voiceRun?.error
							? voiceRun
							: undefined;
	const retryRun = () => {
		if (!footerRun) return;
		const reason = footerRun.job?.errorKey;
		if (reason === "modal.approval_exceeded" || reason === "lipsync.over_limit" || reason === "voice.over_limit") {
			setQuoteRevision((rev) => rev + 1);
			return;
		}
		if (footerRun.retry) footerRun.retry();
		else if (footerRun === sampleRun) go({ sample: true });
		else if (footerRun.kind === "voiceover" && !footerRun.chain) go({ voiceOnly: true });
		else go();
	};
	const label = heldLip
		? "Resume Lipsync"
		: audioOnly
			? needVoice
				? "Voice it under the clip"
				: "Put the voice under the clip"
			: needVoice
				? "Voice and lipsync"
				: "Lipsync";
	const chainSteps = (r: Run) =>
		r.kind === "voiceover"
			? r.chain
				? { offset: 0, total: (r.job?.stages.length ?? 3) + 2 }
				: undefined
			: voiceRun?.chain && voiceRun.done
				? {
						offset: voiceRun.job?.stages.length ?? 3,
						total: (voiceRun.job?.stages.length ?? 3) + (r.job?.stages.length ?? 2),
					}
				: undefined;

	const piece = plan?.piece;
	const pieceLine = clip
		? piece
			? `${t("In/Out piece")} ${tc(piece.start)}–${tc(piece.end)} · ${sec(piece.end - piece.start)}`
			: `${t("Whole clip")} · ${sec(clip.length)}`
		: "";

	const fileName = source === "file" ? draft.voiceName || t("Audio file") : "";
	const voiceLanguageCode = draft.dub?.language ?? "auto";
	const toggles: Array<{ id: string; on: boolean; label: string; set: (v: boolean) => void; show: boolean }> = [
		{ id: "captions", on: draft.captions, label: "Captions", set: (v) => patch({ captions: v }), show: source === "text" },
		{ id: "mute", on: draft.muteOriginal, label: "Mute the original", set: (v) => patch({ muteOriginal: v }), show: audioOnly || place === "above" },
	];
	const placeLabel = t(PLACES.find((p) => p.value === place)?.label ?? "");
	const foldSummary = [audioOnly ? t("Voice under the clip") : model.title, !audioOnly && clip ? placeLabel : ""]
		.filter(Boolean)
		.join(" · ");
	const confirmationModel = confirmation?.press.sample ? sampleOffer?.model : model.id;
	const confirmationVoiceOnly = audioOnly || confirmation?.press.voiceOnly;
	const confirmationApi = falModel(confirmationVoiceOnly ? tts.id : confirmationModel)?.api;
	const confirmationService = confirmationApi && confirmationApi !== "own" ? CONFIRMATION_SERVICES[confirmationApi] : undefined;
	const activeServiceApi = falModel(audioOnly ? tts.id : model.id)?.api;
	const studioService = activeServiceApi === "wavespeed" ? "WaveSpeed" : "Modal";
	const hasServiceKey = useApiKey(audioOnly ? "tts" : "lipsync");
	const confirmationAudio =
		source === "timeline"
			? t("Sound from timeline")
			: source === "file"
				? fileName
				: voiceCards.find((voice) => voice.id === voiceNow)?.name || draft.voiceName || t("Selected voice");

	// Takes contains completed samples and versions. Active runs and errors stay in the persistent footer.
	const hasLipsyncResults = Boolean(sampleShown || cardRun?.done || versions.length > 0);
	const lipsyncResultCount =
		versions.length +
		(sampleShown ? 1 : 0) +
		(cardRun?.done && !versions.some((v) => v.assetId === cardRun.result?.assetId) ? 1 : 0);

	if (!projectId) return null;
	if (photo && !incomingSound) {
		return (
			<ToolLayout
				composerMode="unified"
				resultsState="empty"
				attrs={{ "data-lipsync-window": "", "data-lipsync-key": key }}
				form={
					<div className="p-3">
						<PhotoAvatar onPickTarget={(picked) => void applyTargetSource(picked)} />
					</div>
				}
			/>
		);
	}

	const emptyTargetHint =
		videoCount === 0
			? "Put a video on the timeline, then select it"
			: hasSelection
				? "Pick a video clip on the timeline"
				: "Select a video clip on the timeline";

	return (
		<ToolLayout
			rootRef={root}
			attrs={{ "data-lipsync-window": "", "data-lipsync-key": key }}
			composerMode="unified"
			resultsState={hasLipsyncResults ? "populated" : "empty"}
			resultsCount={lipsyncResultCount}
			keepFooterVisible={busy || !!footerRun?.error || preflightFailed}
			form={
				<div className="flex min-w-0 flex-1 flex-col pb-3" data-lipsync-form-scroll-pad="">
					<ToolFormGrid
						kind="lipsync"
						attrs={{ "data-lipsync-form": "" }}
						source={
							<div
								className="border-[var(--gz-panel-edge,var(--border))] bg-card/75 flex min-w-0 flex-col gap-2 rounded-xl border p-2.5"
								data-lipsync-target-box=""
							>
								<div className="flex min-w-0 items-center justify-between gap-2">
									<span className="text-muted-foreground flex min-w-0 items-center gap-1.5 text-[11px] font-semibold">
										<HugeiconsIcon icon={Film01Icon} className="size-3.5 shrink-0 text-[var(--gz-ai)]" />
										<span className="truncate">{t("Target clip")}</span>
									</span>
									{clip && (
										<span className="text-muted-foreground shrink-0 text-[10px] tabular-nums">{pieceLine}</span>
									)}
								</div>

								{/* Unified `+` target clip/face chip (Timeline / Media pool / Computer + drag-drop) */}
								<AttachmentComposer
									roles={LIPSYNC_TARGET_ROLES}
									items={targetItems}
									disabled={running}
									onChange={(next) => {
										if (next.length === 0) {
											pin(projectId, undefined);
											editor.selection.clearSelection();
											setTargetCleared(true);
											return;
										}
										void applyTargetSource(next[0].source);
									}}
								/>

								{clip ? (
									<div className="min-w-0" data-testid="clip-card" data-lipsync-clip-preview>
										<ClipPreview
											url={clip.asset.url}
											poster={clip.asset.thumbnailUrl}
											start={clip.start}
											length={clip.length}
										/>
									</div>
								) : (
									<p className="text-muted-foreground text-[11px] leading-snug" data-testid="clip-empty">
										{t(emptyTargetHint)}
									</p>
								)}
							</div>
						}
						input={
							<fieldset disabled={running} data-lipsync-input>
								{/* 2 · the sound: Words vs Recording */}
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
									<div data-lipsync-words>
										<Textarea
											rows={3}
											className="border-[var(--gz-input-border,var(--border))] bg-[var(--gz-well,var(--card))] focus-visible:border-[var(--gz-ai)] focus-visible:ring-[var(--gz-ai-soft)] min-h-40 flex-1 resize-none rounded-xl text-sm transition-colors"
											aria-label={t("Voice-over text")}
											placeholder={t("What they say")}
											data-lipsync-text
											value={draft.text}
											onChange={(e) => {
												const nextText = e.target.value;
												patch(
													draft.dub?.language
														? { text: nextText, dub: { ...draft.dub, text: nextText } }
														: { text: nextText },
												);
											}}
											onKeyDown={(e) => {
												if (e.nativeEvent.isComposing || e.keyCode === 229) return;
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
									<div className="flex min-w-0 flex-col gap-2" data-lipsync-recording="">
										{source === "timeline" && speech ? (
											<div
												className="border-[var(--gz-panel-edge,var(--border))] bg-[var(--gz-well,var(--card))] flex min-h-[46px] min-w-0 items-center gap-2 rounded-lg border px-1.5 py-1"
												data-lipsync-recording-timeline=""
											>
												<span className="border-border/60 bg-muted/40 grid size-9 shrink-0 place-items-center rounded-md border">
													<HugeiconsIcon icon={VolumeHighIcon} className="size-4 text-[var(--gz-ai)]" />
												</span>
												<div className="flex min-w-0 flex-1 flex-col gap-0.5">
													<div className="flex min-w-0 items-center gap-1">
														<span className="text-foreground truncate text-xs font-medium">{t("Audio under the clip")}</span>
														<span className="bg-accent/85 text-muted-foreground shrink-0 rounded px-1 py-px text-[10px] font-medium">
															{t("Audio")}
														</span>
														<span className="text-muted-foreground shrink-0 text-[10px] tabular-nums">{sec(speech.seconds)}</span>
													</div>
													<span className="border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)] w-fit rounded border px-1.5 py-px text-[10px] font-medium text-[var(--gz-ai)]">
														{t("Timeline")}
													</span>
												</div>
												<div className="flex shrink-0 items-center gap-0.5">
													<SourcePickerPopover
														roles={LIPSYNC_AUDIO_ROLES}
														allowBatch={false}
														remainingSlots={1}
														disabled={running}
														onPick={(picked) => {
															if (picked[0]) setRecordingFromSource(picked[0]);
														}}
														trigger={
															<button
																type="button"
																disabled={running}
																data-attachment-replace="lipsync-timeline-rec"
																aria-label={t("Replace attachment")}
																title={t("Replace")}
																className="text-muted-foreground hover:bg-accent hover:text-foreground grid size-6 shrink-0 cursor-pointer place-items-center rounded-md transition-colors outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50"
															>
																<HugeiconsIcon icon={Refresh01Icon} className="size-3.5" />
															</button>
														}
													/>
													<button
														type="button"
														disabled={running}
														data-attachment-remove="lipsync-timeline-rec"
														aria-label={t("Remove attachment")}
														title={t("Remove")}
														onClick={clearRecording}
														className="text-muted-foreground hover:bg-destructive/15 hover:text-destructive grid size-6 shrink-0 cursor-pointer place-items-center rounded-md transition-colors outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50"
													>
														<HugeiconsIcon icon={Cancel01Icon} className="size-3.5" />
													</button>
												</div>
											</div>
										) : source === "file" && speech && recordingItems.length === 0 ? (
											<div
												className="border-[var(--gz-panel-edge,var(--border))] bg-[var(--gz-well,var(--card))] flex min-h-[46px] min-w-0 items-center gap-2 rounded-lg border px-1.5 py-1"
												data-lipsync-recording-saved=""
											>
												<span className="border-border/60 bg-muted/40 grid size-9 shrink-0 place-items-center rounded-md border">
													<HugeiconsIcon icon={VolumeHighIcon} className="size-4 text-[var(--gz-ai)]" />
												</span>
												<div className="flex min-w-0 flex-1 flex-col gap-0.5">
													<div className="flex min-w-0 items-center gap-1">
														<span className="text-foreground truncate text-xs font-medium" data-no-translate title={fileName}>
															{fileName}
														</span>
														<span className="bg-accent/85 text-muted-foreground shrink-0 rounded px-1 py-px text-[10px] font-medium">
															{t("Audio")}
														</span>
														<span className="text-muted-foreground shrink-0 text-[10px] tabular-nums">{sec(speech.seconds)}</span>
													</div>
													<span className="border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)] w-fit rounded border px-1.5 py-px text-[10px] font-medium text-[var(--gz-ai)]">
														{t("Voice audio")}
													</span>
												</div>
												<div className="flex shrink-0 items-center gap-0.5">
													<SourcePickerPopover
														roles={LIPSYNC_AUDIO_ROLES}
														allowBatch={false}
														remainingSlots={1}
														disabled={running}
														onPick={(picked) => {
															if (picked[0]) setRecordingFromSource(picked[0]);
														}}
														trigger={
															<button
																type="button"
																disabled={running}
																data-attachment-replace="lipsync-saved-rec"
																aria-label={t("Replace attachment")}
																title={t("Replace")}
																className="text-muted-foreground hover:bg-accent hover:text-foreground grid size-6 shrink-0 cursor-pointer place-items-center rounded-md transition-colors outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50"
															>
																<HugeiconsIcon icon={Refresh01Icon} className="size-3.5" />
															</button>
														}
													/>
													<button
														type="button"
														disabled={running}
														data-attachment-remove="lipsync-saved-rec"
														aria-label={t("Remove attachment")}
														title={t("Remove")}
														onClick={clearRecording}
														className="text-muted-foreground hover:bg-destructive/15 hover:text-destructive grid size-6 shrink-0 cursor-pointer place-items-center rounded-md transition-colors outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50"
													>
														<HugeiconsIcon icon={Cancel01Icon} className="size-3.5" />
													</button>
												</div>
											</div>
										) : (
											<AttachmentComposer
												roles={LIPSYNC_AUDIO_ROLES}
												items={recordingItems}
												disabled={running}
												onChange={(next) => {
													if (next.length === 0) {
														clearRecording();
														return;
													}
													setRecordingFromSource(next[0].source);
												}}
											/>
										)}

										{clip && audioBelow > 0 && source !== "timeline" && (
											<button
												type="button"
												disabled={running}
												data-lipsync-audio-under=""
												onClick={useAudioUnderClip}
												className="border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)] text-foreground hover:brightness-105 inline-flex h-7 w-fit cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 text-[11px] font-medium transition-colors outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50"
											>
												<HugeiconsIcon icon={VolumeHighIcon} className="size-3.5 shrink-0 text-[var(--gz-ai)]" />
												<span>
													{t("Audio under the clip")} · {audioBelow}
												</span>
											</button>
										)}
									</div>
								)}
								{speech?.recordingSource && (
									<p className="text-muted-foreground min-w-0 break-words text-[11px] tabular-nums" data-lipsync-recording-range>
										{t("Source")}: <span data-no-translate>{speech.recordingSource.name}</span> · {tc(speech.recordingSource.from)}–{tc(speech.recordingSource.from + speech.recordingSource.length)}
									</p>
								)}
								{speech && (
									<div className="flex items-center gap-2" data-speech>
										{/* biome-ignore lint/a11y/useMediaCaption: speech preview */}
										<audio
											ref={audio}
											controls
											src={studioApi.fileUrl(speech.fileId)}
											className="h-8 min-w-0 flex-1 [color-scheme:dark]"
											preload="metadata"
										/>
										<span className={cn("shrink-0 text-[11px] tabular-nums", current ? "text-muted-foreground" : "text-caution")}>
											{current ? sec(speech.seconds) : t("outdated")}
										</span>
									</div>
								)}
							</fieldset>
						}
						controls={
							<fieldset className="flex flex-col gap-2" disabled={running} data-lipsync-settings>
								<div className="flex min-w-0 items-center justify-between gap-2">
									<span className="text-muted-foreground truncate text-[11px] font-semibold tracking-tight">{t("Voice & sync")}</span>
									<button
										type="button"
										onClick={openFalSettings}
										data-studio-engine={studioService.toLowerCase()}
										title={t("AI service settings")}
										className={cn(
											"focus-visible:ring-ring inline-flex h-5 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-2 text-[10px] font-medium outline-none transition-colors focus-visible:ring-2",
											hasServiceKey === false
												? "border-[var(--gz-warn-border)] bg-[var(--gz-warn-soft)] text-caution hover:brightness-105"
												: studioService === "WaveSpeed"
													? "border-[var(--gz-ok-border)] bg-[var(--gz-ok-soft)] text-constructive hover:brightness-105"
													: "border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)] text-[var(--gz-ai)] hover:brightness-105",
										)}
									>
										<span
											className={cn(
												"size-1.5 shrink-0 rounded-full",
												hasServiceKey === false
													? "bg-caution"
													: studioService === "WaveSpeed"
														? "bg-constructive"
														: "bg-[var(--gz-ai)]",
											)}
										/>
										<span>{hasServiceKey === false ? t("Connect AI") : studioService}</span>
									</button>
								</div>

								{/* 3 · Voice (shared READ-ONLY VoicePicker + VoiceLanguage + AddVoiceDialog) */}
								{mode === "words" && (
									<>
										<div className="flex flex-col gap-2" data-lipsync-voice={voiceNow}>
											<VoicePicker
												label="lipsync"
												title="Voice"
												cards={voiceCards}
												value={voiceNow}
												onPick={pickVoice}
												onAdd={canAddVoice ? () => setAddingVoice(true) : undefined}
												onRemove={(id) =>
													void removeSavedVoice(id, t).then(
														(gone) => gone && voiceNow === id && patch({ voice: "", wordsVoice: "", voiceName: "" }),
													)
												}
											/>
											<VoiceLanguage
												value={voiceLanguageCode}
												onChange={(code) => {
													if (code === "auto") {
														patch({ dub: undefined });
													} else {
														patch({
															dub: {
																language: code,
																text: draft.text,
																at: draft.dub?.at,
																span: draft.dub?.span,
															},
														});
													}
												}}
											/>
										</div>
										<AddVoiceDialog open={addingVoice} onOpenChange={setAddingVoice} onAdded={pickVoice} />
									</>
								)}

								{/* 5 · More settings (folded & remembered) */}
								<button
									type="button"
									aria-expanded={more}
									className="text-muted-foreground hover:text-foreground -mx-0.5 flex min-w-0 cursor-pointer items-center gap-1 rounded px-0.5 py-1 text-left text-[11px]"
									onClick={() => setLipMore(!more)}
									data-lipsync-more={more ? "open" : "closed"}
								>
									<HugeiconsIcon icon={more ? ArrowUp01Icon : ArrowDown01Icon} className="size-3 shrink-0" />
									<span className="shrink-0">{t(more ? "Fewer settings" : "More settings")}</span>
									{!more && foldSummary && <span className="min-w-0 truncate opacity-70">· {foldSummary}</span>}
								</button>
								{more && (
									<div className="flex flex-col gap-2" data-lipsync-more-body>
										{mode === "words" && (
											<Field label="Voice model">
												<VoiceModelSelect />
											</Field>
										)}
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
												</div>
											</Field>
										)}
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
													<Segmented
														id="place"
														value={place}
														options={PLACES.map((p) => ({ value: p.value, label: t(p.label) }))}
														onChange={(v) => patch({ place: v as LipDest, replaceClip: v !== "above" })}
													/>
													<span className="text-muted-foreground text-[11px] leading-tight" data-testid="place-hint">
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
															<span className="block min-w-0 text-left whitespace-normal">
																{t(fitChoices.find((o) => o.id === fit)?.label ?? "")}
															</span>
														</SelectValue>
													</SelectTrigger>
													<SelectContent>
														{fitChoices.map((o) => (
															<SelectItem key={o.id} value={o.id} className="text-xs" data-fit-option={o.id}>
																{t(o.label)}{" "}
																<span className="text-muted-foreground ml-1.5">
																	{t(
																		o.hint,
																		Object.fromEntries(
																			Object.entries(o.vars ?? {}).map(([k, v]) => [k, k === "n" ? v : sec(v)]),
																		),
																	)}
																</span>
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
														className={cn(
															"inline-flex h-6 cursor-pointer items-center rounded-full border px-2.5 text-[11px] transition-colors",
															x.on
																? "border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)] text-[var(--gz-ai)]"
																: "text-muted-foreground hover:text-foreground border-border",
														)}
													>
														{t(x.label)}
													</button>
												))}
										</div>
									</div>
								)}

								{/* Preflight checks */}
								{speech && current && !audioOnly && (
									<div className="flex flex-col gap-1 text-[11px] empty:hidden" data-testid="preflight">
										{pf && checked && (
											<span className="text-muted-foreground tabular-nums" data-testid="result-seconds" data-seconds={String(resultSeconds)}>
												{t("Result ≈ {s}", { s: sec(resultSeconds) })}
											</span>
										)}
										{pf &&
											checked &&
											pfWarnings.map((c) => (
												<span key={c.text} className={cn(c.level === "warn" ? "text-caution" : "text-destructive")}>
													{c.level === "warn" ? "! " : "✕ "}
													{c.i18n ? t(c.i18n.key, c.i18n.params) : sayStudio(c.text)}
												</span>
											))}
									</div>
								)}
							</fieldset>
						}
					/>
				</div>
			}
			results={
				<div ref={results} className="flex flex-col gap-2 p-3 empty:hidden" data-lipsync-results>
					{sampleShown && (
						<SamplePlayer
							run={sampleShown}
							wholePrice={checked && priced && !problem ? priceText : ""}
							reuse={!!pf?.sample?.reuse && pf.sample.model === model.id}
							wholeModel={model.title}
							onWhole={() => go()}
							onOtherModel={tryAnother}
							onHide={() => setRun("lipsync", undefined, sampleKey(key))}
						/>
					)}
					{cardRun?.done && !busy && cardRun.result?.toMedia && (
						<MediaResultCard run={cardRun} meta={cardMeta} onHide={hideCard} />
					)}
					{cardRun?.done && !busy && !cardRun.result?.toMedia && (
						<ResultCard
							run={cardRun}
							meta={cardMeta}
							onTryAnother={tryAnother}
							onShowOriginal={showOriginal}
							onWatch={watch}
							onHide={hideCard}
						/>
					)}
					{cardRun?.done && !busy && !audioOnly && (
						<TakeButton
							price={checked && pf?.usd != null ? money(newTakeUsd) : ""}
							disabled={!ready || pf?.usd == null}
							onTake={() => go({ fresh: true })}
						/>
					)}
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
									className={cn(
										"inline-flex h-6 cursor-pointer items-center rounded-md border px-2 text-[11px] tabular-nums",
										showing === v.assetId
											? "border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)] text-[var(--gz-ai)]"
											: "hover:bg-accent border-border",
									)}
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
					{footerRun?.error && !busy && (
						<div className="max-h-[min(12rem,35dvh)] shrink-0 overflow-y-auto p-2" role="alert" data-lipsync-error>
							<RunStatus run={footerRun} onDismiss={() => setRun(footerRun.kind, undefined, footerRun === sampleRun ? sampleKey(key) : key)} onRetry={retryRun} />
						</div>
					)}
					{running && footerRun && (
						<div className="bg-background flex shrink-0 flex-col border-t p-2" data-lipsync-working role="status" aria-live="polite">
							<RunProgress
								run={footerRun}
								eta={footerRun.kind === "lipsync" ? undefined : t("10–30 s")}
								steps={chainSteps(footerRun)}
							/>
						</div>
					)}
					<div
						className={cn(
							"bg-card/85 border-[var(--gz-divider,var(--border))] shrink-0 flex-col gap-2 border-t px-3 pt-2 pb-2.5 backdrop-blur-xs",
							running ? "hidden" : "flex",
						)}
						data-lipsync-footer
					>
						{problemText && !heldLip && !reasonOnButton && (
							<p
								className={cn(
									"text-[11px] leading-snug",
									preflightFailed ? "text-destructive max-h-[min(8rem,25dvh)] overflow-y-auto wrap-anywhere" : "text-caution",
								)}
								role={preflightFailed ? "alert" : undefined}
								data-testid="footer-hint"
								data-lipsync-preflight-error={preflightFailed ? "" : undefined}
							>
								{problemText}
							</p>
						)}
						{recordingPending && (
							<span
								role="status"
								className="text-muted-foreground flex items-center gap-1.5 text-xs"
								data-lipsync-recording-progress
							>
								<Spinner className="size-3.5" role="presentation" aria-hidden="true" />
								{t("Preparing the recording…")}
							</span>
						)}
						{!busy && (
							<>
								<Button
									data-testid="lipsync-go"
									data-lipsync-go
									title="⌘↵"
									className="h-auto min-h-9 w-full justify-between gap-2 rounded-lg whitespace-normal py-1.5 font-medium shadow-xs"
									disabled={!ready && !(checkMode && !checked && !problem)}
									onClick={() => go()}
								>
									<span className="min-w-0 text-left leading-tight" data-lipsync-reason={reasonOnButton ? "" : undefined}>
										{t(reasonOnButton && problem ? problem : label)}
									</span>
									{!reasonOnButton && (
										<span
											className="shrink-0 tabular-nums opacity-80"
											data-testid="lipsync-price"
											data-usd={pf && checked ? String(total) : undefined}
										>
											{checked || !checkMode ? priceText : <Spinner className="size-3" />}
										</span>
									)}
								</Button>
								{!heldLip &&
									((source === "text" && !audioOnly && needVoice && text && !problem) ||
										(sampleOffer && ready) ||
										(remade && !audioOnly && ready && pf?.usd != null && !cardRun?.done)) && (
										<div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1 text-[11px]">
											{source === "text" && !audioOnly && needVoice && text && !problem && (
												<button
													type="button"
													className="text-muted-foreground hover:text-foreground inline-flex h-6 cursor-pointer items-center gap-1 tabular-nums underline-offset-2 hover:underline"
													data-testid="voice-go"
													onClick={() => go({ voiceOnly: true })}
												>
													{t("Voice only")}{" "}
													<span data-testid="voice-price">{pf ? `${pf.voiceEstimated ? "≈ " : ""}${money(voiceUsd)}` : ""}</span>
												</button>
											)}
											{sampleOffer && ready && (
												<button
													type="button"
													className="text-muted-foreground hover:text-foreground inline-flex h-6 cursor-pointer items-center gap-1 tabular-nums underline-offset-2 hover:underline"
													data-testid="sample-go"
													data-usd={String(sampleOffer.usd)}
													data-sample-model={sampleOffer.model}
													title={sampleOffer.own ? undefined : t("Sample by {model}", { model: sampleTitle(sampleOffer.model) })}
													onClick={() => go({ sample: true })}
												>
													{t("Sample · {s} s ≈ {sum}", {
														s: formatNumber(Math.max(1, Math.round(sampleOffer.to - sampleOffer.from)), 0),
														sum: money(sampleOffer.usd),
													})}
												</button>
											)}
											{remade && !audioOnly && ready && pf?.usd != null && !cardRun?.done && (
												<button
													type="button"
													className="text-muted-foreground hover:text-foreground inline-flex h-6 cursor-pointer items-center gap-1 tabular-nums underline-offset-2 hover:underline"
													data-confirm-fresh
													onClick={() => go({ fresh: true })}
												>
													{t("Another take")} {money(newTakeUsd)}
												</button>
											)}
										</div>
									)}
							</>
						)}
					</div>

					<AlertDialog open={confirmation !== null} onOpenChange={(o) => !o && !checking.current.has(key) && setConfirm(null)}>
						<AlertDialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
							<AlertDialogHeader>
								<AlertDialogTitle>{t("Approve up to {sum}?", { sum: money(confirmation?.usd ?? 0) })}</AlertDialogTitle>
								<AlertDialogDescription asChild>
									<div className="flex flex-col gap-1.5 text-sm" data-lipsync-confirm>
										{confirmation && clip && (
											<dl
												className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5 rounded-md bg-muted/60 p-2 text-left text-xs"
												data-lipsync-job-summary
											>
												<dt>{t("Source video")}</dt>
												<dd className="text-foreground [overflow-wrap:anywhere]" title={clip.asset.name}>
													{clip.asset.name}
												</dd>
												<dt>{t("Sound")}</dt>
												<dd className="text-foreground [overflow-wrap:anywhere]" title={confirmationAudio}>
													{confirmationAudio}
												</dd>
												{confirmationService && (
													<>
														<dt>{t("Service")}</dt>
														<dd className="text-foreground">{confirmationService}</dd>
													</>
												)}
												<dt>{t("Result destination")}</dt>
												<dd className="text-foreground">
													{confirmation.press.sample
														? t("Preview in Lipsync")
														: confirmationVoiceOnly
															? t("Voice under the clip")
															: placeLabel}
												</dd>
											</dl>
										)}
										{needVoice && (
											<span>
												{t("Voice: {n} characters, {model} · {sum}", {
													n: text.length,
													model: tts.title,
													sum: money(voiceUsd),
												})}
											</span>
										)}
										{confirmation?.press.sample && sampleOffer && (
											<span>{t("Sample by {model}", { model: sampleTitle(sampleOffer.model) })}</span>
										)}
										{!confirmation?.press.voiceOnly && !confirmation?.press.sample && !audioOnly && (
											<span>
												{t("Lipsync: {s} of video, {model} · {sum}", {
													s: sec(pf?.plan?.secondsSent ?? pf?.seconds ?? sentVideo),
													model: model.title,
													sum: money(confirmation?.press.fresh ? newTakeUsd : lipUsd),
												})}
											</span>
										)}
										{confirmation && confirmation.usd > limit + 1e-9 && (
											<span className="text-muted-foreground text-xs">
												{t("Your confirmation threshold is {sum} in Settings → Services", { sum: money(limit) })}
											</span>
										)}
									</div>
								</AlertDialogDescription>
							</AlertDialogHeader>
							{confirmation?.scope && (
								<div className="grid gap-1.5 rounded-md bg-muted/50 p-2.5">
									<label className="flex items-center justify-between gap-2 text-sm">
										{t("Allow future steps on {service} up to", {
											service: confirmation.scope.backend === "modal" ? "Modal" : "WaveSpeed",
										})}
										<span className="flex items-center gap-1">
											$
											<Input
												type="number"
												min={confirmation.usd}
												step="any"
												value={allowanceAmount}
												onChange={(event) => setAllowanceAmount(event.target.value)}
												className="h-8 w-24"
												data-lipsync-allowance-input
											/>
										</span>
									</label>
									<p className="text-muted-foreground text-xs">
										{t("Includes this step. Each approval uses its quoted maximum. Revoke in Settings → Services.")}
									</p>
									{confirmation.grant && (
										<p className="text-xs">{t("Permission remaining: {left}", { left: money(confirmation.grant.left) })}</p>
									)}
									<Button
										variant="secondary"
										disabled={reserving || !Number.isFinite(Number(allowanceAmount)) || Number(allowanceAmount) < confirmation.usd}
										onClick={() => void confirmPress(confirmation, Number(allowanceAmount))}
										data-lipsync-allowance-confirm
									>
										{t("Allow up to {cost} in total", {
											cost:
												Number(allowanceAmount) > 0 && Number.isFinite(Number(allowanceAmount))
													? money(Number(allowanceAmount))
													: "…",
										})}
									</Button>
								</div>
							)}
							<AlertDialogFooter>
								<AlertDialogCancel disabled={reserving}>{t("Cancel")}</AlertDialogCancel>
								<AlertDialogAction
									data-confirm-go
									disabled={reserving}
									onClick={(event) => {
										event.preventDefault();
										if (confirmation) void confirmPress(confirmation);
									}}
								>
									{t(
										confirmation?.press.voiceOnly
											? "Voice only"
											: confirmation?.press.sample
												? "Sample"
												: confirmation?.press.fresh
													? "Another take"
													: label,
									)}
								</AlertDialogAction>
							</AlertDialogFooter>
						</AlertDialogContent>
					</AlertDialog>
				</>
			}
		/>
	);
}

/** A labelled row: the label on the left, its control on the right. */
function Field({ label, children }: { label: string; children: React.ReactNode }) {
	const t = useT();
	return (
		<div className="flex min-w-0 flex-col gap-1">
			<span className="text-muted-foreground text-[11px]">{t(label)}</span>
			{children}
		</div>
	);
}

/** «Only Media»: the result is in Media and the timeline is as it was — it plays here, and goes onto the timeline only on click. */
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
	const t = useT();
	const video = useRef<HTMLVideoElement>(null);
	const [playing, setPlaying] = useState(false);
	// biome-ignore lint/correctness/useExhaustiveDependencies: a new length reloads the preview
	useEffect(() => {
		const v = video.current;
		setPlaying(false);
		if (!v || !url) return;
		v.pause();
		const seek = () => {
			v.currentTime = start + 0.001;
		};
		if (v.readyState >= 1) seek();
		else v.addEventListener("loadedmetadata", seek, { once: true });
		return () => v.removeEventListener("loadedmetadata", seek);
	}, [url, start, length]);
	const toggle = () => {
		const v = video.current;
		if (!v) return;
		if (v.paused) {
			if (v.currentTime < start || v.currentTime >= start + length - 0.05) v.currentTime = start;
			void v.play().catch(() => {});
		} else {
			v.pause();
		}
	};
	if (!url) return null;
	return (
		<div className="bg-muted relative overflow-hidden rounded-lg border border-border/60">
			{/* biome-ignore lint/a11y/useMediaCaption: clip preview */}
			<video
				ref={video}
				src={url}
				poster={poster}
				playsInline
				preload="metadata"
				data-testid="clip-preview"
				className="aspect-video h-auto max-h-48 w-full cursor-pointer object-contain"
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
			<div className="pointer-events-none absolute right-1.5 bottom-1.5 left-1.5 flex items-center justify-between">
				<button
					type="button"
					aria-label={t(playing ? "Pause the clip" : "Play the clip")}
					className="bg-background/90 text-foreground focus-visible:ring-ring pointer-events-auto flex size-6 cursor-pointer items-center justify-center rounded-full border outline-none focus-visible:ring-2"
					onClick={toggle}
				>
					<HugeiconsIcon icon={playing ? PauseIcon : PlayIcon} className="size-3" />
				</button>
			</div>
		</div>
	);
}

/** A quiet segmented control. */
function Segmented({
	id,
	value,
	options,
	onChange,
}: {
	id?: string;
	value: string;
	options: Array<{ value: string; label: string }>;
	onChange: (v: string) => void;
}) {
	return (
		<div className="bg-accent/80 flex flex-wrap gap-0.5 rounded-lg p-0.5" role="radiogroup" data-segmented={id}>
			{options.map((o) => (
				<button
					key={o.value}
					type="button"
					role="radio"
					aria-checked={value === o.value}
					data-option={o.value}
					className={cn(
						"flex min-h-7 min-w-fit flex-1 cursor-pointer items-center justify-center rounded-md px-1.5 py-1 text-center text-xs leading-tight transition-colors",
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

/** The clip and the voice as two bars on one scale. */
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
		<div className="border-border/75 bg-background/50 flex flex-col gap-1.5 rounded-xl border px-2.5 py-2" data-testid="length-bars">
			<div className="grid grid-cols-[3rem_minmax(0,1fr)_3.25rem] items-center gap-2 text-[11px]">
				<span className="text-muted-foreground">{t("Clip")}</span>
				<div className="bg-accent/50 relative h-3 overflow-hidden rounded-sm">
					<div className="bg-muted-foreground/25 absolute inset-y-0 left-0 rounded-sm" style={{ width: pct(clipSeconds) }} />
					<div className="bg-[var(--gz-ai)]/80 absolute inset-y-0 rounded-sm" style={{ left: pct(sentFrom), width: pct(lit) }} data-testid="sent-window" />
					{made && (
						<div
							className="bg-[var(--gz-ai)]/30 absolute inset-y-0 rounded-sm"
							style={{ left: pct(clipSeconds), width: pct(speechSeconds - clipSeconds) }}
						/>
					)}
				</div>
				<span className="text-muted-foreground text-right tabular-nums">{sec(clipSeconds)}</span>
				<span className="text-muted-foreground">{t("Voice")}</span>
				<div className="bg-accent/50 relative h-3 overflow-hidden rounded-sm">
					<div
						className="absolute inset-y-0 rounded-sm bg-foreground/60"
						style={{ left: pct(sentFrom), width: pct(cut ? clipSeconds : speechSeconds) }}
					/>
					{cut && (
						<div
							className="absolute inset-y-0 rounded-sm bg-foreground/20"
							style={{ left: pct(clipSeconds), width: pct(speechSeconds - clipSeconds) }}
						/>
					)}
				</div>
				<span className="text-muted-foreground text-right tabular-nums">{sec(speechSeconds)}</span>
			</div>
			<span className="text-muted-foreground text-[11px] tabular-nums" data-testid="sent-line">
				{t("Sent: {s} of video", { s: sec(sentSeconds) })}
				{maxOffset > 0 ? ` · ${t("from {t} of the clip", { t: sec(sentFrom) })}` : ""}
			</span>
			{maxOffset > 0 && (
				<div className="flex items-center gap-2" data-testid="offset">
					<span className="text-muted-foreground shrink-0 text-[11px]">{t("Start")}</span>
					<Slider
						min={0}
						max={maxOffset}
						step={step}
						resetValue={0}
						value={[sentFrom]}
						onValueChange={([v]) => onOffset(v)}
						aria-label={t("Start of the piece")}
						className="flex-1"
					/>
				</div>
			)}
		</div>
	);
}
