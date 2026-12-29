// Export as a build: what a stretch of the film is, as a key (render, 11.11). Two exports give a stretch the same key
// only when everything that can change its pixels is the same — then, and only then, the kept stretch is used again.
//
// A stretch's key is made of:
//  · the app's own build and what encodes the picture (the server's salt, the browser, the encoder's settings);
//  · the project's canvas and background, the export's size, rate and bit rate;
//  · every element of the picture's tracks that is on screen in the stretch or within reach of it (a transition
//    reaches across its cut), whole — every field it has, also ones added after this was written — with its start
//    counted from the stretch's start, the track it is on and its place in the stack;
//  · the transitions between those elements;
//  · every media file those elements name, and the files made from them: what the file is (size, length, frame size)
//    and what it holds (a hash of its first and last 64 KB).
// Times are counted from the stretch's own start, so a part of the film that only moved (something before it got
// shorter by whole frames) keeps its keys. Anything this does not know about is caught by looking: the first frame of
// kept stretches is drawn again and compared (build/fingerprint.ts) before they are trusted.
//
// The sound is one key for the whole mix (it is encoded once, whole: nothing to join, nothing to click): every element
// that makes sound, at its own time (with conservative visual-only exclusions), its files, the mix settings — and the mixer: the strip each element
// plays through, the buses, the master's inserts, its fader and its limiter (sound/console/model.ts, sound/master.ts).
// A timeline that never met the mixer and has no master keeps the key it had.

/** Bumped when the way keys are made or stretches are stored changes: every kept stretch is then made again. */
export const KEY_VERSION = 2;

import { isEmptyMix, mixOf, mixStateKey } from "@/sound/console/model";
import { isTrackSilent, ownTrackOf, silencedBySolo } from "@/sound/solo";
import type { SceneTracks, TimelineTrack } from "@/timeline/types";
import { sha256 } from "./sha256";
import { makeLiteralIdMatcher } from "./id-match";

type Plain = Record<string, unknown>;

const isBlob = (value: unknown): value is Blob => typeof Blob !== "undefined" && value instanceof Blob;

/**
 * A value as text that is the same for the same content: object keys in order, nothing that isn't data (functions,
 * undefined, decoded sound), a file as its size and type, object URLs (new on every start) as a mark.
 * `drop`: keys left out at the top level.
 */
export function canonical(value: unknown, drop?: ReadonlySet<string>): string {
	if (value === null || value === undefined) return "null";
	if (typeof value === "number") return Number.isFinite(value) ? String(value) : "null";
	if (typeof value === "boolean") return value ? "true" : "false";
	if (typeof value === "string") return JSON.stringify(value.startsWith("blob:") ? "blob:" : value);
	if (typeof value === "bigint") return `"${value}n"`;
	if (typeof value === "function" || typeof value === "symbol") return "null";
	if (Array.isArray(value)) return `[${value.map((item) => canonical(item)).join(",")}]`;
	if (ArrayBuffer.isView(value)) {
		const bytes = new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
		return `"bytes:${bytes.length}:${sha256(bytes)}"`;
	}
	if (isBlob(value)) return `{"blob":${value.size},"type":${JSON.stringify(value.type)}}`;
	if (typeof AudioBuffer !== "undefined" && value instanceof AudioBuffer) return "null";
	if (value instanceof Date) return String(value.getTime());
	if (value instanceof Map) return canonical(Object.fromEntries(value));
	if (value instanceof Set) return canonical([...value].sort());
	const object = value as Plain;
	const parts: string[] = [];
	for (const key of Object.keys(object).sort()) {
		if (drop?.has(key)) continue;
		const item = object[key];
		if (item === undefined || typeof item === "function") continue;
		parts.push(`${JSON.stringify(key)}:${canonical(item)}`);
	}
	return `{${parts.join(",")}}`;
}


/** A media record: its id, its file, and whatever else it carries (all of it is part of what the file is). */
export interface AssetLike {
	id: string;
	file?: Blob;
}

const DIGEST_CHUNK_BYTES = 1024 * 1024;
const DEFAULT_HASH_CONCURRENCY = 4;

function throwIfAborted(signal?: AbortSignal): void {
	if (!signal?.aborted) return;
	throw new DOMException("Cache identity hashing cancelled", "AbortError");
}

// Dependency discovery scans conservative canonical text against the media IDs. On large
// projects this can dominate before content hashing starts. Yield at bounded work units,
// leaving literal matching, ordering and hash inputs exactly unchanged.
function preparationPacer(signal?: AbortSignal) {
	let since = performance.now(), yielded = false;
	return (): Promise<void> | undefined => {
		throwIfAborted(signal);
		if (yielded && performance.now() - since < 8) return;
		return new Promise<void>((resolve) => setTimeout(resolve, 0)).then(() => {
			throwIfAborted(signal);
			since = performance.now();
			yielded = true;
		});
	};
}

async function digestChunk(chunk: ArrayBuffer): Promise<string> {
	if (typeof crypto !== "undefined" && crypto.subtle?.digest) {
		const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", chunk));
		let hex = "";
		for (const byte of digest) hex += byte.toString(16).padStart(2, "0");
		return hex;
	}
	return sha256(new Uint8Array(chunk));
}

/**
 * Full streaming content digest across every byte of `file` (chunked SHA-256 Merkle root).
 * Changes anywhere in the interior of a file invalidate the identity. Respects `signal` and
 * never caches partial, failed, or cancelled digests.
 */
// A cached mark must not keep a closed project's potentially large File/Blob alive.
const completedContentMarks = new WeakMap<Blob, string>();
async function contentMark(file: Blob, signal?: AbortSignal): Promise<string> {
	throwIfAborted(signal);
	const cached = completedContentMarks.get(file);
	if (cached) return cached;

	const chunkHashes: string[] = [];
	for (let offset = 0; offset < file.size; offset += DIGEST_CHUNK_BYTES) {
		throwIfAborted(signal);
		const end = Math.min(file.size, offset + DIGEST_CHUNK_BYTES);
		const slice = await file.slice(offset, end).arrayBuffer();
		throwIfAborted(signal);
		chunkHashes.push(await digestChunk(slice));
	}
	throwIfAborted(signal);
	const root = sha256(`v${KEY_VERSION}:${file.size}:${chunkHashes.join(",")}`);
	const mark = `v${KEY_VERSION}:${file.size}:${root}`;
	completedContentMarks.set(file, mark);
	return mark;
}

/** Fields of a media record that say nothing about its picture or sound, or change from start to start. */
const ASSET_DROP = new Set(["file", "url", "thumbnailUrl", "name", "lastModified", "attribution", "origin", "ephemeral"]);

export interface AssetIdentityOptions {
	signal?: AbortSignal;
	concurrency?: number;
}

/**
 * Each media file as what it is and a full verified content digest of what it holds: id → text.
 * Rejects unreadable files and respects cancellation without admitting partial keys.
 */
export async function assetIdentities(
	assets: readonly AssetLike[],
	options: AssetIdentityOptions = {},
): Promise<Map<string, string>> {
	const { signal: externalSignal, concurrency = DEFAULT_HASH_CONCURRENCY } = options;
	throwIfAborted(externalSignal);
	// A failed worker makes this whole identity set unusable. Stop siblings before their next chunk.
	const controller = new AbortController();
	const signal = controller.signal;
	const stop = () => controller.abort();
	externalSignal?.addEventListener("abort", stop, { once: true });

	const out = new Map<string, string>();
	const inFlightByBlob = new Map<Blob, Promise<string>>();
	const getMark = (blob: Blob): Promise<string> => {
		let pending = inFlightByBlob.get(blob);
		if (!pending) {
			pending = contentMark(blob, signal);
			inFlightByBlob.set(blob, pending);
		}
		return pending;
	};

	const limit = Math.max(1, Math.floor(concurrency));
	let nextIndex = 0;
	const worker = async (): Promise<void> => {
		while (nextIndex < assets.length) {
			throwIfAborted(signal);
			const asset = assets[nextIndex++];
			const mark = asset.file ? await getMark(asset.file) : "no-file";
			throwIfAborted(signal);
			out.set(asset.id, `${canonical(asset, ASSET_DROP)}#${mark}`);
		}
	};

	try {
		await Promise.all(Array.from({ length: Math.min(limit, assets.length) }, () => worker()));
		throwIfAborted(signal);
		return out;
	} catch (error) {
		stop();
		throw error;
	} finally {
		externalSignal?.removeEventListener("abort", stop);
	}
}

interface ElementLike {
	id: string;
	startTime: number;
	duration: number;
	[key: string]: unknown;
}
interface TrackLike {
	id: string;
	elements: readonly ElementLike[];
	transitions?: readonly Plain[];
	[key: string]: unknown;
}
export interface TracksLike {
	overlay: readonly TrackLike[];
	main: TrackLike;
	audio: readonly TrackLike[];
}

/** Fields of an element that never reach the picture or the sound (its start is counted from the stretch instead). */
const ELEMENT_DROP = new Set(["startTime", "name", "groupId", "beats", "buffer"]);
/**
 * What of a clip is heard and never seen (Inspector → Audio: level, pan, mute, fades, the voice's role, the audio
 * effects «fx.…», and the keys of level and pan). A change in them leaves the picture's keys alone — turning a clip
 * down does not render its frames again; the mix has its own independent key.
 */
const AUDIO_PARAM = /^(volume|pan|muted|fadeIn|fadeOut|duckUnderVoice|voiceRole)$|^fx\./;
const AUDIO_ANIMATION = /^(volume|pan)$/;
const without = (bag: unknown, heard: RegExp): Plain | undefined => {
	if (!bag || typeof bag !== "object") return undefined;
	const kept = Object.entries(bag as Plain).filter(([key]) => !heard.test(key));
	return kept.length ? Object.fromEntries(kept) : undefined;
};
/** The element as the picture knows it. */
export function pictureOf(element: ElementLike): Plain {
	if (element.type !== "video" && element.type !== "audio") return element;
	const { isSourceAudioEnabled: _heard, ...seen } = element as Plain;
	return { ...seen, params: without(element.params, AUDIO_PARAM), animations: without(element.animations, AUDIO_ANIMATION) };
}

/**
 * Opacity is a picture-only property of video clips. The audio mixer reads volume, pan, mute,
 * fades, retiming, source audio and audio effects, not the compositing opacity or its animation.
 * Canonicalize the existing opacity field to its default (so existing default-clip keys remain
 * usable), and omit its animation channel. All other known and unknown fields remain in the key.
 */
function soundOf(element: ElementLike): Plain {
	if (element.type !== "video") return element;
	const params = element.params;
	const animations = element.animations;
	const hasOpacity = !!params && typeof params === "object" && Object.hasOwn(params, "opacity");
	const hasOpacityKeys = !!animations && typeof animations === "object" && Object.hasOwn(animations, "opacity");
	if (!hasOpacity && !hasOpacityKeys) return element;
	return {
		...element,
		...(hasOpacity ? { params: { ...(params as Plain), opacity: 1 } } : {}),
		...(hasOpacityKeys ? { animations: without(animations, /^opacity$/) } : {}),
	};
}

/**
 * Fields of a track that never reach the picture (its elements and transitions go in one by one; what is only heard —
 * mute, solo, the mixer's strip, the master — is the mix's key, so a fader never renders a frame again).
 */
const TRACK_DROP = new Set(["elements", "transitions", "name", "locked", "muted", "solo", "mix", "master"]);

export interface VideoKeyInput {
	tracks: TracksLike;
	assets: readonly AssetLike[];
	/** start and length of each stretch, in frames */
	ranges: readonly { start: number; frames: number }[];
	ticksPerFrame: number;
	ticksPerSecond: number;
	/** everything that is the same for every stretch of this export (build, encoder, canvas, size, rate …) */
	global: unknown;
	/** cancels streaming content hashing without admitting partial keys */
	signal?: AbortSignal;
}

/** The longest reach of a transition (ticks): a stretch's key takes in the elements this far before and after it. */
export function transitionReach(tracks: TracksLike, ticksPerSecond: number): number {
	let reach = ticksPerSecond;
	for (const track of [...tracks.overlay, tracks.main]) {
		for (const transition of track.transitions ?? []) {
			if (typeof transition.duration === "number" && transition.duration > reach) reach = transition.duration;
		}
		// a transition on an adjustment layer runs over the layer's whole span
		for (const element of track.elements) if (element.transition && element.duration > reach) reach = element.duration;
	}
	return reach;
}

/** One key per stretch (hex). */
export async function videoKeys({ tracks, assets, ranges, ticksPerFrame, ticksPerSecond, global, signal }: VideoKeyInput): Promise<string[]> {
	throwIfAborted(signal);
	const pace = preparationPacer(signal);
	const assetIds = [...new Set(assets.map(asset => asset.id))];
	const matchIds = makeLiteralIdMatcher(assetIds, pace);
	// media made from other media (smooth-motion pictures, an editing copy's original, AI results) go with what they are made from
	const assetText = new Map<string, string>();
	for (let i = 0; i < assets.length; i++) {
		const asset = assets[i];
		assetText.set(asset.id, canonical(asset, ASSET_DROP));
		if ((i & 63) === 63) { const wait = pace(); if (wait) await wait; }
	}
	const madeFrom = new Map<string, string[]>();
	let scanned = 0;
	for (const [id, text] of assetText) {
		for (const other of await matchIds(text)) {
			if (other !== id) madeFrom.set(other, [...(madeFrom.get(other) ?? []), id]);
		}
	}
	const visual = [...tracks.overlay, tracks.main];
	const prepared = [];
	for (const [index, track] of visual.entries()) {
		const elements = [];
		for (const element of [...track.elements].sort((a, b) => a.startTime - b.startTime || (a.id < b.id ? -1 : 1))) {
			const body = canonical(pictureOf(element), ELEMENT_DROP);
			const names = new Set<string>();
			for (const id of await matchIds(body)) {
				names.add(id);
				for (const made of madeFrom.get(id) ?? []) names.add(made);
			}
			elements.push({ element, end: element.startTime + element.duration, hash: sha256(body), assets: [...names] });
			if ((elements.length & 63) === 0) { const wait = pace(); if (wait) await wait; }
		}
		// (sorted by start; the longest element bounds how far back a stretch has to look)
		const longest = elements.reduce((max, { element }) => Math.max(max, element.duration), 0);
		const transitions = [];
		for (const transition of track.transitions ?? []) {
			const text = canonical(transition);
			transitions.push({ text, hash: sha256(text) });
			if ((transitions.length & 63) === 0) { const wait = pace(); if (wait) await wait; }
		}
		prepared.push({ index, head: sha256(canonical(track, TRACK_DROP)), elements, longest, transitions });
	}
	// Only files named by picture elements (including derived media) can contribute to a stretch.
	const needed = new Set(prepared.flatMap(track => track.elements.flatMap(element => element.assets)));
	const identities = new Map([...(await assetIdentities(assets.filter(asset => needed.has(asset.id)), { signal }))].map(([id, text]) => [id, sha256(text)]));
	throwIfAborted(signal);
	const reach = transitionReach(tracks, ticksPerSecond);
	const globalText = sha256(canonical({ v: KEY_VERSION, global, ticksPerFrame, ticksPerSecond }));
	const keys: string[] = [];
	for (const range of ranges) {
		if ((keys.length & 63) === 63) { const wait = pace(); if (wait) await wait; }
		const t0 = range.start * ticksPerFrame;
		const t1 = (range.start + range.frames) * ticksPerFrame;
		const lines: string[] = [globalText, `F${range.frames}`];
		const named = new Set<string>();
		for (const track of prepared) {
			lines.push(`T${track.index}:${track.head}`);
			// the elements on screen in the stretch or within a transition's reach of it (found by start: they are in order)
			const list = track.elements;
			let low = 0;
			let high = list.length;
			const from = t0 - reach - track.longest;
			while (low < high) {
				const mid = (low + high) >> 1;
				if (list[mid].element.startTime < from) low = mid + 1;
				else high = mid;
			}
			const ids: string[] = [];
			for (let i = low; i < list.length && list[i].element.startTime < t1 + reach; i++) {
				if ((++scanned & 255) === 0) { const wait = pace(); if (wait) await wait; }
				const { element, end, hash, assets: names } = list[i];
				if (end <= t0 - reach) continue;
				lines.push(`E${track.index}:${hash}@${element.startTime - t0}`);
				ids.push(element.id);
				for (const id of names) named.add(id);
			}
			for (const transition of track.transitions) {
				if ((++scanned & 255) === 0) { const wait = pace(); if (wait) await wait; }
				if (ids.some((id) => transition.text.includes(id))) lines.push(`X${track.index}:${transition.hash}`);
			}
		}
		for (const id of [...named].sort()) lines.push(`A:${identities.get(id) ?? id}`);
		keys.push(sha256(lines.join("\n")));
	}
	throwIfAborted(signal);
	return keys;
}

/**
 * The whole mix's key: every element that makes sound (at its own time), its files, the mix settings, and the
 * mixer — each sounding track's strip, the buses, the master (inserts, fader, limiter).
 */
export async function audioKey({ elements, tracks, assets, global, signal }: { elements: readonly ElementLike[]; tracks: TracksLike; assets: readonly AssetLike[]; global: unknown; signal?: AbortSignal }): Promise<string> {
	throwIfAborted(signal);
	const pace = preparationPacer(signal);
	let scanned = 0;
	const ids = [...new Set(assets.map(asset => asset.id))];
	const matchIds = makeLiteralIdMatcher(ids, pace);
	const lines: string[] = [canonical({ v: KEY_VERSION, global })];
	const named = new Set<string>();
	const all = [...tracks.overlay, tracks.main, ...tracks.audio];
	const byId = new Map(all.map((track) => [track.id, track]));
	// which track an element is on, whether that track is muted, and the mixer's strip it plays through (when that
	// strip does anything: a track a compound clip opens into plays through the strip of the clip's own track)
	const trackOf = new Map<string, string>();
	for (const track of all) {
		const owner = byId.get(ownTrackOf(track.id)) ?? track;
		const strip = isEmptyMix(mixOf(owner as unknown as TimelineTrack)) ? undefined : owner.id;
		const text = canonical({ type: track.type, muted: track.muted, strip });
		for (const element of track.elements) {
			trackOf.set(element.id, text);
			if ((++scanned & 255) === 0) { const wait = pace(); if (wait) await wait; }
		}
	}
	for (const element of [...elements].sort((a, b) => a.startTime - b.startTime || (a.id < b.id ? -1 : 1))) {
		const body = canonical(soundOf(element), new Set(["name", "groupId", "beats", "buffer"]));
		lines.push(`E:${trackOf.get(element.id) ?? ""}:${body}`);
		for (const id of await matchIds(body)) named.add(id);
		if ((lines.length & 63) === 0) { const wait = pace(); if (wait) await wait; }
	}
	// the mixer: the strips of the tracks that sound, the buses they reach, the master's inserts ("" when none of it is used)
	const played = tracks as unknown as SceneTracks;
	const silenced = silencedBySolo(played);
	const mixer = mixStateKey(played, (track) => isTrackSilent(track, silenced));
	if (mixer) lines.push(`X:${mixer}`);
	// the master's fader and limiter (a line of their own only when they do something)
	const master = tracks.main.master as { gainDb?: unknown; ceilingDb?: unknown } | null | undefined;
	if (master && typeof master === "object" && ((typeof master.gainDb === "number" && master.gainDb !== 0) || typeof master.ceilingDb === "number")) {
		lines.push(`M:${canonical({ gainDb: master.gainDb, ceilingDb: master.ceilingDb })}`);
	}
	const identities = await assetIdentities(assets.filter(asset => named.has(asset.id)), { signal });
	throwIfAborted(signal);
	for (const id of [...named].sort()) lines.push(`A:${identities.get(id) ?? id}`);
	return sha256(lines.join("\n"));
}
