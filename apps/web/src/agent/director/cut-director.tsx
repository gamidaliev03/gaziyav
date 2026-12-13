"use client";

import { AiMagicIcon, AudioWave01Icon, Copy01Icon, Add01Icon, MusicNote01Icon } from "@hugeicons/core-free-icons";
import { lazy, Suspense, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { invokeAction } from "@/actions";
import { Button } from "@/components/ui/button";
import { HugeiconsIcon } from "@/components/ui/icon";
import { Progress } from "@/components/ui/progress";
import { useEditor } from "@/editor/use-editor";
import { useLang, useT } from "@/i18n";
import { processMediaAssets } from "@/media/processing";
import { importFiles, type ImportProgress } from "@/mobile/import-files";
import { directorWords } from "@/i18n/director";
import { chatBrief } from "./brief";
import { applyCut, inputs, prepareCut, type Draft } from "./edit";
import { getCutDirectorLabel } from "./open";
import { ShotPreview } from "./shot-preview";
import { buildVariations } from "./variations";
import { CanvasChoices, CutChoices, StoryExchange, frameShape, type Choice, type FrameRatio } from "./choice";
import { localFrame } from "./sequence";
import { FORMATS, readCutBrief } from "./plan";
import { DEMO } from "@/demo/flag";
import { wantsEpisode } from "@/episode/intent";
import { fitNarration, narrationTiming, splitVoiceBrief } from "./narration";
import { NarrationPanel, type VoiceState } from "./narration-panel";
import { isSpeechRequest } from "./speech-plan";

const StudioPanel = lazy(() => import("@/web/studio-panel"));
const EpisodePanel = lazy(() => import("@/episode/panel"));
const SpeechPanel = lazy(() => import("./speech-panel").then(({ SpeechPanel }) => ({ default: SpeechPanel })));

type Props = {
	sourceIds?: readonly string[];
	startCreating?: boolean;
	mobile?: boolean;
	initialBrief?: string;
	onDone?: () => void;
	onImport?: () => void;
};

export function CutDirector(props: Props) {
	const scope = useEditor((e) => [e.project.getActiveOrNull()?.metadata.id, e.scenes.getActiveSceneOrNull()?.id, e.media.getSessionToken()].join("/"), ["project", "scenes", "media"]);
	return <Composer key={JSON.stringify([scope, props.sourceIds, props.initialBrief])} {...props} />;
}

function Composer({ sourceIds, initialBrief, onDone, onImport, startCreating, mobile }: Props) {
	const editor = useEditor();
	const t = useT();
	const lang = useLang((s) => s.lang);
	const ru = lang === "ru";
	const words = directorWords[lang];
	const assets = useEditor((e) => e.media.getAssets(), ["media"]);
	const duration = useEditor((e) => e.timeline.getTotalDuration(), ["scenes", "timeline"]);
	const [ids, setSelection] = useState(sourceIds);
	const sources = useMemo(() => inputs(assets, ids), [assets, ids]);
	const visuals = sources.filter((a) => a.type !== "audio");
	const audio = sources.filter((a) => a.type === "audio");
	const [brief, setBrief] = useState(initialBrief ?? "");
	const [creating, setCreating] = useState(DEMO && !!startCreating);
	const [cartoon, setCartoon] = useState(() => !duration && !visuals.length && wantsEpisode(initialBrief ?? ""));
	const [speech, setSpeech] = useState(() => isSpeechRequest(initialBrief ?? ""));
	const speechBrief = isSpeechRequest(brief);
	const [replace, setReplace] = useState(false);
	const [musicId, setMusicId] = useState("");
	const [base, setDraft] = useState<Draft | null>(null);
	const [choice, choose] = useState<Choice>("original");
	const [answer, setAnswer] = useState<Draft | null>(null);
	const [ratio, setRatio] = useState<FrameRatio | null>(null);
	const planBox = useRef<HTMLDivElement>(null);
	const [voice, changeVoice] = useState<VoiceState | null>(null);
	const voiced = useMemo(() => base && voice?.takes ? fitNarration(base, voice.takes) : base, [base, voice?.takes]);
	const variants = useMemo(() => voiced ? buildVariations(voiced) : [], [voiced]);
	const picked = choice === "assistant" ? answer : variants.find(item => item.id === choice)?.draft;
	const draft = useMemo(() => {
		if (!picked) return null;
		if (!ratio || picked.at) return picked;
		return { ...picked, intent: { ...picked.intent, aspect: ratio }, format: FORMATS[ratio] };
	}, [picked, ratio]);
	const alternatives: Choice[] = variants.map(v => v.id);
	if (answer) alternatives.push("assistant");
	const [error, setError] = useState("");
	const [ordering, setOrdering] = useState(false);
	const [arranged, setArranged] = useState<"model" | "colour" | null>(null);
	const [working, setWorking] = useState(false);
	const [progress, setProgress] = useState<number | null>(null);
	const [reading, setReading] = useState<ImportProgress | null>(null);
	const [copied, setCopied] = useState(false);
	const [copyFallback, setCopyFallback] = useState("");
	const picker = useRef<HTMLInputElement>(null);
	const pending = useRef<AbortController | null>(null);
	const started = useRef(false);
	const intent = readCutBrief(splitVoiceBrief(brief).edit);
	const needsVoice = !!(draft && voice && (!voice.takes || narrationTiming(voice.takes, draft.fps).frames > draft.plan.frames));
	const hasPicture = visuals.length > 0;
	const canReplace = replace && duration > 0;
	const importing = !!reading;
	const presets = [
		[words.reelLabel, words.reel + (audio.length ? (words.withMusic) : "")],
		[words.filmLabel, words.film],
		[words.postLabel, words.post],
	];

	function reset() {
		pending.current?.abort();
		pending.current = null;
		setOrdering(false);
		setWorking(false);
		setProgress(null);
		choose("original");
		setRatio(null);
		setCopied(false);
		setCopyFallback("");
		setAnswer(null);
		setDraft(null);
		changeVoice(null);
		setError("");
	}
	async function arrange() {
		if (working || importing) return;
		const session = editor.media.getSessionToken();
		const revision = editor.command.getRevision();
		reset();
		setWorking(true);
		setOrdering(true);
		setArranged(null);
		const ctl = new AbortController();
		pending.current = ctl;
		try {
			const { arrangeFrames } = await import("./sequence");
			const order = await arrangeFrames(visuals, ctl.signal, value => {
				if (!ctl.signal.aborted) setProgress(value === 1 ? null : value);
			});
			ctl.signal.throwIfAborted();
			if (editor.media.getSessionToken() !== session || editor.command.getRevision() !== revision) throw new Error("stale");
			const next = [...order.ids, ...audio.map(a => a.id)];
			setSelection(next);
			setArranged(order.model ? "model" : "colour");
			await preview({ selection: next });
		} catch (err) {
			if (!ctl.signal.aborted) {
				reset();
				setError(err instanceof Error && err.message === "stale" ? "stale" : "frames");
			}
		}
	}
	async function preview({ text = brief, recut = canReplace, music = musicId, selection = ids }: {
		text?: string; recut?: boolean; music?: string; selection?: readonly string[];
	} = {}) {
		if (isSpeechRequest(text) && !importing) {
			setSpeech(true);
			return;
		}
		if (!hasPicture || importing || !text.trim()) return;
		reset();
		const ctl = new AbortController();
		pending.current = ctl;
		setWorking(true);
		try {
			const { edit, script } = splitVoiceBrief(text);
			const result = await prepareCut(editor, { brief: edit, ids: selection, replace: recut, signal: ctl.signal, musicId: music, progress: setProgress });
			if (!ctl.signal.aborted) {
				if (script !== null) changeVoice({ script, speaker: 0 });
				setDraft(result);
			}
		} catch (e) {
			if (!ctl.signal.aborted) setError(e instanceof Error ? e.message : "failed");
		} finally {
			if (!ctl.signal.aborted) setWorking(false);
		}
	}
	useEffect(() => () => pending.current?.abort(), []);
	const openBrief = useEffectEvent((text: string) => { void preview({ text }); });
	useEffect(() => {
		// An onboarding brief opens to a proposed cut only. The user commits it.
		if (!initialBrief || !hasPicture || brief !== initialBrief || started.current) return;
		started.current = true;
		openBrief(initialBrief);
		return () => { if (pending.current?.signal.aborted) started.current = false; };
	}, [initialBrief, hasPicture, brief]);

	async function add(files: File[]) {
		if (!files.length || reading) return;
		reset();
		setReading({ completed: 0, count: files.length, name: files[0].name });
		try {
			const n = await importFiles({
				editor, files, report: setReading,
				read: async (file) => (await processMediaAssets({ files: [file] }))[0],
				place: (added) => { if (ids) setSelection([...new Set([...ids, ...added.map((asset) => asset.id)])]); },
			});
			if (n === 0) setError("source");
		} catch {
			setError("source");
		} finally {
			setReading(null);
		}
	}

	function commit() {
		if (!draft || needsVoice) return;
		try {
			const { revision, start, seconds } = applyCut(editor, draft, voice?.takes);
			editor.playback.pause();
			editor.playback.seek({ time: start });
			invokeAction("timeline-zoom-fit");
			toast.success(ru ? `Смонтировано · ${seconds.toFixed(1)} с` : `Edit ready · ${seconds.toFixed(1)}s`, {
				action: {
					label: words.undo,
					onClick: () => {
						if (editor.command.getRevision() === revision && editor.media.getSessionToken() === draft.session &&
							editor.project.getActiveOrNull()?.metadata.id === draft.projectId && editor.scenes.getActiveSceneOrNull()?.id === draft.sceneId) editor.command.undo();
						else toast.info(words.newerEdits);
					},
				},
			});
			reset();
			setReplace(false);
			onDone?.();
		} catch (e) {
			reset();
			setError(e instanceof Error ? e.message : "failed");
		}
	}

	async function copy() {
		const prompt = chatBrief(sources, ru);
		try {
			await navigator.clipboard.writeText(prompt);
			setCopied(true);
			setCopyFallback("");
		} catch {
			setCopyFallback(prompt);
		}
	}

	const problems: Record<string, string> = {
		frames: words.framesError,
		picture: words.noPicture,
		source: words.noSource,
		locked: words.locked,
		stale: words.stale,
	};
	if (cartoon) {
		return <div data-cut-director="" data-no-translate="" className="min-h-0 h-full overflow-y-auto overscroll-contain">
			<Suspense fallback={<Progress aria-label={t("Cartoon")} />}>
				<EpisodePanel ru={ru} initial={brief} back={() => setCartoon(false)} onDone={() => { setCartoon(false); onDone?.(); }} />
			</Suspense>
		</div>;
	}
	const waiting = ordering ? words.comparing : reading ? `${reading.completed + 1} / ${reading.count} · ${reading.name}` : progress != null ? words.listening : words.preparing;
	return (
		<div data-cut-director="" data-no-translate="" className="text-foreground flex h-full min-h-0 min-w-0 flex-col overflow-y-auto overscroll-contain text-[13px] leading-snug">
			<div className="flex min-w-0 flex-col gap-3 px-4 pt-3 pb-4">
				{!startCreating && <div className={"gz-options mr-7 [.gz-mobile_&]:mr-0 " + (DEMO && mobile ? "[--cuts:3] " : "[--cuts:2] ") + (creating ? "[--picked:2]" : speech ? "[--picked:1]" : "[--picked:0]")}
					role="group" aria-label={t("Editing mode")}>
					<button type="button" aria-pressed={!speech && !creating} onClick={() => { setCreating(false); setSpeech(false); }}>
						{DEMO ? (ru ? "Монтаж" : "Edit") : <><HugeiconsIcon icon={AiMagicIcon} className="mr-1.5 size-4" />{getCutDirectorLabel(lang)}</>}
					</button>
					<button type="button" aria-pressed={speech} data-cut-speech="" disabled={importing}
						onClick={() => { if (working) reset(); setCreating(false); setSpeech(true); }}>
						{!DEMO && <HugeiconsIcon icon={AudioWave01Icon} className="mr-1.5 size-4" />}{t("By speech")}
					</button>
					{DEMO && mobile && <button type="button" data-cut-create="" aria-pressed={creating} disabled={importing}
						onClick={() => { if (working) reset(); setSpeech(false); setCreating(true); }}>
						{ru ? "Создать" : "Create"}
					</button>}
				</div>}
				{!DEMO && !speech && !hasPicture && !duration && !importing && (
					<Button data-episode-start="" variant="outline" className="min-h-11 whitespace-normal" onClick={() => setCartoon(true)}>
						{t("Make a cartoon without footage")}
					</Button>
				)}
				{creating ? <Suspense fallback={<Progress aria-label={ru ? "Создать" : "Create"} />}>
					<StudioPanel fromAssets={startCreating} ru={ru} initial={brief} empty={!duration} cartoon={() => setCartoon(true)} done={() => { if (!startCreating) setCreating(false); onDone?.(); }} />
				</Suspense> : speech ? <Suspense fallback={<Progress aria-label={t("By speech")} />}>
					<SpeechPanel initialQuery={speechBrief ? brief : ""} onDone={onDone} />
				</Suspense> : <>
				<div className="flex min-w-0 items-center justify-between gap-2">
					<div className="min-w-0">
						{hasPicture
							? <span className="font-medium">{ids ? (words.selected) : (words.media)} · {visuals.length}{audio.length > 0 && ` + ${audio.length} ${words.audio}`}</span>
							: <span>{words.addVisuals}</span>}
						{ids && <button type="button" className="text-primary ml-2 py-1 text-xs underline-offset-2 hover:underline" onClick={() => { reset(); setArranged(null); setSelection(undefined); }}>{words.useAll}</button>}
					</div>
					<Button type="button" size="sm" variant="outline" className="shrink-0 text-xs pointer-coarse:min-h-11" disabled={importing} onClick={() => onImport ? onImport() : picker.current?.click()}>
						<HugeiconsIcon icon={Add01Icon} />{words.addFiles}
					</Button>
					<input hidden multiple type="file" accept="video/*,image/*,audio/*" ref={picker} onChange={(e) => {
						const files = Array.from(e.currentTarget.files ?? []);
						e.currentTarget.value = "";
						void add(files);
					}} />
				</div>
				{draft ? <button type="button" data-cut-revise="" className="bg-muted/60 hover:bg-muted flex min-h-10 items-center gap-2 rounded-lg px-3 text-left pointer-coarse:min-h-11"
					onClick={() => {
						reset();
						requestAnimationFrame(() => picker.current?.closest("[data-cut-director]")?.querySelector<HTMLTextAreaElement>("[data-cut-brief]")?.focus());
					}}>
					<span className="min-w-0 flex-1 truncate"><span className="text-muted-foreground">{words.initialBrief} · </span>{brief}</span>
					<span className="text-primary shrink-0 text-xs">{words.changeBrief}</span>
				</button> : <div className="bg-background focus-within:border-primary/70 rounded-xl border p-2.5 transition-colors">
					<textarea
						value={brief}
						data-cut-brief=""
						maxLength={1000}
						rows={3}
						aria-label={words.brief}
						placeholder={words.placeholder}
						onChange={(e) => { reset(); setBrief(e.currentTarget.value); setCopied(false); }}
						onKeyDown={(e) => {
							if ((e.ctrlKey || e.metaKey) && e.key === "Enter" && !working) {
								e.preventDefault();
								void preview();
							}
						}}
						className="placeholder:text-muted-foreground w-full resize-none bg-transparent text-sm leading-normal outline-none pointer-coarse:text-base"
					/>
					<div className="flex flex-wrap gap-1.5">
						{presets.map(([label, text]) => <button key={label} type="button" disabled={importing}
							className="bg-muted text-foreground hover:bg-accent focus-visible:ring-primary rounded-md px-2 py-1.5 text-xs transition-colors focus-visible:ring-1 pointer-coarse:min-h-10"
							onClick={() => { reset(); setBrief(text); void preview({ text }); }}>{label}</button>)}
					</div>
				</div>}
				{!speechBrief && intent.music && audio.length > 1 && (
					<label className="flex min-w-0 items-center gap-2">
						<HugeiconsIcon icon={MusicNote01Icon} className="size-4 shrink-0" />
						<select aria-label={words.music} value={musicId || audio[0].id} className="bg-background min-w-0 flex-1 rounded-md border p-2" onChange={(e) => {
							setMusicId(e.currentTarget.value);
							void preview({ music: e.currentTarget.value });
						}}>
							{audio.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
						</select>
					</label>
				)}
				{!speechBrief && duration > 0 && <label className="flex cursor-pointer items-start gap-2 py-1">
					<input type="checkbox" checked={canReplace} className="accent-primary mt-0.5 size-4 shrink-0" onChange={(e) => {
						reset();
						setReplace(e.currentTarget.checked);
						void preview({ recut: e.currentTarget.checked });
					}} />
					<span>{words.replace}
						<span className="text-muted-foreground mt-0.5 block text-xs">{canReplace
							? (words.replaceHint)
							: (words.appendHint)}</span>
					</span>
				</label>}
				{(working || reading) && <div role="status" className="grid min-w-0 gap-2">
					<div className="truncate text-xs">{waiting}</div>
					<Progress aria-label={waiting} value={reading ? 100 * reading.completed / reading.count : progress == null ? null : 100 * progress} />
				</div>}
				{error && <p role="alert" className="text-destructive text-xs">{problems[error] ?? (words.error)}</p>}
				{draft && <div ref={planBox} className="grid min-w-0 gap-2">
					<CutChoices available={alternatives} selected={choice} change={choose} ru={ru} />
					<PlanPreview draft={draft} ru={ru} custom={choice === "assistant"} changeRatio={setRatio} />
					<NarrationPanel ru={ru} voice={voice} fps={draft.fps} frames={draft.plan.frames} change={next => {
						changeVoice(next);
						if (choice === "assistant") choose("original");
						setAnswer(null);
					}} />
				</div>}
				{!draft && !working && <p className="text-muted-foreground text-xs">{speechBrief
					? t("Find the words in a clip and check the cut before applying it.")
					: <>{words.onDevice} · {words.help}</>}</p>}
				<Button
					type="button"
					data-cut-action={working ? "cancel" : draft ? "apply" : "preview"}
					className="sticky bottom-1 z-10 min-h-10 w-full shrink-0 rounded-lg shadow-md pointer-coarse:min-h-11"
					disabled={importing || needsVoice || (!hasPicture && !speechBrief) || !brief.trim()}
					onClick={() => working ? reset() : draft ? commit() : void preview()}
				>
					{working ? (words.stop) : draft
						? <span className="flex flex-wrap items-center justify-center gap-x-2">
							<span>{canReplace ? words.replaceAction : draft.at ? words.append : words.build}</span>
							<span className="text-xs font-normal tabular-nums">{frameShape(draft.format)} · {Number((draft.plan.frames / draft.fps).toFixed(1))} {words.sec}</span>
						</span>
						: speechBrief ? t("Find spoken lines") : (words.preview)}
				</Button>
				{draft && !voice && visuals.length > 1 && visuals.length <= 24 && visuals.every(localFrame) && (
					<div className="text-muted-foreground flex flex-wrap items-center justify-between gap-1 text-xs">
						{arranged && <span role="status">{arranged === "model"
							? words.modelOrder
							: words.contrastOrder}</span>}
						<button type="button" data-cut-sequence="" className="text-primary rounded-md py-1.5 underline-offset-4 hover:underline pointer-coarse:min-h-11" onClick={() => {
							if (!arranged) { void arrange(); return; }
							setSelection(sourceIds);
							setArranged(null);
							void preview({ selection: sourceIds ?? inputs(assets).map(a => a.id) });
						}}>{arranged ? words.originalOrder : words.sequence}</button>
					</div>
				)}
				{draft ? !voice && <StoryExchange key={choice + (ratio ?? "")} base={draft} ru={ru} useAnswer={value => {
					setAnswer(value);
					choose("assistant");
					requestAnimationFrame(() => planBox.current?.scrollIntoView({ block: "nearest" }));
				}} /> : <details className="text-muted-foreground text-xs">
					<summary className="cursor-pointer py-1">{words.external}</summary>
					<p className="mt-2">{words.copyHint}</p>
					<Button variant="outline" className="text-foreground mt-2 text-xs" onClick={copy}><HugeiconsIcon icon={Copy01Icon} />{copied ? (words.copied) : (words.copy)}</Button>
					{copyFallback && <textarea readOnly className="mt-2 w-full" aria-label={words.prompt} value={copyFallback} onFocus={(e) => e.currentTarget.select()} />}
				</details>}
				</>}
			</div>
		</div>
	);
}

function PlanPreview({ draft, ru, changeRatio, custom }: {
	draft: Draft;
	ru: boolean;
	custom: boolean;
	changeRatio: (ratio: FrameRatio) => void;
}) {
	const assets = useEditor((e) => e.media.getAssets(), ["media"]);
	const { plan, fps, intent, byId, music, bpm } = draft;
	const words = directorWords[ru ? "ru" : "en"];
	const seconds = (frames: number) => `${(frames / fps).toFixed(1)} ${words.sec}`;
	const pace = ru ? { fast: "Быстро", steady: "Ровно", slow: "Спокойно" }[intent.pace] : intent.pace;
	return (
		<div data-cut-plan="" className="bg-muted/60 grid min-w-0 gap-2 rounded-xl p-3 text-xs motion-safe:animate-in motion-safe:fade-in">
			<div role="status" className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
				<strong className="text-sm tabular-nums">{seconds(plan.frames)}</strong>
				<span>{custom ? words.customTiming : pace}</span>
				<span>{words.shots} · {plan.shots.length}</span>
			</div>
			<ShotPreview draft={draft} assets={assets} ru={ru} />
			<CanvasChoices draft={draft} ru={ru} change={changeRatio} />
			{intent.title && <p className="break-words">«{intent.title}»</p>}
			{intent.mute && <p>{music ? words.muteSource : words.mute}</p>}
			{music && <p className="break-words">{music.asset.name} · {seconds(Math.min(music.count, plan.frames))} · {bpm ? `≈ ${bpm} BPM` : words.noBeat}</p>}
			{intent.music && !music && <p>{words.noMusic}</p>}
			{plan.frames < plan.target && <p>{words.shorter}</p>}
			<details>
				<summary className="text-muted-foreground cursor-pointer py-1">{words.order}</summary>
				<ol className="mt-2 grid gap-1">
					{plan.shots.map((shot) => <li key={shot.at} className="flex min-w-0 gap-2">
						<span className="text-muted-foreground shrink-0 tabular-nums">{seconds(shot.at)}</span>
						<span className="min-w-0 flex-1 truncate">{byId.get(shot.id)?.name}</span>
						<span className="shrink-0 tabular-nums">{seconds(shot.frames)}</span>
					</li>)}
				</ol>
			</details>
		</div>
	);
}
