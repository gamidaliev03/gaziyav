"use client";

import { useT } from "@/i18n";
import { type RefObject, useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { EditorCore } from "@/core";
import { useEditor } from "@/editor/use-editor";
import { downloadBlob } from "@/utils/browser";
import { checkMedia } from "./decode";
import {
	createTask, type Kind, MAX_REQUEST, packResult, type Problem, promptProblem,
	readResult, readTask, type Task, TransferError,
} from "./format";
import { labels, problems } from "./words";
import "./panel.css";

export type HandoffProps = {
	side: "web" | "mac";
	kind: Kind;
	prompt: string;
	ru: boolean;
	onResult?: (file: File) => void;
	onPrompt?: (text: string) => void;
};

function scope(editor: EditorCore) {
	const project = editor.project.getActiveOrNull();
	const scene = editor.scenes.getActiveSceneOrNull();
	return project && scene ? JSON.stringify([project.metadata.id, scene.id, editor.project.getSessionRevision(), editor.media.getSessionToken()]) : null;
}

// A generator panel can close while the author uses another app. Keep only this session's active
// request. A reopened project (even with the same id), reload or changed prompt needs a new one.
const pending = new WeakMap<EditorCore, { key: string; task: Task }>();

export default function HandoffPanel(props: HandoffProps) {
	const editor = useEditor();
	const session = useEditor(scope, ["project", "media", "scenes"]);
	const [open, setOpen] = useState(props.side === "web");
	const toggle = useRef<HTMLButtonElement>(null);
	const id = useId();
	const key = JSON.stringify([session, props.side, props.kind, props.side === "web" ? props.prompt.trim() : null]);
	useLayoutEffect(() => {
		if (pending.get(editor)?.key !== key) pending.delete(editor);
	}, [editor, key]);
	const w = labels[props.ru ? "ru" : "en"];
	return <div className="gz-handoff" translate="no" onKeyDown={event => {
		if (props.side === "mac" && open && event.key === "Escape" && !event.nativeEvent.isComposing && !event.repeat) {
			event.preventDefault();
			event.stopPropagation();
			setOpen(false);
			toggle.current?.focus();
		}
	}}>
		{props.side === "mac" && <button type="button" ref={toggle} aria-expanded={open} aria-controls={id} onClick={event => {
			event.currentTarget.focus({ preventScroll: true });
			setOpen(!open);
		}}>{w.fromWeb}</button>}
		<div id={id} hidden={!open}>
			{open && (session ?
				<Transfer key={key} {...props} editor={editor} binding={key} current={() => scope(editor) === session} /> :
				<p>{w.project}</p>)}
		</div>
	</div>;
}

function Preview({ file, ru }: { file: File; ru: boolean }) {
	const [url, setUrl] = useState("");
	useEffect(() => {
		const src = URL.createObjectURL(file);
		setUrl(src);
		return () => URL.revokeObjectURL(src);
	}, [file]);
	if (!url) return null;
	const label = labels[ru ? "ru" : "en"].preview;
	return file.type.startsWith("image/") ? <img src={url} alt={label} /> : <video src={url} controls playsInline aria-label={label} />;
}

function Transfer({ editor, binding, current, side, kind, prompt, ru, onResult, onPrompt }: HandoffProps & {
	editor: EditorCore; binding: string; current: () => boolean;
}) {
	const t = useT();
	const web = side === "web";
	const image = kind === "image";
	const w = labels[ru ? "ru" : "en"];
	const { messages, formats, limit } = problems(ru, kind);
	const [task, setTask] = useState(() => {
		const entry = pending.get(editor);
		return entry?.key === binding ? entry.task : undefined;
	});
	const [answer, setAnswer] = useState<Awaited<ReturnType<typeof packResult>>>();
	const [text, setText] = useState("");
	const [manual, setManual] = useState("");
	const [busy, setBusy] = useState<"" | "checking" | "copying">("");
	const [status, setStatus] = useState<"" | "cancelled" | "copiedTask" | "copiedPrompt" | "verified">("");
	const [error, setError] = useState<Problem>();
	const op = useRef<AbortController | null>(null);
	const body = useRef<HTMLDivElement>(null);
	const picker = useRef<HTMLInputElement>(null);
	const copyField = useRef<HTMLTextAreaElement>(null);
	const primary = useRef<HTMLButtonElement>(null);
	const fileAction = useRef<HTMLButtonElement>(null);
	const copyAction = useRef<HTMLButtonElement>(null);
	const cancelAction = useRef<HTMLButtonElement>(null);
	const taskField = useRef<HTMLTextAreaElement>(null);
	const resume = useRef<RefObject<HTMLElement | null> | null>(null);
	const focusOnReturn = useRef<(() => void) | null>(null);
	const errorId = useId();
	const textError = error && text.trim() ? error : undefined;
	const issue = web ? promptProblem(prompt.trim()) : undefined;

	useLayoutEffect(() => () => op.current?.abort(), []);
	// After a verified return, Studio replaces this panel with its Apply button.
	useEffect(() => () => focusOnReturn.current?.(), []);
	useLayoutEffect(() => {
		// The generator can sit at the bottom of a short phone sheet. Don't scroll the author
		// away from the prompt while typing in the parent form.
		const node = body.current;
		const active = document.activeElement;
		if (node && (active === document.body || node.closest(".gz-handoff")?.contains(active))) {
			node.scrollIntoView({ block: "nearest" });
		}
	}, [task, answer, error, busy, manual]);
	// The file action is remounted after a check. Resolve its ref after React commits.
	useLayoutEffect(() => {
		const target = busy ? cancelAction.current : resume.current?.current;
		if (!busy) resume.current = null;
		const active = document.activeElement;
		if (!target || (active !== document.body && !body.current?.contains(active))) return;
		if (target.matches(":disabled")) {
			const form = body.current?.closest("[data-point-form]");
			const field = form?.querySelector<HTMLTextAreaElement>('textarea[data-point-field="prompt"]:enabled');
			(field ?? fileAction.current)?.focus();
		} else {
			target.focus();
			if (target === copyField.current) copyField.current?.select();
		}
	}, [task, answer, error, busy, manual, status, prompt]);

	const cancel = useCallback(() => {
		op.current?.abort();
		op.current = null;
		setBusy("");
		setStatus("cancelled");
	}, []);
	// The enclosing dialog handles Escape in document capture, before React's onKeyDown.
	useLayoutEffect(() => {
		if (!busy) return;
		const escape = (event: KeyboardEvent) => {
			if (event.key !== "Escape" || event.defaultPrevented || event.isComposing || event.repeat) return;
			if (!(event.target instanceof Node) || !body.current?.contains(event.target)) return;
			event.preventDefault();
			event.stopPropagation();
			cancel();
		};
		window.addEventListener("keydown", escape, true);
		return () => window.removeEventListener("keydown", escape, true);
	}, [busy, cancel]);

	function remember(next?: Task) {
		if (next) pending.set(editor, { key: binding, task: next });
		else pending.delete(editor);
		setTask(next);
		setAnswer(undefined);
		setText("");
		setManual("");
		setStatus("");
		setError(undefined);
	}
	async function run(
		label: typeof busy, origin: RefObject<HTMLElement | null>,
		action: (signal: AbortSignal, live: () => boolean) => Promise<void>,
	) {
		if (op.current || !current()) return;
		const ctl = new AbortController();
		op.current = ctl;
		if (label) resume.current = origin;
		const live = () => !ctl.signal.aborted && current();
		setBusy(label);
		setStatus("");
		setManual("");
		setError(undefined);
		try {
			await action(ctl.signal, live);
		} catch (e) {
			if (live()) setError(e instanceof TransferError ? e.problem : "read");
		} finally {
			if (op.current === ctl && live()) {
				op.current = null;
				setBusy("");
			}
		}
	}
	async function copy(value: string, live: () => boolean) {
		try {
			await navigator.clipboard.writeText(value);
			if (live()) setStatus(web ? "copiedTask" : "copiedPrompt");
		} catch {
			if (live()) { resume.current = copyField; setManual(value); }
		}
	}
	function send(clipboard: boolean) {
		void run(clipboard ? "copying" : "", clipboard ? copyAction : primary, async (_, live) => {
			const next = task ?? await createTask(kind, prompt);
			if (!live()) return;
			if (!task) remember(next);
			const value = JSON.stringify(next);
			if (clipboard) await copy(value, live);
			else {
				downloadBlob({ blob: new Blob([value], { type: "application/json" }), filename: `gaziyav-${next.id.slice(0, 8)}.json` });
				if (document.activeElement === document.body) primary.current?.focus({ preventScroll: true });
			}
		});
	}
	function receive(input: File | string) {
		const origin = typeof input === "string" ? taskField : task ? fileAction : primary;
		void run("checking", origin, async (signal, live) => {
			if (!task && !web) {
				const next = await readTask(input, kind);
				if (live()) {
					resume.current = primary;
					remember(next);
				}
				return;
			}
			if (!task || typeof input === "string" || pending.get(editor)?.task !== task) throw new TransferError("different");
			if (web) {
				const file = await readResult(task, input, signal);
				await checkMedia(file, signal);
				if (!live() || pending.get(editor)?.task !== task) return;
				if (!onResult) throw new TransferError("different");
				const studio = body.current?.closest("[data-studio-editor]");
				onResult(file);
				focusOnReturn.current = () => {
					if (!studio?.isConnected || !current() || document.activeElement !== document.body) return;
					studio.querySelector<HTMLButtonElement>("[data-studio-apply]")?.focus();
				};
				remember();
				setStatus("verified");
			} else {
				const next = await packResult(task, input, signal);
				await checkMedia(next.file, signal);
				if (live() && pending.get(editor)?.task === task) {
					resume.current = primary;
					setAnswer(next);
				}
			}
		});
	}

	const choose = () => picker.current?.click();
	return <div className="gz-handoff-body" ref={body}>
		<input hidden ref={picker} type="file" accept={web ? undefined : !task ? ".json,application/json" : image ? "image/png,image/jpeg,image/webp" : "video/mp4,video/webm"}
			onChange={event => {
				const file = event.target.files?.[0];
				event.target.value = "";
				if (file) receive(file);
			}} />
		{web ? <>
			<p>{issue ? messages[issue] : task ? w.next : w.privacy}</p>
			{!issue && <div className="gz-handoff-actions">
				<button ref={primary} type="button" disabled={!!busy} onClick={() => send(false)}>{w.downloadTask}</button>
				<button ref={copyAction} type="button" disabled={!!busy} onClick={() => send(true)}>{w.copyTask}</button>
			</div>}
		</> : !task ? <>
			<textarea ref={taskField} value={text} rows={3} maxLength={MAX_REQUEST} spellCheck={false} autoComplete="off"
				aria-label={w.json} placeholder={w.paste}
				aria-invalid={textError && textError !== "unavailable" && textError !== "read" ? true : undefined}
				aria-describedby={textError ? errorId : undefined}
				onChange={event => { setText(event.target.value); setError(undefined); setStatus(""); }} readOnly={!!busy} />
			<button ref={primary} type="button" disabled={!!busy} aria-describedby={error && !textError ? errorId : undefined}
				onClick={() => text.trim() ? receive(text) : choose()}>
				{text.trim() ? w.checkTask : w.openTask}
			</button>
		</> : <>
			<p className="gz-handoff-prompt" dir="auto">{task.prompt}</p>
			{!answer && <>
				{onPrompt ? <>
					<button type="button" ref={primary} disabled={!!busy || prompt === task.prompt}
						onClick={() => { resume.current = primary; onPrompt(task.prompt); }}>
						{prompt === task.prompt ? t("In the generator")
							: prompt.trim() ? t("Replace current prompt")
							: t("Use in generator")}
					</button>
					<p>{t("Check the model and cost before running.")}</p>
				</> : <>
					<button type="button" ref={primary} disabled={!!busy} onClick={() => void run("copying", primary, (_, live) => copy(task.prompt, live))}>{w.copyPrompt}</button>
					<p>{w.generate}</p>
				</>}
			</>}
		</>}
		{manual && <label>{w.fallback}
			<textarea ref={copyField} readOnly rows={3} value={manual} spellCheck={false} />
		</label>}
		{task && <>
			<p>{w.task} {task.id.slice(0, 8)} · {web ? ".gzresult" : formats} · {w.upTo} {limit} {w.mb}</p>
			{answer && <Preview file={answer.file} ru={ru} />}
			{!busy && <div className="gz-handoff-actions">
				{answer && <button ref={primary} type="button" onClick={() => {
					if (current() && pending.get(editor)?.task === task) downloadBlob({ blob: answer.blob, filename: `gaziyav-${task.id.slice(0, 8)}.gzresult` });
				}}>{w.downloadResult}</button>}
				<button ref={fileAction} type="button" aria-describedby={error ? errorId : undefined} onClick={choose}>
					{web ? w.checkResult : answer ? w.replace : w.select}
				</button>
				<button type="button" onClick={() => { resume.current = primary; remember(); }}>{w.reset}</button>
			</div>}
			{answer && <p>{w.metadata}</p>}
		</>}
		{error && <p role="alert" id={errorId}>{messages[error]}</p>}
		<p role="status">{busy ? w[busy] : status && w[status]}</p>
		{busy && <button ref={cancelAction} type="button" onClick={cancel}>{w.cancel}</button>}
	</div>;
}
