import type { EditorCore } from "@/core";
import { clipAudioReader, createAudioContext } from "@/media/audio";
import type { MediaAsset } from "@/media/types";
import { renderRetimedBuffer, sliceRetime, sourceTimeMapper } from "@/retime";
import {
	applyCuts, captureCutTimeline, isCutTimelineCurrent, MIN_PIECE_FRACTION_OF_SECOND,
	normalizeRanges, trackAffectedByCut, type CutReview,
} from "@/silence/remove";
import type { ElementRef, UploadAudioElement, VideoElement } from "@/timeline";
import { selectedSpeechClip } from "@/transcribe/timeline";
import { roundFrameTicks, TICKS_PER_SECOND as TPS } from "@/wasm";

export type SpeechRange = { start: number; end: number };
export type SpeechScope = {
	ref: ElementRef;
	timeline: NonNullable<ReturnType<typeof captureCutTimeline>>;
	session: number;
	revision: number;
	projectSession: number;
	clip: VideoElement | UploadAudioElement;
	asset: MediaAsset;
	file: File;
};
export type SpeechCut = {
	scope: SpeechScope;
	seconds: number;
	ranges: SpeechRange[];
	trackNames: string[];
};

export function captureSpeech(editor: EditorCore, ref: ElementRef): SpeechScope {
	const timeline = captureCutTimeline(editor);
	const clip = selectedSpeechClip(editor, ref);
	if (!timeline || !clip || (clip.type !== "video" && !(clip.type === "audio" && clip.sourceType === "upload"))
		|| clip.duration <= 0) throw new Error("source");
	const asset = editor.media.getAssets().find(item => item.id === clip.mediaId);
	if (!asset?.file?.size || asset.hasAudio === false || asset.type === "image") throw new Error("source");
	return {
		ref: { ...ref }, timeline, clip, asset, file: asset.file,
		session: editor.media.getSessionToken(), projectSession: editor.project.getSessionRevision(),
		revision: editor.command.getRevision(),
	};
}

export function isSpeechCurrent(editor: EditorCore, scope: SpeechScope): boolean {
	return isCutTimelineCurrent(editor, scope.timeline)
		&& scope.projectSession === editor.project.getSessionRevision()
		&& scope.session === editor.media.getSessionToken()
		&& scope.revision === editor.command.getRevision()
		&& selectedSpeechClip(editor, scope.ref) === scope.clip
		&& editor.media.getAssets().some(item => item.id === scope.clip.mediaId
			&& item.file === scope.file && item.hasAudio !== false);
}

function bounds({ clip }: SpeechScope) {
	return { start: clip.startTime / TPS, end: (clip.startTime + clip.duration) / TPS };
}

// Keep a complete project frame even when it is shorter than the cutter's default.
function minimumPieceTicks({ timeline }: SpeechScope) {
	const frame = Math.floor(TPS * timeline.fpsDenominator / timeline.fpsNumerator);
	return Math.min(TPS * MIN_PIECE_FRACTION_OF_SECOND, frame);
}

function requireRange(scope: SpeechScope, range: SpeechRange) {
	const { start, end } = bounds(scope);
	if (!Number.isFinite(range.start) || !Number.isFinite(range.end) || range.start >= range.end
		|| range.start < start - 0.5 / TPS || range.end > end + 0.5 / TPS) throw new Error("empty");
}

export function prepareSpeechCut(editor: EditorCore, scope: SpeechScope, ranges: readonly SpeechRange[]): SpeechCut {
	if (!isSpeechCurrent(editor, scope)) throw new Error("stale");
	const { clip, timeline } = scope;
	const fps = { numerator: timeline.fpsNumerator, denominator: timeline.fpsDenominator };
	const begin = clip.startTime;
	const finish = begin + clip.duration;
	const snap = (time: number) => {
		const ticks = Math.round(time * TPS);
		if (ticks <= begin) return begin;
		if (ticks >= finish) return finish;
		return Math.min(finish, Math.max(begin, roundFrameTicks({ ticks, fps })));
	};
	const cuts = normalizeRanges(ranges.map(range => {
		requireRange(scope, range);
		return { start: snap(range.start), end: snap(range.end) };
	}));
	if (!cuts.length) throw new Error("empty");
	// The cutter drops sub-frame scraps. Ensure at least one playable piece would survive.
	const minimum = minimumPieceTicks(scope);
	if (finish - cuts.at(-1)!.end < minimum &&
		cuts.every((cut, i) => cut.start - (cuts[i - 1]?.end ?? begin) < minimum)) throw new Error("whole");
	const { overlay, main, audio } = timeline.tracks;
	const affected = [...overlay, main, ...audio].filter(track => trackAffectedByCut(track, cuts[0].start));
	if (affected.some(track => track.locked)) throw new Error("locked");
	return {
		scope,
		seconds: cuts.reduce((sum, cut) => sum + cut.end - cut.start, 0) / TPS,
		ranges: cuts.map(({ start, end }) => ({ start: start / TPS, end: end / TPS })),
		trackNames: affected.map(track => track.label || track.name),
	};
}

const SEAM_FADE = 0.01;

export function applySpeechCut(editor: EditorCore, plan: SpeechCut): CutReview {
	const checked = prepareSpeechCut(editor, plan.scope, plan.ranges);
	const review = applyCuts(editor, checked.ranges, TPS, SEAM_FADE, minimumPieceTicks(checked.scope));
	if (!review) throw new Error("stale");
	return review;
}

/** Stay inside retained audio on both sides, including when two cuts are close together. */
export function speechJoinWindows({ scope, ranges }: SpeechCut, index: number): SpeechRange[] {
	const cut = ranges[index];
	if (!cut) throw new Error("empty");
	const clip = bounds(scope);
	const minimum = minimumPieceTicks(scope) / TPS;
	return [
		{ start: Math.max(ranges[index - 1]?.end ?? clip.start, cut.start - 1), end: cut.start },
		{ start: cut.end, end: Math.min(ranges[index + 1]?.start ?? clip.end, cut.end + 1) },
	].filter(window => window.end - window.start >= minimum - 1e-9);
}

export async function previewSpeechCut(editor: EditorCore, plan: SpeechCut, signal: AbortSignal, index = 0) {
	const checked = prepareSpeechCut(editor, plan.scope, plan.ranges);
	await audition(editor, plan.scope, speechJoinWindows(checked, index), signal);
}

export async function previewSpeechRange(editor: EditorCore, scope: SpeechScope, range: SpeechRange, signal: AbortSignal) {
	requireRange(scope, range);
	await audition(editor, scope, [{ start: range.start, end: Math.min(range.end, range.start + 15) }], signal);
}

// Resume during the gesture on iOS. Decode only the requested windows of the selected source.
async function audition(editor: EditorCore, scope: SpeechScope, windows: SpeechRange[], signal: AbortSignal) {
	const check = () => {
		signal.throwIfAborted();
		if (!isSpeechCurrent(editor, scope)) throw new Error("stale");
	};
	check();
	if (!windows.length) throw new Error("empty");
	if (editor.playback.getIsPlaying()) editor.playback.pause();
	let context: AudioContext;
	try { context = createAudioContext(); } catch { throw new Error("audio"); }
	const reader = clipAudioReader(context, signal);
	const sources: AudioBufferSourceNode[] = [];
	const stop = () => {
		for (const source of sources) {
			source.disconnect();
			try { source.stop(); } catch { /* not scheduled yet */ }
		}
		void context.close().catch(() => {});
	};
	signal.addEventListener("abort", stop, { once: true });
	try {
		await context.resume();
		check();
		const { clip } = scope;
		const duration = clip.duration / TPS;
		const sourceAt = sourceTimeMapper({ retime: clip.retime, duration });
		for (const window of windows) {
			const start = window.start - clip.startTime / TPS;
			const end = window.end - clip.startTime / TPS;
			const from = clip.trimStart / TPS + sourceAt(start);
			const to = clip.trimStart / TPS + sourceAt(end);
			const read = await reader.read(scope.asset, Math.max(0, from - 0.05), to + 0.05);
			check();
			if (!read) throw new Error("audio");
			const source = context.createBufferSource();
			source.buffer = await renderRetimedBuffer({
				audioContext: context, sourceBuffer: read.buffer, trimStart: from - read.from,
				clipDuration: end - start, retime: sliceRetime({ retime: clip.retime, duration, start, end }),
				maintainPitch: clip.retime?.maintainPitch,
			});
			check();
			sources.push(source);
		}
		await new Promise<void>((resolve, reject) => {
			const ended = () => { signal.removeEventListener("abort", ended); resolve(); };
			signal.addEventListener("abort", ended, { once: true });
			sources[sources.length - 1].onended = ended;
			let at = context.currentTime + 0.015;
			try {
				for (const source of sources) {
					const length = source.buffer!.duration;
					const fade = Math.min(SEAM_FADE, length / 2);
					const envelope = context.createGain();
					envelope.gain.setValueAtTime(0, at);
					envelope.gain.linearRampToValueAtTime(1, at + fade);
					envelope.gain.setValueAtTime(1, at + length - fade);
					envelope.gain.linearRampToValueAtTime(0, at + length);
					source.connect(envelope).connect(context.destination);
					source.start(at);
					at += length;
				}
			} catch (error) {
				signal.removeEventListener("abort", ended);
				reject(error);
			}
		});
		check();
	} catch {
		check();
		throw new Error("audio");
	} finally {
		signal.removeEventListener("abort", stop);
		reader.dispose();
		if (!signal.aborted) stop();
	}
}
