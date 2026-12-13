"use client";

import { t } from "@/i18n";
import { normalizeVoice } from "@/web/local/tts-input";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { invokeAction } from "@/actions";
import { useEditor } from "@/editor/use-editor";
import { generateUUID } from "@/utils/id";
import { mediaTime } from "@/wasm";
import { addEpisode, episodeScope } from "./edit";
import { ACTIONS, episodePrompt, planEpisode, readEpisode, suggestedRoles, type Role, type Episode, type Scene } from "./plan";
import { reading, takeFor } from "./speech";
import { Preview } from "./preview";
import "./panel.css";

type Props = { ru: boolean; initial: string; back: () => void; onDone: () => void };

export default function EpisodePanel({ ru, initial, back, onDone }: Props) {
	const editor = useEditor();
	const [scope] = useState(() => episodeScope(editor));
	const [brief, setBrief] = useState(initial || (ru ? "Семейство табуреток" : "A family of stools"));
	const [script, setScript] = useState(brief);
	const [film, setFilm] = useState(() => planEpisode(brief, ru));
	const [roles, setRoles] = useState(() => suggestedRoles(film));
	const [index, select] = useState(0);
	const [music, setMusic] = useState(true);
	const [voice, setVoice] = useState(false);
	const [progress, report] = useState(0);
	const run = useRef<AbortController | null>(null);
	useEffect(() => () => run.current?.abort(), []);

	const [issue, warn] = useState("");
	const [sending, setSending] = useState(false);
	const [storyOpen, openStory] = useState(false);
	const [exchange, propose] = useState<{ request: string; prompt: string }>();
	const [response, answer] = useState("");
	const [copied, confirmCopy] = useState(false);
	const [source, setSource] = useState<"script" | "chat" | "edit">("script");
	const actions = ru ? ["Вместе", "Прыжок", "Гонка", "Прятки", "Пирамида", "Танец", "Дома"]
		: ["Together", "Jump", "Race", "Hide", "Stack", "Dance", "Home"];
	const scene = film.scenes[index];
	const duration = film.scenes.reduce((sum, s) => sum + Math.round(s.seconds * 10), 0) / 10;
	const invalid = duration > 36 || film.scenes.some(s => !s.line.trim());
	const dirty = script !== brief;
	const voiceIssue = useMemo(() => {
		if (!voice || invalid) return -1;
		return film.scenes.findIndex(({ line }) => {
			try { normalizeVoice(line); return false; }
			catch { return true; }
		});
	}, [film.scenes, invalid, voice]);
	const blocked = voiceIssue >= 0;
	function clearExchange() {
		propose(undefined);
		answer("");
		confirmCopy(false);
		warn("");
	}
	function update(next: Episode, via: typeof source, at = 0) {
		clearExchange();
		if (via !== "edit") {
			openStory(false);
			setRoles(suggestedRoles(next));
		}
		setSource(via);
		select(at);
		setFilm(next);
		setScript(brief);
	}
	function change(patch: Partial<Scene>) {
		update({ ...film, scenes: film.scenes.map((s, i) => i === index ? { ...s, ...patch } : s) }, "edit", index);
	}
	function ask() {
		clearExchange();
		const request = generateUUID();
		propose({ request, prompt: episodePrompt(brief, ru, request) });
	}
	function cancel() {
		run.current?.abort();
		run.current = null;
		setSending(false);
	}
	async function commit() {
		if (invalid || blocked || sending || run.current || dirty) return;
		const controller = new AbortController();
		run.current = controller;
		setSending(true);
		report(0);
		warn("");
		try {
			const voices = voice ? await (await import("@/web/local/tts")).speakLines(film.scenes.map(s => s.line), {
				signal: controller.signal, progress: report, readings: roles.map(role => reading[role]),
			}) : [];
			const takes = await Promise.all(voices.map((wav, i) => takeFor(wav, roles[i])));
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
			if (voice && error instanceof Error && /^[А-ЯЁ]/u.test(error.message)) {
				warn(ru ? error.message : t("Voice unavailable. Check your connection or add scenes without voice."));
				return;
			}
			warn(error instanceof Error && error.message === "stale"
				? t("The project changed. Reopen in an empty project.")
				: t("Could not add the scenes. Try without music."));
		}
	}
	return <section className="ep" data-episode="" aria-busy={sending}>
		<div className="ep-title">
			<button type="button" onClick={back} disabled={sending}>{ru ? "Назад" : "Back"}</button>
			<strong title={film.title}>{film.title}</strong>
			{voice && <select data-episode-speaker="" disabled={sending} value={roles[index]}
				aria-label={t("Speaker in this scene")}
				onChange={e => {
					const role = e.target.value as Role;
					setRoles(old => old.map((value, i) => i === index ? role : value));
				}}>
				<option value="dad">{t("Dad")}</option>
				<option value="mom">{t("Mom")}</option>
				<option value="kid">{t("Child")}</option>
			</select>}
		</div>
		<Preview film={film} index={index} select={select} ru={ru} />
		<div className="ep-form">
			<fieldset disabled={sending}>
				<input aria-label={ru ? "Реплика" : "Line"} data-episode-line="" value={scene.line} maxLength={48}
					onChange={e => change({ line: e.target.value })} />
				<div className="ep-tools">
					<select aria-label={ru ? "Действие" : "Action"} value={scene.action}
						onChange={e => change({ action: e.target.value as Scene["action"] })}>
						{ACTIONS.map((name, i) => <option key={name} value={name}>{actions[i]}</option>)}
					</select>
					<label>{scene.seconds.toFixed(1)} {ru ? "с" : "s"}
						<input type="range" aria-label={t("Scene length")} min="1" max="6" step="0.1"
							value={scene.seconds} onChange={e => change({ seconds: Number(e.target.value) })} />
					</label>
				</div>
				<div className="ep-tools">
					<label><input type="checkbox" checked={music} onChange={e => setMusic(e.target.checked)} />{ru ? "Музыка" : "Music"}</label>
					<label><input data-episode-voice="" type="checkbox" checked={voice} onChange={e => { setVoice(e.target.checked); warn(""); }} />{ru ? "Голос" : "RU voice"}</label>
					<select aria-label={ru ? "Формат" : "Aspect ratio"} value={film.portrait ? "9:16" : "16:9"}
						onChange={e => update({ ...film, portrait: e.target.value === "9:16" }, "edit", index)}>
						<option>16:9</option><option>9:16</option>
					</select>
				</div>
			</fieldset>
			{blocked && <p role="alert">#{voiceIssue + 1} · {t("For narration, use Russian text and spell out numbers.")}</p>}

			{invalid && <p role="alert">{t("Fill each line. Keep the total at 36 seconds or less.")}</p>}
			{!dirty && <div className="ep-confirm">
				<button type="button" data-episode-apply="" className="ep-main" disabled={invalid || blocked || sending} onClick={commit}>
					{sending ? t("Adding scenes…") : voice ? (ru ? "Озвучить · до 44 МБ" : "Add voice · up to 44 MB") : (ru ? `На таймлайн · ${duration} с` : `Add to timeline · ${duration}s`)}
				</button>
				{sending && voice && <div className="ep-work" role="status">
					{progress < 0.5 ? t("Preparing voice…") : t("Voicing scenes…")}
					<progress max={1} value={progress || undefined} />
					<button type="button" onClick={cancel}>{ru ? "Отменить" : "Cancel"}</button>
				</div>}
			</div>}
			<p>{voice ? t("Longer lines extend their scenes.") : source === "script"
				? t("Built-in story. Dialogue appears as on-screen text.")
				: t("Each scene and line stays editable.")}</p>
			<details inert={sending} open={storyOpen} onToggle={event => {
				openStory(event.currentTarget.open);
				if (!event.currentTarget.open && dirty) { setBrief(script); clearExchange(); }
			}}>
				<summary>{t("Change story or use a chat script")}</summary>
				<p>{t("Choose stools, kittens, cups or boxes. Try a race or hide-and-seek.")}</p>
				<textarea aria-label={ru ? "Сюжет" : "Story"} value={brief} maxLength={640} onChange={e => { setBrief(e.target.value); clearExchange(); }} />
				{dirty && <div className="ep-tools">
					<button type="button" onClick={() => { setBrief(script); clearExchange(); }}>{ru ? "Отмена" : "Cancel"}</button>
					<button type="button" disabled={!brief.trim()} onClick={() => update(planEpisode(brief, ru), "script")}>{t("Replace story")}</button>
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
						try { update(readEpisode(response, exchange.request, ru), "chat"); }
						catch (error) { if (error instanceof Error) warn(error.message); }
					}}>{t("Preview script")}</button>
				</>}
			</details>
			{issue && <p role="alert">{issue}</p>}
		</div>
	</section>;
}
