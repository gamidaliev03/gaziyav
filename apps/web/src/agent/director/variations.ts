import type { Draft } from "./edit";
import { planShots, sourceFrames, type CutSource, type Shot } from "./plan";

export type CutVariation = {
	id: "original" | "pulse" | "story";
	draft: Draft;
};

// Splitting a continuous take into adjacent pieces is not a new version.
function editKey(shots: readonly Shot[]) {
	const spans: [string, number, number][] = [];
	for (const { id, from, frames } of shots) {
		const last = spans[spans.length - 1];
		if (last?.[0] === id && last[1] + last[2] === from) last[2] += frames;
		else spans.push([id, from, frames]);
	}
	return JSON.stringify(spans);
}

// The regular planner centres each excerpt in its share of the spare footage.
// The two treatments use the leading / trailing edge of those same windows.
// The cumulative offset never decreases, so cuts cannot overlap or escape In/Out.
function chooseExcerpts(shots: Shot[], sources: CutSource[], fps: number, pulse: boolean) {
	const parts = new Map<string, Shot[]>();
	for (const shot of shots) {
		const group = parts.get(shot.id);
		if (group) group.push(shot);
		else parts.set(shot.id, [shot]);
	}
	for (const source of sources) {
		const group = parts.get(source.id);
		if (!group || source.type !== "video") continue;
		const { start, count } = sourceFrames(source, fps);
		const spare = count - group.reduce((sum, part) => sum + part.frames, 0);
		let cursor = start;
		for (const [i, shot] of group.entries()) {
			shot.from = cursor + Math.round((spare * (i + (pulse ? 0 : 1))) / group.length);
			cursor += shot.frames;
		}
	}
}

// A small set of stills would otherwise get identical holds at every pace.
// Open briskly and let the ending breathe, or start long and accelerate.
// Use measured beats where present; never invent a grid past the music.
function pacePhotos(shots: Shot[], draft: Draft, pulse: boolean) {
	const { fps, beats, plan } = draft;
	const min = Math.max(1, Math.round(0.45 * fps));
	if (shots.length < 2 || min * shots.length > plan.frames) return;
	let cursor = 0;
	for (const [i, shot] of shots.entries()) {
		const remaining = shots.length - i - 1;
		let end = plan.frames;
		if (remaining) {
			const t = (i + 1) / shots.length;
			const target = Math.round(plan.frames * (t + (pulse ? -0.4 : 0.4) * t * (1 - t)));
			const lo = cursor + min;
			const hi = plan.frames - remaining * min;
			end = Math.max(lo, Math.min(hi, target));
			let distance = fps * 0.6;
			for (const beat of beats) {
				const hit = Math.round(beat * fps);
				if (!Number.isFinite(hit) || hit < lo || hit > hi || Math.abs(hit - target) >= distance) continue;
				end = hit;
				distance = Math.abs(hit - target);
			}
		}
		shot.at = cursor;
		shot.frames = end - cursor;
		cursor = end;
	}
}

/** Pure alternatives to an already analysed cut. Only the intent's pace and
 * the picture plan change. The exact draft guards, soundtrack and beat map
 * stay shared, so committing one makes all its siblings stale. */
export function buildVariations(
	draft: Draft,
	sources: readonly Pick<CutSource, "id">[] = draft.sources,
): CutVariation[] {
	const variants: CutVariation[] = [{ id: "original", draft }];
	if (draft.signal.aborted || !draft.plan.frames) return variants;

	// Never trust live asset metadata in place of the marked ranges captured
	// during prepareCut. Caller-supplied ids may narrow the selection only.
	const allowed = new Set(sources.map((source) => source.id));
	const visuals = draft.sources.filter(
		(source) =>
			allowed.has(source.id) &&
			source.type !== "audio" &&
			(!draft.intent.only || draft.intent.only === source.type) &&
			sourceFrames(source, draft.fps).count > 0,
	);
	if (!visuals.length || (visuals.length === 1 && visuals[0].type === "image")) return variants;
	if (draft.intent.reverse) visuals.reverse();
	const stills = new Set(visuals.filter((source) => source.type === "image").map((source) => source.id));
	const seen = new Set([editKey(draft.plan.shots)]);
	for (const id of ["pulse", "story"] as const) {
		const pulse = id === "pulse";
		// Lead with a glimpse of the middle or the ending. Keep the rest
		// in the user's (possibly reversed or visually arranged) order.
		const pivot = pulse ? Math.floor(visuals.length / 2) : visuals.length - 1;
		const order = [visuals[pivot], ...visuals.slice(0, pivot), ...visuals.slice(pivot + 1)];
		const intent: Draft["intent"] = { ...draft.intent, pace: pulse ? "fast" : "slow" };
		const { shots, frames } = planShots(
			order,
			{
				...intent,
				reverse: false,
				seconds: draft.plan.frames / draft.fps,
			},
			draft.fps,
			draft.beats,
		);
		if (frames !== draft.plan.frames) continue;
		if (shots.every((shot) => stills.has(shot.id))) {
			// Even a two-second teaser can show two different photographs.
			// A single held image otherwise leaves no rhythm to compare.
			if (
				pulse &&
				shots.length === 1 &&
				order[1]?.type === "image" &&
				frames >= 2 * Math.max(1, Math.round(0.45 * draft.fps))
			) {
				const at = Math.floor(frames / 2);
				shots[0].frames = at;
				shots.push({ id: order[1].id, at, from: 0, frames: frames - at });
			}
			pacePhotos(shots, draft, pulse);
		} else chooseExcerpts(shots, order, draft.fps, pulse);
		const key = editKey(shots);
		if (seen.has(key)) continue;
		seen.add(key);
		variants.push({ id, draft: { ...draft, intent, plan: { ...draft.plan, shots } } });
	}
	return variants;
}
