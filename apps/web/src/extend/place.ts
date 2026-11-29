// Extend clip (WISHES 115): where the new piece goes and how it joins. Pure functions over the scene's tracks (unit
// tested) and one command that runs them as one undo step.
//   «Push the next clips»: the piece is inserted at the point, everything after it moves on by the piece's length (on
//   the main track every track follows, as Freeze frame does; on another track that track and the tail's own sound).
//   «Lay on top»: the piece lies on the track right above the clip from the point (a new one when that is taken);
//   nothing moves.
// The point: the playhead inside the clip; on the clip's last frame or off the clip, the clip's end (nothing is cut).
import {
	Command,
	type CommandResult,
	createElementSelectionResult,
} from "@/commands/base-command";
import type {
	OverlayTrack,
	SceneTracks,
	TimelineElement,
	TimelineTrack,
} from "@/timeline";
import { buildEmptyTrack } from "@/timeline/placement/track-factory";

export type ExtendJoin = "push" | "top";

export interface ExtendPoint {
	/** Where the piece starts (ticks). */
	at: number;
	/** The clip is cut there («Push» only, and only with the point inside the clip). */
	cut: boolean;
	/** The moment whose picture is sent (ticks): the playhead, or the clip's last frame. */
	frameAt: number;
}

/** The point of an extension of the clip `start…start+duration` with the playhead at `playhead`; `frame` = one frame in ticks. */
export function extendPoint({
	start,
	duration,
	playhead,
	frame,
}: {
	start: number;
	duration: number;
	playhead: number;
	frame: number;
}): ExtendPoint {
	const end = start + duration;
	const lastFrame = Math.max(start, end - frame);
	if (playhead > start && playhead < lastFrame)
		return { at: playhead, cut: true, frameAt: playhead };
	return { at: end, cut: false, frameAt: lastFrame };
}

/**
 * Seconds to skip at the head of a result: an extension model that sends back the clip it got with the new part
 * appended (a «merged» output) is as long as the tail plus the asked length — only the new part is placed.
 */
export function extensionHead({
	resultSeconds,
	askedSeconds,
	tailSeconds,
}: {
	resultSeconds: number;
	askedSeconds: number;
	tailSeconds: number;
}): number {
	if (!(tailSeconds > 0) || !(resultSeconds > 0)) return 0;
	const extra = resultSeconds - askedSeconds;
	// clearly longer than asked, by about the tail (within half of it): the tail is at its head
	return extra > tailSeconds * 0.5 && resultSeconds - tailSeconds > 0.5
		? Math.min(tailSeconds, resultSeconds - 0.5)
		: 0;
}

const startOf = (e: TimelineElement) => e.startTime as number;
const endOf = (e: TimelineElement) =>
	(e.startTime as number) + (e.duration as number);
const sorted = <T extends TimelineElement>(list: T[]) =>
	[...list].sort((a, b) => startOf(a) - startOf(b));
const moved = <T extends TimelineElement>(e: T, by: number): T => ({
	...e,
	startTime: (startOf(e) + by) as never,
});

function clipOf(
	tracks: SceneTracks,
	trackId: string,
	elementId: string,
): TimelineElement | null {
	for (const track of [
		tracks.main,
		...tracks.overlay,
		...tracks.audio,
	] as TimelineTrack[]) {
		if (track.id !== trackId) continue;
		return ((track.elements as TimelineElement[]).find(
			(e) => e.id === elementId,
		) ?? null) as TimelineElement | null;
	}
	return null;
}

/** «Push the next clips»: `piece` (startTime = at) inserted on the clip's track, what starts at or after `at` moves by its length. */
export function pushPlace(
	tracks: SceneTracks,
	{
		trackId,
		at,
		piece,
		mediaId,
	}: { trackId: string; at: number; piece: TimelineElement; mediaId?: string },
): SceneTracks {
	const by = piece.duration as number;
	const onMain = tracks.main.id === trackId;
	const shiftTrack = <T extends TimelineTrack>(track: T): T =>
		({
			...track,
			elements: (track.elements as TimelineElement[]).map((e) =>
				startOf(e) >= at ? moved(e, by) : e,
			),
		}) as T;
	const withPiece = <T extends TimelineTrack>(track: T): T =>
		track.id === trackId
			? ({
					...track,
					elements: sorted([
						...(track.elements as TimelineElement[]),
						{ ...piece, startTime: at as never },
					]),
				} as T)
			: track;
	const place = <T extends TimelineTrack>(track: T): T => {
		if (onMain || track.id === trackId) return withPiece(shiftTrack(track));
		return track;
	};
	// off the main track: the clip's own sound cut with it (its tail starts at the point) goes along with the tail
	const ownSound = (track: TimelineTrack): TimelineTrack => {
		if (onMain || !mediaId) return track;
		return {
			...track,
			elements: (track.elements as TimelineElement[]).map((e) =>
				startOf(e) >= at &&
				startOf(e) <= at + 1 &&
				"mediaId" in e &&
				e.mediaId === mediaId
					? moved(e, by)
					: e,
			),
		} as TimelineTrack;
	};
	return {
		...tracks,
		main: place(tracks.main),
		overlay: tracks.overlay.map(place) as SceneTracks["overlay"],
		audio: tracks.audio.map((t) =>
			onMain ? shiftTrack(t) : ownSound(t),
		) as SceneTracks["audio"],
	};
}

/** «Lay on top»: `piece` on the video track right above the clip's track from `at` (a new track there when that one is taken). */
export function topPlace(
	tracks: SceneTracks,
	{
		trackId,
		at,
		piece,
		newTrackId,
	}: {
		trackId: string;
		at: number;
		piece: TimelineElement;
		newTrackId: string;
	},
): { tracks: SceneTracks; trackId: string } {
	const end = at + (piece.duration as number);
	const placed = { ...piece, startTime: at as never } as TimelineElement;
	const index =
		tracks.main.id === trackId
			? tracks.overlay.length
			: tracks.overlay.findIndex((t) => t.id === trackId);
	const above = index > 0 ? tracks.overlay[index - 1] : undefined;
	const free = (track: OverlayTrack) =>
		track.type === "video" &&
		track.locked !== true &&
		!(track.elements as TimelineElement[]).some(
			(e) => startOf(e) < end && endOf(e) > at,
		);
	if (above && free(above)) {
		const overlay = tracks.overlay.map((t) =>
			t.id === above.id
				? ({
						...t,
						elements: sorted([...(t.elements as TimelineElement[]), placed]),
					} as OverlayTrack)
				: t,
		);
		return {
			tracks: { ...tracks, overlay: overlay as SceneTracks["overlay"] },
			trackId: above.id,
		};
	}
	const fresh = {
		...buildEmptyTrack({ id: newTrackId, type: "video" }),
		elements: [placed],
	} as OverlayTrack;
	const overlay = [...tracks.overlay];
	overlay.splice(Math.max(0, index), 0, fresh);
	return {
		tracks: { ...tracks, overlay: overlay as SceneTracks["overlay"] },
		trackId: newTrackId,
	};
}

export interface ExtendIo {
	get: () => SceneTracks;
	set: (tracks: SceneTracks) => void;
	/** Cuts the clip at `at` (the timeline's own Split: its sound in lockstep, fades, speed ramps). */
	split: (ref: { trackId: string; elementId: string }, at: number) => void;
}

export interface ExtendPlan {
	ref: { trackId: string; elementId: string };
	join: ExtendJoin;
	at: number;
	cut: boolean;
	/** The new piece (its id, length, the part of its file); its startTime is set to `at`. */
	piece: TimelineElement;
	/** For «Lay on top» when the track above is taken. */
	newTrackId: string;
}

/** The new piece placed as chosen, in one undo step (the cut included). */
export class ExtendPlaceCommand extends Command {
	private before: SceneTracks | null = null;
	private after: SceneTracks | null = null;
	private landedOn: string;

	constructor(
		private readonly io: ExtendIo,
		private readonly plan: ExtendPlan,
	) {
		super();
		this.landedOn = plan.ref.trackId;
	}

	get ripplesItself(): boolean {
		return true;
	}

	execute(): CommandResult | undefined {
		const { ref, join, at, piece } = this.plan;
		this.before = this.io.get();
		const clip = clipOf(this.before, ref.trackId, ref.elementId);
		const trackExists = [this.before.main, ...this.before.overlay].some(
			(t) => t.id === ref.trackId,
		);
		if (!trackExists) return undefined;
		if (join === "push") {
			if (this.plan.cut && clip && at > startOf(clip) && at < endOf(clip))
				this.io.split(ref, at);
			const mediaId =
				clip && "mediaId" in clip ? (clip.mediaId as string) : undefined;
			this.io.set(
				pushPlace(this.io.get(), { trackId: ref.trackId, at, piece, mediaId }),
			);
			this.landedOn = ref.trackId;
		} else {
			const out = topPlace(this.before, {
				trackId: ref.trackId,
				at,
				piece,
				newTrackId: this.plan.newTrackId,
			});
			this.io.set(out.tracks);
			this.landedOn = out.trackId;
		}
		this.after = this.io.get();
		return createElementSelectionResult([
			{ trackId: this.landedOn, elementId: piece.id },
		]);
	}

	undo(): void {
		if (this.before) this.io.set(this.before);
	}

	redo(): CommandResult | undefined {
		if (!this.after) return this.execute();
		this.io.set(this.after);
		return createElementSelectionResult([
			{ trackId: this.landedOn, elementId: this.plan.piece.id },
		]);
	}
}
