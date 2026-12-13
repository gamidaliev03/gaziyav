"use client";

import { t } from "@/i18n";
import { useLayoutEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { invokeAction } from "@/actions";
import { useAssetsPanelStore } from "@/components/editor/panels/assets/assets-panel-store";
import { useEditor } from "@/editor/use-editor";
import HandoffPanel from "./handoff/panel";
import { placeResult, resultScope, type ResultKind } from "./result";
import { canTranslate, translateHere } from "./translate";
import { TTS_APP_FILES_ERROR } from "./local/tts-models";
import { speakLocal, TTS_MAX_CHARS, TTS_MODEL_BYTES, TTS_RUNTIME_BYTES } from "./local/tts";
import { cutoutPhotos, CUTOUT_MODEL_BYTES, PHOTO_LIMITS, PHOTO_TYPES, photoProblem, type PhotoResult, type PhotoStage } from "./local/cutout";
import { WavePanel } from "./wave-panel";
import "./studio-panel.css";

const tasks = {
	wavevoice: ["Озвучка · Qwen3", "Voice-over · Qwen3"],
	voice: ["Озвучить текст", "Russian voice-over"],
	cutout: ["Убрать фон на фото", "Remove photo background"],
	translate: ["Перевести текст", "Translate text"],
	image: ["Изображение", "Image"],
	video: ["Видео", "Video"],
	lipsync: ["Синхронизация губ", "Lip sync"],
	dub: ["Перевод с озвучкой", "Video dubbing"],
} as const;
type Task = keyof typeof tasks;
const external = {
	image: "https://wavespeed.ai/image-generator",
	video: "https://wavespeed.ai/video-generator",
	lipsync: "https://wavespeed.ai/models/wavespeed-ai/latentsync",
	dub: "https://www.heygen.com/translate",
} as const;
type Outside = keyof typeof external;
export type LocalTask = "voice" | "cutout";
type Props = {
	startTask?: Task;
	fromAssets?: boolean;
	localTasks?: readonly LocalTask[];
	ru: boolean;
	initial: string;
	empty: boolean;
	cartoon?: () => void;
	done?: () => void;
};

export default function StudioPanel(props: Props) {
	const { ru, localTasks } = props;
	const menu = useRef<HTMLElement>(null);
	const returnTo = useRef<Task | undefined>(undefined);
	const [task, choose] = useState<Task | undefined>(props.startTask);
	// BrowserDirector replaces AvatarTab in the static build. Consume the clip's one-shot
	// avatar/photo request here without navigating away from a running workspace.
	const requested = useAssetsPanelStore((s) => !!props.fromAssets && s.activeTab === "avatar" && s.sections.avatar === "photo");
	useLayoutEffect(() => {
		if (!requested) return;
		useAssetsPanelStore.getState().setSection("avatar", "");
		if (!task) choose("lipsync");
	}, [requested, task]);
	const session = useEditor(resultScope, ["project", "media", "scenes"]);
	useLayoutEffect(() => {
		if (task || !returnTo.current) return;
		menu.current?.querySelector<HTMLButtonElement>(`[data-studio-task="${returnTo.current}"]`)?.focus();
		returnTo.current = undefined;
	}, [task]);
	function back() {
		returnTo.current = task;
		choose(undefined);
	}
	if (task) return <Workspace {...props} done={() => { back(); props.done?.(); }} key={task + session} session={session} task={task} back={back} />;
	const row = (kind: Task) => (
		<button type="button" key={kind} data-studio-task={kind} onClick={() => choose(kind)}>
			{tasks[kind][ru ? 0 : 1]} <span aria-hidden="true">›</span>
		</button>
	);
	return <section ref={menu} data-studio="" className="gz-create">
		<h3>{t("On this device")}</h3>
		<div className="gz-create-list">
			{(localTasks ?? ["voice", "cutout"] as const).map(row)}
			{!localTasks && canTranslate() && row("translate")}
			{props.empty && props.cartoon && <button type="button" onClick={props.cartoon} data-episode-start="">
				{t("Cartoon from a story")} <span aria-hidden="true">›</span>
			</button>}
		</div>
		{!localTasks && <>
			<h3>WaveSpeed API</h3>
			<div className="gz-create-list">{row("image")}{row("video")}{row("lipsync")}{row("wavevoice")}</div>
			<h3>{t("In another app")}</h3><div className="gz-create-list">{row("dub")}</div>
			<p>{t("You choose what to send. Bring the finished file back to your project.")}</p>
		</>}
	</section>;
}

function usePreview(file?: File) {
	const [src, setSrc] = useState("");
	useLayoutEffect(() => {
		if (!file) { setSrc(""); return; }
		const url = URL.createObjectURL(file);
		setSrc(url);
		return () => URL.revokeObjectURL(url);
	}, [file]);
	return src;
}

const photoStages = { read: "Opening photo…", model: "Preparing the model…", cut: "Removing background…", encode: "Saving PNG…" };
const photoErrors = { pixels: "Over {mp} MP", subject: "No clear subject", photo: "Cannot open photo", encode: "Could not save PNG" };
const limits = () => t("Up to {count} photos, {total} MB total. Each up to {mb} MB and {mp} MP.", PHOTO_LIMITS);

function PhotoRow({ file, result, selected, select, number }: {
	file: File; result?: PhotoResult; selected: boolean; select: () => void; number: number;
}) {
	const png = result && "png" in result ? result.png : undefined;
	const url = usePreview(png);
	if (result && "problem" in result) return <p className="gz-photo-failed">
		{number}. <bdi>{file.name}</bdi> · {t(photoErrors[result.problem], PHOTO_LIMITS)}
	</p>;
	const name = png?.name ?? file.name;
	return <div className="gz-photo-row">
		<button type="button" aria-label={t("Preview {name}", { name })} aria-pressed={selected} onClick={select}>
			<bdi title={name}>{number}. {name}</bdi>
		</button>
		{png && url && <a href={url} download={name} aria-label={t("Download {name}", { name })}>{t("Download")} PNG</a>}
	</div>;
}

function Workspace({ ru, task, initial, back, done, session, localTasks }: Props & { done: () => void; task: Task; session: string | null; back: () => void }) {
	const editor = useEditor();
	const [cloudBusy, lockCloud] = useState(false);
	const wave = task === "image" || task === "video" || task === "wavevoice" || task === "lipsync" ? task : null;
	const [mac, sendToMac] = useState(false);
	const [script, setScript] = useState(task === "voice" ? "" : initial);
	const [speaker, setSpeaker] = useState<0 | 1>(0);
	const [photos, setPhotos] = useState<File[]>([]);
	const [cutouts, setCutouts] = useState<PhotoResult[]>([]);
	const [selected, select] = useState(0);
	const [stage, setStage] = useState<PhotoStage>("read");
	const [result, showResult] = useState<File>();
	const [translation, showTranslation] = useState("");
	const [toRussian, setDirection] = useState(true);
	const [working, setWorking] = useState<"processing" | "placing" | null>(null);
	const [fraction, setFraction] = useState(0);
	const [issue, warn] = useState("");
	const active = useRef<AbortController | null>(null);
	const picker = useRef<HTMLInputElement>(null);
	const primary = useRef<HTMLButtonElement>(null);
	const focusPrimary = useRef(false);
	const outside = task in external ? task as Outside : null;
	const kind: ResultKind = task === "voice" || task === "wavevoice" ? "audio" : task === "cutout" || task === "image" ? "image" : "video";
	const photoTask = task === "cutout";
	const group = photos.length > 1;
	const pngs = cutouts.flatMap(item => "png" in item ? [item.png] : []);
	const current = cutouts[selected];
	const display = result ?? (current ? ("png" in current ? current.png : undefined) : photos[selected]);
	const src = usePreview(working && photoTask ? undefined : display);
	useLayoutEffect(() => () => {
		// Activity can retain the form while the cancelled browser operation is still settling.
		if (active.current) cancel();
	}, []);
	useLayoutEffect(() => {
		if (focusPrimary.current) { primary.current?.focus(); focusPrimary.current = false; }
	}, [working]);
	function cancel() {
		active.current?.abort();
		active.current = null;
		setWorking(null);
		setFraction(0);
	}
	function reset() {
		cancel();
		setCutouts([]);
		select(0);
		showResult(undefined);
		showTranslation("");
		warn("");
	}
	function accept(file: File) {
		reset();
		if (!file.size || (file.type && !file.type.startsWith(kind + "/"))) {
			warn(t("Check the file type."));
			return;
		}
		showResult(file);
	}
	function choosePhotos(files: File[]) {
		const issue = files.length && photoProblem(files);
		if (issue) {
			warn(issue === "limit" ? limits() : t("Choose a photo this browser can open, such as JPEG or PNG."));
			return;
		}
		reset();
		setPhotos(files);
		if (!files.length) picker.current?.focus();
	}
	async function run(insert: boolean) {
		if (active.current) return;
		const job = new AbortController();
		active.current = job;
		const { signal } = job;
		const progress = (n: number, step?: PhotoStage) => {
			if (signal.aborted || active.current !== job) return;
			if (step) setStage(step);
			setFraction(Math.min(1, Math.max(0, n)));
		};
		warn("");
		focusPrimary.current = photoTask;
		setWorking(insert ? "placing" : "processing");
		try {
			if (insert) {
				await placeResult(editor, result ?? pngs, kind, signal, progress, session);
				signal.throwIfAborted();
				invokeAction("timeline-zoom-fit");
				toast.success(ru ? "Добавлено на таймлайн" : "Added to the timeline", { className: "gz-timeline-notice" });
				reset();
				done();
			} else if (task === "translate") {
				const text = await translateHere(script, toRussian, signal, progress);
				if (!signal.aborted) showTranslation(text);
			} else if (task === "voice") {
				const blob = await speakLocal(script, { signal, progress, speaker });
				if (!signal.aborted) showResult(new File([blob], "Voice.wav", { type: "audio/wav" }));
			} else if (photoTask) {
				const completed = await cutoutPhotos(photos, { signal, progress });
				signal.throwIfAborted();
				setCutouts(completed);
				select(Math.max(0, completed.findIndex(item => "png" in item)));
				if (!group && "problem" in completed[0]) warn(t(photoErrors[completed[0].problem], PHOTO_LIMITS));
			}
		} catch (error) {
			if (signal.aborted) return;
			const message = error instanceof Error ? error.message : "";
			if (message === "stale") warn(t("The project changed. Check the insertion point."));
			else if (insert) warn(t("Could not insert the file. Check the format and track."));
			else if (task === "translate") warn(t("Check your browser language pack."));
			else if (task === "voice" && message === TTS_APP_FILES_ERROR) warn(t(TTS_APP_FILES_ERROR));
			else if (ru && /^[А-ЯЁ]/u.test(message)) warn(message);
			else warn(t("Check your connection and try the model download again."));
		} finally {
			if (active.current === job) {
				focusPrimary.current = photoTask && document.activeElement === primary.current;
				active.current = null; setWorking(null); setFraction(0);
			}
		}
	}
	async function copy(text: string) {
		try { await navigator.clipboard.writeText(text); toast.success(ru ? "Скопировано" : "Copied"); }
		catch { warn(t("Select the text and copy it manually.")); }
	}
	const size = Math.ceil(((task === "voice" ? TTS_MODEL_BYTES : CUTOUT_MODEL_BYTES) + TTS_RUNTIME_BYTES) / 1e6);
	const busy = working !== null;
	const label = pngs.length > 1 ? t("Add to timeline in order · {count}", { count: pngs.length }) :
		ru ? "Добавить на таймлайн" : "Add to timeline";
	const total = working === "placing" ? pngs.length : photos.length;
	const index = Math.min(Math.floor(fraction * total), Math.max(total - 1, 0));
	const status = working === "placing" ? t("Adding file…") : photoTask ? t(photoStages[stage]) :
		fraction < 0.5 ? t("Preparing the model…") : t("Processing…");
	const ready = !!result || pngs.length > 0;
	return <section className="gz-create" data-studio-editor={task}>
		<div className="gz-create-heading">
			<button type="button" disabled={working === "placing" || cloudBusy} onClick={back}>{ru ? "Назад" : "Back"}</button>
			<h3>{tasks[task][ru ? 0 : 1]}</h3>
		</div>
		{(task === "image" || task === "video") && <div className="gz-ratios" aria-label={t("Where to create")}>
			<button type="button" disabled={cloudBusy} aria-pressed={!mac} onClick={() => { if (mac) { reset(); sendToMac(false); } }}>WaveSpeed</button>
			<button type="button" disabled={cloudBusy} aria-pressed={mac} onClick={() => { if (!mac) { reset(); sendToMac(true); } }}>{t("Gaziyav for Mac")}</button>
		</div>}
		{outside && !mac && !wave && <p>{t("Generation runs on a separate site. Sign-in and payment may be required. Nothing is sent automatically.")}</p>}
		{task === "translate" && <select disabled={busy} value={toRussian ? "ru" : "en"} aria-label={ru ? "Языки" : "Languages"} onChange={e => { reset(); setDirection(e.target.value === "ru"); }}>
			<option value="ru">{t("English → Russian")}</option><option value="en">{t("Russian → English")}</option>
		</select>}
		{task === "voice" && <select data-studio-speaker="" disabled={busy} value={speaker} aria-label={t("Voice")}
			onChange={e => { reset(); setSpeaker(e.target.value === "1" ? 1 : 0); }}>
			<option value="0">{t("Female voice")}</option><option value="1">{t("Male voice")}</option>
		</select>}
		{["voice", "wavevoice", "translate", "image", "video"].includes(task) && <textarea autoFocus={!!localTasks} data-studio-brief="" value={script} disabled={busy || cloudBusy} rows={4}
			aria-label={ru ? "Текст" : "Text"} maxLength={task === "voice" ? TTS_MAX_CHARS : 2000}
			placeholder={task === "voice" ? t("Russian text. Spell numbers out.") : t("Enter text…")}
			onChange={e => { reset(); setScript(e.target.value); }} />}
		{wave && !mac && !result && <WavePanel task={wave} text={script} ru={ru} accept={accept} lock={lockCloud} />}
		{mac && (task === "image" || task === "video") && !result &&
			<HandoffPanel side="web" kind={task} prompt={script} ru={ru} onResult={accept} />}
		{outside && !mac && !cloudBusy && !result && <>
			{(task === "image" || task === "video") && script.trim() && <button type="button" onClick={() => void copy(script)}>{t("Copy prompt")}</button>}
			<a target="_blank" rel="noreferrer noopener" href={external[outside]}>{ru ? "Открыть" : "Open"} {task === "dub" ? "HeyGen" : "WaveSpeed"} ↗</a>
		</>}
		{!mac && (outside || photoTask || task === "wavevoice") && !cloudBusy && !busy && <div className="gz-create-files">
			<label className="gz-create-pick">
				{outside || task === "wavevoice" ? t("Choose the finished file") : photos.length ? t("Replace photos") : t("Choose photos")}
				<input autoFocus={!!localTasks && photoTask} ref={picker} data-studio-file="" type="file" multiple={photoTask} accept={photoTask ? PHOTO_TYPES : kind + "/*"}
					onChange={event => {
						const files = Array.from(event.target.files ?? []);
						event.target.value = "";
						if (files.length) photoTask ? choosePhotos(files) : accept(files[0]);
					}} />
			</label>
			{!!photos.length && <button data-cutout-clear="" type="button" onClick={() => choosePhotos([])}>{t("Clear photos")}</button>}
		</div>}
		{display && src && (kind === "audio" ? <audio src={src} controls /> :
			kind === "image" ? <img className="gz-create-photo" src={src} alt={display.name} /> : <video src={src} controls playsInline />)}
		{!outside && !wave && !ready && !translation && !busy && <>
			{photoTask && !photos.length && !issue && <p>{limits()}</p>}
			<p>{task === "translate" ? t("Your browser may download a language pack.") :
				photoTask ? t("Free on this device. First download up to {size} MB. Photos stay here.", { size }) :
				ru ? `При первом запуске до ${size} МБ. Обработка на вашем устройстве.` : `Up to ${size} MB on first use. Runs on this device.`}</p>
			<button ref={primary} type="button" data-studio-run="" className="gz-create-main" disabled={photoTask ? !photos.length : !script.trim()} onClick={() => void run(false)}>
				{tasks[task][ru ? 0 : 1]}{group && " · " + photos.length}
			</button>
		</>}
		{busy && <>
			<p role="status">{status}{group && <> {index + 1} / {total}<br /><bdi>{(working === "placing" ? pngs : photos)[index]?.name}</bdi></>}</p>
			<progress aria-label={status} value={fraction || undefined} max={1} />
			<button ref={primary} type="button" data-studio-cancel="" onClick={() => { focusPrimary.current = true; cancel(); }}>{ru ? "Отменить" : "Cancel"}</button>
		</>}
		{translation && <>
			<textarea readOnly value={translation} aria-label={ru ? "Перевод" : "Translation"} />
			<button type="button" onClick={() => void copy(translation)}>{t("Copy translation")}</button>
		</>}
		{ready && !busy && <>
			<button ref={primary} type="button" className="gz-create-main" data-studio-apply="" onClick={() => void run(true)}>{label}</button>
			{!group && display && src && <a download={display.name} href={src}>{t("Download")} · {display.name}</a>}
		</>}
		{group && !busy && <div className="gz-photo-list">
			{!!cutouts.length && <p role="status">{t("Ready · {done} of {count}", { done: pngs.length, count: photos.length })}</p>}
			{photos.map((file, i) => <PhotoRow key={i} number={i + 1} file={file} selected={i === selected} result={cutouts[i]} select={() => select(i)} />)}
		</div>}
		{issue && <p role="alert">{issue}</p>}
	</section>;
}
