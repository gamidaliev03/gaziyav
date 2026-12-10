// One brain (the owner, 21.11): the web server's text jobs (titles, captions, the Post sheet's texts, the words to speak,
// AI Composition's plan — apps/web/src/studio/server/brain.ts) are answered by the sidebar's selected agent. This
// only carries the messages between the server and that call; it holds no key and no model choice.
//   server → app  { type: "ai-text-request", id, task, prompt, json }   app → server  { type: "ai-text", id, ok, text | error }
//     (+ optional `images: [{ data: base64, mime }]`, up to 6 pictures the answer is about, and `model`: «haiku» default,
//      «sonnet», «opus»… — a word of the session's own model list; agent-host.js oneShot)
//   server → app  { type: "ai-status-request" }                         app → server  { type: "ai-status", connected }
// Hooked up by one line in main.js, after the server starts (each time it starts), by the chat worker:
// `selectedAgent()` captures the user's choice for each new task. `text(request, agent)` resolves to the answer;
// `status(agent)` resolves to { connected } (or a boolean). `language()` is the interface language when no job sets one.
const OFF = "Gaziyav AI isn't connected. Connect Claude or Codex in the right sidebar.";
const MISS = "Gaziyav AI didn't manage this — nothing was changed.";
const SIGN_IN = "Sign in to the AI account selected in the right sidebar.";
const OFFLINE = "The selected AI service couldn't be reached. Check your internet connection.";
const LIMIT = "The selected AI account has reached its usage limit.";
const ACCOUNT_CHANGED = "The selected AI account changed mid-task. Start the task again.";
const IMAGES_UNSUPPORTED = "The selected AI agent doesn't support images for this task. Choose a vision-capable agent.";
const IMAGES_INVALID = "One or more required images couldn't be read. Replace the file and try again.";

const MAX_JOB_ATTEMPTS = 3;
const JOB_EVICT_MS = 60 * 60_000;

/**
 * Maps recognized failure codes FIRST into a stable machine-readable reason and user-facing message.
 * Message heuristics are consulted ONLY for uncategorized failures so localized instructions (e.g. RU Codex connect)
 * never misclassify network or quota failures as sign-in errors.
 */
function classifyFailure(code, text) {
	const c = String(code ?? "").trim().toLowerCase();
	const t = String(text ?? "").trim();
	if (c === "not-installed") return { reason: "not-installed", error: OFF };
	if (c === "sign-in") return { reason: "sign-in", error: SIGN_IN };
	if (c === "offline") return { reason: "offline", error: OFFLINE };
	if (c === "timeout") return { reason: "timeout", error: OFFLINE };
	if (c === "limit") return { reason: "limit", error: LIMIT };
	if (c === "billing") return { reason: "billing", error: t && t.length < 200 ? t : MISS };
	if (c === "not-ready") return { reason: "not-ready", error: t && t.length < 200 ? t : MISS };
	if (c === "images-unsupported") return { reason: "images-unsupported", error: t && t.length < 300 ? t : IMAGES_UNSUPPORTED };
	if (c === "images-invalid") return { reason: "images-invalid", error: t && t.length < 300 ? t : IMAGES_INVALID };
	if (c === "account-changed") return { reason: "account-changed", error: t && t.length < 200 ? t : ACCOUNT_CHANGED };
	if (c === "budget-exhausted") return { reason: "budget-exhausted", error: MISS };
	if (!c || c === "failed") {
		if (/not installed|не установлен/i.test(t)) return { reason: "not-installed", error: OFF };
		if (/ENOTFOUND|ECONN|EAI_AGAIN|ETIMEDOUT|getaddrinfo|fetch failed|network|offline|socket hang up|нет (связи|сети|интернета)/i.test(t)) return { reason: "offline", error: OFFLINE };
		if (/usage limit|rate.?limit|limit (reached|exceeded|hit)|quota|out of (usage|credits)|лимит/i.test(t)) return { reason: "limit", error: LIMIT };
		if (/sign.?in|log.?in|logged out|authenticat|unauthori[sz]ed|войдите|не вошли/i.test(t)) return { reason: "sign-in", error: SIGN_IN };
	}
	return { reason: c || "failed", error: MISS };
}

function why(code, text) {
	return classifyFailure(code, text).error;
}

let server = null;
let options = { text: null, status: null };
let statusRevision = 0;
const active = new Map();
const activeJobs = new Map();
const jobs = new Map();

const nowMs = () => (typeof options.now === "function" ? options.now() : Date.now());

function evictOldJobs() {
	if (jobs.size <= 1000) return;
	const now = nowMs();
	for (const [k, v] of jobs) {
		const expiry = Math.max(v.updatedAt, v.deadlineAt ?? 0);
		if (now - expiry > JOB_EVICT_MS) jobs.delete(k);
	}
}

const post = (m) => {
	try {
		server?.postMessage(m);
	} catch {}
};

async function connected(agent) {
	try {
		const s = await options.status?.(agent);
		return typeof s === "boolean" ? s : s?.connected === true || s?.ready === true;
	} catch {
		return false;
	}
}

/**
 * One call of the one-shot. It may answer a string, or (agent-host's oneShot) `{ ok, text, json?, error?, code? }`: the
 * text is taken from it — never the object itself (1.0.59: «[object Object]» reached the server as the answer). The
 * JSON is checked by the server (brain.ts), so the call is made as plain text; the feature's own system text goes as
 * the call's system prompt.
 */
const NAMES = { ru: "Russian", en: "English", av: "Avar", ce: "Chechen", dar: "Dargwa", kum: "Kumyk", lbe: "Lak", lez: "Lezgian", tg: "Tajik", hy: "Armenian" };

/** The language the user's words are written in: the feature's own (`lang`), else the interface's (`options.language`). */
function languageLine(m) {
	let code = typeof m.lang === "string" ? m.lang.trim() : "";
	if (code === "source") return "";
	if (!code) {
		try {
			code = String(options.language?.() ?? "");
		} catch {}
	}
	code = code.toLowerCase().split(/[-_]/)[0];
	const name = NAMES[code];
	return name ? `\n\nLanguage: every word meant for the user (titles, texts, descriptions, labels, hashtags) is in ${name}, whatever language the material or these instructions are in; names stay as they are.` : "";
}

function textRequest(m, job) {
	// the logical job id travels with every call so retries, fallbacks and JSON repair share one ceiling
	return {
		task: String(m.task ?? "text").slice(0, 40),
		system: `${String(m.system ?? "")}${languageLine(m)}`.trim(),
		prompt: String(m.prompt ?? ""),
		json: false,
		...(m.id ? { id: String(m.id) } : {}),
		...(job?.jobId ? { jobId: job.jobId } : {}),
		...(job?.accountRef ? { accountRef: job.accountRef } : {}),
		...(job?.deadlineAt !== null && Number.isFinite(job?.deadlineAt) ? { deadlineAt: job.deadlineAt } : {}),
		...(Array.isArray(m.images) && m.images.length ? { images: m.images } : {}),
		...(typeof m.requireImages === "boolean" ? { requireImages: m.requireImages } : {}),
		...(Number.isInteger(m.expectedImages) && m.expectedImages > 0 ? { expectedImages: m.expectedImages } : {}),
		...(m.allowTextOnlyFallback === true ? { allowTextOnlyFallback: true } : {}),
		...(typeof m.model === "string" && m.model ? { model: m.model } : {}),
	};
}

async function ask(request, agent) {
	const r = await options.text(request, agent);
	if (typeof r === "string") return { ok: true, text: r, attempts: 1 };
	if (r && typeof r === "object") {
		const attempts = Number.isInteger(r.attempts) && r.attempts >= 0 ? r.attempts : 1;
		if (r.ok === false) return { ok: false, error: typeof r.error === "string" ? r.error : "", code: r.code, attempts };
		if (typeof r.text === "string") return { ok: true, text: r.text, attempts };
		if (r.json !== undefined) return { ok: true, text: JSON.stringify(r.json), attempts };
	}
	return { ok: false, error: "", code: "failed", attempts: 1 };
}

function cancelRequest(id, jobId) {
	if (id) {
		const controller = active.get(id);
		const mappedJobId = activeJobs.get(id);
		if (mappedJobId) {
			const j = jobs.get(mappedJobId);
			if (j) j.cancelled = true;
			options.cancelJob?.(mappedJobId);
		}
		controller?.abort();
	}
	if (jobId) {
		const key = String(jobId);
		const j = jobs.get(key);
		if (j) j.cancelled = true;
		options.cancelJob?.(key);
		for (const [reqId, mappedJob] of activeJobs) {
			if (mappedJob === key) active.get(reqId)?.abort();
		}
	}
}

async function answer(m) {
	const id = String(m.id ?? "");
	if (!id || active.has(id)) return;
	const jobId = String(m.jobId ?? id);
	const controller = new AbortController();
	const { signal } = controller;
	active.set(id, controller);
	activeJobs.set(id, jobId);
	let replied = false;
	const reply = (data) => {
		if (replied || signal.aborted) return;
		replied = true;
		post({ type: "ai-text", id, ...data });
	};
	try {
		const currentAgent = options.selectedAgent?.();
		const currentAccount = typeof options.accountRef === "function" ? options.accountRef(currentAgent) : currentAgent;
		const explicitJobId = typeof m.jobId === "string" && m.jobId.length > 0;
		let job = jobs.get(jobId);
		if (!job) {
			const maxAttempts = Number.isInteger(m.maxAttempts) && m.maxAttempts > 0 ? Math.min(MAX_JOB_ATTEMPTS, m.maxAttempts) : MAX_JOB_ATTEMPTS;
			job = {
				jobId,
				explicitJobId,
				agent: currentAgent,
				accountRef: currentAccount,
				deadlineAt: Number.isFinite(m.deadlineAt) ? m.deadlineAt : null,
				maxAttempts,
				attemptsUsed: 0,
				cancelled: false,
				updatedAt: nowMs(),
			};
			jobs.set(jobId, job);
			evictOldJobs();
		} else {
			if (job.cancelled) return;
			if (currentAgent !== job.agent || currentAccount !== job.accountRef) {
				return reply({ ok: false, error: ACCOUNT_CHANGED, reason: "account-changed" });
			}
			if (Number.isFinite(m.deadlineAt)) {
				job.deadlineAt = job.deadlineAt === null ? m.deadlineAt : Math.min(job.deadlineAt, m.deadlineAt);
			}
		}

		const agent = job.agent;
		const ready = typeof options.text === "function" && await connected(agent);
		if (signal.aborted || job.cancelled) return;
		if (!ready) return reply({ ok: false, error: OFF, reason: "not-installed" });
		if (job.deadlineAt !== null && nowMs() >= job.deadlineAt) {
			return reply({ ok: false, error: OFFLINE, reason: "timeout" });
		}
		if (job.attemptsUsed >= job.maxAttempts) {
			return reply({ ok: false, error: MISS, reason: "budget-exhausted" });
		}

		const request = { ...textRequest(m, job), signal };
		let result;
		try {
			result = await ask(request, agent);
			job.attemptsUsed += result.attempts;
			job.updatedAt = nowMs();
		} catch (err) {
			job.attemptsUsed += 1;
			job.updatedAt = nowMs();
			throw err;
		}

		const canRetry = !signal.aborted
			&& !job.cancelled
			&& !result.ok
			&& result.code === "failed"
			&& job.attemptsUsed < job.maxAttempts
			&& (job.deadlineAt === null || nowMs() < job.deadlineAt)
			&& (typeof options.accountRef !== "function" || options.accountRef(agent) === job.accountRef);

		if (canRetry) {
			try {
				result = await ask(request, agent);
				job.attemptsUsed += result.attempts;
				job.updatedAt = nowMs();
			} catch (err) {
				job.attemptsUsed += 1;
				job.updatedAt = nowMs();
				throw err;
			}
		}

		if (signal.aborted || job.cancelled) return;
		if (result.ok) return reply({ ok: true, text: result.text });
		const failure = classifyFailure(result.code, result.error);
		reply({ ok: false, error: failure.error, reason: failure.reason });
	} catch (error) {
		const failure = classifyFailure(error?.code, error?.message);
		reply({ ok: false, error: failure.error, reason: failure.reason });
	} finally {
		if (active.get(id) === controller) active.delete(id);
		if (activeJobs.get(id) === jobId) activeJobs.delete(id);
	}
}

function cancelActive() {
	for (const controller of active.values()) {
		controller.abort();
	}
	active.clear();
	activeJobs.clear();
}

/** The server was started (again): it is answered from now on. */
function attachServer(next, opts = {}) {
	cancelActive();
	for (const [key, job] of jobs) {
		if (!job.explicitJobId) jobs.delete(key);
	}
	options = { ...options, ...opts };
	server = next;
	next.on("message", (m) => {
		if (server !== next) return;
		if (m?.type === "ai-text-request") void answer(m);
		if (m?.type === "ai-text-cancel") cancelRequest(m.id, m.jobId);
		if (m?.type === "ai-status-request") statusChanged();
	});
	next.once("exit", () => {
		if (server !== next) return;
		cancelActive();
		server = null;
	});
	statusChanged();
}

/** A slow status check for a previous selection must not replace the current status. */
function statusChanged() {
	const revision = ++statusRevision;
	const agent = options.selectedAgent?.();
	void connected(agent).then((ready) => {
		if (revision === statusRevision) post({ type: "ai-status", connected: ready });
	});
}

module.exports = { attachServer, statusChanged, classifyFailure, why, _resetJobsForTests: () => jobs.clear() };
