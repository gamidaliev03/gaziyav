"use client";

import { t } from "@/i18n";
import { normalizeVoice } from "@/web/local/tts-input";
import { TTS_APP_FILES_ERROR } from "@/web/local/tts-models";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { invokeAction } from "@/actions";
import { useEditor } from "@/editor/use-editor";
import { registerAudioPreview, stopPreviews } from "@/preview/audio-focus";
import { generateUUID } from "@/utils/id";
import { mediaTime } from "@/wasm";
import { addEpisode, episodeScope } from "./edit";
import { ACTIONS, episodePrompt, hasOwnDialogue, planEpisode, readEpisode, suggestedRoles, type Episode, type Scene } from "./plan";
import { playLine, voiceSession, type PlayingLine } from "./audition";
import { Preview } from "./preview";
import "./panel.css";

type Props = { ru: boolean; initial: string; back: () => void; onDone: () => void };

export default function EpisodePanel({ ru, initial, back, onDone }: Props) {
	const editor = useEditor();
	const [scope] = useState(() => episodeScope(editor));
	const [brief, setBrief] = useState(initial || (ru ? "Семейство табуреток" : "A family of stools"));
	const [first] = useState(() => {
		try { return { film: planEpisode(brief, ru), issue: "" }; }
		catch (error) {
			const issue = error instanceof Error ? error.message : t("Could not read this script.");
			return { film: null, issue };
		}
	});
	const [script, setScript] = useState(brief);
	const [film, setFilm] = useState(first.film);
	const [roles, setRoles] = useState(() => film ? suggestedRoles(film) : []);
	const [index, select] = useState(0);
	const [music, setMusic] = useState(true);
	const [voice, setVoice] = useState(false);
	const [renderLines] = useState(() => voiceSession());
	const [playback, play] = useState<"story" | "loading" | PlayingLine | null>(null);
	const audition = useRef<AbortController | null>(null);
	const [progress, report] = useState(0);
	const run = useRef<AbortController | null>(null);
	useEffect(() => () => run.current?.abort(), []);

	const [issue, warn] = useState(first.issue);
	const [sending, setSending] = useState(false);
	const [storyOpen, openStory] = useState(!first.film);
	const [exchange, propose] = useState<{ request: string; prompt: string }>();
	const [response, answer] = useState("");
	const [copied, confirmCopy] = useState(false);
	const [source, setSource] = useState<"script" | "chat" | "edit">("script");
	const actions = ru ? ["Вместе", "Прыжок", "Гонка", "Прятки", "Пирамида", "Танец", "Дома"]
		: ["Together", "Jump", "Race", "Hide", "Stack", "Dance", "Home"];
	const scene = film?.scenes[index];
	const role = roles[index];
	const listening = playback !== null && playback !== "story";
	const preparing = playback === "loading";
	const stop = useCallback(() => {
		audition.current?.abort();
		audition.current = null;
		play(null);
	}, []);
	const duration = film ? film.scenes.reduce((sum, s) => sum + Math.round(s.seconds * 10), 0) / 10 : 0;
	const invalid = duration > 36 || film?.scenes.some(s => !s.line.trim());
	const dirty = !film || script !== brief;
	useEffect(() => {
		if (!listening) return;
		const stopLine = () => { if (audition.current) stop(); };
		const unregister = registerAudioPreview(stopLine);
		const hide = () => { if (document.hidden) stopLine(); };
		document.addEventListener("visibilitychange", hide);
		window.addEventListener("pagehide", stopLine);
		return () => {
			unregister();
			document.removeEventListener("visibilitychange", hide);
			window.removeEventListener("pagehide", stopLine);
			stopLine();
		};
	}, [listening, index, scene?.line, role, voice, dirty, stop]);
	const voiceErrors = useMemo(() => {
		if (!film || !voice) return [];
		return film.scenes.map(({ line }) => {
			try { normalizeVoice(line); return false; }
			catch { return true; }
		});
	}, [film, voice]);
	const voiceIssue = voiceErrors[index] ? index : voiceErrors.indexOf(true);
	const blocked = voiceIssue >= 0;
	function voiceError(error: unknown) {
		if (error instanceof Error && error.message === TTS_APP_FILES_ERROR) return t(TTS_APP_FILES_ERROR);
		if (error instanceof Error && /^[А-ЯЁ]/u.test(error.message)) {
			return ru ? error.message : t("Voice unavailable. Check your connection or add scenes without voice.");
		}
	}
	async function listen() {
		if (audition.current) return stop();
		if (!voice || sending || dirty || !scene || !role || run.current || voiceErrors[index]) return;
		editor.playback.pause();
		stopPreviews();
		const controller = new AbortController();
		const { signal } = controller;
		audition.current = controller;
		play("loading");
		report(0);
		warn("");
		try {
			await playLine({
				signal,
				load: async () => (await renderLines({
					lines: [scene.line], roles: [role], signal, progress: report,
				}))[0],
				started: play,
			});
		} catch (error) {
			if (signal.aborted) return;
			warn(voiceError(error) ?? (t("Could not play this voice. Tap Listen to retry.")));
		} finally {
			if (audition.current === controller) stop();
		}
	}
	function clearExchange() {
		propose(undefined);
		answer("");
		confirmCopy(false);
		warn("");
	}
	function update({ next, via, at = 0 }: { next: Episode; via: typeof source; at?: number }) {
		clearExchange();
		if (via !== "edit") {
			stop();
			openStory(false);
			const sameLines = film && film.scenes.length === next.scenes.length &&
				next.scenes.every((s, i) => s.line === film.scenes[i].line);
			if (via !== "chat" || !sameLines) setRoles(suggestedRoles(next));
		}
		setSource(via);
		select(at);
		setFilm(next);
		setScript(brief);
	}
	function change(patch: Partial<Scene>) {
		if (!film) return;
		const scenes = film.scenes.map((s, i) => i === index ? { ...s, ...patch } : s);
		update({ next: { ...film, scenes }, via: "edit", at: index });
	}
	function replaceStory() {
		try { update({ next: planEpisode(brief, ru), via: "script" }); }
		catch (error) { if (error instanceof Error) warn(error.message); }
	}
	function ask() {
		clearExchange();
		const request = generateUUID();
		try { propose({ request, prompt: episodePrompt(brief, ru, request) }); }
		catch (error) { if (error instanceof Error) warn(error.message); }
	}
	function cancel() {
		run.current?.abort();
		run.current = null;
		setSending(false);
	}
	async function commit() {
		if (!film || invalid || blocked || sending || run.current || dirty || preparing) return;
		stop();
		const controller = new AbortController();
		run.current = controller;
		setSending(true);
		report(0);
		warn("");
		try {
			const takes = voice ? await renderLines({
				lines: film.scenes.map(s => s.line), roles, signal: controller.signal, progress: report,
			}) : [];
			controller.signal.throwIfAborted();
			const revision = addEpisode(editor, scope, film, music, takes);
			editor.playback.pause();
			editor.playback.seek({ time: mediaTime({ ticks: 0 }) });
			invokeAction("timeline-zoom-fit");
			toast.success(film.title, {
				className: "gz-timeline-notice",
				action: {
					label: ru ? "Отменить" : "Undo",
					onClick: () => {
						if (scope && editor.command.getRevision() === revision && editor.media.getSessionToken() === scope.session &&
							editor.project.getActiveOrNull()?.metadata.id === scope.projectId && editor.scenes.getActiveSceneOrNull()?.id === scope.sceneId) {
							editor.command.undo();
						} else toast.info(t("The project changed."));
					},
				},
			});
			onDone();
		} catch (error) {
			if (controller.signal.aborted) return;
			cancel();
			const message = voice && voiceError(error);
			if (message) return warn(message);
			warn(error instanceof Error && error.message === "stale"
				? t("The project changed. Reopen in an empty project.")
				: t("Could not add the scenes. Try without music."));
		}
	}
	return <section className="ep" data-episode="" aria-busy={sending}>
		<div className="ep-title">
			<button type="button" onClick={back} disabled={sending}>{ru ? "Назад" : "Back"}</button>
			<strong title={film?.title}>{film?.title ?? t("Cartoon")}</strong>
		</div>
		{film && <Preview film={film} index={index} select={select} ru={ru} playback={playback} play={play} stop={stop} />}
		<div className="ep-form">
			{film && scene && <fieldset disabled={sending || dirty}>
				<div className="ep-line">
					<input aria-label={ru ? "Реплика" : "Line"} data-episode-line="" value={scene.line} maxLength={48}
						onChange={e => change({ line: e.target.value })} />
					{voice && <button type="button" data-episode-listen="" onClick={listen}
						disabled={!listening && voiceErrors[index]}
						title={listening ? t("Stop preview") : t("Preview this line · up to 44 MB")}>
						{preparing ? (ru ? "Отмена" : "Cancel") : listening ? (ru ? "Стоп" : "Stop") : (ru ? "Слушать" : "Listen")}
					</button>}
				</div>
				<div className="ep-tools">
					<select aria-label={ru ? "Действие" : "Action"} value={scene.action}
						onChange={e => {
							const action = ACTIONS.find(item => item === e.target.value);
							if (action) change({ action });
						}}>
						{ACTIONS.map((name, i) => <option key={name} value={name}>{actions[i]}</option>)}
					</select>
					<label>{scene.seconds.toFixed(1)} {ru ? "с" : "s"}
						<input type="range" aria-label={t("Scene length")} min="1" max="6" step="0.1"
							value={scene.seconds} onChange={e => change({ seconds: Number(e.target.value) })} />
					</label>
				</div>
				<div className="ep-tools ep-sound">
					<label><input type="checkbox" checked={music} onChange={e => setMusic(e.target.checked)} />{ru ? "Музыка" : "Music"}</label>
					<div className="ep-voice">
						<label><input data-episode-voice="" type="checkbox" checked={voice} onChange={e => { setVoice(e.target.checked); warn(""); }} />{ru ? "Голос" : "RU voice"}</label>
						{voice && <select data-episode-speaker="" value={role}
							aria-label={t("Speaker in this scene")}
							onChange={e => {
								const next = e.target.value;
								if (next !== "mom" && next !== "dad" && next !== "kid") return;
								setRoles(old => old.map((value, i) => i === index ? next : value));
							}}>
							<option value="dad">{t("Dad")}</option>
							<option value="mom">{t("Mom")}</option>
							<option value="kid">{t("Child")}</option>
						</select>}
					</div>
					<select aria-label={ru ? "Формат" : "Aspect ratio"} value={film.portrait ? "9:16" : "16:9"}
						onChange={e => update({ next: { ...film, portrait: e.target.value === "9:16" }, via: "edit", at: index })}>
						<option>16:9</option><option>9:16</option>
					</select>
				</div>
			</fieldset>}
			{blocked && !invalid && <p role="alert">#{voiceIssue + 1} · {t("For narration, use Russian text and spell out numbers.")}</p>}

			{invalid && <p role="alert">{t("Fill each line. Keep the total at 36 seconds or less.")}</p>}
			{!dirty && <div className="ep-confirm">
				<button type="button" data-episode-apply="" className="ep-main" disabled={invalid || blocked || sending || preparing} onClick={commit}>
					{sending ? t("Adding scenes…") : voice ? (ru ? "Озвучить · до 44 МБ" : "Add voice · up to 44 MB") : (ru ? `На таймлайн · ${duration} с` : `Add to timeline · ${duration}s`)}
				</button>
				{(sending && voice || preparing) && <div className="ep-work" role="status">
					{progress < 0.5 ? t("Preparing voice…") : preparing ? (t("Voicing line…")) : t("Voicing scenes…")}
					<progress max={1} value={progress || undefined} />
					{sending && <button type="button" onClick={cancel}>{ru ? "Отменить" : "Cancel"}</button>}
				</div>}
			</div>}
			{film && <p>{voice ? t("Longer lines extend their scenes.") : source === "script" && !hasOwnDialogue(film)
				? t("Built-in story. Dialogue appears as on-screen text.")
				: t("Each scene and line stays editable.")}</p>}
			<details inert={sending} open={storyOpen || dirty} onToggle={event => {
				if (dirty && !event.currentTarget.open) event.currentTarget.open = true;
				openStory(event.currentTarget.open);
			}}>
				<summary>{t("Change story or use a chat script")}</summary>
				<p>{t("Write 3–8 lines starting with Mom:, Dad:, Kid: or a dash. Example — Kid: I caught the night!")}</p>
				<textarea data-episode-story="" rows={4} aria-label={ru ? "Сюжет" : "Story"} value={brief} onChange={e => { setBrief(e.target.value); clearExchange(); }} />
				{issue && storyOpen && <p role="alert">{issue}</p>}
				{dirty && <div className="ep-tools">
					{film && <button type="button" onClick={() => { setBrief(script); clearExchange(); }}>{ru ? "Отмена" : "Cancel"}</button>}
					<button type="button" data-episode-replace="" disabled={!brief.trim()} onClick={replaceStory}>{film ? t("Replace story") : t("Preview script")}</button>
				</div>}
				{!exchange ? <button type="button" disabled={!brief.trim()} onClick={ask}>{t("Script from ChatGPT or Claude")}</button> : <>
					<p>{t("Check the prompt. Your chat receives the text you send.")}</p>
					<textarea readOnly aria-label={t("Chat prompt")} value={exchange.prompt} onFocus={e => e.target.select()} />
					<button type="button" onClick={async () => {
						try { await navigator.clipboard.writeText(exchange.prompt); confirmCopy(true); }
						catch { warn(t("Select and copy the prompt manually.")); }
					}}>{copied ? (ru ? "Скопировано" : "Copied") : t("Copy prompt")}</button>
					<textarea data-episode-answer="" placeholder={t("Paste the chat JSON here")}
						value={response} maxLength={16384} onChange={e => answer(e.target.value)} />
					<button type="button" disabled={!response.trim()} onClick={() => {
						try { update({ next: readEpisode(response, exchange.request, ru, brief), via: "chat" }); }
						catch (error) { if (error instanceof Error) warn(error.message); }
					}}>{t("Preview script")}</button>
				</>}
			</details>
			{issue && !storyOpen && <p role="alert">{issue}</p>}
		</div>
	</section>;
}
