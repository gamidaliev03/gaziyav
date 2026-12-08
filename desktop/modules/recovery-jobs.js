"use strict";

/** A journaled job is reconciled by its own producer. A window reload says nothing about its outcome. */
function interruptedJobs(jobs) {
	return jobs.filter((job) => job?.id && !job.durable && !job.id.startsWith("ai:"));
}

/** Called inside the newly loaded editor. Keep rows already restored from their source. */
function reportInterrupted(jobsUi, jobs, message, gpuMessage) {
	if (!jobsUi?.jobCenter || !jobsUi?.store) return false;
	const existing = new Set(jobsUi.store.getState().jobs.map(({ id }) => id));
	for (const job of jobs) {
		if (existing.has(job.id)) continue;
		const kind = ["lipsync", "voice", "montage", "youtube", "transcribe", "export", "other"].includes(job.kind) ? job.kind : "other";
		jobsUi.jobCenter.upsert(job.id, { kind, title: job.title || "", status: "error", message: job.repeat ? gpuMessage : message });
	}
	return true;
}

module.exports = { interruptedJobs, reportInterrupted };
