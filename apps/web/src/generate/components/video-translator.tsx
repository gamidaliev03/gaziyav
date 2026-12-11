"use client";

// AI avatar → Video translator, as in CapCut: the selected clip's speech is heard on this Mac (Whisper) and translated
// by Gaziyav AI; the translation can be corrected; then it is spoken in a voice of the picked voice model (a ready one,
// or one added for it — nothing is cloned here) and — with Lipsync on — the lips follow the new words, otherwise the new
// voice goes under the clip.
// The result lands where the confirm says (the clip's own tool: the Lipsync window's «Where» for the lips, under the clip
// for a voice only), as one ⌘Z. The Lipsync panel's own pipeline (assist/dub.ts, studio/client/actions.ts).
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight01Icon, CheckmarkCircle02Icon, Film01Icon, Globe02Icon, Mic01Icon, PauseIcon, PlayIcon, Settings01Icon, SparklesIcon, TranslateIcon, VoiceIcon } from "@hugeicons/core-free-icons";
import { applyDubText, type DubText, translateClipSpeech } from "@/assist/dub";
import { DUB_LANGUAGES, dubLanguage } from "@/assist/languages";
import { approveSpend } from "@/cloud/spend";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { HugeiconsIcon } from "@/components/ui/icon";
import { VoiceModelSelect } from "@/fal/components/voice-model-select";
import { openFalSettings, unitPrice, useApiKey, useChoice, useFal } from "@/fal/client";
import { falModel, price, usd } from "@/fal/models";
import { speechUsd } from "@/wavespeed/voice-platforms";
import { estimateSpeechSeconds, LIPSYNC_TAIL_SECONDS } from "@/studio/shared/models";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/utils/ui";
import { useDraft } from "../run";
import { useEditor } from "@/editor/use-editor";
import { useT } from "@/i18n";
import { chosenModel, lipsync, preflight, refreshServer, voiceOnly, voiceover } from "@/studio/client/actions";
import { clipById, type ClipRef, currentClip, selectedVideoId } from "@/studio/client/editor-bridge";
import { draftKey, isRunning, placeOf, resolveKey, useStudioStore } from "@/studio/client/studio-store";
import { RunProgress } from "@/studio/components/run-status";
import { AddVoiceDialog, useSavedVoices } from "./my-voices";
import { myCards, useVoiceLang, type VoiceCard, VoicePicker } from "./voice-picker";
import { useCanAddVoice, useLibraryCards, useVoiceFitsModel } from "../service-voices";
import { useChangePulse } from "./value-pulse";
import styles from "./tool-layout.module.css";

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
const lipsyncOnNow = (draft: { audioOnly?: boolean } | undefined) => !draft?.audioOnly;
const clipIdentity = (clip: ClipRef | null) => clip ? JSON.stringify([clip.elementId, clip.asset.id, clip.start, clip.at, clip.length]) : "";

export function VideoTranslator() {
	const t = useT();
	const editor = useEditor();
	const projectId = useEditor((e) => e.project.getActiveOrNull()?.metadata.id ?? "");
	const clipKey = useEditor((e) => clipIdentity(currentClip(e)));
	const selectedVideo = useEditor((e) => selectedVideoId(e) ?? "");
	const clip = useMemo(() => (clipKey ? currentClip(editor) : null), [clipKey, editor]);
	const key = clip ? draftKey(projectId, clip.elementId) : projectId;
	const voiceRun = useStudioStore((s) => s.clipRuns[`voiceover|${key}`]);
	const lipRun = useStudioStore((s) => s.clipRuns[`lipsync|${key}`]);
	const draft = useStudioStore((s) => s.drafts[resolveKey(s, key)]);
	const { patch, pin } = useStudioStore.getState();

	const [language, setLanguage] = useDraft("translator.language", savedLanguage());
	const [stage, setStage] = useState<string | null>(null);
	const [error, setError] = useState<string | null>(null);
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
	// Prefer the asset's canonical URL; only allocate a fallback object URL inside useEffect (StrictMode-safe)
	// keyed on the File reference so timeline moves/trims never revoke or tear down active playback.
	const fallbackFile = !clip?.asset.url ? (clip?.asset.file ?? null) : null;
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
	// one picker everywhere: the voices he added for this model, then the model's own (as Voice-over)
	const library = useLibraryCards(lang.ui);
	const cards = useMemo<VoiceCard[]>(
		() => [...myCards(saved), ...library],
		[library, saved],
	);
	// the voice follows the voice model: one of its platform stays, any other is the model's first ready voice
	const voice = useVoiceFitsModel(picked, setVoice);
	const [dubbing, setDubbing] = useState(false);
	const dubPending = useRef<AbortController | null>(null);
	// The price before anything is spent (check-ai D2, 06.11: the dub ran for ≈ $0.20 with no price and no question): the
	// voice on the picked voice model, and the lipsync of as much video as the new speech lasts (plus the tail after the
	// last word), on the model picked in the Lipsync window. Nothing is cloned, so there is no clone sum.
	useFal((s) => s.status?.choices);
	const ttsModel = useChoice("tts");
	const chars = Array.from(text.trim()).length;
	const speechSeconds = chars ? estimateSpeechSeconds(chars, useStudioStore.getState().server?.settings.speechSpeed ?? 1) : (clip?.length ?? 0);
	const lipModel = chosenModel(key, speechSeconds);
	const lipCatalog = falModel(lipModel.id);
	const billSeconds = Math.min(lipCatalog?.maxSeconds ?? Number.POSITIVE_INFINITY, Math.max(1, speechSeconds + LIPSYNC_TAIL_SECONDS));
	const voiceUsd = chars ? speechUsd(ttsModel, chars, unitPrice(ttsModel)) : 0;
	const lipUsd = lipsyncOnNow(draft) && lipCatalog ? price(lipCatalog, billSeconds, unitPrice(lipCatalog)) : 0;
	const totalUsd = voiceUsd + lipUsd;
	const abort = useRef<AbortController | null>(null);
	const lipsyncOn = !draft?.audioOnly;
	const replaceSpeech = draft?.muteOriginal ?? true;
	const busy = !!stage || dubbing || isRunning(voiceRun) || isRunning(lipRun);
	const readyToDub = !!heard && heard.language === language && !!clip && !!text.trim() && !busy;
	const lands: keyof typeof LANDS = lipsyncOn
		? placeOf(useStudioStore.getState().draft(key), editor.command.isRippleEnabled)
		: "under";
	const intent = JSON.stringify([key, clipKey, ttsModel.id, voice, text, language, lipsyncOn, lipModel.id, draft?.fit, lands]);
	const currentIntent = useRef(intent);
	currentIntent.current = intent;
	useEffect(() => () => dubPending.current?.abort(), [intent]);

	useEffect(() => {
		void refreshServer();
	}, []);
	// The clip picked on the timeline stays the one to translate after the selection is cleared (as in Lipsync).
	useEffect(() => {
		if (projectId && selectedVideo) pin(projectId, selectedVideo);
	}, [projectId, selectedVideo, pin]);
	// Another clip: its own translation (the clip it belongs to is kept with it: the panel and the tool's own window
	// share it, so drawing the form again in the other place keeps what was heard and corrected).
	const [forClip, setForClip] = useDraft("translator.clip", "");
	// biome-ignore lint/correctness/useExhaustiveDependencies: reset when the clip changes
	useEffect(() => {
		if (clipKey === forClip) return;
		setForClip(clipKey);
		if (clip && forClip === `${clip.elementId}|${clip.asset.id}|${clip.at}|${clip.length}`) return;
		setHeard(null);
		setText("");
		setError(null);
	}, [clipKey]);

	const pick = (v: string) => {
		setLanguage(v);
		try {
			localStorage.setItem(LANG_KEY, v);
		} catch {}
	};

	const translate = async () => {
		if (!clip || busy) return;
		const ctl = new AbortController();
		abort.current = ctl;
		setError(null);
		setStage(t("Hearing the speech"));
		try {
			const r = await translateClipSpeech({
				editor,
				clip,
				language,
				signal: ctl.signal,
				onStage: (s, p) => setStage(`${s}${p != null && p > 0 && p < 1 ? ` ${Math.round(p * 100)}%` : "…"}`),
			});
			if (ctl.signal.aborted) return;
			setHeard(r);
			setText(r.text);
		} catch (e) {
			const err = e as Error;
			setError(err.name === "AbortError" || ctl.signal.aborted ? t("Cancelled") : err.message.split("\n\nDetails:")[0]);
		} finally {
			if (abort.current === ctl) abort.current = null;
			setStage(null);
		}
	};

	const dub = async () => {
		if (!readyToDub || !heard || !clip || dubPending.current) return;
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
			const quoted = await preflight(editor, projectId, pending.signal, clip.elementId, {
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
					t("Dub into {lang} with {model}.", { lang: dubLanguage(heard.language)?.name ?? heard.language, model: ttsModel.title }),
					lipsyncOn ? t("Lipsync with {model}, about {s} s of video: up to {usd}", { model: lipModel.title, s: (quoted?.seconds ?? speechSeconds).toFixed(1), usd: usd(lipCap) }) : "",
					t(LANDS[lands]),
				].filter(Boolean).join(" · ");
				const approval = await approveSpend(t("Video translator"), ceiling, words, backend, { scope: { backend, account }, description });
				if (approval?.usd == null || approval.usd < ceiling) return;
			}
			pending.signal.throwIfAborted();
			if (currentIntent.current !== intent || editor.project.getActiveOrNull()?.metadata.id !== projectId) return;
			dubPending.current = null;
			// The approved translation, voice and model belong to the clip this press started on.
			patch(key, { source: "clip", voice });
			applyDubText(key, { ...heard, text: words });
			const run = await voiceover(editor, projectId, undefined, { clipId: clip.elementId, modelId: ttsModel.id, voiceId: voice, maxUsd: voiceCap, expectedAccount: account });
			const after = useStudioStore.getState();
			if (run?.error) throw new Error(run.error);
			if (!run?.done || after.draft(key).speech?.text !== words || editor.project.getActiveOrNull()?.metadata.id !== projectId) return;
			if (clipIdentity(clipById(editor, clip.elementId)) !== clipKey) return;
			// never more than the lipsync sum confirmed (above it the run is refused and says the real sum)
			if (lipsyncOn) await lipsync(editor, projectId, undefined, { clipId: clip.elementId, modelId: lipModel.id, maxUsd: lipCap, expectedAccount: account });
			else voiceOnly(editor, projectId, clip.elementId);
			const lip = useStudioStore.getState().clipRuns[`lipsync|${key}`];
			if (lipsyncOn && lip?.error) throw new Error(lip.error);
		} catch (e) {
			const err = e as Error;
			if (err.name !== "AbortError") setError(err.message.split("\n\nDetails:")[0]);
		} finally {
			if (dubPending.current === pending) dubPending.current = null;
			setDubbing(false);
		}
	};

	const target = dubLanguage(language);
	const running = isRunning(lipRun) ? lipRun : isRunning(voiceRun) ? voiceRun : undefined;
	const service = ttsModel.api === "wavespeed" ? "WaveSpeed" : "Modal";
	const hasVoiceKey = useApiKey("tts");
	const previewUrl = clip?.asset.url || (fallback?.file === fallbackFile ? fallback.url : null);
	const languageChanged = !!heard && heard.language !== language;
	const step1Done = !!clip && (!!heard || !!stage);
	const step2Done = !!heard && !languageChanged && !!text.trim();
	const step3Active = readyToDub || !!running || dubbing;
	const translateDisabledReason = !clip && !busy ? t("Select a clip with speech") : "";
	const dubDisabledReason = !busy && heard && !readyToDub
		? languageChanged
			? t("Target language changed — click Translate again to update the script")
			: !text.trim()
				? t("What should the voice say?")
				: !clip
					? t("Select a clip with speech")
					: ""
		: "";
	const pricePulse = useChangePulse(heard ? `${language}|${lipsyncOn ? 1 : 0}|${ttsModel.id}|${totalUsd.toFixed(4)}` : "");

	const steps = [
		{ id: 1, label: "1. Clip & language", done: step1Done, active: !step1Done },
		{ id: 2, label: "2. Review translation", done: step2Done, active: !!stage || (!!heard && !step2Done) },
		{ id: 3, label: "3. Voice & dub", done: false, active: step3Active },
	] as const;

	return (
		<div className={cn(styles.translator, "@container/translator")} data-video-translator>
			{/* Top 3-step studio pipeline bar + active engine status */}
			<div className="bg-card/60 border-[var(--gz-divider,var(--border))] flex shrink-0 flex-wrap items-center justify-between gap-1.5 border-b px-2.5 py-1.5 @[45rem]/translator:gap-2 @[45rem]/translator:px-3 @[45rem]/translator:py-2" data-translator-steps>
				<div className="flex min-w-0 flex-wrap items-center gap-1 @[45rem]/translator:gap-1.5">
					{steps.map((step, index) => (
						<div key={step.id} className="flex min-w-0 items-center gap-1 @[45rem]/translator:gap-1.5">
							<span
								data-translator-step={step.id}
								data-step-state={step.done ? "done" : step.active ? "active" : "idle"}
								className={cn(
									"inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[10px] font-medium transition-colors @[45rem]/translator:px-2 @[45rem]/translator:text-[11px]",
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
								<HugeiconsIcon icon={ArrowRight01Icon} className="text-muted-foreground/50 hidden size-3 shrink-0 @[32rem]/translator:inline" />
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
						"focus-visible:ring-ring inline-flex h-5 shrink-0 items-center gap-1.5 rounded-full border px-2 text-[10px] font-medium outline-none transition-colors focus-visible:ring-2 @[45rem]/translator:h-6 @[45rem]/translator:text-[11px]",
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

			{/* Responsive 1-col (< 45rem) → 2-col Studio Split (>= 45rem) workspace */}
			<div className="scrollbar-hidden" data-translator-workspace>
				{/* Left Studio Column: Source Clip Stage + Language & Translate */}
				<section className="bg-card/20 scrollbar-hidden gap-3 p-2.5 @[45rem]/translator:p-4" data-translator-source aria-label={t("Source clip")}>
					{/* Source clip & cinema video preview */}
					<div className="border-[var(--gz-panel-edge,var(--border))] bg-card/80 flex min-w-0 flex-col overflow-hidden rounded-xl border">
						{clip ? (
							<>
								{previewUrl ? (
									<TranslatorClipPreview
										url={previewUrl}
										poster={clip.asset.thumbnailUrl}
										start={clip.start}
										length={clip.length}
									/>
								) : (
									<div className="bg-[var(--gz-well,var(--accent))] flex h-32 items-center justify-center">
										<span className="grid size-10 place-items-center rounded-xl border border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)] text-[var(--gz-ai)]">
											<HugeiconsIcon icon={Film01Icon} className="size-5" />
										</span>
									</div>
								)}
								<div className="border-[var(--gz-divider,var(--border))] flex min-w-0 items-center justify-between gap-2 border-t px-3 py-2 text-xs" data-translator-clip>
									<div className="flex min-w-0 items-center gap-2">
										<span className="grid size-6 shrink-0 place-items-center rounded-md border border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)] text-[var(--gz-ai)]">
											<HugeiconsIcon icon={Film01Icon} className="size-3.5" />
										</span>
										<span className="text-foreground min-w-0 truncate font-medium" data-no-translate title={clip.asset.name}>
											{clip.asset.name}
										</span>
									</div>
									<span className="bg-[var(--gz-well,var(--accent))] text-muted-foreground shrink-0 rounded-md px-1.5 py-0.5 text-[11px] font-medium tabular-nums">
										{fmt(clip.length)}
									</span>
								</div>
							</>
						) : (
							<div className="flex min-h-40 flex-col items-center justify-center gap-2.5 px-4 py-6 text-center @[45rem]/translator:min-h-56" data-translator-clip data-gz-empty>
								<span className="grid size-11 place-items-center rounded-xl border border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)] text-[var(--gz-ai)]">
									<HugeiconsIcon icon={Film01Icon} className="size-5" />
								</span>
								<div className="flex max-w-64 flex-col gap-1">
									<span className="text-foreground text-xs font-semibold">{t("Select a clip with speech")}</span>
									<span className="text-muted-foreground text-[11px] leading-relaxed">
										{t("Select a video clip on the timeline to preview & translate its speech")}
									</span>
								</div>
							</div>
						)}
					</div>

					{/* Language target & Translate CTA */}
					<div className="border-[var(--gz-panel-edge,var(--border))] bg-card/80 flex min-w-0 flex-col gap-3 rounded-xl border p-3">
						<div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
							<span className="text-muted-foreground flex items-center gap-1.5 text-[11px] font-medium">
								<HugeiconsIcon icon={Globe02Icon} className="size-3.5 shrink-0 text-[var(--gz-ai)]" />
								<span>{t("Source language")}:</span>
							</span>
							<span className="bg-[var(--gz-well,var(--accent))] text-foreground border-border/70 inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium">
								{t("Auto-detect")}
							</span>
						</div>
						<div className="flex min-w-0 flex-col gap-1.5">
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
							disabled={!clip || busy}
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
							<p ref={errorRef} role="alert" className="scrollbar-thin text-destructive border-[var(--gz-err-border)] bg-[var(--gz-err-soft)] max-h-24 overflow-y-auto rounded-lg border px-2.5 py-2 text-xs whitespace-pre-wrap" data-translator-error>
								{error}
							</p>
						)}
					</div>
				</section>

				{/* Right Studio Column: Script, Voice & Dubbing Studio */}
				<section data-translator-studio aria-label={t("Translation")}>
					<div className="scrollbar-hidden gap-3 p-2.5 @[45rem]/translator:p-4" data-translator-studio-body>
						{!heard ? (
							<>
								{/* Balanced pre-translation studio guidance — zero empty void */}
								<div className="border-[var(--gz-panel-edge,var(--border))] bg-card/75 flex min-w-0 flex-col gap-3 rounded-xl border p-3.5" data-gz-empty>
									<div className="flex items-center gap-2">
										<span className="grid size-7 shrink-0 place-items-center rounded-lg border border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)] text-[var(--gz-ai)]">
											<HugeiconsIcon icon={SparklesIcon} className="size-4" />
										</span>
										<span className="text-foreground text-xs font-semibold">{t("How dubbing works")}</span>
									</div>
									<div className="flex flex-col gap-2.5">
										<div className="bg-[var(--gz-well,var(--accent))] border-border/60 flex items-start gap-2.5 rounded-lg border p-2.5">
											<span className="grid size-5 shrink-0 place-items-center rounded-full border border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)] text-[11px] font-semibold text-[var(--gz-ai)] tabular-nums">1</span>
											<div className="flex min-w-0 flex-col gap-0.5">
												<span className="text-foreground text-xs font-medium">{t("Speech transcription")}</span>
												<span className="text-muted-foreground text-[11px] leading-snug">{t("Transcribes the clip's speech locally on this Mac")}</span>
											</div>
										</div>
										<div className="bg-[var(--gz-well,var(--accent))] border-border/60 flex items-start gap-2.5 rounded-lg border p-2.5">
											<span className="grid size-5 shrink-0 place-items-center rounded-full border border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)] text-[11px] font-semibold text-[var(--gz-ai)] tabular-nums">2</span>
											<div className="flex min-w-0 flex-col gap-0.5">
												<span className="text-foreground text-xs font-medium">{t("Editable translation")}</span>
												<span className="text-muted-foreground text-[11px] leading-snug">{t("Review and refine every line before voicing")}</span>
											</div>
										</div>
										<div className="bg-[var(--gz-well,var(--accent))] border-border/60 flex items-start gap-2.5 rounded-lg border p-2.5">
											<span className="grid size-5 shrink-0 place-items-center rounded-full border border-[var(--gz-ok-border)] bg-[var(--gz-ok-soft)] text-[11px] font-semibold text-constructive tabular-nums">3</span>
											<div className="flex min-w-0 flex-col gap-0.5">
												<span className="text-foreground text-xs font-medium">{t("Voice & lipsync dubbing")}</span>
												<span className="text-muted-foreground text-[11px] leading-snug">{t("Generate natural speech with optional face sync in one click")}</span>
											</div>
										</div>
									</div>
								</div>

								{/* Read-only summary of active voice & lipsync engine */}
								<div className="border-[var(--gz-panel-edge,var(--border))] bg-card/65 flex min-w-0 flex-col gap-2.5 rounded-xl border p-3.5" data-translator-setup-preview>
									<div className="flex items-center justify-between gap-2">
										<span className="text-foreground text-xs font-semibold">{t("Active dubbing setup")}</span>
										<button
											type="button"
											onClick={openFalSettings}
											className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-[11px] transition-colors"
										>
											<HugeiconsIcon icon={Settings01Icon} className="size-3.5" />
											<span>{t("Settings")}</span>
										</button>
									</div>
									<dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-xs">
										<dt className="text-muted-foreground">{t("Service")}</dt>
										<dd className="text-foreground truncate text-right font-medium">{service}</dd>
										<dt className="text-muted-foreground">{t("Voice model")}</dt>
										<dd className="text-foreground truncate text-right font-medium" data-no-translate>{ttsModel.title}</dd>
										<dt className="text-muted-foreground">{t("Dubbing mode")}</dt>
										<dd className="text-foreground truncate text-right font-medium">{lipsyncOn ? t("Lipsync + voice") : t("Voice track only")}</dd>
										{lipsyncOn && (
											<>
												<dt className="text-muted-foreground">{t("Lipsync model")}</dt>
												<dd className="text-foreground truncate text-right font-medium" data-no-translate>{lipModel.title}</dd>
											</>
										)}
									</dl>
								</div>
							</>
						) : (
							<>
								{/* Original speech card */}
								<div className="border-border/75 bg-[var(--gz-well,var(--accent))] flex min-w-0 flex-col gap-1.5 rounded-xl border p-3">
									<span className="text-muted-foreground text-[11px] font-medium">{t("Original speech")}</span>
									<div className="text-muted-foreground text-xs leading-relaxed" data-translator-original>
										{t("Heard")}: {heard.original}
									</div>
								</div>

								{/* Editable translation card */}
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
										className="field-sizing-content min-h-28 max-h-60 w-full shrink-0 resize-none border-0 bg-transparent p-0 text-sm leading-relaxed shadow-none focus-visible:ring-0"
										aria-label={t("Translation (you can correct it)")}
										data-translator-text
									/>
								</div>

								{/* Lipsync & Replace speech toggle cards (calm AI accent — never decorative red) */}
								<div className="border-[var(--gz-panel-edge,var(--border))] bg-card/75 flex min-w-0 flex-col gap-2 rounded-xl border p-3">
									<label
										htmlFor="translator-lipsync"
										className={cn(
											"flex cursor-pointer items-start gap-2.5 rounded-lg border p-2.5 text-xs transition-colors",
											lipsyncOn ? "border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)]" : "border-border/70 bg-background/50 hover:bg-accent/40",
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
													<span className="rounded-full border border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--gz-ai)]" data-no-translate>
														{lipModel.title}
													</span>
												)}
											</span>
											<span className="text-muted-foreground text-[11px] leading-snug">
												{t("Sync mouth movement to the translated speech")}
											</span>
										</span>
									</label>
									{!lipsyncOn && (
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
												<span className="text-muted-foreground text-[11px] leading-snug">{t("Mute the clip's original audio track")}</span>
											</span>
										</label>
									)}
								</div>

								{/* Voice model & Voice picker studio card */}
								<div className="border-[var(--gz-panel-edge,var(--border))] bg-card/75 flex min-w-0 flex-col gap-2.5 rounded-xl border p-3">
									<div className="flex items-center justify-between gap-2">
										<span className="text-foreground flex items-center gap-1.5 text-xs font-semibold">
											<HugeiconsIcon icon={VoiceIcon} className="size-3.5 shrink-0 text-[var(--gz-ai)]" />
											<span>{t("Voice")}</span>
										</span>
										<span className="text-muted-foreground text-[11px]">{service}</span>
									</div>
									<VoiceModelSelect className="w-full" />
									<VoicePicker label="translator" cards={cards} value={voice} onPick={setVoice} onAdd={canAdd ? () => setAdding(true) : undefined} />
									<AddVoiceDialog open={adding} onOpenChange={setAdding} onAdded={setVoice} />
								</div>
							</>
						)}
					</div>
				</section>

				{/* Pinned studio dubbing footer: direct child of workspace so sticky sticks across the entire scroll range on narrow screens and locks into grid-area:footer on >= 45rem */}
				{(heard || running) && (
					<div className="bg-card/95 border-[var(--gz-divider,var(--border))] flex flex-col gap-2 border-t px-3 py-2.5 backdrop-blur-xs @[45rem]/translator:px-4" data-translator-footer>
						{running && <RunProgress run={running} part={lipsyncOn ? (running === lipRun ? { from: 0.3, span: 0.7 } : { from: 0, span: 0.3 }) : undefined} />}
						{heard && error && (
							<p ref={errorRef} role="alert" className="scrollbar-thin text-destructive border-[var(--gz-err-border)] bg-[var(--gz-err-soft)] max-h-24 overflow-y-auto rounded-lg border px-2.5 py-2 text-xs whitespace-pre-wrap" data-translator-error>
								{error}
							</p>
						)}
						{heard && (
							<>
								<span className="text-muted-foreground text-[11px] leading-snug">{t(LANDS[lands])}</span>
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
										{dubbing && <Spinner className="size-3.5" />}
										{t("Dub into {lang}", { lang: target ? t(target.name) : t("the language") })}
									</span>
									<span
										key={pricePulse}
										className={cn("shrink-0 rounded-md bg-black/15 px-1.5 py-0.5 text-[11px] tabular-nums dark:bg-black/25", pricePulse > 0 && "gz-value-pulse")}
										data-translator-price={totalUsd.toFixed(4)}
									>
										{t("from {price}", { price: usd(totalUsd) })}
									</span>
								</Button>
							</>
						)}
					</div>
				)}
			</div>
		</div>
	);
}

/** Interactive preview of the clip's selected range, keeping its aspect ratio in both portrait and landscape. */
function TranslatorClipPreview({ url, poster, start, length }: { url: string; poster?: string; start: number; length: number }) {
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
				className="w-full cursor-pointer object-contain"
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
			<div className="pointer-events-none absolute right-2 bottom-2 left-2 flex items-center justify-between">
				<button
					type="button"
					aria-label={t(playing ? "Pause the clip" : "Play the clip")}
					className="bg-background/90 text-foreground border-border/80 focus-visible:ring-ring pointer-events-auto flex size-7 items-center justify-center rounded-full border shadow-xs backdrop-blur-xs outline-none transition-transform hover:scale-105 focus-visible:ring-2"
					onClick={toggle}
				>
					<HugeiconsIcon icon={playing ? PauseIcon : PlayIcon} className="size-3.5" />
				</button>
			</div>
		</div>
	);
}
