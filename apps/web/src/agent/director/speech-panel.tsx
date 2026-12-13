"use client";

import { ArrowDown01Icon, PlayIcon, StopIcon } from "@hugeicons/core-free-icons";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { HugeiconsIcon } from "@/components/ui/icon";
import { Progress } from "@/components/ui/progress";
import { DEMO } from "@/demo/flag";
import { useEditor } from "@/editor/use-editor";
import { t, useLang, useT } from "@/i18n";
import { directorWords } from "@/i18n/director";
import { deviceClass } from "@/mobile/device-class";
import { transcriptionService } from "@/services/transcription/service";
import { isCutReviewCurrent, undoReviewedCuts } from "@/silence/remove";
import type { ElementRef } from "@/timeline";
import { MAIN_TRACK_NAME } from "@/timeline/placement/main-track";
import { DEFAULT_TRACK_NAMES } from "@/timeline/tracks";
import { browserSpeechModel } from "@/transcribe/browser-model";
import { loadLanguage } from "@/transcribe/prefs";
import { transcribeTimeline } from "@/transcribe/timeline";
import { TRANSCRIPTION_LANGUAGES } from "@/transcription/supported-languages";
import { TICKS_PER_SECOND } from "@/wasm";
import {
	applySpeechCut, captureSpeech, isSpeechCurrent, prepareSpeechCut, previewSpeechCut,
	previewSpeechRange, type SpeechCut, type SpeechRange, type SpeechScope,
} from "./speech-edit";
import {
	findSpeech, makeSpeechPrompt, readSpeechReply, speechCuts, speechPhrases,
	type SpeechExchange, type SpeechPhrase,
} from "./speech-plan";
import { Review, type SubtitleReview } from "./subtitle-review";
import "./speech-panel.css";

const defaultTracks = new Set([MAIN_TRACK_NAME, ...Object.values(DEFAULT_TRACK_NAMES)]);

function clock(seconds: number, digits = 1) {
	const scale = 10 ** digits;
	const units = Math.round(seconds * scale);
	const whole = Math.floor(units / scale);
	return Math.floor(whole / 60) + ":" + String(whole % 60).padStart(2, "0") + "." + String(units % scale).padStart(digits, "0");
}

// A single frame can round to 0.0 s. Keep its endpoints and the cut total visible.
function shortRange({ start, end }: SpeechRange) {
	return Math.round((end - start) * 1000) < 100;
}

function rangeClock(range: SpeechRange) {
	const digits = shortRange(range) ? 3 : 1;
	return clock(range.start, digits) + " – " + clock(range.end, digits);
}

function cutSeconds(plan: SpeechCut) {
	return plan.seconds.toFixed(plan.ranges.some(shortRange) ? 3 : 1);
}

function problem(error: unknown) {
	const message = error instanceof Error ? error.message : "";
	switch (message) {
		case "stale": return t("The timeline changed. Recognize the clip again.");
		case "subtitle-invalid": return t("Choose a valid SRT or VTT file in UTF-8.");
		case "subtitle-large": return t("Choose a subtitle file up to 2 MB.");
		case "subtitle-overlap": return t("Some subtitles overlap. Check their times and reopen the file.");
		case "subtitle-outside": return t("No subtitles match this clip. Use times from the start of the source file.");
		case "source": return t("Choose a clip with readable audio.");
		case "locked": return t("Unlock the affected tracks to make this cut.");
		case "empty": return t("There is no time to remove in this selection.");
		case "whole": return t("Keep part of the edit. Select fewer lines.");
		case "audio": return t("Could not play this preview. Try again.");
		case "Speech recognition is already running.":
		case "Couldn't download the speech model. Check your connection.":
		case "Gaziyav's local server is not responding. Restart Gaziyav.": return t(message);
		default: return t("Could not recognize the clip. Check the audio and try again.");
	}
}

type Source = { ref: ElementRef; name: string; start: number };
type Task = { scope: SpeechScope; stage: string; percent?: number };
type Transcript = { scope: SpeechScope; phrases: SpeechPhrase[]; review?: SubtitleReview };

export function SpeechPanel({ initialQuery, onDone }: { initialQuery: string; onDone?: () => void }) {
	const editor = useEditor();
	const t = useT();
	const ru = useLang(s => s.lang === "ru");
	const tracks = useEditor(e => e.scenes.getActiveSceneOrNull()?.tracks, ["scenes", "timeline"]);
	const assets = useEditor(e => e.media.getAssets(), ["media"]);
	const selection = useEditor(e => e.selection.getSelectedElements(), ["selection"]);
	// The mobile sheet covers the timeline. The same source picker also works in a modal.
	const sources = useMemo(() => {
		const list: Source[] = [];
		if (!tracks) return list;
		const media = new Map(assets.map(asset => [asset.id, asset]));
		for (const track of [tracks.main, ...tracks.overlay, ...tracks.audio]) {
			for (const clip of track.elements) {
				if (clip.type !== "video" && !(clip.type === "audio" && clip.sourceType === "upload")) continue;
				const asset = media.get(clip.mediaId);
				if (!asset?.file?.size || asset.hasAudio === false || asset.type === "image" || clip.duration <= 0) continue;
				list.push({ ref: { trackId: track.id, elementId: clip.id }, name: clip.name, start: clip.startTime / TICKS_PER_SECOND });
			}
		}
		return list.sort((a, b) => a.start - b.start);
	}, [tracks, assets]);
	const [choice, choose] = useState("");
	const target = sources.find(s => s.ref.elementId === (choice || (selection.length === 1 ? selection[0].elementId : "")))
		?? (!choice && sources.length === 1 ? sources[0] : undefined);
	const [language, setLanguage] = useState(() => loadLanguage(DEMO && useLang.getState().code === "ru" ? "ru" : "auto"));
	const [task, setTask] = useState<Task | null>(null);
	const [failed, setFailed] = useState<{ scope: SpeechScope; review: SubtitleReview } | null>(null);
	const [result, setResult] = useState<Transcript | null>(null);
	const [error, setError] = useState("");
	const controller = useRef<AbortController | null>(null);
	const subtitleInput = useRef<HTMLInputElement>(null);
	const scope = task?.scope ?? result?.scope ?? failed?.scope;

	function clear(message = "") {
		controller.current?.abort();
		controller.current = null;
		setTask(null);
		setResult(null);
		setFailed(null);
		setError(message);
	}
	useEffect(() => () => controller.current?.abort(), []);
	useEffect(() => {
		if (!scope) return;
		const check = () => {
			if (!isSpeechCurrent(editor, scope)) clear(problem(new Error("stale")));
		};
		const release = [editor.media, editor.scenes, editor.timeline, editor.project].map(manager => manager.subscribe(check));
		return () => release.forEach(off => off());
	}, [editor, scope]);

	async function readLines(subtitles?: File) {
		if (!target || controller.current) return;
		const run = new AbortController();
		controller.current = run;
		choose(target.ref.elementId);
		setFailed(null);
		setError("");
		try {
			const scope = captureSpeech(editor, target.ref);
			if (subtitles) {
				if (subtitles.size > 2_000_000) throw new Error("subtitle-large");
				if (!/\.(srt|vtt)$/i.test(subtitles.name) || !subtitles.size) throw new Error("subtitle-invalid");
				setTask({ scope, stage: "Reading subtitles" });
				const [{ subtitlePhrases }, { checkDelivery }, bytes] = await Promise.all([
					import("./speech-subtitles"), import("@/subtitles/delivery-check"), subtitles.arrayBuffer(),
				]);
				run.signal.throwIfAborted();
				if (!isSpeechCurrent(editor, scope)) throw new Error("stale");
				const input = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
				const duration = scope.asset.duration;
				const report = checkDelivery(input, duration && duration > 0 ? Math.round(duration * 1000) : undefined);
				const review = { name: subtitles.name, report };
				try {
					const phrases = subtitlePhrases({ fileName: subtitles.name, input, clip: scope.clip });
					setResult({ scope, phrases, review });
				} catch (error) {
					if (report.issues.length) setFailed({ scope, review });
					throw error;
				}
				return;
			}
			setTask({ scope, stage: "Preparing audio" });
			const transcript = await transcribeTimeline({
				editor, target: target.ref, language, signal: run.signal,
				onProgress(stage, fraction) {
					if (run.signal.aborted) return;
					const percent = fraction && Number.isFinite(fraction) ? Math.min(100, Math.round(fraction * 100)) : undefined;
					setTask({ scope, stage: stage === "Sending audio" ? "Preparing audio" : stage, percent });
				},
			});
			run.signal.throwIfAborted();
			if (!isSpeechCurrent(editor, scope)) throw new Error("stale");
			if (transcript.source !== "clip") throw new Error("source");
			const phrases = speechPhrases(transcript, ru);
			if (!phrases.length) setError(t("No lines found. Check the language or choose another clip."));
			else setResult({ scope, phrases });
		} catch (err) {
			if (run.signal.aborted || (err instanceof Error && err.name === "AbortError")) return;
			const fileIssue = subtitles && (!(err instanceof Error) || !/^(subtitle-|stale$|source$)/.test(err.message));
			setError(problem(fileIssue ? new Error("subtitle-invalid") : err));
		} finally {
			if (controller.current === run) {
				controller.current = null;
				setTask(null);
			}
		}
	}

	if (result && target) return <Lines transcript={result} name={target.name} initialQuery={initialQuery}
		back={() => clear()} done={() => { clear(); choose(""); onDone?.(); }} />;
	const model = DEMO ? browserSpeechModel(deviceClass()) : null;
	return <section data-speech-panel="" className="gz-speech">
		{initialQuery && <p className="gz-speech-hint line-clamp-2" title={initialQuery}>{initialQuery}</p>}
		{!sources.length ? <p className="gz-speech-hint" role="status">
			{t("Add a video or audio clip with speech to the timeline, then open By speech.")}
		</p> : <>
			<label>{t("Timeline clip")}
				<select data-speech-source="" disabled={!!task} value={target?.ref.elementId ?? ""}
					onChange={e => { choose(e.currentTarget.value); clear(); }}>
					{!target && <option value="" disabled>{t("Choose a clip with speech")}</option>}
					{sources.map(({ ref, start, name }) => <option key={ref.elementId} value={ref.elementId}>{clock(start)} · {name}</option>)}
				</select>
				<HugeiconsIcon icon={ArrowDown01Icon} aria-hidden="true" />
			</label>
			<label>{t("Spoken language")}
				<select data-speech-language="" disabled={!!task} value={language}
					onChange={e => { setLanguage(e.currentTarget.value); setError(""); }}>
					<option value="auto">{t("Auto detect")}</option>
					{TRANSCRIPTION_LANGUAGES.map(lang => <option key={lang.code} value={lang.code}>{t(lang.name)}</option>)}
				</select>
				<HugeiconsIcon icon={ArrowDown01Icon} aria-hidden="true" />
			</label>
			{failed && <Review review={failed.review} expanded />}
			{task ? <div role="status" className="grid gap-2">
				<p>{t(task.stage)} {task.percent != null && task.percent + "%"}</p>
				<Progress aria-label={t(task.stage)} value={task.percent ?? null} />
			</div> : error ? <p role="alert">{error}</p> : <p className="gz-speech-hint">
				{model && transcriptionService.loadedModel !== model.id
					? t("First download ≈ {size} MB. Audio stays on this device.", { size: model.megabytes })
					: t("Free on this device. Audio stays here.")}
			</p>}
			<Button disabled={!target && !task} data-speech-recognize="" onClick={() => task ? clear() : void readLines()}>
				{task ? t("Cancel") : t("Recognize speech")}
			</Button>
			{!task && target && <>
				<input ref={subtitleInput} data-speech-file="" type="file" hidden accept=".srt,.vtt,text/vtt,application/x-subrip"
					onChange={event => {
						const file = event.currentTarget.files?.[0];
						event.currentTarget.value = "";
						if (file) void readLines(file);
					}} />
				<button type="button" data-speech-subtitles="" className="gz-speech-link"
					onClick={() => subtitleInput.current?.click()}>
					{t("Open subtitles · SRT or VTT")}
				</button>
			</>}
		</>}
	</section>;
}

const PAGE = 30;

function Lines({ transcript, name, initialQuery, back, done }: {
	transcript: Transcript; name: string; initialQuery: string; back: () => void; done: () => void;
}) {
	const t = useT();
	const lang = useLang(s => s.lang);
	const ru = lang === "ru";
	const editor = useEditor();
	const { scope, phrases } = transcript;
	const [query, setQuery] = useState(initialQuery);
	const search = useRef<HTMLInputElement>(null);
	function filterLines(value: string) {
		stop();
		setError("");
		setLimit(PAGE);
		setQuery(value);
	}
	const [limit, setLimit] = useState(PAGE);
	const matches = useMemo(() => findSpeech(phrases, query), [phrases, query]);
	const [chosen, setChosen] = useState<string[] | null>(null);
	const ids = chosen ?? matches.suggested;
	const [error, setError] = useState("");
	const [plan, setPlan] = useState<SpeechCut | null>(null);
	const [playing, setPlaying] = useState("");
	const pending = useRef<AbortController | null>(null);
	const root = useRef<HTMLElement>(null);
	const applied = useRef(false);
	const selected = useMemo(() => new Set(ids), [ids]);
	const canCut = phrases.length > 1;
	// Timings and cut ranges are sorted. Walk once, even on a long interview.
	const removed = useMemo(() => {
		let i = 0;
		return plan?.ranges.map(range => {
			const text: string[] = [];
			while (i < phrases.length && phrases[i].start < range.end) {
				const phrase = phrases[i++];
				if (selected.has(phrase.id) && phrase.end > range.start) text.push(phrase.text);
			}
			return text.join(" ");
		});
	}, [phrases, selected, plan]);

	function stop() {
		pending.current?.abort();
		pending.current = null;
		setPlaying("");
	}
	useEffect(() => {
		const hide = () => { if (document.hidden) stop(); };
		document.addEventListener("visibilitychange", hide);
		return () => {
			document.removeEventListener("visibilitychange", hide);
			pending.current?.abort();
		};
	}, []);
	useEffect(() => {
		root.current?.focus({ preventScroll: true });
		root.current?.closest("[data-cut-director]")?.scrollTo({ top: 0 });
	}, [plan]);

	async function listen({ id, play }: { id: string; play: (signal: AbortSignal) => Promise<void> }) {
		stop();
		if (id === playing) return;
		setError("");
		const run = new AbortController();
		pending.current = run;
		setPlaying(id);
		try {
			await play(run.signal);
		} catch (e) {
			if (!run.signal.aborted) setError(problem(e));
		} finally {
			if (pending.current === run) stop();
		}
	}

	function review(selection: string[]) {
		stop();
		setError("");
		if (selection.length === phrases.length) {
			setError(t("Keep at least one line in the clip."));
			return;
		}
		try {
			setPlan(prepareSpeechCut(editor, scope, speechCuts(phrases, selection, ru)));
		} catch (err) {
			setError(problem(err));
		}
	}

	function commit() {
		if (!plan || applied.current) return;
		stop();
		try {
			applied.current = true;
			const review = applySpeechCut(editor, plan);
			const session = editor.media.getSessionToken();
			const project = editor.project.getSessionRevision();
			const revision = editor.command.getRevision();
			toast.success(t("Removed {seconds} s", { seconds: cutSeconds(plan) }), {
				action: { label: directorWords[lang].undo, onClick() {
					if (project === editor.project.getSessionRevision() && session === editor.media.getSessionToken()
						&& revision === editor.command.getRevision() && isCutReviewCurrent(editor, review)) {
						undoReviewedCuts(editor, review);
					} else toast.info(directorWords[lang].newerEdits);
				} },
			});
			done();
		} catch (err) {
			applied.current = false;
			setError(problem(err));
		}
	}

	return <section ref={root} data-speech-panel="" tabIndex={-1} className="gz-speech">
		<div className="gz-speech-row">
			<strong className="truncate">{name}</strong>
			<button className="gz-speech-link" type="button" onClick={() => {
				stop(); setError(""); if (plan) setPlan(null); else back();
			}}>{plan ? t("Edit selection") : t("Change clip")}</button>
		</div>
		{!plan && transcript.review && <Review review={transcript.review} />}
		{plan ? <>
			<p data-speech-tracks=""><strong>{t("Affected tracks")}</strong> · {plan.trackNames.map(name => defaultTracks.has(name) ? t(name) : name).join(" · ")}</p>
			<p className="gz-speech-hint">{t("Preview plays the clip alone, up to a second on either side.")}</p>
			<ol className="gz-speech-list">
				{plan.ranges.map((range, i) => {
					const id = "join-" + i;
					const active = playing === id;
					const playLabel = t("Play join");
					const stopLabel = t("Stop");
					return <li key={id}>
						<div className="gz-speech-text">
							<small>{rangeClock(range)}</small>
							<span>{removed?.[i]}</span>
						</div>
						<button type="button" className="gz-speech-play" data-speech-join={i} aria-pressed={active}
							aria-label={(active ? stopLabel : playLabel) + " · " + clock(range.start, shortRange(range) ? 3 : 1)}
							onClick={() => void listen({ id, play: signal => previewSpeechCut(editor, plan, signal, i) })}>
							<HugeiconsIcon icon={active ? StopIcon : PlayIcon} />
							<span aria-hidden={active}>{playLabel}</span>
							<span aria-hidden={!active}>{stopLabel}</span>
						</button>
					</li>;
				})}
			</ol>
			<p className="gz-speech-hint">{t("One undo restores the whole edit.")}</p>
		</> : <>
			<input ref={search} type="text" role="searchbox" inputMode="search" data-speech-query="" aria-label={t("Find spoken lines")} spellCheck={false}
				placeholder={t("Search or “remove a take”")} maxLength={1000} value={query}
				onChange={e => filterLines(e.currentTarget.value)} />
			<div className="gz-speech-row">
				<p role="status">{t("Lines found · {count}", { count: matches.matches.length })}</p>
				{ids.length > 0 && <button type="button" className="gz-speech-link" onClick={() => { stop(); setChosen([]); setError(""); }}>{t("Clear selection")}</button>}
			</div>
			{query && !matches.matches.length
				? <button type="button" className="gz-speech-link" onClick={() => { filterLines(""); search.current?.focus(); }}>{t("Show all lines")}</button>
				: <p className="gz-speech-hint">{canCut ? t("Mark lines to cut. Listen to the clip alone, up to 15 s per line.")
					: t("Only one line. Listen or choose a longer clip to cut by speech.")}</p>}
			<ol className="gz-speech-list">
				{matches.matches.slice(0, limit).map(p => <li key={p.id} data-marked={selected.has(p.id)}>
					{canCut ? <label>
						<input type="checkbox" checked={selected.has(p.id)} data-speech-line={p.id} onChange={e => {
							stop(); setError("");
							setChosen(e.currentTarget.checked ? [...ids, p.id] : ids.filter(id => id !== p.id));
						}} />
						<span className="gz-speech-text"><small>{rangeClock(p)}</small>{p.text}</span>
					</label> : <span className="gz-speech-text"><small>{rangeClock(p)}</small>{p.text}</span>}
					<button type="button" className="gz-speech-play" data-speech-play={p.id} aria-pressed={playing === p.id}
						aria-label={(playing === p.id ? t("Stop") : t("Listen")) + " · " + p.text}
						onClick={() => void listen({ id: p.id, play: signal => previewSpeechRange(editor, scope, p, signal) })}>
						<HugeiconsIcon icon={playing === p.id ? StopIcon : PlayIcon} />
					</button>
				</li>)}
			</ol>
			{matches.matches.length > limit && <button type="button" className="gz-speech-link" onClick={() => setLimit(n => n + PAGE)}>{t("More lines")}</button>}
			{ids.length > 0 && <SpeechChat key={JSON.stringify(ids)} phrases={phrases} ids={ids} ru={ru}
				propose={next => { setChosen(next); review(next); }} />}
		</>}
		<div className="gz-speech-action" data-reviewing={!!plan}>
			{error && <p role="alert">{error}</p>}
			{(plan || ids.length > 0) && <Button data-speech-action={plan ? "apply" : "review"}
				onClick={() => plan ? commit() : review(ids)}>
				{plan ? t("Cut {seconds} s", { seconds: cutSeconds(plan) }) : t("Review selected · {count}", { count: ids.length })}
			</Button>}
		</div>
	</section>;
}

function SpeechChat({ phrases, ids, ru, propose }: {
	phrases: SpeechPhrase[]; ids: string[]; ru: boolean; propose: (next: string[]) => void;
}) {
	const t = useT();
	const [exchange, setExchange] = useState<SpeechExchange | null>(null);
	const [manual, setManual] = useState(false);
	const [reply, setReply] = useState("");
	const [error, setError] = useState("");
	async function copy() {
		setError("");
		try {
			const request = exchange ?? makeSpeechPrompt(phrases, ids, ru);
			setExchange(request);
			try {
				await navigator.clipboard.writeText(request.prompt);
				setManual(false);
			} catch {
				setManual(true);
			}
		} catch (e) {
			if (e instanceof Error) setError(e.message);
		}
	}
	function read() {
		if (!exchange) return;
		try {
			const next = readSpeechReply(exchange, reply, ru);
			if (next.length) propose(next);
			else { setExchange(null); setReply(""); setError(t("The chat suggested keeping these lines.")); }
		} catch (e) {
			if (e instanceof Error) setError(e.message);
		}
	}
	return <details className="gz-exchange">
		<summary>{t("Ask ChatGPT or Claude about these lines")}</summary>
		<div className="gz-exchange-body">
			<p>{t("Copy only the marked text into your chat. No audio is shared.")}</p>
			<div className="gz-exchange-actions">
				<button type="button" data-speech-copy="" onClick={() => void copy()}>
					{exchange && !manual ? t("Copied") : t("Copy selected lines · {count}", { count: ids.length })}
				</button>
			</div>
			{exchange && <>
				{manual && <textarea readOnly value={exchange.prompt} aria-label={t("Chat request")} onFocus={e => e.currentTarget.select()} />}
				<label>{t("Reply from chat")}
					<textarea data-speech-reply="" value={reply} spellCheck={false} autoCorrect="off" autoCapitalize="off"
						placeholder={t("Paste the JSON reply")} onChange={e => { setError(""); setReply(e.currentTarget.value); }} />
				</label>
				<button type="button" data-speech-import="" className="gz-import-story" disabled={!reply.trim()} onClick={read}>{t("Review the suggestion")}</button>
			</>}
			{error && <p role="alert">{error}</p>}
		</div>
	</details>;
}
