"use client";

// AI avatar → Video translator: works on a Timeline clip OR an explicitly picked Media pool / Computer video file.
// - Timeline clip: hears speech locally (Whisper), translates with Gaziyav AI, lets you edit the translation, then dubs
//   through the timeline pipeline (preflight → spend approval → voiceover → lipsync / voiceOnly under clip, 1-step ⌘Z).
// - Media pool / Computer file (Risk #8): binds draft & preview to THAT exact Media/File source (never overwritten by
//   background timeline selection changes), hears & translates its speech without touching the timeline, and routes dubbing
//   explicitly through the Media-tools / Voice-over pipeline saving ONLY to the Media library (zero silent timeline insert!).
import { useEffect, useMemo, useRef, useState } from "react";
import {
	ArrowRight01Icon,
	CheckmarkCircle02Icon,
	Film01Icon,
	Folder01Icon,
	Globe02Icon,
	Mic01Icon,
	PauseIcon,
	PlayIcon,
	Settings01Icon,
	TranslateIcon,
	VoiceIcon,
} from "@hugeicons/core-free-icons";
import { toast } from "sonner";
import { applyDubText, type DubText, translateClipSpeech } from "@/assist/dub";
import { DUB_LANGUAGES, dubLanguage } from "@/assist/languages";
import { assistPost } from "@/assist/scenes";
import { AttachmentComposer } from "@/cloud/components/attachment-composer";
import {
	type AttachedItem,
	type AttachmentRoleSpec,
	makeAttachmentUid,
} from "@/cloud/components/attachment-roles";
import type { Source } from "@/cloud/components/source-pick";
import { approveSpend } from "@/cloud/spend";
import { useAssetsPanelStore } from "@/components/editor/panels/assets/assets-panel-store";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { HugeiconsIcon } from "@/components/ui/icon";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import type { EditorCore } from "@/core";
import { useEditor } from "@/editor/use-editor";
import { openFalSettings, unitPrice, useApiKey, useChoice, useFal } from "@/fal/client";
import { VoiceModelSelect } from "@/fal/components/voice-model-select";
import { falModel, price, usd } from "@/fal/models";
import { useT } from "@/i18n";
import type { MediaAsset } from "@/media/types";
import { chosenModel, lipsync, preflight, refreshServer, voiceOnly, voiceover } from "@/studio/client/actions";
import { clipById, type ClipRef, currentClip, importToMedia, placeOnTimeline, selectedVideoId } from "@/studio/client/editor-bridge";
import { lipsyncMediaClip } from "@/studio/client/media-tools";
import { draftKey, isRunning, placeOf, resolveKey, useStudioStore } from "@/studio/client/studio-store";
import { RunProgress } from "@/studio/components/run-status";
import { estimateSpeechSeconds, LIPSYNC_TAIL_SECONDS } from "@/studio/shared/models";
import { transcribeWords } from "@/transcribe/client";
import { cn } from "@/utils/ui";
import { TICKS_PER_SECOND } from "@/wasm";
import { speechUsd } from "@/wavespeed/voice-platforms";
import { cancelGenerate, generate, useDraft } from "../run";
import { useCanAddVoice, useLibraryCards, useVoiceFitsModel } from "../service-voices";
import { GenCard, GenList } from "./gen-card";
import { AddVoiceDialog, useSavedVoices } from "./my-voices";
import { ToolLayout } from "./tool-layout";
import { useChangePulse } from "./value-pulse";
import { myCards, useVoiceLang, type VoiceCard, VoicePicker } from "./voice-picker";

const LANG_KEY = "gaziyav.dub.language";
const LANGUAGES = DUB_LANGUAGES.filter((l) => l.local);

function savedLanguage(): string {
	try {
		const v = localStorage.getItem(LANG_KEY);
		if (v && dubLanguage(v)?.local) return v;
	} catch {}
	return "en";
}

const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const LANDS = {
	replace: "The clip is replaced · ⌘Z undoes",
	above: "Goes above the clip · ⌘Z undoes",
	insert: "Goes in the clip's place, what follows moves · ⌘Z undoes",
	media: "Goes to Media",
	under: "The voice goes under the clip · ⌘Z undoes",
} as const;

const TRANSLATOR_ROLES: AttachmentRoleSpec[] = [
	{ id: "source_video", label: "Source video", accept: ["video"], max: 1, required: true },
];

const lipsyncOnNow = (draft: { audioOnly?: boolean } | undefined) => !draft?.audioOnly;
export const clipIdentity = (clip: ClipRef | null) =>
	clip ? JSON.stringify([clip.elementId, clip.asset.id, clip.start, clip.at, clip.length]) : "";

export type TranslatorPickedSource =
	| { kind: "clip"; elementId: string }
	| { kind: "media"; assetId: string }
	| { kind: "file"; uid: string; name: string; seconds?: number }
	| { kind: "none" };

export type TranslatorRoute = "timeline" | "media";

export type ResolvedTranslatorSource =
	| {
			kind: "clip";
			route: "timeline";
			key: string;
			clip: ClipRef;
			attachment: Source;
			name: string;
			durationSec: number;
			start: number;
			url?: string;
			file?: File;
			poster?: string;
	  }
	| {
			kind: "media";
			route: "media";
			key: string;
			asset: MediaAsset;
			attachment: Source;
			name: string;
			durationSec: number;
			start: number;
			url?: string;
			file?: File;
			poster?: string;
	  }
	| {
			kind: "file";
			route: "media";
			key: string;
			uid: string;
			file: File;
			attachment: Source;
			name: string;
			durationSec: number;
			start: number;
			url?: undefined;
			poster?: undefined;
	  };

// Session-scoped in-memory registry for Computer files so panel ↔ window ↔ Bring back preserves the live File
// even while serializable metadata lives in project-scoped `useDraft`.
const translatorFiles = new Map<string, File>();

export function registerTranslatorFile(file: File, uid = makeAttachmentUid()): string {
	translatorFiles.set(uid, file);
	return uid;
}

export function getTranslatorFile(uid: string): File | undefined {
	return translatorFiles.get(uid);
}

/**
 * Resolves the exact active video source for Video Translator:
 * - Explicit Media or Computer File ALWAYS wins over background timeline selection (Risk #8!).
 * - Explicit `"none"` stays empty until user picks a new source.
 * - `null` (default) follows the currently selected/pinned timeline clip automatically.
 */
export function resolveTranslatorSource(
	editor: EditorCore,
	explicit: TranslatorPickedSource | null,
	fallbackClip: ClipRef | null,
): ResolvedTranslatorSource | null {
	if (explicit?.kind === "none") return null;

	if (explicit?.kind === "media") {
		const asset = editor.media.getAssets().find((item) => item.id === explicit.assetId && item.type === "video");
		if (!asset) return null;
		return {
			kind: "media",
			route: "media",
			key: `media:${asset.id}`,
			asset,
			attachment: { from: "media", id: asset.id },
			name: asset.name,
			durationSec: asset.duration ?? 0,
			start: 0,
			url: asset.url,
			file: asset.file,
			poster: asset.thumbnailUrl,
		};
	}

	if (explicit?.kind === "file") {
		const file = translatorFiles.get(explicit.uid);
		if (!(file instanceof File)) return null;
		return {
			kind: "file",
			route: "media",
			key: `file:${explicit.uid}`,
			uid: explicit.uid,
			file,
			attachment: {
				from: "file",
				file,
				...(explicit.seconds !== undefined ? { seconds: explicit.seconds } : {}),
			},
			name: file.name,
			durationSec: explicit.seconds ?? 0,
			start: 0,
		};
	}

	const clip =
		explicit?.kind === "clip"
			? (clipById(editor, explicit.elementId) ?? (fallbackClip?.elementId === explicit.elementId ? fallbackClip : null))
			: fallbackClip;
	if (!clip) return null;

	return {
		kind: "clip",
		route: "timeline",
		key: clipIdentity(clip),
		clip,
		attachment: {
			from: "clip",
			elementId: clip.elementId,
			trackId: clip.trackId,
			mediaId: clip.asset.id,
			name: clip.asset.name,
			type: "video",
			trim: { from: clip.start, length: clip.length },
		},
		name: clip.asset.name,
		durationSec: clip.length,
		start: clip.start,
		url: clip.asset.url,
		file: clip.asset.file,
		poster: clip.asset.thumbnailUrl,
	};
}

/**
 * Hears and translates speech directly from a Media pool asset or Computer file without touching the timeline.
 * Mirrors `studio/client/media-tools.ts` transcription + Gaziyav AI translation with full AbortSignal cancellation.
 */
export async function translateMediaSourceSpeech({
	file,
	name,
	language,
	signal,
	onStage,
}: {
	file: File;
	name: string;
	language: string;
	signal: AbortSignal;
	onStage: (text: string, progress?: number) => void;
}): Promise<DubText> {
	const target = dubLanguage(language);
	if (!target) throw new Error("Pick the language to dub into.");
	onStage("Hearing the speech", 0);
	const heard = await transcribeWords({
		media: file,
		name,
		signal,
		onProgress: (stage, progress) => onStage(stage, progress),
	});
	const original = heard.words
		.map((w) => w.text.trim())
		.filter(Boolean)
		.join(" ")
		.replace(/\s+([,.!?;:…])/g, "$1")
		.trim();
	if (!original) throw new Error("No speech found in this clip — pick a clip where the person talks.");
	if (signal.aborted) throw new DOMException("Cancelled", "AbortError");
	const seconds = Math.max(1, heard.words[heard.words.length - 1].end - heard.words[0].start);
	onStage(`Translating into ${target.name}`);
	const translated = await assistPost<{ text: string; language: string }>(
		"translate",
		{ text: original, language, from: heard.language, seconds },
		signal,
	);
	if (signal.aborted) throw new DOMException("Cancelled", "AbortError");
	return {
		text: translated.text,
		language,
		original,
		from: heard.language,
		at: heard.words[0].start,
		span: seconds,
	};
}

function useMediaObjectUrl(asset: MediaAsset): string | null {
	const [objectUrl, setObjectUrl] = useState<string | null>(null);
	const externalUrl = asset.url ?? null;
	const file = asset.file ?? null;
	useEffect(() => {
		if (externalUrl || !file) {
			setObjectUrl(null);
			return;
		}
		const next = URL.createObjectURL(file);
		setObjectUrl(next);
		return () => {
			URL.revokeObjectURL(next);
			setObjectUrl((current) => (current === next ? null : current));
		};
	}, [externalUrl, file]);
	return externalUrl ?? objectUrl;
}

function TranslatorMediaTake({
	made,
	meta,
	onReveal,
	onRemove,
}: {
	made: MediaAsset;
	meta: string[];
	onReveal: () => void;
	onRemove: () => void;
}) {
	const editor = useEditor();
	const url = useMediaObjectUrl(made);
	return (
		<GenCard
			kind={made.type === "audio" ? "audio" : "video"}
			state="done"
			name={made.name}
			meta={meta}
			url={url ?? undefined}
			attrs={{ "data-translator-media-result": made.id }}
			onAdd={() => placeOnTimeline(editor, made, editor.playback.getCurrentTime() / TICKS_PER_SECOND)}
			onReveal={onReveal}
			download={url ? { url, name: made.name } : undefined}
			onRemove={onRemove}
			dragData={{ id: made.id, type: "media", name: made.name, mediaType: made.type }}
			hand={made.type !== "audio" ? async () => made : undefined}
		/>
	);
}

export function VideoTranslator() {
	const t = useT();
	const editor = useEditor();
	const projectId = useEditor((e) => e.project.getActiveOrNull()?.metadata.id ?? "");
	const assets = useEditor((e) => e.media.getAssets(), ["media"]);
	const clipKey = useEditor((e) => clipIdentity(currentClip(e)));
	const selectedVideo = useEditor((e) => selectedVideoId(e) ?? "");
	const fallbackClip = useMemo(() => (clipKey ? currentClip(editor) : null), [clipKey, editor]);

	// Project-scoped explicit source survives panel ↔ window ↔ Bring back.
	const [explicitSource, setExplicitSource] = useDraft<TranslatorPickedSource | null>("translator.source", null);
	// biome-ignore lint/correctness/useExhaustiveDependencies: assets changes refresh resolved Media assets cleanly
	const resolved = useMemo(
		() => resolveTranslatorSource(editor, explicitSource, fallbackClip),
		[editor, explicitSource, fallbackClip, assets],
	);
	const clip = resolved?.kind === "clip" ? resolved.clip : null;
	const isMediaRoute = resolved?.route === "media";
	const sourceKey = resolved?.key ?? "";

	const key = clip
		? draftKey(projectId, clip.elementId)
		: resolved
			? draftKey(projectId, resolved.key)
			: projectId;
	const voiceRun = useStudioStore((s) => s.clipRuns[`voiceover|${key}`]);
	const lipRun = useStudioStore((s) => s.clipRuns[`lipsync|${key}`]);
	const draft = useStudioStore((s) => s.drafts[resolveKey(s, key)]);
	const { patch, pin } = useStudioStore.getState();

	const [language, setLanguage] = useDraft("translator.language", savedLanguage());
	const [stage, setStage] = useState<string | null>(null);
	const [mediaDubStage, setMediaDubStage] = useState<string | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [mediaTakes, setMediaTakes] = useState<Array<{ asset: MediaAsset; meta: string[] }>>([]);
	const errorRef = useRef<HTMLParagraphElement | null>(null);
	useEffect(() => {
		if (error) errorRef.current?.scrollIntoView({ block: "nearest" });
	}, [error]);
	const [heard, setHeard] = useDraft<DubText | null>("translator.heard", null);
	const [text, setText] = useDraft("translator.text", "");
	// The voice of the dub: a ready voice of the picked voice model, or one added for it; "" = the model's first ready voice.
	const [picked, setVoice] = useDraft("translator.voice", "");
	const canAdd = useCanAddVoice();
	const saved = useSavedVoices();
	const [adding, setAdding] = useState(false);
	const lang = useVoiceLang();

	// Prefer the asset's canonical URL (`clip?.asset.url` / `asset.url`); only allocate a fallback object URL inside
	// useEffect (StrictMode-safe) keyed on the File reference so timeline moves/trims never revoke active playback.
	const canonicalUrl = resolved?.kind === "clip" ? resolved.clip.asset.url : resolved?.url;
	const fallbackFile = !canonicalUrl ? (resolved?.file ?? null) : null;
	const [fallback, setFallback] = useState<{ file: File; url: string } | null>(null);
	useEffect(() => {
		if (!fallbackFile) {
			setFallback(null);
			return;
		}
		const url = URL.createObjectURL(fallbackFile);
		setFallback({ file: fallbackFile, url });
		return () => {
			URL.revokeObjectURL(url);
		};
	}, [fallbackFile]);

	// One shared voice picker everywhere: My voices for this model, then the model's own ready voices.
	const library = useLibraryCards(lang.ui);
	const cards = useMemo<VoiceCard[]>(
		() => [...myCards(saved), ...library],
		[library, saved],
	);
	const voice = useVoiceFitsModel(picked, setVoice);
	const [dubbing, setDubbing] = useState(false);
	const dubPending = useRef<AbortController | null>(null);

	useFal((s) => s.status?.choices);
	const ttsModel = useChoice("tts");
	const chars = Array.from(text.trim()).length;
	const speechSeconds = chars
		? estimateSpeechSeconds(chars, useStudioStore.getState().server?.settings.speechSpeed ?? 1)
		: (resolved?.durationSec ?? 0);
	const lipModel = chosenModel(key, speechSeconds);
	const lipCatalog = falModel(lipModel.id);
	const billSeconds = Math.min(
		lipCatalog?.maxSeconds ?? Number.POSITIVE_INFINITY,
		Math.max(1, speechSeconds + LIPSYNC_TAIL_SECONDS),
	);
	const voiceUsd = chars ? speechUsd(ttsModel, chars, unitPrice(ttsModel)) : 0;
	const lipUsd = lipsyncOnNow(draft) && lipCatalog ? price(lipCatalog, billSeconds, unitPrice(lipCatalog)) : 0;
	const totalUsd = voiceUsd + lipUsd;
	const abort = useRef<AbortController | null>(null);
	const lipsyncOn = !draft?.audioOnly;
	const replaceSpeech = draft?.muteOriginal ?? true;
	const busy = !!stage || !!mediaDubStage || dubbing || isRunning(voiceRun) || isRunning(lipRun);
	const readyToDub = !!heard && heard.language === language && !!resolved && !!text.trim() && !busy;
	const lands: keyof typeof LANDS = isMediaRoute
		? "media"
		: lipsyncOn
			? placeOf(useStudioStore.getState().draft(key), editor.command.isRippleEnabled)
			: "under";
	const intent = JSON.stringify([
		key,
		sourceKey,
		resolved?.route ?? "",
		ttsModel.id,
		voice,
		text,
		language,
		lipsyncOn,
		lipModel.id,
		draft?.fit,
		lands,
	]);
	const currentIntent = useRef(intent);
	currentIntent.current = intent;
	const currentSourceKey = useRef(sourceKey);
	currentSourceKey.current = sourceKey;
	useEffect(() => () => dubPending.current?.abort(), [intent]);

	useEffect(() => {
		void refreshServer();
	}, []);

	// Pin timeline selection ONLY when the user has not explicitly picked a Media/File source (Risk #8!).
	useEffect(() => {
		if (projectId && selectedVideo && explicitSource?.kind !== "media" && explicitSource?.kind !== "file") {
			pin(projectId, selectedVideo);
		}
	}, [projectId, selectedVideo, explicitSource?.kind, pin]);

	// Bind heard/text draft to the exact displayed source (`clip:...` OR `media:<id>` OR `file:<uid>`).
	const [forClip, setForClip] = useDraft("translator.clip", "");
	// biome-ignore lint/correctness/useExhaustiveDependencies: reset when the active source changes
	useEffect(() => {
		if (sourceKey === forClip) return;
		abort.current?.abort();
		setForClip(sourceKey);
		if (clip && forClip === `${clip.elementId}|${clip.asset.id}|${clip.at}|${clip.length}`) return;
		setHeard(null);
		setText("");
		setError(null);
	}, [sourceKey]);

	const attachmentItems = useMemo<AttachedItem[]>(() => {
		if (!resolved) return [];
		return [
			{
				uid: `translator-${resolved.key}`,
				source: resolved.attachment,
				roleId: "source_video",
				status: "ready",
			},
		];
	}, [resolved]);

	const handleSourceAttachmentsChange = (next: AttachedItem[]) => {
		const pickedItem = next[0];
		if (!pickedItem) {
			setExplicitSource({ kind: "none" });
			setError(null);
			return;
		}
		const src = pickedItem.source;
		if (src.from === "clip") {
			if (projectId) pin(projectId, src.elementId);
			if (src.trackId) {
				editor.selection.setSelectedElements({
					elements: [{ trackId: src.trackId, elementId: src.elementId }],
				});
			}
			setExplicitSource({ kind: "clip", elementId: src.elementId });
			setError(null);
			return;
		}
		if (src.from === "media") {
			setExplicitSource({ kind: "media", assetId: src.id });
			setError(null);
			return;
		}
		if (src.from === "file" && src.file instanceof File) {
			const uid = registerTranslatorFile(src.file);
			setExplicitSource({ kind: "file", uid, name: src.file.name, seconds: src.seconds });
			setError(null);
		}
	};

	const pick = (v: string) => {
		setLanguage(v);
		try {
			localStorage.setItem(LANG_KEY, v);
		} catch {}
	};

	const translate = async () => {
		if (!resolved || busy) return;
		const startedKey = sourceKey;
		const ctl = new AbortController();
		abort.current = ctl;
		setError(null);
		setStage(t("Hearing the speech"));
		try {
			let result: DubText;
			if (resolved.kind === "clip") {
				result = await translateClipSpeech({
					editor,
					clip: resolved.clip,
					language,
					signal: ctl.signal,
					onStage: (s, p) => setStage(`${s}${p != null && p > 0 && p < 1 ? ` ${Math.round(p * 100)}%` : "…"}`),
				});
			} else {
				const file = resolved.kind === "file" ? resolved.file : resolved.asset.file;
				if (!file) throw new Error(t("This file is not available any more. Import it again."));
				result = await translateMediaSourceSpeech({
					file,
					name: resolved.name,
					language,
					signal: ctl.signal,
					onStage: (s, p) => setStage(`${s}${p != null && p > 0 && p < 1 ? ` ${Math.round(p * 100)}%` : "…"}`),
				});
			}
			if (ctl.signal.aborted || currentSourceKey.current !== startedKey) return;
			setHeard(result);
			setText(result.text);
		} catch (e) {
			const err = e as Error;
			if (currentSourceKey.current !== startedKey) return;
			setError(err.name === "AbortError" || ctl.signal.aborted ? t("Cancelled") : err.message.split("\n\nDetails:")[0]);
		} finally {
			if (abort.current === ctl) abort.current = null;
			setStage(null);
		}
	};

	const dub = async () => {
		if (!readyToDub || !heard || !resolved || dubPending.current) return;
		const pending = new AbortController();
		dubPending.current = pending;
		setDubbing(true);
		setError(null);
		try {
			const backend = ttsModel.api;
			if ((backend !== "modal" && backend !== "wavespeed") || (lipsyncOn && lipCatalog?.api !== backend)) {
				throw new Error(t("Choose voice and lipsync models on the same service."));
			}
			const words = text.trim();

			// ROUTE B (Risk #8): Media pool asset OR Computer file — NEVER calls timeline clip pipeline or touches timeline!
			if (resolved.kind === "media" || resolved.kind === "file") {
				if (!projectId) throw new Error(t("Open a project first."));
				const voiceTitle = cards.find((c) => c.id === voice)?.name ?? "";
				const targetLangLabel = dubLanguage(heard.language)?.name ?? heard.language;

				if (lipsyncOn) {
					if (lipUsd > 0) {
						const description = [
							t("Dub into {lang} with {model}.", { lang: targetLangLabel, model: ttsModel.title }),
							t("Lipsync with {model}, about {s} s of video: up to {usd}", {
								model: lipModel.title,
								s: speechSeconds.toFixed(1),
								usd: usd(lipUsd),
							}),
							t("Save to Media library"),
						].join(" · ");
						const approval = await approveSpend(t("Video translator"), lipUsd, words, backend, { description });
						if (approval?.usd == null || approval.usd < lipUsd) return;
					}
					pending.signal.throwIfAborted();
					if (currentIntent.current !== intent || editor.project.getActiveOrNull()?.metadata.id !== projectId) return;

					let targetAsset: MediaAsset;
					if (resolved.kind === "media") {
						if (!resolved.asset.file) throw new Error(t("This file is not available any more. Import it again."));
						targetAsset = resolved.asset;
					} else {
						setMediaDubStage(t("Importing source to Media…"));
						targetAsset = await importToMedia(editor, resolved.file, projectId, "source");
						pending.signal.throwIfAborted();
						if (currentIntent.current !== intent || editor.project.getActiveOrNull()?.metadata.id !== projectId) return;
					}

					useStudioStore.getState().patch(projectId, { model: lipModel.id });
					const made = await lipsyncMediaClip(
						targetAsset,
						{
							text: words,
							speaker: voice,
							lang: heard.language,
							...(lipUsd > 0 ? { maxUsd: lipUsd } : {}),
						},
						(s) => setMediaDubStage(t(s)),
					);
					if (editor.project.getActiveOrNull()?.metadata.id !== projectId) return;
					const meta = [lipModel.title, targetLangLabel, voiceTitle].filter(Boolean);
					setMediaTakes((prev) => [{ asset: made, meta }, ...prev.filter((item) => item.asset.id !== made.id)]);
					toast.success(t("{name} added to Media", { name: made.name }));
				} else {
					setMediaDubStage(t("Voicing the words"));
					let madeVoice: MediaAsset | undefined;
					const ok = await generate(
						"voice",
						{ model: ttsModel.id, text: words, speaker: voice, lang: heard.language },
						{
							meta: [ttsModel.title, targetLangLabel, voiceTitle].filter(Boolean),
							toMedia: (asset) => {
								madeVoice = asset;
							},
						},
					);
					if (!ok) return;
					if (madeVoice && editor.project.getActiveOrNull()?.metadata.id === projectId) {
						const voiceResult = madeVoice;
						const meta = [ttsModel.title, targetLangLabel, voiceTitle].filter(Boolean);
						setMediaTakes((prev) => [
							{ asset: voiceResult, meta },
							...prev.filter((item) => item.asset.id !== voiceResult.id),
						]);
						toast.success(t("{name} added to Media", { name: voiceResult.name }));
					}
				}
				return;
			}

			// ROUTE A: Timeline clip — exact timeline preflight, spend confirmation, stale-clip guard, and timeline apply.
			const timelineClip = resolved.clip;
			const startedClipKey = clipIdentity(timelineClip);
			const quoted = await preflight(editor, projectId, pending.signal, timelineClip.elementId, {
				modelId: lipModel.id,
				voice: { modelId: ttsModel.id, voiceId: voice, chars, text: words, language: heard.language },
				voiceOnly: !lipsyncOn,
				estimateSeconds: speechSeconds,
				fit: draft?.fit ?? "trim",
			});
			pending.signal.throwIfAborted();
			if (quoted?.blocking) throw new Error(quoted.blocking);
			const account = quoted?.voiceAccount;
			const voiceCap = quoted?.voiceUsd;
			const lipCap = lipsyncOn ? quoted?.usd : 0;
			if (!account || quoted?.voiceEstimated || voiceCap == null || !Number.isFinite(voiceCap) || voiceCap < 0) {
				throw new Error(t("Could not verify the voice price for this account."));
			}
			if (lipCap == null || !Number.isFinite(lipCap) || lipCap < 0 || (lipsyncOn && quoted?.lipsyncAccount !== account)) {
				throw new Error(t("Could not verify the lipsync price for this account."));
			}
			const ceiling = voiceCap + lipCap;
			if (ceiling > 0) {
				const description = [
					t("Dub into {lang} with {model}.", {
						lang: dubLanguage(heard.language)?.name ?? heard.language,
						model: ttsModel.title,
					}),
					lipsyncOn
						? t("Lipsync with {model}, about {s} s of video: up to {usd}", {
								model: lipModel.title,
								s: (quoted?.seconds ?? speechSeconds).toFixed(1),
								usd: usd(lipCap),
							})
						: "",
					t(LANDS[lands]),
				]
					.filter(Boolean)
					.join(" · ");
				const approval = await approveSpend(t("Video translator"), ceiling, words, backend, {
					scope: { backend, account },
					description,
				});
				if (approval?.usd == null || approval.usd < ceiling) return;
			}
			pending.signal.throwIfAborted();
			if (currentIntent.current !== intent || editor.project.getActiveOrNull()?.metadata.id !== projectId) return;
			dubPending.current = null;
			// The approved translation, voice and model belong to the clip this press started on.
			patch(key, { source: "clip", voice });
			applyDubText(key, { ...heard, text: words });
			const run = await voiceover(editor, projectId, undefined, {
				clipId: timelineClip.elementId,
				modelId: ttsModel.id,
				voiceId: voice,
				maxUsd: voiceCap,
				expectedAccount: account,
			});
			const after = useStudioStore.getState();
			if (run?.error) throw new Error(run.error);
			if (!run?.done || after.draft(key).speech?.text !== words || editor.project.getActiveOrNull()?.metadata.id !== projectId) {
				return;
			}
			if (clipIdentity(clipById(editor, timelineClip.elementId)) !== startedClipKey) return;
			// Never more than the lipsync sum confirmed (above it the run is refused and says the real sum).
			if (lipsyncOn) {
				await lipsync(editor, projectId, undefined, {
					clipId: timelineClip.elementId,
					modelId: lipModel.id,
					maxUsd: lipCap,
					expectedAccount: account,
				});
			} else {
				voiceOnly(editor, projectId, timelineClip.elementId);
			}
			const lip = useStudioStore.getState().clipRuns[`lipsync|${key}`];
			if (lipsyncOn && lip?.error) throw new Error(lip.error);
		} catch (e) {
			const err = e as Error;
			if (err.name !== "AbortError") setError(err.message.split("\n\nDetails:")[0]);
		} finally {
			if (dubPending.current === pending) dubPending.current = null;
			setMediaDubStage(null);
			setDubbing(false);
		}
	};

	const target = dubLanguage(language);
	const running = isRunning(lipRun) ? lipRun : isRunning(voiceRun) ? voiceRun : undefined;
	const service = ttsModel.api === "wavespeed" ? "WaveSpeed" : "Modal";
	const hasVoiceKey = useApiKey("tts");
	const previewUrl = canonicalUrl || (fallback?.file === fallbackFile ? fallback.url : null);
	const languageChanged = !!heard && heard.language !== language;
	const step1Done = !!resolved && (!!heard || !!stage);
	const step2Done = !!heard && !languageChanged && !!text.trim();
	const step3Active = readyToDub || !!running || dubbing || !!mediaDubStage;
	const translateDisabledReason = !resolved && !busy ? t("Select a clip with speech") : "";
	const dubDisabledReason =
		!busy && heard && !readyToDub
			? languageChanged
				? t("Target language changed — click Translate again to update the script")
				: !text.trim()
					? t("What should the voice say?")
					: !resolved
						? t("Select a clip with speech")
						: ""
			: "";
	const pricePulse = useChangePulse(heard ? `${language}|${lipsyncOn ? 1 : 0}|${ttsModel.id}|${totalUsd.toFixed(4)}` : "");
	const destinationLabel = isMediaRoute ? t("Save to Media library") : t(LANDS[lands]);

	// Truthful resultsState driven by real active runs & completed dub results — NEVER GenStage.takeCount!
	const timelineDoneAsset = useMemo(() => {
		const id = lipRun?.done ? lipRun.result?.assetId : undefined;
		return id ? assets.find((a) => a.id === id) : undefined;
	}, [assets, lipRun?.done, lipRun?.result?.assetId]);
	const hasResults = Boolean(running || mediaDubStage || mediaTakes.length > 0 || timelineDoneAsset);
	const resultsCount = mediaTakes.length + (timelineDoneAsset ? 1 : 0) + (running || mediaDubStage ? 1 : 0);

	const steps = [
		{ id: 1, label: "1. Clip & language", done: step1Done, active: !step1Done },
		{ id: 2, label: "2. Review translation", done: step2Done, active: !!stage || (!!heard && !step2Done) },
		{ id: 3, label: "3. Voice & dub", done: false, active: step3Active },
	] as const;

	return (
		<ToolLayout
			composerMode="unified"
			resultsState={hasResults ? "populated" : "empty"}
			resultsCount={resultsCount}
			attrs={{
				"data-video-translator": "",
				"data-translator-route": resolved?.route ?? "none",
				"data-translator-source-kind": resolved?.kind ?? "none",
				"data-translator-destination": isMediaRoute ? "media" : "timeline",
			}}
			form={
				<div className="flex min-w-0 flex-1 flex-col gap-3 p-3 @[42rem]/composer:p-4" data-translator-workspace>
					{/* Top 3-step studio pipeline bar + active engine status */}
					<div
						className="border-[var(--gz-divider,var(--border))] flex shrink-0 flex-wrap items-center justify-between gap-1.5 border-b pb-2.5"
						data-translator-steps
					>
						<div className="flex min-w-0 flex-wrap items-center gap-1 @[42rem]/composer:gap-1.5">
							{steps.map((step, index) => (
								<div key={step.id} className="flex min-w-0 items-center gap-1 @[42rem]/composer:gap-1.5">
									<span
										data-translator-step={step.id}
										data-step-state={step.done ? "done" : step.active ? "active" : "idle"}
										className={cn(
											"inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium transition-colors @[42rem]/composer:text-[11px]",
											step.done
												? "border-[var(--gz-ok-border)] bg-[var(--gz-ok-soft)] text-constructive"
												: step.active
													? "border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)] text-[var(--gz-ai)]"
													: "border-border/70 bg-background/60 text-muted-foreground",
										)}
									>
										{step.done && <HugeiconsIcon icon={CheckmarkCircle02Icon} className="size-3 shrink-0" />}
										<span className="truncate">{t(step.label)}</span>
									</span>
									{index < steps.length - 1 && (
										<HugeiconsIcon
											icon={ArrowRight01Icon}
											className="text-muted-foreground/50 hidden size-3 shrink-0 @[30rem]/composer:inline"
										/>
									)}
								</div>
							))}
						</div>
						<button
							type="button"
							onClick={openFalSettings}
							data-studio-engine={service.toLowerCase()}
							title={t("AI service settings")}
							className={cn(
								"focus-visible:ring-ring inline-flex h-6 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-2 text-[11px] font-medium outline-none transition-colors focus-visible:ring-2",
								hasVoiceKey === false
									? "border-[var(--gz-warn-border)] bg-[var(--gz-warn-soft)] text-caution hover:brightness-105"
									: service === "WaveSpeed"
										? "border-[var(--gz-ok-border)] bg-[var(--gz-ok-soft)] text-constructive hover:brightness-105"
										: "border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)] text-[var(--gz-ai)] hover:brightness-105",
							)}
						>
							<span
								className={cn(
									"size-1.5 shrink-0 rounded-full",
									hasVoiceKey === false ? "bg-caution" : service === "WaveSpeed" ? "bg-constructive" : "bg-[var(--gz-ai)]",
								)}
							/>
							<span>{hasVoiceKey === false ? t("Connect AI") : service}</span>
						</button>
					</div>

					{/* Responsive 1-col (<42rem) → 2-zone composer (>=42rem): uses the window cleanly with zero dead void */}
					<div className="grid min-w-0 flex-1 grid-cols-1 items-start gap-3 @[42rem]/composer:grid-cols-[minmax(16rem,0.92fr)_minmax(20rem,1.08fr)] @[42rem]/composer:gap-4">
						{/* Zone 1: Unified `+` Source Video Chip, Interactive Video Preview & Language */}
						<section className="flex min-w-0 flex-col gap-3" data-translator-source aria-label={t("Source clip")}>
							<div
								className="border-[var(--gz-panel-edge,var(--border))] bg-card/75 flex min-w-0 flex-col gap-2.5 rounded-xl border p-2.5"
								data-translator-clip
							>
								<div className="flex min-w-0 items-center justify-between gap-2">
									<span className="text-muted-foreground flex min-w-0 items-center gap-1.5 text-[11px] font-semibold">
										<HugeiconsIcon icon={Film01Icon} className="size-3.5 shrink-0 text-[var(--gz-ai)]" />
										<span className="truncate">{t("Source video")}</span>
									</span>
									{resolved && (
										<span
											className={cn(
												"shrink-0 rounded-full border px-2 py-px text-[10px] font-medium",
												isMediaRoute
													? "border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)] text-[var(--gz-ai)]"
													: "border-border/70 bg-[var(--gz-well,var(--accent))] text-muted-foreground",
											)}
											data-translator-source-badge={resolved.kind}
										>
											{resolved.kind === "clip"
												? t("Timeline")
												: resolved.kind === "media"
													? t("Media pool")
													: t("File")}
										</span>
									)}
								</div>

								<AttachmentComposer
									roles={TRANSLATOR_ROLES}
									items={attachmentItems}
									onChange={handleSourceAttachmentsChange}
									disabled={busy}
								/>

								{resolved ? (
									previewUrl ? (
										<div className="border-border/60 overflow-hidden rounded-lg border">
											<TranslatorClipPreview
												url={previewUrl}
												poster={resolved.poster}
												start={resolved.start}
												length={resolved.durationSec}
											/>
										</div>
									) : (
										<div className="bg-[var(--gz-well,var(--accent))] flex h-24 items-center justify-center rounded-lg border border-border/50">
											<span className="grid size-9 place-items-center rounded-xl border border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)] text-[var(--gz-ai)]">
												<HugeiconsIcon icon={Film01Icon} className="size-4" />
											</span>
										</div>
									)
								) : (
									<p className="text-muted-foreground text-[11px] leading-relaxed" data-gz-empty>
										{t("Pick a video from Timeline, Media pool, or computer to preview & translate its speech")}
									</p>
								)}
							</div>

							{/* Language target & Translate CTA */}
							<div className="border-[var(--gz-panel-edge,var(--border))] bg-card/75 flex min-w-0 flex-col gap-2.5 rounded-xl border p-3">
								<div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
									<span className="text-muted-foreground flex items-center gap-1.5 text-[11px] font-medium">
										<HugeiconsIcon icon={Globe02Icon} className="size-3.5 shrink-0 text-[var(--gz-ai)]" />
										<span>{t("Source language")}:</span>
									</span>
									<span className="bg-[var(--gz-well,var(--accent))] text-foreground border-border/70 inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium">
										{t("Auto-detect")}
									</span>
								</div>
								<div className="flex min-w-0 flex-col gap-1">
									<span className="text-muted-foreground text-[11px] font-medium">{t("Translate into")}</span>
									<Select value={language} onValueChange={pick} disabled={busy}>
										<SelectTrigger aria-label={t("Language")} className="h-9 w-full min-w-0 rounded-lg text-xs" data-translator-language>
											<SelectValue>{target ? t(target.name) : undefined}</SelectValue>
										</SelectTrigger>
										<SelectContent>
											{LANGUAGES.map((l) => (
												<SelectItem key={l.code} value={l.code} className="text-xs">
													{t(l.name)}
												</SelectItem>
											))}
										</SelectContent>
									</Select>
								</div>
								<Button
									size="sm"
									variant={heard ? "outline" : "default"}
									className="h-9 w-full gap-1.5 rounded-lg font-medium shadow-xs"
									disabled={!resolved || busy}
									title={translateDisabledReason || undefined}
									aria-describedby={translateDisabledReason ? "translator-run-reason" : undefined}
									onClick={() => void translate()}
									data-translator-run
								>
									{stage ? <Spinner className="size-3.5" /> : <HugeiconsIcon icon={TranslateIcon} className="size-4" />}
									{heard ? t("Translate again") : t("Translate")}
								</Button>
								{translateDisabledReason && (
									<p id="translator-run-reason" className="text-muted-foreground text-[11px] leading-snug" data-cta-disabled-reason="translator">
										{translateDisabledReason}
									</p>
								)}
								{languageChanged && !stage && (
									<p className="rounded-lg border border-[var(--gz-warn-border)] bg-[var(--gz-warn-soft)] px-2.5 py-2 text-[11px] leading-snug text-caution">
										{t("Target language changed — click Translate again to update the script")}
									</p>
								)}
								{stage && (
									<div className="border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)] flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-xs">
										<span className="text-foreground min-w-0 truncate" data-translator-stage>
											{stage}
										</span>
										<Button size="sm" variant="ghost" className="h-7 shrink-0 px-2 text-xs" onClick={() => abort.current?.abort()}>
											{t("Cancel")}
										</Button>
									</div>
								)}
								{!heard && error && (
									<p
										ref={errorRef}
										role="alert"
										className="scrollbar-thin text-destructive border-[var(--gz-err-border)] bg-[var(--gz-err-soft)] max-h-24 overflow-y-auto rounded-lg border px-2.5 py-2 text-xs whitespace-pre-wrap"
										data-translator-error
									>
										{error}
									</p>
								)}
							</div>
						</section>

						{/* Zone 2: Dubbing setup (pre-translation) OR Editable translation + Voice & Lipsync studio */}
						<section className="flex min-w-0 flex-col gap-3" data-translator-studio aria-label={t("Translation")}>
							{!heard ? (
								<div
									className="border-[var(--gz-panel-edge,var(--border))] bg-card/65 flex min-w-0 flex-col gap-3 rounded-xl border p-3.5"
									data-translator-setup-preview
								>
									<div className="flex items-center justify-between gap-2">
										<span className="text-foreground text-xs font-semibold">{t("Active dubbing setup")}</span>
										<button
											type="button"
											onClick={openFalSettings}
											className="text-muted-foreground hover:text-foreground inline-flex cursor-pointer items-center gap-1 text-[11px] transition-colors"
										>
											<HugeiconsIcon icon={Settings01Icon} className="size-3.5" />
											<span>{t("Settings")}</span>
										</button>
									</div>
									<dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-xs">
										<dt className="text-muted-foreground">{t("Service")}</dt>
										<dd className="text-foreground truncate text-right font-medium">{service}</dd>
										<dt className="text-muted-foreground">{t("Voice model")}</dt>
										<dd className="text-foreground truncate text-right font-medium" data-no-translate>
											{ttsModel.title}
										</dd>
										<dt className="text-muted-foreground">{t("Dubbing mode")}</dt>
										<dd className="text-foreground truncate text-right font-medium">
											{lipsyncOn ? t("Lipsync + voice") : t("Voice track only")}
										</dd>
										{lipsyncOn && (
											<>
												<dt className="text-muted-foreground">{t("Lipsync model")}</dt>
												<dd className="text-foreground truncate text-right font-medium" data-no-translate>
													{lipModel.title}
												</dd>
											</>
										)}
										<dt className="text-muted-foreground">{t("Output")}</dt>
										<dd className="text-foreground truncate text-right font-medium" data-translator-output-label>
											{destinationLabel}
										</dd>
									</dl>
									<p className="text-muted-foreground border-[var(--gz-divider,var(--border))] border-t pt-2.5 text-[11px] leading-relaxed">
										{t("Transcribes the clip's speech locally on this Mac")} · {t("Review and refine every line before voicing")}
									</p>
								</div>
							) : (
								<>
									{/* Original speech */}
									<div className="border-border/75 bg-[var(--gz-well,var(--accent))] flex min-w-0 flex-col gap-1 rounded-xl border p-3">
										<span className="text-muted-foreground text-[11px] font-medium">{t("Original speech")}</span>
										<div className="text-muted-foreground text-xs leading-relaxed" data-translator-original>
											{t("Heard")}: {heard.original}
										</div>
									</div>

									{/* Editable translation */}
									<div className="border-[var(--gz-input-border,var(--border))] bg-[var(--gz-well,var(--card))] focus-within:border-[var(--gz-ai)] focus-within:ring-[var(--gz-ai-soft)] flex min-w-0 flex-col gap-2 rounded-xl border p-3 transition-colors focus-within:ring-2">
										<div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
											<div className="flex min-w-0 items-center gap-1.5">
												<span className="text-foreground text-xs font-semibold">{t("Translation")}</span>
												{target && (
													<span className="rounded-full border border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)] px-2 py-0.5 text-[10px] font-medium text-[var(--gz-ai)]">
														{target.name}
													</span>
												)}
											</div>
											<span className="text-muted-foreground text-[11px] tabular-nums">
												{chars ? `${t("{n} characters", { n: chars })} · ≈ ${fmt(speechSeconds)}` : ""}
											</span>
										</div>
										<Textarea
											value={text}
											onChange={(e) => setText(e.target.value)}
											className="field-sizing-content min-h-24 max-h-60 w-full shrink-0 resize-none border-0 bg-transparent p-0 text-sm leading-relaxed shadow-none focus-visible:ring-0"
											aria-label={t("Translation (you can correct it)")}
											data-translator-text
										/>
									</div>

									{/* Lipsync & timeline replace options */}
									<div className="border-[var(--gz-panel-edge,var(--border))] bg-card/75 flex min-w-0 flex-col gap-2 rounded-xl border p-3">
										<label
											htmlFor="translator-lipsync"
											className={cn(
												"flex cursor-pointer items-start gap-2.5 rounded-lg border p-2.5 text-xs transition-colors",
												lipsyncOn
													? "border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)]"
													: "border-border/70 bg-background/50 hover:bg-accent/40",
											)}
										>
											<Checkbox
												id="translator-lipsync"
												checked={lipsyncOn}
												onCheckedChange={(v) => patch(key, { audioOnly: v !== true })}
												data-translator-lipsync
												className="mt-0.5"
											/>
											<span className="flex min-w-0 flex-1 flex-col gap-0.5">
												<span className="flex min-w-0 flex-wrap items-center gap-1.5">
													<HugeiconsIcon icon={Mic01Icon} className="size-3.5 shrink-0 text-[var(--gz-ai)]" />
													<span className="text-foreground font-medium">{t("Lipsync")}</span>
													{lipsyncOn && (
														<span
															className="rounded-full border border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--gz-ai)]"
															data-no-translate
														>
															{lipModel.title}
														</span>
													)}
												</span>
												<span className="text-muted-foreground text-[11px] leading-snug">
													{t("Sync mouth movement to the translated speech")}
												</span>
											</span>
										</label>
										{!lipsyncOn && !isMediaRoute && (
											<label
												htmlFor="translator-replace"
												className="border-border/70 bg-background/50 hover:bg-accent/40 flex cursor-pointer items-start gap-2.5 rounded-lg border p-2.5 text-xs transition-colors"
											>
												<Checkbox
													id="translator-replace"
													checked={replaceSpeech}
													onCheckedChange={(v) => patch(key, { muteOriginal: v === true })}
													className="mt-0.5"
												/>
												<span className="flex min-w-0 flex-1 flex-col gap-0.5">
													<span className="text-foreground font-medium">{t("Replace the original speech")}</span>
													<span className="text-muted-foreground text-[11px] leading-snug">
														{t("Mute the clip's original audio track")}
													</span>
												</span>
											</label>
										)}
										{isMediaRoute && (
											<div
												className="border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)]/60 flex items-center gap-2 rounded-lg border px-2.5 py-2 text-[11px] text-foreground"
												data-translator-media-destination
											>
												<HugeiconsIcon icon={Folder01Icon} className="size-3.5 shrink-0 text-[var(--gz-ai)]" />
												<span className="min-w-0 flex-1 leading-snug">
													{t("Save to Media library")} · {t("Timeline stays untouched")}
												</span>
											</div>
										)}
									</div>

									{/* Voice model & shared read-only VoicePicker */}
									<div className="border-[var(--gz-panel-edge,var(--border))] bg-card/75 flex min-w-0 flex-col gap-2.5 rounded-xl border p-3">
										<div className="flex items-center justify-between gap-2">
											<span className="text-foreground flex items-center gap-1.5 text-xs font-semibold">
												<HugeiconsIcon icon={VoiceIcon} className="size-3.5 shrink-0 text-[var(--gz-ai)]" />
												<span>{t("Voice")}</span>
											</span>
											<span className="text-muted-foreground text-[11px]">{service}</span>
										</div>
										<VoiceModelSelect className="w-full" />
										<VoicePicker
											label="translator"
											cards={cards}
											value={voice}
											onPick={setVoice}
											onAdd={canAdd ? () => setAdding(true) : undefined}
										/>
										<AddVoiceDialog open={adding} onOpenChange={setAdding} onAdded={setVoice} />
									</div>
								</>
							)}
						</section>
					</div>
				</div>
			}
			results={
				<div className="flex flex-col gap-2.5 p-3 empty:hidden" data-translator-results>
					{running && (
						<div className="border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)] rounded-xl border p-2.5">
							<RunProgress
								run={running}
								part={lipsyncOn ? (running === lipRun ? { from: 0.3, span: 0.7 } : { from: 0, span: 0.3 }) : undefined}
							/>
						</div>
					)}
					{mediaDubStage && (
						<div
							className="border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)] flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs text-foreground"
							data-translator-media-stage
						>
							<span className="flex min-w-0 items-center gap-2">
								<Spinner className="size-3.5 shrink-0" />
								<span className="min-w-0 flex-1 truncate">{mediaDubStage}</span>
							</span>
							<Button
								size="sm"
								variant="ghost"
								className="h-7 shrink-0 px-2 text-xs"
								onClick={() => {
									dubPending.current?.abort();
									cancelGenerate("voice");
								}}
							>
								{t("Cancel")}
							</Button>
						</div>
					)}
					{timelineDoneAsset && (
						<TranslatorMediaTake
							made={timelineDoneAsset}
							meta={[lipModel.title, target ? t(target.name) : ""].filter(Boolean)}
							onReveal={() => useAssetsPanelStore.getState().requestRevealMedia(timelineDoneAsset.id)}
							onRemove={() => useStudioStore.getState().setRun("lipsync", undefined, key)}
						/>
					)}
					{mediaTakes.length > 0 && (
						<GenList kind={mediaTakes[0].asset.type === "audio" ? "audio" : "video"}>
							{mediaTakes.map(({ asset, meta }) => (
								<TranslatorMediaTake
									key={asset.id}
									made={asset}
									meta={meta}
									onReveal={() => useAssetsPanelStore.getState().requestRevealMedia(asset.id)}
									onRemove={() => setMediaTakes((prev) => prev.filter((item) => item.asset.id !== asset.id))}
								/>
							))}
						</GenList>
					)}
				</div>
			}
			foot={
				heard || running || mediaDubStage ? (
					<div
						className="bg-card/95 border-[var(--gz-divider,var(--border))] flex flex-col gap-2 border-t px-3 py-2.5 backdrop-blur-xs"
						data-translator-footer
					>
						{running && (
							<RunProgress
								run={running}
								part={lipsyncOn ? (running === lipRun ? { from: 0.3, span: 0.7 } : { from: 0, span: 0.3 }) : undefined}
							/>
						)}
						{mediaDubStage && (
							<div className="text-[var(--gz-ai)] flex items-center justify-between gap-2 text-xs font-medium">
								<span className="flex min-w-0 items-center gap-2">
									<Spinner className="size-3.5 shrink-0" />
									<span className="truncate">{mediaDubStage}</span>
								</span>
								<Button
									size="sm"
									variant="ghost"
									className="h-7 shrink-0 px-2 text-xs"
									onClick={() => {
										dubPending.current?.abort();
										cancelGenerate("voice");
									}}
								>
									{t("Cancel")}
								</Button>
							</div>
						)}
						{heard && error && (
							<p
								ref={errorRef}
								role="alert"
								className="scrollbar-thin text-destructive border-[var(--gz-err-border)] bg-[var(--gz-err-soft)] max-h-24 overflow-y-auto rounded-lg border px-2.5 py-2 text-xs whitespace-pre-wrap"
								data-translator-error
							>
								{error}
							</p>
						)}
						{heard && (
							<>
								<span className="text-muted-foreground text-[11px] leading-snug" data-translator-lands>
									{destinationLabel}
								</span>
								{dubDisabledReason && (
									<p id="translator-dub-reason" className="text-muted-foreground text-[11px] leading-snug" data-cta-disabled-reason="dub">
										{dubDisabledReason}
									</p>
								)}
								<Button
									size="sm"
									className="h-auto min-h-9 w-full justify-between gap-2 rounded-lg px-3 py-2 whitespace-normal font-medium shadow-xs"
									disabled={!readyToDub}
									title={dubDisabledReason || undefined}
									aria-describedby={dubDisabledReason ? "translator-dub-reason" : undefined}
									onClick={() => void dub()}
									data-translator-dub
								>
									<span className="flex items-center gap-1.5">
										{(dubbing || !!mediaDubStage) && <Spinner className="size-3.5" />}
										{t("Dub into {lang}", { lang: target ? t(target.name) : t("the language") })}
									</span>
									<span
										key={pricePulse}
										className={cn(
											"shrink-0 rounded-md bg-black/15 px-1.5 py-0.5 text-[11px] tabular-nums dark:bg-black/25",
											pricePulse > 0 && "gz-value-pulse",
										)}
										data-translator-price={totalUsd.toFixed(4)}
									>
										{t("from {price}", { price: usd(totalUsd) })}
									</span>
								</Button>
							</>
						)}
					</div>
				) : undefined
			}
		/>
	);
}

/** Interactive preview of the clip's selected range, keeping its aspect ratio in both portrait and landscape. */
function TranslatorClipPreview({
	url,
	poster,
	start,
	length,
}: {
	url: string;
	poster?: string;
	start: number;
	length: number;
}) {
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
			if (length > 0 && (v.currentTime < start || v.currentTime >= start + length - 0.05)) v.currentTime = start;
			void v.play().catch(() => {});
		} else {
			v.pause();
		}
	};

	return (
		<div className="relative flex w-full items-center justify-center overflow-hidden bg-black/90">
			{/* biome-ignore lint/a11y/useMediaCaption: clip preview */}
			<video
				ref={video}
				src={url}
				poster={poster}
				playsInline
				preload="metadata"
				data-translator-video
				className="max-h-48 w-full cursor-pointer object-contain @[42rem]/composer:max-h-60"
				onClick={toggle}
				onPlay={() => setPlaying(true)}
				onPause={() => setPlaying(false)}
				onTimeUpdate={(e) => {
					const v = e.currentTarget;
					if (length > 0 && v.currentTime >= start + length) {
						v.pause();
						v.currentTime = start;
					}
				}}
			/>
			<div className="pointer-events-none absolute right-2 bottom-2 left-2 flex items-center justify-between">
				<button
					type="button"
					aria-label={t(playing ? "Pause the clip" : "Play the clip")}
					className="bg-background/90 text-foreground border-border/80 focus-visible:ring-ring pointer-events-auto flex size-7 cursor-pointer items-center justify-center rounded-full border shadow-xs backdrop-blur-xs outline-none transition-transform hover:scale-105 focus-visible:ring-2"
					onClick={toggle}
				>
					<HugeiconsIcon icon={playing ? PauseIcon : PlayIcon} className="size-3.5" />
				</button>
			</div>
		</div>
	);
}
