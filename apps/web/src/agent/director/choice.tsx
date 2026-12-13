"use client";

import { type CSSProperties, useState } from "react";
import { directorWords } from "@/i18n/director";
import type { Draft } from "./edit";
import { FORMATS } from "./plan";
import { readStoryboard, storyboardPrompt } from "./storyboard";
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
	const [input, setInput] = useState("");
	const [error, setError] = useState("");
	const [copied, setCopied] = useState(false);
	const [preview, setPreview] = useState("");
	const [open, setOpen] = useState(false);
	const [prompt, setPrompt] = useState("");
	function build() {
		try {
			const text = storyboardPrompt(base, ru);
			setPrompt(text);
			return text;
		} catch (e) {
			setError(e instanceof Error ? e.message : w.error);
			return "";
		}
	}
	async function copy() {
		const text = build();
		if (!text) return;
		try {
			await navigator.clipboard.writeText(text);
			setCopied(true);
			setPreview("");
		} catch {
			setPreview(text);
		}
	}
	function propose() {
		try {
			const plan = readStoryboard(base, input, ru);
			useAnswer(plan);
			setError("");
			setOpen(false);
			setCopied(false);
			setInput("");
			setPreview("");
			setPrompt("");
		} catch (e) {
			setError(e instanceof Error ? e.message : w.error);
		}
	}
	return <section className="gz-exchange">
		<button type="button" className="gz-ask" aria-expanded={open}
			data-story-toggle="" onClick={() => {
				if (!open && !prompt) build();
				setOpen(!open);
			}}><span>{w.storyChat}</span><b aria-hidden="true">{open ? "−" : "+"}</b></button>
		{open && <div className="gz-exchange-body">
			<p>{w.storyHint}</p>
			<div className="gz-exchange-actions">
				<button data-story-copy="" type="button" onClick={copy}>{copied ? w.copied : w.copy}</button>
				<button data-story-view="" type="button" onClick={() => setPreview(preview ? "" : (prompt || build()))}>
					{preview ? w.hideRequest : w.showRequest}
				</button>
			</div>
			{preview && <textarea data-story-request="" readOnly rows={5} aria-label={w.prompt}
				value={preview} onFocus={e => e.currentTarget.select()} />}
			<label>{w.answer}
				<textarea rows={3} data-story-answer="" placeholder={w.pasteAnswer} value={input}
					spellCheck={false} autoComplete="off" autoCorrect="off" autoCapitalize="off"
					onChange={e => {
						const next = e.currentTarget.value;
						if (next.length > 32768) {
							setError(w.answerTooLong);
							return;
						}
						setError("");
						setInput(next);
					}} />
			</label>
			{error && <p role="alert" className="text-destructive">{error}</p>}
			<button type="button" className="gz-import-story" data-story-read="" onClick={propose}
				disabled={!input.trim()}>{w.viewAnswer}</button>
		</div>}
	</section>;
}
