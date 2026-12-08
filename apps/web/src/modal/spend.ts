import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { FalTask } from "@/fal/models";
import { studioHome } from "@/studio/server/settings";

const spendFile = () => path.join(studioHome(), "modal-spend.json");
type SpendFile = { total: number; byTask: Record<string, number>; jobs?: Record<string, number> };

function readSpend(): SpendFile {
	try {
		const data = JSON.parse(fs.readFileSync(spendFile(), "utf8")) as Partial<SpendFile>;
		return {
			total: Number(data.total) || 0,
			byTask: data.byTask && typeof data.byTask === "object" ? data.byTask : {},
			...(data.jobs && typeof data.jobs === "object" ? { jobs: data.jobs } : {}),
		};
	} catch {
		return { total: 0, byTask: {} };
	}
}

export function modalSpent(): Pick<SpendFile, "total" | "byTask"> {
	const { total, byTask } = readSpend();
	return { total, byTask };
}

export function modalJobSpend(job: string): number | undefined {
	const jobs = readSpend().jobs;
	return jobs && Object.hasOwn(jobs, job) ? jobs[job] : undefined;
}

/** Track a known amount once for each remote attempt, including a confirmed zero. */
export function addModalSpend(task: FalTask, usd: number, job?: string) {
	if (!Number.isFinite(usd) || usd < 0 || (!usd && !job) || (process.env.STUDIO_TEST === "1" && !process.env.LIPSYNC_HOME)) return;
	const spent = readSpend();
	const jobs = spent.jobs ?? {};
	if (job && Object.hasOwn(jobs, job)) return;
	spent.total += usd;
	spent.byTask[task] = (spent.byTask[task] ?? 0) + usd;
	if (job) spent.jobs = { ...jobs, [job]: usd };
	const file = spendFile();
	fs.mkdirSync(path.dirname(file), { recursive: true });
	const temporary = `${file}.${crypto.randomUUID()}.tmp`;
	try {
		fs.writeFileSync(temporary, JSON.stringify(spent), { mode: 0o600 });
		fs.renameSync(temporary, file);
	} finally {
		fs.rmSync(temporary, { force: true });
	}
}

export const modalSpendJobId = /^[a-z0-9_-]{1,120}$/i;

export function recordModalJobSpend(id: string, answer: unknown, confirmedZero = false): number | undefined {
	if (!answer || typeof answer !== "object" || !modalSpendJobId.test(id)) return;
	const { id: reportedId, kind, status, cost_usd: cost, finished_at: finished } = answer as Record<string, unknown>;
	if (reportedId !== id || typeof cost !== "number" || !Number.isFinite(cost) || cost < 0 || typeof finished !== "number" || !Number.isFinite(finished) || finished <= 0) return;
	const failed = status === "error" || status === "failed";
	if (status !== "done" && status !== "canceled" && status !== "cancelled" && !failed) return;
	// Old job responses can carry the initial zero through an unmetered error.
	if (!cost && failed && !confirmedZero) return;
	const task = kind === "image_edit" ? "image" : kind;
	if (task !== "image" && task !== "video" && task !== "tts" && task !== "lipsync") return;
	try { addModalSpend(task, cost, id); } catch { /* Local storage may recover before the next receipt read. */ }
	return cost;
}
