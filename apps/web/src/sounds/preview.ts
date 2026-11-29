"use client";

// The one sound preview of the Audio lists: a library row, a saved row and a sound found on the web all play through
// this object, so only one is ever heard. It starts anywhere in the sound (a click on a row's wave), follows the pointer
// while the wave is dragged, and tells the rows how far it has played. The timeline starting to play stops it, and it
// pauses the timeline when it starts (preview/audio-focus.ts).
import { useEffect, useState } from "react";
import { EditorCore } from "@/core";
import { gainFactor } from "@/library/gain";
import { registerAudioPreview } from "@/preview/audio-focus";

/** What the preview needs of a row: its id, where its file is, its length in seconds (0: unknown) and its level in dB. */
export interface PreviewEntry {
	id: string;
	url: string;
	dur: number;
	gain?: number;
}

const mediaDuration = (a: HTMLMediaElement) => (Number.isFinite(a.duration) && a.duration > 0 ? a.duration : null);
const clamp = (fraction: number) => (Number.isFinite(fraction) ? Math.max(0, Math.min(1, fraction)) : 0);

/** One preview at a time across all lists. */
export const preview = {
	audio: null as HTMLAudioElement | null,
	id: null as string | null,
	listeners: new Set<() => void>(),
	/** The ▶ plays the file at the library's level: its gain (library/gain.ts) through a gain node. */
	context: null as AudioContext | null,
	/** How far the preview has played (0..1): the row's wave fills up to here. */
	progress: 0,
	/** The point asked for while the file's length is not known yet (a file still coming down): jumped to once it is. */
	from: null as number | null,
	frame: 0,
	emit() {
		for (const fn of this.listeners) fn();
	},
	toggle(entry: PreviewEntry) {
		if (this.id === entry.id) this.stop();
		else this.start(entry, 0);
	},
	/**
	 * A click on a row's wave, or the pointer dragged along it: the playing row jumps there, any other row starts there
	 * (the playing one stops).
	 */
	seek(entry: PreviewEntry, fraction: number) {
		const at = clamp(fraction);
		const a = this.audio;
		if (this.id !== entry.id || !a) {
			this.start(entry, at);
			return;
		}
		const duration = mediaDuration(a);
		if (duration) {
			// a hair before the end, so a drag to the right edge does not end the sound under the pointer
			a.currentTime = Math.min(at * duration, Math.max(0, duration - 0.02));
			this.from = null;
		} else this.from = at;
		if (a.paused) void a.play().catch(() => {});
		this.progress = at;
		this.emit();
	},
	start(entry: PreviewEntry, from: number) {
		// One sound at a time: the timeline stops for a preview, the preview stops when the timeline starts.
		try {
			const playback = EditorCore.getInstance().playback;
			if (playback.getIsPlaying()) playback.pause();
		} catch {}
		this.audio?.pause();
		const a = new Audio();
		// the browser edition's files come from other sites (Hugging Face, Mixkit): asked with CORS, so the gain below still sounds
		a.crossOrigin = "anonymous";
		a.src = entry.url;
		if (entry.gain && typeof AudioContext !== "undefined") {
			try {
				if (!this.context) this.context = new AudioContext();
				const context = this.context;
				const node = context.createGain();
				node.gain.value = gainFactor(entry.gain);
				context.createMediaElementSource(a).connect(node).connect(context.destination);
				if (context.state === "suspended") void context.resume();
			} catch {}
		}
		const at = clamp(from);
		this.from = at > 0 ? at : null;
		// the file's own length once it is known (the catalog's is rounded); a cloud file is still coming down here
		const jump = () => {
			if (this.audio !== a || this.from === null) return;
			const duration = mediaDuration(a);
			if (!duration) return;
			a.currentTime = Math.min(this.from * duration, Math.max(0, duration - 0.02));
			this.from = null;
		};
		a.addEventListener("loadedmetadata", jump);
		a.addEventListener("durationchange", jump);
		a.onended = () => {
			if (this.audio === a) this.stop();
		};
		this.audio = a;
		this.id = entry.id;
		this.progress = at;
		if (a.readyState >= 1) jump();
		void a.play().catch(() => {
			if (this.audio === a) this.stop();
		});
		this.tick();
	},
	tick() {
		cancelAnimationFrame(this.frame);
		const a = this.audio;
		if (!a) return;
		const duration = mediaDuration(a);
		// until the file's length is known the line stays where it was clicked
		if (duration && this.from === null) this.progress = a.currentTime / duration;
		this.emit();
		this.frame = requestAnimationFrame(() => this.tick());
	},
	stop() {
		cancelAnimationFrame(this.frame);
		this.audio?.pause();
		this.audio = null;
		this.id = null;
		this.progress = 0;
		this.from = null;
		this.emit();
	},
};

// The timeline starting to play stops this preview (preview/audio-focus.ts): one sound at a time.
registerAudioPreview(() => preview.stop());

/** The playing preview's progress (0..1), live; 0 for any other row. */
export function usePreviewProgress(id: string) {
	const [value, setValue] = useState(0);
	useEffect(() => {
		const fn = () => setValue(preview.id === id ? preview.progress : 0);
		preview.listeners.add(fn);
		fn();
		return () => {
			preview.listeners.delete(fn);
		};
	}, [id]);
	return value;
}

/** The id of the row that plays now (null: silence). */
export function usePreviewId() {
	const [id, setId] = useState(preview.id);
	useEffect(() => {
		const fn = () => setId(preview.id);
		preview.listeners.add(fn);
		fn();
		return () => {
			preview.listeners.delete(fn);
		};
	}, []);
	return id;
}
