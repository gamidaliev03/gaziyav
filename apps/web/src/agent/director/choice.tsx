"use client";

import { type CSSProperties, useEffect, useId, useRef, useState } from "react";
import { useEditor } from "@/editor/use-editor";
import { directorWords } from "@/i18n/director";
import { currentCut, type Draft } from "./edit";
import { exchangeWords } from "./exchange-words";
import { FORMATS } from "./plan";
import { MAX_REPLY, readStoryboard, storyboardPrompt, StoryboardCorrection } from "./storyboard";
import type { CutVariation } from "./variations";
import "./choice.css";

export type Choice = CutVariation["id"] | "assistant";
export type FrameRatio = keyof typeof FORMATS;

export function CutChoices({ available, selected, change, ru }: {
	available: Choice[];
	selected: Choice;
	change: (choice: Choice) => void;
	ru: boolean;
}) {
	const w = directorWords[ru ? "ru" : "en"];
	if (available.length < 2) return null;
	return <div className="gz-picks" role="group" aria-label={w.compare}>
		<div className="gz-options" style={{
				"--cuts": available.length,
				"--picked": Math.max(0, available.indexOf(selected)),
			} as CSSProperties}>
			{available.map((id) => (
				<button type="button" key={id} data-cut-choice={id} aria-pressed={selected === id}
					onClick={() => change(id)}>{w[id]}</button>
			))}
		</div>
		<p>{w[`${selected}Note` as const]}</p>
	</div>;
}

const ratios = Object.keys(FORMATS) as FrameRatio[];

export function frameShape({ width, height }: Draft["format"]) {
	return ratios.find(k => FORMATS[k].width * height === width * FORMATS[k].height) ?? `${width}×${height}`;
}

export function CanvasChoices({ draft, ru, change }: {
	draft: Draft;
	ru: boolean;
	change: (key: FrameRatio) => void;
}) {
	const w = directorWords[ru ? "ru" : "en"];
	const { format } = draft;
	const selected = frameShape(format);
	if (draft.at !== 0) return <span>{selected}</span>;
	return <div className="gz-ratios" role="group" aria-label={w.aspect}>
		{ratios.map(key => (
			<button key={key} type="button" data-cut-ratio={key} aria-pressed={key === selected}
				onClick={() => change(key)}>
				<i aria-hidden="true" style={{ aspectRatio: key.replace(":", "/") }} />
				{key}
			</button>
		))}
	</div>;
}

// The request is scoped to the exact plan the user copied. It is never sent
// automatically. Invalid answers stay editable without affecting the timeline.
export function StoryExchange({ base, ru, useAnswer }: {
	base: Draft;
	ru: boolean;
	useAnswer: (plan: Draft) => void;
}) {
	const w = directorWords[ru ? "ru" : "en"];
	const words = exchangeWords[ru ? "ru" : "en"];
	const editor = useEditor();
	const feedbackId = useId();
	const feedback = useRef<HTMLDivElement>(null);
	const body = useRef<HTMLDivElement>(null);
	const [input, setInput] = useState("");
	const [problem, setProblem] = useState<Error | null>(null);
	const correction = problem instanceof StoryboardCorrection ? problem : null;
	const [clipboard, setClipboard] = useState<"idle" | "copied" | "manual">("idle");
	const [preview, setPreview] = useState(false);
	const [open, setOpen] = useState(false);
	const [prompt, setPrompt] = useState("");

	useEffect(() => {
		if (open) body.current?.scrollIntoView({ block: "nearest" });
	}, [open]);

	useEffect(() => {
		if (!problem) return;
		// Keep the reason and the next action visible together on small screens.
		feedback.current?.querySelector<HTMLElement>("[role=alert]")?.focus({ preventScroll: true });
		feedback.current?.scrollIntoView({ block: "nearest" });
	}, [problem]);

	useEffect(() => {
		if (preview) body.current?.querySelector("[data-story-request]")?.scrollIntoView({ block: "nearest" });
	}, [preview]);

	function toggle() {
		if (!open) {
			try {
				if (!currentCut(editor, base)) throw new Error(w.stale);
				setPrompt(storyboardPrompt(base, ru));
			} catch (e) {
				setPrompt("");
				setProblem(e instanceof Error ? e : new Error(w.error));
			}
		}
		setOpen(!open);
	}

	async function copy() {
		const panel = body.current;
		if (!currentCut(editor, base)) {
			setProblem(new Error(w.stale));
			return;
		}
		try {
			await navigator.clipboard.writeText(prompt);
			if (panel !== body.current) return;
			setClipboard("copied");
			setPreview(false);
		} catch {
			if (panel !== body.current) return;
			setClipboard("manual");
			setPreview(true);
		}
	}

	function propose() {
		try {
			if (!currentCut(editor, base)) throw new Error(w.stale);
			const plan = readStoryboard(base, correction?.corrected ?? input, ru);
			const director = body.current?.closest("[data-cut-director]");
			useAnswer(plan);
			setProblem(null);
			setOpen(false);
			setClipboard("idle");
			setInput("");
			setPreview(false);
			setPrompt("");
			requestAnimationFrame(() => {
				director?.querySelector<HTMLButtonElement>('[data-cut-choice="assistant"][aria-pressed=true]')?.focus({ preventScroll: true });
			});
		} catch (e) {
			setProblem(e instanceof Error ? e : new Error(w.error));
		}
	}

	return <section className="gz-exchange">
		<button type="button" className="gz-ask" aria-expanded={open} data-story-toggle="" onClick={toggle}>
			<span>{words.manual}</span><b aria-hidden="true">{open ? "−" : "+"}</b>
		</button>
		{open && <div className="gz-exchange-body" ref={body}>
			{prompt && <>
				<p>{words.instructions}</p>
				<div className="gz-exchange-actions">
					<button data-story-copy="" type="button" onClick={copy}>{clipboard === "copied" ? w.copied : w.copy}</button>
					<button data-story-view="" type="button" aria-expanded={preview} onClick={() => setPreview(!preview)}>
						{preview ? w.hideRequest : w.showRequest}
					</button>
				</div>
				{preview && <>
					{clipboard === "manual" && <p role="status">{words.copyManually}</p>}
					<textarea data-story-request="" readOnly rows={5} aria-label={w.prompt}
						value={prompt} onFocus={e => e.currentTarget.select()} />
				</>}
				<label>{w.answer}
					<textarea rows={3} data-story-answer="" placeholder={w.pasteAnswer} value={input}
						aria-invalid={!!problem} aria-describedby={feedbackId}
						spellCheck={false} autoComplete="off" autoCorrect="off" autoCapitalize="off"
						onChange={e => {
							const next = e.currentTarget.value;
							if (clipboard === "copied") setClipboard("idle");
							if (next.length > MAX_REPLY) {
								setProblem(new Error(w.answerTooLong));
								return;
							}
							setProblem(null);
							setInput(next);
						}} />
				</label>
			</>}
			<div ref={feedback} className="gz-exchange-feedback">
				{problem ? <p id={feedbackId} role="alert" tabIndex={-1}>
					{correction && correction.changes.length > 1 && <strong>{words.changeCount(correction.changes.length)}<br /></strong>}
					{problem.message}
				</p> : <p id={feedbackId}>{words.answer}</p>}
				{prompt && <button key={correction ? "fix" : "read"} type="button" className="gz-import-story"
					data-story-read="" onClick={propose} disabled={!input.trim() || (!!problem && !correction)}>
					{correction ? words.compare : w.viewAnswer}
				</button>}
			</div>
		</div>}
	</section>;
}
