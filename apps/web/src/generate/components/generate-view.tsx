"use client";

// Left panel → Audio → Voice (and AI → Voice-over): the voice-over generator, on the picked voice model. One screen, top
// to bottom, in the order a person works: what to say → how → WHO says it (a voice of that model, or one added for it) →
// Create. The chosen voice has a place of its own above the grid and a tick on its card, so «picked» is never a guess;
// Create stays pinned to the bottom of the panel wherever the list has scrolled. A take goes into Media and waits on its
// card under the form (▶, «Add to timeline»); it never goes onto the timeline by itself.
import { useEffect, useMemo, useRef, useState } from "react";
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
import { ToolFormGrid, ToolLayout } from "./tool-layout";
import { useLang, useT } from "@/i18n";
import { AddVoiceDialog, removeSavedVoice, useSavedVoices } from "./my-voices";
import { isOwnId } from "@/owngpu/catalog";
import { OwnStartRing, useOwnStart } from "@/owngpu/components/start-ring";
import { myCards, useVoiceLang, VoicePicker } from "./voice-picker";
import { scrollBehavior } from "@/utils/scroll";
import { cn } from "@/utils/ui";

export { VOICES } from "../voices";

function RunButton(props: { kind: GeneratorKind; disabled: boolean; onRun: () => void; label: string; saved?: boolean }) {
	return <RunOrProgress {...props} />;
}

function RunOrProgress({ kind, disabled, onRun, label, saved }: { kind: GeneratorKind; disabled: boolean; onRun: () => void; label: string; saved?: boolean }) {
	const t = useT();
	const running = useGenerateStore((s) => s.running[kind]);
	// No key for the voice model yet: the button stays, off; the panel says where the key goes.
	const unsupported = useApiKey("tts") !== true;
	// the own card's start (§11): the same ring and calm line as a job card, while the card is rented and its models load
	const ownStart = useOwnStart(running?.stage, { own: isOwnId(useChoice("tts")?.id), runKey: running?.jobId });
	if (running) {
		return (
			<div className="flex flex-col gap-1.5" data-generate-running={kind}>
				{ownStart && <OwnStartRing ring={ownStart.ring} kind="audio" />}
				<div className="bg-muted relative h-9 overflow-hidden rounded-lg">
					<div className="bg-primary/25 absolute inset-y-0 left-0 transition-[width] duration-300" style={{ width: `${Math.round(running.progress * 100)}%` }} />
					<div className="relative flex h-full items-center justify-between px-3 text-xs">
						<span className="truncate">{ownStart ? t(ownStart.line) : running.stage}</span>
						<button type="button" aria-label={t("Cancel")} title={t("Cancel")} className="text-muted-foreground hover:text-foreground hover:bg-accent -mr-2 grid size-7 shrink-0 place-items-center rounded-md" onClick={() => cancelGenerate(kind)}>
							<HugeiconsIcon icon={Cancel01Icon} className="size-3.5" />
						</button>
					</div>
				</div>
			</div>
		);
	}
	return (
		<Button className="h-auto min-h-9 w-full gap-1.5 rounded-lg whitespace-normal py-1.5 font-medium shadow-xs" disabled={disabled || (!saved && unsupported)} onClick={onRun} data-generate-run={kind}>
			<HugeiconsIcon icon={AiMagicIcon} className="size-4" />
			{label}
		</Button>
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
	const running = useGenerateStore((state) => !!state.running.voice);
	const hasResults = useGenerateStore((state) => state.results.some((result) => result.kind === "voice" && result.projectId === projectId && !result.hidden));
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
	return (
		// The words keep the authoring space until there are real takes. Model, voice and language
		// move beside the editor only when that form has enough room; the fields themselves stay mounted.
		<ToolLayout
			attrs={{ "data-voice-form": "" }}
			adaptive="voice"
			resultsState={hasResults ? "populated" : "empty"}
			form={
				<ToolFormGrid
					kind="voice"
					input={
						<div data-voice-editor>
							<Textarea value={text} onChange={(e) => setText(e.target.value)} placeholder={t("What should the voice say?")} className="border-border/80 bg-card/75 focus-visible:border-primary/60 focus-visible:ring-primary/20 min-h-40 flex-1 resize-none rounded-xl text-sm transition-colors" aria-label={t("Voice-over text")} data-generate-prompt="voice" />
							<div className="text-muted-foreground flex h-4 shrink-0 items-center justify-between text-[11px] tabular-nums" data-voice-words data-field-foot>
								<button type="button" className="hover:text-foreground underline-offset-2 hover:underline disabled:opacity-40" disabled={running || !(text || style || voiceLang !== "auto" || speaker || trend)} onClick={clear} data-voice-reset>
									{t("Reset form")}
								</button>
								<span>{tooLong ? t("{n} characters", { n: words }) + " / " + WS_SPEECH_MAX_CHARS : words ? t("{n} characters", { n: words }) : ""}</span>
							</div>
						</div>
					}
					controls={<>
						<div className="flex min-w-0 items-center justify-between gap-2">
							<span className="text-muted-foreground truncate text-[11px] font-semibold tracking-tight">{t("Voice & settings")}</span>
							<button
								type="button"
								onClick={openFalSettings}
								data-studio-engine={service.toLowerCase()}
								title={t("AI service settings")}
								className={cn(
									"focus-visible:ring-ring inline-flex h-5 shrink-0 items-center gap-1.5 rounded-full border px-2 text-[10px] font-medium outline-none transition-colors focus-visible:ring-2",
									hasVoiceKey === false
										? "border-amber-500/30 bg-amber-500/10 text-amber-600 hover:bg-amber-500/15 dark:text-amber-400"
										: service === "WaveSpeed"
											? "border-emerald-500/25 bg-emerald-500/10 text-emerald-600 hover:bg-emerald-500/15 dark:text-emerald-400"
											: "border-violet-500/25 bg-violet-500/10 text-violet-600 hover:bg-violet-500/15 dark:text-violet-400",
								)}
							>
								<span
									className={cn(
										"size-1.5 shrink-0 rounded-full",
										hasVoiceKey === false ? "bg-amber-500" : service === "WaveSpeed" ? "bg-emerald-500" : "bg-violet-500",
									)}
								/>
								<span>{hasVoiceKey === false ? t("Connect AI") : service}</span>
							</button>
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
										className="border-border/80 bg-background/60 placeholder:text-muted-foreground focus:border-primary/60 h-8 min-w-0 flex-1 rounded-lg border px-2.5 text-xs outline-none transition-colors"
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
				<div className="px-2 pb-2">
					<LastResult kind="voice" />
				</div>
			}
			foot={
				// 4. Create: the foot, always
				<div className="bg-card/55 border-border/80 flex shrink-0 flex-col gap-1.5 border-t px-2 pt-2 pb-2 backdrop-blur-xs" data-voice-create>
					<RunButton kind="voice" disabled={!text.trim() || tooLong} onRun={run} label={label} saved={savedTake} />
				</div>
			}
		/>
	);
}

/** Text to speech on its own (CapCut's place: Audio → Text to speech; also a card in the AI tab), on the user's WaveSpeed key. */
export function LocalGenerator({ kind }: { kind: "voice"; onPoint?: () => void }) {
	const t = useT();
	const missing = useApiKey("tts") === false;
	const projectId = useEditor((e) => e.project.getActiveOrNull()?.metadata.id ?? "");
	useEffect(() => {
		void useFal.getState().refresh();
	}, []);
	return (
		<div className="flex h-full min-h-0 flex-col pt-1" data-local-generator={kind}>
			{missing && (
				<div className="mx-2 mb-2 flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-2 text-[11px] leading-snug" data-generate-unsupported={kind}>
					<button type="button" className="text-foreground -mx-1 inline-flex min-h-6 items-center rounded-md px-1 underline-offset-2 hover:underline" onClick={openFalSettings} data-ai-open-settings>
						{t("Add a key in Settings → Services")}
					</button>
				</div>
			)}
			<VoiceForm projectId={projectId} />
		</div>
	);
}
