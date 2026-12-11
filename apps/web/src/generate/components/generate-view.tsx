"use client";

// Left panel → Audio → Voice (and AI → Voice-over): the voice-over generator, on the picked voice model. One screen, top
// to bottom, in the order a person works: what to say → how → WHO says it (a voice of that model, or one added for it) →
// Create. The chosen voice has a place of its own above the grid and a tick on its card, so «picked» is never a guess;
// Create stays pinned to the bottom of the panel wherever the list has scrolled. A take goes into Media and waits on its
// card under the form (▶, «Add to timeline»); it never goes onto the timeline by itself.
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { HugeiconsIcon } from "@/components/ui/icon";
import { AiMagicIcon, Cancel01Icon } from "@hugeicons/core-free-icons";
import { openFalSettings, unitPrice, useApiKey, useChoice, useFal } from "@/fal/client";
import { compatibleSpeechLanguage } from "@/fal/model-voices";
import { VoiceModelSelect } from "@/fal/components/voice-model-select";
import { useCanAddVoice, useLibraryCards, useVoiceFitsModel, useVoicePlatform } from "../service-voices";
import { VoiceLanguage } from "./voice-language";
import { usd } from "@/fal/models";
import { speechUsd } from "@/wavespeed/voice-platforms";
import { WS_SPEECH_MAX_CHARS } from "@/wavespeed/catalog";
import { useEditor } from "@/editor/use-editor";
import { currentClip } from "@/studio/client/editor-bridge";
import { resolveKey, useStudioStore } from "@/studio/client/studio-store";
import { ScriptButton } from "@/studio/components/script-button";
import { Button } from "@/components/ui/button";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Textarea } from "@/components/ui/textarea";
import { cancelGenerate, discardResult, findVoiceResult, generate, type GeneratorKind, type GenResult, resultUrl, takeResult, useDraft, useGenerateStore, voiceRecipeBody } from "../run";
import { toast } from "sonner";
import { insertSourceRange } from "@/components/editor/panels/assets/source/source-monitor";
import { useAssetsPanelStore } from "@/components/editor/panels/assets/assets-panel-store";
import { GenCard, GenList } from "./gen-card";
import { ToolLayout } from "./tool-layout";
import { useLang, useT } from "@/i18n";
import { AddVoiceDialog, removeSavedVoice, useSavedVoices } from "./my-voices";
import { isOwnId } from "@/owngpu/catalog";
import { OwnStartRing, useOwnStart } from "@/owngpu/components/start-ring";
import { myCards, useVoiceLang, VoicePicker } from "./voice-picker";
import { useChangePulse } from "./value-pulse";
import { scrollBehavior } from "@/utils/scroll";
import { cn } from "@/utils/ui";

export { VOICES } from "../voices";

function RunButton(props: { kind: GeneratorKind; disabled: boolean; disabledReason?: string; onRun: () => void; label: string; pulseSignature?: string; saved?: boolean }) {
	return <RunOrProgress {...props} />;
}

function RunOrProgress({ kind, disabled, disabledReason, onRun, label, pulseSignature = "", saved }: { kind: GeneratorKind; disabled: boolean; disabledReason?: string; onRun: () => void; label: string; pulseSignature?: string; saved?: boolean }) {
	const t = useT();
	const running = useGenerateStore((s) => s.running[kind]);
	// No key for the voice model yet: the button stays, off; the panel says where the key goes.
	const unsupported = useApiKey("tts") !== true;
	const pulse = useChangePulse(pulseSignature);
	// the own card's start (§11): the same ring and calm line as a job card, while the card is rented and its models load
	const ownStart = useOwnStart(running?.stage, { own: isOwnId(useChoice("tts")?.id), runKey: running?.jobId });
	if (running) {
		const hasRealProgress = typeof running.progress === "number" && Number.isFinite(running.progress) && running.progress > 0;
		const pct = hasRealProgress ? Math.min(100, Math.round(running.progress * 100)) : 0;
		return (
			<div className="flex flex-col gap-1.5" data-generate-running={kind} role="status" aria-live="polite">
				{ownStart && <OwnStartRing ring={ownStart.ring} kind="audio" />}
				<div className="relative h-9 overflow-hidden rounded-lg border border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)]">
					{hasRealProgress ? (
						<div className="absolute inset-y-0 left-0 bg-[var(--gz-ai-fill)]/25 transition-[width] duration-300" style={{ width: `${pct}%` }} />
					) : (
						<div className="gaziyav-progress-wait absolute inset-y-0 w-1/3 bg-[var(--gz-ai-fill)]/25" data-indeterminate-progress />
					)}
					<div className="relative flex h-full items-center justify-between px-3 text-xs">
						<span className="text-foreground truncate font-medium">{ownStart ? t(ownStart.line) : running.stage}</span>
						<button type="button" aria-label={t("Cancel")} title={t("Cancel")} className="text-muted-foreground hover:text-foreground hover:bg-accent -mr-2 grid size-7 shrink-0 place-items-center rounded-md" onClick={() => cancelGenerate(kind)}>
							<HugeiconsIcon icon={Cancel01Icon} className="size-3.5" />
						</button>
					</div>
				</div>
			</div>
		);
	}
	const isDisabled = disabled || (!saved && unsupported);
	const reason = isDisabled ? (!saved && unsupported ? "" : (disabledReason ?? "")) : "";
	const buttonTitle = isDisabled ? (!saved && unsupported ? t("Add a key in Settings → Services") : (disabledReason ?? "")) : "";
	const reasonId = reason ? `generate-run-reason-${kind}` : undefined;
	return (
		<div className="flex flex-col gap-1">
			{reason && (
				<p id={reasonId} className="text-muted-foreground px-0.5 text-[11px] leading-snug" data-cta-disabled-reason={kind}>
					{reason}
				</p>
			)}
			<Button
				className="h-auto min-h-9 w-full gap-1.5 rounded-lg whitespace-normal py-1.5 font-medium shadow-xs"
				disabled={isDisabled}
				title={buttonTitle || undefined}
				aria-describedby={reasonId}
				onClick={onRun}
				data-generate-run={kind}
			>
				<HugeiconsIcon icon={AiMagicIcon} className="size-4 shrink-0" />
				<span key={pulse} className={cn("tabular-nums", pulse > 0 && "gz-value-pulse")}>
					{label}
				</span>
			</Button>
		</div>
	);
}

/** The generator's takes, newest first (already in Media): one card each (gen-card.tsx) — ▶ and the wave, «Add to
 * timeline», Show in Media, ⋯ (Another take, Download, Remove); a drag or a double-click places one too. */
function LastResult({ kind }: { kind: GeneratorKind }) {
	const t = useT();
	const [another, setAnother] = useState<GenResult | null>(null);
	const all = useGenerateStore((s) => s.results);
	const projectId = useEditor((e) => e.project.getActiveOrNull()?.metadata.id ?? "");
	const results = useMemo(() => all.filter((r) => r.kind === kind && r.projectId === projectId && !r.hidden), [all, kind, projectId]);
	const editor = useEditor();
	const busy = !!useGenerateStore((s) => s.running[kind]);
	// A new take comes into view (it lands under the form, often below the panel's edge).
	const box = useRef<HTMLDivElement>(null);
	const newest = results[0]?.id;
	useEffect(() => {
		if (newest) box.current?.scrollIntoView({ block: "nearest", behavior: scrollBehavior() });
	}, [newest]);
	if (!results.length) return null;
	const failed = (e: unknown) => toast.error((e as Error).message);
	return (
		<div ref={box}>
			<GenList kind="audio" attrs={{ "data-generate-results": kind }}>
				{results.map((r) => {
					const take = () => takeResult(r);
					return (
						<GenCard
							key={r.id}
							kind="audio"
							state="done"
							name={r.name}
							meta={r.meta}
							url={resultUrl(r)}
							attrs={{ "data-source-result": r.id }}
							playAttrs={{ "data-source-play": "" }}
							addAttrs={{ "data-source-to-timeline": "" }}
							hand={take}
							onAdd={() => void take().then((asset) => insertSourceRange({ editor, asset }), failed)}
							onReveal={() => void take().then((asset) => useAssetsPanelStore.getState().requestRevealMedia(asset.id), failed)}
							onAnother={r.body && !busy ? () => setAnother(r) : undefined}
							anotherLabel={t("New variant")}
							removeLabel={t("Hide result")}
							download={{ url: resultUrl(r), name: r.name }}
							onRemove={() => discardResult(r.id)}
							dragData={{ id: r.id, type: "source-file", name: r.name, mediaType: "audio", dur: 0, take }}
						/>
					);
				})}
			</GenList>
			<AlertDialog open={!!another && another.projectId === projectId} onOpenChange={(open) => { if (!open) setAnother(null); }}>
				<AlertDialogContent data-voice-confirm-variant>
					<AlertDialogHeader>
						<AlertDialogTitle>{t("New voice-over variant?")}</AlertDialogTitle>
						<AlertDialogDescription>{t("This starts a new generation with the same words and voice. Your service may charge for it.")}</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter>
						<AlertDialogCancel>{t("Cancel")}</AlertDialogCancel>
						<AlertDialogAction disabled={busy} onClick={() => { if (another?.body) void generate(kind, voiceRecipeBody(another.body), { meta: another.meta, again: true }); }} data-voice-confirm-start>
							{t("New variant")}
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
		</div>
	);
}

function VoiceComposer({ status, input, controls }: { status?: ReactNode; input: ReactNode; controls: ReactNode }) {
	const t = useT();
	return (
		<div className="grid min-w-0 content-start items-start gap-4 p-3 @[40rem]/composer:p-4 @[42rem]/composer:grid-cols-[minmax(0,1fr)_minmax(17rem,22rem)]" data-tool-composer="voice">
			{status && <div className="min-w-0 @[42rem]/composer:col-span-2" data-tool-composer-status>{status}</div>}
			<section className="min-w-0" data-tool-input aria-label={t("Voice-over text")}>{input}</section>
			<section className="flex min-w-0 flex-col gap-2" data-tool-controls aria-label={t("Settings")}>{controls}</section>
		</div>
	);
}

/** Text to speech: what to say, how it sounds, who says it, then Create. */
function VoiceForm({ projectId }: { projectId: string }) {
	const t = useT();
	// the voices, the languages and the price on «Create» follow the voice model picked above
	const tts = useChoice("tts");
	const hasVoiceKey = useApiKey("tts");
	const service = tts.api === "wavespeed" ? "WaveSpeed" : "Modal";
	useFal((s) => s.status?.models);
	const platform = useVoicePlatform();
	const canAdd = useCanAddVoice();
	// "" = not chosen yet: the picked model's first ready voice (useVoiceFitsModel)
	const [speaker, setSpeaker] = useDraft("voice.speaker", "");
	const [text, setText] = useDraft("voice.text", "");
	// The script written with Gaziyav AI (here, or in the Lipsync window) is what the voice says: it lands in this box as
	// soon as it is written (check-flow, 06.11: it stayed in the Lipsync box and had to be copied by hand).
	const script = useStudioStore((s) => (projectId ? (s.drafts[resolveKey(s, projectId)]?.text ?? "") : ""));
	const lastScript = useRef<string | null>(null);
	// biome-ignore lint/correctness/useExhaustiveDependencies: only a new script moves into the box (and one written before the panel opened, into an empty box)
	useEffect(() => {
		const first = lastScript.current === null;
		if (script === lastScript.current) return;
		lastScript.current = script;
		// only a script written while the tool is open moves in (on opening, the box keeps its own words: the Lipsync
		// words of a reopened project are not the Voice-over's — the checker, 28.11, P1)
		if (script.trim() && !first) setText(script);
	}, [script]);
	const clipLen = useEditor((e) => currentClip(e)?.length ?? 0);
	const clipName = useEditor((e) => currentClip(e)?.asset.name ?? "");
	const [style, setStyle] = useDraft("voice.style", "");
	// A trending voice (a ready voice + its sound) or "" for a plain ready voice / one of My voices.
	const [trend, setTrend] = useDraft("voice.trend", "");
	// the language beside the voice: «auto» = the text's
	const [voiceLang, setVoiceLang] = useDraft("voice.language", "auto");
	const lang = useVoiceLang(text);
	const saved = useSavedVoices();
	const [adding, setAdding] = useState(false);
	const library = useLibraryCards(lang.ui, lang.sample);
	const cards = useMemo(() => [...myCards(saved), ...library], [saved, library]);
	const pick = (id: string) => {
		if (id.startsWith("trend:")) setTrend(id.slice(6));
		else {
			setSpeaker(id);
			setTrend("");
		}
	};
	// The voice follows the voice model: one that belongs to its platform stays; any other (another platform's, a look where
	// the platform has none, what an older build saved) is the model's first ready voice.
	const value = useVoiceFitsModel(trend ? `trend:${trend}` : speaker, pick);
	const mine = value.startsWith("local:");
	// The style goes where the model takes one: Qwen's free words for a ready voice (an added voice speaks as its sample does).
	const styled = !!platform && !value.startsWith("trend:") && !mine;
	const words = Array.from(text.trim()).length;
	const tooLong = words > WS_SPEECH_MAX_CHARS;
	// The list price of what is spoken (at most WS_SPEECH_MAX_CHARS; numbers are read out as words, so «from»).
	// the own card speaks in time, never in money (the own-card rule): no price on its button or its takes
	const own = isOwnId(tts?.id);
	const request = { model: tts.id, text, lang: compatibleSpeechLanguage(tts.id, voiceLang), ui: useLang.getState().lang };
	const body = value.startsWith("trend:")
		? { ...request, trend: value.slice(6) }
		: { ...request, speaker: value, ...(styled && { style }) };
	const savedTake = useGenerateStore((state) => !!findVoiceResult(state.results, projectId, body));
	const runningVoice = useGenerateStore((state) => state.running.voice);
	const running = !!runningVoice;
	const allResults = useGenerateStore((state) => state.results);
	const voiceResultCount = useMemo(
		() => allResults.filter((result) => result.kind === "voice" && result.projectId === projectId && !result.hidden).length,
		[allResults, projectId],
	);
	// Active progress stays in the persistent footer; Takes contains completed results.
	const hasResults = voiceResultCount > 0;
	const estimate = words && !own ? usd(speechUsd(tts, Math.min(words, WS_SPEECH_MAX_CHARS), unitPrice(tts))) : "";
	const label = savedTake ? t("Show saved voice-over") : estimate ? t("Create · from {price}", { price: estimate }) : t("Create");
	const voiceName = cards.find((c) => c.id === value)?.name ?? "";
	const run = () => !tooLong && void generate("voice", body, { meta: [tts.title, voiceName, estimate].filter(Boolean) });
	const clear = () => {
		setText("");
		setStyle("");
		setVoiceLang("auto");
		setSpeaker("");
		setTrend("");
	};
	const disabledReason = tooLong
		? t("The text is too long for one voice (5000 characters at most)")
		: !text.trim()
			? t("What should the voice say?")
			: "";
	return (
		// Keep short authoring content and its action together; completed takes still use the resizable Results column.
		// Risk #1: text-only TTS script box stays clean with ZERO forced file `+` trigger.
		<ToolLayout
			attrs={{ "data-voice-form": "" }}
			composerMode="unified"
			footerPlacement="content"
			resultsState={hasResults ? "populated" : "empty"}
			resultsCount={voiceResultCount}
			keepFooterVisible={running}
			form={
				<VoiceComposer
					status={
						hasVoiceKey === false ? (
							<div
								className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--gz-warn-border)] bg-[var(--gz-warn-soft)] px-3 py-2 text-xs leading-snug"
								data-generate-unsupported="voice"
							>
								<button
									type="button"
									className="text-foreground inline-flex min-h-6 cursor-pointer items-center rounded-md font-medium underline-offset-2 hover:underline"
									onClick={openFalSettings}
									data-ai-open-settings
								>
									{t("Add a key in Settings → Services")}
								</button>
							</div>
						) : undefined
					}
					input={
						<div data-voice-editor className="flex-none!">
							<Textarea
								value={text}
								onChange={(e) => setText(e.target.value)}
								placeholder={t("What should the voice say?")}
								aria-invalid={tooLong || undefined}
								className="scrollbar-thin border-[var(--gz-input-border,var(--border))] bg-[var(--gz-well,var(--card))] focus-visible:border-[var(--gz-ai)] focus-visible:ring-[var(--gz-ai-soft)] field-sizing-content! min-h-[10rem]! max-h-[18rem]! flex-none! resize-none overflow-y-auto rounded-xl text-sm transition-colors"
								aria-label={t("Voice-over text")}
								data-generate-prompt="voice"
							/>
							<div className="text-muted-foreground flex h-4 shrink-0 items-center justify-between text-[11px] tabular-nums" data-voice-words data-field-foot>
								<button type="button" className="hover:text-foreground underline-offset-2 hover:underline disabled:opacity-40" disabled={running || !(text || style || voiceLang !== "auto" || speaker || trend)} onClick={clear} data-voice-reset>
									{t("Reset form")}
								</button>
								<span className={cn(tooLong && "text-destructive font-medium")}>
									{tooLong ? t("{n} characters", { n: words }) + " / " + WS_SPEECH_MAX_CHARS : words ? t("{n} characters", { n: words }) : ""}
								</span>
							</div>
						</div>
					}
					controls={<>
						<div className="flex min-w-0 items-center justify-between gap-2">
							<span className="text-muted-foreground truncate text-[11px] font-semibold tracking-tight">{t("Voice & settings")}</span>
							{hasVoiceKey !== false && (
								<button
									type="button"
									onClick={openFalSettings}
									data-studio-engine={service.toLowerCase()}
									title={t("AI service settings")}
									className={cn(
										"focus-visible:ring-ring inline-flex h-5 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-2 text-[10px] font-medium outline-none transition-colors focus-visible:ring-2",
										service === "WaveSpeed"
											? "border-[var(--gz-ok-border)] bg-[var(--gz-ok-soft)] text-constructive hover:brightness-105"
											: "border-[var(--gz-ai-border)] bg-[var(--gz-ai-soft)] text-[var(--gz-ai)] hover:brightness-105",
									)}
								>
									<span
										className={cn(
											"size-1.5 shrink-0 rounded-full",
											service === "WaveSpeed" ? "bg-constructive" : "bg-[var(--gz-ai)]",
										)}
									/>
									<span>{service}</span>
								</button>
							)}
						</div>
						{/* 2. the model with its service word (the tool's own name is the header's: no second title here) */}
						<div className="flex min-w-0 shrink-0 [&>div]:w-full" data-voice-model-row>
							<VoiceModelSelect className="h-8 min-w-0 flex-1" />
						</div>
						{/* 3. how it sounds */}
						{(styled || projectId) && (
							<div className="flex min-w-0 shrink-0 items-center gap-2" data-voice-style-row>
								{styled && (
									<input
										value={style}
										onChange={(e) => setStyle(e.target.value)}
										placeholder={t("Style (optional): excited, calm, whisper…")}
										className="border-[var(--gz-input-border,var(--border))] bg-[var(--gz-well,var(--background))] placeholder:text-muted-foreground focus:border-[var(--gz-ai)] h-8 min-w-0 flex-1 rounded-lg border px-2.5 text-xs outline-none transition-colors"
										data-voice-style
									/>
								)}
								{projectId && <ScriptButton className="h-8" projectId={projectId} seconds={clipLen || 15} context={clipName || "voice-over"} />}
							</div>
						)}
						{/* 4. who says it: one field with the editor's own list (as the Lipsync panel), ▶ for its sample, × to remove */}
						<div className="flex shrink-0 flex-col gap-2">
							<VoicePicker label="tts" title="Voice" cards={cards} value={value} onPick={pick} onAdd={canAdd ? () => setAdding(true) : undefined} onRemove={(id) => void removeSavedVoice(id, t).then((gone) => gone && speaker === id && setSpeaker(""))} />
							<VoiceLanguage value={voiceLang} onChange={setVoiceLang} />
						</div>
						<AddVoiceDialog open={adding} onOpenChange={setAdding} onAdded={pick} />
					</>}
				/>
			}
			results={
				<div className="flex flex-col gap-2 p-3 empty:hidden">
					<LastResult kind="voice" />
				</div>
			}
			foot={
				// One action area, also kept reachable from compact Results while a run is active.
				<div className="bg-card/85 border-[var(--gz-divider,var(--border))] flex shrink-0 flex-col gap-1.5 border-t px-3 py-2 backdrop-blur-xs" data-voice-create>
					<RunButton
						kind="voice"
						disabled={!text.trim() || tooLong}
						disabledReason={disabledReason}
						pulseSignature={`${tts.id}|${value}|${estimate}`}
						onRun={run}
						label={label}
						saved={savedTake}
					/>
				</div>
			}
		/>
	);
}

/** Text to speech on its own (CapCut's place: Audio → Text to speech; also a card in the AI tab), on the user's WaveSpeed key. */
export function LocalGenerator({ kind }: { kind: "voice"; onPoint?: () => void }) {
	const projectId = useEditor((e) => e.project.getActiveOrNull()?.metadata.id ?? "");
	useEffect(() => {
		void useFal.getState().refresh();
	}, []);
	return (
		<div className="flex h-full min-h-0 flex-col pt-1" data-local-generator={kind}>
			<VoiceForm projectId={projectId} />
		</div>
	);
}
