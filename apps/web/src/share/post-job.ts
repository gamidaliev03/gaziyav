// A post's line in the job center (client.ts mirrors the rows into the header chip). Pure, so the case that broke is
// tested: a scheduled post spun as «Post · TikTok · … · 2%» until its time — once Late has it, its line ends
// («Scheduled for 14:30»); waiting is not progress.
import type { Post } from "./types";
import { uiLocale } from "@/i18n/locale";

export type PostJob =
	/** Going up / being published now: progress, and Cancel while nothing is posted yet. */
	| { status: "running"; stage: string; progress: number; cancellable: boolean; manual: boolean }
	/** Late holds it for its time (only after remote schedule ID + UTC instant confirmation): the job is over. */
	| { status: "scheduled"; at: number }
	/** Paused awaiting explicit user decision (reschedule / publish now / cover fallback). */
	| { status: "paused"; stage: string }
	| { status: "done" }
	| { status: "failed" }
	/** Cancelled: off the list. */
	| { status: "gone" }
	| null;

/** What the job center shows for this row. `known`: the page saw it run (one finished in an earlier launch is no news). */
export function postJob(p: Post, known: boolean): PostJob {
	if (p.state === "uploading" || p.state === "queued" || p.state === "manual" || p.state === "cancelling") {
		const stage = p.state === "queued" ? "Opening the site" : p.state === "cancelling" ? p.stage || "Cancelling" : p.stage || "Uploading";
		return { status: "running", stage, progress: p.progress, cancellable: p.state === "uploading" && !!p.cancellable, manual: p.state === "manual" };
	}
	if (p.state === "paused") {
		return { status: "paused", stage: p.stage || p.error || "Action required" };
	}
	if (!known) return null;
	if (p.state === "scheduled") {
		const confirmedAt = p.confirmedScheduledFor ?? p.at;
		if (p.via === "late" && (!p.remoteId || !confirmedAt)) return null;
		return confirmedAt ? { status: "scheduled", at: confirmedAt } : null;
	}
	if (p.state === "done") return { status: "done" };
	if (p.state === "failed") return { status: "failed" };
	if (p.state === "cancelled") return { status: "gone" };
	return null;
}

/** «14:30» today, «Thu, 6 Nov, 14:30» another day (this Mac's time zone). */
export function scheduledTime(at: number, now = Date.now()): string {
	const d = new Date(at);
	const time = d.toLocaleTimeString(uiLocale(), { hour: "2-digit", minute: "2-digit" });
	if (d.toDateString() === new Date(now).toDateString()) return time;
	return `${d.toLocaleDateString(uiLocale(), { weekday: "short", day: "numeric", month: "short" })}, ${time}`;
}
