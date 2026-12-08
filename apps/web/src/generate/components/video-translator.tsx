"use client";

// AI avatar → Video translator, as in CapCut: the selected clip's speech is heard on this Mac (Whisper) and translated
// by Gaziyav AI; the translation can be corrected; then it is spoken in a voice of the picked voice model (a ready one,
// or one added for it — nothing is cloned here) and — with Lipsync on — the lips follow the new words, otherwise the new
// voice goes under the clip.
// The result lands where the confirm says (the clip's own tool: the Lipsync window's «Where» for the lips, under the clip
// for a voice only), as one ⌘Z. The Lipsync panel's own pipeline (assist/dub.ts, studio/client/actions.ts).
import { useEffect, useMemo, useRef, useState } from "react";
import { applyDubText, type DubText, translateClipSpeech } from "@/assist/dub";
import { DUB_LANGUAGES, dubLanguage } from "@/assist/languages";
import { approveSpend } from "@/cloud/spend";
import { PanelView } from "@/components/editor/panels/assets/views/base-panel";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { VoiceModelSelect } from "@/fal/components/voice-model-select";
import { unitPrice, useChoice, useFal } from "@/fal/client";
import { falModel, price, usd } from "@/fal/models";
import { speechUsd } from "@/wavespeed/voice-platforms";
import { estimateSpeechSeconds, LIPSYNC_TAIL_SECONDS } from "@/studio/shared/models";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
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
	const [heard, setHeard] = useDraft<DubText | null>("translator.heard", null);
	const [text, setText] = useDraft("translator.text", "");
	// The voice of the dub: a ready voice of the picked voice model, or one added for it; "" = the model's first ready voice.
	const [picked, setVoice] = useDraft("translator.voice", "");
	const canAdd = useCanAddVoice();
	const saved = useSavedVoices();
	const [adding, setAdding] = useState(false);
	const lang = useVoiceLang();
	const own = useMemo(() => (clip?.asset.file ? URL.createObjectURL(clip.asset.file) : null), [clip]);
	useEffect(() => () => (own ? URL.revokeObjectURL(own) : undefined), [own]);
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

	return (
		<PanelView title={t("Video translator")}>
			<div className="flex flex-col gap-2 px-2 pt-1 pb-3" data-video-translator>
				{/* no paragraph about how it works (the owner, 12.11): the price is on its button */}
				<div className="bg-accent/50 rounded-md px-2.5 py-2 text-xs" data-translator-clip>
					{clip ? (
						<span>
							{clip.asset.name} · {fmt(clip.length)}
						</span>
					) : (
						<span className="text-muted-foreground">{t("Select a clip with speech")}</span>
					)}
				</div>
				<div className="flex items-center gap-2">
					<span className="text-xs">{t("Translate into")}</span>
					<Select value={language} onValueChange={pick} disabled={busy}>
						<SelectTrigger aria-label={t("Language")} className="h-8 flex-1 text-xs" data-translator-language>
							<SelectValue />
						</SelectTrigger>
						<SelectContent>
							{LANGUAGES.map((l) => (
								<SelectItem key={l.code} value={l.code} className="text-xs">
									{l.name}
								</SelectItem>
							))}
						</SelectContent>
					</Select>
				</div>
				<Button size="sm" variant={heard ? "outline" : "default"} disabled={!clip || busy} onClick={() => void translate()} data-translator-run>
					{stage && <Spinner className="mr-1.5 size-3" />}
					{heard ? t("Translate again") : t("Translate")}
				</Button>
				{stage && (
					<div className="flex items-center justify-between gap-2 text-xs">
						<span className="text-muted-foreground truncate" data-translator-stage>
							{stage}
						</span>
						<Button size="sm" variant="ghost" onClick={() => abort.current?.abort()}>
							{t("Cancel")}
						</Button>
					</div>
				)}
				{heard && (
					<>
						<div className="text-muted-foreground text-[11px] leading-snug" data-translator-original>
							{t("Heard")}: {heard.original}
						</div>
						<Textarea
							value={text}
							onChange={(e) => setText(e.target.value)}
							className="field-sizing-content min-h-24 max-h-48 shrink-0 resize-none text-sm"
							aria-label={t("Translation (you can correct it)")}
							data-translator-text
						/>
						<label htmlFor="translator-lipsync" className="flex items-center gap-2 text-xs">
							<Checkbox id="translator-lipsync" checked={lipsyncOn} onCheckedChange={(v) => patch(key, { audioOnly: v !== true })} data-translator-lipsync />
							{t("Lipsync")}
						</label>
						{!lipsyncOn && (
							<label htmlFor="translator-replace" className="flex items-start gap-2 text-xs leading-snug">
								<Checkbox id="translator-replace" checked={replaceSpeech} onCheckedChange={(v) => patch(key, { muteOriginal: v === true })} className="mt-px" />
								{t("Replace the original speech")}
							</label>
						)}
						<span className="text-xs font-medium">{t("Voice")}</span>
						<VoiceModelSelect />
						<VoicePicker label="translator" cards={cards} value={voice} onPick={setVoice} onAdd={canAdd ? () => setAdding(true) : undefined} />
						<AddVoiceDialog open={adding} onOpenChange={setAdding} onAdded={setVoice} />
						<Button size="sm" className="h-auto min-h-8 justify-between gap-2 whitespace-normal py-1" disabled={!readyToDub} onClick={() => void dub()} data-translator-dub>
							<span className="flex items-center">
								{dubbing && <Spinner className="mr-1.5 size-3" />}
								{t(`Dub into ${target?.name ?? "the language"}`)}
							</span>
							<span className="shrink-0 tabular-nums opacity-80" data-translator-price={totalUsd.toFixed(4)}>
								{t("from {price}", { price: usd(totalUsd) })}
							</span>
						</Button>
					</>
				)}
				{running && <RunProgress run={running} part={lipsyncOn ? (running === lipRun ? { from: 0.3, span: 0.7 } : { from: 0, span: 0.3 }) : undefined} />}
				{error && (
					<p className="text-destructive text-xs whitespace-pre-wrap" data-translator-error>
						{error}
					</p>
				)}
			</div>
		</PanelView>
	);
}
